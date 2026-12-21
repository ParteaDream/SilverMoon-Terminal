import { useCallback, useEffect, useState } from 'react'
import { ChevronDown, Droplets, Layers, LayoutGrid, Monitor, Power } from 'lucide-react'
import { useUiGlass } from '../hooks/useUiGlass'
import { useOsGlass } from '../hooks/useOsGlass'
import { useAppearanceEffects } from '../hooks/useAppearanceEffects'
import { setUiGlass } from '../utils/uiGlass.mjs'
import { setOsGlass } from '../utils/osGlass.mjs'
import { setCharacterGlass } from '../utils/appearanceEffects.mjs'
import UiGlassPanel from './UiGlassPanel'
import OsGlassPanel from './OsGlassPanel'
import CharacterGlassPanel from './CharacterGlassPanel'

// ═════════════════════════════════════════════════════════════════
// LiquidGlassSettings.jsx — 设置 → 外观 → 液态玻璃（统一入口）
//
// 三套玻璃共用一张卡、三个可折叠分组：
//   ① 界面玻璃（uiGlass）——侧栏 / 页面卡片 / 弹窗 / 输入框；
//   ② 终端玻璃（osGlass）——终端桌面 / Dock / 小程序窗口；
//   ③ 角色卡玻璃（appearanceEffects.glass）——角色画廊卡。
// 默认全部收起，只露出「图标 + 名称 + 当前参数 + 开关」一行，展开才渲染
// 预览与滑杆；一次只展开一项，避免三个大预览把外观页撑得很长。
// 展开项记在 localStorage（不是用户配置），下次进设置还停在原处。
//
// 终端 → 自定义 → 液态玻璃仍然渲染完整的 OsGlassPanel，读的是同一个
// osGlass 状态；这里只嵌入它的内容体（embedded），开关放在分组标题行。
// ═════════════════════════════════════════════════════════════════

const GLASS_OPEN_KEY = 'glass_settings_open'
const SCOPES = ['ui', 'terminal', 'character']

function readOpenScope() {
  try {
    const v = localStorage.getItem(GLASS_OPEN_KEY)
    return SCOPES.includes(v) ? v : ''
  } catch (_) {
    return ''
  }
}

function GlassRow({
  scope, title, icon: Icon, summary, enabled, switchLabel,
  open, onToggleOpen, onToggleEnabled, children,
}) {
  const bodyId = `glass-section-${scope}`
  return (
    <div data-glass-section={scope}>
      <div className="flex items-center gap-2 px-5 py-3.5">
        <button
          type="button"
          onClick={onToggleOpen}
          aria-expanded={open}
          aria-controls={bodyId}
          data-glass-acc-toggle={scope}
          className="flex flex-1 min-w-0 items-center gap-3 text-left group rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-400/50"
        >
          <span className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border transition-colors
            ${enabled
              ? 'bg-primary-500/10 border-primary-400/25 text-primary-300'
              : 'bg-white/[0.03] border-white/10 text-surface-500'}`}>
            <Icon className="w-4 h-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span
              data-glass-section-title={scope}
              className="block text-sm font-medium text-surface-100 group-hover:text-white transition-colors"
            >
              {title}
            </span>
            <span className="block text-[11px] text-surface-500 mt-0.5 truncate">{summary}</span>
          </span>
        </button>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label={switchLabel}
          onClick={onToggleEnabled}
          className={`relative shrink-0 w-11 h-6 rounded-full transition-colors duration-200 hover:brightness-110
            ${enabled ? 'bg-primary-500' : 'bg-surface-700'}`}
        >
          <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform duration-200
            ${enabled ? 'translate-x-5' : ''}`} />
        </button>
        <button
          type="button"
          onClick={onToggleOpen}
          aria-expanded={open}
          aria-controls={bodyId}
          aria-label={open ? `收起${title}` : `展开${title}`}
          className="shrink-0 p-1.5 rounded-lg text-surface-500 hover:text-surface-200 hover:bg-white/5 transition-colors"
        >
          <ChevronDown className={`w-4 h-4 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>
      <div id={bodyId} className="glass-acc" data-open={open ? '1' : '0'} aria-hidden={!open}>
        <div className="glass-acc-inner">
          <div className="px-5 pb-5 pt-1">
            {children}
          </div>
        </div>
      </div>
    </div>
  )
}

export default function LiquidGlassSettings() {
  const ui = useUiGlass()
  const terminal = useOsGlass()
  const { glass: character } = useAppearanceEffects()

  const [openScope, setOpenScope] = useState(readOpenScope)
  useEffect(() => {
    try { localStorage.setItem(GLASS_OPEN_KEY, openScope) } catch (_) {}
  }, [openScope])
  const toggleScope = useCallback((scope) => {
    setOpenScope(prev => (prev === scope ? '' : scope))
  }, [])

  const allOn = ui.enabled && terminal.enabled && character.enabled
  function setAll(enabled) {
    setUiGlass({ enabled })
    setOsGlass({ enabled })
    setCharacterGlass({ enabled })
  }

  const uiSummary = ui.enabled
    ? `通透性 ${ui.transparency}%${ui.colored ? ' · 有色' : ' · 中性'}`
    : '已关闭'
  const terminalSummary = terminal.enabled
    ? `通透性 ${terminal.transparency}%${terminal.colored ? ' · 有色' : ' · 中性'}`
    : '已关闭'
  const characterSummary = character.enabled
    ? `标准观感${character.bar ? ' · 信息条玻璃' : ''}${character.dispersion ? ' · 色散' : ''}`
    : '已关闭'

  return (
    <div data-glass-settings-card="" className="bg-surface-900/60 border border-surface-800 rounded-xl overflow-hidden">
      <div className="flex flex-col gap-3 px-5 py-4 border-b border-surface-800/70 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h3 className="text-sm font-medium flex items-center gap-2">
            <Layers className="w-5 h-5 text-primary-400" />
            液态玻璃
          </h3>
          <p className="text-xs text-surface-400 mt-1 leading-relaxed">
            界面 / 终端 / 角色卡三套玻璃收在这里，默认收起；点行展开参数。
            终端开关与终端板块的「自定义 → 液态玻璃」实时同步。
          </p>
        </div>
        <button
          type="button"
          onClick={() => setAll(!allOn)}
          className="inline-flex items-center justify-center gap-1.5 shrink-0 px-3 py-1.5 rounded-lg text-[11px] text-surface-300 bg-white/5 border border-white/10 hover:bg-white/10 transition-colors"
        >
          <Power className="w-3 h-3" />
          {allOn ? '全部关闭' : '全部开启'}
        </button>
      </div>

      <div className="divide-y divide-surface-800/60">
        <GlassRow
          scope="ui"
          title="界面液态玻璃"
          icon={Droplets}
          summary={uiSummary}
          enabled={ui.enabled}
          switchLabel="开启界面液态玻璃"
          open={openScope === 'ui'}
          onToggleOpen={() => toggleScope('ui')}
          onToggleEnabled={() => setUiGlass({ enabled: !ui.enabled })}
        >
          <UiGlassPanel />
        </GlassRow>

        <GlassRow
          scope="terminal"
          title="终端液态玻璃"
          icon={Monitor}
          summary={terminalSummary}
          enabled={terminal.enabled}
          switchLabel="开启终端液态玻璃"
          open={openScope === 'terminal'}
          onToggleOpen={() => toggleScope('terminal')}
          onToggleEnabled={() => setOsGlass({ enabled: !terminal.enabled })}
        >
          <OsGlassPanel embedded />
        </GlassRow>

        <GlassRow
          scope="character"
          title="角色卡液态玻璃"
          icon={LayoutGrid}
          summary={characterSummary}
          enabled={character.enabled}
          switchLabel="开启角色卡液态玻璃"
          open={openScope === 'character'}
          onToggleOpen={() => toggleScope('character')}
          onToggleEnabled={() => setCharacterGlass({ enabled: !character.enabled })}
        >
          <CharacterGlassPanel />
        </GlassRow>
      </div>
    </div>
  )
}
