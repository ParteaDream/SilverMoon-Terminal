#!/usr/bin/env node
/**
 * 生成 electron/character-voices-seed.json —— 随安装包分发的角色语音文字。
 *
 * 只在需要更新内置基准数据时运行（需要联网，逐个角色访问 bilibili wiki）：
 *   node scripts/build-character-voices-seed.mjs
 *
 * 数据源与运行时爬虫一致（electron/character-voice-crawl.cjs）：
 *   对每个角色取「<角色名>语音」页面，只保留中文语音正文与页签分类。
 * 运行时「爬取角色 → 角色语音」会覆盖对应角色的数据。
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import initSqlJs from 'sql.js'

const require = createRequire(import.meta.url)
const V = require('../electron/character-voice-crawl.cjs')

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outFile = path.join(projectRoot, 'electron', 'character-voices-seed.json')
const WIKI_API = 'https://wiki.biligame.com/ys/api.php'
const WIKI_BASE = 'https://wiki.biligame.com/ys/'
const DELAY_MS = 120

const SQL = await initSqlJs({
  locateFile: (file) => path.join(projectRoot, 'node_modules', 'sql.js', 'dist', file),
})
const db = new SQL.Database()
db.exec(fs.readFileSync(path.join(projectRoot, 'electron', 'schema.sql'), 'utf8'))
db.exec(fs.readFileSync(path.join(projectRoot, 'electron', 'seed.sql'), 'utf8'))
const rows = db.exec('SELECT name_zh, character_type FROM characters ORDER BY id')[0]?.values || []
db.close()

const names = rows
  .map(([name, type]) => ({ name: String(name || ''), type: String(type || '') }))
  .filter(c => c.name && c.type !== 'traveler' && !/旅行者|奇偶/.test(c.name))
  .map(c => c.name)

console.log(`[voice-seed] 角色 ${names.length} 个，开始抓取`)
const characters = []
const failed = []
const started = Date.now()

for (let i = 0; i < names.length; i++) {
  const name = names[i]
  const pageTitle = `${name}语音`
  const url = `${WIKI_API}?action=parse&page=${encodeURIComponent(pageTitle)}&prop=wikitext&format=json&formatversion=2`
  try {
    const res = await fetch(url, {
      headers: {
        Referer: WIKI_BASE,
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/122 Safari/537.36',
        Accept: 'application/json,*/*',
      },
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    if (data?.error) throw new Error(data.error.code || data.error.info || 'parse error')
    const wikitext = data?.parse?.wikitext || ''
    const sourceUrl = WIKI_BASE + encodeURIComponent(pageTitle)
    const parsed = V.parseCharacterVoicePage(wikitext, name, sourceUrl)
    if (parsed.voices.length === 0) {
      failed.push({ name, reason: '无语音页/无语音模板' })
    } else {
      characters.push({
        name,
        source_url: sourceUrl,
        voices: parsed.voices,
        categories: parsed.categories,
      })
    }
  } catch (e) {
    failed.push({ name, reason: e.message })
  }
  if ((i + 1) % 15 === 0 || i === names.length - 1) {
    console.log(`[voice-seed] ${i + 1}/${names.length}：成功 ${characters.length}，跳过 ${failed.length}`)
  }
  await new Promise(r => setTimeout(r, DELAY_MS))
}

const payload = {
  generated_at: new Date().toISOString(),
  source: WIKI_BASE + encodeURIComponent('角色语音'),
  character_count: characters.length,
  voice_count: characters.reduce((n, c) => n + c.voices.length, 0),
  characters,
}
fs.writeFileSync(outFile, JSON.stringify(payload, null, 2) + '\n', 'utf8')
const bytes = fs.statSync(outFile).size
console.log(`[voice-seed] 写入 ${path.relative(projectRoot, outFile)}：${characters.length} 名角色 / ${payload.voice_count} 条语音，${(bytes / 1024).toFixed(1)} KB，耗时 ${((Date.now() - started) / 1000).toFixed(0)}s`)
if (failed.length) {
  console.log(`[voice-seed] 跳过 ${failed.length} 个：${failed.slice(0, 20).map(f => f.name).join('、')}${failed.length > 20 ? '…' : ''}`)
}
