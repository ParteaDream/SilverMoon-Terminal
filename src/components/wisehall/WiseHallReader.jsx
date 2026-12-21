import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft, Check, ChevronRight, Copy, ExternalLink, Loader2, Sparkles, X,
} from 'lucide-react'
import useOverlay from '../../hooks/useOverlay'
import WiseHallContent from './WiseHallContent'
import { buildWisehallCitation, wisehallSectionUrl } from '../../utils/wisehallContent'

const HEADING_CLASS = {
  2: 'text-[21px] font-semibold text-amber-100/95',
  3: 'text-[17px] font-semibold text-surface-100',
  4: 'text-[15px] font-semibold text-surface-100',
  5: 'text-[14px] font-semibold text-surface-200',
}

function SectionHeading({ section }) {
  const level = Math.min(5, Math.max(2, Number(section.level) || 2))
  const className = HEADING_CLASS[level] || HEADING_CLASS[2]
  if (section.level <= 1) {
    return <div className="mb-2 text-[10px] font-medium uppercase tracking-[0.22em] text-surface-500">导语</div>
  }
  return (
    <h3 className={`${className} ${level === 2 ? 'border-l-2 border-amber-500/60 pl-3' : ''}`}>
      {section.title}
    </h3>
  )
}

export default function WiseHallReader({
  page,
  sections = [],
  footnotes = {},
  moduleLabel = '日月全事',
  backLabel = '返回',
  onBack,
  navItems = [],
  activePageKey,
  onSelectPage,
  onAskAi,
  onOpenSource,
  loading = false,
  error = '',
  focusSectionKey = '',
}) {
  const scrollRef = useRef(null)
  const sectionRefs = useRef(new Map())
  const [activeSection, setActiveSection] = useState('')
  const [preview, setPreview] = useState(null)
  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef(null)

  const imageOverlay = useOverlay({
    open: Boolean(preview),
    onClose: () => setPreview(null),
    label: preview?.caption || preview?.alt || '图片预览',
    initialFocus: '[data-wisehall-image-close]',
  })

  const activeSectionRow = sections.find(section => section.section_key === activeSection) || null

  useEffect(() => {
    setActiveSection('')
    if (scrollRef.current) scrollRef.current.scrollTop = 0
  }, [page?.page_key])

  useEffect(() => () => clearTimeout(copyTimerRef.current), [])

  const handleScroll = useCallback(() => {
    const container = scrollRef.current
    if (!container) return
    const containerTop = container.getBoundingClientRect().top
    let current = ''
    for (const section of sections) {
      const node = sectionRefs.current.get(section.section_key)
      if (!node) continue
      const offset = node.getBoundingClientRect().top - containerTop
      if (offset <= 96) current = section.section_key
      else break
    }
    setActiveSection(prev => (prev === current ? prev : current))
  }, [sections])

  useEffect(() => {
    if (!focusSectionKey || sections.length === 0) return
    const timer = setTimeout(() => {
      const node = sectionRefs.current.get(focusSectionKey)
      if (node) node.scrollIntoView({ block: 'start', behavior: 'auto' })
    }, 80)
    return () => clearTimeout(timer)
  }, [focusSectionKey, sections])

  const scrollToSection = useCallback((sectionKey) => {
    const node = sectionRefs.current.get(sectionKey)
    if (!node) return
    node.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [])

  const scrollToFootnote = useCallback((n) => {
    const node = document.getElementById(`wisehall-fn-${page?.page_key}-${n}`)
    if (node) node.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [page?.page_key])

  const copyCitation = useCallback(async () => {
    const citation = buildWisehallCitation({ page, section: activeSectionRow })
    const markCopied = () => {
      setCopied(true)
      clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => setCopied(false), 2200)
    }
    try {
      await navigator.clipboard.writeText(citation)
      markCopied()
    } catch (_) {
      // 系统拒绝剪贴板时退回隐藏 textarea + execCommand；不能再弹 window.prompt（Electron 不支持）
      try {
        const area = document.createElement('textarea')
        area.value = citation
        area.setAttribute('readonly', '')
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        document.execCommand('copy')
        area.remove()
        markCopied()
      } catch (_) {}
    }
  }, [page, activeSectionRow])

  const openSource = useCallback(() => {
    const url = wisehallSectionUrl(page, activeSectionRow)
    if (onOpenSource) onOpenSource(url)
    else window.electronAPI?.openExternal?.(url)
  }, [page, activeSectionRow, onOpenSource])

  const footnoteMap = useMemo(() => {
    if (Array.isArray(footnotes)) {
      return Object.fromEntries(footnotes.map(item => [Number(item.n), item.text]))
    }
    return footnotes || {}
  }, [footnotes])

  const footnoteEntries = useMemo(
    () => Object.entries(footnoteMap)
      .map(([n, text]) => [Number(n), text])
      .filter(([n]) => Number.isFinite(n))
      .sort((a, b) => a[0] - b[0]),
    [footnoteMap],
  )

  return (
    <div data-wisehall-reader="true" className="relative flex h-full min-h-0 bg-surface-950">
      <aside className="flex w-60 shrink-0 flex-col border-r border-surface-800/70 bg-surface-900/30">
        <div className="flex items-center gap-2 border-b border-surface-800/70 px-3 py-2.5">
          {onBack ? (
            <button
              type="button"
              onClick={onBack}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-surface-400 transition-colors hover:bg-surface-800 hover:text-surface-100"
              title={backLabel}
              aria-label={backLabel}
            >
              <ArrowLeft size={15} />
            </button>
          ) : null}
          <div className="min-w-0">
            <div className="truncate text-[11px] font-medium text-surface-300">{backLabel}</div>
            <div className="truncate text-[10px] text-surface-500">日月全事 · {moduleLabel}</div>
          </div>
        </div>

        {navItems.length > 0 && (
          <div className="border-b border-surface-800/70 p-2">
            <div className="px-1 pb-1.5 text-[10px] uppercase tracking-[0.18em] text-surface-500">分篇</div>
            <div className="grid grid-cols-2 gap-1">
              {navItems.map(item => {
                const itemKey = item.key || item.pageKey
                const active = itemKey === activePageKey
                return (
                  <button
                    key={itemKey}
                    type="button"
                    onClick={() => onSelectPage?.(itemKey)}
                    className={`flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1.5 text-left text-[11px] transition-colors ${
                      active
                        ? 'bg-amber-500/15 text-amber-100 ring-1 ring-amber-500/30'
                        : 'text-surface-400 hover:bg-surface-800/70 hover:text-surface-200'
                    }`}
                    title={item.title}
                  >
                    <span className="shrink-0 text-[12px] leading-none">{item.icon || '·'}</span>
                    <span className="truncate">{item.label || item.title}</span>
                  </button>
                )
              })}
            </div>
          </div>
        )}

        <nav aria-label="本章目录" className="min-h-0 flex-1 overflow-y-auto p-2">
          <div className="px-1 pb-1.5 text-[10px] uppercase tracking-[0.18em] text-surface-500">本章目录</div>
          {loading ? (
            <div className="flex items-center gap-2 px-1 py-3 text-[11px] text-surface-500">
              <Loader2 size={12} className="animate-spin" /> 正在读取…
            </div>
          ) : sections.length === 0 ? (
            <div className="px-1 py-3 text-[11px] text-surface-500">暂无章节</div>
          ) : sections.map(section => {
            const active = section.section_key === activeSection
            const level = Math.max(1, Math.min(4, Number(section.level) || 1))
            return (
              <button
                key={section.section_key}
                type="button"
                onClick={() => scrollToSection(section.section_key)}
                className={`mb-0.5 block w-full truncate rounded-md py-1.5 pr-2 text-left text-[11.5px] leading-snug transition-colors ${
                  active
                    ? 'bg-amber-500/15 font-medium text-amber-100'
                    : 'text-surface-400 hover:bg-surface-800/60 hover:text-surface-200'
                }`}
                style={{ paddingLeft: `${8 + (level - 1) * 10}px` }}
                title={section.title}
              >
                {section.title}
              </button>
            )
          })}
        </nav>
      </aside>

      {/* data-search-highlight-scope：全局搜索命中日月全事正文时，SearchHighlightHost
          只在这个滚动容器里找词并画金框（窗口挂在 /terminal 上，不在 main 里） */}
      <div ref={scrollRef} onScroll={handleScroll} data-search-highlight-scope className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[880px] px-7 py-6">
          {error ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-[12.5px] text-rose-200">
              {error}
            </div>
          ) : null}

          <header className="border-b border-surface-800/60 pb-5">
            <div className="flex items-center gap-1.5 text-[11px] text-surface-500">
              {onBack ? (
                <button type="button" onClick={onBack} className="transition-colors hover:text-surface-300">
                  {backLabel}
                </button>
              ) : (
                <span>{backLabel}</span>
              )}
              <ChevronRight size={11} />
              <span>{moduleLabel}</span>
            </div>
            <h1 className="mt-2.5 text-[26px] font-semibold leading-snug text-surface-50">
              {page?.title || '正在载入…'}
            </h1>
            {page?.subtitle ? (
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-surface-400">{page.subtitle}</p>
            ) : null}
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-surface-500">
              <span>{page?.section_count || sections.length} 节</span>
              <span className="text-surface-700">·</span>
              <span>{Number(page?.word_count || 0).toLocaleString('zh-CN')} 字</span>
              {page?.footnote_count ? (
                <>
                  <span className="text-surface-700">·</span>
                  <span>{page.footnote_count} 条脚注</span>
                </>
              ) : null}
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onAskAi?.(activeSectionRow)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1.5 text-[11.5px] font-medium text-amber-100 transition-colors hover:bg-amber-500/25"
              >
                <Sparkles size={13} /> 问 AI
              </button>
              <button
                type="button"
                onClick={copyCitation}
                className="inline-flex items-center gap-1.5 rounded-lg border border-surface-700/70 bg-surface-800/50 px-2.5 py-1.5 text-[11.5px] text-surface-300 transition-colors hover:border-surface-600 hover:text-surface-100"
              >
                {copied ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
                {copied ? '已复制引用' : '复制引用'}
              </button>
              <button
                type="button"
                onClick={openSource}
                className="inline-flex items-center gap-1.5 rounded-lg border border-surface-700/70 bg-surface-800/50 px-2.5 py-1.5 text-[11.5px] text-surface-300 transition-colors hover:border-surface-600 hover:text-surface-100"
              >
                <ExternalLink size={13} /> 查看原文
              </button>
            </div>
          </header>

          <article className="pb-4 pt-2">
            {loading && sections.length === 0 ? (
              <div className="flex items-center gap-2 py-10 text-[12px] text-surface-500">
                <Loader2 size={14} className="animate-spin" /> 正在载入《{page?.title}》…
              </div>
            ) : sections.map((section, index) => {
              const level = Number(section.level) || 1
              const isFirst = index === 0
              return (
                <section
                  key={section.section_key}
                  ref={node => {
                    if (node) sectionRefs.current.set(section.section_key, node)
                    else sectionRefs.current.delete(section.section_key)
                  }}
                  className={
                    level <= 1
                      ? 'pt-4'
                      : level === 2
                        ? `${isFirst ? 'pt-4' : 'mt-8 border-t border-surface-800/50 pt-6'}`
                        : 'mt-6'
                  }
                  style={{ scrollMarginTop: '18px' }}
                >
                  <SectionHeading section={section} />
                  <WiseHallContent
                    content={section.content}
                    footnotes={footnoteMap}
                    onFootnote={scrollToFootnote}
                    onImage={setPreview}
                  />
                </section>
              )
            })}
          </article>

          {footnoteEntries.length > 0 && (
            <section className="mt-10 border-t border-surface-800/60 pt-5">
              <h3 className="text-[12px] font-semibold uppercase tracking-[0.16em] text-surface-400">脚注</h3>
              <ol className="mt-3 space-y-2">
                {footnoteEntries.map(([n, text]) => (
                  <li
                    key={n}
                    id={`wisehall-fn-${page?.page_key}-${n}`}
                    className="flex gap-2 text-[12.5px] leading-relaxed text-surface-400"
                    style={{ scrollMarginTop: '24px' }}
                  >
                    <span className="mt-0.5 inline-flex h-4 min-w-[16px] shrink-0 items-center justify-center rounded bg-surface-800 px-1 text-[10px] text-amber-200/80">
                      {n}
                    </span>
                    <span>{text}</span>
                  </li>
                ))}
              </ol>
            </section>
          )}

          <footer className="mt-8 flex flex-wrap items-center justify-between gap-2 border-t border-surface-800/50 pt-4 text-[10.5px] text-surface-600">
            <span>内容来自「日月全事」· 仅供学习交流</span>
            <a
              href={wisehallSectionUrl(page, null)}
              onClick={event => {
                event.preventDefault()
                openSource()
              }}
              className="inline-flex items-center gap-1 transition-colors hover:text-surface-400"
            >
              genshinlore.makotowu.cn <ExternalLink size={10} />
            </a>
          </footer>
        </div>
      </div>

      {preview && (
        <div
          className="absolute inset-0 z-40 flex items-center justify-center bg-black/80 p-8 backdrop-blur-sm animate-fade-in"
          ref={imageOverlay.overlayRef}
          {...imageOverlay.overlayProps}
          onClick={() => setPreview(null)}
        >
          <button
            type="button"
            data-wisehall-image-close
            onClick={() => setPreview(null)}
            className="absolute right-4 top-4 grid h-8 w-8 place-items-center rounded-full bg-surface-800/80 text-surface-300 transition-colors hover:bg-surface-700 hover:text-surface-50"
            title="关闭"
            aria-label="关闭图片预览"
          >
            <X size={16} />
          </button>
          <figure className="flex max-h-full max-w-full flex-col items-center" onClick={event => event.stopPropagation()}>
            <img
              src={preview.url}
              alt={preview.alt || ''}
              className="max-h-[78vh] max-w-full rounded-lg border border-surface-700/60 object-contain"
            />
            {(preview.caption || preview.alt) && (
              <figcaption className="mt-3 text-center text-[12px] text-surface-400">
                {preview.caption || preview.alt}
              </figcaption>
            )}
          </figure>
        </div>
      )}
    </div>
  )
}
