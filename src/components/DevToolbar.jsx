import { useState, useEffect, useRef, useCallback } from 'react'
import { useLocation } from 'react-router-dom'
import { useDb } from '../context/DbContext'
import { useFoodCrawler, FoodLeakCheckModal } from './FoodCrawler'
import { useBookCrawler, BookLeakCheckModal } from './BookCrawler'
import { useMaterialCrawler } from './MaterialCrawler'
import { computeFoodGaps } from '../utils/foodGaps.mjs'
import { computeBookGaps } from '../utils/bookGaps.mjs'
import { buildWeaponUpdate, effectiveWeaponId } from '../utils/weaponCrawlSave.mjs'
import { useTerminal } from '../context/TerminalContext'
import useOverlay from '../hooks/useOverlay'
import GallerySizeDefaultsModal from './GallerySizeDefaults'
import CrawlSourceBadge from './CrawlSourceBadge'
import AuxSourcePicker from './AuxSourcePicker'
import { loadAuxSources, saveAuxSources, toggleAuxSource } from '../utils/auxSourcePrefs'
import { parseTowerDetail, parseTheaterDetail, parseLeylineDetail } from '../utils/challengeCrawl'
import {
  Database, Download, Upload, Trash2, X, Bug, History, Wrench,
  Loader2, Play, Pause, CheckCircle2, AlertCircle, Clock, Globe, Check, RefreshCw, Search, LayoutGrid
} from 'lucide-react'

// ─── 角色爬虫可选的爬取内容分类：勾选后爬取详情页并自动覆盖对应信息 ───
const CHARACTER_CRAWL_CATEGORIES = [
  { key: 'basic', label: '基础信息', desc: '英文名/称号/稀有度/简介/生日/所属/上线时间/命座名/元素/武器类型/地区' },
  { key: 'stats', label: '属性数值', desc: '80/90/95/100 级生命·攻击·防御及突破属性' },
  { key: 'talents', label: '天赋技能', desc: '普通攻击/元素战技/元素爆发/被动天赋（含倍率表与描述）' },
  { key: 'constellations', label: '命之座', desc: '命座名称与效果描述' },
  { key: 'effects', label: '相关效果', desc: '规则术语（技能附注引用的效果名称与内容）' },
  { key: 'materials', label: '培养材料', desc: '突破材料与天赋材料清单' },
  { key: 'stories', label: '角色故事', desc: '角色故事文本' },
  { key: 'voices', label: '角色语音', desc: '角色语音中文文字（分类 + 语音类型 + 正文，不含音频）' },
  { key: 'outfits', label: '时装', desc: '时装名称与描述' },
  { key: 'food', label: '特殊料理', desc: '料理名称/描述/效果' },
  { key: 'namecard', label: '名片', desc: '名片名称/描述' },
  { key: 'images', label: '图片', desc: '立绘与头像图片' },
]

// 从图标名生成 DB 中的图片文件名
// 图标名一般不带扩展名（UI_AvatarIcon_Ganyu → .png）；时装图是 CDN 上的 .webp，
// 已经带扩展名时原样保留，否则会写出 UI_Costume_X.webp.png 这种不存在的文件名。
function extractImageFile(iconName) {
  if (!iconName) return ''
  if (/\.(png|webp|jpe?g|gif|bmp|svg)$/i.test(iconName)) return iconName
  return `${iconName}.png`
}

// ─── 备份列表弹窗 ───
function BackupListModal({ isOpen, onClose }) {
  // M2：弹层焦点管理
  const ov = useOverlay({ open: isOpen, onClose, label: '备份管理' })
  const { listBackups, restoreBackup, deleteBackup } = useDb()
  const [backups, setBackups] = useState([])
  const [loading, setLoading] = useState(false)
  const [restoring, setRestoring] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const [confirmDelete, setConfirmDelete] = useState(null)  // 二次确认删除
  const [message, setMessage] = useState(null)

  useEffect(() => {
    if (isOpen) loadBackups()
  }, [isOpen])

  async function loadBackups() {
    setLoading(true)
    try {
      const res = await listBackups()
      if (res.success) setBackups(res.backups)
      else setBackups([])
    } catch (e) {
      console.error('Failed to load backups:', e)
      setBackups([])
    } finally {
      setLoading(false)
    }
  }

  async function handleRestore(filename) {
    if (!window.confirm(`确认用备份 "${filename}" 替换当前数据库？当前数据将被覆盖。`)) return
    setRestoring(filename)
    setMessage(null)
    try {
      const res = await restoreBackup(filename)
      if (res.success) {
        setMessage({ type: 'success', text: '数据库已恢复，请手动刷新页面以加载新数据。' })
        loadBackups()
      } else {
        setMessage({ type: 'error', text: res.error || '恢复失败' })
      }
    } catch (e) {
      setMessage({ type: 'error', text: e.message })
    } finally {
      setRestoring(null)
    }
  }

  function handleDeleteClick(filename) {
    if (confirmDelete === filename) {
      // 二次确认后执行删除
      performDelete(filename)
    } else {
      setConfirmDelete(filename)
      // 3秒后自动取消
      setTimeout(() => setConfirmDelete(null), 3000)
    }
  }

  async function performDelete(filename) {
    setDeleting(filename)
    setConfirmDelete(null)
    try {
      const res = await deleteBackup(filename)
      if (res.success) {
        loadBackups()
        setMessage({ type: 'success', text: '备份已删除' })
      } else {
        setMessage({ type: 'error', text: res.error || '删除失败' })
      }
    } catch (e) {
      setMessage({ type: 'error', text: e.message })
    } finally {
      setDeleting(null)
    }
  }

  function formatSize(bytes) {
    if (!bytes) return '0 B'
    if (bytes < 1024) return bytes + ' B'
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB'
  }

  function formatTime(str) {
    return str || ''
  }

  if (!isOpen) return null

  return (
    <div data-overlay ref={ov.overlayRef} {...ov.overlayProps} className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60" onClick={onClose}>
      <div
        className="w-full max-w-lg max-h-[70vh] bg-surface-900 border border-surface-700 rounded-t-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-surface-700">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-primary-400" />
            <h3 className="text-sm font-semibold">数据库备份列表</h3>
          </div>
          <button onClick={onClose} className="p-1 rounded text-surface-400 hover:text-surface-200 hover:bg-surface-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Message */}
        {message && (
          <div className={`mx-5 mt-3 px-3 py-2 rounded-lg text-xs flex items-center gap-2 ${
            message.type === 'success' ? 'bg-green-500/10 text-green-400 border border-green-500/20' :
            'bg-red-500/10 text-red-400 border border-red-500/20'
          }`}>
            {message.type === 'success' ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
            {message.text}
          </div>
        )}

        {/* List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-1">
          {loading ? (
            <div className="flex items-center justify-center py-10 text-surface-500">
              <Loader2 className="w-5 h-5 animate-spin" />
            </div>
          ) : backups.length === 0 ? (
            <div className="text-center py-10 text-surface-500 text-sm">暂无备份文件</div>
          ) : (
            backups.map(b => (
              <div key={b.filename} className="flex items-center gap-3 p-3 rounded-lg bg-surface-800/50 border border-surface-700/30 hover:border-surface-600/50 transition-colors group">
                <Database className="w-4 h-4 text-primary-400/60 shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-surface-200 truncate">{b.note}</p>
                  <p className="text-xs text-surface-500 flex items-center gap-2">
                    <span>{formatSize(b.size)}</span>
                    <span>·</span>
                    <span>{formatTime(b.mtime)}</span>
                  </p>
                </div>
                <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                  <button
                    onClick={() => handleRestore(b.filename)}
                    disabled={restoring === b.filename}
                    className="px-2 py-1 rounded text-xs text-green-400 hover:bg-green-500/10 disabled:opacity-50 flex items-center gap-1"
                  >
                    {restoring === b.filename ? <Loader2 className="w-3 h-3 animate-spin" /> : <Upload className="w-3 h-3" />}
                    恢复
                  </button>
                  <button
                    onClick={() => handleDeleteClick(b.filename)}
                    disabled={deleting === b.filename}
                    className={`px-2 py-1 rounded text-xs flex items-center gap-1 disabled:opacity-50 ${
                      confirmDelete === b.filename
                        ? 'text-red-300 bg-red-500/20'
                        : 'text-red-400 hover:bg-red-500/10'
                    }`}
                  >
                    {deleting === b.filename ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
                    {confirmDelete === b.filename ? '确认删除' : '删除'}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-surface-700 flex items-center justify-between">
          <span className="text-xs text-surface-500">{backups.length} 个备份</span>
          <button onClick={loadBackups} disabled={loading} className="px-3 py-1.5 rounded-lg text-xs bg-surface-700 hover:bg-surface-600 text-surface-300 transition-colors flex items-center gap-1">
            <Loader2 className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </button>
        </div>
      </div>
    </div>
  )
}

// ─── 备份数据库弹窗 ───
function BackupCreateModal({ isOpen, onClose }) {
  // M2：弹层焦点管理
  const ov = useOverlay({ open: isOpen, onClose, label: '创建备份' })
  const { createBackup } = useDb()
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState(null)

  useEffect(() => {
    if (isOpen) {
      setNote('')
      setMessage(null)
    }
  }, [isOpen])

  async function handleCreate() {
    const trimmed = note.trim()
    if (!trimmed) {
      setMessage({ type: 'error', text: '请输入备份备注' })
      return
    }
    setSaving(true)
    setMessage(null)
    try {
      const res = await createBackup(trimmed)
      if (res.success) {
        setMessage({ type: 'success', text: `备份成功: ${res.filename}` })
        setNote('')
      } else {
        setMessage({ type: 'error', text: res.error || '备份失败' })
      }
    } catch (e) {
      setMessage({ type: 'error', text: e.message })
    } finally {
      setSaving(false)
    }
  }

  if (!isOpen) return null

  return (
    <div data-overlay ref={ov.overlayRef} {...ov.overlayProps} className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60" onClick={onClose}>
      <div
        className="w-full max-w-sm bg-surface-900 border border-surface-700 rounded-2xl shadow-2xl overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3 border-b border-surface-700">
          <div className="flex items-center gap-2">
            <Download className="w-4 h-4 text-primary-400" />
            <h3 className="text-sm font-semibold">备份数据库</h3>
          </div>
          <button onClick={onClose} className="p-1 rounded text-surface-400 hover:text-surface-200 hover:bg-surface-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {message && (
            <div className={`px-3 py-2 rounded-lg text-xs flex items-center gap-2 ${
              message.type === 'success' ? 'bg-green-500/10 text-green-400 border border-green-500/20' :
              'bg-red-500/10 text-red-400 border border-red-500/20'
            }`}>
              {message.type === 'success' ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
              {message.text}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-surface-400 mb-1.5">备份备注</label>
            <input
              type="text"
              value={note}
              onChange={e => setNote(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleCreate()}
              placeholder="例如：v1.0初始数据"
              className="w-full px-3 py-2 rounded-lg bg-surface-800 border border-surface-600 text-sm text-surface-100 placeholder-surface-500 focus:outline-none focus:border-primary-500"
              autoFocus
            />
            <p className="text-xs text-surface-500 mt-1">备份将自动添加时间戳，列表中仅显示备注名</p>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-surface-700 flex justify-end gap-2">
          <button onClick={onClose} className="px-3 py-1.5 rounded-lg text-xs bg-surface-700 hover:bg-surface-600 text-surface-300 transition-colors">
            取消
          </button>
          <button
            onClick={handleCreate}
            disabled={saving || !note.trim()}
            className="px-4 py-1.5 rounded-lg text-xs bg-primary-600 hover:bg-primary-500 disabled:opacity-50 text-white transition-colors flex items-center gap-1.5"
          >
            {saving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Download className="w-3 h-3" />}
            备份
          </button>
        </div>
      </div>
    </div>
  )
}

// ─── 爬虫进度面板（纯展示 + 控制）───
function CrawlerPanel({ isOpen, onClose, tasks, running, paused, currentTask, onStart, onPause, onResume, onStop, fastMode, onToggleFastMode, crawlMode, onToggleCrawlMode, categories, onToggleCategory, onToggleAllCategories, source, auxSources, onToggleAuxSource }) {
  // M2：弹层焦点管理
  const ov = useOverlay({ open: isOpen, onClose, label: '信息爬虫' })
  const doneCount = tasks.filter(t => t.status === 'done').length
  const errorCount = tasks.filter(t => t.status === 'error').length
  const totalCount = tasks.length
  const hasLiveTasks = tasks.length > 0

  if (!isOpen) return null

  return (
    <div data-overlay ref={ov.overlayRef} {...ov.overlayProps} className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60" onClick={onClose}>
      <div
        className="w-full max-w-lg max-h-[70vh] bg-surface-900 border border-surface-700 rounded-t-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-surface-700">
          <div className="flex items-center gap-2">
            <Bug className="w-4 h-4 text-primary-400" />
            <h3 className="text-sm font-semibold">信息爬虫</h3>
            {totalCount > 0 && (
              <span className="text-xs text-surface-500">
                ({doneCount}/{totalCount})
              </span>
            )}
            {running && !paused && (
              <span className="text-xs text-primary-400 animate-pulse">运行中</span>
            )}
            {running && paused && (
              <span className="text-xs text-amber-400">已暂停</span>
            )}
          </div>
          <div className="flex items-center gap-1">
            {running && !paused && (
              <button onClick={onPause} className="p-1.5 rounded text-amber-400 hover:bg-amber-500/10" title="暂停">
                <Pause className="w-4 h-4" />
              </button>
            )}
            {running && paused && (
              <button onClick={onResume} className="p-1.5 rounded text-green-400 hover:bg-green-500/10" title="继续">
                <Play className="w-4 h-4" />
              </button>
            )}
            {running && (
              <button onClick={onStop} className="p-1.5 rounded text-red-400 hover:bg-red-500/10" title="停止">
                <X className="w-4 h-4" />
              </button>
            )}
            <button onClick={onClose} className="p-1 rounded text-surface-400 hover:text-surface-200 hover:bg-surface-700">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Current task / progress bar */}
        {currentTask && running && (
          <div className="px-5 py-2 border-b border-surface-700/50 bg-surface-800/50">
            <div className="flex items-center gap-2">
              <span className="text-xs text-surface-400">当前：</span>
              <span className="text-xs text-surface-200 truncate">{currentTask.name}</span>
              {currentTask.message && (
                <span className="text-xs text-surface-500">- {currentTask.message}</span>
              )}
            </div>
            {totalCount > 0 && (
              <div className="mt-1.5 h-1 rounded-full bg-surface-700 overflow-hidden">
                <div
                  className="h-full bg-primary-500 rounded-full transition-all duration-300"
                  style={{ width: `${Math.round((doneCount / totalCount) * 100)}%` }}
                />
              </div>
            )}
          </div>
        )}

        {/* Task list */}
        <div className="flex-1 overflow-y-auto p-3 space-y-1">
          {!hasLiveTasks ? (
            <div className="text-center py-10 text-surface-500 text-sm">
              暂无爬取任务
            </div>
          ) : (
            tasks.map((t, idx) => (
              <div key={idx} className="flex items-center gap-3 p-2.5 rounded-lg bg-surface-800/30">
                {t.status === 'pending' && <Clock className="w-4 h-4 text-surface-500 shrink-0" />}
                {t.status === 'running' && <Loader2 className="w-4 h-4 text-primary-400 animate-spin shrink-0" />}
                {t.status === 'done' && <CheckCircle2 className="w-4 h-4 text-green-400 shrink-0" />}
                {t.status === 'error' && <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />}
                <span className="text-sm text-surface-300 flex-1 truncate">{t.name}</span>
                {t.message && (
                  <span className={`text-xs ${
                    t.status === 'error' ? 'text-red-400' :
                    t.status === 'done' ? 'text-green-400' :
                    'text-surface-500'
                  }`}>
                    {t.message}
                  </span>
                )}
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-surface-700 space-y-2">
          {/* 爬取内容选择（角色爬虫：勾选后爬取并覆盖对应信息） */}
          {categories && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs text-surface-400">爬取内容</span>
                <button
                  onClick={onToggleAllCategories}
                  disabled={running}
                  className="text-xs text-primary-400 hover:text-primary-300 disabled:opacity-50"
                >
                  {categories.length === CHARACTER_CRAWL_CATEGORIES.length ? '全不选' : '全选'}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-1">
                {CHARACTER_CRAWL_CATEGORIES.map(cat => {
                  const checked = categories.includes(cat.key)
                  return (
                    <label
                      key={cat.key}
                      title={cat.desc}
                      className={`flex items-center gap-2 px-2 py-1.5 rounded-lg cursor-pointer transition-colors select-none ${
                        checked
                          ? 'bg-primary-500/10 text-surface-200'
                          : 'text-surface-500 hover:text-surface-300 hover:bg-surface-800/60'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => onToggleCategory(cat.key)}
                        disabled={running}
                        className="w-3.5 h-3.5 accent-primary-500 shrink-0"
                      />
                      <span className="text-xs">{cat.label}</span>
                    </label>
                  )
                })}
              </div>
              <p className="text-[10px] text-surface-500">爬取后将自动覆盖勾选项对应的信息</p>
            </div>
          )}
          {/* Crawl mode selector (武器/圣遗物爬虫) */}
          {!categories && (
            <div className="flex items-center justify-between">
              <span className="text-xs text-surface-400">爬取模式</span>
              <div className="flex items-center rounded-lg bg-surface-800 border border-surface-700 p-0.5">
                <button onClick={() => onToggleCrawlMode('full')} disabled={running}
                  className={`px-2 py-1 rounded text-xs transition-colors disabled:opacity-50 ${crawlMode === 'full' ? 'bg-surface-700 text-white' : 'text-surface-400 hover:text-surface-200'}`}>完整</button>
                <button onClick={() => onToggleCrawlMode('fill')} disabled={running}
                  className={`px-2 py-1 rounded text-xs transition-colors disabled:opacity-50 ${crawlMode === 'fill' ? 'bg-surface-700 text-white' : 'text-surface-400 hover:text-surface-200'}`}>填充</button>
                <button onClick={() => onToggleCrawlMode('fix')} disabled={running}
                  className={`px-2 py-1 rounded text-xs transition-colors disabled:opacity-50 ${crawlMode === 'fix' ? 'bg-surface-700 text-white' : 'text-surface-400 hover:text-surface-200'}`}>修复</button>
              </div>
            </div>
          )}
          {/* Fast mode toggle（角色爬虫不再需要：属性一律用公式计算，与页面完全一致） */}
          {typeof fastMode === 'boolean' && (
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-xs text-surface-400">快速模式</span>
                <button
                  onClick={onToggleFastMode}
                  disabled={running}
                  className={`relative w-9 h-5 rounded-full transition-colors disabled:opacity-50 ${
                    fastMode ? 'bg-primary-500' : 'bg-surface-600'
                  }`}
                >
                  <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-all ${
                    fastMode ? 'left-[18px]' : 'left-0.5'
                  }`} />
                </button>
              </div>
              <span className="text-xs text-surface-500">
                {fastMode ? '跳过故事抓取（快）' : '含故事抓取（完整）'}
              </span>
            </div>
          )}
          {onToggleAuxSource && (
            <AuxSourcePicker value={auxSources || []} onChange={onToggleAuxSource} disabled={running} />
          )}
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex flex-col gap-1">
              <div className="text-xs text-surface-500">
                {running
                  ? (paused ? '已暂停' : '爬取中...')
                  : errorCount > 0
                    ? `完成 ${doneCount}，失败 ${errorCount}`
                    : doneCount > 0
                      ? `全部完成 (${doneCount})`
                      : '待开始'}
              </div>
              <CrawlSourceBadge sources={source} />
            </div>
            <button
              onClick={onStart}
              disabled={running || !hasLiveTasks}
              className="px-4 py-1.5 rounded-lg text-xs bg-primary-600 hover:bg-primary-500 disabled:opacity-50 text-white transition-colors flex items-center gap-1.5 shrink-0"
            >
              <Play className="w-3 h-3" />
              开始爬取
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

// ─── 查漏选择弹窗：列出缺失条目（名称 + ID），供用户勾选后爬取 ───
function LeakCheckModal({
  isOpen, onClose, items, loading, onStart, warning,
  title = '武器查漏', itemLabel = '武器', source = ['nanoka', 'gitlab', 'lunaris'],
  auxSources = [], onToggleAuxSource,
}) {
  // M2：弹层焦点管理
  const ov = useOverlay({ open: isOpen, onClose, label: title })
  const [selectedIds, setSelectedIds] = useState([])

  // 打开或列表刷新时默认全选
  useEffect(() => {
    if (isOpen && items.length > 0) {
      setSelectedIds(items.map(i => i.id))
    }
  }, [isOpen, items])

  if (!isOpen) return null

  function toggle(id) {
    setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])
  }

  function toggleAll() {
    setSelectedIds(prev => prev.length === items.length ? [] : items.map(i => i.id))
  }

  const allChecked = items.length > 0 && selectedIds.length === items.length

  return (
    <div data-overlay ref={ov.overlayRef} {...ov.overlayProps} className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60" onClick={onClose}>
      <div
        className="w-full max-w-lg max-h-[75vh] bg-surface-900 border border-surface-700 rounded-t-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-surface-700">
          <div className="flex items-center gap-2">
            <Bug className="w-4 h-4 text-amber-400" />
            <h3 className="text-sm font-semibold">{title}</h3>
            {!loading && items.length > 0 && (
              <span className="text-xs text-surface-500">发现 {items.length} 个缺失{itemLabel}</span>
            )}
          </div>
          <button onClick={onClose} className="p-1 rounded text-surface-400 hover:text-surface-200 hover:bg-surface-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 数据版本回退警告 */}
        {warning && (
          <div className="mx-5 mt-3 px-3 py-2 rounded-lg text-xs flex items-start gap-2 bg-amber-500/10 text-amber-400 border border-amber-500/20">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{warning}</span>
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-surface-500 text-sm">
            <Loader2 className="w-4 h-4 animate-spin" />
            正在检测缺失{itemLabel}...
          </div>
        ) : items.length === 0 ? (
          <div className="text-center py-10 text-surface-500 text-sm">没有可爬取的缺失{itemLabel}</div>
        ) : (
          <>
            {/* 全选工具条 */}
            <div className="flex items-center justify-between px-5 py-2 border-b border-surface-700/50">
              <button onClick={toggleAll} className="flex items-center gap-2 text-xs text-surface-400 hover:text-surface-200">
                <span className={`w-4 h-4 rounded border flex items-center justify-center transition-colors ${
                  allChecked ? 'bg-primary-500 border-primary-500' : 'border-surface-600'
                }`}>
                  {allChecked && <Check className="w-3 h-3 text-white" />}
                </span>
                全选 / 全不选
              </button>
              <span className="text-xs text-surface-500">已选 {selectedIds.length} / {items.length}</span>
            </div>

            {/* 缺失武器列表 */}
            <div className="flex-1 overflow-y-auto p-3 space-y-1">
              {items.map(item => {
                const checked = selectedIds.includes(item.id)
                return (
                  <label
                    key={item.id}
                    className={`flex items-center gap-3 p-2.5 rounded-lg cursor-pointer transition-colors ${
                      checked
                        ? 'bg-primary-500/10 border border-primary-500/25'
                        : 'bg-surface-800/30 border border-transparent hover:bg-surface-800/60'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggle(item.id)}
                      className="w-4 h-4 accent-primary-500 shrink-0"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm text-surface-200 truncate">{item.name}</div>
                      {item.nameEn && (
                        <div className="text-xs text-surface-500 truncate">{item.nameEn}</div>
                      )}
                    </div>
                    <span className="text-xs text-surface-500 shrink-0">ID: {item.id}</span>
                  </label>
                )
              })}
            </div>

            {/* Footer */}
            <div className="px-5 py-3 border-t border-surface-700 flex items-center justify-between gap-3">
              <div className="min-w-0 flex flex-col gap-1">
                <span className="text-xs text-surface-500">
                  {selectedIds.length > 0
                    ? `将爬取选中的 ${selectedIds.length} 个${itemLabel}`
                    : `请选择要爬取的${itemLabel}`}
                </span>
                <CrawlSourceBadge sources={source} />
                {onToggleAuxSource && (
                  <AuxSourcePicker compact value={auxSources} onChange={onToggleAuxSource} disabled={loading} />
                )}
              </div>
              <button
                onClick={() => onStart(selectedIds)}
                disabled={selectedIds.length === 0}
                className="px-4 py-1.5 rounded-lg text-xs bg-primary-600 hover:bg-primary-500 disabled:opacity-50 text-white transition-colors flex items-center gap-1.5"
              >
                <Play className="w-3 h-3" />
                开始爬取 ({selectedIds.length})
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

// ─── 挑战爬虫面板：读取 nanoka 目录 → 选择期数 → 填充当前编辑表单 ───
function ChallengeCrawlerPanel({ isOpen, onClose, type, editing, onFill, auxSources = [], onToggleAuxSource }) {
  // M2：弹层焦点管理
  const ov = useOverlay({ open: isOpen, onClose, label: '挑战数据爬取' })
  const { challengeCatalog, challengeDetail } = useDb()
  const [catalog, setCatalog] = useState(null)  // null=加载中
  const [error, setError] = useState(null)
  const [busyId, setBusyId] = useState(null)
  const [result, setResult] = useState(null)

  const TYPE_LABELS = {
    spiral_abyss: '深境螺旋',
    imaginarium_theater: '幻想真境剧诗',
    perilous_trail: '幽境危战',
  }
  // 挑战的辅助源只支持玉璃（观测枢没有可用的期次/层数结构化接口）
  const aliothEnabled = (auxSources || []).includes('alioth')

  useEffect(() => {
    if (!isOpen) return
    setResult(null)
    setError(null)
    setCatalog(null)
    let cancelled = false
    ;(async () => {
      try {
        const res = await challengeCatalog(type, { auxSources: aliothEnabled ? ['alioth'] : [] })
        if (cancelled) return
        if (!res.success) { setError(res.error || '获取目录失败'); setCatalog([]); return }
        setCatalog(res.data || [])
      } catch (e) {
        if (!cancelled) { setError(e.message); setCatalog([]) }
      }
    })()
    return () => { cancelled = true }
  }, [isOpen, type, challengeCatalog, aliothEnabled])

  async function handleSelect(item) {
    if (busyId) return
    if (!editing) {
      setResult({ ok: false, msg: '请先打开编辑弹窗（编辑或添加），再选择期数' })
      return
    }
    setBusyId(item.id)
    setResult(null)
    try {
      const res = await challengeDetail(type, item.id, {
        auxSources: aliothEnabled ? ['alioth'] : [],
        periodName: item.name_zh,
        begin: item.begin,
        end: item.end,
      })
      if (!res.success) {
        setResult({ ok: false, msg: res.error || '获取详情失败' })
        return
      }
      let filled = null
      if (type === 'spiral_abyss') {
        const r = parseTowerDetail(res.data, { source: res.auxSource })
        const floorHint = r.hasMonsters ? '' : '（该期 nanoka 第12层暂无怪物数据，怪物未填充）'
        const hpHint = res.auxSource === 'alioth' ? '' : '（nanoka 无深渊真实血量，敌人只填等级）'
        filled = { type, form: r.form, children: r.children, summary: `已填充「${r.form.name_zh}」：渊月祝福、第12层敌人${floorHint}${hpHint}` }
      } else if (type === 'imaginarium_theater') {
        const r = parseTheaterDetail(res.data)
        filled = { type, form: r.form, children: r.children, summary: '已填充：推荐元素、开幕/特邀角色、回合3/6/8/10 BOSS（圣牌保留现有值）' }
      } else if (type === 'perilous_trail') {
        const r = parseLeylineDetail(res.data, res.keyOrder)
        filled = { type, form: r.form, children: r.children, summary: '已填充：险恶/无畏/绝境 BOSS 名称、等级、优势/劣势、详情（血量/隐藏信息/图片保留现有值）' }
      }
      if (!filled) {
        setResult({ ok: false, msg: '未知挑战类型' })
        return
      }
      onFill(filled)
      setResult({ ok: true, msg: filled.summary })
    } catch (e) {
      setResult({ ok: false, msg: e.message })
    } finally {
      setBusyId(null)
    }
  }

  if (!isOpen) return null

  return (
    <div data-overlay ref={ov.overlayRef} {...ov.overlayProps} className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60" onClick={onClose}>
      <div
        className="w-full max-w-lg max-h-[70vh] bg-surface-900 border border-surface-700 rounded-t-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-surface-700">
          <div className="flex items-center gap-2">
            <Bug className="w-4 h-4 text-primary-400" />
            <h3 className="text-sm font-semibold">挑战爬虫 - {TYPE_LABELS[type] || type}</h3>
            {catalog && catalog.length > 0 && (
              <span className="text-xs text-surface-500">({catalog.length} 期)</span>
            )}
          </div>
          <button onClick={onClose} className="p-1 rounded text-surface-400 hover:text-surface-200 hover:bg-surface-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 提示 */}
        <div className="px-5 pt-3">
          {editing ? (
            <p className="text-[11px] text-primary-400/80">选择期数后将自动填充到当前编辑弹窗（覆盖对应字段，请检查后保存）</p>
          ) : (
            <p className="text-[11px] text-amber-400/90">请先打开编辑弹窗（编辑或添加），再选择期数填充</p>
          )}
        </div>

        {aliothEnabled && type !== 'spiral_abyss' && (
          <p className="px-5 pt-1 text-[11px] text-surface-500">玉璃补期目前只支持深境螺旋；剧诗 / 危战仍以 nanoka 目录为准。</p>
        )}

        {/* 结果消息 */}
        {result && (
          <div className={`mx-5 mt-2 px-3 py-2 rounded-lg text-xs flex items-center gap-2 ${
            result.ok ? 'bg-green-500/10 text-green-400 border border-green-500/20' :
            'bg-red-500/10 text-red-400 border border-red-500/20'
          }`}>
            {result.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
            {result.msg}
          </div>
        )}

        {/* 目录列表 */}
        <div className="flex-1 overflow-y-auto p-3 space-y-1">
          {error && (
            <div className="text-center py-8 text-red-400 text-xs">获取目录失败：{error}</div>
          )}
          {!error && catalog === null && (
            <div className="flex items-center justify-center gap-2 py-10 text-surface-500 text-sm">
              <Loader2 className="w-5 h-5 animate-spin" />
              正在读取挑战目录...
            </div>
          )}
          {!error && catalog !== null && catalog.length === 0 && (
            <div className="text-center py-10 text-surface-500 text-sm">目录为空</div>
          )}
          {catalog && catalog.map(item => (
            <button
              key={item.id}
              onClick={() => handleSelect(item)}
              disabled={!!busyId}
              className={`w-full flex items-center gap-3 p-2.5 rounded-lg text-left transition-colors disabled:opacity-60 ${
                busyId === item.id
                  ? 'bg-primary-500/10 border border-primary-500/25'
                  : 'bg-surface-800/30 border border-transparent hover:bg-surface-800/60'
              }`}
            >
              {busyId === item.id ? (
                <Loader2 className="w-4 h-4 text-primary-400 animate-spin shrink-0" />
              ) : (
                <Clock className="w-4 h-4 text-surface-500 shrink-0" />
              )}
              <div className="flex-1 min-w-0">
                <div className="text-sm text-surface-200 truncate">{item.name_zh || `期数 ${item.id}`}</div>
                {item.begin && (
                  <div className="text-xs text-surface-500">{item.begin} 至 {item.end || '?'}</div>
                )}
              </div>
              <span className="text-[10px] text-surface-500 font-mono shrink-0">ID: {item.id}</span>
            </button>
          ))}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-surface-700 flex items-end justify-between gap-3">
          <div className="min-w-0 space-y-2">
            <CrawlSourceBadge sources={['nanoka', ...(aliothEnabled ? ['alioth'] : [])]} />
            {onToggleAuxSource && (
              <AuxSourcePicker
                value={aliothEnabled ? ['alioth'] : []}
                onChange={onToggleAuxSource}
                ids={['alioth']}
                hint="用于补 nanoka 缺失的深境螺旋期数"
              />
            )}
          </div>
          <button
            onClick={() => { setResult(null); setError(null); setCatalog(null); challengeCatalog(type, { auxSources: aliothEnabled ? ['alioth'] : [] }).then(res => {
              if (res.success) setCatalog(res.data || [])
              else { setError(res.error || '获取目录失败'); setCatalog([]) }
            }).catch(e => { setError(e.message); setCatalog([]) }) }}
            className="px-3 py-1.5 rounded-lg text-xs bg-surface-700 hover:bg-surface-600 text-surface-300 transition-colors"
          >
            刷新目录
          </button>
        </div>
      </div>
    </div>
  )
}

// ─── 主开发者工具栏 ───
export default function DevToolbar() {
  const { devMode } = useDb()
  const location = useLocation()
  const { clearSelection } = useTerminal()
  const { crawlCharacter, checkMissingCharacters, crawlWeapon, checkMissingWeapons, crawlArtifact, checkMissingArtifacts, crawlWishes, crawlWishImages, downloadBannerImage, cleanupScrapeWindow, query, downloadMaterialImage, checkMissingFoods, checkMissingBooks } = useDb()
  // DevToolbar 在 <Routes> 外部，useParams() 不可用。
  // 武器/圣遗物/食物/书籍的详情已并入列表页右侧详情栏，点条目不再改 URL，
  // 所以这些板块的"当前条目"由页内详情栏广播（见 hooks/useSplitDetail.js），
  // 路径里的 id 只作为深链进来时的兜底。
  const [splitDetail, setSplitDetail] = useState({ module: null, id: null })
  useEffect(() => {
    const handler = (e) => setSplitDetail(e.detail || { module: null, id: null })
    window.addEventListener('split-detail-active', handler)
    return () => window.removeEventListener('split-detail-active', handler)
  }, [])
  const splitId = (mod) => (splitDetail.module === mod && splitDetail.id != null ? String(splitDetail.id) : null)

  const detailId = location.pathname.match(/^\/characters\/(\d+)/)?.[1] || null
  const weaponDetailId = location.pathname.match(/^\/weapons\/(\d+)/)?.[1] || splitId('weapons')
  const artifactDetailId = location.pathname.match(/^\/artifacts\/(\d+)/)?.[1] || splitId('artifacts')
  const foodDetailId = location.pathname.match(/^\/foods\/(\d+)/)?.[1] || splitId('foods')
  const bookDetailId = location.pathname.match(/^\/books\/(\d+)/)?.[1] || splitId('books')
  // 背包列表点击只切详情栏、不改 URL，所以优先用 split-detail 广播的当前条目
  const materialDetailId = splitId('materials') || location.pathname.match(/^\/materials\/(\d+)/)?.[1] || null
  const [backupListOpen, setBackupListOpen] = useState(false)
  const [backupCreateOpen, setBackupCreateOpen] = useState(false)
  const [crawlerOpen, setCrawlerOpen] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => localStorage.getItem('sidebar_collapsed') === '1')

  useEffect(() => {
    const handler = () => setSidebarCollapsed(localStorage.getItem('sidebar_collapsed') === '1')
    window.addEventListener('sidebar-toggled', handler)
    return () => window.removeEventListener('sidebar-toggled', handler)
  }, [])
  const [characterName, setCharacterName] = useState('')
  const [characterId, setCharacterId] = useState(null)
  const [selectedChars, setSelectedChars] = useState([])
  const [selectedWeapons, setSelectedWeapons] = useState([])  // 武器页面选中项
  const [selectedMats, setSelectedMats] = useState([])  // 材料页面选中项
  const [selectedArtifacts, setSelectedArtifacts] = useState([])  // 圣遗物页面选中项
  const [selectedFoods, setSelectedFoods] = useState([])  // 食物页面选中项
  const [selectedBooks, setSelectedBooks] = useState([])  // 书籍页面选中项

  // ── 武器爬虫状态 ──
  const [weaponCrawlerOpen, setWeaponCrawlerOpen] = useState(false)
  const [weaponName, setWeaponName] = useState('')
  const [weaponId, setWeaponId] = useState(null)
  const [weaponTasks, setWeaponTasks] = useState([])
  const [weaponRunning, setWeaponRunning] = useState(false)
  const [weaponPaused, setWeaponPaused] = useState(false)
  const weaponPausedRef = useRef(false)
  const weaponRunningRef = useRef(false)
  const [weaponCurrentTask, setWeaponCurrentTask] = useState(null)
  const [weaponFastMode, setWeaponFastMode] = useState(false)
  const [weaponCrawlMode, setWeaponCrawlMode] = useState('full')

  // ── 武器查漏弹窗状态 ──
  const [leakCheckOpen, setLeakCheckOpen] = useState(false)
  const [leakCheckLoading, setLeakCheckLoading] = useState(false)
  const [leakCheckItems, setLeakCheckItems] = useState([])
  const [leakCheckWarning, setLeakCheckWarning] = useState(null)

  // ── 角色查漏弹窗状态 ──
  const [charLeakCheckOpen, setCharLeakCheckOpen] = useState(false)
  const [charLeakCheckLoading, setCharLeakCheckLoading] = useState(false)
  const [charLeakCheckItems, setCharLeakCheckItems] = useState([])
  const [charLeakCheckWarning, setCharLeakCheckWarning] = useState(null)

  // ── 圣遗物爬虫状态 ──
  const [artifactCrawlerOpen, setArtifactCrawlerOpen] = useState(false)
  const [artifactName, setArtifactName] = useState('')
  const [artifactId, setArtifactId] = useState(null)
  const [artifactTasks, setArtifactTasks] = useState([])
  const [artifactRunning, setArtifactRunning] = useState(false)
  const [artifactPaused, setArtifactPaused] = useState(false)
  const artifactPausedRef = useRef(false)
  const artifactRunningRef = useRef(false)
  const [artifactCurrentTask, setArtifactCurrentTask] = useState(null)
  const [artifactFastMode, setArtifactFastMode] = useState(false)
  const [artifactCrawlMode, setArtifactCrawlMode] = useState('full')

  // ── 祈愿爬虫状态 ──
  const [wishCrawlerOpen, setWishCrawlerOpen] = useState(false)
  const [wishTasks, setWishTasks] = useState([])
  const [wishRunning, setWishRunning] = useState(false)
  const [wishPaused, setWishPaused] = useState(false)
  const wishPausedRef = useRef(false)
  const wishRunningRef = useRef(false)
  const [wishCurrentTask, setWishCurrentTask] = useState(null)

  // ── 食物爬虫 ──
  // 逻辑（任务队列 / 落库 / 查漏比对）都在 components/FoodCrawler.jsx，
  // 进度面板复用下面的通用 CrawlerPanel，与武器/圣遗物爬虫保持一致。
  const foodCrawler = useFoodCrawler({
    onSaved: () => {
      // 食物页面用模块级缓存，跨组件写库后要靠这个事件通知它回源
      window.dispatchEvent(new CustomEvent('food-data-changed'))
    },
  })
  const [foodName, setFoodName] = useState('')
  const [foodLeakOpen, setFoodLeakOpen] = useState(false)
  const [foodLeakLoading, setFoodLeakLoading] = useState(false)
  const [foodLeakGroups, setFoodLeakGroups] = useState([])
  const [foodLeakWarning, setFoodLeakWarning] = useState(null)

  // ── 材料爬虫（背包单条）──
  // 只更新当前打开的材料；落库后由 MaterialCrawler 广播 material-data-changed。
  const materialCrawler = useMaterialCrawler()

  // ── 书籍爬虫 ──
  // 与食物爬虫同构：逻辑在 components/BookCrawler.jsx，进度面板复用 CrawlerPanel。
  const bookCrawler = useBookCrawler({
    onSaved: () => {
      // 书籍页面用模块级缓存，跨组件写库后要靠这个事件通知它回源
      window.dispatchEvent(new CustomEvent('book-data-changed'))
    },
  })
  const [bookName, setBookName] = useState('')
  const [bookLeakOpen, setBookLeakOpen] = useState(false)
  const [bookLeakLoading, setBookLeakLoading] = useState(false)
  const [bookLeakGroups, setBookLeakGroups] = useState([])
  const [bookLeakWarning, setBookLeakWarning] = useState(null)

  // ── 爬虫状态（提升到 DevToolbar 层级，导航不丢失）──
  const [tasks, setTasks] = useState([])
  const [running, setRunning] = useState(false)
  const [paused, setPaused] = useState(false)
  const pausedRef = useRef(false)
  const runningRef = useRef(false)
  const [currentTask, setCurrentTask] = useState(null)
  // 勾选要爬取并覆盖的内容分类（默认全选）
  const [crawlCategories, setCrawlCategories] = useState(() => CHARACTER_CRAWL_CATEGORIES.map(c => c.key))

  // Determine if we're on a character page
  const isCharacterPage = location.pathname.startsWith('/characters')
  const isDetailPage = location.pathname.startsWith('/characters/') && !!detailId
  const isWeaponPage = location.pathname.startsWith('/weapons')
  const isWeaponDetailPage = location.pathname.startsWith('/weapons') && !!weaponDetailId
  const isMaterialPage = location.pathname.startsWith('/materials')
  const isFoodPage = location.pathname.startsWith('/foods')
  const isFoodDetailPage = location.pathname.startsWith('/foods') && !!foodDetailId
  const isBookPage = location.pathname.startsWith('/books')
  const isBookDetailPage = location.pathname.startsWith('/books') && !!bookDetailId
  const isArtifactPage = location.pathname.startsWith('/artifacts')
  const isArtifactDetailPage = location.pathname.startsWith('/artifacts') && !!artifactDetailId
  const isWishPage = location.pathname.startsWith('/wishes')
  const isTerminalPage = location.pathname === '/terminal'
  const isChallengePage = location.pathname.startsWith('/challenges')

  // ── 挑战爬虫状态（由 ChallengesPage 上报当前类型与编辑弹窗状态）──
  const [challengeCrawlerOpen, setChallengeCrawlerOpen] = useState(false)
  const [gallerySizeOpen, setGallerySizeOpen] = useState(false)
  const [challengeType, setChallengeType] = useState('perilous_trail')
  const [challengeEditing, setChallengeEditing] = useState(false)

  // 辅助源（玉璃 / 观测枢）：各爬虫模块共用一份，跨导航保留
  const [auxSources, setAuxSources] = useState(loadAuxSources)
  useEffect(() => { saveAuxSources(auxSources) }, [auxSources])
  const toggleAux = (id) => setAuxSources(prev => toggleAuxSource(prev, id))

  useEffect(() => {
    function handleState(e) {
      if (!e.detail) return
      if (e.detail.type) setChallengeType(e.detail.type)
      setChallengeEditing(!!e.detail.editing)
    }
    window.addEventListener('devtoolbar-challenge-state', handleState)
    return () => window.removeEventListener('devtoolbar-challenge-state', handleState)
  }, [])

  // ── 页面编辑弹窗（EditModal 等）打开状态：弹窗遮罩盖住侧边栏、工具栏却在其上，
  // 侧边栏区域会显得空荡/截断，需要把工具栏背景向左延伸到侧边栏区域 ──
  const [overlayOpen, setOverlayOpen] = useState(false)
  useEffect(() => {
    function handleModal(e) {
      setOverlayOpen(!!e.detail?.open)
    }
    window.addEventListener('app-modal-open', handleModal)
    return () => window.removeEventListener('app-modal-open', handleModal)
  }, [])

  // ── 世界树测试状态 ──
  const [genshinStep, setGenshinStep] = useState(null)
  const [genshinResult, setGenshinResult] = useState('')
  const [worldTreeTest, setWorldTreeTest] = useState(false)

  useEffect(() => {
    window.electronAPI?.getUserConfig?.().then(config => { if (config?.worldTreeTest != null) setWorldTreeTest(config.worldTreeTest) }).catch(() => {})
  }, [])

  const toggleWorldTreeTest = useCallback(async (v) => {
    setWorldTreeTest(v)
    await window.electronAPI?.setUserConfig?.('worldTreeTest', v).catch(() => {})
  }, [])

  // Listen for character selection from CharactersPage (via custom event)
  useEffect(() => {
    function handleSelection(e) {
      setSelectedChars(e.detail || [])
    }
    window.addEventListener('devtoolbar-selection', handleSelection)
    return () => window.removeEventListener('devtoolbar-selection', handleSelection)
  }, [])

  // Listen for material selection from MaterialsPage
  useEffect(() => {
    function handleSelection(e) {
      setSelectedMats(e.detail || [])
    }
    window.addEventListener('devtoolbar-material-selection', handleSelection)
    return () => window.removeEventListener('devtoolbar-material-selection', handleSelection)
  }, [])

  // Listen for artifact selection from ArtifactsPage
  useEffect(() => {
    function handleSelection(e) {
      setSelectedArtifacts(e.detail || [])
    }
    window.addEventListener('devtoolbar-artifact-selection', handleSelection)
    return () => window.removeEventListener('devtoolbar-artifact-selection', handleSelection)
  }, [])

  // Listen for weapon selection from WeaponsPage
  useEffect(() => {
    function handleSelection(e) {
      setSelectedWeapons(e.detail || [])
    }
    window.addEventListener('devtoolbar-weapon-selection', handleSelection)
    return () => window.removeEventListener('devtoolbar-weapon-selection', handleSelection)
  }, [])

  // Listen for book selection from BooksPage
  useEffect(() => {
    const handleSelection = (e) => setSelectedBooks(e.detail || [])
    window.addEventListener('devtoolbar-book-selection', handleSelection)
    return () => window.removeEventListener('devtoolbar-book-selection', handleSelection)
  }, [])

  // 书籍详情页：取书名供爬虫任务列表显示
  useEffect(() => {
    if (!isBookDetailPage || !bookDetailId) return
    let cancelled = false
    ;(async () => {
      try {
        const res = await query('SELECT name_zh FROM books WHERE id = ?', [bookDetailId])
        if (!cancelled) setBookName(res.data?.[0]?.name_zh || '')
      } catch (_) {}
    })()
    return () => { cancelled = true }
  }, [isBookDetailPage, bookDetailId])

  // Listen for food selection from FoodsPage
  useEffect(() => {
    function handleSelection(e) {
      setSelectedFoods(e.detail || [])
    }
    window.addEventListener('devtoolbar-food-selection', handleSelection)
    return () => window.removeEventListener('devtoolbar-food-selection', handleSelection)
  }, [])

  // 食物详情页：取当前条目的名称，供爬虫任务使用
  useEffect(() => {
    if (!isFoodDetailPage || !foodDetailId) return
    let cancelled = false
    ;(async () => {
      try {
        const res = await query('SELECT name_zh FROM foods WHERE id = ?', [foodDetailId])
        if (!cancelled) setFoodName(res.data?.[0]?.name_zh || '')
      } catch (_) {}
    })()
    return () => { cancelled = true }
  }, [isFoodDetailPage, foodDetailId])

  // Load character name for detail page
  useEffect(() => {
    if (isDetailPage && detailId) {
      async function loadName() {
        try {
          const res = await query('SELECT name_zh, id FROM characters WHERE id = ?', [detailId])
          if (res.data && res.data.length > 0) {
            setCharacterName(res.data[0].name_zh || '')
            setCharacterId(res.data[0].id)
          }
        } catch (_) {}
      }
      loadName()
    } else {
      setCharacterName('')
      setCharacterId(null)
    }
  }, [isDetailPage, detailId])

  // Load weapon name for detail page
  useEffect(() => {
    if (isWeaponDetailPage && weaponDetailId) {
      async function loadName() {
        try {
          const res = await query('SELECT name_zh, id FROM weapons WHERE id = ?', [weaponDetailId])
          if (res.data && res.data.length > 0) {
            setWeaponName(res.data[0].name_zh || '')
            setWeaponId(res.data[0].id)
          }
        } catch (_) {}
      }
      loadName()
    } else {
      setWeaponName('')
      setWeaponId(null)
    }
  }, [isWeaponDetailPage, weaponDetailId])

  // Load artifact name for detail page
  useEffect(() => {
    if (isArtifactDetailPage && artifactDetailId) {
      async function loadName() {
        try {
          const res = await query('SELECT name_zh, id FROM artifacts WHERE id = ?', [artifactDetailId])
          if (res.data && res.data.length > 0) {
            setArtifactName(res.data[0].name_zh || '')
            setArtifactId(res.data[0].id)
          }
        } catch (_) {}
      }
      loadName()
    } else {
      setArtifactName('')
      setArtifactId(null)
    }
  }, [isArtifactDetailPage, artifactDetailId])

  // ── 爬虫逻辑 ──

  // 构建任务列表（不启动），供面板打开或点击开始时使用
  function buildTaskList() {
    if (isDetailPage && characterName && characterId) {
      return [{ id: characterId, name: characterName, status: 'pending', message: '' }]
    }
    if (selectedChars.length > 0) {
      return selectedChars.map(c => ({ id: c.id, name: c.name_zh, status: 'pending', message: '' }))
    }
    return []
  }

  function openCrawler() {
    // 始终允许打开面板（后台爬取时也能查看进度）
    // 每次打开面板时，如果当前没有运行中的任务，则用当前上下文刷新任务列表
    if (!runningRef.current) {
      setTasks(buildTaskList())
    }
    setCrawlerOpen(true)
  }

  // ── 材料类型修复工具 ──
  async function fixMaterialTypes() {
    if (selectedMats.length === 0) {
      alert('请先在材料列表中选中需要修复的材料')
      return
    }

    if (!window.confirm(
      `将对选中的 ${selectedMats.length} 个材料进行类型规范化修复：\n` +
      '• 「角色突破材料」「角色突破素材」→「角色突破」\n' +
      '• 「枫丹地区特产」「璃月地区特产」等 →「地区特产」\n\n' +
      '确定执行？'
    )) return

    try {
      const selectedIds = selectedMats.map(m => m.id)
      const idPlaceholders = selectedIds.map(() => '?').join(',')

      // 查询选中材料的当前类型
      const typesRes = await query(
        `SELECT DISTINCT type FROM materials WHERE id IN (${idPlaceholders}) AND type IS NOT NULL AND type != ?`,
        [...selectedIds, '']
      )
      const allTypes = (typesRes.data || []).map(r => r.type)
      console.log('[fixMaterialTypes] selected types:', allTypes)

      // 构建修复映射
      const fixMap = {}
      
      // 角色突破材料 / 角色突破素材 → character_ascension
      for (const t of ['角色突破材料', '角色突破素材']) {
        if (allTypes.includes(t)) fixMap[t] = 'character_ascension'
      }

      // 特产类统一为 local_specialty
      const specialtyTypes = allTypes.filter(t => t.includes('特产'))
      for (const t of specialtyTypes) {
        fixMap[t] = 'local_specialty'
      }

      let fixed = 0
      for (const [oldType, newType] of Object.entries(fixMap)) {
        const res = await query(
          `UPDATE materials SET type = ? WHERE type = ? AND id IN (${idPlaceholders})`,
          [newType, oldType, ...selectedIds]
        )
        if (res.changes > 0) {
          console.log(`[fixMaterialTypes] ${oldType} → ${newType}: ${res.changes} rows`)
          fixed += res.changes
        }
      }

      alert(`类型修复完成！共修复 ${fixed} 条记录。`)
    } catch (e) {
      console.error('[fixMaterialTypes] error:', e)
      alert('修复失败：' + e.message)
    }
  }

  // ── 清除角色数据（保留名字和ID）──
  async function clearCharacterData() {
    const targets = isDetailPage && characterId
      ? [{ id: characterId, name: characterName }]
      : selectedChars.length > 0
        ? selectedChars.map(c => ({ id: c.id, name: c.name_zh }))
        : []
    
    if (targets.length === 0) return
    const nameList = targets.map(t => t.name).join('、')
    if (!window.confirm(`确认清除以下角色的数据（保留名字和ID）？\n${nameList}\n\n此操作不可撤销！`)) return
    if (!window.confirm(`再次确认：清除 ${nameList} 的全部数据？`)) return

    for (const t of targets) {
      try {
        await query('DELETE FROM character_talents WHERE character_id = ?', [t.id])
        await query('DELETE FROM character_constellations WHERE character_id = ?', [t.id])
        await query('DELETE FROM character_related_effects WHERE character_id = ?', [t.id])
        await query('DELETE FROM character_ascension_materials WHERE character_id = ?', [t.id])
        await query('DELETE FROM character_talent_materials WHERE character_id = ?', [t.id])
        await query('DELETE FROM character_stories WHERE character_id = ?', [t.id])
        await query('DELETE FROM character_voices WHERE character_id = ?', [t.id])
        await query('DELETE FROM character_outfits WHERE character_id = ?', [t.id])
        await query(`UPDATE characters SET 
          title_zh = NULL, rarity = 5, element_id = NULL, weapon_type_id = NULL, region_id = NULL,
          birthday = NULL, affiliation = NULL, release_date = NULL, constellation_zh = NULL,
          description_zh = NULL, story = NULL, splash_art = NULL, card_art = NULL, namecard_art = NULL,
          dish_name = NULL, dish_description = NULL, dish_effect = NULL, dish_image = NULL,
          hp_80 = NULL, hp_90 = NULL, hp_95 = NULL, hp_100 = NULL,
          atk_80 = NULL, atk_90 = NULL, atk_95 = NULL, atk_100 = NULL,
          def_80 = NULL, def_90 = NULL, def_95 = NULL, def_100 = NULL,
          ascension_stat = NULL, ascension_stat_value = NULL, ascension_stats = NULL,
          gallery_images = NULL, namecard_name = NULL, namecard_description = NULL, namecard_art = NULL
          WHERE id = ?`, [t.id])
      } catch (e) {
        console.error('Failed to clear character data:', t.name, e)
      }
    }
    alert(`已清除 ${targets.length} 个角色的数据`)
  }

  async function startCrawl() {
    if (runningRef.current) return
    const list = tasks.length > 0 ? [...tasks] : buildTaskList()
    if (list.length === 0) return
    await runCharacterCrawl(list)
  }

  // 供普通爬虫和「查漏模式」共用：按传入的任务列表批量爬取并落库
  async function runCharacterCrawl(list) {
    if (runningRef.current || list.length === 0) return
    setTasks(list)
    runningRef.current = true
    setRunning(true)
    setPaused(false)
    pausedRef.current = false

    // 小并发批量爬取（3 个并行）：角色数据都是独立 JSON 请求，
    // 串行时总耗时 = 每角色耗时 × 数量，并发可显著提速。
    // 暂停/停止语义保持：任务执行期间不可中断，但取下一个任务前检查暂停/停止
    const CONCURRENCY = 3
    let nextIdx = 0
    const workers = Array.from({ length: Math.min(CONCURRENCY, list.length) }, async () => {
      while (runningRef.current) {
        if (pausedRef.current) {
          await new Promise(r => setTimeout(r, 200))
          continue
        }
        const i = nextIdx++
        if (i >= list.length) break

        const task = list[i]
        setCurrentTask(task)
        setTasks(prev => prev.map((t, idx) =>
          idx === i ? { ...t, status: 'running', message: '正在爬取...' } : t
        ))

        try {
          const res = await crawlCharacter(task.name, { auxSources })
          if (res.success) {
            await saveCharacterData(task.id, res.data, crawlCategories)
            let audioMessage = ''
            const wantsVoices = !crawlCategories || crawlCategories.includes('voices')
            if (wantsVoices) {
              setTasks(prev => prev.map((t, idx) =>
                idx === i ? { ...t, status: 'running', message: '补抓语音音频...' } : t
              ))
              try {
                const audio = await window.electronAPI.crawlCharacterVoiceAudio(task.name, res.data.voices || [])
                if (!audio?.success) audioMessage = `；音频补抓失败：${audio?.error || '未知错误'}`
              } catch (e) {
                audioMessage = `；音频补抓失败：${e.message}`
              }
            }
            setTasks(prev => prev.map((t, idx) =>
              idx === i ? { ...t, status: 'done', message: `完成${audioMessage}` } : t
            ))
          } else {
            setTasks(prev => prev.map((t, idx) =>
              idx === i ? { ...t, status: 'error', message: res.error || '爬取失败' } : t
            ))
          }
        } catch (e) {
          setTasks(prev => prev.map((t, idx) =>
            idx === i ? { ...t, status: 'error', message: e.message } : t
          ))
        }
      }
    })
    await Promise.all(workers)

    setRunning(false)
    runningRef.current = false
    setCurrentTask(null)
  }

  function pauseCrawl() {
    setPaused(true)
    pausedRef.current = true
  }

  function resumeCrawl() {
    setPaused(false)
    pausedRef.current = false
  }

  function stopCrawl() {
    runningRef.current = false
    setRunning(false)
    setPaused(false)
    pausedRef.current = false
    setCurrentTask(null)
  }

  // 保存爬取的角色数据到数据库 — 按勾选的分类覆盖对应信息
  async function saveCharacterData(charId, data, categories = null) {
    const selected = new Set(categories && categories.length > 0
      ? categories
      : CHARACTER_CRAWL_CATEGORIES.map(c => c.key))

    // 查漏模式可能爬到数据库里还没有的新角色：先补一行最小记录，后面的
    // 分类保存才有 UPDATE 的目标。已有角色不会走到 INSERT。
    const existing = await query('SELECT id FROM characters WHERE id = ?', [charId])
    if (!(existing.data || []).length) {
      const nameZh = data.name_zh || data.name || ''
      if (!nameZh) throw new Error('爬取结果缺少角色名称，无法新建角色')
      await query(
        `INSERT INTO characters (
          id, name_zh, name_en, title_zh, rarity, element_id, weapon_type_id, region_id,
          birthday, affiliation, release_date, constellation_zh, description_zh
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          charId, nameZh, data.name_en || '', data.title_zh || '', data.rarity || 5,
          data.element_id ?? null, data.weapon_type_id ?? null, data.region_id ?? null,
          data.birthday || '', data.affiliation || '', data.release_date || '',
          data.constellation_zh || '', data.description_zh || '',
        ]
      )
    }

    // ── 基础信息：覆盖 ──
    if (selected.has('basic')) {
      const fields = []
      const values = []
      if (data.name_en) { fields.push('name_en = ?'); values.push(data.name_en) }
      if (data.title_zh) { fields.push('title_zh = ?'); values.push(data.title_zh) }
      if (data.rarity) { fields.push('rarity = ?'); values.push(data.rarity) }
      if (data.constellation_zh) { fields.push('constellation_zh = ?'); values.push(data.constellation_zh) }
      if (data.description_zh) { fields.push('description_zh = ?'); values.push(data.description_zh) }
      if (data.birthday) { fields.push('birthday = ?'); values.push(data.birthday) }
      if (data.affiliation) { fields.push('affiliation = ?'); values.push(data.affiliation) }
      if (data.release_date) { fields.push('release_date = ?'); values.push(data.release_date) }
      // 编辑资料页字段：元素/武器类型/地区（爬取端已映射为本地数据库 ID）
      if (data.element_id != null) { fields.push('element_id = ?'); values.push(data.element_id) }
      if (data.weapon_type_id != null) { fields.push('weapon_type_id = ?'); values.push(data.weapon_type_id) }
      if (data.region_id != null) { fields.push('region_id = ?'); values.push(data.region_id) }
      if (fields.length > 0) {
        await query(`UPDATE characters SET ${fields.join(', ')} WHERE id = ?`, [...values, charId])
      }
    }

    // ── 属性数值：覆盖 ──
    if (selected.has('stats') && data.stats) {
      const fields = []
      const values = []
      for (const lvl of ['80', '90', '95', '100']) {
        if (data.stats[`hp_${lvl}`] != null) { fields.push(`hp_${lvl} = ?`); values.push(data.stats[`hp_${lvl}`]) }
        if (data.stats[`atk_${lvl}`] != null) { fields.push(`atk_${lvl} = ?`); values.push(data.stats[`atk_${lvl}`]) }
        if (data.stats[`def_${lvl}`] != null) { fields.push(`def_${lvl} = ?`); values.push(data.stats[`def_${lvl}`]) }
      }
      if (data.ascension_stat_name) { fields.push('ascension_stat = ?'); values.push(data.ascension_stat_name) }
      if (data.ascension_stat_value) { fields.push('ascension_stats = ?'); values.push(data.ascension_stat_value) }
      if (fields.length > 0) {
        await query(`UPDATE characters SET ${fields.join(', ')} WHERE id = ?`, [...values, charId])
      }
    }

    // ── 天赋技能（含被动）：覆盖 ──
    if (selected.has('talents')) {
      await query('DELETE FROM character_talents WHERE character_id = ?', [charId])
      const allTalents = [...(data.talents || []), ...(data.passives || [])]
      for (const t of allTalents) {
        const skillTable = t.skill_table ? JSON.stringify(t.skill_table) : null
        await query(
          `INSERT INTO character_talents (character_id, type, name_zh, description_zh, sort_order, skill_table, icon) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [charId, t.type, t.name_zh, t.description_zh, t.sort_order, skillTable, extractImageFile(t.icon)]
        )
        if (t.icon) downloadMaterialImage(t.icon).catch(() => {})
      }
    }

    // ── 命之座：覆盖 ──
    if (selected.has('constellations')) {
      await query('DELETE FROM character_constellations WHERE character_id = ?', [charId])
      for (const c of (data.constellations || [])) {
        await query(
          `INSERT INTO character_constellations (character_id, level, name_zh, description_zh, icon) VALUES (?, ?, ?, ?, ?)`,
          [charId, c.level, c.name_zh, c.description_zh, extractImageFile(c.icon)]
        )
        if (c.icon) downloadMaterialImage(c.icon).catch(() => {})
      }
    }

    // ── 相关效果（规则术语）：覆盖 ──
    if (selected.has('effects')) {
      await query('DELETE FROM character_related_effects WHERE character_id = ?', [charId])
      for (const ef of (data.related_effects || [])) {
        if (!ef.name) continue
        await query(
          'INSERT INTO character_related_effects (character_id, name, content, sort_order) VALUES (?, ?, ?, ?)',
          [charId, ef.name, ef.content || '', ef.sort_order || 0]
        )
      }
    }

    // ── 培养材料：覆盖（先清空关联，再按爬取数据重建）──
    if (selected.has('materials')) {
      await query('DELETE FROM character_ascension_materials WHERE character_id = ?', [charId])
      await query('DELETE FROM character_talent_materials WHERE character_id = ?', [charId])
      for (const m of (data.ascension_materials || [])) {
        await upsertMaterialAndLink(charId, m, 'character_ascension_materials', 'quantity')
      }
      for (const m of (data.talent_materials || [])) {
        await upsertMaterialAndLink(charId, m, 'character_talent_materials', 'quantities')
      }
    }

    // ── 角色故事：覆盖 ──
    if (selected.has('stories')) {
      await query('DELETE FROM character_stories WHERE character_id = ?', [charId])
      for (const s of (data.stories || [])) {
        if (!s.title_zh && !s.content) continue
        await query(
          `INSERT INTO character_stories (character_id, title_zh, content, sort_order) VALUES (?, ?, ?, ?)`,
          [charId, s.title_zh, s.content, s.sort_order]
        )
      }
    }

    // ── 角色语音：覆盖（只存文字）──
    // 语音页抓取失败时 data.voice_error 有值、voices 为空：这时保留库里旧语音，
    // 不能因为一次网络/WAF 失败就把已有数据清空。
    if (selected.has('voices') && !data.voice_error) {
      await query('DELETE FROM character_voices WHERE character_id = ?', [charId])
      for (const v of (data.voices || [])) {
        if (!v || !v.content) continue
        await query(
          `INSERT INTO character_voices (character_id, category, title, content, sort_order, source_url) VALUES (?, ?, ?, ?, ?, ?)`,
          [charId, v.category || '角色语音', v.title || '未命名', v.content, v.sort_order || 0, data.voice_source_url || '']
        )
      }
    }

    // ── 时装：覆盖 ──
    if (selected.has('outfits')) {
      await query('DELETE FROM character_outfits WHERE character_id = ?', [charId])
      const sortedOutfits = [...(data.outfits || [])].sort((a, b) => (b.is_default || 0) - (a.is_default || 0))
      for (const o of sortedOutfits) {
        await query(
          `INSERT INTO character_outfits (character_id, name_zh, description_zh, image, avatar_image, is_default) VALUES (?, ?, ?, ?, ?, ?)`,
          [charId, o.name_zh, o.description_zh || '', extractImageFile(o.image), extractImageFile(o.avatar_image), o.is_default || 0]
        )
        if (o.image) downloadMaterialImage(o.image).catch(() => {})
        if (o.avatar_image) downloadMaterialImage(o.avatar_image).catch(() => {})
      }
    }

    // ── 特殊料理：覆盖 ──
    if (selected.has('food') && data.special_food) {
      const sf = data.special_food
      await query(`UPDATE characters SET dish_name = ?, dish_description = ?, dish_effect = ?, dish_image = ? WHERE id = ?`,
        [sf.name_zh, sf.description_zh || '', sf.effect || '', extractImageFile(sf.image), charId])
      if (sf.image) downloadMaterialImage(sf.image).catch(() => {})
    }

    // ── 名片：覆盖 ──
    if (selected.has('namecard') && data.namecard) {
      const nc = data.namecard
      await query(`UPDATE characters SET namecard_name = ?, namecard_description = ?, namecard_art = ? WHERE id = ?`,
        [nc.name, nc.description || '', extractImageFile(nc.image), charId])
      if (nc.image) downloadMaterialImage(nc.image).catch(() => {})
    }

    // ── 图片：覆盖 ──
    if (selected.has('images') && data.images) {
      const imgUpdates = []
      const imgValues = []
      if (data.images.splash) { imgUpdates.push('splash_art = ?'); imgValues.push(extractImageFile(data.images.splash)) }
      if (data.images.card) { imgUpdates.push('card_art = ?'); imgValues.push(extractImageFile(data.images.card)) }
      if (imgUpdates.length > 0) {
        await query(`UPDATE characters SET ${imgUpdates.join(', ')} WHERE id = ?`, [...imgValues, charId])
      }
      // Download images
      if (data.images.splash) downloadMaterialImage(data.images.splash).catch(() => {})
      if (data.images.icon) downloadMaterialImage(data.images.icon).catch(() => {})
    }
  }

  // 材料 upsert + 角色关联（材料信息同样按爬取数据覆盖）
  async function upsertMaterialAndLink(charId, m, linkTable, qtyCol) {
    let matId = m.material_id
    const imgFile = m.icon ? `${m.icon}.png` : ''
    // 先按 name_zh 查找已有材料
    const byName = await query('SELECT id FROM materials WHERE name_zh = ?', [m.material_name])
    if (byName.data && byName.data.length > 0) {
      const oldId = byName.data[0].id
      // 同名材料：用爬取数据覆盖所有字段，并更新 ID 为爬取 ID
      if (oldId !== m.material_id) {
        // ID 变更需级联更新外键
        try {
          await query('PRAGMA foreign_keys = OFF')
          await query('UPDATE character_ascension_materials SET material_id = ? WHERE material_id = ?', [m.material_id, oldId])
          await query('UPDATE character_talent_materials SET material_id = ? WHERE material_id = ?', [m.material_id, oldId])
          await query('UPDATE weapon_ascension_materials SET material_id = ? WHERE material_id = ?', [m.material_id, oldId])
          await query('UPDATE food_materials SET material_id = ? WHERE material_id = ?', [m.material_id, oldId])
          await query(`UPDATE materials SET id = ?, name_en = ?, type = ?, rarity = ?, description_zh = ?, source = ?, image = ? WHERE id = ?`,
            [m.material_id, m.material_name_en || '', m.type || '', m.rarity || 1, m.description || '', m.source || '', imgFile, oldId])
          await query('PRAGMA foreign_keys = ON')
          matId = m.material_id
        } catch (e) {
          console.error('Failed to update material ID:', e)
          try { await query('PRAGMA foreign_keys = ON') } catch (_) {}
          matId = oldId
        }
      } else {
        await query(
          `UPDATE materials SET name_en = ?, type = ?, rarity = ?, description_zh = ?, source = ?, image = ? WHERE id = ?`,
          [m.material_name_en || '', m.type || '', m.rarity || 1, m.description || '', m.source || '', imgFile, matId]
        )
      }
    } else {
      // 再按 id 查找
      const existing = await query('SELECT id FROM materials WHERE id = ?', [m.material_id])
      if (existing.data && existing.data.length === 0) {
        const defaultType = linkTable === 'character_talent_materials' ? 'talent' : 'character_ascension'
        await query(
          `INSERT OR IGNORE INTO materials (id, name_zh, name_en, type, rarity, description_zh, source, image) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [m.material_id, m.material_name, m.material_name_en || '', m.type || defaultType, m.rarity || 1, m.description || '', m.source || '', imgFile]
        )
      }
    }
    // 下载图片（无论材料是否已存在）
    if (m.icon) downloadMaterialImage(m.icon).catch(() => {})
    await query(
      `INSERT OR IGNORE INTO ${linkTable} (character_id, material_id, ${qtyCol}) VALUES (?, ?, ?)`,
      [charId, matId, m.quantity]
    )
  }


  // ── 武器爬虫逻辑 ──

  // ── 食物爬虫：任务构造 / 打开面板 / 查漏补缺 ──

  function buildFoodTaskList() {
    if (isFoodDetailPage && foodDetailId) {
      return [{ id: Number(foodDetailId), name: foodName || `ID:${foodDetailId}` }]
    }
    if (selectedFoods.length > 0) {
      return selectedFoods.map(f => ({ id: f.id, name: f.name_zh }))
    }
    return []
  }

  async function openMaterialCrawler() {
    const id = materialDetailId
    if (!id) {
      alert('请先打开一个材料条目')
      return
    }
    let name = ''
    try {
      const res = await query('SELECT name_zh FROM materials WHERE id = ?', [id])
      name = (res.data && res.data[0] && res.data[0].name_zh) || ''
    } catch (_) {}
    materialCrawler.start({ id, name: name || `#${id}` }, { title: `材料爬虫 · ${name || id}`, auxSources })
  }

  function openFoodCrawler() {
    const list = buildFoodTaskList()
    if (list.length === 0) {
      alert('请先在食物列表页开启「多选模式」勾选条目，或进入某个食物详情页')
      return
    }
    foodCrawler.start(list, {
      title: isFoodDetailPage ? `食物爬虫 · ${list[0].name}` : `食物爬虫（${list.length}）`,
    })
  }

  async function openFoodLeakCheck() {
    setFoodLeakOpen(true)
    setFoodLeakLoading(true)
    setFoodLeakWarning(null)
    setFoodLeakGroups([])
    try {
      const res = await checkMissingFoods()
      if (!res || !res.success) {
        alert('获取食物列表失败：' + ((res && res.error) || '未知错误'))
        setFoodLeakOpen(false)
        return
      }
      if (res.versionFallback) {
        setFoodLeakWarning(`未能获取最新数据版本（manifest 请求失败），当前使用 ${res.version || '未知'} 数据检测，结果可能不准确`)
      }
      // 缺口口径依赖形态数/材料数，回源查询，避免用到可能过期的列表缓存；
      // 「缺料理原型」还要角色身上的 dish_name 与各道菜的配方（口径见 foodGaps.mjs）
      const [foodRes, variantRes, matRes, charRes] = await Promise.all([
        query('SELECT * FROM foods ORDER BY id'),
        query('SELECT food_id FROM food_variants'),
        query('SELECT food_id, material_id, quantity FROM food_materials'),
        query('SELECT name_zh, dish_name FROM characters'),
      ])
      const countBy = (rows) => {
        const m = new Map()
        for (const r of rows || []) {
          const id = Number(r.food_id)
          if (Number.isFinite(id)) m.set(id, (m.get(id) || 0) + 1)
        }
        return m
      }
      const vc = countBy(variantRes.data)
      const mc = countBy(matRes.data)
      const rows = (foodRes.data || []).map(f => ({
        ...f,
        variant_count: vc.get(Number(f.id)) || 0,
        material_count: mc.get(Number(f.id)) || 0,
      }))
      setFoodLeakGroups(computeFoodGaps(res, rows, {
        characters: charRes.data || [],
        materials: matRes.data || [],
      }))
    } catch (e) {
      alert('查漏失败：' + (e.message || '未知错误'))
      setFoodLeakOpen(false)
    } finally {
      setFoodLeakLoading(false)
    }
  }

  // ── 书籍爬虫：任务构造 / 打开面板 / 查漏补缺 ──

  function buildBookTaskList() {
    if (isBookDetailPage && bookDetailId) {
      return [{ id: Number(bookDetailId), name: bookName || `ID:${bookDetailId}` }]
    }
    if (selectedBooks.length > 0) {
      return selectedBooks.map(b => ({ id: b.id, name: b.name_zh }))
    }
    return []
  }

  function openBookCrawler() {
    const list = buildBookTaskList()
    if (list.length === 0) {
      alert('请先在书籍列表页开启「多选模式」勾选条目，或进入某本书的详情页')
      return
    }
    bookCrawler.start(list, {
      title: isBookDetailPage ? `书籍爬虫 · ${list[0].name}` : `书籍爬虫（${list.length}）`,
    })
  }

  async function openBookLeakCheck() {
    setBookLeakOpen(true)
    setBookLeakLoading(true)
    setBookLeakWarning(null)
    setBookLeakGroups([])
    try {
      const res = await checkMissingBooks()
      if (!res || !res.success) {
        alert('获取书籍列表失败：' + ((res && res.error) || '未知错误'))
        setBookLeakOpen(false)
        return
      }
      // 线上目录被反爬拦下时会回退到本地缓存，必须说清楚，别让"已齐全"看起来像真的
      if (res.stale) {
        setBookLeakWarning(`未能获取 bilibili wiki 的最新目录（${res.staleReason || '网络或反爬拦截'}），`
          + `正在使用本地缓存${res.cachedAt ? `（${res.cachedAt}）` : ''}比对，结果可能不是最新`)
      } else if (res.versionFallback) {
        setBookLeakWarning(`未能获取最新数据版本（manifest 请求失败），当前使用 ${res.version || '未知'} 数据检测，结果可能不准确`)
      }
      // 缺口口径依赖卷数/正文数/插图数，回源查询，避免用到可能过期的列表缓存。
      // 带 WHERE 的两条只在「有插图 / 有残留标记」时才有行，代价可以忽略；
      // 不用 SUM/CASE 聚合，是因为双库模式下聚合列不会把 user.db 新插入的行算进去。
      const [bookRes, volRes, imgRes, artifactRes] = await Promise.all([
        query('SELECT * FROM books ORDER BY id'),
        query("SELECT book_id, LENGTH(COALESCE(content, '')) AS content_len FROM book_volumes"),
        query("SELECT book_id FROM book_volumes WHERE content LIKE '%[img:%'"),
        query("SELECT book_id FROM book_volumes WHERE content LIKE '%UNIQ--%'"),
      ])
      const volumeCounts = new Map()
      const bodyCounts = new Map()
      for (const r of volRes.data || []) {
        const id = Number(r.book_id)
        if (!Number.isFinite(id)) continue
        volumeCounts.set(id, (volumeCounts.get(id) || 0) + 1)
        if (Number(r.content_len) > 0) bodyCounts.set(id, (bodyCounts.get(id) || 0) + 1)
      }
      const countBy = (rows) => {
        const m = new Map()
        for (const r of rows || []) {
          const id = Number(r.book_id)
          if (Number.isFinite(id)) m.set(id, (m.get(id) || 0) + 1)
        }
        return m
      }
      const imageVols = countBy(imgRes.data)
      const artifactVols = countBy(artifactRes.data)
      const rows = (bookRes.data || []).map(b => ({
        ...b,
        volume_count: volumeCounts.get(Number(b.id)) || 0,
        body_count: bodyCounts.get(Number(b.id)) || 0,
        image_count: imageVols.get(Number(b.id)) || 0,
        artifact_count: artifactVols.get(Number(b.id)) || 0,
      }))
      setBookLeakGroups(computeBookGaps(res, rows))
    } catch (e) {
      alert('查漏失败：' + (e.message || '未知错误'))
      setBookLeakOpen(false)
    } finally {
      setBookLeakLoading(false)
    }
  }

  function buildWeaponTaskList() {
    // 列表页的右侧详情栏也会让 isWeaponDetailPage 为 true；
    // 只要用户勾选了武器，就必须按勾选列表爬，不能被当前详情栏覆盖成单条。
    if (selectedWeapons.length > 0) {
      return selectedWeapons.map(w => ({ id: w.id, name: w.name_zh, status: 'pending', message: '' }))
    }
    if (isWeaponDetailPage && weaponName && weaponId) {
      return [{ id: weaponId, name: weaponName, status: 'pending', message: '' }]
    }
    return []
  }

  function openWeaponCrawler() {
    if (!weaponRunningRef.current) {
      setWeaponTasks(buildWeaponTaskList())
    }
    setWeaponCrawlerOpen(true)
  }

  async function saveWeaponData(weaponId, data) {
    // 字段映射规则抽在 utils/weaponCrawlSave.js（纯函数，可单测）：
    // 中文名/英文名以线上为准，但撞名、占位名、0 值都不覆盖库里的有效值。
    let takenNames = new Set()
    try {
      const existing = await query('SELECT id, name_zh FROM weapons WHERE id != ?', [weaponId])
      takenNames = new Set((existing.data || []).map(r => String(r.name_zh)))
    } catch (_) {}

    const { fields, values, skipped } = buildWeaponUpdate(data, { weaponId, takenNames })
    if (skipped.length > 0) {
      console.log(`[crawler] 武器 ${weaponId} 跳过字段: ${skipped.join('；')}`)
    }
    const effectiveId = effectiveWeaponId(data, weaponId)

    // 图片文件落盘（字段值本身由 buildWeaponUpdate 生成）
    if (data.images) {
      if (data.images.simple) { try { await downloadMaterialImage(data.images.simple) } catch (_) {} }
      if (data.images.icon) { try { await downloadMaterialImage(data.images.icon) } catch (_) {} }
    }

    if (fields.length > 0) {
      await query(`UPDATE weapons SET ${fields.join(', ')} WHERE id = ?`, [...values, weaponId])
    }

    // 突破材料
    if (data.ascension_materials && data.ascension_materials.length > 0) {
      // 清理旧 ID 和新 ID 的突破材料（防止 ID 变更后残留）
      await query('DELETE FROM weapon_ascension_materials WHERE weapon_id = ?', [weaponId])
      if (effectiveId !== weaponId) {
        await query('DELETE FROM weapon_ascension_materials WHERE weapon_id = ?', [effectiveId])
      }
      for (const m of data.ascension_materials) {
        let matId = m.material_id
        const imgFile = m.image ? `${m.image}.png` : ''
        // 先按 name_zh 查找已有材料
        const byName = await query('SELECT id FROM materials WHERE name_zh = ?', [m.material_name])
        if (byName.data && byName.data.length > 0) {
          const oldId = byName.data[0].id
          // 同名材料：用爬取数据覆盖所有字段
          if (oldId !== m.material_id) {
            // ID 变更需级联更新外键
            try {
              await query('PRAGMA foreign_keys = OFF')
              await query('UPDATE weapon_ascension_materials SET material_id = ? WHERE material_id = ?', [m.material_id, oldId])
          await query('UPDATE food_materials SET material_id = ? WHERE material_id = ?', [m.material_id, oldId])
              await query(`UPDATE materials SET id = ?, name_en = ?, type = ?, rarity = ?, description_zh = ?, source = ?, image = ? WHERE id = ?`,
                [m.material_id, m.material_name_en || '', m.material_type || '', m.rarity || 1, m.description || '', m.source || '', imgFile, oldId])
              await query('PRAGMA foreign_keys = ON')
              matId = m.material_id
            } catch (e) {
              console.error('材料 ID 更新失败:', e)
              matId = oldId
            }
          } else {
            await query(
              `UPDATE materials SET name_en = ?, type = ?, rarity = ?, description_zh = ?, source = ?, image = ? WHERE id = ?`,
              [m.material_name_en || '', m.material_type || '', m.rarity || 1, m.description || '', m.source || '', imgFile, matId]
            )
          }
        } else {
          // 按 id 查找
          const existing = await query('SELECT id FROM materials WHERE id = ?', [m.material_id])
          if (existing.data && existing.data.length === 0) {
            await query(
              `INSERT INTO materials (id, name_zh, name_en, type, rarity, description_zh, source, image) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
              [m.material_id, m.material_name, m.material_name_en || '', m.material_type || '', m.rarity || 1, m.description || '', m.source || '', imgFile]
            )
          } else {
            // 已存在但名称不匹配，补充缺失字段
            await query(
              `UPDATE materials SET name_zh = ?, name_en = ?, type = ?, rarity = ?, description_zh = ?, source = ?, image = ? WHERE id = ?`,
              [m.material_name, m.material_name_en || '', m.material_type || '', m.rarity || 1, m.description || '', m.source || '', imgFile, matId]
            )
          }
        }
        // 下载图片（无论材料是否已存在）
        if (m.image) {
          try { await downloadMaterialImage(m.image) } catch (_) {}
        }
        // Link
        await query(
          `INSERT OR IGNORE INTO weapon_ascension_materials (weapon_id, material_id, quantity) VALUES (?, ?, ?)`,
          [effectiveId, matId, m.quantity || 1]
        )
      }
    }
  }

  async function startWeaponCrawl() {
    const list = weaponTasks.length > 0 ? [...weaponTasks] : buildWeaponTaskList()
    if (list.length === 0) return
    setWeaponTasks(list.map(t => ({ ...t, status: 'pending', message: '' })))
    setWeaponRunning(true)
    weaponRunningRef.current = true
    weaponPausedRef.current = false
    setWeaponPaused(false)

    for (let i = 0; i < list.length; i++) {
      if (!weaponRunningRef.current) break
      while (weaponPausedRef.current && weaponRunningRef.current) {
        await new Promise(r => setTimeout(r, 200))
      }
      if (!weaponRunningRef.current) break

      const task = list[i]
      setWeaponCurrentTask(task)
      setWeaponTasks(prev => prev.map((t, idx) => idx === i ? { ...t, status: 'running', message: '爬取中...' } : t))

      try {
        const res = await crawlWeapon(task.name, { weaponId: task.id, fastMode: weaponFastMode, crawlMode: weaponCrawlMode, auxSources })
        if (res.success) {
          await saveWeaponData(task.id, res.data)
          setWeaponTasks(prev => prev.map((t, idx) => idx === i ? { ...t, status: 'done', message: '完成' } : t))
        } else {
          setWeaponTasks(prev => prev.map((t, idx) => idx === i ? { ...t, status: 'error', message: res.error || '失败' } : t))
        }
      } catch (e) {
        setWeaponTasks(prev => prev.map((t, idx) => idx === i ? { ...t, status: 'error', message: e.message || '异常' } : t))
      }
    }

    setWeaponRunning(false)
    weaponRunningRef.current = false
    setWeaponPaused(false)
    weaponPausedRef.current = false
    setWeaponCurrentTask(null)
    try { await cleanupScrapeWindow() } catch (_) {}
  }

  function pauseWeaponCrawl() { setWeaponPaused(true); weaponPausedRef.current = true }
  function resumeWeaponCrawl() { setWeaponPaused(false); weaponPausedRef.current = false }
  function stopWeaponCrawl() {
    setWeaponRunning(false)
    weaponRunningRef.current = false
    setWeaponPaused(false)
    weaponPausedRef.current = false
    setWeaponCurrentTask(null)
  }

  async function clearWeaponData() {
    const targets = selectedWeapons.length > 0
      ? selectedWeapons
      : (isWeaponDetailPage && weaponId ? [{ id: weaponId, name: weaponName }] : [])
    if (targets.length === 0) return
    if (!window.confirm(`确定清除 ${targets.length} 个武器的天赋/命座/材料/故事/衣装数据？\n（基础信息和属性将保留）`)) return
    for (const w of targets) {
      await query('DELETE FROM weapon_ascension_materials WHERE weapon_id = ?', [w.id])
    }
    alert('已清除')
  }

  // ── 圣遗物爬虫逻辑 ──

  function buildArtifactTaskList() {
    // 同武器：列表页右侧详情栏也会让 isArtifactDetailPage 为 true，
    // 勾选多个圣遗物时应优先按勾选列表爬。
    if (selectedArtifacts.length > 0) {
      return selectedArtifacts.map(a => ({ id: a.id, name: a.name_zh, status: 'pending', message: '' }))
    }
    if (isArtifactDetailPage && artifactName && artifactId) {
      return [{ id: artifactId, name: artifactName, status: 'pending', message: '' }]
    }
    return []
  }

  function openArtifactCrawler() {
    if (!artifactRunningRef.current) {
      setArtifactTasks(buildArtifactTaskList())
    }
    setArtifactCrawlerOpen(true)
  }

  async function saveArtifactData(artifactId, data) {
    // 1. 先按 name_zh 查找（处理同名不同 ID 的情况）
    const byName = await query('SELECT id FROM artifacts WHERE name_zh = ?', [data.name_zh])
    const nameExists = byName.data && byName.data.length > 0
    // 2. 再按 id 查找
    const byId = await query('SELECT id FROM artifacts WHERE id = ?', [data.id])
    const idExists = byId.data && byId.data.length > 0

    // 确定最终使用的 ID：同名优先，其次同 ID
    let targetId = data.id
    if (nameExists) {
      targetId = byName.data[0].id
    } else if (idExists) {
      targetId = data.id
    }

    const exists = nameExists || idExists

    // 0. 先下载部件图标，再用**实际落盘的文件名**写库。
    // 扩展名由主进程按内容嗅探（nanoka 素材是 webp），写死 `.webp` 一旦嗅探结果不同就对不上盘。
    const imgKeys = ['flower_image', 'plume_image', 'sands_image', 'goblet_image', 'circlet_image']
    const prevFlowerImage = data.flower_image
    let failedIcons = 0
    await Promise.all(imgKeys.map(async (key) => {
      const imgFile = data[key]
      if (!imgFile) return
      const iconName = String(imgFile).replace(/\.[a-z0-9]+$/i, '')
      if (!iconName) return
      try {
        const dl = await downloadMaterialImage(iconName)
        if (dl && dl.success && dl.filename) data[key] = dl.filename
        else failedIcons++
      } catch (_) {
        failedIcons++
      }
    }))
    // 套装图沿用生之花（保持原来的回退关系；文件名可能刚从 .webp 变成真实扩展名）
    if (prevFlowerImage && data.flower_image && (!data.image || data.image === prevFlowerImage)) {
      data.image = data.flower_image
    }

    // Build field updates
    const fields = []
    const values = []
    const textFields = [
      'name_zh', 'name_en', 'max_rarity',
      'two_piece_bonus', 'four_piece_bonus',
      'flower_name_zh', 'plume_name_zh', 'sands_name_zh', 'goblet_name_zh', 'circlet_name_zh',
      'flower_description_zh', 'plume_description_zh', 'sands_description_zh', 'goblet_description_zh', 'circlet_description_zh',
      'flower_story_zh', 'plume_story_zh', 'sands_story_zh', 'goblet_story_zh', 'circlet_story_zh',
      'image', 'flower_image', 'plume_image', 'sands_image', 'goblet_image', 'circlet_image',
    ]
    for (const f of textFields) {
      if (data[f] !== undefined && data[f] !== null) {
        fields.push(`${f} = ?`); values.push(data[f])
      }
    }

    if (exists) {
      if (fields.length > 0) {
        await query(`UPDATE artifacts SET ${fields.join(', ')} WHERE id = ?`, [...values, targetId])
      }
    } else {
      await query(
        `INSERT INTO artifacts (id, name_zh, name_en, max_rarity, two_piece_bonus, four_piece_bonus, flower_name_zh, plume_name_zh, sands_name_zh, goblet_name_zh, circlet_name_zh, flower_description_zh, plume_description_zh, sands_description_zh, goblet_description_zh, circlet_description_zh, flower_story_zh, plume_story_zh, sands_story_zh, goblet_story_zh, circlet_story_zh, image, flower_image, plume_image, sands_image, goblet_image, circlet_image) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [data.id, data.name_zh, data.name_en || '', data.max_rarity, data.two_piece_bonus || '', data.four_piece_bonus || '',
          data.flower_name_zh || '', data.plume_name_zh || '', data.sands_name_zh || '', data.goblet_name_zh || '', data.circlet_name_zh || '',
          data.flower_description_zh || '', data.plume_description_zh || '', data.sands_description_zh || '', data.goblet_description_zh || '', data.circlet_description_zh || '',
          data.flower_story_zh || '', data.plume_story_zh || '', data.sands_story_zh || '', data.goblet_story_zh || '', data.circlet_story_zh || '',
          data.image || data.flower_image || '', data.flower_image || '', data.plume_image || '', data.sands_image || '', data.goblet_image || '', data.circlet_image || '']
      )
    }

    return { failedIcons }
  }

  async function startArtifactCrawl() {
    const list = artifactTasks.length > 0 ? [...artifactTasks] : buildArtifactTaskList()
    if (list.length === 0) return
    setArtifactTasks(list.map(t => ({ ...t, status: 'pending', message: '' })))
    setArtifactRunning(true)
    artifactRunningRef.current = true
    artifactPausedRef.current = false
    setArtifactPaused(false)

    for (let i = 0; i < list.length; i++) {
      if (!artifactRunningRef.current) break
      while (artifactPausedRef.current && artifactRunningRef.current) {
        await new Promise(r => setTimeout(r, 200))
      }
      if (!artifactRunningRef.current) break

      const task = list[i]
      setArtifactCurrentTask(task)
      setArtifactTasks(prev => prev.map((t, idx) => idx === i ? { ...t, status: 'running', message: '爬取中...' } : t))

      try {
        const res = await crawlArtifact(task.name, { artifactId: task.id, fastMode: artifactFastMode, crawlMode: artifactCrawlMode, auxSources })
        if (res.success && res.data) {
          // Update task name from crawled data
          if (res.data.name_zh) {
            setArtifactTasks(prev => prev.map((t, idx) => idx === i ? { ...t, name: res.data.name_zh } : t))
          }
          const { failedIcons } = await saveArtifactData(task.id, res.data)
          setArtifactTasks(prev => prev.map((t, idx) => idx === i
            ? { ...t, status: 'done', message: failedIcons ? `完成（${failedIcons} 张图标下载失败）` : '完成' }
            : t))
        } else {
          setArtifactTasks(prev => prev.map((t, idx) => idx === i ? { ...t, status: 'error', message: res.error || '失败' } : t))
        }
      } catch (e) {
        setArtifactTasks(prev => prev.map((t, idx) => idx === i ? { ...t, status: 'error', message: e.message || '异常' } : t))
      }
    }

    setArtifactRunning(false)
    artifactRunningRef.current = false
    setArtifactPaused(false)
    artifactPausedRef.current = false
    setArtifactCurrentTask(null)
    try { await cleanupScrapeWindow() } catch (_) {}
  }

  function pauseArtifactCrawl() { setArtifactPaused(true); artifactPausedRef.current = true }
  function resumeArtifactCrawl() { setArtifactPaused(false); artifactPausedRef.current = false }
  function stopArtifactCrawl() {
    setArtifactRunning(false)
    artifactRunningRef.current = false
    setArtifactPaused(false)
    artifactPausedRef.current = false
    setArtifactCurrentTask(null)
  }

  async function clearArtifactData() {
    const targets = selectedArtifacts.length > 0
      ? selectedArtifacts
      : (isArtifactDetailPage && artifactId ? [{ id: artifactId, name: artifactName }] : [])
    if (targets.length === 0) return
    if (!window.confirm(`确定清除 ${targets.length} 个圣遗物的套装效果/部件/故事数据？\n（名称和ID将保留）`)) return
    for (const a of targets) {
      await query(`UPDATE artifacts SET 
        two_piece_bonus = NULL, four_piece_bonus = NULL,
        flower_name_zh = NULL, plume_name_zh = NULL, sands_name_zh = NULL, goblet_name_zh = NULL, circlet_name_zh = NULL,
        flower_description_zh = NULL, plume_description_zh = NULL, sands_description_zh = NULL, goblet_description_zh = NULL, circlet_description_zh = NULL,
        flower_story_zh = NULL, plume_story_zh = NULL, sands_story_zh = NULL, goblet_story_zh = NULL, circlet_story_zh = NULL,
        image = NULL, flower_image = NULL, plume_image = NULL, sands_image = NULL, goblet_image = NULL, circlet_image = NULL
        WHERE id = ?`, [a.id])
    }
    alert('已清除')
  }

  // ── 圣遗物查漏模式 ──
  async function startArtifactLeakCheckCrawl() {
    try {
      const res = await checkMissingArtifacts()
      if (!res.success) { alert('获取圣遗物列表失败: ' + (res.error || '未知错误')); return }
      const onlineIds = res.ids || []

      const dbRes = await query('SELECT id, name_zh FROM artifacts ORDER BY id')
      const dbIds = new Set((dbRes.data || []).map(a => a.id))

      const missing = onlineIds.filter(id => !dbIds.has(id))

      if (missing.length === 0) {
        alert('数据库中的圣遗物已齐全！')
        return
      }

      const artifactNames = res.names || {}

      if (!window.confirm(`发现 ${missing.length} 个缺失圣遗物，是否开始爬取？`)) return

      const tasks = missing.map(id => ({
        id,
        name: (artifactNames[id] && artifactNames[id].zh) || `ID:${id}`,
        status: 'pending',
        message: ''
      }))
      setArtifactTasks(tasks)

      setArtifactRunning(true)
      artifactRunningRef.current = true
      artifactPausedRef.current = false
      setArtifactPaused(false)

      for (let i = 0; i < tasks.length; i++) {
        if (!artifactRunningRef.current) break
        while (artifactPausedRef.current && artifactRunningRef.current) {
          await new Promise(r => setTimeout(r, 200))
        }
        if (!artifactRunningRef.current) break

        const task = tasks[i]
        setArtifactCurrentTask(task)
        setArtifactTasks(prev => prev.map((t, idx) => idx === i ? { ...t, status: 'running', message: '爬取中...' } : t))

        try {
          const res = await crawlArtifact(task.name, { artifactId: task.id, fastMode: artifactFastMode, crawlMode: 'full', auxSources })
          if (res.success && res.data) {
            const crawledName = res.data.name_zh || `圣遗物${task.id}`
            setArtifactTasks(prev => prev.map((t, idx) => idx === i ? { ...t, name: crawledName } : t))
            const { failedIcons } = await saveArtifactData(task.id, res.data)
            setArtifactTasks(prev => prev.map((t, idx) => idx === i
              ? { ...t, status: 'done', message: failedIcons ? `完成（${failedIcons} 张图标下载失败）` : '完成' }
              : t))
          } else {
            setArtifactTasks(prev => prev.map((t, idx) => idx === i ? { ...t, status: 'error', message: res.error || '失败' } : t))
          }
        } catch (e) {
          setArtifactTasks(prev => prev.map((t, idx) => idx === i ? { ...t, status: 'error', message: e.message || '异常' } : t))
        }
      }

      setArtifactRunning(false)
      artifactRunningRef.current = false
      setArtifactPaused(false)
      artifactPausedRef.current = false
      setArtifactCurrentTask(null)
      try { await cleanupScrapeWindow() } catch (_) {}
    } catch (e) {
      alert('查漏失败: ' + (e.message || '未知错误'))
      setArtifactRunning(false)
      artifactRunningRef.current = false
    }
  }

  // ── 角色查漏：比对 nanoka 全量角色目录，列出本地未收录的角色 ──
  async function openCharacterLeakCheck() {
    if (runningRef.current) return
    setCharLeakCheckLoading(true)
    setCharLeakCheckItems([])
    setCharLeakCheckWarning(null)
    setCharLeakCheckOpen(true)
    try {
      const res = await checkMissingCharacters()
      if (!res.success) {
        alert('获取角色列表失败: ' + (res.error || '未知错误'))
        setCharLeakCheckOpen(false)
        return
      }
      if (res.versionFallback) {
        setCharLeakCheckWarning(`未能获取最新数据版本（manifest 请求失败），当前使用 ${res.version || '未知'} 数据检测，结果可能不准确`)
      }
      const onlineIds = res.ids || []
      const dbRes = await query('SELECT id FROM characters')
      const dbIds = new Set((dbRes.data || []).map(c => c.id))
      const missing = onlineIds.filter(id => !dbIds.has(id))

      if (missing.length === 0) {
        alert('数据库中的角色已齐全！')
        setCharLeakCheckOpen(false)
        return
      }

      const names = res.names || {}
      setCharLeakCheckItems(missing.map(id => ({
        id,
        name: (names[id] && names[id].zh) || `ID:${id}`,
        nameEn: (names[id] && names[id].en) || '',
      })))
    } catch (e) {
      alert('查漏失败: ' + (e.message || '未知错误'))
      setCharLeakCheckOpen(false)
    } finally {
      setCharLeakCheckLoading(false)
    }
  }

  // ── 角色查漏：按勾选的新角色建立任务并复用批量爬取 ──
  async function startCharacterLeakCrawl(selectedIds) {
    setCharLeakCheckOpen(false)
    const list = selectedIds.map(id => {
      const item = charLeakCheckItems.find(x => x.id === id)
      return {
        id,
        name: (item && item.name) || `ID:${id}`,
        status: 'pending',
        message: '',
      }
    })
    if (list.length === 0) return
    setCrawlerOpen(true)
    await runCharacterCrawl(list)
  }

  // ── 查漏模式：检测数据库中缺少的武器，弹出选择框供用户勾选 ──
  async function openWeaponLeakCheck() {
    if (weaponRunningRef.current) return
    setLeakCheckLoading(true)
    setLeakCheckItems([])
    setLeakCheckWarning(null)
    setLeakCheckOpen(true)
    try {
      // 1. 获取线上全部武器ID
      const res = await checkMissingWeapons()
      if (!res.success) { alert('获取武器列表失败: ' + (res.error || '未知错误')); setLeakCheckOpen(false); return }
      // 版本获取失败时提示（防止旧版数据导致查漏误判）
      if (res.versionFallback) {
        setLeakCheckWarning(`未能获取最新数据版本（manifest 请求失败），当前使用 ${res.version || '7.0'} 数据检测，结果可能不准确`)
      }
      const onlineIds = res.ids || []

      // 2. 获取数据库中已有的武器ID
      const dbRes = await query('SELECT id, name_zh FROM weapons ORDER BY id')
      const dbIds = new Set((dbRes.data || []).map(w => w.id))

      // 3. 找出缺少的武器（线上有但数据库没有）
      const missing = onlineIds.filter(id => !dbIds.has(id))

      if (missing.length === 0) {
        alert('数据库中的武器已齐全！')
        setLeakCheckOpen(false)
        return
      }

      // 4. 构建武器名称映射（从 checkMissingWeapons 返回的 names）
      const weaponNames = res.names || {};

      // 5. 展示缺失列表（名称 + ID），等待用户勾选
      setLeakCheckItems(missing.map(id => ({
        id,
        name: (weaponNames[id] && weaponNames[id].zh) || `ID:${id}`,
        nameEn: (weaponNames[id] && weaponNames[id].en) || ''
      })))
    } catch (e) {
      alert('查漏失败: ' + (e.message || '未知错误'))
      setLeakCheckOpen(false)
    } finally {
      setLeakCheckLoading(false)
    }
  }

  // ── 查漏模式：按用户勾选的武器爬取 ──
  async function startWeaponLeakCrawl(selectedIds) {
    setLeakCheckOpen(false)

    // 1. 创建任务列表（使用真实武器名称）
    const tasks = selectedIds.map(id => {
      const item = leakCheckItems.find(x => x.id === id)
      return {
        id,
        name: (item && item.name) || `ID:${id}`,
        status: 'pending',
        message: ''
      }
    })
    setWeaponTasks(tasks)

    // 2. 开始爬取
    setWeaponRunning(true)
    weaponRunningRef.current = true
    weaponPausedRef.current = false
    setWeaponPaused(false)

    for (let i = 0; i < tasks.length; i++) {
      if (!weaponRunningRef.current) break
      while (weaponPausedRef.current && weaponRunningRef.current) {
        await new Promise(r => setTimeout(r, 200))
      }
      if (!weaponRunningRef.current) break

      const task = tasks[i]
      setWeaponCurrentTask(task)
      setWeaponTasks(prev => prev.map((t, idx) => idx === i ? { ...t, status: 'running', message: '爬取中...' } : t))

      try {
        // 先爬取获取名称
        const res = await crawlWeapon(task.name, { weaponId: task.id, fastMode: weaponFastMode, crawlMode: 'full', auxSources })
        if (res.success && res.data) {
          // 更新任务名称
          const crawledName = res.data.name_zh || `武器${task.id}`
          setWeaponTasks(prev => prev.map((t, idx) => idx === i ? { ...t, name: crawledName } : t))

          // 使用 nanoka.cc 返回的正确 ID
          const correctId = res.data.id || task.id;

          // 插入新武器记录
          // name_zh 是 UNIQUE：线上同名多形态（武器幻化等）会让 INSERT 直接失败，
          // 撞名时补一个 ID 后缀区分
          let insertName = res.data.name_zh || `武器${correctId}`
          try {
            const nameDup = await query('SELECT id FROM weapons WHERE name_zh = ?', [insertName])
            if (nameDup.data && nameDup.data.length > 0) insertName = `${insertName}（${correctId}）`
          } catch (_) {}
          await query(
            `INSERT INTO weapons (id, name_zh, name_en, rarity, weapon_type_id, base_atk, max_base_atk, secondary_stat, secondary_stat_value, max_secondary_stat_value, passive_name_zh, passive_description_zh, story_zh, description_zh, image, simple_art) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [correctId, insertName, res.data.name_en || '', res.data.rarity || 4, res.data.weapon_type || 0, res.data.base_atk || 0, res.data.max_base_atk || 0, res.data.secondary_stat || '', res.data.secondary_stat_value || 0, res.data.max_secondary_stat_value || 0, res.data.passive_name_zh || '', res.data.passive_description_zh || '', res.data.story_zh || '', res.data.description_zh || '', res.data.images?.simple ? `${res.data.images.simple}.webp` : '', res.data.images?.icon ? `${res.data.images.icon}.webp` : '']
          )

          // 突破材料
          if (res.data.ascension_materials && res.data.ascension_materials.length > 0) {
            for (const m of res.data.ascension_materials) {
              let matId = m.material_id
              const imgFile = m.image ? `${m.image}.png` : ''
              // 先按 name_zh 查找
              const byName = await query('SELECT id FROM materials WHERE name_zh = ?', [m.material_name])
              if (byName.data && byName.data.length > 0) {
                const oldId = byName.data[0].id
                if (oldId !== m.material_id) {
                  try {
                    await query('PRAGMA foreign_keys = OFF')
                    await query('UPDATE weapon_ascension_materials SET material_id = ? WHERE material_id = ?', [m.material_id, oldId])
          await query('UPDATE food_materials SET material_id = ? WHERE material_id = ?', [m.material_id, oldId])
                    await query(`UPDATE materials SET id = ?, name_en = ?, type = ?, rarity = ?, description_zh = ?, source = ?, image = ? WHERE id = ?`,
                      [m.material_id, m.material_name_en || '', m.material_type || '', m.rarity || 1, m.description || '', m.source || '', imgFile, oldId])
                    await query('PRAGMA foreign_keys = ON')
                    matId = m.material_id
                  } catch (e) { matId = oldId }
                } else {
                  await query(`UPDATE materials SET name_en = ?, type = ?, rarity = ?, description_zh = ?, source = ?, image = ? WHERE id = ?`,
                    [m.material_name_en || '', m.material_type || '', m.rarity || 1, m.description || '', m.source || '', imgFile, matId])
                }
              } else {
                const existing = await query('SELECT id FROM materials WHERE id = ?', [m.material_id])
                if (existing.data && existing.data.length === 0) {
                  await query(`INSERT INTO materials (id, name_zh, name_en, type, rarity, description_zh, source, image) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                    [m.material_id, m.material_name, m.material_name_en || '', m.material_type || '', m.rarity || 1, m.description || '', m.source || '', imgFile])
                } else {
                  await query(`UPDATE materials SET name_zh = ?, name_en = ?, type = ?, rarity = ?, description_zh = ?, source = ?, image = ? WHERE id = ?`,
                    [m.material_name, m.material_name_en || '', m.material_type || '', m.rarity || 1, m.description || '', m.source || '', imgFile, matId])
                }
              }
              if (m.image) {
                try { await downloadMaterialImage(m.image) } catch (_) {}
              }
              await query('INSERT OR IGNORE INTO weapon_ascension_materials (weapon_id, material_id, quantity) VALUES (?, ?, ?)',
                [correctId, matId, m.quantity || 1])
            }
          }

          // 下载图片
          if (res.data.images?.icon) {
            try { await downloadMaterialImage(res.data.images.icon) } catch (_) {}
          }

          setWeaponTasks(prev => prev.map((t, idx) => idx === i ? { ...t, status: 'done', message: '完成' } : t))
        } else {
          setWeaponTasks(prev => prev.map((t, idx) => idx === i ? { ...t, status: 'error', message: res.error || '失败' } : t))
        }
      } catch (e) {
        setWeaponTasks(prev => prev.map((t, idx) => idx === i ? { ...t, status: 'error', message: e.message || '异常' } : t))
      }
    }

    setWeaponRunning(false)
    weaponRunningRef.current = false
    setWeaponPaused(false)
    weaponPausedRef.current = false
    setWeaponCurrentTask(null)
    try { await cleanupScrapeWindow() } catch (_) {}
  }

  // ── 祈愿爬虫逻辑 ──
  async function startWishCrawl() {
    if (wishRunningRef.current) return
    setWishRunning(true)
    wishRunningRef.current = true
    wishPausedRef.current = false
    setWishPaused(false)
    setWishCrawlerOpen(true)

    setWishTasks([{ name: '往期祈愿', status: 'running', message: '正在抓取 wiki 页面...' }])
    setWishCurrentTask({ name: '往期祈愿' })

    try {
      // 1. 调用主进程爬取 wiki 页面
      const res = await crawlWishes()
      if (!res.success) {
        setWishTasks([{ name: '往期祈愿', status: 'error', message: res.error || '抓取失败' }])
        setWishRunning(false)
        wishRunningRef.current = false
        setWishCurrentTask(null)
        return
      }

      const allWishes = res.data || []
      setWishTasks([{ name: '往期祈愿', status: 'running', message: `解析到 ${allWishes.length} 条祈愿，正在匹配ID...` }])

      // 2. 加载角色和武器映射（name_zh → id）
      const [charRes, wepRes, existingWishesRes] = await Promise.all([
        query('SELECT id, name_zh FROM characters'),
        query('SELECT id, name_zh FROM weapons'),
        query('SELECT version, phase, banner_type FROM wishes'),
      ])
      const charNameMap = {}
      for (const c of (charRes.data || [])) charNameMap[c.name_zh] = c.id
      const wepNameMap = {}
      for (const w of (wepRes.data || [])) wepNameMap[w.name_zh] = w.id
      const existingSet = new Set((existingWishesRes.data || []).map(w => `${w.version}|${w.phase}|${w.banner_type}`))

      // 3. 处理日期：解决"版本更新后"
      // 按时间排序所有已有的祈愿，用于推算
      const allSorted = [...allWishes].sort((a, b) => {
        if (a.version !== b.version) return a.version.localeCompare(b.version, undefined, { numeric: true })
        return a.phase - b.phase
      })

      // 为每个"版本更新后"的 start_date 填充上一期的 end_date
      let prevEndDate = null
      for (const w of allSorted) {
        if (w.start_date && w.start_date.startsWith('__VERSION_UPDATE__')) {
          if (prevEndDate) {
            w.start_date = prevEndDate
          } else {
            w.start_date = ''
          }
        }
        if (w.end_date) {
          prevEndDate = w.end_date
        }
      }

      // 4. 匹配角色/武器名称到 ID，并插入数据库
      let insertedCount = 0
      let skippedCount = 0
      let imageDownloadCount = 0
      const taskList = []
      // 追踪当前批次中已插入的 wish ID（用于合并同一 phase 的双角色池）
      const batchWishMap = {} // key → { wishId, bannerCount }

      for (const wish of allWishes) {
        // 匹配 5星名称
        const fiveStarItems = []
        for (const item of wish.five_star) {
          let itemId = null
          if (wish.banner_type === 'character-event') {
            itemId = charNameMap[item.name]
          } else {
            itemId = wepNameMap[item.name]
          }
          if (itemId) {
            fiveStarItems.push({ type: wish.banner_type === 'character-event' ? 'character' : 'weapon', id: itemId, rarity: 5, name: item.name })
          }
        }

        // 匹配 4星名称
        const fourStarItems = []
        for (const item of wish.four_star) {
          let itemId = null
          if (wish.banner_type === 'character-event') {
            itemId = charNameMap[item.name]
          } else {
            itemId = wepNameMap[item.name]
          }
          if (itemId) {
            fourStarItems.push({ type: wish.banner_type === 'character-event' ? 'character' : 'weapon', id: itemId, rarity: 4, name: item.name })
          }
        }

        if (fiveStarItems.length === 0) {
          taskList.push({ name: `${wish.version}.${wish.phase} ${wish.banner_type}`, status: 'error', message: `无法匹配5星: ${wish.five_star.map(i => i.name).join(', ')}` })
          continue
        }

        const key = `${wish.version}|${wish.phase}|${wish.banner_type}`

        // 检查是否已经在当前批次中创建了 wish（双角色池合并）
        let wishId
        if (batchWishMap[key]) {
          wishId = batchWishMap[key].wishId
        } else if (existingSet.has(key)) {
          // 数据库中已存在，跳过
          skippedCount++
          continue
        } else {
          // 新建 wish
          const startDate = wish.start_date && !wish.start_date.startsWith('__') ? wish.start_date : (wish.start_date || '')
          const endDate = wish.end_date || ''
          await query(
            'INSERT INTO wishes (version, phase, banner_type, name_zh, start_date, end_date) VALUES (?, ?, ?, ?, ?, ?)',
            [wish.version, wish.phase, wish.banner_type, wish.name_zh || null, startDate || null, endDate || null]
          )
          const idRes = await query('SELECT MAX(id) as id FROM wishes')
          wishId = idRes.data?.[0]?.id
          if (!wishId) continue
          batchWishMap[key] = { wishId, bannerCount: 0 }
        }

        const currentBannerCount = batchWishMap[key].bannerCount

        // 插入 banners
        if (wish.banner_type === 'character-event') {
          const charFiveStars = fiveStarItems.filter(i => i.type === 'character')
          for (let bi = 0; bi < charFiveStars.length; bi++) {
            const char = charFiveStars[bi]
            const bannerName = char.name || ''
            const sortOrder = currentBannerCount + bi
            const imgArr = wish.banner_images && wish.banner_images.length > bi
              ? [wish.banner_images[bi].filename] : []
            await query(
              'INSERT INTO wish_banners (wish_id, name_zh, banner_image, sort_order) VALUES (?, ?, ?, ?)',
              [wishId, bannerName, imgArr.length > 0 ? JSON.stringify(imgArr) : null, sortOrder]
            )
            const bIdRes = await query('SELECT MAX(id) as id FROM wish_banners WHERE wish_id = ?', [wishId])
            const bannerId = bIdRes.data?.[0]?.id

            // 插入对应的 5星角色
            await query(
              'INSERT INTO wish_banner_items (banner_id, item_type, item_id, rarity, sort_order) VALUES (?, ?, ?, ?, ?)',
              [bannerId, 'character', char.id, 5, 0]
            )
            // 插入 4星角色（所有 banner 共享）
            for (let ii = 0; ii < fourStarItems.length; ii++) {
              const item = fourStarItems[ii]
              if (item.type === 'character') {
                await query(
                  'INSERT INTO wish_banner_items (banner_id, item_type, item_id, rarity, sort_order) VALUES (?, ?, ?, ?, ?)',
                  [bannerId, 'character', item.id, 4, ii + 1]
                )
              }
            }
          }
          batchWishMap[key].bannerCount += charFiveStars.length
        } else {
          // 武器祈愿：一个 banner
          const bannerName = '神铸赋形'
          const imgArr = wish.banner_images && wish.banner_images.length > 0
            ? [wish.banner_images[0].filename] : []
          await query(
            'INSERT INTO wish_banners (wish_id, name_zh, banner_image, sort_order) VALUES (?, ?, ?, ?)',
            [wishId, bannerName, imgArr.length > 0 ? JSON.stringify(imgArr) : null, currentBannerCount]
          )
          const bIdRes = await query('SELECT MAX(id) as id FROM wish_banners WHERE wish_id = ?', [wishId])
          const bannerId = bIdRes.data?.[0]?.id

          for (let ii = 0; ii < fiveStarItems.length; ii++) {
            const item = fiveStarItems[ii]
            await query(
              'INSERT INTO wish_banner_items (banner_id, item_type, item_id, rarity, sort_order) VALUES (?, ?, ?, ?, ?)',
              [bannerId, 'weapon', item.id, 5, ii]
            )
          }
          for (let ii = 0; ii < fourStarItems.length; ii++) {
            const item = fourStarItems[ii]
            await query(
              'INSERT INTO wish_banner_items (banner_id, item_type, item_id, rarity, sort_order) VALUES (?, ?, ?, ?, ?)',
              [bannerId, 'weapon', item.id, 4, fiveStarItems.length + ii]
            )
          }
          batchWishMap[key].bannerCount += 1
        }

        // 下载 banner 图片
        if (wish.banner_images) {
          for (const img of wish.banner_images) {
            try {
              await downloadBannerImage(img.url, img.filename)
              imageDownloadCount++
            } catch (_) {}
          }
        }

        insertedCount++
        taskList.push({ name: `${wish.version}.${wish.phase} ${wish.banner_type === 'character-event' ? '角色' : '武器'}`, status: 'done', message: `${fiveStarItems.map(i => i.name).join(', ')}` })
      }

      setWishTasks([
        { name: '往期祈愿', status: 'done', message: `完成！新增 ${insertedCount} 条，跳过 ${skippedCount} 条，下载图片 ${imageDownloadCount} 张` },
        ...taskList.filter(t => t.status === 'error'),
      ])
    } catch (e) {
      console.error('[startWishCrawl] error:', e)
      setWishTasks(prev => prev.map(t => t.status === 'running' ? { ...t, status: 'error', message: e.message } : t))
    } finally {
      setWishRunning(false)
      wishRunningRef.current = false
      setWishCurrentTask(null)
    }
  }

  function pauseWishCrawl() { setWishPaused(true); wishPausedRef.current = true }
  function resumeWishCrawl() { setWishPaused(false); wishPausedRef.current = false }
  function stopWishCrawl() { wishRunningRef.current = false; setWishRunning(false); setWishPaused(false); wishPausedRef.current = false; setWishCurrentTask(null) }

  // ── 修复模式：仅下载缺失的卡池图片 ──
  async function startWishFixCrawl() {
    if (wishRunningRef.current) return
    setWishRunning(true)
    wishRunningRef.current = true
    setWishCrawlerOpen(true)
    
    try {
      setWishTasks([{ name: '图片修复', status: 'running', message: '正在查询缺失图片的祈愿...' }])
      
      // 1. 查询数据库中哪些 wish_banners 没有图片
      const dbWishes = await query('SELECT id, version, phase, banner_type FROM wishes')
      const dbBanners = await query('SELECT id, wish_id, banner_image FROM wish_banners')
      const dbBannerItems = await query('SELECT banner_id FROM wish_banner_items')
      
      // 找到有内容的 banner（在 wish_banner_items 中有记录）但缺少图片的
      const bannersWithItems = new Set(dbBannerItems.data?.map(i => i.banner_id) || [])
      const missingBanners = (dbBanners.data || []).filter(b => 
        bannersWithItems.has(b.id) && (!b.banner_image || b.banner_image === 'null' || b.banner_image === '[]')
      )
      
      if (missingBanners.length === 0) {
        setWishTasks([{ name: '图片修复', status: 'done', message: '所有卡池已有图片，无需修复' }])
        setWishRunning(false)
        wishRunningRef.current = false
        return
      }
      
      setWishTasks([{ name: '图片修复', status: 'running', message: `发现 ${missingBanners.length} 个卡池缺图，正在获取...` }])
      
      // 2. 收集需要的期数（从 wishes 中推断）
      // 按 version+phase+banner_type 分组，同一组内的 banner 按顺序编号
      const groupMap = {}
      for (const w of (dbWishes.data || [])) {
        const k = `${w.version}|${w.phase}|${w.banner_type}`
        if (!groupMap[k]) groupMap[k] = []
        groupMap[k].push(w)
      }
      
      // 为每个缺失图片的 banner 构造 File 名
      const neededPeriods = []
      for (const banner of missingBanners) {
        const wish = (dbWishes.data || []).find(w => w.id === banner.wish_id)
        if (!wish) continue
        const k = `${wish.version}|${wish.phase}|${wish.banner_type}`
        const group = groupMap[k] || []
        const seq = group.findIndex(w => w.id === wish.id) + 1
        const isW = wish.banner_type === 'weapon-event'
        const sortBanners = (dbBanners.data || []).filter(b => b.wish_id === wish.id).sort((a, b) => a.id - b.id)
        const bannerSeq = sortBanners.findIndex(b => b.id === banner.id) + 1
        const periodFile = isW 
          ? `祈愿{期数}期武器.png`
          : `祈愿{期数}期.png`
        // 需要实际期数，从 wish 的 version+phase 反推？不，期数在模板中。改用 API 搜索
        neededPeriods.push({ bannerId: banner.id, wish })
      }
      
      // 实际上需要期数。改策略：重爬一次获取所有图片，只为缺图的 banner 下载
      setWishTasks([{ name: '图片修复', status: 'running', message: '正在从 wiki 获取图片列表...' }])
      
      // 用完整爬虫获取数据，然后只取图片
      const res = await crawlWishes()
      if (!res.success) {
        setWishTasks([{ name: '图片修复', status: 'error', message: res.error || '获取失败' }])
        setWishRunning(false)
        wishRunningRef.current = false
        return
      }
      
      const allWishes = res.data || []
      let fixed = 0
      
      // 为每个有图片的 wish，检查数据库对应项是否需要更新
      for (const wish of allWishes) {
        if (!wish.banner_images || wish.banner_images.length === 0) continue
        const key = `${wish.version}|${wish.phase}|${wish.banner_type}`
        const dbGroup = (dbWishes.data || []).filter(w => {
          return `${w.version}|${w.phase}|${w.banner_type}` === key
        })
        if (dbGroup.length === 0) continue
        
        // 匹配角色 banner（按顺序）
        if (wish.banner_type === 'character-event') {
          for (let bi = 0; bi < Math.min(wish.banner_images.length, dbGroup.length); bi++) {
            const dbWish = dbGroup[bi]
            const dbBannersForWish = (dbBanners.data || []).filter(b => b.wish_id === dbWish.id).sort((a, b) => a.id - b.id)
            for (let bj = 0; bj < dbBannersForWish.length; bj++) {
              const dbBanner = dbBannersForWish[bj]
              if (!dbBanner.banner_image || dbBanner.banner_image === 'null' || dbBanner.banner_image === '[]') {
                const imgIdx = Math.min(bi, wish.banner_images.length - 1)
                const img = wish.banner_images[imgIdx]
                if (img) {
                  try { await downloadBannerImage(img.url, img.filename) } catch (_) {}
                  await query('UPDATE wish_banners SET banner_image = ? WHERE id = ?', [JSON.stringify([img.filename]), dbBanner.id])
                  fixed++
                }
              }
            }
          }
        }
        
        // 武器 banner
        if (wish.banner_type === 'weapon-event' && dbGroup.length > 0) {
          const dbWish = dbGroup[0]
          const dbBannersForWish = (dbBanners.data || []).filter(b => b.wish_id === dbWish.id).sort((a, b) => a.id - b.id)
          for (const dbBanner of dbBannersForWish) {
            if (!dbBanner.banner_image || dbBanner.banner_image === 'null' || dbBanner.banner_image === '[]') {
              const img = wish.banner_images[0]
              if (img) {
                try { await downloadBannerImage(img.url, img.filename) } catch (_) {}
                await query('UPDATE wish_banners SET banner_image = ? WHERE id = ?', [JSON.stringify([img.filename]), dbBanner.id])
                fixed++
              }
            }
          }
        }
      }
      
      setWishTasks([{ name: '图片修复', status: 'done', message: `修复完成！补充 ${fixed} 个卡池图片` }])
    } catch (e) {
      console.error('[startWishFixCrawl] error:', e)
      setWishTasks([{ name: '图片修复', status: 'error', message: e.message }])
    } finally {
      setWishRunning(false)
      wishRunningRef.current = false
      setWishCurrentTask(null)
    }
  }

  // 爬虫按钮上显示运行状态
  const crawlerRunning = running && !paused
  const crawlerPaused = running && paused

  if (!devMode) return null

  return (
    <>
      {/* Bottom Toolbar — z 高于编辑弹窗(z-50)，打开编辑页面时仍可操作 */}
      {/* 弹窗打开时把工具栏背景延伸到侧边栏区域，避免侧边栏被遮罩压暗形成“截断”感 */}
      {overlayOpen && (
        <div
          className={`fixed bottom-0 left-0 h-10 z-[55] bg-surface-900/95 border-t border-surface-700 backdrop-blur-sm pointer-events-none ${sidebarCollapsed ? 'w-14' : 'w-56'}`}
        />
      )}
      <div className={`fixed bottom-0 right-0 z-[60] h-10 bg-surface-900/95 border-t border-surface-700 backdrop-blur-sm flex items-center px-4 gap-1 ${sidebarCollapsed ? 'left-14' : 'left-56'}`} onMouseDown={clearSelection}>
        <span className="text-[10px] text-surface-500 mr-2 font-mono uppercase tracking-wider">Dev</span>

        {/* 刷新当前页面 — 对所有板块有效 */}
        <button
          onClick={() => window.location.reload()}
          title="刷新当前页面"
          className="flex items-center gap-1.5 px-2.5 py-1 rounded text-xs text-surface-400 hover:text-surface-200 hover:bg-surface-700 transition-colors"
        >
          <RefreshCw className="w-3 h-3" />
          刷新
        </button>

        <button
          onClick={() => setBackupListOpen(true)}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded text-xs text-surface-400 hover:text-surface-200 hover:bg-surface-700 transition-colors"
        >
          <History className="w-3 h-3" />
          备份列表
        </button>

        <button
          onClick={() => setBackupCreateOpen(true)}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded text-xs text-surface-400 hover:text-surface-200 hover:bg-surface-700 transition-colors"
        >
          <Download className="w-3 h-3" />
          备份数据库
        </button>

        {/* 爬虫按钮 — 角色页面显示，运行时始终显示 */}
        {(isCharacterPage || running) && (
          <>
            <button
              onClick={openCrawler}
              title="爬取角色数据 · 数据源：nanoka；角色语音文本来自 bilibili wiki"
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs transition-colors ${
                crawlerRunning ? 'text-primary-300 bg-primary-500/15 hover:bg-primary-500/25' :
                crawlerPaused ? 'text-amber-300 bg-amber-500/10 hover:bg-amber-500/20' :
                'text-primary-400 hover:text-primary-300 hover:bg-primary-500/10'
              }`}
            >
              {crawlerRunning ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Bug className="w-3 h-3" />
              )}
              信息爬虫
              {crawlerRunning && tasks.length > 0 && (
                <span className="text-[10px]">({tasks.filter(t => t.status === 'done').length}/{tasks.length})</span>
              )}
              {!running && selectedChars.length > 0 && !isDetailPage && (
                <span className="text-[10px]">({selectedChars.length})</span>
              )}
            </button>

            {isCharacterPage && (
              <>
                <button
                  onClick={openCharacterLeakCheck}
                  disabled={running}
                  title="比对 nanoka 全量角色目录，找出未收录角色并逐个爬取"
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded text-xs text-amber-400 hover:text-amber-300 hover:bg-amber-500/10 transition-colors disabled:opacity-50"
                >
                  <Bug className="w-3 h-3" />
                  查漏模式
                </button>
                <button
                  onClick={clearCharacterData}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded text-xs text-red-400 hover:text-red-300 hover:bg-red-500/10 transition-colors"
                >
                  <Trash2 className="w-3 h-3" />
                  清除数据
                  {!isDetailPage && selectedChars.length > 0 && (
                    <span className="text-[10px]">({selectedChars.length})</span>
                  )}
                </button>
              </>
            )}
          </>
        )}

        {/* 武器爬虫按钮 — 武器页面显示 */}
        {(isWeaponPage || weaponRunning) && (
          <>
            <button
              onClick={openWeaponCrawler}
              title="爬取武器数据 · 数据源：nanoka + GitLab 故事 + Lunaris 抽卡图"
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs transition-colors ${
                weaponRunning && !weaponPaused ? 'text-primary-300 bg-primary-500/15 hover:bg-primary-500/25' :
                weaponRunning && weaponPaused ? 'text-amber-300 bg-amber-500/10 hover:bg-amber-500/20' :
                'text-primary-400 hover:text-primary-300 hover:bg-primary-500/10'
              }`}
            >
              {weaponRunning ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Bug className="w-3 h-3" />
              )}
              武器爬虫
              {weaponRunning && weaponTasks.length > 0 && (
                <span className="text-[10px]">({weaponTasks.filter(t => t.status === 'done').length}/{weaponTasks.length})</span>
              )}
              {!weaponRunning && selectedWeapons.length > 0 && (
                <span className="text-[10px]">({selectedWeapons.length})</span>
              )}
            </button>

            {isWeaponPage && (
              <>
                <button
                  onClick={clearWeaponData}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded text-xs text-red-400 hover:text-red-300 hover:bg-red-500/10 transition-colors"
                >
                  <Trash2 className="w-3 h-3" />
                  清除数据
                  {selectedWeapons.length > 0 && (
                    <span className="text-[10px]">({selectedWeapons.length})</span>
                  )}
                </button>
                <button
                  onClick={openWeaponLeakCheck}
                  disabled={weaponRunning}
                  title="比对 nanoka 线上目录，找出未收录 / 缺故事的武器"
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded text-xs text-amber-400 hover:text-amber-300 hover:bg-amber-500/10 transition-colors disabled:opacity-50"
                >
                  <Bug className="w-3 h-3" />
                  查漏模式
                </button>
              </>
            )}
          </>
        )}

        {/* 材料类型修复 — 材料页面显示 */}
        {isMaterialPage && (
          <button
            onClick={fixMaterialTypes}
            disabled={selectedMats.length === 0}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded text-xs text-amber-400 hover:text-amber-300 hover:bg-amber-500/10 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Wrench className="w-3 h-3" />
            类型修复
            {selectedMats.length > 0 && (
              <span className="text-[10px]">({selectedMats.length})</span>
            )}
          </button>
        )}

        {/* 材料爬虫的源选择必须放在按钮旁：材料爬虫点开即开始，面板里的选择来不及改 */}
        {isMaterialPage && (
          <AuxSourcePicker compact value={auxSources} onChange={toggleAux} disabled={materialCrawler.running} />
        )}

        {/* 材料爬虫按钮 — 背包页面显示，更新当前打开条目的文字与图片 */}
        {(isMaterialPage || materialCrawler.running) && (
          <button
            onClick={openMaterialCrawler}
            disabled={materialCrawler.running || !materialDetailId}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
              materialCrawler.running && !materialCrawler.paused ? 'text-primary-300 bg-primary-500/15 hover:bg-primary-500/25' :
              materialCrawler.running && materialCrawler.paused ? 'text-amber-300 bg-amber-500/10 hover:bg-amber-500/20' :
              'text-primary-400 hover:text-primary-300 hover:bg-primary-500/10'
            }`}
            title={materialDetailId ? '爬取当前材料并覆盖文字与图片' : '请先打开一个材料条目'}
          >
            {materialCrawler.running
              ? <Loader2 className="w-3 h-3 animate-spin" />
              : <Bug className="w-3 h-3" />}
            材料爬虫
            {materialCrawler.running && materialCrawler.tasks.length > 0 && (
              <span className="text-[10px]">
                ({materialCrawler.tasks.filter(t => t.status === 'done').length}/{materialCrawler.tasks.length})
              </span>
            )}
          </button>
        )}

        {/* 食物爬虫按钮 — 食物页面显示（爬虫统一收在开发者工具栏） */}
        {(isFoodPage || foodCrawler.running) && (
          <>
            <button
              onClick={openFoodCrawler}
              disabled={foodCrawler.running}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs transition-colors disabled:cursor-not-allowed ${
                foodCrawler.running && !foodCrawler.paused ? 'text-primary-300 bg-primary-500/15 hover:bg-primary-500/25' :
                foodCrawler.running && foodCrawler.paused ? 'text-amber-300 bg-amber-500/10 hover:bg-amber-500/20' :
                'text-primary-400 hover:text-primary-300 hover:bg-primary-500/10'
              }`}
              title={isFoodDetailPage ? '爬取当前食物并覆盖' : '爬取列表页勾选的条目（需先开启多选模式）'}
            >
              {foodCrawler.running
                ? <Loader2 className="w-3 h-3 animate-spin" />
                : <Bug className="w-3 h-3" />}
              食物爬虫
              {foodCrawler.running && foodCrawler.tasks.length > 0 && (
                <span className="text-[10px]">
                  ({foodCrawler.tasks.filter(t => t.status === 'done').length}/{foodCrawler.tasks.length})
                </span>
              )}
              {!foodCrawler.running && selectedFoods.length > 0 && (
                <span className="text-[10px]">({selectedFoods.length})</span>
              )}
            </button>
            <button
              onClick={openFoodLeakCheck}
              disabled={foodCrawler.running}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded text-xs text-amber-400 hover:text-amber-300 hover:bg-amber-500/10 transition-colors disabled:opacity-50"
              title="比对 nanoka 与 bilibili wiki / 米游社观测枢，找出未收录 / 缺烹饪材料 / 形态不全的条目"
            >
              <Search className="w-3 h-3" />
              查漏补缺
            </button>
          </>
        )}

        {/* 书籍爬虫按钮 — 书籍页面显示（爬虫统一收在开发者工具栏） */}
        {(isBookPage || bookCrawler.running) && (
          <>
            <button
              onClick={openBookCrawler}
              disabled={bookCrawler.running}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs transition-colors disabled:cursor-not-allowed ${
                bookCrawler.running && !bookCrawler.paused ? 'text-primary-300 bg-primary-500/15 hover:bg-primary-500/25' :
                bookCrawler.running && bookCrawler.paused ? 'text-amber-300 bg-amber-500/10 hover:bg-amber-500/20' :
                'text-primary-400 hover:text-primary-300 hover:bg-primary-500/10'
              }`}
              title={isBookDetailPage ? '爬取当前书籍并覆盖' : '爬取列表页勾选的条目（需先开启多选模式）'}
            >
              {bookCrawler.running
                ? <Loader2 className="w-3 h-3 animate-spin" />
                : <Bug className="w-3 h-3" />}
              书籍爬虫
              {bookCrawler.running && bookCrawler.tasks.length > 0 && (
                <span className="text-[10px]">
                  ({bookCrawler.tasks.filter(t => t.status === 'done').length}/{bookCrawler.tasks.length})
                </span>
              )}
              {!bookCrawler.running && selectedBooks.length > 0 && (
                <span className="text-[10px]">({selectedBooks.length})</span>
              )}
            </button>
            <button
              onClick={openBookLeakCheck}
              disabled={bookCrawler.running}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded text-xs text-amber-400 hover:text-amber-300 hover:bg-amber-500/10 transition-colors disabled:opacity-50"
              title="比对 bilibili wiki / 米游社观测枢 / HoYoLAB wiki，找出未收录 / 缺筛选元数据 / 缺正文的条目"
            >
              <Search className="w-3 h-3" />
              查漏补缺
            </button>
          </>
        )}

        {/* 圣遗物爬虫按钮 — 圣遗物页面显示 */}
        {(isArtifactPage || artifactRunning) && (
          <>
            <button
              onClick={openArtifactCrawler}
              title="爬取圣遗物数据 · 数据源：nanoka + GitLab 故事"
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs transition-colors ${
                artifactRunning && !artifactPaused ? 'text-primary-300 bg-primary-500/15 hover:bg-primary-500/25' :
                artifactRunning && artifactPaused ? 'text-amber-300 bg-amber-500/10 hover:bg-amber-500/20' :
                'text-primary-400 hover:text-primary-300 hover:bg-primary-500/10'
              }`}
            >
              {artifactRunning ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Bug className="w-3 h-3" />
              )}
              圣遗物爬虫
              {artifactRunning && artifactTasks.length > 0 && (
                <span className="text-[10px]">({artifactTasks.filter(t => t.status === 'done').length}/{artifactTasks.length})</span>
              )}
              {!artifactRunning && selectedArtifacts.length > 0 && (
                <span className="text-[10px]">({selectedArtifacts.length})</span>
              )}
            </button>

            {isArtifactPage && (
              <>
                <button
                  onClick={clearArtifactData}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded text-xs text-red-400 hover:text-red-300 hover:bg-red-500/10 transition-colors"
                >
                  <Trash2 className="w-3 h-3" />
                  清除数据
                  {selectedArtifacts.length > 0 && (
                    <span className="text-[10px]">({selectedArtifacts.length})</span>
                  )}
                </button>
                <button
                  onClick={startArtifactLeakCheckCrawl}
                  disabled={artifactRunning}
                  title="比对 nanoka 线上目录，找出未收录 / 缺故事的圣遗物"
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded text-xs text-amber-400 hover:text-amber-300 hover:bg-amber-500/10 transition-colors disabled:opacity-50"
                >
                  <Bug className="w-3 h-3" />
                  查漏模式
                </button>
              </>
            )}
          </>
        )}

        {/* 祈愿爬虫按钮 — 祈愿页面显示 */}
        {(isWishPage || wishRunning) && (
          <>
            <button
              onClick={() => { setWishCrawlerOpen(true); if (!wishRunning) startWishCrawl() }}
              title="爬取往期祈愿 · 数据源：bilibili wiki"
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs transition-colors ${
                wishRunning && !wishPaused ? 'text-primary-300 bg-primary-500/15 hover:bg-primary-500/25' :
                wishRunning && wishPaused ? 'text-amber-300 bg-amber-500/10 hover:bg-amber-500/20' :
                'text-primary-400 hover:text-primary-300 hover:bg-primary-500/10'
              }`}
            >
              {wishRunning ? <Loader2 className="w-3 h-3 animate-spin" /> : <Bug className="w-3 h-3" />}
              祈愿爬虫
              {wishRunning && wishTasks.length > 0 && (
                <span className="text-[10px]">({wishTasks.filter(t => t.status === 'done').length}/{wishTasks.length})</span>
              )}
            </button>
            {isWishPage && (
              <button
                onClick={() => { setWishCrawlerOpen(true); if (!wishRunning) startWishFixCrawl() }}
                disabled={wishRunning}
                title="修复卡池图 · 数据源：bilibili wiki"
                className="flex items-center gap-1.5 px-2.5 py-1 rounded text-xs text-amber-400 hover:text-amber-300 hover:bg-amber-500/10 transition-colors disabled:opacity-50"
              >
                <Bug className="w-3 h-3" />
                修复卡池图
              </button>
            )}
          </>
        )}

        {isTerminalPage && (
        /* 世界树测试开关 */
        <div className="flex items-center gap-2">
          <span className="text-xs text-surface-400">世界树测试</span>
          <button
            onClick={() => toggleWorldTreeTest(!worldTreeTest)}
            className={`relative w-9 h-5 rounded-full transition-colors ${
              worldTreeTest ? 'bg-primary-500' : 'bg-surface-600'
            }`}
          >
            <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-all ${
              worldTreeTest ? 'left-[18px]' : 'left-0.5'
            }`} />
          </button>
        </div>
        )}

        {/* 挑战爬虫按钮 — 挑战页面显示 */}
        {isChallengePage && (
          <button
            onClick={() => setChallengeCrawlerOpen(true)}
            title="爬取挑战目录与详情 · 数据源：nanoka"
            className="flex items-center gap-1.5 px-2.5 py-1 rounded text-xs text-primary-400 hover:text-primary-300 hover:bg-primary-500/10 transition-colors"
          >
            <Bug className="w-3 h-3" />
            挑战爬虫
          </button>
        )}

        {/* 画廊卡片大小默认值 — 面板本身可以随时打开（默认值存在基准库，与当前页面无关） */}
        <button
          onClick={() => setGallerySizeOpen(true)}
          title="画廊卡片大小默认值（写入基准库）"
          className="flex items-center gap-1.5 px-2.5 py-1 rounded text-xs text-surface-400 hover:text-surface-200 hover:bg-surface-700 transition-colors"
        >
          <LayoutGrid className="w-3 h-3" />
          画廊尺寸
        </button>

      </div>

      {/* Modals */}
      <BackupListModal isOpen={backupListOpen} onClose={() => setBackupListOpen(false)} />
      <BackupCreateModal isOpen={backupCreateOpen} onClose={() => setBackupCreateOpen(false)} />
      <CrawlerPanel
        isOpen={crawlerOpen}
        onClose={() => setCrawlerOpen(false)}
        tasks={tasks}
        running={running}
        paused={paused}
        currentTask={currentTask}
        onStart={startCrawl}
        onPause={pauseCrawl}
        onResume={resumeCrawl}
        onStop={stopCrawl}
        categories={crawlCategories}
        onToggleCategory={(key) => setCrawlCategories(prev =>
          prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]
        )}
        onToggleAllCategories={() => setCrawlCategories(prev =>
          prev.length === CHARACTER_CRAWL_CATEGORIES.length
            ? []
            : CHARACTER_CRAWL_CATEGORIES.map(c => c.key)
        )}
        source={['nanoka', 'biligame', ...auxSources]}
        auxSources={auxSources}
        onToggleAuxSource={toggleAux}
      />
      <CrawlerPanel
        isOpen={weaponCrawlerOpen}
        onClose={() => setWeaponCrawlerOpen(false)}
        tasks={weaponTasks}
        running={weaponRunning}
        paused={weaponPaused}
        currentTask={weaponCurrentTask}
        onStart={startWeaponCrawl}
        onPause={pauseWeaponCrawl}
        onResume={resumeWeaponCrawl}
        onStop={stopWeaponCrawl}
        fastMode={weaponFastMode}
        onToggleFastMode={() => setWeaponFastMode(prev => !prev)}
        crawlMode={weaponCrawlMode}
        onToggleCrawlMode={setWeaponCrawlMode}
        source={['nanoka', 'gitlab', 'lunaris', ...auxSources]}
        auxSources={auxSources}
        onToggleAuxSource={toggleAux}
      />
      <CrawlerPanel
        isOpen={artifactCrawlerOpen}
        onClose={() => setArtifactCrawlerOpen(false)}
        tasks={artifactTasks}
        running={artifactRunning}
        paused={artifactPaused}
        currentTask={artifactCurrentTask}
        onStart={startArtifactCrawl}
        onPause={pauseArtifactCrawl}
        onResume={resumeArtifactCrawl}
        onStop={stopArtifactCrawl}
        fastMode={artifactFastMode}
        onToggleFastMode={() => setArtifactFastMode(prev => !prev)}
        crawlMode={artifactCrawlMode}
        onToggleCrawlMode={setArtifactCrawlMode}
        source={['nanoka', 'gitlab', ...auxSources]}
        auxSources={auxSources}
        onToggleAuxSource={toggleAux}
      />
      <LeakCheckModal
        isOpen={leakCheckOpen}
        onClose={() => setLeakCheckOpen(false)}
        items={leakCheckItems}
        loading={leakCheckLoading}
        onStart={startWeaponLeakCrawl}
        warning={leakCheckWarning}
        title="武器查漏"
        itemLabel="武器"
        source={['nanoka', 'gitlab', 'lunaris', ...auxSources]}
        auxSources={auxSources}
        onToggleAuxSource={toggleAux}
      />
      <LeakCheckModal
        isOpen={charLeakCheckOpen}
        onClose={() => setCharLeakCheckOpen(false)}
        items={charLeakCheckItems}
        loading={charLeakCheckLoading}
        onStart={startCharacterLeakCrawl}
        warning={charLeakCheckWarning}
        title="角色查漏"
        itemLabel="角色"
        source={['nanoka', 'biligame', ...auxSources]}
        auxSources={auxSources}
        onToggleAuxSource={toggleAux}
      />
      <CrawlerPanel
        isOpen={materialCrawler.open}
        onClose={() => materialCrawler.setOpen(false)}
        tasks={materialCrawler.tasks}
        running={materialCrawler.running}
        paused={materialCrawler.paused}
        currentTask={materialCrawler.current}
        onStart={openMaterialCrawler}
        onPause={materialCrawler.pause}
        onResume={materialCrawler.resume}
        onStop={materialCrawler.stop}
        source={['nanoka', ...auxSources]}
        auxSources={auxSources}
        onToggleAuxSource={toggleAux}
      />
      <CrawlerPanel
        isOpen={foodCrawler.open}
        onClose={() => foodCrawler.setOpen(false)}
        tasks={foodCrawler.tasks}
        running={foodCrawler.running}
        paused={foodCrawler.paused}
        currentTask={foodCrawler.current}
        onStart={openFoodCrawler}
        onPause={foodCrawler.pause}
        onResume={foodCrawler.resume}
        onStop={foodCrawler.stop}
        source={['nanoka', 'biligame', 'mihoyoWiki']}
      />
      <FoodLeakCheckModal
        isOpen={foodLeakOpen}
        onClose={() => setFoodLeakOpen(false)}
        groups={foodLeakGroups}
        loading={foodLeakLoading}
        warning={foodLeakWarning}
        onStart={(items) => {
          setFoodLeakOpen(false)
          if (items.length === 0) return
          foodCrawler.start(items.map(i => ({ id: i.id, name: i.name })), { title: `查漏补缺（${items.length}）` })
        }}
      />
      <CrawlerPanel
        isOpen={bookCrawler.open}
        onClose={() => bookCrawler.setOpen(false)}
        tasks={bookCrawler.tasks}
        running={bookCrawler.running}
        paused={bookCrawler.paused}
        currentTask={bookCrawler.current}
        onStart={openBookCrawler}
        onPause={bookCrawler.pause}
        onResume={bookCrawler.resume}
        onStop={bookCrawler.stop}
        source={['biligame', 'mihoyoWiki', 'hoyolabWiki']}
      />
      <BookLeakCheckModal
        isOpen={bookLeakOpen}
        onClose={() => setBookLeakOpen(false)}
        groups={bookLeakGroups}
        loading={bookLeakLoading}
        warning={bookLeakWarning}
        onStart={(items) => {
          setBookLeakOpen(false)
          if (items.length === 0) return
          bookCrawler.start(items.map(i => ({ id: i.id, name: i.name })), { title: `查漏补缺（${items.length}）` })
        }}
      />
      <CrawlerPanel
        isOpen={wishCrawlerOpen}
        onClose={() => setWishCrawlerOpen(false)}
        tasks={wishTasks}
        running={wishRunning}
        paused={wishPaused}
        currentTask={wishCurrentTask}
        onStart={startWishCrawl}
        onPause={pauseWishCrawl}
        onResume={resumeWishCrawl}
        onStop={stopWishCrawl}
        crawlMode={'full'}
        onToggleCrawlMode={() => {}}
        source={['biligame']}
      />
      <GallerySizeDefaultsModal
        isOpen={gallerySizeOpen}
        onClose={() => setGallerySizeOpen(false)}
      />
      <ChallengeCrawlerPanel
        isOpen={challengeCrawlerOpen}
        onClose={() => setChallengeCrawlerOpen(false)}
        type={challengeType}
        editing={challengeEditing}
        auxSources={auxSources}
        onToggleAuxSource={toggleAux}
        onFill={(filled) => {
          // 填充数据交给 ChallengesPage 应用到当前编辑表单
          window.dispatchEvent(new CustomEvent('challenge-crawl-fill', { detail: filled }))
        }}
      />
    </>
  )
}
