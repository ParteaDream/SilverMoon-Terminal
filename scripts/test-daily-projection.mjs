import assert from 'node:assert/strict'
import { projectDailyNote, projectResource } from '../src/utils/dailyProjection.mjs'

// ── 资源推算 ──
assert.deepEqual(projectResource(45, 200, 74360, 0, 480), { current: 45, remaining: 74360 })
assert.deepEqual(projectResource(45, 200, 74360, 480, 480), { current: 46, remaining: 73880 })
assert.deepEqual(projectResource(45, 200, 74360, 74360, 480), { current: 200, remaining: 0 })
assert.deepEqual(projectResource(200, 200, 0, 1000, 480), { current: 200, remaining: 0 })
// 接口没给回满时间时，树脂回退到 8 分钟 1 点
assert.deepEqual(projectResource(0, 200, null, 480, 480), { current: 1, remaining: 95520 })
// 既没有回满时间也没有兜底速度：不猜
assert.deepEqual(projectResource(45, 200, null, 480, null), { current: 45, remaining: null })
// 超过回满时间：封顶
assert.deepEqual(projectResource(45, 200, 100, 200, 480), { current: 200, remaining: 0 })
// elapsed 非法时不推算
assert.deepEqual(projectResource(45, 200, 74360, -5, 480), { current: 45, remaining: 74360 })

// ── 整份便笺 ──
const base = 1_000_000
const daily = {
  current_resin: 45,
  max_resin: 200,
  resin_recovery_time: '74360',
  current_home_coin: 540,
  max_home_coin: 2400,
  home_coin_recovery_time: '219885',
  expeditions: [
    { status: 'Ongoing', remained_time: '100', avatar_side_icon: 'a.png' },
    { status: 'Finished', remained_time: '50', avatar_side_icon: 'b.png' },
  ],
  transformer: {
    obtained: true,
    recovery_time: { Day: 1, Hour: 0, Minute: 0, Second: 0, reached: false },
  },
}
const projected = projectDailyNote(daily, base, base + 480_000)
assert.equal(projected.current_resin, 46)
assert.equal(projected.resin_recovery_time, 73880)
assert.equal(projected.current_home_coin, 544)
assert.equal(projected.expeditions[0].status, 'Finished')
assert.equal(projected.expeditions[0].remained_time, 0)
assert.equal(projected.expeditions[1].status, 'Finished')
assert.equal(projected.transformer.recovery_time.Day, 0)
assert.equal(projected.transformer.recovery_time.Hour, 23)
assert.equal(projected.transformer.recovery_time.Minute, 52)
assert.equal(projected.transformer.recovery_time.reached, false)
// 不修改原快照
assert.equal(daily.current_resin, 45)
assert.equal(daily.expeditions[0].status, 'Ongoing')

// 时间未知 / 未流逝时原样返回
assert.equal(projectDailyNote(daily, null, base), daily)
assert.equal(projectDailyNote(daily, base, base), daily)
assert.equal(projectDailyNote(null, base, base), null)

// 派遣时间未知时保持原状态
const unknownExpedition = projectDailyNote({
  ...daily,
  expeditions: [{ status: 'Ongoing', avatar_side_icon: 'c.png' }],
}, base, base + 1000)
assert.equal(unknownExpedition.expeditions[0].status, 'Ongoing')

// 质变仪已冷却完成
const ready = projectDailyNote({
  ...daily,
  transformer: { obtained: true, recovery_time: { Day: 0, Hour: 0, Minute: 0, Second: 10, reached: false } },
}, base, base + 20_000)
assert.equal(ready.transformer.recovery_time.reached, true)

console.log('✓ daily projection')
