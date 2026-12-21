#!/usr/bin/env electron
/**
 * 角色爬虫「上线日期」回归测试 —— crawl-character 返回的 release_date 必须是国服开池日
 *
 * 覆盖此前的问题：爬虫直接把 nanoka 的 chara_info.release_date 截断后写库，
 * 而那是游戏数据里的日期、不等于国服开池日 —— 3.1 起所有随版本上线的角色都早一天
 * （赛诺 2022-09-27 / 实际 09-28），另有少数晚一天（钟离、希格雯）。
 * 校正规则本体见 electron/release-date.cjs，这里只验证它在真实 IPC 链路上生效：
 * 主进程要能读到本地 wishes 表的开池日锚点。
 *
 * 同时覆盖时装图片映射：nanoka 的 costume[*].icon 是方形头像，主图必须派生
 * UI_Costume_*、头像写进 avatar_image（甘雨「玄玉瑶芳」曾被写反）。
 * 规则本体见 electron/character-outfit.cjs。
 *
 * 另覆盖「启玄加强」文本：nanoka 对被加强的技能/被动/命座同时给出 desc（加强前）
 * 与 special_desc（加强后的完整文本），爬虫只读 desc 会让重爬后的文本停在旧版。
 *
 * 需要联网访问 nanoka.cc。Run:
  *   env -u ELECTRON_RUN_AS_NODE electron scripts/test-character-crawl.cjs
  */
const { app } = require('electron')
// 受限环境（无 GUI 沙箱 / CI）里跑：SILVERMOON_TEST_NO_SANDBOX=1
if (process.env.SILVERMOON_TEST_NO_SANDBOX === '1') {
  app.commandLine.appendSwitch('no-sandbox')
  app.commandLine.appendSwitch('disable-gpu')
  app.disableHardwareAcceleration()
}
const fs = require('fs')
const os = require('os')
const path = require('path')
// 磁盘安全：见 scripts/lib/sandbox.cjs 顶部的事故说明
const { installCleanupHook, sweepLeftovers } = require('./lib/sandbox.cjs')
sweepLeftovers(['silvermoon-char-crawl-test-'])

const PROJECT_ROOT = path.resolve(__dirname, '..')
const REAL_DATA = '/Users/stargomia/Files/GenshinWikiData'
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-char-crawl-test-'))
const profileDir = path.join(tmpRoot, 'profile')
const dataDir = path.join(tmpRoot, 'data')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })
// 隔离副本：不触碰用户真实数据（爬虫只读库里的卡池日历，不会写库）
for (const f of ['silvermoon_terminal.db', 'user.db', 'user.json']) {
  const src = path.join(REAL_DATA, f)
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dataDir, f))
}
fs.writeFileSync(path.join(profileDir, 'config.json'),
  JSON.stringify({ dbDir: dataDir, activeBaseDb: 'silvermoon_terminal.db' }, null, 2))
app.setPath('userData', profileDir)
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'

let finished = false
function cleanup() { try { fs.rmSync(tmpRoot, { recursive: true, force: true }) } catch (_) {} }
installCleanupHook(cleanup)
function finish(payload, code) {
  if (finished) return
  finished = true
  try { fs.writeSync(1, `\n===CHARACTER-CRAWL===\n${JSON.stringify(payload, null, 2)}\n`) } catch (_) {}
  process.exitCode = code
  setTimeout(() => { try { app.exit(code) } catch (_) { process.exit(code) } }, 200)
}

// nanoka 原值见 electron/release-date.cjs 顶部的对照统计
const CASES = [
  { name: '赛诺', expect: '2022-09-28', note: '3.1 随版本上线：nanoka 2022-09-27 早一天' },
  { name: '钟离', expect: '2020-12-01', note: '1.1 下半：nanoka 2020-12-02 晚一天' },
  { name: '希格雯', expect: '2024-06-25', note: '4.7 下半：nanoka 2024-06-26 晚一天' },
  { name: '神里绫华', expect: '2021-07-21', note: '2.0 随版本上线但 nanoka 本来就是对的 —— 不许被 +1' },
  { name: '琴', expect: '2020-09-15', note: '2020-09-15 常驻池：与卡池日历对不上，必须原样保留' },
  {
    name: '甘雨',
    expect: null, // 只验时装图片映射，上线日期由上面的用例覆盖
    note: '时装主图取全身立绘、头像单独存 avatar_image',
    outfits: [
      { name: '霜麟聚露', image: 'UI_Gacha_AvatarImg_Ganyu.webp', avatar: '' },
      { name: '玄玉瑶芳', image: 'UI_Costume_GanyuCostumeYu.webp', avatar: 'UI_AvatarIcon_GanyuCostumeYu.webp' },
    ],
    // 7.3 启玄加强：这些句子只出现在 special_desc 里
    texts: [
      { list: 'talents', name: '降众天华', contains: '队伍中仅编入一名元素类型为' },
      { list: 'passives', name: '天地交泰', contains: '队伍中所有角色获得20%' },
      { list: 'constellations', name: '饮露', contains: '霜华绽发对' },
    ],
  },
]

let started = false
app.on('browser-window-created', (_e, win) => {
  if (started) return
  win.webContents.once('did-finish-load', async () => {
    if (started) return
    started = true
    const sleep = ms => new Promise(r => setTimeout(r, ms))
    const results = []
    try {
      for (const c of CASES) {
        let res
        try {
          res = await win.webContents.executeJavaScript(
            `window.electronAPI.crawlCharacter(${JSON.stringify(c.name)})`, true)
        } catch (e) {
          results.push({ name: c.name, pass: false, problems: [`IPC 异常: ${e.message}`] })
          continue
        }
        const problems = []
        if (!res || !res.success) {
          problems.push(`爬取失败: ${(res && res.error) || '未知错误'}`)
        } else if (c.expect) {
          const got = res.data && res.data.release_date
          if (got !== c.expect) problems.push(`release_date ${JSON.stringify(got)} ≠ ${JSON.stringify(c.expect)}`)
        }
        if (res && res.success && c.outfits) {
          const rows = (res.data && res.data.outfits) || []
          for (const want of c.outfits) {
            const row = rows.find(r => r.name_zh === want.name)
            if (!row) {
              problems.push(`缺少时装「${want.name}」（实际：${rows.map(r => r.name_zh).join(' / ') || '空'}）`)
              continue
            }
            if (row.image !== want.image) {
              problems.push(`${want.name} image ${JSON.stringify(row.image)} ≠ ${JSON.stringify(want.image)}`)
            }
            if ((row.avatar_image || '') !== want.avatar) {
              problems.push(`${want.name} avatar_image ${JSON.stringify(row.avatar_image || '')} ≠ ${JSON.stringify(want.avatar)}`)
            }
          }
        }
        if (res && res.success && c.texts) {
          for (const want of c.texts) {
            const row = ((res.data && res.data[want.list]) || []).find(r => r.name_zh === want.name)
            if (!row) {
              problems.push(`缺少${want.list}「${want.name}」`)
              continue
            }
            if (!String(row.description_zh || '').includes(want.contains)) {
              problems.push(`${want.name} 描述缺少加强文本「${want.contains}」（实际：${String(row.description_zh || '').slice(0, 60)}…）`)
            }
          }
        }
        results.push({ name: c.name, note: c.note, pass: problems.length === 0, problems })
        await sleep(200)
      }
      const failed = results.filter(r => !r.pass).length
      finish({ ok: failed === 0, failed, results }, failed === 0 ? 0 : 1)
    } catch (e) {
      finish({ ok: false, error: e.message, results }, 1)
    }
  })
})
setTimeout(() => finish({ ok: false, error: 'watchdog 240s' }, 1), 240000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
