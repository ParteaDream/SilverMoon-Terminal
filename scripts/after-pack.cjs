/**
 * electron-builder afterPack 钩子：在「打包完成」与「生成 DMG」之间完成签名。
 *
 * 为什么必须放在这里，而不是构建脚本的 `&&` 链条末尾：
 *
 *   `npm run electron:build` = `vite build && electron-builder && fix-mac-quarantine.sh`
 *
 * 末尾串联的问题是 —— 只要 electron-builder 因为**任何**原因失败（实测：
 * hdiutil 在受限环境下无法创建磁盘映像），`&&` 就断了，签名脚本根本不会执行，
 * 于是 `release/mac-arm64/` 里留下一个**未签名**的 .app。
 * 而未签名的 .app 在 macOS 上会被直接移进废纸篓（见 fix-mac-quarantine.sh 的说明），
 * 这个坑已经踩过一次。
 *
 * 放到 afterPack 之后：签名成为打包流程的内部步骤，与 DMG 生成解耦 ——
 * 即便 DMG 失败，.app 也已经是签好名的。
 */

const { execFileSync } = require('child_process')
const fs = require('fs')
const path = require('path')

module.exports = async function afterPack(context) {
  const platform = String(context.electronPlatformName || '').toLowerCase()
  if (platform !== 'darwin') {
    console.log(`[after-pack] 跳过签名（目标平台 ${platform}）`)
    return
  }

  const projectDir = context.packager?.projectDir || process.cwd()
  const appName = `${context.packager.appInfo.productFilename}.app`
  const appPath = path.join(context.appOutDir, appName)

  if (!fs.existsSync(appPath)) {
    throw new Error(`[after-pack] 未找到打包产物：${appPath}`)
  }

  const script = path.join(projectDir, 'scripts', 'fix-mac-quarantine.sh')
  if (!fs.existsSync(script)) {
    throw new Error(`[after-pack] 未找到签名脚本：${script}`)
  }

  console.log(`[after-pack] 签名 ${appName} …`)
  try {
    // -y = 非交互模式（不弹「是否继续」）
    const out = execFileSync('bash', [script, '-y', appPath], {
      encoding: 'utf8',
      timeout: 10 * 60 * 1000,
      cwd: projectDir,
    })
    for (const line of out.split('\n')) {
      if (line.trim()) console.log(`[after-pack] ${line.trim()}`)
    }
  } catch (e) {
    // 签名失败不阻断打包（DMG 仍可产出），但必须显式告警 ——
    // 未签名的 .app 会被 macOS 移入废纸篓，属于必须在构建日志里看见的问题。
    console.warn('[after-pack] ⚠️ 签名过程报错，产物可能无法在 macOS 上启动：')
    console.warn(String(e.stdout || e.message).split('\n').slice(-8).join('\n'))
  }
}
