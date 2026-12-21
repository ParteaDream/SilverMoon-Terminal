#!/usr/bin/env node
/**
 * 生成 electron/character-voice-audio-seed.json —— 角色语音的四语言在线音频表。
 *
 * 只在需要更新内置音频基准时运行（需要联网，逐个角色访问米游社观测枢）：
 *   node scripts/build-character-voice-audio-seed.mjs
 *   # 静态域不可达时可换接口域：
 *   node scripts/build-character-voice-audio-seed.mjs --api-base https://api-takumi.mihoyo.com
 *
 * 数据来源：
 *   1. 频道 25 的内容列表拿到「角色名 → 词条 content_id」；
 *   2. 每个词条的「配音展示」模块（component_id=role_voice）包含
 *      汉语 / 日语 / 英语 / 韩语 四个页签，每行有 name + audio_url；
 *   3. 用现有 character-voices-seed.json 的中文标题做归一化匹配，
 *      只把「词条标题 → 四语言音频 URL」写进产物。衣装语音会额外
 *      兼容「衣装·闲聊·准备 → 闲聊·准备」与
 *      「衣装·元素战技·其一 → 元素战技·其一（衣装：…）」两种站点写法。
 *
 * 这样运行期不需要联网，也不会因为观测枢改版而丢音频：
 * 展示文本仍来自本地 character_voices，音频按标题精确对应。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

// 解析 / 配对逻辑与主进程共用，避免运行期补抓和构建期种子两份实现漂移。
const require = createRequire(import.meta.url)
const voiceAudio = require('../electron/character-voice-audio.cjs')

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const VOICE_SEED = path.join(ROOT, 'electron', 'character-voices-seed.json')
const OUT_FILE = path.resolve(ROOT, readArg('out', 'electron/character-voice-audio-seed.json'))
const API_BASE = readArg('api-base', 'https://act-api-takumi-static.mihoyo.com').replace(/\/+$/, '')
const CHANNEL_URL = `${API_BASE}/common/blackboard/ys_obc/v1/home/content/list?channel_id=25&app_sn=ys_obc`
const ENTRY_URL = `${API_BASE}/hoyowiki/genshin/wapi/entry_page?entry_page_id=`
const DELAY_MS = Number(readArg('delay', '120'))
const CONCURRENCY = Math.max(1, Math.min(6, Number(readArg('concurrency', '4')) || 4))
const LIMIT = Number(readArg('limit', '0')) || 0
const ONLY = readArg('only', '').split(',').map(s => s.trim()).filter(Boolean)

function readArg(name, fallback = '') {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] || fallback : fallback
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

const fetchJson = (url) => voiceAudio.fetchJson(url, { timeoutMs: 30000, retries: 3 })

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length)
  let next = 0
  async function worker() {
    while (next < items.length) {
      const index = next++
      results[index] = await fn(items[index], index)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

const voiceSeed = JSON.parse(fs.readFileSync(VOICE_SEED, 'utf8'))
const characters = Array.isArray(voiceSeed.characters) ? voiceSeed.characters : []
if (!characters.length) {
  console.error('[voice-audio] character-voices-seed.json 里没有 characters')
  process.exit(1)
}

console.log(`[voice-audio] 读取频道角色列表…`)
const channel = await fetchJson(CHANNEL_URL)
const channelRows = voiceAudio.parseChannelList(channel)
if (!channelRows.length) {
  console.error('[voice-audio] 频道列表为空：', JSON.stringify(channel).slice(0, 300))
  process.exit(1)
}
const channelByName = new Map(channelRows.map(row => [row.title, row]))
const localByName = new Map(characters.map(c => [String(c.name || '').trim(), c]))
console.log(`[voice-audio] 频道 ${channelRows.length} 条；本地角色 ${characters.length} 个`)

// 以频道为准生成目标：本地种子没有的新角色也要能进音频表，
// 否则 --only 米提亚 这类新角色会被静默跳过（只有文字、没有音频）。
const seenNames = new Set()
const targets = []
for (const row of channelRows) {
  const name = String(row.title || '').trim()
  if (!name || seenNames.has(name)) continue
  seenNames.add(name)
  targets.push({ name, id: row.id, source: localByName.get(name) || null })
}
const channelOnly = targets.filter(target => !target.source).map(target => target.name)
console.log(`[voice-audio] 频道新增 ${channelOnly.length} 个本地种子没有的角色${channelOnly.length ? `：${channelOnly.slice(0, 8).join('、')}${channelOnly.length > 8 ? '…' : ''}` : ''}`)
const missingCharacters = characters.filter(c => !channelByName.has(String(c.name || '').trim())).map(c => c.name)
if (missingCharacters.length) {
  console.warn(`[voice-audio] 频道里找不到 ${missingCharacters.length} 个本地角色：${missingCharacters.join('、')}`)
}

const filteredTargets = ONLY.length ? targets.filter(t => ONLY.includes(t.name)) : targets
const work = LIMIT > 0 ? filteredTargets.slice(0, LIMIT) : filteredTargets
console.log(`[voice-audio] 开始抓取 ${work.length} 个词条（并发 ${CONCURRENCY}）…`)
let done = 0
const failures = []
const results = await mapLimit(work, CONCURRENCY, async (target) => {
  try {
    const entry = await fetchJson(ENTRY_URL + target.id)
    if (entry?.retcode !== 0) throw new Error(entry?.message || `retcode ${entry?.retcode}`)
    const byLang = voiceAudio.parseVoiceModule(entry)
    if (!byLang) {
      // 频道里有些非角色条目（如「奇偶·男性」）没有 role_voice；
      // 本地种子角色缺模块才算异常，频道新增条目直接跳过即可。
      if (!target.source) {
        console.warn(`[voice-audio] 忽略 ${target.name}：没有 role_voice 模块`)
        return null
      }
      throw new Error('没有 role_voice 模块')
    }
    const built = voiceAudio.buildCharacterAudio({
      byLang,
      localVoices: target.source?.voices || [],
    })
    done++
    if (done % 10 === 0 || done === work.length) {
      console.log(`[voice-audio] ${done}/${work.length}…`)
    }
    return {
      name: target.name,
      entry_page_id: target.id,
      source_url: `${voiceAudio.PAGE_URL}${target.id}/detail?bbs_presentation_style=no_header&visit_device=mobile`,
      languages: built.languages,
      voice_count: built.voices.length,
      missing_count: built.missing.length,
      voices: built.voices,
    }
  } catch (e) {
    failures.push({ name: target.name, id: target.id, error: e.message })
    console.warn(`[voice-audio] 跳过 ${target.name}：${e.message}`)
    return null
  } finally {
    if (DELAY_MS > 0) await sleep(DELAY_MS)
  }
})

const ok = results.filter(Boolean)
const totalVoices = ok.reduce((n, c) => n + c.voice_count, 0)
const totalAudio = ok.reduce((n, c) => n + c.voices.reduce((m, v) => m + Object.keys(v.audio).length, 0), 0)
const payload = {
  schema_version: 1,
  generated_at: new Date().toISOString(),
  source: voiceAudio.PAGE_URL,
  channel_url: CHANNEL_URL,
  character_count: ok.length,
  voice_count: totalVoices,
  audio_count: totalAudio,
  characters: ok,
}
fs.writeFileSync(OUT_FILE, JSON.stringify(payload) + '\n', 'utf8')
const bytes = fs.statSync(OUT_FILE).size
console.log(`[voice-audio] 写入 ${path.relative(ROOT, OUT_FILE)}：${ok.length} 名角色 / ${totalVoices} 条语音 / ${totalAudio} 个音频，${(bytes / 1024 / 1024).toFixed(2)} MB`)
if (missingCharacters.length) console.log(`[voice-audio] 频道缺失角色 ${missingCharacters.length} 个：${missingCharacters.join('、')}`)
if (failures.length) {
  console.log(`[voice-audio] 失败 ${failures.length} 个：${failures.map(f => f.name).join('、')}`)
  process.exitCode = 2
}
