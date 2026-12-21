/**
 * 实战分析 v2 · 增减益包与测试组合的纯逻辑。
 *
 * 包系列（series）由多行变体组成：
 *   - 角色包：变体配置看 constellation（0-6）
 *   - 武器包：变体配置看 refinement（1-5）
 *   - 圣遗物包：变体配置看自定义 condition
 *   - 其他：变体配置看自定义 label
 * 标准包是动态的：账号有精确命座/精炼时用对应变体，否则用 base_variant / 最低配置。
 */

export function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value))
}

export function variantLabel(row) {
  if (!row) return '标准'
  const config = row.config || {}
  let base = '标准'
  if (row.ownerType === 'character') {
    const c = Number(config.constellation)
    base = Number.isFinite(c) ? `C${Math.max(0, Math.min(6, c))}` : 'C0'
  } else if (row.ownerType === 'weapon') {
    const r = Number(config.refinement)
    base = Number.isFinite(r) ? `R${Math.max(1, Math.min(5, r))}` : 'R1'
  } else if (row.ownerType === 'artifact') {
    base = String(config.condition || config.label || '标准')
  } else {
    base = String(config.label || config.condition || '标准')
  }
  // 同一命座/精炼下允许作者用 tag 区分多个方案；tag 为空时保持原标签。
  const tag = String(config.tag || '').trim()
  return tag && tag !== base ? `${base} · ${tag}` : base
}

export function variantSortValue(row) {
  const config = row?.config || {}
  if (row?.ownerType === 'character') return Number(config.constellation) || 0
  if (row?.ownerType === 'weapon') return Number(config.refinement) || 1
  return Number(config.order) || 0
}

export function groupPackagesBySeries(packages = []) {
  const map = new Map()
  for (const row of packages || []) {
    if (!row?.id) continue
    const seriesId = String(row.seriesId || row.id)
    if (!map.has(seriesId)) {
      map.set(seriesId, {
        seriesId,
        name: row.name || '未命名增减益包',
        ownerType: row.ownerType || 'other',
        ownerKey: row.ownerKey || '',
        ownerName: row.ownerName || '',
        ownerImage: row.ownerImage || '',
        variants: [],
        storages: new Set(),
      })
    }
    const series = map.get(seriesId)
    series.variants.push(row)
    series.storages.add(row.storage || 'user')
    // 系列展示信息优先取标准变体
    if (row.baseVariant) {
      series.name = row.name || series.name
      series.ownerType = row.ownerType || series.ownerType
      series.ownerKey = row.ownerKey || series.ownerKey
      series.ownerName = row.ownerName || series.ownerName
      series.ownerImage = row.ownerImage || series.ownerImage
    }
  }
  return [...map.values()].map((series) => {
    const variants = [...series.variants].sort((a, b) => (
      Number(b.baseVariant) - Number(a.baseVariant)
      || variantSortValue(a) - variantSortValue(b)
      || String(variantLabel(a)).localeCompare(String(variantLabel(b)), 'zh-CN')
      || String(a.id).localeCompare(String(b.id))
    ))
    const base = variants.find((row) => row.baseVariant) || variants[0]
    return {
      ...series,
      variants,
      base,
      storages: [...series.storages],
      hasMixedStorage: series.storages.size > 1,
    }
  }).sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh-CN'))
}

/** 当前账号在该包 owner 上的命座/精炼；未知返回 null。 */
export function accountConfigForOwner(ownerType, ownerKey, ownerName, context = {}) {
  const { good, char, charDetail } = context
  // 新建草稿里的 ownerKey 可能是数字 id（owner.key 会回退到 char.id / source.id），
  // 统一转成字符串再比较，避免在非字符串上调用 includes 抛 TypeError。
  const keyText = ownerKey == null ? '' : String(ownerKey)
  const matchesKey = (item) => Boolean(keyText) && (
    String(item.id) === keyText
    || (item.key != null && item.key !== '' && (item.key === ownerKey || keyText.includes(String(item.key))))
  )
  if (ownerType === 'character') {
    const isCurrent = (char?.id != null && keyText.includes(String(char.id)))
      || (ownerName && (ownerName === char?.name_zh || ownerName === char?.name))
    if (isCurrent) {
      return Number(charDetail?.base?.actived_constellation_num ?? char?.actived_constellation_num) || 0
    }
    const goodChar = (good?.characters || []).find((item) => matchesKey(item) || (ownerName && item.name === ownerName))
    return goodChar ? Number(goodChar.constellation) || 0 : null
  }
  if (ownerType === 'weapon') {
    const weapon = (good?.weapons || []).find((item) => matchesKey(item) || (ownerName && item.name === ownerName))
    return weapon ? Math.max(1, Math.min(5, Number(weapon.refinement) || 1)) : null
  }
  return null
}

export function variantMatchesAccount(row, accountConfig) {
  if (!row || accountConfig == null) return false
  if (row.ownerType === 'character') return Number(row.config?.constellation) === Number(accountConfig)
  if (row.ownerType === 'weapon') return Number(row.config?.refinement) === Number(accountConfig)
  return false
}

/**
 * 动态标准包：
 *   角色/武器：精确账号配置 > 最低配置（C0 / R1）
 *   圣遗物/其他：账号无可靠配置，使用 base_variant（标准包），否则最低 order
 */
export function standardVariantFor(series, accountConfig = null) {
  if (!series?.variants?.length) return null
  if (accountConfig != null) {
    const matched = series.variants.filter((row) => variantMatchesAccount(row, accountConfig))
    if (matched.length) return matched.find((row) => row.baseVariant) || matched[0]
  }
  if (series.ownerType === 'character' || series.ownerType === 'weapon') {
    return [...series.variants].sort((a, b) => variantSortValue(a) - variantSortValue(b))[0] || null
  }
  const base = series.variants.find((row) => row.baseVariant)
  if (base) return base
  return [...series.variants].sort((a, b) => variantSortValue(a) - variantSortValue(b))[0] || null
}

export function packagePanel(panel = {}) {
  // 面板来自浮点计算，保留 4 位足够；避免输入框里出现 1414.8439999999995。
  const round = (value) => Math.round((Number(value) || 0) * 10000) / 10000
  return {
    atk: round(panel.atk),
    hp: round(panel.hp),
    def: round(panel.def),
    em: round(panel.em),
    critRate: round(panel.critRate),
    critDMG: round(panel.critDMG),
    er: round(panel.er),
  }
}

export function packageEntrySignature(entry) {
  return JSON.stringify({
    label: entry?.label || '',
    stats: entry?.stats || {},
    feather: entry?.feather || null,
    scope: entry?.scope || {},
    kind: entry?.kind || 'buff',
  })
}

export function createPackageInstance(row, { instanceId } = {}) {
  if (!row) return null
  const data = clone(row.data) || {}
  const panel = packagePanel(data.panel)
  const buffs = (Array.isArray(data.buffs) ? data.buffs : []).map((buff) => ({
    ...clone(buff),
    id: buff.id || `pkg-buff-${Math.random().toString(36).slice(2, 9)}`,
    enabled: buff.enabled !== false,
  }))
  return {
    instanceId: instanceId || `pkg-inst-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    seriesId: String(row.seriesId || row.id),
    variantId: row.id,
    seriesName: row.name || '未命名增减益包',
    variantLabel: variantLabel(row),
    ownerType: row.ownerType || 'other',
    ownerKey: row.ownerKey || '',
    ownerName: row.ownerName || '',
    ownerImage: row.ownerImage || '',
    config: clone(row.config) || {},
    storage: row.storage || 'user',
    panel,
    buffs,
    enabled: true,
  }
}

/** 切换变体：保留同 id 条目的勾选状态；面板回到新变体默认值。 */
export function switchInstanceVariant(instance, row) {
  if (!instance || !row) return instance
  const data = clone(row.data) || {}
  const enabledMap = new Map((instance.buffs || []).map((buff) => [buff.id, buff.enabled !== false]))
  const buffs = (Array.isArray(data.buffs) ? data.buffs : []).map((buff) => ({
    ...clone(buff),
    id: buff.id || `pkg-buff-${Math.random().toString(36).slice(2, 9)}`,
    enabled: enabledMap.has(buff.id) ? enabledMap.get(buff.id) : buff.enabled !== false,
  }))
  return {
    ...instance,
    variantId: row.id,
    variantLabel: variantLabel(row),
    config: clone(row.config) || {},
    storage: row.storage || instance.storage,
    panel: packagePanel(data.panel),
    buffs,
  }
}

/**
 * 把工作台的独立条目 + 已导入包展开成引擎条目。
 * 包内 feather 若以来源面板为基准，则使用该实例当前的可编辑面板。
 */
export function flattenPackageBuffs(buffs = [], packages = []) {
  const out = []
  for (const entry of buffs || []) {
    if (!entry || entry.enabled === false) continue
    out.push(entry)
  }
  for (const instance of packages || []) {
    if (!instance || instance.enabled === false) continue
    const ownerSource = {
      type: instance.ownerType === 'artifact' ? 'artifact' : instance.ownerType,
      name: instance.ownerName || instance.seriesName,
      image: instance.ownerImage || '',
      tag: instance.variantLabel || '',
    }
    for (const buff of instance.buffs || []) {
      if (!buff || buff.enabled === false) continue
      const feather = buff.feather
      const sourceBasis = feather && ['source', 'owner', 'package'].includes(feather.basis)
      out.push({
        ...buff,
        id: `${instance.instanceId}::${buff.id || Math.random().toString(36).slice(2, 8)}`,
        packageInstanceId: instance.instanceId,
        source: buff.source || ownerSource,
        ...(sourceBasis ? { feather: { ...feather, sourcePanel: instance.panel || feather.sourcePanel } } : {}),
      })
    }
  }
  return out
}

/** 差分包与基准的条目差异摘要（用于仓库展示）。 */
export function diffPackageBuffs(baseBuffs = [], variantBuffs = []) {
  const base = new Map()
  const variant = new Map()
  for (const entry of baseBuffs || []) base.set(packageEntrySignature(entry), entry)
  for (const entry of variantBuffs || []) variant.set(packageEntrySignature(entry), entry)
  let added = 0
  let removed = 0
  let same = 0
  for (const key of variant.keys()) {
    if (base.has(key)) same++
    else added++
  }
  for (const key of base.keys()) {
    if (!variant.has(key)) removed++
  }
  return { added, removed, same, total: variant.size }
}

export function summarizePackageSeries(series, accountConfig = null) {
  const standard = standardVariantFor(series, accountConfig)
  const variants = series?.variants || []
  return {
    ...series,
    standard,
    standardLabel: variantLabel(standard),
    variantCount: variants.length,
    buffCount: Array.isArray(standard?.data?.buffs) ? standard.data.buffs.length : 0,
    hasAccountMatch: accountConfig != null && variants.some((row) => variantMatchesAccount(row, accountConfig)),
  }
}

export function comboConfigForEngine(data = {}) {
  const buffs = flattenPackageBuffs(data.buffs || [], data.packages || [])
  return {
    ...data,
    buffs,
  }
}

export function comboSummary(data = {}) {
  const packages = Array.isArray(data.packages) ? data.packages : []
  const buffs = Array.isArray(data.buffs) ? data.buffs : []
  const packageBuffCount = packages.reduce((sum, item) => sum + (Array.isArray(item?.buffs) ? item.buffs.length : 0), 0)
  return {
    damageType: data.damageType || 'pyro',
    reaction: data.reaction || 'none',
    resonance: Array.isArray(data.resonance) ? data.resonance : [],
    packageCount: packages.length,
    buffCount: buffs.length + packageBuffCount,
  }
}

// ── 测试组合的角色绑定 ─────────────────────────────────────────
// 组合的快照包含技能表定位、天赋等级、命座等只对被分析角色成立的字段，
// 因此保存时绑定 character_id，工作台只展示当前角色的组合。
// 旧版数据可能没有 characterId：保留可见并标记「未绑定」，避免历史数据消失。

export function comboBelongsToCharacter(combo, characterId) {
  const boundId = combo?.characterId
  if (boundId == null || boundId === '') return true
  if (characterId == null || characterId === '') return false
  return String(boundId) === String(characterId)
}

export function combosForCharacter(combos = [], characterId) {
  return (Array.isArray(combos) ? combos : []).filter((combo) => comboBelongsToCharacter(combo, characterId))
}

// ── 包的「来源」推断 ─────────────────────────────────────────────
// 包不隶属当前分析角色；包的关联对象应由包内条目的来源决定。
// 例如班尼特的 Q 增益包关联班尼特，讨龙包关联讨龙，宗室包关联宗室。

const PACKAGE_OWNER_TYPES = new Set(['character', 'weapon', 'artifact', 'other'])

export function samePackageOwner(a, b) {
  if (!a || !b || a.type !== b.type) return false
  if (a.id != null && b.id != null) return String(a.id) === String(b.id)
  const aKey = a.key != null ? String(a.key) : ''
  const bKey = b.key != null ? String(b.key) : ''
  if (aKey && bKey && aKey === bKey) return true
  return String(a.name || '') === String(b.name || '')
}

export function currentPackageOwner(context = {}) {
  const { char, good } = context
  const goodChar = (good?.characters || []).find((item) => Number(item.id) === Number(char?.id))
  return {
    type: 'character',
    id: char?.id,
    key: goodChar?.key || char?.key || char?.id,
    name: char?.name_zh || char?.name || '当前角色',
    image: char?.card_art || goodChar?.cardArt || '',
  }
}

function findGoodCharacter(source, context) {
  const good = context.good || {}
  return (good.characters || []).find((item) => (
    (source.id != null && Number(item.id) === Number(source.id))
    || (source.key && item.key && String(item.key) === String(source.key))
    || (source.name && (item.name === source.name || item.name_zh === source.name))
  )) || null
}

function findGoodWeapon(source, context) {
  const good = context.good || {}
  return (good.weapons || []).find((item) => (
    (source.id != null && Number(item.id) === Number(source.id))
    || (source.key && item.key && String(item.key) === String(source.key))
    || (source.name && item.name === source.name)
  )) || null
}

function findGoodArtifact(source, context) {
  const good = context.good || {}
  const artifacts = good.artifacts || []
  return artifacts.find((item) => (
    (source.id != null && Number(item.setId) === Number(source.id))
    || (source.key && item.setKey === source.key)
    || (source.name && (item.setName === source.name || source.name.includes(item.setName)))
  )) || artifacts.find((item) => (
    (source.id != null && Number(item.id) === Number(source.id))
  )) || null
}

/** 把一条增减益条目的 source 解析成可用的包关联对象。 */
export function packageOwnerFromSource(source, context = {}) {
  if (!source || !PACKAGE_OWNER_TYPES.has(source.type) || !source.name) return null
  if (source.type === 'character') {
    const item = findGoodCharacter(source, context)
    return {
      type: 'character',
      id: item?.id ?? source.id,
      key: item?.key ?? source.key ?? source.id ?? source.name,
      name: source.name || item?.name_zh || item?.name || '角色',
      image: source.image || item?.cardArt || '',
    }
  }
  if (source.type === 'weapon') {
    const item = findGoodWeapon(source, context)
    return {
      type: 'weapon',
      id: item?.id ?? source.id,
      key: item?.key ?? source.key ?? source.id ?? source.name,
      name: source.name || item?.name || '武器',
      image: source.image || item?.simpleArt || item?.image || '',
    }
  }
  if (source.type === 'artifact') {
    const item = findGoodArtifact(source, context)
    return {
      type: 'artifact',
      id: item?.setId ?? undefined,
      key: item?.setKey ?? source.key ?? source.name,
      name: item?.setName || source.name || '圣遗物',
      image: item?.setImage || source.image || '',
    }
  }
  return {
    type: 'other',
    id: source.id,
    key: source.key || source.name,
    name: source.name,
    image: source.image || '',
  }
}

/** 包内条目里出现的来源，按出现次数从高到低；用于自动关联和快速切换。 */
export function packageSourceOptions(entries = [], context = {}, { enabledOnly = false } = {}) {
  const groups = new Map()
  for (const [index, entry] of (entries || []).entries()) {
    if (enabledOnly && entry?.enabled === false) continue
    const source = entry?.source
    if (!source || !PACKAGE_OWNER_TYPES.has(source.type) || !source.name) continue
    const owner = packageOwnerFromSource(source, context)
    if (!owner) continue
    const key = `${owner.type}|${owner.id ?? owner.key ?? owner.name}`
    const existing = groups.get(key)
    if (existing) existing.count++
    else groups.set(key, { key, count: 1, order: index, owner })
  }
  return [...groups.values()]
    .sort((a, b) => b.count - a.count || a.order - b.order)
    .map((group) => group.owner)
}

/** 新建包时的默认关联对象：包内出现次数最多的来源；没有可用来源则回退当前角色。 */
export function inferPackageOwner(entries = [], context = {}, options = {}) {
  return packageSourceOptions(entries, context, options)[0] || currentPackageOwner(context)
}
