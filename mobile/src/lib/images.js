export function imageBase(ref) {
  if (!ref) return ''
  const text = String(ref).trim()
  if (!text || text.startsWith('http') || text.startsWith('data:')) return ''
  const last = text.replace(/\\/g, '/').split('/').pop() || ''
  return last.replace(/\.(png|jpe?g|webp|gif)$/i, '')
}

export function imageUrl(meta, ref) {
  const base = imageBase(ref)
  if (!base || !meta || !meta[base]) return ''
  return `./images/${encodeURIComponent(base)}.webp`
}

export function hdImageUrl(meta, ref) {
  const base = imageBase(ref)
  if (!base || !meta || !meta[base]) return ''
  return `./images-hd/${encodeURIComponent(base)}.webp`
}

export function imageColor(meta, ref) {
  const base = imageBase(ref)
  return (meta && meta[base] && meta[base][2]) || '#2b3350'
}
