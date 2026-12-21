// ═════════════════════════════════════════════════════════════════
// pageHelp.mjs — 「当前页面操作指南」的内容表（纯数据）
//
// 指南不是纯文字说明：PageHelpOverlay 会在页面上找到一组 data-help-target
// 元素，挖空蒙版、圈出交互点，再用引导线把这些点连到右侧讲解卡。
// 因此这里每条 item 只需要给出「找哪个元素」和「讲什么」，布局由组件算。
//
// target 用 CSS 选择器；元素可能因为数据未加载 / 详情栏收起而不存在，
// 组件会跳过找不到的目标（不会因为缺一个目标就整页打不开）。
// ═════════════════════════════════════════════════════════════════

/** 每个页面都适用的隐藏操作 */
export const COMMON_HELP_ITEMS = [
  {
    id: 'global-search',
    target: '[data-help-target="sidebar-logo"]',
    title: '左上角图标 = 全局搜索',
    text: '在任意界面点击银月终端图标，唤出 Spotlight 式全局搜索：角色故事、书卷正文、地图标点、小程序都能搜。',
  },
  {
    id: 'quick-wheel',
    target: '[data-help-target="sidebar-settings"]',
    title: '悬停「设置」= 快捷轮盘',
    text: '鼠标移到侧栏「设置」上会展开快捷轮盘，帮助与快捷键速查都收在里面；离开后自动收起。',
  },
  {
    id: 'dock-peek',
    target: '[data-help-target="sidebar-terminal"]',
    title: '右键「终端」= 临时 Dock',
    text: '不离开当前页面：右键侧栏「终端」会临时唤出 Dock，点空白处即可收起；左键仍然是进入终端。',
  },
  {
    id: 'sidebar-collapse',
    target: '[data-help-target="sidebar-collapse"]',
    title: '收起侧栏',
    text: '给画廊、阅读器和长表格腾出横向空间；收起状态会被记住，下次打开仍是收起的。',
  },
]

const SPLIT_ITEMS = [
  {
    id: 'split-list',
    target: '[data-help-target="split-list"]',
    // 列表栏本身是一整块高容器，圈太大既挡视线又让说明卡没地方放；
    // 取左上角一块有代表性的区域即可。
    maxW: 320,
    maxH: 220,
    title: '列表里的右键菜单',
    text: '在卡片或行上点右键：不同板块会给出练度分析、分享卡片、编辑、删除等快捷操作。',
  },
  {
    id: 'split-resizer',
    target: '[data-help-target="split-resizer"]',
    title: '拖拽分隔条调宽',
    text: '拖动中间分隔条可调整左右栏宽度，双击恢复自动宽度；分隔条聚焦后按 Esc 也能收起详情栏。',
  },
  {
    id: 'split-detail',
    target: '[data-help-target="split-collapse"], [data-help-target="split-expand"]',
    title: '收起 / 展开详情栏',
    text: '详情栏标题右侧的收起按钮会把它收成右缘一条窄导轨；再点导轨就能展开。',
  },
  {
    id: 'page-search',
    target: '[data-help-target="page-search"]',
    title: '按 / 聚焦页面搜索',
    text: '直接按键盘 / 会把光标放进当前页面的搜索框，不用先点一下输入框。',
  },
  {
    id: 'gallery-zoom',
    target: '[data-help-target="gallery-size"]',
    title: 'Ctrl + 滚轮缩放卡片',
    text: '在画廊/装备视图里按住 Ctrl（macOS 用 ⌘）滚动滚轮即可缩放卡片；也可以点工具栏里的百分比按钮打开滑块面板，或用四档快捷档位。',
  },
]

// 数据 / 站点板块没有列表右键菜单，不要复用上面的 split-list 指引。
// 抽成可组合的片段后，各页面只挑自己真实存在的交互点。
const SPLIT_LAYOUT_ITEMS = SPLIT_ITEMS.filter(x => (
  x.id === 'split-resizer' || x.id === 'split-detail'
))
const PAGE_SEARCH_ITEM = SPLIT_ITEMS.find(x => x.id === 'page-search')
const GALLERY_ZOOM_ITEM = SPLIT_ITEMS.find(x => x.id === 'gallery-zoom')

const DATA_ITEMS = [
  {
    id: 'data-row-open',
    target: '[data-help-target="data-table"]',
    maxW: 360,
    maxH: 260,
    title: '点击条目打开详情',
    text: '在左侧数据表里点一行，右侧详情栏会打开该条目的正文、图片和表格；再点同一行可收起。要批量删除时，先打开上方的「多选模式」再勾选。',
  },
  {
    id: 'data-list-export',
    target: '[data-help-target="data-list-export"]',
    title: '导出数据列表',
    text: '左列上方的「导出列表」会把当前筛选结果导出为 XLSX（分类 / 标题 / 内容 / 标签 / 更新时间）。',
  },
  {
    id: 'data-table-export',
    target: '[data-help-target="data-export-all"], [data-help-target="data-export-one"]',
    title: '导出数据表格',
    text: '详情栏右上角的「导出表格」会把该条目的全部表格放进一个工作簿；每张表格标题栏右侧的下载按钮也可以只导出这一张。',
  },
  PAGE_SEARCH_ITEM,
  ...SPLIT_LAYOUT_ITEMS,
]

const WEBSITE_ITEMS = [
  {
    id: 'website-row-open',
    target: '[data-help-target="split-list"]',
    maxW: 360,
    maxH: 240,
    title: '点击条目查看详情',
    text: '在列表行或画廊卡片上单击，右侧详情栏会显示站点介绍和图片；表格视图里的地址可以直接用浏览器打开。',
  },
  PAGE_SEARCH_ITEM,
  GALLERY_ZOOM_ITEM,
  ...SPLIT_LAYOUT_ITEMS,
]


/**
 * 页面定义。match 从文件顶部按顺序匹配，因此更具体的详情页要放在列表页前面。
 * items 会追加在 COMMON_HELP_ITEMS 后面。
 */
export const PAGE_HELP = [
  {
    id: 'character-detail',
    match: /^\/characters\/[^/]+$/,
    title: '角色详情',
    items: [
      {
        id: 'character-story',
        target: '[data-help-target="character-story"]',
        title: '角色故事默认折叠',
        text: '点「角色故事」标题展开全部故事；点右侧「阅读」会召唤「阅览」小程序逐章展示（阅览里 F 切换滚动/翻页，J/K 前后翻页，Esc 回书架）。',
      },
      {
        id: 'character-birthday',
        target: '[data-help-target="character-birthday"]',
        title: '生日日历入口',
        text: '点生日日期会召唤「生日日历」小程序，并自动翻到该角色出生的月份；日历窗口会浮在当前页面上。',
      },
    ],
  },
  {
    id: 'characters',
    match: /^\/characters$/,
    title: '角色板块',
    items: [
      {
        id: 'character-card',
        target: '[data-help-target="character-card"]',
        title: '角色卡右键',
        text: '在角色卡上点右键，可直接打开练度分析、分享卡片、编辑角色或删除；表格视图的行同样支持右键。',
      },
      ...SPLIT_ITEMS.filter(x => x.id === 'page-search' || x.id === 'gallery-zoom'),
    ],
  },
  {
    id: 'split-pages',
    match: /^\/(weapons|artifacts|materials|foods|books)(\/|$)/,
    title: '列表 + 详情栏',
    items: SPLIT_ITEMS,
  },
  {
    id: 'data',
    match: /^\/data(\/|$)/,
    title: '数据板块',
    items: DATA_ITEMS,
  },
  {
    id: 'websites',
    match: /^\/websites(\/|$)/,
    title: '站点板块',
    items: WEBSITE_ITEMS,
  },
  {
    id: 'challenges',
    match: /^\/challenges$/,
    title: '挑战板块',
    items: [
      {
        id: 'page-search',
        target: '[data-help-target="page-search"]',
        title: '按 / 搜索挑战',
        text: '按 / 聚焦搜索，可搜版本、名称、BOSS 与详情文字；搜索结果里的「内容」命中会直接定位到右侧详情栏。',
      },
      {
        id: 'split-detail',
        target: '[data-help-target="split-detail"]',
        title: '幽境危战详情栏',
        text: '幽境危战默认收起右侧详情；点任意一期展开，分隔条可以拖宽，Esc 收起。',
      },
    ],
  },
  {
    id: 'enemies',
    match: /^\/enemies(\/|$)/,
    title: '敌情板块',
    items: [
      {
        id: 'page-search',
        target: '[data-help-target="page-search"]',
        title: '按 / 搜索敌情',
        text: '按 / 搜索敌人名称、称号、分类或机制说明；从摹忆中枢跳转过来时会自动定位到对应敌人。',
      },
      {
        id: 'enemy-source',
        target: '[data-help-target="enemy-source"]',
        title: '挑战出场筛选',
        text: '按深境螺旋 / 幻想真境剧诗 / 幽境危战筛选曾在挑战中出场的敌人，切回「全部敌人」查看完整大世界档案。',
      },
      {
        id: 'enemy-view',
        target: '[data-help-target="enemy-view"]',
        title: '切换列表视图',
        text: '网格视图一屏约 80 只敌人，紧凑列表一屏约 20 行，卡片视图保留立绘与出场标签；选择会记住。',
      },
      {
        id: 'enemy-detail',
        target: '[data-help-target="enemy-detail"]',
        title: '敌情详情',
        text: '详情以该敌人的大世界常规属性为基准，下方另列挑战版本出场记录；有地图标点的敌人可直接在摹忆中枢定位。',
      },
      {
        id: 'enemy-edit',
        target: '[data-help-target="enemy-edit"]',
        title: '手动编辑敌情',
        text: '可以修改显示名称、称号、分类、简介、生命/攻击系数与基础抗性，并手动关联摹忆中枢标点；「恢复默认」会清除这些手动修改，但不会删除敌人。',
      },
    ],
  },
  {
    id: 'wishes',
    match: /^\/wishes$/,
    title: '祈愿板块',
    items: [
      {
        id: 'page-search',
        target: '[data-help-target="page-search"]',
        title: '按 / 搜索卡池',
        text: '按 / 搜索版本、角色、武器或卡池名；双击卡池可编辑，卡池右上角的分享按钮可导出分享卡。',
      },
      {
        id: 'wish-card',
        target: '[data-help-target="wish-card"]',
        title: '双击编辑 / 分享卡池',
        text: '双击任意一期卡池进入编辑；右上角分享按钮按当期卡池内容生成分享卡。',
      },
    ],
  },
  {
    id: 'terminal',
    match: /^\/terminal$/,
    title: '终端桌面',
    items: [
      {
        id: 'terminal-desktop',
        target: '[data-desktop-icon]',
        title: '桌面图标',
        text: '双击桌面图标打开小程序；右键可打开/收起；拖拽图标可以重新排布桌面。',
      },
      {
        id: 'dock-library',
        target: '[data-help-target="dock-library"]',
        title: '资源库 = 全部程序',
        text: 'Dock 上的资源库面板列出全部小程序；把图标拖到桌面就能创建自己的桌面入口。',
      },
      {
        id: 'dock-root',
        target: '[data-help-target="dock-root"]',
        title: 'Dock 栏',
        text: '单击图标打开/切回小程序，右键可关闭正在运行的程序；隐藏窗口会折叠回 Dock 图标。',
      },
    ],
  },
  {
    id: 'settings',
    match: /^\/settings$/,
    title: '设置',
    items: [
      {
        id: 'settings-modules',
        target: '[data-help-target="settings-modules"]',
        title: '设置模块侧栏',
        text: '通用 / 外观 / 颜色 / 版本 / 高级按 URL 的 module 参数切换；从全局搜索点「外观设置」这类结果会直接落到对应模块。',
      },
    ],
  },
  {
    id: 'changelog',
    match: /^\/changelog$/,
    title: '更新日志',
    items: [
      {
        id: 'page-search',
        target: '[data-help-target="page-search"]',
        title: '按 / 搜索版本记录',
        text: '按 / 聚焦搜索，支持按版本、角色、武器、圣遗物等关键词过滤更新日志。',
      },
      {
        id: 'changelog-series',
        target: '[data-help-target="changelog-series"]',
        title: '按地区分组的版本系列',
        text: '每个大版本对应一段主舞台地区：1.x 蒙德 · 璃月、2.x 稻妻、3.x 须弥、4.x 枫丹、5.x 纳塔、6.x 挪德卡莱、7.x 至冬；胶囊上的圆点颜色、版本卡顶部色条与右侧时间轴同源，点击胶囊跳到该地区的版本记录。',
      },
      {
        id: 'changelog-nav',
        target: '[data-help-target="changelog-nav"]',
        title: '右侧版本导航条',
        text: '更新日志很长时，右侧会浮出按版本排列的导航条；点击刻度或拖动滑块可以直接跳到对应版本。',
      },
    ],
  },
]

/** 根据当前 pathname 取「通用 + 本页」的指南条目 */
export function getPageHelp(pathname) {
  const path = String(pathname || '').split(/[?#]/)[0] || '/'
  const page = PAGE_HELP.find(p => p.match.test(path))
  const items = [
    ...COMMON_HELP_ITEMS.map(item => ({ ...item, scope: 'common' })),
    ...(page?.items || []).map(item => ({ ...item, scope: 'page' })),
  ]
  // 同一 id 只保留一次（页面想覆盖通用项时，后出现的优先 —— 这里简单去重）
  const seen = new Set()
  const unique = []
  for (let i = items.length - 1; i >= 0; i--) {
    if (seen.has(items[i].id)) continue
    seen.add(items[i].id)
    unique.push(items[i])
  }
  return {
    id: page?.id || 'fallback',
    title: page?.title || '当前页面',
    items: unique.reverse(),
  }
}
