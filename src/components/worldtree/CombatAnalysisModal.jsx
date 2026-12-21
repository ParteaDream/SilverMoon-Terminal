import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Calculator, ChevronDown, Crosshair, Gauge, Layers, Package, Plus, RefreshCw, Sparkles,
  Target, Trash2, Users, Wand2, X,
} from 'lucide-react'
import useOverlay from '../../hooks/useOverlay'
import { useWorldTreeOverlayHost } from './WorldTreeOverlayHost'
import { clearZeroOnNumberFocus, restoreZeroOnNumberBlur } from '../../utils/numberInput.js'
import { useDb } from '../../context/DbContext'
import artifactMainStats from '../../data/artifact-main-stats.json'
import { mainStatNumber } from '../../utils/artifactStats.mjs'
import {
  apiArtifactTotals, apiSubstatTotals, goodArtifactTotals, goodSubstatTotals,
} from '../../utils/characterPanel.mjs'
import {
  artifactSetCounts, buildRecommendedPanel, buildSelfBuffs, buildTeammatePanel, panelFromApi,
} from '../../utils/combatAnalysis.mjs'
import {
  buildArtifactCandidateEntries, buildTeammateCandidateEntries, buildWeaponCandidateEntries, convertLegacyBuffs,
} from '../../utils/combatCandidates.mjs'
import { SLOTS, summarizeArtifacts } from '../../utils/artifactOptimizer.mjs'
import { searchCombatArtifacts } from '../../utils/combatArtifactSearch.mjs'
import {
  DAMAGE_TYPE_LIST, DAMAGE_TYPES, ELEMENT_LABELS, REACTION_LIST, REACTIONS, RESONANCES, RESONANCE_LIST,
  computeCombat, damageTypeMeta, elementKey, holisticCombatGains, marginalCombatGains,
  normalizePanel, parseSkillTerms, panelFromFinals, statDef,
} from '../../utils/combatV2.mjs'
import {
  accountConfigForOwner, comboBelongsToCharacter, comboConfigForEngine, comboSummary,
  combosForCharacter, createPackageInstance, flattenPackageBuffs, switchInstanceVariant, variantLabel,
} from '../../utils/combatPackages.mjs'
import BuffEditorModal from './combat/BuffEditorModal'
import CombatProcess from './combat/CombatProcess'
import CombatPackageLibraryModal from './combat/CombatPackageLibraryModal'
import CombatPackageShelf from './combat/CombatPackageShelf'
import CombatCombosSection from './combat/CombatCombosSection'
import SavePackageModal from './combat/SavePackageModal'
import { ResultArtifact } from './ArtifactResultCard'
import {
  Chip, EntryRow, MiniField, Section, SelectField, fmt, fixed, pct,
} from './combat/combatV2Shared.jsx'

const SKILL_TAG_LABELS = { normal: '普通攻击', charged: '重击', plunge: '下落攻击', skill: '元素战技', burst: '元素爆发' }
const NON_DAMAGE_ROW = /消耗|持续|冷却|治疗|回复|次数|时间|能量|上限|加成|提升|提高|降低|减免|吸收|免疫|抗性|间隔|比例|护盾|附着|产球|移速|体力|重置|层数|计数/
const STAT_KEY_TO_GOOD = {
  atkPct: 'atk_', atkFlat: 'atk', hpPct: 'hp_', hpFlat: 'hp', defPct: 'def_', defFlat: 'def',
  em: 'eleMas', critRate: 'critRate_', critDMG: 'critDMG_', er: 'enerRech_',
}


function parseTalentTable(row) {
  if (!row) return null
  let table = row.skill_table
  if (typeof table === 'string') {
    try { table = JSON.parse(table) } catch (_) { table = null }
  }
  return table
}

function talentMapFor(rows = []) {
  const out = {}
  for (const row of rows) if (row?.type) out[row.type] = row
  return out
}

function inferTags(type, label = '') {
  if (type === 'normal_attack') {
    if (/重击/.test(label)) return ['charged']
    if (/下落|落地/.test(label)) return ['plunge']
    return ['normal']
  }
  if (type === 'elemental_skill') return ['skill']
  if (type === 'elemental_burst') return ['burst']
  return ['normal']
}

function optionsForTalent(talent, level = 10) {
  const table = parseTalentTable(talent)
  const rows = table?.rows || []
  const index = Math.max(0, Math.min(14, Number(level || 10) - 1))
  return rows.map((row, rowIndex) => {
    const label = String(row?.label || `第 ${rowIndex + 1} 段`)
    const raw = String(row?.values?.[index] ?? '').trim()
    if (!raw || !raw.includes('%')) return null
    if (!/伤害|倍率/.test(label)) return null
    if (NON_DAMAGE_ROW.test(label)) return null
    const parsed = parseSkillTerms(raw)
    if (!parsed.variants.length) return null
    return {
      index: rowIndex,
      label,
      raw,
      variants: parsed.variants,
      terms: parsed.terms,
      hits: parsed.hits,
      tags: inferTags(talent?.type, label),
      talentName: talent?.name_zh || talent?.type || '技能',
      talentType: talent?.type || 'normal_attack',
      variantsCount: parsed.variants.length,
    }
  }).filter(Boolean)
}

function defaultSkill(element) {
  return {
    terms: [{ stat: 'atk', multiplier: 0, hits: 1 }],
    tags: ['skill'],
    hits: 1,
    name: '',
    manual: false,
    coefficient: undefined,
    level: 10,
  }
}

function migrateOldConfig(saved = {}, element = 'pyro') {
  if (!saved || typeof saved !== 'object') return null
  if (saved.version === 2) return saved
  if (!saved.manualBuffs && !saved.enemyShred && !saved.reaction && !saved.talentId) return null
  const reactionMap = {
    none: 'none', vaporize: 'vaporizeWeak', vaporizeStrong: 'vaporizeStrong',
    melt: 'meltWeak', meltStrong: 'meltStrong', overload: 'overload',
    electroCharged: 'electroCharged', superconduct: 'superconduct', shatter: 'shatter',
    swirl: 'swirl', burning: 'burning', bloom: 'bloom', hyperbloom: 'hyperbloom',
    burgeon: 'burgeon', aggravate: 'aggravate', spread: 'spread',
  }
  const damageType = saved.reaction === 'lunarBloom'
    ? 'lunarBloom'
    : (saved.damageType === 'physical' ? 'physical' : element)
  const buffs = []
  for (const [index, old] of (saved.manualBuffs || []).entries()) {
    if (!old || typeof old !== 'object') continue
    const stats = { ...(old.stats || {}) }
    if (old.enemy) {
      buffs.push({
        id: `migrated-enemy-${index}`,
        kind: 'debuff',
        label: old.label || '旧版敌方减益',
        enabled: true,
        stats: {
          ...(old.enemy.resShred ? { resShred: old.enemy.resShred } : {}),
          ...(old.enemy.defShred ? { defShred: old.enemy.defShred } : {}),
          ...(old.enemy.vulnerability ? { enemyDmgBonus: old.enemy.vulnerability } : {}),
        },
        scope: old.enemy.element && old.enemy.element !== 'all' ? { elements: [old.enemy.element] } : {},
        source: { type: 'enemy', name: '旧版敌方减益', tag: '' },
      })
      continue
    }
    if (stats.reactionFlat) {
      stats.lunarDmg = (stats.lunarDmg || 0) + Number(stats.reactionFlat)
      delete stats.reactionFlat
    }
    if (stats.flatDamage) {
      buffs.push({
        id: `migrated-feather-${index}`,
        kind: 'buff',
        label: old.label || '旧版羽毛',
        enabled: true,
        stats: {},
        feather: { basis: 'fixed', stat: 'atk', ratio: 0, flat: Number(stats.flatDamage) || 0, hits: Number(old.hits) || 1 },
        scope: {},
        source: { type: old.kind === 'debuff' ? 'enemy' : 'manual', name: old.source || '旧版手动增益', tag: '' },
      })
      delete stats.flatDamage
    }
    if (Object.keys(stats).length) {
      const scope = {}
      const tags = old.appliesTo || []
      const elementScopes = tags.filter((tag) => ELEMENT_LABELS[tag])
      const skillScopes = tags.filter((tag) => SKILL_TAG_LABELS[tag])
      if (elementScopes.length) scope.elements = elementScopes
      if (skillScopes.length) scope.skillTags = skillScopes
      buffs.push({
        id: `migrated-buff-${index}`,
        kind: old.kind === 'debuff' ? 'debuff' : 'buff',
        label: old.label || '旧版手动增益',
        enabled: old.enabled !== false,
        stats,
        scope,
        source: { type: 'manual', name: old.source || '旧版手动增益', tag: '' },
      })
    }
  }
  if (saved.enemyShred?.res || saved.enemyShred?.def) {
    buffs.push({
      id: 'migrated-enemy-shred',
      kind: 'debuff',
      label: `旧版敌方减益（抗性 -${saved.enemyShred.res || 0}% / 防御 -${saved.enemyShred.def || 0}%）`,
      enabled: true,
      stats: {
        ...(saved.enemyShred.res ? { resShred: Number(saved.enemyShred.res) } : {}),
        ...(saved.enemyShred.def ? { defShred: Number(saved.enemyShred.def) } : {}),
      },
      scope: {},
      source: { type: 'enemy', name: '旧版敌方减益', tag: '' },
    })
  }
  return {
    version: 2,
    damageType,
    reaction: damageType === 'lunarBloom' ? 'none' : (reactionMap[saved.reaction] || 'none'),
    resistanceElement: '',
    skill: saved.skill && saved.skill.terms ? saved.skill : {
      ...defaultSkill(element),
      terms: [{ stat: saved.scaleOverride || 'atk', multiplier: Number(saved.multiplierOverride) || 0, hits: 1 }],
      tags: ['skill'],
    },
    enemy: { level: Number(saved.enemyLevel) || 95, resistance: saved.enemyRes != null ? Number(saved.enemyRes) : 10 },
    resonance: Array.isArray(saved.resonance) ? saved.resonance.slice(0, 2) : [],
    buffs,
    options: { transformativeTriggers: 1, catalyzeTriggers: 1, levelCoefficient: undefined },
    packages: [],
    talentId: saved.talentId ?? null,
    level: Number(saved.level) || 10,
    rowIndex: Number(saved.rowIndex) || 0,
    variant: Number(saved.variant) || 0,
    migrated: true,
  }
}

function DamageCard({ title, sub, result, delta }) {
  if (!result) {
    return (
      <div className="rounded-xl border border-dashed border-surface-700/50 bg-surface-900/30 p-2.5">
        <div className="text-[10px] font-medium text-surface-300">{title}</div>
        <div className="mt-2 text-[10px] text-surface-500">{sub || '没有可计算的方案'}</div>
      </div>
    )
  }
  return (
    <div data-damage-card={title} className="rounded-xl border border-surface-700/50 bg-surface-800/40 p-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[10px] font-medium text-surface-200">{title}</div>
          <div className="mt-0.5 truncate text-[8px] text-surface-500">{sub}</div>
        </div>
        {delta != null && (
          <span className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-medium ${delta >= 0 ? 'bg-green-500/15 text-green-300' : 'bg-red-500/15 text-red-300'}`}>
            {delta >= 0 ? '+' : ''}{delta.toFixed(1)}%
          </span>
        )}
      </div>
      <div className="mt-1.5 font-mono text-[21px] font-semibold leading-none text-amber-200 tabular-nums">{fmt(result.total.expected)}</div>
      <div className="mt-1 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[8px] text-surface-400">
        <span>非暴击 {fmt(result.total.nonCrit)}</span>
        <span>暴击 {fmt(result.total.crit)}</span>
        <span>期望 ×{fixed(result.crit.expected, 3)}</span>
      </div>
      <div className="mt-1.5 grid grid-cols-2 gap-1 text-[8px] text-surface-400">
        <span>主伤害 {fmt(result.mainDamage.expected)}</span>
        <span>剧变 {result.transformativeDamage ? fmt(result.transformativeDamage.expected) : '—'}</span>
        <span>擢升 ×{fixed(result.ascension.multiplier, 3)}</span>
        <span>抗性 ×{fixed(result.resistance.multiplier, 3)}</span>
      </div>
      {result.feathers?.length > 0 && (
        <div className="mt-1.5 rounded bg-surface-950/50 px-1.5 py-1 text-[8px] text-surface-400">
          羽毛：{result.feathers.map((feather) => `${feather.label || '羽毛'} ${fmt(feather.value)}`).join('；')}
        </div>
      )}
    </div>
  )
}

function GrowthRow({ label, gain, gainPct, weight, rolls, weightClass = 'text-surface-500' }) {
  return (
    <div data-growth-row="" className="min-w-0 rounded border border-surface-700/40 bg-surface-900/40 px-1.5 py-1 text-[8px]">
      <div className="flex min-w-0 items-start justify-between gap-1.5">
        <span className="min-w-0 break-words leading-tight text-surface-300">{label}</span>
        <span
          data-growth-weight=""
          className={`shrink-0 rounded bg-surface-800/70 px-1 font-mono leading-tight ${weightClass}`}
          title={`权重 ${weight.toFixed(2)}`}
        >
          {weight.toFixed(2)}
        </span>
      </div>
      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono leading-tight">
        <span className="whitespace-nowrap text-surface-300">+{fmt(gain)}</span>
        <span className="whitespace-nowrap text-green-300">{pct(gainPct)}</span>
        {rolls != null && <span className="whitespace-nowrap text-surface-500">{rolls ? `${rolls}条` : '估算'}</span>}
      </div>
    </div>
  )
}

function PanelCompare({ currentPanel, recommendedPanel, currentResult, recommendedResult, currentFromApi, element }) {
  if (!currentPanel) return null
  const isNormal = currentResult?.damageTypeMeta?.kind === 'normal'
  const rows = [
    ['攻击力', (panel) => fmt(panel?.atk), (result) => fmt(result?.stats?.atk)],
    ['生命值', (panel) => fmt(panel?.hp), (result) => fmt(result?.stats?.hp)],
    ['防御力', (panel) => fmt(panel?.def), (result) => fmt(result?.stats?.def)],
    ['元素精通', (panel) => fmt(panel?.em), (result) => fmt(result?.stats?.em)],
    ['暴击率', (panel) => `${fixed(panel?.critRate, 1)}%`, (result) => `${fixed(result?.crit?.rate, 1)}%`],
    ['暴击伤害', (panel) => `${fixed(panel?.critDMG, 1)}%`, (result) => `${fixed(Math.max(0, result?.stats?.critDMG ?? 0), 1)}%`],
    ['充能效率', (panel) => `${fixed(panel?.er, 1)}%`, (result) => `${fixed(result?.stats?.er, 1)}%`],
    ['元素/物理增伤', (panel) => `${fixed(panel?.dmgBonus?.[element] || 0, 1)}%`, (result) => `${fixed(result?.stats?.dmgBonus?.[element] || 0, 1)}%${isNormal ? '' : '（月/星不吃）'}`],
    ['通用增伤', () => '—', (result) => `${fixed(result?.stats?.genericDmgBonus || 0, 1)}%${isNormal ? '' : '（月/星不吃）'}`],
  ]
  return (
    <div className="overflow-x-auto">
      <div className="min-w-[420px]">
        <div className="grid grid-cols-[70px_1fr_1fr_1fr] gap-1 border-b border-surface-700/40 px-1 pb-1 text-[8px] text-surface-500">
          <span>属性</span>
          <span className="text-right">当前仓库</span>
          <span className="text-right">当前实战</span>
          <span className="text-right">配装实战</span>
        </div>
        {rows.map(([label, before, after]) => (
          <div key={label} className="grid grid-cols-[70px_1fr_1fr_1fr] gap-1 border-b border-surface-800/50 px-1 py-0.5 text-[8px]">
            <span className="text-surface-400">{label}</span>
            <span className="text-right font-mono text-surface-400">{before(currentPanel)}</span>
            <span className="text-right font-mono text-surface-200">{after(currentResult)}</span>
            <span className="text-right font-mono text-sky-200">{after(recommendedResult)}</span>
          </div>
        ))}
        <div className="mt-1 text-[8px] text-surface-500">
          面板来源：{currentFromApi ? '米游社角色详情' : '账号 GOOD 装备估算'}。仓库面板是未触发增益的原始面板；实战面板含本页增益/减益。
        </div>
      </div>
    </div>
  )
}

function LabPanelCompare({ builds, element }) {
  if (!builds?.length) return null
  const columns = builds.length
  const grid = { gridTemplateColumns: `88px repeat(${columns}, minmax(96px, 1fr))` }
  const baseExpected = builds[0]?.result?.total?.expected || 0
  const rows = [
    ['武器', (build) => build.weapon?.name || '无武器'],
    ['等级', (build) => `Lv.${build.loadout?.character?.level ?? '—'}`],
    ['生命值', (build) => fmt(build.result?.stats?.hp)],
    ['攻击力', (build) => fmt(build.result?.stats?.atk)],
    ['防御力', (build) => fmt(build.result?.stats?.def)],
    ['元素精通', (build) => fmt(build.result?.stats?.em)],
    ['暴击率', (build) => `${fixed(build.result?.crit?.rate, 1)}%`],
    ['暴击伤害', (build) => `${fixed(Math.max(0, build.result?.stats?.critDMG ?? 0), 1)}%`],
    ['充能效率', (build) => `${fixed(build.result?.stats?.er, 1)}%`],
    [`${ELEMENT_LABELS[element] || '元素'}增伤`, (build) => `${fixed(build.result?.stats?.dmgBonus?.[element] || 0, 1)}%`],
    ['套装', (build) => (build.summary?.sets || []).map((set) => `${set.setName}×${set.count}`).join(' / ') || '散件'],
    ['圣遗物', (build) => `${build.artifacts?.length || 0}/5`],
  ]
  return (
    <div className="overflow-x-auto">
      <div className="min-w-[520px]">
        <div className="grid gap-1 border-b border-surface-700/40 px-1 pb-1 text-[8px] text-surface-500" style={grid}>
          <span>属性</span>
          {builds.map((build) => (
            <span key={build.id} className="truncate text-right text-amber-200" title={build.name}>{build.name}</span>
          ))}
        </div>
        <div className="grid gap-1 border-b border-amber-500/20 bg-amber-500/5 px-1 py-1 text-[8px]" style={grid}>
          <span className="text-amber-200">期望伤害</span>
          {builds.map((build) => {
            const expected = build.result?.total?.expected || 0
            const delta = baseExpected > 0 && build !== builds[0] ? (expected - baseExpected) / baseExpected * 100 : null
            return (
              <span key={build.id} className="text-right font-mono text-amber-100">
                {fmt(expected)}
                {delta != null && <span className={`ml-1 text-[7px] ${delta >= 0 ? 'text-green-300' : 'text-rose-300'}`}>{delta >= 0 ? '+' : ''}{fixed(delta, 1)}%</span>}
              </span>
            )
          })}
        </div>
        {rows.map(([label, getter]) => (
          <div key={label} className="grid gap-1 border-b border-surface-800/50 px-1 py-0.5 text-[8px]" style={grid}>
            <span className="text-surface-400">{label}</span>
            {builds.map((build) => (
              <span key={build.id} className="truncate text-right font-mono text-surface-200" title={String(getter(build) ?? '')}>
                {getter(build) ?? '—'}
              </span>
            ))}
          </div>
        ))}
        <div className="mt-1 text-[8px] text-surface-500">
          每套配装使用自己的面板；伤害类型、技能倍率、增益 / 减益、敌人参数共用。期望伤害包含本页所有生效条目。
        </div>
      </div>
    </div>
  )
}

export default function CombatAnalysisModal({
  char, charDetail, charDBMap, good, result, currentArtifacts = [],
  onClose, onApplyWeights, onApplyCombatBuild, optimizerRequirements = null,
  initialConfig = null, onConfigChange,
  labMode = false, labBuilds = null, onOpenWorldTree = null,
}) {
  const { query, devMode } = useDb()
  const { host, embedded } = useWorldTreeOverlayHost()
  const ov = useOverlay({ open: true, onClose, label: '实战分析' })
  const element = elementKey(char?.element || charDetail?.base?.element)
  const savedInitial = useMemo(() => migrateOldConfig(initialConfig, element) || (
    initialConfig?.version === 2 ? initialConfig : null
  ), [initialConfig, element])
  const saved = savedInitial || {}

  const goodChar = (good?.characters || []).find((item) => Number(item.id) === Number(char?.id))
  const mainGoodKey = goodChar?.key || ''
  const mappedMainRow = charDBMap?.[char?.id] || null
  const mainWeapon = (good?.weapons || []).find((item) => (
    (mainGoodKey && item.location === mainGoodKey) || Number(item.locationId) === Number(char?.id)
  )) || null
  const activeConstellation = Number(
    charDetail?.base?.actived_constellation_num
    ?? goodChar?.constellation
    ?? char?.actived_constellation_num
    ?? 0,
  ) || 0
  const mainTalentLevels = {
    auto: Number(goodChar?.talent?.auto) || 10,
    skill: Number(goodChar?.talent?.skill) || 10,
    burst: Number(goodChar?.talent?.burst) || 10,
  }
  const charImage = char?.card_art || goodChar?.cardArt || charDBMap?.[char?.id]?.card_art || ''
  // 提瓦特实战分析局：一次传入 2–4 套已构建好的配装面板，共用下方同一套分析配置。
  const labBuildList = useMemo(
    () => (Array.isArray(labBuilds) ? labBuilds.filter((item) => item?.panel).slice(0, 4) : []),
    [labBuilds],
  )
  const isLab = Boolean(labMode && labBuildList.length > 0)
  const labPrimary = isLab ? labBuildList[0] : null
  const currentArtifactsSafe = isLab
    ? (labPrimary?.artifacts || [])
    : (Array.isArray(currentArtifacts) ? currentArtifacts : [])
  const nextArtifacts = useMemo(() => (isLab ? [] : (result?.artifacts || [])), [isLab, result])

  const [talentMap, setTalentMap] = useState({})
  const [supportTextMap, setSupportTextMap] = useState({})
  const [mainRow, setMainRow] = useState(null)
  const [loading, setLoading] = useState(true)
  const [notice, setNotice] = useState('')
  const [combatBuild, setCombatBuild] = useState(null)
  const [combatBuildOpen, setCombatBuildOpen] = useState(false)
  const [combatBuildLoading, setCombatBuildLoading] = useState(false)
  const [combatBuildError, setCombatBuildError] = useState('')

  const [damageType, setDamageType] = useState(() => {
    const savedType = saved.damageType
    if (savedType && DAMAGE_TYPES[savedType]) return savedType
    if (saved.reaction === 'lunarBloom') return 'lunarBloom'
    return ELEMENT_LABELS[element] ? element : 'pyro'
  })
  const [reaction, setReaction] = useState(() => saved.reaction || 'none')
  const [resistanceElement, setResistanceElement] = useState(() => saved.resistanceElement || '')
  const [reactionElement, setReactionElement] = useState(() => saved.reactionElement || '')
  const [skill, setSkill] = useState(() => ({ ...defaultSkill(element), ...(saved.skill || {}) }))
  const [enemy, setEnemy] = useState(() => ({ level: Number(saved.enemy?.level) || 95, resistance: saved.enemy?.resistance != null ? Number(saved.enemy.resistance) : 10 }))
  const [resonance, setResonance] = useState(() => Array.isArray(saved.resonance) ? saved.resonance.filter((key) => RESONANCES[key]).slice(0, 2) : [])
  const [buffs, setBuffs] = useState(() => Array.isArray(saved.buffs) ? saved.buffs : [])
  const [packages, setPackages] = useState(() => Array.isArray(saved.packages) ? saved.packages : [])
  const [packageCatalog, setPackageCatalog] = useState([])
  const [packageLibraryOpen, setPackageLibraryOpen] = useState(false)
  const [savePackageState, setSavePackageState] = useState(null)
  const [combos, setCombos] = useState([])
  const [compareIds, setCompareIds] = useState([])
  const [options, setOptions] = useState(() => ({
    transformativeTriggers: Number(saved.options?.transformativeTriggers) || 1,
    catalyzeTriggers: Number(saved.options?.catalyzeTriggers) || 1,
    levelCoefficient: saved.options?.levelCoefficient != null ? String(saved.options.levelCoefficient) : '',
  }))
  const [editor, setEditor] = useState(null)
  const [showProcess, setShowProcess] = useState(true)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [growthOpen, setGrowthOpen] = useState(true)
  // 整体成长性权重写入配装；独立分析局跳回世界树搜索时复用
  const [combatWeights, setCombatWeights] = useState(() => (
    saved.weights && typeof saved.weights === 'object' ? saved.weights : {}
  ))
  const [talentId, setTalentId] = useState(() => saved.talentId ?? null)
  const [level, setLevel] = useState(() => Number(saved.level) || 10)
  const [rowIndex, setRowIndex] = useState(() => Number(saved.rowIndex) || 0)
  const [variant, setVariant] = useState(() => Number(saved.variant) || 0)
  const initializedRef = useRef(false)

  const reloadPackageCatalog = useCallback(async () => {
    try {
      const res = await window.electronAPI?.combatPackagesList?.()
      if (res?.success) setPackageCatalog(Array.isArray(res.packages) ? res.packages : [])
    } catch (_) {}
  }, [])
  const reloadCombos = useCallback(async () => {
    try {
      const res = await window.electronAPI?.combatCombosList?.()
      if (res?.success) setCombos(Array.isArray(res.combos) ? res.combos : [])
    } catch (_) {}
  }, [])
  useEffect(() => {
    reloadPackageCatalog()
    reloadCombos()
  }, [reloadPackageCatalog, reloadCombos])

  // 测试组合绑定被分析角色：只展示当前角色的组合，其他角色的组合不进入列表/对比。
  // 旧版未带 characterId 的组合仍可见（行内标「未绑定」），避免历史数据消失。
  const characterCombos = useMemo(
    () => combosForCharacter(combos, char?.id),
    [combos, char?.id],
  )
  const hiddenComboCount = Math.max(0, combos.length - characterCombos.length)

  // 同一弹窗内换角色时，丢掉已被隐藏组合的勾选，避免对比表残留其他角色的数据。
  useEffect(() => {
    setCompareIds((current) => {
      if (!current.length) return current
      const visible = new Set(characterCombos.map((combo) => combo.id))
      const next = current.filter((id) => visible.has(id))
      return next.length === current.length ? current : next
    })
  }, [characterCombos])

  useEffect(() => {
    if (savedInitial?.migrated) setNotice('已从旧版实战配置迁移：技能、敌人、手动增益与敌方减益已带入；旧版自动识别的队友增益未迁移，请用新方案重新添加。')
  }, [savedInitial])

  // 读取技能 / 命座 / 被动文本
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const [talentsRes, rowRes, consRes, passiveRes] = await Promise.all([
          query("SELECT id, character_id, type, name_zh, description_zh, skill_table, sort_order FROM character_talents WHERE type IN ('normal_attack','elemental_skill','elemental_burst') ORDER BY character_id, sort_order"),
          query('SELECT * FROM characters WHERE id = ?', [char?.id]),
          query('SELECT character_id, level, name_zh, description_zh FROM character_constellations'),
          query("SELECT character_id, name_zh, description_zh FROM character_talents WHERE type = 'passive' ORDER BY character_id, sort_order"),
        ])
        if (cancelled) return
        const map = {}
        for (const row of talentsRes?.data || []) {
          const parsed = { ...row, skill_table: parseTalentTable(row) }
          if (!parsed) continue
          if (!map[parsed.character_id]) map[parsed.character_id] = []
          map[parsed.character_id].push(parsed)
        }
        const textMap = {}
        const addText = (row, kind) => {
          if (!row?.character_id || !row?.description_zh) return
          if (!textMap[row.character_id]) textMap[row.character_id] = []
          textMap[row.character_id].push({ name: row.name_zh || kind, description: row.description_zh, kind, level: Number(row.level) || 0 })
        }
        for (const row of consRes?.data || []) addText(row, 'constellation')
        for (const row of passiveRes?.data || []) addText(row, 'passive')
        for (const [id, rows] of Object.entries(map)) {
          for (const row of rows) if (row.description_zh) addText({ ...row, character_id: id }, 'talent')
        }
        setTalentMap(map)
        setSupportTextMap(textMap)
        setMainRow(rowRes?.data?.[0] || mappedMainRow || null)
      } catch (e) {
        if (!cancelled) setNotice(`读取技能数据失败：${e.message}`)
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [char?.id, mappedMainRow, query])

  const mainTalents = useMemo(() => talentMap[char?.id] || [], [talentMap, char?.id])
  const skillTalents = useMemo(() => {
    const order = { normal_attack: 0, elemental_skill: 1, elemental_burst: 2 }
    return [...mainTalents].filter((talent) => order[talent.type] != null)
      .sort((a, b) => (order[a.type] - order[b.type]) || (Number(a.sort_order) - Number(b.sort_order)))
  }, [mainTalents])
  const defaultLevel = (type) => {
    const t = goodChar?.talent || {}
    if (type === 'normal_attack') return Number(t.auto) || 10
    if (type === 'elemental_skill') return Number(t.skill) || 10
    if (type === 'elemental_burst') return Number(t.burst) || 10
    return 10
  }
  const talent = skillTalents.find((item) => String(item.id) === String(talentId)) || skillTalents[0] || null
  const skillOptions = useMemo(() => (talent ? optionsForTalent(talent, level) : []), [talent, level])
  const option = skillOptions.find((item) => item.index === rowIndex) || skillOptions[0] || null

  function applyOption(nextOption, nextVariant = 0) {
    if (!nextOption) return
    const picked = nextOption.variants[nextVariant] || nextOption.variants[0]
    if (!picked) return
    setSkill((current) => ({
      ...current,
      terms: picked.terms.map((term) => ({ ...term })),
      hits: picked.hits || 1,
      tags: nextOption.tags || current.tags,
      name: `${nextOption.talentName} · ${nextOption.label}`,
      manual: false,
    }))
    setVariant(nextVariant)
  }

  useEffect(() => {
    if (initializedRef.current || !skillTalents.length) return
    initializedRef.current = true
    let chosen = null
    if (talentId != null) chosen = skillTalents.find((item) => String(item.id) === String(talentId)) || null
    if (!chosen) chosen = skillTalents.find((item) => item.type === 'elemental_skill')
      || skillTalents.find((item) => item.type === 'elemental_burst')
      || skillTalents[0]
    if (!chosen) return
    const nextLevel = Number(saved.level) || defaultLevel(chosen.type)
    const rows = optionsForTalent(chosen, nextLevel)
    const nextRow = rows.find((item) => item.index === Number(saved.rowIndex)) || rows[0] || null
    setTalentId(chosen.id)
    setLevel(nextLevel)
    if (nextRow) {
      setRowIndex(nextRow.index)
      if (!saved.skill?.terms?.length || saved.skill.manual !== true) {
        const nextVariant = Math.max(0, Math.min((nextRow.variants?.length || 1) - 1, Number(saved.variant) || 0))
        applyOption(nextRow, nextVariant)
      } else {
        setVariant(Number(saved.variant) || 0)
      }
    }
  }, [skillTalents, talentId, saved, goodChar])

  function changeTalent(nextId) {
    const next = skillTalents.find((item) => String(item.id) === String(nextId))
    if (!next) return
    setTalentId(next.id)
    const nextLevel = defaultLevel(next.type)
    setLevel(nextLevel)
    const rows = optionsForTalent(next, nextLevel)
    const first = rows[0] || null
    setRowIndex(first?.index || 0)
    if (first) applyOption(first, 0)
    else setSkill((current) => ({ ...current, terms: [{ stat: 'atk', multiplier: 0, hits: 1 }], name: next.name_zh || '' }))
  }

  function changeLevel(nextLevelRaw) {
    const nextLevel = Math.max(1, Math.min(15, Number(nextLevelRaw) || 10))
    setLevel(nextLevel)
    if (skill.manual) return
    const rows = optionsForTalent(talent, nextLevel)
    const nextRow = rows.find((item) => item.index === rowIndex) || rows[0] || null
    if (nextRow) {
      setRowIndex(nextRow.index)
      applyOption(nextRow, variant)
    }
  }

  function changeRow(nextIndex) {
    const next = skillOptions.find((item) => item.index === Number(nextIndex))
    if (!next) return
    setRowIndex(next.index)
    setVariant(0)
    applyOption(next, 0)
  }

  function changeVariant(nextIndex) {
    setVariant(nextIndex)
    if (option) applyOption(option, nextIndex)
  }

  function updateTerm(index, patch) {
    setSkill((current) => ({
      ...current,
      manual: true,
      terms: (current.terms || []).map((term, termIndex) => (termIndex === index ? { ...term, ...patch } : term)),
    }))
  }

  function addTerm() {
    setSkill((current) => ({ ...current, manual: true, terms: [...(current.terms || []), { stat: 'atk', multiplier: 0, hits: 1 }] }))
  }

  function removeTerm(index) {
    setSkill((current) => ({
      ...current,
      manual: true,
      terms: (current.terms || []).filter((_, termIndex) => termIndex !== index),
    }))
  }

  function resetSkillFromTable() {
    if (!option) return
    applyOption(option, variant)
  }

  // 面板：当前仓库 / 配装方案 / 实战搜索结果
  const currentSetCounts = useMemo(() => artifactSetCounts(currentArtifactsSafe), [currentArtifactsSafe])

  const currentFromApi = useMemo(() => {
    if (isLab) return true
    const api = panelFromApi(charDetail, element)
    const apiHasRelics = (charDetail?.relics || []).length > 0
    return api.atk > 0 && api.hp > 0 && (apiHasRelics || currentArtifactsSafe.length === 0)
  }, [isLab, charDetail, element, currentArtifactsSafe])

  const currentTotals = useMemo(() => (
    isLab
      ? goodArtifactTotals(currentArtifactsSafe, (artifact) => mainStatNumber(artifactMainStats, artifact.rarity, artifact.level, artifact.mainStatKey))
      : currentFromApi
        ? apiArtifactTotals(charDetail?.relics || [])
        : goodArtifactTotals(currentArtifactsSafe, (artifact) => mainStatNumber(artifactMainStats, artifact.rarity, artifact.level, artifact.mainStatKey))
  ), [isLab, currentFromApi, charDetail, currentArtifactsSafe])

  const allSetNames = useMemo(() => {
    const map = {}
    for (const artifact of [...(good?.artifacts || []), ...currentArtifactsSafe, ...nextArtifacts]) {
      if (artifact?.setKey) map[artifact.setKey] = artifact.setName || artifact.setKey
    }
    return map
  }, [good, currentArtifactsSafe, nextArtifacts])

  const currentPanel = useMemo(() => {
    if (isLab) {
      const panel = normalizePanel({ ...(labPrimary?.panel || {}), element })
      panel.element = element
      return panel
    }
    try {
      const raw = currentFromApi
        ? panelFromApi(charDetail, element)
        : buildTeammatePanel({
            charRow: mainRow,
            weapon: mainWeapon,
            artifacts: currentArtifactsSafe,
            level: Number(charDetail?.base?.level) || 90,
            element,
            mainStatTable: artifactMainStats,
          })
      const totals = currentFromApi
        ? apiArtifactTotals(charDetail?.relics || [])
        : goodArtifactTotals(currentArtifactsSafe, (artifact) => mainStatNumber(artifactMainStats, artifact.rarity, artifact.level, artifact.mainStatKey))
      return panelFromFinals(raw, totals)
    } catch (_) {
      return normalizePanel({ level: 90, baseAtk: 0, baseHp: 0, baseDef: 0, em: 0, critRate: 5, critDMG: 50 })
    }
  }, [isLab, labPrimary, currentFromApi, charDetail, element, mainRow, mainWeapon, currentArtifactsSafe])

  const recommendedBasePanel = useMemo(() => (
    currentFromApi ? null : {
      ...currentPanel,
      normalDmg: 0, chargedDmg: 0, plungeDmg: 0, skillDmg: 0, burstDmg: 0, reactionBonus: 0,
    }
  ), [currentFromApi, currentPanel])

  const buildPanelForArtifacts = useCallback((candidateArtifacts) => {
    if (!candidateArtifacts?.length) return null
    try {
      const candidateSetCounts = artifactSetCounts(candidateArtifacts)
      const recommendedRaw = buildRecommendedPanel({
        charDetail,
        currentArtifacts: currentArtifactsSafe,
        nextArtifacts: candidateArtifacts,
        currentSetCounts,
        nextSetCounts: candidateSetCounts,
        element,
        currentTotals,
        basePanel: recommendedBasePanel,
        mainStatTable: artifactMainStats,
        conditions: { mystic: false, moonPhase: 'initial', nightsoul: false },
        setNames: allSetNames,
      })
      const nextTotals = goodArtifactTotals(candidateArtifacts, (artifact) => mainStatNumber(artifactMainStats, artifact.rarity, artifact.level, artifact.mainStatKey))
      return panelFromFinals(recommendedRaw.panel, nextTotals)
    } catch (_) {
      return null
    }
  }, [charDetail, currentArtifactsSafe, currentSetCounts, element, currentTotals, recommendedBasePanel, allSetNames])

  const recommendedPanel = useMemo(
    () => (isLab ? null : buildPanelForArtifacts(nextArtifacts)),
    [isLab, buildPanelForArtifacts, nextArtifacts],
  )

  const damageMeta = damageTypeMeta(damageType)
  const isLunarOrStar = damageMeta.kind !== 'normal'
  const activeResistanceElement = isLunarOrStar
    ? (resistanceElement || damageMeta.element || 'geo')
    : (damageMeta.element || 'physical')

  const allBuffs = useMemo(() => flattenPackageBuffs(buffs, packages), [buffs, packages])
  const packageContext = useMemo(() => ({
    char,
    charDetail,
    good,
    currentPanel,
    currentBuffs: buffs,
    activeConstellation,
    activeRefinement: Math.max(1, Number(mainWeapon?.refinement) || 1),
    charImage,
  }), [char, charDetail, good, currentPanel, buffs, activeConstellation, mainWeapon?.refinement, charImage])

  const config = useMemo(() => ({
    damageType,
    reaction: isLunarOrStar ? 'none' : reaction,
    resistanceElement: isLunarOrStar ? activeResistanceElement : undefined,
    reactionElement: reaction === 'swirl' ? (reactionElement || 'anemo') : undefined,
    skill: {
      ...skill,
      coefficient: damageType === 'starSuperconduct' ? (skill.coefficient ?? 1.6) : undefined,
    },
    enemy,
    resonance,
    buffs: allBuffs,
    options: {
      transformativeTriggers: Math.max(0, Number(options.transformativeTriggers) || 0),
      catalyzeTriggers: Math.max(0, Number(options.catalyzeTriggers) || 0),
      levelCoefficient: options.levelCoefficient === '' ? undefined : Number(options.levelCoefficient),
    },
  }), [damageType, reaction, isLunarOrStar, activeResistanceElement, reactionElement, skill, enemy, resonance, allBuffs, options])

  const currentResult = useMemo(() => computeCombat(currentPanel, config), [currentPanel, config])
  const recommendedResult = useMemo(() => (recommendedPanel ? computeCombat(recommendedPanel, config) : null), [recommendedPanel, config])
  const labComputed = useMemo(() => {
    if (!isLab) return null
    return labBuildList.map((build) => {
      try { return computeCombat(build.panel, config) } catch (_) { return null }
    })
  }, [isLab, labBuildList, config])
  const labResults = useMemo(
    () => (isLab ? labBuildList.map((build, index) => ({ ...build, result: labComputed?.[index] || null })) : []),
    [isLab, labBuildList, labComputed],
  )
  const delta = recommendedResult && currentResult.total.expected
    ? (recommendedResult.total.expected - currentResult.total.expected) / currentResult.total.expected * 100
    : null

  const combatBuildKey = useMemo(() => JSON.stringify({
    config,
    requirements: optimizerRequirements || null,
    pool: (good?.artifacts || []).length,
    current: currentArtifactsSafe.map((artifact) => `${artifact.slotKey}:${artifact.setKey}:${artifact.mainStatKey}`).join('|'),
  }), [config, optimizerRequirements, good, currentArtifactsSafe])
  const combatBuildStale = Boolean(combatBuild && combatBuild.configKey !== combatBuildKey)
  const combatBuildDelta = combatBuild && currentResult.total.expected
    ? (combatBuild.expected - currentResult.total.expected) / currentResult.total.expected * 100
    : null
  const combatBuildPlanDelta = combatBuild && combatBuild.weightedDamage != null && combatBuild.weightedDamage !== 0
    ? (combatBuild.expected - combatBuild.weightedDamage) / combatBuild.weightedDamage * 100
    : null

  const compareRows = useMemo(() => {
    if (!compareIds.length) return []
    const type = damageTypeMeta(damageType)
    const reactionLabel = (REACTIONS[reaction] || REACTIONS.none).short
    const resonanceLabel = resonance.map((key) => RESONANCES[key]?.label).filter(Boolean).join('/')
    const packageCount = packages.filter((item) => item.enabled !== false).length
    const currentSummary = [
      type.short || type.label,
      reactionLabel && reactionLabel !== '无反应' ? reactionLabel : '',
      resonanceLabel,
      `${packageCount} 包`,
      `${allBuffs.length} 条`,
    ].filter(Boolean).join(' · ')
    const rows = [{
      id: '__current__',
      name: isLab ? `当前配装「${labPrimary?.name || ''}」` : '当前编辑（未保存）',
      summary: currentSummary,
      currentExpected: currentResult.total.expected,
      recommendedExpected: recommendedResult?.total.expected ?? null,
      delta,
      isCurrent: true,
    }]
    for (const id of compareIds) {
      const combo = characterCombos.find((item) => item.id === id)
      if (!combo) continue
      try {
        const engineConfig = comboConfigForEngine(combo.data)
        const current = computeCombat(currentPanel, engineConfig)
        const recommended = recommendedPanel ? computeCombat(recommendedPanel, engineConfig) : null
        const summary = comboSummary(combo.data)
        const comboType = damageTypeMeta(summary.damageType)
        const comboReaction = (REACTIONS[summary.reaction] || REACTIONS.none).short
        const comboResonance = summary.resonance.map((key) => RESONANCES[key]?.label).filter(Boolean).join('/')
        const comboDelta = recommended && current.total.expected
          ? (recommended.total.expected - current.total.expected) / current.total.expected * 100
          : null
        rows.push({
          id: combo.id,
          name: combo.name,
          unbound: combo.characterId == null,
          summary: [
            comboType.short || comboType.label,
            comboReaction && comboReaction !== '无反应' ? comboReaction : '',
            comboResonance,
            `${summary.packageCount} 包`,
            `${summary.buffCount} 条`,
          ].filter(Boolean).join(' · '),
          currentExpected: current.total.expected,
          recommendedExpected: recommended?.total.expected ?? null,
          delta: comboDelta,
          isCurrent: false,
        })
      } catch (_) {}
    }
    return rows
  }, [compareIds, characterCombos, currentPanel, recommendedPanel, currentResult, recommendedResult, delta, allBuffs, packages, damageType, reaction, resonance, char])

  // 成长性收益只在展开时计算：局部 +1 与「从零开始平均」两套口径都放在折叠区。
  const growthTargetPanel = recommendedPanel || currentPanel
  const growthSubstatTotals = useMemo(() => {
    if (isLab) return goodSubstatTotals(currentArtifactsSafe)
    if (recommendedPanel && nextArtifacts.length) return goodSubstatTotals(nextArtifacts)
    if (currentFromApi) return apiSubstatTotals(charDetail?.relics || [])
    return goodSubstatTotals(currentArtifactsSafe)
  }, [isLab, recommendedPanel, nextArtifacts, currentFromApi, charDetail, currentArtifactsSafe])

  const marginal = useMemo(() => {
    if (!growthOpen) return []
    try { return marginalCombatGains(growthTargetPanel, config) } catch (_) { return [] }
  }, [growthOpen, growthTargetPanel, config])

  const holistic = useMemo(() => {
    if (!growthOpen) return []
    try {
      return holisticCombatGains(growthTargetPanel, config, {
        substatTotals: growthSubstatTotals,
        samples: 24,
      })
    } catch (_) { return [] }
  }, [growthOpen, growthTargetPanel, config, growthSubstatTotals])

  // 自身增益候选（实验）
  const selfCandidateBuffs = useMemo(() => {
    if (!currentPanel || !mainTalents.length) return []
    try {
      return buildSelfBuffs({
        panel: currentPanel,
        texts: supportTextMap[char?.id] || [],
        talents: mainTalents,
        element,
        constellation: activeConstellation,
        talentLevels: mainTalentLevels,
      })
    } catch (_) {
      return []
    }
  }, [currentPanel, mainTalents, supportTextMap, char?.id, element, activeConstellation, mainTalentLevels.auto, mainTalentLevels.skill, mainTalentLevels.burst])

  function selfCandidateEntries(enabled = false) {
    return convertLegacyBuffs(selfCandidateBuffs, {
      ownerName: char?.name_zh || char?.name || '自身',
      ownerImage: charImage,
      enabled,
      sourceType: 'character',
    })
  }

  function importSelfCandidates() {
    if (!selfCandidateBuffs.length) {
      setNotice('没有识别到可导入的自身增益候选。')
      return
    }
    const existingKeys = new Set(buffs.map((entry) => `${entry.label}|${JSON.stringify(entry.stats || {})}`))
    const next = []
    for (const entry of selfCandidateEntries(false)) {
      const key = `${entry.label}|${JSON.stringify(entry.stats || {})}`
      if (existingKeys.has(key)) continue
      existingKeys.add(key)
      next.push(entry)
    }
    if (!next.length) {
      setNotice('候选已存在，未重复导入。')
      return
    }
    setBuffs((current) => [...current, ...next])
    setNotice(`已生成 ${next.length} 条自身增益候选，默认关闭；请逐条核对条件与数值后启用。`)
  }

  function openSelfCandidatePackage() {
    const entries = selfCandidateEntries(true)
    if (!entries.length) {
      setNotice('没有识别到可打包的自身增益候选。')
      return
    }
    setSavePackageState({ mode: 'create', parent: null, entries })
    setNotice(`已生成 ${entries.length} 条自身候选，正在新建包；请在保存前逐条核对。`)
  }

  function findGoodCharacterForOwner(owner) {
    const chars = good?.characters || []
    if (!owner) return null
    return chars.find((item) => (
      (owner.id != null && Number(item.id) === Number(owner.id))
      || (owner.key && item.key && String(item.key) === String(owner.key))
      || (owner.name && (item.name === owner.name || item.name_zh === owner.name))
    )) || null
  }

  function weaponForGoodCharacter(goodChar) {
    return (good?.weapons || []).find((item) => (
      (goodChar?.key && item.location === goodChar.key)
      || Number(item.locationId) === Number(goodChar?.id)
    )) || null
  }

  function artifactsForGoodCharacter(goodChar) {
    return (good?.artifacts || []).filter((item) => (
      (goodChar?.key && item.location === goodChar.key)
      || Number(item.locationId) === Number(goodChar?.id)
      || (goodChar?.name && item.locationName === goodChar.name)
    ))
  }

  async function buildAutoCandidatesForOwner(owner) {
    if (!owner) return []
    const isCurrent = owner.type === 'character' && (
      (owner.id != null && String(owner.id) === String(char?.id))
      || (owner.name && (owner.name === char?.name_zh || owner.name === char?.name))
    )
    if (isCurrent) return selfCandidateEntries(true)
    if (owner.type === 'weapon') {
      const weapon = (good?.weapons || []).find((item) => (
        (owner.id != null && Number(item.id) === Number(owner.id))
        || (owner.key && item.key === owner.key)
        || (owner.name && item.name === owner.name)
      ))
      if (!weapon) return []
      return buildWeaponCandidateEntries(weapon)
    }
    if (owner.type === 'artifact') {
      const artifacts = (good?.artifacts || []).filter((item) => (
        (owner.id != null && Number(item.setId) === Number(owner.id))
        || (owner.key && item.setKey === owner.key)
        || (owner.name && (item.setName === owner.name || owner.name.includes(item.setName)))
      ))
      if (!artifacts.length) return []
      const first = artifacts[0]
      return buildArtifactCandidateEntries(artifacts, {
        ownerName: first.setName || owner.name,
        ownerImage: first.setImage,
      })
    }
    if (owner.type !== 'character') return []
    const goodChar = findGoodCharacterForOwner(owner)
    if (!goodChar?.id) return []
    try {
      const [talentsRes, consRes, rowRes] = await Promise.all([
        query("SELECT id, character_id, type, name_zh, description_zh, skill_table, sort_order FROM character_talents WHERE character_id = ?", [goodChar.id]),
        query("SELECT character_id, level, name_zh, description_zh FROM character_constellations WHERE character_id = ?", [goodChar.id]),
        query('SELECT * FROM characters WHERE id = ?', [goodChar.id]),
      ])
      const charRow = rowRes?.data?.[0] || null
      if (!charRow) return []
      const talents = {}
      const supportTexts = []
      for (const row of talentsRes?.data || []) {
        const parsed = { ...row, skill_table: parseTalentTable(row) }
        talents[parsed.type] = parsed
        if (row.description_zh) {
          supportTexts.push({
            name: row.name_zh || parsed.type,
            description: row.description_zh,
            kind: row.type === 'passive' ? 'passive' : 'talent',
          })
        }
      }
      for (const row of consRes?.data || []) {
        if (row.description_zh) {
          supportTexts.push({
            name: row.name_zh || '命座',
            description: row.description_zh,
            kind: 'constellation',
            level: Number(row.level) || 0,
          })
        }
      }
      const artifacts = artifactsForGoodCharacter(goodChar)
      const weapon = weaponForGoodCharacter(goodChar)
      const raw = buildTeammatePanel({
        charRow,
        weapon,
        artifacts,
        level: Number(goodChar.level) || 90,
        element: elementKey(goodChar.element || 'pyro'),
        mainStatTable: artifactMainStats,
      })
      const totals = goodArtifactTotals(artifacts, (artifact) => mainStatNumber(artifactMainStats, artifact.rarity, artifact.level, artifact.mainStatKey))
      const panel = panelFromFinals(raw, totals)
      const constellation = accountConfigForOwner('character', owner.key || owner.id, owner.name, { good, char, charDetail }) ?? goodChar.constellation ?? 0
      return buildTeammateCandidateEntries({
        name: goodChar.name,
        constellation,
        panel,
        talentLevels: {
          auto: Number(goodChar.talent?.auto) || 10,
          skill: Number(goodChar.talent?.skill) || 10,
          burst: Number(goodChar.talent?.burst) || 10,
        },
        talents,
        supportTexts,
        weapon,
        setCounts: artifactSetCounts(artifacts),
        artifacts,
      }, { ownerImage: goodChar.cardArt })
    } catch (_) {
      return []
    }
  }

  // ── 增减益包 ──────────────────────────────────────────────
  function editPackageBuff(instance, buff) {
    setEditor({ kind: buff.kind || 'buff', entry: buff, packageInstanceId: instance.instanceId })
  }

  function importPackageVariant(row) {
    if (!row) return { success: false, error: '没有可导入的包变体' }
    const instance = createPackageInstance(row)
    if (!instance) return { success: false, error: '包数据无效' }
    const replaced = packages.some((item) => String(item.seriesId) === String(instance.seriesId))
    setPackages((current) => {
      const existing = current.find((item) => String(item.seriesId) === String(instance.seriesId))
      if (existing) {
        return current.map((item) => (item === existing ? { ...switchInstanceVariant(item, row), instanceId: item.instanceId, enabled: true } : item))
      }
      return [...current, instance]
    })
    // 导入成功不在工作台顶部插提示；库内用浮动 toast，避免把整页 UI 推下去。
    return { success: true, replaced }
  }

  function importPackageVariants(rows) {
    const seen = new Set()
    const list = []
    for (const row of rows || []) {
      if (!row) continue
      const instance = createPackageInstance(row)
      if (!instance) continue
      const seriesId = String(instance.seriesId)
      if (seen.has(seriesId)) continue
      seen.add(seriesId)
      list.push({ row, instance })
    }
    if (!list.length) return { success: false, error: '没有可导入的包变体' }
    setPackages((current) => {
      let next = [...current]
      for (const { row, instance } of list) {
        const index = next.findIndex((item) => String(item.seriesId) === String(instance.seriesId))
        if (index >= 0) {
          const existing = next[index]
          next[index] = { ...switchInstanceVariant(existing, row), instanceId: existing.instanceId, enabled: true }
        } else {
          next.push(instance)
        }
      }
      return next
    })
    return { success: true, count: list.length }
  }

  function removePackage(instance) {
    setPackages((current) => current.filter((item) => item.instanceId !== instance.instanceId))
    setNotice(`已移除包「${instance.seriesName}」。`)
  }

  function togglePackageEnabled(instance) {
    setPackages((current) => current.map((item) => (
      item.instanceId === instance.instanceId ? { ...item, enabled: item.enabled === false } : item
    )))
  }

  function togglePackageBuff(instance, buff) {
    setPackages((current) => current.map((item) => {
      if (item.instanceId !== instance.instanceId) return item
      return {
        ...item,
        buffs: (item.buffs || []).map((entry) => (entry.id === buff.id ? { ...entry, enabled: entry.enabled === false } : entry)),
      }
    }))
  }

  function switchPackageVariant(instance, row) {
    if (!row) return
    setPackages((current) => current.map((item) => (
      item.instanceId === instance.instanceId ? { ...switchInstanceVariant(item, row), instanceId: item.instanceId } : item
    )))
    setNotice(`已切换到「${row.name || instance.seriesName} · ${variantLabel(row)}」。`)
  }

  function updatePackagePanel(instance, key, value) {
    setPackages((current) => current.map((item) => (
      item.instanceId === instance.instanceId ? { ...item, panel: { ...(item.panel || {}), [key]: Number(value) || 0 } } : item
    )))
  }

  function openSaveCurrentPackage() {
    setSavePackageState({ mode: 'create', parent: null })
  }
  function openSavePackageVariant(parentRow) {
    setSavePackageState({ mode: 'variant', parent: parentRow })
  }
  function openEditPackageVariant(row) {
    setSavePackageState({ mode: 'overwrite', parent: row })
  }
  function openSaveInstance(instance) {
    const catalogRow = packageCatalog.find((row) => row.id === instance.variantId) || null
    const parentRow = {
      ...(catalogRow || {}),
      id: instance.variantId,
      seriesId: instance.seriesId,
      name: instance.seriesName,
      ownerType: instance.ownerType,
      ownerKey: instance.ownerKey,
      ownerName: instance.ownerName,
      ownerImage: instance.ownerImage,
      config: instance.config,
      baseVariant: catalogRow?.baseVariant ?? false,
      storage: instance.storage,
      data: { version: 2, panel: instance.panel, buffs: instance.buffs },
    }
    setSavePackageState({ mode: instance.storage === 'baseline' && !devMode ? 'variant' : 'overwrite', parent: parentRow })
  }

  async function savePackage(payload) {
    try {
      const res = await window.electronAPI?.combatPackagesSave?.(payload)
      if (!res || res.success === false) return res || { success: false, error: '保存包失败：主进程接口不可用' }
      await reloadPackageCatalog()
      if (res.id) {
        const row = {
          id: res.id,
          seriesId: res.seriesId || payload.seriesId,
          name: payload.name,
          ownerType: payload.ownerType,
          ownerKey: payload.ownerKey,
          ownerName: payload.ownerName,
          ownerImage: payload.ownerImage,
          config: payload.config,
          baseVariant: payload.baseVariant,
          data: payload.data,
          storage: res.storage || payload.storage || 'user',
        }
        setPackages((current) => current.map((item) => (
          item.variantId === res.id
            ? { ...switchInstanceVariant(item, row), instanceId: item.instanceId, enabled: item.enabled }
            : item
        )))
      }
      setNotice('增减益包已保存到全局仓库。')
      return { success: true, id: res.id, seriesId: res.seriesId }
    } catch (e) {
      return { success: false, error: e.message || String(e) }
    }
  }

  async function deletePackageVariant(row) {
    try {
      const res = await window.electronAPI?.combatPackagesDelete?.({ id: row.id, storage: row.storage })
      if (!res || res.success === false) return res || { success: false, error: '删除包失败' }
      setPackages((current) => current.filter((item) => item.variantId !== row.id))
      await reloadPackageCatalog()
      return { success: true }
    } catch (e) {
      return { success: false, error: e.message || String(e) }
    }
  }

  async function transferPackageSeries(seriesId, direction) {
    try {
      const res = await window.electronAPI?.combatPackagesTransfer?.({ seriesId, direction })
      if (!res || res.success === false) return res || { success: false, error: '转移包失败' }
      setPackages((current) => current.map((item) => (
        String(item.seriesId) === String(seriesId)
          ? { ...item, storage: direction === 'toBaseline' ? 'baseline' : 'user' }
          : item
      )))
      await reloadPackageCatalog()
      return res
    } catch (e) {
      return { success: false, error: e.message || String(e) }
    }
  }

  // ── 测试组合 ──────────────────────────────────────────────
  async function saveCombo(name) {
    try {
      const res = await window.electronAPI?.combatCombosSave?.({
        name,
        characterId: char?.id ?? null,
        characterName: char?.name_zh || char?.name || '',
        data: configSnapshot,
      })
      if (!res || res.success === false) return res || { success: false, error: '保存组合失败' }
      await reloadCombos()
      return { success: true, id: res.id }
    } catch (e) {
      return { success: false, error: e.message || String(e) }
    }
  }

  async function renameCombo(combo, name) {
    if (!combo) return { success: false, error: '没有可重命名的组合' }
    const value = String(name || '').trim()
    if (!value) return { success: false, error: '组合名称不能为空' }
    try {
      const res = await window.electronAPI?.combatCombosRename?.({ id: combo.id, name: value })
      if (!res || res.success === false) return res || { success: false, error: '重命名组合失败' }
      await reloadCombos()
      setNotice(`已重命名测试组合「${value}」。`)
      return { success: true }
    } catch (e) {
      return { success: false, error: e.message || String(e) }
    }
  }

  async function overwriteCombo(combo) {
    if (!combo) return { success: false }
    if (!confirm(`用当前配置覆盖测试组合「${combo.name}」？`)) return { success: false, canceled: true }
    try {
      const res = await window.electronAPI?.combatCombosSave?.({
        id: combo.id,
        name: combo.name,
        characterId: char?.id ?? combo.characterId ?? null,
        characterName: char?.name_zh || char?.name || combo.characterName || '',
        data: configSnapshot,
      })
      if (!res || res.success === false) return res || { success: false, error: '覆盖组合失败' }
      await reloadCombos()
      setNotice(`已用当前配置覆盖组合「${combo.name}」。`)
      return { success: true }
    } catch (e) {
      return { success: false, error: e.message || String(e) }
    }
  }

  async function deleteCombo(combo) {
    if (!combo) return { success: false }
    if (!confirm(`删除测试组合「${combo.name}」？`)) return { success: false, canceled: true }
    try {
      const res = await window.electronAPI?.combatCombosDelete?.(combo.id)
      if (!res || res.success === false) return res || { success: false, error: '删除组合失败' }
      setCompareIds((current) => current.filter((id) => id !== combo.id))
      await reloadCombos()
      return { success: true }
    } catch (e) {
      return { success: false, error: e.message || String(e) }
    }
  }

  function loadCombo(combo) {
    if (!comboBelongsToCharacter(combo, char?.id)) {
      setNotice(`测试组合「${combo?.name || '未命名'}」绑定的是 ${combo?.characterName || '其他角色'}，不能在当前角色下载入。`)
      return
    }
    const data = combo?.data || {}
    if (data.damageType && DAMAGE_TYPES[data.damageType]) setDamageType(data.damageType)
    setReaction(data.reaction || 'none')
    setResistanceElement(data.resistanceElement || '')
    setReactionElement(data.reactionElement || '')
    if (data.skill && typeof data.skill === 'object') setSkill({ ...defaultSkill(element), ...data.skill })
    if (data.enemy) setEnemy({ level: Number(data.enemy.level) || 95, resistance: data.enemy.resistance != null ? Number(data.enemy.resistance) : 10 })
    setResonance(Array.isArray(data.resonance) ? data.resonance.filter((key) => RESONANCES[key]).slice(0, 2) : [])
    setBuffs(Array.isArray(data.buffs) ? data.buffs : [])
    setPackages(Array.isArray(data.packages) ? data.packages : [])
    if (data.options && typeof data.options === 'object') {
      setOptions({
        transformativeTriggers: Number(data.options.transformativeTriggers) || 1,
        catalyzeTriggers: Number(data.options.catalyzeTriggers) || 1,
        levelCoefficient: data.options.levelCoefficient != null ? String(data.options.levelCoefficient) : '',
      })
    }
    if (data.talentId != null) setTalentId(data.talentId)
    if (data.level != null) setLevel(Number(data.level) || 10)
    if (data.rowIndex != null) setRowIndex(Number(data.rowIndex) || 0)
    if (data.variant != null) setVariant(Number(data.variant) || 0)
    setNotice(`已载入测试组合「${combo.name}」。`)
  }

  function toggleCompare(id) {
    setCompareIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]))
  }

  function addBuff(kind = 'buff') {
    setEditor({ kind, entry: null })
  }
  function editBuff(entry) {
    setEditor({ kind: entry.kind || 'buff', entry })
  }
  function saveBuff(entry) {
    if (editor?.packageInstanceId) {
      setPackages((current) => current.map((item) => {
        if (item.instanceId !== editor.packageInstanceId) return item
        return {
          ...item,
          buffs: (item.buffs || []).map((buff) => (buff.id === entry.id ? entry : buff)),
        }
      }))
    } else {
      setBuffs((current) => {
        const exists = current.some((item) => item.id === entry.id)
        return exists ? current.map((item) => (item.id === entry.id ? entry : item)) : [...current, entry]
      })
    }
    setEditor(null)
  }
  function deleteBuff(entry) {
    if (editor?.packageInstanceId) {
      setPackages((current) => current.map((item) => (
        item.instanceId === editor.packageInstanceId
          ? { ...item, buffs: (item.buffs || []).filter((buff) => buff.id !== entry.id) }
          : item
      )))
    } else {
      setBuffs((current) => current.filter((item) => item.id !== entry.id))
    }
    setEditor(null)
  }
  function toggleBuff(entry) {
    setBuffs((current) => current.map((item) => (item.id === entry.id ? { ...item, enabled: item.enabled === false } : item)))
  }

  function toggleResonance(key) {
    setResonance((current) => {
      if (current.includes(key)) return current.filter((item) => item !== key)
      if (current.length >= 2) {
        setNotice('元素共鸣最多选择 2 个。')
        return current
      }
      return [...current, key]
    })
  }

  function changeDamageType(nextKey) {
    const next = damageTypeMeta(nextKey)
    setDamageType(nextKey)
    if (next.kind !== 'normal') {
      setReaction('none')
      setResistanceElement(next.element || 'geo')
      if (next.key === 'starSuperconduct' && skill.coefficient == null) {
        setSkill((current) => ({ ...current, coefficient: 1.6 }))
      }
    } else {
      setResistanceElement('')
    }
  }

  // 配置持久化
  const configSnapshot = useMemo(() => ({
    version: 2,
    damageType,
    reaction,
    resistanceElement,
    reactionElement,
    skill,
    enemy,
    resonance,
    buffs,
    packages,
    weights: combatWeights,
    options,
    talentId,
    level,
    rowIndex,
    variant,
    updatedAt: new Date().toISOString(),
  }), [damageType, reaction, resistanceElement, reactionElement, skill, enemy, resonance, buffs, packages, combatWeights, options, talentId, level, rowIndex, variant])

  const configRef = useRef(configSnapshot)
  configRef.current = configSnapshot
  const configChangeRef = useRef(onConfigChange)
  configChangeRef.current = onConfigChange
  useEffect(() => {
    if (!configChangeRef.current) return undefined
    const timer = setTimeout(() => configChangeRef.current?.(configSnapshot), 400)
    return () => clearTimeout(timer)
  }, [configSnapshot])
  useEffect(() => () => { configChangeRef.current?.(configRef.current) }, [])

  function applyWeights() {
    if (typeof onApplyWeights !== 'function' || !holistic.length) return
    const weights = {}
    for (const row of holistic) {
      const key = STAT_KEY_TO_GOOD[row.key]
      if (!key || row.gain <= 0) continue
      weights[key] = Math.max(0.05, Math.round(row.weight * 100) / 100)
    }
    if (!Object.keys(weights).length) {
      setNotice('整体成长性权重全为 0，未写入；请检查技能倍率与面板。')
      return
    }
    setCombatWeights(weights)
    onApplyWeights(weights)
    setNotice(labMode
      ? '已写入当前配装的实战权重；跳转世界树搜索时会使用这组权重。'
      : '已写入配装权重（整体成长性）；关闭本窗口后重新计算配装即可用上。')
  }

  function buildCombatSearchProfiles() {
    const profiles = []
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
      profiles.push({ weights: clean, label })
    }
    add(optimizerRequirements?.weights, '配装权重')
    try {
      const rows = holisticCombatGains(growthTargetPanel, config, {
        substatTotals: growthSubstatTotals,
        samples: 24,
      })
      const weights = {}
      for (const row of rows) {
        const key = STAT_KEY_TO_GOOD[row.key]
        if (key && row.gain > 0) weights[key] = Math.max(0.05, row.weight)
      }
      add(weights, '实战成长权重')
    } catch (_) {}
    const scaling = new Set((skill.terms || []).filter((term) => Number(term.multiplier) > 0).map((term) => term.stat))
    if (scaling.has('hp')) add({ hp_: 1, critRate_: 1, critDMG_: 1 }, '生命')
    if (scaling.has('def')) add({ def_: 1, critRate_: 1, critDMG_: 1 }, '防御')
    if (scaling.has('em')) add({ eleMas: 1, critRate_: 1, critDMG_: 1 }, '精通')
    if (scaling.has('atk') || !scaling.size) add({ atk_: 1, critRate_: 1, critDMG_: 1 }, '攻击')
    add({ critRate_: 1, critDMG_: 1 }, '双暴')
    if (config.reaction && config.reaction !== 'none') add({ eleMas: 1 }, '反应精通')
    add({ enerRech_: 1 }, '充能')
    return profiles
  }

  function runCombatSearch() {
    if (combatBuildLoading) return
    setCombatBuildOpen(true)
    const allArtifacts = good?.artifacts || []
    if (!allArtifacts.length) {
      setCombatBuildError('当前账号没有 GOOD 圣遗物数据。')
      return
    }
    setCombatBuildLoading(true)
    setCombatBuildError('')
    setTimeout(() => {
      try {
        if (!(currentResult.total.expected > 0)) {
          setCombatBuildError('当前配置的期望伤害为 0，请先填写技能倍率。')
          return
        }
        const profiles = buildCombatSearchProfiles()
        const evaluator = (candidateArtifacts) => {
          const panel = buildPanelForArtifacts(candidateArtifacts)
          if (!panel) return -Infinity
          return computeCombat(panel, config).total.expected
        }
        const orderedCurrent = SLOTS
          .map((slot) => currentArtifactsSafe.find((artifact) => artifact.slotKey === slot))
          .filter(Boolean)
        const seedBuilds = [orderedCurrent, nextArtifacts].filter((build) => build.length === SLOTS.length)
        const found = searchCombatArtifacts({
          artifacts: allArtifacts,
          requirements: optimizerRequirements || {},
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
        if (!found) {
          setCombatBuildError('没有找到满足主词条 / 套装 / 暴击率约束的组合。')
          return
        }
        const panel = buildPanelForArtifacts(found.artifacts)
        if (!panel) {
          setCombatBuildError('找到了组合，但无法构建实战面板；请检查圣遗物数据。')
          return
        }
        const result = computeCombat(panel, config)
        const summary = summarizeArtifacts(found.artifacts, {
          weights: optimizerRequirements?.weights || {},
          mainStatTable: artifactMainStats,
          critOffset: Number(optimizerRequirements?.critOffset) || 0,
        })
        setCombatBuild({
          ...summary,
          optimizedBy: 'combat',
          expected: result.total.expected,
          weightedDamage: recommendedResult?.total.expected ?? null,
          configKey: combatBuildKey,
          evaluations: found.evaluations,
          patterns: found.patterns,
        })
        setCombatBuildOpen(true)
        setNotice(`已找到实战最佳搭配（${found.evaluations} 次组合评估）；可应用到配装方案。`)
      } catch (error) {
        setCombatBuildError(`搜索失败：${error.message || error}`)
      } finally {
        setCombatBuildLoading(false)
      }
    }, 30)
  }

  function applyCombatBuild() {
    if (!combatBuild || combatBuildLoading || combatBuildStale || typeof onApplyCombatBuild !== 'function') return
    onApplyCombatBuild(combatBuild)
    setNotice('已应用为配装方案；关闭实战分析后可在结果页保存方案。')
  }

  const buffsOnly = buffs.filter((entry) => (entry.kind || 'buff') !== 'debuff')
  const debuffsOnly = buffs.filter((entry) => (entry.kind || 'buff') === 'debuff')
  const activeBuffs = buffs.filter((entry) => entry.enabled !== false)
  const packageActiveCount = packages.reduce((sum, item) => (
    sum + (item.enabled === false ? 0 : (item.buffs || []).filter((buff) => buff.enabled !== false).length)
  ), 0)
  const normalReactions = REACTION_LIST.filter((item) => item.category !== 'none')
  const reactionGroups = [
    ['增幅', normalReactions.filter((item) => item.category === 'amplify')],
    ['剧变', normalReactions.filter((item) => item.category === 'transform')],
    ['激化', normalReactions.filter((item) => item.category === 'catalyze')],
  ]

  const close = ov.close
  return createPortal(
    <div ref={ov.overlayRef} {...ov.overlayProps}
      className={`${embedded ? 'absolute' : 'fixed'} inset-0 z-[100010] flex items-stretch justify-center pointer-events-auto animate-fade-in ${embedded ? 'bg-surface-950' : 'bg-black/80 p-2'}`}>
      <div data-combat-analysis-dialog="" data-ui-glass-dialog=""
        className={`flex flex-col overflow-hidden bg-surface-950 ${embedded ? 'h-full w-full max-w-none max-h-none rounded-none border-0 shadow-none' : 'h-[min(960px,96vh)] w-[min(1500px,98vw)] rounded-xl border border-surface-700/60 shadow-2xl'}`}
        onClick={(event) => event.stopPropagation()}>
        <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-surface-700/50 px-3.5 py-2.5">
          <Crosshair className="h-4 w-4 text-amber-300" />
          <div className="min-w-0 flex-1">
            <div className="text-[12px] font-semibold text-surface-100">
              实战分析 · {char?.name_zh || char?.name}
              {isLab && <span className="ml-2 rounded border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 text-[8px] font-normal text-amber-200">提瓦特实战分析局</span>}
            </div>
            <div className="text-[9px] text-surface-500">
              {isLab
                ? `${labBuildList.length} 套配装并排 · 共享同一套技能 / 增益 / 敌人配置 · 双暴按期望`
                : '用户填写为主 · 手动增益/减益 · 当前仓库面板与配装方案对比 · 双暴按期望'}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button type="button" onClick={() => setShowProcess((value) => !value)}
              className={`rounded border px-2 py-1 text-[9px] ${showProcess ? 'border-sky-400/50 bg-sky-500/10 text-sky-200' : 'border-surface-700/60 text-surface-300 hover:bg-surface-800'}`}>
              <Calculator className="mr-0.5 inline h-3 w-3" />计算过程
            </button>
            <button onClick={close} aria-label="关闭实战分析" className="rounded p-1 text-surface-400 hover:bg-surface-800 hover:text-surface-200"><X className="h-4 w-4" /></button>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-3 py-2.5 space-y-2.5">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-16 text-[10px] text-surface-400"><Sparkles className="h-4 w-4 animate-spin" />正在读取技能与面板数据…</div>
          ) : (
            <>
              {notice && <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 text-[9px] leading-relaxed text-sky-200">{notice}</div>}
              {!currentFromApi && <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[9px] text-amber-200">当前账号没有米游社角色面板，仓库面板按 GOOD 装备估算；条件触发的武器/套装效果请用增益条目补入。</div>}
              {!currentPanel?.atk && <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[9px] text-rose-200">没有读到有效攻击力面板，请检查账号数据或 GOOD 导入。</div>}

              {isLab ? (
                <section className={`grid gap-2 ${labResults.length > 2 ? 'md:grid-cols-2 xl:grid-cols-4' : 'md:grid-cols-2'}`}>
                  {labResults.map((build, index) => {
                    const expected = build.result?.total?.expected || 0
                    const base = labResults[0]?.result?.total?.expected || 0
                    const buildDelta = index > 0 && base > 0 ? (expected - base) / base * 100 : null
                    return (
                      <DamageCard
                        key={build.id}
                        title={build.name}
                        sub={`${build.weapon?.name || '无武器'} · ${(build.summary?.sets || []).map((set) => `${set.setName}×${set.count}`).join(' / ') || '散件'} · ${damageMeta.label}`}
                        result={build.result}
                        delta={buildDelta}
                      />
                    )
                  })}
                </section>
              ) : (
                <section className="grid gap-2 md:grid-cols-2">
                  <DamageCard title="当前仓库面板" sub={`${currentFromApi ? '米游社角色详情' : 'GOOD 装备估算'} · ${damageMeta.label}`} result={currentResult} />
                  <DamageCard title="配装方案面板" sub={nextArtifacts.length ? (result?.setBonuses?.map((item) => `${item.setName}×${item.count}`).join('，') || '推荐 5 件') : '尚未生成配装方案'} result={recommendedResult} delta={delta} />
                </section>
              )}
              {!isLab && nextArtifacts.length > 0 && (
                <div className="rounded-lg border border-surface-700/40 bg-surface-900/30 px-2.5 py-1.5 text-[8px] leading-relaxed text-surface-500">
                  配装方案目前计入了圣遗物主副词条差值与 2 件套面板差；4 件套、武器被动、命座等条件效果请用增减益包/条目补入。当前与配装方案共用同一组包增益，因此两套不同套装的 4 件套差异建议分别保存为测试组合，再结合面板差一起看。
                </div>
              )}

              {!isLab && (
              <section className="rounded-xl border border-sky-500/20 bg-sky-500/5">
                <div className="flex flex-wrap items-center gap-2 px-2.5 py-1.5">
                  <button type="button" onClick={() => setCombatBuildOpen((value) => !value)}
                    aria-expanded={combatBuildOpen}
                    className="flex min-w-0 items-center gap-1.5 text-left">
                    <Wand2 className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                    <span className="text-[10px] font-medium text-sky-200">实战最佳搭配</span>
                    <ChevronDown className={`h-3 w-3 shrink-0 text-surface-500 transition-transform ${combatBuildOpen ? 'rotate-180' : ''}`} />
                  </button>
                  <span className="hidden min-w-0 flex-1 truncate text-[8px] text-surface-500 lg:inline">
                    按当前技能、增益、敌人参数直接比较期望伤害；主词条 / 套装 / 暴击率 / 穿戴范围沿用配装建议
                  </span>
                  <div className="ml-auto flex items-center gap-2">
                    {combatBuild && !combatBuildOpen && (
                      <span className="font-mono text-[9px] text-sky-200">
                        最佳 {fmt(combatBuild.expected)}{combatBuildStale ? '（需重搜）' : ''}
                      </span>
                    )}
                    <button type="button" onClick={runCombatSearch}
                      disabled={combatBuildLoading || !(good?.artifacts || []).length}
                      className="inline-flex items-center gap-1 rounded bg-sky-500/15 px-2 py-1 text-[9px] text-sky-200 hover:bg-sky-500/25 disabled:opacity-40">
                      {combatBuildLoading ? <Sparkles className="h-3 w-3 animate-spin" /> : <Wand2 className="h-3 w-3" />}
                      {combatBuildLoading ? '搜索中…' : combatBuild ? '重新搜索' : '搜索实战最佳搭配'}
                    </button>
                  </div>
                </div>

                {combatBuildOpen && (
                  <div className="space-y-2 border-t border-sky-500/15 p-2.5">
                    <div className="text-[8px] leading-relaxed text-surface-500">
                      只计主副词条与 2 件套面板差；4 件套 / 武器 / 命座等条件效果仍需增减益包补入；搜索式局部最优。
                    </div>
                    {combatBuildError && (
                      <div className="rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[8px] text-rose-200">{combatBuildError}</div>
                    )}
                    {combatBuildStale && (
                      <div className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[8px] text-amber-200">
                        实战配置已变化，当前结果可能过期，请重新搜索。
                      </div>
                    )}

                    {combatBuild && (
                      <>
                        <div className="grid gap-1.5 sm:grid-cols-3">
                          <div className="rounded border border-surface-700/40 bg-surface-900/40 px-2 py-1.5">
                            <div className="text-[8px] text-surface-500">实战最佳期望</div>
                            <div className="font-mono text-[14px] text-sky-200">{fmt(combatBuild.expected)}</div>
                          </div>
                          <div className="rounded border border-surface-700/40 bg-surface-900/40 px-2 py-1.5">
                            <div className="text-[8px] text-surface-500">对比当前仓库</div>
                            <div className={`font-mono text-[14px] ${combatBuildDelta > 0 ? 'text-green-300' : combatBuildDelta < 0 ? 'text-rose-300' : 'text-surface-300'}`}>
                              {combatBuildDelta == null ? '—' : pct(combatBuildDelta)}
                            </div>
                            <div className="text-[7px] text-surface-500">当前 {fmt(currentResult.total.expected)}</div>
                          </div>
                          <div className="rounded border border-surface-700/40 bg-surface-900/40 px-2 py-1.5">
                            <div className="text-[8px] text-surface-500">对比原配装方案</div>
                            <div className={`font-mono text-[14px] ${combatBuildPlanDelta > 0 ? 'text-green-300' : combatBuildPlanDelta < 0 ? 'text-rose-300' : 'text-surface-300'}`}>
                              {combatBuildPlanDelta == null ? '—' : pct(combatBuildPlanDelta)}
                            </div>
                            <div className="text-[7px] text-surface-500">
                              {combatBuild.weightedDamage != null ? `原方案 ${fmt(combatBuild.weightedDamage)}` : '没有配装方案'}
                            </div>
                          </div>
                        </div>

                        <div className="grid gap-2 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
                          {combatBuild.artifacts.map((artifact) => (
                            <ResultArtifact
                              key={artifact.slotKey}
                              artifact={artifact}
                              mainStat={combatBuild.mainStats?.find((stat) => stat.slotKey === artifact.slotKey)}
                              weights={optimizerRequirements?.weights || {}}
                            />
                          ))}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {combatBuild.setBonuses?.map((bonus) => (
                            <span key={bonus.setKey} className="rounded border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 text-[8px] text-amber-200">
                              {bonus.setName} ×{bonus.count}
                            </span>
                          ))}
                          <button type="button" onClick={applyCombatBuild}
                            disabled={combatBuildLoading || combatBuildStale || typeof onApplyCombatBuild !== 'function'}
                            className="ml-auto rounded bg-green-500/15 px-2 py-1 text-[9px] text-green-200 hover:bg-green-500/25 disabled:opacity-40">
                            应用为配装方案
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </section>
              )}

              {isLab && (
                <section className="rounded-xl border border-emerald-500/25 bg-emerald-500/5">
                  <div className="flex flex-wrap items-center gap-2 px-2.5 py-1.5">
                    <Wand2 className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                    <span className="text-[10px] font-medium text-emerald-200">实战最佳搭配 · 在世界树</span>
                    <span className="hidden min-w-0 flex-1 truncate text-[8px] text-surface-500 lg:inline">
                      保留按实战期望搜索 5 件圣遗物组合，并能应用为配装方案；当前配装与分析配置会一起带过去
                    </span>
                    <button
                      type="button"
                      onClick={onOpenWorldTree}
                      disabled={typeof onOpenWorldTree !== 'function'}
                      className="ml-auto inline-flex items-center gap-1 rounded bg-emerald-500/15 px-2 py-1 text-[9px] text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-40"
                    >
                      <Wand2 className="h-3 w-3" />去世界树找圣遗物
                    </button>
                  </div>
                </section>
              )}

              <CombatCombosSection
                combos={characterCombos}
                hiddenCount={hiddenComboCount}
                compareIds={compareIds}
                compareRows={compareRows}
                characterName={char?.name_zh || char?.name || ''}
                onToggleCompare={toggleCompare}
                onLoad={loadCombo}
                onSave={saveCombo}
                onOverwrite={overwriteCombo}
                onDelete={deleteCombo}
                onRename={renameCombo}
                onClearCompare={() => setCompareIds([])}
              />

              <div className="grid min-w-0 gap-2.5 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,.95fr)]">
                <div className="min-w-0 space-y-2.5">
                  <Section icon={Target} title="伤害类型与技能" hint="伤害类型决定公式；倍率默认读取技能表，可手动改"
                    actions={<span className="text-[8px] text-surface-500">{damageMeta.kind === 'normal' ? '常规伤害' : '月曜/星烁直伤'}</span>}>
                    <div className="space-y-2">
                      <div>
                        <div className="mb-1 text-[9px] text-surface-400">伤害类型</div>
                        <div className="flex flex-wrap gap-1">
                          {DAMAGE_TYPE_LIST.map((item) => (
                            <Chip key={item.key} active={damageType === item.key} onClick={() => changeDamageType(item.key)}
                              title={item.label}>
                              {item.kind === 'normal' ? (ELEMENT_LABELS[item.element] || item.label) : item.short}
                              {item.kind !== 'normal' && <span className="ml-0.5 text-[7px] text-surface-500">{item.kind === 'lunar' ? '月' : '星'}</span>}
                            </Chip>
                          ))}
                        </div>
                      </div>

                      <div className="grid gap-1.5 sm:grid-cols-3">
                        <SelectField label="技能" value={talent?.id ?? ''} onChange={changeTalent}>
                          {skillTalents.map((item) => <option key={item.id} value={item.id}>{item.name_zh || item.type}</option>)}
                        </SelectField>
                        <MiniField label="技能等级" value={level} min={1} max={15} onChange={changeLevel} />
                        <SelectField label="分段倍率" value={option?.index ?? 0} onChange={changeRow} disabled={!skillOptions.length}>
                          {skillOptions.map((item) => <option key={item.index} value={item.index}>{item.label} · {fixed(item.variants?.[0]?.multiplier, 1)}%</option>)}
                        </SelectField>
                      </div>

                      {option && (
                        <div className="flex flex-wrap items-center gap-1.5 rounded bg-surface-900/50 px-1.5 py-1 text-[8px] text-surface-400">
                          <span>原始倍率</span>
                          <span className="font-mono text-surface-200">{option.raw}</span>
                          {option.variants.length > 1 && (
                            <>
                              <span className="text-surface-500">变体</span>
                              <select value={variant} onChange={(event) => changeVariant(Number(event.target.value))}
                                className="h-6 rounded border border-surface-700/60 bg-surface-800 px-1 text-[8px] text-surface-200">
                                {option.variants.map((item, index) => <option key={index} value={index}>{item.raw} = {fixed(item.multiplier, 1)}%</option>)}
                              </select>
                            </>
                          )}
                          <button type="button" onClick={resetSkillFromTable} className="ml-auto inline-flex items-center gap-0.5 rounded border border-surface-700/60 px-1.5 py-0.5 text-[8px] text-surface-300 hover:border-sky-400/50">
                            <RefreshCw className="h-2.5 w-2.5" />按技能表重载
                          </button>
                        </div>
                      )}

                      <div className="rounded-lg border border-surface-700/40 bg-surface-900/30 p-1.5">
                        <div className="mb-1 flex flex-wrap items-center gap-1.5">
                          <span className="text-[9px] text-surface-300">基础区倍率项</span>
                          <span className="text-[8px] text-surface-500">默认攻击力；明确写生命/防御/精通时自动识别；可叠加双缩放</span>
                          <button type="button" onClick={addTerm} className="ml-auto inline-flex items-center gap-0.5 rounded border border-surface-700/60 px-1.5 py-0.5 text-[8px] text-surface-300 hover:border-sky-400/50"><Plus className="h-2.5 w-2.5" />加一项</button>
                        </div>
                        <div className="space-y-1">
                          {(skill.terms || []).map((term, index) => (
                            <div key={index} className="grid grid-cols-[72px_1fr_58px_24px] items-center gap-1">
                              <select value={term.stat || 'atk'} onChange={(event) => updateTerm(index, { stat: event.target.value })}
                                className="h-6 rounded border border-surface-700/60 bg-surface-800 px-1 text-[9px] text-surface-200">
                                <option value="atk">攻击力</option><option value="hp">生命值</option><option value="def">防御力</option><option value="em">元素精通</option>
                              </select>
                              <span className="flex items-center gap-0.5 rounded border border-surface-700/60 bg-surface-800 px-1">
                                <input type="number" value={term.multiplier ?? ''} aria-label={`第 ${index + 1} 项倍率`}
                                  onFocus={clearZeroOnNumberFocus} onBlur={restoreZeroOnNumberBlur}
                                  onChange={(event) => updateTerm(index, { multiplier: Number(event.target.value) || 0 })}
                                  className="h-6 min-w-0 flex-1 bg-transparent text-right text-[9px] text-surface-100 tabular-nums focus:outline-none" />
                                <span className="text-[8px] text-surface-500">%</span>
                              </span>
                              <input type="number" min="1" value={term.hits ?? 1} onChange={(event) => updateTerm(index, { hits: Math.max(1, Number(event.target.value) || 1) })}
                                onFocus={clearZeroOnNumberFocus} onBlur={restoreZeroOnNumberBlur}
                                aria-label={`第 ${index + 1} 项段数`}
                                className="h-6 rounded border border-surface-700/60 bg-surface-800 px-1 text-right text-[9px] text-surface-200" />
                              <button type="button" onClick={() => removeTerm(index)} aria-label={`删除第 ${index + 1} 个倍率项`}
                                className="rounded p-1 text-surface-500 hover:bg-red-500/10 hover:text-red-300"><Trash2 className="h-3 w-3" /></button>
                            </div>
                          ))}
                          {!(skill.terms || []).length && <div className="py-2 text-center text-[8px] text-surface-500">没有倍率项。请选技能分段或手动添加。</div>}
                        </div>
                        <div className="mt-1 text-[8px] text-surface-500">倍率为该行的合计值；「段数」只用于展示与羽毛默认段数，不会把倍率再乘一次。</div>
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          <span className="text-[8px] text-surface-500">技能类型</span>
                          {Object.entries(SKILL_TAG_LABELS).map(([key, label]) => (
                            <Chip key={key} active={(skill.tags || []).includes(key)}
                              onClick={() => setSkill((current) => ({
                                ...current,
                                tags: (current.tags || []).includes(key)
                                  ? (current.tags || []).filter((tag) => tag !== key)
                                  : [...(current.tags || []), key],
                              }))}>{label}</Chip>
                          ))}
                          <span className="ml-auto font-mono text-[8px] text-surface-400">
                            合计 {(skill.terms || []).reduce((sum, term) => sum + (Number(term.multiplier) || 0), 0).toFixed(2)}%
                          </span>
                        </div>
                      </div>

                      <div className="grid gap-1.5 sm:grid-cols-3">
                        <SelectField label="触发反应" value={reaction} onChange={setReaction} disabled={isLunarOrStar}>
                          <option value="none">不触发反应</option>
                          {reactionGroups.map(([label, items]) => (
                            <optgroup key={label} label={label}>
                              {items.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
                            </optgroup>
                          ))}
                        </SelectField>
                        <SelectField label="抗性元素" value={activeResistanceElement} onChange={setResistanceElement} disabled={!isLunarOrStar}>
                          {Object.entries(ELEMENT_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                        </SelectField>
                        {damageType === 'starSuperconduct' ? (
                          <MiniField label="星超导直伤系数" value={skill.coefficient ?? 1.6} step="0.01"
                            onChange={(value) => setSkill((current) => ({ ...current, coefficient: Number(value) || 1.6 }))} />
                        ) : (
                          <div className="flex flex-col gap-0.5">
                            <span className="text-[9px] text-surface-400">直伤系数</span>
                            <div className="flex h-7 items-center rounded border border-surface-700/50 bg-surface-900/50 px-1.5 text-[10px] text-surface-300">
                              {damageMeta.kind === 'normal' ? '常规伤害 ×1' : `${fixed(damageMeta.coefficient ?? 1, 3)}（固定）`}
                            </div>
                          </div>
                        )}
                      </div>

                      {isLunarOrStar && (
                        <div className="rounded border border-amber-500/20 bg-amber-500/5 px-2 py-1 text-[8px] leading-relaxed text-amber-100/80">
                          月曜/星烁直伤：不吃常规增伤，无视防御；专属伤害加成与元素精通进入基础区，最后乘抗性、双暴与擢升。{damageType === 'starSuperconduct' ? '星超导系数默认 1.6，可按极星辉域层数修改。' : ''}
                        </div>
                      )}
                      {!isLunarOrStar && reaction !== 'none' && REACTIONS[reaction] && (
                        <div className="text-[8px] text-surface-500">
                          {REACTIONS[reaction].category === 'amplify' ? '增幅反应会乘在主伤害上；' : REACTIONS[reaction].category === 'transform' ? '剧变反应会作为独立一条伤害计入合计（不吃防御/增伤/双暴）；' : '激化值会加到基础区，再正常吃增伤/双暴/防御/抗性；'}反应元素：{ELEMENT_LABELS[reaction === 'swirl' ? (reactionElement || 'anemo') : REACTIONS[reaction].element] || REACTIONS[reaction].element}。
                        </div>
                      )}
                      {reaction === 'swirl' && (
                        <SelectField label="扩散元素（剧变伤害用）" value={reactionElement || 'anemo'} onChange={setReactionElement}>
                          {Object.entries(ELEMENT_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                        </SelectField>
                      )}
                    </div>
                  </Section>

                  <Section icon={Users} title="配队 · 元素共鸣" hint="0-2 个；共鸣增益不在增益栏重复列示"
                    actions={<span className="text-[8px] text-surface-500">{resonance.length}/2</span>}>
                    <div className="flex flex-wrap gap-1">
                      {RESONANCE_LIST.map((item) => (
                        <Chip key={item.key} active={resonance.includes(item.key)} onClick={() => toggleResonance(item.key)} title={item.note}>
                          {item.label}
                          <span className="ml-1 text-[7px] text-surface-500">{item.element ? ELEMENT_LABELS[item.element] : ''}</span>
                        </Chip>
                      ))}
                    </div>
                    <div className="mt-1 space-y-0.5">
                      {resonance.map((key) => {
                        const item = RESONANCES[key]
                        return <div key={key} className="text-[8px] text-surface-400">· <span className="text-surface-200">{item.label}</span>：{item.note}</div>
                      })}
                      {!resonance.length && <div className="text-[8px] text-surface-500">没有选择元素共鸣。双火/双水/双草/双冰会直接参与面板；双岩按护盾已触发处理，双雷/双风无直伤收益。</div>}
                      {resonance.some((key) => ['geo', 'cryo'].includes(key)) && <div className="text-[8px] text-amber-200/70">条件共鸣按“已触发”处理；如需取消某个效果，请改用增益条目手动覆盖。</div>}
                    </div>
                  </Section>

                  <Section icon={Gauge} title="怪物配置" hint="等级用于防御区；抗性用于抗性区">
                    <div className="grid grid-cols-2 gap-2">
                      <MiniField label="怪物等级" value={enemy.level} min={1} onChange={(value) => setEnemy((current) => ({ ...current, level: Math.max(1, Number(value) || 90) }))} />
                      <MiniField label="基础抗性" value={enemy.resistance} suffix="%" onChange={(value) => setEnemy((current) => ({ ...current, resistance: Number(value) || 0 }))} />
                    </div>
                    <div className="mt-1 text-[8px] text-surface-500">元素抗性降低（增益/减益）会按伤害元素从基础抗性中扣除；负抗按 1 - 抗性/2 计算。</div>
                    <div className="mt-1.5">
                      <button type="button" onClick={() => setAdvancedOpen((value) => !value)} className="inline-flex items-center gap-1 text-[9px] text-surface-300 hover:text-white">
                        <ChevronDown className={`h-3 w-3 transition-transform ${advancedOpen ? 'rotate-180' : ''}`} />高级：反应次数 / 等级系数
                      </button>
                      {advancedOpen && (
                        <div className="mt-1.5 grid gap-2 sm:grid-cols-3">
                          <MiniField label="剧变触发次数" value={options.transformativeTriggers} min={0} onChange={(value) => setOptions((current) => ({ ...current, transformativeTriggers: value }))} />
                          <MiniField label="激化触发次数" value={options.catalyzeTriggers} min={0} onChange={(value) => setOptions((current) => ({ ...current, catalyzeTriggers: value }))} />
                          <div className="flex flex-col gap-0.5">
                            <MiniField label="等级系数覆盖" value={options.levelCoefficient} onChange={(value) => setOptions((current) => ({ ...current, levelCoefficient: value }))} />
                            <span className="text-[8px] text-surface-500">留空按数据表自动取（当前等级 {level} 的剧变系数）。</span>
                          </div>
                        </div>
                      )}
                    </div>
                  </Section>
                </div>

                <div className="min-w-0 space-y-2.5">
                  <Section icon={Wand2} title="增益与减益" hint="每项可填多项数值；tag 标记来源"
                    actions={(
                      <>
                        <button type="button" onClick={() => addBuff('buff')} className="inline-flex items-center gap-0.5 rounded border border-sky-500/40 bg-sky-500/10 px-1.5 py-0.5 text-[8px] text-sky-200 hover:bg-sky-500/20"><Plus className="h-2.5 w-2.5" />增益</button>
                        <button type="button" onClick={() => addBuff('debuff')} className="inline-flex items-center gap-0.5 rounded border border-rose-500/40 bg-rose-500/10 px-1.5 py-0.5 text-[8px] text-rose-200 hover:bg-rose-500/20"><Plus className="h-2.5 w-2.5" />减益</button>
                        <button type="button" onClick={importSelfCandidates} className="inline-flex items-center gap-0.5 rounded border border-purple-500/40 bg-purple-500/10 px-1.5 py-0.5 text-[8px] text-purple-200 hover:bg-purple-500/20" title="旧版自身天赋/命座/技能文本识别；默认关闭，需逐条核对"><Sparkles className="h-2.5 w-2.5" />自身候选</button>
                        <button type="button" onClick={openSelfCandidatePackage} className="inline-flex items-center gap-0.5 rounded border border-purple-500/40 bg-purple-500/10 px-1.5 py-0.5 text-[8px] text-purple-200 hover:bg-purple-500/20" title="从自身天赋/命座/技能文本生成候选包（实验，需核对后保存）"><Package className="h-2.5 w-2.5" />候选包</button>
                      </>
                    )}>
                    <div className="grid gap-2 lg:grid-cols-2">
                      <div>
                        <div className="mb-1 flex items-center justify-between text-[9px]">
                          <span className="text-sky-200">增益 <span className="text-surface-500">{buffsOnly.filter((entry) => entry.enabled !== false).length}/{buffsOnly.length}</span></span>
                          <span className="text-[8px] text-surface-500">同名词条相加</span>
                        </div>
                        <div className="space-y-1">
                          {buffsOnly.map((entry) => (
                            <EntryRow key={entry.id} entry={entry} onToggle={toggleBuff} onEdit={editBuff} onDelete={deleteBuff} />
                          ))}
                          {!buffsOnly.length && <div className="rounded border border-dashed border-surface-700/50 py-6 text-center text-[9px] text-surface-500">还没有独立增益。点右上「+ 增益」添加，或从下方包仓库导入；自动识别默认关闭。</div>}
                        </div>
                      </div>
                      <div>
                        <div className="mb-1 flex items-center justify-between text-[9px]">
                          <span className="text-rose-200">减益 <span className="text-surface-500">{debuffsOnly.filter((entry) => entry.enabled !== false).length}/{debuffsOnly.length}</span></span>
                          <span className="text-[8px] text-surface-500">作用在怪身上，公式与增益相同</span>
                        </div>
                        <div className="space-y-1">
                          {debuffsOnly.map((entry) => (
                            <EntryRow key={entry.id} entry={entry} onToggle={toggleBuff} onEdit={editBuff} onDelete={deleteBuff} />
                          ))}
                          {!debuffsOnly.length && <div className="rounded border border-dashed border-surface-700/50 py-6 text-center text-[9px] text-surface-500">还没有独立减益。可添加减防、无视防御、减抗、受到伤害/暴击率/暴击伤害提高，或从包仓库导入。</div>}
                        </div>
                      </div>
                    </div>
                    <div className="mt-2">
                      <CombatPackageShelf
                        packages={packages}
                        catalog={packageCatalog}
                        onOpenLibrary={() => setPackageLibraryOpen(true)}
                        onSaveCurrent={openSaveCurrentPackage}
                        onRemove={removePackage}
                        onToggleEnabled={togglePackageEnabled}
                        onToggleBuff={togglePackageBuff}
                        onSwitchVariant={switchPackageVariant}
                        onPanelChange={updatePackagePanel}
                        onSaveVariant={openSaveInstance}
                        onEditBuff={editPackageBuff}
                      />
                    </div>
                    <div className="mt-1.5 text-[8px] text-surface-500">生效 {activeBuffs.length} 条（包内另 {packageActiveCount} 条）；未勾选的条目保留但不参与计算。条件触发的武器/套装/命座效果请用包/条目补入，避免与面板重复。</div>
                  </Section>

                  <Section icon={Layers} title={isLab ? '多配装面板对比' : '面板对比'} hint={isLab ? '每套配装用自己的面板；期望伤害共享右侧同一套分析配置' : '仓库面板 → 实战面板；配装方案由圣遗物优化器生成'}>
                    {isLab ? (
                      <LabPanelCompare builds={labResults} element={currentResult.element} />
                    ) : (
                      <>
                        <PanelCompare currentPanel={currentPanel} recommendedPanel={recommendedPanel} currentResult={currentResult} recommendedResult={recommendedResult} currentFromApi={currentFromApi} element={currentResult.element} />
                        {!nextArtifacts.length && <div className="mt-1 text-[8px] text-surface-500">当前没有配装方案；关闭本窗口后在圣遗物分配建议里运行一次，本页会自动出现「配装方案面板」。</div>}
                      </>
                    )}
                  </Section>
                </div>
              </div>

              <details className="rounded-xl border border-amber-500/20 bg-amber-500/5"
                open={growthOpen}
                onToggle={(event) => setGrowthOpen(event.currentTarget.open)}>
                <summary className="cursor-pointer select-none px-2.5 py-1.5 text-[10px] font-medium text-amber-200 marker:content-none">
                  每词条成长性收益
                  <span className="ml-2 text-[8px] font-normal text-surface-500">局部 +1 仅作参考；写入权重使用从零开始平均的整体成长性权重</span>
                </summary>
                <div className="space-y-3 border-t border-amber-500/15 p-2.5">
                  <div>
                    <div className="mb-1 flex flex-wrap items-center gap-1.5">
                      <span className="text-[9px] font-medium text-surface-300">局部边际收益（当前面板 +1 条）</span>
                      <span className="text-[8px] text-surface-500">受当前面板饱和影响，不能直接当权重；收益为 0 的词条已隐藏</span>
                    </div>
                    {marginal.some((row) => row.gain > 0) ? (
                      <div className="grid gap-1 grid-cols-[repeat(auto-fit,minmax(160px,1fr))]">
                        {marginal.filter((row) => row.gain > 0).map((row) => (
                          <GrowthRow
                            key={row.key}
                            label={statDef(row.key).label}
                            gain={row.gain}
                            gainPct={row.gainPct}
                            weight={row.weight}
                          />
                        ))}
                      </div>
                    ) : (
                      <div className="text-[8px] text-surface-500">当前面板下没有正收益词条。</div>
                    )}
                  </div>

                  <div className="border-t border-amber-500/15 pt-2">
                    <div className="mb-1 flex flex-wrap items-center gap-1.5">
                      <span className="text-[9px] font-medium text-amber-200">整体成长性权重（从零开始平均）</span>
                      <span className="text-[8px] text-surface-500">零词条基线 = 当前/配装面板扣除圣遗物副词条；按实际词条逐条加回，取每次加入的平均收益</span>
                    </div>
                    {holistic.some((row) => row.gain > 0) ? (
                      <>
                        <div className="grid gap-1 grid-cols-[repeat(auto-fit,minmax(160px,1fr))]">
                          {holistic.filter((row) => row.gain > 0).map((row) => (
                            <GrowthRow
                              key={row.key}
                              label={statDef(row.key).label}
                              gain={row.gain}
                              gainPct={row.gainPct}
                              weight={row.weight}
                              rolls={row.rolls}
                              weightClass="text-amber-300"
                            />
                          ))}
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <button type="button" onClick={applyWeights}
                            disabled={typeof onApplyWeights !== 'function'}
                            className="rounded bg-amber-500/20 px-2 py-1 text-[9px] text-amber-200 hover:bg-amber-500/30 disabled:opacity-40">写入配装权重</button>
                          <span className="text-[8px] text-surface-500">权重 = 该词条从零平均收益 / 最大平均收益；写入的是这组整体权重，不是上面的局部边际。</span>
                        </div>
                      </>
                    ) : (
                      <div className="text-[8px] text-surface-500">当前没有正收益词条；请检查技能倍率与面板。</div>
                    )}
                  </div>
                </div>
              </details>

              {showProcess && (
                <section className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Calculator className="h-3.5 w-3.5 text-sky-300" />
                    <span className="text-[11px] font-medium text-surface-200">完整计算过程</span>
                    <span className="text-[9px] text-surface-500">每个乘区都展开；未生效条目会单独列出原因</span>
                    <span className="ml-auto text-[8px] text-surface-500">期望 = 非暴击 × (1 + Min(100%,暴击率) × 暴击伤害)</span>
                  </div>
                  {isLab ? (
                    <div className={`grid gap-2 ${labResults.length > 1 ? 'xl:grid-cols-2' : ''}`}>
                      {labResults.map((build) => (
                        <CombatProcess key={build.id} result={build.result} title={`${build.name} · 计算过程`} />
                      ))}
                    </div>
                  ) : (
                    <div className={`grid gap-2 ${recommendedResult ? 'xl:grid-cols-2' : ''}`}>
                      <CombatProcess result={currentResult} title="当前仓库 · 计算过程" />
                      {recommendedResult && <CombatProcess result={recommendedResult} title="配装方案 · 计算过程" />}
                    </div>
                  )}
                </section>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-surface-700/40 pt-2 text-[8px] leading-relaxed text-surface-500">
                <span>本页以手动输入为主：增益/减益条目可挂角色、武器、圣遗物、敌人来源 tag；月曜/星烁直伤使用专属公式。增减益包、差分包、测试组合（按被分析角色绑定）与多组合对比已接入。</span>
                <span>期望双暴 = 1 + Min(100%,暴击率) × 暴击伤害</span>
              </div>
            </>
          )}
        </div>
      </div>

      <BuffEditorModal
        open={Boolean(editor)}
        entry={editor?.entry || null}
        kind={editor?.kind || 'buff'}
        char={char}
        charImage={charImage}
        currentPanel={currentPanel}
        onClose={() => setEditor(null)}
        onSave={saveBuff}
        onDelete={deleteBuff}
      />

      <CombatPackageLibraryModal
        open={packageLibraryOpen}
        catalog={packageCatalog}
        accountContext={{ good, char, charDetail }}
        devMode={devMode}
        onClose={() => setPackageLibraryOpen(false)}
        onReload={reloadPackageCatalog}
        onImportVariant={importPackageVariant}
        onImportVariants={importPackageVariants}
        onCreateNew={() => setSavePackageState({ mode: 'create', parent: null })}
        onCreateVariant={openSavePackageVariant}
        onEditVariant={openEditPackageVariant}
        onDeleteVariant={deletePackageVariant}
        onTransferSeries={transferPackageSeries}
      />

      <SavePackageModal
        open={Boolean(savePackageState)}
        mode={savePackageState?.mode || 'create'}
        parent={savePackageState?.parent || null}
        initialEntries={savePackageState?.entries || null}
        autoCandidates={buildAutoCandidatesForOwner}
        context={packageContext}
        devMode={devMode}
        onClose={() => setSavePackageState(null)}
        onSave={savePackage}
      />
    </div>,
    host || document.body,
  )
}
