import { useState, useCallback, useEffect, useRef } from 'react'
import {
  Hourglass, ArrowLeft, Upload, Database,
  ChevronRight, CheckCircle, Loader2, ShieldCheck,
} from 'lucide-react'
// 差异算法（含对比范围 TABLES）都在纯逻辑模块里 —— 见 utils/hourglassDiff.mjs
import {
  TABLE_SPECS, compareDatabases, firstTabWithDiff,
  formatPath, isSimple, stripFormatTags, JSON_STRING_FIELDS,
} from '../utils/hourglassDiff.mjs'
import {
  wordDiff, mergeSkillTableDiffs, compareSkillRows, safeParse, isSkillTable,
} from '../utils/hourglassText.mjs'
import { InlineDiffText } from './hourglass/DiffText.jsx'
import { SkillTableReadonly } from './hourglass/SkillTable.jsx'
import PageCompareView from './hourglass/PageCompareView.jsx'

// ═══════════════════════════════════════
// 差异渲染工具（纯算法部分见 utils/hourglassDiff.mjs）
// ═══════════════════════════════════════

/** 技能倍率表格差异（优先从 diff 子项的值中提取数据） */
function SkillTableDiffView({ diff, extData, curData, itemId, side }) {
  // 1) 从 diff.subDiffs 的值中提取完整 skill_table JSON
  let skillTableObj = null
  for (const sd of (diff.subDiffs || [])) {
    const val = side === 'old' ? sd.oldVal : sd.newVal
    // 尝试解析为完整表格
    const parsed = safeParse(val)
    if (parsed && Array.isArray(parsed.rows)) {
      skillTableObj = parsed
      break
    }
    // 若 val 是字符串且不含 rows，可能只是个单元格值，跳过
  }

  // 2) 从关联表获取天赋名称（仅用于显示标题）
  const skillMatch = diff.path.match(/\.skills\[(\d+)\]/)
  const skillIdx = skillMatch ? parseInt(skillMatch[1]) : -1
  const getTalent = (data, idx) => {
    const talents = (data?.character_talents || [])
      .filter(r => r.character_id == itemId)
      .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0))
    return talents[idx] || null
  }

  // 3) fallback：如果 diff 值中找不到完整表格，尝试从数据库获取
  if (!skillTableObj) {
    const t = getTalent(side === 'old' ? extData : curData, skillIdx)
    const st = safeParse(t?.skill_table)
    if (st && Array.isArray(st.rows)) skillTableObj = st
  }

  // 获取两个数据库中的天赋记录（需在 displayRows 前声明）
  const extTalent = getTalent(extData, skillIdx)
  const curTalent = getTalent(curData, skillIdx)
  const extSK = safeParse(extTalent?.skill_table)
  const curSK = safeParse(curTalent?.skill_table)
  const extRows = (extSK?.rows || [])
  const curRows = (curSK?.rows || [])

  const talentName = (side === 'old' ? extTalent : curTalent)?.name_zh || ''
  // 使用当前 side 对应的 rows 渲染
  const displayRows = side === 'old' ? extRows : curRows
  if (!displayRows.length) return null

  // 4) 计算变化的单元格、行状态、标签变化
  let changedCells, rowStatus, labelChanged
  // 判断 subDiffs 中是否有细粒度的 rows[N] 路径
  const hasGranularDiffs = diff.subDiffs?.some(sd => /rows\[\d+\]/.test(sd.path))
  if (hasGranularDiffs) {
    // 细粒度差异：从 subDiffs 逐条提取
    changedCells = new Set()
    rowStatus = new Map()
    labelChanged = new Set()
    for (const sd of (diff.subDiffs || [])) {
      const cellMatch = sd.path.match(/rows\[(\d+)\]\.values\[(\d+)\]/)
      if (cellMatch) {
        changedCells.add(`${cellMatch[1]}-${cellMatch[2]}`)
      } else {
        const rowMatch = sd.path.match(/rows\[(\d+)\]/)
        if (rowMatch) {
          for (let ci = 0; ci < Math.max(extRows[rowMatch[1]]?.values?.length || 0, curRows[rowMatch[1]]?.values?.length || 0); ci++) {
            changedCells.add(`${rowMatch[1]}-${ci}`)
          }
          rowStatus.set(parseInt(rowMatch[1]), 'modified')
        }
      }
    }
  } else {
    // 整体变化：全面对比两个 rows 数组
    const result = compareSkillRows(extRows, curRows)
    changedCells = result.changedCells
    rowStatus = result.rowStatus
    labelChanged = result.labelChanged
  }

  const maxLevels = Math.max(
    ...extRows.map(r => (r.values || []).length),
    ...curRows.map(r => (r.values || []).length),
    1
  )
  const cellColor = side === 'old' ? 'text-red-300/80' : 'text-green-300/80'
  const bgColor = side === 'old' ? 'bg-red-950/30' : 'bg-green-950/30'

  return (
    <div className="mt-1">
      {talentName && (
        <p className="text-[10px] text-surface-400 mb-1 font-medium">{talentName}</p>
      )}
      <div className="overflow-x-auto rounded border border-white/5">
        <table className="text-[10px] border-collapse w-full min-w-[200px]">
          <thead>
            <tr className="bg-surface-700/40">
              <th className="sticky left-0 py-1 px-2 text-left font-medium border border-surface-700 whitespace-nowrap bg-surface-800 z-[5]"
                style={{ boxShadow: '2px 0 4px rgba(0,0,0,0.4)' }}></th>
              {Array.from({ length: maxLevels }, (_, i) => (
                <th key={i} className={`py-1 px-1.5 text-center font-medium border border-surface-700 whitespace-nowrap ${side === 'old' ? 'text-red-400/60' : 'text-green-400/60'}`}>
                  Lv.{i + 1}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {displayRows.map((row, ri) => {
              const status = rowStatus?.get(ri)
              const isRemoved = status === 'removed'
              const isAdded = status === 'added'
              const isModified = status === 'modified'

              // 行级别样式
              let rowTrClass = ''
              if (isRemoved) rowTrClass = 'border-red-500/40 bg-red-950/40'
              else if (isAdded) rowTrClass = 'border-green-500/40 bg-green-950/40'
              else if (isModified) rowTrClass = side === 'old' ? 'border-red-500/30 bg-red-950/20' : 'border-green-500/30 bg-green-950/20'

              // label 单元格样式
              let labelTdClass = 'sticky left-0 py-1 px-2 border border-surface-700 font-medium whitespace-nowrap z-[5]'
              if (isRemoved) labelTdClass += ' text-red-300 bg-red-950/50'
              else if (isAdded) labelTdClass += ' text-green-300 bg-green-950/50'
              else if (isModified) labelTdClass += side === 'old' ? ' text-red-300 bg-red-950/40' : ' text-green-300 bg-green-950/40'
              else labelTdClass += ' text-surface-300 bg-surface-900'

              return (
                <tr key={ri} className={rowTrClass}>
                  <td className={`${labelTdClass}${labelChanged?.has(ri) ? (side === 'old' ? ' ring-2 ring-inset ring-red-400/60' : ' ring-2 ring-inset ring-amber-400/60') : ''}`}
                    style={{ boxShadow: '2px 0 4px rgba(0,0,0,0.4)' }}>
                    {row.label}
                  </td>
                  {Array.from({ length: maxLevels }, (_, ci) => {
                    const v = row.values?.[ci]
                    const changed = changedCells?.has(`${ri}-${ci}`)
                    const displayVal = (v === undefined || v === null) ? '—' : String(v)
                    return (
                      <td key={ci} className={`px-1.5 py-1 text-center border border-surface-700 whitespace-nowrap ${cellColor} ${bgColor} ${
                        changed ? (side === 'old' ? 'ring-2 ring-inset ring-red-400/60 bg-red-500/20' : 'ring-2 ring-inset ring-green-400/60 bg-green-500/20') : ''
                      }`}>
                        {displayVal}
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
// ═══════════════════════════════════════
// 主组件
// ═══════════════════════════════════════
export default function HourglassApp() {
  const [view, setView] = useState('home')        // home | result | detail
  const [resultTab, setResultTab] = useState('characters') // 对比结果当前分类 Tab（提升到父级，跨详情页保持）
  const [extDbName, setExtDbName] = useState('')   // 导入文件名
  const [extData, setExtData] = useState(null)      // 导入的数据库数据
  const [curData, setCurData] = useState(null)      // 当前数据库数据
  const [loading, setLoading] = useState(false)
  const [diffResult, setDiffResult] = useState(null) // 对比结果
  const [selectedItem, setSelectedItem] = useState(null) // 选中的差异条目
  const [dragOver, setDragOver] = useState(false)
  const dropRef = useRef(null)

  // 执行对比
  const runComparison = useCallback(async () => {
    if (!extData) return
    setLoading(true)
    try {
      // 读取当前基准库数据
      const cur = await window.electronAPI?.hourglassReadCurrentDb()
      if (!cur) { setLoading(false); return }

      setCurData(cur)

      // 对比主表 + 关联表：范围与算法都在 utils/hourglassDiff.mjs 的 TABLE_SPECS 里
      // （角色/武器/圣遗物 + 幽境危战及其 BOSS 子表）
      const result = compareDatabases(extData, cur)
      setDiffResult(result)
      // 默认 Tab：第一个有差异的分类（只有幽境危战有差异时不必再手点一下）
      setResultTab(firstTabWithDiff(result))
      setView('result')
    } catch (e) {
      console.error('[Hourglass] comparison error:', e)
    }
    setLoading(false)
  }, [extData])

  // extData 更新后自动执行对比
  useEffect(() => {
    if (extData) {
      runComparison()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [extData])

  // 导入数据库：通过对话框
  const handleImport = useCallback(async () => {
    try {
      const data = await window.electronAPI?.hourglassSelectAndReadDb()
      if (!data) return
      setExtData(data)
      setExtDbName('导入数据库')
    } catch (e) {
      console.error('[Hourglass] import error:', e)
    }
  }, [])

  // 导入数据库：通过拖拽
  const handleDrop = useCallback(async (e) => {
    e.preventDefault()
    e.stopPropagation()
    setDragOver(false)
    const file = e.dataTransfer?.files?.[0]
    let filePath = file?.path || e.dataTransfer?.getData('text/plain') || null
    if (!filePath) return
    // 只接受 .db 文件
    if (!filePath.endsWith('.db') && !filePath.endsWith('.sqlite')) return
    try {
      const data = await window.electronAPI?.hourglassReadExternalDb(filePath)
      if (!data) return
      const name = filePath.split('/').pop() || filePath.split('\\').pop() || '导入数据库'
      setExtData(data)
      setExtDbName(name)
    } catch (e) {
      console.error('[Hourglass] drop error:', e)
    }
  }, [])

  const handleDragOver = useCallback((e) => {
    e.preventDefault()
    e.stopPropagation()
    setDragOver(true)
  }, [])

  const handleDragLeave = useCallback((e) => {
    e.preventDefault()
    e.stopPropagation()
    setDragOver(false)
  }, [])

  // 进入详情
  const handleSelectItem = useCallback((table, item) => {
    setResultTab(table) // 记录从哪个分类进入，返回时回到该分类
    setSelectedItem({ table, ...item })
    setView('detail')
  }, [])

  // 返回
  const handleBack = useCallback(() => {
    if (view === 'detail') { setView('result'); setSelectedItem(null) }
    else if (view === 'result') { setView('home'); setDiffResult(null); setExtData(null); setCurData(null) }
  }, [view])

  if (view === 'detail' && selectedItem) {
    return (
      <DetailView
        item={selectedItem}
        extData={extData}
        curData={curData}
        extDbName={extDbName}
        onBack={handleBack}
      />
    )
  }

  if (view === 'result' && diffResult) {
    return (
      <ResultView
        diffResult={diffResult}
        extDbName={extDbName}
        activeTab={resultTab}
        onTabChange={setResultTab}
        onSelectItem={handleSelectItem}
        onBack={handleBack}
        onReimport={handleImport}
        loading={loading}
      />
    )
  }

  // 首页
  return (
    <div className="flex h-full flex-col bg-surface-950">
      <header className="flex shrink-0 items-center gap-2.5 border-b border-white/[0.06] px-5 py-3">
        <Hourglass className="h-4 w-4 text-indigo-300" />
        <h1 className="text-[12px] font-semibold text-surface-100">时之沙</h1>
        <span className="text-[10px] text-surface-600">基准库对比</span>
        <span className="ml-auto flex items-center gap-1.5 text-[9px] text-surface-500">
          <ShieldCheck className="h-3 w-3 text-emerald-400/70" />
          只读 · 不修改基准库
        </span>
      </header>

      <div className="flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto flex min-h-full w-full max-w-[520px] flex-col items-center justify-center">
          <div className="flex items-center gap-2 text-[10px]">
            <span className="h-1.5 w-1.5 rounded-full bg-violet-400" />
            <span className="text-surface-300">导入库</span>
            <span className="text-surface-600">外部 .db</span>
          </div>

          {/* 沙漏：上方倒入导入库，下方沉淀为当前基准库 */}
          <svg
            viewBox="0 0 300 380"
            role="img"
            aria-label="沙漏：上方是导入库，下方是当前基准库"
            className="mt-1.5 h-[300px] w-auto shrink-0"
          >
            <defs>
              <linearGradient id="hg-frame" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#52525b" />
                <stop offset="50%" stopColor="#27272a" />
                <stop offset="100%" stopColor="#3f3f46" />
              </linearGradient>
              <linearGradient id="hg-sand-top" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#c4b5fd" />
                <stop offset="100%" stopColor="#6d28d9" />
              </linearGradient>
              <linearGradient id="hg-sand-bottom" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#fcd34d" />
                <stop offset="100%" stopColor="#b45309" />
              </linearGradient>
              <linearGradient id="hg-stream" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#a78bfa" />
                <stop offset="100%" stopColor="#f59e0b" />
              </linearGradient>
              <linearGradient id="hg-glass" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0.10" />
                <stop offset="55%" stopColor="#ffffff" stopOpacity="0.02" />
                <stop offset="100%" stopColor="#ffffff" stopOpacity="0.07" />
              </linearGradient>
              <clipPath id="hg-upper">
                <path d="M78 40 C78 114 128 134 150 186 C172 134 222 114 222 40 Z" />
              </clipPath>
              <clipPath id="hg-lower">
                <path d="M78 340 C78 266 128 246 150 194 C172 246 222 266 222 340 Z" />
              </clipPath>
            </defs>

            <ellipse cx="150" cy="360" rx="90" ry="7" fill="#000000" opacity="0.4" />

            <path d="M78 40 C78 114 128 134 150 186 C172 134 222 114 222 40 Z" fill="url(#hg-glass)" stroke="rgba(255,255,255,0.18)" strokeWidth="1.5" />
            <path d="M78 340 C78 266 128 246 150 194 C172 246 222 266 222 340 Z" fill="url(#hg-glass)" stroke="rgba(255,255,255,0.18)" strokeWidth="1.5" />

            <g clipPath="url(#hg-upper)">
              <rect x="70" y="86" width="160" height="108" fill="url(#hg-sand-top)" opacity="0.9" />
              <ellipse cx="150" cy="88" rx="82" ry="8" fill="#ede9fe" opacity="0.45" />
            </g>
            <g clipPath="url(#hg-lower)">
              <rect x="70" y="316" width="160" height="28" fill="url(#hg-sand-bottom)" opacity="0.85" />
              <path d="M88 340 Q150 250 212 340 Z" fill="url(#hg-sand-bottom)" opacity="0.92" />
            </g>

            <path d="M150 190 L150 252" stroke="url(#hg-stream)" strokeWidth="2.5" strokeLinecap="round" opacity="0.35" />
            {loading && (
              <>
                <circle cx="150" cy="194" r="2.4" fill="#c4b5fd">
                  <animate attributeName="cy" values="194;336" dur="1.5s" repeatCount="indefinite" />
                  <animate attributeName="opacity" values="0.9;0" dur="1.5s" repeatCount="indefinite" />
                </circle>
                <circle cx="150" cy="194" r="2" fill="#fbbf24">
                  <animate attributeName="cy" values="194;336" dur="1.5s" begin="0.5s" repeatCount="indefinite" />
                  <animate attributeName="opacity" values="0.9;0" dur="1.5s" begin="0.5s" repeatCount="indefinite" />
                </circle>
                <circle cx="150" cy="194" r="2.2" fill="#a78bfa">
                  <animate attributeName="cy" values="194;336" dur="1.5s" begin="1s" repeatCount="indefinite" />
                  <animate attributeName="opacity" values="0.9;0" dur="1.5s" begin="1s" repeatCount="indefinite" />
                </circle>
              </>
            )}

            <path d="M96 62 C96 112 126 134 141 166" fill="none" stroke="#ffffff" strokeOpacity="0.16" strokeWidth="3" strokeLinecap="round" />
            <path d="M204 62 C204 112 174 134 159 166" fill="none" stroke="#ffffff" strokeOpacity="0.06" strokeWidth="2" strokeLinecap="round" />

            <rect x="50" y="12" width="200" height="20" rx="9" fill="url(#hg-frame)" stroke="rgba(255,255,255,0.14)" strokeWidth="1" />
            <rect x="50" y="348" width="200" height="20" rx="9" fill="url(#hg-frame)" stroke="rgba(255,255,255,0.14)" strokeWidth="1" />
            <rect x="52" y="30" width="9" height="320" rx="4.5" fill="url(#hg-frame)" stroke="rgba(255,255,255,0.10)" strokeWidth="1" />
            <rect x="239" y="30" width="9" height="320" rx="4.5" fill="url(#hg-frame)" stroke="rgba(255,255,255,0.10)" strokeWidth="1" />
            <circle cx="62" cy="22" r="2.5" fill="#a1a1aa" opacity="0.45" />
            <circle cx="238" cy="22" r="2.5" fill="#a1a1aa" opacity="0.45" />
            <circle cx="62" cy="358" r="2.5" fill="#a1a1aa" opacity="0.45" />
            <circle cx="238" cy="358" r="2.5" fill="#a1a1aa" opacity="0.45" />
          </svg>

          <div className="mt-1.5 flex items-center gap-2 text-[10px]">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
            <span className="text-surface-300">当前基准库</span>
            <span className="text-surface-600">只读</span>
          </div>

          <button
            ref={dropRef}
            data-hourglass-drop
            type="button"
            onClick={handleImport}
            disabled={loading}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className={`mt-7 flex w-full items-center gap-3 rounded-xl border px-4 py-3.5 text-left transition-colors disabled:cursor-wait ${
              dragOver
                ? 'border-indigo-400/70 bg-indigo-500/[0.08]'
                : 'border-white/[0.12] bg-white/[0.02] hover:border-indigo-400/40 hover:bg-white/[0.04]'
            }`}
          >
            <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${dragOver ? 'border-indigo-400/30 bg-indigo-500/15' : 'border-white/[0.08] bg-white/[0.03]'}`}>
              {loading
                ? <Loader2 className="h-4 w-4 animate-spin text-indigo-300" />
                : <Upload className={`h-4 w-4 ${dragOver ? 'text-indigo-200' : 'text-surface-400'}`} />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[11px] font-medium text-surface-200">
                {loading ? '正在读取并对比…' : dragOver ? '松开开始对比' : '拖入 .db 文件，或点击选择'}
              </span>
              <span className="mt-0.5 block text-[9px] text-surface-500">支持 .db / .sqlite · 只读取，不写入基准库</span>
            </span>
            {!loading && <ChevronRight className="h-4 w-4 shrink-0 text-surface-600" />}
          </button>

          <div className="mt-2.5 flex w-full items-center gap-1.5 px-1 text-[9px] text-surface-500">
            <span className="h-1 w-1 rounded-full bg-emerald-400/80" />
            <span>当前基准库正在使用</span>
            <span className="rounded border border-emerald-400/20 px-1 py-px text-[8px] text-emerald-300/80">只读</span>
            <span className="ml-auto hidden text-surface-600 sm:inline">角色 · 武器 · 圣遗物 · 幽境危战</span>
          </div>

          <p className="mt-6 max-w-[430px] text-center text-[9px] leading-relaxed text-surface-600">
            只对比两边共有的条目，缺项留空；导入后可并排查看两个版本的页面，差异逐处定位。
          </p>
        </div>
      </div>
    </div>
  )
}

// ═══════════════════════════════════════
// 条目缩略图（从数据库图片加载）
// ═══════════════════════════════════════
function ItemThumb({ imageFile, fallback, className }) {
  const [src, setSrc] = useState(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    if (!imageFile) { setError(true); return }
    let cancelled = false
    setError(false)
    setSrc(null)
    window.electronAPI?.readImage(imageFile).then(res => {
      if (!cancelled && res?.data) setSrc(res.data)
      else if (!cancelled) setError(true)
    }).catch(() => { if (!cancelled) setError(true) })
    return () => { cancelled = true }
  }, [imageFile])

  if (error || !imageFile) {
    return (
      <div className={`${className} bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center`}>
        {fallback || <Database className="w-4 h-4 text-indigo-400" />}
      </div>
    )
  }

  if (!src) {
    return <div className={`${className} bg-surface-700/50 animate-pulse`} />
  }

  return <img src={src} alt="" className={`${className} object-cover`} />
}

// ═══════════════════════════════════════
// 差异列表视图
// ═══════════════════════════════════════
function ResultView({ diffResult, extDbName, activeTab, onTabChange, onSelectItem, onBack, onReimport, loading }) {
  // 分类与对比范围同源：TABLE_SPECS 里有什么就显示什么（图标只属于界面）
  const TAB_ICONS = { characters: '🎭', weapons: '⚔️', artifacts: '💎', perilous_trail: '⚡' }
  const tabs = TABLE_SPECS.map(spec => ({
    key: spec.key, label: spec.label, icon: TAB_ICONS[spec.key] || '📄',
  }))
  const currentTab = diffResult[activeTab]

  return (
    <div className="h-full flex flex-col bg-gradient-to-br from-indigo-950/40 via-surface-950 to-violet-950/40">
      {/* 头部 */}
      <div className="flex items-center gap-3 px-5 py-3 border-b border-white/5 shrink-0">
        <button onClick={onBack} className="p-1 rounded-md text-surface-400 hover:text-white hover:bg-white/10 transition-colors">
          <ArrowLeft className="w-4 h-4" />
        </button>
        <div className="flex-1">
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            <Hourglass className="w-4 h-4 text-indigo-400" />
            对比结果
          </h2>
          <p className="text-[10px] text-surface-500 mt-0.5">
            {extDbName} ↔ 当前基准库
          </p>
        </div>
        <button
          onClick={onReimport}
          disabled={loading}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30
                     border border-indigo-500/30 text-indigo-300 text-xs font-medium transition-colors
                     disabled:opacity-50"
        >
          <Upload className="w-3 h-3" />
          重新导入
        </button>
      </div>

      {/* Tab 栏 */}
      <div className="flex gap-1 px-4 py-2 border-b border-white/5 shrink-0">
        {tabs.map(tab => {
          const info = diffResult[tab.key]
          const count = info?.total || 0
          return (
            <button
              key={tab.key}
              data-hourglass-tab={tab.key}
              onClick={() => onTabChange(tab.key)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                activeTab === tab.key
                  ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30'
                  : 'text-surface-400 hover:text-surface-200 hover:bg-white/5 border border-transparent'
              }`}
            >
              <span>{tab.icon}</span>
              {tab.label}
              {count > 0 && (
                <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                  activeTab === tab.key ? 'bg-indigo-500/30 text-indigo-300' : 'bg-surface-700 text-surface-400'
                }`}>
                  {count}
                </span>
              )}
            </button>
          )
        })}
      </div>

      {/* 列表 */}
      <div className="flex-1 overflow-auto p-4">
        {!currentTab || currentTab.items.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-surface-500">
            <CheckCircle className="w-12 h-12 mb-3 text-green-500/50" />
            <p className="text-sm text-green-400/70">完全一致</p>
            <p className="text-[11px] mt-1 opacity-60">该类别下没有发现差异</p>
          </div>
        ) : (
          <div className="grid gap-2">
            {currentTab.items.map(item => (
              <button
                key={item.id}
                data-hourglass-item={item.id}
                onClick={() => onSelectItem(activeTab, item)}
                className="w-full text-left p-3.5 rounded-xl bg-surface-800/50 border border-white/5
                           hover:bg-surface-800 hover:border-indigo-500/20 transition-all group"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3 min-w-0">
                    <ItemThumb
                      imageFile={item.imageFile}
                      className="w-8 h-8 rounded-lg shrink-0"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-surface-200 truncate">{item.name || item.id}</p>
                      <p className="text-[11px] text-surface-500 mt-0.5">{item.count} 处差异</p>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-surface-500 group-hover:text-indigo-400 transition-colors shrink-0 ml-2" />
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

// ═══════════════════════════════════════
// 详情视图（左右对比）
// ═══════════════════════════════════════
function DetailView({ item, extData, curData, extDbName, onBack }) {
  const leftScrollRef = useRef(null)
  const rightScrollRef = useRef(null)
  const alignMouseDown = useRef({ x: 0, y: 0 })
  const [hoveredDiffIndex, setHoveredDiffIndex] = useState(null)
  // 页面视图是默认视图：同一条目的两版页面并排，字段差异视图保留给逐字段核对
  const [mode, setMode] = useState('page')

  const handleAlignMouseDown = useCallback((e) => {
    alignMouseDown.current = { x: e.clientX, y: e.clientY }
  }, [])

  const handleAlignClick = useCallback((e, sourceRef, targetRef) => {
    // 鼠标按下到松开移动超过 3px → 拖选文本，不触发对齐
    const dx = Math.abs(e.clientX - alignMouseDown.current.x)
    const dy = Math.abs(e.clientY - alignMouseDown.current.y)
    if (dx > 3 || dy > 3) return

    const idx = e.currentTarget.getAttribute('data-diff-index')
    if (idx == null || !sourceRef.current || !targetRef.current) return

    const sourceCard = sourceRef.current.querySelector(`[data-diff-index="${idx}"]`)
    const targetCard = targetRef.current.querySelector(`[data-diff-index="${idx}"]`)
    if (!sourceCard || !targetCard) return

    // 源卡片在可视区内的偏移 = 卡片 offsetTop - 源容器当前 scrollTop
    const sourceVisualTop = sourceCard.offsetTop - sourceRef.current.scrollTop
    // 目标卡片在目标容器内的绝对位置
    const targetAbsoluteTop = targetCard.offsetTop
    // 目标容器需要滚动到的位置，使得目标卡片的视觉偏移 = 源卡片视觉偏移
    const targetScroll = targetAbsoluteTop - sourceVisualTop

    targetRef.current.scrollTo({ top: Math.max(0, targetScroll), behavior: 'smooth' })
  }, [])

  const diffs = item.diffs || []
  // 归并 skill_table 子差异为表格差异
  const mergedDiffs = mergeSkillTableDiffs(diffs)
  // 预处理：对每对字符串计算词级差异，过滤 strip 后无差异的项
  const processedDiffs = mergedDiffs
    .map(d => {
      if (d.__tableDiff) return d
      // JSON 字符串字段跳过 stripFormatTags，直接使用原始值
      const leafField = d.path.split('.').pop()
      const rawOld = d.oldVal
      const rawNew = d.newVal
      const oldStr = JSON_STRING_FIELDS.has(leafField) ? rawOld : (typeof rawOld === 'string' ? stripFormatTags(rawOld) : rawOld)
      const newStr = JSON_STRING_FIELDS.has(leafField) ? rawNew : (typeof rawNew === 'string' ? stripFormatTags(rawNew) : rawNew)
      const inlineDiff = (typeof oldStr === 'string' && typeof newStr === 'string')
        ? wordDiff(oldStr, newStr)
        : null
      return { ...d, oldStr, newStr, inlineDiff }
    })
    .filter(d => {
      if (d.__tableDiff) return d.subDiffs && d.subDiffs.length > 0
      return d.oldStr !== d.newStr
    })

  return (
    <div className="h-full flex flex-col bg-gradient-to-br from-indigo-950/40 via-surface-950 to-violet-950/40">
      {/* 头部 */}
      <div className="flex items-center gap-3 px-5 py-3 border-b border-white/5 shrink-0">
        <button onClick={onBack} className="p-1 rounded-md text-surface-400 hover:text-white hover:bg-white/10 transition-colors">
          <ArrowLeft className="w-4 h-4" />
        </button>
        <div className="flex-1 min-w-0">
          <h2 className="text-sm font-semibold text-white truncate">{item.name || item.id}</h2>
          <p className="text-[10px] text-surface-500">{item.count} 处差异</p>
        </div>
        <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-surface-800/70 border border-white/5 shrink-0">
          {[
            { key: 'page', label: '页面视图' },
            { key: 'fields', label: '字段差异' },
          ].map(tab => (
            <button
              key={tab.key}
              data-hourglass-mode={tab.key}
              onClick={() => setMode(tab.key)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                mode === tab.key
                  ? 'bg-indigo-500/25 text-indigo-200'
                  : 'text-surface-400 hover:text-surface-200 hover:bg-white/5'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {mode === 'page' ? (
        <PageCompareView
          table={item.table}
          itemId={item.id}
          itemName={item.name || item.id}
          extData={extData}
          curData={curData}
          extDbName={extDbName}
        />
      ) : (
      /* 左右对比主体（字段差异） */
      <div className="flex-1 flex min-h-0">
        {/* 左列：导入数据库 */}
        <div className="flex-1 flex flex-col min-w-0 border-r border-white/5">
          <div className="px-4 py-2 bg-indigo-500/10 border-b border-white/5 shrink-0">
            <p className="text-[11px] font-medium text-indigo-300 truncate flex items-center gap-1.5">
              <Database className="w-3 h-3" />
              {extDbName || '导入库'}
            </p>
          </div>
          <div ref={leftScrollRef} className="flex-1 overflow-auto p-3 space-y-2">
            {processedDiffs.map((diff, i) => (
              <div
                key={i}
                data-diff-index={i}
                data-hourglass-diff={i}
                data-hourglass-side="old"
                onClick={(e) => handleAlignClick(e, leftScrollRef, rightScrollRef)}
                onMouseDown={handleAlignMouseDown}
                onMouseEnter={() => setHoveredDiffIndex(i)}
                onMouseLeave={() => setHoveredDiffIndex(null)}
                className={`rounded-lg bg-surface-800/30 border p-2.5 cursor-default transition-all ${
                  hoveredDiffIndex === i
                    ? 'border-indigo-400/50 ring-1 ring-indigo-400/40'
                    : 'border-white/5'
                }`}
              >
                <p className="text-[10px] text-red-400/70 font-mono mb-1 break-all">{formatPath(diff.path)}</p>
                {diff.__tableDiff ? (
                  <SkillTableDiffView
                    diff={diff}
                    extData={extData}
                    curData={curData}
                    itemId={item.id}
                    side="old"
                  />
                ) : (
                <div className="bg-red-950/30 rounded px-2 py-1.5">
                  {isSimple(diff.oldVal) ? (
                    <InlineDiffText text={stripFormatTags(diff.oldVal)} side="old" inlineDiff={diff.inlineDiff} />
                  ) : isSkillTable(diff.oldVal) ? (
                    <SkillTableReadonly data={diff.oldVal} side="old" />
                  ) : (
                    <pre className="text-[10px] text-red-300/80 overflow-x-auto">{JSON.stringify(diff.oldVal, null, 1)}</pre>
                  )}
                </div>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* 右列：当前基准库 */}
        <div className="flex-1 flex flex-col min-w-0">
          <div className="px-4 py-2 bg-amber-500/10 border-b border-white/5 shrink-0">
            <p className="text-[11px] font-medium text-amber-300 truncate flex items-center gap-1.5">
              <Database className="w-3 h-3" />
              当前基准库
            </p>
          </div>
          <div ref={rightScrollRef} className="flex-1 overflow-auto p-3 space-y-2">
            {processedDiffs.map((diff, i) => (
              <div
                key={i}
                data-diff-index={i}
                data-hourglass-diff={i}
                data-hourglass-side="new"
                onClick={(e) => handleAlignClick(e, rightScrollRef, leftScrollRef)}
                onMouseDown={handleAlignMouseDown}
                onMouseEnter={() => setHoveredDiffIndex(i)}
                onMouseLeave={() => setHoveredDiffIndex(null)}
                className={`rounded-lg bg-surface-800/30 border p-2.5 cursor-default transition-all ${
                  hoveredDiffIndex === i
                    ? 'border-indigo-400/50 ring-1 ring-indigo-400/40'
                    : 'border-white/5'
                }`}
              >
                <p className="text-[10px] text-green-400/70 font-mono mb-1 break-all">{formatPath(diff.path)}</p>
                {diff.__tableDiff ? (
                  <SkillTableDiffView
                    diff={diff}
                    extData={extData}
                    curData={curData}
                    itemId={item.id}
                    side="new"
                  />
                ) : (
                <div className="bg-green-950/30 rounded px-2 py-1.5">
                  {isSimple(diff.newVal) ? (
                    <InlineDiffText text={stripFormatTags(diff.newVal)} side="new" inlineDiff={diff.inlineDiff} />
                  ) : isSkillTable(diff.newVal) ? (
                    <SkillTableReadonly data={diff.newVal} side="new" />
                  ) : (
                    <pre className="text-[10px] text-green-300/80 overflow-x-auto">{JSON.stringify(diff.newVal, null, 1)}</pre>
                  )}
                </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
      )}
    </div>
  )
}
