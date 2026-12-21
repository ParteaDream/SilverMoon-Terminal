// ═════════════════════════════════════════════════════════════════
// shareCardMeta.mjs — 分享卡的文件名 / 日期等小工具
// ═════════════════════════════════════════════════════════════════

function pad2(n) { return String(n).padStart(2, '0') }

export function formatDateLabel(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** 去掉路径不允许的字符；导出文件名最多 48 字 */
export function sanitizeShareFileName(name, fallback = '条目') {
  const safe = String(name || '')
    .replace(/[\\/:*?"<>|\n\r\t]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48)
  return safe || fallback
}

export function shareCardFileName(spec, d = new Date()) {
  const stamp = `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}`
  const prefix = spec?.filePrefix || spec?.eyebrow || '分享'
  return `${sanitizeShareFileName(prefix, '分享')}-${sanitizeShareFileName(spec?.title, '条目')}-${stamp}.png`
}
