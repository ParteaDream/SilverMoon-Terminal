#!/usr/bin/env electron
/**
 * 世界树双源账号：扫码账号 + 同 UID 的 GOOD 快照，验证账号列表/来源/页签。
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/test-worldtree-dual.cjs
 */
const { app } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')

app.commandLine.appendSwitch('no-sandbox')

const PROJECT_ROOT = path.resolve(__dirname, '..')
const REAL_DATA = '/Users/stargomia/Files/GenshinWikiData'
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-good-dual-'))
const profileDir = path.join(tmpRoot, 'profile')
const dataDir = path.join(tmpRoot, 'data')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })
try {
  const src = path.join(REAL_DATA, 'silvermoon_terminal.db')
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dataDir, 'silvermoon_terminal.db'))
} catch (_) {}
fs.writeFileSync(path.join(profileDir, 'config.json'),
  JSON.stringify({ dbDir: dataDir, activeBaseDb: 'silvermoon_terminal.db' }, null, 2))
fs.writeFileSync(path.join(dataDir, 'user.json'), JSON.stringify({
  terminalDesktopIcons: { worldtree: { col: 0, row: 0 } },
}, null, 2))

const UID = '100000001'
const avatar = { id: 10000046, name: '胡桃', level: 90, rarity: 5, element: 'Pyro', actived_constellation_num: 1, fetter: 10 }
const apiData = {
  index: { data: { role: { nickname: '扫码旅行者', level: 60 }, stats: { avatar_number: 1, achievement_number: 500 }, avatars: [avatar] } },
  characters: { data: { list: [avatar] } },
  characterDetail: { data: { list: [{ base: { id: 10000046, name: '胡桃', level: 90, actived_constellation_num: 1 }, relics: [], skills: [], constellations: [], selected_properties: [{ property_type: 2000, base: '10000', add: '5000', final: '15000' }, { property_type: 2001, base: '1000', add: '500', final: '1500' }, { property_type: 2002, base: '800', add: '200', final: '1000' }, { property_type: 20, base: '5.0%', add: '', final: '5.0%' }, { property_type: 22, base: '50.0%', add: '', final: '50.0%' }, { property_type: 23, base: '100.0%', add: '', final: '100.0%' }, { property_type: 28, base: '0', add: '', final: '0' }, { property_type: 40, base: '0.0%', add: '', final: '0.0%' }], extra_properties: [] }] } },
  dailyNote: { data: { current_resin: 120 } },
}
const sql = `CREATE TABLE IF NOT EXISTS genshin_accounts (uid TEXT PRIMARY KEY, server TEXT NOT NULL, data_json TEXT NOT NULL, nickname TEXT, level INTEGER, avatar_url TEXT, updated_at TEXT);
INSERT OR REPLACE INTO genshin_accounts (uid, server, data_json, nickname, level, updated_at) VALUES ('${UID}', 'cn_gf01', '${JSON.stringify(apiData)}', '扫码旅行者', 60, '2026-10-19 09:00:00');`
execFileSync('/usr/bin/sqlite3', [path.join(dataDir, 'user.db')], { input: sql })

app.setPath('userData', profileDir)
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'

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
const ENVELOPE = { schema: 1, engine: { name: 'ggcapture', version: '0.1.0' }, uid: null, stats: { characters: 1, weapons: 1, artifacts: 1, achievements: 2 }, data: GOOD }

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let win = null
let finished = false
const errors = []
function finish(code) { if (finished) return; finished = true; try { app.exit(code) } catch (_) { process.exit(code) } }
async function exec(js) { return win.webContents.executeJavaScript(js, true) }
async function waitFor(js, label, timeout = 15000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) { try { if (await exec(`Boolean(${js})`)) return } catch (_) {}; await wait(150) }
  throw new Error(`timeout waiting for ${label}`)
}
async function shot(name) {
  await wait(650)
  const image = await win.webContents.capturePage()
  const file = path.join(PROJECT_ROOT, '.good-preview', name)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, image.toPNG())
  return file
}

const clickExact = (text) => `(() => {
  const buttons = [...document.querySelectorAll('button')]
  const button = buttons.find((node) => node.textContent.trim() === ${JSON.stringify(text)})
  if (button) { button.click(); return true }
  const nodes = [...document.querySelectorAll('div,span')]
  const leaf = nodes.find((node) => node.children.length === 0 && node.textContent.trim() === ${JSON.stringify(text)})
  if (!leaf) return false
  ;(leaf.closest('button') || leaf.parentElement || leaf).click()
  return true
})()`

app.whenReady().then(async () => {
  try {
    const { BrowserWindow } = require('electron')
    const deadline = Date.now() + 30000
    while (Date.now() < deadline && !BrowserWindow.getAllWindows().length) await wait(100)
    win = BrowserWindow.getAllWindows()[0]
    if (win.webContents.isLoading()) await new Promise((resolve) => win.webContents.once('did-finish-load', resolve))
    await wait(700)
    const saved = await exec(`window.electronAPI.goodImportSave({ text: ${JSON.stringify(JSON.stringify(ENVELOPE))}, uid: ${JSON.stringify(UID)}, source: 'dual-result.json', stats: ${JSON.stringify(ENVELOPE.stats)} })`)
    if (!saved?.success) throw new Error(`save failed: ${JSON.stringify(saved)}`)

    if (!(await exec(`Boolean(document.querySelector('[data-desktop-icon="worldtree"]'))`))) {
      await exec(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
      await wait(300)
      await exec(clickExact('终端'))
      await wait(500)
    }
    await waitFor(`(() => { const el = document.querySelector('[data-desktop-icon="worldtree"]'); return Boolean(el && el.offsetParent !== null) })()`, 'worldtree icon', 20000)
    await exec(`(() => {
      const el = document.querySelector('[data-desktop-icon="worldtree"]')
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 0, clientY: 0, button: 0 }))
      el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: 0, clientY: 0, button: 0 }))
      return true
    })()`)

    const findRoot = `(() => {
      const roots = [...document.querySelectorAll('[data-window-root]')].filter((el) => el.getClientRects().length > 0 && getComputedStyle(el).display !== 'none')
      return roots.find((el) => el.innerText.includes(${JSON.stringify(UID)}) || el.innerText.includes('账号列表')) || null
    })()`
    await waitFor(findRoot, 'worldtree window', 20000)
    await waitFor(`(() => { const root = ${findRoot}; return Boolean(root && root.innerText.includes(${JSON.stringify(UID)}) && root.innerText.includes('扫码旅行者')) })()`, 'dual account row', 20000)
    const rowText = await exec(`(() => { const root = ${findRoot}; return root ? root.innerText : '' })()`)
    if (!rowText.includes('GOOD')) errors.push('GOOD badge missing in account list')
    if (!rowText.includes('扫码')) errors.push('扫码 badge missing in account list')

    await exec(`(() => {
      const root = ${findRoot}
      const row = [...root.querySelectorAll('div')].find((el) => el.textContent.includes(${JSON.stringify(UID)}) && el.className.includes('cursor-pointer'))
      if (row) row.click()
      return Boolean(row)
    })()`)
    await waitFor(`(() => { const root = ${findRoot}; return Boolean(root && root.innerText.includes('账号列表') && root.innerText.includes('数据源')) })()`, 'account view')
    const viewText = await exec(`(() => { const root = ${findRoot}; return root ? root.innerText : '' })()`)
    if (!viewText.includes('扫码已加载')) errors.push('扫码 source not loaded')
    if (!viewText.includes('GOOD')) errors.push('GOOD source missing')
    if (!viewText.includes('概览')) errors.push('API tabs missing')
    if (!viewText.includes('圣遗物(9)')) errors.push('artifact tab count wrong')
    if (!viewText.includes('成就(4)')) errors.push('achievement tab count wrong')
    if (!viewText.includes('深境')) errors.push('API-only daily/challenge tabs missing')
    const order = ['角色(', '圣遗物(', '成就(', '挑战'].map((label) => viewText.indexOf(label))
    if (!(order.every((index) => index >= 0) && order[0] < order[1] && order[1] < order[2] && order[2] < order[3])) {
      errors.push('module order is not characters -> artifacts -> achievements -> challenge')
    }

    // 角色页 → 圣遗物分配建议
    const clickTab = await exec(`(() => {
      const root = ${findRoot}
      if (!root) return false
      const button = [...root.querySelectorAll('button')].find((node) => node.textContent.trim().startsWith('角色'))
      if (!button) return false
      button.click()
      return true
    })()`)
    if (!clickTab) errors.push('characters tab missing')
    await waitFor(`(() => { const root = ${findRoot}; return Boolean(root && root.innerText.includes('胡桃')) })()`, 'character grid')
    await exec(`(() => {
      const root = ${findRoot}
      if (!root) return false
      const card = [...root.querySelectorAll('div')].find((node) => node.className.includes('cursor-pointer') && node.textContent.includes('胡桃'))
      if (!card) return false
      card.click()
      return true
    })()`)
    await waitFor(`(() => { const root = ${findRoot}; return Boolean(root && root.innerText.includes('圣遗物分配建议')) })()`, 'optimizer entry')
    await exec(`(() => {
      const root = ${findRoot}
      if (!root) return false
      const button = [...root.querySelectorAll('button')].find((node) => node.textContent.includes('圣遗物分配建议'))
      if (!button) return false
      button.click()
      return true
    })()`)
    await waitFor(`document.body.innerText.includes('开始计算')`, 'optimizer modal')
    // 点击遮罩、按 Escape 都不能退出，只能点右上角 X
    await exec(`document.querySelector('[data-artifact-optimizer-overlay]').click()`)
    await exec(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await wait(250)
    if (!(await exec(`document.body.innerText.includes('开始计算')`))) errors.push('optimizer closed by backdrop/Escape')
    const setPicked = await exec(`(() => {
      const button = [...document.querySelectorAll('button')].find((node) => node.title === '炽烈的炎之魔女')
      if (!button) return false
      button.click()
      return true
    })()`)
    if (!setPicked) errors.push('set target icon not clickable')
    await wait(250)
    if (!(await exec(`document.body.innerText.includes('4 件套：炽烈的炎之魔女')`))) errors.push('set label not rendered')
    await exec(`(() => {
      const button = [...document.querySelectorAll('button')].find((node) => node.textContent.includes('开始计算'))
      if (!button) return false
      button.click()
      return true
    })()`)
    await waitFor(`document.body.innerText.includes('有效词条评分')`, 'optimizer result', 20000)
    await waitFor(`document.body.innerText.includes('换装后面板估算')`, 'character panel estimate', 10000)
    await wait(600)
    const optimizerShot = await shot('05-optimizer.png')
    // 实战分析：打开 → 选择技能 → 添加班尼特 → 写入成长权重
    await exec(`(() => {
      const button = [...document.querySelectorAll('button')].find((node) => node.textContent.includes('实战分析'))
      if (!button) return false
      button.click()
      return true
    })()`)
    await waitFor(`document.body.innerText.includes('每词条成长性收益')`, 'combat analysis modal', 15000)
    const combatText = await exec(`document.body.innerText`)
    for (const text of ['当前穿戴', '配装方案', '每词条成长性收益', '队友增益', '角色自身增益', '元素共鸣', '生效增益']) {
      if (!combatText.includes(text)) errors.push(`combat missing: ${text}`)
    }
    const damageNumbers = await exec(`[...document.querySelectorAll('.font-mono')].map((el) => el.textContent.trim()).filter((text) => /^[0-9,]+$/.test(text)).slice(0, 2)`)
    if (!damageNumbers.length) errors.push('combat damage numbers missing')
    if (!(await exec(`(() => { const d = document.querySelector('[data-combat-analysis-dialog] details'); return !!d && !d.open })()`))) {
      errors.push('calculation details should start collapsed')
    }
    await exec(`(() => {
      const details = document.querySelector('[data-combat-analysis-dialog] details')
      const summary = details?.querySelector('summary')
      if (!details || !summary) return false
      summary.click()
      return true
    })()`)
    await waitFor(`(() => { const d = document.querySelector('[data-combat-analysis-dialog] details'); return !!d?.open && d.innerText.includes('生效增益') })()`, 'calculation details open', 5000)
    const detailsShot = await shot('09-calc-details.png')
    console.log('calculation details shot', detailsShot)
    await exec(`document.querySelector('[data-combat-analysis-dialog] details summary')?.click()`)
    await exec(`(() => {
      const button = [...document.querySelectorAll('button')].find((node) => node.textContent.includes('从账号 GOOD 添加队友'))
      if (!button) return false
      button.click()
      return true
    })()`)
    await waitFor(`[...document.querySelectorAll('[data-overlay-dialog]')].some((el) => el.innerText.includes('选择队友') && el.innerText.includes('班尼特'))`, 'character picker', 5000)
    const pickerShot = await shot('08-character-picker.png')
    console.log('character picker shot', pickerShot)
    await exec(`(() => {
      const dialog = [...document.querySelectorAll('[data-overlay-dialog]')].find((el) => el.innerText.includes('选择队友'))
      const button = dialog ? [...dialog.querySelectorAll('button')].find((node) => node.textContent.includes('班尼特')) : null
      if (!button) return false
      button.click()
      return true
    })()`)
    await waitFor(`document.body.innerText.includes('班尼特') && document.body.innerText.includes('鼓舞领域')`, 'bennett combat buff', 10000)
    if (!(await exec(`document.body.innerText.includes('热诚之火')`))) errors.push('pyro resonance missing with Hu Tao + Bennett')
    // 武器 / 套装也走图片网格
    await exec(`(() => {
      const button = [...document.querySelectorAll('[data-combat-analysis-dialog] button')].find((node) => node.textContent.includes('西风剑') || node.textContent.includes('选择武器'))
      if (!button) return false
      button.click()
      return true
    })()`)
    await waitFor(`[...document.querySelectorAll('[data-overlay-dialog]')].some((el) => el.innerText.includes('选择武器') && el.innerText.includes('西风剑'))`, 'weapon picker', 5000)
    await exec(`(() => {
      const dialog = [...document.querySelectorAll('[data-overlay-dialog]')].find((el) => el.innerText.includes('选择武器'))
      const button = dialog ? [...dialog.querySelectorAll('button')].find((node) => node.textContent.includes('西风剑')) : null
      if (!button) return false
      button.click()
      return true
    })()`)
    await wait(300)
    await exec(`(() => {
      const button = [...document.querySelectorAll('[data-combat-analysis-dialog] button')].find((node) => node.textContent.includes('昔日宗室之仪') || node.textContent.includes('按实际装备套装'))
      if (!button) return false
      button.click()
      return true
    })()`)
    await waitFor(`[...document.querySelectorAll('[data-overlay-dialog]')].some((el) => el.innerText.includes('选择圣遗物套装') && el.innerText.includes('昔日宗室之仪'))`, 'artifact set picker', 5000)
    await exec(`(() => {
      const dialog = [...document.querySelectorAll('[data-overlay-dialog]')].find((el) => el.innerText.includes('选择圣遗物套装'))
      const button = dialog ? [...dialog.querySelectorAll('button')].find((node) => node.textContent.includes('昔日宗室之仪')) : null
      if (!button) return false
      button.click()
      return true
    })()`)
    await exec(`(() => {
      const details = [...document.querySelectorAll('details')].find((node) => node.textContent.includes('每词条成长性收益'))
      if (!details) return false
      if (!details.open) details.querySelector('summary')?.click()
      return true
    })()`)
    await wait(400)
    await waitFor(`[...document.querySelectorAll('button')].some((node) => node.textContent.includes('写入配装权重') && !node.disabled)`, 'holistic weights ready', 5000)
    await exec(`(() => {
      const button = [...document.querySelectorAll('button')].find((node) => node.textContent.includes('写入配装权重'))
      if (!button) return false
      button.click()
      return true
    })()`)
    await waitFor(`document.body.innerText.includes('已写入配装权重')`, 'combat weights applied', 5000)
    const combatShot = await shot('combat-analysis.png')
    await exec(`document.querySelector('button[aria-label="关闭实战分析"]')?.click()`)
    await waitFor(`!document.body.innerText.includes('每词条成长性收益')`, 'combat modal closed', 5000)
    console.log('combat shot', combatShot)
    await exec(`(() => {
      const input = document.querySelector('input[placeholder="方案名称"]')
      if (!input) return false
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
      setter.call(input, '测试方案')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      return true
    })()`)
    await exec(`(() => {
      const button = [...document.querySelectorAll('button')].find((node) => node.textContent.includes('保存方案'))
      if (!button) return false
      button.click()
      return true
    })()`)
    await waitFor(`document.body.innerText.includes('已保存（1）')`, 'saved plan')
    await exec(`(() => {
      const button = [...document.querySelectorAll('button')].find((node) => node.textContent.includes('已保存'))
      if (!button) return false
      button.click()
      return true
    })()`)
    await waitFor(`document.body.innerText.includes('测试方案')`, 'saved plan list')
    const savedShot = await shot('06-optimizer-saved.png')
    console.log('optimizer shots', optimizerShot, savedShot)
    // 实战配置随方案保存/载入：方案卡应有“实战”标记，载入后再次打开应恢复班尼特
    if (!(await exec(`document.body.innerText.includes('实战')`))) errors.push('plan combat badge missing')
    await exec(`(() => {
      const button = [...document.querySelectorAll('button')].find((node) => node.textContent.trim() === '载入配置')
      if (!button) return false
      button.click()
      return true
    })()`)
    await waitFor(`document.body.innerText.includes('实战分析')`, 'loaded plan', 10000)
    await exec(`(() => {
      const button = [...document.querySelectorAll('button')].find((node) => node.textContent.includes('实战分析'))
      if (!button) return false
      button.click()
      return true
    })()`)
    await waitFor(`document.body.innerText.includes('每词条成长性收益') && document.body.innerText.includes('班尼特')`, 'restored combat config', 15000)
    const restoredShot = await shot('07-combat-restored.png')
    console.log('combat restored shot', restoredShot)
    await exec(`document.querySelector('button[aria-label="关闭实战分析"]')?.click()`)
    await wait(250)
    // 已有方案的角色再次打开配装建议，应直接进入方案页
    await exec(`document.querySelector('[data-artifact-optimizer-overlay] button[aria-label="关闭"]')?.click()`)
    await waitFor(`!document.querySelector('[data-artifact-optimizer-overlay]')`, 'optimizer closed', 5000)
    await exec(`(() => {
      const button = [...document.querySelectorAll('button')].find((node) => node.textContent.includes('圣遗物分配建议'))
      if (!button) return false
      button.click()
      return true
    })()`)
    await wait(1200)
    await waitFor(`document.body.innerText.includes('测试方案') && document.body.innerText.includes('选择 1-2 个方案进行并排比较')`, 'default saved plan tab', 10000)

    console.log(JSON.stringify({ ok: errors.length === 0, errors }, null, 2))
    finish(errors.length ? 1 : 0)
  } catch (error) {
    errors.push(String(error.stack || error))
    console.log(JSON.stringify({ ok: false, errors }, null, 2))
    finish(1)
  }
})
setTimeout(() => { console.error('FAIL: watchdog'); finish(1) }, 90000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
