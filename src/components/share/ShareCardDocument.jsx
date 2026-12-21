// ═════════════════════════════════════════════════════════════════
// ShareCardDocument.jsx — 分享卡的 DOM 版本
//
// 分享图不再用 canvas 重画一套纯文本，而是真的渲染一张 DOM 卡片：
//   · 富文本走 ColoredSpan（[color] / [b] / [i] / [note] 原样还原）；
//   · 图片 / 图标走 ShareImage（readImage → data URL），由 html-to-image
//     在截图时一起带进 PNG；
//   · 字体 / 颜色 / 圆角 / 间距全部用应用自己的 CSS 和主题变量。
//
// 卡片宽度固定 1120px，高度由内容撑开。分享弹窗把它放在屏幕外渲染，
// 等图片与字体就绪后交给 html-to-image 截成 PNG。
// ═════════════════════════════════════════════════════════════════
import { createContext, useContext, useEffect, useState } from 'react'
import {
  BarChart3, BookOpen, ChefHat, Crown, FileText, FlaskConical, Gem, Image as ImageIcon,
  Info, Layers, Link2, List, MapPin, Package, Quote, ScrollText, Sparkles, Star, Swords,
  Table2, User, UtensilsCrossed,
} from 'lucide-react'
import { ColoredSpan } from '../ColoredText'
import ShareImage from './ShareImage'
import { formatDateLabel } from '../../utils/shareCardMeta.mjs'
import { useDb } from '../../context/DbContext'

const ShareEffectContext = createContext(null)

const SECTION_ICONS = {
  'bar-chart': BarChart3,
  'book-open': BookOpen,
  'chef-hat': ChefHat,
  crown: Crown,
  'file-text': FileText,
  flask: FlaskConical,
  gem: Gem,
  image: ImageIcon,
  info: Info,
  layers: Layers,
  link: Link2,
  list: List,
  'map-pin': MapPin,
  package: Package,
  quote: Quote,
  scroll: ScrollText,
  sparkles: Sparkles,
  star: Star,
  swords: Swords,
  table: Table2,
  user: User,
  utensils: UtensilsCrossed,
}

function hexToRgb(hex) {
  const h = String(hex || '').replace('#', '')
  const v = h.length === 3 ? h.split('').map(c => c + c).join('') : h
  const n = parseInt(v, 16)
  if (!Number.isFinite(n)) return [124, 140, 255]
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
function alpha(hex, a) {
  const [r, g, b] = hexToRgb(hex)
  return `rgba(${r},${g},${b},${a})`
}
function toStars(n) {
  const v = Math.max(0, Math.min(5, Number(n) || 0))
  return v ? '★'.repeat(v) : ''
}
/** 富文本：ColoredSpan 处理 [color]/[b]/[i]/[note]；[icon:file] 渲染成内联图标 */
export function ShareRichText({ text, effectMap, className = '', as: Tag = 'span' }) {
  const ctxEffectMap = useContext(ShareEffectContext)
  const map = effectMap || ctxEffectMap
  const value = String(text ?? '')
  if (!value) return null
  const parts = value.split(/(\[icon:[^\]]+\])/g)
  return (
    <Tag className={`whitespace-pre-wrap break-words ${className}`}>
      {parts.map((part, i) => {
        const match = /^\[icon:(.+)\]$/.exec(part)
        if (match) {
          return (
            <ShareImage
              key={`icon-${i}`}
              file={match[1].trim()}
              fit="contain"
              alt=""
              flatten={false}
              className="mx-0.5 inline-block h-[1.15em] w-[1.15em] align-[-0.18em] rounded-[3px] object-contain"
              fallback={null}
            />
          )
        }
        return (
          <span key={`t-${i}`}>
            <ColoredSpan text={part} effectMap={map} />
          </span>
        )
      })}
    </Tag>
  )
}

function inlineMarkdown(text) {
  return String(text ?? '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*\n]+)\*\*/g, '[b]$1[/b]')
    .replace(/__([^_\n]+)__/g, '[b]$1[/b]')
    .replace(/(?<![A-Za-z0-9])\*([^*\n]+)\*(?![A-Za-z0-9])/g, '[i]$1[/i]')
    .replace(/(?<![A-Za-z0-9])_([^_\n]+)_(?![A-Za-z0-9])/g, '[i]$1[/i]')
    .replace(/~~([^~\n]+)~~/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
}

/** Markdown 正文：和页面里的数据详情保持同样的标题 / 列表 / 代码块结构 */
export function ShareMarkdown({ content }) {
  if (!content) return null
  const lines = String(content).replace(/\r\n?/g, '\n').split('\n')
  const nodes = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (line.startsWith('```')) {
      const code = []
      i++
      while (i < lines.length && !lines[i].startsWith('```')) {
        code.push(lines[i])
        i++
      }
      nodes.push(
        <pre key={`code-${i}`} className="my-2 overflow-hidden rounded-lg bg-white/[0.06] p-3 font-mono text-[12px] leading-relaxed text-surface-300">
          {code.join('\n')}
        </pre>
      )
    } else if (/^###\s+/.test(line)) {
      nodes.push(
        <h3 key={`h3-${i}`} className="mb-1.5 mt-3 text-[16px] font-semibold text-white">
          <ShareRichText text={inlineMarkdown(line.replace(/^###\s+/, ''))} />
        </h3>
      )
    } else if (/^##\s+/.test(line)) {
      nodes.push(
        <h2 key={`h2-${i}`} className="mb-2 mt-4 text-[18px] font-semibold text-white">
          <ShareRichText text={inlineMarkdown(line.replace(/^##\s+/, ''))} />
        </h2>
      )
    } else if (/^#\s+/.test(line)) {
      nodes.push(
        <h1 key={`h1-${i}`} className="mb-2 mt-4 text-[21px] font-bold text-white">
          <ShareRichText text={inlineMarkdown(line.replace(/^#\s+/, ''))} />
        </h1>
      )
    } else if (/^\s*[-*+]\s+/.test(line)) {
      nodes.push(
        <div key={`li-${i}`} className="mb-1 flex gap-2 text-[15px] leading-[1.85] text-surface-300">
          <span className="mt-[2px] shrink-0" style={{ color: 'rgba(255,255,255,0.35)' }}>•</span>
          <ShareRichText text={inlineMarkdown(line.replace(/^\s*[-*+]\s+/, ''))} />
        </div>
      )
    } else if (/^\s*\d+[.)]\s+/.test(line)) {
      const prefix = line.match(/^\s*(\d+)[.)]\s+/)?.[1] || ''
      nodes.push(
        <div key={`ol-${i}`} className="mb-1 flex gap-2 text-[15px] leading-[1.85] text-surface-300">
          <span className="w-4 shrink-0 text-right text-surface-500">{prefix}.</span>
          <ShareRichText text={inlineMarkdown(line.replace(/^\s*\d+[.)]\s+/, ''))} />
        </div>
      )
    } else if (line.trim() === '') {
      nodes.push(<div key={`gap-${i}`} className="h-2" />)
    } else {
      nodes.push(
        <p key={`p-${i}`} className="mb-1.5 text-[15px] leading-[1.85] text-surface-300">
          <ShareRichText text={inlineMarkdown(line)} />
        </p>
      )
    }
    i++
  }
  return <div className="space-y-0.5">{nodes}</div>
}

function SectionTitle({ section, accent }) {
  const Icon = SECTION_ICONS[section.icon] || SECTION_ICONS.list
  return (
    <div className="mb-4 mt-9 flex items-center gap-2.5" data-share-section-title>
      <span className="h-[19px] w-[4px] rounded-full" style={{ background: accent }} />
      <Icon className="h-[18px] w-[18px] shrink-0" style={{ color: accent }} aria-hidden="true" />
      <h2 className="text-[20px] font-bold leading-none text-white">
        <ShareRichText text={section.title} />
      </h2>
      {section.hint && (
        <span className="ml-auto text-[11.5px] text-surface-500">
          <ShareRichText text={section.hint} />
        </span>
      )}
    </div>
  )
}

function Chip({ chip, accent }) {
  const text = typeof chip === 'string' ? chip : chip?.text
  const icon = typeof chip === 'object' ? chip?.icon : ''
  if (!text) return null
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-3 py-1.5 text-[12.5px] text-surface-200">
      {icon && (
        <ShareImage
          file={icon}
          fit="contain"
          alt=""
          flatten={false}
          className="inline-block h-[14px] w-[14px] rounded-[3px] object-contain"
          fallback={null}
        />
      )}
      <ShareRichText text={text} />
    </span>
  )
}

function Chips({ chips, accent }) {
  const list = (chips || []).filter(Boolean)
  if (!list.length) return null
  return (
    <div className="mt-4 flex flex-wrap gap-2">
      {list.map((c, i) => <Chip key={i} chip={c} accent={accent} />)}
    </div>
  )
}

function Facts({ facts, accent, items }) {
  const list = (items || facts || []).filter(f => f && String(f.value ?? '').trim() !== '')
  if (!list.length) return null
  const cols = Math.max(1, Math.min(4, list.length))
  return (
    <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {list.map((f, i) => (
        <div key={i} className="rounded-[14px] border border-white/[0.06] bg-white/[0.035] px-4 py-3">
          <div className="text-[11.5px] text-surface-500">{f.label}</div>
          <div className="mt-1 text-[16px] font-semibold leading-[1.45] text-white">
            <ShareRichText text={f.value} />
          </div>
        </div>
      ))}
    </div>
  )
}


function ListItems({ items, compact, accent }) {
  const list = (items || []).filter(Boolean)
  if (!list.length) return null
  return (
    <div className="space-y-0">
      {list.map((item, i) => {
        const imageSize = item.imageSize || (compact ? 40 : 48)
        const imageFiles = (item.files?.length ? item.files : (item.image ? [item.image] : [])).filter(Boolean)
        return (
          <div
            key={i}
            data-share-list-item
            className={`flex gap-3.5 border-t border-white/[0.055] first:border-t-0 ${compact ? 'py-2.5 first:pt-0' : 'py-3.5 first:pt-0'}`}
          >
            {imageFiles.length > 0 && (
              <div
                className="relative shrink-0 overflow-hidden rounded-xl border border-white/10"
                style={{
                  width: imageSize,
                  height: imageSize,
                  background: '#0a0e13',
                }}
              >
                <ShareImage
                  files={imageFiles}
                  fit={item.imageFit || item.fit || 'cover'}
                  alt=""
                  className="absolute inset-0 block h-full w-full"
                  fallback={null}
                />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <ShareRichText
                  text={item.title}
                  className={`${compact ? 'text-[15px]' : 'text-[16.5px]'} font-semibold leading-[1.45] text-white`}
                />
                {item.meta && (
                  <ShareRichText text={item.meta} className="text-[12px] text-surface-500" />
                )}
              </div>
              {item.text && (
                <ShareRichText
                  text={item.text}
                  className={`mt-1 ${compact ? 'text-[13.5px] leading-[1.75]' : 'text-[14.5px] leading-[1.8]'} text-surface-300`}
                />
              )}
              {item.skillTable && <SkillTable table={item.skillTable} />}
              {item.note && (
                <ShareRichText text={item.note} className="mt-1 text-[12px] text-surface-500" />
              )}
              {item.tags?.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {item.tags.map((t, ti) => (
                    <span key={ti} className="rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-1 text-[11.5px] text-surface-300">
                      <ShareRichText text={t} />
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** 天赋倍率：只展示 10 级一列，避免把 15 级大表整张塞进分享图 */
function SkillTable({ table }) {
  const rows = (table?.rows || []).filter(r => r && (r[0] || r[1]))
  if (!rows.length) return null
  return (
    <div className="mt-2 overflow-hidden rounded-lg border border-white/10">
      <table className="w-full border-collapse text-left text-[12.5px]">
        <thead>
          <tr>
            <th className="border-b border-white/10 bg-white/[0.045] px-3 py-1.5 text-[11.5px] font-semibold text-surface-400">项目</th>
            <th className="border-b border-white/10 bg-white/[0.045] px-3 py-1.5 text-right text-[11.5px] font-semibold text-surface-400">10级</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, ri) => (
            <tr key={ri} className={ri % 2 === 0 ? 'bg-white/[0.015]' : 'bg-transparent'}>
              <td className="border-b border-white/[0.04] px-3 py-1.5 text-[12.5px] text-surface-300">
                <ShareRichText text={row[0]} />
              </td>
              <td className="border-b border-white/[0.04] px-3 py-1.5 text-right text-[12.5px] tabular-nums text-surface-200">
                <ShareRichText text={row[1]} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** 培养素材：只保留图标 + 名称，按 chip 流式排列 */
function Materials({ items }) {
  const list = (items || []).filter(Boolean)
  if (!list.length) return null
  return (
    <div className="flex flex-wrap gap-2">
      {list.map((item, i) => (
        <div
          key={i}
          className="flex items-center gap-2 rounded-xl border border-white/[0.07] bg-white/[0.035] py-1.5 pl-1.5 pr-3"
        >
          <div
            className="relative h-9 w-9 shrink-0 overflow-hidden rounded-lg border border-white/10"
            style={{ background: '#0a0e13' }}
          >
            <ShareImage
              file={item.image}
              fit="contain"
              alt=""
              className="absolute inset-0 block h-full w-full"
              fallback={(
                <span className="flex h-full w-full items-center justify-center text-[15px] font-semibold" style={{ color: 'rgba(255,255,255,0.55)' }}>
                  {String(item.title || '?').slice(0, 1)}
                </span>
              )}
            />
          </div>
          <div className="min-w-0">
            <ShareRichText text={item.title} className="text-[13px] font-medium text-white" />
            {item.meta && (
              <div className="mt-0.5 text-[10.5px] text-surface-500">
                <ShareRichText text={item.meta} />
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  )
}

function Table({ table }) {
  const headers = table?.headers || []
  const rows = table?.rows || []
  const showHead = headers.some(h => String(h ?? '').trim())
  if (!showHead && !rows.length) return null
  return (
    <div className="overflow-hidden rounded-[12px] border border-white/10">
      <table className="w-full border-collapse text-left text-[13px]">
        {showHead && (
          <thead>
            <tr>
              {headers.map((h, i) => (
                <th key={i} className="border-b border-white/10 bg-white/[0.055] px-3 py-2 align-top text-[12px] font-semibold text-surface-200">
                  <ShareRichText text={h} />
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {rows.map((row, ri) => (
            <tr key={ri} className={ri % 2 === 0 ? 'bg-white/[0.02]' : 'bg-transparent'}>
              {row.map((cell, ci) => (
                <td key={ci} className="border-b border-white/[0.05] px-3 py-2 align-top text-[13px] leading-[1.65] text-surface-300 last:border-r-0">
                  <ShareRichText text={cell || '-'} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Gallery({ files, columns = 3, height = 190, fit = 'cover' }) {
  const list = (files || []).filter(Boolean)
  if (!list.length) return null
  const cols = Math.max(1, Math.min(5, columns || 3))
  return (
    <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {list.map((file, i) => (
        <div
          key={i}
          className="relative overflow-hidden rounded-[13px] border border-white/10"
          style={{
            height,
            background: '#0a0e13',
          }}
        >
          <ShareImage
            file={file}
            fit={fit}
            alt=""
            className="absolute inset-0 block h-full w-full"
            fallback={null}
          />
        </div>
      ))}
    </div>
  )
}

function GridCards({ items, columns = 4 }) {
  const list = (items || []).filter(Boolean)
  if (!list.length) return null
  const cols = Math.max(1, Math.min(5, columns || 4))
  return (
    <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {list.map((item, i) => (
        <div key={i} className="rounded-[14px] border border-white/[0.07] bg-white/[0.035] p-2.5">
          <div
            className="relative aspect-square overflow-hidden rounded-[10px] border border-white/10"
            style={{ background: '#0a0e13' }}
          >
            <ShareImage
              files={item.files}
              fit={item.fit || 'cover'}
              alt=""
              className="absolute inset-0 block h-full w-full"
              fallback={null}
            />
          </div>
          {item.rarity ? (
            <div className="mt-1.5 text-center text-[13px] leading-none text-[#e8c56b]">{toStars(item.rarity)}</div>
          ) : null}
          <div className="mt-1 text-center text-[14px] font-semibold leading-[1.4] text-white">
            <ShareRichText text={item.title} />
          </div>
          {item.meta && (
            <div className="mt-0.5 text-center text-[11.5px] leading-[1.4] text-surface-500">
              <ShareRichText text={item.meta} />
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

function QuoteBlock({ text, image, accent }) {
  if (!text) return null
  return (
    <div
      className="flex gap-4 rounded-[14px] border px-5 py-4 text-[15.5px] leading-[1.85] text-surface-200"
      style={{ background: alpha(accent, 0.08), borderColor: alpha(accent, 0.18) }}
    >
      {image && (
        <div
          className="relative h-[104px] w-[104px] shrink-0 overflow-hidden rounded-[14px] border border-white/10"
          style={{ background: '#0a0e13' }}
        >
          <ShareImage
            file={image}
            fit="contain"
            alt=""
            className="absolute inset-0 block h-full w-full"
            fallback={null}
          />
        </div>
      )}
      <div className="min-w-0 border-l-[3px] pl-4" style={{ borderColor: alpha(accent, 0.8) }}>
        <ShareRichText text={text} />
      </div>
    </div>
  )
}

/** 剧诗开幕/特邀角色：头像比普通标签大一圈，避免缩成小点 */
function Characters({ items }) {
  const list = (items || []).filter(Boolean)
  if (!list.length) return null
  return (
    <div className="grid gap-2.5" data-share-characters="" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
      {list.map((item, i) => (
        <div key={i} className="flex items-center gap-2.5 rounded-xl border border-white/[0.07] bg-white/[0.035] p-2">
          <div
            className="relative h-12 w-12 shrink-0 overflow-hidden rounded-full border border-white/10"
            style={{ background: '#0a0e13' }}
          >
            <ShareImage
              file={item.icon}
              fit="cover"
              alt=""
              className="absolute inset-0 block h-full w-full"
              fallback={(
                <span className="flex h-full w-full items-center justify-center text-[18px] font-semibold" style={{ color: 'rgba(255,255,255,0.62)' }}>
                  {String(item.text || '?').slice(0, 1)}
                </span>
              )}
            />
          </div>
          <ShareRichText text={item.text} className="min-w-0 text-[13.5px] font-medium leading-tight text-white" />
        </div>
      ))}
    </div>
  )
}

function Tags({ items, accent }) {
  const list = (items || []).filter(Boolean)
  if (!list.length) return null
  return (
    <div className="flex flex-wrap gap-2" data-share-tags="">
      {list.map((t, i) => {
        const label = typeof t === 'string' ? t : t?.text
        const icon = typeof t === 'object' ? t?.icon : ''
        if (!label) return null
        return (
          <span
            key={i}
            className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12.5px]"
            style={{ background: alpha(accent, 0.07), borderColor: alpha(accent, 0.18), color: '#dfe7f3' }}
          >
            {icon && (
              <ShareImage
                file={icon}
                fit={t?.iconFit || 'cover'}
                alt=""
                flatten={false}
                className={t?.iconClass || 'h-4 w-4 rounded-full object-cover'}
                fallback={null}
              />
            )}
            <ShareRichText text={label} />
          </span>
        )
      })}
    </div>
  )
}

function SectionBody({ section, accent }) {
  switch (section.kind) {
    case 'facts':
      return <Facts items={section.items} accent={accent} />
    case 'list':
      return <ListItems items={section.items} compact={section.compact} accent={accent} />
    case 'grid':
      return <GridCards items={section.items} columns={section.columns} />
    case 'materials':
      return <Materials items={section.items} />
    case 'characters':
      return <Characters items={section.items} />
    case 'tags':
      return <Tags items={section.items} accent={accent} />
    case 'quote':
      return <QuoteBlock text={section.text} image={section.image} accent={accent} />
    case 'table':
      return <Table table={section.table} />
    case 'gallery':
      return <Gallery files={section.files} columns={section.columns} height={section.height} fit={section.fit} />
    case 'callout':
      return (
        <div className="rounded-[12px] border border-white/10 bg-white/[0.035] px-5 py-3.5 text-[14px] leading-[1.8] text-surface-300">
          <ShareRichText text={section.text} />
        </div>
      )
    case 'text':
    default:
      return <ShareMarkdown content={section.text} />
  }
}

/** 幽境危战的整期展示图：三只怪物直接合成一张不透明图，避免三个矩形底板和任何光晕 */
function loadHtmlImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = src
  })
}

/** 把 alpha 低于阈值的像素完全丢掉；高于阈值的像素保留原色并压成不透明。 */
function alphaCutout(img, cut = 96) {
  const w = img.naturalWidth || img.width
  const h = img.naturalHeight || img.height
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(img, 0, 0, w, h)
  const pixels = ctx.getImageData(0, 0, w, h)
  const d = pixels.data
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < cut) {
      d[i] = 0
      d[i + 1] = 0
      d[i + 2] = 0
      d[i + 3] = 0
    } else {
      d[i + 3] = 255
    }
  }
  ctx.putImageData(pixels, 0, 0)
  return canvas
}

function drawContain(ctx, source, dx, dy, dw, dh) {
  const iw = source.width
  const ih = source.height
  if (!iw || !ih) return
  const scale = Math.min(dw / iw, dh / ih)
  const w = iw * scale
  const h = ih * scale
  ctx.drawImage(source, dx + (dw - w) / 2, dy + (dh - h) / 2, w, h)
}

function HeroCollage({ files }) {
  const { readImage } = useDb()
  const key = (files || []).filter(Boolean).slice(0, 3).join('|')
  const [src, setSrc] = useState('')
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let cancelled = false
    setSrc('')
    setReady(false)
    if (!key) return () => { cancelled = true }
    ;(async () => {
      const list = key.split('|')
      const data = await Promise.all(list.map(file => readImage(file, 1200).catch(() => null)))
      if (cancelled) return
      const canvas = document.createElement('canvas')
      canvas.width = 720
      canvas.height = 360
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#0a0e13'
      ctx.fillRect(0, 0, 720, 360)
      const layouts = list.length >= 3
        ? [0, 0.27, 0.54]
        : list.length === 2
          ? [0.08, 0.46]
          : [0.27]
      for (let i = 0; i < data.length; i++) {
        if (!data[i]) continue
        let img
        try {
          img = await loadHtmlImage(data[i])
        } catch (_) {
          continue
        }
        if (cancelled) return
        const cutout = alphaCutout(img, 96)
        const boxW = 720 * 0.46
        const boxH = 360 * 0.88
        drawContain(ctx, cutout, layouts[i] * 720, (360 - boxH) / 2, boxW, boxH)
      }
      if (cancelled) return
      setSrc(canvas.toDataURL('image/webp', 0.95))
    })()
    return () => { cancelled = true }
  }, [key, readImage])

  if (!src) {
    return <span data-share-image data-ready="0" className="absolute inset-0 block h-full w-full" style={{ background: '#0a0e13' }} aria-hidden="true" />
  }
  return (
    <img
      data-share-image
      data-ready={ready ? '1' : '0'}
      src={src}
      alt=""
      draggable={false}
      className="absolute inset-0 block h-full w-full object-cover"
      onLoad={() => setReady(true)}
    />
  )
}

export default function ShareCardDocument({ spec, innerRef }) {
  if (!spec) return null
  const accent = spec.accent || '#7c8cff'
  const accent2 = spec.accent2 || accent
  const dateLabel = formatDateLabel()
  const heroFiles = (spec.hero?.files || []).filter(Boolean)
  const collageFiles = (spec.hero?.collage || []).filter(Boolean)
  const hasHero = heroFiles.length > 0 || collageFiles.length > 0
  const heroW = spec.hero?.width || 318
  const heroH = spec.hero?.height || 398
  const heroFit = spec.hero?.fit || 'contain'
  const heroPosition = spec.hero?.position || 'center'

  return (
    <ShareEffectContext.Provider value={spec.effectMap || null}>
    <div
      ref={innerRef}
      data-share-card=""
      className="relative w-[1120px] overflow-hidden text-white"
      style={{
        background: 'linear-gradient(160deg, #0c1017 0%, #090b10 55%, #080a0f 100%)',
        fontFamily: "'Genshin Impact', 'Inter', system-ui, -apple-system, sans-serif",
      }}
    >
      {/* 背景纹理与两团强调色光晕 */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage: 'radial-gradient(rgba(255,255,255,0.045) 1px, transparent 1px)',
          backgroundSize: '22px 22px',
        }}
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute -left-40 -top-52 h-[720px] w-[720px] rounded-full"
        style={{ background: `radial-gradient(circle, ${alpha(accent, 0.22)}, transparent 68%)` }}
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute -right-44 top-[38%] h-[760px] w-[760px] rounded-full"
        style={{ background: `radial-gradient(circle, ${alpha(accent2, 0.11)}, transparent 70%)` }}
        aria-hidden="true"
      />

      <div className="relative px-12 py-10">
        {/* 顶部品牌行 */}
        <div className="flex items-start justify-between gap-6">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="h-2 w-2 rounded-full" style={{ background: accent }} />
              <span className="text-[10.5px] font-semibold tracking-[0.28em] text-surface-400">
                SILVERMOON TERMINAL
              </span>
            </div>
            <div className="mt-1.5 text-[12px] font-medium" style={{ color: accent }}>
              {spec.eyebrow || '条目分享'}
            </div>
          </div>
          <div className="pt-0.5 text-[12px] tabular-nums text-surface-500">{dateLabel}</div>
        </div>

        {/* Hero */}
        <div
          className="relative mt-4 overflow-hidden rounded-[24px] border border-white/[0.09] p-7"
          style={{ background: `linear-gradient(135deg, ${alpha(accent, 0.14)}, ${alpha(accent, 0.025)} 62%, rgba(255,255,255,0.01))` }}
        >
          <div
            className="absolute left-7 right-7 top-0 h-px"
            style={{ background: `linear-gradient(90deg, ${alpha(accent, 0.7)}, ${alpha(accent, 0)})` }}
            aria-hidden="true"
          />
          <div className="pointer-events-none absolute inset-0" style={{ background: 'linear-gradient(90deg, rgba(10,14,19,0.35), rgba(10,14,19,0.1))' }} aria-hidden="true" />
          <div className={`relative z-10 ${hasHero ? 'flex items-stretch gap-8' : ''}`}>
            {hasHero && (
              <div
                className="relative shrink-0 overflow-hidden rounded-[18px] border"
                style={{
                  width: heroW,
                  height: heroH,
                  borderColor: alpha(accent, 0.45),
                  background: '#0a0e13',
                }}
              >
                <div className="absolute inset-2.5 overflow-hidden rounded-[12px]" style={{ background: '#0a0e13' }}>
                  {collageFiles.length > 0 ? (
                    <HeroCollage files={collageFiles} />
                  ) : (
                    <ShareImage
                      files={heroFiles}
                      fit={heroFit}
                      alt=""
                      className="absolute inset-0 block h-full w-full"
                      style={{ objectPosition: heroPosition }}
                      fallback={(
                        <div className="flex h-full w-full items-center justify-center text-[56px] font-bold" style={{ color: alpha(accent, 0.6) }}>
                          {String(spec.title || '?').slice(0, 1)}
                        </div>
                      )}
                    />
                  )}
                </div>
              </div>
            )}
            <div className="min-w-0 flex-1 py-0.5">
              <div className="text-[40px] font-bold leading-[1.18] tracking-tight text-white">
                <ShareRichText text={spec.title} />
              </div>
              {spec.subtitle && (
                <div className="mt-1 text-[19px] leading-[1.45] text-surface-300">
                  <ShareRichText text={spec.subtitle} />
                </div>
              )}
              {spec.stars ? (
                <div className="mt-2 text-[18px] leading-none text-[#e8c56b]">{toStars(spec.stars)}</div>
              ) : null}
              <Chips chips={spec.chips} accent={accent} />
              {spec.lead && (
                <div className="mt-4 text-[15px] leading-[1.8] text-surface-300">
                  <ShareRichText text={spec.lead} effectMap={spec.effectMap} />
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 基础资料 */}
        {spec.facts?.some(f => f && String(f.value ?? '').trim()) && (
          <div className="mt-9">
            <SectionTitle section={{ title: '基础资料', icon: 'info' }} accent={accent} />
            <Facts facts={spec.facts} accent={accent} />
          </div>
        )}

        {/* 内容区 */}
        {(spec.sections || []).map((section, i) => {
          if (!section) return null
          const hasBody = (
            section.kind === 'gallery' ? (section.files || []).length > 0
              : section.kind === 'grid' || section.kind === 'list' || section.kind === 'tags' || section.kind === 'materials' || section.kind === 'characters'
                ? (section.items || []).filter(Boolean).length > 0
                : section.kind === 'table' ? ((section.table?.headers || []).length > 0 || (section.table?.rows || []).length > 0)
                  : section.kind === 'facts' ? (section.items || []).some(x => x && String(x.value ?? '').trim())
                    : String(section.text ?? '').trim().length > 0
          )
          if (!hasBody) return null
          return (
            <div key={i} data-share-section={section.kind || 'text'}>
              {section.title && <SectionTitle section={section} accent={accent} />}
              {!section.title && <div className="mt-8" />}
              <SectionBody section={section} accent={accent} />
            </div>
          )
        })}

        {/* 页脚 */}
        <div className="mt-10 border-t border-white/10 pt-5">
          {spec.footnote && (
            <div className="mb-1.5 text-[11.5px] leading-relaxed text-surface-500">
              <ShareRichText text={spec.footnote} />
            </div>
          )}
          <div className="flex items-end justify-between gap-4 text-[11.5px] text-surface-500">
            <span>银月终端 · SilverMoon Terminal</span>
            <span className="tabular-nums">{dateLabel}</span>
          </div>
        </div>
      </div>
    </div>
    </ShareEffectContext.Provider>
  )
}
