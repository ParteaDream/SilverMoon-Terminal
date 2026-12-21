/**
 * 软件更新 Changelog 简明摘要（src/utils/changelogDigest.mjs）纯逻辑单测
 * Run: npm run test:changelog
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseSoftwareChangelog } from '../src/utils/softwareChangelog.mjs'
import {
  DIGEST_BLOCK_DEFS,
  buildAllDigests,
  buildChangelogDigest,
} from '../src/utils/changelogDigest.mjs'

const CHANGELOG_PATH = fileURLToPath(new URL('../CHANGELOG.md', import.meta.url))
const REAL_DOC = parseSoftwareChangelog(readFileSync(CHANGELOG_PATH, 'utf8'))

let passed = 0
function test(name, fn) {
  try {
    fn()
    passed += 1
    console.log(`  ✓ ${name}`)
  } catch (err) {
    console.error(`  ✗ ${name}`)
    console.error(err)
    process.exitCode = 1
  }
}

function digestOf(sections, options) {
  return buildChangelogDigest({ label: '9.9.9', normalized: '9.9.9', sections }, options)
}

function blockOf(digest, key) {
  return digest.blocks.find(block => block.key === key)
}

function textsOf(block) {
  return block.lines.map(line => line.text)
}

console.log('changelogDigest')

test('固定输出「新增与改进 / 问题修复」两块', () => {
  const digest = digestOf([
    { title: '新增', items: ['旅记：侧栏新增「旅记」，支持按章节阅读。'] },
    { title: '修复', items: ['角色语音：长语音播放进度条会一格一格跳。'] },
  ])
  assert.equal(digest.blocks.length, 2)
  assert.equal(DIGEST_BLOCK_DEFS.length, 2)
  assert.deepEqual(digest.blocks.map(block => block.title), ['新增与改进', '问题修复'])
  for (const block of digest.blocks) {
    assert.ok(block.hint.length > 0, `${block.title} 缺少说明`)
    assert.equal(block.lines.length, 1)
  }
})

test('模块名从「模块：内容」拆出，含箭头的路径取最后一段', () => {
  const digest = digestOf([
    { title: '修复', items: ['设置 → 版本信息 → 软件更新 Changelog：左侧版本栏内容高于弹层时无法滚动、1.1.0 / 1.0.0 等早期版本被裁掉。'] },
  ])
  const [line] = blockOf(digest, 'fixed').lines
  assert.equal(line.module, '软件更新 Changelog')
  assert.match(line.text, /无法滚动/)
})

test('跨句累积，不会为了凑长度丢掉第一句', () => {
  const digest = digestOf([
    {
      title: '新增',
      items: ['AI 助手：新增本地数据库导览。按角色与养成 / 武器等 16 个领域整理表用途、关键列、关联、示例 SQL 与常见坑，并注入每次对话的系统提示词；顶栏新增「库导览」可查看完整地图。'],
    },
  ])
  const [line] = blockOf(digest, 'added').lines
  assert.equal(line.module, 'AI 助手')
  assert.match(line.text, /本地数据库导览/)
  assert.match(line.text, /库导览/)
  assert.ok(!line.text.startsWith('并'), `不应用连词开头：${line.text}`)
})

test('修复类只保留有症状的子句，并带上能看懂的前一句', () => {
  const digest = digestOf([
    { title: '修复', items: ['北国银行：抽数折线图的悬停信息原先浮在图上，会挡住合计 / 折算折线。'] },
  ])
  const [line] = blockOf(digest, 'fixed').lines
  assert.match(line.text, /原先浮在图上/)
  assert.match(line.text, /挡住/)
})

test('修复类丢掉「写入 user.json 并在详情恢复」这类实现细节', () => {
  const digest = digestOf([
    { title: '修复', items: ['修复切换衣装后头像方案不保存 / 重启回退的问题：衣装选择统一写入 user.json，并在角色详情按当前衣装恢复。'] },
  ])
  const [line] = blockOf(digest, 'fixed').lines
  assert.match(line.text, /头像方案不保存/)
  assert.ok(!/user\.json|按当前衣装恢复/.test(line.text), `残留实现细节：${line.text}`)
  assert.ok(!line.text.startsWith('修复'), `不应以「修复」开头：${line.text}`)
})

test('比值冒号不被改写成逗号', () => {
  const digest = digestOf([
    { title: '新增', items: ['北国银行：按日期多期记录原石、纠缠之缘、创世结晶、星辉，自动计算相邻期差额并换算纠缠之缘（160:1，星辉 5:1）。'] },
  ])
  const [line] = blockOf(digest, 'added').lines
  assert.match(line.text, /160:1/)
  assert.match(line.text, /5:1/)
})

test('技术细节整条丢弃，不产出只有模块名的空行', () => {
  const digest = digestOf([
    { title: '变更', items: ['图包下载器重写为三层策略：完整包走归档单文件分块下载，增量更新走 manifest 逐文件下载，已存在且大小一致的文件直接复用本地缓存。'] },
  ])
  assert.equal(digest.empty, true)
  assert.equal(blockOf(digest, 'added').lines.length, 0)
  assert.equal(digest.omittedTechnical, 1)
})

test('没有谓语的口袋清单不单独成行', () => {
  const digest = digestOf([{ title: '新增', items: ['站点板块：详情栏、分类彩色标签'] }])
  assert.equal(digest.empty, true)
})

test('同模块多条合并一行并记录条数', () => {
  const digest = digestOf([
    {
      title: '新增',
      items: [
        '旅记：侧栏新增「旅记」，支持按类型筛选。',
        '旅记：阅读页支持章节切换与进度记忆。',
        '旅记：支持搜索任务名与地区。',
      ],
    },
  ])
  const [line] = blockOf(digest, 'added').lines
  assert.equal(line.module, '旅记')
  assert.equal(line.count, 3)
})

test('性能小节只汇总成一行，且不带数字指标', () => {
  const digest = digestOf([
    { title: '新增', items: ['新增一个页面。'] },
    {
      title: '性能',
      items: [
        '滚动时 p95 从 25.2ms 降到 16.7ms。',
        '滑动与拖动 p95 从 30ms 降到 18ms。',
        '加载首页 p95 从 40ms 降到 22ms。',
        '启动耗时从 70.8s 降到 10s。',
        '打开详情页 p95 降到 17.09ms。',
        '包体从 48MB 降到 3 MB。',
        '内存峰值从 15GB 降到 4GB。',
        '动画帧率稳定在 60 帧。',
        '切页缩放更跟手。',
        '翻页合成器开销降低。',
        '删除 122 次/秒的重复重绘。',
      ],
    },
  ])
  const block = blockOf(digest, 'added')
  assert.ok(block.perf, '缺少性能汇总行')
  assert.equal(block.perf.count, 11)
  assert.match(block.perf.text, /滚动与拖动更顺/)
  assert.match(block.perf.text, /加载与启动更快/)
  assert.ok(!/\d/.test(block.perf.text), `性能行不应带数字：${block.perf.text}`)
  assert.ok(!textsOf(block).some(text => /p95|ms|MB|GB/.test(text)), '性能明细不应进入正文')
})

test('只有数据 / 文档 / 构建记录时给出空摘要', () => {
  const digest = digestOf([
    { title: '数据', items: ['同步角色数据到 7.2。'] },
    { title: '文档', items: ['补充 AGENTS.md 的测试说明。'] },
    { title: '构建', items: ['升级 electron 到 33。'] },
  ])
  assert.equal(digest.empty, true)
  assert.equal(digest.omittedInternal, 3)
  assert.equal(digest.shownCount, 0)
  assert.ok(digest.blocks.every(block => block.total === 0))
})

test('maxLines 控制行数，其余条目进入「另有」', () => {
  const items = Array.from({ length: 12 }, (_, index) => `模块${index}：新增第 ${index + 1} 个功能，支持一键打开。`)
  const digest = digestOf([{ title: '新增', items }], { maxLines: 4 })
  const block = blockOf(digest, 'added')
  assert.ok(block.lines.length <= 4, `行数超出上限：${block.lines.length}`)
  assert.ok(block.restCount >= 8, `「另有」条数不足：${block.restCount}`)
  assert.ok(block.restModules.length <= 6)
})

test('同样输入得到同样输出', () => {
  const version = {
    label: '9.9.9',
    sections: [{ title: '修复', items: ['旅记：步骤标题残留站点标记（如「七天神像1解锁$HIDDEN」）。'] }],
  }
  assert.deepEqual(buildChangelogDigest(version), buildChangelogDigest(version))
})

test('真实 CHANGELOG：每个版本都有两块摘要，且行短、无 Markdown 残渣', () => {
  assert.ok(REAL_DOC.versions.length >= 20, `版本数异常：${REAL_DOC.versions.length}`)
  const digests = buildAllDigests(REAL_DOC)
  assert.equal(digests.length, REAL_DOC.versions.length)
  for (const digest of digests) {
    assert.deepEqual(digest.blocks.map(block => block.key), ['added', 'fixed'])
    for (const block of digest.blocks) {
      assert.ok(block.lines.length <= 9, `${digest.label} ${block.title} 行数超限`)
      for (const line of block.lines) {
        const length = Array.from(line.text).length
        assert.ok(length > 0, `${digest.label} 出现空行`)
        assert.ok(length <= 61, `${digest.label} 行过长（${length}）：${line.text}`)
        assert.ok(!/\*\*|`|\]\(|https?:\/\//.test(line.text), `${digest.label} 残留 Markdown：${line.text}`)
        assert.ok(!/^[并而且]|^以及|^同时|^另外/.test(line.text), `${digest.label} 以连词开头：${line.text}`)
      }
    }
  }
})

test('真实 CHANGELOG：3.0.0 正式版明显收敛，技术记录被省略', () => {
  const byLabel = new Map(buildAllDigests(REAL_DOC).map(digest => [digest.label, digest]))
  const unreleased = byLabel.get('Unreleased')
  assert.ok(unreleased?.empty, '发版后 Unreleased 应为空')

  const digest = byLabel.get('3.0.0')
  assert.ok(digest, '缺少 3.0.0')
  assert.equal(digest.empty, false)
  assert.ok(digest.shownCount < digest.rawCount, '3.0.0 没有收敛')
  assert.ok(digest.omittedInternal > 0, '3.0.0 没有省略内部记录')
  assert.ok(digest.omittedTechnical > 0, '3.0.0 没有省略技术细节')
  assert.ok(digest.blocks[0].perf, '3.0.0 缺少性能汇总行')
  assert.equal(digest.blocks[0].perf.count, 15)
  assert.ok(!/\d/.test(digest.blocks[0].perf.text))
})

test('真实 CHANGELOG：1.0.4 只有打包热修，落成空摘要', () => {
  const digest = buildAllDigests(REAL_DOC).find(item => item.label === '1.0.4')
  assert.ok(digest, '缺少 1.0.4')
  assert.equal(digest.empty, true)
  assert.ok(digest.blocks.every(block => block.total === 0 && block.lines.length === 0))
})

console.log(`\n${passed} 项通过`)
