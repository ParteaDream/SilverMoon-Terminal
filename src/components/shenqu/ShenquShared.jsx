// ═════════════════════════════════════════════════════════════════
// ShenquShared.jsx — 「神区话鉴」共享 UI 原语
//   · 可见区图片加载（图包 / user_images）与文字占位
//   · 档次配色、板块图标、按钮、提示、确认/命名弹窗
//   · 存档缩略图（不需要加载全量目录）
//   · 右键外观菜单项构造
// ═════════════════════════════════════════════════════════════════
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check, Image as ImageIcon, Shirt, Swords, UserRound, AlertTriangle,
  Users, Gem, Package, BookOpen, UtensilsCrossed, Zap, Database, Globe, Sparkles,
  FileText, ImageOff, Link2,
} from 'lucide-react'
import { useDb } from '../../context/DbContext'
import useOverlay from '../../hooks/useOverlay'
import Menu from '../Menu'
import {
  TIERS, resolveItemImage,
} from '../../utils/shenqu.mjs'

// ── 档次配色（红 → 绿；透明度只用 Tailwind 会生成的档位）────────
export const TIER_STYLES = {
  hang: {
    text: 'text-red-300', bg: 'bg-red-500/10', border: 'border-red-500/40',
    solid: 'bg-red-500', gradient: 'from-red-600 to-red-400', ring: 'ring-red-500/30',
  },
  top: {
    text: 'text-orange-300', bg: 'bg-orange-500/10', border: 'border-orange-500/40',
    solid: 'bg-orange-500', gradient: 'from-orange-600 to-orange-400', ring: 'ring-orange-500/30',
  },
  human: {
    text: 'text-amber-300', bg: 'bg-amber-400/10', border: 'border-amber-400/40',
    solid: 'bg-amber-400', gradient: 'from-amber-500 to-amber-300', ring: 'ring-amber-400/30',
  },
  npc: {
    text: 'text-lime-300', bg: 'bg-lime-500/10', border: 'border-lime-500/40',
    solid: 'bg-lime-500', gradient: 'from-lime-600 to-lime-400', ring: 'ring-lime-500/30',
  },
  la: {
    text: 'text-green-300', bg: 'bg-green-500/10', border: 'border-green-500/40',
    solid: 'bg-green-500', gradient: 'from-green-600 to-green-400', ring: 'ring-green-500/30',
  },
}


export const SECTION_ICONS = {
  characters: Users,
  weapons: Swords,
  artifacts: Gem,
  materials: Package,
  books: BookOpen,
  foods: UtensilsCrossed,
  perilous: Zap,
  data: Database,
  websites: Globe,
  custom: Sparkles,
}

export function rarityBorder(rarity) {
  const r = Number(rarity)
  if (r >= 5) return 'border-amber-400/60'
  if (r === 4) return 'border-purple-400/50'
  if (r === 3) return 'border-blue-400/40'
  if (r === 2) return 'border-green-400/40'
  if (r === 1) return 'border-surface-500/40'
  return 'border-white/10'
}

// ── 图片根容器 Context ──────────────────────────────────────────
// 让每个面板用自身滚动容器作为 IntersectionObserver 的 root；
// 这样几百件物品里只有真正滚到视口内的图才会读盘。
const ImageRootContext = createContext(null)

export function ShenquImageRoot({ rootRef, children }) {
  return <ImageRootContext.Provider value={rootRef}>{children}</ImageRootContext.Provider>
}

const _userImageCache = new Map()

export function invalidateUserImageCache() { _userImageCache.clear() }

function readUserImageCached(file, maxWidth) {
  if (!file) return Promise.resolve(null)
  const key = `${file}::${maxWidth || 0}`
  const hit = _userImageCache.get(key)
  if (hit) return hit
  const p = Promise.resolve()
    .then(() => window.electronAPI?.readUserImage?.(file, maxWidth))
    .then(res => (res && res.data) || null)
    .catch(() => null)
    .then(data => {
      if (!data) _userImageCache.delete(key)
      return data
    })
  _userImageCache.set(key, p)
  if (_userImageCache.size > 400) {
    const first = _userImageCache.keys().next().value
    _userImageCache.delete(first)
  }
  return p
}

/**
 * 可见区图片加载：
 *   kind='db'   → 图包（DbContext.readImage，自带队列 + 缓存）
 *   kind='user' → user_images（readUserImage，单独做一层缓存）
 * root 为滚动容器 ref；不传则用视口。
 */
export function useVisibleImage(file, kind = 'db', maxWidth = 128, rootMargin = '240px') {
  const { readImage } = useDb()
  const rootRef = useContext(ImageRootContext)
  const ref = useRef(null)
  const [src, setSrc] = useState(null)

  useEffect(() => {
    setSrc(null)
    if (!file) return
    let alive = true
    const load = async () => {
      const data = kind === 'user'
        ? await readUserImageCached(file, maxWidth)
        : await readImage(file, maxWidth, 'high')
      if (alive) setSrc(data || null)
    }
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      load()
      return () => { alive = false }
    }
    const io = new IntersectionObserver((entries) => {
      if (entries.some(e => e.isIntersecting)) {
        io.disconnect()
        load()
      }
    }, { root: rootRef?.current || null, rootMargin })
    io.observe(el)
    return () => { alive = false; io.disconnect() }
  }, [file, kind, maxWidth, rootMargin, rootRef, readImage])

  return { ref, src }
}

function hashHue(text) {
  let h = 0
  const s = String(text || '')
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0
  return h % 360
}

export function ItemFallback({ item, compact = false }) {
  if (!item) return null
  const Icon = item.section === 'data'
    ? FileText
    : item.section === 'websites'
      ? Link2
      : item.section === 'custom'
        ? Sparkles
        : ImageOff
  const hue = hashHue(item.key || item.name)
  const initial = String(item.name || '?').trim().slice(0, 1) || '?'
  const showInitial = item.section !== 'data' && item.section !== 'websites'
  return (
    <div
      className="w-full h-full flex items-center justify-center select-none"
      style={{
        background: `linear-gradient(135deg, hsl(${hue} 45% 30%), hsl(${(hue + 40) % 360} 45% 19%))`,
      }}
      aria-hidden="true"
    >
      {showInitial
        ? <span className={`${compact ? 'text-sm' : 'text-lg'} font-semibold text-white/80`}>{initial}</span>
        : <Icon className={compact ? 'w-3.5 h-3.5 text-white/60' : 'w-5 h-5 text-white/60'} />}
    </div>
  )
}

/** 统一图片框：file 为空 / 正在加载时显示文字占位。 */
export function ShenquImage({
  file, kind = 'db', maxWidth = 128, className = '', imgClassName = '',
  alt = '', fallback = null, cover = false,
}) {
  const { ref, src } = useVisibleImage(file, kind, maxWidth)
  return (
    <div ref={ref} className={`relative overflow-hidden ${className}`}>
      {src ? (
        <img
          src={src}
          alt={alt}
          draggable={false}
          className={`w-full h-full ${cover ? 'object-cover' : 'object-contain'} ${imgClassName}`}
        />
      ) : fallback}
    </div>
  )
}

/** 按物品 + 外观选择渲染图片。 */
export function ItemVisual({ item, appearance, weaponImageMode, maxWidth = 128, className = '', imgClassName = '', compact = false }) {
  const resolved = resolveItemImage(item, appearance, weaponImageMode)
  // 立绘 / N6 图多为 2:1 横图；方形卡里用 contain 会缩成一条，改为居中裁切铺满
  const useCover = (item?.section === 'characters' || item?.section === 'perilous')
    && appearance?.type === 'splash'
  return (
    <ShenquImage
      file={resolved.file}
      kind={resolved.kind}
      maxWidth={maxWidth}
      alt={item?.name || ''}
      className={className}
      imgClassName={imgClassName}
      cover={useCover}
      fallback={<ItemFallback item={item} compact={compact} />}
    />
  )
}

// ── 小控件 ──────────────────────────────────────────────────────
export function ShenquButton({
  variant = 'default', size = 'md', className = '', children, type = 'button', ...rest
}) {
  const variants = {
    primary: 'bg-primary-500/90 hover:bg-primary-400 text-white border-primary-400/40',
    default: 'bg-white/5 hover:bg-white/10 text-surface-200 border-white/10',
    ghost: 'bg-transparent hover:bg-white/10 text-surface-300 border-transparent',
    danger: 'bg-red-500/10 hover:bg-red-500/20 text-red-300 border-red-500/30',
    gold: 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border-amber-500/30',
  }
  const sizes = {
    sm: 'px-2 py-1 text-[11px] rounded-md',
    md: 'px-3 py-1.5 text-xs rounded-lg',
    lg: 'px-4 py-2 text-sm rounded-lg',
  }
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-1.5 border font-medium transition-colors
        focus:outline-none focus:ring-2 focus:ring-primary-400/60 disabled:opacity-40 disabled:pointer-events-none
        ${variants[variant] || variants.default} ${sizes[size] || sizes.md} ${className}`}
      {...rest}
    >
      {children}
    </button>
  )
}

export function SectionIcon({ section, className = 'w-4 h-4' }) {
  const Icon = SECTION_ICONS[section] || Sparkles
  return <Icon className={className} aria-hidden="true" />
}

export function formatUpdated(value) {
  const s = String(value || '')
  if (!s) return '—'
  return s.length >= 16 ? s.slice(0, 16) : s
}

export function Toast({ toast }) {
  if (!toast) return null
  return (
    <div className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 z-[120]">
      <div className={`px-3.5 py-2 rounded-lg text-xs shadow-xl border backdrop-blur-xl
        ${toast.type === 'error'
          ? 'bg-red-950/90 border-red-500/40 text-red-200'
          : 'bg-surface-900/95 border-white/15 text-surface-100'}`}>
        {toast.text}
      </div>
    </div>
  )
}

export function EmptyState({ icon: Icon = Sparkles, title, hint, action = null }) {
  return (
    <div className="h-full flex flex-col items-center justify-center text-center px-6 py-10">
      <div className="w-14 h-14 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center mb-3">
        <Icon className="w-7 h-7 text-surface-500" aria-hidden="true" />
      </div>
      <div className="text-sm font-medium text-surface-200">{title}</div>
      {hint && <div className="text-[11px] text-surface-500 mt-1.5 max-w-[420px] leading-relaxed">{hint}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

// ── 弹窗 ────────────────────────────────────────────────────────
export function ConfirmDialog({
  open, title, message, confirmLabel = '确定', cancelLabel = '取消',
  danger = false, busy = false, error = '', onCancel, onConfirm,
}) {
  const ov = useOverlay({ open, onClose: onCancel, label: title, initialFocus: '[data-dialog-focus]' })
  if (!open) return null
  return (
    <div
      ref={ov.overlayRef}
      {...ov.overlayProps}
      className="absolute inset-0 z-[90] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
    >
      <button
        type="button"
        aria-label="关闭"
        onClick={onCancel}
        className="absolute inset-0 bg-transparent hover:bg-transparent cursor-default"
      />
      <div className="relative w-full max-w-[400px] rounded-xl bg-surface-900 border border-white/10 shadow-2xl overflow-hidden">
        <div className="px-4 py-2.5 border-b border-white/10 flex items-center gap-2">
          {danger && <AlertTriangle className="w-4 h-4 text-red-400" aria-hidden="true" />}
          <h3 className="text-sm font-medium text-white">{title}</h3>
        </div>
        <div className="p-4 space-y-4">
          <p className="text-xs text-surface-300 leading-relaxed whitespace-pre-wrap">{message}</p>
          {error && <div className="text-[11px] text-red-300">{error}</div>}
          <div className="flex items-center justify-end gap-2">
            <ShenquButton onClick={onCancel} disabled={busy} data-dialog-focus="">{cancelLabel}</ShenquButton>
            <ShenquButton variant={danger ? 'danger' : 'primary'} onClick={onConfirm} disabled={busy}>
              {busy ? '处理中…' : confirmLabel}
            </ShenquButton>
          </div>
        </div>
      </div>
    </div>
  )
}

export function NameDialog({
  open, title, label = '名称', initial = '', placeholder = '',
  confirmLabel = '确定', busy = false, error = '', onCancel, onConfirm,
}) {
  const ov = useOverlay({ open, onClose: onCancel, label: title, initialFocus: 'auto' })
  const [value, setValue] = useState(initial)
  const canSubmit = !!value.trim() && !busy
  const submit = useCallback(() => {
    if (!canSubmit) return
    onConfirm(value.trim())
  }, [canSubmit, onConfirm, value])
  if (!open) return null
  return (
    <div
      ref={ov.overlayRef}
      {...ov.overlayProps}
      className="absolute inset-0 z-[90] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
    >
      <button
        type="button"
        aria-label="关闭"
        onClick={onCancel}
        className="absolute inset-0 bg-transparent hover:bg-transparent cursor-default"
      />
      <div className="relative w-full max-w-[420px] rounded-xl bg-surface-900 border border-white/10 shadow-2xl overflow-hidden">
        <div className="px-4 py-2.5 border-b border-white/10">
          <h3 className="text-sm font-medium text-white">{title}</h3>
        </div>
        <div className="p-4 space-y-4">
          <label className="block">
            <span className="text-[11px] text-surface-400">{label}</span>
            <input
              value={value}
              onChange={e => setValue(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); submit() } }}
              placeholder={placeholder}
              maxLength={80}
              autoFocus
              className="mt-1 w-full px-2.5 py-1.5 text-xs rounded-lg bg-black/30 border border-white/10 text-white
                placeholder-surface-600 focus:outline-none focus:ring-2 focus:ring-primary-400/60"
            />
          </label>
          {error && <div className="text-[11px] text-red-300">{error}</div>}
          <div className="flex items-center justify-end gap-2">
            <ShenquButton onClick={onCancel} disabled={busy}>取消</ShenquButton>
            <ShenquButton variant="primary" onClick={submit} disabled={!canSubmit}>{busy ? '保存中…' : confirmLabel}</ShenquButton>
          </div>
        </div>
      </div>
    </div>
  )
}

// ── 右键外观菜单 ────────────────────────────────────────────────
const activeMark = (active) => active ? '（当前）' : ''
const itemIcon = (active, Fallback) => active ? Check : Fallback

/**
 * 只构造「外观」部分；移动/移出由排行板追加。
 * 返回的 id 由调用方解析（appearance:* / weapon-mode:*）。
 */
export function buildAppearanceMenuItems(item, data) {
  if (!item) return []
  const current = data?.appearance?.[item.key]
  const mode = data?.weaponImageMode === 'icon' ? 'icon' : 'equip'
  const out = []

  if (item.section === 'characters') {
    const outfitExists = current?.type === 'outfit'
      && (item.variants || []).some(v => String(v.id) === String(current.outfitId))
    const isAvatar = !current || current.type === 'avatar' || (current.type === 'outfit' && !outfitExists)
    const defaultOutfitName = String(item.defaultVariantLabel || '').startsWith('头像 · ')
      ? String(item.defaultVariantLabel).slice('头像 · '.length)
      : ''
    out.push({
      id: 'appearance:avatar',
      label: `默认头像${defaultOutfitName ? `（${defaultOutfitName}）` : ''}${activeMark(isAvatar)}`,
      icon: itemIcon(isAvatar, UserRound),
    })
    for (const v of item.variants || []) {
      const active = current?.type === 'outfit' && String(current.outfitId) === String(v.id)
      out.push({
        id: `appearance:outfit:${v.id}`,
        label: `${v.isDefault ? '初始 · ' : ''}${v.label}${activeMark(active)}`,
        icon: itemIcon(active, Shirt),
      })
    }
    if (item.splashImage) {
      const active = current?.type === 'splash'
      out.push({
        id: 'appearance:splash',
        label: `立绘${activeMark(active)}`,
        icon: itemIcon(active, ImageIcon),
      })
    }
  } else if (item.section === 'weapons') {
    const equipActive = mode !== 'icon' || !item.altImage
    out.push({
      id: 'weapon-mode:equip',
      label: `装备图（全部武器）${activeMark(equipActive)}`,
      icon: itemIcon(equipActive, Swords),
    })
    if (item.altImage) {
      const iconActive = mode === 'icon'
      out.push({
        id: 'weapon-mode:icon',
        label: `武器图片（全部武器）${activeMark(iconActive)}`,
        icon: itemIcon(iconActive, ImageIcon),
      })
    }
  } else if (item.section === 'artifacts') {
    const flowerActive = !item.altImage || current?.type !== 'circlet'
    const defaultArtifactLabel = item.defaultVariantLabel === '理之冠' ? '理之冠' : '生之花'
    out.push({
      id: 'appearance:flower',
      label: `${defaultArtifactLabel}${activeMark(flowerActive)}`,
      icon: itemIcon(flowerActive, Gem),
    })
    if (item.altImage) {
      const circletActive = current?.type === 'circlet'
      out.push({
        id: 'appearance:circlet',
        label: `理之冠${activeMark(circletActive)}`,
        icon: itemIcon(circletActive, Gem),
      })
    }
  } else if (item.section === 'perilous') {
    const avatarActive = !item.splashImage || current?.type !== 'splash'
    out.push({
      id: 'appearance:avatar',
      label: `N4/N5 头像${activeMark(avatarActive)}`,
      icon: itemIcon(avatarActive, ImageIcon),
    })
    if (item.splashImage) {
      const splashActive = current?.type === 'splash'
      out.push({
        id: 'appearance:splash',
        label: `N6 立绘${activeMark(splashActive)}`,
        icon: itemIcon(splashActive, ImageIcon),
      })
    }
  }
  return out
}

export { Menu }

// ── 存档缩略图 ──────────────────────────────────────────────────
export function ArchiveCover({ cover, className = '', compact = false }) {
  const tiers = useMemo(() => {
    if (cover && Array.isArray(cover.tiers) && cover.tiers.length) return cover.tiers
    return TIERS.map(t => ({ id: t.id, label: t.label, count: 0, items: [] }))
  }, [cover])
  const layout = cover?.layout === 'horizontal' ? 'horizontal' : 'vertical'
  const total = Number(cover?.total) || 0

  if (compact) {
    return (
      <div className={`flex items-center justify-center gap-1 p-1 ${className}`} aria-hidden="true">
        {TIERS.map(t => {
          const tier = tiers.find(x => x.id === t.id)
          const count = Number(tier?.count) || 0
          return (
            <div
              key={t.id}
              title={`${t.label}：${count} 件`}
              className={`w-1 rounded-full ${TIER_STYLES[t.id]?.solid || 'bg-surface-600'} ${count > 0 ? 'h-5' : 'h-2 opacity-40'}`}
            />
          )
        })}
      </div>
    )
  }

  if (layout === 'horizontal') {
    return (
      <div className={`relative flex items-stretch gap-1 p-1.5 ${className}`} aria-hidden="true">
        {tiers.map(t => (
          <div key={t.id} className="flex-1 min-w-0 flex flex-col items-center gap-0.5">
            <div className={`w-full h-1 rounded-full ${TIER_STYLES[t.id]?.solid || 'bg-surface-600'}`} />
            <div className="flex flex-col items-center gap-0.5 pt-0.5">
              {(t.items || []).map((it, i) => (
                <ShenquImage
                  key={`${t.id}-${it.key || i}`}
                  file={it.image}
                  kind={it.imageKind || 'db'}
                  maxWidth={48}
                  cover={it.fit === 'cover'}
                  className="w-4 h-4 rounded-sm bg-black/25 border border-white/10"
                  fallback={<ItemFallback item={{ name: it.name, section: it.section || 'custom', key: it.key }} compact />}
                />
              ))}
              {!(t.items || []).length && <div className="w-4 h-px bg-white/10 rounded" />}
            </div>
            <span className="text-[8px] text-white/35 tabular-nums">{t.count || ''}</span>
          </div>
        ))}
        {total === 0 && (
          <div className="absolute inset-0 flex items-center justify-center text-[10px] text-white/40 pointer-events-none">
            尚未排行
          </div>
        )}
      </div>
    )
  }


  return (
    <div className={`relative flex flex-col justify-center gap-0.5 p-1.5 ${className}`} aria-hidden="true">
      {tiers.map(t => (
        <div key={t.id} className="flex items-center gap-1 h-4">
          <div className={`w-1 h-3 rounded-full ${TIER_STYLES[t.id]?.solid || 'bg-surface-600'}`} />
          <div className="flex items-center gap-0.5 flex-1 min-w-0">
            {(t.items || []).map((it, i) => (
              <ShenquImage
                key={`${t.id}-${it.key || i}`}
                file={it.image}
                kind={it.imageKind || 'db'}
                maxWidth={48}
                cover={it.fit === 'cover'}
                className="w-4 h-4 rounded-sm bg-black/25 border border-white/10 shrink-0"
                fallback={<ItemFallback item={{ name: it.name, section: it.section || 'custom', key: it.key }} compact />}
              />
            ))}
            {!(t.items || []).length && <div className="h-px flex-1 bg-white/10 rounded" />}
          </div>
          <span className="w-4 text-right text-[8px] text-white/35 tabular-nums">{t.count || ''}</span>
        </div>
      ))}
      {total === 0 && (
        <div className="absolute inset-0 flex items-center justify-center text-[10px] text-white/40 pointer-events-none">
          尚未排行
        </div>
      )}
    </div>
  )
}
