// ═════════════════════════════════════════════════════════════════
// ExportXlsxButton.jsx — 表格导出按钮（XLSX）
//
// 统一处理：生成工作簿 → Electron 原生另存为 / 浏览器下载 → 取消静默、
// 失败提示、进行中与完成反馈。按钮不参与表格的单元格点击（stopPropagation）。
// ═════════════════════════════════════════════════════════════════
import { useEffect, useRef, useState } from 'react'
import { Check, Download, Loader2 } from 'lucide-react'
import { saveXlsxWorkbook } from '../utils/xlsxExport.mjs'

export default function ExportXlsxButton({
  fileName,
  sheets,
  label = '导出 XLSX',
  title = '导出为 XLSX 工作簿',
  iconOnly = false,
  className = '',
  helpTarget,
  disabled = false,
  tone = 'default',
  onExported,
}) {
  const [state, setState] = useState('idle')   // idle | busy | done
  const timerRef = useRef(null)
  const hasData = Array.isArray(sheets)
    && sheets.length > 0
    && sheets.some(sheet => Array.isArray(sheet?.rows) && sheet.rows.length > 0)

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current)
  }, [])

  async function handleClick(e) {
    e?.stopPropagation?.()
    if (state === 'busy' || disabled || !hasData) return
    setState('busy')
    try {
      const result = await saveXlsxWorkbook({ fileName, sheets, title })
      if (result && result.success === false && !result.canceled) {
        throw new Error(result.error || '导出失败')
      }
      if (result?.canceled) {
        setState('idle')
        return
      }
      setState('done')
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => setState('idle'), 1500)
      if (typeof onExported === 'function') onExported()
    } catch (err) {
      setState('idle')
      alert(`导出 XLSX 失败：${err?.message || err}`)
    }
  }

  const Icon = state === 'busy' ? Loader2 : state === 'done' ? Check : Download
  const text = state === 'busy' ? '导出中…' : state === 'done' ? '已导出' : label
  const baseClass = iconOnly
    ? 'inline-flex items-center justify-center w-7 h-7 rounded-md border transition-colors'
    : 'inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors'
  const idleClass = tone === 'primary'
    ? 'text-white border-primary-500 bg-primary-600 hover:bg-primary-500'
    : 'text-surface-300 border-surface-700 bg-surface-800/60 hover:text-primary-300 hover:border-primary-500/40 hover:bg-primary-500/10'
  const stateClass = state === 'done'
    ? 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10'
    : idleClass

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={disabled || state === 'busy' || !hasData}
      title={title}
      aria-label={title}
      data-help-target={helpTarget}
      className={`${baseClass} ${stateClass} disabled:opacity-40 disabled:cursor-not-allowed ${className}`}
    >
      <Icon className={`w-3.5 h-3.5 ${state === 'busy' ? 'animate-spin' : ''}`} aria-hidden="true" />
      {!iconOnly && <span>{text}</span>}
    </button>
  )
}
