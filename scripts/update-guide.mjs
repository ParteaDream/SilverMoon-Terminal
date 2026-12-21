#!/usr/bin/env node
/**
 * update-guide.mjs — 版本数据更新向导
 *
 * 作用：把 data-update-manifest.json 的 12 个数据域、阶段顺序和 audit:data 的
 * 当前状态合成一张「下一步做什么」的操作面板。只读数据、只打印命令，
 * 不自动抓取、不自动改库。
 *
 * 用法：
 *   npm run update:guide
 *   npm run update:guide -- --next
 *   npm run update:guide -- --domain=lore
 *   npm run update:guide -- --write
 *   npm run update:guide -- --set-version=7.3
 *   npm run update:guide -- --json
 */

import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const MANIFEST_PATH = path.join(ROOT, 'scripts', 'data-update-manifest.json')
const AUDIT_PATH = path.join(ROOT, 'scripts', 'audit-data.mjs')
const STATE_PATH = path.join(ROOT, '.data-update-state.json')
const argv = process.argv.slice(2)

const has = flag => argv.includes(flag)
const valueOf = prefix => argv.find(arg => arg.startsWith(`${prefix}=`))?.slice(prefix.length + 1)
const jsonMode = has('--json')
const help = has('--help') || has('-h')
const nextOnly = has('--next')
const write = has('--write')
const verbose = has('--verbose')

function printHelp() {
  console.log(`
银月终端 · 数据更新向导

  npm run update:guide                  查看全部数据域状态与下一步
  npm run update:guide -- --next        只看下一步该做什么
  npm run update:guide -- --domain=lore 查看单个数据域的命令与验收
  npm run update:guide -- --write       生成 doc/版本更新-<版本>-清单.md
  npm run update:guide -- --set-version=7.3
                                        开始 7.3 更新，并重置本次进度
  npm run update:guide -- --done=baseline
                                        标记一个域完成，支持逗号分隔
  npm run update:guide -- --reset       清空本次进度
  npm run update:guide -- --json        机器可读输出（不加 npm 前缀）
  npm run update:guide -- --verbose     显示命令与全部审计消息

说明：
  · ✓ 只表示产物计数没有回退，不代表已经包含新版本内容；
  · 半自动 / 手工域必须按备注人工确认；
  · 进度记录在 .data-update-state.json（本地文件，不进仓库）；
  · 向导不会自动执行爬虫或改数据库，只给出可复制的命令。
`)
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
}

function readState() {
  try {
    return readJson(STATE_PATH)
  } catch {
    return null
  }
}

function writeState(value) {
  fs.writeFileSync(STATE_PATH, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

function nowIso() {
  return new Date().toISOString()
}

function formatTime(value) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN')
}

function loadManifest() {
  try {
    return readJson(MANIFEST_PATH)
  } catch (error) {
    console.error(`读取清单失败：${error.message}`)
    process.exit(1)
  }
}

function today() {
  const now = new Date()
  const pad = value => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

const manifest = loadManifest()
let state = readState()

if (help) {
  printHelp()
  process.exit(0)
}

if (has('--reset') && !valueOf('--set-version')) {
  fs.rmSync(STATE_PATH, { force: true })
  state = null
  const output = { ok: true, action: 'reset', gameVersion: manifest.gameVersion }
  if (jsonMode) console.log(JSON.stringify(output, null, 2))
  else console.log('已清空本次版本更新进度。')
  process.exit(0)
}

const requestedVersion = valueOf('--set-version')
if (requestedVersion) {
  if (!/^\d+\.\d+$/.test(requestedVersion)) {
    console.error(`版本号格式应为 x.y，例如 7.3；收到：${requestedVersion}`)
    process.exit(1)
  }
  if (state?.gameVersion === requestedVersion && !has('--reset')) {
    console.log(`本次版本 ${requestedVersion} 已有进度。要重来请加 --reset。`)
    process.exit(0)
  }
  const previous = manifest.gameVersion
  manifest.gameVersion = requestedVersion
  manifest.updatedAt = today()
  fs.writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  state = { gameVersion: requestedVersion, startedAt: nowIso(), done: {} }
  writeState(state)
  const output = { ok: true, action: 'set-version', previous, gameVersion: requestedVersion, updatedAt: manifest.updatedAt }
  if (jsonMode) console.log(JSON.stringify(output, null, 2))
  else {
    console.log(`清单版本：${previous} → ${requestedVersion}`)
    console.log(`更新时间：${manifest.updatedAt}`)
    console.log('已重置本次进度。下一步：npm run update:guide -- --next')
    console.log('如果 seed 还是旧版本，audit:data 会给出「版本不一致」警告——这是预期提示，不是脚本错误。')
  }
  process.exit(0)
}

function runAudit() {
  const result = spawnSync(process.execPath, [AUDIT_PATH, '--json'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
  const stdout = (result.stdout || '').trim()
  if (!stdout) {
    console.error('审计脚本没有输出。')
    if (result.stderr) console.error(result.stderr.trim())
    process.exit(1)
  }
  try {
    return JSON.parse(stdout)
  } catch (error) {
    console.error(`审计输出不是合法 JSON：${error.message}`)
    console.error(stdout.slice(0, 1200))
    process.exit(1)
  }
}

const audit = runAudit()
const results = new Map((audit.domains || []).map(domain => [domain.id, domain]))
const manifestDomains = manifest.domains || []
const workflow = manifest.workflow?.length
  ? manifest.workflow
  : [{ id: 'all', title: '全部数据域', domains: manifestDomains.map(domain => domain.id) }]
const gates = manifest.gates || []

const CHECK_LABEL = {
  seedHeader: '种子版本头',
  jsonNumberMin: 'JSON 计数',
  wisehall: '智慧宫结构',
  lore: '认知层引文',
  relations: '关系图',
}

const MODE_LABEL = {
  auto: '自动',
  semi: '半自动',
  manual: '手工',
  derived: '派生',
}

const STATUS = {
  ok: { icon: '✓', label: '计数达标', rank: 0 },
  warn: { icon: '!', label: '需确认', rank: 1 },
  fail: { icon: '×', label: '阻塞', rank: 2 },
  manual: { icon: '○', label: '人工', rank: 3 },
  derived: { icon: '↻', label: '派生', rank: 4 },
}

function statusOf(domain) {
  const result = results.get(domain.id)
  return STATUS[result?.level] || STATUS.warn
}

function isDone(id) {
  return Boolean(state && state.gameVersion === manifest.gameVersion && state.done?.[id])
}

function orderedDomains() {
  const ordered = workflow.flatMap(phase => (phase.domains || []).map(domainById).filter(Boolean))
  return [...new Map(ordered.map(domain => [domain.id, domain])).values()]
}

function pendingDomains() {
  return orderedDomains().filter(domain => !isDone(domain.id))
}

function metricLine(result, limit = 4) {
  const metrics = (result?.metrics || []).slice(0, limit).map(metric => `${metric.label}: ${metric.value}`)
  return metrics.join(' · ') || '无自动指标'
}

function domainCommands(domain) {
  return domain.commands?.length ? domain.commands : []
}

function domainById(id) {
  return manifestDomains.find(domain => domain.id === id)
}

function resultById(id) {
  return results.get(id)
}

function printDomainBrief(domain) {
  const result = resultById(domain.id)
  const status = statusOf(domain)
  console.log(`  [${status.icon}] ${domain.label}  ${domain.id} · ${MODE_LABEL[domain.mode] || domain.mode}${isDone(domain.id) ? ' · 已完成' : ''}`)
  console.log(`      ${metricLine(result)}`)
  if (status.icon === '×' || status.icon === '!') {
    const messages = (result?.messages || []).filter(message => message.level === 'fail' || message.level === 'warn')
    for (const message of messages) console.log(`      ${message.level === 'fail' ? '×' : '!'} ${message.text}`)
  }
  if (verbose) {
    if (domain.artifact) console.log(`      产物  ${domain.artifact}`)
    for (const command of domainCommands(domain)) console.log(`      命令  ${command}`)
    for (const message of result?.messages || []) {
      if (message.level === 'info') console.log(`      · ${message.text}`)
    }
  }
}

function printDetail(domain) {
  const result = resultById(domain.id)
  const status = statusOf(domain)
  console.log(`\n${domain.label}  (${domain.id})`)
  console.log('─'.repeat(56))
  console.log(`模式      ${MODE_LABEL[domain.mode] || domain.mode}`)
  console.log(`进度      ${isDone(domain.id) ? '已完成' : '未完成'}`)
  console.log(`上游      ${domain.source || '—'}`)
  console.log(`产物      ${domain.artifact || '无独立产物'}`)
  console.log(`当前      [${status.icon}] ${status.label}`)
  if (result?.metrics?.length) console.log(`指标      ${result.metrics.map(metric => `${metric.label}: ${metric.value}`).join(' · ')}`)
  if (domainCommands(domain).length) {
    console.log('\n命令：')
    for (const command of domainCommands(domain)) console.log(`  $ ${command}`)
  }
  if (domain.checks?.length) {
    console.log('\n验收检查：')
    for (const check of domain.checks) console.log(`  · ${CHECK_LABEL[check.type] || check.type}${check.label ? ` / ${check.label}` : ''}${check.min != null ? ` ≥ ${check.min}` : ''}`)
  }
  if (domain.note) console.log(`\n注意：${domain.note}`)
  if (result?.messages?.length) {
    console.log('\n审计：')
    for (const message of result.messages) {
      const mark = message.level === 'fail' ? '×' : message.level === 'warn' ? '!' : '·'
      console.log(`  ${mark} ${message.text}`)
    }
  }
  console.log('\n完整说明：doc/版本更新体系.md 第 5 节')
}

function actionableDomains() {
  const ordered = orderedDomains()
  const level = domain => resultById(domain.id)?.level || 'warn'
  const pending = pendingDomains()
  const failing = ordered.filter(domain => level(domain) === 'fail')
  return [...new Set([...failing, ...pending])]
}

function printAction(domain) {
  const status = statusOf(domain)
  console.log(`\n下一步  ${domain.label}  (${domain.id} · ${MODE_LABEL[domain.mode] || domain.mode})  [${status.icon}] ${status.label}`)
  if (domain.note) console.log(`  ${domain.note}`)
  for (const command of domainCommands(domain)) console.log(`  $ ${command}`)
  console.log(`  验收  $ npm run audit:data -- --only=${domain.id} --verbose`)
}

function printGates() {
  console.log('\n发布闸门：')
  for (const gate of gates) {
    console.log(`  ${gate.label}`)
    for (const command of gate.commands || []) console.log(`  $ ${command}`)
  }
}

function printStatus() {
  console.log(`\n银月终端 · 数据更新向导`)
  console.log(`清单版本 ${manifest.gameVersion || '未设置'} · 检查时间 ${formatTime(audit.checkedAt)}`)
  if (state?.gameVersion === manifest.gameVersion) {
    const done = orderedDomains().filter(domain => isDone(domain.id)).length
    console.log(`本次进度 ${done}/${orderedDomains().length} · 开始于 ${formatTime(state.startedAt)}`)
  } else {
    console.log('本次进度 未开始（先运行 npm run update:guide -- --set-version=7.3，按目标版本替换）')
  }
  console.log('✓ 只表示计数未回退，不代表已包含新版本内容；半自动/手工域仍需人工确认。\n')

  for (const phase of workflow) {
    console.log(phase.title)
    if (phase.detail) console.log(`  ${phase.detail}`)
    for (const id of phase.domains || []) {
      const domain = domainById(id)
      if (domain) printDomainBrief(domain)
    }
    if (phase.id === 'release' || phase.title?.includes('发布')) printGates()
    console.log('')
  }

  const summary = audit.summary || {}
  console.log(`汇总：通过 ${summary.ok ?? 0} · 警告 ${summary.warn ?? 0} · 失败 ${summary.fail ?? 0} · 手工 ${summary.manual ?? 0} · 派生 ${summary.derived ?? 0}`)
  if ((summary.fail || 0) > 0) console.log('结论：先处理阻塞项；strict 不应通过。')
  else if ((summary.warn || 0) > 0) console.log('结论：可继续，但警告项要在发布前清零。')
  else console.log('结论：自动检查通过；按阶段完成人工确认后再发布。')
}

function printNext() {
  if (!state || state.gameVersion !== manifest.gameVersion) {
    console.log(`\n银月终端 · 下一步（清单 ${manifest.gameVersion || '未设置'}）`)
    console.log('\n本次版本还没有进度记录。')
    console.log('先运行：npm run update:guide -- --set-version=7.3（按目标版本替换）')
    console.log('它会写入目标版本并重置本次进度，然后从基准库开始。')
    return
  }

  const actions = actionableDomains()
  console.log(`\n银月终端 · 下一步（清单 ${manifest.gameVersion || '未设置'}）`)
  if (!actions.length) {
    const warnings = (audit.domains || []).filter(domain => domain.level === 'warn')
    if (warnings.length) {
      console.log(`\n所有数据域都已标记完成，但仍有 ${warnings.length} 个审计警告：`)
      for (const warning of warnings) console.log(`  ! ${warning.label}：${(warning.messages || []).filter(message => message.level === 'warn').map(message => message.text).join('；')}`)
      console.log('发布前必须清零；用 --domain=<id> 查看细节。')
    }
    console.log('\n进入发布闸门。')
    printGates()
    return
  }
  for (const domain of actions.slice(0, 2)) printAction(domain)
  if (actions.length > 2) console.log(`\n还有 ${actions.length - 2} 个域待处理；运行 npm run update:guide 查看全表。`)
  console.log('\n完成一个域后：npm run update:guide -- --done=<id>')
}

function buildMarkdown() {
  const lines = [
    `# 数据更新清单 · ${manifest.gameVersion || '未设置'}`,
    '',
    `> 生成时间：${new Date().toLocaleString('zh-CN')}`,
    `> 状态来自 \`npm run audit:data\`；✓ 只表示计数未回退，不代表已包含新版本内容。`,
    `> 进度记录：${state?.gameVersion === manifest.gameVersion ? '已开始' : '未开始'}；勾选只存在本文件，不回写向导。`,
    '',
  ]
  for (const phase of workflow) {
    lines.push(`## ${phase.title}`, '')
    if (phase.detail) lines.push(phase.detail, '')
    for (const id of phase.domains || []) {
      const domain = domainById(id)
      if (!domain) continue
      const result = resultById(id)
      const status = statusOf(domain)
      const done = isDone(id) && status.icon !== '×'
      lines.push(`- [${done ? 'x' : ' '}] **${domain.label}** (\`${id}\` · ${MODE_LABEL[domain.mode] || domain.mode}) — 当前 ${status.icon} ${status.label}`)
      if (domain.source) lines.push(`  - 上游：${domain.source}`)
      lines.push(`  - 产物：${domain.artifact || '无独立产物'}`)
      if (result?.metrics?.length) lines.push(`  - 指标：${result.metrics.map(metric => `${metric.label} ${metric.value}`).join(' · ')}`)
      for (const command of domainCommands(domain)) lines.push(`  - 命令：\`${command}\``)
      if (domain.note) lines.push(`  - 注意：${domain.note}`)
      lines.push('')
    }
    if (phase.id === 'release' || phase.title?.includes('发布')) {
      lines.push('发布闸门：', '')
      for (const gate of gates) {
        lines.push(`- [ ] ${gate.label}`)
        for (const command of gate.commands || []) lines.push(`  - \`${command}\``)
      }
      lines.push('')
    }
  }
  return `${lines.join('\n')}\n`
}

const doneArg = valueOf('--done')
if (doneArg) {
  if (!state || state.gameVersion !== manifest.gameVersion) {
    console.error(`本次版本 ${manifest.gameVersion} 还没有进度记录。`)
    console.error(`先运行：npm run update:guide -- --set-version=${manifest.gameVersion}`)
    process.exit(1)
  }
  const ids = [...new Set(doneArg.split(',').map(item => item.trim()).filter(Boolean))]
  if (!ids.length) {
    console.error('--done 需要至少一个数据域 id，例如 --done=baseline。')
    process.exit(1)
  }
  const unknown = ids.filter(id => !domainById(id))
  if (unknown.length) {
    console.error(`没有这些数据域：${unknown.join(', ')}`)
    console.error(`可用：${manifestDomains.map(item => item.id).join(', ')}`)
    process.exit(1)
  }
  const blocked = ids.filter(id => resultById(id)?.level === 'fail')
  if (blocked.length) {
    console.error(`以下数据域审计失败，不能标记完成：${blocked.join(', ')}`)
    console.error('先修复 fail，或确认已接受风险后用 --done 只标记通过审计的域。')
    process.exit(1)
  }
  const warned = ids.filter(id => resultById(id)?.level === 'warn')
  state.done = state.done && typeof state.done === 'object' ? state.done : {}
  for (const id of ids) state.done[id] = nowIso()
  state.updatedAt = nowIso()
  writeState(state)
  const output = { ok: true, action: 'done', gameVersion: manifest.gameVersion, done: ids, warnings: warned }
  if (jsonMode) {
    console.log(JSON.stringify(output, null, 2))
    process.exit(0)
  }
  console.log(`已标记完成：${ids.join(', ')}`)
  if (warned.length) console.log(`注意：${warned.join(', ')} 仍有审计警告，发布前要清零。`)
  if (!write) {
    printNext()
    process.exit(0)
  }
}

if (write) {
  const file = path.join(ROOT, 'doc', `版本更新-${manifest.gameVersion || '未设置'}-清单.md`)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, buildMarkdown(), 'utf8')
  console.log(`已生成：${path.relative(ROOT, file)}`)
  process.exit(0)
}

const requestedDomain = valueOf('--domain')
if (requestedDomain) {
  const domain = domainById(requestedDomain)
  if (!domain) {
    console.error(`没有这个数据域：${requestedDomain}`)
    console.error(`可用：${manifestDomains.map(item => item.id).join(', ')}`)
    process.exit(1)
  }
  if (jsonMode) {
    console.log(JSON.stringify({ domain, result: resultById(domain.id), done: isDone(domain.id) }, null, 2))
  } else {
    printDetail(domain)
  }
  process.exit(0)
}

if (jsonMode) {
  const actions = actionableDomains().map(domain => ({
    id: domain.id,
    label: domain.label,
    mode: domain.mode,
    level: resultById(domain.id)?.level,
    commands: domainCommands(domain),
    note: domain.note,
  }))
  console.log(JSON.stringify({
    ok: audit.ok,
    gameVersion: manifest.gameVersion,
    startedAt: state?.gameVersion === manifest.gameVersion ? state.startedAt : null,
    done: state?.gameVersion === manifest.gameVersion ? Object.keys(state.done || {}) : [],
    summary: audit.summary,
    next: actions,
    gates,
    domains: audit.domains,
  }, null, 2))
  process.exit(0)
}

if (nextOnly) {
  printNext()
} else {
  printStatus()
  const actions = actionableDomains()
  if (actions.length) printAction(actions[0])
  else printGates()
}
