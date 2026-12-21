/**
 * birthdayCalendar.mjs — 角色生日日历的纯逻辑
 *
 * 生日在基准库里是 `MM-DD` 文本；旧数据里也出现过 `1-14` 这种没补零的写法，
 * 因此所有入口都先走 parseBirthday()，不要直接 slice() / split()。
 * 角色生日按年重复，月历只需要 year + month 定位星期；2 月 29 日在平年
 * 顺延显示在 2 月 28 日，由 birthdaysForCell() 统一处理。
 */

export const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日']

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
const BIRTHDAY_RE = /^\s*(\d{1,2})\s*-\s*(\d{1,2})\s*$/

export function pad2(value) {
  return String(value).padStart(2, '0')
}

export function isLeapYear(year) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
}

/** 某年某月的天数；month 越界返回 0 */
export function daysInMonth(year, month) {
  if (!Number.isInteger(month) || month < 1 || month > 12) return 0
  if (month === 2 && isLeapYear(year)) return 29
  return DAYS_IN_MONTH[month - 1]
}

/**
 * 解析生日文本。
 * @returns {{ month: number, day: number } | null}
 */
export function parseBirthday(raw) {
  if (raw == null) return null
  const match = BIRTHDAY_RE.exec(String(raw))
  if (!match) return null
  const month = Number(match[1])
  const day = Number(match[2])
  if (month < 1 || month > 12) return null
  // 用闰年校验，允许 02-29；具体年份能不能显示由月历决定
  if (day < 1 || day > daysInMonth(2000, month)) return null
  return { month, day }
}

/** @returns {string | null} 补零后的 `MM-DD` */
export function formatBirthday(info) {
  if (!info) return null
  return `${pad2(info.month)}-${pad2(info.day)}`
}

export function normalizeBirthday(raw) {
  return formatBirthday(parseBirthday(raw))
}

/**
 * 建立 `MM-DD` → 角色[] 的索引。
 * 返回的条目带 birthday（已补零）与 birthdayInfo，原对象不会被修改。
 */
export function buildBirthdayIndex(characters) {
  const byDate = new Map()
  for (const character of characters || []) {
    const info = parseBirthday(character?.birthday)
    if (!info) continue
    const key = formatBirthday(info)
    if (!byDate.has(key)) byDate.set(key, [])
    byDate.get(key).push({ ...character, birthday: key, birthdayInfo: info })
  }
  for (const list of byDate.values()) {
    list.sort((a, b) => (
      String(a.name_zh || '').localeCompare(String(b.name_zh || ''), 'zh-Hans-CN')
      || Number(a.id) - Number(b.id)
    ))
  }
  return byDate
}

/**
 * 某一天的寿星。平年 2 月 28 日会带上 02-29 出生的角色。
 */
export function birthdaysForCell(index, year, month, day) {
  // 平年没有 2 月 29 日这个格子；不要把寿星从“不存在的日期”里取出来
  if (day < 1 || day > daysInMonth(year, month)) return []
  const items = (index.get(`${pad2(month)}-${pad2(day)}`) || []).slice()
  if (month === 2 && day === 28 && !isLeapYear(year)) {
    const leapDay = index.get('02-29')
    if (leapDay?.length) items.push(...leapDay)
  }
  return items
}

/** 12 个月的生日人数（2 月含 02-29） */
export function countBirthdaysByMonth(index) {
  const counts = Array(12).fill(0)
  for (const [key, list] of index) {
    const month = Number(key.slice(0, 2))
    if (month >= 1 && month <= 12) counts[month - 1] += list.length
  }
  return counts
}

/**
 * 月历格子：周一开头，前后补 null；至少 5 行，最多 6 行。
 * @returns {(number | null)[]}
 */
export function buildMonthCells(year, month) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return []
  const total = daysInMonth(year, month)
  // 周一 = 0，周日 = 6
  const lead = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7
  const cells = Array(lead).fill(null)
  for (let day = 1; day <= total; day++) cells.push(day)
  while (cells.length < 35 || cells.length % 7 !== 0) cells.push(null)
  return cells
}
