const PROP_KEY = {
  2: 'hp', 3: 'hp_', 5: 'atk', 6: 'atk_', 8: 'def', 9: 'def_',
  20: 'critRate_', 22: 'critDMG_', 23: 'enerRech_', 26: 'heal_',
  28: 'eleMas', 30: 'physical_dmg_',
  40: 'pyro_dmg_', 41: 'electro_dmg_', 42: 'hydro_dmg_',
  43: 'dendro_dmg_', 44: 'anemo_dmg_', 45: 'geo_dmg_', 46: 'cryo_dmg_',
}
const ELEM_KEY = { Pyro: 40, Electro: 41, Hydro: 42, Dendro: 43, Anemo: 44, Geo: 45, Cryo: 46 }

export function parsePropValue(value) {
  if (typeof value === 'number') return value
  const text = String(value ?? '').trim()
  if (!text) return 0
  const number = Number.parseFloat(text.replace('%', ''))
  return Number.isFinite(number) ? number : 0
}

function add(map, key, value) {
  map[key] = (map[key] || 0) + value
}

/** 米游社角色详情里的当前圣遗物主/副词条合计。 */
export function apiArtifactTotals(relics = []) {
  const totals = {}
  for (const relic of relics) {
    const main = relic?.main_property
    if (main) {
      const key = PROP_KEY[Number(main.property_type)]
      if (key) add(totals, key, parsePropValue(main.value))
    }
    for (const sub of relic?.sub_property_list || []) {
      const key = PROP_KEY[Number(sub.property_type)]
      if (key) add(totals, key, parsePropValue(sub.value))
    }
  }
  return totals
}

/** 米游社角色详情里的圣遗物副词条合计（不含主词条，用于还原零词条基线）。 */
export function apiSubstatTotals(relics = []) {
  const totals = {}
  for (const relic of relics) {
    for (const sub of relic?.sub_property_list || []) {
      const key = PROP_KEY[Number(sub.property_type)]
      if (key) add(totals, key, parsePropValue(sub.value))
    }
  }
  return totals
}

/** GOOD 方案里 5 件圣遗物的主/副词条合计。 */
export function goodArtifactTotals(artifacts = [], mainValue = () => null) {
  const totals = {}
  for (const artifact of artifacts) {
    const mainKey = artifact?.mainStatKey
    if (mainKey) {
      const value = mainValue(artifact)
      if (value != null) add(totals, mainKey, value)
    }
    for (const sub of artifact?.substats || []) {
      if (!sub?.key) continue
      add(totals, sub.key, Number(sub.value) || 0)
    }
  }
  return totals
}

/** GOOD 方案里 5 件圣遗物的副词条合计（不含主词条，用于还原零词条基线）。 */
export function goodSubstatTotals(artifacts = []) {
  const totals = {}
  for (const artifact of artifacts) {
    for (const sub of artifact?.substats || []) {
      if (!sub?.key) continue
      add(totals, sub.key, Number(sub.value) || 0)
    }
  }
  return totals
}

function propMap(charDetail) {
  const map = new Map()
  for (const prop of charDetail?.selected_properties || []) {
    map.set(Number(prop.property_type), prop)
  }
  return map
}

function fmtInt(value) {
  return Math.round(Number(value) || 0).toLocaleString('zh-CN')
}

function fmtPct(value) {
  return `${(Math.round((Number(value) || 0) * 10) / 10).toFixed(1)}%`
}

/**
 * 用当前面板 + 当前圣遗物贡献 → 新圣遗物贡献，估算换装后的面板。
 * 只做线性差值，套装效果变化不计入（会单独提示）。
 */
export function estimateCharacterPanel(charDetail, newArtifacts, element, mainValue) {
  if (!charDetail || !Array.isArray(charDetail.selected_properties) || !charDetail.selected_properties.length) {
    return { ok: false, rows: [], note: '该账号没有米游社角色面板数据，无法估算换装后面板。' }
  }
  const current = apiArtifactTotals(charDetail.relics || [])
  const next = goodArtifactTotals(newArtifacts || [], mainValue)
  const props = propMap(charDetail)
  const finalOf = (type) => parsePropValue(props.get(type)?.final)
  const baseOf = (type) => parsePropValue(props.get(type)?.base)
  const delta = (key) => (next[key] || 0) - (current[key] || 0)

  const rows = []
  for (const [type, label] of [[2000, '生命值'], [2001, '攻击力'], [2002, '防御力']]) {
    const key = type === 2000 ? 'hp' : type === 2001 ? 'atk' : 'def'
    const pctKey = `${key}_`
    const value = finalOf(type) + baseOf(type) * delta(pctKey) / 100 + delta(key)
    rows.push({ key, label, current: fmtInt(finalOf(type)), next: fmtInt(value), delta: value - finalOf(type), percent: false })
  }
  for (const [type, key, label] of [
    [20, 'critRate_', '暴击率'], [22, 'critDMG_', '暴击伤害'],
    [23, 'enerRech_', '元素充能效率'], [28, 'eleMas', '元素精通'],
    [26, 'heal_', '治疗加成'],
  ]) {
    const value = finalOf(type) + delta(key)
    rows.push({ key, label, current: key === 'eleMas' ? fmtInt(finalOf(type)) : fmtPct(finalOf(type)), next: key === 'eleMas' ? fmtInt(value) : fmtPct(value), delta: value - finalOf(type), percent: key !== 'eleMas' })
  }
  {
    const value = finalOf(30) + delta('physical_dmg_')
    rows.push({ key: 'physical_dmg_', label: '物理伤害加成', current: fmtPct(finalOf(30)), next: fmtPct(value), delta: value - finalOf(30), percent: true })
  }
  const elemType = ELEM_KEY[element]
  if (elemType) {
    const elemKey = PROP_KEY[elemType]
    const names = { Pyro: '火', Electro: '雷', Hydro: '水', Dendro: '草', Anemo: '风', Geo: '岩', Cryo: '冰' }
    const value = finalOf(elemType) + delta(elemKey)
    rows.push({ key: elemKey, label: `${names[element] || element}元素伤害加成`, current: fmtPct(finalOf(elemType)), next: fmtPct(value), delta: value - finalOf(elemType), percent: true })
  }
  return { ok: true, rows, note: '换装估算：以当前面板为基准，扣/加圣遗物主副词条差值；套装效果变化未计入。' }
}
