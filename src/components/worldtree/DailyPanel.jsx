import { useState } from 'react'
import {
  AlertTriangle, ClipboardCheck, Clock, Coins, Compass, Droplets, RefreshCw, Sparkles, Swords, Timer,
} from 'lucide-react'
import {
  Avatar, Badge, DoneMark, EmptyHint, PaneCard, ProgressBar, formatDuration, fmtNumber,
} from './worldtreeShared'

function ResourceCard({
  icon: Icon, label, current, max, recovery, tone, iconBg, bar, glow,
}) {
  const value = Number(current) || 0
  const limit = Number(max) || 0
  const pct = limit > 0 ? Math.min(100, (value / limit) * 100) : 0
  const full = limit > 0 && value >= limit
  return (
    <div className={`rounded-xl border border-surface-700/40 bg-gradient-to-br ${glow} to-transparent px-3.5 py-3`}>
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-surface-300">
          <span className={`flex h-6 w-6 items-center justify-center rounded-lg ${iconBg}`}>
            <Icon className={`h-3.5 w-3.5 ${tone}`} aria-hidden="true" />
          </span>
          {label}
        </span>
        <span className={`text-[9px] ${full ? 'text-green-400' : 'text-surface-500'}`}>{recovery}</span>
      </div>
      <div className="mt-2 flex items-baseline gap-1">
        <span className={`text-[30px] leading-none font-bold tabular-nums ${tone}`}>{fmtNumber(value)}</span>
        <span className="text-[11px] text-surface-500">/ {fmtNumber(limit)}</span>
        {full && <span className="ml-auto text-[9px] text-green-400">已回满</span>}
      </div>
      <ProgressBar value={pct} tone={bar} className="mt-2.5" height="h-2" />
    </div>
  )
}

function MiniStat({ icon: Icon, label, value, sub, tone = 'text-surface-100', iconBg = 'bg-surface-700/40' }) {
  return (
    <div className="flex items-center gap-2.5 rounded-xl border border-surface-700/40 bg-surface-800/30 px-3 py-2.5 min-w-0">
      <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${iconBg}`}>
        <Icon className="h-4 w-4 text-surface-300" aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <div className="text-[9px] text-surface-500">{label}</div>
        <div className={`text-[15px] leading-tight font-bold tabular-nums ${tone}`}>{value}</div>
        {sub && <div className="truncate text-[9px] text-surface-500">{sub}</div>}
      </div>
    </div>
  )
}

function ExpeditionItem({ expedition }) {
  const finished = expedition.status === 'Finished'
  return (
    <div className="flex items-center gap-2 rounded-lg border border-surface-700/30 bg-surface-800/30 px-2 py-1.5 min-w-0">
      <Avatar src={expedition.avatar_side_icon} name="" size={28} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1 text-[10px] text-surface-200">
          <span>{finished ? '已完成' : '进行中'}</span>
        </div>
        <div className="truncate text-[9px] text-surface-500">
          {finished ? '奖励可领取' : `剩余 ${formatDuration(expedition.remained_time)}`}
        </div>
      </div>
      {finished && <DoneMark />}
    </div>
  )
}

/**
 * 便笺：树脂 / 宝钱大卡 + 委托、周本、质变仪小卡 + 派遣明细。
 * 宽窗下资源卡两列、小卡三列、派遣一行铺满；窄窗自动堆叠。
 */
export default function DailyPanel({ daily, recordedAt, syncError, onRefresh, onRelogin }) {
  const [refreshing, setRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState('')
  const recordedText = recordedAt
    ? new Date(recordedAt).toLocaleString('zh-CN', {
      month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
    })
    : null
  const errorText = refreshError || syncError || ''

  const handleRefresh = async () => {
    if (!onRefresh || refreshing) return
    setRefreshing(true)
    setRefreshError('')
    try {
      const result = await onRefresh()
      if (result?.ok === false) setRefreshError(result.error || '刷新失败，请稍后再试')
    } catch (e) {
      setRefreshError(e?.message || '刷新失败，请稍后再试')
    } finally {
      setRefreshing(false)
    }
  }

  const errorBanner = errorText ? (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/25 bg-amber-500/5 px-2.5 py-1.5 text-[9px] text-amber-300">
      <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        自动同步失败：{errorText}。当前显示的是按快照恢复速度推算的值。
      </span>
      {syncError && onRelogin && (
        <button
          type="button"
          onClick={onRelogin}
          className="shrink-0 rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[9px] text-amber-200 transition-colors hover:bg-amber-500/20"
        >
          重新登录
        </button>
      )}
    </div>
  ) : null

  const header = (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <Clock className="h-3.5 w-3.5 text-surface-400" aria-hidden="true" />
        <h3 className="text-[12px] font-medium text-surface-200">实时便笺</h3>
        <span className="text-[9px] text-surface-500">
          每 60 秒自动同步{recordedText ? ` · 数据时刻 ${recordedText}` : ''}
        </span>
      </div>
      {onRefresh && (
        <button
          type="button"
          onClick={handleRefresh}
          disabled={refreshing}
          aria-label="立即刷新便笺"
          className="ml-auto inline-flex items-center gap-1 rounded-lg border border-surface-700/40 bg-surface-800/50 px-2 py-1 text-[10px] text-surface-400 transition-colors hover:bg-surface-700/50 hover:text-surface-200 disabled:opacity-50"
        >
          <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
          {refreshing ? '刷新中' : '刷新'}
        </button>
      )}
    </div>
  )

  if (!daily) {
    return (
      <div className="space-y-2.5">
        {header}
        {errorBanner}
        <PaneCard>
          <EmptyHint icon={Clock}>暂无便笺数据。扫码登录后会显示树脂、委托、派遣等实时信息。</EmptyHint>
        </PaneCard>
      </div>
    )
  }

  const expeditions = daily.expeditions || []
  const expeditionDone = expeditions.filter((item) => item.status === 'Finished').length
  const resinFull = Number(daily.current_resin) >= Number(daily.max_resin)
  const homeCoinFull = Number(daily.current_home_coin) >= Number(daily.max_home_coin)
  const taskDone = Number(daily.finished_task_num) >= Number(daily.total_task_num)
  const transformer = daily.transformer
  const transformerReady = Boolean(transformer?.recovery_time?.reached)
  const transformerSeconds = transformer?.recovery_time
    ? (Number(transformer.recovery_time.Day) || 0) * 86400
      + (Number(transformer.recovery_time.Hour) || 0) * 3600
      + (Number(transformer.recovery_time.Minute) || 0) * 60
      + (Number(transformer.recovery_time.Second) || 0)
    : 0

  return (
    <div className="space-y-2.5">
      {header}
      {errorBanner}

      <div className="grid gap-2 grid-cols-[repeat(auto-fit,minmax(260px,1fr))]">
        <ResourceCard
          icon={Droplets}
          label="原粹树脂"
          current={daily.current_resin}
          max={daily.max_resin}
          recovery={resinFull ? '已回满' : `${formatDuration(daily.resin_recovery_time)}后回满`}
          tone="text-blue-300"
          iconBg="bg-blue-500/10"
          bar="bg-gradient-to-r from-blue-500 to-sky-400"
          glow="from-blue-500/10"
        />
        <ResourceCard
          icon={Coins}
          label="洞天宝钱"
          current={daily.current_home_coin}
          max={daily.max_home_coin}
          recovery={homeCoinFull ? '已回满' : `${formatDuration(daily.home_coin_recovery_time)}后回满`}
          tone="text-amber-300"
          iconBg="bg-amber-500/10"
          bar="bg-gradient-to-r from-amber-500 to-yellow-400"
          glow="from-amber-500/10"
        />
      </div>

      <div className="grid gap-2 grid-cols-[repeat(auto-fit,minmax(170px,1fr))]">
        <MiniStat
          icon={ClipboardCheck}
          label="每日委托"
          value={`${fmtNumber(daily.finished_task_num)}/${fmtNumber(daily.total_task_num)}`}
          sub={daily.is_extra_task_reward_received ? '额外奖励已领取' : taskDone ? '奖励可领取' : '尚未完成'}
          tone={taskDone ? 'text-green-300' : 'text-surface-100'}
          iconBg="bg-green-500/10"
        />
        <MiniStat
          icon={Swords}
          label="周本减半"
          value={`${fmtNumber(daily.remain_resin_discount_num)}/${fmtNumber(daily.resin_discount_num_limit)}`}
          sub="本周剩余次数"
          tone="text-amber-300"
          iconBg="bg-amber-500/10"
        />
        <MiniStat
          icon={Sparkles}
          label="参量质变仪"
          value={!transformer ? '—' : transformerReady ? '可用' : formatDuration(transformerSeconds)}
          sub={!transformer ? '暂无数据' : transformer.obtained === false ? '尚未获得' : transformerReady ? '冷却结束' : '冷却中'}
          tone={transformerReady ? 'text-green-300' : 'text-surface-100'}
          iconBg="bg-purple-500/10"
        />
      </div>

      <PaneCard
        icon={Compass}
        title="探索派遣"
        subtitle={`${expeditionDone}/${expeditions.length} 已完成`}
        action={(
          <Badge tone="bg-surface-800/50 text-surface-400 border-surface-700/40">
            <Timer className="h-3 w-3" aria-hidden="true" />
            {fmtNumber(daily.current_expedition_num ?? expeditions.length)}/{fmtNumber(daily.max_expedition_num ?? expeditions.length)} 队
          </Badge>
        )}
      >
        {expeditions.length > 0 ? (
          <div className="grid gap-1.5 grid-cols-[repeat(auto-fit,minmax(140px,1fr))]">
            {expeditions.map((expedition, index) => (
              <ExpeditionItem key={`${expedition.avatar_side_icon || 'exp'}-${index}`} expedition={expedition} />
            ))}
          </div>
        ) : (
          <div className="py-2 text-center text-[10px] text-surface-600">没有正在进行的派遣</div>
        )}
      </PaneCard>

      <div className="text-center text-[9px] text-surface-600">
        数据来自米游社实时便笺；两次同步之间按快照恢复速度本地推算，页面每 60 秒自动同步一次。
      </div>
    </div>
  )
}
