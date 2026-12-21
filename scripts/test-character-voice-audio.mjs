// 角色语音在线音频：解析 / 对齐 / 缓存 / 观测枢抓取的单测。
// 全部离线运行，fetch 由各用例注入；真实网络只由构建脚本或应用运行期使用。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { normalizeVoiceTitle as normalizeRenderer } from '../src/utils/voiceAudio.mjs'

const require = createRequire(import.meta.url)
const voiceAudio = require('../electron/character-voice-audio.cjs')

let passed = 0
let failed = 0

async function test(name, fn) {
  try {
    await fn()
    passed++
    console.log(`  ok  ${name}`)
  } catch (error) {
    failed++
    console.error(`  fail ${name}`)
    console.error(error?.stack || error)
  }
}

function voiceEntry() {
  const make = (lang, prefix) => ({
    tab_name: lang,
    table: [
      { name: '初次见面…', content: '你好，我是米提亚。', audio_url: `https://cdn.test/${prefix}/hello.mp3` },
      { name: '闲聊·其一', content: '今天天气不错。', audio_url: `//cdn.test/${prefix}/chat-1.mp3` },
      { name: '闲聊·其一', content: '我们去走走。', audio_url: `https://cdn.test/${prefix}/chat-2.mp3` },
      { name: '没有音频', content: '这一行只有 http。', audio_url: 'http://cdn.test/blocked.mp3' },
    ],
  })
  return {
    retcode: 0,
    data: {
      page: {
        modules: [
          { components: [{ component_id: 'other', data: { list: [] } }] },
          {
            components: [{
              component_id: 'role_voice',
              data: {
                list: [
                  make('汉语', 'zh'),
                  make('日语', 'ja'),
                  make('英语', 'en'),
                  make('韩语', 'ko'),
                ],
              },
            }],
          },
        ],
      },
    },
  }
}

function jsonResponse(data) {
  return {
    ok: true,
    status: 200,
    json: async () => data,
  }
}

await test('normalizeVoiceTitle 与渲染层规则一致', () => {
  const samples = [
    '初次见面…',
    ' 闲聊 · 其一 ',
    '衣装·闲聊·准备',
    '元素战技·其一（衣装：殷红终夜）',
    '...',
    '·其一·',
    'ＡＢＣ　１２３',
    '',
  ]
  for (const sample of samples) {
    assert.equal(voiceAudio.normalizeVoiceTitle(sample), normalizeRenderer(sample), sample)
  }
})

await test('parseChannelList 递归收集角色与词条 id', () => {
  const rows = voiceAudio.parseChannelList({
    data: {
      list: [
        { title: '米提亚', content_id: 510137 },
        {
          title: '分组',
          children: [{ title: '瓦列里', content_id: '510136' }],
          list: [{ title: '空条目', content_id: 0 }],
        },
      ],
    },
  })
  assert.deepEqual(rows.map(row => [row.title, row.id]), [
    ['米提亚', 510137],
    ['瓦列里', 510136],
  ])
})

await test('parseVoiceModule 解析四语言、丢弃 http 与重复标题', () => {
  const byLang = voiceAudio.parseVoiceModule(voiceEntry())
  assert.ok(byLang instanceof Map)
  assert.equal(byLang.size, 4)
  const zh = byLang.get('zh')
  assert.equal(zh.get('初次见面').length, 1)
  assert.equal(zh.get('闲聊·其一').length, 2)
  assert.equal(zh.has('没有音频'), false)
  assert.equal(zh.get('初次见面')[0].audio, 'https://cdn.test/zh/hello.mp3')
  const chat = zh.get('闲聊·其一')[0]
  assert.equal(chat.audio, 'https://cdn.test/zh/chat-1.mp3')
  assert.equal(chat.order >= 0, true)
  assert.equal(byLang.get('ja').get('初次见面')[0].audio, 'https://cdn.test/ja/hello.mp3')
})

await test('parseVoiceModule 兼容字符串 payload，缺模块返回 null', () => {
  const payload = voiceEntry().data.page.modules[1].components[0].data
  const entry = {
    data: { page: { modules: [{ components: [{ component_id: 'role_voice', data: JSON.stringify(payload) }] }] } },
  }
  assert.equal(voiceAudio.parseVoiceModule(entry).get('zh').size, 2)
  assert.equal(voiceAudio.parseVoiceModule({ data: { page: { modules: [] } } }), null)
})

await test('buildCharacterAudio 无本地文字时按观测枢顺序生成', () => {
  const built = voiceAudio.buildCharacterAudio({ byLang: voiceAudio.parseVoiceModule(voiceEntry()) })
  assert.equal(built.voice_count, 3)
  assert.equal(built.audio_count, 12)
  assert.deepEqual(built.voices.map(voice => voice.title), ['初次见面…', '闲聊·其一', '闲聊·其一'])
  assert.equal(built.voices[1].audio.zh, 'https://cdn.test/zh/chat-1.mp3')
  assert.equal(built.voices[2].audio.zh, 'https://cdn.test/zh/chat-2.mp3')
  assert.deepEqual(built.languages.map(lang => lang.key), ['zh', 'ja', 'en', 'ko'])
})

await test('buildCharacterAudio 同名条目按台词对齐，而不是按顺序硬套', () => {
  const built = voiceAudio.buildCharacterAudio({
    byLang: voiceAudio.parseVoiceModule(voiceEntry()),
    localVoices: [
      { title: '闲聊·其一', content: '我们今天去走走。' },
      { title: '闲聊·其一', content: '今天天气不错。' },
    ],
  })
  assert.equal(built.voice_count, 2)
  assert.equal(built.voices[0].audio.zh, 'https://cdn.test/zh/chat-2.mp3')
  assert.equal(built.voices[1].audio.zh, 'https://cdn.test/zh/chat-1.mp3')
  assert.equal(built.voices[0].audio.ja, 'https://cdn.test/ja/chat-2.mp3')
  assert.equal(built.missing.length, 0)
})

await test('buildCharacterAudio 支持衣装前缀与衣装后缀两种观测枢写法', () => {
  const byLang = new Map([
    ['zh', new Map([
      ['闲聊·准备', [{ title: '闲聊·准备', audio: 'https://cdn.test/outfit-chat.mp3', content: '准备好了。', order: 0 }]],
      ['元素战技·其一(衣装:殷红终夜)', [{
        title: '元素战技·其一（衣装：殷红终夜）',
        audio: 'https://cdn.test/outfit-skill.mp3',
        content: '燃烧吧。',
        order: 1,
      }]],
    ])],
  ])
  const built = voiceAudio.buildCharacterAudio({
    byLang,
    localVoices: [
      { title: '衣装·闲聊·准备', content: '准备好了。' },
      { title: '衣装·元素战技·其一', content: '燃烧吧。' },
    ],
  })
  assert.equal(built.voices[0].audio.zh, 'https://cdn.test/outfit-chat.mp3')
  assert.equal(built.voices[1].audio.zh, 'https://cdn.test/outfit-skill.mp3')
})

await test('buildCharacterAudio 本地完全对不上时退回观测枢全量', () => {
  const built = voiceAudio.buildCharacterAudio({
    byLang: voiceAudio.parseVoiceModule(voiceEntry()),
    localVoices: [{ title: '不存在的语音', content: '完全无关。' }],
  })
  assert.equal(built.voice_count, 3)
  assert.equal(built.missing.length, 0)
})

await test('findChannelRow 精确名优先，再去括注兜底', () => {
  const rows = [{ title: '米提亚', id: 1 }, { title: '瓦列里', id: 2 }]
  assert.equal(voiceAudio.findChannelRow(rows, '瓦列里').id, 2)
  assert.equal(voiceAudio.findChannelRow(rows, '米提亚（新）').id, 1)
  assert.equal(voiceAudio.findChannelRow(rows, '不存在'), null)
})

await test('fetchCharacterVoiceAudio 走频道 + 词条，并带四语言音频', async () => {
  const calls = []
  const fetchImpl = async (targetUrl) => {
    calls.push(String(targetUrl))
    if (String(targetUrl).includes('/home/content/list')) {
      return jsonResponse({ data: { list: [{ title: '米提亚', content_id: 510137 }] } })
    }
    if (String(targetUrl).includes('/entry_page')) {
      return jsonResponse(voiceEntry())
    }
    throw new Error(`unexpected url: ${targetUrl}`)
  }
  const entry = await voiceAudio.fetchCharacterVoiceAudio({
    name: '米提亚',
    apiBase: 'https://mock.voice.test',
    fetchImpl,
    retries: 1,
  })
  assert.equal(entry.entry_page_id, 510137)
  assert.equal(entry.voice_count, 3)
  assert.equal(entry.audio_count, 12)
  assert.match(entry.source_url, /510137/)
  assert.equal(calls.length, 2)
})

await test('fetchCharacterVoiceAudio 频道缺失时用搜索兜底并清洗高亮', async () => {
  const fetchImpl = async (targetUrl) => {
    const url = String(targetUrl)
    if (url.includes('/home/content/list')) return jsonResponse({ data: { list: [] } })
    if (url.includes('/search')) {
      return jsonResponse({
        data: {
          list: [
            { entry_page_id: 111, name: '不相关', menus: [{ name: '武器' }] },
            { entry_page_id: 510136, name: '<em>瓦列里</em>', menus: [{ name: '角色' }] },
          ],
        },
      })
    }
    if (url.includes('/entry_page')) return jsonResponse(voiceEntry())
    throw new Error(`unexpected url: ${targetUrl}`)
  }
  const entry = await voiceAudio.fetchCharacterVoiceAudio({
    name: '瓦列里',
    apiBase: 'https://mock.voice.test',
    fetchImpl,
    retries: 1,
  })
  assert.equal(entry.entry_page_id, 510136)
})

await test('语音缓存读写、坏文件重置与新旧选择', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-audio-test-'))
  const file = voiceAudio.voiceAudioCacheFile(dir)
  try {
    const cache = voiceAudio.emptyVoiceAudioCache()
    assert.equal(voiceAudio.getVoiceAudioCacheEntry(cache, '米提亚'), null)
    assert.equal(voiceAudio.putVoiceAudioCacheEntry(cache, {
      name: '米提亚',
      fetched_at: '2026-11-10T00:00:00.000Z',
      voices: [{ title: '初次见面', audio: { zh: 'https://cdn.test/a.mp3' } }],
    }), true)
    assert.equal(voiceAudio.putVoiceAudioCacheEntry(cache, {
      name: '无音频',
      voices: [{ title: 'x', audio: {} }],
    }), false)
    assert.equal(voiceAudio.putVoiceAudioCacheEntry(cache, {
      name: '瓦列里',
      fetched_at: '2026-11-10T00:00:00.000Z',
      voices: [
        { title: 'a', audio: { zh: 'https://cdn.test/a.mp3' } },
        { title: 'b', audio: { zh: 'https://cdn.test/b.mp3' } },
      ],
    }), true)
    assert.equal(voiceAudio.putVoiceAudioCacheEntry(cache, {
      name: '瓦列里',
      fetched_at: '2026-11-11T00:00:00.000Z',
      voices: [{ title: 'a', audio: { zh: 'https://cdn.test/a.mp3' } }],
    }), false)
    assert.equal(voiceAudio.getVoiceAudioCacheEntry(cache, '瓦列里').voices.length, 2)
    voiceAudio.writeVoiceAudioCache(file, cache)
    const loaded = voiceAudio.readVoiceAudioCache(file)
    assert.equal(voiceAudio.getVoiceAudioCacheEntry(loaded, '米提亚').voices.length, 1)
    assert.equal(voiceAudio.getVoiceAudioCacheEntry(loaded, '无音频'), null)

    const seed = {
      name: '米提亚',
      voices: [{ title: '旧', audio: { zh: 'https://cdn.test/old.mp3' } }],
    }
    const cached = voiceAudio.getVoiceAudioCacheEntry(loaded, '米提亚')
    assert.equal(voiceAudio.pickVoiceAudioEntry(seed, cached, '2026-11-03T00:00:00.000Z').voices[0].title, '初次见面')
    assert.equal(voiceAudio.pickVoiceAudioEntry(seed, null, '2026-11-03T00:00:00.000Z').voices[0].title, '旧')
    const richerSeed = {
      name: '米提亚',
      voices: [
        { title: 'a', audio: { zh: 'https://cdn.test/a.mp3' } },
        { title: 'b', audio: { zh: 'https://cdn.test/b.mp3' } },
      ],
    }
    const partialCache = {
      name: '米提亚',
      fetched_at: '2026-11-12T00:00:00.000Z',
      voices: [{ title: 'a', audio: { zh: 'https://cdn.test/a.mp3' } }],
    }
    assert.equal(voiceAudio.pickVoiceAudioEntry(richerSeed, partialCache, '2026-11-03T00:00:00.000Z'), richerSeed)

    fs.writeFileSync(file, '{坏缓存', 'utf-8')
    const reset = voiceAudio.readVoiceAudioCache(file)
    assert.deepEqual(reset.characters, {})
    assert.equal(fs.readdirSync(dir).some(name => name.includes('.corrupt-')), true)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

await test('缓存超过上限时淘汰最旧条目', () => {
  const cache = voiceAudio.emptyVoiceAudioCache()
  for (let i = 0; i <= voiceAudio.MAX_CACHE_CHARACTERS; i++) {
    voiceAudio.putVoiceAudioCacheEntry(cache, {
      name: `角色${i}`,
      fetched_at: new Date(1700000000000 + i * 1000).toISOString(),
      voices: [{ title: 'x', audio: { zh: `https://cdn.test/${i}.mp3` } }],
    })
  }
  assert.equal(Object.keys(cache.characters).length, voiceAudio.MAX_CACHE_CHARACTERS)
  assert.equal(cache.characters['角色0'], undefined)
  assert.equal(cache.characters['角色1'] !== undefined, true)
})

console.log(`\n角色语音音频测试：${passed} 通过，${failed} 失败`)
if (failed > 0) process.exitCode = 1
