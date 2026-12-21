/**
 * 智慧宫 · 日月全事正文工具单测（node scripts/test-wisehall-content.mjs）
 *
 * 校验「文本 → 块 / 行内 token」与引用、问 AI 预填的纯逻辑，
 * 保证 React 渲染层拿到的数据形状稳定。
 */
import assert from 'node:assert/strict';
import {
  parseWisehallBlocks,
  tokenizeWisehallInline,
  stripWisehallInline,
  plainWisehallText,
  wisehallSectionUrl,
  wisehallAssetUrl,
  buildWisehallCitation,
  buildWisehallAiPrompt,
  formatWisehallTime,
} from '../src/utils/wisehallContent.mjs';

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

test('块解析：段落 / 引用 / 表格 / 图片 / 小标题', () => {
  const blocks = parseWisehallBlocks([
    '第一段**重点**。',
    '> 引用第一行\n> 引用第二行',
    '| 名称 | 说明 |\n| --- | --- |\n| 若陀 | 龙王 |',
    '![若陀](https://example.com/a.jpg){{red:图注}}',
    '{{mid:小标题}}',
  ].join('\n\n'));
  assert.deepEqual(blocks.map(b => b.type), ['paragraph', 'quote', 'table', 'image', 'subheading']);
  assert.equal(blocks[1].text, '引用第一行\n引用第二行');
  assert.deepEqual(blocks[2].headers, ['名称', '说明']);
  assert.deepEqual(blocks[2].rows, [['若陀', '龙王']]);
  assert.equal(blocks[3].url, 'https://example.com/a.jpg');
  assert.equal(blocks[3].caption, '图注');
  assert.equal(blocks[4].text, '小标题');
});

test('行内 token：粗体 / 脚注 / 黑块 / 红字 / 顺序稳定', () => {
  const tokens = tokenizeWisehallInline('前**粗**后^[3]{{black:大慈树王}}{{red:警告}}');
  assert.deepEqual(tokens.map(t => t.type), ['text', 'bold', 'text', 'footnote', 'black', 'red']);
  assert.equal(tokens[1].text, '粗');
  assert.equal(tokens[3].n, 3);
  assert.equal(tokens[4].text, '大慈树王');
  assert.equal(tokens[5].text, '警告');
});

test('行内标记剥离与纯文本', () => {
  const content = '段落**粗体**^[2]{{black:黑}}';
  assert.equal(stripWisehallInline(content), '段落粗体[2]黑');
  const plain = plainWisehallText(`${content}\n\n| A | B |\n| --- | --- |\n| 1 | 2 |`);
  assert.ok(!plain.includes('{{'));
  assert.ok(!plain.includes('**'));
  assert.ok(!plain.includes('^['));
  assert.ok(plain.includes('粗体'));
  assert.ok(plain.includes('1 2'));
});

test('章节链接带编码锚点，无锚点回落到原页', () => {
  const page = { source_url: 'https://genshinlore.makotowu.cn/his/Liyue/base.html' };
  assert.equal(
    wisehallSectionUrl(page, { anchor: '一、岩龙时期' }),
    'https://genshinlore.makotowu.cn/his/Liyue/base.html#%E4%B8%80%E3%80%81%E5%B2%A9%E9%BE%99%E6%97%B6%E6%9C%9F',
  );
  assert.equal(wisehallSectionUrl(page, null), page.source_url);
  assert.equal(wisehallSectionUrl(null, null), 'https://genshinlore.makotowu.cn/home.html');
});

test('图片资源：绝对地址直接用，相对地址才拼站点前缀', () => {
  const absolute = 'https://genshinlore.makotowu.cn/img/country/sumeru-bg.jpg';
  // 种子里的 bg_image / char_image 存的是抓取后的绝对地址，若再拼一次站点
  // 会得到 https://站https//站/... 这种解析不出的地址（DNS 直接失败）。
  assert.equal(wisehallAssetUrl(absolute), absolute);
  assert.equal(wisehallAssetUrl('/img/country/sumeru-bg.jpg'), absolute);
  assert.equal(wisehallAssetUrl('img/country/sumeru-bg.jpg'), absolute);
  assert.equal(wisehallAssetUrl(''), '');
  assert.equal(wisehallAssetUrl(null), '');
});

test('复制引用包含篇目、章节与来源', () => {
  const text = buildWisehallCitation({
    page: { title: '第一章：璃月·辞行久远之躯', source_url: 'https://genshinlore.makotowu.cn/his/Liyue/base.html' },
    section: { title: '一、岩龙时期', level: 2, anchor: '一、岩龙时期' },
  });
  assert.ok(text.includes('第一章：璃月·辞行久远之躯'));
  assert.ok(text.includes('一、岩龙时期'));
  assert.ok(text.includes('https://genshinlore.makotowu.cn/his/Liyue/base.html#'));
});

test('问 AI 预填带篇目与章节，且不自动补答案', () => {
  const prompt = buildWisehallAiPrompt({
    page: { title: '提瓦特·日月前事', source_url: 'https://genshinlore.makotowu.cn/teyvathis.html' },
    section: { title: '第一幕 七王时代', level: 2 },
  });
  assert.ok(prompt.includes('提瓦特·日月前事'));
  assert.ok(prompt.includes('第一幕 七王时代'));
  assert.ok(prompt.includes('genshinlore.makotowu.cn/teyvathis.html'));
});

test('时间格式化与坏值兜底', () => {
  assert.match(formatWisehallTime('2026-10-27T12:39:17.369Z'), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.equal(formatWisehallTime('not-a-date'), 'not-a-date');
  assert.equal(formatWisehallTime(''), '');
});

run();
