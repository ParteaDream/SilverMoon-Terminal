#!/usr/bin/env node
// 旅记图片本地化：把章节图标与奖励图标下载到图包的 Quest 目录（默认 images-Medium/Quest）。
// 运行：npx electron scripts/fetch-quest-assets.cjs [--chapter-only|--reward-only] [--quest-db <path>] [--out <dir>]
const { app, session } = require('electron')
const fs = require('fs')
const path = require('path')
const os = require('os')

const ROOT = path.resolve(__dirname, '..')
const OUT_DIR = process.env.QUEST_ASSET_DIR || arg('--out') || path.join(os.homedir(), 'Files/GenshinWikiData/images-Medium/Quest')
const CHANNEL_DIR = 'chapter'
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'
const REFERER = 'https://gi.yatta.moe/chs/archive/quest'
const CONCURRENCY = 3

function arg(name, fallback = '') {
  const i = process.argv.indexOf(name)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}

function chapterIcons() {
  const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'electron/quest-catalog.json'), 'utf8'))
  return [...new Set((catalog.chapters || []).map(c => c.chapterIcon).filter(Boolean))]
}

async function rewardIcons(questDb) {
  const file = questDb || process.env.QUEST_DB || path.join(os.homedir(), 'Files/GenshinWikiData/quest.db')
  if (!fs.existsSync(file)) return []
  const initSqlJs = require(path.join(ROOT, 'node_modules/sql.js'))
  const SQL = await initSqlJs({ locateFile: f => path.join(ROOT, 'node_modules/sql.js/dist', f) })
  const db = new SQL.Database(fs.readFileSync(file))
  const result = db.exec("SELECT reward_json FROM quests WHERE reward_json IS NOT NULL AND reward_json != '' AND reward_json != '[]'")
  const set = new Set()
  for (const [value] of result[0]?.values || []) {
    try {
      for (const item of JSON.parse(value || '[]')) {
        if (item && item.icon && /^UI_[A-Za-z0-9_]+$/.test(item.icon)) set.add(item.icon)
      }
    } catch (_) { /* 单条坏数据不影响其它奖励 */ }
  }
  db.close()
  return [...set]
}

const sleep = ms => new Promise(r => setTimeout(r, ms))

async function download(icon, subdir) {
  const dir = OUT_DIR
  const dest = path.join(dir, `${icon}.png`)
  if (fs.existsSync(dest) && fs.statSync(dest).size > 800) return 'skip'
  const url = `https://gi.yatta.moe/assets/UI/${subdir ? `${subdir}/` : ''}${icon}.png`
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await session.defaultSession.fetch(url, { headers: { Referer: REFERER, 'User-Agent': UA } })
      if (res.status === 404) return 'missing'
      if (res.status !== 200) throw new Error(`HTTP ${res.status}`)
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length < 800) return 'missing'
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(dest, buf)
      return 'saved'
    } catch (error) {
      if (attempt === 3) return `fail:${error.message.slice(0, 60)}`
      await sleep(800 * attempt)
    }
  }
  return 'fail'
}

async function runPool(items, worker) {
  let index = 0
  const stats = {}
  const run = async () => {
    while (index < items.length) {
      const item = items[index]
      index += 1
      const result = await worker(item)
      stats[result] = (stats[result] || 0) + 1
      if (index % 20 === 0 || index === items.length) console.log(`[quest-assets] ${index}/${items.length}`, stats)
      await sleep(220)
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, run))
  return stats
}

app.commandLine.appendSwitch('no-sandbox')
app.whenReady().then(async () => {
  const only = arg('--chapter-only') ? 'chapter' : arg('--reward-only') ? 'reward' : 'all'
  if (only !== 'reward') {
    const icons = chapterIcons()
    console.log(`[quest-assets] 章节图标 ${icons.length} 个`)
    const stats = await runPool(icons, icon => download(icon, CHANNEL_DIR))
    console.log('[quest-assets] 章节图标完成', stats)
  }
  if (only !== 'chapter') {
    const icons = await rewardIcons(arg('--quest-db'))
    console.log(`[quest-assets] 奖励图标 ${icons.length} 个`)
    const stats = await runPool(icons, icon => download(icon, ''))
    console.log('[quest-assets] 奖励图标完成', stats)
  }
  app.exit(0)
}).catch(error => { console.error('[quest-assets] 失败', error); app.exit(1) })
