import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check, Download, FolderDown, ListMusic, Loader2, Mic2, Pause, Play,
  Search, Trash2, Volume2, VolumeX, X,
} from 'lucide-react'
import {
  VOICE_LANGUAGES, cleanVoiceText, findVoiceAudio,
} from '../../utils/voiceAudio.mjs'
import {
  entryAudioCount, voiceMediaUrl, voiceToDownloadEntry,
} from '../../utils/voiceDownload.mjs'

const ALL = '__all__'

function sourceOf(value) {
  if (typeof value === 'string' && value) return value
  if (value?.file) return voiceMediaUrl(value.file)
  if (value?.url) return value.url
  return ''
}

function VoiceAvatar({ character, src, size = 28 }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => { setFailed(false) }, [src])
  const label = String(character?.name || '?').slice(0, 1)
  if (src && !failed) {
    return (
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        onError={() => setFailed(true)}
        className="shrink-0 rounded-full object-cover ring-1 ring-white/10"
        style={{ width: size, height: size }}
      />
    )
  }
  return (
    <span
      className="grid shrink-0 place-items-center rounded-full bg-surface-700 text-[10px] font-semibold text-surface-300 ring-1 ring-white/10"
      style={{ width: size, height: size }}
    >
      {label}
    </span>
  )
}

function Chip({ active, onClick, children, title }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={`h-6 rounded-md border px-2 text-[9px] whitespace-nowrap transition-colors ${
        active
          ? 'border-violet-400/40 bg-violet-500/15 text-violet-200'
          : 'border-surface-600/30 text-surface-400 hover:border-surface-500/50 hover:text-surface-200'
      }`}
    >
      {children}
    </button>
  )
}

export default function VoiceLibrary({
  voices,
  characters,
  avatars,
  initialCharacterId,
  initialNonce,
  playingVoiceId,
  audioStatus,
  language,
  onPlay,
  onLanguage,
  loadAudioIndex,
  onDownloadsChanged,
}) {
  const [mode, setMode] = useState('online')
  const [onlineCharId, setOnlineCharId] = useState(() => Number(initialCharacterId) || null)
  const [downloadCharKey, setDownloadCharKey] = useState('')
  const [charQuery, setCharQuery] = useState('')
  const [category, setCategory] = useState(ALL)
  const [query, setQuery] = useState('')
  const [filterLang, setFilterLang] = useState('all')
  const [selectedId, setSelectedId] = useState(null)
  const [idAsc, setIdAsc] = useState(true)
  const [downloads, setDownloads] = useState([])
  const [downloadsStatus, setDownloadsStatus] = useState('idle')
  const [audioIndex, setAudioIndex] = useState(null)
  const [audioLoading, setAudioLoading] = useState(false)
  const [busyKey, setBusyKey] = useState('')
  const [progress, setProgress] = useState(null)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const noticeTimer = useRef(null)

  const flash = useCallback((message) => {
    setNotice(message)
    clearTimeout(noticeTimer.current)
    noticeTimer.current = setTimeout(() => setNotice(''), 2600)
  }, [])
  useEffect(() => () => clearTimeout(noticeTimer.current), [])

  const characterById = useMemo(
    () => Object.fromEntries((characters || []).map((item) => [Number(item.id), item])),
    [characters],
  )

  const voiceCharacters = useMemo(() => {
    const counts = new Map()
    for (const voice of voices || []) {
      counts.set(Number(voice.character_id), (counts.get(Number(voice.character_id)) || 0) + 1)
    }
    return (characters || [])
      .filter((character) => counts.get(Number(character.id)))
      .map((character) => ({ ...character, count: counts.get(Number(character.id)) }))
      .sort((a, b) => (Number(a.id) || 0) - (Number(b.id) || 0) || a.name.localeCompare(b.name, 'zh-Hans-CN'))
  }, [characters, voices])

  useEffect(() => {
    if (onlineCharId && voiceCharacters.some((item) => Number(item.id) === Number(onlineCharId))) return
    if (voiceCharacters.length) setOnlineCharId(Number(voiceCharacters[0].id))
  }, [onlineCharId, voiceCharacters])

  useEffect(() => {
    if (!initialCharacterId) return
    const id = Number(initialCharacterId)
    if (!Number.isFinite(id)) return
    setMode('online')
    setOnlineCharId(id)
    setCategory(ALL)
    setCharQuery('')
    setQuery('')
    setFilterLang('all')
    // initialNonce 让同一角色的再次召唤也能重置定位。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialCharacterId, initialNonce])

  const selectedCharacter = characterById[Number(onlineCharId)] || null

  useEffect(() => {
    let cancelled = false
    if (!selectedCharacter?.name) {
      setAudioIndex(null)
      return undefined
    }
    setAudioLoading(true)
    setAudioIndex(null)
    loadAudioIndex(selectedCharacter.name)
      .then((index) => { if (!cancelled) setAudioIndex(index) })
      .catch(() => { if (!cancelled) setAudioIndex(null) })
      .finally(() => { if (!cancelled) setAudioLoading(false) })
    return () => { cancelled = true }
  }, [selectedCharacter?.name, loadAudioIndex])

  const loadDownloads = useCallback(async () => {
    const api = window.electronAPI?.getVoiceDownloads
    if (typeof api !== 'function') {
      setDownloadsStatus('missing')
      return
    }
    setDownloadsStatus('loading')
    try {
      const result = await api()
      if (result?.success) {
        setDownloads(Array.isArray(result.data?.entries) ? result.data.entries : [])
        setDownloadsStatus('ready')
      } else {
        setDownloadsStatus('error')
      }
    } catch (_) {
      setDownloadsStatus('error')
    }
  }, [])

  useEffect(() => { loadDownloads() }, [loadDownloads])

  useEffect(() => {
    const subscribe = window.electronAPI?.onVoiceDownloadProgress
    if (typeof subscribe !== 'function') return undefined
    return subscribe((event) => {
      if (!event) return
      if (event.phase === 'done') {
        setProgress(null)
        flash(`下载完成：新增 ${event.downloaded || 0} 个音频${event.failed ? `，失败 ${event.failed} 个` : ''}`)
        loadDownloads()
        onDownloadsChanged?.()
      } else {
        setProgress({
          done: event.done || 0,
          total: event.total || 0,
          title: event.current?.title || '',
        })
      }
    })
  }, [flash, loadDownloads, onDownloadsChanged])

  const onlineVoices = useMemo(() => {
    if (!onlineCharId) return []
    return (voices || [])
      .filter((voice) => Number(voice.character_id) === Number(onlineCharId))
      .map((voice) => ({
        ...voice,
        audio: voice.audio || (audioIndex ? findVoiceAudio(audioIndex, voice.title, voice.occurrence) : null),
      }))
  }, [voices, onlineCharId, audioIndex])

  const onlineCategories = useMemo(() => {
    const map = new Map()
    for (const voice of onlineVoices) {
      const key = voice.category || '角色语音'
      map.set(key, (map.get(key) || 0) + 1)
    }
    return [...map.entries()].map(([key, count]) => ({ key, count }))
  }, [onlineVoices])

  const downloadGroups = useMemo(() => {
    const map = new Map()
    for (const entry of downloads) {
      const key = String(entry.character_id || entry.character_name || 'unknown')
      if (!map.has(key)) {
        map.set(key, {
          key,
          character_id: entry.character_id,
          name: entry.character_name || '未知角色',
          card_art: entry.card_art,
          count: 0,
        })
      }
      map.get(key).count += 1
    }
    return [...map.values()].sort((a, b) => (Number(a.character_id) || 0) - (Number(b.character_id) || 0) || a.name.localeCompare(b.name, 'zh-Hans-CN'))
  }, [downloads])

  useEffect(() => {
    if (downloadCharKey && downloadGroups.some((group) => group.key === downloadCharKey)) return
    if (downloadGroups.length) setDownloadCharKey(downloadGroups[0].key)
    else setDownloadCharKey('')
  }, [downloadCharKey, downloadGroups])

  const downloadVoices = useMemo(() => {
    if (!downloadCharKey) return []
    return downloads.filter((entry) => String(entry.character_id || entry.character_name || 'unknown') === downloadCharKey)
  }, [downloads, downloadCharKey])

  const downloadCategories = useMemo(() => {
    const map = new Map()
    for (const voice of downloadVoices) {
      const key = voice.category || '角色语音'
      map.set(key, (map.get(key) || 0) + 1)
    }
    return [...map.entries()].map(([key, count]) => ({ key, count }))
  }, [downloadVoices])

  const activeCategories = mode === 'downloads' ? downloadCategories : onlineCategories
  const sourceVoices = mode === 'downloads' ? downloadVoices : onlineVoices

  useEffect(() => {
    if (category === ALL) return
    if (!activeCategories.some((item) => item.key === category)) setCategory(ALL)
  }, [activeCategories, category])

  const keyword = query.trim().toLowerCase()
  const filteredVoices = useMemo(() => {
    return sourceVoices.filter((voice) => {
      if (category !== ALL && (voice.category || '角色语音') !== category) return false
      if (keyword) {
        const hay = `${voice.title || ''} ${voice.content || ''}`.toLowerCase()
        if (!hay.includes(keyword)) return false
      }
      if (filterLang !== 'all' && !sourceOf(voice.audio?.[filterLang])) return false
      return true
    })
  }, [sourceVoices, category, keyword, filterLang])

  useEffect(() => {
    if (!filteredVoices.length) return
    if (filteredVoices.some((voice) => voice.id === selectedId || voice.key === selectedId)) return
    setSelectedId(filteredVoices[0].id ?? filteredVoices[0].key)
  }, [filteredVoices, selectedId])

  const selectedVoice = useMemo(() => {
    const found = filteredVoices.find((voice) => (voice.id ?? voice.key) === selectedId)
    return found || filteredVoices[0] || null
  }, [filteredVoices, selectedId])

  const languageOptions = useMemo(() => VOICE_LANGUAGES.map((item) => {
    let count = 0
    for (const voice of sourceVoices) {
      if (sourceOf(voice.audio?.[item.key])) count += 1
    }
    return { ...item, count }
  }), [sourceVoices])

  const anyAudio = languageOptions.some((item) => item.count > 0)
  const downloadedKeys = useMemo(() => new Set(downloads.map((entry) => entry.key)), [downloads])

  const audioFor = useCallback(async (voice) => {
    if (voice?.audio && VOICE_LANGUAGES.some((item) => sourceOf(voice.audio[item.key]))) return voice.audio
    if (!voice?.speakerName) return null
    const index = await loadAudioIndex(voice.speakerName)
    return findVoiceAudio(index, voice.title, voice.occurrence)
  }, [loadAudioIndex])

  const downloadVoice = useCallback(async (voice) => {
    if (!voice || busyKey) return
    const api = window.electronAPI?.downloadVoiceAudio
    if (typeof api !== 'function') {
      setError('当前版本不支持离线下载。')
      return
    }
    const key = voice.downloadKey || voice.key || `voice:${voice.id}`
    setBusyKey(key)
    setError('')
    try {
      const audio = await audioFor(voice)
      const entry = voiceToDownloadEntry(
        { id: voice.character_id, name_zh: voice.speakerName, card_art: voice.card_art },
        { ...voice, audio },
      )
      if (!entry || entryAudioCount(entry) === 0) throw new Error('这条语音暂时没有可下载的音频')
      const result = await api({
        id: `voice-${Date.now()}`,
        kind: 'single',
        label: `${voice.speakerName || '角色'} · ${voice.title}`,
        entries: [entry],
      })
      if (!result?.success) throw new Error(result?.error || '下载失败')
      const saved = Number(result.data?.savedEntries) || 0
      if (!saved && result.data?.success === false) {
        throw new Error(result.data?.failedDetails?.[0]?.error || '没有可下载的音频')
      }
      await loadDownloads()
      onDownloadsChanged?.()
      const failed = Number(result.data?.failed) || 0
      flash(failed ? `已下载「${voice.title}」，${failed} 个语言失败` : `已下载「${voice.title}」`)
    } catch (err) {
      setError(err?.message || '下载失败，请稍后重试。')
    } finally {
      setBusyKey('')
    }
  }, [audioFor, busyKey, flash, loadDownloads, onDownloadsChanged])

  const removeDownload = useCallback(async (entry) => {
    if (!entry?.key || busyKey) return
    const api = window.electronAPI?.removeVoiceDownloads
    if (typeof api !== 'function') {
      setError('当前版本不支持移除离线下载。')
      return
    }
    setBusyKey(entry.key)
    setError('')
    try {
      const result = await api([entry.key])
      if (!result?.success) throw new Error(result?.error || '移除失败')
      await loadDownloads()
      onDownloadsChanged?.()
      flash('已移除离线音频')
    } catch (err) {
      setError(err?.message || '移除失败，请稍后重试。')
    } finally {
      setBusyKey('')
    }
  }, [busyKey, flash, loadDownloads, onDownloadsChanged])

  const play = useCallback((voice, languageOverride, options) => {
    if (!voice) return
    onPlay(voice, languageOverride || (language !== 'all' ? language : undefined), options)
  }, [language, onPlay])

  const filteredCharacters = useMemo(() => {
    const q = charQuery.trim().toLowerCase()
    const list = !q ? voiceCharacters : voiceCharacters.filter((character) => (
      String(character.name || '').toLowerCase().includes(q)
      || String(character.name_en || '').toLowerCase().includes(q)
    ))
    return idAsc ? list : [...list].reverse()
  }, [voiceCharacters, charQuery, idAsc])

  const filteredDownloadGroups = useMemo(() => {
    const q = charQuery.trim().toLowerCase()
    const list = !q ? downloadGroups : downloadGroups.filter((group) => String(group.name || '').toLowerCase().includes(q))
    return idAsc ? list : [...list].reverse()
  }, [downloadGroups, charQuery, idAsc])

  const currentCharName = mode === 'downloads'
    ? (downloadGroups.find((group) => group.key === downloadCharKey)?.name || '')
    : (selectedCharacter?.name || '')

  const renderCharacterList = () => {
    const list = mode === 'downloads' ? filteredDownloadGroups : filteredCharacters
    return (
      <aside className="flex w-[214px] shrink-0 flex-col border-r border-surface-700/35 bg-surface-900/45">
        <div className="shrink-0 border-b border-surface-700/30 p-2">
          <div className="flex rounded-lg bg-surface-800/70 p-0.5">
            <button
              type="button"
              onClick={() => setMode('online')}
              className={`flex flex-1 items-center justify-center gap-1 rounded-md py-1 text-[9px] transition-colors ${
                mode === 'online' ? 'bg-white/10 text-white' : 'text-surface-500 hover:text-surface-300'
              }`}
            >
              <Mic2 className="h-3 w-3" /> 全库语音
            </button>
            <button
              type="button"
              onClick={() => setMode('downloads')}
              className={`flex flex-1 items-center justify-center gap-1 rounded-md py-1 text-[9px] transition-colors ${
                mode === 'downloads' ? 'bg-white/10 text-white' : 'text-surface-500 hover:text-surface-300'
              }`}
            >
              <FolderDown className="h-3 w-3" /> 下载 {downloads.length}
            </button>
          </div>
          <div className="mt-1.5 flex items-center gap-1.5 rounded-md border border-surface-600/35 bg-surface-800/60 px-1.5">
            <Search className="h-3 w-3 shrink-0 text-surface-500" />
            <input
              value={charQuery}
              onChange={(event) => setCharQuery(event.target.value)}
              placeholder="筛选角色…"
              className="h-7 min-w-0 flex-1 bg-transparent text-[10px] text-surface-200 outline-none placeholder:text-surface-600"
            />
            {charQuery && (
              <button type="button" onClick={() => setCharQuery('')} className="text-surface-500 hover:text-surface-200" title="清空">
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setIdAsc((value) => !value)}
            className="mt-1 flex h-6 w-full items-center justify-between rounded-md border border-surface-600/25 bg-surface-800/40 px-1.5 text-[8px] text-surface-400 transition-colors hover:border-violet-400/30 hover:text-violet-200"
            title={idAsc ? '当前按角色 ID 正序，点击切换为倒序' : '当前按角色 ID 倒序，点击切换为正序'}
            aria-label={idAsc ? '角色栏按 ID 正序，点击切换为倒序' : '角色栏按 ID 倒序，点击切换为正序'}
          >
            <span>按角色 ID</span>
            <span className="font-mono text-violet-300/80">ID {idAsc ? '↑' : '↓'}</span>
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-1">
          {mode === 'downloads' && downloadsStatus === 'loading' && downloads.length === 0 ? (
            <div className="flex items-center justify-center gap-1.5 py-8 text-[9px] text-surface-500">
              <Loader2 className="h-3 w-3 animate-spin" /> 读取下载…
            </div>
          ) : list.length === 0 ? (
            <div className="px-3 py-8 text-center text-[9px] leading-relaxed text-surface-500">
              {mode === 'downloads' ? '还没有离线语音。播放过的语音可以在右侧点下载。' : '没有匹配的角色。'}
            </div>
          ) : list.map((item) => {
            const active = mode === 'downloads'
              ? item.key === downloadCharKey
              : Number(item.id) === Number(onlineCharId)
            return (
              <button
                key={mode === 'downloads' ? item.key : item.id}
                type="button"
                onClick={() => {
                  if (mode === 'downloads') setDownloadCharKey(item.key)
                  else setOnlineCharId(Number(item.id))
                  setCategory(ALL)
                  setQuery('')
                  setSelectedId(null)
                }}
                className={`mb-0.5 flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors ${
                  active ? 'bg-violet-500/15 ring-1 ring-violet-400/25' : 'hover:bg-white/[0.04]'
                }`}
              >
                <VoiceAvatar
                  character={{ name: item.name }}
                  src={avatars?.[item.id ?? item.character_id]}
                  size={26}
                />
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-[10px] ${active ? 'text-white' : 'text-surface-300'}`}>{item.name}</span>
                  <span className="block text-[8px] text-surface-500">{item.count} 条 · {item.element || '—'}</span>
                </span>
                {mode === 'downloads' && <FolderDown className="h-2.5 w-2.5 shrink-0 text-emerald-400/70" />}
              </button>
            )
          })}
        </div>
      </aside>
    )
  }

  const renderVoiceList = () => (
    <section className="flex min-w-0 flex-1 flex-col">
      <div className="shrink-0 border-b border-surface-700/30 px-3 py-2">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <h2 className="truncate text-[11px] font-semibold text-surface-100">{currentCharName || '角色语音'}</h2>
              {audioLoading && mode === 'online' && <Loader2 className="h-3 w-3 animate-spin text-violet-300" />}
              {mode === 'online' && !audioLoading && (
                <span className={`text-[8px] ${anyAudio ? 'text-emerald-400/80' : 'text-amber-300/80'}`}>
                  {anyAudio ? '有声' : '仅文本'}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[8px] text-surface-500">
              {sourceVoices.length} 条语音 · 当前显示 {filteredVoices.length} 条
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {VOICE_LANGUAGES.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setFilterLang((prev) => (prev === item.key ? 'all' : item.key))}
                disabled={!languageOptions.find((option) => option.key === item.key)?.count}
                title={`只看有${item.label}音频的语音`}
                className={`h-5 w-5 rounded text-[8px] font-medium transition-colors disabled:opacity-25 ${
                  filterLang === item.key
                    ? 'bg-violet-500/25 text-violet-100 ring-1 ring-violet-400/40'
                    : 'text-surface-500 hover:bg-white/5 hover:text-surface-300'
                }`}
              >
                {item.short}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-1.5 flex items-center gap-1.5">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md border border-surface-600/35 bg-surface-800/60 px-1.5">
            <Search className="h-3 w-3 shrink-0 text-surface-500" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索标题或原文…"
              className="h-7 min-w-0 flex-1 bg-transparent text-[10px] text-surface-200 outline-none placeholder:text-surface-600"
            />
            {query && (
              <button type="button" onClick={() => setQuery('')} className="text-surface-500 hover:text-surface-200" title="清空">
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
          <div className="flex max-w-[55%] items-center gap-1 overflow-x-auto">
            <Chip active={category === ALL} onClick={() => setCategory(ALL)}>全部 {sourceVoices.length}</Chip>
            {activeCategories.map((item) => (
              <Chip key={item.key} active={category === item.key} onClick={() => setCategory(item.key)}>
                {item.key} {item.count}
              </Chip>
            ))}
          </div>
        </div>

        {!anyAudio && mode === 'online' && !audioLoading && (
          <p className="mt-1 text-[8px] text-amber-300/70">这个角色暂时没有可播放的音频，仍可浏览与下载文本。</p>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {filteredVoices.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-1 py-16 text-center">
            <VolumeX className="h-5 w-5 text-surface-600" />
            <p className="text-[10px] text-surface-400">没有匹配的语音</p>
            <p className="text-[8px] text-surface-500">试试清空关键词、分类或语言筛选。</p>
          </div>
        ) : filteredVoices.map((voice) => {
          const key = voice.id ?? voice.key
          const active = selectedVoice && (selectedVoice.id ?? selectedVoice.key) === key
          const isPlaying = playingVoiceId != null
            && (voice.id === playingVoiceId || voice.key === playingVoiceId || voice.downloadKey === playingVoiceId)
          return (
            <div
              key={key}
              role="button"
              tabIndex={0}
              onClick={() => setSelectedId(key)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return
                event.preventDefault()
                setSelectedId(key)
              }}
              className={`group mb-1 flex w-full cursor-pointer items-start gap-2 rounded-lg border px-2 py-1.5 text-left transition-colors ${
                active
                  ? 'border-violet-400/30 bg-violet-500/[0.10]'
                  : 'border-transparent hover:border-surface-600/35 hover:bg-white/[0.035]'
              }`}
            >
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation()
                  setSelectedId(key)
                  play(voice)
                }}
                className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-md transition-colors ${
                  isPlaying
                    ? 'bg-violet-500/25 text-violet-200 hover:bg-violet-500/35'
                    : 'bg-surface-800/80 text-surface-400 hover:bg-violet-500/20 hover:text-violet-200'
                }`}
                title={isPlaying ? '暂停 / 继续这条语音' : '播放这条语音'}
                aria-label={isPlaying ? `暂停或继续：${voice.title}` : `播放：${voice.title}`}
              >
                {isPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              </button>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className={`truncate text-[10px] ${active ? 'text-white' : 'text-surface-300'}`}>{voice.title}</span>
                  <span className="shrink-0 rounded bg-white/[0.05] px-1 text-[7px] text-surface-500">{voice.category || '角色语音'}</span>
                </span>
                <span className="mt-0.5 block truncate text-[8px] text-surface-500">
                  {cleanVoiceText(voice.content || '').slice(0, 80) || '（无原文）'}
                </span>
              </span>
              {mode === 'downloads' ? (
                <span className="mt-1 shrink-0 text-[7px] text-emerald-400/70">离线</span>
              ) : downloadedKeys.has(voice.downloadKey) ? (
                <Check className="mt-1 h-3 w-3 shrink-0 text-emerald-400/80" />
              ) : null}
            </div>
          )
        })}
      </div>
    </section>
  )

  const renderDetail = () => {
    if (!selectedVoice) {
      return (
        <aside className="flex w-[300px] shrink-0 flex-col items-center justify-center gap-2 border-l border-surface-700/35 bg-surface-900/45 px-6 text-center">
          <ListMusic className="h-6 w-6 text-surface-600" />
          <p className="text-[10px] text-surface-400">选择一条语音</p>
          <p className="text-[8px] leading-relaxed text-surface-500">
            左栏按角色浏览，中栏按分类、关键词与语言筛选。语音原文和离线音频都在这里。
          </p>
        </aside>
      )
    }
    const isDownloaded = mode === 'downloads' || downloadedKeys.has(selectedVoice.downloadKey)
    const isPlaying = playingVoiceId != null
      && (selectedVoice.id === playingVoiceId
        || selectedVoice.key === playingVoiceId
        || selectedVoice.downloadKey === playingVoiceId)
    const available = VOICE_LANGUAGES.filter((item) => sourceOf(selectedVoice.audio?.[item.key]))
    const text = cleanVoiceText(selectedVoice.content || '')
    return (
      <aside className="flex w-[300px] shrink-0 flex-col border-l border-surface-700/35 bg-surface-900/45">
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          <div className="flex items-center gap-2">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-violet-500/15 text-violet-300">
              <Mic2 className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1">
              <h3 className="truncate text-[11px] font-semibold text-white">{selectedVoice.title}</h3>
              <p className="mt-0.5 truncate text-[8px] text-surface-500">
                {selectedVoice.speakerName || selectedVoice.character_name || currentCharName}
                {' · '}
                {selectedVoice.category || '角色语音'}
              </p>
            </div>
          </div>

          <div className="mt-3 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => play(selectedVoice, language)}
              className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg bg-violet-500/20 text-[10px] font-medium text-violet-100 transition-colors hover:bg-violet-500/30"
            >
              {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {isPlaying ? '暂停' : '播放'}
            </button>
            {mode === 'downloads' ? (
              <button
                type="button"
                disabled={Boolean(busyKey)}
                onClick={() => removeDownload(selectedVoice)}
                className="flex h-8 items-center gap-1 rounded-lg border border-rose-400/25 bg-rose-400/10 px-2 text-[9px] text-rose-200 hover:bg-rose-400/20 disabled:opacity-40"
                title="移除离线音频"
              >
                {busyKey === selectedVoice.key ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
                移除
              </button>
            ) : isDownloaded ? (
              <span className="flex h-8 items-center gap-1 rounded-lg border border-emerald-400/20 bg-emerald-400/10 px-2 text-[9px] text-emerald-300">
                <Check className="h-3 w-3" /> 已下载
              </span>
            ) : (
              <button
                type="button"
                disabled={Boolean(busyKey)}
                onClick={() => downloadVoice(selectedVoice)}
                className="flex h-8 items-center gap-1 rounded-lg border border-surface-500/35 px-2 text-[9px] text-surface-300 hover:border-violet-400/40 hover:text-violet-200 disabled:opacity-40"
                title="下载四语音频"
              >
                {busyKey === (selectedVoice.downloadKey || selectedVoice.key) ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
                下载
              </button>
            )}
          </div>

          <div className="mt-3">
            <h4 className="mb-1 text-[8px] font-semibold tracking-wide text-surface-500">播放语言</h4>
            <div className="flex flex-wrap gap-1">
              {VOICE_LANGUAGES.map((item) => {
                const has = available.some((option) => option.key === item.key)
                return (
                  <button
                    key={item.key}
                    type="button"
                    disabled={!has}
                    onClick={() => {
                      onLanguage(item.key, { replay: false })
                      play(selectedVoice, item.key, { force: true })
                    }}
                    className={`h-6 rounded-md border px-2 text-[9px] transition-colors disabled:opacity-25 ${
                      language === item.key
                        ? 'border-violet-400/40 bg-violet-500/15 text-violet-100'
                        : 'border-surface-600/30 text-surface-400 hover:text-surface-200'
                    }`}
                  >
                    {item.label}
                  </button>
                )
              })}
            </div>
            {available.length === 0 && (
              <p className="mt-1 text-[8px] text-amber-300/70">这条语音没有可播放音频，只能阅读原文。</p>
            )}
          </div>

          <div className="mt-3 border-t border-surface-700/30 pt-3">
            <h4 className="mb-1 text-[8px] font-semibold tracking-wide text-surface-500">语音原文</h4>
            <p className="whitespace-pre-wrap text-[10px] leading-relaxed text-surface-300">
              {text || '（暂无原文）'}
            </p>
          </div>

          <div className="mt-3 border-t border-surface-700/30 pt-2 text-[8px] text-surface-500">
            <p>音频 {available.length} / {VOICE_LANGUAGES.length} 语</p>
            {mode === 'downloads' && selectedVoice.key && (
              <p className="mt-0.5 break-all">离线键：{selectedVoice.key}</p>
            )}
          </div>

          {error && <p className="mt-2 rounded-md bg-rose-400/10 px-2 py-1.5 text-[9px] text-rose-300">{error}</p>}
        </div>

        {progress && (
          <div className="shrink-0 border-t border-surface-700/30 px-3 py-2">
            <p className="truncate text-[8px] text-surface-400">{progress.title || '正在下载…'}</p>
            <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-violet-400/70"
                style={{ width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 5}%` }}
              />
            </div>
          </div>
        )}
      </aside>
    )
  }

  return (
    <div className="relative flex min-h-0 flex-1">
      {renderCharacterList()}
      {renderVoiceList()}
      {renderDetail()}
      {notice && (
        <div className="pointer-events-none absolute bottom-14 right-3 z-30 rounded-lg border border-surface-600/40 bg-surface-900/95 px-3 py-2 text-[10px] text-surface-200 shadow-xl">
          {notice}
        </div>
      )}
    </div>
  )
}
