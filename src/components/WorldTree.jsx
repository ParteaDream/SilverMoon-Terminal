import { useNavigate } from 'react-router-dom'
import { createPortal } from 'react-dom'
import { useState, useEffect, useCallback, useMemo, useRef, useLayoutEffect } from 'react'
import useElementWidth, { columnsForWidth } from '../hooks/useElementWidth'
import useLiveDaily from '../hooks/useLiveDaily'
import { useDb } from '../context/DbContext'
import { useTerminal } from '../context/TerminalContext'
import {
  Globe, Loader2, Plus, Trash2, ArrowLeft,
  Users, Swords, Clock, MapPin, TrendingUp, Award,
  ChevronRight, ArrowUpDown, X, FileJson, Gem, Boxes,
} from 'lucide-react'
import GoodImportModal from './GoodImportModal'
import CrawlSourceBadge from './CrawlSourceBadge'
import { WorldTreeOverlayProvider } from './worldtree/WorldTreeOverlayHost'
import { clearZeroOnNumberFocus, restoreZeroOnNumberBlur } from '../utils/numberInput.js'
import ArtifactInventoryPanel from './worldtree/ArtifactInventoryPanel'
import AchievementPanel from './worldtree/AchievementPanel'
import ArtifactOptimizerModal from './worldtree/ArtifactOptimizerModal'
import MaterialInventoryPanel from './worldtree/MaterialInventoryPanel'
import WeaponInventoryPanel from './worldtree/WeaponInventoryPanel'
import GoodCharacterPanel from './worldtree/GoodCharacterPanel'
import OverviewPanel from './worldtree/OverviewPanel'
import ExplorePanel from './worldtree/ExplorePanel'
import ChallengePanel from './worldtree/ChallengePanel'
import DailyPanel from './worldtree/DailyPanel'
import { EB, EC, ECONS, EN } from './worldtree/worldtreeShared'
import { attachApiArtifactOwners, buildGoodLookups, mapGoodDocument, parseGoodDocument } from '../utils/goodImport.mjs'
import { mergeWorldtreeAccounts } from '../utils/worldtreeAccounts.mjs'
import { summarizeAchievements } from '../utils/achievements.mjs'
import useAchievementCatalog from '../hooks/useAchievementCatalog'

const PN = { 1:'生之花',2:'死之羽',3:'时之沙',4:'空之杯',5:'理之冠' }
const PT = {
  2000:'生命值',2001:'攻击力',2002:'防御力',
  20:'暴击率',22:'暴击伤害',23:'元素充能效率',
  26:'治疗加成',27:'受治疗加成',28:'元素精通',
  30:'物理伤害加成',
  40:'火元素伤害加成',41:'雷元素伤害加成',42:'水元素伤害加成',
  43:'草元素伤害加成',44:'风元素伤害加成',45:'岩元素伤害加成',46:'冰元素伤害加成',
  29:'物理抗性',
  50:'火元素抗性',51:'雷元素抗性',52:'水元素抗性',
  53:'草元素抗性',54:'风元素抗性',55:'岩元素抗性',56:'冰元素抗性',
  80:'冷却缩减',81:'护盾强效',
  999999:'体力上限',
  2:'生命值',3:'生命值',5:'攻击力',6:'攻击力',
  8:'防御力',9:'防御力',
}
// 不需要显示的属性类型（目前已全部映射）
const SKIP_PROP_TYPES = new Set([])
// 元素→伤害加成 type 映射
const ELEM_DMG_MAP = { Pyro:40, Hydro:42, Anemo:44, Electro:41, Dendro:43, Cryo:46, Geo:45 }

// ═══════════════════════════════════════
// 圣遗物练度分析
// ═══════════════════════════════════════

// 副词条 property_type → 四档成长值（数据来源：数据板块「圣遗物成长」词条成长档位表）
const SUB_TIERS = {
  2: [209.13, 239.00, 268.88, 298.75],  // 固定生命值
  3: [4.08, 4.66, 5.25, 5.83],          // 生命值%
  5: [13.62, 15.56, 17.51, 19.45],      // 固定攻击力
  6: [4.08, 4.66, 5.25, 5.83],          // 攻击力%
  8: [16.20, 18.52, 20.83, 23.15],      // 固定防御力
  9: [5.10, 5.83, 6.56, 7.29],          // 防御力%
  20: [2.72, 3.11, 3.50, 3.89],         // 暴击率
  22: [5.44, 6.22, 6.99, 7.77],         // 暴击伤害
  23: [4.53, 5.18, 5.83, 6.48],         // 元素充能效率
  28: [16.32, 18.65, 20.98, 23.31],     // 元素精通
}
const SUB_NAMES = { 2: '固定生命值', 3: '生命值%', 5: '固定攻击力', 6: '攻击力%', 8: '固定防御力', 9: '防御力%', 20: '暴击率', 22: '暴击伤害', 23: '充能效率', 28: '元素精通' }
// 档位 → 标准副词条换算（4档=1.0，3档=0.9，2档=0.8，1档=0.7）
const TIER_FACTOR = [0.7, 0.8, 0.9, 1.0]
// 默认评级标准（分从高到低）
const DEFAULT_RATINGS = { SSS: 26, S: 21, A: 18, B: 15, C: 10 }
const RATING_STYLES = {
  SSS: 'text-transparent bg-clip-text bg-gradient-to-r from-red-400 via-amber-300 to-fuchsia-400 animate-shimmer font-extrabold',
  S: 'text-amber-400 font-extrabold',
  A: 'text-purple-400 font-extrabold',
  B: 'text-blue-400 font-extrabold',
  C: 'text-green-400 font-extrabold',
}

// 根据副词条显示值与强化次数，反推各档位组合（初始值 + 每次强化 = times+1 个档位）
// 返回档位数组（0~3 对应 1~4 档），无法匹配返回 null
function matchTiers(value, times, tiers) {
  const count = times + 1
  if (count < 1 || count > 6) return null
  const isPct = typeof value === 'string' && value.includes('%')
  const target = parseFloat(value)
  if (isNaN(target)) return null
  // 百分比显示一位小数（容差0.051），固定值显示整数（容差0.5）
  const tolerance = isPct ? 0.051 : 0.5
  let best = null, bestDiff = Infinity
  function rec(idx, sum, combo) {
    if (idx === count) {
      const diff = Math.abs(sum - target)
      if (diff < bestDiff) { bestDiff = diff; best = [...combo] }
      return
    }
    for (let t = 0; t < 4; t++) rec(idx + 1, sum + tiers[t], [...combo, t])
  }
  rec(0, 0, [])
  return bestDiff <= tolerance ? best : null
}

// 计算单个圣遗物副条目的词条数（按档位微调后）
// 4星档位 = 5星 × 0.8，3星 = 5星 × 0.6
function substatCount(sub, rarity) {
  const tiers = SUB_TIERS[sub.property_type]
  if (!tiers) return null
  const scale = rarity >= 5 ? 1 : rarity === 4 ? 0.8 : 0.6
  const scaled = tiers.map(t => t * scale)
  const matched = matchTiers(sub.value, sub.times || 0, scaled)
  if (!matched) return null
  return matched.reduce((a, t) => a + TIER_FACTOR[t], 0)
}

// 数据库里的 updated_at 是本地时间字符串（YYYY-MM-DD HH:mm:ss），按本地时区解析
function parseLocalTimestamp(value) {
  if (!value) return null
  const text = String(value).trim()
  if (!text) return null
  const time = new Date(text.replace(' ', 'T')).getTime()
  return Number.isFinite(time) ? time : null
}

export default function WorldTree({ initialData = null }) {
  const { catalog: achievementData } = useAchievementCatalog()
  const { query, devMode } = useDb()
  const { closeApp } = useTerminal()
  const [view, setView] = useState('home')
  // 从「提瓦特实战分析局」跳转：带入角色 + 实战配置，到角色页后自动打开圣遗物分配建议
  const [launchRequest, setLaunchRequest] = useState(null)
  const launchSignatureRef = useRef('')
  const [accounts, setAccounts] = useState([])
  const [unboundGood, setUnboundGood] = useState([])
  const [activeUid, setActiveUid] = useState(null)
  const [activeData, setActiveData] = useState(null)
  const [goodSnapshot, setGoodSnapshot] = useState(null)
  const [activeGood, setActiveGood] = useState(null)
  const [goodLookups, setGoodLookups] = useState(() => buildGoodLookups({}))
  const [loading, setLoading] = useState(false)
  const [loadingHint, setLoadingHint] = useState('')
  const [error, setError] = useState('')
  const [charDBMap, setCharDBMap] = useState({})
  const [dailyData, setDailyData] = useState(null)
  const [dailyRecordedAt, setDailyRecordedAt] = useState(null)
  const [dailySyncError, setDailySyncError] = useState('')
  // 小程序窗口内的全窗视图宿主：圣遗物分配建议 / 实战分析及其编辑器都挂在这里，
  // 而不是 portal 到 body 覆盖整个软件。
  const [overlayHost, setOverlayHost] = useState(null)
  const overlayHostRef = useCallback((node) => { if (node) setOverlayHost(node) }, [])
  // 用于在异步同步返回时判断账号是否已经切换，避免把旧账号的便笺写进新账号
  const activeUidRef = useRef(activeUid)
  activeUidRef.current = activeUid

  useEffect(() => { query('SELECT id, name_zh, name_en, rarity, element_id, weapon_type_id, card_art FROM characters').then(r=>{const m={};for(const c of(r.data||[]))m[c.id]=c;setCharDBMap(m)}).catch(()=>{}) }, [query])

  // GOOD 映射所需的本地参考库（角色/武器/圣遗物套装）
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const [chars, weapons, artifacts] = await Promise.all([
          query('SELECT id, name_zh, name_en, rarity, element_id, weapon_type_id, card_art, splash_art, character_type FROM characters'),
          query('SELECT id, name_zh, name_en, rarity, weapon_type_id, image, simple_art, max_base_atk, secondary_stat, max_secondary_stat_value, passive_name_zh, passive_description_zh, refinement FROM weapons'),
          query('SELECT id, name_zh, name_en, max_rarity, image, flower_image, plume_image, sands_image, goblet_image, circlet_image, flower_name_zh, plume_name_zh, sands_name_zh, goblet_name_zh, circlet_name_zh, two_piece_bonus, four_piece_bonus FROM artifacts'),
        ])
        if (cancelled) return
        setGoodLookups(buildGoodLookups({
          characters: chars?.data || [],
          weapons: weapons?.data || [],
          artifacts: artifacts?.data || [],
        }))
      } catch (_) {}
    })()
    return () => { cancelled = true }
  }, [query])

  // GOOD 快照或参考库变化时重新映射（参考库是异步加载的）
  useEffect(() => {
    if (!goodSnapshot) { setActiveGood(null); return }
    const parsed = parseGoodDocument(goodSnapshot.text)
    if (!parsed.ok) {
      setActiveGood(null)
      setError(`GOOD 解析失败：${parsed.error}`)
      return
    }
    const mapped = mapGoodDocument(parsed.data, goodLookups)
    mapped.achievementSummary = summarizeAchievements(achievementData, mapped.achievements.ids)
    setActiveGood(mapped)
  }, [goodSnapshot, goodLookups, achievementData])

  // GOOD 快照可能没带齐装备者（旧快照 / 新角色 / 只导出了背包），
  // 用米游社角色详情里「每个角色当前穿的 5 件」把归属补回去，
  // 否则圣遗物分配建议会把本人正在穿的件显示成「未装备」。
  const goodView = useMemo(
    () => attachApiArtifactOwners(activeGood, activeData?.data?.characterDetail?.data?.list, goodLookups, charDBMap),
    [activeGood, activeData, goodLookups, charDBMap],
  )

  // 合并「扫码账号」与「GOOD 快照」：同一个 UID 双源，GOOD-only 也能进账号列表。
  const loadAccounts = useCallback(async () => {
    try {
      const [apiRes, goodRes] = await Promise.all([
        window.electronAPI?.genshinListAccounts ? window.electronAPI.genshinListAccounts() : Promise.resolve(null),
        window.electronAPI?.goodImportList ? window.electronAPI.goodImportList() : Promise.resolve(null),
      ])
      const apiAccounts = apiRes?.success ? (apiRes.accounts || []) : []
      const snapshots = goodRes?.success ? (goodRes.snapshots || []) : []
      const merged = mergeWorldtreeAccounts(apiAccounts, snapshots)
      setAccounts(merged.accounts)
      setUnboundGood(merged.unbound)

    } catch (_) {}
  }, [])
  useEffect(() => { loadAccounts() }, [loadAccounts])

  const loadAccountDetail = useCallback(async (uid) => {
    const key = String(uid)
    setLoading(true); setLoadingHint('加载中...'); setError(''); setActiveGood(null)
    try {
      const [apiRes, goodRes] = await Promise.all([
        window.electronAPI?.genshinGetAccount ? window.electronAPI.genshinGetAccount(key) : Promise.resolve(null),
        window.electronAPI?.goodImportLatest ? window.electronAPI.goodImportLatest(key) : Promise.resolve(null),
      ])
      const apiAccount = apiRes?.success ? apiRes.account : null
      const snapshot = goodRes?.success ? goodRes.snapshot : null
      if (!apiAccount && !snapshot) {
        setError('加载失败：该账号没有扫码数据，也没有 GOOD 快照')
        return
      }
      setActiveData(apiAccount)
      setGoodSnapshot(snapshot)
      setActiveUid(key)
      const dailyNote = apiAccount?.data?.dailyNote?.data || null
      setDailyData(dailyNote)
      setDailyRecordedAt(dailyNote ? (parseLocalTimestamp(apiAccount?.updated_at) || Date.now()) : null)
      setDailySyncError('')
      setView('account')
    } catch (e) { setError(e.message) } finally { setLoading(false) }
  }, [])

  // 从实战分析局带来的深链：先切到对应账号，账号数据就绪后由 MainContent 选角色并打开圣遗物建议
  useEffect(() => {
    if (!initialData || initialData.action !== 'combatlab-artifact-analysis') return
    const signature = [
      initialData.uid || '',
      initialData.characterId || '',
      initialData.loadout?.id || '',
      initialData.combatConfig?.updatedAt || '',
      initialData.source || '',
      initialData.requestedAt || '',
    ].join(':')
    if (signature === launchSignatureRef.current) return
    launchSignatureRef.current = signature
    setLaunchRequest({ ...initialData, requestKey: Date.now() })
  }, [initialData])

  useEffect(() => {
    if (!launchRequest || activeData) return
    const uid = String(launchRequest.uid || '')
    if (uid) {
      if (String(activeUid || '') !== uid) loadAccountDetail(uid)
      return
    }
    if (accounts[0]?.uid) loadAccountDetail(String(accounts[0].uid))
    else if (!loading && accounts.length === 0) {
      setError('世界树还没有账号数据，无法打开圣遗物分配建议。请先扫码登录或导入 GOOD。')
    }
  }, [launchRequest, activeData, activeUid, accounts, loading, loadAccountDetail])

  const handleLogin = useCallback(async () => {
    setLoading(true); setLoadingHint('扫码登录中...'); setError('')
    try {
      const r = await window.electronAPI?.genshinLoginAndCrawl()
      if (!r?.success) { setError(r?.error || '失败'); return }
      await loadAccounts()
      await loadAccountDetail(String(r.uid))
      // 两个板块共用同一份扫码登录态：这里问一次是否顺手更新祈愿捕捉站
      if (window.confirm('已登录米游社。是否同时更新「祈愿捕捉站」的祈愿数据？\n（约需半分钟；也可以稍后到祈愿捕捉站再更新）')) {
        setLoading(true)
        setLoadingHint('正在更新祈愿捕捉站...')
        try {
          const g = await window.electronAPI?.gachaFetchAndSave?.(String(r.uid), r.server)
          if (!g?.success) setError(`祈愿捕捉站同步失败：${g?.error || '未知错误'}`)
          else window.dispatchEvent(new CustomEvent('gacha-data-updated', { detail: { uid: String(r.uid) } }))
        } catch (e) {
          setError(`祈愿捕捉站同步失败：${e.message}`)
        }
      }
    } catch (e) { setError(e.message) } finally { setLoading(false) }
  }, [loadAccounts, loadAccountDetail])

  const handlePasswordLogin = useCallback(async () => {
    setLoading(true); setLoadingHint('账号登录中...'); setError('')
    try {
      const r = await window.electronAPI?.genshinPasswordLoginAndCrawl()
      if (!r?.success) { setError(r?.error || '失败'); return }
      await loadAccounts()
      await loadAccountDetail(String(r.uid))
    } catch (e) { setError(e.message) } finally { setLoading(false) }
  }, [loadAccounts, loadAccountDetail])

  const handleDelete = useCallback(async (uid) => {
    const key = String(uid)
    if (!confirm(`删除账号 ${key} 的扫码数据和 GOOD 快照？`)) return
    try {
      const list = await window.electronAPI?.goodImportList?.()
      const snapshots = (list?.snapshots || []).filter((snapshot) => String(snapshot.uid || '') === key)
      await Promise.all(snapshots.map((snapshot) => window.electronAPI?.goodImportDelete?.(snapshot.id)))
      await window.electronAPI?.genshinDeleteAccount?.(key)
      if (String(activeUid) === key) {
        setView('home'); setActiveUid(null); setActiveData(null); setGoodSnapshot(null); setActiveGood(null)
        setDailyData(null); setDailyRecordedAt(null); setDailySyncError('')
      }
      await loadAccounts()
    } catch (e) { setError(e.message) }
  }, [activeUid, loadAccounts])

  const handleBindGood = useCallback(async (snapshot) => {
    const uid = prompt('输入要绑定的 UID（需与游戏账号一致）', '')
    if (!uid) return
    const value = uid.trim()
    if (!/^\d{6,12}$/.test(value)) { setError('UID 应为 6-12 位数字'); return }
    const result = await window.electronAPI?.goodImportBind?.(snapshot.id, value)
    if (!result?.success) { setError(result?.error || '绑定失败'); return }
    await loadAccounts()
    await loadAccountDetail(value)
  }, [loadAccounts, loadAccountDetail])

  const handleGoodSaved = useCallback(async (saved) => {
    await loadAccounts()
    if (saved?.uid && String(saved.uid) === String(activeUid)) {
      await loadAccountDetail(activeUid)
    }
  }, [loadAccounts, loadAccountDetail, activeUid])

  const [showBuildModal, setShowBuildModal] = useState(false)
  const [showGoodImport, setShowGoodImport] = useState(false)
  const [goodImportUid, setGoodImportUid] = useState('')
  const [buildModalCharId, setBuildModalCharId] = useState(null) // 从练度栏跳转时预选的角色

  const openBuildModal = useCallback((charId) => {
    setBuildModalCharId(charId ?? null)
    setShowBuildModal(true)
  }, [])

  const openGoodImport = useCallback((uid = '') => {
    setGoodImportUid(uid ? String(uid) : '')
    setShowGoodImport(true)
  }, [])

  useEffect(() => {
    const handler = (event) => {
      loadAccounts()
      const uid = event?.detail?.uid
      if (activeUid && (!uid || String(uid) === String(activeUid))) loadAccountDetail(activeUid)
    }
    window.addEventListener('good-data-updated', handler)
    return () => window.removeEventListener('good-data-updated', handler)
  }, [activeUid, loadAccounts, loadAccountDetail])

  // 祈愿捕捉站扫码后勾选「同时更新世界树」时，若世界树窗口正开着，立即回源刷新
  useEffect(() => {
    const handler = (event) => {
      loadAccounts()
      const uid = event?.detail?.uid
      if (activeUid && (!uid || String(uid) === String(activeUid))) loadAccountDetail(activeUid)
    }
    window.addEventListener('worldtree-data-updated', handler)
    return () => window.removeEventListener('worldtree-data-updated', handler)
  }, [activeUid, loadAccounts, loadAccountDetail])

  // 便笺同步：优先走米游社 dailyNote API；接口不可用时由面板按快照恢复速度本地推算
  const refreshDaily = useCallback(async () => {
    const uid = String(activeUid || '')
    if (!uid) return { ok: false, error: '没有选中账号' }
    const request = window.electronAPI?.genshinRefetchDaily?.(uid)
    if (!request) {
      const error = '当前版本不支持自动同步'
      setDailySyncError(error)
      return { ok: false, error }
    }
    let timer = null
    try {
      const result = await Promise.race([
        request.catch((e) => ({ success: false, error: e?.message || '同步失败' })),
        new Promise((resolve) => { timer = setTimeout(() => resolve(null), 8000) }),
      ])
      // 账号已切换 / 已退出账号视图：丢弃旧请求结果，避免串号
      if (String(activeUidRef.current || '') !== uid) return { ok: false, error: '账号已切换' }
      if (result?.success && result.daily) {
        setDailyData(result.daily)
        setDailyRecordedAt(Date.now())
        setDailySyncError('')
        return { ok: true }
      }
      const error = result?.error || (result ? '同步失败' : '同步超时，请检查网络或重新登录')
      setDailySyncError(error)
      return { ok: false, error }
    } catch (e) {
      const error = e?.message || '同步失败'
      if (String(activeUidRef.current || '') === uid) setDailySyncError(error)
      return { ok: false, error }
    } finally {
      if (timer) clearTimeout(timer)
    }
  }, [activeUid])

  // 打开扫码账号时立刻同步一次，之后每 60 秒同步一次；同步失败时仍保留本地推算
  useEffect(() => {
    if (view !== 'account' || !activeUid || !activeData) {
      setDailySyncError('')
      return undefined
    }
    const sync = () => { refreshDaily() }
    void sync()
    const timer = setInterval(sync, 60000)
    return () => clearInterval(timer)
  }, [view, activeUid, activeData, refreshDaily])

  useEffect(() => { if(error){const t=setTimeout(()=>setError(''),6000);return()=>clearTimeout(t)} }, [error])

  const accountView = view === 'account' && (activeData || goodSnapshot)
  const sidebarAccount = activeData || { uid: activeUid, nickname: 'GOOD 数据' }

  return (
    <WorldTreeOverlayProvider host={overlayHost}>
    <div className="relative flex flex-col h-full bg-surface-900/95 text-surface-100 select-none" style={{fontSize:'clamp(10px,0.7vw + 6px,16px)'}}>
      {error && <div className="mx-3 mt-1 px-2 py-1 rounded-lg bg-red-500/10 border border-red-500/20 text-[10px] text-red-400">{error}</div>}
      <div className="flex flex-1 overflow-hidden">
        {accountView && (
          <Sidebar
            account={sidebarAccount}
            data={activeData?.data || {}}
            good={activeGood}
            goodMeta={goodSnapshot}
            onBack={()=>{setView('home');setActiveUid(null);setActiveData(null);setGoodSnapshot(null);setActiveGood(null);setDailyData(null);setDailyRecordedAt(null);setDailySyncError('')}}
            onDelete={()=>handleDelete(activeUid)}
            onRefresh={activeData ? handleLogin : () => openGoodImport(activeUid)}
            loading={loading}
          />
        )}
        <div className="flex-1 overflow-y-auto">
          {loading && <div className="flex flex-col items-center justify-center py-16 gap-2"><Loader2 className="w-6 h-6 text-green-400 animate-spin" /><span className="text-xs text-surface-500">{loadingHint}</span></div>}
          {!loading && view === 'home' && (
            <HomePage
              accounts={accounts}
              unboundGood={unboundGood}
              onBindGood={handleBindGood}
              onLogin={handleLogin}
              onPasswordLogin={handlePasswordLogin}
              onDelete={handleDelete}
              onSelect={loadAccountDetail}
              loading={loading}
              devMode={devMode}
              onOpenBuildModal={() => openBuildModal(null)}
              onImportGood={openGoodImport}
            />
          )}
          {!loading && accountView && (
            <MainContent
              key={activeUid}
              data={activeData?.data || {}}
              hasApi={Boolean(activeData)}
              good={goodView}
              goodMeta={goodSnapshot}
              uid={activeUid}
              charDBMap={charDBMap}
              dailyData={dailyData}
              dailyRecordedAt={dailyRecordedAt}
              dailySyncError={dailySyncError}
              onOpenBuildSettings={openBuildModal}
              onImportGood={() => openGoodImport(activeUid)}
              onRefreshDaily={refreshDaily}
              onRelogin={handleLogin}
              launchRequest={launchRequest}
              onLaunchHandled={() => setLaunchRequest(null)}
            />
          )}
        </div>
      </div>
      {showBuildModal && <BuildDefaultsModal query={query} onClose={() => setShowBuildModal(false)} initialCharId={buildModalCharId} />}
      {showGoodImport && (
        <GoodImportModal
          initialUid={goodImportUid}
          accountUids={accounts.map((account) => account.uid)}
          onSaved={handleGoodSaved}
          onClose={() => setShowGoodImport(false)}
        />
      )}
      {/* 世界树窗口内的全窗视图宿主；z-40 低于窗口标题栏 z-50 和缩放手柄 z-60，
          因此只覆盖小程序内容区，不会盖住红绿灯/标题栏。 */}
      <div ref={overlayHostRef} data-worldtree-overlay-host=""
        className="absolute inset-0 z-40 overflow-hidden pointer-events-none" />
    </div>
    </WorldTreeOverlayProvider>
  )
}

function Sidebar({ account, data, good, goodMeta, onBack, onDelete, onRefresh, loading }) {
  const r = data.index?.data?.role || data.roleBasicInfo?.data || {}
  const s = data.index?.data?.stats || {}
  const n = r.nickname || account.nickname || 'GOOD 数据'
  const sources = []
  if (data && Object.keys(data).length) sources.push('扫码')
  if (good) sources.push('GOOD')
  const counts = {
    characters: s.avatar_number ?? good?.counts?.characters,
    weapons: good?.counts?.weapons,
    artifacts: good?.counts?.artifacts,
    achievements: good
      ? (good.achievements?.exported ? (good.achievementSummary?.totals?.stageCompleted ?? null) : (s.achievement_number ?? null))
      : (goodMeta?.stats?.achievements ?? s.achievement_number ?? null),
    abyss: data.spiralAbyss?.data?.max_floor,
  }
  return (
    <div className="w-28 shrink-0 border-r border-surface-700/30 bg-surface-850/30 flex flex-col overflow-y-auto">
      <button onClick={onBack} className="flex items-center gap-1 px-3 py-1.5 text-[10px] text-surface-400 hover:text-surface-200 hover:bg-surface-800/40 border-b border-surface-700/20"><ArrowLeft className="w-3 h-3" />账号列表</button>
      <div className="p-3 text-center border-b border-surface-700/20">
        <div className="w-10 h-10 mx-auto rounded-full bg-gradient-to-br from-green-500/30 to-emerald-700/30 border border-green-500/30 flex items-center justify-center">
          <span className="text-base font-bold text-green-400">{n[0]}</span>
        </div>
        <h4 className="mt-1 text-[11px] font-bold truncate" title={n}>{n}</h4>
        <div className="mt-1 text-[10px] font-semibold text-surface-200">{r.level || account.level ? `Lv.${r.level || account.level}` : 'GOOD 快照'}</div>
        <div className="text-[9px] text-surface-500">UID {account.uid || '未绑定'}</div>
        <div className="mt-1 flex items-center justify-center gap-1 flex-wrap">
          {sources.map((source) => (
            <span key={source} className={`px-1 py-0.5 rounded text-[7px] border ${source === 'GOOD' ? 'border-sky-500/30 text-sky-300 bg-sky-500/10' : 'border-green-500/30 text-green-300 bg-green-500/10'}`}>{source}</span>
          ))}
        </div>
      </div>
      <div className="px-3 py-2 space-y-1 text-[9px]">
        {[{l:'角色',v:counts.characters},{l:'武器',v:counts.weapons},{l:'圣遗物',v:counts.artifacts},{l:'成就',v:counts.achievements},{l:'深境',v:counts.abyss}].map((t,i)=><div key={i} className="flex justify-between"><span className="text-surface-500">{t.l}</span><span>{t.v ?? '—'}</span></div>)}
      </div>
      <div className="px-3 py-2 mt-auto border-t border-surface-700/20 space-y-1.5">
        <button onClick={onRefresh} disabled={loading} className="w-full flex items-center justify-center gap-1 px-2 py-1 rounded bg-surface-800 hover:bg-surface-700 text-[9px] text-surface-300 disabled:opacity-50">
          {loading ? <Loader2 className="w-2.5 h-2.5 animate-spin" /> : <FileJson className="w-2.5 h-2.5" />}
          {data && Object.keys(data).length ? '更新数据' : '导入 GOOD'}
        </button>
        <button onClick={onDelete} className="w-full flex items-center justify-center gap-1 px-2 py-1 rounded text-[9px] text-surface-500 hover:text-red-400 hover:bg-red-500/10">
          <Trash2 className="w-2.5 h-2.5" />删除账号
        </button>
        {(goodMeta?.captured_at || goodMeta?.created_at) && <div className="text-center text-[7px] text-surface-600">{goodMeta?.captured_at ? `抓包 ${fmtCapture(goodMeta.captured_at)}` : `导入 ${goodMeta.created_at.slice(0, 16)}`}</div>}
      </div>
    </div>
  )
}

function SourceBadges({ sources = [] }) {
  return (
    <div className="flex items-center gap-1">
      {sources.includes('login') && <span className="px-1 py-0 rounded bg-green-500/10 border border-green-500/20 text-green-400 text-[7px]">扫码</span>}
      {sources.includes('good') && <span className="px-1 py-0 rounded bg-sky-500/10 border border-sky-500/20 text-sky-300 text-[7px]">GOOD</span>}
    </div>
  )
}

function HomePage({ accounts, unboundGood = [], onBindGood, onLogin, onPasswordLogin, onDelete, onSelect, loading, devMode, onOpenBuildModal, onImportGood }) {
  if (!accounts.length && !unboundGood.length) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-3">
        <Globe className="w-10 h-10 text-surface-600" />
        <p className="text-[10px] text-surface-500">登录并爬取数据，或导入 GOOD 快照</p>
        <CrawlSourceBadge sources="mihoyoRecord" variant="plain" prefix="数据源" />
        <div className="flex gap-2">
          <button onClick={onLogin} disabled={loading} className="px-4 py-1.5 rounded-lg bg-green-600 hover:bg-green-500 disabled:opacity-50 text-white text-[10px] flex items-center gap-1">{loading?<Loader2 className="w-3 h-3 animate-spin"/>:<Plus className="w-3 h-3"/>}扫码登录</button>
          <button onClick={onPasswordLogin} disabled={loading} className="px-4 py-1.5 rounded-lg bg-surface-700 hover:bg-surface-600 disabled:opacity-50 text-surface-200 text-[10px] flex items-center gap-1">账号登录</button>
        </div>
        <button onClick={() => onImportGood('')} className="flex items-center gap-1 text-[9px] text-surface-500 hover:text-sky-300"><FileJson className="w-3 h-3"/>不登录，直接导入 GOOD 数据</button>
        <p className="text-[8px] text-surface-600 max-w-[280px] text-center">GOOD 快照包含全部圣遗物与成就；扫码数据包含探索、深渊与便笺。两者可以按 UID 合并。</p>
      </div>
    )
  }

  return (
    <div className="p-3 space-y-1.5 max-w-md mx-auto">
      {devMode && (
        <button onClick={onOpenBuildModal}
          className="w-full flex items-center gap-2 px-3 py-2 rounded-lg bg-purple-500/10 border border-purple-500/30 hover:bg-purple-500/20 transition-colors text-left">
          <Swords className="w-4 h-4 text-purple-400 shrink-0" />
          <div className="flex-1 min-w-0">
            <div className="text-[11px] font-medium text-purple-300">角色练度评析设置</div>
            <div className="text-[9px] text-surface-500">调整角色默认有效副词条组合、收益权重与评分评级标准</div>
          </div>
          <ChevronRight className="w-3.5 h-3.5 text-surface-500" />
        </button>
      )}
      <div className="flex justify-between items-center mb-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="text-[9px] text-surface-500">{accounts.length} 个账号{unboundGood.length ? ` · ${unboundGood.length} 个未绑定 GOOD` : ''}</span>
          <CrawlSourceBadge sources="mihoyoRecord" variant="plain" prefix="源" />
        </div>
        <div className="flex gap-1">
          <button onClick={() => onImportGood('')} className="flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] bg-sky-500/15 text-sky-300 hover:bg-sky-500/25" title="导入 GGScanner / ggcapture 的 GOOD JSON"><FileJson className="w-2.5 h-2.5"/>GOOD</button>
          <button onClick={onLogin} disabled={loading} className="flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] bg-green-600/20 text-green-400 hover:bg-green-600/30 disabled:opacity-50">{loading?<Loader2 className="w-2.5 h-2.5 animate-spin"/>:<Plus className="w-2.5 h-2.5"/>}扫码</button>
          <button onClick={onPasswordLogin} disabled={loading} className="flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] bg-surface-700 text-surface-400 hover:bg-surface-600 disabled:opacity-50">账号</button>
        </div>
      </div>

      <div className="text-[8px] text-surface-600 px-0.5 pb-1">扫码看探索/挑战/便笺；GOOD 补充全部圣遗物与成就，同一 UID 自动合并。</div>

      {accounts.map(acc => {
        const stats = acc.good?.stats || {}
        const hasLogin = (acc.sources || []).includes('login')
        const goodTime = acc.good?.captured_at ? fmtCapture(acc.good.captured_at) : (acc.good?.created_at ? acc.good.created_at.slice(0, 16) : '')
        return (
          <div key={acc.uid} onClick={() => onSelect(acc.uid)} className="flex items-center gap-2.5 p-2 rounded-lg bg-surface-800/40 border border-surface-700/30 hover:border-green-500/30 hover:bg-surface-800/60 cursor-pointer group">
            <div className="w-8 h-8 rounded-full bg-gradient-to-br from-green-500/20 to-emerald-700/20 border border-green-500/30 flex items-center justify-center shrink-0"><span className="text-sm font-bold text-green-400">{(acc.nickname || '?')[0]}</span></div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1">
                <span className="text-[11px] font-semibold truncate">{acc.nickname || '旅行者'}</span>
                {acc.level != null && <span className="text-[8px] px-1 py-0 rounded bg-amber-500/10 text-amber-400">Lv.{acc.level}</span>}
                <SourceBadges sources={acc.sources} />
              </div>
              <div className="text-[9px] text-surface-500">UID {acc.uid}{stats.characters != null ? ` · 角色 ${stats.characters} · 圣遗物 ${stats.artifacts ?? '—'}` : ''}</div>
              <div className="text-[8px] text-surface-600">最近更新 {acc.updated_at?.slice(0, 19) || '未知'}{goodTime ? ` · GOOD ${goodTime}` : ''}</div>
            </div>
            <button onClick={e => { e.stopPropagation(); hasLogin ? onLogin() : onImportGood(acc.uid) }} disabled={loading}
              className="p-0.5 rounded text-surface-500 hover:text-green-400 hover:bg-green-500/10 opacity-0 group-hover:opacity-100 transition-opacity" title={hasLogin ? '更新扫码数据' : '导入新的 GOOD'}>
              {loading ? <Loader2 className="w-2.5 h-2.5 animate-spin" /> : <svg className="w-2.5 h-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 12a9 9 0 11-9-9"/><path d="M21 3v6h-6"/></svg>}
            </button>
            <button onClick={e => { e.stopPropagation(); onDelete(acc.uid) }} className="p-0.5 rounded text-surface-500 hover:text-red-400 hover:bg-red-500/10 opacity-0 group-hover:opacity-100 transition-opacity"><Trash2 className="w-2.5 h-2.5" /></button>
          </div>
        )
      })}

      {unboundGood.length > 0 && (
        <div className="pt-2 mt-1 border-t border-surface-700/30 space-y-1">
          <div className="flex items-center gap-1 text-[8px] text-surface-500"><FileJson className="w-2.5 h-2.5" />未绑定 GOOD 快照<span className="text-surface-600">（绑定 UID 后进入账号列表）</span></div>
          {unboundGood.map((snapshot) => {
            const stats = snapshot.stats || {}
            return (
              <div key={snapshot.id} className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-surface-800/30 border border-surface-700/25">
                <div className="flex-1 min-w-0">
                  <div className="text-[9px] text-surface-300 truncate">{snapshot.source || 'GOOD 数据'}</div>
                  <div className="text-[8px] text-surface-500">角色 {stats.characters ?? '—'} · 圣遗物 {stats.artifacts ?? '—'} · 成就 {stats.achievements ?? '—'} · {snapshot.created_at?.slice(0, 16)}</div>
                </div>
                <button onClick={() => onBindGood(snapshot)} className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 text-[8px] hover:bg-sky-500/25">绑定 UID</button>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

// ─── 开发者模式：角色练度评析设置弹窗 ───
// ─── 开发者模式：角色练度评析设置弹窗 ───
// 元素 ID → 颜色圆点（角色列表标识）
function fmtCapture(ts) {
  if (!ts) return ''
  try { return new Date(Number(ts) * 1000).toLocaleString('zh-CN', { hour12: false }) } catch (_) { return '' }
}

const ELEM_DOT = { 1:'bg-red-400', 2:'bg-blue-400', 3:'bg-cyan-400', 4:'bg-purple-400', 5:'bg-green-400', 6:'bg-sky-400', 7:'bg-yellow-400' }

function BuildDefaultsModal({ query, onClose, initialCharId }) {
  const [charList, setCharList] = useState([])
  const [charId, setCharId] = useState(null)
  const [config, setConfig] = useState(null) // { effectiveSubs, weights }
  const [defaultsMap, setDefaultsMap] = useState({}) // charId → 已保存配置
  const [globalRatings, setGlobalRatings] = useState({ ...DEFAULT_RATINGS }) // 全局默认评级（回退用）
  const [ratings, setRatings] = useState({ ...DEFAULT_RATINGS }) // 当前角色评级
  const [dirty, setDirty] = useState(false)
  const [saved, setSaved] = useState(null)

  // 加载角色列表 + 已有默认配置 + 全局评级默认值（均存基准库 settings 表），并预选初始角色
  useEffect(() => {
    (async () => {
      try {
        const [charRes, defaultsRes, ratingRes] = await Promise.all([
          query(`SELECT id, name_zh, rarity, element_id FROM characters ORDER BY id`),
          query(`SELECT value FROM settings WHERE key = 'worldtree_build_defaults'`),
          query(`SELECT value FROM settings WHERE key = 'worldtree_rating_standards'`),
        ])
        const chars = charRes?.data || []
        setCharList(chars)
        let defaults = {}
        try { defaults = JSON.parse(defaultsRes?.data?.[0]?.value || '{}') } catch (_) {}
        setDefaultsMap(defaults)
        let gRatings = { ...DEFAULT_RATINGS }
        try {
          const r = JSON.parse(ratingRes?.data?.[0]?.value || 'null')
          if (r) gRatings = r
        } catch (_) {}
        setGlobalRatings(gRatings)
        // 预选角色（从练度栏跳转）：加载该角色的配置与评级
        const targetId = initialCharId != null && chars.some(c => c.id === initialCharId) ? initialCharId : null
        if (targetId != null) {
          setCharId(targetId)
          if (defaults[targetId]) {
            setConfig({ effectiveSubs: [...(defaults[targetId].effectiveSubs || [])], weights: { ...(defaults[targetId].weights || {}) } })
            if (defaults[targetId].ratings) setRatings({ ...defaults[targetId].ratings })
            else setRatings({ ...gRatings })
          } else {
            setConfig({ effectiveSubs: [20, 22], weights: {} })
            setRatings({ ...gRatings })
          }
        } else {
          setRatings({ ...gRatings })
        }
      } catch (_) {}
    })()
  }, [query])

  // 切换角色时加载该角色默认配置与评级（未保存修改则提醒）
  const selectChar = async (id) => {
    if (id === charId) return
    if (dirty && !confirm('当前角色的修改尚未保存，切换后将丢失，是否继续？')) return
    setCharId(id)
    setConfig(null)
    setDirty(false)
    try {
      const res = await query(`SELECT value FROM settings WHERE key = 'worldtree_build_defaults'`)
      const defaults = JSON.parse(res?.data?.[0]?.value || '{}')
      setDefaultsMap(defaults)
      // 无默认配置时：初始带上暴击率/暴击伤害（大多数角色通用），在此基础上调整
      if (defaults[id]) {
        setConfig({ effectiveSubs: [...(defaults[id].effectiveSubs || [])], weights: { ...(defaults[id].weights || {}) } })
        if (defaults[id].ratings) setRatings({ ...defaults[id].ratings })
        else setRatings({ ...globalRatings })
      } else {
        setConfig({ effectiveSubs: [20, 22], weights: {} })
        setRatings({ ...globalRatings })
      }
    } catch (_) {}
  }

  // 关闭前检查未保存修改
  const requestClose = () => {
    if (dirty && !confirm('当前角色的修改尚未保存，退出后将丢失，是否退出？')) return
    onClose()
  }

  const toggleSub = (type) => {
    const cur = config || { effectiveSubs: [], weights: {} }
    const next = cur.effectiveSubs.includes(type)
      ? cur.effectiveSubs.filter(t => t !== type)
      : [...cur.effectiveSubs, type]
    setConfig({ effectiveSubs: next, weights: { ...(cur.weights || {}) } })
    setDirty(true)
  }

  const setWeight = (type, w) => {
    const cur = config || { effectiveSubs: [], weights: {} }
    const next = Math.max(0, Math.min(1, Math.round((Number(w) || 0) * 100) / 100))
    setConfig({ effectiveSubs: cur.effectiveSubs, weights: { ...(cur.weights || {}), [type]: next } })
    setDirty(true)
  }

  // 保存：写入基准库 settings 表（开发者模式直写基准库）
  const handleSave = async () => {
    try {
      const [defaultsRes] = await Promise.all([
        query(`SELECT value FROM settings WHERE key = 'worldtree_build_defaults'`),
      ])
      const defaults = JSON.parse(defaultsRes?.data?.[0]?.value || '{}')
      if (charId != null) {
        // 合并当前角色配置 + 该角色评级标准
        const cur = defaults[charId] || { effectiveSubs: [], weights: {} }
        defaults[charId] = { ...cur, ...(config || {}), ratings: { ...ratings } }
      }
      await query(`INSERT OR REPLACE INTO settings (key, value) VALUES ('worldtree_build_defaults', ?)`, [JSON.stringify(defaults)])
      setDefaultsMap(defaults)
      setDirty(false)
      setSaved({ type: 'ok', text: '已保存到基准库' })
    } catch (e) {
      setSaved({ type: 'err', text: '保存失败: ' + e.message })
    }
  }

  const effectiveSubs = config?.effectiveSubs || []
  const weights = config?.weights || {}
  const selectedChar = charList.find(c => c.id === charId)

  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/60 backdrop-blur-sm p-3" onClick={requestClose}>
      <div className="w-[560px] max-w-full max-h-full flex flex-col rounded-xl bg-surface-900 border border-white/10 shadow-2xl animate-scale-in"
        onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/10 shrink-0">
          <span className="text-xs font-medium text-surface-200 flex items-center gap-2">
            角色练度评析设置
            {dirty && <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400">未保存</span>}
          </span>
          <button onClick={requestClose} className="p-1 rounded-lg hover:bg-white/10 text-surface-500 hover:text-white transition-colors"><X className="w-4 h-4" /></button>
        </div>
        <div className="flex flex-1 overflow-hidden">
          {/* 左侧：角色列表 */}
          <div className="w-40 shrink-0 border-r border-white/10 flex flex-col">
            <p className="px-3 pt-2.5 pb-1.5 text-[9px] text-surface-500">选择角色</p>
            <div className="flex-1 overflow-y-auto px-2 pb-2 space-y-0.5">
              {charList.map(c => {
                const active = c.id === charId
                const hasConfig = !!defaultsMap[c.id]
                return (
                  <button key={c.id} onClick={() => selectChar(c.id)}
                    className={`w-full flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-[10px] transition-colors text-left ${
                      active ? 'bg-purple-500/20 text-purple-200 border border-purple-500/40' : 'text-surface-300 hover:bg-white/5 border border-transparent'
                    }`}>
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${ELEM_DOT[c.element_id] || 'bg-surface-600'}`} />
                    <span className="flex-1 truncate">{c.name_zh}</span>
                    {hasConfig && <span className="w-1.5 h-1.5 rounded-full bg-green-400 shrink-0" title="已配置" />}
                  </button>
                )
              })}
            </div>
          </div>
          {/* 右侧：设置面板 */}
          <div className="flex-1 flex flex-col min-w-0">
            <div className="flex-1 overflow-y-auto p-3 space-y-3">
              {!charId ? (
                <div className="flex flex-col items-center justify-center py-16 text-surface-600">
                  <Swords className="w-8 h-8 mb-2 opacity-40" />
                  <p className="text-[10px]">从左侧选择角色以编辑默认配置</p>
                </div>
              ) : (
                <>
                  {/* 当前角色 */}
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] font-medium text-surface-200">{selectedChar?.name_zh || charId}</p>
                    {defaultsMap[charId] && <span className="text-[8px] px-1.5 py-0.5 rounded bg-green-500/10 text-green-400">已有默认配置</span>}
                  </div>
                  {/* 有效副词条 */}
                  <div>
                    <p className="text-[9px] text-surface-500 mb-1">默认有效副词条</p>
                    <div className="flex flex-wrap gap-1">
                      {Object.entries(SUB_NAMES).map(([type, name]) => {
                        const active = effectiveSubs.includes(Number(type))
                        return (
                          <button key={type} onClick={() => toggleSub(Number(type))}
                            className={`px-1.5 py-0.5 rounded text-[9px] transition-colors ${active ? 'bg-green-500/20 text-green-300 border border-green-500/40' : 'bg-surface-800/60 text-surface-500 border border-surface-700/40 hover:text-surface-300'}`}>
                            {name}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                  {/* 权重 */}
                  {effectiveSubs.length > 0 && (
                    <div>
                      <p className="text-[9px] text-surface-500 mb-1">默认收益权重（0~1，仅可下调）</p>
                      <div className="space-y-1">
                        {effectiveSubs.map(type => (
                          <div key={type} className="flex items-center gap-2">
                            <span className="text-[9px] text-green-400 w-14 shrink-0 truncate">{SUB_NAMES[type]}</span>
                            <input type="range" min={0} max={1} step={0.05} value={weights[type] ?? 1}
                              onChange={e => setWeight(type, e.target.value)}
                              className="flex-1 min-w-0 accent-green-500 h-1" />
                            <span className="text-[9px] text-surface-400 font-mono w-10 text-right shrink-0">{(weights[type] ?? 1).toFixed(2)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {/* 评级标准（全局） */}
                  <div className="pt-2 border-t border-white/10">
                    <p className="text-[9px] text-surface-500 mb-1">评分评级标准（当前角色，达到该分数即评级，从高到低）</p>
                    <div className="grid grid-cols-5 gap-1.5">
                      {['SSS', 'S', 'A', 'B', 'C'].map(key => (
                        <div key={key} className="flex flex-col items-center gap-0.5 rounded-lg bg-surface-800/60 border border-surface-700/40 px-1 py-1.5">
                          <span className={`text-[12px] ${RATING_STYLES[key]}`}>{key}</span>
                          <input type="number" min={0} step={1} value={ratings[key] ?? 0}
                            onChange={e => { setRatings(prev => ({ ...prev, [key]: Math.max(0, Math.round(Number(e.target.value) || 0)) })); setDirty(true) }}
                            className="w-full text-center bg-surface-700/50 border border-surface-600 rounded px-1 py-0.5 text-[10px] text-surface-100 focus:outline-none" />
                        </div>
                      ))}
                    </div>
                    <p className="text-[8px] text-surface-600 mt-1">例：评分 ≥ SSS 分数显示 SSS，否则依次比较 S/A/B/C</p>
                  </div>
                  {saved && <div className={`px-2 py-1.5 rounded text-[10px] ${saved.type === 'ok' ? 'text-green-400 bg-green-500/10' : 'text-red-400 bg-red-500/10'}`}>{saved.text}</div>}
                </>
              )}
            </div>
            <div className="px-3 py-2.5 border-t border-white/10 flex justify-end gap-2 shrink-0">
              <button onClick={requestClose} className="px-3 py-1.5 rounded-lg text-[10px] bg-surface-800 hover:bg-surface-700 text-surface-300 transition-colors">取消</button>
              <button onClick={handleSave} disabled={!charId}
                className="px-3 py-1.5 rounded-lg text-[10px] bg-purple-600 hover:bg-purple-500 text-white transition-colors disabled:opacity-40">保存到基准库</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

// ─── 主内容 ───
function MainContent({
  data, hasApi, good, goodMeta, uid, charDBMap, dailyData, dailyRecordedAt, dailySyncError,
  onOpenBuildSettings, onImportGood, onRefreshDaily, onRelogin,
  launchRequest = null, onLaunchHandled,
}) {
  const [tab, setTab] = useState(hasApi ? 'overview' : 'artifacts')
  const [selectedChar, setSelectedChar] = useState(null)
  const [autoOpenOptimizerCharId, setAutoOpenOptimizerCharId] = useState(null)
  const [launchCombatConfig, setLaunchCombatConfig] = useState(null)
  const [launchLoadout, setLaunchLoadout] = useState(null)
  const index = data.index?.data||{}
  const stats = index.stats||{}
  const avatars = index.avatars||[]
  const worlds = index.world_explorations||[]
  const worldDisplay = index.world_exploration_display||[]
  // 合并角色列表：characters.list 为准（含最新版本新增角色），index.avatars 补充字段。
  // 必须 memo：头像加载副作用以它为依赖，每次渲染都新建数组会导致无限重载。
  const mergedAvatars = useMemo(() => {
    const list = data.characters?.data?.list || []
    const idx = data.index?.data?.avatars || []
    if (!list.length) return idx
    const byId = {}
    for (const a of idx) byId[a.id] = a
    return list.map(c => ({ ...(byId[c.id] || {}), ...c }))
  }, [data])
  const cd = data.characterDetail?.data||{}
  const abyss = data.spiralAbyss?.data
  const abyssPrev = data.spiralAbyssPrev?.data
  const daily = dailyData||data.dailyNote?.data
  // 只在概览 / 便笺页启用 5 秒级本地推算，其它页签不做无意义重渲染
  const liveDaily = useLiveDaily(tab === 'overview' || tab === 'daily' ? daily : null, dailyRecordedAt)
  const rcDetail = data.roleCombat?.data?.data||[]
  const hardChallengeDetail = data.hardChallenge?.data?.data||[]
  const cdMap = useMemo(() => { const m={}; if(cd.list) for(const c of cd.list) m[c.base?.id]=c; return m }, [data])
  const charArt = useCharArt(mergedAvatars, charDBMap)

  // 从实战分析局跳转：选中角色并自动打开圣遗物分配建议
  useEffect(() => {
    if (!launchRequest?.characterId) return
    const targetId = Number(launchRequest.characterId)
    const target = mergedAvatars.find((item) => Number(item.id) === targetId)
      || (good?.characters || []).find((item) => Number(item.id) === targetId)
    setTab('characters')
    if (target) setSelectedChar(withDetailAliases(target))
    setAutoOpenOptimizerCharId(targetId)
    setLaunchCombatConfig(launchRequest.combatConfig || null)
    setLaunchLoadout(launchRequest.loadout || null)
    onLaunchHandled?.()
  }, [launchRequest, mergedAvatars, good, onLaunchHandled])

  // 角色页宽度自适应：小程序窗口可以拖到很窄，此时「列表 + 详情」并排会把图标压得极小，
  // 因此按容器实测宽度切换版式（并排 → 窄窗的横滑快捷条 + 全宽详情）。
  const [paneRef, paneW] = useElementWidth(0)
  const roomy = paneW >= 620
  const panelW = Math.max(300, Math.min(460, Math.round(paneW * 0.45)))

  // 切换页签回到顶部：各模块高度差异很大，带着上一个模块的滚动位置会像「内容丢了」
  useEffect(() => {
    if (paneRef.current) paneRef.current.scrollTop = 0
  }, [tab, paneRef])

  // 成就数以 GOOD 快照的阶段完成数为准（与成就页一致）；快照尚未映射完成时先用快照 stats 兜底
  const goodAchievements = good
    ? (good.achievements?.exported ? (good.achievementSummary?.totals?.stageCompleted ?? null) : null)
    : (goodMeta?.stats?.achievements ?? null)
  const tabs = [
    ...(hasApi ? [
      {key:'overview',label:'概览',icon:TrendingUp},
      {key:'explore',label:'探索',icon:MapPin},
      {key:'characters',label:`角色(${mergedAvatars.length})`,icon:Users},
      {key:'weapons',label:good ? `武器(${good.counts.weapons})` : '武器',icon:Swords},
      {key:'artifacts',label:good ? `圣遗物(${good.counts.artifacts})` : '圣遗物',icon:Gem},
      {key:'achievements',label:goodAchievements != null ? `成就(${goodAchievements})` : '成就',icon:Award},
      {key:'materials',label:good?.counts?.materials != null ? `材料(${good.counts.materials})` : '材料',icon:Boxes},
      {key:'challenge',label:'挑战',icon:Swords},
      {key:'daily',label:'便笺',icon:Clock},
    ] : [
      {key:'characters',label:good ? `角色(${good.counts.characters})` : '角色',icon:Users},
      {key:'weapons',label:good ? `武器(${good.counts.weapons})` : '武器',icon:Swords},
      {key:'artifacts',label:good ? `圣遗物(${good.counts.artifacts})` : '圣遗物',icon:Gem},
      {key:'achievements',label:goodAchievements != null ? `成就(${goodAchievements})` : '成就',icon:Award},
      {key:'materials',label:good?.counts?.materials != null ? `材料(${good.counts.materials})` : '材料',icon:Boxes},
    ]),
  ]

  return (
    <div className="flex flex-col h-full">
      <div className="flex flex-wrap items-center gap-1 gap-y-1 px-3 py-1.5 border-b border-surface-700/30 shrink-0">
        {tabs.map(t=>(
          <button key={t.key} onClick={()=>{setTab(t.key);setSelectedChar(null)}}
            aria-current={tab===t.key ? 'page' : undefined}
            className={`px-2.5 py-1 rounded-lg text-[11px] whitespace-nowrap transition-colors flex items-center gap-1 ${tab===t.key?'bg-surface-700 text-white shadow-sm':'text-surface-400 hover:text-surface-200 hover:bg-surface-800/60'}`}>
            <t.icon className="w-3.5 h-3.5"/>{t.label}</button>
        ))}
      </div>
      <div className="flex items-center gap-1.5 px-3 py-1.5 border-b border-surface-700/20 bg-surface-800/20 text-[9px] text-surface-500 shrink-0 overflow-x-auto">
        <span>数据源</span>
        <span className={hasApi ? 'text-green-400' : 'text-surface-600'}>{hasApi ? '扫码已加载' : '扫码未登录'}</span>
        <span className="text-surface-700">·</span>
        <span className={good ? 'text-sky-300' : 'text-surface-600'}>
          {good ? `GOOD ${goodMeta?.created_at?.slice(0, 16) || ''}` : 'GOOD 未导入'}
        </span>
        {onImportGood && (
          <button onClick={onImportGood} className="ml-auto px-2 py-0.5 rounded-md bg-sky-500/10 border border-sky-500/25 text-sky-300 hover:bg-sky-500/20 transition-colors">
            {good ? '更新 GOOD' : '导入 GOOD'}
          </button>
        )}
      </div>
      {!hasApi && (
        <div className="mx-3 mt-2 px-2.5 py-1.5 rounded-lg bg-sky-500/5 border border-sky-500/20 text-[9px] text-sky-200/80">
          当前是 GOOD-only 账号：角色/武器/圣遗物/成就来自快照；扫码登录后可查看探索、挑战、便笺。
        </div>
      )}
      <div ref={paneRef} className="flex-1 overflow-y-auto p-3 space-y-3" style={tab==='characters'&&selectedChar?{paddingBottom:0}:{}}>
        {tab==='characters'&&!hasApi&&<GoodCharacterPanel good={good} onImportGood={onImportGood} />}
        {tab==='weapons'&&<WeaponInventoryPanel good={good} onImportGood={onImportGood} />}
        {tab==='artifacts'&&<ArtifactInventoryPanel good={good} onImportGood={onImportGood} />}
        {tab==='achievements'&&<AchievementPanel good={good} onImportGood={onImportGood} />}
        {tab==='materials'&&<MaterialInventoryPanel good={good} onImportGood={onImportGood} />}
        {hasApi && tab==='overview'&&<OverviewPanel
          stats={stats} daily={liveDaily} abyss={abyss}
          worlds={worlds} worldDisplay={worldDisplay}
          rcDetail={rcDetail} hardChallengeDetail={hardChallengeDetail}
          onNavigate={setTab}
          contentWidth={paneW}
          achievementCount={goodAchievements}
        />}
        {tab==='explore'&&<ExplorePanel stats={stats} worlds={worlds} worldDisplay={worldDisplay}/>}
        {tab==='daily'&&<DailyPanel
          daily={liveDaily}
          recordedAt={dailyRecordedAt}
          syncError={dailySyncError}
          onRefresh={onRefreshDaily}
          onRelogin={onRelogin}
        />}
        {tab==='challenge'&&<ChallengePanel
          abyss={abyss} abyssPrev={abyssPrev}
          rcDetail={rcDetail}
          hardChallengeDetail={hardChallengeDetail}
          stats={stats}
          charDBMap={charDBMap}
        />}
        {hasApi&&tab==='characters'&&<div>
          {!selectedChar && <CharacterGrid avatars={mergedAvatars} imgs={charArt} charDBMap={charDBMap} onSelect={setSelectedChar} cdMap={cdMap}/>}
          {selectedChar && (roomy ? (
            <div className="flex gap-3 items-start">
              <div className="flex-1 min-w-0 overflow-visible">
                <CharacterGrid avatars={mergedAvatars} imgs={charArt} charDBMap={charDBMap} onSelect={setSelectedChar} selectedId={selectedChar.id} cdMap={cdMap} />
              </div>
              <div className="min-w-0 shrink-0 overflow-visible border-l border-surface-700/30 pl-3" style={{width: panelW}}>
                <CharacterDetail char={selectedChar} charDetail={cdMap[selectedChar.id]} charDBMap={charDBMap} good={good} uid={uid} onBack={()=>setSelectedChar(null)} sidePanel onOpenBuildSettings={onOpenBuildSettings}
                  autoOpenOptimizer={autoOpenOptimizerCharId === selectedChar.id}
                  onAutoOpenHandled={() => setAutoOpenOptimizerCharId(null)}
                  initialCombatConfig={launchCombatConfig}
                  initialLoadout={launchLoadout} />
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <CharStrip avatars={mergedAvatars} imgs={charArt} selectedId={selectedChar.id} onSelect={setSelectedChar} onBack={()=>setSelectedChar(null)} />
              <div className="border-t border-surface-700/30 pt-2">
                <CharacterDetail char={selectedChar} charDetail={cdMap[selectedChar.id]} charDBMap={charDBMap} good={good} uid={uid} onBack={()=>setSelectedChar(null)} onOpenBuildSettings={onOpenBuildSettings}
                  autoOpenOptimizer={autoOpenOptimizerCharId === selectedChar.id}
                  onAutoOpenHandled={() => setAutoOpenOptimizerCharId(null)}
                  initialCombatConfig={launchCombatConfig}
                  initialLoadout={launchLoadout} />
              </div>
            </div>
          ))}
        </div>}
      </div>
    </div>
  )
}

// 详情页历史字段别名（列表项字段名与详情页取值不完全一致，这里补齐）
function withDetailAliases(c) {
  return { ...c, avatar_level: c.level, constellation: c.actived_constellation_num }
}

// ─── 角色头像（card_art）加载：网格与快捷条共用同一份，避免重复读图 ───
function useCharArt(avatars, charDBMap) {
  const [imgs, setImgs] = useState({})
  useEffect(()=>{
    let cancelled = false
    const load = async () => {
      const m = {}
      for (const c of avatars) {
        const art = charDBMap?.[c.id]?.card_art
        if (art) {
          const r = await window.electronAPI?.readImage?.(art.replace('.png',''))
          if (r?.data) { m[c.id] = r.data; continue }
        }
        m[c.id] = null
      }
      if (!cancelled) setImgs(m)
    }
    load()
    return () => { cancelled = true }
  },[avatars, charDBMap])
  return imgs
}

// ─── 角色网格 ───
function CharacterGrid({ avatars, imgs, charDBMap, onSelect, selectedId, cdMap }) {
  const { query, devMode } = useDb()
  const [search,setSearch]=useState('');const[elemFilter,setElemFilter]=useState('');const[sortBy,setSortBy]=useState('default')
  const [ratingsMap, setRatingsMap] = useState(null) // { id: { score, rating } } — 练度评级缓存
  const [ratingsLoading, setRatingsLoading] = useState(false)
  const [restoreAllState, setRestoreAllState] = useState(null) // { loading: bool, msg: string }
  // 列数跟着「本容器实际宽度」走，而不是浏览器视口断点。
  // 小程序窗口可以拖得很窄，视口断点不会变，固定列数会把图标压到 20px 以下。
  const [gridRef, gridW] = useElementWidth(0)
  const cols = columnsForWidth(gridW, { min: 52, gap: 4, max: 11 })

  // 计算全部角色的练度评级（配置来自 user.db + 基准库默认/评级标准）
  const ensureRatings = async () => {
    if (ratingsMap || ratingsLoading) return
    setRatingsLoading(true)
    try {
      const [defaultsRes, ratingRes] = await Promise.all([
        query(`SELECT value FROM settings WHERE key = 'worldtree_build_defaults'`),
        query(`SELECT value FROM settings WHERE key = 'worldtree_rating_standards'`),
      ])
      let defaults = {}
      try { defaults = JSON.parse(defaultsRes?.data?.[0]?.value || '{}') } catch (_) {}
      let globalRatings = DEFAULT_RATINGS
      try { const r = JSON.parse(ratingRes?.data?.[0]?.value || 'null'); if (r) globalRatings = r } catch (_) {}
      const map = {}
      await Promise.all(avatars.map(async (c) => {
        // 1) 加载该角色用户配置（无则用默认配置，再无则默认暴击/爆伤）
        let cfg = null
        try { const r = await window.electronAPI?.worldtreeBuildLoad(c.id); if (r?.success) cfg = r.config } catch (_) {}
        if (!cfg && defaults[c.id]) cfg = { effectiveSubs: [...(defaults[c.id].effectiveSubs || [])], weights: { ...(defaults[c.id].weights || {}) } }
        if (!cfg) cfg = { effectiveSubs: [20, 22], weights: {} }
        // 2) 评级标准：角色独有 → 全局
        const standards = defaults[c.id]?.ratings || globalRatings
        // 3) 统计圣遗物有效副词条评分
        const relics = cdMap?.[c.id]?.relics || []
        let score = 0
        for (const r of relics) {
          for (const s of (r.sub_property_list || r.subs || r.sub || [])) {
            if (!cfg.effectiveSubs.includes(s.property_type)) continue
            const cnt = substatCount(s, r.rarity)
            if (cnt == null) continue
            score += cnt * (cfg.weights[s.property_type] ?? 1)
          }
        }
        score = Math.round(score * 100) / 100
        let rating = null
        for (const key of ['SSS', 'S', 'A', 'B', 'C']) {
          if (standards[key] != null && score >= standards[key]) { rating = key; break }
        }
        map[c.id] = { score, rating }
      }))
      setRatingsMap(map)
    } catch (_) {} finally { setRatingsLoading(false) }
  }

  const cycleSort = () => {
    const order = ['default', 'id', 'rating']
    const next = order[(order.indexOf(sortBy) + 1) % order.length]
    setSortBy(next)
    if (next === 'rating') ensureRatings()
  }

  // 开发者模式：一键将全部角色恢复为各自的默认配置（有默认→开发者默认，无默认→内置暴击/爆伤）
  const restoreAllDefaults = async () => {
    if (!confirm(`将全部 ${avatars.length} 个角色恢复为各自的默认有效副词条配置？\n（无默认配置的角色将恢复为暴击率+暴击伤害）`)) return
    setRestoreAllState({ loading: true, msg: '' })
    try {
      const [defaultsRes] = await Promise.all([
        query(`SELECT value FROM settings WHERE key = 'worldtree_build_defaults'`),
      ])
      const defaults = JSON.parse(defaultsRes?.data?.[0]?.value || '{}')
      let done = 0
      for (const c of avatars) {
        const d = defaults[c.id]
        const cfg = d
          ? { effectiveSubs: [...(d.effectiveSubs || [])], weights: { ...(d.weights || {}) } }
          : { effectiveSubs: [20, 22], weights: {} }
        try { await window.electronAPI?.worldtreeBuildSave(c.id, cfg) } catch (_) {}
        done++
        if (done % 10 === 0 || done === avatars.length) {
          setRestoreAllState({ loading: true, msg: `已处理 ${done}/${avatars.length}` })
        }
      }
      setRestoreAllState({ loading: false, msg: `已恢复全部 ${avatars.length} 个角色` })
      setTimeout(() => setRestoreAllState(null), 3000)
    } catch (e) {
      setRestoreAllState({ loading: false, msg: '恢复失败: ' + (e.message || '未知错误') })
      setTimeout(() => setRestoreAllState(null), 4000)
    }
  }

  let fil=[...avatars];if(search)fil=fil.filter(c=>c.name.includes(search));if(elemFilter)fil=fil.filter(c=>c.element===elemFilter)
  if(sortBy==='id')fil.sort((a,b)=>a.id-b.id)
  if(sortBy==='rating') {
    const order = { SSS: 5, S: 4, A: 3, B: 2, C: 1, null: 0 }
    fil.sort((a,b) => (order[(ratingsMap?.[b.id]?.rating) ?? null] - order[(ratingsMap?.[a.id]?.rating) ?? null]) || (a.id - b.id))
  }
  const ratingLabel = { SSS: 'SSS', S: 'S', A: 'A', B: 'B', C: 'C' }
  return <div className="space-y-2">
    <div className="flex flex-wrap gap-1.5 sticky top-0 z-10 items-center"><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="搜索..." className="flex-1 min-w-0 px-2 py-1 rounded bg-surface-800 border border-surface-600 text-[10px] text-surface-100 placeholder-surface-500 focus:outline-none focus:border-green-500"/>
    <select value={elemFilter} onChange={e=>setElemFilter(e.target.value)} className="shrink-0 px-1.5 py-1 rounded bg-surface-800 border border-surface-600 text-[10px] text-surface-300 max-w-[70px]"><option value="">元素</option>{[...new Set(avatars.map(c=>c.element).filter(Boolean))].map(e=><option key={e} value={e}>{EN[e]}</option>)}</select>
    <button onClick={cycleSort} className={`shrink-0 whitespace-nowrap px-1.5 py-1 rounded border text-[10px] flex items-center gap-0.5 transition-colors ${sortBy!=='default'?'bg-green-500/20 border-green-500/50 text-green-400':'bg-surface-800 border-surface-600 text-surface-300 hover:text-surface-200'}`} title="点击切换排序：默认 → ID → 练度评级">
      <ArrowUpDown className="w-2.5 h-2.5" />{sortBy==='default'?'默认':sortBy==='id'?'ID':(ratingsLoading?'评级…':'评级')}
    </button>
    {devMode && (
      <button onClick={restoreAllDefaults} disabled={restoreAllState?.loading}
        className={`shrink-0 whitespace-nowrap px-1.5 py-1 rounded border text-[10px] flex items-center gap-0.5 transition-colors disabled:opacity-50 ${restoreAllState?.loading ? 'bg-amber-500/20 border-amber-500/50 text-amber-400' : 'bg-purple-500/15 border-purple-500/40 text-purple-300 hover:bg-purple-500/25'}`}
        title="将全部角色恢复为各自的默认配置（无默认的角色恢复为暴击率+暴击伤害）">
        {restoreAllState?.loading ? '恢复中…' : '全部恢复默认'}
      </button>
    )}</div>
    {restoreAllState?.msg && <div className={`px-2 py-1 rounded text-[9px] ${restoreAllState.loading ? 'text-amber-400 bg-amber-500/10' : 'text-green-400 bg-green-500/10'}`}>{restoreAllState.msg}</div>}
    <div ref={gridRef} className="grid gap-1" style={{gridTemplateColumns:`repeat(${cols}, minmax(0, 1fr))`}}>{fil.map(c=>{const img=imgs?.[c.id]
      const rating = ratingsMap?.[c.id]?.rating
      return <div key={c.id} onClick={()=>onSelect(withDetailAliases(c))}
        className={`relative rounded-lg border overflow-hidden cursor-pointer group ${selectedId===c.id?'border-green-500/60 bg-surface-700/50':'border-surface-700/30 bg-surface-800/40 hover:border-green-500/40 hover:bg-surface-700/40'}`}>
        <div className="aspect-square bg-surface-900/50 flex items-center justify-center overflow-hidden">{img?<img src={img} className="w-full h-full object-cover" loading="lazy"/>:<span className="text-xl font-bold text-surface-600">{c.name[0]}</span>}</div>
        <div className="px-1 py-1 text-center bg-surface-800/60"><div className="text-[9px] font-medium truncate">{c.name}</div><div className="flex items-center justify-center gap-0.5 text-[7px] text-surface-400"><span>Lv.{c.level}</span>{c.actived_constellation_num>0&&<span className="text-purple-400">C{c.actived_constellation_num}</span>}</div></div>
        {sortBy==='rating' && rating && <span className={`absolute top-0.5 right-0.5 px-1 rounded text-[8px] ${RATING_STYLES[rating]}`}>{ratingLabel[rating]}</span>}
      </div>})}
    </div>
    {fil.length===0&&<div className="text-center py-8 text-[10px] text-surface-500">无匹配</div>}
  </div>
}

// ─── 窄窗角色快捷条 ───
// 窗口很窄时不再并排摆「网格 + 详情」（那会把图标压到看不清），改成：
// 顶部一条横向滚动的头像快捷条（固定 44px，永远看得清），下方全宽显示角色详情。
function CharStrip({ avatars, imgs, selectedId, onSelect, onBack }) {
  const scRef = useRef(null)
  useEffect(() => {
    const el = scRef.current?.querySelector('[data-active="1"]')
    if (el?.scrollIntoView) el.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [selectedId])
  return <div className="flex items-center gap-1.5">
    <button onClick={onBack} title="返回角色列表"
      className="shrink-0 flex items-center gap-0.5 px-1.5 py-1 rounded text-[10px] bg-surface-800 border border-surface-600 text-surface-300 hover:text-white hover:border-green-500/50 transition-colors">
      <ArrowLeft className="w-3 h-3"/>列表
    </button>
    <div ref={scRef} className="flex-1 min-w-0 flex gap-1 overflow-x-auto py-0.5">
      {avatars.map(c=>{
        const img = imgs?.[c.id]
        const active = selectedId === c.id
        return <button key={c.id} onClick={()=>onSelect(withDetailAliases(c))} title={c.name}
          data-active={active?'1':'0'}
          className={`shrink-0 w-11 h-11 rounded-lg overflow-hidden border transition-colors ${active?'border-green-500 ring-2 ring-green-500/40':'border-surface-700/40 hover:border-green-500/50'}`}>
          {img
            ? <img src={img} className="w-full h-full object-cover" loading="lazy" alt={c.name}/>
            : <span className="flex items-center justify-center w-full h-full text-sm font-bold text-surface-600 bg-surface-900/50">{(c.name||'?')[0]}</span>}
        </button>
      })}
    </div>
  </div>
}

// ─── 角色详情（横向排版优化）───
// ─── 角色详情（修复头像、武器紧凑、圣遗物排版、命座行内）───
function CharacterDetail({
  char, charDetail, charDBMap, good, uid, onBack, sidePanel, onOpenBuildSettings,
  autoOpenOptimizer = false, onAutoOpenHandled, initialCombatConfig = null, initialLoadout = null,
}) {
  const navigate = useNavigate()
  const dbc = charDBMap[char.id]
  const w = charDetail?.weapon||char.weapon
  const relics = charDetail?.relics||char.relics||[]
  const consts = charDetail?.constellations||char.constellations||[]
  const skills = charDetail?.skills||[]
  const props = charDetail?.selected_properties||[]
  const [avatarImg, setAvatarImg] = useState(null)
  const [showAllProps, setShowAllProps] = useState(false)
  const [showArtifactOptimizer, setShowArtifactOptimizer] = useState(false)
  // 从实战分析局跳转时自动打开圣遗物分配建议（只消费一次）
  useEffect(() => {
    if (!autoOpenOptimizer) return
    setShowArtifactOptimizer(true)
    onAutoOpenHandled?.()
  }, [autoOpenOptimizer, onAutoOpenHandled])
  const [hoverSkill, setHoverSkill] = useState(null)
  const [hoverCon, setHoverCon] = useState(null)
  const [tipPos, setTipPos] = useState(null) // {top, left} for fixed-position tooltip
  const iconRefs = useRef({})

  // ── 练度分析：有效副词条配置（user.db）+ 默认配置/评级标准（基准库 settings）──
  const { query } = useDb()
  const [buildConfig, setBuildConfig] = useState(null) // { effectiveSubs: [], weights: {} }
  const [defaultConfig, setDefaultConfig] = useState(null) // 开发者设置的默认配置
  const [ratingStandards, setRatingStandards] = useState(null) // { SSS:36, S:30, ... }

  useEffect(() => {
    let mounted = true
    ;(async () => {
      try {
        const [cfgRes, defaultsRes, ratingRes] = await Promise.all([
          window.electronAPI?.worldtreeBuildLoad(char.id),
          query(`SELECT value FROM settings WHERE key = 'worldtree_build_defaults'`),
          query(`SELECT value FROM settings WHERE key = 'worldtree_rating_standards'`),
        ])
        if (!mounted) return
        let defaults = {}
        try { defaults = JSON.parse(defaultsRes?.data?.[0]?.value || '{}') } catch (_) {}
        // 无用户配置时：自动应用开发者默认（若有），否则默认带上暴击率/暴击伤害
        let cfg = cfgRes?.success ? cfgRes.config : null
        if (!cfg && defaults[char.id]) {
          cfg = {
            effectiveSubs: [...(defaults[char.id].effectiveSubs || [])],
            weights: { ...(defaults[char.id].weights || {}) },
          }
        }
        if (!cfg) cfg = { effectiveSubs: [20, 22], weights: {} }
        setBuildConfig(cfg)
        // 始终重置默认配置缓存（无默认配置时为 null，避免继承上一个角色的默认配置）
        setDefaultConfig(defaults[char.id] || null)
        // 评级标准：优先该角色配置中的 ratings，其次全局默认值
        if (defaults[char.id]?.ratings) {
          setRatingStandards(defaults[char.id].ratings)
        } else {
          try {
            const ratings = JSON.parse(ratingRes?.data?.[0]?.value || 'null')
            if (ratings) setRatingStandards(ratings)
          } catch (_) {}
        }
      } catch (_) {}
    })()
    return () => { mounted = false }
  }, [char.id, query])

  // 保存/更新有效副词条配置到 user.db
  const updateBuildConfig = useCallback((next) => {
    setBuildConfig(next)
    window.electronAPI?.worldtreeBuildSave(char.id, next).catch(() => {})
  }, [char.id])

  // 恢复默认配置（含该角色默认评级标准）
  // 实时查询基准库最新默认配置，避免使用挂载时的旧缓存（设置页修改后能立即生效）
  // 无默认配置的角色：恢复为内置默认（暴击率+暴击伤害，评级用全局默认）
  const restoreDefaultBuild = useCallback(async () => {
    try {
      const [defaultsRes, ratingRes] = await Promise.all([
        query(`SELECT value FROM settings WHERE key = 'worldtree_build_defaults'`),
        query(`SELECT value FROM settings WHERE key = 'worldtree_rating_standards'`),
      ])
      const defaults = JSON.parse(defaultsRes?.data?.[0]?.value || '{}')
      const d = defaults[char.id]
      const next = d
        ? { effectiveSubs: [...(d.effectiveSubs || [])], weights: { ...(d.weights || {}) } }
        : { effectiveSubs: [20, 22], weights: {} }
      updateBuildConfig(next)
      if (d?.ratings) {
        setRatingStandards({ ...d.ratings })
      } else {
        try {
          const ratings = JSON.parse(ratingRes?.data?.[0]?.value || 'null')
          if (ratings) setRatingStandards(ratings)
        } catch (_) {}
      }
      setDefaultConfig(d || null)
    } catch (_) {}
  }, [char.id, query, updateBuildConfig])

  useLayoutEffect(() => {
    const active = hoverSkill !== null ? { idx: hoverSkill, isCon: false } : hoverCon !== null ? { idx: hoverCon, isCon: true } : null
    if (!active) { setTipPos(null); return }
    const key = `${active.isCon ? 'c' : 's'}${active.idx}`
    const iconEl = iconRefs.current[key]
    if (!iconEl) { setTipPos(null); return }
    const ir = iconEl.getBoundingClientRect()
    // 临时渲染测量提示窗大小
    const tipW = active.isCon ? Math.min(280, window.innerWidth - 16) : Math.min(260, window.innerWidth - 16)
    const tipH = Math.min(window.innerHeight * 0.6, 400)
    let left = ir.left + ir.width / 2 - tipW / 2
    let top = ir.bottom + 4
    if (left + tipW > window.innerWidth - 8) left = window.innerWidth - tipW - 8
    if (left < 8) left = 8
    if (top + tipH > window.innerHeight - 8) top = ir.top - tipH - 4
    if (top < 8) top = 8
    setTipPos({ top, left, w: tipW, isCon: active.isCon })
  }, [hoverSkill, hoverCon])

  useEffect(() => {
    (async () => {
      const art = dbc?.card_art
      if (art) {
        try {
          const r = await window.electronAPI?.readImage?.(art.replace('.png',''))
          if (r?.data) { setAvatarImg(r.data); return }
        } catch (_) {}
      }
      try {
        const icon = charDetail?.base?.icon || charDetail?.base?.image || char.image
        if (icon) setAvatarImg(icon)
      } catch (_) {}
    })()
  }, [char.id, dbc, charDetail, char.image])

  const elemColor = EC[char.element] || 'text-surface-400'
  const elemBg = EB[char.element] || 'bg-surface-800/60'
  const elemConsBg = ECONS[char.element] || 'bg-surface-700/60 ring-1 ring-surface-400/60'

  // 格式化颜色描述文字（识别 <color=#XXX>...</color> 格式符）
  const formatDesc = (desc) => {
    if (!desc) return ''
    let html = desc.replace(/\\n/g,'<br/>')
    html = html.replace(/\{LINK#[^}]+\}([^\{<]*)((?:<color[^>]*>[^<]*<\/color>)*)\{\/LINK\}/g,'<b>$1$2</b>')
    html = html.replace(/\{LINK#[^}]+\}/g,'').replace(/\{\/LINK\}/g,'')
    html = html.replace(/<color=#([A-Fa-f0-9]+)>/g,'<span style="color:#$1">')
    html = html.replace(/<\/color>/g,'</span>')
    return html
  }

  // 元素伤害加成类型
  const elemDmgType = ELEM_DMG_MAP[char.element] || 50

  // 合并属性：selected_properties + extra_properties（均保留非零，用于精简模式）
  const extraProps = charDetail?.extra_properties||[]
  const mergedMap = {}
  for (const p of [...props, ...extraProps]) {
    const t = p.property_type
    if (SKIP_PROP_TYPES.has(t)) continue
    if (!PT[t]) continue
    if (mergedMap[t]) continue  // 去重，保留先出现的（selected优先）
    mergedMap[t] = p
  }
  // 全量属性列表（详情模式时全部显示，缺失项造fallback）
  const ALL_BASE_TYPES = [2000,2001,2002,28,999999]
  const ALL_ADV_TYPES = [20,22,26,27,23,80,81]
  const ALL_ELEM_TYPES = [30,40,41,42,43,44,45,46,29,50,51,52,53,54,55,56]
  const PCT_TYPES = new Set([20,22,23,26,27,29,30,40,41,42,43,44,45,46,50,51,52,53,54,55,56,80,81])
  const propMap = mergedMap
  // 精简模式常驻属性（按指定顺序：生命→攻击→防御→精通→元素增伤→暴击→爆伤→治疗→受治疗→充能）
  const alwaysOrder = [2000,2001,2002,28,elemDmgType,20,22,26,27,23]
  const alwaysProps = alwaysOrder.map(t => propMap[t]).filter(Boolean)
  // 详情模式：遍历全量列表，构建显示数组
  const buildDetailRow = (types) => types.map(t => propMap[t] || { property_type: t, final: PCT_TYPES.has(t) ? '0.0%' : '0', base: '', add: '' })

  // 仅有效的战斗技能（skill_type=1 的前3个：普攻、E、Q）
  const combatSkills = skills.filter(s => s.skill_type === 1).slice(0,3)

  return <div className="space-y-2.5 text-[11px] lg:text-[13px]">
    {!sidePanel && <button onClick={onBack} className="flex items-center gap-0.5 text-[12px] text-surface-400 hover:text-surface-200 mb-1"><ArrowLeft className="w-3.5 h-3.5"/>返回</button>}

    {!charDetail && <div className="px-2 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/25 text-[10px] text-amber-400">
      该角色详情数据暂未同步（米游社可能尚未生成最新角色快照），圣遗物/命座/面板将在下次爬取后显示
    </div>}

    {/* 第一行：头像 + 基本信息 + 武器 */}
    <div className="flex items-center gap-2.5">
      <div className="w-14 h-14 rounded-lg overflow-hidden border border-surface-600/50 shrink-0 bg-surface-800/80 flex items-center justify-center cursor-pointer hover:border-green-500/50"
        onClick={() => { if(char.id) navigate('/characters/' + char.id) }} title="打开角色详情">
        {avatarImg ? <img src={avatarImg} className="w-full h-full object-cover" alt=""/> : <span className="text-xl font-bold text-surface-600">{char.name[0]}</span>}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[14px] font-bold text-surface-200">{char.name}</span>
          {dbc?.name_zh && dbc.name_zh !== char.name && <span className="text-[10px] text-surface-400">{dbc.name_zh}</span>}
          {char.element&&<span className={`px-1.5 py-0 rounded ${elemBg} ${elemColor} text-[10px]`}>{EN[char.element]}</span>}
        </div>
        <div className="flex items-center gap-1.5 text-[10px] text-surface-400">
          <span>Lv.{char.avatar_level||char.level}</span>
          <span className="text-amber-400">{'★'.repeat(char.rarity)}</span>
        </div>
        <div className="text-[10px] text-surface-400 mt-0.5">
          <span>好感{char.fetter}</span>
          {(charDetail?.base?.actived_constellation_num||char.actived_constellation_num||0) > 0 && <span className="ml-2 text-purple-400">C{charDetail?.base?.actived_constellation_num||char.actived_constellation_num}</span>}
        </div>
      </div>
      {w&&<div className="flex items-center gap-2 shrink-0 cursor-pointer hover:bg-surface-700/30 rounded px-2 py-1"
        onClick={() => { if(w?.id) navigate('/weapons/' + w.id) }} title="打开武器详情">
        <img src={w.icon} className="w-9 h-9 lg:w-11 lg:h-11 rounded" alt=""/>
        <div className="text-[10px] lg:text-[12px] leading-tight">
          <div className="font-medium text-surface-300">{w.name}</div>
          <div className="text-surface-500">Lv.{w.level}</div>
          <div className="flex items-center gap-1"><span className="text-amber-400">{'★'.repeat(w.rarity)}</span><span className="text-purple-400">精{w.affix_level}</span></div>
        </div>
      </div>}
    </div>

    {/* 第二行：技能天赋图标 + 命之座图标 */}
    <div className="flex items-center gap-2 flex-wrap">
      {/* 技能天赋图标 */}
      {combatSkills.length>0&&combatSkills.map((s,si) => {
        const levels = [s.level, ...(s.is_enhanced ? [s.level] : [])]
        return <div key={si} className="relative">
          <div ref={el=>iconRefs.current['s'+si]=el} className="w-9 h-9 lg:w-10 lg:h-10 rounded-full bg-surface-800/60 flex items-center justify-center cursor-pointer hover:bg-surface-700/60 border border-surface-700/40 overflow-hidden"
            onMouseEnter={() => setHoverSkill(si)}
            onMouseLeave={() => setHoverSkill(null)}>
            {s.icon ? <img src={s.icon} className="w-7 h-7" alt=""/> : <span className="text-[9px]">{si+1}</span>}
          </div>
          <span className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full bg-surface-900 flex items-center justify-center text-[7px] text-surface-400 border border-surface-600">{s.level}</span>
          {hoverSkill === si && tipPos && !tipPos.isCon && createPortal(<div style={{position:'fixed',top:tipPos.top,left:tipPos.left,width:tipPos.w,zIndex:9999,pointerEvents:'none'}}>
            <div className="bg-surface-800 border border-surface-600 rounded-lg p-3 shadow-xl" style={{maxHeight:'60vh',overflow:'auto'}}>
              <div className="text-[12px] font-semibold text-surface-200 mb-1.5"
                dangerouslySetInnerHTML={{__html: formatDesc(s.name)}}/>
              <div className="text-[10px] text-surface-400 leading-relaxed"
                dangerouslySetInnerHTML={{__html: formatDesc(s.desc)}}/>
            </div>
          </div>, document.body)}
        </div>
      })}
      {/* 分隔线 */}
      {combatSkills.length>0 && consts.length>0 && <span className="text-surface-600 mx-1">|</span>}
      {/* 命之座图标 */}
      {consts.length>0&&<div className="flex items-center gap-1">
        {consts.map((con,i) => {
          const active = i < (char.actived_constellation_num||0)
          return <div key={i} className="relative">
            <div ref={el=>iconRefs.current['c'+i]=el} className={`w-7 h-7 lg:w-8 lg:h-8 rounded-lg flex items-center justify-center cursor-pointer transition-colors ${active ? elemConsBg : 'bg-surface-800/40 opacity-40'}`}
              onMouseEnter={() => setHoverCon(i)}
              onMouseLeave={() => setHoverCon(null)}>
              {con.icon ? <img src={con.icon} className={`w-5 h-5 ${active ? 'drop-shadow-[0_0_4px_rgba(255,255,255,0.35)]' : 'grayscale'}`} alt=""/>
                : <span className={`text-[10px] ${active ? `${elemColor} font-semibold` : 'text-surface-500'}`}>{i+1}</span>}
            </div>
            {hoverCon === i && tipPos && tipPos.isCon && createPortal(<div style={{position:'fixed',top:tipPos.top,left:tipPos.left,width:tipPos.w,zIndex:9999,pointerEvents:'none'}}>
              <div className="bg-surface-800 border border-surface-600 rounded-lg p-3 shadow-xl" style={{maxHeight:'60vh',overflow:'auto'}}>
                <div className="text-[12px] font-semibold text-surface-200 mb-1.5"
                  dangerouslySetInnerHTML={{__html: formatDesc(con.name)}}/>
                {con.effect && <div className="text-[10px] text-surface-400 leading-relaxed"
                  dangerouslySetInnerHTML={{__html: formatDesc(con.effect)}}/>}
              </div>
            </div>, document.body)}
          </div>
        })}
      </div>}
    </div>

    {/* 面板属性：常驻显示 + 详请按钮 */}
    {props.length>0&&<div className="rounded-lg bg-surface-800/40 border border-surface-700/30 p-2.5">
      <div className="flex items-center justify-between mb-1.5">
        <h4 className="text-[10px] lg:text-[11px] text-surface-500 uppercase">面板属性</h4>
        <button onClick={() => setShowAllProps(!showAllProps)} className="text-[9px] px-2 py-0.5 rounded bg-surface-700/50 text-surface-400 hover:text-surface-200 hover:bg-surface-600/50">
          {showAllProps ? '精简' : '详情'}
        </button>
      </div>
      {/* 精简模式：只显示常驻属性 */}
      {!showAllProps && <div className="grid grid-cols-4 gap-1.5">{alwaysProps.map((p,i)=>{
        const name=PT[p.property_type]||`类型${p.property_type}`;const val=p.final||''
        const isBase = p.property_type===2000||p.property_type===2001||p.property_type===2002
        return <div key={i} className="p-1.5 rounded bg-surface-800/60 text-center relative group">
          <div className="text-[10px] font-medium text-surface-200">{val}</div>
          <div className="text-[8px] text-surface-500">{name}</div>
          {isBase && p.base!=null && p.add!=null &&
          <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-0.5 z-10 hidden group-hover:block pointer-events-none">
            <span className="text-[9px] text-surface-400 bg-surface-800 px-1.5 py-0.5 rounded whitespace-nowrap">={p.base}+{p.add}</span>
          </div>}
        </div>
      })}</div>}
      {/* 详情模式：只显示分类详情（不显示汇总） */}
      {showAllProps && <div className="space-y-2">
        <div><div className="text-[10px] lg:text-[11px] text-surface-500 mb-1">基础属性</div><div className="grid grid-cols-4 gap-1.5 lg:gap-2">{buildDetailRow(ALL_BASE_TYPES).map((p,i) => <PropCell key={i} p={p} isBase={p.property_type===2000||p.property_type===2001||p.property_type===2002} />)}</div></div>
        <div><div className="text-[10px] lg:text-[11px] text-surface-500 mb-1">进阶属性</div><div className="grid grid-cols-4 gap-1.5 lg:gap-2">{buildDetailRow(ALL_ADV_TYPES).map((p,i) => <PropCell key={i} p={p} isBase={false} />)}</div></div>
        <div><div className="text-[10px] lg:text-[11px] text-surface-500 mb-1">元素属性</div><div className="grid grid-cols-4 gap-1.5 lg:gap-2">{buildDetailRow(ALL_ELEM_TYPES).map((p,i) => <PropCell key={i} p={p} isBase={false} />)}</div></div>
      </div>}
    </div>}

    {/* 圣遗物分配建议 */}
    {good?.artifacts?.length > 0 && <div className="rounded-lg bg-surface-800/40 border border-surface-700/30 p-2.5">
      <button onClick={() => setShowArtifactOptimizer(true)}
        className="w-full flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-300 hover:bg-amber-500/20 text-[9px] transition-colors">
        <Gem className="w-3.5 h-3.5" />圣遗物分配建议
        <span className="text-[8px] text-surface-500">从全仓库 {good.artifacts.length} 件中寻找最佳组合</span>
        <ChevronRight className="w-3 h-3 ml-auto" />
      </button>
    </div>}

    {/* 圣遗物：5件并排 */}
    {relics.length>0&&<div className="rounded-lg bg-surface-800/40 border border-surface-700/30 p-2.5">
      <h4 className="text-[10px] lg:text-[11px] text-surface-500 uppercase mb-1.5">圣遗物</h4>
      <div className="flex flex-wrap gap-2">{relics.map((r,i)=>{
        const mainName = r.main_property ? (PT[r.main_property.property_type]||'') : (r.main?.name||'')
        const mainVal = r.main_property ? r.main_property.value : (r.main?.val||'')
        const subs = (r.sub_property_list||r.subs||r.sub||[]).slice(0,5)
        return <div key={i} className="rounded bg-surface-800/60 p-2 cursor-pointer hover:bg-surface-700/60 flex-1" style={{flexBasis:'calc(20% - 6px)',minWidth:'110px'}}
          onClick={() => {}} title="打开圣遗物详情">
          <div className="flex items-center gap-1 mb-1">
            <img src={r.icon} className="w-7 h-7 rounded shrink-0" alt=""/>
            <span className="text-[9px] text-amber-400">{'★'.repeat(r.rarity)}</span>
            <span className="text-[9px] text-surface-500">+{r.level}</span>
          </div>
          <div className="text-[9px] text-surface-400 truncate mb-1">{PN[r.pos]||r.name||''}</div>
          <div className="text-[10px] font-medium text-surface-300 truncate">{mainName} {mainVal}</div>
          {subs.map((s,si) => {
            const sName = PT[s.property_type]||s.name||s.stat_name||''
            const sVal = s.value||s.val||s.stat_value||''
            const times = s.times||0
            const effective = buildConfig?.effectiveSubs?.includes(s.property_type)
            return <div key={si} className={`text-[9px] leading-snug flex items-center gap-1 whitespace-nowrap rounded px-0.5 ${effective ? 'text-green-400 bg-green-500/10 font-medium' : 'text-surface-500'}`}>
              <span>{sName} {sVal}</span>
              {times > 0 && <span className={`inline-flex items-center justify-center w-4 h-4 rounded-full text-[9px] font-medium ${effective ? 'bg-green-500/25 text-green-300' : 'bg-amber-500/20 text-amber-400'}`}>{times}</span>}
            </div>
          })}
        </div>
      })}</div>
    </div>}

    {/* 练度分析栏 */}
    <BuildAnalysis charId={char.id} charName={char.name} relics={relics}
      buildConfig={buildConfig} updateBuildConfig={updateBuildConfig}
      defaultConfig={defaultConfig} restoreDefaultBuild={restoreDefaultBuild}
      ratingStandards={ratingStandards} onOpenBuildSettings={onOpenBuildSettings} />

    {showArtifactOptimizer && (
      <ArtifactOptimizerModal char={char} charDetail={charDetail} charDBMap={charDBMap} good={good} uid={uid}
        buildConfig={buildConfig} initialCombatConfig={initialCombatConfig} initialLoadout={initialLoadout}
        onClose={() => setShowArtifactOptimizer(false)} />
    )}
  </div>
}

// 面板属性单元格（详情模式使用）
function PropCell({ p, isBase }) {
  const name = PT[p.property_type]||''
  const val = p.final||''
  return <div className="p-1.5 rounded bg-surface-800/60 text-center relative group">
    <div className="text-[10px] lg:text-[12px] font-medium text-surface-200">{val}</div>
    <div className="text-[8px] lg:text-[9px] text-surface-500">{name}</div>
    {isBase && p.base!=null&&p.add!=null&&
    <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-0.5 z-10 hidden group-hover:block pointer-events-none">
      <span className="text-[9px] text-surface-400 bg-surface-800 px-1.5 py-0.5 rounded whitespace-nowrap">={p.base}+{p.add}</span>
    </div>}
  </div>
}

// ─── 圣遗物练度分析栏 ───
function BuildAnalysis({ charId, charName, relics, buildConfig, updateBuildConfig, defaultConfig, restoreDefaultBuild, ratingStandards, onOpenBuildSettings }) {
  const { devMode } = useDb()
  const [savedTip, setSavedTip] = useState(null)

  // 未加载完成时展示占位（避免闪烁）
  if (!buildConfig) {
    return <div className="rounded-lg bg-surface-800/40 border border-surface-700/30 p-3">
      <h4 className="text-[10px] lg:text-[11px] text-surface-500 uppercase mb-1">练度分析</h4>
      <p className="text-[9px] text-surface-600">正在加载有效副词条配置...</p>
    </div>
  }

  const effectiveSubs = buildConfig.effectiveSubs || []
  const weights = buildConfig.weights || {}
  const standards = ratingStandards || DEFAULT_RATINGS

  // 遍历全部圣遗物副词条：有效词条合计（按档位微调）与评分（词条数×权重）
  let totalCount = 0
  let score = 0
  let countedSubs = 0
  for (const r of relics) {
    for (const s of (r.sub_property_list || r.subs || r.sub || [])) {
      if (!effectiveSubs.includes(s.property_type)) continue
      const cnt = substatCount(s, r.rarity)
      if (cnt == null) continue
      const w = weights[s.property_type] ?? 1
      totalCount += cnt
      score += cnt * w
      countedSubs++
    }
  }
  score = Math.round(score * 100) / 100

  // 评级：从高到低匹配（SSS/S/A/B/C）
  let rating = null
  for (const key of ['SSS', 'S', 'A', 'B', 'C']) {
    if (standards[key] != null && score >= standards[key]) { rating = key; break }
  }

  const toggleSub = (type) => {
    const next = effectiveSubs.includes(type)
      ? effectiveSubs.filter(t => t !== type)
      : [...effectiveSubs, type]
    updateBuildConfig({ effectiveSubs: next, weights: { ...weights } })
  }

  const setWeight = (type, w) => {
    const next = Math.max(0, Math.min(1, Math.round((Number(w) || 0) * 100) / 100))
    updateBuildConfig({ effectiveSubs, weights: { ...weights, [type]: next } })
  }

  const hasDefault = !!defaultConfig

  // 每种有效副词条类型在所有圣遗物中的总词条数（按档位微调后）
  const typeCounts = {}
  for (const r of relics) {
    for (const s of (r.sub_property_list || r.subs || r.sub || [])) {
      if (!effectiveSubs.includes(s.property_type)) continue
      const cnt = substatCount(s, r.rarity)
      if (cnt == null) continue
      typeCounts[s.property_type] = (typeCounts[s.property_type] || 0) + cnt
    }
  }
  const fmtCnt = (n) => { const r = Math.round(n * 10) / 10; return r % 1 === 0 ? r.toFixed(1) : r }

  return (
    <div className="rounded-lg bg-surface-800/40 border border-surface-700/30 p-2.5">
      {/* 标题行：评分 + 评级 + 恢复默认 */}
      <div className="flex items-center justify-between mb-2">
        <h4 className="text-[10px] lg:text-[11px] text-surface-500 uppercase flex items-center gap-2">
          练度分析
          <span className="text-[10px] text-surface-400 normal-case font-normal">
            有效词条 <span className="text-green-400 font-semibold">{Math.round(totalCount * 10) / 10}</span>
          </span>
          <span className="text-[10px] text-surface-400 normal-case font-normal">
            评分 <span className="text-amber-400 font-semibold">{score}</span>
          </span>
          {rating && <span className={`text-[13px] ${RATING_STYLES[rating]}`}>{rating}</span>}
        </h4>
        <div className="flex items-center gap-1.5">
          {devMode && onOpenBuildSettings && (
            <button onClick={() => onOpenBuildSettings(charId)}
              className="text-[9px] px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-300 hover:bg-purple-500/25 border border-purple-500/30"
              title="打开该角色的练度评析设置">
              <Swords className="w-2.5 h-2.5 inline-block mr-0.5 -mt-0.5" />设置
            </button>
          )}
          <button onClick={() => { restoreDefaultBuild(); setSavedTip({ type: 'ok', text: hasDefault ? '已恢复默认配置' : '已恢复为默认（暴击率+暴击伤害）' }) }}
            className="text-[9px] px-1.5 py-0.5 rounded bg-surface-700/50 text-surface-400 hover:text-surface-200 hover:bg-surface-600/50"
            title={hasDefault ? '恢复为该角色的开发者默认配置' : '恢复为默认配置（暴击率+暴击伤害，评级用全局标准）'}>
            恢复默认
          </button>
        </div>
      </div>

      {/* 有效副词条选择（chips） */}
      <div className="flex flex-wrap gap-1 mb-1.5">
        {Object.entries(SUB_NAMES).map(([type, name]) => {
          const active = effectiveSubs.includes(Number(type))
          return (
            <button key={type} onClick={() => toggleSub(Number(type))}
              className={`px-1.5 py-0.5 rounded text-[9px] transition-colors ${active ? 'bg-green-500/20 text-green-300 border border-green-500/40' : 'bg-surface-800/60 text-surface-500 border border-surface-700/40 hover:text-surface-300'}`}>
              {name}
            </button>
          )
        })}
      </div>

      {/* 权重调整：每个有效副词条一行（默认1，只能下调 0~1 两位小数） */}
      {effectiveSubs.length > 0 && (
        <div className="space-y-1 mb-2">
          {effectiveSubs.map(type => (
            <div key={type} className="flex items-center gap-2">
              <span className="text-[9px] text-green-400 w-14 shrink-0 truncate">{SUB_NAMES[type]}</span>
              <input type="range" min={0} max={1} step={0.05} value={weights[type] ?? 1}
                onChange={e => setWeight(type, e.target.value)}
                className="flex-1 min-w-0 accent-green-500 h-1" />
              <span className="text-[9px] text-surface-400 font-mono w-20 text-right shrink-0">
                {(typeCounts[type] || 0) > 0 ? `${fmtCnt(typeCounts[type])} × ${(weights[type] ?? 1).toFixed(2)}` : '—'}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* 每件圣遗物的有效词条明细 */}
      {relics.length > 0 && (
        <div className="space-y-1">
          {relics.map((r, ri) => {
            const subs = (r.sub_property_list || r.subs || r.sub || []).filter(s => effectiveSubs.includes(s.property_type))
            if (subs.length === 0) return null
            const cnt = subs.reduce((a, s) => {
              const c = substatCount(s, r.rarity)
              return a + (c == null ? 0 : c)
            }, 0)
            const wSum = subs.reduce((a, s) => a + (substatCount(s, r.rarity) == null ? 0 : (substatCount(s, r.rarity) * (weights[s.property_type] ?? 1))), 0)
            if (cnt === 0 && wSum === 0) return null
            return (
              <div key={ri} className="flex items-center gap-2 rounded bg-surface-800/50 px-1.5 py-1">
                <img src={r.icon} className="w-5 h-5 rounded shrink-0" alt="" />
                <span className="text-[9px] text-surface-400 flex-1 truncate">{PN[r.pos]||r.name||''}</span>
                <span className="text-[9px] text-green-400 font-medium">{Math.round(cnt * 10) / 10} 词条</span>
                <span className="text-[9px] text-amber-400 font-mono">{Math.round(wSum * 100) / 100} 分</span>
              </div>
            )
          })}
        </div>
      )}

      {/* 保存提示 */}
      {savedTip && (
        <div className={`mt-2 px-1.5 py-1 rounded text-[9px] ${savedTip.type === 'ok' ? 'text-green-400 bg-green-500/10' : 'text-red-400 bg-red-500/10'}`}>
          {savedTip.text}
        </div>
      )}
    </div>
  )
}
