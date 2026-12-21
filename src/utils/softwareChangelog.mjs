// ═════════════════════════════════════════════════════════════════
// softwareChangelog.mjs — 软件更新 Changelog 的轻量解析器
//
// 唯一事实来源是仓库根目录的 CHANGELOG.md（Keep a Changelog 风格）。
// 设置 → 版本信息 的查看器与 scripts/check-changelog.mjs 共用这份解析，
// 避免「文档一份、应用里再抄一份」的两套数据。
//
// 支持的格式：
//   # 更新日志
//   ## [Unreleased]
//   ## [3.0.0-beta] - 2026-10-23
//   > 可选说明
//   ### 新增
//   - 一条用户可见的改动
//   - 续行可以缩进两格
// ═════════════════════════════════════════════════════════════════

const TITLE_RE = /^#\s+(.+?)\s*$/
const VERSION_RE = /^##\s+\[([^\]]+)\](?:\s*[-—–]\s*(\d{4}-\d{2}-\d{2}))?\s*$/
const SECTION_RE = /^###\s+(.+?)\s*$/
const BULLET_RE = /^\s*[-*]\s+(.+?)\s*$/

export const CHANGELOG_SECTION_META = {
  新增: {
    key: 'added',
    badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    dot: 'bg-emerald-400',
  },
  变更: {
    key: 'changed',
    badge: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    dot: 'bg-sky-400',
  },
  修复: {
    key: 'fixed',
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    dot: 'bg-amber-400',
  },
  性能: {
    key: 'performance',
    badge: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
    dot: 'bg-violet-400',
  },
  数据: {
    key: 'data',
    badge: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
    dot: 'bg-cyan-400',
  },
  移除: {
    key: 'removed',
    badge: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    dot: 'bg-rose-400',
  },
  安全: {
    key: 'security',
    badge: 'bg-red-500/15 text-red-300 border-red-500/30',
    dot: 'bg-red-400',
  },
  文档: {
    key: 'docs',
    badge: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
    dot: 'bg-slate-400',
  },
  构建: {
    key: 'build',
    badge: 'bg-orange-500/15 text-orange-300 border-orange-500/30',
    dot: 'bg-orange-400',
  },
}

const FALLBACK_SECTION_META = {
  key: 'other',
  badge: 'bg-surface-700/70 text-surface-300 border-surface-600',
  dot: 'bg-surface-400',
}

export function sectionMeta(title) {
  return CHANGELOG_SECTION_META[title] || FALLBACK_SECTION_META
}

/** 去掉 v 前缀 / 首尾空白，统一小写，便于比较。 */
export function normalizeVersion(value) {
  return String(value ?? '')
    .trim()
    .replace(/^v/i, '')
    .toLowerCase()
}

/**
 * 解析 CHANGELOG.md。
 * 返回的 versions 保持文件顺序（约定：最新在前，Unreleased 在最前）。
 */
export function parseSoftwareChangelog(markdown) {
  const doc = {
    title: '',
    intro: [],
    versions: [],
  }
  const lines = String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n')
  let version = null
  let section = null
  let inComment = false

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+$/, '')
    const trimmed = line.trim()

    // 忽略 HTML 注释（例如发版脚本留下的标记）
    if (inComment) {
      if (trimmed.includes('-->')) inComment = false
      continue
    }
    if (trimmed.startsWith('<!--')) {
      if (!trimmed.includes('-->')) inComment = true
      continue
    }
    if (!trimmed) continue

    const titleMatch = trimmed.match(TITLE_RE)
    if (titleMatch && !doc.title && doc.versions.length === 0) {
      doc.title = titleMatch[1]
      continue
    }

    const versionMatch = trimmed.match(VERSION_RE)
    if (versionMatch) {
      const label = versionMatch[1].trim()
      version = {
        label,
        version: label,
        normalized: normalizeVersion(label),
        date: versionMatch[2] || '',
        unreleased: /^unreleased$/i.test(label),
        note: '',
        sections: [],
      }
      doc.versions.push(version)
      section = null
      continue
    }

    if (!version) {
      doc.intro.push(trimmed)
      continue
    }

    const sectionMatch = trimmed.match(SECTION_RE)
    if (sectionMatch) {
      section = { title: sectionMatch[1], items: [] }
      version.sections.push(section)
      continue
    }

    const bulletMatch = line.match(BULLET_RE)
    if (bulletMatch && section) {
      section.items.push(bulletMatch[1])
      continue
    }

    // 版本标题下的引用块说明（例如「开发中，尚未发布」）
    if (trimmed.startsWith('>')) {
      const note = trimmed.replace(/^>\s?/, '').trim()
      if (note) version.note = version.note ? `${version.note} ${note}` : note
      continue
    }

    // 缩进续行：接在上一条 bullet 后面，便于在源码里换行排版
    if (section && section.items.length > 0 && /^\s{2,}/.test(line)) {
      section.items[section.items.length - 1] += ` ${trimmed}`
      continue
    }

    // 其它零散文字：并入版本说明，不制造伪条目
    if (!section) {
      version.note = version.note ? `${version.note} ${trimmed}` : trimmed
    }
  }

  // 去掉空分类；保留有内容的版本
  for (const v of doc.versions) {
    v.sections = v.sections.filter(s => s.items.length > 0)
  }
  return doc
}

/** 在当前版本号与 changelog 之间做宽松匹配（允许 beta / beta.1 这类写法）。 */
export function findVersionEntry(versions, currentVersion) {
  const target = normalizeVersion(currentVersion)
  if (!target) return null
  const released = versions.filter(v => !v.unreleased)
  return (
    released.find(v => v.normalized === target) ||
    released.find(v => target.startsWith(v.normalized) || v.normalized.startsWith(target)) ||
    null
  )
}

/** 给 UI 用的排序：Unreleased 在前，其余保持文件顺序。 */
export function sortVersionsForDisplay(versions) {
  return [...versions].sort((a, b) => {
    if (a.unreleased !== b.unreleased) return a.unreleased ? -1 : 1
    return 0
  })
}
