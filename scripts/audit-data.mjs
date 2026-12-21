#!/usr/bin/env node
/**
 * audit-data.mjs — 版本数据更新审计
 *
 * 读取 scripts/data-update-manifest.json，检查每个数据域的产物是否存在、
 * 关键计数是否低于基线、基准库版本是否与清单一致，并给出人工/派生域的提醒。
 *
 * 用法：
 *   npm run audit:data
 *   npm run audit:data -- --json
 *   npm run audit:data -- --strict        # 警告也返回非零
 *   npm run audit:data -- --only=voices,relations --verbose
 *
 * 设计原则：
 *   - 只读，不抓取、不写库、不修改任何数据；
 *   - 计数只做“不得低于上次基线”的回归检查，不判断内容是否正确；
 *   - 人工域不伪装成通过，单独标 manual/derived，提醒发布前抽查。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildCharacterRelationGraph,
  extractAboutTarget,
  resolveCharacterName,
} from '../src/utils/characterRelations.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const MANIFEST_PATH = path.join(ROOT, 'scripts', 'data-update-manifest.json')
const NOISE_TARGETS = new Set(['我们', '自己', '神之眼'])

const argv = process.argv.slice(2)
const options = {
  json: argv.includes('--json'),
  strict: argv.includes('--strict'),
  verbose: argv.includes('--verbose'),
  only: null,
}
for (const arg of argv) {
  if (arg.startsWith('--only=')) {
    options.only = new Set(arg.slice('--only='.length).split(',').map(s => s.trim()).filter(Boolean))
  }
}

const jsonCache = new Map()
const manifest = readJson(MANIFEST_PATH)

function readJson(file) {
  const text = fs.readFileSync(file, 'utf8')
  return JSON.parse(text.replace(/^\uFEFF/, ''))
}

function loadArtifact(relativePath) {
  if (!jsonCache.has(relativePath)) {
    jsonCache.set(relativePath, readJson(path.join(ROOT, relativePath)))
  }
  return jsonCache.get(relativePath)
}

function readPath(object, dotted) {
  return String(dotted).split('.').reduce((value, key) => {
    if (value == null) return undefined
    if (key === 'length' && (Array.isArray(value) || typeof value === 'string')) return value.length
    return value[key]
  }, object)
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return '—'
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${bytes} B`
}

function addMetric(metrics, label, value) {
  metrics.push({ label, value: String(value) })
}

function addMessage(messages, level, text) {
  messages.push({ level, text })
}

/** 检查清单里写的命令是否真的存在，避免版本更新时照着一份失效命令操作。 */
function validateCommands(domain, messages) {
  const pkg = loadArtifact('package.json')
  for (const command of domain.commands || []) {
    const npm = command.match(/^npm run ([^\s]+)/)
    if (npm) {
      if (!pkg.scripts?.[npm[1]]) addMessage(messages, 'fail', `命令不存在：${command}`)
      continue
    }
    const node = command.match(/^node (scripts\/[^\s]+)/)
    if (node && !fs.existsSync(path.join(ROOT, node[1]))) {
      addMessage(messages, 'fail', `脚本不存在：${command}`)
    }
  }
}

function checkSeedHeader(domain, check, artifactPath, metrics, messages) {
  const stat = fs.statSync(artifactPath)
  if (stat.size < (check.minBytes || 0)) {
    addMessage(messages, 'fail', `种子文件过小：${formatBytes(stat.size)} < ${formatBytes(check.minBytes)}`)
  }
  const head = fs.readFileSync(artifactPath, 'utf8').slice(0, 4096)
  const version = head.match(/--\s*数据版本:\s*([^\r\n]+)/)?.[1]?.trim()
  const exported = head.match(/导出于\s*([^）\r\n]+)/)?.[1]?.trim()
  if (!version) {
    addMessage(messages, 'fail', '缺少「-- 数据版本」头，无法确认快照版本')
  } else {
    addMetric(metrics, '数据版本', version)
    if (manifest.gameVersion && !version.startsWith(manifest.gameVersion)) {
      addMessage(messages, 'warn', `种子版本 ${version} 与清单 gameVersion ${manifest.gameVersion} 不一致`)
    }
  }
  if (exported) addMetric(metrics, '导出日期', exported)
  addMetric(metrics, '文件大小', formatBytes(stat.size))
}

function checkJsonNumberMin(domain, check, artifactPath, metrics, messages) {
  const value = readPath(loadArtifact(domain.artifact), check.path)
  const label = check.label || check.path
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    addMessage(messages, 'fail', `${label} 不是数字（路径 ${check.path}）`)
    return
  }
  addMetric(metrics, label, value)
  if (value < check.min) {
    addMessage(messages, 'fail', `${label} ${value} 低于基线 ${check.min}`)
  }
}

function checkWisehall(domain, check, artifactPath, metrics, messages) {
  const data = loadArtifact(domain.artifact)
  const pages = Array.isArray(data.pages) ? data.pages : []
  const sections = pages.reduce((sum, page) => sum + (page.sections?.length || 0), 0)
  const cells = data.timeline?.cell_count ?? data.timeline?.rows?.reduce((sum, row) => sum + (row.cells?.length || 0), 0) ?? 0
  addMetric(metrics, '篇目', pages.length)
  addMetric(metrics, '章节', sections)
  addMetric(metrics, '时间线格', cells)
  if (pages.length < check.minPages) {
    addMessage(messages, 'fail', `篇目 ${pages.length} 低于基线 ${check.minPages}`)
  }
  if (sections < check.minSections) {
    addMessage(messages, 'fail', `章节 ${sections} 低于基线 ${check.minSections}`)
  }
  if (cells < check.minCells) {
    addMessage(messages, 'fail', `时间线 ${cells} 格低于基线 ${check.minCells}`)
  }
}

function checkLore(domain, check, artifactPath, metrics, messages) {
  const data = loadArtifact(domain.artifact)
  const dossiers = Array.isArray(data.dossiers) ? data.dossiers : []
  const claims = dossiers.reduce((sum, item) => sum + (item.claims?.length || 0), 0)
  const drafts = dossiers.filter(item => item.status === 'draft').length
  const reviewed = dossiers.filter(item => item.status === 'reviewed').length
  addMetric(metrics, '条目', dossiers.length)
  addMetric(metrics, '主张', claims)
  addMetric(metrics, '草稿/已复核', `${drafts} / ${reviewed}`)
  if (data.asOf) {
    addMetric(metrics, '时间范围', data.asOf)
    if (manifest.gameVersion && !String(data.asOf).includes(manifest.gameVersion)) {
      addMessage(messages, 'warn', `认知层 asOf 未包含清单版本 ${manifest.gameVersion}`)
    }
  }
  if (dossiers.length < check.minDossiers) {
    addMessage(messages, 'fail', `条目 ${dossiers.length} 低于基线 ${check.minDossiers}`)
  }
  if (claims < check.minClaims) {
    addMessage(messages, 'fail', `主张 ${claims} 低于基线 ${check.minClaims}`)
  }
  if (drafts > 0) {
    addMessage(messages, 'info', `仍有 ${drafts} 条自动草稿，发布前需按来源抽查引文与归因`)
  }
}

function checkRelations(domain, check, artifactPath, metrics, messages) {
  const seed = loadArtifact(domain.artifact)
  const characters = (seed.characters || []).map((character, index) => ({
    id: index + 1,
    name_zh: character.name,
  }))
  let voiceId = 0
  const voices = []
  for (let i = 0; i < (seed.characters || []).length; i += 1) {
    const character = seed.characters[i]
    for (const voice of character.voices || []) {
      voiceId += 1
      voices.push({
        ...voice,
        id: voiceId,
        character_id: i + 1,
        sort_order: voice.sort_order ?? voiceId,
      })
    }
  }

  const graph = buildCharacterRelationGraph({ characters, voices })
  const about = voices.filter(voice => String(voice.title || '').startsWith('关于')).length
  addMetric(metrics, '角色/关于语音', `${characters.length} / ${about}`)
  addMetric(metrics, '关系边/双向', `${graph.stats.edges} / ${graph.stats.mutualEdges}`)
  addMetric(metrics, '语音线索/孤立', `${graph.stats.voices} / ${graph.stats.isolated}`)

  if (graph.stats.edges < check.minEdges) {
    addMessage(messages, 'fail', `关系边 ${graph.stats.edges} 低于基线 ${check.minEdges}`)
  }
  if (graph.stats.mutualEdges < check.minMutual) {
    addMessage(messages, 'fail', `双向关系 ${graph.stats.mutualEdges} 低于基线 ${check.minMutual}`)
  }
  if (graph.stats.voices < check.minVoices) {
    addMessage(messages, 'fail', `语音线索 ${graph.stats.voices} 低于基线 ${check.minVoices}`)
  }

  const knownNames = new Set(characters.map(character => character.name_zh))
  const unresolved = new Map()
  for (const voice of voices) {
    if (!String(voice.title || '').startsWith('关于')) continue
    const raw = extractAboutTarget(voice.title)
    if (!raw || NOISE_TARGETS.has(raw)) continue
    if (resolveCharacterName(raw, knownNames)) continue
    unresolved.set(raw, (unresolved.get(raw) || 0) + 1)
  }
  const top = [...unresolved.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
  if (top.length) {
    addMetric(metrics, '未匹配候选', top.map(([name, count]) => `${name}×${count}`).join('、'))
  }
  if (unresolved.size) {
    addMessage(messages, 'info', `有 ${unresolved.size} 个「关于」对象未匹配到角色；若是新别名，补 CHARACTER_ALIASES`)
  }
}

const CHECKERS = {
  seedHeader: checkSeedHeader,
  jsonNumberMin: checkJsonNumberMin,
  wisehall: checkWisehall,
  lore: checkLore,
  relations: checkRelations,
}

function evaluate(domain) {
  const metrics = []
  const messages = []
  let level = 'ok'

  validateCommands(domain, messages)
  if (messages.some(message => message.level === 'fail')) level = 'fail'

  if (!domain.artifact) {
    if (level !== 'fail') level = domain.mode === 'derived' ? 'derived' : 'manual'
    if (domain.note) addMessage(messages, 'info', domain.note)
    return { ...domain, level, metrics, messages }
  }

  const artifactPath = path.join(ROOT, domain.artifact)
  if (!fs.existsSync(artifactPath)) {
    addMessage(messages, 'fail', `产物不存在：${domain.artifact}`)
    return { ...domain, level: 'fail', metrics, messages }
  }

  const stat = fs.statSync(artifactPath)
  if (!domain.checks?.length) addMetric(metrics, '文件大小', formatBytes(stat.size))

  for (const check of domain.checks || []) {
    const checker = CHECKERS[check.type]
    if (!checker) {
      addMessage(messages, 'fail', `未知检查类型：${check.type}`)
      continue
    }
    try {
      checker(domain, check, artifactPath, metrics, messages)
    } catch (error) {
      addMessage(messages, 'fail', `${domain.label} 检查失败：${error.message}`)
    }
  }

  for (const message of messages) {
    if (message.level === 'fail') level = 'fail'
    else if (message.level === 'warn' && level !== 'fail') level = 'warn'
  }
  if (domain.mode === 'manual' && level === 'ok') level = 'manual'
  if (domain.mode === 'derived' && level === 'ok') level = 'derived'
  return { ...domain, level, metrics, messages, artifactSize: stat.size }
}

const domains = (manifest.domains || []).filter(domain => !options.only || options.only.has(domain.id))
if (!domains.length) {
  console.error(`没有匹配的数据域：${options.only ? [...options.only].join(',') : '(空清单)'}`)
  process.exit(1)
}

const results = domains.map(evaluate)
const summary = {
  ok: results.filter(result => result.level === 'ok').length,
  warn: results.filter(result => result.level === 'warn').length,
  fail: results.filter(result => result.level === 'fail').length,
  manual: results.filter(result => result.level === 'manual').length,
  derived: results.filter(result => result.level === 'derived').length,
}

const ok = summary.fail === 0 && (!options.strict || summary.warn === 0)
const output = {
  ok,
  strict: options.strict,
  gameVersion: manifest.gameVersion,
  checkedAt: new Date().toISOString(),
  summary,
  domains: results,
}

if (options.json) {
  console.log(JSON.stringify(output, null, 2))
} else {
  console.log(`\n银月终端 · 数据更新审计  ${manifest.gameVersion ? `(游戏数据 ${manifest.gameVersion})` : ''}\n`)
  for (const result of results) {
    const tag = result.level.toUpperCase().padEnd(7)
    console.log(`[${tag}] ${result.label}  (${result.mode})`)
    if (result.artifact) console.log(`        产物  ${result.artifact}`)
    if (result.metrics.length) {
      console.log(`        指标  ${result.metrics.map(metric => `${metric.label}: ${metric.value}`).join(' · ')}`)
    }
    for (const message of result.messages) {
      const prefix = message.level === 'fail' ? '  × ' : message.level === 'warn' ? '  ! ' : '    '
      console.log(`${prefix}${message.text}`)
    }
    if (options.verbose && result.commands?.length) {
      console.log(`        命令  ${result.commands.join('  |  ')}`)
    }
    console.log('')
  }
  console.log(`汇总：通过 ${summary.ok} · 警告 ${summary.warn} · 失败 ${summary.fail} · 手工 ${summary.manual} · 派生 ${summary.derived}`)
  if (!ok) console.log('结论：存在失败项，先修复再打包。')
  else if (summary.warn) console.log('结论：可打包，但请逐条查看警告与手工域。')
  else console.log('结论：自动检查全部通过。')
}

if (!ok) process.exitCode = 1
