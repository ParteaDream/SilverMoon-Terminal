// AI 会话气泡操作：撤回 / 编辑时统一截断「该气泡及其之后」的记录。
// 纯逻辑，便于单测；调用方决定是否重新请求模型。

export function findMessageIndex(messages, id) {
  if (!Array.isArray(messages) || !id) return -1
  return messages.findIndex((message) => message?.id === id)
}

/** 撤回：删除该气泡及其之后的所有记录 */
export function withdrawFromMessage(messages, id) {
  const index = findMessageIndex(messages, id)
  if (index < 0) return null
  return {
    index,
    removed: messages[index],
    messages: messages.slice(0, index),
  }
}

/** 编辑：替换该气泡内容，并删除它之后的记录 */
export function replaceMessageAndTruncate(messages, id, content) {
  const index = findMessageIndex(messages, id)
  if (index < 0) return null
  const text = String(content ?? '').trim()
  if (!text) return null
  const message = { ...messages[index], content: text }
  return {
    index,
    message,
    messages: [...messages.slice(0, index), message],
  }
}
