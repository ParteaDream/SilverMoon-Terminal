'use strict';

/**
 * 辅助爬取源：玉璃（alioth.wiki）与米游社观测枢。
 *
 * nanoka 是主数据源，但偶尔会停更（最典型的是武器故事）。这两个源只作为
 * 「补空」使用：任何字段只有在 nanoka 没有给值时才会写入，绝不覆盖已有内容。
 *
 * 设计约束：
 *  - 纯 Node（不 require electron），方便 scripts/test-aux-sources.cjs 直接测试；
 *  - fetch 通过参数注入，测试可传假实现；
 *  - 玉璃是 Nuxt SSR，数据在 __NUXT_DATA__ 的 devalue 扁平数组里，解析必须
 *    带 memo + 深度上限（站点数据里存在循环引用）。
 */

const ALIOTH_ORIGIN = 'https://alioth.wiki';
const ALIOTH_JSON = 'https://json.alioth.wiki/data/gi/ch';
const OBC_ORIGIN = 'https://act-api-takumi-static.mihoyo.com/hoyowiki/genshin/wapi';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

const ALIOTH_CHALLENGE_PAGES = {
  spiral_abyss: 'abyss',
  imaginarium_theater: 'theater',
  perilous_trail: 'stygian',
};

const PIECE_BY_SUFFIX = { 4: 'flower', 2: 'plume', 5: 'sands', 1: 'goblet', 3: 'circlet' };
const PIECE_BY_NAME = { 生之花: 'flower', 死之羽: 'plume', 时之沙: 'sands', 空之杯: 'goblet', 理之冠: 'circlet' };

const cache = new Map();
const CACHE_TTL = 10 * 60 * 1000;

function isBlank(value) {
  if (value == null) return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'string') return value.trim() === '';
  if (typeof value === 'object') return Object.keys(value).length === 0;
  return false;
}

/** 只填空字段：返回是否真的写了 */
function fillEmpty(target, key, value, filled) {
  if (target == null || isBlank(value)) return false;
  if (!isBlank(target[key])) return false;
  target[key] = value;
  if (Array.isArray(filled) && !filled.includes(key)) filled.push(key);
  return true;
}

/** HTML 富文本 → 纯文本（保留段落换行） */
function htmlToText(input) {
  if (input == null) return '';
  let text = String(input);
  if (!/[<&]/.test(text)) return text.trim();
  text = text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<hr\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
  return text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

async function fetchTextWith(fetchImpl, url, headers = {}, timeoutMs = 25000) {
  if (typeof fetchImpl !== 'function') throw new Error('fetch 不可用');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9', ...headers },
      signal: controller.signal,
      redirect: 'follow',
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJsonWith(fetchImpl, url, headers = {}) {
  const text = await fetchTextWith(fetchImpl, url, { Accept: 'application/json', ...headers });
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`返回不是 JSON：${url}`);
  }
}

// ── Nuxt devalue 载荷解析 ──

function readNuxtArray(html) {
  const m = String(html || '').match(/<script[^>]*id=["']__NUXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!m) throw new Error('页面中没有 __NUXT_DATA__');
  const arr = JSON.parse(m[1]);
  if (!Array.isArray(arr)) throw new Error('__NUXT_DATA__ 不是数组');
  return arr;
}

/**
 * 把 devalue 扁平数组还原成普通对象。
 * 关键点：数组下标引用可能成环（ShallowReactive 自引用），必须 memo + 深度上限。
 */
function resolveNuxtArray(arr, rootIndex = 1, maxDepth = 60) {
  const memo = new Map();
  const inProgress = new Set();

  const dec = (value, depth) => {
    if (depth > maxDepth) return null;
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < arr.length) {
      if (memo.has(value)) return memo.get(value);
      const target = arr[value];
      // devalue 用整数下标表示引用，但数字/字符串字面量也放在同一个池子里。
      // 指向字面量的下标必须原样返回，不能再当作引用解析（否则 _id: 0 会变成路由状态）。
      if (target == null || typeof target !== 'object') {
        memo.set(value, target);
        return target;
      }
      if (inProgress.has(value)) return null;
      inProgress.add(value);
      const resolved = dec(target, depth + 1);
      inProgress.delete(value);
      memo.set(value, resolved);
      return resolved;
    }
    if (Array.isArray(value)) {
      if (value.length === 2 && typeof value[0] === 'string' && /^(Shallow|Deep)?(Reactive|Ref|ShallowRef|EmptyRef)$/.test(value[0])) {
        return dec(value[1], depth + 1);
      }
      return value.map(item => dec(item, depth + 1));
    }
    if (value && typeof value === 'object') {
      const out = {};
      for (const [key, item] of Object.entries(value)) out[key] = dec(item, depth + 1);
      return out;
    }
    return value;
  };

  return dec(rootIndex, 0);
}

/** 在扁平数组里找第一个含指定键的原始对象（不解析，先定位再定点解码） */
function findRawObject(arr, keys) {
  const wanted = Array.isArray(keys) ? keys : [keys];
  for (const item of arr) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    if (wanted.every(key => Object.prototype.hasOwnProperty.call(item, key))) return item;
  }
  return null;
}

function decodePage(html, keys) {
  const arr = readNuxtArray(html);
  const raw = findRawObject(arr, keys);
  if (!raw) throw new Error(`页面载荷里找不到 ${keys.join('+')}`);
  return resolveNuxtArray(arr, arr.indexOf(raw));
}

// ── 通用缓存 ──

async function cached(key, loader) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL) return hit.promise;
  const promise = Promise.resolve().then(loader);
  cache.set(key, { at: Date.now(), promise });
  promise.catch(() => cache.delete(key));
  return promise;
}

// ── 玉璃目录与详情 ──

async function fetchAliothCharIndex(fetchImpl) {
  return cached('alioth:char-index', async () => {
    const html = await fetchTextWith(fetchImpl, `${ALIOTH_ORIGIN}/gi/char`);
    const root = decodePage(html, ['Avatar', 'Weapon', 'Relic']);
    return {
      avatars: Object.values(root.Avatar || {}).filter(Boolean),
      weapons: Object.values(root.Weapon || {}).filter(Boolean),
      relics: Object.values(root.Relic || {}).filter(Boolean),
    };
  });
}

async function fetchAliothCharacter(fetchImpl, internalId) {
  return fetchJsonWith(fetchImpl, `${ALIOTH_JSON}/char/${internalId}.json`);
}

async function fetchAliothWeapon(fetchImpl, weaponId) {
  return fetchJsonWith(fetchImpl, `${ALIOTH_JSON}/weapon/${weaponId}.json`);
}

async function fetchAliothArtifactPage(fetchImpl, artifactId) {
  const html = await fetchTextWith(fetchImpl, `${ALIOTH_ORIGIN}/gi/artifact/${artifactId}`);
  return decodePage(html, ['Pieces', 'Skill']);
}

async function fetchAliothItemIndex(fetchImpl) {
  return cached('alioth:item-index', async () => {
    const html = await fetchTextWith(fetchImpl, `${ALIOTH_ORIGIN}/gi/item`);
    return decodePage(html, ['food', 'gems', 'weapon_mat']);
  });
}

async function fetchAliothMonsterIndex(fetchImpl) {
  return cached('alioth:monster-index', async () => {
    const html = await fetchTextWith(fetchImpl, `${ALIOTH_ORIGIN}/gi/monster`);
    return decodePage(html, ['KingdomMons', 'Templates']);
  });
}

async function fetchAliothChallengeIndex(fetchImpl, type) {
  const page = ALIOTH_CHALLENGE_PAGES[type];
  if (!page) throw new Error(`未知挑战类型: ${type}`);
  return cached(`alioth:challenge-index:${type}`, async () => {
    const html = await fetchTextWith(fetchImpl, `${ALIOTH_ORIGIN}/gi/${page}`);
    const arr = readNuxtArray(html);
    const key = `gi:ch:${page}:index`;
    const raw = findRawObject(arr, [key]);
    if (!raw) throw new Error(`玉璃 ${page} 页没有期数索引`);
    const data = resolveNuxtArray(arr, arr.indexOf(raw));
    return data[key];
  });
}

async function fetchAliothChallengeDetail(fetchImpl, type, phaseId) {
  const page = ALIOTH_CHALLENGE_PAGES[type];
  if (!page) throw new Error(`未知挑战类型: ${type}`);
  return fetchJsonWith(fetchImpl, `${ALIOTH_JSON}/${page}/${phaseId}.json`);
}

// ── 观测枢 ──

function obcHeaders() {
  return { Referer: 'https://baike.mihoyo.com/', Accept: 'application/json' };
}

async function obcSearch(fetchImpl, keyword) {
  const url = `${OBC_ORIGIN}/search?keyword=${encodeURIComponent(keyword)}`;
  const json = await fetchJsonWith(fetchImpl, url, obcHeaders());
  const data = json && (json.data || json);
  return (data && data.list) || [];
}

async function obcEntryPage(fetchImpl, entryPageId) {
  const url = `${OBC_ORIGIN}/entry_page?entry_page_id=${encodeURIComponent(entryPageId)}`;
  const json = await fetchJsonWith(fetchImpl, url, obcHeaders());
  return (json && json.data && json.data.page) || null;
}

function entryMenus(entry) {
  return (entry && entry.menus ? entry.menus : []).map(m => String((m && m.name) || m || ''));
}

function pickObcEntry(list, menuNames) {
  const names = Array.isArray(menuNames) ? menuNames : [menuNames];
  return (list || []).find(entry => entryMenus(entry).some(name => names.includes(name))) || null;
}

function parseComponentData(component) {
  if (!component || component.data == null) return null;
  if (typeof component.data === 'object') return component.data;
  try { return JSON.parse(component.data); } catch (_) { return null; }
}

function flattenModules(page) {
  return (page && page.modules ? page.modules : []).map(mod => ({
    name: mod.name || '',
    components: (mod.components || []).map(comp => ({ id: comp.component_id || '', data: parseComponentData(comp) })),
  }));
}

function moduleText(mod) {
  if (!mod) return '';
  for (const comp of mod.components || []) {
    const data = comp.data || {};
    const text = data.rich_text || data.text || data.desc || data.content;
    if (text) return htmlToText(text);
  }
  return '';
}

/** 角色故事（角色故事N / 神之眼） */
async function fetchObcCharacterStories(fetchImpl, name) {
  const list = await obcSearch(fetchImpl, name);
  const entry = pickObcEntry(list, ['角色']);
  if (!entry) return [];
  const page = await obcEntryPage(fetchImpl, entry.entry_page_id);
  const stories = [];
  for (const mod of flattenModules(page)) {
    if (!/^角色故事\d+$/.test(mod.name) && mod.name !== '神之眼') continue;
    const content = moduleText(mod);
    if (content) stories.push({ title: mod.name, content });
  }
  return stories.sort((a, b) => {
    const na = Number((a.title.match(/\d+/) || [99])[0]);
    const nb = Number((b.title.match(/\d+/) || [99])[0]);
    return na - nb;
  });
}

/** 武器「相关故事」 */
async function fetchObcWeaponStory(fetchImpl, name) {
  const list = await obcSearch(fetchImpl, name);
  const entry = pickObcEntry(list, ['武器']);
  if (!entry) return '';
  const page = await obcEntryPage(fetchImpl, entry.entry_page_id);
  const mods = flattenModules(page);
  const storyMod = mods.find(mod => mod.name === '相关故事');
  const text = moduleText(storyMod);
  if (text) return text;
  for (const mod of mods) {
    for (const comp of mod.components) {
      if (comp.id === 'good_desc' && comp.data && comp.data.rich_text) {
        return htmlToText(comp.data.rich_text);
      }
    }
  }
  return '';
}

/** 圣遗物五部位 name/desc/story */
async function fetchObcArtifactPieces(fetchImpl, name) {
  const list = await obcSearch(fetchImpl, name);
  const entry = pickObcEntry(list, ['圣遗物']);
  if (!entry) return [];
  const page = await obcEntryPage(fetchImpl, entry.entry_page_id);
  const pieces = [];
  for (const mod of flattenModules(page)) {
    const key = PIECE_BY_NAME[mod.name];
    if (!key) continue;
    for (const comp of mod.components) {
      if (comp.id !== 'artifact_list_v2' || !comp.data) continue;
      const pick = value => {
        if (value == null) return '';
        if (typeof value === 'string') return value;
        if (Array.isArray(value)) return value[0] || '';
        if (value.value) return Array.isArray(value.value) ? (value.value[0] || '') : value.value;
        return '';
      };
      pieces.push({
        key,
        name: pick(comp.data.name) || comp.data.title || '',
        description: pick(comp.data.desc),
        story: pick(comp.data.story),
      });
    }
  }
  return pieces;
}

/** 材料/食物等条目的描述（找不到就返回空，调用方只补空） */
async function fetchObcMaterialDescription(fetchImpl, name) {
  const list = await obcSearch(fetchImpl, name);
  const entry = list.find(item => {
    const menus = entryMenus(item);
    return menus.some(menu => /材料|素材|物品|食物|养成/.test(menu));
  });
  if (!entry) return '';
  const page = await obcEntryPage(fetchImpl, entry.entry_page_id);
  for (const mod of flattenModules(page)) {
    if (!/描述|故事|背景|介绍/.test(mod.name)) continue;
    for (const comp of mod.components) {
      const text = (comp.data && (comp.data.rich_text || comp.data.desc)) || '';
      if (text) return htmlToText(text);
    }
  }
  return '';
}

/** 敌人背景故事 */
async function fetchObcMonsterDescription(fetchImpl, name) {
  const list = await obcSearch(fetchImpl, name);
  const entry = pickObcEntry(list, ['敌人']);
  if (!entry) return '';
  const page = await obcEntryPage(fetchImpl, entry.entry_page_id);
  const mods = flattenModules(page);
  const story = mods.find(mod => mod.name === '背景故事');
  const text = moduleText(story);
  if (text) return text;
  for (const mod of mods) {
    for (const comp of mod.components) {
      if (comp.id === 'good_desc' && comp.data && comp.data.rich_text) {
        return htmlToText(comp.data.rich_text);
      }
    }
  }
  return '';
}

// ── 辅助源参数归一化 ──

function normalizeAux(options = {}) {
  const list = options.auxSources || options.sources || [];
  const ids = Array.isArray(list) ? list : [list];
  const useAlioth = ids.includes('alioth') || options.useAlioth === true;
  const useObc = ids.includes('mihoyoWiki') || ids.includes('obc') || options.useObc === true;
  return { useAlioth, useObc, ids: ids.filter(Boolean) };
}

// ── 补空逻辑 ──

async function supplementWeapon(data, options = {}, fetchImpl = globalThis.fetch) {
  const { useAlioth, useObc } = normalizeAux(options);
  const filled = [];
  if (!data) return filled;
  if (useAlioth) {
    try {
      const weapon = await fetchAliothWeapon(fetchImpl, data.id);
      fillEmpty(data, 'story_zh', htmlToText((weapon.Story || [])[0]), filled);
      fillEmpty(data, 'passive_name_zh', weapon.SkillName, filled);
      fillEmpty(data, 'passive_description_zh', htmlToText((weapon.Skill || [])[0]), filled);
      fillEmpty(data, 'description_zh', htmlToText(weapon.Desc), filled);
      if (!filled.includes('story_zh') && isBlank(data.story_zh) && weapon.Story && weapon.Story[1]) {
        fillEmpty(data, 'story_zh', htmlToText(weapon.Story[1]), filled);
      }
    } catch (e) {
      console.warn('[aux] 玉璃武器补充失败:', e.message);
    }
  }
  if (useObc && isBlank(data.story_zh)) {
    try {
      fillEmpty(data, 'story_zh', await fetchObcWeaponStory(fetchImpl, data.name_zh), filled);
    } catch (e) {
      console.warn('[aux] 观测枢武器故事补充失败:', e.message);
    }
  }
  data.aux = { sources: [...(useAlioth ? ['alioth'] : []), ...(useObc ? ['mihoyoWiki'] : [])], filled };
  return filled;
}

async function supplementArtifact(data, options = {}, fetchImpl = globalThis.fetch) {
  const { useAlioth, useObc } = normalizeAux(options);
  const filled = [];
  if (!data) return filled;
  if (useAlioth) {
    try {
      const page = await fetchAliothArtifactPage(fetchImpl, data.id);
      const skills = page.Skill || [];
      const two = skills.find(s => Number(s.Num) === 2);
      const four = skills.find(s => Number(s.Num) === 4);
      fillEmpty(data, 'two_piece_bonus', two && two.Extra, filled);
      fillEmpty(data, 'four_piece_bonus', four && four.Extra, filled);
      for (const piece of page.Pieces || []) {
        const suffix = Number(String(piece.Icon || '').split('_').pop());
        const key = PIECE_BY_SUFFIX[suffix];
        if (!key) continue;
        fillEmpty(data, `${key}_name_zh`, piece.Name, filled);
        fillEmpty(data, `${key}_description_zh`, htmlToText(piece.Desc), filled);
        fillEmpty(data, `${key}_story_zh`, htmlToText(piece.Story), filled);
      }
    } catch (e) {
      console.warn('[aux] 玉璃圣遗物补充失败:', e.message);
    }
  }
  const missingPiece = ['flower', 'plume', 'sands', 'goblet', 'circlet']
    .some(key => isBlank(data[`${key}_story_zh`]) || isBlank(data[`${key}_description_zh`]));
  if (useObc && (isBlank(data.two_piece_bonus) || isBlank(data.four_piece_bonus) || missingPiece)) {
    try {
      const pieces = await fetchObcArtifactPieces(fetchImpl, data.name_zh || data.name);
      for (const piece of pieces) {
        fillEmpty(data, `${piece.key}_name_zh`, piece.name, filled);
        fillEmpty(data, `${piece.key}_description_zh`, piece.description, filled);
        fillEmpty(data, `${piece.key}_story_zh`, piece.story, filled);
      }
    } catch (e) {
      console.warn('[aux] 观测枢圣遗物补充失败:', e.message);
    }
  }
  data.aux = { sources: [...(useAlioth ? ['alioth'] : []), ...(useObc ? ['mihoyoWiki'] : [])], filled };
  return filled;
}

async function supplementCharacter(data, options = {}, fetchImpl = globalThis.fetch) {
  const { useAlioth, useObc } = normalizeAux(options);
  const filled = [];
  if (!data) return filled;
  const name = data.name_zh || options.name || '';
  if (useAlioth && name) {
    try {
      const index = await fetchAliothCharIndex(fetchImpl);
      const avatar = index.avatars.find(a => a.Name === name) || index.avatars.find(a => a.CName === name);
      if (avatar && avatar.ID != null) {
        const char = await fetchAliothCharacter(fetchImpl, avatar.ID);
        fillEmpty(data, 'title_zh', char.Title, filled);
        fillEmpty(data, 'description_zh', htmlToText(char.Desc), filled);
        fillEmpty(data, 'affiliation', char.Camp, filled);
        fillEmpty(data, 'constellation_zh', char.Constellation, filled);
        if (data.birthday == null || data.birthday === '') {
          const m = String(char.Birthday || '').match(/^(\d{1,2})\/(\d{1,2})$/);
          if (m) fillEmpty(data, 'birthday', `${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`, filled);
        }
        if (char.NameCard && char.NameCard.Name && isBlank(data.namecard)) {
          data.namecard = {
            name: char.NameCard.Name,
            description: htmlToText(char.NameCard.Desc),
            image: char.NameCard.Pic || '',
          };
          filled.push('namecard');
        }
        const special = char.Dish && char.Dish.Special;
        if (special && special.Name && isBlank(data.special_food)) {
          data.special_food = {
            name_zh: special.Name,
            description_zh: htmlToText(special.Desc),
            effect: htmlToText(special.Effect),
            image: special.Icon || '',
          };
          filled.push('special_food');
        }
      }
    } catch (e) {
      console.warn('[aux] 玉璃角色补充失败:', e.message);
    }
  }
  // 角色故事：nanoka 可能只给一部分（新角色尤其常见），按标题合并补齐，
  // 已有故事保持原顺序与原文，不整体替换。
  if (useObc && name && (!Array.isArray(data.stories) || data.stories.length < 6)) {
    try {
      const stories = await fetchObcCharacterStories(fetchImpl, name);
      if (!Array.isArray(data.stories)) data.stories = [];
      const existing = new Set(data.stories.map(s => s && (s.title_zh || s.title)).filter(Boolean));
      let added = 0;
      for (const story of stories) {
        if (!story.title || existing.has(story.title)) continue;
        data.stories.push({
          title_zh: story.title,
          content: story.content,
          sort_order: data.stories.length + 1,
        });
        existing.add(story.title);
        added += 1;
      }
      if (added > 0) filled.push('stories');
    } catch (e) {
      console.warn('[aux] 观测枢角色故事补充失败:', e.message);
    }
  }
  data.aux = { sources: [...(useAlioth ? ['alioth'] : []), ...(useObc ? ['mihoyoWiki'] : [])], filled };
  return filled;
}

async function supplementMaterial(data, options = {}, fetchImpl = globalThis.fetch) {
  const { useAlioth, useObc } = normalizeAux(options);
  const filled = [];
  if (!data) return filled;
  if (useAlioth) {
    try {
      const index = await fetchAliothItemIndex(fetchImpl);
      const entries = [];
      for (const value of Object.values(index || {})) {
        if (Array.isArray(value)) {
          for (const entry of value) {
            if (Array.isArray(entry)) entries.push(...entry);
            else if (entry && typeof entry === 'object') entries.push(entry);
          }
        } else if (value && typeof value === 'object') {
          entries.push(value);
        }
      }
      const item = entries.find(entry => entry && (entry.I === data.id || entry.N === data.name_zh)) || null;
      if (item) {
        fillEmpty(data, 'description', htmlToText(item.D), filled);
        fillEmpty(data, 'icon', item.P, filled);
      }
    } catch (e) {
      console.warn('[aux] 玉璃材料补充失败:', e.message);
    }
  }
  if (useObc && isBlank(data.description)) {
    try {
      fillEmpty(data, 'description', await fetchObcMaterialDescription(fetchImpl, data.name_zh), filled);
    } catch (e) {
      console.warn('[aux] 观测枢材料补充失败:', e.message);
    }
  }
  data.aux = { sources: [...(useAlioth ? ['alioth'] : []), ...(useObc ? ['mihoyoWiki'] : [])], filled };
  return filled;
}

// ── 敌情目录与导入 ──

function buildEnemyCatalog(monsterIndex) {
  const kingdoms = (monsterIndex && monsterIndex.Kingdoms) || [];
  const groups = (monsterIndex && monsterIndex.KingdomMons) || {};
  const templates = (monsterIndex && monsterIndex.Templates) || {};
  const categories = [];
  const enemies = [];
  let order = 0;
  for (const kingdom of kingdoms) {
    const id = String(kingdom._id);
    const list = groups[id] || [];
    const rawLabel = String(kingdom.label || '').trim();
    const label = /^\d+(\.\d+)?$/.test(rawLabel) ? `其他（${rawLabel}）` : (rawLabel || `分类 ${id}`);
    const category = { id, label, groups: [], count: 0 };
    for (const group of list) {
      category.groups.push(group.Name || '');
      for (const monsterId of group.Monsters || []) {
        const template = templates[String(monsterId)] || templates[monsterId];
        if (!template || !template.Name) continue;
        enemies.push({
          id: Number(template._id != null ? template._id : monsterId),
          name_zh: htmlToText(template.Name),
          type: `${label} / ${group.Name || '未分组'}`,
          image: template.Icon || '',
          sort_order: order++,
          category: id,
        });
        category.count += 1;
      }
    }
    categories.push(category);
  }
  return { categories, enemies };
}

async function fetchEnemyCatalog(fetchImpl) {
  const index = await fetchAliothMonsterIndex(fetchImpl);
  return buildEnemyCatalog(index);
}

/** 只用观测枢给首领类补描述（全量逐条搜索太慢，也会给对方压力） */
async function fillEnemyDescriptions(enemies, fetchImpl, options = {}) {
  const withDesc = options.withDescriptions !== false;
  if (!withDesc) return 0;
  const picked = (enemies || []).filter(enemy => isBlank(enemy.description) && /强敌|传奇|幽境|Boss|首领|周本|魔神/.test(String(enemy.category || '')));
  let done = 0;
  const concurrency = 3;
  let cursor = 0;
  const worker = async () => {
    while (cursor < picked.length) {
      const enemy = picked[cursor++];
      try {
        const desc = await fetchObcMonsterDescription(fetchImpl, enemy.name_zh);
        if (desc) { enemy.description = desc; done += 1; }
      } catch (_) { /* 单条失败不影响导入 */ }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, picked.length) }, worker));
  return done;
}

/** 玉璃深境螺旋详情 → nanoka tower 形状（仅第 12 层三间，供现有 parseTowerDetail 复用） */
function aliothAbyssToNanoka(detail, meta = {}) {
  if (!detail || !Array.isArray(detail.Floors)) throw new Error('玉璃深境螺旋数据格式不正确');
  const floor = detail.Floors.find(item => Number(item.Index) === 12);
  if (!floor) throw new Error('玉璃该期没有第 12 层数据');
  const monsters = detail.Monsters || {};
  const monsterList = (chamberIndex, half) => {
    const chambers = (floor.Chambers || []).filter(chamber => Number(chamber.Index) === chamberIndex && Number(chamber.Half) === half);
    const list = [];
    for (const chamber of chambers) {
      for (const wave of chamber.Waves || []) {
        for (const monster of wave.Monsters || []) {
          const info = monsters[String(monster.ID)] || {};
          list.push({ name: htmlToText(info.Name) || `怪物 ${monster.ID}`, hp: Number(monster.HP) || 0 });
        }
      }
    }
    return list;
  };
  const room = {};
  for (let index = 1; index <= 3; index++) {
    const chambers = (floor.Chambers || []).filter(chamber => Number(chamber.Index) === index);
    room[String(index)] = {
      level: chambers[0] && chambers[0].Level != null ? chambers[0].Level : 90,
      first: monsterList(index, 1),
      second: monsterList(index, 2),
    };
  }
  const blessing = (detail.Blessings || [])[0] || {};
  return {
    name_zh: meta.name || blessing.Name || `第 ${meta.id || ''} 期`,
    begin: meta.begin || '',
    end: meta.end || '',
    leyline: { name: meta.name || blessing.Name || '', desc: htmlToText(blessing.Desc) },
    floor: { 12: { room } },
    _auxSource: 'alioth',
  };
}

module.exports = {
  ALIOTH_ORIGIN,
  ALIOTH_JSON,
  PIECE_BY_SUFFIX,
  htmlToText,
  fillEmpty,
  readNuxtArray,
  resolveNuxtArray,
  normalizeAux,
  fetchAliothCharIndex,
  fetchAliothCharacter,
  fetchAliothWeapon,
  fetchAliothArtifactPage,
  fetchAliothItemIndex,
  fetchAliothMonsterIndex,
  fetchAliothChallengeIndex,
  fetchAliothChallengeDetail,
  aliothAbyssToNanoka,
  fetchObcCharacterStories,
  fetchObcWeaponStory,
  fetchObcArtifactPieces,
  fetchObcMaterialDescription,
  fetchObcMonsterDescription,
  supplementWeapon,
  supplementArtifact,
  supplementCharacter,
  supplementMaterial,
  buildEnemyCatalog,
  fetchEnemyCatalog,
  fillEnemyDescriptions,
};
