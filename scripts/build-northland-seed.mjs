#!/usr/bin/env node
/**
 * 生成 electron/northland-seed.json ——「北陆图书馆」随安装包分发的基准内容。
 *
 * 只在需要更新内置基准数据时运行（需要联网访问 bilibili wiki）：
 *   node scripts/build-northland-seed.mjs
 *
 * 运行时的「同步」按钮走的是同一套解析器（electron/northland-crawl.cjs），
 * 所以这里不另写清洗逻辑，避免内置数据与爬虫抓到的数据长得不一样。
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const N = require('../electron/northland-crawl.cjs')

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outFile = path.join(projectRoot, 'electron', 'northland-seed.json')
const PAGE = N.PAGE_TITLE
const WIKI_API = 'https://wiki.biligame.com/ys/api.php'
// 内置数据版本：内容修正后 +1，让老基准库在启动时只修复「详见词条」占位符
// v5：展开「详细内容，请查阅词条[[X]]」这类带链接的指针句
const SEED_VERSION = 5

function apiUrl() {
  return 'https://wiki.biligame.com/ys/api.php?action=parse'
    + `&page=${encodeURIComponent(PAGE)}`
    + '&prop=wikitext%7Csections%7Crevid&format=json&formatversion=2'
}

async function fetchPage() {
  const res = await fetch(apiUrl(), {
    headers: {
      Referer: 'https://wiki.biligame.com/ys/',
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/122 Safari/537.36',
      Accept: 'application/json,*/*',
    },
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const data = await res.json()
  if (!data?.parse?.wikitext) throw new Error('响应缺少 parse.wikitext')
  return data.parse
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/**
 * 取被 #section-h / 指针句引用的独立页面原文。
 *
 * 这里刻意用 action=parse 而不是 action=query：bilibili wiki 的 action=query
 * 在连续批量请求时会返回反爬 HTML（567 / 挑战页），action=parse 单页请求稳定得多；
 * 目标页数量只有几十个，串行 + 间隔完全可接受。
 */
async function fetchWikitexts(titles) {
  const out = new Map()
  const list = [...new Set((titles || []).filter(Boolean))]
  for (const title of list) {
    const url = `${WIKI_API}?action=parse&page=${encodeURIComponent(title)}`
      + '&prop=wikitext&format=json&formatversion=2'
    let page = null
    let lastError = null
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const res = await fetch(url, {
          headers: {
            Referer: 'https://wiki.biligame.com/ys/',
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/122 Safari/537.36',
            Accept: 'application/json,*/*',
          },
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const text = await res.text()
        let data = null
        try { data = JSON.parse(text) } catch (_) { throw new Error('反爬页面 / 非 JSON 响应') }
        if (data?.error) throw new Error(data.error.info || data.error.code || '页面不存在')
        page = data?.parse || null
        if (page?.wikitext) break
        throw new Error('响应缺少 parse.wikitext')
      } catch (e) {
        lastError = e
        await sleep(900 * (attempt + 1))
      }
    }
    if (!page?.wikitext) {
      console.warn(`[northland-seed] 跳过 ${title}：${lastError?.message || '没有正文'}`)
      continue
    }
    out.set(title, page.wikitext)
    if (page.title && page.title !== title) out.set(page.title, page.wikitext)
    await sleep(260)
  }
  return out
}

const started = Date.now()
console.log('[northland-seed] 拉取', PAGE)
const page = await fetchPage()
const fetchedAt = new Date().toISOString()
const sectionCache = await N.buildSectionCache(page.title || PAGE, page.wikitext, fetchWikitexts, { maxDepth: 3 })
console.log('[northland-seed] 转写页面', sectionCache.size, '个')
const sectionResolver = N.createSectionResolver(sectionCache)
const pageResolver = N.createPageResolver(sectionCache, { sectionResolver })
const parsed = N.parseNorthlandPage(page.wikitext, page.sections || [], {
  revid: page.revid,
  pageTitle: page.title,
  fetched_at: fetchedAt,
}, { sectionResolver, pageResolver })

const entries = parsed.entries.map(({ children, path_parts, ...entry }) => entry)
const payload = {
  generated_at: fetchedAt,
  seed_version: SEED_VERSION,
  source: {
    page: PAGE,
    url: N.PAGE_URL,
    revid: String(page.revid || ''),
  },
  intro: parsed.intro,
  entries,
}

fs.writeFileSync(outFile, JSON.stringify(payload, null, 2) + '\n', 'utf8')
const bytes = fs.statSync(outFile).size
console.log(`[northland-seed] 写入 ${path.relative(projectRoot, outFile)}：${entries.length} 个词条，${(bytes / 1024).toFixed(1)} KB，耗时 ${((Date.now() - started) / 1000).toFixed(1)}s`)
