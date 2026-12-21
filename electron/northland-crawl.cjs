/**
 * northland-crawl.cjs — 「北陆图书馆」词条的解析 / 清洗规则（纯逻辑，可单测）
 *
 * 数据源只有 bilibili wiki 的 `北陆图书馆` 页面：
 *   · action=parse&prop=wikitext|sections|revid 一次拿回页面原文与目录锚点；
 *   · 页面本身是「编 → 章 → 节」的层级标题结构（= / == / === / ====），
 *     每一段正文归属它前面最近的一个标题；
 *   · 原文里的模板/脚注/文件链接只做「取文字」处理，不保留任何 HTML。
 *
 * 主进程只负责发请求、落库（见 main.js 的 northland-* IPC），这里负责把 wikitext
 * 变成可展示的 Markdown 风格文本。这样 scripts/test-northland-crawl.mjs 可以直接
 * 用 node 跑，不需要起 Electron。
 */

const PAGE_TITLE = '北陆图书馆';
const PAGE_URL = 'https://wiki.biligame.com/ys/' + encodeURIComponent(PAGE_TITLE);

// ═══════════════════════════════════════════════════════════
// 通用小工具
// ═══════════════════════════════════════════════════════════

function decodeEntities(text) {
  return String(text == null ? '' : text)
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/&hellip;/g, '…')
    .replace(/&amp;/g, '&');
}

function stripTags(html) {
  return String(html || '')
    .replace(/<(script|style|bstyle)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?[a-zA-Z][^>]*>/g, '');
}

/** 逐行去尾空白、压缩连续空行 */
function tidyText(text) {
  const lines = String(text || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.replace(/[ \t\u00a0]+$/g, ''))
  const out = []
  for (const line of lines) {
    if (line.trim() === '' && (out.length === 0 || out[out.length - 1].trim() === '')) continue
    out.push(line)
  }
  while (out.length && out[out.length - 1].trim() === '') out.pop()
  return out.join('\n').trim()
}

/** 找不到成对花括号时原样保留（宁可见到原文，也不要吞掉正文） */
function findTemplateEnd(text, start) {
  let depth = 0
  let i = start
  while (i < text.length - 1) {
    if (text[i] === '{' && text[i + 1] === '{') { depth++; i += 2; continue }
    if (text[i] === '}' && text[i + 1] === '}') {
      depth--
      i += 2
      if (depth === 0) return i
      continue
    }
    i++
  }
  return -1
}

/** 按顶层 `|` 切模板参数（不切嵌套模板 / 链接里的竖线） */
function splitTemplateArgs(body) {
  const parts = []
  let depth = 0
  let linkDepth = 0
  let start = 0
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]
    if (ch === '{' && body[i + 1] === '{') { depth++; i++; continue }
    if (ch === '}' && body[i + 1] === '}') { depth--; i++; continue }
    if (ch === '[' && body[i + 1] === '[') { linkDepth++; i++; continue }
    if (ch === ']' && body[i + 1] === ']') { linkDepth--; i++; continue }
    if (ch === '|' && depth === 0 && linkDepth === 0) {
      parts.push(body.slice(start, i))
      start = i + 1
    }
  }
  parts.push(body.slice(start))
  return parts
}

// ═══════════════════════════════════════════════════════════
// Wiki 文本 → 可展示文本
// ═══════════════════════════════════════════════════════════

/** 只保留文字：文件与分类链接整段丢弃，普通内链取显示名 */
function cleanWikiLinks(text) {
  let out = String(text || '')
  // [[File:xxx|30px]] / [[文件:xxx]] / [[Image:xxx]] 全部丢弃
  out = out.replace(/\[\[(?:file|文件|image)\s*:[^\]]*\]\]/gi, '')
  // 分类链接不展示
  out = out.replace(/\[\[(?:分类|category)\s*:[^\]]*\]\]/gi, '')
  // 内链：[[页面#锚点|显示名]] → 显示名；没有显示名时取页面名（去掉 # 锚点）
  out = out.replace(/\[\[([^\[\]]+)\]\]/g, (_m, inner) => {
    const pipe = inner.indexOf('|')
    let label = pipe >= 0 ? inner.slice(pipe + 1) : inner
    label = label.split('#')[0]
    return label.trim()
  })
  // 外链：[https://… 文字] → 文字；裸链接保留
  out = out.replace(/\[(https?:\/\/[^\s\]]+)\s+([^\]]+)\]/g, '$2')
  out = out.replace(/\[(https?:\/\/[^\s\]]+)\]/g, '$1')
  return out
}

// ═══════════════════════════════════════════════════════════
// 「详见词条 [[X]]」→ 展开被指向的图书馆词条
//
// 北陆图书馆本体很多章节只有一句「详细内容，请查阅词条[[花神诞祭]]」，
// 真正的正文在独立页面「花神诞祭」里。旧版 cleanWikiLinks 只保留显示名，
// 链接目标被丢掉后，词条就只剩一句空话。这里在清洗前先认出指针句，
// 由主进程预抓的页面缓存展开正文；非图书馆页面（活动页等）保留可点外链。
// ═══════════════════════════════════════════════════════════

const POINTER_LINK_RE = /(?:详细内容|具体内容|更多内容|详细|另可查阅|主词条|详见|参见|请查阅|可查阅|查阅|查看|跳转至?)[^。\n]{0,24}?\[\[([^\[\]|#]+)(?:#([^\[\]|]+))?(?:\|([^\]]+))?\]\]/g;

function wikiPageUrl(page) {
  return 'https://wiki.biligame.com/ys/' + encodeURIComponent(String(page || '').trim());
}

/** 一行里所有「指针句 + 内链」；full 含指针前缀，便于把整句摘掉 */
function findPointerRefs(line) {
  const text = String(line || '');
  const refs = [];
  const re = new RegExp(POINTER_LINK_RE.source, 'g');
  let match;
  while ((match = re.exec(text)) !== null) {
    const page = cleanInline(match[1]).replace(/^[「『“"]+|[」』”"]+$/g, '').trim();
    if (!page || /^(?:file|文件|image|分类|category)\s*:/i.test(page)) continue;
    const section = cleanInline(match[2] || '').trim();
    const label = cleanInline(match[3] || match[1]).replace(/^[「『“"]+|[」』”"]+$/g, '').trim() || page;
    refs.push({ page, section, label, full: match[0] });
  }
  return refs;
}

/** 目标页是否属于北陆图书馆（活动页/任务页没有这个面包屑） */
function isNorthlandLibraryPage(raw) {
  return /\{\{\s*面包屑\s*\|[^}]*北陆图书馆/.test(String(raw || ''));
}

function collectPointerRefs(wikitext) {
  const out = [];
  const seen = new Set();
  const add = (page, section = '') => {
    const cleanPage = String(page || '').trim();
    if (!cleanPage) return;
    const key = `${pageKey(cleanPage)}\u0000${sectionKey(section)}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ page: cleanPage, section: String(section || '').trim() });
  };
  for (const line of String(wikitext || '').split('\n')) {
    for (const ref of findPointerRefs(line)) add(ref.page, ref.section);
    // 标题本身就是链接（==[[花神诞祭]]==）且正文为空时，也预抓目标页
    const heading = /^(={1,6})\s*(.*?)\s*\1\s*$/.exec(line);
    if (heading) {
      const link = /\[\[([^\[\]|#]+)(?:#([^\[\]|]+))?(?:\|[^\]]+)?\]\]/.exec(heading[2]);
      if (link) add(link[1], link[2] || '');
    }
  }
  return out;
}

function pushToken(ctx, text) {
  const token = `\u0002NLREF${ctx.tokens.length}\u0002`;
  ctx.tokens.push({ token, text: String(text) });
  return token;
}

function resolvePointerRef(ref, ctx) {
  if (!ctx) return null;
  const depth = Number(ctx.depth) || 0;
  if (depth > 4) return null;
  if (ref.section && typeof ctx.sectionResolver === 'function') {
    let section = null;
    try { section = ctx.sectionResolver(ref.page, ref.section); } catch (_) {}
    if (section != null && String(section).trim()) return String(section);
  }
  if (typeof ctx.pageResolver === 'function') {
    let page = null;
    try { page = ctx.pageResolver(ref.page); } catch (_) {}
    if (page != null && String(page).trim()) return String(page);
  }
  return null;
}

/**
 * 把指针句替换成目标正文。
 * 规则：
 *   · 目标页有正文 → 插入「转写自 …」+ 正文；同一节重复引用只展开一次；
 *   · 目标页抓不到 / 非图书馆页面 → 保留一个可点 wiki 外链，绝不只剩空话；
 *   · 指向当前词条自己的指针：若正文已经完整（指针在节首），视为「主条目」提示直接去掉；
 *     若正文只是一句摘要（西风骑士团），仍展开目标页正文。
 */
function expandNorthlandPointers(text, ctx) {
  if (!ctx || (typeof ctx.pageResolver !== 'function' && typeof ctx.sectionResolver !== 'function')) {
    return text;
  }
  const lines = String(text || '').split('\n');
  const refsByLine = lines.map(line => findPointerRefs(line));
  const substantive = lines.map((line, index) => {
    let rest = line;
    for (const ref of refsByLine[index]) rest = rest.replace(ref.full, '');
    return rest;
  }).join('\n').replace(/\s+/g, '');
  const firstContentLine = lines.findIndex(line => line.trim());
  const seen = new Set();
  const out = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const refs = refsByLine[i];
    if (!refs.length) { out.push(line); continue; }

    let rest = line;
    for (const ref of refs) rest = rest.replace(ref.full, '');
    const prefix = cleanInline(rest)
      .replace(/<br\s*\/?>/gi, '')
      .replace(/^[\s*#:;>–—\-]+/, '')
      .replace(/([。！？；])\1+/g, '$1')
      .replace(/\s+$/, '')
      .trim();
    const prefixCore = prefix.replace(/[，。；、：\s]+$/, '').trim();
    // 「每日委托相关内容，」这种只是引导语，不是正文；「须弥的最高学术机构。」才是正文前缀
    const hasPrefix = prefixCore.length > 8 && !/[，：]$/.test(prefix);
    const leading = i <= firstContentLine + 1;
    const blocks = [];
    let dropLine = false;

    for (const ref of refs) {
      const key = `${pageKey(ref.page)}\u0000${sectionKey(ref.section || '')}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const self = ctx.entryTitle && pageKey(ref.page) === pageKey(ctx.entryTitle);
      // 指向自己的「主条目」提示：正文已经很长且指针在节首 → 整句去掉，不重复展开
      if (self && leading && substantive.length > 80) { dropLine = true; continue }

      const resolved = resolvePointerRef(ref, ctx);
      if (resolved) {
        const resolvedText = String(resolved);
        const resolvedKey = resolvedText.replace(/\s+/g, '');
        const probe = resolvedKey.slice(0, 60);
        // 目标正文已经在当前节里 → 只去掉指针句
        if (probe.length >= 20 && substantive.includes(probe)) continue;
        // 活动页/超长总览页可能一次转写上百科；保留可读主体并注明截断，避免单个词条失控
        const MAX_INLINE = 24000;
        const body = resolvedText.length > MAX_INLINE
          ? `${resolvedText.slice(0, MAX_INLINE).replace(/\n[^\n]*$/, '')}\n\n> 内容较长，已截断；完整内容请查看上方 wiki 原页。`
          : resolvedText;
        blocks.push(`> 转写自 [wiki 词条「${ref.label}」](${wikiPageUrl(ref.page)})\n\n${body}`);
      } else {
        blocks.push(`> 详见 [wiki 词条「${ref.label}」](${wikiPageUrl(ref.page)})`);
      }
    }

    if (!blocks.length) {
      if (dropLine || !hasPrefix) continue;
      out.push(prefix);
      continue;
    }
    const token = pushToken(ctx, blocks.join('\n\n'));
    out.push(hasPrefix ? `${prefix}\n\n${token}` : token);
  }
  return out.join('\n');
}

/**
 * 模板归一化：
 *   {{#section-h:七龙王|介绍}} → 详见词条「七龙王 · 介绍」
 *   {{图标|芙宁娜}}           → 芙宁娜
 *   {{颜色|火1|火}}           → 火
 *   {{注音|「悬木人」|维茨特兰}} → 「悬木人」（维茨特兰）
 *   {{黑幕|…}} / {{效果|…}}    → 内文
 *   {{面包屑}} / {{导航栏}} / {{左侧目录}} / 怪物图鉴导航 → 空
 *
 * 先递归展开内层模板，再处理外层；因此 `{{注音|…|{{颜色|灰|Jaramarana}}}}`
 * 也能正确取到 Jaramarana。
 */
function cleanWikiTemplates(text, ctx) {
  const source = String(text || '')
  let out = ''
  let i = 0
  while (i < source.length) {
    const start = source.indexOf('{{', i)
    if (start < 0) { out += source.slice(i); break }
    out += source.slice(i, start)
    const end = findTemplateEnd(source, start)
    if (end < 0) { out += source.slice(start); break }
    const body = source.slice(start + 2, end - 2)
    out += renderTemplate(body, ctx)
    i = end
  }
  return out
}

/** #section-h:页面|章节 —— 供正文转写与采集器共用 */
function parseSectionHTemplate(body) {
  const trimmed = String(body || '').trim()
  const m = trimmed.match(/^#section-h:\s*([^|]+?)\s*(?:\|([\s\S]*))?$/)
  if (!m) return null
  const page = cleanInline(m[1])
  const section = cleanInline(m[2] || '')
  if (!page) return null
  return { page, section }
}

function renderTemplate(body, ctx) {
  const trimmed = body.trim()
  // #section-h:页面|章节
  const sectionRef = parseSectionHTemplate(trimmed)
  if (sectionRef) {
    // 主进程/构建脚本会预先抓取被引用的页面，resolver 返回该章节清洗后的正文。
    // 拿不到时保留原来的「详见词条」提示，而不是留下空白。
    if (ctx && typeof ctx.sectionResolver === 'function') {
      let resolved = null
      try { resolved = ctx.sectionResolver(sectionRef.page, sectionRef.section) } catch (_) {}
      if (resolved != null && String(resolved).trim()) {
        const token = `\u0002NLREF${ctx.tokens.length}\u0002`
        ctx.tokens.push({ token, text: String(resolved) })
        return `\n${token}\n`
      }
    }
    const { page, section } = sectionRef
    return section ? `（详见词条「${page} · ${section}」）` : `（详见词条「${page}」）`
  }
  // #css / #info / #tag 之类的解析器函数：没有可读正文，直接丢掉
  if (/^#(?:css|tag|invoke|expr|if|ifeq|switch|time|vardefine|vardefineecho)\s*:/.test(trimmed)) return ''

  const args = splitTemplateArgs(trimmed)
  const name = String(args.shift() || '').trim()
  const positional = []
  const named = new Map()
  for (const raw of args) {
    const eq = raw.indexOf('=')
    if (eq > 0 && !/[\[\]{}]/.test(raw.slice(0, eq))) {
      named.set(raw.slice(0, eq).trim(), raw.slice(eq + 1))
    } else {
      positional.push(raw)
    }
  }
  const val = (idx) => cleanInline(positional[idx] || '')

  // 纯装饰 / 导航模板
  if (/^(面包屑|需要帮助|引用说明|导航栏|左侧目录|语音tab样式|角色导航|提示|多义词|消歧义)$/.test(name)) return ''
  if (name.startsWith('怪物图鉴导航')) return ''
  if (name === '颜色' || /颜色$/.test(name)) return val(1)
  if (name === '卡牌图标') {
    // {{卡牌图标|UI|元素|火|30px}}：可读信息是元素名，不是尺寸/UI 前缀
    return cleanInline(positional[2] || '')
  }
  if (name === '图标' || /图标$/.test(name)) {
    const args = positional.map(item => cleanInline(item))
    const first = args[0]
    const skip = first === '小' || first === '大' || first === '中' ? 1 : 0
    return args[skip] || args[0] || ''
  }
  if (name === '注音') {
    const base = val(0)
    const ruby = val(1)
    return ruby ? `${base}（${ruby}）` : base
  }
  if (name === '黑幕' || name === '效果') return val(0)

  // 未知模板：有位置参数就取最后一个（wiki 模板的常见约定：最后一个位置参数才是正文）
  if (positional.length > 0) return val(positional.length - 1)
  if (named.size > 0) return ''
  return ''
}

/** 清理行内标记，用于标题 / 语音文本 / 摘要 */
function cleanInline(text) {
  let out = String(text == null ? '' : text)
  out = out.replace(/<!--[\s\S]*?-->/g, '')
  out = out.replace(/<(bstyle|style)[^>]*>[\s\S]*?<\/\1>/gi, '')
  // 脚注：<ref>…</ref> 与 <ref name="x"/> 都删掉
  out = out.replace(/<ref[^>]*\/>/gi, '')
  out = out.replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '')
  out = out.replace(/<references\s*\/?>/gi, '')
  out = decodeEntities(out)
  out = cleanWikiTemplates(out)
  out = cleanWikiLinks(out)
  out = stripTags(out)
  out = decodeEntities(out)
  out = out.replace(/\{\{|\}\}/g, '')
  out = out.replace(/\[\[|\]\]/g, '')
  return out.replace(/[ \t\u00a0]+/g, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * wiki 表格 → Markdown 表格。
 * 北陆图书馆本体没有表格，但 {{#section-h}} 转写进来的章节有（七龙王、蒙德文字、
 * 五大罪人等）。不转的话正文会出现 {| / |- / || 等原始标记。
 */
function splitTableCells(line, marker) {
  const parts = String(line || '').slice(1).split(marker === '!' ? /!!/ : /\|\|/)
  return parts.map(part => {
    let cell = part
    // 单元格属性：| style="..." | 内容 / ! width=20% | 名称
    if (!cell.includes('[[') && !cell.includes('{{')) {
      const m = cell.match(/^(?:[^|]*\|)([\s\S]*)$/)
      if (m && /(?:^|\s)(?:style|class|width|height|colspan|rowspan|align|scope|id)\s*=/.test(cell)) {
        cell = m[1]
      }
    }
    return cleanInline(cell).replace(/\|/g, '｜')
  })
}

function renderWikiTable(body) {
  const lines = String(body || '').split('\n')
  const rows = []
  let caption = ''
  let cells = []
  let header = false
  const flush = () => {
    if (cells.length === 0) return
    rows.push({ header, cells })
    cells = []
  }
  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue
    if (line.startsWith('|+')) {
      caption = cleanInline(line.slice(2))
      continue
    }
    if (line.startsWith('|-')) { flush(); continue }
    if (line.startsWith('!')) {
      if (cells.length > 0 && !header) flush()
      header = true
      cells.push(...splitTableCells(line, '!'))
      continue
    }
    if (line.startsWith('|')) {
      if (header) { flush(); header = false }
      cells.push(...splitTableCells(line, '|'))
      continue
    }
    // 单元格续行
    if (cells.length > 0) cells[cells.length - 1] += ' ' + cleanInline(line)
  }
  flush()
  if (rows.length === 0) return ''

  const width = Math.max(...rows.map(row => row.cells.length))
  for (const row of rows) while (row.cells.length < width) row.cells.push('')
  // 去掉数据区整列为空的列，避免「蒙德字母」这类纯图片列留下一排空管道
  const dataRowsForColumns = rows.filter(row => !row.header)
  const keep = []
  for (let c = 0; c < width; c++) {
    const sampleRows = dataRowsForColumns.length > 0 ? dataRowsForColumns : rows
    if (sampleRows.some(row => String(row.cells[c] || '').trim() !== '')) keep.push(c)
  }
  const keptRows = keep.length > 0
    ? rows.map(row => ({ ...row, cells: keep.map(c => row.cells[c]) }))
    : rows

  // 用引用块承载表题：行首 ** 会被后续的 wiki 列表规则误判成 * 列表标记
  const captionText = caption ? '> **' + caption + '**\n\n' : ''
  // 信息框式的「! 标签 / | 值」表格：转成两列「项目 / 内容」比一列交替行更好读
  const headerRows = keptRows.filter(row => row.header)
  const valueRows = keptRows.filter(row => !row.header)
  if (headerRows.length > 1 && headerRows.length === valueRows.length &&
      headerRows.every(row => row.cells.filter(Boolean).length === 1) &&
      valueRows.every(row => row.cells.filter(Boolean).length <= 1)) {
    const cellLine = (cells) => '| ' + cells.map(cell => String(cell || '').replace(/\n/g, ' ')).join(' | ') + ' |'
    const pairs = headerRows.map((row, index) => [row.cells.find(Boolean) || '', valueRows[index].cells.find(Boolean) || ''])
    return captionText + [
      cellLine(['项目', '内容']),
      cellLine(['---', '---']),
      ...pairs.map(cellLine),
    ].join('\n')
  }
  const headerRow = keptRows.find(row => row.header)
  if (!headerRow) {
    return captionText + keptRows.map(row => '- ' + row.cells.filter(Boolean).join(' · ')).join('\n')
  }
  const headers = headerRow.cells
  const dataRows = keptRows.filter(row => row !== headerRow)
  const line = (cells) => '| ' + cells.map(cell => String(cell || '').replace(/\n/g, ' ')).join(' | ') + ' |'
  return captionText + [
    line(headers),
    '| ' + headers.map(() => '---').join(' | ') + ' |',
    ...dataRows.map(row => line(row.cells)),
  ].join('\n')
}

function convertWikiTables(text) {
  const source = String(text || '')
  let out = ''
  let i = 0
  while (i < source.length) {
    const start = source.indexOf('{|', i)
    if (start < 0) { out += source.slice(i); break }
    out += source.slice(i, start)
    let depth = 0
    let j = start
    while (j < source.length) {
      if (source.startsWith('{|', j)) { depth++; j += 2; continue }
      if (source.startsWith('|}', j)) {
        depth--
        j += 2
        if (depth === 0) break
        continue
      }
      j++
    }
    if (depth !== 0) { out += source.slice(start); break }
    out += '\n' + renderWikiTable(source.slice(start + 2, j - 2)) + '\n'
    i = j
  }
  return out
}

/**
 * 一段 wikitext → Markdown 风格正文（只含标题/段落/列表/引用/分隔线）。
 * 这里刻意不保留颜色标记：北陆图书馆是长文阅读，彩色片段反而干扰排版。
 */
function cleanWikiSection(raw, options = {}) {
  let text = String(raw == null ? '' : raw)
  const tokens = []
  const ctx = {
    sectionResolver: typeof options.sectionResolver === 'function' ? options.sectionResolver : null,
    pageResolver: typeof options.pageResolver === 'function' ? options.pageResolver : null,
    entryTitle: options.entryTitle || '',
    depth: Number(options.depth) || 0,
    tokens,
  }

  text = text.replace(/<!--[\s\S]*?-->/g, '')
  // 样式定义不是正文
  text = text.replace(/<(bstyle|style)[^>]*>[\s\S]*?<\/\1>/gi, '')
  // 脚注与导航模板在正文里没有阅读价值
  text = text.replace(/<ref[^>]*\/>/gi, '')
  text = text.replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '')
  text = text.replace(/<references\s*\/?>/gi, '')
  // 导航提示 / 消歧义模板先整块丢掉：它们内部的链接不是正文入口，
  // 若先做指针展开会把活动页也当成考据词条搬进来。
  text = text.replace(/\{\{\s*(?:提示|多义词|消歧义|面包屑|导航栏|左侧目录|需要帮助|引用说明)\s*\|[^{}]*\}\}/g, '')

  // 「详细内容，请查阅词条[[X]]」必须在内链清洗前展开：cleanWikiLinks 只留显示名，
  // 链接目标会丢失；展开后的正文用占位符保护，避免被后续的标题/列表规则二次改写。
  text = expandNorthlandPointers(text, ctx)

  // 表格必须早于模板/内链清洗：单元格里可能有 {{图标}} 与 [[文件:]]
  text = convertWikiTables(text)

  // 转写进来的章节可能自带 === 子标题（如「挪德卡莱 · 势力」）：
  // 统一折成本地的 ### 小节，并与伪标题一样先用占位符保护，避免被列表规则吃掉
  text = text.replace(/^(={1,6})\s*(.*?)\s*\1\s*$/gm,
    (_m, _eq, title) => '\n\u0001H3\u0001' + cleanInline(title) + '\n')

  // 列表里的伪标题：*<big>'''狂风之核'''</big> → * **狂风之核**
  text = text.replace(/^([*#]+)\s*<big[^>]*>\s*'''([\s\S]*?)'''\s*<\/big>\s*$/gm,
    (_m, marks, title) => marks + ' **' + cleanInline(title) + '**')
  // 独占一行的伪标题 → 占位符（必须在列表转换前保护起来，
  // 否则 ### 会被当成 # 列表标记）
  text = text.replace(/^\s*<big[^>]*>\s*'''([\s\S]*?)'''\s*<\/big>\s*$/gm,
    (_m, title) => '\n\u0001H3\u0001' + cleanInline(title) + '\n')
  text = text.replace(/<big[^>]*>\s*'''([\s\S]*?)'''\s*<\/big>/gi,
    (_m, title) => '**' + cleanInline(title) + '**')
  text = text.replace(/<big[^>]*>([\s\S]*?)<\/big>/gi, (_m, title) => '**' + cleanInline(title) + '**')

  // 引用块：保留为引用
  text = text.replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi,
    (_m, inner) => '\n> ' + cleanInline(inner) + '\n')

  // 换行与其它 HTML
  text = text.replace(/<br\s*\/?>/gi, '\n')
  text = text.replace(/<\/?(?:center|div|span|small|section|noinclude|includeonly|onlyinclude|poem)\b[^>]*>/gi, '')
  text = text.replace(/<\/?b\b[^>]*>/gi, '**')
  text = text.replace(/<\/?strong\b[^>]*>/gi, '**')
  text = text.replace(/<\/?i\b[^>]*>/gi, '*')
  text = text.replace(/<\/?em\b[^>]*>/gi, '*')
  text = text.replace(/<\/?s\b[^>]*>/gi, '~~')
  text = text.replace(/<\/?u\b[^>]*>/gi, '')

  text = decodeEntities(text)
  text = cleanWikiTemplates(text, ctx)
  text = cleanWikiLinks(text)
  text = stripTags(text)
  text = decodeEntities(text)

  // wiki 里偶尔留下没有链接目标的「，详见。」；不要让它在正文里变成断句
  text = text.replace(/[，,]\s*详见\s*[。.]?/g, '。').replace(/（\s*详见\s*）/g, '')

  // 分割线（wiki 用 ----- 或 ----）
  text = text.replace(/^\s*-{4,}\s*$/gm, '---')

  // 列表：* / ** / # / ##（MediaWiki 语义）。必须在粗体转换之前做：
  // 形如 *'''周期''' 的行如果先转粗体会变成 ***周期**，再按列表解析就会把 ** 当成列表标记。
  text = text.replace(/^([*#]+)[ \t]*(.+)$/gm, (_m, marks, content) => {
    const depth = Math.max(0, marks.length - 1)
    const indent = '  '.repeat(depth)
    if (marks[0] === '#') return indent + '1. ' + content
    return indent + '- ' + content
  })
  // 定义列表
  text = text.replace(/^;[ \t]*(.+)$/gm, '**$1**')
  text = text.replace(/^:[ \t]*(.+)$/gm, '  $1')

  // 粗体 / 斜体
  text = text.replace(/'''''([^'\n]+)'''''/g, '***$1***')
  text = text.replace(/'''([^'\n]+)'''/g, '**$1**')
  text = text.replace(/''([^'\n]+)''/g, '*$1*')

  // 还原伪标题
  text = text.replace(/^\u0001H3\u0001\s*(.*?)\s*$/gm, '### $1')

  // 去掉残留的 wiki 标记
  text = text.replace(/\{\{|\}\}/g, '')
  text = text.replace(/\[\[|\]\]/g, '')
  text = text.replace(/__[A-Z]+__/g, '')
  text = text.replace(/\[\[(?:分类|category):[^\]]*\]\]/gi, '')

  // 行级清理：去尾空白、压空行
  const lines = tidyText(text).split('\n').map(line => line.replace(/[ \t\u00a0]+$/g, ''))
  // 合并「只有一个 ** 符号」之类的垃圾行
  const cleaned = lines.filter(line => (
    !/^\s*(?:\*\*|\*|~~)?\s*$/.test(line) &&
    // 列表标记后紧跟转写块时，原始行只剩下一个孤立的 * / #
    !/^\s*[*#]+\s*$/.test(line)
  ))
  let result = tidyText(cleaned.join('\n'))
  if (tokens.length > 0) {
    for (const { token, text: replacement } of tokens) {
      result = result.split(token).join(replacement)
    }
    result = tidyText(result)
  }
  return result
}

/** 摘要：去掉 Markdown 标记，取前 n 个字符 */
function makeSummary(content, n = 120) {
  const plain = String(content || '')
    // 摘要里不展示 Markdown 表格与表题标记
    .replace(/^\|.*\|\s*$/gm, '')
    .replace(/^>\s*\*\*(.+?)\*\*\s*$/gm, '$1')
    .replace(/^>\s*转写自\s.*$/gm, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^---+$/gm, '')
    .replace(/\*\*|~~|\*/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return plain.length > n ? `${plain.slice(0, n - 1)}…` : plain
}

// ═══════════════════════════════════════════════════════════
// #section-h 转写（古名 / 七龙王 / 纳贝里士 等词条的正文在独立页面里）
// ═══════════════════════════════════════════════════════════

function pageKey(value) {
  return cleanInline(value).replace(/[_\s]+/g, '').replace(/[·•・]/g, '·').toLowerCase()
}

function sectionKey(value) {
  return cleanInline(value).replace(/[_\s]+/g, '').replace(/[·•・]/g, '·').toLowerCase()
}

/** 收集一段 wikitext 中所有 {{#section-h:页面|章节}} 引用（去重） */
function collectSectionTransclusions(wikitext) {
  const source = String(wikitext || '')
  const out = []
  const seen = new Set()
  let i = 0
  while (i < source.length) {
    const start = source.indexOf('{{', i)
    if (start < 0) break
    const end = findTemplateEnd(source, start)
    if (end < 0) break
    const body = source.slice(start + 2, end - 2)
    const ref = parseSectionHTemplate(body)
    if (ref) {
      const key = `${pageKey(ref.page)}\u0000${sectionKey(ref.section)}`
      if (!seen.has(key)) {
        seen.add(key)
        out.push(ref)
      }
    }
    i = end
  }
  return out
}

/** 从页面原文里取出指定标题下的正文（含其子标题，直到同级或更高级标题） */
function extractWikiSection(wikitext, sectionTitle) {
  const target = sectionKey(sectionTitle)
  if (!target) return null
  const { lines, headings } = parseHeadingLines(wikitext)
  const index = headings.findIndex(h => sectionKey(h.title) === target)
  if (index < 0) return null
  const heading = headings[index]
  let end = lines.length
  for (let i = index + 1; i < headings.length; i++) {
    if (headings[i].level <= heading.level) { end = headings[i].line; break }
  }
  return lines.slice(heading.line + 1, end).join('\n')
}

/**
 * 预抓取的页面缓存 → 同步 resolver。
 * @param {Map<string,string>|Object<string,string>} cache 页面标题 → wikitext
 */
function createSectionResolver(cache, context = {}) {
  const lookup = new Map()
  if (cache instanceof Map) {
    for (const [title, text] of cache) lookup.set(pageKey(title), text)
  } else if (cache && typeof cache === 'object') {
    for (const [title, text] of Object.entries(cache)) lookup.set(pageKey(title), text)
  }
  const resolving = new Set()
  const resolve = (page, section, depth = 0) => {
    if (depth > 6) return null
    const raw = lookup.get(pageKey(page))
    if (!raw) return null
    const key = `${pageKey(page)}\u0000${sectionKey(section)}`
    if (resolving.has(key)) return null
    const sectionText = extractWikiSection(raw, section)
    if (sectionText == null) return null
    resolving.add(key)
    try {
      return cleanWikiSection(sectionText, {
        sectionResolver: (nestedPage, nestedSection) => resolve(nestedPage, nestedSection, depth + 1),
        pageResolver: context.pageResolver,
        entryTitle: page,
        depth: depth + 1,
      })
    } finally {
      resolving.delete(key)
    }
  }
  return resolve
}

/**
 * 预抓取的页面缓存 → 整页正文 resolver。
 * 只接受带「北陆图书馆」面包屑的词条页，活动页/任务页不会被整段搬进考据正文。
 */
function createPageResolver(cache, context = {}) {
  const lookup = new Map()
  if (cache instanceof Map) {
    for (const [title, text] of cache) lookup.set(pageKey(title), text)
  } else if (cache && typeof cache === 'object') {
    for (const [title, text] of Object.entries(cache)) lookup.set(pageKey(title), text)
  }
  const done = new Map()
  const resolving = new Set()
  const resolve = (page, depth = 0) => {
    if (depth > 4) return null
    const key = pageKey(page)
    if (done.has(key)) return done.get(key)
    const raw = lookup.get(key)
    if (!raw || !isNorthlandLibraryPage(raw)) return null
    if (resolving.has(key)) return null
    resolving.add(key)
    try {
      const content = cleanWikiSection(raw, {
        sectionResolver: context.sectionResolver,
        pageResolver: (nestedPage, nestedDepth = depth + 1) => resolve(nestedPage, nestedDepth),
        entryTitle: page,
        depth: depth + 1,
      })
      const clean = String(content || '').trim()
      if (!clean) return null
      done.set(key, clean)
      return clean
    } finally {
      resolving.delete(key)
    }
  }
  return resolve
}

/**
 * 递归抓取 #section-h 引用的页面正文（最多 maxDepth 层）。
 * fetchPages(titles) 需返回 Map 或对象：请求标题 → wikitext。
 * 抓取失败时保留已拿到的缓存，parser 会对缺失项回退成「详见词条」提示。
 */
async function buildSectionCache(pageTitle, wikitext, fetchPages, { maxDepth = 3 } = {}) {
  const cache = new Map()
  cache.set(pageTitle, wikitext)
  const fetched = new Set([pageTitle])
  const sectionRefs = collectSectionTransclusions(wikitext)
  const pointerRefs = collectPointerRefs(wikitext)
  let pending = [...sectionRefs, ...pointerRefs].map(ref => ref.page)

  for (let depth = 0; depth < maxDepth && pending.length > 0; depth++) {
    const titles = [...new Set(pending)].filter(title => title && !fetched.has(title))
    if (titles.length === 0) break
    let pageMap = null
    try {
      pageMap = await fetchPages(titles)
    } catch (e) {
      // 转写页抓取失败时宁可直接报错、保留旧数据，也不要把已有正文换成「详见词条」
      throw new Error('转写页面抓取失败: ' + (e.message || e))
    }
    const get = (title) => {
      if (!pageMap) return null
      if (pageMap instanceof Map) return pageMap.get(title)
      return pageMap[title]
    }
    const next = []
    for (const title of titles) {
      fetched.add(title)
      const text = get(title)
      if (!text) continue
      cache.set(title, text)
      for (const ref of collectSectionTransclusions(text)) next.push(ref.page)
      for (const ref of collectPointerRefs(text)) next.push(ref.page)
    }
    pending = next
  }
  if (sectionRefs.length > 0 && cache.size <= 1) {
    throw new Error('转写页面全部抓取失败，已保留原数据')
  }
  return cache
}

// ═══════════════════════════════════════════════════════════
// 页面结构解析
// ═══════════════════════════════════════════════════════════

/** MediaWiki 标题行的合法层级为 1~6；内容里的 `=...=` 必须独占一行 */
function parseHeadingLines(wikitext) {
  const lines = String(wikitext || '').replace(/\r\n?/g, '\n').split('\n')
  const headings = []
  for (let i = 0; i < lines.length; i++) {
    const m = /^(={1,6})\s*(.*?)\s*\1\s*$/.exec(lines[i])
    if (!m) continue
    let title = cleanInline(m[2])
    if (!title) continue
    // 地区大标题写成「璃月 —— 岩与契约的海港」；拆成主标题 + 副标题，
    // 侧栏树只显示主标题，阅读页再展示副标题。
    let subtitle = ''
    const sub = title.match(/^(.*?)\s*——\s*(.+)$/)
    if (sub) { title = sub[1].trim(); subtitle = sub[2].trim() }
    // 标题本身写成 [[花神诞祭]] 时，正文可能完全为空：记下目标页供 parseNorthlandPage 展开
    const titleLink = /\[\[([^\[\]|#]+)(?:#([^\[\]|]+))?(?:\|[^\]]+)?\]\]/.exec(m[2])
    const linkTarget = titleLink ? cleanInline(titleLink[1]).trim() : ''
    const linkSection = titleLink ? cleanInline(titleLink[2] || '').trim() : ''
    headings.push({ line: i, level: m[1].length, title, subtitle, linkTarget, linkSection })
  }
  return { lines, headings }
}

/**
 * 解析北陆图书馆页面。
 *
 * @param {string} wikitext 页面原文
 * @param {Array} sections action=parse 的 sections（用于取锚点；可省略）
 * @param {{revid?:string|number, pageTitle?:string}} meta
 * @returns {{entries:Array, intro:string, meta:Object}}
 */
function parseNorthlandPage(wikitext, sections = [], meta = {}, options = {}) {
  const { lines, headings } = parseHeadingLines(wikitext)
  const pageTitle = meta.pageTitle || PAGE_TITLE
  const anchors = Array.isArray(sections) && sections.length > 0
    ? sections
        .filter(s => /^\d+$/.test(String(s.index)) && (s.fromtitle == null || s.fromtitle === pageTitle))
        .map(s => s.anchor || '')
    : []

  const entries = []
  const stack = []
  const usedKeys = new Set()

  const intro = cleanWikiSection(
    lines.slice(0, headings.length ? headings[0].line : lines.length).join('\n'),
    { ...options, entryTitle: pageTitle },
  )

  for (let h = 0; h < headings.length; h++) {
    const heading = headings[h]
    const start = heading.line + 1
    const end = h + 1 < headings.length ? headings[h + 1].line : lines.length
    let content = cleanWikiSection(
      lines.slice(start, end).join('\n'),
      { ...options, entryTitle: heading.title },
    )
    // 标题是 [[X]] 且正文为空：直接把目标页正文接进来
    if (!content && heading.linkTarget) {
      let resolved = null
      if (heading.linkSection && typeof options.sectionResolver === 'function') {
        try { resolved = options.sectionResolver(heading.linkTarget, heading.linkSection) } catch (_) {}
      }
      if (!resolved && typeof options.pageResolver === 'function') {
        try { resolved = options.pageResolver(heading.linkTarget) } catch (_) {}
      }
      if (resolved && String(resolved).trim()) {
        content = `> 转写自 [wiki 词条「${heading.title}」](${wikiPageUrl(heading.linkTarget)})\n\n${String(resolved).trim()}`
      }
    }

    while (stack.length && stack[stack.length - 1].level >= heading.level) stack.pop()
    const parent = stack.length ? stack[stack.length - 1] : null
    const pathParts = parent ? parent.pathParts.concat(heading.title) : [heading.title]
    let path = pathParts.join(' / ')
    let key = path
    // 同名标题在同一父级下（如「其他」）会在路径上重复；用序号保证 key 唯一
    if (usedKeys.has(key)) {
      let n = 2
      while (usedKeys.has(`${key}#${n}`)) n++
      key = `${key}#${n}`
    }
    usedKeys.add(key)

    const entry = {
      key,
      parent_key: parent ? parent.key : '',
      level: heading.level,
      title: heading.title,
      subtitle: heading.subtitle || '',
      path,
      path_parts: pathParts,
      content,
      summary: makeSummary(content),
      sort_order: h,
      anchor: anchors[h] || '',
      source_url: anchors[h] ? `${PAGE_URL}#${encodeURIComponent(anchors[h])}` : PAGE_URL,
      children: [],
    }
    entries.push(entry)
    stack.push({ level: heading.level, key, pathParts })
  }

  // 回填 children（按出现顺序）
  const byKey = new Map(entries.map(e => [e.key, e]))
  for (const entry of entries) {
    if (entry.parent_key && byKey.has(entry.parent_key)) byKey.get(entry.parent_key).children.push(entry.key)
  }

  return {
    entries,
    intro,
    meta: {
      source_url: PAGE_URL,
      page_title: pageTitle,
      revid: meta.revid == null ? '' : String(meta.revid),
      fetched_at: meta.fetched_at || '',
      entry_count: entries.length,
      last_synced_at: meta.last_synced_at || '',
    },
  }
}

// 只把「像指针句」的行算作未展开：正文里的「详见」可能是叙述，不是占位
const POINTER_SENTENCE_RE = /(?:详细内容|具体内容|更多内容|另可查阅|主词条|详见词条|请查阅|可查阅|查阅词条)[^。\n]{0,30}|(?:^|[\s（(，,、])(?:详见|参见)\s*(?:词条|页面)?\s*[「『“]?[^。\n]{1,30}/;

/** 正文里是否还留有「详见词条 / 请查阅词条 / 主词条」等未展开指针 */
function hasUnresolvedNorthlandPointer(content) {
  return String(content || '').split('\n').some(line => POINTER_SENTENCE_RE.test(line));
}

module.exports = {
  PAGE_TITLE,
  PAGE_URL,
  cleanWikiSection,
  cleanInline,
  cleanWikiLinks,
  cleanWikiTemplates,
  makeSummary,
  parseNorthlandPage,
  parseSectionHTemplate,
  collectSectionTransclusions,
  collectPointerRefs,
  findPointerRefs,
  isNorthlandLibraryPage,
  wikiPageUrl,
  hasUnresolvedNorthlandPointer,
  extractWikiSection,
  createSectionResolver,
  createPageResolver,
  buildSectionCache,
}
