import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronDown, Loader2, RefreshCw, Sparkles, Wand2 } from 'lucide-react'
import artifactMainStats from '../../data/artifact-main-stats.json'
import { mainStatNumber } from '../../utils/artifactStats.mjs'
import { apiArtifactTotals, goodArtifactTotals } from '../../utils/characterPanel.mjs'
import {
  artifactSetCounts, buildRecommendedPanel, buildTeammatePanel, panelFromApi,
} from '../../utils/combatAnalysis.mjs'
import {
  computeCombat, damageTypeMeta, elementKey, panelFromFinals, REACTIONS,
} from '../../utils/combatV2.mjs'
import { searchCombatArtifacts } from '../../utils/combatArtifactSearch.mjs'
import { summarizeArtifacts } from '../../utils/artifactOptimizer.mjs'
import { ResultArtifact } from './ArtifactResultCard'
import { fmt, fixed } from './combat/combatV2Shared.jsx'

const SLOT_ORDER = ['flower', 'plume', 'sands', 'goblet', 'circlet']

function configSummary(config) {
  if (!config) return null
  const type = damageTypeMeta(config.damageType)
  const reaction = REACTIONS[config.reaction] || REACTIONS.none
  const multiplier = (config.skill?.terms || []).reduce((sum, term) => sum + (Number(term.multiplier) || 0), 0)
  return {
    type: type.label,
    reaction: reaction.short || reaction.label,
    multiplier,
    skillName: config.skill?.name || '自定义倍率',
    enemy: config.enemy || { level: 95, resistance: 10 },
    resonance: (config.resonance || []).length,
    buffs: (config.buffs || []).length,
    packages: (config.packages || []).length,
  }
}

function usableConfig(config) {
  return Boolean(config && typeof config === 'object' && config.version === 2 && Array.isArray(config.skill?.terms))
}

export default function CombatArtifactSearchPanel({
  char, charDetail, charDBMap, good, currentArtifacts = [], recommendedArtifacts = [],
  requirements = {}, initialConfig = null, onApply, onOpenLab,
}) {
  const [open, setOpen] = useState(false)
  const [config, setConfig] = useState(() => (usableConfig(initialConfig) ? initialConfig : null))
  const [configSource, setConfigSource] = useState(() => (usableConfig(initialConfig) ? '当前方案' : ''))
  const [loadingConfig, setLoadingConfig] = useState(false)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  const [found, setFound] = useState(null)

  useEffect(() => {
    if (usableConfig(initialConfig)) {
      setConfig(initialConfig)
      setConfigSource('当前方案')
    }
  }, [initialConfig])

  const loadLatestConfig = useCallback(async () => {
    if (!char?.id) return
    setLoadingConfig(true)
    try {
      const res = await window.electronAPI?.combatLabLatestConfig?.(char.id)
      if (res?.success && usableConfig(res.config)) {
        setConfig(res.config)
        setConfigSource(`实战分析局 · ${res.loadoutName || '最近配装'}`)
        setError('')
      } else if (!config) {
        setConfig(null)
        setConfigSource('')
      }
    } catch (e) {
      setError(e.message || '读取实战配置失败')
    } finally {
      setLoadingConfig(false)
    }
  }, [char?.id, config])

  useEffect(() => {
    if (usableConfig(config)) return
    loadLatestConfig()
  }, [char?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const element = elementKey(char?.element || charDetail?.base?.element)
  const mainRow = charDBMap?.[char?.id] || null
  const mainWeapon = useMemo(() => {
    const goodChar = (good?.characters || []).find((item) => Number(item.id) === Number(char?.id))
    const key = goodChar?.key || ''
    return (good?.weapons || []).find((item) => (
      (key && item.location === key) || Number(item.locationId) === Number(char?.id)
    )) || null
  }, [good, char?.id])

  const currentSetCounts = useMemo(() => artifactSetCounts(currentArtifacts), [currentArtifacts])

  const currentFromApi = useMemo(() => {
    const api = panelFromApi(charDetail, element)
    const apiHasRelics = (charDetail?.relics || []).length > 0
    return api.atk > 0 && api.hp > 0 && (apiHasRelics || currentArtifacts.length === 0)
  }, [charDetail, element, currentArtifacts])

  const currentTotals = useMemo(() => (
    currentFromApi
      ? apiArtifactTotals(charDetail?.relics || [])
      : goodArtifactTotals(currentArtifacts, (artifact) => mainStatNumber(artifactMainStats, artifact.rarity, artifact.level, artifact.mainStatKey))
  ), [currentFromApi, charDetail, currentArtifacts])

  const currentPanel = useMemo(() => {
    try {
      const raw = currentFromApi
        ? panelFromApi(charDetail, element)
        : buildTeammatePanel({
            charRow: mainRow,
            weapon: mainWeapon,
            artifacts: currentArtifacts,
            level: Number(charDetail?.base?.level) || 90,
            element,
            mainStatTable: artifactMainStats,
          })
      return panelFromFinals(raw, currentTotals)
    } catch (_) {
      return null
    }
  }, [currentFromApi, charDetail, element, mainRow, mainWeapon, currentArtifacts, currentTotals])

  const recommendedBasePanel = useMemo(() => (
    currentFromApi || !currentPanel ? null : {
      ...currentPanel,
      normalDmg: 0, chargedDmg: 0, plungeDmg: 0, skillDmg: 0, burstDmg: 0, reactionBonus: 0,
    }
  ), [currentFromApi, currentPanel])

  const allSetNames = useMemo(() => {
    const map = {}
    for (const artifact of [...(good?.artifacts || []), ...currentArtifacts, ...recommendedArtifacts]) {
      if (artifact?.setKey) map[artifact.setKey] = artifact.setName || artifact.setKey
    }
    return map
  }, [good, currentArtifacts, recommendedArtifacts])

  const buildPanelForArtifacts = useCallback((candidateArtifacts) => {
    if (!candidateArtifacts?.length) return null
    try {
      const nextSetCounts = artifactSetCounts(candidateArtifacts)
      const raw = buildRecommendedPanel({
        charDetail,
        currentArtifacts,
        nextArtifacts: candidateArtifacts,
        currentSetCounts,
        nextSetCounts,
        element,
        currentTotals,
        basePanel: recommendedBasePanel,
        mainStatTable: artifactMainStats,
        conditions: { mystic: false, moonPhase: 'initial', nightsoul: false },
        setNames: allSetNames,
      })
      const nextTotals = goodArtifactTotals(candidateArtifacts, (artifact) => mainStatNumber(artifactMainStats, artifact.rarity, artifact.level, artifact.mainStatKey))
      return panelFromFinals(raw.panel, nextTotals)
    } catch (_) {
      return null
    }
  }, [charDetail, currentArtifacts, currentSetCounts, element, currentTotals, recommendedBasePanel, allSetNames])

  const profiles = useMemo(() => {
    const out = []
    const seen = new Set()
    const add = (weights, label) => {
      const clean = {}
      for (const [key, value] of Object.entries(weights || {})) {
        const n = Number(value)
        if (Number.isFinite(n) && n > 0) clean[key] = n
      }
      if (!Object.keys(clean).length) return
      const signature = JSON.stringify(Object.keys(clean).sort().map((key) => [key, Math.round(clean[key] * 1000) / 1000]))
      if (seen.has(signature)) return
      seen.add(signature)
      out.push({ weights: clean, label })
    }
    add(requirements?.weights, '配装权重')
    const scaling = new Set((config?.skill?.terms || []).filter((term) => Number(term.multiplier) > 0).map((term) => term.stat))
    if (scaling.has('hp')) add({ hp_: 1, critRate_: 1, critDMG_: 1 }, '生命')
    if (scaling.has('def')) add({ def_: 1, critRate_: 1, critDMG_: 1 }, '防御')
    if (scaling.has('em')) add({ eleMas: 1, critRate_: 1, critDMG_: 1 }, '精通')
    if (scaling.has('atk') || !scaling.size) add({ atk_: 1, critRate_: 1, critDMG_: 1 }, '攻击')
    add({ critRate_: 1, critDMG_: 1 }, '双暴')
    if (config?.reaction && config.reaction !== 'none') add({ eleMas: 1 }, '反应精通')
    add({ enerRech_: 1 }, '充能')
    return out
  }, [config, requirements])

  const summary = useMemo(() => configSummary(config), [config])

  const runSearch = () => {
    if (running) return
    setOpen(true)
    if (!usableConfig(config)) {
      setError('还没有可用的实战配置。先到提瓦特实战分析局配置技能倍率 / 增益并保存，或载入带实战配置的旧方案。')
      return
    }
    if (!(good?.artifacts || []).length) {
      setError('当前账号没有 GOOD 圣遗物数据，无法搜索。')
      return
    }
    setRunning(true)
    setError('')
    setTimeout(() => {
      try {
        const evaluator = (candidateArtifacts) => {
          const panel = buildPanelForArtifacts(candidateArtifacts)
          if (!panel) return -Infinity
          return computeCombat(panel, config).total.expected
        }
        const orderedCurrent = SLOT_ORDER.map((slot) => currentArtifacts.find((artifact) => artifact.slotKey === slot)).filter(Boolean)
        const seedBuilds = [orderedCurrent, recommendedArtifacts].filter((build) => build.length === SLOT_ORDER.length)
        const result = searchCombatArtifacts({
          artifacts: good?.artifacts || [],
          requirements: requirements || {},
          weightProfiles: profiles,
          evaluate: evaluator,
          seedBuilds,
          options: {
            perProfile: 6,
            maxPerSlot: 36,
            patternLimit: 4,
            passes: 2,
            mainStatTable: artifactMainStats,
          },
        })
        if (!result) {
          setFound(null)
          setError('没有找到满足主词条 / 套装 / 暴击率约束的组合。')
          return
        }
        const panel = buildPanelForArtifacts(result.artifacts)
        if (!panel) {
          setFound(null)
          setError('找到了组合，但无法构建实战面板。')
          return
        }
        const damage = computeCombat(panel, config)
        const artifactSummary = summarizeArtifacts(result.artifacts, {
          weights: requirements?.weights || {},
          mainStatTable: artifactMainStats,
          critOffset: Number(requirements?.critOffset) || 0,
        })
        setFound({
          ...artifactSummary,
          artifacts: result.artifacts,
          expected: damage.total.expected,
          evaluations: result.evaluations,
          patterns: result.patterns,
          configLabel: configSource || '实战分析局',
        })
      } catch (e) {
        setError(`搜索失败：${e.message || e}`)
      } finally {
        setRunning(false)
      }
    }, 30)
  }

  const openLab = () => {
    if (typeof onOpenLab === 'function') {
      onOpenLab()
      return
    }
    setError('无法打开实战分析局。请到终端 → 提瓦特实战分析局。')
  }

  return (
    <section className="rounded-xl border border-sky-500/20 bg-sky-500/5" data-combat-artifact-search="">
      <div className="flex flex-wrap items-center gap-2 px-2.5 py-1.5">
        <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} className="flex min-w-0 items-center gap-1.5 text-left">
          <Wand2 className="h-3.5 w-3.5 shrink-0 text-sky-300" />
          <span className="text-[10px] font-medium text-sky-200">实战最佳搭配</span>
          <ChevronDown className={`h-3 w-3 shrink-0 text-surface-500 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
        <span className="hidden min-w-0 flex-1 truncate text-[8px] text-surface-500 lg:inline">
          按实战分析局保存的技能 / 增益 / 敌人参数搜索 5 件圣遗物组合；主词条 / 套装 / 暴击率 / 穿戴范围沿用左侧约束
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          {summary && (
            <span className="hidden max-w-[18rem] truncate rounded border border-sky-500/20 bg-sky-500/10 px-1.5 py-0.5 text-[8px] text-sky-200 xl:inline">
              {summary.type} · {summary.skillName} {fixed(summary.multiplier, 1)}% · {summary.buffs} 条增益 / {summary.packages} 包
            </span>
          )}
          <button type="button" onClick={loadLatestConfig} disabled={loadingConfig}
            className="inline-flex items-center gap-1 rounded border border-surface-700/60 px-1.5 py-0.5 text-[8px] text-surface-300 hover:border-sky-400/50 disabled:opacity-40">
            {loadingConfig ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : <RefreshCw className="h-2.5 w-2.5" />}刷新配置
          </button>
          <button type="button" onClick={openLab} className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[8px] text-emerald-200 hover:bg-emerald-500/20">
            去实战分析局
          </button>
          <button type="button" onClick={runSearch} disabled={running || !usableConfig(config)}
            className="inline-flex items-center gap-1 rounded bg-sky-500/15 px-2 py-1 text-[9px] text-sky-200 hover:bg-sky-500/25 disabled:opacity-40">
            {running ? <Sparkles className="h-3 w-3 animate-spin" /> : <Wand2 className="h-3 w-3" />}
            {running ? '搜索中…' : found ? '重新搜索' : '搜索实战最佳搭配'}
          </button>
        </div>
      </div>

      {open && (
        <div className="space-y-2 border-t border-sky-500/15 p-2.5">
          {!usableConfig(config) ? (
            <div className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-[9px] leading-relaxed text-amber-100">
              还没有可用的实战配置。到「提瓦特实战分析局」选好角色、技能倍率与增减益并保存后，这里会自动读取最近一套配装的分析配置；也可以直接载入带实战配置的旧方案。
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-1 text-[8px] text-surface-400">
              <span className="rounded border border-surface-700/50 bg-surface-900/50 px-1.5 py-0.5">{summary.type}</span>
              <span className="rounded border border-surface-700/50 bg-surface-900/50 px-1.5 py-0.5">{summary.reaction}</span>
              <span className="rounded border border-surface-700/50 bg-surface-900/50 px-1.5 py-0.5">{summary.skillName} · {fixed(summary.multiplier, 1)}%</span>
              <span className="rounded border border-surface-700/50 bg-surface-900/50 px-1.5 py-0.5">怪物 Lv.{summary.enemy.level} / 抗 {fixed(summary.enemy.resistance, 1)}%</span>
              <span className="text-surface-500">配置来源：{configSource || '实战分析局'}</span>
            </div>
          )}
          {error && <div className="rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[8px] text-rose-200">{error}</div>}
          <div className="text-[8px] leading-relaxed text-surface-500">
            只计主副词条与 2 件套面板差；4 件套 / 武器 / 命座等条件效果仍需增减益包补入；搜索式局部最优。
          </div>
          {found && (
            <>
              <div className="grid gap-1.5 sm:grid-cols-3">
                <div className="rounded border border-surface-700/40 bg-surface-900/40 px-2 py-1.5">
                  <div className="text-[8px] text-surface-500">实战最佳期望</div>
                  <div className="font-mono text-[14px] text-sky-200">{fmt(found.expected)}</div>
                </div>
                <div className="rounded border border-surface-700/40 bg-surface-900/40 px-2 py-1.5">
                  <div className="text-[8px] text-surface-500">评估组合</div>
                  <div className="font-mono text-[14px] text-surface-200">{found.evaluations}</div>
                </div>
                <div className="rounded border border-surface-700/40 bg-surface-900/40 px-2 py-1.5">
                  <div className="text-[8px] text-surface-500">配置</div>
                  <div className="truncate text-[9px] text-surface-300">{found.configLabel}</div>
                </div>
              </div>
              <div className="grid gap-2 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
                {found.artifacts.map((artifact) => (
                  <ResultArtifact
                    key={artifact.slotKey}
                    artifact={artifact}
                    mainStat={found.mainStats?.find((stat) => stat.slotKey === artifact.slotKey)}
                    weights={requirements?.weights || {}}
                  />
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {found.setBonuses?.map((bonus) => (
                  <span key={bonus.setKey} className="rounded border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 text-[8px] text-amber-200">
                    {bonus.setName} ×{bonus.count}
                  </span>
                ))}
                <button type="button" onClick={() => onApply?.(found)} disabled={typeof onApply !== 'function'}
                  className="ml-auto rounded bg-green-500/15 px-2 py-1 text-[9px] text-green-200 hover:bg-green-500/25 disabled:opacity-40">
                  应用为配装方案
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  )
}
