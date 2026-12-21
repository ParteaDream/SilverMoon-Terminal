import { useState, useEffect, useMemo, useRef, useCallback, memo } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useDb } from '../context/DbContext'
import { useLazyImage, bumpLazyRevision } from '../hooks/useLazyImage'
import useZoomPan from '../hooks/useZoomPan'
import useHideDock from '../hooks/useHideDock'
import useOverlay from '../hooks/useOverlay'
import { useScrollMemory } from '../hooks/useScrollMemory'
import { getScroller } from '../utils/scrollMemory.mjs'
import { Plus, Minus, GripVertical, ArrowUpDown, X, Search, ChevronDown, ChevronRight, ChevronLeft, ImagePlus, Download, Crosshair, History } from 'lucide-react'
import SearchBar from '../components/SearchBar'
import EditModal, { FormInput, FormField } from '../components/EditModal'
import ItemThumb from '../components/ItemThumb'
import VersionNavigator from '../components/VersionNavigator'
import { UiIcon } from '../components/UiIcon'
import { accentOf, colorOf, labelOf, majorOf, minorOf, toneOf } from '../utils/versionSeries'

const PRESET_COLORS = [
  '#ef4444', '#f97316', '#FFD780', '#22c55e',
  '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899',
  '#6b7280',
]

// 专栏图标与侧栏板块保持一致（见 components/UiIcon.jsx）；
// 角色衣装不是独立板块，用官方「装扮」图标 UI_ZhuangBan。
const SECTION_CONFIG = {
  character: { label: '角色', icon: 'characters' },
  weapon: { label: '武器', icon: 'weapons' },
  artifact: { label: '圣遗物', icon: 'artifacts' },
  outfit: { label: '角色衣装', icon: 'outfit' },
  material: { label: '重要物品', icon: 'inventory' },
  game_data: { label: '游戏数据', icon: 'data' },
  wish: { label: '祈愿', icon: 'wishes' },
}

const BANNER_TYPES = {
  'character-event': '角色活动祈愿',
  'weapon-event': '武器活动祈愿',
  'chronicled': '集录祈愿',
  'standard': '常驻祈愿',
}
const BANNER_TYPE_ORDER = ['character-event', 'weapon-event', 'chronicled', 'standard']

// 版本卡画册：宽屏两列，超宽屏三列；展开的版本横跨整行
const CARD_GRID_CLASS = 'grid grid-cols-1 min-[1700px]:grid-cols-2 min-[2400px]:grid-cols-3 gap-4 min-[1700px]:gap-5 items-start'
// 头部计数与折叠预览的类型顺序（祈愿没有缩略图，单独在展开区渲染）
const ALL_TYPES = ['character', 'weapon', 'artifact', 'outfit', 'material', 'game_data', 'wish']
const PREVIEW_TYPES = ['character', 'weapon', 'artifact', 'outfit', 'material']

// 条目 → 卡片数据（折叠预览与展开网格共用，避免两处 switch 漂移）
function itemMetaFor(type, item) {
  switch (type) {
    case 'character':
      return { imageFile: item._displayCardArt || item.card_art, name: item.name_zh, rarity: item.rarity, navTo: `/characters/${item.id}` }
    case 'weapon':
      return { imageFile: item.simple_art || item.image, name: item.name_zh, rarity: item.rarity, navTo: `/weapons/${item.id}` }
    case 'artifact':
      return { imageFile: item.flower_image || item.image, name: item.name_zh, rarity: item.max_rarity, navTo: `/artifacts/${item.id}` }
    case 'outfit':
      return { imageFile: item.avatar_image, name: item.name_zh, rarity: null, navTo: `/characters/${item.character_id}#outfit-${item.id}` }
    case 'material':
      return { imageFile: item.image, name: item.name_zh, rarity: item.rarity, navTo: `/materials/${item.id}` }
    default:
      return null
  }
}

function compareVersion(a, b) {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0
    const vb = pb[i] || 0
    if (va !== vb) return va - vb
  }
  return 0
}

export default function ChangelogPage() {
  const { query, readImage } = useDb()
  const navigate = useNavigate()
  // 全局搜索的结果带 ?version=x.y 深链过来，用于展开并滚到对应版本卡
  const [searchParams] = useSearchParams()
  // ── 滚动位置记忆 ──
  // 版本块带 data-version，用它做内容锚点；图片是懒加载的，高度会变，
  // 锚点式恢复（utils/scrollMemory.mjs）能把这种变化吸收掉。
  const scrollStateRef = useRef({ search: '', sortAsc: false, expandedVersions: [] })
  const { restoring, readSaved, restore, persistState, shouldRestore } = useScrollMemory('changelog', {
    getState: () => scrollStateRef.current,
    itemSelector: '[data-version]',
    anchorAttribute: 'data-version',
  })
  const initialLoadDone = useRef(false)
  const hasRestored = useRef(false)

  // Data
  const [versions, setVersions] = useState({})   // version -> { tags, additions: { character: [], ... } }
  const [charMap, setCharMap] = useState({})
  const [weaponMap, setWeaponMap] = useState({})
  const [artifactMap, setArtifactMap] = useState({})
  const [materialMap, setMaterialMap] = useState({})
  const [wishMap, setWishMap] = useState({})       // wish id -> { ...wish, banners: [...] }
  const [outfitMap, setOutfitMap] = useState({})    // outfit id -> { id, name_zh, avatar_image, character_id }
  const [gameDataMap, setGameDataMap] = useState({}) // game_data id -> { id, title_zh }
  const [versionImages, setVersionImages] = useState({}) // version -> [filenames]
  const [loaded, setLoaded] = useState(false)

  // Random version image display (picked once per load)
  const randomVersionImages = useRef({})

  // UI
  const [search, setSearch] = useState('')
  const [sortAsc, setSortAsc] = useState(false)
  const [expandedVersions, setExpandedVersions] = useState(new Set())
  scrollStateRef.current = { search, sortAsc, expandedVersions: [...expandedVersions] }

  // Modal
  const [modalOpen, setModalOpen] = useState(false)
  const [editingVersion, setEditingVersion] = useState(null)
  const [formVersion, setFormVersion] = useState('')
  const [formTags, setFormTags] = useState([])       // [{ id, tag, color }]
  const [formAdditions, setFormAdditions] = useState({}) // { character: [id], weapon: [id], ... }
  const [formVersionImages, setFormVersionImages] = useState([]) // array of filenames
  const [saving, setSaving] = useState(false)

  // Options for SearchableSelect
  const [charOptions, setCharOptions] = useState([])
  const [weaponOptions, setWeaponOptions] = useState([])
  const [artifactOptions, setArtifactOptions] = useState([])
  const [materialOptions, setMaterialOptions] = useState([])
  const [wishOptions, setWishOptions] = useState([])
  const [outfitOptions, setOutfitOptions] = useState([])
  const [gameDataOptions, setGameDataOptions] = useState([])

  // ── 挂载：预热缩略图隐藏窗口 ──
  // 版本卡的壁纸是 2560×1440 起的 4K 级 webp，主进程 nativeImage 解不了码，会走
  // 渲染进程隐藏窗口兜底；那个窗口首次创建要 1–3 秒。这里在进页面时就开始建，
  // 等用户滚到下面时窗口已就绪，首张壁纸不用再等窗口冷启动。
  useEffect(() => {
    try { window.electronAPI?.warmThumbWorker?.() } catch (_) {}
  }, [])

  // ── 挂载：返回则恢复（筛选/折叠状态 + 滚动位置），从侧栏进入则置顶 ──
  useEffect(() => {
    if (!shouldRestore()) {
      const main = getScroller()
      if (main) main.scrollTop = 0
      initialLoadDone.current = true
      loadAll()
      return undefined
    }
    let cancelled = false
    ;(async () => {
      const saved = readSaved()
      const st = saved && saved.state
      if (st) {
        hasRestored.current = true
        if (st.search != null) setSearch(st.search)
        if (st.sortAsc != null) setSortAsc(st.sortAsc)
        if (st.expandedVersions?.length > 0) setExpandedVersions(new Set(st.expandedVersions))
      }
      initialLoadDone.current = true
      await loadAll()
      if (cancelled) return
      // 版本块是懒渲染的，等它们进 DOM 后再校正（restore 内部会逐帧重试）
      await restore(saved && saved.snapshot)
    })()
    return () => { cancelled = true }
  }, [])

  // 排序/筛选变化时通知懒加载图片重新检查视口。
  // 挂载时跳过：此刻元素尚未布局，全量 revision 只会让所有实例白跑一次
  // effect + getBoundingClientRect。排序/筛选改变的只是可见顺序，被滚入
  // 视口的元素由共享 IntersectionObserver 补齐，无需全量唤醒。
  const lazySyncDone = useRef(false)
  useEffect(() => {
    if (!loaded) return
    if (!lazySyncDone.current) { lazySyncDone.current = true; return }
    bumpLazyRevision()
  }, [search, sortAsc, loaded])

  // 筛选/排序/折叠变化时立即写回状态（保留已有滚动快照，不重新采集）
  useEffect(() => {
    if (!initialLoadDone.current) return
    persistState()
  }, [search, sortAsc, expandedVersions, persistState])

  async function loadAll() {
    // Load lookup data（version_tags/version_additions 一并查询，供按需加载 wish 数据与构建版本数据，避免重复查询）
    const [chars, weps, arts, mats, wishes, fits, gds, vms, tagsRes, addsRes] = await Promise.all([
      query('SELECT id, name_zh, card_art, rarity FROM characters'),
      query('SELECT id, name_zh, image, simple_art, rarity FROM weapons'),
      query('SELECT id, name_zh, image, flower_image FROM artifacts'),
      query('SELECT id, name_zh, image, type FROM materials'),
      query('SELECT id, version, phase, banner_type, name_zh, start_date, end_date FROM wishes'),
      query('SELECT id, character_id, name_zh, avatar_image FROM character_outfits'),
      query('SELECT id, title_zh FROM game_data'),
      query('SELECT version, images FROM version_meta'),
      query('SELECT * FROM version_tags ORDER BY sort_order, id'),
      query('SELECT * FROM version_additions ORDER BY sort_order, id'),
    ])

    // Build outfit avatar map (only those with avatars, for character display)
    const fitsData = fits.data || []
    const outfitAvatarMap = {}
    const om = {} // outfit id -> full outfit data
    for (const f of fitsData) {
      if (f.avatar_image) outfitAvatarMap[f.id] = f.avatar_image
      om[f.id] = f
    }
    setOutfitMap(om)

    // Build game_data map
    const gdsData = gds.data || []
    const gdm = {}
    for (const g of gdsData) gdm[g.id] = g
    setGameDataMap(gdm)

    // Read outfit selections from user.json
    let outfitSelections = {}
    try {
      const uRes = await window.electronAPI?.getUserConfig()
      if (uRes?.success && uRes.config?.outfitSelections) {
        outfitSelections = uRes.config.outfitSelections
      }
    } catch (_) {}

    const cm = {}; for (const c of (chars.data || [])) {
      const outfitId = outfitSelections[c.id]
      c._displayCardArt = (outfitId && outfitAvatarMap[outfitId]) || c.card_art
      cm[c.id] = c
    }
    const wm = {}; for (const w of (weps.data || [])) wm[w.id] = w
    const am = {}; for (const a of (arts.data || [])) am[a.id] = a
    const mm = {}; for (const m of (mats.data || [])) mm[m.id] = m
    setCharMap(cm); setWeaponMap(wm); setArtifactMap(am); setMaterialMap(mm)

    // Build options for selects
    setCharOptions((chars.data || []).map(c => ({ value: c.id, label: c.name_zh, image: c._displayCardArt, rarity: c.rarity })))
    setWeaponOptions((weps.data || []).map(w => ({ value: w.id, label: w.name_zh, image: w.simple_art || w.image, rarity: w.rarity })))
    setArtifactOptions((arts.data || []).map(a => ({ value: a.id, label: a.name_zh, image: a.flower_image || a.image })))
    setMaterialOptions((mats.data || []).map(m => ({ value: m.id, label: m.name_zh, image: m.image })))

    // Build wish map
    const wishData = wishes.data || []
    const wishMapTemp = {}
    for (const w of wishData) wishMapTemp[w.id] = { ...w, banners: [] }

    // 按需加载 wish banners/items：仅加载 version_additions 中出现过的 wish
    // （其余 wish 仅用于编辑表单下拉选项，不需要 banners/items，避免全量拉取 1600+ 行）
    const addedWishIds = [...new Set((addsRes.data || [])
      .filter(a => a.item_type === 'wish')
      .map(a => a.item_id))]
    if (addedWishIds.length > 0) {
      const placeholders = addedWishIds.map(() => '?').join(',')
      const [bRes, biRes] = await Promise.all([
        query(`SELECT * FROM wish_banners WHERE wish_id IN (${placeholders}) ORDER BY sort_order, id`, addedWishIds),
        query(`SELECT wbi.* FROM wish_banner_items wbi JOIN wish_banners wb ON wbi.banner_id = wb.id WHERE wb.wish_id IN (${placeholders}) ORDER BY wbi.rarity DESC, wbi.sort_order, wbi.id`, addedWishIds),
      ])
      const bannersData = bRes.data || []
      const itemsData = biRes.data || []
      // Group items by banner
      const itemsByBanner = {}
      for (const bi of itemsData) {
        if (!itemsByBanner[bi.banner_id]) itemsByBanner[bi.banner_id] = []
        itemsByBanner[bi.banner_id].push(bi)
      }
      for (const b of bannersData) {
        if (wishMapTemp[b.wish_id]) {
          wishMapTemp[b.wish_id].banners.push({ ...b, items: itemsByBanner[b.id] || [] })
        }
      }
    }
    setWishMap(wishMapTemp)

    const wishOpts = wishData.map(w => ({
      value: w.id,
      label: `${w.version} ${w.name_zh || ''} (${w.phase === 1 ? '上半' : '下半'})`,
      image: null,
      banner_type: w.banner_type,
    }))
    setWishOptions(wishOpts)

    // Outfit options for edit form
    const outfitOpts = fitsData.map(f => ({
      value: f.id,
      label: `${f.name_zh}（${cm[f.character_id]?.name_zh || '未知角色'}）`,
      image: f.avatar_image || null,
      character_id: f.character_id,
    }))
    setOutfitOptions(outfitOpts)

    // Game data options for edit form
    const gdOpts = gdsData.map(g => ({
      value: g.id,
      label: g.title_zh,
      image: null,
    }))
    setGameDataOptions(gdOpts)

    // Load version data（复用本次已查询的 tags/adds/meta，不再重复查询）
    await loadVersionData(cm, wm, am, mm, wishMapTemp, om, gdm, {
      tagsData: tagsRes.data || [],
      addsData: addsRes.data || [],
      metaData: vms.data || [],
    })
    setLoaded(true)
  }

  async function loadVersionData(cm, wm, am, mm, wishMapTemp, om, gdm, extra = {}) {
    // extra: { tagsData, addsData, metaData } — 由 loadAll 提供时复用，避免重复查询
    const [tagsRes, addsRes, metaRes] = extra.tagsData
      ? [null, null, null]
      : await Promise.all([
          query('SELECT * FROM version_tags ORDER BY sort_order, id'),
          query('SELECT * FROM version_additions ORDER BY sort_order, id'),
          query('SELECT version, images FROM version_meta'),
        ])
    const tagsData = extra.tagsData ?? (tagsRes.data || [])
    const addsData = extra.addsData ?? (addsRes.data || [])
    const metaData = extra.metaData ?? (metaRes.data || [])

    // Build version images from meta (parse JSON arrays)
    const viMap = {}
    const rvi = {}
    for (const m of metaData) {
      let images = []
      try { images = JSON.parse(m.images || '[]') } catch (_) { images = m.image ? [m.image] : [] }
      images = images.filter(Boolean)
      if (images.length > 0) {
        viMap[m.version] = images
        // 保持已有随机选择不变
        if (!randomVersionImages.current[m.version]) {
          rvi[m.version] = images[Math.floor(Math.random() * images.length)]
        } else {
          rvi[m.version] = randomVersionImages.current[m.version]
        }
      }
    }
    setVersionImages(viMap)
    randomVersionImages.current = rvi

    const verMap = {}
    for (const t of tagsData) {
      if (!verMap[t.version]) verMap[t.version] = { tags: [], additions: {} }
      verMap[t.version].tags.push(t)
    }
    for (const a of addsData) {
      if (!verMap[a.version]) verMap[a.version] = { tags: [], additions: {} }
      if (!verMap[a.version].additions[a.item_type]) verMap[a.version].additions[a.item_type] = []
      let entity = null
      switch (a.item_type) {
        case 'character': entity = cm[a.item_id]; break
        case 'weapon': entity = wm[a.item_id]; break
        case 'artifact': entity = am[a.item_id]; break
        case 'outfit': entity = om[a.item_id]; break
        case 'material': entity = mm[a.item_id]; break
        case 'game_data': entity = gdm[a.item_id]; break
        case 'wish': entity = wishMapTemp[a.item_id]; break
      }
      if (entity) verMap[a.version].additions[a.item_type].push({ ...entity, _addId: a.id })
    }

    setVersions(verMap)
  }

  // ── Filtered and sorted versions ──
  const filteredVersions = useMemo(() => {
    const searchLower = search.toLowerCase().trim()
    let entries = Object.entries(versions)

    // Search filter
    if (searchLower) {
      entries = entries.filter(([version, data]) => {
        // Check version string
        if (version.toLowerCase().includes(searchLower)) return true
        // Check tags
        if (data.tags.some(t => t.tag.toLowerCase().includes(searchLower))) return true
        // Check all additions
        for (const [type, items] of Object.entries(data.additions)) {
          for (const item of items) {
            if (item.name_zh?.toLowerCase().includes(searchLower)) return true
            if (type === 'wish') {
              if (item.banners?.some(b => b.name_zh?.toLowerCase().includes(searchLower))) return true
            }
          }
        }
        return false
      })
    }

    // Sort by version
    entries.sort((a, b) => {
      const cmp = compareVersion(a[0], b[0])
      return sortAsc ? cmp : -cmp
    })

    return entries
  }, [versions, search, sortAsc])

  // ── Edit modal handlers ──
  function openAdd() {
    setEditingVersion(null)
    setFormVersion('')
    setFormTags([])
    setFormAdditions({})
    setFormVersionImages([])
    setModalOpen(true)
  }

  // useCallback 固定引用，保证 VersionEntry（memo）在折叠/展开/搜索时跳过重渲染
  const handleEditVersion = useCallback((version) => {
    const data = versions[version]
    setEditingVersion(version)
    setFormVersion(version)
    setFormTags(data.tags.map(t => ({ id: t.id, tag: t.tag, color: t.color })))
    const adds = {}
    for (const [type, items] of Object.entries(data.additions || {})) {
      adds[type] = items.map(i => i.id)
    }
    setFormAdditions(adds)
    setFormVersionImages(versionImages[version] || [])
    setModalOpen(true)
  }, [versions, versionImages])

  const handleToggleExpand = useCallback((version, currentlyCollapsed) => {
    hasRestored.current = true
    setExpandedVersions(prev => {
      const next = new Set(prev)
      // If currently collapsed → expand (add to set)
      // If currently expanded → collapse (remove from set)
      if (currentlyCollapsed) next.add(version)
      else next.delete(version)
      return next
    })
  }, [])

  async function handleSave() {
    if (!formVersion.trim()) return
    const version = formVersion.trim()
    setSaving(true)
    try {
      // Delete existing data for this version
      await query('DELETE FROM version_tags WHERE version = ?', [version])
      await query('DELETE FROM version_additions WHERE version = ?', [version])
      await query('DELETE FROM version_meta WHERE version = ?', [version])

      // Insert tags
      for (let i = 0; i < formTags.length; i++) {
        const t = formTags[i]
        await query(
          'INSERT INTO version_tags (version, tag, color, sort_order) VALUES (?, ?, ?, ?)',
          [version, t.tag, t.color, i]
        )
      }

      // Insert additions
      for (const [type, ids] of Object.entries(formAdditions)) {
        for (let i = 0; i < ids.length; i++) {
          await query(
            'INSERT OR IGNORE INTO version_additions (version, item_type, item_id, sort_order) VALUES (?, ?, ?, ?)',
            [version, type, ids[i], i]
          )
        }
      }

      // Insert version images (JSON array)
      if (formVersionImages.length > 0) {
        await query(
          'INSERT OR REPLACE INTO version_meta (version, images) VALUES (?, ?)',
          [version, JSON.stringify(formVersionImages)]
        )
      }

      // Reload
      await loadVersionData(charMap, weaponMap, artifactMap, materialMap, wishMap, outfitMap, gameDataMap)
      setModalOpen(false)
    } catch (e) {
      console.error('Save failed:', e)
    } finally {
      setSaving(false)
    }
  }

  function addFormTag() {
    setFormTags(prev => [...prev, { id: Date.now(), tag: '', color: '#FFD780' }])
  }

  function updateFormTag(idx, field, value) {
    setFormTags(prev => prev.map((t, i) => i === idx ? { ...t, [field]: value } : t))
  }

  function removeFormTag(idx) {
    setFormTags(prev => prev.filter((_, i) => i !== idx))
  }

  function moveFormTag(fromIdx, toIdx) {
    setFormTags(prev => {
      const list = [...prev]
      const [item] = list.splice(fromIdx, 1)
      list.splice(toIdx, 0, item)
      return list
    })
  }

  function toggleFormItem(type, id) {
    setFormAdditions(prev => {
      const list = prev[type] || []
      if (list.includes(id)) return { ...prev, [type]: list.filter(i => i !== id) }
      return { ...prev, [type]: [...list, id] }
    })
  }

  function moveFormItem(type, fromIdx, toIdx) {
    setFormAdditions(prev => {
      const list = [...(prev[type] || [])]
      const [item] = list.splice(fromIdx, 1)
      list.splice(toIdx, 0, item)
      return { ...prev, [type]: list }
    })
  }

  function removeFormItem(type, id) {
    setFormAdditions(prev => ({
      ...prev,
      [type]: (prev[type] || []).filter(i => i !== id),
    }))
  }


  // 导航条只需要稳定引用的版本号序列（变化时重算刻度）
  const versionKeys = useMemo(() => filteredVersions.map(([v]) => v), [filteredVersions])

  // 页头概览：当前筛选结果里的版本数 / 条目数 / 最新版本
  const stats = useMemo(() => {
    let items = 0
    for (const [, data] of filteredVersions) {
      for (const list of Object.values(data.additions || {})) items += list.length
    }
    return {
      versions: filteredVersions.length,
      items,
      latest: filteredVersions[0]?.[0] || null,
    }
  }, [filteredVersions])

  // 页头的系列快速定位：按显示顺序取每个系列的第一个版本，并记下该系列的版本区间
  const seriesList = useMemo(() => {
    const map = new Map()
    for (const [version] of filteredVersions) {
      const major = majorOf(version)
      if (!map.has(major)) map.set(major, { major, count: 0, first: version, lo: version, hi: version })
      const series = map.get(major)
      series.count += 1
      if (minorOf(version) < minorOf(series.lo)) series.lo = version
      if (minorOf(version) > minorOf(series.hi)) series.hi = version
    }
    return [...map.values()].sort((a, b) => a.major - b.major)
  }, [filteredVersions])

  // 右侧时间轴悬停抽屉用的条目数（只传数字，避免把整份 additions 塞进导航条）
  const versionMeta = useMemo(() => {
    const map = {}
    for (const [version, data] of filteredVersions) {
      let total = 0
      for (const list of Object.values(data.additions || {})) total += list.length
      map[version] = { total }
    }
    return map
  }, [filteredVersions])

  const jumpToVersion = useCallback((version) => {
    const el = [...document.querySelectorAll('[data-version]')].find(node => node.dataset.version === version)
    const scroller = getScroller()
    if (!el || !scroller) return
    const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
    scroller.scrollTo({ top: Math.max(0, top - 10), behavior: 'smooth' })
  }, [])

  // ── 全局搜索深链：/changelog?version=5.2 ──
  // 版本卡默认只展开最新一版；深链进来先把目标版本加进 expandedVersions 并切到
  // 「受控展开」（hasRestored 一旦为 true，卡片就完全按 Set 渲染），随后滚动过去。
  // 数量少、布局在图片懒加载后才稳定，所以隔一小段时间再校正一次位置。
  const focusVersion = (searchParams.get('version') || '').trim()
  const focusedVersionRef = useRef('')
  useEffect(() => {
    if (!loaded || !focusVersion || focusedVersionRef.current === focusVersion) return
    if (!versions[focusVersion]) return
    focusedVersionRef.current = focusVersion
    hasRestored.current = true
    setSearch('')
    setExpandedVersions(prev => {
      if (prev.has(focusVersion)) return prev
      const next = new Set(prev)
      next.add(focusVersion)
      return next
    })
    let raf1 = 0
    let raf2 = 0
    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => jumpToVersion(focusVersion))
    })
    const timers = [160, 520].map(delay => setTimeout(() => jumpToVersion(focusVersion), delay))
    return () => {
      cancelAnimationFrame(raf1)
      cancelAnimationFrame(raf2)
      timers.forEach(clearTimeout)
    }
  }, [loaded, focusVersion, versions, jumpToVersion])

  // ── Render ──
  if (!loaded) {
    return (
      <div className="h-full flex items-center justify-center">
        <div className="text-center">
          <div className="w-10 h-10 mx-auto mb-3 rounded-full border-2 border-primary-500 border-t-transparent animate-spin" />
          <p className="text-surface-400 text-sm">加载中...</p>
        </div>
      </div>
    )
  }

  return (
    <div data-changelog-root="" className="space-y-5 px-5 py-5 min-[1700px]:space-y-6 min-[1700px]:px-6 min-[1700px]:py-6">
      {/* Header：不再锁 1152px，标题/搜索/系列定位横跨整条工具栏 */}
      <header className="relative overflow-hidden rounded-2xl border border-surface-700/60 bg-surface-900/40 px-5 py-5 min-[1700px]:px-6">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{ background: 'radial-gradient(ellipse 62% 130% at 0% 0%, rgba(99,102,241,0.12), transparent 58%)' }}
        />
        <div className="relative grid grid-cols-1 gap-4 min-[1280px]:grid-cols-[minmax(0,1fr)_auto] min-[1280px]:items-start">
          <div className="flex min-w-0 items-start gap-3.5">
            <div className="hidden h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-primary-500/20 bg-primary-500/10 text-primary-400 sm:flex">
              <History className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-[0.28em] text-primary-400/80">
                Changelog · 版本档案
              </p>
              <h1 className="mt-1 text-xl font-bold text-white min-[1700px]:text-2xl">版本新增数据速览</h1>
              <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-surface-400 min-[1700px]:text-sm">
                按游戏版本汇总新增角色、武器、圣遗物、衣装、物品、数据与祈愿卡池，点开任意版本查看完整清单。
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-surface-500">
                <span>
                  <b className="font-semibold tabular-nums text-surface-200">{stats.versions}</b>
                  {search ? ' 个匹配版本' : ' 个版本'}
                </span>
                <span className="h-3 w-px bg-surface-700/80" />
                <span>
                  <b className="font-semibold tabular-nums text-surface-200">{stats.items}</b> 条新增
                </span>
                {stats.latest && (
                  <>
                    <span className="h-3 w-px bg-surface-700/80" />
                    <span>
                      最新 <b className="font-semibold tabular-nums text-surface-200">{stats.latest}</b>
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 min-[1280px]:justify-end">
            <div className="w-[250px] max-w-full min-[1700px]:w-[320px]">
              <SearchBar value={search} onChange={setSearch} placeholder="搜索版本/角色/武器/圣遗物..." />
            </div>
            <button
              onClick={() => setSortAsc(prev => !prev)}
              className={`flex h-[38px] items-center gap-1.5 rounded-lg px-3 text-sm transition-colors
                ${sortAsc ? 'bg-primary-500/10 text-primary-400' : 'bg-surface-800 text-surface-400 hover:text-white'}`}
              title={sortAsc ? '当前：从旧到新' : '当前：从新到旧'}
            >
              <ArrowUpDown className="h-4 w-4" />
              {sortAsc ? '旧→新' : '新→旧'}
            </button>
            <button
              onClick={openAdd}
              className="flex h-[38px] items-center gap-1.5 rounded-lg bg-primary-600 px-3 text-sm font-medium text-white transition-colors hover:bg-primary-500"
            >
              <Plus className="h-4 w-4" />
              添加版本
            </button>
          </div>
        </div>

        {seriesList.length > 1 && (
          <div data-help-target="changelog-series" className="relative mt-4 flex flex-wrap items-center gap-2 border-t border-surface-800/80 pt-3.5">
            <span className="mr-0.5 text-[10px] uppercase tracking-[0.18em] text-surface-600">快速定位</span>
            {seriesList.map(series => {
              const region = labelOf(series.major)
              const range = minorOf(series.lo) === minorOf(series.hi) ? series.lo : `${series.lo}–${series.hi}`
              return (
                <button
                  key={series.major}
                  onClick={() => jumpToVersion(series.first)}
                  data-series-chip={series.major}
                  aria-label={`${series.major}.x${region ? ` ${region}` : ''}，${range}，共 ${series.count} 个版本，点击定位`}
                  title={`${series.major}.x${region ? ` · ${region}` : ''} · ${range} · ${series.count} 个版本，点击定位`}
                  className="group inline-flex h-7 items-center gap-1.5 rounded-full border border-surface-700/60 bg-surface-800/30 px-2.5 text-[11px] text-surface-400 transition-colors hover:border-surface-500 hover:bg-surface-800/70 hover:text-white"
                >
                  <span className={`h-1.5 w-1.5 flex-none rounded-full ${toneOf(series.major)}`} />
                  <span className="font-medium tabular-nums">{series.major}.x</span>
                  {region && <span className="text-surface-500 transition-colors group-hover:text-surface-300">{region}</span>}
                  <span className="tabular-nums text-surface-600 transition-colors group-hover:text-surface-400">{series.count}</span>
                </button>
              )
            })}
            <span className="ml-auto hidden text-[10px] text-surface-600 sm:inline">系列色对应该版本的主舞台地区，点击胶囊跳转</span>
          </div>
        )}
      </header>

      {/* Version entries：宽屏双列画册，展开的版本横跨整行 */}
      {filteredVersions.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-surface-700/70 py-20 text-center">
          <p className="text-sm text-surface-500">
            {search ? '没有匹配的版本数据' : '暂无版本新增数据，点击「添加版本」开始'}
          </p>
        </div>
      ) : (() => {
        // Latest version is first when sorted descending (default)
        const latestVersion = filteredVersions[0]?.[0] || null
        return (
        <div className={CARD_GRID_CLASS}>
          {filteredVersions.map(([version, data]) => {
            const restored = hasRestored.current
            const isExpanded = restored ? expandedVersions.has(version) : undefined
            const expandedNow = restored ? expandedVersions.has(version) : version === latestVersion
            return (
            <VersionEntry
              key={version}
              version={version}
              data={data}
              charMap={charMap}
              weaponMap={weaponMap}
              artifactMap={artifactMap}
              materialMap={materialMap}
              wishMap={wishMap}
              outfitMap={outfitMap}
              gameDataMap={gameDataMap}
              versionImages={versionImages[version] || []}
              randomVersionImage={randomVersionImages.current[version] || null}
              onEdit={handleEditVersion}
              isExpanded={isExpanded}
              defaultExpanded={version === latestVersion}
              onToggleExpand={handleToggleExpand}
              className={expandedNow ? 'col-span-full' : ''}
            />
            )
          })}
        </div>
        )
      })()}

      {/* Edit Modal */}
      <EditModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        onSave={handleSave}
        title={editingVersion ? `编辑版本 ${editingVersion}` : '添加版本'}
        saving={saving}
        wider
        closeOnBackdrop={false}
      >
        <EditForm
          formVersion={formVersion}
          setFormVersion={setFormVersion}
          formTags={formTags}
          addFormTag={addFormTag}
          updateFormTag={updateFormTag}
          removeFormTag={removeFormTag}
          moveFormTag={moveFormTag}
          formAdditions={formAdditions}
          toggleFormItem={toggleFormItem}
          removeFormItem={removeFormItem}
          moveFormItem={moveFormItem}
          charOptions={charOptions}
          weaponOptions={weaponOptions}
          artifactOptions={artifactOptions}
          materialOptions={materialOptions}
          wishOptions={wishOptions}
          outfitOptions={outfitOptions}
          gameDataOptions={gameDataOptions}
          charMap={charMap}
          weaponMap={weaponMap}
          artifactMap={artifactMap}
          materialMap={materialMap}
          wishMap={wishMap}
          outfitMap={outfitMap}
          gameDataMap={gameDataMap}
          readImage={readImage}
          formVersionImages={formVersionImages}
          setFormVersionImages={setFormVersionImages}
        />
      </EditModal>

      {/* 版本导航条：长页面上快速定位到某个版本。72px 为底部开发工具栏 + 呼吸位，避免胶囊圆角被压住 */}
      <VersionNavigator versions={versionKeys} bottomInset={72} />
    </div>
  )
}

// ── Item card（定义在组件外部，避免每次渲染重新创建函数引用导致 useLazyImage 卸载重装）──
// React.memo：搜索/折叠状态变化时跳过未变化条目的重渲染
const ItemCard = memo(function ItemCard({ imageFile, name, rarity, navTo, size = 'md' }) {
  const navigate = useNavigate()
  const { ref, src } = useLazyImage(imageFile, 256)
  const rarityBorder = rarity === 5 ? 'border-amber-400/60' : rarity === 4 ? 'border-purple-400/60' : 'border-surface-600'
  const boxClass = size === 'sm' ? 'w-11 h-11' : 'w-14 h-14'
  const labelClass = size === 'sm' ? 'max-w-[60px] text-[10px]' : 'max-w-[72px] text-[11px]'

  return (
    <button
      onClick={() => navTo && navigate(navTo)}
      className="group flex min-w-0 cursor-pointer flex-col items-center gap-1.5"
      title={name}
    >
      <div ref={ref} className={`${boxClass} flex-shrink-0 overflow-hidden rounded-lg border-2 ${rarityBorder} bg-surface-700 transition-all group-hover:-translate-y-0.5 group-hover:border-white/70`}>
        {src ? (
          <img src={src} alt="" className="h-full w-full animate-fade-in object-cover" />
        ) : (
          <div className="flex h-full w-full items-center justify-center">
            <div className="h-4 w-4 rounded bg-surface-600" />
          </div>
        )}
      </div>
      <span className={`${labelClass} w-full truncate text-center leading-tight text-surface-300 transition-colors group-hover:text-white`}>
        {name}
      </span>
    </button>
  )
}, (prev, next) => (
  prev.imageFile === next.imageFile
  && prev.name === next.name
  && prev.rarity === next.rarity
  && prev.navTo === next.navTo
  && prev.size === next.size
))

// ── Version image background (right-to-left opacity gradient, lazy loaded) ──
// ── Version image background (right-to-left opacity gradient, lazy loaded) ──
//    直接在 opacity:0.4 下加载图片，永久 gradient mask 已就位
//    图片从不以全亮状态出现，避免了忽亮忽暗的闪烁
//    永久 maskImage inline style 保持右端微露/左端全显梯度
function VersionImageBg({ imageFile, width = 2048 }) {
  // 2048 缩略：展开后版本内容区约 1054×919（DPR 2 下 2108×1838 设备像素）。
  // 背景要铺满这个区域的高度，object-cover 的缩放由「高度」决定：
  //   16:9 源图在 919px 高下会被放大到 1634×919，因此源图宽度需接近该量级才不糊。
  //   2048 时可见切片约 1321px 宽（> 显示宽 1054），设备像素比约 1.03，等于不放大。
  // 折叠卡只露出 56px 高的一条底图（32% 不透明度 + 渐变遮罩），不需要这个尺寸：
  // 调用方传 720，展开时再升到 2048（旧图继续显示，见下面的预解码换图）。
  const { ref: containerRef, src } = useLazyImage(imageFile, width)
  const imgRef = useRef(null)
  const prevSrcRef = useRef(null)

  useEffect(() => {
    const img = imgRef.current
    if (!img) return

    if (!src) {
      img.style.opacity = '0'
      img.removeAttribute('src')
      prevSrcRef.current = null
      return
    }

    if (src === prevSrcRef.current) return

    // 彻底消除闪烁：先在离屏 Image 上解码，解码完成后才换 img.src，
    // 再设 opacity 0.4 —— 图片从不以任何中间透明度出现。
    // 折叠 → 展开时缩略图会从 720 升到 2048，升级期间旧图继续显示，
    // 不会出现「背景先消失、再重新出现」的闪一下。
    const pending = new Image()
    pending.src = src
    let cancelled = false
    const swap = () => {
      if (cancelled) return
      prevSrcRef.current = src
      img.src = src
      img.style.opacity = '0.4'
    }
    const decoded = pending.decode ? pending.decode() : Promise.resolve()
    decoded.then(swap, swap)

    return () => { cancelled = true }
  }, [src])

  return (
    <div ref={containerRef} className="absolute inset-0 pointer-events-none overflow-hidden rounded-xl" style={{ zIndex: 0 }}>
      {/* 铺满内容区：`w-full h-full object-cover` 让图片按比例放大到完全覆盖容器
          （含高度），超出部分由容器的 overflow-hidden 裁切，因此既填满高度也不会
          上下溢出。`object-right` 保证裁切从左侧开始，右边缘恒贴容器右边。 */}
      <img
        ref={imgRef}
        alt=""
        className="absolute inset-0 w-full h-full object-cover object-right opacity-0"
        style={{
          maskImage: 'linear-gradient(to left, rgba(0,0,0,0.8) 0%, rgba(0,0,0,0) 100%)',
          WebkitMaskImage: 'linear-gradient(to left, rgba(0,0,0,0.8) 0%, rgba(0,0,0,0) 100%)',
        }}
      />
    </div>
  )
}

// ── Version image lightbox (multi-image with prev/next, zoom + pan) ──
// M2：接入 useOverlay —— 灯箱打开即登记 overlay 栈，屏蔽底层 app 级按键
// （PageCursor 的 WASD/方向键 cursor.move 不再作用于灯箱后面的板块页）；
// Esc 关闭、Tab 圈闭、初始焦点与关闭还原一并由 useOverlay 提供。
function VersionImageLightbox({ images, index, onClose, onPrev, onNext }) {
  const { readImage } = useDb()
  const [src, setSrc] = useState(null)
  const containerRef = useRef(null)
  const { scale, position, startHold, stopHold, onWheel, reset, dragProps } = useZoomPan()
  useHideDock()
  const ov = useOverlay({ open: true, onClose, label: `版本图 ${index + 1}/${images.length}` })
  const isTop = ov.isTop

  // Reset zoom/pan on image change
  useEffect(() => { reset() }, [index, reset])

  useEffect(() => {
    let cancelled = false
    readImage(images[index]).then(data => { if (!cancelled) setSrc(data) })
    return () => { cancelled = true }
  }, [images, index, readImage])

  // Wheel zoom (0.5x ~ 8x) — 以可视窗口中心为缩放中心，灵敏度约 5%/格
  useEffect(() => {
    const el = containerRef.current
    if (!el || !src) return
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [src, onWheel])

  // 键盘翻图：a/d/←/→（仅当本灯箱为栈顶弹层时响应；Esc 由 useOverlay 处理）
  useEffect(() => {
    if (!isTop) return
    const onKey = (e) => {
      if (e.key === 'a' || e.key === 'A' || e.key === 'ArrowLeft') {
        e.preventDefault(); onPrev()
      } else if (e.key === 'd' || e.key === 'D' || e.key === 'ArrowRight') {
        e.preventDefault(); onNext()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isTop, onPrev, onNext])

  return (
    <div ref={ov.overlayRef} data-overlay {...ov.overlayProps}
      className="fixed inset-0 z-[250] bg-black/90 backdrop-blur-sm flex items-center justify-center no-drag"
      onClick={onClose} onContextMenu={e => { e.preventDefault(); onClose() }}>
      {/* Left arrow */}
      <button
        onClick={e => { e.stopPropagation(); onPrev() }}
        className="absolute left-4 top-1/2 -translate-y-1/2 p-3 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors z-10"
      >
        <ChevronLeft className="w-6 h-6" />
      </button>
      {/* Image with zoom + pan */}
      <div
        ref={containerRef}
        className="max-w-[85vw] max-h-[85vh] flex items-center justify-center"
        onClick={e => e.stopPropagation()}
        onMouseDown={dragProps.onMouseDown}
      >
        {src ? (
          <img
            src={src}
            alt=""
            className="max-w-full max-h-full object-contain rounded-lg shadow-2xl select-none cursor-grab"
            style={{ transform: `scale(${scale}) translate(${position.x / scale}px, ${position.y / scale}px)` }}
            draggable={false}
          />
        ) : (
          <div className="w-10 h-10 rounded-full border-2 border-primary-500 border-t-transparent animate-spin" />
        )}
      </div>
      {/* Right arrow */}
      <button
        onClick={e => { e.stopPropagation(); onNext() }}
        className="absolute right-4 top-1/2 -translate-y-1/2 p-3 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors z-10"
      >
        <ChevronRight className="w-6 h-6" />
      </button>
      {/* 缩放控制（长按连续缩放） */}
      <div className="absolute bottom-4 right-4 flex items-center gap-1 bg-black/50 px-1.5 py-1 rounded-lg z-10">
        <button
          onMouseDown={(e) => { e.stopPropagation(); startHold(-1) }}
          onMouseUp={stopHold}
          onMouseLeave={stopHold}
          onClick={e => e.stopPropagation()}
          className="p-0.5 rounded text-surface-400 hover:text-white hover:bg-white/10 transition-colors"
          aria-label="缩小"
          title="缩小（- / 长按连续缩放）"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={e => { e.stopPropagation(); reset() }}
          className="px-1.5 py-0.5 rounded text-[10px] text-surface-400 hover:text-white hover:bg-white/10 transition-colors font-mono"
          aria-label="恢复 100% 缩放"
          title="恢复 100% 缩放"
        >
          {Math.round(scale * 100)}%
        </button>
        <button
          onMouseDown={(e) => { e.stopPropagation(); startHold(1) }}
          onMouseUp={stopHold}
          onMouseLeave={stopHold}
          onClick={e => e.stopPropagation()}
          className="p-0.5 rounded text-surface-400 hover:text-white hover:bg-white/10 transition-colors"
          aria-label="放大"
          title="放大（+ / 长按连续缩放）"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={e => { e.stopPropagation(); reset() }}
          className="p-0.5 rounded text-surface-400 hover:text-white hover:bg-white/10 transition-colors"
          aria-label="回正"
          title="一键回正（恢复 100% 并居中）"
        >
          <Crosshair className="w-3.5 h-3.5" />
        </button>
      </div>
      {/* Counter + export */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 text-sm text-white/70 bg-black/40 px-3 py-1 rounded-full flex items-center gap-3">
        <span>{index + 1} / {images.length}</span>
        <button
          onClick={e => {
            e.stopPropagation()
            window.electronAPI?.exportImageFileRaw(images[index])
          }}
          className="hover:text-white transition-colors"
          title="导出图片"
        >
          <Download className="w-3.5 h-3.5" />
        </button>
      </div>
      {/* Close button */}
      <button
        onClick={onClose}
        className="absolute top-4 right-4 p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors"
      >
        <X className="w-5 h-5" />
      </button>
    </div>
  )
}

// ── Wish section（按期数分组；只在展开态渲染） ──
const WishSection = memo(function WishSection({ wishes, charMap, weaponMap }) {
  const byPhase = {}
  for (const wish of wishes) {
    const phase = wish.phase || 1
    if (!byPhase[phase]) byPhase[phase] = []
    byPhase[phase].push(wish)
  }
  const phaseKeys = Object.keys(byPhase).map(Number).sort()

  return (
    <section className="mt-5">
      <div className="mb-3 flex items-center gap-2">
        <UiIcon name={SECTION_CONFIG.wish.icon} size={15} className="text-surface-400" />
        <h3 className="text-xs font-semibold uppercase tracking-wider text-surface-400">{SECTION_CONFIG.wish.label}</h3>
        <span className="ml-0.5 text-[10px] tabular-nums text-surface-600">({wishes.length})</span>
        <div className="ml-1 h-px flex-1 bg-surface-800" />
      </div>
      <div className="space-y-3">
        {phaseKeys.map(phase => {
          const phaseWishes = byPhase[phase]
          let phaseStart = null
          let phaseEnd = null
          for (const w of phaseWishes) {
            if (w.start_date && (!phaseStart || w.start_date < phaseStart)) phaseStart = w.start_date
            if (w.end_date && (!phaseEnd || w.end_date > phaseEnd)) phaseEnd = w.end_date
          }
          const phaseDateStr = phaseStart && phaseEnd ? `${phaseStart} ~ ${phaseEnd}` : phaseStart || phaseEnd || null
          const sorted = [...phaseWishes].sort((a, b) => (
            BANNER_TYPE_ORDER.indexOf(a.banner_type || 'standard')
            - BANNER_TYPE_ORDER.indexOf(b.banner_type || 'standard')
          ))
          return (
            <div key={phase} className="space-y-2">
              <div className="flex items-center gap-2">
                <span className="rounded bg-primary-500/10 px-1.5 py-0.5 text-[10px] font-medium text-primary-400">第{phase}期</span>
                {phaseDateStr && <span className="text-[10px] tabular-nums text-surface-500">{phaseDateStr}</span>}
                <div className="ml-1 h-px flex-1 bg-surface-800" />
              </div>
              <div className="flex flex-wrap gap-3">
                {sorted.map(wish => (
                  <WishDisplay key={wish.id} wish={wish} charMap={charMap} weaponMap={weaponMap} />
                ))}
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
})

// ── Version entry display ──
// React.memo：版本数据、map 引用、onEdit/onToggleExpand 均为稳定引用时跳过重渲染
const VersionEntry = memo(function VersionEntry({
  version, data, charMap, weaponMap, artifactMap, materialMap, wishMap, outfitMap, gameDataMap,
  versionImages, randomVersionImage, onEdit, isExpanded, defaultExpanded, onToggleExpand, className = '',
}) {
  const navigate = useNavigate()
  const [lightboxIndex, setLightboxIndex] = useState(-1) // -1 = closed, >=0 = open at index
  const additions = data.additions || {}
  const hasAnyContent = Object.values(additions).some(arr => arr.length > 0)
  const collapsed = isExpanded !== undefined ? !isExpanded : !defaultExpanded
  const major = majorOf(version)
  const seriesColor = colorOf(major)
  const seriesLabel = labelOf(major)

  let totalCount = 0
  for (const type of ALL_TYPES) totalCount += additions[type]?.length || 0

  // 折叠预览：按栏目顺序摊平缩略图，最多 10 个，多余的收进 +N
  const previewEntries = []
  for (const type of PREVIEW_TYPES) {
    for (const item of additions[type] || []) {
      const meta = itemMetaFor(type, item)
      if (meta) previewEntries.push({ key: `${type}-${item.id}`, meta })
    }
  }
  const previewItems = previewEntries.slice(0, 10)
  const previewExtra = previewEntries.length - previewItems.length

  const toggle = () => onToggleExpand(version, collapsed)

  return (
    <div
      data-version={version}
      data-expanded={collapsed ? undefined : ''}
      className={`relative overflow-hidden rounded-xl border bg-surface-900/60 transition-colors
        ${collapsed ? 'border-surface-700 hover:border-surface-500/80' : 'border-surface-600/80 shadow-[0_20px_50px_-28px_rgba(0,0,0,0.9)]'}
        ${className}`}
    >
      {/* 顶部 2px 系列色条：让每张卡在没有壁纸时也有身份色 */}
      <div aria-hidden="true" className="absolute inset-x-0 top-0 h-[2px]" style={{ background: accentOf(major), zIndex: 2 }} />

      {randomVersionImage ? (
        <VersionImageBg imageFile={randomVersionImage} width={collapsed ? 720 : 2048} />
      ) : (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden" style={{ zIndex: 0 }}>
          <span className="absolute -bottom-9 right-2 select-none text-[104px] font-black leading-none tracking-tighter text-white/5 min-[1700px]:text-[140px]">
            {version}
          </span>
        </div>
      )}

      {/* 阅读垫层：左侧压暗保证文字可读，右侧把空间留给壁纸/系列色 */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          zIndex: 0,
          background: randomVersionImage
            ? 'linear-gradient(90deg, rgba(9,11,17,0.94) 0%, rgba(9,11,17,0.74) 46%, rgba(9,11,17,0.16) 100%)'
            : `radial-gradient(ellipse 70% 100% at 100% 0%, ${seriesColor}14, transparent 62%)`,
        }}
      />

      {/* Header */}
      <div
        data-cursor-item
        role="button"
        tabIndex={-1}
        aria-expanded={!collapsed}
        onClick={toggle}
        className="relative flex cursor-pointer flex-wrap items-center gap-2.5 px-4 py-3.5 transition-colors hover:bg-white/5 min-[1700px]:gap-3 min-[1700px]:px-5 min-[1700px]:py-4"
        style={{ zIndex: 1 }}
      >
        <span className="flex h-6 w-6 flex-none items-center justify-center rounded-full border border-surface-700/80 bg-surface-900/70 text-surface-400" aria-hidden="true">
          {collapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </span>

        <span
          data-cursor-item
          role="button"
          tabIndex={versionImages.length > 0 ? -1 : undefined}
          className={`text-2xl font-bold leading-none text-white min-[1700px]:text-[28px] ${versionImages.length > 0 ? 'cursor-pointer transition-colors hover:text-primary-400' : ''}`}
          onClick={e => {
            if (versionImages.length > 0) {
              e.stopPropagation()
              setLightboxIndex(0)
            }
          }}
          aria-label={versionImages.length > 0 ? `查看 ${versionImages.length} 张版本图` : undefined}
          title={versionImages.length > 0 ? `查看 ${versionImages.length} 张版本图` : ''}
        >
          {version}
          {versionImages.length > 0 && <span className="ml-1.5 align-super text-[11px] font-normal text-surface-500">({versionImages.length}图)</span>}
        </span>

        {seriesLabel && (
          <span
            data-series-badge={major}
            title={`${major}.x 的主舞台地区：${seriesLabel}`}
            className="inline-flex h-5 items-center rounded-full border px-1.5 text-[10px] font-medium"
            style={{ color: seriesColor, borderColor: `${seriesColor}40`, backgroundColor: `${seriesColor}14` }}
          >
            {seriesLabel}
          </span>
        )}

        {(data.tags || []).map(t => (
          <span
            key={t.id}
            className="rounded-full px-2.5 py-0.5 text-xs font-medium"
            style={{ backgroundColor: t.color + '20', color: t.color, border: `1px solid ${t.color}40` }}
          >
            {t.tag}
          </span>
        ))}

        <div className="flex-1" />

        {collapsed ? (
          <span className="flex flex-wrap items-center gap-1.5 text-[10px] text-surface-500">
            {ALL_TYPES.map(type => {
              const count = additions[type]?.length || 0
              if (!count) return null
              return (
                <span
                  key={type}
                  className="inline-flex items-center gap-1 rounded-md bg-surface-800/60 px-1.5 py-0.5 tabular-nums"
                  title={SECTION_CONFIG[type].label}
                >
                  <UiIcon name={SECTION_CONFIG[type].icon} size={11} />
                  {count}
                </span>
              )
            })}
          </span>
        ) : (
          <span className="hidden items-center gap-1.5 text-[11px] text-surface-500 sm:flex">
            共 <b className="font-semibold tabular-nums text-surface-300">{totalCount}</b> 项
          </span>
        )}

        <button
          onClick={e => { e.stopPropagation(); onEdit(version) }}
          className="rounded-lg border border-surface-700 bg-surface-800/60 px-2.5 py-1 text-xs text-surface-400 transition-colors hover:border-surface-500 hover:text-white"
        >
          编辑
        </button>
        <span className="hidden w-8 text-right text-[10px] text-surface-600 min-[1700px]:inline" aria-hidden="true">
          {collapsed ? '展开' : '收起'}
        </span>
      </div>

      {/* 折叠预览：一条缩略图带，+N 直接展开 */}
      {collapsed && hasAnyContent && (
        <div className="relative px-4 pb-4" style={{ zIndex: 1 }}>
          <div className="flex flex-wrap items-end gap-2">
            {previewItems.map(entry => (
              <div key={entry.key} className="w-[52px] flex-none">
                <ItemCard
                  size="sm"
                  imageFile={entry.meta.imageFile}
                  name={entry.meta.name}
                  rarity={entry.meta.rarity}
                  navTo={entry.meta.navTo}
                />
              </div>
            ))}
            {previewExtra > 0 && (
              <button
                onClick={toggle}
                className="flex h-11 w-11 flex-none items-center justify-center rounded-lg border border-dashed border-surface-600 bg-surface-800/40 text-[11px] font-medium text-surface-400 transition-colors hover:border-primary-500/60 hover:text-primary-300"
                title={`展开查看其余 ${previewExtra} 项`}
              >
                +{previewExtra}
              </button>
            )}
            {additions.wish?.length > 0 && (
              <span className="mb-1.5 inline-flex h-6 items-center gap-1 rounded-md bg-surface-800/50 px-2 text-[10px] text-surface-400">
                <UiIcon name={SECTION_CONFIG.wish.icon} size={11} />
                祈愿 ×{additions.wish.length}
              </span>
            )}
          </div>
        </div>
      )}

      {/* 展开内容：栏目等宽自适应，卡片横跨整行时也能铺满 */}
      {!collapsed && hasAnyContent && (
        <div className="relative border-t border-surface-800/70 px-4 py-4 min-[1700px]:px-5 min-[1700px]:py-5" style={{ zIndex: 1 }}>
          <div
            className="grid gap-5"
            style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))' }}
          >
            {['character', 'weapon', 'artifact', 'outfit', 'material', 'game_data'].map(type => {
              const items = additions[type] || []
              if (items.length === 0) return null
              const config = SECTION_CONFIG[type]
              return (
                <section key={type} className="min-w-0">
                  <div className="mb-3 flex items-center gap-2">
                    <UiIcon name={config.icon} size={15} className="text-surface-400" />
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-surface-400">{config.label}</h3>
                    <span className="ml-0.5 text-[10px] tabular-nums text-surface-600">({items.length})</span>
                    <div className="ml-1 h-px flex-1 bg-surface-800" />
                  </div>
                  {type === 'game_data' ? (
                    <div className="flex flex-wrap gap-2">
                      {items.map(gd => (
                        <button
                          key={`gd-${gd.id}`}
                          onClick={() => navigate(`/data?detail=${gd.id}`)}
                          className="inline-flex items-center rounded-full border border-primary-500/20 bg-primary-500/10 px-3 py-1.5 text-xs font-medium text-primary-300 transition-colors hover:bg-primary-500/20"
                        >
                          {gd.title_zh}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(76px, 1fr))' }}>
                      {items.map(item => {
                        const meta = itemMetaFor(type, item)
                        if (!meta) return null
                        return (
                          <ItemCard
                            key={`${type}-${item.id}`}
                            imageFile={meta.imageFile}
                            name={meta.name}
                            rarity={meta.rarity}
                            navTo={meta.navTo}
                          />
                        )
                      })}
                    </div>
                  )}
                </section>
              )
            })}
          </div>

          {additions.wish?.length > 0 && (
            <WishSection wishes={additions.wish} charMap={charMap} weaponMap={weaponMap} />
          )}
        </div>
      )}

      {!hasAnyContent && (
        <div className="relative px-4 py-6 text-center text-xs text-surface-500" style={{ zIndex: 1 }}>
          暂无新增内容，点击编辑添加
        </div>
      )}

      {/* Version image lightbox */}
      {lightboxIndex >= 0 && versionImages.length > 0 && (
        <VersionImageLightbox
          images={versionImages}
          index={lightboxIndex}
          onClose={() => setLightboxIndex(-1)}
          onPrev={() => setLightboxIndex(prev => prev > 0 ? prev - 1 : versionImages.length - 1)}
          onNext={() => setLightboxIndex(prev => prev < versionImages.length - 1 ? prev + 1 : 0)}
        />
      )}
    </div>
  )
})

// ── Wish display (like BannerCard detail mode) ──
// React.memo：wish 对象与 map 引用稳定时跳过重渲染
const WishDisplay = memo(function WishDisplay({ wish, charMap, weaponMap }) {
  const banners = wish.banners || []
  const typeLabel = BANNER_TYPES[wish.banner_type] || ''

  if (banners.length === 0) {
    return (
      <div className="rounded-lg border border-surface-700 bg-surface-800/30 px-3 py-2">
        <div className="flex items-center gap-2 flex-wrap">
          {typeLabel && (
            <span className="text-[9px] text-surface-500 bg-surface-700/50 px-1.5 py-0.5 rounded flex-shrink-0">{typeLabel}</span>
          )}
          <span className="text-sm text-surface-300">{wish.name_zh || `祈愿 #${wish.id}`}</span>
        </div>
      </div>
    )
  }

  return (
    <div className="rounded-lg border border-surface-700 bg-surface-800/30 overflow-hidden min-w-0">
      {/* Wish header: type badge */}
      <div className="flex items-center gap-1.5 px-2 py-1 border-b border-surface-700/30">
        {typeLabel && (
          <span className="text-[8px] text-surface-500 bg-surface-700/50 px-1.5 py-0.5 rounded flex-shrink-0">{typeLabel}</span>
        )}
      </div>
      <div className="p-1.5 space-y-1.5">
        {banners.map(banner => {
          const charItems = (banner.items || []).filter(i => i.item_type === 'character')
          const weaponItems = (banner.items || []).filter(i => i.item_type === 'weapon')
          const hasContent = charItems.length > 0 || weaponItems.length > 0

          return (
            <div key={banner.id}>
              <div className="space-y-1.5">
                {charItems.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {charItems.map(item => (
                      <ItemThumb key={item.id} item={item} charMap={charMap} weaponMap={weaponMap} compact />
                    ))}
                  </div>
                )}
                {weaponItems.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {weaponItems.map(item => (
                      <ItemThumb key={item.id} item={item} charMap={charMap} weaponMap={weaponMap} compact />
                    ))}
                  </div>
                )}
                {!hasContent && (
                  <p className="text-xs text-surface-600 text-center">暂无内容</p>
                )}
              </div>
              {banner.name_zh && (
                <p className="text-[10px] font-medium text-surface-500 text-center mt-1.5 truncate">{banner.name_zh}</p>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
})

// ── Edit form ──
function EditForm({
  formVersion, setFormVersion, formTags, addFormTag, updateFormTag, removeFormTag, moveFormTag,
  formAdditions, toggleFormItem, removeFormItem, moveFormItem,
  charOptions, weaponOptions, artifactOptions, materialOptions, wishOptions, outfitOptions, gameDataOptions,
  charMap, weaponMap, artifactMap, materialMap, wishMap, outfitMap, gameDataMap, readImage,
  formVersionImages, setFormVersionImages,
}) {
  const { importImage } = useDb()
  const [dragOver, setDragOver] = useState(false)
  const [activeTab, setActiveTab] = useState('character')
  const [searchText, setSearchText] = useState('')

  const TABS = [
    { key: 'character', label: '角色' },
    { key: 'weapon', label: '武器' },
    { key: 'artifact', label: '圣遗物' },
    { key: 'outfit', label: '衣装' },
    { key: 'material', label: '物品' },
    { key: 'game_data', label: '数据' },
    { key: 'wish', label: '祈愿' },
  ]

  const optionsMap = {
    character: charOptions,
    weapon: weaponOptions,
    artifact: artifactOptions,
    outfit: outfitOptions,
    material: materialOptions,
    game_data: gameDataOptions,
    wish: wishOptions,
  }

  const nameMap = {
    character: charMap,
    weapon: weaponMap,
    artifact: artifactMap,
    outfit: outfitMap,
    material: materialMap,
    game_data: gameDataMap,
    wish: wishMap,
  }

  const selectedIds = formAdditions[activeTab] || []
  const options = optionsMap[activeTab] || []

  // Filter unselected by search
  const searchLower = searchText.toLowerCase().trim()
  const unselectedOptions = options.filter(o => {
    if (selectedIds.includes(o.value)) return false
    if (searchLower && !o.label.toLowerCase().includes(searchLower)) return false
    return true
  })

  // Split into selected (shown at top)
  const selectedItems = selectedIds.map(id => {
    const opt = options.find(o => o.value === id)
    return opt || { value: id, label: (nameMap[activeTab]?.[id]?.name_zh || `ID:${id}`), image: null }
  })

  // For wish tab: sort selected by banner_type order
  const sortedSelectedItems = activeTab === 'wish'
    ? [...selectedItems].sort((a, b) => {
        const ai = BANNER_TYPE_ORDER.indexOf(a.banner_type)
        const bi = BANNER_TYPE_ORDER.indexOf(b.banner_type)
        if (ai !== bi) return ai - bi
        return selectedIds.indexOf(a.value) - selectedIds.indexOf(b.value)
      })
    : selectedItems

  // For wish tab: group unselected by banner_type with labels
  const groupedUnselected = activeTab === 'wish'
    ? BANNER_TYPE_ORDER.map(type => ({
        label: BANNER_TYPES[type],
        items: unselectedOptions.filter(o => o.banner_type === type),
      })).filter(g => g.items.length > 0)
    : null

  function handleSelect(id) {
    toggleFormItem(activeTab, id)
  }

  function handleDragStart(e, idx) {
    e.dataTransfer.setData('text/plain', String(idx))
  }

  function handleDragOver(e) {
    e.preventDefault()
  }

  function handleDrop(e, toIdx) {
    e.preventDefault()
    const fromIdx = parseInt(e.dataTransfer.getData('text/plain'))
    if (!isNaN(fromIdx) && fromIdx !== toIdx) {
      moveFormItem(activeTab, fromIdx, toIdx)
    }
  }

  return (
    <div className="space-y-4">
      {/* Version */}
      <FormInput
        label="版本号"
        value={formVersion}
        onChange={setFormVersion}
        placeholder="例如：5.7"
      />

      {/* Version images */}
      <FormField label="版本图">
        <div className="space-y-3">
          {/* Image list */}
          {formVersionImages.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {formVersionImages.map((file, idx) => (
                <div key={idx} className="relative">
                  <ThumbPreview file={file} readImage={readImage} />
                  <button
                    onClick={() => setFormVersionImages(prev => prev.filter((_, i) => i !== idx))}
                    className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-red-500 text-white flex items-center justify-center"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
          {/* Import: button + drag-drop zone */}
          <div
            className={`flex items-center gap-3 p-3 rounded-lg border-2 border-dashed transition-colors ${
              dragOver ? 'border-primary-500 bg-primary-500/10' : 'border-surface-600 bg-surface-800/30'
            }`}
            onDragOver={e => { e.preventDefault(); setDragOver(true) }}
            onDragLeave={() => setDragOver(false)}
            onDrop={async e => {
              e.preventDefault()
              setDragOver(false)
              const files = e.dataTransfer.files
              let srcPath = null
              if (files && files.length > 0) {
                srcPath = files[0].path
              } else {
                // fallback: 从 text/plain 获取文件路径（支持资源面板拖来的文件）
                srcPath = e.dataTransfer?.getData('text/plain') || null
              }
              if (srcPath) {
                const result = await window.electronAPI?.importImageFile(srcPath)
                if (result?.success && result.filename) {
                  setFormVersionImages(prev => [...prev, result.filename])
                }
              }
            }}
          >
            <ImagePlus className="w-5 h-5 text-surface-400 flex-shrink-0" />
            <div className="flex-1">
              <p className="text-xs text-surface-300">{dragOver ? '释放以导入' : '拖放图片到此处，或点击按钮导入'}</p>
              <p className="text-[10px] text-surface-500 mt-0.5">
                已添加 {formVersionImages.length} 张。版本图在条目背景显示（随机一张），点击版本号可浏览全部
              </p>
            </div>
            <button
              onClick={async () => {
                const filename = await importImage()
                if (filename) setFormVersionImages(prev => [...prev, filename])
              }}
              className="px-3 py-1.5 rounded-lg text-xs bg-surface-700 hover:bg-surface-600 text-surface-300 transition-colors flex-shrink-0"
            >
              导入图片
            </button>
          </div>
        </div>
      </FormField>

      {/* Tags */}
      <FormField label="版本标签">
        <div className="space-y-2">
          {formTags.map((t, idx) => (
            <div
              key={t.id}
              draggable
              onDragStart={e => e.dataTransfer.setData('text/plain', String(idx))}
              onDragOver={e => e.preventDefault()}
              onDrop={e => {
                e.preventDefault()
                const fromIdx = parseInt(e.dataTransfer.getData('text/plain'))
                if (!isNaN(fromIdx) && fromIdx !== idx) moveFormTag(fromIdx, idx)
              }}
              className="flex items-center gap-2"
            >
              <GripVertical className="w-3 h-3 text-surface-600 flex-shrink-0 cursor-grab" />
              <input
                type="text"
                value={t.tag}
                onChange={e => updateFormTag(idx, 'tag', e.target.value)}
                placeholder="标签文字"
                className="flex-1 px-3 py-1.5 bg-surface-800 border border-surface-600 rounded-lg text-sm text-white placeholder-surface-500 focus:outline-none focus:border-primary-500 transition-colors"
              />
              {/* Color presets */}
              <div className="flex gap-1">
                {PRESET_COLORS.map(c => (
                  <button
                    key={c}
                    onClick={() => updateFormTag(idx, 'color', c)}
                    className={`w-5 h-5 rounded-full border-2 transition-all ${t.color === c ? 'border-white scale-110' : 'border-transparent hover:scale-105'}`}
                    style={{ backgroundColor: c }}
                    title={c}
                  />
                ))}
              </div>
              <input
                type="text"
                value={t.color}
                onChange={e => updateFormTag(idx, 'color', e.target.value)}
                placeholder="#6366f1"
                className="w-20 px-2 py-1.5 bg-surface-800 border border-surface-600 rounded-lg text-xs text-white placeholder-surface-500 focus:outline-none focus:border-primary-500 font-mono transition-colors"
              />
              <button
                onClick={() => removeFormTag(idx)}
                className="p-1.5 rounded text-surface-500 hover:text-red-400 hover:bg-red-500/10 transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
          <button
            onClick={addFormTag}
            className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-surface-800 hover:bg-surface-700 text-surface-400 hover:text-white text-xs transition-colors"
          >
            <Plus className="w-3 h-3" />
            添加标签
          </button>
        </div>
      </FormField>

      {/* Content tabs */}
      <FormField label="新增内容">
        {/* Tab bar */}
        <div className="flex gap-1 mb-3">
          {TABS.map(tab => {
            const count = (formAdditions[tab.key] || []).length
            return (
              <button
                key={tab.key}
                onClick={() => { setActiveTab(tab.key); setSearchText('') }}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors
                  ${activeTab === tab.key
                    ? 'bg-primary-500/20 text-primary-400'
                    : 'bg-surface-800 text-surface-400 hover:text-white'
                  }`}
              >
                {tab.label}{count > 0 && ` (${count})`}
              </button>
            )
          })}
        </div>

        {/* Selected items (draggable) */}
        {sortedSelectedItems.length > 0 && (
          <div className="space-y-1 mb-3">
            <div className="text-[10px] text-surface-500 mb-1">已选择（可拖拽排序）：</div>
            {sortedSelectedItems.map((item, idx) => (
              <div
                key={item.value}
                draggable
                onDragStart={e => handleDragStart(e, idx)}
                onDragOver={handleDragOver}
                onDrop={e => handleDrop(e, idx)}
                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-surface-800 border border-surface-700 cursor-grab active:cursor-grabbing"
              >
                <GripVertical className="w-3 h-3 text-surface-600 flex-shrink-0" />
                <ThumbPreview file={item.image} readImage={readImage} />
                <span className="text-sm text-white flex-1 truncate">{item.label}</span>
                <button
                  onClick={() => removeFormItem(activeTab, item.value)}
                  className="p-1 rounded text-surface-500 hover:text-red-400 transition-colors"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Search */}
        <div className="flex items-center bg-surface-800 border border-surface-600 rounded-lg focus-within:border-primary-500 focus-within:ring-1 focus-within:ring-primary-500/20 transition-colors mb-2">
          <Search className="w-3.5 h-3.5 text-surface-500 ml-2.5 flex-shrink-0" />
          <input
            type="text"
            value={searchText}
            onChange={e => setSearchText(e.target.value)}
            placeholder={`搜索${TABS.find(t => t.key === activeTab)?.label || ''}...`}
            className="flex-1 px-2 py-2 bg-transparent text-sm text-white placeholder-surface-500 focus:outline-none"
          />
        </div>

        {/* Options list — matching WishesPage ThumbOption pattern */}
        <div className="max-h-48 overflow-y-auto border border-surface-700 rounded-lg">
          {activeTab === 'wish' ? (
            groupedUnselected.length === 0 ? (
              <p className="px-2 py-3 text-xs text-surface-500 text-center">没有更多可选项目</p>
            ) : (
              groupedUnselected.map(group => (
                <div key={group.label}>
                  <div className="px-2 py-1 text-[10px] text-surface-500 bg-surface-850/50 border-b border-surface-700">
                    {group.label}
                  </div>
                  {group.items.map(opt => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => handleSelect(opt.value)}
                      className="w-full flex items-center gap-2 px-2 py-1.5 hover:bg-surface-600 transition-colors text-left"
                    >
                      <ThumbPreview file={opt.image} readImage={readImage} />
                      <span className="text-xs text-white truncate">{opt.label}</span>
                      <Plus className="w-3 h-3 text-surface-600 ml-auto flex-shrink-0" />
                    </button>
                  ))}
                </div>
              ))
            )
          ) : (
            unselectedOptions.length === 0 ? (
              <p className="px-2 py-3 text-xs text-surface-500 text-center">没有更多可选项目</p>
            ) : (
              unselectedOptions.map(opt => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => handleSelect(opt.value)}
                  className="w-full flex items-center gap-2 px-2 py-1.5 hover:bg-surface-600 transition-colors text-left"
                >
                  <ThumbPreview file={opt.image} readImage={readImage} />
                  <span className="text-xs text-white truncate">{opt.label}</span>
                  <Plus className="w-3 h-3 text-surface-600 ml-auto flex-shrink-0" />
                </button>
              ))
            )
          )}
        </div>
      </FormField>
    </div>
  )
}

// ── Thumb Preview (matching WishesPage pattern, with stable readImage ref) ──
function ThumbPreview({ file, readImage }) {
  const [src, setSrc] = useState(null)
  const readImageRef = useRef(readImage)
  readImageRef.current = readImage

  useEffect(() => {
    if (!file) { setSrc(null); return }
    let cancelled = false
    readImageRef.current(file).then(data => { if (!cancelled) setSrc(data) })
    return () => { cancelled = true }
  }, [file])

  if (!src) return <div className="w-6 h-6 rounded bg-surface-600 flex-shrink-0 pointer-events-none" />
  return <img src={src} alt="" draggable={false} className="w-6 h-6 rounded object-cover flex-shrink-0 pointer-events-none" />
}
