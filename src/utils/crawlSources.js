/**
 * 爬取源注册表
 *
 * 数据库里的角色 / 武器 / 圣遗物 / 食物 / 书籍 / 祈愿 / 旅记 / 智慧宫等模块
 * 分别来自不同的资源站。这里集中维护「入口上显示什么」与「tooltip 里解释什么」，
 * 避免再出现 CrawlerPanel 把 gi.nanoka.cc 写死、食物/书籍/祈愿却复用了同一块
 * 页脚的情况。
 *
 * 新增爬虫时：先在 CRAWL_SOURCES 里补一项，再把 id 传给 <CrawlSourceBadge />。
 */
export const CRAWL_SOURCES = {
  nanoka: {
    label: 'nanoka',
    host: 'static.nanoka.cc · gi.nanoka.cc',
    url: 'https://gi.nanoka.cc',
    note: '角色、武器、圣遗物、食物、挑战与技能倍率',
  },
  alioth: {
    label: '玉璃',
    host: 'alioth.wiki · json.alioth.wiki',
    url: 'https://alioth.wiki/',
    note: '正式服角色 / 武器 / 圣遗物 / 敌人 / 挑战目录与故事补充',
  },
  biligame: {
    label: 'bilibili wiki',
    host: 'wiki.biligame.com/ys',
    url: 'https://wiki.biligame.com/ys',
    note: '食物配方、书籍目录、往期祈愿、角色语音文本、北陆图书馆',
  },
  mihoyoWiki: {
    label: '米游社观测枢',
    host: 'api-static.mihoyo.com · act-api-takumi-static.mihoyo.com',
    url: 'https://baike.mihoyo.com/ys/obc/',
    note: '食物兜底、书籍正文与作者、角色语音音频',
  },
  hoyolabWiki: {
    label: 'HoYoLAB wiki',
    host: 'sg-wiki-api.hoyolab.com',
    url: 'https://wiki.hoyolab.com',
    note: '书籍封面原图',
  },
  yatta: {
    label: 'yatta',
    host: 'gi.yatta.moe',
    url: 'https://gi.yatta.moe/chs/archive/quest',
    note: '旅记目录与任务正文',
  },
  gitlab: {
    label: 'GitLab',
    host: 'gitlab.com/Dimbreath/AnimeGameData',
    url: 'https://gitlab.com/Dimbreath/AnimeGameData',
    note: '武器 / 圣遗物故事文本',
  },
  lunaris: {
    label: 'Lunaris',
    host: 'api.lunaris.moe',
    url: 'https://api.lunaris.moe',
    note: '武器抽卡图与图标兜底',
  },
  makotowu: {
    label: '日月全事',
    host: 'genshinlore.makotowu.cn',
    url: 'https://genshinlore.makotowu.cn',
    note: '智慧宫词条与日月全事原文',
  },
  mihoyoRecord: {
    label: '米游社',
    host: 'api-takumi-record.mihoyo.com',
    url: 'https://webstatic.mihoyo.com/app/community-game-records/',
    note: '世界树实时便笺、探索与深渊数据',
  },
  mihoyoGacha: {
    label: '米哈游祈愿记录',
    host: 'public-operation-hk4e.mihoyo.com · api-takumi.mihoyo.com',
    url: 'https://public-operation-hk4e.mihoyo.com',
    note: '祈愿记录拉取与米哈游账号登录',
  },
  jsdelivr: {
    label: 'jsDelivr · GitHub',
    host: 'cdn.jsdelivr.net/gh/ParteaDream/images-*',
    url: 'https://github.com/ParteaDream',
    note: '完整图包 CDN 下载',
  },
  bundledSeed: {
    label: '内置种子',
    host: '随应用安装包',
    url: '',
    note: '基准库 seed.sql（由各爬虫离线生成，不是实时抓取）',
  },
  goodscanner: {
    label: 'GOODScanner',
    host: 'github.com/Anyrainel/GOODScanner',
    url: 'https://github.com/Anyrainel/GOODScanner/releases',
    note: 'GOOD 抓包工具的本体更新（不是数据内容）',
  },
  amosData: {
    label: 'CoCoGoat · amos-data',
    host: 'github.com/YuehaiTeam/amos-data',
    url: 'https://github.com/YuehaiTeam/amos-data',
    note: '世界树成就目录的生成数据源',
  },
}

/** 把单个 id、id 数组或直接传入的来源对象统一成来源对象数组 */
export function resolveCrawlSources(sources) {
  if (!sources) return []
  const list = Array.isArray(sources) ? sources : [sources]
  return list
    .map(item => (typeof item === 'string' ? CRAWL_SOURCES[item] : item))
    .filter(Boolean)
}

/** 用「A · B」拼出简短来源名，供按钮 title / 纯文本提示复用 */
export function crawlSourceLabel(sources) {
  return resolveCrawlSources(sources).map(item => item.label).join(' · ')
}

/** 单个来源的多行说明（名称 / 域名 / 用途），供 title 属性使用 */
export function crawlSourceEntryTitle(item) {
  if (!item) return ''
  return [item.label, item.host, item.note].filter(Boolean).join('\n')
}

/** 多行来源说明，供 title 属性使用 */
export function crawlSourceTitle(sources) {
  return resolveCrawlSources(sources)
    .map(item => crawlSourceEntryTitle(item))
    .join('\n\n')
}
