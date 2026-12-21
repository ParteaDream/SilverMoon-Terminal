// 角色语音音频：标题归一化、语言表与纯查询逻辑。
// 构建脚本（scripts/build-character-voice-audio-seed.mjs）与渲染层共用，
// 保证「种子里的 key」和「运行期查询用的 key」完全一致。

export const VOICE_LANGUAGES = [
  { key: 'zh', label: '汉语', short: '中' },
  { key: 'ja', label: '日语', short: '日' },
  { key: 'en', label: '英语', short: '英' },
  { key: 'ko', label: '韩语', short: '韩' },
]

export function cleanVoiceText(text) {
  return String(text ?? '').replace(/'{2,}/g, '').replace(/\r\n?/g, '\n').trim()
}

/**
 * 标题归一化：NFKC → 去掉全部空白 → 去掉结尾省略号 → 去掉首尾残留标点。
 * 观测枢与 bilibili wiki 的差异只有空白、省略号和少量全半角标点。
 */
export function normalizeVoiceTitle(title) {
  return String(title ?? '')
    .normalize('NFKC')
    .replace(/\s+/gu, '')
    .replace(/(?:…+|\.{3,}|·{2,})+$/u, '')
    .replace(/^[….\u3002·]+|[….\u3002·]+$/gu, '')
}

/**
 * 把单个角色的音频种子项转成 Map<归一化标题, audio[]>。
 * 观测枢偶有同名条目（如菈乌玛两个「早上好…」），必须保留出现顺序，
 * 与 character_voices 中同标题的先后顺序一一对应，不能只留最后一条。
 */
export function buildVoiceAudioIndex(characterAudio) {
  const index = new Map()
  for (const voice of characterAudio?.voices || []) {
    const key = voice?.key || normalizeVoiceTitle(voice?.title)
    if (!key) continue
    if (!index.has(key)) index.set(key, [])
    index.get(key).push(voice.audio || {})
  }
  return index
}

/**
 * @param {number} occurrence 同标题语音在本角色内的出现序号（从 0 开始）
 */
export function findVoiceAudio(index, title, occurrence = 0) {
  if (!index || !index.size) return null
  const key = normalizeVoiceTitle(title)
  if (!key) return null
  const list = index.get(key)
  if (!list?.length) return null
  return list[occurrence] || null
}

/**
 * 离线下载条目的稳定 key：角色 + 分类 + 归一化标题 + 同标题序号。
 * 不依赖 character_voices.id（开发者工具重爬会重建 id），重爬后仍能对上已下载文件。
 */
export function makeVoiceDownloadKey(characterId, category, title, occurrence = 0) {
  return [
    characterId ?? '',
    category || '角色语音',
    normalizeVoiceTitle(title),
    Number(occurrence) || 0,
  ].join('|')
}

export function voiceHasAudio(audio, lang = 'zh') {
  return Boolean(audio && audio[lang])
}

export function pickVoiceLanguage(languages, preferred = 'zh') {
  const list = Array.isArray(languages) ? languages.filter(l => l && l.count > 0) : []
  if (!list.length) return preferred
  if (list.some(l => l.key === preferred)) return preferred
  return list[0].key
}

export function formatAudioTime(seconds) {
  const value = Number(seconds)
  if (!Number.isFinite(value) || value <= 0) return '0:00'
  const total = Math.floor(value)
  const mins = Math.floor(total / 60)
  const secs = total % 60
  return `${mins}:${String(secs).padStart(2, '0')}`
}

export function voiceCategoryCounts(voices) {
  const counts = new Map()
  for (const voice of voices || []) {
    const category = voice?.category || '角色语音'
    counts.set(category, (counts.get(category) || 0) + 1)
  }
  return counts
}
