import { useMemo } from 'react'
import {
  Activity, ArrowRight, Award, Clock, Compass, Droplets, MapPin,
  Shield, ShieldCheck, Swords, TrendingUp, Users,
} from 'lucide-react'
import {
  Badge, CHEST_META, EmptyHint, OCULUS_META, PaneCard, ProgressBar, StatTile, formatDuration,
} from './worldtreeShared'
import { averageRegionPercent, buildExploreRegions } from '../../utils/worldtreeExplore'

function fmtInt(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n.toLocaleString('zh-CN') : '—'
}

function QuickCard({ icon: Icon, title, action, children }) {
  return (
    <PaneCard
      icon={Icon}
      title={title}
      action={action}
      className="flex-1 basis-[260px] min-w-[240px] flex flex-col"
      bodyClassName="p-3.5 flex-1 flex flex-col"
    >
      {children}
    </PaneCard>
  )
}

function QuickRow({ label, value, sub, tone = 'text-surface-100' }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-surface-700/30 bg-surface-800/30 px-2.5 py-1.5">
      <span className="text-[10px] text-surface-500 w-20 shrink-0">{label}</span>
      <span className={`text-[13px] font-semibold tabular-nums truncate ${tone}`}>{value}</span>
      {sub && <span className="ml-auto text-[9px] text-surface-500 truncate">{sub}</span>}
    </div>
  )
}

/**
 * 概览：账号关键指标 + 便笺 / 探索 / 挑战的速览入口。
 * 宽窗下三张速览卡并排，窄窗自动换行。
 */
export default function OverviewPanel({
  stats = {}, daily, abyss, worlds = [], worldDisplay = [], rcDetail = [], hardChallengeDetail = [],
  onNavigate, contentWidth = 0, achievementCount = null,
}) {
  const regions = useMemo(() => buildExploreRegions({ worlds, worldDisplay }), [worlds, worldDisplay])
  const avgExplore = averageRegionPercent(regions)
  const fullRegions = regions.filter((region) => region.pct >= 100).length
  const chestTotal = CHEST_META.reduce((sum, chest) => sum + (Number(stats[chest.k]) || 0), 0)
  const oculusTotal = OCULUS_META.reduce((sum, oculus) => sum + (Number(stats[oculus.k]) || 0), 0)
  const weakestRegions = useMemo(
    () => [...regions].sort((a, b) => a.pct - b.pct).slice(0, 3),
    [regions],
  )

  const rcStat = rcDetail?.[0]?.stat || {}
  const maxRound = rcStat.max_round_id
  const tarot = rcStat.tarot_finished_cnt
  const hcSeason = hardChallengeDetail?.[0]
  const hcDifficulty = hcSeason?.single?.best?.difficulty || stats.hard_challenge?.difficulty
  const hcName = hcSeason?.schedule?.name || stats.hard_challenge?.name
  const abyssStars = abyss?.total_star
  const abyssBattles = abyss?.total_battle_times
  const expeditionDone = (daily?.expeditions || []).filter((item) => item.status === 'Finished').length
  const resinFull = daily && Number(daily.current_resin) >= Number(daily.max_resin)
  const resinPct = daily && Number(daily.max_resin) > 0
    ? (Number(daily.current_resin) / Number(daily.max_resin)) * 100
    : 0

  const kpis = [
    {
      icon: Users, label: '角色', value: fmtInt(stats.avatar_number),
      sub: stats.full_fetter_avatar_num != null ? `满好感 ${fmtInt(stats.full_fetter_avatar_num)}` : '已拥有',
      tone: 'text-blue-300', iconBg: 'bg-blue-500/10',
    },
    {
      icon: Award, label: '成就',
      // GOOD 快照按「已完成阶段」统计，比扫码接口的 achievement_number 更完整；有快照时以快照为准
      value: fmtInt(achievementCount ?? stats.achievement_number),
      sub: achievementCount != null ? 'GOOD 快照' : '累计达成',
      tone: 'text-amber-300', iconBg: 'bg-amber-500/10',
    },
    {
      icon: Swords, label: '深境螺旋', value: stats.spiral_abyss || '—',
      sub: abyssStars != null ? `${fmtInt(abyssStars)} 星` : '本期最深', tone: 'text-purple-300', iconBg: 'bg-purple-500/10',
    },
    {
      icon: Shield, label: '幻想真境剧诗', value: maxRound ? `第${maxRound}幕` : '—',
      sub: tarot != null ? `圣牌 ${fmtInt(tarot)}` : '演出进度', tone: 'text-cyan-300', iconBg: 'bg-cyan-500/10',
    },
    {
      icon: ShieldCheck, label: '幽境危战', value: hcDifficulty ? `难度${hcDifficulty}` : '—',
      sub: hcName || '本期', tone: 'text-red-300', iconBg: 'bg-red-500/10',
    },
    {
      icon: Activity, label: '活跃天数', value: stats.active_day_number != null ? `${fmtInt(stats.active_day_number)}天` : '—',
      sub: '累计活跃', tone: 'text-pink-300', iconBg: 'bg-pink-500/10',
    },
  ]

  return (
    <div className="space-y-2.5">
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${contentWidth >= 980 ? 6 : 3}, minmax(0, 1fr))` }}>
        {kpis.map((kpi) => <StatTile key={kpi.label} {...kpi} />)}
      </div>

      <div className="flex flex-wrap items-stretch gap-2.5">
        <QuickCard
          icon={Clock}
          title="今日便笺"
          action={onNavigate && (
            <button type="button" onClick={() => onNavigate('daily')}
              className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] text-surface-400 hover:text-green-300 hover:bg-green-500/10 transition-colors">
              打开便笺<ArrowRight className="w-3 h-3" aria-hidden="true" />
            </button>
          )}
        >
          {daily ? (
            <>
              <div className="flex items-end justify-between gap-2">
                <div className="flex items-baseline gap-1">
                  <Droplets className="w-4 h-4 text-blue-300 self-center mr-0.5" aria-hidden="true" />
                  <span className="text-[26px] leading-none font-bold text-blue-300 tabular-nums">{fmtInt(daily.current_resin)}</span>
                  <span className="text-[11px] text-surface-500">/{fmtInt(daily.max_resin)}</span>
                </div>
                <span className={`text-[10px] ${resinFull ? 'text-green-400' : 'text-surface-500'}`}>
                  {resinFull ? '已回满' : `${formatDuration(daily.resin_recovery_time)}后回满`}
                </span>
              </div>
              <ProgressBar value={resinPct} tone="bg-gradient-to-r from-blue-500 to-sky-400" className="mt-2" height="h-1.5" />
              <div className="mt-3 grid grid-cols-3 gap-1.5">
                <div className="rounded-lg border border-surface-700/30 bg-surface-800/30 px-2 py-1.5">
                  <div className="text-[9px] text-surface-500">每日委托</div>
                  <div className="text-[13px] font-semibold text-surface-100 tabular-nums">
                    {fmtInt(daily.finished_task_num)}/{fmtInt(daily.total_task_num)}
                  </div>
                </div>
                <div className="rounded-lg border border-surface-700/30 bg-surface-800/30 px-2 py-1.5">
                  <div className="text-[9px] text-surface-500">周本减半</div>
                  <div className="text-[13px] font-semibold text-amber-300 tabular-nums">
                    {fmtInt(daily.remain_resin_discount_num)}/{fmtInt(daily.resin_discount_num_limit)}
                  </div>
                </div>
                <div className="rounded-lg border border-surface-700/30 bg-surface-800/30 px-2 py-1.5">
                  <div className="text-[9px] text-surface-500">洞天宝钱</div>
                  <div className="text-[13px] font-semibold text-amber-300 tabular-nums">{fmtInt(daily.current_home_coin)}</div>
                </div>
              </div>
              <div className="mt-auto pt-2 text-[10px] text-surface-500">
                探索派遣 <span className="text-surface-300">{expeditionDone}/{daily.expeditions?.length || 0}</span> 已完成
              </div>
            </>
          ) : (
            <EmptyHint icon={Clock}>扫码登录后可查看树脂、委托与派遣</EmptyHint>
          )}
        </QuickCard>

        <QuickCard
          icon={MapPin}
          title="探索进度"
          action={onNavigate && (
            <button type="button" onClick={() => onNavigate('explore')}
              className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] text-surface-400 hover:text-green-300 hover:bg-green-500/10 transition-colors">
              查看探索<ArrowRight className="w-3 h-3" aria-hidden="true" />
            </button>
          )}
        >
          {regions.length ? (
            <>
              <div className="flex items-end justify-between gap-2">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-[26px] leading-none font-bold text-green-300 tabular-nums">{avgExplore}%</span>
                  <span className="text-[10px] text-surface-500">地区平均</span>
                </div>
                <span className="text-[10px] text-surface-500">已满 {fullRegions}/{regions.length}</span>
              </div>
              <ProgressBar value={avgExplore} tone="bg-gradient-to-r from-green-500 to-emerald-300" className="mt-2" height="h-1.5" />
              <div className="mt-3 space-y-1.5">
                {weakestRegions.map((region) => (
                  <div key={region.parent.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 text-[10px]">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="w-12 shrink-0 truncate text-surface-400">{region.parent.name}</span>
                      <ProgressBar value={region.pct} tone={region.pct >= 100 ? 'bg-green-400' : 'bg-green-500/60'} height="h-1" />
                    </div>
                    <span className={`font-mono tabular-nums ${region.pct >= 100 ? 'text-green-300' : 'text-surface-300'}`}>{region.pct}%</span>
                  </div>
                ))}
              </div>
              <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-2 text-[9px] text-surface-500">
                <span>宝箱 <span className="text-surface-300 tabular-nums">{fmtInt(chestTotal)}</span></span>
                <span>神瞳 <span className="text-surface-300 tabular-nums">{fmtInt(oculusTotal)}</span></span>
              </div>
            </>
          ) : (
            <EmptyHint icon={MapPin}>地区探索信息将在下次登录爬取后显示</EmptyHint>
          )}
        </QuickCard>

        <QuickCard
          icon={TrendingUp}
          title="挑战速览"
          action={onNavigate && (
            <button type="button" onClick={() => onNavigate('challenge')}
              className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] text-surface-400 hover:text-green-300 hover:bg-green-500/10 transition-colors">
              查看挑战<ArrowRight className="w-3 h-3" aria-hidden="true" />
            </button>
          )}
        >
          <div className="space-y-1.5">
            <QuickRow
              label="深境螺旋"
              value={stats.spiral_abyss || '—'}
              sub={abyssStars != null ? `${fmtInt(abyssStars)} 星${abyssBattles != null ? ` · ${fmtInt(abyssBattles)} 战` : ''}` : '本期'}
              tone="text-purple-300"
            />
            <QuickRow
              label="幻想真境剧诗"
              value={maxRound ? `第${maxRound}幕` : '—'}
              sub={tarot != null ? `圣牌 ${fmtInt(tarot)}` : ''}
              tone="text-cyan-300"
            />
            <QuickRow
              label="幽境危战"
              value={hcDifficulty ? `难度${hcDifficulty}` : '—'}
              sub={hcName || ''}
              tone="text-red-300"
            />
          </div>
          <div className="mt-auto pt-2">
            <Badge tone="bg-surface-800/50 text-surface-500 border-surface-700/40">
              <Compass className="w-3 h-3" aria-hidden="true" />
              深渊 / 剧诗 / 危战
            </Badge>
          </div>
        </QuickCard>
      </div>
    </div>
  )
}
