import { useCallback, useEffect, useRef, useState } from 'react'
import { Search, Database, Loader2, FolderSearch, ArrowRight, Info } from 'lucide-react'

// 资源定位：反查「想要 X 该解哪个包」。
//
// 背景：全量解包 2295 个包要几百 GB，但资源是高度聚集的 —— 实测「角色」相关只落在
// 7 个包里、「UI」10 个、「特效」19 个。也就是说绝大多数场景只需要解几十个包。
//
// 索引靠 `--dry-run` 建立（只解析不写盘，比完整导出快约 7 倍），按资源**名前缀**
// 归纳（Avatar_ / Eff_ / Ani_ / UI_ …），因此可以精确回答「要角色素材该解哪几个包」。

const fmtBytes = (n) => {
  if (!n) return '0 B'
  const u = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let v = n
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++ }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${u[i]}`
}

const fmtTime = (ms) => {
  if (!ms) return ''
  const d = new Date(ms)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`
}

export default function XigouLocator({ api, gameDir, onPickGameDir, onUnpackSelection, outputDir }) {
  const [indexInfo, setIndexInfo] = useState(null)      // {builtAt, count}
  const [query, setQuery] = useState('')
  const [result, setResult] = useState(null)
  const [selected, setSelected] = useState(() => new Set())
  const [building, setBuilding] = useState(false)
  const [progress, setProgress] = useState(null)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState('')
  const seqRef = useRef(0)

  // 已有索引就直接用，别让用户重复等十几分钟
  const refreshIndexInfo = useCallback(async () => {
    if (!api?.xigouLoadIndex || !gameDir) { setIndexInfo(null); return }
    const r = await api.xigouLoadIndex(gameDir)
    setIndexInfo(r?.success ? { builtAt: r.builtAt, count: r.count } : null)
  }, [api, gameDir])

  useEffect(() => { refreshIndexInfo() }, [refreshIndexInfo])

  // 建立索引时订阅进度事件
  useEffect(() => {
    if (!api?.onXigouEvent) return undefined
    return api.onXigouEvent((ev) => {
      if (!building) return
      if (ev.type === 'index-plan') {
        setProgress({ current: 0, total: ev.todo, percent: 0 })
      } else if (ev.type === 'progress' && ev.stage === 'index') {
        setProgress({ current: ev.current | 0, total: ev.total | 0, percent: ev.percent | 0 })
      } else if (ev.type === 'finished') {
        setBuilding(false)
        setProgress(null)
        refreshIndexInfo()
      }
    })
  }, [api, building, refreshIndexInfo])

  const buildIndex = useCallback(async () => {
    if (!api?.xigouBuildIndex || !gameDir) return
    setBuilding(true)
    setError('')
    setResult(null)
    const r = await api.xigouBuildIndex(gameDir, {})
    if (!r?.success) {
      setError(r?.error || '建立索引失败')
      setBuilding(false)
      setProgress(null)
    }
  }, [api, gameDir])

  // 搜索带 250ms 防抖 + 请求序号（与资源库同一套做法，避免旧响应覆盖新结果）
  useEffect(() => {
    if (!api?.xigouSearchIndex || !gameDir || !indexInfo) { setResult(null); return undefined }
    const t = setTimeout(async () => {
      const seq = ++seqRef.current
      setSearching(true)
      const r = await api.xigouSearchIndex(gameDir, query, { limit: 200 })
      if (seq !== seqRef.current) return
      setSearching(false)
      setResult(r?.success ? r : null)
      if (!r?.success && r?.reason !== 'no-index') setError(r?.error || '')
    }, 250)
    return () => clearTimeout(t)
  }, [api, gameDir, query, indexInfo])

  const toggle = (rel) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(rel)) next.delete(rel)
      else next.add(rel)
      return next
    })
  }

  const allRows = result?.rows || []
  const selectedBytes = allRows
    .filter((r) => selected.has(r.rel))
    .reduce((a, r) => a + (r.size || 0), 0)

  if (!gameDir) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-3 text-surface-400">
        <FolderSearch size={28} className="text-surface-600" aria-hidden="true" />
        <p className="text-xs">先选择游戏数据目录，才能为它建立包体索引。</p>
        <button
          type="button"
          onClick={onPickGameDir}
          className="px-3 py-1.5 rounded bg-cyan-600/80 hover:bg-cyan-500 text-white text-xs"
        >
          选择游戏目录
        </button>
      </div>
    )
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* 索引状态 */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-white/10 shrink-0">
        <Database size={13} className={indexInfo ? 'text-cyan-400' : 'text-surface-500'} aria-hidden="true" />
        {indexInfo ? (
          <span className="text-[11px] text-surface-400">
            已索引 <span className="text-cyan-300 tabular-nums">{indexInfo.count}</span> 个包
            <span className="text-surface-500"> · {fmtTime(indexInfo.builtAt)}</span>
          </span>
        ) : (
          <span className="text-[11px] text-surface-400">尚未建立包体索引</span>
        )}
        <button
          type="button"
          onClick={buildIndex}
          disabled={building}
          className="ml-auto px-2.5 py-1 rounded border border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/10 disabled:opacity-50 text-[11px] inline-flex items-center gap-1.5"
        >
          {building ? <Loader2 size={11} className="animate-spin" aria-hidden="true" /> : null}
          {building ? '建立中…' : indexInfo ? '更新索引' : '建立索引'}
        </button>
      </div>

      {building && progress && (
        <div className="px-3 py-2 border-b border-white/10 shrink-0">
          <div className="flex items-center justify-between text-[10px] text-surface-400 mb-1">
            <span>正在扫描包体（只解析不写盘，不会产出文件）</span>
            <span className="tabular-nums">{progress.current} / {progress.total} · {progress.percent}%</span>
          </div>
          <div className="h-1 rounded bg-white/10 overflow-hidden">
            <div className="h-full bg-cyan-500 transition-[width] duration-200" style={{ width: `${progress.percent}%` }} />
          </div>
        </div>
      )}

      {error && (
        <p className="px-3 py-2 text-[11px] text-red-300 border-b border-white/10 shrink-0">{error}</p>
      )}

      {!indexInfo ? (
        <div className="flex-1 flex items-center justify-center px-6">
          <div className="max-w-md text-center space-y-2">
            <p className="text-xs text-surface-300">索引让你先查、再解 —— 不必为了几个模型跑完全部资源包。</p>
            <p className="text-[11px] text-surface-500 leading-relaxed">
              全量解包会产出数百 GB，但资源高度聚集：实测「角色」只落在 7 个包里、
              「UI」10 个、「特效」19 个。建立索引约需十几分钟（只解析、不写盘），
              之后就能按关键词定位到具体包体。
            </p>
          </div>
        </div>
      ) : (
        <>
          {/* 搜索框 */}
          <div className="px-3 py-2 border-b border-white/10 shrink-0">
            <div className="relative">
              <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-surface-500" aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索资源：Avatar / Eff / Ani / UI / Texture2D …"
                aria-label="搜索资源定位"
                className="w-full pl-7 pr-2 py-1.5 rounded bg-white/5 border border-white/10 text-xs text-surface-200 placeholder:text-surface-600 focus:outline-none focus:border-cyan-500/50"
              />
            </div>
            {result && (
              <p className="mt-1.5 text-[10px] text-surface-500">
                {query
                  ? <>命中 <span className="text-cyan-300 tabular-nums">{result.packageCount}</span> 个包 · 匹配 <span className="text-cyan-300 tabular-nums">{result.totalMatched}</span> 个资源 · 涉及 <span className="tabular-nums">{fmtBytes(result.bytes)}</span></>
                  : <>共 {result.totalPackages} 个已索引包</>}
                {searching && <span className="ml-2 text-surface-600">搜索中…</span>}
              </p>
            )}
          </div>

          {/* 结果列表 */}
          <div className="flex-1 overflow-y-auto min-h-0">
            {!allRows.length && (
              <p className="px-3 py-6 text-center text-[11px] text-surface-500">
                {query ? '没有匹配的包。试试资源名前缀，例如 Avatar、Eff、UI。' : '索引里还没有内容。'}
              </p>
            )}
            {allRows.map((row) => {
              const on = selected.has(row.rel)
              const name = row.rel.split('/').pop()
              const dir = row.rel.split('/').slice(0, -1).join('/')
              const prefixes = Object.entries(row.prefixes || {})
              const types = Object.entries(row.types || {})
              return (
                <label
                  key={row.rel}
                  className={`flex items-start gap-2 px-3 py-2 border-b border-white/5 cursor-pointer ${
                    on ? 'bg-cyan-500/10' : 'hover:bg-white/[0.03]'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => toggle(row.rel)}
                    className="mt-0.5 accent-cyan-500"
                    aria-label={`选择 ${name}`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <span className="text-[11px] text-surface-200 font-medium truncate">{name}</span>
                      {row.matched > 0 && (
                        <span className="text-[10px] text-cyan-300 tabular-nums shrink-0">匹配 {row.matched}</span>
                      )}
                      <span className="ml-auto text-[10px] text-surface-500 tabular-nums shrink-0">{fmtBytes(row.size)}</span>
                    </div>
                    {dir && <p className="text-[10px] text-surface-600 truncate">{dir}</p>}
                    <div className="mt-1 flex flex-wrap gap-1">
                      {prefixes.map(([k, v]) => (
                        <span key={k} className="px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-200 text-[10px]">
                          {k} <span className="tabular-nums opacity-70">{v}</span>
                        </span>
                      ))}
                      {!prefixes.length && types.slice(0, 4).map(([k, v]) => (
                        <span key={k} className="px-1.5 py-0.5 rounded bg-white/5 text-surface-400 text-[10px]">
                          {k} <span className="tabular-nums opacity-70">{v}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                </label>
              )
            })}
          </div>

          {/* 底部操作条 */}
          <div className="px-3 py-2 border-t border-white/10 shrink-0 flex items-center gap-2">
            <span className="text-[11px] text-surface-400">
              {selected.size > 0
                ? <>已选 <span className="text-cyan-300 tabular-nums">{selected.size}</span> 个包 · <span className="tabular-nums">{fmtBytes(selectedBytes)}</span></>
                : '勾选需要的包，然后只解这些'}
            </span>
            <button
              type="button"
              onClick={() => setSelected(new Set(allRows.map((r) => r.rel)))}
              disabled={!allRows.length}
              className="ml-auto px-2 py-1 rounded border border-white/10 text-surface-300 hover:bg-white/5 disabled:opacity-40 text-[11px]"
            >
              全选本页
            </button>
            <button
              type="button"
              onClick={() => setSelected(new Set())}
              disabled={!selected.size}
              className="px-2 py-1 rounded border border-white/10 text-surface-300 hover:bg-white/5 disabled:opacity-40 text-[11px]"
            >
              清空
            </button>
            <button
              type="button"
              onClick={() => onUnpackSelection?.([...selected])}
              disabled={!selected.size}
              className="px-2.5 py-1 rounded bg-cyan-600/80 hover:bg-cyan-500 disabled:opacity-40 text-white text-[11px] inline-flex items-center gap-1"
            >
              只解选中的包
              <ArrowRight size={11} aria-hidden="true" />
            </button>
          </div>

          {!outputDir && selected.size > 0 && (
            <p className="px-3 pb-2 text-[10px] text-amber-300/80 flex items-center gap-1">
              <Info size={10} aria-hidden="true" />
              还没选输出目录，点击后需要先选一个。
            </p>
          )}
        </>
      )}
    </div>
  )
}
