#!/usr/bin/env electron
/**
 * 回归测试 —— 多网站来源徽标必须每个来源都能单独点击。
 *
 * 背景：角色语音等位置会同时用 bilibili wiki + 米游社观测枢两个来源，
 * 旧实现把名称用「·」拼成一行、整块只打开第一个来源，第二个来源没有
 * 独立的点击区域。这里用真实组件 + 真实浏览器事件验收：
 *   S1 plain 多源：两个来源各有一个按钮，分别打开各自的站点
 *   S2 chip 多源：三个来源各有一个按钮，分别打开各自的站点
 *   S3 单源外观 / 行为保持不变（一个按钮，前缀仍在）
 *   S4 没有 URL 的来源（内置种子）保持纯文本，不伪造可点击
 *   S5 点击来源不会冒泡到外层（面板 / 行点击不受影响）
 *   S6 每个来源的 title 只包含自己的域名与用途
 *
 * Run: npm run test:source-badge
 */
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')

app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu')
app.commandLine.appendSwitch('disable-gpu-sandbox')
app.disableHardwareAcceleration()

const PROJECT_ROOT = path.resolve(__dirname, '..')
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-source-badge-'))

function cleanup() {
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }) } catch (_) {}
}

let finished = false
function finish(payload, code) {
  if (finished) return
  finished = true
  try { fs.writeSync(1, `\n===SOURCE-BADGE===\n${JSON.stringify(payload, null, 2)}\n`) } catch (_) {}
  cleanup()
  setTimeout(() => { try { app.exit(code) } catch (_) { process.exit(code) } }, 50)
}

const wait = ms => new Promise(r => setTimeout(r, ms))

async function main() {
  const esbuild = require('esbuild')
  const entry = path.join(tmpRoot, 'entry.jsx')
  const bundle = path.join(tmpRoot, 'bundle.js')
  const html = path.join(tmpRoot, 'index.html')

  const component = path.join(PROJECT_ROOT, 'src/components/CrawlSourceBadge.jsx')
  fs.writeFileSync(entry, `
import React from 'react'
import { createRoot } from 'react-dom/client'
import CrawlSourceBadge from ${JSON.stringify(component)}

window.__opened = []
window.__parentClicks = 0
window.electronAPI = { openExternal: (url) => window.__opened.push(url) }

function App() {
  return (
    <div>
      <div id="plain" onClick={() => { window.__parentClicks += 1 }}>
        <CrawlSourceBadge sources={['biligame', 'mihoyoWiki']} variant="plain" prefix="源" />
      </div>
      <div id="chip" onClick={() => { window.__parentClicks += 1 }}>
        <CrawlSourceBadge sources={['nanoka', 'biligame', 'mihoyoWiki']} />
      </div>
      <div id="single" onClick={() => { window.__parentClicks += 1 }}>
        <CrawlSourceBadge sources="nanoka" />
      </div>
      <div id="seed" onClick={() => { window.__parentClicks += 1 }}>
        <CrawlSourceBadge sources="bundledSeed" variant="plain" prefix="数据源" />
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')).render(<App />)
requestAnimationFrame(() => requestAnimationFrame(() => { window.__ready = true }))
`)

  await esbuild.build({
    entryPoints: [entry],
    outfile: bundle,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    nodePaths: [path.join(PROJECT_ROOT, 'node_modules')],
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'silent',
  })
  fs.writeFileSync(html, '<!doctype html><html><body><div id="root"></div><script src="./bundle.js"></script></body></html>')

  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 700,
    webPreferences: { contextIsolation: false, nodeIntegration: false, sandbox: false },
  })
  await win.loadFile(html)

  const deadline = Date.now() + 20000
  while (Date.now() < deadline) {
    if (await win.webContents.executeJavaScript('window.__ready === true', true)) break
    await wait(50)
  }
  if (!(await win.webContents.executeJavaScript('window.__ready === true', true))) {
    throw new Error('timeout waiting for React render')
  }

  const exec = code => win.webContents.executeJavaScript(code, true)

  const readGroup = id => exec(`(() => {
    const root = document.getElementById(${JSON.stringify(id)})
    const buttons = [...root.querySelectorAll('button')]
    return {
      buttonCount: buttons.length,
      texts: buttons.map(b => (b.innerText || '').replace(/\\s+/g, ' ').trim()),
      titles: buttons.map(b => b.title),
      aria: buttons.map(b => b.getAttribute('aria-label')),
    }
  })()`)

  const clickAll = id => exec(`(() => {
    const buttons = [...document.getElementById(${JSON.stringify(id)}).querySelectorAll('button')]
    buttons.forEach(b => b.click())
    return window.__opened.slice()
  })()`)

  const reset = () => exec('window.__opened = []; window.__parentClicks = 0; true')

  const failures = []
  const check = (condition, message) => { if (!condition) failures.push(message) }

  // S1 plain 多源（角色语音实际用法）
  let plain = await readGroup('plain')
  check(plain.buttonCount === 2, `S1 plain 多源应有 2 个独立按钮，实际 ${plain.buttonCount} 个：${JSON.stringify(plain.texts)}`)
  check(plain.texts[0]?.includes('bilibili wiki'), `S1 第一个按钮应显示 bilibili wiki，实际 ${JSON.stringify(plain.texts[0])}`)
  check(plain.texts[1]?.includes('米游社观测枢'), `S1 第二个按钮应显示米游社观测枢，实际 ${JSON.stringify(plain.texts[1])}`)
  check(plain.titles[0]?.includes('wiki.biligame.com/ys'), 'S1 第一个按钮 title 应包含 bilibili wiki 域名')
  check(plain.titles[1]?.includes('api-static.mihoyo.com'), 'S1 第二个按钮 title 应包含米游社观测枢域名')
  check(!plain.titles[1]?.includes('wiki.biligame.com'), 'S1 第二个按钮 title 不应混入第一个来源的域名')

  await reset()
  let opened = await clickAll('plain')
  check(JSON.stringify(opened) === JSON.stringify(['https://wiki.biligame.com/ys', 'https://baike.mihoyo.com/ys/obc/']),
    `S1 点击两个来源应分别打开两个站点，实际打开了 ${JSON.stringify(opened)}`)
  check((await exec('window.__parentClicks')) === 0, 'S5 点击来源不应冒泡到外层')

  // S2 chip 多源（爬虫面板 / 设置）
  await reset()
  const chip = await readGroup('chip')
  check(chip.buttonCount === 3, `S2 chip 多源应有 3 个独立按钮，实际 ${chip.buttonCount} 个：${JSON.stringify(chip.texts)}`)
  opened = await clickAll('chip')
  check(JSON.stringify(opened) === JSON.stringify([
    'https://gi.nanoka.cc',
    'https://wiki.biligame.com/ys',
    'https://baike.mihoyo.com/ys/obc/',
  ]), `S2 点击三个来源应分别打开三个站点，实际打开了 ${JSON.stringify(opened)}`)
  check(chip.texts[0]?.includes('数据源'), `S2 前缀应只出现一次，实际 ${JSON.stringify(chip.texts)}`)

  // S3 单源保持不变
  await reset()
  const single = await readGroup('single')
  check(single.buttonCount === 1, `S3 单源应仍是 1 个按钮，实际 ${single.buttonCount} 个`)
  check(single.texts[0] === '数据源 nanoka', `S3 单源文案应保持「数据源 nanoka」，实际 ${JSON.stringify(single.texts[0])}`)
  opened = await clickAll('single')
  check(JSON.stringify(opened) === JSON.stringify(['https://gi.nanoka.cc']), `S3 单源点击应打开 nanoka，实际 ${JSON.stringify(opened)}`)

  // S4 无 URL 的来源保持纯文本
  const seed = await readGroup('seed')
  check(seed.buttonCount === 0, `S4 内置种子不应出现可点击按钮，实际 ${seed.buttonCount} 个`)
  const seedText = await exec(`document.getElementById('seed').innerText.replace(/\\s+/g, ' ').trim()`)
  check(seedText.includes('内置种子'), `S4 内置种子仍应显示名称，实际 ${JSON.stringify(seedText)}`)

  // S6 每个来源的 title 只含自己的信息
  check(plain.titles[1]?.includes('角色语音音频') && !plain.titles[1]?.includes('角色语音文本'),
    `S6 第二个来源 title 不应混入第一个来源的用途，实际 ${JSON.stringify(plain.titles[1])}`)

  if (failures.length > 0) {
    finish({ ok: false, failures, plain, chip, single, seed }, 1)
    return
  }
  finish({ ok: true, plain, chip, single, seed }, 0)
}

app.whenReady().then(() => {
  main().catch(error => finish({ ok: false, error: String(error && error.stack || error) }, 1))
})

app.on('window-all-closed', () => {})
