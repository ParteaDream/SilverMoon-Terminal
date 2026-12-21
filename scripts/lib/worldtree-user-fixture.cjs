// 世界树 UI 测试的 user.db 夹具：不依赖用户当前账号数据。
// 基准库（游戏数据/图片）来自 resolveBaseDb；这里只写扫码账号，GOOD 快照
// 在 Electron 启动后通过 goodImportSave 写入 user.db。
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const UID = '100000001'
const avatar = { id: 10000046, name: '胡桃', level: 90, rarity: 5, element: 'Pyro', actived_constellation_num: 1, fetter: 10 }

const SCAN_DATA = {
  index: { data: { role: { nickname: '扫码旅行者', level: 60 }, stats: { avatar_number: 1, achievement_number: 500 }, avatars: [avatar] } },
  characters: { data: { list: [avatar] } },
  characterDetail: { data: { list: [{
    base: { id: 10000046, name: '胡桃', level: 90, actived_constellation_num: 1 }, relics: [], skills: [], constellations: [],
    selected_properties: [
      { property_type: 2000, base: '10000', add: '5000', final: '15000' },
      { property_type: 2001, base: '1000', add: '500', final: '1500' },
      { property_type: 2002, base: '800', add: '200', final: '1000' },
      { property_type: 20, base: '5.0%', add: '', final: '5.0%' },
      { property_type: 22, base: '50.0%', add: '', final: '50.0%' },
      { property_type: 23, base: '100.0%', add: '', final: '100.0%' },
      { property_type: 28, base: '0', add: '', final: '0' },
      { property_type: 40, base: '0.0%', add: '', final: '0.0%' },
    ],
    extra_properties: [],
  }] } },
  dailyNote: { data: { current_resin: 120 } },
}

const GOOD = {
  format: 'GOOD', version: 3, source: 'yas-GOODScanner',
  characters: [
    { key: 'HuTao', level: 90, ascension: 6, constellation: 1, talent: { auto: 10, skill: 10, burst: 10 } },
    { key: 'Bennett', level: 90, ascension: 6, constellation: 1, talent: { auto: 10, skill: 10, burst: 10 } },
  ],
  weapons: [
    { key: 'StaffOfHoma', level: 90, ascension: 6, refinement: 1, location: 'HuTao' },
    { key: 'FavoniusSword', level: 90, ascension: 6, refinement: 5, location: 'Bennett' },
  ],
  artifacts: [
    { setKey: 'CrimsonWitchOfFlames', slotKey: 'flower', rarity: 5, level: 20, mainStatKey: 'hp', substats: [{ key: 'critRate_', value: 10.5, rollCount: 3 }, { key: 'critDMG_', value: 20 }], location: 'HuTao', lock: true },
    { setKey: 'CrimsonWitchOfFlames', slotKey: 'plume', rarity: 5, level: 20, mainStatKey: 'atk', substats: [{ key: 'critRate_', value: 7 }, { key: 'critDMG_', value: 28 }], location: 'HuTao', lock: true },
    { setKey: 'CrimsonWitchOfFlames', slotKey: 'sands', rarity: 5, level: 20, mainStatKey: 'atk_', substats: [{ key: 'critRate_', value: 6 }, { key: 'critDMG_', value: 14 }], location: 'HuTao', lock: true },
    { setKey: 'CrimsonWitchOfFlames', slotKey: 'goblet', rarity: 5, level: 20, mainStatKey: 'pyro_dmg_', substats: [{ key: 'critRate_', value: 5 }, { key: 'critDMG_', value: 10 }], location: 'HuTao', lock: true },
    { setKey: 'CrimsonWitchOfFlames', slotKey: 'circlet', rarity: 5, level: 20, mainStatKey: 'critDMG_', substats: [{ key: 'critRate_', value: 11 }, { key: 'atk_', value: 8 }], location: 'HuTao', lock: true },
    { setKey: 'NoblesseOblige', slotKey: 'flower', rarity: 5, level: 20, mainStatKey: 'hp', substats: [{ key: 'enerRech_', value: 10 }], location: 'Bennett' },
    { setKey: 'NoblesseOblige', slotKey: 'plume', rarity: 5, level: 20, mainStatKey: 'atk', substats: [{ key: 'enerRech_', value: 10 }], location: 'Bennett' },
    { setKey: 'NoblesseOblige', slotKey: 'sands', rarity: 5, level: 20, mainStatKey: 'enerRech_', substats: [{ key: 'hp_', value: 10 }], location: 'Bennett' },
    { setKey: 'NoblesseOblige', slotKey: 'circlet', rarity: 5, level: 20, mainStatKey: 'heal_', substats: [{ key: 'hp_', value: 10 }], location: 'Bennett' },
  ],
  achievements: [80091, 80170],
}

const GOOD_ENVELOPE = {
  schema: 1,
  engine: { name: 'ggcapture', version: '0.1.0' },
  uid: null,
  stats: { characters: 1, weapons: 1, artifacts: 1, achievements: 2 },
  data: GOOD,
}

function ensureFixtureUserDb(dataDir) {
  const userDb = path.join(dataDir, 'user.db')
  const sql = `CREATE TABLE IF NOT EXISTS genshin_accounts (uid TEXT PRIMARY KEY, server TEXT NOT NULL, data_json TEXT NOT NULL, nickname TEXT, level INTEGER, avatar_url TEXT, updated_at TEXT);
DELETE FROM genshin_accounts;
INSERT INTO genshin_accounts (uid, server, data_json, nickname, level, updated_at) VALUES ('${UID}', 'cn_gf01', '${JSON.stringify(SCAN_DATA).replace(/'/g, "''")}', '扫码旅行者', 60, '2026-10-19 09:00:00');`
  execFileSync('/usr/bin/sqlite3', [userDb], { input: sql })
  return userDb
}

function goodImportPayload() {
  return {
    text: JSON.stringify(GOOD_ENVELOPE),
    uid: UID,
    source: 'test-fixture.json',
    stats: GOOD_ENVELOPE.stats,
  }
}

module.exports = { UID, SCAN_DATA, GOOD, GOOD_ENVELOPE, ensureFixtureUserDb, goodImportPayload }
