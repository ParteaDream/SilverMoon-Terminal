#!/usr/bin/env node
/**
 * 后台跑测试：让 Electron 主窗口不显示 / 不抢焦点 / 不进任务栏。
 *
 * 用法：
 *   node scripts/test-hidden.cjs npm run test:combatlab:e2e
 *   node scripts/test-hidden.cjs node scripts/test-combatlab-worldtree.cjs
 *   npm run test:hidden -- npm run test:combatlab:e2e
 *
 * 等价于给子进程设置 SILVERMOON_TEST_BACKGROUND=1；
 * 直接跑单个测试也可以手动加这个环境变量。
 */
const { spawn } = require('node:child_process')

const args = process.argv.slice(2)
if (args.length === 0) {
  console.error('用法: node scripts/test-hidden.cjs <命令> [...参数]')
  console.error('示例: node scripts/test-hidden.cjs npm run test:combatlab:e2e')
  process.exit(1)
}

const command = process.platform === 'win32' && args[0] === 'npm' ? 'npm.cmd' : args[0]
const child = spawn(command, args.slice(1), {
  stdio: 'inherit',
  env: { ...process.env, SILVERMOON_TEST_BACKGROUND: '1' },
})

child.on('error', (error) => {
  console.error(`[test-hidden] 启动失败: ${error.message}`)
  process.exit(1)
})
child.on('exit', (code, signal) => {
  if (signal) {
    try { process.kill(process.pid, signal) } catch (_) { process.exit(1) }
    return
  }
  process.exit(code == null ? 1 : code)
})
