#!/usr/bin/env electron
/**
 * 实战分析 v2 DB/IPC 集成测试（不依赖 WorldTree UI 导航）。
 *
 * 覆盖：
 *   - user.db 保存/列出增减益包，base/差分数据往返；
 *   - 开发者整系列转入基准库、转出用户库；
 *   - 删除 base 后自动提升同系列最低配置；
 *   - 基准库非开发者只读；
 *   - 测试组合保存/覆盖/列出/删除，character_id 绑定往返。
 *
 * Run: env -u ELECTRON_RUN_AS_NODE electron scripts/test-combat-store.cjs
 */
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { installCleanupHook, sweepLeftovers, makeCleanup, guardSandboxSize, volumeFreeBytes, resolveBaseDb } =
  require('./lib/sandbox.cjs')

app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')
app.commandLine.appendSwitch('disable-gpu-sandbox')
app.disableHardwareAcceleration()

const PROJECT_ROOT = path.resolve(__dirname, '..')
const REAL_DATA = '/Users/stargomia/Files/GenshinWikiData'

sweepLeftovers(['silvermoon-combatstore-'])
const freeBefore = volumeFreeBytes(os.tmpdir())
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-combatstore-'))
const profileDir = path.join(tmpRoot, 'profile')
const dataDir = path.join(tmpRoot, 'data')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })
fs.copyFileSync(resolveBaseDb(REAL_DATA), path.join(dataDir, 'silvermoon_terminal.db'))
for (const f of ['user.db', 'user.json']) {
  const src = path.join(REAL_DATA, f)
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dataDir, f))
}
guardSandboxSize(tmpRoot, { freeBefore, label: 'test-combat-store.cjs' })
fs.writeFileSync(path.join(profileDir, 'config.json'),
  JSON.stringify({ dbDir: dataDir, activeBaseDb: 'silvermoon_terminal.db' }, null, 2))
app.setPath('userData', profileDir)
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })

let finished = false
const cleanup = makeCleanup(tmpRoot)
installCleanupHook(cleanup)
process.once('exit', cleanup)
function finish(payload, code) {
  if (finished) return
  finished = true
  try { fs.writeSync(1, `\n===COMBATSTORE===\n${JSON.stringify(payload, null, 2)}\n`) } catch (_) {}
  process.exitCode = code
  setTimeout(() => { try { app.exit(code) } catch (_) { process.exit(code) } }, 200)
}

const wait = ms => new Promise(r => setTimeout(r, ms))
const exec = (win, code) => win.webContents.executeJavaScript(code, true)
async function waitFor(win, expr, label, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs
  let lastError = ''
  while (Date.now() < deadline) {
    try { if (await exec(win, expr)) return true } catch (e) { lastError = e.message }
    await wait(80)
  }
  throw new Error(`timeout waiting for ${label}${lastError ? ` (${lastError})` : ''}`)
}

const SERIES = `store-test-${Date.now()}`
const COMBO = `store-combo-${Date.now()}`
const COMBO_OTHER = `${COMBO}-other`
const pkg = (suffix, constellation, baseVariant, name) => ({
  id: `${SERIES}-${suffix}`,
  seriesId: SERIES,
  name: name || 'IPC 测试包',
  ownerType: 'character',
  ownerKey: '10000001',
  ownerName: '测试角色',
  ownerImage: 'test-owner.png',
  config: { constellation },
  baseVariant,
  data: {
    version: 2,
    panel: { atk: 1000, hp: 20000, def: 800, em: 100, critRate: 50, critDMG: 100, er: 100 },
    buffs: [{
      id: `buff-${suffix}`,
      kind: 'buff',
      label: `攻击力 +${20 + constellation * 10}%`,
      enabled: true,
      stats: { atkPct: 20 + constellation * 10 },
      scope: {},
      source: { type: 'character', name: '测试角色', image: 'test-owner.png', tag: `C${constellation}` },
    }],
  },
  storage: 'user',
})

const storePayload = {
  [ `${SERIES}-c0` ]: pkg('c0', 0, true),
  [ `${SERIES}-c1` ]: pkg('c1', 1, false),
  [ `${SERIES}-c2` ]: pkg('c2', 2, false),
}

async function run(win) {
  const report = { checks: {}, errors: [] }
  win.webContents.on('console-message', (_event, level, message) => {
    if (level >= 2 && !/Warning:/i.test(message) && !/Security Warning/i.test(message)) report.errors.push(message.slice(0, 300))
  })
  await waitFor(win, `!!document.querySelector('#root')`, 'react root')
  await wait(1200)

  const code = `(() => {
    window.__combatStoreReport = { done: false }
    const p = ${JSON.stringify(storePayload)}
    const SERIES = ${JSON.stringify(SERIES)}
    const COMBO = ${JSON.stringify(COMBO)}
    const COMBO_OTHER = ${JSON.stringify(COMBO_OTHER)}
    const api = window.electronAPI
    const sortByConfig = (rows) => [...rows].sort((a, b) => (a.config?.constellation || 0) - (b.config?.constellation || 0))
    const seriesRows = (list) => sortByConfig((list.packages || []).filter((row) => row.seriesId === SERIES))
    ;(async () => {
      const out = { checks: {}, steps: [] }
      try {
        await api.setDevMode(true)
        out.steps.push('dev-mode')

        for (const key of ['${SERIES}-c0', '${SERIES}-c2']) {
          const res = await api.combatPackagesSave(p[key])
          if (!res?.success) throw new Error('save failed: ' + JSON.stringify(res))
        }
        let list = await api.combatPackagesList()
        let rows = seriesRows(list)
        out.checks.saved = rows.length === 2 && rows.every((row) => row.storage === 'user')
        out.checks.savedData = rows[0]?.data?.buffs?.[0]?.stats?.atkPct === 20
        out.checks.savedBase = rows[0]?.baseVariant === true && rows[1]?.baseVariant === false

        const toBaseline = await api.combatPackagesTransfer({ seriesId: SERIES, direction: 'toBaseline' })
        list = await api.combatPackagesList()
        rows = seriesRows(list)
        out.checks.toBaseline = toBaseline?.success === true && toBaseline?.direction === 'baseline' && toBaseline?.count === 2
          && rows.length === 2 && rows.every((row) => row.storage === 'baseline')

        const c1 = await api.combatPackagesSave(p['${SERIES}-c1'])
        list = await api.combatPackagesList()
        rows = seriesRows(list)
        out.checks.mixed = c1?.success === true && rows.length === 3
          && rows.filter((row) => row.storage === 'baseline').length === 2
          && rows.filter((row) => row.storage === 'user').length === 1

        const toUser = await api.combatPackagesTransfer({ seriesId: SERIES, direction: 'toUser' })
        list = await api.combatPackagesList()
        rows = seriesRows(list)
        out.checks.toUser = toUser?.success === true && toUser?.direction === 'user' && toUser?.count === 3
          && rows.length === 3 && rows.every((row) => row.storage === 'user')

        const delBase = await api.combatPackagesDelete({ id: '${SERIES}-c0', storage: 'user' })
        list = await api.combatPackagesList()
        rows = seriesRows(list)
        out.checks.deleteBasePromotes = delBase?.success === true && rows.length === 2
          && rows.every((row) => row.storage === 'user')
          && rows[0]?.config?.constellation === 1 && rows[0]?.baseVariant === true

        await api.setDevMode(false)
        const baselineDenied = await api.combatPackagesSave({ ...p['${SERIES}-c2'], id: '${SERIES}-denied', storage: 'baseline' })
        const transferDenied = await api.combatPackagesTransfer({ seriesId: SERIES, direction: 'toBaseline' })
        out.checks.baselineReadOnly = baselineDenied?.success === false && transferDenied?.success === false
        await api.setDevMode(true)

        const comboData = { damageType: 'pyro', reaction: 'none', skill: { multiplier: 100, hits: 1 }, enemy: { level: 90, resistance: 10 } }
        const combo1 = await api.combatCombosSave({ id: COMBO, name: 'IPC 测试组合', characterId: 10000001, characterName: '测试角色', data: comboData })
        let combos = await api.combatCombosList()
        let combo = (combos.combos || []).find((row) => row.id === COMBO)
        out.checks.comboSaved = combo1?.success === true && !!combo && combo.name === 'IPC 测试组合'
          && combo.data?.damageType === 'pyro'
          && Number(combo.characterId) === 10000001 && combo.characterName === '测试角色'

        const comboRenamed = await api.combatCombosRename({ id: COMBO, name: 'IPC 测试组合（重命名）' })
        combos = await api.combatCombosList()
        combo = (combos.combos || []).find((row) => row.id === COMBO)
        out.checks.comboRenamed = comboRenamed?.success === true
          && combo?.name === 'IPC 测试组合（重命名）'
          && combo.data?.damageType === 'pyro'

        const combo2 = await api.combatCombosSave({ id: COMBO, name: 'IPC 测试组合（覆盖）', characterId: 10000001, characterName: '测试角色', data: { ...comboData, damageType: 'hydro' } })
        combos = await api.combatCombosList()
        combo = (combos.combos || []).find((row) => row.id === COMBO)
        out.checks.comboOverwritten = combo2?.success === true && combo?.name === 'IPC 测试组合（覆盖）' && combo.data?.damageType === 'hydro'

        const comboOther = await api.combatCombosSave({ id: COMBO_OTHER, name: '其他角色的组合', characterId: 10000002, characterName: '其他角色', data: comboData })
        combos = await api.combatCombosList()
        const otherCombo = (combos.combos || []).find((row) => row.id === COMBO_OTHER)
        out.checks.comboCharacterBinding = comboOther?.success === true
          && Number(otherCombo?.characterId) === 10000002 && otherCombo?.characterName === '其他角色'
          && Number(combo?.characterId) === 10000001 && combo?.characterName === '测试角色'

        const comboDel = await api.combatCombosDelete(COMBO)
        const comboOtherDel = await api.combatCombosDelete(COMBO_OTHER)
        combos = await api.combatCombosList()
        out.checks.comboDeleted = comboDel?.success === true && comboOtherDel?.success === true
          && !(combos.combos || []).some((row) => row.id === COMBO || row.id === COMBO_OTHER)

        // 清理测试包
        list = await api.combatPackagesList()
        rows = seriesRows(list)
        for (const row of rows) await api.combatPackagesDelete({ id: row.id, storage: row.storage })
        list = await api.combatPackagesList()
        out.checks.cleanup = seriesRows(list).length === 0
        out.done = true
      } catch (e) {
        out.error = String((e && e.stack) || e)
        out.done = true
      }
      window.__combatStoreReport = out
    })()
    return true
  })()`
  await exec(win, code)
  await waitFor(win, `window.__combatStoreReport && window.__combatStoreReport.done`, 'combat store report', 60000)
  const result = await exec(win, `window.__combatStoreReport`)
  report.checks = result.checks || {}
  report.steps = result.steps || []
  report.error = result.error
  report.verdict = !report.error && Object.values(report.checks).every(Boolean)
  return report
}

let started = false
app.on('browser-window-created', (_e, win) => {
  if (started) return
  win.webContents.once('did-finish-load', async () => {
    if (started) return
    started = true
    try {
      const report = await run(win)
      finish(report, report.verdict ? 0 : 1)
    } catch (e) {
      finish({ error: String((e && e.stack) || e) }, 1)
    }
  })
})
setTimeout(() => finish({ error: 'watchdog 120s' }, 1), 120000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
