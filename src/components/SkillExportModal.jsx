// ═════════════════════════════════════════════════════════════════
// SkillExportModal.jsx — 角色技能倍率的多选导出界面
//
// 「天赋技能」折叠条上只保留一个总按钮：点开这里勾选要导出的技能，
// 每个技能生成一个工作表，一次性保存为一个 XLSX。
// ═════════════════════════════════════════════════════════════════
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import useOverlay from '../hooks/useOverlay'
import ExportXlsxButton from './ExportXlsxButton'
import { skillFileName } from '../utils/tableExport.mjs'

export default function SkillExportModal({ items, characterName, onClose }) {
  const ov = useOverlay({ open: true, onClose, label: '导出技能倍率', initialFocus: 'auto' })
  const [selected, setSelected] = useState(() => new Set((items || []).map(item => item.id)))
  const list = items || []
  const selectedItems = list.filter(item => selected.has(item.id))
  const allSelected = list.length > 0 && selectedItems.length === list.length

  function toggle(id) {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleAll() {
    setSelected(allSelected ? new Set() : new Set(list.map(item => item.id)))
  }

  const fileName = selectedItems.length === 1
    ? skillFileName(characterName, selectedItems[0].name)
    : skillFileName(characterName, null, true)

  return createPortal(
    <div
      data-overlay
      data-skill-export-modal
      ref={ov.overlayRef}
      {...ov.overlayProps}
      className="fixed inset-0 z-[320] flex items-center justify-center p-4"
    >
      <div className="fixed inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div
        data-ui-glass-dialog=""
        className="relative z-10 w-full max-w-lg bg-surface-900 border border-surface-700 rounded-xl overflow-hidden shadow-2xl no-drag animate-slide-up"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-surface-700">
          <div className="min-w-0">
            <h2 className="text-base font-semibold">导出技能倍率</h2>
            <p className="mt-0.5 text-[11px] text-surface-500">
              {characterName ? `${characterName} · ` : ''}勾选要导出的技能，每个技能生成一个工作表
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭导出界面"
            className="p-1.5 rounded-lg text-surface-400 hover:text-white hover:bg-surface-700 transition-colors flex-shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="px-5 py-4">
          <div className="flex items-center justify-between gap-3 mb-3">
            <button
              type="button"
              onClick={toggleAll}
              data-skill-export-select-all
              className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-surface-300 border border-surface-700 bg-surface-800/60 hover:text-primary-300 hover:border-primary-500/40 transition-colors"
            >
              {allSelected ? '取消全选' : '全选'}
            </button>
            <span className="text-[11px] text-surface-500" data-skill-export-count>
              已选 {selectedItems.length} / {list.length} 项
            </span>
          </div>

          <div className="max-h-[46vh] overflow-y-auto space-y-1.5 pr-0.5">
            {list.length === 0 ? (
              <p className="py-8 text-center text-xs text-surface-500">没有可导出的技能倍率表</p>
            ) : list.map(item => {
              const checked = selected.has(item.id)
              return (
                <label
                  key={item.id}
                  data-skill-export-item={item.id}
                  className={`flex items-start gap-3 px-3 py-2.5 rounded-lg border cursor-pointer select-none transition-colors ${
                    checked
                      ? 'border-primary-500/40 bg-primary-500/10'
                      : 'border-surface-700/70 bg-surface-800/30 hover:border-surface-600 hover:bg-surface-800/60'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggle(item.id)}
                    className="mt-0.5 w-4 h-4 flex-shrink-0 accent-primary-500 cursor-pointer"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 min-w-0">
                      <span className={`flex-shrink-0 text-[10px] px-1.5 py-0.5 rounded border ${item.typeColor}`}>
                        {item.typeLabel}
                      </span>
                      <span className="text-sm font-medium text-white truncate">{item.name}</span>
                    </span>
                    <span className="mt-0.5 block text-[10px] text-surface-500">
                      {item.levels} 个等级 · {item.rows} 行属性
                    </span>
                  </span>
                </label>
              )
            })}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 px-5 py-3 border-t border-surface-700 bg-surface-900/60">
          <span className="text-[10px] text-surface-500">
            XLSX · {selectedItems.length} 个工作表
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg text-xs text-surface-400 hover:text-white hover:bg-surface-700 transition-colors"
            >
              取消
            </button>
            <ExportXlsxButton
              fileName={fileName}
              sheets={selectedItems.map(item => item.sheet)}
              label={`导出选中 (${selectedItems.length})`}
              title={selectedItems.length > 0 ? '把勾选的技能倍率表导出为 XLSX' : '请至少勾选一个技能'}
              tone="primary"
              onExported={onClose}
            />
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
