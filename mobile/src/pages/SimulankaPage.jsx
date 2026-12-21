import { useEffect, useMemo, useState } from 'react'
import { BarChart3, ChevronRight, Coins, Gem, History, Plus, RotateCcw, Sparkles, Ticket, X } from 'lucide-react'
import {
  createRuntime,
  drawMany,
  epitomeCandidates,
  emptyResources,
  grantResources,
  normalizeResources,
  pitySummary,
  poolStats,
  reviveRuntime,
  FATE_LABEL,
  POOL_FATE,
  POOL_IDS,
  POOL_LABEL,
} from '@shared/utils/wishSimulator.js'
import {
  buildPoolDefs,
  emptyPoolConfig,
  listImportableWishes,
  loadSimRoster,
  loadWishDetail,
  wishDetailToPools,
} from '@shared/utils/wishSimData.js'
import { Empty, Img, Loading, PageHeader, SectionTitle, Sheet } from '../components/ui'
import { useData } from '../lib/DataProvider'
import { useBack } from '../lib/useBack'
import { imageUrl } from '../lib/images'
import { rarityColor } from '../lib/format'

const STORAGE_KEY = 'silvermoon.simulanka.v3'
const START_RESOURCES = { primogem: 16000, intertwined: 50, acquaint: 20, genesis: 6480 }
const TYPE_OF_POOL = {
  character1: 'character-event',
  character2: 'character-event',
  weapon: 'weapon-event',
  chronicled: 'chronicled',
}
const POOL_TONE = {
  character1: '#ffd479',
  character2: '#ffd479',
  weapon: '#ff9d9d',
  chronicled: '#bfa7ff',
  standard: '#9ed8ff',
}

function loadSaved() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null')
    if (!raw?.runtime) return null
    return { runtime: reviveRuntime(raw.runtime, START_RESOURCES), active: raw.active }
  } catch {
    return null
  }
}

export default function SimulankaPage() {
  const back = useBack('/terminal')
  const { ready, query } = useData()
  const [boot, setBoot] = useState({ loading: true, error: '', pools: null, roster: null, meta: {}, runtime: null, active: 'character1' })
  const [tab, setTab] = useState('feature')
  const [shop, setShop] = useState(false)
  const [fx, setFx] = useState(null)
  const [last, setLast] = useState([])
  const [toast, setToast] = useState('')

  useEffect(() => {
    if (!ready) return undefined
    let alive = true
    ;(async () => {
      try {
        const q = async (sql, params) => ({ data: query(sql, params) })
        const roster = await loadSimRoster(q)
        const wishes = await listImportableWishes(q)
        const merged = {}
        const meta = {}
        for (const type of ['character-event', 'weapon-event', 'chronicled']) {
          const wish = wishes.find(row => row.banner_type === type)
          if (!wish) continue
          const detail = await loadWishDetail(q, wish.id, roster)
          const pools = wishDetailToPools(detail, roster)
          Object.assign(merged, pools)
          for (const id of Object.keys(pools)) meta[id] = { version: wish.version, phase: wish.phase }
        }
        const config = { ...emptyPoolConfig(), ...merged }
        config.standard = { ...emptyPoolConfig().standard, enabled: true }
        if (!config.character2) config.character2.enabled = false
        const pools = buildPoolDefs(config, roster)
        const available = POOL_IDS.filter(id => pools[id])
        const saved = loadSaved()
        const active = saved?.active && pools[saved.active] ? saved.active : (available[0] || 'character1')
        const runtime = saved?.runtime || createRuntime(START_RESOURCES)
        if (alive) setBoot({ loading: false, error: '', pools, roster, meta, runtime, active })
      } catch (error) {
        if (alive) setBoot(state => ({ ...state, loading: false, error: error?.message || String(error) }))
      }
    })()
    return () => { alive = false }
  }, [ready, query])

  useEffect(() => {
    if (!boot.runtime) return
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ runtime: boot.runtime, active: boot.active, savedAt: Date.now() }))
    } catch { /* ignore quota */ }
  }, [boot.runtime, boot.active])

  const pool = boot.pools?.[boot.active]
  const meta = boot.meta?.[boot.active] || {}
  const resources = boot.runtime?.resources || emptyResources()
  const pity = boot.runtime && boot.pools ? (pitySummary(boot.runtime, boot.pools)[boot.active] || null) : null
  const target = boot.runtime?.epicomized?.[boot.active] || ''
  const candidates = pool ? epitomeCandidates(pool) : []
  const available = boot.pools ? POOL_IDS.filter(id => boot.pools[id]) : []
  const bannerName = pool?.bannerImages?.[0] || pool?.bannerImage || ''
  const featured = pool?.up5 || []
  const up4 = pool?.up4 || []

  const stats = useMemo(() => {
    if (!boot.runtime) return null
    return poolStats(boot.runtime.records)
  }, [boot.runtime])

  function setRuntime(mutator) {
    setBoot(state => {
      if (!state.runtime) return state
      const runtime = structuredClone(state.runtime)
      mutator(runtime)
      return { ...state, runtime }
    })
  }

  function showToast(message) {
    setToast(message)
    window.clearTimeout(showToast.timer)
    showToast.timer = window.setTimeout(() => setToast(''), 2400)
  }

  function pull(times) {
    if (!pool || !boot.runtime) return
    const runtime = structuredClone(boot.runtime)
    const result = drawMany(runtime, pool, times)
    if (!result.records.length) {
      showToast('资源不足，先补充一点再抽吧')
      return
    }
    setBoot(state => ({ ...state, runtime }))
    setLast(result.records)
    setFx({
      results: result.records.map(record => ({ ...record, rank: record.rarity, splash_art: record.splash, art: record.art })),
      banner: pool.bannerImages?.[0] || pool.bannerImage || '',
      poolName: pool.bannerName || POOL_LABEL[boot.active],
    })
    if (result.stopped) showToast('资源只够抽这些，已自动停下')
  }

  function choosePool(id) {
    if (!boot.pools?.[id]) return
    setBoot(state => ({ ...state, active: id }))
    setLast([])
  }

  function setEpitome(item) {
    if (!item) return
    setRuntime(runtime => {
      runtime.epicomized = runtime.epicomized || {}
      runtime.epicomized[boot.active] = target === item.key ? null : item.key
    })
  }

  function resetAll() {
    setRuntime(runtime => {
      const fresh = createRuntime(START_RESOURCES)
      runtime.resources = fresh.resources
      runtime.pity = fresh.pity
      runtime.records = []
      runtime.obtained = {}
      runtime.epicomized = { weapon: null, chronicled: null }
      runtime.spend = fresh.spend
    })
    setLast([])
    showToast('模拟进度已重置')
  }

  function addResource(key, value) {
    setRuntime(runtime => grantResources(runtime, { [key]: value }))
    showToast('已补充模拟资源')
  }

  if (!ready || boot.loading) return <Loading progress={0.82} label="正在布置希穆兰卡…" />
  if (boot.error) return <Empty title="希穆兰卡暂时无法启动" hint={boot.error} />

  return (
    <div className="screen simulanka-screen">
      <PageHeader title="希穆兰卡" subtitle="祈愿模拟器" onBack={back} />

      <section className="sim-resources glass">
        <div className="sim-resource"><Gem size={13} /><strong>{resources.primogem.toLocaleString()}</strong><span>原石</span></div>
        <div className="sim-resource"><Ticket size={13} /><strong>{resources.intertwined}</strong><span>纠缠</span></div>
        <div className="sim-resource"><Ticket size={13} /><strong>{resources.acquaint}</strong><span>相遇</span></div>
        <div className="sim-resource"><Coins size={13} /><strong>{resources.starglitter}</strong><span>星辉</span></div>
        <button type="button" className="sim-refill" onClick={() => setShop(true)}><Plus size={13} /> 补充</button>
      </section>

      <div className="sim-pool-tabs">
        {available.map(id => (
          <button
            key={id}
            type="button"
            className={`sim-pool-tab ${boot.active === id ? 'on' : ''}`}
            style={{ '--pool-tone': POOL_TONE[id] }}
            onClick={() => choosePool(id)}
          >
            <span>{POOL_LABEL[id]}</span>
            <small>{id === 'standard' ? '相遇之缘' : '纠缠之缘'}</small>
          </button>
        ))}
        <button type="button" className="sim-reset" onClick={resetAll}><RotateCcw size={14} /></button>
      </div>

      {tab === 'feature' ? (<section className="gacha-hero sim-hero">
        {bannerName ? <Img name={bannerName} alt={pool?.bannerName || '祈愿'} fit="cover" rounded={0} className="gacha-hero-img" eager /> : null}
        <div className="gacha-hero-veil" />
        <div className="gacha-hero-copy">
          <span className="hero-eyebrow">SilverMoon · Simulanka</span>
          <h1>{pool?.bannerName || POOL_LABEL[boot.active]}</h1>
          <p className="gacha-hero-sub">
            {meta.version ? `版本 ${meta.version}${meta.phase ? ` · 第 ${meta.phase} 期` : ''} · ` : ''}
            {pool?.kind === 'weapon' ? '神铸赋形' : pool?.kind === 'chronicled' ? '溯光祈愿' : pool?.kind === 'standard' ? '常驻祈愿' : '角色活动祈愿'}
          </p>
          <div className="gacha-pills">
            <span>五星保底 <b>{pity?.p5 ?? 0}</b>/{pity?.hard ?? 90}</span>
            <span>四星保底 <b>{pity?.p4 ?? 0}</b>/10</span>
            {pity?.guaranteed ? <span className="gold">大保底 · 必得 UP</span> : null}
            {pity?.crStreak >= 2 ? <span className="gold">捕获明光 {pity.crStreak}/3</span> : null}
          </div>
        </div>
        {featured.length ? (
          <div className="gacha-featured">
            {featured.slice(0, 2).map(item => (
              <div key={`${item.type}-${item.id}`} className="gacha-featured-card">
                <Img name={item.splash || item.art} alt={item.name} fit="cover" rounded={14} />
                <span>{item.name}</span>
              </div>
            ))}
          </div>
        ) : null}
        <span className="gacha-hero-mark">✦</span>
      </section>) : null}

      <div className="sim-tabs">
        <button type="button" className={tab === 'feature' ? 'on' : ''} onClick={() => setTab('feature')}><Sparkles size={14} /> 卡池</button>
        <button type="button" className={tab === 'records' ? 'on' : ''} onClick={() => setTab('records')}><History size={14} /> 记录</button>
        <button type="button" className={tab === 'stats' ? 'on' : ''} onClick={() => setTab('stats')}><BarChart3 size={14} /> 统计</button>
      </div>

      {tab === 'feature' ? (
        <>
          {up4.length ? (
            <section className="sim-up4 glass">
              <div className="sim-block-head"><span>四星 UP</span><small>{up4.length} 件</small></div>
              <div className="sim-up4-row">
                {up4.map(item => (
                  <div key={`${item.type}-${item.id}`} className="sim-mini-item">
                    <Img name={item.art} alt={item.name} rounded={10} />
                    <span>{item.name}</span>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {candidates.length ? (
            <section className="sim-epitome glass">
              <div className="sim-block-head">
                <span>{pool.kind === 'weapon' ? '神铸定轨' : '集录定轨'}</span>
                <small>{target ? `命定值 ${pity?.fate ?? 0}/1` : '未定轨'}</small>
              </div>
              <div className="sim-epitome-row">
                {candidates.map(item => (
                  <button key={item.key} type="button" className={target === item.key ? 'on' : ''} onClick={() => setEpitome(item)}>
                    <Img name={item.art} alt={item.name} rounded={10} />
                    <span>{item.name}</span>
                    {target === item.key ? <em>已定轨</em> : null}
                  </button>
                ))}
              </div>
            </section>
          ) : null}

          <div className="gacha-actions">
            <button type="button" className="gacha-pull ghost" disabled={!pool} onClick={() => pull(1)}>
              <span>祈愿 ×1</span>
              <small>{FATE_LABEL[POOL_FATE[boot.active]] || '纠缠之缘'} ×1</small>
            </button>
            <button type="button" className="gacha-pull primary" disabled={!pool} onClick={() => pull(10)}>
              <Sparkles size={17} />
              <span>祈愿 ×10</span>
              <small>{FATE_LABEL[POOL_FATE[boot.active]] || '纠缠之缘'} ×10</small>
            </button>
          </div>
          <p className="gacha-note">保底与四星 UP 按游戏规则结算；缘不足会自动用原石补足，资源不够时停止。模拟进度仅保存在本机。</p>

          {last.length ? (
            <section className="gacha-results">
              <SectionTitle kicker="Latest Batch" right={`${last.length} 抽`}>本批结果</SectionTitle>
              <div className="sim-card-grid">
                {last.map((item, index) => (
                  <div key={`${item.itemId}-${index}`} className={`sim-card rank-${item.rarity}`}>
                    <Img name={item.art} alt={item.name} rounded={10} fit="contain" />
                    <span className="sim-card-stars" style={{ color: rarityColor(item.rarity) }}>{'★'.repeat(item.rarity)}</span>
                    <strong>{item.name}</strong>
                  </div>
                ))}
              </div>
            </section>
          ) : null}
        </>
      ) : null}

      {tab === 'records' ? (
        <section className="sim-record-list">
          {!boot.runtime.records.length ? <Empty title="还没有抽卡记录" /> : null}
          {boot.runtime.records.slice().reverse().slice(0, 120).map(record => (
            <div key={record.seq} className={`sim-record glass rank-${record.rarity}`}>
              <Img name={record.art} alt={record.name} rounded={10} />
              <div className="sim-record-body">
                <strong>{record.name}</strong>
                <span>{record.poolLabel} · {new Date(record.time).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
              </div>
              <div className="sim-record-meta">
                <b style={{ color: rarityColor(record.rarity) }}>{'★'.repeat(record.rarity)}</b>
                {record.pity5 ? <span>{record.pity5} 抽</span> : null}
              </div>
            </div>
          ))}
        </section>
      ) : null}

      {tab === 'stats' && stats ? (
        <section className="sim-stats">
          <div className="sim-stat-grid">
            <div className="sim-stat glass"><strong>{stats.total}</strong><span>总抽数</span></div>
            <div className="sim-stat glass gold"><strong>{stats.count5}</strong><span>五星</span></div>
            <div className="sim-stat glass purple"><strong>{stats.count4}</strong><span>四星</span></div>
            <div className="sim-stat glass"><strong>{stats.up5}</strong><span>UP 五星</span></div>
          </div>
          <div className="sim-stat-detail glass">
            <div><span>歪出五星</span><b>{stats.offBanner5}</b></div>
            <div><span>UP 四星</span><b>{stats.up4}</b></div>
            <div><span>星辉</span><b>{stats.glitter}</b></div>
            <div><span>星尘</span><b>{stats.stardust}</b></div>
          </div>
          {stats.timeline?.length ? (
            <div className="sim-timeline">
              <SectionTitle kicker="Five Star Timeline">五星记录</SectionTitle>
              {stats.timeline.slice(-20).reverse().map((item, index) => (
                <div key={`${item.seq}-${index}`} className="sim-timeline-row">
                  <span className={`sim-dot ${item.isUp ? 'up' : ''}`} />
                  <strong>{item.name}</strong>
                  <span>{item.isUp ? 'UP' : '常驻'}</span>
                  <b>{item.pity} 抽</b>
                </div>
              ))}
            </div>
          ) : null}
        </section>
      ) : null}

      {toast ? <div className="sim-toast">{toast}</div> : null}

      <Sheet open={shop} onClose={() => setShop(false)} title="补充模拟资源" tall={false}>
        <p className="muted small mb-3">这里只是模拟器，不会消耗真实货币，也不会写入游戏账号。</p>
        <div className="sim-shop-grid">
          <button type="button" onClick={() => addResource('primogem', 6480)}><Gem size={16} /><span>原石 ×6480</span></button>
          <button type="button" onClick={() => addResource('intertwined', 10)}><Ticket size={16} /><span>纠缠之缘 ×10</span></button>
          <button type="button" onClick={() => addResource('acquaint', 10)}><Ticket size={16} /><span>相遇之缘 ×10</span></button>
          <button type="button" onClick={() => addResource('starglitter', 1000)}><Coins size={16} /><span>星辉 ×1000</span></button>
        </div>
        <button type="button" className="sim-shop-reset" onClick={() => { setRuntime(runtime => { runtime.resources = normalizeResources(START_RESOURCES) }); showToast('资源已重置'); }}>
          重置为初始资源
        </button>
      </Sheet>

      {fx ? <GachaFx results={fx.results} banner={fx.banner} poolName={fx.poolName} onDone={() => setFx(null)} /> : null}
    </div>
  )
}

function GachaFx({ results, banner, poolName, onDone }) {
  const { imageMeta } = useData()
  const bannerUrl = banner ? imageUrl(imageMeta, banner) : ''
  const [phase, setPhase] = useState('charge')
  const [index, setIndex] = useState(0)
  const [grid, setGrid] = useState(false)
  const best = useMemo(() => results.reduce((max, item) => Math.max(max, item.rank || 3), 3), [results])

  useEffect(() => {
    if (phase === 'charge') {
      const timer = setTimeout(() => setPhase('meteor'), 720)
      return () => clearTimeout(timer)
    }
    if (phase === 'meteor') {
      const timer = setTimeout(() => setPhase('burst'), 820)
      return () => clearTimeout(timer)
    }
    if (phase === 'burst') {
      const timer = setTimeout(() => setPhase('reveal'), 430)
      return () => clearTimeout(timer)
    }
    if (phase === 'reveal' && !grid) {
      const delay = results[index]?.rank === 5 ? 1250 : index === results.length - 1 ? 1050 : 560
      const timer = setTimeout(() => {
        if (index < results.length - 1) setIndex(value => value + 1)
        else setGrid(true)
      }, delay)
      return () => clearTimeout(timer)
    }
    return undefined
  }, [grid, index, phase, results])

  const current = results[index]

  function advance() {
    if (grid) { onDone(); return }
    if (phase !== 'reveal') return
    if (index < results.length - 1) setIndex(value => value + 1)
    else setGrid(true)
  }

  return (
    <div className={`gacha-fx best-${best} ${grid ? 'is-grid' : ''}`} onClick={advance} role="dialog" aria-modal="true" aria-label="祈愿动画">
      <div className="gacha-fx-bg" style={bannerUrl ? { backgroundImage: `url("${bannerUrl}")` } : undefined} />
      <div className="gacha-fx-veil" />
      <button type="button" className="gacha-skip" onClick={event => { event.stopPropagation(); onDone() }} aria-label="跳过">
        <X size={16} /> 跳过
      </button>

      {phase !== 'reveal' && !grid ? (
        <div className={`gacha-cinema phase-${phase}`}>
          <div className="gacha-portal" />
          <div className="gacha-rings"><i /><i /><i /></div>
          <div className="gacha-meteor"><span /></div>
          <div className="gacha-flash" />
          <p className="gacha-cinema-caption">{phase === 'charge' ? '命运的星轨正在汇聚…' : phase === 'meteor' ? '祈愿之星划过夜空' : '光芒绽放'}</p>
        </div>
      ) : null}

      {phase === 'reveal' && !grid && current ? (
        <div className="gacha-reveal" key={`${current.itemId}-${index}`}>
          <div className={`gacha-big-card rank-${current.rank}`}>
            <div className="gacha-card-rays" />
            <Img name={current.splash_art || current.art} alt={current.name} fit="cover" rounded={18} eager />
            <div className="gacha-big-meta">
              <span className="gacha-big-stars" style={{ color: rarityColor(current.rank) }}>{'★'.repeat(current.rank)}</span>
              <strong>{current.name}</strong>
              <span>{current.rank === 5 ? '五星 · 传说' : current.rank === 4 ? '四星 · 稀有' : '三星'}</span>
            </div>
          </div>
          <p className="gacha-reveal-hint">{index + 1} / {results.length} · 点击继续</p>
        </div>
      ) : null}

      {grid ? (
        <div className="gacha-summary">
          <span className="hero-eyebrow">Wish Results</span>
          <h2>{poolName || '祈愿结果'}</h2>
          <div className="gacha-summary-grid">
            {results.map((item, i) => (
              <div key={`${item.itemId}-${i}`} className={`gacha-summary-card rank-${item.rank}`}>
                <Img name={item.art} alt={item.name} fit="contain" rounded={10} />
                <span style={{ color: rarityColor(item.rank) }}>{'★'.repeat(item.rank)}</span>
                <strong>{item.name}</strong>
              </div>
            ))}
          </div>
          <button type="button" className="gacha-done" onClick={event => { event.stopPropagation(); onDone() }}>收下结果</button>
        </div>
      ) : null}
    </div>
  )
}
