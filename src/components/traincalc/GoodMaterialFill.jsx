import { useState } from 'react'
import { Boxes, FileJson } from 'lucide-react'
import AccountPicker from './AccountPicker'
import GoodImportModal from '../GoodImportModal'
import { buildGoodOwned, listGoodAccounts, loadLatestGood } from '../../utils/goodAccounts.mjs'

/** 从 GOOD 账号快照读取材料数量，填入养成计算器的「已有」。 */
export default function GoodMaterialFill({ rows, owned, onFill, compact = false }) {
  const [open, setOpen] = useState(false)
  const [accounts, setAccounts] = useState([])
  const [loading, setLoading] = useState(false)
  const [filling, setFilling] = useState(null)
  const [notice, setNotice] = useState(null)
  const [showImport, setShowImport] = useState(false)

  const openPicker = async () => {
    setNotice(null)
    setOpen(true)
    setLoading(true)
    try {
      setAccounts(await listGoodAccounts())
    } catch (_) {
      setAccounts([])
    }
    setLoading(false)
  }

  const pick = async (uid) => {
    setFilling(uid)
    setNotice(null)
    try {
      const latest = await loadLatestGood(uid)
      if (!latest) { setNotice({ type: 'error', text: '该账号没有 GOOD 快照' }); return }
      const materials = latest.parsed?.data?.materials
      if (!materials?.length) {
        setNotice({ type: 'error', text: '该 GOOD 快照没有材料数据（需新版抓包）' })
        return
      }
      const result = buildGoodOwned(latest.parsed, rows, owned)
      onFill(result.owned)
      let text = `已填入 ${result.matched} 项材料`
      if (result.moraMissing) {
        text += result.keptMora != null
          ? `；GOOD 快照不含摩拉，已保留原有 ${result.keptMora.toLocaleString()} 摩拉`
          : '；GOOD 快照不含摩拉，需手动填写'
      }
      setNotice({ type: result.moraMissing ? 'warn' : 'ok', text })
      setTimeout(() => setOpen(false), result.moraMissing ? 1200 : 500)
    } catch (error) {
      setNotice({ type: 'error', text: error.message || String(error) })
    } finally {
      setFilling(null)
    }
  }

  return (
    <>
      <button type="button" onClick={openPicker} disabled={!rows?.length}
        className={`px-2 py-0.5 rounded-lg text-[10px] bg-white/10 hover:bg-white/20 text-surface-300 transition-colors flex items-center gap-1 disabled:opacity-40 ${compact ? '' : 'shrink-0'}`}
        title="从 GOOD 账号快照填入已有材料">
        <Boxes className="w-3 h-3" />填入已有材料
      </button>
      <button type="button" onClick={() => setShowImport(true)}
        className="px-2 py-0.5 rounded-lg text-[10px] bg-sky-500/10 hover:bg-sky-500/20 text-sky-300 border border-sky-500/25 transition-colors flex items-center gap-1"
        title="导入新的 GOOD 并让其他应用同步更新">
        <FileJson className="w-3 h-3" />GOOD
      </button>
      {notice && !open && (
        <span title={notice.text} className={`text-[9px] min-w-0 max-w-[280px] truncate ${
          notice.type === 'error' ? 'text-red-400' : notice.type === 'warn' ? 'text-amber-400' : 'text-green-400'
        }`}>{notice.text}</span>
      )}
      {showImport && (
        <GoodImportModal
          onClose={() => setShowImport(false)}
          onSaved={async () => {
            setAccounts(await listGoodAccounts())
          }}
        />
      )}
      <AccountPicker
        open={open}
        mode="materials"
        onClose={() => setOpen(false)}
        onPick={pick}
        onRefresh={async () => {
          setLoading(true)
          try { setAccounts(await listGoodAccounts()) } catch (_) { setAccounts([]) }
          setLoading(false)
        }}
        accounts={accounts}
        loading={loading}
        filling={filling}
        notice={notice}
      />
    </>
  )
}
