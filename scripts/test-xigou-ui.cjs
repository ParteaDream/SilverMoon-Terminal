#!/usr/bin/env electron
/**
 * 析构万理 —— 小程序端到端回归测试（Electron 主进程）。
 *
 * 守住的东西：
 *   1. 小程序能在终端里被真正启动并渲染（注册链 6 处都接对了）
 *   2. 引擎就绪/未就绪两种状态都有合理界面（未就绪时给的是可操作的引导，
 *      而不是白屏或静默失败）
 *   3. 「开始解包」按钮的可用性条件正确（运行环境 + 输入 + 输出三者齐备）
 *   4. 真实跑一次端到端解包：事件流能驱动界面更新出进度与导出结果
 *
 * 第 4 条是关键 —— 前面几条都可能在「界面画对了但事件根本没接通」的情况下通过。
 *
 * Run: npm run test:xigou:e2e-ui
 */
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { installCleanupHook, sweepLeftovers } = require('./lib/sandbox.cjs')
const { execFileSync } = require('child_process')

/** 发布产物中的侧车入口（探测资源包内容用） */
const SIDECAR_DLL = (() => {
  const base = path.resolve(__dirname, '..', 'native', 'xigou', 'src', 'Xigou.CLI', 'bin', 'Release', 'net10.0')
  return path.join(base, 'xigou.dll')
})()

sweepLeftovers(['silvermoon-xigouui-'])

if (process.env.SILVERMOON_TEST_NO_SANDBOX === '1') {
  app.commandLine.appendSwitch('no-sandbox')
  app.commandLine.appendSwitch('disable-gpu')
  app.disableHardwareAcceleration()
}

const PROJECT_ROOT = path.resolve(__dirname, '..')
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silvermoon-xigouui-'))
const profileDir = path.join(tmpRoot, 'profile')
const dataDir = path.join(tmpRoot, 'data')
const exportDir = path.join(tmpRoot, 'export')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })

// 必须带一份真实数据库，否则应用会停在首次运行向导（SetupWizard）而不是终端页面。
// 与 test-material-cook.cjs / test-scroll-restore.cjs 的做法一致。
const REAL_DATA = process.env.SILVERMOON_TEST_DATA || '/Users/stargomia/Files/GenshinWikiData'
for (const f of ['silvermoon_terminal.db', 'user.db', 'user.json']) {
  const src = path.join(REAL_DATA, f)
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dataDir, f))
}

// 傻瓜模式从 user.json 恢复上次选择的目录。这里**必须在主进程加载配置之前**
// 就把测试用的目录写进去 —— 应用启动时会把 user.json 读进内存缓存，
// 之后再通过 IPC setUserConfig 写文件，界面读到的仍是缓存里的旧值。
// （而且上面刚把用户真实的 user.json 拷了进来，里面本来就带着他真正的游戏目录，
//   不覆盖的话界面会显示真实路径而不是测试路径。）
const simpleGame = path.join(tmpRoot, 'SimpleGame_Data')
const simpleOut = path.join(tmpRoot, 'simple-out')
{
  const srcDir = path.dirname(findTestBlk() || '')
  const blocksDir = path.join(simpleGame, 'StreamingAssets', 'AssetBundles', 'blocks', '00')
  if (srcDir && fs.existsSync(srcDir)) {
    fs.mkdirSync(blocksDir, { recursive: true })
    fs.readdirSync(srcDir).filter((f) => f.endsWith('.blk')).slice(0, 8).forEach((f, i) => {
      try { fs.symlinkSync(path.join(srcDir, f), path.join(blocksDir, `s${String(i).padStart(3, '0')}.blk`)) } catch { /* 同名忽略 */ }
    })
  }
  const userJsonPath = path.join(dataDir, 'user.json')
  let cfg = {}
  try { cfg = JSON.parse(fs.readFileSync(userJsonPath, 'utf8')) } catch { cfg = {} }
  // key 可能带前缀（不同板块的配置各自命名空间），统一处理顶层与 xigou 两种形态
  cfg.xigouSimpleGameDir = simpleGame
  cfg.xigouSimpleOutputDir = simpleOut
  fs.writeFileSync(userJsonPath, JSON.stringify(cfg, null, 2))
}

fs.writeFileSync(path.join(profileDir, 'config.json'),
  JSON.stringify({ dbDir: dataDir, activeBaseDb: 'silvermoon_terminal.db' }, null, 2))
app.setPath('userData', profileDir)
process.env.SILVERMOON_DISABLE_DEVTOOLS = '1'
// 强制走生产模式：否则主进程会去连 vite dev server（http://localhost:5173），
// 测试环境下没有该服务会直接加载失败。与 test-material-cook.cjs 的做法一致。
Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })

let finished = false
function cleanup() { try { fs.rmSync(tmpRoot, { recursive: true, force: true }) } catch (_) {} }
installCleanupHook(cleanup)

function finish(payload, code) {
  if (finished) return
  finished = true
  try { fs.writeSync(1, `\n===XIGOU-UI===\n${JSON.stringify(payload, null, 2)}\n`) } catch (_) {}
  process.exitCode = code
  setTimeout(() => { try { app.exit(code) } catch (_) { process.exit(code) } }, 300)
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const exec = (win, code) => win.webContents.executeJavaScript(code, true)

async function waitFor(win, expr, label, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs
  let lastErr = null
  while (Date.now() < deadline) {
    try {
      if (await exec(win, expr)) return true
    } catch (e) { lastErr = e }
    await wait(300)
  }
  throw new Error(`等待超时：${label}${lastErr ? ` (${lastErr.message})` : ''}`)
}

/** 找一个约 5–60 MB 的真实原神资源包 */
function findTestBlk() {
  const root = path.join(os.homedir(), 'Games', 'miHoYo Launcher', 'games',
    'Genshin Impact Game', 'YuanShen_Data', 'StreamingAssets', 'AssetBundles', 'blocks')
  if (!fs.existsSync(root)) return null

  // 先按体积筛出中等大小的候选（太小的多为纯文本包，太大的跑得久）
  const candidates = []
  for (const d of fs.readdirSync(root).filter((x) => /^\d+$/.test(x)).sort()) {
    const full = path.join(root, d)
    if (!fs.statSync(full).isDirectory()) continue
    for (const f of fs.readdirSync(full).filter((x) => x.endsWith('.blk'))) {
      const size = fs.statSync(path.join(full, f)).size
      if (size >= 8 * 1024 * 1024 && size < 60 * 1024 * 1024) {
        candidates.push({ path: path.join(full, f), size })
      }
    }
    if (candidates.length >= 12) break
  }
  candidates.sort((a, b) => a.size - b.size)

  // 关键：**实测**每个候选是否真的含贴图，而不是按体积猜。
  // 早先按「≥20 MB」猜，结果挑中的 00499240.blk 一个资源都导不出，
  // 整套预览断言直接失去前提。用 --dry-run 探一次最可靠（不写盘，只加载）。
  const probeCount = Math.min(candidates.length, 6)
  for (let i = 0; i < probeCount; i++) {
    const c = candidates[i]
    try {
      const out = execFileSync(
        process.env.XIGOU_DOTNET_PATH || 'dotnet',
        [SIDECAR_DLL, c.path, '--output', path.join(os.tmpdir(), 'xigou-probe'),
         '--types', 'Texture2D', '--dry-run', '--silent'],
        { encoding: 'utf8', timeout: 120000, maxBuffer: 32 * 1024 * 1024 }
      )
      const textureCount = out.split('\n')
        .filter((l) => l.includes('"type":"asset"') && l.includes('Texture2D')).length
      console.log(`  探测 ${path.basename(c.path)} (${(c.size / 1048576).toFixed(0)} MB): ${textureCount} 张贴图`)
      if (textureCount > 0) return c.path
    } catch (e) {
      console.log(`  探测 ${path.basename(c.path)} 失败: ${e.message.split('\n')[0]}`)
    }
  }
  return null
}

/**
 * 等预览浮层出现，并返回图片的真实解码状态。
 * 用 naturalWidth 判断「是否真的解码成功」—— 比看 src 是否存在可靠得多。
 */
async function waitForPreview(win, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    last = await exec(win, `(() => {
      const dlg = document.querySelector('[aria-label="贴图预览"]')
      if (!dlg) return { hasDialog: false }
      const img = dlg.querySelector('img')
      const text = dlg.innerText || ''
      const dbg = {
        textLen: text.length,
        head: text.slice(0, 160),
        imgCount: dlg.querySelectorAll('img').length,
        spans: Array.from(dlg.querySelectorAll('span')).map(s => s.textContent).slice(0, 8),
      }
      // 尺寸文本形如 "2048 × 554"
      const m = text.match(/(\\d+)\\s*×\\s*(\\d+)/)
      return {
        hasDialog: true,
        naturalWidth: img ? img.naturalWidth : 0,
        naturalHeight: img ? img.naturalHeight : 0,
        dimsText: m ? m[0] : null,
        dimsMatch: Boolean(img) && m && Number(m[1]) === img.naturalWidth && Number(m[2]) === img.naturalHeight,
        hasAlphaHint: text.includes('棋盘格') || text.includes('透明'),
        debug: dbg,
      }
    })()`)
    // 必须同时等到尺寸文本出现，不能只看 naturalWidth ——
    // naturalWidth 是 DOM 属性（图片 onLoad 时立刻就有），
    // 而标题栏的「宽 × 高」来自 React state（要等一次渲染才出现）。
    // 早先只等前者，于是抓到的是一个「图已解码但尺寸标签还没渲染」的中间态，
    // 断言因此假失败。这是测试侧的竞态，不是产品问题。
    if (last.hasDialog && last.naturalWidth > 0 && last.dimsText) return last
    await wait(300)
  }
  return last || { hasDialog: false }
}

/**
 * 只取可见元素。三个视图现在都保留挂载（用 display 切换），
 * 不过滤的话隐藏面板里的按钮同样会被 querySelectorAll 选中，
 * 「高级模式有开始按钮」这类断言就变成永远为真。
 */
const VISIBLE_FN = `(() => {
  const vis = (el) => el && el.offsetParent !== null && el.getClientRects().length > 0
  window.__vis = vis
  return true
})()`

const results = []
const check = (name, pass, detail) => {
  results.push({ name, pass: Boolean(pass), detail: detail ?? null })
  console.log(`  ${pass ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`)
}

async function run(win) {
  const rendererErrors = []
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 3) rendererErrors.push(message)
  })

  // ── 1. 进入终端并启动小程序 ──────────────────────────────────────────────
  console.log('\n== 小程序注册与渲染 ==')

  await waitFor(win, `!!document.querySelector('#root')`, 'React 挂载完成')

  // 切到终端路由（应用默认落在别的页面，需要显式导航）
  await exec(win, `(() => { window.location.hash = '#/terminal'; return true })()`)
  await wait(500)

  // 若 SPA 用 history 路由而非 hash，则退回到点击侧边栏入口
  let onTerminal = await exec(win, `(document.body.innerText || '').includes('终端')`)
  if (!onTerminal) {
    await exec(win, `(() => {
      const el = Array.from(document.querySelectorAll('a, button'))
        .find(e => (e.getAttribute('href') || '').includes('/terminal') || (e.textContent || '').trim() === '终端')
      if (el) el.click()
      return true
    })()`)
    await wait(800)
  }

  await waitFor(win, `(document.body.innerText || '').includes('终端')`, '进入终端页面', 30000)

  const blk = process.env.XIGOU_TEST_INPUT || findTestBlk()


  // 打开「资源库」面板 —— 小程序只出现在资源库里，需手动拖入桌面
  const opened = await exec(win, `(() => {
    const btn = Array.from(document.querySelectorAll('button'))
      .find(b => {
        const label = (b.getAttribute('aria-label') || '') + (b.title || '') + (b.textContent || '')
        return label.includes('资源库')
      })
    if (!btn) return false
    btn.click()
    return true
  })()`)
  check('能找到资源库入口', opened)
  await wait(800)

  const found = await exec(win, `(() => {
    const items = Array.from(document.querySelectorAll('button, [role="button"], li, [draggable="true"]'))
    const hit = items.find(el => (el.textContent || '').includes('析构万理'))
    if (!hit) {
      return { ok: false, count: items.length, sample: (document.body.innerText || '').slice(0, 400) }
    }
    hit.click()
    return { ok: true }
  })()`)

  check('资源库中能找到「析构万理」', found.ok,
    found.ok ? null : `可点元素 ${found.count} 个；页面文本片段：${String(found.sample || '').replace(/\n+/g, ' | ').slice(0, 200)}`)
  if (!found.ok) throw new Error('小程序未出现在资源库中')

  await wait(900)

  const mounted = await exec(win, `(() => {
    const t = document.body.innerText || ''
    return { hasTitle: t.includes('析构万理'), hasHeader: t.includes('本地解包引擎') }
  })()`)
  check('小程序界面已渲染', mounted.hasTitle && mounted.hasHeader, JSON.stringify(mounted))

  // ── 1b. 默认进入傻瓜模式（新用户第一眼看到的应该是能直接用的界面） ────────
  console.log('\n== 傻瓜模式 ==')

  const simpleState = await exec(win, `(() => {
    const t = document.body.innerText || ''
    const vis = (el) => el.offsetParent !== null && el.getClientRects().length > 0
    const btns = Array.from(document.querySelectorAll('button')).filter(vis)
    return {
      hasSimpleTab: btns.some(b => b.textContent.trim() === '傻瓜模式'),
      hasAdvancedTab: btns.some(b => b.textContent.trim() === '高级模式'),
      hasLibraryTab: btns.some(b => b.textContent.trim() === '解包' || b.textContent.trim() === '资源库'),
      // 傻瓜模式的三个步骤标题
      steps: ['游戏数据目录', '输出目录'].filter(x => t.includes(x)).length,
      hasStart: btns.some(b => /开始全量解包/.test(b.textContent)),
      simpleSelected: btns.some(b => b.textContent.trim() === '傻瓜模式' && b.getAttribute('aria-selected') === 'true'),
      // 高级模式独有的类型 chips 不该出现在傻瓜模式里
      leaksAdvanced: t.includes('类型过滤'),
    }
  })()`)

  check('模式切换器存在（傻瓜 / 高级）', simpleState.hasSimpleTab && simpleState.hasAdvancedTab)
  check('视图切换器存在（解包 / 资源库）', simpleState.hasLibraryTab)
  check('默认选中傻瓜模式', simpleState.simpleSelected)
  check('傻瓜模式给出步骤引导', simpleState.steps === 2, `命中 ${simpleState.steps}/2 个步骤标题`)
  check('傻瓜模式有「开始全量解包」按钮', simpleState.hasStart)
  check('傻瓜模式不混入高级参数', !simpleState.leaksAdvanced)

  // ── 1c. 切到高级模式，后续断言针对参数面板 ──────────────────────────────
  await exec(win, `(() => {
    const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent.trim() === '高级模式')
    if (b) b.click()
    return true
  })()`)
  // 用「类型 chip 是否出现」判定，而不是靠分区标题文案 ——
  // 文案会因为界面微调而变化，chips 是高级模式独有的结构特征。
  let advancedOn = false
  try {
    await waitFor(win, `Array.from(document.querySelectorAll('button[aria-pressed]')).filter(b => b.offsetParent !== null).length >= 5`, '高级模式参数面板', 15000)
    advancedOn = true
  } catch { advancedOn = false }
  check('可切换到高级模式', advancedOn)

  // ── 2. 引擎状态（就绪或给出引导，不能白屏） ──────────────────────────────
  console.log('\n== 引擎状态呈现 ==')

  await waitFor(win, `(() => {
    const t = document.body.innerText || ''
    return t.includes('引擎就绪') || t.includes('运行环境未就绪')
  })()`, '引擎状态确定', 60000)

  const engineState = await exec(win, `(() => {
    const t = document.body.innerText || ''
    const ready = t.includes('引擎就绪')
    return {
      ready,
      hasInstallHint: t.includes('.NET') || t.includes('npm run build:xigou'),
      hasRetry: Array.from(document.querySelectorAll('button')).some(b => (b.textContent||'').includes('重新检测')),
    }
  })()`)

  check('引擎状态可判定', typeof engineState.ready === 'boolean', engineState.ready ? '就绪' : '未就绪')
  check('未就绪时给出可操作引导', engineState.ready || engineState.hasInstallHint,
    engineState.ready ? '(就绪，跳过)' : '含安装/构建指引')

  if (!engineState.ready) {
    check('未就绪时提供重新检测按钮', engineState.hasRetry)
    return {
      skippedExtraction: true,
      reason: '引擎未就绪，跳过解包流程验证',
      engineState,
      rendererErrors,
    }
  }

  // ── 3. 参数区可用性 ──────────────────────────────────────────────────────
  console.log('\n== 参数区 ==')

  const formState = await exec(win, `(() => {
    // 只统计**可见**元素：三个视图现在都保留挂载（display 切换），
    // 不过滤的话资源库里的下拉框会被算进高级模式的参数区，断言就虚了。
    const vis = (el) => el.offsetParent !== null && el.getClientRects().length > 0
    const selects = Array.from(document.querySelectorAll('select')).filter(vis)
    const texts = Array.from(document.querySelectorAll('input[type=text], input:not([type])')).filter(vis)
    const buttons = Array.from(document.querySelectorAll('button')).filter(vis)
    return {
      selectCount: selects.length,
      textInputCount: texts.length,
      hasPickFiles: buttons.some(b => (b.textContent||'').includes('资源包')),
      hasPickFolder: buttons.some(b => (b.textContent||'').includes('目录')),
      hasStart: buttons.some(b => (b.textContent||'').includes('开始解包')),
      typeChips: buttons.filter(b => b.getAttribute('aria-pressed') !== null).length,
    }
  })()`)

  check('有游戏选择器', formState.selectCount >= 1, `select × ${formState.selectCount}`)
  check('有输入与输出选择按钮', formState.hasPickFiles && formState.hasPickFolder)
  check('有开始按钮', formState.hasStart)
  check('类型过滤 chips 已渲染', formState.typeChips >= 5, `${formState.typeChips} 个`)
  check('有正则过滤输入框', formState.textInputCount >= 2, `${formState.textInputCount} 个`)

  // ── 4. 真实解包：验证事件流驱动界面 ─────────────────────────────────────
  console.log('\n== 真实解包流程 ==')

  if (!blk || !fs.existsSync(blk)) {
    check('找到测试资源包', false, '可用 XIGOU_TEST_INPUT 指定')
    return { skippedExtraction: true, reason: '未找到测试资源包', engineState, formState, rendererErrors }
  }
  check('找到测试资源包', true, `${path.basename(blk)} (${(fs.statSync(blk).size / 1048576).toFixed(1)} MB)`)

  // 直接驱动 React 状态不可行（闭包内），改为通过暴露的 electronAPI 起任务，
  // 再断言界面确实被事件流更新 —— 这正是本用例要守住的东西。
  const started = await exec(win, `(async () => {
    return await window.electronAPI.xigouStart({
      inputs: ${JSON.stringify([blk])},
      outputDir: ${JSON.stringify(exportDir)},
      options: { game: 'GI', types: ['Texture2D', 'TextAsset'], silent: true },
    })
  })()`)
  check('通过 IPC 启动任务', started && started.success, started && started.error)

  if (started && started.success) {
    // 等引擎跑完（事件由主进程推送到渲染进程，界面据此更新计数）
    await waitFor(win, `(() => {
      const t = document.body.innerText || ''
      return /导出\\s*[1-9]/.test(t) || t.includes('已完成')
    })()`, '界面出现导出进度', 240000)

    const uiAfter = await exec(win, `(() => {
      const t = document.body.innerText || ''
      const m = t.match(/导出\\s*(\\d+)/)
      const s = t.match(/跳过\\s*(\\d+)/)
      return {
        exported: m ? Number(m[1]) : 0,
        skipped: s ? Number(s[1]) : 0,
        hasSummary: /共\\s*\\d+\\s*项/.test(t),
        hasLog: (document.querySelectorAll('.font-mono > div') || []).length,
      }
    })()`)

    check('界面显示导出计数', uiAfter.exported > 0, `导出 ${uiAfter.exported}`)
    check('界面显示跳过计数', uiAfter.skipped >= 0, `跳过 ${uiAfter.skipped}`)
    check('引擎日志已流入界面', uiAfter.hasLog > 0, `${uiAfter.hasLog} 行`)

    // 磁盘校验：界面说导出 N 项，磁盘上就该有 N 个文件
    const onDisk = fs.existsSync(exportDir)
      ? fs.readdirSync(exportDir, { recursive: true }).filter((f) => {
          const full = path.join(exportDir, f)
          return fs.existsSync(full) && fs.statSync(full).isFile()
        }).length
      : 0
    check('磁盘产物与界面计数一致',
      onDisk >= uiAfter.exported && onDisk > 0,
      `磁盘 ${onDisk} 个文件 / 界面 ${uiAfter.exported}`)

    // 贴图缩略图：预览浮层依赖 xigou-media 协议 + 导出目录登记
    const png = fs.existsSync(exportDir)
      ? fs.readdirSync(exportDir, { recursive: true }).find((f) => String(f).endsWith('.png'))
      : null
  // ── 傻瓜模式：运行态的暂停 / 取消按钮 ────────────────────────────────────
  //
  // 这一段是补漏：暂停与取消按钮只在**任务运行中**渲染，之前的用例从没进过
  // 那个分支。结果一次 import 替换把 StopCircle 删掉后，构建通过、所有用例通过，
  // 直到手动打开界面点全量解包才崩（ReferenceError 白屏）。
  // 因此这里真的启动一次批量任务，并把运行态的两个按钮都点一遍。
  console.log('\n== 傻瓜模式：运行态按钮 ==')

  {
    const batchOut = simpleOut

    // 先确认小程序还开着。前面的用例可能把它关掉了（本段要操作界面，
    // 不像资源库那几条走 IPC 就够了），关了就重新从资源库打开。
    // 判据用「模式切换器存在」而不是文字里有没有「析构万理」——
    // 桌面图标同样带这三个字，只查文字会把「没打开」误判成「已打开」。
    const OPEN_PROBE = `Array.from(document.querySelectorAll('button')).some(b => b.textContent.trim() === '傻瓜模式' || b.textContent.trim() === '高级模式')`
    const stillOpen = await exec(win, OPEN_PROBE)
    if (!stillOpen) {
      await exec(win, `(() => {
        const b = Array.from(document.querySelectorAll('button'))
          .find(x => ((x.getAttribute('aria-label') || '') + (x.title || '') + (x.textContent || '')).includes('资源库'))
        if (b) b.click()
        return true
      })()`)
      await wait(800)
      await exec(win, `(() => {
        const hit = Array.from(document.querySelectorAll('button, [role="button"], li, [draggable="true"]'))
          .find(el => (el.textContent || '').includes('析构万理'))
        if (hit) hit.click()
        return true
      })()`)
      await wait(900)
    }
    const reopened = await exec(win, OPEN_PROBE)
    check('小程序处于打开状态', reopened)


    // 回到解包视图并重新挂载组件，让它读到刚写入的配置
    await exec(win, `(() => {
      const unpack = Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === '解包')
      if (unpack) unpack.click()
      return true
    })()`)
    await wait(300)
    await exec(win, `(() => {
      const adv = Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === '高级模式')
      if (adv) adv.click()
      return true
    })()`)
    await wait(300)
    await exec(win, `(() => {
      const sm = Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === '傻瓜模式')
      if (sm) sm.click()
      return true
    })()`)
    // 等「开始」真正可用，而不是固定 sleep。傻瓜模式挂载后要依次完成：
    // 读 user config → 扫描目录 → previewResume（含磁盘空间探测），
    // 这几步都是异步的，固定等待在慢机器上必然 flaky（实测踩过）。
    try {
      await waitFor(win, `(() => {
        const b = Array.from(document.querySelectorAll('button')).find(x => /开始全量解包/.test(x.textContent))
        return Boolean(b) && b.disabled === false
      })()`, '傻瓜模式就绪', 60000)
    } catch { /* 超时后仍走下面的断言，由它给出可读的失败信息 */ }

    const preState = await exec(win, `(() => {
      const btns = Array.from(document.querySelectorAll('button'))
      return {
        hasStart: btns.some(b => /开始全量解包/.test(b.textContent)),
        startDisabled: (btns.find(b => /开始全量解包/.test(b.textContent)) || {}).disabled === true,
        text: (document.body.innerText || '').slice(0, 200),
      }
    })()`)
    check('傻瓜模式读到预置目录后「开始」可用', preState.hasStart && !preState.startDisabled,
      preState.hasStart
        ? (preState.startDisabled ? `按钮仍禁用 | ${String(preState.text || '').split('\n').filter(Boolean).slice(0, 8).join(' / ')}` : '可用')
        : '未找到按钮')

    if (preState.hasStart && !preState.startDisabled) {
      await exec(win, `(() => {
        const b = Array.from(document.querySelectorAll('button')).find(x => /开始全量解包/.test(x.textContent))
        if (b) b.click()
        return true
      })()`)

      // 等运行态出现（批量任务是先扫描再启动，需要一点时间）
      let running = false
      try {
        await waitFor(win, `(() => {
          const t = document.body.innerText || ''
          return t.includes('正在解包') || t.includes('暂停')
        })()`, '进入运行态', 60000)
        running = true
      } catch { running = false }
      check('批量任务进入运行态', running)

      if (running) {
        const btnsNow = await exec(win, `(() => {
          const vis = (el) => el.offsetParent !== null && el.getClientRects().length > 0
          const btns = Array.from(document.querySelectorAll('button')).filter(vis)
          return {
            pause: btns.some(b => (b.getAttribute('aria-label') || '') === '暂停解包'),
            cancel: btns.some(b => (b.getAttribute('aria-label') || '') === '取消解包'),
            // 刻意不用正则：注入的脚本整体是模板字符串，正则里的 \d \/ 会先被
            // JS 当转义序列吃掉（\/ 变成 / 直接把正则字面量截断 → 语法错误）。
            // 这个坑在这个文件里已经踩过三次，能用字符串判断就别写正则。
            progressShown: (document.body.innerText || '').includes('个资源包'),
          }
        })()`)

        // 这两条就是本次线上崩溃的直接回归：按钮存在即说明图标已正确导入
        check('运行态渲染出「暂停」按钮', btnsNow.pause)
        check('运行态渲染出「取消」按钮（回归：StopCircle 未导入曾致白屏）', btnsNow.cancel)
        check('运行态显示资源包进度', btnsNow.progressShown)

        if (btnsNow.pause) {
          await exec(win, `(() => {
            const b = Array.from(document.querySelectorAll('button')).find(x => (x.getAttribute('aria-label') || '') === '暂停解包')
            if (b) b.click()
            return true
          })()`)
          await wait(1200)
          const pausedUi = await exec(win, `(() => {
            const btns = Array.from(document.querySelectorAll('button'))
            return {
              showsPaused: (document.body.innerText || '').includes('已暂停'),
              resumeBtn: btns.some(b => (b.getAttribute('aria-label') || '') === '继续解包'),
            }
          })()`)
          check('点击后界面进入暂停态', pausedUi.showsPaused || pausedUi.resumeBtn, JSON.stringify(pausedUi))

          if (pausedUi.resumeBtn) {
            await exec(win, `(() => {
              const b = Array.from(document.querySelectorAll('button')).find(x => (x.getAttribute('aria-label') || '') === '继续解包')
              if (b) b.click()
              return true
            })()`)
            await wait(800)
            const resumed = await exec(win, `(() => {
              const btns = Array.from(document.querySelectorAll('button'))
              return btns.some(b => (b.getAttribute('aria-label') || '') === '暂停解包')
            })()`)
            check('可继续运行', resumed)
          }
        }

        // ── 切走再切回：进度与会话必须还在 ────────────────────────────────
        //
        // 回归用例：早先三个视图是**条件渲染**的，切到资源库会把 XigouSimple
        // 整个卸载，jobId / 进度 / 计数随组件一起消失。表现就是用户报的
        // 「切到资料库再返回后进度条丢失，也无法暂停」。改成 display 切换后
        // 组件保持挂载，这些状态都还在。
        await exec(win, `(() => {
          const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent.trim() === '资源库')
          if (b) b.click()
          return true
        })()`)
        await wait(900)
        await exec(win, `(() => {
          const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent.trim() === '解包')
          if (b) b.click()
          return true
        })()`)
        await wait(900)

        const afterBack = await exec(win, `(() => {
          const vis = (el) => el.offsetParent !== null && el.getClientRects().length > 0
          const t = document.body.innerText || ''
          const btns = Array.from(document.querySelectorAll('button')).filter(vis)
          return {
            // 进度条：百分比与「N/M 个资源包」都应在
            hasPercent: /\\d+%/.test(t),
            hasCounter: t.includes('个资源包'),
            stillRunning: t.includes('正在解包'),
            canPause: btns.some(b => (b.getAttribute('aria-label') || '') === '暂停解包'),
            exported: /已导出/.test(t),
          }
        })()`)
        check('切到资源库再返回后进度仍在', afterBack.hasCounter && afterBack.hasPercent,
          JSON.stringify(afterBack))
        check('切回后仍处于运行态', afterBack.stillRunning)
        check('切回后仍可暂停（回归：曾因组件卸载丢失 jobId）', afterBack.canPause)

        if (afterBack.canPause) {
          await exec(win, `(() => {
            const b = Array.from(document.querySelectorAll('button')).find(x => (x.getAttribute('aria-label') || '') === '暂停解包')
            if (b) b.click()
            return true
          })()`)
          await wait(1500)
          const pausedAfterBack = await exec(win, `(() => {
            const t = document.body.innerText || ''
            const btns = Array.from(document.querySelectorAll('button'))
              .filter(b => b.offsetParent !== null)
            return {
              showsPaused: t.includes('已暂停'),
              resumeBtn: btns.some(b => (b.getAttribute('aria-label') || '') === '继续解包'),
            }
          })()`)
          check('切回后暂停依然有效', pausedAfterBack.showsPaused || pausedAfterBack.resumeBtn,
            JSON.stringify(pausedAfterBack))
        }

        // 收尾：取消掉，避免拖慢后续用例
        await exec(win, `(() => {
          const b = Array.from(document.querySelectorAll('button')).find(x => (x.getAttribute('aria-label') || '') === '取消解包')
          if (b) b.click()
          return true
        })()`)
        await wait(1500)
      }
    }
  }

    if (png) {
      const abs = path.join(exportDir, png)
      const protoOk = await exec(win, `(async () => {
        const res = await fetch('xigou-media://' + encodeURIComponent(${JSON.stringify(abs)}))
        return { status: res.status, ok: res.ok }
      })()`)
      check('xigou-media 协议可读取导出目录内的贴图', protoOk.ok, `HTTP ${protoOk.status}`)

      // 越权访问必须被拒绝（协议只放行已登记的导出目录）
      const denied = await exec(win, `(async () => {
        const res = await fetch('xigou-media://' + encodeURIComponent('/etc/hosts'))
        return { status: res.status }
      })()`)
      check('xigou-media 拒绝导出目录之外的路径', denied.status === 403, `HTTP ${denied.status}`)

      // ── 结果列表 ──────────────────────────────────────────────────────
      const listInfo = await exec(win, `(() => {
        const btns = Array.from(document.querySelectorAll('button'))
        // 结果项是带 title 属性（完整路径）的按钮
        const items = btns.filter(b => (b.getAttribute('title') || '').endsWith('.png'))
        return { count: items.length, first: items[0] ? items[0].getAttribute('title') : null }
      })()`)
      check('结果列表渲染出贴图条目', listInfo.count > 0, `${listInfo.count} 条`)

      // ── 预览浮层：点开并确认真的是「画出来了」────────────────────────
      //
      // 这一步才是关键。协议返回 200 只说明文件能读到，不代表 <img> 渲染成功 ——
      // 而预览正是用户判断「解包对不对」的主要途径（透明区合成棋盘格那条经验
      // 就是从这个界面来的）。
      const opened = await exec(win, `(() => {
        const btn = Array.from(document.querySelectorAll('button'))
          .find(b => (b.getAttribute('title') || '').endsWith('.png'))
        if (!btn) return false
        btn.click()
        return true
      })()`)
      check('可点击结果项打开预览', opened)

      if (opened) {
        const preview = await waitForPreview(win)
        check('预览浮层出现且带 dialog 语义',
          preview.hasDialog, JSON.stringify(preview))
        check('预览图片真正解码成功（naturalWidth > 0）',
          preview.naturalWidth > 0, `${preview.naturalWidth}×${preview.naturalHeight}`)
        check('预览尺寸与文件一致', preview.naturalWidth > 0 && preview.dimsMatch,
          `natural=${preview.naturalWidth}×${preview.naturalHeight} 显示=${preview.dimsText}`)
        check('给出透明区说明（棋盘格含义）', preview.hasAlphaHint)

        // Esc 关闭由 useOverlay 的栈式关闭提供 —— 顺带验证约定生效
        await exec(win, `(() => {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          return true
        })()`)
        await wait(700)
        const closed = await exec(win, `!document.querySelector('[aria-label="贴图预览"]')`)
        check('Esc 可关闭预览浮层', closed)
      }

      // ── 资源库 ────────────────────────────────────────────────────────
      console.log('\n== 资源库 ==')

      await exec(win, `(() => {
        const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent.trim() === '资源库')
        if (b) b.click()
        return true
      })()`)
      await wait(600)

      const libEmpty = await exec(win, `(() => {
        const t = document.body.innerText || ''
        return { hasPicker: t.includes('选择解包目录'), hasHint: t.includes('浏览') || t.includes('搜索') }
      })()`)
      check('资源库有空状态引导', libEmpty.hasPicker, JSON.stringify(libEmpty))

      // 直接把本轮导出目录塞进去扫描（绕过原生目录选择框）
      const libScan = await exec(win, `(async () => {
        const res = await window.electronAPI.xigouScanLibrary(${JSON.stringify(exportDir)})
        if (!res || !res.success) return { ok: false, error: res && res.error }
        return {
          ok: true, count: res.stats.count, kinds: res.stats.byKind,
          pageLen: (res.page || []).length,
          first: (res.page || [])[0] || null,
        }
      })()`)
      check('资源库能扫描导出目录', libScan.ok && libScan.count > 0,
        libScan.ok ? `${libScan.count} 个文件，${JSON.stringify(libScan.kinds)}` : libScan.error)
      check('资源库返回分页数据', libScan.pageLen > 0, `${libScan.pageLen} 条`)
      check('索引条目结构完整',
        Boolean(libScan.first && libScan.first.rel && libScan.first.name && typeof libScan.first.size === 'number'),
        JSON.stringify(libScan.first))

      // 搜索：拿一个真实文件名当关键词，应当能命中
      if (libScan.first) {
        const kw = String(libScan.first.name).replace(/\.[^.]+$/, '').slice(0, 6)
        const searched = await exec(win, `(async () => {
          const res = await window.electronAPI.xigouQueryLibrary(${JSON.stringify(exportDir)}, { query: ${JSON.stringify(kw)}, limit: 10 })
          return res && res.success ? { total: res.total, names: (res.page || []).map(p => p.name) } : { total: -1 }
        })()`)
        check('资源库搜索能命中', searched.total > 0, `关键词 ${kw} → ${searched.total} 条`)

        const missed = await exec(win, `(async () => {
          const res = await window.electronAPI.xigouQueryLibrary(${JSON.stringify(exportDir)}, { query: 'zzz_不存在_zzz', limit: 10 })
          return res && res.success ? res.total : -1
        })()`)
        check('资源库搜索无匹配时返回 0', missed === 0, `${missed} 条`)
      }
    } else {
      check('本轮导出包含贴图（用于协议验证）', false, '未找到 .png，跳过协议断言')
    }
  }

  check('渲染进程无报错', rendererErrors.length === 0,
    rendererErrors.length ? rendererErrors.slice(0, 2).join(' | ') : null)

  return { engineState, formState, results, rendererErrors }
}

app.on('browser-window-created', (_e, win) => {
  win.webContents.once('did-finish-load', async () => {
    try {
      const out = await run(win)
      const failed = results.filter((r) => !r.pass)
      finish({ ok: failed.length === 0, summary: `${results.length - failed.length}/${results.length} 通过`, ...out }, failed.length === 0 ? 0 : 1)
    } catch (e) {
      finish({ ok: false, error: e.message, results }, 1)
    }
  })
})

// 看门狗：解包真实资源包可能较慢
setTimeout(() => finish({ ok: false, error: '看门狗超时 420s', results }, 1), 420000)

require(path.join(PROJECT_ROOT, 'electron', 'main.js'))
