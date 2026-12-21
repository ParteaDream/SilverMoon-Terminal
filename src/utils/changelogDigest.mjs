// ═════════════════════════════════════════════════════════════════
// changelogDigest.mjs — 把 CHANGELOG.md 的逐条记录归纳成人能看懂的摘要
//
// CHANGELOG.md 仍然是唯一事实来源：这里只做「筛选 + 收束 + 改写」，
// 不新增第二份数据文件，也不保存任何摘要文本。设置 → 版本信息 →
// 软件更新 Changelog 的「简明」视图直接用这份归纳结果。
//
// 目标：
//   1. 只保留用户能感知的新增 / 变更 / 修复，技术记录（数据 / 构建 / 文档、
//      脚本、表名、性能数字等）省略或一句话带过；
//   2. 去掉「原先 … 现在 …」里的实现细节，只留用户看到的结果；
//   3. 同一模块的多条记录合并成一行，避免一条一件小事刷屏。
// ═════════════════════════════════════════════════════════════════

/** 摘要只分两块：新增 / 改进，与问题修复。 */
export const DIGEST_BLOCK_DEFS = [
  {
    key: 'added',
    title: '新增与改进',
    hint: '现在能做什么、哪里变好用了',
    sections: ['新增', '变更', '移除'],
    kind: 'feature',
  },
  {
    key: 'fixed',
    title: '问题修复',
    hint: '已经修好的问题',
    sections: ['修复', '安全'],
    kind: 'fix',
  },
]

/** 只影响打包、文档与数据同步的分类不进入摘要。 */
const INTERNAL_SECTIONS = new Set(['数据', '文档', '构建'])

const SECTION_WEIGHT = {
  新增: 34,
  变更: 18,
  移除: 4,
  修复: 30,
  安全: 8,
}

// ── 技术性判断 ────────────────────────────────────────────────────
// 只用来「丢句子 / 丢分句」，宁少勿多：这里的词命中就说明这句话
// 是写给人看的功能描述之外的技术细节（文件名、命令、表名、性能数字等）。
const TECH_PATTERNS = [
  /`[^`]*`/,
  /\b(?:npm|npx|pnpm|yarn|git|node|seed)\b/i,
  /\b(?:gpt|deepseek|claude|gemini|llm|openai)[\w.-]*/i,
  /\b[\w./-]+\.(?:mjs|cjs|jsx?|tsx?|json|db|md|css|scss|html|ya?ml|webp|png|svg|log)\b/i,
  /\b(?:IPC|preload|localStorage|IndexedDB|SQLite|SQL|DOM|z-index|Tailwind|CSS|Vite|React|Electron|WebView|SSE|BOM|CSV|XLSX|PTADPCM|WAV|OBJ|dotnet|deepseek|chatgpt|openai|ShipIt|ResizeObserver|manifest|jsDelivr)\b/i,
  /\b[A-Z][a-z]+(?:[A-Z][a-zA-Z0-9]+)+\b/,
  /\b[A-Za-z]\w*(?:_\w+)+\b/,
  /\b[a-z]+(?:[A-Z][a-z0-9]+)+\b/,
  /\b(?:p50|p95|fps)\b/i,
  /\d\s?(?:Hz|ms|fps|KB|MB|GB)\b/i,
  /(?:数据库表|数据表|表名|字段|外键|Schema|schema|脚手架|脚本|单测|回归测试|测试脚本|门禁|校验|种子|爬虫|构建|打包|编译|依赖|重构|渲染|组件|函数|源码|代码|控制台|报错|异常栈|commit|分支名?|仓库|CHANGELOG|README|package\.json)/,
  /每帧|逐帧|合成器|滚动时间线|requestAnimationFrame|timeupdate/i,
  /(?:克隆|预取|回调|变量|像素|几何|时序|落位|校正|并发|进程|侧车|codesign|SIGTERM|SIGKILL|DDL|快照|分块|断点|归档单文件|缓存键|缓冲区|二进制|序列化|解析器|正则|转义|字符串|数值|阈值|兜底|异步|队列|调度|主进程|挂载|摘除|alpha|bbox)/i,
  /(?:object-contain|fullscreen|hover|focus-visible|outline-none|bg-transparent|!important|images\*|paramN|auto-fit)/i,
  /(?:签名|codesign|Mach-O|asar|Resources\/|硬上限|不超出界面|提示词|本地缓存|大小一致|口径|深链|⌊|⌋)/,
  /\bAPI(?:\s*Key)?\b/,
  /功能无变化|三层策略|\d+px/,
]

/** 修复类里值得保留的「用户能感知的问题」信号。 */
const FIX_SIGNAL_RE = /不|没|无|错|丢|闪|卡|裁|遮|挡|慢|顿|涩|失败|异常|乱|溢出|重复|失效|消失|崩|空白|延迟|跳|断|残|坏|漏|变形|偏|顶|吞|误|正常|恢复|再也|避免|问题|修复|修正|解决|混用|缺|缺失|盖住|压住|夹住|露出|抖动|晃动|错位|错乱|串|颠倒|反了|过期|吃掉|挤|裂|模糊|锯齿|发涩|一卡一卡|去掉|移除|改名|改为/

/** 模块名本身就描述了症状时，可以单独作为一行修复说明。 */
const SYMPTOM_MODULE_RE = /被|不|没|无法|错|丢|失败|卡死|卡顿|卡住|移入|吞|跳|闪|裁|遮|挡|慢|断|空白|异常|乱|溢出|重复|抖动|变形|偏/

const FEATURE_VERB_RE = /新增|支持|可以|可|能|会|一键|自动|显示|打开|切换|导入|导出|查看|搜索|编辑|拖拽|播放|下载|保存|管理|自定义|调整|更新|补充|重做|优化|提供|记住|合并|评分|计算|对比|定位|跳转|生成|排序|筛选|标记|收藏|分享|改名|改为|增加|提升|撤下|移除|统一|联动/

const LEADING_CONJUNCTION_RE = /^(?:并且|并同时|并|且|而|以及|同时|另外|然后|再|接着|此外|加上|与)/
const LEADING_CAUSE_RE = /^(?:导致|使得|造成)/
const LEADING_FIX_RE = /^(?:修复|修正|解决)[:：]?\s*/

/** 「新小程序」「新板块」这类只有半句的提示语，后面已经有正文时不再保留。 */
const STUB_RE = /^(?:新小程序|新板块|新应用|新功能|新页面|新视图|新模块|新玩法)$/

const PERF_RULES = [
  [/滚动|滑动|拖动/, '滚动与拖动更顺'],
  [/加载|启动|打开/, '加载与启动更快'],
  [/内存|显存|峰值|GPU/, '更省内存与显存'],
  [/包体|安装包|体积|存档/, '占用体积更小'],
  [/切页|缩放|翻页|跟手/, '切页与缩放更跟手'],
  [/帧|卡顿|动画/, '动画更流畅'],
]

function len(text) {
  return Array.from(text).length
}

function stripMarkdown(text) {
  return String(text ?? '')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
}

function stripTechnicalParens(text) {
  const dropIfTech = (whole, inner) => (isTechnical(inner) ? '' : whole)
  return text
    .replace(/（([^（）]*)）/g, dropIfTech)
    .replace(/\(([^()]*)\)/g, dropIfTech)
}

function isTechnical(text) {
  const core = stripTechnicalParens(stripMarkdown(String(text ?? '')))
  return TECH_PATTERNS.some(re => re.test(core))
}

function splitSentences(text) {
  return String(text ?? '')
    .split(/(?<=[。！？!?])/)
    .map(part => part.trim())
    .filter(Boolean)
}

function splitClauses(text) {
  const parts = []
  let buffer = ''
  let depth = 0
  for (const char of String(text ?? '')) {
    if (char === '（' || char === '(' || char === '「' || char === '【') depth += 1
    else if (char === '）' || char === ')' || char === '」' || char === '】') depth = Math.max(0, depth - 1)
    buffer += char
    if (depth === 0 && (char === '，' || char === '；' || char === ',' || char === ';')) {
      parts.push(buffer)
      buffer = ''
    }
  }
  if (buffer) parts.push(buffer)
  return parts
}

function cleanClause(clause) {
  return stripTechnicalParens(stripMarkdown(clause))
    .replace(/对\s*[\w-]+(?:\.[\w-]+)+(?:\/\S*)?\s*的/g, '')
    .replace(/^[\s，,；;、:：。]+/, '')
    .replace(/[\s，,；;、:：。]+$/, '')
    .replace(/(?<!\d)[：:](?!\d)/g, '，')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

/** 分句里用「、」并列的列表：技术项之后的内容多半也是技术细节，一并省掉。 */
function filterListSegments(clause) {
  const segments = clause.split('、')
  if (segments.length === 1) return isTechnical(clause) ? '' : clause
  const kept = []
  for (const segment of segments) {
    const value = segment.trim()
    if (!value || isTechnical(value)) break
    kept.push(value)
  }
  return kept.join('、')
}

/** 「设置 → 版本信息 → 软件更新 Changelog」这类长前缀只保留最后一段。 */
function normalizeOwner(prefix) {
  let value = String(prefix ?? '').trim()
  if (value.includes('→')) value = value.split('→').pop().trim()
  value = value
    .replace(/(?:的)?(?:右侧|左侧|顶部|底部|右上|右下|左上|左下|内侧|里侧|内|里)$/, '')
    .trim()
  return value
}

/** 把「模块：说明」拆开；拆不出可信的模块名时整条当说明。 */
function splitModule(text) {
  const colonIndex = text.search(/[：:]/)
  if (colonIndex <= 0) return { module: '', body: text }

  const prefix = text.slice(0, colonIndex).trim()
  const body = text.slice(colonIndex + 1).trim()

  const hotfix = prefix.match(/^(?:仅)?(?:更新器|打包|构建)?热修$/)
  if (hotfix) {
    return { module: /打包|构建/.test(prefix) ? '安装包' : '更新器', body }
  }

  // 「版本速览右侧新增「版本导航条」：…」——模块是「新增」之前的部分
  const addIndex = prefix.lastIndexOf('新增')
  if (addIndex > 0) {
    const owner = normalizeOwner(prefix.slice(0, addIndex))
    if (owner && len(owner) <= 18 && !isTechnical(owner)) {
      const added = prefix.slice(addIndex)
      return { module: owner, body: body ? `${added}，${body}` : added }
    }
  }

  const owner = normalizeOwner(prefix)
  const invalid =
    !owner ||
    len(owner) > 24 ||
    isTechnical(owner) ||
    /[，。；、]$/.test(owner) ||
    /(?:问题|时候|之后|之前|现在|可以|支持|新增|修复|缺失|异常|重写|升级|改为|撤下|移除)$/.test(owner) ||
    /(?:支持|可以|新增|重写|升级|改为|撤下|移除|修复|修正|解决|把|将)/.test(owner)

  if (invalid) return { module: '', body: text }
  return { module: owner, body }
}

/** 拆不出可读内容时，症状本身也常常是一句清楚的话。 */
function symptomLine(module, section) {
  if (module && SYMPTOM_MODULE_RE.test(module)) {
    return { module: '', text: module, section, stub: false }
  }
  return null
}

/** 从一条原始记录里抽出「用户视角的一句话」。 */
function distillEntry(raw, section, kind, maxText) {
  const text = String(raw ?? '').trim()
  if (!text) return null

  const { module, body } = splitModule(text)
  let rest = body

  if (kind === 'fix') {
    rest = rest.replace(LEADING_FIX_RE, '')
    // 「问题描述；现在…」：现在之后是如何实现的，用户不关心
    const nowIndex = rest.indexOf('现在')
    if (nowIndex >= 8) rest = rest.slice(0, nowIndex)
    // 「问题：实现细节」
    const detailIndex = rest.search(/[：:]/)
    if (detailIndex >= 6) rest = rest.slice(0, detailIndex)
  }

  let candidates = []
  for (const sentence of splitSentences(rest)) {
    for (const rawClause of splitClauses(sentence)) {
      let clause = cleanClause(rawClause).replace(LEADING_CONJUNCTION_RE, '').trim()
      if (!clause) continue
      clause = filterListSegments(clause)
      if (!clause) continue
      if (kind === 'fix') {
        // 「修正信息显示与图片加载」去掉动词后就没剩下问题信号，那就留着动词
        const stripped = clause.replace(LEADING_FIX_RE, '').trim()
        if (stripped && FIX_SIGNAL_RE.test(stripped)) clause = stripped
      }
      if (!clause) continue
      candidates.push({
        text: clause.replace(LEADING_CAUSE_RE, ''),
        signal: kind === 'fix' ? FIX_SIGNAL_RE.test(clause) : true,
      })
    }
  }

  // 「新板块。侧栏新增…」这类只有半句的提示语，有正文时丢掉
  while (candidates.length > 1 && STUB_RE.test(candidates[0].text)) candidates.shift()

  if (kind === 'fix') {
    const first = candidates.findIndex(item => item.signal)
    if (first < 0) return symptomLine(module, section)
    // 「原先浮在图上，会挡住折线」：问题本身没有主语时，保留前面那半句上下文
    const keepContext =
      first > 0 &&
      !candidates[first - 1].signal &&
      len(candidates[first - 1].text) >= 6 &&
      /^(?:会|就|并|且|或|则|又|仍|还|已|使|让|导致|造成)/.test(candidates[first].text)
    candidates = [
      ...(keepContext ? [candidates[first - 1]] : []),
      ...candidates.filter((item, index) => index >= first && item.signal),
    ]
  }

  const chosen = []
  let used = 0
  let truncated = false
  for (const item of candidates) {
    const cost = (chosen.length > 0 ? 1 : 0) + len(item.text)
    if (used + cost > maxText) {
      truncated = true
      continue
    }
    chosen.push(item.text)
    used += cost
  }

  let result = chosen.join('，')
  if (!result && candidates.length > 0) {
    // 第一句就超过预算：硬截，别让整条消失
    result = Array.from(candidates[0].text)
      .slice(0, maxText - 1)
      .join('')
      .replace(/[，,；;、\s（(「【]+$/, '')
  }
  if (result) {
    result = result.replace(/[，,；;、\s]+$/, '')
    if (truncated) result += '…'
  }

  if (len(result) < 6) return symptomLine(module, section)
  // 「详情栏、分类彩色标签」这类没有谓语的残句，宁可不显示
  if (kind === 'feature' && len(result) < 12 && !FEATURE_VERB_RE.test(result)) return null

  if (module && result.startsWith(`${module}：`)) {
    result = result.slice(module.length + 1).trim()
  }

  return { module, text: result, section, stub: false }
}

function scoreEntry(entry) {
  let score = SECTION_WEIGHT[entry.section] ?? 0
  if (/新(?:增|版|加)?[^。]{0,10}(?:小程序|板块|应用|页面|视图|模块|功能)/.test(entry.text)) score += 38
  if (/^新(?:小程序|板块|应用|页面|视图|模块)/.test(entry.text)) score += 26
  if (/新增/.test(entry.text)) score += 6
  if (/重新|全新|支持|可以|可直接|一键/.test(entry.text)) score += 4
  if (entry.section === '修复' || entry.section === '安全') {
    if (FIX_SIGNAL_RE.test(entry.text)) score += 12
  }
  return score
}

function groupEntries(entries) {
  const groups = new Map()
  for (const entry of entries) {
    const key = entry.module || `__misc__${entry.text.slice(0, 6)}`
    let group = groups.get(key)
    if (!group) {
      group = { key, module: entry.module, entries: [] }
      groups.set(key, group)
    }
    group.entries.push(entry)
  }
  for (const group of groups.values()) {
    group.entries.sort((a, b) => scoreEntry(b) - scoreEntry(a) || a.order - b.order)
    group.score = scoreEntry(group.entries[0]) + Math.min(group.entries.length, 5) * 3
    group.order = Math.min(...group.entries.map(entry => entry.order))
  }
  return [...groups.values()].sort((a, b) => b.score - a.score || a.order - b.order)
}

function perfSummary(sections) {
  const perf = sections.find(section => section.title === '性能')
  if (!perf || perf.items.length === 0) return null
  const found = []
  for (const [re, label] of PERF_RULES) {
    if (perf.items.some(item => re.test(item)) && !found.includes(label)) found.push(label)
  }
  return {
    module: '性能',
    text: found.length > 0 ? found.slice(0, 3).join('，') : '整体运行更流畅',
    count: perf.items.length,
    key: '__perf__',
    section: '性能',
  }
}

/**
 * 把单个版本归纳成两块摘要。
 * @param {object} version parseSoftwareChangelog 产出的版本对象
 * @param {{maxLines?:number, maxText?:number}} [options]
 */
export function buildChangelogDigest(version, options = {}) {
  const maxLines = options.maxLines ?? 9
  const maxText = options.maxText ?? 60
  const sections = version?.sections ?? []
  let order = 0

  const blocks = DIGEST_BLOCK_DEFS.map(def => {
    const entries = []
    for (const section of sections) {
      if (!def.sections.includes(section.title)) continue
      for (const raw of section.items) {
        const entry = distillEntry(raw, section.title, def.kind, maxText)
        if (entry) {
          entry.order = order++
          entries.push(entry)
        }
      }
    }

    const perf = def.key === 'added' ? perfSummary(sections) : null
    // 有性能汇总时给它留一格，别让它被模块行挤到「另有」里
    const lineLimit = perf ? Math.max(1, maxLines - 1) : maxLines
    const groups = groupEntries(entries)
    const lines = []
    const rest = []
    for (const group of groups) {
      if (lines.length >= lineLimit) {
        rest.push(group)
        continue
      }
      const best = group.entries[0]
      lines.push({
        key: group.key,
        module: group.module,
        text: best.text,
        count: group.entries.length,
        section: best.section,
        others: group.entries.slice(1, 4).map(entry => entry.text),
      })
    }

    if (perf) lines.push(perf)

    const total = entries.length
    const shown = lines.reduce((sum, line) => sum + (line.key === '__perf__' ? 0 : 1), 0)
    const restCount = rest.reduce((sum, group) => sum + group.entries.length, 0)
    const restModules = [...new Set(
      rest
        .map(group => group.module)
        .filter(Boolean),
    )].slice(0, 6)

    return {
      key: def.key,
      title: def.title,
      hint: def.hint,
      lines: lines.filter(line => line.key !== '__perf__'),
      perf: lines.find(line => line.key === '__perf__') || null,
      total,
      shown,
      restCount,
      restModules,
    }
  })

  const rawCount = sections.reduce((sum, section) => sum + section.items.length, 0)
  const internalCount = sections
    .filter(section => INTERNAL_SECTIONS.has(section.title))
    .reduce((sum, section) => sum + section.items.length, 0)
  const digestCount = blocks.reduce((sum, block) => sum + block.total, 0)
  const perfCount = sections.find(section => section.title === '性能')?.items.length ?? 0
  const shownCount = blocks.reduce(
    (sum, block) => sum + block.shown + (block.perf ? 1 : 0),
    0,
  )
  const restCount = blocks.reduce((sum, block) => sum + block.restCount, 0)

  return {
    label: version?.label ?? '',
    blocks,
    rawCount,
    digestCount,
    shownCount,
    restCount,
    omittedInternal: internalCount,
    omittedTechnical: Math.max(0, rawCount - internalCount - digestCount - perfCount),
    empty: shownCount === 0,
  }
}

/** 一次归纳整份 changelog，便于测试 / 调试。 */
export function buildAllDigests(doc, options = {}) {
  return (doc?.versions ?? []).map(version => buildChangelogDigest(version, options))
}
