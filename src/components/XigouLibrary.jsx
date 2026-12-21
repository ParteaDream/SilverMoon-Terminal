import { useState, useEffect, useCallback, useRef } from 'react'
import {
  FolderOpen, Search, RefreshCw, Loader2, Image as ImageIcon, FileText,
  Music, Box, Sparkles, Type, Layers, Package, ExternalLink, Grid3x3, List,
} from 'lucide-react'

/**
 * 析构万理 —— 资源库。
 *
 * 全量解包 2000 个资源包会产生十万量级的文件，因此索引留在主进程里，
 * 这里只拿「当前页 + 统计」。搜索与筛选都走主进程的 queryLibrary，
 * 而不是把整个列表拉进渲染进程再过滤 —— 后者在十万条时会把界面卡死。
 *
 * 搜索做了 250ms 防抖：每次输入都发一次 IPC 会让快速打字时结果乱序返回。
 */

/** 大类 → 展示信息。顺序即筛选栏顺序。 */
const KINDS = [
  { id: 'image', label: '图片', icon: ImageIcon },
  { id: 'text', label: '文本', icon: FileText },
  { id: 'audio', label: '音频', icon: Music },
  { id: 'model', label: '模型', icon: Box },
  { id: 'anim', label: '动画', icon: Sparkles },
  { id: 'font', label: '字体', icon: Type },
  { id: 'material', label: '材质', icon: Layers },
  { id: 'other', label: '其它', icon: Package },
]

/** 哪些扩展名可以直接作为图片预览。 */
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tga'])
function fmtBytes(n) {
  if (!n || n < 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  let v = n
  let i = 0
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++ }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`
}

function extOf(name) {
  const i = String(name).lastIndexOf('.')
  return i >= 0 ? name.slice(i).toLowerCase() : ''
}

export default function XigouLibrary({ api, onPreview, onReveal, initialRoot }) {
  const [root, setRoot] = useState('')
  const [stats, setStats] = useState(null)
  const [page, setPage] = useState([])
  const [total, setTotal] = useState(0)
  // 分页：页码从 0 起。之前是「加载更多」的无限滚动 —— 在 370 万条上
  // 既找不到东西也不知道自己在哪，效率很低。
  const [pageIndex, setPageIndex] = useState(0)
  const [pageSize, setPageSize] = useState(200)
  const [jumpTo, setJumpTo] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)

  // 输入框的值与「已提交的查询词」分开：只有回车（或点搜索）才真正去查。
  // 早先是 250ms 防抖自动查 —— 在 370 万条上每敲一个字都要扫一遍 477 MB 索引，
  // 既慢又让人没法把关键词打完。
  const [queryInput, setQueryInput] = useState('')
  const [query, setQuery] = useState('')
  const [kinds, setKinds] = useState([])
  const [sort, setSort] = useState('name')
  // 「最近解出」：游戏更新后只重解了变化的包，按时间筛是最快的定位方式。
  // 存的是「距今多少小时」，0 表示不筛。
  const [sinceHours, setSinceHours] = useState(0)
  const [view, setView] = useState('grid')

  const seq = useRef(0) // 请求序号，丢弃过期的响应

  // ── 已知输出目录 ──────────────────────────────────────────────────────────
  const [knownDirs, setKnownDirs] = useState([])
  const [indexInfo, setIndexInfo] = useState(null)
  const [building, setBuilding] = useState(false)
  const [buildProgress, setBuildProgress] = useState(null)
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const res = await api.xigouLibraryFolders()
        if (alive && res?.success) setKnownDirs(res.dirs || [])
      } catch { /* 忽略 */ }
    })()
    return () => { alive = false }
  }, [api])

  useEffect(() => {
    if (initialRoot) setRoot(initialRoot)
  }, [initialRoot])

  // ── 索引 ──────────────────────────────────────────────────────────────────
  //
  // 产物实测可达上千万文件，主进程不再把索引放在内存里（那会 OOM），
  // 而是落盘成 .xigou-library.idx，查询时流式读取。因此这里多了「建立索引」
  // 这一步：首次扫描 370 万文件约 2 分钟，之后查询都在 1 秒内。
  const refreshIndexInfo = useCallback(async (dir) => {
    if (!dir) { setIndexInfo(null); return null }
    const r = await api.xigouLibraryIndexInfo(dir)
    const info = r?.exists ? { count: r.count, builtAt: r.builtAt, bytes: r.bytes } : null
    setIndexInfo(info)
    return info
  }, [api])

  const buildIndex = useCallback(async (dir) => {
    if (!dir) return
    setBuilding(true)
    setBuildProgress(null)
    setError(null)
    try {
      const res = await api.xigouBuildLibraryIndex(dir, {})
      if (!res?.success) setError(res?.error || '建立索引失败')
    } catch (e) {
      setError(e.message)
    } finally {
      setBuilding(false)
      setBuildProgress(null)
      const info = await refreshIndexInfo(dir)
      if (info) await runQuery(dir, 0)
    }
  }, [api, refreshIndexInfo])

  // 建索引的进度事件
  useEffect(() => {
    if (!api?.onXigouEvent) return undefined
    return api.onXigouEvent((ev) => {
      if (!building) return
      if (ev.type === 'library-index-progress') {
        setBuildProgress({ files: ev.current | 0, dirs: ev.dirs | 0, bytes: ev.bytes | 0 })
      } else if (ev.type === 'library-index-done') {
        setBuilding(false)
        setBuildProgress(null)
      }
    })
  }, [api, building])

  // ── 查询 ──────────────────────────────────────────────────────────────────
  //
  // 统一入口：翻页、筛选、搜索、排序都走它。命中集在主进程按当前条件重算，
  // 这里只拿「当前页」。
  // 筛选参数放 ref，让 runQuery 的**标识保持稳定**。
  //
  // 踩过的坑：runQuery 直接把 kinds/sort/... 写进依赖数组，于是点一下类型筛选
  // 就会换一个新的 runQuery —— 而 scan 依赖 runQuery，scan 的 useEffect 又依赖 scan，
  // 连锁反应导致**每次切换筛选都重扫整棵目录树**（351 万文件 ≈ 两分钟）。
  // 参数走 ref 后，runQuery 只在 api / pageSize 变化时才换新。
  const paramsRef = useRef({})
  useEffect(() => {
    paramsRef.current = { query, kinds, sort, sinceHours }
  }, [query, kinds, sort, sinceHours])

  const runQuery = useCallback(async (dir, pageNo, overrides = {}) => {
    if (!dir) return
    const mySeq = ++seq.current
    setLoading(true)
    const p = { ...paramsRef.current, ...overrides }
    try {
      const res = await api.xigouQueryLibrary(dir, {
        query: p.query,
        kinds: p.kinds.length ? p.kinds : null,
        sort: p.sort,
        newerThan: p.sinceHours > 0 ? Date.now() - p.sinceHours * 3600 * 1000 : 0,
        offset: pageNo * (overrides.pageSize ?? pageSize),
        limit: overrides.pageSize ?? pageSize,
      })
      if (mySeq !== seq.current) return
      if (res?.success) {
        setPage(res.page || [])
        setTotal(res.total || 0)
        setPageIndex(pageNo)
        setStats((st) => (st ? { ...st, capped: res.capped } : st))
      } else if (res?.reason === 'no-index') {
        setPage([])
        setTotal(0)
      } else {
        setError(res?.error || '查询失败')
      }
    } catch (e) {
      setError(e.message)
    } finally {
      if (mySeq === seq.current) setLoading(false)
    }
  }, [api, pageSize])

  // 打开目录：先看有没有索引，有就直接查，没有就引导建立
  const scan = useCallback(async (dir) => {
    if (!dir) return
    setLoading(true)
    setError(null)
    setPage([])
    setTotal(0)
    setPageIndex(0)
    try {
      const info = await refreshIndexInfo(dir)
      if (info) {
        // 只读统计，**不重扫目录**。早期这里调的是 xigouScanLibrary，
        // 而它是「扫描并建索引」，于是每切换一次筛选就重扫一遍目录树。
        const res = await api.xigouLibraryStats(dir)
        if (res?.success) setStats(res.stats)
        await runQuery(dir, 0)
      } else {
        setStats(null)
      }
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [api, refreshIndexInfo, runQuery])

  useEffect(() => { if (root) scan(root) }, [root, scan])

  // 筛选/搜索/排序变化 → 回到第 0 页重查（只查索引，不重扫目录）
  useEffect(() => {
    if (!root || !indexInfo) return undefined
    const t = setTimeout(() => { runQuery(root, 0) }, 250)
    return () => clearTimeout(t)
    // runQuery 现在标识稳定（参数走 ref），所以这里必须显式列出筛选值
  }, [root, indexInfo, query, kinds, sort, sinceHours, runQuery])

  /** 提交搜索：把输入框的值变成真正的查询条件。 */
  const commitSearch = useCallback((override) => {
    const next = override !== undefined ? override : queryInput
    setQueryInput(next)
    setQuery(next)
    if (root) runQuery(root, 0, { query: next })
  }, [queryInput, root, runQuery])

  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const goto = useCallback((n) => {
    const clamped = Math.max(0, Math.min(n, totalPages - 1))
    runQuery(root, clamped)
  }, [root, runQuery, totalPages])

  const pickRoot = useCallback(async () => {
    const res = await api.xigouPickOutput(root || undefined)
    if (res?.success && res.path) setRoot(res.path)
  }, [api, root])

  const toggleKind = useCallback((id) => {
    setKinds((prev) => (prev.includes(id) ? prev.filter((k) => k !== id) : [...prev, id]))
  }, [])

  const absPath = useCallback((rel) => {
    const sep = root.includes('\\') ? '\\' : '/'
    return `${root.replace(/[/\\]+$/, '')}${sep}${rel.split('/').join(sep)}`
  }, [root])

  const openItem = useCallback((item) => {
    const abs = absPath(item.rel)
    const ext = extOf(item.name)
    if (IMAGE_EXT.has(ext)) onPreview?.(abs)
    else onReveal?.(abs)
  }, [absPath, onPreview, onReveal])

  const kindCounts = stats?.byKind || {}
  const capped = Boolean(stats?.capped)

  return (
    <div className="h-full flex flex-col min-h-0">
      {/* ── 工具条 ── */}
      <div className="shrink-0 border-b border-white/5 px-4 py-2.5 space-y-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={pickRoot}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 transition-colors shrink-0"
          >
            <FolderOpen className="w-3.5 h-3.5" /> 选择解包目录
          </button>

          {knownDirs.length > 0 && (
            <select
              value={knownDirs.includes(root) ? root : ''}
              onChange={(e) => e.target.value && setRoot(e.target.value)}
              className="px-2 py-1.5 rounded text-[11px] bg-white/5 border border-white/10 text-surface-300 max-w-[240px]"
            >
              <option value="">最近使用…</option>
              {knownDirs.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          )}

          <div className="relative flex-1 min-w-0">
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-surface-500 pointer-events-none" />
            <input
              type="text"
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); commitSearch() }
                else if (e.key === 'Escape') { setQueryInput(''); commitSearch('') }
              }}
              placeholder="搜索文件名或路径，回车开始（Esc 清空）"
              aria-label="搜索已解包资源"
              className="w-full pl-7 pr-2 py-1.5 rounded text-xs bg-white/5 border border-white/10 text-surface-200 placeholder:text-surface-600 focus:border-cyan-500/40 focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={() => commitSearch()}
            disabled={!root || loading || queryInput === query}
            className="px-2.5 py-1.5 rounded text-[11px] bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-40 transition-colors"
          >
            搜索
          </button>

          <button
            type="button"
            onClick={() => scan(root)}
            disabled={!root || loading}
            aria-label="重新扫描"
            title="重新扫描"
            className="p-1.5 rounded text-surface-400 hover:text-surface-200 hover:bg-white/5 disabled:opacity-40 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={() => setView((v) => (v === 'grid' ? 'list' : 'grid'))}
            aria-label={view === 'grid' ? '切换到列表视图' : '切换到网格视图'}
            title={view === 'grid' ? '列表视图' : '网格视图'}
            className="p-1.5 rounded text-surface-400 hover:text-surface-200 hover:bg-white/5 transition-colors"
          >
            {view === 'grid' ? <List className="w-3.5 h-3.5" /> : <Grid3x3 className="w-3.5 h-3.5" />}
          </button>
        </div>

        {stats && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => setKinds([])}
              className={`px-2 py-1 rounded text-[10px] transition-colors ${kinds.length === 0 ? 'bg-cyan-500/20 text-cyan-200' : 'bg-white/5 text-surface-400 hover:text-surface-200'}`}
            >
              全部 {stats.count}
            </button>
            {KINDS.map(({ id, label, icon: Icon }) => {
              const n = kindCounts[id] || 0
              if (!n) return null
              const active = kinds.includes(id)
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => toggleKind(id)}
                  className={`flex items-center gap-1 px-2 py-1 rounded text-[10px] transition-colors ${active ? 'bg-cyan-500/20 text-cyan-200' : 'bg-white/5 text-surface-400 hover:text-surface-200'}`}
                >
                  <Icon className="w-3 h-3" /> {label} {n}
                </button>
              )
            })}

            <select
              value={sinceHours}
              onChange={(e) => setSinceHours(Number(e.target.value))}
              aria-label="按解出时间筛选"
              title="筛出最近解出的文件 —— 游戏更新后用来快速定位新增资源"
              className={`ml-auto px-2 py-1 rounded text-[10px] border transition-colors ${
                sinceHours > 0
                  ? 'bg-violet-500/20 border-violet-500/30 text-violet-200'
                  : 'bg-white/5 border-white/10 text-surface-400'
              }`}
            >
              <option value={0}>不限时间</option>
              <option value={24}>最近 1 天解出</option>
              <option value={24 * 7}>最近 7 天解出</option>
              <option value={24 * 30}>最近 30 天解出</option>
            </select>

            <select
              value={sort}
              onChange={(e) => setSort(e.target.value)}
              aria-label="排序方式"
              className="px-2 py-1 rounded text-[10px] bg-white/5 border border-white/10 text-surface-400"
            >
              <option value="name">按名称</option>
              <option value="size">按大小</option>
              <option value="time">按修改时间</option>
            </select>

            <span className="text-[10px] text-surface-500 tabular-nums">
              {total.toLocaleString()} 项{indexInfo && ` / 索引 ${indexInfo.count.toLocaleString()}`} · {fmtBytes(stats?.bytes || 0)}
            </span>
            {stats.truncated && (
              <span
                className="text-[10px] text-amber-400/90"
                title={`索引上限 ${stats.count} 条。全量解包的产物可能达到百万文件，为避免主进程内存耗尽只索引前 ${stats.count} 条。缩小目录范围可看到其余部分。`}
              >
                · 已截断
              </span>
            )}
          </div>
        )}
      </div>

      {/* ── 内容 ── */}
      <div className="flex-1 min-h-0 overflow-auto px-4 py-3">
        {!root && (
          <div className="h-full flex flex-col items-center justify-center gap-2 text-center">
            <Package className="w-8 h-8 text-surface-600" />
            <p className="text-xs text-surface-400">选择一个解包输出目录，即可在这里浏览、搜索解出来的资源</p>
            {knownDirs.length > 0 && (
              <div className="mt-1 space-y-1">
                {knownDirs.slice(0, 4).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setRoot(d)}
                    className="block text-[11px] text-cyan-400/80 hover:text-cyan-300 truncate max-w-md"
                    title={d}
                  >
                    {d}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 目录已选但还没建索引 —— 引导建立（大目录要几分钟，不建就只能空着） */}
        {root && !indexInfo && !loading && !building && (
          <div className="h-full flex flex-col items-center justify-center gap-3 text-center px-6">
            <Package className="w-8 h-8 text-surface-600" aria-hidden="true" />
            <p className="text-xs text-surface-300">这个目录还没有建立索引</p>
            <p className="text-[11px] text-surface-500 max-w-md leading-relaxed">
              全量解包的产物可达上千万文件，索引改为**落盘**存储、查询时流式读取，
              因此内存占用与文件数无关——但也需要先扫描一次。
              实测 370 万文件约两分钟，之后每次查询都在一秒内。
            </p>
            <button
              type="button"
              onClick={() => buildIndex(root)}
              className="px-3 py-1.5 rounded bg-cyan-600/80 hover:bg-cyan-500 text-white text-xs"
            >
              建立索引
            </button>
          </div>
        )}

        {building && (
          <div className="h-full flex flex-col items-center justify-center gap-3 px-8">
            <Loader2 className="w-6 h-6 animate-spin text-cyan-400" aria-hidden="true" />
            <p className="text-xs text-surface-300">正在建立索引…</p>
            {buildProgress && (
              <p className="text-[11px] text-surface-500 tabular-nums">
                已扫描 {buildProgress.files.toLocaleString()} 个文件 ·
                {' '}{buildProgress.dirs.toLocaleString()} 个目录 ·
                {' '}索引 {(buildProgress.bytes / 1048576).toFixed(0)} MB
              </p>
            )}
            <p className="text-[10px] text-surface-600">只读目录，不会修改任何产物；可以中断，下次重新建立</p>
          </div>
        )}

        {root && error && (
          <p className="text-xs text-red-300">{error}</p>
        )}

        {root && !error && !loading && total === 0 && (
          <p className="text-xs text-surface-500">
            {query || kinds.length ? '没有匹配的资源，试试换个关键词或清除筛选。' : '这个目录里没有文件。'}
          </p>
        )}

        {view === 'grid' ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-2">
            {page.map((item) => (
              <GridCard
                key={item.rel}
                item={item}
                abs={absPath(item.rel)}
                onOpen={() => openItem(item)}
                onReveal={() => onReveal?.(absPath(item.rel))}
              />
            ))}
          </div>
        ) : (
          <div className="space-y-0.5">
            {page.map((item) => (
              <ListRow
                key={item.rel}
                item={item}
                onOpen={() => openItem(item)}
                onReveal={() => onReveal?.(absPath(item.rel))}
              />
            ))}
          </div>
        )}

        {/* ── 分页条 ── */}
        {total > 0 && (
          <div className="flex items-center gap-2 py-3 mt-1 border-t border-white/5 flex-wrap">
            <span className="text-[11px] text-surface-400 tabular-nums">
              <span className="text-surface-200">
                {(pageIndex * pageSize + 1).toLocaleString()}–{Math.min((pageIndex + 1) * pageSize, total).toLocaleString()}
              </span>
              <span className="text-surface-600"> / {capped ? '≥' : ''}{total.toLocaleString()} 项</span>
              <span className="text-surface-600"> · </span>
              第 <span className="text-surface-200">{pageIndex + 1}</span> / {totalPages} 页
            </span>

            <div className="flex items-center gap-1 ml-auto">
              <button
                type="button"
                onClick={() => goto(0)}
                disabled={pageIndex === 0 || loading}
                aria-label="第一页"
                title="第一页"
                className="px-2 py-1 rounded border border-white/10 text-surface-300 hover:bg-white/5 disabled:opacity-30 text-[11px]"
              >
                «
              </button>
              <button
                type="button"
                onClick={() => goto(pageIndex - 1)}
                disabled={pageIndex === 0 || loading}
                className="px-2.5 py-1 rounded border border-white/10 text-surface-300 hover:bg-white/5 disabled:opacity-30 text-[11px]"
              >
                上一页
              </button>

              <input
                type="text"
                inputMode="numeric"
                value={jumpTo}
                onChange={(e) => setJumpTo(e.target.value.replace(/[^0-9]/g, ''))}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return
                  const n = parseInt(jumpTo, 10)
                  if (Number.isFinite(n)) goto(n - 1)
                  setJumpTo('')
                }}
                placeholder="跳至"
                aria-label="跳转到页码"
                className="w-14 px-2 py-1 rounded bg-white/5 border border-white/10 text-[11px] text-surface-200 placeholder:text-surface-600 focus:outline-none focus:border-cyan-500/50 text-center"
              />

              <button
                type="button"
                onClick={() => goto(pageIndex + 1)}
                disabled={pageIndex >= totalPages - 1 || loading}
                className="px-2.5 py-1 rounded border border-white/10 text-surface-300 hover:bg-white/5 disabled:opacity-30 text-[11px]"
              >
                下一页
              </button>
              <button
                type="button"
                onClick={() => goto(totalPages - 1)}
                disabled={pageIndex >= totalPages - 1 || loading}
                aria-label="最后一页"
                title="最后一页"
                className="px-2 py-1 rounded border border-white/10 text-surface-300 hover:bg-white/5 disabled:opacity-30 text-[11px]"
              >
                »
              </button>
            </div>

            <select
              value={pageSize}
              onChange={(e) => {
                const n = parseInt(e.target.value, 10)
                setPageSize(n)
                runQuery(root, 0, { pageSize: n })
              }}
              aria-label="每页条数"
              className="px-2 py-1 rounded bg-white/5 border border-white/10 text-[11px] text-surface-300 focus:outline-none"
            >
              {[100, 200, 500, 1000].map((n) => (
                <option key={n} value={n}>{n} 条/页</option>
              ))}
            </select>

            {loading && <Loader2 className="w-3 h-3 animate-spin text-surface-500" aria-hidden="true" />}
          </div>
        )}

        {stats?.capped && (
          <p className="pb-3 text-[10px] text-amber-300/80">
            命中过多，只处理了前 {total.toLocaleString()} 条。把关键词写具体些可以缩小范围。
          </p>
        )}
      </div>
    </div>
  )
}

/** 网格卡片：图片直接用 xigou-media:// 出缩略图，其余按类型给图标。 */
function GridCard({ item, abs, onOpen, onReveal }) {
  const ext = extOf(item.name)
  const isImage = IMAGE_EXT.has(ext)
  const kind = KINDS.find((k) => k.id === item.kind)
  const Icon = kind?.icon || Package

  return (
    <div className="group rounded border border-white/5 bg-white/[0.02] hover:border-cyan-500/30 hover:bg-white/[0.04] transition-colors overflow-hidden">
      <button
        type="button"
        onClick={onOpen}
        onDoubleClick={onReveal}
        title={`${item.rel}\n单击预览 · 双击在访达中显示`}
        aria-label={`查看 ${item.name}`}
        className="block w-full aspect-square bg-black/20 flex items-center justify-center overflow-hidden"
      >
        {isImage ? (
          <img
            src={`xigou-media://${encodeURIComponent(abs)}`}
            alt=""
            loading="lazy"
            className="w-full h-full object-contain"
          />
        ) : (
          <Icon className="w-6 h-6 text-surface-600" />
        )}
      </button>
      <div className="px-1.5 py-1">
        <p className="text-[10px] text-surface-300 truncate" title={item.name}>{item.name}</p>
        <p className="text-[9px] text-surface-600 tabular-nums">{fmtBytes(item.size)}</p>
      </div>
    </div>
  )
}

function ListRow({ item, onOpen, onReveal }) {
  const kind = KINDS.find((k) => k.id === item.kind)
  const Icon = kind?.icon || Package
  return (
    <div className="group flex items-center gap-2 px-2 py-1 rounded hover:bg-white/5 transition-colors">
      <Icon className="w-3.5 h-3.5 text-surface-500 shrink-0" />
      <button
        type="button"
        onClick={onOpen}
        onDoubleClick={onReveal}
        title={item.rel}
        className="flex-1 min-w-0 text-left"
      >
        <span className="text-[11px] text-surface-200 truncate block">{item.name}</span>
        <span className="text-[9px] text-surface-600 truncate block">{item.rel}</span>
      </button>
      <span className="text-[10px] text-surface-500 tabular-nums shrink-0">{fmtBytes(item.size)}</span>
      <button
        type="button"
        onClick={onReveal}
        aria-label={`在访达中显示 ${item.name}`}
        title="在访达中显示"
        className="p-1 rounded text-surface-500 opacity-0 group-hover:opacity-100 hover:text-cyan-300 transition-opacity shrink-0"
      >
        <ExternalLink className="w-3 h-3" />
      </button>
    </div>
  )
}
