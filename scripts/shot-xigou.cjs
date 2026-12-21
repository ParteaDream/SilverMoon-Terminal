#!/usr/bin/env electron
/**
 * 析构万理 —— 界面截图（开发期目视核对用）。
 * Run: npm run shot:xigou
 */
const { app } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { installCleanupHook, sweepLeftovers } = require('./lib/sandbox.cjs')

sweepLeftovers(['silvermoon-xigoushot-'])
if (process.env.SILVERMOON_TEST_NO_SANDBOX === '1') {
  app.commandLine.appendSwitch('no-sandbox')
  app.commandLine.appendSwitch('disable-gpu')
  app.disableHardwareAcceleration()
}

const PROJECT_ROOT = path.resolve(__dirname, '..')
const OUT_DIR = process.env.SHOT_OUT || path.join(PROJECT_ROOT, '.xigou-preview')
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-xigoushot-'))
const profileDir = path.join(tmpRoot, 'profile')
const dataDir = path.join(tmpRoot, 'data')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })

const REAL_DATA = process.env.SILVERMOON_TEST_DATA || '/Users/stargomia/Files/GenshinWikiData'
for (const f of ['silvermoon_terminal.db', 'user.db', 'user.json']) {
  const src = path.join(REAL_DATA, f)
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dataDir, f))
}
fs.writeFileSync(path.join(profileDir, 'config.json'),
  JSON.stringify({ dbDir: dataDir, activeBaseDb: 'silvermoon_terminal.db' }, null, 2))
app.setPath('userData', profileDir)
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })

let finished = false
installCleanupHook(() => { try { fs.rmSync(tmpRoot, { recursive: true, force: true }) } catch (_) {} })
function finish(code) {
  if (finished) return
  finished = true
  setTimeout(() => { try { app.exit(code) } catch (_) { process.exit(code) } }, 200)
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const exec = (win, code) => win.webContents.executeJavaScript(code, true)

async function waitFor(win, expr, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try { if (await exec(win, expr)) return true } catch { /* 重试 */ }
    await wait(300)
  }
  return false
}

function findTestBlk() {
  const root = path.join(os.homedir(), 'Games', 'miHoYo Launcher', 'games',
    'Genshin Impact Game', 'YuanShen_Data', 'StreamingAssets', 'AssetBundles', 'blocks')
  if (!fs.existsSync(root)) return null
  for (const d of fs.readdirSync(root).filter((x) => /^\d+$/.test(x)).sort()) {
    const full = path.join(root, d)
    if (!fs.statSync(full).isDirectory()) continue
    const files = fs.readdirSync(full).filter((f) => f.endsWith('.blk'))
      .map((f) => ({ f: path.join(full, f), size: fs.statSync(path.join(full, f)).size }))
      .filter((x) => x.size > 5 * 1024 * 1024 && x.size < 60 * 1024 * 1024)
      .sort((a, b) => a.size - b.size)
    if (files.length) return files[0].f
  }
  return null
}

app.on('browser-window-created', (_e, win) => {
  win.webContents.once('did-finish-load', async () => {
    try {
      fs.mkdirSync(OUT_DIR, { recursive: true })
      // capturePage 在 --disable-gpu 的离屏/后台窗口下会返回**上一帧**（实测三张截图
      // 的 md5 完全相同）。原因是合成器没有产生新帧，capturePage 于是取到缓存。
      // 这里通过 invalidate + 强制重绘 + 等待若干帧来逼出新画面。
      // ⚠️ 已知环境限制：本机受限沙箱下必须带 --disable-gpu 启动，而该模式下
      // capturePage() 往往返回**上一帧**（合成器不产新帧）。表现为多次截图 md5 相同。
      // 这里检测到重复就明确告警，避免把陈旧画面当成本次结果。
      const seenHashes = new Map()
      const crypto = require('crypto')
      const shot = async (name) => {
        win.webContents.invalidate()
        await exec(win, `(() => {
          document.body.style.opacity = '0.999'
          void document.body.offsetHeight
          document.body.style.opacity = ''
          return true
        })()`)
        await wait(1200)
        const img = await win.webContents.capturePage()
        const buf = img.toPNG()
        const file = path.join(OUT_DIR, `${name}.png`)
        fs.writeFileSync(file, buf)

        const hash = crypto.createHash('md5').update(buf).digest('hex')
        if (seenHashes.has(hash)) {
          console.log(`  → ${file} ⚠ 与 ${seenHashes.get(hash)} 画面相同（disable-gpu 下 capturePage 返回陈旧帧）`)
        } else {
          seenHashes.set(hash, name)
          console.log(`  → ${file} (${img.getSize().width}x${img.getSize().height})`)
        }
      }

      await waitFor(win, `!!document.querySelector('#root')`)
      await wait(1200)

      // 侧边栏点击「终端」进入终端板块（'终端' 字样在侧栏always存在，
      // 不能用文本出现与否判断是否已进入，必须实际点侧栏入口）
      const nav = await exec(win, `(() => {
        const links = Array.from(document.querySelectorAll('a, button'))
        const hit = links.find(el => (el.getAttribute('href') || '').endsWith('/terminal')
                                   || (el.textContent || '').trim() === '终端')
        if (!hit) return { ok: false, candidates: links.length }
        hit.click()
        return { ok: true, how: hit.getAttribute('href') || 'text' }
      })()`)
      console.log('  导航到终端:', JSON.stringify(nav))
      await wait(1500)
      // 等终端桌面真正渲染出来
      await waitFor(win, `(document.body.innerText || '').includes('资源库')`, 30000)

      // 打开资源库 → 启动析构万理
      await exec(win, `(() => {
        const b = Array.from(document.querySelectorAll('button'))
          .find(x => ((x.getAttribute('aria-label')||'') + (x.title||'') + (x.textContent||'')).includes('资源库'))
        if (b) b.click(); return true
      })()`)
      await wait(800)
      await exec(win, `(() => {
        const el = Array.from(document.querySelectorAll('button, [role="button"], [draggable="true"]'))
          .find(x => (x.textContent||'').includes('析构万理'))
        if (el) el.click(); return true
      })()`)
      await wait(1500)
      await shot('01-idle')

      // 跑一次真实解包（用 IPC 驱动，界面靠事件流更新）
      const blk = findTestBlk()
      if (blk) {
        const exportDir = path.join(OUT_DIR, 'export')
        await exec(win, `window.electronAPI.xigouStart({
          inputs: ${JSON.stringify([blk])},
          outputDir: ${JSON.stringify(exportDir)},
          options: { game: 'GI', types: ['Texture2D'], silent: true },
        })`)
        await waitFor(win, `(document.body.innerText||'').includes('已完成') || /导出\\s*[1-9]/.test(document.body.innerText||'')`, 180000)
        await wait(1200)
        await shot('02-after-run')

        // 打开一张贴图预览，验证棋盘格背景
        const opened = await exec(win, `(() => {
          const item = Array.from(document.querySelectorAll('button'))
            .find(b => /Tex|UI_|Eff_|Level_/.test(b.textContent||''))
          if (!item) return false
          item.click(); return true
        })()`)
        if (opened) { await wait(1800); await shot('03-texture-preview') }
      }

      console.log('\n截图完成：' + OUT_DIR)
      finish(0)
    } catch (e) {
      console.error('截图失败:', e.message)
      finish(1)
    }
  })
})

setTimeout(() => { console.error('看门狗超时'); finish(1) }, 400000)
require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
