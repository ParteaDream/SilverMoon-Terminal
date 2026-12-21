#!/usr/bin/env node
// ═════════════════════════════════════════════════════════════════
// check-changelog.mjs — 软件更新 Changelog 门禁
//
// 用法：
//   npm run changelog:check
//   node scripts/check-changelog.mjs --strict
//
// 校验规则（详见 CHANGELOG_GUIDE.md）：
//   1. 根目录存在 CHANGELOG.md，且第一段是 [Unreleased]
//   2. 每个已发布版本都有 YYYY-MM-DD 日期与至少一条记录
//   3. 最新版本号必须与 package.json 的 version + versionTag 一致
//   4. 版本号不重复；分类只使用约定内的名称（未知分类仅告警）
//   5. 已发布版本按日期从新到旧排列（日期缺失的版本跳过比较）
//
// --strict 时告警也按失败处理，供 CI / 发布流程使用。
// ═════════════════════════════════════════════════════════════════
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CHANGELOG_SECTION_META,
  findVersionEntry,
  normalizeVersion,
  parseSoftwareChangelog,
} from '../src/utils/softwareChangelog.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CHANGELOG_PATH = path.join(ROOT, 'CHANGELOG.md')
const PKG_PATH = path.join(ROOT, 'package.json')
const STRICT = new Set(process.argv.slice(2)).has('--strict')

const errors = []
const warnings = []
const fail = (msg) => errors.push(msg)
const warn = (msg) => warnings.push(msg)

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    fail(`无法读取 ${path.relative(ROOT, file)}：${e.message}`)
    return null
  }
}

if (!fs.existsSync(CHANGELOG_PATH)) {
  fail('根目录缺少 CHANGELOG.md（软件更新 Changelog 的唯一事实来源）')
}

const pkg = readJson(PKG_PATH)
const raw = fs.existsSync(CHANGELOG_PATH) ? fs.readFileSync(CHANGELOG_PATH, 'utf8') : ''
const doc = parseSoftwareChangelog(raw)

const expectedVersion = pkg
  ? `${pkg.version}${pkg.versionTag ? `-${pkg.versionTag}` : ''}`
  : ''

if (!doc.title) fail('CHANGELOG.md 缺少一级标题（例如「# 更新日志」）')
if (doc.versions.length === 0) fail('CHANGELOG.md 没有任何版本小节（## [版本号] - 日期）')

const first = doc.versions[0]
if (!first || !first.unreleased) {
  fail('CHANGELOG.md 的第一个版本小节必须是 ## [Unreleased]')
}

const seen = new Map()
for (const [index, version] of doc.versions.entries()) {
  const where = `CHANGELOG.md 第 ${index + 1} 个版本小节「${version.label}」`

  if (seen.has(version.normalized)) {
    fail(`${where} 与前面的版本号重复`)
  }
  seen.set(version.normalized, version)

  if (version.unreleased) {
    if (version.date) warn(`${where} 不应带日期（未发布版本由发版时再补）`)
    continue
  }

  if (!version.date) {
    fail(`${where} 缺少日期，格式应为 ## [${version.label}] - YYYY-MM-DD`)
  } else if (!/^\d{4}-\d{2}-\d{2}$/.test(version.date)) {
    fail(`${where} 的日期「${version.date}」不是 YYYY-MM-DD`)
  }

  if (version.sections.length === 0) {
    fail(`${where} 没有任何 ### 分类或条目`)
  }
  for (const section of version.sections) {
    if (!CHANGELOG_SECTION_META[section.title]) {
      warn(`${where} 使用了未约定的分类「${section.title}」`)
    }
  }
}

const released = doc.versions.filter(v => !v.unreleased)
const latest = released[0]
if (expectedVersion) {
  if (!latest) {
    fail(`CHANGELOG.md 没有已发布版本；package.json 期望 ${expectedVersion}`)
  } else if (normalizeVersion(latest.label) !== normalizeVersion(expectedVersion)) {
    fail(
      `版本号不一致：package.json 是 ${expectedVersion}，CHANGELOG.md 最新版本是 ${latest.label}。\n` +
        `  请按 CHANGELOG_GUIDE.md 把 [Unreleased] 提升为 ## [${expectedVersion}] - YYYY-MM-DD，或同步版本号。`,
    )
  }
  if (!findVersionEntry(doc.versions, expectedVersion)) {
    fail(`CHANGELOG.md 中找不到当前版本 ${expectedVersion} 的小节`)
  }
}

for (let i = 1; i < released.length; i++) {
  const newer = released[i - 1]
  const older = released[i]
  if (newer.date && older.date && newer.date < older.date) {
    warn(`版本顺序可能不对：${newer.label}（${newer.date}）排在 ${older.label}（${older.date}）之前`)
  }
}

const unreleasedCount = first?.sections.reduce((n, s) => n + s.items.length, 0) || 0

function printList(title, list) {
  if (list.length === 0) return
  console.log(`\n${title}`)
  for (const msg of list) console.log(`  - ${msg}`)
}

console.log('软件更新 Changelog 校验')
console.log(`  版本：${expectedVersion || '未知'}（package.json）`)
console.log(`  文件：${path.relative(ROOT, CHANGELOG_PATH)}`)
console.log(`  版本小节：${doc.versions.length} 个（已发布 ${released.length} 个）`)
console.log(`  Unreleased 条目：${unreleasedCount} 条`)

printList('告警：', warnings)
printList('错误：', errors)

if (errors.length > 0 || (STRICT && warnings.length > 0)) {
  console.log(`\n✗ 校验未通过（错误 ${errors.length}，告警 ${warnings.length}）`)
  process.exit(1)
}

console.log('\n✓ 校验通过。修改用户可见功能后，请同步更新 CHANGELOG.md 的 [Unreleased]。')
