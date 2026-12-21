/**
 * GOOD 快照里旅行者会按元素出现多条，key 都叫 Traveler；直接拿 char.key 当
 * React key 会触发 duplicate key 警告。这里把 key + 元素（或元素 ID）拼起来，
 * 再带 index 兜底，保证同一次渲染里的 key 唯一。
 */
export function goodCharacterRowKey(character, index = 0) {
  const base = character?.key || character?.name || character?.nameEn || 'character'
  const variant = character?.element || character?.elementId || character?.element_id || ''
  return `${base}::${variant}::${index}`
}
