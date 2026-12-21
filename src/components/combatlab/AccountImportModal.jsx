import { useCallback, useEffect, useMemo, useState } from 'react'
import { Download, Loader2, Search, UserRound, X } from 'lucide-react'
import useOverlay from '../../hooks/useOverlay'
import { buildGoodLookups, mapGoodDocument, normalizeLookupKey, parseGoodDocument } from '../../utils/goodImport.mjs'
import { mergeWorldtreeAccounts } from '../../utils/worldtreeAccounts.mjs'
import { elementKey } from '../../utils/combatV2.mjs'
import {
  characterFromWorldTree, defaultAnalysisConfig, makeArtifact, makeLoadout,
  normalizeLabElement, panelFromApiCharacter, weaponFromWorldTree,
} from '../../utils/combatLab.mjs'
import { ElementBadge, EmptyState, LabImage } from './shared.jsx'

function elementOf(value) {
  const key = elementKey(value)
  return normalizeLabElement(key)
}

function findDbWeapon(weapons, weapon) {
  if (!weapon) return null
  if (weapon.id != null) {
    const byId = (weapons || []).find((row) => Number(row.id) === Number(weapon.id))
    if (byId) return byId
  }
  const keys = [weapon.name, weapon.name_zh, weapon.key, weapon.nameEn].filter(Boolean).map(normalizeLookupKey)
  return (weapons || []).find((row) => keys.includes(normalizeLookupKey(row.name_zh)) || keys.includes(normalizeLookupKey(row.name_en))) || null
}

function findDbCharacter(chars, { id, name }) {
  if (id != null) {
    const byId = (chars || []).find((row) => Number(row.id) === Number(id))
    if (byId) return byId
  }
  const key = normalizeLookupKey(name)
  return (chars || []).find((row) => normalizeLookupKey(row.name_zh) === key || normalizeLookupKey(row.name_en) === key) || null
}

export default function AccountImportModal({
  open, onClose, onImport, chars = [], weapons = [], artifactSets = [], mainStatTable = null, setLookup = null,
}) {
  const ov = useOverlay({ open, onClose, label: '从世界树账号导入角色' })
  const [loading, setLoading] = useState(false)
  const [accounts, setAccounts] = useState([])
  const [selectedUid, setSelectedUid] = useState('')
  const [accountData, setAccountData] = useState(null)
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const [importing, setImporting] = useState('')

  const goodLookups = useMemo(() => buildGoodLookups({
    characters: chars,
    weapons,
    artifacts: artifactSets,
  }), [chars, weapons, artifactSets])

  const loadAccounts = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [apiRes, goodRes] = await Promise.all([
        window.electronAPI?.genshinListAccounts?.() || Promise.resolve(null),
        window.electronAPI?.goodImportList?.() || Promise.resolve(null),
      ])
      const apiAccounts = apiRes?.success ? (apiRes.accounts || []) : []
      const snapshots = goodRes?.success ? (goodRes.snapshots || []) : []
      const merged = mergeWorldtreeAccounts(apiAccounts, snapshots).accounts
      setAccounts(merged)
      if (merged.length && !selectedUid) setSelectedUid(String(merged[0].uid))
    } catch (e) {
      setError(e.message || '读取账号失败')
    } finally {
      setLoading(false)
    }
  }, [selectedUid])

  useEffect(() => {
    if (!open) return
    setSearch('')
    setAccountData(null)
    setSelectedUid('')
    loadAccounts()
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open || !selectedUid) return
    let cancelled = false
    setLoading(true)
    setError('')
    setAccountData(null)
    ;(async () => {
      try {
        const [apiRes, goodRes] = await Promise.all([
          window.electronAPI?.genshinGetAccount?.(selectedUid) || Promise.resolve(null),
          window.electronAPI?.goodImportLatest?.(selectedUid) || Promise.resolve(null),
        ])
        if (cancelled) return
        const apiAccount = apiRes?.success ? apiRes.account : null
        const snapshot = goodRes?.success ? goodRes.snapshot : null
        let good = null
        if (snapshot?.text) {
          const parsed = parseGoodDocument(snapshot.text)
          if (parsed.ok) good = mapGoodDocument(parsed.data, goodLookups)
        }
        setAccountData({ apiAccount, snapshot, good })
      } catch (e) {
        if (!cancelled) setError(e.message || '加载账号失败')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [open, selectedUid, goodLookups])

  const characterRows = useMemo(() => {
    if (!accountData) return []
    const apiAccount = accountData.apiAccount
    const good = accountData.good
    const summaries = apiAccount?.data?.characters?.data?.list || []
    const details = apiAccount?.data?.characterDetail?.data?.list || []
    const detailMap = new Map(details.map((detail) => [Number(detail?.base?.id), detail]))
    const goodList = good?.characters || []
    const goodByName = new Map(goodList.map((item) => [normalizeLookupKey(item.name), item]))
    const goodById = new Map(goodList.filter((item) => item.id != null).map((item) => [Number(item.id), item]))
    const rows = []
    const seen = new Set()
    for (const summary of summaries) {
      const id = Number(summary.id)
      const detail = detailMap.get(id) || null
      const goodCharacter = goodById.get(id) || goodByName.get(normalizeLookupKey(summary.name)) || null
      seen.add(id)
      rows.push({
        id,
        name: detail?.base?.name || summary.name,
        element: elementOf(detail?.base?.element || summary.element),
        level: Number(detail?.base?.level || summary.level) || 90,
        rarity: Number(detail?.base?.rarity || summary.rarity) || 5,
        constellation: Number(detail?.base?.actived_constellation_num || summary.actived_constellation_num) || 0,
        detail,
        goodCharacter,
        source: detail ? '米游社' : '摘要',
      })
    }
    for (const item of goodList) {
      const id = Number(item.id)
      if (Number.isFinite(id) && seen.has(id)) continue
      const nameKey = normalizeLookupKey(item.name)
      if (rows.some((row) => normalizeLookupKey(row.name) === nameKey)) continue
      rows.push({
        id: Number.isFinite(id) ? id : null,
        name: item.name,
        element: elementOf(item.element),
        level: Number(item.level) || 90,
        rarity: Number(item.rarity) || 5,
        constellation: Number(item.constellation) || 0,
        detail: null,
        goodCharacter: item,
        source: 'GOOD',
      })
    }
    const query = search.trim().toLowerCase()
    return rows
      .filter((row) => !query || String(row.name || '').toLowerCase().includes(query))
      .sort((a, b) => (b.rarity - a.rarity) || String(a.name).localeCompare(String(b.name), 'zh'))
  }, [accountData, search])

  const importCharacter = async (row) => {
    if (!row || importing) return
    setImporting(String(row.id || row.name))
    try {
      const uid = selectedUid
      const account = accounts.find((item) => String(item.uid) === String(uid))
      const dbCharacter = findDbCharacter(chars, { id: row.id, name: row.name })
      const element = elementOf(row.element || dbCharacter?.element_name)
      const character = characterFromWorldTree(
        {
          id: row.id,
          name: row.name,
          element,
          rarity: row.rarity,
          actived_constellation_num: row.constellation,
        },
        dbCharacter,
        row.detail,
        row.goodCharacter,
      )
      const good = accountData?.good
      const goodWeapon = good?.weapons?.find((item) => (
        (row.goodCharacter?.key && item.location === row.goodCharacter.key)
        || (row.id != null && Number(item.locationId) === Number(row.id))
      )) || null
      const apiWeapon = row.detail?.weapon || null
      const rawWeapon = apiWeapon || goodWeapon
      const dbWeapon = findDbWeapon(weapons, rawWeapon)
      const weapon = weaponFromWorldTree(rawWeapon, dbWeapon)

      let rawArtifacts = []
      if (row.detail?.relics?.length) rawArtifacts = row.detail.relics
      else if (good && row.goodCharacter?.key) {
        rawArtifacts = (good.artifacts || []).filter((item) => (
          item.location === row.goodCharacter.key
          || (row.id != null && Number(item.locationId) === Number(row.id))
          || (row.name && item.locationName === row.name)
        ))
      }
      const artifacts = rawArtifacts
        .map((item) => makeArtifact(item, { mainStatTable, setLookup }))
        .filter(Boolean)

      const snapshotPanel = row.detail ? panelFromApiCharacter(row.detail, element) : null
      const loadout = makeLoadout({
        dbCharacter,
        element,
        level: character.level,
        weapon,
        artifacts,
        snapshot: snapshotPanel ? { active: true, source: 'miyoushe', panel: snapshotPanel } : null,
        analysis: defaultAnalysisConfig(element),
        name: `${character.name} · ${row.source === 'GOOD' ? 'GOOD' : '米游社'}导入`,
        sourceKey: `account:${uid}:${row.id || row.name}`,
        sourceLabel: `世界树账号 ${uid}`,
      })
      loadout.character = character
      loadout.accountUid = String(uid || '')
      loadout.accountName = account?.nickname || '世界树账号'
      onImport?.(loadout)
      onClose?.()
    } catch (e) {
      setError(e.message || '导入角色失败')
    } finally {
      setImporting('')
    }
  }

  if (!open) return null

  return (
    <div
      ref={ov.overlayRef}
      {...ov.overlayProps}
      data-overlay
      className="absolute inset-0 z-[80] flex items-center justify-center bg-black/65 p-3"
    >
      <section
        data-ui-glass-dialog=""
        className="flex h-[min(780px,94%)] w-[min(1080px,97%)] flex-col overflow-hidden rounded-xl border border-surface-600/60 bg-surface-950 shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex shrink-0 items-center gap-2 border-b border-surface-700/50 px-3.5 py-2.5">
          <UserRound className="h-4 w-4 text-amber-300" />
          <div className="min-w-0 flex-1">
            <h2 className="text-[12px] font-semibold text-surface-100">从世界树账号导入角色</h2>
            <p className="text-[9px] text-surface-500">导入当前面板、武器与圣遗物，导入后可任意改基础值 / 换装；不会修改原账号数据。</p>
          </div>
          <button type="button" onClick={onClose} aria-label="关闭导入" className="rounded p-1 text-surface-400 hover:bg-surface-800 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex min-h-0 flex-1">
          <aside className="flex w-52 shrink-0 flex-col border-r border-surface-700/40">
            <div className="border-b border-surface-800/60 px-2 py-1.5 text-[9px] text-surface-500">
              账号（{accounts.length}）
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
              {loading && accounts.length === 0 ? (
                <div className="flex items-center justify-center gap-1 py-8 text-[10px] text-surface-400"><Loader2 className="h-3.5 w-3.5 animate-spin" />读取中…</div>
              ) : accounts.length === 0 ? (
                <div className="px-2 py-8 text-center text-[10px] leading-relaxed text-surface-500">
                  世界树还没有账号数据。先到世界树扫码登录或导入 GOOD，再回来。
                </div>
              ) : accounts.map((account) => {
                const active = String(account.uid) === String(selectedUid)
                return (
                  <button
                    key={account.uid}
                    type="button"
                    onClick={() => setSelectedUid(String(account.uid))}
                    className={`mb-1 flex w-full flex-col gap-0.5 rounded-lg border px-2 py-1.5 text-left transition-colors ${
                      active ? 'border-amber-400/50 bg-amber-500/10' : 'border-transparent hover:border-surface-700 hover:bg-surface-800/50'
                    }`}
                  >
                    <span className="truncate text-[10px] font-medium text-surface-100">{account.nickname || '未命名账号'}</span>
                    <span className="text-[8px] text-surface-500">UID {account.uid}{account.good ? ' · GOOD' : ''}</span>
                  </button>
                )
              })}
            </div>
          </aside>

          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex shrink-0 items-center gap-2 border-b border-surface-800/60 px-3 py-2">
              <label className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-surface-700/60 bg-surface-800/60 px-2">
                <Search className="h-3 w-3 shrink-0 text-surface-500" />
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="搜索角色"
                  className="min-w-0 flex-1 bg-transparent text-[10px] text-surface-100 placeholder:text-surface-600 focus:outline-none"
                />
              </label>
              <span className="shrink-0 text-[9px] text-surface-500">{characterRows.length} 名</span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
              {error && <div className="mb-2 rounded border border-red-500/30 bg-red-500/10 px-2 py-1 text-[9px] text-red-200">{error}</div>}
              {loading ? (
                <div className="flex items-center justify-center gap-1 py-16 text-[10px] text-surface-400"><Loader2 className="h-4 w-4 animate-spin" />正在读取角色与圣遗物…</div>
              ) : !selectedUid ? (
                <EmptyState title="选择一个账号" hint="左侧会列出扫码账号与 GOOD 快照；同一个 UID 会自动合并。" />
              ) : characterRows.length === 0 ? (
                <EmptyState title="没有可导入的角色" hint="该账号可能还没有角色快照，或 GOOD 文件里没有角色。" />
              ) : (
                <div className="grid gap-1.5 sm:grid-cols-2 xl:grid-cols-3">
                  {characterRows.map((row) => (
                    <button
                      key={`${row.id || row.name}`}
                      type="button"
                      disabled={Boolean(importing)}
                      onClick={() => importCharacter(row)}
                      className="flex min-w-0 items-center gap-2 rounded-lg border border-surface-700/45 bg-surface-900/50 p-2 text-left transition-colors hover:border-amber-400/50 hover:bg-amber-500/5 disabled:opacity-50"
                    >
                      <LabImage file={row.goodCharacter?.cardArt || row.detail?.base?.icon || ''} alt={row.name} className="h-10 w-10 shrink-0 rounded-lg" fallback={<span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-surface-800 text-[13px] font-semibold text-surface-400">{(row.name || '?').slice(0, 1)}</span>} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1">
                          <span className="truncate text-[11px] font-medium text-surface-100">{row.name}</span>
                          <ElementBadge element={row.element} />
                        </span>
                        <span className="mt-0.5 block text-[9px] text-surface-500">
                          Lv.{row.level} · C{row.constellation} · {row.source}
                        </span>
                        <span className="block truncate text-[8px] text-surface-500">
                          {row.detail ? '含米游社面板 / 圣遗物' : row.goodCharacter ? '按 GOOD 装备估算' : '仅角色摘要'}
                        </span>
                      </span>
                      {importing === String(row.id || row.name)
                        ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-amber-300" />
                        : <Download className="h-3.5 w-3.5 shrink-0 text-amber-300/70" />}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}
