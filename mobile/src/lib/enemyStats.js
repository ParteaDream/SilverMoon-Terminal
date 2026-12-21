import { calcEnemyStats } from '@shared/utils/monsterScaling.mjs'

export const ENEMY_LEVEL = 103

/** Enemy archive stores coefficients + curve ids; the UI shows real values first. */
export function enemyStats(row, level = ENEMY_LEVEL) {
  return calcEnemyStats({
    hp: row?.hp,
    atk: row?.atk,
    hpCurve: row?.hp_curve,
    localLegend: row?.category === '地方传奇',
    level,
  })
}

/**
 * `guide` is often JSON ({ sections: [{ title, lines }] }), not prose. Turn it
 * into renderable sections and keep plain strings usable.
 */
export function guideSections(value) {
  if (!value) return []
  let parsed = value
  if (typeof value === 'string') {
    try { parsed = JSON.parse(value) } catch (_) { return [{ title: '攻略提示', lines: [value] }] }
  }
  if (Array.isArray(parsed?.sections)) {
    return parsed.sections.map((section, index) => ({
      title: section.title || section.name || `机制 ${index + 1}`,
      lines: Array.isArray(section.lines) ? section.lines : [section.content || section.text || ''].filter(Boolean),
    }))
  }
  if (Array.isArray(parsed)) {
    return [{ title: '攻略提示', lines: parsed.map(item => typeof item === 'string' ? item : item?.text || '') }]
  }
  if (typeof parsed?.content === 'string' || typeof parsed?.text === 'string') {
    return [{ title: parsed.title || '攻略提示', lines: [parsed.content || parsed.text] }]
  }
  return []
}
