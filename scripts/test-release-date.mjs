#!/usr/bin/env node
/**
 * test-release-date.mjs — 角色「上线日期」校正规则的单测
 *
 * 规则本体在 electron/release-date.cjs（爬虫与数据修复脚本共用），这里只喂构造数据，
 * 覆盖三种校正方向 + 两种「不动」的情况 + 边界（跨年、闰日、脏日历值、纪元时间戳）。
 *
 * Run: node scripts/test-release-date.mjs  （或 npm run test:crawler）
 */
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const {
  addDays,
  collectBannerStartDates,
  normalizeReleaseDate,
  isCorrected,
} = require('../electron/release-date.cjs')

let failed = 0
function check(name, actual, expected) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a === e) {
    console.log(`  ✓ ${name}`)
  } else {
    failed++
    console.error(`  ✗ ${name}\n      期望 ${e}\n      实际 ${a}`)
  }
}

/** 只关心 date / action，raw 原样回传不用逐条比对 */
const norm = (raw, starts) => {
  const r = normalizeReleaseDate(raw, starts)
  return { date: r.date, action: r.action }
}

console.log('release-date：nanoka 早一天的随版本上线角色 → +1')
check('赛诺（3.1 开池日 2022-09-28）', norm('2022-09-27 00:00:00', ['2022-09-28']), { date: '2022-09-28', action: 'plus1' })
check('玛薇卡（5.3 开池日 2025-01-01，跨年）', norm('2024-12-31 00:00:00', ['2025-01-01']), { date: '2025-01-01', action: 'plus1' })
check('阿贝多（1.2 开池日 2020-12-23）', norm('2020-12-22 00:00:00', ['2020-12-23']), { date: '2020-12-23', action: 'plus1' })

console.log('release-date：nanoka 本来就是国服开池日 → 不动')
check('神里绫华（2.0 开池日 2021-07-21）', norm('2021-07-21 00:00:00', ['2021-07-21']), { date: '2021-07-21', action: 'exact' })
check('妮露（3.1 下半 2022-10-14）', norm('2022-10-14 18:00:00', ['2022-10-14']), { date: '2022-10-14', action: 'exact' })
check('菲林斯（6.0 下半 2025-09-30）', norm('2025-09-30 18:00:00', ['2025-09-30']), { date: '2025-09-30', action: 'exact' })

console.log('release-date：nanoka 晚一天 → -1')
check('钟离（1.1 下半 2020-12-01）', norm('2020-12-02 04:00:00', ['2020-12-01']), { date: '2020-12-01', action: 'minus1' })
check('希格雯（4.7 下半 2024-06-25）', norm('2024-06-26 18:00:00', ['2024-06-25']), { date: '2024-06-25', action: 'minus1' })

console.log('release-date：日历对不上 → 原样保留，不猜')
check('2020-09-15 常驻池角色', norm('2020-09-15 04:00:00', ['2020-09-28', '2020-12-01']), { date: '2020-09-15', action: 'unmatched' })
check('日历为空', norm('2022-09-27 00:00:00', []), { date: '2022-09-27', action: 'unmatched' })
check('日期晚于日历但时间戳是 18:00:00（下半池）', norm('2026-11-25 18:00:00', ['2026-10-13']), { date: '2026-11-25', action: 'unmatched' })

console.log('release-date：新版本角色（日历还没补开池日）→ 按 nanoka 的 00:00:00 约定 +1')
check('7.2 随版本上线', norm('2026-11-03 00:00:00', ['2026-09-23', '2026-10-13']), { date: '2026-11-04', action: 'plus1-new-version' })

console.log('release-date：无有效日期')
check('纪元时间戳（未实装角色）', norm('1970-01-01 00:00:00', ['2020-09-28']), { date: '', action: 'empty' })
check('字段缺失', norm('', ['2020-09-28']), { date: '', action: 'empty' })
check('null', norm(null, ['2020-09-28']), { date: '', action: 'empty' })
check('脏值', norm('未知', ['2020-09-28']), { date: '', action: 'empty' })

console.log('release-date：日历收集只认 YYYY-MM-DD')
check(
  '跳过 2022/6/21 18:00:00 之类的历史脏数据',
  [...collectBannerStartDates(['2022-09-28', '2022/6/21 18:00:00', '', null, '2022-10-14 18:00:00'])].sort(),
  ['2022-09-28', '2022-10-14']
)

console.log('release-date：日期加减')
check('跨年', addDays('2024-12-31', 1), '2025-01-01')
check('闰日', addDays('2024-02-28', 1), '2024-02-29')
check('跨月回退', addDays('2026-03-01', -1), '2026-02-28')

console.log('release-date：isCorrected')
check('exact 不算校正', isCorrected({ action: 'exact' }), false)
check('unmatched 不算校正', isCorrected({ action: 'unmatched' }), false)
check('plus1 算校正', isCorrected({ action: 'plus1' }), true)
check('minus1 算校正', isCorrected({ action: 'minus1' }), true)
check('plus1-new-version 算校正', isCorrected({ action: 'plus1-new-version' }), true)

if (failed > 0) {
  console.error(`\n✗ release-date 规则测试失败 ${failed} 项`)
  process.exit(1)
}
console.log('\n✓ release-date 规则测试全部通过')
