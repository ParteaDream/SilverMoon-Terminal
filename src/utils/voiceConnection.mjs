// ═════════════════════════════════════════════════════════════════
// voiceConnection.mjs — 角色语音在线音频的连通性探测地址（纯逻辑）
//
// 指示灯只关心「在线音频源是否可达」，不关心某一条音频是否存在，
// 所以探测目标是音频链接的 origin（例如 https://uploadstatic.mihoyo.com/），
// 而不是带文件名 / 查询串的具体音频地址。
// ═════════════════════════════════════════════════════════════════

/** 观测枢音频默认走 uploadstatic；没有可播放地址时用它兜底探测。 */
export const VOICE_PROBE_FALLBACK_URL = 'https://uploadstatic.mihoyo.com/'

/** 取出可探测的 http(s) origin；本地 voice-media:// 等协议返回空串。 */
export function safeVoiceOrigin(value) {
  if (typeof value !== 'string' || !value.trim()) return ''
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
    return url.origin
  } catch (_) {
    return ''
  }
}

/**
 * 从当前角色语音里挑一个在线音频地址，返回它的 origin + '/'。
 * 优先当前语言，其次其它语言；下载条目回退到条目里保留的远程 URL。
 * 全都没有在线地址时，用观测枢音频 CDN 兜底，保证指示灯仍能反映网络状态。
 */
export function pickVoiceProbeUrl(voices = [], lang = 'zh') {
  const list = Array.isArray(voices) ? voices : []
  for (const voice of list) {
    const audio = voice?.audio
    if (!audio || typeof audio !== 'object') continue
    const candidates = [audio[lang], ...Object.values(audio)]
    for (const raw of candidates) {
      const url = typeof raw === 'string' ? raw : raw?.url
      const origin = safeVoiceOrigin(url)
      if (origin) return `${origin}/`
    }
  }
  return VOICE_PROBE_FALLBACK_URL
}

/** 面板 / 提示里显示的主机名。 */
export function voiceProbeHost(value) {
  const origin = safeVoiceOrigin(value)
  if (!origin) return ''
  try {
    return new URL(origin).hostname
  } catch (_) {
    return ''
  }
}
