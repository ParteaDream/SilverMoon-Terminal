import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check, ChevronRight, Crosshair, Download, FilePlus2, Gem, Loader2, Plus, Search, UserRound, X,
} from 'lucide-react'
import { useDb } from '../../context/DbContext'
import { useTerminalOptional } from '../../context/TerminalContext'
import { APPS } from '../appRegistry'
import { buildGoodLookups, mapGoodDocument, normalizeLookupKey, parseGoodDocument } from '../../utils/goodImport.mjs'
import { mergeWorldtreeAccounts } from '../../utils/worldtreeAccounts.mjs'
import {
  buildLabPanel, buildRecommendedLabPanel, characterFromWorldTree, defaultAnalysisConfig, loadoutSummary,
  makeArtifact, makeLoadout, normalizeLabElement, panelFromApiCharacter, weaponFromWorldTree,
} from '../../utils/combatLab.mjs'
import artifactMainStats from '../../data/artifact-main-stats.json'
import CombatAnalysisModal from '../worldtree/CombatAnalysisModal'
import { WorldTreeOverlayProvider } from '../worldtree/WorldTreeOverlayHost'
import BuildEditor from './BuildEditor'
import ArtifactEditorModal from './ArtifactEditorModal'
import AccountImportModal from './AccountImportModal'
import { ElementBadge, EmptyState, LabImage, fmtNumber, fmtPct } from './shared.jsx'

const LAST_CHAR_KEY = 'combatlab:last-char'
const LAST_LOADOUT_KEY = 'combatlab:last-loadout'

function newId(prefix = 'lab') {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function normalizeStoredLoadout(row) {
  const data = row?.data && typeof row.data === 'object' ? row.data : {}
  const character = data.character && typeof data.character === 'object' ? data.character : {}
  const element = normalizeLabElement(character.element)
  return {
    ...data,
    id: row?.id || data.id || newId(),
    name: data.name || row?.name || '未命名配装',
    character: {
      ...character,
      id: character.id ?? (row?.characterId == null ? null : Number(row.characterId)),
      name: character.name || row?.characterName || '自定义角色',
      element,
      level: Number(character.level) || 90,
      baseHp: Number(character.baseHp) || 0,
      baseAtk: Number(character.baseAtk) || 0,
      baseDef: Number(character.baseDef) || 0,
      talentLevels: character.talentLevels || { auto: 10, skill: 10, burst: 10 },
    },
    weapon: data.weapon && typeof data.weapon === 'object' ? data.weapon : null,
    artifacts: Array.isArray(data.artifacts) ? data.artifacts : [],
    panelOverrides: data.panelOverrides && typeof data.panelOverrides === 'object' ? data.panelOverrides : {},
    snapshot: data.snapshot && typeof data.snapshot === 'object' ? data.snapshot : null,
    analysis: data.analysis && typeof data.analysis === 'object' ? data.analysis : defaultAnalysisConfig(element),
  }
}

function loadoutLine(loadout, mainStatTable) {
  const summary = loadoutSummary(loadout, { mainStatTable })
  return summary
}

function compareSignature(value) {
  if (!value) return ''
  try {
    return JSON.stringify({
      uid: value.uid || '',
      charId: value.char?.id || value.character?.id || '',
      current: (value.currentArtifacts || []).length,
      recommended: (value.recommendedArtifacts || []).length,
      currentPanelAtk: value.currentPanel?.atk || 0,
      recommendedPanelAtk: value.recommendedPanel?.atk || 0,
      combatName: value.combatName || '',
      requestedAt: value.requestedAt || '',
    })
  } catch (_) {
    return ''
  }
}

export default function CombatLabApp({ initialData = null }) {
  const { query } = useDb()
  const terminal = useTerminalOptional()

  const [chars, setChars] = useState([])
  const [weapons, setWeapons] = useState([])
  const [artifactSets, setArtifactSets] = useState([])
  const [ready, setReady] = useState(false)
  const [loadouts, setLoadouts] = useState([])
  const loadoutsRef = useRef([])
  loadoutsRef.current = loadouts

  const [selectedCharId, setSelectedCharId] = useState(null)
  const selectedCharIdRef = useRef(null)
  selectedCharIdRef.current = selectedCharId
  const [activeId, setActiveId] = useState(null)
  const activeIdRef = useRef(null)
  activeIdRef.current = activeId
  const [compareIds, setCompareIds] = useState([])
  const [view, setView] = useState('build')
  const [charSearch, setCharSearch] = useState('')
  const [charPickerOpen, setCharPickerOpen] = useState(() => {
    try { return localStorage.getItem('combatlab:char-picker') !== '0' } catch (_) { return true }
  })
  const [onlyWithLoadouts, setOnlyWithLoadouts] = useState(false)
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState(0)
  const [saveError, setSaveError] = useState('')
  const [artifactEditor, setArtifactEditor] = useState(null)
  const [importOpen, setImportOpen] = useState(false)
  const [accountPool, setAccountPool] = useState({})
  const [defaultAccountUid, setDefaultAccountUid] = useState('')
  const [host, setHost] = useState(null)
  const hostRef = useCallback((node) => { if (node) setHost(node) }, [])
  const pendingSaveRef = useRef(null)
  const saveTimerRef = useRef(null)
  const lastPayloadRef = useRef('')
  const poolLoadingRef = useRef(new Set())

  const showNotice = useCallback((message) => {
    setNotice(message)
    window.clearTimeout(showNotice.timer)
    showNotice.timer = window.setTimeout(() => setNotice(''), 5200)
  }, [])

  // ── 本地参考库 ─────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const [charsRes, weaponsRes, setsRes, elementsRes, typesRes] = await Promise.all([
          query('SELECT * FROM characters ORDER BY name_zh'),
          query('SELECT * FROM weapons ORDER BY rarity DESC, name_zh'),
          query('SELECT * FROM artifacts ORDER BY id'),
          query('SELECT * FROM elements'),
          query('SELECT * FROM weapon_types'),
        ])
        if (cancelled) return
        const elementMap = new Map((elementsRes?.data || []).map((row) => [Number(row.id), row]))
        const typeMap = new Map((typesRes?.data || []).map((row) => [Number(row.id), row]))
        setChars((charsRes?.data || []).map((row) => {
          const element = elementMap.get(Number(row.element_id))
          const type = typeMap.get(Number(row.weapon_type_id))
          return {
            ...row,
            element_name: element?.name_en || '',
            element_name_zh: element?.name_zh || '',
            weapon_type_name: type?.name_zh || '',
          }
        }))
        setWeapons(weaponsRes?.data || [])
        setArtifactSets(setsRes?.data || [])
      } catch (e) {
        if (!cancelled) setNotice(`读取本地数据库失败：${e.message || e}`)
      }
    })()
    return () => { cancelled = true }
  }, [query])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const res = await window.electronAPI?.combatLabLoadoutsList?.()
        const list = (res?.loadouts || []).map(normalizeStoredLoadout)
        if (cancelled) return
        setLoadouts(list)
        loadoutsRef.current = list
      } catch (e) {
        if (!cancelled) setNotice(`读取配装存档失败：${e.message || e}`)
      } finally {
        if (!cancelled) setReady(true)
      }
    })()
    return () => { cancelled = true }
  }, [])

  const setLookup = useMemo(() => {
    const map = new Map()
    for (const row of artifactSets || []) {
      for (const value of [row.name_zh, row.name_en, String(row.id)]) {
        const key = normalizeLookupKey(value)
        if (key && !map.has(key)) map.set(key, row)
      }
    }
    return map
  }, [artifactSets])

  const goodLookups = useMemo(() => buildGoodLookups({
    characters: chars,
    weapons,
    artifacts: artifactSets,
  }), [chars, weapons, artifactSets])

  const findDbWeapon = useCallback((weapon) => {
    if (!weapon) return null
    if (weapon.id != null) {
      const byId = weapons.find((row) => Number(row.id) === Number(weapon.id))
      if (byId) return byId
    }
    const keys = [weapon.name, weapon.name_zh, weapon.key, weapon.nameEn].filter(Boolean).map(normalizeLookupKey)
    return weapons.find((row) => keys.includes(normalizeLookupKey(row.name_zh)) || keys.includes(normalizeLookupKey(row.name_en))) || null
  }, [weapons])

  const findDbCharacter = useCallback((char) => {
    if (!char) return null
    if (char.id != null) {
      const byId = chars.find((row) => Number(row.id) === Number(char.id))
      if (byId) return byId
    }
    const key = normalizeLookupKey(char.name || char.name_zh)
    return chars.find((row) => normalizeLookupKey(row.name_zh) === key || normalizeLookupKey(row.name_en) === key) || null
  }, [chars])

  // ── 保存 ───────────────────────────────────────────────────
  const persistLoadout = useCallback(async (loadout) => {
    if (!loadout) return
    setSaving(true)
    try {
      const res = await window.electronAPI?.combatLabLoadoutsSave?.({
        id: loadout.id,
        characterId: loadout.character?.id ?? null,
        characterName: loadout.character?.name || '',
        name: loadout.name || '未命名配装',
        data: loadout,
      })
      if (res?.success) {
        setSavedAt(Date.now())
        setSaveError('')
      } else {
        setSaveError(res?.error || '保存失败（缺少主进程接口）')
      }
    } catch (e) {
      setSaveError(e.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }, [])

  const flushSave = useCallback(() => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    const pending = pendingSaveRef.current
    pendingSaveRef.current = null
    if (pending) persistLoadout(pending)
  }, [persistLoadout])

  const scheduleSave = useCallback((loadout, immediate = false) => {
    pendingSaveRef.current = loadout
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
    if (immediate) flushSave()
    else saveTimerRef.current = window.setTimeout(flushSave, 650)
  }, [flushSave])

  useEffect(() => () => flushSave(), [flushSave])

  const commitLoadout = useCallback((loadout, { immediate = false } = {}) => {
    const list = loadoutsRef.current.some((item) => item.id === loadout.id)
      ? loadoutsRef.current.map((item) => (item.id === loadout.id ? loadout : item))
      : [loadout, ...loadoutsRef.current]
    loadoutsRef.current = list
    setLoadouts(list)
    scheduleSave(loadout, immediate)
  }, [scheduleSave])

  const updateActive = useCallback((updater, { immediate = false } = {}) => {
    const current = loadoutsRef.current.find((item) => item.id === activeIdRef.current)
    if (!current) return
    const next = typeof updater === 'function' ? updater(current) : updater
    if (!next) return
    commitLoadout(next, { immediate })
  }, [commitLoadout])

  const selectCharacter = useCallback((id) => {
    setSelectedCharId(id)
    selectedCharIdRef.current = id
    setView('build')
    const list = loadoutsRef.current.filter((item) => Number(item.character?.id) === Number(id))
    const nextId = list[0]?.id || null
    setActiveId(nextId)
    activeIdRef.current = nextId
    setCompareIds(nextId ? [nextId] : [])
  }, [])

  // ── 初始化选择 ─────────────────────────────────────────────
  useEffect(() => {
    if (!ready || chars.length === 0) return
    if (selectedCharIdRef.current != null) return
    let charId = Number(localStorage.getItem(LAST_CHAR_KEY))
    if (!Number.isFinite(charId) || !chars.some((row) => Number(row.id) === charId)) {
      const latest = loadoutsRef.current[0]
      charId = Number(latest?.character?.id) || Number(chars[0]?.id)
    }
    const lastLoadout = localStorage.getItem(LAST_LOADOUT_KEY)
    const list = loadoutsRef.current.filter((item) => Number(item.character?.id) === Number(charId))
    const nextId = list.find((item) => item.id === lastLoadout)?.id || list[0]?.id || null
    setSelectedCharId(charId)
    selectedCharIdRef.current = charId
    setActiveId(nextId)
    activeIdRef.current = nextId
    setCompareIds(nextId ? [nextId] : [])
    const storedView = localStorage.getItem('combatlab:view')
    if (storedView === 'analysis' && nextId) setView('analysis')
  }, [ready, chars])

  useEffect(() => {
    if (selectedCharId != null) localStorage.setItem(LAST_CHAR_KEY, String(selectedCharId))
  }, [selectedCharId])

  useEffect(() => {
    if (activeId) localStorage.setItem(LAST_LOADOUT_KEY, activeId)
  }, [activeId])

  useEffect(() => {
    localStorage.setItem('combatlab:view', view)
  }, [view])

  useEffect(() => {
    try { localStorage.setItem('combatlab:char-picker', charPickerOpen ? '1' : '0') } catch (_) {}
  }, [charPickerOpen])

  // 配置页变化时只切回配置页，不自动改 active
  useEffect(() => {
    if (selectedCharId == null) return
    const list = loadoutsRef.current.filter((item) => Number(item.character?.id) === Number(selectedCharId))
    if (list.length === 0) {
      if (activeIdRef.current != null) {
        setActiveId(null)
        activeIdRef.current = null
        setCompareIds([])
      }
      return
    }
    if (!list.some((item) => item.id === activeIdRef.current)) {
      const nextId = list[0].id
      setActiveId(nextId)
      activeIdRef.current = nextId
      setCompareIds([nextId])
    }
  }, [selectedCharId, loadouts.length])

  // ── 账号圣遗物池（供换装时从账号导入）─────────────────────
  const loadAccountPool = useCallback(async (uid) => {
    if (!uid || poolLoadingRef.current.has(uid)) return
    poolLoadingRef.current.add(uid)
    try {
      const [goodRes, apiRes] = await Promise.all([
        window.electronAPI?.goodImportLatest?.(uid) || Promise.resolve(null),
        window.electronAPI?.genshinGetAccount?.(uid) || Promise.resolve(null),
      ])
      const goodSnapshot = goodRes?.success ? goodRes.snapshot : null
      const apiAccount = apiRes?.success ? apiRes.account : null
      let good = null
      if (goodSnapshot?.text) {
        const parsed = parseGoodDocument(goodSnapshot.text)
        if (parsed.ok) good = mapGoodDocument(parsed.data, goodLookups)
      }
      const artifacts = []
      for (const item of good?.artifacts || []) {
        artifacts.push({ ...item, source: 'good' })
      }
      for (const detail of apiAccount?.data?.characterDetail?.data?.list || []) {
        const ownerName = detail?.base?.name || ''
        for (const relic of detail?.relics || []) {
          artifacts.push({ ...relic, source: 'api', ownerName })
        }
      }
      setAccountPool((current) => ({
        ...current,
        [uid]: {
          artifacts,
          characters: good?.characters || [],
          weapons: good?.weapons || [],
          accountName: apiAccount?.nickname || apiAccount?.uid || uid,
        },
      }))
    } catch (e) {
      showNotice(`读取账号圣遗物失败：${e.message || e}`)
    } finally {
      poolLoadingRef.current.delete(uid)
    }
  }, [goodLookups, showNotice])

  // 资源库里的「从账号导入」需要一份账号圣遗物池；DB 新建配装没有 accountUid，
  // 默认用最近一次账号，打开圣遗物编辑器时再按需读取，避免启动就解析 2MB GOOD。
  useEffect(() => {
    if (!ready) return undefined
    let cancelled = false
    ;(async () => {
      try {
        const [apiRes, goodRes] = await Promise.all([
          window.electronAPI?.genshinListAccounts?.() || Promise.resolve(null),
          window.electronAPI?.goodImportList?.() || Promise.resolve(null),
        ])
        const accounts = mergeWorldtreeAccounts(
          apiRes?.success ? (apiRes.accounts || []) : [],
          goodRes?.success ? (goodRes.snapshots || []) : [],
        ).accounts
        if (!cancelled && accounts[0]) setDefaultAccountUid(String(accounts[0].uid))
      } catch (_) {}
    })()
    return () => { cancelled = true }
  }, [ready])

  const poolUid = useMemo(
    () => loadouts.find((item) => item.id === activeId)?.accountUid || defaultAccountUid || '',
    [loadouts, activeId, defaultAccountUid],
  )
  const accountArtifacts = useMemo(() => (poolUid ? (accountPool[poolUid]?.artifacts || []) : []), [accountPool, poolUid])

  const activeLoadout = useMemo(
    () => loadouts.find((item) => item.id === activeId) || null,
    [loadouts, activeId],
  )

  // ── 创建 / 导入 / 复制 / 删除 ──────────────────────────────
  const createLoadout = useCallback(async () => {
    const char = chars.find((row) => Number(row.id) === Number(selectedCharId))
    if (!char) return null
    const count = loadoutsRef.current.filter((item) => Number(item.character?.id) === Number(char.id)).length
    const loadout = makeLoadout({
      dbCharacter: char,
      element: char.element_name,
      name: `${char.name_zh || char.name} 配装 ${count + 1}`,
    })
    commitLoadout(loadout, { immediate: true })
    setActiveId(loadout.id)
    activeIdRef.current = loadout.id
    setCompareIds([loadout.id])
    setView('build')
    return loadout
  }, [chars, selectedCharId, commitLoadout])

  const importLoadout = useCallback(async (loadout) => {
    if (!loadout) return
    const next = {
      ...loadout,
      id: loadout.id || newId(),
      sourceKey: loadout.sourceKey || `manual:${Date.now()}`,
    }
    commitLoadout(next, { immediate: true })
    setSelectedCharId(next.character?.id ?? selectedCharId)
    selectedCharIdRef.current = next.character?.id ?? selectedCharId
    setActiveId(next.id)
    activeIdRef.current = next.id
    setCompareIds([next.id])
    setView('build')
    showNotice(`已导入「${next.character?.name || '角色'}」；可以继续改基础值、武器和圣遗物。`)
  }, [commitLoadout, selectedCharId, showNotice])

  const duplicateActive = useCallback(() => {
    if (!activeLoadout) return
    const copy = {
      ...activeLoadout,
      id: newId(),
      name: `${activeLoadout.name} 副本`,
      sourceKey: '',
      auto: false,
      artifacts: (activeLoadout.artifacts || []).map((item) => ({ ...item, id: newId('art') })),
      snapshot: activeLoadout.snapshot ? { ...activeLoadout.snapshot } : null,
    }
    commitLoadout(copy, { immediate: true })
    setActiveId(copy.id)
    activeIdRef.current = copy.id
    setCompareIds((current) => [...new Set([...current, copy.id])].slice(0, 4))
    showNotice('已复制当前配装。')
  }, [activeLoadout, commitLoadout, showNotice])

  const deleteActive = useCallback(async () => {
    if (!activeLoadout) return
    if (!window.confirm(`删除配装「${activeLoadout.name}」？`)) return
    const list = loadoutsRef.current.filter((item) => item.id !== activeLoadout.id)
    loadoutsRef.current = list
    setLoadouts(list)
    setCompareIds((current) => current.filter((id) => id !== activeLoadout.id))
    setActiveId(list.find((item) => Number(item.character?.id) === Number(selectedCharId))?.id || null)
    activeIdRef.current = list.find((item) => Number(item.character?.id) === Number(selectedCharId))?.id || null
    try { await window.electronAPI?.combatLabLoadoutsDelete?.(activeLoadout.id) } catch (_) {}
    showNotice('已删除配装。')
  }, [activeLoadout, selectedCharId, showNotice])

  const saveNow = useCallback(() => {
    if (!activeLoadout) return
    flushSave()
    persistLoadout(activeLoadout)
    showNotice('配装已保存到用户数据库。')
  }, [activeLoadout, flushSave, persistLoadout, showNotice])

  // ── 圣遗物编辑 ─────────────────────────────────────────────
  const openArtifact = useCallback((slot, artifact) => {
    if (poolUid && !accountPool[poolUid]) loadAccountPool(poolUid)
    setArtifactEditor({ slot, artifact })
  }, [poolUid, accountPool, loadAccountPool])

  const saveArtifact = useCallback((artifact) => {
    if (!activeLoadout || !artifact) return
    const artifacts = [
      ...(activeLoadout.artifacts || []).filter((item) => item.slotKey !== artifact.slotKey),
      artifact,
    ].sort((a, b) => ['flower', 'plume', 'sands', 'goblet', 'circlet'].indexOf(a.slotKey) - ['flower', 'plume', 'sands', 'goblet', 'circlet'].indexOf(b.slotKey))
    updateActive({
      ...activeLoadout,
      artifacts,
      snapshot: activeLoadout.snapshot ? { ...activeLoadout.snapshot, active: false } : null,
    })
  }, [activeLoadout, updateActive])

  const clearArtifact = useCallback((slot) => {
    if (!activeLoadout) return
    updateActive({
      ...activeLoadout,
      artifacts: (activeLoadout.artifacts || []).filter((item) => item.slotKey !== slot),
      snapshot: activeLoadout.snapshot ? { ...activeLoadout.snapshot, active: false } : null,
    })
  }, [activeLoadout, updateActive])

  // ── 多配装比较 ─────────────────────────────────────────────
  const toggleCompare = useCallback((id) => {
    setCompareIds((current) => {
      if (current.includes(id)) {
        if (current.length <= 1) return current
        return current.filter((item) => item !== id)
      }
      if (current.length >= 4) {
        showNotice('最多同时比较 4 套配装。')
        return current
      }
      return [...current, id]
    })
  }, [showNotice])

  const startAnalysis = useCallback(() => {
    if (!activeLoadout) return
    setCompareIds((current) => (current.includes(activeLoadout.id) ? current : [activeLoadout.id, ...current].slice(0, 4)))
    setView('analysis')
  }, [activeLoadout])

  const selectedBuilds = useMemo(() => {
    const list = compareIds
      .map((id) => loadouts.find((item) => item.id === id))
      .filter(Boolean)
      .slice(0, 4)
    if (!list.length && activeLoadout) return [activeLoadout]
    return list
  }, [compareIds, loadouts, activeLoadout])

  const labBuilds = useMemo(() => selectedBuilds.map((loadout) => ({
    id: loadout.id,
    name: loadout.name,
    loadout,
    panel: buildLabPanel(loadout, { mainStatTable: artifactMainStats }),
    artifacts: loadout.artifacts || [],
    weapon: loadout.weapon,
    summary: loadoutSummary(loadout, { mainStatTable: artifactMainStats }),
  })), [selectedBuilds])

  // ── 从世界树带入 ───────────────────────────────────────────
  const applyWorldTreePayload = useCallback((payload) => {
    if (!payload) return
    const char = payload.char || {}
    const dbCharacter = findDbCharacter(char)
    const element = normalizeLabElement(char.element || dbCharacter?.element_name)
    const character = payload.character || characterFromWorldTree(char, dbCharacter, payload.charDetail || null, payload.goodCharacter || null)
    const rawWeapon = payload.weapon || null
    const weapon = rawWeapon ? weaponFromWorldTree(rawWeapon, findDbWeapon(rawWeapon)) : null
    const analysisConfig = payload.combatConfig && typeof payload.combatConfig === 'object'
      ? payload.combatConfig
      : defaultAnalysisConfig(element)
    const uid = String(payload.uid || '')
    const accountName = payload.accountName || payload.accountLabel || ''

    const makeBuild = (mode) => {
      const sourceKey = `worldtree:${uid}:${char.id ?? character.id}:${mode}`
      const existing = loadoutsRef.current.find((item) => item.sourceKey === sourceKey)
      const rawArtifacts = mode === 'current' ? (payload.currentArtifacts || []) : (payload.recommendedArtifacts || [])
      const artifacts = rawArtifacts.map((item) => makeArtifact(item, { mainStatTable: artifactMainStats, setLookup })).filter(Boolean)
      const panel = mode === 'current' ? payload.currentPanel : payload.recommendedPanel
      const apiPanel = mode === 'current' && !panel && payload.charDetail
        ? panelFromApiCharacter(payload.charDetail, element)
        : null
      const snapshotPanel = panel || apiPanel
      const preferredName = `${character.name} · ${mode === 'current' ? '当前面板' : '推荐配装'}`
      const next = {
        ...(existing || makeLoadout({
          dbCharacter,
          element,
          level: character.level,
          name: preferredName,
        })),
        character,
        weapon: weapon || existing?.weapon || null,
        artifacts,
        snapshot: snapshotPanel
          ? {
              active: true,
              source: 'worldtree',
              panel: snapshotPanel,
              note: mode === 'current'
                ? '世界树当前面板（含武器白值 / 副属性与圣遗物）'
                : '世界树推荐配装（换装估算）',
              capturedAt: new Date().toISOString(),
            }
          : (existing?.snapshot || null),
        analysis: existing?.analysis?.version === 2 ? existing.analysis : analysisConfig,
        accountUid: uid || existing?.accountUid || '',
        accountName: accountName || existing?.accountName || '',
        sourceKey,
        sourceLabel: `世界树${accountName ? ` · ${accountName}` : ''}`,
        auto: true,
        name: existing?.name || preferredName,
      }
      return next
    }

    const currentBuild = makeBuild('current')
    const recommendedBuild = payload.recommendedArtifacts?.length || payload.recommendedPanel
      ? makeBuild('recommended')
      : null
    // 推荐配装不能简单按「基础值 + 武器 + 圣遗物」重算：世界树结果页的
    // 「换装后面板估算」是「当前面板 + 圣遗物主副词条差值」，并明确未计套装效果。
    // 这里复用同口径，保证带入分析局后的推荐面板与结果页一致；
    // 新套装 2/4 件、武器被动等条件效果仍由增减益包补。
    if (recommendedBuild?.artifacts?.length) {
      const currentPanelForRec = currentBuild.snapshot?.active
        ? currentBuild.snapshot.panel
        : buildLabPanel(currentBuild, { mainStatTable: artifactMainStats })
      const recommendedPanel = buildRecommendedLabPanel({
        charDetail: payload.charDetail || null,
        currentArtifacts: currentBuild.artifacts,
        nextArtifacts: recommendedBuild.artifacts,
        currentPanel: currentPanelForRec,
        currentFromApi: Boolean(currentBuild.snapshot?.active),
        element,
        mainStatTable: artifactMainStats,
      })
      if (recommendedPanel) {
        recommendedBuild.snapshot = {
          active: true,
          source: 'worldtree',
          panel: recommendedPanel,
          note: '世界树换装估算：当前面板 + 圣遗物主副词条差值，未计新套装效果',
          capturedAt: new Date().toISOString(),
        }
      }
    }
    const nextLoadouts = [...loadoutsRef.current]
    for (const build of [currentBuild, recommendedBuild].filter(Boolean)) {
      const index = nextLoadouts.findIndex((item) => item.id === build.id)
      if (index >= 0) nextLoadouts[index] = build
      else nextLoadouts.unshift(build)
      persistLoadout(build)
    }
    loadoutsRef.current = nextLoadouts
    setLoadouts(nextLoadouts)
    setSelectedCharId(character.id ?? null)
    selectedCharIdRef.current = character.id ?? null
    setActiveId(currentBuild.id)
    activeIdRef.current = currentBuild.id
    setCompareIds([currentBuild.id, ...(recommendedBuild ? [recommendedBuild.id] : [])])
    setView('analysis')
    showNotice(`已从世界树带入「${character.name}」的当前面板${recommendedBuild ? '与推荐配装' : ''}。`)
  }, [findDbCharacter, findDbWeapon, persistLoadout, setLookup, showNotice])

  useEffect(() => {
    // 必须等武器库也加载完：世界树 API 武器只有 id / 等级，
    // 白值与副属性要从本地 weapons 表补；否则会 mapping 成 0 副属性。
    if (!initialData || !ready || chars.length === 0 || artifactSets.length === 0 || weapons.length === 0) return
    const signature = compareSignature(initialData)
    if (!signature || signature === lastPayloadRef.current) return
    lastPayloadRef.current = signature
    applyWorldTreePayload(initialData)
  }, [initialData, ready, chars, artifactSets, weapons, applyWorldTreePayload])

  // ── 世界树跳转 ─────────────────────────────────────────────
  const openWorldTree = useCallback(() => {
    if (!activeLoadout) return
    const app = APPS.find((item) => item.id === 'worldtree')
    if (!app || !terminal?.launchApp) {
      showNotice('当前环境无法打开世界树。请到终端 → 世界树 → 角色 → 圣遗物分配建议。')
      return
    }
    const panel = buildLabPanel(activeLoadout, { mainStatTable: artifactMainStats })
    terminal.launchApp(app, {
      action: 'combatlab-artifact-analysis',
      characterId: activeLoadout.character?.id ?? null,
      characterName: activeLoadout.character?.name || '',
      uid: activeLoadout.accountUid || '',
      combatConfig: activeLoadout.analysis,
      optimizerWeights: activeLoadout.analysis?.weights || null,
      loadout: {
        id: activeLoadout.id,
        name: activeLoadout.name,
        character: activeLoadout.character,
        weapon: activeLoadout.weapon,
        artifacts: activeLoadout.artifacts,
        analysis: activeLoadout.analysis,
        panel,
      },
      source: 'combatlab',
      requestedAt: Date.now(),
    })
    showNotice('已把当前角色与实战配置带到世界树；在角色详情里打开圣遗物分配建议即可搜索实战最佳搭配。')
  }, [activeLoadout, terminal, showNotice])

  const updateAnalysisConfig = useCallback((config) => {
    updateActive((current) => ({ ...current, analysis: config }))
  }, [updateActive])

  // 成长收益 → 配装权重：独立分析局里没有圣遗物分配器的 weights 状态，
  // 改为写进当前配装的 analysis.weights，跳回世界树搜索时继续使用。
  const applyCombatWeights = useCallback((weights) => {
    const clean = {}
    for (const [key, value] of Object.entries(weights || {})) {
      const n = Number(value)
      if (Number.isFinite(n) && n > 0) clean[key] = n
    }
    if (!Object.keys(clean).length) {
      showNotice('这组成长权重为空，未写入。')
      return
    }
    updateActive((current) => ({
      ...current,
      analysis: {
        ...(current.analysis || {}),
        weights: clean,
        updatedAt: new Date().toISOString(),
      },
    }), { immediate: true })
    showNotice('已把整体成长性权重写入当前配装；跳转世界树搜索时会使用这组权重。')
  }, [showNotice, updateActive])

  const selectedChar = useMemo(
    () => chars.find((row) => Number(row.id) === Number(selectedCharId)) || null,
    [chars, selectedCharId],
  )
  const characterLoadouts = useMemo(
    () => loadouts.filter((item) => Number(item.character?.id) === Number(selectedCharId)),
    [loadouts, selectedCharId],
  )
  const loadoutCountByChar = useMemo(() => {
    const map = new Map()
    for (const item of loadouts) {
      const id = Number(item.character?.id)
      if (Number.isFinite(id)) map.set(id, (map.get(id) || 0) + 1)
    }
    return map
  }, [loadouts])
  const filteredChars = useMemo(() => {
    const keyword = charSearch.trim().toLowerCase()
    const elementOrder = { pyro: 0, hydro: 1, cryo: 2, electro: 3, anemo: 4, geo: 5, dendro: 6, physical: 7 }
    let list = chars
    if (onlyWithLoadouts) {
      list = list.filter((row) => (loadoutCountByChar.get(Number(row.id)) || 0) > 0)
    }
    if (keyword) {
      list = list.filter((row) => [
        row.name_zh, row.name_en, row.element_name_zh, row.element_name, row.weapon_type_name,
      ].some((value) => String(value || '').toLowerCase().includes(keyword)))
    }
    // 固定排序：稀有度 → 元素 → 名称。选中角色不再被顶到最前，避免点一下就换位置
    return list.slice().sort((a, b) => (
      (Number(b.rarity) || 0) - (Number(a.rarity) || 0)
      || (elementOrder[normalizeLabElement(a.element_name)] ?? 99) - (elementOrder[normalizeLabElement(b.element_name)] ?? 99)
      || String(a.name_zh).localeCompare(String(b.name_zh), 'zh')
    ))
  }, [chars, charSearch, onlyWithLoadouts, loadoutCountByChar])

  // 身份要稳定：这份对象会作为 char 传给增益编辑器等子组件，每次渲染新建
  // 对象会让依赖 char 的组件误判成「换了角色」而重置草稿。
  const syntheticChar = useMemo(() => (activeLoadout ? {
    id: activeLoadout.character?.id ?? null,
    name: activeLoadout.character?.name || '自定义角色',
    name_zh: activeLoadout.character?.name || '自定义角色',
    element: activeLoadout.character?.element || 'pyro',
    rarity: activeLoadout.character?.rarity || 5,
    card_art: activeLoadout.character?.cardArt || '',
    actived_constellation_num: activeLoadout.character?.constellation || 0,
  } : null), [activeLoadout])
  const syntheticGood = useMemo(() => {
    if (!activeLoadout) return { characters: [], weapons: [], artifacts: [] }
    const character = activeLoadout.character || {}
    const weapon = activeLoadout.weapon
    return {
      characters: [{
        id: character.id,
        key: '',
        name: character.name,
        nameZh: character.name,
        constellation: character.constellation || 0,
        talent: character.talentLevels || { auto: 10, skill: 10, burst: 10 },
        cardArt: character.cardArt || '',
        element: character.element,
      }],
      weapons: weapon ? [{
        id: weapon.id,
        key: '',
        name: weapon.name,
        locationId: character.id,
        location: '',
        level: weapon.level,
        refinement: weapon.refinement,
      }] : [],
      artifacts: accountArtifacts,
      counts: {
        characters: 1,
        weapons: weapon ? 1 : 0,
        artifacts: accountArtifacts.length,
      },
    }
  }, [activeLoadout, accountArtifacts])
  const syntheticGoodMeta = useMemo(() => ({ created_at: '' }), [])
  const charDBMap = useMemo(() => {
    const map = {}
    for (const row of chars) map[row.id] = row
    return map
  }, [chars])

  const savedLabel = saveError
    ? saveError
    : saving
      ? '保存中…'
      : savedAt
        ? `已保存 ${new Date(savedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
        : ''

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-surface-950/40 text-surface-200" data-combatlab-root="">
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-surface-700/40 px-3 py-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Crosshair className="h-4 w-4 text-amber-300" />
            <h1 className="text-[13px] font-semibold text-surface-100">提瓦特实战分析局</h1>
            <span className="rounded border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 text-[8px] text-amber-200">独立实战体系</span>
          </div>
          <p className="mt-0.5 text-[9px] text-surface-500">自定义角色面板 / 自由装配圣遗物 / 同角色 2–4 套配装并排分析；数据存用户数据库。</p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {savedLabel && (
            <span className={`text-[9px] ${saveError ? 'text-rose-300' : 'text-surface-500'}`}>{savedLabel}</span>
          )}
          <button type="button" onClick={() => setImportOpen(true)} className="inline-flex items-center gap-1 rounded-md border border-sky-500/35 bg-sky-500/10 px-2 py-1 text-[10px] text-sky-200 hover:bg-sky-500/20">
            <Download className="h-3 w-3" />从世界树账号导入
          </button>
          <button type="button" onClick={createLoadout} disabled={!selectedChar} className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-1 text-[10px] text-amber-200 hover:bg-amber-500/25 disabled:opacity-40">
            <Plus className="h-3 w-3" />新建配装
          </button>
        </div>
      </header>

      {notice && (
        <div className="mx-3 mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[9px] leading-relaxed text-amber-100">
          {notice}
        </div>
      )}
      {saveError && (
        <div className="mx-3 mt-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[9px] text-rose-200">{saveError}</div>
      )}

      {!ready ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-[11px] text-surface-400">
          <Loader2 className="h-4 w-4 animate-spin" />正在读取角色与配装存档…
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <aside className="flex w-[252px] shrink-0 flex-col border-r border-surface-700/40">
            <div className="border-b border-surface-800/60">
              <div className="flex items-center gap-1 px-2 py-1.5">
                <button
                  type="button"
                  data-char-picker-toggle=""
                  onClick={() => setCharPickerOpen((value) => !value)}
                  aria-expanded={charPickerOpen}
                  className="flex min-w-0 flex-1 items-center gap-1 text-left"
                >
                  <ChevronRight className={`h-3 w-3 shrink-0 text-surface-500 transition-transform ${charPickerOpen ? 'rotate-90' : ''}`} />
                  <span className="text-[10px] font-medium text-surface-200">角色</span>
                  <span className="min-w-0 truncate text-[9px] text-surface-500">{selectedChar?.name_zh || '未选择'}</span>
                  {selectedChar && <ElementBadge element={normalizeLabElement(selectedChar.element_name)} className="shrink-0 scale-90" />}
                  <span className="ml-auto shrink-0 text-[8px] text-surface-500">{filteredChars.length}/{chars.length}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setOnlyWithLoadouts((value) => !value)}
                  aria-pressed={onlyWithLoadouts}
                  title="只看已经有配装的角色"
                  className={`shrink-0 rounded border px-1.5 py-0.5 text-[8px] transition-colors ${onlyWithLoadouts ? 'border-amber-400/40 bg-amber-500/10 text-amber-200' : 'border-surface-700/60 text-surface-400 hover:text-surface-200'}`}
                >
                  有配装
                </button>
              </div>

              {charPickerOpen && (
                <div className="px-1.5 pb-1.5">
                  <label className="flex h-7 items-center gap-1.5 rounded-md border border-surface-700/60 bg-surface-800/60 px-2">
                    <Search className="h-3 w-3 shrink-0 text-surface-500" />
                    <input
                      value={charSearch}
                      onChange={(event) => setCharSearch(event.target.value)}
                      placeholder="搜索角色 / 元素 / 武器"
                      className="min-w-0 flex-1 bg-transparent text-[10px] text-surface-100 placeholder:text-surface-600 focus:outline-none"
                    />
                    {charSearch && (
                      <button type="button" onClick={() => setCharSearch('')} aria-label="清除角色搜索" className="shrink-0 rounded p-0.5 text-surface-500 hover:text-surface-200">
                        <X className="h-2.5 w-2.5" />
                      </button>
                    )}
                  </label>
                  <div className="mt-1 max-h-[min(300px,34vh)] overflow-y-auto pr-0.5" data-combatlab-char-grid="">
                    <div className="grid grid-cols-3 gap-1">
                      {filteredChars.map((row) => {
                        const active = Number(row.id) === Number(selectedCharId)
                        const count = loadoutCountByChar.get(Number(row.id)) || 0
                        return (
                          <button
                            key={row.id}
                            type="button"
                            data-char-id={row.id}
                            data-active={active ? '1' : undefined}
                            title={`${row.name_zh} · ${row.element_name_zh || ''} · ${row.weapon_type_name || ''}${count ? ` · ${count} 套配装` : ''}`}
                            onClick={() => selectCharacter(Number(row.id))}
                            className={`flex min-w-0 flex-col items-center gap-0.5 rounded-lg border p-1 transition-colors ${
                              active
                                ? 'border-amber-400/60 bg-amber-500/10'
                                : 'border-surface-800/60 bg-surface-900/30 hover:border-surface-600 hover:bg-surface-800/50'
                            }`}
                          >
                            <span className="relative">
                              <LabImage
                                file={row.card_art}
                                alt={row.name_zh}
                                className="h-9 w-9 rounded-md"
                                fallback={<span className="flex h-9 w-9 items-center justify-center rounded-md bg-surface-800 text-[10px] font-semibold text-surface-400">{(row.name_zh || '?').slice(0, 1)}</span>}
                              />
                              {count > 0 && (
                                <span className="absolute -right-1 -top-1 flex h-3.5 min-w-[0.875rem] items-center justify-center rounded-full bg-amber-500 px-0.5 text-[7px] font-bold leading-none text-surface-950">
                                  {count}
                                </span>
                              )}
                            </span>
                            <span className={`w-full truncate text-center text-[8px] ${active ? 'font-semibold text-amber-100' : 'text-surface-300'}`}>{row.name_zh}</span>
                            <ElementBadge element={normalizeLabElement(row.element_name)} className="scale-90" />
                          </button>
                        )
                      })}
                    </div>
                    {filteredChars.length === 0 && <div className="px-2 py-6 text-center text-[9px] text-surface-500">没有匹配角色</div>}
                  </div>
                </div>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1 border-t border-b border-surface-800/60 px-2 py-1.5">
              <span className="min-w-0 flex-1 truncate text-[10px] font-medium text-surface-200">{selectedChar?.name_zh || '未选择角色'}</span>
              <span className="text-[8px] text-surface-500">{characterLoadouts.length} 套</span>
              <button type="button" onClick={createLoadout} disabled={!selectedChar} aria-label="新建配装" className="rounded p-1 text-amber-300/80 hover:bg-amber-500/10 disabled:opacity-40" title="新建配装">
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
              {characterLoadouts.length === 0 ? (
                <div className="px-2 py-6 text-center text-[9px] leading-relaxed text-surface-500">
                  这个角色还没有配装。点右上「新建配装」，或从世界树账号导入。
                </div>
              ) : characterLoadouts.map((item) => {
                const active = item.id === activeId
                const compared = compareIds.includes(item.id)
                const summary = loadoutLine(item, artifactMainStats)
                return (
                  <div
                    key={item.id}
                    className={`mb-1 rounded-lg border transition-colors ${active ? 'border-amber-400/45 bg-amber-500/5' : 'border-surface-700/40 bg-surface-900/30 hover:border-surface-600'}`}
                  >
                    <div className="flex items-start gap-1.5 p-1.5">
                      <button
                        type="button"
                        onClick={() => toggleCompare(item.id)}
                        aria-label={compared ? '取消比较' : '加入比较'}
                        className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${compared ? 'border-amber-400 bg-amber-500/25 text-amber-100' : 'border-surface-600 text-transparent hover:border-amber-400/60'}`}
                      >
                        <Check className="h-2.5 w-2.5" />
                      </button>
                      <button type="button" onClick={() => { setActiveId(item.id); activeIdRef.current = item.id; setView('build') }} className="min-w-0 flex-1 text-left">
                        <div className="flex items-center gap-1">
                          <span className="truncate text-[10px] font-medium text-surface-100">{item.name}</span>
                          {item.auto && <span className="shrink-0 rounded bg-amber-500/15 px-1 text-[7px] text-amber-300">自动</span>}
                        </div>
                        <div className="mt-0.5 truncate text-[8px] text-surface-500">{summary.weaponName} · {summary.sets.map((set) => `${set.setName}${set.count}`).join(' / ') || '散件'}</div>
                        <div className="mt-0.5 flex flex-wrap gap-x-2 text-[8px] text-surface-400">
                          <span>攻 {fmtNumber(summary.panel.atk)}</span>
                          <span>暴 {fmtPct(summary.panel.critRate)}/{fmtPct(summary.panel.critDMG)}</span>
                          <span>充 {fmtPct(summary.panel.er)}</span>
                        </div>
                      </button>
                      <ChevronRight className={`mt-0.5 h-3 w-3 shrink-0 ${active ? 'text-amber-300' : 'text-surface-600'}`} />
                    </div>
                    {active && (
                      <div className="flex items-center gap-1 border-t border-surface-700/40 px-1.5 py-1">
                        <button type="button" onClick={() => setView('build')} className="rounded px-1.5 py-0.5 text-[8px] text-surface-300 hover:bg-surface-800">配装</button>
                        <button type="button" onClick={startAnalysis} className="rounded px-1.5 py-0.5 text-[8px] text-amber-200 hover:bg-amber-500/10">实战分析</button>
                        <button type="button" onClick={() => toggleCompare(item.id)} className={`ml-auto rounded px-1.5 py-0.5 text-[8px] ${compared ? 'bg-amber-500/15 text-amber-200' : 'text-surface-400 hover:bg-surface-800'}`}>
                          {compared ? '已加入比较' : '加入比较'}
                        </button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
            <div className="shrink-0 border-t border-surface-800/60 px-2 py-1.5 text-[8px] text-surface-500">
              已选比较 {compareIds.length}/4 · 同一角色共享一套分析配置
            </div>
          </aside>

          <main className="relative flex min-w-0 flex-1 flex-col">
            <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-surface-700/40 px-2.5 py-1.5">
              <button type="button" onClick={() => setView('build')} className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] ${view === 'build' ? 'bg-surface-700 text-white' : 'text-surface-400 hover:bg-surface-800/60 hover:text-surface-200'}`}>
                <Gem className="h-3 w-3" />配装
              </button>
              <button type="button" onClick={startAnalysis} disabled={!activeLoadout} className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] disabled:opacity-40 ${view === 'analysis' ? 'bg-surface-700 text-white' : 'text-surface-400 hover:bg-surface-800/60 hover:text-surface-200'}`}>
                <Crosshair className="h-3 w-3" />实战分析
              </button>
              {view === 'analysis' && labBuilds.length > 0 && (
                <div className="ml-auto flex flex-wrap items-center gap-1">
                  {labBuilds.map((build) => (
                    <span key={build.id} className="rounded border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 text-[8px] text-amber-200">{build.name}</span>
                  ))}
                </div>
              )}
            </div>

            {view === 'build' ? (
              <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
                {!selectedChar ? (
                  <EmptyState icon={UserRound} title="先选择一个角色" hint="左侧列表里点角色，然后新建配装；也可以从世界树账号导入已有角色。" />
                ) : !activeLoadout ? (
                  <EmptyState
                    icon={FilePlus2}
                    title={`${selectedChar.name_zh} 还没有配装`}
                    hint="新建一套配装，手动填基础值与圣遗物；或从世界树账号导入当前面板作为起点。"
                    action={(
                      <div className="mt-1 flex flex-wrap items-center justify-center gap-1.5">
                        <button type="button" onClick={createLoadout} className="inline-flex items-center gap-1 rounded-md bg-amber-500 px-2.5 py-1.5 text-[10px] font-semibold text-surface-950 hover:bg-amber-400">
                          <Plus className="h-3 w-3" />新建配装
                        </button>
                        <button type="button" onClick={() => setImportOpen(true)} className="inline-flex items-center gap-1 rounded-md border border-sky-500/35 bg-sky-500/10 px-2.5 py-1.5 text-[10px] text-sky-200 hover:bg-sky-500/20">
                          <Download className="h-3 w-3" />从账号导入
                        </button>
                      </div>
                    )}
                  />
                ) : (
                  <BuildEditor
                    loadout={activeLoadout}
                    chars={chars}
                    weapons={weapons}
                    artifactSets={artifactSets}
                    mainStatTable={artifactMainStats}
                    onChange={(next) => updateActive(next)}
                    onOpenArtifact={openArtifact}
                    onClearArtifact={clearArtifact}
                    onStartAnalysis={startAnalysis}
                    onOpenWorldTree={openWorldTree}
                    onDuplicate={duplicateActive}
                    onDelete={deleteActive}
                    onSave={saveNow}
                    savedLabel={savedLabel}
                  />
                )}
              </div>
            ) : (
              <div ref={hostRef} className="relative min-h-0 flex-1">
                {host && activeLoadout && labBuilds.length > 0 ? (
                  <WorldTreeOverlayProvider host={host}>
                    <CombatAnalysisModal
                      key={activeLoadout.id}
                      labMode
                      labBuilds={labBuilds}
                      char={syntheticChar}
                      charDetail={null}
                      charDBMap={charDBMap}
                      good={syntheticGood}
                      goodMeta={syntheticGoodMeta}
                      result={null}
                      currentArtifacts={activeLoadout.artifacts || []}
                      initialConfig={activeLoadout.analysis}
                      onConfigChange={updateAnalysisConfig}
                      onApplyWeights={applyCombatWeights}
                      onOpenWorldTree={openWorldTree}
                      onClose={() => setView('build')}
                    />
                  </WorldTreeOverlayProvider>
                ) : (
                  <div className="flex h-full items-center justify-center gap-2 text-[10px] text-surface-500">
                    <Loader2 className="h-4 w-4 animate-spin" />正在准备分析工作台…
                  </div>
                )}
              </div>
            )}
          </main>
        </div>
      )}

      <ArtifactEditorModal
        open={Boolean(artifactEditor)}
        slot={artifactEditor?.slot || 'flower'}
        artifact={artifactEditor?.artifact || null}
        sets={artifactSets}
        mainStatTable={artifactMainStats}
        accountArtifacts={accountArtifacts}
        onClose={() => setArtifactEditor(null)}
        onSave={saveArtifact}
        onDelete={(artifact) => clearArtifact(artifact.slotKey)}
      />

      <AccountImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImport={importLoadout}
        chars={chars}
        weapons={weapons}
        artifactSets={artifactSets}
        mainStatTable={artifactMainStats}
        setLookup={setLookup}
      />
    </div>
  )
}
