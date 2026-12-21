// ═════════════════════════════════════════════════════════════════
// xlsxExport.mjs — 轻量 XLSX 工作簿生成 / 保存
//
// 不引入 SheetJS：终端里只有技能倍率表、数据板块表格这类规整的二维表，
// 自己拼一个最小 OOXML 包即可，避免为了两处导出把 1MB+ 的库打进安装包。
//
// ZIP 使用 store（不压缩）：xlsx 里的 XML 本来就是文本，体积可以接受；
// 关键收益是生成过程完全同步、无依赖，Node 单测也能直接 import。
//
// 用法：
//   const bytes = buildXlsxWorkbook([{ name: 'Lv.1-15', rows: [['属性', 'Lv.1'], ...] }])
//   await saveXlsxWorkbook({ fileName: '胡桃_技能倍率.xlsx', sheets, title: '导出技能倍率' })
// ═════════════════════════════════════════════════════════════════

const TE = new TextEncoder()

const XML_ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
}

/** XML 文本转义；同时剔除 XML 1.0 不允许的控制字符 */
function escapeXml(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/[&<>"']/g, ch => XML_ESCAPES[ch])
}

/** 0 → A, 25 → Z, 26 → AA */
function columnName(index) {
  let n = index + 1
  let out = ''
  while (n > 0) {
    const m = (n - 1) % 26
    out = String.fromCharCode(65 + m) + out
    n = Math.floor((n - 1) / 26)
  }
  return out
}

/** CJK / 全角字符按 2 个字符宽度估算，让导出的列宽至少能看清中文 */
function displayWidth(value) {
  const text = String(value ?? '')
  let n = 0
  for (const ch of text) {
    const code = ch.codePointAt(0)
    n += (code >= 0x1100 && (
      code <= 0x115F ||
      code === 0x2329 || code === 0x232A ||
      (code >= 0x2E80 && code <= 0xA4CF && code !== 0x303F) ||
      (code >= 0xAC00 && code <= 0xD7A3) ||
      (code >= 0xF900 && code <= 0xFAFF) ||
      (code >= 0xFE30 && code <= 0xFE6F) ||
      (code >= 0xFF00 && code <= 0xFF60) ||
      (code >= 0xFFE0 && code <= 0xFFE6) ||
      (code >= 0x20000 && code <= 0x3FFFD)
    )) ? 2 : 1
  }
  return n
}

/** Excel 工作表名：去掉非法字符，限长 31，并保证同一工作簿内唯一 */
export function sanitizeSheetName(name, used = new Set()) {
  let base = String(name || 'Sheet')
    .replace(/[\\/:*?\[\]]/g, '_')
    .replace(/^'+|'+$/g, '')
    .trim()
    .slice(0, 31)
  if (!base) base = 'Sheet'
  let candidate = base
  let i = 2
  while (used.has(candidate.toLowerCase())) {
    const suffix = ` (${i})`
    candidate = base.slice(0, Math.max(1, 31 - suffix.length)) + suffix
    i++
  }
  used.add(candidate.toLowerCase())
  return candidate
}

/** 文件名非法字符替换（macOS / Windows 都安全） */
export function sanitizeFileName(name, fallback = '导出.xlsx') {
  const base = String(name || '')
    .replace(/[\\/:*?"<>|\u0000-\u001F]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
  return base || fallback
}

function normalizeRows(rows) {
  if (!Array.isArray(rows)) return []
  return rows
    .filter(row => Array.isArray(row))
    .map(row => row.map(cell => (cell == null ? '' : cell)))
}

function sheetXml(rows, freezeHeader = true) {
  const colCount = Math.max(1, ...rows.map(row => row.length))
  const lastCol = columnName(colCount - 1)
  const lastRow = Math.max(1, rows.length)
  const dimension = `A1:${lastCol}${lastRow}`

  const widths = Array(colCount).fill(0)
  for (let ri = 0; ri < rows.length; ri++) {
    for (let ci = 0; ci < rows[ri].length; ci++) {
      widths[ci] = Math.max(widths[ci], displayWidth(rows[ri][ci]))
    }
  }
  const colsXml = widths
    .map((w, i) => {
      const width = Math.min(52, Math.max(8, Math.round(w * 1.15 + 2)))
      return `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`
    })
    .join('')

  const paneXml = freezeHeader && rows.length > 1
    ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'
    : ''

  const rowsXml = rows.map((row, ri) => {
    const cells = row.map((cell, ci) => {
      const ref = `${columnName(ci)}${ri + 1}`
      if (cell === '' || cell == null) return ''
      if (typeof cell === 'number' && Number.isFinite(cell)) {
        return `<c r="${ref}"${ri === 0 ? ' s="1"' : ''}><v>${cell}</v></c>`
      }
      return `<c r="${ref}"${ri === 0 ? ' s="1"' : ''} t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell)}</t></is></c>`
    }).join('')
    return `<row r="${ri + 1}">${cells}</row>`
  }).join('')

  const autoFilter = rows.length > 1 ? `<autoFilter ref="${dimension}"/>` : ''

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<dimension ref="${dimension}"/>
<sheetViews><sheetView workbookViewId="0">${paneXml}</sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols>${colsXml}</cols>
<sheetData>${rowsXml}</sheetData>
${autoFilter}
</worksheet>`
}

function stylesXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="2">
<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>
</fonts>
<fills count="2">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
</fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="2">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
<dxfs count="0"/>
<tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/>
</styleSheet>`
}

function corePropsXml(now) {
  const stamp = now.toISOString().replace(/\.\d{3}Z$/, 'Z')
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<dc:creator>SilverMoon Terminal</dc:creator>
<cp:lastModifiedBy>SilverMoon Terminal</cp:lastModifiedBy>
<dcterms:created xsi:type="dcterms:W3CDTF">${stamp}</dcterms:created>
<dcterms:modified xsi:type="dcterms:W3CDTF">${stamp}</dcterms:modified>
</cp:coreProperties>`
}

function appPropsXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">
<Application>SilverMoon Terminal</Application>
<DocSecurity>0</DocSecurity>
<ScaleCrop>false</ScaleCrop>
<Company></Company>
<LinksUpToDate>false</LinksUpToDate>
<SharedDoc>false</SharedDoc>
<HyperlinksChanged>false</HyperlinksChanged>
<AppVersion>16.0300</AppVersion>
</Properties>`
}

/** 把 [{ name, rows }] 组装成 xlsx 字节流 */
export function buildXlsxWorkbook(sheets) {
  const list = (Array.isArray(sheets) ? sheets : [])
    .map((sheet, i) => ({
      name: sheet?.name || `Sheet${i + 1}`,
      rows: normalizeRows(sheet?.rows),
      freezeHeader: sheet?.freezeHeader !== false,
    }))
  if (list.length === 0) list.push({ name: 'Sheet1', rows: [], freezeHeader: false })

  const now = new Date()
  const usedNames = new Set()
  const normalized = list.map(sheet => ({
    ...sheet,
    name: sanitizeSheetName(sheet.name, usedNames),
  }))

  const files = []
  const sheetEntries = normalized.map((sheet, i) => ({
    ...sheet,
    path: `xl/worksheets/sheet${i + 1}.xml`,
    rid: `rId${i + 1}`,
  }))

  files.push({
    name: '[Content_Types].xml',
    content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
${sheetEntries.map(s => `<Override PartName="/${s.path}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n')}
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`,
  })

  files.push({
    name: '_rels/.rels',
    content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`,
  })

  files.push({
    name: 'xl/workbook.xml',
    content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<fileVersion appName="xl" lastEdited="7" lowestEdited="7" rupBuild="23426"/>
<workbookPr defaultThemeVersion="166925"/>
<bookViews><workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="14000"/></bookViews>
<sheets>
${sheetEntries.map((s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="${s.rid}"/>`).join('\n')}
</sheets>
<calcPr calcId="191029"/>
</workbook>`,
  })

  files.push({
    name: 'xl/_rels/workbook.xml.rels',
    content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${sheetEntries.map(s => `<Relationship Id="${s.rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/${s.path.split('/').pop()}"/>`).join('\n')}
<Relationship Id="rId${sheetEntries.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`,
  })

  files.push({ name: 'xl/styles.xml', content: stylesXml() })
  for (const sheet of sheetEntries) {
    files.push({ name: sheet.path, content: sheetXml(sheet.rows, sheet.freezeHeader) })
  }
  files.push({ name: 'docProps/core.xml', content: corePropsXml(now) })
  files.push({ name: 'docProps/app.xml', content: appPropsXml() })

  return zipStore(files.map(file => ({ name: file.name, data: TE.encode(file.content) })))
}

// ── 最小 ZIP writer（store 模式） ──

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1)
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes) {
  let c = 0xFFFFFFFF
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8)
  return (c ^ 0xFFFFFFFF) >>> 0
}

function dosDateTime(date) {
  const year = Math.max(1980, date.getFullYear())
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2)
  const day = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
  return { time: time & 0xFFFF, date: day & 0xFFFF }
}

function zipStore(entries) {
  const { time, date } = dosDateTime(new Date())
  const chunks = []
  const central = []
  let offset = 0

  for (const entry of entries) {
    const nameBytes = TE.encode(entry.name)
    const data = entry.data
    const crc = crc32(data)

    const local = new Uint8Array(30 + nameBytes.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034B50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(6, 0x0800, true)   // UTF-8 name
    lv.setUint16(8, 0, true)        // store
    lv.setUint16(10, time, true)
    lv.setUint16(12, date, true)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, data.length, true)
    lv.setUint32(22, data.length, true)
    lv.setUint16(26, nameBytes.length, true)
    lv.setUint16(28, 0, true)
    local.set(nameBytes, 30)
    chunks.push(local, data)

    const header = new Uint8Array(46 + nameBytes.length)
    const hv = new DataView(header.buffer)
    hv.setUint32(0, 0x02014B50, true)
    hv.setUint16(4, 20, true)       // version made by
    hv.setUint16(6, 20, true)       // version needed
    hv.setUint16(8, 0x0800, true)
    hv.setUint16(10, 0, true)
    hv.setUint16(12, time, true)
    hv.setUint16(14, date, true)
    hv.setUint32(16, crc, true)
    hv.setUint32(20, data.length, true)
    hv.setUint32(24, data.length, true)
    hv.setUint16(28, nameBytes.length, true)
    hv.setUint16(30, 0, true)       // extra
    hv.setUint16(32, 0, true)       // comment
    hv.setUint16(34, 0, true)       // disk
    hv.setUint16(36, 0, true)       // internal attrs
    hv.setUint32(38, 0, true)       // external attrs
    hv.setUint32(42, offset, true)
    header.set(nameBytes, 46)
    central.push(header)

    offset += local.length + data.length
  }

  const centralSize = central.reduce((n, part) => n + part.length, 0)
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054B50, true)
  ev.setUint16(4, 0, true)
  ev.setUint16(6, 0, true)
  ev.setUint16(8, entries.length, true)
  ev.setUint16(10, entries.length, true)
  ev.setUint32(12, centralSize, true)
  ev.setUint32(16, offset, true)
  ev.setUint16(20, 0, true)

  const total = chunks.reduce((n, part) => n + part.length, 0)
    + centralSize + eocd.length
  const out = new Uint8Array(total)
  let pos = 0
  for (const part of chunks) { out.set(part, pos); pos += part.length }
  for (const part of central) { out.set(part, pos); pos += part.length }
  out.set(eocd, pos)
  return out
}

function bytesToBase64(bytes) {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

/**
 * 保存工作簿：Electron 里走原生「另存为」对话框；浏览器开发模式退化为下载。
 * 返回 { success, path?, canceled?, error? }
 */
export async function saveXlsxWorkbook({ fileName, sheets, title = '导出 XLSX' }) {
  const bytes = buildXlsxWorkbook(sheets)
  let defaultName = sanitizeFileName(fileName, '导出.xlsx')
  if (!/\.xlsx$/i.test(defaultName)) defaultName += '.xlsx'

  if (typeof window !== 'undefined' && window.electronAPI?.saveXlsxFile) {
    return window.electronAPI.saveXlsxFile({
      base64: bytesToBase64(bytes),
      defaultName,
      title,
    })
  }

  if (typeof document === 'undefined') {
    return { success: false, error: '当前环境不支持保存文件' }
  }
  const blob = new Blob([bytes], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = defaultName
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return { success: true, path: defaultName }
}
