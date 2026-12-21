#!/usr/bin/env node
/**
 * 静态检查：JSX 里用到的组件标识符是否真的存在。
 *
 * 为什么需要它：`<Foo />` 里的 `Foo` 未定义时，**构建完全不会报错** ——
 * Vite/esbuild 把它当成一个普通变量引用，只有真正渲染到那个分支时才会抛
 * `ReferenceError: Foo is not defined`，整棵子树白屏。
 *
 * 实测踩过：给 XigouSimple 加暂停按钮时，一次 import 替换把 `StopCircle`
 * 顺手删掉了，而取消按钮还在用它。`npm run build` 通过、UI 端到端测试也通过
 * （那个按钮只在 running 分支渲染，用例没覆盖到），直到手动打开界面才炸。
 *
 * 用法：
 *   node scripts/lint-undefined-components.mjs            # 只查本次功能的组件
 *   node scripts/lint-undefined-components.mjs --all      # 查 src/ 下全部 jsx
 *   node scripts/lint-undefined-components.mjs --unused   # 额外报告未使用的 import
 */

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')

const argv = process.argv.slice(2)
const CHECK_ALL = argv.includes('--all')
const CHECK_UNUSED = argv.includes('--unused')

/** 不是组件、但看起来像的东西。 */
const GLOBALS = new Set([
  'React', 'Fragment', 'Suspense', 'StrictMode',
  // JS 内置 / 常见全局
  'Array', 'Object', 'String', 'Number', 'Boolean', 'Math', 'JSON', 'Date',
  'Promise', 'Map', 'Set', 'Error', 'RegExp', 'Symbol', 'BigInt',
])

function walk(dir) {
  const out = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue
      out.push(...walk(p))
    } else if (e.name.endsWith('.jsx')) {
      out.push(p)
    }
  }
  return out
}

/** 收集一个文件里声明的所有标识符（import / function / const / class / 解构）。 */
function collectDeclared(src) {
  const declared = new Set()

  // import { A, B as C } from '...'  与  import D from '...'
  const importRe = /import\s+([\s\S]*?)\s+from\s+['"][^'"]+['"]/g
  let m
  while ((m = importRe.exec(src))) {
    const clause = m[1]
    const braced = clause.match(/\{([\s\S]*?)\}/)
    if (braced) {
      for (const part of braced[1].split(',')) {
        const t = part.trim()
        if (!t) continue
        // `Image as ImageIcon` → 本地名是 ImageIcon
        const asMatch = t.match(/^(\S+)\s+as\s+(\S+)$/)
        declared.add(asMatch ? asMatch[2] : t)
      }
    }
    // 默认导入：`import Foo from` / `import Foo, { … } from`
    const def = clause.replace(/\{[\s\S]*?\}/, '').replace(/,/g, ' ').trim().split(/\s+/).filter(Boolean)[0]
    if (def && !def.startsWith('*')) declared.add(def)
  }

  // 函数参数：`function Stat({ icon: Icon, label, value })` 里的 Icon 也算声明。
  // 不收集的话 `<Icon />` 会被误报成未定义 —— 实测第一版就误报了。
  const fnRe = /(?:function\s+[A-Za-z_$][\w$]*\s*\(([^)]*)\)|(?:\(([^)]*)\)|([A-Za-z_$][\w$]*))\s*=>)/g
  while ((m = fnRe.exec(src))) {
    const params = m[1] || m[2] || m[3] || ''

    // 先取出解构参数再按逗号切分 —— 顺序反了的话 `{ icon: Icon, label }`
    // 会被逗号切成两半，两个都不成对，Icon 就漏掉了（第一版就栽在这里）。
    const braced = params.match(/\{([^}]*)\}/)
    if (braced) {
      for (const part of braced[1].split(',')) {
        const name = part.trim().split(':').pop().trim().split('=')[0].trim()
        if (name && /^[A-Za-z_$][\w$]*$/.test(name)) declared.add(name)
      }
    }

    const rest = params.replace(/\{[^}]*\}/g, '')
    for (const param of rest.split(',')) {
      const name = param.trim().split('=')[0].trim()
      if (/^[A-Za-z_$][\w$]*$/.test(name)) declared.add(name)
    }
  }

  // 顶层 function / class / const / let
  for (const re of [
    /\bfunction\s+([A-Za-z_$][\w$]*)/g,
    /\bclass\s+([A-Za-z_$][\w$]*)/g,
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)/g,
    // 解构：const { a, b } = …
    /\b(?:const|let|var)\s*\{([^}]*)\}\s*=/g,
  ]) {
    while ((m = re.exec(src))) {
      if (re.source.includes('\\{')) {
        for (const part of m[1].split(',')) {
          const t = part.trim().split(':').pop().trim()
          if (t && /^[A-Za-z_$][\w$]*$/.test(t)) declared.add(t)
        }
      } else {
        declared.add(m[1])
      }
    }
  }

  return declared
}

/** 收集 JSX 开始标签里的组件名（首字母大写）。 */
function collectJsxTags(src) {
  const tags = new Map() // name -> 首次出现的行号
  const re = /<([A-Z][\w$]*)(?=[\s/>])/g
  let m
  while ((m = re.exec(src))) {
    if (!tags.has(m[1])) {
      tags.set(m[1], src.slice(0, m.index).split('\n').length)
    }
  }
  return tags
}

/** 粗略统计标识符在文件里被引用的次数（用于找未使用的 import）。 */
function countUses(src, name) {
  const re = new RegExp(`(?<![\\w$.])${name.replace(/\$/g, '\\$')}(?![\\w$])`, 'g')
  return (src.match(re) || []).length
}

/**
 * 检查模板字符串里被吞掉的转义序列。
 *
 * 这类文件普遍用「把脚本塞进模板字符串再丢给 executeJavaScript」的写法：
 *
 *   await exec(win, `(() => { return /\d+/.test(x) })()`)
 *                            ^^ 这里写一个反斜杠会被 JS 先当转义序列吃掉
 *
 * `\d` 变成 `d`（正则静默失效），`\/` 变成 `/`（正则字面量被提前截断 → 语法错误）。
 * 两种都不报构建错，只在运行到那一行时才失败，而且失败现象（"Script failed to
 * execute"）完全指不出原因。同一个坑在 test-xigou-ui.cjs 里踩过三次，因此单列一项检查。
 */
function checkTemplateEscapes(files) {
  // 单个反斜杠 + 非合法转义字符 = 求值时会被吞掉；`\\x`（双反斜杠）才是正确写法。
  const BAD = /(?<!\\)\\(?![\\`$nrtbfv0-9xu\n])/

  let hits = 0
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8')
    let line = 1
    // 逐字符扫描而不是按行猜：一行里同时出现字符串、正则、模板是常态，
    // 按行判断「本行有反引号就算在模板里」会把 `'...`...'` 里的转义和
    // 模板**外面**的正则一起误报（第一版就是这么误报了 7 处）。
    // code | squote | dquote | template | line-comment | block-comment
    // exprDepth > 0 表示正处在模板的 ${ … } 里，此时按普通代码处理
    // （否则 `${ f(`x`) }` 这种嵌套反引号会把状态机带偏，实测就误报过）。
    let state = 'code'
    let exprDepth = 0
    const stack = []

    for (let i = 0; i < src.length; i++) {
      const c = src[i]
      const next = src[i + 1]
      if (c === '\n') line++

      if (state === 'line-comment') {
        if (c === '\n') state = 'code'
        continue
      }
      if (state === 'block-comment') {
        if (c === '*' && next === '/') { state = 'code'; i++ }
        continue
      }
      if (state === 'squote' || state === 'dquote') {
        if (c === '\\') { i++; continue }
        if ((state === 'squote' && c === "'") || (state === 'dquote' && c === '"')) state = 'code'
        continue
      }

      if (state === 'template' && exprDepth === 0) {
        if (c === '\\') {
          const pair = src.slice(i, i + 2)
          if (BAD.test(pair)) {
            const eol = src.indexOf('\n', i)
            const text = src.slice(i, eol === -1 ? src.length : eol)
            console.log(`  ✗ ${path.relative(ROOT, file)}:${line}  模板字符串里的 ${pair} 会被当作转义序列吃掉  →  ${text.trim().slice(0, 70)}`)
            hits++
          }
          i++
          continue
        }
        if (c === '`') { state = 'code'; continue }
        if (c === '$' && next === '{') {
          // 进入表达式：压栈记录「回到模板」的状态
          stack.push('template')
          state = 'code'
          exprDepth = 1
          i++
          continue
        }
        // 模板内的 // 与 /* 都是纯文本，不构成注释 —— 但注入脚本里的注释
        // 本来就是注释，不会影响运行，这里显式跳过以免噪音。
        if (c === '/' && next === '/') {
          const eol = src.indexOf('\n', i)
          if (eol !== -1) { line++; i = eol - 1 }
          continue
        }
        continue
      }

      // 普通代码（含模板表达式内部）
      if (c === '/' && next === '/') { state = 'line-comment'; i++; continue }
      if (c === '/' && next === '*') { state = 'block-comment'; i++; continue }
      if (c === "'") { state = 'squote'; continue }
      if (c === '"') { state = 'dquote'; continue }
      if (c === '`') { state = 'template'; continue }
      if (exprDepth > 0) {
        if (c === '{') exprDepth++
        else if (c === '}') {
          exprDepth--
          if (exprDepth === 0) {
            state = stack.pop() || 'code'
          }
        }
      }
    }
  }
  return hits
}

const files = CHECK_ALL
  ? walk(path.join(ROOT, 'src'))
  : [
    'src/components/XigouWanli.jsx',
    'src/components/XigouSimple.jsx',
    'src/components/XigouLibrary.jsx',
    'src/components/XigouPreview.jsx',
  ].map((f) => path.join(ROOT, f)).filter((f) => fs.existsSync(f))

let errors = 0
let warnings = 0

console.log(`\n检查 ${files.length} 个 JSX 文件的组件标识符\n`)

for (const file of files) {
  const src = fs.readFileSync(file, 'utf8')
  const declared = collectDeclared(src)
  const tags = collectJsxTags(src)
  const rel = path.relative(ROOT, file)

  for (const [name, line] of tags) {
    if (GLOBALS.has(name)) continue
    if (!declared.has(name)) {
      console.log(`  ✗ ${rel}:${line}  使用了 <${name}> 但文件里没有定义或导入`)
      errors++
    }
  }

  if (CHECK_UNUSED) {
    const defaultExport = (src.match(/export\s+default\s+function\s+([A-Za-z_$][\w$]*)/) || [])[1]
    for (const name of declared) {
      if (GLOBALS.has(name)) continue
      if (name === defaultExport) continue   // 默认导出的组件名只出现一次是正常的
      if (countUses(src, name) <= 1) {
        console.log(`  ⚠ ${rel}  导入了 ${name} 但未使用`)
        warnings++
      }
    }
  }
}

// 检查注入脚本里的模板字符串转义（只查测试脚本，组件里不写这种代码）
const testFiles = fs.readdirSync(path.join(ROOT, 'scripts'))
  .filter((f) => /^test-.*\.(cjs|mjs)$/.test(f))
  .map((f) => path.join(ROOT, 'scripts', f))

console.log(`\n检查 ${testFiles.length} 个测试脚本的模板字符串转义\n`)
const escapeHits = checkTemplateEscapes(testFiles)
if (escapeHits === 0) {
  console.log('  ✓ 未发现会被吞掉的转义序列')
} else {
  errors += escapeHits
}

if (errors === 0) {
  console.log('  ✓ 未发现未定义的组件')
}
if (warnings > 0) {
  console.log(`\n  ${warnings} 处未使用的导入（不影响运行，可清理）`)
}

console.log(`\n结果: ${errors === 0 ? '通过' : `${errors} 处问题`}`)
process.exit(errors ? 1 : 0)
