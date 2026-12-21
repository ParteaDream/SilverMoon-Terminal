/**
 * 智慧宫 · 日月全事爬取解析（纯逻辑，可在 Node 下单测）
 *
 * 站点：https://genshinlore.makotowu.cn（VitePress v2 alpha 静态站）
 * 需要针对的特殊情况：
 *   · 正文 HTML 由 VitePress 渲染，标题带 header-anchor 零宽字符；
 *   · 脚注在正文里只有 <sup>N</sup>，脚注正文在页面 chunk 的组件 props 里；
 *   · 引用块 .quote-block 的 .quote-preview 已含全文，另有「点击查看完整原文」占位；
 *   · 黑块 .black-block 的正文只在 title 属性/遮罩文本里；
 *   · 时间线是 9 组国家列（colspan）拼成的矩阵，行里用 rowspan 合并时期；
 *   · 各国历史首页 /nations.html 是城市卡片，不是 <main> 正文。
 *
 * 输出统一为「Markdown 风格 + 少量指令」：
 *   - 普通段落、**粗体**、*斜体*、[文字](链接)、![图](url)
 *   - > 引用；| 表格 |；- 列表
 *   - ^[N] 脚注（正文在 footnotes 里）
 *   - {{black:文本}} 黑块；{{red:文本}} 红字；{{mid:文本}} 小标题
 */

const SITE = 'https://genshinlore.makotowu.cn';

const BASICLORE_SLUGS = [
  { slug: 'lightrelam', icon: '🐉' },
  { slug: 'descenders', icon: '⭐' },
  { slug: 'principles', icon: '⚖️' },
  { slug: 'god', icon: '🔱' },
  { slug: 'void', icon: '🌑' },
  { slug: 'stars', icon: '✨' },
  { slug: 'facilities', icon: '🏛️' },
];

const NATIONS = [
  { slug: 'Mondstadt', name: '蒙德' },
  { slug: 'Liyue', name: '璃月' },
  { slug: 'Inazuma', name: '稻妻' },
  { slug: 'Sumeru', name: '须弥' },
  { slug: 'Fontaine', name: '枫丹' },
  { slug: 'Natlan', name: '纳塔' },
  { slug: 'Snezhnaya', name: '至冬' },
  { slug: 'Khaenriah', name: '坎瑞亚' },
];

/** 模块 → 页面清单（顺序即种子 / 导航顺序） */
const PAGE_SPECS = [
  ...BASICLORE_SLUGS.map((item, index) => ({
    page_key: `basiclore/${item.slug}`,
    module: 'basiclore',
    url_path: `/basiclore/${item.slug}/base.html`,
    icon: item.icon,
    order: index,
  })),
  { page_key: 'teyvathis', module: 'teyvathis', url_path: '/teyvathis.html', icon: '📜', order: 0 },
  ...NATIONS.map((item, index) => ({
    page_key: `his/${item.slug}`,
    module: 'nations',
    nation: item.name,
    url_path: `/his/${item.slug}/base.html`,
    icon: '🌍',
    order: index,
  })),
  { page_key: 'timeline', module: 'timeline', url_path: '/timeline.html', icon: '⏳', order: 0, kind: 'timeline' },
];

const LANDING_PAGES = {
  basiclore: { url_path: '/basiclore.html' },
  nations: { url_path: '/nations.html' },
};

const VOID_TAGS = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'source', 'area', 'base', 'col', 'embed', 'param', 'track', 'wbr']);

// ── HTML 解析（轻量、容错） ──────────────────────────────────────────

function decodeEntities(value) {
  return String(value ?? '').replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]+);/g, (whole, code) => {
    if (code[0] === '#') {
      const num = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      if (Number.isFinite(num)) {
        try { return String.fromCodePoint(num); } catch (_) { return whole; }
      }
      return whole;
    }
    const named = {
      amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ',
      mdash: '—', ndash: '–', hellip: '…', middot: '·', laquo: '«', raquo: '»',
      ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', copy: '©', reg: '®', times: '×',
    };
    return Object.prototype.hasOwnProperty.call(named, code) ? named[code] : whole;
  });
}

function parseAttrs(source) {
  const attrs = {};
  const re = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let match;
  while ((match = re.exec(source))) {
    const name = match[1].toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[name] = decodeEntities(value);
  }
  return attrs;
}

/** 把 HTML 解析成轻量节点树；注释、脚本、样式在调用前/后忽略。 */
function parseHtml(html) {
  const root = { type: 'element', tag: '#root', attrs: {}, children: [] };
  const stack = [root];
  const source = String(html || '');
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\/([a-zA-Z][\w:-]*)\s*>|<([a-zA-Z][\w:-]*)((?:\s+(?:[^>"']|"[^"]*"|'[^']*')*)?)\s*(\/?)>/g;
  let last = 0;
  let match;

  const appendText = (text) => {
    if (!text) return;
    const parent = stack[stack.length - 1];
    parent.children.push({ type: 'text', text: decodeEntities(text) });
  };

  while ((match = re.exec(source))) {
    if (match.index > last) appendText(source.slice(last, match.index));
    last = re.lastIndex;
    if (match[1]) {
      const tag = match[1].toLowerCase();
      for (let i = stack.length - 1; i > 0; i -= 1) {
        if (stack[i].tag === tag) { stack.length = i; break; }
      }
      continue;
    }
    if (!match[2]) continue; // 注释 / CDATA
    const tag = match[2].toLowerCase();
    const node = { type: 'element', tag, attrs: parseAttrs(match[3] || ''), children: [] };
    stack[stack.length - 1].children.push(node);
    if (!VOID_TAGS.has(tag) && !match[4]) stack.push(node);
  }
  if (last < source.length) appendText(source.slice(last));
  return root;
}

function walk(node, visit) {
  if (!node || node.type !== 'element') return;
  visit(node);
  for (const child of node.children || []) walk(child, visit);
}

function findNode(node, predicate) {
  if (!node || node.type !== 'element') return null;
  if (predicate(node)) return node;
  for (const child of node.children || []) {
    const found = findNode(child, predicate);
    if (found) return found;
  }
  return null;
}

function textContent(node) {
  if (!node) return '';
  if (node.type === 'text') return node.text;
  return (node.children || []).map(textContent).join('');
}

function hasClass(node, name) {
  const value = node?.attrs?.class || '';
  return value.split(/\s+/).includes(name);
}

function attr(node, name) {
  return node?.attrs?.[name] || '';
}

function absUrl(value, base = SITE) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^(?:https?:)?\/\//i.test(raw)) return raw.startsWith('//') ? `https:${raw}` : raw;
  if (raw.startsWith('/')) return `${SITE}${raw}`;
  try { return new URL(raw, base).toString(); } catch (_) { return raw; }
}

// ── HTML → Markdown 风格文本 ────────────────────────────────────────

function normalizeInline(value) {
  return String(value || '').replace(/[\t\r\n ]+/g, ' ');
}

function inlineToText(node, context) {
  if (!node) return '';
  if (node.type === 'text') return normalizeInline(node.text);
  if (node.type !== 'element') return '';
  const tag = node.tag;
  const inner = () => (node.children || []).map(child => inlineToText(child, context)).join('');

  if (tag === 'br') return '\n';
  if (tag === 'img') return imageMarkdown(node);
  if (tag === 'script' || tag === 'style') return '';
  if (tag === 'span' && hasClass(node, 'footnote')) {
    const number = textContent(node).match(/\d+/);
    return number ? `^[${number[0]}]` : '';
  }
  if (tag === 'span' && hasClass(node, 'black-block')) {
    const masked = inner().trim();
    const title = attr(node, 'title').trim();
    return `{{black:${masked || title}}}`;
  }
  if (tag === 'strong' || tag === 'b') {
    if (hasClass(node, 'red-text')) return `{{red:${inner().trim()}}}`;
    return `**${inner().trim()}**`;
  }
  if (tag === 'em' || tag === 'i') return `*${inner().trim()}*`;
  if (tag === 'code') return `\`${textContent(node)}\``;
  if (tag === 'a') {
    if (hasClass(node, 'header-anchor')) return '';
    const label = inner().trim();
    const href = attr(node, 'href');
    if (!label || !href || href.startsWith('#')) return label;
    return `[${label}](${absUrl(href)})`;
  }
  if (tag === 'sup') return inner();
  return inner();
}

function imageMarkdown(node) {
  const src = absUrl(attr(node, 'src'));
  const alt = attr(node, 'alt').replace(/[[\]]/g, '');
  return `![${alt}](${src})`;
}

function inlineChildren(node, context) {
  return (node.children || []).map(child => inlineToText(child, context)).join('');
}

function toQuote(text) {
  const cleaned = String(text || '')
    .replace(/\[点击查看完整原文\]/g, '')
    .replace(/\u200b/g, '')
    .trim();
  if (!cleaned) return '';
  const lines = cleaned.split('\n').map(line => line.trim()).filter((line, index, all) => {
    if (line) return true;
    return index > 0 && index < all.length - 1;
  });
  return `\n\n${lines.map(line => (line ? `> ${line}` : '>')).join('\n')}\n\n`;
}

function renderList(node, context) {
  const ordered = node.tag === 'ol';
  const depth = context.listDepth || 0;
  let index = 1;
  let output = '\n\n';
  for (const item of (node.children || [])) {
    if (item.type !== 'element' || item.tag !== 'li') continue;
    const parts = [];
    const nested = [];
    for (const child of (item.children || [])) {
      if (child.type === 'element' && (child.tag === 'ul' || child.tag === 'ol')) nested.push(child);
      else parts.push(inlineToText(child, context));
    }
    const text = normalizeInline(parts.join('')).trim();
    const marker = ordered ? `${index}. ` : '- ';
    index += 1;
    if (text) output += `${'  '.repeat(depth)}${marker}${text}\n`;
    for (const child of nested) output += renderList(child, { ...context, listDepth: depth + 1 });
  }
  return `${output}\n`;
}

function renderTable(node, context) {
  const rows = [];
  const collect = (current) => {
    if (current.type === 'element' && current.tag === 'tr') {
      const cells = (current.children || []).filter(child => child.type === 'element' && (child.tag === 'td' || child.tag === 'th'));
      if (cells.length) {
        rows.push(cells.map(cell => normalizeInline(inlineChildren(cell, context))
          .replace(/\n+/g, '<br>')
          .replace(/\|/g, '\\|')
          .trim()));
      }
      return;
    }
    for (const child of (current.children || [])) collect(child);
  };
  collect(node);
  if (!rows.length) return '';
  const columnCount = Math.max(...rows.map(row => row.length));
  const normalized = rows.map(row => {
    const next = [...row];
    while (next.length < columnCount) next.push('');
    return next;
  });
  const header = normalized[0];
  const body = normalized.slice(1);
  const lines = [
    `| ${header.join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
    ...body.map(row => `| ${row.join(' | ')} |`),
  ];
  return `\n\n${lines.join('\n')}\n\n`;
}

function renderBlocks(node, context) {
  if (!node) return '';
  if (node.type === 'text') return normalizeInline(node.text);
  if (node.type !== 'element') return '';
  const tag = node.tag;
  const inner = () => (node.children || []).map(child => renderBlocks(child, context)).join('');

  if (tag === '#root' || tag === 'main' || tag === 'article' || tag === 'section') return inner();
  if (tag === 'h1') return '';
  if (/^h[2-4]$/.test(tag)) return `\n\n${'#'.repeat(Number(tag[1]))} ${inlineChildren(node, context).trim()}\n\n`;
  if (tag === 'p') return `\n\n${inlineChildren(node, context).trim()}\n\n`;
  if (tag === 'br') return '\n';
  if (tag === 'hr') return '\n\n---\n\n';
  if (tag === 'img') return `\n\n${imageMarkdown(node)}\n\n`;
  if (tag === 'ul' || tag === 'ol') return renderList(node, context);
  if (tag === 'table') return renderTable(node, context);
  if (tag === 'blockquote') return toQuote(inner());
  if (tag === 'figcaption') return `\n\n*${inlineChildren(node, context).trim()}*\n\n`;
  if (tag === 'script' || tag === 'style') return '';
  if (tag === 'span' && hasClass(node, 'footnote')) return ` ${inlineToText(node, context)} `;
  if (tag === 'span' && hasClass(node, 'black-block')) return `\n\n${inlineToText(node, context)}\n\n`;
  if (tag === 'div' || tag === 'span' || tag === 'a' || tag === 'strong' || tag === 'em' || tag === 'sup' || tag === 'li') {
    if (hasClass(node, 'quote-block')) {
      const preview = findNode(node, item => hasClass(item, 'quote-preview'));
      return toQuote(preview ? (preview.children || []).map(child => renderBlocks(child, context)).join('') : inner());
    }
    if (hasClass(node, 'mid-title')) return `\n\n{{mid:${inlineChildren(node, context).trim()}}}\n\n`;
    if (hasClass(node, 'text-center')) return toQuote(inner());
    if (hasClass(node, 'header-anchor')) return '';
    return inner();
  }
  return inner();
}

function tidyMarkdown(text) {
  return String(text || '')
    .replace(/\u200b/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+>/g, '\n>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** 从文章 HTML 里取出 content-wrapper，转成 Markdown 风格正文 */
function articleToMarkdown(html) {
  const root = parseHtml(html);
  const wrapper = findNode(root, node => hasClass(node, 'content-wrapper'));
  if (!wrapper) return '';
  return tidyMarkdown((wrapper.children || []).map(child => renderBlocks(child, {})).join(''));
}

// ── 文章 → 页面 / 章节 ─────────────────────────────────────────────

function cleanHeading(value) {
  return String(value || '')
    .replace(/\^\[\d+\]/g, '')
    .replace(/\{\{(?:black|red|mid):([^}]*)\}\}/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function plainContent(value) {
  return String(value || '')
    .replace(/\^\[\d+\]/g, '')
    .replace(/\{\{(?:black|red|mid):([^}]*)\}\}/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#*_>`|~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function clip(value, max) {
  const text = String(value || '').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** 按 h2/h3/h4 切章节；页首无标题的部分归入 level 1「导语」。 */
function splitSections(pageKey, markdown) {
  const lines = String(markdown || '').split('\n');
  const raw = [];
  let current = { level: 1, title: '导语', anchor: '', lines: [] };
  for (const line of lines) {
    const match = /^(#{2,4})\s+(.*)$/.exec(line);
    const mid = /^\{\{mid:(.*)\}\}$/.exec(line.trim());
    if (match) {
      raw.push(current);
      current = { level: match[1].length, title: cleanHeading(match[2]), anchor: '', lines: [] };
    } else if (mid) {
      // 部分专题页没有 h2，只有 .mid-title，把它当作三级章节，避免整页挤在导语里
      raw.push(current);
      const midTitle = cleanHeading(mid[1]).replace(/^[\s◇◆◈▸▹•·※]+/, '').trim();
      current = { level: 3, title: midTitle, anchor: '', lines: [] };
    } else {
      current.lines.push(line);
    }
  }
  raw.push(current);

  const sections = [];
  const parentStack = [];
  let order = 0;
  for (const item of raw) {
    const content = tidyMarkdown(item.lines.join('\n'));
    if (!content && item.level === 1) continue;
    while (parentStack.length && parentStack[parentStack.length - 1].level >= item.level) parentStack.pop();
    const top = parentStack[parentStack.length - 1];
    const parentKey = top && top.level > 1 ? top.key : '';
    const section = {
      section_key: `${pageKey}#${order}`,
      parent_key: parentKey,
      level: item.level,
      title: item.title || '导语',
      anchor: item.anchor,
      content,
      summary: clip(plainContent(content), 160),
      sort_order: order,
      word_count: plainContent(content).length,
    };
    sections.push(section);
    parentStack.push({ level: item.level, key: section.section_key });
    order += 1;
  }
  return sections;
}

/** VitePress 页面 chunk 地址（脚注正文藏在组件 props 里） */
function chunkPathFromHtml(html) {
  const match = /<link[^>]+href="([^"]+\.lean\.js)"/i.exec(String(html || ''));
  return match ? absUrl(match[1]) : '';
}

function unescapeJsString(value) {
  return String(value || '').replace(/\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|n|t|r|b|f|v|0|"|'|\\|\/)/g, (whole, code) => {
    if (code[0] === 'u' || code[0] === 'x') {
      const hex = code.slice(1);
      return String.fromCharCode(parseInt(hex, 16));
    }
    switch (code) {
      case 'n': return '\n';
      case 't': return '\t';
      case 'r': return '\r';
      case 'b': return '\b';
      case 'f': return '\f';
      case 'v': return '\v';
      case '0': return '\0';
      case '"': return '"';
      case "'": return "'";
      case '\\': return '\\';
      case '/': return '/';
      default: return whole;
    }
  });
}

/** 从页面 chunk JS 里提取脚注组件 props：i(r,{n:"6",text:"..."}) */
function extractFootnotePairs(chunkSource) {
  const source = String(chunkSource || '');
  // 站点 chunk 里脚注组件形如 t(d,{n:"2",text:"..."})；文本偶尔是反引号模板串（多行）。
  // 字段顺序不固定，且有的页面每个章节组件把 n 从 1 重新编号。
  const patterns = [
    {
      re: /\{\s*n\s*:\s*"(\d+)"\s*,\s*text\s*:\s*(?:"((?:[^"\\]|\\.)*)"|`([^`]*)`)\s*\}/g,
      read: match => ({ n: Number(match[1]), raw: match[2] !== undefined ? match[2] : match[3] }),
    },
    {
      re: /\{\s*text\s*:\s*(?:"((?:[^"\\]|\\.)*)"|`([^`]*)`)\s*,\s*n\s*:\s*"(\d+)"\s*\}/g,
      read: match => ({ n: Number(match[3]), raw: match[1] !== undefined ? match[1] : match[2] }),
    },
  ];
  const found = [];
  for (const { re, read } of patterns) {
    let match;
    while ((match = re.exec(source))) {
      const { n, raw } = read(match);
      const text = decodeEntities(unescapeJsString(raw)).trim();
      if (text) found.push({ index: match.index, n, text });
    }
  }
  found.sort((a, b) => a.index - b.index);
  return found.map(({ n, text }) => ({ n, text }));
}

function extractFootnoteMap(chunkSource) {
  const result = new Map();
  for (const pair of extractFootnotePairs(chunkSource)) {
    if (!result.has(pair.n)) result.set(pair.n, pair.text);
  }
  return result;
}

/**
 * 脚注正文按页面出现顺序对齐。
 * 有的页面（例如蒙德）每个章节组件把 n 从 1 重新编号，
 * 此时不能拿组件里的 n 当全页编号，只能按出现顺序重排。
 */
function extractFootnotes(chunkSource, expectedCount = 0) {
  const pairs = extractFootnotePairs(chunkSource);
  if (!pairs.length) return [];
  const sequential = pairs.every((pair, index) => pair.n === index + 1);
  const notes = sequential ? pairs : pairs.map((pair, index) => ({ n: index + 1, text: pair.text }));
  return expectedCount > 0 ? notes.slice(0, expectedCount) : notes;
}

function parseArticlePage(html, spec, chunkSource = '') {
  const source = String(html || '');
  const root = parseHtml(source);
  const h1 = findNode(root, node => node.tag === 'h1' && hasClass(node, 'page-title'));
  const metaDescription = /<meta[^>]+name="description"[^>]+content="([^"]*)"/i.exec(source);
  const markdown = articleToMarkdown(source);
  const sections = splitSections(spec.page_key, markdown);
  const footnoteCount = (source.match(/class="footnote"/g) || []).length;
  const footnotes = extractFootnotes(chunkSource, footnoteCount);
  const title = h1 ? cleanHeading(textContent(h1)) : '';
  const summary = metaDescription ? decodeEntities(metaDescription[1]).trim() : clip(plainContent(sections[0]?.content || ''), 200);
  return {
    page_key: spec.page_key,
    module: spec.module,
    kind: spec.kind || 'article',
    title: title || spec.page_key,
    subtitle: spec.subtitle || '',
    nation: spec.nation || '',
    icon: spec.icon || '',
    order_index: spec.order || 0,
    summary,
    hero_image: '',
    source_url: absUrl(spec.url_path || defaultUrlPath(spec.page_key)),
    word_count: plainContent(markdown).length,
    section_count: sections.filter(section => section.level > 1).length,
    footnote_count: footnoteCount,
    sections,
    footnotes,
  };
}

function defaultUrlPath(pageKey) {
  const key = String(pageKey || '');
  if (key.startsWith('basiclore/')) return `/basiclore/${key.split('/')[1]}/base.html`;
  if (key.startsWith('his/')) return `/his/${key.split('/')[1]}/base.html`;
  return `/${key}.html`;
}

// ── 时间线矩阵 ──────────────────────────────────────────────────────

function parseTimelinePage(html) {
  const root = parseHtml(html);
  const table = findNode(root, node => node.tag === 'table' && hasClass(node, 'timeline-table'));
  if (!table) throw new Error('网页里找不到 timeline-table');

  const headRow = findNode(table, node => node.tag === 'tr' && hasClass(node, 'header-row'));
  const columns = [];
  const headerCells = (headRow?.children || []).filter(child => child.type === 'element' && child.tag === 'th');
  for (const cell of headerCells) {
    if (hasClass(cell, 'period-header') || hasClass(cell, 'subperiod-col') || hasClass(cell, 'period-col')) continue;
    columns.push({ nation: cleanHeading(textContent(cell)) || '未命名', span: Math.max(1, Number(attr(cell, 'colspan')) || 1) });
  }
  const columnTotal = columns.reduce((sum, column) => sum + column.span, 0);
  if (!columnTotal) throw new Error('时间线表头没有国家列');

  const columnNation = (start) => {
    let cursor = 0;
    for (const column of columns) {
      if (start >= cursor && start < cursor + column.span) return column.nation;
      cursor += column.span;
    }
    return '';
  };

  const rows = [];
  const body = findNode(table, node => node.tag === 'tbody');
  const trs = (body?.children || []).filter(child => child.type === 'element' && child.tag === 'tr');
  trs.forEach((tr, rowIndex) => {
    const cells = (tr.children || []).filter(child => child.type === 'element' && (child.tag === 'td' || child.tag === 'th'));
    const record = { row_index: rowIndex, period: '', period_span: 1, subperiod: '', cells: [] };
    let column = 0;
    for (const cell of cells) {
      if (hasClass(cell, 'period-cell')) {
        record.period = cleanHeading(textContent(cell));
        record.period_span = Math.max(1, Number(attr(cell, 'rowspan')) || 1);
        continue;
      }
      if (hasClass(cell, 'subperiod-cell')) {
        const value = cleanHeading(textContent(cell));
        record.subperiod = value === '　' ? '' : value;
        continue;
      }
      if (!hasClass(cell, 'data-cell')) continue;
      const colspan = Math.max(1, Number(attr(cell, 'colspan')) || 1);
      const headingNode = findNode(cell, node => hasClass(node, 'cell-heading'));
      const items = (findNode(cell, node => node.tag === 'ul' && hasClass(node, 'cell-items'))?.children || [])
        .filter(child => child.type === 'element' && child.tag === 'li')
        .map(child => cleanHeading(textContent(child)))
        .filter(Boolean);
      record.cells.push({
        col_start: column,
        colspan,
        nation: columnNation(column),
        heading: headingNode ? cleanHeading(textContent(headingNode)) : '',
        items,
        empty: hasClass(cell, 'cell-empty') || (!headingNode && !items.length),
      });
      column += colspan;
    }
    if (column !== columnTotal) {
      throw new Error(`时间线第 ${rowIndex + 1} 行列宽 ${column}，表头 ${columnTotal}`);
    }
    rows.push(record);
  });

  const periods = [];
  for (const row of rows) {
    if (row.period && !periods.includes(row.period)) periods.push(row.period);
  }
  return {
    columns,
    rows,
    periods,
    row_count: rows.length,
    cell_count: rows.reduce((sum, row) => sum + row.cells.length, 0),
  };
}

// ── 首页导航（各国 / 基本设定卡片） ────────────────────────────────

function parseNationsLanding(html) {
  const root = parseHtml(html);
  const list = findNode(root, node => hasClass(node, 'city_list'));
  if (!list) return [];
  const nations = [];
  for (const item of (list.children || [])) {
    if (item.type !== 'element' || item.tag !== 'li') continue;
    const nameNode = findNode(item, node => hasClass(node, 'city_name'));
    const linkNode = findNode(item, node => node.tag === 'a' && hasClass(node, 'city_link'));
    const bgNode = findNode(item, node => hasClass(node, 'city_bg'));
    const charNode = findNode(item, node => hasClass(node, 'city_char'));
    const name = cleanHeading(textContent(nameNode));
    if (!name) continue;
    nations.push({
      name,
      source_url: absUrl(attr(linkNode, 'href')),
      bg_image: cssUrl(attr(bgNode, 'style')),
      char_image: cssUrl(attr(charNode, 'style')),
    });
  }
  return nations;
}

function cssUrl(style) {
  const match = /url\(\s*['"]?([^'")]+)['"]?\s*\)/i.exec(String(style || ''));
  return match ? absUrl(match[1]) : '';
}

function parseBasicloreLanding(html, dests = []) {
  const root = parseHtml(html);
  const items = [];
  walk(root, (node) => {
    if (!hasClass(node, 'card-item')) return;
    const titleNode = findNode(node, child => child.tag === 'h3' && hasClass(child, 'card-title'));
    const iconNode = findNode(node, child => hasClass(child, 'card-icon'));
    const title = cleanHeading(textContent(titleNode));
    if (!title) return;
    items.push({ title, icon: cleanHeading(textContent(iconNode)) || '📖', dest: dests[items.length] || '' });
  });
  return items;
}

function extractCardDests(chunkSource) {
  return [...String(chunkSource || '').matchAll(/dest\s*:\s*"([^"]+)"/g)].map(match => match[1]);
}

function normalizeDest(dest) {
  const value = String(dest || '').trim();
  if (!value) return '';
  if (/\/nations\.html?$/.test(value)) return 'nations';
  const match = /^\/basiclore\/([^/]+)\/base\.html?$/.exec(value);
  if (match) return `basiclore/${match[1]}`;
  const history = /^\/his\/([^/]+)\/base\.html?$/.exec(value);
  if (history) return `his/${history[1]}`;
  if (/\/basiclore\.html?$/.test(value)) return 'basiclore';
  if (/\/timeline\.html?$/.test(value)) return 'timeline';
  return value.replace(/^\//, '').replace(/\.html?$/, '');
}

// ── 种子组装 ────────────────────────────────────────────────────────

function buildSeed({ articles = [], basicloreHtml = '', basicloreChunk = '', nationsHtml = '', timelineHtml = '', generatedAt = '' }) {
  const pages = [];
  const timeline = parseTimelinePage(timelineHtml);
  const nationsLanding = parseNationsLanding(nationsHtml);
  const cards = parseBasicloreLanding(basicloreHtml, extractCardDests(basicloreChunk));

  const nationByKey = new Map();
  for (const article of articles) {
    if (article.page.module === 'nations' && article.page.nation) {
      nationByKey.set(article.page.page_key, {
        page_key: article.page.page_key,
        name: article.page.nation,
        title: article.page.title,
        source_url: article.page.source_url,
        order_index: article.page.order_index,
        bg_image: '',
        char_image: '',
      });
    }
    pages.push(article.page);
  }
  // 用 nations.html 的背景/立绘补齐国家卡片
  const nations = [];
  nationsLanding.forEach((item, index) => {
    const spec = NATIONS.find(nation => item.source_url.includes(`/his/${nation.slug}/`));
    const pageKey = spec ? `his/${spec.slug}` : '';
    const page = pages.find(entry => entry.page_key === pageKey);
    nations.push({
      page_key: pageKey,
      name: item.name,
      title: page?.title || item.name,
      source_url: item.source_url,
      order_index: index,
      bg_image: item.bg_image,
      char_image: item.char_image,
    });
  });
  for (const [pageKey, nation] of nationByKey) {
    if (!nations.some(item => item.page_key === pageKey)) nations.push(nation);
  }
  nations.sort((a, b) => a.order_index - b.order_index);

  const topics = cards.map((card, index) => ({
    topic_key: normalizeDest(card.dest) || `topic-${index}`,
    title: card.title,
    icon: card.icon,
    page_key: normalizeDest(card.dest),
    order_index: index,
  }));

  return {
    generated_at: generatedAt,
    seed_version: 1,
    source: {
      site: '日月全事',
      url: `${SITE}/home.html`,
      canonical: SITE,
      pages: PAGE_SPECS.map(spec => ({ page_key: spec.page_key, url: absUrl(spec.url_path) })),
    },
    pages,
    timeline,
    nations,
    topics,
  };
}

// ── 抓取辅助（构建脚本 / 主进程共用） ─────────────────────────────

async function fetchBuffer(url, { fetchImpl, timeoutMs = 45000, retries = 3 } = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('fetchBuffer 需要 fetchImpl');
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        signal: controller.signal,
        headers: {
          'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36',
          accept: 'text/html,application/javascript,*/*',
          'accept-language': 'zh-CN,zh;q=0.9',
        },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.text();
    } catch (error) {
      lastError = error;
      if (attempt < retries) await new Promise(resolve => setTimeout(resolve, 800 * (attempt + 1)));
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(`${url} 抓取失败：${lastError?.message || 'unknown'}`);
}

module.exports = {
  SITE,
  PAGE_SPECS,
  LANDING_PAGES,
  BASICLORE_SLUGS,
  NATIONS,
  parseHtml,
  decodeEntities,
  articleToMarkdown,
  splitSections,
  parseArticlePage,
  defaultUrlPath,
  parseTimelinePage,
  parseNationsLanding,
  parseBasicloreLanding,
  extractFootnoteMap,
  extractFootnotes,
  chunkPathFromHtml,
  extractCardDests,
  normalizeDest,
  buildSeed,
  fetchBuffer,
  plainContent,
  clip,
};
