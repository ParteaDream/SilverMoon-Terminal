import { Crown, Feather, Flower2, Gem, Hourglass, Lock, UserRound, Wine } from 'lucide-react'
import { useLazyImage } from '../../hooks/useLazyImage'
import { formatMainStat } from '../../utils/artifactStats.mjs'
import artifactMainStats from '../../data/artifact-main-stats.json'

export const SLOT_ICON = { flower: Flower2, plume: Feather, sands: Hourglass, goblet: Wine, circlet: Crown }
export const SLOT_NAME = { flower: '生之花', plume: '死之羽', sands: '时之沙', goblet: '空之杯', circlet: '理之冠' }

const RARITY_CARD = {
  5: 'border-amber-500/30 bg-gradient-to-b from-amber-500/15 via-surface-800/25 to-surface-900/50',
  4: 'border-purple-500/30 bg-gradient-to-b from-purple-500/15 via-surface-800/25 to-surface-900/50',
  3: 'border-sky-500/25 bg-gradient-to-b from-sky-500/10 via-surface-800/25 to-surface-900/50',
  2: 'border-green-500/25 bg-gradient-to-b from-green-500/10 via-surface-800/25 to-surface-900/50',
  1: 'border-surface-600/40 bg-gradient-to-b from-surface-700/25 via-surface-800/25 to-surface-900/50',
}
const RARITY_ART = {
  5: 'border-amber-400/30 bg-amber-500/10',
  4: 'border-purple-400/30 bg-purple-500/10',
  3: 'border-sky-400/25 bg-sky-500/10',
  2: 'border-green-400/25 bg-green-500/10',
  1: 'border-surface-600/40 bg-surface-700/20',
}

export function ArtifactThumb({ artifact, size = 44 }) {
  const Icon = SLOT_ICON[artifact.slotKey] || Gem
  const { ref, src } = useLazyImage(artifact.iconImage || artifact.setImage, size)
  return (
    <div ref={ref} style={{ width: size, height: size }} className="rounded bg-surface-800/80 border border-surface-700/40 flex items-center justify-center overflow-hidden shrink-0">
      {src ? <img src={src} alt="" className="w-full h-full object-contain" draggable={false} /> : <Icon className="w-4 h-4 text-surface-400" />}
    </div>
  )
}

export function OwnerAvatar({ filename, name, size = 20 }) {
  const { ref, src } = useLazyImage(filename, size * 2)
  return (
    <span
      ref={ref}
      title={name ? `装备者：${name}` : '未装备'}
      className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface-800 ring-1 ring-white/10"
      style={{ width: size, height: size }}
    >
      {src
        ? <img src={src} alt="" className="h-full w-full object-cover object-top" draggable={false} />
        : name
          ? <span className="text-[8px] font-semibold text-surface-400">{String(name)[0]}</span>
          : <UserRound className="h-3 w-3 text-surface-500" aria-hidden="true" />}
    </span>
  )
}

/**
 * 结果区的一张圣遗物卡：竖版、像游戏内的圣遗物卡。
 * 副词条用两列网格贴在卡片内，名字与数值不会被拉开；
 * 有效词条（权重 > 0）高亮，装备者用头像 + 名字。
 *
 * 配装建议（理论计算）与实战最佳搭配共用此卡片，
 * 因此两者展示的图片、装备者头像、主副词条与强化信息保持一致。
 */
export function ResultArtifact({ artifact, mainStat, weights = {} }) {
  const Icon = SLOT_ICON[artifact.slotKey] || Gem
  const rarity = Number(artifact.rarity) || 5
  const mainValue = formatMainStat(artifactMainStats, artifact.rarity, artifact.level, artifact.mainStatKey)
  const substats = artifact.substats || []
  const ownerName = artifact.locationName || artifact.location || ''
  const equipped = Boolean(ownerName)
  const pieceName = artifact.pieceName || artifact.setName || '未知圣遗物'
  return (
    <article className={`flex h-full min-h-[300px] w-full max-w-[190px] flex-col justify-self-center overflow-hidden rounded-xl border ${RARITY_CARD[rarity] || RARITY_CARD[1]}`}>
      <div className="flex items-center gap-1 px-2.5 pt-2">
        <Icon className="h-3 w-3 shrink-0 text-surface-400" aria-hidden="true" />
        <span className="truncate text-[9px] font-medium text-surface-400">{SLOT_NAME[artifact.slotKey] || artifact.slotName || '圣遗物'}</span>
        {artifact.lock && <Lock className="h-2.5 w-2.5 shrink-0 text-amber-300" aria-label="已锁定" />}
        <span className="ml-auto shrink-0 font-mono text-[10px] font-semibold text-amber-200 tabular-nums">+{artifact.level}</span>
      </div>

      <div className="mt-1.5 flex justify-center px-2">
        <div className={`flex h-[68px] w-[68px] items-center justify-center overflow-hidden rounded-lg border ${RARITY_ART[rarity] || RARITY_ART[1]}`}>
          <ArtifactThumb artifact={artifact} size={64} />
        </div>
      </div>

      <div className="mt-1.5 px-2 text-center">
        <div className="truncate text-[11px] font-semibold text-surface-100" title={pieceName}>{pieceName}</div>
        <div className="truncate text-[9px] text-surface-500" title={artifact.setName || ''}>{artifact.setName || '未知套装'}</div>
      </div>

      <div className="mx-2 mt-1.5 rounded-lg border border-surface-700/30 bg-surface-900/40 px-2 py-1">
        <div className="flex items-center justify-between gap-1">
          <span className="truncate text-[9px] text-surface-400">{mainStat?.name || artifact.mainStatName || '主词条'}</span>
          <span className="shrink-0 font-mono text-[11px] font-bold text-surface-100 tabular-nums">{mainValue || '—'}</span>
        </div>
      </div>

      <div className="mx-2 mt-1.5 flex-1 space-y-0.5">
        {substats.length > 0 ? substats.map((stat) => {
          const percent = String(stat.key).endsWith('_')
          const rolls = stat.rollCount || stat.rolls?.length || 1
          const effective = Number(weights[stat.key] || 0) > 0
          const valueText = `+${Math.round(Number(stat.value) * 10) / 10}${percent ? '%' : ''}`
          return (
            <div
              key={`${stat.key}-${stat.value}`}
              className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1 rounded px-1 py-0.5 text-[9px] ${effective ? 'bg-green-500/10 font-medium text-green-300' : 'text-surface-400'}`}
              title={stat.rolls?.length
                ? `初始 ${stat.initialValue ?? stat.rolls[0]} · 强化 ${stat.rolls.map((value) => Math.round(value * 10) / 10).join(' / ')}`
                : `${stat.name} ${valueText}`}
            >
              <span className="truncate">{stat.name}</span>
              <span className="shrink-0 font-mono tabular-nums text-surface-200">
                {valueText}
                {rolls > 1 && <span className="ml-0.5 text-[8px] text-amber-300">×{rolls}</span>}
              </span>
            </div>
          )
        }) : <div className="py-1 text-center text-[9px] text-surface-600">无副词条</div>}
      </div>

      {artifact.unactivatedSubstats?.length > 0 && (
        <div
          className="mx-2 mt-1 truncate text-[8px] text-surface-600"
          title={`未激活：${artifact.unactivatedSubstats.map((stat) => `${stat.name} +${Math.round(Number(stat.value) * 10) / 10}${String(stat.key).endsWith('_') ? '%' : ''}`).join(' · ')}`}
        >
          未激活 {artifact.unactivatedSubstats.map((stat) => stat.name).join(' / ')}
        </div>
      )}

      <div className="mt-1.5 flex items-center gap-1.5 border-t border-surface-700/30 px-2.5 py-1.5">
        <OwnerAvatar filename={artifact.locationImage} name={ownerName} size={20} />
        <div className="min-w-0">
          <div className="text-[8px] text-surface-500">装备者</div>
          <div className={`truncate text-[9px] ${equipped ? 'text-surface-200' : 'text-surface-600'}`}>{equipped ? ownerName : '未装备'}</div>
        </div>
      </div>
    </article>
  )
}
