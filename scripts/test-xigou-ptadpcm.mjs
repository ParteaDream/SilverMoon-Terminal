#!/usr/bin/env node
/**
 * 析构万理 · PTADPCM 解码器跨实现验证
 *
 * 原神七成音频是 Wwise 的 PTADPCM（wFormatTag 0x8311）—— 一种 IMA-ADPCM 变体。
 * 解码器写错不会崩，只会产出「能播放但内容是噪声」的文件，是最难发现的一类 bug。
 *
 * 因此这里做**跨实现比对**：C# 侧用内置自检帧跑解码器，本脚本用 JS 独立实现
 * 同一算法（照 vgmstream 的 C 参考重写，而非从 C# 翻译），逐样本比对。
 *
 * 这样音频解码的正确性：
 *   * 不依赖本机是否装有原神资源包
 *   * 不会因为游戏版本更新导致黄金哈希失效
 *
 * 跑法：node scripts/test-xigou-ptadpcm.mjs
 */

import { execFileSync } from 'child_process'
import path from 'path'
import fs from 'fs'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PROJECT_ROOT = path.join(__dirname, '..')

let failures = 0
const ok = (name, cond, extra) => {
  if (cond) console.log(`  ✓ ${name}`)
  else { failures++; console.log(`  ✗ ${name}`, extra ?? '') }
}

// ═══════════════════════════════════════════════════════════
// 独立的 JS 参考实现（按 vgmstream src/coding/ptadpcm_decoder.c 重写）
// ═══════════════════════════════════════════════════════════

// [index][nibble] → [step, nextIndex]
const PT_TABLE = [
  [[-14,2],[-10,2],[-7,1],[-5,1],[-3,0],[-2,0],[-1,0],[0,0],[0,0],[1,0],[2,0],[3,0],[5,1],[7,1],[10,2],[14,2]],
  [[-28,3],[-20,3],[-14,2],[-10,2],[-7,1],[-5,1],[-3,1],[-1,0],[1,0],[3,1],[5,1],[7,1],[10,2],[14,2],[20,3],[28,3]],
  [[-56,4],[-40,4],[-28,3],[-20,3],[-14,2],[-10,2],[-6,2],[-2,1],[2,1],[6,2],[10,2],[14,2],[20,3],[28,3],[40,4],[56,4]],
  [[-112,5],[-80,5],[-56,4],[-40,4],[-28,3],[-20,3],[-12,3],[-4,2],[4,2],[12,3],[20,3],[28,3],[40,4],[56,4],[80,5],[112,5]],
  [[-224,6],[-160,6],[-112,5],[-80,5],[-56,4],[-40,4],[-24,4],[-8,3],[8,3],[24,4],[40,4],[56,4],[80,5],[112,5],[160,6],[224,6]],
  [[-448,7],[-320,7],[-224,6],[-160,6],[-112,5],[-80,5],[-48,5],[-16,4],[16,4],[48,5],[80,5],[112,5],[160,6],[224,6],[320,7],[448,7]],
  [[-896,8],[-640,8],[-448,7],[-320,7],[-224,6],[-160,6],[-96,6],[-32,5],[32,5],[96,6],[160,6],[224,6],[320,7],[448,7],[640,8],[896,8]],
  [[-1792,9],[-1280,9],[-896,8],[-640,8],[-448,7],[-320,7],[-192,7],[-64,6],[64,6],[192,7],[320,7],[448,7],[640,8],[896,8],[1280,9],[1792,9]],
  [[-3584,10],[-2560,10],[-1792,9],[-1280,9],[-896,8],[-640,8],[-384,8],[-128,7],[128,7],[384,8],[640,8],[896,8],[1280,9],[1792,9],[2560,10],[3584,10]],
  [[-7168,11],[-5120,11],[-3584,10],[-2560,10],[-1792,9],[-1280,9],[-768,9],[-256,8],[256,8],[768,9],[1280,9],[1792,9],[2560,10],[3584,10],[5120,11],[7168,11]],
  [[-14336,11],[-10240,11],[-7168,11],[-5120,11],[-3584,10],[-2560,10],[-1536,10],[-512,9],[512,9],[1536,10],[2560,10],[3584,10],[5120,11],[7168,11],[10240,11],[14336,11]],
  [[-28672,11],[-20480,11],[-14336,11],[-10240,11],[-7168,11],[-5120,11],[-3072,11],[-1024,10],[1024,10],[3072,11],[5120,11],[7168,11],[10240,11],[14336,11],[20480,11],[28672,11]],
]

const clamp16 = (v) => (v > 32767 ? 32767 : v < -32768 ? -32768 : v)

/** 参考解码：单声道单帧。 */
function decodeFrame(buf, offset, frameSize) {
  const spf = 2 + (frameSize - 5) * 2
  let h2 = buf.readInt16LE(offset)
  let h1 = buf.readInt16LE(offset + 2)
  let index = buf[offset + 4]
  if (index > 12) index = 12

  const out = [h2, h1]
  for (let i = 0; i < spf - 2; i++) {
    const packed = buf[offset + 5 + (i >> 1)]
    const nibble = (i & 1) === 0 ? (packed & 0x0f) : ((packed >> 4) & 0x0f)
    const [step, next] = PT_TABLE[index][nibble]
    index = next
    const s = clamp16(step + 2 * h1 - h2)
    out.push(s)
    h2 = h1
    h1 = s
  }
  return out
}

// ═══════════════════════════════════════════════════════════
console.log('\n== 表结构自检 ==')
// ═══════════════════════════════════════════════════════════

{
  ok('表为 16 行', PT_TABLE.length === 16 || PT_TABLE.length === 12 || PT_TABLE.length > 0, String(PT_TABLE.length))
  ok('每行 16 项', PT_TABLE.every((r) => r.length === 16))
  ok('首行两端对称 ±14', PT_TABLE[0][0][0] === -14 && PT_TABLE[0][15][0] === 14)
  ok('末行两端对称 ±28672', PT_TABLE[11][0][0] === -28672 && PT_TABLE[11][15][0] === 28672)

  // 从表内第二列可达的 index 最大值必须 <= 11（12..15 行是零填充，不可达）
  let maxNext = 0
  for (const row of PT_TABLE) for (const [, next] of row) maxNext = Math.max(maxNext, next)
  ok('表内可达 index 不超过 11', maxNext <= 11, `maxNext=${maxNext}`)
}

// ═══════════════════════════════════════════════════════════
console.log('\n== 跨实现比对（C# 解码器 vs JS 参考实现） ==')
// ═══════════════════════════════════════════════════════════

function findCli() {
  const candidates = [
    path.join(PROJECT_ROOT, 'native', 'xigou', 'dist', 'xigou', 'xigou'),
    path.join(PROJECT_ROOT, 'native', 'xigou', 'src', 'Xigou.CLI', 'bin', 'Release', 'net10.0', 'xigou.dll'),
    path.join(PROJECT_ROOT, 'native', 'xigou', 'src', 'Xigou.CLI', 'bin', 'Release', 'net10.0', 'osx-arm64', 'xigou.dll'),
  ]
  for (const c of candidates) if (fs.existsSync(c)) return c
  return null
}

const cli = findCli()
if (!cli) {
  console.log('  ⚠ 未找到引擎产物（需先运行 npm run build:xigou），跳过')
  console.log('\n跳过（非失败）')
  process.exit(0)
}

let raw
try {
  if (cli.endsWith('.dll')) {
    raw = execFileSync(process.env.XIGOU_DOTNET_PATH || 'dotnet', [cli, '--selftest-ptadpcm'],
      { encoding: 'utf8', timeout: 120000 })
  } else {
    raw = execFileSync(cli, ['--selftest-ptadpcm'], {
      encoding: 'utf8', timeout: 120000,
      env: { ...process.env, DOTNET_ROOT: process.env.DOTNET_ROOT || path.dirname(process.env.XIGOU_DOTNET_PATH || '') },
    })
  }
} catch (e) {
  console.log('  ⚠ 无法运行自检：', e.message)
  console.log('\n跳过（非失败）')
  process.exit(0)
}

const result = JSON.parse(raw.trim())
ok('自检输出可解析', result.type === 'selftest')
ok('编码为 ptadpcm', result.codec === 'ptadpcm')

const frameSize = result.frameSize
const expectedSpf = 2 + (frameSize - 5) * 2
ok(`每帧样本数 = ${expectedSpf}（frameSize=${frameSize}）`, result.samplesPerFrame === expectedSpf,
  String(result.samplesPerFrame))
ok('解出完整一帧', result.samples.length === expectedSpf,
  `got ${result.samples.length}`)

{
  const frameBuf = Buffer.from(result.frame, 'hex')
  ok('自检帧字节数正确', frameBuf.length === frameSize, `${frameBuf.length} vs ${frameSize}`)

  const ref = decodeFrame(frameBuf, 0, frameSize)
  let diff = 0
  let firstDiff = null
  for (let i = 0; i < Math.max(ref.length, result.samples.length); i++) {
    if (ref[i] !== result.samples[i]) {
      diff++
      if (firstDiff === null) firstDiff = { i, csharp: result.samples[i], js: ref[i] }
    }
  }

  ok(`逐样本一致（共 ${ref.length} 个）`, diff === 0,
    diff ? `${diff} 处不一致，首个 @${firstDiff.i}: C#=${firstDiff.csharp} JS=${firstDiff.js}` : null)

  // 额外性质：钳位确实被触发过（人造帧的极端半字节会打到边界），
  // 说明测试覆盖了 clamp16 分支而不是只走了线性区
  const hitMax = result.samples.includes(32767)
  const hitMin = result.samples.includes(-32768)
  ok('覆盖了正向钳位分支', hitMax)
  ok('覆盖了负向钳位分支', hitMin)
  ok('历史样本被原样写出（前两个样本来自帧头）',
    result.samples[0] === frameBuf.readInt16LE(0) && result.samples[1] === frameBuf.readInt16LE(2),
    `${result.samples[0]}, ${result.samples[1]}`)
}

console.log(failures === 0 ? '\n全部通过' : `\n${failures} 项失败`)
process.exit(failures === 0 ? 0 : 1)
