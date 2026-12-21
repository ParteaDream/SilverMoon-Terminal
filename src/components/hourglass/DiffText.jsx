import { valToText } from '../../utils/hourglassDiff.mjs'

/** 内联差异文本渲染：wordDiff 分段数组 → 逐段着色（字段差异视图使用） */
export function InlineDiffText({ text, side, inlineDiff }) {
  if (!inlineDiff) {
    return (
      <span className={side === 'old' ? 'text-red-300/80' : 'text-green-300/80'}>
        {valToText(text)}
      </span>
    )
  }
  return (
    <span className="whitespace-pre-wrap break-words font-mono leading-relaxed">
      {inlineDiff.map((seg, i) => {
        if (seg.type === 'same')
          return <span key={i} className="text-surface-400/70">{seg.text}</span>
        if (side === 'old' && seg.type === 'removed')
          return <span key={i} className="text-red-300 bg-red-500/20 rounded px-0.5">{seg.text}</span>
        if (side === 'new' && seg.type === 'added')
          return <span key={i} className="text-green-300 bg-green-500/20 rounded px-0.5">{seg.text}</span>
        return null
      })}
    </span>
  )
}

/**
 * 页面视图用的文本渲染：
 * 无差异 → 中性色原文；有差异 → 复用 InlineDiffText 的逐段着色。
 */
export function DiffTextView({ text, side, inline, changed }) {
  if (!text) {
    return <span className="text-surface-600">—</span>
  }
  if (!changed) {
    return (
      <span className="whitespace-pre-wrap break-words leading-relaxed text-surface-300">
        {text}
      </span>
    )
  }
  return (
    <InlineDiffText text={text} side={side} inlineDiff={inline} />
  )
}

export function MissingValue() {
  return <span className="text-surface-600">—</span>
}
