#!/usr/bin/env node
// ── 认知层生成 / 校验管线 ─────────────────────────────────────────────
// 用法：
//   node scripts/build-lore-index.mjs --validate
//   node scripts/build-lore-index.mjs --dry-run --page=basiclore/descenders
//   DEEPSEEK_API_KEY=... node scripts/build-lore-index.mjs --page=teyvathis --out=.tmp/lore-candidates.json
//   ... --merge --write        # 显式写回 src/data/lore/dossiers.json
//
// 设计原则：模型只负责「读原文 → 提主张」，引文必须逐字匹配；不匹配的 claim 直接丢弃，
// 生成内容一律 draft，绝不自动 reviewed。默认只写候选文件，不碰 src 数据。

import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  buildGenerationPrompt,
  checkDossierQuotes,
  mergeDossiers,
  normalizeDossier,
  packSections,
  parseJsonObject,
} from './lib/lore-pipeline.mjs'
import { matchLoreQuote, summarizeLoreData, validateLoreData } from '../src/utils/loreIndex.mjs'
import { stepPlainText } from './lib/quest-lore.mjs'

const require = createRequire(import.meta.url)
const { chatOnce } = require('../electron/ai-client.js')

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_DB = path.join(os.homedir(), 'Files', 'GenshinWikiData', 'silvermoon_terminal.db')
const DEFAULT_DATA = path.join(ROOT, 'src', 'data', 'lore', 'dossiers.json')
const DEFAULT_QUEST_DB = path.join(os.homedir(), 'Files', 'GenshinWikiData', 'quest.db')
const DEFAULT_OUT = path.join(ROOT, '.tmp', 'lore-candidates.json')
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

function ensureDir(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function writeJson(file, value) {
  ensureDir(file)
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8')
}

function today() {
  return new Date().toISOString().slice(0, 10)
}

function loadSource(dbPath, pageKeys) {
  let DatabaseSync
  try { ({ DatabaseSync } = require('node:sqlite')) } catch (error) {
    throw new Error('当前 Node 不支持 node:sqlite（需要 Node 22.5+）: ' + error.message)
  }
  if (!fs.existsSync(dbPath)) throw new Error(`数据库不存在：${dbPath}（用 --db 指定）`)
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    const pages = pageKeys.length
      ? db.prepare(`SELECT page_key, title, module FROM wisehall_pages WHERE page_key IN (${pageKeys.map(() => '?').join(',')})`).all(...pageKeys)
      : db.prepare("SELECT page_key, title, module FROM wisehall_pages WHERE module = 'basiclore' ORDER BY order_index").all()
    const pageMap = new Map(pages.map(page => [page.page_key, page]))
    const ordered = pageKeys.length ? pageKeys.map(key => pageMap.get(key)).filter(Boolean) : pages
    const sectionIndex = {}
    const sourcePages = []
    for (const page of ordered) {
      const rows = db.prepare('SELECT section_key, title, content FROM wisehall_sections WHERE page_key = ? ORDER BY sort_order').all(page.page_key)
      const sections = rows
        .map(row => ({
          sectionKey: row.section_key,
          title: row.title || '',
          content: String(row.content || ''),
        }))
        .filter(section => section.content.trim())
      for (const section of sections) {
        sectionIndex[section.sectionKey] = {
          pageKey: page.page_key,
          pageTitle: page.title,
          sectionTitle: section.title,
          content: section.content,
        }
      }
      sourcePages.push({ pageKey: page.page_key, pageTitle: page.title, sections })
    }
    return { sourcePages, sectionIndex, dbPath }
  } finally {
    db.close()
  }
}

function loadQuestTextIndex(questDbPath, stepKeys) {
  const map = new Map()
  if (!stepKeys.length) return map
  let DatabaseSync
  try { ({ DatabaseSync } = require('node:sqlite')) } catch (error) {
    throw new Error('当前 Node 不支持 node:sqlite（需要 Node 22.5+）: ' + error.message)
  }
  if (!fs.existsSync(questDbPath)) throw new Error(`旅记正文库不存在：${questDbPath}（用 --quest-db 指定）`)
  const db = new DatabaseSync(questDbPath, { readOnly: true })
  try {
    const rows = db.prepare(`SELECT step_key, description, lines_json FROM quest_steps WHERE step_key IN (${stepKeys.map(() => '?').join(',')})`).all(...stepKeys)
    for (const row of rows) map.set(row.step_key, stepPlainText(row))
  } finally { db.close() }
  return map
}

function validateData(data, sourceIndex, questIndex = new Map()) {
  return validateLoreData(data, {
    checkQuote: (key, quote) => {
      const section = sourceIndex[key]
      if (section) return matchLoreQuote(section.content, quote).ok
      const questText = questIndex.get(key)
      if (questText) return matchLoreQuote(questText, quote).ok
      return false
    },
  })
}

function resolveConfig(args) {
  const provider = String(args.provider || 'deepseek')
  const preset = PROVIDER_DEFAULTS[provider] || PROVIDER_DEFAULTS.custom
  const baseUrl = String(args['base-url'] || preset.baseUrl || '')
  const model = String(args.model || preset.model || '')
  const apiKey = String(args['api-key'] || (provider === 'chatgpt' ? process.env.OPENAI_API_KEY : '') || process.env.DEEPSEEK_API_KEY || '')
  return { provider, baseUrl, model, apiKey, temperature: Number(args.temperature ?? 0.2) }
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
  const parsed = parseJsonObject(result.content)
  if (!parsed) throw new Error('模型输出不是可解析的 JSON：' + String(result.content || '').slice(0, 200))
  return parsed
}

async function runValidate(args, sourceIndex) {
  const dataPath = path.resolve(String(args.data || DEFAULT_DATA))
  const data = readJson(dataPath)
  const questKeys = [...new Set((data.dossiers || []).flatMap(dossier => (dossier.claims || []).map(claim => claim.source?.stepKey)).filter(Boolean))]
  const questIndex = loadQuestTextIndex(String(args['quest-db'] || DEFAULT_QUEST_DB), questKeys)
  const result = validateData(data, sourceIndex, questIndex)
  const stats = summarizeLoreData(data)
  console.log(`[lore] ${dataPath}`)
  console.log(`[lore] ${stats.dossiers} 条 / ${stats.claims} 主张；reviewed ${stats.reviewed} / draft ${stats.draft}`)
  console.log(`[lore] 置信度 ${JSON.stringify(stats.byConfidence)}`)
  if (result.errors.length) {
    console.error(`[lore] ${result.errors.length} 个错误：`)
    for (const error of result.errors.slice(0, 40)) console.error('  - ' + error)
    if (result.errors.length > 40) console.error(`  … 另有 ${result.errors.length - 40} 条`)
  }
  if (result.warnings.length) {
    console.warn(`[lore] ${result.warnings.length} 个警告：`)
    for (const warning of result.warnings.slice(0, 20)) console.warn('  - ' + warning)
  }
  console.log(result.ok ? '[lore] 校验通过' : '[lore] 校验失败')
  return result.ok ? 0 : 1
}

function printDryRun(page, chunks) {
  console.log(`\n[lore] ${page.pageTitle}（${page.pageKey}）`)
  for (const [index, chunk] of chunks.entries()) {
    const chars = chunk.sections.reduce((sum, section) => sum + section.content.length, 0)
    const prompt = buildGenerationPrompt({ pageTitle: page.pageTitle, pageKey: page.pageKey, sections: chunk.sections })
    console.log(`  chunk ${index + 1}: ${chunk.sections.length} 节 / ${chars} 字符 / prompt ${prompt.system.length + prompt.user.length} 字符${chunk.oversized ? ' [超限]' : ''}`)
    console.log('    sectionKeys: ' + chunk.sections.map(section => section.sectionKey).join(', '))
  }
}

async function runGenerate(args, config, existingData) {
  if (!args['dry-run'] && !config.apiKey) {
    throw new Error('缺少 API Key：用 --api-key 或环境变量 DEEPSEEK_API_KEY / OPENAI_API_KEY（也可用 --provider=custom + --base-url）')
  }
  if (!args['dry-run'] && !config.baseUrl) throw new Error('缺少 API 地址：自定义供应商需要 --base-url')
  if (!args['dry-run'] && !config.model) throw new Error('缺少模型名：用 --model 指定')
  const maxChars = Number(args['max-chars'] || 24000)
  const delay = Number(args.delay ?? 350)
  const pageKeys = argList(args.page)
  const source = loadSource(String(args.db || DEFAULT_DB), pageKeys)
  const sourceIndex = source.sectionIndex
  const pages = source.sourcePages.filter(page => page.sections.length)
  if (!pages.length) throw new Error('没有可用的源章节（检查 --page / 数据库）')

  const report = {
    generatedAt: new Date().toISOString(),
    provider: config.provider,
    model: config.model,
    pages: [],
    droppedClaims: [],
    quoteFails: [],
    errors: [],
    skippedExisting: [],
  }
  const generated = []
  for (const page of pages) {
    if (args['dry-run']) { printDryRun(page, packSections(page.sections, maxChars)); continue }
    const chunks = packSections(page.sections, maxChars)
    for (const [chunkIndex, chunk] of chunks.entries()) {
      const prompt = buildGenerationPrompt({ pageTitle: page.pageTitle, pageKey: page.pageKey, sections: chunk.sections })
      console.log(`[lore] 生成 ${page.pageKey} chunk ${chunkIndex + 1}/${chunks.length}（${chunk.sections.length} 节，${prompt.user.length} 字符）…`)
      let parsed
      try {
        parsed = await requestDossiers(config, prompt)
      } catch (error) {
        report.errors.push({ pageKey: page.pageKey, chunk: chunkIndex + 1, error: error.message })
        console.error('  ! ' + error.message)
        continue
      }
      const normalized = (parsed.dossiers || [])
        .map((raw, index) => normalizeDossier(raw, sourceIndex, index))
        .filter(Boolean)
      // 只保留本节出现过的 sectionKey，避免模型跨页引用
      const allowed = new Set(chunk.sections.map(section => section.sectionKey))
      for (const dossier of normalized) {
        dossier.claims = dossier.claims.filter(claim => allowed.has(claim.source.sectionKey))
        dossier.related = dossier.related.filter(id => id !== dossier.id)
      }
      const quoteFails = checkDossierQuotes(normalized, sourceIndex)
      const failKey = new Set(quoteFails.map(fail => `${fail.dossierId}/${fail.claimId}`))
      for (const dossier of normalized) {
        const before = dossier.claims.length
        dossier.claims = dossier.claims.filter(claim => !failKey.has(`${dossier.id}/${claim.id}`))
        if (dossier.claims.length !== before) {
          report.droppedClaims.push({ dossierId: dossier.id, dropped: before - dossier.claims.length, reason: '引文未精确匹配' })
        }
      }
      for (const fail of quoteFails) report.quoteFails.push(fail)
      const kept = normalized.filter(dossier => dossier.claims.length >= 2)
      for (const dossier of normalized) {
        if (dossier.claims.length < 2) report.droppedClaims.push({ dossierId: dossier.id, dropped: dossier.claims.length, reason: '有效主张不足 2 条，整条丢弃' })
      }
      generated.push(...kept)
      report.pages.push({ pageKey: page.pageKey, chunk: chunkIndex + 1, dossiers: kept.length, sections: chunk.sections.map(section => section.sectionKey) })
      if (delay > 0 && chunkIndex < chunks.length - 1) await new Promise(resolve => setTimeout(resolve, delay))
    }
  }
  if (args['dry-run']) return 0

  const existing = args['no-merge'] ? [] : (existingData?.dossiers || [])
  const { merged, added, skipped } = mergeDossiers(existing, generated)
  report.skippedExisting = skipped
  const data = {
    version: Number(existingData?.version || 1),
    updatedAt: today(),
    asOf: String(args['as-of'] || existingData?.asOf || `${today()}（版本信息待补充）`),
    note: existingData?.note || '由脚本从本地文本整理的认知层索引；不是官方设定集。生成条目一律 draft，需人工复核。',
    dossiers: merged,
  }
  // 合并后会包含其它页面的已有条目；校验引文时必须把这些页面的原文也加载进来
  const allPageKeys = [...new Set(merged.flatMap(dossier => (dossier.claims || []).map(claim => claim.source?.pageKey)).filter(Boolean))]
  const fullSource = allPageKeys.length ? loadSource(String(args.db || DEFAULT_DB), allPageKeys) : { sectionIndex }
  const questKeys = [...new Set(merged.flatMap(dossier => (dossier.claims || []).map(claim => claim.source?.stepKey)).filter(Boolean))]
  const questIndex = loadQuestTextIndex(String(args['quest-db'] || DEFAULT_QUEST_DB), questKeys)
  const result = validateData(data, fullSource.sectionIndex, questIndex)
  report.validation = { ok: result.ok, errors: result.errors, warnings: result.warnings, stats: summarizeLoreData(data) }
  const outPath = path.resolve(String(args.out || (args.write ? DEFAULT_DATA : DEFAULT_OUT)))
  if (args.write && !args.out) {
    if (!result.ok) throw new Error('校验未通过，拒绝写回 src 数据；先修错误或用 --out 写候选文件')
  }
  writeJson(outPath, data)
  const reportPath = outPath.replace(/\.json$/i, '') + '.report.json'
  writeJson(reportPath, report)
  console.log(`[lore] 新增 ${added.length} 条，跳过已存在 ${skipped.length} 条，丢弃 claim ${report.droppedClaims.reduce((sum, item) => sum + item.dropped, 0)} 条`)
  console.log(`[lore] 写入 ${outPath}`)
  console.log(`[lore] 报告 ${reportPath}`)
  if (!result.ok) {
    console.error(`[lore] 输出校验失败（${result.errors.length} 个错误），这是候选文件，不要直接当 reviewed 用`)
    for (const error of result.errors.slice(0, 20)) console.error('  - ' + error)
    return 1
  }
  console.log(`[lore] 输出校验通过：${result.stats.dossiers} 条 / ${result.stats.claims} 主张`)
  return 0
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(0, 12).join('\n'))
    return 0
  }
  const dbPath = String(args.db || DEFAULT_DB)
  const dataPath = path.resolve(String(args.data || DEFAULT_DATA))
  if (args.validate) {
    const data = readJson(dataPath)
    const pageKeys = [...new Set((data.dossiers || []).flatMap(dossier => (dossier.claims || []).map(claim => claim.source?.pageKey)).filter(Boolean))]
    const source = loadSource(dbPath, pageKeys)
    return runValidate(args, source.sectionIndex)
  }
  let existingData = null
  if (fs.existsSync(dataPath)) existingData = readJson(dataPath)
  const config = resolveConfig(args)
  return runGenerate(args, config, existingData)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().then(code => process.exit(code)).catch(error => {
    console.error('[lore] ' + error.message)
    process.exit(1)
  })
}
