import { useMemo } from 'react'
import { parseWisehallBlocks, tokenizeWisehallInline } from '../../utils/wisehallContent'

// 行内渲染：粗体 / 脚注 / 涂黑 / 红字 / 小标题。
// 脚注正文在 wisehall_footnotes，title 里先给悬浮预览，点击滚到页尾脚注区。
function InlineText({ text, footnotes, onFootnote }) {
  const tokens = useMemo(() => tokenizeWisehallInline(text), [text])
  return tokens.map((token, index) => {
    if (token.type === 'bold') {
      return <strong key={index} className="font-semibold text-surface-50">{token.text}</strong>
    }
    if (token.type === 'footnote') {
      return (
        <sup key={index}>
          <button
            type="button"
            onClick={() => onFootnote?.(token.n)}
            title={footnotes?.[token.n] || `脚注 ${token.n}`}
            className="mx-0.5 inline-flex h-4 min-w-[16px] items-center justify-center rounded bg-surface-800 px-1 align-super text-[10px] font-medium leading-none text-amber-200/90 transition-colors hover:bg-surface-700 hover:text-amber-100"
          >{token.n}</button>
        </sup>
      )
    }
    if (token.type === 'black') {
      // 原站用黑色色块遮住剧透文字，悬停才露出；这里保留同样的交互。
      return (
        <span
          key={index}
          title={token.text}
          className="mx-0.5 cursor-help select-none rounded-sm bg-[#0b0b0d] px-1 text-transparent transition-colors duration-200 hover:text-surface-200"
        >{token.text}</span>
      )
    }
    if (token.type === 'red') {
      return <span key={index} className="font-medium text-rose-400/90">{token.text}</span>
    }
    if (token.type === 'mid') {
      return <span key={index} className="mt-4 block text-[13px] font-semibold tracking-wide text-amber-200/90">{token.text}</span>
    }
    return <span key={index}>{token.text}</span>
  })
}

function Paragraph({ text, footnotes, onFootnote }) {
  return (
    <p className="my-3 whitespace-pre-line text-[14.5px] leading-[1.95] text-surface-200">
      <InlineText text={text} footnotes={footnotes} onFootnote={onFootnote} />
    </p>
  )
}

function Quote({ text, footnotes, onFootnote }) {
  return (
    <blockquote className="my-5 whitespace-pre-line border-l-2 border-amber-500/50 bg-amber-500/[0.06] px-4 py-3 text-[14px] leading-[1.9] text-surface-300">
      <InlineText text={text} footnotes={footnotes} onFootnote={onFootnote} />
    </blockquote>
  )
}

function Table({ headers, rows, footnotes, onFootnote }) {
  return (
    <div className="my-5 overflow-x-auto rounded-xl border border-surface-700/60">
      <table className="w-full min-w-[460px] border-collapse text-left text-[13px] leading-relaxed">
        <thead>
          <tr className="bg-surface-800/70">
            {headers.map((cell, index) => (
              <th key={index} className="border-b border-surface-700/70 px-3 py-2 font-semibold text-surface-100">
                <InlineText text={cell} footnotes={footnotes} onFootnote={onFootnote} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex} className="odd:bg-surface-900/30">
              {row.map((cell, cellIndex) => (
                <td key={cellIndex} className="border-b border-surface-800/60 px-3 py-2 align-top text-surface-300">
                  <InlineText text={cell} footnotes={footnotes} onFootnote={onFootnote} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Figure({ url, alt, caption, onImage }) {
  if (!url) return null
  return (
    <figure className="my-5">
      <button
        type="button"
        onClick={() => onImage?.({ url, alt, caption })}
        className="block w-full overflow-hidden rounded-lg border border-surface-700/60 bg-surface-900/60 transition-colors hover:border-amber-500/40"
        title="点击查看大图"
      >
        <img
          src={url}
          alt={alt || ''}
          loading="lazy"
          className="mx-auto max-h-[440px] w-auto max-w-full object-contain"
        />
      </button>
      {caption ? (
        <figcaption className="mt-1.5 text-center text-[12px] text-surface-400">{caption}</figcaption>
      ) : null}
    </figure>
  )
}

/**
 * 一段正文的块级渲染。
 * footnotes: { [n]: text }；onFootnote(n) 由阅读页滚动到页尾脚注；
 * onImage({url,alt,caption}) 由阅读页用 useOverlay 打开大图。
 */
export default function WiseHallContent({ content, footnotes, onFootnote, onImage }) {
  const blocks = useMemo(() => parseWisehallBlocks(content), [content])
  if (!blocks.length) return null
  return blocks.map((block, index) => {
    if (block.type === 'paragraph') {
      return <Paragraph key={index} text={block.text} footnotes={footnotes} onFootnote={onFootnote} />
    }
    if (block.type === 'quote') {
      return <Quote key={index} text={block.text} footnotes={footnotes} onFootnote={onFootnote} />
    }
    if (block.type === 'table') {
      return <Table key={index} {...block} footnotes={footnotes} onFootnote={onFootnote} />
    }
    if (block.type === 'image') {
      return <Figure key={index} {...block} onImage={onImage} />
    }
    if (block.type === 'subheading') {
      return (
        <h4 key={index} className="mt-6 mb-2 text-[14px] font-semibold tracking-wide text-amber-200/90">
          {block.text}
        </h4>
      )
    }
    return null
  })
}
