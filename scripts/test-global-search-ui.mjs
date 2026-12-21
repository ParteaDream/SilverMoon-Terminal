// 全局搜索窗口「上次状态」缓存的纯逻辑测试
// 运行：node scripts/test-global-search-ui.mjs
//
// 这里测的就是用户要求 1 的状态层：关掉搜索窗再打开，query / 分类 / 排序 /
// 视图 / 已加载页数 / 滚动位置都要还在；同时坏值不能污染下一次打开。
// 组件层的「再次打开恢复」由 npm run test:osglass:e2e 的 G7 覆盖。
import assert from 'node:assert/strict'

const store = new Map()
globalThis.window = {
  localStorage: {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k),
  },
}

const {
  SEARCH_UI_DEFAULT_LIMIT,
  getSearchUiState, patchSearchUiState, resetSearchUiState,
} = await import('../src/utils/globalSearchUiState.mjs')
const {
  SEARCH_INDEX_STALE_MS, isSearchIndexStale, searchIndexAgeDays,
} = await import('../src/utils/searchIndexCache.mjs')

let passed = 0
function check(name, fn) {
  fn()
  passed++
  console.log(`  ✓ ${name}`)
}

console.log('globalSearchUiState:')

check('默认：空查询 / 全部分类 / 相关度 / 列表 / 72 条 / 顶部', () => {
  resetSearchUiState()
  const s = getSearchUiState()
  assert.equal(s.text, '')
  assert.equal(s.category, 'all')
  assert.equal(s.sort, 'relevance')
  assert.equal(s.view, 'list')
  assert.equal(s.limit, SEARCH_UI_DEFAULT_LIMIT)
  assert.equal(s.scrollTop, 0)
})

check('写入 query / 分类 / 排序 / 视图 / 页数 / 滚动位置', () => {
  patchSearchUiState({
    text: 'hu tao', category: 'characters', sort: 'category', view: 'list',
    limit: 144, scrollTop: 320,
  })
  const s = getSearchUiState()
  assert.equal(s.text, 'hu tao')
  assert.equal(s.category, 'characters')
  assert.equal(s.sort, 'category')
  assert.equal(s.view, 'list')
  assert.equal(s.limit, 144)
  assert.equal(s.scrollTop, 320)
  // 视图/排序同时写 localStorage，重启后仍记得
  assert.equal(store.get('global_search_sort'), 'category')
  assert.equal(store.get('global_search_view2'), 'list')
})

check('坏值收敛：未知排序回相关度、未知视图回列表、页数/滚动钳位', () => {
  patchSearchUiState({ text: null, category: null, sort: 'bogus', view: 'grid', limit: 1, scrollTop: -30 })
  const s = getSearchUiState()
  assert.equal(s.text, '')
  assert.equal(s.category, 'all')
  assert.equal(s.sort, 'relevance')
  assert.equal(s.view, 'list')
  assert.equal(s.limit, SEARCH_UI_DEFAULT_LIMIT)
  assert.equal(s.scrollTop, 0)

  patchSearchUiState({ limit: 9999, scrollTop: 12.7 })
  assert.equal(getSearchUiState().limit, 720)
  assert.equal(getSearchUiState().scrollTop, 13)
})

check('reset 回到默认口径', () => {
  patchSearchUiState({ text: 'x', view: 'list' })
  resetSearchUiState()
  const s = getSearchUiState()
  assert.equal(s.text, '')
  assert.equal(s.view, 'list')
})

console.log('searchIndexCache stale:')
check('7 天内不算过期，超过 7 天/缺时间算过期', () => {
  const now = 1_700_000_000_000
  assert.equal(isSearchIndexStale(now - 6 * 24 * 60 * 60 * 1000, now), false)
  assert.equal(isSearchIndexStale(now - SEARCH_INDEX_STALE_MS, now), false)
  assert.equal(isSearchIndexStale(now - SEARCH_INDEX_STALE_MS - 1, now), true)
  assert.equal(isSearchIndexStale(0, now), true)
  assert.equal(isSearchIndexStale(null, now), true)
})
check('过期天数文案至少 1 天', () => {
  const now = 1_700_000_000_000
  assert.equal(searchIndexAgeDays(now - 7 * 24 * 60 * 60 * 1000, now), 7)
  assert.equal(searchIndexAgeDays(now - 60 * 60 * 1000, now), 1)
  assert.equal(searchIndexAgeDays(0, now), 0)
})

console.log(`\n${passed} passed`)
