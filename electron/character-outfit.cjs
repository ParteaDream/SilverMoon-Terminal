/**
 * character-outfit.cjs — 角色「时装」解析（主进程爬虫与单测共用）
 *
 * 单独成文件的原因和 release-date.cjs 一样：这套命名规则要能被 node
 * 直接跑测试（main.js 依赖 Electron，无法在纯 node 里 require），
 * 而爬虫与测试必须用完全一致的规则，否则测过的和跑起来的不是同一份逻辑。
 *
 * ── 图片命名约定（nanoka CDN） ──
 *     UI_AvatarIcon_<时装名>       256×256  方形头像     → character_outfits.avatar_image
 *     UI_Costume_<时装名>         2048×1024 全身立绘     → character_outfits.image
 *     UI_Gacha_AvatarImg_<角色名>  角色立绘（默认时装用） → character_outfits.image
 *
 * ── 为什么不能直接拿 icon 当 image ──
 * nanoka 的 `chara_info.costume[*].icon` 给的是 `UI_AvatarIcon_*` 头像，
 * 不带 `UI_Costume_*` 全身图。若原样写进 image，角色页主图会变成方形头像、
 * avatar_image 反而为空（甘雨「玄玉瑶芳」、刻晴「霓裾翩跹」曾如此）。
 * 所以非默认时装必须按前缀派生全身图，头像另存到 avatar_image。
 */

/** nanoka 时装数据缺失时可用的占位名 */
const DEFAULT_OUTFIT_NAME = '默认时装';

/** `A/B/C.png` → `C`（去目录、去任意图片扩展名） */
function baseName(icon) {
  const raw = String(icon || '').trim().replace(/\\/g, '/');
  const file = raw.slice(raw.lastIndexOf('/') + 1);
  return file.replace(/\.(png|webp|jpe?g|gif|bmp|svg)$/i, '');
}

/** 非默认时装：`UI_AvatarIcon_GanyuCostumeYu` → `UI_Costume_GanyuCostumeYu` */
function costumeImageFromAvatarIcon(icon) {
  const name = baseName(icon);
  if (!name) return '';
  if (name.startsWith('UI_Costume_')) return name;
  const m = name.match(/^UI_AvatarIcon_(.+)$/);
  return `UI_Costume_${m ? m[1] : name}`;
}

/** 默认时装：角色 `UI_AvatarIcon_Ganyu` → 立绘 `UI_Gacha_AvatarImg_Ganyu` */
function splashImageFromAvatarIcon(icon) {
  const name = baseName(icon);
  if (!name) return '';
  const m = name.match(/^UI_AvatarIcon_(.+)$/);
  return m ? `UI_Gacha_AvatarImg_${m[1]}` : '';
}

/** 统一加上 CDN 上实际使用的扩展名，并拒绝把非图片字段写进来 */
function asImageFile(name) {
  if (!name) return '';
  return /\.(png|webp|jpe?g|gif|bmp|svg)$/i.test(name) ? name : `${name}.webp`;
}

/**
 * 解析 `chara_info.costume` 为 character_outfits 行数组。
 *
 * @param {object|Array} costumes  新格式为数组；旧格式为 { default_costume, costume_list }
 * @param {object} [options]
 * @param {string} [options.characterIcon] 角色头像 icon，用于给默认时装派生立绘
 * @param {(text: string) => string} [options.convertColorMarkup] 富文本颜色标记转换（默认原样返回）
 * @returns {Array<{name_zh: string, description_zh: string, image: string, avatar_image: string, is_default: number}>}
 */
function parseOutfits(costumes, options = {}) {
  const convert = typeof options.convertColorMarkup === 'function'
    ? options.convertColorMarkup
    : (text) => text;
  const defaultSplash = asImageFile(splashImageFromAvatarIcon(options.characterIcon));
  const list = [];

  if (Array.isArray(costumes)) {
    // 新格式：数组，quality===0 或 无 icon 的是默认时装（排在首位）
    const sorted = [...costumes].sort((a, b) => {
      const aDef = !a.icon || a.quality === 0 ? 1 : 0;
      const bDef = !b.icon || b.quality === 0 ? 1 : 0;
      return bDef - aDef;
    });
    sorted.forEach((cs) => {
      const isDefault = !cs.icon || cs.quality === 0;
      list.push({
        name_zh: cs.name || (isDefault ? DEFAULT_OUTFIT_NAME : ''),
        description_zh: convert(cs.desc || ''),
        image: isDefault
          ? defaultSplash
          : asImageFile(costumeImageFromAvatarIcon(cs.icon)),
        avatar_image: isDefault ? '' : asImageFile(baseName(cs.icon)),
        is_default: isDefault ? 1 : 0,
      });
    });
    return list;
  }

  // 旧格式兼容：{ default_costume, costume_list }
  const legacy = costumes || {};
  if (legacy.default_costume) {
    list.push({
      name_zh: legacy.default_costume.name || DEFAULT_OUTFIT_NAME,
      description_zh: convert(legacy.default_costume.desc || ''),
      image: defaultSplash,
      avatar_image: '',
      is_default: 1,
    });
  }
  (legacy.costume_list || []).forEach((cs) => {
    list.push({
      name_zh: cs.name || '',
      description_zh: convert(cs.desc || ''),
      image: asImageFile(costumeImageFromAvatarIcon(cs.icon)),
      avatar_image: asImageFile(baseName(cs.icon)),
      is_default: 0,
    });
  });
  return list;
}

module.exports = {
  DEFAULT_OUTFIT_NAME,
  baseName,
  costumeImageFromAvatarIcon,
  splashImageFromAvatarIcon,
  parseOutfits,
};
