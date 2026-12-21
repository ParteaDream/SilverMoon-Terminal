// ═════════════════════════════════════════════════════════════════
// build-quest-catalog —— 生成旅记目录基准数据（不含正文）
// -----------------------------------------------------------------
//   node scripts/build-quest-catalog.mjs --index /tmp/yatta-quest.json
//   node scripts/build-quest-catalog.mjs --offline --icons-dir ~/Files/GenshinWikiData/images-Medium/Quest
//
// 产物 electron/quest-catalog.json：
//   { seed_version, generated_at, source, counts, chapters: [...] }
// 目录只含章节元信息与已抓取章节的统计；正文永远在运行时 quest.db。
// 图标（约 5-8KB/张）默认补进 Image 图包的 Quest/ 目录，由 local-media 协议读取；
// 大图（chapterImageTitle）仍走远程。
// ═════════════════════════════════════════════════════════════════

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const crawl = require('../electron/quest-crawl.cjs')
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')

function arg(name, fallback = '') {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] || fallback : fallback
}
const hasFlag = (name) => process.argv.includes(`--${name}`)

const indexFile = arg('index', '/tmp/yatta-quest.json')
const detailsDir = arg('details', '')
const outFile = arg('out', path.join(ROOT, 'electron/quest-catalog.json'))
const iconsDir = arg('icons-dir', path.join(os.homedir(), 'Files/GenshinWikiData/images-Medium/Quest'))
const offline = hasFlag('offline')
const withIcons = hasFlag('icons')
const delayMs = Number(arg('delay', '120'))

const sleep = (ms) => new Promise(r => setTimeout(r, ms))

async function fetchBuffer(url, { timeoutMs = 30000, retries = 3 } = {}) {
  let lastError
  for (let attempt = 1; attempt <= retries; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { 'User-Agent': 'SilverMoon-Terminal/quest-catalog (+https://gi.yatta.moe)' },
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return Buffer.from(await res.arrayBuffer())
    } catch (error) {
      lastError = error
      if (attempt < retries) await sleep(400 * attempt)
    } finally {
      clearTimeout(timer)
    }
  }
  throw lastError
}

const raw = JSON.parse(fs.readFileSync(indexFile, 'utf8'))
const index = crawl.parseQuestIndex(raw)
const byId = new Map(index.chapters.map(c => [c.id, c]))

// 已抓取的详情：补任务标题与统计（可选）
if (detailsDir && fs.existsSync(detailsDir)) {
  const files = fs.readdirSync(detailsDir).filter(f => /^\d+\.json$/.test(f))
  for (const file of files) {
    const detail = crawl.parseQuestDetail(JSON.parse(fs.readFileSync(path.join(detailsDir, file), 'utf8')))
    const row = byId.get(detail.id)
    if (!row) continue
    row.quest_titles = detail.quests.map(q => q.title).filter(Boolean)
    row.quest_count = detail.stats.questCount
    row.step_count = detail.stats.stepCount
    row.line_count = detail.stats.lineCount
    row.char_count = detail.stats.charCount
  }
}

const chapters = index.chapters
  .map((c, i) => ({
    ...c,
    sort_order: crawl.catalogSortOrder(c),
    quest_titles: c.quest_titles || [],
    quest_count: c.quest_count || 0,
    step_count: c.step_count || 0,
    line_count: c.line_count || 0,
    char_count: c.char_count || 0,
    order_index: i,
  }))
  .sort((a, b) => a.sort_order - b.sort_order)

const catalog = {
  seed_version: 1,
  generated_at: new Date().toISOString(),
  source: {
    site: crawl.SITE,
    url: `${crawl.SITE}/chs/archive/quest`,
    api: `${crawl.SITE}/api/v2/chs/quest`,
    detail_api: `${crawl.SITE}/api/v2/chs/quest/<id>`,
  },
  counts: index.counts,
  total: chapters.length,
  chapters,
}
fs.mkdirSync(path.dirname(outFile), { recursive: true })
fs.writeFileSync(outFile, JSON.stringify(catalog))
console.log(`[quest-catalog] ${chapters.length} 章（aq ${index.counts.aq} / lq ${index.counts.lq} / eq ${index.counts.eq} / wq ${index.counts.wq} / iq ${index.counts.iq}${index.counts.oq ? ` / oq ${index.counts.oq}` : ''}）→ ${outFile}`)

// 章节图标内置（远程大图仍不下载）
const icons = [...new Set(chapters.map(c => crawl.chapterIconFile(c.chapterIcon)).filter(Boolean))]
if (!withIcons) {
  const have = icons.filter(name => fs.existsSync(path.join(iconsDir, name))).length
  console.log(`[quest-catalog] 跳过图标下载（加 --icons 可内置；当前已有 ${have}/${icons.length} 张，缺的用远程兜底）`)
} else if (offline) {
  const have = icons.filter(name => fs.existsSync(path.join(iconsDir, name))).length
  console.log(`[quest-catalog] --offline：内置图标 ${have}/${icons.length} 张`)
} else {
  fs.mkdirSync(iconsDir, { recursive: true })
  let ok = 0, failed = 0
  for (const name of icons) {
    const dest = path.join(iconsDir, name)
    if (fs.existsSync(dest) && fs.statSync(dest).size > 0) { ok += 1; continue }
    try {
      const buf = await fetchBuffer(`${crawl.SITE}/assets/UI/chapter/${name}`)
      if (!buf.length) throw new Error('empty')
      fs.writeFileSync(dest, buf)
      ok += 1
    } catch (e) {
      failed += 1
      console.warn(`[quest-catalog] 图标失败 ${name}: ${e.message}`)
    }
    await sleep(delayMs)
  }
  console.log(`[quest-catalog] 图标 ${ok}/${icons.length} 张 → ${iconsDir}${failed ? `（失败 ${failed}）` : ''}`)
}
