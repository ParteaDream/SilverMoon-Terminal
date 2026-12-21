/**
 * 旅记 · 纯逻辑单测（node scripts/test-quest-content.mjs）
 *
 * 校验任务类型、图标 URL 兜底、引用 / 问 AI 预填与对话分组，
 * 保证目录页与阅读页拿到的数据结构稳定。
 */
import assert from 'node:assert/strict';
import {
  QUEST_TYPES,
  QUEST_TYPE_KEYS,
  questType,
  questIconUrl,
  questIconRemoteUrl,
  formatNumber,
  questArchiveUrl,
  buildQuestCitation,
  buildQuestAiPrompt,
  roleTone,
  parseLines,
  cleanQuestText,
  rewardName,
  buildQuestFlow,
  groupQuestFlow,
} from '../src/utils/questMeta.mjs';

let passed = 0;
const cases = [];
function test(name, fn) { cases.push({ name, fn }); }
function run() {
  for (const item of cases) {
    try {
      item.fn();
      passed += 1;
      console.log(`✓ ${item.name}`);
    } catch (error) {
      console.error(`✗ ${item.name}`);
      console.error(error?.stack || error);
      process.exitCode = 1;
    }
  }
  console.log(`\n${passed}/${cases.length} 通过`);
}

test('五类任务按官方顺序且键完整', () => {
  assert.deepEqual(QUEST_TYPE_KEYS, ['aq', 'lq', 'eq', 'wq', 'iq']);
  assert.deepEqual(QUEST_TYPES.map(t => t.label), ['魔神任务', '传说任务', '活动任务', '世界任务', '委托']);
  assert.equal(questType('aq').label, '魔神任务');
  assert.equal(questType('unknown').label, '其他任务');
});

test('章节图标：本地优先、远程兜底，空值安全', () => {
  assert.equal(questIconUrl('UI_ChapterIcon_Liyue'), 'local-media://UI_ChapterIcon_Liyue');
  assert.equal(questIconRemoteUrl('UI_ChapterIcon_Liyue'), 'https://gi.yatta.moe/assets/UI/chapter/UI_ChapterIcon_Liyue.png');
  assert.equal(questIconUrl(''), null);
  assert.equal(questIconRemoteUrl(''), '');
  assert.equal(questIconUrl('UI_ChapterIcon_../../etc/passwd'), null);
});

test('数字与档案 URL', () => {
  assert.equal(formatNumber(1737), '1737');
  assert.equal(formatNumber(12000), '1.2 万');
  assert.equal(formatNumber(null), '0');
  assert.equal(questArchiveUrl('https://gi.yatta.moe/chs/archive/quest', '2001'), 'https://gi.yatta.moe/chs/archive/quest/2001');
  assert.equal(questArchiveUrl('https://gi.yatta.moe', '2001'), 'https://gi.yatta.moe/chs/archive/quest/2001');
  assert.equal(questArchiveUrl('', '2001'), 'https://gi.yatta.moe/chs/archive/quest/2001');
});

test('引用文本带章节 / 任务 / 来源', () => {
  const cite = buildQuestCitation({
    chapter: { id: '2001', title: '第一章：海盗秘宝', type: 'lq' },
    site: 'https://gi.yatta.moe/chs/archive/quest',
  });
  assert.ok(cite.includes('「旅记」'));
  assert.ok(cite.includes('第一章：海盗秘宝'));
  assert.ok(cite.includes('传说任务'));
  assert.ok(cite.includes('gi.yatta.moe/chs/archive/quest/2001'));
});

test('问 AI 预填带任务上下文且不自动补答案', () => {
  const prompt = buildQuestAiPrompt({
    chapter: { id: '2001', title: '第一章：海盗秘宝', type: 'lq' },
    quest: { title: '海盗秘宝' },
    step: { title: '凯亚的谜题' },
    site: 'https://gi.yatta.moe/chs/archive/quest',
  });
  assert.ok(prompt.includes('「旅记」'));
  assert.ok(prompt.includes('第一章：海盗秘宝'));
  assert.ok(prompt.includes('海盗秘宝'));
  assert.ok(prompt.includes('凯亚的谜题'));
  assert.ok(prompt.includes('https://gi.yatta.moe/chs/archive/quest/2001'));
});

test('台词解析容忍坏 JSON 与非数组', () => {
  assert.deepEqual(parseLines('[{"text":"a"}]'), [{ text: 'a' }]);
  assert.deepEqual(parseLines('not-json'), []);
  assert.deepEqual(parseLines('{"a":1}'), []);
  assert.deepEqual(parseLines(null), []);
});

test('正文清洗：去 # 前缀、解析性别占位符', () => {
  assert.equal(
    cleanQuestText('#而且，{MATEAVATAR#SEXPRO[INFO_MALE_PRONOUN_BROTHER|INFO_FEMALE_PRONOUN_SISTER]}的消息。'),
    '而且，哥哥的消息。',
  );
  assert.equal(cleanQuestText('{NICKNAME}出发了。'), '旅行者出发了。');
  assert.equal(cleanQuestText('<color=#FF0000>红字</color>'), '红字');
  assert.equal(cleanQuestText('七天神像1解锁$HIDDEN'), '七天神像1解锁');
  assert.equal(cleanQuestText('离开区域失败回滚 #HIDDEN'), '离开区域失败回滚');
});

test('对话流：选项就地插入、可切换、合流只出现一次', () => {
  const lines = [
    { dialogKey: '1', role: '派蒙', text: '到了吗？', kind: 'dialog', next: '2' },
    { dialogKey: '2', role: '旅人', text: '', kind: 'choice', next: '', options: [
      { text: '到了。', next: '3' },
      { text: '再找找。', next: '4' },
    ] },
    { dialogKey: '3', role: '凯亚', text: '第一条分支。', kind: 'dialog', next: '5' },
    { dialogKey: '4', role: '凯亚', text: '第二条分支。', kind: 'dialog', next: '5' },
    { dialogKey: '5', role: '凯亚', text: '合流。', kind: 'dialog', next: '' },
  ];
  const first = buildQuestFlow(lines, {});
  assert.deepEqual(first.map(item => item.kind === 'choice' ? `choice:${item.selected}` : item.line.text),
    ['到了吗？', 'choice:0', '第一条分支。', '合流。']);
  const second = buildQuestFlow(lines, { 2: 1 });
  assert.deepEqual(second.map(item => item.kind === 'choice' ? `choice:${item.selected}` : item.line.text),
    ['到了吗？', 'choice:1', '第二条分支。', '合流。']);
  const groups = groupQuestFlow(second);
  assert.equal(groups.filter(g => g.type === 'choice').length, 1);
  assert.equal(groups.filter(g => g.type === 'lines' && g.items.some(i => i.text === '合流。')).length, 1);
});

test('对话流：跳过选项回显的重复旅人台词', () => {
  const lines = [
    { dialogKey: '1', role: '派蒙', text: '你想说什么？', kind: 'dialog', next: '2' },
    { dialogKey: '2', role: '旅人', text: '', kind: 'choice', next: '', options: [{ text: '走吧。', next: '3' }] },
    { dialogKey: '3', role: '旅人', text: '走吧。', kind: 'dialog', next: '4' },
    { dialogKey: '4', role: '派蒙', text: '好。', kind: 'dialog', next: '' },
  ];
  const flow = buildQuestFlow(lines, {});
  assert.deepEqual(flow.map(item => item.kind === 'choice' ? 'choice' : item.line.text), ['你想说什么？', 'choice', '好。']);
});

test('奖励名称：ID 映射与同步名优先', () => {
  assert.equal(rewardName({ id: 201 }), '原石');
  assert.equal(rewardName({ id: 202 }), '摩拉');
  assert.equal(rewardName({ id: 101 }), '角色经验');
  assert.equal(rewardName({ id: 102 }), '冒险阅历');
  assert.equal(rewardName({ id: 104013 }), '精锻用魔矿');
  assert.equal(rewardName({ id: 999, name: '同步写入的名称' }), '同步写入的名称');
  assert.equal(rewardName({ id: 999 }), '');
});

test('角色配色稳定且未知角色有兜底', () => {
  assert.equal(roleTone('凯亚'), roleTone('凯亚'));
  assert.ok(roleTone('凯亚').includes('border-'));
  assert.ok(roleTone('未知角色').length > 0);
});

run();
