import { useState, useEffect, useRef } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useDb } from '../context/DbContext'
import { useScrollMemory } from '../hooks/useScrollMemory'
import useSplitDetail from '../hooks/useSplitDetail'
import SplitDetail from '../components/SplitDetail'
import { getScroller } from '../utils/scrollMemory.mjs'
import { clearDetailScroll } from '../hooks/useDetailState'
import { Plus, Trash2, Search, CheckSquare, Square, ArrowUpDown, GripVertical, ChevronLeft, ChevronRight, X, LayoutGrid, LayoutList, Table2, Eye, CalendarDays, Swords, PanelRightOpen } from 'lucide-react'
import SearchBar from '../components/SearchBar'
import EditModal, { FormInput, ImagePicker } from '../components/EditModal'
import ColorTextInput from '../components/ColorTextInput'
import ColoredText from '../components/ColoredText'
import Lightbox from '../components/Lightbox'
import { ShareIconButton, useShareCard } from '../components/ShareCard'
import { buildChallengeShareSpec } from '../utils/shareCardSpecs.mjs'
import useOverlay from '../hooks/useOverlay'
import { useLazyImage, bumpLazyRevision } from '../hooks/useLazyImage'
import {
  parseResistances, serializeResistances, emptyResistances, hasResistances,
  resistValue, isOverridden, resistSegments, formatResistValue, summarizeResistances,
  pickLegacySpec, extractLegacyResistNotes,
  RESIST_ELEMENTS, PHYS_KEY, PHYS_NAME, RESIST_PRESETS,
  DEFAULT_RESIST, IMMUNE_VALUE,
} from '../utils/perilousResist'
import { SETTINGS_ELEM_ORDER, ELEM_NAME_TO_ID, stripFormatting } from '../utils/colorMarkup'
import {
  THEATER_NODES, PERILOUS_LEVELS,
  buildEnemyIndex, resolveEnemy, prepareEnemyRefs, serializeEnemyRefs,
  enemyImageFile, formatEnemyHp, defaultLevel,
} from '../utils/challengeEnemies'
import { buildPerilousBossHistory } from '../utils/perilousBossHistory.mjs'

// ── 挑战类型 ──
const CHALLENGE_TYPES = {
  spiral_abyss: '深境螺旋',
  imaginarium_theater: '幻想真境剧诗',
  perilous_trail: '幽境危战',
}

const EMPTY_APPEARANCE_ROWS = []

// ── 元素常量 ──
const ALL_ELEMENTS = [
  { id: 1, name: '火', color: '#ef4444' },
  { id: 2, name: '水', color: '#3b82f6' },
  { id: 3, name: '风', color: '#22d3ee' },
  { id: 4, name: '雷', color: '#a855f7' },
  { id: 5, name: '草', color: '#22c55e' },
  { id: 6, name: '冰', color: '#67e8f9' },
  { id: 7, name: '岩', color: '#eab308' },
]

// ── 解析敌人列表（JSON 或逗号分隔文本）──
function parseEnemiesData(raw) {
  if (!raw) return []
  if (typeof raw === 'string' && raw.startsWith('[')) {
    try { return JSON.parse(raw) } catch (_) { return [] }
  }
  return []
}

function parseJsonArray(raw) {
  if (!raw) return []
  if (typeof raw === 'string' && raw.startsWith('[')) {
    try { return JSON.parse(raw) } catch (_) { return [] }
  }
  return []
}

function parseEnemyConfig(raw) {
  const defaults = { round3: [], round6: [], round8: [], round10: [], card1: [], card2: [], card1_hold: false, card2_hold: false }
  if (!raw) return defaults
  try {
    const parsed = { ...defaults, ...JSON.parse(raw) }
    // 旧数据把「坚持战斗」当普通条目塞在圣牌列表里；这里升级为独立布尔字段，
    // 列表只留真正的敌人，显示与编辑都走 card1_hold / card2_hold。
    for (const key of ['card1', 'card2']) {
      const arr = Array.isArray(parsed[key]) ? parsed[key] : []
      const hasMarker = arr.some(v => typeof v === 'string' && /^\(?坚持战斗\)?$/.test(v.trim()))
      if (hasMarker) parsed[`${key}_hold`] = true
      parsed[key] = arr.filter(v => !(typeof v === 'string' && /^\(?坚持战斗\)?$/.test(v.trim())))
    }
    return parsed
  } catch (_) { return defaults }
}

// ── 解析优势/劣势文本 → 渲染数组 ──
function parseAdvDisadv(text, elementsMap) {
  if (!text) return []
  // Format: {elemId} for element icons, | separator, plain text
  const parts = []
  const regex = /\{(\d+)\}/g
  let lastIdx = 0
  let match
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      parts.push({ type: 'text', content: text.slice(lastIdx, match.index) })
    }
    const elemId = parseInt(match[1])
    const elem = elementsMap[elemId]
    parts.push({ type: 'element', id: elemId, name: elem?.name_zh || '', color: elem?.color || '#888', icon: elem?.icon })
    lastIdx = match.index + match[0].length
  }
  if (lastIdx < text.length) {
    parts.push({ type: 'text', content: text.slice(lastIdx) })
  }
  return parts
}

// ── 挑战时间规则 ──
// 深境螺旋 / 幻想真境剧诗：开始日凌晨 4:00 开启，结束日凌晨 4:00 关闭
// 幽境危战：开始日上午 10:00 开启，结束日凌晨 4:00 关闭
const CHALLENGE_TIME_RULES = {
  spiral_abyss: { startHour: 4, endHour: 4 },
  imaginarium_theater: { startHour: 4, endHour: 4 },
  perilous_trail: { startHour: 10, endHour: 4 },
}

// 解析 YYYY-MM-DD 为本地时间（非法输入返回 null，视为无该边界）
function parseLocalDate(str) {
  if (!str) return null
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(str).trim())
  if (!m) return null
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return Number.isNaN(d.getTime()) ? null : d
}

function fmtDateStr(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// 炫彩框判定：是否处于进行中（按各类型的开启/关闭小时规则）
function isChallengeActive(challenge) {
  const now = new Date()
  const rule = CHALLENGE_TIME_RULES[challenge?.type] || { startHour: 4, endHour: 4 }
  if (challenge?.start_date) {
    const start = parseLocalDate(challenge.start_date)
    if (start) {
      start.setHours(rule.startHour, 0, 0, 0)
      if (now < start) return false
    }
  }
  if (challenge?.end_date) {
    const end = parseLocalDate(challenge.end_date)
    if (end) {
      end.setHours(rule.endHour, 0, 0, 0)
      if (now >= end) return false
    }
  }
  return true
}

// 月份加减（月末溢出时钳制到目标月最后一天）
function addMonthsTo(dateStr, months) {
  const d = parseLocalDate(dateStr)
  if (!d) return ''
  const target = new Date(d.getFullYear(), d.getMonth() + months, 1)
  const daysInTarget = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate()
  target.setDate(Math.min(d.getDate(), daysInTarget))
  return fmtDateStr(target)
}

function addDaysTo(dateStr, days) {
  const d = parseLocalDate(dateStr)
  if (!d) return ''
  d.setDate(d.getDate() + days)
  return fmtDateStr(d)
}

// 幻想真境剧诗命名：'幻想真境剧诗·第N期' → 第 N+1 期
function incrementTheaterName(name) {
  if (!name) return ''
  const m = String(name).match(/第(\d+)期/)
  if (!m) return ''
  return String(name).replace(/第(\d+)期/, `第${Number(m[1]) + 1}期`)
}

// 添加新条目时的预填：按该类型最新已添加条目推算
// 深境螺旋 / 幻想真境剧诗：每月固定周期，整体顺延一个月
// 幽境危战：结束与下个开始的间隔恒为 8 天（版本更迭的周三到下一个周三），
//           结束与下个结束间隔 42 天（版本周期），即以最新结束日期为锚点顺延
function buildPrefillFor(type, list) {
  let latest = null
  for (const c of list || []) {
    if (!c?.start_date) continue
    if (!latest || c.start_date > latest.start_date) latest = c
  }
  if (!latest) return {}
  if (type === 'spiral_abyss') {
    return { start_date: addMonthsTo(latest.start_date, 1), end_date: addMonthsTo(latest.end_date, 1) }
  }
  if (type === 'imaginarium_theater') {
    return {
      start_date: addMonthsTo(latest.start_date, 1),
      end_date: addMonthsTo(latest.end_date, 1),
      name_zh: incrementTheaterName(latest.name_zh),
    }
  }
  if (type === 'perilous_trail') {
    if (latest.end_date) {
      return { start_date: addDaysTo(latest.end_date, 8), end_date: addDaysTo(latest.end_date, 42) }
    }
    // 最新条目缺结束日期时，退化为按版本周期从开始日期顺延
    return { start_date: addDaysTo(latest.start_date, 42), end_date: addDaysTo(latest.start_date, 76) }
  }
  return {}
}

// ── 确保 challenges 表有所需列（幂等，弥补迁移未触发的场景）──
async function ensureSchemaColumns() {
  const columns = ['upper_buff', 'lower_buff', 'moon_blessing']
  for (const col of columns) {
    try {
      const res = await window.electronAPI?.dbQuery(`ALTER TABLE challenges ADD COLUMN ${col} TEXT`)
      if (res?.error) { /* column exists, ignore */ }
    } catch (_) { /* already exists */ }
  }
  // perilous_trail_bosses
  const perilousCols = [
    ['hidden_info', 'TEXT'],
    // 抗性从"名称下划线附注"里独立出来（见 utils/perilousResist.js）
    ['resistances', 'TEXT'],
  ]
  for (const [name, type] of perilousCols) {
    try {
      const res = await window.electronAPI?.dbQuery(`ALTER TABLE perilous_trail_bosses ADD COLUMN ${name} ${type}`)
      if (res?.error) { /* already exists */ }
    } catch (_) {}
  }
}

/**
 * 抗性数据迁移：把写在名称/详情/血量附注里的抗性抽到 resistances 字段，并去掉附注。
 *
 * 放在挂载时做（而不是只提供一次性脚本）的理由：数据库可能被外部导入或整体替换，
 * 自愈式迁移不需要用户记得再跑一次脚本。函数本身是幂等的 —— 迁移过的记录名称里
 * 已经没有抗性附注，再跑一次查不到东西。
 */
async function migratePerilousResistances(query) {
  let rows
  try {
    const res = await query("SELECT id, boss_name, details, boss_hp, resistances FROM perilous_trail_bosses")
    rows = res?.data || []
  } catch (_) { return 0 }   // 表/列还没就绪

  let migrated = 0
  for (const row of rows) {
    if (row.resistances) continue                     // 已经有独立字段，不覆盖
    const spec = pickLegacySpec([row.boss_name, row.details, row.boss_hp])
    if (!spec) continue
    const fields = {}
    for (const [col, val] of [['boss_name', row.boss_name], ['details', row.details], ['boss_hp', row.boss_hp]]) {
      const { text, specs } = extractLegacyResistNotes(val || '')
      if (specs.length > 0) fields[col] = text
    }
    const keys = Object.keys(fields)
    if (keys.length === 0) continue
    try {
      const sets = keys.map(k => `${k} = ?`).join(', ')
      await query(
        `UPDATE perilous_trail_bosses SET ${sets}, resistances = ? WHERE id = ?`,
        [...keys.map(k => fields[k]), serializeResistances(spec), row.id]
      )
      migrated++
    } catch (e) {
      console.error('抗性迁移失败 id=' + row.id, e)
    }
  }
  if (migrated > 0) console.log(`[perilous] 抗性数据迁移完成：${migrated} 条`)
  return migrated
}

const CHALLENGE_TYPE_KEYS = ['spiral_abyss', 'imaginarium_theater', 'perilous_trail']

export default function ChallengesPage() {
  const { query, readImage } = useDb()
  const share = useShareCard()
  // 全局搜索深链：/challenges?type=spiral_abyss 直接切到对应挑战页签
  const [searchParams] = useSearchParams()
  const requestedTypeRaw = searchParams.get('type')
  const requestedType = CHALLENGE_TYPE_KEYS.includes(requestedTypeRaw) ? requestedTypeRaw : null
  const focusChallengeId = Number(searchParams.get('focus')) || null
  const locateContent = searchParams.get('locate') === '1'
  const locateOpenedRef = useRef(null)
  // ── 滚动位置记忆 ──
  // 挑战页没有 data-item-id 锚点，退化用像素位置 + 收敛循环（见 utils/scrollMemory.mjs）：
  // 内容是一段段异步加载出来的，旧实现"高度够大就滚一次"会把位置留在半路。
  // 两栏布局后列表自成一栏滚动容器，快照必须落在它身上（<main> 不再滚动）
  const listScrollRef = useRef(null)
  const scrollStateRef = useRef({ activeType: null })
  const { restoring, readSaved, restore, saveNow, persistState, shouldRestore } = useScrollMemory('challenges', {
    getState: () => scrollStateRef.current,
    scrollerRef: listScrollRef,
  })

  // ── 基础数据 ──
  const [challenges, setChallenges] = useState([])
  const [childData, setChildData] = useState({}) // challenge_id -> child rows
  const [charMap, setCharMap] = useState({})
  const [elemMap, setElemMap] = useState({})
  const [elemIcons, setElemIcons] = useState({}) // element icon filename -> base64
  // 敌情档案索引：挑战里的怪物按名称关联到敌情详情（图片、名称、跳转）
  const [enemyIndex, setEnemyIndex] = useState(null)
  // challenge_id -> 该期敌人的出场记录，用来补默认等级/实际血量
  const [appearanceMap, setAppearanceMap] = useState({})

  // ── UI 状态 ──
  const [activeType, setActiveType] = useState(requestedType || 'perilous_trail')
  scrollStateRef.current = { activeType }
  const [search, setSearch] = useState('')
  const [sortAsc, setSortAsc] = useState(false)
  const [selectMode, setSelectMode] = useState(false)
  const [selected, setSelected] = useState(new Set())
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState({})
  const [formChildren, setFormChildren] = useState(null) // type-specific child form data
  const [saving, setSaving] = useState(false)
  const [lightbox, setLightbox] = useState(null)
  // 幽境危战专用视图：卡片（原样）/ 缩略图网格（一屏纵览）/ 索引表（按版本速查）
  const [perilousView, setPerilousView] = useState(() => {
    const remembered = localStorage.getItem('perilous_view')
    if (remembered) return remembered
    try {
      const defs = JSON.parse(localStorage.getItem('default_view_mode') || '{}')
      if (['card', 'thumb', 'index'].includes(defs.perilous)) return defs.perilous
    } catch (_) {}
    return 'card'
  })
  // 快速预览：不离开当前视图就能翻看某一期的完整 BOSS 信息
  const [quickPreview, setQuickPreview] = useState(null)   // { id }
  // 从索引/缩略图跳回卡片视图时要定位的那一期（渲染完成后再滚，见下面的 effect）
  const [pendingScrollId, setPendingScrollId] = useState(null)
  // 全局搜索深链只自动滚动一次，避免页面后续重渲染把用户又拽回目标期
  const focusScrolledRef = useRef(null)
  useEffect(() => { try { localStorage.setItem('perilous_view', perilousView) } catch (_) {} }, [perilousView])

  // ── 加载 ──
  useEffect(() => { loadMaps() }, [])

  // 敌情档案索引只加载一次；老库没有 enemy_archive 时静默降级为纯文本
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const res = await query(
          `SELECT id, name_zh, title, icon, local_image, category, subgroup, map_kind, base_id, is_variant, sort_order
           FROM enemy_archive ORDER BY sort_order`
        )
        if (!cancelled) setEnemyIndex(buildEnemyIndex(res.data || []))
      } catch (_) {
        if (!cancelled) setEnemyIndex(buildEnemyIndex([]))
      }
    })()
    return () => { cancelled = true }
  }, [])

  // 抗性字段自愈式迁移：历史数据把抗性写在名称附注里，抽到 resistances 后附注即被去掉。
  // 迁移完重新拉一次当前类型的列表，否则界面上还是旧文本。
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      // 先补列再迁移：resistances 是新加的字段，老库上直接 SELECT 会报 no such column
      await ensureSchemaColumns()
      const n = await migratePerilousResistances(query)
      if (!cancelled && n > 0) loadChallenges(activeType)
    })()
    return () => { cancelled = true }
  }, [])
  const initialLoadDone = useRef(false)
  // 开发环境 StrictMode 会把挂载 effect 连跑两遍。第一遍恢复时会先写回页面状态，
  // 第二遍再 readSaved() 就会读到刚写回的默认页签（幽境危战），把页签拨回去；
  // 因此首遍读到的快照要固定下来。loadedTypeRef 记住本次挂载已加载的页签，
  // 只有用户真的切了页签才写状态，避免恢复过程中用初始默认值覆盖存档。
  const savedStateRef = useRef(undefined) // undefined=还没读；null=没有存档
  const loadedTypeRef = useRef(null)
  const loadSeqRef = useRef(0)

  // 只读一次存档：StrictMode 的第二遍挂载直接复用首遍结果，不重新读（可能已被写脏）
  function readSavedOnce() {
    if (savedStateRef.current === undefined) savedStateRef.current = readSaved()
    return savedStateRef.current
  }

  // activeType/sortAsc 变化时重新加载（跳过首次，由 mount effect 控制）
  useEffect(() => {
    if (!initialLoadDone.current) return
    loadChallenges()
  }, [activeType, sortAsc])

  // 搜索/排序变化时通知懒加载图片重新检查视口
  useEffect(() => { bumpLazyRevision() }, [search, sortAsc])

  // ── 挂载：返回则恢复（类型 + 滚动位置），从侧栏进入则置顶 ──
  // 先恢复 activeType（触发对应数据加载），内容到位后再校正滚动位置
  useEffect(() => {
    // 全局搜索带 type 进来：以 URL 为准，不恢复上次页签/滚动位置
    if (requestedType) {
      const main = listScrollRef.current
      if (main) main.scrollTop = 0
      if (requestedType !== activeType) setActiveType(requestedType)
      initialLoadDone.current = true
      loadedTypeRef.current = requestedType
      loadChallenges(requestedType)
      return undefined
    }
    if (!shouldRestore()) {
      const main = listScrollRef.current
      if (main) main.scrollTop = 0
      // 从侧栏进入：应用「外观 → 默认视图模式 → 幽境危战」的选择；
      // 从详情/其他页面返回则保留本次会话记住的视图。
      try {
        const defs = JSON.parse(localStorage.getItem('default_view_mode') || '{}')
        if (['card', 'thumb', 'index'].includes(defs.perilous)) setPerilousView(defs.perilous)
      } catch (_) {}
      initialLoadDone.current = true
      loadedTypeRef.current = activeType
      loadChallenges()
      return undefined
    }
    let cancelled = false
    ;(async () => {
      const saved = readSavedOnce()
      const restoreType = saved?.state?.activeType || activeType
      if (saved?.state?.activeType) setActiveType(restoreType)
      initialLoadDone.current = true
      loadedTypeRef.current = restoreType
      await loadChallenges(restoreType)   // 显式传入类型，不依赖闭包中的 activeType
      if (cancelled) return
      await restore(saved?.snapshot)
    })()
    return () => { cancelled = true }
  }, [])

  // 已经在挑战页时从全局搜索再跳到另一个类型（只改 query，不重新挂载）
  useEffect(() => {
    if (!requestedType || !initialLoadDone.current) return
    setActiveType(prev => (prev === requestedType ? prev : requestedType))
  }, [requestedType])

  // ── 上报挑战类型与编辑弹窗状态给开发者工具栏（挑战爬虫使用）──
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('devtoolbar-challenge-state', {
      detail: { type: activeType, editing: modalOpen },
    }))
  }, [activeType, modalOpen])

  // ── 接收开发者工具栏挑战爬虫的填充数据，应用到当前编辑表单 ──
  useEffect(() => {
    function handleCrawlFill(e) {
      const d = e.detail
      if (!d || d.type !== activeType) return
      if (d.form) setForm(prev => ({ ...prev, ...d.form }))
      if (d.children) applyCrawlChildren(d.children)
      if (d.summary) alert(d.summary)
    }
    window.addEventListener('challenge-crawl-fill', handleCrawlFill)
    return () => window.removeEventListener('challenge-crawl-fill', handleCrawlFill)
  }, [activeType])

  // 按类型将爬取数据合并进 formChildren（保留 nanoka 缺失字段的现有值）
  function applyCrawlChildren(child) {
    const t = activeType
    if (t === 'spiral_abyss') {
      setFormChildren(prev => {
        const chambers = (prev?.chambers || []).map(ch => {
          const fill = (child.chambers || []).find(c => c.chamber === ch.chamber)
          if (!fill) return ch
          return {
            ...ch,
            upper: { ...ch.upper, enemies: fill.upper || [] },
            lower: { ...ch.lower, enemies: fill.lower || [] },
          }
        })
        return { chambers }
      })
    } else if (t === 'imaginarium_theater') {
      setFormChildren(prev => {
        const next = { ...(prev || {}) }
        if (child.recommended_elements) next.recommended_elements = child.recommended_elements
        if (child.opening_characters) next.opening_characters = child.opening_characters
        if (child.special_guests) next.special_guests = child.special_guests
        if (child.enemy_config) {
          // 只覆盖回合 BOSS，保留圣牌（nanoka 无圣牌数据）
          next.enemy_config = { ...(prev?.enemy_config || {}), ...child.enemy_config }
        }
        return next
      })
    } else if (t === 'perilous_trail') {
      setFormChildren(prev => {
        const bosses = {}
        for (const diff of ['treacherous', 'fearless', 'desperate']) {
          const crawled = child.bosses?.[diff] || []
          const existing = prev?.bosses?.[diff] || []
          bosses[diff] = crawled.map((b, i) => {
            const ex = existing[i] || { id: -Date.now() - i }
            return {
              id: ex.id,
              boss_name: mergeBossNameWithNote(b.boss_name, ex.boss_name),
              boss_image: b.boss_image || ex.boss_image || '',
              boss_level: b.boss_level || ex.boss_level || '',
              boss_hp: b.boss_hp || ex.boss_hp || '',
              advantages: b.advantages || ex.advantages || '',
              disadvantages: b.disadvantages || ex.disadvantages || '',
              details: b.details || ex.details || '',
              hidden_info: ex.hidden_info || '',
              resistances: ex.resistances || '',
            }
          })
        }
        return { bosses }
      })
    }
  }

  // 幽境危战 BOSS 名称合并：现有名称若已手动添加附注（如抗性 [note="..."]），
  // 保留附注及其内容（含换行、元素图标 {id}），仅将可见名称替换为爬取值
  // （绝境难度的红色加粗标记随爬取名称一并带入）
  function mergeBossNameWithNote(crawled, existing) {
    if (!crawled) return existing || ''
    if (!existing) return crawled
    const m = existing.match(/\[note="([^"]*)"\]/)
    if (!m) return crawled
    return `[note="${m[1]}"]${crawled}[/note]`
  }

  // activeType 变化时立即把状态写回（保留已有的滚轮快照，不重新采集）。
  // 恢复流程也会 setActiveType，但那个页签已经在存档里，不重复写；
  // 同时避免挂载首帧用初始默认值（幽境危战）覆盖恢复出来的页签。
  useEffect(() => {
    if (!initialLoadDone.current) return
    if (loadedTypeRef.current === activeType) return
    loadedTypeRef.current = activeType
    persistState()
  }, [activeType, persistState])

  async function loadMaps() {
    const [chars, elems, settingsRes] = await Promise.all([
      query('SELECT id, name_zh, card_art, splash_art, rarity, element_id FROM characters'),
      query('SELECT id, name_zh, name_en, color, icon FROM elements'),
      query("SELECT value FROM settings WHERE key = 'element_colors'"),
    ])
    const cm = {}; for (const c of (chars.data || [])) cm[c.id] = c
    const em = {}; for (const e of (elems.data || [])) em[e.id] = e
    setCharMap(cm)

    // Merge element icons from settings (element_colors: [{color, icon}, ...])
    // Settings array follows PRESET_COLORS order (see SETTINGS_ELEM_ORDER in colorMarkup)
    const nameToId = {}
    for (const e of Object.values(em)) nameToId[e.name_zh] = e.id
    try {
      const raw = settingsRes.data?.[0]?.value
      if (raw) {
        const arr = JSON.parse(raw)
        arr.forEach((item, i) => {
          const label = SETTINGS_ELEM_ORDER[i]
          const elemId = label ? nameToId[label] : null
          if (item.icon && elemId && em[elemId]) {
            em[elemId] = { ...em[elemId], icon: item.icon }
          }
        })
      }
    } catch (_) {}
    setElemMap(em)

    // Load element icon image data (parallel)
    const icons = {}
    const iconNames = new Set()
    for (const e of Object.values(em)) {
      if (e.icon) iconNames.add(e.icon)
    }
    const iconResults = await Promise.all(
      [...iconNames].map(async (iconName) => {
        try {
          const res = await readImage(iconName)
          return { iconName, data: res || null }
        } catch (_) { return { iconName, data: null } }
      })
    )
    for (const { iconName, data } of iconResults) {
      icons[iconName] = data
    }
    setElemIcons(icons)
  }

  // 快速切 Tab / 挂载恢复会并发发出多个类型的加载。单条 SQL 走 ipcMain.handle
  // 确实按发出顺序返回，但一次加载包含多段 await（子表、敌情关联），
  // 整批的落地顺序并不保证；用序号丢弃过期批次，避免旧类型覆盖新列表。
  async function loadChallenges(type) {
    const at = type || activeType
    const seq = ++loadSeqRef.current
    const res = await query(
      `SELECT * FROM challenges WHERE type = ? ORDER BY version ${sortAsc ? 'ASC' : 'DESC'}, start_date ${sortAsc ? 'ASC' : 'DESC'}`,
      [at]
    )
    const list = res.data || []

    // Load child data BEFORE setting challenges — ensures scrollHeight is complete
    // when the scroll-restore effect fires on [challenges].
    if (list.length > 0) {
      const ids = list.map(c => c.id)
      const placeholders = ids.map(() => '?').join(',')
      const childMap = {}
      for (const c of list) childMap[c.id] = null

      if (at === 'spiral_abyss') {
        const cr = await query(
          `SELECT * FROM spiral_abyss_floors WHERE challenge_id IN (${placeholders}) ORDER BY chamber_number, half`,
          ids
        )
        for (const row of (cr.data || [])) {
          if (!childMap[row.challenge_id]) childMap[row.challenge_id] = []
          childMap[row.challenge_id].push(row)
        }
      } else if (at === 'imaginarium_theater') {
        const cr = await query(
          `SELECT * FROM imaginarium_theater_seasons WHERE challenge_id IN (${placeholders}) ORDER BY id`,
          ids
        )
        for (const row of (cr.data || [])) {
          childMap[row.challenge_id] = row
        }
      } else if (at === 'perilous_trail') {
        const cr = await query(
          `SELECT * FROM perilous_trail_bosses WHERE challenge_id IN (${placeholders}) ORDER BY difficulty, boss_index`,
          ids
        )
        for (const row of (cr.data || [])) {
          if (!childMap[row.challenge_id]) childMap[row.challenge_id] = []
          childMap[row.challenge_id].push(row)
        }
      }

      if (seq !== loadSeqRef.current) return
      // 深渊/剧诗的怪物要与敌情档案关联：拉取该期出场记录补实际 HP、等级
      if (at === 'spiral_abyss' || at === 'imaginarium_theater') {
        try {
          const ar = await query(
            `SELECT challenge_id, enemy_id, enemy_name, mode, location, level, hp
             FROM enemy_appearances WHERE challenge_id IN (${placeholders})`,
            ids
          )
          const byChallenge = {}
          for (const row of (ar.data || [])) {
            const key = String(row.challenge_id)
            if (!byChallenge[key]) byChallenge[key] = []
            byChallenge[key].push(row)
          }
          if (seq !== loadSeqRef.current) return
          setAppearanceMap(byChallenge)
        } catch (_) {
          setAppearanceMap({})
        }
      } else {
        setAppearanceMap({})
      }
      if (seq !== loadSeqRef.current) return
      setChildData(childMap)
    } else {
      if (seq !== loadSeqRef.current) return
      setChildData({})
    }
    if (seq !== loadSeqRef.current) return
    setChallenges(list)
  }

  // ── 增删改 ──
  function openAdd() {
    setEditing(null)
    // 根据该类型最新条目预填开始/结束日期（剧诗还会顺延期数命名）
    const prefill = buildPrefillFor(activeType, challenges)
    setForm({
      version: '',
      type: activeType,
      name_zh: prefill.name_zh || '',
      start_date: prefill.start_date || '',
      end_date: prefill.end_date || '',
      upper_buff: '', lower_buff: '', moon_blessing: '',
    })
    initFormChildren(null, activeType)
    setModalOpen(true)
  }

  async function openEdit(challenge) {
    setEditing(challenge)
    setForm({
      version: challenge.version,
      type: challenge.type,
      name_zh: challenge.name_zh || '',
      start_date: challenge.start_date || '',
      end_date: challenge.end_date || '',
      upper_buff: challenge.upper_buff || '',
      lower_buff: challenge.lower_buff || '',
      moon_blessing: challenge.moon_blessing || '',
    })

    // Load child data into form
    const ct = challenge.type
    if (ct === 'spiral_abyss') {
      const res = await query(
        'SELECT * FROM spiral_abyss_floors WHERE challenge_id = ? ORDER BY chamber_number, half',
        [challenge.id]
      )
      initFormChildren(res.data || [], 'spiral_abyss')
    } else if (ct === 'imaginarium_theater') {
      const res = await query(
        'SELECT * FROM imaginarium_theater_seasons WHERE challenge_id = ? ORDER BY id LIMIT 1',
        [challenge.id]
      )
      initFormChildren(res.data?.[0] || null, 'imaginarium_theater')
    } else if (ct === 'perilous_trail') {
      const res = await query(
        'SELECT * FROM perilous_trail_bosses WHERE challenge_id = ? ORDER BY difficulty, boss_index',
        [challenge.id]
      )
      initFormChildren(res.data || [], 'perilous_trail')
    }
    setModalOpen(true)
  }

  function initFormChildren(existing, forType) {
    const t = forType || activeType
    if (t === 'spiral_abyss') {
      // Build 3 chambers × 2 halves structure
      const chambers = []
      for (let ci = 1; ci <= 3; ci++) {
        const upper = (existing || []).find(r => r.chamber_number === ci && r.half === 1)
        const lower = (existing || []).find(r => r.chamber_number === ci && r.half === 2)
        chambers.push({
          chamber: ci,
          upper: { id: upper?.id || -Date.now() - ci * 2, enemies: parseEnemiesData(upper?.enemies_data) },
          lower: { id: lower?.id || -Date.now() - ci * 2 - 1, enemies: parseEnemiesData(lower?.enemies_data) },
        })
      }
      setFormChildren({ chambers })
    } else if (t === 'imaginarium_theater') {
      const data = existing || {}
      setFormChildren({
        recommended_elements: parseJsonArray(data.recommended_elements),
        opening_characters: parseJsonArray(data.opening_characters),
        special_guests: parseJsonArray(data.special_guests),
        enemy_config: parseEnemyConfig(data.enemy_config),
      })
    } else if (t === 'perilous_trail') {
      const difficulties = ['treacherous', 'fearless', 'desperate']
      const bosses = {}
      for (const diff of difficulties) {
        bosses[diff] = []
        for (let bi = 1; bi <= 3; bi++) {
          const existingBoss = (existing || []).find(r => r.difficulty === diff && r.boss_index === bi)
          bosses[diff].push({
            id: existingBoss?.id || -Date.now() - bi,
            boss_name: existingBoss?.boss_name || '',
            boss_image: existingBoss?.boss_image || '',
            boss_level: existingBoss?.boss_level || PERILOUS_LEVELS[diff],
            boss_hp: existingBoss?.boss_hp || '',
            advantages: existingBoss?.advantages || '',
            disadvantages: existingBoss?.disadvantages || '',
            details: existingBoss?.details || '',
            hidden_info: existingBoss?.hidden_info || '',
            resistances: existingBoss?.resistances || '',
          })
        }
      }
      setFormChildren({ bosses })
    }
  }

  function updateFormChild(...args) {
    const t = form.type || activeType
    if (t === 'spiral_abyss') {
      updateSpiralChild(...args)
    } else if (t === 'imaginarium_theater') {
      updateTheaterChild(...args)
    } else if (t === 'perilous_trail') {
      updatePerilousChild(...args)
    }
  }

  function updateSpiralChild(chamberIdx, half, enemies) {
    setFormChildren(prev => {
      const chambers = [...prev.chambers]
      chambers[chamberIdx] = { ...chambers[chamberIdx], [half]: { ...chambers[chamberIdx][half], enemies } }
      return { chambers }
    })
  }

  function updateTheaterChild(field, value) {
    setFormChildren(prev => ({ ...prev, [field]: value }))
  }

  function updateTheaterEnemyConfig(nodeKey, enemies) {
    setFormChildren(prev => ({
      ...prev,
      enemy_config: { ...prev.enemy_config, [nodeKey]: enemies },
    }))
  }

  function updatePerilousChild(difficulty, bossIdx, field, value) {
    setFormChildren(prev => {
      const bosses = { ...prev.bosses }
      const list = [...bosses[difficulty]]
      list[bossIdx] = { ...list[bossIdx], [field]: value }
      bosses[difficulty] = list
      return { bosses }
    })
  }

  async function handleSave() {
    if (saving) return
    if (!form.version || !form.version.trim()) {
      alert('请输入版本号')
      return
    }
    setSaving(true)
    try {
      // Ensure schema columns exist (idempotent; catches migration misses)
      await ensureSchemaColumns()

      let challengeId = editing ? editing.id : null

      // Buff 字段是纯文本输入，保存时去掉历史/粘贴带进来的富文本标记
      const upperBuff = stripFormatting(form.upper_buff) || null
      const lowerBuff = stripFormatting(form.lower_buff) || null
      const moonBlessing = stripFormatting(form.moon_blessing) || null

      if (editing) {
        await query(
          'UPDATE challenges SET version = ?, type = ?, name_zh = ?, start_date = ?, end_date = ?, upper_buff = ?, lower_buff = ?, moon_blessing = ? WHERE id = ?',
          [form.version, form.type, form.name_zh || null, form.start_date || null, form.end_date || null, upperBuff, lowerBuff, moonBlessing, editing.id]
        )
        challengeId = editing.id
        // Delete old child data
        if (form.type === 'spiral_abyss') {
          await query('DELETE FROM spiral_abyss_floors WHERE challenge_id = ?', [challengeId])
        } else if (form.type === 'imaginarium_theater') {
          await query('DELETE FROM imaginarium_theater_seasons WHERE challenge_id = ?', [challengeId])
        } else if (form.type === 'perilous_trail') {
          await query('DELETE FROM perilous_trail_bosses WHERE challenge_id = ?', [challengeId])
        }
      } else {
        await query(
          'INSERT INTO challenges (version, type, name_zh, start_date, end_date, upper_buff, lower_buff, moon_blessing) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [form.version, form.type, form.name_zh || null, form.start_date || null, form.end_date || null, upperBuff, lowerBuff, moonBlessing]
        )
        const idRes = await query('SELECT MAX(id) as id FROM challenges')
        challengeId = idRes.data?.[0]?.id
      }

      // Save child data
      if (form.type === 'spiral_abyss' && formChildren?.chambers) {
        for (const ch of formChildren.chambers) {
          for (const half of ['upper', 'lower']) {
            const h = ch[half]
            if (h.enemies.length > 0) {
              await query(
                'INSERT INTO spiral_abyss_floors (challenge_id, chamber_number, half, enemies_data) VALUES (?, ?, ?, ?)',
                [challengeId, ch.chamber, half === 'upper' ? 1 : 2, JSON.stringify(h.enemies)]
              )
            }
          }
        }
      } else if (form.type === 'imaginarium_theater' && formChildren) {
        await query(
          'INSERT INTO imaginarium_theater_seasons (challenge_id, recommended_elements, opening_characters, special_guests, enemy_config) VALUES (?, ?, ?, ?, ?)',
          [
            challengeId,
            JSON.stringify(formChildren.recommended_elements || []),
            JSON.stringify(formChildren.opening_characters || []),
            JSON.stringify(formChildren.special_guests || []),
            JSON.stringify(formChildren.enemy_config || {}),
          ]
        )
      } else if (form.type === 'perilous_trail' && formChildren?.bosses) {
        const diffs = ['treacherous', 'fearless', 'desperate']
        for (const diff of diffs) {
          const list = formChildren.bosses[diff] || []
          for (let bi = 0; bi < list.length; bi++) {
            const b = list[bi]
            if (b.boss_name || b.boss_image) {
              await query(
                `INSERT INTO perilous_trail_bosses (challenge_id, difficulty, boss_index, boss_name, boss_image, boss_level, boss_hp, advantages, disadvantages, details, hidden_info, resistances)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [challengeId, diff, bi + 1, b.boss_name || null, b.boss_image || null, b.boss_level || null, b.boss_hp || null, b.advantages || null, b.disadvantages || null, b.details || null, b.hidden_info || null, b.resistances || null]
              )
            }
          }
        }
      }

      setModalOpen(false)
      await loadChallenges()
    } catch (e) {
      console.error('Save failed:', e)
      const msg = e.message || '未知错误'
      if (msg.includes('UNIQUE constraint') && msg.includes('challenges')) {
        alert('保存失败：已存在相同版本+类型+名称的记录，请修改版本号或名称。')
      } else {
        alert('保存失败: ' + msg)
      }
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(challenge) {
    if (!confirm(`确定删除${challenge.version}版本挑战记录？`)) return
    await query('DELETE FROM challenges WHERE id = ?', [challenge.id])
    loadChallenges()
  }

  function toggleSelect(id) {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  function toggleSelectAll() {
    const ids = filtered.map(c => c.id)
    if (ids.every(id => selected.has(id))) setSelected(new Set())
    else setSelected(new Set(ids))
  }

  async function handleBulkDelete() {
    if (selected.size === 0) return
    if (!confirm(`确定删除选中的 ${selected.size} 条挑战记录？`)) return
    const ids = [...selected]
    await query(`DELETE FROM challenges WHERE id IN (${ids.map(() => '?').join(',')})`, ids)
    setSelected(new Set())
    loadChallenges()
  }

  const searchLower = search.toLowerCase()
  // 版本号敏感搜索：搜索词形如 "6.7"（数字+小数点）时，视为版本号，
  // 只精确匹配该版本下的挑战，剔除名称/BOSS 血量（如 216.7%）等包含该数字串的多余结果
  const searchTrimmed = searchLower.trim()
  const versionLike = /^\d+(\.\d+)+$/.test(searchTrimmed)
  const filtered = challenges.filter(c => {
    // 切 Tab 时 activeType 立刻变，而 challenges 要等异步查询回来才换 ——
    // 中间这段窗口里 challenges 还是上一个类型的记录。以前这里不校验类型，
    // 于是"看到的是剧诗的行、取的是剧诗的对象子数据"，详情栏/缩略图直接把
    // 一个对象当数组用就炸了（bosses.filter is not a function）。
    if (c.type && c.type !== activeType) return false
    if (!search) return true
    if (versionLike) {
      return c.version.toLowerCase() === searchTrimmed
    }
    if (c.version.toLowerCase().includes(searchLower)) return true
    if (c.name_zh && c.name_zh.toLowerCase().includes(searchLower)) return true
    // Search child data (boss names, advantages, details, etc.)
    const children = childData[c.id]
    if (children) {
      if (Array.isArray(children)) {
        for (const child of children) {
          // Search all string fields
          for (const val of Object.values(child)) {
            if (typeof val === 'string' && val.toLowerCase().includes(searchLower)) return true
          }
        }
      } else {
        // Single child object
        for (const val of Object.values(children)) {
          if (typeof val === 'string' && val.toLowerCase().includes(searchLower)) return true
        }
      }
    }
    return false
  })

  // ── 右侧详情栏（幽境危战专用）──
  // 与武器/圣遗物等板块同一套实现，唯一区别是 defaultCollapsed：
  // 挑战页平时是"三期卡片纵向铺开"，详情栏默认收起来，点某期才展开。
  const split = useSplitDetail({
    storageKey: 'perilous',
    items: activeType === 'perilous_trail' ? filtered : [],
    enabled: !restoring,
    listRef: listScrollRef,
    defaultCollapsed: true,
  })

  // 切回卡片视图并等它真正渲染出来，再把目标期滚进视口。
  // 注意必须写在 filtered 之后：依赖数组是渲染期求值的，写前面会踩 const 的 TDZ。
  useEffect(() => {
    if (perilousView !== 'card' || pendingScrollId == null) return
    const el = document.querySelector(`[data-challenge-id="${pendingScrollId}"]`)
    if (!el) return
    el.scrollIntoView({ block: 'start', behavior: 'smooth' })
    setPendingScrollId(null)
  }, [perilousView, pendingScrollId, filtered])

  // 全局搜索深链 /challenges?type=…&focus=…：清掉页内搜索、切回卡片视图，
  // 等列表渲染后再把目标期滚到视野中间（只改 hash 时页面不会重新挂载）。
  useEffect(() => {
    if (!focusChallengeId) return
    setSearch('')
    if (perilousView !== 'card') setPerilousView('card')
    // 只在 focus id 变化时执行；用户随后自己改搜索/视图不应该被拉回去
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusChallengeId])

  useEffect(() => {
    if (!focusChallengeId || focusScrolledRef.current === focusChallengeId) return undefined
    const timer = setTimeout(() => {
      const el = document.querySelector(`[data-challenge-id="${focusChallengeId}"]`)
      if (el) {
        el.scrollIntoView({ block: 'center', behavior: 'smooth' })
        focusScrolledRef.current = focusChallengeId
      }
    }, 220)
    return () => clearTimeout(timer)
  }, [focusChallengeId, filtered, activeType])

  // 全局搜索内容命中：把目标期的详情栏展开，SearchHighlightHost 才能定位
  // BOSS 详情/敌人配置等只在详情栏里渲染的正文。
  useEffect(() => {
    if (!locateContent || !focusChallengeId || activeType !== 'perilous_trail') return
    if (!filtered.some(c => c.id === focusChallengeId)) return
    if (locateOpenedRef.current === focusChallengeId) return
    locateOpenedRef.current = focusChallengeId
    split.openDetail(focusChallengeId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locateContent, focusChallengeId, activeType, filtered])

  // 当前选中的幽境危战期次（右侧详情栏内容）
  const activePerilous = activeType === 'perilous_trail' && split.activeId != null
    ? filtered.find(c => c.id === split.activeId && c.type === 'perilous_trail') || null
    : null

  /** 从缩略图/索引表打开某一期的详情栏 */
  const openPerilousDetail = (id) => {
    if (activeType !== 'perilous_trail') return
    split.openDetail(id)
  }

  /** 把一期挑战整理成分享卡（三种挑战类型共用一套 spec 构建器） */
  const openShareChallenge = (challenge) => {
    const isPerilous = challenge.type === 'perilous_trail'
    share.open({
      title: '分享挑战',
      subtitle: [challenge.version, challenge.name_zh].filter(Boolean).join(' · '),
      // 幽境危战：默认只加入 N6（绝境），其他难度按需勾选
      options: isPerilous ? [
        { key: 'desperate', label: '绝境（N6）', hint: '默认加入，整期展示图会取该难度的三只 BOSS', default: true },
        { key: 'fearless', label: '无畏', hint: '额外加入该难度的 BOSS 信息', default: false },
        { key: 'treacherous', label: '险恶', hint: '额外加入该难度的 BOSS 信息', default: false },
      ] : [],
      buildSpec: (values) => buildChallengeShareSpec({
        challenge,
        childData: childData[challenge.id],
        charMap,
        elemMap,
        enemyIndex,
        appearanceRows: appearanceMap[String(challenge.id)] || [],
        difficulties: isPerilous
          ? ['desperate', 'fearless', 'treacherous'].filter(key => values[key])
          : undefined,
      }),
    })
  }

  /** 浮动快捷切换视图（卡片视图滚下去之后用）：顺手把列表拉回顶部，否则停在旧位置 */
  const switchViewFromFloat = (view) => {
    setPerilousView(view)
    requestAnimationFrame(() => listScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' }))
  }

  // ── 渲染 ──
  return (
    <>
    <SplitDetail
      state={split}
      storageKey="perilous"
      className="gap-3 p-6"
      detailTitle={activePerilous ? `${activePerilous.version} ${activePerilous.name_zh || ''}`.trim() : '期次详情'}
      detailActions={activePerilous ? (
        <button
          type="button"
          onClick={() => openEdit(activePerilous)}
          className="text-xs text-primary-400 hover:text-primary-300 transition-colors px-2 py-1"
        >
          编辑
        </button>
      ) : null}
      detail={activePerilous ? (
        <PerilousPeriodBody
          challenge={activePerilous}
          childData={childData[activePerilous.id]}
          elemMap={elemMap}
          elemIcons={elemIcons}
          onLightbox={setLightbox}
        />
      ) : null}
      floatActions={activeType === 'perilous_trail' && perilousView === 'card' ? (
        <div className="flex flex-col gap-1">
          <button
            type="button"
            onClick={() => switchViewFromFloat('thumb')}
            data-cursor-exempt
            title="切到缩略图视图"
            aria-label="切到缩略图视图"
            className="p-2 rounded-lg border shadow-lg transition-all bg-surface-800/90 border-surface-600 text-surface-300 hover:text-white hover:bg-surface-700 hover:border-surface-500"
          >
            <LayoutGrid className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => switchViewFromFloat('index')}
            data-cursor-exempt
            title="切到索引表视图"
            aria-label="切到索引表视图"
            className="p-2 rounded-lg border shadow-lg transition-all bg-surface-800/90 border-surface-600 text-surface-300 hover:text-white hover:bg-surface-700 hover:border-surface-500"
          >
            <Table2 className="w-4 h-4" />
          </button>
        </div>
      ) : null}
      list={() => (
      <div className={`transition-opacity duration-100 ${restoring ? 'opacity-0' : 'opacity-100'}`}>
      {/* 头部 */}
      <div className="flex flex-wrap items-center justify-between gap-y-2 mb-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">挑战</h1>
          <p className="text-xs text-surface-500 mt-0.5">{filtered.length} 条记录</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setSortAsc(!sortAsc)}
            className={`flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-xs transition-colors
              ${sortAsc ? 'bg-primary-500/10 text-primary-400 border border-primary-500/20' : 'text-surface-400 hover:text-surface-200 hover:bg-surface-800'}`}
            title={sortAsc ? '版本从旧到新' : '版本从新到旧'}
          >
            <ArrowUpDown className={`w-3.5 h-3.5 ${sortAsc ? '' : 'rotate-180'}`} />
          </button>
          {selectMode && selected.size > 0 && (
            <button onClick={handleBulkDelete} className="flex items-center gap-1.5 px-3 py-2 bg-red-600 hover:bg-red-500 rounded-lg text-xs font-medium text-white transition-colors">
              <Trash2 className="w-3.5 h-3.5" />删除 ({selected.size})
            </button>
          )}
          <button
            onClick={() => { setSelectMode(!selectMode); setSelected(new Set()) }}
            className={`flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-xs transition-colors
              ${selectMode ? 'bg-primary-500/10 text-primary-400 border border-primary-500/20' : 'text-surface-400 hover:text-surface-200 hover:bg-surface-800'}`}
          >
            <CheckSquare className="w-3.5 h-3.5" />
          </button>
          {activeType === 'perilous_trail' && (
            <div className="flex items-center rounded-lg bg-surface-800 border border-surface-700 p-0.5">
              <PerilousViewButton active={perilousView === 'card'} onClick={() => setPerilousView('card')}
                icon={<LayoutList className="w-3.5 h-3.5" />} label="卡片视图" />
              <PerilousViewButton active={perilousView === 'thumb'} onClick={() => setPerilousView('thumb')}
                icon={<LayoutGrid className="w-3.5 h-3.5" />} label="缩略图视图" />
              <PerilousViewButton active={perilousView === 'index'} onClick={() => setPerilousView('index')}
                icon={<Table2 className="w-3.5 h-3.5" />} label="索引表视图" />
            </div>
          )}
          <SearchBar value={search} onChange={setSearch} placeholder="搜索版本/名称/BOSS/详情..." />
          <button onClick={openAdd} className="flex items-center gap-1.5 px-3 py-2 bg-primary-600 hover:bg-primary-500 rounded-lg text-xs font-medium text-white transition-colors">
            <Plus className="w-3.5 h-3.5" />添加
          </button>
        </div>
      </div>

      {/* Tab 栏 */}
      <div className="flex items-center gap-1 mb-4 p-1 rounded-lg bg-surface-800 border border-surface-700">
        {Object.entries(CHALLENGE_TYPES).map(([key, label]) => (
          <button
            key={key}
            data-cursor-default={key === 'perilous_trail' ? '' : undefined}
            onClick={() => { setActiveType(key); setSelectMode(false); setSelected(new Set()) }}
            className={`px-4 py-2 rounded-md text-sm font-medium transition-colors
              ${activeType === key ? '!bg-[rgb(var(--color-1))] !text-[rgb(var(--btn-text-1))] shadow-sm' : 'text-surface-400 hover:text-surface-200'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* 缩略图视图：一屏纵览所有 BOSS，点开快速预览 */}
      {activeType === 'perilous_trail' && perilousView === 'thumb' && (
        <PerilousThumbView
          key={'thumb' + activeType}
          challenges={filtered}
          childData={childData}
          activeId={split.activeId}
          onOpenDetail={openPerilousDetail}
        />
      )}

      {/* 索引表视图：按版本速查，避免在超长卡片列表里翻找 */}
      {activeType === 'perilous_trail' && perilousView === 'index' && (
        <PerilousIndexView
          key={'index' + activeType}
          challenges={filtered}
          childData={childData}
          activeId={split.activeId}
          onOpenDetail={openPerilousDetail}
          onPreview={setQuickPreview}
          onOpenCard={(id) => {
            setPerilousView('card')
            setPendingScrollId(id)
          }}
        />
      )}

      {/* 卡片列表 */}
      <div key={activeType} className={`space-y-4 animate-fade-in ${activeType === 'perilous_trail' && perilousView !== 'card' ? 'hidden' : ''}`}>
        {filtered.map(challenge => {
          const isActive = isChallengeActive(challenge)
          return (
          <ChallengeCard
            key={challenge.id + '|s' + search + sortAsc}
            challenge={challenge}
            childData={childData[challenge.id]}
            charMap={charMap}
            elemMap={elemMap}
            elemIcons={elemIcons}
            enemyIndex={enemyIndex}
            appearanceRows={appearanceMap[String(challenge.id)] || []}
            selectMode={selectMode}
            selected={selected.has(challenge.id)}
            onToggleSelect={() => toggleSelect(challenge.id)}
            onEdit={() => openEdit(challenge)}
            onDelete={() => handleDelete(challenge)}
            onShare={() => openShareChallenge(challenge)}
            onLightbox={setLightbox}
            isActive={isActive}
          />
        )})}
        {filtered.length === 0 && (
          <div className="text-center py-12 text-surface-500 text-sm">暂无{CHALLENGE_TYPES[activeType]}记录，点击"添加"创建</div>
        )}
      </div>

      {/* 快速预览：不离开当前视图翻看某一期 */}
      {quickPreview && (() => {
        const idx = filtered.findIndex(c => c.id === quickPreview.id)
        if (idx < 0) return null
        return (
          <PerilousQuickPreview
            challenge={filtered[idx]}
            childData={childData[filtered[idx].id]}
            elemMap={elemMap}
            elemIcons={elemIcons}
            onLightbox={setLightbox}
            onEdit={() => { setQuickPreview(null); openEdit(filtered[idx]) }}
            onClose={() => setQuickPreview(null)}
            onPrev={idx > 0 ? () => setQuickPreview({ id: filtered[idx - 1].id }) : null}
            onNext={idx < filtered.length - 1 ? () => setQuickPreview({ id: filtered[idx + 1].id }) : null}
            onOpenCard={() => {
              setQuickPreview(null)
              setPerilousView('card')
              setPendingScrollId(filtered[idx].id)
            }}
          />
        )
      })()}

      </div>
      )}
    />

      {/* 编辑弹窗 */}
      <EditModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        onSave={handleSave}
        saving={saving}
        title={editing ? `编辑挑战 - ${editing.version}` : `添加${CHALLENGE_TYPES[form.type || activeType]}`}
        wide
        wider
        closeOnBackdrop={false}
      >
        <ChallengeEditForm
          form={form}
          setForm={setForm}
          formChildren={formChildren}
          updateFormChild={updateFormChild}
          updateTheaterChild={updateTheaterChild}
          updateTheaterEnemyConfig={updateTheaterEnemyConfig}
          updatePerilousChild={updatePerilousChild}
          charMap={charMap}
          elemMap={elemMap}
          elemIcons={elemIcons}
          readImage={readImage}
          type={form.type || activeType}
          enemyIndex={enemyIndex}
          appearanceRows={appearanceMap[String(editing?.id)] || EMPTY_APPEARANCE_ROWS}
        />
      </EditModal>

      {lightbox && (
        <Lightbox filename={lightbox.filename} label={lightbox.label} onClose={() => setLightbox(null)} />
      )}
    </>
  )
}

// ══════════════════════════════════════════════════════════════════════════════
// ── 挑战卡片 ──
// ══════════════════════════════════════════════════════════════════════════════

function ChallengeCard({ challenge, childData, charMap, elemMap, elemIcons, enemyIndex, appearanceRows, selectMode, selected, onToggleSelect, onEdit, onDelete, onShare, onLightbox, isActive }) {
  return (
    <div
      data-challenge-id={challenge.id}
      className={`rounded-xl overflow-hidden group scroll-mt-4
        ${isActive
          ? 'border-2 animate-rainbow-border'
          : 'border border-surface-800'
        } bg-surface-900/50`}
      onDoubleClick={() => { if (!selectMode) onEdit() }}
    >
      {/* 版本头部 */}
      <div className="flex items-center gap-4 px-4 py-3 border-b border-surface-800">
        {selectMode && (
          <button onClick={onToggleSelect} className="p-0.5 text-surface-500 hover:text-white">
            {selected ? <CheckSquare className="w-4 h-4 text-primary-400" /> : <Square className="w-4 h-4" />}
          </button>
        )}
        <span className="text-primary-300 font-mono text-sm font-medium">{challenge.version}</span>
        {challenge.name_zh && <span className="text-sm font-medium text-white">{challenge.name_zh}</span>}
        <span className="text-xs text-surface-400">{challenge.start_date || '?'} 至 {challenge.end_date || '?'}</span>
        <div className="flex-1" />
        <ShareIconButton onClick={onShare} title="把这期挑战整理成分享图" />
        <button onClick={onEdit} className="px-2.5 py-1 rounded text-xs text-surface-400 hover:text-white hover:bg-surface-700 transition-colors">
          编辑
        </button>
        <button onClick={onDelete} className="p-1 rounded text-surface-500 hover:text-red-400 hover:bg-red-500/10 transition-colors">
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* 内容 */}
      <div className="px-4 py-3">
        {challenge.type === 'spiral_abyss' && (
          <SpiralAbyssContent
            childData={childData}
            challenge={challenge}
            enemyIndex={enemyIndex}
            appearanceRows={appearanceRows}
          />
        )}
        {challenge.type === 'imaginarium_theater' && (
          <ImaginariumTheaterContent
            childData={childData}
            charMap={charMap}
            elemMap={elemMap}
            elemIcons={elemIcons}
            onLightbox={onLightbox}
            enemyIndex={enemyIndex}
            appearanceRows={appearanceRows}
          />
        )}
        {challenge.type === 'perilous_trail' && (
          <PerilousTrailContent childData={childData} elemMap={elemMap} elemIcons={elemIcons} onLightbox={onLightbox} />
        )}
      </div>
    </div>
  )
}

// ── 挑战里的敌人引用：图标/显示名/等级/血量，点击进入敌情详情 ──
function EnemyRefChip({ item }) {
  const { readImage } = useDb()
  const navigate = useNavigate()
  const [img, setImg] = useState(null)
  const file = enemyImageFile(item.enemy)

  useEffect(() => {
    let cancelled = false
    setImg(null)
    if (!file) return undefined
    readImage(file)
      .then(data => { if (!cancelled) setImg(data) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [file, readImage])

  if (item.note !== undefined) {
    return <div className="basis-full text-[10px] leading-4 text-surface-500">{item.note}</div>
  }

  const label = item.name || item.enemy?.name_zh || ''
  const canOpen = !!item.enemy_id
  const level = item.level ? `Lv.${item.level}` : ''
  const hp = item.hp ? formatEnemyHp(item.hp) : ''

  return (
    <button
      type="button"
      disabled={!canOpen}
      data-enemy-ref={item.enemy_id || undefined}
      data-enemy-name={label || undefined}
      onClick={() => canOpen && navigate(`/enemies?detail=${encodeURIComponent(item.enemy_id)}`)}
      title={[label, level, hp, canOpen ? '打开敌情档案' : '未关联敌情档案'].filter(Boolean).join(' · ')}
      className={`group flex w-[86px] flex-shrink-0 flex-col items-center rounded-lg border p-1.5 text-center transition-colors
        ${canOpen
          ? 'border-surface-700/80 bg-surface-800/70 hover:border-primary-500/60 hover:bg-surface-700'
          : 'border-surface-800 bg-surface-900/40'}`}
    >
      <span className={`flex h-12 w-12 items-center justify-center overflow-hidden rounded-md border border-surface-700/70 bg-surface-800 ${canOpen ? 'group-hover:border-primary-500/40' : ''}`}>
        {img
          ? <img src={img} alt="" className="h-full w-full object-cover" />
          : <Swords className={`h-5 w-5 ${canOpen ? 'text-surface-500' : 'text-surface-700'}`} />}
      </span>
      <span className="mt-1 line-clamp-2 min-h-[24px] w-full text-[10px] leading-3 text-surface-300">{label || '未命名敌人'}</span>
      {level && <span className="mt-0.5 text-[9px] leading-3 text-surface-500">{level}</span>}
      {hp && <span className="text-[9px] leading-3 font-mono text-surface-400">{hp}</span>}
    </button>
  )
}

// ── 深境螺旋内容 ──
function SpiralAbyssContent({ childData, challenge, enemyIndex, appearanceRows }) {
  const floors = childData || []
  const chambers = [1, 2, 3].map(ci => {
    const upper = floors.find(f => f.chamber_number === ci && f.half === 1)
    const lower = floors.find(f => f.chamber_number === ci && f.half === 2)
    return { chamber: ci, upper, lower }
  })
  // 玉璃还没收录的期数不展示 nanoka 测试服默认血量，只显示等级
  const hasStoredHp = floors.some(f => /"hp"\s*:|\bHP\s*[:：]/i.test(f.enemies_data || ''))
  const showHpHint = (appearanceRows?.length || 0) === 0 && !hasStoredHp

  return (
    <div className="space-y-3">
      {/* Buff 信息 */}
      {(challenge?.moon_blessing || challenge?.upper_buff || challenge?.lower_buff) && (
        <div className="space-y-2">
          {challenge?.moon_blessing && (
            <div className="rounded bg-surface-800/50 border border-surface-700 p-2">
              <div className="text-[10px] text-surface-500 mb-0.5">渊月祝福</div>
              <div className="text-xs text-surface-300">{challenge.moon_blessing}</div>
            </div>
          )}
          {(challenge?.upper_buff || challenge?.lower_buff) && (
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded bg-surface-800/50 border border-surface-700 p-2">
                <div className="text-[10px] text-surface-500 mb-0.5">上半 Buff</div>
                <div className="text-xs text-surface-300">{challenge.upper_buff || '-'}</div>
              </div>
              <div className="rounded bg-surface-800/50 border border-surface-700 p-2">
                <div className="text-[10px] text-surface-500 mb-0.5">下半 Buff</div>
                <div className="text-xs text-surface-300">{challenge.lower_buff || '-'}</div>
              </div>
            </div>
          )}
        </div>
      )}
      {showHpHint && (
        <div className="rounded border border-dashed border-surface-700 bg-surface-800/30 px-2 py-1.5 text-[10px] text-surface-500">
          本期暂无玉璃血量数据，敌人仅显示等级。
        </div>
      )}
      <div className="grid grid-cols-3 gap-3">
        {chambers.map(ch => (
        <div key={ch.chamber} className="rounded-lg bg-surface-800/50 border border-surface-700 p-3">
          <div className="text-xs font-medium text-surface-300 mb-2">第{ch.chamber}间</div>
          <div className="space-y-2">
            <HalfDisplay label="上半" data={ch.upper} chamberNumber={ch.chamber} half={1} enemyIndex={enemyIndex} appearanceRows={appearanceRows} />
            <HalfDisplay label="下半" data={ch.lower} chamberNumber={ch.chamber} half={2} enemyIndex={enemyIndex} appearanceRows={appearanceRows} />
          </div>
        </div>
      ))}
      </div>
    </div>
  )
}

function HalfDisplay({ label, data, chamberNumber, half, enemyIndex, appearanceRows }) {
  const enemies = prepareEnemyRefs(
    parseEnemiesData(data?.enemies_data),
    { mode: 'spiral_abyss', chamber: chamberNumber, half },
    enemyIndex,
    appearanceRows
  )
  return (
    <div>
      <span className="text-[10px] text-surface-500">{label}</span>
      <div className="flex flex-wrap gap-1 mt-0.5">
        {enemies.length > 0 ? enemies.map((item, i) => (
          <EnemyRefChip key={`${item.enemy_id || item.name || 'note'}-${i}`} item={item} />
        )) : (
          <span className="text-xs text-surface-600">-</span>
        )}
      </div>
    </div>
  )
}

// ── 幻想真境剧诗内容 ──
function ImaginariumTheaterContent({ childData, charMap, elemMap, elemIcons, onLightbox, enemyIndex, appearanceRows }) {
  if (!childData) return <span className="text-xs text-surface-600">暂无详细数据</span>

  const recElements = parseJsonArray(childData.recommended_elements)
  const openingChars = parseJsonArray(childData.opening_characters)
  const specialGuests = parseJsonArray(childData.special_guests)
  const rawEnemyConfig = parseEnemyConfig(childData.enemy_config)
  const enemyConfig = Object.fromEntries(THEATER_NODES.map(node => [node.key, prepareEnemyRefs(
    rawEnemyConfig[node.key] || [],
    { mode: 'imaginarium_theater', key: node.key },
    enemyIndex,
    appearanceRows
  )]))

  return (
    <div className="space-y-3">
      {/* 推荐元素 */}
      <div className="flex items-center gap-2">
        <span className="text-xs text-surface-500 flex-shrink-0">推荐元素:</span>
        <div className="flex gap-1">
          {recElements.length > 0 ? recElements.map((eid, i) => {
            const elem = elemMap[eid]
            return (
              <ElementIcon key={i} elem={elem} elemIcons={elemIcons} size="sm" />
            )
          }) : <span className="text-xs text-surface-600">-</span>}
        </div>
      </div>

      {/* 开幕角色 */}
      <div className="flex items-start gap-2">
        <span className="text-xs text-surface-500 flex-shrink-0 mt-1">开幕角色:</span>
        <div className="flex flex-wrap gap-2">
          {openingChars.length > 0 ? openingChars.map((cid, i) => {
            const char = charMap[cid]
            return char ? <CharThumb key={i} char={char} size="xs" /> : null
          }) : <span className="text-xs text-surface-600">-</span>}
        </div>
      </div>

      {/* 特邀角色 */}
      <div className="flex items-start gap-2">
        <span className="text-xs text-surface-500 flex-shrink-0 mt-1">特邀角色:</span>
        <div className="flex flex-wrap gap-2">
          {specialGuests.length > 0 ? specialGuests.map((cid, i) => {
            const char = charMap[cid]
            return char ? <CharThumb key={i} char={char} size="xs" /> : null
          }) : <span className="text-xs text-surface-600">-</span>}
        </div>
      </div>

      {/* 敌人配置：六个回合按可用宽度排，避免中等窗口下六列把敌人卡挤成单列 */}
      <div className="grid grid-cols-2 gap-2 min-[960px]:grid-cols-3 xl:grid-cols-4 min-[1660px]:grid-cols-6">
        {THEATER_NODES.map(node => (
          <div
            key={node.key}
            className={`rounded bg-surface-800/50 border border-surface-700 p-2
              ${node.key === 'card1' || node.key === 'card2' ? 'xl:max-[1659px]:col-span-2' : ''}`}
          >
            <div className="mb-1 flex items-center gap-1">
              <span className="text-[10px] text-surface-500">{node.label}</span>
              {rawEnemyConfig[`${node.key}_hold`] && (
                <span className="rounded border border-amber-500/30 bg-amber-500/10 px-1 text-[9px] text-amber-300">坚持战斗</span>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(enemyConfig[node.key] || []).length > 0 ? enemyConfig[node.key].map((item, i) => (
                <EnemyRefChip key={`${node.key}-${item.enemy_id || item.name || 'note'}-${i}`} item={item} />
              )) : (
                <span className="text-[10px] text-surface-600">-</span>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

// ══════════════════════════════════════════════════════════════════════════════
// ── 幽境危战：三视图（卡片 / 缩略图 / 索引）+ 快速预览 ──
//
// 纯纵向排列的卡片列表在幽境危战上特别长（每期三类难度 × 若干 BOSS，堆到几十屏），
// 想找"某一期某个 BOSS"只能一路滚。三个视图各解决一件事：
//   · 缩略图：一屏纵览全部 BOSS，先看形象再决定要不要细看
//   · 索引表：按版本速查，一行一期，带 BOSS 名称与各难度数量
//   · 快速预览：不离开当前视图就能翻看整期内容，并支持左右键翻上下期
// ══════════════════════════════════════════════════════════════════════════════

const PERILOUS_DIFFICULTIES = ['treacherous', 'fearless', 'desperate']
const PERILOUS_DIFFICULTY_LABELS = { treacherous: '险恶', fearless: '无畏', desperate: '绝境' }
const PERILOUS_DIFFICULTY_CHIP = {
  treacherous: 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10',
  fearless: 'text-sky-300 border-sky-500/40 bg-sky-500/10',
  desperate: 'text-fuchsia-300 border-fuchsia-500/40 bg-fuchsia-500/10',
}

/** 各难度下的 BOSS 数量：{ treacherous: n, ... } */
function perilousCounts(bosses) {
  const counts = { treacherous: 0, fearless: 0, desperate: 0 }
  for (const b of (bosses || [])) {
    if (counts[b.difficulty] != null) counts[b.difficulty]++
  }
  return counts
}

/** BOSS 名称串（索引表用）：太长时由调用方截断 */
function perilousBossNames(bosses) {
  return (bosses || []).map(b => b.boss_name).filter(Boolean).join('、')
}

function PerilousViewButton({ active, onClick, icon, label }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={`p-1.5 rounded-md transition-colors ${active ? 'bg-surface-700 text-white' : 'text-surface-400 hover:text-surface-200'}`}
    >
      {icon}
    </button>
  )
}

/**
 * 缩略图视图：一屏看尽"绝境"三只 BOSS。
 *
 * 三个刻意的取舍：
 *   · 只取绝境难度 —— 险恶/无畏的怪是绝境的削弱版，形象完全一样，铺出来只是三倍噪音
 *   · 名称放在图片下方而不是压在图上 —— 压在图上时深色图配深色字几乎看不清，
 *     长名字还会盖住怪物的脸
 *   · 一期一张卡、卡片按容器宽度自动排 —— 一行两个甚至四个，不再"一个版本占一行"
 * 点卡片打开右侧详情栏（不是浮层），可以一边看列表一边翻某一期的完整信息。
 */
function PerilousThumbView({ challenges, childData, activeId, onOpenDetail }) {
  if (challenges.length === 0) {
    return <div className="text-center py-12 text-surface-500 text-sm">暂无幽境危战记录</div>
  }
  return (
    <div className="grid gap-3 animate-fade-in" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(268px, 1fr))' }}>
      {challenges.map(c => {
        const desperate = asChildList(childData[c.id]).filter(b => b.difficulty === 'desperate')
        const isActive = isChallengeActive(c)
        const selected = activeId != null && activeId === c.id
        return (
          <button
            key={c.id}
            type="button"
            data-perilous-thumb={c.id}
            onClick={() => onOpenDetail(c.id)}
            title={`${c.version} ${c.name_zh || ''} —— 点击查看详情`.trim()}
            data-ui-glass-read=""
            className={`text-left rounded-xl border p-3 transition-colors
              ${selected ? 'border-primary-500/70 bg-primary-500/5' : isActive ? 'border-2 animate-rainbow-border bg-surface-900/50' : 'border-surface-800 bg-surface-900/50 hover:border-surface-600'}`}
          >
            <div className="flex items-center gap-2 mb-2 min-w-0">
              <span className="text-primary-300 font-mono text-sm flex-shrink-0">{c.version}</span>
              {c.name_zh && <span className="text-xs text-white truncate"><ColoredText text={c.name_zh} /></span>}
              <div className="flex-1" />
              <span className="text-[10px] text-surface-500 flex-shrink-0">{c.start_date || '?'}</span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {desperate.length > 0 ? desperate.map(b => (
                <PerilousThumbTile key={b.id} boss={b} />
              )) : (
                <div className="col-span-3 text-[11px] text-surface-600 py-6 text-center">暂无绝境 BOSS 数据</div>
              )}
            </div>
          </button>
        )
      })}
    </div>
  )
}

/** 单个 BOSS：图上名下的竖排格子 */
function PerilousThumbTile({ boss }) {
  const { ref, src } = useLazyImage(boss.boss_image, 160)
  const spec = parseResistances(boss.resistances)
  return (
    <div className="min-w-0">
      <div ref={ref} className="aspect-square rounded-lg overflow-hidden border border-surface-700 bg-[#030616]">
        {src && <img src={src} alt="" className="w-full h-full object-cover" />}
      </div>
      {/* 名称在图下方独立一行：不压图、也不受图片明暗影响 */}
      <div className="mt-1 text-[10px] leading-tight text-surface-300 line-clamp-2" title={stripFormatting(boss.boss_name || '')}>
        <ColoredText text={boss.boss_name || '未命名'} />
      </div>
      {(boss.boss_level || hasResistances(spec)) && (
        <div className="text-[9px] text-surface-500 truncate flex items-center gap-1">
          {boss.boss_level && <span>Lv.{boss.boss_level}</span>}
          {hasResistances(spec) && <span className="truncate">抗性 {summarizeResistances(spec)}</span>}
        </div>
      )}
    </div>
  )
}

/** 索引表视图：一行一期，先速查再决定要不要展开看细节 */
function PerilousIndexView({ challenges, childData, activeId, onOpenDetail, onPreview, onOpenCard }) {
  if (challenges.length === 0) {
    return <div className="text-center py-12 text-surface-500 text-sm">暂无幽境危战记录</div>
  }
  return (
    <div className="animate-fade-in">
      <div className="mb-2 flex items-center gap-2 text-[11px] text-surface-500">
        <Table2 className="w-3.5 h-3.5" />
        共 {challenges.length} 期 · 点任意一行在右侧展开详情，「预览」不离开本页快速翻看，「定位」跳到卡片视图对应位置
      </div>
      <div className="rounded-xl border border-surface-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              {/* 表头吸顶：索引表往往比一屏长，滚到下面还得知道三列数字是什么 */}
              <tr className="text-surface-400">
                <th className="sticky top-0 z-10 bg-surface-850 px-3 py-2 text-left font-medium whitespace-nowrap">版本</th>
                <th className="sticky top-0 z-10 bg-surface-850 px-3 py-2 text-left font-medium whitespace-nowrap">名称</th>
                <th className="sticky top-0 z-10 bg-surface-850 px-3 py-2 text-left font-medium whitespace-nowrap">起止日期</th>
                {PERILOUS_DIFFICULTIES.map(d => (
                  <th key={d} className="sticky top-0 z-10 bg-surface-850 px-3 py-2 text-center font-medium whitespace-nowrap">
                    {PERILOUS_DIFFICULTY_LABELS[d]}
                  </th>
                ))}
                <th className="sticky top-0 z-10 bg-surface-850 px-3 py-2 text-left font-medium">BOSS</th>
                <th className="sticky top-0 z-10 bg-surface-850 px-3 py-2 text-right font-medium whitespace-nowrap">操作</th>
              </tr>
            </thead>
            <tbody>
              {challenges.map(c => {
                const bosses = asChildList(childData[c.id])
                const counts = perilousCounts(bosses)
                const isActive = isChallengeActive(c)
                const names = perilousBossNames(bosses)
                return (
                  <tr
                    key={c.id}
                    data-item-id={c.id}
                    onClick={() => onOpenDetail(c.id)}
                    className={`cursor-pointer border-t border-surface-800 transition-colors hover:bg-surface-800/50
                      ${activeId === c.id ? 'bg-primary-500/10' : isActive ? 'bg-primary-500/5' : ''}`}
                  >
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span className="text-primary-300 font-mono">{c.version}</span>
                      {isActive && <span className="ml-2 text-[10px] text-emerald-300">进行中</span>}
                    </td>
                    <td className="px-3 py-2 text-white max-w-[12rem]"><ColoredText text={c.name_zh || '-'} className="line-clamp-1" /></td>
                    <td className="px-3 py-2 text-surface-400 whitespace-nowrap">{c.start_date || '?'} ~ {c.end_date || '?'}</td>
                    {PERILOUS_DIFFICULTIES.map(d => (
                      <td key={d} className="px-3 py-2 text-center text-surface-300"
                        title={`${PERILOUS_DIFFICULTY_LABELS[d]}：${counts[d] || 0} 个 BOSS`}>
                        {counts[d] || <span className="text-surface-600">-</span>}
                      </td>
                    ))}
                    <td className="px-3 py-2 text-surface-400 max-w-[22rem]" title={names}>
                      {names
                        // 原始字段里带 [color]/[b]/[note] 标记，必须过 ColoredText 再显示；
                        // 这里用 line-clamp-1 而不是 truncate —— ColoredText 自带
                        // whitespace-pre-wrap，会盖掉 truncate 的 nowrap 让省略号失效
                        ? <ColoredText text={names} className="line-clamp-1" />
                        : <span className="text-surface-600">暂无</span>}
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={e => { e.stopPropagation(); onPreview({ id: c.id }) }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-primary-300 hover:bg-primary-500/10 transition-colors"
                        title="不离开本页，用浮层快速翻看整期"
                      >
                        <Eye className="w-3 h-3" />预览
                      </button>
                      <button
                        type="button"
                        onClick={e => { e.stopPropagation(); onOpenCard(c.id) }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-surface-300 hover:bg-surface-700 transition-colors"
                      >
                        <Swords className="w-3 h-3" />定位
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

/**
 * 期次正文：右侧详情栏与快速预览浮层共用同一段内容，
 * 免得"面板里少一块、浮层里多一块"这种两边慢慢跑偏的问题。
 */
function PerilousPeriodBody({ challenge, childData, elemMap, elemIcons, onLightbox }) {
  const bosses = asChildList(childData)
  return (
    <div className="px-5 py-4 space-y-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-primary-300 font-mono text-sm">{challenge.version}</span>
        {challenge.name_zh && <span className="text-base font-semibold text-white"><ColoredText text={challenge.name_zh} /></span>}
        <span className="text-xs text-surface-400 flex items-center gap-1">
          <CalendarDays className="w-3 h-3" />{challenge.start_date || '?'} 至 {challenge.end_date || '?'}
        </span>
        {isChallengeActive(challenge) && <span className="text-[10px] text-emerald-300">进行中</span>}
      </div>

      {PERILOUS_DIFFICULTIES.map(diff => {
        const diffBosses = bosses.filter(b => b.difficulty === diff)
        if (diffBosses.length === 0) return null
        return (
          <div key={diff}>
            <div className="flex items-center gap-2 mb-2">
              <span className={`px-1.5 py-0.5 rounded border text-[11px] ${PERILOUS_DIFFICULTY_CHIP[diff]}`}>
                {PERILOUS_DIFFICULTY_LABELS[diff]}
              </span>
              <span className="text-[11px] text-surface-500">{diffBosses.length} 个 BOSS</span>
            </div>
            <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))' }}>
              {diffBosses.map(boss => (
                <PerilousBossCard key={boss.id} boss={boss} elemMap={elemMap} elemIcons={elemIcons}
                  onLightbox={onLightbox} expanded />
              ))}
            </div>
          </div>
        )
      })}
      {bosses.length === 0 && (
        <div className="py-10 text-center text-sm text-surface-500">这一期还没有录入 BOSS 数据</div>
      )}
    </div>
  )
}

/**
 * 快速预览：整期内容的浮层，左右方向键翻上一期/下一期。
 * 焦点被 useOverlay 圈在浮层内，所以方向键直接挂在容器 onKeyDown 上即可，
 * 不用再注册全局监听（也就不会和页面其它快捷键打架）。
 */
function PerilousQuickPreview({ challenge, childData, elemMap, elemIcons, onLightbox, onEdit, onClose, onPrev, onNext, onOpenCard }) {
  const bosses = asChildList(childData)
  const ov = useOverlay({ open: true, onClose, label: `快速预览 ${challenge.version}` })

  function handleKeyDown(e) {
    if (e.key === 'ArrowLeft' && onPrev) { e.preventDefault(); onPrev() }
    else if (e.key === 'ArrowRight' && onNext) { e.preventDefault(); onNext() }
  }

  return (
    // role/data-overlay 除 overlayProps 外再显式写一遍：静态审计只认字面属性
    <div ref={ov.overlayRef} {...ov.overlayProps} role="dialog" aria-modal="true" data-overlay=""
      onKeyDown={handleKeyDown}
      className="fixed inset-0 z-[120] flex items-center justify-center p-6">
      {/* 纯装饰背景：不接收指针事件，交互由下面那层 button 负责 */}
      <div aria-hidden="true" className="fixed inset-0 bg-black/60 backdrop-blur-sm pointer-events-none" />
      <button type="button" aria-label="关闭快速预览" data-cursor-exempt onClick={onClose}
        className="absolute inset-0 hover:bg-black/10 transition-colors" />
      <div className="relative z-10 w-full max-w-5xl max-h-[85vh] flex flex-col rounded-xl border border-surface-700 bg-surface-900 shadow-2xl overflow-hidden">
        {/* 头部 */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3 border-b border-surface-700 bg-surface-900/95">
          <span className="text-primary-300 font-mono text-sm">{challenge.version}</span>
          {challenge.name_zh && <span className="text-base font-semibold text-white truncate"><ColoredText text={challenge.name_zh} /></span>}
          <span className="text-xs text-surface-400">{challenge.start_date || '?'} 至 {challenge.end_date || '?'}</span>
          {isChallengeActive(challenge) && <span className="text-[10px] text-emerald-300">进行中</span>}
          <div className="flex-1" />
          <button type="button" onClick={onPrev} disabled={!onPrev} aria-label="上一期"
            title="上一期（←）"
            className={`p-1.5 rounded-lg transition-colors ${onPrev ? 'text-surface-300 hover:text-white hover:bg-surface-700' : 'text-surface-600 cursor-not-allowed'}`}>
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button type="button" onClick={onNext} disabled={!onNext} aria-label="下一期"
            title="下一期（→）"
            className={`p-1.5 rounded-lg transition-colors ${onNext ? 'text-surface-300 hover:text-white hover:bg-surface-700' : 'text-surface-600 cursor-not-allowed'}`}>
            <ChevronRight className="w-4 h-4" />
          </button>
          <button type="button" onClick={onOpenCard}
            className="px-2.5 py-1 rounded-lg text-xs text-surface-300 hover:text-white hover:bg-surface-700 transition-colors">
            在卡片中查看
          </button>
          <button type="button" onClick={onEdit}
            className="px-2.5 py-1 rounded-lg text-xs text-primary-400 hover:text-primary-300 hover:bg-primary-500/10 transition-colors">
            编辑
          </button>
          <button type="button" onClick={onClose} aria-label="关闭"
            className="p-1.5 rounded-lg text-surface-400 hover:text-white hover:bg-surface-700 transition-colors">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 正文：与右侧详情栏共用同一段（见 PerilousPeriodBody） */}
        <div className="flex-1 min-h-0 overflow-y-auto">
          <PerilousPeriodBody
            challenge={challenge}
            childData={bosses}
            elemMap={elemMap}
            elemIcons={elemIcons}
            onLightbox={onLightbox}
          />
        </div>
      </div>
    </div>
  )
}

/**
 * 读取挑战的子数据并保证是数组。
 *
 * 挑战页三种类型的子数据形状不同：螺旋/危战是「一个挑战 → 多行」，剧诗是
 * 「一个挑战 → 一行对象」。切 Tab 的瞬间 activeType 已经变了、challenges 还没换，
 * 旧类型的对象就会被当成列表用（bosses.filter is not a function）。
 * 类型校验在 filtered 里已经挡住了这条路径，这里再兜一层：形状不对就当作空列表，
 * 让界面少一块，而不是整页白屏。
 */
function asChildList(value) {
  return Array.isArray(value) ? value : []
}

// ── 幽境危战内容 ──
function PerilousTrailContent({ childData, elemMap, elemIcons, onLightbox }) {
  const bosses = asChildList(childData)
  const DIFFICULTY_LABELS = PERILOUS_DIFFICULTY_LABELS
  const difficulties = PERILOUS_DIFFICULTIES
  const [collapsed, setCollapsed] = useState({ treacherous: true, fearless: true, desperate: false })

  function toggle(diff) {
    setCollapsed(prev => ({ ...prev, [diff]: !prev[diff] }))
  }

  return (
    <div className="space-y-3">
      {difficulties.map(diff => {
        const diffBosses = bosses.filter(b => b.difficulty === diff)
        if (diffBosses.length === 0) return null
        const isCollapsed = collapsed[diff]
        return (
          <div key={diff}>
            {isCollapsed ? (
              <button
                onClick={() => toggle(diff)}
                className="flex items-center gap-2 text-xs font-medium text-surface-300 hover:text-white transition-colors w-full text-left group py-2.5"
              >
                <span className="transition-transform">▶</span>
                <span className="flex-shrink-0">{DIFFICULTY_LABELS[diff]}</span>
                <div className="flex flex-wrap gap-3 flex-1 min-w-0">
                  {diffBosses.map(boss => (
                    <PerilousBossCompact key={boss.id} boss={boss} />
                  ))}
                </div>
              </button>
            ) : (
              <>
                <button
                  onClick={() => toggle(diff)}
                  className="flex items-center gap-2 text-xs font-medium text-surface-300 mb-2 hover:text-white transition-colors w-full text-left"
                >
                  <span className="rotate-90 transition-transform">▶</span>
                  {DIFFICULTY_LABELS[diff]}
                </button>
                <div className="grid grid-cols-3 gap-3">
                  {diffBosses.map(boss => (
                    <PerilousBossCard key={boss.id} boss={boss} elemMap={elemMap} elemIcons={elemIcons} onLightbox={onLightbox} expanded={diff === 'desperate'} />
                  ))}
                </div>
              </>
            )}
          </div>
        )
      })}
      {bosses.length === 0 && <span className="text-xs text-surface-600">暂无详细数据</span>}
    </div>
  )
}

// 折叠态：紧凑一行（小头像、名称、等级、血量）
// 空间不足时自动换行：名称独占一行（或与头像同行），等级血量信息排到下一行
function PerilousBossCompact({ boss }) {
  // 怪物图片保持原图（不缩略）：来源可能是大尺寸场景图
  const { ref, src } = useLazyImage(boss.boss_image)

  return (
    <div data-ui-glass-read="" className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5 rounded bg-surface-800/50 border border-surface-700 flex-1 min-w-[8rem]">
      <div ref={ref} className="w-6 h-6 rounded overflow-hidden flex-shrink-0 bg-surface-700">
        {src ? (
          <img src={src} alt="" className="w-full h-full object-cover" />
        ) : null}
      </div>
      <span className="text-xs text-white truncate flex-1 min-w-[4.5rem]"><ColoredText text={boss.boss_name || '未命名'} /></span>
      <span className="flex items-center gap-2 text-[10px] text-surface-500 flex-shrink-0">
        {boss.boss_level && <span>Lv.{boss.boss_level}</span>}
        {boss.boss_hp && <span className="truncate max-w-[7rem]">HP:{boss.boss_hp}</span>}
        {/* 折叠态空间紧张，用纯文本摘要（元素图标由 title 兜底） */}
        {hasResistances(parseResistances(boss.resistances)) && (
          <span className="truncate max-w-[9rem]" title={`抗性：${summarizeResistances(parseResistances(boss.resistances))}`}>
            抗性 {summarizeResistances(parseResistances(boss.resistances))}
          </span>
        )}
      </span>
    </div>
  )
}

function PerilousBossCard({ boss, elemMap, elemIcons, onLightbox, expanded }) {
  // 怪物图片保持原图（不缩略）：卡片宽度可达数百 px，缩略会明显变糊
  const { ref, src } = useLazyImage(boss.boss_image)

  const advParts = parseAdvDisadv(boss.advantages, elemMap)
  const disadvParts = parseAdvDisadv(boss.disadvantages, elemMap)
  const imgClass = expanded ? 'w-full aspect-square' : 'w-full h-28'

  return (
    <div data-ui-glass-read="" className="rounded-lg bg-surface-800/50 border border-surface-700 overflow-hidden">
      {/* 图片 — 顶部独占 */}
      <div ref={ref} className={imgClass}>
      {src ? (
        <button
          onClick={() => onLightbox?.({ filename: boss.boss_image, label: boss.boss_name })}
          className={`w-full h-full bg-[#030616] hover:ring-1 ring-primary-500/50 block`}
        >
          <img src={src} alt="" className={`w-full h-full ${expanded ? 'object-cover' : 'object-contain'} hover:scale-110 transition-transform`} />
        </button>
      ) : (
        <div className="w-full h-full bg-[#030616] flex items-center justify-center text-surface-500 text-xs">暂无图片</div>
      )}
      </div>
      {/* 信息区 */}
      <div className="p-3 space-y-2">
        <div>
          <div className="text-sm font-medium"><ColoredText text={boss.boss_name || '未命名'} /></div>
          {boss.boss_level && <div className="text-[10px] text-surface-500">Lv.{boss.boss_level}</div>}
        </div>
        {/* 血量与抗性同一行：抗性是从旧的名称附注里搬过来的，看血量时顺手就能看到 */}
        {(boss.boss_hp || hasResistances(parseResistances(boss.resistances))) && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-surface-400">
            {boss.boss_hp && <span>HP: {boss.boss_hp}</span>}
            <ResistanceBadge value={boss.resistances} elemMap={elemMap} elemIcons={elemIcons} />
          </div>
        )}
        {(advParts.length > 0 || disadvParts.length > 0) && (
          <div className="rounded bg-surface-700/50 p-2 text-xs space-y-1">
            {advParts.length > 0 && (
              <div className="flex items-center gap-1.5">
                <svg className="w-4 h-4 text-green-400 flex-shrink-0" viewBox="0 0 24 24" fill="currentColor"><path d="M1 21h4V9H1v12zm22-11c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.59 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2z"/></svg>
                <AdvDisadvDisplay parts={advParts} elemIcons={elemIcons} />
              </div>
            )}
            {disadvParts.length > 0 && (
              <div className="flex items-center gap-1.5">
                <svg className="w-4 h-4 text-red-400 flex-shrink-0" viewBox="0 0 24 24" fill="currentColor"><path d="M15 3H6c-.83 0-1.54.5-1.84 1.22l-3.02 7.05c-.09.23-.14.47-.14.73v2c0 1.1.9 2 2 2h6.31l-.95 4.57-.03.32c0 .41.17.79.44 1.06L9.83 23l6.59-6.59c.36-.36.58-.86.58-1.41V5c0-1.1-.9-2-2-2zm4 0v12h4V3h-4z"/></svg>
                <AdvDisadvDisplay parts={disadvParts} elemIcons={elemIcons} />
              </div>
            )}
          </div>
        )}
        {boss.details && (
          <div className="text-xs text-surface-400">
            <ColoredText text={boss.details} />
          </div>
        )}
        {expanded && boss.hidden_info && (
          <div className="rounded bg-purple-900/20 border border-purple-700/30 p-2">
            <div className="text-[10px] text-purple-400 mb-0.5">信息补充</div>
            <div className="text-xs text-surface-300">
              <ColoredText text={boss.hidden_info} />
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function AdvDisadvDisplay({ parts, elemIcons }) {
  return (
    <>
      {parts.map((part, i) => {
        if (part.type === 'element') {
          const iconSrc = part.icon ? elemIcons[part.icon] : null
          return iconSrc ? (
            <img key={i} src={iconSrc} alt={part.name} className="w-4 h-4 inline-block align-middle mx-px rounded-sm" title={part.name} />
          ) : (
            <span key={i} className="inline-block align-middle mx-0.5 px-1 rounded text-[10px]" style={{ backgroundColor: part.color + '20', color: part.color }}>{part.name}</span>
          )
        }
        return <span key={i}>{part.content}</span>
      })}
    </>
  )
}

// ══════════════════════════════════════════════════════════════════════════════
// ── 公共小组件 ──
// ══════════════════════════════════════════════════════════════════════════════

function ElementIcon({ elem, elemIcons, size = 'sm' }) {
  if (!elem) return <span className="text-xs text-surface-600">?</span>
  const iconSrc = elem.icon ? elemIcons[elem.icon] : null
  const sizeClass = size === 'sm' ? 'w-6 h-6' : 'w-5 h-5'
  if (iconSrc) {
    return <img src={iconSrc} alt={elem.name_zh} className={`${sizeClass} rounded-sm`} title={elem.name_zh} />
  }
  return (
    <span className={`${sizeClass} rounded-sm flex items-center justify-center text-[10px] font-medium`}
      style={{ backgroundColor: elem.color + '30', color: elem.color }}>
      {elem.name_zh}
    </span>
  )
}

function CharThumb({ char, size = 'xs' }) {
  const navigate = useNavigate()
  const imageFile = char.card_art
  const { ref, src } = useLazyImage(imageFile, 256)
  const sizeClass = size === 'xs' ? 'w-8 h-8' : 'w-10 h-10'

  function handleClick(e) {
    e.stopPropagation()
    clearDetailScroll('character', char.id)
    navigate(`/characters/${char.id}`)
  }

  return (
    <button onClick={handleClick} className="flex flex-col items-center gap-1 group cursor-pointer" title={char.name_zh}>
      <div ref={ref} className={`${sizeClass} rounded overflow-hidden bg-surface-700 flex-shrink-0 border border-surface-600 group-hover:border-primary-500/50 transition-colors`}>
        {src ? <img src={src} alt="" className="w-full h-full object-cover" /> : <div className="w-full h-full flex items-center justify-center"><Search className="w-3 h-3 text-surface-500" /></div>}
      </div>
      <span className="text-[10px] text-surface-300 group-hover:text-[rgb(var(--btn-text-4th))] transition-colors text-center max-w-[60px] truncate">{char.name_zh}</span>
    </button>
  )
}

// ══════════════════════════════════════════════════════════════════════════════
// ── 编辑表单 ──
// ══════════════════════════════════════════════════════════════════════════════

function ChallengeEditForm({ form, setForm, formChildren, updateFormChild, updateTheaterChild, updateTheaterEnemyConfig, updatePerilousChild, charMap, elemMap, elemIcons, readImage, type, enemyIndex, appearanceRows }) {
  return (
    <div className="space-y-6">
      {/* 通用字段 */}
      <div className="grid grid-cols-2 gap-x-6">
        <FormInput label="版本号" value={form.version} onChange={v => setForm({ ...form, version: v })} placeholder="如 5.7" />
        <FormInput
          label={type === 'spiral_abyss' ? '渊月' : '名称'}
          value={form.name_zh}
          onChange={v => setForm({ ...form, name_zh: v })}
          placeholder={type === 'spiral_abyss' ? '如 裁断之月' : type === 'imaginarium_theater' ? '如 幻想真境剧诗·第26期' : '例 啸卷之役'}
        />
        {type === 'spiral_abyss' && (
          <FormInput label="渊月祝福" value={form.moon_blessing} onChange={v => setForm({ ...form, moon_blessing: v })} placeholder="如 角色下落攻击造成的伤害提升75%" />
        )}
        <FormInput label="开始日期" value={form.start_date} onChange={v => setForm({ ...form, start_date: v })} placeholder="YYYY-MM-DD" />
        <FormInput label="结束日期" value={form.end_date} onChange={v => setForm({ ...form, end_date: v })} placeholder="YYYY-MM-DD" />
      </div>

      {/* 深境螺旋 半场 Buff */}
      {type === 'spiral_abyss' && (
        <div className="grid grid-cols-2 gap-x-6">
          <FormInput label="上半 Buff" value={form.upper_buff} onChange={v => setForm({ ...form, upper_buff: v })} placeholder="如 地脉异常·XX" />
          <FormInput label="下半 Buff" value={form.lower_buff} onChange={v => setForm({ ...form, lower_buff: v })} placeholder="如 地脉异常·XX" />
        </div>
      )}

      {/* 类型特有表单 */}
      {type === 'spiral_abyss' && formChildren && (
        <SpiralAbyssEditForm
          chambers={formChildren.chambers || []}
          updateFormChild={updateFormChild}
          enemyIndex={enemyIndex}
          appearanceRows={appearanceRows}
        />
      )}
      {type === 'imaginarium_theater' && formChildren && (
        <ImaginariumTheaterEditForm
          fc={formChildren}
          updateTheaterChild={updateTheaterChild}
          updateTheaterEnemyConfig={updateTheaterEnemyConfig}
          charMap={charMap}
          elemMap={elemMap}
          elemIcons={elemIcons}
          readImage={readImage}
          enemyIndex={enemyIndex}
          appearanceRows={appearanceRows}
        />
      )}
      {type === 'perilous_trail' && formChildren && (
        <PerilousTrailEditForm
          bosses={formChildren.bosses}
          updatePerilousChild={updatePerilousChild}
          elemMap={elemMap}
          elemIcons={elemIcons}
          readImage={readImage}
        />
      )}
    </div>
  )
}

// ── 深境螺旋编辑表单 ──
function SpiralAbyssEditForm({ chambers = [], updateFormChild, enemyIndex, appearanceRows }) {
  return (
    <div>
      <h3 className="text-sm font-medium text-surface-300 mb-1">深渊内容（三间，每间上下半场）</h3>
      <p className="mb-3 text-[11px] leading-5 text-surface-500">
        每只敌人可关联敌情档案并单独修改显示名；未填等级时按 95 / 98 / 100 自动补全。
      </p>
      <div className="grid grid-cols-3 gap-4">
        {chambers.map((ch, ci) => (
          <div key={ch.chamber} className="rounded-lg bg-surface-800/50 border border-surface-700 p-3">
            <div className="text-xs font-medium text-surface-300 mb-2">第{ch.chamber}间 <span className="font-normal text-surface-500">Lv.{defaultLevel('spiral_abyss', { chamber: ch.chamber })}</span></div>
            <div className="space-y-3">
              <HalfEditField label="上半场" enemies={ch.upper.enemies} onChange={enemies => updateFormChild(ci, 'upper', enemies)} chamber={ch.chamber} half={1} enemyIndex={enemyIndex} appearanceRows={appearanceRows} />
              <HalfEditField label="下半场" enemies={ch.lower.enemies} onChange={enemies => updateFormChild(ci, 'lower', enemies)} chamber={ch.chamber} half={2} enemyIndex={enemyIndex} appearanceRows={appearanceRows} />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function EnemyEditThumb({ enemy }) {
  const { readImage } = useDb()
  const [src, setSrc] = useState(null)
  const file = enemyImageFile(enemy)

  useEffect(() => {
    let cancelled = false
    setSrc(null)
    if (!file) return undefined
    readImage(file).then(data => { if (!cancelled) setSrc(data) }).catch(() => {})
    return () => { cancelled = true }
  }, [file, readImage])

  return (
    <div className="flex h-6 w-6 flex-shrink-0 items-center justify-center overflow-hidden rounded border border-surface-600 bg-surface-800">
      {src ? <img src={src} alt="" className="h-full w-full object-cover" /> : <Swords className="h-3 w-3 text-surface-500" />}
    </div>
  )
}

/**
 * 结构化的挑战敌人编辑器：图标 + 显示名 + 敌情关联 + 等级 + 血量。
 * 名称是单独字段，所以可以在保留敌情关联的同时改成「历经百战的 xxx」。
 */
function EnemyRefListEditor({ enemies, onChange, mode, chamber, half, configKey, enemyIndex, appearanceRows }) {
  const context = { mode, chamber, half, key: configKey }
  const [refs, setRefs] = useState(() => prepareEnemyRefs(enemies || [], context, enemyIndex, appearanceRows))
  const signature = JSON.stringify(enemies || [])

  useEffect(() => {
    setRefs(prepareEnemyRefs(enemies || [], context, enemyIndex, appearanceRows))
  }, [signature, enemyIndex, appearanceRows])

  const options = enemyIndex?.bases || []
  const fallbackLevel = defaultLevel(mode, context)

  function commit(next) {
    setRefs(next)
    onChange(serializeEnemyRefs(next))
  }

  function patch(index, patchValue) {
    commit(refs.map((row, i) => i === index ? { ...row, ...patchValue } : row))
  }

  function remove(index) {
    commit(refs.filter((_, i) => i !== index))
  }

  function addEnemy() {
    const next = [...refs, { enemy_id: null, name: '新敌人', level: fallbackLevel, hp: null }]
    setRefs(next)
    onChange(serializeEnemyRefs(next))
  }

  function addNote() {
    const next = [...refs, { note: '' }]
    setRefs(next)
    onChange(serializeEnemyRefs(next))
  }

  function pickEnemy(index, value) {
    const enemy = value ? (enemyIndex?.byId.get(String(value)) || options.find(e => String(e.id) === String(value))) : null
    const row = refs[index]
    const keepName = row.name && row.enemy && row.name !== row.enemy.name_zh
    patch(index, {
      enemy_id: value || null,
      enemy,
      name: keepName ? row.name : (enemy?.name_zh || row.name || ''),
      level: row.level ?? fallbackLevel,
    })
  }

  return (
    <div className="space-y-1.5">
      {refs.map((row, i) => (
        row.note !== undefined ? (
          <div key={i} className="flex items-center gap-1">
            <input
              value={row.note || ''}
              onChange={e => patch(i, { note: e.target.value })}
              placeholder="注释，如（以下为其召唤物）"
              className="min-w-0 flex-1 rounded border border-surface-600 bg-surface-700 px-1.5 py-1 text-[11px] text-surface-300 placeholder-surface-500 focus:border-primary-500 focus:outline-none"
            />
            <button type="button" onClick={() => remove(i)} title="删除注释" className="p-1 text-surface-500 hover:text-red-400">
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        ) : (
          <div key={i} className="rounded border border-surface-600/80 bg-surface-800/70 p-1.5">
            <div className="flex items-center gap-1">
              <EnemyEditThumb enemy={row.enemy} />
              <input
                value={row.name || ''}
                onChange={e => patch(i, { name: e.target.value })}
                placeholder="显示名，可手动修改"
                className="min-w-0 flex-1 rounded border border-surface-600 bg-surface-700 px-1.5 py-1 text-xs text-white placeholder-surface-500 focus:border-primary-500 focus:outline-none"
              />
              <button type="button" onClick={() => remove(i)} title="删除敌人" className="p-1 text-surface-500 hover:text-red-400">
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
            <div className="mt-1 flex items-center gap-1">
              <select
                value={row.enemy_id || ''}
                onChange={e => pickEnemy(i, e.target.value)}
                title="关联敌情档案；名称可以单独改"
                className="min-w-0 flex-1 rounded border border-surface-600 bg-surface-700 px-1 py-1 text-[10px] text-surface-300 focus:border-primary-500 focus:outline-none"
              >
                <option value="">未关联敌情</option>
                {options.map(enemy => (
                  <option key={enemy.id} value={enemy.id}>{enemy.name_zh}{enemy.category ? ` · ${enemy.category}` : ''}</option>
                ))}
              </select>
              <input
                value={row.level ?? ''}
                onChange={e => patch(i, { level: e.target.value ? Number(e.target.value) : null })}
                type="number"
                min="1"
                max="120"
                placeholder="Lv"
                title="等级，留空时使用默认公式"
                className="w-14 rounded border border-surface-600 bg-surface-700 px-1 py-1 text-center text-[10px] font-mono text-primary-300 placeholder-surface-500 focus:border-primary-500 focus:outline-none"
              />
              <input
                value={row.hp ?? ''}
                onChange={e => patch(i, { hp: e.target.value })}
                inputMode="numeric"
                placeholder="HP"
                title="血量；留空时尝试从该期出场记录补全"
                className="w-20 rounded border border-surface-600 bg-surface-700 px-1 py-1 text-center text-[10px] font-mono text-surface-300 placeholder-surface-500 focus:border-primary-500 focus:outline-none"
              />
            </div>
          </div>
        )
      ))}
      <div className="flex items-center gap-2 pt-0.5">
        <button type="button" onClick={addEnemy} className="inline-flex items-center gap-1 rounded border border-dashed border-surface-600 px-2 py-1 text-[10px] text-surface-400 hover:border-primary-500 hover:text-primary-300">
          <Plus className="h-3 w-3" /> 敌人
        </button>
        <button type="button" onClick={addNote} className="inline-flex items-center gap-1 rounded border border-dashed border-surface-600 px-2 py-1 text-[10px] text-surface-400 hover:border-surface-500 hover:text-surface-200">
          <Plus className="h-3 w-3" /> 注释
        </button>
      </div>
    </div>
  )
}

function HalfEditField({ label, enemies, onChange, chamber, half, enemyIndex, appearanceRows }) {
  return (
    <div>
      <label className="mb-1 block text-[10px] font-medium text-surface-500">{label}</label>
      <EnemyRefListEditor
        enemies={enemies}
        onChange={onChange}
        mode="spiral_abyss"
        chamber={chamber}
        half={half}
        enemyIndex={enemyIndex}
        appearanceRows={appearanceRows}
      />
    </div>
  )
}

// ── 幻想真境剧诗编辑表单 ──
function ImaginariumTheaterEditForm({ fc = {}, updateTheaterChild, updateTheaterEnemyConfig, charMap, elemMap, elemIcons, readImage, enemyIndex, appearanceRows }) {
  return (
    <div className="space-y-5">
      {/* 推荐元素 */}
      <div>
        <label className="block text-xs font-medium text-surface-400 mb-2">推荐元素（最多3个）</label>
        <div className="flex gap-2 flex-wrap">
          {ALL_ELEMENTS.map(elem => {
            const selected = (fc.recommended_elements || []).includes(elem.id)
            return (
              <button
                key={elem.id}
                type="button"
                onClick={() => {
                  const cur = [...(fc.recommended_elements || [])]
                  if (selected) {
                    updateTheaterChild('recommended_elements', cur.filter(id => id !== elem.id))
                  } else if (cur.length < 3) {
                    updateTheaterChild('recommended_elements', [...cur, elem.id])
                  }
                }}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors border
                  ${selected ? 'border-' : 'border-surface-600 hover:border-surface-500 text-surface-400'}`}
                style={selected ? { borderColor: elem.color, backgroundColor: elem.color + '20', color: elem.color } : {}}
              >
                {elem.name}
              </button>
            )
          })}
        </div>
        <div className="flex gap-1 mt-1.5">
          {(fc.recommended_elements || []).map((eid, i) => (
            <ElementIcon key={i} elem={elemMap[eid]} elemIcons={elemIcons} size="sm" />
          ))}
        </div>
      </div>

      {/* 开幕角色 */}
      <div>
        <label className="block text-xs font-medium text-surface-400 mb-2">开幕角色（最多6个）</label>
        <CharacterSelector
          selectedIds={fc.opening_characters || []}
          max={6}
          onChange={v => updateTheaterChild('opening_characters', v)}
          charMap={charMap}
          readImage={readImage}
        />
      </div>

      {/* 特邀角色 */}
      <div>
        <label className="block text-xs font-medium text-surface-400 mb-2">特邀角色（最多4个）</label>
        <CharacterSelector
          selectedIds={fc.special_guests || []}
          max={4}
          onChange={v => updateTheaterChild('special_guests', v)}
          charMap={charMap}
          readImage={readImage}
        />
      </div>

      {/* 敌人配置 */}
      <div>
        <label className="block text-xs font-medium text-surface-400 mb-2">敌人配置</label>
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
          {THEATER_NODES.map(node => (
            <EnemyConfigField
              key={node.key}
              label={node.label}
              nodeKey={node.key}
              enemies={fc.enemy_config?.[node.key] || []}
              onChange={enemies => updateTheaterEnemyConfig(node.key, enemies)}
              enemyIndex={enemyIndex}
              appearanceRows={appearanceRows}
              hold={!!fc.enemy_config?.[`${node.key}_hold`]}
              onToggleHold={v => updateTheaterChild('enemy_config', { ...(fc.enemy_config || {}), [`${node.key}_hold`]: v })}
            />
          ))}
        </div>
      </div>
    </div>
  )
}

function CharacterSelector({ selectedIds, max, onChange, charMap, readImage }) {
  const chars = Object.values(charMap)
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const containerRef = useRef(null)

  const filtered = chars.filter(c =>
    !search || c.name_zh.toLowerCase().includes(search.toLowerCase())
  )

  useEffect(() => {
    if (!open) return
    const handler = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false)
        setSearch('')
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  function toggleChar(charId) {
    if (selectedIds.includes(charId)) {
      onChange(selectedIds.filter(id => id !== charId))
    } else if (selectedIds.length < max) {
      onChange([...selectedIds, charId])
    }
  }

  return (
    <div ref={containerRef} className="relative">
      {/* 已选角色 */}
      <div className="flex flex-wrap gap-2 mb-2">
        {selectedIds.map(cid => {
          const char = charMap[cid]
          return char ? (
            <div key={cid} className="flex items-center gap-1 px-2 py-1 rounded bg-surface-700 border border-surface-600">
              <span className="text-xs text-white">{char.name_zh}</span>
              <button onClick={() => toggleChar(cid)} className="text-surface-500 hover:text-red-400"><X className="w-3 h-3" /></button>
            </div>
          ) : null
        })}
      </div>

      {/* 搜索/选择 */}
      {open ? (
        <div className="rounded border border-primary-500 bg-surface-700 overflow-hidden">
          <input
            autoFocus
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="搜索角色..."
            className="w-full px-3 py-2 bg-transparent text-xs text-white placeholder-surface-500 outline-none"
          />
          <div className="max-h-48 overflow-y-auto border-t border-surface-600">
            {filtered.map(char => {
              const isSelected = selectedIds.includes(char.id)
              return (
                <button
                  key={char.id}
                  type="button"
                  onClick={() => toggleChar(char.id)}
                  className={`w-full flex items-center gap-2 px-3 py-1.5 text-left hover:bg-surface-600 transition-colors ${isSelected ? 'bg-primary-500/10' : ''}`}
                >
                  <span className={`text-xs ${isSelected ? 'text-primary-300' : 'text-surface-300'}`}>{char.name_zh}</span>
                  {isSelected && <span className="text-[10px] text-primary-400 ml-auto">已选</span>}
                </button>
              )
            })}
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          disabled={selectedIds.length >= max}
          className={`px-3 py-2 rounded-lg text-xs transition-colors
            ${selectedIds.length >= max ? 'bg-surface-800 text-surface-500 cursor-not-allowed' : 'bg-surface-700 border border-surface-600 text-surface-400 hover:text-white hover:border-surface-500'}`}
        >
          {selectedIds.length >= max ? `已满 (${max}/${max})` : `选择角色 (${selectedIds.length}/${max})`}
        </button>
      )}
    </div>
  )
}

function EnemyConfigField({ label, nodeKey, enemies, onChange, enemyIndex, appearanceRows, hold = false, onToggleHold }) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <label className="text-[10px] font-medium text-surface-500">
          {label} <span className="font-normal text-surface-600">默认 Lv.{defaultLevel('imaginarium_theater', { key: nodeKey })}</span>
        </label>
        {(nodeKey === 'card1' || nodeKey === 'card2') && (
          <label className="flex items-center gap-1 text-[10px] text-surface-500 cursor-pointer">
            <input type="checkbox" checked={hold} onChange={e => onToggleHold?.(e.target.checked)} className="accent-amber-500" />
            坚持战斗
          </label>
        )}
      </div>
      <EnemyRefListEditor
        enemies={enemies}
        onChange={onChange}
        mode="imaginarium_theater"
        configKey={nodeKey}
        enemyIndex={enemyIndex}
        appearanceRows={appearanceRows}
      />
    </div>
  )
}

// ── 抗性展示 / 编辑 ──────────────────────────────────────────────
// 抗性以前写在名称的下划线附注里，既不能校验也不能聚合；现在独立成字段，
// 展示落在血量旁边，编辑交给下面的 ResistanceEditor。

/** 抗性数值的语义配色：越高越危险，低于基准（弱点）用绿色 */
function resistToneClass(v) {
  const n = Number(v)
  if (!Number.isFinite(n)) return 'text-surface-400'
  if (n >= IMMUNE_VALUE) return 'text-amber-300'
  if (n >= 70) return 'text-red-300'
  if (n >= 50) return 'text-orange-300'
  if (n > DEFAULT_RESIST) return 'text-sky-300'
  if (n < DEFAULT_RESIST) return 'text-emerald-300'
  return 'text-surface-400'
}

/**
 * 血量旁边的抗性简写。只列"被单独设置过"的类型 + 一条「其他」，
 * 元素用图标表示，所以 8 种抗性通常也就占一行多一点。
 */
function ResistanceBadge({ value, elemMap, elemIcons, className = '' }) {
  const spec = parseResistances(value)
  if (!spec) return null
  const segs = resistSegments(spec)
  if (segs.length === 0) return null
  const label = segs.map(s => `${s.all ? '' : s.name}${s.text}`).join(' ')

  return (
    <span className={`inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 ${className}`} title={`抗性：${label}`}>
      <span className="text-surface-500">抗性</span>
      {segs.map(seg => {
        const elem = !seg.all && seg.key !== PHYS_KEY ? elemMap?.[seg.key] : null
        const iconSrc = elem?.icon ? elemIcons?.[elem.icon] : null
        return (
          <span key={seg.key} className="inline-flex items-center gap-0.5">
            {!seg.all && (
              iconSrc
                ? <img src={iconSrc} alt={seg.name} title={seg.name} className="w-3 h-3 rounded-sm" />
                : <span className="text-surface-500">{seg.name}</span>
            )}
            <span className={resistToneClass(seg.value)}>{seg.text}</span>
          </span>
        )
      })}
    </span>
  )
}

/**
 * 抗性编辑器：7 元素 + 物理，逐个填；留空表示"跟随基准"。
 *
 * 交互取舍：不弹二级面板，直接把 8 个格子摊开 —— 抗性通常只看其中一两个，
 * 摊开时一眼就能看出"哪些被单独设过"（有值的格子高亮），比折叠省点击。
 * 「基准」是没单独列出的类型适用的值，旧数据里的「其他 X%」就是它。
 */
function ResistanceEditor({ value, onChange }) {
  const spec = parseResistances(value)
  const enabled = !!spec
  const cur = spec || emptyResistances()
  const base = cur.base

  /** 写回：overrides 里与基准相同的项由 serialize 自动丢掉 */
  const commit = (nextBase, nextOverrides) => {
    onChange(serializeResistances({ base: nextBase, overrides: nextOverrides }))
  }
  const setBase = (v) => {
    const n = v === '' ? DEFAULT_RESIST : Number(v)
    if (!Number.isFinite(n)) return
    commit(n, cur.overrides || {})
  }
  const setOverride = (key, v) => {
    const next = { ...(cur.overrides || {}) }
    if (v === '' || v == null) delete next[key]
    else {
      const n = Number(v)
      if (!Number.isFinite(n)) return
      next[key] = n
    }
    commit(base, next)
  }

  const cell = (key, label) => {
    const overridden = isOverridden(cur, key)
    const eff = resistValue(cur, key)
    return (
      <label key={key} className={`flex items-center gap-1 rounded-lg border px-1.5 py-1 transition-colors
        ${overridden ? 'border-primary-500/50 bg-primary-500/10' : 'border-surface-700 bg-surface-800/40'}`}>
        <span className={`w-6 flex-shrink-0 text-[10px] text-center ${overridden ? 'text-primary-300' : 'text-surface-400'}`}>{label}</span>
        <input
          type="number"
          value={overridden ? String(cur.overrides[key]) : ''}
          placeholder={String(base)}
          onChange={e => setOverride(key, e.target.value)}
          title={overridden ? `已单独设置：${formatResistValue(eff)}` : `跟随基准 ${formatResistValue(base)}`}
          className={`w-full min-w-0 bg-transparent text-[11px] focus:outline-none
            ${overridden ? resistToneClass(eff) : 'text-surface-300 placeholder-surface-500'}`}
        />
        <span className="text-[10px] text-surface-500 flex-shrink-0">%</span>
        {overridden && (
          <button
            type="button"
            onClick={() => setOverride(key, '')}
            aria-label={`${label} 恢复跟随基准`}
            title="恢复跟随基准"
            className="text-surface-500 hover:text-white flex-shrink-0"
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </label>
    )
  }

  return (
    <div className={`rounded-lg border p-2.5 space-y-2 ${enabled ? 'border-surface-700 bg-surface-800/30' : 'border-dashed border-surface-600'}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-surface-300">抗性</span>
        {!enabled && <span className="text-[10px] text-surface-500">未录入 —— 改动任意一格即启用</span>}
        <div className="flex-1" />
        <span className="text-[10px] text-surface-500">基准（未单独列出的类型）</span>
        <input
          type="number"
          value={String(base)}
          onChange={e => setBase(e.target.value)}
          className="w-14 bg-surface-800 border border-surface-600 rounded px-1.5 py-0.5 text-[11px] text-white text-center focus:outline-none focus:ring-1 focus:ring-primary-500/30"
        />
        <span className="text-[10px] text-surface-500">%</span>
        <div className="flex items-center gap-0.5">
          {RESIST_PRESETS.map(p => (
            <button
              key={p.value}
              type="button"
              onClick={() => setBase(p.value)}
              title={`基准设为 ${p.label}`}
              className="px-1.5 py-0.5 rounded text-[10px] text-surface-400 hover:text-white hover:bg-surface-700 transition-colors"
            >
              {p.label}
            </button>
          ))}
        </div>
        {enabled && (
          <button
            type="button"
            onClick={() => onChange('')}
            className="px-1.5 py-0.5 rounded text-[10px] text-surface-500 hover:text-red-300 hover:bg-red-500/10 transition-colors"
            title="清空这条 BOSS 的抗性记录"
          >
            清除
          </button>
        )}
      </div>
      <div className="grid grid-cols-4 xl:grid-cols-8 gap-1.5">
        {RESIST_ELEMENTS.map(e => cell(e.key, e.name))}
        {cell(PHYS_KEY, PHYS_NAME)}
      </div>
      {enabled && (
        <div className="text-[10px] text-surface-500">
          预览：<ResistanceBadge value={serializeResistances(cur)} className="align-middle" />
        </div>
      )}
    </div>
  )
}

// ── 幽境危战编辑表单 ──
//
// 版式取舍（旧版是一行三列把 9 个 BOSS 全铺开）：
//   · 横向 —— 一行三列时每个 BOSS 只有 ~370px，而 ColorTextInput 在编辑态是
//     「左源码 + 右所见即所得」并排两栏，等于把正文塞进 ~180px，中文两三个字就折行
//   · 纵向 —— 9 张卡片同时展开（图片/名称/等级血量/优劣势/详情/信息补充），
//     一路滚下去要翻十几屏才能从险恶翻到绝境
// 所以改成「左侧 BOSS 选择条 + 右侧单卡编辑」：一次只渲染一个 BOSS，
// 编辑区拿到模态的整幅宽度，两个编辑栏各自 ~500px，纵向也只剩一屏。
function PerilousTrailEditForm({ bosses = {}, updatePerilousChild, elemMap, elemIcons, readImage }) {
  const difficulties = PERILOUS_DIFFICULTIES
  const { query } = useDb()
  // 当前正在编辑的 BOSS；切换难度/条目时下面的 effect 会把它夹回合法范围
  const [focus, setFocus] = useState({ diff: 'treacherous', idx: 0 })
  const [history, setHistory] = useState([])
  const list = bosses?.[focus.diff] || []
  const safeIdx = Math.min(Math.max(focus.idx, 0), Math.max(0, list.length - 1))
  const current = list[safeIdx] || null

  useEffect(() => {
    if (safeIdx !== focus.idx) setFocus(f => ({ ...f, idx: safeIdx }))
  }, [safeIdx, focus.idx])

  // 往期危战 BOSS：同一个怪会返场，且三难度字段已由用户手工补充。
  // 危战的位置只是当期的展示顺序，没有含义 —— 按怪物本体名合并出「信息最全的一版」，
  // 选中后一次填满目标位的三个难度。
  useEffect(() => {
    let cancelled = false
    query(`SELECT b.*, c.version, c.name_zh AS period_name
           FROM perilous_trail_bosses b
           JOIN challenges c ON c.id = b.challenge_id
           WHERE c.type = 'perilous_trail' AND b.boss_name IS NOT NULL AND b.boss_name != ''
           ORDER BY c.version DESC, b.boss_index`)
      .then(r => {
        if (cancelled) return
        setHistory(buildPerilousBossHistory(r?.data || []))
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [query])

  function fillFromHistory(pos, key) {
    if (!key) return
    const item = history.find(x => x.key === key)
    if (!item) return
    for (const diff of difficulties) {
      const prev = bosses?.[diff]?.[pos]
      if (!prev) continue
      const stat = item.byDiff[diff] || {}
      updatePerilousChild(diff, pos, 'boss_name', stat.name || item.name)
      if (stat.image) updatePerilousChild(diff, pos, 'boss_image', stat.image)
      updatePerilousChild(diff, pos, 'boss_level', stat.level || prev.boss_level || PERILOUS_LEVELS[diff])
      updatePerilousChild(diff, pos, 'boss_hp', stat.hp || prev.boss_hp || '')
      for (const field of ['details', 'advantages', 'disadvantages', 'resistances']) {
        if (stat[field]) updatePerilousChild(diff, pos, field, stat[field])
      }
      // 信息补充只有绝境（N6）有，不能填到 N4/N5；也清掉旧版错误复用写进
      // N4/N5 的值。
      if (diff === 'desperate') {
        if (stat.hidden_info) updatePerilousChild(diff, pos, 'hidden_info', stat.hidden_info)
      } else if (prev.hidden_info) {
        updatePerilousChild(diff, pos, 'hidden_info', '')
      }
    }
    setFocus({ diff: 'treacherous', idx: pos })
  }

  return (
    <div>
      <h3 className="text-sm font-medium text-surface-300 mb-3">BOSS 配置</h3>
      <div className="flex gap-4 items-start">
        {/* 左：按难度分组的 BOSS 选择条 */}
        <div className="w-[210px] flex-shrink-0 space-y-3">
          <div className="rounded-lg border border-surface-700 bg-surface-800/40 p-2">
            <div className="mb-1.5 text-[10px] font-medium text-surface-400">复用往期 BOSS</div>
            <div className="space-y-1">
              {[0, 1, 2].map(pos => (
                <select
                  key={pos}
                  data-reuse-slot={pos + 1}
                  aria-label={`填入第 ${pos + 1} 位`}
                  defaultValue=""
                  onChange={e => {
                    const key = e.target.value
                    e.target.value = ''
                    if (key) fillFromHistory(pos, key)
                  }}
                  className="w-full rounded border border-surface-700 bg-surface-800 px-1.5 py-1 text-[10px] text-surface-300 outline-none focus:border-primary-500/60"
                >
                  <option value="">{`填入第 ${pos + 1} 位 · 选择往期 BOSS`}</option>
                  {history.map(item => (
                    <option key={item.key} value={item.key}>{`${item.name}（${item.count} 次）`}</option>
                  ))}
                </select>
              ))}
            </div>
            <div className="mt-1 text-[9px] leading-3 text-surface-600">按 BOSS 名称匹配往期记录，与往期位置无关；选中后填入该位三个难度。</div>
          </div>
          {difficulties.map(diff => (
            <div key={diff}>
              <div className="text-xs font-medium text-surface-400 mb-1.5">{PERILOUS_DIFFICULTY_LABELS[diff]}</div>
              <div className="space-y-1">
                {(bosses?.[diff] || []).map((boss, bi) => {
                  const active = focus.diff === diff && safeIdx === bi
                  const spec = parseResistances(boss.resistances)
                  return (
                    <button
                      key={bi}
                      type="button"
                      data-boss-tile={`${diff}-${bi}`}
                      onClick={() => setFocus({ diff, idx: bi })}
                      className={`w-full text-left rounded-lg border px-2 py-1.5 transition-colors
                        ${active ? 'border-primary-500/60 bg-primary-500/10' : 'border-surface-700 bg-surface-800/40 hover:border-surface-500'}`}
                    >
                      <div className="flex items-center gap-1.5">
                        <BossTileThumb filename={boss.boss_image} active={active} />
                        <div className="min-w-0 flex-1">
                          <div className={`text-[11px] truncate ${active ? 'text-white' : 'text-surface-300'}`}>
                            {stripFormatting(boss.boss_name || '') || `BOSS ${bi + 1}`}
                          </div>
                          <div className="text-[10px] text-surface-500 truncate">
                            {[boss.boss_level ? `Lv.${boss.boss_level}` : null, boss.boss_hp ? `HP ${boss.boss_hp}` : null]
                              .filter(Boolean).join(' · ') || '未填写'}
                          </div>
                        </div>
                      </div>
                      {hasResistances(spec) && (
                        <div className="mt-0.5 text-[10px] text-surface-500 truncate" title={summarizeResistances(spec)}>
                          抗性 {summarizeResistances(spec)}
                        </div>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
        </div>

        {/* 右：单个 BOSS 的完整字段 */}
        <div className="flex-1 min-w-0">
          {current ? (
            <PerilousBossEditForm
              key={`${focus.diff}-${safeIdx}`}
              boss={current}
              bossIdx={safeIdx}
              difficulty={focus.diff}
              updatePerilousChild={updatePerilousChild}
              elemMap={elemMap}
              elemIcons={elemIcons}
              readImage={readImage}
            />
          ) : (
            <div className="text-xs text-surface-500 py-8 text-center">该难度暂无 BOSS</div>
          )}
        </div>
      </div>
    </div>
  )
}

/** 选择条里的小头像：没图时用序号占位，避免整条高度跳动 */
function BossTileThumb({ filename, active }) {
  const { ref, src } = useLazyImage(filename, 64)
  return (
    <div ref={ref} className={`w-8 h-8 rounded overflow-hidden flex-shrink-0 bg-surface-700 border ${active ? 'border-primary-500/50' : 'border-transparent'}`}>
      {src ? <img src={src} alt="" className="w-full h-full object-cover" /> : null}
    </div>
  )
}

function PerilousBossEditForm({ boss, bossIdx, difficulty, updatePerilousChild, elemMap, elemIcons, readImage }) {
  function update(field, value) {
    updatePerilousChild(difficulty, bossIdx, field, value)
  }

  return (
    <div className="rounded-lg bg-surface-800/50 border border-surface-700 p-4 space-y-4"
      data-boss-editor={`${difficulty}-${bossIdx}`}>
      <div className="flex items-center gap-2">
        <span className="text-[10px] text-surface-500 font-medium">
          {PERILOUS_DIFFICULTY_LABELS[difficulty]} · BOSS {bossIdx + 1}
        </span>
      </div>

      {/* 图片 + 名称：并排，名称拿到剩余宽度 */}
      <div className="flex gap-4 items-start">
        <div className="w-40 flex-shrink-0">
          <ImagePicker
            label="BOSS 图片"
            currentImage={boss.boss_image || null}
            onSelect={filename => update('boss_image', filename)}
            onRemove={() => update('boss_image', '')}
          />
        </div>
        <div className="flex-1 min-w-0">
          <label className="block text-xs font-medium text-surface-400 mb-1.5">名称</label>
          <ColorTextInput
            value={boss.boss_name || ''}
            onChange={v => update('boss_name', v)}
            placeholder="BOSS 名称"
            rows={2}
          />
        </div>
      </div>

      {/* 等级 + 血量 */}
      <div className="grid grid-cols-2 gap-3">
        <FormInput label="等级" type="number" value={boss.boss_level} onChange={v => update('boss_level', v)} />
        <FormInput label="血量" value={boss.boss_hp} onChange={v => update('boss_hp', v)} placeholder="如 1,200,000" />
      </div>

      {/* 抗性：独立字段，最终展示在血量旁边 */}
      <ResistanceEditor
        value={boss.resistances || ''}
        onChange={v => update('resistances', v)}
      />

      {/* 优势/劣势 */}
      <div>
        <label className="block text-xs font-medium text-surface-400 mb-1.5">优势 ｜ 劣势（使用 | 分隔，可插入元素图标）</label>
        <AdvDisadvEditor
          advantages={boss.advantages || ''}
          disadvantages={boss.disadvantages || ''}
          onChangeAdv={v => update('advantages', v)}
          onChangeDisadv={v => update('disadvantages', v)}
          elemMap={elemMap}
          elemIcons={elemIcons}
        />
      </div>

      {/* 详情 */}
      <div>
        <label className="block text-xs font-medium text-surface-400 mb-1.5">详情（关卡机制、敌人介绍）</label>
        <ColorTextInput
          value={boss.details || ''}
          onChange={v => update('details', v)}
          placeholder="关卡机制、敌人介绍..."
          rows={7}
        />
      </div>

      {/* 信息补充（仅绝境） */}
      {difficulty === 'desperate' && (
        <div>
          <label className="block text-xs font-medium text-surface-400 mb-1.5">信息补充</label>
          <ColorTextInput
            value={boss.hidden_info || ''}
            onChange={v => update('hidden_info', v)}
            placeholder="隐藏机制、特殊说明..."
            rows={4}
          />
        </div>
      )}
    </div>
  )
}

// ── 优势/劣势编辑器 ──
function AdvDisadvEditor({ advantages, disadvantages, onChangeAdv, onChangeDisadv, elemMap, elemIcons }) {
  const [activeSide, setActiveSide] = useState('adv') // 'adv' | 'disadv'
  const advRef = useRef(null)
  const disadvRef = useRef(null)

  function insertElement(elemId) {
    const ref = activeSide === 'adv' ? advRef : disadvRef
    const onChange = activeSide === 'adv' ? onChangeAdv : onChangeDisadv
    const current = activeSide === 'adv' ? advantages : disadvantages
    const el = ref.current
    if (!el) {
      onChange(current + `{${elemId}}`)
      return
    }
    const start = el.selectionStart
    const end = el.selectionEnd
    const newVal = current.slice(0, start) + `{${elemId}}` + current.slice(end)
    onChange(newVal)
    setTimeout(() => {
      el.focus()
      const newPos = start + `{${elemId}}`.length
      el.setSelectionRange(newPos, newPos)
    }, 0)
  }

  return (
    <div className="space-y-2">
      {/* 元素按钮 */}
      <div className="flex items-center gap-1.5 flex-wrap">
        <span className="text-[10px] text-surface-500 mr-1">插入元素:</span>
        {ALL_ELEMENTS.map(elem => (
          <button
            key={elem.id}
            type="button"
            onClick={() => insertElement(elem.id)}
            className="w-6 h-6 rounded flex items-center justify-center text-[10px] font-medium hover:scale-110 transition-transform"
            style={{ backgroundColor: elem.color + '30', color: elem.color, border: '1px solid ' + elem.color + '40' }}
            title={elem.name}
          >
            {elemIcons[elemMap[elem.id]?.icon] ? (
              <img src={elemIcons[elemMap[elem.id]?.icon]} alt={elem.name} className="w-4 h-4" />
            ) : elem.name}
          </button>
        ))}
      </div>

      {/* 编辑区 */}
      <div className="flex flex-col gap-3">
        <div className="flex-1" onClick={() => setActiveSide('adv')}>
          <label className="block text-[10px] text-surface-500 mb-1">
            <span className={activeSide === 'adv' ? 'text-green-400' : ''}>优势</span>
          </label>
          <textarea
            ref={advRef}
            value={advantages}
            onChange={e => onChangeAdv(e.target.value)}
            onFocus={() => setActiveSide('adv')}
            placeholder="优势（可插入元素图标）"
            rows={2}
            className={`w-full px-2 py-1.5 bg-surface-700 border rounded text-xs text-white placeholder-surface-500
                       focus:outline-none resize-none ${activeSide === 'adv' ? 'border-green-500/50' : 'border-surface-600'}`}
          />
          <div className="mt-1 text-xs text-surface-400">
            <AdvDisadvPreview text={advantages} elemMap={elemMap} elemIcons={elemIcons} />
          </div>
        </div>
        <div className="flex-1" onClick={() => setActiveSide('disadv')}>
          <label className="block text-[10px] text-surface-500 mb-1">
            <span className={activeSide === 'disadv' ? 'text-red-400' : ''}>劣势</span>
          </label>
          <textarea
            ref={disadvRef}
            value={disadvantages}
            onChange={e => onChangeDisadv(e.target.value)}
            onFocus={() => setActiveSide('disadv')}
            placeholder="劣势（可插入元素图标）"
            rows={2}
            className={`w-full px-2 py-1.5 bg-surface-700 border rounded text-xs text-white placeholder-surface-500
                       focus:outline-none resize-none ${activeSide === 'disadv' ? 'border-red-500/50' : 'border-surface-600'}`}
          />
          <div className="mt-1 text-xs text-surface-400">
            <AdvDisadvPreview text={disadvantages} elemMap={elemMap} elemIcons={elemIcons} />
          </div>
        </div>
      </div>
    </div>
  )
}

function AdvDisadvPreview({ text, elemMap, elemIcons }) {
  if (!text) return <span className="text-surface-600">-</span>
  const parts = parseAdvDisadv(text, elemMap)
  return (
    <span>
      {parts.map((part, i) => {
        if (part.type === 'element') {
          const iconSrc = part.icon ? elemIcons[part.icon] : null
          return iconSrc ? (
            <img key={i} src={iconSrc} alt={part.name} className="w-4 h-4 inline-block align-middle mx-0.5 rounded-sm" />
          ) : (
            <span key={i} className="inline-block align-middle mx-0.5 px-1 rounded text-[10px]" style={{ backgroundColor: part.color + '20', color: part.color }}>{part.name}</span>
          )
        }
        return <span key={i}>{part.content}</span>
      })}
    </span>
  )
}
