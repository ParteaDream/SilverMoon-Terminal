// 角色语音离线下载：条目构造、本地协议 URL、按角色/类型分组。
import { cleanVoiceText, makeVoiceDownloadKey } from './voiceAudio.mjs'

const AUDIO_KEYS = ['zh', 'ja', 'en', 'ko']

export function voiceMediaUrl(file) {
  if (!file) return ''
  return `voice-media://${encodeURIComponent(String(file).replace(/\\/g, '/'))}`
}

/** 把页面里的 voice（已合并在线 audio）转成主进程可下载的 manifest 条目。 */
export function voiceToDownloadEntry(character, voice) {
  if (!character || !voice) return null
  const audio = {}
  for (const key of AUDIO_KEYS) {
    const url = voice.audio?.[key]
    if (typeof url === 'string' && /^https:\/\//i.test(url)) audio[key] = url
  }
  const occurrence = Number(voice.occurrence) || 0
  return {
    key: voice.downloadKey || makeVoiceDownloadKey(character.id, voice.category, voice.title, occurrence),
    character_id: character.id,
    character_name: character.name_zh || '',
    card_art: character.card_art || null,
    category: voice.category || '角色语音',
    title: voice.title || '',
    content: cleanVoiceText(voice.content || ''),
    sort_order: Number(voice.sort_order) || 0,
    occurrence,
    audio,
  }
}

export function entryAudioCount(entry) {
  return AUDIO_KEYS.filter(key => entry?.audio?.[key]).length
}

/**
 * @param {Array} voices 已带 character_id / character_name / card_art 的下载条目
 * @param {'character'|'category'} mode
 */
export function groupVoiceDownloads(voices, mode = 'character') {
  const groups = new Map()
  for (const voice of voices || []) {
    const isCharacter = mode === 'character'
    const key = isCharacter
      ? `c:${voice.character_id ?? 'unknown'}`
      : `t:${voice.category || '角色语音'}`
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        mode,
        name: isCharacter
          ? (voice.character_name || `角色 ${voice.character_id ?? ''}`)
          : (voice.category || '角色语音'),
        cardArt: isCharacter ? (voice.card_art || null) : null,
        characterId: isCharacter ? voice.character_id : null,
        voices: [],
      })
    }
    groups.get(key).voices.push(voice)
  }
  const result = [...groups.values()]
  for (const group of result) group.count = group.voices.length
  result.sort((a, b) => {
    if (mode === 'character') return a.name.localeCompare(b.name, 'zh')
    return a.name.localeCompare(b.name, 'zh')
  })
  return result
}

export function formatDownloadSize(bytes) {
  const value = Number(bytes) || 0
  if (value <= 0) return '0 B'
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / 1024 / 1024).toFixed(1)} MB`
}
