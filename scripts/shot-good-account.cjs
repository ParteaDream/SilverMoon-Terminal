#!/usr/bin/env electron
/**
 * GOOD-only 账号：世界树账号列表 → 圣遗物模块 / 成就模块 截图与行为核验。
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/shot-good-account.cjs
 */
const { app } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')

app.commandLine.appendSwitch('no-sandbox')

const PROJECT_ROOT = path.resolve(__dirname, '..')
const REAL_DATA = '/Users/stargomia/Files/GenshinWikiData'
const OUT_DIR = path.join(PROJECT_ROOT, '.good-preview')
fs.mkdirSync(OUT_DIR, { recursive: true })
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-good-account-'))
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
// 测试图包：只链接截图需要的 3 张图，避免扫描真实图包的全部文件。
try {
  const imagePack = path.join(dataDir, 'images-Test')
  fs.mkdirSync(path.join(imagePack, 'RelicIcon'), { recursive: true })
  fs.mkdirSync(path.join(imagePack, 'Char-AvatarIcon'), { recursive: true })
  const links = [
    ['RelicIcon/UI_RelicIcon_15006_4.png', path.join(REAL_DATA, 'images-Medium/RelicIcon/UI_RelicIcon_15006_4.png')],
    ['RelicIcon/UI_RelicIcon_15006_4.webp', path.join(REAL_DATA, 'images-Medium/RelicIcon/UI_RelicIcon_15006_4.webp')],
    ['Char-AvatarIcon/UI_AvatarIcon_Hutao.png', path.join(REAL_DATA, 'images-Medium/Char-AvatarIcon/UI_AvatarIcon_Hutao.png')],
    ['Weapon-Img/UI_Gacha_EquipIcon_Pole_Homa.png', path.join(REAL_DATA, 'images-Medium/Weapon-Img/UI_Gacha_EquipIcon_Pole_Homa.png')],
    ['Weapon-Img/UI_Gacha_EquipIcon_Pole_Homa.webp', path.join(REAL_DATA, 'images-Medium/Weapon-Img/UI_Gacha_EquipIcon_Pole_Homa.webp')],
    ['Weapon-Img/UI_EquipIcon_Pole_Homa.png', path.join(REAL_DATA, 'images-Medium/Weapon-Icon/UI_EquipIcon_Pole_Homa.png')],
    ['Weapon-Img/UI_EquipIcon_Pole_Homa.webp', path.join(REAL_DATA, 'images-Medium/Weapon-Icon/UI_EquipIcon_Pole_Homa.webp')],
  ]
  for (const [name, target] of links) {
    if (fs.existsSync(target)) fs.copyFileSync(target, path.join(imagePack, name))
  }
} catch (_) {}
fs.writeFileSync(path.join(dataDir, 'user.json'), JSON.stringify({
  terminalDesktopIcons: { worldtree: { col: 0, row: 0 } },
  activeImagePack: 'images-Test',
}, null, 2))
app.setPath('userData', profileDir)
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'

const UID = '100000001'
const GOOD = {
  format: 'GOOD',
  version: 3,
  source: 'yas-GOODScanner',
  characters: [
    { key: 'HuTao', level: 90, ascension: 6, constellation: 1, talent: { auto: 10, skill: 10, burst: 10 } },
  ],
  weapons: [
    { key: 'StaffOfHoma', level: 90, ascension: 6, refinement: 1, location: 'HuTao' },
  ],
  artifacts: [
    { setKey: 'CrimsonWitchOfFlames', slotKey: 'flower', rarity: 5, level: 20, mainStatKey: 'hp', substats: [{ key: 'critRate_', value: 10.5, initialValue: 3.1, rolls: [3.1, 3.5, 3.9] }, { key: 'critDMG_', value: 19.4 }, { key: 'atk_', value: 5.8 }], location: 'HuTao', lock: true, totalRolls: 3 },
    { setKey: 'CrimsonWitchOfFlames', slotKey: 'sands', rarity: 5, level: 12, mainStatKey: 'atk_', substats: [{ key: 'critRate_', value: 3.9 }, { key: 'eleMas', value: 40 }], location: '', lock: false },
    { setKey: 'GladiatorsFinale', slotKey: 'goblet', rarity: 5, level: 20, mainStatKey: 'pyro_dmg_', substats: [{ key: 'critDMG_', value: 14.8 }], location: 'HuTao', lock: true },
  ],
  achievements: [80091, 80129],
  materials: [{ id: 202, count: 1234567 }, { id: 201, count: 888 }, { id: 203, count: 160 }],
  currencies: { primogems: 888, mora: 1234567, genesis_crystals: 160 },
}
const ENVELOPE = {
  schema: 1,
  engine: { name: 'ggcapture', version: '0.1.0', backend: 'pcap' },
  capturedAtUnix: 1790000000,
  uid: null,
  stats: { characters: 1, weapons: 1, artifacts: 3, achievements: 2 },
  data: GOOD,
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let win = null
let finished = false
const errors = []

function finish(code) {
  if (finished) return
  finished = true
  try { app.exit(code) } catch (_) { process.exit(code) }
}

async function exec(js) {
  return win.webContents.executeJavaScript(js, true)
}

async function waitFor(js, label, timeout = 15000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    try { if (await exec(`Boolean(${js})`)) return } catch (_) {}
    await wait(150)
  }
  throw new Error(`timeout waiting for ${label}`)
}

const clickContains = (text) => `(() => {
  const buttons = [...document.querySelectorAll('button')]
  const button = buttons.find((node) => node.textContent.includes(${JSON.stringify(text)}))
  if (button) { button.click(); return true }
  const nodes = [...document.querySelectorAll('div,span')]
  const el = nodes.find((node) => node.children.length === 0 && node.textContent.includes(${JSON.stringify(text)}))
  if (!el) return false
  el.click()
  return true
})()`

const clickStartsWith = (text) => `(() => {
  const buttons = [...document.querySelectorAll('button')]
  const button = buttons.find((node) => node.textContent.trim().startsWith(${JSON.stringify(text)}))
  if (!button) return false
  button.click()
  return true
})()`

const clickExact = (text) => `(() => {
  const buttons = [...document.querySelectorAll('button')]
  const button = buttons.find((node) => node.textContent.trim() === ${JSON.stringify(text)})
  if (button) { button.click(); return true }
  const nodes = [...document.querySelectorAll('div,span')]
  const leaf = nodes.find((node) => node.children.length === 0 && node.textContent.trim() === ${JSON.stringify(text)})
  if (!leaf) return false
  const target = leaf.closest('button') || leaf.parentElement || leaf
  target.click()
  return true
})()`

async function shot(name) {
  await wait(650)
  const image = await win.webContents.capturePage()
  const file = path.join(OUT_DIR, name)
  fs.writeFileSync(file, image.toPNG())
  return file
}

app.on('web-contents-created', (_e, wc) => {
  wc.on('console-message', (_event, level, message) => {
    if (level >= 3) errors.push(String(message).slice(0, 300))
  })
})

app.whenReady().then(async () => {
  try {
    const { BrowserWindow } = require('electron')
    const deadline = Date.now() + 30000
    while (Date.now() < deadline && !BrowserWindow.getAllWindows().length) await wait(100)
    win = BrowserWindow.getAllWindows()[0]
    if (!win) throw new Error('main window not created')
    if (win.webContents.isLoading()) {
      await new Promise((resolve) => win.webContents.once('did-finish-load', resolve))
    }
    await wait(700)

    const saved = await exec(`window.electronAPI.goodImportSave({
      text: ${JSON.stringify(JSON.stringify(ENVELOPE))},
      uid: ${JSON.stringify(UID)},
      source: 'test-result.json',
      stats: ${JSON.stringify(ENVELOPE.stats)}
    })`)
    if (!saved?.success) throw new Error(`save failed: ${JSON.stringify(saved)}`)

    if (!(await exec(`Boolean(document.querySelector('[data-desktop-icon="worldtree"]'))`))) {
      await exec(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
      await wait(300)
      await exec(clickExact('终端'))
      await wait(500)
    }
    await waitFor(`(() => { const el = document.querySelector('[data-desktop-icon="worldtree"]'); return Boolean(el && el.offsetParent !== null) })()`, 'visible worldtree icon', 20000)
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
    await waitFor(findRoot, 'visible worldtree window', 20000)
    await waitFor(`(() => {
      const root = ${findRoot}
      return Boolean(root && root.innerText.includes(${JSON.stringify(UID)}))
    })()`, 'GOOD-only account row', 20000)
    const rowClicked = await exec(`(() => {
      const root = ${findRoot}
      if (!root) return false
      const rows = [...root.querySelectorAll('div')].filter((el) => el.textContent.includes(${JSON.stringify(UID)}) && el.className.includes('cursor-pointer'))
      if (!rows.length) return false
      rows[0].click()
      return true
    })()`)
    if (!rowClicked) throw new Error('account row not clickable')
    await waitFor(`(() => {
      const root = ${findRoot}
      return Boolean(root && root.innerText.includes('账号列表') && root.innerText.includes('数据源'))
    })()`, 'account view')

    const clickInRoot = (text) => `(() => {
      const root = ${findRoot}
      if (!root) return false
      const button = [...root.querySelectorAll('button')].find((node) => node.textContent.trim().startsWith(${JSON.stringify(text)}))
      if (!button) return false
      button.click()
      return true
    })()`
    await exec(clickInRoot('圣遗物'))
    await waitFor(`(() => {
      const root = ${findRoot}
      return Boolean(root && root.innerText.includes('炽烈的炎之魔女'))
    })()`, 'artifact inventory')
    const cardClicked = await exec(`(() => {
      const root = ${findRoot}
      if (!root) return false
      const card = [...root.querySelectorAll('button')].find((node) => (node.title || '').includes('魔女的炎之花'))
      if (!card) return false
      card.click()
      return true
    })()`)
    if (!cardClicked) errors.push('artifact card not clickable')
    await wait(300)
    const artifactText = await exec(`(() => { const root = ${findRoot}; return root ? root.innerText : '' })()`)
    if (!artifactText.includes('胡桃')) errors.push('artifact owner not rendered')
    if (!artifactText.includes('暴击率')) errors.push('artifact substats not rendered')
    const shot1 = await shot('03-artifacts.png')

    await exec(clickInRoot('成就'))
    await waitFor(`(() => {
      const root = ${findRoot}
      return Boolean(root && root.innerText.includes('按分类查看成就'))
    })()`, 'achievement category grid')
    const shotCategories = await shot('04a-achievement-categories.png')
    await exec(`(() => {
      const root = ${findRoot}
      if (!root) return false
      const card = [...root.querySelectorAll('button')].find((node) => node.textContent.includes('天地万象'))
      if (!card) return false
      card.click()
      return true
    })()`)
    await waitFor(`(() => {
      const root = ${findRoot}
      return Boolean(root && root.innerText.includes('妖鬼狂言百物语'))
    })()`, 'achievement category detail')
    const achievementText = await exec(`(() => { const root = ${findRoot}; return root ? root.innerText : '' })()`)
    if (!achievementText.includes('已达成')) errors.push('achievement status not rendered')
    const toggled = await exec(`(() => {
      const root = ${findRoot}
      if (!root) return false
      const button = [...root.querySelectorAll('button')].find((node) => node.textContent.includes('只看未完成'))
      if (!button) return false
      button.click()
      return true
    })()`)
    if (!toggled) errors.push('global incomplete toggle missing')
    await wait(400)
    const incompleteText = await exec(`(() => { const root = ${findRoot}; return root ? root.innerText : '' })()`)
    if (incompleteText.includes('妖鬼狂言百物语')) errors.push('incomplete filter did not hide completed achievements')
    const shotIncomplete = await shot('04b-achievement-incomplete.png')
    await exec(`(() => {
      const root = ${findRoot}
      if (!root) return false
      const button = [...root.querySelectorAll('button')].find((node) => node.textContent.includes('只看未完成'))
      button?.click()
      return true
    })()`)
    await wait(300)
    await exec(`(() => {
      const root = ${findRoot}
      if (!root) return false
      const input = root.querySelector('input[placeholder*="搜索本分类"]')
      if (!input) return false
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
      setter.call(input, '动物园')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      return true
    })()`)
    await waitFor(`(() => {
      const root = ${findRoot}
      return Boolean(root && root.innerText.includes('动物园大亨'))
    })()`, 'multi-stage achievement search')
    const searchedText = await exec(`(() => { const root = ${findRoot}; return root ? root.innerText : '' })()`)
    if (!searchedText.includes('阶段 3/3')) errors.push('multi-stage progress not rendered')
    if (!searchedText.includes('已获得')) errors.push('achievement primogem status not rendered')
    const miyousheLink = await exec(`(() => {
      const root = ${findRoot}
      const link = root?.querySelector('[data-tc="achievement-miyoushe"]')
      if (!link) return null
      return {
        href: link.href,
        name: link.getAttribute('data-tc-name'),
        aria: link.getAttribute('aria-label'),
        text: link.textContent.trim(),
      }
    })()`)
    if (!miyousheLink) {
      errors.push('miyoushe achievement search link missing')
    } else {
      if (!miyousheLink.href.startsWith('https://www.miyoushe.com/ys/search?keyword=')) {
        errors.push(`miyoushe achievement search href wrong: ${miyousheLink.href}`)
      }
      if (!miyousheLink.name || !miyousheLink.href.includes(encodeURIComponent(miyousheLink.name))) {
        errors.push('miyoushe achievement search does not encode the achievement name')
      }
      if (!miyousheLink.aria?.includes(miyousheLink.name)) errors.push('miyoushe achievement search aria-label missing name')
      if (miyousheLink.text !== '搜索') errors.push('miyoushe achievement search label is not 搜索')
    }
    const shot2 = await shot('04-achievements.png')

    await exec(clickInRoot('材料'))
    await waitFor(`(() => { const root = ${findRoot}; return Boolean(root && root.innerText.includes('材料种类')) })()`, 'material inventory')
    await exec(`(() => {
      const root = ${findRoot}
      if (!root) return false
      const card = [...root.querySelectorAll('button')].find((node) => (node.title || '').startsWith('摩拉'))
      if (!card) return false
      card.click()
      return true
    })()`)
    await wait(250)
    const materialText = await exec(`(() => { const root = ${findRoot}; return root ? root.innerText : '' })()`)
    if (!materialText.includes('摩拉')) errors.push('material name not rendered')
    if (!materialText.includes('1,234,567')) errors.push('material count not rendered')
    const shotMaterials = await shot('07-materials.png')

    await exec(clickInRoot('武器'))
    await waitFor(`(() => { const root = ${findRoot}; return Boolean(root && root.innerText.includes('武器总数')) })()`, 'weapon inventory')
    const weaponText = await exec(`(() => { const root = ${findRoot}; return root ? root.innerText : '' })()`)
    if (!weaponText.includes('护摩之杖')) errors.push('weapon name not rendered')
    const shotWeapons = await shot('08-weapons.png')

    await exec(clickInRoot('角色'))
    await waitFor(`(() => { const root = ${findRoot}; return Boolean(root && root.innerText.includes('GOOD 角色')) })()`, 'good character panel')
    const charText = await exec(`(() => { const root = ${findRoot}; return root ? root.innerText : '' })()`)
    if (!charText.includes('胡桃')) errors.push('GOOD character name not rendered')
    const shotCharacters = await shot('09-characters.png')

    console.log(JSON.stringify({ ok: errors.length === 0, shots: [shot1, shotCategories, shotIncomplete, shot2, shotMaterials, shotWeapons, shotCharacters], errors }, null, 2))
    finish(errors.length ? 1 : 0)
  } catch (error) {
    errors.push(String(error.stack || error))
    try { if (win) await shot('99-account-failure.png') } catch (_) {}
    console.log(JSON.stringify({ ok: false, errors }, null, 2))
    finish(1)
  }
})

setTimeout(() => { console.error('FAIL: watchdog'); finish(1) }, 120000)

require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
