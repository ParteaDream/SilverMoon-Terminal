/**
 * test-character-outfit.mjs — 角色时装图片映射的回归测试
 *
 * 覆盖 nanoka 7.3.50 的真实数据结构（甘雨 / 刻晴，`costume` 为数组）与旧格式。
 * 断言的核心是：`image` 必须是全身立绘、`avatar_image` 才是方形头像，
 * 两者不能互相顶替 —— 甘雨「玄玉瑶芳」、刻晴「霓裾翩跹」曾被错写成
 * image=UI_AvatarIcon_*、avatar_image 为空，角色页主图直接变成头像。
 *
 * 运行：node scripts/test-character-outfit.mjs
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  parseOutfits,
  costumeImageFromAvatarIcon,
  splashImageFromAvatarIcon,
} = require('../electron/character-outfit.cjs');

// ── 真实数据：https://static.nanoka.cc/gi/7.3.50/zh/character/10000037.json ──
const GANYU_COSTUMES = [
  { id: 203701, name: '玄玉瑶芳', desc: '{RUBY#[S]穿着方式：全身}……', icon: 'UI_AvatarIcon_GanyuCostumeYu', quality: 4 },
  { id: 203700, name: '霜麟聚露', desc: '', icon: '', quality: 0 },
];

// ── 真实数据：https://static.nanoka.cc/gi/7.3.50/zh/character/10000042.json ──
const KEQING_COSTUMES = [
  { id: 204200, name: '雷雳寰宇', desc: '', icon: '', quality: 0 },
  { id: 204201, name: '霓裾翩跹', desc: '刻晴的装扮。', icon: 'UI_AvatarIcon_KeqingCostumeFeather', quality: 4 },
];

let failed = 0;
function check(label, fn) {
  try {
    fn();
    console.log(`  ✓ ${label}`);
  } catch (err) {
    failed += 1;
    console.log(`  ✗ ${label}\n      ${String(err.message).split('\n').join('\n      ')}`);
  }
}

console.log('命名派生');
check('UI_AvatarIcon_X → UI_Costume_X', () => {
  assert.equal(costumeImageFromAvatarIcon('UI_AvatarIcon_GanyuCostumeYu'), 'UI_Costume_GanyuCostumeYu');
  assert.equal(
    costumeImageFromAvatarIcon('Char-Costume-AvatarIcon/UI_AvatarIcon_KeqingCostumeFeather.png'),
    'UI_Costume_KeqingCostumeFeather',
  );
});
check('角色 icon → UI_Gacha_AvatarImg_*', () => {
  assert.equal(splashImageFromAvatarIcon('UI_AvatarIcon_Ganyu'), 'UI_Gacha_AvatarImg_Ganyu');
  assert.equal(splashImageFromAvatarIcon(''), '');
});

console.log('甘雨（数组格式）');
check('默认时装排在第一位且不占头像位', () => {
  const rows = parseOutfits(GANYU_COSTUMES, { characterIcon: 'UI_AvatarIcon_Ganyu' });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].is_default, 1);
  assert.equal(rows[0].name_zh, '霜麟聚露');
  assert.equal(rows[0].image, 'UI_Gacha_AvatarImg_Ganyu.webp');
  assert.equal(rows[0].avatar_image, '');
});
check('非默认时装：image=全身立绘，avatar_image=方形头像', () => {
  const rows = parseOutfits(GANYU_COSTUMES, { characterIcon: 'UI_AvatarIcon_Ganyu' });
  const outfit = rows.find((r) => r.name_zh === '玄玉瑶芳');
  assert.equal(outfit.is_default, 0);
  assert.equal(outfit.image, 'UI_Costume_GanyuCostumeYu.webp');
  assert.equal(outfit.avatar_image, 'UI_AvatarIcon_GanyuCostumeYu.webp');
});
check('描述里的颜色标记交给 convertColorMarkup', () => {
  const seen = [];
  const rows = parseOutfits(GANYU_COSTUMES, { convertColorMarkup: (t) => (seen.push(t), t.toUpperCase()) });
  assert.equal(seen.length, 2, '每条时装各转换一次，空描述也要走');
  assert.ok(seen.some((t) => t.startsWith('{RUBY')));
  assert.ok(rows.some((r) => r.description_zh.startsWith('{RUBY')));
});

console.log('刻晴（默认时装在后）');
check('排序后默认时装仍在首位', () => {
  const rows = parseOutfits(KEQING_COSTUMES, { characterIcon: 'UI_AvatarIcon_Keqing' });
  assert.equal(rows[0].is_default, 1);
  assert.equal(rows[0].image, 'UI_Gacha_AvatarImg_Keqing.webp');
  assert.equal(rows[0].avatar_image, '');
  assert.equal(rows[1].image, 'UI_Costume_KeqingCostumeFeather.webp');
  assert.equal(rows[1].avatar_image, 'UI_AvatarIcon_KeqingCostumeFeather.webp');
});

console.log('旧格式 { default_costume, costume_list }');
check('字段语义与数组格式一致', () => {
  const rows = parseOutfits(
    {
      default_costume: { name: '默认', desc: '', icon: '' },
      costume_list: [{ name: '春日', desc: '描述', icon: 'UI_AvatarIcon_AyakaCostumeFruhling' }],
    },
    { characterIcon: 'UI_AvatarIcon_Ayaka' },
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[0].is_default, 1);
  assert.equal(rows[0].image, 'UI_Gacha_AvatarImg_Ayaka.webp');
  assert.equal(rows[1].image, 'UI_Costume_AyakaCostumeFruhling.webp');
  assert.equal(rows[1].avatar_image, 'UI_AvatarIcon_AyakaCostumeFruhling.webp');
});

console.log('边界');
check('没有时装数据时返回空数组', () => {
  assert.deepEqual(parseOutfits(undefined), []);
  assert.deepEqual(parseOutfits({}), []);
  assert.deepEqual(parseOutfits([]), []);
});
check('没有角色 icon 时默认时装 image 留空，不猜', () => {
  const rows = parseOutfits(KEQING_COSTUMES);
  assert.equal(rows[0].image, '');
  assert.equal(rows[0].avatar_image, '');
});

if (failed > 0) {
  console.error(`\n${failed} 项失败`);
  process.exit(1);
}
console.log('\n全部通过');
