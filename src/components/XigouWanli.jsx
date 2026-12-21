import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import {
  Hammer, FolderOpen, FolderSearch, Play, Square, RefreshCw, AlertTriangle,
  CheckCircle2, Loader2, ExternalLink, FileImage, FileText, Package,
  Terminal, Copy, Check,
} from 'lucide-react'
import { useShortcut } from '../context/ShortcutContext'
import useOverlay from '../hooks/useOverlay'
import XigouPreview from './XigouPreview'
import XigouSimple from './XigouSimple'
import XigouLibrary from './XigouLibrary'
import XigouLocator from './XigouLocator'

/**
 * 析构万理 — 原神（及其它 Unity 游戏）资源解包。
 *
 * 架构：本组件只是「引擎的仪表盘」。真正的解包由 native/xigou 编译出的
 * .NET 侧车进程完成，主进程通过 electron/xigou-manager.js 驱动它，
 * 并把引擎输出的 NDJSON 事件流经 'xigou-event' 转发到这里。
 *
 * 因此本组件不做任何解析逻辑，只负责：
 *   1. 展示引擎可用性（.NET 运行时缺失时给出引导）
 *   2. 收集参数（输入 / 游戏 / 类型过滤 / 输出目录）
 *   3. 订阅事件流，渲染进度与结果
 *
 * 约定遵循 doc/开发约定.md：快捷键走 useShortcut，浮层走 useOverlay，
 * 交互元素用语义标签，纯图标按钮带 aria-label。
 */

/** 引擎支持的资源类型（常用项；完整列表由引擎侧 ClassIDType 决定） */
const TYPE_OPTIONS = [
  { id: 'Texture2D', label: '贴图' },
  { id: 'TextAsset', label: '文本' },
  { id: 'MonoBehaviour', label: '脚本数据' },
  { id: 'Material', label: '材质' },
  { id: 'Sprite', label: '精灵' },
  { id: 'Font', label: '字体' },
  { id: 'Mesh', label: '网格' },
  { id: 'AnimationClip', label: '动画' },
  { id: 'AudioClip', label: '音频' },
  { id: 'Shader', label: '着色器' },
]

const GROUP_OPTIONS = [
  { id: 'ByType', label: '按类型' },
  { id: 'ByContainer', label: '按容器' },
  { id: 'BySource', label: '按来源' },
  { id: 'None', label: '不分组' },
]

const MODEL_FORMAT_OPTIONS = [
  { id: 'obj', label: 'OBJ' },
  { id: 'gltf', label: 'glTF' },
  { id: 'glb', label: 'GLB' },
]

/** 事件 → 阶段中文名 */
const PHASE_LABELS = {
  starting: '准备中',
  hello: '握手',
  scan: '扫描输入',
  load: '解析容器',
  filter: '筛选资源',
  export: '导出资源',
  done: '完成',
}

const STATE_LABELS = {
  running: '进行中',
  cancelling: '正在取消',
  cancelled: '已取消',
  succeeded: '已完成',
  failed: '失败',
}

function fmtDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '—'
  if (ms < 1000) return `${ms} ms`
  const s = ms / 1000
  if (s < 60) return `${s.toFixed(1)} 秒`
  const m = Math.floor(s / 60)
  return `${m} 分 ${Math.round(s - m * 60)} 秒`
}

function basename(p) {
  if (!p) return ''
  const parts = String(p).split(/[/\\]/).filter(Boolean)
  return parts[parts.length - 1] || p
}

export default function XigouWanli() {
  const api = typeof window !== 'undefined' ? window.electronAPI : null

  // ── 引擎可用性 ────────────────────────────────────────────────────────────
  const [runtime, setRuntime] = useState(null)
  const [checking, setChecking] = useState(true)

  // ── 模式与视图 ────────────────────────────────────────────────────────────
  // 模式（傻瓜/高级）决定「怎么解包」，视图（解包/资源库）决定「看哪一屏」。
  // 两者正交：傻瓜模式解完包也要能直接进资源库，高级模式同样需要回看成品。
  const [mode, setMode] = useState('simple')
  const [view, setView] = useState('unpack')
  // 资源库要打开的目录：傻瓜模式解完后点「去资源库查看」会把它带过来。
  // 不能直接用高级模式的 outputDir —— 两者是各自独立的输入框。
  const [libraryRoot, setLibraryRoot] = useState('')

  // ── 参数 ──────────────────────────────────────────────────────────────────
  const [inputs, setInputs] = useState([])
  const [games, setGames] = useState([])
  const [game, setGame] = useState('GI')
  const [types, setTypes] = useState(['Texture2D', 'TextAsset'])
  const [nameFilter, setNameFilter] = useState('')
  const [containerFilter, setContainerFilter] = useState('')
  const [outputDir, setOutputDir] = useState('')
  // 资源定位用的游戏数据目录。与高级模式的 inputs 不是一回事：
  // 后者是「要解的文件」，这里是「要去哪里找包」。
  const [locateGameDir, setLocateGameDir] = useState('')
  const [groupAssets, setGroupAssets] = useState('ByType')
  const [modelFormat, setModelFormat] = useState('obj')
  const [dryRun, setDryRun] = useState(false)
  // 默认开启：Unity 里大量组件共用同一个名字（实测某资源包 1593 个 MonoBehaviour
  // 只有 141 个不同名称，其中 816 个都叫 "Image"）。关闭时会静默丢掉 91% 的资源，
  // 对解包工具来说不可接受，因此默认保留全部（重名的自动加序号）。
  const [keepDuplicates, setKeepDuplicates] = useState(true)

  // ── 任务状态 ──────────────────────────────────────────────────────────────
  const [jobId, setJobId] = useState(null)
  const [jobState, setJobState] = useState(null)
  const [phase, setPhase] = useState(null)
  const [progress, setProgress] = useState({ current: 0, total: 0, percent: 0, stage: null })
  const [counters, setCounters] = useState({ exported: 0, skipped: 0, assets: 0, errors: 0 })
  const [summary, setSummary] = useState(null)
  const [exported, setExported] = useState([])
  const [skipped, setSkipped] = useState([])
  const [logs, setLogs] = useState([])
  const [error, setError] = useState(null)
  const [previewPath, setPreviewPath] = useState(null)
  const [copied, setCopied] = useState(false)

  const logBoxRef = useRef(null)
  const exportBoxRef = useRef(null)

  // ── 初始化：探测运行时 + 读取持久化设置 ───────────────────────────────────
  const detect = useCallback(async (force) => {
    if (!api?.xigouDetectRuntime) { setChecking(false); return }
    setChecking(true)
    try {
      const res = await api.xigouDetectRuntime(force)
      setRuntime(res?.runtime ?? { ready: false, reason: 'unknown', message: res?.error || '探测失败' })
    } catch (e) {
      setRuntime({ ready: false, reason: 'probe-failed', message: e.message })
    } finally {
      setChecking(false)
    }
  }, [api])

  useEffect(() => { detect(false) }, [detect])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      if (!api?.getUserConfig) return
      try {
        const res = await api.getUserConfig()
        const cfg = res?.config || {}
        if (cancelled) return
        if (cfg.xigouOutputDir) setOutputDir(cfg.xigouOutputDir)
        if (cfg.xigouGame) setGame(cfg.xigouGame)
        if (Array.isArray(cfg.xigouTypes) && cfg.xigouTypes.length) setTypes(cfg.xigouTypes)
        if (cfg.xigouGroupAssets) setGroupAssets(cfg.xigouGroupAssets)
        if (cfg.xigouModelFormat) setModelFormat(cfg.xigouModelFormat)
      } catch { /* 读不到配置就用默认值 */ }
    })()
    return () => { cancelled = true }
  }, [api])

  // 引擎就绪后拉取游戏列表
  useEffect(() => {
    if (!runtime?.ready || !api?.xigouListGames) return
    let cancelled = false
    ;(async () => {
      try {
        const res = await api.xigouListGames()
        if (!cancelled && res?.success) setGames(res.games || [])
      } catch { /* 拉不到就退回内置默认 */ }
    })()
    return () => { cancelled = true }
  }, [runtime?.ready, api])

  // ── 订阅引擎事件流 ────────────────────────────────────────────────────────
  useEffect(() => {
    if (!api?.onXigouEvent) return undefined

    const unsubscribe = api.onXigouEvent((ev) => {
      if (!ev) return

      switch (ev.type) {
        case 'started':
          setJobId(ev.jobId)
          break
        case 'phase':
          setPhase(ev.phase)
          break
        case 'progress':
          setProgress({ current: ev.current | 0, total: ev.total | 0, percent: ev.percent | 0, stage: ev.stage || null })
          break
        case 'asset':
          // 主进程现在推的是**累计值**（按条推在百万量级下不现实）
          setCounters((c) => ({ ...c, assets: typeof ev.total === 'number' ? ev.total : c.assets + 1 }))
          break
        case 'exported':
          setExported((list) => {
            const next = [...list, { name: ev.name, classId: ev.classId, path: ev.path }]
            return next.length > 500 ? next.slice(-500) : next
          })
          break
        case 'exported-batch':
          // 主进程现在按 300ms 攒批推送：逐条推在几十万文件下会把 IPC 队列堆爆
          // （实测 V8 报 Oilpan OOM）。界面一次性追加即可，省掉每条一次重渲染。
          setExported((list) => {
            const next = [...list, ...(ev.items || []).map((i) => ({ name: i.name, classId: i.classId, path: i.path }))]
            return next.length > 500 ? next.slice(-500) : next
          })
          if (typeof ev.total === 'number') setCounters((c) => ({ ...c, exported: ev.total }))
          break
        case 'skipped-batch':
          setSkipped((list) => {
            const next = [...list, ...(ev.items || []).map((i) => ({ name: i.name, classId: i.classId, reason: i.reason }))]
            return next.length > 200 ? next.slice(-200) : next
          })
          if (typeof ev.total === 'number') setCounters((c) => ({ ...c, skipped: ev.total }))
          break
        case 'skipped':
          setCounters((c) => ({ ...c, skipped: c.skipped + 1 }))
          setSkipped((list) => {
            const next = [...list, { name: ev.name, classId: ev.classId, reason: ev.reason }]
            return next.length > 200 ? next.slice(-200) : next
          })
          break
        case 'summary':
          setSummary({
            exported: ev.exported | 0,
            skipped: ev.skipped | 0,
            total: ev.total | 0,
            elapsedMs: ev.elapsedMs | 0,
          })
          break
        case 'log':
          setLogs((l) => {
            const next = [...l, { level: ev.level, message: ev.message }]
            return next.length > 400 ? next.slice(-400) : next
          })
          break
        case 'error':
          setError(ev.message)
          setCounters((c) => ({ ...c, errors: c.errors + 1 }))
          break
        case 'finished':
          setJobState(ev.state)
          setJobId(null)
          if (ev.summary) setSummary(ev.summary)
          if (ev.error) setError(ev.error)
          if (ev.counters) setCounters(ev.counters)
          break
        default:
          break
      }
    })

    return unsubscribe
  }, [api])

  // 日志自动滚到底
  useEffect(() => {
    const box = logBoxRef.current
    if (box) box.scrollTop = box.scrollHeight
  }, [logs])

  useEffect(() => {
    const box = exportBoxRef.current
    if (box) box.scrollTop = box.scrollHeight
  }, [exported])

  // ── 动作 ──────────────────────────────────────────────────────────────────
  const persist = useCallback((key, value) => {
    try { api?.setUserConfig?.(key, value) } catch { /* 持久化失败不影响主流程 */ }
  }, [api])

  const pickInput = useCallback(async (mode) => {
    if (!api?.xigouPickInput) return
    const res = await api.xigouPickInput(mode)
    if (res?.canceled || !res?.paths) return
    setInputs((prev) => {
      const merged = [...prev]
      for (const p of res.paths) if (!merged.includes(p)) merged.push(p)
      return merged
    })
  }, [api])

  const pickLocateGameDir = useCallback(async () => {
    if (!api?.xigouPickInput) return
    const res = await api.xigouPickInput('folder')
    if (res?.canceled || !res?.paths?.length) return
    // 用户可能选到 YuanShen_Data 的上一层，交给主进程归一化
    let dir = res.paths[0]
    try {
      const r = await api.xigouResolveGameDir?.(dir)
      if (r?.success && r.gameDir) dir = r.gameDir
    } catch { /* 归一化失败就按原样用 */ }
    setLocateGameDir(dir)
  }, [api])

  // 从「资源定位」只解选中的包：直接把相对路径拼成绝对路径喂给输入区，
  // 复用已经验证过的单任务流程，不额外造一套参数通道。
  const handleUnpackSelection = useCallback((rels) => {
    if (!rels?.length || !locateGameDir) return
    const base = locateGameDir.replace(/\/+$/, '')
    setInputs(rels.map((r) => `${base}/${r}`))
    setMode('advanced')
    setView('unpack')
  }, [locateGameDir])

  const pickOutput = useCallback(async () => {
    if (!api?.xigouPickOutput) return
    const res = await api.xigouPickOutput(outputDir || undefined)
    if (res?.canceled || !res?.path) return
    setOutputDir(res.path)
    persist('xigouOutputDir', res.path)
  }, [api, outputDir, persist])

  const toggleType = useCallback((id) => {
    setTypes((prev) => {
      const next = prev.includes(id) ? prev.filter((t) => t !== id) : [...prev, id]
      persist('xigouTypes', next)
      return next
    })
  }, [persist])

  const canStart = runtime?.ready && inputs.length > 0 && outputDir && !jobId

  const start = useCallback(async () => {
    if (!canStart) return
    setError(null)
    setSummary(null)
    setExported([])
    setSkipped([])
    setLogs([])
    setCounters({ exported: 0, skipped: 0, assets: 0, errors: 0 })
    setProgress({ current: 0, total: 0, percent: 0, stage: null })
    setJobState('running')
    setPhase('starting')

    persist('xigouGame', game)
    persist('xigouOutputDir', outputDir)
    persist('xigouGroupAssets', groupAssets)
    persist('xigouModelFormat', modelFormat)

    const res = await api.xigouStart({
      inputs,
      outputDir,
      options: {
        game,
        types,
        groupAssets,
        modelFormat,
        names: nameFilter.trim() ? [nameFilter.trim()] : [],
        containers: containerFilter.trim() ? [containerFilter.trim()] : [],
        dryRun,
        allowDuplicates: keepDuplicates,
        silent: true,
      },
    })

    if (!res?.success) {
      setError(res?.error || '启动失败')
      setJobState('failed')
      setJobId(null)
    } else {
      setJobId(res.jobId)
    }
  }, [api, canStart, inputs, outputDir, game, types, groupAssets, modelFormat, nameFilter, containerFilter, dryRun, keepDuplicates, persist])

  const cancel = useCallback(async () => {
    if (!jobId || !api?.xigouCancel) return
    await api.xigouCancel(jobId)
  }, [api, jobId])

  const reveal = useCallback(async (p) => {
    if (!p || !api?.xigouReveal) return
    await api.xigouReveal(p)
  }, [api])

  const copyDiagnostics = useCallback(async () => {
    const text = [
      `引擎: ${runtime?.ready ? '就绪' : runtime?.reason}`,
      `dotnet: ${runtime?.dotnetPath || '—'}`,
      `运行时: ${(runtime?.runtimeVersions || []).join(', ') || '—'}`,
      `侧车目录: ${runtime?.sidecar?.dir || '—'}`,
      `原生库: ${(runtime?.sidecar?.natives || []).join(', ') || '—'}`,
      `输入: ${inputs.join('\n      ')}`,
      `输出: ${outputDir}`,
      error ? `错误: ${error}` : null,
    ].filter(Boolean).join('\n')

    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch { /* 剪贴板不可用则忽略 */ }
  }, [runtime, inputs, outputDir, error])

  // ── 快捷键 ────────────────────────────────────────────────────────────────
  useShortcut('xigouwanli.start', {
    keys: ['f5'],
    scope: 'app',
    handler: (e) => { e.preventDefault(); start() },
    when: () => canStart,
  })

  useShortcut('xigouwanli.cancel', {
    keys: ['escape'],
    scope: 'app',
    handler: (e) => { e.preventDefault(); cancel() },
    when: () => Boolean(jobId),
  })

  useShortcut('xigouwanli.pick-files', {
    keys: ['ctrl+o'],
    scope: 'app',
    handler: (e) => { e.preventDefault(); pickInput('files') },
  })

  // ── 派生数据 ──────────────────────────────────────────────────────────────
  const textures = useMemo(
    () => exported.filter((e) => e.classId === 'Texture2D' && /\.(png|jpg|jpeg)$/i.test(e.path || '')),
    [exported]
  )
  const runnable = Boolean(jobId)
  const done = jobState === 'succeeded' || jobState === 'failed' || jobState === 'cancelled'

  // 预览浮层：必须是 fixed/portal 级浮层，按约定接 useOverlay
  const ov = useOverlay({
    open: Boolean(previewPath),
    onClose: () => setPreviewPath(null),
    label: '贴图预览',
    initialFocus: 'auto',
  })

  // 引擎缺失：整屏引导
  if (!checking && runtime && !runtime.ready) {
    return (
      <div className="h-full flex flex-col bg-surface-900/95 text-surface-100 overflow-auto">
        <div className="flex items-center gap-2 px-4 py-3 border-b border-white/5 shrink-0">
          <Hammer className="w-4 h-4 text-cyan-400" />
          <h2 className="text-sm font-semibold text-white/80">析构万理</h2>
          <span className="text-[10px] text-surface-500">本地解包引擎</span>
        </div>

        <div className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full space-y-4">
            <div className="flex items-start gap-3 p-4 rounded-lg bg-amber-500/10 border border-amber-500/30">
              <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-amber-200">运行环境未就绪</p>
                <p className="text-xs text-surface-300 leading-relaxed">{runtime.message}</p>
              </div>
            </div>

            {runtime.reason === 'sidecar-missing' ? (
              <div className="space-y-2">
                <p className="text-xs text-surface-400">在项目根目录执行以下命令完成引擎构建：</p>
                <pre className="text-[11px] bg-black/40 rounded p-3 text-cyan-300 overflow-x-auto">npm run build:xigou</pre>
                <p className="text-[10px] text-surface-500">
                  需要 Xcode Command Line Tools 与 CMake。首次构建约需 1–2 分钟。
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-xs text-surface-400">安装 .NET 运行时（任选其一）：</p>
                <pre className="text-[11px] bg-black/40 rounded p-3 text-cyan-300 overflow-x-auto">
                  {runtime.installHint || 'brew install --cask dotnet-sdk'}
                </pre>
                {runtime.installUrl && (
                  <a
                    href={runtime.installUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-cyan-400 hover:text-cyan-300"
                  >
                    前往官方下载页 <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            )}

            {runtime.sidecar?.found && (
              <p className="text-[10px] text-surface-500">
                引擎已就位：{runtime.sidecar.dir}
              </p>
            )}

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => detect(true)}
                disabled={checking}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white transition-colors"
              >
                {checking ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                重新检测
              </button>
              <button
                type="button"
                onClick={copyDiagnostics}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs bg-white/5 hover:bg-white/10 text-surface-300 transition-colors"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                复制诊断信息
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="h-full flex flex-col bg-surface-900/95 text-surface-100 select-none">
      {/* ── 标题栏 ── */}
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/5 shrink-0">
        <div className="flex items-center gap-2">
          <Hammer className="w-4 h-4 text-cyan-400" />
          <h2 className="text-sm font-semibold text-white/80">析构万理</h2>
          <span className="text-[10px] text-surface-500">本地解包引擎</span>

          {/* 视图切换：解包 / 资源库 */}
          <div className="ml-2 flex items-center rounded bg-white/5 p-0.5" role="tablist" aria-label="视图">
            {[
              { id: 'unpack', label: '解包' },
              { id: 'locate', label: '资源定位' },
              { id: 'library', label: '资源库' },
            ].map((v) => (
              <button
                key={v.id}
                type="button"
                role="tab"
                aria-selected={view === v.id}
                onClick={() => setView(v.id)}
                className={`px-2.5 py-1 rounded text-[11px] transition-colors ${
                  view === v.id ? 'bg-cyan-500/20 text-cyan-200' : 'text-surface-400 hover:text-surface-200'
                }`}
              >
                {v.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-3">
          {/* 模式切换：只在解包视图下有意义 */}
          {view === 'unpack' && (
            <div className="flex items-center rounded bg-white/5 p-0.5" role="tablist" aria-label="模式">
              {[
                { id: 'simple', label: '傻瓜模式' },
                { id: 'advanced', label: '高级模式' },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  role="tab"
                  aria-selected={mode === m.id}
                  onClick={() => setMode(m.id)}
                  className={`px-2.5 py-1 rounded text-[11px] transition-colors ${
                    mode === m.id ? 'bg-cyan-500/20 text-cyan-200' : 'text-surface-400 hover:text-surface-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          )}
          {checking ? (
            <span className="inline-flex items-center gap-1 text-[10px] text-surface-500">
              <Loader2 className="w-3 h-3 animate-spin" /> 检测中
            </span>
          ) : runtime?.ready ? (
            <button
              type="button"
              onClick={() => detect(true)}
              title={`dotnet: ${runtime.dotnetPath}\n运行时: ${(runtime.runtimeVersions || []).join(', ')}`}
              className="inline-flex items-center gap-1 text-[10px] text-emerald-400 hover:text-emerald-300"
            >
              <CheckCircle2 className="w-3 h-3" /> 引擎就绪
            </button>
          ) : null}
        </div>
      </div>

      {/*
        这里刻意用 display 切换而不是条件渲染。
        条件渲染会在切走时**卸载**组件，把任务状态一并丢掉 ——
        实测表现是「解包开始后切到资源库再切回来，进度条没了、也暂停不了」
        （jobId 随组件一起没了，暂停按钮自然无从调用）。
        用 display 保留挂载，事件订阅与任务状态都还在。
        用内联 style 而不是 hidden/flex 类名：两者都是 display，
        同时存在时谁生效取决于 CSS 生成顺序，不可靠。
      */}
      <div className="flex-1 min-h-0" style={{ display: view === 'library' ? 'block' : 'none' }}>
        <XigouLibrary
          api={api}
          initialRoot={libraryRoot || outputDir}
          onPreview={(p) => setPreviewPath(p)}
          onReveal={reveal}
        />
      </div>

      {/* 资源定位：先查「要的东西在哪个包」，再只解那几个包 */}
      <div className="flex-1 min-h-0" style={{ display: view === 'locate' ? 'block' : 'none' }}>
        <XigouLocator
          api={api}
          gameDir={locateGameDir}
          outputDir={outputDir}
          onPickGameDir={pickLocateGameDir}
          onUnpackSelection={handleUnpackSelection}
        />
      </div>

      <div className="flex-1 min-h-0" style={{ display: view === 'unpack' && mode === 'simple' ? 'block' : 'none' }}>
        <XigouSimple
          api={api}
          runtime={runtime}
          onOpenAdvanced={() => setMode('advanced')}
          onOpenLibrary={(dir) => { if (dir) setLibraryRoot(dir); setView('library') }}
        />
      </div>

      <div
        className="flex-1 flex min-h-0"
        style={{ display: view === 'unpack' && mode === 'advanced' ? 'flex' : 'none' }}
      >
        {/* ── 左栏：参数 ── */}
        <div className="w-[320px] shrink-0 border-r border-white/5 overflow-y-auto p-3 space-y-4">
          {/* 输入 */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-medium text-surface-300">输入源</h3>
              <span className="text-[10px] text-surface-500">{inputs.length} 项</span>
            </div>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => pickInput('files')}
                className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded text-[11px] bg-white/5 hover:bg-white/10 text-surface-200 transition-colors"
              >
                <FileImage className="w-3.5 h-3.5" /> 资源包
              </button>
              <button
                type="button"
                onClick={() => pickInput('folder')}
                className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded text-[11px] bg-white/5 hover:bg-white/10 text-surface-200 transition-colors"
              >
                <FolderSearch className="w-3.5 h-3.5" /> 目录
              </button>
            </div>

            {inputs.length === 0 ? (
              <p className="text-[10px] text-surface-500 leading-relaxed">
                建议一次选一两个具体资源包。流式资源（.resS）常与主包分开放置，只加载单个包
                会有部分贴图解不出来；但整个游戏资源目录动辄几十 GB ——
                引擎会把解析结果常驻内存（实测每个 45 MB 资源包约 140 MB 峰值），
                规模过大时会被拒绝启动。「目录」按钮适合指向含若干资源包的小目录。
              </p>
            ) : (
              <ul className="space-y-1">
                {inputs.map((p) => (
                  <li key={p} className="flex items-center gap-1.5 group">
                    <Package className="w-3 h-3 text-surface-500 shrink-0" />
                    <span className="flex-1 text-[10px] text-surface-300 truncate" title={p}>{basename(p)}</span>
                    <button
                      type="button"
                      aria-label={`移除 ${basename(p)}`}
                      onClick={() => setInputs((prev) => prev.filter((x) => x !== p))}
                      className="opacity-0 group-hover:opacity-100 text-surface-500 hover:text-rose-400 text-[11px] transition-opacity"
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* 游戏 */}
          <section className="space-y-2">
            <h3 className="text-[11px] font-medium text-surface-300">游戏</h3>
            <select
              value={game}
              onChange={(e) => { setGame(e.target.value); persist('xigouGame', e.target.value) }}
              className="w-full bg-black/30 border border-white/10 rounded px-2 py-1.5 text-[11px] text-surface-200 outline-none focus:border-cyan-500/50"
            >
              {games.length === 0 && <option value="GI">原神（默认）</option>}
              {games.map((g) => (
                <option key={`${g.name}-${g.display}`} value={g.name}>
                  {g.name} · {g.display}
                </option>
              ))}
            </select>
            <p className="text-[10px] text-surface-500">选错游戏会解出乱码，请与资源包版本对应。</p>
          </section>

          {/* 类型 */}
          <section className="space-y-2">
            <h3 className="text-[11px] font-medium text-surface-300">资源类型</h3>
            <div className="flex flex-wrap gap-1">
              {TYPE_OPTIONS.map((t) => {
                const on = types.includes(t.id)
                return (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleType(t.id)}
                    className={`px-2 py-0.5 rounded text-[10px] border transition-colors ${
                      on
                        ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-200'
                        : 'bg-white/5 border-white/10 text-surface-400 hover:bg-white/10'
                    }`}
                  >
                    {t.label}
                  </button>
                )
              })}
            </div>
            {types.length === 0 && <p className="text-[10px] text-amber-400/80">未选类型将导出全部资源，可能非常耗时。</p>}

            {types.includes('AudioClip') ? (
              <p className="text-[10px] text-surface-500 leading-relaxed">
                已选中「音频」。音频包（<span className="text-surface-400">.pck</span>）走独立链路：
                PTADPCM 会解码为 <span className="text-surface-400">.wav</span>，
                Wwise Vorbis 暂导出为 <span className="text-surface-400">.wem</span>（vgmstream / foobar2000 可直接播放）。
                原神音频包每个上百 MB，且解码后体积约放大 3 倍。
              </p>
            ) : (
              <p className="text-[10px] text-surface-500 leading-relaxed">
                未选中「音频」时，Wwise 音频包（<span className="text-surface-400">.pck</span>）会被整包跳过 ——
                它们不在 Unity 资源包里，走的是独立解析链路。
              </p>
            )}
          </section>

          {/* 过滤 */}
          <section className="space-y-2">
            <h3 className="text-[11px] font-medium text-surface-300">过滤（正则）</h3>
            <input
              value={nameFilter}
              onChange={(e) => setNameFilter(e.target.value)}
              placeholder="名称，如 ^UI_Img_"
              className="w-full bg-black/30 border border-white/10 rounded px-2 py-1.5 text-[11px] text-surface-200 placeholder:text-surface-600 outline-none focus:border-cyan-500/50"
            />
            <input
              value={containerFilter}
              onChange={(e) => setContainerFilter(e.target.value)}
              placeholder="容器路径，如 UI/UI_Img"
              className="w-full bg-black/30 border border-white/10 rounded px-2 py-1.5 text-[11px] text-surface-200 placeholder:text-surface-600 outline-none focus:border-cyan-500/50"
            />
          </section>

          {/* 输出 */}
          <section className="space-y-2">
            <h3 className="text-[11px] font-medium text-surface-300">输出</h3>
            <div className="flex gap-1.5">
              <input
                value={outputDir}
                onChange={(e) => setOutputDir(e.target.value)}
                onBlur={() => persist('xigouOutputDir', outputDir)}
                placeholder="选择导出目录"
                className="flex-1 min-w-0 bg-black/30 border border-white/10 rounded px-2 py-1.5 text-[11px] text-surface-200 placeholder:text-surface-600 outline-none focus:border-cyan-500/50"
              />
              <button
                type="button"
                onClick={pickOutput}
                aria-label="选择导出目录"
                className="px-2 py-1.5 rounded bg-white/5 hover:bg-white/10 text-surface-300 transition-colors"
              >
                <FolderOpen className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <label className="space-y-1">
                <span className="text-[10px] text-surface-500">分组</span>
                <select
                  value={groupAssets}
                  onChange={(e) => { setGroupAssets(e.target.value); persist('xigouGroupAssets', e.target.value) }}
                  className="w-full bg-black/30 border border-white/10 rounded px-1.5 py-1 text-[10px] text-surface-200 outline-none focus:border-cyan-500/50"
                >
                  {GROUP_OPTIONS.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-surface-500">模型格式</span>
                <select
                  value={modelFormat}
                  onChange={(e) => { setModelFormat(e.target.value); persist('xigouModelFormat', e.target.value) }}
                  className="w-full bg-black/30 border border-white/10 rounded px-1.5 py-1 text-[10px] text-surface-200 outline-none focus:border-cyan-500/50"
                >
                  {MODEL_FORMAT_OPTIONS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                </select>
              </label>
            </div>

            <label className="flex items-center gap-1.5 text-[10px] text-surface-400 cursor-pointer">
              <input
                type="checkbox"
                checked={keepDuplicates}
                onChange={(e) => setKeepDuplicates(e.target.checked)}
                className="accent-cyan-500"
              />
              同名资源也保留（自动加序号）
            </label>

            {!keepDuplicates && (
              <p className="text-[10px] text-amber-400/80 leading-relaxed">
                关闭后，同名的资源只会保留第一个。Unity 场景里组件大量重名
                （例如 800 多个 MonoBehaviour 都叫 <span className="text-surface-400">Image</span>），
                实测会丢掉约九成资源。
              </p>
            )}

            <label className="flex items-center gap-1.5 text-[10px] text-surface-400 cursor-pointer">
              <input
                type="checkbox"
                checked={dryRun}
                onChange={(e) => setDryRun(e.target.checked)}
                className="accent-cyan-500"
              />
              仅列出资源，不写盘（试跑）
            </label>
          </section>
        </div>

        {/* ── 右栏：运行与结果 ── */}
        <div className="flex-1 flex flex-col min-w-0">
          {/* 操作条 */}
          <div className="px-3 py-2 border-b border-white/5 space-y-2 shrink-0">
            <div className="flex items-center gap-2">
              {runnable ? (
                <button
                  type="button"
                  onClick={cancel}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs bg-rose-600 hover:bg-rose-500 text-white transition-colors"
                >
                  <Square className="w-3.5 h-3.5" /> 取消
                </button>
              ) : (
                <button
                  type="button"
                  onClick={start}
                  disabled={!canStart}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs bg-cyan-600 hover:bg-cyan-500 disabled:bg-white/5 disabled:text-surface-600 text-white transition-colors"
                >
                  <Play className="w-3.5 h-3.5" /> 开始解包
                </button>
              )}

              <div className="flex items-center gap-2 text-[10px] text-surface-400">
                <span>{PHASE_LABELS[phase] || phase || '待机'}</span>
                <span className="text-surface-600">·</span>
                <span className="text-emerald-400">导出 {counters.exported}</span>
                <span className="text-amber-400/90">跳过 {counters.skipped}</span>
                {counters.assets > 0 && <span className="text-surface-500">资源 {counters.assets}</span>}
              </div>

              <div className="flex-1" />

              {jobState && (
                <span className={`text-[10px] ${
                  jobState === 'succeeded' ? 'text-emerald-400'
                  : jobState === 'failed' ? 'text-rose-400'
                  : jobState === 'cancelled' ? 'text-surface-400'
                  : 'text-cyan-300'
                }`}>
                  {STATE_LABELS[jobState] || jobState}
                </span>
              )}
            </div>

            {/* 进度条 */}
            <div className="h-1.5 rounded-full bg-white/5 overflow-hidden">
              <div
                className={`h-full transition-[width] duration-200 ${
                  jobState === 'failed' ? 'bg-rose-500' : done ? 'bg-emerald-500' : 'bg-cyan-500'
                }`}
                style={{ width: `${Math.min(100, Math.max(0, progress.percent || 0))}%` }}
              />
            </div>

            {summary && (
              <p className="text-[10px] text-surface-400">
                共 {summary.total} 项，导出 {summary.exported}，跳过 {summary.skipped}，用时 {fmtDuration(summary.elapsedMs)}
              </p>
            )}

            {error && (
              <div className="flex items-start gap-1.5 p-2 rounded bg-rose-500/10 border border-rose-500/30">
                <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                <p className="text-[10px] text-rose-200 break-words min-w-0">{error}</p>
              </div>
            )}
          </div>

          {/* 结果区 */}
          <div className="flex-1 grid grid-cols-2 min-h-0">
            {/* 导出结果 */}
            <div className="flex flex-col min-h-0 border-r border-white/5">
              <div className="px-3 py-1.5 border-b border-white/5 flex items-center gap-2 shrink-0">
                <FileImage className="w-3 h-3 text-emerald-400" />
                <span className="text-[10px] font-medium text-surface-300">导出结果</span>
                {textures.length > 0 && <span className="text-[10px] text-surface-500">{textures.length} 张贴图</span>}
              </div>

              <div ref={exportBoxRef} className="flex-1 overflow-y-auto p-2">
                {exported.length === 0 ? (
                  <p className="text-[10px] text-surface-600 text-center py-6">尚无导出结果</p>
                ) : (
                  <ul className="space-y-0.5">
                    {exported.slice().reverse().map((e, i) => {
                      const isTex = e.classId === 'Texture2D' && /\.(png|jpg|jpeg)$/i.test(e.path || '')
                      return (
                        <li key={`${e.path}-${i}`}>
                          <button
                            type="button"
                            onClick={() => (isTex ? setPreviewPath(e.path) : reveal(e.path))}
                            onDoubleClick={() => reveal(e.path)}
                            title={e.path}
                            className="w-full flex items-center gap-1.5 px-1.5 py-1 rounded hover:bg-white/5 text-left transition-colors"
                          >
                            {isTex
                              ? <FileImage className="w-3 h-3 text-emerald-400/80 shrink-0" />
                              : <FileText className="w-3 h-3 text-sky-400/70 shrink-0" />}
                            <span className="flex-1 text-[10px] text-surface-300 truncate">{e.name || basename(e.path)}</span>
                            <span className="text-[9px] text-surface-600 shrink-0">{e.classId}</span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}

                {skipped.length > 0 && (
                  <details className="mt-3">
                    <summary className="text-[10px] text-amber-400/80 cursor-pointer">
                      跳过 {skipped.length} 项
                    </summary>
                    <ul className="mt-1 space-y-1">
                      {skipped.slice().reverse().map((s, i) => (
                        <li key={`${s.name}-${i}`} className="text-[10px] text-surface-500">
                          <span className="text-surface-400">{s.name || s.classId}</span>
                          <span className="text-surface-600"> — {s.reason}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            </div>

            {/* 引擎日志 */}
            <div className="flex flex-col min-h-0">
              <div className="px-3 py-1.5 border-b border-white/5 flex items-center gap-2 shrink-0">
                <Terminal className="w-3 h-3 text-surface-400" />
                <span className="text-[10px] font-medium text-surface-300">引擎日志</span>
                <div className="flex-1" />
                {logs.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setLogs([])}
                    className="text-[10px] text-surface-500 hover:text-surface-300"
                  >
                    清空
                  </button>
                )}
              </div>
              <div ref={logBoxRef} className="flex-1 overflow-y-auto p-2 font-mono">
                {logs.length === 0 ? (
                  <p className="text-[10px] text-surface-600 text-center py-6">尚无日志</p>
                ) : (
                  logs.map((l, i) => (
                    <div
                      key={i}
                      className={`text-[10px] leading-relaxed break-all ${
                        l.level === 'error' ? 'text-rose-400'
                        : l.level === 'warning' ? 'text-amber-400/90'
                        : l.level === 'verbose' ? 'text-surface-600'
                        : 'text-surface-400'
                      }`}
                    >
                      {l.message}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 贴图预览浮层 */}
      {previewPath && (
        <div
          ref={ov.overlayRef}
          role="dialog"
          aria-modal="true"
          aria-label="贴图预览"
          {...ov.overlayProps}
          onMouseDown={(e) => { if (e.target === e.currentTarget) setPreviewPath(null) }}
          className="fixed inset-0 z-[1000] bg-black/80 flex items-center justify-center p-8"
        >
          <XigouPreview path={previewPath} onClose={() => setPreviewPath(null)} onReveal={reveal} />
        </div>
      )}
    </div>
  )
}
