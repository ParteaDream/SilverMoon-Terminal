import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronLeft, RefreshCw, Loader2, User, X, Check } from 'lucide-react'
import { useDb } from '../../context/DbContext'
import useTrainCalcState from '../../hooks/useTrainCalcState'
import { loadCharacterMats } from '../../utils/trainCalcRepo'
import {
  computeCharacterTotals, computePlan, bonusFactor, findAccountChar, nodeIndexForLevel,
  baseSkillLevel, NORMAL_ATK_PLUS_ONE_CHARS, LEVEL_NODES, TALENT_NODES, TRAVELER_ELEMENTS,
  CRAFT_BONUS_CATEGORY,
} from '../../utils/trainCalcMath'
import useElementWidth from '../../hooks/useElementWidth'
import useTrainCalcSelection from '../../hooks/useTrainCalcSelection'
import { LazyImg, RarityPlate } from './shared'
import SliderBlock from './SliderBlock'
import CraftBonusPicker from './CraftBonusPicker'
import MaterialList from './MaterialList'
import ResinSummary from './ResinSummary'
import AccountPicker from './AccountPicker'
import GoodMaterialFill from './GoodMaterialFill'

const DEFAULT_STATE = {
  ranges: { level: [0, LEVEL_NODES.length - 1], normal: [0, TALENT_NODES.length - 1], skill: [0, TALENT_NODES.length - 1], burst: [0, TALENT_NODES.length - 1] },
  travelerElement: null,
  owned: {},
  bonus: { talent: null, common: null },
}

const EMPTY_IDS = [10000117, 10000118]

/** 存档兜底：区间越界/缺字段时收敛到合法范围（换了节点表或存档损坏都不会白屏） */
function normRange(value, nodes) {
  const maxIdx = nodes.length - 1
  const raw = Array.isArray(value) ? value : [0, maxIdx]
  const a = Math.max(0, Math.min(Number(raw[0]) || 0, maxIdx))
  const b = Math.max(a, Math.min(Number(raw[1]) ?? maxIdx, maxIdx))
  return [a, b]
}

/**
 * 角色养成计算页
 * state 形状（持久化于 user.db: traincalc_states / char_<id>）：
 *   { ranges:{level,normal,skill,burst}, travelerElement, owned:{材料id:数量}, bonus:{talent,common} }
 */
export default function CharacterCalc({
  char, compact, onToggleCompact, lean, onToggleLean, onBack, onOpenMaterial, bonusGroups, showHelp,
}) {
  const { query, readImage } = useDb()
  // 窗口被拉宽时改双列：左列进度条/加成，右列材料与体力
  const [wrapRef, wrapWidth] = useElementWidth()
  const wide = wrapWidth >= 700
  const { selected, toggle: toggleSource, clear: clearSelection } = useTrainCalcSelection()
  const [state, update] = useTrainCalcState(`char_${char.id}`, DEFAULT_STATE)
  const [mats, setMats] = useState(null)
  const [images, setImages] = useState({})
  const [loading, setLoading] = useState(true)
  const [notice, setNotice] = useState(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [accounts, setAccounts] = useState([])
  const [loadingAccounts, setLoadingAccounts] = useState(false)
  const [filling, setFilling] = useState(null)

  const isTraveler = char.character_type === 'traveler' && !EMPTY_IDS.includes(char.id)
  const travelerElements = useMemo(
    () => (isTraveler ? TRAVELER_ELEMENTS.map(e => ({ element_id: e.id, name_zh: e.name })) : []),
    [isTraveler],
  )
  const elemId = isTraveler ? (state.travelerElement || TRAVELER_ELEMENTS[0].id) : null
  const ranges = useMemo(() => ({
    level: normRange(state.ranges?.level, LEVEL_NODES),
    normal: normRange(state.ranges?.normal, TALENT_NODES),
    skill: normRange(state.ranges?.skill, TALENT_NODES),
    burst: normRange(state.ranges?.burst, TALENT_NODES),
  }), [state.ranges])

  // ── 装载材料 ──
  useEffect(() => {
    let alive = true
    setLoading(true)
    loadCharacterMats(query, readImage, char, elemId)
      .then(res => {
        if (!alive || !res) return
        setMats(res.mats)
        setImages(res.images)
      })
      .catch(() => { if (alive) setMats(null) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [char, elemId, query, readImage])

  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(null), 5000)
    return () => clearTimeout(t)
  }, [notice])

  // ── 计算 ──
  const factors = useMemo(() => {
    const pick = (cat, name) => bonusFactor((bonusGroups[cat] || []).find(r => r.name === name) || null)
    return { [CRAFT_BONUS_CATEGORY.TALENT]: pick('talent', state.bonus?.talent), [CRAFT_BONUS_CATEGORY.COMMON]: pick('common', state.bonus?.common) }
  }, [bonusGroups, state.bonus])

  const totals = useMemo(() => computeCharacterTotals(mats, ranges, char), [mats, ranges, char])
  const plan = useMemo(() => (totals ? computePlan(totals.rows, state.owned, factors) : null), [totals, state.owned, factors])

  const setOwned = useCallback((key, value) => {
    update(prev => ({ ...prev, owned: { ...prev.owned, [key]: value } }))
  }, [update])

  const resetAll = useCallback(() => {
    update(() => ({ ...DEFAULT_STATE, travelerElement: elemId }))
    setNotice({ type: 'success', text: '已重置进度条与已有材料' })
  }, [update, elemId])

  // ── 填入账号数据 ──
  async function openAccountPicker() {
    setNotice(null)
    setPickerOpen(true)
    setLoadingAccounts(true)
    try {
      const r = await window.electronAPI?.genshinListAccounts()
      setAccounts(r?.accounts || [])
    } catch (_) { setAccounts([]) }
    setLoadingAccounts(false)
  }

  async function applyAccountData(uid) {
    setFilling(uid)
    try {
      const r = await window.electronAPI?.genshinGetAccount(String(uid))
      if (!r?.success) { setNotice({ type: 'error', text: '读取账号数据失败' }); return }
      const account = r.account || {}
      const data = account.data || {}
      const found = findAccountChar(data, char, elemId)
      if (!found) {
        setNotice({ type: 'error', text: `账号「${account.nickname || uid}」中没有「${char.name_zh}」` })
        return
      }
      const level = Math.min(Number(found.avatar_level || found.level) || 1, 90)
      const lvIdx = nodeIndexForLevel(LEVEL_NODES, level)
      const constellation = Number(found.actived_constellation_num) || 0
      const normalPassiveBonus = NORMAL_ATK_PLUS_ONE_CHARS.includes(found.name) || NORMAL_ATK_PLUS_ONE_CHARS.includes(char.name_zh)
      const detailList = data?.characterDetail?.data?.list || []
      const detail = detailList.find(d => d?.base && String(d.base.id) === String(found.id))
      const skills = (detail?.skills || []).filter(s => s.skill_type === 1).slice(0, 3)
      // 只填左端点（当前练度），右端点（目标）保持不变
      update(prev => {
        const base = {
          level: normRange(prev.ranges?.level, LEVEL_NODES),
          normal: normRange(prev.ranges?.normal, TALENT_NODES),
          skill: normRange(prev.ranges?.skill, TALENT_NODES),
          burst: normRange(prev.ranges?.burst, TALENT_NODES),
        }
        const next = { ...base, level: [lvIdx, base.level[1]] }
        if (skills[0]) next.normal = [baseSkillLevel(skills[0].level, 0, constellation, normalPassiveBonus) - 1, base.normal[1]]
        if (skills[1]) next.skill = [baseSkillLevel(skills[1].level, 1, constellation) - 1, base.skill[1]]
        if (skills[2]) next.burst = [baseSkillLevel(skills[2].level, 2, constellation) - 1, base.burst[1]]
        return { ...prev, ranges: next }
      })
      setPickerOpen(false)
      setNotice({ type: 'success', text: `已填入「${char.name_zh}」账号数据（Lv.${level}${constellation > 0 ? ` · C${constellation}` : ''}）` })
    } catch (e) {
      setNotice({ type: 'error', text: '填入失败：' + (e.message || '未知错误') })
    } finally {
      setFilling(null)
    }
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden relative">
      {/* ── 实体头部 ── */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-white/5 bg-surface-800/30">
        <button type="button" onClick={onBack} data-tc="back"
          className="p-1 rounded-lg hover:bg-white/10 text-surface-400 hover:text-white transition-colors"
          title="重新选择角色" aria-label="重新选择角色">
          <ChevronLeft className="w-4 h-4" />
        </button>
        <div className="w-9 h-9 rounded-xl bg-surface-700 overflow-hidden shrink-0">
          <LazyImg name={char.image} className="w-full h-full object-cover"
            fallback={<span className="w-full h-full flex items-center justify-center text-[10px] text-surface-500">{char.name_zh?.[0]}</span>} />
        </div>
        <div className="flex-1 min-w-0">
          <RarityPlate rarity={char.rarity} className="max-w-full">
            <span className="text-[12px] font-medium text-white truncate">{char.name_zh}</span>
          </RarityPlate>
        </div>
        <button type="button" onClick={openAccountPicker}
          className="px-2 py-1 rounded-lg text-[10px] bg-white/10 hover:bg-white/20 text-surface-300 transition-colors flex items-center gap-1 shrink-0"
          title="从世界树账号数据填入角色等级与技能等级作为起点">
          <User className="w-3 h-3" />填入账号
        </button>
        <GoodMaterialFill rows={plan?.rows || []} owned={state.owned} onFill={(owned) => update(prev => ({ ...prev, owned }))} />
        <ToolbarButtons compact={compact} onToggleCompact={onToggleCompact} onReset={resetAll} />
      </div>

      {notice && (
        <div className={`px-3 py-1 text-[10px] border-b flex items-center gap-1.5 animate-fade-in ${
          notice.type === 'error' ? 'text-red-400 bg-red-500/10 border-red-500/20' : 'text-green-400 bg-green-500/10 border-green-500/20'}`}>
          {notice.type === 'error' ? <X className="w-3 h-3 shrink-0" /> : <Check className="w-3 h-3 shrink-0" />}
          <span className="truncate">{notice.text}</span>
        </div>
      )}

      {/* ── 旅行者元素 ── */}
      {isTraveler && (
        <div className="flex items-center gap-2 px-3 py-1.5 border-b border-white/5 bg-surface-800/20">
          <span className="text-[10px] text-surface-500 shrink-0">元素</span>
          <div className="flex gap-1 flex-wrap">
            {travelerElements.map(el => (
              <button key={el.element_id} type="button"
                onClick={() => update({ travelerElement: el.element_id })}
                className={`px-2 py-0.5 rounded-lg text-[10px] transition-colors ${
                  elemId === el.element_id
                    ? 'bg-primary-500/20 text-primary-400 border border-primary-500/30'
                    : 'text-surface-400 hover:text-surface-200 hover:bg-white/5 border border-transparent'}`}>
                {el.name_zh}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── 主体 ── */}
      <div ref={wrapRef} className="flex-1 overflow-auto p-3">
        {showHelp && (
          <div className="mb-3 p-2.5 rounded-xl bg-sky-500/10 border border-sky-500/20 text-[10px] text-surface-300 space-y-1 leading-relaxed">
            <p className="text-sky-400 font-medium">💡 操作提示</p>
            <p>• <span className="text-surface-200">左键</span>点轨道 = 移动起点，<span className="text-surface-200">右键</span> = 移动终点；拖拽手柄可精细调整，手柄聚焦后可用 ←/→。</p>
            <p>• 进度条与「已有」数量都会即时保存，下次打开自动复原。</p>
            <p>• 材料行点名称可跳到材料详情；勾选行可单独算体力。</p>
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-surface-500">
            <Loader2 className="w-4 h-4 animate-spin" /><span className="text-[11px]">加载材料…</span>
          </div>
        ) : (
          <div className={`flex gap-3 ${wide ? 'flex-row items-start' : 'flex-col'}`}>
          <div className={`space-y-3 ${wide ? 'w-[360px] shrink-0' : ''}`}>
            <div className="space-y-2">
              <SliderBlock label="角色等级" nodes={LEVEL_NODES} values={ranges.level}
                onChange={v => update(prev => ({ ...prev, ranges: { ...prev.ranges, level: v } }))} compact={compact} />
              <SliderBlock label="普通攻击" nodes={TALENT_NODES} values={ranges.normal}
                onChange={v => update(prev => ({ ...prev, ranges: { ...prev.ranges, normal: v } }))} compact={compact} />
              <SliderBlock label="元素战技" nodes={TALENT_NODES} values={ranges.skill}
                onChange={v => update(prev => ({ ...prev, ranges: { ...prev.ranges, skill: v } }))} compact={compact} />
              <SliderBlock label="元素爆发" nodes={TALENT_NODES} values={ranges.burst}
                onChange={v => update(prev => ({ ...prev, ranges: { ...prev.ranges, burst: v } }))} compact={compact} />
            </div>

            {totals && totals.exp > 0 && (
              <div className="px-1 text-[10px] text-surface-500">
                升级经验 <span className="font-mono text-surface-300">{totals.exp.toLocaleString()}</span>
                <span className="text-surface-600">（三类经验书按经验值互通）</span>
              </div>
            )}

            <CraftBonusPicker
              categories={[CRAFT_BONUS_CATEGORY.TALENT, CRAFT_BONUS_CATEGORY.COMMON]}
              groups={bonusGroups}
              value={state.bonus || {}}
              onChange={v => update({ bonus: v })}
            />

            {/* 结论卡：宽屏时留在左列，材料表因此能从右列顶部开始（少滚动、多显示） */}
            <ResinSummary plan={plan} selected={selected} onClearSelection={clearSelection} lean={lean} />
          </div>

          <div className={`space-y-3 ${wide ? 'flex-1 min-w-0' : ''}`}>
            <MaterialList wide={wide} plan={plan} images={images} owned={state.owned} onOwnedChange={setOwned}
              onOpenMaterial={onOpenMaterial} selected={selected} onToggleSource={toggleSource}
              lean={lean} onToggleLean={onToggleLean} />
          </div>
          </div>
        )}
      </div>

      <AccountPicker
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onPick={applyAccountData}
        onRefresh={async () => {
          setLoadingAccounts(true)
          try {
            const r = await window.electronAPI?.genshinListAccounts()
            setAccounts(r?.accounts || [])
          } catch (_) { setAccounts([]) }
          setLoadingAccounts(false)
        }}
        accounts={accounts}
        loading={loadingAccounts}
        filling={filling}
        notice={notice}
      />
    </div>
  )
}

/** 头部右侧工具按钮（精简 / 重置） */
export function ToolbarButtons({ compact, onToggleCompact, onReset }) {
  return (
    <div className="flex items-center gap-1 shrink-0">
      <button type="button" onClick={onToggleCompact}
        className={`px-1.5 py-1 rounded-lg text-[10px] transition-colors ${
          compact ? 'bg-primary-500/20 text-primary-400 border border-primary-500/30' : 'bg-white/10 hover:bg-white/20 text-surface-300'}`}
        title={compact ? '精简模式 —— 点击切换为完整模式' : '完整模式 —— 点击切换为精简模式'}>
        {compact ? '精简' : '完整'}
      </button>
      <button type="button" onClick={onReset}
        className="p-1 rounded-lg hover:bg-white/10 text-surface-400 hover:text-white transition-colors"
        title="重置进度条与已有材料" aria-label="重置进度条与已有材料">
        <RefreshCw className="w-3 h-3" />
      </button>
    </div>
  )
}

