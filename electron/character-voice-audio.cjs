/**
 * 角色语音在线音频（米游社观测枢）
 *
 * 构建期脚本 scripts/build-character-voice-audio-seed.mjs 与主进程共用这一份解析 /
 * 配对逻辑，避免两边对「衣装」「同名语音」的处理逐渐漂移。
 *
 * 运行期流程：
 *   1. 频道 25 找角色名 → entry_page_id；找不到时退回观测枢搜索接口；
 *   2. 词条的 role_voice 模块给出四语言页签，每行带 audio_url；
 *   3. 用本地 character_voices 的标题 / 台词做配对，得到与数据库同序的音频表；
 *   4. 结果写入 <userData>/character-voice-audio-cache.json，按角色名复用。
 *
 * 纯 Node 模块，不 require electron：主进程注入 net.fetch，单测注入假 fetch。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const PAGE_URL = 'https://baike.mihoyo.com/ys/obc/content/';
const DEFAULT_API_BASE = 'https://act-api-takumi-static.mihoyo.com';
const CHANNEL_PATH = '/common/blackboard/ys_obc/v1/home/content/list?channel_id=25&app_sn=ys_obc';
const ENTRY_PATH = '/hoyowiki/genshin/wapi/entry_page?entry_page_id=';
const SEARCH_PATH = '/hoyowiki/genshin/wapi/search?keyword=';
const CHANNEL_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_CHARACTERS = 300;
const CACHE_SCHEMA_VERSION = 1;

const LANGUAGES = [
  { key: 'zh', label: '汉语', tabs: ['汉语', '中文'] },
  { key: 'ja', label: '日语', tabs: ['日语'] },
  { key: 'en', label: '英语', tabs: ['英语'] },
  { key: 'ko', label: '韩语', tabs: ['韩语'] },
];

// 频道列表只在一次进程里缓存；构建脚本和运行期都可以复用。
const channelCache = new Map();

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function apiBaseOf(apiBase) {
  return String(apiBase || DEFAULT_API_BASE).replace(/\/+$/, '') || DEFAULT_API_BASE;
}

function channelUrl(apiBase) {
  return apiBaseOf(apiBase) + CHANNEL_PATH;
}

function entryUrl(apiBase, entryPageId) {
  return apiBaseOf(apiBase) + ENTRY_PATH + encodeURIComponent(String(entryPageId));
}

function searchUrl(apiBase, keyword) {
  return apiBaseOf(apiBase) + SEARCH_PATH + encodeURIComponent(String(keyword || ''));
}

/**
 * 与 src/utils/voiceAudio.mjs 的 normalizeVoiceTitle 保持一致。
 * 主进程不能 require .mjs，所以这里保留一份；单测会逐条比对两边结果。
 */
function normalizeVoiceTitle(title) {
  return String(title ?? '')
    .normalize('NFKC')
    .replace(/\s+/gu, '')
    .replace(/(?:…+|\.{3,}|·{2,})+$/u, '')
    .replace(/^[….\u3002·]+|[….\u3002·]+$/gu, '');
}

/** 去掉「（衣装：…）」这类括注，只用于频道名兜底匹配。 */
function stripNameSuffix(name) {
  return String(name || '')
    .replace(/[（(][^）)]*[）)]/g, '')
    .trim();
}

function plainText(value) {
  return String(value ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

async function fetchJson(targetUrl, {
  fetchImpl = globalThis.fetch,
  timeoutMs = 30000,
  retries = 2,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('fetch 不可用');
  const attempts = Math.max(1, Number(retries) || 1);
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(targetUrl, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'SilverMoon-Terminal/voice-audio (+https://baike.mihoyo.com/ys/obc/)',
          Accept: 'application/json,*/*',
        },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await sleep(500 * attempt);
    } finally {
      clearTimeout(timer);
    }
  }
  if (lastError?.name === 'AbortError') throw new Error('请求超时');
  throw lastError;
}

/** 频道列表：角色名 → 词条 id（list 可能嵌在频道节点里）。 */
function parseChannelList(data) {
  const roots = data?.data?.list || data?.list || [];
  const rows = [];
  const visit = (items) => {
    for (const item of Array.isArray(items) ? items : []) {
      const title = String(item?.title || '').trim();
      const id = Number(item?.content_id);
      if (title && id) rows.push({ title, id, icon: item?.icon || '' });
      if (Array.isArray(item?.children) && item.children.length) visit(item.children);
      if (Array.isArray(item?.list) && item.list.length) visit(item.list);
    }
  };
  visit(roots);
  return rows;
}

/**
 * 从词条 JSON 中提取四语言语音表：
 * Map<lang, Map<normalizedTitle, [{ title, audio, content, order }]>>
 *
 * 观测枢的 name 在四个页签里都是中文标题，只有 audio_url 指向不同语言；
 * 同名的「其一 / 其二」会按数组顺序保留，供上层按台词内容配对。
 */
function parseVoiceModule(entry) {
  const page = entry?.data?.page || entry?.page || entry;
  const modules = Array.isArray(page?.modules) ? page.modules : [];
  let raw = null;
  for (const mod of modules) {
    const components = Array.isArray(mod?.components) ? mod.components : [];
    for (const comp of components) {
      if (comp?.component_id !== 'role_voice') continue;
      let payload = comp.data;
      if (typeof payload === 'string') {
        try { payload = JSON.parse(payload); } catch (_) { continue; }
      }
      if (payload && Array.isArray(payload.list)) { raw = payload; break; }
    }
    if (raw) break;
  }
  if (!raw) return null;

  const byLang = new Map();
  let order = 0;
  for (const tab of raw.list) {
    const tabName = String(tab?.tab_name || tab?.name || '').trim();
    const lang = LANGUAGES.find(item => item.tabs.includes(tabName))
      || LANGUAGES.find(item => item.label === tabName);
    if (!lang) continue;
    const rows = Array.isArray(tab?.table) ? tab.table : [];
    const byKey = byLang.get(lang.key) || new Map();
    byLang.set(lang.key, byKey);
    for (const row of rows) {
      const title = String(row?.name || '').trim();
      const key = normalizeVoiceTitle(title);
      if (!key) continue;
      let audio = String(row?.audio_url || '').trim();
      if (audio.startsWith('//')) audio = 'https:' + audio;
      // 离线下载只接受 https，解析阶段就把不可下载的 http 行丢掉。
      if (!/^https:\/\//i.test(audio)) continue;
      const list = byKey.get(key) || [];
      list.push({
        title,
        audio,
        content: String(row?.content || '').trim(),
        order: order++,
      });
      byKey.set(key, list);
    }
  }
  return byLang;
}

/** 只保留文字与数字，用于比对 wiki / 观测枢同一句台词的细微排版差异。 */
function contentKey(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .replace(/'''/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/** 字符二元组 Dice 相似度；两句台词越接近越接近 1。 */
function similarity(a, b) {
  const left = contentKey(a);
  const right = contentKey(b);
  if (!left || !right) return 0;
  if (left === right) return 1;
  if (left.length < 2 || right.length < 2) return 0;
  const grams = new Map();
  for (let i = 0; i < left.length - 1; i++) {
    const gram = left.slice(i, i + 2);
    grams.set(gram, (grams.get(gram) || 0) + 1);
  }
  let overlap = 0;
  for (let i = 0; i < right.length - 1; i++) {
    const gram = right.slice(i, i + 2);
    const count = grams.get(gram) || 0;
    if (count > 0) {
      overlap++;
      grams.set(gram, count - 1);
    }
  }
  return (2 * overlap) / (left.length + right.length - 2);
}

/** 去掉「·其一」这类序号，用于覆盖 wiki 把两条都写成「其一」的情况。 */
function titleBase(key) {
  return key.replace(/·其[一二三四五六七八九十百\d]+$/u, '');
}

/** 在候选行里按台词相似度挑一条；没有候选时返回 null。 */
function pickRow(content, rows) {
  if (!rows.length) return null;
  let best = rows[0];
  let bestScore = -1;
  for (const row of rows) {
    const score = similarity(content, row.content);
    if (score > bestScore) {
      best = row;
      bestScore = score;
    }
  }
  return best;
}

/**
 * 单条语音的标题匹配。观测枢对衣装语音有两种写法：
 *   - 闲聊：去掉「衣装·」前缀后同名（衣装·闲聊·准备 → 闲聊·准备）
 *   - 战技/爆发：去掉前缀后带「（衣装：…）」后缀
 *     （衣装·元素战技·其一 → 元素战技·其一（衣装：殷红终夜））
 * 带后缀的衣装行优先，避免错配到默认衣装的同名语音。
 */
function findSingleRow(content, key, zhByKey) {
  const exact = zhByKey.get(key) || [];
  if (exact.length) return pickRow(content, exact);
  if (!key.startsWith('衣装·')) return null;
  const bareKey = key.slice('衣装·'.length);
  const outfitRows = [];
  for (const [rowKey, rows] of zhByKey) {
    if (rowKey.startsWith(bareKey + '(衣装')) outfitRows.push(...rows);
  }
  if (outfitRows.length) return pickRow(content, outfitRows);
  return pickRow(content, zhByKey.get(bareKey) || []);
}

function summarizeLanguages(voices) {
  return LANGUAGES.map(lang => ({
    key: lang.key,
    label: lang.label,
    count: voices.filter(voice => voice.audio[lang.key]).length,
  })).filter(lang => lang.count > 0);
}

/** 没有本地语音文字时，直接按观测枢的顺序生成一份音频表。 */
function buildFromRemote(byLang) {
  const zhByKey = byLang.get('zh') || new Map();
  const rows = [];
  for (const list of zhByKey.values()) rows.push(...list);
  rows.sort((left, right) => (left.order || 0) - (right.order || 0));

  const seen = new Map();
  const voices = [];
  for (const zhRow of rows) {
    const key = normalizeVoiceTitle(zhRow.title);
    const titleIndex = seen.get(key) || 0;
    seen.set(key, titleIndex + 1);
    const audio = {};
    for (const lang of LANGUAGES) {
      const byKey = byLang.get(lang.key);
      if (!byKey) continue;
      let candidates = byKey.get(key) || [];
      const sameTitle = candidates.filter(row => row.title === zhRow.title);
      if (sameTitle.length) candidates = sameTitle;
      if (!candidates.length) continue;
      const row = candidates[Math.min(titleIndex, candidates.length - 1)];
      if (row?.audio) audio[lang.key] = row.audio;
    }
    if (Object.keys(audio).length === 0) continue;
    voices.push({ title: zhRow.title, key, audio });
  }

  const audioCount = voices.reduce((sum, voice) => sum + Object.keys(voice.audio).length, 0);
  return {
    voices,
    missing: [],
    languages: summarizeLanguages(voices),
    voice_count: voices.length,
    audio_count: audioCount,
  };
}

/** 用本地 character_voices 的标题 / 台词，把观测枢四语言音频对齐到数据库条目上。 */
function buildFromLocal(byLang, localVoices) {
  const voices = [];
  const missing = [];
  const seedVoices = (Array.isArray(localVoices) ? localVoices : [])
    .filter(voice => String(voice?.title || '').trim());
  const seedGroups = new Map();
  for (const voice of seedVoices) {
    const key = normalizeVoiceTitle(voice.title);
    if (!seedGroups.has(key)) seedGroups.set(key, []);
    seedGroups.get(key).push(voice);
  }

  // 同名条目不能用「组内第 N 条」硬套：wiki 可能把「其一 / 其二」都写成
  // 「其一」，观测枢却仍是两条不同音频。先按中文台词内容做相似度配对，
  // 再把选中的观测枢标题/序号套到其他语言页签上。
  const zhByKey = byLang.get('zh') || new Map();
  const assignment = new Map();
  for (const [key, group] of seedGroups) {
    if (group.length === 1) {
      assignment.set(group[0], findSingleRow(group[0].content, key, zhByKey));
      continue;
    }
    const base = titleBase(key);
    const pool = [];
    const seenRows = new Set();
    for (const [rowKey, rows] of zhByKey) {
      const related = rowKey === key || (base !== key && rowKey.startsWith(base + '·'));
      if (!related) continue;
      for (const row of rows) {
        if (seenRows.has(row)) continue;
        seenRows.add(row);
        pool.push(row);
      }
    }
    const usedRows = new Set();
    for (const voice of group) {
      let best = null;
      let bestScore = -1;
      for (const row of pool) {
        if (usedRows.has(row)) continue;
        const score = similarity(voice.content, row.content);
        if (score > bestScore) {
          best = row;
          bestScore = score;
        }
      }
      if (!best && pool.length) best = pool.find(row => !usedRows.has(row)) || pool[pool.length - 1];
      if (best) {
        usedRows.add(best);
        assignment.set(voice, best);
      }
    }
  }

  for (const voice of seedVoices) {
    const title = String(voice.title).trim();
    const key = normalizeVoiceTitle(title);
    const zhRow = assignment.get(voice);
    const chosenTitle = zhRow?.title || title;
    const chosenKey = normalizeVoiceTitle(chosenTitle);
    const zhTitleRows = zhRow
      ? (zhByKey.get(chosenKey) || []).filter(row => row.title === chosenTitle)
      : [];
    const titleIndex = Math.max(0, zhTitleRows.indexOf(zhRow));
    const audio = {};
    for (const lang of LANGUAGES) {
      const byKey = byLang.get(lang.key);
      if (!byKey) continue;
      let rows = byKey.get(chosenKey) || [];
      if (zhRow) {
        const sameTitle = rows.filter(row => row.title === chosenTitle);
        if (sameTitle.length) rows = sameTitle;
      }
      if (!rows.length) rows = byKey.get(key) || [];
      if (!rows.length) continue;
      const row = rows[Math.min(titleIndex, rows.length - 1)];
      if (row?.audio) audio[lang.key] = row.audio;
    }
    if (Object.keys(audio).length === 0) {
      missing.push(title);
      continue;
    }
    voices.push({ title, key, audio });
  }

  const audioCount = voices.reduce((sum, item) => sum + Object.keys(item.audio).length, 0);
  return {
    voices,
    missing,
    languages: summarizeLanguages(voices),
    voice_count: voices.length,
    audio_count: audioCount,
  };
}

/**
 * 生成单个角色的音频表。
 * 有本地语音文字时优先按标题 / 台词对齐；一条都对不上时退回观测枢原始标题，
 * 至少让 UI 能按同标题播到音频。
 */
function buildCharacterAudio({ byLang, localVoices = [] } = {}) {
  const langMap = byLang instanceof Map ? byLang : new Map();
  const local = Array.isArray(localVoices) ? localVoices : [];
  if (!local.length) return buildFromRemote(langMap);
  const built = buildFromLocal(langMap, local);
  if (built.audio_count > 0) return built;
  const remote = buildFromRemote(langMap);
  return remote.audio_count > 0 ? remote : built;
}

function findChannelRow(rows, name) {
  const clean = String(name || '').trim();
  if (!clean) return null;
  const exact = (Array.isArray(rows) ? rows : []).find(row => row.title === clean);
  if (exact) return exact;
  const base = stripNameSuffix(clean);
  if (base && base !== clean) {
    return (Array.isArray(rows) ? rows : []).find(row => row.title === base) || null;
  }
  return null;
}

function menuText(menus) {
  if (!menus) return '';
  if (Array.isArray(menus)) {
    return menus.map(item => (typeof item === 'string' ? item : item?.name || item?.title || '')).join(' ');
  }
  return String(menus);
}

/** 频道里没有时，用观测枢搜索兜底（搜索结果的角色名可能带 <em> 高亮）。 */
async function searchEntryPageId(name, {
  apiBase = DEFAULT_API_BASE,
  fetchImpl = globalThis.fetch,
  timeoutMs = 30000,
  retries = 1,
} = {}) {
  const data = await fetchJson(searchUrl(apiBase, name), { fetchImpl, timeoutMs, retries });
  const list = data?.data?.list || data?.list || [];
  const clean = String(name || '').trim();
  const base = stripNameSuffix(clean);
  const candidates = (Array.isArray(list) ? list : []).map(hit => ({
    id: Number(hit?.entry_page_id) || 0,
    name: plainText(hit?.name),
    menus: menuText(hit?.menus),
  })).filter(item => item.id);
  const isRole = item => /角色/.test(item.menus);
  const picked = candidates.find(item => item.name === clean && isRole(item))
    || candidates.find(item => item.name === clean)
    || candidates.find(item => base && item.name === base && isRole(item))
    || candidates.find(item => base && item.name === base)
    || candidates.find(item => item.name.startsWith(clean) && isRole(item))
    || candidates.find(item => item.name.startsWith(clean))
    || candidates[0];
  return picked?.id || 0;
}

async function loadChannelRows({
  apiBase = DEFAULT_API_BASE,
  fetchImpl = globalThis.fetch,
  timeoutMs = 30000,
  retries = 2,
  force = false,
} = {}) {
  const base = apiBaseOf(apiBase);
  const cached = channelCache.get(base);
  if (!force && cached && Date.now() - cached.at < CHANNEL_TTL_MS) return cached.rows;
  const data = await fetchJson(channelUrl(base), { fetchImpl, timeoutMs, retries });
  const rows = parseChannelList(data);
  if (!rows.length) throw new Error('观测枢角色频道列表为空');
  channelCache.set(base, { rows, at: Date.now() });
  return rows;
}

/**
 * 运行时抓取一个角色的四语言音频表。
 *
 * @param {object} options
 * @param {string} options.name 角色中文名
 * @param {Array<{title:string, content?:string}>} options.localVoices 本地语音文字
 * @param {Function} options.fetchImpl 注入的 fetch（主进程用 net.fetch）
 * @param {Array} [options.channelRows] 已拿到的频道列表，测试 / 批量复用
 * @param {number} [options.entryPageId] 已知词条 id，跳过频道与搜索
 */
async function fetchCharacterVoiceAudio({
  name,
  localVoices = [],
  apiBase = DEFAULT_API_BASE,
  fetchImpl = globalThis.fetch,
  channelRows = null,
  entryPageId = 0,
  timeoutMs = 30000,
  retries = 2,
} = {}) {
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('角色名不能为空');

  let id = Number(entryPageId) || 0;
  let lookupError = null;
  if (!id) {
    let rows = Array.isArray(channelRows) ? channelRows : null;
    if (!rows) {
      try {
        rows = await loadChannelRows({ apiBase, fetchImpl, timeoutMs, retries });
      } catch (error) {
        lookupError = error;
        rows = [];
      }
    }
    const hit = findChannelRow(rows, cleanName);
    id = hit?.id || 0;
  }
  if (!id) {
    try {
      id = await searchEntryPageId(cleanName, { apiBase, fetchImpl, timeoutMs, retries });
    } catch (error) {
      if (!lookupError) lookupError = error;
    }
  }
  if (!id) {
    const reason = lookupError ? `（${lookupError.message}）` : '';
    throw new Error(`观测枢没有找到角色词条: ${cleanName}${reason}`);
  }

  const entry = await fetchJson(entryUrl(apiBase, id), { fetchImpl, timeoutMs, retries });
  if (entry?.retcode !== 0) {
    throw new Error(entry?.message || `观测枢词条返回 retcode ${entry?.retcode}`);
  }
  const byLang = parseVoiceModule(entry);
  if (!byLang) throw new Error(`观测枢词条没有 role_voice 模块: ${cleanName}`);
  const built = buildCharacterAudio({ byLang, localVoices });
  if (!built.voices.length) throw new Error(`观测枢语音表为空: ${cleanName}`);

  return {
    name: cleanName,
    entry_page_id: id,
    source_url: `${PAGE_URL}${id}/detail?bbs_presentation_style=no_header&visit_device=mobile`,
    fetched_at: new Date().toISOString(),
    languages: built.languages,
    voice_count: built.voice_count,
    audio_count: built.audio_count,
    missing_count: built.missing.length,
    voices: built.voices,
  };
}

function emptyVoiceAudioCache() {
  return { schema_version: CACHE_SCHEMA_VERSION, updated_at: null, characters: {} };
}

function voiceAudioCacheFile(userDataDir) {
  return path.join(String(userDataDir || ''), 'character-voice-audio-cache.json');
}

function isUsableEntry(entry) {
  return Boolean(entry && Array.isArray(entry.voices) && entry.voices.some(voice => {
    return voice && voice.audio && Object.keys(voice.audio).length > 0;
  }));
}

function entryAudioCount(entry) {
  if (!entry || !Array.isArray(entry.voices)) return 0;
  return entry.voices.reduce((sum, voice) => sum + Object.keys(voice?.audio || {}).length, 0);
}

function readVoiceAudioCache(file) {
  if (!file || !fs.existsSync(file)) return emptyVoiceAudioCache();
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
    if (!parsed || typeof parsed !== 'object' || !parsed.characters || typeof parsed.characters !== 'object' || Array.isArray(parsed.characters)) {
      throw new Error('缓存结构不正确');
    }
    return {
      schema_version: CACHE_SCHEMA_VERSION,
      updated_at: parsed.updated_at || null,
      characters: parsed.characters,
    };
  } catch (error) {
    // 坏文件改名保留，下次抓取重新建索引；不能让一份坏缓存挡住整个语音页。
    try { fs.renameSync(file, `${file}.corrupt-${Date.now()}`); } catch (_) { /* 忽略备份失败 */ }
    console.warn('[voice-audio] 缓存读取失败，已重置:', error.message);
    return emptyVoiceAudioCache();
  }
}

function writeVoiceAudioCache(file, cache) {
  if (!file) throw new Error('缓存路径为空');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cache), 'utf-8');
  try {
    fs.renameSync(tmp, file);
  } catch (_) {
    // Windows 上 rename 覆盖已有文件可能失败，退回删旧再改名。
    try { fs.rmSync(file, { force: true }); } catch (_) {}
    fs.renameSync(tmp, file);
  }
}

function putVoiceAudioCacheEntry(cache, entry) {
  if (!cache || !isUsableEntry(entry) || !String(entry?.name || '').trim()) return false;
  if (!cache.characters || typeof cache.characters !== 'object' || Array.isArray(cache.characters)) {
    cache.characters = {};
  }
  const name = String(entry.name).trim();
  const previous = cache.characters[name];
  // 不完整的重爬不能把已经抓全的缓存改小；等下一次完整抓取再替换。
  if (isUsableEntry(previous) && entryAudioCount(entry) < entryAudioCount(previous)) return false;
  cache.characters[name] = entry;
  cache.updated_at = new Date().toISOString();
  const keys = Object.keys(cache.characters);
  if (keys.length > MAX_CACHE_CHARACTERS) {
    keys
      .sort((left, right) => {
        const leftAt = Date.parse(cache.characters[left]?.fetched_at || 0) || 0;
        const rightAt = Date.parse(cache.characters[right]?.fetched_at || 0) || 0;
        return leftAt - rightAt;
      })
      .slice(0, keys.length - MAX_CACHE_CHARACTERS)
      .forEach(key => { delete cache.characters[key]; });
  }
  return true;
}

function getVoiceAudioCacheEntry(cache, name) {
  const key = String(name || '').trim();
  if (!key || !cache?.characters || typeof cache.characters !== 'object') return null;
  if (!Object.prototype.hasOwnProperty.call(cache.characters, key)) return null;
  const entry = cache.characters[key];
  return isUsableEntry(entry) ? entry : null;
}

/** 种子与运行时缓存取较新且不比种子更缺的一份；缓存里没有音频的条目一律忽略。 */
function pickVoiceAudioEntry(seedEntry, cacheEntry, seedGeneratedAt = '') {
  const seed = isUsableEntry(seedEntry) ? seedEntry : null;
  const cached = isUsableEntry(cacheEntry) ? cacheEntry : null;
  if (!seed) return cached;
  if (!cached) return seed;
  // 爬虫可能只抓到部分语音文字：缓存条目比种子更少时不能让缓存覆盖种子，
  // 否则重跑一次不完整的爬取反而会把已有的音频条目弄丢。
  if (cached.voices.length < seed.voices.length || entryAudioCount(cached) < entryAudioCount(seed)) return seed;
  const seedAt = Date.parse(seed.fetched_at || seedGeneratedAt || 0) || 0;
  const cacheAt = Date.parse(cached.fetched_at || 0) || 0;
  return cacheAt > seedAt ? cached : seed;
}

function resetChannelCache() {
  channelCache.clear();
}

module.exports = {
  PAGE_URL,
  DEFAULT_API_BASE,
  LANGUAGES,
  CHANNEL_TTL_MS,
  MAX_CACHE_CHARACTERS,
  CACHE_SCHEMA_VERSION,
  normalizeVoiceTitle,
  stripNameSuffix,
  fetchJson,
  parseChannelList,
  parseVoiceModule,
  contentKey,
  similarity,
  titleBase,
  findSingleRow,
  buildCharacterAudio,
  findChannelRow,
  searchEntryPageId,
  loadChannelRows,
  fetchCharacterVoiceAudio,
  emptyVoiceAudioCache,
  voiceAudioCacheFile,
  readVoiceAudioCache,
  writeVoiceAudioCache,
  putVoiceAudioCacheEntry,
  getVoiceAudioCacheEntry,
  pickVoiceAudioEntry,
  resetChannelCache,
};
