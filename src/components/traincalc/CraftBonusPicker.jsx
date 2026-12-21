import { useState } from 'react'
import { Wand2, ChevronDown } from 'lucide-react'
import { CRAFT_BONUS_CATEGORY, CRAFT_BONUS_EFFECT } from '../../utils/trainCalcMath'

const CATEGORY_LABEL = {
  [CRAFT_BONUS_CATEGORY.TALENT]: { label: '天赋书合成', hint: '合成角色天赋素材时生效' },
  [CRAFT_BONUS_CATEGORY.WEAPON_ASC]: { label: '武器突破素材合成', hint: '合成武器突破素材时生效' },
  [CRAFT_BONUS_CATEGORY.COMMON]: { label: '通用掉落合成', hint: '合成角色与武器培养素材时生效' },
}

/** 下拉项里的括号简述 */
function shortEffect(role) {
  const pct = `${Math.round(role.rate * 100)}%`
  if (role.effect === CRAFT_BONUS_EFFECT.REFUND) return `${pct}返还材料`
  if (role.effect === CRAFT_BONUS_EFFECT.DOUBLE) return `${pct}双倍产出`
  return `${pct}额外随机素材`
}

function effectText(role) {
  if (!role) return ''
  const pct = `${Math.round(role.rate * 100)}%`
  if (role.effect === CRAFT_BONUS_EFFECT.REFUND) return `${pct} 概率返还部分材料（期望省 ${(role.rate * 100).toFixed(0)}%）`
  if (role.effect === CRAFT_BONUS_EFFECT.DOUBLE) return `${pct} 概率获得 2 倍产出（期望省 ${((role.rate / (1 + role.rate)) * 100).toFixed(1)}%）`
  return `${pct} 概率额外产出「同地区同阶其他随机素材」——与所需系列不同，不计入减负`
}

/**
 * 合成加成选人（游戏内每次合成只能选一名角色，因此每个类别单选）
 *
 * 排版：默认**收起**成一行摘要 —— 它是可选设置项，不该和「还需刷几次 / 多少体力」
 * 这些结论抢版面；已选角色会写进摘要行并高亮，收起状态下也不会漏看当前生效的加成。
 */
export default function CraftBonusPicker({ categories = [], groups = {}, value = {}, onChange }) {
  const [open, setOpen] = useState(false)
  if (!categories.length) return null

  const current = cat => (groups[cat] || []).find(r => r.name === value[cat]) || null
  const picked = categories.map(cat => current(cat)).filter(Boolean)

  return (
    <div className="rounded-xl bg-surface-800/30 border border-white/5 px-2 py-1.5">
      <button type="button" data-tc="toggle-bonus" onClick={() => setOpen(v => !v)} aria-expanded={open}
        className="w-full flex items-center gap-1 text-[11px] text-surface-400 hover:text-surface-200 transition-colors text-left">
        <Wand2 className="w-3 h-3 shrink-0" />合成加成
        <span className={`truncate text-[10px] ${picked.length ? 'text-primary-300' : 'text-surface-600'}`}>
          {picked.length
            ? picked.map(r => `${r.name}（${shortEffect(r)}）`).join(' · ')
            : '未使用（按 3:1 折算）'}
        </span>
        <span className="flex-1" />
        <ChevronDown className={`w-3 h-3 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="pt-1.5 mt-1.5 space-y-1 border-t border-white/5">
          <p className="text-[9px] text-surface-600">固有天赋，每次合成只能选一人，故单选</p>
          {categories.map(cat => {
            const meta = CATEGORY_LABEL[cat] || { label: cat, hint: '' }
            const roles = groups[cat] || []
            const role = current(cat)
            return (
              <div key={cat} className="space-y-0.5">
                <div className="flex items-center gap-1.5">
                  <label htmlFor={`craft-bonus-${cat}`} className="text-[10px] text-surface-500 w-24 shrink-0" title={meta.hint}>
                    {meta.label}
                  </label>
                  <select
                    id={`craft-bonus-${cat}`}
                    value={value[cat] || ''}
                    onChange={e => onChange?.({ ...value, [cat]: e.target.value || null })}
                    className="flex-1 min-w-0 text-[10px] rounded bg-surface-800/80 border border-white/10 text-surface-200 px-1 py-[2px] outline-none focus:border-primary-500/60"
                    disabled={roles.length === 0}
                  >
                    <option value="">不使用（3:1 折算）</option>
                    {roles.map(r => (
                      <option key={r.name} value={r.name}>{r.name} · {r.talentName}（{shortEffect(r)}）</option>
                    ))}
                  </select>
                </div>
                {role && (
                  <p className={`text-[9px] pl-[104px] ${role.effect === CRAFT_BONUS_EFFECT.RANDOM ? 'text-amber-400/80' : 'text-surface-500'}`}>
                    {effectText(role)}
                  </p>
                )}
                {!role && roles.length > 0 && (
                  <p className="text-[9px] pl-[104px] text-surface-600">未选角色：仅按 3 个低阶 → 1 个高阶折算</p>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
