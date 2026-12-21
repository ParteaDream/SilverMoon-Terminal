import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { ExternalLink, History, X } from 'lucide-react'
import useOverlay from '../hooks/useOverlay'
import changelogRaw from '../../CHANGELOG.md?raw'
import {
  findVersionEntry,
  parseSoftwareChangelog,
  sectionMeta,
} from '../utils/softwareChangelog.mjs'
import { buildChangelogDigest } from '../utils/changelogDigest.mjs'

const VIEW_STORAGE_KEY = 'shenqu_software_changelog_view'
const REPO_CHANGELOG_URL = 'https://github.com/ParteaDream/SilverMoon-Terminal/blob/main/CHANGELOG.md'
const INLINE_RE = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\))/g
const SAFE_URL_RE = /^(?!javascript:|data:|vbscript:|file:)/i

function openExternal(href) {
  if (window.electronAPI?.openExternal) window.electronAPI.openExternal(href)
  else window.open(href, '_blank', 'noopener,noreferrer')
}

function InlineText({ text }) {
  const parts = String(text ?? '').split(INLINE_RE)
  return (
    <>
      {parts.map((part, index) => {
        if (!part) return null
        if (part.startsWith('**') && part.endsWith('**')) {
          return <strong key={index} className="font-semibold text-surface-100">{part.slice(2, -2)}</strong>
        }
        if (part.startsWith('`') && part.endsWith('`')) {
          return (
            <code key={index} className="px-1 py-0.5 rounded bg-surface-800/80 border border-surface-700/70 text-[0.92em] text-primary-300">
              {part.slice(1, -1)}
            </code>
          )
        }
        const link = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/)
        if (link) {
          const [, label, href] = link
          if (!SAFE_URL_RE.test(href)) return <span key={index}>{label}</span>
          return (
            <button
              key={index}
              type="button"
              onClick={() => openExternal(href)}
              className="inline text-left text-primary-400 hover:text-primary-300 underline underline-offset-2"
            >
              {label}
            </button>
          )
        }
        return <span key={index}>{part}</span>
      })}
    </>
  )
}

function readViewMode() {
  try {
    return localStorage.getItem(VIEW_STORAGE_KEY) === 'full' ? 'full' : 'digest'
  } catch {
    return 'digest'
  }
}

function versionLabel(version) {
  if (version.unreleased) return '未发布'
  return version.label.startsWith('v') ? version.label : `v${version.label}`
}

function DigestView({ digest, onShowFull }) {
  if (digest.empty) {
    return (
      <div className="mt-6 rounded-xl border border-surface-700/70 bg-surface-800/40 px-4 py-5 text-sm leading-relaxed text-surface-400">
        这个版本只有打包、数据同步之类的内部改动，没有需要单独说明的新增或修复。
        <button
          type="button"
          onClick={onShowFull}
          className="ml-1 text-primary-400 underline underline-offset-2 transition-colors hover:text-primary-300"
        >
          查看完整原文
        </button>
      </div>
    )
  }

  return (
    <div className="mt-5 space-y-6" data-changelog-digest="">
      {digest.blocks.map(block => {
        const meta = sectionMeta(block.key === 'added' ? '新增' : '修复')
        const hasContent = block.lines.length > 0 || Boolean(block.perf)
        return (
          <section key={block.key} data-changelog-block={block.key}>
            <div className="flex flex-wrap items-center gap-2">
              <div className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-semibold ${meta.badge}`}>
                <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
                {block.title}
              </div>
              <span className="text-[11px] text-surface-500">{block.hint}</span>
              {block.total > 0 && (
                <span className="ml-auto text-[10px] text-surface-500">{block.total} 条</span>
              )}
            </div>

            {hasContent ? (
              <ul className="mt-3 space-y-2.5">
                {block.lines.map(line => (
                  <li
                    key={line.key}
                    data-changelog-digest-line=""
                    className="flex gap-2 text-[13px] leading-relaxed text-surface-300"
                  >
                    <span className={`mt-[0.55rem] h-1 w-1 shrink-0 rounded-full ${meta.dot}`} />
                    <span className="min-w-0 break-words">
                      {line.module && (
                        <span className="mr-1.5 inline-flex items-center rounded border border-surface-700/70 bg-surface-800/80 px-1.5 py-0.5 align-[1px] text-[10px] font-medium text-surface-300">
                          {line.module}
                        </span>
                      )}
                      <InlineText text={line.text} />
                      {line.count > 1 && (
                        <span
                          className="ml-1.5 text-[10px] text-surface-500"
                          title={`同模块另有 ${line.count - 1} 条改动`}
                        >
                          +{line.count - 1}
                        </span>
                      )}
                    </span>
                  </li>
                ))}
                {block.perf && (
                  <li data-changelog-perf="" className="flex gap-2 text-[13px] leading-relaxed text-surface-300">
                    <span className="mt-[0.55rem] h-1 w-1 shrink-0 rounded-full bg-violet-400" />
                    <span className="min-w-0 break-words">
                      <span className="mr-1.5 inline-flex items-center rounded border border-violet-500/30 bg-violet-500/15 px-1.5 py-0.5 align-[1px] text-[10px] font-medium text-violet-300">
                        性能
                      </span>
                      <InlineText text={block.perf.text} />
                      <span className="ml-1.5 text-[10px] text-surface-500">{block.perf.count} 项</span>
                    </span>
                  </li>
                )}
              </ul>
            ) : (
              <p className="mt-2 text-[12px] text-surface-500">
                {block.key === 'added' ? '这个版本没有新增功能或改进。' : '这个版本没有需要单独说明的修复。'}
              </p>
            )}

            {block.restCount > 0 && (
              <button
                type="button"
                onClick={onShowFull}
                className="mt-2.5 text-left text-[11px] text-surface-500 transition-colors hover:text-primary-300"
              >
                另有 {block.restCount} 条
                {block.restModules.length > 0 ? `（${block.restModules.slice(0, 4).join('、')}）` : ''}
                ，切到「完整」查看原文
              </button>
            )}
          </section>
        )
      })}

      {digest.omittedTechnical > 0 && (
        <p className="border-t border-surface-800 pt-3 text-[11px] leading-relaxed text-surface-500">
          另有 {digest.omittedTechnical} 条打包、数据同步、内部重构之类的技术记录没有展开。
        </p>
      )}
    </div>
  )
}

export default function SoftwareChangelogModal({ open, onClose, currentVersion = '' }) {
  const ov = useOverlay({ open, onClose, label: '软件更新 Changelog' })
  const doc = useMemo(() => parseSoftwareChangelog(changelogRaw), [])
  const versions = useMemo(() => doc.versions.filter(v => v.sections.length > 0), [doc])
  const currentEntry = useMemo(() => findVersionEntry(versions, currentVersion), [versions, currentVersion])
  const [selectedNormalized, setSelectedNormalized] = useState('')
  const [viewMode, setViewMode] = useState(readViewMode)
  const digests = useMemo(
    () => new Map(doc.versions.map(version => [version.normalized, buildChangelogDigest(version)])),
    [doc],
  )

  useEffect(() => {
    if (!open) return
    const target = currentEntry || versions[0]
    setSelectedNormalized(target?.normalized || '')
  }, [open, currentEntry, versions])

  if (!open) return null

  const selected = versions.find(v => v.normalized === selectedNormalized) || versions[0] || null
  const itemCount = selected?.sections.reduce((n, section) => n + section.items.length, 0) || 0
  const digest = selected ? digests.get(selected.normalized) || null : null
  const digestMode = viewMode === 'digest' && Boolean(digest)

  function changeViewMode(mode) {
    setViewMode(mode)
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, mode)
    } catch {
      /* 隐私模式下拿不到 localStorage，保持本次会话内的选择即可 */
    }
  }

  return createPortal(
    <div
      data-overlay
      ref={ov.overlayRef}
      {...ov.overlayProps}
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-surface-950/70 p-4 animate-fade-in"
      onClick={onClose}
    >
      <div
        data-ui-glass-dialog=""
        data-software-changelog-root=""
        className="flex h-[min(84vh,46rem)] w-[min(94vw,64rem)] flex-col overflow-hidden rounded-2xl border border-surface-700 bg-surface-900/95 shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center gap-3 border-b border-surface-800 px-5 py-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary-500/15 text-primary-300">
            <History className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-surface-100">软件更新 Changelog</h2>
            <p className="mt-0.5 text-xs text-surface-400">
              {doc.title || '更新日志'} · 从 initial commit 到当前版本的全部用户可见改动
            </p>
          </div>
          <span className="ml-auto hidden shrink-0 rounded-full border border-primary-500/30 bg-primary-500/10 px-2.5 py-1 text-[11px] font-medium text-primary-300 sm:inline">
            当前 {currentVersion || '—'}
          </span>
          <button
            type="button"
            onClick={() => openExternal(REPO_CHANGELOG_URL)}
            className="rounded-lg p-2 text-surface-400 transition-colors hover:bg-surface-800 hover:text-white"
            title="在 GitHub 查看 CHANGELOG.md"
            aria-label="在 GitHub 查看 CHANGELOG.md"
          >
            <ExternalLink className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-surface-400 transition-colors hover:bg-surface-800 hover:text-white"
            aria-label="关闭软件更新 Changelog"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {versions.length === 0 ? (
          <div className="flex flex-1 items-center justify-center p-8 text-sm text-surface-400">
            CHANGELOG.md 还没有可显示的版本记录。
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col md:flex-row">
            {/* Version rail */}
            <aside className="shrink-0 border-b border-surface-800 md:flex md:min-h-0 md:w-56 md:flex-col md:border-b-0 md:border-r">
              <div
                data-changelog-rail=""
                className="flex gap-1.5 overflow-x-auto p-2 md:min-h-0 md:flex-1 md:flex-col md:gap-1 md:overflow-x-hidden md:overflow-y-auto md:overscroll-contain md:p-3"
              >
                {versions.map(version => {
                  const active = version.normalized === selected?.normalized
                  const isCurrent = currentEntry && version.normalized === currentEntry.normalized
                  return (
                    <button
                      key={version.normalized}
                      type="button"
                      data-changelog-version={version.label}
                      data-changelog-current={isCurrent ? '1' : undefined}
                      onClick={() => setSelectedNormalized(version.normalized)}
                      aria-current={active ? 'true' : undefined}
                      className={`group flex min-w-[8.5rem] shrink-0 flex-col items-start gap-0.5 rounded-xl border px-3 py-2 text-left transition-colors md:w-full md:min-w-0 ${
                        active
                          ? 'border-primary-500/40 bg-primary-500/10 text-surface-100'
                          : 'border-transparent text-surface-400 hover:border-surface-700 hover:bg-surface-800/60 hover:text-surface-200'
                      }`}
                    >
                      <span className="flex w-full items-center gap-1.5">
                        <span className="truncate text-sm font-semibold">{versionLabel(version)}</span>
                        {isCurrent && (
                          <span className="ml-auto shrink-0 rounded bg-primary-500/20 px-1.5 py-0.5 text-[9px] font-medium text-primary-300">
                            当前
                          </span>
                        )}
                      </span>
                      <span className="text-[10px] text-surface-500">
                        {version.unreleased ? '开发中' : version.date || '未标注日期'}
                      </span>
                    </button>
                  )
                })}
              </div>
            </aside>

            {/* Content */}
            <div className="min-w-0 flex-1 overflow-y-auto px-5 py-5" data-ui-glass-read="" data-changelog-content={selected?.label || ''}>
              {selected && (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-xl font-bold text-surface-100">{versionLabel(selected)}</h3>
                    {selected.unreleased && (
                      <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                        未发布
                      </span>
                    )}
                    {currentEntry && selected.normalized === currentEntry.normalized && (
                      <span className="rounded-full border border-primary-500/30 bg-primary-500/10 px-2 py-0.5 text-[10px] font-medium text-primary-300">
                        当前版本
                      </span>
                    )}
                    <span className="text-xs text-surface-500">
                      {selected.unreleased ? '发版时补日期' : selected.date}
                    </span>
                    <span className="ml-auto text-[10px] text-surface-500">{itemCount} 条</span>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <div
                      role="group"
                      aria-label="Changelog 显示方式"
                      data-changelog-view-toggle=""
                      className="inline-flex items-center gap-0.5 rounded-lg border border-surface-700 bg-surface-800/60 p-0.5"
                    >
                      {[['digest', '简明'], ['full', '完整']].map(([mode, label]) => (
                        <button
                          key={mode}
                          type="button"
                          data-changelog-view={mode}
                          aria-pressed={viewMode === mode}
                          onClick={() => changeViewMode(mode)}
                          className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                            viewMode === mode
                              ? 'bg-surface-700 text-surface-100 shadow-sm'
                              : 'text-surface-400 hover:text-surface-200'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <span className="text-[11px] text-surface-500">
                      {digestMode ? '按模块归并，省略技术细节' : 'CHANGELOG.md 原文，逐条列出'}
                    </span>
                  </div>

                  {selected.note && (
                    <p className="mt-2 rounded-lg border border-surface-700/70 bg-surface-800/40 px-3 py-2 text-xs leading-relaxed text-surface-400">
                      {selected.note}
                    </p>
                  )}

                  {digestMode ? (
                    <DigestView digest={digest} onShowFull={() => changeViewMode('full')} />
                  ) : (
                    <div className="mt-5 space-y-5">
                      {selected.sections.map(section => {
                      const meta = sectionMeta(section.title)
                      return (
                        <section key={section.title}>
                          <div className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-semibold ${meta.badge}`}>
                            <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
                            {section.title}
                          </div>
                          <ul className="mt-2 space-y-2">
                            {section.items.map((item, index) => (
                              <li key={index} className="flex gap-2 text-[13px] leading-relaxed text-surface-300">
                                <span className={`mt-[0.55rem] h-1 w-1 shrink-0 rounded-full ${meta.dot}`} />
                                <span className="min-w-0 break-words">
                                  <InlineText text={item} />
                                </span>
                              </li>
                            ))}
                          </ul>
                        </section>
                      )
                    })}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="flex items-center gap-2 border-t border-surface-800 px-5 py-2.5 text-[10px] text-surface-500">
          <span>内容来自仓库根目录 CHANGELOG.md，应用内不再维护第二份副本。</span>
          <span className="ml-auto hidden shrink-0 sm:inline">改动后请运行 npm run changelog:check</span>
        </div>
      </div>
    </div>,
    document.body,
  )
}
