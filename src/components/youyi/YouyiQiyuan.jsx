import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import {
  Search, X, Loader2, Network, Play, Pause, VolumeX,
  ChevronDown, ChevronRight, ArrowLeftRight, RefreshCw, Users, Link2,
  Waves, Info, Sparkles, RotateCcw, Mic2, Crosshair,
} from 'lucide-react'
import { useDb } from '../../context/DbContext'
import {
  buildCharacterRelationGraph,
  getCharacterRelations,
  relationTypeOf,
  RELATION_TYPES,
  DEFAULT_RELATION_TYPE,
} from '../../utils/characterRelations.mjs'
import {
  VOICE_LANGUAGES, buildVoiceAudioIndex, findVoiceAudio, formatAudioTime, cleanVoiceText,
  makeVoiceDownloadKey, normalizeVoiceTitle,
} from '../../utils/voiceAudio.mjs'
import { voiceMediaUrl } from '../../utils/voiceDownload.mjs'
import AudioProgressBar from '../AudioProgressBar'
import VoiceVolumeControl from '../VoiceVolumeControl'
import useVoiceVolume from '../../hooks/useVoiceVolume'
import RelationGraph from './RelationGraph'
import VoiceLibrary from './VoiceLibrary'

const ELEMENT_ORDER = ['火', '水', '风', '雷', '草', '冰', '岩']
const ELEMENT_COLORS = {
  火: '#ef4444', 水: '#3b82f6', 风: '#22d3ee', 雷: '#a855f7',
  草: '#22c55e', 冰: '#67e8f9', 岩: '#eab308',
}
const LANGUAGE_LABELS = Object.fromEntries(VOICE_LANGUAGES.map(item => [item.key, item.label]))
const LANGUAGE_STORAGE = 'youyiVoiceLanguage'
const GROUP_ORDER = [...RELATION_TYPES.map(item => item.key), DEFAULT_RELATION_TYPE.key]

function audioSource(value) {
  if (typeof value === 'string' && value) return value
  if (value?.file) return voiceMediaUrl(value.file)
  if (value?.url) return value.url
  return ''
}

function readLanguage() {
  try {
    const saved = localStorage.getItem(LANGUAGE_STORAGE)
    if (VOICE_LANGUAGES.some(item => item.key === saved)) return saved
  } catch (_) {}
  return 'zh'
}

function Avatar({ character, src, size = 30, className = '' }) {
  const color = character?.element_color || ELEMENT_COLORS[character?.element] || '#64748b'
  return (
    <div
      className={`relative shrink-0 rounded-full overflow-hidden bg-surface-800 border ${className}`}
      style={{ width: size, height: size, borderColor: `${color}88` }}
    >
      {src ? (
        <img src={src} alt="" className="w-full h-full object-cover" />
      ) : (
        <span className="w-full h-full flex items-center justify-center text-[10px] font-semibold text-surface-300">
          {String(character?.name || '?').slice(0, 1)}
        </span>
      )}
    </div>
  )
}

function TypeChip({ type }) {
  if (!type) return null
  return (
    <span
      className="inline-flex items-center px-1 py-[1px] rounded-full border text-[7px] leading-none whitespace-nowrap"
      style={{ color: type.color, borderColor: `${type.color}55`, background: `${type.color}14` }}
    >
      {type.label}
    </span>
  )
}

function VoiceLine({ voice, playing, onPlay, compact = false }) {
  return (
    <div className={`flex items-start gap-1.5 rounded-md px-1.5 hover:bg-surface-800/50 ${compact ? 'py-1' : 'py-1.5'}`}>
      <button
        type="button"
        onClick={() => onPlay(voice)}
        title={playing ? '暂停' : '播放这条语音'}
        className={`mt-[1px] w-4 h-4 shrink-0 rounded-full flex items-center justify-center transition-colors ${
          playing ? 'bg-violet-500 text-white' : 'bg-surface-700/70 text-surface-300 hover:bg-violet-500/80 hover:text-white'
        }`}
      >
        {playing ? <Pause className="w-2.5 h-2.5" /> : <Play className="w-2.5 h-2.5 ml-[1px]" />}
      </button>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1 flex-wrap">
          <span className="text-[8px] text-surface-400">{voice.speakerName}</span>
          <span className="text-[7px] text-surface-600">关于 {voice.targetName}</span>
          <span className="text-[7px] leading-snug text-surface-700 break-words">{voice.title}</span>
        </div>
        <p className="mt-0.5 text-[10px] leading-[1.6] text-surface-300 whitespace-pre-wrap break-words">
          {cleanVoiceText(voice.content)}
        </p>
      </div>
    </div>
  )
}

// 同一个关系里的语音方向统一：本人说对方在前，对方说本人在后
function orderedVoiceSides(edge, selfId) {
  const sides = (edge.sideIds || [])
    .map(sideId => ({ sideId, voices: edge.sides?.[sideId] || [] }))
    .filter(side => side.voices.length)
  if (selfId == null) return sides
  const own = sides.filter(side => String(side.sideId) === String(selfId))
  const others = sides.filter(side => String(side.sideId) !== String(selfId))
  return [...own, ...others]
}

function RelationRow({
  edge, other, selfId, avatars, expanded, onToggle, onSelect,
  playingVoiceId, onPlay,
}) {
  const relationTypes = edge.relationTypes?.length ? edge.relationTypes : [relationTypeOf(edge.relationType)]
  const color = relationTypeOf(edge.relationType).color
  return (
    <div className={`rounded-lg border transition-colors ${expanded ? 'border-violet-400/35 bg-violet-500/[0.06]' : 'border-surface-700/40 bg-surface-800/25 hover:bg-surface-800/50'}`}>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onToggle}
          title={expanded ? '收起语音原文' : '展开语音原文'}
          className="flex-1 min-w-0 flex items-center gap-2 px-2 py-1.5 text-left"
        >
          <Avatar character={other} src={avatars[other.id]} size={26} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1">
              <span className="text-[10px] font-semibold text-surface-200 truncate">{other.name}</span>
              {edge.mutual && (
                <span className="text-[7px] px-1 py-[1px] rounded bg-emerald-500/15 text-emerald-300 border border-emerald-400/20">双向</span>
              )}
              <span className="text-[7px] text-surface-500">{edge.voiceCount} 条语音</span>
            </div>
            <div className="mt-0.5 flex items-center gap-1 flex-wrap">
              <span className="w-1 h-1 rounded-full shrink-0" style={{ background: color }} />
              {relationTypes.slice(0, 3).map(type => <TypeChip key={type.key} type={type} />)}
            </div>
          </div>
        </button>
        <button
          type="button"
          onClick={() => onSelect(other.id)}
          title={`在关系图中定位 ${other.name}`}
          aria-label={`在关系图中定位 ${other.name}`}
          className="w-6 h-6 shrink-0 rounded flex items-center justify-center text-surface-500 hover:text-violet-200 hover:bg-surface-700/50"
        >
          <Crosshair className="w-3 h-3" />
        </button>
        <button
          type="button"
          onClick={onToggle}
          title={expanded ? '收起原文' : '查看语音原文'}
          aria-label={expanded ? '收起原文' : '查看语音原文'}
          className="w-6 h-6 mr-1 shrink-0 rounded flex items-center justify-center text-surface-500 hover:text-surface-200 hover:bg-surface-700/50"
        >
          {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button>
      </div>
      {expanded && (
        <div className="border-t border-surface-700/35 px-1.5 py-1.5 space-y-1">
          {orderedVoiceSides(edge, selfId).map(({ sideId, voices }) => (
            <div key={sideId}>
              <div className="px-1.5 pt-0.5 pb-1 text-[7px] uppercase tracking-wide text-surface-600">
                {voices[0]?.speakerName} 眼中的 {voices[0]?.targetName}
                {String(sideId) === String(selfId) && (
                  <span className="ml-1 rounded-sm bg-violet-500/10 px-1 py-px text-[7px] tracking-normal text-violet-300/80">本人</span>
                )}
              </div>
              {voices.map(voice => (
                <VoiceLine
                  key={voice.id}
                  voice={voice}
                  playing={playingVoiceId === voice.id}
                  onPlay={onPlay}
                />
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function OverviewPanel({ graph, stats, avatars, onSelect, typeFilter, onTypeFilter }) {
  const typeRows = useMemo(() => {
    const counts = graph?.stats?.types || {}
    return [...RELATION_TYPES, DEFAULT_RELATION_TYPE]
      .map(type => ({ ...type, count: counts[type.key] || 0 }))
      .filter(type => type.count > 0)
      .sort((a, b) => b.count - a.count)
  }, [graph])
  const maxType = Math.max(1, ...typeRows.map(type => type.count))
  const topNodes = useMemo(
    () => [...(graph?.nodes || [])].filter(node => node.degree > 0).sort((a, b) => b.degree - a.degree || b.voiceCount - a.voiceCount).slice(0, 8),
    [graph],
  )

  return (
    <div className="flex-1 overflow-y-auto p-3 space-y-3">
      <div className="grid grid-cols-2 gap-2">
        {[
          { label: '角色', value: stats.characters, icon: Users, color: 'text-sky-300' },
          { label: '关系', value: stats.edges, icon: Link2, color: 'text-violet-300' },
          { label: '双向', value: stats.mutualEdges, icon: ArrowLeftRight, color: 'text-emerald-300' },
          { label: '语音线索', value: stats.voices, icon: Waves, color: 'text-amber-300' },
        ].map(item => {
          const Icon = item.icon
          return (
            <div key={item.label} className="rounded-lg border border-surface-700/40 bg-surface-800/30 px-2.5 py-2">
              <div className="flex items-center gap-1 text-[8px] text-surface-500">
                <Icon className={`w-2.5 h-2.5 ${item.color}`} />{item.label}
              </div>
              <div className={`mt-0.5 text-[17px] font-semibold tabular-nums ${item.color}`}>{item.value}</div>
            </div>
          )
        })}
      </div>

      <section>
        <div className="flex items-center justify-between mb-1.5">
          <h3 className="text-[10px] font-semibold text-surface-300">关系类型</h3>
          <span className="text-[7px] text-surface-600">关键词推断 · 点击筛选</span>
        </div>
        <div className="space-y-1">
          {typeRows.map(type => (
            <button
              key={type.key}
              type="button"
              onClick={() => onTypeFilter(typeFilter === type.key ? 'all' : type.key)}
              className={`w-full flex items-center gap-2 rounded px-1.5 py-1 text-left transition-colors ${
                typeFilter === type.key ? 'bg-white/[0.06]' : 'hover:bg-white/[0.035]'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: type.color }} />
              <span className="w-8 shrink-0 text-[8px] text-surface-400">{type.label}</span>
              <span className="flex-1 h-1 rounded-full bg-surface-700/50 overflow-hidden">
                <span className="block h-full rounded-full" style={{ width: `${(type.count / maxType) * 100}%`, background: type.color }} />
              </span>
              <span className="w-7 text-right text-[8px] tabular-nums text-surface-500">{type.count}</span>
            </button>
          ))}
        </div>
      </section>

      <section>
        <div className="flex items-center justify-between mb-1.5">
          <h3 className="text-[10px] font-semibold text-surface-300">关系最多</h3>
          <span className="text-[7px] text-surface-600">按关系数</span>
        </div>
        <div className="space-y-0.5">
          {topNodes.map((node, index) => (
            <button
              key={node.id}
              type="button"
              onClick={() => onSelect(node.id)}
              className="w-full flex items-center gap-2 rounded px-1.5 py-1 text-left hover:bg-white/[0.04]"
            >
              <span className="w-3 text-[8px] tabular-nums text-surface-600">{index + 1}</span>
              <Avatar character={node} src={avatars[node.id]} size={22} />
              <span className="flex-1 text-[9px] text-surface-300 truncate">{node.name}</span>
              <span className="text-[8px] tabular-nums text-surface-500">{node.degree}</span>
            </button>
          ))}
        </div>
      </section>

      <div className="rounded-lg border border-violet-400/15 bg-violet-500/[0.045] p-2.5">
        <div className="flex items-center gap-1 text-[9px] font-medium text-violet-200">
          <Info className="w-3 h-3" />这些关系是怎么来的？
        </div>
        <p className="mt-1 text-[8px] leading-relaxed text-surface-400">
          只读取角色语音里以「关于…」开头的标题，把说话人指向的对象连成边；A 关于 B、B 关于 A 会合并为双向关系。
          类型是标题与正文关键词的推断，详情里始终保留原文，不替你把推测当成设定。
        </p>
        <p className="mt-1 text-[8px] leading-relaxed text-surface-500">
          新角色、新语音入库后自动出现，不需要额外维护关系表。
        </p>
      </div>
    </div>
  )
}

function CharacterPanel({
  character, relations, avatars, onSelect, onBack, playingVoiceId, onPlay,
  mode, onModeChange,
}) {
  const [expandedEdgeId, setExpandedEdgeId] = useState(null)
  // 选中角色后默认展开第一条有语音的关系，少点一次箭头
  useEffect(() => {
    const first = relations.find(item => (item.edge.voiceCount || 0) > 0) || relations[0]
    setExpandedEdgeId(first?.edge.id ?? null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [character?.id])

  const groups = useMemo(() => {
    const map = new Map()
    for (const item of relations) {
      const key = item.edge.relationType
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(item)
    }
    return GROUP_ORDER.filter(key => map.has(key)).map(key => ({
      meta: relationTypeOf(key),
      items: map.get(key),
    }))
  }, [relations])

  const totalVoices = useMemo(
    () => relations.reduce((sum, { edge }) => sum
      + (edge.sideIds || []).reduce((count, sideId) => count + (edge.sides?.[sideId]?.length || 0), 0), 0),
    [relations],
  )

  const emptyBlock = (
    <div className="rounded-lg border border-dashed border-surface-700/60 px-3 py-8 text-center">
      <p className="text-[10px] text-surface-400">暂时没有可解析的关系</p>
      <p className="mt-1 text-[8px] text-surface-600">这位角色还没有以「关于…」开头的语音，或标题里的对象尚不在角色表中。</p>
    </div>
  )

  const elementColor = character?.element_color || ELEMENT_COLORS[character?.element] || '#94a3b8'
  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="shrink-0 px-3 py-2.5 border-b border-surface-700/40">
        <div className="flex items-start gap-2.5">
          <Avatar character={character} src={avatars[character.id]} size={50} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <h2 className="text-[13px] font-semibold text-white truncate">{character.name}</h2>
              <span className="text-[8px] text-amber-300">{'★'.repeat(Math.max(0, Math.min(5, Number(character.rarity) || 0)))}</span>
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 text-[8px]">
              <span className="inline-flex items-center gap-1" style={{ color: elementColor }}>
                <span className="w-1.5 h-1.5 rounded-full" style={{ background: elementColor }} />
                {character.element || '未知元素'}
              </span>
              {character.region && <span className="text-surface-500">· {character.region}</span>}
            </div>
            {character.affiliation && (
              <div className="mt-0.5 text-[8px] text-surface-500 truncate">{character.affiliation}</div>
            )}
            <div className="mt-1 flex items-center gap-2 text-[8px] text-surface-400">
              <span>{character.degree} 条关系</span>
              <span className="text-surface-700">/</span>
              <span>{character.mutualCount} 条双向</span>
              <span className="text-surface-700">/</span>
              <span>{totalVoices} 条语音</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onBack}
            title="返回概览"
            aria-label="返回概览"
            className="w-6 h-6 shrink-0 rounded flex items-center justify-center text-surface-500 hover:text-surface-200 hover:bg-surface-700/50"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="mt-2 flex items-center gap-1 rounded-lg border border-surface-700/40 bg-surface-900/50 p-0.5">
          {[
            { key: 'voices', label: '语音', count: totalVoices, icon: Mic2, title: '直接列出这位角色相关的全部语音' },
            { key: 'relations', label: '关系', count: relations.length, icon: Link2, title: '按关系类型逐条展开' },
          ].map(item => {
            const Icon = item.icon
            const active = mode === item.key
            return (
              <button
                key={item.key}
                type="button"
                data-youyi-panel-mode={item.key}
                onClick={() => onModeChange(item.key)}
                title={item.title}
                className={`flex h-6 flex-1 items-center justify-center gap-1 rounded-md text-[9px] transition-colors ${
                  active
                    ? 'bg-violet-500/20 text-violet-100 ring-1 ring-violet-400/25'
                    : 'text-surface-500 hover:text-surface-300 hover:bg-white/[0.04]'
                }`}
              >
                <Icon className="w-3 h-3" />{item.label}
                <span className={`tabular-nums text-[8px] ${active ? 'text-violet-200/70' : 'text-surface-600'}`}>{item.count}</span>
              </button>
            )
          })}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-2.5">
        {!relations.length && emptyBlock}

        {mode === 'voices' ? (
          <>
            {groups.map(group => {
              const items = group.items.filter(({ edge }) => (
                (edge.sideIds || []).some(sideId => (edge.sides?.[sideId] || []).length)
              ))
              if (!items.length) return null
              const groupVoices = items.reduce((sum, { edge }) => sum
                + (edge.sideIds || []).reduce((count, sideId) => count + (edge.sides?.[sideId]?.length || 0), 0), 0)
              return (
                <section key={group.meta.key}>
                  <div className="flex items-center gap-1.5 px-1 mb-1">
                    <span className="w-1.5 h-1.5 rounded-full" style={{ background: group.meta.color }} />
                    <h3 className="text-[9px] font-semibold" style={{ color: group.meta.color }}>{group.meta.label}</h3>
                    <span className="text-[7px] text-surface-600">{groupVoices} 条语音</span>
                  </div>
                  <div className="space-y-1.5">
                    {items.map(({ edge, other }) => {
                      const sides = orderedVoiceSides(edge, character.id)
                      return (
                        <div key={edge.id} className="overflow-hidden rounded-lg border border-surface-700/35 bg-surface-800/20">
                          <div className="flex items-center gap-2 border-b border-surface-700/30 bg-surface-800/40 px-2 py-1.5">
                            <Avatar character={other} src={avatars[other.id]} size={22} />
                            <button
                              type="button"
                              onClick={() => onSelect(other.id)}
                              title={`在关系图中定位 ${other.name}`}
                              className="min-w-0 flex-1 truncate text-left text-[10px] font-medium text-surface-200 hover:text-violet-200"
                            >
                              {other.name}
                            </button>
                            {edge.mutual && (
                              <span className="text-[7px] px-1 py-[1px] rounded bg-emerald-500/15 text-emerald-300 border border-emerald-400/20">双向</span>
                            )}
                            <span className="text-[7px] text-surface-500">{edge.voiceCount} 条</span>
                            <button
                              type="button"
                              onClick={() => onSelect(other.id)}
                              title={`在关系图中定位 ${other.name}`}
                              aria-label={`在关系图中定位 ${other.name}`}
                              className="w-5 h-5 shrink-0 rounded flex items-center justify-center text-surface-500 hover:text-violet-200 hover:bg-surface-700/50"
                            >
                              <Crosshair className="w-3 h-3" />
                            </button>
                          </div>
                          {sides.map(({ sideId, voices }) => (
                            <div key={sideId} className="py-0.5">
                              <div className="px-2 pt-1 pb-0.5 text-[7px] uppercase tracking-wide text-surface-600">
                                {voices[0]?.speakerName} 眼中的 {voices[0]?.targetName}
                                {String(sideId) === String(character.id) && (
                                  <span className="ml-1 rounded-sm bg-violet-500/10 px-1 py-px text-[7px] tracking-normal text-violet-300/80">本人</span>
                                )}
                              </div>
                              {voices.map(voice => (
                                <VoiceLine
                                  key={voice.id}
                                  compact
                                  voice={voice}
                                  playing={playingVoiceId === voice.id}
                                  onPlay={onPlay}
                                />
                              ))}
                            </div>
                          ))}
                        </div>
                      )
                    })}
                  </div>
                </section>
              )
            })}
          </>
        ) : (
          groups.map(group => (
            <section key={group.meta.key}>
              <div className="flex items-center gap-1.5 px-1 mb-1">
                <span className="w-1.5 h-1.5 rounded-full" style={{ background: group.meta.color }} />
                <h3 className="text-[9px] font-semibold" style={{ color: group.meta.color }}>{group.meta.label}</h3>
                <span className="text-[7px] text-surface-600">{group.items.length}</span>
              </div>
              <div className="space-y-1">
                {group.items.map(({ edge, other }) => (
                  <RelationRow
                    key={edge.id}
                    edge={edge}
                    other={other}
                    selfId={character.id}
                    avatars={avatars}
                    expanded={expandedEdgeId === edge.id}
                    onToggle={() => setExpandedEdgeId(prev => prev === edge.id ? null : edge.id)}
                    onSelect={onSelect}
                    playingVoiceId={playingVoiceId}
                    onPlay={onPlay}
                  />
                ))}
              </div>
            </section>
          ))
        )}
      </div>
    </div>
  )
}

function PlayerBar({
  player, status, playing, time, duration, language, avatars,
  getTime, onSeek, onToggle, onLanguage, onClose,
  volume, muted, onVolumeChange, onToggleMute,
}) {
  if (!player?.voice) return null
  const voice = player.voice
  const speaker = { name: voice.speakerName, element: player.speakerElement, element_color: player.speakerColor }
  return (
    <div className="shrink-0 border-t border-surface-700/40 bg-surface-900/85 backdrop-blur px-3 py-1.5 flex items-center gap-2.5">
      <Avatar character={speaker} src={avatars[voice.character_id]} size={30} />
      <div className="w-36 min-w-0 shrink-0">
        <div className="text-[9px] text-surface-200 truncate">{voice.title}</div>
        <div className="text-[7px] text-surface-500 truncate">
          {voice.speakerName || voice.character_name}
          {voice.targetName ? ` 关于 ${voice.targetName}` : ` · ${voice.category || '角色语音'}`}
        </div>
      </div>
      <button
        type="button"
        onClick={onToggle}
        disabled={status === 'loading'}
        title={status === 'missing' || status === 'error' ? '重试加载音频' : playing ? '暂停' : '播放'}
        className={`w-6 h-6 shrink-0 rounded-full flex items-center justify-center transition-colors ${
          status === 'loading'
            ? 'bg-surface-700 text-surface-400'
            : playing
              ? 'bg-violet-500 text-white'
              : 'bg-surface-700 text-surface-200 hover:bg-violet-500 hover:text-white'
        }`}
      >
        {status === 'loading' ? <Loader2 className="w-3 h-3 animate-spin" /> : playing ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3 ml-[1px]" />}
      </button>
      <div className="flex-1 min-w-0">
        {status === 'missing' ? (
          <div className="flex items-center gap-1 text-[8px] text-amber-300/90">
            <VolumeX className="w-3 h-3" />该条语音暂无{LANGUAGE_LABELS[language] || '当前语言'}音频
          </div>
        ) : status === 'error' ? (
          <div className="flex items-center gap-1 text-[8px] text-rose-300/90">
            <VolumeX className="w-3 h-3" />音频加载失败，点击播放重试
          </div>
        ) : (
          <AudioProgressBar
            playing={playing}
            time={time}
            duration={duration}
            getTime={getTime}
            onSeek={onSeek}
            accent="#a78bfa"
            className="h-5"
            barClassName="h-1"
          />
        )}
      </div>
      <span className="text-[7px] tabular-nums text-surface-500 shrink-0">
        {formatAudioTime(time)} / {formatAudioTime(duration)}
      </span>
      <div className="flex items-center gap-1 shrink-0">
        <VoiceVolumeControl
          volume={volume}
          muted={muted}
          onChange={onVolumeChange}
          onToggleMute={onToggleMute}
          accent="#a78bfa"
          compact
          panelZIndex={10020}
          buttonClassName="text-surface-400 hover:bg-surface-700/50 hover:text-surface-200"
        />
        <select
          value={language}
          onChange={event => onLanguage(event.target.value)}
          className="h-5 rounded bg-surface-800 border border-surface-600/40 text-[8px] text-surface-300 px-1 outline-none"
          title="播放语言"
        >
          {VOICE_LANGUAGES.map(item => <option key={item.key} value={item.key}>{item.short}</option>)}
        </select>
      </div>
      <button
        type="button"
        onClick={onClose}
        title="关闭播放器"
        className="w-5 h-5 shrink-0 rounded flex items-center justify-center text-surface-500 hover:text-surface-200 hover:bg-surface-700/50"
      >
        <X className="w-3 h-3" />
      </button>
    </div>
  )
}

export default function YouyiQiyuan({ initialData } = {}) {
  const { query, readImage } = useDb()
  const [graph, setGraph] = useState(null)
  const [voices, setVoices] = useState([])
  const [view, setView] = useState('voices')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [reloadNonce, setReloadNonce] = useState(0)
  const [selectedId, setSelectedId] = useState(null)
  const [search, setSearch] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [elementFilter, setElementFilter] = useState('all')
  const [typeFilter, setTypeFilter] = useState('all')
  const [mutualOnly, setMutualOnly] = useState(false)
  const [relayoutToken, setRelayoutToken] = useState(0)
  const [focusRequest, setFocusRequest] = useState(null)
  const [avatars, setAvatars] = useState({})
  const [panelMode, setPanelMode] = useState('voices') // 关系网侧栏默认直接展示语音

  const audioRef = useRef(null)
  const voiceVolume = useVoiceVolume(audioRef)
  const audioCacheRef = useRef(new Map())
  const playTokenRef = useRef(0)
  const [player, setPlayer] = useState(null)
  const [audioStatus, setAudioStatus] = useState('idle')
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [language, setLanguage] = useState(readLanguage)

  // ── 数据：运行时查询角色 + 角色语音，不维护静态关系表 ──
  useEffect(() => {
    let cancelled = false
    const load = async () => {
      setLoading(true)
      setLoadError('')
      try {
        const [characterResult, voiceResult] = await Promise.all([
          query(`SELECT c.id, c.name_zh, c.name_en, c.rarity, c.card_art, c.affiliation,
                        e.name_zh AS element, e.color AS element_color,
                        r.name_zh AS region
                 FROM characters c
                 LEFT JOIN elements e ON e.id = c.element_id
                 LEFT JOIN regions r ON r.id = c.region_id
                 ORDER BY c.id`),
          query(`SELECT v.id, v.character_id, v.category, v.title, v.content, v.sort_order
                 FROM character_voices v
                 ORDER BY v.character_id, v.sort_order, v.id`),
        ])
        if (cancelled) return
        const nextGraph = buildCharacterRelationGraph({
          characters: characterResult?.data || [],
          voices: voiceResult?.data || [],
        })
        setGraph(nextGraph)
        setVoices(voiceResult?.data || [])
      } catch (error) {
        if (!cancelled) setLoadError(error?.message || '读取角色语音失败')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    load()
    return () => { cancelled = true }
  }, [query, reloadNonce])

  useEffect(() => {
    if (initialData?.characterId) setView('voices')
  }, [initialData])

  // 全库语音统一补齐说话角色、出现序号与下载键；关系图仍只消费「关于…」标题。
  const voicesWithMeta = useMemo(() => {
    const byId = new Map((graph?.nodes || []).map(node => [node.id, node]))
    const seen = new Map()
    const result = []
    for (const voice of voices) {
      const characterId = Number(voice.character_id)
      const character = byId.get(characterId)
      if (!character) continue
      const normTitle = normalizeVoiceTitle(voice.title)
      const occurrence = seen.get(`${characterId}|${normTitle}`) || 0
      seen.set(`${characterId}|${normTitle}`, occurrence + 1)
      result.push({
        ...voice,
        character_id: characterId,
        speakerName: character.name,
        character_name: character.name,
        card_art: character.card_art,
        element: character.element,
        element_color: character.element_color,
        occurrence,
        downloadKey: makeVoiceDownloadKey(
          characterId,
          voice.category || '角色语音',
          voice.title,
          occurrence,
        ),
      })
    }
    return result
  }, [graph, voices])

  // 头像批量加载：先出首字母，图片到了画布自然替换
  useEffect(() => {
    const list = (graph?.nodes || []).filter(node => node.card_art)
    if (!list.length) return undefined
    let cancelled = false
    const load = async () => {
      for (let i = 0; i < list.length; i += 6) {
        const batch = list.slice(i, i + 6)
        const entries = await Promise.all(batch.map(async node => {
          try {
            const url = await readImage(node.card_art, 72)
            return [node.id, url]
          } catch (_) {
            return [node.id, null]
          }
        }))
        if (cancelled) return
        const valid = entries.filter(([, url]) => Boolean(url))
        if (valid.length) {
          setAvatars(prev => {
            const next = { ...prev }
            for (const [id, url] of valid) next[id] = url
            return next
          })
        }
      }
    }
    load()
    return () => { cancelled = true }
  }, [graph, readImage])

  const edgeFilterActive = typeFilter !== 'all' || mutualOnly
  const elementNodes = useMemo(
    () => (graph?.nodes || []).filter(node => elementFilter === 'all' || node.element === elementFilter),
    [graph, elementFilter],
  )
  const elementNodeIds = useMemo(() => new Set(elementNodes.map(node => node.id)), [elementNodes])
  const visibleEdges = useMemo(
    () => (graph?.edges || []).filter(edge =>
      elementNodeIds.has(edge.a)
      && elementNodeIds.has(edge.b)
      && (!mutualOnly || edge.mutual)
      && (typeFilter === 'all' || (edge.relationTypes || []).some(type => type.key === typeFilter)),
    ),
    [graph, elementNodeIds, mutualOnly, typeFilter],
  )
  // 只看某类关系 / 只看双向时，把没有命中关系的角色也留在画布上会显得像噪声；
  // 元素筛选则保留该元素的全部角色（包括孤立角色）。
  const visibleNodes = useMemo(() => {
    if (!edgeFilterActive) return elementNodes
    const ids = new Set()
    for (const edge of visibleEdges) {
      ids.add(edge.a)
      ids.add(edge.b)
    }
    return elementNodes.filter(node => ids.has(node.id))
  }, [edgeFilterActive, elementNodes, visibleEdges])
  const visibleNodeIds = useMemo(() => new Set(visibleNodes.map(node => node.id)), [visibleNodes])

  // 筛选会改变节点集合；重新布局一次，并把相机拉回中心，避免筛选结果落在视口外。
  useEffect(() => {
    setRelayoutToken(value => value + 1)
  }, [elementFilter, typeFilter, mutualOnly])

  useEffect(() => {
    if (selectedId != null && !visibleNodeIds.has(selectedId)) setSelectedId(null)
  }, [selectedId, visibleNodeIds])

  const selected = useMemo(
    () => (graph?.nodes || []).find(node => node.id === selectedId) || null,
    [graph, selectedId],
  )
  const relations = useMemo(
    () => (selected ? getCharacterRelations(graph, selected.id) : []),
    [selected, graph],
  )

  const elementCounts = useMemo(() => {
    const counts = {}
    for (const node of graph?.nodes || []) counts[node.element || '未知'] = (counts[node.element || '未知'] || 0) + 1
    return counts
  }, [graph])

  const searchResults = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    if (!keyword) return []
    return (graph?.nodes || [])
      .filter(node => String(node.name || '').toLowerCase().includes(keyword)
        || String(node.name_en || '').toLowerCase().includes(keyword))
      .slice(0, 8)
  }, [graph, search])

  const selectCharacter = useCallback((id, options = {}) => {
    const numeric = Number(id)
    const node = (graph?.nodes || []).find(item => item.id === numeric)
    if (!node) return
    if (!visibleNodeIds.has(numeric)) {
      setElementFilter('all')
      setTypeFilter('all')
      setMutualOnly(false)
    }
    setSelectedId(numeric)
    if (options.focus) {
      setFocusRequest(prev => ({ id: numeric, nonce: (prev?.nonce || 0) + 1 }))
    }
  }, [graph, visibleNodeIds])

  const stats = graph?.stats || { characters: 0, edges: 0, mutualEdges: 0, voices: 0, isolated: 0, types: {} }

  // ── 音频：一条 <audio>，按角色缓存观测枢索引 ──
  const loadAudioIndex = useCallback(async name => {
    const cached = audioCacheRef.current.get(name)
    if (cached) return cached
    const result = await window.electronAPI?.getCharacterVoiceAudio?.(name)
    if (!result?.success) throw new Error(result?.error || '没有取到语音音频')
    const index = buildVoiceAudioIndex(result.data)
    audioCacheRef.current.set(name, index)
    return index
  }, [])

  const playVoice = useCallback(async (voice, languageOverride, options = {}) => {
    if (!voice || !audioRef.current) return
    const lang = languageOverride || language
    const voiceKey = voice.downloadKey || voice.key || `voice:${voice.id ?? voice.title}`
    const same = (player?.voice?.downloadKey || player?.voice?.key || `voice:${player?.voice?.id ?? player?.voice?.title}`) === voiceKey
    if (!options.force && same && audioStatus === 'ready' && audioRef.current.src) {
      if (audioRef.current.paused) {
        try {
          await audioRef.current.play()
        } catch (_) {
          setAudioStatus('error')
        }
      } else {
        audioRef.current.pause()
      }
      return
    }

    const token = ++playTokenRef.current
    audioRef.current.pause()
    const speaker = (graph?.nodes || []).find(node => node.id === Number(voice.character_id))
    setPlayer({
      voice: {
        ...voice,
        key: voiceKey,
        speakerName: voice.speakerName || voice.character_name || speaker?.name,
      },
      speakerElement: speaker?.element || voice.element,
      speakerColor: speaker?.element_color || voice.element_color,
    })
    setAudioStatus('loading')
    setPlaying(false)
    setTime(0)
    setDuration(0)
    try {
      // 离线条目自带 { file }，在线条目优先用已经合并好的 audio，最后才查观测枢索引。
      let value = voice.audio?.[lang]
      if (!audioSource(value)) {
        const index = await loadAudioIndex(voice.speakerName || voice.character_name)
        if (token !== playTokenRef.current) return
        const audio = findVoiceAudio(index, voice.title, voice.occurrence)
        value = audio?.[lang] || value
      }
      const src = audioSource(value)
      if (!src) {
        setAudioStatus('missing')
        return
      }
      audioRef.current.src = src
      audioRef.current.currentTime = 0
      await audioRef.current.play()
      if (token === playTokenRef.current) {
        setAudioStatus('ready')
        setPlaying(true)
      }
    } catch (_) {
      if (token === playTokenRef.current) setAudioStatus('error')
    }
  }, [audioStatus, graph, language, loadAudioIndex, player])

  const changeLanguage = useCallback((next, options = {}) => {
    setLanguage(next)
    try { localStorage.setItem(LANGUAGE_STORAGE, next) } catch (_) {}
    if (options.replay !== false && player?.voice) playVoice(player.voice, next, { force: true })
  }, [player, playVoice])

  const seekAudio = useCallback(seconds => {
    if (!audioRef.current) return
    audioRef.current.currentTime = Math.max(0, Math.min(Number(seconds) || 0, audioRef.current.duration || 0))
    setTime(audioRef.current.currentTime)
  }, [])

  const getAudioTime = useCallback(() => audioRef.current?.currentTime || 0, [])

  const closePlayer = useCallback(() => {
    playTokenRef.current += 1
    audioRef.current?.pause()
    setPlaying(false)
    setPlayer(null)
    setAudioStatus('idle')
    setTime(0)
    setDuration(0)
  }, [])

  useEffect(() => () => { audioRef.current?.pause() }, [])

  const playingVoiceId = player?.voice && playing ? player.voice.id : null
  const playingVoiceKey = player?.voice && playing ? (player.voice.key ?? player.voice.id) : null
  const playerHandlers = {
    onTimeUpdate: event => setTime(event.currentTarget.currentTime || 0),
    onLoadedMetadata: event => setDuration(event.currentTarget.duration || 0),
    onPlayState: setPlaying,
    onEnded: () => setPlaying(false),
    onError: () => { setAudioStatus('error'); setPlaying(false) },
  }

  return (
    <div className="h-full flex flex-col bg-surface-950 text-surface-200 overflow-hidden" data-youyi-visible={visibleNodes.length} data-youyi-edges={visibleEdges.length}>
      <header className="shrink-0 px-4 pt-3 pb-2 border-b border-surface-700/35 bg-gradient-to-r from-violet-500/[0.10] via-fuchsia-500/[0.045] to-transparent">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-violet-500 to-fuchsia-400 shadow-lg shadow-violet-500/20 flex items-center justify-center">
            <Network className="w-5 h-5 text-white drop-shadow" />
          </div>
          <div className="min-w-0">
            <h1 className="text-[14px] font-semibold tracking-wide text-white">游逸奇缘</h1>
            <p className="text-[8px] text-surface-500 mt-0.5">全库角色语音与「关于…」关系网</p>
          </div>
          <div className="flex items-center gap-1 rounded-lg border border-surface-700/35 bg-surface-900/60 p-0.5">
            <button
              type="button"
              onClick={() => setView('voices')}
              className={`flex h-6 items-center gap-1 rounded-md px-2 text-[9px] transition-colors ${
                view === 'voices' ? 'bg-violet-500/20 text-violet-100 ring-1 ring-violet-400/25' : 'text-surface-500 hover:text-surface-300'
              }`}
            >
              <Mic2 className="w-3 h-3" /> 角色语音
              <span className="tabular-nums text-[8px] opacity-70">{voices.length}</span>
            </button>
            <button
              type="button"
              onClick={() => setView('relations')}
              className={`flex h-6 items-center gap-1 rounded-md px-2 text-[9px] transition-colors ${
                view === 'relations' ? 'bg-violet-500/20 text-violet-100 ring-1 ring-violet-400/25' : 'text-surface-500 hover:text-surface-300'
              }`}
            >
              <Network className="w-3 h-3" /> 关系网
              <span className="tabular-nums text-[8px] opacity-70">{stats.edges}</span>
            </button>
          </div>
          <div className="flex-1" />
          <div className="hidden md:flex items-center gap-3 text-[8px] text-surface-500">
            <span><b className="text-surface-300 tabular-nums">{voices.length}</b> 条语音</span>
            <span><b className="text-surface-300 tabular-nums">{stats.characters}</b> 角色</span>
            <span><b className="text-surface-300 tabular-nums">{stats.edges}</b> 关系</span>
            <span><b className="text-surface-300 tabular-nums">{stats.mutualEdges}</b> 双向</span>
          </div>
        </div>
      </header>

      {view === 'voices' ? (
        loading ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-2">
            <Loader2 className="w-5 h-5 text-violet-400 animate-spin" />
            <span className="text-[9px] text-surface-500">正在读取角色语音…</span>
          </div>
        ) : loadError ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-2 px-6 text-center">
            <VolumeX className="w-6 h-6 text-rose-400/80" />
            <p className="text-[10px] text-rose-300">读取失败：{loadError}</p>
            <button
              type="button"
              onClick={() => setReloadNonce(value => value + 1)}
              className="mt-1 h-6 px-2 rounded bg-surface-800 border border-surface-600/40 text-[8px] text-surface-300 hover:text-white"
            >
              重试
            </button>
          </div>
        ) : (
          <VoiceLibrary
            voices={voicesWithMeta}
            characters={graph?.nodes || []}
            avatars={avatars}
            initialCharacterId={initialData?.characterId}
            initialNonce={initialData?.__ts}
            playingVoiceId={playingVoiceKey}
            audioStatus={audioStatus}
            language={language}
            onPlay={playVoice}
            onLanguage={changeLanguage}
            loadAudioIndex={loadAudioIndex}
          />
        )
      ) : (
      <div className="flex flex-1 min-h-0">
        <div className="flex-1 flex flex-col min-w-0">
          <div className="shrink-0 flex flex-wrap items-center gap-1.5 px-2.5 py-2 border-b border-surface-700/30">
            <div className="relative shrink-0">
              <Search className="absolute left-1.5 top-1/2 -translate-y-1/2 w-3 h-3 text-surface-500 pointer-events-none" />
              <input
                value={search}
                onChange={event => { setSearch(event.target.value); setSearchOpen(true) }}
                onFocus={() => setSearchOpen(true)}
                onBlur={() => setTimeout(() => setSearchOpen(false), 120)}
                onKeyDown={event => {
                  if (event.key === 'Enter' && searchResults[0]) {
                    selectCharacter(searchResults[0].id, { focus: true })
                    setSearch('')
                    setSearchOpen(false)
                  } else if (event.key === 'Escape') {
                    setSearch('')
                    setSearchOpen(false)
                    event.currentTarget.blur()
                  }
                }}
                placeholder="搜索角色…"
                className="w-36 h-6 pl-6 pr-5 rounded-md bg-surface-800/70 border border-surface-600/40 text-[9px] text-surface-200 placeholder:text-surface-600 outline-none focus:border-violet-400/50"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => { setSearch(''); setSearchOpen(false) }}
                  className="absolute right-1 top-1/2 -translate-y-1/2 w-4 h-4 rounded flex items-center justify-center text-surface-500 hover:text-surface-200"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              )}
              {searchOpen && search && (
                <div className="absolute top-7 left-0 z-30 w-52 rounded-md border border-surface-600/50 bg-surface-900/95 backdrop-blur shadow-2xl p-1">
                  {searchResults.length === 0 ? (
                    <div className="px-2 py-2 text-[8px] text-surface-500">没有找到角色</div>
                  ) : searchResults.map(node => (
                    <button
                      key={node.id}
                      type="button"
                      onMouseDown={event => event.preventDefault()}
                      onClick={() => {
                        selectCharacter(node.id, { focus: true })
                        setSearch('')
                        setSearchOpen(false)
                      }}
                      className="w-full flex items-center gap-2 rounded px-1.5 py-1 hover:bg-surface-700/60"
                    >
                      <Avatar character={node} src={avatars[node.id]} size={20} />
                      <span className="flex-1 text-[9px] text-surface-200 text-left truncate">{node.name}</span>
                      <span className="text-[7px] text-surface-500">{node.element || ''}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center gap-1 overflow-x-auto min-w-0">
              <button
                type="button"
                onClick={() => setElementFilter('all')}
                className={`h-5 px-1.5 rounded text-[8px] whitespace-nowrap border transition-colors ${
                  elementFilter === 'all'
                    ? 'bg-white/10 text-white border-white/20'
                    : 'text-surface-500 border-transparent hover:text-surface-300 hover:bg-white/[0.04]'
                }`}
              >
                全部 {stats.characters}
              </button>
              {ELEMENT_ORDER.map(element => {
                const color = ELEMENT_COLORS[element]
                const active = elementFilter === element
                return (
                  <button
                    key={element}
                    type="button"
                    onClick={() => setElementFilter(active ? 'all' : element)}
                    title={`${element}元素 · ${elementCounts[element] || 0} 人`}
                    className={`h-5 px-1.5 rounded text-[8px] whitespace-nowrap border transition-colors ${
                      active ? 'text-white border-white/25' : 'text-surface-500 border-transparent hover:text-surface-300 hover:bg-white/[0.04]'
                    }`}
                    style={active ? { background: `${color}2a` } : undefined}
                  >
                    <span className="inline-block w-1.5 h-1.5 rounded-full mr-1" style={{ background: color }} />
                    {element}
                  </button>
                )
              })}
            </div>

            <div className="flex-1" />

            <select
              value={typeFilter}
              onChange={event => setTypeFilter(event.target.value)}
              className="h-6 rounded-md bg-surface-800/70 border border-surface-600/40 text-[8px] text-surface-300 px-1 outline-none"
              title="关系类型筛选"
            >
              <option value="all">全部关系</option>
              {[...RELATION_TYPES, DEFAULT_RELATION_TYPE].map(type => (
                <option key={type.key} value={type.key}>{type.label}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setMutualOnly(value => !value)}
              className={`h-6 px-1.5 rounded-md border text-[8px] flex items-center gap-1 transition-colors ${
                mutualOnly
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'
                  : 'bg-surface-800/70 text-surface-400 border-surface-600/40 hover:text-surface-200'
              }`}
              title="只看双向关系"
            >
              <ArrowLeftRight className="w-2.5 h-2.5" />双向
            </button>
            <button
              type="button"
              onClick={() => setRelayoutToken(value => value + 1)}
              className="w-6 h-6 rounded-md border border-surface-600/40 bg-surface-800/70 text-surface-400 hover:text-white flex items-center justify-center"
              title="重新布局"
            >
              <RefreshCw className="w-3 h-3" />
            </button>
          </div>

          {loading ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-2">
              <Loader2 className="w-5 h-5 text-violet-400 animate-spin" />
              <span className="text-[9px] text-surface-500">正在读取角色语音…</span>
            </div>
          ) : loadError ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-2 px-6 text-center">
              <VolumeX className="w-6 h-6 text-rose-400/80" />
              <p className="text-[10px] text-rose-300">读取失败：{loadError}</p>
              <p className="text-[8px] text-surface-500">请确认基准库已更新，并且角色语音已经爬取。</p>
              <button
                type="button"
                onClick={() => setReloadNonce(value => value + 1)}
                className="mt-1 h-6 px-2 rounded bg-surface-800 border border-surface-600/40 text-[8px] text-surface-300 hover:text-white"
              >
                重试
              </button>
            </div>
          ) : visibleNodes.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-1 px-6 text-center">
              <Network className="w-6 h-6 text-surface-600" />
              <p className="text-[10px] text-surface-400">没有符合当前筛选的关系</p>
              <button
                type="button"
                onClick={() => { setElementFilter('all'); setTypeFilter('all'); setMutualOnly(false) }}
                className="mt-1 h-6 px-2 rounded bg-surface-800 border border-surface-600/40 text-[8px] text-surface-300 hover:text-white"
              >
                清除筛选
              </button>
            </div>
          ) : (
            <RelationGraph
              nodes={visibleNodes}
              edges={visibleEdges}
              avatars={avatars}
              selectedId={selectedId}
              onSelect={id => selectCharacter(id)}
              focusRequest={focusRequest}
              relayoutToken={relayoutToken}
            />
          )}
        </div>

        <aside className="w-[340px] max-w-[46%] min-w-[258px] shrink-0 border-l border-surface-700/35 bg-surface-900/55 flex flex-col min-h-0">
          {selected ? (
            <CharacterPanel
              character={selected}
              relations={relations}
              avatars={avatars}
              onSelect={id => selectCharacter(id, { focus: true })}
              onBack={() => setSelectedId(null)}
              playingVoiceId={playingVoiceId}
              onPlay={voice => playVoice(voice)}
              mode={panelMode}
              onModeChange={setPanelMode}
            />
          ) : (
            <OverviewPanel
              graph={graph}
              stats={stats}
              avatars={avatars}
              onSelect={id => selectCharacter(id, { focus: true })}
              typeFilter={typeFilter}
              onTypeFilter={setTypeFilter}
            />
          )}
        </aside>
      </div>
      )}

      <PlayerBar
        player={{ ...player, ...playerHandlers }}
        status={audioStatus}
        playing={playing}
        time={time}
        duration={duration}
        language={language}
        avatars={avatars}
        getTime={getAudioTime}
        onSeek={seekAudio}
        onToggle={() => player?.voice && playVoice(player.voice)}
        onLanguage={changeLanguage}
        onClose={closePlayer}
        volume={voiceVolume.volume}
        muted={voiceVolume.muted}
        onVolumeChange={voiceVolume.setVolume}
        onToggleMute={voiceVolume.toggleMute}
      />

      {/* 常驻 audio，避免首次点击语音时 PlayerBar 还没挂载、ref 为空 */}
      <audio
        ref={audioRef}
        className="hidden"
        onTimeUpdate={playerHandlers.onTimeUpdate}
        onLoadedMetadata={event => {
          playerHandlers.onLoadedMetadata(event)
          voiceVolume.applyTo(event.currentTarget)
        }}
        onPlay={() => playerHandlers.onPlayState(true)}
        onPause={() => playerHandlers.onPlayState(false)}
        onEnded={playerHandlers.onEnded}
        onError={playerHandlers.onError}
      />
    </div>
  )
}
