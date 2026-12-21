import { useState } from 'react'
import {
  Award, Eye, Shield, ShieldCheck, Star, Swords, Trophy,
} from 'lucide-react'
import {
  Avatar, Badge, Chevron, EC, EmptyHint, PaneCard, fmtNumber,
} from './worldtreeShared'

function unixDate(value) {
  if (!value) return null
  const date = new Date(Number(value) * 1000)
  return Number.isNaN(date.getTime()) ? null : date
}

function scheduleDate(schedule) {
  if (!schedule?.year) return null
  return new Date(schedule.year, (schedule.month || 1) - 1, schedule.day || 1)
}

function shortDate(date) {
  return date ? `${date.getMonth() + 1}/${date.getDate()}` : ''
}

function dateRange(start, end) {
  if (!start || !end) return ''
  return `${shortDate(start)} ~ ${shortDate(end)}`
}

function starText(stars, maxStars) {
  const filled = Math.max(0, Number(stars) || 0)
  const empty = Math.max(0, (Number(maxStars) || 0) - filled)
  return `${'★'.repeat(filled)}${'☆'.repeat(empty)}`
}

function StatChip({ label, value, tone = 'text-surface-100' }) {
  return (
    <div className="rounded-lg border border-surface-700/30 bg-surface-800/30 px-2.5 py-1.5 min-w-[92px]">
      <div className="text-[8px] text-surface-500">{label}</div>
      <div className={`text-[14px] leading-tight font-bold tabular-nums ${tone}`}>{value}</div>
    </div>
  )
}

function ChallengeStat({ icon: Icon, label, value, sub, tone = 'text-surface-100' }) {
  return (
    <div className="min-w-0 rounded-xl border border-surface-700/40 bg-surface-800/30 px-2.5 py-2">
      <div className="flex items-center gap-1 text-[9px] text-surface-500">
        <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span className="truncate">{label}</span>
      </div>
      <div className={`mt-0.5 truncate text-[17px] leading-tight font-bold tabular-nums ${tone}`}>{value ?? '—'}</div>
      {sub && <div className="truncate text-[9px] text-surface-500">{sub}</div>}
    </div>
  )
}

function RankRow({ label, rank, charDBMap }) {
  const entry = rank?.[0]
  if (!entry) return null
  const name = charDBMap?.[entry.avatar_id]?.name_zh || String(entry.avatar_id || '')
  return (
    <div className="min-w-0 rounded-lg border border-surface-700/30 bg-surface-800/30 px-2 py-1.5">
      <div className="flex items-center gap-1.5 text-[9px]">
        <span className="truncate text-surface-500">{label}</span>
        <span className="ml-auto shrink-0 font-mono text-surface-400 tabular-nums">{fmtNumber(entry.value)}</span>
      </div>
      <div className="mt-0.5 flex items-center gap-1.5">
        <Avatar src={entry.avatar_icon} name={name} size={18} />
        <span className="min-w-0 flex-1 truncate text-[10px] text-surface-200">{name}</span>
      </div>
    </div>
  )
}

function LevelCard({ level, charDBMap }) {
  const stars = Number(level.star ?? level.stars) || 0
  const maxStars = Number(level.max_star ?? level.max_stars) || 0
  return (
    <div className="rounded-lg border border-surface-700/30 bg-surface-800/40 px-2 py-1.5 min-w-0">
      <div className="flex items-center justify-between gap-1 text-[10px]">
        <span className="text-surface-400">第{level.index}间</span>
        <span className="text-amber-300 tracking-tight">{starText(stars, maxStars)}</span>
      </div>
      <div className="mt-1.5 space-y-1.5">
        {(level.battles || []).map((battle, index) => (
          <div key={index}>
            <div className="text-[8px] text-surface-500">{index === 0 ? '上半' : '下半'}</div>
            <div className="mt-0.5 flex flex-wrap gap-1">
              {(battle.avatars || []).map((avatar, avatarIndex) => (
                <div key={avatarIndex} className="relative">
                  <Avatar src={avatar.icon} name={charDBMap?.[avatar.avatar_id]?.name_zh} size={24} />
                  <span className="absolute -bottom-1 -right-0.5 rounded bg-surface-900/90 px-0.5 text-[6px] leading-tight text-surface-400 ring-1 ring-surface-700/50">
                    {avatar.level}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function FloorCard({ floor, defaultOpen, charDBMap }) {
  const [open, setOpen] = useState(defaultOpen !== false)
  const stars = Number(floor.star) || (floor.levels || []).reduce((sum, level) => sum + (Number(level.star ?? level.stars) || 0), 0)
  const maxStars = Number(floor.max_star) || (floor.levels || []).reduce((sum, level) => sum + (Number(level.max_star ?? level.max_stars) || 0), 0)
  return (
    <div className="rounded-lg border border-surface-700/30 bg-surface-800/20 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-2.5 py-2 text-left transition-colors hover:bg-surface-800/60"
      >
        <Chevron open={open} />
        <span className="text-[11px] font-semibold text-surface-200">第{floor.index}层</span>
        <span className="ml-auto font-mono text-[10px] text-amber-300 tabular-nums">{stars}/{maxStars}</span>
      </button>
      {open && (
        <div className="px-2.5 pb-2.5">
          <div className="grid gap-1.5 grid-cols-[repeat(auto-fit,minmax(130px,1fr))]">
            {(floor.levels || []).map((level, index) => (
              <LevelCard key={level.index ?? index} level={level} charDBMap={charDBMap} />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function SpiralCard({ spiral, charDBMap }) {
  if (!spiral) {
    return (
      <PaneCard icon={Swords} title="深境螺旋" className="flex-[2_1_440px] min-w-[300px]">
        <EmptyHint icon={Swords}>本期暂无深渊数据</EmptyHint>
      </PaneCard>
    )
  }
  const start = unixDate(spiral.start_time)
  const end = unixDate(spiral.end_time)
  const floors = spiral.floors || []
  const maxFloorIndex = floors.reduce((max, floor) => Math.max(max, Number(floor.index) || 0), 0)
  const ranks = [
    ['最多击破', spiral.defeat_rank],
    ['最强一击', spiral.damage_rank],
    ['最多承伤', spiral.take_damage_rank],
    ['E技能', spiral.normal_skill_rank],
    ['Q爆发', spiral.energy_skill_rank],
  ].filter(([, rank]) => rank?.[0])

  return (
    <PaneCard
      icon={Swords}
      title="深境螺旋"
      subtitle={dateRange(start, end)}
      action={<Badge tone="bg-purple-500/10 text-purple-300 border-purple-500/20">{maxFloorIndex ? `第 ${maxFloorIndex} 层` : '本期'}</Badge>}
      className="flex-[2_1_440px] min-w-[300px]"
    >
      <div className="flex flex-wrap gap-1.5">
        <StatChip label="最深" value={spiral.max_floor || '—'} tone="text-purple-300" />
        <StatChip label="星数" value={`${fmtNumber(spiral.total_star)} ★`} tone="text-amber-300" />
        <StatChip label="战斗" value={`${fmtNumber(spiral.total_battle_times)} 次`} />
      </div>

      {ranks.length > 0 && (
        <div className="mt-3 grid gap-1.5 grid-cols-[repeat(auto-fit,minmax(190px,1fr))]">
          {ranks.map(([label, rank]) => <RankRow key={label} label={label} rank={rank} charDBMap={charDBMap} />)}
        </div>
      )}

      {floors.length > 0 ? (
        <div className="mt-3 grid gap-2 grid-cols-[repeat(auto-fit,minmax(300px,1fr))]">
          {floors.map((floor) => (
            <FloorCard key={floor.index} floor={floor} charDBMap={charDBMap} defaultOpen={Number(floor.index) >= 11} />
          ))}
        </div>
      ) : (
        <div className="mt-3 text-[10px] text-surface-600">本期尚未挑战深渊楼层</div>
      )}
    </PaneCard>
  )
}

function RoleCombatCard({ rc }) {
  const stat = rc?.stat || {}
  const start = scheduleDate(rc?.schedule?.start_date_time)
  const end = scheduleDate(rc?.schedule?.end_date_time)
  const medalRounds = stat.get_medal_round_list || []
  const medalDone = medalRounds.reduce((sum, value) => sum + (Number(value) || 0), 0)

  if (!stat.max_round_id) {
    return (
      <PaneCard icon={Shield} title="幻想真境剧诗">
        <EmptyHint icon={Shield}>本期暂无剧诗数据</EmptyHint>
      </PaneCard>
    )
  }

  const items = [
    { label: '演出', value: stat.max_round_id, tone: 'text-purple-300' },
    { label: '圣牌', value: stat.tarot_finished_cnt, tone: 'text-amber-300' },
    { label: '星章', value: `${medalDone}/${medalRounds.length}`, tone: 'text-green-300' },
    { label: '幻剧之花', value: stat.coin_num, tone: 'text-surface-100' },
    { label: '声援', value: stat.avatar_bonus_num, tone: 'text-surface-100' },
    { label: '助演', value: stat.rent_cnt, tone: 'text-surface-100' },
  ]

  return (
    <PaneCard icon={Shield} title="幻想真境剧诗" subtitle={dateRange(start, end)}>
      <div className="grid gap-1.5 grid-cols-[repeat(auto-fit,minmax(76px,1fr))]">
        {items.map((item) => (
          <div key={item.label} className="rounded-lg border border-surface-700/30 bg-surface-800/30 px-2 py-1.5 text-center min-w-0">
            <div className={`text-[15px] leading-tight font-bold tabular-nums ${item.tone}`}>{item.value ?? '—'}</div>
            <div className="mt-0.5 truncate text-[8px] text-surface-500">{item.label}</div>
          </div>
        ))}
      </div>
      {medalRounds.length > 0 && (
        <div className="mt-2">
          <div className="flex items-center justify-between text-[9px] text-surface-500">
            <span className="inline-flex items-center gap-1"><Star className="w-3 h-3 text-amber-300" aria-hidden="true" />星章进度</span>
            <span className="font-mono tabular-nums">{medalDone}/{medalRounds.length}</span>
          </div>
          <div className="mt-1 flex gap-0.5">
            {medalRounds.map((value, index) => (
              <span key={index} className={`h-1 flex-1 rounded-full ${Number(value) > 0 ? 'bg-amber-400' : 'bg-surface-700'}`} />
            ))}
          </div>
        </div>
      )}
    </PaneCard>
  )
}

function bestAvatarInfo(challenge, type, blings) {
  const best = (challenge?.best_avatar || []).find((item) => item.type === type)
  if (!best) return null
  const bling = blings.find((item) => item.avatar_id === best.avatar_id)
  return {
    name: bling?.name || '',
    dps: best.dps,
    side_icon: best.side_icon,
    avatar_id: best.avatar_id,
  }
}

function BestRow({ label, data, charDBMap }) {
  if (!data) return null
  const name = data.name || charDBMap?.[data.avatar_id]?.name_zh || '—'
  return (
    <div className="flex items-center gap-1.5 min-w-0">
      <span className="w-6 shrink-0 text-[8px] text-surface-500">{label}</span>
      <Avatar src={data.side_icon} name={name} size={16} />
      <span className="min-w-0 flex-1 truncate text-[9px] text-surface-300">{name}</span>
      <span className="shrink-0 text-[9px] font-mono text-surface-500 tabular-nums">{fmtNumber(data.dps)}</span>
    </div>
  )
}

function HardChallengeCard({ hc, hcDetail, hcRaw, charDBMap, seasonIndex = 0 }) {
  const season = hcDetail?.[seasonIndex]
  const seasonName = season?.schedule?.name || hcRaw?.name || hc?.name || ''
  const difficulty = season?.single?.best?.difficulty || hcRaw?.difficulty || hc?.difficulty || '?'
  const seconds = season?.single?.best?.second
  const challenges = season?.single?.challenge || []
  const blings = season?.blings || []
  const [showBlings, setShowBlings] = useState(false)
  const start = scheduleDate(season?.schedule?.start_date_time)
  const end = scheduleDate(season?.schedule?.end_date_time)

  if (!season) {
    return (
      <PaneCard icon={ShieldCheck} title="幽境危战">
        <EmptyHint icon={ShieldCheck}>{seasonName ? `难度${difficulty} · ${seasonName}` : '本期暂无危战数据'}</EmptyHint>
      </PaneCard>
    )
  }

  return (
    <PaneCard
      icon={ShieldCheck}
      title="幽境危战"
      subtitle={dateRange(start, end)}
      action={<Badge tone="bg-red-500/10 text-red-300 border-red-500/20">难度{difficulty}</Badge>}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px]">
        <span className="min-w-0 flex-1 truncate text-surface-300">{seasonName || '本期危战'}</span>
        {seconds != null && <span className="shrink-0 text-surface-500">最佳 <span className="font-mono text-surface-200 tabular-nums">{seconds}s</span></span>}
      </div>

      {challenges.length > 0 ? (
        <div className="mt-2 grid gap-1.5 grid-cols-[repeat(auto-fit,minmax(220px,1fr))]">
          {challenges.map((challenge, index) => (
            <div key={index} className="rounded-lg border border-surface-700/30 bg-surface-800/30 px-2 py-1.5 min-w-0">
              <div className="flex items-center gap-1.5">
                {challenge.monster?.icon && (
                  <img src={challenge.monster.icon} alt="" className="h-6 w-6 rounded object-contain shrink-0" loading="lazy" />
                )}
                <span className="min-w-0 flex-1 truncate text-[11px] text-surface-200">{challenge.name}</span>
                <span className="shrink-0 text-[9px] font-mono text-surface-500 tabular-nums">{challenge.second}s</span>
              </div>
              <div className="mt-1 space-y-0.5">
                <BestRow label="最强" data={bestAvatarInfo(challenge, 1, blings)} charDBMap={charDBMap} />
                <BestRow label="总伤" data={bestAvatarInfo(challenge, 2, blings)} charDBMap={charDBMap} />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-2 text-[10px] text-surface-600">本季暂无挑战详情</div>
      )}

      {blings.length > 0 && (
        <>
          <button
            type="button"
            onClick={() => setShowBlings((value) => !value)}
            aria-expanded={showBlings}
            className="mt-2 flex w-full items-center justify-center gap-1 rounded-lg border border-surface-700/30 bg-surface-800/30 px-2 py-1.5 text-[9px] text-surface-400 transition-colors hover:bg-surface-700/40 hover:text-surface-200"
          >
            <Eye className="w-3 h-3" aria-hidden="true" />
            辉光角色（{blings.length} 位）
            <Chevron open={showBlings} />
          </button>
          {showBlings && (
            <div className="mt-1.5 grid gap-1.5 grid-cols-[repeat(auto-fit,minmax(60px,1fr))]">
              {blings.map((bling, index) => (
                <div key={bling.avatar_id ?? index} className="rounded-lg border border-surface-700/30 bg-surface-800/30 px-1 py-1.5 text-center min-w-0">
                  <Avatar src={bling.side_icon} name={bling.name} size={26} className="mx-auto" />
                  <div className={`mt-0.5 truncate text-[8px] ${EC[bling.element] || 'text-surface-400'}`}>{bling.name}</div>
                  <div className="text-[7px] text-amber-300">{'★'.repeat(Number(bling.rarity) || 0)}</div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </PaneCard>
  )
}

/**
 * 挑战：期次切换 + 关键指标 + 深渊主卡 + 剧诗 / 危战侧栏。
 * 宽窗下深渊占 2/3，剧诗与危战并排在右侧；窄窗自动堆叠。
 */
export default function ChallengePanel({
  abyss, abyssPrev, rcDetail = [], hardChallengeDetail = [], stats = {}, charDBMap = {},
}) {
  const [period, setPeriod] = useState('current')
  const currentRc = rcDetail?.[0]
  const previousRc = rcDetail?.[1]
  const previousHc = hardChallengeDetail?.[1]
  const hasPrevious = Boolean(abyssPrev?.floors?.length || previousRc || previousHc)
  const spiral = period === 'current' ? abyss : abyssPrev
  const rc = period === 'current' ? currentRc : previousRc
  const hcRaw = stats?.hard_challenge || {}
  const hcDetail = hardChallengeDetail
  const seasonIndex = period === 'current' ? 0 : 1
  const rcStat = rc?.stat || {}
  const hcSeason = hardChallengeDetail?.[seasonIndex]
  const hcDifficulty = hcSeason?.single?.best?.difficulty || (period === 'current' ? hcRaw.difficulty : null)
  const hcSeconds = hcSeason?.single?.best?.second

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-0.5 rounded-lg border border-surface-700/40 bg-surface-800/60 p-0.5">
          {[['current', '本期'], ['previous', '上期']].map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setPeriod(key)}
              aria-pressed={period === key}
              className={`rounded-md px-2.5 py-1 text-[10px] transition-colors ${period === key ? 'bg-surface-700 text-white shadow-sm' : 'text-surface-400 hover:bg-surface-700/50 hover:text-surface-200'}`}
            >
              {label}
            </button>
          ))}
        </div>
        {period === 'previous' && !hasPrevious && (
          <span className="text-[10px] text-amber-400">暂无上期数据（需重新扫码登录爬取）</span>
        )}
      </div>

      <div className="grid gap-2 grid-cols-[repeat(auto-fit,minmax(120px,1fr))]">
        <ChallengeStat icon={Swords} label="深渊最深" value={spiral?.max_floor || '—'} sub="深境螺旋" tone="text-purple-300" />
        <ChallengeStat icon={Award} label="深渊星数" value={spiral?.total_star != null ? `${fmtNumber(spiral.total_star)}` : '—'} sub="本期获得" tone="text-amber-300" />
        <ChallengeStat icon={Trophy} label="剧诗演出" value={rcStat.max_round_id ? `第${rcStat.max_round_id}幕` : '—'} sub={rcStat.tarot_finished_cnt != null ? `圣牌 ${fmtNumber(rcStat.tarot_finished_cnt)}` : '幻想真境剧诗'} tone="text-cyan-300" />
        <ChallengeStat icon={ShieldCheck} label="危战难度" value={hcDifficulty ? `难度${hcDifficulty}` : '—'} sub={hcSeconds != null ? `最佳 ${hcSeconds}s` : '幽境危战'} tone="text-red-300" />
      </div>

      {period === 'previous' && !hasPrevious ? (
        <PaneCard>
          <EmptyHint icon={Swords}>没有上期挑战数据。重新扫码登录后会保存上一期深渊 / 剧诗 / 危战。</EmptyHint>
        </PaneCard>
      ) : (
        <div className="flex flex-wrap items-start gap-2.5">
          <SpiralCard spiral={spiral} charDBMap={charDBMap} />
          <div className="flex-[1_1_300px] min-w-[260px] space-y-2.5">
            <RoleCombatCard rc={rc} />
            <HardChallengeCard
              hc={hcRaw}
              hcDetail={hcDetail}
              hcRaw={hcRaw}
              charDBMap={charDBMap}
              seasonIndex={seasonIndex}
            />
          </div>
        </div>
      )}
    </div>
  )
}
