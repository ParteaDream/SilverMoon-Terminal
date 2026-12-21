// ═════════════════════════════════════════════════════════════════
// stripMarkup.mjs — 富文本标记 → 纯文本
//
// 单独拆出来是为了让 node 侧（分享卡 spec、爬虫脚本）也能直接 import：
// colorMarkup.js 顶部依赖 React / NoteSpan，node 无法解析 .jsx。
// colorMarkup.js 仍然 re-export 这个函数，原有 import 点不需要改。
// ═════════════════════════════════════════════════════════════════

/** 去掉 [color=…] [b] [i] [note="…"] 标记，保留文字 */
export function stripFormatting(text) {
  if (!text || typeof text !== 'string') return text || ''
  return text
    .replace(/\[color=(?:#[0-9a-fA-F]{3,8}|[a-zA-Z]+)\]/g, '')
    .replace(/\[\/color\]/g, '')
    .replace(/\[b\]/g, '')
    .replace(/\[\/b\]/g, '')
    .replace(/\[i\]/g, '')
    .replace(/\[\/i\]/g, '')
    .replace(/\[note="[^"]*"\]/g, '')
    .replace(/\[\/note\]/g, '')
}
