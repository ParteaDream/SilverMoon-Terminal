/**
 * release-date.cjs — 角色「上线日期」的校正规则（主进程爬虫与数据修复脚本共用）
 *
 * 单独成文件的原因和 weapon-names.cjs 一样：这套规则两边必须完全一致，
 * 任何一边单独改都会让爬虫写进去的日期和修复脚本算出来的日期对不上。
 *
 * ── 为什么要校正 ──
 * nanoka 的 `chara_info.release_date` 直接取自游戏数据，**并不等于国服开池日**。
 * 用 nanoka 7.1.51 全量 126 名角色与本地 wishes 表的开池日逐条核对：
 *   · 51 名比国服早一天 —— 3.1 起所有随版本上线的角色，另有阿贝多 / 魈 / 烟绯
 *   · 3  名比国服晚一天 —— 钟离、辛焱（2020-12-02 → 12-01）、希格雯（2024-06-26 → 06-25）
 *   · 49 名本来就是国服开池日 —— 神里绫华 / 雷电将军 / 申鹤 / 夜兰 / 提纳里 / 妮露 …
 *   · 23 名没有开池日可对齐 —— 2020-09-15 常驻池角色与旅行者，原样保留
 * 所以**不能一律 +1 天**：那会把 49 条本来正确的数据一起改坏。
 *
 * ── 规则：本地卡池日历对齐 ──
 * 本地 wishes 表的开池日就是国服日期，用它做锚点，把 nanoka 的日期吸附到 ±1 天内的开池日：
 *   D 本身是开池日   → 保留（nanoka 就是对的）
 *   D + 1 是开池日   → 取 D + 1（nanoka 早一天，绝大多数情况）
 *   D - 1 是开池日   → 取 D - 1（nanoka 晚一天，钟离 / 希格雯）
 * 日历里查不到（新版本刚上线、wishes 还没补）时，退回 nanoka 自己的约定：
 *   随版本上线的角色时间戳落在 00:00:00，且日期晚于日历里最后一个开池日 → +1 天；
 *   下半池角色时间戳落在 18:00:00（日期本来就是对的）→ 原样保留。
 * 其余情况（2020-09-15 常驻池角色等特殊日期）一律原样保留，不猜。
 */

/** nanoka 未设定上线日期时给的是 Unix 纪元时间戳（旅行者、未实装角色） */
const EPOCH_DATE = '1970-01-01';

/** 随版本上线的角色时间戳落在当天 00:00:00；下半池角色落在 18:00:00 */
const VERSION_LAUNCH_TIME = '00:00:00';

/** '2022-09-27 00:00:00' → { date:'2022-09-27', time:'00:00:00' }；非法输入返回空串 */
function parseDatePrefix(raw) {
  const m = String(raw == null ? '' : raw).trim().match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}:\d{2}))?/);
  if (!m) return { date: '', time: '' };
  return { date: m[1], time: m[2] || '' };
}

/** 'YYYY-MM-DD' 加减天数（纯日期运算，不经过本地时区） */
function addDays(isoDate, days) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d) + days * 86400000);
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${mm}-${dd}`;
}

/**
 * 从 wishes.start_date 的原始值里收集可用的开池日。
 * 只认 `YYYY-MM-DD`：'2022/6/21 18:00:00' 这类历史脏数据直接跳过，绝不猜。
 * @param {Iterable<string>} rawValues
 * @returns {Set<string>}
 */
function collectBannerStartDates(rawValues) {
  const set = new Set();
  for (const v of rawValues || []) {
    const { date } = parseDatePrefix(v);
    if (date) set.add(date);
  }
  return set;
}

/**
 * 把 nanoka 的上线日期校正到国服开池日。
 * @param {string} raw nanoka 的 chara_info.release_date，如 '2022-09-27 00:00:00'
 * @param {Set<string>|Iterable<string>} bannerStartDates 本地 wishes 表的开池日集合
 * @returns {{date:string, raw:string, action:'empty'|'exact'|'plus1'|'minus1'|'plus1-new-version'|'unmatched'}}
 *   date 为空串表示 nanoka 没有有效日期（纪元时间戳 / 字段缺失），调用方应跳过写入。
 */
function normalizeReleaseDate(raw, bannerStartDates) {
  const rawStr = String(raw == null ? '' : raw);
  const { date, time } = parseDatePrefix(rawStr);
  if (!date || date === EPOCH_DATE) return { date: '', raw: rawStr, action: 'empty' };

  const starts = bannerStartDates instanceof Set ? bannerStartDates : collectBannerStartDates(bannerStartDates);

  if (starts.has(date)) return { date, raw: rawStr, action: 'exact' };

  const next = addDays(date, 1);
  if (starts.has(next)) return { date: next, raw: rawStr, action: 'plus1' };

  const prev = addDays(date, -1);
  if (starts.has(prev)) return { date: prev, raw: rawStr, action: 'minus1' };

  // 日历里还没有这个版本：新角色一律晚于日历中最后一个开池日
  if (time === VERSION_LAUNCH_TIME && starts.size > 0) {
    let last = '';
    for (const s of starts) if (s > last) last = s;
    if (date > last) return { date: next, raw: rawStr, action: 'plus1-new-version' };
  }

  return { date, raw: rawStr, action: 'unmatched' };
}

/** 需要写回数据库的校正（相对 nanoka 原值发生了变化） */
function isCorrected(result) {
  return result.action === 'plus1' || result.action === 'minus1' || result.action === 'plus1-new-version';
}

/** 校正结果的可读说明，用于日志 */
function describeAction(action) {
  switch (action) {
    case 'plus1': return 'nanoka 早一天 → +1';
    case 'minus1': return 'nanoka 晚一天 → -1';
    case 'plus1-new-version': return '新版本角色（日历未收录）→ +1';
    case 'exact': return '与国服开池日一致';
    case 'unmatched': return '与卡池日历对不上，原样保留';
    default: return '无有效日期';
  }
}

module.exports = {
  EPOCH_DATE,
  VERSION_LAUNCH_TIME,
  parseDatePrefix,
  addDays,
  collectBannerStartDates,
  normalizeReleaseDate,
  isCorrected,
  describeAction,
};
