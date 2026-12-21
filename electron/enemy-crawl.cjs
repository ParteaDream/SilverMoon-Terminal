/**
 * enemy-crawl.cjs — 敌情档案的纯解析层
 *
 * 数据源只有 alioth.wiki 的公开 JSON（中文目录 ch）与本地摹忆中枢地图标点：
 *   monster.json / monster/{id}.json          → 大世界敌人主档案
 *   abyss|theater|stygian.json + {id}.json    → 三类挑战的敌人出场
 *   map_marker_placements（本地 db）          → 坐标、世界 8/9 血量、抗性备注
 *
 * 这里不碰网络、不碰 Electron，主进程只负责发请求/落库，
 * 这样解析规则可以像 book-crawl.cjs 一样用 node 直接跑单测。
 */

const BASE = 'https://json.alioth.wiki/data/gi/ch';

const RES_KEYS = {
  phys: 'phys', physical: 'phys', fire: 'fire', water: 'water', elec: 'elec',
  electric: 'elec', ice: 'ice', grass: 'grass', wind: 'wind', rock: 'rock',
};

const KINGDOM_PRIORITY = [9, 10, 12, 63, 62, 61, 0, 1, 2, 3, 4, 5, 11, 8];

function normName(value) {
  return String(value == null ? '' : value)
    .replace(/<[^>]+>/g, '')
    .replace(/[「」『』]/g, '')
    .replace(/[\s\u00a0\u3000·•・∙‧]/g, '')
    .toLowerCase();
}

function cleanText(value) {
  return String(value == null ? '' : value)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\u00a0/g, ' ')
    .trim();
}

/** alioth 的 Guide 里有 @高亮# 与 <color>，这里只保留可读文本 */
function cleanMarkup(value) {
  return String(value == null ? '' : value)
    .replace(/@([^@#]*)#/g, '$1')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function colorKey(value) {
  const key = String(value == null ? '' : value).toLowerCase();
  return RES_KEYS[key] || key;
}

function resList(obj) {
  if (!obj || typeof obj !== 'object') return [];
  return Object.entries(obj)
    .filter(([, v]) => typeof v === 'number' && Number.isFinite(v))
    .map(([k, v]) => ({ key: colorKey(k), value: Math.round(v * 1000) / 1000 }));
}

function fmtHp(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  return Math.round(n).toLocaleString('en-US');
}

function slug(value) {
  return String(value || 'unknown')
    .replace(/[^0-9a-zA-Z\u4e00-\u9fff]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'unknown';
}

/** 从索引里给每只怪选一个稳定的分类：强敌/地方传奇优先于版本混合分类 */
function buildCategoryMap(index) {
  const options = new Map();
  const kingdoms = Array.isArray(index?.Kingdoms) ? index.Kingdoms : [];
  const groups = index?.KingdomMons || {};
  for (const kingdom of kingdoms) {
    const kid = Number(kingdom._id);
    for (const group of (groups[String(kid)] || [])) {
      for (const mid of (group.Monsters || [])) {
        const key = String(mid);
        if (!options.has(key)) options.set(key, []);
        options.get(key).push({ kid, label: kingdom.label || '', group: group.Name || '' });
      }
    }
  }
  const result = new Map();
  for (const [id, list] of options) {
    list.sort((a, b) => {
      const ai = KINGDOM_PRIORITY.indexOf(a.kid);
      const bi = KINGDOM_PRIORITY.indexOf(b.kid);
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
    });
    const first = list[0];
    if (!first) continue;
    let category = first.label || first.group || '其他';
    let subgroup = first.group || '';
    if (first.kid === 11 && first.group) category = first.group;
    else if (first.kid === 12) {
      // 「历经百战」是地方传奇的挑战版本，归入地方传奇，底部单独标注
      category = '地方传奇';
      subgroup = '历经百战';
    } else if ([61, 62, 63].includes(first.kid)) category = '异种魔兽';
    result.set(id, { category, subgroup });
  }
  return result;
}

function parseDetail(id, raw, template, catInfo) {
  const main = raw?.Main || {};
  const name = cleanText(main.Name || template?.Name || '');
  if (!name) return null;
  let titles = main.Title || [];
  if (!Array.isArray(titles)) titles = [titles];
  const guideSections = [];
  for (const sec of (main.Guide?.Content || [])) {
    const lines = (sec.DescList || []).map(cleanMarkup).filter(Boolean);
    if (sec.Title || lines.length) guideSections.push({ title: cleanMarkup(sec.Title || ''), lines });
  }
  const tutorial = [];
  for (const tu of (main.Tutorial || [])) {
    let images = tu.I || [];
    if (!Array.isArray(images)) images = [images];
    const text = cleanMarkup(tu.D || '');
    if (text || images.length) tutorial.push({ images, text });
  }
  const drops = (main.Drop || []).map(dr => ({ hp: dr.HP, amount: dr.Amount }));
  const icon = main.Icon || template?.Icon || '';
  return {
    id: String(id),
    source: 'alioth',
    alioth_id: /^\d+$/.test(String(id)) ? Number(id) : null,
    name_zh: name,
    name_en: null,
    title: titles.map(cleanMarkup).filter(Boolean).join(' / '),
    category: catInfo?.category || '其他',
    subgroup: catInfo?.subgroup || '',
    element: main.Color || template?.Color || '',
    hp: main.HP ?? template?.HP ?? null,
    hp_curve: main.HPCurve ?? template?.HPCurve ?? null,
    atk: main.ATK ?? null,
    atk_curve: main.ATKCurve ?? null,
    res_base: resList(main.RESBase),
    res_states: (main.RESState || []).map(st => {
      const values = {};
      for (const [k, v] of Object.entries(st || {})) {
        if (k !== 'State' && k !== 'All') values[k] = v;
      }
      return { state: st.State || '', all: st.All, values: resList(values) };
    }),
    immune: (main.Immune || []).map(colorKey),
    icon,
    codex: main.Codex || '',
    description: cleanText(main.Desc || ''),
    guide: guideSections.length ? { id: main.Guide?.ID || null, sections: guideSections } : null,
    tutorial,
    summon: main.Summon || [],
    drops,
    image_url: icon ? `https://transform.alioth.wiki/i/gi/MonsterIcon/${icon}.png?w=128&f=webp` : '',
    local_image: '',
    map_kind: '',
    base_id: null,
    is_variant: 0,
    sort_order: 0,
  };
}

function findMonster(byId, byName, id, name) {
  if (id != null && byId.has(String(id))) return byId.get(String(id));
  if (name) {
    const arr = byName.get(normName(name));
    if (arr && arr.length) return arr[0];
  }
  return null;
}

function phaseMeta(phaseIndexes) {
  const meta = new Map();
  for (const mode of ['abyss', 'theater', 'stygian']) {
    for (const p of (phaseIndexes?.[mode]?.Phases || [])) {
      meta.set(`${mode}:${p._id}`, p);
    }
  }
  return meta;
}

function buildChallengeMatcher(challenges) {
  const abyssByRange = new Map();
  const abyssByVersion = new Map();
  const byTypeVersion = new Map();
  const push = (map, key, id) => {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(id);
  };
  for (const c of (challenges || [])) {
    if (!c) continue;
    if (c.type === 'spiral_abyss' && c.start_date && c.end_date) {
      abyssByRange.set(`${String(c.start_date).slice(0, 10)}|${String(c.end_date).slice(0, 10)}`, c.id);
    }
    if (c.type === 'spiral_abyss') push(abyssByVersion, String(c.version), c.id);
    byTypeVersion.set(`${c.type}:${c.version}`, c.id);
  }
  // 期次 Time 形如 '2026/12/16 - 2027/01/16'，challenges 存 '2026-12-16'
  const normalizeRange = (period) => {
    const m = String(period || '').match(/^\s*(\d{4})[/-](\d{2})[/-](\d{2})\s*[-~—]\s*(\d{4})[/-](\d{2})[/-](\d{2})\s*$/);
    return m ? [`${m[1]}-${m[2]}-${m[3]}`, `${m[4]}-${m[5]}-${m[6]}`] : null;
  };
  const versionHit = (mode, version) => {
    const direct = byTypeVersion.get(`${mode}:${version}`);
    if (direct != null) return direct;
    for (const part of String(version || '').split(/[-~—]/).filter(Boolean)) {
      const hit = byTypeVersion.get(`${mode}:${part}`);
      if (hit != null) return hit;
    }
    return null;
  };
  return (mode, version, period) => {
    if (mode === 'spiral_abyss') {
      // 同一版本可能对应两期（正式服 + 测试服，如 7.3 的 91/92），
      // 版本号无法唯一确定期数；优先把出场记录挂到起止日期完全一致的那期。
      const range = normalizeRange(period);
      if (range) {
        const hit = abyssByRange.get(range.join('|'));
        if (hit != null) return hit;
      }
      const sameVersion = abyssByVersion.get(String(version)) || [];
      // 日期对不上且同版本多期时宁可不挂，避免把一期血量算到另一期
      return sameVersion.length === 1 ? sameVersion[0] : null;
    }
    // 剧诗的期次 Time 是月份，与 challenges 起止日期不完全对应，保持按版本匹配
    return versionHit(mode, version);
  };
}

function buildAppearances(phaseIndexes, phaseData, byId, byName, challenges) {
  const meta = phaseMeta(phaseIndexes);
  const matchChallenge = buildChallengeMatcher(challenges);

  const out = [];
  const push = (row) => {
    const challengeId = matchChallenge(row.mode, row.version, row.period);
    out.push({ ...row, challenge_id: challengeId });
  };

  for (const mode of ['abyss', 'theater', 'stygian']) {
    for (const [pid, data] of Object.entries(phaseData?.[mode] || {})) {
    if (!data) continue;
    const pm = meta.get(`${mode}:${pid}`) || {};
    const version = pm.Ver || '';
    const period = pm.Time || '';

    if (mode === 'abyss') {
      const monmap = data.Monsters || {};
      for (const floor of (data.Floors || [])) {
        const fi = floor.Index;
        for (const chamber of (floor.Chambers || [])) {
          const ci = chamber.Index;
          const half = chamber.Half;
          const level = chamber.Level;
          const loc = `${fi}层 ${fi}-${ci} ${half === 1 ? '上半' : '下半'}`;
          for (const wave of (chamber.Waves || [])) {
            for (const mm of (wave.Monsters || [])) {
              const mid = String(mm.ID);
              const info = monmap[mid] || {};
              const mo = findMonster(byId, byName, mid, info.Name);
              const name = cleanText(mo?.name_zh || info.Name || '');
              if (!name) continue;
              let note = '';
              const num = Number(mm.Num) || 1;
              if (num > 1) note = `×${num}`;
              if (mm.Shield) note += `${note ? ' ' : ''}护盾 ${JSON.stringify(mm.Shield)}`;
              push({
                enemy_id: mo?.id || '', enemy_name: name, mode: 'spiral_abyss',
                phase: `第${pid}期`, version, period,
                location: `${loc} · ${wave.Wave || ''}`.trim(),
                hp: fmtHp(mm.HP), level: String(level || ''), note,
                variant: {
                  name: cleanText(info.Name || name),
                  icon: info.Icon || null,
                  res: resList(info.RES),
                  shield: mm.Shield || null,
                  num: Number(mm.Num) || 1,
                  hp: mm.HP ?? null,
                },
                sort_order: Number(pid) || 0,
              });
            }
          }
        }
      }
    } else if (mode === 'theater') {
      const monData = data.MonsterData || {};
      for (const [bi, boss] of (data.Boss || []).entries()) {
        for (const mm of (boss.Monsters || [])) {
          const mo = findMonster(byId, byName, mm.ID);
          if (!mo) continue;
          push({
            enemy_id: mo.id, enemy_name: mo.name_zh, mode: 'imaginarium_theater',
            phase: `第${pid}期`, version, period,
            location: `Boss 战 ${bi + 1}（${boss.Time || ''}）`,
            hp: fmtHp(mm.HP), level: '', note: '',
            variant: { name: mo.name_zh, icon: mm.Icon || null, hp: mm.HP ?? null },
            sort_order: Number(pid) || 0,
          });
        }
      }
      for (const [ai, arcana] of (data.Arcana || []).entries()) {
        for (const mm of (arcana.Monsters || [])) {
          const mo = findMonster(byId, byName, mm.ID);
          if (!mo) continue;
          push({
            enemy_id: mo.id, enemy_name: mo.name_zh, mode: 'imaginarium_theater',
            phase: `第${pid}期`, version, period,
            location: `奥义战 ${ai + 1}（${arcana.Time || ''}）`,
            hp: fmtHp(mm.HP), level: '', note: '',
            variant: { name: mo.name_zh, icon: mm.Icon || null, hp: mm.HP ?? null },
            sort_order: Number(pid) || 0,
          });
        }
      }
      const mp = data.MP || {};
      for (const chamber of (data.Chambers || [])) {
        const ci = chamber._id;
        const level = chamber.Level;
        const seen = new Set();
        const ids2 = [];
        for (const cfg of (chamber.Configs || [])) ids2.push(...(mp[String(cfg)] || []));
        for (const mid of ids2) {
          const key2 = String(mid);
          if (seen.has(key2)) continue;
          seen.add(key2);
          const mo = findMonster(byId, byName, key2);
          if (!mo) continue;
          const coef = monData[key2]?.HP;
          push({
            enemy_id: mo.id, enemy_name: mo.name_zh, mode: 'imaginarium_theater',
            phase: `第${pid}期`, version, period,
            location: `第${ci}幕`, hp: coef != null ? `系数 ×${coef}` : '',
            level: String(level || ''), note: '',
            variant: { name: mo.name_zh, hp_coef: coef ?? null, level: String(level || '') },
            sort_order: Number(pid) || 0,
          });
        }
      }
    } else {
      for (const lvl of (data.Levels || [])) {
        for (const vid of (lvl.Monsters || [])) {
          const info = (data.Monsters || {})[String(vid)];
          if (!info) continue;
          const baseId = info.ID != null ? String(info.ID) : '';
          const mo = findMonster(byId, byName, baseId, info.Name);
          if (!mo) continue;
          // 危战怪物名通常是「大世界名·变体名」，用「·」前的基础名回挂大世界档案。
          // 基础名可能带「历经百战的」前缀，或本身带「愚人众·」等前缀，做一次模糊解析。
          const rawName = cleanText(info.Name || mo.name_zh || '');
          const baseName = (rawName.includes('·') ? rawName.split('·')[0] : rawName)
            .replace(/^历经百战的/, '').trim();
          let baseMon = baseName && baseName !== rawName ? findMonster(byId, byName, null, baseName) : null;
          if (!baseMon) {
            const bn = normName(baseName);
            let best = null;
            let bestScore = Infinity;
            for (const cand of byId.values()) {
              if (cand.id === mo.id || cand.category === '幽境危战') continue;
              const cn = normName(cand.name_zh);
              if (!cn || !bn) continue;
              let score = Infinity;
              if (cn === bn) score = 0;
              else if (bn.length >= 2 && (cn.includes(bn) || bn.includes(cn))) score = 10 + Math.abs(cn.length - bn.length);
              if (score < bestScore) { best = cand; bestScore = score; }
            }
            if (bestScore < 20) baseMon = best;
          }
          const target = (baseMon && baseMon.id !== mo.id) ? baseMon : mo;
          const note = (info.Buff || []).map(b => b.Name).filter(Boolean).join(' / ');
          let titles = info.Title || [];
          if (!Array.isArray(titles)) titles = [titles];
          push({
            enemy_id: target.id, enemy_name: target.name_zh, mode: 'perilous_trail',
            variant_of: mo.id !== target.id ? mo.id : null,
            phase: `第${pid}期`, version, period,
            location: `难度 ${lvl.Level}`, hp: fmtHp(info.Stats?.HP),
            level: String(info.Level || ''), note,
            variant: {
              name: cleanText(info.Name || mo.name_zh),
              title: titles.map(cleanText).filter(Boolean),
              desc: cleanText(info.Desc),
              icon: info.Icon || null,
              original_icon: info.OriginalIcon || null,
              hp: info.Stats?.HP ?? null,
              hp_mult: info.Stats?.HPMult ?? null,
              res: resList(info.RES),
              res_show: info.RESShow || null,
              shield: info.Shield || null,
              lose_hp: info.LoseHP || null,
              buffs: (info.Buff || []).map(b => ({ name: cleanText(b.Name), desc: cleanText(b.Desc) })).filter(b => b.name || b.desc),
              advantages: cleanText(info.Advantage),
              disadvantages: cleanText(info.Disadvantage),
              tutorial: cleanText(info.Tutorial),
              base_hp: info.BaseHP ?? null,
              level: info.Level ?? null,
            },
            sort_order: Number(pid) || 0,
          });
        }
      }
    }
    }
  }
  return out;
}

function parseTooltip(row) {
  let sf = row.special_function;
  if (typeof sf === 'string') {
    try { sf = JSON.parse(sf); } catch (_) { sf = {}; }
  }
  const tip = sf?.tooltip || {};
  return { title: (tip.title || row.name_zh || '').trim(), body: tip.body || '' };
}

function buildLocations(placements, monsters) {
  const byId = new Map(monsters.map(m => [String(m.id), m]));
  const byName = new Map();
  for (const m of monsters) {
    const key = normName(m.name_zh);
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(m);
  }
  const groups = new Map();
  for (const row of (placements || [])) {
    const tip = parseTooltip(row);
    if (!tip.title) continue;
    const key = normName(tip.title);
    if (!groups.has(key)) groups.set(key, { name: tip.title, rows: [], body: tip.body, matches: new Set() });
    const g = groups.get(key);
    g.rows.push(row);
    if (tip.body) g.body = tip.body;
  }

  const locations = [];
  const synthetic = [];
  let synthIndex = 0;
  for (const [key, g] of groups) {
    if (byName.has(key)) for (const m of byName.get(key)) g.matches.add(String(m.id));
    else {
      const cands = [];
      for (const [nameKey, list] of byName) {
        if (nameKey.length >= 3 && (key.includes(nameKey) || nameKey.includes(key)) &&
            Math.abs(nameKey.length - key.length) <= 6) cands.push(...list);
      }
      cands.sort((a, b) => Math.abs(normName(a.name_zh).length - key.length) - Math.abs(normName(b.name_zh).length - key.length));
      for (const m of cands.slice(0, 4)) g.matches.add(String(m.id));
    }

    let kind = 'world_boss';
    const matched = [...g.matches].map(id => byId.get(id)).filter(Boolean);
    if (g.body.includes('夜魂') && g.body.includes('试炼')) kind = 'nightsoul_trial';
    else if (g.body.includes('地方传奇')) kind = 'local_legend';
    else if (matched.some(m => m.category === '地方传奇' || m.subgroup === '历经百战')) kind = 'local_legend';

    if (!g.matches.size) {
      const first = g.rows[0] || {};
      const id = `map:${slug(g.name)}`;
      if (!byId.has(id)) {
        const cat = kind === 'nightsoul_trial' ? '夜魂试炼' : kind === 'local_legend' ? '地方传奇' : '世界Boss';
        const mon = {
          id, source: 'map', alioth_id: null, name_zh: g.name, name_en: null,
          title: (g.body.split('\n')[0] || '').trim(), category: cat, subgroup: '地图标点',
          element: '', hp: null, hp_curve: null, atk: null, atk_curve: null,
          res_base: [], res_states: [], immune: [], icon: '', codex: '',
          description: g.body, guide: null, tutorial: [], summon: [], drops: [],
          map_kind: kind, sort_order: 9000 + synthIndex++,
          image_url: '', local_image: first.image_filename || '',
        };
        synthetic.push(mon);
        byId.set(id, mon);
      }
      g.matches.add(id);
    }

    const hpLines = [];
    let resNote = '';
    const achievements = [];
    for (const line of String(g.body || '').split('\n').map(x => x.trim())) {
      if (/世界\s*[89]\s*[（(]\s*\d+级\s*[)）]/.test(line)) hpLines.push(line);
      else if (line.startsWith('•') || line.startsWith('·')) achievements.push(line.replace(/^[•·]\s*/, '').trim());
    }
    for (const line of String(g.body || '').split('\n').map(x => x.trim()).reverse()) {
      if (line && line.includes('抗') && !line.startsWith('•')) { resNote = line; break; }
    }

    for (const enemyId of g.matches) {
      const mon = byId.get(enemyId);
      if (mon && !mon.map_kind) mon.map_kind = kind;
      for (const row of g.rows) {
        const tip = parseTooltip(row);
        locations.push({
          enemy_id: enemyId,
          placement_id: row.placement_id || null,
          map_id: row.map_id || null,
          map_name: row.map_name || '',
          world_x: row.world_x ?? null,
          world_y: row.world_y ?? null,
          kind,
          tooltip_title: tip.title || row.name_zh || '',
          tooltip_body: g.body,
          world_hp: hpLines,
          res_note: resNote,
          achievements: achievements.slice(0, 3),
          image: row.image_filename || '',
        });
      }
    }
  }
  return { locations, synthetic };
}

/**
 * 「历经百战」系列是地方传奇在挑战玩法里的版本。alioth 给它们单独的怪
 * 物 ID，但图标与地方传奇一致；这里按图标（必要时按名称后缀）回挂，
 * 把出场记录并到地方传奇详情，避免列表出现两个同名强敌。
 */
function linkBattleHardened(monsters, appearances) {
  const legends = monsters.filter(m => m.category === '地方传奇' && m.subgroup !== '历经百战' && !m.is_variant)
  const byIcon = new Map()
  for (const m of legends) {
    if (!m.icon) continue
    const list = byIcon.get(m.icon) || []
    list.push(m)
    byIcon.set(m.icon, list)
  }
  const mapped = new Map()
  for (const m of monsters) {
    if (m.subgroup !== '历经百战' || m.is_variant) continue
    const stem = String(m.name_zh || '').replace(/^历经百战的|^百战兽众·/, '').trim()
    const cands = byIcon.get(m.icon) || []
    const target = cands.find(c => c.name_zh === stem || c.name_zh === m.name_zh || stem.endsWith(c.name_zh))
      || (cands.length === 1 ? cands[0] : null)
    if (!target) continue
    m.base_id = String(target.id)
    m.is_variant = 1
    mapped.set(String(m.id), target)
  }
  for (const app of appearances) {
    const target = mapped.get(String(app.enemy_id))
    if (!target) continue
    app.variant_of = app.variant_of || String(app.enemy_id)
    app.enemy_id = String(target.id)
    app.enemy_name = target.name_zh
  }
  return mapped.size
}

// alioth 索引缺失、但地图标点和官方网站仍有档案的少数敌人，用 nanoka 的
// 基础面板补齐。数据来源标注为 nanoka，仍按数字 ID 排序。
const NANOKA_SUPPLEMENTS = {
  '纯水精灵': {
    id: '20050101',
    name_zh: '纯水精灵',
    name_en: 'Oceanid',
    title: '纯水的元素生命',
    category: '元素生命',
    subgroup: '元素生命',
    element: 'Water',
    hp: 135.84,
    hp_curve: 1,
    atk: 75.36,
    atk_curve: 1,
    res_base: [],
    res_states: [],
    immune: [],
    icon: 'UI_MonsterIcon_Oceanid',
    codex: 'ELEMENTAL',
    image_url: 'https://static.nanoka.cc/assets/gi/UI_MonsterIcon_Oceanid.webp',
    description: '极纯的水元素凝结成的生命体，常与水体相伴。\n据说，水体越纯净，其中的水元素越丰沛，纯水精灵的力量就越强。又有传说认为，纯水精灵曾是来自异乡的水之亲眷。怀着已殁之神的碎片，流落到了世界各处，或许是为了让她们的神对世界的爱，循着水流广布大地…',
    guide: null,
    tutorial: [],
    summon: [],
    drops: [],
  },
}

function applyNanokaSupplements(monsters, locations) {
  let filled = 0
  for (const m of [...monsters]) {
    if (!String(m.id).startsWith('map:')) continue
    const key = String(m.name_zh || '').replace(/[「」]/g, '').trim()
    const sup = NANOKA_SUPPLEMENTS[key]
    if (!sup) continue
    const target = {
      ...m,
      ...sup,
      source: 'nanoka',
      alioth_id: null,
      local_image: `${sup.icon}.webp`,
      map_kind: m.map_kind || 'world_boss',
      sort_order: m.sort_order,
    }
    const existing = monsters.find(x => x !== m && String(x.id) === String(target.id))
    if (existing) {
      for (const l of locations) {
        if (String(l.enemy_id) === String(m.id)) l.enemy_id = String(existing.id)
      }
      monsters.splice(monsters.indexOf(m), 1)
      continue
    }
    monsters[monsters.indexOf(m)] = target
    for (const l of locations) {
      if (String(l.enemy_id) === String(m.id)) l.enemy_id = String(target.id)
    }
    filled++
  }
  return filled
}

function linkMapGroups(monsters, locations) {
  const plain = (s) => String(s || '').replace(/[「」]/g, '').trim()
  const near = (a, b) => {
    if (!a || !b || a.length !== b.length) return false
    let diff = 0
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i] && ++diff > 1) return false
    }
    return true
  }
  let added = 0
  let removed = 0
  // 先按真实名称 / title / 「A和B」组合名把地图占位档案挂到已有怪物上。
  // 例如地图上的「守望者·堕天」对应 alioth 的「开眼者」（title 含守望者·堕天），
  // 「战羊和铁爪」对应两只独立地方传奇。
  for (const sm of monsters.filter(m => String(m.id).startsWith('map:'))) {
    const key = normName(sm.name_zh)
    const parts = key.includes('和') ? key.split('和').filter(Boolean) : []
    const real = m => m !== sm && !m.is_variant && !String(m.id).startsWith('map:')
    let cands = monsters.filter(m => real(m) && (
      normName(m.name_zh) === key
      || String(m.title || '').split('/').some(t => {
        const tt = normName(t)
        return tt === key || tt.includes(key)
      })
    ))
    if (!cands.length && parts.length > 1) {
      const sets = parts.map(part => monsters.filter(m => real(m)
        && normName(m.name_zh).includes(part)))
      if (sets.every(set => set.length > 0)) {
        cands = [...new Set(sets.flat())]
      }
    }
    if (!cands.length) continue
    const source = locations.filter(l => String(l.enemy_id) === String(sm.id))
    if (!source.length) continue
    for (const c of cands) {
      const kind = c.category === '地方传奇' ? 'local_legend' : (source[0].kind || 'world_boss')
      for (const l of source) {
        if (locations.some(x => String(x.enemy_id) === String(c.id) && x.placement_id === l.placement_id)) continue
        locations.push({ ...l, enemy_id: String(c.id), kind })
        added++
      }
    }
    for (let i = locations.length - 1; i >= 0; i--) {
      if (String(locations[i].enemy_id) === String(sm.id)) locations.splice(i, 1)
    }
    const mi = monsters.indexOf(sm)
    if (mi >= 0) { monsters.splice(mi, 1); removed++ }
  }
  // 地图标点只有一条组合条目（如「赤璋寻岳府君」）时，把标点分给各成员，
  // 并移除这条没有独立属性的占位档案，避免列表里出现重复的总览项。
  for (const sm of monsters.filter(m => String(m.id).startsWith('map:'))) {
    const stem = plain(sm.name_zh)
    const cands = monsters.filter(m => m !== sm && m.category === '地方传奇' && !m.is_variant
      && plain(m.name_zh).includes('·')
      && (plain(m.name_zh).startsWith(stem + '·') || near(stem, plain(m.name_zh).split('·')[0])))
    if (!cands.length) continue
    const source = locations.filter(l => String(l.enemy_id) === String(sm.id))
    if (!source.length) continue
    for (const c of cands) {
      for (const l of source) {
        if (locations.some(x => String(x.enemy_id) === String(c.id) && x.placement_id === l.placement_id)) continue
        locations.push({ ...l, enemy_id: String(c.id), kind: 'local_legend' })
        added++
      }
    }
    for (let i = locations.length - 1; i >= 0; i--) {
      if (String(locations[i].enemy_id) === String(sm.id)) locations.splice(i, 1)
    }
    const mi = monsters.indexOf(sm)
    if (mi >= 0) { monsters.splice(mi, 1); removed++ }
  }
  // 组合型地方传奇（如「喧闹兽众」）只有一个总标点，分给同一组的地方传奇成员。
  for (const g of monsters.filter(m => m.category === '地方传奇' && !m.is_variant)) {
    const gname = plain(g.name_zh)
    if (!gname || gname.includes('·')) continue
    const source = locations.filter(l => String(l.enemy_id) === String(g.id) && l.kind === 'local_legend')
    if (!source.length) continue
    const members = monsters.filter(m => m !== g && m.category === '地方传奇' && !m.is_variant
      && plain(m.name_zh).startsWith(gname + '·'))
    for (const m of members) {
      for (const l of source) {
        if (locations.some(x => String(x.enemy_id) === String(m.id) && x.placement_id === l.placement_id)) continue
        locations.push({ ...l, enemy_id: String(m.id) })
        added++
      }
    }
  }
  return { added, removed }
}


/**
 * 「世界Boss」只是地图占位分类：能对应到 alioth 已有怪物的合并过去，
 * 找不到对应项的按语义归入已有分类，保证列表里不再出现「世界Boss」。
 */
function reclassifyWorldBoss(monsters, locations) {
  const plain = (s) => String(s || '').replace(/[「」]/g, '').trim()
  const rules = [
    { keys: ['守望者•堕天', '守望者-堕天'], category: '值得铭记的强敌', name: '守望者·堕天' },
    { keys: ['纯水精灵'], category: '元素生命' },
    { keys: ['雷音杈现', '雷音权现'], targets: ['雷音权现'] },
    { keys: ['冰风组曲'], targets: ['冰风组曲·科培琉司的劫罚', '冰风组曲·歌裴莉娅的葬送'] },
    { keys: ['深海龙蜥之群'], targets: ['深海龙蜥·原种', '深海龙蜥·啮冰', '深海龙蜥·吞雷'] },
    { keys: ['游雪护刀', '游雪的护刃'], targets: ['游雪的护刃'] },
  ]
  let merged = 0
  let reclassified = 0
  for (const sm of [...monsters.filter(m => String(m.id).startsWith('map:') && m.category === '世界Boss')]) {
    const key = plain(sm.name_zh)
    const rule = rules.find(r => r.keys.includes(key))
    if (!rule) {
      sm.category = '其他'
      sm.subgroup = ''
      reclassified++
      continue
    }
    if (rule.targets) {
      const targets = monsters.filter(m => !m.is_variant && m !== sm && rule.targets.includes(plain(m.name_zh)))
      if (targets.length) {
        const source = locations.filter(l => String(l.enemy_id) === String(sm.id))
        for (const target of targets) {
          if (!target.map_kind) target.map_kind = 'world_boss'
          for (const l of source) {
            if (locations.some(x => String(x.enemy_id) === String(target.id) && x.placement_id === l.placement_id)) continue
            locations.push({ ...l, enemy_id: String(target.id), kind: 'world_boss' })
          }
        }
        for (let i = locations.length - 1; i >= 0; i--) {
          if (String(locations[i].enemy_id) === String(sm.id)) locations.splice(i, 1)
        }
        const mi = monsters.indexOf(sm)
        if (mi >= 0) monsters.splice(mi, 1)
        merged++
        continue
      }
    }
    sm.category = rule.category
    sm.subgroup = ''
    if (rule.name) sm.name_zh = rule.name
    reclassified++
  }
  return { merged, reclassified }
}

/**
 * 同一只怪在 alioth 里可能既有本体条目又有召唤/地区重复条目（名称、图标相同）。
 * 把它们合并为一个档案，列表只保留主条目；「左道的胜义尊」这类多阶段 Boss 不合并。
 */
function mergeExactDuplicates(monsters, appearances, locations) {
  const groups = new Map()
  for (const m of monsters) {
    if (m.is_variant) continue
    if (String(m.id).startsWith('map:')) continue
    if (String(m.name_zh || '').includes('左道的胜义尊')) continue
    const list = groups.get(m.name_zh) || []
    list.push(m)
    groups.set(m.name_zh, list)
  }
  let merged = 0
  for (const list of groups.values()) {
    if (list.length < 2) continue
    const score = (m) => appearances.filter(a => String(a.enemy_id) === String(m.id)).length * 10
      + (m.category === '其他' ? 0 : 5) + (m.description ? 2 : 0) + (m.guide ? 2 : 0)
    const primary = [...list].sort((a, b) => score(b) - score(a) || Number(b.sort_order) - Number(a.sort_order))[0]
    for (const m of list) {
      if (m === primary) continue
      m.base_id = String(primary.id)
      m.is_variant = 1
      for (const app of appearances) {
        if (String(app.enemy_id) !== String(m.id)) continue
        app.variant_of = app.variant_of || String(m.id)
        app.enemy_id = String(primary.id)
        app.enemy_name = primary.name_zh
      }
      const source = locations.filter(l => String(l.enemy_id) === String(m.id))
      for (const l of source) {
        if (locations.some(x => String(x.enemy_id) === String(primary.id) && x.placement_id === l.placement_id)) continue
        locations.push({ ...l, enemy_id: String(primary.id) })
      }
      for (let i = locations.length - 1; i >= 0; i--) {
        if (String(locations[i].enemy_id) === String(m.id)) locations.splice(i, 1)
      }
      merged++
    }
  }
  return merged
}

function buildArchive({ index, details, phaseIndexes, phaseData, placements, challenges, generatedAt }) {
  const templates = index?.Templates || {};
  const catMap = buildCategoryMap(index);
  const ids = Object.keys(templates).sort();
  const monsters = [];
  for (const [order, id] of ids.entries()) {
    const mon = parseDetail(id, details?.[id], templates[id], catMap.get(id));
    if (!mon) continue;
    mon.sort_order = order;
    monsters.push(mon);
  }

  const byId = new Map(monsters.map(m => [String(m.id), m]));
  const byName = new Map();
  for (const m of monsters) {
    const key = normName(m.name_zh);
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(m);
  }

  const appearances = buildAppearances(phaseIndexes || {}, phaseData || {}, byId, byName, challenges || []);
  // 把危战变体怪物标记为 base_id + is_variant，列表只展示大世界版
  for (const app of appearances) {
    if (!app.variant_of) continue;
    const vm = byId.get(String(app.variant_of));
    if (vm && vm.id !== app.enemy_id) {
      vm.base_id = String(app.enemy_id);
      vm.is_variant = 1;
    }
  }
  // 「历经百战」= 地方传奇的挑战版本，按图标回挂到对应大世界地方传奇
  const hardened = linkBattleHardened(monsters, appearances);
  const loc = buildLocations(placements || [], monsters);
  monsters.push(...loc.synthetic);
  const grouped = linkMapGroups(monsters, loc.locations);
  const nanokaFilled = applyNanokaSupplements(monsters, loc.locations);
  const worldBoss = reclassifyWorldBoss(monsters, loc.locations);
  const duplicates = mergeExactDuplicates(monsters, appearances, loc.locations);

  return {
    meta: {
      version: '7.3',
      generated_at: generatedAt || new Date().toISOString(),
      source: 'alioth.wiki / nanoka / 摹忆中枢地图标点',
      monster_count: monsters.length,
      base_count: monsters.filter(m => !m.is_variant).length,
      variant_count: monsters.filter(m => m.is_variant).length,
      battle_hardened_linked: hardened,
      map_group_links: grouped.added,
      map_placeholders_removed: grouped.removed,
      nanoka_supplements: nanokaFilled,
      world_boss_merged: worldBoss.merged,
      world_boss_reclassified: worldBoss.reclassified,
      duplicates_merged: duplicates,
      appearance_count: appearances.length,
      location_count: loc.locations.length,
    },
    monsters,
    appearances,
    locations: loc.locations,
  };
}

module.exports = {
  BASE,
  normName,
  cleanText,
  cleanMarkup,
  resList,
  fmtHp,
  buildCategoryMap,
  parseDetail,
  buildChallengeMatcher,
  buildAppearances,
  buildLocations,
  buildArchive,
  linkMapGroups,
  applyNanokaSupplements,
  NANOKA_SUPPLEMENTS,
  reclassifyWorldBoss,
  mergeExactDuplicates,
};
