import { useState } from 'react'
import { AlertTriangle, Info } from 'lucide-react'
import {
  ELEMENT_LABELS, formatStatValue, scopeSummary, scaleLabel,
} from '../../../utils/combatV2.mjs'
import { fmt, fixed, SourceBadge } from './combatV2Shared.jsx'

function Row({ label, value, tone = 'text-surface-200', children }) {
  return (
    <div className="flex items-start gap-2 border-b border-surface-800/60 py-0.5 last:border-0">
      <span className="w-[72px] shrink-0 text-[8px] text-surface-500">{label}</span>
      <span className={`min-w-0 flex-1 text-[9px] leading-relaxed ${tone}`}>{children ?? value}</span>
    </div>
  )
}

function Formula({ children }) {
  return <div className="mt-1 rounded bg-surface-950/70 px-1.5 py-1 font-mono text-[8px] leading-relaxed text-surface-300 whitespace-pre-wrap break-words">{children}</div>
}

function Zone({ title, badge, children, defaultOpen = true }) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)} className="group rounded-lg border border-surface-700/40 bg-surface-900/40">
      <summary className="flex cursor-pointer select-none items-center gap-1.5 px-2 py-1 text-[9px] font-medium text-surface-200 marker:content-none">
        <span className="text-surface-500">▸</span>
        <span>{title}</span>
        {badge != null && <span className="ml-auto font-mono text-[8px] text-amber-200">{badge}</span>}
      </summary>
      <div className="border-t border-surface-800/60 px-2 py-1.5">{children}</div>
    </details>
  )
}

function StatGrid({ before, after }) {
  const rows = [
    ['攻击力', before?.atk, after?.atk],
    ['生命值', before?.hp, after?.hp],
    ['防御力', before?.def, after?.def],
    ['元素精通', before?.em, after?.em],
    ['暴击率', before?.critRate, after?.critRate, '%'],
    ['暴击伤害', before?.critDMG, after?.critDMG, '%'],
    ['充能效率', before?.er, after?.er, '%'],
  ]
  return (
    <div className="grid grid-cols-4 gap-x-2 gap-y-0.5 text-[8px]">
      <span className="text-surface-500">属性</span>
      <span className="text-right text-surface-500">仓库</span>
      <span className="text-right text-surface-500">实战</span>
      <span className="text-right text-surface-500">变化</span>
      {rows.map(([label, a, b, suffix]) => {
        const delta = Number(b) - Number(a)
        return (
          <span key={label} className="contents">
            <span className="text-surface-400">{label}</span>
            <span className="text-right font-mono text-surface-300">{a == null ? '—' : `${fixed(a, suffix ? 1 : 0)}${suffix || ''}`}</span>
            <span className="text-right font-mono text-surface-100">{b == null ? '—' : `${fixed(b, suffix ? 1 : 0)}${suffix || ''}`}</span>
            <span className={`text-right font-mono ${delta > 0.0001 ? 'text-green-300' : delta < -0.0001 ? 'text-rose-300' : 'text-surface-500'}`}>
              {Math.abs(delta) < 0.0001 ? '—' : `${delta > 0 ? '+' : ''}${fixed(delta, suffix ? 1 : 0)}${suffix || ''}`}
            </span>
          </span>
        )
      })}
    </div>
  )
}

const REGULAR_DMG_KEYS = new Set([
  'dmgBonus', 'elementalDmg', 'pyro_dmg', 'hydro_dmg', 'cryo_dmg', 'electro_dmg',
  'anemo_dmg', 'geo_dmg', 'dendro_dmg', 'physical_dmg',
  'normalDmg', 'chargedDmg', 'plungeDmg', 'skillDmg', 'burstDmg', 'enemyDmgBonus',
])
const LUNAR_STAR_KEYS = new Set([
  'lunarDmg', 'starDmg', 'lunarElectroDmg', 'lunarBloomDmg', 'lunarCrystalDmg',
  'starSuperconductDmg', 'starSwirlDmg', 'baseBoost',
])
const REACTION_KEYS = new Set(['amplifyBonus', 'transformBonus', 'catalyzeBonus', 'aggravateBonus', 'spreadBonus', 'reactionBonus'])
function contributionNote(item, result) {
  if (!result || item.key === 'note' || item.key === 'feather') return null
  const key = item.key
  const isNormal = result.damageTypeMeta.kind === 'normal'
  const category = result.reactionMeta.category
  if (!isNormal) {
    if (REGULAR_DMG_KEYS.has(key)) return '月/星直伤不吃常规增伤，未计入'
    if (key === 'defShred' || key === 'defIgnore') return '月/星直伤无视防御，未计入'
    if (REACTION_KEYS.has(key)) return '月/星直伤不再触发常规反应，未计入'
    if (key === 'starSuperconductDmg' && result.damageType !== 'starSuperconduct') return '与当前星烁类型不符，未计入'
    if (key === 'starSwirlDmg' && result.damageType !== 'starSwirl') return '与当前星烁类型不符，未计入'
    if (key === 'lunarElectroDmg' && result.damageType !== 'lunarElectro') return '与当前月曜类型不符，未计入'
    if (key === 'lunarBloomDmg' && result.damageType !== 'lunarBloom') return '与当前月曜类型不符，未计入'
    if (key === 'lunarCrystalDmg' && result.damageType !== 'lunarCrystal') return '与当前月曜类型不符，未计入'
    if (key === 'starDmg' && result.damageTypeMeta.family !== 'star') return '仅星烁直伤生效，未计入'
    if (key === 'lunarDmg' && result.damageTypeMeta.family !== 'lunar') return '仅月曜直伤生效，未计入'
    return null
  }
  if (LUNAR_STAR_KEYS.has(key)) return '仅月曜/星烁直伤生效，未计入'
  if (REACTION_KEYS.has(key)) {
    if (category === 'none') return '本次未触发反应，未计入'
    if (key === 'amplifyBonus' && category !== 'amplify') return '本次不是增幅反应，未计入'
    if (key === 'transformBonus' && category !== 'transform') return '本次不是剧变反应，未计入'
    if (['catalyzeBonus', 'aggravateBonus', 'spreadBonus'].includes(key) && category !== 'catalyze') return '本次不是激化反应，未计入'
    if (key === 'aggravateBonus' && result.reaction !== 'aggravate') return '本次不是超激化，未计入'
    if (key === 'spreadBonus' && result.reaction !== 'spread') return '本次不是蔓激化，未计入'
    return null
  }
  return null
}

function ContributionRows({ items, limit = 80, result }) {
  if (!items?.length) return <div className="text-[8px] text-surface-500">无</div>
  return (
    <div className="max-h-[260px] space-y-0.5 overflow-y-auto pr-1">
      {items.slice(0, limit).map((item, index) => {
        const note = contributionNote(item, result)
        return (
          <div key={`${item.entryId}-${item.key}-${index}`} className={`flex items-start gap-1.5 rounded px-1 py-0.5 ${note ? 'bg-surface-950/20 opacity-70' : 'bg-surface-950/40'}`}>
            <SourceBadge source={item.source} size={18} />
            <span className={`min-w-0 flex-1 text-[8px] leading-relaxed ${item.isDebuff ? 'text-rose-200' : 'text-surface-300'}`}>
              <span className="text-surface-100">{item.label}</span>
              {item.key === 'note' ? (
                <span className="ml-1 text-surface-500">{item.detail || '无数值'}</span>
              ) : item.key === 'feather' ? (
                <span className="ml-1 text-amber-200">羽毛 {fmt(item.value)}</span>
              ) : (
                <span className="ml-1 text-green-300">{formatStatValue(item.key, item.value)}</span>
              )}
              <span className="ml-1 text-surface-500">[{item.zone}]</span>
              {note && <span className="ml-1 text-amber-300/90">（{note}）</span>}
            </span>
          </div>
        )
      })}
    </div>
  )
}

export default function CombatProcess({ result, title = '计算过程' }) {
  if (!result) {
    return <div className="rounded-lg border border-dashed border-surface-700/50 py-8 text-center text-[9px] text-surface-500">没有可计算的方案</div>
  }
  const { stats, panel, dmg, reactionMeta, amplify, transform, catalyze } = result
  const isNormal = result.damageTypeMeta.kind === 'normal'
  const element = result.element
  const elementLabel = ELEMENT_LABELS[element] || element

  return (
    <div className="rounded-xl border border-surface-700/50 bg-surface-800/20">
      <div className="flex flex-wrap items-center gap-2 border-b border-surface-700/40 px-2.5 py-1.5">
        <span className="text-[10px] font-medium text-surface-200">{title}</span>
        <span className="text-[8px] text-surface-500">{result.damageTypeMeta.label} · {reactionMeta.label} · 敌人 Lv.{result.enemy.level} / 抗性 {result.enemy.resistance}%</span>
        <span className="ml-auto font-mono text-[11px] text-amber-200">{fmt(result.total.expected)}</span>
      </div>
      <div className="space-y-1.5 p-2">
        <Zone title="① 面板与实战属性" badge={`Lv.${stats.level}`}>
          <StatGrid before={panel} after={stats} />
          <Formula>
            {`攻击力 = (${fixed(stats.baseAtk, 2)}) × (1 + ${fixed(stats.atkPct, 2)}%) + ${fixed(stats.flatAtk, 2)} = ${fixed(stats.atk, 3)}
生命值 = (${fixed(stats.baseHp, 2)}) × (1 + ${fixed(stats.hpPct, 2)}%) + ${fixed(stats.flatHp, 2)} = ${fixed(stats.hp, 3)}
防御力 = (${fixed(stats.baseDef, 2)}) × (1 + ${fixed(stats.defPct, 2)}%) + ${fixed(stats.flatDef, 2)} = ${fixed(stats.def, 3)}`}
          </Formula>
          <div className="mt-1 text-[8px] text-surface-500">
            {elementLabel}增伤：仓库 {fixed(panel.dmgBonus?.[element] || 0, 1)}% → 实战 {fixed(stats.dmgBonus?.[element] || 0, 1)}%；通用增伤 {fixed(stats.genericDmgBonus, 1)}%；
            暴击率取 Min(100%, 面板 + 增益) = {fixed(result.crit.rate, 1)}%。
          </div>
        </Zone>

        <Zone title="② 基础区" badge={fmt(result.base.value)}>
          {isNormal ? (
            <>
              {result.termDetails.map((term, index) => (
                <Row key={`${term.stat}-${index}`} label={`倍率${index + 1}`}>
                  {scaleLabel(term.stat)} {fixed(term.statValue, 3)} × {fixed(term.multiplier, 4)}% = <span className="font-mono text-surface-100">{fixed(term.termBase, 3)}</span>
                </Row>
              ))}
              {result.feathers.map((feather, index) => (
                <Row key={`${feather.entryId}-${index}`} label={`羽毛${index + 1}`}>
                  {feather.label || '羽毛'}：{feather.basis === 'fixed' ? '固定值' : `${scaleLabel(feather.stat)} ${fixed(feather.panelValue, 3)} × ${fixed(feather.ratio, 2)}%`}
                  {feather.flat ? ` + ${fixed(feather.flat, 2)}` : ''} × {feather.hits}段 = <span className="font-mono text-amber-200">{fixed(feather.value, 3)}</span>
                </Row>
              ))}
              {catalyze && (
                <Row label="激化" tone="text-purple-200">
                  {catalyze.label}：等级系数 {fixed(catalyze.levelCoefficient, 3)} × 反应基础 {fixed(catalyze.reactionBase, 2)} × (1 + 5×{fixed(catalyze.em, 1)}/({fixed(catalyze.em, 1)}+1200) + {fixed(catalyze.bonus, 1)}%) = {fixed(catalyze.flat, 3)} × {catalyze.triggers} 次
                </Row>
              )}
              <Formula>{`基础区 = ${fixed(result.termTotal, 3)}（倍率） + ${fixed(result.featherTotal, 3)}（羽毛） + ${fixed(catalyze?.total || 0, 3)}（激化） = ${fixed(result.base.value, 3)}`}</Formula>
            </>
          ) : (
            <>
              <Row label="系数">
                {result.damageTypeMeta.label}：{fixed(result.coefficient, 4)}
                {result.damageTypeMeta.coefficientEditable ? '（可编辑）' : '（固定）'}
                　基础增福 ×{fixed(result.base.baseBoostZone, 6)}
              </Row>
              {(dmg.termParts || []).map((term, index) => (
                <Row key={`${term.stat}-${index}`} label={`倍率${index + 1}`}>
                  {fixed(result.coefficient, 4)} × {scaleLabel(term.stat)} {fixed(term.statValue, 3)} × {fixed(term.multiplier, 4)}% × 基础增福 {fixed(result.base.baseBoostZone, 6)} × 精通/专属 {fixed(dmg.emZone, 6)} = <span className="font-mono text-surface-100">{fixed(term.lunarBase, 3)}</span>
                </Row>
              ))}
              <Row label="精通/专属" tone="text-sky-200">
                EM {fixed(stats.em, 1)}：1 + 6×{fixed(stats.em, 1)}/({fixed(stats.em, 1)}+2000) + 专属 {fixed(dmg.exclusiveBonus, 2)}% = {fixed(dmg.emZone, 6)}
              </Row>
              {result.feathers.map((feather, index) => (
                <Row key={`${feather.entryId}-${index}`} label={`羽毛${index + 1}`}>
                  {feather.label || '羽毛'}：{feather.basis === 'fixed' ? '固定值' : `${scaleLabel(feather.stat)} ${fixed(feather.panelValue, 3)} × ${fixed(feather.ratio, 2)}%`}
                  {feather.flat ? ` + ${fixed(feather.flat, 2)}` : ''} × {feather.hits}段 = <span className="font-mono text-amber-200">{fixed(feather.value, 3)}</span>
                </Row>
              ))}
              <Formula>{`直伤基础 = ${fixed(dmg.directBase, 3)} + 羽毛 ${fixed(result.featherTotal, 3)} = ${fixed(result.base.value, 3)}`}</Formula>
              <div className="mt-1 text-[8px] text-surface-500">月曜/星烁直伤无视防御，不吃常规增伤；专属加成与元素精通已包含在基础区。</div>
            </>
          )}
        </Zone>

        <Zone title="③ 增伤区" badge={isNormal ? `×${fixed(dmg.multiplier, 4)}` : '不适用'}>
          {isNormal ? (
            <>
              <Row label="构成">
                面板 {fixed(dmg.panel, 2)}% + 通用 {fixed(dmg.generic, 2)}% + 技能 {fixed(dmg.skill, 2)}% + 敌方 {fixed(dmg.enemy, 2)}% = {fixed(dmg.percent, 2)}%
              </Row>
              <Formula>{`增伤区 = 1 + ${fixed(dmg.percent, 3)}% = ${fixed(dmg.multiplier, 6)}`}</Formula>
              <div className="mt-1"><ContributionRows items={dmg.items} result={result} /></div>
            </>
          ) : (
            <div className="text-[8px] leading-relaxed text-surface-400">
              常规增伤（含元素/物理、普攻/战技/爆发、通用增伤）对月曜/星烁直伤无效。专属加成与元素精通已在上方基础区计算；岩共鸣的 15% 增伤也不会进入本区。
            </div>
          )}
        </Zone>

        <Zone title="④ 反应区" badge={amplify ? `×${fixed(amplify.multiplier, 4)}` : transform ? '独立伤害' : '×1'}>
          {amplify && (
            <>
              <Row label="增幅">{amplify.label}：基础 {fixed(amplify.base, 2)} × (1 + 2.78×{fixed(amplify.em, 1)}/(1400+{fixed(amplify.em, 1)}) + 增幅增伤 {fixed(amplify.bonus, 2)}%)</Row>
              <Formula>{`反应区 = ${fixed(amplify.base, 2)} × (1 + ${fixed(amplify.emBonus * 100, 4)}% + ${fixed(amplify.bonus, 2)}%) = ${fixed(amplify.multiplier, 6)}`}</Formula>
            </>
          )}
          {!amplify && !transform && (
            <div className="text-[8px] text-surface-400">{catalyze ? `${catalyze.label}的固定值已加入基础区；主伤害不再单独乘反应区。` : '本次不触发增幅/剧变反应，反应区 ×1。'}</div>
          )}
          {transform && (
            <>
              <Row label="剧变">{transform.label}（{ELEMENT_LABELS[transform.element] || transform.element}）：反应倍率 {fixed(transform.reactionBase, 2)} × 等级系数 {fixed(transform.levelCoefficient, 3)} × (1 + 16×{fixed(transform.em, 1)}/({fixed(transform.em, 1)}+2000) + 剧变增伤 {fixed(transform.bonus, 2)}%)</Row>
              <Formula>{`剧变基础 = ${fixed(transform.base, 3)}
剧变伤害 = ${fixed(transform.base, 3)} × 抗性 ${fixed(transform.resistance?.multiplier || 0, 4)} × ${transform.triggers} 次 = ${fixed(transform.damage, 3)}`}</Formula>
              <div className="mt-1 text-[8px] text-surface-500">剧变反应伤害不吃防御、增伤与双暴，只受抗性影响；这里作为独立一条伤害计入合计。</div>
            </>
          )}
        </Zone>

        <Zone title="⑤ 防御区" badge={`×${fixed(result.defense.multiplier, 5)}`}>
          {result.defense.applies ? (
            <Formula>{`防御区 = (${stats.level}+100) / ((${stats.level}+100) + (${result.enemy.level}+100) × (1 - ${fixed(result.defense.defShred, 2)}%) × (1 - ${fixed(result.defense.defIgnore, 2)}%)) = ${fixed(result.defense.multiplier, 6)}`}</Formula>
          ) : (
            <div className="text-[8px] text-surface-400">{result.defense.note || '无视防御'}，防御区 ×1。</div>
          )}
        </Zone>

        <Zone title="⑥ 抗性区" badge={`×${fixed(result.resistance.multiplier, 5)}`}>
          <Formula>{`当前抗性 = 基础 ${fixed(result.resistance.base, 2)}% - 减抗 ${fixed(result.resistance.shred, 2)}% = ${fixed(result.resistance.raw, 2)}%
抗性区 = ${resistanceFormula(result.resistance.raw)} = ${fixed(result.resistance.multiplier, 6)}`}</Formula>
          <div className="mt-1 text-[8px] text-surface-500">抗性区间：&lt;0% → 1 - 抗性/2；0~75% → 1 - 抗性；&gt;75% → 1/(1+4×抗性)。</div>
        </Zone>

        <Zone title="⑦ 双暴区" badge={`×${fixed(result.crit.expected, 5)}`}>
          <Row label="暴击率">Min(100%, {fixed(stats.critRate, 2)}% + 敌方 {fixed(stats.enemyCritRate, 2)}%) = {fixed(result.crit.rate, 2)}%</Row>
          <Row label="暴击伤害">{fixed(stats.critDMG, 2)}% + 敌方 {fixed(stats.enemyCritDMG, 2)}% = {fixed(result.crit.damage, 2)}%</Row>
          <Formula>{`双暴区（期望） = 1 + ${fixed(result.crit.rate, 3)}% × ${fixed(result.crit.damage, 3)}% = ${fixed(result.crit.expected, 6)}
暴击时 = 1 + ${fixed(result.crit.damage, 3)}% = ${fixed(result.crit.hit, 6)}
非暴击 = ${fixed(result.crit.nonCrit, 6)}`}</Formula>
        </Zone>

        <Zone title="⑧ 擢升区" badge={`×${fixed(result.ascension.multiplier, 5)}`}>
          <Formula>{`擢升区 = 1 + ${fixed(result.ascension.percent, 2)}% = ${fixed(result.ascension.multiplier, 6)}`}</Formula>
          <div className="mt-1"><ContributionRows items={result.ascension.items} result={result} /></div>
        </Zone>

        <Zone title="⑨ 最终伤害" badge={fmt(result.total.expected)} defaultOpen>
          {isNormal ? (
            <Formula>{`主伤害（不含擢升） = ${fixed(result.base.value, 3)} × ${fixed(dmg.multiplier, 6)} × ${fixed(amplify?.multiplier || 1, 6)} × ${fixed(result.defense.multiplier, 6)} × ${fixed(result.resistance.multiplier, 6)} × ${fixed(result.crit.expected, 6)} = ${fixed(result.mainDamage.expected, 3)}
${transform ? `剧变附加 = ${fixed(transform.damage, 3)}\n` : ''}合计（含擢升） = (${fixed(result.mainDamage.expected, 3)}${transform ? ` + ${fixed(transform.damage, 3)}` : ''}) × ${fixed(result.ascension.multiplier, 6)} = ${fixed(result.total.expected, 3)}`}</Formula>
          ) : (
            <Formula>{`主伤害（不含擢升） = ${fixed(result.base.value, 3)} × ${fixed(result.resistance.multiplier, 6)} × ${fixed(result.crit.expected, 6)} = ${fixed(result.mainDamage.expected, 3)}
合计（含擢升） = ${fixed(result.mainDamage.expected, 3)} × ${fixed(result.ascension.multiplier, 6)} = ${fixed(result.total.expected, 3)}`}</Formula>
          )}
          <div className="mt-1 grid grid-cols-3 gap-1 text-[8px]">
            <span className="rounded bg-surface-950/60 px-1 py-0.5 text-surface-300">非暴击 <span className="font-mono text-surface-100">{fmt(result.total.nonCrit)}</span></span>
            <span className="rounded bg-surface-950/60 px-1 py-0.5 text-surface-300">暴击 <span className="font-mono text-surface-100">{fmt(result.total.crit)}</span></span>
            <span className="rounded bg-amber-500/10 px-1 py-0.5 text-amber-200">期望 <span className="font-mono">{fmt(result.total.expected)}</span></span>
          </div>
          {transform && (
            <div className="mt-1 rounded border border-purple-500/20 bg-purple-500/5 px-1.5 py-1 text-[8px] text-purple-100">
              剧变反应伤害（{transform.label}）：<span className="font-mono">{fmt(transform.damage)}</span>，已计入合计；不参与双暴/增伤/防御。
            </div>
          )}
        </Zone>

        <details className="rounded-lg border border-surface-700/40 bg-surface-900/40">
          <summary className="cursor-pointer select-none px-2 py-1 text-[9px] font-medium text-surface-200 marker:content-none">
            条目明细（{result.contributions.length}，含未计入项）
          </summary>
          <div className="border-t border-surface-800/60 p-1.5">
            <ContributionRows items={result.contributions} limit={200} result={result} />
          </div>
        </details>

        {result.skipped?.length > 0 && (
          <details className="rounded-lg border border-surface-700/40 bg-surface-900/40">
            <summary className="flex cursor-pointer select-none items-center gap-1 px-2 py-1 text-[9px] font-medium text-surface-300 marker:content-none">
              <Info className="h-3 w-3 text-surface-500" />未生效条目（{result.skipped.length}）
            </summary>
            <div className="space-y-0.5 border-t border-surface-800/60 p-1.5">
              {result.skipped.map((item, index) => (
                <div key={`${item.entry?.id || index}`} className="flex items-start gap-1.5 rounded bg-surface-950/40 px-1 py-0.5 text-[8px] text-surface-400">
                  <SourceBadge source={item.entry?.source} size={16} />
                  <span className="min-w-0 flex-1">
                    <span className="text-surface-300">{item.entry?.label || '未命名条目'}</span>
                    <span className="ml-1 text-rose-300">未生效：{item.reason}</span>
                    <span className="ml-1 text-surface-500">范围：{scopeSummary(item.entry?.scope)}</span>
                  </span>
                </div>
              ))}
            </div>
          </details>
        )}

        {result.warnings?.length > 0 && (
          <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 px-2 py-1.5">
            <div className="mb-1 flex items-center gap-1 text-[9px] font-medium text-amber-200"><AlertTriangle className="h-3 w-3" />计算提示</div>
            <ul className="space-y-0.5 text-[8px] leading-relaxed text-amber-100/80">
              {result.warnings.map((warning, index) => <li key={index}>· {warning}</li>)}
            </ul>
          </div>
        )}
      </div>
    </div>
  )
}

function resistanceFormula(res) {
  if (res < 0) return `1 - (${fixed(res, 2)}%)/2`
  if (res <= 75) return `1 - ${fixed(res, 2)}%`
  return `1/(1 + 4×${fixed(res, 2)}%)`
}
