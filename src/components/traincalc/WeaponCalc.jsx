import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronLeft, Loader2 } from 'lucide-react'
import { useDb } from '../../context/DbContext'
import useTrainCalcState from '../../hooks/useTrainCalcState'
import { loadWeaponMats, entityImage } from '../../utils/trainCalcRepo'
import {
  computeWeaponTotals, computePlan, bonusFactor, weaponNodesFor,
  CRAFT_BONUS_CATEGORY, EXP_VALUE, WEAPON_ORES,
} from '../../utils/trainCalcMath'
import useElementWidth from '../../hooks/useElementWidth'
import useTrainCalcSelection from '../../hooks/useTrainCalcSelection'
import { LazyImg, RarityPlate } from './shared'
import SliderBlock from './SliderBlock'
import CraftBonusPicker from './CraftBonusPicker'
import MaterialList from './MaterialList'
import GoodMaterialFill from './GoodMaterialFill'
import ResinSummary from './ResinSummary'
import { ToolbarButtons } from './CharacterCalc'

/** 默认区间：Lv.1 → 上限 */
function defaultRange(rarity) {
  const nodes = weaponNodesFor(rarity)
  return [0, nodes.length - 1]
}

/**
 * 武器养成计算页
 * state 形状（持久化于 user.db: traincalc_states / weapon_<id>）：
 *   { range:[min,max], owned:{材料id:数量}, bonus:{weaponAsc,common} }
 */
export default function WeaponCalc({
  weapon, compact, onToggleCompact, lean, onToggleLean, onBack, onOpenMaterial, bonusGroups, showHelp,
}) {
  const { query, readImage } = useDb()
  const [wrapRef, wrapWidth] = useElementWidth()
  const wide = wrapWidth >= 700
  const { selected, toggle: toggleSource, clear: clearSelection } = useTrainCalcSelection()
  const nodes = useMemo(() => weaponNodesFor(weapon.rarity), [weapon.rarity])
  const [state, update] = useTrainCalcState(`weapon_${weapon.id}`, {
    range: defaultRange(weapon.rarity), owned: {}, bonus: { weaponAsc: null, common: null },
  })
  const [mats, setMats] = useState(null)
  const [images, setImages] = useState({})
  const [loading, setLoading] = useState(true)

  // 区间兜底：换了稀有度（理论上不会）或存档越界时收敛到合法范围
  const range = useMemo(() => {
    const r = Array.isArray(state.range) ? state.range : defaultRange(weapon.rarity)
    const maxIdx = nodes.length - 1
    const a = Math.max(0, Math.min(Number(r[0]) || 0, maxIdx))
    const b = Math.max(a, Math.min(Number(r[1]) ?? maxIdx, maxIdx))
    return [a, b]
  }, [state.range, nodes.length, weapon.rarity])

  useEffect(() => {
    let alive = true
    setLoading(true)
    loadWeaponMats(query, readImage, weapon)
      .then(res => {
        if (!alive || !res) return
        setMats(res.mats)
        setImages(res.images)
      })
      .catch(() => { if (alive) setMats(null) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [weapon, query, readImage])

  const factors = useMemo(() => {
    const pick = (cat, name) => bonusFactor((bonusGroups[cat] || []).find(r => r.name === name) || null)
    return {
      [CRAFT_BONUS_CATEGORY.WEAPON_ASC]: pick('weaponAsc', state.bonus?.weaponAsc),
      [CRAFT_BONUS_CATEGORY.COMMON]: pick('common', state.bonus?.common),
    }
  }, [bonusGroups, state.bonus])

  const totals = useMemo(() => computeWeaponTotals(weapon, mats, range), [weapon, mats, range])
  const plan = useMemo(() => (totals ? computePlan(totals.rows, state.owned, factors) : null), [totals, state.owned, factors])

  const setOwned = useCallback((key, value) => {
    update(prev => ({ ...prev, owned: { ...prev.owned, [key]: value } }))
  }, [update])

  const resetAll = useCallback(() => {
    update(() => ({ range: defaultRange(weapon.rarity), owned: {}, bonus: state.bonus }))
  }, [update, weapon.rarity, state.bonus])

  // 已有精锻矿 → 经验（展示用）
  const ownedExp = useMemo(
    () => WEAPON_ORES.reduce((sum, o) => sum + (state.owned?.[String(o.id)] || 0) * (EXP_VALUE[o.id] || 0), 0),
    [state.owned],
  )

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-white/5 bg-surface-800/30">
        <button type="button" onClick={onBack} data-tc="back"
          className="p-1 rounded-lg hover:bg-white/10 text-surface-400 hover:text-white transition-colors"
          title="重新选择武器" aria-label="重新选择武器">
          <ChevronLeft className="w-4 h-4" />
        </button>
        <div className="w-9 h-9 rounded-xl bg-surface-700 overflow-hidden shrink-0" data-tc="weapon-thumb">
          <LazyImg name={entityImage(weapon, 'weapon')} className="w-full h-full object-cover"
            fallback={<span className="w-full h-full flex items-center justify-center text-[10px] text-surface-500">{weapon.name_zh?.[0]}</span>} />
        </div>
        <div className="flex-1 min-w-0 space-y-0.5">
          <RarityPlate rarity={weapon.rarity} className="max-w-full">
            <span className="text-[12px] font-medium text-white truncate">{weapon.name_zh}</span>
          </RarityPlate>
          <p className="text-[9px] text-surface-500">
            {weapon.weapon_type || ''}{weapon.rarity <= 2 ? `${weapon.weapon_type ? ' · ' : ''}上限 Lv.70` : ''}
          </p>
        </div>
        <GoodMaterialFill rows={plan?.rows || []} owned={state.owned} onFill={(owned) => update(prev => ({ ...prev, owned }))} compact />
        <ToolbarButtons compact={compact} onToggleCompact={onToggleCompact} onReset={resetAll} />
      </div>

      <div ref={wrapRef} className="flex-1 overflow-auto p-3">
        {showHelp && (
          <div className="mb-3 p-2.5 rounded-xl bg-sky-500/10 border border-sky-500/20 text-[10px] text-surface-300 space-y-1 leading-relaxed">
            <p className="text-sky-400 font-medium">💡 武器培养说明</p>
            <p>• 武器在 <span className="text-surface-200">Lv.20/40/50/60/70/80</span> 各突破一次，Lv.1→20 只消耗经验与摩拉；1~2 星武器上限 Lv.70。</p>
            <p>• 每次突破消耗 <span className="text-surface-200">突破素材 + 精英怪掉落 + 普通怪掉落</span> 三类材料。</p>
            <p>• 升级摩拉 = 经验 ÷ 10；经验已折算成三种精锻矿（基准 精锻用魔矿 10,000）。</p>
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-surface-500">
            <Loader2 className="w-4 h-4 animate-spin" /><span className="text-[11px]">加载材料…</span>
          </div>
        ) : mats?.isEmpty ? (
          <div className="rounded-xl bg-surface-800/30 border border-white/5 px-3 py-6 text-center space-y-1">
            <p className="text-[11px] text-surface-400">此武器暂无培养材料数据</p>
            <p className="text-[10px] text-surface-600">（武器装扮 / TPS 类没有突破材料）</p>
          </div>
        ) : (
          <div className={`flex gap-3 ${wide ? 'flex-row items-start' : 'flex-col'}`}>
          <div className={`space-y-3 ${wide ? 'w-[360px] shrink-0' : ''}`}>
            <SliderBlock label="武器等级" nodes={nodes} values={range}
              onChange={v => update({ range: v })} compact={compact} />

            {totals && (
              <div className="flex items-center justify-between px-1 text-[10px] text-surface-500">
                <span>升级经验 <span className="font-mono text-surface-300">{totals.exp.toLocaleString()}</span></span>
                <span>突破摩拉 <span className="font-mono text-surface-300">{totals.ascCoin.toLocaleString()}</span></span>
              </div>
            )}

            {ownedExp > 0 && totals && (
              <p className="text-[10px] text-surface-500 px-1">
                已有精锻矿折算 <span className="font-mono text-surface-300">{ownedExp.toLocaleString()}</span> 经验
                <span className="text-surface-600">（占总需求 {Math.min(100, Math.round(ownedExp / Math.max(1, totals.exp) * 100))}%）</span>
              </p>
            )}

            <CraftBonusPicker
              categories={[CRAFT_BONUS_CATEGORY.WEAPON_ASC, CRAFT_BONUS_CATEGORY.COMMON]}
              groups={bonusGroups}
              value={state.bonus || {}}
              onChange={v => update({ bonus: v })}
            />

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
    </div>
  )
}
