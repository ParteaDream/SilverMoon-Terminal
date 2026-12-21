#!/usr/bin/env node
/**
 * 挑战敌人关联层单测：旧字符串解析、变体回挂、默认等级、血量补全、序列化。
 * Run: npm run test:challenge-enemies
 */
import assert from 'node:assert/strict'
import {
  parseEnemyEntry, buildEnemyIndex, resolveEnemy, prepareEnemyRefs,
  serializeEnemyRefs, defaultLevel, formatEnemyHp,
} from '../src/utils/challengeEnemies.mjs'
import { buildPerilousBossHistory } from '../src/utils/perilousBossHistory.mjs'

let passed = 0
function test(name, fn) {
  try { fn(); passed += 1; console.log(`  ✓ ${name}`) } catch (e) {
    console.error(`  ✗ ${name}\n${e.stack}`)
    process.exitCode = 1
  }
}

const index = buildEnemyIndex([
  { id: '123', name_zh: '历经百战的虹彩史莱姆', is_variant: 1, base_id: '20012301', icon: 'UI_Slime' },
  { id: '20012301', name_zh: '虹彩史莱姆', is_variant: 0, icon: 'UI_Slime', category: '地方传奇' },
  { id: '51346', name_zh: '浪涛锚定者', is_variant: 0, icon: 'UI_Whale', category: '异种魔兽' },
  { id: '25134606', name_zh: '浪涛锚定者·狂飙突噬', is_variant: 1, base_id: '51346', icon: 'UI_Whale' },
  { id: '61101', name_zh: '翠翎恐蕈', is_variant: 0, icon: 'UI_Fungus', category: '异种魔兽' },
  { id: '63004', name_zh: '蕴光凛狼', is_variant: 0, icon: 'UI_Wolf', category: '异种魔兽' },
  { id: '61002', name_zh: '狂蔓·圣骸牙兽', is_variant: 0, icon: 'UI_Beast', category: '异种魔兽' },
  { id: '61004', name_zh: '苍雷·圣骸毒蝎', is_variant: 0, icon: 'UI_Scorpion', category: '异种魔兽' },
])

test('解析旧字符串的等级/点号千分位血量', () => {
  assert.deepEqual(parseEnemyEntry('历经百战的厄生古树种 Lv.95/ HP: 890.492'), {
    enemy_id: null, name: '历经百战的厄生古树种', level: 95, hp: 890492,
  })
  assert.equal(parseEnemyEntry('贪食匿叶龙山王 Lv.98 /HP: 1.390.516').hp, 1390516)
  assert.equal(parseEnemyEntry('大天使海兔 LV. 95 / HP: 133.085').level, 95)
  assert.equal(parseEnemyEntry('丘丘水行游侠 851,787').hp, 851787)
})

test('解析注释与无 Lv 的尾巴血量', () => {
  assert.deepEqual(parseEnemyEntry('（以下为其召唤物）'), { note: '（以下为其召唤物）' })
  assert.equal(parseEnemyEntry('遗迹歼击者HP:790305').name, '遗迹歼击者')
  assert.equal(parseEnemyEntry('遗迹歼击者HP:790305').hp, 790305)
})

test('变体名回挂基础怪，且保留显示名', () => {
  assert.equal(resolveEnemy('历经百战的虹彩史莱姆', index).id, '20012301')
  assert.equal(resolveEnemy('25134606', index).name_zh, '浪涛锚定者')
  const refs = prepareEnemyRefs(['历经百战的虹彩史莱姆 Lv. 95 / HP: 6646213'],
    { mode: 'spiral_abyss', chamber: 1, half: 1 }, index, [])
  assert.equal(refs[0].enemy_id, '20012301')
  assert.equal(refs[0].name, '历经百战的虹彩史莱姆')
  assert.equal(refs[0].level, 95)
  assert.equal(refs[0].hp, 6646213)
})

test('无「的」的历经百战前缀与一行多怪拆分', () => {
  assert.equal(resolveEnemy('历经百战凛狼', index).id, '63004')
  const refs = prepareEnemyRefs(['圣骸牙兽 圣骸毒蝎 圣骸赤鹜'], { mode: 'spiral_abyss', chamber: 1 }, index, [])
  assert.equal(refs.length, 3)
  assert.equal(refs.filter(r => r.enemy).length, 2)
})

test('默认等级公式', () => {
  assert.equal(defaultLevel('spiral_abyss', { chamber: 2 }), 98)
  assert.equal(defaultLevel('imaginarium_theater', { key: 'round8' }), 95)
  assert.equal(defaultLevel('imaginarium_theater', { key: 'card2' }), 100)
  assert.equal(defaultLevel('perilous_trail', { difficulty: 'desperate' }), 110)
})

test('从出场记录补等级和血量', () => {
  const appearances = [{
    enemy_id: '20012301', enemy_name: '历经百战的虹彩史莱姆', mode: 'spiral_abyss',
    location: '12层 12-1 上半 · 第一波', level: '95', hp: '6,646,213',
  }, {
    enemy_id: '61101', enemy_name: '翠翎恐蕈', mode: 'imaginarium_theater',
    location: 'Boss 战 1（70s）', level: '', hp: '2,908,663',
  }]
  const abyss = prepareEnemyRefs(['历经百战的虹彩史莱姆'], { mode: 'spiral_abyss', chamber: 1, half: 1 }, index, appearances)
  assert.equal(abyss[0].level, 95)
  assert.equal(abyss[0].hp, 6646213)
  const theater = prepareEnemyRefs(['翠翎恐蕈'], { mode: 'imaginarium_theater', key: 'round3' }, index, appearances)
  assert.equal(theater[0].level, 90)
  assert.equal(theater[0].hp, 2908663)
})

test('玉璃出场血量优先于存档里的测试服血量', () => {
  const appearances = [{
    enemy_id: '20012301', enemy_name: '历经百战的虹彩史莱姆', mode: 'spiral_abyss',
    location: '12层 12-1 上半 · 第一波', level: '95', hp: '6,646,213',
  }]
  const stored = [{ enemy_id: '20012301', name: '历经百战的虹彩史莱姆', level: 95, hp: 890492 }]
  const withAppearance = prepareEnemyRefs(stored, { mode: 'spiral_abyss', chamber: 1, half: 1 }, index, appearances)
  assert.equal(withAppearance[0].hp, 6646213)
  // 玉璃还没收录的期数没有出场记录，保留库里已有的值（可能为空）
  const withoutAppearance = prepareEnemyRefs(stored, { mode: 'spiral_abyss', chamber: 1, half: 1 }, index, [])
  assert.equal(withoutAppearance[0].hp, 890492)
  const emptyStored = prepareEnemyRefs([{ enemy_id: '20012301', name: '历经百战的虹彩史莱姆', level: 95 }], { mode: 'spiral_abyss', chamber: 1, half: 1 }, index, [])
  assert.equal(emptyStored[0].hp, null)
})

test('序列化保留手改名与敌情关联，去掉渲染字段', () => {
  const refs = prepareEnemyRefs(['历经百战的虹彩史莱姆'], { mode: 'spiral_abyss', chamber: 1 }, index, [])
  refs[0].name = '测试·虹彩史莱姆'
  const out = serializeEnemyRefs(refs)
  assert.deepEqual(out[0], { enemy_id: '20012301', name: '测试·虹彩史莱姆', level: 95 })
  assert.equal(out[0].enemy, undefined)
})

test('注释行可以留空并持久化', () => {
  const refs = prepareEnemyRefs([{ note: '' }, '（以下为其召唤物）'], { mode: 'spiral_abyss', chamber: 1 }, index, [])
  assert.deepEqual(refs, [{ note: '' }, { note: '（以下为其召唤物）' }])
  assert.deepEqual(serializeEnemyRefs(refs), [{ note: '' }, { note: '（以下为其召唤物）' }])
})

test('血量格式化', () => {
  assert.equal(formatEnemyHp(6646213), '664.6万')
  assert.equal(formatEnemyHp(123456789), '1.23亿')
  assert.equal(formatEnemyHp('系数 ×2'), '')
})

test('往期 BOSS 按本体名归并，跨期换位置仍是同一只', () => {
  const rows = [
    // 7.3 第 2 位
    { version: '7.3', difficulty: 'treacherous', boss_index: 2, boss_name: '游雪的护刃·疾霆幻鳞', boss_image: 'new.png', boss_level: '100', boss_hp: '1000', details: '短', advantages: '新优势' },
    { version: '7.3', difficulty: 'fearless', boss_index: 2, boss_name: '游雪的护刃·振奋', boss_level: '105', boss_hp: '2000' },
    { version: '7.3', difficulty: 'desperate', boss_index: 2, boss_name: '游雪的护刃·狂飙突噬', boss_level: '110', boss_hp: '3000' },
    // 7.1 第 3 位（期间换过位置）
    { version: '7.1', difficulty: 'treacherous', boss_index: 3, boss_name: '[color=#ef4444][b]游雪的护刃[/b][/color]', boss_image: 'old.png', boss_level: '100', boss_hp: '900', details: '更长的旧版机制说明', advantages: '旧优势' },
    { version: '7.1', difficulty: 'fearless', boss_index: 3, boss_name: '游雪的护刃·振奋', boss_level: '105', boss_hp: '1800' },
    { version: '7.1', difficulty: 'desperate', boss_index: 3, boss_name: '游雪的护刃·狂飙突噬', boss_level: '110', boss_hp: '2700' },
  ]
  const history = buildPerilousBossHistory(rows)
  assert.equal(history.length, 1)
  const item = history[0]
  assert.equal(item.key, '游雪的护刃')
  assert.equal(item.name, '游雪的护刃')
  assert.equal(item.count, 6)
  assert.equal(item.byDiff.treacherous.image, 'new.png')
  assert.equal(item.byDiff.treacherous.details, '更长的旧版机制说明')
  assert.equal(item.byDiff.treacherous.advantages, '新优势')
  assert.equal(item.byDiff.treacherous.name, '游雪的护刃·疾霆幻鳞')
  assert.equal(item.byDiff.treacherous.hp, '1000')
  assert.equal(item.byDiff.treacherous.level, '100')
  assert.equal(item.byDiff.fearless.name, '游雪的护刃·振奋')
  assert.equal(item.byDiff.desperate.hp, '3000')
})

test('最新一期缺的等级/血量用更早一期补，各难度分开记', () => {
  const rows = [
    { version: '7.0', difficulty: 'fearless', boss_index: 1, boss_name: '重拳出击鸭·奋进', boss_level: '', boss_hp: '' },
    { version: '7.0', difficulty: 'desperate', boss_index: 3, boss_name: '重拳出击鸭·狂飙突噬', boss_level: '110', boss_hp: '800' },
    { version: '6.4', difficulty: 'fearless', boss_index: 2, boss_name: '重拳出击鸭', boss_level: '105', boss_hp: '400' },
    { version: '6.4', difficulty: 'treacherous', boss_index: 2, boss_name: '重拳出击鸭', boss_level: '100', boss_hp: '300' },
  ]
  const item = buildPerilousBossHistory(rows)[0]
  assert.equal(item.byDiff.fearless.name, '重拳出击鸭·奋进')
  assert.equal(item.byDiff.fearless.level, '105')
  assert.equal(item.byDiff.fearless.hp, '400')
  assert.equal(item.byDiff.treacherous.hp, '300')
  assert.equal(item.byDiff.desperate.hp, '800')
})

test('最新一期缺的图片 / 信息补充等同难度字段用更早一期兜底', () => {
  const rows = [
    // 7.4 是历史最新版本，但这一期整期没有抓取图片 / 信息补充 / 劣势 / 抗性
    { version: '7.4', difficulty: 'desperate', boss_index: 3, boss_name: '嵌合翼骏狮·摧枯伟力', boss_image: '', advantages: '新优势', disadvantages: '', hidden_info: '', resistances: '', details: '新详情新详情' },
    { version: '7.4', difficulty: 'fearless', boss_index: 3, boss_name: '嵌合翼骏狮·摧枯伟力', boss_image: '', advantages: '', disadvantages: '' },
    // 7.0 第 1 位（当期换过位）有完整信息
    { version: '7.0', difficulty: 'desperate', boss_index: 1, boss_name: '[color=#ef4444]嵌合翼骏狮·摧枯伟力[/color]', boss_image: 'old.png', advantages: '旧优势', disadvantages: '旧劣势', hidden_info: '绝境信息补充', resistances: '{"base":130}', details: '旧详情' },
  ]
  const item = buildPerilousBossHistory(rows)[0]
  assert.equal(item.latest, '7.4')
  assert.equal(item.byDiff.desperate.image, 'old.png')
  assert.equal(item.byDiff.desperate.advantages, '新优势')
  assert.equal(item.byDiff.desperate.disadvantages, '旧劣势')
  assert.equal(item.byDiff.desperate.hidden_info, '绝境信息补充')
  assert.equal(item.byDiff.desperate.resistances, '{"base":130}')
  assert.equal(item.byDiff.desperate.details, '新详情新详情')
  // N4 没有同难度的旧行，不能拿 N6 的图片 / 信息补充来填
  assert.equal(item.byDiff.fearless.image, '')
  assert.equal(item.byDiff.fearless.hidden_info, '')
  assert.equal(item.byDiff.fearless.advantages, '')
})

test('同一版本多难度的名称、图片、机制分别保留，不跨难度混用', () => {
  const rows = [
    { version: '7.3', difficulty: 'treacherous', boss_name: '某 BOSS', boss_image: 'icon.webp', advantages: '高频角色', details: '短说明', hidden_info: '' },
    { version: '7.3', difficulty: 'fearless', boss_name: '某 BOSS', boss_image: 'icon.webp', advantages: '高频角色', details: '短说明', hidden_info: '' },
    { version: '7.3', difficulty: 'desperate', boss_name: '某 BOSS·狂飙突噬', boss_image: 'banner.png', advantages: '高频角色\n星烁反应角色', details: '更长的绝境说明', hidden_info: 'N6 信息补充' },
  ]
  const item = buildPerilousBossHistory(rows)[0]
  assert.equal(item.byDiff.treacherous.image, 'icon.webp')
  assert.equal(item.byDiff.fearless.image, 'icon.webp')
  assert.equal(item.byDiff.desperate.image, 'banner.png')
  assert.equal(item.byDiff.treacherous.advantages, '高频角色')
  assert.equal(item.byDiff.desperate.advantages, '高频角色\n星烁反应角色')
  assert.equal(item.byDiff.treacherous.details, '短说明')
  assert.equal(item.byDiff.desperate.details, '更长的绝境说明')
  assert.equal(item.byDiff.treacherous.hidden_info, '')
  assert.equal(item.byDiff.desperate.hidden_info, 'N6 信息补充')
  assert.equal(item.byDiff.desperate.name, '某 BOSS·狂飙突噬')
})

test('N4/N5 图片不是 N6 横幅：新版被误写横幅时退回同难度更早的怪物图标', () => {
  const rows = [
    // 7.4 的 N4/N5 被旧版「复用」错误写入 N6 的横幅图和信息补充
    { version: '7.4', difficulty: 'fearless', boss_name: '嵌合翼骏狮·摧枯伟力', boss_image: 'UI_Img_LeyLineChallenge_Chimera_Manticore.png', hidden_info: 'N6 信息补充' },
    { version: '7.4', difficulty: 'treacherous', boss_name: '嵌合翼骏狮·激荡', boss_image: 'UI_Img_LeyLineChallenge_Chimera_Manticore.png', hidden_info: 'N6 信息补充' },
    // 7.0 同难度有正确的怪物图标
    { version: '7.0', difficulty: 'fearless', boss_name: '嵌合翼骏狮·摧枯伟力', boss_image: 'UI_MonsterIcon_Chimera_Manticore.webp' },
    { version: '7.0', difficulty: 'treacherous', boss_name: '嵌合翼骏狮·激荡', boss_image: 'UI_MonsterIcon_Chimera_Manticore.webp' },
    { version: '7.4', difficulty: 'desperate', boss_name: '嵌合翼骏狮·摧枯伟力', boss_image: 'UI_Img_LeyLineChallenge_Chimera_Manticore.png', hidden_info: 'N6 信息补充' },
  ]
  const item = buildPerilousBossHistory(rows)[0]
  assert.equal(item.byDiff.fearless.image, 'UI_MonsterIcon_Chimera_Manticore.webp')
  assert.equal(item.byDiff.treacherous.image, 'UI_MonsterIcon_Chimera_Manticore.webp')
  assert.equal(item.byDiff.desperate.image, 'UI_Img_LeyLineChallenge_Chimera_Manticore.png')
  assert.equal(item.byDiff.fearless.hidden_info, '')
  assert.equal(item.byDiff.treacherous.hidden_info, '')
  assert.equal(item.byDiff.desperate.hidden_info, 'N6 信息补充')
})

test('N4/N5 只有 N6 横幅时留空；自定义图片仍照常使用', () => {
  const history = buildPerilousBossHistory([
    { version: '7.4', difficulty: 'fearless', boss_name: '某 BOSS', boss_image: 'UI_Img_LeyLineChallenge_X.png' },
    { version: '7.4', difficulty: 'treacherous', boss_name: '某 BOSS', boss_image: 'custom.png' },
  ])
  const item = history[0]
  assert.equal(item.byDiff.fearless.image, '')
  assert.equal(item.byDiff.treacherous.image, 'custom.png')
})

test('不同本体名的 BOSS 不会合在一起，按出现次数排序', () => {
  const rows = [
    { version: '7.3', difficulty: 'desperate', boss_index: 1, boss_name: '甲·狂飙突噬' },
    { version: '7.2', difficulty: 'desperate', boss_index: 2, boss_name: '乙·狂飙突噬' },
    { version: '7.2', difficulty: 'fearless', boss_index: 3, boss_name: '乙' },
    { version: '7.2', difficulty: 'desperate', boss_index: 3, boss_name: '甲' },
  ]
  const history = buildPerilousBossHistory(rows)
  assert.deepEqual(history.map(x => x.key), ['甲', '乙'])
  assert.deepEqual(history.map(x => x.count), [2, 2])
  assert.deepEqual(buildPerilousBossHistory([{ boss_name: '' }, null]), [])
})

console.log(`\n挑战敌人关联：${passed} 项通过`)
