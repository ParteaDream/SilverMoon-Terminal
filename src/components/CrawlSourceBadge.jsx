import { Fragment } from 'react'
import { Globe } from 'lucide-react'
import { crawlSourceEntryTitle, resolveCrawlSources } from '../utils/crawlSources'

/**
 * 爬取源徽标
 *
 * 用在每个爬虫 / 同步入口上，hover 可看到完整域名与用途，点击打开来源站点。
 * variant="plain" 用于世界树 / 祈愿站这类信息密度很高的小字号界面。
 *
 * 一个入口同时使用多个来源时（如角色语音 = bilibili wiki 文本 + 米游社观测枢音频），
 * 每个来源必须保持独立的点击区域，各自打开自己的站点，不能拼成一行只开第一个。
 */
export default function CrawlSourceBadge({
  sources,
  prefix = '数据源',
  variant = 'chip',
  className = '',
}) {
  const list = resolveCrawlSources(sources)
  if (list.length === 0) return null

  const base = variant === 'plain'
    ? 'inline-flex items-center gap-1 text-[10px] leading-none text-surface-500 transition-colors'
    : 'inline-flex items-center gap-1 rounded-full border border-surface-700/70 bg-surface-800/50 px-2 py-0.5 text-[10px] leading-none text-surface-400 transition-colors'
  const interactive = ' hover:text-surface-200 hover:border-surface-500'

  const open = (event, url) => {
    event.stopPropagation()
    window.electronAPI?.openExternal?.(url)
  }

  // 单来源保持原样：图标 + 前缀 + 名称在同一个可点击区域内。
  if (list.length === 1) {
    const item = list[0]
    const label = `${prefix ? `${prefix} ` : ''}${item.label}`
    const title = `${crawlSourceEntryTitle(item)}${item.url ? `\n\n点击打开 ${item.label} 站点` : ''}`

    if (!item.url) {
      return (
        <span className={`${base} ${className}`} title={title}>
          <Globe size={10} className="shrink-0" aria-hidden="true" />
          <span className="whitespace-nowrap">{label}</span>
        </span>
      )
    }

    return (
      <button
        type="button"
        onClick={event => open(event, item.url)}
        title={title}
        aria-label={`${label}，点击打开 ${item.label} 站点`}
        className={`${base}${interactive} ${className}`}
      >
        <Globe size={10} className="shrink-0" aria-hidden="true" />
        <span className="whitespace-nowrap">{label}</span>
      </button>
    )
  }

  // 多来源：逐个渲染，每个有 URL 的来源都是独立按钮。
  // plain 变体压缩成一行「🌐 源 A · B」，chip 变体拆成多枚胶囊。
  if (variant === 'plain') {
    return (
      <span className={`inline-flex flex-wrap items-center gap-1 text-[10px] leading-none text-surface-500 ${className}`}>
        <Globe size={10} className="shrink-0" aria-hidden="true" />
        {prefix ? <span className="whitespace-nowrap">{prefix}</span> : null}
        {list.map((item, index) => (
          <Fragment key={`${item.label}-${index}`}>
            {index > 0 && <span className="text-surface-600" aria-hidden="true">·</span>}
            {item.url ? (
              <button
                type="button"
                onClick={event => open(event, item.url)}
                title={`${crawlSourceEntryTitle(item)}\n\n点击打开 ${item.label} 站点`}
                className="inline-flex items-center text-[10px] leading-none text-surface-500 transition-colors hover:text-surface-200"
              >
                {item.label}
              </button>
            ) : (
              <span className="whitespace-nowrap" title={crawlSourceEntryTitle(item)}>{item.label}</span>
            )}
          </Fragment>
        ))}
      </span>
    )
  }

  return (
    <span className={`inline-flex flex-wrap items-center gap-1 ${className}`}>
      {list.map((item, index) => {
        const label = index === 0 && prefix ? `${prefix} ${item.label}` : item.label
        const title = `${crawlSourceEntryTitle(item)}${item.url ? `\n\n点击打开 ${item.label} 站点` : ''}`
        const content = (
          <>
            <Globe size={10} className="shrink-0" aria-hidden="true" />
            <span className="whitespace-nowrap">{label}</span>
          </>
        )

        if (!item.url) {
          return <span key={`${item.label}-${index}`} className={base} title={title}>{content}</span>
        }
        return (
          <button
            key={`${item.label}-${index}`}
            type="button"
            onClick={event => open(event, item.url)}
            title={title}
            className={`${base}${interactive}`}
          >
            {content}
          </button>
        )
      })}
    </span>
  )
}
