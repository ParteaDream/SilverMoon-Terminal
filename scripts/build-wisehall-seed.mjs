#!/usr/bin/env node
/**
 * 智慧宫 · 日月全事种子构建
 *
 * 默认联网抓取站点全部正文页、首页与页面 chunk（脚注正文），
 * 生成 electron/wisehall-seed.json 作为应用内置离线快照。
 *
 *   npm run build:wisehall-seed
 *   npm run build:wisehall-seed -- --cache /tmp/gl-all --landing /tmp --out /tmp/wisehall-seed.json
 *
 * --cache 目录下按以下命名读取（便于离线重跑）：
 *   his_<Slug>.html / basiclore_<slug>.html / teyvathis.html / timeline.html
 *   landing-basiclore.html / landing-nations.html
 *   <chunk 文件名> 或 <page_key 下划线>_chunk.js
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SITE,
  PAGE_SPECS,
  LANDING_PAGES,
  chunkPathFromHtml,
  parseArticlePage,
  parseTimelinePage,
  parseNationsLanding,
  parseBasicloreLanding,
  extractCardDests,
  buildSeed,
  fetchBuffer,
} from '../electron/wisehall-crawl.cjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_OUT = path.join(ROOT, 'electron', 'wisehall-seed.json');
const SEED_VERSION = 1;

function parseArgs(argv) {
  const args = { cache: '', landing: '', out: DEFAULT_OUT, delay: 260, offline: false };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    const value = argv[i + 1];
    if (key === '--cache') { args.cache = path.resolve(value); i += 1; }
    else if (key === '--landing') { args.landing = path.resolve(value); i += 1; }
    else if (key === '--out') { args.out = path.resolve(value); i += 1; }
    else if (key === '--delay') { args.delay = Math.max(0, Number(value) || 0); i += 1; }
    else if (key === '--offline') { args.offline = true; }
    else if (key === '--help' || key === '-h') {
      console.log('用法: node scripts/build-wisehall-seed.mjs [--cache 目录] [--landing 目录] [--out 文件] [--delay 毫秒]');
      process.exit(0);
    }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const cacheDirs = [args.cache, args.landing].filter(Boolean);

async function readFirst(names, dirs) {
  for (const dir of dirs) {
    for (const name of names) {
      if (!name) continue;
      try {
        return await fs.readFile(path.join(dir, name), 'utf8');
      } catch (_) { /* 继续找 */ }
    }
  }
  return '';
}

function pageCacheNames(spec) {
  if (spec.page_key.startsWith('basiclore/')) return [`basiclore_${spec.page_key.split('/')[1]}.html`];
  if (spec.page_key.startsWith('his/')) return [`his_${spec.page_key.split('/')[1]}.html`];
  return [`${spec.page_key}.html`];
}

function chunkCacheNames(pageKey, chunkUrl) {
  const names = [];
  if (chunkUrl) names.push(path.basename(chunkUrl));
  names.push(`${pageKey.replace(/\//g, '_')}_chunk.js`);
  if (pageKey === 'his/Liyue') names.push('liyue_chunk.js');
  if (pageKey === 'basiclore/god') names.push('basiclore_chunk.js');
  if (pageKey === 'basiclore/lightrelam' || pageKey === 'basiclore/descenders' || pageKey === 'basiclore/principles') {
    names.push('basiclore_chunk.js');
  }
  return names;
}

function landingCacheName(key) {
  return key === 'basiclore' ? 'landing-basiclore.html' : 'landing-nations.html';
}

async function loadLanding(key) {
  const spec = LANDING_PAGES[key];
  if (!spec) throw new Error(`未知首页 ${key}`);
  const cached = await readFirst([landingCacheName(key)], cacheDirs);
  if (!cached && args.offline) throw new Error(`${key} 首页缓存缺失（--offline）`);
  const html = cached || await fetchBuffer(`${SITE}${spec.url_path}`, { fetchImpl: fetch });
  let chunk = await readFirst([`${key}_chunk.js`, 'basiclore_chunk.js'], cacheDirs);
  if (!chunk && !args.offline) {
    const chunkUrl = chunkPathFromHtml(html);
    if (chunkUrl) {
      try { chunk = await fetchBuffer(chunkUrl, { fetchImpl: fetch }); } catch (error) {
        console.warn(`! ${key} chunk 抓取失败：${error.message}`);
      }
    }
  }
  return { html, chunk };
}

async function loadPage(spec) {
  const cached = await readFirst(pageCacheNames(spec), cacheDirs);
  if (!cached && args.offline) throw new Error(`${spec.page_key} 缓存缺失（--offline）`);
  const html = cached || await fetchBuffer(`${SITE}${spec.url_path}`, { fetchImpl: fetch });
  const chunkUrl = chunkPathFromHtml(html);
  let chunk = await readFirst(chunkCacheNames(spec.page_key, chunkUrl), cacheDirs);
  if (!chunk && chunkUrl && !args.offline) {
    try {
      chunk = await fetchBuffer(chunkUrl, { fetchImpl: fetch });
    } catch (error) {
      console.warn(`! ${spec.page_key} chunk 抓取失败（脚注正文缺失）：${error.message}`);
    }
  }
  return { html, chunk, chunkUrl };
}

async function main() {
  const startedAt = Date.now();
  console.log(`日月全事种子构建：${SITE}`);
  if (cacheDirs.length) console.log(`离线缓存：${cacheDirs.join(' , ')}`);

  const basiclore = await loadLanding('basiclore');
  const nations = await loadLanding('nations');

  const articles = [];
  const timelineWarnings = [];
  for (const spec of PAGE_SPECS) {
    if (spec.kind === 'timeline') continue;
    const { html, chunk, chunkUrl } = await loadPage(spec);
    const page = parseArticlePage(html, spec, chunk);
    if (!page.title) throw new Error(`${spec.page_key} 标题解析为空`);
    if (!page.sections.length) throw new Error(`${spec.page_key} 正文解析为空`);
    const missing = page.footnote_count - page.footnotes.length;
    if (missing > 0) timelineWarnings.push(`${page.page_key} 缺 ${missing} 条脚注正文`);
    console.log(`✓ ${spec.page_key}  ${page.title}  ${page.sections.length} 节 / ${page.word_count} 字 / 脚注 ${page.footnotes.length}/${page.footnote_count}  ${chunkUrl ? '' : '(无 chunk)'}`);
    articles.push({ page });
    if (args.delay) await new Promise(resolve => setTimeout(resolve, args.delay));
  }

  const cachedTimeline = await readFirst(['timeline.html'], cacheDirs);
  if (!cachedTimeline && args.offline) throw new Error('timeline.html 缓存缺失（--offline）');
  const timelineHtml = cachedTimeline || await fetchBuffer(`${SITE}/timeline.html`, { fetchImpl: fetch });
  const timeline = parseTimelinePage(timelineHtml);
  console.log(`✓ timeline  ${timeline.columns.length} 组国家 / ${timeline.row_count} 行 / ${timeline.cell_count} 格`);

  const cards = parseBasicloreLanding(basiclore.html, extractCardDests(basiclore.chunk));
  if (!cards.length) throw new Error('基本设定首页没有解析到卡片');

  const seed = buildSeed({
    articles,
    basicloreHtml: basiclore.html,
    basicloreChunk: basiclore.chunk,
    nationsHtml: nations.html,
    timelineHtml,
    generatedAt: new Date().toISOString(),
  });
  seed.seed_version = SEED_VERSION;
  seed.source.fetched_at = seed.generated_at;

  const missingFootnotes = articles.reduce((sum, item) => sum + Math.max(0, item.page.footnote_count - item.page.footnotes.length), 0);
  if (missingFootnotes) console.warn(`! 共缺 ${missingFootnotes} 条脚注正文（页面 chunk 未抓到）`);
  for (const warning of timelineWarnings) console.warn(`! ${warning}`);

  await fs.mkdir(path.dirname(args.out), { recursive: true });
  await fs.writeFile(args.out, `${JSON.stringify(seed)}\n`, 'utf8');
  const stats = await fs.stat(args.out);
  const sectionCount = seed.pages.reduce((sum, page) => sum + page.sections.length, 0);
  const footnoteCount = seed.pages.reduce((sum, page) => sum + page.footnotes.length, 0);
  console.log(`\n写入 ${path.relative(ROOT, args.out)}  ${(stats.size / 1024).toFixed(1)} KB`);
  console.log(`页面 ${seed.pages.length} / 章节 ${sectionCount} / 脚注 ${footnoteCount} / 国家 ${seed.nations.length} / 专题 ${seed.topics.length} / 时间线格 ${timeline.cell_count}`);
  console.log(`用时 ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
  console.log(`种子版本 ${seed.seed_version}`);
}

main().catch((error) => {
  console.error(error?.stack || error);
  process.exit(1);
});
