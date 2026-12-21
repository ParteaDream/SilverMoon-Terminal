import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft, ArrowRight, BookOpenText, ChevronDown, ChevronRight, CircleAlert,
  ExternalLink, Hash, LibraryBig, ListTree, Loader2, Lock, Minus, PanelLeftClose,
  PanelLeftOpen, Plus, RefreshCw, RotateCcw, Search, Settings2, Sparkles, Type, X,
} from 'lucide-react'
import useOverlay from '../hooks/useOverlay'
import { useDb } from '../context/DbContext'
import {
  excerptAround, parseNorthlandContent, splitHighlight, tokenizeInline,
} from '../utils/northlandReader.mjs'

// ═════════════════════════════════════════════════════════════════
// 北陆图书馆 — 原神考据智库（终端小程序）
//
// 数据全部来自基准库表 northland_entries / northland_meta：
//   · 一页 wiki 的层级标题被拆成「编 / 章 / 节」词条，父词条只存自己的正文；
//   · 左侧目录树按层级展开，正文区渲染当前词条 + 直属子词条卡片；
//   · 搜索走数据库（instr + 全文，不在前端把全部正文塞进索引）；
//   · 同步按钮只在开发者模式可用，主进程会再次校验；
//   · 来源地址始终显示在 header / 总览 / 词条页脚。
// ═════════════════════════════════════════════════════════════════

const SOURCE_URL = 'https://wiki.biligame.com/ys/%E5%8C%97%E9%99%86%E5%9B%BE%E4%B9%A6%E9%A6%86'
const SOURCE_LABEL = '哔哩哔哩原神 WIKI · 北陆图书馆'
const LAST_ENTRY_KEY = 'northland:last-entry'
const FONT_SIZE_KEY = 'northland:font-size'
const FONT_WEIGHT_KEY = 'northland:font-weight'
const FONT_SIZE_MIN = 12
const FONT_SIZE_MAX = 24
const FONT_SIZE_DEFAULT = 14
const FONT_WEIGHTS = [
  { value: 400, label: '常规' },
  { value: 500, label: '中等' },
  { value: 700, label: '加粗' },
]

function clampFontSize(value) {
  const n = Math.round(Number(value == null || value === '' ? NaN : value))
  if (!Number.isFinite(n)) return FONT_SIZE_DEFAULT
  return Math.max(FONT_SIZE_MIN, Math.min(FONT_SIZE_MAX, n))
}

function readFontSize() {
  try { return clampFontSize(localStorage.getItem(FONT_SIZE_KEY)) } catch (_) { return FONT_SIZE_DEFAULT }
}

function readFontWeight() {
  try {
    const value = Number(localStorage.getItem(FONT_WEIGHT_KEY))
    return FONT_WEIGHTS.some(item => item.value === value) ? value : 400
  } catch (_) { return 400 }
}

function kindOf(level) {
  const n = Number(level) || 1
  if (n <= 1) return { short: '编', label: '编目', tone: 'text-amber-300 border-amber-400/25 bg-amber-500/10' }
  if (n === 2) return { short: '章', label: '章', tone: 'text-sky-300 border-sky-400/20 bg-sky-500/10' }
  return { short: '节', label: '节', tone: 'text-emerald-300 border-emerald-400/20 bg-emerald-500/10' }
}

function openExternal(url) {
  if (!url) return
  if (window.electronAPI?.openExternal) window.electronAPI.openExternal(url)
  else window.open(url, '_blank', 'noopener,noreferrer')
}

function displayUrl(url) {
  if (!url) return ''
  try { return decodeURIComponent(String(url)) } catch (_) { return String(url) }
}

function formatDateTime(value) {
  if (!value) return '尚未同步'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  try {
    return date.toLocaleString('zh-CN', {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    })
  } catch (_) { return String(value) }
}

function countDescendants(childrenByParent, key, cache) {
  if (cache.has(key)) return cache.get(key)
  let total = 0
  for (const child of childrenByParent.get(key) || []) {
    total += 1 + countDescendants(childrenByParent, child.entry_key, cache)
  }
  cache.set(key, total)
  return total
}

// ── 行内富文本：粗体 / 斜体 / 外链 / 搜索高亮 ─────────────────────
function RichText({ text, highlight, links = true }) {
  const tokens = useMemo(() => tokenizeInline(text), [text])
  return (
    <>
      {tokens.map((token, index) => {
        const parts = splitHighlight(token.text, highlight)
        const inner = parts.map((part, i) => (
          part.hit
            ? <mark key={i} className="rounded-sm bg-amber-400/25 px-0.5 text-amber-100">{part.text}</mark>
            : <span key={i}>{part.text}</span>
        ))
        if (token.type === 'bold') return <strong key={index} className="font-bold text-surface-100">{inner}</strong>
        if (token.type === 'italic') return <em key={index} className="italic text-surface-200">{inner}</em>
        if (token.type === 'link') {
          if (!links) return <span key={index} title={token.url}>{inner}</span>
          return (
            <button
              key={index}
              type="button"
              onClick={() => openExternal(token.url)}
              className="inline text-primary-400 underline decoration-primary-500/40 underline-offset-2 hover:text-primary-300"
              title={token.url}
            >
              {inner}
            </button>
          )
        }
        return <span key={index}>{inner}</span>
      })}
    </>
  )
}

// ── 正文块 ──────────────────────────────────────────────────────
function ContentBlocks({ content, highlight }) {
  const blocks = useMemo(() => parseNorthlandContent(content), [content])
  if (!blocks.length) return null

  return (
    <div className="northland-prose space-y-4">
      {blocks.map((block, index) => {
        if (block.type === 'heading') {
          return (
            <h4 key={index} className="flex items-center gap-2 pt-3 font-semibold tracking-wide text-amber-200/90 first:pt-0" style={{ fontSize: '1.04em', fontWeight: 'var(--nl-w-bold, 700)' }}>
              <span className="h-3 w-0.5 rounded-full bg-amber-400/70" aria-hidden="true" />
              <RichText text={block.text} highlight={highlight} />
            </h4>
          )
        }
        if (block.type === 'hr') {
          return <hr key={index} className="border-surface-700/60" />
        }
        if (block.type === 'quote') {
          return (
            <blockquote key={index} className="rounded-r-lg border-l-2 border-amber-400/40 bg-amber-500/5 px-4 py-2.5 leading-[1.9] text-surface-300" style={{ fontSize: '1em', fontWeight: 'inherit' }}>
              <RichText text={block.text} highlight={highlight} />
            </blockquote>
          )
        }
        if (block.type === 'table') {
          return (
            <div key={index} className="overflow-x-auto rounded-xl border border-surface-700/60">
              <table className="w-full border-collapse text-left" style={{ fontSize: '0.95em' }}>
                <thead>
                  <tr>
                    {(block.headers || []).map((cell, cellIndex) => (
                      <th key={cellIndex} className="border-b border-surface-700 bg-surface-800/50 px-3 py-2 align-top font-semibold text-amber-200/90">
                        <RichText text={cell} highlight={highlight} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(block.rows || []).map((row, rowIndex) => (
                    <tr key={rowIndex} className="border-b border-surface-800/80 last:border-0">
                      {(row || []).map((cell, cellIndex) => (
                        <td key={cellIndex} className="px-3 py-2 align-top leading-relaxed text-surface-300">
                          <RichText text={cell} highlight={highlight} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
        if (block.type === 'list') {
          const Tag = block.ordered ? 'ol' : 'ul'
          return (
            <Tag key={index} className={`space-y-1.5 ${block.ordered ? 'list-decimal' : 'list-disc'} pl-5 leading-[1.85] text-surface-300 marker:text-amber-400/60`} style={{ fontSize: '1em', fontWeight: 'inherit' }}>
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex} style={{ marginLeft: item.depth * 16 }} className="pl-0.5">
                  <RichText text={item.text} highlight={highlight} />
                </li>
              ))}
            </Tag>
          )
        }
        return (
          <div key={index} className="space-y-1.5 leading-[1.9] text-surface-300" style={{ fontSize: '1em', fontWeight: 'inherit' }}>
            {block.lines.map((line, lineIndex) => (
              <p key={lineIndex}><RichText text={line} highlight={highlight} /></p>
            ))}
          </div>
        )
      })}
    </div>
  )
}

// ── 目录树节点 ──────────────────────────────────────────────────
function TreeNode({ entry, depth, childrenByParent, expanded, activeKey, onToggle, onOpen, counts }) {
  const children = childrenByParent.get(entry.entry_key) || []
  const isExpanded = expanded.has(entry.entry_key)
  const isActive = activeKey === entry.entry_key
  const kind = kindOf(entry.level)
  const descendantCount = counts.get(entry.entry_key) || 0

  return (
    <div>
      <div
        data-tree-key={entry.entry_key}
        className={`group flex items-center gap-1 rounded-lg pr-2 transition-colors ${
          isActive ? 'bg-amber-500/15 text-amber-100' : 'text-surface-400 hover:bg-surface-800/70 hover:text-surface-200'
        }`}
        style={{ paddingLeft: 6 + depth * 12 }}
      >
        {children.length > 0 ? (
          <button
            type="button"
            onClick={() => onToggle(entry.entry_key)}
            className="flex h-6 w-5 shrink-0 items-center justify-center rounded text-surface-500 hover:text-surface-200"
            aria-label={isExpanded ? `收起 ${entry.title}` : `展开 ${entry.title}`}
            aria-expanded={isExpanded}
          >
            {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </button>
        ) : (
          <span className="h-6 w-5 shrink-0" aria-hidden="true" />
        )}
        <button
          type="button"
          onClick={() => onOpen(entry.entry_key)}
          className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left"
          title={entry.path}
          aria-current={isActive ? 'page' : undefined}
        >
          <span className={`shrink-0 rounded border px-1 nl-fs-9 leading-4 ${kind.tone}`}>{kind.short}</span>
          <span className="min-w-0 flex-1 truncate nl-fs-12">
            {entry.title}
            {entry.subtitle ? <span className="ml-1 nl-fs-10 text-surface-500">{entry.subtitle}</span> : null}
          </span>
          {descendantCount > 0 && (
            <span className={`shrink-0 nl-fs-9 ${isActive ? 'text-amber-300/80' : 'text-surface-600'}`}>{descendantCount}</span>
          )}
        </button>
      </div>
      {children.length > 0 && isExpanded && (
        <div className="mt-0.5 space-y-0.5">
          {children.map(child => (
            <TreeNode
              key={child.entry_key}
              entry={child}
              depth={depth + 1}
              childrenByParent={childrenByParent}
              expanded={expanded}
              activeKey={activeKey}
              onToggle={onToggle}
              onOpen={onOpen}
              counts={counts}
            />
          ))}
        </div>
      )}
    </div>
  )
}

// ── 总览 ────────────────────────────────────────────────────────
function Overview({ meta, roots, entryCount, counts, onOpen, onSync, syncing, devMode }) {
  return (
    <div className="mx-auto max-w-4xl px-6 py-7">
      <div className="relative overflow-hidden rounded-2xl border border-amber-500/15 bg-gradient-to-br from-stone-800/70 via-surface-900/80 to-surface-900/40 px-6 py-7 shadow-2xl shadow-black/20">
        <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-amber-500/10 blur-3xl" aria-hidden="true" />
        <div className="relative flex items-start gap-4">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-amber-400/25 bg-gradient-to-br from-amber-600/30 to-stone-800 shadow-lg">
            <LibraryBig className="h-7 w-7 text-amber-200" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="nl-fs-20 font-semibold tracking-wide text-surface-50" style={{ fontFamily: '"Songti SC","Noto Serif SC",serif' }}>
                北陆图书馆
              </h2>
              <span className="rounded-full border border-amber-400/20 bg-amber-500/10 px-2 py-0.5 nl-fs-10 text-amber-200/90">
                原神考据智库
              </span>
            </div>
            <p className="mt-1 nl-fs-11 text-surface-500">提瓦特大陆最大、馆藏最丰富的图书馆 · 依 WIKI 词条层级编制</p>
            {meta?.intro ? (
              <blockquote className="mt-4 border-l-2 border-amber-400/30 pl-3 nl-fs-13 leading-relaxed text-surface-300">
                {String(meta.intro).replace(/^>\s?/gm, '').replace(/^#+\s*/gm, '').trim()}
              </blockquote>
            ) : null}
            <div className="mt-3 flex items-center gap-1.5 nl-fs-10 text-surface-500">
              <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="shrink-0">信息来源：</span>
              <button
                type="button"
                onClick={() => openExternal(SOURCE_URL)}
                className="min-w-0 truncate text-left text-amber-300/80 underline decoration-amber-400/30 underline-offset-2 hover:text-amber-200"
                title="在浏览器中打开原神 WIKI · 北陆图书馆"
              >
                {displayUrl(SOURCE_URL)}
              </button>
            </div>
            <div className="mt-5 flex flex-wrap items-center gap-2 nl-fs-11">
              <span className="rounded-lg border border-surface-700 bg-surface-800/60 px-2.5 py-1 text-surface-300">
                {roots.length} 编 · {entryCount} 词条
              </span>
              <span className="rounded-lg border border-surface-700 bg-surface-800/60 px-2.5 py-1 text-surface-400">
                同步于 {formatDateTime(meta?.last_synced_at)}
              </span>
              {meta?.revision ? (
                <span className="rounded-lg border border-surface-700 bg-surface-800/60 px-2.5 py-1 font-mono nl-fs-10 text-surface-500">
                  rev {String(meta.revision).slice(0, 10)}
                </span>
              ) : null}
              <button
                type="button"
                onClick={onSync}
                className={`ml-auto inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 transition-colors ${
                  devMode
                    ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/15'
                    : 'border-surface-700 bg-surface-800/60 text-surface-500 hover:text-surface-300'
                }`}
                title={devMode ? '从 WIKI 拉取最新页面并写入基准库' : '同步功能仅开发者模式可用'}
              >
                {syncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : devMode ? <RefreshCw className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                {syncing ? '同步中…' : devMode ? '同步最新内容' : '同步（开发者）'}
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="mt-6 flex items-center gap-2">
        <BookOpenText className="h-4 w-4 text-amber-300/80" />
        <h3 className="nl-fs-14 font-semibold text-surface-200">馆藏编目</h3>
        <span className="nl-fs-10 text-surface-500">点击进入任一编目</span>
      </div>
      <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
        {roots.map(entry => {
          const kind = kindOf(entry.level)
          const count = (counts.get(entry.entry_key) || 0) + 1
          return (
            <button
              key={entry.entry_key}
              type="button"
              onClick={() => onOpen(entry.entry_key)}
              className="group rounded-xl border border-surface-800 bg-surface-900/50 p-3.5 text-left transition-all hover:-translate-y-0.5 hover:border-amber-500/30 hover:bg-surface-800/60"
            >
              <div className="flex items-center gap-2">
                <span className={`rounded border px-1.5 py-0.5 nl-fs-9 ${kind.tone}`}>{kind.short}</span>
                <span className="truncate font-medium text-surface-200 group-hover:text-amber-100">{entry.title}</span>
                <span className="ml-auto shrink-0 nl-fs-10 text-surface-600">{count} 条</span>
              </div>
              {entry.subtitle ? <p className="mt-1 nl-fs-10 text-amber-200/60">{entry.subtitle}</p> : null}
              <p className="mt-1.5 line-clamp-2 nl-fs-11 leading-relaxed text-surface-500">
                {entry.summary || '展开该编目查看下级词条'}
              </p>
            </button>
          )
        })}
      </div>

      <div className="mt-7 flex flex-col gap-1.5 rounded-xl border border-surface-800 bg-surface-900/40 px-4 py-3 nl-fs-11 text-surface-500">
        <div className="flex items-center gap-1.5">
          <ExternalLink className="h-3 w-3 text-surface-500" aria-hidden="true" />
          信息来源：
          <button type="button" onClick={() => openExternal(SOURCE_URL)} className="text-amber-300/80 underline decoration-amber-400/30 underline-offset-2 hover:text-amber-200">
            {SOURCE_LABEL}
          </button>
        </div>
        <div className="select-text break-all nl-fs-10 text-surface-600">{displayUrl(SOURCE_URL)}</div>
        <div>词条文字版权归原站与编辑者所有；本智库仅作离线检索与阅读使用。</div>
      </div>
    </div>
  )
}

// ── 词条阅读 ────────────────────────────────────────────────────
function EntryView({ entry, ancestors, children, siblingPrev, siblingNext, highlight, onOpen, onOpenSource, counts }) {
  const kind = kindOf(entry.level)
  return (
    <div className="mx-auto max-w-3xl px-6 py-6">
      <nav className="flex flex-wrap items-center gap-1 nl-fs-11 text-surface-500" aria-label="面包屑">
        <button type="button" onClick={() => onOpen('')} className="rounded px-1 hover:bg-surface-800 hover:text-surface-200">
          总览
        </button>
        {ancestors.map(node => (
          <span key={node.entry_key} className="flex items-center gap-1">
            <ChevronRight className="h-3 w-3 text-surface-700" aria-hidden="true" />
            <button type="button" onClick={() => onOpen(node.entry_key)} className="max-w-[12rem] truncate rounded px-1 hover:bg-surface-800 hover:text-surface-200">
              {node.title}
            </button>
          </span>
        ))}
        <span className="flex items-center gap-1">
          <ChevronRight className="h-3 w-3 text-surface-700" aria-hidden="true" />
          <span className="max-w-[14rem] truncate px-1 text-surface-300">{entry.title}</span>
        </span>
      </nav>

      <header className="mt-4 border-b border-surface-800 pb-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded border px-1.5 py-0.5 nl-fs-9 ${kind.tone}`}>{kind.label}</span>
          {entry.anchor ? <span className="font-mono nl-fs-9 text-surface-600">#{entry.anchor}</span> : null}
        </div>
        <h2 className="mt-2 nl-fs-24 font-semibold tracking-wide text-surface-50" style={{ fontFamily: '"Songti SC","Noto Serif SC",serif' }}>
          {entry.title}
        </h2>
        {entry.subtitle ? <p className="mt-1 nl-fs-14 text-amber-200/70">{entry.subtitle}</p> : null}
        <div className="mt-2 flex flex-wrap items-center gap-2 nl-fs-10 text-surface-500">
          <span className="truncate">{entry.path}</span>
          {(counts.get(entry.entry_key) || 0) > 0 && <span>· 含 {counts.get(entry.entry_key)} 个下级词条</span>}
          <button
            type="button"
            onClick={() => onOpenSource(entry.source_url)}
            className="ml-auto inline-flex items-center gap-1 text-surface-500 hover:text-amber-300"
            title="在浏览器中打开该词条对应的 WIKI 页面"
          >
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
            在 WIKI 查看本节
          </button>
        </div>
      </header>

      <article
        className="mt-4"
        style={{
          fontFamily: '"Songti SC","Noto Serif SC","Source Han Serif SC",STSong,serif',
          lineHeight: 1.9,
        }}
      >
        {entry.content ? (
          <ContentBlocks content={entry.content} highlight={highlight} />
        ) : (
          <div className="rounded-xl border border-dashed border-surface-700 bg-surface-900/40 px-5 py-8 text-center">
            <Sparkles className="mx-auto h-5 w-5 text-amber-300/50" />
            <p className="mt-2 nl-fs-13 text-surface-400">本词条没有独立正文，内容在下级词条中展开。</p>
            {children.length > 0 && <p className="mt-1 nl-fs-11 text-surface-600">下方共有 {children.length} 个直属词条。</p>}
          </div>
        )}
      </article>

      {children.length > 0 && (
        <section className="mt-8 border-t border-surface-800 pt-5">
          <div className="flex items-center gap-2">
            <ListTree className="h-4 w-4 text-amber-300/70" aria-hidden="true" />
            <h3 className="nl-fs-14 font-semibold text-surface-200">本编目下的词条</h3>
            <span className="nl-fs-10 text-surface-600">{children.length}</span>
          </div>
          <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
            {children.map(child => {
              const childKind = kindOf(child.level)
              return (
                <button
                  key={child.entry_key}
                  type="button"
                  onClick={() => onOpen(child.entry_key)}
                  className="group rounded-xl border border-surface-800 bg-surface-900/50 p-3.5 text-left transition-all hover:-translate-y-0.5 hover:border-amber-500/30 hover:bg-surface-800/60"
                >
                  <div className="flex items-center gap-2">
                    <span className={`rounded border px-1.5 py-0.5 nl-fs-9 ${childKind.tone}`}>{childKind.short}</span>
                    <span className="truncate nl-fs-13 font-medium text-surface-200 group-hover:text-amber-100">{child.title}</span>
                  </div>
                  <p className="mt-1.5 line-clamp-3 nl-fs-11 leading-relaxed text-surface-500">
                    {child.summary || '点击阅读该词条'}
                  </p>
                </button>
              )
            })}
          </div>
        </section>
      )}

      <footer className="mt-10 flex flex-col gap-3 border-t border-surface-800 pt-4 nl-fs-11">
        <div className="flex items-center justify-between gap-2">
          {siblingPrev ? (
            <button type="button" onClick={() => onOpen(siblingPrev.entry_key)} className="group flex min-w-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-surface-500 hover:bg-surface-800/60 hover:text-surface-200">
              <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{siblingPrev.title}</span>
            </button>
          ) : <span />}
          {siblingNext ? (
            <button type="button" onClick={() => onOpen(siblingNext.entry_key)} className="group flex min-w-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-right text-surface-500 hover:bg-surface-800/60 hover:text-surface-200">
              <span className="truncate">{siblingNext.title}</span>
              <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-surface-600">
          <ExternalLink className="h-3 w-3" aria-hidden="true" />
          信息来源：
          <button type="button" onClick={() => onOpenSource(entry.source_url || SOURCE_URL)} className="text-amber-300/70 underline decoration-amber-400/30 underline-offset-2 hover:text-amber-200">
            哔哩哔哩原神 WIKI · {entry.title}
          </button>
        </div>
        <div className="select-text break-all nl-fs-10 text-surface-700">{displayUrl(entry.source_url || SOURCE_URL)}</div>
      </footer>
    </div>
  )
}

// ═════════════════════════════════════════════════════════════════
export default function NorthlandLibrary({ initialData }) {
  const { query, devMode } = useDb()
  const [rows, setRows] = useState([])
  const [meta, setMeta] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [activeKey, setActiveKey] = useState(() => {
    const fromData = initialData && initialData.entryKey
    if (fromData) return fromData
    try { return localStorage.getItem(LAST_ENTRY_KEY) || '' } catch (_) { return '' }
  })
  const [expanded, setExpanded] = useState(() => new Set())
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    try { return localStorage.getItem('northland:sidebar') !== '0' } catch (_) { return true }
  })
  const [searchText, setSearchText] = useState('')
  const [results, setResults] = useState([])
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [toast, setToast] = useState(null)
  const [highlightQuery, setHighlightQuery] = useState(initialData?.query || '')
  const [fontSize, setFontSize] = useState(readFontSize)
  const [fontWeight, setFontWeight] = useState(readFontWeight)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const articleRef = useRef(null)
  const toastTimerRef = useRef(0)

  // 阅读排版偏好只影响本地阅读体验：存 localStorage，重启后保留。
  useEffect(() => {
    try { localStorage.setItem(FONT_SIZE_KEY, String(fontSize)) } catch (_) {}
  }, [fontSize])
  useEffect(() => {
    try { localStorage.setItem(FONT_WEIGHT_KEY, String(fontWeight)) } catch (_) {}
  }, [fontWeight])

  const settingsOverlay = useOverlay({
    open: settingsOpen,
    onClose: () => setSettingsOpen(false),
    label: '北陆图书馆设置',
    initialFocus: '[data-northland-settings-first]',
  })

  // 以用户选择的字重为基准，保留 UI 原有的 medium / semibold / bold 层级。
  // 值会写到根节点 CSS 变量，[data-northland-root] 下的 font-* 规则统一消费。
  const typographyStyle = useMemo(() => ({
    '--nl-size': `${fontSize}px`,
    '--nl-w-base': String(fontWeight),
    '--nl-w-medium': String(Math.min(900, fontWeight + 100)),
    '--nl-w-semibold': String(Math.min(900, fontWeight + 200)),
    '--nl-w-bold': String(Math.min(900, fontWeight + 300)),
  }), [fontSize, fontWeight])

  const weightLabel = FONT_WEIGHTS.find(item => item.value === fontWeight)?.label || '常规'

  const changeFontSize = useCallback((delta) => {
    setFontSize(prev => clampFontSize(prev + delta))
  }, [])
  const resetTypography = useCallback(() => {
    setFontSize(FONT_SIZE_DEFAULT)
    setFontWeight(400)
  }, [])

  const showToast = useCallback((type, text) => {
    setToast({ type, text })
    clearTimeout(toastTimerRef.current)
    toastTimerRef.current = setTimeout(() => setToast(null), 4200)
  }, [])

  useEffect(() => () => clearTimeout(toastTimerRef.current), [])

  const loadLibrary = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      const [entryRes, metaRes] = await Promise.all([
        query(`SELECT entry_key, parent_key, level, title, subtitle, path, content, summary,
                      sort_order, anchor, source_url
               FROM northland_entries
               ORDER BY sort_order, entry_key`),
        query('SELECT * FROM northland_meta WHERE id = 1'),
      ])
      const nextRows = entryRes.data || []
      setRows(nextRows)
      setMeta(metaRes.data?.[0] || null)
      setActiveKey(prev => (
        prev && nextRows.some(row => row.entry_key === prev) ? prev : ''
      ))
    } catch (e) {
      setLoadError(e.message || '读取词条失败')
    } finally {
      setLoading(false)
    }
  }, [query])

  useEffect(() => { loadLibrary() }, [loadLibrary])

  // 全局搜索再次唤起同一窗口时，initialData 会换成新的词条 / 关键词
  useEffect(() => {
    if (!initialData) return
    if (initialData.entryKey) setActiveKey(initialData.entryKey)
    if (initialData.query) setHighlightQuery(initialData.query)
  }, [initialData])

  const entryMap = useMemo(() => new Map(rows.map(row => [row.entry_key, row])), [rows])
  const childrenByParent = useMemo(() => {
    const map = new Map()
    for (const row of rows) {
      const parent = row.parent_key || ''
      if (!map.has(parent)) map.set(parent, [])
      map.get(parent).push(row)
    }
    return map
  }, [rows])
  const roots = useMemo(() => childrenByParent.get('') || [], [childrenByParent])
  const counts = useMemo(() => {
    const cache = new Map()
    for (const root of roots) countDescendants(childrenByParent, root.entry_key, cache)
    return cache
  }, [childrenByParent, roots])

  const activeEntry = activeKey ? entryMap.get(activeKey) : null
  const ancestors = useMemo(() => {
    if (!activeEntry) return []
    const list = []
    let node = entryMap.get(activeEntry.parent_key)
    while (node) {
      list.unshift(node)
      node = entryMap.get(node.parent_key)
    }
    return list
  }, [activeEntry, entryMap])
  const children = activeEntry ? (childrenByParent.get(activeEntry.entry_key) || []) : []
  const activeIndex = activeEntry ? rows.findIndex(row => row.entry_key === activeEntry.entry_key) : -1
  const siblingPrev = activeIndex > 0 ? rows[activeIndex - 1] : null
  const siblingNext = activeIndex >= 0 && activeIndex < rows.length - 1 ? rows[activeIndex + 1] : null

  const openEntry = useCallback((key) => {
    setActiveKey(key || '')
    setHighlightQuery('')
    try {
      if (key) localStorage.setItem(LAST_ENTRY_KEY, key)
      else localStorage.removeItem(LAST_ENTRY_KEY)
    } catch (_) {}
    requestAnimationFrame(() => articleRef.current?.scrollTo({ top: 0 }))
  }, [])

  const toggleEntry = useCallback((key) => {
    setExpanded(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])

  // 选中词条时展开它的祖先链
  useEffect(() => {
    if (!activeEntry) return
    const keys = []
    let node = entryMap.get(activeEntry.parent_key)
    while (node) { keys.push(node.entry_key); node = entryMap.get(node.parent_key) }
    if (!keys.length) return
    setExpanded(prev => {
      if (keys.every(key => prev.has(key))) return prev
      const next = new Set(prev)
      for (const key of keys) next.add(key)
      return next
    })
  }, [activeEntry, entryMap])

  // 目录里让当前词条保持可见（全局搜索直接定位深层词条时尤其需要）
  useEffect(() => {
    if (!activeKey) return undefined
    const timer = setTimeout(() => {
      try {
        const el = document.querySelector(`[data-tree-key="${CSS.escape(activeKey)}"]`)
        if (el) el.scrollIntoView({ block: 'nearest' })
      } catch (_) {}
    }, 120)
    return () => clearTimeout(timer)
  }, [activeKey, expanded])

  // 词条切换 / 高亮词变化后，滚到第一条命中
  useEffect(() => {
    if (!highlightQuery) return undefined
    const timer = setTimeout(() => {
      const mark = articleRef.current?.querySelector('mark')
      if (mark) mark.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }, 90)
    return () => clearTimeout(timer)
  }, [activeEntry?.entry_key, highlightQuery])

  useEffect(() => {
    try { localStorage.setItem('northland:sidebar', sidebarOpen ? '1' : '0') } catch (_) {}
  }, [sidebarOpen])

  // 数据库搜索（防抖）：标题 / 路径 / 正文三路 instr，多词 AND
  useEffect(() => {
    const text = searchText.trim()
    if (!text) {
      setResults([])
      setSearchError('')
      setSearching(false)
      return undefined
    }
    let cancelled = false
    setSearching(true)
    const timer = setTimeout(async () => {
      const terms = text.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6)
      if (terms.length === 0) { setSearching(false); return }
      const where = terms
        .map(() => '(instr(lower(title), ?) > 0 OR instr(lower(path), ?) > 0 OR instr(lower(content), ?) > 0 OR instr(lower(subtitle), ?) > 0)')
        .join(' AND ')
      const params = terms.flatMap(term => [term, term, term, term])
      try {
        const res = await query(
          `SELECT entry_key, parent_key, level, title, subtitle, path, summary, content, sort_order
             FROM northland_entries
            WHERE ${where}
            ORDER BY sort_order
            LIMIT 120`,
          params,
        )
        if (cancelled) return
        const lower = text.toLowerCase()
        const data = [...(res.data || [])].sort((a, b) => {
          const at = String(a.title || '').toLowerCase().includes(lower) ? 0 : 1
          const bt = String(b.title || '').toLowerCase().includes(lower) ? 0 : 1
          return at - bt || (a.sort_order || 0) - (b.sort_order || 0)
        })
        setResults(data)
        setSearchError('')
      } catch (e) {
        if (!cancelled) {
          setResults([])
          setSearchError(e.message || '搜索失败')
        }
      } finally {
        if (!cancelled) setSearching(false)
      }
    }, 160)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [searchText, query])

  const openFromSearch = useCallback((entryKey) => {
    setHighlightQuery(searchText.trim())
    setSearchText('')
    setActiveKey(entryKey)
    try { localStorage.setItem(LAST_ENTRY_KEY, entryKey) } catch (_) {}
    requestAnimationFrame(() => articleRef.current?.scrollTo({ top: 0 }))
  }, [searchText])

  const handleSync = useCallback(async () => {
    if (syncing) return
    if (!devMode) {
      showToast('warn', '同步功能仅开发者模式可用。请在「设置 → 高级设置」中开启开发者模式。')
      return
    }
    if (!window.electronAPI?.northlandSync) {
      showToast('error', '当前环境不支持同步（缺少主进程接口）。')
      return
    }
    setSyncing(true)
    try {
      const res = await window.electronAPI.northlandSync()
      if (res?.success) {
        setSearchText('')
        await loadLibrary()
        showToast('success', `已同步 ${res.count} 个词条${res.revid ? ` · rev ${String(res.revid).slice(0, 8)}` : ''}`)
      } else {
        showToast('error', res?.error || '同步失败')
      }
    } catch (e) {
      showToast('error', e.message || '同步失败')
    } finally {
      setSyncing(false)
    }
  }, [devMode, loadLibrary, showToast, syncing])

  const updateSearch = useCallback((value) => {
    setSearchText(value)
    if (!value.trim()) setHighlightQuery('')
  }, [])

  return (
    <div
      className="relative flex h-full min-h-0 flex-col bg-surface-950/40"
      data-northland-root=""
      data-northland-font-size={fontSize}
      data-northland-font-weight={fontWeight}
      style={typographyStyle}
    >
      {/* ── Header ── */}
      <header className="relative z-10 shrink-0 border-b border-white/5 bg-gradient-to-r from-stone-900/90 via-surface-900/80 to-surface-900/60 backdrop-blur-xl">
        <div className="flex items-center gap-3 px-4 py-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-400/25 bg-gradient-to-br from-amber-600/35 to-stone-800 shadow-lg">
            <LibraryBig className="h-5 w-5 text-amber-200" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => openEntry('')} className="truncate nl-fs-14 font-semibold tracking-wide text-surface-100 hover:text-amber-200" title="返回北陆图书馆总览">
                北陆图书馆
              </button>
              <span className="hidden rounded-full border border-amber-400/20 bg-amber-500/10 px-1.5 py-0.5 nl-fs-9 text-amber-200/80 sm:inline">
                原神考据智库
              </span>
            </div>
            <p className="truncate nl-fs-10 text-surface-500">提瓦特的知识与记忆 · 数据保存在基准库</p>
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => openExternal(meta?.source_url || SOURCE_URL)}
              className="hidden items-center gap-1 rounded-lg border border-surface-700 bg-surface-800/50 px-2 py-1.5 nl-fs-10 text-surface-400 transition-colors hover:border-amber-500/30 hover:text-amber-200 sm:inline-flex"
              title={`信息来源：${SOURCE_LABEL}\n${SOURCE_URL}`}
            >
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
              信息来源
            </button>
            <button
              type="button"
              onClick={handleSync}
              disabled={syncing}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 nl-fs-10 transition-colors ${
                devMode
                  ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/15'
                  : 'border-surface-700 bg-surface-800/50 text-surface-500 hover:text-surface-300'
              }`}
              title={devMode ? '从 WIKI 拉取最新页面，写入基准库' : '同步功能仅开发者模式可用'}
            >
              {syncing ? <Loader2 className="h-3 w-3 animate-spin" /> : devMode ? <RefreshCw className="h-3 w-3" /> : <Lock className="h-3 w-3" />}
              <span className="hidden sm:inline">{syncing ? '同步中' : '同步'}</span>
              {!devMode && <span className="nl-fs-9 text-surface-600">DEV</span>}
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex items-center justify-center rounded-lg border border-surface-700 bg-surface-800/50 p-1.5 text-surface-400 transition-colors hover:text-surface-100"
              aria-label="打开北陆图书馆设置"
              title="北陆图书馆设置（字号 / 字重）"
            >
              <Settings2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setSidebarOpen(open => !open)}
              className="inline-flex items-center justify-center rounded-lg border border-surface-700 bg-surface-800/50 p-1.5 text-surface-400 transition-colors hover:text-surface-100"
              title={sidebarOpen ? '收起目录' : '展开目录'}
              aria-label={sidebarOpen ? '收起目录' : '展开目录'}
            >
              {sidebarOpen ? <PanelLeftClose className="h-3.5 w-3.5" /> : <PanelLeftOpen className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>
        {toast && (
          <div className={`flex items-center gap-2 border-t px-4 py-1.5 nl-fs-11 ${
            toast.type === 'success' ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-300'
              : toast.type === 'warn' ? 'border-amber-500/20 bg-amber-500/10 text-amber-200'
              : 'border-red-500/20 bg-red-500/10 text-red-300'
          }`}>
            {toast.type === 'success' ? <Sparkles className="h-3 w-3 shrink-0" /> : <CircleAlert className="h-3 w-3 shrink-0" />}
            <span className="min-w-0">{toast.text}</span>
            <button type="button" onClick={() => setToast(null)} className="ml-auto rounded p-0.5 hover:bg-white/10" aria-label="关闭提示">
              <X className="h-3 w-3" />
            </button>
          </div>
        )}
      </header>

      <div className="flex min-h-0 flex-1">
        {/* ── 左侧目录 / 搜索 ── */}
        {sidebarOpen && (
          <aside className="flex w-[268px] shrink-0 flex-col border-r border-white/5 bg-surface-900/40">
            <div className="shrink-0 border-b border-white/5 p-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-surface-500" aria-hidden="true" />
                <input
                  value={searchText}
                  onChange={event => updateSearch(event.target.value)}
                  onKeyDown={event => {
                    if (event.key === 'Escape') {
                      event.preventDefault()
                      updateSearch('')
                      event.currentTarget.blur()
                    }
                  }}
                  placeholder="搜索词条 / 正文…"
                  aria-label="搜索北陆图书馆词条与正文"
                  className="w-full rounded-lg border border-surface-700 bg-surface-800/60 py-1.5 pl-8 pr-7 nl-fs-12 text-surface-200 placeholder:text-surface-600 focus:border-amber-500/40 focus:outline-none focus:ring-1 focus:ring-amber-500/20"
                />
                {searchText && (
                  <button
                    type="button"
                    onClick={() => updateSearch('')}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-surface-500 hover:text-surface-200"
                    aria-label="清空搜索"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
              <div className="mt-1.5 flex items-center gap-1.5 nl-fs-9 text-surface-600">
                {searchText ? (
                  searching ? <><Loader2 className="h-2.5 w-2.5 animate-spin" /> 正在检索基准库…</>
                    : <><span>{results.length}</span> 个匹配词条 · 点击定位并高亮</>
                ) : (
                  <><Hash className="h-2.5 w-2.5" /> {rows.length} 个词条 · {roots.length} 个编目</>
                )}
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-1.5 py-2">
              {searchText ? (
                searchError ? (
                  <div className="px-2 py-4 nl-fs-11 leading-relaxed text-red-300/80">{searchError}</div>
                ) : results.length === 0 && !searching ? (
                  <div className="px-2 py-8 text-center nl-fs-11 text-surface-600">
                    <Search className="mx-auto h-4 w-4 text-surface-700" />
                    <p className="mt-2">没有找到「{searchText}」</p>
                  </div>
                ) : (
                  <div className="space-y-1">
                    {results.map(item => {
                      const kind = kindOf(item.level)
                      return (
                        <button
                          key={item.entry_key}
                          type="button"
                          onClick={() => openFromSearch(item.entry_key)}
                          className="w-full rounded-lg border border-transparent px-2 py-1.5 text-left transition-colors hover:border-surface-700 hover:bg-surface-800/60"
                        >
                          <div className="flex items-center gap-1.5">
                            <span className={`shrink-0 rounded border px-1 nl-fs-9 leading-4 ${kind.tone}`}>{kind.short}</span>
                            <span className="min-w-0 flex-1 truncate nl-fs-12 text-surface-200">
                              <RichText text={item.title} highlight={searchText} links={false} />
                            </span>
                          </div>
                          <p className="mt-0.5 truncate nl-fs-9 text-surface-600">{item.path}</p>
                          <p className="mt-1 line-clamp-3 nl-fs-10 leading-relaxed text-surface-500">
                            <RichText text={excerptAround(item.content || item.summary, searchText, 180)} highlight={searchText} links={false} />
                          </p>
                        </button>
                      )
                    })}
                  </div>
                )
              ) : (
                <div className="space-y-0.5" role="tree" aria-label="北陆图书馆目录">
                  {roots.map(root => (
                    <TreeNode
                      key={root.entry_key}
                      entry={root}
                      depth={0}
                      childrenByParent={childrenByParent}
                      expanded={expanded}
                      activeKey={activeKey}
                      onToggle={toggleEntry}
                      onOpen={openEntry}
                      counts={counts}
                    />
                  ))}
                </div>
              )}
            </div>

            <div className="shrink-0 border-t border-white/5 px-3 py-2 nl-fs-9 leading-relaxed text-surface-600">
              <div>基准库 · {rows.length} 词条</div>
              <div className="truncate">同步于 {formatDateTime(meta?.last_synced_at)}</div>
            </div>
          </aside>
        )}

        {/* ── 正文区 ── */}
        <section ref={articleRef} className="min-w-0 flex-1 overflow-y-auto">
          {loading ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-surface-500">
              <Loader2 className="h-6 w-6 animate-spin text-amber-400/60" />
              <p className="nl-fs-12">正在翻阅馆藏…</p>
            </div>
          ) : loadError ? (
            <div className="mx-auto mt-16 max-w-md rounded-2xl border border-red-500/20 bg-red-500/5 px-6 py-8 text-center">
              <CircleAlert className="mx-auto h-7 w-7 text-red-400/70" />
              <p className="mt-3 nl-fs-14 text-surface-200">词条读取失败</p>
              <p className="mt-1 break-words nl-fs-11 leading-relaxed text-surface-500">{loadError}</p>
              <p className="mt-3 nl-fs-11 text-surface-500">若基准库里还没有北陆图书馆表，请先在设置中「更新数据库」，或开启开发者模式后点击同步。</p>
              <button type="button" onClick={loadLibrary} className="mt-4 rounded-lg border border-surface-700 bg-surface-800 px-3 py-1.5 nl-fs-12 text-surface-200 hover:bg-surface-700">
                重新读取
              </button>
            </div>
          ) : rows.length === 0 ? (
            <div className="mx-auto mt-16 max-w-md rounded-2xl border border-surface-800 bg-surface-900/40 px-6 py-10 text-center">
              <LibraryBig className="mx-auto h-8 w-8 text-amber-300/50" />
              <p className="mt-3 nl-fs-14 text-surface-200">馆藏为空</p>
              <p className="mt-1 nl-fs-11 leading-relaxed text-surface-500">
                基准库还没有北陆图书馆词条。请在设置 → 通用中「更新数据库」，或在开发者模式下点击右上角「同步」。
              </p>
              <button
                type="button"
                onClick={handleSync}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-1.5 nl-fs-12 text-emerald-300 hover:bg-emerald-500/15"
              >
                <RefreshCw className="h-3.5 w-3.5" /> 从 WIKI 同步
              </button>
            </div>
          ) : activeEntry ? (
            <EntryView
              entry={activeEntry}
              ancestors={ancestors}
              children={children}
              siblingPrev={siblingPrev}
              siblingNext={siblingNext}
              highlight={highlightQuery}
              onOpen={openEntry}
              onOpenSource={openExternal}
              counts={counts}
            />
          ) : (
            <Overview
              meta={meta}
              roots={roots}
              entryCount={rows.length}
              counts={counts}
              onOpen={openEntry}
              onSync={handleSync}
              syncing={syncing}
              devMode={devMode}
            />
          )}
        </section>
      </div>

      {/* ── 设置抽屉：字号 / 字重（作用于整个小程序） ── */}
      {settingsOpen && (
        <div
          ref={settingsOverlay.overlayRef}
          {...settingsOverlay.overlayProps}
          className="absolute inset-0 z-30 flex justify-end bg-black/45 backdrop-blur-[2px] animate-fade-in"
          onMouseDown={event => { if (event.target === event.currentTarget) setSettingsOpen(false) }}
        >
          <div
            data-northland-settings=""
            className="flex h-full w-[min(360px,92%)] flex-col border-l border-white/10 bg-surface-900/95 shadow-2xl animate-slide-in-right"
            onMouseDown={event => event.stopPropagation()}
          >
            <header className="flex shrink-0 items-center gap-2.5 border-b border-white/5 px-4 py-3">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-amber-400/25 bg-gradient-to-br from-amber-600/30 to-stone-800">
                <Settings2 className="h-4 w-4 text-amber-200" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="nl-fs-14 font-semibold text-surface-100">北陆图书馆设置</h2>
                <p className="nl-fs-9 text-surface-500">字号与字重作用于整个小程序</p>
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="rounded-lg p-1 text-surface-500 transition-colors hover:bg-white/10 hover:text-surface-100"
                aria-label="关闭设置"
                title="关闭设置"
              >
                <X className="h-4 w-4" />
              </button>
            </header>

            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
              <section>
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 nl-fs-11 font-medium text-surface-300">
                    <Type className="h-3.5 w-3.5 text-amber-300/70" aria-hidden="true" />
                    文字大小
                  </span>
                  <span className="rounded-md border border-surface-700 bg-surface-800/60 px-1.5 py-0.5 font-mono nl-fs-11 text-surface-300">
                    {fontSize}px
                  </span>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => changeFontSize(-1)}
                    disabled={fontSize <= FONT_SIZE_MIN}
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-surface-700 bg-surface-800/60 text-surface-300 transition-colors hover:border-surface-500 hover:text-surface-100 disabled:cursor-not-allowed disabled:opacity-30"
                    aria-label="减小字号"
                    title={fontSize <= FONT_SIZE_MIN ? `已是最小字号 ${FONT_SIZE_MIN}px` : '减小字号'}
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <input
                    data-northland-settings-first=""
                    type="range"
                    min={FONT_SIZE_MIN}
                    max={FONT_SIZE_MAX}
                    step="1"
                    value={fontSize}
                    onChange={event => setFontSize(clampFontSize(event.target.value))}
                    className="h-1.5 min-w-0 flex-1 cursor-pointer accent-amber-400"
                    aria-label="文字大小"
                    title={`拖动调整整个小程序字号（当前 ${fontSize}px）`}
                  />
                  <button
                    type="button"
                    onClick={() => changeFontSize(1)}
                    disabled={fontSize >= FONT_SIZE_MAX}
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-surface-700 bg-surface-800/60 text-surface-300 transition-colors hover:border-surface-500 hover:text-surface-100 disabled:cursor-not-allowed disabled:opacity-30"
                    aria-label="增大字号"
                    title={fontSize >= FONT_SIZE_MAX ? `已是最大字号 ${FONT_SIZE_MAX}px` : '增大字号'}
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="mt-1 flex justify-between nl-fs-9 text-surface-600">
                  <span>{FONT_SIZE_MIN}px</span>
                  <span>默认 {FONT_SIZE_DEFAULT}px</span>
                  <span>{FONT_SIZE_MAX}px</span>
                </div>
              </section>

              <section>
                <div className="nl-fs-11 font-medium text-surface-300">文字粗细</div>
                <div className="mt-2 grid grid-cols-3 gap-1.5">
                  {FONT_WEIGHTS.map(item => {
                    const active = item.value === fontWeight
                    return (
                      <button
                        key={item.value}
                        type="button"
                        onClick={() => setFontWeight(item.value)}
                        aria-pressed={active}
                        className={`rounded-lg border px-2 py-2 nl-fs-11 transition-colors ${
                          active
                            ? 'border-amber-400/35 bg-amber-500/10 text-amber-200'
                            : 'border-surface-700 bg-surface-800/50 text-surface-400 hover:border-surface-500 hover:text-surface-200'
                        }`}
                        style={{ fontWeight: item.value }}
                        title={`文字粗细：${item.label}（${item.value}）`}
                      >
                        {item.label}
                      </button>
                    )
                  })}
                </div>
                <p className="mt-1.5 nl-fs-9 leading-relaxed text-surface-600">
                  以所选字重为基准，标题与强调文字仍保持更粗一级。
                </p>
              </section>

              <section>
                <div className="nl-fs-11 font-medium text-surface-300">预览</div>
                <div className="mt-2 rounded-xl border border-surface-700 bg-surface-800/50 px-3 py-3" style={{ fontFamily: '"Songti SC","Noto Serif SC",serif' }}>
                  <p className="nl-fs-14 leading-relaxed text-surface-200" style={{ fontWeight: 'var(--nl-w-medium)' }}>
                    北陆图书馆是提瓦特大陆最大，馆藏最为丰富的图书馆。
                  </p>
                  <p className="mt-2 nl-fs-10 text-surface-500">
                    字号 {fontSize}px · 字重 {weightLabel}（{fontWeight}）
                  </p>
                </div>
              </section>

              <button
                type="button"
                onClick={resetTypography}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-surface-700 bg-surface-800/60 px-3 py-2 nl-fs-11 text-surface-300 transition-colors hover:border-surface-500 hover:text-surface-100"
                title={`恢复默认阅读排版（${FONT_SIZE_DEFAULT}px / 常规）`}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                恢复默认（{FONT_SIZE_DEFAULT}px / 常规）
              </button>

              <p className="nl-fs-9 leading-relaxed text-surface-600">
                设置只影响北陆图书馆小程序，保存在本机；窗口标题栏与侧栏属于终端外壳，不随此设置缩放。
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
