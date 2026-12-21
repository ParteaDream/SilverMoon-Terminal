// Convert the small Genshin rich-text dialect used inside Markdown articles
// ([b], [i], [color=#...]) into inline HTML before marked parses the document.
// Keep this separate from richTextHtml: Markdown must keep its newlines, lists
// and fences, so only the inline tags are converted here.
export function genshinMarkupToHtml(text) {
  if (!text) return ''
  return String(text)
    .replace(/\[color=(#[0-9a-fA-F]{3,8}|[a-zA-Z]+)\]/g, '<span style="color:$1">')
    .replace(/\[\/color\]/g, '</span>')
    .replace(/\[b\]/g, '<strong>')
    .replace(/\[\/b\]/g, '</strong>')
    .replace(/\[i\]/g, '<em>')
    .replace(/\[\/i\]/g, '</em>')
}
