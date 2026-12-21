import { useMemo } from 'react'
import { Search, Swords, User } from 'lucide-react'
import { entityImage } from '../../utils/trainCalcRepo'
import { LazyImg, rarityPlate } from './shared'

/**
 * 实体选择列表（角色 / 武器共用）
 * 与旧版一致的网格布局：头像 + 名称，顶部搜索
 *
 * 缩略图是固定方框（56×56），所以取图必须走 entityImage：
 * 武器用装备小图标（256×256 方图），不能用抽卡大图（512×1024，object-cover 只剩中段一截）。
 */
export default function EntityPicker({ mode, items, search, onSearch, onPick }) {
  const filtered = useMemo(() => {
    const q = search.trim()
    if (!q) return items
    return items.filter(it => (it.name_zh || '').includes(q) || String(it.id).includes(q))
  }, [items, search])

  return (
    <>
      <div className="px-4 py-3 border-b border-white/5 bg-surface-800/30">
        <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-surface-700/50">
          <Search className="w-3.5 h-3.5 text-surface-500" />
          <input
            value={search}
            onChange={e => onSearch(e.target.value)}
            placeholder={mode === 'weapon' ? '搜索武器…' : '搜索角色…'}
            aria-label={mode === 'weapon' ? '搜索武器' : '搜索角色'}
            className="flex-1 bg-transparent text-sm text-surface-200 placeholder-surface-600 outline-none"
          />
          {search && (
            <button type="button" onClick={() => onSearch('')}
              className="text-[10px] text-surface-500 hover:text-surface-200 px-1 rounded">清除</button>
          )}
        </div>
      </div>
      <div className="flex-1 overflow-auto p-3">
        {filtered.length === 0 ? (
          <p className="text-center text-[11px] text-surface-600 pt-8">
            没有匹配的{mode === 'weapon' ? '武器' : '角色'}
          </p>
        ) : (
          <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(58px, 1fr))' }}>
            {filtered.map(it => (
              <button
                key={it.id}
                type="button"
                data-tc="picker-item"
                data-tc-id={it.id}
                data-tc-name={it.name_zh}
                onClick={() => onPick(it)}
                title={`${it.name_zh}${it.weapon_type ? ` · ${it.weapon_type}` : ''}`}
                /* 悬停用「卡片放大」表达：旧写法是 hover:brightness-125 —— 整张卡（含头像）
                   一起提亮，头像本来就偏白，一提亮就是"曝光过度"。
                   relative + hover:z-10 让放大后的卡片压住相邻卡片，不被后画的邻居切掉。 */
                className={`relative flex flex-col items-center gap-1 p-1.5 rounded-xl border will-change-transform
                  transition-[transform,box-shadow] duration-150 ease-out
                  ${rarityPlate(it.rarity)}
                  hover:z-10 hover:scale-[1.08] hover:shadow-lg hover:shadow-black/40
                  focus-visible:z-10 focus-visible:scale-[1.08]`}
              >
                <div className="w-14 h-14 rounded-lg bg-surface-800/50 flex items-center justify-center overflow-hidden">
                  <LazyImg
                    name={entityImage(it, mode)}
                    className="w-full h-full object-cover"
                    fallback={<span className="text-xs text-surface-500">{(it.name_zh || '?')[0]}</span>}
                  />
                </div>
                <span className="text-[11px] text-surface-300 text-center leading-tight line-clamp-2">{it.name_zh}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="px-3 py-1.5 border-t border-white/5 flex items-center justify-between text-[10px] text-surface-600">
        <span>{filtered.length} / {items.length} 项</span>
        <span className="flex items-center gap-1">
          {mode === 'weapon' ? <Swords className="w-3 h-3" /> : <User className="w-3 h-3" />}
          计算区间与已有材料会自动保存
        </span>
      </div>
    </>
  )
}
