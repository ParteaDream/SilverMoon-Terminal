import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  AlertTriangle, CheckCircle2, Database, ExternalLink, FileJson, History, Loader2,
  RefreshCw, Trash2, Upload, User, X,
} from 'lucide-react'
import { useDb } from '../context/DbContext'
import {
  buildGoodLookups, mapGoodDocument, parseGoodDocument, summarizeMapped,
} from '../utils/goodImport.mjs'

const EMPTY_LOOKUPS = buildGoodLookups({})

function fmtTime(value) {
  return (value || '').replace('T', ' ').slice(0, 19) || '未知'
}

function CountCard({ label, value, sub }) {
  return (
    <div className="rounded-lg border border-surface-700/40 bg-surface-800/40 px-2.5 py-2">
      <div className="text-[9px] text-surface-500">{label}</div>
      <div className="mt-0.5 text-[15px] font-bold text-surface-100">{value}</div>
      {sub && <div className="text-[8px] text-surface-500 truncate">{sub}</div>}
    </div>
  )
}

function UnknownList({ title, keys }) {
  if (!keys.length) return null
  const shown = keys.slice(0, 8)
  return (
    <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 px-2.5 py-2">
      <div className="flex items-center gap-1 text-[9px] text-amber-400">
        <AlertTriangle className="w-3 h-3" />{title} {keys.length} 个未匹配
      </div>
      <div className="mt-1 flex flex-wrap gap-1">
        {shown.map((key) => (
          <span key={key} className="px-1.5 py-0.5 rounded bg-surface-900/60 border border-amber-500/20 text-[8px] text-amber-300/90 font-mono">{key}</span>
        ))}
        {keys.length > shown.length && <span className="text-[8px] text-surface-500">+{keys.length - shown.length}</span>}
      </div>
    </div>
  )
}

export default function GoodImportModal({ onClose, initialUid = '', accountUids = [], onSaved }) {
  const { query } = useDb()
  const [lookups, setLookups] = useState(EMPTY_LOOKUPS)
  const [doc, setDoc] = useState(null) // { fileName, text, parsed, mapped, summary }
  const [uid, setUid] = useState(initialUid ? String(initialUid) : '')
  const [snapshots, setSnapshots] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [syncPrompt, setSyncPrompt] = useState(null)
  const [dragOver, setDragOver] = useState(false)
  const [scannerRelease, setScannerRelease] = useState(null)
  const [scannerChecking, setScannerChecking] = useState(false)
  const inputRef = useRef(null)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const [chars, weapons, artifacts] = await Promise.all([
          query('SELECT id, name_zh, name_en, rarity, character_type FROM characters'),
          query('SELECT id, name_zh, name_en, rarity FROM weapons'),
          query('SELECT id, name_zh, name_en, max_rarity FROM artifacts'),
        ])
        if (cancelled) return
        setLookups(buildGoodLookups({
          characters: chars?.data || [],
          weapons: weapons?.data || [],
          artifacts: artifacts?.data || [],
        }))
      } catch (_) { /* 参考库不可用时仍可保存原文 */ }
    })()
    return () => { cancelled = true }
  }, [query])

  const loadSnapshots = useCallback(async () => {
    try {
      const result = await window.electronAPI?.goodImportList?.()
      if (result?.success) setSnapshots(result.snapshots || [])
    } catch (_) {}
  }, [])

  useEffect(() => { loadSnapshots() }, [loadSnapshots])

  const checkScannerRelease = useCallback(async () => {
    if (scannerChecking) return
    setScannerChecking(true)
    try {
      const res = await window.electronAPI?.checkGoodscannerRelease?.()
      if (res?.success) {
        setScannerRelease(res)
        setNotice(`GOODScanner 最新版 ${res.tag || '未知'}${res.publishedAt ? `（${res.publishedAt.slice(0, 10)}）` : ''}`)
      } else {
        setError('检查 GOODScanner 版本失败：' + (res?.error || '未知错误'))
      }
    } catch (e) {
      setError('检查 GOODScanner 版本失败：' + (e.message || '未知错误'))
    } finally {
      setScannerChecking(false)
    }
  }, [scannerChecking])

  // 参考库查询是异步的；如果用户在查询完成前就选了文件，查询完成后再映射一次。
  const docRef = useRef(null)
  useEffect(() => { docRef.current = doc }, [doc])
  useEffect(() => {
    const current = docRef.current
    if (!current?.text) return
    const parsed = parseGoodDocument(current.text)
    if (!parsed.ok) return
    const mapped = mapGoodDocument(parsed.data, lookups)
    setDoc((prev) => (prev ? { ...prev, mapped, summary: summarizeMapped(mapped) } : prev))
  }, [lookups])

  useEffect(() => {
    const onKeyDown = (event) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  useEffect(() => {
    if (!notice) return undefined
    const timer = setTimeout(() => setNotice(''), 3000)
    return () => clearTimeout(timer)
  }, [notice])

  const acceptText = useCallback((text, fileName) => {
    setError('')
    setNotice('')
    const parsed = parseGoodDocument(text)
    if (!parsed.ok) { setError(parsed.error); return }
    const mapped = mapGoodDocument(parsed.data, lookups)
    if (parsed.envelope?.uid) setUid((prev) => prev || String(parsed.envelope.uid))
    setDoc({
      fileName: fileName || 'GOOD 数据',
      text,
      parsed,
      mapped,
      summary: summarizeMapped(mapped),
    })
  }, [lookups])

  const readFile = useCallback(async (file) => {
    if (!file) return
    if (!/\.json$/i.test(file.name || '')) { setError('请选择 .json 文件'); return }
    if (file.size > 64 * 1024 * 1024) { setError('文件超过 64 MB，已拒绝'); return }
    try {
      acceptText(await file.text(), file.name)
    } catch (e) { setError(`读取文件失败：${e.message}`) }
  }, [acceptText])

  const pickFile = useCallback(async () => {
    setError('')
    try {
      if (window.electronAPI?.goodImportPick) {
        const result = await window.electronAPI.goodImportPick()
        if (result?.canceled) return
        if (!result?.success) { setError(result?.error || '读取文件失败'); return }
        acceptText(result.text, result.fileName)
        return
      }
    } catch (e) { setError(e.message); return }
    inputRef.current?.click()
  }, [acceptText])

  const save = useCallback(async () => {
    if (!doc) return
    if (!window.electronAPI?.goodImportSave) { setError('当前环境不支持保存到 user.db'); return }
    setBusy(true); setError('')
    try {
      const result = await window.electronAPI.goodImportSave({
        text: doc.text,
        uid: uid.trim(),
        source: doc.fileName,
        stats: doc.summary,
        capturedAt: doc.parsed?.envelope?.capturedAtUnix ?? null,
        captureStartedAt: doc.parsed?.envelope?.captureStartedAtUnix ?? null,
        elapsedMs: doc.parsed?.envelope?.elapsedMs ?? null,
      })
      if (!result?.success) { setError(result?.error || '保存失败'); return }
      setNotice('已保存到本地快照')
      setSyncPrompt({ snapshotId: result.id, uid: uid.trim() })
      await loadSnapshots()
      onSaved?.({ id: result.id, uid: uid.trim() })
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }, [doc, uid, loadSnapshots])

  const viewSnapshot = useCallback(async (id) => {
    setBusy(true); setError('')
    try {
      const result = await window.electronAPI?.goodImportGet?.(id)
      if (!result?.success) { setError(result?.error || '读取快照失败'); return }
      const snapshot = result.snapshot
      setUid(snapshot.uid || '')
      acceptText(snapshot.text, snapshot.source || '快照')
      setNotice(`已载入快照 ${fmtTime(snapshot.created_at)}`)
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }, [acceptText])

  const deleteSnapshot = useCallback(async (id) => {
    if (!confirm('删除这份 GOOD 快照？')) return
    try {
      const result = await window.electronAPI?.goodImportDelete?.(id)
      if (!result?.success) { setError(result?.error || '删除失败'); return }
      await loadSnapshots()
    } catch (e) { setError(e.message) }
  }, [loadSnapshots])

  const coverage = useMemo(() => {
    if (!doc) return null
    const total = doc.summary.characters + doc.summary.weapons + doc.summary.artifacts
    const matched = doc.summary.matched.characters + doc.summary.matched.weapons + doc.summary.matched.artifacts
    return { total, matched, pct: total ? Math.round((matched / total) * 100) : 100 }
  }, [doc])

  const modal = (
    <div className="fixed inset-0 z-[100000] flex items-center justify-center bg-black/70 p-4 animate-fade-in"
      onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div data-ui-glass-dialog="" className="w-[min(980px,94vw)] max-h-[88vh] flex flex-col rounded-xl border border-surface-700/50 bg-surface-900 shadow-2xl overflow-hidden"
        onClick={(event) => event.stopPropagation()}>
        <div className="flex items-center gap-2 px-3.5 py-2.5 border-b border-surface-700/40 shrink-0">
          <FileJson className="w-4 h-4 text-green-400" />
          <div className="flex-1 min-w-0">
            <div className="text-[12px] font-semibold text-surface-100">导入 GOOD 数据</div>
            <div className="text-[8px] text-surface-500">读取 GGScanner / yas 导出的 GOOD v3 JSON；终端只负责导入，不负责抓包</div>
          </div>
          <button onClick={onClose} className="p-1 rounded text-surface-500 hover:text-surface-200 hover:bg-surface-800"><X className="w-3.5 h-3.5" /></button>
        </div>

        {(error || notice) && (
          <div className={`mx-3 mt-2 px-2.5 py-1.5 rounded-lg border text-[9px] ${error ? 'bg-red-500/10 border-red-500/25 text-red-400' : 'bg-green-500/10 border-green-500/25 text-green-400'}`}>
            {error || notice}
          </div>
        )}

        {syncPrompt && (
          <div className="mx-3 mt-2 px-2.5 py-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 text-[9px] text-sky-200 flex flex-wrap items-center gap-2">
            <span className="flex-1 min-w-[180px]">是否用这份 GOOD 更新其他应用的账号数据？世界树、养成计算器会一起更新。</span>
            <button onClick={() => {
              window.dispatchEvent(new CustomEvent('good-data-updated', { detail: syncPrompt }))
              setSyncPrompt(null)
              setNotice('已同步更新其他应用')
            }} className="px-2 py-0.5 rounded bg-sky-600 hover:bg-sky-500 text-white">全部更新</button>
            <button onClick={() => setSyncPrompt(null)} className="px-2 py-0.5 rounded bg-surface-800 text-surface-400 hover:text-surface-200">仅保存</button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-3 grid gap-3 md:grid-cols-[1.15fr_.85fr]">
          {/* 左：导入/预览 */}
          <div className="space-y-2.5 min-w-0">
            <div
              onDragOver={(event) => { event.preventDefault(); setDragOver(true) }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(event) => { event.preventDefault(); setDragOver(false); readFile(event.dataTransfer.files?.[0]) }}
              onClick={pickFile}
              className={`cursor-pointer rounded-xl border-2 border-dashed px-3 py-5 text-center transition-colors ${dragOver ? 'border-green-500/60 bg-green-500/10' : 'border-surface-700/50 bg-surface-800/20 hover:border-surface-600'}`}>
              <Upload className="w-6 h-6 mx-auto text-surface-500" />
              <div className="mt-1.5 text-[10px] text-surface-300">{doc ? doc.fileName : '点击选择，或把 GOOD JSON 拖到这里'}</div>
              <div className="mt-0.5 text-[8px] text-surface-500">支持 GGScanner 的 genshin_export_*.json（format=GOOD, version=3）</div>
            </div>

            {doc && (
              <>
                {doc.parsed?.envelope?.capturedAtUnix && (
                  <div className="text-[9px] text-surface-500">
                    抓包时间：{new Date(Number(doc.parsed.envelope.capturedAtUnix) * 1000).toLocaleString('zh-CN', { hour12: false })}
                    {doc.parsed.envelope.elapsedMs ? `（用时 ${Math.round(Number(doc.parsed.envelope.elapsedMs) / 1000)} 秒）` : ''}
                  </div>
                )}
                <div className="grid grid-cols-4 gap-1.5">
                  <CountCard label="角色" value={doc.summary.characters} sub={`匹配 ${doc.summary.matched.characters}`} />
                  <CountCard label="武器" value={doc.summary.weapons} sub={`匹配 ${doc.summary.matched.weapons}`} />
                  <CountCard label="圣遗物" value={doc.summary.artifacts} sub={`匹配 ${doc.summary.matched.artifacts}`} />
                  <CountCard label="成就" value={doc.summary.exportedAchievements ? doc.summary.achievements : '—'} sub={doc.summary.exportedAchievements ? '已导出' : '未包含'} />
                </div>

                {(doc.summary.materials != null || doc.summary.currencies != null) && (
                  <div className="rounded-lg border border-surface-700/40 bg-surface-800/30 px-2.5 py-1.5 text-[9px] text-surface-400">
                    材料 <span className="text-surface-200">{doc.summary.materials ?? 0}</span> 种
                    {doc.summary.currencies ? <span> · 货币 <span className="text-amber-300">{doc.summary.currencies}</span> 项</span> : null}
                  </div>
                )}

                <div className="rounded-lg border border-surface-700/40 bg-surface-800/30 px-2.5 py-2">
                  <div className="flex items-center justify-between text-[9px]">
                    <span className="text-surface-400">本地参考库匹配</span>
                    <span className={coverage.pct === 100 ? 'text-green-400' : 'text-amber-400'}>{coverage.matched}/{coverage.total} · {coverage.pct}%</span>
                  </div>
                  <div className="mt-1 h-1.5 rounded-full bg-surface-900 overflow-hidden">
                    <div className={`h-full rounded-full ${coverage.pct === 100 ? 'bg-green-500' : 'bg-amber-500'}`} style={{ width: `${coverage.pct}%` }} />
                  </div>
                  <div className="mt-1 text-[8px] text-surface-500">未匹配的 key 会保留在快照里，不会丢失；后续补映射后可重新解析。</div>
                </div>

                {(doc.summary.unknownTotal > 0) && (
                  <div className="space-y-1.5">
                    <UnknownList title="角色" keys={doc.mapped.unknown.characters} />
                    <UnknownList title="武器" keys={doc.mapped.unknown.weapons} />
                    <UnknownList title="圣遗物套装" keys={doc.mapped.unknown.artifacts} />
                  </div>
                )}

                <div className="rounded-lg border border-surface-700/40 bg-surface-800/30 px-2.5 py-2 space-y-1.5">
                  <label className="flex items-center gap-1.5 text-[9px] text-surface-400">
                    <User className="w-3 h-3" />绑定 UID（用于并入世界树账号）
                  </label>
                  <input value={uid} list="good-account-uids" onChange={(event) => setUid(event.target.value.replace(/[^\d]/g, '').slice(0, 12))}
                    placeholder="例如 100000000；留空则保存为未绑定快照"
                    className="w-full px-2 py-1 rounded bg-surface-900 border border-surface-700/50 text-[10px] text-surface-200 placeholder:text-surface-600 focus:outline-none focus:border-green-500/50" />
                  <datalist id="good-account-uids">
                    {accountUids.filter(Boolean).map((accountUid) => <option key={accountUid} value={String(accountUid)} />)}
                  </datalist>
                  <div className="text-[8px] text-surface-600">填了 UID 才会出现在账号列表；留空则进入首页的「未绑定 GOOD 快照」。</div>
                  <div className="flex items-center gap-1.5">
                    <button onClick={save} disabled={busy}
                      className="flex items-center gap-1 px-2.5 py-1 rounded bg-green-600 hover:bg-green-500 disabled:opacity-50 text-white text-[10px]">
                      {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Database className="w-3 h-3" />}保存快照
                    </button>
                    <span className="text-[8px] text-surface-500">原文写入 user.db，不上传网络</span>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* 右：历史快照 */}
          <div className="min-w-0 flex flex-col rounded-lg border border-surface-700/40 bg-surface-800/20 overflow-hidden">
            <div className="flex items-center gap-1.5 px-2.5 py-2 border-b border-surface-700/30 text-[9px] text-surface-400">
              <History className="w-3 h-3" />历史快照<span className="text-surface-600">{snapshots.length}</span>
            </div>
            <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
              {!snapshots.length && <div className="text-center text-[9px] text-surface-600 py-6">还没有导入过 GOOD 数据</div>}
              {snapshots.map((snapshot) => {
                const stats = snapshot.stats || {}
                return (
                  <div key={snapshot.id} className="rounded-lg border border-surface-700/30 bg-surface-900/40 px-2 py-1.5 hover:border-surface-600/60">
                    <div className="flex items-center gap-1">
                      <FileJson className="w-3 h-3 text-green-400/80 shrink-0" />
                      <span className="flex-1 min-w-0 text-[9px] text-surface-200 truncate">{snapshot.source || 'GOOD 数据'}</span>
                      <button onClick={() => viewSnapshot(snapshot.id)} className="text-[8px] text-green-400/80 hover:text-green-300 px-1">查看</button>
                      <button onClick={() => deleteSnapshot(snapshot.id)} className="text-surface-600 hover:text-red-400"><Trash2 className="w-2.5 h-2.5" /></button>
                    </div>
                    <div className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-[8px] text-surface-500">
                      <span>{snapshot.uid ? `UID ${snapshot.uid}` : '未绑定'}</span>
                      <span>角色 {stats.characters ?? '—'} · 武器 {stats.weapons ?? '—'} · 圣遗物 {stats.artifacts ?? '—'}</span>
                      <span>{fmtTime(snapshot.created_at)}{snapshot.captured_at ? ` · 抓包 ${new Date(snapshot.captured_at * 1000).toLocaleString('zh-CN', { hour12: false })}` : ''}</span>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>

        <div className="px-3.5 py-2 border-t border-surface-700/30 text-[8px] text-surface-600 flex flex-col gap-0.5 shrink-0">
          <div className="flex items-center gap-1"><CheckCircle2 className="w-2.5 h-2.5 text-green-500/70" />GOOD 快照保存在本机 user.db；导入不会修改角色/武器/圣遗物参考库。</div>
          <div className="flex flex-wrap items-center gap-1">
            <span>抓包：打开独立项目 GOODScanner-mac → 双击 ggcapture-gui.command；本弹窗只负责读取结果。</span>
            <button type="button" onClick={() => window.electronAPI?.openExternal('https://github.com/Anyrainel/GOODScanner/releases')}
              className="inline-flex items-center gap-0.5 rounded border border-sky-500/25 bg-sky-500/10 px-1.5 py-0.5 text-[8px] text-sky-300 hover:bg-sky-500/20 hover:text-sky-200 transition-colors"
              title="打开 GOODScanner 的 GitHub Releases 获取页面">
              获取 GOODScanner <ExternalLink className="h-2.5 w-2.5" />
            </button>
            <button type="button" onClick={checkScannerRelease} disabled={scannerChecking}
              className="inline-flex items-center gap-0.5 rounded border border-surface-700 bg-surface-800/60 px-1.5 py-0.5 text-[8px] text-surface-400 hover:text-surface-200 hover:bg-surface-700/60 disabled:opacity-50 transition-colors"
              title="读取 GOODScanner 的最新 GitHub Release">
              {scannerChecking ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : <RefreshCw className="h-2.5 w-2.5" />}
              {scannerRelease ? `最新 ${scannerRelease.tag}` : '检查新版'}
            </button>
          </div>
        </div>
      </div>

      <input ref={inputRef} type="file" accept=".json,application/json" className="hidden"
        onChange={(event) => { readFile(event.target.files?.[0]); event.target.value = '' }} />
    </div>
  )

  return createPortal(modal, document.body)
}
