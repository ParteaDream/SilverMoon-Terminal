#!/usr/bin/env node
/**
 * 从 CoCoGoat 的生成数据子模块（YuehaiTeam/amos-data）生成成就参考数据。
 *
 * 用法：
 *   node scripts/gen-achievements-amos.mjs
 *   AMOS_DATA=/path/to/amos-data node scripts/gen-achievements-amos.mjs
 *   node scripts/gen-achievements-amos.mjs --out=src/data/achievements-zh.json --commit=<sha> --date=YYYY-MM-DD
 *
 * 数据源：
 *   https://github.com/YuehaiTeam/amos-data
 *   json/achievements/index.json
 *   json/TextMap/TextMap-CHS.json
 *
 * amos-data 的 package.json 标注 BSD-3-Clause；这里只取成就目录与中文本地化。
 */
import fs from 'node:fs'
import path from 'node:path'
import https from 'node:https'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const core = require('../electron/achievements-core.js')
const REPO = core.REPO
const UPSTREAM_PATHS = core.UPSTREAM_PATHS

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))

function parseArgs(argv) {
  const opts = {
    local: '',
    out: path.join(process.cwd(), 'src/data/achievements-zh.json'),
    commit: process.env.AMOS_COMMIT || '',
    date: '',
    allowShrink: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--out') opts.out = argv[++i] || opts.out
    else if (arg.startsWith('--out=')) opts.out = arg.slice('--out='.length)
    else if (arg === '--commit') opts.commit = argv[++i] || ''
    else if (arg.startsWith('--commit=')) opts.commit = arg.slice('--commit='.length)
    else if (arg === '--date') opts.date = argv[++i] || ''
    else if (arg.startsWith('--date=')) opts.date = arg.slice('--date='.length)
    else if (arg === '--allow-shrink') opts.allowShrink = true
    else if (!arg.startsWith('-')) opts.local = arg
  }
  if (!opts.local && process.env.AMOS_DATA) opts.local = process.env.AMOS_DATA
  return opts
}

function fetchText(url, { timeoutMs = 60000, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: {
        'User-Agent': 'SilverMoon-Terminal achievement data generator',
        Accept: 'application/json, */*',
        ...headers,
      },
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume()
        fetchText(res.headers.location, { timeoutMs, headers }).then(resolve, reject)
        return
      }
      if (res.statusCode !== 200) {
        res.resume()
        reject(new Error(`HTTP ${res.statusCode}: ${url}`))
        return
      }
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => {
        resolve(Buffer.concat(chunks).toString('utf8'))
      })
    })
    req.on('error', reject)
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`Request timeout: ${url}`)))
  })
}

const fetchJson = async (url, options) => JSON.parse(await fetchText(url, options))

const JSON_HEADERS = { Accept: 'application/vnd.github+json' }
const RAW_API_HEADERS = { Accept: 'application/vnd.github.raw+json', 'X-GitHub-Api-Version': '2022-11-28' }

async function fetchLatestCommit() {
  const urls = [
    `https://api.github.com/repos/${REPO}/commits?path=${encodeURIComponent(UPSTREAM_PATHS.index)}&per_page=1`,
    `https://api.github.com/repos/${REPO}/commits/main`,
  ]
  let lastError
  for (const url of urls) {
    try {
      const data = await fetchJson(url, { timeoutMs: 60000, headers: JSON_HEADERS })
      const first = Array.isArray(data) ? data[0] : data
      if (first?.sha) return String(first.sha)
      throw new Error('提交记录缺少 sha')
    } catch (error) {
      lastError = error
    }
  }
  throw new Error(`无法获取 amos-data 提交号：${lastError?.message || '未知错误'}`)
}

async function fetchRemoteData(commit) {
  const ref = commit || 'main'
  const candidates = [
    {
      name: `raw@${ref.slice(0, 12)}`,
      url: (p) => `https://raw.githubusercontent.com/${REPO}/${ref}/${p}`,
      headers: {},
    },
    {
      name: 'raw@main',
      url: (p) => `https://raw.githubusercontent.com/${REPO}/main/${p}`,
      headers: {},
    },
    {
      name: `jsdelivr@${ref.slice(0, 12)}`,
      url: (p) => `https://cdn.jsdelivr.net/gh/${REPO}@${ref}/${p}`,
      headers: {},
    },
    {
      name: `api-contents@${ref.slice(0, 12)}`,
      url: (p) => `https://api.github.com/repos/${REPO}/contents/${p}?ref=${encodeURIComponent(ref)}`,
      headers: RAW_API_HEADERS,
    },
  ]
  const errors = []
  for (const candidate of candidates) {
    try {
      const [indexText, mapText] = await Promise.all([
        fetchText(candidate.url(UPSTREAM_PATHS.index), { timeoutMs: 60000, headers: candidate.headers }),
        fetchText(candidate.url(UPSTREAM_PATHS.text), { timeoutMs: 60000, headers: candidate.headers }),
      ])
      return { rawAchievements: JSON.parse(indexText), textMap: JSON.parse(mapText) }
    } catch (error) {
      errors.push(`${candidate.name}: ${error.message}`)
    }
  }
  throw new Error(`下载 amos-data 失败（${errors.join('；')}）`)
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const root = opts.local ? path.resolve(opts.local) : ''
  let rawAchievements
  let textMap
  let commit = opts.commit

  if (root) {
    rawAchievements = readJson(path.join(root, 'json/achievements/index.json'))
    textMap = readJson(path.join(root, 'json/TextMap/TextMap-CHS.json'))
    if (!commit) {
      try {
        commit = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
      } catch (_) {}
    }
  } else {
    if (!commit) commit = await fetchLatestCommit()
    const remote = await fetchRemoteData(commit)
    rawAchievements = remote.rawAchievements
    textMap = remote.textMap
  }

  const output = core.transformAmosData(rawAchievements, textMap, {
    source: REPO,
    sourceCommit: commit,
    license: core.LICENSE,
    generatedAt: opts.date || undefined,
  })
  const stats = core.countStats(output)

  const outPath = path.resolve(process.cwd(), opts.out)
  if (!opts.allowShrink && fs.existsSync(outPath)) {
    try {
      const previous = core.countStats(readJson(outPath))
      const shrunk = ['achievements', 'groups', 'stages']
        .filter((key) => stats[key] < previous[key])
      if (shrunk.length > 0) {
        const detail = shrunk
          .map((key) => `${key} ${previous[key]} → ${stats[key]}`)
          .join('，')
        throw new Error(`新数据比现有文件少（${detail}）；确认是上游回退时加 --allow-shrink`)
      }
    } catch (error) {
      if (error instanceof SyntaxError) {
        console.warn(`现有 ${opts.out} 无法解析，跳过防倒退检查`)
      } else {
        throw error
      }
    }
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, JSON.stringify(output), 'utf8')

  console.log(`wrote ${outPath}`)
  console.log(`achievements=${stats.achievements} groups=${stats.groups} stages=${stats.stages}`)
  console.log(`source=${output.source}@${commit.slice(0, 12)}`)
}

main().catch((error) => {
  console.error(error.message)
  process.exit(1)
})
