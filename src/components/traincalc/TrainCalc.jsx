import { useCallback, useEffect, useMemo, useState } from 'react'
import { Swords, User, Calculator, Loader2, Layers } from 'lucide-react'
import { useDb } from '../../context/DbContext'
import {
  loadAllStates, getState, saveState, flushStates, UI_KEY,
} from '../../utils/trainCalcStore'
import { loadCharacters, loadWeapons, loadCraftBonusRoles, groupCraftBonusRoles } from '../../utils/trainCalcRepo'
import EntityPicker from './EntityPicker'
import CharacterCalc from './CharacterCalc'
import WeaponCalc from './WeaponCalc'
import ComboCalc from './ComboCalc'

// compact：排版密度（进度条单行 / 带标题）；lean：「精简」——只看未完成项与结论数字，
// 与密度无关，所以是另一个开关（材料表表头那个「精简」按钮），默认关。
const DEFAULT_UI = { mode: 'character', compact: true, lean: false, showHelp: false, view: 'list', last: {}, comboId: null }

/**
 * 养成计算器主容器（终端窗口）
 *
 * 架构：
 *   TrainCalc            容器：模式（角色/武器）、实体选择、UI 偏好持久化
 *     ├─ EntityPicker    列表 + 搜索
 *     ├─ CharacterCalc   角色页（进度条 4 条 + 合成加成 + 体力与时间 + 材料表）
 *     ├─ WeaponCalc      武器页（等级进度条 + 突破/掉落，同角色页）
 *     ├─ ComboCalc       组合存档（成员卡 + 合计）
 *     ├─ ResinSummary    结论卡：合计体力/时间 + 还需刷清单 + 不耗体力的缺口
 *     └─ MaterialList    所需材料总计（同系列分块 + 稀有度填充框 + 还需高亮）
 *
 * 宽屏（≥700px）分两列：左列输入与结论，右列整块材料表（从顶端开始，少滚动多显示）。
 * 勾选状态在页面层（useTrainCalcSelection）：勾选框在材料表、按钮在结论卡，分处两列。
 *
 * 纯数据 / 纯逻辑在 src/utils/trainCalc*.js，可 node 单测（scripts/test-traincalc.mjs）。
 *
 * 持久化（user.db: traincalc_states）：
 *   ui              全局偏好 + 上次打开的实体（打开即复原到同一页）
 *   char_<id>       角色页进度条区间 / 已有材料 / 合成加成选人
 *   weapon_<id>     武器页同上
 */
export default function TrainCalc({ initialData }) {
  const { query } = useDb()
  const [booted, setBooted] = useState(false)
  const [ui, setUi] = useState(DEFAULT_UI)
  const [characters, setCharacters] = useState([])
  const [weapons, setWeapons] = useState([])
  const [loadingList, setLoadingList] = useState(true)
  const [bonusRoles, setBonusRoles] = useState([])
  const [search, setSearch] = useState('')

  const mode = ui.mode
  const list = mode === 'weapon' ? weapons : characters

  // ── 启动：载入全部持久化状态 + 列表 + 合成加成角色 ──
  useEffect(() => {
    let alive = true
    ;(async () => {
      await loadAllStates()
      if (!alive) return
      const saved = { ...DEFAULT_UI, ...(getState(UI_KEY) || {}) }
      setUi(saved)
      setBooted(true)
    })()
    return () => { alive = false }
  }, [])

  useEffect(() => {
    let alive = true
    Promise.all([loadCharacters(query), loadWeapons(query), loadCraftBonusRoles(query)])
      .then(([chars, wps, roles]) => {
        if (!alive) return
        setCharacters(chars)
        setWeapons(wps)
        setBonusRoles(roles)
      })
      .catch(() => {})
      .finally(() => { if (alive) setLoadingList(false) })
    return () => { alive = false }
  }, [query])

  const bonusGroups = useMemo(() => groupCraftBonusRoles(bonusRoles), [bonusRoles])

  // ── UI 偏好持久化 ──
  const patchUi = useCallback(patch => {
    setUi(prev => {
      const next = typeof patch === 'function' ? patch(prev) : { ...prev, ...patch }
      saveState(UI_KEY, next)
      return next
    })
  }, [])

  // ── 外部唤起（角色页/武器页右键或按钮）──
  useEffect(() => {
    if (!booted || !initialData) return
    if (initialData.characterId && characters.length) {
      const c = characters.find(x => x.id === initialData.characterId)
      if (c) patchUi({ mode: 'character', view: 'detail', last: { character: c.id } })
    } else if (initialData.weaponId && weapons.length) {
      const w = weapons.find(x => x.id === initialData.weaponId)
      if (w) patchUi({ mode: 'weapon', view: 'detail', last: { weapon: w.id } })
    }
  }, [booted, initialData, characters, weapons, patchUi])

  const selected = useMemo(() => {
    if (mode === 'combo') return null
    if (ui.view !== 'detail') return null
    const id = mode === 'weapon' ? ui.last?.weapon : ui.last?.character
    if (!id) return null
    return list.find(x => x.id === id) || null
  }, [ui, mode, list])

  // ── 切模式：各自记住上次打开的实体 ──
  const switchMode = useCallback(next => {
    setSearch('')
    patchUi(prev => ({ ...prev, mode: next, view: 'list' }))
  }, [patchUi])

  const pick = useCallback(entity => {
    patchUi(prev => ({
      ...prev, view: 'detail',
      last: mode === 'weapon' ? { ...prev.last, weapon: entity.id } : { ...prev.last, character: entity.id },
    }))
  }, [patchUi, mode])

  const back = useCallback(() => {
    flushStates()
    patchUi({ view: 'list' })
  }, [patchUi])

  const toggleCompact = useCallback(() => patchUi(prev => ({ ...prev, compact: !prev.compact })), [patchUi])
  const toggleLean = useCallback(() => patchUi(prev => ({ ...prev, lean: !prev.lean })), [patchUi])

  const openMaterial = useCallback(id => {
    if (typeof id === 'number' || /^\d+$/.test(String(id))) window.open(`#/materials/${id}`, '_self')
  }, [])

  // 切模式/切实体前先落盘，避免 debounce 窗口内丢失
  useEffect(() => { return () => { flushStates() } }, [])

  if (!booted) {
    return (
      <div className="h-full flex items-center justify-center text-surface-500 gap-2">
        <Loader2 className="w-4 h-4 animate-spin" /><span className="text-[11px]">载入计算记录…</span>
      </div>
    )
  }

  return (
    <div className="h-full flex flex-col overflow-hidden relative">
      {/* ── 顶部：模式切换 + 工具 ── */}
      <div className="flex items-center gap-1 px-3 py-2 border-b border-white/5 bg-surface-800/40 shrink-0">
        <Calculator className="w-3.5 h-3.5 text-primary-400 shrink-0" />
        <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-surface-800/70" role="tablist" aria-label="计算对象">
          <button type="button" role="tab" data-tc="mode-character" aria-selected={mode === 'character'}
            onClick={() => switchMode('character')}
            className={`px-2 py-0.5 rounded-md text-[11px] flex items-center gap-1 transition-colors ${
              mode === 'character' ? 'bg-primary-500/20 text-primary-300' : 'text-surface-400 hover:text-surface-200'}`}>
            <User className="w-3 h-3" />角色
          </button>
          <button type="button" role="tab" data-tc="mode-weapon" aria-selected={mode === 'weapon'}
            onClick={() => switchMode('weapon')}
            className={`px-2 py-0.5 rounded-md text-[11px] flex items-center gap-1 transition-colors ${
              mode === 'weapon' ? 'bg-primary-500/20 text-primary-300' : 'text-surface-400 hover:text-surface-200'}`}>
            <Swords className="w-3 h-3" />武器
          </button>
          <button type="button" role="tab" data-tc="mode-combo" aria-selected={mode === 'combo'}
            onClick={() => switchMode('combo')}
            className={`px-2 py-0.5 rounded-md text-[11px] flex items-center gap-1 transition-colors ${
              mode === 'combo' ? 'bg-primary-500/20 text-primary-300' : 'text-surface-400 hover:text-surface-200'}`}>
            <Layers className="w-3 h-3" />组合
          </button>
        </div>
        <span className="flex-1" />
        <button type="button"
          onClick={() => patchUi(prev => ({ ...prev, showHelp: !prev.showHelp }))}
          className={`w-6 h-6 rounded-full transition-colors flex items-center justify-center shrink-0 ${
            ui.showHelp ? 'bg-sky-500/80 text-white' : 'bg-surface-600 hover:bg-surface-500 text-surface-200'}`}
          title="操作提示" aria-label="操作提示">
          <span className="text-[11px] font-bold leading-none">i</span>
        </button>
      </div>

      {mode === 'combo' ? (
        <ComboCalc
          comboId={ui.comboId || null}
          onOpenCombo={id => patchUi({ comboId: id })}
          characters={characters}
          weapons={weapons}
          compact={ui.compact}
          onToggleCompact={toggleCompact}
          lean={ui.lean}
          onToggleLean={toggleLean}
          showHelp={ui.showHelp}
          bonusGroups={bonusGroups}
          onOpenMaterial={openMaterial}
        />
      ) : selected ? (
        mode === 'weapon' ? (
          <WeaponCalc
            key={`weapon_${selected.id}`}
            weapon={selected}
            compact={ui.compact}
            onToggleCompact={toggleCompact}
            lean={ui.lean}
            onToggleLean={toggleLean}
            onBack={back}
            onOpenMaterial={openMaterial}
            bonusGroups={bonusGroups}
            showHelp={ui.showHelp}
          />
        ) : (
          <CharacterCalc
            key={`char_${selected.id}`}
            char={selected}
            compact={ui.compact}
            onToggleCompact={toggleCompact}
            lean={ui.lean}
            onToggleLean={toggleLean}
            onBack={back}
            onOpenMaterial={openMaterial}
            bonusGroups={bonusGroups}
            showHelp={ui.showHelp}
          />
        )
      ) : loadingList && list.length === 0 ? (
        <div className="flex-1 flex items-center justify-center text-surface-500 gap-2">
          <Loader2 className="w-4 h-4 animate-spin" /><span className="text-[11px]">载入列表…</span>
        </div>
      ) : (
        <EntityPicker
          mode={mode}
          items={list}
          search={search}
          onSearch={setSearch}
          onPick={pick}
        />
      )}
    </div>
  )
}

