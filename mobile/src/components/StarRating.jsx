import { rarityColor } from '../lib/format'

// Rarity stars: show exactly N filled stars, never a grey fifth placeholder.
export default function StarRating({ value, className = '', ...rest }) {
  const n = Math.max(0, Math.min(5, Number(value) || 0))
  return (
    <span
      className={`star-rating ${className}`.trim()}
      style={{ color: rarityColor(n) }}
      aria-label={`${n} 星`}
      {...rest}
    >
      {'★'.repeat(n)}
    </span>
  )
}
