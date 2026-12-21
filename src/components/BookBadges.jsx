// ═════════════════════════════════════════════════════════════════
// BookBadges.jsx — 书籍的「体裁 / 国家」小徽章
//
// 单独成文件是为了断开 BooksPage ↔ BookDetailPage 的循环 import：
// 详情栏要复用列表页的徽章，而列表页要引入详情栏组件，两边互相 import
// 虽然靠函数声明提升能跑，但求值顺序一变就会变成 "Cannot access X before
// initialization"，属于随时会炸的隐患。
// ═════════════════════════════════════════════════════════════════
import { splitMulti, genreStyle, countryStyle } from '../utils/bookMeta'

export function GenreBadge({ genre }) {
  const list = splitMulti(genre)
  if (list.length === 0) return null
  return (
    <span className="flex items-center gap-1 flex-wrap">
      {list.map(g => (
        <span key={g} className={`inline-block text-[10px] px-2 py-0.5 rounded-full border ${genreStyle(g)}`}>{g}</span>
      ))}
    </span>
  )
}

export function CountryBadge({ country }) {
  const list = splitMulti(country)
  if (list.length === 0) return null
  return (
    <span className="flex items-center gap-1 flex-wrap">
      {list.map(c => (
        <span key={c} className={`inline-block text-[10px] px-2 py-0.5 rounded-full border ${countryStyle(c)}`}>{c}</span>
      ))}
    </span>
  )
}
