import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router-dom'
import { useDb } from '../context/DbContext'
import { useScrollMemory } from '../hooks/useScrollMemory'
import { peekScrollRestore } from '../utils/navFlags'
import { getScroller } from '../utils/scrollMemory.mjs'
import useOverlay from '../hooks/useOverlay'
import { useTheme, THEMES } from '../context/ThemeContext'
import { useDownloadProgress } from '../hooks/useDownloadProgress'
import { saveScrollStateSync, loadScrollStateSync } from '../utils/pageStateStore'
import {
  FolderOpen, RefreshCw, Database, AlertTriangle, CheckCircle2,
  Palette, Type, Image, Upload, Settings, ChevronRight, Sparkles, Paintbrush,
  Wrench, Download, Upload as UploadIcon, FileCode, ShieldAlert,
  LayoutList, LayoutGrid, List, Info, Images, HardDrive, Save, Pencil, Trash2, Shirt, X, Shield, Plus,
  ScrollText, Activity, Smartphone, Play, Square, Loader2, Package,
} from 'lucide-react'
import { PRESET_COLORS, getColorPresets, loadColorPresets, saveColorPresets, resetColorPresets, COLOR_PRESETS_CHANGED } from '../utils/colorMarkup'
import ColorPicker from '../components/ColorPicker'
import LiquidGlassSettings from '../components/LiquidGlassSettings'
import CardOpenPanel from '../components/CardOpenPanel'
import SoftwareChangelogModal from '../components/SoftwareChangelogModal'
import CrawlSourceBadge from '../components/CrawlSourceBadge'
import DataTrackingPanel from '../components/DataTrackingPanel'

// ── Module definitions ──────────────────────────────────────────────
const MODULES = [
  { key: 'general', label: '通用', icon: Settings, desc: '数据库位置、基准数据更新与图包管理' },
  { key: 'appearance', label: '外观', icon: Sparkles, desc: '颜色主题、全局液态玻璃、打开动画与默认视图' },
  { key: 'color-presets', label: '颜色', icon: Palette, desc: '自定义元素颜色与字体颜色忽略' },
  { key: 'version', label: '版本信息', icon: Info, desc: '查看软件版本、更新日志与检查更新' },
  { key: 'advanced', label: '高级', icon: Wrench, desc: '开发者模式、数据追踪、备份导入与种子数据管理' },
]

// ── General Module ──────────────────────────────────────────────────
function formatTotalSize(packs) {
  const total = packs.reduce((s, p) => s + (p.size || 0), 0)
  if (total >= 1073741824) return (total / 1073741824).toFixed(2) + ' GB'
  if (total >= 1048576) return (total / 1048576).toFixed(1) + ' MB'
  if (total >= 1024) return (total / 1024).toFixed(0) + ' KB'
  return total + ' B'
}

function formatSize(bytes) {
  if (!bytes || bytes <= 0) return '0 B'
  if (bytes >= 1073741824) return (bytes / 1073741824).toFixed(2) + ' GB'
  if (bytes >= 1048576) return (bytes / 1048576).toFixed(1) + ' MB'
  if (bytes >= 1024) return (bytes / 1024).toFixed(0) + ' KB'
  return bytes + ' B'
}

const PAGE_OPTIONS = [
  { path: '/characters', label: '角色' },
  { path: '/weapons', label: '武器' },
  { path: '/artifacts', label: '圣遗物' },
  { path: '/materials', label: '背包' },
  { path: '/foods', label: '食物' },
  { path: '/wishes', label: '祈愿' },
  { path: '/challenges', label: '挑战' },
  { path: '/data', label: '数据' },
  { path: '/websites', label: '站点' },
  { path: '/terminal', label: '终端' },
  { path: '/changelog', label: '更新日志' },
  { path: '/settings', label: '设置' },
]

function GeneralModule() {
  const { dbPath, selectLocation, getDbPath, updateDatabase, devMode, listBaselineDbs, switchBaselineDb } = useDb()
  const [dbInfo, setDbInfo] = useState({ dbDir: null, isPopulated: false })
  const [baselineDbs, setBaselineDbs] = useState([])
  const [activeBaseDb, setActiveBaseDb] = useState(null)
  const [switchingDb, setSwitchingDb] = useState(false)
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState(null)
  const [cacheSize, setCacheSize] = useState(null)
  const [cacheSizeStr, setCacheSizeStr] = useState('计算中...')

  // Image pack management
  const [packs, setPacks] = useState([])
  const [activePack, setActivePack] = useState(null)
  const [checkingPack, setCheckingPack] = useState(null) // pack path being checked for update
  const [baiduDialog, setBaiduDialog] = useState(null)   // { packType, label } for Baidu Pan dialog
  const { progress: dlProgress, startDownload, cancelDownload, checkPersisted } = useDownloadProgress()
  const [defaultPage, setDefaultPage] = useState(() => localStorage.getItem('default_page') || '/characters')

  // 每次路由变化时重新读取 localStorage 中默认启动页（支持 Settings 页面修改后即时生效）
  useEffect(() => {
    const saved = localStorage.getItem('default_page')
    if (saved && saved !== defaultPage) {
      setDefaultPage(saved)
    }
  }, [location.pathname])

  // 加载用户配置中的默认启动页
  useEffect(() => {
    (async () => {
      try {
        const res = await window.electronAPI?.getUserConfig()
        if (res?.config?.defaultPage) {
          setDefaultPage(res.config.defaultPage)
          localStorage.setItem('default_page', res.config.defaultPage)
        }
      } catch {}
    })()
  }, [])

  useEffect(() => { refreshDbInfo(); loadImagePacks(); checkStaleDownloads(); loadBaselineDbs() }, [dbPath])

  async function loadBaselineDbs() {
    try {
      const result = await listBaselineDbs()
      if (result.success) {
        setBaselineDbs(result.databases || [])
        setActiveBaseDb(result.active || null)
      }
    } catch (_) {}
  }

  async function handleSwitchBaselineDb(filename) {
    if (!filename || filename === activeBaseDb) return
    setSwitchingDb(true)
    setMessage(null)
    try {
      const result = await switchBaselineDb(filename)
      if (result.success) {
        setMessage({ type: 'success', text: `已切换到: ${filename}，即将刷新...` })
        setTimeout(() => window.location.reload(), 800)
      } else {
        setMessage({ type: 'error', text: result.error || '切换失败' })
      }
    } catch (e) {
      setMessage({ type: 'error', text: e.message })
    } finally {
      setSwitchingDb(false)
    }
  }

  // Check for persisted (unfinished) downloads on mount and auto-resume detection
  async function checkStaleDownloads() {
    if (!dbInfo.dbDir || !window.electronAPI) return
    // Check each potential pack path for an incomplete download
    for (const packType of ['Medium', 'Lite']) {
      try {
        const packPath = dbInfo.dbDir + '/images-' + packType
        const r = await window.electronAPI.getPersistedDownload(packPath)
        if (r?.success && r.download && !r.download.done && !r.download.cancelled) {
          // Found an incomplete download — prompt user
          console.log('[Settings] Found persisted download:', r.download)
          // The download manager will auto-resume when start is called;
          // for now, just show the progress via polling (push events will update)
        }
      } catch (_) {}
    }
  }

  async function refreshDbInfo() {
    try {
      const info = await getDbPath()
      if (info.success) setDbInfo(info)
    } catch (_) {}
  }

  async function handleChangeFolder() {
    setLoading(true)
    setMessage(null)
    try {
      const result = await selectLocation()
      if (result.success) {
        await refreshDbInfo()
        if (result.needsSeed) {
          // selectLocation 已将 needsSetup 置为 true，SetupWizard 会自动接管流程
          setMessage({ type: 'success', text: `已选择: ${result.dbPath}，即将进入初始化...` })
        } else {
          // 选择了已有数据库的文件夹，刷新页面以加载数据
          setMessage({ type: 'success', text: `已切换到: ${result.dbPath}` })
          setTimeout(() => window.location.reload(), 500)
        }
      }
    } catch (e) {
      setMessage({ type: 'error', text: e.message })
    } finally {
      setLoading(false)
    }
  }

  async function handleUpdate() {
    if (!confirm('确定要更新数据库吗？\n\n此操作将添加缺失的初始数据，不会覆盖你已有的修改。')) return
    setLoading(true)
    setMessage(null)
    try {
      const result = await updateDatabase()
      if (result.success) {
        setMessage({ type: 'success', text: result.message || '数据更新完成' })
        await refreshDbInfo()
      } else if (result.error) {
        setMessage({ type: 'error', text: result.error })
      }
    } catch (e) {
      setMessage({ type: 'error', text: e.message })
    } finally {
      setLoading(false)
    }
  }

  async function loadImagePacks() {
    try {
      if (window.electronAPI?.listImagePacks) {
        const r = await window.electronAPI.listImagePacks()
        if (r?.success) {
          setPacks(r.packs || [])
          setActivePack(r.active || null)
        }
      }
    } catch (_) {}
  }

  async function handleSelectPack(packName) {
    setLoading(true)
    try {
      if (window.electronAPI?.setActiveImagePack) {
        const r = await window.electronAPI.setActiveImagePack(packName)
        if (r?.success) {
          setActivePack(packName)
          setMessage({ type: 'success', text: `已切换图包为: ${packName}` })
        } else {
          setMessage({ type: 'error', text: r.error || '切换失败' })
        }
      }
    } catch (e) {
      setMessage({ type: 'error', text: e.message })
    } finally {
      setLoading(false)
    }
  }

  async function handleAutoSelect() {
    setLoading(true)
    try {
      if (window.electronAPI?.clearActiveImagePack) {
        await window.electronAPI.clearActiveImagePack()
      }
      await loadImagePacks()
      setMessage({ type: 'success', text: '已恢复自动选择' })
    } catch (e) {
      setMessage({ type: 'error', text: e.message })
    } finally {
      setLoading(false)
    }
  }

  async function handleDeletePack(packPath, packName) {
    if (!confirm(`确定要删除图包「${packName}」吗？\n\n此操作不可恢复，将永久删除整个文件夹。`)) return
    setLoading(true)
    try {
      const r = await window.electronAPI?.deleteImagePack(packPath)
      if (r?.success) {
        setMessage({ type: 'success', text: `已删除图包「${packName}」` })
        await loadImagePacks()
      } else {
        setMessage({ type: 'error', text: r.error || '删除失败' })
      }
    } catch (e) {
      setMessage({ type: 'error', text: e.message })
    } finally {
      setLoading(false)
    }
  }

  async function handleGenerateManifest(packPath, packName) {
    setLoading(true)
    try {
      const r = await window.electronAPI?.generateManifest(packPath)
      if (r?.success) {
        setMessage({ type: 'success', text: `已为「${packName}」生成 manifest（${r.fileCount} 个文件）` })
      } else {
        setMessage({ type: 'error', text: r.error || '生成失败' })
      }
    } catch (e) {
      setMessage({ type: 'error', text: e.message })
    } finally {
      setLoading(false)
    }
  }
  // Guard against starting a new download while one is active
  function guardDownload() {
    if (dlProgress && !dlProgress.done && !dlProgress.cancelled && !dlProgress.error) {
      alert('已有下载任务正在进行中，请等待完成或取消后再开始新的下载。')
      return false
    }
    return true
  }

  async function handleUpdatePack(packPath, packType, packName) {
    setCheckingPack(packPath)
    try {
      await window.electronAPI?.generateManifest(packPath)
      const check = await window.electronAPI?.checkPackUpdate(packPath, packType)
      if (!check?.success) { setMessage({ type: 'error', text: check?.error || '检查失败' }); return }
      if (check.newFiles.length === 0) {
        setMessage({ type: 'success', text: `「${packName}」已是最新版本` })
        return
      }
      if (!confirm(`发现 ${check.newFiles.length} 个新文件（远程共 ${check.totalRemote} 个），是否下载更新？`)) return
      if (!guardDownload()) return
      const r = await startDownload(packPath, packType, check.newFiles)
      if (!r?.success) {
        setMessage({ type: 'error', text: r?.error || '启动下载失败' })
      }
    } catch (e) {
      setMessage({ type: 'error', text: e.message || '检查失败' })
    } finally {
      setCheckingPack(null)
    }
  }

  async function handleExportDiff(packPath, packType, packName) {
    setLoading(true)
    try {
      const r = await window.electronAPI?.exportPackDiff(packPath, packType)
      if (r?.success) {
        setMessage({ type: 'success', text: `差异已导出到 Img_Diff（New: ${r.newCount} 文件, Del: ${r.delCount} 文件）` })
      } else if (r?.message === '已取消') {
        // 用户取消
      } else {
        setMessage({ type: 'error', text: r?.error || '导出失败' })
      }
    } catch (e) {
      setMessage({ type: 'error', text: e.message })
    } finally {
      setLoading(false)
    }
  }

  async function handleDownloadFullPack(packType) {
    if (!guardDownload()) return
    const labels = { medium: '标准包 (Medium)', lite: '轻量包 (Lite)' }
    const label = labels[packType] || packType
    // Show Baidu Pan recommendation dialog
    setBaiduDialog({ packType, label })
  }

  function handleBaiduDialogChoice(choice) {
    const info = baiduDialog
    setBaiduDialog(null)
    if (!info || choice === 'close') return

    if (choice === 'baidu') {
      window.electronAPI?.openExternal('https://pan.baidu.com/s/1GKzV86djc7iPly2DKvdGwg?pwd=0721')
      return
    }

    // choice === 'continue' — start CDN download
    if (!dbInfo.dbDir) { setMessage({ type: 'error', text: '数据库路径未设置' }); return }
    const packPath = dbInfo.dbDir + '/images-' + (info.packType === 'medium' ? 'Medium' : 'Lite')
    startDownload(packPath, info.packType.toLowerCase()).then(r => {
      if (!r?.success) setMessage({ type: 'error', text: r?.error || '启动下载失败' })
    }).catch(e => {
      setMessage({ type: 'error', text: e.message || '下载异常' })
    })
  }

  // Watch for download completion to refresh packs and show message
  const lastDlStatusRef = useRef(null) // { id, type } — prevent duplicate messages
  useEffect(() => {
    if (!dlProgress) return
    const statusKey = `${dlProgress.id}-${dlProgress.done ? 'done' : dlProgress.cancelled ? 'cancelled' : dlProgress.error ? 'error' : ''}`
    if (!statusKey.endsWith('-')) {
      if (lastDlStatusRef.current === statusKey) return // already shown
      lastDlStatusRef.current = statusKey
    }
    if (dlProgress.done) {
      loadImagePacks()
      // Check for extra files that are not in the manifest
      const extras = dlProgress.extraFiles
      if (extras && extras.length > 0) {
        (async () => {
          const msg = `图包下载完成。\n\n发现 ${extras.length} 个不在 manifest 中的多余文件，是否删除？\n\n${extras.slice(0, 20).join('\n')}${extras.length > 20 ? `\n...及其他 ${extras.length - 20} 个文件` : ''}`
          if (confirm(msg)) {
            const packPath = dlProgress.packPath
            if (packPath && window.electronAPI?.deleteExtraFiles) {
              const r = await window.electronAPI.deleteExtraFiles(packPath, extras)
              if (r?.success) {
                setMessage({ type: 'success', text: `图包下载完成，已删除 ${r.deleted} 个多余文件` })
              } else {
                setMessage({ type: 'error', text: `删除多余文件失败: ${r?.error || ''}` })
              }
            }
          } else {
            setMessage({ type: 'success', text: '图包下载完成（多余文件已保留）' })
          }
        })()
      } else {
        setMessage({ type: 'success', text: '图包下载完成' })
      }
      setTimeout(() => setMessage(null), 5000)
    } else if (dlProgress.cancelled) {
      setMessage({ type: 'error', text: '下载已取消' })
      setTimeout(() => setMessage(null), 3000)
    } else if (dlProgress.error) {
      setMessage({ type: 'error', text: `下载失败: ${dlProgress.error}` })
      setTimeout(() => setMessage(null), 5000)
    }
  }, [dlProgress?.done, dlProgress?.cancelled, dlProgress?.error, dlProgress?.id, dlProgress?.extraFiles])

  // 获取缓存大小
  useEffect(() => {
    let cancelled = false
    window.electronAPI?.getCacheSize().then(r => {
      if (cancelled) return
      if (r?.success) {
        setCacheSize(r.total)
        setCacheSizeStr(r.totalFormatted || '0 B')
      } else {
        setCacheSizeStr('未知')
      }
    })
    return () => { cancelled = true }
  }, [])

  return (
    <div className="space-y-6">
      {/* Status / Message */}
      {message && (
        <div className={`p-4 rounded-xl text-sm flex items-center gap-3 animate-fade-in
          ${message.type === 'success'
            ? 'bg-green-500/10 border border-green-500/30 text-green-400'
            : 'bg-red-500/10 border border-red-500/30 text-red-400'
          }`}
        >
          {message.type === 'success'
            ? <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
            : <AlertTriangle className="w-4 h-4 flex-shrink-0" />
          }
          {message.text}
        </div>
      )}

      {/* Current path */}
      <div className="bg-surface-900/60 border border-surface-800 rounded-xl p-5 space-y-3">
        <div className="flex items-center gap-3">
          <Database className="w-5 h-5 text-primary-400 flex-shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-xs text-surface-400 mb-0.5">当前数据库位置</p>
            <p className="text-sm text-surface-200 font-mono truncate">
              {dbInfo.dbDir || '未设置'}
            </p>
          </div>
          {dbInfo.isPopulated && (
            <span className="text-xs px-2 py-1 rounded-full bg-green-500/10 text-green-400 border border-green-500/20 flex-shrink-0">
              已初始化
            </span>
          )}
        </div>
      </div>

      {/* Actions */}
      <div className="grid gap-3">
        {/* Change folder */}
        <button
          onClick={handleChangeFolder}
          disabled={loading}
          className="flex items-center gap-3 px-5 py-4 rounded-xl border border-surface-700
            bg-surface-900/60 hover:bg-surface-800/60 hover:border-surface-600
            transition-all duration-200 text-left group disabled:opacity-50"
        >
          <div className="w-10 h-10 rounded-lg bg-primary-500/10 flex items-center justify-center
            group-hover:bg-primary-500/20 transition-colors">
            <FolderOpen className="w-5 h-5 text-primary-400" />
          </div>
          <div className="flex-1">
            <p className="text-sm font-medium">更换数据库文件夹</p>
            <p className="text-xs text-surface-400 mt-0.5">选择一个新的文件夹来存储或打开已有数据库</p>
          </div>
        </button>

        {/* Update data (add missing) */}
        <button
          onClick={handleUpdate}
          disabled={loading}
          className="flex items-center gap-3 px-5 py-4 rounded-xl border border-surface-700
            bg-surface-900/60 hover:bg-surface-800/60 hover:border-surface-600
            transition-all duration-200 text-left group disabled:opacity-50"
        >
          <div className="w-10 h-10 rounded-lg bg-amber-500/10 flex items-center justify-center
            group-hover:bg-amber-500/20 transition-colors">
            <RefreshCw className="w-5 h-5 text-amber-400" />
          </div>
          <div className="flex-1">
            <p className="text-sm font-medium">基准数据更新</p>
            <p className="text-xs text-surface-400 mt-0.5">
              更新基准数据，不会更改用户修改的数据
            </p>
            <CrawlSourceBadge sources="bundledSeed" variant="plain" prefix="数据源" className="mt-1" />
          </div>
        </button>
      </div>

      {/* Baseline DB Selector */}
      <div className="bg-surface-900/60 border border-surface-800 rounded-xl p-5">
        <div className="flex items-center gap-3 mb-3">
          <Database className="w-5 h-5 text-primary-400 flex-shrink-0" />
          <div>
            <p className="text-sm font-medium">基准数据库</p>
            <p className="text-xs text-surface-400 mt-0.5">选择当前使用的基准数据库（silvermoon_terminal*.db）</p>
          </div>
        </div>
        {baselineDbs.length === 0 ? (
          <p className="text-xs text-surface-500">未检测到基准库文件</p>
        ) : (
          <div className="space-y-2">
            {baselineDbs.map(d => (
              <div
                key={d.filename}
                onClick={() => handleSwitchBaselineDb(d.filename)}
                className={`flex items-center justify-between px-4 py-3 rounded-lg border transition-all ${
                  d.isActive
                    ? 'border-primary-500/50 bg-primary-500/10'
                    : 'border-surface-700 bg-surface-800/40 hover:border-surface-600 cursor-pointer'
                }`}
              >
                <div className="flex-1 min-w-0">
                  <p className={`text-sm truncate ${d.isActive ? 'text-primary-300 font-medium' : 'text-surface-200'}`}>
                    {d.filename}
                    {d.isActive && <span className="ml-2 text-xs text-primary-400">（当前）</span>}
                  </p>
                  <p className="text-xs text-surface-500 mt-0.5">
                    {d.version === null ? '默认版本' : d.version ? `v${d.version}` : '未知版本'}
                    {' · '}{formatSize(d.size)}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Image Packs */}
      <div className="bg-surface-900/60 border border-surface-800 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-3">
          <Images className="w-5 h-5 text-primary-400 flex-shrink-0" />
          <div className="flex-1">
            <p className="text-sm font-medium">图包管理</p>
            <p className="text-xs text-surface-400 mt-0.5">
              数据库文件夹中检测到 {packs.length} 个图包{packs.length > 0 ? `，共 ${formatTotalSize(packs)}` : ''}
            </p>
          </div>
          {packs.length > 1 && (
            <button onClick={handleAutoSelect} disabled={loading}
              className="px-3 py-1.5 rounded-lg text-xs bg-surface-700 hover:bg-surface-600 text-surface-300 transition-colors disabled:opacity-50">
              恢复自动
            </button>
          )}
        </div>
        {packs.length === 0 ? (
          <div className="text-center py-6 text-surface-500 text-sm">
            <HardDrive className="w-8 h-8 mx-auto mb-2 opacity-40" />
            <p>数据库文件夹中暂未检测到图包</p>
          </div>
        ) : (
          <div className="grid gap-2">
            {packs.map(pack => {
              const isActive = pack.name === activePack
              const isOfficial = !!pack.officialType
              return (
                <div key={pack.name}
                  onClick={() => { if (!loading && !isActive) handleSelectPack(pack.name) }}
                  className={`flex items-center gap-3 px-4 py-3 rounded-lg text-left transition-all group cursor-pointer
                  ${isActive ? 'bg-primary-500/10 border border-primary-500/30' : 'bg-surface-800/40 border border-surface-700 hover:border-surface-600'}
                  ${loading ? 'pointer-events-none' : ''}`}>
                  <div className="flex-1 flex items-center gap-3 text-left min-w-0">
                    <span className="text-sm font-medium truncate">{pack.name}</span>
                    {isOfficial && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-primary-500/10 text-primary-400 border border-primary-500/20 flex-shrink-0">
                        {pack.officialType === 'extreme' ? '极致包' : pack.officialType === 'medium' ? '标准包' : '轻量包'}
                      </span>
                    )}
                    <span className="text-xs text-surface-500 ml-auto mr-2">{pack.sizeFormatted}</span>
                    {isActive && <CheckCircle2 className="w-4 h-4 text-primary-400 flex-shrink-0" />}
                  </div>
                  <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0" onClick={e => e.stopPropagation()}>
                    {devMode && (
                      <>
                        <button onClick={() => handleGenerateManifest(pack.path, pack.name)}
                          disabled={loading} title="生成 manifest"
                          className="p-1 rounded text-surface-500 hover:text-primary-400 transition-colors">
                          <FileCode className="w-3.5 h-3.5" />
                        </button>
                        {isOfficial && (
                          <button onClick={() => handleExportDiff(pack.path, pack.officialType, pack.name)}
                            disabled={loading} title="导出差异"
                            className="p-1 rounded text-surface-500 hover:text-amber-400 transition-colors">
                            <FolderOpen className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </>
                    )}
                    {isOfficial && (
                      <button onClick={() => handleUpdatePack(pack.path, pack.officialType, pack.name)}
                        disabled={loading || checkingPack === pack.path} title="检查更新"
                        className="p-1 rounded text-surface-500 hover:text-primary-400 transition-colors disabled:opacity-50">
                        <RefreshCw className={`w-3.5 h-3.5 ${checkingPack === pack.path ? 'animate-spin' : ''}`} />
                      </button>
                    )}
                    <button onClick={() => handleDeletePack(pack.path, pack.name)}
                      disabled={loading} title="删除图包"
                      className="p-1 rounded text-surface-500 hover:text-red-400 transition-colors">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {/* 下载完整图包 */}
        <div className="border-t border-surface-700 pt-4 space-y-2">
          <p className="text-xs text-surface-400">下载完整图包</p>
          <CrawlSourceBadge sources="jsdelivr" variant="plain" prefix="数据源" />
          <div className="flex gap-2">
            <button onClick={() => handleDownloadFullPack('medium')} disabled={loading}
              className="flex-1 px-3 py-2 rounded-lg text-xs font-medium bg-surface-800/60 border border-surface-700 text-surface-300 hover:text-white hover:border-surface-500 disabled:opacity-50 transition-colors">
              下载标准包 (Medium)
            </button>
            <button onClick={() => handleDownloadFullPack('lite')} disabled={loading}
              className="flex-1 px-3 py-2 rounded-lg text-xs font-medium bg-surface-800/60 border border-surface-700 text-surface-300 hover:text-white hover:border-surface-500 disabled:opacity-50 transition-colors">
              下载轻量包 (Lite)
            </button>
          </div>
          {/* 下载进度 — 精细粒度 */}
          {dlProgress && (
            <div className="p-3 rounded-lg bg-surface-800/60 border border-surface-700 space-y-2">
              {/* Top row: mode + overall count */}
              <div className="flex items-center justify-between text-xs">
                <span className="text-surface-300 font-medium">
                  {dlProgress.mode === 'archive' ? '📦 归档下载' : '📄 文件下载'}
                  {' · '}
                  {dlProgress.completedFiles}/{dlProgress.totalFiles} 文件
                  {dlProgress.totalBytes > 0 && ` (${formatSize(dlProgress.bytesDownloaded)} / ${formatSize(dlProgress.totalBytes)})`}
                </span>
                <span className="text-surface-500 flex items-center gap-2">
                  {dlProgress.speedFormatted || (formatSize(dlProgress.speed || 0) + '/s')}
                  {dlProgress.eta && dlProgress.eta !== '--:--' && (
                    <span className="text-surface-600">剩余 {dlProgress.eta}</span>
                  )}
                </span>
              </div>

              {/* Current file + per-file progress bar */}
              {dlProgress.currentFile && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-surface-500 truncate max-w-[70%]" title={dlProgress.currentFile}>
                      {dlProgress.currentFile}
                    </span>
                    {dlProgress.currentFileTotal > 0 && (
                      <span className="text-surface-600 flex-shrink-0">
                        {formatSize(dlProgress.currentFileBytes)} / {formatSize(dlProgress.currentFileTotal)}
                      </span>
                    )}
                  </div>
                  {dlProgress.currentFileTotal > 0 && (
                    <div className="w-full h-1 rounded-full bg-surface-700 overflow-hidden">
                      <div className="h-full rounded-full bg-amber-500/60 transition-all duration-300"
                        style={{ width: `${Math.min(100, (dlProgress.currentFileBytes / dlProgress.currentFileTotal * 100).toFixed(0))}%` }} />
                    </div>
                  )}
                </div>
              )}

              {/* Overall progress bar */}
              <div className="w-full h-2 rounded-full bg-surface-700 overflow-hidden">
                <div className="h-full rounded-full bg-primary-500 transition-all duration-300"
                  style={{ width: dlProgress.totalBytes > 0
                    ? `${Math.min(100, (dlProgress.bytesDownloaded / dlProgress.totalBytes * 100).toFixed(1))}%`
                    : dlProgress.totalFiles > 0
                      ? `${Math.min(100, (dlProgress.completedFiles / dlProgress.totalFiles * 100).toFixed(0))}%`
                      : '0%' }} />
              </div>

              {/* Bottom row: failures + concurrency + cancel */}
              <div className="flex items-center justify-between text-xs">
                <span className="text-surface-600">
                  {dlProgress.failures > 0 && (
                    <span className="text-red-400/80 mr-3">失败 {dlProgress.failures}</span>
                  )}
                  {dlProgress.concurrency && (
                    <span className="text-surface-600">并发 {dlProgress.concurrency}</span>
                  )}
                </span>
                <button onClick={() => cancelDownload(dlProgress.id)}
                  className="text-red-400 hover:text-red-300 transition-colors flex items-center gap-1">
                  <X className="w-3 h-3" />取消下载
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Baidu Pan recommendation dialog */}
      {baiduDialog && (
        <div className="fixed inset-0 bg-surface-950/60 backdrop-blur-sm flex items-center justify-center z-50" onClick={() => handleBaiduDialogChoice('close')}>
          <div className="bg-surface-800 border border-surface-600 rounded-xl p-6 max-w-sm mx-4 shadow-2xl" onClick={e => e.stopPropagation()}>
            <h3 className="text-sm font-semibold text-white mb-3">下载 {baiduDialog.label}</h3>
            <p className="text-xs text-surface-400 mb-4 leading-relaxed">
              推荐直接从网盘下载完整压缩包，速度更快且支持断点续传。
            </p>
            <div className="flex flex-col gap-2">
              <button onClick={() => handleBaiduDialogChoice('baidu')}
                className="w-full px-4 py-2.5 rounded-lg text-sm font-medium bg-primary-600 hover:bg-primary-500 text-white transition-colors">
                好的，打开网盘链接
              </button>
              <button onClick={() => handleBaiduDialogChoice('continue')}
                className="w-full px-4 py-2 rounded-lg text-xs font-medium bg-surface-700/60 border border-surface-600 text-surface-300 hover:text-white hover:border-surface-500 transition-colors">
                继续使用 CDN 下载
              </button>
              <button onClick={() => handleBaiduDialogChoice('close')}
                className="w-full px-4 py-2 rounded-lg text-xs text-surface-500 hover:text-surface-400 transition-colors">
                取消
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Loading overlay */}
      {loading && (
        <div className="fixed inset-0 bg-surface-950/60 backdrop-blur-sm flex items-center justify-center z-50">
          <div className="text-center">
            <div className="w-10 h-10 mx-auto mb-3 rounded-full border-2 border-primary-500 border-t-transparent animate-spin" />
            <p className="text-sm text-surface-400">处理中...</p>
          </div>
        </div>
      )}

      {/* ── 默认启动页 ── */}
      <div className="bg-surface-900/60 border border-surface-800 rounded-xl p-5 space-y-3">
        <div className="flex items-center gap-3">
          <div className="w-5 h-5 flex items-center justify-center text-surface-400 flex-shrink-0">
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><polygon points="10 8 16 12 10 16 10 8"/></svg>
          </div>
          <div className="flex-1">
            <p className="text-sm font-medium">默认启动页</p>
            <p className="text-xs text-surface-400 mt-0.5">程序启动时自动跳转的目标板块</p>
          </div>
          <select
            value={defaultPage}
            onChange={async (e) => {
              const val = e.target.value
              setDefaultPage(val)
              localStorage.setItem('default_page', val)
              await window.electronAPI?.setUserConfig('defaultPage', val)
              // 通知 App.jsx 更新默认页（通过自定义事件）
              window.dispatchEvent(new CustomEvent('default-page-changed', { detail: val }))
            }}
            className="px-3 py-1.5 rounded-lg text-xs bg-surface-700 border border-surface-600 text-surface-200 outline-none focus:border-primary-500/50 transition-colors cursor-pointer"
          >
            {PAGE_OPTIONS.map(p => (
              <option key={p.path} value={p.path}>{p.label}</option>
            ))}
          </select>
        </div>
      </div>

      {/* ── 清理缓存 ── */}
      <div className="bg-surface-900/60 border border-surface-800 rounded-xl p-5 space-y-3">
        <div className="flex items-center gap-3">
          <Trash2 className="w-5 h-5 text-surface-400 flex-shrink-0" />
          <div className="flex-1">
            <p className="text-sm font-medium">清理缓存</p>
            <p className="text-xs text-surface-400 mt-0.5">当前缓存：{cacheSizeStr}</p>
          </div>
        </div>
        <button
          onClick={async () => {
            if (!confirm(`确定要清理所有缓存数据吗？\n\n当前缓存大小：${cacheSizeStr}\n\n这将清除系统缓存、临时图标备份等非核心数据。`)) return
            try {
              const result = await window.electronAPI?.clearAppCache()
              if (result?.success) {
                setCacheSize(0)
                setCacheSizeStr('0 B')
                const msg = result.targets?.length
                  ? `清理完成，共释放 ${result.deletedSizeFormatted || '0 B'}（${result.targets.join('、')}）`
                  : '暂无需要清理的缓存'
                setMessage({ type: 'success', text: msg })
              } else {
                setMessage({ type: 'error', text: result?.error || '清理失败' })
              }
            } catch (e) {
              setMessage({ type: 'error', text: e.message })
            }
          }}
          className="px-3 py-1.5 rounded-lg text-xs bg-surface-700 hover:bg-surface-600 text-surface-300 transition-colors"
        >
          立即清理
        </button>
      </div>

    </div>
  )
}

// ── Helpers ──
function hexToRgbTuple(hex) {
  const v = parseInt(hex.slice(1), 16)
  return `${(v >> 16) & 255} ${(v >> 8) & 255} ${v & 255}`
}
function rgbTupleToHex(tuple) {
  const [r, g, b] = tuple.split(' ').map(Number)
  return '#' + [r, g, b].map(n => n.toString(16).padStart(2, '0')).join('')
}

// ── App Icon Section ──
function AppIconSection() {
  const [iconSrc, setIconSrc] = useState(() => {
    return localStorage.getItem('app_icon_preview') || null
  })
  const [iconFile, setIconFile] = useState(() => {
    return localStorage.getItem('app_icon') || null
  })
  const [canUndo, setCanUndo] = useState(false)
  const [iconBusy, setIconBusy] = useState(false)

  async function handleExport() {
    const src = iconSrc || './UI_Talent_U_Columbina_02.webp'
    // Get theme gradient colors from icon CSS variables
    const style = getComputedStyle(document.documentElement)
    const fromColor = style.getPropertyValue('--app-icon-from').trim() || '99 102 241'
    const toColor = style.getPropertyValue('--app-icon-to').trim() || '165 180 252'
    const [fr, fg, fb] = fromColor.split(' ').map(Number)
    const [tr, tg, tb] = toColor.split(' ').map(Number)

    // Load image
    const img = new window.Image()
    img.crossOrigin = 'anonymous'
    await new Promise((resolve, reject) => {
      img.onload = resolve
      img.onerror = reject
      img.src = src
    })

    // Draw to canvas
    const size = 256
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d')

    // Rounded rect clip
    const r = size * 0.2
    ctx.beginPath()
    ctx.moveTo(r, 0)
    ctx.lineTo(size - r, 0)
    ctx.quadraticCurveTo(size, 0, size, r)
    ctx.lineTo(size, size - r)
    ctx.quadraticCurveTo(size, size, size - r, size)
    ctx.lineTo(r, size)
    ctx.quadraticCurveTo(0, size, 0, size - r)
    ctx.lineTo(0, r)
    ctx.quadraticCurveTo(0, 0, r, 0)
    ctx.closePath()
    ctx.clip()

    // Gradient background using icon colors
    const grad = ctx.createLinearGradient(0, 0, size, size)
    grad.addColorStop(0, `rgb(${fr},${fg},${fb})`)
    grad.addColorStop(1, `rgb(${tr},${tg},${tb})`)
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, size, size)

    // Icon image
    const pad = size * 0.08
    ctx.drawImage(img, pad, pad, size - pad * 2, size - pad * 2)

    // Export
    if (window.electronAPI?.exportImageFile) {
      canvas.toBlob(async (blob) => {
        if (!blob) return
        const buffer = await blob.arrayBuffer()
        const result = await window.electronAPI.exportImageFile(Array.from(new Uint8Array(buffer)), 'app_icon.png')
        if (result?.success) {
          // Success — no need to alert, user already chose location
        }
      }, 'image/png')
    } else {
      const dataUrl = canvas.toDataURL('image/png')
      const a = document.createElement('a')
      a.href = dataUrl
      a.download = 'app_icon.png'
      a.click()
    }
  }

  async function handleImport() {
    if (!window.electronAPI) return
    const res = await window.electronAPI.importUserImage()
    if (res?.filename) {
      const data = await window.electronAPI.readUserImage(res.filename)
      if (data?.data) {
        setIconSrc(data.data)
        setIconFile(res.filename)
        localStorage.setItem('app_icon', res.filename)
        localStorage.setItem('app_icon_preview', data.data)
        // Persist to DB
        try {
          await window.electronAPI.dbQuery(
            "INSERT OR REPLACE INTO settings (key, value) VALUES ('app_icon', ?)",
            [JSON.stringify(res.filename)]
          )
        } catch (_) {}
        // Notify sidebar
        window.dispatchEvent(new CustomEvent('app-icon-changed'))
      }
    }
  }

  async function handleReset() {
    setIconSrc(null)
    setIconFile(null)
    localStorage.removeItem('app_icon')
    localStorage.removeItem('app_icon_preview')
    try {
      await window.electronAPI?.dbQuery("DELETE FROM settings WHERE key = 'app_icon'")
    } catch (_) {}
    window.dispatchEvent(new CustomEvent('app-icon-changed'))
  }

  async function handleSetAppIcon() {
    if (iconBusy) return
    setIconBusy(true)
    try {
      // 1. 合成图标：渐变背景 + 图标叠加
      const src = iconSrc || './UI_Talent_U_Columbina_02.webp'
      const style = getComputedStyle(document.documentElement)
      const fromColor = style.getPropertyValue('--app-icon-from').trim() || '99 102 241'
      const toColor = style.getPropertyValue('--app-icon-to').trim() || '165 180 252'
      const [fr, fg, fb] = fromColor.split(' ').map(Number)
      const [tr, tg, tb] = toColor.split(' ').map(Number)

      const img = new window.Image()
      img.crossOrigin = 'anonymous'
      await new Promise((resolve, reject) => {
        img.onload = resolve
        img.onerror = reject
        img.src = src
      })

      const size = 256
      const canvas = document.createElement('canvas')
      canvas.width = size
      canvas.height = size
      const ctx = canvas.getContext('2d')

      // Rounded rect clip
      const r = size * 0.2
      ctx.beginPath()
      ctx.moveTo(r, 0)
      ctx.lineTo(size - r, 0)
      ctx.quadraticCurveTo(size, 0, size, r)
      ctx.lineTo(size, size - r)
      ctx.quadraticCurveTo(size, size, size - r, size)
      ctx.lineTo(r, size)
      ctx.quadraticCurveTo(0, size, 0, size - r)
      ctx.lineTo(0, r)
      ctx.quadraticCurveTo(0, 0, r, 0)
      ctx.closePath()
      ctx.clip()

      // Gradient background
      const grad = ctx.createLinearGradient(0, 0, size, size)
      grad.addColorStop(0, `rgb(${fr},${fg},${fb})`)
      grad.addColorStop(1, `rgb(${tr},${tg},${tb})`)
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, size, size)

      // Icon image
      const pad = size * 0.08
      ctx.drawImage(img, pad, pad, size - pad * 2, size - pad * 2)

      // 2. 导出为 PNG data URL
      const pngData = canvas.toDataURL('image/png')

      // 3. 发送到后端
      const result = await window.electronAPI?.setAppIcon(iconFile || null, pngData)
      if (result?.success) {
        setCanUndo(true)
        if (result.deferred) {
          alert('关闭应用后将自动完成图标替换并重启。')
        } else {
          alert('应用图标已更新，部分系统可能需要重启应用才能看到变化。')
        }
      } else {
        alert('设置失败: ' + (result?.error || '未知错误'))
      }
    } catch (e) {
      alert('设置失败: ' + e.message)
    } finally {
      setIconBusy(false)
    }
  }

  async function handleUndoAppIcon() {
    if (!canUndo || iconBusy) return
    setIconBusy(true)
    try {
      const result = await window.electronAPI?.undoAppIcon()
      if (result?.success) {
        setCanUndo(false)
        alert('已撤回图标更改，部分系统可能需要重启应用才能看到变化。')
      } else {
        alert('撤回失败: ' + (result?.error || '未知错误'))
      }
    } catch (e) {
      alert('撤回失败: ' + e.message)
    } finally {
      setIconBusy(false)
    }
  }

  return (
    <div className="bg-surface-900/60 border border-surface-800 rounded-xl p-5 space-y-4">
      <div className="flex items-center gap-3">
        <Image className="w-5 h-5 text-primary-400 flex-shrink-0" />
        <div className="flex-1">
          <p className="text-sm font-medium">应用图标</p>
          <p className="text-xs text-surface-400 mt-0.5">自定义侧边栏的应用图标（白色部分），推荐透明底方形 PNG</p>
        </div>
      </div>
      <div className="flex items-center gap-4">
        {/* Preview */}
        <div className="w-12 h-12 rounded-xl app-icon-bg flex items-center justify-center overflow-hidden flex-shrink-0 shadow-lg">
          <img src={iconSrc || './UI_Talent_U_Columbina_02.webp'} alt="" className="w-full h-full object-cover" />
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleImport}
            className="px-3 py-1.5 rounded-lg text-xs bg-primary-600 hover:bg-primary-500 text-white transition-colors flex items-center gap-1.5"
          >
            <Upload className="w-3.5 h-3.5" />导入图片
          </button>
          <button
            onClick={handleExport}
            className="px-3 py-1.5 rounded-lg text-xs bg-surface-700 hover:bg-surface-600 text-surface-300 transition-colors flex items-center gap-1.5"
            title="导出为带背景的完整图标"
          >
            <Download className="w-3.5 h-3.5" />导出
          </button>
          {iconFile && (
            <button
              onClick={handleReset}
              className="px-3 py-1.5 rounded-lg text-xs bg-surface-700 hover:bg-surface-600 text-surface-300 transition-colors"
            >
              恢复默认
            </button>
          )}
        </div>
      </div>
      {/* 应用/撤回 图标替换按钮 */}
      <div className="flex items-center gap-2 pt-2 border-t border-surface-700">
        <button
          onClick={handleSetAppIcon}
          disabled={iconBusy}
          className="px-3 py-1.5 rounded-lg text-xs bg-primary-600 hover:bg-primary-500 disabled:bg-surface-700 disabled:text-surface-500 text-white transition-colors flex items-center gap-1.5"
        >
          <Upload className="w-3.5 h-3.5" />设置
        </button>
        <button
          onClick={handleUndoAppIcon}
          disabled={!canUndo || iconBusy}
          className="px-3 py-1.5 rounded-lg text-xs bg-surface-700 disabled:text-surface-500 text-surface-300 hover:bg-surface-600 transition-colors disabled:cursor-not-allowed flex items-center gap-1.5"
        >
          <Upload className="w-3.5 h-3.5" />撤回
        </button>
        <span className="text-[10px] text-surface-500">将当前图标设为应用图标（替换 .exe / .app）</span>
        {navigator.platform?.includes('Win') && (
          <span className="text-[10px] text-amber-400 ml-2">Windows 版暂存问题，暂时不可以更换图标，但可以导出喵</span>
        )}
      </div>
    </div>
  )
}

// ── Appearance Module ──────────────────────────────────────────────
function AppearanceModule() {
  const { theme, setTheme, themes, customColors, updateCustomColors, savedThemes, saveNewTheme, renameSavedTheme, editSavedThemeColors, deleteSavedTheme, applySavedTheme } = useTheme()
  const { dbPath, query } = useDb()
  const DEFAULT_VIEWS = { characters: 'gallery', weapons: 'gallery', artifacts: 'gallery', materials: 'gallery', foods: 'gallery', wishes: 'images', perilous: 'card' }
  const [viewDefaults, setViewDefaults] = useState(DEFAULT_VIEWS)
  const [message, setMessage] = useState(null)
  const [saveAsName, setSaveAsName] = useState('')       // 保存方案名称
  const [renameId, setRenameId] = useState(null)          // 正在重命名的方案 ID
  const [renameLabel, setRenameLabel] = useState('')
  const [batchLoading, setBatchLoading] = useState(false)

  // 从 user.json 加载（唯一真相源），dbPath 变化时自动重新加载
  useEffect(() => {
    if (!window.electronAPI) return
    let cancelled = false
    async function load() {
      try {
        // 优先从 user.json 读取
        const uRes = await window.electronAPI.getUserConfig()
        if (uRes?.success && uRes.config?.defaultViewMode) {
          const stored = uRes.config.defaultViewMode
          if (stored && typeof stored === 'object') {
            if (cancelled) return
            const merged = { ...DEFAULT_VIEWS, ...stored }
            setViewDefaults(merged)
            localStorage.setItem('default_view_mode', JSON.stringify(merged))
            return
          }
        }
        // 回退：从 SQLite 读取
        const dbRes = await window.electronAPI.dbQuery("SELECT value FROM settings WHERE key = 'default_view_mode'")
        if (dbRes?.data?.length > 0) {
          try {
            const stored = JSON.parse(dbRes.data[0].value)
            if (stored && typeof stored === 'object') {
              if (cancelled) return
              const merged = { ...DEFAULT_VIEWS, ...stored }
              setViewDefaults(merged)
              localStorage.setItem('default_view_mode', JSON.stringify(merged))
              return
            }
          } catch (_) {}
        }
        // 既无 user.json 也无 SQLite 记录 → 写入默认值，清除旧文件夹残留
        if (cancelled) return
        setViewDefaults(DEFAULT_VIEWS)
        localStorage.setItem('default_view_mode', JSON.stringify(DEFAULT_VIEWS))
        window.electronAPI?.setUserConfig('defaultViewMode', DEFAULT_VIEWS).catch(() => {})
      } catch (_) {}
    }
    load()
    return () => { cancelled = true }
  }, [dbPath])

  function setViewMode(section, mode) {
    const next = { ...viewDefaults, [section]: mode }
    setViewDefaults(next)
    localStorage.setItem('default_view_mode', JSON.stringify(next))
    // Update page state cache so list pages pick up immediately,
    // preserving existing scroll snapshot so returning still lands in the right place.
    const current = loadScrollStateSync(section)
    saveScrollStateSync(section, current?.snapshot || null, { ...(current?.state || {}), viewMode: mode })
    // Persist to DB (SQLite + user.json)
    try {
      window.electronAPI?.dbQuery(
        "INSERT OR REPLACE INTO settings (key, value) VALUES ('default_view_mode', ?)",
        [JSON.stringify(next)]
      )
      window.electronAPI?.setUserConfig('defaultViewMode', next)
    } catch (_) {}
  }

  async function handleBatchOutfit(mode) {
    const label = mode === 'default' ? '默认衣装' : '最右侧衣装'
    if (!confirm(`该操作将改变所有角色的头像选择，是否确认？\n\n将统一设置为：${label}`)) return
    setBatchLoading(true)
    try {
      if (mode === 'default') {
        // 只修改 user.json
        await window.electronAPI?.setUserConfig('outfitSelections', {})
      } else {
        const selections = {}
        const chars = await query("SELECT id FROM characters")
        for (const c of (chars.data || [])) {
          const fits = await query("SELECT id FROM character_outfits WHERE character_id = ? ORDER BY id DESC LIMIT 1", [c.id])
          if (fits.data?.length > 0) {
            selections[c.id] = fits.data[0].id
          }
        }
        await window.electronAPI?.setUserConfig('outfitSelections', selections)
      }
      setMessage({ type: 'success', text: `已将所有角色设置为「${label}」头像，即将刷新...` })
      setTimeout(() => window.location.reload(), 1000)
    } catch (e) {
      setMessage({ type: 'error', text: e.message || '操作失败' })
    } finally {
      setBatchLoading(false)
    }
  }

  const themeList = Object.values(themes)

  const sections = [
    { key: 'characters', label: '角色' },
    { key: 'weapons', label: '武器' },
    { key: 'artifacts', label: '圣遗物' },
    { key: 'materials', label: '背包' },
    { key: 'foods', label: '食物' },
  ]

  return (
    <div className="space-y-6">
      {message && (
        <div className={`p-4 rounded-xl text-sm flex items-center gap-3 animate-fade-in
          ${message.type === 'success'
            ? 'bg-green-500/10 border border-green-500/30 text-green-400'
            : 'bg-red-500/10 border border-red-500/30 text-red-400'
          }`}
        >
          {message.type === 'success' ? <CheckCircle2 className="w-4 h-4 flex-shrink-0" /> : <AlertTriangle className="w-4 h-4 flex-shrink-0" />}
          {message.text}
        </div>
      )}

      {/* ── Color theme ── */}
      <div className="bg-surface-900/60 border border-surface-800 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-3">
          <Sparkles className="w-5 h-5 text-primary-400 flex-shrink-0" />
          <div className="flex-1">
            <p className="text-sm font-medium">颜色主题</p>
            <p className="text-xs text-surface-400 mt-0.5">选择应用的 UI 配色方案</p>
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {themeList.map(t => {
            const isActive = theme === t.id
            return (
              <button
                key={t.id}
                onClick={() => setTheme(t.id)}
                className={`relative p-3 rounded-xl border text-left transition-all duration-200
                  ${isActive
                    ? 'border-primary-500 bg-primary-500/10 ring-1 ring-primary-500/30'
                    : 'border-surface-700 bg-surface-800/40 hover:border-surface-600 hover:bg-surface-800/60'
                  }`}
              >
                {/* Color swatches */}
                <div className="flex gap-1 mb-2">
                  {t.colors.map((c, i) => (
                    <div key={i} className="w-5 h-5 rounded-full border border-white/10 flex-shrink-0" style={{ backgroundColor: c }} />
                  ))}
                </div>
                <p className={`text-sm font-medium ${isActive ? 'text-primary-300' : 'text-surface-200'}`}>{t.label}</p>
                <p className="text-[11px] text-surface-500 mt-0.5">{t.desc}</p>
                {isActive && (
                  <div className="absolute top-2 right-2 w-4 h-4 rounded-full bg-primary-500 flex items-center justify-center">
                    <CheckCircle2 className="w-3 h-3 text-white" />
                  </div>
                )}
              </button>
            )
          })}
        </div>
      </div>

      {/* ── Saved themes ── */}
      {savedThemes.length > 0 && (
        <div className="bg-surface-900/60 border border-surface-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-3">
            <FolderOpen className="w-5 h-5 text-primary-400 flex-shrink-0" />
            <div className="flex-1">
              <p className="text-sm font-medium">已保存的方案</p>
              <p className="text-xs text-surface-400 mt-0.5">点击应用已保存的颜色组合</p>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {savedThemes.map(st => {
              const isActive = theme === 'custom' && Object.entries(st.colors).every(([k, v]) => customColors[k] === v)
              const isRenaming = renameId === st.id
              return (
                <div key={st.id}
                  className={`relative p-3 rounded-xl border text-left transition-all duration-200 group
                    ${isActive
                      ? 'border-primary-500 bg-primary-500/10 ring-1 ring-primary-500/30'
                      : 'border-surface-700 bg-surface-800/40 hover:border-surface-600'
                    }`}
                >
                  {isRenaming ? (
                    <div className="space-y-2" onClick={e => e.stopPropagation()}>
                      <input
                        type="text" value={renameLabel} autoFocus
                        onChange={e => setRenameLabel(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') { renameSavedTheme(st.id, renameLabel); setRenameId(null) }
                          if (e.key === 'Escape') setRenameId(null)
                        }}
                        className="w-full px-2 py-1 text-xs rounded bg-surface-700 border border-surface-600 text-surface-200 outline-none focus:border-primary-500"
                      />
                      <div className="flex gap-1">
                        <button onClick={() => { renameSavedTheme(st.id, renameLabel); setRenameId(null) }} className="text-[10px] px-2 py-0.5 rounded bg-primary-500/20 text-primary-300">确定</button>
                        <button onClick={() => setRenameId(null)} className="text-[10px] px-2 py-0.5 rounded bg-surface-700 text-surface-400">取消</button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <button onClick={() => applySavedTheme(st)} className="w-full text-left">
                        <div className="flex gap-1 mb-2">
                          {Object.values(st.colors).slice(0, 5).map((c, i) => (
                            <div key={i} className="w-5 h-5 rounded-full border border-white/10 flex-shrink-0" style={{ backgroundColor: rgbTupleToHex(c) }} />
                          ))}
                        </div>
                        <p className="text-sm font-medium text-surface-200">{st.label}</p>
                      </button>
                      <div className="absolute top-2 right-2 flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button onClick={e => { e.stopPropagation(); setRenameId(st.id); setRenameLabel(st.label) }} className="p-1 rounded bg-black/40 text-white/60 hover:text-white"><Pencil className="w-3 h-3" /></button>
                        <button onClick={e => { e.stopPropagation(); deleteSavedTheme(st.id) }} className="p-1 rounded bg-black/40 text-white/60 hover:text-red-400"><Trash2 className="w-3 h-3" /></button>
                      </div>
                      {isActive && (
                        <div className="absolute top-2 left-2 w-4 h-4 rounded-full bg-primary-500 flex items-center justify-center">
                          <CheckCircle2 className="w-3 h-3 text-white" />
                        </div>
                      )}
                    </>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* ── Custom theme editor ── */}
      {theme === 'custom' && (
        <div className="bg-surface-900/60 border border-surface-800 rounded-xl p-5 space-y-4 animate-slide-up">
          <div className="flex items-center gap-3">
            <Paintbrush className="w-5 h-5 text-primary-400 flex-shrink-0" />
            <div className="flex-1">
              <p className="text-sm font-medium">自定义配色</p>
              <p className="text-xs text-surface-400 mt-0.5">调整关键颜色，系统自动生成完整调色板</p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {[
              { key: 'c1', label: '主色', desc: '按钮、链接等强调色' },
              { key: 'c2', label: '浅色表面', desc: '浅色元素背景' },
              { key: 'c3', label: '卡片底色', desc: '内容容器背景' },
              { key: 'c4', label: '正文色', desc: '默认文字颜色' },
              { key: 'c5', label: '最深底色', desc: '页面最深背景' },
              { key: 'iconFrom', label: '图标起始色', desc: 'App 图标渐变起始' },
              { key: 'iconTo', label: '图标结束色', desc: 'App 图标渐变结束' },
            ].map(field => {
              const hex = rgbTupleToHex(customColors[field.key] || '128 128 128')
              return (
                <div key={field.key} className="flex items-center gap-3 p-2.5 rounded-lg bg-surface-800/40 border border-surface-700">
                  <ColorPicker
                    value={hex}
                    onChange={col => {
                      const rgb = hexToRgbTuple(col)
                      updateCustomColors({ [field.key]: rgb })
                    }}
                    buttonClassName="w-10 h-10 rounded-lg"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium text-surface-200">{field.label}</p>
                    <p className="text-[10px] text-surface-500">{field.desc}</p>
                  </div>
                </div>
              )
            })}
          </div>
          {/* 保存方案 */}
          <div className="flex items-center gap-2 pt-2 border-t border-surface-700">
            <input
              type="text" value={saveAsName} onChange={e => setSaveAsName(e.target.value)}
              placeholder="方案名称..."
              className="flex-1 px-3 py-1.5 text-xs rounded-lg bg-surface-800 border border-surface-600 text-surface-200 outline-none focus:border-primary-500"
            />
            <button
              onClick={async () => {
                const name = saveAsName.trim()
                if (!name) return
                await saveNewTheme(name, customColors)
                setSaveAsName('')
                setMessage({ type: 'success', text: `已保存方案「${name}」` })
                setTimeout(() => setMessage(null), 2000)
              }}
              disabled={!saveAsName.trim()}
              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-primary-500/20 text-primary-300 hover:bg-primary-500/30 disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex items-center gap-1"
            >
              <Save className="w-3 h-3" />保存方案
            </button>
          </div>
        </div>
      )}

      {/* ── 液态玻璃统一入口（界面 / 终端 / 角色卡） ── */}
      <LiquidGlassSettings />

      {/* ── 应用图标 ── */}
      <AppIconSection />

      {/* ── 衣装批量设置 ── */}
      <div className="bg-surface-900/60 border border-surface-800 rounded-xl p-5 space-y-3">
        <div className="flex items-center gap-3">
          <Shirt className="w-5 h-5 text-primary-400 flex-shrink-0" />
          <div className="flex-1">
            <p className="text-sm font-medium">衣装批量设置</p>
            <p className="text-xs text-surface-400 mt-0.5">一键设置所有角色的头像使用的衣装</p>
          </div>
        </div>
        <div className="flex gap-2">
          <button onClick={() => handleBatchOutfit('default')} disabled={batchLoading}
            className="flex-1 px-4 py-2 rounded-lg text-sm font-medium bg-surface-800/60 border border-surface-700 text-surface-300 hover:text-white hover:border-surface-500 transition-colors disabled:opacity-50">
            默认
          </button>
          <button onClick={() => handleBatchOutfit('last')} disabled={batchLoading}
            className="flex-1 px-4 py-2 rounded-lg text-sm font-medium bg-surface-800/60 border border-surface-700 text-surface-300 hover:text-white hover:border-surface-500 transition-colors disabled:opacity-50">
            衣装
          </button>
        </div>
        {batchLoading && <p className="text-xs text-surface-400 text-center">处理中...</p>}
      </div>


      <CardOpenPanel />

      {/* ── Default view mode ── */}
      <div className="bg-surface-900/60 border border-surface-800 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-3">
          <LayoutGrid className="w-5 h-5 text-primary-400 flex-shrink-0" />
          <div className="flex-1">
            <p className="text-sm font-medium">默认视图模式</p>
            <p className="text-xs text-surface-400 mt-0.5">设置各板块进入时默认显示列表、画廊或其他视图</p>
          </div>
        </div>
        <div className="space-y-3">
          {sections.map(s => (
            <div key={s.key} className="flex items-center justify-between p-3 rounded-lg bg-surface-800/40 border border-surface-700">
              <span className="text-sm text-surface-200">{s.label}</span>
              <div className="flex items-center rounded-lg bg-surface-700 border border-surface-600 p-0.5">
                <button
                  onClick={() => setViewMode(s.key, 'table')}
                  className={`px-3 py-1.5 rounded-md text-xs transition-colors flex items-center gap-1.5
                    ${viewDefaults[s.key] === 'table' ? 'bg-surface-600 text-white' : 'text-surface-400 hover:text-surface-200'}`}
                >
                  <LayoutList className="w-3.5 h-3.5" />列表
                </button>
                <button
                  onClick={() => setViewMode(s.key, 'gallery')}
                  className={`px-3 py-1.5 rounded-md text-xs transition-colors flex items-center gap-1.5
                    ${viewDefaults[s.key] === 'gallery' ? 'bg-surface-600 text-white' : 'text-surface-400 hover:text-surface-200'}`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />画廊
                </button>
                {s.key === 'weapons' && (
                  <button
                    onClick={() => setViewMode(s.key, 'equipment')}
                    className={`px-3 py-1.5 rounded-md text-xs transition-colors flex items-center gap-1.5
                      ${viewDefaults[s.key] === 'equipment' ? 'bg-surface-600 text-white' : 'text-surface-400 hover:text-surface-200'}`}
                  >
                    <Shield className="w-3.5 h-3.5" />装备
                  </button>
                )}
              </div>
            </div>
          ))}
          {/* 幽境危战：卡片 / 缩略图 / 索引（挑战板块自己的三视图） */}
          <div className="flex items-center justify-between p-3 rounded-lg bg-surface-800/40 border border-surface-700">
            <span className="text-sm text-surface-200">幽境危战</span>
            <div className="flex items-center rounded-lg bg-surface-700 border border-surface-600 p-0.5">
              {[['card', '卡片'], ['thumb', '缩略图'], ['index', '索引']].map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={viewDefaults.perilous === value}
                  onClick={() => setViewMode('perilous', value)}
                  className={`px-3 py-1.5 rounded-md text-xs transition-colors
                    ${viewDefaults.perilous === value ? 'bg-surface-600 text-white' : 'text-surface-400 hover:text-surface-200'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {/* 祈愿板块：卡池图 vs 详情（独立于列表/画廊） */}
          <div className="flex items-center justify-between p-3 rounded-lg bg-surface-800/40 border border-surface-700">
            <span className="text-sm text-surface-200">祈愿</span>
            <div className="flex items-center rounded-lg bg-surface-700 border border-surface-600 p-0.5">
              <button
                onClick={() => setViewMode('wishes', 'detail')}
                className={`px-3 py-1.5 rounded-md text-xs transition-colors flex items-center gap-1.5
                  ${viewDefaults.wishes !== 'images' ? 'bg-surface-600 text-white' : 'text-surface-400 hover:text-surface-200'}`}
              >
                <List className="w-3.5 h-3.5" />详情
              </button>
              <button
                onClick={() => setViewMode('wishes', 'images')}
                className={`px-3 py-1.5 rounded-md text-xs transition-colors flex items-center gap-1.5
                  ${viewDefaults.wishes === 'images' ? 'bg-surface-600 text-white' : 'text-surface-400 hover:text-surface-200'}`}
              >
                <Image className="w-3.5 h-3.5" />卡池图
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

// ── Color Presets Module ────────────────────────────────────────────
function ColorPresetsModule() {
  const { importImage, readImage, devMode } = useDb()
  const [elementColors, setElementColors] = useState(PRESET_COLORS.slice(0, 7).map(c => ({ ...c, icon: '' })))
  const [colorSaving, setColorSaving] = useState(false)
  const [iconPreviews, setIconPreviews] = useState({})
  const [message, setMessage] = useState(null)

  // ── 颜色预设状态 ──
  const [presets, setPresets] = useState(() => getColorPresets())
  const [presetEditor, setPresetEditor] = useState(null) // null | { mode:'add' } | { mode:'edit', index }
  const [presetForm, setPresetForm] = useState({ label: '', color: '#ef4444' })
  const [presetSaving, setPresetSaving] = useState(false)

  // ── 字体颜色忽略状态 ──
  const [ignoredFontColors, setIgnoredFontColors] = useState(['#e2e8f0', '#cbd5e1'])
  const [ignoredColorInput, setIgnoredColorInput] = useState('')
  const ignoredColorInputRef = useRef(null)

  useEffect(() => { loadElementColors() }, [])

  // 加载颜色预设 + 监听其他页面修改预设的实时刷新
  useEffect(() => {
    let alive = true
    if (window.electronAPI?.dbQuery) {
      loadColorPresets(window.electronAPI.dbQuery).then(list => { if (alive) setPresets(list) })
    }
    const handler = (e) => setPresets(e.detail || getColorPresets())
    window.addEventListener(COLOR_PRESETS_CHANGED, handler)
    return () => { alive = false; window.removeEventListener(COLOR_PRESETS_CHANGED, handler) }
  }, [])

  // 加载字体颜色忽略配置
  useEffect(() => {
    (async () => {
      try {
        const res = await window.electronAPI?.getUserConfig()
        if (res?.config?.ignoredFontColors && Array.isArray(res.config.ignoredFontColors)) {
          setIgnoredFontColors(res.config.ignoredFontColors)
        }
      } catch (_) {}
    })()
  }, [])

  function addIgnoredColor() {
    const color = ignoredColorInput.trim().toLowerCase()
    if (!color || !/^#[0-9a-f]{3,8}$/i.test(color)) return
    if (ignoredFontColors.includes(color)) {
      setIgnoredColorInput('')
      return
    }
    const next = [...ignoredFontColors, color]
    setIgnoredFontColors(next)
    setIgnoredColorInput('')
    saveIgnoredColors(next)
  }

  function removeIgnoredColor(color) {
    const next = ignoredFontColors.filter(c => c !== color)
    setIgnoredFontColors(next)
    saveIgnoredColors(next)
  }

  async function saveIgnoredColors(colors) {
    try {
      await window.electronAPI?.setUserConfig('ignoredFontColors', colors)
      // 导入 setIgnoredColors 并即时生效
      const { setIgnoredColors } = await import('../utils/colorMarkup')
      setIgnoredColors(colors)
    } catch (_) {}
  }

  // Load icon previews
  useEffect(() => {
    elementColors.forEach(c => {
      if (c.icon && !iconPreviews[c.icon]) {
        readImage(c.icon).then(data => {
          if (data) setIconPreviews(prev => ({ ...prev, [c.icon]: data }))
        })
      }
    })
  }, [elementColors, readImage])

  async function loadElementColors() {
    try {
      const res = await window.electronAPI?.dbQuery("SELECT value FROM settings WHERE key = 'element_colors'")
      if (res?.data?.length > 0) {
        const stored = JSON.parse(res.data[0].value)
        if (Array.isArray(stored) && stored.length === 7) {
          setElementColors(stored.map((c, i) => ({
            label: PRESET_COLORS[i].label,
            color: c.color || PRESET_COLORS[i].color,
            icon: c.icon || ''
          })))
        }
      }
    } catch (_) {}
  }

  async function saveElementColors() {
    setColorSaving(true)
    try {
      const json = JSON.stringify(elementColors.map(c => ({ color: c.color, icon: c.icon || '' })))
      await window.electronAPI?.dbQuery("INSERT OR REPLACE INTO settings (key, value) VALUES ('element_colors', ?)", [json])
      setMessage({ type: 'success', text: '颜色已保存' })
    } catch (e) {
      setMessage({ type: 'error', text: '保存失败: ' + e.message })
    } finally {
      setColorSaving(false)
    }
  }

  function resetElementColors() {
    setElementColors(prev => PRESET_COLORS.slice(0, 7).map((c, i) => ({ ...c, icon: prev[i]?.icon || '' })))
  }

  // ── 颜色预设操作 ──
  const HEX_RE = /^#[0-9a-fA-F]{3,8}$/

  function startAddPreset() {
    setPresetForm({ label: '', color: '#ef4444' })
    setPresetEditor({ mode: 'add' })
  }

  function startEditPreset(index) {
    const p = presets[index]
    if (!p) return
    setPresetForm({ label: p.label, color: p.color })
    setPresetEditor({ mode: 'edit', index })
  }

  function cancelPresetEditor() {
    setPresetEditor(null)
  }

  async function savePreset() {
    const label = presetForm.label.trim()
    let color = presetForm.color.trim()
    if (!label) { setMessage({ type: 'error', text: '请输入预设名称' }); return }
    if (color && !color.startsWith('#')) color = '#' + color
    if (!HEX_RE.test(color)) { setMessage({ type: 'error', text: '请输入合法的 hex 颜色值（如 #ef4444）' }); return }
    if (!window.electronAPI?.dbQuery) return
    setPresetSaving(true)
    try {
      let next
      if (presetEditor?.mode === 'edit') {
        next = presets.map((p, i) => i === presetEditor.index ? { label, color } : p)
      } else {
        next = [...presets, { label, color }]
      }
      await saveColorPresets(window.electronAPI.dbQuery, next)
      setPresets(getColorPresets())
      setPresetEditor(null)
      setMessage({ type: 'success', text: presetEditor?.mode === 'edit' ? '预设已修改' : '预设已添加' })
    } catch (e) {
      setMessage({ type: 'error', text: '保存失败: ' + e.message })
    } finally {
      setPresetSaving(false)
    }
  }

  async function deletePreset(index) {
    if (!window.electronAPI?.dbQuery) return
    const p = presets[index]
    if (!p) return
    if (!window.confirm(`确定删除预设颜色「${p.label}」？\n已使用该颜色的数据不受影响。`)) return
    setPresetSaving(true)
    try {
      const next = presets.filter((_, i) => i !== index)
      await saveColorPresets(window.electronAPI.dbQuery, next)
      setPresets(getColorPresets())
      // 编辑表单 index 同步:正在编辑的被删则关闭,否则后续项前移
      setPresetEditor(prev => {
        if (!prev || prev.mode !== 'edit') return prev
        if (prev.index === index) return null
        if (prev.index > index) return { ...prev, index: prev.index - 1 }
        return prev
      })
      setMessage({ type: 'success', text: '预设已删除' })
    } catch (e) {
      setMessage({ type: 'error', text: '删除失败: ' + e.message })
    } finally {
      setPresetSaving(false)
    }
  }

  async function resetPresets() {
    if (!window.electronAPI?.dbQuery) return
    if (!window.confirm('确定恢复默认预设颜色？\n自定义的预设列表将被覆盖。')) return
    setPresetSaving(true)
    try {
      await resetColorPresets(window.electronAPI.dbQuery)
      setPresets(getColorPresets())
      setPresetEditor(null)
      setMessage({ type: 'success', text: '已恢复默认预设' })
    } catch (e) {
      setMessage({ type: 'error', text: '恢复失败: ' + e.message })
    } finally {
      setPresetSaving(false)
    }
  }

  async function handleImportIcon(idx) {
    const filename = await importImage()
    if (filename) setIcon(idx, filename)
  }

  function setIcon(idx, filename) {
    const next = [...elementColors]
    next[idx] = { ...next[idx], icon: filename }
    setElementColors(next)
  }

  async function handleIconDrop(idx, e) {
    e.preventDefault()
    e.stopPropagation()
    const files = e.dataTransfer?.files
    if (files?.length) {
      for (const file of files) {
        if (file.type.startsWith('image/')) {
          const result = await window.electronAPI?.importImageFile(file.path)
          if (result?.filename) setIcon(idx, result.filename)
          break
        }
      }
    } else {
      // fallback: 从 text/plain 获取文件路径（支持资源面板拖来的文件）
      const text = e.dataTransfer?.getData('text/plain')
      if (text) {
        const result = await window.electronAPI?.importImageFile(text)
        if (result?.filename) setIcon(idx, result.filename)
      }
    }
  }

  return (
    <div className="space-y-6">
      {/* Status / Message */}
      {message && (
        <div className={`p-4 rounded-xl text-sm flex items-center gap-3 animate-fade-in
          ${message.type === 'success'
            ? 'bg-green-500/10 border border-green-500/30 text-green-400'
            : 'bg-red-500/10 border border-red-500/30 text-red-400'
          }`}
        >
          {message.type === 'success'
            ? <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
            : <AlertTriangle className="w-4 h-4 flex-shrink-0" />
          }
          {message.text}
        </div>
      )}

      <div className="bg-surface-900/60 border border-surface-800 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-3">
          <Palette className="w-5 h-5 text-primary-400 flex-shrink-0" />
          <div className="flex-1">
            <p className="text-sm font-medium">颜色</p>
            <p className="text-xs text-surface-400 mt-0.5">自定义元素颜色预设与字体颜色忽略设置</p>
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {elementColors.map((c, i) => (
            <div key={i} className="flex flex-col gap-2 p-3 rounded-lg bg-surface-800/50 border border-surface-700">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => handleImportIcon(i)}
                  onDragOver={(e) => { e.preventDefault(); e.stopPropagation() }}
                  onDragLeave={(e) => { e.preventDefault() }}
                  onDrop={(e) => handleIconDrop(i, e)}
                  className="w-10 h-10 rounded-lg border-2 border-dashed border-surface-500 hover:border-primary-500 flex items-center justify-center flex-shrink-0 overflow-hidden bg-surface-700 transition-colors group/icon"
                  title="点击导入或拖拽图片"
                >
                  {iconPreviews[c.icon] ? (
                    <img src={iconPreviews[c.icon]} alt="" className="w-full h-full object-cover" />
                  ) : c.icon ? (
                    <Upload className="w-4 h-4 text-surface-500" />
                  ) : (
                    <Image className="w-4 h-4 text-surface-500 group-hover/icon:text-primary-400" />
                  )}
                </button>
                <div className="flex-1 min-w-0 flex flex-col justify-center gap-0.5">
                  <ColorPicker
                    value={c.color}
                    onChange={col => {
                      const next = [...elementColors]
                      next[i] = { ...next[i], color: col }
                      setElementColors(next)
                    }}
                    buttonClassName="w-full h-10 rounded"
                  />
                  <span className="text-xs text-surface-300 block text-center">{c.label}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
        <div className="flex items-center gap-2 pt-1">
          <button
            onClick={saveElementColors}
            disabled={colorSaving}
            className="px-4 py-1.5 rounded-lg bg-primary-600 hover:bg-primary-500 text-xs font-medium text-white transition-colors disabled:opacity-50"
          >
            {colorSaving ? '保存中...' : '保存颜色'}
          </button>
          <button
            onClick={resetElementColors}
            className="px-4 py-1.5 rounded-lg bg-surface-700 hover:bg-surface-600 text-xs text-surface-300 transition-colors"
          >
            恢复默认
          </button>
        </div>
      </div>

      {/* ── 颜色预设 ── */}
      <div className="bg-surface-900/60 border border-surface-800 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-3">
          <Paintbrush className="w-5 h-5 text-primary-400 flex-shrink-0" />
          <div className="flex-1">
            <p className="text-sm font-medium">颜色预设</p>
            <p className="text-xs text-surface-400 mt-0.5">通用颜色预设,可用于字体编辑器、地图标点底盘颜色等{devMode ? ' · 开发者模式可增删改' : ''}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2.5">
          {presets.map((p, i) => (
            <div key={i} className="group relative flex flex-col items-center gap-1">
              <div
                onClick={() => devMode && startEditPreset(i)}
                title={devMode ? `「${p.label}」点击编辑` : p.label}
                className={`w-9 h-9 rounded-full border-2 border-surface-600 flex items-center justify-center transition-transform ${devMode ? 'cursor-pointer hover:scale-110' : 'cursor-default'}`}
                style={{ backgroundColor: p.color }}
              />
              {devMode && (
                <button
                  type="button"
                  onClick={() => deletePreset(i)}
                  title="删除预设"
                  className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-surface-700 border border-surface-600 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity hover:bg-red-500/80 hover:border-red-400"
                >
                  <X className="w-2.5 h-2.5 text-surface-200" />
                </button>
              )}
              <span className="text-[10px] text-surface-400 leading-none">{p.label}</span>
            </div>
          ))}
          {presets.length === 0 && (
            <div className="text-xs text-surface-500 py-2">{devMode ? '暂无预设颜色,点击下方「添加预设」创建' : '暂无预设颜色'}</div>
          )}
        </div>
        {/* 添加/编辑表单（开发者模式） */}
        {devMode && presetEditor && (
          <div className="flex flex-wrap items-end gap-2 p-3 rounded-lg bg-surface-800/50 border border-surface-700">
            <div className="flex-1 min-w-[140px]">
              <label className="text-[10px] text-surface-500 block mb-1">名称</label>
              <input
                type="text"
                value={presetForm.label}
                onChange={e => setPresetForm(f => ({ ...f, label: e.target.value }))}
                onKeyDown={e => { if (e.key === 'Enter') savePreset() }}
                placeholder="如 米黄"
                maxLength={20}
                autoFocus
                className="w-full px-3 py-1.5 rounded-lg bg-surface-800/50 border border-surface-700 text-xs text-surface-200 placeholder-surface-500 outline-none focus:border-primary-500 transition-colors"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[10px] text-surface-500">颜色</label>
              <div className="flex items-center gap-2">
                <ColorPicker
                  value={presetForm.color}
                  onChange={col => setPresetForm(f => ({ ...f, color: col }))}
                  buttonClassName="w-8 h-8 rounded-lg"
                />
                <span className="text-xs font-mono text-surface-300">{presetForm.color}</span>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={savePreset}
                disabled={presetSaving}
                className="px-3 py-1.5 rounded-lg bg-primary-600 hover:bg-primary-500 text-xs font-medium text-white transition-colors disabled:opacity-50"
              >
                {presetSaving ? '保存中...' : (presetEditor.mode === 'edit' ? '保存修改' : '添加')}
              </button>
              <button
                onClick={cancelPresetEditor}
                className="px-3 py-1.5 rounded-lg bg-surface-700 hover:bg-surface-600 text-xs text-surface-300 transition-colors"
              >
                取消
              </button>
            </div>
          </div>
        )}
        {devMode && (
          <div className="flex items-center gap-2 pt-1">
            <button
              onClick={startAddPreset}
              className="px-4 py-1.5 rounded-lg bg-surface-700 hover:bg-surface-600 text-xs text-surface-300 transition-colors flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />添加预设
            </button>
            <button
              onClick={resetPresets}
              disabled={presetSaving}
              className="px-4 py-1.5 rounded-lg bg-surface-700 hover:bg-surface-600 text-xs text-surface-300 transition-colors disabled:opacity-50"
            >
              恢复默认
            </button>
          </div>
        )}
        <p className="text-[10px] text-surface-500">预设颜色为全局通用色板,可被字体编辑器、地图标点底盘颜色等使用;删除预设不影响已应用该颜色的数据。</p>
      </div>

      {/* ── 字体颜色忽略设置 ── */}
      <div className="bg-surface-900/60 border border-surface-800 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-3">
          <Type className="w-5 h-5 text-primary-400 flex-shrink-0" />
          <div>
            <p className="text-sm font-medium">字体颜色忽略</p>
            <p className="text-xs text-surface-400 mt-0.5">从外部粘贴文本时自动忽略的字体颜色（添加后文字不再显示为灰色）</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {ignoredFontColors.map((color, i) => (
            <div key={i} className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-surface-800/50 border border-surface-700 text-xs">
              <span className="w-3.5 h-3.5 rounded border border-surface-600 flex-shrink-0" style={{ backgroundColor: color }} />
              <span className="text-surface-300 font-mono">{color}</span>
              <button
                onClick={() => removeIgnoredColor(color)}
                className="ml-0.5 text-surface-500 hover:text-red-400 transition-colors"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={ignoredColorInputRef}
            type="text"
            value={ignoredColorInput}
            onChange={e => setIgnoredColorInput(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') addIgnoredColor() }}
            placeholder="#e2e8f0"
            className="flex-1 px-3 py-1.5 rounded-lg bg-surface-800/50 border border-surface-700 text-xs text-surface-200 placeholder-surface-500 font-mono outline-none focus:border-primary-500 transition-colors"
          />
          <button
            onClick={addIgnoredColor}
            disabled={!ignoredColorInput.trim()}
            className="px-3 py-1.5 rounded-lg bg-surface-700 hover:bg-surface-600 text-xs text-surface-300 transition-colors disabled:opacity-50"
          >
            添加
          </button>
        </div>
        <p className="text-[10px] text-surface-500">输入 hex 颜色值（如 #e2e8f0），不区分大小写</p>
      </div>
    </div>
  )
}

// ── Version Info Module ─────────────────────────────────────────────
function VersionInfoModule() {
  const { devMode } = useDb()
  const [appVersion, setAppVersion] = useState('1.0')
  const [dataVersion, setDataVersion] = useState('')
  const [autoCheck, setAutoCheck] = useState(false)
  const [checkResult, setCheckResult] = useState('')
  const [versionTag, setVersionTag] = useState('')      // '' | 'beta' | 自定义
  const [customTag, setCustomTag] = useState('')
  const [tagMode, setTagMode] = useState('preset')      // 'preset' | 'custom'
  const [tagLoaded, setTagLoaded] = useState(false)      // 是否已从配置加载完毕
  const [changelogOpen, setChangelogOpen] = useState(false)

  useEffect(() => {
    loadVersionInfo()
    loadUpdateSettings()
    loadVersionTag()
  }, [])

  async function loadUpdateSettings() {
    try {
      if (window.electronAPI?.getUpdateAutoCheck) {
        const r = await window.electronAPI.getUpdateAutoCheck()
        if (r?.success) setAutoCheck(r.enabled)
      }
    } catch (_) {}
  }

  async function toggleAutoCheck() {
    const next = !autoCheck
    setAutoCheck(next)
    try {
      await window.electronAPI?.setUpdateAutoCheck(next)
    } catch (_) {}
  }

  async function loadVersionInfo() {
    try {
      if (window.electronAPI?.getAppVersion) {
        const r = await window.electronAPI.getAppVersion()
        if (r?.version) setAppVersion(r.version)
      }
      if (window.electronAPI?.getDataVersion) {
        const r = await window.electronAPI.getDataVersion()
        if (r?.version) setDataVersion(r.version)
      }
    } catch (_) {}
  }

  // 加载持久化的版本标签（从 package.json 读取，属软件自身信息）
  async function loadVersionTag() {
    try {
      if (window.electronAPI?.getAppVersionTag) {
        const r = await window.electronAPI.getAppVersionTag()
        if (r?.success && r.tag) {
          const saved = r.tag
          if (saved === 'beta') {
            setVersionTag('beta')
            setTagMode('preset')
          } else {
            setVersionTag(saved)
            setCustomTag(saved)
            setTagMode('custom')
          }
        }
      }
    } catch (_) {}
    // 标记加载完成（无论成功与否），避免初始空状态高亮"无"
    setTagLoaded(true)
  }

  // 保存版本标签（写入 package.json，属软件自身信息）
  async function saveVersionTag(tag) {
    setVersionTag(tag)
    try {
      if (window.electronAPI?.setAppVersionTag) {
        await window.electronAPI.setAppVersionTag(tag)
      }
    } catch (_) {}
  }

  // 合成显示的版本号
  const displayVersion = versionTag ? `v${appVersion}-${versionTag}` : `v${appVersion}`

  return (
    <div className="space-y-6">
      <div className="bg-surface-900/60 border border-surface-800 rounded-xl p-5 space-y-3">
        <div className="flex items-center gap-3">
          <Info className="w-5 h-5 text-primary-400 flex-shrink-0" />
          <div>
            <p className="text-sm font-medium">软件版本</p>
            <p className="text-xs text-surface-400 mt-0.5">当前运行的 SilverMoon Terminal 版本</p>
          </div>
          <span className="ml-auto text-lg font-bold text-primary-400">{displayVersion}</span>
        </div>

        {/* 版本标签选择 — 仅开发者模式可见，置于软件版本下方 */}
        {devMode && (
          <div className="-mt-1 space-y-2 ml-8">
            <p className="text-[10px] font-medium text-amber-400 uppercase tracking-wider">版本标签（开发者）</p>
            <div className="flex items-center gap-2">
              {[
                { value: '', label: '无' },
                { value: 'beta', label: 'beta (测试版)' },
              ].map(opt => (
                <button
                  key={opt.value}
                  onClick={() => { setTagMode('preset'); saveVersionTag(opt.value) }}
                  className={`px-3 py-1.5 rounded-lg text-xs transition-colors ${
                    tagLoaded && tagMode === 'preset' && versionTag === opt.value
                      ? 'bg-amber-600 text-white'
                      : 'bg-surface-800 border border-surface-600 text-surface-300 hover:bg-surface-700'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
              <button
                onClick={() => { setTagMode('custom'); if (customTag) saveVersionTag(customTag) }}
                className={`px-3 py-1.5 rounded-lg text-xs transition-colors ${
                  tagMode === 'custom'
                    ? 'bg-amber-600 text-white'
                    : 'bg-surface-800 border border-surface-600 text-surface-300 hover:bg-surface-700'
                }`}
              >
                自定义
              </button>
            </div>
            {tagMode === 'custom' && (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={customTag}
                  onChange={e => setCustomTag(e.target.value)}
                  onBlur={() => { if (customTag.trim()) saveVersionTag(customTag.trim()) }}
                  onKeyDown={e => { if (e.key === 'Enter' && customTag.trim()) saveVersionTag(customTag.trim()) }}
                  className="flex-1 px-2 py-1.5 bg-surface-800 border border-surface-600 rounded-lg text-xs text-surface-200 outline-none focus:border-amber-500"
                  placeholder="输入自定义标签"
                />
                <button
                  onClick={() => { if (customTag.trim()) saveVersionTag(customTag.trim()) }}
                  className="px-3 py-1.5 rounded-lg text-xs bg-amber-600 hover:bg-amber-500 text-white transition-colors"
                >
                  应用
                </button>
              </div>
            )}
          </div>
        )}

        <div className="flex items-center gap-3">
          <Database className="w-5 h-5 text-primary-400 flex-shrink-0" />
          <div>
            <p className="text-sm font-medium">数据版本</p>
            <p className="text-xs text-surface-400 mt-0.5">当前游戏数据源（nanoka）版本</p>
          </div>
          <span className="ml-auto text-sm font-semibold text-surface-300">{dataVersion || '读取中…'}</span>
        </div>

        {/* 软件更新 Changelog：内容来自仓库根目录 CHANGELOG.md，应用内不再维护第二份 */}
        <button
          type="button"
          onClick={() => setChangelogOpen(true)}
          className="group flex w-full items-center gap-3 rounded-xl border border-surface-700/70 bg-surface-800/35 p-3 text-left transition-colors hover:border-primary-500/40 hover:bg-primary-500/5"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-500/10 text-primary-300 group-hover:bg-primary-500/15">
            <ScrollText className="h-5 w-5" />
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-medium text-surface-200">软件更新 Changelog</span>
            <span className="mt-0.5 block text-xs text-surface-400">
              从 initial commit 到 {displayVersion} 的全部用户可见改动
            </span>
          </span>
          <ChevronRight className="ml-auto h-4 w-4 shrink-0 text-surface-500 transition-transform group-hover:translate-x-0.5 group-hover:text-primary-400" />
        </button>
        <button onClick={() => window.electronAPI?.openExternal('https://github.com/ParteaDream/SilverMoon-Terminal')}
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs bg-surface-800/60 border border-surface-700 text-surface-300 hover:text-white hover:border-surface-500 transition-colors">
          <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z"/></svg>
          GitHub
        </button>
        <div className="border-t border-surface-700" />
        <div className="flex items-center gap-3">
          <Download className="w-5 h-5 text-amber-400 flex-shrink-0" />
          <div>
            <p className="text-sm font-medium">软件更新</p>
            <p className="text-xs text-surface-400 mt-0.5">应用内自动更新功能不稳定，请手动下载安装</p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <button
              onClick={async () => {
                try {
                  setCheckResult('检查中...')
                  const r = await window.electronAPI?.checkForUpdate()
                  if (r?.success && r.version && r.version !== appVersion) {
                    setCheckResult(`发现新版本 v${r.version}，请前往下方链接下载`)
                  } else if (r?.success) {
                    setCheckResult('当前已是最新版本')
                  } else {
                    setCheckResult(r?.error || '检查失败')
                  }
                } catch (e) {
                  setCheckResult('检查失败: ' + e.message)
                }
              }}
              className="px-3 py-1.5 rounded-lg text-xs bg-surface-700 hover:bg-surface-600 text-surface-300 transition-colors whitespace-nowrap"
            >
              检查更新
            </button>
            {checkResult && (
              <span className="text-[10px] text-surface-400">{checkResult}</span>
            )}
          </div>
        </div>
        <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/20">
          <p className="text-xs text-amber-300 mb-3">⚠️ 自动更新功能异常，请从以下链接下载最新版本后手动覆盖安装</p>
          <div className="flex gap-2">
            <button onClick={() => window.electronAPI?.openExternal('https://pan.baidu.com/s/14n13-syMOyoLeTJnzYJB7Q?pwd=0721')}
              className="flex-1 px-3 py-2 rounded-lg text-xs font-medium bg-blue-500/20 border border-blue-500/30 text-blue-300 hover:bg-blue-500/30 transition-colors">
              百度网盘下载
            </button>
            <button onClick={() => window.electronAPI?.openExternal('https://github.com/ParteaDream/SilverMoon-Terminal/releases')}
              className="flex-1 px-3 py-2 rounded-lg text-xs font-medium bg-surface-700/60 border border-surface-600 text-surface-300 hover:text-white hover:border-surface-500 transition-colors">
              GitHub Releases
            </button>
          </div>
        </div>

        <label className="flex items-center gap-2 cursor-pointer pt-1">
          <span className="text-[10px] text-surface-400">启动时自动检查新版本提醒</span>
          <button onClick={toggleAutoCheck}
            className={`w-8 h-4 rounded-full transition-colors relative ${autoCheck ? 'bg-primary-500' : 'bg-surface-600'}`}>
            <span className={`absolute top-0.5 w-3 h-3 rounded-full bg-white transition-transform ${autoCheck ? 'left-4' : 'left-0.5'}`} />
          </button>
        </label>
        <div className="mt-4 p-3 rounded-lg bg-primary-500/10 border border-primary-500/20">
          <p className="text-xs text-primary-300">
            💡 更新软件后，建议使用通用里的「更新基准数据」，并检查图包更新，从而与最新数据保持同步
          </p>
        </div>
      </div>

      <SoftwareChangelogModal
        open={changelogOpen}
        onClose={() => setChangelogOpen(false)}
        currentVersion={displayVersion}
      />
    </div>
  )
}

// ── Advanced Module ─────────────────────────────────────────────────
function AdvancedModule() {
  const { devMode, toggleDevMode, dualDbMode, toggleDualDbMode, backupDatabase, importDatabase, exportSeed, updateDatabase, initSchema } = useDb()
  const [message, setMessage] = useState(null)
  const [loading, setLoading] = useState(false)
  const [seedVersionModal, setSeedVersionModal] = useState(false)
  const [seedVersionInput, setSeedVersionInput] = useState('')
  const [seedVersionTag, setSeedVersionTag] = useState('')            // '' | 'pre' | 'STD' | 'extra'
  const [isComposing, setIsComposing] = useState(false)
  const [dataTrackingOpen, setDataTrackingOpen] = useState(false)
  // M2：版本导出弹窗焦点管理
  const seedOv = useOverlay({ open: seedVersionModal, onClose: () => setSeedVersionModal(false), label: '输入新的数据版本号' })
  const seedInputRef = useRef(null)

  // M3：iOS 查询版 IPA 生成
  const [ipaInfo, setIpaInfo] = useState(null)
  const [ipaBusy, setIpaBusy] = useState(false)
  const [ipaLog, setIpaLog] = useState([])
  const [ipaMessage, setIpaMessage] = useState(null)
  const ipaLogBoxRef = useRef(null)

  const refreshIpaInfo = async () => {
    try {
      const result = await window.electronAPI?.ipaBuildInfo?.()
      if (result?.success && result.info) {
        setIpaInfo(result.info)
        setIpaBusy(Boolean(result.info.busy))
      }
    } catch (e) {
      setIpaMessage({ type: 'error', text: e.message })
    }
  }

  useEffect(() => {
    const api = window.electronAPI
    if (!api?.ipaBuildInfo) return undefined
    let disposed = false
    refreshIpaInfo()
    const off = api.onIpaBuildProgress?.(event => {
      if (disposed || !event) return
      if (event.type === 'start') {
        setIpaBusy(true)
        setIpaLog([])
        setIpaMessage(null)
        return
      }
      if (event.type === 'log') {
        setIpaLog(prev => [...prev.slice(-199), event])
        return
      }
      if (event.type === 'cancelling') {
        setIpaMessage({ type: 'info', text: '正在取消构建…' })
        return
      }
      if (event.type === 'done') {
        setIpaBusy(false)
        if (event.info) setIpaInfo(event.info)
        if (event.success) {
          setIpaMessage({ type: 'success', text: `IPA 已生成（${formatSize(event.info?.ipaSize)}），可在 Finder 中查看或导出。` })
        } else if (event.cancelled) {
          setIpaMessage({ type: 'info', text: '已取消构建。' })
        } else {
          setIpaMessage({ type: 'error', text: event.error || 'IPA 构建失败，请查看构建日志。' })
        }
      }
    })
    return () => {
      disposed = true
      off?.()
    }
  }, [])

  useEffect(() => {
    if (ipaLogBoxRef.current) ipaLogBoxRef.current.scrollTop = ipaLogBoxRef.current.scrollHeight
  }, [ipaLog.length])

  // Focus input when modal opens (more reliable than autoFocus on Windows)
  useEffect(() => {
    if (seedVersionModal && seedInputRef.current) {
      const timer = setTimeout(() => seedInputRef.current?.focus(), 50)
      return () => clearTimeout(timer)
    }
  }, [seedVersionModal])

  async function handleIpaBuild() {
    if (ipaBusy) return
    setIpaLog([])
    setIpaMessage(null)
    setIpaBusy(true)
    try {
      const result = await window.electronAPI?.ipaBuild?.()
      if (!result?.success) {
        setIpaBusy(false)
        setIpaMessage({ type: 'error', text: result?.error || '无法启动 IPA 构建。' })
      }
    } catch (e) {
      setIpaBusy(false)
      setIpaMessage({ type: 'error', text: e.message })
    }
  }

  async function handleIpaCancel() {
    try {
      const result = await window.electronAPI?.ipaBuildCancel?.()
      if (!result?.success) setIpaMessage({ type: 'error', text: result?.error || '取消失败。' })
    } catch (e) {
      setIpaMessage({ type: 'error', text: e.message })
    }
  }

  async function handleIpaExport() {
    try {
      const result = await window.electronAPI?.ipaExport?.()
      if (result?.success) {
        setIpaMessage({ type: 'success', text: `已导出到 ${result.path}` })
      } else if (result?.message !== '已取消') {
        setIpaMessage({ type: 'error', text: result?.error || '导出失败。' })
      }
    } catch (e) {
      setIpaMessage({ type: 'error', text: e.message })
    }
  }

  async function handleIpaReveal() {
    try {
      const result = await window.electronAPI?.ipaReveal?.()
      if (!result?.success) setIpaMessage({ type: 'error', text: result?.error || '无法打开 Finder。' })
    } catch (e) {
      setIpaMessage({ type: 'error', text: e.message })
    }
  }

  async function handleBackup() {
    setLoading(true)
    setMessage(null)
    try {
      const result = await backupDatabase()
      if (result.success) {
        const count = result.files?.length || 0
        setMessage({ type: 'success', text: `备份完成，共 ${count} 个文件` })
      } else if (result.message === '已取消') {
        // 用户取消，不提示
      } else {
        setMessage({ type: 'error', text: result.error || '备份失败' })
      }
    } catch (e) {
      setMessage({ type: 'error', text: e.message })
    } finally {
      setLoading(false)
    }
  }

  async function handleImport() {
    if (!confirm('导入数据库将替换当前数据，确定要继续吗？')) return
    if (!confirm('再次确认：此操作不可逆，当前数据库将被替换为导入的文件。确定继续？')) return
    setLoading(true)
    setMessage(null)
    try {
      const result = await importDatabase()
      if (result.success) {
        const typeLabel = result.dbType === 'user' ? '用户数据库(user.db)' : '基准数据库(silvermoon_terminal.db)'
        const backupNote = result.backup ? `；导入前数据已自动备份为 ${result.backup}` : ''
        setMessage({ type: 'success', text: `${typeLabel}已导入${backupNote}，即将刷新...` })
        setTimeout(() => window.location.reload(), 800)
      } else if (result.message === '已取消') {
        // 用户取消
      } else {
        setMessage({ type: 'error', text: result.error || '导入失败' })
      }
    } catch (e) {
      setMessage({ type: 'error', text: e.message })
    } finally {
      setLoading(false)
    }
  }

  async function handleExportSeed() {
    if (!confirm('更新种子数据将根据当前数据库内容重新生成 seed.sql 文件，确定要继续吗？')) return
    setSeedVersionModal(true)
  }

  async function doExportSeed() {
    const base = seedVersionInput.trim()
    if (!base) return
    // 根据标签合成完整版本号：7.0.1-pre 或 7.0.1
    const fullVersion = seedVersionTag ? `${base}-${seedVersionTag}` : base
    setSeedVersionModal(false)
    setLoading(true)
    setMessage(null)
    try {
      const result = await window.electronAPI?.exportSeed(fullVersion)
      if (result?.success) {
        setMessage({ type: 'success', text: result.output || '种子数据已更新' })
      } else {
        setMessage({ type: 'error', text: result?.error || '更新失败' })
      }
    } catch (e) {
      setMessage({ type: 'error', text: e.message })
    } finally {
      setLoading(false)
    }
  }

  async function handleReinit() {
    if (!confirm('确定要重新初始化数据库吗？\n\n此操作将删除 silvermoon_terminal.db 和 user.db 两个数据库文件，然后重新创建基准数据库。所有用户修改的数据将丢失！')) return
    setLoading(true)
    setMessage(null)
    try {
      const result = await initSchema()
      if (result.success) {
        setMessage({ type: 'success', text: result.message || '数据库已重新初始化' })
        setTimeout(() => window.location.reload(), 800)
      } else if (result.error) {
        setMessage({ type: 'error', text: result.error })
      }
    } catch (e) {
      setMessage({ type: 'error', text: e.message })
    } finally {
      setLoading(false)
    }
  }

  const ipaStatus = ipaBusy
    ? { label: '构建中', cls: 'border-primary-500/40 bg-primary-500/10 text-primary-300' }
    : ipaInfo?.ipaExists
      ? { label: '已有产物', cls: 'border-green-500/30 bg-green-500/10 text-green-400' }
      : ipaInfo?.canBuild
        ? { label: '可构建', cls: 'border-surface-600 bg-surface-800 text-surface-300' }
        : { label: '不可用', cls: 'border-amber-500/30 bg-amber-500/10 text-amber-400' }

  return (
    <div className="space-y-6">
      {/* Status / Message */}
      {message && (
        <div className={`p-4 rounded-xl text-sm flex items-center gap-3 animate-fade-in
          ${message.type === 'success'
            ? 'bg-green-500/10 border border-green-500/30 text-green-400'
            : 'bg-red-500/10 border border-red-500/30 text-red-400'
          }`}
        >
          {message.type === 'success'
            ? <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
            : <AlertTriangle className="w-4 h-4 flex-shrink-0" />
          }
          {message.text}
        </div>
      )}

      {/* Developer Mode Toggle */}
      <div className="bg-surface-900/60 border border-surface-800 rounded-xl p-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <ShieldAlert className="w-5 h-5 text-amber-400 flex-shrink-0" />
            <div>
              <p className="text-sm font-medium">开发者模式</p>
              <p className="text-xs text-surface-400 mt-0.5">开启后将解锁开发者功能（如数据清空等危险操作）</p>
            </div>
          </div>
          <label className="relative inline-flex items-center cursor-pointer flex-shrink-0">
            <input
              type="checkbox"
              checked={devMode}
              onChange={toggleDevMode}
              className="sr-only peer"
            />
            <div className="w-10 h-5 bg-surface-600 peer-checked:bg-amber-500 rounded-full transition-colors
              after:content-[''] after:absolute after:top-0.5 after:left-0.5
              after:bg-white after:rounded-full after:h-4 after:w-4
              after:transition-transform peer-checked:after:translate-x-[18px]"
            />
          </label>
        </div>
      </div>

      {/* Dual DB Mode Toggle */}
      <div className="bg-surface-900/60 border border-surface-800 rounded-xl p-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Database className="w-5 h-5 text-primary-400 flex-shrink-0" />
            <div>
              <p className="text-sm font-medium">双数据库模式</p>
              <p className="text-xs text-surface-400 mt-0.5">开启后非开发者模式的修改保存到 user.db 并合并读取；关闭后只读写基准库</p>
            </div>
          </div>
          <label className="relative inline-flex items-center cursor-pointer flex-shrink-0">
            <input
              type="checkbox"
              checked={dualDbMode}
              onChange={toggleDualDbMode}
              className="sr-only peer"
            />
            <div className="w-10 h-5 bg-surface-600 peer-checked:bg-primary-500 rounded-full transition-colors
              after:content-[''] after:absolute after:top-0.5 after:left-0.5
              after:bg-white after:rounded-full after:h-4 after:w-4
              after:transition-transform peer-checked:after:translate-x-[18px]"
            />
          </label>
        </div>
      </div>

      {/* 数据追踪 */}
      <div className="bg-surface-900/60 border border-surface-800 rounded-xl p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Activity className="w-5 h-5 text-primary-400 flex-shrink-0" />
            <div>
              <p className="text-sm font-medium">数据追踪</p>
              <p className="text-xs text-surface-400 mt-0.5">
                一键检查角色、武器、剧情、卡池等数据源是否有新内容；只读检测，不修改数据
              </p>
            </div>
          </div>
          <button
            onClick={() => setDataTrackingOpen(true)}
            className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-primary-600
              hover:bg-primary-500 text-white text-sm font-medium transition-colors flex-shrink-0"
          >
            <Activity className="w-4 h-4" />
            打开数据追踪
          </button>
        </div>
      </div>

      <DataTrackingPanel isOpen={dataTrackingOpen} onClose={() => setDataTrackingOpen(false)} />

      {/* iOS 查询版 IPA */}
      {window.electronAPI?.ipaBuildInfo && (
        <div className="bg-surface-900/60 border border-surface-800 rounded-xl p-5 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-primary-500/10 flex items-center justify-center flex-shrink-0">
              <Smartphone className="w-5 h-5 text-primary-400" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <p className="text-sm font-medium">iOS 查询版 IPA</p>
                <span className={`text-[10px] px-2 py-0.5 rounded-full border ${ipaStatus.cls}`}>
                  {ipaStatus.label}
                </span>
              </div>
              <p className="text-xs text-surface-400 mt-0.5">
                将移动端查询版打包为未签名 IPA，包含全部查询板块与本地图包。需要 macOS + Xcode，通常 1–3 分钟。
              </p>
              {ipaInfo?.ipaExists ? (
                <p className="text-[11px] text-surface-500 mt-1">
                  当前产物 {formatSize(ipaInfo.ipaSize)}
                  {ipaInfo.ipaModified ? ` · ${new Date(ipaInfo.ipaModified).toLocaleString('zh-CN')}` : ''}
                </p>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleIpaBuild}
              disabled={ipaBusy || !ipaInfo?.canBuild}
              className="flex items-center gap-2 px-4 py-2 rounded-lg bg-primary-600 hover:bg-primary-500
                text-white text-sm font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {ipaBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
              {ipaBusy ? '生成中…' : '生成 IPA'}
            </button>
            {ipaBusy && (
              <button
                onClick={handleIpaCancel}
                className="flex items-center gap-2 px-4 py-2 rounded-lg bg-surface-800 border border-surface-600
                  hover:bg-red-500/10 hover:border-red-500/30 text-surface-200 text-sm transition-colors"
              >
                <Square className="w-4 h-4" />
                取消
              </button>
            )}
            <button
              onClick={handleIpaExport}
              disabled={ipaBusy || !ipaInfo?.ipaExists}
              className="flex items-center gap-2 px-4 py-2 rounded-lg bg-surface-800 border border-surface-600
                hover:bg-surface-700 text-surface-200 text-sm transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Package className="w-4 h-4" />
              导出 IPA…
            </button>
            <button
              onClick={handleIpaReveal}
              disabled={!ipaInfo?.ipaExists}
              className="flex items-center gap-2 px-4 py-2 rounded-lg bg-surface-800 border border-surface-600
                hover:bg-surface-700 text-surface-200 text-sm transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <FolderOpen className="w-4 h-4" />
              在 Finder 中显示
            </button>
            <button
              onClick={refreshIpaInfo}
              disabled={ipaBusy}
              title="刷新状态"
              className="flex items-center justify-center w-9 h-9 rounded-lg bg-surface-800 border border-surface-600
                hover:bg-surface-700 text-surface-300 transition-colors disabled:opacity-40"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>

          {ipaInfo?.reason && (
            <p className="text-xs text-amber-400/90 bg-amber-500/5 border border-amber-500/20 rounded-lg px-3 py-2">
              {ipaInfo.reason}
            </p>
          )}

          {ipaMessage && (
            <p className={`text-xs rounded-lg px-3 py-2 border ${
              ipaMessage.type === 'success'
                ? 'text-green-400 bg-green-500/5 border-green-500/20'
                : ipaMessage.type === 'info'
                  ? 'text-primary-300 bg-primary-500/5 border-primary-500/20'
                  : 'text-red-400 bg-red-500/5 border-red-500/20'
            }`}>
              {ipaMessage.text}
            </p>
          )}

          {ipaLog.length > 0 && (
            <pre
              ref={ipaLogBoxRef}
              className="max-h-44 overflow-auto rounded-lg bg-surface-950/70 border border-surface-800 p-3
                text-[11px] leading-relaxed text-surface-300 whitespace-pre-wrap font-mono"
            >
              {ipaLog.map((line, index) => (
                <div key={index} className={line.stream === 'err' ? 'text-red-400' : ''}>{line.text}</div>
              ))}
            </pre>
          )}

          <p className="text-[11px] text-surface-500">
            生成的 IPA 使用 ad-hoc 签名，不能直接安装到 iPhone；请用 Sideloadly / AltStore 重签，或在 Xcode 中选择自己的 Team 运行。
          </p>
        </div>
      )}

      {/* Database Operations */}
      <div className="bg-surface-900/60 border border-surface-800 rounded-xl p-5 space-y-3">
        <div className="flex items-center gap-3 mb-2">
          <Database className="w-5 h-5 text-primary-400 flex-shrink-0" />
          <div>
            <p className="text-sm font-medium">数据库操作</p>
            <p className="text-xs text-surface-400 mt-0.5">备份、导入与种子数据管理</p>
          </div>
        </div>

        <div className="grid gap-3">
          {/* Backup */}
          <button
            onClick={handleBackup}
            disabled={loading}
            className="flex items-center gap-3 px-5 py-4 rounded-xl border border-surface-700
              bg-surface-900/60 hover:bg-surface-800/60 hover:border-surface-600
              transition-all duration-200 text-left group disabled:opacity-50"
          >
            <div className="w-10 h-10 rounded-lg bg-green-500/10 flex items-center justify-center
              group-hover:bg-green-500/20 transition-colors">
              <Download className="w-5 h-5 text-green-400" />
            </div>
            <div className="flex-1">
              <p className="text-sm font-medium">备份数据库</p>
              <p className="text-xs text-surface-400 mt-0.5">同时备份基准数据库(silvermoon_terminal.db)和用户数据库(user.db)</p>
            </div>
          </button>

          {/* Import */}
          <button
            onClick={handleImport}
            disabled={loading}
            className="flex items-center gap-3 px-5 py-4 rounded-xl border border-surface-700
              bg-surface-900/60 hover:bg-surface-800/60 hover:border-surface-600
              transition-all duration-200 text-left group disabled:opacity-50"
          >
            <div className="w-10 h-10 rounded-lg bg-red-500/10 flex items-center justify-center
              group-hover:bg-red-500/20 transition-colors">
              <UploadIcon className="w-5 h-5 text-red-400" />
            </div>
            <div className="flex-1">
              <p className="text-sm font-medium">导入数据库</p>
              <p className="text-xs text-surface-400 mt-0.5">选择基准库或用户库 .db 文件导入（需要二次确认）</p>
            </div>
          </button>

          {/* Update Seed */}
          <button
            onClick={handleExportSeed}
            disabled={loading}
            className="flex items-center gap-3 px-5 py-4 rounded-xl border border-surface-700
              bg-surface-900/60 hover:bg-surface-800/60 hover:border-surface-600
              transition-all duration-200 text-left group disabled:opacity-50"
          >
            <div className="w-10 h-10 rounded-lg bg-primary-500/10 flex items-center justify-center
              group-hover:bg-primary-500/20 transition-colors">
              <FileCode className="w-5 h-5 text-primary-400" />
            </div>
            <div className="flex-1">
              <p className="text-sm font-medium">更新种子数据</p>
              <p className="text-xs text-surface-400 mt-0.5">根据当前数据库内容更新 seed.sql 种子文件</p>
            </div>
          </button>

          {/* Reinitialize (full reset) */}
          <button
            onClick={handleReinit}
            disabled={loading}
            className="flex items-center gap-3 px-5 py-4 rounded-xl border border-red-500/20
              bg-red-500/5 hover:bg-red-500/10 hover:border-red-500/30
              transition-all duration-200 text-left group disabled:opacity-50"
          >
            <div className="w-10 h-10 rounded-lg bg-red-500/10 flex items-center justify-center
              group-hover:bg-red-500/20 transition-colors">
              <AlertTriangle className="w-5 h-5 text-red-400" />
            </div>
            <div className="flex-1">
              <p className="text-sm font-medium text-red-400">重新初始化数据库</p>
              <p className="text-xs text-surface-400 mt-0.5">
                删除所有数据并重新创建，此操作不可逆
              </p>
            </div>
          </button>
        </div>
      </div>

      {/* 数据版本输入弹窗 — 通过 Portal 渲染到 body 避免 Windows 下 DOM 层级干扰 */}
      {seedVersionModal && createPortal(
        <div data-overlay ref={seedOv.overlayRef} {...seedOv.overlayProps} className="fixed inset-0 bg-surface-950/60 flex items-center justify-center" style={{ zIndex: 9999 }} onClick={() => setSeedVersionModal(false)}>
          <div
            className="bg-surface-900 border border-surface-700 rounded-xl p-6 w-80 shadow-2xl"
            style={{ WebkitAppRegion: 'no-drag' }}
            onClick={e => e.stopPropagation()}
            onMouseDown={e => {
              // Windows frameless Electron: mousedown may be consumed by drag regions,
              // explicitly focus the input when clicking anywhere inside the dialog
              e.stopPropagation()
              if (seedInputRef.current && document.activeElement !== seedInputRef.current) {
                e.preventDefault()
                seedInputRef.current.focus()
              }
            }}
          >
            <p className="text-sm font-medium mb-3">输入新的数据版本号</p>
            <input
              ref={seedInputRef}
              type="text" value={seedVersionInput}
              onChange={e => { if (!isComposing) setSeedVersionInput(e.target.value) }}
              onCompositionStart={() => setIsComposing(true)}
              onCompositionEnd={e => { setIsComposing(false); setSeedVersionInput(e.target.value) }}
              onBlur={() => setIsComposing(false)}  /* 修复：切换输入法等导致 isComposing 卡住 */
              onKeyDown={e => { if (e.key === 'Enter') doExportSeed() }}
              spellCheck={false}
              className="w-full px-3 py-2 bg-surface-800 border border-surface-600 rounded-lg text-sm text-surface-200 outline-none focus:border-primary-500 mb-3"
              placeholder="例如: 7.0.1"
            />

            {/* 版本标签选择 */}
            <p className="text-xs text-surface-400 mb-2">版本标签（可选）</p>
            <div className="flex gap-2 mb-3">
              {[
                { value: '', label: '无' },
                { value: 'pre', label: 'pre (预发布)' },
                { value: 'STD', label: 'STD (标准版)' },
                { value: 'extra', label: 'extra (扩展)' },
              ].map(opt => (
                <button
                  key={opt.value}
                  onClick={() => setSeedVersionTag(opt.value)}
                  className={`px-3 py-1.5 rounded-lg text-xs transition-colors ${
                    seedVersionTag === opt.value
                      ? 'bg-primary-600 text-white'
                      : 'bg-surface-800 border border-surface-600 text-surface-300 hover:bg-surface-700'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* 版本预览 */}
            <div className="px-3 py-2 bg-surface-800/60 rounded-lg mb-4">
              <span className="text-[10px] text-surface-500">预览：</span>
              <span className="text-sm font-mono text-primary-400 ml-1">
                {seedVersionInput.trim()
                  ? seedVersionTag
                    ? `${seedVersionInput.trim()}-${seedVersionTag}`
                    : seedVersionInput.trim()
                  : '—'}
              </span>
            </div>

            <div className="flex justify-end gap-2">
              <button onClick={() => setSeedVersionModal(false)}
                className="px-4 py-1.5 rounded-lg text-xs bg-surface-700 hover:bg-surface-600 text-surface-300 transition-colors">取消</button>
              <button onClick={doExportSeed}
                className="px-4 py-1.5 rounded-lg text-xs bg-primary-600 hover:bg-primary-500 text-white transition-colors">确定</button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Loading overlay */}
      {loading && (
        <div className="fixed inset-0 bg-surface-950/60 backdrop-blur-sm flex items-center justify-center z-50">
          <div className="text-center">
            <div className="w-10 h-10 mx-auto mb-3 rounded-full border-2 border-primary-500 border-t-transparent animate-spin" />
            <p className="text-sm text-surface-400">处理中...</p>
          </div>
        </div>
      )}
    </div>
  )
}

// ── Main Settings Page ──────────────────────────────────────────────
export default function SettingsPage() {
  const [searchParams] = useSearchParams()
  // ── 滚动位置记忆 ──
  // 设置页没有条目锚点，用像素位置 + 收敛循环（模块内容是异步渲染的，
  // 旧实现"高度够大就滚一次"会停在半路）。
  const { readSaved, restore, shouldRestore } = useScrollMemory('settings')
  const [activeModule, setActiveModule] = useState(() => {
    // Check URL query param for initial module selection
    const moduleParam = searchParams.get('module')
    if (moduleParam && MODULES.some(m => m.key === moduleParam)) return moduleParam
    // 会话内导航返回时，从 localStorage 恢复上次的模块
    try {
      if (peekScrollRestore()) {
        const saved = localStorage.getItem('settings_active_module')
        if (saved && MODULES.some(m => m.key === saved)) return saved
      }
    } catch (_) {}
    // 应用启动首次打开，默认通用
    return 'general'
  })

  // 持久化当前模块选择（会话内记住，重启时不读取）
  useEffect(() => { try { localStorage.setItem('settings_active_module', activeModule) } catch (_) {} }, [activeModule])

  // 已经在设置页时从全局搜索跳到另一个模块（只改 query，不重新挂载）：
  // 上面的 useState 只读一次初始值，这里跟随 module 参数变化。
  const moduleParam = searchParams.get('module')
  useEffect(() => {
    if (!moduleParam) return
    if (!MODULES.some(m => m.key === moduleParam)) return
    setActiveModule(moduleParam)
    // 从全局搜索跳到另一个模块时回到页顶，避免落在上一模块的滚动位置中间
    const main = getScroller()
    if (main) main.scrollTop = 0
  }, [moduleParam])

  // ── 挂载：返回则恢复滚动位置，从侧栏进入则置顶 ──
  useEffect(() => {
    if (!shouldRestore()) {
      const main = getScroller()
      if (main) main.scrollTop = 0
      return undefined
    }
    let cancelled = false
    ;(async () => {
      // 让模块内容先渲染出来，再校正位置（restore 内部逐帧重试到收敛）
      await new Promise(r => requestAnimationFrame(r))
      if (cancelled) return
      await restore(readSaved()?.snapshot)
    })()
    return () => { cancelled = true }
  }, [])

  const panelMap = {
    general: GeneralModule,
    appearance: AppearanceModule,
    'color-presets': ColorPresetsModule,
    version: VersionInfoModule,
    advanced: AdvancedModule,
  }
  const ActivePanel = panelMap[activeModule]
  const activeMeta = MODULES.find(m => m.key === activeModule)

  return (
    <div className="flex h-full animate-fade-in">
      {/* ── Left: Module List ── */}
      <aside data-help-target="settings-modules" className="w-56 flex-shrink-0 border-r border-surface-800 bg-surface-950/50 p-4 space-y-1">
        <h2 className="text-xs font-semibold text-surface-500 uppercase tracking-wider mb-3 px-2">
          设置
        </h2>
        {MODULES.map(m => {
          const Icon = m.icon
          const isActive = m.key === activeModule
          return (
            <button
              key={m.key}
              onClick={() => setActiveModule(m.key)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-left transition-all duration-150 group
                ${isActive
                  ? 'bg-primary-500/10 border border-primary-500/20 text-primary-300'
                  : 'border border-transparent text-surface-400 hover:text-surface-200 hover:bg-surface-800/60'
                }`}
            >
              <Icon className={`w-4 h-4 flex-shrink-0 ${isActive ? 'text-primary-400' : ''}`} />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium">{m.label}</p>
                <p className="text-[11px] text-surface-500 truncate">{m.desc}</p>
              </div>
              {isActive && <ChevronRight className="w-4 h-4 text-primary-400 flex-shrink-0" />}
            </button>
          )
        })}
      </aside>

      {/* ── Right: Module Panel ── */}
      <main className="flex-1 min-w-0 overflow-y-auto p-8">
        {/* Module header */}
        <div className="mb-6">
          <h1 className="text-xl font-bold tracking-tight flex items-center gap-2.5">
            {activeMeta && <activeMeta.icon className="w-6 h-6 text-primary-400" />}
            {activeMeta?.label}
          </h1>
          <p className="text-surface-400 text-sm mt-1 ml-8.5">{activeMeta?.desc}</p>
        </div>

        <ActivePanel />
      </main>
    </div>
  )
}
