// 只针对析构万理的组件与脚本的**窄范围** ESLint 配置。
//
// 为什么单独一份：仓库里还有大量他人未提交的改动，套一份全局 config 会翻出
// 一堆与本次工作无关的历史问题，噪音盖过信号。这里只开一条规则 ——
// `no-undef`，它正好对应反复咬人的那类 bug：
//
//   * `XigouSimple.jsx` 里一次 import 替换把 `StopCircle` 删掉 —— 构建通过、
//     所有用例通过，直到手动点开界面才白屏（ReferenceError）。
//   * `XigouLibrary.jsx` 里分页改造删掉了 `offset` 状态，却留下
//     `const hasMore = offset < total` —— 每次渲染都抛 ReferenceError，
//     整个小程序白屏，而 `vite build` 依然是成功的。
//
// 共同点：**引用了不存在的标识符**。构建器不做这个检查，运行时才炸，
// 而运行时要用户点到那个分支才会触发。交给静态检查最合适。
//
// 用 `npm run lint:components` 跑（已并入 test:xigou 的第一步）。

// 手写全局名单，避免为一个静态检查再引一个依赖。
// 只列组件里真正会用到的浏览器/ES 内置。
const BROWSER_GLOBALS = {
  window: 'readonly', document: 'readonly', navigator: 'readonly',
  console: 'readonly', fetch: 'readonly', setTimeout: 'readonly',
  clearTimeout: 'readonly', setInterval: 'readonly', clearInterval: 'readonly',
  requestAnimationFrame: 'readonly', cancelAnimationFrame: 'readonly',
  localStorage: 'readonly', sessionStorage: 'readonly', URL: 'readonly',
  URLSearchParams: 'readonly', Blob: 'readonly', File: 'readonly',
  FileReader: 'readonly', Image: 'readonly', Audio: 'readonly',
  HTMLElement: 'readonly', CustomEvent: 'readonly', Event: 'readonly',
  MutationObserver: 'readonly', ResizeObserver: 'readonly',
  IntersectionObserver: 'readonly', AbortController: 'readonly',
  performance: 'readonly', structuredClone: 'readonly', queueMicrotask: 'readonly',
  getComputedStyle: 'readonly', matchMedia: 'readonly', history: 'readonly', location: 'readonly',
}

export default [
  {
    // 只覆盖析构万理的组件。hooks 目录属于他人文件，那边的 react-hooks
    // 注释需要对应插件才有意义，混进来只会产生无关错误。
    files: ['src/components/Xigou*.jsx'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: BROWSER_GLOBALS,
    },
    linterOptions: {
      // 未使用的 eslint-disable 注释本身也是信号（说明依赖数组曾经改过）
      reportUnusedDisableDirectives: 'warn',
    },
    rules: {
      'no-undef': 'error',
      // 未使用的变量同样值得报：删状态时最容易漏掉引用它的那几行
      'no-unused-vars': ['warn', { args: 'none', varsIgnorePattern: '^_' }],
    },
  },
]
