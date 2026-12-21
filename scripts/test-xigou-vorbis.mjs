#!/usr/bin/env node
/**
 * 析构万理 —— Wwise Vorbis 转码回归测试。
 *
 * 为什么需要它：Vorbis 转码有两个层次的成功，而**只有第一个是显而易见的**。
 *
 *   1. 文件能生成、能播放 —— 用任何播放器一试就知道；
 *   2. Ogg 页的 granule 位置正确 —— 不专门检查就发现不了。
 *
 * 第 2 点是真实踩过的坑：新版 Wwise 的包头（WWV_TYPE_2）只有 2 字节长度、
 * 不带 granule 字段，于是转出来的 Ogg 全部页 granule 为 0。文件照样能播、
 * 采样数也对，但**时长显示为 0、进度条拖不动**（libsndfile 直接报
 * duration: 0 samples）。修法是内联 revorb 的逻辑按块大小累加采样数。
 *
 * 一旦这个累加逻辑被改坏，表现是「文件还在、还能放」，很容易蒙混过关。
 * 所以这里把 Ogg 页结构逐页解析出来做硬性校验。
 *
 * 依赖真实游戏音频包（与 e2e 测试一致）；找不到时跳过并明确说明。
 */

import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawnSync } from 'child_process'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')

let passed = 0
let failed = 0
const failures = []
function ok(name, cond, detail) {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ` — ${detail}` : ''}`) }
  else { failed++; failures.push(name); console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`) }
}

// ── Ogg 结构解析 ────────────────────────────────────────────────────────────
// 自己解析而不是依赖第三方库：本测试要验的正是「自己写出来的页结构」，
// 用别人的解析器会把错误一起吞掉。

/** Ogg 页 CRC：多项式 0x04c11db7，初值 0，不取反，覆盖整页（CRC 字段置 0）。 */
function oggCrc(buf, off, len) {
  let crc = 0
  for (let i = 0; i < len; i++) {
    const b = (i >= 22 && i < 26) ? 0 : buf[off + i] // 跳过 checksum 字段自身
    crc = ((crc << 8) & 0xffffffff) ^ CRC_LUT[((crc >>> 24) & 0xff) ^ b]
  }
  return crc >>> 0
}
const CRC_LUT = (() => {
  const t = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let r = i << 24
    for (let j = 0; j < 8; j++) r = (r & 0x80000000) ? ((r << 1) ^ 0x04c11db7) : (r << 1)
    t[i] = r >>> 0
  }
  return t
})()

/**
 * 逐页解析 Ogg 文件。
 * @returns {{pages: Array, packets: number, truncated: boolean, crcBad: number, endOffset: number}}
 */
function parseOgg(buf) {
  const pages = []
  let pos = 0
  let crcBad = 0

  while (pos + 27 <= buf.length && buf.toString('latin1', pos, pos + 4) === 'OggS') {
    const granule = Number(buf.readBigInt64LE(pos + 6))
    const headerType = buf[pos + 5]
    const nseg = buf[pos + 26]
    if (pos + 27 + nseg > buf.length) break

    let payload = 0
    for (let i = 0; i < nseg; i++) payload += buf[pos + 27 + i]
    const total = 27 + nseg + payload
    if (pos + total > buf.length) break

    const stored = buf.readUInt32LE(pos + 22)
    if (oggCrc(buf, pos, total) !== stored) crcBad++

    pages.push({ granule, headerType, nseg, payload, total, offset: pos })
    pos += total
  }

  return { pages, truncated: pos !== buf.length, crcBad, endOffset: pos }
}

// ── 定位测试用音频包 ────────────────────────────────────────────────────────

function findAudioPackage() {
  const base = path.join(os.homedir(), 'Games', 'miHoYo Launcher', 'games',
    'Genshin Impact Game', 'YuanShen_Data', 'StreamingAssets', 'AudioAssets')
  if (!fs.existsSync(base)) return null
  // Banks8 实测含 611 个 Vorbis；优先挑体积小的、且非 Minimum（它是空包）
  const cands = fs.readdirSync(base)
    .filter((f) => f.endsWith('.pck') && f !== 'Minimum.pck')
    .map((f) => ({ f: path.join(base, f), size: fs.statSync(path.join(base, f)).size }))
    .filter((x) => x.size > 0)
    .sort((a, b) => a.size - b.size)
  return cands.length ? cands[0].f : null
}

/**
 * 从 .pck 里导出并统计产物。
 * 先把包读出来只为确认它含 Vorbis；若最小包不含，就换下一个。
 */
function extract(cliDll, pkg, outDir) {
  fs.rmSync(outDir, { recursive: true, force: true })
  const r = spawnSync(process.env.XIGOU_DOTNET_PATH || 'dotnet',
    [cliDll, pkg, '--output', outDir, '--silent'],
    { encoding: 'utf8', timeout: 600000, maxBuffer: 64 * 1024 * 1024 })
  if (r.status !== 0) return { error: `exit=${r.status} ${(r.stderr || '').slice(0, 200)}` }

  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(d, e.name)
    return e.isDirectory() ? walk(p) : [p]
  })
  const files = fs.existsSync(outDir) ? walk(outDir) : []
  return {
    ogg: files.filter((f) => f.endsWith('.ogg')),
    wav: files.filter((f) => f.endsWith('.wav')),
    wem: files.filter((f) => f.endsWith('.wem')),
    part: files.filter((f) => f.includes('.part')),
    all: files,
  }
}

// ── 主流程 ──────────────────────────────────────────────────────────────────

console.log('\n== Wwise Vorbis 转码 ==')

const cliDll = path.join(ROOT, 'native', 'xigou', 'src', 'Xigou.CLI', 'bin', 'Release', 'net10.0', 'xigou.dll')
if (!fs.existsSync(cliDll)) {
  console.log(`  跳过：未找到引擎构建产物 ${cliDll}\n  请先执行 npm run build:xigou`)
  console.log('\n结果: 0/0（跳过）')
  process.exit(0)
}

const pkg = findAudioPackage()
if (!pkg) {
  console.log('  跳过：未找到原神音频包（需要 AudioAssets/*.pck）')
  console.log('\n结果: 0/0（跳过）')
  process.exit(0)
}

const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xigou-vorbis-'))
let res
try {
  console.log(`  音频包: ${path.basename(pkg)} (${(fs.statSync(pkg).size / 1048576).toFixed(0)} MB)`)
  res = extract(cliDll, pkg, outDir)
} catch (e) {
  res = { error: e.message }
}

if (res.error) {
  ok('导出音频包', false, res.error)
} else {
  ok('导出音频包', true, `${res.all.length} 个文件`)

  if (res.ogg.length === 0) {
    console.log('  跳过 Ogg 校验：该音频包不含 Vorbis 流')
    console.log('\n结果: 0/0（跳过）')
    fs.rmSync(outDir, { recursive: true, force: true })
    process.exit(0)
  }

  ok('生成了 .ogg（Vorbis 已转码）', res.ogg.length > 0, `${res.ogg.length} 个`)
  ok('没有残留 .wem（转码失败才应保留原始流）', res.wem.length === 0,
    res.wem.length ? `${res.wem.length} 个未转码` : '0 个')
  ok('没有残留 .part 中间文件', res.part.length === 0,
    res.part.length ? res.part.map((f) => path.basename(f)).slice(0, 3).join(', ') : '0 个')

  // ── 逐页校验 ────────────────────────────────────────────────────────────
  const sample = res.ogg.slice(0, Math.min(res.ogg.length, 30))
  let pageTotal = 0; let crcBadTotal = 0; let truncatedCount = 0
  let granuleZero = 0; let granuleDecreasing = 0; let noHeader = 0; let eosMissing = 0
  let firstBad = null

  for (const f of sample) {
    const buf = fs.readFileSync(f)
    const { pages, truncated, crcBad } = parseOgg(buf)
    pageTotal += pages.length
    crcBadTotal += crcBad
    if (truncated) { truncatedCount++; firstBad ??= path.basename(f) }

    // 前 3 页应是 identification / comment / setup 三个头包
    const headerOk = pages.length >= 3 && pages[0].payload > 0 && pages[1].payload > 0 && pages[2].payload > 0
    if (!headerOk) { noHeader++; firstBad ??= path.basename(f) }

    // 最后一个音频包的 granule 必须非 0（这就是 revorb 补丁要保证的东西）
    const audioPages = pages.slice(2)
    if (audioPages.length === 0 || audioPages[audioPages.length - 1].granule <= 0) {
      granuleZero++; firstBad ??= path.basename(f)
    }

    // granule 必须单调不减
    let prev = -1, mono = true
    for (const p of audioPages) {
      if (p.granule < prev) { mono = false; break }
      prev = Math.max(prev, p.granule)
    }
    if (!mono) { granuleDecreasing++; firstBad ??= path.basename(f) }

    // 末页应带 EOS 标志（header_type bit 2）
    const last = pages[pages.length - 1]
    if (last && (last.headerType & 0x04) === 0) eosMissing++
  }

  const n = sample.length
  ok(`抽查 ${n} 个 .ogg 的页结构完整（无截断）`, truncatedCount === 0,
    truncatedCount ? `${truncatedCount} 个截断，如 ${firstBad}` : `共 ${pageTotal} 页`)
  ok('所有页的 CRC 校验通过', crcBadTotal === 0, crcBadTotal ? `${crcBadTotal} 页 CRC 错误` : '0 错误')
  ok('三个 Vorbis 头包齐全（id/comment/setup）', noHeader === 0, noHeader ? `${noHeader} 个缺失` : '齐全')
  ok('音频页 granule 非 0（时长与拖动可用）', granuleZero === 0,
    granuleZero ? `${granuleZero} 个文件 granule 全为 0 —— revorb 补丁可能失效` : '全部非 0')
  ok('granule 单调不减', granuleDecreasing === 0, granuleDecreasing ? `${granuleDecreasing} 个异常` : '正常')
  ok('末页带 EOS 标志', eosMissing === 0, eosMissing ? `${eosMissing} 个缺失` : '正常')
}

fs.rmSync(outDir, { recursive: true, force: true })

console.log(`\n结果: ${passed}/${passed + failed} 通过`)
if (failed) { console.log('失败项:'); failures.forEach((f) => console.log(`  - ${f}`)) }
process.exit(failed ? 1 : 0)
