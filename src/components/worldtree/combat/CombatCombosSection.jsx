import { useState } from 'react'
import { Check, Pencil, Play, Save, Trash2, Users, X } from 'lucide-react'
import { REACTIONS, RESONANCES, damageTypeMeta } from '../../../utils/combatV2.mjs'
import { comboSummary } from '../../../utils/combatPackages.mjs'
import { fmt } from './combatV2Shared.jsx'

function ComboBadges({ data }) {
  const summary = comboSummary(data)
  const type = damageTypeMeta(summary.damageType)
  const reaction = REACTIONS[summary.reaction] || REACTIONS.none
  return (
    <div className="flex flex-wrap items-center gap-1 text-[7px] text-surface-400">
      <span className="rounded bg-surface-700/50 px-1 py-0.5 text-surface-300">{type.short || type.label}</span>
      {reaction.category !== 'none' && <span className="rounded bg-purple-500/15 px-1 py-0.5 text-purple-200">{reaction.short}</span>}
      {summary.resonance.map((key) => <span key={key} className="rounded bg-amber-500/15 px-1 py-0.5 text-amber-200">{RESONANCES[key]?.label || key}</span>)}
      {summary.packageCount > 0 && <span className="rounded bg-sky-500/15 px-1 py-0.5 text-sky-200">{summary.packageCount} 包</span>}
      <span>{summary.buffCount} 条增减益</span>
    </div>
  )
}

function ComboRow({ combo, compare, onToggleCompare, onLoad, onOverwrite, onDelete, onRename }) {
  const [editingName, setEditingName] = useState(false)
  const [draftName, setDraftName] = useState(combo.name || '')
  const [renaming, setRenaming] = useState(false)
  const [renameError, setRenameError] = useState('')

  function startRename() {
    setDraftName(combo.name || '')
    setRenameError('')
    setEditingName(true)
  }
  function cancelRename() {
    setEditingName(false)
    setDraftName(combo.name || '')
    setRenameError('')
  }
  async function commitRename() {
    const value = draftName.trim()
    if (!value) { setRenameError('名称不能为空'); return }
    if (typeof onRename !== 'function') { setRenameError('当前页面不支持重命名'); return }
    setRenaming(true)
    setRenameError('')
    try {
      const result = await onRename(combo, value)
      if (result?.success === false) { setRenameError(result.error || '重命名失败'); return }
      setEditingName(false)
    } catch (e) {
      setRenameError(e.message || String(e))
    } finally {
      setRenaming(false)
    }
  }

  return (
    <div className={`rounded-lg border p-1.5 ${compare ? 'border-amber-500/40 bg-amber-500/5' : 'border-surface-700/40 bg-surface-900/30'}`}>
      <div className="flex items-start gap-1.5">
        <button type="button" onClick={() => onToggleCompare(combo.id)} aria-label={`${compare ? '取消对比' : '加入对比'} ${combo.name}`}
          className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${compare ? 'border-amber-400 bg-amber-500/25 text-amber-100' : 'border-surface-600 text-transparent'}`}>
          <Check className="h-3 w-3" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1">
            {editingName ? (
              <span className="flex min-w-0 flex-1 items-center gap-0.5">
                <input value={draftName} onChange={(event) => setDraftName(event.target.value)} autoFocus
                  onFocus={(event) => event.target.select()}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); void commitRename() }
                    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancelRename() }
                  }}
                  aria-label={`重命名组合 ${combo.name}`}
                  className="h-6 min-w-0 flex-1 rounded border border-sky-500/50 bg-surface-800 px-1 text-[9px] text-surface-100 focus:outline-none" />
                <button type="button" onClick={commitRename} disabled={renaming || !draftName.trim()} aria-label="确认重命名"
                  className="rounded border border-green-500/40 p-0.5 text-green-300 hover:bg-green-500/10 disabled:opacity-40"><Check className="h-2.5 w-2.5" /></button>
                <button type="button" onClick={cancelRename} aria-label="取消重命名"
                  className="rounded border border-surface-700/60 p-0.5 text-surface-400 hover:text-white"><X className="h-2.5 w-2.5" /></button>
              </span>
            ) : (
              <span className="truncate text-[9px] font-medium text-surface-100">{combo.name}</span>
            )}
            {combo.characterId == null && <span className="rounded bg-surface-700/50 px-1 py-0.5 text-[7px] text-surface-400">未绑定</span>}
          </div>
          {renameError && <div className="text-[7px] text-red-300">{renameError}</div>}
          <ComboBadges data={combo.data} />
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-0.5">
          <button type="button" onClick={() => onLoad(combo)} className="inline-flex items-center gap-0.5 rounded border border-surface-700/60 px-1.5 py-0.5 text-[8px] text-green-300 hover:border-green-400/50"><Play className="h-2.5 w-2.5" />载入</button>
          <button type="button" onClick={startRename} aria-label={`重命名组合 ${combo.name}`} title="重命名"
            className="rounded border border-surface-700/60 px-1 py-0.5 text-[8px] text-surface-300 hover:border-sky-400/50"><Pencil className="h-2.5 w-2.5" /></button>
          <button type="button" onClick={() => onOverwrite(combo)} className="rounded border border-surface-700/60 px-1.5 py-0.5 text-[8px] text-surface-300 hover:border-sky-400/50">覆盖</button>
          <button type="button" onClick={() => onDelete(combo)} aria-label={`删除组合 ${combo.name}`} className="rounded border border-red-500/25 px-1.5 py-0.5 text-[8px] text-red-300 hover:bg-red-500/10"><Trash2 className="h-2.5 w-2.5" /></button>
        </div>
      </div>
    </div>
  )
}

export default function CombatCombosSection({
  combos = [], hiddenCount = 0, compareIds = [], compareRows = [], characterName = '',
  onToggleCompare, onLoad, onSave, onOverwrite, onDelete, onRename, onClearCompare,
}) {
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')

  async function save() {
    const value = name.trim() || `${characterName || '当前角色'} 组合 ${combos.length + 1}`
    setSaving(true)
    try {
      const result = await onSave?.(value)
      if (result?.success === false) setNotice(result.error || '保存失败')
      else { setName(''); setNotice(`已保存组合「${value}」`) }
    } catch (e) { setNotice(e.message || String(e)) } finally { setSaving(false) }
  }

  return (
    <section className="rounded-xl border border-surface-700/50 bg-surface-800/30">
      <div className="flex flex-wrap items-center gap-2 border-b border-surface-700/40 px-2.5 py-1.5">
        <Users className="h-3.5 w-3.5 text-amber-300" />
        <span className="text-[11px] font-medium text-surface-200">测试组合</span>
        <span className="text-[8px] text-surface-500">
          {combos.length} 个 · 绑定{characterName || '当前角色'}{hiddenCount > 0 ? ` · 已隐藏 ${hiddenCount} 个其他角色的组合` : ''}；勾选多个后并排比较
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-1">
          <input value={name} onChange={(event) => setName(event.target.value)} placeholder={`组合名称（默认 ${characterName || '当前角色'} 组合）`} aria-label="测试组合名称"
            className="h-7 w-[220px] rounded border border-surface-700/60 bg-surface-800 px-2 text-[9px] text-surface-100 placeholder:text-surface-500 focus:border-sky-400/60 focus:outline-none" />
          <button type="button" onClick={save} disabled={saving}
            className="inline-flex items-center gap-0.5 rounded bg-sky-600 px-2 py-1 text-[9px] text-white hover:bg-sky-500 disabled:opacity-50"><Save className="h-3 w-3" />{saving ? '保存中…' : '保存当前'}</button>
        </div>
      </div>
      <div className="p-2.5">
        {notice && <div className="mb-1.5 rounded border border-sky-500/30 bg-sky-500/10 px-2 py-1 text-[8px] text-sky-200">{notice}</div>}
        {combos.length === 0 ? (
          <div className="rounded border border-dashed border-surface-700/50 py-2 text-center text-[8px] text-surface-500">
            还没有「{characterName || '当前角色'}」的测试组合。保存时自动绑定当前角色，分析其他角色时不会出现。
          </div>
        ) : (
          <div className="grid gap-1.5 md:grid-cols-2 xl:grid-cols-3">
            {combos.map((combo) => (
              <ComboRow key={combo.id} combo={combo} compare={compareIds.includes(combo.id)}
                onToggleCompare={onToggleCompare} onLoad={onLoad} onOverwrite={onOverwrite} onDelete={onDelete} onRename={onRename} />
            ))}
          </div>
        )}

        {compareIds.length > 0 ? (
          <div className="mt-2">
            <div className="mb-1 flex items-center gap-1.5">
              <span className="text-[9px] font-medium text-surface-200">多组合对比</span>
              <span className="text-[8px] text-surface-500">{compareRows.length} 行（含当前编辑）</span>
              <button type="button" onClick={onClearCompare} className="ml-auto text-[8px] text-surface-400 hover:text-white">清空勾选</button>
            </div>
            {compareRows.length === 0 ? (
              <div className="rounded border border-dashed border-surface-700/50 py-2 text-center text-[8px] text-surface-500">没有可计算的组合。</div>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-surface-700/40">
                <div className="min-w-[560px]">
                  <div className="grid grid-cols-[1.4fr_1.3fr_.8fr_.8fr_.6fr] gap-1 border-b border-surface-700/40 bg-surface-900/50 px-2 py-1 text-[8px] text-surface-500">
                    <span>组合</span><span>配置</span><span className="text-right">当前配装</span><span className="text-right">配装方案</span><span className="text-right">变化</span>
                  </div>
                  {compareRows.map((row) => (
                    <div key={row.id} className={`grid grid-cols-[1.4fr_1.3fr_.8fr_.8fr_.6fr] gap-1 border-b border-surface-800/50 px-2 py-1 text-[8px] ${row.isCurrent ? 'bg-sky-500/5' : ''}`}>
                      <span className="truncate text-surface-200" title={row.name}>
                        {row.name}
                        {row.isCurrent && <span className="ml-1 rounded bg-sky-500/15 px-1 py-0.5 text-[7px] text-sky-200">当前编辑</span>}
                        {row.unbound && <span className="ml-1 rounded bg-surface-700/60 px-1 py-0.5 text-[7px] text-surface-400">未绑定</span>}
                      </span>
                      <span className="truncate text-surface-400" title={row.summary}>{row.summary}</span>
                      <span className="text-right font-mono text-surface-200">{fmt(row.currentExpected)}</span>
                      <span className="text-right font-mono text-sky-200">{row.recommendedExpected == null ? '—' : fmt(row.recommendedExpected)}</span>
                      <span className={`text-right font-mono ${row.delta == null ? 'text-surface-500' : row.delta >= 0 ? 'text-green-300' : 'text-red-300'}`}>{row.delta == null ? '—' : `${row.delta >= 0 ? '+' : ''}${row.delta.toFixed(1)}%`}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : combos.length > 0 ? (
          <div className="mt-1 text-[8px] text-surface-500">勾选组合后可在下方并排比较它们在当前配装与配装方案下的期望伤害。</div>
        ) : null}
      </div>
    </section>
  )
}
