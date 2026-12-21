#!/usr/bin/env electron
/**
 * 敌情关联清理测试：删除摹忆中枢标点后，enemy_locations / enemy_manual_locations 不应残留。
 * 使用真实库副本，不修改用户数据。
 * Run: SILVERMOON_TEST_NO_SANDBOX=1 env -u ELECTRON_RUN_AS_NODE electron scripts/test-enemy-location-cleanup.cjs
 */
const { app } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { installCleanupHook } = require('./lib/sandbox.cjs')

const PROJECT_ROOT = path.resolve(__dirname, '..')
const DATA_DIR = '/Users/stargomia/Files/GenshinWikiData'
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-enemy-links-'))
const profileDir = path.join(tmpRoot, 'profile')
const dataDir = path.join(tmpRoot, 'data')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })
for (const f of ['silvermoon_terminal.db', 'user.db', 'user.json']) {
  const src = path.join(DATA_DIR, f)
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dataDir, f))
}
fs.writeFileSync(path.join(profileDir, 'config.json'),
  JSON.stringify({ dbDir: dataDir, activeBaseDb: 'silvermoon_terminal.db' }, null, 2))
app.setPath('userData', profileDir)
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'
if (process.env.SILVERMOON_TEST_NO_SANDBOX === '1') {
  app.commandLine.appendSwitch('no-sandbox')
  app.commandLine.appendSwitch('disable-gpu')
  app.disableHardwareAcceleration()
}
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })

let finished = false
function cleanup() { try { fs.rmSync(tmpRoot, { recursive: true, force: true }) } catch (_) {} }
installCleanupHook(cleanup)
function finish(payload, code) {
  if (finished) return
  finished = true
  try { fs.writeSync(1, `\n===ENEMY-LINK-CLEANUP===\n${JSON.stringify(payload, null, 2)}\n`) } catch (_) {}
  process.exitCode = code
  setTimeout(() => { try { app.exit(code) } catch (_) { process.exit(code) } }, 200)
}
const wait = ms => new Promise(r => setTimeout(r, ms))
const exec = (win, code) => win.webContents.executeJavaScript(code, true)
async function waitFor(win, expr, label, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try { const v = await exec(win, expr); if (v) return v } catch (_) {}
    await wait(100)
  }
  throw new Error(`timeout waiting for ${label}`)
}

let started = false
app.on('browser-window-created', (_e, win) => {
  if (started) return
  win.webContents.once('did-finish-load', async () => {
    if (started) return
    started = true
    const steps = []
    const problems = []
    try {
      await waitFor(win, `!!window.electronAPI?.dbQuery`, 'electronAPI')
      await wait(800)
      const q = async (sql, params = []) => {
        const res = await exec(win, `window.electronAPI.dbQuery(${JSON.stringify(sql)}, ${JSON.stringify(params)})`)
        if (!res || res.error) throw new Error(res?.error || 'dbQuery failed')
        return res.data || []
      }
      const count = async (table, placementId) => {
        const rows = await q(`SELECT COUNT(*) AS n FROM ${table} WHERE placement_id = ?`, [placementId])
        return Number(rows[0]?.n || 0)
      }

      const stale = await q(`SELECT COUNT(*) AS n FROM enemy_locations l
        LEFT JOIN map_marker_placements p ON p.id = l.placement_id
        WHERE l.placement_id IS NOT NULL AND l.placement_id <> '' AND p.id IS NULL`)
      steps.push({ step: '启动清理', stale: Number(stale[0]?.n || 0) })
      if (Number(stale[0]?.n || 0) !== 0) problems.push('启动后仍有失效的自动关联')

      const autoTotal = await q('SELECT COUNT(*) AS n FROM enemy_locations')
      steps.push({ step: '自动关联总数', total: Number(autoTotal[0]?.n || 0) })

      const linked = await q(`SELECT l.placement_id AS placement_id, l.enemy_id AS enemy_id
        FROM enemy_locations l JOIN map_marker_placements p ON p.id = l.placement_id
        GROUP BY l.placement_id LIMIT 3`)
      if (linked.length < 2) throw new Error(`可用关联实例不足：${linked.length}`)

      const single = linked[0]
      const singleRes = await exec(win, `window.electronAPI.mapDeletePlacement(${JSON.stringify(single.placement_id)})`)
      const singleAuto = await count('enemy_locations', single.placement_id)
      steps.push({ step: '单删', placement: single.placement_id, result: singleRes, autoLeft: singleAuto })
      if (!singleRes?.success) problems.push(`单删失败：${JSON.stringify(singleRes)}`)
      if (singleAuto !== 0) problems.push('单删后自动关联仍有残留')

      const batch = linked[1]
      const batchRes = await exec(win, `window.electronAPI.mapDeletePlacements(${JSON.stringify([batch.placement_id])})`)
      const batchAuto = await count('enemy_locations', batch.placement_id)
      steps.push({ step: '批删', placement: batch.placement_id, result: batchRes, autoLeft: batchAuto })
      if (!batchRes?.success) problems.push(`批删失败：${JSON.stringify(batchRes)}`)
      if (Number(batchRes?.deleted || 0) < 1) problems.push('批删没有删除实例')
      if (batchAuto !== 0) problems.push('批删后自动关联仍有残留')

      const manualPlacement = linked[2]
      if (manualPlacement) {
        const save = await exec(win, `window.electronAPI.saveEnemyProfile(${JSON.stringify({
          enemyId: String(manualPlacement.enemy_id),
          patch: {},
          locations: [{ placementId: manualPlacement.placement_id }],
        })})`)
        const manualBefore = await count('enemy_manual_locations', manualPlacement.placement_id)
        const manualRes = await exec(win, `window.electronAPI.mapDeletePlacement(${JSON.stringify(manualPlacement.placement_id)})`)
        const manualAfter = await count('enemy_manual_locations', manualPlacement.placement_id)
        steps.push({ step: '手动关联', save, before: manualBefore, result: manualRes, after: manualAfter })
        if (!save?.success) problems.push(`创建手动关联失败：${JSON.stringify(save)}`)
        if (manualBefore !== 1) problems.push(`手动关联未创建：${manualBefore}`)
        if (!manualRes?.success) problems.push(`手动关联实例删除失败：${JSON.stringify(manualRes)}`)
        if (manualAfter !== 0) problems.push('手动关联在实例删除后仍有残留')
      }

      // 删除模板（会连带删除该模板的所有实例），关联也应同步清空
      const markerLinked = await q(`SELECT p.marker_id AS marker_id, l.placement_id AS placement_id,
          COUNT(*) AS n
        FROM enemy_locations l JOIN map_marker_placements p ON p.id = l.placement_id
        GROUP BY p.marker_id ORDER BY n ASC LIMIT 1`)
      if (markerLinked[0]) {
        const markerId = markerLinked[0].marker_id
        const markerPlacement = markerLinked[0].placement_id
        const markerRes = await exec(win, `window.electronAPI.mapDeleteMarker(${JSON.stringify(markerId)})`)
        const markerLeft = await count('enemy_locations', markerPlacement)
        steps.push({ step: '删模板', marker: markerId, result: markerRes, autoLeft: markerLeft })
        if (!markerRes?.success) problems.push(`删模板失败：${JSON.stringify(markerRes)}`)
        if (Number(markerRes?.deletedEnemyLinks || 0) < 1) problems.push('删模板没有清理敌情关联')
        if (markerLeft !== 0) problems.push('删模板后自动关联仍有残留')
      }

      finish({ ok: problems.length === 0, problems, steps }, problems.length === 0 ? 0 : 1)
    } catch (err) {
      finish({ ok: false, problems: [err.message, ...problems], steps }, 1)
    }
  })
})

setTimeout(() => finish({ ok: false, error: 'watchdog 120s' }, 1), 120000)

try {
  require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
} catch (e) {
  finish({ ok: false, error: `启动失败: ${e.message}` }, 1)
}
