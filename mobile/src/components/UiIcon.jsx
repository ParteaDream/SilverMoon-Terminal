// Original Genshin UI glyphs from public/UI. The PNGs are white shapes with
// alpha; use an <img> rather than a CSS mask because WKWebView drops relative
// mask URLs inside the custom silvermoon:// scheme.
const UI_ICONS = {
  characters: { file: 'UI_JueSe.png' },
  weapons: { file: 'UI_WuQi.png' },
  artifacts: { file: 'UI_ShengYiWu.png' },
  inventory: { file: 'UI_BeiBao.png' },
  foods: { file: 'UI_ShiWu.png' },
  books: { file: 'UI_ShuJi.png' },
  quests: { file: 'UI_RenWu.png' },
  wishes: { file: 'UI_QiYuan.png' },
  challenges: { file: 'UI_TiaoZhan_Swords.png' },
  enemies: { file: 'UI_TiaoZhan.png' },
  data: { file: 'UI_JiaoCheng.png' },
  websites: { file: 'UI_ZhanDian.png', scale: 1.326 },
  settings: { file: 'UI_SheZhi.png' },
  terminal: { file: 'UI_ZhongDuan.png' },
  changelog: { file: 'UI_Changelog.png' },
}

export function UiIcon({ name, size = 20, className = '', style, ...rest }) {
  const def = UI_ICONS[name]
  if (!def) return null
  return (
    <img
      src={`${import.meta.env.BASE_URL}UI/${def.file}`}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={`ui-icon ${className}`}
      style={{
        width: size,
        height: size,
        transform: def.scale && def.scale !== 1 ? `scale(${def.scale})` : undefined,
        ...style,
      }}
      {...rest}
    />
  )
}

export default UiIcon
