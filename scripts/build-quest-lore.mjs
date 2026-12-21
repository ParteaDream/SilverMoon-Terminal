#!/usr/bin/env node
// ── 旅记认知层：从任务一手台词生成剧情条目 ─────────────────────────────
// 用法：
//   node scripts/build-quest-lore.mjs --list
//   node scripts/build-quest-lore.mjs --dry-run --chapter=1003
//   DEEPSEEK_API_KEY=... node scripts/build-quest-lore.mjs --type=aq --limit=3
//   ... --missing --dry-run   # 只列出认知层还没覆盖的章节
//   ... --missing --merge --write  # 只补新剧情章节
//   ... --merge --write        # 显式写回 src/data/lore/dossiers.json
//
// 安全原则：引文必须逐字来自某个 step；角色台词必须保留说话人；生成条目一律 draft；
// 默认只写 .tmp/quest-lore.json，不碰 src 数据。

import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  buildQuestPrompt,
  auditQuestClaim,
  checkQuestQuotes,
  coveredQuestChapterIds,
  filterMissingQuestChapters,
  normalizeQuestDossier,
  parseQuestJson,
  stepPlainText,
} from './lib/quest-lore.mjs'
import { mergeDossiers } from './lib/lore-pipeline.mjs'
import { auditLoreClaim, matchLoreQuote, summarizeLoreData, validateLoreData } from '../src/utils/loreIndex.mjs'

const require = createRequire(import.meta.url)
const { chatOnce } = require('../electron/ai-client.js')

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_DATA = path.join(ROOT, 'src', 'data', 'lore', 'dossiers.json')
const DEFAULT_OUT = path.join(ROOT, '.tmp', 'quest-lore.json')
const DEFAULT_QUEST_DB = path.join(os.homedir(), 'Files', 'GenshinWikiData', 'quest.db')
const DEFAULT_MAIN_DB = path.join(os.homedir(), 'Files', 'GenshinWikiData', 'silvermoon_terminal.db')
const PROVIDER_DEFAULTS = {
  deepseek: { baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash' },
  chatgpt: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-5.6-luna' },
  custom: { baseUrl: '', model: '' },
}

function parseArgs(argv) {
  const args = { _: [] }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (!token.startsWith('--')) { args._.push(token); continue }
    const body = token.slice(2)
    const eq = body.indexOf('=')
    if (eq >= 0) { args[body.slice(0, eq)] = body.slice(eq + 1); continue }
    const next = argv[i + 1]
    if (next !== undefined && !next.startsWith('--')) { args[body] = next; i += 1 } else args[body] = true
  }
  return args
}

function argList(value) {
  if (value === undefined) return []
  return (Array.isArray(value) ? value : [value]).flatMap(item => String(item).split(',')).map(item => item.trim()).filter(Boolean)
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8')
}

function today() {
  return new Date().toISOString().slice(0, 10)
}

function openDb(file, label) {
  let DatabaseSync
  try { ({ DatabaseSync } = require('node:sqlite')) } catch (error) {
    throw new Error('当前 Node 不支持 node:sqlite（需要 Node 22.5+）: ' + error.message)
  }
  if (!fs.existsSync(file)) throw new Error(`${label}不存在：${file}`)
  return new DatabaseSync(file, { readOnly: true })
}

function listChapters(db, args) {
  const ids = argList(args.chapter).map(Number).filter(Boolean)
  const type = String(args.type || '').trim()
  const limit = Number(args.limit) || 0
  let rows
  if (ids.length) {
    rows = db.prepare(`SELECT * FROM quest_chapters WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids)
  } else if (type) {
    rows = db.prepare('SELECT * FROM quest_chapters WHERE type = ? ORDER BY id').all(type)
  } else {
    rows = db.prepare('SELECT * FROM quest_chapters ORDER BY id').all()
  }
  if (limit > 0) rows = rows.slice(0, limit)
  return rows
}

function loadChapter(db, chapterId) {
  const chapter = db.prepare('SELECT * FROM quest_chapters WHERE id = ?').get(chapterId)
  if (!chapter) throw new Error(`找不到章节 ${chapterId}`)
  const quests = db.prepare('SELECT * FROM quests WHERE chapter_id = ? ORDER BY sort_index, id').all(chapterId)
  const steps = db.prepare('SELECT * FROM quest_steps WHERE chapter_id = ? ORDER BY quest_id, step_index').all(chapterId)
  const questById = new Map(quests.map(quest => [quest.id, quest]))
  const stepById = new Map(steps.map(step => [step.step_key, step]))
  return { chapter, quests, steps, questById, stepById }
}

function loadWisehallTextIndex(mainDb, sectionKeys) {
  const map = new Map()
  if (!sectionKeys.length || !mainDb) return map
  const db = openDb(mainDb, '基准库')
  try {
    const rows = db.prepare(`SELECT section_key, content FROM wisehall_sections WHERE section_key IN (${sectionKeys.map(() => '?').join(',')})`).all(...sectionKeys)
    for (const row of rows) map.set(row.section_key, row.content || '')
  } finally { db.close() }
  return map
}

function loadQuestTextIndex(questDb, stepKeys) {
  const map = new Map()
  if (!stepKeys.length) return map
  const db = openDb(questDb, '旅记正文库')
  try {
    const rows = db.prepare(`SELECT step_key, description, lines_json FROM quest_steps WHERE step_key IN (${stepKeys.map(() => '?').join(',')})`).all(...stepKeys)
    for (const row of rows) map.set(row.step_key, stepPlainText(row))
  } finally { db.close() }
  return map
}

/** 混合数据校验：日月全事用 sectionKey，旅记用 stepKey */
function validateMixed(data, { mainDb, questDb }) {
  const wiseKeys = [...new Set((data.dossiers || []).flatMap(d => (d.claims || []).map(c => c.source?.sectionKey)).filter(Boolean))]
  const questKeys = [...new Set((data.dossiers || []).flatMap(d => (d.claims || []).map(c => c.source?.stepKey)).filter(Boolean))]
  const wise = loadWisehallTextIndex(mainDb, wiseKeys)
  const quest = loadQuestTextIndex(questDb, questKeys)
  return validateLoreData(data, {
    checkQuote: (key, quote) => {
      if (wise.has(key)) return matchLoreQuote(wise.get(key), quote).ok
      if (quest.has(key)) return matchLoreQuote(quest.get(key), quote).ok
      return false
    },
  })
}

function resolveConfig(args) {
  const provider = String(args.provider || 'deepseek')
  const preset = PROVIDER_DEFAULTS[provider] || PROVIDER_DEFAULTS.custom
  return {
    provider,
    baseUrl: String(args['base-url'] || preset.baseUrl || ''),
    model: String(args.model || preset.model || ''),
    apiKey: String(args['api-key'] || (provider === 'chatgpt' ? process.env.OPENAI_API_KEY : '') || process.env.DEEPSEEK_API_KEY || ''),
    temperature: Number(args.temperature ?? 0.2),
    maxTokens: Number(args['max-tokens'] || 20000),
  }
}

async function requestDossiers(config, prompt) {
  const result = await chatOnce({
    provider: config.provider,
    baseUrl: config.baseUrl,
    apiKey: config.apiKey,
    model: config.model,
    temperature: config.temperature,
    reasoningEffort: config.provider === 'deepseek' ? 'none' : undefined,
    maxTokens: config.maxTokens || 20000,
    messages: [
      { role: 'system', content: prompt.system },
      { role: 'user', content: prompt.user },
    ],
  })
  if (!result.ok) throw new Error(`API 调用失败：${result.error}`)
  const parsed = parseQuestJson(result.content)
  if (!parsed) throw new Error('模型输出不是可解析的 JSON：' + String(result.content || '').slice(0, 200))
  return parsed
}

function printList(db) {
  const rows = db.prepare('SELECT type, COUNT(*) c, SUM(char_count) chars FROM quest_chapters GROUP BY type ORDER BY c DESC').all()
  console.log('[quest-lore] 章节类型：')
  for (const row of rows) console.log(`  ${row.type}: ${row.c} 章 / ${row.chars} 字`)
  console.log('\n示例（aq）：')
  for (const row of db.prepare("SELECT id, chapter_num, title, char_count FROM quest_chapters WHERE type='aq' ORDER BY id LIMIT 12").all()) {
    console.log(`  ${row.id}  ${row.chapter_num || ''} ${row.title}  (${row.char_count} 字)`)
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(0, 12).join('\n'))
    return 0
  }
  const questDbPath = String(args['quest-db'] || DEFAULT_QUEST_DB)
  const mainDbPath = String(args['main-db'] || DEFAULT_MAIN_DB)
  const db = openDb(questDbPath, '旅记正文库')
  try {
    if (args.list) { printList(db); return 0 }
    if (!argList(args.chapter).length && !String(args.type || '').trim() && args.all !== true) {
      throw new Error('请用 --chapter=1003 或 --type=aq / --type=lq 指定章节；确认要全量时加 --all')
    }
    let existingData = null
    const dataPath = path.resolve(String(args.data || DEFAULT_DATA))
    if (fs.existsSync(dataPath)) existingData = readJson(dataPath)
    let chapters = listChapters(db, args)
    if (!chapters.length) throw new Error('没有匹配的章节：用 --chapter=1003 或 --type=aq / --type=lq 指定')
    if (args.missing) {
      const covered = coveredQuestChapterIds(existingData)
      const requested = chapters.length
      chapters = filterMissingQuestChapters(chapters, existingData)
      console.log(`[quest-lore] 认知层已覆盖 ${covered.size} 章；本次待补 ${chapters.length}/${requested} 章`)
      if (!chapters.length) {
        console.log('[quest-lore] 没有需要补的章节')
        return 0
      }
    }
    const config = resolveConfig(args)
    if (!args['dry-run']) {
      if (!config.apiKey) throw new Error('缺少 API Key：用 --api-key 或环境变量 DEEPSEEK_API_KEY / OPENAI_API_KEY')
      if (!config.baseUrl) throw new Error('缺少 API 地址：自定义供应商需要 --base-url')
      if (!config.model) throw new Error('缺少模型名：用 --model 指定')
    }
    const report = { generatedAt: new Date().toISOString(), chapters: [], droppedClaims: [], quoteFails: [], errors: [] }
    const generated = []
    for (const chapter of chapters) {
      const { quests, steps, questById, stepById } = loadChapter(db, chapter.id)
      if (!steps.length) { console.log(`[quest-lore] ${chapter.id} 无正文，跳过`); continue }
      const prompt = buildQuestPrompt({ chapter, quests, steps })
      const chars = steps.reduce((sum, step) => sum + stepPlainText(step).length, 0)
      console.log(`[quest-lore] ${chapter.id} ${chapter.chapter_num || ''}《${chapter.title}》 ${steps.length} 步 / ${chars} 字 / prompt ${prompt.user.length} 字符`)
      if (args['dry-run']) continue
      let parsed
      try {
        parsed = await requestDossiers(config, prompt)
      } catch (error) {
        report.errors.push({ chapterId: chapter.id, error: error.message })
        console.error('  ! ' + error.message)
        continue
      }
      const ctx = { chapter, questById, stepById }
      const normalized = (parsed.dossiers || []).map((raw, index) => normalizeQuestDossier(raw, ctx, index)).filter(Boolean)
      const fails = checkQuestQuotes(normalized, stepById)
      const failSet = new Set(fails.map(fail => `${fail.dossierId}/${fail.claimId}`))
      for (const dossier of normalized) {
        const before = dossier.claims.length
        dossier.claims = dossier.claims.filter(claim => !failSet.has(`${dossier.id}/${claim.id}`))
        if (before !== dossier.claims.length) report.droppedClaims.push({ dossierId: dossier.id, dropped: before - dossier.claims.length, reason: '引文未精确匹配' })
        // 生成内容比人工种子更严格：带有激进/因果/存疑升级/说话人无据警告的 claim 直接丢弃
        const beforeAudit = dossier.claims.length
        dossier.claims = dossier.claims.filter(claim => {
          const warnings = auditLoreClaim(claim)
          const step = stepById.get(claim.source?.stepKey)
          const attribution = step ? auditQuestClaim(claim, step) : ['step 不存在']
          return warnings.length === 0 && attribution.length === 0
        })
        if (beforeAudit !== dossier.claims.length) {
          report.droppedClaims.push({ dossierId: dossier.id, dropped: beforeAudit - dossier.claims.length, reason: '措辞/归因审计未通过（激进、因果、存疑升级或说话人无据）' })
        }
      }
      for (const fail of fails) report.quoteFails.push({ ...fail, chapterId: chapter.id })
      const kept = normalized.filter(dossier => dossier.claims.length >= 3)
      for (const dossier of normalized) if (dossier.claims.length < 3) report.droppedClaims.push({ dossierId: dossier.id, dropped: dossier.claims.length, reason: '有效主张不足 3 条' })
      generated.push(...kept)
      report.chapters.push({ chapterId: chapter.id, title: chapter.title, dossiers: kept.length, steps: steps.length, chars })
      await new Promise(resolve => setTimeout(resolve, Number(args.delay ?? 300)))
    }
    if (args['dry-run']) return 0
    const existing = args['no-merge'] ? [] : (existingData?.dossiers || [])
    const { merged, added, skipped } = mergeDossiers(existing, generated)
    const data = {
      version: Number(existingData?.version || 1),
      updatedAt: today(),
      asOf: String(args['as-of'] || existingData?.asOf || `${today()}（版本信息待补充）`),
      note: existingData?.note || '认知层索引：日月全事整理 + 旅记任务一手台词；不是官方设定集，生成条目一律 draft。',
      dossiers: merged,
    }
    const result = validateMixed(data, { mainDb: mainDbPath, questDb: questDbPath })
    report.validation = { ok: result.ok, errors: result.errors, warnings: result.warnings, stats: summarizeLoreData(data) }
    const outPath = path.resolve(String(args.out || (args.write ? DEFAULT_DATA : DEFAULT_OUT)))
    if (args.write && !args.out && !result.ok) throw new Error('校验未通过，拒绝写回 src 数据；先修错误或用 --out 写候选文件')
    writeJson(outPath, data)
    const reportPath = outPath.replace(/\.json$/i, '') + '.report.json'
    writeJson(reportPath, report)
    console.log(`[quest-lore] 新增 ${added.length} 条 / 跳过 ${skipped.length} 条 / 丢弃 claim ${report.droppedClaims.reduce((sum, item) => sum + item.dropped, 0)} 条`)
    console.log(`[quest-lore] 写入 ${outPath}；报告 ${reportPath}`)
    if (!result.ok) {
      for (const error of result.errors.slice(0, 20)) console.error('  - ' + error)
      return 1
    }
    console.log(`[quest-lore] 校验通过：${result.stats.dossiers} 条 / ${result.stats.claims} 主张（旅记 ${result.stats.bySource.quest} 条）`)
    return 0
  } finally {
    db.close()
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().then(code => process.exit(code)).catch(error => {
    console.error('[quest-lore] ' + error.message)
    process.exit(1)
  })
}
