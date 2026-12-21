/**
 * 度量脚本的报告落盘：`<项目根>/.bench/<name>-<时间戳>.json`，并把
 * 最近两份（上一份 / 本次）复制成 `.bench/<name>-prev.json` / `<name>-latest.json`，
 * 好让"改前 / 改后"能直接 diff。
 *
 * 只给 scripts/ 下的度量台用，不进构建产物。
 */
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..', '..')
const DIR = path.join(ROOT, '.bench')

function stamp(d = new Date()) {
  const p = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

function saveReport(name, payload) {
  fs.mkdirSync(DIR, { recursive: true })
  const latest = path.join(DIR, `${name}-latest.json`)
  if (fs.existsSync(latest)) {
    try { fs.copyFileSync(latest, path.join(DIR, `${name}-prev.json`)) } catch (_) {}
  }
  const file = path.join(DIR, `${name}-${stamp()}.json`)
  const text = JSON.stringify(payload, null, 2)
  fs.writeFileSync(file, text)
  fs.writeFileSync(latest, text)
  return file
}

module.exports = { saveReport, DIR }
