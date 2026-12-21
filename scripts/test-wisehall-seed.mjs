/**
 * 智慧宫 · 日月全事内置快照校验（node scripts/test-wisehall-seed.mjs）
 *
 * 快照是 AI 检索与离线阅读的唯一数据源，必须保证：
 * 篇目齐全、章节/脚注不丢、时间线矩阵每行 22 列对齐、无 HTML/模板残留。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'electron', 'wisehall-seed.json'), 'utf8'));

const REQUIRED_PAGES = [
  'basiclore/lightrelam', 'basiclore/descenders', 'basiclore/principles', 'basiclore/god',
  'basiclore/void', 'basiclore/stars', 'basiclore/facilities', 'teyvathis',
  'his/Mondstadt', 'his/Liyue', 'his/Inazuma', 'his/Sumeru',
  'his/Fontaine', 'his/Natlan', 'his/Snezhnaya', 'his/Khaenriah',
];

const failures = [];
function check(name, condition, detail = '') {
  if (condition) {
    console.log(`✓ ${name}`);
    return;
  }
  failures.push(`${name}${detail ? `：${detail}` : ''}`);
  console.error(`✗ ${name}${detail ? `：${detail}` : ''}`);
}

check('种子版本与生成时间', Number(seed.seed_version) >= 1 && !!seed.generated_at);
check('篇目数量为 16', seed.pages.length === 16, String(seed.pages.length));
check('篇目 key 齐全', REQUIRED_PAGES.every(key => seed.pages.some(page => page.page_key === key)));
check('每篇都有标题与来源', seed.pages.every(page => page.title && page.source_url));
check('每篇都有章节', seed.pages.every(page => page.sections.length > 0));

const sections = seed.pages.flatMap(page => page.sections);
check('章节总数 >= 1000', sections.length >= 1000, String(sections.length));
check('章节 key 唯一', new Set(sections.map(section => section.section_key)).size === sections.length);
check('章节字段完整', sections.every(section => section.section_key && section.title));
check('有正文的章节 >= 800', sections.filter(section => section.content).length >= 800);
check('章节正文无 HTML 标签', !sections.some(section => /<\/?[a-z][^>]*>/i.test(section.content)), '发现标签');
check('章节正文无未拆分的 mid 标记', !sections.some(section => section.content.includes('{{mid:')));
check('章节正文无脚注文本缺失占位', !sections.some(section => section.content.includes('undefined')));

const footnotes = seed.pages.flatMap(page => page.footnotes.map(fn => ({ page: page.page_key, ...fn })));
check('脚注编号唯一', new Set(footnotes.map(fn => `${fn.page}#${fn.n}`)).size === footnotes.length);
check('脚注正文齐全（允许 Snezhnaya 已知缺 5 条）', seed.pages.every(page => page.footnote_count - page.footnotes.length <= 5));
check('Liyue 脚注 61 条全有正文', (() => {
  const page = seed.pages.find(item => item.page_key === 'his/Liyue');
  return page.footnote_count === 61 && page.footnotes.length === 61;
})());

check('国家 8 个且顺序稳定', seed.nations.length === 8 && seed.nations[0].name === '蒙德' && seed.nations[7].name === '坎瑞亚');
check('专题 8 个（人和怪物指向各国历史）', seed.topics.length === 8 && seed.topics[4].topic_key === 'nations');
check('专题链接都有落地篇目', seed.topics.every(topic => REQUIRED_PAGES.includes(topic.page_key) || topic.page_key === 'nations'));

const timeline = seed.timeline;
check('时间线 17 行 / 296 格', timeline.row_count === 17 && timeline.cell_count === 296);
check('时间线 22 列', timeline.columns.reduce((sum, column) => sum + column.span, 0) === 22);
check('时间线每行 colspan 对齐 22 列', timeline.rows.every(row => (
  row.cells.reduce((sum, cell) => sum + cell.colspan, 0) === 22
)));
check('时间线每行 col_start 连续', timeline.rows.every(row => {
  let cursor = 0;
  return row.cells.every(cell => {
    if (cell.col_start !== cursor) return false;
    cursor += cell.colspan;
    return true;
  });
}));
check('时间线单元格都有国家归属', timeline.rows.every(row => row.cells.every(cell => cell.nation)));
check('时间线四个时期', timeline.periods.length === 4 && timeline.periods[0] === '龙时期');

if (failures.length > 0) {
  console.error(`\n${failures.length} 项失败`);
  process.exit(1);
}
console.log(`\n${seed.pages.length} 篇 / ${sections.length} 节 / ${footnotes.length} 条脚注 / ${timeline.cell_count} 格，全部通过`);
