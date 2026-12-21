/**
 * 旧版自动识别 → 新版增减益条目的适配层。
 *
 * 旧目录/文本启发式仍然保留，但只用于生成「候选」：
 *   - 默认不参与计算（enabled=false）；
 *   - 用户可以在工作台/保存包里逐条核对、改值或删除；
 *   - 生成包时由用户显式保存，不会自动进入当前分析。
 */
import { ELEMENT_LABELS } from './combatV2.mjs'
import { artifactSetCounts, collectTeammateBuffs } from './combatAnalysis.mjs'

const SKILL_TAGS = new Set(['normal', 'charged', 'plunge', 'skill', 'burst'])

function scopeFromAppliesTo(appliesTo = []) {
  const scope = {}
  const elementScopes = (appliesTo || []).filter((tag) => ELEMENT_LABELS[tag])
  const skillScopes = (appliesTo || []).filter((tag) => SKILL_TAGS.has(tag))
  if (elementScopes.length) scope.elements = elementScopes
  if (skillScopes.length) scope.skillTags = skillScopes
  return scope
}

/**
 * 把一条旧版 buff/debuff 转成新版条目。
 * @param {object} old 旧版 buildSelfBuffs / collectTeammateBuffs 的条目
 * @param {object} options { index, ownerName, ownerImage, enabled, sourceType }
 */
export function convertLegacyBuff(old, {
  index = 0, ownerName = '', ownerImage = '', enabled = false, sourceType = 'character',
} = {}) {
  if (!old || typeof old !== 'object') return null
  const stats = { ...(old.stats || {}) }
  if (stats.physicalDmg) {
    stats.physical_dmg = (stats.physical_dmg || 0) + Number(stats.physicalDmg)
    delete stats.physicalDmg
  }
  if (old.enemy) {
    if (old.enemy.resShred) stats.resShred = (stats.resShred || 0) + Number(old.enemy.resShred)
    if (old.enemy.defShred) stats.defShred = (stats.defShred || 0) + Number(old.enemy.defShred)
    if (old.enemy.vulnerability) stats.enemyDmgBonus = (stats.enemyDmgBonus || 0) + Number(old.enemy.vulnerability)
  }
  const feather = stats.flatDamage
    ? {
        basis: 'fixed', stat: 'atk', ratio: 0,
        flat: Number(stats.flatDamage) || 0,
        hits: Math.max(1, Number(old.hits) || 1),
      }
    : null
  delete stats.flatDamage
  // 旧版的 reactionFlat（菈乌玛苍色祷歌之类）在新版里近似记作月曜专属加成；
  // 真正的数值应在包/条目里用「羽毛」或月曜专属加精修。
  if (stats.reactionFlat) {
    stats.lunarDmg = (stats.lunarDmg || 0) + Number(stats.reactionFlat)
    delete stats.reactionFlat
  }
  const hasStats = Object.values(stats).some((value) => Number(value) !== 0)
  if (!hasStats && !feather) return null
  const scope = scopeFromAppliesTo(old.appliesTo)
  if (old.enemy?.element && old.enemy.element !== 'all') scope.elements = [old.enemy.element]
  return {
    id: `candidate-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 6)}`,
    kind: old.kind === 'debuff' ? 'debuff' : 'buff',
    label: old.label || old.source || '自动识别候选',
    enabled: Boolean(enabled),
    candidate: true,
    stats,
    ...(feather ? { feather } : {}),
    scope,
    source: {
      type: sourceType,
      name: old.source || ownerName || '自动识别',
      image: ownerImage || '',
      tag: '识别',
    },
    condition: old.condition || '',
  }
}

export function convertLegacyBuffs(buffs = [], options = {}) {
  return (buffs || [])
    .map((old, index) => convertLegacyBuff(old, { ...options, index }))
    .filter(Boolean)
}

/** 队友候选：调用旧版队伍增益收集器，再逐条适配成新条目。 */
export function buildTeammateCandidateEntries(teammate, {
  enabled = true, ownerImage = '', sourceType = 'character',
} = {}) {
  const oldBuffs = collectTeammateBuffs(teammate)
  return convertLegacyBuffs(oldBuffs, {
    ownerName: teammate?.name || '',
    ownerImage: ownerImage || teammate?.cardArt || '',
    enabled,
    sourceType,
  })
}

/** 武器候选：只收该武器的团队型被动，不混入持有者个人增益。 */
export function buildWeaponCandidateEntries(weapon, { enabled = true } = {}) {
  if (!weapon) return []
  const oldBuffs = collectTeammateBuffs({
    name: '', weapon, artifacts: [], setCounts: {}, talentLevels: {}, talents: {}, supportTexts: [],
  })
  return convertLegacyBuffs(oldBuffs, {
    ownerName: weapon.name || '',
    ownerImage: weapon.simpleArt || weapon.image || '',
    enabled,
    sourceType: 'weapon',
  })
}

/** 圣遗物候选：只收该套装的团队型 4 件套效果。 */
export function buildArtifactCandidateEntries(artifacts, {
  enabled = true, ownerName = '', ownerImage = '',
} = {}) {
  if (!artifacts?.length) return []
  const oldBuffs = collectTeammateBuffs({
    name: '', weapon: null, artifacts, setCounts: artifactSetCounts(artifacts),
    talentLevels: {}, talents: {}, supportTexts: [],
  })
  return convertLegacyBuffs(oldBuffs, {
    ownerName,
    ownerImage,
    enabled,
    sourceType: 'artifact',
  })
}
