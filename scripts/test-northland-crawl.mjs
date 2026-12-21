#!/usr/bin/env node
/**
 * 北陆图书馆 / 角色语音的解析与阅读器单测（纯 Node，不起 Electron）
 *
 * 覆盖：
 *   1. wiki 标题 → 层级词条（父路径、锚点、排序）
 *   2. wikitext 清洗：ref / 文件链接 / 模板 / 伪标题 / 列表 / 粗体
 *   3. 随包种子数据的结构完整性（路径可解析、没有残留 wiki 标记）
 *   4. 角色语音：页签分类、只保留中文文字、去重
 *   5. 阅读器：Markdown 块解析、行内 token、搜索高亮
 *
 * Run: node scripts/test-northland-crawl.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { strict as assert } from 'node:assert'

const require = createRequire(import.meta.url)
const N = require('../electron/northland-crawl.cjs')
const V = require('../electron/character-voice-crawl.cjs')
const R = await import('../src/utils/northlandReader.mjs')
const GS = await import('../src/utils/globalSearch.mjs')

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let passed = 0
const failures = []
function test(name, fn) {
  try { fn(); passed++ } catch (e) { failures.push({ name, error: e.message }) }
}

// ── 1. 页面结构 ─────────────────────────────────────────────────
const WIKI_FIXTURE = `
<blockquote><div class="wiki-bot">北陆图书馆是提瓦特大陆最大，馆藏最为丰富的图书馆。</div></blockquote>
<big>'''法则'''</big>
-----
提瓦特存在着自己的「法则」<ref name="x">[[某本书]]</ref>。
<big>'''时间'''</big>
-----
深渊的三个月，「世间」才不过流逝了三天。
==降临者==
*来自世界之外<ref>[[书|别名]]</ref>。
**非降临者只能算「偷渡客」。
===穿越星海===
[[丝柯克]]、旅行者双子都是外来者<ref name="a">[[x]]</ref>。
==蒙特==
===四风守护===
{{颜色|火1|火}}元素与{{注音|「悬木人」|维茨特兰}}。
*<big>'''周期'''</big>
正如元素有七个。
`
const sections = [
  { index: '1', fromtitle: '北陆图书馆', anchor: '降临者' },
  { index: '2', fromtitle: '北陆图书馆', anchor: '穿越星海' },
  { index: '3', fromtitle: '北陆图书馆', anchor: '蒙特' },
  { index: '4', fromtitle: '北陆图书馆', anchor: '四风守护' },
]
// 夹具里第一个标题前有导语（法则/时间），sections 只对齐 4 个正式标题；锚点用于断言 URL
const parsedFixture = N.parseNorthlandPage(WIKI_FIXTURE, sections, { revid: 123, pageTitle: '北陆图书馆' })

test('标题层级：父路径 / 子节点', () => {
  const byTitle = new Map(parsedFixture.entries.map(e => [e.title, e]))
  assert.equal(parsedFixture.entries.length, 4)
  assert.equal(byTitle.get('降临者').parent_key, '')
  assert.equal(byTitle.get('穿越星海').parent_key, '降临者')
  assert.equal(byTitle.get('四风守护').parent_key, '蒙特')
  assert.equal(byTitle.get('四风守护').level, 3)
  assert.deepEqual(byTitle.get('穿越星海').path, '降临者 / 穿越星海')
})

test('锚点 / 来源地址', () => {
  const first = parsedFixture.entries[0]
  assert.match(first.source_url, /#%E9%99%8D%E4%B8%B4%E8%80%85$/)
  assert.equal(parsedFixture.meta.revid, '123')
  assert.match(parsedFixture.intro, /北陆图书馆是提瓦特大陆最大/)
})

test('清洗：ref / 文件 / 内链 / 模板 / 伪标题 / 列表 / 粗体', () => {
  const all = [parsedFixture.intro, ...parsedFixture.entries.map(e => e.content)].join('\n')
  assert.ok(!all.includes('<ref'), '残留 ref')
  assert.ok(!all.includes('[['), '残留内链')
  assert.ok(!all.includes('{{'), '残留模板')
  assert.ok(all.includes('提瓦特存在着自己的「法则」。'), '脚注前的正文被吞')
  assert.ok(all.includes('### 法则'), '伪标题没有转成 ###')
  assert.ok(all.includes('### 时间'), '第二个伪标题没有转成 ###')
  assert.ok(all.includes('- **周期**'), '列表里的伪标题格式不对')
  assert.ok(all.includes('- 来自世界之外'), '无序列表没有转成 -')
  assert.ok(all.includes('  - 非降临者'), '嵌套列表缩进不对')
  assert.ok(all.includes('火元素与「悬木人」（维茨特兰）'), '颜色/注音模板清洗不对')
})

// ── 1.5 #section-h 转写 / 表格 ─────────────────────────────────
test('转写：resolver 注入正文，移除孤立列表标记', () => {
  const content = N.cleanWikiSection('#{{#section-h:古名|介绍}}', {
    sectionResolver: (page, section) => (page === '古名' && section === '介绍' ? '- 纳塔的英雄事迹\n- 第二段' : null),
  })
  assert.equal(content, '- 纳塔的英雄事迹\n- 第二段')
  assert.ok(!content.includes('详见词条'))
})

test('转写：收集引用 / 提取章节 / 解析缓存', () => {
  const target = '==介绍==\n正文甲\n==其它==\n正文乙'
  const refs = N.collectSectionTransclusions('x{{#section-h:古名|介绍}}y{{#section-h:古名|介绍}}')
  assert.deepEqual(refs, [{ page: '古名', section: '介绍' }])
  assert.equal(N.extractWikiSection(target, '介绍'), '正文甲')
  assert.equal(N.extractWikiSection(target, '不存在'), null)
  const resolver = N.createSectionResolver(new Map([['古名', target]]))
  assert.equal(resolver('古名', '介绍'), '正文甲')
  assert.equal(resolver('古名', '不存在'), null)
})

// ── 1.6 「详见词条 [[X]]」指针句展开 ───────────────────────────
function pointerFixture(root, pages) {
  const cache = new Map([['北陆图书馆', root], ...pages])
  const sectionResolver = N.createSectionResolver(cache)
  const pageResolver = N.createPageResolver(cache, { sectionResolver })
  return N.parseNorthlandPage(root, [], { pageTitle: '北陆图书馆' }, { sectionResolver, pageResolver })
}

test('指针句：展开图书馆目标词条正文', () => {
  const parsed = pointerFixture(
    '==花神诞祭==\n*详细内容，请查阅词条[[花神诞祭]]\n',
    [['花神诞祭', '{{面包屑|北陆图书馆}}{{导航栏|当前项=须弥}}\n==基本信息==\n「花神诞日」是小吉祥草王的生日。']],
  )
  const entry = parsed.entries[0]
  assert.ok(entry.content.includes('花神诞日'), '目标正文没有展开')
  assert.ok(entry.content.includes('转写自'), '没有标注来源')
  assert.ok(!entry.content.includes('请查阅词条'), '指针句没有移除')
  assert.ok(!entry.content.includes('彩糖与蔷薇'), '提示模板里的活动页不应被当成正文')
})

test('指针句：非图书馆页面保留可点外链', () => {
  const parsed = pointerFixture(
    '==活动==\n*详细内容，请查阅词条[[某个活动]]\n',
    [['某个活动', '{{面包屑|活动}}\n==活动==\n活动正文']],
  )
  const entry = parsed.entries[0]
  assert.ok(entry.content.includes('wiki.biligame.com/ys/'), '没有保留 wiki 链接')
  assert.ok(!entry.content.includes('活动正文'), '非图书馆页面不应整段展开')
})

test('指针句：自引用主条目提示不重复展开', () => {
  const body = '原神（Allogenes），持有神之眼的人，拥有成为【神明】的能力，即【原初之神】。'.repeat(3)
  const parsed = pointerFixture(
    `==提瓦特编年史==\n*详细内容，请查阅词条[[提瓦特编年史]]\n### 原神\n${body}\n`,
    [['提瓦特编年史', '{{面包屑|北陆图书馆}}\n==原神==\n另一份正文']],
  )
  const entry = parsed.entries[0]
  assert.ok(!entry.content.includes('请查阅词条'), '自引用指针没有移除')
  assert.ok(!entry.content.includes('另一份正文'), '不应重复展开自引用正文')
})

test('指针句：主词条前缀保留摘要并接上目标正文', () => {
  const parsed = pointerFixture(
    '==教令院==\n须弥的最高学术机构。主词条[[须弥教令院]]。\n',
    [['须弥教令院', '{{面包屑|北陆图书馆}}\n==介绍==\n求知者的灵囿，是须弥最高的学术机构。']],
  )
  const entry = parsed.entries[0]
  assert.ok(entry.content.startsWith('须弥的最高学术机构'), '摘要前缀丢失')
  assert.ok(entry.content.includes('求知者的灵囿'), '目标正文没有接上')
})

test('表格：wiki 表格 → Markdown 表格', () => {
  const content = N.cleanWikiSection('{| class="wikitable"\n|+ 示例表\n! 元素 !! 名字\n|-\n| {{卡牌图标|UI|元素|火|30px}} || {{图标|小|希诺宁}}\n|}')
  assert.ok(content.includes('示例表'))
  assert.ok(content.includes('| 元素 | 名字 |'))
  assert.ok(content.includes('| 火 | 希诺宁 |'))
  assert.ok(!content.includes('{|'))
  assert.ok(!content.includes('|-'))
})

// ── 2. 随包种子 ────────────────────────────────────────────────
const seed = JSON.parse(fs.readFileSync(path.join(projectRoot, 'electron', 'northland-seed.json'), 'utf8'))
test('种子：条目数与根节点', () => {
  assert.equal(seed.entries.length, 273)
  assert.equal(seed.entries.filter(e => !e.parent_key).length, 14)
  assert.equal(seed.entries[0].key, '提瓦特')
})

test('种子：路径父子一致、顺序唯一', () => {
  const keys = new Set(seed.entries.map(e => e.key))
  assert.equal(keys.size, seed.entries.length, 'entry_key 有重复')
  for (const entry of seed.entries) {
    if (entry.parent_key) {
      assert.ok(keys.has(entry.parent_key), `找不到父词条 ${entry.parent_key}`)
      assert.ok(entry.path.startsWith(entry.parent_key), `路径与父键不一致 ${entry.key}`)
    }
    assert.ok(entry.title, `空标题 ${entry.key}`)
    assert.ok(entry.source_url.startsWith('https://wiki.biligame.com/ys/'), '来源地址缺失')
  }
})

test('种子：没有残留 wiki 标记', () => {
  const all = seed.entries.map(e => e.content).join('\n')
  for (const bad of ['<ref', '<big', '{{', '}}', '[[', ']]', '&nbsp;', 'UNIQ--']) {
    assert.ok(!all.includes(bad), `残留 ${bad}`)
  }
})

test('种子：转写词条已有正文', () => {
  assert.equal(seed.seed_version, 5)
  const guming = seed.entries.find(e => e.path === '纳塔 / 人文 / 古名')
  assert.ok(guming, '缺少古名词条')
  assert.ok(guming.content.includes('纳塔在历史上曾经面临过无数场危机'), '古名正文没有展开')
  assert.ok(!guming.content.includes('详见词条'), '古名仍是占位')
  const lords = seed.entries.find(e => e.path === '提瓦特 / 龙 / 七龙王')
  assert.ok(lords.content.includes('法涅斯占领提瓦特'), '七龙王正文没有展开')
  assert.ok(lords.content.includes('| 元素 | 名字 |'), '七龙王表格没有转换')
  const angel = seed.entries.find(e => e.path === '天空岛 / 天使')
  assert.ok(angel.content.includes('天使」是指天上的使者'), '嵌套转写词条没有展开')
})

test('种子：带链接的指针句已展开成正文', () => {
  const cases = [
    ['须弥 / 花神诞祭', '花神诞日'],
    ['蒙德 / 人文 / 节日 / 羽球节', '持续十五天'],
    ['蒙德 / 人文 / 节日 / 风花节', '风花节之星'],
    ['璃月 / 人文 / 海灯节', '霄灯'],
    ['璃月 / 人文 / 逐月节', '逐月'],
    ['蒙德 / 人文 / 组织 / 西风骑士团', '大团长'],
    ['须弥 / 教令院', '求知者的灵囿'],
    ['蒙德 / 地域', '坠星山谷'],
    ['至冬 / 人文 / 组织 / 愚人众', '冰之女皇'],
    ['提瓦特 / 文明 / 第一文明 / 亥珀波瑞亚', '北境历法'],
  ]
  for (const [path, expected] of cases) {
    const entry = seed.entries.find(e => e.path === path)
    assert.ok(entry, `缺少词条 ${path}`)
    assert.ok(entry.content.includes(expected), `${path} 没有展开目标正文（缺 ${expected}）`)
    assert.ok(!/请查阅词条|主词条|详见词条|另可查阅词条/.test(entry.content), `${path} 仍残留指针句`)
  }
})

test('种子：地区副标题拆分', () => {
  const mondstadt = seed.entries.find(e => e.title === '蒙德')
  assert.equal(mondstadt.subtitle, '风与牧歌的城邦')
  assert.equal(mondstadt.path, '蒙德')
  const child = seed.entries.find(e => e.path === '蒙德 / 人文')
  assert.ok(child, '蒙德子词条路径不对')
})

// ── 3. 角色语音 ────────────────────────────────────────────────
const VOICE_FIXTURE = `
<div class="resp-tabs">
<ul class="resp-tabs-list clearfix">
<li><span class="tab-panel">角色语音</span></li>
<li><span class="tab-panel">元素战技</span></li>
</ul>
<div class="resp-tabs-container">
<div class="resp-tab-content" style="display:block;">
{{角色/语音1
|语音类型=初次见面…
|语音文件=player1-测试_初次见面…
|语音内容=你好，{{颜色|金|旅行者}}。<br>今天也要加油哦。
|语音内容日语=こんにちは
}}
{{角色/语音1
|语音类型=闲聊·天气
|语音内容=天气不错。
}}
</div>
<div class="resp-tab-content">
{{角色/语音1
|语音类型=元素战技·其一
|语音内容=起风了。
}}
</div>
</div>
</div>
`
const voiceParsed = V.parseCharacterVoicePage(VOICE_FIXTURE, '测试', 'https://example.com')
test('语音：页签分类与中文正文', () => {
  assert.equal(voiceParsed.voices.length, 3)
  assert.equal(voiceParsed.voices[0].category, '角色语音')
  assert.equal(voiceParsed.voices[0].title, '初次见面…')
  assert.equal(voiceParsed.voices[0].content, '你好，旅行者。 今天也要加油哦。')
  assert.equal(voiceParsed.voices[2].category, '元素战技')
  assert.equal(voiceParsed.categories.length, 2)
})

test('语音：没有语音模板的页面返回空结果', () => {
  const empty = V.parseCharacterVoicePage('{{面包屑}}  {{旅行者语音/荧}}', '旅行者')
  assert.equal(empty.voices.length, 0)
  assert.equal(empty.has_voice_page, false)
})

const voiceSeed = JSON.parse(fs.readFileSync(path.join(projectRoot, 'electron', 'character-voices-seed.json'), 'utf8'))
test('语音种子：角色与条数', () => {
  assert.ok(voiceSeed.characters.length >= 100, '内置语音角色太少')
  assert.ok(voiceSeed.voice_count > 5000, '内置语音条数太少')
  for (const item of voiceSeed.characters) {
    assert.ok(item.name && item.source_url, '角色名/来源缺失')
    assert.ok(item.voices.length > 0, `${item.name} 没有语音`)
    for (const voice of item.voices) {
      assert.ok(voice.content && !/[<>]/.test(voice.content), `${item.name} 语音正文未清洗：${voice.content.slice(0, 40)}`)
    }
  }
})

// ── 4. 阅读器 ──────────────────────────────────────────────────
test('阅读器：块解析', () => {
  const blocks = R.parseNorthlandContent('第一行\n第二行\n\n### 小节\n- 甲\n  - 乙\n1. 一\n> 引用\n---')
  assert.deepEqual(blocks.map(b => b.type), ['paragraph', 'heading', 'list', 'list', 'quote', 'hr'])
  assert.deepEqual(blocks[0].lines, ['第一行', '第二行'])
  assert.equal(blocks[2].items[1].depth, 1)
})

test('阅读器：行内 token', () => {
  const tokens = R.tokenizeInline('前 **粗体** 后 *斜体* [链接](https://example.com)')
  assert.deepEqual(tokens.map(t => t.type), ['text', 'bold', 'text', 'italic', 'text', 'link'])
  assert.equal(tokens[5].url, 'https://example.com')
})

test('阅读器：搜索高亮切分', () => {
  const parts = R.splitHighlight('提瓦特的元素与七神', '元素')
  assert.equal(parts.filter(p => p.hit).map(p => p.text).join(''), '元素')
  const multi = R.splitHighlight('北陆图书馆 提瓦特', '北陆 提瓦特')
  assert.equal(multi.filter(p => p.hit).length, 2)
})

test('全局搜索：北陆图书馆数据源与动作', () => {
  const source = GS.SEARCH_SOURCES.find(item => item.key === 'northland')
  assert.ok(source, '缺少 northland 搜索源')
  assert.ok(source.sql.includes('FROM northland_entries'))
  const item = source.map({
    entry_key: '提瓦特 / 龙 / 七龙王',
    parent_key: '提瓦特 / 龙',
    level: 3,
    title: '七龙王',
    subtitle: '',
    path: '提瓦特 / 龙 / 七龙王',
    summary: '龙族的七位大王。',
    excerpt: '龙族的七位大王。',
    source_url: 'https://wiki.biligame.com/ys/x#y',
  })
  assert.equal(item.id, 'northland:提瓦特 / 龙 / 七龙王')
  assert.equal(item.category, 'northland')
  assert.equal(item.action.type, 'northland')
  assert.equal(item.action.data.entryKey, '提瓦特 / 龙 / 七龙王')
  assert.equal(GS.CATEGORY_BY_KEY.northland.label, '北陆图书馆')
  const characterSource = GS.SEARCH_SOURCES.find(item => item.key === 'characters')
  assert.ok(characterSource.sql.includes('character_voices'), '角色搜索未包含语音正文')
})

test('阅读器：表格块', () => {
  const blocks = R.parseNorthlandContent('| 元素 | 名字 |\n| --- | --- |\n| 火 | 希诺宁 |')
  assert.equal(blocks.length, 1)
  assert.equal(blocks[0].type, 'table')
  assert.deepEqual(blocks[0].headers, ['元素', '名字'])
  assert.deepEqual(blocks[0].rows, [['火', '希诺宁']])
})

test('阅读器：摘要/片段', () => {
  assert.equal(R.excerptAround('一二三四五六七八九十', '五', 6).includes('五'), true)
  assert.ok(!R.plainNorthlandText('### 标题\n- 列表\n**粗体**').includes('#'))
})

if (failures.length > 0) {
  console.error(`✗ ${failures.length} 项失败，${passed} 项通过`)
  for (const failure of failures) console.error(`  - ${failure.name}: ${failure.error}`)
  process.exit(1)
}
console.log(`✓ 北陆图书馆 / 角色语音解析：${passed} 项全部通过`)
