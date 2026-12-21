#!/usr/bin/env node
/**
 * 辅助源纯逻辑回归：
 *   - devalue 扁平数组里的「字面量整数」不能被当成引用（否则 _id:0 会变成路由状态）
 *   - HTML 富文本清洗
 *   - 敌情目录：王国/分组/模板 → enemies，HTML 名称清洗、版本号分类改名
 *   - 补空规则：已有值绝不覆盖，只补缺失字段
 *   - 玉璃深境螺旋 → nanoka tower 形状
 */
const assert = require('assert');
const aux = require('../electron/aux-sources.cjs');

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

function jsonResponse(value) {
  return { ok: true, text: async () => JSON.stringify(value) };
}

test('htmlToText 去标签并保留换行', () => {
  assert.strictEqual(aux.htmlToText('第一行<br>第二行 <color style="x">红</color>'), '第一行\n第二行 红');
});

test('devalue 解析：字面量整数不递归', () => {
  const arr = [{ a: 1, b: 2 }, 42, 0];
  const value = aux.resolveNuxtArray(arr, 0);
  assert.deepStrictEqual(value, { a: 42, b: 0 });
});

test('devalue 解析：循环引用返回 null 而不栈溢出', () => {
  const arr = [{}];
  arr[0].self = 0;
  const value = aux.resolveNuxtArray(arr, 0);
  assert.strictEqual(value.self, null);
});

test('buildEnemyCatalog 清洗名称、版本号分类改名', () => {
  const catalog = aux.buildEnemyCatalog({
    Kingdoms: [{ _id: 11, label: '7.2' }, { _id: 9, label: '值得铭记的强敌' }],
    KingdomMons: {
      11: [{ Name: '地方传奇', Monsters: [1] }],
      9: [{ Name: '首领', Monsters: [2] }],
    },
    Templates: {
      1: { _id: 1001, Name: "<color>古岩龙蜥</color>", Icon: 'UI_1' },
      2: { _id: 1002, Name: '急冻树', Icon: 'UI_2' },
    },
  });
  assert.strictEqual(catalog.enemies.length, 2);
  assert.strictEqual(catalog.enemies[0].name_zh, '古岩龙蜥');
  assert.strictEqual(catalog.categories[0].label, '其他（7.2）');
  assert.ok(catalog.enemies[0].type.includes('地方传奇'));
});

test('normalizeAux 识别 mihoyoWiki / alioth', () => {
  assert.deepStrictEqual(aux.normalizeAux({ auxSources: ['alioth'] }), { useAlioth: true, useObc: false, ids: ['alioth'] });
  assert.strictEqual(aux.normalizeAux({ auxSources: ['mihoyoWiki'] }).useObc, true);
  assert.strictEqual(aux.normalizeAux({}).useAlioth, false);
});

test('supplementWeapon 只补空、不覆盖已有故事', async () => {
  const fakeFetch = async (url) => {
    if (url.includes('/weapon/999.json')) {
      return jsonResponse({
        SkillName: '测试被动',
        Skill: ['<b>精炼描述</b>'],
        Desc: '武器简介',
        Story: ['<p>玉璃故事</p>'],
      });
    }
    return jsonResponse({});
  };
  const data = { id: 999, name_zh: '测试武器', story_zh: '已有故事' };
  const filled = await aux.supplementWeapon(data, { auxSources: ['alioth'] }, fakeFetch);
  assert.strictEqual(data.story_zh, '已有故事');
  assert.strictEqual(data.passive_name_zh, '测试被动');
  assert.strictEqual(data.passive_description_zh, '精炼描述');
  assert.strictEqual(data.description_zh, '武器简介');
  assert.deepStrictEqual(filled.sort(), ['description_zh', 'passive_description_zh', 'passive_name_zh'].sort());
});

test('aliothAbyssToNanoka 生成第 12 层三间上下半', () => {
  const detail = {
    Blessings: [{ Name: '测试渊月', Desc: '<p>祝福</p>' }],
    Monsters: { 1: { Name: '<color>丘丘人</color>' } },
    Floors: [{
      Index: 12,
      Chambers: [
        { Index: 1, Half: 1, Level: 90, Waves: [{ Monsters: [{ ID: 1, HP: 1000 }] }] },
        { Index: 1, Half: 2, Level: 90, Waves: [{ Monsters: [{ ID: 1, HP: 2000 }] }] },
      ],
    }],
  };
  const data = aux.aliothAbyssToNanoka(detail, { id: 60, name: '第60期' });
  assert.strictEqual(data.leyline.name, '第60期');
  assert.strictEqual(data.floor['12'].room['1'].first[0].name, '丘丘人');
  assert.strictEqual(data.floor['12'].room['1'].second[0].hp, 2000);
  assert.strictEqual(data.floor['12'].room['1'].level, 90);
});

test('玉璃深境螺旋输出能被 parseTowerDetail 消费', async () => {
  const detail = {
    Blessings: [{ Name: '测试渊月', Desc: '<p>祝福</p>' }],
    Monsters: { 1: { Name: '丘丘人' } },
    Floors: [{
      Index: 12,
      Chambers: [
        { Index: 1, Half: 1, Level: 90, Waves: [{ Monsters: [{ ID: 1, HP: 1000 }] }] },
        { Index: 2, Half: 1, Level: 92, Waves: [{ Monsters: [{ ID: 1, HP: 3000 }] }] },
        { Index: 3, Half: 1, Level: 95, Waves: [{ Monsters: [{ ID: 1, HP: 5000 }] }] },
      ],
    }],
  };
  const data = aux.aliothAbyssToNanoka(detail, { id: 60, name: '第60期' });
  const { parseTowerDetail } = await import('../src/utils/challengeCrawl.js');
  const parsed = parseTowerDetail(data);
  assert.strictEqual(parsed.form.name_zh, '第60期');
  assert.deepStrictEqual(parsed.children.chambers.map(c => c.chamber), [1, 2, 3]);
  assert.ok(parsed.children.chambers[0].upper[0].includes('/ HP: 1.000'));
  assert.strictEqual(data.floor['12'].room['1'].first.length, 1);
  assert.strictEqual(data.floor['12'].room['2'].first[0].hp, 3000);
  assert.strictEqual(data.floor['12'].room['3'].level, 95);
});

test('nanoka 深境螺旋不写测试服血量，祝福剥离标记', async () => {
  const detail = {
    leyline: { name: '测试期', desc: '<color=#F39000FF>释放冲击波</color>，造成伤害。' },
    floor: { '12': { room: { '1': { level: 95, first: [{ name: '丘丘人', hp: 890492 }], second: [] } } } },
  };
  const { parseTowerDetail } = await import('../src/utils/challengeCrawl.js');
  const nanoka = parseTowerDetail(detail, { source: 'nanoka' });
  assert.strictEqual(nanoka.children.chambers[0].upper[0], '丘丘人 Lv. 95');
  assert.strictEqual(nanoka.form.moon_blessing, '释放冲击波，造成伤害。');
  // 玉璃来源才写血量（千分位用点号）
  const alioth = parseTowerDetail({ ...detail, _auxSource: 'alioth' });
  assert.ok(alioth.children.chambers[0].upper[0].includes('/ HP: 890.492'));
});

test('supplementArtifact 按 Icon 后缀映射五部位', async () => {
  const fakeFetch = async () => ({
    ok: true,
    text: async () => `<script type="application/json" id="__NUXT_DATA__">${JSON.stringify([
      { data: 1 },
      { ID: 15048, Name: '冰套', Skill: [{ Num: 2, Extra: '两件套' }], Pieces: [{ Icon: 'UI_RelicIcon_15048_1', Name: '空之杯', Desc: '杯描述', Story: '杯故事' }] },
    ])}</script>`,
  });
  const data = { id: 15048, name_zh: '冰套' };
  await aux.supplementArtifact(data, { auxSources: ['alioth'] }, fakeFetch);
  assert.strictEqual(data.two_piece_bonus, '两件套');
  assert.strictEqual(data.goblet_name_zh, '空之杯');
  assert.strictEqual(data.goblet_story_zh, '杯故事');
});

(async () => {
  let failed = 0;
  for (const item of tests) {
    try {
      await item.fn();
      console.log(`✓ ${item.name}`);
    } catch (e) {
      failed++;
      console.error(`✗ ${item.name}\n  ${e.message}`);
    }
  }
  if (failed > 0) process.exit(1);
  console.log(`\n${tests.length} 项辅助源测试通过`);
})();
