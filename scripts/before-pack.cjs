/**
 * electron-builder 打包前置检查。
 *
 * 为什么需要它：`extraResources` 在 `from` 目录不存在时**不会报错**，
 * 只会安静地什么都不复制。结果是打出来的 DMG 装完能启动，但「析构万理」
 * 一打开就是「未找到解包引擎」—— 而且这个失败在构建日志里完全看不出来，
 * 往往要等用户反馈才发现。
 *
 * 因此这里在打包前显式校验引擎产物，缺失就中断并给出可执行的修复命令。
 */

const fs = require('fs')
const path = require('path')

const ENGINE_REL = 'native/xigou/dist/xigou'
const APPHOST = 'xigou'

/** 引擎正常工作所必需的产物 */
const REQUIRED_NATIVES = [
  'libAnimeStudio.Ooz.dylib',          // Oodle 解压（资源包必需）
  'libTexture2DDecoderNative.dylib',   // BCn/ASTC 贴图解码
]

function checkEngine(projectDir, platform) {
  // Windows 构建不需要 macOS 版引擎（该功能目前仅 mac 端）
  if (platform !== 'darwin' && platform !== 'mas') {
    console.log(`[before-pack] 跳过引擎检查（目标平台 ${platform}）`)
    return
  }

  const engineDir = path.join(projectDir, ENGINE_REL)

  if (!fs.existsSync(engineDir)) {
    throw new Error(
      `\n\n【打包中断】未找到解包引擎产物：${ENGINE_REL}\n\n` +
      `「析构万理」需要它才能工作。打包前请先构建：\n\n` +
      `    npm run build:xigou:publish\n\n` +
      `（需要 Xcode Command Line Tools 与 CMake；首次构建约 1–2 分钟）\n`
    )
  }

  const apphost = path.join(engineDir, APPHOST)
  if (!fs.existsSync(apphost)) {
    throw new Error(
      `\n\n【打包中断】引擎目录存在但缺少可执行入口：${ENGINE_REL}/${APPHOST}\n\n` +
      `请重新构建：npm run build:xigou:publish\n`
    )
  }

  try {
    fs.accessSync(apphost, fs.constants.X_OK)
  } catch {
    throw new Error(
      `\n\n【打包中断】${ENGINE_REL}/${APPHOST} 没有可执行权限。\n\n` +
      `打包后应用无法启动引擎。请重新构建或手动修复：\n` +
      `    chmod +x ${ENGINE_REL}/${APPHOST}\n`
    )
  }

  // 原生库缺失不会让引擎起不来，但会让对应能力在运行时才炸（且很难归因），
  // 所以在打包阶段就拦下来。
  const missing = REQUIRED_NATIVES.filter((f) => !fs.existsSync(path.join(engineDir, f)))
  if (missing.length) {
    throw new Error(
      `\n\n【打包中断】引擎缺少原生库：${missing.join('、')}\n\n` +
      `这些库由 CMake 从 natives/ 的源码构建。请重新执行：\n` +
      `    npm run build:xigou:publish\n`
    )
  }

  const dylibs = fs.readdirSync(engineDir).filter((f) => f.endsWith('.dylib'))
  const size = fs.statSync(apphost).size
  console.log(`[before-pack] 引擎检查通过：${dylibs.length} 个原生库，入口 ${size} 字节`)
  for (const d of dylibs) console.log(`               · ${d}`)
}

/**
 * electron-builder beforePack 钩子。
 * @param {object} context
 */
module.exports = async function beforePack(context) {
  const projectDir = context.packager?.projectDir || context.packager?.info?.projectDir || process.cwd()
  const platform = context.electronPlatformName || (context.packager?.platform?.name) || process.platform
  checkEngine(projectDir, String(platform).toLowerCase())
}

module.exports.checkEngine = checkEngine
