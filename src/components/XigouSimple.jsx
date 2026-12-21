import { useState, useEffect, useCallback, useMemo } from 'react'
import {
  FolderOpen, Play, Loader2, CheckCircle2, AlertTriangle, XCircle,
  HardDrive, Package, Music, Pause, Play as PlayIcon, GitCompare, StopCircle,
} from 'lucide-react'

/**
 * 析构万理 —— 傻瓜模式。
 *
 * 目标用户是「只想把原神解包出来看看」的人，因此这里只保留三个决定：
 * 游戏数据目录、输出目录、开始。其余参数（游戏标识、资源类型、分组方式、
 * 重名策略）全部采用面向原神全量解包的固定最优值。
 *
 * 与高级模式的差别不只是「藏起选项」：
 *   * 输入是**整个游戏目录**而非单文件 —— 走的是分批编排（见 xigou-manager 的
 *     startBatch），因为一次性加载 55 GB 资源包会把内存吃光；
 *   * 输出按游戏目录结构镜像，方便对照查找；
 *   * 先扫描再确认，让用户知道要处理多少、多大，而不是点下去才发现要跑几小时。
 */

function fmtBytes(n) {
  if (!n || n < 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let v = n
  let i = 0
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++ }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`
}

function fmtDuration(ms) {
  const s = Math.floor(ms / 1000)
  if (s < 60) return `${s} 秒`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} 分 ${s - m * 60} 秒`
  const h = Math.floor(m / 60)
  return `${h} 小时 ${m - h * 60} 分`
}

/**
 * 类型保留选项。**与「资源库」的大类一一对应** ——
 * 用户在解包时选的东西，应该和他在资源库里筛选时看到的是同一套名字，
 * 否则「我明明没解音频，怎么资源库里有个音频分类」这种困惑迟早会出现。
 *
 * id 用的是引擎的 `--types` 参数值（Unity 类名），label 是给用户看的。
 */
const KEEP_TYPES = [
  { id: 'Texture2D', label: '图片', hint: '贴图与精灵图，导出为 PNG' },
  { id: 'TextAsset', label: '文本', hint: '文本资源（json / txt 等）' },
  { id: 'AudioClip', label: '音频', hint: 'Wwise 音频，解码为 ogg / wav（体积最大的部分）' },
  { id: 'Mesh', label: '模型', hint: '网格，导出为 OBJ' },
  { id: 'AnimationClip', label: '动画', hint: '动画剪辑' },
  { id: 'Material', label: '材质', hint: '材质定义' },
  { id: 'Font', label: '字体', hint: '字体资源' },
  { id: 'MonoBehaviour', label: '脚本数据', hint: 'MonoBehaviour 序列化数据（数量最多）' },
  // 不叫「精灵图」：原神是 3D 游戏，没有 2D 精灵。
  // 实测这里导出的 Sprite **全部**是 UI_Img_* / UI_Btn_* —— Unity 的 UI 系统
  // 给每个界面元素都挂一个 Sprite。内容与「图片」高度重叠（120 个里 111 个
  // 不与任何 Texture2D 逐字节相同，但画的是同一批界面图），
  // 因此默认不勾，避免产出一堆近似重复的 PNG。
  { id: 'Sprite', label: 'UI 切片', hint: 'Unity 的 Sprite。原神里全部是界面元素（UI_Img_* / UI_Btn_*），内容与「图片」高度重叠，一般不必单独勾选' },
  { id: 'Shader', label: '着色器', hint: 'Shader 资源' },
]

export default function XigouSimple({ api, runtime, onOpenAdvanced, onOpenLibrary }) {
  const [gameDir, setGameDir] = useState('')
  const [outputDir, setOutputDir] = useState('')
  const [scan, setScan] = useState(null)
  const [scanning, setScanning] = useState(false)
  const [error, setError] = useState(null)

  // 任务
  const [jobId, setJobId] = useState(null)
  const [jobState, setJobState] = useState(null)
  const [progress, setProgress] = useState({ current: 0, total: 0, percent: 0, batchIndex: 0, batchCount: 0 })
  const [counters, setCounters] = useState({ exported: 0, skipped: 0 })
  const [summary, setSummary] = useState(null)
  const [batchFailures, setBatchFailures] = useState([])
  const [startedAt, setStartedAt] = useState(null)

  // 断点续跑 / 暂停
  const [resumeInfo, setResumeInfo] = useState(null)
  const [paused, setPaused] = useState(false)
  const [restart, setRestart] = useState(false)   // 勾选则忽略上次进度从头跑
  const [concurrency, setConcurrency] = useState(0)
  // 要保留的资源类型。空数组 = 全都要（引擎默认）。
  // 选项与「资源库」的大类保持一致，用户在两处看到的是同一套分类。
  const [keepTypes, setKeepTypes] = useState([])
  // 启动时主进程返回的空间提示。空间不足不再拦截（用户可能正在清盘），
  // 但要把结论说出来，不能默默开始。
  const [spaceWarning, setSpaceWarning] = useState(null)
  // 被看门狗终止的批次（卡死 / 超内存 / 超时）。必须带原因展示，
  // 否则用户只看到「进度停了一阵又走了」，不知道发生了什么。
  const [killed, setKilled] = useState([])
  const [ignoreSpace, setIgnoreSpace] = useState(false)   // 空间不足时的手动放行

  const running = jobState === 'running'

  // ── 接管正在运行的任务 ────────────────────────────────────────────────────
  //
  // 组件挂载时问一次主进程有没有在跑的批量任务。需要这个是因为任务跑在主进程里、
  // 与界面生命周期无关：关掉小窗再打开、或页面重载后，界面必须能重新接上，
  // 否则用户会以为「解包停了」，而实际上它还在跑（也可能反过来，白等一场）。
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const res = await api.xigouListJobs()
        const running = (res?.jobs || []).find((j) => j.mode === 'batch' && j.state === 'running')
        if (!alive || !running) return

        setJobId(running.id)
        setJobState('running')
        setPaused(Boolean(running.paused))
        setStartedAt(running.startedAt || Date.now())
        setCounters({
          exported: running.counters?.exported || 0,
          skipped: running.counters?.skipped || 0,
        })
        if (running.progress) {
          setProgress({
            current: running.progress.current | 0,
            total: running.progress.total | 0,
            percent: running.progress.percent | 0,
            batchIndex: (running.progress.batchIndex | 0) + 1,
            batchCount: running.progress.batchCount | 0,
            innerStage: running.progress.innerStage || null,
          })
        }
        if (running.progress?.concurrency) setConcurrency(running.progress.concurrency)
        if (running.gameDir) setGameDir(running.gameDir)
        if (running.outputDir) setOutputDir(running.outputDir)
      } catch { /* 取不到就当没有任务在跑 */ }
    })()
    return () => { alive = false }
  }, [api])

  // ── 运行期轮询任务状态 ────────────────────────────────────────────────────
  //
  // 进度**不只靠推送**：主进程推事件是为了低延迟，但渲染帧可能被销毁
  // （窗口关闭、开发模式 Vite 整页重载），此时推送会静默丢失 —— 界面就卡在
  // 上一次的百分比上。这里按秒拉一次任务状态兜底，以主进程的记录为准。
  // 应用里其它长任务（下载进度）用的也是这个轮询模式。
  useEffect(() => {
    if (jobState !== 'running' || !jobId) return undefined
    let alive = true
    const tick = async () => {
      try {
        const res = await api.xigouGetJob(jobId)
        if (!alive || !res?.success || !res.job) return
        const j = res.job
        setPaused(Boolean(j.paused))
        if (j.counters) {
          setCounters({ exported: j.counters.exported || 0, skipped: j.counters.skipped || 0 })
        }
        if (j.progress && j.progress.total > 0) {
          setProgress((prev) => {
            const next = {
              current: j.progress.current | 0,
              total: j.progress.total | 0,
              percent: j.progress.percent | 0,
              batchIndex: (j.progress.batchIndex | 0) + 1,
              batchCount: j.progress.batchCount || prev.batchCount,
              innerStage: j.progress.innerStage || null,
            }
            // 推送的粒度比轮询细，别让轮询把已经前进的百分比拉回去
            return next.percent >= (prev.percent || 0) ? next : { ...prev, ...next, percent: prev.percent }
          })
        }
        if (j.state && j.state !== 'running') setJobState(j.state)
      } catch { /* 单次拉取失败不影响下一轮 */ }
    }
    const timer = setInterval(tick, 1000)
    tick()
    return () => { alive = false; clearInterval(timer) }
  }, [api, jobId, jobState])

  // ── 记住上次选择 ──────────────────────────────────────────────────────────
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const res = await api.getUserConfig()
        if (!alive || !res?.success) return
        if (res.config?.xigouSimpleGameDir) setGameDir(res.config.xigouSimpleGameDir)
        if (res.config?.xigouSimpleOutputDir) setOutputDir(res.config.xigouSimpleOutputDir)
        if (Array.isArray(res.config?.xigouSimpleTypes)) setKeepTypes(res.config.xigouSimpleTypes)
      } catch { /* 没有配置也能用 */ }
    })()
    return () => { alive = false }
  }, [api])

  // set-user-config 的签名是 (key, value)，逐个写
  const persist = useCallback((key, value) => {
    try { api.setUserConfig?.(key, value) } catch { /* 存不上不影响本次使用 */ }
  }, [api])

  // ── 扫描 ──────────────────────────────────────────────────────────────────
  const runScan = useCallback(async (dir) => {
    if (!dir) { setScan(null); return }
    setScanning(true)
    setError(null)
    try {
      const res = await api.xigouScanGame(dir)
      if (res?.success) setScan(res)
      else { setScan(null); setError(res?.error || '扫描失败') }
    } catch (e) {
      setScan(null)
      setError(e.message)
    } finally {
      setScanning(false)
    }
  }, [api])

  useEffect(() => { if (gameDir) runScan(gameDir) }, [gameDir, runScan])

  // 目录都选好后问一次「上次跑到哪了」。放在开始之前，用户才能决定是接着跑
  // 还是从头来 —— 跑起来才发现要重跑两小时是很糟糕的体验。
  useEffect(() => {
    if (!gameDir || !outputDir) { setResumeInfo(null); return }
    let alive = true
    ;(async () => {
      try {
        const res = await api.xigouPreviewResume(gameDir, outputDir)
        if (alive) setResumeInfo(res?.success ? res : null)
      } catch { if (alive) setResumeInfo(null) }
    })()
    return () => { alive = false }
  }, [api, gameDir, outputDir])

  const pickGameDir = useCallback(async () => {
    const res = await api.xigouPickInput('folder')
    if (!res?.success || !res.paths?.length) return
    // 用户很可能选到上一层（Genshin Impact Game）甚至更上，直接报「没有资源包」
    // 体验很差。下钻需要读目录，只能在主进程做。
    const picked = res.paths[0]
    let norm = picked
    try {
      const r = await api.xigouResolveGameDir(picked)
      if (r?.success && r.gameDir) norm = r.gameDir
    } catch { /* 解析失败就用原路径，后续扫描会给出提示 */ }
    setGameDir(norm)
    persist('xigouSimpleGameDir', norm)
  }, [api, persist])

  const pickOutputDir = useCallback(async () => {
    const res = await api.xigouPickOutput(outputDir || undefined)
    if (!res?.success || !res.path) return
    setOutputDir(res.path)
    persist('xigouSimpleOutputDir', res.path)
  }, [api, outputDir, persist])

  // ── 任务事件 ──────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!api?.onXigouEvent) return undefined
    return api.onXigouEvent((ev) => {
      // 已接管到具体任务后，只认它的事件；接管前（jobId 还是 null）不过滤，
      // 否则「启动瞬间的第一条 started 事件」会被自己丢掉。
      if (ev.jobId && jobId && ev.jobId !== jobId) return
      switch (ev.type) {
        case 'progress':
          setProgress({
            current: ev.current | 0,
            total: ev.total | 0,
            percent: ev.percent | 0,
            batchIndex: (ev.batchIndex | 0) + 1,
            batchCount: ev.batchCount | 0,
            innerStage: ev.innerStage || null,
          })
          break
        case 'exported':
          setCounters((c) => ({ ...c, exported: c.exported + 1 }))
          break
        case 'skipped':
          setCounters((c) => ({ ...c, skipped: c.skipped + 1 }))
          break
        case 'exported-batch':
          // 主进程按 300ms 攒批推送并带上累计值，直接用累计值最准
          setCounters((c) => ({ ...c, exported: typeof ev.total === 'number' ? ev.total : c.exported + (ev.items || []).length }))
          break
        case 'skipped-batch':
          setCounters((c) => ({ ...c, skipped: typeof ev.total === 'number' ? ev.total : c.skipped + (ev.items || []).length }))
          break
        case 'concurrency':
          setConcurrency(ev.concurrency | 0)
          break
        case 'batch-killed':
          setKilled((prev) => [...prev.slice(-4), {
            reason: ev.reason,
            phase: ev.phase || null,
            innerStage: ev.innerStage || null,
            message: ev.message,
          }])
          break
        case 'paused':
          setPaused(true)
          break
        case 'resumed':
          setPaused(false)
          break
        case 'batch-failed':
          setBatchFailures((l) => [...l, { batchIndex: ev.batchIndex, count: ev.count, firstFile: ev.firstFile }])
          break
        case 'finished':
          setPaused(false)
          setJobState(ev.state)
          break
        default:
          break
      }
    })
  }, [api, jobId])

  const start = useCallback(async () => {
    if (!gameDir || !outputDir) return
    setError(null)
    setSummary(null)
    setCounters({ exported: 0, skipped: 0 })
    setBatchFailures([])
    setProgress({ current: 0, total: scan?.totals?.count || 0, percent: 0, batchIndex: 0, batchCount: 0 })
    setJobState('running')
    setStartedAt(Date.now())

    const res = await api.xigouStartBatch({
      gameDir,
      outputDir,
      options: {
        // 面向「把原神解出来」的固定最优值：
        //   全类型、保留重名（否则九成 MonoBehaviour 会因重名被丢弃）、
        //   静默日志、按源目录结构镜像
        types: keepTypes,
        allowDuplicates: true,
        silent: true,
        // 断点续跑默认开启；用户勾了「重新开始」才关掉
        resume: !restart,
        ignoreDiskSpace: ignoreSpace,
      },
    })

    if (!res?.success) {
      setJobState('failed')
      setError(res?.error || '无法启动解包')
      return
    }
    setSpaceWarning(res.spaceWarning || null)
    setKilled([])
    setJobId(res.jobId)
    if (res.plan) {
      setProgress((p) => ({ ...p, total: res.plan.totalFiles, batchCount: res.plan.totalBatches }))
    }
  }, [api, gameDir, outputDir, scan])

  const cancel = useCallback(async () => {
    if (!jobId) return
    await api.xigouCancel(jobId)
  }, [api, jobId])

  const togglePause = useCallback(async () => {
    if (!jobId) return
    if (paused) await api.xigouResumeJob(jobId)
    else await api.xigouPause(jobId)
  }, [api, jobId, paused])

  // 任务结束后拉一次完整结果（批次失败明细等只在 job 里）
  useEffect(() => {
    if (jobState !== 'succeeded' && jobState !== 'failed') return
    if (!jobId) return
    let alive = true
    ;(async () => {
      try {
        const res = await api.xigouGetJob(jobId)
        if (!alive || !res?.success) return
        if (res.job?.summary) setSummary(res.job.summary)
      } catch { /* 忽略 */ }
    })()
    return () => { alive = false }
  }, [api, jobId, jobState])

  const totals = scan?.totals
  // 空间不足时不硬拦（估算本身有误差），但要求用户明确确认一次
  const spaceBlocked = Boolean(resumeInfo?.space?.insufficient) && !ignoreSpace
  const ready = Boolean(gameDir && outputDir && totals?.count > 0 && runtime?.ready) && !spaceBlocked

  const elapsed = useMemo(() => (startedAt ? Date.now() - startedAt : 0), [startedAt, progress.percent])

  return (
    <div className="h-full overflow-auto px-5 py-4">
      <div className="max-w-3xl mx-auto space-y-4">
        {/* ── 未就绪提示 ── */}
        {runtime && !runtime.ready && (
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-100/90 leading-relaxed">
              <p className="font-medium">解包引擎还不可用</p>
              <p className="text-amber-100/70 mt-0.5">{runtime.message}</p>
            </div>
          </div>
        )}

        {/* ── ① 游戏目录 ── */}
        <section className="rounded-lg border border-white/5 bg-white/[0.02]">
          <header className="flex items-baseline gap-2 px-3.5 py-2.5 border-b border-white/5">
            <span className="w-5 h-5 rounded-full bg-cyan-500/15 text-cyan-300 text-[11px] flex items-center justify-center shrink-0">1</span>
            <h3 className="text-xs font-medium text-surface-200">游戏数据目录</h3>
            <span className="text-[10px] text-surface-500">
              选到 <span className="text-surface-400">YuanShen_Data</span> 这一层；选上一层会自动往下找
            </span>
          </header>
          <div className="p-3.5 space-y-2.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={pickGameDir}
                disabled={running}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded text-xs bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-40 transition-colors"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                选择游戏目录
              </button>
              {gameDir && (
                <span className="text-[11px] text-surface-400 truncate flex-1" title={gameDir}>{gameDir}</span>
              )}
            </div>

            {scanning && (
              <p className="flex items-center gap-1.5 text-[11px] text-surface-400">
                <Loader2 className="w-3 h-3 animate-spin" /> 正在统计资源包…
              </p>
            )}

            {!scanning && totals && totals.count > 0 && (
              <div className="grid grid-cols-3 gap-2">
                <Stat icon={Package} label="资源包" value={`${totals.count} 个`} />
                <Stat icon={HardDrive} label="总大小" value={fmtBytes(totals.bytes)} />
                <Stat icon={Music} label="其中音频包" value={`${totals.audio} 个`} />
              </div>
            )}

            {!scanning && gameDir && totals && totals.count === 0 && (
              <p className="text-[11px] text-amber-300/90">
                这个目录里没有找到可解包的资源包。请确认选到的是 <span className="text-amber-200">YuanShen_Data</span>
                （里面应有 <span className="text-amber-200">StreamingAssets</span> 子目录）。
              </p>
            )}
          </div>
        </section>

        {/* ── ② 输出目录 ── */}
        <section className="rounded-lg border border-white/5 bg-white/[0.02]">
          <header className="flex items-baseline gap-2 px-3.5 py-2.5 border-b border-white/5">
            <span className="w-5 h-5 rounded-full bg-cyan-500/15 text-cyan-300 text-[11px] flex items-center justify-center shrink-0">2</span>
            <h3 className="text-xs font-medium text-surface-200">输出目录</h3>
            <span className="text-[10px] text-surface-500">建议留出与源文件相当或更大的空间</span>
          </header>
          <div className="p-3.5 flex items-center gap-2">
            <button
              type="button"
              onClick={pickOutputDir}
              disabled={running}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded text-xs bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-40 transition-colors"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              选择输出目录
            </button>
            {outputDir
              ? <span className="text-[11px] text-surface-400 truncate flex-1" title={outputDir}>{outputDir}</span>
              : <span className="text-[11px] text-surface-500">尚未选择</span>}
          </div>
        </section>

        {/* 空间提示：启动时主进程判定空间可能不足。不再拦截（用户可能正在清盘），
            但要把结论说出来，不能默默开始。 */}
        {spaceWarning && (
          <div className="rounded border border-amber-500/30 bg-amber-500/10 px-3 py-2">
            <p className="text-[11px] text-amber-200 leading-relaxed">{spaceWarning}</p>
          </div>
        )}

        {killed.length > 0 && (
          <div className="rounded border border-amber-500/30 bg-amber-500/10 px-3 py-2 space-y-1">
            {killed.map((k, i) => (
              <p key={i} className="text-[11px] text-amber-200 leading-relaxed">
                {k.reason === 'stalled' && k.innerStage
                  ? `有个资源包在导出「${k.innerStage}」时卡住，已跳过（3 分钟无进展即判定）。如果不需要这类资源，可在上面的「保留类型」里取消勾选。`
                  : k.message}
              </p>
            ))}
          </div>
        )}

        {/* ── ③ 开始 ── */}
        <section className="rounded-lg border border-white/5 bg-white/[0.02] p-3.5 space-y-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={start}
              disabled={!ready || running}
              className="flex items-center gap-2 px-4 py-2 rounded text-sm font-medium bg-cyan-500 text-surface-900 hover:bg-cyan-400 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
              {running ? '正在解包…' : '开始全量解包'}
            </button>
            {running && (
              <>
                <button
                  type="button"
                  onClick={togglePause}
                  aria-label={paused ? '继续解包' : '暂停解包'}
                  className={`flex items-center gap-1.5 px-3 py-2 rounded text-xs transition-colors ${
                    paused
                      ? 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                      : 'bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                  }`}
                >
                  {paused ? <PlayIcon className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                  {paused ? '继续' : '暂停'}
                </button>
                <button
                  type="button"
                  onClick={cancel}
                  aria-label="取消解包"
                  className="flex items-center gap-1.5 px-3 py-2 rounded text-xs bg-red-500/15 text-red-300 hover:bg-red-500/25 transition-colors"
                >
                  <StopCircle className="w-3.5 h-3.5" /> 取消
                </button>
              </>
            )}
            {!running && (
              <div className="ml-auto flex items-center gap-3 text-[10px]">
                <button type="button" onClick={() => onOpenLibrary?.(outputDir)} className="text-cyan-400/80 hover:text-cyan-300">
                  查看已解包资源
                </button>
                <button type="button" onClick={onOpenAdvanced} className="text-surface-400 hover:text-surface-200">
                  切到高级模式
                </button>
              </div>
            )}
          </div>

          {/* 断点续跑提示：让用户在**开始之前**就知道会跳过多少、还要跑多久 */}
          {/* 老存档迁移：明确说明，避免用户以为游戏更新了 */}
          {resumeInfo?.migrated && !running && !summary && (
            <div className="rounded border border-white/10 bg-white/[0.02] px-3 py-2">
              <p className="text-[11px] text-surface-400 leading-relaxed">
                这是旧版本留下的记录，里面没有「上次游戏目录长什么样」的对照信息。
                已就地建立对照基线 —— 本次不会把没解过的包误报成游戏新增；
                下次真正更新后就能准确列出新增包体。
              </p>
            </div>
          )}

          {!running && !summary && resumeInfo?.hasState && resumeInfo.doneBatches > 0 && (
            <div className="rounded border border-cyan-500/25 bg-cyan-500/10 px-3 py-2 space-y-1.5">
              <p className="text-[11px] text-cyan-100/90">
                上次已解包 <span className="font-medium tabular-nums">{resumeInfo.doneFiles}</span> 个资源包
                （{resumeInfo.doneBatches}/{resumeInfo.totalBatches} 批）
                {resumeInfo.lastRunAt > 0 && <span className="text-cyan-100/60"> · {new Date(resumeInfo.lastRunAt).toLocaleString()}</span>}
              </p>
              {resumeInfo.pendingFiles > 0 ? (
                <p className="text-[11px] text-cyan-100/70">
                  本次将<strong className="text-cyan-200">继续处理剩余 {resumeInfo.pendingFiles} 个</strong>（{resumeInfo.pendingBatches} 批），已完成的会自动跳过。
                </p>
              ) : (
                <p className="text-[11px] text-emerald-100/80">
                  全部资源包都已解包完成。若游戏已更新，请直接开始 —— 检测到变化的包会重新解包。
                </p>
              )}
              <label className="flex items-center gap-1.5 text-[10px] text-cyan-100/70 cursor-pointer">
                <input
                  type="checkbox"
                  checked={restart}
                  onChange={(e) => setRestart(e.target.checked)}
                  className="accent-cyan-500"
                />
                忽略上次进度，从头重新解包（耗时很长，仅在产物被删改时使用）
              </label>
            </div>
          )}

          {/* 游戏更新对比：新增 / 变更的包体 */}
          {!running && resumeInfo?.diff?.hasBaseline && (resumeInfo.diff.added.length > 0 || resumeInfo.diff.changed.length > 0) && (
            <UpdateDiff diff={resumeInfo.diff} />
          )}

          {/* 资源类型保留：与「资源库」的大类一致，用户在两处看到同一套分类。
              不选 = 全都要；选了则只解这些类型，能显著缩小体积与耗时。 */}
          {!running && !summary && (
            <div className="rounded border border-white/10 bg-white/[0.02] px-3 py-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11px] text-surface-300">保留类型</span>
                <span className="text-[10px] text-surface-500">
                  {keepTypes.length === 0 ? '（不选 = 全部）' : `已选 ${keepTypes.length} 类`}
                </span>
                {keepTypes.length > 0 && (
                  <button
                    type="button"
                    onClick={() => { setKeepTypes([]); persist('xigouSimpleTypes', []) }}
                    className="ml-auto text-[10px] text-surface-400 hover:text-surface-200"
                  >
                    清空（恢复全部）
                  </button>
                )}
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {KEEP_TYPES.map((t) => {
                  const on = keepTypes.includes(t.id)
                  return (
                    <button
                      key={t.id}
                      type="button"
                      aria-pressed={on}
                      title={t.hint}
                      onClick={() => {
                        const next = on ? keepTypes.filter((x) => x !== t.id) : [...keepTypes, t.id]
                        setKeepTypes(next)
                        persist('xigouSimpleTypes', next)
                      }}
                      className={`px-2 py-1 rounded text-[11px] border transition-colors ${
                        on
                          ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                          : 'border-white/10 text-surface-400 hover:text-surface-200 hover:bg-white/5'
                      }`}
                    >
                      {t.label}
                    </button>
                  )
                })}
              </div>
              <p className="mt-1.5 text-[10px] text-surface-500">
                只保留需要的类型能大幅缩小产物体积与耗时 —— 音频会解码成无压缩 WAV（约 3.5 倍），
                不勾选「音频」可以省掉这部分。
              </p>
            </div>
          )}

          {/* 空间预估：全量解包接近 1 TB，不问一声就开跑代价太大 */}
          {!running && !summary && resumeInfo?.space && resumeInfo.space.projectedBytes > 0 && (
            <div className={`rounded border px-3 py-2 ${
              resumeInfo.space.insufficient
                ? 'border-red-500/30 bg-red-500/10'
                : 'border-white/10 bg-white/[0.02]'
            }`}>
              <p className={`text-[11px] ${resumeInfo.space.insufficient ? 'text-red-200' : 'text-surface-400'}`}>
                预计需要约 <span className="tabular-nums font-medium">{fmtBytes(resumeInfo.space.projectedBytes)}</span>
                {resumeInfo.space.freeBytes > 0 && (
                  <> · 目标磁盘可用 <span className="tabular-nums">{fmtBytes(resumeInfo.space.freeBytes)}</span></>
                )}
                <span className="text-surface-500"> （按输入体积约 {resumeInfo.space.ratio.toFixed(1)} 倍估算）</span>
              </p>
              {resumeInfo.space.insufficient && (
                <>
                <p className="text-[11px] text-red-200/80 mt-1 leading-relaxed">
                  空间可能不够。音频包会解码成无压缩 WAV（约 3.5 倍），
                  小资源包里的大量文本/脚本资源展开得更厉害（实测最高 15 倍）。
                  建议换更大的磁盘，或只解需要的类型。
                </p>
                <label className="mt-1.5 flex items-center gap-1.5 text-[10px] text-red-200/80 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ignoreSpace}
                    onChange={(e) => setIgnoreSpace(e.target.checked)}
                    className="accent-red-400"
                  />
                  我知道空间可能不足，仍要继续
                </label>
                </>
              )}
            </div>
          )}

          {totals && totals.count > 0 && !running && !summary && (
            <p className="text-[11px] text-surface-500 leading-relaxed">
              将逐个处理这 {totals.count} 个资源包（共 {fmtBytes(totals.bytes)}）。
              引擎会按可用内存与核数自动决定并发批次（每个批次一个独立进程），因此这是一次<strong>长时间</strong>运行 ——
              中途可以暂停或取消，已完成的批次会记录在输出目录里，下次自动跳过。
            </p>
          )}

          {/* 进度 */}
          {(running || summary || jobState === 'cancelled') && (
            <div className="space-y-2 pt-1">
              <div className="h-1.5 rounded-full bg-white/5 overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${jobState === 'failed' ? 'bg-red-500' : 'bg-cyan-500'}`}
                  style={{ width: `${progress.percent || 0}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-surface-400">
                <span>
                  {paused && <span className="text-amber-300 mr-1.5">已暂停 ·</span>}
                  {progress.batchCount > 0 && `第 ${progress.batchIndex}/${progress.batchCount} 批 · `}
                  {progress.current}/{progress.total} 个资源包
                </span>
                <span className="tabular-nums">{progress.percent || 0}%</span>
              </div>
              <div className="flex items-center gap-4 text-[11px] text-surface-400">
                <span>已导出 <span className="text-cyan-300 tabular-nums">{counters.exported}</span></span>
                <span>跳过 <span className="text-amber-300 tabular-nums">{counters.skipped}</span></span>
                {concurrency > 1 && (
                  <span title="引擎按可用内存与核数自动决定并发批次；每批独立进程，互不影响">
                    并发 <span className="text-surface-300 tabular-nums">{concurrency}</span>
                  </span>
                )}
                {running && <span className="text-surface-500">已用 {fmtDuration(elapsed)}</span>}
              </div>
            </div>
          )}

          {jobState === 'succeeded' && summary && (
            <div className="flex items-start gap-2 rounded border border-emerald-500/25 bg-emerald-500/10 px-3 py-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <div className="text-[11px] text-emerald-100/90 leading-relaxed">
                <p className="font-medium">解包完成</p>
                <p className="text-emerald-100/70 mt-0.5">
                  共导出 {summary.exported} 个文件（跳过 {summary.skipped}），
                  用时 {fmtDuration(summary.elapsedMs || elapsed)}。
                  {summary.resumedFiles > 0 && ` 本次跳过了上次已完成的 ${summary.resumedFiles} 个资源包。`}
                  {summary.failedBatches > 0 && ` 有 ${summary.failedBatches} 个批次失败，其余已正常完成（失败的批次下次会重跑）。`}
                </p>
                <button
                  type="button"
                  onClick={() => onOpenLibrary?.(outputDir)}
                  className="mt-1.5 text-cyan-300 hover:text-cyan-200 underline underline-offset-2"
                >
                  去资源库查看
                </button>
              </div>
            </div>
          )}

          {jobState === 'cancelled' && (
            <p className="text-[11px] text-amber-300/90">
              已取消。已完成的 {counters.exported} 个文件保留在输出目录中。
            </p>
          )}

          {(error || batchFailures.length > 0) && (
            <div className="flex items-start gap-2 rounded border border-red-500/25 bg-red-500/10 px-3 py-2">
              <XCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <div className="text-[11px] text-red-100/90 leading-relaxed">
                {error && <p>{error}</p>}
                {batchFailures.length > 0 && (
                  <>
                    <p>{batchFailures.length} 个批次失败（其余不受影响）</p>
                    <ul className="mt-1 space-y-0.5 text-red-100/60">
                      {batchFailures.slice(0, 3).map((b, i) => (
                        <li key={i}>· 起始于 {b.firstFile}（{b.count} 个包）</li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            </div>
          )}
        </section>

        {/* ── 说明 ── */}
        <section className="text-[10px] text-surface-500 leading-relaxed px-1">
          <p>
            傻瓜模式按原神全量解包的最优设置运行：解出全部资源类型、保留同名文件、
            输出按游戏目录结构镜像（<span className="text-surface-400">StreamingAssets/AssetBundles/blocks/00/00000890/…</span>）。
            需要只解某几类资源或指定单个资源包时，请切到高级模式。
          </p>
        </section>
      </div>
    </div>
  )
}

/**
 * 游戏更新对比。
 *
 * 用途是「原神更新后，哪些包体变了、新资源在哪」—— 用户据此可以只解变化的包，
 * 而不是每次更新都重跑 92 GB。判定用「体积 + 修改时间」而非内容哈希：
 * 原神更新会重写整个包文件，这两个字段足够可靠，而全量哈希要读 92 GB。
 */
function UpdateDiff({ diff }) {
  const [expanded, setExpanded] = useState(false)
  const total = diff.added.length + diff.changed.length + diff.removed.length
  const shown = expanded ? total : Math.min(total, 5)
  const rows = [
    ...diff.added.map((x) => ({ ...x, tag: '新增' })),
    ...diff.changed.map((x) => ({ ...x, tag: '变更' })),
    ...diff.removed.map((x) => ({ ...x, tag: '移除' })),
  ].slice(0, shown)

  return (
    <div className="rounded border border-violet-500/25 bg-violet-500/10 px-3 py-2 space-y-1.5">
      <p className="flex items-center gap-1.5 text-[11px] text-violet-100/90">
        <GitCompare className="w-3.5 h-3.5" />
        检测到游戏数据有变化
        <span className="text-violet-100/60">
          {diff.added.length > 0 && `新增 ${diff.added.length} 个包`}
          {diff.changed.length > 0 && `${diff.added.length ? ' · ' : ''}变更 ${diff.changed.length} 个包`}
          {diff.removed.length > 0 && `${diff.added.length || diff.changed.length ? ' · ' : ''}移除 ${diff.removed.length} 个包`}
        </span>
      </p>
      <p className="text-[10px] text-violet-100/60 leading-relaxed">
        这些包会重新解包，未变化的 {diff.unchanged} 个包自动跳过 ——
        因此游戏更新后直接点开始即可，不必从头再跑一遍。
      </p>
      <ul className="space-y-0.5">
        {rows.map((r) => (
          <li key={r.tag + r.rel} className="flex items-center gap-1.5 text-[10px]">
            <span className={`shrink-0 px-1 rounded ${
              r.tag === '新增' ? 'bg-emerald-500/20 text-emerald-200'
              : r.tag === '变更' ? 'bg-amber-500/20 text-amber-200'
              : 'bg-red-500/20 text-red-200'
            }`}>{r.tag}</span>
            <span className="text-violet-100/70 truncate" title={r.rel}>{r.rel}</span>
            {r.size > 0 && <span className="text-violet-100/40 tabular-nums shrink-0">{fmtBytes(r.size)}</span>}
          </li>
        ))}
      </ul>
      {total > 5 && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="text-[10px] text-violet-300 hover:text-violet-200"
        >
          {expanded ? '收起' : `展开全部 ${total} 项`}
        </button>
      )}
    </div>
  )
}

function Stat({ icon: Icon, label, value }) {
  return (
    <div className="rounded border border-white/5 bg-white/[0.02] px-2.5 py-1.5">
      <div className="flex items-center gap-1 text-[10px] text-surface-500">
        <Icon className="w-3 h-3" /> {label}
      </div>
      <div className="text-xs text-surface-200 mt-0.5 tabular-nums">{value}</div>
    </div>
  )
}
