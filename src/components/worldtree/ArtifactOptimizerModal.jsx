import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowRight, Check, Gem, Layers, Crosshair,
  Loader2, Play, Save, Sparkles, Trash2, X,
} from 'lucide-react'
import { useDb } from '../../context/DbContext'
import { useTerminalOptional } from '../../context/TerminalContext'
import { useLazyImage } from '../../hooks/useLazyImage'
import { normalizeLookupKey, statLabel } from '../../utils/goodImport.mjs'
import { mainStatNumber } from '../../utils/artifactStats.mjs'
import { apiArtifactTotals, estimateCharacterPanel } from '../../utils/characterPanel.mjs'
import { optimizeArtifacts, EFFECTIVE_STATS } from '../../utils/artifactOptimizer.mjs'
import artifactMainStats from '../../data/artifact-main-stats.json'
import CombatArtifactSearchPanel from './CombatArtifactSearchPanel'
import { ResultArtifact, SLOT_NAME } from './ArtifactResultCard'
import { useWorldTreeOverlayHost } from './WorldTreeOverlayHost'
import { clearZeroOnNumberFocus, restoreZeroOnNumberBlur } from '../../utils/numberInput.js'

const SLOT_ORDER = ['flower', 'plume', 'sands', 'goblet', 'circlet']
const API_TO_GOOD_SUB = {
  20: 'critRate_', 22: 'critDMG_', 23: 'enerRech_', 28: 'eleMas',
  3: 'hp_', 6: 'atk_', 9: 'def_', 2: 'hp', 5: 'atk', 8: 'def',
}
const SANDS_MAINS = ['atk_', 'hp_', 'def_', 'eleMas', 'enerRech_']
const GOBLET_MAINS = ['atk_', 'hp_', 'def_', 'eleMas', 'pyro_dmg_', 'hydro_dmg_', 'cryo_dmg_', 'electro_dmg_', 'anemo_dmg_', 'geo_dmg_', 'dendro_dmg_', 'physical_dmg_']
const CIRCLET_MAINS = ['critRate_', 'critDMG_', 'atk_', 'hp_', 'def_', 'eleMas', 'heal_']
const ELEM_MAIN = { Pyro: 'pyro_dmg_', Hydro: 'hydro_dmg_', Cryo: 'cryo_dmg_', Electro: 'electro_dmg_', Anemo: 'anemo_dmg_', Geo: 'geo_dmg_', Dendro: 'dendro_dmg_' }

function Section({ title, children, hint }) {
  return (
    <section className="space-y-1.5">
      <h4 className="text-[10px] text-surface-500 uppercase tracking-wide">{title}</h4>
      {children}
      {hint && <p className="text-[8px] text-surface-600 leading-relaxed">{hint}</p>}
    </section>
  )
}

function MainStatPicker({ label, options, selected, onChange }) {
  return (
    <div>
      <div className="text-[9px] text-surface-500 mb-1">{label}</div>
      <div className="flex flex-wrap gap-1">
        {options.map((key) => {
          const active = selected.includes(key)
          return (
            <button key={key} onClick={() => {
              const next = active ? selected.filter((item) => item !== key) : [...selected, key]
              onChange(next)
            }}
              className={`px-1.5 py-0.5 rounded text-[9px] border transition-colors ${active ? 'bg-amber-500/15 border-amber-500/40 text-amber-200' : 'bg-surface-800/60 border-surface-700/40 text-surface-500 hover:text-surface-300'}`}>
              {statLabel(key)}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function PanelStat({ row }) {
  const label = row.key === 'critRate_' ? '暴击率（总）' : row.label
  const delta = Number(row.delta) || 0
  const positive = delta > 0.001
  const negative = delta < -0.001
  const deltaText = row.percent ? `${Math.round(delta * 10) / 10}%` : `${Math.round(delta)}`
  return (
    <div className="min-w-0 rounded-lg border border-surface-700/30 bg-surface-900/30 px-2.5 py-1.5">
      <div className="flex items-center justify-between gap-1">
        <span className="truncate text-[9px] text-surface-400">{label}</span>
        <span className={`shrink-0 rounded px-1 py-0.5 font-mono text-[8px] tabular-nums ${
          positive ? 'bg-green-500/10 text-green-300' : negative ? 'bg-red-500/10 text-red-300' : 'bg-surface-800/50 text-surface-600'
        }`}>
          {positive ? '+' : ''}{deltaText}
        </span>
      </div>
      <div className="mt-1 flex items-baseline gap-1">
        <span className="shrink-0 font-mono text-[9px] text-surface-500 tabular-nums">{row.current}</span>
        <ArrowRight className="h-2.5 w-2.5 shrink-0 text-surface-600" aria-hidden="true" />
        <span className="min-w-0 truncate font-mono text-[12px] font-semibold text-surface-100 tabular-nums">{row.next}</span>
      </div>
    </div>
  )
}

function SetIcon({ filename }) {
  const { ref, src } = useLazyImage(filename, 64)
  return (
    <div ref={ref} className="w-full h-full flex items-center justify-center p-1">
      {src ? <img src={src} alt="" className="w-full h-full object-contain" draggable={false} /> : <Layers className="w-4 h-4 text-surface-500" />}
    </div>
  )
}

export default function ArtifactOptimizerModal({
  char, charDetail, charDBMap, good, uid, buildConfig, onClose,
  initialCombatConfig = null, initialLoadout = null,
}) {
  const { host, embedded } = useWorldTreeOverlayHost()
  const { query } = useDb()
  const terminal = useTerminalOptional()
  const artifacts = good?.artifacts || []
  const targetKey = charDBMap?.[char.id]?.name_en
    || good?.artifacts?.find((artifact) => artifact.locationName === char?.name)?.location
    || char?.name || ''

  const critOffset = useMemo(() => {
    if (!charDetail) return 0
    const prop = (charDetail.selected_properties || []).find((item) => Number(item.property_type) === 20)
    const finalCrit = Number.parseFloat(String(prop?.final || '').replace('%', '')) || 0
    const artifactCrit = Number(apiArtifactTotals(charDetail.relics || []).critRate_ || 0)
    return Math.max(0, Math.round((finalCrit - artifactCrit) * 10) / 10)
  }, [charDetail])

  const [tab, setTab] = useState('config')
  const [weights, setWeights] = useState(() => {
    // 从实战分析局带入的「写入配装权重」优先于练度分析默认权重
    const fromLoadout = initialLoadout?.analysis?.weights || initialLoadout?.optimizerWeights
    if (fromLoadout && typeof fromLoadout === 'object') {
      const clean = {}
      for (const [key, value] of Object.entries(fromLoadout)) {
        const n = Number(value)
        if (Number.isFinite(n) && n > 0) clean[key] = n
      }
      if (Object.keys(clean).length) return clean
    }
    const mapped = {}
    for (const [type, key] of Object.entries(API_TO_GOOD_SUB)) {
      if (buildConfig?.effectiveSubs?.includes(Number(type))) mapped[key] = buildConfig?.weights?.[type] ?? 1
    }
    if (!Object.keys(mapped).length) {
      mapped.critRate_ = 1
      mapped.critDMG_ = 1
    }
    return mapped
  })
  const [critMin, setCritMin] = useState(0)
  const [critMax, setCritMax] = useState(100)
  const [mainStats, setMainStats] = useState({ sands: [], goblet: [], circlet: [] })
  const [sets, setSets] = useState([])
  const [scope, setScope] = useState('all')
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState(null)
  const [planName, setPlanName] = useState('')
  const [error, setError] = useState('')
  const [plans, setPlans] = useState([])
  const [selectedPlans, setSelectedPlans] = useState([])
  const [loadingPlans, setLoadingPlans] = useState(true)
  const [combatConfig, setCombatConfig] = useState(initialCombatConfig || null)
  const [activePlanId, setActivePlanId] = useState(null)
  const initialPlanTabRef = useRef(null)

  const planKey = `worldtree_artifact_plans_${uid || 'na'}_${char?.id || 'unknown'}`
  const setOptions = useMemo(() => {
    const map = new Map()
    for (const artifact of artifacts) {
      if (!map.has(artifact.setKey)) {
        map.set(artifact.setKey, {
          key: artifact.setKey,
          name: artifact.setName || artifact.setKey,
          image: artifact.setImage,
          setId: artifact.setId,
        })
      }
    }
    return [...map.values()].sort((a, b) => {
      const ai = Number(a.setId)
      const bi = Number(b.setId)
      return (Number.isFinite(ai) ? ai : 99999) - (Number.isFinite(bi) ? bi : 99999)
        || a.name.localeCompare(b.name, 'zh')
    })
  }, [artifacts])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      let list = []
      try {
        const res = await window.electronAPI?.worldtreeArtifactPlansLoad?.(uid || 'na', char.id)
        if (res?.success) list = Array.isArray(res.plans) ? res.plans : []
        // 兼容旧版把方案写在 settings 里的数据：读一次并迁移到 user.db 专用表
        if (list.length === 0) {
          const legacy = await query('SELECT value FROM settings WHERE key = ?', [planKey])
          let parsed = []
          try { parsed = JSON.parse(legacy?.data?.[0]?.value || '[]') } catch (_) {}
          if (Array.isArray(parsed) && parsed.length > 0) {
            list = parsed
            await window.electronAPI?.worldtreeArtifactPlansSave?.(uid || 'na', char.id, list)
          }
        }
      } catch (_) {}
      if (!cancelled) {
        setPlans(list)
        // 已有方案的角色直接进入方案页；每个 planKey 只自动切换一次
        if (initialPlanTabRef.current !== planKey) {
          initialPlanTabRef.current = planKey
          if (list.length > 0) setTab('saved')
        }
        setLoadingPlans(false)
      }
    })()
    return () => { cancelled = true }
  }, [planKey, query, uid, char.id])

  const persistPlans = async (next) => {
    setPlans(next)
    try {
      const res = await window.electronAPI?.worldtreeArtifactPlansSave?.(uid || 'na', char.id, next)
      if (!res?.success) setError(`保存方案失败：${res?.error || '未知错误'}`)
    } catch (err) {
      setError(`保存方案失败：${err.message || err}`)
    }
  }

  const toggleSet = (setKey) => {
    setSets((current) => {
      if (current.includes(setKey)) return current.filter((key) => key !== setKey)
      if (current.length >= 2) return current
      return [...current, setKey]
    })
  }

  const run = async () => {
    setError('')
    setActivePlanId(null)
    if (!artifacts.length) { setError('当前账号还没有 GOOD 圣遗物数据'); return }
    if (Number(critMin) > Number(critMax)) { setError('暴击率下限不能大于上限'); return }
    setRunning(true)
    await new Promise((resolve) => setTimeout(resolve, 30))
    try {
      const next = optimizeArtifacts(artifacts, {
        weights, mainStats, sets, scope, critMin, critMax, critOffset, targetKey,
      }, { mainStatTable: artifactMainStats })
      if (!next) {
        setResult(null)
        setError('没有找到满足条件的 5 件组合。请放宽主词条、套装、暴击率或穿戴范围。')
      } else {
        setResult(next)
      }
    } catch (err) {
      setError(`计算失败：${err.message || err}`)
    } finally {
      setRunning(false)
    }
  }

  useEffect(() => {
    if (!result) return
    setPlanName((current) => current || `${char.name} 方案 ${plans.length + 1}`)
  }, [result, char.name, plans.length])

  const savePlan = async () => {
    if (!result) return
    const name = planName.trim() || `${char.name} 方案 ${plans.length + 1}`

    const plan = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      createdAt: new Date().toISOString(),
      requirements: {
        weights, critMin: Number(critMin) || 0, critMax: Number(critMax) || 100,
        mainStats, sets, scope, targetKey,
      },
      result,
      combat: combatConfig || null,
    }
    await persistPlans([plan, ...plans])
    setActivePlanId(plan.id)
    setTab('saved')
  }

  const deletePlan = async (id) => {
    if (!confirm('删除这个方案？')) return
    const next = plans.filter((plan) => plan.id !== id)
    setSelectedPlans((current) => current.filter((planId) => planId !== id))
    if (activePlanId === id) setActivePlanId(null)
    await persistPlans(next)
  }

  const loadPlan = (plan) => {
    const req = plan.requirements || {}
    setWeights(req.weights || {})
    setCritMin(req.critMin ?? 0)
    setCritMax(req.critMax ?? 100)
    setMainStats({ sands: req.mainStats?.sands || [], goblet: req.mainStats?.goblet || [], circlet: req.mainStats?.circlet || [] })
    setSets(req.sets || [])
    setScope(req.scope || 'all')
    setResult(plan.result || null)
    setCombatConfig(plan.combat || null)
    setActivePlanId(plan.id)
    setTab('config')
  }

  const toggleCompare = (id) => {
    setSelectedPlans((current) => {
      if (current.includes(id)) return current.filter((planId) => planId !== id)
      if (current.length >= 2) return [current[1], id]
      return [...current, id]
    })
  }

  const compare = selectedPlans.map((id) => plans.find((plan) => plan.id === id)).filter(Boolean)
  const panel = useMemo(() => {
    if (!result || !charDetail) return null
    return estimateCharacterPanel(
      charDetail,
      result.artifacts,
      char?.element,
      (artifact) => mainStatNumber(artifactMainStats, artifact.rarity, artifact.level, artifact.mainStatKey),
    )
  }, [result, charDetail, char?.element])

  const currentArtifacts = useMemo(() => {
    const key = (good?.characters || []).find((item) => Number(item.id) === Number(char?.id))?.key
    return (good?.artifacts || []).filter((artifact) => (
      (key && normalizeLookupKey(artifact.location) === normalizeLookupKey(key))
      || Number(artifact.locationId) === Number(char?.id)
      || artifact.locationName === char?.name
    ))
  }, [good, char?.id, char?.name])

  useEffect(() => {
    const blockEscape = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    document.addEventListener('keydown', blockEscape, true)
    return () => document.removeEventListener('keydown', blockEscape, true)
  }, [])

  const setLabel = sets.length === 0 ? '不限套装' : sets.length === 1
    ? `4 件套：${setOptions.find((item) => item.key === sets[0])?.name || sets[0]}`
    : `2 + 2：${sets.map((key) => setOptions.find((item) => item.key === key)?.name || key).join(' + ')}`

  const optimizerRequirements = useMemo(() => ({
    weights,
    mainStats,
    sets,
    scope,
    critMin: Number(critMin) || 0,
    critMax: Number.isFinite(Number(critMax)) ? Number(critMax) : 100,
    critOffset,
    targetKey,
  }), [weights, mainStats, sets, scope, critMin, critMax, critOffset, targetKey])

  const openCombatLab = () => {
    if (!terminal?.launchCombatLab) {
      setError('当前环境无法打开提瓦特实战分析局，请从终端启动。')
      return
    }
    const goodCharacter = (good?.characters || []).find((item) => Number(item.id) === Number(char?.id)) || null
    const goodWeapon = (good?.weapons || []).find((item) => (
      (goodCharacter?.key && item.location === goodCharacter.key)
      || Number(item.locationId) === Number(char?.id)
    )) || null
    const rawWeapon = charDetail?.weapon || goodWeapon || null
    const rawCurrentArtifacts = (charDetail?.relics || []).length > 0
      ? charDetail.relics
      : currentArtifacts
    terminal.launchCombatLab({
      action: 'combatlab-artifact-analysis',
      uid: uid || '',
      accountName: '',
      char: {
        id: char?.id ?? null,
        name: char?.name || charDBMap?.[char?.id]?.name_zh || '',
        name_zh: charDBMap?.[char?.id]?.name_zh || char?.name || '',
        element: char?.element || charDetail?.base?.element || '',
        rarity: charDBMap?.[char?.id]?.rarity || char?.rarity || 5,
        card_art: charDBMap?.[char?.id]?.card_art || char?.card_art || '',
        actived_constellation_num: charDetail?.base?.actived_constellation_num || char?.actived_constellation_num || 0,
      },
      charRow: charDBMap?.[char?.id] || null,
      charDetail: charDetail || null,
      goodCharacter,
      weapon: rawWeapon,
      currentArtifacts: rawCurrentArtifacts,
      recommendedArtifacts: result?.artifacts || [],
      combatConfig: combatConfig || null,
      combatName: planName || '',
      source: 'worldtree',
      requestedAt: Date.now(),
    }, '/terminal')
  }

  return (
    <>
    {createPortal(
    <div data-artifact-optimizer-overlay role="presentation"
      className={`${embedded ? 'absolute' : 'fixed'} inset-0 z-[99999] flex items-stretch justify-center pointer-events-auto ${embedded ? 'bg-surface-950' : 'bg-black/60 backdrop-blur-sm p-2'}`}>
      <div role="dialog" aria-modal="true" aria-label={`圣遗物分配建议 · ${char?.name || ''}`}
        data-ui-glass-dialog="" data-artifact-optimizer-panel=""
        className={`w-full h-full flex flex-col bg-surface-900 ${embedded ? 'max-w-none max-h-none rounded-none border-0 shadow-none' : 'max-w-[1120px] max-h-[820px] rounded-xl border border-white/10 shadow-2xl'}`}>
        <div className="flex items-center justify-between px-3 py-2 border-b border-white/10 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Gem className="w-4 h-4 text-amber-300 shrink-0" />
            <span className="text-[12px] font-semibold text-surface-100 truncate">圣遗物分配建议 · {char?.name}</span>
            <span className="text-[9px] text-surface-500">全仓库 {artifacts.length} 件</span>
          </div>
          <div className="flex items-center gap-1">
            <button onClick={() => setTab('config')} className={`px-2 py-1 rounded text-[9px] ${tab === 'config' ? 'bg-surface-700 text-white' : 'text-surface-400 hover:bg-surface-800'}`}>配装</button>
            <button onClick={() => setTab('saved')} className={`px-2 py-1 rounded text-[9px] ${tab === 'saved' ? 'bg-surface-700 text-white' : 'text-surface-400 hover:bg-surface-800'}`}>已保存（{plans.length}）</button>
            <button onClick={onClose} aria-label="关闭" title="关闭（只能通过此按钮退出）" className="p-1 rounded hover:bg-white/10 text-surface-500 hover:text-white"><X className="w-4 h-4" /></button>
          </div>
        </div>

        {tab === 'config' ? (
          <div className="flex flex-1 min-h-0">
            <div className="w-[250px] shrink-0 border-r border-white/10 flex flex-col min-h-0">
              <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5">
              <Section title="有效副词条与权重" hint="评分 = 有效词条数（含强化档位折算）× 权重。这里不自动包含角色成长与队伍增益；可用结果页「实战分析」的整体成长性权重（从零开始平均）写入后重算，旧的局部 +1 收益仅作参考。">
                <div className="space-y-1">
                  {EFFECTIVE_STATS.map((key) => {
                    const active = Number(weights[key] || 0) > 0
                    return (
                      <div key={key} className="flex items-center gap-1.5">
                        <button onClick={() => setWeights((current) => {
                          const next = { ...current }
                          if (active) delete next[key]
                          else next[key] = 1
                          return next
                        })}
                          className={`w-3.5 h-3.5 rounded border flex items-center justify-center shrink-0 ${active ? 'bg-green-500/20 border-green-500/40 text-green-300' : 'border-surface-600 text-transparent'}`}>
                          <Check className="w-2.5 h-2.5" />
                        </button>
                        <span className={`text-[9px] w-16 shrink-0 truncate ${active ? 'text-surface-300' : 'text-surface-600'}`}>{statLabel(key)}</span>
                        <input type="range" min={0} max={1} step={0.05} value={Number(weights[key] || 0)} disabled={!active}
                          onChange={(event) => setWeights((current) => ({ ...current, [key]: Number(event.target.value) }))}
                          className="flex-1 min-w-0 accent-green-500 h-1 disabled:opacity-30" />
                        <span className="text-[9px] font-mono text-surface-500 w-8 text-right">{Number(weights[key] || 0).toFixed(2)}</span>
                      </div>
                    )
                  })}
                </div>
              </Section>

              <Section title="暴击率（角色总）" hint={`圣遗物总计 ${critOffset ? `+ 角色/武器基础 ${critOffset}%` : ""}；筛选按角色总暴击率严格限制`}>
                <div className="flex items-center gap-1.5">
                  <input type="number" min={0} max={100} step={0.1} value={critMin} onChange={(event) => setCritMin(event.target.value)}
                    onFocus={clearZeroOnNumberFocus} onBlur={restoreZeroOnNumberBlur}
                    className="w-14 px-1 py-0.5 rounded bg-surface-800 border border-surface-700/50 text-[9px] text-surface-200 focus:outline-none focus:border-sky-400/60" />
                  <span className="text-[9px] text-surface-500">≤ 暴击率 ≤</span>
                  <input type="number" min={0} max={100} step={0.1} value={critMax} onChange={(event) => setCritMax(event.target.value)}
                    onFocus={clearZeroOnNumberFocus} onBlur={restoreZeroOnNumberBlur}
                    className="w-14 px-1 py-0.5 rounded bg-surface-800 border border-surface-700/50 text-[9px] text-surface-200 focus:outline-none focus:border-sky-400/60" />
                  <span className="text-[9px] text-surface-500">%</span>
                </div>
              </Section>

              <Section title="主词条允许方案" hint="默认不勾选；不勾该部位 = 不限，勾选一个或多个后按勾选项搜索">
                <div className="space-y-2">
                  <MainStatPicker label="时之沙" options={SANDS_MAINS} selected={mainStats.sands} onChange={(next) => setMainStats((current) => ({ ...current, sands: next }))} />
                  <MainStatPicker label="空之杯" options={[ELEM_MAIN[char?.element], ...GOBLET_MAINS.filter((key) => key !== ELEM_MAIN[char?.element])].filter(Boolean)} selected={mainStats.goblet} onChange={(next) => setMainStats((current) => ({ ...current, goblet: next }))} />
                  <MainStatPicker label="理之冠" options={CIRCLET_MAINS} selected={mainStats.circlet} onChange={(next) => setMainStats((current) => ({ ...current, circlet: next }))} />
                </div>
              </Section>

              <Section title="套装目标" hint={setLabel}>
                <div className="grid grid-cols-5 gap-1 max-h-28 overflow-y-auto pr-0.5">
                  {setOptions.map((option) => {
                    const active = sets.includes(option.key)
                    return (
                      <button key={option.key} onClick={() => toggleSet(option.key)} title={option.name}
                        aria-label={option.name}
                        className={`relative aspect-square rounded-lg border overflow-hidden transition-colors ${active ? 'border-amber-400 bg-amber-500/20' : 'border-surface-700/40 bg-surface-800/60 hover:border-amber-400/40'}`}>
                        <SetIcon filename={option.image} />
                        {active && <span className="absolute inset-0 ring-2 ring-amber-300 rounded-lg pointer-events-none" />}
                      </button>
                    )
                  })}
                </div>
                <div className="flex items-center justify-between mt-1">
                  <span className={`text-[9px] ${sets.length ? 'text-amber-300' : 'text-surface-500'}`}>{setLabel}</span>
                  {sets.length > 0 && <button onClick={() => setSets([])} className="text-[9px] text-surface-500 hover:text-red-300">清除</button>}
                </div>
              </Section>

              <Section title="穿戴范围">
                <div className="flex flex-col gap-1">
                  {[
                    { key: 'all', label: '全仓库（可拆任何人）' },
                    { key: 'unequipped', label: '仅未被其他人穿戴（可拆当前角色）' },
                  ].map((option) => (
                    <button key={option.key} onClick={() => setScope(option.key)}
                      className={`flex items-center gap-1.5 px-1.5 py-1 rounded border text-[9px] text-left ${scope === option.key ? 'bg-green-500/10 border-green-500/30 text-green-300' : 'bg-surface-800/40 border-surface-700/40 text-surface-500'}`}>
                      <span className={`w-2.5 h-2.5 rounded-full border ${scope === option.key ? 'border-green-400 bg-green-400' : 'border-surface-600'}`} />
                      {option.label}
                    </button>
                  ))}
                </div>
              </Section>

              </div>
              <div className="p-2 border-t border-white/10 shrink-0 space-y-1">
                <button onClick={run} disabled={running || !artifacts.length}
                  className="w-full flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-white text-[11px] font-medium">
                  {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                  {running ? '计算中…' : '开始计算'}
                </button>
                {error && <div className="rounded bg-red-500/10 border border-red-500/20 px-2 py-1 text-[9px] text-red-300">{error}</div>}
              </div>
            </div>

            <div className="flex-1 min-w-0 overflow-y-auto p-3 space-y-3">
              {!artifacts.length ? (
                <div className="flex h-full flex-col items-center justify-center gap-1 text-center text-surface-600">
                  <Gem className="h-8 w-8 opacity-40" aria-hidden="true" />
                  <div className="text-[11px]">当前账号没有 GOOD 圣遗物数据</div>
                  <div className="text-[9px]">先在「圣遗物」页导入 GOOD 快照</div>
                </div>
              ) : !result ? (
                <div className="flex h-full flex-col items-center justify-center gap-1 text-center text-surface-600">
                  <Sparkles className="h-8 w-8 opacity-40" aria-hidden="true" />
                  <div className="text-[11px]">设置需求后点击「开始计算」</div>
                  <div className="max-w-[280px] text-[9px]">会从 {artifacts.length} 件圣遗物中搜索满足主词条 / 套装 / 暴击率约束的最优组合</div>
                </div>
              ) : (
                <>
                  {initialLoadout && (
                    <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-2.5 py-1.5 text-[9px] leading-relaxed text-emerald-100">
                      已从「提瓦特实战分析局」带入 {initialLoadout.name || '当前配装'} 的配置{Object.keys(initialLoadout.analysis?.weights || {}).length ? '与整体成长权重' : ''}；下面「实战最佳搭配」会直接使用这套分析配置。
                    </div>
                  )}

                  <CombatArtifactSearchPanel
                    char={char}
                    charDetail={charDetail}
                    charDBMap={charDBMap}
                    good={good}
                    currentArtifacts={currentArtifacts}
                    recommendedArtifacts={result.artifacts || []}
                    requirements={optimizerRequirements}
                    initialConfig={combatConfig}
                    onApply={(build) => {
                      setResult(build)
                      setActivePlanId(null)
                      setError('')
                    }}
                    onOpenLab={openCombatLab}
                  />

                  <div className="grid gap-1.5 grid-cols-[repeat(auto-fit,minmax(140px,1fr))]">
                    <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 px-3 py-2">
                      <div className="text-[9px] text-surface-500">有效词条评分</div>
                      <div className="text-[20px] font-bold text-amber-300 tabular-nums">{result.score}</div>
                    </div>
                    <div className="rounded-xl border border-surface-700/40 bg-surface-800/40 px-3 py-2">
                      <div className="text-[9px] text-surface-500">暴击率（总）</div>
                      <div className="text-[20px] font-bold text-green-300 tabular-nums">{result.totalCritRate ?? result.critRate}%</div>
                      <div className="text-[8px] text-surface-500">圣遗物 {result.critRate}%</div>
                    </div>
                    <div className="rounded-xl border border-surface-700/40 bg-surface-800/40 px-3 py-2">
                      <div className="text-[9px] text-surface-500">有效命中</div>
                      <div className="text-[20px] font-bold text-surface-100 tabular-nums">{result.hits}</div>
                    </div>
                    <div className="rounded-xl border border-surface-700/40 bg-surface-800/40 px-3 py-2">
                      <div className="text-[9px] text-surface-500">套装</div>
                      <div className="mt-0.5 text-[11px] font-semibold leading-snug text-surface-100">
                        {result.setBonuses.map((bonus) => `${bonus.setName} ${bonus.count}`).join(' / ') || '散件'}
                      </div>
                    </div>
                  </div>

                  {result.optimizedBy === 'combat' && (
                    <div className="rounded-xl border border-sky-500/25 bg-sky-500/10 px-3 py-2 text-[10px] leading-relaxed text-sky-200">
                      这组是按当前实战期望伤害搜索的；有效词条评分仍按当前权重计算，仅作参考。
                    </div>
                  )}

                  {panel?.ok && (
                    <section className="rounded-xl border border-sky-500/20 bg-sky-500/5 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] font-medium text-sky-200">换装后面板估算</span>
                          <span className="text-[9px] text-surface-500">当前 → 新方案</span>
                        </div>
                        <span className="text-[9px] text-surface-500">差值估算，未计套装效果</span>
                      </div>
                      <div className="mt-2 grid gap-1.5 grid-cols-[repeat(auto-fit,minmax(150px,1fr))]">
                        {panel.rows.map((row) => <PanelStat key={row.key} row={row} />)}
                      </div>
                      <p className="mt-2 text-[9px] leading-relaxed text-surface-600">{panel.note}</p>
                    </section>
                  )}
                  {panel && !panel.ok && (
                    <div className="rounded-xl border border-surface-700/40 bg-surface-800/30 px-3 py-2 text-[10px] text-surface-500">{panel.note}</div>
                  )}

                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="flex items-center gap-1 text-[11px] font-medium text-surface-300">
                        方案圣遗物<span className="text-surface-500">{result.artifacts.length} 件</span>
                        {result.optimizedBy === 'combat' && (
                          <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[8px] font-normal text-sky-300">实战优化</span>
                        )}
                      </h3>
                      <span className="text-[9px] text-surface-500">绿色 = 计入有效词条</span>
                    </div>
                    <div className="grid gap-2 grid-cols-[repeat(auto-fit,minmax(118px,1fr))]">
                      {result.artifacts.map((artifact) => (
                        <ResultArtifact
                          key={artifact.slotKey}
                          artifact={artifact}
                          mainStat={result.mainStats.find((stat) => stat.slotKey === artifact.slotKey)}
                          weights={weights}
                        />
                      ))}
                    </div>
                  </div>

                  {result.substats.filter((stat) => Number(weights[stat.key] || 0) > 0).length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {result.substats.filter((stat) => Number(weights[stat.key] || 0) > 0).map((stat) => (
                        <span key={stat.key} className="rounded-md border border-surface-700/40 bg-surface-800/60 px-1.5 py-0.5 text-[9px] text-surface-400">
                          {statLabel(stat.key)} <span className="text-green-300">{stat.rolls}</span>
                        </span>
                      ))}
                    </div>
                  )}

                  {result.setBonuses.length > 0 && (
                    <div className="space-y-1 rounded-xl border border-surface-700/40 bg-surface-800/30 px-3 py-2">
                      <div className="text-[9px] font-medium text-surface-500">套装效果</div>
                      <div className="flex flex-wrap gap-1">
                        {result.setBonuses.map((bonus) => (
                          <span key={bonus.setKey} className="rounded-md border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-200">
                            {bonus.setName} ×{bonus.count}
                          </span>
                        ))}
                      </div>
                      {result.setBonuses.map((bonus) => (
                        ((bonus.count >= 4 && bonus.fourPieceBonus) || (bonus.count >= 2 && bonus.twoPieceBonus)) ? (
                          <div key={`${bonus.setKey}-text`} className="text-[9px] leading-relaxed text-surface-400">
                            <span className="text-surface-300">{bonus.setName}</span>
                            {bonus.count >= 4 && bonus.fourPieceBonus && <span> · 4件套：{bonus.fourPieceBonus}</span>}
                            {bonus.count >= 2 && bonus.twoPieceBonus && <span> · 2件套：{bonus.twoPieceBonus}</span>}
                          </div>
                        ) : null
                      ))}
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[9px] text-surface-500">结果基于当前 GOOD 快照；强化 / 更换后需重新计算</div>
                    <div className="flex shrink-0 items-center gap-1">
                      <input value={planName} onChange={(event) => setPlanName(event.target.value)}
                        placeholder="方案名称" className="w-28 rounded-md border border-surface-700/50 bg-surface-800 px-1.5 py-1 text-[10px] text-surface-200 placeholder:text-surface-600 focus:outline-none focus:border-sky-400/60" />
                      <button onClick={openCombatLab} className="flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-1 text-[10px] text-amber-200 hover:bg-amber-500/25" title="在提瓦特实战分析局里分析当前面板与推荐配装"><Crosshair className="h-3 w-3" />实战分析</button>
                      <button onClick={savePlan} className="flex items-center gap-1 rounded-md bg-green-600 px-2 py-1 text-[10px] text-white hover:bg-green-500"><Save className="h-3 w-3" />保存方案</button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2">
            {loadingPlans ? (
              <div className="flex items-center justify-center py-12 text-surface-500"><Loader2 className="w-4 h-4 animate-spin" /></div>
            ) : !plans.length ? (
              <div className="flex flex-col items-center justify-center py-12 text-center text-surface-600 gap-1">
                <Layers className="w-8 h-8 opacity-40" />
                <div className="text-[10px]">还没有保存的配装方案</div>
                <div className="text-[8px]">在「配装」页计算后保存，之后可以并排比较</div>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between text-[9px] text-surface-500">
                  <span>选择 1-2 个方案进行并排比较</span>
                  <span>{selectedPlans.length} / 2 已选</span>
                </div>
                <div className="grid gap-1.5 grid-cols-[repeat(auto-fit,minmax(240px,1fr))]">
                  {plans.map((plan) => (
                    <div key={plan.id} className={`rounded-lg border p-2 ${selectedPlans.includes(plan.id) ? 'border-amber-500/50 bg-amber-500/5' : 'border-surface-700/40 bg-surface-800/30'}`}>
                      <div className="flex items-center gap-1">
                        <button onClick={() => toggleCompare(plan.id)}
                          className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${selectedPlans.includes(plan.id) ? 'bg-amber-500/25 border-amber-400 text-amber-200' : 'border-surface-600 text-transparent'}`}>
                          <Check className="w-3 h-3" />
                        </button>
                        <span className="text-[10px] text-surface-200 truncate flex-1">{plan.name}</span>
                        {plan.combat && <span className="shrink-0 rounded bg-sky-500/15 px-1 py-0.5 text-[7px] text-sky-300">实战</span>}
                        <button onClick={() => deletePlan(plan.id)} className="text-surface-600 hover:text-red-300"><Trash2 className="w-3 h-3" /></button>
                      </div>
                      <div className="mt-1 text-[9px] text-surface-500">
                        评分 <span className="text-amber-300">{plan.result?.score ?? '?'}</span> · 暴击率 <span className="text-green-300">{plan.result?.critRate ?? '?'}%</span>
                      </div>
                      <div className="text-[9px] text-surface-500 truncate">{plan.result?.setBonuses?.map((bonus) => `${bonus.setName} ${bonus.count}`).join(' / ') || '散件'}</div>
                      <div className="mt-1 flex items-center justify-between">
                        <span className="text-[8px] text-surface-600">{String(plan.createdAt || '').slice(0, 10)}</span>
                        <button onClick={() => loadPlan(plan)}
                          className="inline-flex items-center gap-1 rounded-md bg-green-600 px-3 py-1.5 text-[11px] font-semibold text-white shadow-sm shadow-green-950/30 hover:bg-green-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-green-300/70"
                          title="载入该方案的配装与实战分析配置">
                          <Play className="h-3 w-3" />载入配置
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {compare.length > 0 && (
                  <div className="rounded-lg border border-surface-700/40 overflow-hidden">
                    <div className="grid grid-cols-[100px_1fr_1fr] gap-1 bg-surface-800/60 px-2 py-1.5 text-[8px] text-surface-500">
                      <span>对比项</span>
                      {compare.map((plan) => <span key={plan.id} className="truncate">{plan.name}</span>)}
                    </div>
                    {[
                      ['评分', (plan) => plan.result?.score ?? '—'],
                      ['暴击率', (plan) => `${plan.result?.critRate ?? '—'}%`],
                      ['有效命中', (plan) => plan.result?.hits ?? '—'],
                      ['套装', (plan) => plan.result?.setBonuses?.map((bonus) => `${bonus.setName} ${bonus.count}`).join(' / ') || '散件'],
                      ...SLOT_ORDER.map((slot) => [SLOT_NAME[slot], (plan) => {
                        const artifact = plan.result?.artifacts?.find((item) => item.slotKey === slot)
                        return artifact ? `${artifact.pieceName || artifact.setName} +${artifact.level} · ${statLabel(artifact.mainStatKey)}` : '—'
                      }]),
                    ].map(([label, getter]) => (
                      <div key={label} className="grid grid-cols-[100px_1fr_1fr] gap-1 px-2 py-1 border-t border-surface-800/70 text-[8px]">
                        <span className="text-surface-500">{label}</span>
                        {compare.map((plan) => <span key={plan.id} className="text-surface-300 truncate" title={String(getter(plan))}>{getter(plan)}</span>)}
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>,
    host || document.body,
    )}
    </>
  )
}
