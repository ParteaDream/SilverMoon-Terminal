import { useState, useEffect, useRef, useMemo, memo, useCallback } from 'react'
import { useLocation } from 'react-router-dom'
import { useDb } from '../context/DbContext'
import { useNav } from '../context/NavContext'
import { useTerminal } from '../context/TerminalContext'
import { loadPageStateSync } from '../utils/pageStateStore'
import { useScrollMemory } from '../hooks/useScrollMemory'
import { getScroller } from '../utils/scrollMemory.mjs'
import { useImageDrag } from '../hooks/useImageDrag'
import { useLazyImage, bumpLazyRevision } from '../hooks/useLazyImage'
import { gridCols, useElementColumns, EL_COLS_VAR } from '../hooks/useElementWidth'
import useGallerySize, { useGalleryWheel } from '../hooks/useGallerySize'
import GallerySizeControl from '../components/GallerySizeControl'
import DataTable, { useSortFilter, SortBar, FilterBar } from '../components/DataTable'
import SearchBar from '../components/SearchBar'
import EditModal, { FormInput, FormSelect, ImagePicker } from '../components/EditModal'
import { Plus, LayoutList, LayoutGrid, Sword, MapPin, Trash2, ArrowUpDown, Share2 } from 'lucide-react'
import { ELEM_ID_TO_NAME, ELEM_ID_TO_SETTINGS_INDEX, PRESET_COLORS } from '../utils/colorMarkup'
import { useAppearanceEffects } from '../hooks/useAppearanceEffects'
import { startCardOpen } from '../components/CardOpenTransition'
import { useShareCard } from '../components/ShareCard'
import { buildCharacterShareSpec } from '../utils/shareCardSpecs.mjs'
import { liquidGlassAttrs } from '../components/LiquidGlass'

// ═════════════════════════════════════════════════════════════════
// 元素配色（角色卡底色）—— 来源唯一：**设置 → 颜色 → 元素配色**
//
// 口径：卡片用的每一个颜色都由那一个色值推出来，不再自带色相：
//   · 立绘区渐变 = 该色的不同浓度（往主题底色上叠），越往下越淡 → 有渐变、不抢立绘
//   · 信息条     = 该色的**纯色块**（不透明），名字/称号落在上面
//   · 上缘细线 / 边框 = 该色的高浓度版本
// 以前这里写死了 Tailwind 的 red-900 / teal-400 / cyan-200 等自带色相，深浅也是我拍的，
// 结果比用户自己配的元素色艳得多（用户反馈"太艳"）—— 已全部换成下面的推导。
//
// ⚠️ 用户可能配浅色（默认那套就是浅色），也可能配深色：纯色块上的文字颜色按相对亮度
//    自动切换（浅底配深字、深底配白字），不要写死白色。
// ═════════════════════════════════════════════════════════════════

/** '#RRGGBB' / '#RGB' → [r,g,b]；解析不出来返回 null（调用方回落到无元素色的样式） */
function parseHexColor(hex) {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(String(hex || '').trim())
  if (!m) return null
  const h = m[1].length === 3 ? m[1].split('').map(c => c + c).join('') : m[1]
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]
}

/**
 * 信息条（写字的那块）的目标明度 —— 元素色先被压到"相对亮度 ≈ 这个值"再铺上去。
 *
 * 为什么不是固定压暗系数：设置里的元素配色通常偏浅（默认那套 #B1FCFE / #B7F3CE …
 * 都是浅色），同样压 45%，浅的（冰）还是比深的（火）亮一截，白字在冰底上只有 3.7:1。
 * 按目标明度反解系数，七种元素的色块**深浅一致**、白字对比度都够（≈5.5:1），
 * 彼此只差色相 —— 网格排在一起也整齐。
 *
 * 用户反馈："显示文字的部分颜色太亮了，需要暗一点" —— 就是这条。
 * 想更亮/更暗只改这一个数：0.20 偏亮，0.10 更沉。
 */
const SOLID_LUMINANCE = 0.14

/** 元素色 → 一张卡要用的全部颜色（全部由它推导，见上面的口径） */
export function elementCardColors(hex) {
  const rgb = parseHexColor(hex)
  if (!rgb) return null
  const [r, g, b] = rgb
  const rgba = a => `rgba(${r}, ${g}, ${b}, ${a})`
  // 往黑里压到目标明度（只降明度，不动色相）—— 二分反解系数
  const lin = v => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }
  const lumOf = k => 0.2126 * lin(r * k) + 0.7152 * lin(g * k) + 0.0722 * lin(b * k)
  let lo = 0.05, hi = 1
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2
    if (lumOf(mid) > SOLID_LUMINANCE) hi = mid; else lo = mid
  }
  const k = (lo + hi) / 2
  const triplet = [r, g, b].map(v => Math.round(v * k))
  const solid = `rgb(${triplet.join(', ')})`
  const lum = lumOf(k)
  return {
    hex,
    /** 立绘区：三档浓度，顶亮底淡 */
    art: `linear-gradient(to bottom, ${rgba(0.34)}, ${rgba(0.24)} 46%, ${rgba(0.16)})`,
    /**
     * 立绘区（液态玻璃版）：浓度再压一档 —— 底色那层在这个模式下是**半透明**的
     * （见 index.css 的 .lg-art-base），元素色要让位给背后透出来的页面底色，
     * 否则玻璃只剩一层厚色块，「透」的感觉就没了。
     */
    /**
     * 立绘区（液态玻璃版）：只把**原色**交给 CSS，由 .lg-art-base 自己拼两层
     * （上面元素色 + 下面压暗底）。不能在这里直接给 backgroundImage ——
     * 内联样式会盖掉类里的那层压暗底，卡片就会被背后的光晕冲成粉彩色，
     * 元素色（卡片的身份色）也就认不出来了。
     */
    rgbTriplet: `${r} ${g} ${b}`,
    /** 信息条：该色压到目标明度后的纯色块（不透明、无渐变） */
    solid,
    /** 同一块色的 RGB 三元组（空格分隔）—— 玻璃信息条要拿它拼半透明色，见 index.css 的 .lg-bar */
    solidTriplet: triplet.join(' '),
    /** 元素色淡光（卡片打开动画的开屏界面拿它当中心光晕） */
    glow: rgba(0.32),
    /** 纯色块偏浅时用深色字，否则白字 */
    onSolidClass: lum > 0.55
      ? { name: 'text-black/85', id: 'text-black/45', title: 'text-black/65', meta: 'text-black/60', date: 'text-black/50' }
      : { name: 'text-white', id: 'text-white/40', title: 'text-white/60', meta: 'text-white/55', date: 'text-white/45' },
    /** 边框 / 上缘细线 */
    border: rgba(0.5),
    hairline: rgba(0.75),
  }
}

const ELEMENT_NAMES = {
  1: '火', 2: '水', 3: '风', 4: '雷', 5: '草', 6: '冰', 7: '岩'
}
const RARITY_STARS = { 4: '★★★★', 5: '★★★★★' }

/** 元素图标组件：优先使用 settings 中配置的图标图片，回退到彩色文字 */
function ElementIcon({ elId, className = 'w-4 h-4', elemIcons, color }) {
  const settingsIdx = ELEM_ID_TO_SETTINGS_INDEX[elId]
  const name = ELEMENT_NAMES[elId] || ''
  const iconSrc = elemIcons?.[settingsIdx]
  if (iconSrc) {
    return <img src={iconSrc} alt={name} className={`${className} object-contain`} title={name} />
  }
  // 回退：带颜色的字符
  return <span className={`${className} inline-flex items-center justify-center rounded text-[10px] font-bold bg-surface-800`}
    style={color ? { '--ink': color } : undefined} {...(color ? { 'data-ink': '' } : {})}
    title={name}>{name}</span>
}

// 模块级数据缓存 — 返回列表时命中缓存避免重新查询 SQLite，增删改时失效
let _cachedCharsRaw = null
function _invalidateCharsCache() { _cachedCharsRaw = null }

export default function CharactersPage() {
  const { query, readImage } = useDb()
  const { push } = useNav()
  const { launchTrainCalc } = useTerminal()
  const location = useLocation()
  const share = useShareCard()
  const [characters, setCharacters] = useState([])
  const [contextMenu, setContextMenu] = useState(null)
  const [elements, setElements] = useState([])
  const [weaponTypes, setWeaponTypes] = useState([])
  const [regions, setRegions] = useState([])
  const [elemIcons, setElemIcons] = useState([]) // 7个元素图标(base64)，索引对应 settings 顺序
  const [elemColors, setElemColors] = useState([]) // 7个元素配色(hex)，同一顺序（设置 → 颜色 → 元素配色）

  // ── 同步初始化：仅 viewMode 从缓存恢复 ──
  const initViewMode = loadPageStateSync('characters')?.state?.viewMode
  const [search, setSearch] = useState('')
  const [viewMode, setViewMode] = useState(() => {
    if (initViewMode) return initViewMode
    try {
      const defs = JSON.parse(localStorage.getItem('default_view_mode') || '{}')
      if (defs.characters) return defs.characters
    } catch (_) {}
    return 'gallery'
  })
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState({})
  const [saving, setSaving] = useState(false)
  const [selected, setSelected] = useState(new Set())
  const [selectedElements, setSelectedElements] = useState(new Set())

  // ── 滚动位置记忆 ──
  // 状态字段随滚动一起落盘；返回列表时按「内容锚点」精确还原（见 utils/scrollMemory.mjs）。
  // 恢复期间 restoring 为 true，页面保持透明，避免看到从顶部跳下来的过程。
  // stateRef 的实际内容在 useSortFilter 之后填充。
  const stateRef = useRef({})
  const { restoring, readSaved, restore, saveNow, shouldRestore } = useScrollMemory('characters', {
    getState: () => stateRef.current,
  })

  // ── 挂载：返回则恢复（状态 + 滚动位置），从侧栏进入则置顶 ──
  useEffect(() => {
    if (!shouldRestore()) {
      const main = getScroller()
      if (main) main.scrollTop = 0
      try {
        const defs = JSON.parse(localStorage.getItem('default_view_mode') || '{}')
        if (defs.characters) setViewMode(defs.characters)
      } catch (_) {}
      loadData()
      return undefined
    }
    let cancelled = false
    ;(async () => {
      // 从详情页返回，模块缓存可能已过期，强制刷新
      _invalidateCharsCache()
      const saved = readSaved()
      const st = saved && saved.state
      if (st) {
        if (st.viewMode) setViewMode(st.viewMode)
        if (st.search) setSearch(st.search)
        if (st.sortKeys?.length) setSortKeys(st.sortKeys)
        if (st.filters) Object.entries(st.filters).forEach(([k, v]) => setFilter(k, v))
        if (st.selectedElements?.length) setSelectedElements(new Set(st.selectedElements))
      }
      await loadData()
      if (cancelled) return
      await restore(saved && saved.snapshot)
    })()
    return () => { cancelled = true }
  }, [])

  async function loadData() {
    if (_cachedCharsRaw) {
      setCharacters(_cachedCharsRaw.characters)
      setElements(_cachedCharsRaw.elements)
      setWeaponTypes(_cachedCharsRaw.weaponTypes)
      setRegions(_cachedCharsRaw.regions)
      if (_cachedCharsRaw.elemIcons) setElemIcons(_cachedCharsRaw.elemIcons)
      if (_cachedCharsRaw.elemColors) setElemColors(_cachedCharsRaw.elemColors)
      return
    }
    try {
      const [chars, elems, wtypes, regs, fits, settingsRes] = await Promise.all([
        query('SELECT * FROM characters ORDER BY id'),
        query('SELECT * FROM elements'),
        query('SELECT * FROM weapon_types'),
        query('SELECT * FROM regions ORDER BY sort_order, id'),
        query('SELECT id, character_id, avatar_image FROM character_outfits WHERE avatar_image IS NOT NULL AND avatar_image != \'\''),
        query("SELECT value FROM settings WHERE key = 'element_colors'"),
      ])
      // 构建 char_id → active outfit avatar 映射
      const outfitAvatarMap = {}
      const charsData = chars.data || []
      const fitsData = fits.data || []

      // 从 user.json 读取 outfit 选择（回退用）
      let outfitSelections = {}
      try {
        const uRes = await window.electronAPI?.getUserConfig()
        if (uRes?.success && uRes.config?.outfitSelections) {
          outfitSelections = uRes.config.outfitSelections
        }
      } catch (_) {}

      for (const c of charsData) {
        const outfitId = outfitSelections[c.id]
        if (outfitId) {
          const fit = fitsData.find(f => f.id === outfitId)
          if (fit?.avatar_image) outfitAvatarMap[c.id] = fit.avatar_image
        }
      }
      // 附加 displayCardArt 计算属性
      for (const c of charsData) {
        c._displayCardArt = outfitAvatarMap[c.id] || c.card_art
      }
      _cachedCharsRaw = {
        characters: charsData,
        elements: elems.data || [],
        weaponTypes: wtypes.data || [],
        regions: regs.data || [],
        elemIcons: null,
        elemColors: null,
      }
      setCharacters(charsData)
      setElements(elems.data || [])
      setWeaponTypes(wtypes.data || [])
      setRegions(regs.data || [])

      // 收集卡片立绘用于预加载
      const cardArts = [], charsData2 = chars.data || []
      for (const c of charsData2) {
        if (c._displayCardArt) cardArts.push(c._displayCardArt)
        else if (c.splash_art) cardArts.push(c.splash_art)
      }
      // 预热首屏可见卡片（去重，按缩略尺寸加载），其余交给懒加载按需触发。
      // 尺寸必须与 CardImage 的 useLazyImage(fn, 512) 一致，否则缓存键不同
      // （w400 vs w512），预热的 30 次 IPC 全部作废、还会排在正式请求前面。
      const warmBatch = [...new Set(cardArts)].slice(0, 30)
      for (const fn of warmBatch) readImage(fn, 512)
      try {
        const raw = settingsRes.data?.[0]?.value
        if (raw) {
          const arr = JSON.parse(raw)
          const palette = arr.slice(0, 7).map(item => item?.color || null)
          _cachedCharsRaw.elemColors = palette
          setElemColors(palette)
          const icons = []
          const loaded = await Promise.all(arr.slice(0, 7).map(async (item) => {
            if (item.icon) {
              try {
                const res = await readImage(item.icon)
                return res || null
              } catch (_) { return null }
            }
            return null
          }))
          _cachedCharsRaw.elemIcons = loaded
          setElemIcons(loaded)
        }
      } catch (_) {}
    } catch (e) {
      console.error('Failed to load characters:', e)
    }
  }

  // push 的引用会随 location 变化，作为 useCallback 依赖会让卡片 memo 失效；
  // 用 ref 保存最新实现，保证 navigateToDetail 引用长期稳定。
  const pushRef = useRef(push)
  pushRef.current = push

  const navigateToDetail = useCallback((id) => {
    saveNow({ lock: true })
    pushRef.current(`/characters/${id}`)
  }, [saveNow])
  // 稳定引用：GalleryCard 带 memo，每次渲染新建箭头函数会让 memo 完全失效，
  // 于是任意状态变化（搜索输入、右键菜单开合）都会重渲染全部 ~124 张卡片。
  const handleCardContextMenu = useCallback((e, c) => {
    setContextMenu({ x: e.clientX, y: e.clientY, char: c })
  }, [])

  /** 列表右键「分享」：按详情页同一套数据源补齐天赋/命座/素材/效果/衣装，再打开分享卡 */
  async function shareCharacterFromCard(c) {
    if (!c) return
    try {
      const [talents, constellations, outfits, effects, ascMats, talentMats] = await Promise.all([
        query('SELECT * FROM character_talents WHERE character_id = ? ORDER BY sort_order, type', [c.id]).catch(() => ({ data: [] })),
        query('SELECT * FROM character_constellations WHERE character_id = ? ORDER BY level', [c.id]).catch(() => ({ data: [] })),
        query('SELECT * FROM character_outfits WHERE character_id = ?', [c.id]).catch(() => ({ data: [] })),
        query('SELECT * FROM character_related_effects WHERE character_id = ? ORDER BY sort_order, id', [c.id]).catch(() => ({ data: [] })),
        query(
          `SELECT cam.*, m.name_zh AS material_name, m.type AS material_type, m.rarity, m.image
           FROM character_ascension_materials cam
           JOIN materials m ON cam.material_id = m.id
           WHERE cam.character_id = ?`, [c.id]
        ).catch(() => ({ data: [] })),
        query(
          `SELECT ctm.*, m.name_zh AS material_name, m.type AS material_type, m.rarity, m.image
           FROM character_talent_materials ctm
           JOIN materials m ON ctm.material_id = m.id
           WHERE ctm.character_id = ?`, [c.id]
        ).catch(() => ({ data: [] })),
      ])
      share.open({
        title: '分享角色',
        subtitle: [c.name_zh, c.title_zh].filter(Boolean).join(' · '),
        buildSpec: () => buildCharacterShareSpec({
          character: c,
          elements,
          weaponTypes,
          regions,
          talents: talents.data || [],
          constellations: constellations.data || [],
          ascMats: ascMats.data || [],
          talentMats: talentMats.data || [],
          relatedEffects: effects.data || [],
          outfits: outfits.data || [],
        }),
      })
    } catch (e) {
      alert('读取角色资料失败：' + (e?.message || '未知错误'))
    }
  }

  function openAdd() {
    setEditing(null)
    setForm({ id: 0, rarity: 5 })
    setModalOpen(true)
  }

  function openEdit(row) {
    setEditing(row)
    setForm({ ...row })
    setModalOpen(true)
  }

  async function handleSave() {
    if (saving) return
    setSaving(true)
    try {
      if (editing) {
        const newId = Number(form.id)
        const oldId = editing.id
        if (newId !== oldId) {
          const dup = await query('SELECT COUNT(*) as cnt FROM characters WHERE id = ?', [newId])
          if (dup.data?.[0]?.cnt > 0) { alert(`ID ${newId} 已存在，请使用其他 ID`); setSaving(false); return }
          // 关闭外键检查以允许级联修改 ID
          await query('PRAGMA foreign_keys = OFF')
          try {
            await query('UPDATE character_constellations SET character_id = ? WHERE character_id = ?', [newId, oldId])
            await query('UPDATE character_talents SET character_id = ? WHERE character_id = ?', [newId, oldId])
            await query('UPDATE character_outfits SET character_id = ? WHERE character_id = ?', [newId, oldId])
            await query('UPDATE character_stories SET character_id = ? WHERE character_id = ?', [newId, oldId])
          await query('UPDATE character_voices SET character_id = ? WHERE character_id = ?', [newId, oldId])
            await query('UPDATE character_ascension_materials SET character_id = ? WHERE character_id = ?', [newId, oldId])
            await query('UPDATE character_talent_materials SET character_id = ? WHERE character_id = ?', [newId, oldId])
          } finally {
            await query('PRAGMA foreign_keys = ON')
          }
        }
        const keys = Object.keys(form)
        const sets = keys.map(k => `${k} = ?`).join(', ')
        await query(`UPDATE characters SET ${sets} WHERE id = ?`, [...keys.map(k => form[k]), oldId])
      } else {
        const newId = Number(form.id)
        const dup = await query('SELECT COUNT(*) as cnt FROM characters WHERE id = ?', [newId])
        if (dup.data?.[0]?.cnt > 0) { alert(`ID ${newId} 已存在，请使用其他 ID`); setSaving(false); return }
        const keys = Object.keys(form)
        await query(
          `INSERT INTO characters (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`,
          keys.map(k => form[k])
        )
      }
      setModalOpen(false)
      _invalidateCharsCache(); loadData()
    } catch (e) {
      console.error('Save failed:', e)
      alert('保存失败: ' + (e.message || '未知错误'))
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(row) {
    if (!confirm(`确定删除角色「${row.name_zh}」？`)) return
    await query('DELETE FROM characters WHERE id = ?', [row.id])
    _invalidateCharsCache(); loadData()
  }

  function toggleSelect(id) {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  function toggleSelectAll() {
    const ids = processed.map(r => r.id)
    if (ids.every(id => selected.has(id))) {
      setSelected(new Set())
    } else {
      setSelected(new Set(ids))
    }
  }

  async function handleBulkDelete() {
    if (selected.size === 0) return
    if (!confirm(`确定删除选中的 ${selected.size} 个角色？此操作不可撤销。`)) return
    const ids = [...selected]
    await query(`DELETE FROM characters WHERE id IN (${ids.map(() => '?').join(',')})`, ids)
    setSelected(new Set())
    _invalidateCharsCache(); loadData()
  }

  // 同步选中角色到 DevToolbar
  useEffect(() => {
    const selectedData = characters.filter(c => selected.has(c.id))
    window.dispatchEvent(new CustomEvent('devtoolbar-selection', { detail: selectedData }))
  }, [selected, characters])

  // 元素筛选和搜索
  // 记忆化：避免每次渲染生成新数组导致 processed 重算 + 全量卡片重渲染
  const filtered = useMemo(() => characters.filter(c => {
    // 元素多选筛选
    if (selectedElements.size > 0 && !selectedElements.has(c.element_id)) return false
    // 搜索
    return !search || c.name_zh.includes(search) || (c.name_en || '').toLowerCase().includes(search.toLowerCase())
  }), [characters, search, selectedElements])

  // 元素 id → 「设置 → 颜色」里的元素配色（没读到设置时回落到同位的默认色）
  const elemColorOf = useCallback((elId) => {
    const idx = ELEM_ID_TO_SETTINGS_INDEX[elId]
    if (idx == null) return null
    return elemColors[idx] || PRESET_COLORS[idx]?.color || null
  }, [elemColors])

  // 表格列定义 — useMemo 固定引用（依赖 weaponTypes/regions/elemIcons），避免每次渲染全量重排
  const columns = useMemo(() => [
    {
      key: 'image', label: '', width: '64px', minWidth: '64px',
      render: row => <CharThumb filename={row._displayCardArt || row.splash_art} />,
    },
    {
      key: 'id', label: 'ID',
      render: row => <span className="text-surface-500 font-mono text-xs">{row.id}</span>,
      width: '50px',
    },
    {
      key: 'rarity', label: '稀有度',
      render: row => <span className={row.rarity === 5 ? 'text-accent-gold font-medium' : 'text-purple-400'}>{RARITY_STARS[row.rarity] || row.rarity}</span>,
      width: '100px',
      filterType: 'select', filterOptions: [4, 5], filterLabel: v => RARITY_STARS[v] || v,
    },
    {
      key: 'name_zh', label: '名称',
      render: row => (
        <div className="flex items-center gap-2 cursor-pointer" onClick={e => { e.stopPropagation(); navigateToDetail(row.id) }}>
          <span className="font-medium text-white hover:text-primary-400 transition-colors whitespace-nowrap">{row.name_zh}</span>
          {row.title_zh && <span className="text-xs text-surface-500 whitespace-nowrap">{row.title_zh}</span>}
        </div>
      ),
      filterType: 'text',
      minWidth: '220px',
    },
    {
      key: 'element_id', label: '',
      render: row => (
        <ElementIcon elId={row.element_id} className="w-5 h-5" elemIcons={elemIcons} />
      ),
      width: '40px',
    },
    {
      key: 'weapon_type_id', label: '武器',
      render: row => {
        const wt = weaponTypes.find(w => w.id === row.weapon_type_id)
        return <span className="text-surface-300">{wt?.name_zh || '-'}</span>
      },
      width: '100px',
      filterType: 'select', filterValue: v => weaponTypes.find(w => w.id === v)?.name_zh || v,
      filterOptions: () => weaponTypes.map(w => ({ value: w.id, label: w.name_zh })),
    },
    {
      key: 'region_id', label: '地区',
      render: row => {
        const r = regions.find(r => r.id === row.region_id)
        return <span className="text-surface-400 text-xs">{r?.name_zh || '-'}</span>
      },
      width: '80px',
      filterType: 'select', filterValue: v => regions.find(r => r.id === v)?.name_zh || v,
      filterOptions: () => regions.map(r => ({ value: r.id, label: r.name_zh })),
    },
    { key: 'birthday', label: '生日', width: '90px', render: row => <span className="text-surface-400 text-xs">{row.birthday || '-'}</span> },
    {
      key: 'release_date', label: '上线时间',
      render: row => <span className="text-surface-400 text-xs">{row.release_date || '-'}</span>,
      width: '100px',
      filterType: 'text',
    },
    {
      key: 'affiliation', label: '所属',
      render: row => <span className="text-surface-400 text-xs">{row.affiliation || '-'}</span>,
      filterType: 'text',
    },
  ], [weaponTypes, regions, elemIcons])

  // Shared sort/filter state for both views
  const {
    sortKeys, setSortKeys, handleSort, removeSort, clearSorts, reorderSorts,
    filters, setFilter, clearFilters,
    showFilters, setShowFilters, filterableCols, filterOptions,
    processed, activeFilterCount,
  } = useSortFilter(filtered, columns)

  // 画廊卡片大小：默认最小格宽 150px（基准库 settings.gallery_card_size 可调）× 本机缩放。
  // 角色页是独立页面（不套 SplitDetail），网格自己观测自己：列数写进网格上的 --el-cols；
  // Ctrl+滚轮也绑在这个网格上（指针在卡片区就缩放）。
  // 图片解码尺寸不跟着缩放走：CardImage 固定 512，与首屏预热用的缓存键一致
  // （见下方 readImage(fn, 512) 的注释），而 512 已经覆盖最大档位下的卡片宽度。
  const gallery = useGallerySize('characters', {
    min: 150, gap: 8, max: 10, minCols: 2, wheel: false,
  })
  const [galleryRef, galleryCols] = useElementColumns(gallery.opts)
  useGalleryWheel(galleryRef, gallery.zoomBy)

  // ── 液态玻璃（设置 → 外观，默认开） ──
  // 只在**画廊视图**生效；固定标准玻璃观感，开关变化才需要重渲染卡片。
  const appearance = useAppearanceEffects()
  const glassCfg = appearance.glass
  const glassOn = glassCfg.enabled && viewMode === 'gallery'
  // 卡片只关心两个开关，保持引用稳定；外观设置变化时不白重渲染 126 张 memo 卡。
  const glassCardOptions = useMemo(
    () => (glassOn ? { bar: glassCfg.bar, dispersion: glassCfg.dispersion } : null),
    [glassOn, glassCfg.bar, glassCfg.dispersion],
  )

  // ── 详情页顶部图片预热 ──
  // 自然模式要先导航、等详情页挂载后才克隆；详情页的图片是 child 里异步 readImage 出来的。
  // 在 pointerdown / click 时用同一个图片队列按 high 预取，详情页组件挂载时命中缓存，
  // 图片就能在 300ms 放大动画结束前就位，而不是铺满后还空一下。
  const prefetchDetailImages = useCallback((char) => {
    if (!char) return
    const files = new Set([
      char._displayCardArt,
      char.card_art,
      char.namecard_art,
    ])
    // 没有头像时才用立绘兜底；立绘在详情页首屏下方，不必为动画提前拉全图。
    if (!char._displayCardArt && !char.card_art) files.add(char.splash_art)
    for (const fn of files) {
      if (fn) readImage(fn, undefined, 'high')
    }
  }, [readImage])

  // ── 卡片打开动画（设置 → 外观，默认开 / 自然模式）──
  const openCfg = appearance.cardOpen
  // memo 化的卡片要求这个引用稳定，否则整屏卡片白重渲染
  const handleCardOpen = useCallback((el, char) => {
    prefetchDetailImages(char)
    if (!openCfg.enabled) { navigateToDetail(char.id); return }
    const pal = elementCardColors(elemColorOf(char.element_id))
    startCardOpen({
      el,
      mode: openCfg.mode,
      // 自然模式等详情页克隆时要认准**这一个**角色（否则会克隆到上一个角色的详情页）
      id: char.id,
      // 开屏界面用的文案与光晕：名字 / 称号走详情页同一份数据，光晕取元素色
      name: char.name_zh,
      title: char.title_zh || '',
      glow: pal ? pal.glow : undefined,
      onNavigate: () => navigateToDetail(char.id),
    })
  }, [openCfg, navigateToDetail, prefetchDetailImages])

  // 排序/筛选变化时通知懒加载图片重新检查视口
  // 排序/筛选变化时通知懒加载图片重新检查视口（挂载时跳过，见 useLazyImage 注释）
  const lazySyncDone = useRef(false)
  useEffect(() => {
    if (!lazySyncDone.current) { lazySyncDone.current = true; return }
    bumpLazyRevision()
  }, [sortKeys, filters])

  // 滚动记忆随附的页面状态
  stateRef.current = { viewMode, search, sortKeys, filters, selectedElements: [...selectedElements] }

  // ── 元素图标按钮 ──
  function toggleElement(elId) {
    setSelectedElements(prev => {
      const next = new Set(prev)
      if (next.has(elId)) next.delete(elId); else next.add(elId)
      return next
    })
  }

  return (
    <div className={`p-6 ${restoring ? 'opacity-0' : 'opacity-100'} transition-opacity duration-100`}>
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">角色</h1>
          <p className="text-xs text-surface-500 mt-0.5">{processed.length} 条记录</p>
        </div>
        <div className="flex items-center gap-2">
          {/* View toggle */}
          <div className="flex items-center rounded-lg bg-surface-800 border border-surface-700 p-0.5">
            <button
              onClick={() => setViewMode('table')}
              className={`p-1.5 rounded-md transition-colors ${viewMode === 'table' ? 'bg-surface-700 text-white' : 'text-surface-400 hover:text-surface-200'}`}
              title="表格视图"
            >
              <LayoutList className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setViewMode('gallery')}
              className={`p-1.5 rounded-md transition-colors ${viewMode === 'gallery' ? 'bg-surface-700 text-white' : 'text-surface-400 hover:text-surface-200'}`}
              title="画廊视图"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
          </div>
          {viewMode === 'gallery' && <GallerySizeControl {...gallery} />}
          <SearchBar value={search} onChange={setSearch} placeholder="搜索角色名称..." />
          <button
            onClick={() => {
              if (sortKeys.length === 0) setSortKeys([{ key: 'id', dir: 'desc' }])
              else setSortKeys(prev => prev.map(s => ({ ...s, dir: s.dir === 'asc' ? 'desc' : 'asc' })))
            }}
            className="flex items-center gap-1 px-2.5 py-2 rounded-lg text-xs flex-shrink-0 text-surface-400"
            title="颠倒排序"
          >
            <ArrowUpDown className="w-3.5 h-3.5" />
          </button>
          {filterableCols.length > 0 && (
            <button
              onClick={() => setShowFilters(!showFilters)}
              className={`flex items-center gap-1 px-2.5 py-2 rounded-lg text-xs transition-colors flex-shrink-0
                ${showFilters || activeFilterCount > 0
                  ? 'bg-primary-500/10 text-primary-400 border border-primary-500/20'
                  : 'text-surface-400 hover:text-surface-200 hover:bg-surface-800'
                }`}
            >
              <FilterButton />
              {activeFilterCount > 0 && (
                <span className="w-4 h-4 rounded-full bg-primary-500 text-[10px] font-bold text-white flex items-center justify-center">
                  {activeFilterCount}
                </span>
              )}
            </button>
          )}
          <button
            onClick={openAdd}
            className="flex items-center gap-1.5 px-3 py-2 bg-primary-600 hover:bg-primary-500
                       rounded-lg text-xs font-medium text-white transition-colors flex-shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />添加
          </button>
          {selected.size > 0 && (
            <button
              onClick={handleBulkDelete}
              className="flex items-center gap-1.5 px-3 py-2 bg-red-600 hover:bg-red-500
                         rounded-lg text-xs font-medium text-white transition-colors flex-shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />删除 ({selected.size})
            </button>
          )}
        </div>
      </div>

      {/* Element filter icons: 7种元素图标多选筛选 */}
      <div className="flex flex-wrap items-center gap-1.5 mb-2.5">
        {[1, 2, 3, 4, 5, 6, 7].map(elId => {
          const active = selectedElements.has(elId)
          return (
            <button
              key={elId}
              onClick={() => toggleElement(elId)}
              title={`筛选${ELEMENT_NAMES[elId]}元素${active ? '（已选择）' : ''}`}
              style={active ? { color: elemColorOf(elId) || undefined } : undefined}
              className={`flex items-center justify-center w-9 h-9 rounded-lg border transition-all duration-150 select-none ${
                active
                  ? 'bg-surface-700 border-current/40 shadow-sm scale-110 ring-1 ring-current/30'
                  : 'text-surface-500 border-surface-700 hover:text-surface-300 hover:border-surface-600'
              }`}
            >
              <ElementIcon elId={elId} className="w-[22px] h-[22px]" elemIcons={elemIcons} color={active ? elemColorOf(elId) : undefined} />
            </button>
          )
        })}
        {selectedElements.size > 0 && (
          <button
            onClick={() => setSelectedElements(new Set())}
            className="ml-1 text-[11px] text-surface-500 hover:text-red-400 transition-colors px-1.5 py-1 rounded"
          >
            清除
          </button>
        )}
      </div>

      {/* Filter bar (shared) */}
      {showFilters && filterableCols.length > 0 && (
        <FilterBar {...{ filterableCols, filters, setFilter, clearFilters, filterOptions, activeFilterCount }} />
      )}

      {/* Sort bar (shared) */}
      <SortBar sortKeys={sortKeys} columns={columns}
        onToggleSort={handleSort} onRemoveSort={removeSort} onClearSorts={clearSorts} onReorderSorts={reorderSorts} />

      {/* Table view */}
      {viewMode === 'table' && (
        <DataTable
          title=""
          columns={columns}
          data={filtered}
          onEdit={null}
          onDelete={null}
          onAdd={null}
          searchBar={null}
          sortKeys={sortKeys}
          handleSort={handleSort}
          removeSort={removeSort}
          clearSorts={clearSorts}
          reorderSorts={reorderSorts}
          filters={filters}
          setFilter={setFilter}
          clearFilters={clearFilters}
          showFilters={showFilters}
          setShowFilters={setShowFilters}
          filterableCols={filterableCols}
          filterOptions={filterOptions}
          processed={processed}
          activeFilterCount={activeFilterCount}
          selectable
          selectedIds={selected}
          onToggleSelect={toggleSelect}
          onToggleSelectAll={toggleSelectAll}
          onRowClick={row => navigateToDetail(row.id)}
          onRowContextMenu={(e, row) => { e.preventDefault(); setContextMenu({ x: e.clientX, y: e.clientY, char: row }) }}
          itemIdKey="id"
        />
      )}

      {/* Gallery view */}
      {viewMode === 'gallery' && (
        <div ref={galleryRef} data-page-zone
          // ⚠️ 不要给整个网格挂 will-change-transform：角色页有 100+ 张卡，整块
          // 网格会被提升成一个巨大的合成层，首屏与滚动都要多付一份显存 / 栅格化。
          // 卡片自己的 hover 变换由 Chromium 按需提升即可。
          className={`grid gap-2 animate-fade-in${glassOn ? ' lg-grid' : ''}`}
          style={{
            gridTemplateColumns: gridCols(galleryCols, gallery.opts, EL_COLS_VAR),
            '--gallery-card-h': `${gallery.cardHeight}px`,
          }}>
          {processed.length === 0 ? (
            <div className="col-span-full py-16 text-center text-surface-500 text-sm">
              {characters.length === 0 ? '暂无角色' : '没有匹配筛选条件的结果'}
            </div>
          ) : (
            processed.map(char => (
              <GalleryCard
                key={char.id}
                char={char}
                weaponTypes={weaponTypes}
                regions={regions}
                elemIcons={elemIcons}
                color={elemColorOf(char.element_id)}
                glass={glassCardOptions}
                onOpen={handleCardOpen}
                onPrefetch={prefetchDetailImages}
                onContextMenu={handleCardContextMenu}
              />
            ))
          )}
        </div>
      )}

      <EditModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        onSave={handleSave}
        saving={saving}
        title={editing ? `编辑角色 - ${editing.name_zh}` : '添加角色'}
      >
        <div className="grid grid-cols-2 gap-x-6">
          <FormInput label="ID" value={form.id ?? 0} onChange={v => setForm({ ...form, id: v === '' ? 0 : Number(v) })} type="number" />
          <FormInput label="中文名" value={form.name_zh} onChange={v => setForm({ ...form, name_zh: v })} />
          <FormInput label="英文名" value={form.name_en} onChange={v => setForm({ ...form, name_en: v })} />
          <FormInput label="称号" value={form.title_zh} onChange={v => setForm({ ...form, title_zh: v })} />
          <FormInput label="稀有度 (4/5)" value={form.rarity} onChange={v => setForm({ ...form, rarity: v })} type="number" />
          <FormSelect label="角色类型" value={form.character_type || 'normal'} onChange={v => setForm({ ...form, character_type: v })}
            options={[{ value: 'normal', label: '普通' }, { value: 'traveler', label: '旅行者' }]} />
          <FormSelect label="元素" value={form.element_id} onChange={v => setForm({ ...form, element_id: Number(v) })}
            options={elements.map(e => ({ value: e.id, label: e.name_zh }))} />
          <FormSelect label="武器类型" value={form.weapon_type_id} onChange={v => setForm({ ...form, weapon_type_id: Number(v) })}
            options={weaponTypes.map(w => ({ value: w.id, label: w.name_zh }))} />
          <FormSelect label="地区" value={form.region_id} onChange={v => setForm({ ...form, region_id: Number(v) })}
            options={regions.map(r => ({ value: r.id, label: r.name_zh }))} />
          <FormInput label="生日 (MM-DD)" value={form.birthday} onChange={v => setForm({ ...form, birthday: v })} />
          <FormInput label="上线时间" value={form.release_date} onChange={v => setForm({ ...form, release_date: v })} placeholder="YYYY-MM-DD" />
          <FormInput label="所属" value={form.affiliation} onChange={v => setForm({ ...form, affiliation: v })} />
          <FormInput label="命之座名称" value={form.constellation_zh} onChange={v => setForm({ ...form, constellation_zh: v })} />
        </div>
        <FormInput label="角色简介" value={form.description_zh} onChange={v => setForm({ ...form, description_zh: v })} multiline />
        <div className="grid grid-cols-3 gap-x-6">
          <ImagePicker label="立绘" currentImage={form.splash_art} onSelect={v => setForm({ ...form, splash_art: v })} onRemove={() => setForm({ ...form, splash_art: null })} />
          <ImagePicker label="头像" currentImage={form.card_art} onSelect={v => setForm({ ...form, card_art: v })} onRemove={() => setForm({ ...form, card_art: null })} />
          <ImagePicker label="名片" currentImage={form.namecard_art} onSelect={v => setForm({ ...form, namecard_art: v })} onRemove={() => setForm({ ...form, namecard_art: null })} />
        </div>
      </EditModal>

      {/* 右键菜单 */}
      {contextMenu && (
        <div className="fixed z-[300] w-40 py-1 rounded-xl bg-surface-900/95 backdrop-blur-xl border border-white/10 shadow-2xl animate-scale-in"
          style={{ left: Math.min(contextMenu.x, window.innerWidth - 170), top: Math.min(contextMenu.y, window.innerHeight - 172) }}
          onClick={e => e.stopPropagation()}>
          <button onClick={() => { launchTrainCalc(contextMenu.char.id, location.pathname); setContextMenu(null) }}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs text-surface-200 hover:bg-white/10 transition-colors">
            <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 8v8M8 12h8"/></svg>
            养成计算
          </button>
          <button onClick={() => { const c = contextMenu.char; setContextMenu(null); shareCharacterFromCard(c) }}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs text-surface-300 hover:bg-white/10 transition-colors">
            <Share2 className="w-[13px] h-[13px]" aria-hidden="true" />
            分享
          </button>
          <button onClick={() => { openEdit(contextMenu.char); setContextMenu(null) }}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs text-surface-300 hover:bg-white/10 transition-colors">
            <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>
            编辑
          </button>
          <button onClick={() => { if (window.confirm(`确认删除角色「${contextMenu.char.name_zh}」？此操作不可撤销。`)) handleDelete(contextMenu.char); setContextMenu(null) }}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs text-red-400 hover:bg-red-500/10 transition-colors">
            <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>
            删除
          </button>
        </div>
      )}
      {contextMenu && <div className="fixed inset-0 z-[299]" onClick={() => setContextMenu(null)} />}
    </div>
  )
}

// Inline icons to avoid import issues
function FilterButton() { return <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/></svg> }
function EditIcon() { return <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg> }
function TrashIcon() { return <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg> }

function CardImage({ filename, className }) {
  // 512：card_art（256px）命中直读原图；splash_art fallback（2048px 立绘）缩到 512，
  // 画廊卡显示 ~200px，2.5 倍富余不会糊
  const { ref, src } = useLazyImage(filename, 512)
  const handleDrag = useImageDrag(filename)
  return (
    <div ref={ref} className={className || 'w-full h-full'}>
      {src ? (
        <img src={src} alt="" className="w-full h-full object-cover animate-fade-in" draggable onDragStart={handleDrag} />
      ) : (
        <div className="w-full h-full flex items-center justify-center bg-surface-800/50 text-surface-600 text-[10px]">加载中...</div>
      )}
    </div>
  )
}

function CharThumb({ filename }) {
  const { ref, src } = useLazyImage(filename, 256)
  const handleDrag = useImageDrag(filename)
  if (!src) return <div ref={ref} className="w-8 h-8 rounded bg-surface-700 flex items-center justify-center shrink-0"><UserIcon /></div>
  return <img ref={ref} src={src} alt="" className="w-8 h-8 rounded object-cover shrink-0" draggable onDragStart={handleDrag} />
}

function UserIcon() { return <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-surface-500"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg> }

/** React.memo 画廊卡片 — 避免排序/筛选变化时的全量重渲染 */
const GalleryCard = memo(function GalleryCard({ char, weaponTypes, regions, elemIcons, color, glass, onOpen, onContextMenu, onPrefetch }) {
  // 卡片所有用色都从「设置 → 颜色」的元素配色推出来（见 elementCardColors）
  const pal = elementCardColors(color)
  const wt = weaponTypes.find(w => w.id === char.weapon_type_id)
  const reg = regions.find(r => r.id === char.region_id)
  // ── 液态玻璃（设置 → 外观；glass 为 null 时一切照旧）──
  const barGlass = !!glass && glass.bar !== false
  const lg = glass ? liquidGlassAttrs(glass) : null
  return (
    <div
      tabIndex={-1}
      role="button"
      data-cursor-item
      aria-label={char.name_zh}
      data-item-id={char.id}
      data-help-target="character-card"
      {...(lg || {})}
      onClick={(e) => onOpen(e.currentTarget, char)}
      onPointerDown={(e) => { if (e.button === 0) onPrefetch?.(char) }}
      onContextMenu={(e) => { e.preventDefault(); onContextMenu(e, char) }}
      // card-spring = 悬停弹起 / 按住压下的 Q弹（常驻效果，不开液态玻璃也有，见 index.css）
      className={`group relative rounded-xl overflow-hidden border cursor-pointer card-spring
        ${glass
          // 玻璃卡：投影/内缘高光交给 .lg-card（见 index.css），
          // 这里只补一圈极淡的白描边（玻璃的轮廓感）+ 元素色边框
          ? 'lg-card ring-1 ring-inset ring-white/10'
          : 'ring-1 ring-inset ring-accent-gold/15 shadow-[0_6px_16px_-8px_rgba(0,0,0,0.65)]'}
        ${pal ? 'border-[color:var(--tc-card-border)]' : 'border-surface-700'}
        ${glass ? '' : 'hover:border-primary-500/50'}`}
      style={{
        contentVisibility: 'auto',
        containIntrinsicSize: 'auto var(--gallery-card-h, 250px)',
        ...(pal ? { '--tc-card-border': pal.border } : {}),
      }}
    >
      {/* Card image
          ⚠️ 元素色一律画在立绘**下面**（立绘是透明底 PNG，底色从背后透出来）——
             早先是在立绘上压一层渐变，角色头顶像蒙了柔光。
             这里必须给立绘包一层 position:relative —— 否则绝对定位的细线/徽标会压到它上面，
             而普通流内的内容永远画在定位元素下面。

          立绘区就一层底色：**设置里的元素配色**按浓度递减铺满整块（顶亮底淡）——
          卡片是"有颜色的卡片"，而不是主题底色上挖了个洞。

          液态玻璃下这层底色换成**半透明**版（.lg-art-base + pal.artGlass），
          压暗底是固定半透明版，背后的页面底色透出来 —— 玻璃是「透」的，不是「涂」的。 */}
      <div data-co-art className="aspect-[3/4] overflow-hidden relative">
        <div className={`absolute inset-0 ${glass ? 'lg-art-base' : 'bg-gradient-to-b from-surface-800 via-surface-900 to-surface-950'}`}
          style={glass
            ? (pal ? { '--tc-art-rgb': pal.rgbTriplet } : undefined)
            : (pal ? { backgroundImage: pal.art } : undefined)} />
        {/* 异色细节 ①：一点点暖光（奶油白）照在人物上半身后面。
            元素色多是冷调，这层暖光是"另一色温"的层次，不是第二个色相 —— 强度只有 7%。 */}
        <div aria-hidden="true" className="absolute inset-0"
          style={{ background: 'radial-gradient(58% 40% at 50% 34%, rgba(255, 240, 214, 0.07), transparent 70%)' }} />
        {/* 玻璃质感 ①：斜向反光 —— 左上打下来的一道高光扫过表面（160°），
            只在前 45% 行程内衰减，像光线擦过一块抛光玻璃。 */}
        <div aria-hidden="true" className="absolute inset-0"
          style={{ background: 'linear-gradient(160deg, rgba(255,255,255,0.10) 0%, rgba(255,255,255,0.03) 20%, transparent 46%)' }} />
        {/* 玻璃质感 ②：底部内阴影 —— 立绘"坐"在玻璃里，与信息条之间有一层软过渡。 */}
        <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-1/3"
          style={{ background: 'linear-gradient(to top, rgba(0,0,0,0.22), transparent)' }} />
        <div className="relative w-full h-full flex items-end justify-center">
          {char._displayCardArt ? (
            <CardImage filename={char._displayCardArt} className="w-full h-auto max-h-full object-contain object-bottom" />
          ) : char.splash_art ? (
            <CardImage filename={char.splash_art} className="w-full h-auto max-h-full object-contain object-bottom" />
          ) : (
            <span className="text-6xl font-bold pb-4 text-surface-500" style={{ color: pal?.hex }}>
              {char.name_zh[0]}
            </span>
          )}
        </div>
        {/* 顶部细框线 — 强化上缘框效果 */}
        <div className="absolute top-0 left-0 right-0 h-[2px] bg-surface-600/50" style={{ background: pal?.hairline }} />
        {/* 顶部镜面高光：中间最亮、两端渐隐（平铺的一条白线是"塑料"，渐隐的才是玻璃边） */}
        <div aria-hidden="true" className="absolute top-0 left-0 right-0 h-[2px] bg-gradient-to-r from-transparent via-white/40 to-transparent" />
        {/* Rarity badge */}
        <div data-co-badge className="absolute top-2 left-2">
          <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${
            char.rarity === 5 ? 'bg-accent-gold/20 text-accent-gold border border-accent-gold/30' : 'bg-purple-500/20 text-purple-400 border border-purple-500/30'
          }`}>
            {RARITY_STARS[char.rarity]}
          </span>
        </div>
        {/* Element badge */}
        <div data-co-badge className="absolute top-2 right-2">
          {/* 这里原先是 bg-surface-950/60 + backdrop-blur-sm。backdrop-filter 会
              让浏览器在每个滚动帧重新采样并模糊卡片立绘，成本随同屏卡片数线性
              增长（实测 4400px 宽 p95 掉帧 91ms → 50ms，1900px 16.6ms → 9ms）。
              改为略加深的纯色填充，20px 尺寸下观感几乎一致。 */}
          <span className="flex items-center justify-center w-5 h-5 rounded-full bg-surface-950/75 ring-1 ring-accent-gold/25">
            <ElementIcon elId={char.element_id} className="w-3.5 h-3.5" elemIcons={elemIcons} color={pal?.hex} />
          </span>
        </div>
      </div>
      {/* 液态玻璃：霜面颗粒（z2，压在立绘上、信息条下）+ 边缘分光（z4，只留最外 1.5px）。
          两个都是纯装饰层，不参与交互。 */}
      {glass && <span className="lg-grain" aria-hidden="true" />}
      {/* 异色细节 ②：渐变段与纯色段之间压一道**金色**分界线（两端渐隐）+ 中央小菱形。
          金色是全应用既有的强调色（accent-gold），与画面里的元素色形成暖冷对比，
          只做"一道线 + 一个小菱形"，不抢主体。 */}
      <div className="relative h-px">
        <div className="absolute inset-0 bg-gradient-to-r from-transparent via-accent-gold/60 to-transparent" />
        <span className="absolute left-1/2 bottom-[-3px] w-1.5 h-1.5 -translate-x-1/2 rotate-45 bg-accent-gold/70" />
      </div>
      {/* Card info —— 纯色块：设置里的元素色**压暗后**的实色（见 SOLID_LUMINANCE）。
          写字的那块要沉得住，否则浅色元素色铺满一条会把立绘和文字都压住。
          文字颜色按压暗后的底色亮度自动切（浅底深字 / 深底白字），不写死白字。
          玻璃模式下换成半透明的同一块色 + backdrop-filter：它压在立绘下缘、把立绘糊掉，
          这一层才是「玻璃盖住内容」的主要观感来源（色值不变，文字对比度口径不变）。 */}
      <div data-co-bar className={`relative p-3 ${barGlass ? 'lg-bar' : (pal ? '' : 'bg-surface-800')}`}
        {...(barGlass ? { 'data-lg-bar': 'on' } : {})}
        style={barGlass
          ? (pal ? { '--lg-bar-color': pal.solidTriplet } : undefined)
          : (pal ? { background: pal.solid } : undefined)}>
        {/* 玻璃质感 ③：纯色块也是"玻璃"—— 顶部一层内高光、底部一层内阴影，
            所以它是"有厚度的色块"，而不是一块平涂。 */}
        <div aria-hidden="true" className="absolute inset-0 pointer-events-none"
          style={{ background: 'linear-gradient(to bottom, rgba(255,255,255,0.08), rgba(255,255,255,0.02) 42%, rgba(0,0,0,0.12))' }} />
        <div className="flex items-center gap-1.5 mb-1">
          {/* 异色细节 ③：名字前一枚小菱形（金色，6px 的旋转方块） */}
          <span aria-hidden="true" className="w-1.5 h-1.5 shrink-0 rotate-45 bg-accent-gold/70" />
          <span className={`text-xs font-semibold truncate block max-w-full ${pal ? pal.onSolidClass.name : 'text-white'}`}>{char.name_zh}</span>
          <span className={`text-[10px] font-mono ${pal ? pal.onSolidClass.id : 'text-white/40'}`}>{char.id}</span>
        </div>
        {char.title_zh && <p className={`text-[10px] truncate mb-1.5 ${pal ? pal.onSolidClass.title : 'text-white/60'}`}>{char.title_zh}</p>}
        <div className={`flex items-center gap-2 text-[10px] ${pal ? pal.onSolidClass.meta : 'text-white/55'}`}>
          {wt && <span className="flex items-center gap-0.5"><Sword className="w-2.5 h-2.5" />{wt.name_zh}</span>}
          {reg && <span className="flex items-center gap-0.5"><MapPin className="w-2.5 h-2.5" />{reg.name_zh}</span>}
        </div>
        {char.release_date && <p className={`text-[10px] mt-1 ${pal ? pal.onSolidClass.date : 'text-white/45'}`}>上线: {char.release_date}</p>}
      </div>
      {/* 分光描边已经并进 .lg-card::after 的内阴影（少一个遮罩层 / 每卡一个 span） */}
    </div>
  )
})
