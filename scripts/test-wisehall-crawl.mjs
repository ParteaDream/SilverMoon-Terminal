/**
 * 智慧宫 · 日月全事解析器单测（node scripts/test-wisehall-crawl.mjs）
 *
 * 用合成 HTML 固化站点特殊情况：
 *   VitePress 标题锚点、脚注（正文在 chunk 里）、引用块全文、黑块/红字/小标题、
 *   时间线 colspan/rowspan 矩阵、国家卡片、基本设定卡片 dest。
 */
import assert from 'node:assert/strict';
import {
  parseArticlePage,
  parseTimelinePage,
  parseNationsLanding,
  parseBasicloreLanding,
  extractFootnoteMap,
  extractCardDests,
  chunkPathFromHtml,
  normalizeDest,
  buildSeed,
  plainContent,
} from '../electron/wisehall-crawl.cjs';

let passed = 0;
const cases = [];
function test(name, fn) { cases.push({ name, fn }); }
function run() {
  for (const item of cases) {
    try {
      item.fn();
      passed += 1;
      console.log(`✓ ${item.name}`);
    } catch (error) {
      console.error(`✗ ${item.name}`);
      console.error(error?.stack || error);
      process.exitCode = 1;
    }
  }
  console.log(`\n${passed}/${cases.length} 通过`);
}

const ARTICLE_HTML = `<!DOCTYPE html><html><head>
<meta name="description" content="测试页面摘要">
</head><body><main><div class="vp-doc article-content w-full relative">
<div class="has-toc article-layout"><div class="article-main"><div class="content-wrapper">
<h1 class="page-title" data-v-1>第一章：测试·风与自由</h1>
<div class="text-center text-base"><p>引诗一行，</p><p>引诗二行<span class="footnote"><sup>1</sup></span></p></div>
<h2 id="一、开端">一、开端<a class="header-anchor" href="#一、开端" aria-hidden="true">​</a></h2>
<p>正文<strong>重点</strong>与<em>斜体</em><span class="footnote"><sup>2</sup></span>以及<span class="black-block" title="大慈树王">大慈树王</span>。</p>
<div class="quote-block"><div class="quote-preview"><p>完整引用第一段</p><p>完整引用第二段</p></div><p class="quote-link"><a href="#">[点击查看完整原文]</a></p></div>
<div class="mid-title">◇ 小标题</div>
<p>小标题内容</p>
<h3 id="（一）子节">（一）子节</h3>
<p>子节内容 <strong class="red-text">红字</strong></p>
<ul><li>条目一</li><li>条目二<ul><li>嵌套条目</li></ul></li></ul>
<table><thead><tr><th>列A</th><th>列B</th></tr></thead><tbody>
<tr><td>1</td><td><img src="/img/context/x.png" alt="示意图"></td></tr>
<tr><td>2</td><td>含 | 竖线</td></tr>
</tbody></table>
</div></div></div></div></main></body></html>`;

test('文章页：标题 / 摘要 / 脚注计数', () => {
  const chunk = `function i(r,{n:"1",text:"注释一"}){}; function i2(r,{n:"2",text:"注释二"}){};`;
  const page = parseArticlePage(ARTICLE_HTML, {
    page_key: 'his/Test', module: 'nations', nation: '测试国', icon: '🌍', order: 3,
  }, chunk);
  assert.equal(page.title, '第一章：测试·风与自由');
  assert.equal(page.summary, '测试页面摘要');
  assert.equal(page.nation, '测试国');
  assert.equal(page.order_index, 3);
  assert.equal(page.source_url, 'https://genshinlore.makotowu.cn/his/Test/base.html');
  assert.equal(page.footnote_count, 2);
  assert.deepEqual(page.footnotes.map(item => item.n), [1, 2]);
  assert.equal(page.footnotes[1].text, '注释二');
});

test('文章页：章节层级与父级（h2 / mid-title / h3）', () => {
  const page = parseArticlePage(ARTICLE_HTML, { page_key: 'his/Test', module: 'nations', url_path: '/his/Test/base.html' });
  const titles = page.sections.map(section => `${section.level}:${section.title}`);
  assert.deepEqual(titles, ['1:导语', '2:一、开端', '3:小标题', '3:（一）子节']);
  const intro = page.sections[0];
  const start = page.sections[1];
  const mid = page.sections[2];
  const child = page.sections[3];
  assert.equal(intro.parent_key, '');
  assert.equal(start.parent_key, '');
  assert.equal(mid.parent_key, start.section_key);
  assert.equal(child.parent_key, start.section_key);
  assert.equal(page.section_count, 3);
  assert.ok(intro.content.includes('引诗一行'));
  assert.ok(start.content.includes('完整引用第一段'));
  assert.ok(!start.content.includes('点击查看完整原文'));
  assert.ok(mid.content.includes('小标题内容'));
});

test('文章页：Markdown 指令与特殊块', () => {
  const page = parseArticlePage(ARTICLE_HTML, { page_key: 'his/Test', module: 'nations', url_path: '/his/Test/base.html' });
  const all = page.sections.map(section => section.content).join('\n');
  assert.ok(all.includes('{{black:大慈树王}}'), '黑块转指令');
  assert.ok(all.includes('{{red:红字}}'), '红字转指令');
  assert.ok(all.includes('**重点**'));
  assert.ok(all.includes('*斜体*'));
  assert.ok(all.includes('^[1]'));
  assert.ok(all.includes('^[2]'));
  assert.ok(all.includes('| 列A | 列B |'));
  assert.ok(all.includes('| --- | --- |'));
  assert.ok(all.includes('含 \\| 竖线'), '表格竖线转义');
  assert.ok(all.includes('![示意图](https://genshinlore.makotowu.cn/img/context/x.png)'));
  assert.ok(all.includes('- 条目一'));
  assert.ok(all.includes('嵌套条目'));
  assert.ok(!all.includes('\u200b'), '去掉标题锚点零宽字符');
  assert.equal(plainContent('**重点**{{red:红字}}^[3]'), '重点 红字');
});

const TIMELINE_HTML = `<!DOCTYPE html><html><body>
<div class="timeline-page"><div class="table-wrapper"><div class="table-scroll">
<table class="timeline-table">
<thead><tr class="header-row">
<th class="period-header period-col">时期</th><th class="period-header subperiod-col">子时期</th>
<th class="nation-header" colspan="2">提瓦特</th><th class="nation-header">蒙德</th><th class="nation-header">璃月</th>
</tr></thead>
<tbody>
<tr class="data-row"><td class="period-cell" rowspan="2">时期A</td><td class="subperiod-cell">子一</td>
<td class="data-cell" colspan="2"><div class="cell-heading">龙王时代</div><ul class="cell-items"><li>尼伯龙根统治</li><li>立下誓言</li></ul></td>
<td class="data-cell cell-empty"><span class="cell-placeholder">—</span></td>
<td class="data-cell"><div class="cell-heading">初代</div></td></tr>
<tr class="data-row"><td class="subperiod-cell">　</td>
<td class="data-cell" colspan="2"><div class="cell-heading">葬火</div></td>
<td class="data-cell"><ul class="cell-items"><li>轻嗅塞西莉亚花</li></ul></td>
<td class="data-cell"><div class="cell-heading">岩龙</div><ul class="cell-items"><li>若陀</li></ul></td></tr>
</tbody></table></div></div></div></body></html>`;

test('时间线：国家列 / rowspan / colspan / 空单元格', () => {
  const timeline = parseTimelinePage(TIMELINE_HTML);
  assert.deepEqual(timeline.columns.map(column => `${column.nation}:${column.span}`), ['提瓦特:2', '蒙德:1', '璃月:1']);
  assert.equal(timeline.row_count, 2);
  assert.equal(timeline.cell_count, 6);
  assert.deepEqual(timeline.periods, ['时期A']);
  const [first, second] = timeline.rows;
  assert.equal(first.period, '时期A');
  assert.equal(first.period_span, 2);
  assert.equal(first.subperiod, '子一');
  assert.equal(first.cells[0].nation, '提瓦特');
  assert.equal(first.cells[0].col_start, 0);
  assert.equal(first.cells[0].colspan, 2);
  assert.deepEqual(first.cells[0].items, ['尼伯龙根统治', '立下誓言']);
  assert.equal(first.cells[1].empty, true);
  assert.equal(first.cells[1].nation, '蒙德');
  assert.equal(first.cells[2].nation, '璃月');
  assert.equal(second.period, '');
  assert.equal(second.subperiod, '');
  assert.equal(second.cells[1].nation, '蒙德');
  assert.deepEqual(second.cells[1].items, ['轻嗅塞西莉亚花']);
});

test('时间线：列宽对不上时抛错', () => {
  const broken = TIMELINE_HTML.replace('<td class="data-cell"><div class="cell-heading">初代</div></td>', '');
  assert.throws(() => parseTimelinePage(broken), /列宽/);
});

const NATIONS_HTML = `<div class="city_list">
<li class="city_item"><div class="city_bg" style="background-image:url('/img/country/mondstadt-bg.jpg')"></div>
<a class="city_link" href="/his/Mondstadt/base.html"><p class="city_name">蒙德</p></a>
<div class="city_char" style="background-image:url(/img/country/mondstadt-char.png)"></div></li>
<li class="city_item"><div class="city_bg" style="background-image:url('/img/country/liyue-bg.jpg')"></div>
<a class="city_link" href="/his/Liyue/base.html"><p class="city_name">璃月</p></a>
<div class="city_char" style="background-image:url('/img/country/liyue-char.png')"></div></li>
</div>`;

test('各国历史首页：城市卡片与图片绝对化', () => {
  const nations = parseNationsLanding(NATIONS_HTML);
  assert.equal(nations.length, 2);
  assert.equal(nations[0].name, '蒙德');
  assert.equal(nations[0].source_url, 'https://genshinlore.makotowu.cn/his/Mondstadt/base.html');
  assert.equal(nations[0].bg_image, 'https://genshinlore.makotowu.cn/img/country/mondstadt-bg.jpg');
  assert.equal(nations[1].char_image, 'https://genshinlore.makotowu.cn/img/country/liyue-char.png');
});

test('基本设定首页：卡片标题 / 图标 / dest', () => {
  const html = `<div class="card-grid">
<div class="card-item"><div class="card-icon">🐉</div><h3 class="card-title">龙/龙蜥/光界</h3></div>
<div class="card-item"><div class="card-icon">👹</div><h3 class="card-title">人和怪物</h3></div>
</div>`;
  const dests = extractCardDests('const cards=[{dest:"/basiclore/lightrelam/base.html"},{dest:"/nations.html"}];');
  assert.deepEqual(dests, ['/basiclore/lightrelam/base.html', '/nations.html']);
  const cards = parseBasicloreLanding(html, dests);
  assert.deepEqual(cards.map(card => card.title), ['龙/龙蜥/光界', '人和怪物']);
  assert.equal(cards[0].dest, '/basiclore/lightrelam/base.html');
  assert.equal(normalizeDest(cards[0].dest), 'basiclore/lightrelam');
  assert.equal(normalizeDest(cards[1].dest), 'nations');
});

test('脚注：chunk 组件 props（含转义引号 / 两种字段顺序）', () => {
  const chunk = String.raw`import{a as b}from"./x.js";const n={};function i(r,{n:"6",text:"感谢OBJ在此处注释的\"汉字\"读音"}){};function j(r,{text:"另一条\n注释",n:"7"}){};`;
  const map = extractFootnoteMap(chunk);
  assert.equal(map.get(6), '感谢OBJ在此处注释的"汉字"读音');
  assert.equal(map.get(7), '另一条\n注释');
});

test('chunk 地址与页面 key 归一化', () => {
  const html = `<link rel="modulepreload" href="/assets/his_Liyue_base.md.Col4xR-W.lean.js">`;
  assert.equal(chunkPathFromHtml(html), 'https://genshinlore.makotowu.cn/assets/his_Liyue_base.md.Col4xR-W.lean.js');
  assert.equal(normalizeDest('/basiclore/god/base.html'), 'basiclore/god');
  assert.equal(normalizeDest('/his/Khaenriah/base.html'), 'his/Khaenriah');
  assert.equal(normalizeDest('/nations.html'), 'nations');
});

test('种子组装：页面 / 国家 / 专题 / 时间线', () => {
  const article = parseArticlePage(ARTICLE_HTML, {
    page_key: 'his/Mondstadt', module: 'nations', nation: '蒙德', icon: '🌍', order: 0, url_path: '/his/Mondstadt/base.html',
  });
  const seed = buildSeed({
    articles: [{ page: article }],
    basicloreHtml: `<div class="card-grid"><div class="card-item"><div class="card-icon">🐉</div><h3 class="card-title">光界</h3></div></div>`,
    basicloreChunk: 'dest:"/basiclore/lightrelam/base.html"',
    nationsHtml: NATIONS_HTML,
    timelineHtml: TIMELINE_HTML,
    generatedAt: '2026-01-01T00:00:00.000Z',
  });
  assert.equal(seed.seed_version, 1);
  assert.equal(seed.generated_at, '2026-01-01T00:00:00.000Z');
  assert.equal(seed.pages.length, 1);
  assert.equal(seed.pages[0].page_key, 'his/Mondstadt');
  assert.equal(seed.nations.length, 2);
  assert.equal(seed.nations[0].name, '蒙德');
  assert.equal(seed.nations[0].bg_image, 'https://genshinlore.makotowu.cn/img/country/mondstadt-bg.jpg');
  assert.equal(seed.topics.length, 1);
  assert.equal(seed.topics[0].page_key, 'basiclore/lightrelam');
  assert.equal(seed.timeline.row_count, 2);
  assert.equal(seed.source.canonical, 'https://genshinlore.makotowu.cn');
});

run();
