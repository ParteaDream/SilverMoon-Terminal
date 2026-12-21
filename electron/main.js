const { app, BrowserWindow, ipcMain, dialog, Menu, nativeImage, session, protocol, net, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const crypto = require('crypto');
const url = require('url');
const { autoUpdater } = require('electron-updater');
const { shell } = require('electron');
const { getDownloadManager, PACK_DOWNLOAD_URLS, GITHUB_ARCHIVE_URLS, loadState, resolveJsDelivrVersion, generateManifestForDir } = require('./download-manager');
const { validateAiQuery, capQueryRows } = require('./ai-sql');
const { streamChat, chatOnce } = require('./ai-client');
const { trimContext } = require('./ai-context');
const { rendererThumbnail, warmRendererThumbnail, destroyRendererThumbnailWorker } = require('./image-thumb-worker');
const { getXigouManager, peekXigouManager } = require('./xigou-manager');
const imageSource = require('./image-source');
const voiceDownloads = require('./voice-download.cjs');
const voiceAudioOnline = require('./character-voice-audio.cjs');
const auxSources = require('./aux-sources.cjs');
const { buildCookieFromStoken, composeCookie, parseCookieString, refreshSessionCookie } = require('./miyoushe-auth');
const {
  setAuthConfigCache,
  refreshAuthConfig,
  getAppVersion: getMihoyoAppVersion,
  getPreferredProfile,
  getAuthProfiles,
  getHypVersions,
} = require('./miyoushe-version');
const { createAchievementStore } = require('./achievements-store');

// 析构万理的贴图协议必须注册为「特权 scheme」，否则渲染进程无法用 fetch() 读取
// （<img src> 可以，但 fetch/canvas 不行，会导致预览组件无法做像素级检查）。
//
// 注意：这里刻意**不开** standard:true —— 一旦开启，URL 中 // 之后的部分会被当作
// host 解析并强制小写，而 macOS 文件系统大小写敏感，路径会被破坏。
// 本协议用 xigou-media://<encodeURIComponent(绝对路径)> 的形式承载路径。
protocol.registerSchemesAsPrivileged([
  { scheme: 'xigou-media', privileges: { supportFetchAPI: true, stream: true, bypassCSP: true } },
  // 角色语音离线文件：URL 里只带相对路径，主进程按 user_images/voice 做包含性校验。
  // 同样不能开 standard，否则相对路径会被拆成 host/path。
  { scheme: 'voice-media', privileges: { supportFetchAPI: true, stream: true, bypassCSP: true } },
]);

// ── 数据库引擎: sql.js (纯 JS, 无原生模块) ──
const initSqlJs = require('sql.js');
let SQL = null; // await initSqlJs() 后赋值

async function ensureSql() {
  if (SQL) return SQL;
  SQL = await initSqlJs();
  console.log('[main] sql.js ready');
  return SQL;
}

let mainWindow;
let db = null;
let userDb = null;          // 用户数据库（非开发者模式下的修改保存于此）
let devMode = false;        // 开发者模式状态（后端同步）
let dualDbMode = true;      // 双数据库模式（默认开启，关闭后只读/写基准库）
let dbDir = null;

const isDev = !app.isPackaged;

// ── 北京时间工具 ──
function beijingISO() {
  const now = new Date();
  // 转换为北京时间 (UTC+8)
  const bj = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  return bj.toISOString().replace(/[:.]/g, '-').slice(0, 19);
}
function beijingDateStr() {
  const now = new Date();
  const bj = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  return bj.toISOString().split('T')[0];
}

/**
 * 原子写文件：先写同目录临时文件并 fsync，再 rename 覆盖目标。
 * 进程崩溃 / 断电时，目标文件要么是旧版本，要么是新版本，不会留下写了一半的数据库。
 * 注意：临时文件必须和目标在同一目录，跨文件系统 rename 不是原子操作。
 */
function atomicWriteFileSync(filePath, data) {
  const dir = path.dirname(filePath);
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`);
  let fd = null;
  try {
    fd = fs.openSync(tmp, 'wx');
    fs.writeFileSync(fd, data);
    try { fs.fsyncSync(fd); } catch (_) {}
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tmp, filePath);
    // rename 本身原子，但目录项落盘才真正持久；Windows 打开目录会失败，忽略即可。
    try {
      const dirFd = fs.openSync(dir, 'r');
      try { fs.fsyncSync(dirFd); } catch (_) {}
      fs.closeSync(dirFd);
    } catch (_) {}
  } catch (e) {
    try { if (fd !== null) fs.closeSync(fd); } catch (_) {}
    try { fs.unlinkSync(tmp); } catch (_) {}
    throw e;
  }
}

/**
 * 崩溃 / 渲染错误日志：userData/logs/crash.log。
 * 主进程或渲染进程出错时不一定还有界面可用，所以只做 append + 简单轮转，
 * 保证用户至少能拿到一份可以复制给开发者的文本。
 */
function appendCrashLog(kind, detail) {
  try {
    const dir = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'crash.log');
    try {
      if (fs.statSync(file).size > 2 * 1024 * 1024) fs.renameSync(file, `${file}.1`);
    } catch (_) { /* 文件还不存在 */ }
    let body;
    if (typeof detail === 'string') body = detail;
    else {
      try { body = JSON.stringify(detail, null, 2); }
      catch (_) { body = String(detail); }
    }
    body = String(body).slice(0, 20000);
    fs.appendFileSync(
      file,
      `\n[${new Date().toISOString()}] [${kind}] pid=${process.pid}\n${body}\n`,
      'utf8',
    );
    console.error(`[crash:${kind}] ${body.slice(0, 800)}`);
  } catch (e) {
    console.error('[crash-log] 写入失败:', e.message);
  }
}

function relaunchSafeMode() {
  try {
    const args = process.argv.slice(1).filter((a) => a !== '--safe-mode');
    args.push('--safe-mode');
    app.relaunch({ args });
    app.exit(0);
  } catch (e) {
    appendCrashLog('relaunch-safe-mode-failed', e.stack || String(e));
  }
}

const DATA_VERSION = '6.7.0';
let appQuitting = false;
app.on('before-quit', () => { appQuitting = true; });

// 武器名称判定规则（占位名 / 名称归一化），与维护脚本 scripts/fix-weapon-names.mjs 共用
const { isPlaceholderName, findWeaponEntry } = require('./weapon-names.cjs');
// 角色上线日期校正规则（nanoka 的游戏数据日期 ≠ 国服开池日），与数据修复脚本共用
const { collectBannerStartDates, normalizeReleaseDate, isCorrected, describeAction } = require('./release-date.cjs');
const { parseOutfits } = require('./character-outfit.cjs');
// 书籍爬虫的解析/配对/清洗规则（两站数据 → 可落库结构），见 electron/book-crawl.cjs
const bookCrawl = require('./book-crawl.cjs');
// 敌情档案的解析/分类规则（alioth + 地图标点），见 electron/enemy-crawl.cjs
const enemyCrawl = require('./enemy-crawl.cjs');
// 北陆图书馆 / 角色语音：wiki 文本的解析与清洗（纯逻辑模块，可 node 单测）
const northlandCrawl = require('./northland-crawl.cjs');
const wisehallCrawl = require('./wisehall-crawl.cjs');
const characterVoiceCrawl = require('./character-voice-crawl.cjs');
// 旅记：gi.yatta.moe 任务档案的目录 / 正文解析（纯逻辑模块，可 node 单测）
const questCrawl = require('./quest-crawl.cjs');
const questContentSearch = require('./quest-content-search.cjs');

// 从 seed.sql 文件中读取数据版本
function readSeedVersion() {
  const searchDirs = [
    path.join(process.resourcesPath || '', 'app.asar.unpacked', 'electron'),
    path.join(__dirname, '..', 'electron'),
    path.join(__dirname),
  ];
  for (const d of searchDirs) {
    const fp = path.join(d, 'seed.sql');
    if (!fs.existsSync(fp)) continue;
    try {
      // 只读取头部若干行（避免加载整个大文件）
      const head = fs.readFileSync(fp, { encoding: 'utf-8' }).split('\n').slice(0, 10);
      for (const line of head) {
        const m = line.match(/^--\s*数据版本:\s*(.+)/);
        if (m) return m[1].trim();
      }
    } catch (_) {}
  }
  return DATA_VERSION; // 回退
}

// ── 路径工具 ──
const BASE_DB_PREFIX = 'silvermoon_terminal';
const DEFAULT_BASE_DB = 'silvermoon_terminal.db';
let activeBaseDb = DEFAULT_BASE_DB;

function getDbPath(dir) { return path.join(dir, activeBaseDb); }

// ── 基准库识别 ──
// 判断文件名是否为可识别的基准库（silvermoon_terminal*.db，排除 user.db 和备份文件）
function isBaselineDb(filename) {
  if (!filename || typeof filename !== 'string') return false;
  if (!filename.startsWith(BASE_DB_PREFIX)) return false;
  if (!filename.endsWith('.db')) return false;
  // 排除 user.db（虽然不以 silvermoon_terminal 开头，但保险起见）
  if (filename === 'user.db') return false;
  // 排除备份文件（包含 _backup_ 或位于 backups 目录的相对路径）
  if (filename.includes('_backup_')) return false;
  return true;
}

// 从基准库文件名中提取版本号，如 silvermoon_terminal-v6.7.0.db → "6.7.0"
// silvermoon_terminal.db → null（无版本号，视为默认/最高优先级）
function parseBaseDbVersion(filename) {
  // 匹配 silvermoon_terminal-v<version>.db
  const match = filename.match(/^silvermoon_terminal-v(.+)\.db$/);
  if (match) return match[1];
  // 精确匹配 silvermoon_terminal.db — 无版本号
  if (filename === 'silvermoon_terminal.db') return null;
  return undefined; // 无法识别
}

// 比较两个版本号字符串（如 "6.7.0" vs "6.8.0"），支持带标签的版本号（如 "7.0.1-pre"）
// 返回 >0 / <0 / 0
function compareVersions(a, b) {
  // 分割版本基数和标签，如 "7.0.1-pre" → { base: "7.0.1", tag: "pre" }
  function parse(v) {
    const idx = v.indexOf('-');
    if (idx >= 0) return { base: v.slice(0, idx), tag: v.slice(idx + 1) };
    return { base: v, tag: null };
  }
  const pa = parse(a);
  const pb = parse(b);
  const paParts = pa.base.split('.').map(Number);
  const pbParts = pb.base.split('.').map(Number);
  const len = Math.max(paParts.length, pbParts.length);
  for (let i = 0; i < len; i++) {
    const va = paParts[i] || 0;
    const vb = pbParts[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  // 基数相同：有标签的排前面（pre-release 先于正式版），标签按字母序
  if (pa.tag !== null && pb.tag === null) return -1;
  if (pa.tag === null && pb.tag !== null) return 1;
  if (pa.tag !== null && pb.tag !== null) {
    if (pa.tag < pb.tag) return -1;
    if (pa.tag > pb.tag) return 1;
  }
  return 0;
}

// 扫描目录下所有可识别的基准库文件
function listBaselineDbs(dir) {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  return entries
    .filter(e => e.isFile() && isBaselineDb(e.name))
    .map(e => {
      const version = parseBaseDbVersion(e.name);
      return {
        filename: e.name,
        path: path.join(dir, e.name),
        version: version,          // null = 默认无版本, "6.7.0" = 版本号, undefined = 无法识别
        size: e.isFile() ? fs.statSync(path.join(dir, e.name)).size : 0,
      };
    })
    .sort((a, b) => {
      // 默认无版本排最前，其余按版本降序
      if (a.version === null && b.version === null) return 0;
      if (a.version === null) return -1;
      if (b.version === null) return 1;
      if (a.version === undefined && b.version === undefined) return 0;
      if (a.version === undefined) return 1;
      if (b.version === undefined) return -1;
      return -compareVersions(a.version, b.version); // 降序
    });
}

// 选择启动时最佳基准库：优先 silvermoon_terminal.db，否则选版本号最新的
function resolveBestBaselineDb(dir) {
  const dbs = listBaselineDbs(dir);
  if (dbs.length === 0) return DEFAULT_BASE_DB; // 没有基准库，返回默认名（待创建）
  // 优先使用无版本号的 silvermoon_terminal.db
  const defaultDb = dbs.find(d => d.version === null);
  if (defaultDb) return defaultDb.filename;
  // 否则使用版本号最新的（listBaselineDbs 已按版本降序排列，第一个即最新）
  return dbs[0].filename;
}
// ── 图片包识别 ──
// 优先级: "images-版本号-类型" > "images" > 最大文件夹
// 类型优先级: Extreme > Medium > Lite

const IMAGE_TYPE_PRIORITY = { 'extreme': 3, 'medium': 2, 'lite': 1 };
const OFFICIAL_PACK_TYPES = ['extreme', 'medium', 'lite'];

// 图片包大小缓存（避免重复扫描）
const _packSizeCache = new Map();

function findImagePacks(dir) {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  return entries
    .filter(e => {
      if (!e.isDirectory()) return false;
      const name = e.name.toLowerCase();
      if (name === 'user_images' || name === '.thumb') return false;
      return name.includes('images');
    })
    .map(e => ({
      name: e.name,
      path: path.join(dir, e.name),
    }));
}

function getFolderSize(folderPath) {
  // 使用缓存
  if (_packSizeCache.has(folderPath)) return _packSizeCache.get(folderPath);
  try {
    let total = 0;
    const items = fs.readdirSync(folderPath, { withFileTypes: true });
    for (const item of items) {
      const fullPath = path.join(folderPath, item.name);
      if (item.isFile()) {
        try { total += fs.statSync(fullPath).size; } catch (_) {}
      } else if (item.isDirectory()) {
        total += getFolderSize(fullPath);
      }
    }
    _packSizeCache.set(folderPath, total);
    return total;
  } catch (_) { return 0; }
}

function clearSizeCache() { _packSizeCache.clear(); }

// ── 图片路径解析（按文件名匹配，忽略扩展名，递归搜索子目录，同名取最大）──
let _imagePathCache = null; // Map<imagesDir, Map<baseName, { path, size }>>

function clearImagePathCache() {
  _imagePathCache = null;
}

// 语音离线文件也放在 user_images 下，图片索引必须跳过它们，避免把 mp3
// 当成同名图片、或让几千个音频拖慢图库扫描。
const NON_IMAGE_MEDIA_EXTENSIONS = new Set(['.mp3', '.m4a', '.aac', '.ogg', '.wav', '.flac', '.webm']);

function buildImagePathCache(imagesDir) {
  if (_imagePathCache && _imagePathCache.has(imagesDir)) return _imagePathCache.get(imagesDir);

  const map = new Map(); // baseName → { path, size }
  function walk(dir) {
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isSymbolicLink()) continue;
        if (entry.name.toLowerCase() === 'thumbs.db' || entry.name.toLowerCase() === 'desktop.ini') continue;
        if (entry.isDirectory()) {
          walk(fullPath);
        } else if (entry.isFile()) {
          const ext = path.extname(entry.name);
          if (NON_IMAGE_MEDIA_EXTENSIONS.has(ext.toLowerCase())) continue;
          const base = path.basename(entry.name, ext);
          try {
            const stat = fs.statSync(fullPath);
            const existing = map.get(base);
            if (!existing || stat.size > existing.size) {
              map.set(base, { path: fullPath, size: stat.size });
            }
          } catch (_) {}
        }
      }
    } catch (_) {}
  }
  walk(imagesDir);

  if (!_imagePathCache) _imagePathCache = new Map();
  _imagePathCache.set(imagesDir, map);
  return map;
}

/**
 * 根据存储的图片名（可能带扩展名）在图包中递归定位实际文件
 * - 去除扩展名后按文件名匹配
 * - 递归搜索整个图包目录（含所有子文件夹）
 * - 同名文件取体积最大的
 * @returns {string|null} 完整路径或 null
 */
function resolveImagePath(imagesDir, storedName) {
  if (!storedName) return null;
  const ext = path.extname(storedName);
  const baseName = ext ? path.basename(storedName, ext) : storedName;
  const cache = buildImagePathCache(imagesDir);
  const entry = cache.get(baseName);
  return entry ? entry.path : null;
}
// ── 旅记图标：优先复用图包里的既有资源（ItemIcon / Weapon-Icon 等），
// 缺失的章节图标与奖励图标落到 <图包>/Quest，避免把图片塞进 public 随包发布。
const QUEST_ASSET_REFERER = 'https://gi.yatta.moe/chs/archive/quest'
const QUEST_ASSET_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'

function invalidateImagePathCache(imagesDir) {
  if (_imagePathCache) _imagePathCache.delete(imagesDir)
}

async function downloadQuestIcon(imagesDir, icon, kind) {
  if (!icon || !/^UI_[A-Za-z0-9_]+$/.test(icon)) return 'invalid'
  if (resolveImagePath(imagesDir, icon)) return 'exists'
  const destDir = path.join(imagesDir, 'Quest')
  const dest = path.join(destDir, `${icon}.png`)
  if (fs.existsSync(dest) && fs.statSync(dest).size > 800) return 'exists'
  const url = kind === 'chapter'
    ? `https://gi.yatta.moe/assets/UI/chapter/${icon}.png`
    : `https://gi.yatta.moe/assets/UI/${icon}.png`
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await net.fetch(url, { headers: { Referer: QUEST_ASSET_REFERER, 'User-Agent': QUEST_ASSET_UA } })
      if (res.status === 404) return 'missing'
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const buffer = Buffer.from(await res.arrayBuffer())
      if (buffer.length < 800) return 'missing'
      fs.mkdirSync(destDir, { recursive: true })
      fs.writeFileSync(dest, buffer)
      invalidateImagePathCache(imagesDir)
      return 'saved'
    } catch (e) {
      if (attempt === 3) return 'failed'
      await new Promise(r => setTimeout(r, 600 * attempt))
    }
  }
  return 'failed'
}

async function ensureQuestImages({ chapterIcons = [], rewardIcons = [] } = {}) {
  if (!dbDir) return { saved: 0, exists: 0, missing: 0, failed: 0, invalid: 0 }
  const imagesDir = getImagesDir(dbDir)
  const jobs = []
  const seen = new Set()
  for (const icon of chapterIcons) {
    if (icon && !seen.has(`c:${icon}`)) { seen.add(`c:${icon}`); jobs.push({ icon, kind: 'chapter' }) }
  }
  for (const icon of rewardIcons) {
    if (icon && !seen.has(`r:${icon}`)) { seen.add(`r:${icon}`); jobs.push({ icon, kind: 'reward' }) }
  }
  const stats = { saved: 0, exists: 0, missing: 0, failed: 0, invalid: 0 }
  let cursor = 0
  const worker = async () => {
    while (cursor < jobs.length) {
      const job = jobs[cursor]
      cursor += 1
      const result = await downloadQuestIcon(imagesDir, job.icon, job.kind)
      stats[result] = (stats[result] || 0) + 1
      await new Promise(r => setTimeout(r, 180))
    }
  }
  await Promise.all(Array.from({ length: 3 }, worker))
  return stats
}

function parseOfficialPackName(name) {
  const m = name.match(/^images-(extreme|medium|lite)$/i);
  return m ? m[1].toLowerCase() : null;
}

// 解析图片包名称格式（官方包 images-{type} 优先级最高）
function parseImagePackName(name) {
  const official = parseOfficialPackName(name);
  if (official) return { version: [9999], type: official };
  const match = name.match(/^images-(.+)-(extreme|medium|lite)$/i);
  if (!match) return null;
  const versionStr = match[1];
  const type = match[2].toLowerCase();
  const versionParts = versionStr.split('.').map(Number);
  if (versionParts.some(v => isNaN(v))) return null;
  return { version: versionParts, type };
}

function selectBestImagePack(packs) {
  if (packs.length === 0) return null;

  // Tier 1: "images-版本号-类型" 格式 — 版本号越新越优先，版本相同看类型
  const tier1 = packs.filter(p => parseImagePackName(p.name) !== null);
  if (tier1.length > 0) {
    tier1.sort((a, b) => {
      const pa = parseImagePackName(a.name);
      const pb = parseImagePackName(b.name);
      const maxLen = Math.max(pa.version.length, pb.version.length);
      for (let i = 0; i < maxLen; i++) {
        const va = pa.version[i] || 0;
        const vb = pb.version[i] || 0;
        if (va !== vb) return vb - va;
      }
      return IMAGE_TYPE_PRIORITY[pb.type] - IMAGE_TYPE_PRIORITY[pa.type];
    });
    return tier1[0];
  }

  // Tier 2: 精确名称 "images"
  const tier2 = packs.find(p => p.name.toLowerCase() === 'images');
  if (tier2) return tier2;

  // Tier 3: 最大的文件夹（按文件数量快速比较，数量相同时按字节大小精细比较）
  const withSizes = packs.map(p => ({ ...p, size: getFolderSize(p.path) }));
  withSizes.sort((a, b) => b.size - a.size);
  return withSizes[0];
}

function getImagesDir(dir) {
  // 检查用户配置中是否手动选择了图包
  let manualSelection = null;
  const userCfgPath = path.join(dir, 'user.json');
  if (fs.existsSync(userCfgPath)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(userCfgPath, 'utf-8'));
      manualSelection = cfg?.activeImagePack;
    } catch (_) {}
  }

  const packs = findImagePacks(dir);

  if (manualSelection && packs.some(p => p.name === manualSelection)) {
    const selectedPath = path.join(dir, manualSelection);
    if (!fs.existsSync(selectedPath)) fs.mkdirSync(selectedPath, { recursive: true });
    return selectedPath;
  }

  const best = selectBestImagePack(packs);
  if (best) {
    if (!fs.existsSync(best.path)) fs.mkdirSync(best.path, { recursive: true });
    return best.path;
  }

  // 无可用图包，返回 dbDir 本身
  return dir;
}

// ── 内置资源目录（开发模式 public/ 优先，生产模式 dist/ 兜底）──
function getBuiltinAssetDirs() {
  return [
    path.join(__dirname, '..', 'public'),
    path.join(__dirname, '..', 'dist'),
    path.join(process.resourcesPath || '', 'dist'),
  ];
}

function getActiveImagePackName(dir) {
  // 返回当前 active 的图包名称（相对于 dbDir 的文件夹名）
  let manualSelection = null;
  const userCfgPath = path.join(dir, 'user.json');
  if (fs.existsSync(userCfgPath)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(userCfgPath, 'utf-8'));
      manualSelection = cfg?.activeImagePack;
    } catch (_) {}
  }

  const packs = findImagePacks(dir);
  if (manualSelection && packs.some(p => p.name === manualSelection)) {
    return manualSelection;
  }

  const best = selectBestImagePack(packs);
  return best ? best.name : null;
}

function getUserImagesDir(dir) {
  const imgDir = path.join(dir, 'user_images');
  if (!fs.existsSync(imgDir)) fs.mkdirSync(imgDir, { recursive: true });
  return imgDir;
}

// ── 阅览：书本文件都放在 user_images 内（导入的落到 reader/ 子目录）──
const READER_DOC_EXTS = new Set(['.epub', '.pdf', '.txt', '.md', '.markdown']);
const READER_DOC_DIR = 'reader';

function getReaderDocDir() {
  if (!dbDir) throw new Error('数据库未初始化');
  const dir = path.join(getUserImagesDir(dbDir), READER_DOC_DIR);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function isReaderDocExt(file) {
  return READER_DOC_EXTS.has(path.extname(String(file || '')).toLowerCase());
}

/** 解析 user_images 内的相对路径；只允许文档扩展名，且不能越出 user_images。 */
function resolveReaderDoc(relPath) {
  if (!dbDir) throw new Error('数据库未初始化');
  const root = getUserImagesDir(dbDir);
  const rel = String(relPath || '').replace(/\\/g, '/');
  if (!rel || rel.includes('\0')) throw new Error('文件名无效');
  const abs = path.resolve(root, rel);
  if (abs !== root && !abs.startsWith(root + path.sep)) throw new Error('文件不在 user_images 内');
  if (!isReaderDocExt(abs)) throw new Error('不支持的文档格式');
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new Error('文件不存在');
  // 防止符号链接把读取范围带到 user_images 外
  const realRoot = fs.realpathSync(root);
  const realAbs = fs.realpathSync(abs);
  if (realAbs !== realRoot && !realAbs.startsWith(realRoot + path.sep)) throw new Error('文件不在 user_images 内');
  return {
    root,
    abs,
    rel: path.relative(root, abs).split(path.sep).join('/'),
    ext: path.extname(abs).toLowerCase(),
    size: fs.statSync(abs).size,
    mtimeMs: fs.statSync(abs).mtimeMs,
  };
}

/** 递归扫描 user_images 里的文档；跳过 voice 子目录、隐藏文件与符号链接。 */
function listReaderDocs() {
  const root = getUserImagesDir(dbDir);
  const out = [];
  const walk = (dir, depth) => {
    if (depth > 2) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      if (depth === 0 && entry.name === 'voice') continue;
      const fp = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) { walk(fp, depth + 1); continue; }
      if (!entry.isFile() || !isReaderDocExt(entry.name)) continue;
      let stat;
      try { stat = fs.statSync(fp); } catch (_) { continue; }
      out.push({
        name: path.relative(root, fp).split(path.sep).join('/'),
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        format: path.extname(entry.name).slice(1).toLowerCase(),
      });
    }
  };
  walk(root, 0);
  out.sort((a, b) => b.mtimeMs - a.mtimeMs || a.name.localeCompare(b.name, 'zh'));
  return out;
}

/** 同名文件去重：demo.epub → demo (2).epub */
function uniqueReaderDest(dir, filename) {
  const ext = path.extname(filename);
  const base = path.basename(filename, ext);
  let candidate = path.join(dir, filename);
  let n = 2;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${base} (${n})${ext}`);
    n += 1;
  }
  return candidate;
}

// 角色语音离线文件单独落 user_images/voice，避免和用户图库混在一起；
// 协议与下载 IPC 都必须使用同一个目录。
function getVoiceDownloadsDir() {
  if (!dbDir) throw new Error('数据库未初始化');
  return voiceDownloads.voiceRoot(getUserImagesDir(dbDir));
}

function getConfigPath() {
  return path.join(app.getPath('userData'), 'config.json');
}

function loadConfig() {
  const p = getConfigPath();
  if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf-8'));
  return null;
}

function saveConfig(dir) {
  const p = getConfigPath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  atomicWriteFileSync(p, JSON.stringify({ dbDir: dir, activeBaseDb }, null, 2));
}

// ── 用户信息文件（存放在数据库文件夹中，独立于数据库文件）──
function getUserConfigPath() {
  if (!dbDir) return null;
  return path.join(dbDir, 'user.json');
}

const AI_SECRET_ENC_PREFIX = 'safeStorage:v1:'

// AI 供应商的 API Key 不落明文：写盘前用系统安全存储加密，读回时再解密。
// safeStorage 在 Linux 无 keyring 等环境可能不可用，此时退回明文并留日志，避免直接丢失配置。
function protectAiSecrets(config) {
  if (!config || typeof config !== 'object') return config
  const providers = config.aiSettings && config.aiSettings.providers
  if (!providers || typeof providers !== 'object' || Array.isArray(providers)) return config
  const nextProviders = {}
  let changed = false
  for (const [id, bucket] of Object.entries(providers)) {
    if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) {
      nextProviders[id] = bucket
      continue
    }
    const next = { ...bucket }
    if (Object.prototype.hasOwnProperty.call(next, 'apiKey')) {
      const key = typeof next.apiKey === 'string' ? next.apiKey : ''
      delete next.apiKey
      delete next.apiKeyEnc
      if (key) {
        try {
          if (safeStorage.isEncryptionAvailable()) {
            next.apiKeyEnc = AI_SECRET_ENC_PREFIX + safeStorage.encryptString(key).toString('base64')
            changed = true
          } else {
            next.apiKey = key
          }
        } catch (e) {
          console.warn('[ai-secrets] encrypt failed:', e.message)
          next.apiKey = key
        }
      } else {
        changed = true
      }
    }
    nextProviders[id] = next
  }
  if (!changed) return config
  return { ...config, aiSettings: { ...config.aiSettings, providers: nextProviders } }
}

function revealAiSecrets(config) {
  if (!config || typeof config !== 'object') return config
  const providers = config.aiSettings && config.aiSettings.providers
  if (!providers || typeof providers !== 'object' || Array.isArray(providers)) return config
  const nextProviders = {}
  let changed = false
  for (const [id, bucket] of Object.entries(providers)) {
    if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) {
      nextProviders[id] = bucket
      continue
    }
    const next = { ...bucket }
    if (typeof next.apiKeyEnc === 'string' && next.apiKeyEnc.startsWith(AI_SECRET_ENC_PREFIX)) {
      try {
        const payload = Buffer.from(next.apiKeyEnc.slice(AI_SECRET_ENC_PREFIX.length), 'base64')
        next.apiKey = safeStorage.decryptString(payload)
        delete next.apiKeyEnc
        delete next.apiKeyEncError
        changed = true
      } catch (e) {
        console.warn('[ai-secrets] decrypt failed:', e.message)
        next.apiKeyEncError = true
      }
    }
    nextProviders[id] = next
  }
  if (!changed) return config
  return { ...config, aiSettings: { ...config.aiSettings, providers: nextProviders } }
}

function hasPlaintextAiKey(config) {
  const providers = config && config.aiSettings && config.aiSettings.providers
  if (!providers || typeof providers !== 'object') return false
  return Object.values(providers).some(bucket => (
    bucket && typeof bucket === 'object' && typeof bucket.apiKey === 'string' && bucket.apiKey.trim()
  ))
}

function loadUserConfig() {
  const p = getUserConfigPath();
  if (p && fs.existsSync(p)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf-8'));
      const config = revealAiSecrets(parsed);
      // 旧版本留下的明文 Key：读到后静默迁移为加密存储。
      if (hasPlaintextAiKey(parsed) && safeStorage.isEncryptionAvailable()) {
        // 迁移后的内存对象就是后续读写的唯一来源，避免稍后 loadUserConfig 再读回明文。
        _userConfigCache = config;
        saveUserConfig(config);
      }
      return config;
    } catch (e) {
      // JSON 解析失败→备份损坏文件，避免静默丢失用户数据
      console.warn('[user-config] parse error, backing up corrupted user.json:', e.message);
      try { fs.renameSync(p, p + '.corrupted'); } catch (_) {}
    }
  }
  return {};
}

let _userConfigSaveTimer = null
let _userConfigPending = null

function saveUserConfig(config) {
  const p = getUserConfigPath();
  if (!p) return;
  // 合并到待写入数据，延迟 500ms 批量写入，减少频繁 I/O
  _userConfigPending = config
  if (_userConfigSaveTimer) return
  _userConfigSaveTimer = setTimeout(() => {
    _userConfigSaveTimer = null
    const toSave = _userConfigPending
    _userConfigPending = null
    if (toSave) {
      try {
        atomicWriteFileSync(p, JSON.stringify(protectAiSecrets(toSave), null, 2));
      } catch (e) { console.warn('[user-config] write failed:', e.message); }
    }
  }, 500)
}

// ── 图片缓存已弃用（base64 存入 SQLite 会撑爆 WASM 内存）──

// ── 数据库操作 ──
function openDb(dir) {
  const dbPath = getDbPath(dir);
  if (fs.existsSync(dbPath)) {
    const buf = fs.readFileSync(dbPath);
    db = new SQL.Database(buf);
    console.log('[main] opened existing db, size:', buf.length, 'bytes');
  } else {
    db = new SQL.Database();
    console.log('[main] created new in-memory db');
  }
  db.exec('PRAGMA foreign_keys = OFF');
  // 启动时做一次轻量完整性检查：损坏的库尽早暴露，而不是等写回时把坏数据扩散。
  try {
    const check = db.exec('PRAGMA quick_check');
    const result = String(check?.[0]?.values?.[0]?.[0] || 'ok');
    if (result.toLowerCase() !== 'ok') console.error('[main] base db quick_check failed:', result);
  } catch (e) { console.warn('[main] base db quick_check error:', e.message); }
  migrateSchema();  // 增量迁移：为已有数据库补全新列
  ensureEnemyArchive();  // 敌情档案建表 + 空表时导入随包基准数据
  // 尝试打开 user.db（可能不存在）
  openUserDb(dir);
  // 清理敌情里已失效的标点关联（需要同时看基准库和 user.db 的实例）
  pruneOrphanEnemyLocationLinks();
  // 旅记正文库（可选，缺失时留空）
  openQuestDb(dir);
  return dbPath;
}

function closeDatabase() {
  if (!db) return;
  if (dbDir) {
    const data = db.export();
    atomicWriteFileSync(getDbPath(dbDir), Buffer.from(data));
  }
  db.close();
  db = null;
  // 同时关闭 user.db
  closeUserDb();
  closeQuestDb();
}

function dbSave() {
  if (db && dbDir) {
    atomicWriteFileSync(getDbPath(dbDir), Buffer.from(db.export()));
  }
}

// ── User DB (非开发者模式下数据修改保存于此) ──
function getUserDbPath(dir) { return path.join(dir, 'user.db'); }

function openUserDb(dir) {
  const dbPath = getUserDbPath(dir);
  if (fs.existsSync(dbPath)) {
    const buf = fs.readFileSync(dbPath);
    userDb = new SQL.Database(buf);
    console.log('[main] opened existing user.db, size:', buf.length, 'bytes');
    try {
      const check = userDb.exec('PRAGMA quick_check');
      const result = String(check?.[0]?.values?.[0]?.[0] || 'ok');
      if (result.toLowerCase() !== 'ok') console.error('[main] user.db quick_check failed:', result);
    } catch (e) { console.warn('[main] user.db quick_check error:', e.message); }
    // 确保 schema 完整（如果之前创建时出错，重新应用）
    ensureUserDbSchema();
  } else {
    // 不存在时先不创建——仅在非开发者模式下首次保存数据时创建
    console.log('[main] user.db not found, will create on first non-dev write');
    userDb = null;
  }
  return userDb;
}

function ensureUserDb() {
  if (userDb) return userDb;
  if (!dbDir) return null;
  const dbPath = getUserDbPath(dbDir);
  userDb = new SQL.Database();
  console.log('[main] created new user.db');
  userDb.exec('PRAGMA foreign_keys = OFF');
  // 应用相同的表结构（直接执行 schema.sql，外键约束不会被强制）
  ensureUserDbSchema();
  // 将自增 ID 起始值设为一个较大值，避免与基准库冲突
  try {
    userDb.exec("INSERT OR REPLACE INTO sqlite_sequence (name, seq) SELECT name, 1000000 FROM sqlite_master WHERE type='table'");
  } catch (_) {}
  userDbSave();
  return userDb;
}

function closeUserDb() {
  if (!userDb) return;
  userDbSave();
  userDb.close();
  userDb = null;
}

function userDbSave() {
  if (userDb && dbDir) {
    const data = userDb.export();
    atomicWriteFileSync(getUserDbPath(dbDir), Buffer.from(data));
  }
}

function ensureUserDbSchema() {
  if (!userDb) return;
  try {
    ensureCombatTables(userDb);
    // 使用 _user_delta 增量表替代完整表结构
    // 只存储被修改的字段 (table_name, row_id, column_name, new_value)
    userDb.exec(`CREATE TABLE IF NOT EXISTS _user_delta (
      table_name TEXT NOT NULL,
      row_id INTEGER NOT NULL,
      column_name TEXT NOT NULL,
      new_value TEXT,
      op_type TEXT DEFAULT 'update',
      updated_at TEXT DEFAULT (datetime('now', 'localtime')),
      PRIMARY KEY (table_name, row_id, column_name)
    )`);
    console.log('[ensureUserDbSchema] _user_delta table ready');
    // 尝试迁移旧的 user.db 数据（如果有完整表结构的数据）
    try { migrateOldUserDb(); } catch (_) {}
    // related_links 表：用户关联数据（非开发者模式写入 user.db）
    userDb.exec(`CREATE TABLE IF NOT EXISTS related_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_type TEXT NOT NULL,
      source_id INTEGER NOT NULL,
      target_type TEXT NOT NULL,
      target_id INTEGER NOT NULL,
      label TEXT,
      sort_order INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now', 'localtime'))
    )`);
    try { userDb.exec('CREATE INDEX IF NOT EXISTS idx_related_source_user ON related_links(source_type, source_id)'); } catch (_) {}
    // 世界树：原神爬取数据归档表
    try { userDb.exec(`CREATE TABLE IF NOT EXISTS genshin_accounts (uid TEXT PRIMARY KEY, server TEXT NOT NULL, data_json TEXT NOT NULL, nickname TEXT, level INTEGER, avatar_url TEXT, updated_at TEXT DEFAULT (datetime('now','localtime')))`); } catch (_) {}
    // GOOD 数据快照（GGScanner / yas 抓包或 OCR 导出）：原文保存，映射为派生视图
    try { userDb.exec(`CREATE TABLE IF NOT EXISTS good_snapshots (id TEXT PRIMARY KEY, uid TEXT, source TEXT, text TEXT NOT NULL, stats TEXT, captured_at INTEGER, capture_started_at INTEGER, elapsed_ms INTEGER, created_at TEXT DEFAULT (datetime('now','localtime')))`); } catch (_) {}
    try { userDb.exec('CREATE INDEX IF NOT EXISTS idx_good_snapshots_uid ON good_snapshots(uid, created_at DESC)'); } catch (_) {}
    for (const col of ['captured_at INTEGER', 'capture_started_at INTEGER', 'elapsed_ms INTEGER']) {
      try { userDb.exec(`ALTER TABLE good_snapshots ADD COLUMN ${col}`); } catch (_) {}
    }
    // 祈愿数据表
    try { userDb.exec(`CREATE TABLE IF NOT EXISTS gacha_archives (uid TEXT PRIMARY KEY, server TEXT NOT NULL, nickname TEXT, updated_at TEXT DEFAULT (datetime('now','localtime')))`); } catch (_) {}
    try { userDb.exec(`CREATE TABLE IF NOT EXISTS gacha_items (id TEXT NOT NULL, uid TEXT NOT NULL, gacha_type INTEGER NOT NULL, item_id TEXT, count INTEGER, time TEXT NOT NULL, name TEXT NOT NULL, lang TEXT, item_type TEXT, rank_type INTEGER, PRIMARY KEY (id, uid))`); } catch (_) {}
    try { userDb.exec(`CREATE INDEX IF NOT EXISTS idx_gacha_items_uid_type ON gacha_items(uid, gacha_type)`); } catch (_) {}
    try { userDb.exec(`CREATE INDEX IF NOT EXISTS idx_gacha_items_time ON gacha_items(uid, time DESC)`); } catch (_) {}
    // 应用层持久化键值表（设备指纹、device_id 等跨会话数据）
    try { userDb.exec(`CREATE TABLE IF NOT EXISTS _app_identity (key TEXT PRIMARY KEY, value TEXT NOT NULL)`); } catch (_) {}
    // Beta备忘录任务表（从 user.json 迁移到 user.db）
    try { userDb.exec(`CREATE TABLE IF NOT EXISTS betamemo_tasks (id TEXT PRIMARY KEY, data_json TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now','localtime')), updated_at TEXT DEFAULT (datetime('now','localtime')))`); } catch (_) {}
    // 北国银行收支记录表（从 user.json 迁移到 user.db）
    try { userDb.exec(`CREATE TABLE IF NOT EXISTS northlandbank_records (id TEXT PRIMARY KEY, data_json TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now','localtime')), updated_at TEXT DEFAULT (datetime('now','localtime')))`); } catch (_) {}
    // 北国银行 · 祈愿分析：卡池组合方案表
    try { userDb.exec(`CREATE TABLE IF NOT EXISTS wish_analysis_plans (id TEXT PRIMARY KEY, data_json TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now','localtime')), updated_at TEXT DEFAULT (datetime('now','localtime')))`); } catch (_) {}
    // 希穆兰卡（祈愿模拟器）：多存档表。data_json 含祈愿方案 + 剩余资源 + 抽取历史 + 保底状态
    try { userDb.exec(`CREATE TABLE IF NOT EXISTS wish_sim_archives (id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '未命名存档', data_json TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now','localtime')), updated_at TEXT DEFAULT (datetime('now','localtime')))`); } catch (_) {}
    // 神区话鉴：夯拉排行存档 + 自定义物品全局库
    //   · 排行存档 data_json：可选范围 / 排行板 / 外观选择 / 版式；cover_json 为存档库缩略图快照
    //   · 自定义物品只存名称与 user_images 文件名（图片文件本身由 import-user-image 复制）
    try { userDb.exec(`CREATE TABLE IF NOT EXISTS shenqu_archives (id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '未命名话鉴', data_json TEXT NOT NULL, cover_json TEXT, created_at TEXT DEFAULT (datetime('now','localtime')), updated_at TEXT DEFAULT (datetime('now','localtime')))`); } catch (_) {}
    try { userDb.exec(`CREATE TABLE IF NOT EXISTS shenqu_custom_items (id TEXT PRIMARY KEY, name TEXT NOT NULL, image TEXT, created_at TEXT DEFAULT (datetime('now','localtime')), updated_at TEXT DEFAULT (datetime('now','localtime')))`); } catch (_) {}
    // 世界树 · 圣遗物练度分析：每个角色的有效副词条组合与权重（按米游社角色ID）
    try { userDb.exec(`CREATE TABLE IF NOT EXISTS worldtree_build_configs (character_id INTEGER PRIMARY KEY, effective_subs TEXT NOT NULL, weights TEXT NOT NULL, updated_at TEXT DEFAULT (datetime('now','localtime')))`); } catch (_) {}
    // 世界树 · 圣遗物分配方案（含实战分析配置）；按账号 UID + 角色 ID 存 user.db，
    // 避免非开发者模式往 settings 表写数据时受 _user_delta 的数字 row_id 限制而丢失。
    try { userDb.exec(`CREATE TABLE IF NOT EXISTS worldtree_artifact_plans (
      account_uid TEXT NOT NULL,
      character_id INTEGER NOT NULL,
      plans_json TEXT NOT NULL,
      updated_at TEXT DEFAULT (datetime('now','localtime')),
      PRIMARY KEY (account_uid, character_id)
    )`); } catch (_) {}
    // 提瓦特实战分析局：同角色多套配装（角色基础值 / 武器 / 5 件圣遗物 / 面板微调 / 分析配置）
    try { userDb.exec(`CREATE TABLE IF NOT EXISTS combat_lab_loadouts (
      id TEXT PRIMARY KEY,
      character_id INTEGER,
      character_name TEXT,
      name TEXT NOT NULL,
      data_json TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now','localtime')),
      updated_at TEXT DEFAULT (datetime('now','localtime'))
    )`); } catch (_) {}
    try { userDb.exec('CREATE INDEX IF NOT EXISTS idx_combat_lab_loadouts_char ON combat_lab_loadouts(character_id)'); } catch (_) {}
    // 养成计算器：每个角色/武器一份计算状态（进度条区间 + 已有材料 + 合成加成选人）
    // entity_key 形如 char_10000046 / weapon_13501 / ui（ui 存全局偏好与上次打开的实体）
    try { userDb.exec(`CREATE TABLE IF NOT EXISTS traincalc_states (entity_key TEXT PRIMARY KEY, data_json TEXT NOT NULL, updated_at TEXT DEFAULT (datetime('now','localtime')))`); } catch (_) {}
    // AI 助手：会话记录（对话消息存于 data_json）
    try { userDb.exec(`CREATE TABLE IF NOT EXISTS ai_conversations (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT '新对话',
      data_json TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now','localtime')),
      updated_at TEXT DEFAULT (datetime('now','localtime'))
    )`); } catch (_) {}
    // 地图：用户放置的标点（非开发者模式写入 user.db）
    try { userDb.exec(`CREATE TABLE IF NOT EXISTS map_marker_placements (
      id TEXT PRIMARY KEY,
      map_id TEXT NOT NULL,
      marker_id TEXT NOT NULL,
      world_x REAL NOT NULL,
      world_y REAL NOT NULL,
      custom_name TEXT DEFAULT '',
      special_function TEXT DEFAULT NULL,
      subscript TEXT DEFAULT '0',
      sort_order INTEGER DEFAULT 0,
      created_by_dev INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now','localtime'))
    )`); } catch (_) {}
    // 老 user.db 兼容：后续版本给 map_marker_placements 补过 sort_order
    for (const [col, ddl] of [
      ['sort_order', 'INTEGER DEFAULT 0'],
    ]) {
      try { userDb.exec(`ALTER TABLE map_marker_placements ADD COLUMN ${col} ${ddl}`); } catch (_) {}
    }
    // 标点模板存根表（用于支持 LEFT JOIN 查询，无种子数据）
    try { userDb.exec(`CREATE TABLE IF NOT EXISTS map_markers (
      id TEXT PRIMARY KEY,
      map_id TEXT NOT NULL,
      marker_type TEXT NOT NULL DEFAULT 'normal',
      image_filename TEXT,
      name_zh TEXT DEFAULT '',
      special_function TEXT DEFAULT NULL,
      category TEXT DEFAULT '',
      sort_order INTEGER DEFAULT 0,
      visibility TEXT DEFAULT '1,2,3',
      base_config TEXT DEFAULT NULL,
      is_favorite INTEGER DEFAULT 0,
      created_by_dev INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now','localtime')),
      updated_at TEXT DEFAULT (datetime('now','localtime'))
    )`); } catch (_) {}
    // 地图：文本框（非开发者模式预留）
    try { userDb.exec(`CREATE TABLE IF NOT EXISTS map_textboxes (
      id TEXT PRIMARY KEY,
      map_id TEXT NOT NULL,
      text TEXT NOT NULL,
      level INTEGER NOT NULL DEFAULT 1,
      world_x REAL NOT NULL,
      world_y REAL NOT NULL,
      created_at TEXT DEFAULT (datetime('now','localtime')),
      updated_at TEXT DEFAULT (datetime('now','localtime'))
    )`); } catch (_) {}
    // 地图：用户 per-map 覆盖配置（非开发者模式调整的值）
    try { userDb.exec(`CREATE TABLE IF NOT EXISTS map_user_config (
      map_id TEXT PRIMARY KEY,
      config TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT DEFAULT (datetime('now','localtime'))
    )`); } catch (_) {}
    // 食物板块存根表：非开发者模式下 INSERT 需先落到 user.db（同 map_markers 的处理）
    try { userDb.exec(`CREATE TABLE IF NOT EXISTS foods (
      id INTEGER PRIMARY KEY,
      name_zh TEXT NOT NULL,
      name_en TEXT,
      rarity INTEGER DEFAULT 1,
      type TEXT DEFAULT 'dish',
      category TEXT,
      region TEXT,
      description_zh TEXT,
      effect TEXT,
      source TEXT,
      image TEXT,
      has_variants INTEGER DEFAULT 0,
      recipe_source TEXT,
      recipe_price TEXT,
      special_char TEXT,
      specialty TEXT,
      wiki_title TEXT,
      sort_order INTEGER DEFAULT 0
    )`); } catch (_) {}
    try { userDb.exec(`CREATE TABLE IF NOT EXISTS food_variants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      food_id INTEGER NOT NULL,
      kind TEXT NOT NULL,
      item_id INTEGER,
      name_zh TEXT,
      name_en TEXT,
      description_zh TEXT,
      effect TEXT,
      image TEXT,
      rarity INTEGER,
      UNIQUE(food_id, kind)
    )`); } catch (_) {}
    try { userDb.exec(`CREATE TABLE IF NOT EXISTS food_materials (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      food_id INTEGER NOT NULL,
      material_id INTEGER NOT NULL,
      quantity TEXT,
      UNIQUE(food_id, material_id)
    )`); } catch (_) {}
    // 书籍板块存根表：非开发者模式下 INSERT 需先落到 user.db（同 foods 的处理）
    try { userDb.exec(`CREATE TABLE IF NOT EXISTS books (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name_zh TEXT NOT NULL UNIQUE,
      name_en TEXT,
      rarity INTEGER DEFAULT 0,
      genre TEXT,
      country TEXT,
      version TEXT,
      source TEXT,
      source_type TEXT,
      description_zh TEXT,
      author TEXT,
      image TEXT,
      wiki_title TEXT,
      mihoyo_id INTEGER,
      related_chars TEXT,
      illustrated INTEGER DEFAULT 0,
      volume_count INTEGER DEFAULT 0,
      sort_order INTEGER DEFAULT 0
    )`); } catch (_) {}
    try { userDb.exec(`CREATE TABLE IF NOT EXISTS book_volumes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id INTEGER NOT NULL,
      volume_no INTEGER NOT NULL,
      title_zh TEXT,
      description_zh TEXT,
      content TEXT,
      source TEXT,
      author TEXT,
      content_source TEXT,
      UNIQUE(book_id, volume_no)
    )`); } catch (_) {}
  } catch (e) {
    console.error('[ensureUserDbSchema] error:', e.message);
  }
}

// 从旧版完整表结构的 user.db 迁移数据到 _user_delta（一次性操作）
function migrateOldUserDb() {
  if (!userDb) return;
  const tables = userDb.exec("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE '_%' AND name != 'sqlite_sequence'");
  if (!tables.length || !tables[0].values) return;
  for (const row of tables[0].values) {
    const tableName = row[0];
    try {
      const data = userDb.exec(`SELECT * FROM "${tableName}"`);
      if (data.length && data[0].values) {
        const cols = data[0].columns;
        for (const valRow of data[0].values) {
          const rowId = valRow[cols.indexOf('id')];
          if (rowId == null) continue;
          for (let i = 0; i < cols.length; i++) {
            if (cols[i] === 'id') continue;
            const val = valRow[i];
            if (val != null) {
              try {
                const safe = String(val).replace(/'/g, "''");
                userDb.exec(`INSERT OR REPLACE INTO _user_delta (table_name, row_id, column_name, new_value, op_type) VALUES ('${tableName}', ${Number(rowId)}, '${cols[i]}', '${safe}', 'update')`);
              } catch (_) {}
            }
          }
        }
      }
      userDb.exec(`DROP TABLE IF EXISTS "${tableName}"`);
      console.log('[migrateOldUserDb] migrated table:', tableName);
    } catch (_) {}
  }
  console.log('[migrateOldUserDb] migration complete');
}

// 从 SQL 中提取主表名（简单解析，仅支持 SELECT FROM table 模式）
function _extractTableName(sql) {
  const trimmed = sql.trim();
  // 匹配 SELECT ... FROM tableName
  const selectMatch = trimmed.match(/^\s*SELECT\s+.+\s+FROM\s+(?:IF NOT EXISTS\s+)?['"`]?(\w+)['"`]?(?:\s|$)/i);
  if (selectMatch) return selectMatch[1];
  // 匹配 INSERT INTO tableName
  const insertMatch = trimmed.match(/^\s*INSERT\s+(?:OR\s+\w+\s+)?INTO\s+['"`]?(\w+)['"`]?\s/i);
  if (insertMatch) return insertMatch[1];
  // 匹配 UPDATE tableName
  const updateMatch = trimmed.match(/^\s*UPDATE\s+(?:OR\s+\w+\s+)?['"`]?(\w+)['"`]?\s/i);
  if (updateMatch) return updateMatch[1];
  // 匹配 DELETE FROM tableName
  const deleteMatch = trimmed.match(/^\s*DELETE\s+FROM\s+['"`]?(\w+)['"`]?\s/i);
  if (deleteMatch) return deleteMatch[1];
  return null;
}

// 判断某个库连接里是否存在指定的表 / 视图
function _sqliteHasTable(targetDb, tableName) {
  if (!targetDb || !tableName) return false;
  try {
    const safe = String(tableName).replace(/'/g, "''");
    const result = targetDb.exec(`SELECT 1 FROM sqlite_master WHERE type IN ('table','view') AND name = '${safe}' LIMIT 1`);
    return !!(result.length && result[0].values && result[0].values.length);
  } catch (_) {
    return false;
  }
}

// 从 SQL 中提取所有表名（包括 JOIN 的表）
function _extractAllTableNames(sql) {
  const tables = [];
  const trimmed = sql.trim();
  // 匹配 SELECT ... FROM tableName [alias]
  // alias 是可选的，使用前瞻避免匹配到后续关键词
  const fromRegex = /FROM\s+(?:IF NOT EXISTS\s+)?['"`]?(\w+)['"`]?(?:\s+(?:AS\s+)?['"`]?(\w+)['"`]?)?(?:\s|$)/i;
  const fromMatch = trimmed.match(fromRegex);
  if (fromMatch) {
    tables.push({ name: fromMatch[1], alias: fromMatch[2] || null });
  }
  // 匹配 JOIN tableName [alias]
  const joinRegex = /JOIN\s+(?:IF NOT EXISTS\s+)?['"`]?(\w+)['"`]?\s+(?:(?:AS\s+)?['"`]?(\w+)['"`]?\s+)?/gi;
  let joinMatch;
  while ((joinMatch = joinRegex.exec(trimmed)) !== null) {
    tables.push({ name: joinMatch[1], alias: joinMatch[2] || null });
  }
  return tables;
}

// 解析 SELECT 列中的别名映射
function _extractSelectAliases(sql) {
  // 匹配 SELECT ... FROM 之间的列定义
  const selectEnd = sql.toUpperCase().indexOf('FROM');
  if (selectEnd < 0) return {};
  const selectClause = sql.substring(7, selectEnd).trim(); // 去掉 SELECT
  
  const aliases = {}; // alias_name -> { table_alias, column }
  // 匹配 pattern: alias.column AS alias_name 或 alias.column alias_name
  const colRegex = /['"`]?(\w+)['"`]?\s*\.\s*['"`]?(\w+)['"`]?\s+(?:AS\s+)?['"`]?(\w+)['"`]?/gi;
  let m;
  while ((m = colRegex.exec(selectClause)) !== null) {
    aliases[m[3].toLowerCase()] = { tableAlias: m[1], column: m[2] };
  }
  return aliases;
}

// 从 _user_delta 读取某张表的所有增量修改
function getUserDeltas(tableName) {
  if (!userDb) return [];
  try {
    const result = userDb.exec(`SELECT * FROM _user_delta WHERE table_name = '${tableName.replace(/'/g, "''")}'`);
    if (!result.length || !result[0].values) return [];
    const cols = result[0].columns;
    return result[0].values.map(row => {
      const obj = {};
      for (let i = 0; i < cols.length; i++) obj[cols[i]] = row[i];
      return obj;
    });
  } catch (_) { return []; }
}

// 对 SELECT 结果进行 user.db 增量合并（按字段覆盖，非整行替换）
// 支持处理 JOIN 查询：为所有引用的表应用 delta
function mergeWithUserDbDelta(tableName, baseRows, sql) {
  // 1. 合并主表
  const deltas = getUserDeltas(tableName);
  let merged = applyTableDeltas(baseRows, deltas);

  // 2. 如果有 JOIN，合并关联表
  if (sql) {
    const allTables = _extractAllTableNames(sql);
    const selectAliases = _extractSelectAliases(sql);

    // 建立 alias → tableName 映射
    const aliasToTable = {};
    for (const t of allTables) {
      aliasToTable[t.alias || t.name] = t.name;
    }

    for (const t of allTables) {
      if (t.name === tableName) continue; // 主表已处理
      const joinDeltas = getUserDeltas(t.name);
      if (!joinDeltas.length) continue;

      // 按 row_id 分组
      const joinDeltaMap = new Map();
      for (const d of joinDeltas) {
        if (d.op_type !== 'update') continue;
        const rid = Number(d.row_id);
        if (!joinDeltaMap.has(rid)) joinDeltaMap.set(rid, {});
        joinDeltaMap.get(rid)[d.column_name] = d.new_value;
      }
      if (!joinDeltaMap.size) continue;

      // 查找 FK 列：{table}_id（去掉末尾的 s）
      const tableBase = t.name.replace(/s$/, '');
      const fkCol = `${tableBase}_id`;

      // 为 SELECT 中的列别名建立映射：alias.column → resultColumn
      // 例如 m.name_zh AS material_name → 如果 result 有 material_name 列，则映射
      const aliasColumnMap = {}; // table_alias.column -> result_column
      for (const [aliasName, info] of Object.entries(selectAliases)) {
        if (info.tableAlias === (t.alias || t.name)) {
          aliasColumnMap[info.column] = aliasName;
        }
      }

      // 对每条结果，检查是否需要应用关联表的 delta
      merged = merged.map(row => {
        const fkValue = row[fkCol];
        if (fkValue == null) return row;
        const joinOverrides = joinDeltaMap.get(Number(fkValue));
        if (!joinOverrides) return row;
        // 应用 delta：将关联表列名映射到结果列名
        const rowOverrides = {};
        for (const [col, val] of Object.entries(joinOverrides)) {
          // 如果有别名映射，使用别名；否则直接用列名
          const resultCol = aliasColumnMap[col] || col;
          rowOverrides[resultCol] = val;
        }
        return { ...row, ...rowOverrides };
      });
    }
  }

  return merged;
}

// 对一组基本行应用某张表的 delta（内部工具）
function applyTableDeltas(baseRows, deltas) {
  if (!deltas || !deltas.length) return baseRows || [];

  const deltaMap = new Map();
  const deletedIds = new Set();
  const insertedRows = new Map();

  for (const d of deltas) {
    const rid = Number(d.row_id);
    if (d.op_type === 'delete') { deletedIds.add(rid); continue; }
    if (d.op_type === 'insert') {
      if (!insertedRows.has(rid)) insertedRows.set(rid, {});
      insertedRows.get(rid)[d.column_name] = d.new_value;
      continue;
    }
    if (!deltaMap.has(rid)) deltaMap.set(rid, {});
    deltaMap.get(rid)[d.column_name] = d.new_value;
  }

  const result = [];
  for (const row of (baseRows || [])) {
    const id = Number(row.id);
    if (deletedIds.has(id)) continue;
    const overrides = deltaMap.get(id);
    result.push(overrides ? { ...row, ...overrides } : row);
    deltaMap.delete(id);
  }

  for (const [rid, fields] of insertedRows) {
    result.push({ id: rid, ...fields });
  }
  return result;
}

// 将 UPDATE 语句转换为 _user_delta 增量存储
function storeUpdateAsDelta(targetDb, sql, params = []) {
  const tableMatch = sql.match(/^\s*UPDATE\s+(?:OR\s+\w+\s+)?['"`]?(\w+)['"`]?\s+SET\s+/i);
  if (!tableMatch) return { changes: 0, lastId: null };
  const table = tableMatch[1];

  const setClauseMatch = sql.match(/SET\s+(.+?)\s+WHERE\s+/i);
  if (!setClauseMatch) return { changes: 0, lastId: null };

  const setColumns = [];
  const colRegex = /['"`]?(\w+)['"`]?\s*=\s*\?/g;
  let colMatch;
  while ((colMatch = colRegex.exec(setClauseMatch[1])) !== null) {
    setColumns.push(colMatch[1]);
  }

  if (setColumns.length === 0 || setColumns.length > params.length) return { changes: 0, lastId: null };

  const setId = params[params.length - 1];
  const setValues = params.slice(0, setColumns.length);
  if (setId == null) return { changes: 0, lastId: null };

  let savedCount = 0;
  for (let i = 0; i < setColumns.length; i++) {
    const col = setColumns[i];
    const val = setValues[i];
    try {
      const safeTable = table.replace(/'/g, "''");
      const safeCol = col.replace(/'/g, "''");
      const safeVal = val != null ? String(val).replace(/'/g, "''") : null;
      if (safeVal != null) {
        targetDb.exec(`INSERT OR REPLACE INTO _user_delta (table_name, row_id, column_name, new_value, op_type, updated_at) VALUES ('${safeTable}', ${Number(setId)}, '${safeCol}', '${safeVal}', 'update', datetime('now','localtime'))`);
      }
      savedCount++;
    } catch (e) {
      console.error('[storeUpdateAsDelta] error:', e.message, 'col:', col);
    }
  }

  return { changes: savedCount, lastId: setId };
}

// 将 INSERT 语句转换为 _user_delta 增量存储（insert 类型）
function storeInsertAsDelta(targetDb, sql, params = []) {
  const tableMatch = sql.match(/^\s*INSERT\s+(?:OR\s+\w+\s+)?INTO\s+['"`]?(\w+)['"`]?\s*\(([^)]+)\)\s*/i);
  // 若无法解析列名，fallback 到直接写入（不破坏 INSERT 本身）
  if (!tableMatch) return dbRunOnDb(targetDb, sql, params);
  const table = tableMatch[1];
  const columns = tableMatch[2].split(',').map(c => c.trim().replace(/['"`]/g, '')).filter(Boolean);
  if (columns.length === 0 || columns.length !== params.length) return dbRunOnDb(targetDb, sql, params);

  // 先执行真实 INSERT（写入 user.db 真实表）
  let insertResult;
  try {
    insertResult = dbRunOnDb(targetDb, sql, params);
  } catch (e) {
    return { changes: 0, lastId: null, error: e.message };
  }

  // 获取 lastId（对于 INSERT OR IGNORE，如果行已存在可能没有新 id）
  const newId = insertResult.lastId;
  if (newId == null) return insertResult; // 无新行插入（如 IGNORE 命中）

  // 将每列写入 _user_delta 作为 insert 类型
  let savedCount = 0;
  for (let i = 0; i < columns.length; i++) {
    const col = columns[i];
    const val = params[i];
    if (col === 'id') continue; // id 由 row_id 字段表示
    try {
      const safeTable = table.replace(/'/g, "''");
      const safeCol = col.replace(/'/g, "''");
      const safeVal = val != null ? String(val).replace(/'/g, "''") : null;
      if (safeVal != null) {
        targetDb.exec(`INSERT OR REPLACE INTO _user_delta (table_name, row_id, column_name, new_value, op_type, updated_at) VALUES ('${safeTable}', ${Number(newId)}, '${safeCol}', '${safeVal}', 'insert', datetime('now','localtime'))`);
      }
      savedCount++;
    } catch (e) {
      console.error('[storeInsertAsDelta] error:', e.message, 'col:', col);
    }
  }
  return insertResult;
}

// 清理 user.db 中与基准库一致的多余数据
function optimizeUserDb() {
  if (!userDb || !db) return;
  try {
    const deltas = userDb.exec('SELECT * FROM _user_delta WHERE op_type = \'update\'');
    if (!deltas.length || !deltas[0].values) return;
    const cols = deltas[0].columns;
    const toDelete = []; // { table_name, row_id, column_name }
    const rowsToCheck = {}; // table -> Set of row_ids

    for (const row of deltas[0].values) {
      const rowObj = {};
      for (let i = 0; i < cols.length; i++) rowObj[cols[i]] = row[i];
      const tableName = rowObj.table_name;
      const rowId = Number(rowObj.row_id);
      const colName = rowObj.column_name;
      if (!rowsToCheck[tableName]) rowsToCheck[tableName] = new Set();
      rowsToCheck[tableName].add(rowId);
      toDelete.push({ tableName, rowId, colName, newValue: rowObj.new_value });
    }

    const actuallyDeleted = [];
    for (const item of toDelete) {
      try {
        const baseRows = dbAll(`SELECT "${item.colName}" FROM "${item.tableName.replace(/'/g, "''")}" WHERE id = ?`, [item.rowId]);
        if (baseRows.length > 0) {
          const baseVal = String(baseRows[0][item.colName]);
          if (baseVal === item.newValue) {
            // 与基准库一致 → 删除该 delta
            userDb.exec(`DELETE FROM _user_delta WHERE table_name = '${item.tableName.replace(/'/g, "''")}' AND row_id = ${item.rowId} AND column_name = '${item.colName.replace(/'/g, "''")}'`);
            actuallyDeleted.push(item);
          }
        }
      } catch (_) {}
    }

    // 删除完全为空的整行（没有剩余 delta 的行）
    for (const [tableName, ids] of Object.entries(rowsToCheck)) {
      for (const rowId of ids) {
        try {
          const remaining = userDb.exec(`SELECT COUNT(*) as c FROM _user_delta WHERE table_name = '${tableName.replace(/'/g, "''")}' AND row_id = ${rowId}`);
          if (remaining.length && remaining[0].values && remaining[0].values[0][0] === 0) {
            // 已无任何 delta，该行已自然删除
          }
        } catch (_) {}
      }
    }

    if (actuallyDeleted.length > 0) {
      console.log('[optimizeUserDb] cleaned', actuallyDeleted.length, 'redundant deltas');
    }
  } catch (e) {
    console.error('[optimizeUserDb] error:', e.message);
  }
}

// sql.js: 替换 ? 占位符 (sql.js 的 prepare 不支持参数绑定)
function _replaceParams(sql, params = []) {
  let i = 0;
  return sql.replace(/\?/g, () => {
    const v = params[i++];
    if (v === null || v === undefined) return 'NULL';
    if (typeof v === 'number') return String(v);
    return `'${String(v).replace(/'/g, "''")}'`;
  });
}

function dbAll(sql, params = []) {
  const replaced = _replaceParams(sql, params);
  const results = [];
  try {
    const stmt = db.prepare(replaced);
    while (stmt.step()) results.push(stmt.getAsObject());
    stmt.free();
  } catch (e) {
    throw new Error(`sql.js query: ${e.message}\nSQL: ${replaced}`);
  }
  return results;
}

function dbRun(sql, params = []) {
  const replaced = _replaceParams(sql, params);
  // 使用 prepare/step/free 替代 run()：更规范地管理 WASM 语句生命周期
  let stmt;
  try {
    stmt = db.prepare(replaced);
    stmt.step();
  } finally {
    if (stmt) stmt.free();
  }
  const changes = db.getRowsModified();
  // 获取最后插入 rowid（仅 INSERT 有效，DDL 语句 last_insert_rowid 不变）
  let lastId = null;
  try {
    const results = db.exec('SELECT last_insert_rowid() as id');
    if (results.length > 0 && results[0].values.length > 0) {
      lastId = results[0].values[0][0];
    }
  } catch (_) { /* non-fatal */ }
  return { changes, lastId };
}

function dbExec(sql) {
  // Use sql.js native exec() which handles statement splitting robustly
  try {
    db.exec(sql);
  } catch (e) {
    console.error('[dbExec] failed:', e.message);
    throw e;
  }
}

// ── 数据库 Schema 迁移（增量更新已有数据库）──

// 实战分析 v2：增减益包 / 测试组合表。基准库与 user.db 使用同一结构；
// 基准库中的包作为只读分发内容，开发者模式下可整系列转入/转出。
// 测试组合按 character_id 绑定被分析角色，工作台只读当前角色的组合。
function ensureCombatTables(targetDb) {
  if (!targetDb) return;
  const statements = [
    `CREATE TABLE IF NOT EXISTS combat_buff_packages (
      id TEXT PRIMARY KEY,
      series_id TEXT NOT NULL,
      name TEXT NOT NULL,
      owner_type TEXT NOT NULL DEFAULT 'other',
      owner_key TEXT,
      owner_name TEXT,
      owner_image TEXT,
      config_json TEXT NOT NULL DEFAULT '{}',
      base_variant INTEGER DEFAULT 0,
      data_json TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now','localtime')),
      updated_at TEXT DEFAULT (datetime('now','localtime'))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_combat_pkg_series ON combat_buff_packages(series_id)`,
    `CREATE TABLE IF NOT EXISTS combat_test_combinations (
      id TEXT PRIMARY KEY,
      character_id INTEGER,
      character_name TEXT,
      name TEXT NOT NULL,
      data_json TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now','localtime')),
      updated_at TEXT DEFAULT (datetime('now','localtime'))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_combat_combo_char ON combat_test_combinations(character_id)`,
  ];
  for (const sql of statements) {
    try { targetDb.exec(sql); } catch (e) { console.warn('[combat] ensure table failed:', e.message); }
  }
}

// ═══════════════════════════════════════════════════════════
// 北陆图书馆 / 角色语音：建表 + 内置基准数据自动补齐
//
// 这两块内容只存在于基准库（db），不属于 user.db 的字段级增量：
//   · 词条正文是开发者分发的内容，非开发者模式只读；
//   · 同步按钮由主进程再次校验 devMode，不能靠前端禁用绕过。
// 老版本升级时 migrateSchema 会补表；表为空则从随包 JSON 灌入基准内容，
// 这样用户升级后无需手动点「同步」就能看到智库。
// ═══════════════════════════════════════════════════════════

function electronAssetDirs() {
  return [
    path.join(process.resourcesPath || '', 'app.asar.unpacked', 'electron'),
    path.join(__dirname, '..', 'electron'),
    path.join(__dirname),
  ]
}

/** 读取随包分发的 JSON；找不到时返回 null（不阻断启动） */
function readBundledJson(filename) {
  for (const dir of electronAssetDirs()) {
    const fp = path.join(dir, filename);
    if (!fs.existsSync(fp)) continue;
    try { return JSON.parse(fs.readFileSync(fp, 'utf8')); } catch (e) {
      console.warn(`[bundled] ${filename} 解析失败:`, e.message);
    }
  }
  return null;
}


// ═══════════════════════════════════════════════════════════
// 敌情档案：建表 + 随包基准数据
//
// 数据分工（详见 electron/enemy-crawl.cjs）：
//   · 大世界敌人（alioth）是主档案，属性/抗性/机制都以常规版本为准；
//   · 深境螺旋 / 幻想真境剧诗 / 幽境危战只写 enemy_appearances，
//     作为同一敌人的「挑战版本出场」附加信息；
//   · 摹忆中枢地图标点写 enemy_locations，保留坐标与 tooltip 原文。
// 表为空时从 electron/enemy-archive.json 灌入，之后由页面里的
// 「更新档案」按钮（开发者模式）走 crawl-enemies 增量刷新。
// ═══════════════════════════════════════════════════════════

function ensureEnemyTables() {
  dbRun(`CREATE TABLE IF NOT EXISTS enemy_archive (
    id TEXT PRIMARY KEY,
    source TEXT DEFAULT 'alioth',
    alioth_id INTEGER,
    name_zh TEXT NOT NULL,
    name_en TEXT,
    title TEXT,
    category TEXT,
    subgroup TEXT,
    element TEXT,
    hp REAL,
    hp_curve INTEGER,
    atk REAL,
    atk_curve INTEGER,
    res_base TEXT,
    res_states TEXT,
    immune TEXT,
    icon TEXT,
    codex TEXT,
    image_url TEXT,
    local_image TEXT,
    description TEXT,
    guide TEXT,
    tutorial TEXT,
    summon TEXT,
    drops TEXT,
    map_kind TEXT,
    base_id TEXT,
    is_variant INTEGER DEFAULT 0,
    sort_order INTEGER DEFAULT 0,
    updated_at TEXT DEFAULT (datetime('now', 'localtime'))
  )`);
  dbRun('CREATE INDEX IF NOT EXISTS idx_enemy_archive_category ON enemy_archive(category, sort_order)');
  dbRun('CREATE INDEX IF NOT EXISTS idx_enemy_archive_name ON enemy_archive(name_zh)');
  dbRun(`CREATE TABLE IF NOT EXISTS enemy_appearances (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    enemy_id TEXT NOT NULL,
    enemy_name TEXT,
    mode TEXT NOT NULL,
    phase TEXT,
    version TEXT,
    period TEXT,
    location TEXT,
    hp TEXT,
    level TEXT,
    note TEXT,
    variant_json TEXT,
    challenge_id INTEGER,
    sort_order INTEGER DEFAULT 0
  )`);
  try {
    const appCols = dbAll('PRAGMA table_info(enemy_appearances)', []);
    if (!appCols.some(c => c.name === 'variant_json')) {
      dbRun('ALTER TABLE enemy_appearances ADD COLUMN variant_json TEXT');
    }
    const monCols = dbAll('PRAGMA table_info(enemy_archive)', []);
    if (!monCols.some(c => c.name === 'base_id')) dbRun('ALTER TABLE enemy_archive ADD COLUMN base_id TEXT');
    if (!monCols.some(c => c.name === 'is_variant')) dbRun('ALTER TABLE enemy_archive ADD COLUMN is_variant INTEGER DEFAULT 0');
  } catch (e) {
    console.warn('[enemies] enemy_archive/appearances 迁移失败:', e.message);
  }
  dbRun('CREATE INDEX IF NOT EXISTS idx_enemy_appearances_enemy ON enemy_appearances(enemy_id, mode, sort_order)');
  dbRun('CREATE INDEX IF NOT EXISTS idx_enemy_appearances_mode ON enemy_appearances(mode, version)');
  dbRun('CREATE INDEX IF NOT EXISTS idx_enemy_appearances_challenge ON enemy_appearances(challenge_id)');
  dbRun(`CREATE TABLE IF NOT EXISTS enemy_locations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    enemy_id TEXT NOT NULL,
    placement_id TEXT,
    map_id TEXT,
    map_name TEXT,
    world_x REAL,
    world_y REAL,
    kind TEXT,
    tooltip_title TEXT,
    tooltip_body TEXT,
    world_hp TEXT,
    res_note TEXT,
    achievements TEXT,
    image TEXT
  )`);
  dbRun('CREATE INDEX IF NOT EXISTS idx_enemy_locations_enemy ON enemy_locations(enemy_id, kind)');
  dbRun('CREATE INDEX IF NOT EXISTS idx_enemy_locations_placement ON enemy_locations(placement_id)');
  dbRun('CREATE TABLE IF NOT EXISTS enemy_archive_meta (key TEXT PRIMARY KEY, value TEXT)');
  dbRun(`CREATE TABLE IF NOT EXISTS enemy_overrides (
    enemy_id TEXT PRIMARY KEY,
    patch_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT DEFAULT (datetime('now', 'localtime'))
  )`);
  dbRun(`CREATE TABLE IF NOT EXISTS enemy_manual_locations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    enemy_id TEXT NOT NULL,
    placement_id TEXT NOT NULL,
    note TEXT,
    sort_order INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    UNIQUE(enemy_id, placement_id)
  )`);
  dbRun('CREATE INDEX IF NOT EXISTS idx_enemy_manual_locations_enemy ON enemy_manual_locations(enemy_id, sort_order)');
  dbRun('CREATE INDEX IF NOT EXISTS idx_enemy_manual_locations_placement ON enemy_manual_locations(placement_id)');
}

function writeEnemyArchive(seed) {
  const monStmt = db.prepare(`INSERT OR REPLACE INTO enemy_archive
    (id, source, alioth_id, name_zh, name_en, title, category, subgroup, element,
     hp, hp_curve, atk, atk_curve, res_base, res_states, immune, icon, codex,
     image_url, local_image, description, guide, tutorial, summon, drops, map_kind,
     base_id, is_variant, sort_order, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,datetime('now','localtime'))`);
  for (const m of seed.monsters || []) {
    monStmt.run([
      m.id, m.source || 'alioth', m.alioth_id ?? null, m.name_zh || '', m.name_en || null,
      m.title || null, m.category || null, m.subgroup || null, m.element || null,
      m.hp ?? null, m.hp_curve ?? null, m.atk ?? null, m.atk_curve ?? null,
      JSON.stringify(m.res_base || []), JSON.stringify(m.res_states || []),
      JSON.stringify(m.immune || []), m.icon || null, m.codex || null,
      m.image_url || null, m.local_image || null, m.description || null,
      m.guide ? JSON.stringify(m.guide) : null,
      JSON.stringify(m.tutorial || []), JSON.stringify(m.summon || []),
      JSON.stringify(m.drops || []), m.map_kind || null,
      m.base_id ?? null, Number(m.is_variant) || 0, Number(m.sort_order) || 0,
    ]);
  }
  monStmt.free();

  const appStmt = db.prepare(`INSERT INTO enemy_appearances
    (enemy_id, enemy_name, mode, phase, version, period, location, hp, level, note, variant_json, challenge_id, sort_order)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  for (const a of seed.appearances || []) {
    appStmt.run([
      a.enemy_id || '', a.enemy_name || null, a.mode || 'spiral_abyss', a.phase || null,
      a.version || null, a.period || null, a.location || null, a.hp || null,
      a.level || null, a.note || null, a.variant ? JSON.stringify(a.variant) : null,
      a.challenge_id ?? null, Number(a.sort_order) || 0,
    ]);
  }
  appStmt.free();

  const locStmt = db.prepare(`INSERT INTO enemy_locations
    (enemy_id, placement_id, map_id, map_name, world_x, world_y, kind, tooltip_title,
     tooltip_body, world_hp, res_note, achievements, image)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  for (const l of seed.locations || []) {
    locStmt.run([
      l.enemy_id || '', l.placement_id || null, l.map_id || null, l.map_name || null,
      l.world_x ?? null, l.world_y ?? null, l.kind || null, l.tooltip_title || null,
      l.tooltip_body || null, JSON.stringify(l.world_hp || []), l.res_note || null,
      JSON.stringify(l.achievements || []), l.image || null,
    ]);
  }
  locStmt.free();
  const meta = seed.meta || {};
  const setMeta = db.prepare('INSERT OR REPLACE INTO enemy_archive_meta (key, value) VALUES (?, ?)');
  setMeta.run(['archive_rev', String(meta.generated_at || new Date().toISOString())]);
  setMeta.run(['archive_version', String(meta.version || '')]);
  setMeta.free();
}

function ensureEnemyArchive() {
  const ok = ensureEnemyArchiveSeed();
  if (ok) maintainChallengeEnemyData();
  return ok;
}

function ensureEnemyArchiveSeed() {
  if (!db) return false;
  try {
    ensureEnemyTables();
    const count = Number(dbAll('SELECT COUNT(*) AS n FROM enemy_archive', [])[0]?.n || 0);
    const seed = readBundledJson('enemy-archive.json');
    const seedRev = String(seed?.meta?.generated_at || '');
    let dbRev = '';
    try { dbRev = String(dbAll("SELECT value FROM enemy_archive_meta WHERE key = 'archive_rev'", [])[0]?.value || ''); } catch (_) {}
    // 随包快照比库里的更新（或旧库没有版本标记）才重导；用户刚爬到的较新数据不会被覆盖。
    if (count > 0 && (!seedRev || (dbRev && dbRev >= seedRev))) return true;
    if (!seed || !Array.isArray(seed.monsters)) {
      console.warn('[enemies] enemy-archive.json 缺失或格式错误，跳过内置档案');
      return false;
    }
    dbRun('BEGIN');
    try {
      dbRun('DELETE FROM enemy_archive');
      dbRun('DELETE FROM enemy_appearances');
      dbRun('DELETE FROM enemy_locations');
      writeEnemyArchive(seed);
      dbRun('COMMIT');
    } catch (e) {
      try { dbRun('ROLLBACK'); } catch (_) {}
      throw e;
    }
    const variantCount = seed.monsters.filter(m => Number(m.is_variant)).length;
    console.log(`[enemies] 内置敌情档案已导入：${seed.monsters.length} 条（${seed.monsters.length - variantCount} 基础 + ${variantCount} 变体）/ ${(seed.appearances || []).length} 条出场 / ${(seed.locations || []).length} 处标点`);
    return true;
  } catch (e) {
    console.warn('[enemies] 建表/导入失败:', e.message);
    return false;
  }
}

// 去掉旧字符串里的 HP 尾巴（"名字 Lv.95 / HP: 890.492" → "名字 Lv.95"），
// 对象格式则去掉 hp 字段；note 里的护盾 {"HP":…} 不受影响。
function stripStoredHpFromRefs(raw) {
  let list;
  try { list = JSON.parse(raw || '[]'); } catch (_) { return raw; }
  if (!Array.isArray(list)) return raw;
  let changed = false;
  const next = list.map(item => {
    if (item && typeof item === 'object') {
      if (!Object.prototype.hasOwnProperty.call(item, 'hp')) return item;
      const { hp, ...rest } = item;
      changed = true;
      return rest;
    }
    if (typeof item !== 'string') return item;
    const cleaned = item
      .replace(/\s*\/?\s*HP\s*[:：]?\s*[\d.,]+/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned !== item) changed = true;
    return cleaned;
  });
  return changed ? JSON.stringify(next) : raw;
}

// 未开期数且没有玉璃出场记录时，深渊血量只可能来自 nanoka 测试服默认值，清掉不展示。
// 一次性迁移，避免每次启动都删用户后来手工填的血量。
function pruneUntrustedAbyssHp() {
  let done = false;
  try {
    done = !!dbAll("SELECT value FROM enemy_archive_meta WHERE key = 'abyss_hp_prune_v1'", [])[0]?.value;
  } catch (_) {}
  if (done) return false;
  const rows = dbAll(`SELECT c.id FROM challenges c
    WHERE c.type = 'spiral_abyss'
      AND c.start_date IS NOT NULL
      AND date(replace(c.start_date, '/', '-')) > date('now', 'localtime')
      AND NOT EXISTS (SELECT 1 FROM enemy_appearances a WHERE a.challenge_id = c.id)`, []);
  let cleaned = 0;
  for (const row of rows) {
    const floors = dbAll('SELECT id, enemies_data FROM spiral_abyss_floors WHERE challenge_id = ?', [row.id]);
    for (const floor of floors) {
      const next = stripStoredHpFromRefs(floor.enemies_data);
      if (next !== floor.enemies_data) {
        dbRun('UPDATE spiral_abyss_floors SET enemies_data = ? WHERE id = ?', [next, floor.id]);
        cleaned++;
      }
    }
  }
  dbRun("INSERT OR REPLACE INTO enemy_archive_meta (key, value) VALUES ('abyss_hp_prune_v1', ?)", [new Date().toISOString()]);
  if (cleaned) console.log(`[enemies] 已清理 ${cleaned} 条无玉璃来源的深渊血量（nanoka 测试服默认值不可信）`);
  return true;
}

// 启动时维护挑战敌情数据：
// 1) 深渊出场记录按起止日期重挂 challenge_id（同版本两期不能用 version 猜）；
// 2) 清理不可信的深渊 HP。
function maintainChallengeEnemyData() {
  if (!db) return;
  try {
    const hasChallenges = dbAll("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'challenges'", []).length > 0;
    if (!hasChallenges) return;
    const challenges = dbAll('SELECT id, type, version, start_date, end_date FROM challenges', []);
    if (!challenges.length) return;
    const matchChallenge = enemyCrawl.buildChallengeMatcher(challenges);
    const rows = dbAll("SELECT id, mode, version, period, challenge_id FROM enemy_appearances WHERE mode = 'spiral_abyss'", []);
    let remapped = 0;
    for (const row of rows) {
      const target = matchChallenge(row.mode, row.version, row.period);
      if (target != null && String(target) !== String(row.challenge_id ?? '')) {
        dbRun('UPDATE enemy_appearances SET challenge_id = ? WHERE id = ?', [target, row.id]);
        remapped++;
      }
    }
    if (remapped) console.log(`[enemies] 深渊出场记录按日期重挂：${remapped} 条`);
    const pruned = pruneUntrustedAbyssHp();
    if (remapped || pruned) {
      try { dbSave(); } catch (e) { console.warn('[enemies] 维护结果落盘失败:', e.message); }
    }
  } catch (e) {
    console.warn('[enemies] 维护挑战敌情数据失败:', e.message);
  }
}

function createNorthlandTables() {
  dbRun(`CREATE TABLE IF NOT EXISTS northland_entries (
    entry_key TEXT PRIMARY KEY,
    parent_key TEXT,
    level INTEGER NOT NULL DEFAULT 1,
    title TEXT NOT NULL,
    subtitle TEXT,
    path TEXT NOT NULL,
    content TEXT,
    summary TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    anchor TEXT,
    source_url TEXT,
    updated_at TEXT DEFAULT (datetime('now','localtime'))
  )`);
  dbRun('CREATE INDEX IF NOT EXISTS idx_northland_parent ON northland_entries(parent_key, sort_order)');
  dbRun('CREATE INDEX IF NOT EXISTS idx_northland_level ON northland_entries(level, sort_order)');
  dbRun(`CREATE TABLE IF NOT EXISTS northland_meta (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    source_page TEXT,
    source_url TEXT,
    revision TEXT,
    entry_count INTEGER DEFAULT 0,
    intro TEXT,
    last_synced_at TEXT,
    seed_version INTEGER DEFAULT 0
  )`);
  // 老库补列：内置种子版本，用于只修正旧版「详见词条」占位
  try {
    const metaCols = dbAll('PRAGMA table_info(northland_meta)', []);
    if (metaCols.length > 0 && !metaCols.some(col => col.name === 'seed_version')) {
      dbRun('ALTER TABLE northland_meta ADD COLUMN seed_version INTEGER DEFAULT 0');
    }
  } catch (e) { console.warn('[northland] add seed_version failed:', e.message); }
}

function insertNorthlandEntries(entries) {
  const stmt = db.prepare(`INSERT OR REPLACE INTO northland_entries
    (entry_key, parent_key, level, title, subtitle, path, content, summary, sort_order, anchor, source_url, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now','localtime'))`);
  try {
    for (const entry of entries || []) {
      if (!entry || !entry.key) continue;
      stmt.run([
        entry.key, entry.parent_key || '', Number(entry.level) || 1, entry.title || '',
        entry.subtitle || '', entry.path || entry.title || '', entry.content || '',
        entry.summary || '', Number(entry.sort_order) || 0, entry.anchor || '',
        entry.source_url || northlandCrawl.PAGE_URL,
      ]);
    }
  } finally {
    stmt.free();
  }
}

/** 判断正文是否还停留在 {{#section-h}} / 指针句未展开的占位 */
function hasUnresolvedNorthlandRef(content) {
  return northlandCrawl.hasUnresolvedNorthlandPointer(content);
}

/**
 * 只修正旧版内置种子里「转写未展开」的条目，不覆盖开发者同步/手工更新的其它正文。
 * 返回实际修正的条数。
 */
function repairNorthlandFromBundledSeed(seed, seedVersion) {
  const existingRows = dbAll('SELECT entry_key, content FROM northland_entries', []);
  const existingByKey = new Map(existingRows.map(row => [row.entry_key, row]));
  let changed = 0;

  db.exec('BEGIN');
  try {
    for (const entry of seed.entries || []) {
      if (!entry || !entry.key) continue;
      const current = existingByKey.get(entry.key);
      if (!current) {
        insertNorthlandEntries([entry]);
        changed++;
        continue;
      }
      const currentContent = String(current.content || '');
      const nextContent = String(entry.content || '');
      const currentUnresolved = hasUnresolvedNorthlandRef(currentContent);
      const nextUnresolved = hasUnresolvedNorthlandRef(nextContent);
      const grew = nextContent.length > currentContent.length + 40;
      const needsRepair =
        (!currentContent.trim() && nextContent.trim()) ||
        // 指针句已展开成正文：旧正文有指针、新种子里没有了
        (currentUnresolved && !nextUnresolved && grew) ||
        // 旧正文只是很短的一句占位（如「详见至冬」）：只要新种子明显更完整就替换
        (currentUnresolved && currentContent.trim().length < 60 && grew);
      if (!needsRepair) continue;
      dbRun(
        `UPDATE northland_entries
            SET content = ?, summary = ?, updated_at = datetime('now','localtime')
          WHERE entry_key = ?`,
        [nextContent, entry.summary || '', entry.key],
      );
      changed++;
    }

    const meta = dbAll('SELECT id FROM northland_meta WHERE id = 1', [])[0];
    if (meta) {
      dbRun('UPDATE northland_meta SET seed_version = ? WHERE id = 1', [seedVersion]);
    } else {
      dbRun(
        `INSERT INTO northland_meta (id, source_page, source_url, revision, entry_count, intro, last_synced_at, seed_version)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?)`,
        [
          seed.source?.page || northlandCrawl.PAGE_TITLE,
          seed.source?.url || northlandCrawl.PAGE_URL,
          seed.source?.revid || '',
          seed.entries?.length || 0,
          seed.intro || '',
          seed.generated_at || '',
          seedVersion,
        ],
      );
    }
    db.exec('COMMIT');
    return changed;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    throw e;
  }
}

/** 北陆图书馆：建表；空库导入内置词条，版本升级时修正旧版未展开的转写 */
function ensureNorthlandLibrary() {
  createNorthlandTables();
  const seed = readBundledJson('northland-seed.json');
  const existing = dbAll('SELECT COUNT(*) AS cnt FROM northland_entries', [])[0]?.cnt || 0;

  if (existing === 0) {
    if (!seed || !Array.isArray(seed.entries) || seed.entries.length === 0) return false;
    const seedVersion = Number(seed.seed_version) || 0;
    db.exec('BEGIN');
    try {
      insertNorthlandEntries(seed.entries);
      dbRun(
        `INSERT OR REPLACE INTO northland_meta (id, source_page, source_url, revision, entry_count, intro, last_synced_at, seed_version)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?)`,
        [
          seed.source?.page || northlandCrawl.PAGE_TITLE,
          seed.source?.url || northlandCrawl.PAGE_URL,
          seed.source?.revid || '',
          seed.entries.length,
          seed.intro || '',
          seed.generated_at || '',
          seedVersion,
        ],
      );
      db.exec('COMMIT');
      console.log(`[northland] 内置基准词条已导入：${seed.entries.length} 条（种子 v${seedVersion}）`);
      return true;
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      console.warn('[northland] 内置词条导入失败:', e.message);
      return false;
    }
  }

  if (!seed || !Array.isArray(seed.entries) || seed.entries.length === 0) return false;
  const seedVersion = Number(seed.seed_version) || 0;
  const meta = dbAll('SELECT seed_version FROM northland_meta WHERE id = 1', [])[0];
  const appliedVersion = Number(meta?.seed_version) || 0;
  if (seedVersion <= appliedVersion) return false;

  try {
    const changed = repairNorthlandFromBundledSeed(seed, seedVersion);
    console.log(`[northland] 内置种子 v${appliedVersion} → v${seedVersion}：修正未展开转写 ${changed} 条`);
    return true;
  } catch (e) {
    console.warn('[northland] 内置种子修正失败:', e.message);
    return false;
  }
}


// ─────────────────────────────────────────────────────────────
// 智慧宫 · 日月全事：内置离线快照 + 开发者模式在线同步
// 数据源：genshinlore.makotowu.cn（VitePress 静态站）
// ─────────────────────────────────────────────────────────────
function createWisehallTables() {
  dbRun(`CREATE TABLE IF NOT EXISTS wisehall_pages (
    page_key TEXT PRIMARY KEY,
    module TEXT NOT NULL DEFAULT '',
    kind TEXT DEFAULT '',
    title TEXT NOT NULL,
    subtitle TEXT,
    nation TEXT,
    icon TEXT,
    order_index INTEGER NOT NULL DEFAULT 0,
    summary TEXT,
    source_url TEXT,
    word_count INTEGER NOT NULL DEFAULT 0,
    section_count INTEGER NOT NULL DEFAULT 0,
    footnote_count INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT DEFAULT (datetime('now', 'localtime'))
  )`);
  dbRun('CREATE INDEX IF NOT EXISTS idx_wisehall_pages_module ON wisehall_pages(module, order_index)');

  dbRun(`CREATE TABLE IF NOT EXISTS wisehall_sections (
    section_key TEXT PRIMARY KEY,
    page_key TEXT NOT NULL,
    parent_key TEXT,
    level INTEGER NOT NULL DEFAULT 1,
    title TEXT,
    anchor TEXT,
    content TEXT,
    summary TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    word_count INTEGER NOT NULL DEFAULT 0
  )`);
  dbRun('CREATE INDEX IF NOT EXISTS idx_wisehall_sections_page ON wisehall_sections(page_key, sort_order)');

  dbRun(`CREATE TABLE IF NOT EXISTS wisehall_footnotes (
    page_key TEXT NOT NULL,
    n INTEGER NOT NULL,
    text TEXT,
    PRIMARY KEY (page_key, n)
  )`);

  dbRun(`CREATE TABLE IF NOT EXISTS wisehall_timeline (
    row_index INTEGER NOT NULL,
    col_start INTEGER NOT NULL,
    colspan INTEGER NOT NULL DEFAULT 1,
    nation TEXT,
    period TEXT,
    period_span INTEGER NOT NULL DEFAULT 1,
    subperiod TEXT,
    heading TEXT,
    items_json TEXT DEFAULT '[]',
    empty INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (row_index, col_start)
  )`);
  dbRun('CREATE INDEX IF NOT EXISTS idx_wisehall_timeline_nation ON wisehall_timeline(nation, row_index)');

  dbRun(`CREATE TABLE IF NOT EXISTS wisehall_meta (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    site_title TEXT,
    source_url TEXT,
    canonical TEXT,
    fetched_at TEXT,
    seed_version INTEGER NOT NULL DEFAULT 0,
    nations_json TEXT DEFAULT '[]',
    topics_json TEXT DEFAULT '[]',
    timeline_columns_json TEXT DEFAULT '[]',
    periods_json TEXT DEFAULT '[]',
    last_synced_at TEXT,
    page_count INTEGER NOT NULL DEFAULT 0,
    section_count INTEGER NOT NULL DEFAULT 0,
    source_kind TEXT NOT NULL DEFAULT 'seed'
  )`);
}

/** 把一份日月全事种子写进五张表（调用方负责事务与清表） */
function insertWisehallSeed(seed, options = {}) {
  const seedVersion = Number(options.seedVersion != null ? options.seedVersion : seed.seed_version) || 0;
  const sourceKind = options.sourceKind || 'seed';
  const pages = Array.isArray(seed.pages) ? seed.pages : [];
  const pageStmt = db.prepare(`INSERT OR REPLACE INTO wisehall_pages
    (page_key, module, kind, title, subtitle, nation, icon, order_index, summary, source_url, word_count, section_count, footnote_count)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const sectionStmt = db.prepare(`INSERT OR REPLACE INTO wisehall_sections
    (section_key, page_key, parent_key, level, title, anchor, content, summary, sort_order, word_count)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const footnoteStmt = db.prepare('INSERT OR REPLACE INTO wisehall_footnotes (page_key, n, text) VALUES (?, ?, ?)');
  const timelineStmt = db.prepare(`INSERT OR REPLACE INTO wisehall_timeline
    (row_index, col_start, colspan, nation, period, period_span, subperiod, heading, items_json, empty)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  let sectionCount = 0;
  try {
    for (const page of pages) {
      const sections = Array.isArray(page.sections) ? page.sections : [];
      pageStmt.run([
        page.page_key,
        page.module || '',
        page.kind || '',
        page.title || page.page_key,
        page.subtitle || '',
        page.nation || '',
        page.icon || '',
        Number(page.order_index) || 0,
        page.summary || '',
        page.source_url || '',
        Number(page.word_count) || 0,
        Number(page.section_count) || sections.length,
        Number(page.footnote_count) || 0,
      ]);
      for (const section of sections) {
        sectionStmt.run([
          section.section_key,
          section.page_key || page.page_key,
          section.parent_key || '',
          Number(section.level) || 1,
          section.title || '',
          section.anchor || '',
          section.content || '',
          section.summary || '',
          Number(section.sort_order) || 0,
          Number(section.word_count) || 0,
        ]);
        sectionCount += 1;
      }
      for (const footnote of Array.isArray(page.footnotes) ? page.footnotes : []) {
        footnoteStmt.run([page.page_key, Number(footnote.n) || 0, footnote.text || '']);
      }
    }

    const timeline = seed.timeline || {};
    for (const row of Array.isArray(timeline.rows) ? timeline.rows : []) {
      for (const cell of Array.isArray(row.cells) ? row.cells : []) {
        timelineStmt.run([
          Number(row.row_index) || 0,
          Number(cell.col_start) || 0,
          Number(cell.colspan) || 1,
          cell.nation || '',
          row.period || '',
          Number(row.period_span) || 1,
          row.subperiod || '',
          cell.heading || '',
          JSON.stringify(Array.isArray(cell.items) ? cell.items : []),
          cell.empty ? 1 : 0,
        ]);
      }
    }

    dbRun(
      `INSERT OR REPLACE INTO wisehall_meta
       (id, site_title, source_url, canonical, fetched_at, seed_version, nations_json, topics_json, timeline_columns_json, periods_json, last_synced_at, page_count, section_count, source_kind)
       VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        seed.site_title || '日月全事',
        seed.source?.url || wisehallCrawl.SITE,
        seed.source?.canonical || '',
        seed.generated_at || seed.source?.fetched_at || '',
        seedVersion,
        JSON.stringify(Array.isArray(seed.nations) ? seed.nations : []),
        JSON.stringify(Array.isArray(seed.topics) ? seed.topics : []),
        JSON.stringify(Array.isArray(timeline.columns) ? timeline.columns : []),
        JSON.stringify(Array.isArray(timeline.periods) ? timeline.periods : []),
        seed.generated_at || new Date().toISOString(),
        pages.length,
        sectionCount,
        sourceKind,
      ],
    );
  } finally {
    pageStmt.free();
    sectionStmt.free();
    footnoteStmt.free();
    timelineStmt.free();
  }
  return { pages: pages.length, sections: sectionCount };
}

function replaceWisehallData(seed, options = {}) {
  db.exec('BEGIN');
  try {
    dbRun('DELETE FROM wisehall_sections');
    dbRun('DELETE FROM wisehall_footnotes');
    dbRun('DELETE FROM wisehall_timeline');
    dbRun('DELETE FROM wisehall_pages');
    dbRun('DELETE FROM wisehall_meta');
    const stats = insertWisehallSeed(seed, options);
    db.exec('COMMIT');
    return stats;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    throw e;
  }
}

/**
 * 智慧宫·日月全事：建表；空库导入内置快照。
 * 开发者模式在线同步后 source_kind='sync'，此时不再被内置快照覆盖；
 * 只有内置快照本身（source_kind='seed'）才会随 seed_version 升级重建。
 */
function ensureWisehallLibrary() {
  createWisehallTables();
  const seed = readBundledJson('wisehall-seed.json');
  if (!seed || !Array.isArray(seed.pages) || seed.pages.length === 0) return false;
  const seedVersion = Number(seed.seed_version) || 0;
  const existing = dbAll('SELECT COUNT(*) AS cnt FROM wisehall_pages', [])[0]?.cnt || 0;

  if (existing === 0) {
    try {
      const stats = replaceWisehallData(seed, { seedVersion, sourceKind: 'seed' });
      console.log(`[wisehall] 内置日月全事已导入：${stats.pages} 篇 / ${stats.sections} 节（种子 v${seedVersion}）`);
      return true;
    } catch (e) {
      console.warn('[wisehall] 内置日月全事导入失败:', e.message);
      return false;
    }
  }

  const meta = dbAll('SELECT seed_version, source_kind FROM wisehall_meta WHERE id = 1', [])[0];
  if (!meta) return false;
  if (meta.source_kind === 'sync') return false;
  const appliedVersion = Number(meta.seed_version) || 0;
  if (seedVersion <= appliedVersion) return false;

  try {
    const stats = replaceWisehallData(seed, { seedVersion, sourceKind: 'seed' });
    console.log(`[wisehall] 内置快照 v${appliedVersion} → v${seedVersion}：${stats.pages} 篇 / ${stats.sections} 节`);
    return true;
  } catch (e) {
    console.warn('[wisehall] 内置快照升级失败:', e.message);
    return false;
  }
}

// ═════════════════════════════════════════════════════════════════
// 旅记 · 任务档案
// -----------------------------------------------------------------
// 目录（章节标题/图标/统计）在基准库 quest_catalog；
// 海量正文放在独立的 quest.db（用户可删、不受版本管理、不随基准库升级）。
// quest.db 不存在时板块仍可用，只提示未装载。
// ═════════════════════════════════════════════════════════════════

let questDb = null;
// 「章节 × 说话人」聚合索引的会话缓存（见 buildQuestSpeakerIndex）
let questSpeakerIndexCache = null;

function getQuestDbPath(dir) { return path.join(dir, 'quest.db'); }
function questDbTablesSql() {
  return [
    `CREATE TABLE IF NOT EXISTS quest_meta (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      source_url TEXT,
      fetched_at TEXT,
      chapter_count INTEGER NOT NULL DEFAULT 0,
      quest_count INTEGER NOT NULL DEFAULT 0,
      step_count INTEGER NOT NULL DEFAULT 0,
      line_count INTEGER NOT NULL DEFAULT 0,
      char_count INTEGER NOT NULL DEFAULT 0
    )`,
    `CREATE TABLE IF NOT EXISTS quest_chapters (
      id INTEGER PRIMARY KEY,
      type TEXT NOT NULL DEFAULT 'oq',
      chapter_num TEXT DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      icon TEXT DEFAULT '',
      route TEXT DEFAULT '',
      quest_count INTEGER NOT NULL DEFAULT 0,
      step_count INTEGER NOT NULL DEFAULT 0,
      line_count INTEGER NOT NULL DEFAULT 0,
      char_count INTEGER NOT NULL DEFAULT 0,
      synced_at TEXT DEFAULT ''
    )`,
    `CREATE TABLE IF NOT EXISTS quests (
      id INTEGER PRIMARY KEY,
      chapter_id INTEGER NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      description TEXT DEFAULT '',
      reward_json TEXT DEFAULT '[]',
      npc_json TEXT DEFAULT '[]',
      sort_index INTEGER NOT NULL DEFAULT 0,
      line_count INTEGER NOT NULL DEFAULT 0,
      char_count INTEGER NOT NULL DEFAULT 0
    )`,
    `CREATE TABLE IF NOT EXISTS quest_steps (
      step_key TEXT PRIMARY KEY,
      chapter_id INTEGER NOT NULL,
      quest_id INTEGER NOT NULL,
      step_index INTEGER NOT NULL DEFAULT 0,
      title TEXT DEFAULT '',
      description TEXT DEFAULT '',
      hidden INTEGER NOT NULL DEFAULT 0,
      lines_json TEXT DEFAULT '[]',
      line_count INTEGER NOT NULL DEFAULT 0,
      char_count INTEGER NOT NULL DEFAULT 0
    )`,
    'CREATE INDEX IF NOT EXISTS idx_quests_chapter ON quests(chapter_id)',
    'CREATE INDEX IF NOT EXISTS idx_quest_steps_quest ON quest_steps(quest_id)',
  ];
}

function runOnQuestDb(sql, params = []) {
  const replaced = _replaceParams(sql, params);
  const stmt = questDb.prepare(replaced);
  try { stmt.step(); } finally { stmt.free(); }
  return questDb.getRowsModified();
}

function createQuestDbTables() {
  if (!questDb) return;
  for (const sql of questDbTablesSql()) runOnQuestDb(sql);
  try {
    const cols = questDbAll('PRAGMA table_info(quests)', []);
    if (cols.length && !cols.some(c => c.name === 'sort_index')) {
      runOnQuestDb('ALTER TABLE quests ADD COLUMN sort_index INTEGER NOT NULL DEFAULT 0');
      console.log('[quest] added sort_index to quests');
    }
  } catch (_) {}
}

function saveQuestDb() {
  if (questDb && dbDir) {
    fs.writeFileSync(getQuestDbPath(dbDir), Buffer.from(questDb.export()));
  }
}

function closeQuestDb() {
  // 对话人索引跟着 quest.db 走：换库 / 同步 / 移除正文库后必须重算
  questSpeakerIndexCache = null;
  if (!questDb) return;
  try { saveQuestDb(); } catch (e) { console.warn('[quest] save failed:', e.message); }
  try { questDb.close(); } catch (_) {}
  questDb = null;
}

function openQuestDb(dir) {
  closeQuestDb();
  if (!dir) return;
  const p = getQuestDbPath(dir);
  if (!fs.existsSync(p)) { questDb = null; return; }
  try {
    const buf = fs.readFileSync(p);
    questDb = new SQL.Database(buf);
    createQuestDbTables();
    console.log('[quest] opened quest.db, size:', buf.length, 'bytes');
  } catch (e) {
    console.warn('[quest] open quest.db failed:', e.message);
    questDb = null;
  }
}

function questDbAll(sql, params = []) {
  if (!questDb) throw new Error('旅记数据库未装载');
  const replaced = _replaceParams(sql, params);
  const results = [];
  const stmt = questDb.prepare(replaced);
  try {
    while (stmt.step()) results.push(stmt.getAsObject());
  } finally { stmt.free(); }
  return results;
}

function questDbTotals() {
  if (!questDb) return { installed: false };
  const meta = questDbAll('SELECT * FROM quest_meta WHERE id = 1', [])[0] || null;
  const chapterCount = questDbAll('SELECT COUNT(*) AS cnt FROM quest_chapters', [])[0]?.cnt || 0;
  const questCount = questDbAll('SELECT COUNT(*) AS cnt FROM quests', [])[0]?.cnt || 0;
  const stepCount = questDbAll('SELECT COUNT(*) AS cnt FROM quest_steps', [])[0]?.cnt || 0;
  return { installed: true, meta, chapterCount, questCount, stepCount };
}

// ── 对话人索引（旅记目录搜索 / 全局搜索共用）──
// 说话人名只存在于 quest_steps.lines_json 里，基准库没有对应列，因此按需求
// 「章节 × 说话人」聚合一次台词数：全量 28 万条台词解析约 200–300ms，
// 结果按应用会话缓存，同步正文 / 换库 / 移除正文库后失效（见 closeQuestDb）。
function buildQuestSpeakerIndex() {
  if (questSpeakerIndexCache) return questSpeakerIndexCache;
  if (!questDb) return { installed: false, rows: [] };
  const chapterById = new Map();
  for (const row of questDbAll('SELECT id, title FROM quest_chapters', [])) {
    chapterById.set(String(row.id), row);
  }
  const byPair = new Map();
  const stmt = questDb.prepare('SELECT chapter_id, quest_id, lines_json FROM quest_steps');
  try {
    while (stmt.step()) {
      const row = stmt.getAsObject();
      let lines = [];
      try { lines = JSON.parse(row.lines_json || '[]'); } catch (_) { continue; }
      if (!Array.isArray(lines) || lines.length === 0) continue;
      const chapterId = String(row.chapter_id || '');
      const questId = String(row.quest_id || '');
      if (!chapterId) continue;
      for (const line of lines) {
        const role = line && typeof line.role === 'string' ? line.role.trim() : '';
        if (!role) continue;
        const key = `${chapterId}\u0000${role}`;
        let entry = byPair.get(key);
        if (!entry) {
          entry = { chapterId, role, lineCount: 0, quests: new Set() };
          byPair.set(key, entry);
        }
        entry.lineCount += 1;
        if (questId) entry.quests.add(questId);
      }
    }
  } finally { stmt.free(); }
  const rows = [...byPair.values()].map(entry => {
    const chapter = chapterById.get(entry.chapterId) || {};
    return {
      chapterId: entry.chapterId,
      chapterTitle: String(chapter.title || ''),
      role: entry.role,
      lineCount: entry.lineCount,
      questCount: entry.quests.size,
    };
  }).sort((a, b) => b.lineCount - a.lineCount || a.chapterId.localeCompare(b.chapterId, 'zh-Hans-CN') || a.role.localeCompare(b.role, 'zh-Hans-CN'));
  questSpeakerIndexCache = { installed: true, rows };
  console.log('[quest] speaker index:', rows.length, 'rows');
  return questSpeakerIndexCache;
}

// ── 目录（基准库）──
function createQuestCatalogTable() {
  dbRun(`CREATE TABLE IF NOT EXISTS quest_catalog (
    id INTEGER PRIMARY KEY,
    type TEXT NOT NULL DEFAULT 'oq',
    chapter_num TEXT DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    icon TEXT DEFAULT '',
    image_title TEXT DEFAULT '',
    route TEXT DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    quest_titles_json TEXT DEFAULT '[]',
    quest_count INTEGER NOT NULL DEFAULT 0,
    step_count INTEGER NOT NULL DEFAULT 0,
    line_count INTEGER NOT NULL DEFAULT 0,
    char_count INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT DEFAULT ''
  )`);
  dbRun('CREATE INDEX IF NOT EXISTS idx_quest_catalog_type ON quest_catalog(type, sort_order)');
}

function insertQuestCatalog(chapters) {
  const stmt = db.prepare(`INSERT OR REPLACE INTO quest_catalog
    (id, type, chapter_num, title, icon, image_title, route, sort_order, quest_titles_json, quest_count, step_count, line_count, char_count, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  try {
    for (const c of chapters) {
      const titles = Array.isArray(c.quest_titles) ? c.quest_titles : [];
      stmt.run([
        Number(c.id) || 0, String(c.type || 'oq'), String(c.chapterNum || ''), String(c.chapterTitle || ''),
        String(c.chapterIcon || ''), String(c.chapterImageTitle || ''), String(c.route || ''),
        Number(c.sort_order) || 0, JSON.stringify(titles), Number(c.quest_count) || 0,
        Number(c.step_count) || 0, Number(c.line_count) || 0, Number(c.char_count) || 0,
        new Date().toISOString(),
      ]);
    }
  } finally { stmt.free(); }
}

/**
 * 旅记目录：从 electron/quest-catalog.json 补齐缺失章节。
 * 只在表为空时全量导入已经不够：新版本剧情会往目录里加章节，
 * 老用户的基准库必须也能拿到新增行，否则同步正文时根本不会抓新章节。
 * 已有行的统计（同步回填的 quest_count / step_count 等）保持不动。
 */
function ensureQuestLibrary() {
  createQuestCatalogTable();
  let seededCatalog = false;
  const seed = readBundledJson('quest-catalog.json');
  const chapters = Array.isArray(seed?.chapters) ? seed.chapters : [];
  if (chapters.length) {
    const existing = new Set(dbAll('SELECT id FROM quest_catalog', []).map(row => Number(row.id)));
    const missing = chapters.filter(chapter => !existing.has(Number(chapter.id)));
    if (missing.length) {
      try {
        db.run('BEGIN');
        insertQuestCatalog(missing);
        db.run('COMMIT');
        seededCatalog = true;
        console.log(`[quest] 旅记目录已补齐：新增 ${missing.length} 章（目录共 ${chapters.length} 章）`);
      } catch (e) {
        try { db.run('ROLLBACK'); } catch (_) {}
        console.warn('[quest] 旅记目录补齐失败:', e.message);
      }
    }
  }

  let seededBody = false;
  if (!questDb && dbDir && !fs.existsSync(getQuestDbPath(dbDir))) {
    const seed = readBundledJson('quest-seed.json');
    if (seed && Array.isArray(seed.chapters) && seed.chapters.length) {
      try {
        const tmp = new SQL.Database();
        questDb = tmp;
        createQuestDbTables();
        insertQuestChaptersToQuestDb(seed.chapters, seed.source || {});
        saveQuestDb();
        questDb.close();
        questDb = null;
        openQuestDb(dbDir);
        seededBody = true;
        console.log(`[quest] 内置旅记正文已生成 quest.db：${seed.chapters.length} 章`);
      } catch (e) {
        console.warn('[quest] 内置旅记正文导入失败:', e.message);
        if (questDb) { try { questDb.close(); } catch (_) {} questDb = null; }
      }
    }
  }
  return { seededCatalog, seededBody };
}

// 旅记奖励名称：站点只给 icon/id，没有 name；从基准库反查
const QUEST_REWARD_PSEUDO_NAMES = new Map([
  ['101', '角色经验'],
  ['102', '冒险阅历'],
  ['201', '原石'],
  ['202', '摩拉'],
])
let questRewardNameIndex = null
function normalizeRewardIconKey(value) {
  return String(value || '')
    .replace(/^UI_Gacha_/, '')
    .replace(/^UI_/, '')
    .replace(/\.(png|webp|jpe?g)$/i, '')
}
function getQuestRewardNameIndex() {
  if (questRewardNameIndex) return questRewardNameIndex
  const index = new Map(QUEST_REWARD_PSEUDO_NAMES)
  const add = (name, image) => {
    const key = normalizeRewardIconKey(image)
    if (name && key && !index.has(key)) index.set(key, name)
  }
  try {
    for (const row of dbAll('SELECT name_zh, image FROM materials WHERE image IS NOT NULL')) add(row.name_zh, row.image)
  } catch (_) {}
  try {
    for (const row of dbAll('SELECT name_zh, image FROM weapons WHERE image IS NOT NULL')) add(row.name_zh, row.image)
  } catch (_) {}
  try {
    for (const row of dbAll('SELECT name_zh, image FROM foods WHERE image IS NOT NULL')) add(row.name_zh, row.image)
  } catch (_) {}
  try {
    for (const row of dbAll('SELECT name_zh, image FROM books WHERE image IS NOT NULL')) add(row.name_zh, row.image)
  } catch (_) {}
  try {
    for (const row of dbAll('SELECT name_zh, image FROM artifacts WHERE image IS NOT NULL')) add(row.name_zh, row.image)
  } catch (_) {}
  try {
    for (const row of dbAll('SELECT name_zh, image FROM food_variants WHERE image IS NOT NULL')) add(row.name_zh, row.image)
  } catch (_) {}
  try {
    for (const row of dbAll('SELECT name_zh, card_art FROM characters WHERE card_art IS NOT NULL')) {
      add(row.name_zh, row.card_art)
      const key = normalizeRewardIconKey(row.card_art)
      if (key) add(row.name_zh, key + '_Card')
    }
  } catch (_) {}
  questRewardNameIndex = index
  return index
}
function resolveQuestRewardName(item) {
  if (!item) return ''
  if (item.name) return item.name
  const index = getQuestRewardNameIndex()
  return index.get(normalizeRewardIconKey(item.icon)) || index.get(String(item.id || '')) || ''
}
function enrichQuestRewardList(list) {
  if (!Array.isArray(list)) return []
  return list.map(item => (item && typeof item === 'object')
    ? { ...item, name: resolveQuestRewardName(item) }
    : item)
}

function insertQuestChaptersToQuestDb(chapters, source = {}) {
  const chapterStmt = questDb.prepare(`INSERT OR REPLACE INTO quest_chapters
    (id, type, chapter_num, title, icon, route, quest_count, step_count, line_count, char_count, synced_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const questStmt = questDb.prepare(`INSERT OR REPLACE INTO quests
    (id, chapter_id, title, description, reward_json, npc_json, sort_index, line_count, char_count)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const stepStmt = questDb.prepare(`INSERT OR REPLACE INTO quest_steps
    (step_key, chapter_id, quest_id, step_index, title, description, hidden, lines_json, line_count, char_count)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const now = new Date().toISOString();
  let questTotal = 0, stepTotal = 0, lineTotal = 0, charTotal = 0;
  try {
    for (const chapter of chapters) {
      const quests = Array.isArray(chapter.quests) ? chapter.quests : [];
      let cLines = 0, cChars = 0, cSteps = 0;
      for (let qi = 0; qi < quests.length; qi++) {
        const quest = quests[qi];
        const steps = Array.isArray(quest.steps) ? quest.steps : [];
        questStmt.run([
          Number(quest.id) || 0, Number(chapter.id) || 0, String(quest.title || ''),
          String(quest.description || ''), JSON.stringify(enrichQuestRewardList(quest.reward)), JSON.stringify(quest.npcList || []),
          Number.isFinite(Number(quest.sortIndex)) ? Number(quest.sortIndex) : qi,
          Number(quest.lineCount) || 0, Number(quest.charCount) || 0,
        ]);
        for (let i = 0; i < steps.length; i++) {
          const step = steps[i];
          const lines = Array.isArray(step.lines) ? step.lines : [];
          stepStmt.run([
            `${chapter.id}:${quest.id}:${i}`, Number(chapter.id) || 0, Number(quest.id) || 0, i,
            String(step.title || ''), String(step.description || ''), step.hidden ? 1 : 0,
            JSON.stringify(lines), lines.length, Number(step.charCount) || 0,
          ]);
          cLines += lines.length; cChars += Number(step.charCount) || 0; cSteps += 1;
        }
        questTotal += 1; stepTotal += steps.length;
      }
      lineTotal += cLines; charTotal += cChars;
      chapterStmt.run([
        Number(chapter.id) || 0, String(chapter.type || 'oq'), String(chapter.chapterNum || ''),
        String(chapter.chapterTitle || ''), String(chapter.chapterIcon || ''), String(chapter.route || ''),
        quests.length, cSteps, cLines, cChars, now,
      ]);
    }
    const metaStmt = questDb.prepare(`INSERT OR REPLACE INTO quest_meta
      (id, source_url, fetched_at, chapter_count, quest_count, step_count, line_count, char_count)
      VALUES (1, ?, ?, ?, ?, ?, ?, ?)`);
    try {
      // 增量同步只写入缺失章节，meta 必须按库内现有数据重算，不能再用本批统计，
      // 否则已有章节的统计会被整批覆盖掉。
      const totals = questDbAll(`SELECT
        (SELECT COUNT(*) FROM quest_chapters) AS chapters,
        (SELECT COUNT(*) FROM quests) AS quests,
        (SELECT COUNT(*) FROM quest_steps) AS steps,
        (SELECT COALESCE(SUM(line_count), 0) FROM quest_steps) AS lines,
        (SELECT COALESCE(SUM(char_count), 0) FROM quest_steps) AS chars`, [])[0] || {};
      metaStmt.run([
        String(source.url || `${questCrawl.SITE}/chs/archive/quest`), now,
        Number(totals.chapters) || 0, Number(totals.quests) || 0,
        Number(totals.steps) || 0, Number(totals.lines) || 0, Number(totals.chars) || 0,
      ]);
    } finally { metaStmt.free(); }
  } finally {
    chapterStmt.free(); questStmt.free(); stepStmt.free();
  }
  return { chapters: chapters.length, quests: questTotal, steps: stepTotal, lines: lineTotal, chars: charTotal };
}

async function fetchQuestJson(url, timeoutMs = 45000) {
  const text = await fetchText(url, timeoutMs);
  try { return JSON.parse(text); }
  catch (e) { throw new Error(`返回不是合法 JSON（${text.slice(0, 80)}…）`); }
}

/**
 * 同步前先拉一次线上目录索引，把 yatta 新发布的章节补进基准库。
 * 只插入本地没有的 id，避免覆盖已有章节的同步统计；索引请求带 vh
 * 时间戳，绕过 yatta CDN 对同一 URL 长达 16 天的缓存。
 */
async function refreshQuestCatalogFromSite() {
  if (!db) throw new Error('基准库尚未初始化');
  createQuestCatalogTable();
  const payload = await fetchQuestJson(questCrawl.questIndexUrl(), 90000);
  const index = questCrawl.parseQuestIndex(payload);
  if (!index.total) throw new Error('线上目录为空');
  const existing = dbAll('SELECT id FROM quest_catalog', []).map(row => Number(row.id));
  const added = questCrawl.selectNewCatalogChapters(index.chapters, existing);
  if (added.length) {
    dbRun('BEGIN');
    try {
      insertQuestCatalog(added);
      dbRun('COMMIT');
    } catch (e) {
      try { dbRun('ROLLBACK'); } catch (_) {}
      throw e;
    }
    dbSave();
    console.log(`[quest] 线上目录新增 ${added.length} 章（共 ${index.total} 章）`);
  }
  return { total: index.total, added: added.length, counts: index.counts };
}

/**
 * 开发者模式：抓取章节正文写入 quest.db。
 * 默认只补正文库缺失的章节（已同步的章节不重复下载）；
 * options.full === true 时全量重爬并覆盖 quest.db（失败会保留旧库）。
 * 两种模式都会先检查线上目录，确保 yatta 新章节能进入本次同步范围。
 */
async function syncQuestArchive(onProgress, options = {}) {
  const full = options.full === true;
  let catalog = { refreshed: false, total: 0, added: 0 };
  try {
    onProgress?.({ phase: 'catalog' });
    catalog = { ...(await refreshQuestCatalogFromSite()), refreshed: true };
    onProgress?.({ phase: 'catalog', done: true, added: catalog.added, total: catalog.total });
  } catch (e) {
    // 目录检查失败不阻断正文同步：本地已有目录仍可补齐缺失正文。
    catalog.error = e.message;
    console.warn('[quest] 线上目录检查失败:', e.message);
  }
  const rows = dbAll('SELECT id FROM quest_catalog ORDER BY sort_order', []);
  if (!rows.length) throw new Error('旅记目录为空，请先导入 electron/quest-catalog.json');

  // 已同步章节以 quest.db 的 quest_chapters 为准；正文库未装载时全部视为缺失。
  let syncedIds = new Set();
  if (!full && questDb) {
    try {
      syncedIds = new Set(questDbAll('SELECT id FROM quest_chapters', []).map(row => Number(row.id)));
    } catch (_) {}
  }
  const { targets, upToDate } = questCrawl.selectQuestSyncTargets(rows, syncedIds, { full });
  if (upToDate) {
    return {
      success: true, mode: 'missing', upToDate: true,
      chapters: 0, quests: 0, steps: 0, lines: 0, chars: 0,
      failures: 0, total: 0, assets: {}, catalog,
    };
  }

  const total = targets.length;
  const mode = full ? 'full' : 'missing';
  onProgress?.({ phase: 'chapters', mode, done: 0, total, fetched: 0, failures: 0 });
  const chapters = [];
  let failures = 0;

  const prevQuestDb = questDb;
  let nextDb;
  try {
    if (!full) {
      // 在现有正文库上合并：优先导出内存中的库，避免读到尚未落盘的旧文件。
      const existing = questDb
        ? questDb.export()
        : (dbDir && fs.existsSync(getQuestDbPath(dbDir)) ? fs.readFileSync(getQuestDbPath(dbDir)) : null);
      nextDb = existing ? new SQL.Database(existing) : new SQL.Database();
    } else {
      nextDb = new SQL.Database();
    }
    questDb = nextDb;
    createQuestDbTables();
    // 并发抓取：单章约 40KB，串行会拖到 20 分钟以上；4 路并发 + 短间隔
    const CONCURRENCY = 4;
    let cursor = 0;
    let completed = 0;
    const worker = async () => {
      while (true) {
        const index = cursor;
        cursor += 1;
        if (index >= targets.length) return;
        const id = Number(targets[index].id);
        try {
          const payload = await fetchQuestJson(`${questCrawl.SITE}/api/v2/chs/quest/${id}`);
          chapters.push(questCrawl.parseQuestDetail(payload));
        } catch (e) {
          failures += 1;
          console.warn(`[quest] 章节 ${id} 抓取失败:`, e.message);
        }
        completed += 1;
        if (completed % 5 === 0 || completed === total) {
          try { onProgress?.({ done: completed, total, fetched: chapters.length, failures, mode }); } catch (_) {}
        }
        await new Promise(r => setTimeout(r, 40));
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));

    if (!chapters.length) {
      throw new Error(`全部章节抓取失败（${failures}/${total}），已中止，未改动现有正文库`);
    }
    // 全量重爬要防止上游异常导致大半个库被清空；增量只要求至少成功一章。
    if (full && chapters.length < Math.min(30, Math.floor(total * 0.5))) {
      throw new Error(`成功章节过少（${chapters.length}/${total}），已中止，未覆盖旧库`);
    }
    const stats = insertQuestChaptersToQuestDb(chapters, { url: `${questCrawl.SITE}/chs/archive/quest` });

    // 目录统计回填
    const upd = db.prepare('UPDATE quest_catalog SET quest_count = ?, step_count = ?, line_count = ?, char_count = ?, quest_titles_json = ?, updated_at = ? WHERE id = ?');
    try {
      for (const chapter of chapters) {
        upd.run([
          chapter.stats.questCount, chapter.stats.stepCount, chapter.stats.lineCount, chapter.stats.charCount,
          JSON.stringify(chapter.quests.map(q => q.title).filter(Boolean)), new Date().toISOString(), chapter.id,
        ]);
      }
    } finally { upd.free(); }

    const data = nextDb.export();
    fs.writeFileSync(getQuestDbPath(dbDir), Buffer.from(data));
    try { nextDb.close(); } catch (_) {}
    questDb = null;
    openQuestDb(dbDir);
    dbSave();
    // 同步正文时一并把章节 / 奖励图标补进图包（已有资源直接复用）。
    const chapterIcons = [...new Set(chapters.map(c => c.chapterIcon).filter(Boolean))]
    const rewardIcons = [...new Set(chapters.flatMap(c => (c.quests || []).flatMap(q => (q.reward || []).map(r => r.icon))).filter(Boolean))]
    const assets = await ensureQuestImages({ chapterIcons, rewardIcons }).catch(e => ({ error: e.message }))
    return { success: true, mode, upToDate: false, ...stats, failures, total, assets, catalog }
  } catch (e) {
    try { if (nextDb) nextDb.close(); } catch (_) {}
    questDb = prevQuestDb;
    throw e;
  }
}

ipcMain.handle('quest-catalog-list', () => {
  const rows = dbAll('SELECT * FROM quest_catalog ORDER BY sort_order', []);
  return { chapters: rows };
});

ipcMain.handle('quest-db-status', () => {
  const totals = questDbTotals();
  // 目录里尚未同步正文的章节数：目录页据此显示「待补 N 章」并决定默认同步范围。
  let catalogCount = 0;
  let missingCount = 0;
  try {
    const catalog = dbAll('SELECT id FROM quest_catalog', []);
    catalogCount = catalog.length;
    const synced = new Set(questDb ? questDbAll('SELECT id FROM quest_chapters', []).map(row => Number(row.id)) : []);
    missingCount = catalog.reduce((sum, row) => sum + (synced.has(Number(row.id)) ? 0 : 1), 0);
  } catch (_) {}
  return { ...totals, catalogCount, missingCount, path: dbDir ? getQuestDbPath(dbDir) : '' };
});

// 旅记对话人索引：目录页搜索「说话人」、全局搜索的「对话人」结果都读它。
// 正文不在内存索引里（28 万条台词），这里只返回聚合后的小表（约 1 万行）。
ipcMain.handle('quest-speaker-index', () => {
  try {
    return buildQuestSpeakerIndex();
  } catch (e) {
    console.warn('[quest] speaker index failed:', e.message);
    return { installed: !!questDb, rows: [] };
  }
});

// 旅记正文检索：全局搜索每次敲字按需扫 quest.db，不把 640 万字塞进内存索引。
// 返回的是「章节 / 步骤 / 任务简介」的小结果集，正文片段已在主进程截好。
ipcMain.handle('quest-content-search', (_event, payload = {}) => {
  const query = typeof payload?.query === 'string' ? payload.query : '';
  if (!questDb) return { installed: false, query, terms: [], hits: [], truncated: false };
  try {
    return questContentSearch.search(questDbAll, query, { limit: payload?.limit });
  } catch (e) {
    console.warn('[quest] content search failed:', e.message);
    return { installed: true, query, terms: [], hits: [], truncated: false, error: e.message };
  }
});

ipcMain.handle('quest-detail', (event, chapterId) => {
  const id = Number(chapterId) || 0;
  if (!questDb) return { installed: false, chapter: null, quests: [] };
  const chapter = questDbAll('SELECT * FROM quest_chapters WHERE id = ?', [id])[0] || null;
  if (!chapter) return { installed: true, chapter: null, quests: [] };
  const quests = questDbAll('SELECT * FROM quests WHERE chapter_id = ? ORDER BY sort_index, id', [id]).map(q => {
    try {
      q.reward_json = JSON.stringify(enrichQuestRewardList(JSON.parse(q.reward_json || '[]')))
    } catch (_) {}
    return q
  });
  const steps = questDbAll('SELECT * FROM quest_steps WHERE chapter_id = ? ORDER BY quest_id, step_index', [id]);
  const byQuest = new Map();
  for (const step of steps) {
    const list = byQuest.get(step.quest_id) || [];
    list.push(step);
    byQuest.set(step.quest_id, list);
  }
  return {
    installed: true,
    chapter,
    quests: quests.map(q => ({ ...q, steps: byQuest.get(q.id) || [] })),
  };
});

ipcMain.handle('quest-sync', async (event, options = {}) => {
  if (!devMode) return { success: false, error: '仅开发者模式可从 gi.yatta.moe 同步任务正文' };
  if (!dbDir) return { success: false, error: '数据库目录尚未初始化' };
  const full = !!(options && typeof options === 'object' && options.full === true);
  try {
    const result = await syncQuestArchive((progress) => {
      try { event.sender.send('quest-sync-progress', progress); } catch (_) {}
    }, { full });
    return result;
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('quest-ensure-images', async (_event, payload = {}) => {
  if (!dbDir) return { success: false, error: '数据库目录尚未初始化' }
  try {
    const stats = await ensureQuestImages(payload || {})
    return { success: true, ...stats }
  } catch (e) {
    return { success: false, error: e.message }
  }
});

ipcMain.handle('quest-db-remove', () => {
  if (!devMode) return { success: false, error: '仅开发者模式可移除旅记数据库' };
  if (!dbDir) return { success: false, error: '数据库目录尚未初始化' };
  try {
    closeQuestDb();
    const p = getQuestDbPath(dbDir);
    if (fs.existsSync(p)) fs.unlinkSync(p);
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

/** AI 专用：只读查询 quest.db（独立库，不能与基准库 JOIN）。 */
ipcMain.handle('quest-query', (event, sql, options = {}) => {
  if (!questDb) return { ok: false, error: '旅记数据库未装载（旅记 → 同步或导入 quest.db 后可用）' };
  try {
    const safeSql = validateAiQuery(sql);
    const rows = questDbAll(safeSql);
    const capped = capQueryRows(rows, options.maxCellChars);
    return { ok: true, rows: capped.rows, truncated: capped.truncated, rowCount: rows.length };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

/** 联网抓取并组装一份日月全事种子（供开发者模式同步使用） */
async function fetchWisehallSeed() {
  const { SITE, PAGE_SPECS, chunkPathFromHtml, parseArticlePage, buildSeed } = wisehallCrawl;
  const fetchedAt = new Date().toISOString();

  async function loadLanding(urlPath) {
    const html = await fetchText(`${SITE}${urlPath}`, 45000);
    let chunk = '';
    const chunkUrl = chunkPathFromHtml(html);
    if (chunkUrl) {
      try { chunk = await fetchText(chunkUrl, 45000); } catch (e) {
        console.warn('[wisehall] 首页 chunk 抓取失败:', e.message);
      }
    }
    return { html, chunk };
  }

  const basiclore = await loadLanding('/basiclore.html');
  const nations = await loadLanding('/nations.html');
  const articles = [];
  for (const spec of PAGE_SPECS) {
    if (spec.kind === 'timeline') continue;
    const html = await fetchText(`${SITE}${spec.url_path}`, 45000);
    const chunkUrl = chunkPathFromHtml(html);
    let chunk = '';
    if (chunkUrl) {
      try { chunk = await fetchText(chunkUrl, 45000); } catch (e) {
        console.warn(`[wisehall] ${spec.page_key} chunk 抓取失败（脚注正文缺失）:`, e.message);
      }
    }
    const page = parseArticlePage(html, spec, chunk);
    if (!page.title || !page.sections.length) throw new Error(`${spec.page_key} 解析为空`);
    articles.push({ page });
    console.log(`[wisehall] ✓ ${spec.page_key} ${page.title} ${page.sections.length} 节`);
    await new Promise(resolve => setTimeout(resolve, 220));
  }

  const timelineHtml = await fetchText(`${SITE}/timeline.html`, 45000);
  const seed = buildSeed({
    articles,
    basicloreHtml: basiclore.html,
    basicloreChunk: basiclore.chunk,
    nationsHtml: nations.html,
    timelineHtml,
    generatedAt: fetchedAt,
  });
  seed.seed_version = 0;
  seed.source.fetched_at = fetchedAt;
  return seed;
}

// ═══════════════════════════════════════════════════════════
// 角色语音在线音频（米游社观测枢）
// 音频表优先读构建期产物 character-voice-audio-seed.json：
//   { characters: [{ name, entry_page_id, source_url, languages, voices: [{ title, key, audio: { zh, ja, en, ko } }] }] }
// 种子没有的新角色，运行期按角色名从观测枢补抓，并写入
// <userData>/character-voice-audio-cache.json；下次打开直接命中缓存。
// ═══════════════════════════════════════════════════════════
let _voiceAudioSeed = null;
let _voiceAudioByName = null;
let _voiceAudioCache = null;
const _voiceAudioFetching = new Map();

function getVoiceAudioSeed() {
  if (_voiceAudioSeed !== null) return _voiceAudioSeed;
  const seed = readBundledJson('character-voice-audio-seed.json');
  if (seed && Array.isArray(seed.characters)) {
    _voiceAudioSeed = seed;
    _voiceAudioByName = new Map(seed.characters.map(item => [String(item.name || '').trim(), item]));
  } else {
    _voiceAudioSeed = false;
  }
  return _voiceAudioSeed;
}

function getVoiceAudioCachePath() {
  return voiceAudioOnline.voiceAudioCacheFile(app.getPath('userData'));
}

function getVoiceAudioCache() {
  if (_voiceAudioCache) return _voiceAudioCache;
  _voiceAudioCache = voiceAudioOnline.readVoiceAudioCache(getVoiceAudioCachePath());
  return _voiceAudioCache;
}

function saveVoiceAudioCache() {
  try {
    voiceAudioOnline.writeVoiceAudioCache(getVoiceAudioCachePath(), getVoiceAudioCache());
  } catch (e) {
    console.warn('[voice-audio] 缓存写入失败:', e.message);
  }
}

function getCharacterVoiceAudio(characterName) {
  const name = String(characterName || '').trim();
  if (!name) return null;
  const seed = getVoiceAudioSeed();
  const seedEntry = seed ? _voiceAudioByName?.get(name) : null;
  const cacheEntry = voiceAudioOnline.getVoiceAudioCacheEntry(getVoiceAudioCache(), name);
  return voiceAudioOnline.pickVoiceAudioEntry(seedEntry, cacheEntry, seed?.generated_at);
}

/** 运行期补抓一个角色；无本地语音时按标题索引，有本地语音时按标题+台词对齐。 */
async function fetchAndCacheCharacterVoiceAudio(characterName, localVoices = [], options = {}) {
  const name = String(characterName || '').trim();
  if (!name) throw new Error('角色名不能为空');
  const fetchOnce = async () => {
    const entry = await voiceAudioOnline.fetchCharacterVoiceAudio({
      name,
      localVoices,
      fetchImpl: (targetUrl, init) => net.fetch(targetUrl, init),
      timeoutMs: options.timeoutMs || 30000,
      retries: options.retries ?? 2,
    });
    if (voiceAudioOnline.putVoiceAudioCacheEntry(getVoiceAudioCache(), entry)) {
      saveVoiceAudioCache();
    }
    return entry;
  };

  // 页面打开时的自动补抓按角色名合并并发；爬虫带本地语音时各自抓各自的。
  if (Array.isArray(localVoices) && localVoices.length > 0) return fetchOnce();
  const pending = _voiceAudioFetching.get(name);
  if (pending) return pending;
  const promise = fetchOnce().finally(() => _voiceAudioFetching.delete(name));
  _voiceAudioFetching.set(name, promise);
  return promise;
}

function createCharacterVoiceTable() {
  dbRun(`CREATE TABLE IF NOT EXISTS character_voices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    category TEXT NOT NULL DEFAULT '角色语音',
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    sort_order INTEGER DEFAULT 0,
    source_url TEXT
  )`);
  dbRun('CREATE INDEX IF NOT EXISTS idx_character_voices_char ON character_voices(character_id, sort_order)');
  dbRun('CREATE INDEX IF NOT EXISTS idx_character_voices_category ON character_voices(character_id, category)');
}

/** 角色语音：建表；表为空时导入内置基准语音文字 */
function ensureCharacterVoices() {
  createCharacterVoiceTable();
  const existing = dbAll('SELECT COUNT(*) AS cnt FROM character_voices', [])[0]?.cnt || 0;
  if (existing > 0) return false;
  const seed = readBundledJson('character-voices-seed.json');
  if (!seed || !Array.isArray(seed.characters) || seed.characters.length === 0) return false;
  const chars = dbAll('SELECT id, name_zh FROM characters', []);
  const byName = new Map(chars.map(c => [c.name_zh, c.id]));
  let inserted = 0;

  db.exec('BEGIN');
  try {
    const stmt = db.prepare('INSERT INTO character_voices (character_id, category, title, content, sort_order, source_url) VALUES (?, ?, ?, ?, ?, ?)');
    try {
      for (const item of seed.characters) {
        const characterId = byName.get(item.name);
        if (!characterId) continue;
        for (const voice of item.voices || []) {
          if (!voice || !voice.content) continue;
          stmt.run([characterId, voice.category || '角色语音', voice.title || '未命名', voice.content, voice.sort_order || 0, item.source_url || '']);
          inserted++;
        }
      }
    } finally {
      stmt.free();
    }
    db.exec('COMMIT');
    console.log(`[voices] 内置角色语音已导入：${inserted} 条`);
    return true;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    console.warn('[voices] 内置语音导入失败:', e.message);
    return false;
  }
}

/** 去掉 wiki 富文本标记，只保留文字（挑战 Buff 等纯文本字段用） */
function stripPlainMarkup(text) {
  if (!text || typeof text !== 'string') return text || '';
  return text
    .replace(/\[color=(?:#[0-9a-fA-F]{3,8}|[a-zA-Z]+)\]/g, '')
    .replace(/\[\/color\]/g, '')
    .replace(/\[b\]/g, '').replace(/\[\/b\]/g, '')
    .replace(/\[i\]/g, '').replace(/\[\/i\]/g, '')
    .replace(/\[note="[^"]*"\]/g, '').replace(/\[\/note\]/g, '');
}

function migrateSchema() {
  if (!db) return;  try {
    // 确保表已存在（全新内存数据库在 schema.sql 执行前还没有表）
    const tableExists = dbAll("SELECT name FROM sqlite_master WHERE type='table' AND name='game_data'", []).length > 0;
    if (!tableExists) return;
    ensureCombatTables(db);

    // 老库补列：perilous_trail_bosses.resistances 是后加字段（幽境危战抗性），
    // 全新库由 schema.sql 创建；老库如果直接从 seed 升级会报 no column。
    try {
      const perilousCols = dbAll('PRAGMA table_info(perilous_trail_bosses)', []);
      if (perilousCols.length) {
        for (const [name, type] of [['resistances', 'TEXT'], ['hidden_info', 'TEXT']]) {
          if (!perilousCols.some((col) => col.name === name)) {
            console.log(`[migrate] adding ${name} column to perilous_trail_bosses`);
            dbRun(`ALTER TABLE perilous_trail_bosses ADD COLUMN ${name} ${type}`);
          }
        }
      }
    } catch (e) {
      console.warn('[migrate] perilous_trail_bosses columns:', e.message);
    }

    // 检查 game_data 表是否有 images 列，没有则添加
    const cols = dbAll('PRAGMA table_info(game_data)', []);
    const hasImages = cols.some(c => c.name === 'images');
    if (!hasImages) {
      console.log('[migrate] adding images column to game_data');
      dbRun('ALTER TABLE game_data ADD COLUMN images TEXT');
    }
    const hasTables = cols.some(c => c.name === 'tables');
    if (!hasTables) {
      console.log('[migrate] adding tables column to game_data');
      dbRun('ALTER TABLE game_data ADD COLUMN tables TEXT');
    }

    // Create websites table if not exists (added after initial release)
    dbRun(`CREATE TABLE IF NOT EXISTS websites (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title_zh TEXT NOT NULL,
      url TEXT NOT NULL,
      description_zh TEXT,
      icon TEXT,
      image TEXT,
      sort_order INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT DEFAULT (datetime('now', 'localtime'))
    )`);

    // related_links 表（游戏数据/角色/武器/圣遗物/材料之间的关联）
    dbRun(`CREATE TABLE IF NOT EXISTS related_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_type TEXT NOT NULL,
      source_id INTEGER NOT NULL,
      target_type TEXT NOT NULL,
      target_id INTEGER NOT NULL,
      label TEXT,
      sort_order INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now', 'localtime'))
    )`);
    try { db.exec('CREATE INDEX IF NOT EXISTS idx_related_source ON related_links(source_type, source_id)'); } catch (_) {}
    try { db.exec('CREATE INDEX IF NOT EXISTS idx_related_target ON related_links(target_type, target_id)'); } catch (_) {}

    // character_related_effects（角色相关效果预设）
    dbRun(`CREATE TABLE IF NOT EXISTS character_related_effects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      sort_order INTEGER DEFAULT 0
    )`);

    // 食物板块（foods / food_variants / food_materials）—— 老库开机自动补表
    dbRun(`CREATE TABLE IF NOT EXISTS foods (
      id INTEGER PRIMARY KEY,
      name_zh TEXT NOT NULL,
      name_en TEXT,
      rarity INTEGER DEFAULT 1,
      type TEXT DEFAULT 'dish',
      category TEXT,
      region TEXT,
      description_zh TEXT,
      effect TEXT,
      source TEXT,
      image TEXT,
      has_variants INTEGER DEFAULT 0,
      recipe_source TEXT,
      recipe_price TEXT,
      special_char TEXT,
      specialty TEXT,
      wiki_title TEXT,
      sort_order INTEGER DEFAULT 0
    )`);
    dbRun(`CREATE TABLE IF NOT EXISTS food_variants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      food_id INTEGER NOT NULL REFERENCES foods(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      item_id INTEGER,
      name_zh TEXT,
      name_en TEXT,
      description_zh TEXT,
      effect TEXT,
      image TEXT,
      rarity INTEGER,
      UNIQUE(food_id, kind)
    )`);
    dbRun(`CREATE TABLE IF NOT EXISTS food_materials (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      food_id INTEGER NOT NULL REFERENCES foods(id) ON DELETE CASCADE,
      material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE ON UPDATE CASCADE,
      quantity TEXT,
      UNIQUE(food_id, material_id)
    )`);

    // 书籍板块（books / book_volumes）—— 老库开机自动补表
    dbRun(`CREATE TABLE IF NOT EXISTS books (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name_zh TEXT NOT NULL UNIQUE,
      name_en TEXT,
      rarity INTEGER DEFAULT 0,
      genre TEXT,
      country TEXT,
      version TEXT,
      source TEXT,
      source_type TEXT,
      description_zh TEXT,
      author TEXT,
      image TEXT,
      wiki_title TEXT,
      mihoyo_id INTEGER,
      related_chars TEXT,
      illustrated INTEGER DEFAULT 0,
      volume_count INTEGER DEFAULT 0,
      sort_order INTEGER DEFAULT 0
    )`);
    dbRun(`CREATE TABLE IF NOT EXISTS book_volumes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      volume_no INTEGER NOT NULL,
      title_zh TEXT,
      description_zh TEXT,
      content TEXT,
      source TEXT,
      author TEXT,
      content_source TEXT,
      UNIQUE(book_id, volume_no)
    )`);

    // 为 weapons 添加 category 列（武器/武器装扮/TPS）
    {
      const wpCols = dbAll('PRAGMA table_info(weapons)', []);
      if (!wpCols.some(c => c.name === 'category')) {
        console.log('[migrate] adding category column to weapons');
        dbRun("ALTER TABLE weapons ADD COLUMN category TEXT DEFAULT '武器'");
      }
    }

    // 武器分类改名：皮肤 → 武器装扮（幂等，无该值时无操作）
    {
      const renamed = dbAll("SELECT COUNT(*) AS cnt FROM weapons WHERE category = '皮肤'", []);
      if (renamed[0]?.cnt > 0) {
        console.log('[migrate] renaming weapon category 皮肤 → 武器装扮 (' + renamed[0].cnt + ' rows)');
        dbRun("UPDATE weapons SET category = '武器装扮' WHERE category = '皮肤'");
      }
    }

    // 为 artifacts 添加 source 列（获取来源文字，材料板块同名字段；秘境标点自动同步展示）
    {
      const artCols = dbAll('PRAGMA table_info(artifacts)', []);
      if (!artCols.some(c => c.name === 'source')) {
        console.log('[migrate] adding source column to artifacts');
        dbRun('ALTER TABLE artifacts ADD COLUMN source TEXT');
      }
    }

    // 删除旧的 image_cache 表（base64 图片缓存会撑爆 WASM 内存）
    try { db.exec('DROP TABLE IF EXISTS image_cache'); } catch (_) {}

    // 为 character_outfits 添加 avatar_image 列
    {
      const outfitCols = dbAll('PRAGMA table_info(character_outfits)', []);
      if (!outfitCols.some(c => c.name === 'avatar_image')) {
        console.log('[migrate] adding avatar_image column to character_outfits');
        dbRun('ALTER TABLE character_outfits ADD COLUMN avatar_image TEXT');
      }
    }

    // 为 characters 添加 active_outfit_id 列
    {
      const charCols = dbAll('PRAGMA table_info(characters)', []);
      if (!charCols.some(c => c.name === 'active_outfit_id')) {
        console.log('[migrate] adding active_outfit_id column to characters');
        dbRun('ALTER TABLE characters ADD COLUMN active_outfit_id INTEGER');
      }
    }

    // 为 character_outfits 添加 story_zh 列
    {
      const outfitCols = dbAll('PRAGMA table_info(character_outfits)', []);
      if (!outfitCols.some(c => c.name === 'story_zh')) {
        console.log('[migrate] adding story_zh column to character_outfits');
        dbRun('ALTER TABLE character_outfits ADD COLUMN story_zh TEXT');
      }
    }

    // 创建 version_tags 和 version_additions 表（版本新增数据速览）
    dbRun(`CREATE TABLE IF NOT EXISTS version_tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      version TEXT NOT NULL,
      tag TEXT NOT NULL,
      color TEXT DEFAULT '#6366f1',
      sort_order INTEGER DEFAULT 0
    )`);
    dbRun(`CREATE TABLE IF NOT EXISTS version_additions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      version TEXT NOT NULL,
      item_type TEXT NOT NULL,
      item_id INTEGER NOT NULL,
      sort_order INTEGER DEFAULT 0,
      UNIQUE(version, item_type, item_id)
    )`);
    dbRun(`CREATE TABLE IF NOT EXISTS version_meta (
      version TEXT PRIMARY KEY,
      images TEXT DEFAULT '[]'
    )`);
    // Migrate old version_meta.image → images (single value to JSON array)
    try {
      const hasImageCol = db.exec("PRAGMA table_info('version_meta')")
      if (hasImageCol.length > 0) {
        const cols = hasImageCol[0].values.map(r => r[1])
        if (cols.includes('image') && !cols.includes('images')) {
          db.run("ALTER TABLE version_meta ADD COLUMN images TEXT DEFAULT '[]'")
          const oldRows = db.exec("SELECT version, image FROM version_meta WHERE image IS NOT NULL AND image != ''")
          if (oldRows.length > 0) {
            for (const row of oldRows[0].values) {
              db.run("UPDATE version_meta SET images = ? WHERE version = ?", [JSON.stringify([row[1]]), row[0]])
            }
          }
        }
        // Drop obsolete image column if it still exists
        if (cols.includes('image')) {
          db.run("ALTER TABLE version_meta DROP COLUMN image")
        }
      }
    } catch (_) {}

    // 摹忆中枢 — 地图模块表
    dbRun(`CREATE TABLE IF NOT EXISTS map_maps (
      id TEXT PRIMARY KEY,
      name_zh TEXT NOT NULL,
      config TEXT NOT NULL DEFAULT '{}',
      sort_order INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now','localtime')),
      updated_at TEXT DEFAULT (datetime('now','localtime'))
    )`);
    dbRun(`CREATE TABLE IF NOT EXISTS map_markers (
      id TEXT PRIMARY KEY,
      map_id TEXT NOT NULL REFERENCES map_maps(id) ON DELETE CASCADE,
      marker_type TEXT NOT NULL DEFAULT 'normal',
      image_filename TEXT,
      name_zh TEXT DEFAULT '',
      special_function TEXT DEFAULT NULL,
      created_by_dev INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now','localtime')),
      updated_at TEXT DEFAULT (datetime('now','localtime'))
    )`);
    dbRun(`CREATE TABLE IF NOT EXISTS map_marker_placements (
      id TEXT PRIMARY KEY,
      map_id TEXT NOT NULL REFERENCES map_maps(id) ON DELETE CASCADE,
      marker_id TEXT NOT NULL REFERENCES map_markers(id) ON DELETE CASCADE,
      world_x REAL NOT NULL,
      world_y REAL NOT NULL,
      sort_order INTEGER DEFAULT 0,
      created_by_dev INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now','localtime'))
    )`);
    dbRun(`CREATE TABLE IF NOT EXISTS map_textboxes (
      id TEXT PRIMARY KEY,
      map_id TEXT NOT NULL REFERENCES map_maps(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      level INTEGER NOT NULL DEFAULT 1,
      world_x REAL NOT NULL,
      world_y REAL NOT NULL,
      created_at TEXT DEFAULT (datetime('now','localtime')),
      updated_at TEXT DEFAULT (datetime('now','localtime'))
    )`);

    // 地图全局默认配置表
    dbRun(`CREATE TABLE IF NOT EXISTS map_global_defaults (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT DEFAULT (datetime('now','localtime'))
    )`);
    // 首次初始化时写入默认值
    const defaultsExist = dbAll("SELECT COUNT(*) as cnt FROM map_global_defaults", []);
    if (!defaultsExist.length || defaultsExist[0].cnt === 0) {
      const defaults = [
        ['levelThresholds', JSON.stringify({ 1: 0.5, 2: 1.5, 3: 3.0 })],
        ['textboxFontSizes', JSON.stringify({ 0: 12, 1: 12, 2: 12, 3: 12 })],
        ['markerSize', JSON.stringify(32)],
        ['fullImgThreshold', JSON.stringify(0.10)],
      ];
      for (const [k, v] of defaults) {
        dbRun("INSERT INTO map_global_defaults (key, value) VALUES (?, ?)", [k, v]);
      }
    }

    // 为 map_markers 添加 category 列（如果不存在）
    try {
      const mmCols = dbAll("PRAGMA table_info(map_markers)");
      if (!mmCols.some(c => c.name === 'category')) {
        dbRun("ALTER TABLE map_markers ADD COLUMN category TEXT DEFAULT ''");
        console.log('[migrate] added category column to map_markers');
      }
    } catch (_) {}

    // 为 map_markers 添加 sort_order 列（标点排序）
    try {
      const mmCols2 = dbAll("PRAGMA table_info(map_markers)");
      if (!mmCols2.some(c => c.name === 'sort_order')) {
        dbRun("ALTER TABLE map_markers ADD COLUMN sort_order INTEGER DEFAULT 0");
        console.log('[migrate] added sort_order to map_markers');
      }
    } catch (_) {}

    // 为 map_markers 添加 visibility 列（标点可见性）
    try {
      const mmCols3 = dbAll("PRAGMA table_info(map_markers)");
      if (!mmCols3.some(c => c.name === 'visibility')) {
        dbRun("ALTER TABLE map_markers ADD COLUMN visibility TEXT DEFAULT '1,2,3'");
        console.log('[migrate] added visibility to map_markers');
      }
    } catch (_) {}

    // 为 map_markers 添加 base_config 列（标点底盘样式）
    try {
      const mmCols4 = dbAll("PRAGMA table_info(map_markers)");
      if (!mmCols4.some(c => c.name === 'base_config')) {
        dbRun("ALTER TABLE map_markers ADD COLUMN base_config TEXT DEFAULT NULL");
        console.log('[migrate] added base_config to map_markers');
      }
    } catch (_) {}

    // 为 map_markers 添加 is_favorite 列（标记常用）
    try {
      const mmCols5 = dbAll("PRAGMA table_info(map_markers)");
      if (!mmCols5.some(c => c.name === 'is_favorite')) {
        dbRun("ALTER TABLE map_markers ADD COLUMN is_favorite INTEGER DEFAULT 0");
        console.log('[migrate] added is_favorite to map_markers');
      }
    } catch (_) {}

    // 为 map_marker_placements 添加 special_function 列（放置级）
    try {
      const mpCols = dbAll("PRAGMA table_info(map_marker_placements)");
      if (!mpCols.some(c => c.name === 'special_function')) {
        dbRun("ALTER TABLE map_marker_placements ADD COLUMN special_function TEXT DEFAULT NULL");
        console.log('[migrate] added special_function to map_marker_placements');
      }
    } catch (_) {}

    // custom_name：放置级的自定义名称
    try {
      const mpCols2 = dbAll("PRAGMA table_info(map_marker_placements)");
      if (!mpCols2.some(c => c.name === 'custom_name')) {
        dbRun("ALTER TABLE map_marker_placements ADD COLUMN custom_name TEXT DEFAULT ''");
        console.log('[migrate] added custom_name to map_marker_placements');
      }
    } catch (_) {}

    // subscript：放置级下标标记
    try {
      const mpCols3 = dbAll("PRAGMA table_info(map_marker_placements)");
      if (!mpCols3.some(c => c.name === 'subscript')) {
        dbRun("ALTER TABLE map_marker_placements ADD COLUMN subscript TEXT DEFAULT '0'");
        console.log('[migrate] added subscript to map_marker_placements');
      }
    } catch (_) {}
    // 添加 sort_order 列（图层排序）
    try {
      const mpCols4 = dbAll("PRAGMA table_info(map_marker_placements)");
      if (!mpCols4.some(c => c.name === 'sort_order')) {
        dbRun("ALTER TABLE map_marker_placements ADD COLUMN sort_order INTEGER DEFAULT 0");
        console.log('[migrate] added sort_order to map_marker_placements');
      }
    } catch (_) {}

    // 旧版爬虫把 {LINK#T1491} 这类标记原样写进了数据库（只认识 S/P/N 前缀），
    // 这里按同一套转换规则补洗一遍，老库无需重新爬取即可恢复干净文本。
    try {
      let cleaned = 0;
      for (const [table, column] of [
        ['character_constellations', 'description_zh'],
        ['character_talents', 'description_zh'],
        ['character_related_effects', 'content'],
      ]) {
        try {
          const rows = dbAll(`SELECT rowid AS rid, ${column} AS text FROM ${table} WHERE ${column} LIKE '%{LINK#%'`);
          for (const row of rows) {
            const next = convertColorMarkup(row.text);
            if (next !== row.text) {
              dbRun(`UPDATE ${table} SET ${column} = ? WHERE rowid = ?`, [next, row.rid]);
              cleaned += 1;
            }
          }
        } catch (_) { /* 老库可能没有该表，跳过 */ }
      }
      if (cleaned) {
        console.log(`[migrate] cleaned LINK markup in ${cleaned} row(s)`);
        try { dbSave(); } catch (e) { console.warn('[migrate] LINK 清洗落盘失败:', e.message); }
      }
    } catch (e) {
      console.warn('[migrate] LINK 清洗失败:', e.message);
    }

    // 挑战的渊月祝福 / 上下半 Buff 在编辑表单里是纯文本，历史爬虫却写进了
    // nanoka 转出的 [color]/[b]/[i] 标记；这里清掉标记、保留文字。
    try {
      const rows = dbAll(`SELECT id, moon_blessing, upper_buff, lower_buff FROM challenges
        WHERE moon_blessing LIKE '%[%' OR upper_buff LIKE '%[%' OR lower_buff LIKE '%[%'`, []);
      let cleaned = 0;
      for (const row of rows) {
        const next = [row.moon_blessing, row.upper_buff, row.lower_buff].map(stripPlainMarkup);
        if (next[0] !== row.moon_blessing || next[1] !== row.upper_buff || next[2] !== row.lower_buff) {
          dbRun('UPDATE challenges SET moon_blessing = ?, upper_buff = ?, lower_buff = ? WHERE id = ?', [...next, row.id]);
          cleaned += 1;
        }
      }
      if (cleaned) {
        console.log(`[migrate] cleaned challenge buff markup in ${cleaned} row(s)`);
        try { dbSave(); } catch (e) { console.warn('[migrate] 挑战 Buff 清洗落盘失败:', e.message); }
      }
    } catch (e) {
      console.warn('[migrate] 挑战 Buff 标记清洗失败:', e.message);
    }

    // 老库补：北陆图书馆 / 角色语音表（表为空时顺带导入内置基准数据）
    // 首次导入后立刻落盘：否则用户若在退出钩子前强杀，下一次启动会重复导入。
    const seededNorthland = ensureNorthlandLibrary();
    const seededWisehall = ensureWisehallLibrary();
    const seededVoices = ensureCharacterVoices();
    const seededQuest = ensureQuestLibrary();
    if (seededNorthland || seededWisehall || seededVoices || seededQuest.seededCatalog) {
      try { dbSave(); } catch (e) { console.warn('[migrate] 内置数据落盘失败:', e.message); }
    }
  } catch (e) {
    console.error('[migrate] error:', e.message);
  }
}

function isDbPopulated() {
  if (!db) return false;
  try {
    const requiredTables = ['characters', 'weapons', 'artifacts', 'materials', 'wishes', 'challenges', 'game_data'];
    for (const table of requiredTables) {
      const stmt = db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='${table}'`);
      if (!stmt.step()) { stmt.free(); return false; }
      stmt.free();
    }
    for (const table of requiredTables) {
      const stmt = db.prepare(`SELECT COUNT(*) as cnt FROM ${table}`);
      if (stmt.step()) {
        if (stmt.getAsObject().cnt > 0) { stmt.free(); return true; }
      }
      stmt.free();
    }
    return false;
  } catch (e) {
    return false;
  }
}

// 测试时把主窗口放到后台：不显示、不抢焦点、不占任务栏，webContents 仍然正常渲染。
// 开关：SILVERMOON_TEST_BACKGROUND=1（或 npm run test:hidden -- ...）。
function isTestBackgroundMode() {
  return /^(1|true|yes|on)$/i.test(String(process.env.SILVERMOON_TEST_BACKGROUND || '').trim());
}

// ── 创建窗口 ──
function createWindow() {
  const isMac = process.platform === 'darwin';
  const backgroundTest = isTestBackgroundMode();
  mainWindow = new BrowserWindow({
    width: 1400, height: 900,
    minWidth: 750, minHeight: 600,
    title: '银月终端',
    titleBarStyle: isMac ? 'hiddenInset' : undefined,
    frame: isMac,  // Mac 保留原生框（红绿灯）, Windows 无边框
    backgroundColor: '#020617',
    show: !backgroundTest,
    focusable: !backgroundTest,
    skipTaskbar: backgroundTest,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // 后台测试时不要让 Chromium 把渲染节流掉，否则 capturePage / 动画断言会拿到旧帧
      backgroundThrottling: !backgroundTest,
      // 只有从 --safe-mode 启动时才告诉渲染进程；用于关闭毛玻璃与动效做排查
      additionalArguments: process.argv.includes('--safe-mode') ? ['--silvermoon-safe-mode'] : [],
    },
  });
  if (backgroundTest) {
    try { mainWindow.setIgnoreMouseEvents(true); } catch (_) {}
    try { mainWindow.setAlwaysOnTop(false); } catch (_) {}
    // macOS 上连 Dock 图标也收起来，测试时不在用户眼前闪一下
    if (process.platform === 'darwin' && app.dock && typeof app.dock.hide === 'function') {
      try { app.dock.hide(); } catch (_) {}
    }
  }

  // 隐藏的缩略图工作窗口会让 window-all-closed 延迟到它也被关闭之后。
  // 主窗口关闭即视为退出意图：先销毁工作窗口，再走正常退出流程。
  mainWindow.on('closed', () => {
    destroyRendererThumbnailWorker();
    app.quit();
  });

  // 渲染进程崩溃（OOM、GPU 进程连带、页面被系统杀掉）时，Electron 默认只留一个空白窗口。
  // 这里先落日志，再给用户一个明确出口；15 秒内重复崩溃不重复弹窗，避免连环崩溃刷屏。
  let lastRendererCrashAt = 0;
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    appendCrashLog('render-process-gone', details);
    if (details.reason === 'clean-exit') return;
    if (backgroundTest || appQuitting) return;
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const now = Date.now();
    if (now - lastRendererCrashAt < 15000) return;
    lastRendererCrashAt = now;
    const choice = dialog.showMessageBoxSync(mainWindow, {
      type: 'error',
      title: '界面进程异常退出',
      message: '界面进程刚刚异常退出，崩溃日志已记录。',
      detail: `原因：${details.reason}（exitCode ${details.exitCode}）\n\n可以先重新加载界面；如果反复出现，用安全模式重启（关闭毛玻璃与动效）。`,
      buttons: ['重新加载界面', '安全模式重启', '退出'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    });
    if (choice === 0) mainWindow.reload();
    else if (choice === 1) relaunchSafeMode();
    else app.quit();
  });

  // 主文档加载失败（打包后 dist 缺失、开发服务器没起、磁盘错误）也要留证据
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame) return;
    appendCrashLog('did-fail-load', { errorCode, errorDescription, validatedURL });
  });

  // 安全基线：主窗口只允许停留在应用自身页面。
  // 外部链接统一交给系统浏览器；新窗口一律拒绝（应用本身没有第二个渲染窗口。
  const devServerUrl = process.env.SILVERMOON_DEV_SERVER_URL || 'http://localhost:5173';
  const distIndexUrl = url.pathToFileURL(path.join(__dirname, '..', 'dist', 'index.html'));
  const isAllowedAppUrl = (target) => {
    try {
      const parsed = new URL(target);
      if (isDev) {
        const dev = new URL(devServerUrl);
        return parsed.origin === dev.origin;
      }
      if (parsed.protocol !== 'file:') return false;
      return decodeURIComponent(parsed.pathname) === decodeURIComponent(distIndexUrl.pathname);
    } catch (_) { return false; }
  };
  const openExternalIfSafe = (target) => {
    if (isSafeExternalUrl(target)) shell.openExternal(target).catch(() => {});
  };

  mainWindow.webContents.setWindowOpenHandler(({ url: target }) => {
    openExternalIfSafe(target);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, target) => {
    if (isAllowedAppUrl(target)) return;
    event.preventDefault();
    appendCrashLog('blocked-navigation', { target });
    openExternalIfSafe(target);
  });
  mainWindow.webContents.on('will-redirect', (event, target) => {
    if (isAllowedAppUrl(target)) return;
    event.preventDefault();
    appendCrashLog('blocked-redirect', { target });
  });
  mainWindow.webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
    appendCrashLog('blocked-webview-attach', {});
  });

  if (isDev) {
    mainWindow.loadURL(devServerUrl);
    if (process.env.SILVERMOON_DISABLE_DEVTOOLS !== '1') {
      mainWindow.webContents.openDevTools({ mode: 'detach' });
    }
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

// ── 应用启动 ──
// ── 引擎子进程的生命周期 ────────────────────────────────────────────────────
//
// Electron 退出时**不会**自动收拾 spawn 出来的子进程。实测有用户重启应用后，
// 上一次运行的引擎仍在跑：38 分钟、5.25 GB、占满一个核，父进程已变成 launchd，
// 却还在和新运行抢资源 —— 表现是「解包很慢」，但界面完全正常，很难查。
//
// 两道防线：
//   1. 退出时杀掉所有子进程（先 SIGTERM，800ms 后 SIGKILL）；
//   2. 启动时清理父进程已死的遗留进程（崩溃/被强杀的情况，第 1 条兜不住）。
let xigouQuitting = false;
app.on('before-quit', (e) => {
  if (xigouQuitting) return;
  const mgr = peekXigouManager();
  if (!mgr) return;
  const n = mgr.killAllChildren(false);
  if (n === 0) return;

  // 留给引擎一点时间优雅退出，然后再放行退出流程
  xigouQuitting = true;
  e.preventDefault();
  setTimeout(() => {
    try { mgr.killAllChildren(true); } catch { /* 忽略 */ }
    app.quit();
  }, 800);
});

// Ctrl-C / kill 主进程时也要收拾干净
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    try { peekXigouManager()?.killAllChildren(true); } catch { /* 忽略 */ }
    process.exit(0);
  });
}

// 主进程的未捕获异常 / 未处理 Promise：只做日志，不改变 Node 原本的退出行为。
// uncaughtExceptionMonitor 是 Node 的只读钩子，记录完仍然走默认的崩溃流程。
process.on('uncaughtExceptionMonitor', (err, origin) => {
  appendCrashLog('main-uncaught', {
    origin,
    message: err && err.message,
    stack: err && err.stack,
  });
});
process.on('unhandledRejection', (reason) => {
  appendCrashLog('main-rejection', (reason && reason.stack) || String(reason));
});

app.whenReady().then(async () => {
  // 清理上一次运行遗留的引擎进程。放在这里而不是 before-quit 的补位 ——
  // 应用被强杀 / 崩溃时 before-quit 根本不会执行，只能靠下次启动来收尾。
  // 判据很严：父进程必须是 launchd（PPID=1）且命令行含本程序的 sidecar 目录。
  try {
    const r = await getXigouManager().cleanupOrphanEngines();
    if (r.killed > 0) {
      console.log(`[xigou] 清理了 ${r.killed} 个上次遗留的引擎进程: ${r.pids.join(', ')}`);
    }
  } catch (e) {
    console.warn('[xigou] 孤儿进程清理失败（不影响使用）:', e.message);
  }

  // 注册本地媒体协议（绕过 HTTP→file:// 跨域限制，用于视频播放 / 标点图片）
  protocol.handle('local-media', (request) => {
    const rawPath = decodeURIComponent(request.url.slice('local-media://'.length)).trim();
    const imagesDir = dbDir ? getImagesDir(dbDir) : null;
    const fp = imagesDir ? resolveImagePath(imagesDir, rawPath) : null;
    if (!fp || !fs.existsSync(fp)) return new Response('Not Found', { status: 404 });
    return net.fetch(url.pathToFileURL(fp).toString());
  });

  // 角色语音离线文件：只允许读 user_images/voice 内的文件。
  // URL 形如 voice-media://c-123%2F<sha1>.mp3，decode 后做 realpath 级别的包含性校验。
  protocol.handle('voice-media', (request) => {
    try {
      if (!dbDir) return new Response('Not Found', { status: 404 });
      const raw = decodeURIComponent(request.url.slice('voice-media://'.length)).trim();
      if (!raw) return new Response('Bad Request', { status: 400 });
      const root = path.resolve(getVoiceDownloadsDir());
      const fp = path.resolve(root, raw.replace(/^[/\\]+/, ''));
      if (fp !== root && !fp.startsWith(root + path.sep)) {
        return new Response('Forbidden', { status: 403 });
      }
      if (!fs.existsSync(fp) || !fs.statSync(fp).isFile()) {
        return new Response('Not Found', { status: 404 });
      }
      // 解析软链后仍然必须在 voice 目录内
      const realRoot = fs.realpathSync(root);
      const realFile = fs.realpathSync(fp);
      if (realFile !== realRoot && !realFile.startsWith(realRoot + path.sep)) {
        return new Response('Forbidden', { status: 403 });
      }
      return net.fetch(url.pathToFileURL(realFile).toString());
    } catch (e) {
      return new Response(`Error: ${e.message}`, { status: 500 });
    }
  });

  // 析构万理：导出目录内的媒体直读。
  //
  // 为什么不用现有的 local-media：那个协议被限定在图片目录内（resolveImagePath），
  // 无法用于任意导出目录。这里改为「按登记根目录做包含性校验」——
  // 只有用户显式选择过的导出目录才可读，且用 realpath 解析软链后再比较，
  // 避免通过符号链接绕过前缀检查读到根目录之外的文件。
  protocol.handle('xigou-media', (request) => {
    try {
      const raw = decodeURIComponent(request.url.slice('xigou-media://'.length)).trim();
      if (!raw) return new Response('Bad Request', { status: 400 });

      const mgr = getXigouManager();
      if (!mgr.isMediaAllowed(raw)) return new Response('Forbidden', { status: 403 });
      if (!fs.existsSync(raw)) return new Response('Not Found', { status: 404 });

      return net.fetch(url.pathToFileURL(raw).toString());
    } catch (e) {
      return new Response(`Error: ${e.message}`, { status: 500 });
    }
  });

  // 关闭 Chromium Autofill（Electron 不支持，避免终端报 Autofill.enable 错误）
  app.commandLine.appendSwitch('disable-features', 'Autofill');

  await ensureSql();

  const config = loadConfig();
  if (config && config.dbDir && fs.existsSync(config.dbDir)) {
    dbDir = config.dbDir;
    // 恢复或选择最佳基准库
    if (config.activeBaseDb && fs.existsSync(path.join(dbDir, config.activeBaseDb))) {
      activeBaseDb = config.activeBaseDb;
    } else {
      activeBaseDb = resolveBestBaselineDb(dbDir);
      saveConfig(dbDir);  // 持久化选择
    }
    console.log('[main] active baseline db:', activeBaseDb);
    openDb(dbDir);
  }

  createWindow();

  // 启动后延迟检查成就目录更新：不阻塞首屏，失败只记录状态，不影响已有内置数据。
  try {
    getAchievementStore().startAutoSync({ delayMs: 12000 });
  } catch (e) {
    console.warn('[achievements] 自动更新初始化失败:', e.message);
  }

  // macOS 保留标准菜单，Windows 移除菜单栏
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu' },
      { role: 'viewMenu' },
      { role: 'windowMenu' },
    ]));
  } else {
    Menu.setApplicationMenu(null);
  }

  if (!dbDir || !db) {
    mainWindow.webContents.once('did-finish-load', () => {
      mainWindow.webContents.send('request-db-location');
    });
  }
});

// 退出前先销毁隐藏的缩略图工作窗口，避免它阻止窗口全部关闭
app.on('before-quit', () => {
  destroyRendererThumbnailWorker();
  // 强杀仍在运行的解包侧车进程，避免退出终端后残留 dotnet 子进程
  try { getXigouManager().disposeAll(); } catch (_) {}
  // 停掉 IPA 构建，避免残留 vite / xcrun / codesign 子进程
  try { stopIpaBuild(true); } catch (_) {}
});

app.on('window-all-closed', () => {
  // 隐藏的缩略图工作窗口必须先销毁，否则它会让 window-all-closed 永不触发
  destroyRendererThumbnailWorker();
  closeDatabase();
  app.quit();
});

// ═══════════════════════════════════════════
// IPC Handlers
// ═══════════════════════════════════════════

// ── 窗口控制（Windows 无边框自定义标题栏）──
ipcMain.handle('window-minimize', () => { mainWindow?.minimize(); });
ipcMain.handle('window-maximize', () => {
  if (mainWindow?.isMaximized()) mainWindow.unmaximize();
  else mainWindow?.maximize();
});
ipcMain.handle('window-close', () => { mainWindow?.close(); });
ipcMain.handle('window-is-maximized', () => mainWindow?.isMaximized() || false);
ipcMain.handle('window-get-position', () => {
  if (!mainWindow) return [0, 0];
  return mainWindow.getPosition();
});
ipcMain.handle('window-set-position', (_event, x, y) => {
  if (mainWindow) mainWindow.setPosition(x, y);
});

// ── 崩溃兜底：渲染进程错误落盘 + 安全模式重启 ──
ipcMain.handle('log-renderer-error', (_event, payload) => {
  appendCrashLog('renderer-error', payload);
  return true;
});
ipcMain.handle('relaunch-safe-mode', () => {
  relaunchSafeMode();
  return true;
});

ipcMain.handle('select-db-location', async () => {
  try {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择数据库存储位置',
      message: '请选择一个文件夹来存储银月终端数据库',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return { success: false, message: '未选择文件夹' };
    }
    const dir = result.filePaths[0];

    // 备份旧 user.json 配置（在 dbDir 改变前读取）
    let oldUserConfig = null;
    const oldDir = dbDir;
    if (oldDir) {
      const oldPath = path.join(oldDir, 'user.json');
      try {
        if (fs.existsSync(oldPath)) {
          oldUserConfig = JSON.parse(fs.readFileSync(oldPath, 'utf-8'));
        }
      } catch (_) {}
    }

    dbDir = dir;
    // 解析最佳基准库（优先 silvermoon_terminal.db，否则最高版本）
    activeBaseDb = resolveBestBaselineDb(dir);
    saveConfig(dir);
    const dbPath = openDb(dir);
    const imagesDir = getImagesDir(dir);
    const needsSeed = !isDbPopulated();

    // 迁移旧 user.json 配置到新位置（除 betamemo_tasks 外全部迁移，不覆盖新位置已有数据）
    // 仅当新位置已有数据库时才迁移（切换目录场景）；全新空文件夹不迁移，避免旧设置污染新环境
    if (oldUserConfig && !needsSeed) {
      const newPath = path.join(dir, 'user.json');
      let newConfig = {};
      try {
        if (fs.existsSync(newPath)) {
          newConfig = JSON.parse(fs.readFileSync(newPath, 'utf-8'));
        }
      } catch (_) {}
      // 除 betamemo_tasks 和 northlandbank_records 外，旧 config 中所有新位置缺失的 key 都迁移过去
      let changed = false;
      for (const key of Object.keys(oldUserConfig)) {
        if (key === 'betamemo_tasks') continue; // 只迁移 canvas 数据到 user.db，不塞进 user.json
        if (key === 'northlandbank_records') continue; // 北国银行数据迁移到 user.db
        if (!(key in newConfig)) {
          newConfig[key] = oldUserConfig[key];
          changed = true;
        }
      }
      if (changed) {
        try { fs.writeFileSync(newPath, JSON.stringify(newConfig, null, 2)); } catch (e) { console.warn('[select-db-location] write user.json failed:', e.message); }
      }
    }

    // 清除用户配置缓存，强制下次读取从新位置的磁盘重新加载
    _userConfigCache = null;
    if (_userConfigSaveTimer) {
      clearTimeout(_userConfigSaveTimer);
      _userConfigSaveTimer = null;
      _userConfigPending = null;
    }

    return { success: true, dbPath, imagesDir, needsSeed };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('get-config', () => ({
  dbDir,
  imagesDir: dbDir ? getImagesDir(dbDir) : null,
  dbPopulated: dbDir ? isDbPopulated() : false,
  engineError: null,
}));

// ── 选择相册文件夹（切片辖域·鸽）──
ipcMain.handle('select-album-folder', async () => {
  try {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择相册文件夹',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true };
    }
    return { success: true, path: result.filePaths[0] };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── 读取/保存相册标签文件（image_tag.json）──
ipcMain.handle('read-album-tags', () => {
  try {
    const cfg = _getUserConfigCache();
    const p = cfg?.albumFolderPath ? path.join(cfg.albumFolderPath, 'image_tag.json') : null;
    if (!p || !fs.existsSync(p)) return { success: true, data: {} };
    return { success: true, data: JSON.parse(fs.readFileSync(p, 'utf-8')) };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('save-album-tags', (_event, data) => {
  try {
    const cfg = _getUserConfigCache();
    const p = cfg?.albumFolderPath ? path.join(cfg.albumFolderPath, 'image_tag.json') : null;
    if (!p) return { error: '无相册路径' };
    fs.writeFileSync(p, JSON.stringify(data, null, 2));
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('get-db-path', () => {
  try {
    const populated = isDbPopulated();
    return {
      success: true,
      dbDir,
      dbPath: dbDir ? getDbPath(dbDir) : null,
      isPopulated: populated,
    };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── 基准库列表与切换 ──
ipcMain.handle('list-baseline-dbs', () => {
  try {
    if (!dbDir) return { success: true, databases: [], active: activeBaseDb };
    const dbs = listBaselineDbs(dbDir);
    return {
      success: true,
      databases: dbs.map(d => ({
        filename: d.filename,
        version: d.version,
        size: d.size,
        isActive: d.filename === activeBaseDb,
      })),
      active: activeBaseDb,
    };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('switch-baseline-db', (_event, filename) => {
  try {
    if (!dbDir) throw new Error('数据库路径未设置');
    if (!filename || typeof filename !== 'string') throw new Error('文件名无效');
    if (!isBaselineDb(filename)) throw new Error('不是有效的基准库文件');
    const targetPath = path.join(dbDir, filename);
    if (!fs.existsSync(targetPath)) throw new Error('基准库文件不存在: ' + filename);
    // 验证是有效的 SQLite 文件
    const buf = fs.readFileSync(targetPath);
    try {
      const testDb = new SQL.Database(buf);
      testDb.close();
    } catch (_) {
      throw new Error('所选文件不是有效的 SQLite 数据库');
    }
    // 关闭当前数据库
    closeDatabase();
    // 切换 activeBaseDb
    activeBaseDb = filename;
    saveConfig(dbDir);
    // 重新打开
    openDb(dbDir);
    console.log('[main] switched baseline db to:', filename);
    return { success: true, filename };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── 应用版本 ──
let _cachedAppVersion = null;
function getAppVersion() {
  if (_cachedAppVersion) return _cachedAppVersion;
  try {
    const pkgPath = path.join(__dirname, '..', 'package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
      _cachedAppVersion = pkg.version || '1.0';
    }
  } catch (_) {}
  if (!_cachedAppVersion) _cachedAppVersion = '1.0';
  return _cachedAppVersion.replace(/\.0$/, '') || _cachedAppVersion;
}

ipcMain.handle('get-app-version', () => {
  return { success: true, version: getAppVersion() };
});

// ── 应用版本标签（软件自身信息，存于 package.json，非 user.json）──
function getAppVersionTag() {
  try {
    const pkgPath = path.join(__dirname, '..', 'package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
      return pkg.versionTag || '';
    }
  } catch (_) {}
  return '';
}

function setAppVersionTag(tag) {
  try {
    const pkgPath = path.join(__dirname, '..', 'package.json');
    const raw = fs.readFileSync(pkgPath, 'utf-8');
    const pkg = JSON.parse(raw);
    if (tag) {
      pkg.versionTag = tag;
    } else {
      delete pkg.versionTag;
    }
    // 保留原始缩进风格
    const indent = raw.match(/^\s+/m)?.[0]?.length ? raw.match(/^(\s+)/m)[1].length : 2;
    fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
    return true;
  } catch (_) {
    return false;
  }
}

ipcMain.handle('get-app-version-tag', () => {
  return { success: true, tag: getAppVersionTag() };
});

ipcMain.handle('set-app-version-tag', (_event, tag) => {
  const ok = setAppVersionTag(tag);
  return { success: ok };
});

ipcMain.handle('get-data-version', () => {
  return { success: true, version: readSeedVersion() };
});

// ── 图片包管理 ──
ipcMain.handle('list-image-packs', () => {
  try {
    if (!dbDir) return { success: true, packs: [], active: null };
    const packs = findImagePacks(dbDir);
    const active = getActiveImagePackName(dbDir);
    const formatted = packs.map(p => {
      const size = getFolderSize(p.path);
      let sizeStr;
      if (size >= 1073741824) sizeStr = (size / 1073741824).toFixed(2) + ' GB';
      else if (size >= 1048576) sizeStr = (size / 1048576).toFixed(1) + ' MB';
      else if (size >= 1024) sizeStr = (size / 1024).toFixed(0) + ' KB';
      else sizeStr = size + ' B';
      const oType = parseOfficialPackName(p.name);
      return { name: p.name, path: p.path, size, sizeFormatted: sizeStr, officialType: oType };
    });
    // 官方包置顶排序
    formatted.sort((a, b) => {
      if (a.officialType && !b.officialType) return -1;
      if (!a.officialType && b.officialType) return 1;
      if (a.officialType && b.officialType) return IMAGE_TYPE_PRIORITY[b.officialType] - IMAGE_TYPE_PRIORITY[a.officialType];
      return 0;
    });
    return { success: true, packs: formatted, active };
  } catch (e) {
    return { success: false, error: e.message, packs: [], active: null };
  }
});

// ── 删除图包 ──
ipcMain.handle('delete-image-pack', (_event, packPath) => {
  try {
    if (!packPath || !fs.existsSync(packPath)) return { success: false, error: '文件夹不存在' };
    fs.rmSync(packPath, { recursive: true, force: true });
    clearSizeCache();
    clearImagePathCache();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── 生成 manifest ──
// ── Manifest 生成（从 download-manager 导入）──

ipcMain.handle('generate-manifest', (_event, packPath) => {
  try {
    if (!packPath || !fs.existsSync(packPath)) return { success: false, error: '文件夹不存在' };
    const manifest = generateManifestForDir(packPath);
    fs.writeFileSync(path.join(packPath, 'manifest.json'), JSON.stringify(manifest, null, 2));
    return { success: true, fileCount: Object.keys(manifest.files).length, manifest };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── 后台下载管理（基于 DownloadManager）──
const dm = getDownloadManager();

ipcMain.handle('start-pack-download', async (event, packPath, packType, fileList) => {
  try {
    if (!PACK_DOWNLOAD_URLS[packType]) return { success: false, error: '未知的包类型' };
    if (!fs.existsSync(packPath)) fs.mkdirSync(packPath, { recursive: true });
    const scope = fileList && fileList.length > 0 ? 'update' : 'full';
    const result = await dm.start({
      packPath,
      packType,
      scope,
      fileList: fileList || undefined,
      webContents: event.sender,
    });
    return { success: true, ...result };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('get-download-progress', () => {
  const downloads = dm.getActiveSummaries();
  // Clean up old done/cancelled entries (keep for 30s for UI finality)
  return { success: true, downloads };
});

ipcMain.handle('cancel-download', (_event, downloadId) => {
  dm.cancel(downloadId);
  return { success: true };
});

ipcMain.handle('resume-download', async (event, packPath) => {
  try {
    const result = await dm.resume(packPath, event.sender);
    return { success: true, ...result };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('get-persisted-download', (_event, packPath) => {
  const state = loadState(packPath);
  return { success: true, download: state || null };
});

// Listen for download completion to clear caches
dm.on('progress', (summary) => {
  if (summary.done || summary.error) {
    clearSizeCache();
    clearImagePathCache();
  }
});





ipcMain.handle('check-pack-update', async (_event, packPath, packType) => {
  try {
    const baseUrl = PACK_DOWNLOAD_URLS[packType];
    if (!baseUrl) return { success: false, error: '未知的包类型' };
    // 先生成本地 manifest
    const localManifest = generateManifestForDir(packPath);
    const localPath = path.join(packPath, 'manifest.json');
    fs.writeFileSync(localPath, JSON.stringify(localManifest, null, 2));
    // 通过 jsDelivr API 获取版本 hash，避免重定向
    const resolved = await resolveJsDelivrVersion(packType);
    const effectiveBase = resolved || baseUrl;
    console.log('[check-pack-update] using base:', effectiveBase);
    // 下载远程 manifest
    const remote = await downloadJsonFile(effectiveBase + '/manifest.json');
    if (!remote) return { success: false, error: '无法获取远程 manifest，请确认仓库中存在 manifest.json' };
    // 比对差异
    const newFiles = [];
    for (const [f, info] of Object.entries(remote.files || {})) {
      if (!localManifest.files[f] || localManifest.files[f].hash !== info.hash) {
        newFiles.push({ path: f, size: info.size || 0, hash: info.hash });
      }
    }
    return { success: true, newFiles, totalRemote: Object.keys(remote.files || {}).length };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// download-pack-files 现在委托给 DownloadManager（向后兼容）
ipcMain.handle('download-pack-files', async (event, packPath, packType, fileList) => {
  try {
    if (!PACK_DOWNLOAD_URLS[packType]) return { success: false, error: '未知的包类型' };
    if (!fs.existsSync(packPath)) fs.mkdirSync(packPath, { recursive: true });
    const result = await dm.start({
      packPath,
      packType,
      fileList,
      webContents: event.sender,
    });
    return { success: true, ...result };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

async function downloadTextFile(url) {
  console.log('[download] GET', url);
  return new Promise((resolve) => {
    const proto = url.startsWith('https') ? require('https') : require('http');
    function fetch(fetchUrl, redirects) {
      if (redirects > 5) { console.log('[download] too many redirects:', url); resolve(null); return; }
      const options = { headers: { 'User-Agent': 'SilverMoon-Terminal/1.0' } };
      const req = proto.get(fetchUrl, options, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          fetch(res.headers.location, redirects + 1);
          return;
        }
        if (res.statusCode !== 200) { resolve(null); return; }
        let data = '';
        res.on('data', c => data += c);
        res.on('end', () => resolve(data));
      });
      req.on('error', () => resolve(null));
      req.setTimeout(15000, function() { this.destroy(); resolve(null); });
    }
    fetch(url, 0);
  });
}

async function downloadJsonFile(url) {
  const text = await downloadTextFile(url);
  if (!text) return null;
  try { return JSON.parse(text); } catch (_) { return null; }
}

ipcMain.handle('download-full-pack', async (event, packType) => {
  try {
    if (!dbDir) return { success: false, error: '数据库未初始化' };
    if (!PACK_DOWNLOAD_URLS[packType]) return { success: false, error: '未知的包类型' };
    const label = packType.charAt(0).toUpperCase() + packType.slice(1);
    const packPath = path.join(dbDir, `images-${label}`);
    if (!fs.existsSync(packPath)) fs.mkdirSync(packPath, { recursive: true });

    const dm = getDownloadManager();
    const result = await dm.start({
      packPath,
      packType,
      scope: 'full',          // tries GitHub archive first, falls back to manifest
      fileList: undefined,    // full pack — no file list
      webContents: event.sender,
    });
    return { success: true, ...result };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── 图包差异导出 ──
ipcMain.handle('diff-pack', async (_event, packPath, packType) => {
  try {
    const baseUrl = PACK_DOWNLOAD_URLS[packType];
    if (!baseUrl) return { success: false, error: '未知的包类型' };
    const resolved = await resolveJsDelivrVersion(packType);
    const effectiveBase = resolved || baseUrl;
    const remote = await downloadJsonFile(effectiveBase + '/manifest.json');
    if (!remote) return { success: false, error: '无法获取远程 manifest，请确认仓库中存在 manifest.json' };
    const localManifestPath = path.join(packPath, 'manifest.json');
    let local = { files: {} };
    if (fs.existsSync(localManifestPath)) {
      local = JSON.parse(fs.readFileSync(localManifestPath, 'utf-8'));
    }
    const localOnly = [];
    const remoteOnly = [];
    for (const f of Object.keys(local.files)) {
      if (!remote.files[f]) localOnly.push(f);
    }
    for (const f of Object.keys(remote.files)) {
      if (!local.files[f]) remoteOnly.push(f);
    }
    return { success: true, localOnly, remoteOnly };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('export-pack-diff', async (_event, packPath, packType) => {
  try {
    const baseUrl = PACK_DOWNLOAD_URLS[packType];
    if (!baseUrl) return { success: false, error: '未知的包类型' };
    // 先重新生成本地 manifest（确保对比的是最新状态）
    const localManifest = generateManifestForDir(packPath);
    fs.writeFileSync(path.join(packPath, 'manifest.json'), JSON.stringify(localManifest, null, 2));
    // 下载远程 manifest
    const resolved = await resolveJsDelivrVersion(packType);
    const remote = await downloadJsonFile((resolved || baseUrl) + '/manifest.json');
    if (!remote) return { success: false, error: '无法获取远程 manifest，请确认仓库中存在 manifest.json' };
    const localOnly = [], remoteOnly = [];
    for (const f of Object.keys(localManifest.files)) { if (!remote.files[f]) localOnly.push(f); }
    for (const f of Object.keys(remote.files)) { if (!localManifest.files[f]) remoteOnly.push(f); }
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择差异导出目录', properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) return { success: false, message: '已取消' };
    const baseDir = path.join(result.filePaths[0], 'Img_Diff');
    const newDir = path.join(baseDir, 'New');
    const delDir = path.join(baseDir, 'Del');
    if (!fs.existsSync(newDir)) fs.mkdirSync(newDir, { recursive: true });
    if (!fs.existsSync(delDir)) fs.mkdirSync(delDir, { recursive: true });
    let copied = 0;
    for (const f of localOnly) {
      try {
        const src = path.join(packPath, f), dest = path.join(newDir, f);
        const ddir = path.dirname(dest);
        if (!fs.existsSync(ddir)) fs.mkdirSync(ddir, { recursive: true });
        if (fs.existsSync(src)) { fs.copyFileSync(src, dest); copied++; }
      } catch (_) {}
    }
    if (remoteOnly.length > 0) {
      fs.writeFileSync(path.join(delDir, 'missing_files.txt'), remoteOnly.join('\n'), 'utf-8');
    }
    return { success: true, newCount: copied, delCount: remoteOnly.length, outputDir: baseDir };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── 删除图包中的多余文件（用户确认后）──
ipcMain.handle('delete-extra-files', (_event, packPath, filePaths) => {
  try {
    if (!packPath || !fs.existsSync(packPath)) return { success: false, error: '文件夹不存在' };
    let deleted = 0;
    for (const fp of (filePaths || [])) {
      const fullPath = path.join(packPath, fp);
      // 安全检查：确保文件在 packPath 内
      const relative = path.relative(packPath, fullPath);
      if (relative.startsWith('..') || path.isAbsolute(relative)) continue;
      try {
        if (fs.existsSync(fullPath)) {
          fs.unlinkSync(fullPath);
          deleted++;
        }
      } catch (_) {}
    }
    clearSizeCache();
    clearImagePathCache();
    return { success: true, deleted };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('set-active-image-pack', (_event, packName) => {
  try {
    if (!dbDir) return { success: false, error: '数据库未初始化' };
    const userConfig = _getUserConfigCache();
    userConfig.activeImagePack = packName;
    saveUserConfig(userConfig);
    clearSizeCache();
    clearImagePathCache();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('clear-active-image-pack', () => {
  try {
    if (!dbDir) return { success: false, error: '数据库未初始化' };
    const userConfig = _getUserConfigCache();
    delete userConfig.activeImagePack;
    saveUserConfig(userConfig);
    clearSizeCache();
    clearImagePathCache();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── 获取种子数据各表条目统计（无需数据库即可调用）──
function getSeedStats() {
  const searchDirs = [
    // asarUnpack 解出路径
    path.join(process.resourcesPath || '', 'app.asar.unpacked', 'electron'),
    // 开发模式路径
    path.join(__dirname, '..', 'electron'),
    path.join(__dirname),
  ];
  let sqlDir = null;
  for (const d of searchDirs) {
    if (fs.existsSync(path.join(d, 'schema.sql'))) { sqlDir = d; break; }
  }
  if (!sqlDir) return {};

  const tables = ['characters','weapons','artifacts','materials','wishes','challenges','game_data',
    'enemies','element_reactions','character_talents','character_constellations'];

  const stats = {};
  for (const t of tables) stats[t] = 0;

  function countInFile(filename) {
    for (const d of searchDirs) {
      const p = path.join(d, filename);
      if (!fs.existsSync(p)) continue;
      try {
        let sql;
        const asarMatch = p.match(/\.asar[/\\]/);
        if (asarMatch) {
          // asar 内路径：直接走原始归档提取
          sql = extractFromAsar(p, asarMatch);
          if (!sql) continue;
        } else {
          // 非 asar 路径
          try { sql = fs.readFileSync(p, 'utf-8'); } catch (_) {}
          if (!sql) {
            try {
              const chunks = [];
              const fd = fs.openSync(p, 'r');
              const buf = Buffer.alloc(1024 * 1024);
              let bytesRead;
              while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
                chunks.push(buf.subarray(0, bytesRead).toString('utf-8'));
              }
              fs.closeSync(fd);
              sql = chunks.join('');
            } catch (_) {}
          }
        }
        if (!sql) continue;
        for (const t of tables) {
          const regex = new RegExp(`INSERT\\s+(?:OR\\s+IGNORE\\s+)?INTO\\s+"?${t}"?\\s*\\([^)]*\\)\\s*VALUES\\s*([^;]+)`, 'gi');
          let match;
          while ((match = regex.exec(sql)) !== null) {
            const valuesBlock = match[1];
            const rowCount = (valuesBlock.match(/\)\s*,\s*\(/g) || []).length + 1;
            stats[t] += rowCount;
          }
        }
        return;
      } catch (_) {}
    }
  }

  // 从 asar 归档中提取文件内容（接受预计算的 asarMatch 避免重复正则）
  function extractFromAsar(filePath, asarMatch) {
    try {
      if (!asarMatch) asarMatch = filePath.match(/\.asar[/\\]/);
      if (!asarMatch) return null;
      const asarEnd = asarMatch.index + 5;
      const asarPath = filePath.slice(0, asarEnd);
      const internalPath = filePath.slice(asarEnd + 1);
      if (!fs.existsSync(asarPath)) return null;
      const buf = fs.readFileSync(asarPath);
      const headerSize = buf.readUInt32LE(0);
      const headerStr = buf.subarray(4, 4 + headerSize).toString('utf-8');
      const header = JSON.parse(headerStr);
      const contentStart = 4 + headerSize + ((4 - ((headerSize + 4) % 4)) % 4);
      function findInAsar(files, target) {
        for (const [name, info] of Object.entries(files)) {
          if (target.startsWith(name + '/')) return findInAsar(info.files || {}, target.slice(name.length + 1));
          if (name === target && info.size != null) return { offset: contentStart + parseInt(info.offset || '0'), size: info.size };
        }
        return null;
      }
      const fi = findInAsar(header.files, internalPath);
      if (fi) return buf.subarray(fi.offset, fi.offset + fi.size).toString('utf-8');
    } catch (_) {}
    return null;
  }

  countInFile('seed.sql');
  for (let i = 1; i <= 5; i++) {
    countInFile(`seed_part${i}.sql`);
  }

  return stats;
}

ipcMain.handle('get-seed-stats', () => {
  try {
    const stats = getSeedStats();
    return { success: true, stats };
  } catch (e) {
    console.error('[get-seed-stats] error:', e.message);
    return { success: false, error: e.message };
  }
});

// ── 统一种子数据应用：建表 + 迁移 + 种子 INSERT OR IGNORE ──
function seedDatabase() {
  if (!db) throw new Error('数据库未初始化');
  migrateSchema();  // 先执行增量迁移，再导入种子数据

  const searchDirs = [
    // asarUnpack 解出路径
    path.join(process.resourcesPath || '', 'app.asar.unpacked', 'electron'),
    // 开发模式路径
    path.join(__dirname, '..', 'electron'),
    path.join(__dirname),
  ];

  let sqlDir = null;
  for (const d of searchDirs) {
    if (fs.existsSync(path.join(d, 'schema.sql'))) { sqlDir = d; break; }
  }
  if (!sqlDir) {
    throw new Error(`找不到SQL初始化文件。路径: ${searchDirs.join(', ')}`);
  }

  // 读取 SQL 文件的辅助函数（多层容错，处理 asar 内大文件读取限制）
  function readSqlFile(filename) {
    for (const d of searchDirs) {
      const p = path.join(d, filename);
      if (!fs.existsSync(p)) continue;
      // 如果是 asar 内路径（xxx.asar/yyy），直接走原始归档提取
      // 注意：必须精确匹配 .asar/ 或 .asar\，避免误匹配 app.asar.unpacked 目录
      const asarMatch = p.match(/\.asar[/\\]/);
      if (asarMatch) {
        try {
          const asarEnd = asarMatch.index + 5;
          const asarPath = p.slice(0, asarEnd);
          const internalPath = p.slice(asarEnd + 1); // skip the / after .asar
          if (!fs.existsSync(asarPath)) { console.log('[readSqlFile] asar not found:', asarPath); continue; }
          const buf = fs.readFileSync(asarPath);
          const headerSize = buf.readUInt32LE(0);
          const headerStr = buf.subarray(4, 4 + headerSize).toString('utf-8');
          const header = JSON.parse(headerStr);
          const contentStart = 4 + headerSize + ((4 - ((headerSize + 4) % 4)) % 4);
          function findInAsar(files, target) {
            for (const [name, info] of Object.entries(files)) {
              if (target.startsWith(name + '/')) return findInAsar(info.files || {}, target.slice(name.length + 1));
              if (name === target && info.size != null) return { offset: contentStart + parseInt(info.offset || '0'), size: info.size };
            }
            return null;
          }
          const fi = findInAsar(header.files, internalPath);
          if (fi) {
            console.log('[readSqlFile] asar-extract OK:', filename, `offset=${fi.offset} size=${fi.size}`);
            return buf.subarray(fi.offset, fi.offset + fi.size).toString('utf-8');
          }
          console.log('[readSqlFile] not found in asar:', internalPath, 'keys:', Object.keys(header.files || {}).join(', '));
        } catch (e) { console.log('[readSqlFile] asar-extract error:', e.message); }
        continue;
      }
      // 非 asar 路径：标准读取 + 分块读取回退
      try { return fs.readFileSync(p, 'utf-8'); } catch (_) {}
      try {
        const chunks = [];
        const fd = fs.openSync(p, 'r');
        const buf = Buffer.alloc(1024 * 1024);
        let bytesRead;
        while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
          chunks.push(buf.subarray(0, bytesRead).toString('utf-8'));
        }
        fs.closeSync(fd);
        return chunks.join('');
      } catch (_) {}
    }
    throw new Error(`无法读取: ${filename}`);
  }

  const countTables = ['characters','weapons','artifacts','materials','wishes','challenges','game_data',
    'character_talents','character_constellations','enemies','element_reactions'];

  db.run('BEGIN TRANSACTION');
  try {
    // 1. 建表
    const schemaSql = readSqlFile('schema.sql');
    dbExec(schemaSql);

    // 2. 统计更新前数据量
    const beforeCount = dbAll(
      'SELECT SUM(cnt) as total FROM (' + countTables.map(t => `SELECT COUNT(*) as cnt FROM ${t}`).join(' UNION ALL ') + ')',
      []
    )[0]?.total || 0;

    // 3. 种子数据导入（FK 关闭，INSERT OR IGNORE）
    db.exec('PRAGMA foreign_keys = OFF');
    try {
      if (fs.existsSync(path.join(sqlDir, 'seed.sql'))) {
        let seedSql = readSqlFile('seed.sql');
        seedSql = seedSql.replace(/INSERT INTO /gi, 'INSERT OR IGNORE INTO ');
        dbExec(seedSql);
      }
      for (let i = 1; i <= 5; i++) {
        const partName = `seed_part${i}.sql`;
        if (!fs.existsSync(path.join(sqlDir, partName))) continue;
        let seedSql = readSqlFile(partName);
        seedSql = seedSql.replace(/INSERT INTO /gi, 'INSERT OR IGNORE INTO ');
        dbExec(seedSql);
      }
    } finally {
      // 空 finally 确保事务继续，但保留之前的异常
    }

    db.run('COMMIT');
    db.exec('PRAGMA foreign_keys = ON');

    // 全新库：migrateSchema 在 schema.sql 之前跑过（game_data 还不存在会提前返回），
    // 所以内置的北陆图书馆 / 角色语音要在这里补一次。
    ensureNorthlandLibrary();
    ensureWisehallLibrary();
    ensureCharacterVoices();
    ensureQuestLibrary();

    const afterCount = dbAll(
      'SELECT SUM(cnt) as total FROM (' + countTables.map(t => `SELECT COUNT(*) as cnt FROM ${t}`).join(' UNION ALL ') + ')',
      []
    )[0]?.total || 0;
    const delta = afterCount - beforeCount;

    const message = delta > 0
      ? `数据更新完成，共新增 ${delta} 条记录`
      : '种子数据已是最新（所有条目均存在）';

    return { success: true, message, addedCount: delta };
  } catch (innerErr) {
    console.error('[seedDatabase] seed import error:', innerErr.message);
    db.run('ROLLBACK');
    try { db.exec('PRAGMA foreign_keys = ON'); } catch (_) {}
    throw innerErr;
  }
}

ipcMain.handle('init-database', () => {
  try {
    if (!dbDir) throw new Error('数据库路径未设置');

    // 2. 重置为默认基准库名
    activeBaseDb = DEFAULT_BASE_DB;
    saveConfig(dbDir);
    // 3. 关闭两个数据库
    closeDatabase();
    // 4. 删除两个 db 文件
    const basePath = getDbPath(dbDir);
    const userPath = getUserDbPath(dbDir);
    try { if (fs.existsSync(basePath)) fs.unlinkSync(basePath); } catch (_) {}
    try { if (fs.existsSync(userPath)) fs.unlinkSync(userPath); } catch (_) {}
    console.log('[init-database] deleted db files, re-creating from seed');
    // 5. 重新打开基准库（新建空库）并播种
    openDb(dbDir);
    const result = seedDatabase();
    dbSave();
    // 清除用户配置缓存，下次读取从磁盘重新加载
    _userConfigCache = null;

    return result;
  } catch (error) {
    console.error('[init-database] error:', error.message);
    return { error: error.message };
  }
});

// ── 更新种子数据（设置页，补充缺失条目）──
// 仅删除并重新初始化 silvermoon_terminal.db，保留 user.db
ipcMain.handle('update-database', () => {
  try {
    if (!dbDir) throw new Error('数据库路径未设置');
    // 备份 related_links 和 websites 数据（更新种子数据会清空基准库）
    let relatedBackup = null
    let websitesBackup = null
    // 北陆图书馆 / 角色语音属于可爬取的派生数据：更新基准数据不应把用户同步到的最新内容重置回随包版本
    let northlandBackup = null
    let northlandMetaBackup = null
    let voicesBackup = null
    try { relatedBackup = dbAll('SELECT * FROM related_links', []) } catch (_) {}
    try { websitesBackup = dbAll('SELECT * FROM websites', []) } catch (_) {}
    try { northlandBackup = dbAll('SELECT * FROM northland_entries', []) } catch (_) {}
    try { northlandMetaBackup = dbAll('SELECT * FROM northland_meta', []) } catch (_) {}
    try { voicesBackup = dbAll('SELECT * FROM character_voices', []) } catch (_) {}
    // 只关闭基准库（不碰 user.db — userDbSave 会额外改写 user.db 文件）
    const basePath = getDbPath(dbDir);
    if (db) { db.close(); db = null; }
    try { if (fs.existsSync(basePath)) fs.unlinkSync(basePath); } catch (_) {}
    console.log('[update-database] deleted base db, re-seeding');
    // 重建基准库（不通过 openDb，避免触发 openUserDb 重新加载 user.db）
    db = new SQL.Database();
    db.exec('PRAGMA foreign_keys = OFF');
    migrateSchema();
    const result = seedDatabase();
    // 恢复 related_links 数据
    if (relatedBackup && relatedBackup.length > 0) {
      try {
        for (const row of relatedBackup) {
          dbRun('INSERT OR IGNORE INTO related_links (id, source_type, source_id, target_type, target_id, label, sort_order, created_at) VALUES (?,?,?,?,?,?,?,?)',
            [row.id, row.source_type, row.source_id, row.target_type, row.target_id, row.label, row.sort_order, row.created_at])
        }
        console.log('[update-database] restored', relatedBackup.length, 'related_links')
      } catch (e) { console.warn('[update-database] failed to restore related_links:', e.message) }
    }
    // 恢复 websites 数据
    if (websitesBackup && websitesBackup.length > 0) {
      try {
        for (const row of websitesBackup) {
          dbRun('INSERT OR IGNORE INTO websites (id, title_zh, url, description_zh, icon, image, sort_order, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
            [row.id, row.title_zh, row.url, row.description_zh, row.icon, row.image, row.sort_order, row.created_at, row.updated_at])
        }
        console.log('[update-database] restored', websitesBackup.length, 'websites')
      } catch (e) { console.warn('[update-database] failed to restore websites:', e.message) }
    }
    // 恢复北陆图书馆（可能是开发者同步到的最新版本）
    if (northlandBackup && northlandBackup.length > 0) {
      try {
        dbRun('DELETE FROM northland_entries')
        for (const row of northlandBackup) {
          dbRun(`INSERT OR REPLACE INTO northland_entries
            (entry_key, parent_key, level, title, subtitle, path, content, summary, sort_order, anchor, source_url, updated_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
            [row.entry_key, row.parent_key, row.level, row.title, row.subtitle, row.path, row.content,
              row.summary, row.sort_order, row.anchor, row.source_url, row.updated_at])
        }
        if (northlandMetaBackup && northlandMetaBackup.length > 0) {
          const m = northlandMetaBackup[0]
          dbRun(`INSERT OR REPLACE INTO northland_meta
            (id, source_page, source_url, revision, entry_count, intro, last_synced_at, seed_version) VALUES (1,?,?,?,?,?,?,?)`,
            [m.source_page, m.source_url, m.revision, m.entry_count, m.intro, m.last_synced_at, m.seed_version ?? 0])
        }
        console.log('[update-database] restored', northlandBackup.length, 'northland entries')
      } catch (e) { console.warn('[update-database] failed to restore northland entries:', e.message) }
    }
    // 恢复角色语音（按角色批量爬取的结果）
    if (voicesBackup && voicesBackup.length > 0) {
      try {
        dbRun('DELETE FROM character_voices')
        for (const row of voicesBackup) {
          dbRun(`INSERT INTO character_voices
            (character_id, category, title, content, sort_order, source_url) VALUES (?,?,?,?,?,?)`,
            [row.character_id, row.category, row.title, row.content, row.sort_order, row.source_url])
        }
        console.log('[update-database] restored', voicesBackup.length, 'character voices')
      } catch (e) { console.warn('[update-database] failed to restore character voices:', e.message) }
    }
    dbSave();
    return result;
  } catch (error) {
    console.error('[update-database] error:', error.message);
    return { error: error.message };
  }
});

// ── 数据库完整性检查 ──
ipcMain.handle('db-check-integrity', () => {
  try {
    if (!db) throw new Error('数据库未初始化');
    const result = db.exec('PRAGMA integrity_check');
    const rows = [];
    if (result.length > 0 && result[0].values) {
      for (const row of result[0].values) rows.push(row[0]);
    }
    return { ok: rows.length === 1 && rows[0] === 'ok', rows };
  } catch (error) {
    return { error: error.message };
  }
});

// ── 修复 websites 表（删除重建，尽量保留数据）──
ipcMain.handle('db-repair-websites', () => {
  try {
    if (!db) throw new Error('数据库未初始化');

    // 先尝试抢救数据
    let existing = [];
    try {
      existing = dbAll('SELECT * FROM websites ORDER BY sort_order, id', []);
    } catch (selErr) {
      console.warn('[db-repair-websites] SELECT failed, will drop and recreate:', selErr.message);
      existing = null;
    }

    // 使用 exec() 直接执行 DDL（某些场景比 run() 更稳定）
    try {
      db.exec('DROP TABLE IF EXISTS websites');
    } catch (dropErr) {
      console.warn('[db-repair-websites] DROP via exec failed, trying run:', dropErr.message);
      try {
        db.run('DROP TABLE IF EXISTS websites');
      } catch (dropRunErr) {
        return { error: '无法删除损坏的 websites 表: ' + dropRunErr.message };
      }
    }

    // 重建表
    db.exec(`CREATE TABLE websites (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title_zh TEXT NOT NULL,
      url TEXT NOT NULL,
      description_zh TEXT,
      icon TEXT,
      image TEXT,
      sort_order INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT DEFAULT (datetime('now', 'localtime'))
    )`);

    // 还原数据
    let restored = 0;
    if (existing) {
      for (const row of existing) {
        const stmt = db.prepare(`INSERT INTO websites (title_zh, url, description_zh, icon, image, sort_order, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
        stmt.bind([
          row.title_zh, row.url, row.description_zh || null,
          row.icon || null, row.image || null, row.sort_order || 0,
          row.created_at || null, row.updated_at || null,
        ]);
        stmt.step();
        stmt.free();
        restored++;
      }
    }

    // 尝试持久化；如果 export 失败，至少内存中已修复
    try {
      dbSave();
    } catch (saveErr) {
      console.error('[db-repair-websites] dbSave failed (in-memory fix applied):', saveErr.message);
      return { success: true, restored, saveWarning: saveErr.message };
    }

    return { success: true, restored };
  } catch (error) {
    return { error: error.message };
  }
});

ipcMain.handle('db-query', (_event, sql, params = []) => {
  try {
    if (!db) throw new Error('数据库未初始化');
    const trimmed = sql.trim().toUpperCase();

    // ── 双数据库模式关闭：所有操作直接走基准库 ──
    if (!dualDbMode) {
      if (trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA')) {
        return { data: dbAll(sql, params) };
      }
      const result = dbRun(sql, params);
      try { dbSave(); } catch (saveErr) {
        return { changes: result.changes, lastId: result.lastId, saveError: saveErr.message };
      }
      return { changes: result.changes, lastId: result.lastId };
    }

    // ── SELECT / PRAGMA：查询基准库，合并 _user_delta（字段级覆盖）──
    if (trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA')) {
      const baseResult = dbAll(sql, params);
      if (userDb && trimmed.startsWith('SELECT')) {
        try {
          const tableName = _extractTableName(sql);
          // related_links：非 dev 模式下合并 user.db 中的用户修改
          if (tableName === 'related_links') {
            try {
              const userResult = dbAllOnDb(userDb, sql, params);
              if (userResult.length > 0) {
                return { data: userResult };
              }
            } catch (_) {}
            return { data: baseResult };
          }
          if (tableName) {
            // 调试：检查 characters 表是否有 delta
            if (tableName === 'characters' && userDb) {
              const count = userDb.exec("SELECT COUNT(*) as c FROM _user_delta WHERE table_name = 'characters'");
              const deltaCount = count?.[0]?.values?.[0]?.[0] || 0;
              if (deltaCount > 0) {
                console.log('[db-query] characters has', deltaCount, 'deltas, running merge');
              }
            }
            const merged = mergeWithUserDbDelta(tableName, baseResult, sql);
            if (merged !== baseResult) {
              console.log('[db-query] merged', tableName, 'rows:', baseResult.length, '→', merged.length);
            }
            return { data: merged };
          }
        } catch (e) {
          console.error('[db-query] merge error:', e.message);
        }
      }
      return { data: baseResult };
    }

    // ── 写操作：根据 devMode 路由 ──
    // related_links 在非 dev 模式写入 user.db，dev 模式写入基准库
    const writeTableName = _extractTableName(sql);
    const isRelatedLinks = writeTableName === 'related_links';

    if (devMode) {
      const result = dbRun(sql, params);
      try { dbSave(); } catch (saveErr) {
        return { changes: result.changes, lastId: result.lastId, saveError: saveErr.message };
      }
      return { changes: result.changes, lastId: result.lastId };
    } else {
      // 非开发者模式 → 写入 user.db（_user_delta 增量表）
      const udb = ensureUserDb();
      if (!udb) throw new Error('无法创建用户数据库');

      let result;
      // related_links：直接写入 user.db 的同名表
      if (isRelatedLinks) {
        result = dbRunOnDb(udb, sql, params);
      } else if (trimmed.startsWith('UPDATE')) {
        result = storeUpdateAsDelta(udb, sql, params);
      } else if (trimmed.startsWith('INSERT')) {
        result = storeInsertAsDelta(udb, sql, params);
      } else if (trimmed.startsWith('DELETE')) {
        const idMatch = sql.match(/WHERE\s+id\s*=\s*\?/i);
        if (writeTableName && idMatch && params.length > 0) {
          const delId = params[params.length - 1];
          try {
            const safeTable = writeTableName.replace(/'/g, "''");
            udb.exec(`INSERT OR REPLACE INTO _user_delta (table_name, row_id, column_name, new_value, op_type, updated_at) VALUES ('${safeTable}', ${Number(delId)}, '_deleted', '1', 'delete', datetime('now','localtime'))`);
            result = { changes: 1, lastId: null };
          } catch (e) {
            result = { changes: 0, lastId: null, error: e.message };
          }
        } else {
          result = dbRunOnDb(udb, sql, params);
        }
      } else {
        result = dbRunOnDb(udb, sql, params);
      }

      try { userDbSave(); } catch (saveErr) {
        return { changes: result.changes, lastId: result.lastId, saveError: saveErr.message };
      }
      // 清理与基准库一致的冗余 delta
      try { optimizeUserDb(); userDbSave(); } catch (_) {}
      return { changes: result.changes, lastId: result.lastId };
    }
  } catch (error) {
    return { error: error.message };
  }
});

// ═══════════════════════════════════════════════════
// 摹忆中枢 — 地图模块 IPC handlers
// ═══════════════════════════════════════════════════

// 地图数据查询（SELECT on baseline DB + user.db 合并）
ipcMain.handle('map-query', (_event, sql, params = []) => {
  try {
    if (!db) throw new Error('数据库未初始化');
    const trimmed = sql.trim().toUpperCase();
    const trimmedRaw = sql.trim();
    if (!trimmed.startsWith('SELECT') && !trimmed.startsWith('PRAGMA')) {
      throw new Error('map-query 仅支持 SELECT/PRAGMA');
    }
    // 先查基准库
    const baseData = dbAll(sql, params);
    // dualDbMode 下，对 map_marker_placements / map_textboxes 合并 user.db 数据
    if (dualDbMode && userDb && (trimmedRaw.includes('map_marker_placements') || trimmedRaw.includes('map_textboxes'))) {
      try {
        // 检查 user.db 中是否有同名的表
        const tblResult = userDb.exec("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('map_marker_placements','map_textboxes')");
        const userTables = new Set((tblResult[0]?.values || []).map(r => r[0]));
        const tableInSql = trimmedRaw.includes('map_marker_placements') ? 'map_marker_placements' : 'map_textboxes';
        if (userTables.has(tableInSql)) {
          const userRows = dbAllOnDb(userDb, sql, params);
          // 按 id 去重合并（user.db 中的 id 不应与基准库冲突，但以防万一）
          const idSet = new Set(baseData.map(r => r.id));
          for (const row of userRows) {
            if (!idSet.has(row.id)) {
              baseData.push(row);
              idSet.add(row.id);
            }
          }
        }
      } catch (_) { /* user.db 可能不存在对应表 */ }
    }
    return { data: baseData };
  } catch (e) {
    return { error: e.message };
  }
});

// 地图数据写入基准库（开发者模式：地图配置、标点模板、文本框）
ipcMain.handle('map-exec-baseline', (_event, sql, params = []) => {
  try {
    if (!db) throw new Error('数据库未初始化');
    const result = dbRun(sql, params);
    dbSave();
    return { changes: result.changes, lastId: result.lastId };
  } catch (e) {
    return { error: e.message };
  }
});

// 地图数据写入 user.db（用户标点放置等）
ipcMain.handle('map-exec-user', (_event, sql, params = []) => {
  try {
    const udb = ensureUserDb();
    if (!udb) throw new Error('无法创建用户数据库');
    const result = dbRunOnDb(udb, sql, params);
    userDbSave();
    return { changes: result.changes, lastId: result.lastId };
  } catch (e) {
    return { error: e.message };
  }
});

// 读取地图配置
ipcMain.handle('map-get-config', (_event, mapId) => {
  try {
    if (!db) throw new Error('数据库未初始化');
    const rows = dbAll("SELECT * FROM map_maps WHERE id = ?", [mapId]);
    if (rows.length === 0) return { error: '地图不存在' };
    const row = rows[0];
    row.config = typeof row.config === 'string' ? JSON.parse(row.config) : row.config;
    return { success: true, map: row };
  } catch (e) {
    return { error: e.message };
  }
});

// 保存/更新地图配置
ipcMain.handle('map-save-config', (_event, mapId, nameZh, config) => {
  try {
    if (!db) throw new Error('数据库未初始化');
    if (typeof nameZh === 'object' || config === undefined) throw new Error('参数错误：nameZh 和 config 必须提供');
    const configJson = typeof config === 'string' ? config : JSON.stringify(config);
    const existing = dbAll("SELECT id FROM map_maps WHERE id = ?", [mapId]);
    if (existing.length > 0) {
      dbRun("UPDATE map_maps SET name_zh = ?, config = ?, updated_at = datetime('now','localtime') WHERE id = ?", [nameZh, configJson, mapId]);
    } else {
      const maxOrder = dbAll("SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_sort FROM map_maps")[0]?.next_sort ?? 0;
      dbRun("INSERT INTO map_maps (id, name_zh, config, sort_order) VALUES (?, ?, ?, ?)", [mapId, nameZh, configJson, maxOrder]);
    }
    dbSave();
    return { success: true };
  } catch (e) {
    return { error: e.message };
  }
});

// 地图标定初始化：选择原图 → 返回预览 + 图片信息
ipcMain.handle('map-init-calibration', async (_event, existingMapId) => {
  try {
    if (!dbDir) throw new Error('数据库未初始化');
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择地图原图',
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }],
      properties: ['openFile'],
    });
    if (result.canceled || result.filePaths.length === 0) return { canceled: true };

    const srcPath = result.filePaths[0];
    const ext = path.extname(srcPath).toLowerCase();

    // 读取图片尺寸（通过 nativeImage）
    const img = nativeImage.createFromPath(srcPath);
    if (!img || img.isEmpty()) throw new Error('无法读取图片');
    const { width: imgW, height: imgH } = img.getSize();
    if (imgW === 0 || imgH === 0) throw new Error('图片尺寸无效');

    // 生成预览图（最大 2048px 宽）
    const previewMaxW = 4096;
    let previewData = null;
    if (imgW > previewMaxW) {
      const previewH = Math.round(imgH * (previewMaxW / imgW));
      const preview = img.resize({ width: previewMaxW, height: previewH });
      if (preview && !preview.isEmpty()) {
        previewData = `data:image/png;base64,${preview.toPNG().toString('base64')}`;
      }
    } else {
      // 小于预览尺寸，直接读取原图
      const rawBuf = fs.readFileSync(srcPath);
      const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      previewData = `data:${mime};base64,${rawBuf.toString('base64')}`;
    }

    return {
      success: true,
      srcPath,
      srcName: path.basename(srcPath, path.extname(srcPath)),
      imageW: imgW,
      imageH: imgH,
      previewData,
      previewW: Math.min(imgW, previewMaxW),
      previewH: Math.round(imgH * (Math.min(imgW, previewMaxW) / imgW)),
    };
  } catch (e) {
    return { error: e.message };
  }
});

// ═══════════════════════════════════════════════════
// 摹忆中枢 — 切片系统
// ═══════════════════════════════════════════════════

/**
 * 在地图切片中按世界坐标查找文件（忽略哈希后缀）
 * 搜索模式：map_{mapId}_{worldRow}_{worldCol}_*
 */
// ── 切片文件索引缓存：避免每次读取切片都遍历目录 ──
// mapId → Map<"row_col", { filepath, mtime }>
const tileFileIndex = new Map();

async function buildTileIndex(imagesDir, mapId) {
  const index = new Map();
  const prefix = `map_${mapId}_`;

  async function walk(dir) {
    try {
      const entries = await fs.promises.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) {
          await walk(path.join(dir, entry.name));
        } else if (entry.isFile() && entry.name.startsWith(prefix)) {
          const suffix = entry.name.slice(prefix.length);
          const parts = suffix.split('_');
          if (parts.length < 3) continue;
          const row = parseInt(parts[0], 10);
          const col = parseInt(parts[1], 10);
          if (isNaN(row) || isNaN(col)) continue;
          const key = `${row}_${col}`;
          const filepath = path.join(dir, entry.name);
          // 同一 row_col 可能有多个哈希版本，取 mtime 最新的
          try {
            const stat = await fs.promises.stat(filepath);
            const existing = index.get(key);
            if (!existing || stat.mtimeMs > existing.mtime) {
              index.set(key, { filepath, mtime: stat.mtimeMs });
            }
          } catch (_) {
            if (!index.has(key)) {
              index.set(key, { filepath, mtime: 0 });
            }
          }
        }
      }
    } catch (_) {}
  }

  await walk(imagesDir);
  return index;
}

function invalidateTileFileCache(mapId) {
  tileFileIndex.delete(mapId);
}

async function resolveMapTile(imagesDir, mapId, worldRow, worldCol) {
  let index = tileFileIndex.get(mapId);
  if (!index) {
    index = await buildTileIndex(imagesDir, mapId);
    tileFileIndex.set(mapId, index);
  }
  const entry = index.get(`${worldRow}_${worldCol}`);
  return entry ? entry.filepath : null;
}

/**
 * 列出某地图的所有切片文件（返回 { worldRow, worldCol, filepath, hash }[]）
 */
function listMapTiles(imagesDir, mapId) {
  const prefix = `map_${mapId}_`;
  const tiles = [];

  function parseFile(filepath, name) {
    if (!name.startsWith(prefix)) return;
    const suffix = name.slice(prefix.length);
    const parts = suffix.split('_');
    if (parts.length < 3) return;
    const row = parseInt(parts[0], 10);
    const col = parseInt(parts[1], 10);
    if (isNaN(row) || isNaN(col)) return;
    const hashExt = parts.slice(2).join('_');
    const hash = hashExt.includes('.') ? hashExt.slice(0, hashExt.lastIndexOf('.')) : hashExt;
    tiles.push({ worldRow: row, worldCol: col, filepath, hash });
  }

  function walk(dir) {
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) {
          walk(path.join(dir, entry.name));
        } else if (entry.isFile()) {
          parseFile(path.join(dir, entry.name), entry.name);
        }
      }
    } catch (_) {}
  }

  walk(imagesDir);
  return tiles;
}

// 清除某地图的所有切片和全图文件
ipcMain.handle('map-clear-tiles', async (_event, mapId) => {
  try {
    if (!dbDir) throw new Error('数据库未初始化');
    const imagesDir = getImagesDir(dbDir);
    const tiles = listMapTiles(imagesDir, mapId);
    for (const tile of tiles) {
      try { fs.unlinkSync(tile.filepath); } catch (_) {}
    }
    // 删除全图文件
    const fullPath = path.join(imagesDir, `map_${mapId}_full.jpg`);
    try { fs.unlinkSync(fullPath); } catch (_) {}
    // 清空图片路径缓存和图片内容缓存
    clearImagePathCache();
    invalidateImageContentCache(mapId);
    invalidateTileFileCache(mapId);
    return { success: true, deleted: tiles.length };
  } catch (e) {
    return { error: e.message };
  }
});

// 切片地图：加载原图 → 按世界坐标切割 → 哈希命名 → 写入图包
ipcMain.handle('map-start-slice', async (_event, mapId, srcPath, config) => {
  try {
    if (!dbDir) throw new Error('数据库未初始化');

    const imagesDir = getImagesDir(dbDir);
    if (!fs.existsSync(imagesDir)) fs.mkdirSync(imagesDir, { recursive: true });

    const { anchorA, anchorB, distance, scale, mapW, mapH, srcPxPerTile = 1024, tileFormat } = config;
    if (!anchorA || !anchorB || !scale) throw new Error('标定数据不完整');

    const [ax, ay] = anchorA;

    // 加载原图
    const fullImg = nativeImage.createFromPath(srcPath);
    if (!fullImg || fullImg.isEmpty()) throw new Error('无法加载原图');
    const imgW = fullImg.getSize().width;
    const imgH = fullImg.getSize().height;

    // ── 源像素驱动的切片模型 ──
    // 每片固定覆盖 srcPxPerTile 个源像素并按 1:1 输出（零降采样），
    // 切片的世界尺寸 = srcPxPerTile * scale。切片数量与画质因此都与 AB
    // 标定无关：AB 只决定世界比例尺，切片数只取决于原图大小。
    const srcExt = path.extname(srcPath).toLowerCase();
    const isJpegSrc = srcExt === '.jpg' || srcExt === '.jpeg';
    const useJpeg = tileFormat === 'jpg' || tileFormat === 'jpeg'
      || (tileFormat !== 'png' && isJpegSrc);

    // 计算原图覆盖的世界坐标范围
    // 世界坐标 (wx, wy) = (px - ax) * scale, (py - ay) * scale
    // 原图像素 (px, py) = wx / scale + ax, wy / scale + ay
    const minWorldX = -ax * scale;
    const minWorldY = -ay * scale;
    const maxWorldX = (imgW - ax) * scale;
    const maxWorldY = (imgH - ay) * scale;

    const worldTileSize = srcPxPerTile * scale;
    const minRow = Math.floor(minWorldY / worldTileSize);
    const maxRow = Math.ceil(maxWorldY / worldTileSize);
    const minCol = Math.floor(minWorldX / worldTileSize);
    const maxCol = Math.ceil(maxWorldX / worldTileSize);

    const totalTiles = (maxRow - minRow) * (maxCol - minCol);

    // ── 超大地图兜底：限制总切片数防止数万小文件（代价：增大每片源像素 → 轻度降采样） ──
    const MAX_TOTAL_TILES = 1200;
    let effectiveSrcPx = srcPxPerTile;
    if (totalTiles > MAX_TOTAL_TILES) {
      // 计算所需的每片源像素数（按面积比例缩放）
      const targetPerSide = Math.sqrt(MAX_TOTAL_TILES);
      const newSrcPx = Math.max(srcPxPerTile, Math.ceil(Math.max(imgW, imgH) / targetPerSide));
      effectiveSrcPx = Math.ceil(newSrcPx / 256) * 256;  // 对齐到 256 的倍数
      console.log(`[slice] 总切片数 ${totalTiles} 超过上限 ${MAX_TOTAL_TILES}，` +
        `增大每片源像素 ${srcPxPerTile} → ${effectiveSrcPx}（原图 ${imgW}×${imgH}）`);
    }
    // 使用 effectiveSrcPx（可能已增大）重新计算行列范围
    const sliceSrcPx = effectiveSrcPx;
    const sliceWorldSize = sliceSrcPx * scale;
    const sliceMinRow = Math.floor(minWorldY / sliceWorldSize);
    const sliceMaxRow = Math.ceil(maxWorldY / sliceWorldSize);
    const sliceMinCol = Math.floor(minWorldX / sliceWorldSize);
    const sliceMaxCol = Math.ceil(maxWorldX / sliceWorldSize);
    const actualTotal = (sliceMaxRow - sliceMinRow) * (sliceMaxCol - sliceMinCol);

    let processed = 0;
    const errors = [];

    for (let worldRow = sliceMinRow; worldRow < sliceMaxRow; worldRow++) {
      for (let worldCol = sliceMinCol; worldCol < sliceMaxCol; worldCol++) {
        // 切片在原图上覆盖的像素区域（1:1 输出，无需缩放）
        const pxStart = Math.round(worldCol * sliceSrcPx + ax);
        const pyStart = Math.round(worldRow * sliceSrcPx + ay);

        // 有效重叠区域（clamp 到图像边界）
        const cropX = Math.max(0, pxStart);
        const cropY = Math.max(0, pyStart);
        const cropW = Math.max(0, Math.min(pxStart + sliceSrcPx, imgW) - cropX);
        const cropH = Math.max(0, Math.min(pyStart + sliceSrcPx, imgH) - cropY);

        if (cropW <= 0 || cropH <= 0) {
          processed++;
          continue;
        }

        try {
          let tile = fullImg.crop({ x: cropX, y: cropY, width: cropW, height: cropH });
          if (!tile || tile.isEmpty()) throw new Error('裁剪失败');

          // 边缘片只裁不放大，pad 到完整切片尺寸（透明）
          const offsetX = Math.round(cropX - pxStart);
          const offsetY = Math.round(cropY - pyStart);
          if (offsetX > 0 || offsetY > 0 || cropW < sliceSrcPx || cropH < sliceSrcPx) {
            const srcBuf = tile.toBitmap();
            const dstBuf = Buffer.alloc(sliceSrcPx * sliceSrcPx * 4, 0);
            for (let row = 0; row < cropH && (offsetY + row) < sliceSrcPx; row++) {
              const srcOff = row * cropW * 4;
              const dstOff = ((offsetY + row) * sliceSrcPx + offsetX) * 4;
              srcBuf.copy(dstBuf, dstOff, srcOff, srcOff + cropW * 4);
            }
            tile = nativeImage.createFromBitmap(dstBuf, { width: sliceSrcPx, height: sliceSrcPx });
          }

          const buf = useJpeg ? tile.toJPEG(92) : tile.toPNG();
          const ext = useJpeg ? 'jpg' : 'png';
          const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8);
          const filename = `map_${mapId}_${worldRow}_${worldCol}_${hash}.${ext}`;
          fs.writeFileSync(path.join(imagesDir, filename), buf);
        } catch (tileErr) {
          errors.push(`Tile (${worldRow},${worldCol}): ${tileErr.message}`);
        }
        processed++;
      }
    }

    // ── 生成降采样整图（用于低缩放时替代切片网格） ──
    let fullImagePath = null;
    try {
      const FULL_MAX = 8192; // 最长边不超过 8192px
      const maxDim = Math.max(imgW, imgH);
      if (maxDim > FULL_MAX) {
        const scaleRatio = FULL_MAX / maxDim;
        const thumbW = Math.round(imgW * scaleRatio);
        const thumbH = Math.round(imgH * scaleRatio);
        const thumb = fullImg.resize({ width: thumbW, height: thumbH });
        const buf = thumb.toJPEG(92);
        const fullFilename = `map_${mapId}_full.jpg`;
        fs.writeFileSync(path.join(imagesDir, fullFilename), buf);
        fullImagePath = fullFilename;
        console.log(`[slice] 降采样整图 ${fullFilename} (${thumbW}×${thumbH})`);
      } else {
        // 原图已小于阈值，直接复制
        const buf = fullImg.toJPEG(92);
        const fullFilename = `map_${mapId}_full.jpg`;
        fs.writeFileSync(path.join(imagesDir, fullFilename), buf);
        fullImagePath = fullFilename;
      }
    } catch (fullErr) {
      console.error('[slice] 生成降采样整图失败:', fullErr.message);
    }

    // 更新 config 中的切片元数据
    const updatedConfig = {
      ...config,
      tileSize: sliceWorldSize,
      srcPxPerTile: sliceSrcPx,
      maxNativeZoom: 1 / scale,
      tileCount: { rows: sliceMaxRow - sliceMinRow, cols: sliceMaxCol - sliceMinCol },
      tileRange: { minRow: sliceMinRow, maxRow: sliceMaxRow, minCol: sliceMinCol, maxCol: sliceMaxCol },
      fullImage: fullImagePath,
      slicedAt: new Date().toISOString(),
    };

    // 保存到 DB
    const configJson = JSON.stringify(updatedConfig);
    const existing = dbAll("SELECT id FROM map_maps WHERE id = ?", [mapId]);
    if (existing.length > 0) {
      dbRun("UPDATE map_maps SET config = ?, updated_at = datetime('now','localtime') WHERE id = ?", [configJson, mapId]);
    }
    dbSave();

    // 清空图片路径缓存和图片内容缓存，确保后续读取能发现新文件
    clearImagePathCache();
    invalidateImageContentCache(mapId);
    invalidateTileFileCache(mapId);

    return {
      success: true,
      totalTiles: actualTotal,
      processed,
      errors: errors.length > 0 ? errors : undefined,
      tileRange: { minRow: sliceMinRow, maxRow: sliceMaxRow, minCol: sliceMinCol, maxCol: sliceMaxCol },
    };
  } catch (e) {
    return { error: e.message };
  }
});

// ── 手动生成/替换全图（选择原图→降采样→写入图包） ──
ipcMain.handle('map-generate-full', async (_event, mapId) => {
  try {
    if (!dbDir) throw new Error('数据库未初始化');
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择高清原图以生成低缩放全图',
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }],
      properties: ['openFile'],
    });
    if (result.canceled || result.filePaths.length === 0) return { canceled: true };

    const srcPath = result.filePaths[0];
    const fullImg = nativeImage.createFromPath(srcPath);
    if (!fullImg || fullImg.isEmpty()) throw new Error('无法读取图片');
    const { width: imgW, height: imgH } = fullImg.getSize();

    // 缩放到最长边 8192，JPEG 质量 92
    const FULL_MAX = 8192;
    const maxDim = Math.max(imgW, imgH);
    const scaleRatio = Math.min(1, FULL_MAX / maxDim);
    const outW = Math.round(imgW * scaleRatio);
    const outH = Math.round(imgH * scaleRatio);
    const thumb = (scaleRatio < 1) ? fullImg.resize({ width: outW, height: outH }) : fullImg;
    const buf = thumb.toJPEG(92);

    const imagesDir = getImagesDir(dbDir);
    if (!fs.existsSync(imagesDir)) fs.mkdirSync(imagesDir, { recursive: true });
    const fullFilename = `map_${mapId}_full.jpg`;
    fs.writeFileSync(path.join(imagesDir, fullFilename), buf);

    // 更新 config
    const existing = dbAll("SELECT config FROM map_maps WHERE id = ?", [mapId]);
    if (existing.length > 0) {
      let cfg = typeof existing[0].config === 'string' ? JSON.parse(existing[0].config) : existing[0].config;
      cfg.fullImage = fullFilename;
      dbRun("UPDATE map_maps SET config = ?, updated_at = datetime('now','localtime') WHERE id = ?", [JSON.stringify(cfg), mapId]);
      dbSave();
    }
    return { success: true, fullImage: fullFilename };
  } catch (e) {
    return { error: e.message };
  }
});

// 读取地图切片（按世界坐标，自动忽略哈希后缀）
ipcMain.handle('map-read-tile', async (_event, mapId, worldRow, worldCol, maxWidth) => {
  try {
    if (!dbDir) throw new Error('数据库未初始化');
    const imagesDir = getImagesDir(dbDir);
    const fp = await resolveMapTile(imagesDir, mapId, worldRow, worldCol);
    if (!fp) return { error: '切片不存在' };
    // 地图切片可能是体积不大的超大 JPEG；必须兑现 maxWidth，否则渲染器仍会
    // 解码完整 2816px 切片，在 10% 层级切换时形成明显的解码/GPU 峰值。
    return await readImageFile(fp, maxWidth);
  } catch (e) {
    return { error: e.message };
  }
});

// 获取某地图的所有切片列表
ipcMain.handle('map-list-tiles', (_event, mapId) => {
  try {
    if (!dbDir) throw new Error('数据库未初始化');
    const imagesDir = getImagesDir(dbDir);
    const tiles = listMapTiles(imagesDir, mapId);
    return { success: true, tiles };
  } catch (e) {
    return { error: e.message };
  }
});

// 把数组切成固定大小的批次，避免 SQLite 变量数量超限
function chunkArray(list, size) {
  const chunks = [];
  for (let i = 0; i < list.length; i += size) chunks.push(list.slice(i, i + size));
  return chunks;
}

// 删除敌情页里引用这些摹忆中枢实例的关联（自动 enemy_locations + 手动 enemy_manual_locations）。
// 关联表没有外键，数据库又开了 PRAGMA foreign_keys=OFF，所以必须显式清理。
function deleteEnemyLocationLinks(placementIds) {
  if (!db) return 0;
  const ids = [...new Set((placementIds || []).map(id => String(id || '')).filter(Boolean))];
  if (ids.length === 0) return 0;
  let deleted = 0;
  for (const chunk of chunkArray(ids, 400)) {
    const placeholders = chunk.map(() => '?').join(',');
    for (const table of ['enemy_locations', 'enemy_manual_locations']) {
      try {
        deleted += dbRun(`DELETE FROM ${table} WHERE placement_id IN (${placeholders})`, chunk).changes;
      } catch (_) { /* 旧库可能还没有敌情关联表 */ }
    }
  }
  return deleted;
}

// 启动时清理历史遗留：敌情关联指向的标点实例已经不存在。
// 只处理有 placement_id 的关联；没有 placement_id 的旧自动记录保持原样。
function pruneOrphanEnemyLocationLinks() {
  if (!db) return 0;
  try {
    const tables = new Set(dbAll("SELECT name FROM sqlite_master WHERE type = 'table'", []).map(row => String(row.name)));
    if (!tables.has('enemy_locations') && !tables.has('enemy_manual_locations')) return 0;
    const validPlacements = new Set();
    try {
      for (const row of dbAll('SELECT id FROM map_marker_placements', [])) validPlacements.add(String(row.id));
    } catch (_) {}
    if (userDb) {
      try {
        for (const row of dbAllOnDb(userDb, 'SELECT id FROM map_marker_placements', [])) validPlacements.add(String(row.id));
      } catch (_) {}
    }
    let deleted = 0;
    for (const table of ['enemy_locations', 'enemy_manual_locations']) {
      if (!tables.has(table)) continue;
      let rows = [];
      try {
        rows = dbAll(`SELECT id, placement_id FROM ${table} WHERE placement_id IS NOT NULL AND placement_id != ''`, []);
      } catch (_) { continue; }
      const orphanIds = rows
        .filter(row => !validPlacements.has(String(row.placement_id)))
        .map(row => row.id);
      for (const chunk of chunkArray(orphanIds, 400)) {
        const placeholders = chunk.map(() => '?').join(',');
        try {
          deleted += dbRun(`DELETE FROM ${table} WHERE id IN (${placeholders})`, chunk).changes;
        } catch (_) {}
      }
    }
    if (deleted > 0) {
      dbSave();
      console.log(`[enemies] 已清理 ${deleted} 条失效标点关联`);
    }
    return deleted;
  } catch (e) {
    console.warn('[enemies] 清理失效标点关联失败:', e.message);
    return 0;
  }
}

// 删除地图（含切片文件和数据库记录）
ipcMain.handle('map-delete', async (_event, mapId) => {
  try {
    if (!db || !dbDir) throw new Error('数据库未初始化');
    invalidateTileFileCache(mapId);
    // 删除切片文件
    const imagesDir = getImagesDir(dbDir);
    const tiles = listMapTiles(imagesDir, mapId);
    for (const t of tiles) {
      try { fs.unlinkSync(t.filepath); } catch (_) {}
    }
    // 清理敌情里引用该地图标点的关联；foreign_keys=OFF，CASCADE 不能依赖
    const placementIds = [];
    try {
      for (const row of dbAll('SELECT id FROM map_marker_placements WHERE map_id = ?', [mapId])) placementIds.push(row.id);
    } catch (_) {}
    if (userDb) {
      try {
        for (const row of dbAllOnDb(userDb, 'SELECT id FROM map_marker_placements WHERE map_id = ?', [mapId])) placementIds.push(row.id);
      } catch (_) {}
    }
    deleteEnemyLocationLinks(placementIds);
    // 有些旧自动关联没有 placement_id，按 map_id 兜底清理
    try { dbRun('DELETE FROM enemy_locations WHERE map_id = ?', [mapId]); } catch (_) {}
    // 删除数据库记录
    dbRun("DELETE FROM map_maps WHERE id = ?", [mapId]);
    dbSave();
    return { success: true };
  } catch (e) { return { error: e.message }; }
});

// 调整地图排序
ipcMain.handle('map-reorder', (_event, orderedIds) => {
  try {
    if (!db) throw new Error('数据库未初始化');
    db.exec("UPDATE map_maps SET sort_order = CASE id " +
      orderedIds.map((id, i) => `WHEN '${id.replace(/'/g, "''")}' THEN ${i}`).join(' ') +
      " ELSE sort_order END");
    dbSave();
    return { success: true };
  } catch (e) { return { error: e.message }; }
});

// 更新标点分类
ipcMain.handle('map-update-marker-category', (_event, markerId, category) => {
  try {
    if (!db) throw new Error('数据库未初始化');
    dbRun("UPDATE map_markers SET category = ?, updated_at = datetime('now','localtime') WHERE id = ?", [category, markerId]);
    dbSave();
    return { success: true };
  } catch (e) { return { error: e.message }; }
});

// 删除标点模板（同时清掉基准库与 user.db 中的实例）
// 注意：数据库连接设置了 PRAGMA foreign_keys = OFF，不能依赖 ON DELETE CASCADE。
ipcMain.handle('map-delete-marker', (_event, markerId) => {
  try {
    if (!db) throw new Error('数据库未初始化');
    // 先收集实例 ID，删完 placement 后就无法再按 marker_id 反查敌情关联了
    const placementIds = [];
    try {
      for (const row of dbAll("SELECT id FROM map_marker_placements WHERE marker_id = ?", [markerId])) placementIds.push(row.id);
    } catch (_) {}
    if (userDb) {
      try {
        for (const row of dbAllOnDb(userDb, "SELECT id FROM map_marker_placements WHERE marker_id = ?", [markerId])) placementIds.push(row.id);
      } catch (_) {}
    }
    let deletedPlacements = 0;
    if (userDb) {
      try {
        const userRes = dbRunOnDb(userDb, "DELETE FROM map_marker_placements WHERE marker_id = ?", [markerId]);
        deletedPlacements += userRes.changes;
        if (userRes.changes > 0) userDbSave();
      } catch (_) { /* userDb 无此表，跳过 */ }
    }
    const baseRes = dbRun("DELETE FROM map_marker_placements WHERE marker_id = ?", [markerId]);
    deletedPlacements += baseRes.changes;
    dbRun("DELETE FROM map_markers WHERE id = ?", [markerId]);
    const deletedEnemyLinks = deleteEnemyLocationLinks(placementIds);
    dbSave();
    return { success: true, deletedPlacements, deletedEnemyLinks };
  } catch (e) { return { error: e.message }; }
});

// 更新标点模板（仅更新传入的非 undefined 字段）
ipcMain.handle('map-update-marker', (_event, markerId, updates) => {
  try {
    if (!db) throw new Error('数据库未初始化');
    const fields = [];
    const params = [];
    const validFields = ['marker_type', 'image_filename', 'name_zh', 'category', 'visibility', 'base_config', 'special_function'];
    for (const [k, v] of Object.entries(updates || {})) {
      if (k === 'is_favorite') {
        fields.push('is_favorite=?');
        params.push(v ? 1 : 0);
      } else if (validFields.includes(k) && v !== undefined) {
        fields.push(`${k}=?`);
        params.push(v);
      }
    }
    if (fields.length === 0) return { success: true };
    params.push(markerId);
    dbRun(`UPDATE map_markers SET ${fields.join(',')}, updated_at=datetime('now','localtime') WHERE id=?`, params);
    dbSave();
    return { success: true };
  } catch (e) { return { error: e.message }; }
});

// 调整标点排序
ipcMain.handle('map-reorder-markers', (_event, orderedIds) => {
  try {
    if (!db) throw new Error('数据库未初始化');
    db.exec("UPDATE map_markers SET sort_order = CASE id " +
      orderedIds.map((id, i) => `WHEN '${id.replace(/'/g, "''")}' THEN ${i}`).join(' ') +
      " ELSE sort_order END");
    dbSave();
    return { success: true };
  } catch (e) { return { error: e.message }; }
});

// 更新文本框（只更新传入的非 undefined 字段）
ipcMain.handle('map-update-textbox', (_event, id, updates) => {
  try {
    if (!db) throw new Error('数据库未初始化');
    const fields = [];
    const params = [];
    for (const [k, v] of Object.entries(updates || {})) {
      if (v !== undefined) { fields.push(`${k}=?`); params.push(v); }
    }
    if (fields.length === 0) return { success: true };
    params.push(id);
    dbRun(`UPDATE map_textboxes SET ${fields.join(',')}, updated_at=datetime('now','localtime') WHERE id=?`, params);
    dbSave();
    return { success: true };
  } catch (e) { return { error: e.message }; }
});

// 删除已放置标点
ipcMain.handle('map-delete-placement', (_event, placementId) => {
  try {
    if (!db && !userDb) throw new Error('数据库未初始化');
    // 先尝试 user.db，再试基准库
    if (userDb) {
      try {
        const res = dbRunOnDb(userDb, "DELETE FROM map_marker_placements WHERE id = ?", [placementId]);
        if (res.changes > 0) {
          const deletedEnemyLinks = deleteEnemyLocationLinks([placementId]);
          if (deletedEnemyLinks > 0) dbSave();
          userDbSave();
          return { success: true, deletedEnemyLinks };
        }
      } catch (_) { /* userDb 无此表，fallback 到基准库 */ }
    }
    dbRun("DELETE FROM map_marker_placements WHERE id = ?", [placementId]);
    const deletedEnemyLinks = deleteEnemyLocationLinks([placementId]);
    dbSave();
    return { success: true, deletedEnemyLinks };
  } catch (e) { return { error: e.message }; }
});

// 批量删除已放置标点（标点管理器清理实例用）
ipcMain.handle('map-delete-placements', (_event, placementIds) => {
  try {
    if (!db && !userDb) throw new Error('数据库未初始化');
    const ids = Array.isArray(placementIds)
      ? [...new Set(placementIds.filter(id => typeof id === 'string' && id))]
      : [];
    if (ids.length === 0) return { success: true, deleted: 0, deletedEnemyLinks: 0 };
    // SQLite 的变量数量有上限（默认 999），实例多的标点必须分批删。
    const chunkSize = 400;
    const chunks = [];
    for (let i = 0; i < ids.length; i += chunkSize) chunks.push(ids.slice(i, i + chunkSize));
    let deleted = 0;
    if (userDb) {
      try {
        for (const chunk of chunks) {
          const placeholders = chunk.map(() => '?').join(',');
          const userRes = dbRunOnDb(userDb, `DELETE FROM map_marker_placements WHERE id IN (${placeholders})`, chunk);
          deleted += userRes.changes;
        }
        userDbSave();
      } catch (_) { /* userDb 无此表，跳过 */ }
    }
    for (const chunk of chunks) {
      const placeholders = chunk.map(() => '?').join(',');
      const baseRes = dbRun(`DELETE FROM map_marker_placements WHERE id IN (${placeholders})`, chunk);
      deleted += baseRes.changes;
    }
    const deletedEnemyLinks = deleteEnemyLocationLinks(ids);
    dbSave();
    return { success: true, deleted, deletedEnemyLinks };
  } catch (e) { return { error: e.message }; }
});

// 更新已放置标点（custom_name, special_function）
ipcMain.handle('map-update-placement', (_event, placementId, updates) => {
  try {
    if (!db && !userDb) throw new Error('数据库未初始化');
    const { custom_name, special_function, subscript, layer_id } = updates || {};
    // special_function 已由前端 JSON.stringify，直接使用即可
    const sf = special_function || null;
    if (userDb) {
      try {
        const res = dbRunOnDb(userDb, "UPDATE map_marker_placements SET custom_name = ?, special_function = ?, subscript = ?, layer_id = ? WHERE id = ?",
          [custom_name || '', sf, subscript || '0', layer_id || null, placementId]);
        if (res.changes > 0) { userDbSave(); return { success: true }; }
      } catch (_) { /* userDb 无此表，fallback 到基准库 */ }
    }
    dbRun("UPDATE map_marker_placements SET custom_name = ?, special_function = ?, subscript = ?, layer_id = ? WHERE id = ?",
      [custom_name || '', sf, subscript || '0', layer_id || null, placementId]);
    dbSave();
    return { success: true };
  } catch (e) { return { error: e.message }; }
});

// 调整已放置标点的图层顺序（sort_order）
ipcMain.handle('map-reorder-placements', (_event, items) => {
  try {
    if (!db && !userDb) throw new Error('数据库未初始化');
    // items: [{ id, sort_order }, ...]
    for (const item of items) {
      // 先尝试 user.db，再尝试基准库
      if (userDb) {
        try {
          const res = dbRunOnDb(userDb, "UPDATE map_marker_placements SET sort_order = ? WHERE id = ?", [item.sort_order, item.id]);
          if (res.changes > 0) continue;
        } catch (_) {}
      }
      dbRun("UPDATE map_marker_placements SET sort_order = ? WHERE id = ?", [item.sort_order, item.id]);
    }
    dbSave();
    if (userDb) userDbSave();
    return { success: true };
  } catch (e) { return { error: e.message }; }
});

// ── 地图全局默认配置 ──

// 读取所有全局默认值
ipcMain.handle('map-get-global-defaults', () => {
  try {
    if (!db) return { success: true, defaults: {} };
    const rows = dbAll("SELECT key, value FROM map_global_defaults", []);
    const defaults = {};
    for (const r of rows) {
      try { defaults[r.key] = JSON.parse(r.value); } catch { defaults[r.key] = r.value; }
    }
    return { success: true, defaults };
  } catch (e) { return { error: e.message }; }
});

// 保存单个全局默认键（仅开发者模式调用）
ipcMain.handle('map-save-global-default', (_event, key, value) => {
  try {
    if (!db) throw new Error('数据库未初始化');
    const jsonVal = typeof value === 'string' ? value : JSON.stringify(value);
    dbRun("INSERT OR REPLACE INTO map_global_defaults (key, value, updated_at) VALUES (?, ?, datetime('now','localtime'))", [key, jsonVal]);
    dbSave();
    return { success: true };
  } catch (e) { return { error: e.message }; }
});

// ── 用户 per-map 覆盖配置 ──

// 读取用户对某地图的覆盖配置
ipcMain.handle('map-get-user-config', (_event, mapId) => {
  try {
    if (!userDb) return { success: true, config: {} };
    const rows = dbAllOnDb(userDb, "SELECT config FROM map_user_config WHERE map_id = ?", [mapId]);
    const config = rows.length > 0 ? (() => { try { return JSON.parse(rows[0].config); } catch { return {}; } })() : {};
    return { success: true, config };
  } catch (e) { return { success: true, config: {} }; }
});

// 保存用户对某地图的覆盖配置
ipcMain.handle('map-save-user-config', (_event, mapId, config) => {
  try {
    const udb = ensureUserDb();
    if (!udb) throw new Error('无法创建用户数据库');
    const json = JSON.stringify(config);
    dbRunOnDb(udb, "INSERT OR REPLACE INTO map_user_config (map_id, config, updated_at) VALUES (?, ?, datetime('now','localtime'))", [mapId, json]);
    userDbSave();
    return { success: true };
  } catch (e) { return { error: e.message }; }
});

// 清除用户对某地图的覆盖（恢复默认）
ipcMain.handle('map-reset-user-config', (_event, mapId) => {
  try {
    if (!userDb) return { success: true };
    dbRunOnDb(userDb, "DELETE FROM map_user_config WHERE map_id = ?", [mapId]);
    userDbSave();
    return { success: true };
  } catch (e) { return { success: true }; }
});

// ── 基准库 settings（随基准库走的默认值，如画廊卡片大小）──
//
// 为什么不直接用 db-query 读写 settings：
//   ① 写：非开发者模式下 db-query 会把写操作转成 user.db 增量，而 user.db 没有 settings 表，
//      写会静默失败；这里明确只改基准库，与开发者模式开关无关。
//   ② 读：settings 没有 id 列，_user_delta 合并逻辑（applyTableDeltas 按 row.id 匹配）
//      对它本就无效，基准库是唯一来源 —— 干脆走专用通道，语义一目了然。
// 注意：settings 行会被「更新数据库」用 seed.sql 重建（INSERT OR IGNORE），
// 所以随版本发布的默认值必须同时写进 seed.sql，读取侧也要有内置兜底。

// 读取单个键（不存在时 value 为 null，调用方回落到内置默认）
ipcMain.handle('settings-get-baseline', (_event, key) => {
  try {
    if (!db) return { value: null };
    const rows = dbAll('SELECT value FROM settings WHERE key = ?', [String(key)]);
    return { value: rows.length ? rows[0].value : null };
  } catch (e) {
    console.error('[settings] get-baseline error:', e.message);
    return { error: e.message };
  }
});

// 写入单个键到基准库并落盘
ipcMain.handle('settings-set-baseline', (_event, key, value) => {
  try {
    if (!db) throw new Error('数据库未初始化');
    dbRun('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [String(key), String(value)]);
    dbSave();
    return { success: true };
  } catch (e) {
    console.error('[settings] set-baseline error:', e.message);
    return { error: e.message };
  }
});

// 在指定数据库上执行 dbAll
function dbAllOnDb(targetDb, sql, params = []) {
  const replaced = _replaceParams(sql, params);
  const results = [];
  try {
    const stmt = targetDb.prepare(replaced);
    while (stmt.step()) results.push(stmt.getAsObject());
    stmt.free();
  } catch (e) {
    throw new Error(`sql.js query: ${e.message}\nSQL: ${replaced}`);
  }
  return results;
}

// 在指定数据库上执行 dbRun
function dbRunOnDb(targetDb, sql, params = []) {
  const replaced = _replaceParams(sql, params);
  let stmt;
  try {
    stmt = targetDb.prepare(replaced);
    stmt.step();
  } finally {
    if (stmt) stmt.free();
  }
  const changes = targetDb.getRowsModified();
  let lastId = null;
  try {
    const results = targetDb.exec('SELECT last_insert_rowid() as id');
    if (results.length > 0 && results[0].values.length > 0) {
      lastId = results[0].values[0][0];
    }
  } catch (_) {}
  return { changes, lastId };
}

// ── 设置开发者模式（后端同步）──
ipcMain.handle('set-dev-mode', (_event, enabled) => {
  devMode = !!enabled;
  return { success: true };
});

ipcMain.handle('get-dev-mode', () => {
  return { devMode };
});

// ── 双数据库模式开关 ──
ipcMain.handle('set-dual-db-mode', (_event, enabled) => {
  dualDbMode = !!enabled;
  return { success: true };
});

ipcMain.handle('get-dual-db-mode', () => {
  return { dualDbMode };
});

ipcMain.handle('save-image', (_event, { filename, buffer }) => {
  try {
    if (!dbDir) throw new Error('数据库未初始化');
    fs.writeFileSync(path.join(getImagesDir(dbDir), filename), Buffer.from(buffer));
    clearImagePathCache();
    return { success: true };
  } catch (e) { return { error: e.message }; }
});

ipcMain.handle('import-image', async () => {
  try {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择图片',
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }],
      properties: ['openFile'],
    });
    if (result.canceled || result.filePaths.length === 0) return { success: false };

    const src = result.filePaths[0];
    const originalName = path.basename(src).trim();
    const imagesDir = getImagesDir(dbDir);

    // 如果来源已在 images 文件夹内，直接使用，不复制
    if (path.dirname(src) === imagesDir) {
      return { success: true, filename: originalName, existed: true };
    }

    // 检查是否已有同名图片（忽略扩展名）
    const existing = resolveImagePath(imagesDir, originalName);
    if (existing) {
      return { success: true, filename: path.basename(existing), existed: true };
    }

    const dest = path.join(imagesDir, originalName);

    fs.copyFileSync(src, dest);
    clearImagePathCache();
    return { success: true, filename: originalName, path: dest };
  } catch (e) { return { error: e.message }; }
});

ipcMain.handle('import-image-file', (_event, srcPath) => {
  try {
    if (!dbDir) throw new Error('数据库未初始化');
    if (!srcPath || !fs.existsSync(srcPath)) return { error: '文件不存在' };
    const originalName = path.basename(srcPath).trim();
    const imagesDir = getImagesDir(dbDir);

    // 如果来源已在 images 文件夹内，直接使用，不复制
    if (path.dirname(srcPath) === imagesDir) {
      return { success: true, filename: originalName, existed: true };
    }

    // 检查是否已有同名图片（忽略扩展名）
    const existing = resolveImagePath(imagesDir, originalName);
    if (existing) {
      return { success: true, filename: path.basename(existing), existed: true };
    }

    const dest = path.join(imagesDir, originalName);

    fs.copyFileSync(srcPath, dest);
    clearImagePathCache();
    return { success: true, filename: originalName };
  } catch (e) { return { error: e.message }; }
});

ipcMain.handle('delete-image', (_event, filename) => {
  try {
    if (!dbDir) throw new Error('数据库未初始化');
    const imagesDir = getImagesDir(dbDir);
    const fp = resolveImagePath(imagesDir, filename);
    if (fp && fs.existsSync(fp)) {
      fs.unlinkSync(fp);
      clearImagePathCache();
      return { success: true, deleted: true };
    }
    return { success: true, deleted: false };
  } catch (e) { return { error: e.message }; }
});

// 预热缩略图隐藏窗口（大图板块进入时调用，避免首张 4K 壁纸等待窗口创建）
ipcMain.handle('warm-thumb-worker', () => {
  try { warmRendererThumbnail(); return true; } catch (_) { return false; }
});

ipcMain.handle('read-image', async (_event, filename, maxWidth) => {
  try {
    if (!db) throw new Error('数据库未初始化');
    if (!dbDir) throw new Error('数据库路径未设置');

    // 按文件名匹配（忽略扩展名，递归搜索图包子目录，同名取最大）
    const imagesDir = getImagesDir(dbDir);
    let fp = resolveImagePath(imagesDir, filename);
    if (!fp) {
      // 回退到内置资源目录（开发模式 public/ 优先，生产模式 dist/ 兜底）
      for (const d of getBuiltinAssetDirs()) {
        const candidate = path.join(d, filename);
        if (fs.existsSync(candidate)) { fp = candidate; break; }
      }
      if (!fp) return { error: '文件不存在' };
    }

    return await readImageFile(fp, maxWidth);
  } catch (e) { return { error: e.message }; }
});

// ── 图片 base64 内容 LRU 缓存（避免重复读盘+编码）──
const _imageContentCache = new Map();
const _IMAGE_CACHE_MAX = 2000;
const _IMAGE_CACHE_MAX_BYTES = 256 * 1024 * 1024;
let _imageContentCacheBytes = 0;
function getCachedImage(fp) {
  const entry = _imageContentCache.get(fp);
  if (entry) {
    // LRU: 移到末尾
    _imageContentCache.delete(fp);
    _imageContentCache.set(fp, entry);
    return entry;
  }
  return null;
}
function setCachedImage(fp, data) {
  const previous = _imageContentCache.get(fp);
  if (previous) {
    _imageContentCacheBytes -= previous.length;
    _imageContentCache.delete(fp);
  }
  const dataBytes = data?.length || 0;
  while (
    _imageContentCache.size > 0
    && (
      _imageContentCache.size >= _IMAGE_CACHE_MAX
      || _imageContentCacheBytes + dataBytes > _IMAGE_CACHE_MAX_BYTES
    )
  ) {
    const oldest = _imageContentCache.keys().next().value;
    if (oldest === undefined) break;
    const oldestData = _imageContentCache.get(oldest);
    _imageContentCache.delete(oldest);
    _imageContentCacheBytes -= oldestData?.length || 0;
  }
  _imageContentCache.set(fp, data);
  _imageContentCacheBytes += dataBytes;
}

// 清除某地图的所有缓存内容（切片+全图），避免更新后读取旧数据
function invalidateImageContentCache(mapId) {
  const prefix = `map_${mapId}_`;
  for (const key of _imageContentCache.keys()) {
    if (key.includes(prefix)) {
      const data = _imageContentCache.get(key);
      _imageContentCache.delete(key);
      _imageContentCacheBytes -= data?.length || 0;
    }
  }
}

// ── 缩略图生成并发锁（防止大量并发 createThumbnailFromPath 阻塞主进程事件循环）──
// nativeImage.createThumbnailFromPath 返回 Promise，但其内部的 PNG 编码 + base64
// 编码仍在主线程执行，过多并发会导致窗口拖动/点击/hover 事件延迟响应。
const _thumbnailSemaphore = { count: 0, max: 2, queue: [] };
function _acquireThumbnailSlot() {
  return new Promise(resolve => {
    if (_thumbnailSemaphore.count < _thumbnailSemaphore.max) {
      _thumbnailSemaphore.count++;
      resolve();
    } else {
      _thumbnailSemaphore.queue.push(resolve);
    }
  });
}
function _releaseThumbnailSlot() {
  _thumbnailSemaphore.count--;
  const next = _thumbnailSemaphore.queue.shift();
  if (next) { _thumbnailSemaphore.count++; next(); }
}

// ── 缩略图生成（受并发信号量保护，返回 PNG Buffer）──
async function generateThumbnailBuffer(fp, maxWidth) {
  await _acquireThumbnailSlot();
  try {
    // 不使用 createThumbnailFromPath（Electron 31 中 height:0 可能失效）
    // 改用 createFromPath + resize 手动缩放
    const img = nativeImage.createFromPath(fp);
    if (!img || img.isEmpty()) return null;

    const sz = img.getSize();
    if (sz.width === 0 || sz.height === 0) return null;
    // 缩略图请求只允许降采样，避免小图（含测试占位图）被无意义放大。
    if (sz.width <= maxWidth && sz.height <= maxWidth * 3) return img.toPNG();

    // 等比缩放
    let targetW = maxWidth;
    let targetH = Math.round(sz.height * (maxWidth / sz.width));

    // 竖长图：用高度约束防止缩略图过大
    const maxH = maxWidth * 3;
    if (targetH > maxH) {
      targetH = maxH;
      targetW = Math.round(sz.width * (maxH / sz.height));
    }

    const resized = img.resize({ width: targetW, height: targetH });
    if (resized && !resized.isEmpty()) return resized.toPNG();

    // 256 降级
    const fallback = img.resize({ width: 256, height: Math.round(sz.height * (256 / sz.width)) });
    if (fallback && !fallback.isEmpty()) return fallback.toPNG();

    return null;
  } catch (_) { return null; }
  finally { _releaseThumbnailSlot(); }
}

// 通用图片文件读取（供 read-image 和 read-user-image 复用）
// saveAsPath: 可选，若提供则将缩略图 PNG 写入该路径（用于 [Thumbnail] 缓存）
const fsPromises = fs.promises;
async function readImageFile(fp, maxWidth, saveAsPath) {
  // 命中缓存直接返回（注意：如果 maxWidth 不同，缓存 key 也不同）
  const cacheKey = maxWidth ? `${fp}::w${maxWidth}` : fp;
  const cached = getCachedImage(cacheKey);
  if (cached) return { success: true, data: cached };
  // 读取文件头检测实际格式（SVG 内容可能以 .webp 等扩展名存储）
  const handle = await fsPromises.open(fp, 'r');
  try {
    const head = Buffer.alloc(256);
    const { bytesRead } = await handle.read(head, 0, 256, 0);
    const headStr = head.toString('utf-8', 0, bytesRead).trimStart();
    if (headStr.startsWith('<svg') || headStr.startsWith('<?xml')) {
      const svgText = await fsPromises.readFile(fp, 'utf-8');
      const svgResult = `data:image/svg+xml;base64,${Buffer.from(svgText).toString('base64')}`;
      setCachedImage(cacheKey, svgResult);
      return { success: true, data: svgResult };
    }
    // 二进制图片 — 如需缩放则使用 generateThumbnailBuffer
    if (maxWidth && maxWidth > 0) {
      const headBytes = head.subarray(0, Math.min(bytesRead, 4));
      const isJpeg = headBytes[0] === 0xFF && headBytes[1] === 0xD8;
      const isWebp = headBytes[0] === 0x52 && headBytes[1] === 0x49;
      const isPng = headBytes[0] === 0x89 && headBytes[1] === 0x50;
      const stat = await handle.stat();
      // 直读路径（跳过 nativeImage 解码/重编码，浏览器解码缩放比 nativeImage 快得多）：
      // 1. JPEG/WebP 且体积 < 200KB —— 典型的小图标（武器/圣遗物/头像等）；
      //    更大的 webp（如 1MB+ 的版本壁纸）必须走缩略，否则全尺寸载荷会抵消缩略收益。
      // 2. PNG 且像素宽高 <= maxWidth —— 已是目标尺寸或更小（如 256px 材料图标请求 300px），
      //    直接给原文件，避免无意义的重编码。
      const rawPath = (() => {
        if ((isJpeg || isWebp) && stat.size < 200 * 1024) {
          return isJpeg ? 'image/jpeg' : 'image/webp';
        }
        if (isPng && stat.size < 5 * 1024 * 1024 && bytesRead >= 24) {
          // PNG 结构：8 字节签名 + 4 字节长度 + 4 字节 "IHDR" + 宽(16-19) + 高(20-23)
          const w = head.readUInt32BE(16);
          const h = head.readUInt32BE(20);
          if (w > 0 && h > 0 && w <= maxWidth && h <= maxWidth) {
            return 'image/png';
          }
        }
        return null;
      })();
      if (rawPath) {
        const rawCacheKey = `${cacheKey}::raw`;
        const rawCached = getCachedImage(rawCacheKey);
        if (rawCached) return { success: true, data: rawCached };
        const rawBuf = await fsPromises.readFile(fp);
        const r = `data:${rawPath};base64,${rawBuf.toString('base64')}`;
        setCachedImage(rawCacheKey, r);
        return { success: true, data: r };
      }
      let buf = await generateThumbnailBuffer(fp, maxWidth);
      // 部分图包的 WebP（VP8/VP8L，4K 壁纸）主进程 nativeImage 解不了码，
      // generateThumbnailBuffer 会返回 null。此时改用隐藏渲染窗口做缩放，
      // 否则会回落到「直读原文件」，把整张 4K 原图 base64 送进渲染进程。
      if (!buf) {
        const dataUrl = await rendererThumbnail(fp, maxWidth);
        if (dataUrl) {
          setCachedImage(cacheKey, dataUrl);
          return { success: true, data: dataUrl };
        }
      }
      if (buf) {
        // [Thumbnail] 缓存：保存到磁盘
        if (saveAsPath) {
          try { await fsPromises.writeFile(saveAsPath, buf); } catch (_) {}
        }
        const r = `data:image/png;base64,${buf.toString('base64')}`;
        setCachedImage(cacheKey, r);
        return { success: true, data: r };
      }
    }
    // 无需缩放，直接读取原始文件
    const binData = await fsPromises.readFile(fp);
    const headBytes = head.subarray(0, Math.min(bytesRead, 4));
    let mime = 'image/png';
    if (headBytes[0] === 0xFF && headBytes[1] === 0xD8) mime = 'image/jpeg';
    else if (headBytes[0] === 0x89 && headBytes[1] === 0x50) mime = 'image/png';
    else if (headBytes[0] === 0x52 && headBytes[1] === 0x49) mime = 'image/webp';
    else if (headBytes[0] === 0x47 && headBytes[1] === 0x49) mime = 'image/gif';
    const result = `data:${mime};base64,${binData.toString('base64')}`;
    setCachedImage(cacheKey, result);
    return { success: true, data: result };
  } finally {
    await handle.close();
  }
}

// ── 导出图片：用户自选路径保存 ──
ipcMain.handle('export-image-file', async (_event, { data, defaultName }) => {
  try {
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '导出图标',
      defaultPath: defaultName || 'app_icon.png',
      filters: [{ name: 'PNG 图片', extensions: ['png'] }],
    });
    if (result.canceled || !result.filePath) return { success: false, message: '已取消' };
    fs.writeFileSync(result.filePath, Buffer.from(data));
    return { success: true, path: result.filePath };
  } catch (e) { return { error: e.message }; }
});

// ── 导出原始图片文件（不转换，直接复制）──
ipcMain.handle('export-image-file-raw', async (_event, filename) => {
  try {
    if (!dbDir) throw new Error('数据库路径未设置');
    const fp = resolveImagePath(getImagesDir(dbDir), filename);
    if (!fp || !fs.existsSync(fp)) return { error: '文件不存在' };
    const ext = path.extname(filename);
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '导出图片',
      defaultPath: filename,
      filters: [{ name: '图片文件', extensions: [ext.replace('.', '') || 'png'] }],
    });
    if (result.canceled || !result.filePath) return { success: false, message: '已取消' };
    fs.copyFileSync(fp, result.filePath);
    return { success: true, path: result.filePath };
  } catch (e) { return { error: e.message }; }
});

// ── 图片拖放：提供原生文件拖放，保留原始文件名 ──
ipcMain.handle('start-image-drag', async (_event, filename) => {
  try {
    if (!dbDir) throw new Error('数据库路径未设置');
    const fp = resolveImagePath(getImagesDir(dbDir), filename);
    if (!fp || !fs.existsSync(fp)) return { error: '文件不存在' };
    // macOS 上 startDrag 要求 icon 不能为空
    const FALLBACK_ICON = nativeImage.createFromDataURL(
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
    );
    let icon = FALLBACK_ICON;
    try {
      const thumb = await nativeImage.createThumbnailFromPath(fp, { width: 64, height: 64 });
      if (thumb && !thumb.isEmpty()) icon = thumb;
    } catch (_) { /* 缩略图失败则使用保底图标 */ }
    mainWindow.webContents.startDrag({ file: fp, icon });
    return { success: true };
  } catch (e) { return { error: e.message }; }
});

// ── 资源文件拖放：接受原始文件路径，保留原始文件名和格式 ──
ipcMain.handle('start-file-drag', async (_event, filePath) => {
  try {
    if (!filePath || !fs.existsSync(filePath)) return { error: '文件不存在' };
    let icon = nativeImage.createEmpty();
    const ext = path.extname(filePath).toLowerCase();
    const imgExts = ['.jpg','.jpeg','.png','.webp','.gif','.svg','.bmp'];
    if (imgExts.includes(ext)) {
      // 图片文件生成缩略图
      try {
        const thumb = await nativeImage.createThumbnailFromPath(filePath, { width: 64, height: 64 });
        if (thumb && !thumb.isEmpty()) icon = thumb;
      } catch (_) { /* fall through */ }
    }
    // 未获取到有效图标时，通过系统 API 获取文件类型图标
    if (icon.isEmpty()) {
      try {
        const sysIcon = await app.getFileIcon(filePath, { size: 'small' });
        if (sysIcon && !sysIcon.isEmpty()) icon = sysIcon;
      } catch (_) { /* fall through */ }
    }
    // macOS 上 startDrag 不能传空 icon，确保始终有值
    if (icon.isEmpty()) {
      icon = nativeImage.createFromDataURL(
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
      );
    }
    mainWindow.webContents.startDrag({ file: filePath, icon });
    return { success: true };
  } catch (e) { return { error: e.message }; }
});

// ── 预设壁纸：从 dist/ 复制预设图片到 user_images ──
ipcMain.handle('import-preset-image', async (_event, presetName) => {
  try {
    if (!dbDir) throw new Error('数据库路径未设置');
    const userImagesDir = getUserImagesDir(dbDir);
    const dest = path.join(userImagesDir, presetName);
    if (fs.existsSync(dest)) return { success: true, filename: presetName };
    const fallbackDirs = getBuiltinAssetDirs();
    let src = null;
    for (const d of fallbackDirs) {
      const candidate = path.join(d, presetName);
      if (fs.existsSync(candidate)) { src = candidate; break; }
    }
    if (!src) return { error: `预设图片 ${presetName} 未找到` };
    fs.copyFileSync(src, dest);
    return { success: true, filename: presetName };
  } catch (e) { return { error: e.message }; }
});

// ── 用户自定义图片（user_images 目录）──
ipcMain.handle('import-user-image', async () => {
  try {
    if (!dbDir) throw new Error('数据库未初始化');
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择图标图片',
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'] }],
      properties: ['openFile'],
    });
    if (result.canceled || result.filePaths.length === 0) return { success: false, message: '已取消' };

    const src = result.filePaths[0];
    const originalName = path.basename(src);
    const userImagesDir = getUserImagesDir(dbDir);
    const dest = path.join(userImagesDir, originalName);

    // 去重：如果已有同名文件，直接使用已有文件
    if (fs.existsSync(dest)) {
      return { success: true, filename: originalName };
    }

    await fsPromises.copyFile(src, dest);
    return { success: true, filename: originalName };
  } catch (e) { return { error: e.message }; }
});

ipcMain.handle('import-user-image-file', async (_event, srcPath) => {
  try {
    if (!dbDir) throw new Error('数据库未初始化');
    if (!srcPath || !fs.existsSync(srcPath)) return { error: '文件不存在' };
    const originalName = path.basename(srcPath).trim();
    const userImagesDir = getUserImagesDir(dbDir);
    const dest = path.join(userImagesDir, originalName);

    // 来源已在 user_images 内，直接返回
    if (path.dirname(srcPath) === userImagesDir) {
      return { success: true, filename: originalName, existed: true };
    }

    // 去重：已有同名文件直接使用
    if (fs.existsSync(dest)) {
      return { success: true, filename: originalName, existed: true };
    }

    await fsPromises.copyFile(srcPath, dest);
    return { success: true, filename: originalName };
  } catch (e) { return { error: e.message }; }
});

// ── 导入并生成缩略图（墙纸专用，一次 IPC 完成导入+缩放）──
ipcMain.handle('import-and-thumbnail', async (_event, srcPath, maxWidth) => {
  try {
    if (!dbDir) throw new Error('数据库未初始化');
    if (!srcPath || !fs.existsSync(srcPath)) return { error: '文件不存在' };
    const originalName = path.basename(srcPath).trim();
    const userImagesDir = getUserImagesDir(dbDir);
    const dest = path.join(userImagesDir, originalName);
    // 不在 user_images 内则复制
    if (path.dirname(srcPath) !== userImagesDir && !fs.existsSync(dest)) {
      await fsPromises.copyFile(srcPath, dest);
    }
    // 直接生成缩略图返回，无需二次 IPC
    const result = await readImageFile(dest, maxWidth || 1024);
    return { success: true, filename: originalName, data: result.data };
  } catch (e) { return { error: e.message }; }
});

ipcMain.handle('read-user-image', async (_event, filename, maxWidth) => {
  try {
    if (!dbDir) throw new Error('数据库未初始化');
    let fp = path.join(getUserImagesDir(dbDir), filename);
    if (!fs.existsSync(fp)) {
      // 回退到内置资源目录（开发模式 public/ 优先，生产模式 dist/ 兜底）
      for (const d of getBuiltinAssetDirs()) {
        const candidate = path.join(d, filename);
        if (fs.existsSync(candidate)) { fp = candidate; break; }
      }
      if (!fs.existsSync(fp)) return { error: '文件不存在' };
    }
    return await readImageFile(fp, maxWidth);
  } catch (e) { return { error: e.message }; }
});

ipcMain.handle('delete-user-image', (_event, filename) => {
  try {
    if (!dbDir) throw new Error('数据库未初始化');
    const fp = path.join(getUserImagesDir(dbDir), filename);
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
    return { success: true };
  } catch (e) { return { error: e.message }; }
});

// ── 阅览：文档导入 / 列表 / 读取 / 删除 ──
async function copyReaderDocs(sources) {
  const dir = getReaderDocDir();
  const imported = [];
  for (const src of sources) {
    try {
      if (typeof src !== 'string' || !isReaderDocExt(src)) continue;
      const stat = await fsPromises.stat(src);
      if (!stat.isFile()) continue;
      const filename = path.basename(src).replace(/[\\/:*?"<>|]/g, '_');
      const dest = uniqueReaderDest(dir, filename);
      await fsPromises.copyFile(src, dest);
      const copied = await fsPromises.stat(dest);
      imported.push({
        name: path.relative(getUserImagesDir(dbDir), dest).split(path.sep).join('/'),
        size: copied.size,
        mtimeMs: copied.mtimeMs,
        format: path.extname(dest).slice(1).toLowerCase(),
      });
    } catch (_) {
      // 单个文件失败不影响其它文件。
    }
  }
  return imported;
}

ipcMain.handle('list-reader-docs', () => {
  try {
    if (!dbDir) throw new Error('数据库未初始化');
    return { success: true, docs: listReaderDocs(), dir: getReaderDocDir() };
  } catch (e) { return { error: e.message }; }
});

ipcMain.handle('import-reader-docs', async () => {
  try {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '导入书籍到阅览',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '电子书 / 文档', extensions: ['epub', 'pdf', 'txt', 'md', 'markdown'] },
        { name: '所有文件', extensions: ['*'] },
      ],
    });
    if (result.canceled || !result.filePaths.length) return { success: true, canceled: true, imported: [] };
    const imported = await copyReaderDocs(result.filePaths);
    return { success: true, imported };
  } catch (e) { return { error: e.message }; }
});

ipcMain.handle('import-reader-doc-paths', async (_event, paths) => {
  try {
    if (!Array.isArray(paths) || !paths.length) return { success: true, imported: [] };
    const imported = await copyReaderDocs(paths.slice(0, 50));
    return { success: true, imported };
  } catch (e) { return { error: e.message }; }
});

ipcMain.handle('read-reader-doc', async (_event, relPath) => {
  try {
    const info = resolveReaderDoc(relPath);
    // 50MB 上限：避免一次 IPC 把渲染进程卡死
    if (info.size > 50 * 1024 * 1024) throw new Error('文件超过 50MB，暂不支持');
    const data = await fsPromises.readFile(info.abs);
    return {
      success: true,
      name: info.rel,
      format: info.ext.slice(1),
      size: info.size,
      mtimeMs: info.mtimeMs,
      data: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
    };
  } catch (e) { return { error: e.message }; }
});

ipcMain.handle('delete-reader-doc', async (_event, relPath) => {
  try {
    const info = resolveReaderDoc(relPath);
    await fsPromises.unlink(info.abs);
    return { success: true };
  } catch (e) { return { error: e.message }; }
});

ipcMain.handle('reveal-reader-doc', async (_event, relPath) => {
  try {
    const info = resolveReaderDoc(relPath);
    shell.showItemInFolder(info.abs);
    return { success: true };
  } catch (e) { return { error: e.message }; }
});

ipcMain.handle('open-reader-folder', async () => {
  try {
    const err = await shell.openPath(getReaderDocDir());
    return err ? { error: err } : { success: true };
  } catch (e) { return { error: e.message }; }
});

ipcMain.handle('rename-user-image', (_event, oldName, newName) => {
  try {
    if (!dbDir) throw new Error('数据库未初始化');
    const dir = getUserImagesDir(dbDir);
    const oldPath = path.join(dir, oldName);
    const newPath = path.join(dir, newName);
    if (!fs.existsSync(oldPath)) return { error: '源文件不存在' };
    if (oldPath === newPath) return { success: true, filename: oldName };
    // 如果目标已存在，先删除旧的目标文件
    if (fs.existsSync(newPath)) fs.unlinkSync(newPath);
    fs.renameSync(oldPath, newPath);
    return { success: true, filename: newName };
  } catch (e) { return { error: e.message }; }
});

// ── 列出数据库文件夹的文件 ──
ipcMain.handle('list-db-files', async () => {
  try {
    if (!dbDir) throw new Error('数据库路径未设置');
    const files = fs.readdirSync(dbDir).map(name => {
      const fp = path.join(dbDir, name);
      const stat = fs.statSync(fp);
      return {
        name,
        size: stat.size,
        isDirectory: stat.isDirectory(),
        mtime: stat.mtime.toISOString(),
      };
    });
    return { success: true, files };
  } catch (e) { return { error: e.message }; }
});

// ── 备份数据库：将 db 文件复制到用户选择的文件夹 ──
ipcMain.handle('backup-database', async () => {
  try {
    if (!dbDir) throw new Error('数据库路径未设置');
    // 确保数据已写入磁盘
    if (db) dbSave();
    if (userDb) userDbSave();
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择备份目标文件夹',
      message: '数据库文件将复制到此文件夹',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return { success: false, message: '已取消' };
    }
    const destDir = result.filePaths[0];
    const timestamp = beijingISO();
    const saved = [];

    // 备份基准库
    const baseSrc = getDbPath(dbDir);
    if (fs.existsSync(baseSrc)) {
      const baseDest = path.join(destDir, `silvermoon_terminal_backup_${timestamp}_base.db`);
      fs.copyFileSync(baseSrc, baseDest);
      saved.push(baseDest);
    }

    // 备份用户库（如果存在）
    const userSrc = getUserDbPath(dbDir);
    if (fs.existsSync(userSrc)) {
      const userDest = path.join(destDir, `silvermoon_terminal_backup_${timestamp}_user.db`);
      fs.copyFileSync(userSrc, userDest);
      saved.push(userDest);
    }

    return { success: true, files: saved };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

/**
 * 导入前校验候选库，避免把空文件 / 别的数据库 / 损坏文件覆盖到现库。
 * base 库要求核心表齐全；user 库要求带用户库标记表（老版本至少要有 related_links）。
 */
function inspectDatabaseFile(srcPath, isBase) {
  const buf = fs.readFileSync(srcPath);
  if (buf.length < 1024) throw new Error('文件过小，不是有效的 SQLite 数据库');
  let testDb = null;
  try {
    testDb = new SQL.Database(buf);
    const tables = new Set();
    const res = testDb.exec("SELECT name FROM sqlite_master WHERE type='table'");
    for (const row of (res?.[0]?.values || [])) tables.add(String(row[0]));
    if (!tables.size) throw new Error('数据库里没有任何数据表');

    if (isBase) {
      const required = ['characters', 'weapons', 'artifacts', 'materials', 'foods', 'books'];
      const missing = required.filter(t => !tables.has(t));
      if (missing.length) throw new Error(`缺少必要的数据表：${missing.join('、')}，可能选错了数据库类型`);
    } else {
      const userMarkers = ['_user_delta', '_app_identity', 'related_links', 'ai_conversations'];
      if (!userMarkers.some(t => tables.has(t))) {
        throw new Error('不像是用户数据库（缺少 _user_delta 等用户表），可能选错了数据库类型');
      }
    }

    const check = testDb.exec('PRAGMA quick_check');
    const checkResult = String(check?.[0]?.values?.[0]?.[0] || 'ok');
    if (checkResult.toLowerCase() !== 'ok') throw new Error(`数据库完整性检查未通过：${checkResult}`);
    return { buf, tableCount: tables.size };
  } finally {
    try { testDb?.close(); } catch (_) {}
  }
}

/** 导入前把当前库复制到 backups/，返回备份路径；当前库不存在时返回 null。 */
function backupBeforeImport(isBase) {
  const src = isBase ? getDbPath(dbDir) : getUserDbPath(dbDir);
  if (!fs.existsSync(src)) return null;
  const backupsDir = getBackupsDir();
  const dest = path.join(backupsDir, `import-before_${beijingISO()}_${isBase ? 'base' : 'user'}.db`);
  fs.copyFileSync(src, dest);
  return dest;
}

// ── 导入数据库：用户选择导入基准库还是用户库 ──
ipcMain.handle('import-database', async () => {
  try {
    // 先询问导入类型
    const { response: dbType } = await dialog.showMessageBox(mainWindow, {
      type: 'question',
      title: '导入数据库',
      message: '请选择要导入的数据库类型',
      detail: '基准数据库（silvermoon_terminal.db）包含初始数据；\n用户数据库（user.db）包含用户修改的数据。',
      buttons: ['基准数据库 (base)', '用户数据库 (user)', '取消'],
      defaultId: 0,
      cancelId: 2,
    });
    if (dbType === 2) return { success: false, message: '已取消' };
    const isBase = dbType === 0;

    const result = await dialog.showOpenDialog(mainWindow, {
      title: `选择要导入的${isBase ? '基准' : '用户'}数据库文件`,
      message: '选择要导入的 .db 文件（将替换当前对应数据库）',
      filters: [{ name: '数据库文件', extensions: ['db'] }],
      properties: ['openFile'],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return { success: false, message: '已取消' };
    }
    const srcPath = result.filePaths[0];
    if (!fs.existsSync(srcPath)) {
      return { success: false, error: '文件不存在' };
    }
    if (!dbDir) {
      return { success: false, error: '数据库路径未设置' };
    }

    // 先检查候选库，再动现有数据；校验失败时什么都不改。
    let inspected;
    try {
      inspected = inspectDatabaseFile(srcPath, isBase);
    } catch (e) {
      return { success: false, error: `所选文件无法导入：${e.message}` };
    }

    // 导入前自动备份，给用户留一条退路（备份可在 设置 → 高级 → 备份 里恢复）。
    const backupPath = backupBeforeImport(isBase);
    const destPath = isBase ? getDbPath(dbDir) : getUserDbPath(dbDir);

    try {
      if (isBase) {
        closeDatabase();
      } else if (userDb) {
        closeUserDb();
      }
      // 用校验过的内存内容原子写入，避免 copy 到一半崩溃留下半个库。
      atomicWriteFileSync(destPath, inspected.buf);
      if (isBase) openDb(dbDir);
      else openUserDb(dbDir);
    } catch (e) {
      // 写入或打开失败：用导入前备份回滚，避免应用停在一个打不开的库上。
      if (backupPath) {
        try {
          atomicWriteFileSync(destPath, fs.readFileSync(backupPath));
          if (isBase) { try { openDb(dbDir); } catch (_) {} }
          else { try { openUserDb(dbDir); } catch (_) {} }
        } catch (_) {}
      }
      return {
        success: false,
        error: `导入失败${backupPath ? '（已回滚到导入前备份）' : ''}：${e.message}`,
      };
    }

    return {
      success: true,
      dbType: isBase ? 'base' : 'user',
      backup: backupPath ? path.basename(backupPath) : null,
      tableCount: inspected.tableCount,
    };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── 获取数据库备份文件夹路径 ──
function getBackupsDir() {
  if (!dbDir) return null;
  const dir = path.join(dbDir, 'backups');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// ── 列出所有备份文件 ──
ipcMain.handle('list-backups', () => {
  try {
    if (!dbDir) throw new Error('数据库未初始化');
    const backupsDir = getBackupsDir();
    const files = fs.readdirSync(backupsDir)
      .filter(f => f.endsWith('.db'))
      .map(f => {
        const fullPath = path.join(backupsDir, f);
        const stat = fs.statSync(fullPath);
        const bjTime = new Date(stat.mtime.getTime() + 8 * 60 * 60 * 1000);
        const mtimeStr = bjTime.toISOString().replace('T', ' ').slice(0, 19);
        // 从文件名解析: {note}_{timestamp}_{type}.db  (type = base | user)
        let note = f;
        let dbType = 'base';
        const matchNew = f.match(/^(.+)_(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2})_(base|user)\.db$/);
        const matchOld = f.match(/^silvermoon_terminal_backup_(.+)\.db$/);
        if (matchNew) {
          note = matchNew[1];
          dbType = matchNew[3];
        } else if (matchOld) {
          note = matchOld[1];
        }
        return {
          filename: f,
          note: note,
          dbType,
          size: stat.size,
          mtime: mtimeStr,
        };
      })
      .sort((a, b) => b.mtime.localeCompare(a.mtime));
    return { success: true, backups: files };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── 创建备份（自动备份到 backups 文件夹，带备注）──
ipcMain.handle('create-backup', (_event, note) => {
  try {
    if (!dbDir || !db) throw new Error('数据库未初始化');
    dbSave(); // 确保最新数据写入磁盘
    if (userDb) userDbSave();
    const backupsDir = getBackupsDir();
    const safeNote = (note || 'backup').replace(/[/\\:*?"<>|]/g, '_');
    const timestamp = beijingISO();
    const saved = [];

    // 备份基准库
    const baseSrc = getDbPath(dbDir);
    if (fs.existsSync(baseSrc)) {
      const baseDest = path.join(backupsDir, `${safeNote}_${timestamp}_base.db`);
      fs.copyFileSync(baseSrc, baseDest);
      saved.push(path.basename(baseDest));
    }

    // 备份用户库（如果存在）
    const userSrc = getUserDbPath(dbDir);
    if (fs.existsSync(userSrc)) {
      const userDest = path.join(backupsDir, `${safeNote}_${timestamp}_user.db`);
      fs.copyFileSync(userSrc, userDest);
      saved.push(path.basename(userDest));
    }

    return { success: true, files: saved };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── 从备份恢复数据库 ──
ipcMain.handle('restore-backup', (_event, filename) => {
  try {
    if (!dbDir) throw new Error('数据库未初始化');
    const backupsDir = getBackupsDir();
    const srcPath = path.join(backupsDir, filename);
    if (!fs.existsSync(srcPath)) {
      return { success: false, error: '备份文件不存在' };
    }
    // 从文件名推断数据库类型（_base.db / _user.db）
    const isUserDb = filename.endsWith('_user.db');
    const buf = fs.readFileSync(srcPath);
    try {
      const testDb = new SQL.Database(buf);
      testDb.close();
    } catch (_) {
      return { success: false, error: '备份文件不是有效的 SQLite 数据库' };
    }

    if (isUserDb) {
      // 恢复用户库
      if (userDb) closeUserDb();
      const destPath = getUserDbPath(dbDir);
      atomicWriteFileSync(destPath, buf);
      openUserDb(dbDir);
    } else {
      // 恢复基准库
      closeDatabase(); // 同时关闭 user.db
      const destPath = getDbPath(dbDir);
      atomicWriteFileSync(destPath, buf);
      openDb(dbDir); // 重新打开两个库
    }
    return { success: true, dbType: isUserDb ? 'user' : 'base' };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── 删除备份文件 ──
ipcMain.handle('delete-backup', (_event, filename) => {
  try {
    if (!dbDir) throw new Error('数据库未初始化');
    const backupsDir = getBackupsDir();
    const filePath = path.join(backupsDir, filename);
    if (!fs.existsSync(filePath)) {
      return { success: false, error: '备份文件不存在' };
    }
    fs.unlinkSync(filePath);
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});



// ═══════════════════════════════════════════
// iOS 查询版 IPA 构建 / 导出
// ═══════════════════════════════════════════

let ipaBuildState = null;

function getIpaProjectRoot() {
  return isDev ? path.resolve(__dirname, '..') : null;
}

function getIpaPaths() {
  const root = getIpaProjectRoot();
  if (!root) return { root: null, script: null, ipa: null };
  return {
    root,
    script: path.join(root, 'scripts', 'mobile', 'build-ios.sh'),
    ipa: path.join(root, 'mobile', 'build', 'SilverMoonTerminal-unsigned.ipa'),
  };
}

function findXcodeDeveloperDir() {
  const candidates = [
    process.env.DEVELOPER_DIR,
    '/Applications/Xcode.app/Contents/Developer',
    '/Applications/Xcode-beta.app/Contents/Developer',
  ].filter(Boolean);
  return candidates.find(dir => fs.existsSync(path.join(dir, 'usr/bin/xcodebuild'))) || null;
}

function getIpaBuildInfo() {
  const { root, script, ipa } = getIpaPaths();
  const info = {
    platform: process.platform,
    isDev: Boolean(isDev),
    projectRoot: root,
    script: script,
    ipaPath: ipa,
    ipaExists: false,
    ipaSize: 0,
    ipaModified: null,
    canBuild: false,
    busy: Boolean(ipaBuildState),
    xcodeAvailable: false,
    reason: '',
  };

  if (ipa && fs.existsSync(ipa)) {
    try {
      const stat = fs.statSync(ipa);
      info.ipaExists = true;
      info.ipaSize = stat.size;
      info.ipaModified = stat.mtimeMs;
    } catch (_) {}
  }

  const xcodeDir = findXcodeDeveloperDir();
  info.xcodeAvailable = Boolean(xcodeDir);
  info.developerDir = xcodeDir;

  if (process.platform !== 'darwin') {
    info.reason = 'IPA 构建仅支持 macOS。';
  } else if (!root) {
    info.reason = '当前是安装版，未包含移动端源码。请在项目源码目录中运行开发版后再生成 IPA。';
  } else if (!fs.existsSync(script)) {
    info.reason = '未找到 scripts/mobile/build-ios.sh，请确认项目文件完整。';
  } else if (!fs.existsSync(path.join(root, 'mobile', 'ios', 'App', 'WebViewController.swift'))) {
    info.reason = '未找到 mobile/ios 源码目录，请确认项目文件完整。';
  } else if (!xcodeDir) {
    info.reason = '未检测到 Xcode。请先安装 Xcode，并在 Xcode → Settings → Locations 中安装 iOS SDK。';
  } else {
    info.canBuild = true;
  }
  return info;
}

function sendIpaBuildProgress(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('ipa-build-progress', payload);
  }
}

function stopIpaBuild(silent = false) {
  const state = ipaBuildState;
  if (!state) return false;
  state.cancelled = true;
  clearTimeout(state.timer);
  try { process.kill(-state.child.pid, 'SIGTERM'); }
  catch (_) { try { state.child.kill('SIGTERM'); } catch (_) {} }
  const child = state.child;
  setTimeout(() => {
    try { process.kill(-child.pid, 'SIGKILL'); } catch (_) {}
  }, 4000).unref?.();
  if (!silent) {
    sendIpaBuildProgress({ type: 'cancelling' });
  }
  return true;
}

ipcMain.handle('ipa-build-info', () => {
  try {
    return { success: true, info: getIpaBuildInfo() };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('ipa-build', async () => {
  if (ipaBuildState) return { success: false, error: '已有 IPA 构建任务正在进行。' };
  const info = getIpaBuildInfo();
  if (!info.canBuild) return { success: false, error: info.reason || '当前环境无法构建 IPA。' };

  const { spawn } = require('child_process');
  const extraPaths = ['/usr/local/bin', '/opt/homebrew/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'];
  const env = {
    ...process.env,
    DEVELOPER_DIR: info.developerDir,
    PATH: [...new Set([...extraPaths, ...String(process.env.PATH || '').split(':').filter(Boolean)])].join(':'),
    LANG: process.env.LANG || 'zh_CN.UTF-8',
  };

  let child;
  try {
    child = spawn('/bin/bash', [info.script], {
      cwd: info.projectRoot,
      env,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) {
    return { success: false, error: e.message };
  }

  const state = {
    child,
    cancelled: false,
    startedAt: Date.now(),
    log: [],
    timer: null,
    finished: false,
  };
  ipaBuildState = state;

  const pushLog = (text, stream) => {
    const line = String(text || '').replace(/\r$/, '').slice(0, 800);
    if (!line.trim()) return;
    const entry = { type: 'log', text: line, stream: stream || 'out', time: Date.now() };
    state.log.push(entry);
    if (state.log.length > 300) state.log.splice(0, state.log.length - 300);
    sendIpaBuildProgress(entry);
  };

  const attach = (stream, name) => {
    let buffer = '';
    stream.setEncoding('utf8');
    stream.on('data', chunk => {
      buffer += chunk;
      let idx;
      while ((idx = buffer.indexOf('\n')) >= 0) {
        pushLog(buffer.slice(0, idx), name);
        buffer = buffer.slice(idx + 1);
      }
      if (buffer.length > 2000) {
        pushLog(buffer, name);
        buffer = '';
      }
    });
    stream.on('end', () => {
      if (buffer.trim()) pushLog(buffer, name);
      buffer = '';
    });
  };
  attach(child.stdout, 'out');
  attach(child.stderr, 'err');

  const finish = (success, extra = {}) => {
    if (state.finished) return;
    state.finished = true;
    clearTimeout(state.timer);
    if (ipaBuildState === state) ipaBuildState = null;
    sendIpaBuildProgress({
      type: 'done',
      success,
      cancelled: state.cancelled,
      elapsedMs: Date.now() - state.startedAt,
      info: getIpaBuildInfo(),
      log: state.log.slice(-100),
      ...extra,
    });
  };

  child.on('error', err => {
    pushLog(err.message, 'err');
    finish(false, { error: err.message });
  });

  child.on('close', (code, signal) => {
    if (state.cancelled) {
      finish(false, { error: '构建已取消。' });
      return;
    }
    if (code === 0 && fs.existsSync(info.ipaPath)) {
      pushLog('IPA 构建完成。');
      finish(true, { ipaPath: info.ipaPath });
    } else {
      const suffix = signal ? `（signal: ${signal}）` : `（退出码: ${code}）`;
      finish(false, { error: `IPA 构建失败${suffix}` });
    }
  });

  state.timer = setTimeout(() => {
    pushLog('构建超过 20 分钟，已自动终止。', 'err');
    state.cancelled = true;
    try { process.kill(-child.pid, 'SIGTERM'); } catch (_) {}
  }, 20 * 60 * 1000);

  sendIpaBuildProgress({ type: 'start', info, startedAt: state.startedAt });
  return { success: true, started: true };
});

ipcMain.handle('ipa-build-cancel', () => {
  const ok = stopIpaBuild();
  return ok ? { success: true } : { success: false, error: '当前没有正在运行的构建任务。' };
});

ipcMain.handle('ipa-export', async () => {
  try {
    const info = getIpaBuildInfo();
    if (!info.ipaExists) return { success: false, error: '还没有可导出的 IPA，请先生成。' };
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '导出 iOS 查询版 IPA',
      defaultPath: path.join(app.getPath('downloads'), 'SilverMoonTerminal-unsigned.ipa'),
      filters: [{ name: 'iOS App', extensions: ['ipa'] }],
    });
    if (result.canceled || !result.filePath) return { success: false, message: '已取消' };
    await fs.promises.copyFile(info.ipaPath, result.filePath);
    const stat = await fs.promises.stat(result.filePath);
    return { success: true, path: result.filePath, size: stat.size };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('ipa-reveal', () => {
  try {
    const info = getIpaBuildInfo();
    if (!info.ipaExists) return { success: false, error: 'IPA 文件不存在。' };
    shell.showItemInFolder(info.ipaPath);
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});


// ═══════════════════════════════════════════
// 角色信息爬虫 — 从 static.nanoka.cc 获取数据
// ═══════════════════════════════════════════

// 静态数据缓存
let _cachedCharacterList = null;
let _cachedItemAll = null;
let _cachedItemAllEn = null;
const NANOKA_BASE = 'https://gi.nanoka.cc';
const LOCAL_BASE = 'http://localhost:2601';

// ── 格式转换：nanoka.cc 的 <color=#AARRGGBB> 转为 wiki 的 [color=#RRGGBB] ──
function convertColorMarkup(text) {
  if (!text || typeof text !== 'string') return text || '';
  // 1. 将字面量 \\n 转为实际换行（nanoka.cc 数据中 \\n 是 JSON 转义后的字面量）
  let result = text.replace(/\\n/g, '\n');
  // 2. 转换 <color=#FFD780FF>text</color> → [color=#FFD780]text[/color]
  // 重构后数据混用 8 位 hex (RRGGBBAA) 与 6 位 hex (RRGGBB)，wiki 使用 6 位 hex
  result = result
    .replace(/<color=(#[0-9a-fA-F]{6})[0-9a-fA-F]{2}>/g, '[color=$1]')
    .replace(/<color=(#[0-9a-fA-F]{8})>/g, (_, hex) => `[color=${hex.slice(0, 7)}]`)
    .replace(/<color=(#[0-9a-fA-F]{6})>/g, '[color=$1]')
    .replace(/<\/color>/g, '[/color]')
    // 同时处理可能的其他 HTML 标签
    .replace(/<i>/g, '[i]').replace(/<\/i>/g, '[/i]')
    .replace(/<b>/g, '[b]').replace(/<\/b>/g, '[/b]');
  // 3. 转换 LINK 标记
  // N 前缀（附注）：转换为 [note="ID"]text[/note]，必须排在通用规则之前
  result = result.replace(/\{LINK#(N\d+)\}([\s\S]*?)\{\/LINK\}/g, '[note="$1"]$2[/note]');
  // 其余前缀（S/P 技能被动、T/TE 术语、以及未来新增的未知前缀）：
  // 去掉 LINK 标签只保留文本；T1491 这类空链接会整体消失
  result = result.replace(/\{LINK#[^{}]*\}([\s\S]*?)\{\/LINK\}/g, '$1');
  // 兜底：清掉不成对或残留的 LINK 标记，避免原样显示给用户
  result = result.replace(/\{LINK#[^{}]*\}/g, '').replace(/\{\/LINK\}/g, '');
  return result;
}

/**
 * bilibili wiki 的反爬：不带 Referer 的 API 请求会被 WAF 拦下，返回 HTTP 567
 * （一个 JS 挑战页而不是 JSON）。浏览器里因为同源导航天然带 Referer 所以碰不到，
 * 主进程直连就必须自己补——否则书籍目录（action=ask，2MB）和食物配方（wikitext
 * 批量取）会在「偶尔能跑通、偶尔 567」之间摇摆。
 *
 * 实测：不带 Referer → 567；带上 → 200。UA 换不换都一样。
 */
const WIKI_REFERER = 'https://wiki.biligame.com/ys/';
/** 观测枢静态接口同样校验来源：不带 Referer 时 search 接口回 403（纯文本 Forbidden）。 */
const MIHOYO_REFERER = 'https://baike.mihoyo.com/';
function extraHeadersFor(url) {
  try {
    const host = new URL(url).hostname;
    if (/(^|\.)biligame\.com$/i.test(host)) return { Referer: WIKI_REFERER };
    if (/(^|\.)mihoyo\.com$/i.test(host)) return { Referer: MIHOYO_REFERER };
  } catch (_) { /* 非法 URL 交给下游报错 */ }
  return {};
}

/** HTTP 状态码 → 可读错误（567 是 bilibili WAF 的挑战页，重试通常可恢复） */
function httpError(status) {
  if (status === 567) return new Error('HTTP 567（bilibili wiki 反爬拦截，稍后重试即可）');
  return new Error(`HTTP ${status}`);
}

// 通过 https 获取 JSON（Electron 主进程可用 Node.js http/https）
async function fetchJson(url, timeoutMs = 90000, extraHeaders = {}) {
  // 优先使用 Chromium 网络栈（与浏览器行为一致：跟随系统代理、HTTP/2、连接复用），
  // 解决部分网络环境下 Node https 直连超时而浏览器正常的问题
  if (app.isReady() && net && typeof net.fetch === 'function') {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await net.fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          'Accept': 'application/json,*/*',
          ...extraHeadersFor(url),
          ...extraHeaders,
        },
        signal: controller.signal,
      });
      if (!res.ok) throw httpError(res.status);
      return await res.json();
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('Request timeout');
      if (e.message && e.message.startsWith('HTTP ')) throw e;
      console.warn('[fetchJson] net.fetch failed, fallback to Node https:', url, e.message);
    } finally {
      clearTimeout(timer);
    }
  }
  // Node https 回退路径
  return new Promise((resolve, reject) => {
    const proto = url.startsWith('https') ? require('https') : require('http');
    const req = proto.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept': 'application/json,*/*',
        ...extraHeadersFor(url),
        ...extraHeaders,
      }
    }, (res) => {
      if (res.statusCode !== 200) {
        reject(httpError(res.statusCode));
        return;
      }
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        try {
          const buffer = Buffer.concat(chunks);
          resolve(JSON.parse(buffer.toString('utf-8')));
        } catch (e) { reject(new Error(`JSON parse error: ${e.message}`)); }
      });
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => {
      req.destroy();
      reject(new Error('Request timeout'));
    });
  });
}

// 带重试的 JSON 获取：网络抖动/超时后自动重试，避免一次失败导致功能不可用
async function fetchWithRetry(url, retries = 2, retryDelayMs = 1000) {
  let lastErr;
  const isWiki = !!extraHeadersFor(url).Referer;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fetchJson(url);
    } catch (e) {
      lastErr = e;
      console.warn(`[fetchWithRetry] attempt ${attempt + 1}/${retries + 1} failed:`, url, e.message);
      // wiki 被反爬拦下时多等一会儿：567 的挑战态通常几秒内自行解除
      if (attempt < retries) await new Promise(r => setTimeout(r, isWiki ? retryDelayMs * (attempt + 2) : retryDelayMs));
    }
  }
  throw lastErr;
}

async function fetchText(url, timeoutMs = 90000, extraHeaders = {}) {
  // 优先使用 Chromium 网络栈（与浏览器行为一致），失败回退 Node https
  if (app.isReady() && net && typeof net.fetch === 'function') {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await net.fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          'Accept': 'text/html,application/json,*/*',
          ...extraHeadersFor(url),
          ...extraHeaders,
        },
        signal: controller.signal,
      });
      if (!res.ok) throw httpError(res.status);
      return await res.text();
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('Request timeout');
      if (e.message && e.message.startsWith('HTTP ')) throw e;
      console.warn('[fetchText] net.fetch failed, fallback to Node https:', url, e.message);
    } finally {
      clearTimeout(timer);
    }
  }
  // Node https 回退路径
  return new Promise((resolve, reject) => {
    const proto = url.startsWith('https') ? require('https') : require('http');
    const req = proto.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept': 'text/html,application/json,*/*',
        ...extraHeadersFor(url),
        ...extraHeaders,
      }
    }, (res) => {
      if (res.statusCode !== 200) {
        reject(httpError(res.statusCode));
        return;
      }
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        resolve(Buffer.concat(chunks).toString('utf-8'));
      });
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => { req.destroy(); reject(new Error('Request timeout')); });
  });
}

async function getCharacterList() {
  if (_cachedCharacterList) return _cachedCharacterList;
  const version = await getDataVersion();
  _cachedCharacterList = await fetchWithRetry(`https://static.nanoka.cc/gi/${version}/character.json`);
  console.log('[getCharacterList] loaded, count:', Object.keys(_cachedCharacterList).length);
  return _cachedCharacterList;
}

async function getItemAll() {
  if (_cachedItemAll) return _cachedItemAll;
  const version = await getDataVersion();
  _cachedItemAll = await fetchWithRetry(`https://static.nanoka.cc/gi/${version}/zh/item_all.json`);
  return _cachedItemAll;
}

async function getItemAllEn() {
  if (_cachedItemAllEn) return _cachedItemAllEn;
  const version = await getDataVersion();
  _cachedItemAllEn = await fetchWithRetry(`https://static.nanoka.cc/gi/${version}/en/item_all.json`);
  return _cachedItemAllEn;
}

// ── 技能附注数据缓存（从 SSR HTML 提取，所有角色共用）──
let _cachedAnnotationData = null;

async function getAnnotationData() {
  if (_cachedAnnotationData) return _cachedAnnotationData;
  try {
    // 重构后附注数据不再内嵌在 SSR HTML 中，改为静态文件 zh/hyperlink.json
    // （键为数字 ID，值为 { name, desc, param, color }，desc 含 {0} 占位符）
    const version = await getDataVersion();
    _cachedAnnotationData = await fetchJson(`https://static.nanoka.cc/gi/${version}/zh/hyperlink.json`);
    console.log('[getAnnotationData] loaded, entries:', Object.keys(_cachedAnnotationData).length);
  } catch (e) {
    console.error('[getAnnotationData] failed:', e.message);
    _cachedAnnotationData = {};
  }
  return _cachedAnnotationData;
}

// ── 规则术语参数数据缓存（PARAM 占位符取值，全局共用）──
let _cachedHyperlinkParamData = null;

async function getHyperlinkParamData() {
  if (_cachedHyperlinkParamData) return _cachedHyperlinkParamData;
  try {
    // 附注 desc 中的 {PARAM#P<id>|<index>S<scale>} 占位符从这里取值：
    // 键为术语对应的天赋/技能 id（如 1402201），值为该天赋的 param_list
    const version = await getDataVersion();
    _cachedHyperlinkParamData = await fetchJson(`https://static.nanoka.cc/gi/${version}/zh/hyperlinkparam.json`);
    console.log('[getHyperlinkParamData] loaded, entries:', Object.keys(_cachedHyperlinkParamData).length);
  } catch (e) {
    console.error('[getHyperlinkParamData] failed:', e.message);
    _cachedHyperlinkParamData = {};
  }
  return _cachedHyperlinkParamData;
}

// 附注数据 → N 代号映射表（'N11430001' → 规则术语名称），供附注转换使用
function buildNoteNameMap(annotations) {
  const map = {};
  for (const [key, value] of Object.entries(annotations || {})) {
    if (/^\d+$/.test(key) && value && value.name) {
      map['N' + key] = value.name;
    }
  }
  return map;
}

// 替换附注 desc 中的 {0}/{1} 占位符（param 值直接代入，与网站展示一致）
function substituteParams(desc, params = []) {
  if (!desc) return '';
  return desc.replace(/\{(\d+)\}/g, (m, i) => {
    const v = params[parseInt(i, 10)];
    return (v !== undefined && v !== null && v !== '') ? String(v) : m;
  });
}

// 替换附注 desc 中的 {PARAM#P<id>|<index>S<scale>} 占位符（与网站渲染逻辑一致）：
// 从 paramMap（hyperlinkparam.json）取 id 对应的参数数组，取第 index 项（1-based），
// 乘以 scale 后直接输出（S1=×1，S100=×100，网站即 String(f * u)）
function substituteParamRefs(desc, paramMap = {}) {
  if (!desc) return '';
  // 参数表整体加载失败时保留占位符，避免全部错误替换为 0
  const loaded = Object.keys(paramMap).length > 0;
  return desc.replace(/\{PARAM#P(\d+)\|(\d+)S(\d+)\}/g, (m, id, index, scale) => {
    if (!loaded) return m;
    const arr = paramMap[String(id)];
    if (!Array.isArray(arr)) return '0';
    const i = Number(index) - 1;
    const s = Number(scale);
    const v = Number(arr[i] ?? 0);
    return String(v * (Number.isFinite(s) ? s : 1));
  });
}

// 将描述中的附注代号 [note="N1234001"] 替换为数据库相关效果引用 [note="[effect:名称]"]
function applyEffectNoteRefs(text, noteNameMap) {
  if (!text || !noteNameMap) return text;
  return text.replace(/\[note="(N\d+)"\]/g, (m, nid) => {
    const name = noteNameMap[nid];
    return name ? `[note="[effect:${name}]"]` : m;
  });
}

// ── 元素/地区 → 本地数据库 ID 映射（编辑资料页字段）──
let _elementIdMap = null;
let _regionIdMap = null;

function getElementIdMap() {
  if (_elementIdMap) return _elementIdMap;
  _elementIdMap = {};
  try {
    for (const r of dbAll('SELECT id, name_en FROM elements', [])) {
      _elementIdMap[String(r.name_en || '').toLowerCase()] = r.id;
    }
  } catch (_) {}
  return _elementIdMap;
}

function getRegionIdMap() {
  if (_regionIdMap) return _regionIdMap;
  _regionIdMap = {};
  try {
    for (const r of dbAll('SELECT id, name_en FROM regions', [])) {
      _regionIdMap[String(r.name_en || '').toLowerCase().replace(/[^a-z0-9]/g, '')] = r.id;
    }
  } catch (_) {}
  return _regionIdMap;
}

// nanoka 地区代号（ASSOC_TYPE_XXX）→ 数据库 regions.id
function mapRegionId(code) {
  if (!code) return null;
  // 特殊映射：愚人众 → 至冬
  if (code === 'ASSOC_TYPE_FATUI') return 7;
  const map = getRegionIdMap();
  const tokens = code.replace(/^ASSOC_TYPE_/, '').split('_');
  // 从完整拼接逐步去掉尾部 token 匹配（如 SNEZHNAYA_STAR → SNEZHNAYA）
  for (let k = tokens.length; k >= 1; k--) {
    const key = tokens.slice(0, k).join('').toLowerCase();
    if (map[key] != null) return map[key];
  }
  return null;
}

// 查找角色 ID（通过中文名或英文名匹配）
async function findCharacterId(name) {
  const list = await getCharacterList();
  // 精确匹配中文名
  for (const [id, info] of Object.entries(list)) {
    if (info.zh === name || info.en === name || info.en?.toLowerCase() === name?.toLowerCase()) {
      return { id, info };
    }
  }
  // 模糊匹配
  for (const [id, info] of Object.entries(list)) {
    if (info.zh?.includes(name) || info.en?.toLowerCase().includes(name?.toLowerCase())) {
      return { id, info };
    }
  }
  return null;
}

// ── 武器数据源配置 ──

// 辅助：依次尝试多个 URL，返回第一个成功的
async function tryFetchJson(urls) {
  for (const url of urls) {
    try {
      console.log('[tryFetchJson] trying:', url);
      return await fetchJson(url);
    } catch (e) {
      console.log('[tryFetchJson] failed:', url, e.message);
    }
  }
  throw new Error('All URLs failed');
}

// ── 静态数据版本 ──
const NANOKA_GI_BASE = 'https://static.nanoka.cc/gi';
let _dataVersion = null;
let _dataVersionFallback = false;   // 最近一次获取失败（回退到上次可用版本）
let _dataVersionRetryAt = 0;        // 获取失败后的自动重试时间窗
let _manifestVersions = [];         // manifest.gi.available（备用候选，新的在前）
let _lastGoodVersion = null;        // 最近一次真的取到过数据的版本（跨会话记忆）

// 版本号解析失败时不能瞎猜：以前固定回退 "7.0"，而 CDN 上早就没有 7.0 了，
// 于是 manifest 一旦拉取失败，整个会话的爬虫/查漏全部 404 失败。
// 改成记忆"上次真正取到过数据的版本"，并持久化到 user.json，重启也能续上。
function loadCachedDataVersion() {
  if (_lastGoodVersion) return _lastGoodVersion;
  try {
    const cfg = _getUserConfigCache();
    const v = cfg && cfg.nanokaDataVersion;
    if (typeof v === 'string' && /^\d+(\.\d+)*$/.test(v)) _lastGoodVersion = v;
  } catch (_) {}
  return _lastGoodVersion;
}

function rememberDataVersion(v) {
  if (!v || v === _lastGoodVersion) return;
  _lastGoodVersion = v;
  try {
    const cfg = _getUserConfigCache();
    cfg.nanokaDataVersion = v;
    saveUserConfig(cfg);
  } catch (_) {}
}

async function getDataVersion() {
  if (_dataVersion) {
    _dataVersionFallback = false;
    return _dataVersion;
  }
  // 上次获取失败后 60 秒内直接用上次可用版本，避免反复请求
  if (Date.now() < _dataVersionRetryAt) {
    _dataVersionFallback = true;
    return loadCachedDataVersion() || '';
  }
  // nanoka.cc 重构后首页改为 SPA，版本号需从 manifest.json 的 gi.latest 解析
  // （与网站前端 gi.7d4a860d.js 的解析逻辑一致）
  let resolved = '';
  try {
    const manifest = await fetchWithRetry('https://static.nanoka.cc/manifest.json');
    const gi = manifest && manifest.gi ? manifest.gi : {};
    resolved = gi.latest || gi.live || gi.cn || '';
    if (Array.isArray(gi.available) && gi.available.length) {
      // available 顺序为从旧到新；倒序作为备用候选
      _manifestVersions = [...gi.available].reverse();
      if (!resolved) resolved = _manifestVersions[0];
    }
  } catch (_) {}
  if (resolved) {
    _dataVersion = resolved;
    _dataVersionFallback = false;
    rememberDataVersion(resolved);
    return resolved;
  }
  // manifest 拉取失败：回退到上次可用版本（可能为空），稍后自动重试最新版本，
  // 避免整个会话一直用不存在的版本号导致爬虫全线失败
  _dataVersionFallback = true;
  _dataVersionRetryAt = Date.now() + 60000;
  return loadCachedDataVersion() || '';
}

/** 依次尝试候选版本，返回第一个真正能取到 JSON 的版本（用于版本解析失败时兜底） */
async function resolveWorkingVersion(pathAfterVersion) {
  const candidates = [...new Set([
    await getDataVersion(),
    loadCachedDataVersion(),
    ..._manifestVersions,
  ].filter(Boolean))];
  if (candidates.length === 0) return '';
  for (const v of candidates) {
    try {
      await fetchJson(`${NANOKA_GI_BASE}/${v}/${pathAfterVersion}`, 20000);
      rememberDataVersion(v);
      _dataVersion = v;
      _dataVersionFallback = false;
      return v;
    } catch (_) {}
  }
  return '';
}

// ── 武器列表（从 nanoka.cc 获取）──
let _cachedWeaponList = null;

async function getWeaponList() {
  if (_cachedWeaponList) return _cachedWeaponList;
  const version = await resolveWorkingVersion('weapon.json');
  if (!version) {
    throw new Error('无法获取武器列表：网络不可用或 nanoka.cc 数据版本解析失败');
  }
  _cachedWeaponList = await fetchWithRetry(`${NANOKA_GI_BASE}/${version}/weapon.json`);
  console.log('[getWeaponList] loaded, version:', version, 'count:', Object.keys(_cachedWeaponList).length);
  return _cachedWeaponList;
}

async function findWeaponId(name) {
  const list = await getWeaponList();
  // 精确 → 归一化（忽略「」（）等装饰差异）→ 包含；规则见 electron/weapon-names.cjs
  return findWeaponEntry(list, name);
}

/** 取武器的英文名：优先列表值，占位/缺失时退回英文详情页 */
async function resolveWeaponNameEn(weaponId, version, listName) {
  if (listName && !isPlaceholderName(listName)) return listName;
  if (!version || !weaponId) return listName || '';
  try {
    const en = await fetchWithRetry(`${NANOKA_GI_BASE}/${version}/en/weapon/${weaponId}.json`, 1, 600);
    const n = (en && en.name) || '';
    if (n && !isPlaceholderName(n)) return n;
  } catch (e) {
    console.warn('[crawl-weapon] en detail failed:', weaponId, e.message);
  }
  return listName || '';
}

// ── 武器类型映射 ──
const WEAPON_TYPE_MAP = {
  'WEAPON_SWORD_ONE_HAND': 1,
  'WEAPON_CLAYMORE': 2,
  'WEAPON_POLE': 3,
  'WEAPON_BOW': 4,
  'WEAPON_CATALYST': 5,
};

// ── 副属性名称映射 ──
const SUB_PROP_NAMES = {
  'FIGHT_PROP_ATTACK_PERCENT': '攻击力',
  'FIGHT_PROP_HP_PERCENT': '生命值',
  'FIGHT_PROP_DEFENSE_PERCENT': '防御力',
  'FIGHT_PROP_CRITICAL': '暴击率',
  'FIGHT_PROP_CRITICAL_HURT': '暴击伤害',
  'FIGHT_PROP_ELEMENT_MASTERY': '元素精通',
  'FIGHT_PROP_CHARGE_EFFICIENCY': '元素充能效率',
  'FIGHT_PROP_PHYSICAL_ADD_HURT': '物理伤害加成',
  'FIGHT_PROP_NONE': '',
};

// ── 从 nanoka.cc 角色页面爬取基础属性（使用 BrowserWindow）──
// ── 从 nanoka.cc 角色页面爬取基础属性（使用 BrowserWindow）──
// 复用窗口以提高批量爬取效率
let _scrapeWindow = null;
let _scrapeWindowReady = false; // 窗口已加载过一次页面（后续导航更快）

async function getScrapeWindow() {
  if (_scrapeWindow && !_scrapeWindow.isDestroyed()) return _scrapeWindow;
  _scrapeWindow = new BrowserWindow({
    width: 1920,
    height: 1080,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  _scrapeWindowReady = false;
  return _scrapeWindow;
}

function destroyScrapeWindow() {
  if (_scrapeWindow && !_scrapeWindow.isDestroyed()) {
    _scrapeWindow.close();
  }
  _scrapeWindow = null;
  _scrapeWindowReady = false;
}

async function scrapeCharacterStatsFromPage(characterId, existingWin = null) {
  const win = existingWin || await getScrapeWindow();

  try {
    const url = `https://gi.nanoka.cc/character/${characterId}`;
    await win.loadURL(url);

    // 首次加载需要更长的等待时间，后续导航更快
    const maxPolls = _scrapeWindowReady ? 15 : 30;
    _scrapeWindowReady = true;

    const stats = await win.webContents.executeJavaScript(`
      (async () => {
        const MAX_POLLS = ${maxPolls};
        // 等待等级滑块加载（新页面滑块为索引制：min=0, max=N-1，刻度为各等级）。
        // 滑块比刻度先渲染，需等到刻度 span 出现后再读取
        let slider = null;
        for (let i = 0; i < MAX_POLLS; i++) {
          slider = document.querySelector('input[type="range"][min="0"]');
          if (slider && slider.parentElement &&
              slider.parentElement.querySelectorAll('span').length > 0) break;
          slider = null;
          await new Promise(r => setTimeout(r, 500));
        }
        if (!slider) {
          const allInputs = document.querySelectorAll('input');
          const inputInfo = Array.from(allInputs).map(el => ({
            type: el.type, min: el.min, max: el.max, className: el.className
          }));
          return { error: 'NO_SLIDER', inputs: inputInfo, text: document.body.innerText.substring(0, 1000) };
        }

        // 从滑块旁刻度文本构建 等级 → 索引 映射
        const levelMap = new Map();
        const container = slider.parentElement;
        if (container) {
          Array.from(container.querySelectorAll('span'))
            .map(s => s.textContent.trim())
            .filter(t => /^\\d{1,3}$/.test(t))
            .forEach((t, idx) => { if (!levelMap.has(t)) levelMap.set(t, idx); });
        }
        // 兜底：按常规等级顺序映射（按滑块 max 截断，避免越界）
        if (levelMap.size === 0) {
          const fallbackLevels = [1, 20, 30, 40, 50, 60, 70, 80, 90, 95, 100];
          const maxIdx = parseInt(slider.max) || fallbackLevels.length - 1;
          fallbackLevels.slice(0, maxIdx + 1).forEach((l, idx) => levelMap.set(String(l), idx));
        }

        const result = {};
        result._sliderInfo = { min: parseInt(slider.min) || 0, max: parseInt(slider.max) || 10, levelMap: Object.fromEntries(levelMap) };

        function setSlider(levelIndex) {
          const nativeSetter = Object.getOwnPropertyDescriptor(
            window.HTMLInputElement.prototype, 'value'
          ).set;
          nativeSetter.call(slider, String(levelIndex));
          slider.dispatchEvent(new Event('input', { bubbles: true }));
          slider.dispatchEvent(new Event('change', { bubbles: true }));
        }

        function parseStats() {
          const text = document.body.innerText || '';
          const lines = text.split('\\n').map(l => l.trim()).filter(Boolean);
          const stats = {};
          const statKeys = {
            hp: ['基础生命值', 'Base HP', 'Max HP'],
            atk: ['基础攻击力', 'Base ATK'],
            def: ['基础防御力', 'Base DEF'],
          };
          // 标签与数值可能同行或分行；数值含千分位逗号
          for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            let match = null;
            for (const [k, labels] of Object.entries(statKeys)) {
              if (labels.some(l => line.includes(l))) { match = k; break; }
            }
            if (!match) continue;
            const candidates = [line, lines[i + 1] || '']
              .map(s => s.replace(/,/g, '').match(/\\d{1,7}/))
              .filter(Boolean);
            const num = candidates.reduce((acc, c) => acc || (parseInt(c[0]) || 0), 0);
            if (num > 0 && !stats[match]) stats[match] = num;
          }
          return stats;
        }

        const targetLevels = [80, 90, 95, 100];
        for (const level of targetLevels) {
          const idx = levelMap.get(String(level));
          if (idx === undefined) continue;
          setSlider(idx);
          // 属性行可能晚于滑块渲染，轮询等待
          let s = {};
          for (let i = 0; i < 12 && !(s.hp && s.atk && s.def); i++) {
            await new Promise(r => setTimeout(r, 500));
            s = parseStats();
          }
          if (s.hp) result['hp_' + level] = s.hp;
          if (s.atk) result['atk_' + level] = s.atk;
          if (s.def) result['def_' + level] = s.def;
        }

        if (!result.hp_90 && !result.hp_80) {
          result._debugText = document.body.innerText.substring(0, 2500);
        }

        return result;
      })()
    `);

    return stats;
  } finally {
    // 如果没有传入已有窗口（即我们是窗口所有者），则负责清理
    if (!existingWin) {
      // 不在此销毁，保留给后续批量使用
    }
  }
}

// ── 国服卡池开池日（角色「上线日期」的校正锚点）──
// wishes.start_date 记的就是国服开池日，而 nanoka 给的是游戏数据里的日期，两者并不总一致：
// 51 名角色早一天、3 名晚一天、49 名本来就对（对照统计见 electron/release-date.cjs）。
// 这里读出**生效**的开池日：基准库 + user.db 里用户对 wishes 的字段级增量
// （非开发者模式下编辑落在 _user_delta 里，不合并的话会拿旧日历去校正）。
function getBannerStartDates() {
  if (!db) return new Set();
  let rows = [];
  try {
    rows = dbAll('SELECT id, start_date FROM wishes');
  } catch (e) {
    console.warn('[getBannerStartDates] 读取 wishes 失败，上线日期不做校正：', e.message);
    return new Set();
  }
  const byId = new Map(rows.map(r => [r.id, r.start_date]));
  for (const d of getUserDeltas('wishes')) {
    if (d.column_name !== 'start_date') continue;
    if (d.op_type === 'delete') byId.delete(d.row_id);
    else byId.set(d.row_id, d.new_value);
  }
  return collectBannerStartDates(byId.values());
}

// ── 角色语音：从 wiki 的「<角色名>语音」页面取中文语音文字 ──
// 语音页失败不能影响角色主体数据，因此这里单独 try/catch，由调用方决定是否记录错误。
async function fetchCharacterVoicePage(characterName) {
  const base = String(characterName || '').replace(/（[^）]*）\s*$/, '').trim();
  const candidates = [...new Set([characterName, base].filter(Boolean))];
  let lastError = null;
  for (const name of candidates) {
    const pageTitle = name + '语音';
    const url = 'https://wiki.biligame.com/ys/api.php?action=parse'
      + '&page=' + encodeURIComponent(pageTitle)
      + '&prop=wikitext&format=json&formatversion=2';
    try {
      const data = await fetchWithRetry(url, 2, 800);
      if (data && data.error) throw new Error(data.error.code || data.error.info || 'parse error');
      const wikitext = data && data.parse && data.parse.wikitext;
      if (!wikitext) throw new Error('页面不存在');
      const sourceUrl = 'https://wiki.biligame.com/ys/' + encodeURIComponent(pageTitle);
      const parsed = characterVoiceCrawl.parseCharacterVoicePage(wikitext, name, sourceUrl);
      if (parsed.voices.length > 0) {
        return { ...parsed, page_title: pageTitle };
      }
      lastError = new Error('没有可用的语音模板');
    } catch (e) {
      lastError = e;
    }
  }
  return {
    voices: [], categories: [], source_url: '', page_title: '', has_voice_page: false,
    error: lastError ? lastError.message : '',
  };
}

// 只取角色语音文字（wiki 页面解析）；给开发者工具/测试一个不依赖 nanoka 的入口
ipcMain.handle('crawl-character-voices', async (_event, characterName) => {
  try {
    const data = await fetchCharacterVoicePage(characterName);
    if (!data.voices.length) {
      return { success: false, error: data.error || `未找到角色语音页: ${characterName}` };
    }
    return { success: true, data };
  } catch (e) {
    console.error('[crawl-character-voices] error:', e.message);
    return { success: false, error: e.message };
  }
});

// 角色语音在线音频：按角色名返回米游社观测枢的四语言音频表。
// 先查构建期种子 / 运行时缓存；没有时现场补抓并落缓存（新角色首次打开即可用）。
ipcMain.handle('get-character-voice-audio', async (_event, characterName) => {
  const name = String(characterName || '').trim();
  if (!name) return { success: false, error: '角色名不能为空' };
  try {
    let data = getCharacterVoiceAudio(name);
    if (!data) {
      try {
        data = await fetchAndCacheCharacterVoiceAudio(name, [], { timeoutMs: 15000, retries: 1 });
      } catch (e) {
        console.warn('[get-character-voice-audio] 在线补抓失败:', name, e.message);
        return { success: false, error: `没有角色语音音频数据: ${name}（在线补抓失败：${e.message}）` };
      }
    }
    if (!data) {
      return { success: false, error: `没有角色语音音频数据: ${name}` };
    }
    return { success: true, data };
  } catch (e) {
    console.error('[get-character-voice-audio] error:', e.message);
    return { success: false, error: e.message };
  }
});

// 爬虫保存语音文字后调用：带本次抓到的文字，按标题 + 台词做精确对齐并补抓音频。
ipcMain.handle('crawl-character-voice-audio', async (_event, characterName, localVoices) => {
  try {
    const data = await fetchAndCacheCharacterVoiceAudio(
      characterName,
      Array.isArray(localVoices) ? localVoices : [],
      { timeoutMs: 30000, retries: 2 },
    );
    return { success: true, data };
  } catch (e) {
    console.error('[crawl-character-voice-audio] error:', e.message);
    return { success: false, error: e.message };
  }
});

// 角色语音在线音频连接检测：HEAD 只探测可达性，不下载音频内容。
// 走主进程 net.fetch，遵循系统代理，也不受渲染层 CORS 限制。
ipcMain.handle('probe-voice-audio-connection', async (_event, targetUrl) => {
  const startedAt = Date.now();
  try {
    const url = new URL(String(targetUrl || ''));
    if (url.protocol !== 'https:' || !voiceDownloads.isAllowedAudioUrl(url.toString())) {
      throw new Error('检测地址无效');
    }
    if (!net || typeof net.fetch !== 'function') {
      throw new Error('网络模块不可用');
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const response = await net.fetch(url.toString(), {
        method: 'HEAD',
        cache: 'no-store',
        redirect: 'follow',
        signal: controller.signal,
      });
      return {
        success: true,
        data: {
          status: response.status,
          latencyMs: Math.max(0, Date.now() - startedAt),
          checkedAt: Date.now(),
        },
      };
    } finally {
      clearTimeout(timer);
    }
  } catch (e) {
    const raw = String(e?.message || '');
    const timedOut = e?.name === 'AbortError' || /ERR_ABORTED|ERR_TIMED_OUT|aborted/i.test(raw);
    const message = timedOut
      ? '连接超时'
      : /ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|ERR_CONNECTION|ERR_ADDRESS_UNREACHABLE|ERR_FAILED/i.test(raw)
        ? '网络不可达'
        : (raw || '连接检测失败');
    return { success: false, error: message };
  }
});

// 角色语音离线下载：单条 / 整个分类共用。进度通过 voice-download-progress 回传。
ipcMain.handle('download-voice-audio', async (event, payload = {}) => {
  try {
    if (!dbDir) throw new Error('数据库未初始化');
    const result = await voiceDownloads.downloadBatch({
      userImagesDir: getUserImagesDir(dbDir),
      payload,
      fetchImpl: (targetUrl, options) => net.fetch(targetUrl, options),
      onProgress: (progress) => {
        try {
          if (!event.sender.isDestroyed()) event.sender.send('voice-download-progress', progress);
        } catch (_) { /* 窗口关闭时忽略 */ }
      },
    });
    return { success: true, data: result };
  } catch (e) {
    console.error('[download-voice-audio] error:', e.message);
    return { success: false, error: e.message };
  }
});

// 移除离线语音：按稳定 key 删除 manifest 条目与对应音频文件。
ipcMain.handle('remove-voice-downloads', async (_event, keys) => {
  try {
    if (!dbDir) throw new Error('数据库未初始化');
    const data = await voiceDownloads.removeDownloads(getUserImagesDir(dbDir), keys);
    return { success: true, data };
  } catch (e) {
    console.error('[remove-voice-downloads] error:', e.message);
    return { success: false, error: e.message };
  }
});

// 「我的下载」列表：读取 manifest 并剔除已不存在的本地文件。
ipcMain.handle('get-voice-downloads', async () => {
  try {
    if (!dbDir) throw new Error('数据库未初始化');
    const data = voiceDownloads.listDownloads(getUserImagesDir(dbDir));
    return { success: true, data };
  } catch (e) {
    console.error('[get-voice-downloads] error:', e.message);
    return { success: false, error: e.message };
  }
});

// nanoka 对「启玄加强」类技能 / 被动 / 命座会同时给出两份文本：
//   desc         —— 加强前的旧文本（长期不变）
//   special_desc —— 加强后的完整文本（7.3 起甘雨、刻晴、胡桃等一批角色才有）
// 旧版爬虫只读 desc，于是重爬只会写回旧文本，界面上看起来「加强没有爬到」。
// special 为 true 且带 special_desc 时以加强后的文本为准；只有 desc 的条目不受影响。
function pickTalentDescription(item) {
  if (!item) return '';
  return item.special_desc || item.desc || '';
}

ipcMain.handle('crawl-character', async (_event, characterName, options = {}) => {
  try {
    // 1. 查找角色ID
    const found = await findCharacterId(characterName);
    if (!found) {
      return { success: false, error: `未找到角色: ${characterName}` };
    }
    const { id, info } = found;
    
    // 2. 获取角色详细信息（中文）
    const version = await getDataVersion();
    const detail = await fetchJson(`https://static.nanoka.cc/gi/${version}/zh/character/${id}.json`);
    
    // 3. 获取物品列表（用于材料名称映射和英文名）
    const items = await getItemAll();
    const itemsEn = await getItemAllEn();
    
    // 4. 解析基础信息
    const ch = detail.chara_info || {};
    // 材料类型映射
    const matTypeMap = {
      '角色天赋素材': '天赋书',
      '角色与武器培养素材': '通用掉落',
      '武器突破素材': '武器突破',
    };
    function mapMatType(itemInfo, rarity) {
      const rawType = itemInfo.type || '';
      if (rawType === '角色天赋素材') return '天赋书';
      if (rawType === '角色培养素材') return (rarity >= 5) ? '周本掉落' : 'Boss掉落';
      if (rawType === '角色与武器培养素材') return '通用掉落';
      if (rawType === '武器突破素材') return '武器突破';
      return rawType;
    }
    // 上线日期按本地卡池日历校正：nanoka 的游戏数据日期不总是国服开池日
    const releaseInfo = normalizeReleaseDate(ch.release_date, getBannerStartDates());
    if (isCorrected(releaseInfo)) {
      console.log(`[crawl-character] 上线日期校正 ${info.zh}: ${releaseInfo.raw} → ${releaseInfo.date}（${describeAction(releaseInfo.action)}）`);
    }

    const result = {
      name_zh: info.zh,
      name_en: info.en,
      title_zh: ch.title || '',
      rarity: info.rank === 'QUALITY_ORANGE' ? 5 : (info.rank === 'QUALITY_PURPLE' ? 4 : 4),
      element: info.element,
      weapon_type: info.weapon,
      region: ch.region || '',
      // 编辑资料页字段：元素/武器类型/地区 → 本地数据库 ID（无法映射时为 null，保存时跳过）
      element_id: getElementIdMap()[String(info.element || '').toLowerCase()] || null,
      weapon_type_id: WEAPON_TYPE_MAP[info.weapon] || null,
      region_id: mapRegionId(ch.region),
      birthday: ch.birth && ch.birth[0] && ch.birth[1] ? `${String(ch.birth[0]).padStart(2,'0')}-${String(ch.birth[1]).padStart(2,'0')}` : '',
      affiliation: ch.native || '',
      release_date: releaseInfo.date,
      constellation_zh: ch.constellation || '',
      description_zh: convertColorMarkup(detail.desc || ''),
      // 基础属性（根据 stats_modifier 计算各级数值）
      stats: {},
      // 突破属性
      ascension_stat_name: '',
      ascension_stat_value: '',
      talents: [],
      passives: [],
      constellations: [],
      // 相关效果（规则术语，技能附注引用的效果）
      related_effects: [],
      ascension_materials: [],
      talent_materials: [],
      stories: [],
      // 角色语音（只含中文文字：分类 + 语音类型 + 正文）
      voices: [],
      voice_source_url: '',
      // 时装
      outfits: [],
      // 特殊料理
      special_food: null,
      // 名片
      namecard: null,
      // 图片
      images: {
        icon: detail.icon || '',
        splash: info.icon ? info.icon.replace('UI_AvatarIcon_', 'UI_Gacha_AvatarImg_') : '',
        card: info.icon || '',
      },
    };
    
    // 5. 解析技能（active skills）
    const skillTypeMap = { 0: 'normal_attack', 1: 'elemental_skill', 2: 'elemental_burst' };
    (detail.skills || []).forEach((s, idx) => {
      const skillTable = { rows: [] };

      // ── 格式A（旧）：顶层 param_names + params ──
      if (s.param_names && s.param_names.length > 0 && s.params && s.params.length > 0) {
        s.param_names.forEach((pname, pi) => {
          const values = s.params.map(levelArr => {
            const v = levelArr[pi];
            if (v === undefined || v === null) return '';
            if (typeof v === 'number') {
              if (pname.toLowerCase().includes('rate') || pname.toLowerCase().includes('dmg') || 
                  pname.toLowerCase().includes('bonus') || pname.toLowerCase().includes('heal') ||
                  pname.toLowerCase().includes('hp') || pname.toLowerCase().includes('percent')) {
                return (v * 100).toFixed(1) + '%';
              }
              return v.toFixed(1);
            }
            return String(v);
          });
          skillTable.rows.push({ label: pname, values });
        });
      }

      // ── 格式B（新）：promote[level].desc + promote[level].param ──
      if (skillTable.rows.length === 0 && s.promote) {
        const promoteEntries = Object.entries(s.promote).sort(([a], [b]) => Number(a) - Number(b));
        if (promoteEntries.length > 0) {
          const firstDesc = promoteEntries[0][1].desc || [];
          const firstParams = promoteEntries[0][1].param || [];

          // 每个 desc 条目可能引用多个 param（如 "伤害|{0}+{1}"）
          let paramCursor = 0; // 追踪当前已消费的 param 索引
          for (let di = 0; di < firstDesc.length; di++) {
            const d = firstDesc[di];
            if (typeof d !== 'string' || !d.includes('|')) {
              // 无模板，取单个 param
              const label = (typeof d === 'string') ? d : '';
              const pi = paramCursor;
              paramCursor++;
              const values = promoteEntries.map(([, levelData]) => {
                const v = (levelData.param || [])[pi];
                if (v === undefined || v === null) return '';
                if (typeof v === 'number') {
                  if (label.includes('率') || label.includes('伤害') || label.includes('加成') ||
                      label.includes('治疗') || label.includes('生命值') || label.includes('攻击力') ||
                      label.includes('防御力') || label.includes('暴击') || label.includes('充能') ||
                      label.includes('Bonus') || label.includes('DMG') || label.includes('Rate') ||
                      label.includes('Heal') || label.includes('HP') || label.includes('ATK') ||
                      label.includes('DEF') || label.includes('Crit') || label.includes('Recharge')) {
                    return (v * 100).toFixed(1) + '%';
                  }
                  return v.toFixed(1);
                }
                return String(v);
              });
              if (label) skillTable.rows.push({ label, values });
              continue;
            }

            // 解析 "标签|模板" 格式
            const pipeIdx = d.indexOf('|');
            const label = d.slice(0, pipeIdx).trim();
            const template = d.slice(pipeIdx + 1);

            // 检测模板格式：{paramN:F1P} 还是 {0}/{1}
            const isParamFormat = /\{param\d+/.test(template);
            let refCount, paramIndices;
            if (isParamFormat) {
              // {paramN:format} 格式 — N 是 1-based 索引
              const paramMatches = [...template.matchAll(/\{param(\d+)(?::([^}]*))?\}/g)];
              paramIndices = paramMatches.map(m => parseInt(m[1]) - 1); // 转为 0-based
              refCount = paramIndices.length;
            } else {
              // {0}/{1} 格式
              const paramMatches = [...template.matchAll(/\{(\d+)\}/g)];
              paramIndices = paramMatches.map(m => parseInt(m[1]));
              refCount = paramIndices.length > 0
                ? Math.max(...paramIndices) + 1
                : 1;
              // Convert to sequential indices starting from paramCursor
              paramIndices = Array.from({ length: refCount }, (_, i) => paramCursor + i);
            }

            // 为每个等级构建完整的替换字符串
            const values = promoteEntries.map(([, levelData]) => {
              const lvlParams = levelData.param || [];
              let result = template;

              for (let ri = 0; ri < refCount; ri++) {
                const pi = isParamFormat ? paramIndices[ri] : (paramCursor + ri);
                const v = lvlParams[pi];
                let display;

                // 确定格式：从模板中提取，或根据上下文判断
                let format = '';
                if (isParamFormat) {
                  const fmtMatch = template.match(new RegExp('\\{param' + (paramIndices[ri] + 1) + ':([^}]*)\\}'));
                  if (fmtMatch) format = fmtMatch[1] || '';
                }

                if (v === undefined || v === null) {
                  display = '?';
                } else if (typeof v === 'number') {
                  // 格式后缀优先级：I=整数, P=百分比, F1/F2=小数位数
                  if (format.includes('I')) {
                    display = Math.round(v).toString();
                  } else if (format.includes('P') || format.includes('%')) {
                    if (format.includes('F2')) {
                      display = (v * 100).toFixed(2) + '%';
                    } else if (format.includes('F1')) {
                      display = (v * 100).toFixed(1) + '%';
                    } else {
                      display = (v * 100).toFixed(1) + '%';
                    }
                  } else if (format.includes('F2')) {
                    display = v.toFixed(2);
                  } else if (format.includes('F1')) {
                    display = v.toFixed(1);
                  } else if (template.includes('%') || label.includes('率') || label.includes('伤害') ||
                      label.includes('加成') || label.includes('治疗') || label.includes('生命值') ||
                      label.includes('攻击力') || label.includes('防御力') || label.includes('暴击') ||
                      label.includes('充能') || label.includes('Bonus') || label.includes('DMG') ||
                      label.includes('Rate') || label.includes('Heal') || label.includes('HP') ||
                      label.includes('ATK') || label.includes('DEF') || label.includes('Crit') ||
                      label.includes('Recharge')) {
                    display = (v * 100).toFixed(1) + '%';
                  } else {
                    display = v.toFixed(1);
                  }
                } else {
                  display = String(v);
                }

                // 替换模板中的占位符
                if (isParamFormat) {
                  result = result.replace(new RegExp('\\{param' + (paramIndices[ri] + 1) + '(:[^}]*)?\\}', 'g'), display);
                } else {
                  result = result.replace(new RegExp('\\{' + ri + '\\}', 'g'), display);
                }
              }
              return result;
            });

            if (!isParamFormat) {
              paramCursor += refCount;
            }
            if (label) skillTable.rows.push({ label, values });
          }
        }
      }

      result.talents.push({
        type: skillTypeMap[idx] || 'normal_attack',
        name_zh: s.name || '',
        description_zh: convertColorMarkup(pickTalentDescription(s)),
        icon: (s.promote && s.promote['0'] && s.promote['0'].icon) ? s.promote['0'].icon : '',
        sort_order: idx + 1,
        skill_table: skillTable.rows.length > 0 ? skillTable : null,
      });
    });
    
    // 6. 解析被动天赋
    (detail.passives || []).forEach((p, idx) => {
      result.passives.push({
        type: 'passive',
        name_zh: p.name || '',
        description_zh: convertColorMarkup(pickTalentDescription(p)),
        icon: p.icon || '',
        sort_order: result.talents.length + idx + 1,
        skill_table: null,
      });
    });
    
    // 7. 解析命之座
    (detail.constellations || []).forEach((c, idx) => {
      result.constellations.push({
        level: idx + 1,
        name_zh: c.name || '',
        description_zh: convertColorMarkup(pickTalentDescription(c)),
        icon: c.icon || '',
      });
    });

    // 7.5 相关效果（规则术语）解析 + 附注转换
    // 天赋/被动/命座描述中的附注代号（如 N11430001）对应网站上的规则术语（相关效果），
    // 这里将其转换为数据库采用的效果引用 [note="[effect:名称]"]，并收集相关效果列表
    try {
      const annotations = await getAnnotationData();
      const paramMap = await getHyperlinkParamData();
      const noteNameMap = buildNoteNameMap(annotations);

      // 收集角色文本中引用的附注 id（按出现顺序去重）
      const noteIds = [];
      const seenIds = new Set();
      const allDescParts = [
        ...(result.talents || []).map(t => t.description_zh),
        ...(result.passives || []).map(p => p.description_zh),
        ...(result.constellations || []).map(c => c.description_zh),
      ];
      for (const part of allDescParts) {
        const matches = String(part || '').matchAll(/\[note="(N\d+)"\]/g);
        for (const m of matches) {
          if (!seenIds.has(m[1])) { seenIds.add(m[1]); noteIds.push(m[1]); }
        }
      }

      // 构建相关效果列表（数据库格式：名称金色加粗，内容为富文本）
      const seenNames = new Set();
      result.related_effects = noteIds
        .map(nid => {
          const ann = annotations[nid.slice(1)];
          if (!ann || !ann.name || seenNames.has(ann.name)) return null;
          seenNames.add(ann.name);
          return {
            name: `[color=#ffd780][b]${ann.name}[/b][/color]`,
            content: convertColorMarkup(substituteParamRefs(substituteParams(ann.desc || '', ann.param || []), paramMap)),
          };
        })
        .filter(Boolean)
        .map((ef, idx) => ({ ...ef, sort_order: idx + 1 }));

      // 附注代号 → 效果引用（未匹配到的保持原代号）
      if (Object.keys(noteNameMap).length > 0) {
        for (const t of (result.talents || [])) t.description_zh = applyEffectNoteRefs(t.description_zh, noteNameMap);
        for (const p of (result.passives || [])) p.description_zh = applyEffectNoteRefs(p.description_zh, noteNameMap);
        for (const c of (result.constellations || [])) c.description_zh = applyEffectNoteRefs(c.description_zh, noteNameMap);
      }
      console.log(`[crawl-character] related effects: ${result.related_effects.length}, note refs: ${noteIds.length}`);
    } catch (e) {
      console.warn('[crawl-character] related effects parse failed:', e.message);
    }

    // 8. 解析突破材料
    const ascMats = detail.materials?.ascensions || [];
    const ascMatMap = new Map();
    ascMats.forEach(level => {
      (level.mats || []).forEach(m => {
        const existing = ascMatMap.get(m.id);
        if (!existing || m.count > existing.maxCount) {
          ascMatMap.set(m.id, { name: m.name, id: m.id, maxCount: m.count, rank: m.rank });
        }
      });
    });
    ascMatMap.forEach((v) => {
      const itemInfo = items[String(v.id)] || {};
      const itemInfoEn = itemsEn[String(v.id)] || {};
      const rarity = itemInfo.rank != null ? itemInfo.rank : v.rank;
      result.ascension_materials.push({
        material_id: v.id,
        material_name: v.name,
        material_name_en: itemInfoEn.name || '',
        quantity: String(v.maxCount),
        rarity: rarity,
        type: mapMatType(itemInfo, rarity),
        description: convertColorMarkup(itemInfo.desc || ''),
        source: (itemInfo.source_list || []).join('；'),
        icon: itemInfo.icon || '',
      });
    });
    
    // 9. 解析天赋材料
    const talentMats = detail.materials?.talents || [];
    const talentMatMap = new Map();
    talentMats.forEach(talentGroup => {
      talentGroup.forEach(level => {
        (level.mats || []).forEach(m => {
          const key = String(m.id);
          const existing = talentMatMap.get(key);
          if (!existing || m.count > existing.maxCount) {
            talentMatMap.set(key, { name: m.name, id: m.id, maxCount: m.count, rank: m.rank });
          }
        });
      });
    });
    talentMatMap.forEach((v) => {
      const itemInfo = items[String(v.id)] || {};
      const itemInfoEn = itemsEn[String(v.id)] || {};
      const rarity = itemInfo.rank != null ? itemInfo.rank : v.rank;
      result.talent_materials.push({
        material_id: v.id,
        material_name: v.name,
        material_name_en: itemInfoEn.name || '',
        quantity: String(v.maxCount),
        rarity: rarity,
        type: mapMatType(itemInfo, rarity),
        description: convertColorMarkup(itemInfo.desc || ''),
        source: (itemInfo.source_list || []).join('；'),
        icon: itemInfo.icon || '',
      });
    });

    // 9.5 计算各级基础属性（用数据公式，与网站显示一致：
    // round(base × 曲线系数 + 最高突破加成)，已用胡桃/甘雨/钟离等公开数值验证完全一致。
    // 不再从页面抓取 —— 隐藏窗口加载整页（约 7MB HTML + 数十个子资源）每个角色要 1~2 分钟）
    const sm = detail.stats_modifier || {};
    {
      const baseHp = detail.base_hp || 0;
      const baseAtk = detail.base_atk || 0;
      const baseDef = detail.base_def || 0;
      const curves = { hp: sm.hp || {}, atk: sm.atk || {}, def: sm.def || {} };
      const lastAsc = (sm.ascension && sm.ascension.length > 0) ? sm.ascension[sm.ascension.length - 1] : {};
      const ascBonusHp = lastAsc.fight_prop_base_hp || 0;
      const ascBonusAtk = lastAsc.fight_prop_base_attack || 0;
      const ascBonusDef = lastAsc.fight_prop_base_defense || 0;
      for (const lvl of ['80', '90', '95', '100']) {
        result.stats[`hp_${lvl}`] = Math.round(baseHp * (curves.hp[lvl] || 1) + ascBonusHp);
        result.stats[`atk_${lvl}`] = Math.round(baseAtk * (curves.atk[lvl] || 1) + ascBonusAtk);
        result.stats[`def_${lvl}`] = Math.round(baseDef * (curves.def[lvl] || 1) + ascBonusDef);
      }
    }

    // 9.6 解析突破属性（取最后一个 ascension 的非基础属性）
    const ascData = sm.ascension || [];
    if (ascData.length > 0) {
      const lastAsc = ascData[ascData.length - 1];
      const baseKeys = ['fight_prop_base_hp', 'fight_prop_base_defense', 'fight_prop_base_attack'];
      // 突破属性中英文名映射
      const ascStatNameMap = {
        'fight_prop_critical': '暴击率',
        'fight_prop_critical_hurt': '暴击伤害',
        'fight_prop_attack_percent': '攻击力',
        'fight_prop_hp_percent': '生命值',
        'fight_prop_defense_percent': '防御力',
        'fight_prop_charge_efficiency': '元素充能效率',
        'fight_prop_elemental_mastery': '元素精通',
        'fight_prop_physical_add_hurt': '物理伤害加成',
        'fight_prop_ice_add_hurt': '冰元素伤害加成',
        'fight_prop_fire_add_hurt': '火元素伤害加成',
        'fight_prop_water_add_hurt': '水元素伤害加成',
        'fight_prop_wind_add_hurt': '风元素伤害加成',
        'fight_prop_rock_add_hurt': '岩元素伤害加成',
        'fight_prop_elec_add_hurt': '雷元素伤害加成',
        'fight_prop_grass_add_hurt': '草元素伤害加成',
        'fight_prop_heal_add': '治疗加成',
      };
      for (const [k, v] of Object.entries(lastAsc)) {
        if (!baseKeys.includes(k) && v > 0) {
          result.ascension_stat_name = ascStatNameMap[k] || k.replace('fight_prop_', '');
          result.ascension_stat_value = (v * 100).toFixed(1) + '%';
          break;
        }
      }
    }
    
    // 10. 解析角色故事
    (ch.stories || []).forEach((s, idx) => {
      result.stories.push({
        title_zh: s.title || '',
        content: convertColorMarkup(s.text || ''),
        sort_order: idx + 1,
      });
    });

    // 10.5 角色语音：来自 wiki 的「<角色名>语音」页面
    // 最近上线的角色可能还没有语音页；失败只记录错误，不影响角色主体数据。
    try {
      const voice = await fetchCharacterVoicePage(info.zh);
      result.voices = voice.voices;
      result.voice_source_url = voice.source_url || '';
      result.voice_page = voice.page_title || '';
      if (voice.error) result.voice_error = voice.error;
      else if (voice.voices.length === 0) result.voice_error = '没有可用的语音页';
    } catch (e) {
      console.warn('[crawl-character] 角色语音获取失败:', info.zh, e.message);
      result.voice_error = e.message;
    }

    // 11. 解析时装
    // nanoka 的 costume[*].icon 是方形头像（UI_AvatarIcon_*），全身立绘要按命名派生；
    // 详细规则与后果见 electron/character-outfit.cjs 顶部注释。
    result.outfits = parseOutfits(ch.costume, {
      convertColorMarkup,
      characterIcon: info.icon,
    });

    // 12. 解析特殊料理
    const food = ch.special_food || {};
    if (food.name) {
      // 从 item_all 中查找料理的描述和效果
      const foodItem = items[String(food.id)] || {};
      result.special_food = {
        name_zh: food.name || '',
        description_zh: convertColorMarkup(foodItem.desc || food.desc || ''),
        effect: convertColorMarkup(foodItem.effect || food.effect || ''),
        image: food.icon || foodItem.icon || '',
      };
    }

    // 13. 解析名片
    const nc = ch.namecard || {};
    if (nc.name) {
      result.namecard = {
        name: nc.name || '',
        description: convertColorMarkup(nc.desc || ''),
        image: nc.icon || '',
      };
    }

    // 14. 辅助源补空（玉璃 / 观测枢）：只补 nanoka 没给的字段，不覆盖已有值
    try {
      const filled = await auxSources.supplementCharacter(result, options);
      if (filled.length > 0) console.log('[crawl-character] 辅助源补充:', info.zh, filled.join(', '));
    } catch (e) {
      console.warn('[crawl-character] 辅助源补充失败:', e.message);
    }

    return { success: true, data: result };
  } catch (e) {
    console.error('[crawl-character] error:', e.message);
    return { success: false, error: e.message };
  }
});

// 获取角色列表（用于批量爬虫时查找）
ipcMain.handle('get-character-list', async () => {
  try {
    const list = await getCharacterList();
    const simplified = {};
    for (const [id, info] of Object.entries(list)) {
      simplified[id] = { zh: info.zh, en: info.en, element: info.element, rank: info.rank };
    }
    return { success: true, data: simplified };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── 挑战爬虫：nanoka 目录与详情 ──
// 三类挑战对应 nanoka 静态数据：tower(深境螺旋) / rolecombat(幻想真境剧诗) / leyline(幽境危战)
const CHALLENGE_TYPE_FILES = {
  spiral_abyss: 'tower',
  imaginarium_theater: 'rolecombat',
  perilous_trail: 'leyline',
};

// 读取某类型挑战的 nanoka 目录（期数列表）
ipcMain.handle('challenge-catalog', async (_event, type, options = {}) => {
  try {
    const file = CHALLENGE_TYPE_FILES[type];
    if (!file) return { success: false, error: `未知挑战类型: ${type}` };
    const version = await getDataVersion();
    const data = await fetchWithRetry(`https://static.nanoka.cc/gi/${version}/${file}.json`);
    // 目录条目：id + 中文名（剧诗无名称，用期数兜底）+ 起止时间
    const list = Object.entries(data || {})
      .map(([id, v]) => ({
        id,
        name_zh: v.zh || (type === 'imaginarium_theater' ? `第${id}期` : ''),
        begin: (v.begin || v.begin_time || '').slice(0, 10),
        end: (v.end || v.end_time || '').slice(0, 10),
      }))
      .sort((a, b) => (a.begin || '').localeCompare(b.begin || ''));

    // 辅助源：玉璃按期数索引补 nanoka 缺的期（只加日期区间不与现有期重叠的）
    // 目前只有深境螺旋的玉璃详情能转成 tower 形状，其余类型只做目录展示会
    // 让用户点到无法填充的期，因此先只合并深境螺旋。
    const { useAlioth } = auxSources.normalizeAux(options);
    if (useAlioth && type === 'spiral_abyss') {
      try {
        const index = await auxSources.fetchAliothChallengeIndex(fetch, type);
        const phases = (index && index.Phases) || [];
        const overlaps = (begin, end) => list.some(item => {
          if (!item.begin) return false;
          const itemEnd = item.end || '9999-12-31';
          return begin < itemEnd && end > item.begin;
        });
        for (const phase of phases) {
          const parts = String(phase.Time || '').split(' - ').map(part => part.trim().replace(/\//g, '-'));
          if (parts.length !== 2 || !parts[0] || !parts[1]) continue;
          const [begin, end] = parts;
          if (!/^\d{4}-\d{2}-\d{2}$/.test(begin) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) continue;
          if (overlaps(begin, end)) continue;
          list.push({
            id: `alioth:${phase._id}`,
            name_zh: `第${phase._id}期（${phase.Ver}）`,
            begin,
            end,
            auxSource: 'alioth',
          });
        }
        list.sort((a, b) => (a.begin || '').localeCompare(b.begin || ''));
      } catch (e) {
        console.warn('[challenge-catalog] 玉璃目录补充失败:', e.message);
      }
    }
    return { success: true, data: list };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// 读取某期挑战的 nanoka 详情（原始 JSON，解析在渲染进程）
ipcMain.handle('challenge-detail', async (_event, type, id, options = {}) => {
  try {
    // 玉璃补充期：目前只适配深境螺旋（塔的 12 层结构与 nanoka 一致）
    if (String(id).startsWith('alioth:')) {
      if (type !== 'spiral_abyss') {
        return { success: false, error: '该期来自玉璃，暂不支持自动填充幻想真境剧诗 / 幽境危战，请手动录入' };
      }
      const phaseId = String(id).slice('alioth:'.length);
      const detail = await auxSources.fetchAliothChallengeDetail(fetch, type, phaseId);
      const data = auxSources.aliothAbyssToNanoka(detail, {
        id: phaseId,
        name: options.periodName || '',
        begin: options.begin || '',
        end: options.end || '',
      });
      return { success: true, data, keyOrder: null, auxSource: 'alioth' };
    }
    const file = CHALLENGE_TYPE_FILES[type];
    if (!file) return { success: false, error: `未知挑战类型: ${type}` };
    const version = await getDataVersion();
    const raw = await fetchText(`https://static.nanoka.cc/gi/${version}/zh/${file}/${id}.json`);
    // V8 的 JSON.parse 会把纯数字字符串键（形如 "1009051"）当作数组索引，
    // 自动按数值排序，破坏 JSON 文件中原本的插入顺序
    // （幽境危战 level_config 的 BOSS 阶段顺序依赖该顺序，排序后阶段1/2 会颠倒）。
    // 因此在解析前先从原始文本记录数字键的原始出现顺序，随数据一起返回。
    const keyOrder = [];
    raw.replace(/"(\d+)"\s*:/g, (m, k) => { if (!keyOrder.includes(k)) keyOrder.push(k); return m; });
    const data = JSON.parse(raw);
    return { success: true, data, keyOrder };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── RateFetcher：获取角色技能倍率数据 ──
ipcMain.handle('fetch-rate-char-data', async (_event, charId) => {
  try {
    const version = await getDataVersion();
    const data = await fetchJson(`https://static.nanoka.cc/gi/${version}/zh/character/${charId}.json`);
    return { success: true, data };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('save-rate-csv', async (_event, { dirPath, filename, content }) => {
  try {
    if (!dirPath) throw new Error('输出目录未指定');
    const dir = dirPath;
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, filename);
    fs.writeFileSync(filePath, content, 'utf-8');
    return { success: true, filePath };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── 通用 XLSX 导出：渲染进程生成工作簿字节流（base64），主进程弹「另存为」──
// 角色技能倍率表、数据板块表格都走这里，不再各自实现一套下载逻辑。
ipcMain.handle('save-xlsx-file', async (_event, payload) => {
  try {
    const base64 = String(payload?.base64 || '');
    if (!base64) throw new Error('工作簿数据为空');
    let defaultName = String(payload?.defaultName || '导出.xlsx').replace(/[\\/:*?"<>|]/g, '_');
    if (!/\.xlsx$/i.test(defaultName)) defaultName += '.xlsx';
    const result = await dialog.showSaveDialog(mainWindow, {
      title: payload?.title || '导出 XLSX',
      defaultPath: defaultName,
      filters: [{ name: 'Excel 工作簿', extensions: ['xlsx'] }],
    });
    if (result.canceled || !result.filePath) return { success: false, canceled: true };
    let filePath = result.filePath;
    if (!/\.xlsx$/i.test(filePath)) filePath += '.xlsx';
    const buf = Buffer.from(base64, 'base64');
    if (!buf.length) throw new Error('工作簿数据为空');
    fs.writeFileSync(filePath, buf);
    return { success: true, path: filePath, bytes: buf.length };
  } catch (e) {
    console.error('[save-xlsx-file] error:', e.message);
    return { success: false, error: e.message };
  }
});

// 默认输出目录：数据库目录下的 output 文件夹
ipcMain.handle('get-rate-default-output', () => {
  try {
    if (!dbDir) throw new Error('数据库未初始化');
    return { success: true, path: path.join(dbDir, 'output') };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('select-output-folder', async () => {
  try {
    const { BrowserWindow, dialog } = require('electron');
    const win = BrowserWindow.getAllWindows()[0];
    const result = await dialog.showOpenDialog(win, {
      title: '选择输出文件夹',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true };
    }
    return { success: true, path: result.filePaths[0] };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── 下载图片（技能/天赋图标优先本地 HomDGCat 镜像，其余走 nanoka CDN）──
// 来源选择、错误翻译、并发闸都在 electron/image-source.js（纯逻辑，可单测）；
// 这里只负责 IO：走既有 downloadImage（按内容嗅探扩展名 / 查重 / 缓存失效）。
const materialDownloadLimiter = imageSource.createLimiter(imageSource.MATERIAL_DOWNLOAD_CONCURRENCY);

/** 单张图标下载走的网络栈：Chromium 优先，失败再回落 Node */
async function fetchIconBinary(url, timeoutMs = 12000) {
  // 同 fetchJson：Chromium 栈跟随系统代理、复用连接，能避开部分网络环境下
  // Node https 直连"收到一半字节后挂住"的问题（技能/天赋图标只能走公网 CDN 时尤其明显）
  if (app.isReady() && net && typeof net.fetch === 'function') {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await net.fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', 'Accept': 'image/*,*/*' },
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      if (e.name === 'AbortError') throw new Error(`Request timeout: ${url}`);
      if (e.message && e.message.startsWith('HTTP ')) throw e;
      // 传输层错误（ECONNRESET / AggregateError 等）再给 Node 一次机会
    } finally {
      clearTimeout(timer);
    }
  }
  return fetchBinary(url, timeoutMs);
}

/** 本地镜像是否在线：Chromium 栈打一次回环请求，**拿到任何 HTTP 响应（含 404）都算在线** */
async function probeLocalIconServer() {
  const url = `${imageSource.LOCAL_ICON_SERVER}/`;
  const timeoutMs = imageSource.LOCAL_PROBE_TIMEOUT_MS;
  if (app.isReady() && net && typeof net.fetch === 'function') {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      await net.fetch(url, { signal: controller.signal });
      return true;
    } catch (_) {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
  return new Promise((resolve) => {
    const req = require('http').get(url, (res) => { res.resume(); resolve(true); });
    req.on('error', () => resolve(false));
    req.setTimeout(timeoutMs, () => { req.destroy(); resolve(false); });
  });
}

const localIconProbe = imageSource.createLocalServerProbe({
  probe: probeLocalIconServer,
  log: (level, message) => (level === 'warn' ? console.warn(message) : console.log(message)),
});

/** CDN 上的图标地址（食物/物品等一直走这里） */
function getImageUrl(iconName) {
  const name = imageSource.normalizeIconName(iconName);
  if (!name) return null;
  return imageSource.cdnIconUrl(name);
}

ipcMain.handle('download-material-image', async (_event, iconName) => {
  try {
    if (!dbDir) throw new Error('数据库未初始化');
    const name = imageSource.normalizeIconName(iconName);
    if (!name) return { success: false, error: '无效的图标名称' };

    const imagesDir = getImagesDir(dbDir);
    // 如果已有同名图片（忽略扩展名），直接返回
    const existing = resolveImagePath(imagesDir, name);
    if (existing) {
      return { success: true, filename: path.basename(existing), existed: true };
    }

    // 技能/天赋图标才需要问本地镜像；镜像不在时直接走 CDN，不再逐个图标白跑一次本地请求
    const localAvailable = imageSource.isLocalFirstIcon(name) ? await localIconProbe.isAvailable() : false;
    const candidates = imageSource.candidateUrls(name, { localAvailable });

    const outcome = await imageSource.downloadIconFromSources(
      candidates,
      url => materialDownloadLimiter(() => downloadImage(url, name, 'png', { fetcher: fetchIconBinary })),
    );
    if (outcome.ok) {
      const result = outcome.result;
      return result.existed
        ? { success: true, filename: result.filename, existed: true }
        : { success: true, filename: result.filename };
    }

    const error = `图标下载失败（${outcome.failures.join('；')}）`;
    console.warn(`[download-material-image] ${name} ${error}`);
    return { success: false, error };
  } catch (e) {
    const error = imageSource.describeFetchError(e);
    console.error('[download-material-image] error:', error);
    return { success: false, error };
  }
});

// ── 下载祈愿 banner 图片（从任意 URL）──
ipcMain.handle('download-banner-image', async (_event, url, filename) => {
  try {
    if (!dbDir || !url || !filename) return { success: false, error: '参数不完整' };
    const imagesDir = getImagesDir(dbDir);
    
    // 如果已有同名图片（忽略扩展名），直接返回
    const existing = resolveImagePath(imagesDir, filename);
    if (existing) return { success: true, filename: path.basename(existing), existed: true };
    
    const destPath = path.join(imagesDir, filename);

    const imageData = await new Promise((resolve, reject) => {
      const proto = url.startsWith('https') ? require('https') : require('http');
      const req = proto.get(url, (res) => {
        if (res.statusCode !== 200) { reject(new Error(`HTTP ${res.statusCode}: ${url}`)); return; }
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve(Buffer.concat(chunks)));
      });
      req.on('error', reject);
      req.setTimeout(15000, () => { req.destroy(); reject(new Error(`Timeout: ${url}`)); });
    });

    fs.writeFileSync(destPath, imageData);
    clearImagePathCache();
    console.log('[download-banner-image] saved:', filename);
    return { success: true, filename };
  } catch (e) {
    console.error('[download-banner-image] error:', e.message);
    return { success: false, error: e.message };
  }
});

// ── 图片格式嗅探 ──
// nanoka 的素材实际是 webp，而老代码一律按调用方给的扩展名（多为 png）落盘，
// 于是盘上出现「.png 结尾的 webp 文件」。extname 不参与查找（resolveImagePath
// 只按 basename 匹配），所以显示不受影响，但文件本身是错的。
// 这里按内容魔数判定真实格式，扩展名不可信时以内容为准。
function sniffImageExt(buf) {
  if (!buf || buf.length < 12) return null;
  const ascii = (start, end) => buf.toString('ascii', start, end);
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (ascii(0, 3) === 'GIF') return 'gif';
  if (buf[0] === 0x42 && buf[1] === 0x4d) return 'bmp';
  const head = buf.toString('utf8', 0, Math.min(buf.length, 256)).trimStart().toLowerCase();
  if (head.startsWith('<?xml') || head.startsWith('<svg')) return 'svg';
  return null;
}

/** 从 URL / 调用方提示里取一个兜底扩展名 */
function fallbackImageExt(url, hint) {
  const clean = (v) => String(v || '').split('?')[0].split('#')[0].trim().toLowerCase();
  const h = clean(hint);
  if (h && /^[a-z0-9]{2,5}$/.test(h)) return h;
  const m = /\.([a-z0-9]{2,5})$/.exec(clean(url));
  return m ? m[1] : 'png';
}

/** 用 Node http/https 取一段二进制（跟随一层 3xx 重定向） */
function fetchBinary(url, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const proto = url.startsWith('https') ? require('https') : require('http');
    const req = proto.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        fetchBinary(next, timeoutMs).then(resolve, reject);
        return;
      }
      if (res.statusCode !== 200) { reject(new Error(`HTTP ${res.statusCode}: ${url}`)); return; }
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => { req.destroy(); reject(new Error(`Timeout: ${url}`)); });
  });
}

/**
 * 从指定 URL 下载图片到本地图包目录。
 *
 * 落盘扩展名以**内容**为准（webp/png/jpg/gif/bmp/svg），内容无法识别时才退回
 * 调用方给的 hint / URL 后缀 / png。文件已存在（忽略扩展名）时不重复下载。
 *
 * @param {object} [options]
 * @param {boolean} [options.force] 已有同名文件也重新下载
 * @param {string} [options.subdir] 新文件写入的子目录（force 覆盖时沿用旧文件目录）
 * @param {(url: string) => Promise<Buffer>} [options.fetcher] 取字节的函数，默认 fetchIconBinary
 *   （Chromium 栈优先，失败回落 Node）
 * @returns {Promise<{ok: boolean, filename: string|null, existed?: boolean, error?: string}>}
 */
async function downloadImage(url, iconName, ext = 'png', options = {}) {
  if (!dbDir || !url || !iconName) return { ok: false, filename: null, error: '参数不完整' };
  const imagesDir = getImagesDir(dbDir);
  const baseName = path.basename(String(iconName));
  const force = !!options.force;

  // 已有同名图片（忽略扩展名，所以能命中图包里历史遗留的 .png）
  const existing = resolveImagePath(imagesDir, baseName);
  if (existing && !force) {
    // 图包里可能同时存在 X.png 与 X.webp（历史遗留：早期版本把 webp 存成了 .png），
    // resolveImagePath 取体积最大的那个。这里**只读嗅探**、不擅自改名或删除：
    // 用户图包是共享资产，删掉"扩展名不对"的那份会连带丢掉更高分辨率的一份。
    // 新下载的图片才会按真实格式命名。
    const curExt = path.extname(existing).slice(1).toLowerCase();
    let realExt = null;
    try { realExt = sniffImageExt(fs.readFileSync(existing)); } catch (_) {}
    if (realExt && realExt !== curExt) {
      console.warn('[downloadImage] 扩展名与内容不符（保留原文件不动）:',
        path.basename(existing), '实际为', realExt);
      return { ok: true, filename: path.basename(existing), existed: true, extMismatch: realExt };
    }
    return { ok: true, filename: path.basename(existing), existed: true };
  }

  try {
    // 默认走 Chromium 栈优先（fetchIconBinary：同一网络里 Node https 会"收到一半字节
    // 后挂住"，Chromium 正常），调用方也可以注入自己的取图函数
    const fetcher = typeof options.fetcher === 'function' ? options.fetcher : fetchIconBinary;
    const imageData = await fetcher(url);
    const sniffedExt = sniffImageExt(imageData);
    // 200 但不是图片（代理/镜像站的 HTML 错误页、JSON 报错体）：宁可这次算失败，
    // 也不要把 HTML 存成 .png —— 同名文件以后会被当成"已下载"，永久坏图
    if (!sniffedExt && imageSource.looksLikeMarkup(imageData)) {
      throw new Error(`响应不是图片: ${url}`);
    }
    const realExt = sniffedExt || fallbackImageExt(url, ext);
    // force 覆盖时写回旧文件所在目录（通常是 Book/），新文件按调用方指定的子目录
    const targetDir = existing ? path.dirname(existing) : (options.subdir ? path.join(imagesDir, options.subdir) : imagesDir);
    fs.mkdirSync(targetDir, { recursive: true });
    const filename = `${baseName}.${realExt}`;
    const targetPath = path.join(targetDir, filename);
    fs.writeFileSync(targetPath, imageData);
    // 同一基名的旧扩展名文件（.png/.jpg/.webp）一并清掉，避免 resolveImagePath 取到旧图
    try {
      for (const file of fs.readdirSync(targetDir)) {
        if (file === filename) continue;
        if (path.basename(file, path.extname(file)) === baseName) {
          try { fs.unlinkSync(path.join(targetDir, file)); } catch (_) {}
        }
      }
    } catch (_) {}
    clearImagePathCache();
    // 主进程的 base64 内容缓存按绝对路径存，覆盖后必须让它失效，否则列表会读回旧图
    for (const key of [..._imageContentCache.keys()]) {
      if (path.basename(key, path.extname(key)) === baseName) _imageContentCache.delete(key);
    }
    console.log('[downloadImage] saved:', filename);
    return { ok: true, filename, existed: false, replaced: Boolean(existing) };
  } catch (e) {
    // AggregateError（Node 20 的 happy-eyeballs 连接被拒）message 是空串，
    // 直接用会把错误记成 "error: " —— 交给 describeFetchError 翻译成人话
    const error = imageSource.describeFetchError(e);
    console.error('[downloadImage] error:', url, error);
    return { ok: false, filename: null, error };
  }
}

// ── 祈愿爬虫：从 wiki.biligame.com 抓取往期祈愿数据 ──
ipcMain.handle('crawl-wishes', async () => {
  try {
    // ── 1. 获取 raw wiki 标记（~90KB，比 HTML 小很多）──
    const rawUrl = 'https://wiki.biligame.com/ys/index.php?title=%E5%BE%80%E6%9C%9F%E7%A5%88%E6%84%BF&action=raw';
    let raw;
    try {
      raw = await fetchText(rawUrl);
      console.log('[crawl-wishes] Raw markup fetched, size:', raw.length);
    } catch (e) {
      return { success: false, error: '获取 wiki 页面失败: ' + e.message };
    }

    // ── 2. 版本映射 ──
    const moonVersionMap = {};
    for (let i = 1; i <= 8; i++) {
      moonVersionMap[`月之${['', '一', '二', '三', '四', '五', '六', '七', '八'][i]}`] = `6.${i - 1}`;
    }
    const phaseMap = { '一': 1, '二': 2, '三': 3 };

    // ── 3. 按 section 切分并解析模板 ──
    const sectionRegex = /===\s*(月之[一二三四五六七八]·第[一二三]期|\d+\.\d+·第[一二三]期)\s*===/g;
    const sections = [];
    let lastIdx = 0, sm;
    while ((sm = sectionRegex.exec(raw)) !== null) {
      if (lastIdx > 0) sections[sections.length - 1].body = raw.slice(lastIdx, sm.index);
      sections.push({ header: sm[1], body: '' });
      lastIdx = sm.index + sm[0].length;
    }
    if (lastIdx > 0 && sections.length > 0) {
      sections[sections.length - 1].body = raw.slice(lastIdx);
    }

    const wishes = [];
    for (const section of sections) {
      if (!section.body) continue;
      
      let sectionVersion, sectionPhase;
      const hm = section.header.match(/^(月之[一二三四五六七八])·第([一二三])期$|^(\d+\.\d+)·第([一二三])期$/);
      if (!hm) continue;
      if (hm[1]) { sectionVersion = moonVersionMap[hm[1]]; sectionPhase = phaseMap[hm[2]] || 1; }
      else { sectionVersion = hm[3]; sectionPhase = phaseMap[hm[4]] || 1; }

      // 角色祈愿
      const charRegex = /\{\{祈愿\/角色活动祈愿\n([\s\S]*?)\}\}/g;
      let cm;
      while ((cm = charRegex.exec(section.body)) !== null) {
        const p = parseWikiParams(cm[1]);
        if (!p['5星角色']) continue;
        const vl = p['版本'] || '';
        let v = sectionVersion, ph = sectionPhase;
        const vm = vl.match(/(?:月之[一二三四五六七八]|(\d+\.\d+))(上半|下半)/);
        if (vm) { if (vm[1]) v = vm[1]; ph = vm[2] === '上半' ? 1 : 2; }
        let sd = '', ed = '';
        if (p['开始时间']) sd = normalizeDate(p['开始时间']);
        else if ((p['开始时间描述']||'').includes('版本更新后')) sd = '__VERSION_UPDATE__';
        if (p['结束时间']) ed = normalizeDate(p['结束时间']);
        wishes.push({
          version: v, phase: ph, banner_type: 'character-event',
          name_zh: p['名称'] || '',
          start_date: sd, end_date: ed, period: p['期数'] || '',
          five_star: (p['5星角色']||'').split('、').map(s=>s.trim()).filter(Boolean).map(n=>({name:n,element:''})),
          four_star: (p['4星角色']||'').split('、').map(s=>s.trim()).filter(Boolean).map(n=>({name:n,element:''})),
          banner_images: [],
        });
      }

      // 武器祈愿
      const weaponRegex = /\{\{祈愿\/武器活动祈愿\n([\s\S]*?)\}\}/g;
      let wm;
      while ((wm = weaponRegex.exec(section.body)) !== null) {
        const p = parseWikiParams(wm[1]);
        if (!p['5星武器']) continue;
        const vl = p['版本'] || '';
        let v = sectionVersion, ph = sectionPhase;
        const vm = vl.match(/(?:月之[一二三四五六七八]|(\d+\.\d+))(上半|下半)/);
        if (vm) { if (vm[1]) v = vm[1]; ph = vm[2] === '上半' ? 1 : 2; }
        let sd = '', ed = '';
        if (p['开始时间']) sd = normalizeDate(p['开始时间']);
        else if ((p['开始时间描述']||'').includes('版本更新后')) sd = '__VERSION_UPDATE__';
        if (p['结束时间']) ed = normalizeDate(p['结束时间']);
        wishes.push({
          version: v, phase: ph, banner_type: 'weapon-event',
          name_zh: '神铸赋形',
          start_date: sd, end_date: ed, period: p['期数'] || '',
          five_star: (p['5星武器']||'').split('、').map(s=>s.trim()).filter(Boolean).map(n=>({name:n,element:''})),
          four_star: (p['4星武器']||'').split('、').map(s=>s.trim()).filter(Boolean).map(n=>({name:n,element:''})),
          banner_images: [],
        });
      }
    }

    console.log('[crawl-wishes] Parsed', wishes.length, 'wishes from raw markup');

    // ── 4. 通过 MediaWiki API 获取图片 ──
    await new Promise(r => setTimeout(r, 600));
    const imageFileNames = [];
    for (let wi = 0; wi < wishes.length; wi++) {
      const w = wishes[wi];
      if (!w.period) continue;
      const isW = w.banner_type === 'weapon-event';
      imageFileNames.push({ fileName: isW ? `祈愿${w.period}期武器.png` : `祈愿${w.period}期.png`, wishIndex: wi });
    }
    const uniqueFiles = [...new Set(imageFileNames.map(f => f.fileName))];
    const imageUrlMap = {};
    
    const BATCH = 8;
    for (let bi = 0; bi < uniqueFiles.length; bi += BATCH) {
      const batch = uniqueFiles.slice(bi, bi + BATCH);
      const titles = batch.map(f => `File:${f}`).join('|');
      // Encode each title individually, keep | as separator
      const encodedTitles = batch.map(f => encodeURIComponent(`File:${f}`)).join('|');
      const apiUrl = `https://wiki.biligame.com/ys/api.php?action=query&titles=${encodedTitles}&prop=imageinfo&iiprop=url&format=json`;
      try {
        const res = await fetchJson(apiUrl);
        let batchCount = 0;
        for (const page of Object.values(res?.query?.pages || {})) {
          const fn = (page.title||'').replace(/^(File|文件):/, '');
          const url = page.imageinfo?.[0]?.url;
          if (fn && url) { imageUrlMap[fn] = url; batchCount++; }
        }
        console.log('[crawl-wishes] API batch', bi/BATCH+1, '/', Math.ceil(uniqueFiles.length/BATCH), '- got', batchCount, 'images');
      } catch (e) {
        console.error('[crawl-wishes] API batch', bi/BATCH+1, 'failed:', e.message);
      }
      if (bi + BATCH < uniqueFiles.length) await new Promise(r => setTimeout(r, 1000));
    }
    
    for (const { fileName, wishIndex } of imageFileNames) {
      const url = imageUrlMap[fileName];
      if (url) {
        const ext = (url.match(/\.(\w+)(?:\?|$)/)||[,'png'])[1].toLowerCase();
        wishes[wishIndex].banner_images = [{ url, filename: `_temp.${ext}` }];
      }
    }

    // ── 5. 重命名 ──
    const swMap = {};
    for (const w of wishes) {
      const k = `${w.version}|${w.phase}`;
      if (!swMap[k]) swMap[k] = { c: [], w: null };
      if (w.banner_type === 'character-event') swMap[k].c.push(w);
      else swMap[k].w = w;
    }
    let imageCount = 0;
    for (const [k, sw] of Object.entries(swMap)) {
      const v = sw.c[0]?.version || sw.w?.version || '';
      const p = String(sw.c[0]?.phase || sw.w?.phase || 1).padStart(2, '0');
      for (let i = 0; i < sw.c.length; i++) {
        if (sw.c[i].banner_images?.[0]) {
          const ext = sw.c[i].banner_images[0].filename.replace('_temp.', '');
          sw.c[i].banner_images[0].filename = `Gacha_${v}_${p}_${String(i+1).padStart(2,'0')}.${ext}`;
          imageCount++;
        }
      }
      if (sw.w?.banner_images?.[0]) {
        const ext = sw.w.banner_images[0].filename.replace('_temp.', '');
        sw.w.banner_images[0].filename = `Gacha_Weapon_${v}_${p}_01.${ext}`;
        imageCount++;
      }
    }

    console.log('[crawl-wishes] Done:', wishes.length, 'wishes,', imageCount, 'images');
    return { success: true, data: wishes, imageCount };
  } catch (e) {
    console.error('[crawl-wishes] error:', e);
    return { success: false, error: e.message };
  }
});

// ── 祈愿图片修复：仅获取期数对应的图片 URL ──
ipcMain.handle('crawl-wish-images', async (_event, periods) => {
  try {
    const uniqueFiles = [...new Set(periods.map(p => `File:${p}`))];
    const imageUrlMap = {};
    const BATCH = 8;
    for (let bi = 0; bi < uniqueFiles.length; bi += BATCH) {
      const batch = uniqueFiles.slice(bi, bi + BATCH);
      const encodedTitles = batch.map(f => encodeURIComponent(f)).join('|');
      const apiUrl = `https://wiki.biligame.com/ys/api.php?action=query&titles=${encodedTitles}&prop=imageinfo&iiprop=url&format=json`;
      try {
        const res = await fetchJson(apiUrl);
        for (const page of Object.values(res?.query?.pages || {})) {
          const fn = (page.title||'').replace(/^(File|文件):/, '');
          const url = page.imageinfo?.[0]?.url;
          if (fn && url) imageUrlMap[fn] = url;
        }
      } catch (e) {
        console.error('[crawl-wish-images] batch failed:', e.message);
      }
      if (bi + BATCH < uniqueFiles.length) await new Promise(r => setTimeout(r, 800));
    }
    return { success: true, images: imageUrlMap };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── 解析 HTML 文本中的单个祈愿条目 ──
function parseBannerEntry(lines, startIdx, type, sectionVersion, sectionPhase) {
  try {
    let fiveStarNames = [], fourStarNames = [];
    let timeStr = '', versionLabel = '', nameZh = '';

    const fiveLine = lines[startIdx];
    const nextLine = startIdx + 1 < lines.length ? lines[startIdx + 1] : '';

    if (type === 'character') {
      let fiveText = fiveLine.replace(/^5星角色\s*/, '');
      if (!fiveText && /^「/.test(nextLine)) fiveText = nextLine;
      fiveStarNames = parseItemNames(fiveText, 'character');
    } else {
      let fiveText = fiveLine.replace(/^5星武器\s*/, '');
      if (!fiveText && /^「/.test(nextLine)) fiveText = nextLine;
      fiveStarNames = parseItemNames(fiveText, 'weapon');
    }

    for (let i = startIdx + 1; i < Math.min(lines.length, startIdx + 20); i++) {
      const line = lines[i], nextL = i + 1 < lines.length ? lines[i + 1] : '';
      if (/^4星角色/.test(line)) {
        let t = line.replace(/^4星角色\s*/, '');
        if (!t && /^「/.test(nextL)) { t = nextL; i++; }
        if (type === 'character') fourStarNames = parseItemNames(t, 'character');
      } else if (/^4星武器/.test(line)) {
        let t = line.replace(/^4星武器\s*/, '');
        if (!t && /^「/.test(nextL)) { t = nextL; i++; }
        if (type === 'weapon') fourStarNames = parseItemNames(t, 'weapon');
      } else if (/^时间/.test(line)) {
        let t = line.replace(/^时间\s*/, '');
        if (!t && nextL && /\d/.test(nextL)) { t = nextL; i++; }
        timeStr = t;
      } else if (/^版本/.test(line)) {
        let v = line.replace(/^版本\s*/, '');
        if (!v && nextL) { v = nextL; i++; }
        versionLabel = v;
        break;
      }
    }

    let version = sectionVersion, phase = sectionPhase;
    if (versionLabel) {
      const vpMatch = versionLabel.match(/^(\d+\.\d+)(上半|下半|中)/);
      if (vpMatch) {
        version = vpMatch[1];
        phase = vpMatch[2] === '上半' ? 1 : vpMatch[2] === '下半' ? 2 : 2;
      }
    }

    let startDate = '', endDate = '';
    if (timeStr) {
      const fullMatch = timeStr.match(/(\d{4}\/\d{2}\/\d{2}[^\s~]*)\s*~\s*(\d{4}\/\d{2}\/\d{2}[^\s]*)/);
      if (fullMatch) {
        startDate = normalizeDate(fullMatch[1]); endDate = normalizeDate(fullMatch[2]);
      } else {
        const updateMatch = timeStr.match(/(\d+\.\d+)版本更新后\s*~\s*(\d{4}\/\d{2}\/\d{2}[^\s]*)/);
        if (updateMatch) {
          startDate = `__VERSION_UPDATE__`; endDate = normalizeDate(updateMatch[2]);
        }
      }
    }

    const bannerType = type === 'character' ? 'character-event' : 'weapon-event';
    return {
      version, phase, banner_type,
      name_zh: nameZh || (bannerType === 'weapon-event' ? '神铸赋形' : ''),
      start_date: startDate, end_date: endDate,
      five_star: fiveStarNames, four_star: fourStarNames,
      banner_images: [],
    };
  } catch (e) { return null; }
}

// ── 解析物品名称列表 ──
function parseItemNames(text, type) {
  if (!text) return [];
  const names = [];
  let inner = text.trim();
  if (inner.startsWith('「')) inner = inner.slice(1);
  if (inner.endsWith('」')) inner = inner.slice(0, -1);
  const parts = inner.split('」「');
  for (const fullName of parts) {
    if (!fullName) continue;
    let itemName = '', element = '';
    if (type === 'character') {
      const parenMatch = fullName.match(/\((.+?)\)$/);
      if (parenMatch) element = parenMatch[1];
      const withoutElement = fullName.replace(/\(.+?\)$/, '');
      const dotParts = withoutElement.split('·');
      itemName = dotParts[dotParts.length - 1].trim().replace(/[「」]/g, '');
    } else {
      const dotParts = fullName.split('·');
      itemName = (dotParts.length > 1 ? dotParts[dotParts.length - 1] : fullName).trim().replace(/[「」]/g, '');
    }
    if (itemName) names.push({ name: itemName, element });
  }
  return names;
}

// ── 解析 wiki 模板参数（保留，用于可能的回退）──
function parseWikiParams(text) {
  const params = {};
  const lines = text.split('\n');
  for (const line of lines) {
    const m = line.match(/^\|(.+?)=(.*)/);
    if (m) {
      params[m[1].trim()] = m[2].trim();
    }
  }
  return params;
}

// ── 标准化日期格式 ──
function normalizeDate(str) {
  if (!str) return '';
  str = str.trim();
  const dateMatch = str.match(/^(\d{4}\/\d{2}\/\d{2})/);
  if (dateMatch) {
    return dateMatch[1].replace(/\//g, '-');
  }
  return str;
}

// ── 导出种子数据：从当前 db 更新 seed.sql ──
ipcMain.handle('export-seed', async (_event, newVersion) => {

  try {
    if (!dbDir || !db) throw new Error('数据库未初始化');
    dbSave(); // 确保最新数据写入磁盘

    function esc(v) {
      if (v === null || v === undefined) return 'NULL';
      if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
      return `'${String(v).replace(/'/g, "''")}'`;
    }

    function tableToInsert(tableName) {
      let dataResult;
      try {
        dataResult = db.exec(`SELECT * FROM "${tableName}" ORDER BY id`);
      } catch (_) {
        dataResult = db.exec(`SELECT * FROM "${tableName}"`);
      }
      if (!dataResult || !dataResult.length) return null;
      const { columns, values: rows } = dataResult[0];
      if (!rows.length) return null;

      // 过滤掉已废弃的 image 列（version_meta 现已使用 images 列）
      let exportColumns = columns;
      let filteredRows = rows;
      if (tableName === 'version_meta') {
        const imageIdx = columns.indexOf('image');
        if (imageIdx >= 0) {
          exportColumns = columns.filter((_, i) => i !== imageIdx);
          filteredRows = rows.map(row => row.filter((_, i) => i !== imageIdx));
        }
      }

      // 过滤孤儿引用
      if (tableName === 'wish_banner_items') {
        const bannerResult = db.exec('SELECT id FROM wish_banners');
        const validBannerIds = new Set(bannerResult[0]?.values.map(r => r[0]) || []);
        const bannerIdIdx = columns.indexOf('banner_id');
        if (bannerIdIdx >= 0 && validBannerIds.size > 0) {
          filteredRows = filteredRows.filter(row => validBannerIds.has(row[bannerIdIdx]));
        }
      }
      // 过滤 settings 表中属于用户配置的键（不应进入 seed）
      if (tableName === 'settings') {
        const SETTINGS_EXCLUDE = new Set(['dev_mode', 'default_view_mode', 'theme']);
        const keyIdx = columns.indexOf('key');
        if (keyIdx >= 0) {
          const before = filteredRows.length;
          filteredRows = filteredRows.filter(row => !SETTINGS_EXCLUDE.has(row[keyIdx]));
          if (filteredRows.length < before) {
            console.log(`[export-seed] settings: 过滤 ${before - filteredRows.length} 条用户配置键`);
          }
        }
      }
      // map_marker_placements：只导出开发者放置的标点（created_by_dev=1），用户放置的标点在 user.db 中
      if (tableName === 'map_marker_placements') {
        const devIdx = columns.indexOf('created_by_dev');
        if (devIdx >= 0) {
          const before = filteredRows.length;
          filteredRows = filteredRows.filter(row => row[devIdx] === 1);
          if (filteredRows.length < before) {
            console.log(`[export-seed] map_marker_placements: 过滤 ${before - filteredRows.length} 条用户放置标点`);
          }
        }
      }
      // map_maps：按 sort_order 排序并重新赋值为连续值，确保导出的 seed 排序唯一
      if (tableName === 'map_maps') {
        const sortIdx = columns.indexOf('sort_order');
        if (sortIdx >= 0) {
          filteredRows = filteredRows
            .sort((a, b) => (a[sortIdx] ?? 0) - (b[sortIdx] ?? 0))
            .map((row, i) => {
              const newRow = [...row];
              newRow[sortIdx] = i;
              return newRow;
            });
        }
      }
      if (!filteredRows.length) return null;

      const colNames = exportColumns.map(c => `"${c}"`).join(', ');
      const lines = filteredRows.map(row => `  (${row.map(v => esc(v)).join(', ')})`);
      return {
        sql: `INSERT INTO "${tableName}" (${colNames}) VALUES\n${lines.join(',\n')};\n\n`,
        count: filteredRows.length,
      };
    }

    const tableResult = db.exec(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name != 'image_cache' ORDER BY name"
    );
    if (!tableResult.length) return { success: false, error: '无数据表' };
    const tables = tableResult[0].values.map(r => r[0]);

    const USER_TABLES = new Set([
      '_user_delta', 'betamemo_tasks', 'northlandbank_records',
      'genshin_accounts', 'gacha_archives', 'gacha_items', '_app_identity',
    ]);
    const filteredTables = tables.filter(t => !USER_TABLES.has(t));

    const tablePriority = {
      elements:1, weapon_types:1, regions:1, enemies:1, settings:1,
      materials:2, characters:2, weapons:2, artifacts:2, wishes:2,
      challenges:2, game_data:2, element_reactions:2,
      character_talents:3, character_constellations:3, character_outfits:3,
      character_stories:3, character_ascension_materials:3, character_talent_materials:3,
      character_related_effects:3,
      weapon_ascension_materials:3, wish_banners:3,
      foods:3, food_variants:4, food_materials:4,
      books:3, book_volumes:4,
      spiral_abyss_floors:3, imaginarium_theater_seasons:3, perilous_trail_bosses:3,
      wish_banner_items:4, talent_levels:4,
      wish_rate_ups:4, version_tags:4, version_additions:4, version_meta:4,
      map_maps:5, map_markers:5,
      websites:5, related_links:5,
      tcg_cards:6, tcg_card_skills:6, tcg_decks:6,
    };
    const sortedTables = [...filteredTables].sort((a, b) =>
      (tablePriority[a] || 99) - (tablePriority[b] || 99) || a.localeCompare(b)
    );

    const dateStr = beijingDateStr();
    const version = newVersion || DATA_VERSION;
    let out = `-- ============================================================================\n`;
    out += `-- 银月终端数据库 - 种子数据（导出于 ${dateStr}）\n`;
    out += `-- 数据版本: ${version}\n`;
    out += `-- 来源: ${getDbPath(dbDir)}\n`;
    out += `-- 不含 image_cache 表数据\n`;
    out += `-- ============================================================================\n\n`;

    let total = 0, tableCount = 0;
    for (const table of sortedTables) {
      const r = tableToInsert(table);
      if (r && r.count > 0) {
        out += `-- ----------------------------------------------------------------------------\n`;
        out += `-- ${table}\n`;
        out += `-- ----------------------------------------------------------------------------\n`;
        out += r.sql;
        total += r.count;
        tableCount++;
      }
    }

    // 写入 seed.sql（asarUnpack 解出路径；asar 内只读不可写）
    const searchDirs = [
      path.join(process.resourcesPath || '', 'app.asar.unpacked', 'electron'),
      path.join(__dirname, '..', 'electron'),
      path.join(__dirname),
    ];
    let outputDir = null;
    for (const d of searchDirs) {
      if (fs.existsSync(path.join(d, 'schema.sql'))) { outputDir = d; break; }
    }
    if (!outputDir) {
      outputDir = path.join(__dirname);
    }
    const outputPath = path.join(outputDir, 'seed.sql');
    fs.writeFileSync(outputPath, out, 'utf-8');

    // 清理旧的分片文件
    for (let i = 1; i <= 5; i++) {
      const partPath = path.join(outputDir, `seed_part${i}.sql`);
      if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
    }

    return { success: true, output: `导出完成\n表数: ${tableCount}, 记录: ${total}, 文件: ${outputPath}` };
  } catch (e) {
    console.error('[export-seed] error:', e);
    return { success: false, error: e.message };
  }
});

// ── 清理未被引用的图片 ──
ipcMain.handle('clean-unused-images', () => {
  try {
    if (!dbDir || !db) throw new Error('数据库未初始化');
    const imagesDir = getImagesDir(dbDir);
    if (!fs.existsSync(imagesDir)) {
      return { success: true, deleted: 0, message: '图片文件夹不存在' };
    }
    
    // 辅助：从存储的图片名提取基名（去除扩展名）
    const toBase = (name) => {
      if (!name) return '';
      const ext = path.extname(name);
      return ext ? path.basename(name, ext) : name;
    };
    
    // 获取数据库中被引用的所有图片文件名 → 转为基名集合
    const referenced = new Set();
    const tables = [
      { table: 'characters', cols: ['splash_art', 'card_art', 'namecard_art', 'dish_image'] },
      { table: 'weapons', cols: ['image', 'simple_art'] },
      { table: 'artifacts', cols: ['image', 'flower_image', 'plume_image', 'sands_image', 'goblet_image', 'circlet_image'] },
      { table: 'materials', cols: ['image'] },
      { table: 'books', cols: ['image'] },
      { table: 'character_outfits', cols: ['image', 'avatar_image'] },
      { table: 'character_talents', cols: ['icon'] },
      { table: 'character_constellations', cols: ['icon'] },
      { table: 'elements', cols: ['icon'] },
      { table: 'weapon_types', cols: ['icon'] },
      { table: 'regions', cols: ['icon'] },
      { table: 'enemies', cols: ['image'] },
      { table: 'element_reactions', cols: ['icon'] },
      { table: 'wishes', cols: ['banner_image'] },
      { table: 'wish_banners', cols: ['banner_image'] },
      { table: 'perilous_trail_bosses', cols: ['boss_image'] },
    ];
    
    for (const { table, cols } of tables) {
      for (const col of cols) {
        try {
          const rows = dbAll(`SELECT DISTINCT ${col} FROM ${table} WHERE ${col} IS NOT NULL AND ${col} != ''`, []);
          for (const row of rows) {
            const val = row[col];
            if (val) referenced.add(toBase(val));
          }
        } catch (_) { /* table or column may not exist */ }
      }
    }
    
    // 也检查 gallery_images 和 images JSON 字段
    try {
      const galleryTables = ['characters', 'weapons'];
      for (const table of galleryTables) {
        try {
          const rows = dbAll(`SELECT gallery_images FROM ${table} WHERE gallery_images IS NOT NULL AND gallery_images != ''`, []);
          for (const row of rows) {
            try {
              const arr = JSON.parse(row.gallery_images);
              if (Array.isArray(arr)) {
                for (const item of arr) {
                  if (item.filename) referenced.add(toBase(item.filename));
                }
              }
            } catch (_) {}
          }
        } catch (_) {}
      }
      // game_data.images
      try {
        const rows = dbAll(`SELECT images FROM game_data WHERE images IS NOT NULL AND images != ''`, []);
        for (const row of rows) {
          try {
            const arr = JSON.parse(row.images);
            if (Array.isArray(arr)) {
              for (const item of arr) {
                if (typeof item === 'string') referenced.add(toBase(item));
              }
            }
          } catch (_) {}
        }
      } catch (_) {}
    } catch (_) {}
    
    // 递归列出图片文件夹中所有文件
    let totalFiles = 0;
    let deleted = 0;
    const emptyDirs = [];
    
    function walkAndClean(dir) {
      try {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        let hasFiles = false;
        for (const entry of entries) {
          const fullPath = path.join(dir, entry.name);
          if (entry.isSymbolicLink()) continue;
          if (entry.isDirectory()) {
            const subHasFiles = walkAndClean(fullPath);
            if (!subHasFiles) emptyDirs.push(fullPath);
            else hasFiles = true;
          } else if (entry.isFile()) {
            totalFiles++;
            hasFiles = true;
            const ext = path.extname(entry.name);
            const base = path.basename(entry.name, ext);
            if (!referenced.has(base)) {
              try {
                fs.unlinkSync(fullPath);
                deleted++;
              } catch (_) {}
            }
          }
        }
        return hasFiles;
      } catch (_) { return false; }
    }

    walkAndClean(imagesDir);

    // 清理空子目录（倒序删除，从深到浅）
    for (const d of emptyDirs.reverse()) {
      try { if (fs.readdirSync(d).length === 0) fs.rmdirSync(d); } catch (_) {}
    }

    clearImagePathCache();

    return { success: true, deleted, total: totalFiles, message: `扫描 ${totalFiles} 个文件，删除 ${deleted} 个未被引用的图片` };
  } catch (e) {
    console.error('[clean-unused-images] error:', e.message);
    return { success: false, error: e.message };
  }
});
ipcMain.handle('get-user-config', () => {
  try {
    const config = _getUserConfigCache();
    return { success: true, config };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// user.json 内存缓存 + 合并写入（避免频繁 I/O 触发外部工具保存冲突）
let _userConfigCache = null
function _getUserConfigCache() {
  if (!_userConfigCache) _userConfigCache = loadUserConfig()
  return _userConfigCache
}

ipcMain.handle('set-user-config', (_event, key, value) => {
  try {
    const config = _getUserConfigCache()
    config[key] = value
    _userConfigCache = config
    saveUserConfig(config)
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── Beta备忘录：从 user.db 读写任务数据 ──
ipcMain.handle('betamemo-load-tasks', () => {  try {
    if (!userDb) return [];
    const result = userDb.exec("SELECT id, data_json FROM betamemo_tasks ORDER BY updated_at DESC");
    if (!result.length || !result[0].values) return [];
    return result[0].values.map(row => {
      try { return JSON.parse(row[1]); } catch { return null; }
    }).filter(Boolean);
  } catch (e) {
    console.error('[betamemo-load-tasks] error:', e.message);
    return [];
  }
});

ipcMain.handle('betamemo-save-tasks', (_event, tasks) => {
  try {
    if (!userDb) throw new Error('userDb not open');
    if (!Array.isArray(tasks)) throw new Error('tasks must be an array');
    // 事务：先删后插，保证原子性
    userDb.exec("DELETE FROM betamemo_tasks");
    const stmt = userDb.prepare(
      "INSERT OR REPLACE INTO betamemo_tasks (id, data_json, updated_at) VALUES (?, ?, datetime('now','localtime'))"
    );
    for (const task of tasks) {
      stmt.bind([task.id, JSON.stringify(task)]);
      stmt.step();
      stmt.reset();
    }
    stmt.free();
    userDbSave();
    return { success: true };
  } catch (e) {
    console.error('[betamemo-save-tasks] error:', e.message);
    return { success: false, error: e.message };
  }
});

// 从 user.json 迁移旧 BetaMemo 数据到 user.db
ipcMain.handle('betamemo-migrate-from-json', () => {
  try {
    const config = _getUserConfigCache();
    const oldTasks = config?.betamemo_tasks;
    if (!oldTasks || oldTasks.length === 0) return { migrated: 0 };
    // 确保 userDb 可用（若之前被删除则重新创建）
    const udb = userDb || ensureUserDb();
    if (!udb) {
      console.log('[betamemo-migrate] cannot open userDb, skip');
      return { migrated: 0 };
    }
    // 检查是否已有数据（避免重复迁移覆盖）
    const existing = udb.exec("SELECT COUNT(*) as cnt FROM betamemo_tasks");
    const cnt = existing[0]?.values?.[0]?.[0] || 0;
    if (cnt > 0) {
      console.log('[betamemo-migrate] user.db already has', cnt, 'tasks, skip migration');
      return { migrated: 0, skipped: cnt };
    }
    // 写入 user.db
    udb.exec("DELETE FROM betamemo_tasks");
    const stmt = udb.prepare(
      "INSERT INTO betamemo_tasks (id, data_json, created_at, updated_at) VALUES (?, ?, datetime('now','localtime'), datetime('now','localtime'))"
    );
    for (const task of oldTasks) {
      stmt.bind([task.id, JSON.stringify(task)]);
      stmt.step();
      stmt.reset();
    }
    stmt.free();
    userDbSave();
    // 迁移完成，清除 user.json 中的旧数据（避免后续 init 时重复迁移混乱）
    delete config.betamemo_tasks;
    saveUserConfig(config);
    console.log('[betamemo-migrate] migrated', oldTasks.length, 'tasks from user.json to user.db');
    return { migrated: oldTasks.length };
  } catch (e) {
    console.error('[betamemo-migrate] error:', e.message);
    return { migrated: 0, error: e.message };
  }
});

// ── 北国银行 IPC ──

ipcMain.handle('northlandbank-load-records', () => {
  try {
    if (!userDb) return [];
    const result = userDb.exec("SELECT id, data_json FROM northlandbank_records ORDER BY updated_at DESC");
    if (!result.length || !result[0].values) return [];
    return result[0].values.map(row => {
      try { return JSON.parse(row[1]); } catch { return null; }
    }).filter(Boolean);
  } catch (e) {
    console.error('[northlandbank-load-records] error:', e.message);
    return [];
  }
});

ipcMain.handle('northlandbank-save-records', (_event, records) => {
  try {
    if (!userDb) throw new Error('userDb not open');
    if (!Array.isArray(records)) throw new Error('records must be an array');
    userDb.exec("DELETE FROM northlandbank_records");
    const stmt = userDb.prepare(
      "INSERT OR REPLACE INTO northlandbank_records (id, data_json, updated_at) VALUES (?, ?, datetime('now','localtime'))"
    );
    for (const rec of records) {
      stmt.bind([rec.id, JSON.stringify(rec)]);
      stmt.step();
      stmt.reset();
    }
    stmt.free();
    userDbSave();
    return { success: true };
  } catch (e) {
    console.error('[northlandbank-save-records] error:', e.message);
    return { success: false, error: e.message };
  }
});

// 从 user.json 迁移北国银行数据到 user.db
ipcMain.handle('northlandbank-migrate-from-json', () => {
  try {
    const config = _getUserConfigCache();
    const oldRecords = config?.northlandbank_records;
    if (!oldRecords || oldRecords.length === 0) return { migrated: 0 };
    const udb = userDb || ensureUserDb();
    if (!udb) {
      console.log('[northlandbank-migrate] cannot open userDb, skip');
      return { migrated: 0 };
    }
    const existing = udb.exec("SELECT COUNT(*) as cnt FROM northlandbank_records");
    const cnt = existing[0]?.values?.[0]?.[0] || 0;
    if (cnt > 0) {
      console.log('[northlandbank-migrate] user.db already has', cnt, 'records, skip migration');
      return { migrated: 0, skipped: cnt };
    }
    udb.exec("DELETE FROM northlandbank_records");
    const stmt = udb.prepare(
      "INSERT INTO northlandbank_records (id, data_json, created_at, updated_at) VALUES (?, ?, datetime('now','localtime'), datetime('now','localtime'))"
    );
    for (const rec of oldRecords) {
      stmt.bind([rec.id, JSON.stringify(rec)]);
      stmt.step();
      stmt.reset();
    }
    stmt.free();
    userDbSave();
    delete config.northlandbank_records;
    saveUserConfig(config);
    console.log('[northlandbank-migrate] migrated', oldRecords.length, 'records from user.json to user.db');
    return { migrated: oldRecords.length };
  } catch (e) {
    console.error('[northlandbank-migrate] error:', e.message);
    return { migrated: 0, error: e.message };
  }
});

// ── 祈愿分析：卡池组合方案 IPC ──

ipcMain.handle('wishanalysis-load-plans', () => {
  try {
    if (!userDb) return [];
    const result = userDb.exec("SELECT id, data_json FROM wish_analysis_plans ORDER BY updated_at DESC");
    if (!result.length || !result[0].values) return [];
    return result[0].values.map(row => {
      try { return JSON.parse(row[1]); } catch { return null; }
    }).filter(Boolean);
  } catch (e) {
    console.error('[wishanalysis-load-plans] error:', e.message);
    return [];
  }
});

ipcMain.handle('wishanalysis-save-plans', (_event, plans) => {
  try {
    if (!userDb) throw new Error('userDb not open');
    if (!Array.isArray(plans)) throw new Error('plans must be an array');
    userDb.exec("DELETE FROM wish_analysis_plans");
    const stmt = userDb.prepare(
      "INSERT OR REPLACE INTO wish_analysis_plans (id, data_json, updated_at) VALUES (?, ?, datetime('now','localtime'))"
    );
    for (const plan of plans) {
      stmt.bind([plan.id, JSON.stringify(plan)]);
      stmt.step();
      stmt.reset();
    }
    stmt.free();
    userDbSave();
    return { success: true };
  } catch (e) {
    console.error('[wishanalysis-save-plans] error:', e.message);
    return { success: false, error: e.message };
  }
});

// ── 希穆兰卡（祈愿模拟器）：多存档 IPC ──
// 存档语义：一个存档 = 一份「祈愿方案 + 剩余资源 + 抽取历史 + 保底状态」的快照。
// 「继续进度」按用户约定走另存为（新 id），因此这里只提供整体读写，不做覆盖式合并。

ipcMain.handle('wishsim-list-archives', () => {
  try {
    if (!userDb) return { success: true, archives: [] };
    const res = userDb.exec(
      "SELECT id, name, updated_at, created_at, LENGTH(data_json) FROM wish_sim_archives ORDER BY updated_at DESC"
    );
    const archives = (res[0]?.values || []).map(([id, name, updatedAt, createdAt, size]) => ({
      id, name, updatedAt, createdAt, size,
    }));
    return { success: true, archives };
  } catch (e) {
    console.error('[wishsim-list-archives] error:', e.message);
    return { success: false, archives: [], error: e.message };
  }
});

ipcMain.handle('wishsim-load-archive', (_e, id) => {
  try {
    if (!userDb) throw new Error('userDb not open');
    const stmt = userDb.prepare("SELECT id, name, data_json, created_at, updated_at FROM wish_sim_archives WHERE id = ?");
    stmt.bind([String(id)]);
    let row = null;
    if (stmt.step()) row = stmt.getAsObject();
    stmt.free();
    if (!row) return { success: false, error: '存档不存在' };
    let data = null;
    try { data = decodeWishSimArchive(row.data_json); } catch (err) { return { success: false, error: '存档内容损坏：' + err.message }; }
    return { success: true, archive: { id: row.id, name: row.name, createdAt: row.created_at, updatedAt: row.updated_at, data } };
  } catch (e) {
    console.error('[wishsim-load-archive] error:', e.message);
    return { success: false, error: e.message };
  }
});

// 存档体积优化：data_json 以 gzip 存为 BLOB。
// 从祈愿捕捉站导入的四五千条历史记录里，绝大部分字段是常量或可由 itemId 现推，
// 前端已先做瘦身（见 wishSimData.slimArchiveRecords），这里再压一层：
// 2.7 MB → 约 0.6 MB（瘦身）→ 约 60 KB（gzip）。旧存档是纯文本，读取时按魔数兼容。
const WISH_SIM_GZIP_MAGIC = [0x1f, 0x8b];
function encodeWishSimArchive(data) {
  const json = JSON.stringify(data ?? null);
  return zlib.gzipSync(Buffer.from(json, 'utf-8'), { level: 9 });
}
function decodeWishSimArchive(raw) {
  if (raw == null) return null;
  if (typeof raw === 'string') return JSON.parse(raw);          // 旧存档：明文 JSON
  const buf = Buffer.from(raw);
  if (buf.length >= 2 && buf[0] === WISH_SIM_GZIP_MAGIC[0] && buf[1] === WISH_SIM_GZIP_MAGIC[1]) {
    return JSON.parse(zlib.gunzipSync(buf).toString('utf-8'));
  }
  return JSON.parse(buf.toString('utf-8'));
}

ipcMain.handle('wishsim-save-archive', (_e, archive) => {
  try {
    if (!userDb) throw new Error('userDb not open');
    if (!archive || !archive.id) throw new Error('archive.id required');
    const stmt = userDb.prepare(
      "INSERT INTO wish_sim_archives (id, name, data_json) VALUES (?, ?, ?) " +
      "ON CONFLICT(id) DO UPDATE SET name = excluded.name, data_json = excluded.data_json, updated_at = datetime('now','localtime')"
    );
    const blob = encodeWishSimArchive(archive.data);
    stmt.bind([String(archive.id), String(archive.name || '未命名存档'), blob]);
    stmt.step();
    stmt.free();
    userDbSave();
    console.log(`[wishsim-save-archive] dbDir=${dbDir} bytes=${blob.length}`);
    return { success: true, bytes: blob.length };
  } catch (e) {
    console.error('[wishsim-save-archive] error:', e.message);
    return { success: false, error: e.message };
  }
});

ipcMain.handle('wishsim-delete-archive', (_e, id) => {
  try {
    if (!userDb) throw new Error('userDb not open');
    const stmt = userDb.prepare("DELETE FROM wish_sim_archives WHERE id = ?");
    stmt.bind([String(id)]);
    stmt.step();
    stmt.free();
    userDbSave();
    return { success: true };
  } catch (e) {
    console.error('[wishsim-delete-archive] error:', e.message);
    return { success: false, error: e.message };
  }
});

ipcMain.handle('wishsim-rename-archive', (_e, id, name) => {
  try {
    if (!userDb) throw new Error('userDb not open');
    const stmt = userDb.prepare(
      "UPDATE wish_sim_archives SET name = ?, updated_at = datetime('now','localtime') WHERE id = ?"
    );
    stmt.bind([String(name || '未命名存档'), String(id)]);
    stmt.step();
    stmt.free();
    userDbSave();
    return { success: true };
  } catch (e) {
    console.error('[wishsim-rename-archive] error:', e.message);
    return { success: false, error: e.message };
  }
});

// ── 神区话鉴：存档 + 自定义物品全局库 IPC ──
// 与其它小程序一致，数据落在 user.db；图片文件由 import-user-image / import-user-image-file
// 复制到 user_images，这里只保存文件名。
const SHENQU_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS shenqu_archives (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '未命名话鉴',
    data_json TEXT NOT NULL,
    cover_json TEXT,
    created_at TEXT DEFAULT (datetime('now','localtime')),
    updated_at TEXT DEFAULT (datetime('now','localtime'))
  )`,
  `CREATE TABLE IF NOT EXISTS shenqu_custom_items (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    image TEXT,
    created_at TEXT DEFAULT (datetime('now','localtime')),
    updated_at TEXT DEFAULT (datetime('now','localtime'))
  )`,
]

function shenquDb() {
  const udb = userDb || ensureUserDb()
  if (!udb) throw new Error('用户数据库不可用（数据库路径尚未设置）')
  // 兼容：旧 user.db 可能是在本功能加入之前创建的；这里再兜一次建表
  for (const sql of SHENQU_SCHEMA) {
    try { udb.exec(sql) } catch (_) {}
  }
  return udb
}

function parseShenquCover(raw) {
  if (!raw) return null
  try {
    const value = JSON.parse(raw)
    return value && typeof value === 'object' ? value : null
  } catch (_) { return null }
}

ipcMain.handle('shenqu-list-archives', () => {
  try {
    // 只读：没有 user.db 时返回空列表，不为了读而创建一个空库
    if (!userDb) return { success: true, archives: [] }
    const udb = shenquDb()
    const res = udb.exec(
      "SELECT id, name, cover_json, created_at, updated_at, LENGTH(data_json) FROM shenqu_archives ORDER BY updated_at DESC, created_at DESC"
    )
    const archives = (res[0]?.values || []).map(([id, name, coverJson, createdAt, updatedAt, size]) => ({
      id: String(id),
      name: String(name || '未命名话鉴'),
      cover: parseShenquCover(coverJson),
      createdAt: createdAt || null,
      updatedAt: updatedAt || null,
      size: Number(size) || 0,
    }))
    return { success: true, archives }
  } catch (e) {
    console.error('[shenqu-list-archives] error:', e.message)
    return { success: false, archives: [], error: e.message }
  }
})

ipcMain.handle('shenqu-load-archive', (_e, id) => {
  try {
    if (!userDb) return { success: false, error: '存档不存在' }
    const udb = shenquDb()
    const stmt = udb.prepare(
      'SELECT id, name, data_json, cover_json, created_at, updated_at FROM shenqu_archives WHERE id = ?'
    )
    stmt.bind([String(id)])
    let row = null
    if (stmt.step()) row = stmt.getAsObject()
    stmt.free()
    if (!row) return { success: false, error: '存档不存在' }
    let data = null
    try { data = JSON.parse(row.data_json) } catch (err) {
      return { success: false, error: '存档内容损坏：' + err.message }
    }
    return {
      success: true,
      archive: {
        id: String(row.id),
        name: String(row.name || '未命名话鉴'),
        data,
        cover: parseShenquCover(row.cover_json),
        createdAt: row.created_at || null,
        updatedAt: row.updated_at || null,
      },
    }
  } catch (e) {
    console.error('[shenqu-load-archive] error:', e.message)
    return { success: false, error: e.message }
  }
})

ipcMain.handle('shenqu-save-archive', (_e, archive) => {
  try {
    const udb = shenquDb()
    if (!archive || !archive.id) throw new Error('archive.id required')
    const dataJson = JSON.stringify(archive.data ?? {})
    const coverJson = archive.cover == null ? null : JSON.stringify(archive.cover)
    const stmt = udb.prepare(
      'INSERT INTO shenqu_archives (id, name, data_json, cover_json) VALUES (?, ?, ?, ?) ' +
      "ON CONFLICT(id) DO UPDATE SET name = excluded.name, data_json = excluded.data_json, cover_json = excluded.cover_json, updated_at = datetime('now','localtime')"
    )
    stmt.bind([
      String(archive.id),
      String(archive.name || '未命名话鉴'),
      dataJson,
      coverJson,
    ])
    stmt.step()
    stmt.free()
    userDbSave()
    return { success: true, bytes: dataJson.length }
  } catch (e) {
    console.error('[shenqu-save-archive] error:', e.message)
    return { success: false, error: e.message }
  }
})

ipcMain.handle('shenqu-delete-archive', (_e, id) => {
  try {
    if (!userDb) return { success: true }
    const udb = shenquDb()
    const stmt = udb.prepare('DELETE FROM shenqu_archives WHERE id = ?')
    stmt.bind([String(id)])
    stmt.step()
    stmt.free()
    userDbSave()
    return { success: true }
  } catch (e) {
    console.error('[shenqu-delete-archive] error:', e.message)
    return { success: false, error: e.message }
  }
})

ipcMain.handle('shenqu-rename-archive', (_e, id, name) => {
  try {
    if (!userDb) return { success: false, error: '存档不存在' }
    const udb = shenquDb()
    const clean = String(name || '').trim() || '未命名话鉴'
    const stmt = udb.prepare(
      "UPDATE shenqu_archives SET name = ?, updated_at = datetime('now','localtime') WHERE id = ?"
    )
    stmt.bind([clean, String(id)])
    stmt.step()
    stmt.free()
    userDbSave()
    return { success: true, name: clean }
  } catch (e) {
    console.error('[shenqu-rename-archive] error:', e.message)
    return { success: false, error: e.message }
  }
})

ipcMain.handle('shenqu-list-custom-items', () => {
  try {
    if (!userDb) return { success: true, items: [] }
    const udb = shenquDb()
    const res = udb.exec(
      'SELECT id, name, image, created_at, updated_at FROM shenqu_custom_items ORDER BY created_at ASC, id ASC'
    )
    const items = (res[0]?.values || []).map(([id, name, image, createdAt, updatedAt]) => ({
      id: String(id),
      name: String(name || '自定义物品'),
      image: image ? String(image) : null,
      createdAt: createdAt || null,
      updatedAt: updatedAt || null,
    }))
    return { success: true, items }
  } catch (e) {
    console.error('[shenqu-list-custom-items] error:', e.message)
    return { success: false, items: [], error: e.message }
  }
})

ipcMain.handle('shenqu-save-custom-item', (_e, item) => {
  try {
    const udb = shenquDb()
    const name = String(item?.name || '').trim()
    if (!name) throw new Error('物品名称不能为空')
    const id = String(item?.id || '').trim() || `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
    const image = item?.image ? String(item.image) : null
    const stmt = udb.prepare(
      'INSERT INTO shenqu_custom_items (id, name, image) VALUES (?, ?, ?) ' +
      "ON CONFLICT(id) DO UPDATE SET name = excluded.name, image = excluded.image, updated_at = datetime('now','localtime')"
    )
    stmt.bind([id, name, image])
    stmt.step()
    stmt.free()
    userDbSave()
    return { success: true, item: { id, name, image } }
  } catch (e) {
    console.error('[shenqu-save-custom-item] error:', e.message)
    return { success: false, error: e.message }
  }
})

ipcMain.handle('shenqu-delete-custom-item', (_e, id) => {
  try {
    if (!userDb) return { success: true }
    const udb = shenquDb()
    const stmt = udb.prepare('DELETE FROM shenqu_custom_items WHERE id = ?')
    stmt.bind([String(id)])
    stmt.step()
    stmt.free()
    userDbSave()
    return { success: true }
  } catch (e) {
    console.error('[shenqu-delete-custom-item] error:', e.message)
    return { success: false, error: e.message }
  }
})

// 通用分享卡导出：渲染进程把 canvas 生成的 base64 传过来，主进程弹保存
// 对话框并写盘。与神区话鉴的排行图共用同一套行为，只是标题/默认名不同。
ipcMain.handle('share-card-export', async (_e, payload) => {
  try {
    const base64 = String(payload?.base64 || '')
    if (!base64) throw new Error('图片数据为空')
    const defaultName = String(payload?.defaultName || '分享卡片.png')
    const result = await dialog.showSaveDialog(mainWindow, {
      title: payload?.title || '导出分享图',
      defaultPath: defaultName,
      filters: [{ name: 'PNG 图片', extensions: ['png'] }],
    })
    if (result.canceled || !result.filePath) return { success: false, message: '已取消' }
    const buf = Buffer.from(base64, 'base64')
    if (!buf.length) throw new Error('图片数据为空')
    fs.writeFileSync(result.filePath, buf)
    return { success: true, path: result.filePath, bytes: buf.length }
  } catch (e) {
    console.error('[share-card-export] error:', e.message)
    return { success: false, error: e.message }
  }
});

// 神区话鉴：导出排行板 PNG。渲染进程把 canvas 生成的 base64 传过来，
// 主进程负责弹保存对话框并写盘（用户可选择任意导出位置）。
ipcMain.handle('shenqu-export-image', async (_e, payload) => {
  try {
    const base64 = String(payload?.base64 || '')
    if (!base64) throw new Error('图片数据为空')
    const defaultName = String(payload?.defaultName || '从夯到拉-排行.png')
    const result = await dialog.showSaveDialog(mainWindow, {
      title: payload?.title || '导出神区话鉴排行图',
      defaultPath: defaultName,
      filters: [{ name: 'PNG 图片', extensions: ['png'] }],
    })
    if (result.canceled || !result.filePath) return { success: false, message: '已取消' }
    const buf = Buffer.from(base64, 'base64')
    if (!buf.length) throw new Error('图片数据为空')
    fs.writeFileSync(result.filePath, buf)
    return { success: true, path: result.filePath, bytes: buf.length }
  } catch (e) {
    console.error('[shenqu-export-image] error:', e.message)
    return { success: false, error: e.message }
  }
});

// ── 时之沙 IPC ──

// 时之沙的读取范围：主表 + 关联子表 + 来源关联（炼武秘境标点）用的地图表。
// 加一个板块（如幽境危战）只改这一处 —— 历史上有两份硬编码列表，容易只改一份。
//   characters / weapons / artifacts  —— 角色 / 武器 / 圣遗物
//   character_*                       —— 角色的天赋 / 命之座 / 额外效果 / 衣装
//   challenges + perilous_trail_bosses —— 幽境危战（期次 + 三难度 BOSS 子表）
//   map_marker_placements / map_markers —— 圣遗物「来源关联」标点
const HOURGLASS_TABLES = [
  'characters', 'weapons', 'artifacts',
  'character_talents', 'character_constellations', 'character_related_effects', 'character_outfits',
  'challenges', 'perilous_trail_bosses',
  'map_marker_placements', 'map_markers',
];

// 打开文件对话框选择 .db 文件并读取数据
ipcMain.handle('hourglass-select-and-read-db', async () => {
  try {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      filters: [{ name: 'SQLite 数据库', extensions: ['db'] }],
    });
    if (result.canceled || !result.filePaths.length) return null;
    return readExternalDb(result.filePaths[0]);
  } catch (e) {
    console.error('[hourglass] select-and-read error:', e.message);
    return null;
  }
});

// 根据文件路径读取外部数据库（支持拖拽）
ipcMain.handle('hourglass-read-external-db', (_event, filePath) => {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    return readExternalDb(filePath);
  } catch (e) {
    console.error('[hourglass] read-external error:', e.message);
    return null;
  }
});

// 读取当前基准库的指定表数据（用于对比）
ipcMain.handle('hourglass-read-current-db', () => {
  try {
    if (!db) return null;
    const tables = HOURGLASS_TABLES;
    const result = {};
    for (const table of tables) {
      try {
        const raw = db.exec(`SELECT * FROM "${table}"`);
        if (raw.length && raw[0].values) {
          const cols = raw[0].columns;
          result[table] = raw[0].values.map(row => {
            const obj = {};
            for (let i = 0; i < cols.length; i++) obj[cols[i]] = row[i];
            return obj;
          });
        } else {
          result[table] = [];
        }
      } catch {
        result[table] = [];
      }
    }
    return result;
  } catch (e) {
    console.error('[hourglass] read-current error:', e.message);
    return null;
  }
});

function readExternalDb(filePath) {
  if (!SQL) throw new Error('sql.js not initialized');
  const buf = fs.readFileSync(filePath);
  const extDb = new SQL.Database(buf);
  const tables = HOURGLASS_TABLES;
  const result = {};
  for (const table of tables) {
    try {
      const raw = extDb.exec(`SELECT * FROM "${table}"`);
      if (raw.length && raw[0].values) {
        const cols = raw[0].columns;
        result[table] = raw[0].values.map(row => {
          const obj = {};
          for (let i = 0; i < cols.length; i++) obj[cols[i]] = row[i];
          return obj;
        });
      } else {
        result[table] = [];
      }
    } catch {
      result[table] = [];
    }
  }
  extDb.close();
  return result;
}

// ═══════════════════════════════════════════════════
// AI 助手 — 终端 Dock 系统工具（数据库 AI）
// 设置存于 user.json（aiSettings），会话记录存于 user.db（ai_conversations）
// ═══════════════════════════════════════════════════

// 进行中的 AI 请求（requestId → AbortController），用于中止流式对话
const _aiAbortControllers = new Map();

// 会话记录：全部会话
ipcMain.handle('ai-load-conversations', () => {
  try {
    if (!userDb) return [];
    const result = userDb.exec('SELECT id, title, data_json, created_at, updated_at FROM ai_conversations ORDER BY updated_at DESC');
    if (!result.length || !result[0].values) return [];
    return result[0].values.map(row => {
      let data = {};
      try { data = JSON.parse(row[2] || '{}'); } catch (_) {}
      return {
        id: row[0], title: row[1] || '新对话',
        messages: Array.isArray(data.messages) ? data.messages : [],
        createdAt: row[3], updatedAt: row[4],
      };
    });
  } catch (e) {
    console.error('[ai-load-conversations] error:', e.message);
    return [];
  }
});

// 会话记录：保存（新增/覆盖）
ipcMain.handle('ai-save-conversation', (_event, payload) => {
  try {
    // 开发者模式下可能从未创建过 user.db；会话记录属于用户数据，写入前按需建库
    const udb = userDb || ensureUserDb();
    if (!udb) throw new Error('userDb not open');
    const { id, title, messages } = payload || {};
    if (!id || !Array.isArray(messages)) throw new Error('invalid conversation payload');
    udb.exec(
      "INSERT OR REPLACE INTO ai_conversations (id, title, data_json, created_at, updated_at) VALUES (?, ?, ?, COALESCE((SELECT created_at FROM ai_conversations WHERE id = ?), datetime('now','localtime')), datetime('now','localtime'))",
      [String(id), String(title || '新对话').slice(0, 100), JSON.stringify({ messages }), String(id)]
    );
    userDbSave();
    return { success: true };
  } catch (e) {
    console.error('[ai-save-conversation] error:', e.message);
    return { success: false, error: e.message };
  }
});

// 会话记录：删除
ipcMain.handle('ai-delete-conversation', (_event, id) => {
  try {
    if (!userDb) return { success: true };
    userDb.exec('DELETE FROM ai_conversations WHERE id = ?', [String(id)]);
    userDbSave();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// 数据库结构摘要（供 AI 理解本地数据库）
function aiQuoteIdent(name) {
  return '"' + String(name).replace(/"/g, '""') + '"';
}

/** 读取一个库的所有表 + 列 / 外键 / 索引 / 行数（AI schema 元数据） */
function aiReadTables(targetDb, source) {
  if (!targetDb) return [];
  const out = [];
  let raw;
  try {
    raw = targetDb.exec("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
  } catch (_) {
    return out;
  }
  for (const row of raw?.[0]?.values || []) {
    const name = String(row[0]);
    try {
      const info = targetDb.exec(`PRAGMA table_info(${aiQuoteIdent(name)})`);
      const values = info?.[0]?.values || [];
      if (values.length === 0) continue;
      const columns = values.map(([cid, colName, type, notnull, dflt, pk]) => ({
        cid,
        name: colName,
        type: type || '',
        notnull: !!notnull,
        default: dflt,
        pk: !!pk,
      }));
      const fkRaw = targetDb.exec(`PRAGMA foreign_key_list(${aiQuoteIdent(name)})`);
      const foreignKeys = (fkRaw?.[0]?.values || []).map(([, , table, from, to, onUpdate, onDelete]) => ({
        table, from, to, onUpdate, onDelete,
      }));
      const idxRaw = targetDb.exec(`PRAGMA index_list(${aiQuoteIdent(name)})`);
      const indexes = (idxRaw?.[0]?.values || []).map(([, idxName, unique, origin, partial]) => ({
        name: idxName, unique: !!unique, origin, partial: !!partial,
      }));
      let rowCount = 0;
      try {
        rowCount = Number(targetDb.exec(`SELECT COUNT(*) AS c FROM ${aiQuoteIdent(name)}`)?.[0]?.values?.[0]?.[0]) || 0;
      } catch (_) {}
      out.push({ name, columns, foreignKeys, indexes, rowCount, source });
    } catch (_) {}
  }
  return out;
}

function aiCollectSchema() {
  const map = new Map();
  const rows = [
    ...aiReadTables(db, 'baseline'),
    ...(userDb ? aiReadTables(userDb, 'user') : []),
  ];
  for (const row of rows) {
    const existing = map.get(row.name);
    if (!existing) {
      map.set(row.name, {
        ...row,
        sources: [row.source],
        baselineRows: row.source === 'baseline' ? row.rowCount : 0,
        userRows: row.source === 'user' ? row.rowCount : 0,
      });
      continue;
    }
    existing.sources = [...new Set([...existing.sources, row.source])];
    if (row.source === 'baseline') existing.baselineRows = row.rowCount;
    else existing.userRows = row.rowCount;
    existing.columns = [...new Map([...existing.columns, ...row.columns].map((column) => [column.name, column])).values()];
    existing.foreignKeys = [...new Map([...existing.foreignKeys, ...row.foreignKeys].map((fk) => [`${fk.table}.${fk.from}->${fk.to}`, fk])).values()];
    existing.indexes = [...new Map([...existing.indexes, ...row.indexes].map((idx) => [idx.name, idx])).values()];
  }
  return [...map.values()]
    .map((table) => ({
      ...table,
      rowCount: Math.max(table.baselineRows || 0, table.userRows || 0),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

ipcMain.handle('ai-get-schema', () => {
  try {
    if (!db) throw new Error('数据库未初始化');
    const tables = aiCollectSchema();
    const schema = tables
      .map((table) => table.name + '(' + table.columns.map((column) => column.name).join(', ') + ')')
      .join('\n');
    const hint = '\n\n说明：部分长文本/JSON 字段（如 character_talents.skill_table、characters.story、weapons.passive_description_zh、artifacts.*_story_zh 等）默认单格截断为 500 字符。需要完整内容时，在 query_database 参数中设置 max_cell_chars（如 5000），最大 20000。';
    return { success: true, schema: schema + hint, tables, tableCount: tables.length };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// 表详情（AI 工具）：实时列 / 外键 / 索引 / 行数 / DDL / 样例
ipcMain.handle('ai-describe-table', (_event, tableName) => {
  try {
    if (!db) throw new Error('数据库未初始化');
    const name = String(tableName || '').trim();
    if (!name) return { success: false, error: '缺少表名' };
    const meta = aiCollectSchema().find((table) => table.name === name);
    if (!meta) return { success: false, error: `没有找到表 ${name}` };

    let ddl = '';
    for (const target of [db, userDb]) {
      if (!target) continue;
      try {
        const result = target.exec("SELECT sql FROM sqlite_master WHERE type='table' AND name = ?", [name]);
        const sql = result?.[0]?.values?.[0]?.[0];
        if (sql) { ddl = String(sql); break; }
      } catch (_) {}
    }

    const samples = [];
    for (const target of [userDb, db]) {
      if (!target || samples.length >= 2) continue;
      try {
        const rows = dbAllOnDb(target, `SELECT * FROM ${aiQuoteIdent(name)} LIMIT 2`);
        for (const row of rows) {
          if (samples.length >= 2) break;
          samples.push(row);
        }
      } catch (_) {}
    }
    const capped = capQueryRows(samples, 2000);
    return {
      success: true,
      table: name,
      columns: meta.columns,
      foreignKeys: meta.foreignKeys,
      indexes: meta.indexes,
      rowCounts: { baseline: meta.baselineRows || 0, user: meta.userRows || 0 },
      ddl,
      sample: capped.rows,
      sampleTruncated: !!(capped.truncated || capped.cellTruncated || capped.sizeTruncated),
    };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// 只读数据库查询（AI 工具）：校验 + 与 db-query 相同的 user.db 增量合并
ipcMain.handle('ai-query-db', (_event, sql, params = [], options = {}) => {
  try {
    if (!db) throw new Error('数据库未初始化');
    const safeSql = validateAiQuery(sql);
    const trimmed = safeSql.trim().toUpperCase();

    // 按表归属选择库：基准库里没有、但属于本地存档的表（betamemo_tasks、
    // ai_conversations、shenqu_*、map_* 等）改查 user.db；user.db 尚未创建时
    // 按需建库，这样「还没有任何本地存档」返回空结果而不是 no such table。
    const aiTableName = _extractTableName(safeSql);
    let targetDb = db;
    let targetLabel = 'base';
    if (aiTableName && !_sqliteHasTable(db, aiTableName)) {
      const udb = userDb || ensureUserDb();
      if (udb) { targetDb = udb; targetLabel = 'user'; }
    }

    let rows = targetDb === db ? dbAll(safeSql, params || []) : dbAllOnDb(targetDb, safeSql, params || []);

    // 与 db-query 一致：双数据库模式下合并 user.db 的用户修改（字段级覆盖）
    if (targetDb === db && dualDbMode && userDb && trimmed.startsWith('SELECT')) {
      try {
        const tableName = _extractTableName(safeSql);
        if (tableName) {
          const merged = mergeWithUserDbDelta(tableName, rows, safeSql);
          if (merged !== rows) rows = merged;
        }
      } catch (_) {}
    }

    const capped = capQueryRows(rows, options.maxCellChars);
    return { data: capped.rows, db: targetLabel, truncated: (rows || []).length > capped.rows.length, cellTruncated: capped.cellTruncated, sizeTruncated: capped.sizeTruncated };
  } catch (e) {
    console.error('[ai-query-db] error:', e.message, '| SQL:', String(sql).slice(0, 160));
    return { error: e.message };
  }
});

// 流式对话（单轮 LLM 请求；工具调用循环由渲染端驱动）
ipcMain.handle('ai-chat', async (event, payload) => {
  const { requestId, messages, settings } = payload || {};
  if (!requestId || !Array.isArray(messages) || messages.length === 0) {
    return { error: 'invalid ai-chat payload' };
  }
  const controller = new AbortController();
  _aiAbortControllers.set(requestId, controller);

  const sendEvent = (type, extra = {}) => {
    try { event.sender.send('ai-chat-event', { requestId, type, ...extra }); } catch (_) {}
  };

  try {
    const { provider = 'deepseek', apiKey = '', baseUrl = '', model = '', temperature } = settings || {};
    if (!model) throw new Error('未配置模型');

    // 上下文保护：数量/字符预算裁剪（保持顺序、保留 system、保证 tool 配对完整）
    const history = trimContext(messages, { maxMessages: 60, maxChars: 1500000 });

    const result = await streamChat({
      provider, baseUrl, apiKey, model,
      messages: history,
      temperature: temperature != null ? temperature : 0.7,
      tools: Array.isArray(payload.tools) ? payload.tools : undefined,
      maxTokens: Number(settings?.maxTokens) > 0 ? Number(settings.maxTokens) : undefined,
      idleTimeoutMs: Number(settings?.idleTimeoutMs) > 0 ? Number(settings.idleTimeoutMs) : undefined,
      totalTimeoutMs: Number(settings?.totalTimeoutMs) > 0 ? Number(settings.totalTimeoutMs) : undefined,
      signal: controller.signal,
      onChunk: (text) => sendEvent('chunk', { text }),
      onEvent: (ev) => { if (ev.type === 'reasoning') sendEvent('reasoning', { text: ev.data }); },
    });

    if (result.error) {
      sendEvent('error', { message: result.error });
      return { error: result.error };
    }
    if (result.aborted) {
      sendEvent('aborted', {});
      return { aborted: true, content: result.content };
    }
    sendEvent('done', {});
    return { content: result.content, toolCalls: result.toolCalls || [] };
  } catch (e) {
    const msg = e.message || '未知错误';
    sendEvent('error', { message: msg });
    return { error: msg };
  } finally {
    _aiAbortControllers.delete(requestId);
  }
});

// 中止流式对话
ipcMain.handle('ai-chat-abort', (_event, requestId) => {
  const controller = _aiAbortControllers.get(requestId);
  if (controller) controller.abort();
  return { success: true };
});

// 测试连接（非流式单轮请求）
ipcMain.handle('ai-test-connection', async (_event, settings = {}) => {
  try {
    const { provider = 'deepseek', apiKey = '', baseUrl = '', model = '' } = settings;
    if (!apiKey) return { success: false, error: '未配置 API Key' };
    if (!model) return { success: false, error: '未配置模型' };
    const result = await chatOnce({
      provider, baseUrl, apiKey, model,
      messages: [{ role: 'user', content: '你好，请回复"连接成功"四个字。' }],
      temperature: 0.1,
    });
    if (!result.ok) return { success: false, error: result.error };
    return { success: true, model, reply: String(result.content).slice(0, 120) };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── 自动更新 ──
autoUpdater.setMaxListeners(20); // prevent MaxListenersExceededWarning
autoUpdater.setFeedURL({
  provider: 'github',
  owner: 'ParteaDream',
  repo: 'SilverMoon-Terminal',
  vPrefixedTagName: true,
  releaseType: 'release',
});
autoUpdater.autoDownload = false;
autoUpdater.autoInstallOnAppQuit = false;
autoUpdater.allowPrerelease = true;

autoUpdater.on('checking-for-update', () => {
  mainWindow?.webContents?.send('update-status', { event: 'checking' });
});
autoUpdater.on('update-available', (info) => {
  mainWindow?.webContents?.send('update-status', { event: 'available', version: info.version });
});
autoUpdater.on('update-not-available', () => {
  mainWindow?.webContents?.send('update-status', { event: 'not-available' });
});
autoUpdater.on('download-progress', (p) => {
  mainWindow?.webContents?.send('update-status', { event: 'progress', percent: Math.floor(p.percent) });
});
autoUpdater.on('update-downloaded', () => {
  mainWindow?.webContents?.send('update-status', { event: 'downloaded' });
});
autoUpdater.on('error', (err) => {
  const msg = err && err.message ? err.message : '';
  const isMac = process.platform === 'darwin';
  const ymlFile = isMac ? 'latest-mac.yml' : 'latest.yml';
  if (msg.includes(ymlFile) || msg.includes('404')) {
    mainWindow?.webContents?.send('update-status', {
      event: 'error',
      message: `服务器尚未发布更新元数据（${ymlFile}），请等待新版本发布`,
    });
  } else if (msg.toLowerCase().includes('code signature') || msg.includes('SQRLCodeSignatureError')) {
    // 当前运行的应用没有正式签名 → 文件实际已下载到 ShipIt 缓存
    // macOS: 直接显示"已下载"让用户点"打开并退出"手动安装
    // Windows: quitAndInstall 不需要签名验证，不应走到这里
    if (isMac) {
      mainWindow?.webContents?.send('update-status', { event: 'downloaded' });
    } else {
      mainWindow?.webContents?.send('update-status', {
        event: 'error',
        message: '更新安装失败：代码签名验证未通过。请手动下载新版本覆盖安装。',
      });
    }
  } else {
    mainWindow?.webContents?.send('update-status', {
      event: 'error',
      message: `检查更新失败: ${msg || '请确认网络连接'}`,
    });
  }
});

ipcMain.handle('install-update', () => {
  if (process.platform === 'darwin') {
    // macOS 无 Developer ID 证书时，ShipIt 重启会因签名验证失败而卡住
    // 打开 ShipIt 缓存目录，用户可手动将新 .app 拖入 /Applications
    const cachesDir = path.dirname(app.getPath('cache'));
    const shipItDir = path.join(cachesDir, 'com.silvermoon.terminal.ShipIt');
    console.log('[update] shipIt dir:', shipItDir, 'exists:', fs.existsSync(shipItDir));
    // Try to open the ShipIt root, or the latest update subfolder
    let targetDir = shipItDir;
    if (fs.existsSync(shipItDir)) {
      // Find the latest update.* subfolder
      try {
        const entries = fs.readdirSync(shipItDir).filter(e => e.startsWith('update.'));
        if (entries.length > 0) {
          entries.sort();
          targetDir = path.join(shipItDir, entries[entries.length - 1]);
          console.log('[update] found update subfolder:', targetDir);
        }
      } catch (_) {}
      try { shell.openPath(targetDir); } catch (_) {}
    }
    // Delay quit to let Finder open
    setTimeout(() => app.quit(), 500);
  } else {
    // Windows: NSIS 安装器原生支持更新，直接调用 quitAndInstall
    autoUpdater.quitAndInstall();
  }
});

ipcMain.handle('check-for-update', async () => {
  try {
    // Windows: 每次检查前重置 autoUpdater 内部状态，避免后续检查超时
    if (process.platform === 'win32') {
      autoUpdater.setFeedURL({
        provider: 'github',
        owner: 'ParteaDream',
        repo: 'SilverMoon-Terminal',
        vPrefixedTagName: true,
        releaseType: 'release',
      });
      // 清理更新缓存目录，消除 stale 状态
      const updaterCacheDir = path.join(app.getPath('userData'), '..', 'silvermoon-terminal-updater');
      if (fs.existsSync(updaterCacheDir)) {
        try { fs.rmSync(updaterCacheDir, { recursive: true, force: true }); } catch (_) {}
      }
      const squirrelCache = path.join(app.getPath('cache'), '..', 'silvermoon-terminal-updater');
      if (fs.existsSync(squirrelCache)) {
        try { fs.rmSync(squirrelCache, { recursive: true, force: true }); } catch (_) {}
      }
    }
    // 设置 20s 超时，避免 GitHub API 无响应时永久卡住
    const result = await Promise.race([
      autoUpdater.checkForUpdates(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('检查超时，请检查网络连接')), 20000)),
    ]);
    return { success: true, version: result?.updateInfo?.version };
  } catch (e) {
    return { success: false, error: e.message || '未找到可用更新' };
  }
});
ipcMain.handle('download-update', async () => {
  try {
    await autoUpdater.downloadUpdate();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('get-update-auto-check', () => {
  try {
    const config = _getUserConfigCache();
    // 默认开启（首次使用时 config 中无此 key）
    return { success: true, enabled: config.autoCheckUpdate !== false };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// 清理更新缓存（解决关闭后重开卡住/报错的问题）
ipcMain.handle('clear-update-cache', async () => {
  try {
    const updaterCacheDir = path.join(app.getPath('userData'), '..', 'silvermoon-terminal-updater');
    if (fs.existsSync(updaterCacheDir)) {
      fs.rmSync(updaterCacheDir, { recursive: true, force: true });
    }
    // Windows Squirrel 缓存
    const squirrelCache = path.join(app.getPath('cache'), '..', 'silvermoon-terminal-updater');
    if (fs.existsSync(squirrelCache)) {
      fs.rmSync(squirrelCache, { recursive: true, force: true });
    }
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});
ipcMain.handle('set-update-auto-check', (_event, enabled) => {
  try {
    const config = _getUserConfigCache();
    config.autoCheckUpdate = !!enabled;
    saveUserConfig(config);
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

function isSafeExternalUrl(raw) {
  try {
    const parsed = new URL(String(raw));
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch (_) { return false; }
}

ipcMain.handle('open-external', (_event, target) => {
  if (!isSafeExternalUrl(target)) return { success: false, error: '仅允许打开 http/https 链接' };
  shell.openExternal(target).catch(() => {});
  return { success: true };
});

// ── 在访达中打开文件夹 ──
ipcMain.handle('open-folder', (_event, folderPath) => {
  try {
    shell.openPath(folderPath);
    return { success: true };
  } catch (e) { return { error: e.message }; }
});

// ── 列出指定目录的文件（异步版本 — 避免 fs.readdirSync/statSync 阻塞主进程）──
ipcMain.handle('list-directory', async (_event, dirPath) => {
  try {
    if (!dirPath) return { error: '路径不存在' };
    try { await fsPromises.access(dirPath); } catch (_) { return { error: '路径不存在' }; }
    const names = await fsPromises.readdir(dirPath);
    // 批量 stat（Promise.all）— 不阻塞事件循环
    const results = await Promise.allSettled(
      names.map(async (name) => {
        const fp = path.join(dirPath, name);
        const stat = await fsPromises.stat(fp);
        return { name, size: stat.size, isDirectory: stat.isDirectory(), mtime: stat.mtime.toISOString() };
      })
    );
    const files = [];
    for (const r of results) {
      if (r.status === 'fulfilled') files.push(r.value);
    }
    return { success: true, files };
  } catch (e) { return { error: e.message }; }
});

// ── 用系统默认应用打开文件 ──
ipcMain.handle('open-file', (_event, filePath) => {
  try {
    if (!filePath || !fs.existsSync(filePath)) return { error: '文件不存在' };
    shell.openPath(filePath);
    return { success: true };
  } catch (e) { return { error: e.message }; }
});

// ── 读取文件预览（图片缩略图）──
ipcMain.handle('read-file-preview', async (_event, filePath, maxWidth) => {
  try {
    if (!filePath || !fs.existsSync(filePath)) return { error: '文件不存在' };
    const ext = path.extname(filePath).toLowerCase();
    const imgExts = ['.jpg','.jpeg','.png','.webp','.gif','.svg','.bmp','.avif','.heic','.heif'];
    if (!imgExts.includes(ext)) return { success: true, data: null };
    return await readImageFile(filePath, maxWidth);
  } catch (e) { return { error: e.message }; }
});

// ── 生成封面缩略图并缓存到磁盘（[Thumbnail] 前缀文件）──
ipcMain.handle('save-cover-thumbnail', async (_event, sourcePath, maxWidth, savePath) => {
  try {
    if (!sourcePath || !fs.existsSync(sourcePath)) return { error: '源文件不存在' };
    return await readImageFile(sourcePath, maxWidth, savePath);
  } catch (e) { return { error: e.message }; }
});

// ═══════════════════════════════════════════════
// photo_index 索引系统
// 目录结构: <root>/photo_index/
//   manifest.json     — 目录清单（替代 list-directory）
//   thumbs/           — 缩略图（镜像原目录结构）
//     <relPath>/<name>.png      — 图片缩略图 300px
//     <relPath>/__cover__.png   — 相簿封面 400px
// ═══════════════════════════════════════════════
const PHOTO_INDEX_DIR = 'photo_index';
const PHOTO_INDEX_THUMBS = 'thumbs';
const IMG_EXTS_MAIN = new Set(['.jpg','.jpeg','.png','.webp','.gif','.svg','.bmp','.avif','.heic','.heif']);

function isImageExt(ext) { return IMG_EXTS_MAIN.has(ext.toLowerCase()); }

// 全量扫描 + 生成缩略图 + 写 manifest
async function scanAlbumIndex(rootPath) {
  const indexDir = path.join(rootPath, PHOTO_INDEX_DIR);
  const thumbsDir = path.join(indexDir, PHOTO_INDEX_THUMBS);
  await fsPromises.mkdir(thumbsDir, { recursive: true });

  const manifest = { v: 1, root: rootPath, scannedAt: Date.now(), entries: {} };
  const ICON_PFX = '[icon]';

  // 递归遍历
  async function walk(relPath) {
    const absPath = relPath ? path.join(rootPath, relPath) : rootPath;
    let names;
    try { names = await fsPromises.readdir(absPath); } catch (_) { return; }

    const folders = [];
    const images = [];
    const covCandidates = []; // { name, absPath } for album cover selection

    for (const name of names) {
      if (name === PHOTO_INDEX_DIR) continue;
      if (name.startsWith('.')) continue;

      const itemAbs = path.join(absPath, name);
      let stat;
      try { stat = await fsPromises.stat(itemAbs); } catch (_) { continue; }

      if (stat.isDirectory()) {
        folders.push(name);
        await walk(relPath ? path.join(relPath, name) : name);
      } else {
        const ext = path.extname(name);
        if (!isImageExt(ext)) continue;
        // 生成缩略图文件路径
        const thumbRel = path.join(PHOTO_INDEX_THUMBS, relPath || '', name + '.png');
        const thumbAbs = path.join(indexDir, thumbRel);

        // 增量：若缩略图比源文件新则跳过
        let needRegen = true;
        try {
          const ts = await fsPromises.stat(thumbAbs);
          if (ts.mtime >= stat.mtime) needRegen = false;
        } catch (_) {}

        if (needRegen) {
          try {
            await fsPromises.mkdir(path.dirname(thumbAbs), { recursive: true });
            const buf = await generateThumbnailBuffer(itemAbs, 300);
            if (buf) {
              await fsPromises.writeFile(thumbAbs, buf);
            } else {
              // 缩略图生成失败（不支持的格式等）→ 降级：直接复制原文件作为缩略图
              try {
                const raw = await fsPromises.readFile(itemAbs);
                await fsPromises.writeFile(thumbAbs, raw);
                console.log('[photo_index] fallback copy:', thumbRel);
              } catch (e2) { console.error('[photo_index] fallback copy error:', itemAbs, e2.message); }
            }
          } catch (e) { console.error('[photo_index] thumbnail gen error:', itemAbs, e.message); }
        }

        images.push({
          name,
          size: stat.size,
          mtime: stat.mtime.toISOString(),
          thumb: thumbRel
        });

        // 收集封底候选（排除 [icon] 前缀）
        if (!name.startsWith(ICON_PFX)) {
          covCandidates.push({ name, absPath: itemAbs });
        } else {
          // [icon] 图片也生成缩略图（作为 icon 封面用）
          // 已经在 images 中，thumb 也已生成
        }
      }
    }

    // 生成相簿封面 (仅子目录，根目录跳过)
    if (relPath) {
      let coverThumb = null;
      // 1) [icon] 优先
      const iconImg = images.find(img => img.name.startsWith(ICON_PFX));
      if (iconImg) {
        // 为 [icon] 生成 400px 封面缩略图
        const iconAbs = path.join(rootPath, relPath, iconImg.name);
        const coverRel = path.join(PHOTO_INDEX_THUMBS, relPath, '__cover__.png');
        const coverAbs = path.join(indexDir, coverRel);
        try {
          await fsPromises.mkdir(path.dirname(coverAbs), { recursive: true });
          const buf = await generateThumbnailBuffer(iconAbs, 400);
          if (buf) {
            await fsPromises.writeFile(coverAbs, buf); coverThumb = coverRel;
            console.log('[photo_index] cover (icon):', coverRel);
          } else {
            // 降级：直接复制 [icon] 原文件作为封面
            try { await fsPromises.copyFile(iconAbs, coverAbs); coverThumb = coverRel; console.log('[photo_index] cover fallback (icon):', coverRel); } catch (e2) { console.error('[photo_index] cover fallback error (icon):', iconAbs, e2.message); }
          }
        } catch (e) { console.error('[photo_index] cover gen error (icon):', iconAbs, e.message); }
      } else if (covCandidates.length > 0) {
        // 2) 从候选中随机选一张
        const pick = covCandidates[Math.floor(Math.random() * covCandidates.length)];
        const coverRel = path.join(PHOTO_INDEX_THUMBS, relPath, '__cover__.png');
        const coverAbs = path.join(indexDir, coverRel);
        try {
          await fsPromises.mkdir(path.dirname(coverAbs), { recursive: true });
          const buf = await generateThumbnailBuffer(pick.absPath, 400);
          if (buf) {
            await fsPromises.writeFile(coverAbs, buf); coverThumb = coverRel;
            console.log('[photo_index] cover (random):', coverRel);
          } else {
            // 降级：直接复制原文件作为封面
            try { await fsPromises.copyFile(pick.absPath, coverAbs); coverThumb = coverRel; console.log('[photo_index] cover fallback (random):', coverRel); } catch (e2) { console.error('[photo_index] cover fallback error:', pick.absPath, e2.message); }
          }
        } catch (e) { console.error('[photo_index] cover gen error:', pick.absPath, e.message); }
      }
      manifest.entries[relPath] = { folders, images, cover: coverThumb };
    } else {
      manifest.entries[''] = { folders, images, cover: null };
    }
  }

  console.log('[photo_index] scan start:', rootPath);
  await walk('');
  console.log('[photo_index] scan complete, total entries:', Object.keys(manifest.entries).length);

  // 清理孤立缩略图：删除 thumbs/ 下不在 manifest 中的文件
  const validThumbs = new Set();
  // validThumbs 存相对于 thumbsDir 的路径（不含 thumbs/ 前缀），与 cleanOrphanThumbs 的迭代路径一致
  const thumbsPrefix = PHOTO_INDEX_THUMBS + path.sep;
  for (const entry of Object.values(manifest.entries)) {
    for (const img of entry.images) {
      validThumbs.add(img.thumb.startsWith(thumbsPrefix) ? img.thumb.slice(thumbsPrefix.length) : img.thumb);
    }
    if (entry.cover) {
      validThumbs.add(entry.cover.startsWith(thumbsPrefix) ? entry.cover.slice(thumbsPrefix.length) : entry.cover);
    }
  }
  async function cleanOrphanThumbs(relDir) {
    const absDir = path.join(thumbsDir, relDir || '');
    let names;
    try { names = await fsPromises.readdir(absDir); } catch (_) { return; }
    for (const name of names) {
      const rel = relDir ? path.join(relDir, name) : name;
      const abs = path.join(thumbsDir, rel);
      try {
        const s = await fsPromises.stat(abs);
        if (s.isDirectory()) { await cleanOrphanThumbs(rel); }
        else if (!validThumbs.has(rel)) { await fsPromises.unlink(abs); }
      } catch (_) {}
    }
  }
  await cleanOrphanThumbs('');

  // 写 manifest
  await fsPromises.writeFile(
    path.join(indexDir, 'manifest.json'),
    JSON.stringify(manifest, null, 2)
  );

  // 统计
  let totalImages = 0;
  for (const e of Object.values(manifest.entries)) totalImages += e.images.length;
  const totalAlbums = Object.keys(manifest.entries).filter(k => k !== '').length;

  return { success: true, totalImages, totalAlbums, scannedAt: manifest.scannedAt };
}

// ── IPC: 触发全量扫描与索引构建 ──
ipcMain.handle('scan-album-index', async (_event, rootPath) => {
  try {
    if (!rootPath || !fs.existsSync(rootPath)) return { error: '路径不存在' };
    return await scanAlbumIndex(rootPath);
  } catch (e) { return { error: e.message }; }
});

// ── IPC: 读取索引清单 ──
ipcMain.handle('read-album-manifest', async (_event, rootPath) => {
  try {
    const manifestPath = path.join(rootPath, PHOTO_INDEX_DIR, 'manifest.json');
    if (!fs.existsSync(manifestPath)) return { error: '索引尚未构建' };
    const raw = await fsPromises.readFile(manifestPath, 'utf-8');
    return { success: true, manifest: JSON.parse(raw) };
  } catch (e) { return { error: e.message }; }
});

// ── IPC: 读取索引中的缩略图（返回 base64，自动检测 MIME 类型）──
ipcMain.handle('read-index-thumb', async (_event, rootPath, thumbRelPath) => {
  try {
    const absPath = path.join(rootPath, PHOTO_INDEX_DIR, thumbRelPath);
    if (!fs.existsSync(absPath)) return { error: '缩略图不存在' };
    const buf = await fsPromises.readFile(absPath);
    // 从文件头检测实际 MIME 类型（降级回退的文件可能不是 PNG）
    let mime = 'image/png';
    if (buf.length >= 4) {
      if (buf[0] === 0xFF && buf[1] === 0xD8) mime = 'image/jpeg';
      else if (buf[0] === 0x89 && buf[1] === 0x50) mime = 'image/png';
      else if (buf[0] === 0x52 && buf[1] === 0x49) mime = 'image/webp';
      else if (buf[0] === 0x47 && buf[1] === 0x49) mime = 'image/gif';
    }
    return { success: true, data: `data:${mime};base64,${buf.toString('base64')}` };
  } catch (e) { return { error: e.message }; }
});

// ── 应用图标替换 ──
const ICON_BACKUP_DIR = 'icon-backups';

function getAppIconPaths() {
  const paths = { iconPath: null, appBundlePath: null, exePath: null };
  try {
    if (process.platform === 'darwin') {
      // macOS: icon.icns inside .app bundle
      const resourcesPath = process.resourcesPath;
      if (resourcesPath) {
        paths.iconPath = path.join(resourcesPath, 'icon.icns');
        paths.appBundlePath = path.resolve(resourcesPath, '..', '..');
      }
    } else if (process.platform === 'win32') {
      paths.exePath = app.getPath('exe');
    }
  } catch (_) {}
  return paths;
}

ipcMain.handle('set-app-icon', async (_event, { filename, pngData }) => {
  try {
    if (!dbDir) throw new Error('数据库未初始化');

    // 解析源图标路径：优先使用 pngData（base64 编码的合成图标），其次使用 filename
    let srcPath = null;
    if (pngData) {
      // 将 base64 PNG 写入临时文件
      const backupDir = path.join(app.getPath('userData'), ICON_BACKUP_DIR);
      if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
      srcPath = path.join(backupDir, 'app_icon_composited.png');
      const matches = pngData.match(/^data:image\/png;base64,(.+)$/);
      if (!matches) throw new Error('无效的图片数据');
      fs.writeFileSync(srcPath, Buffer.from(matches[1], 'base64'));
    } else if (filename) {
      const userImagesDir = getUserImagesDir(dbDir);
      srcPath = path.join(userImagesDir, filename);
      if (!fs.existsSync(srcPath)) srcPath = null;
    }
    // 没有自定义图标时，使用默认图标（内置资源目录）
    if (!srcPath) {
      for (const d of getBuiltinAssetDirs()) {
        const candidate = path.join(d, 'UI_Talent_U_Columbina_02.webp');
        if (fs.existsSync(candidate)) { srcPath = candidate; break; }
      }
    }
    if (!srcPath) throw new Error('未找到可用的图标源文件');

    // 备份当前图标
    const backupDir = path.join(app.getPath('userData'), ICON_BACKUP_DIR);
    if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });

    let result;
    if (process.platform === 'darwin') {
      const { iconPath, appBundlePath } = getAppIconPaths();

      // 检查是否在打包模式下运行（开发模式下无 .app bundle）
      if (!iconPath || !fs.existsSync(path.dirname(iconPath))) {
        throw new Error('应用图标替换仅在打包后（生产模式）可用。开发模式下无法替换 .app 图标。');
      }

      // 备份原图标
      if (fs.existsSync(iconPath)) {
        fs.copyFileSync(iconPath, path.join(backupDir, 'icon.icns.backup'));
      }

      // 将 PNG 转换为 ICNS
      const tmpIcns = path.join(backupDir, 'icon_converted.icns');
      const { execSync } = require('child_process');
      execSync(`sips -s format icns "${srcPath}" --out "${tmpIcns}"`, { stdio: 'pipe', timeout: 30000 });

      // 替换 icon.icns
      if (fs.existsSync(tmpIcns)) {
        fs.copyFileSync(tmpIcns, iconPath);
        try { fs.unlinkSync(tmpIcns); } catch (_) {}
      } else {
        throw new Error('ICNS 转换失败');
      }

      // 刷新图标缓存
      if (appBundlePath && fs.existsSync(appBundlePath)) {
        try { execSync(`touch "${appBundlePath}"`, { stdio: 'pipe', timeout: 5000 }); } catch (_) {}
      }
      // 尝试用 Electron API 立即更新 Dock 图标
      try {
        const img = nativeImage.createFromPath(srcPath);
        if (app.dock) app.dock.setIcon(img);
      } catch (_) {}

      result = { success: true, platform: 'darwin' };
    } else if (process.platform === 'win32') {
      const { exePath } = getAppIconPaths();
      if (!exePath) throw new Error('无法定位可执行文件路径');

      // 备份原图标（保存 exe 备份，只备份一次）
      const backupExe = path.join(backupDir, 'app.exe.backup');
      if (!fs.existsSync(backupExe)) {
        try { fs.copyFileSync(exePath, backupExe); } catch (_) {}
      }

      // 下载 rcedit
      const rceditPath = path.join(backupDir, 'rcedit.exe');
      if (!fs.existsSync(rceditPath)) {
        const https = require('https');
        const rceditUrl = 'https://github.com/electron/rcedit/releases/download/v2.0.0/rcedit-x64.exe';
        await new Promise((resolve, reject) => {
          const file = fs.createWriteStream(rceditPath);
          https.get(rceditUrl, (res) => {
            if (res.statusCode === 302 || res.statusCode === 301) {
              https.get(res.headers.location, (r) => r.pipe(file));
            } else {
              res.pipe(file);
            }
            file.on('finish', () => { file.close(); resolve(); });
          }).on('error', (e) => { try { fs.unlinkSync(rceditPath); } catch (_) {} reject(e); });
        });
      }

      if (!fs.existsSync(rceditPath)) {
        result = { success: false, error: '无法下载 rcedit，请检查网络连接' };
      } else {
        // Windows 上正在运行的 exe 无法直接修改，采用延迟批处理方案
        // 创建 bat 脚本：等待应用退出 → 替换图标 → 重启
        const batPath = path.join(backupDir, 'apply_icon.bat');
        const appFolder = path.dirname(exePath);
        const appName = path.basename(exePath);

        // 安全转义路径中的反斜杠（bat 中需要引号保护）
        const safeExe = exePath;
        const safeRcedit = rceditPath;
        const safeIcon = srcPath;

        // 注意：bat 必须使用 CRLF (\r\n) 行尾，否则 cmd 下 if 块解析可能异常
        // 不用 BOM、不用中文、不用 chcp，纯 ASCII 确保任何区域设置下都正常工作
        const CRLF = '\r\n';
        const batContent = [
          '@echo off',
          '',
          ':wait',
          'tasklist /fi "IMAGENAME eq ' + appName + '" 2>nul | find /i "' + appName + '" >nul',
          'if not errorlevel 1 (',
          '  timeout /t 2 /nobreak >nul',
          '  goto wait',
          ')',
          '',
          ':: wait for OS to release file handle',
          'timeout /t 3 /nobreak >nul',
          '',
          '"' + safeRcedit + '" "' + safeExe + '" --set-icon "' + safeIcon + '"',
          'if errorlevel 1 (',
          '  timeout /t 3 /nobreak >nul',
          '  "' + safeRcedit + '" "' + safeExe + '" --set-icon "' + safeIcon + '"',
          '  if errorlevel 1 (',
          '    timeout /t 3 /nobreak >nul',
          '    "' + safeRcedit + '" "' + safeExe + '" --set-icon "' + safeIcon + '"',
          '    if errorlevel 1 (',
          '      echo Icon replace failed, try Run as Admin',
          '      pause',
          '      exit /b 1',
          '    )',
          '  )',
          ')',
          '',
          'start "" "' + safeExe + '"',
          'exit /b 0',
          '',
        ].join(CRLF);
        fs.writeFileSync(batPath, batContent, 'ascii');

        // 以分离进程方式启动批处理（不阻塞当前应用）
        const { spawn } = require('child_process');
        spawn('cmd.exe', ['/c', 'start', '', '/min', batPath], {
          detached: true,
          stdio: 'ignore',
        }).unref();

        result = { success: true, platform: 'win32', deferred: true };
      }
    } else {
      result = { success: false, error: '当前平台不支持图标替换' };
    }

    return result || { success: false, error: '未知错误' };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('undo-app-icon', async () => {
  try {
    const backupDir = path.join(app.getPath('userData'), ICON_BACKUP_DIR);
    if (!fs.existsSync(backupDir)) throw new Error('没有可撤回的备份');

    if (process.platform === 'darwin') {
      const { iconPath } = getAppIconPaths();
      const backupIcns = path.join(backupDir, 'icon.icns.backup');
      if (!fs.existsSync(backupIcns)) throw new Error('备份文件不存在');

      fs.copyFileSync(backupIcns, iconPath);
      try { fs.unlinkSync(backupIcns); } catch (_) {}

      // 刷新图标
      try {
        const { execSync } = require('child_process');
        const { appBundlePath } = getAppIconPaths();
        if (appBundlePath) execSync(`touch "${appBundlePath}"`, { stdio: 'pipe', timeout: 5000 });
      } catch (_) {}
      // 重置 Dock 图标
      try { if (app.dock) app.dock.setIcon(null); } catch (_) {}

      return { success: true, platform: 'darwin' };
    } else if (process.platform === 'win32') {
      const backupExe = path.join(backupDir, 'app.exe.backup');
      if (!fs.existsSync(backupExe)) throw new Error('备份文件不存在');

      const { exePath } = getAppIconPaths();
      // Windows 上无法覆盖正在运行的可执行文件，给出提示
      return { success: false, error: 'Windows 上请在关闭应用后手动替换:\n源: ' + backupExe + '\n目标: ' + exePath };
    }

    return { success: false, error: '当前平台不支持' };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── 清理缓存 ──
ipcMain.handle('clear-app-cache', async () => {
  try {
    const userDataPath = app.getPath('userData');
    const cacheDir = path.join(userDataPath, 'Cache');
    let deletedSize = 0;

    if (fs.existsSync(cacheDir)) {
      deletedSize = getDirSize(cacheDir);

      // 先清除 Chromium 会话缓存，释放文件锁（解决 Windows EPERM）
      if (mainWindow?.webContents?.session) {
        try {
          await mainWindow.webContents.session.clearCache();
          // 等待文件锁释放（blob 文件可能需要更长时间）
          await new Promise(r => setTimeout(r, 2000));
        } catch (_) {}
      }

      // Windows 特殊处理：尝试解除文件锁定后删除
      if (process.platform === 'win32') {
        try {
          // 先递归移除只读属性，再尝试改名（改名有时能绕过文件锁）
          renameForDeletion(cacheDir);
        } catch (_) {}
      }

      // 带重试的删除（Windows 上某些文件需较长时间释放锁）
      let retries = 6;
      let lastErr = null;
      while (retries > 0) {
        try {
          fs.rmSync(cacheDir, { recursive: true, force: true });
          lastErr = null;
          break;
        } catch (e) {
          lastErr = e;
          retries--;
          if (retries > 0) await new Promise(r => setTimeout(r, 2000));
        }
      }
      if (lastErr) throw lastErr;

      console.log('[clear-app-cache] deleted Cache dir, size:', deletedSize);
    }

    return {
      success: true,
      deletedSize,
      deletedSizeFormatted: formatBytes(deletedSize),
      targets: ['Cache'],
    };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── 查询缓存大小 ──
ipcMain.handle('get-cache-size', () => {
  try {
    const userDataPath = app.getPath('userData');
    const cacheDir = path.join(userDataPath, 'Cache');
    const total = fs.existsSync(cacheDir) ? getDirSize(cacheDir) : 0;
    return { success: true, sizes: { Cache: total }, total, totalFormatted: formatBytes(total) };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

function getDirSize(dirPath) {
  try {
    let total = 0;
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const e of entries) {
      const fp = path.join(dirPath, e.name);
      try {
        if (e.isFile()) total += fs.statSync(fp).size;
        else if (e.isDirectory()) total += getDirSize(fp);
      } catch (_) {}
    }
    return total;
  } catch (_) { return 0; }
}

/**
 * Windows 上尝试通过改名来解除文件锁，以便后续删除。
 * 改名可以在某些情况下绕过文件句柄锁定（尤其对 blob 文件有效）。
 */
function renameForDeletion(dirPath) {
  if (!fs.existsSync(dirPath)) return;
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const fp = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        renameForDeletion(fp);
        // 尝试给目录下 blob/data_ 文件改名为随机名
        try {
          const sub = fs.readdirSync(fp, { withFileTypes: true });
          for (const s of sub) {
            if (s.name.startsWith('blob') || s.name.startsWith('data_')) {
              const sfp = path.join(fp, s.name);
              try {
                const tmp = path.join(fp, '.del_' + Date.now() + '_' + Math.random().toString(36).slice(2));
                fs.renameSync(sfp, tmp);
              } catch (_) {}
            }
          }
        } catch (_) {}
      } else if (entry.name.startsWith('blob') || entry.name.startsWith('data_')) {
        try {
          const tmp = path.join(dirPath, '.del_' + Date.now() + '_' + Math.random().toString(36).slice(2));
          fs.renameSync(fp, tmp);
        } catch (_) {}
      }
    }
  } catch (_) {}
}

function formatBytes(bytes) {
  if (bytes >= 1073741824) return (bytes / 1073741824).toFixed(2) + ' GB';
  if (bytes >= 1048576) return (bytes / 1048576).toFixed(1) + ' MB';
  if (bytes >= 1024) return (bytes / 1024).toFixed(0) + ' KB';
  return bytes + ' B';
}

function clearCachedData() {
  _cachedCharacterList = null;
  _cachedItemAll = null;
  _cachedItemAllEn = null;
  _cachedAppVersion = null;
  _cachedFoodCatalog = null;
  _cachedIngredientIndex = null;
  _cachedMihoyoFoodIndex = null;
}

function checkUpdateOnStartup() {
  const config = _getUserConfigCache();
  if (config.autoCheckUpdate !== false) {
    console.log('[startup] checking for updates...');
    autoUpdater.checkForUpdates().then(info => {
      console.log('[startup] check result:', info?.updateInfo?.version || 'no update');
    }).catch(err => {
      console.warn('[startup] update check failed (silent):', err?.message || 'unknown');
    });
  } else {
    console.log('[startup] auto-update check disabled by user');
  }
}

// ── 页面状态持久化（最近 12 页的滚动快照 + 页面状态）──
ipcMain.handle('load-page-states', () => {
  try {
    const config = _getUserConfigCache();
    return { success: true, states: config.pageStates || [] };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('save-page-states', (_event, states) => {
  try {
    const config = _getUserConfigCache();
    // 只保留最近 20 条：列表页与详情页共用这个队列，返回链较深时需要足够的保留量，
    // 否则列表页的滚动快照会被沿途打开的详情页挤掉（表现为"返回后回到顶部"）。
    if (states.length > 20) states = states.slice(-20);
    config.pageStates = states;
    saveUserConfig(config);
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── 武器信息爬虫 ──
ipcMain.handle('crawl-weapon', async (_event, weaponName, options = {}) => {
  const { fastMode = false, crawlMode = 'full' } = options;
  try {
    // 1. 确定目标武器 ID：优先使用调用方传入的 ID（查漏模式等场景下
    //    ID 直接来自线上列表，是权威值；占位名称如"武器-单手剑"会被
    //    名称搜索误匹配到其他同名条目，因此 ID 优先）
    //    数据库中的 ID 可能已过期/错误：线上列表查不到时才按名称搜索
    let weaponId, info;
    if (options.weaponId) {
      const list = await getWeaponList();
      const item = list[String(options.weaponId)];
      if (item) {
        weaponId = String(options.weaponId);
        info = item;
      }
    }
    if (!weaponId) {
      const found = await findWeaponId(weaponName);
      if (found) {
        weaponId = found.id;
        info = found.info;
      } else {
        return { success: false, error: `未找到武器: ${weaponName}` };
      }
    }
    const dbId = options.weaponId;  // 数据库中的旧 ID（仅用于返回给前端更新记录）

    // 2. 获取武器详细信息（从 nanoka.cc），同时预热物品列表缓存
    let detail = null;
    const version = await getDataVersion();
    const detailUrl = `${NANOKA_GI_BASE}/${version}/zh/weapon/${weaponId}.json`;
    // 并行启动 item_all 加载（5MB+，最慢的部分，提前下载）
    const itemsPromise = getItemAll();
    try {
      console.log('[crawl-weapon] trying:', detailUrl);
      detail = await fetchWithRetry(detailUrl);
    } catch (e) {
      console.log('[crawl-weapon] failed:', detailUrl, e.message);
    }
    if (!detail) {
      return { success: false, error: `无法获取武器 ${weaponId}（${weaponName}）的详情数据` };
    }

    // 3. 等待物品列表（此时大概率已下载完成）
    let items = {};
    try { items = await itemsPromise; } catch (_) { items = {}; }

    // 3.5 名称：中文名以详情为准；英文名优先列表，占位/缺失时回退英文详情页
    //     （"Weapon: Sword" 这类占位名绝不能写库，之前就是这么污染了英文名）
    const resolvedNameEn = await resolveWeaponNameEn(weaponId, version, info?.en || '');

    // 材料类型映射（武器相关）
    function mapWeaponMatType(itemInfo, rarity) {
      const rawType = itemInfo.type || '';
      if (rawType === '武器突破素材') return '武器突破';
      if (rawType === '角色与武器培养素材') return '通用掉落';
      if (rawType === '角色培养素材') return (rarity >= 5) ? '周本掉落' : 'Boss掉落';
      return rawType;
    }

    // 4. 解析基础信息
    const wp = detail.weapon_prop || [];
    const baseAtkProp = wp.find(p => p.prop_type === 'FIGHT_PROP_BASE_ATTACK') || wp[0] || {};
    const subProp = wp.find(p => p.prop_type !== 'FIGHT_PROP_BASE_ATTACK') || wp[1] || {};

    // 计算 Lv1 和 Lv90 基础攻击力（含突破加成）
    const baseAtk = baseAtkProp.init_value || 0;
    const atkModifier = detail.stats_modifier?.atk || {};
    // 累计突破攻击力加成（ascension 各阶段累积值）
    let ascAtkBonus = 0;
    const ascData = detail.ascension || {};
    const ascKeys = Object.keys(ascData).sort((a, b) => Number(a) - Number(b));
    if (ascKeys.length > 0) {
      const lastAsc = ascData[ascKeys[ascKeys.length - 1]];
      ascAtkBonus = lastAsc.fight_prop_base_attack || lastAsc.fight_prop_base_atk || 0;
    }
    const baseAtkLv1 = Math.round(baseAtk * (atkModifier.levels?.['1'] || atkModifier.levels?.[1] || 1));
    const baseAtkLv90 = Math.round(baseAtk * (atkModifier.levels?.['90'] || atkModifier.levels?.[90] || 1) + ascAtkBonus);

    // 副属性
    const subInit = subProp.init_value || 0;
    const subKey = subProp.prop_type || '';
    const subName = SUB_PROP_NAMES[subKey] || subKey;
    // stats_modifier 的 key 是小写（如 fight_prop_critical_hurt），prop_type 是大写
    const subModifier = detail.stats_modifier?.[subKey.toLowerCase()] || {};
    const subValueLv1 = subKey === 'FIGHT_PROP_NONE' ? '0' : `${parseFloat((subInit * (subModifier.levels?.['1'] || subModifier.levels?.[1] || 1) * 100).toFixed(1))}%`;
    const subValueLv90 = subKey === 'FIGHT_PROP_NONE' ? '0' : `${parseFloat((subInit * (subModifier.levels?.['90'] || subModifier.levels?.[90] || 1) * 100).toFixed(1))}%`;

    // 精炼特效：比对 5 级 desc 中同位置 <color> 块，值不同则格式化为 [v1/v2/v3/v4/v5]
    const refData = detail.refinement || {};
    const ref1 = refData['1'] || refData[1] || {};
    let passiveDesc = '';
    let refinementStr = '';
    if (ref1.desc) {
      let desc = ref1.desc;
      // 收集 5 级的 desc
      const allDescs = [];
      for (let lv = 1; lv <= 5; lv++) {
        const r = refData[String(lv)] || refData[lv];
        allDescs.push((r && r.desc) ? r.desc : ref1.desc);
      }
      // 提取 level 1 的 <color> 块
      const colorRegex = /<color=#[0-9a-fA-F]+>([^<]+)<\/color>/g;
      const colorBlocks = [];
      let m;
      while ((m = colorRegex.exec(desc)) !== null) {
        colorBlocks.push({ full: m[0], value: m[1] });
      }
      // 对其他 4 个等级，同样提取 color 块
      const allLevelColors = [colorBlocks.map(c => c.value)];
      for (let lv = 1; lv < 5; lv++) {
        const lvColors = [];
        const lvRegex = /<color=#[0-9a-fA-F]+>([^<]+)<\/color>/g;
        let lm;
        while ((lm = lvRegex.exec(allDescs[lv])) !== null) {
          lvColors.push(lm[1]);
        }
        allLevelColors.push(lvColors);
      }
      // 对每个 color block 位置，逐段比较斜杠分隔的子值
      const replacements = [];
      for (let ci = 0; ci < colorBlocks.length; ci++) {
        const blockValues = allLevelColors.map(lc => (ci < lc.length ? lc[ci] : colorBlocks[ci].value));
        // 将每个等级的 block 值按 '/' 拆分
        const partsPerLevel = blockValues.map(v => v.split('/'));
        const partCount = partsPerLevel[0].length;
        // 检查所有等级的段数是否一致
        const consistent = partsPerLevel.every(p => p.length === partCount);
        if (!consistent) {
          // 段数不一致，退化为整体替换
          const allSame = blockValues.every(v => v === blockValues[0]);
          if (!allSame) {
            const block = colorBlocks[ci];
            const newContent = `[${blockValues.join('/')}]`;
            replacements.push({ full: block.full, value: block.value, replacement: block.full.replace(block.value, newContent) });
          }
          continue;
        }
        // 逐段比较
        const newParts = [];
        let hasChange = false;
        for (let pi = 0; pi < partCount; pi++) {
          const partValues = partsPerLevel.map(p => p[pi]);
          const partAllSame = partValues.every(v => v === partValues[0]);
          if (partAllSame) {
            newParts.push(partValues[0]);
          } else {
            newParts.push(`[${partValues.join('/')}]`);
            hasChange = true;
          }
        }
        if (hasChange) {
          const block = colorBlocks[ci];
          const newContent = newParts.join('/');
          replacements.push({ full: block.full, value: block.value, replacement: block.full.replace(block.value, newContent) });
        }
      }
      // 应用替换（从后往前）
      for (let ri = replacements.length - 1; ri >= 0; ri--) {
        const r = replacements[ri];
        desc = desc.replace(r.full, r.replacement);
      }
      passiveDesc = convertColorMarkup(desc);
    }

    const iconName = detail.icon || info?.icon || '';
    const gachaIconName = iconName.replace('UI_EquipIcon_', 'UI_Gacha_EquipIcon_');

    const result = {
      id: Number(weaponId),         // nanoka.cc 的正确武器 ID
      db_id: dbId,                  // 原数据库 ID（可能不同，供前端更新用）
      name_zh: detail.name || info?.zh || weaponName,
      name_en: resolvedNameEn,
      rarity: detail.rarity || info?.rank || 4,
      weapon_type: WEAPON_TYPE_MAP[detail.weapon_type] || 0,
      base_atk: baseAtkLv1,
      max_base_atk: baseAtkLv90,
      secondary_stat: subName,
      secondary_stat_value: subValueLv1,
      max_secondary_stat_value: subValueLv90,
      passive_name_zh: ref1.name || '',
      passive_description_zh: passiveDesc,
      refinement: refinementStr,
      story_zh: '',  // 背景故事由第 7 步从 GitLab Readable 抓取填充
      description_zh: convertColorMarkup(detail.desc || ''),  // 武器简介
      images: {
        icon: iconName,              // 装备图标 UI_EquipIcon_*
        simple: gachaIconName,       // 武器大图 UI_Gacha_EquipIcon_*
        icon_url: iconName ? `https://static.nanoka.cc/assets/gi/${iconName}.webp` : '',
        simple_url: iconName ? `https://static.nanoka.cc/assets/gi/${gachaIconName}.webp` : '',
      },
      ascension_materials: [],
    };

    // 5. 解析突破材料
    if (detail.materials) {
      const matMap = new Map();
      for (const [, asc] of Object.entries(detail.materials)) {
        if (asc.mats) {
          for (const mat of asc.mats) {
            if (mat.id) {
              const existing = matMap.get(mat.id);
              const qty = mat.count || 1;
              if (existing) {
                existing.quantity = Math.max(existing.quantity, qty);
              } else {
                const itemInfo = items[mat.id] || {};
                const rarity = mat.rank || itemInfo.rank || 1;
                matMap.set(mat.id, {
                  material_id: mat.id,
                  material_name: mat.name || itemInfo.name || '',
                  material_name_en: itemInfo.name || '',  // 中文名兜底（不再单独加载 en 版以提速）
                  material_type: mapWeaponMatType(itemInfo, rarity),
                  rarity: rarity,
                  description: convertColorMarkup(itemInfo.desc || ''),
                  source: (itemInfo.source_list || []).join('；'),
                  image: itemInfo.icon || '',
                  quantity: qty,
                });
              }
            }
          }
        }
      }
      result.ascension_materials = [...matMap.values()];
    }

    // 6. 下载武器图片（后台异步，不阻塞结果返回）
    const imagesDir = dbDir ? getImagesDir(dbDir) : null;
    if (imagesDir && result.images.icon_url) {
      downloadImage(result.images.icon_url, iconName, 'webp').catch(() => {
        // nanoka 失败，尝试 lunaris 备用
        const lunarisUrl = `https://api.lunaris.moe/data/assets/weapongacha/${gachaIconName}.webp`;
        downloadImage(lunarisUrl, iconName, 'webp').catch(() => {});
      });
    }
    if (imagesDir && result.images.simple_url && result.images.simple_url !== result.images.icon_url) {
      downloadImage(result.images.simple_url, gachaIconName, 'webp').catch(() => {
        const lunarisUrl = `https://api.lunaris.moe/data/assets/weapongacha/${gachaIconName}.webp`;
        downloadImage(lunarisUrl, gachaIconName, 'webp').catch(() => {});
      });
    }

    // 7. 抓取背景故事（完整模式 + 非快速模式）
    if (crawlMode === 'full' && !fastMode && detail.story) {
      try {
        // 从 story 引用中提取故事文件名
        // 格式: { storyId: { zh: "ART/UI/Readable/CHS/Weapon11511", ... } }
        for (const [storyId, refs] of Object.entries(detail.story)) {
          const zhPath = refs.zh || '';
          const m = zhPath.match(/(Weapon\d+)/i);
          if (m) {
            const storyFile = m[1];
            const storyUrl = `https://gitlab.com/Dimbreath/AnimeGameData/-/raw/master/Readable/CHS/${storyFile}.txt`;
            const storyText = await fetchText(storyUrl);
            if (storyText && storyText.trim()) {
              result.story_zh = storyText.trim();
              break; // 只取第一个故事
            }
          }
        }
      } catch (e) {
        console.error('[crawl-weapon] story fetch failed:', e.message);
      }
    }

    // 8. 辅助源补空（玉璃 / 观测枢）：武器故事停更时主要靠这里兜底
    try {
      const filled = await auxSources.supplementWeapon(result, options);
      if (filled.length > 0) console.log('[crawl-weapon] 辅助源补充:', result.name_zh, filled.join(', '));
    } catch (e) {
      console.warn('[crawl-weapon] 辅助源补充失败:', e.message);
    }

    return { success: true, data: result };
  } catch (e) {
    console.error('[crawl-weapon] error:', e);
    return { success: false, error: e.message };
  }
});

// ── 角色查漏：比对 nanoka 全量角色目录与本地 characters 表 ──
ipcMain.handle('check-missing-characters', async () => {
  try {
    const version = await getDataVersion();
    const list = await getCharacterList();
    const ids = Object.entries(list)
      .filter(([id, info]) => /^\d+$/.test(id)
        && info.zh !== '旅行者'
        && (info.rank === 'QUALITY_ORANGE' || info.rank === 'QUALITY_PURPLE'))
      .map(([id]) => Number(id))
      .sort((a, b) => a - b);

    const names = {};
    for (const id of ids) {
      const info = list[id];
      names[id] = {
        zh: info.zh || '',
        en: info.en || '',
        element: info.element || '',
        rank: info.rank || '',
      };
    }

    return { success: true, total: ids.length, ids, names, version, versionFallback: _dataVersionFallback };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── 武器查漏：检查数据库中缺少的武器 ──
ipcMain.handle('check-missing-weapons', async () => {
  try {
    const version = await getDataVersion();
    const list = await getWeaponList();
    const allIds = Object.keys(list).filter(id => {
      const info = list[id];
      // 排除非武器条目
      return info.rank >= 1;
    });

    // 构建 id → { zh, en } 名称映射，供查漏模式使用
    const names = {};
    for (const id of allIds) {
      const info = list[id];
      names[id] = { zh: info.zh || '', en: info.en || '' };
    }

    return { success: true, total: allIds.length, ids: allIds.map(Number), names, version, versionFallback: _dataVersionFallback };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── 圣遗物列表（从 nanoka.cc 获取）──
let _cachedArtifactList = null;

async function getArtifactList() {
  if (_cachedArtifactList) return _cachedArtifactList;
  const version = await getDataVersion();
  _cachedArtifactList = await fetchWithRetry(`https://static.nanoka.cc/gi/${version}/artifact.json`);
  console.log('[getArtifactList] loaded, count:', Object.keys(_cachedArtifactList).length);
  return _cachedArtifactList;
}

async function findArtifactId(name) {
  const list = await getArtifactList();
  // 精确匹配中文名（取 set 中第一个 affix 的 name.zh）
  for (const [id, info] of Object.entries(list)) {
    const firstAffix = Object.values(info.set || {})[0];
    const zhName = firstAffix?.name?.zh || '';
    if (zhName === name) {
      return { id: Number(id), info };
    }
  }
  // 模糊匹配
  for (const [id, info] of Object.entries(list)) {
    const firstAffix = Object.values(info.set || {})[0];
    const zhName = firstAffix?.name?.zh || '';
    if (zhName.includes(name)) {
      return { id: Number(id), info };
    }
  }
  return null;
}

// ── 圣遗物爬虫 ──
ipcMain.handle('crawl-artifact', async (_event, artifactName, options = {}) => {
  const { fastMode = false, crawlMode = 'full' } = options;
  try {
    // 1. 查找圣遗物ID
    let artifactId, info;
    const found = await findArtifactId(artifactName);
    if (found) {
      artifactId = found.id;
      info = found.info;
    } else if (options.artifactId) {
      const list = await getArtifactList();
      const item = list[String(options.artifactId)];
      if (item) {
        artifactId = Number(options.artifactId);
        info = item;
      } else {
        return { success: false, error: `未找到圣遗物: ${artifactName}` };
      }
    } else {
      return { success: false, error: `未找到圣遗物: ${artifactName}` };
    }

    // 2. 获取圣遗物详细信息
    const version = await getDataVersion();
    const detailUrl = `https://static.nanoka.cc/gi/${version}/zh/artifact/${artifactId}.json`;
    let detail = null;
    try {
      console.log('[crawl-artifact] trying:', detailUrl);
      detail = await fetchJson(detailUrl);
    } catch (e) {
      console.log('[crawl-artifact] failed:', detailUrl, e.message);
    }
    if (!detail) {
      return { success: false, error: `无法获取圣遗物 ${artifactId}（${artifactName}）的详情数据` };
    }

    // 3. 解析基础信息
    const maxRarity = detail.rank ? Math.max(...detail.rank) : 5;

    // 4. 解析套装效果（affix_id 末尾：0=2件套, 1=4件套）
    let twoPieceBonus = '';
    let fourPieceBonus = '';
    if (detail.affix) {
      for (const affix of detail.affix) {
        const lastDigit = String(affix.affix_id).slice(-1);
        if (lastDigit === '0') {
          twoPieceBonus = affix.desc || '';
        } else if (lastDigit === '1') {
          fourPieceBonus = affix.desc || '';
        }
      }
    }

    // 5. 解析部件信息
    // equip 映射：bracer=生之花(_4), necklace=死之羽(_2), shoes=时之沙(_5), ring=空之杯(_1), dress=理之冠(_3)
    const parts = detail.parts || {};
    const pieceMap = {
      flower:  parts.equip_bracer,
      plume:   parts.equip_necklace,
      sands:   parts.equip_shoes,
      goblet:  parts.equip_ring,
      circlet: parts.equip_dress,
    };

    const result = {
      id: artifactId,
      name_zh: '',
      name_en: '',
      max_rarity: maxRarity,
      description_zh: '',
      two_piece_bonus: twoPieceBonus,
      four_piece_bonus: fourPieceBonus,
      flower_name_zh: pieceMap.flower?.name || '',
      plume_name_zh: pieceMap.plume?.name || '',
      sands_name_zh: pieceMap.sands?.name || '',
      goblet_name_zh: pieceMap.goblet?.name || '',
      circlet_name_zh: pieceMap.circlet?.name || '',
      flower_description_zh: '',
      plume_description_zh: '',
      sands_description_zh: '',
      goblet_description_zh: '',
      circlet_description_zh: '',
      story_zh: '',
      flower_story_zh: '',
      plume_story_zh: '',
      sands_story_zh: '',
      goblet_story_zh: '',
      circlet_story_zh: '',
      image: '',
      flower_image: '',
      plume_image: '',
      sands_image: '',
      goblet_image: '',
      circlet_image: '',
    };

    // 从 affix 或 list 中取名称
    if (detail.affix && detail.affix.length > 0) {
      result.name_zh = detail.affix[0].name || '';
    }
    if (!result.name_zh) {
      const firstAffix = Object.values(info?.set || {})[0];
      result.name_zh = firstAffix?.name?.zh || artifactName;
    }
    const firstAffix = Object.values(info?.set || {})[0];
    result.name_en = firstAffix?.name?.en || '';

    // 部件描述（过滤占位文本）
    for (const key of ['flower', 'plume', 'sands', 'goblet', 'circlet']) {
      const part = pieceMap[key];
      if (part?.desc && part.desc !== '烟绯专用') {
        result[`${key}_description_zh`] = part.desc;
      }
    }

    // 6. 处理图片
    const iconMap = {
      flower:  pieceMap.flower?.icon,
      plume:   pieceMap.plume?.icon,
      sands:   pieceMap.sands?.icon,
      goblet:  pieceMap.goblet?.icon,
      circlet: pieceMap.circlet?.icon,
    };
    for (const [key, iconName] of Object.entries(iconMap)) {
      if (iconName) {
        const imgFile = `${iconName}.webp`;
        result[`${key}_image`] = imgFile;
        if (key === 'flower') result.image = imgFile;
      }
    }
    // 如果没有生之花图片，套装图片回退到理之冠
    if (!result.image && result.circlet_image) {
      result.image = result.circlet_image;
    }

    // 7. 图片不在这里下载：渲染进程保存时统一走 `download-material-image`
    // （Chromium 栈 + 并发闸 + 瞬时错误重试 + 可读报错）。以前这里再 fire-and-forget
    // 下载一次，等于每张部件图并发两遍裸 Node 请求，失败还被 .catch(() => {}) 吞掉，
    // 结果就是"圣遗物图标下载失败却没有任何日志"。

    // 8. 抓取部件故事（完整模式 + 非快速模式，并行拉取，10 秒超时）
    if (crawlMode === 'full' && !fastMode) {
      const storyFetches = [];
      for (const key of ['flower', 'plume', 'sands', 'goblet', 'circlet']) {
        const part = pieceMap[key];
        if (!part?.story) continue;
        for (const [, refs] of Object.entries(part.story)) {
          const zhPath = refs.zh || '';
          const m = zhPath.match(/(Relic\d+_\d+)/i);
          if (m) {
            const storyFile = m[1];
            const storyUrl = `https://gitlab.com/Dimbreath/AnimeGameData/-/raw/master/Readable/CHS/${storyFile}.txt`;
            storyFetches.push(
              fetchText(storyUrl)
                .then(text => {
                  if (text && text.trim()) {
                    result[`${key}_story_zh`] = text.trim();
                  }
                })
                .catch(e => {
                  console.error(`[crawl-artifact] story fetch failed for ${key} (${storyFile}):`, e.message);
                })
            );
          }
        }
      }
      // 并行等待，但最多 10 秒 — 超时的故事静默跳过
      if (storyFetches.length > 0) {
        const timeout = new Promise(resolve => setTimeout(resolve, 10000));
        await Promise.race([Promise.all(storyFetches), timeout]);
        const done = storyFetches.filter(f => f.isResolved !== false).length;
        console.log(`[crawl-artifact] fetched ${done}/${storyFetches.length} piece stories`);
      }
    }

    // 9. 辅助源补空（玉璃 / 观测枢）
    try {
      const filled = await auxSources.supplementArtifact(result, options);
      if (filled.length > 0) console.log('[crawl-artifact] 辅助源补充:', result.name_zh, filled.join(', '));
    } catch (e) {
      console.warn('[crawl-artifact] 辅助源补充失败:', e.message);
    }

    return { success: true, data: result };
  } catch (e) {
    console.error('[crawl-artifact] error:', e);
    return { success: false, error: e.message };
  }
});

// ── 圣遗物查漏：检查数据库中缺少的圣遗物 ──
ipcMain.handle('check-missing-artifacts', async () => {
  try {
    const list = await getArtifactList();
    const allIds = Object.keys(list).filter(id => {
      const info = list[id];
      return info.rank && info.rank.length > 0;
    });

    const names = {};
    for (const id of allIds) {
      const info = list[id];
      const firstAffix = Object.values(info.set || {})[0];
      names[id] = { zh: firstAffix?.name?.zh || '', en: firstAffix?.name?.en || '' };
    }

    return { success: true, total: allIds.length, ids: allIds.map(Number), names };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ═══════════════════════════════════════════════════════════
// 食物爬虫
//   · 主体数据：nanoka 静态数据 zh/item_all.json（type === '食物'），
//     按「奇怪的 / 普通 / 美味的」三形态合并为一条食物记录。
//   · 烹饪材料与数量：nanoka 没有这部分数据，从 bilibili wiki
//     （wiki.biligame.com/ys）的 {{食物图鉴新}} 模板「所需食材」字段补充；
//     失败时回退米游社观测枢。
// ═══════════════════════════════════════════════════════════

const FOOD_VARIANT_PREFIXES = [['美味的', 'tasty'], ['奇怪的', 'weird']];
// nanoka 里未实装/占位的条目名为「？？？」「???」等，整条跳过
const FOOD_PLACEHOLDER_NAME_RE = /^[?？\s]*$/;

/** 「美味的黄金蟹」→ { base: '黄金蟹', kind: 'tasty' } */
function splitFoodVariantName(name) {
  const n = String(name || '').trim();
  for (const [prefix, kind] of FOOD_VARIANT_PREFIXES) {
    if (n.startsWith(prefix)) return { base: n.slice(prefix.length).trim(), kind };
  }
  return { base: n, kind: 'normal' };
}

/** 同一格里的多个候选（重复实装条目）择优：先看是不是真正的料理，再看与基准 ID 的距离 */
function pickFoodCandidate(candidates, anchorId) {
  if (!candidates || candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];
  const anchor = anchorId != null ? Number(anchorId) : null;
  const score = (c) => {
    const info = c.info || {};
    let s = 0;
    if (info.material_type !== 'MATERIAL_FOOD') s += 100;              // 食谱/任务道具残留在前
    if (/^UI_ItemIcon_Recipe_/.test(info.icon || '')) s += 10;
    if (anchor != null) s += Math.min(9, Math.abs(Number(c.id) - anchor) / 100);
    return s;
  };
  return [...candidates].sort((a, b) => score(a) - score(b))[0];
}

// ── 食物目录（分组后的完整列表，进程内缓存）──
let _cachedFoodCatalog = null;
let _cachedIngredientIndex = null;

async function getFoodCatalog() {
  if (_cachedFoodCatalog) return _cachedFoodCatalog;
  const items = await getItemAll();
  let itemsEn = {};
  try { itemsEn = await getItemAllEn(); } catch (_) { itemsEn = {}; }

  const groups = new Map();          // base name → { base, variants: Map(kind → [candidates]) }
  const byVariantId = new Map();     // 任意形态 ID → base name

  for (const [id, info] of Object.entries(items)) {
    if (!info || info.type !== '食物') continue;
    const name = String(info.name || '').trim();
    if (!name || FOOD_PLACEHOLDER_NAME_RE.test(name)) continue;
    const { base, kind } = splitFoodVariantName(name);
    if (!base || FOOD_PLACEHOLDER_NAME_RE.test(base)) continue;
    if (!groups.has(base)) groups.set(base, { base, variants: new Map() });
    const g = groups.get(base);
    if (!g.variants.has(kind)) g.variants.set(kind, []);
    g.variants.get(kind).push({ id, info });
    byVariantId.set(String(id), base);
  }

  const entries = [];
  const byId = new Map();
  const byName = new Map();
  for (const g of groups.values()) {
    const normalPick = pickFoodCandidate(g.variants.get('normal'), null);
    if (!normalPick) continue;                       // 没有普通形态的组不成立
    const anchor = Number(normalPick.id);
    const picked = { normal: normalPick };
    for (const kind of ['tasty', 'weird']) {
      const c = pickFoodCandidate(g.variants.get(kind), anchor);
      if (c) picked[kind] = c;
    }
    const hasVariants = !!(picked.tasty && picked.weird);
    const entry = {
      base: g.base,
      id: String(normalPick.id),
      anchor,
      hasVariants,
      normal: picked.normal,
      tasty: picked.tasty || null,
      weird: picked.weird || null,
      en: (itemsEn[String(normalPick.id)] || {}).name || '',
    };
    entries.push(entry);
    byId.set(String(entry.id), entry);
    byName.set(g.base, entry);
  }

  entries.sort((a, b) => a.anchor - b.anchor);
  _cachedFoodCatalog = { entries, byId, byName, byVariantId, items, itemsEn };
  console.log('[getFoodCatalog] groups:', entries.length, '/ raw food items:', byVariantId.size,
    '/ with variants:', entries.filter(e => e.hasVariants).length);
  return _cachedFoodCatalog;
}

/** 食材名称 → nanoka 物品条目（用于把 wiki 的「所需食材」落到 materials 表） */
async function getIngredientIndex() {
  if (_cachedIngredientIndex) return _cachedIngredientIndex;
  const items = await getItemAll();
  let itemsEn = {};
  try { itemsEn = await getItemAllEn(); } catch (_) { itemsEn = {}; }
  const priority = (t) => {
    const s = String(t || '');
    if (s === '食材') return 0;
    if (s === '食物') return 1;
    if (s.endsWith('区域特产')) return 2;
    if (s === '素材') return 3;
    if (s === '鱼') return 4;
    return 5;
  };
  const index = new Map();
  for (const [id, info] of Object.entries(items)) {
    if (!info || !info.name) continue;
    const name = String(info.name).trim();
    if (!name || FOOD_PLACEHOLDER_NAME_RE.test(name)) continue;
    const cur = index.get(name);
    if (!cur || priority(info.type) < priority(cur.info.type)) index.set(name, { id, info });
  }
  // 英文名索引（wiki 偶有英文/别名条目时兜底）
  _cachedIngredientIndex = { byName: index, items, itemsEn };
  return _cachedIngredientIndex;
}

// ── bilibili wiki：{{食物图鉴新}} 模板解析 ──

/** 去掉 wikitext 里的 HTML 注释 */
function stripWikiComments(text) {
  return String(text || '').replace(/<!--[\s\S]*?-->/g, '');
}

/** 解析模板参数：|键=值（值可跨行，遇到下一个 |键= 或 }} 结束） */
function parseWikiTemplateFields(text) {
  const clean = stripWikiComments(text);
  const out = {};
  let key = null;
  for (const rawLine of clean.split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    const m = /^\s*\|([^=|{}\n]+)=(.*)$/.exec(line);
    if (m) { key = m[1].trim(); out[key] = m[2]; continue; }
    if (/^\s*[{}]/.test(line)) { key = null; continue; }
    if (key && line.trim()) out[key] += '\n' + line;
  }
  for (const k of Object.keys(out)) out[k] = out[k].trim();
  const regionM = /\{\{[^}]*所属国家\s*=\s*([^}|]+)/.exec(clean);
  if (regionM) out['所属国家'] = regionM[1].trim();
  return out;
}

/** 「无」「—」「暂无」这类占位值不是材料名（观测枢对不可烹饪的条目就是这么填的） */
const FOOD_EMPTY_FIELD_RE = /^(无|沒有|没有|暂无|無|none|null|n\/a|—+|-+|\/|×|x|0)$/i;

/** 「鸟蛋*5、面粉*5、螃蟹*4、盐*2」→ [{name, quantity}] */
function parseWikiIngredients(text) {
  const clean = stripWikiComments(text).replace(/<br\s*\/?>/gi, '、');
  const out = [];
  for (const raw of clean.split(/[、,，;；\n]/)) {
    const part = raw.trim().replace(/^[·・\-—]+|[·・\-—]+$/g, '').trim();
    if (!part) continue;
    if (FOOD_EMPTY_FIELD_RE.test(part)) continue;
    const m = /^(.+?)\s*[*×xX]\s*(\d+)\s*$/.exec(part);
    if (m) out.push({ name: m[1].trim(), quantity: Number(m[2]) });
    else out.push({ name: part, quantity: null });
  }
  return out.filter(i => i.name && !FOOD_PLACEHOLDER_NAME_RE.test(i.name) && !FOOD_EMPTY_FIELD_RE.test(i.name));
}

const WIKI_API = 'https://wiki.biligame.com/ys/api.php';

/** 批量取 wiki 页面 wikitext：titles → 已解析的模板字段（每批 40 条，含重定向） */
async function fetchWikiFoodPages(titles) {
  const result = new Map();
  const list = [...new Set((titles || []).filter(Boolean))];
  const BATCH = 40;
  for (let i = 0; i < list.length; i += BATCH) {
    const batch = list.slice(i, i + BATCH);
    const url = `${WIKI_API}?action=query&prop=revisions&rvprop=content&rvslots=main&format=json&redirects=1&titles=`
      + encodeURIComponent(batch.join('|'));
    let data;
    try {
      data = await fetchJson(url, 45000);
    } catch (e) {
      console.warn('[crawl-food] wiki batch failed:', e.message);
      continue;
    }
    const pages = (data && data.query && data.query.pages) || {};
    const redirects = (data && data.query && data.query.redirects) || [];
    const redirectMap = new Map(redirects.map(r => [r.from, r.to]));
    for (const page of Object.values(pages)) {
      const title = page.title;
      if (page.missing !== undefined) continue;
      const content = page.revisions?.[0]?.slots?.main?.['*'] || '';
      if (!content) continue;
      const fields = parseWikiTemplateFields(content);
      result.set(title, fields);
    }
    // 重定向来源也指向同一份字段
    for (const [from, to] of redirectMap) {
      if (result.has(to)) result.set(from, result.get(to));
    }
  }
  return result;
}

// ── 备选数据源：米游社观测枢（baike.mihoyo.com/ys/obc/channel/map/189/21）──
// bilibili wiki 没有配方（或页面不存在）时用它补烹饪材料与三形态文案。
// 列表一次返回全部条目；详情需按 content_id 逐条取（因此只在必要时调用）。
const MIHOYO_FOOD_LIST_API = 'https://api-static.mihoyo.com/common/blackboard/ys_obc/v1/home/content/list?app_sn=ys_obc&channel_id=21';
const MIHOYO_ENTRY_API = 'https://act-api-takumi-static.mihoyo.com/hoyowiki/genshin/wapi/entry_page?entry_page_id=';
// 搜索接口：特殊料理在「食物」频道没有独立条目页（只作为基础菜页里的一个形态），
// 按料理名搜索会命中它所属的基础菜条目 —— 这是自动补「特殊料理 → 料理原型」的唯一来源。
const MIHOYO_SEARCH_API = 'https://act-api-takumi-static.mihoyo.com/hoyowiki/genshin/wapi/search?keyword=';
let _cachedMihoyoFoodIndex = null;

async function getMihoyoFoodIndex() {
  if (_cachedMihoyoFoodIndex) return _cachedMihoyoFoodIndex;
  const map = new Map();
  try {
    const data = await fetchJson(MIHOYO_FOOD_LIST_API, 45000);
    const channel = data && data.data && data.data.list && data.data.list[0];
    for (const item of (channel && channel.list) || []) {
      const title = String(item.title || '').trim();
      if (!title) continue;
      map.set(title, item.content_id);
      const alias = String(item.alias_name || '').trim();
      if (alias && !map.has(alias)) map.set(alias, item.content_id);
    }
    console.log('[crawl-food] mihoyo index loaded:', map.size);
  } catch (e) {
    console.warn('[crawl-food] mihoyo list failed:', e.message);
  }
  _cachedMihoyoFoodIndex = map;
  return map;
}

/**
 * 观测枢搜索 → 料理名所属的「食物」条目页。
 *
 * 特殊料理（如「应急防御墙」）在食物频道没有自己的 content_id，索引里查不到；
 * 但搜索会返回它被收录进的那道基础菜（格鲁波夫黑列巴）—— 该页面的形态列表里
 * 就嵌着这条特殊料理，「获得方式」写着「使用角色X烹饪Y」。
 *
 * @returns {Promise<{contentId: string, pageName: string}|null>}
 */
async function searchMihoyoFoodPage(title) {
  const kw = String(title || '').trim();
  if (!kw) return null;
  try {
    const data = await fetchJson(`${MIHOYO_SEARCH_API}${encodeURIComponent(kw)}`, 30000);
    for (const hit of (data && data.data && data.data.list) || []) {
      const menus = Array.isArray(hit.menus) ? hit.menus : [];
      if (!menus.some(m => String((m && m.name) || '') === '食物')) continue;
      const contentId = hit.entry_page_id;
      if (!contentId) continue;
      // 命中词高亮会带 <em> 标签，页面名要还原成纯文本
      const pageName = String(hit.name || '').replace(/<[^>]+>/g, '').trim();
      if (!pageName) continue;
      return { contentId: String(contentId), pageName };
    }
  } catch (e) {
    console.warn('[crawl-food] mihoyo search failed:', kw, e.message);
  }
  return null;
}

/**
 * 观测枢的食材 HTML → [{name, quantity}]
 *
 * 每个食材是一个带 data-entry-* 属性的 span：
 *   <span class="custom-entry-wrapper" data-entry-name="鸟蛋" data-entry-amount="5">…</span>
 * 不能走"去标签取文本"：这些 span 之间没有分隔符，剥完标签会得到
 * 「鸟蛋*5面粉*5螃蟹*4盐*2」这样连成一串的字符串。
 */
function parseMihoyoIngredients(html) {
  const src = String(html || '');
  const out = [];
  const wrapperRe = /<span[^>]*custom-entry-wrapper[^>]*>/gi;
  let m;
  while ((m = wrapperRe.exec(src))) {
    const tag = m[0];
    const nameM = /data-entry-name="([^"]*)"/i.exec(tag);
    if (!nameM) continue;
    const name = nameM[1].trim();
    if (!name || FOOD_EMPTY_FIELD_RE.test(name)) continue;
    const amountM = /data-entry-amount="([^"]*)"/i.exec(tag);
    const qty = amountM ? Number(String(amountM[1]).replace(/[^\d.]/g, '')) : NaN;
    out.push({ name, quantity: Number.isFinite(qty) ? qty : null });
  }
  return out;
}

/** 条目正文里的 HTML 片段 → 纯文本（保留换行） */
function htmlFragmentToText(html) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .split('\n').map(s => s.trim()).filter(Boolean).join('\n')
    .trim();
}

/**
 * 观测枢「食物」条目 → 三形态文案 + 烹饪材料。
 * 数据在 modules[].components[] 里 component_id === 'material_base_info' 的 JSON 串中，
 * 每个形态一个组件（奇怪的X / X / 美味的X）。
 *
 * 索引里查不到时（特殊料理没有独立条目页）改用搜索接口定位它所属的基础菜页面，
 * 返回的 pageName 会与请求的 title 不同，调用方据此判断这是谁的特殊料理。
 */
async function fetchMihoyoFoodRecipe(title) {
  const index = await getMihoyoFoodIndex();
  const key = String(title || '').trim();
  let contentId = index.get(key);
  let pageName = key;
  if (!contentId) {
    const hit = await searchMihoyoFoodPage(key);
    if (!hit) return null;
    contentId = hit.contentId;
    pageName = hit.pageName;
  }
  try {
    const data = await fetchJson(`${MIHOYO_ENTRY_API}${contentId}`, 45000);
    const page = data && data.data && data.data.page;
    if (!page) return null;
    const variants = [];
    for (const mod of page.modules || []) {
      for (const comp of mod.components || []) {
        if (comp.component_id !== 'material_base_info') continue;
        let parsed;
        try { parsed = JSON.parse(comp.data); } catch (_) { continue; }
        const attr = {};
        for (const a of parsed.attr || []) {
          attr[String(a.key || '')] = htmlFragmentToText((a.value || []).join('\n'));
        }
        const materialHtml = (parsed.materials || {}).value || '';
        const structured = parseMihoyoIngredients(materialHtml);
        variants.push({
          name: String(parsed.name || '').trim(),
          description: attr['描述'] || '',
          effect: attr['使用效果'] || '',
          source: attr['获得方式'] || '',
          recipeSource: attr['食谱获得'] || '',
          materials: htmlFragmentToText(materialHtml),
          ingredients: structured.length > 0 ? structured : parseWikiIngredients(htmlFragmentToText(materialHtml)),
        });
      }
    }
    if (variants.length === 0) return null;
    return { contentId, pageName, variants };
  } catch (e) {
    console.warn('[crawl-food] mihoyo entry failed:', title, e.message);
    return null;
  }
}

/** wiki 模板 → 归一化字段（含三形态文案与烹饪材料） */function normalizeWikiFood(fields) {
  if (!fields || Object.keys(fields).length === 0) return null;
  const typeRaw = stripWikiComments(fields['类型'] || '').trim();
  return {
    title: fields['名称'] || '',
    rarity: Number(String(stripWikiComments(fields['稀有度'] || '')).replace(/[^\d]/g, '')) || null,
    category: stripWikiComments(fields['类别'] || '').trim(),
    type: typeRaw,
    ingredients: parseWikiIngredients(fields['所需食材'] || ''),
    introductions: {
      normal: stripWikiComments(fields['介绍'] || '').trim(),
      tasty: stripWikiComments(fields['完美介绍'] || '').trim(),
      weird: stripWikiComments(fields['失败介绍'] || '').trim(),
    },
    effects: {
      normal: stripWikiComments(fields['效果说明'] || '').trim(),
      tasty: stripWikiComments(fields['完美效果说明'] || '').trim(),
      weird: stripWikiComments(fields['失败效果说明'] || '').trim(),
    },
    recipeSource: stripWikiComments(fields['食谱获取方式'] || '').trim(),
    recipePrice: stripWikiComments(fields['食谱价格'] || fields['价格'] || '').trim(),
    source: stripWikiComments(fields['获取方式'] || '').trim(),
    specialChar: stripWikiComments(fields['特殊料理角色'] || '').trim(),
    specialty: stripWikiComments(fields['特殊料理'] || '').trim(),
    region: stripWikiComments(fields['所属国家'] || '').trim(),
  };
}

/** wiki 的「类型」+ nanoka 数据 → 食物分类 key（见 src/pages/FoodsPage.jsx 的 FOOD_TYPES） */
function classifyFoodType(entry, wiki) {
  const wt = String((wiki && wiki.type) || '');
  if (wt.includes('特殊料理')) return 'special';
  if (wt.includes('饮品')) return 'drink';
  if (wt.includes('活动料理')) return 'event';
  if (wt.includes('食材')) return 'ingredient';
  if (wt.includes('正常料理')) return 'dish';
  if (entry.hasVariants) return 'dish';
  const info = entry.normal.info || {};
  if (Number(info.rank) === 0) return 'ingredient';
  if (info.material_type === 'MATERIAL_FOOD') return 'dish';
  if (info.material_type === 'MATERIAL_NOTICE_ADD_HP') return 'ingredient';
  return 'other';
}

/** 食材的 nanoka type → materials.type（与材料板块的既有取值保持一致） */
function mapIngredientMaterialType(nanokaType) {
  const t = String(nanokaType || '');
  if (t === '食材' || t === '食物' || t === '鱼') return 'cooking';
  if (t.endsWith('区域特产')) return 'local_specialty';
  if (t === '素材' || t === '角色与武器培养素材') return 'common';
  return 'cooking';
}

function foodVariantPayload(picked, catalog, kind) {
  if (!picked) return null;
  const info = picked.info || {};
  const en = catalog.itemsEn[String(picked.id)] || {};
  return {
    kind,
    item_id: Number(picked.id),
    name_zh: info.name || '',
    name_en: en.name || '',
    description_zh: convertColorMarkup(info.desc || ''),
    effect: convertColorMarkup(info.effect || ''),
    image: info.icon ? `${info.icon}.png` : '',
    rarity: info.rank != null ? info.rank : null,
  };
}

/** 单条食物（分组 + wiki 字段）→ 渲染进程可直接落库的完整结构 */
function buildFoodPayload(entry, catalog, wiki, ingredientIndex, mihoyo) {
  const normal = entry.normal.info || {};
  const normalEn = catalog.itemsEn[String(entry.id)] || {};
  const variants = [foodVariantPayload(entry.normal, catalog, 'normal')];
  if (entry.weird) variants.push(foodVariantPayload(entry.weird, catalog, 'weird'));
  if (entry.tasty) variants.push(foodVariantPayload(entry.tasty, catalog, 'tasty'));
  // wiki 文案比 nanoka 更贴近游戏内三形态的差异描述，存在时优先
  if (wiki) {
    for (const v of variants) {
      const intro = wiki.introductions[v.kind];
      const eff = wiki.effects[v.kind];
      if (intro) v.description_zh = intro.replace(/<br\s*\/?>/gi, '\n');
      if (eff) v.effect = eff.replace(/<br\s*\/?>/gi, '\n');
    }
  }
  // 观测枢兜底：按形态名匹配（奇怪的X / X / 美味的X）
  const mihoyoByKind = new Map();
  if (mihoyo && Array.isArray(mihoyo.variants)) {
    for (const mv of mihoyo.variants) {
      const { base, kind } = splitFoodVariantName(mv.name);
      if (base === entry.base) mihoyoByKind.set(kind, mv);
    }
  }
  // 观测枢把「特殊料理」收在基础菜条目页里，没有独立页面：搜到的页面名 ≠ 当前条目名，
  // 就说明当前条目是那道基础菜的特殊料理。页内形态名就是料理名本身（不带 奇怪的/美味的 前缀），
  // 它的「获得方式」写着「使用角色X烹饪Y」——X 是特殊料理角色，Y 是料理原型。
  const mihoyoPageName = (mihoyo && mihoyo.pageName) || '';
  const mihoyoExact = mihoyo && Array.isArray(mihoyo.variants)
    ? mihoyo.variants.find(mv => String(mv.name || '').trim() === entry.base) || null
    : null;
  let specialFromMihoyo = null;
  if (mihoyoExact && mihoyoPageName && mihoyoPageName !== entry.base) {
    const m = /使用角色\s*([^\s，。；、]+)\s*烹饪\s*([^\s，。；、]+)/.exec(mihoyoExact.source || '');
    if (m) specialFromMihoyo = { char: m[1].trim(), prototype: m[2].trim() || mihoyoPageName };
  }
  for (const v of variants) {
    const mv = mihoyoByKind.get(v.kind);
    if (!mv) continue;
    if (!v.description_zh && mv.description) v.description_zh = mv.description;
    if (!v.effect && mv.effect) v.effect = mv.effect;
  }
  const normalVariant = variants.find(v => v.kind === 'normal') || variants[0];

  // 烹饪材料：bilibili wiki 优先，缺失时用观测枢
  const wikiIngredients = (wiki && wiki.ingredients) || [];
  const mihoyoPick = mihoyo ? (mihoyoByKind.get('normal') || mihoyoExact || mihoyo.variants[0] || {}) : null;
  // 优先用结构化解析出的食材；老数据没有该字段时再退化到文本解析
  const mihoyoIngredients = mihoyoPick
    ? (Array.isArray(mihoyoPick.ingredients) && mihoyoPick.ingredients.length > 0
      ? mihoyoPick.ingredients
      : parseWikiIngredients(mihoyoPick.materials || ''))
    : [];
  const ingredients = wikiIngredients.length > 0 ? wikiIngredients : mihoyoIngredients;
  const materialsSource = wikiIngredients.length > 0 ? 'biligame' : (mihoyoIngredients.length > 0 ? 'mihoyo' : 'none');

  const materials = [];
  const missingIngredients = [];
  for (const ing of ingredients) {
    const hit = ingredientIndex.byName.get(ing.name);
    if (!hit) { missingIngredients.push(ing.name); continue; }
    const info = hit.info || {};
    const en = ingredientIndex.itemsEn[String(hit.id)] || {};
    materials.push({
      material_id: Number(hit.id),
      material_name: info.name,
      material_name_en: en.name || '',
      material_type: mapIngredientMaterialType(info.type),
      rarity: info.rank != null ? info.rank : 1,
      description: convertColorMarkup(info.desc || ''),
      source: (info.source_list || []).join('；'),
      image: info.icon ? `${info.icon}.png` : '',
      icon: info.icon || '',
      quantity: ing.quantity != null ? String(ing.quantity) : '',
    });
  }

  // 观测枢识别出「挂在别的菜页下的形态」→ 这条就是特殊料理（wiki 缺页时也不至于落成 ingredient）
  const type = specialFromMihoyo ? 'special' : classifyFoodType(entry, wiki);
  const displayName = entry.base;
  const mihoyoNormal = mihoyoByKind.get('normal') || mihoyoExact;

  return {
    id: Number(entry.id),
    db_id: null,
    name_zh: displayName,
    name_en: normalEn.name || entry.en || '',
    rarity: wiki && wiki.rarity ? wiki.rarity : (normal.rank != null ? normal.rank : 1),
    type,
    category: (wiki && wiki.category) || '',
    region: (wiki && wiki.region) || '',
    description_zh: normalVariant ? normalVariant.description_zh : convertColorMarkup(normal.desc || ''),
    effect: normalVariant ? normalVariant.effect : convertColorMarkup(normal.effect || ''),
    source: (normal.source_list || []).join('；') || (wiki && wiki.source) || (mihoyoNormal && mihoyoNormal.source) || '',
    image: normal.icon ? `${normal.icon}.png` : '',
    has_variants: entry.hasVariants ? 1 : 0,
    recipe_source: (wiki && wiki.recipeSource) || (mihoyoNormal && mihoyoNormal.recipeSource) || '',
    recipe_price: (wiki && wiki.recipePrice) || '',
    special_char: (wiki && wiki.specialChar) || (specialFromMihoyo && specialFromMihoyo.char) || '',
    specialty: (wiki && wiki.specialty) || '',
    // 料理原型名：落库层据此把关联锚点（special_char/specialty）回填到那道基础菜身上
    prototype_name: (specialFromMihoyo && specialFromMihoyo.prototype) || '',
    wiki_title: (wiki && wiki.title) || displayName,
    images: {
      icon: normal.icon || '',
      icon_url: normal.icon ? `https://static.nanoka.cc/assets/gi/${normal.icon}.webp` : '',
    },
    variants,
    materials,
    materials_source: materialsSource,
    missing_ingredients: missingIngredients,
    wiki_found: !!(wiki && Object.keys(wiki).length),
    mihoyo_found: !!mihoyo,
  };
}

/** 按名称/ID 解析目录条目（ID 可以是任意形态的 item id） */
function resolveFoodEntry(catalog, foodName, foodId) {
  if (foodId != null && foodId !== '') {
    const hit = catalog.byId.get(String(foodId));
    if (hit) return hit;
    const base = catalog.byVariantId.get(String(foodId));
    if (base) return catalog.byName.get(base) || null;
  }
  const name = String(foodName || '').trim();
  if (!name) return null;
  if (catalog.byName.has(name)) return catalog.byName.get(name);
  // 传入的可能是「美味的 X」这类派生形态名
  const { base } = splitFoodVariantName(name);
  if (catalog.byName.has(base)) return catalog.byName.get(base);
  // 去掉「食谱：」前缀与括号注释后再试
  const stripped = name.replace(/^食谱[:：]/, '').replace(/[（(].*?[)）]/g, '').trim();
  if (stripped && catalog.byName.has(stripped)) return catalog.byName.get(stripped);
  for (const [k, v] of catalog.byName) {
    if (k.includes(base) || base.includes(k)) return v;
  }
  return null;
}

// ── 食物爬虫：单条 ──
// ═══════════════════════════════════════════════════════════
// 材料爬虫（背包板块 · 单条目更新）
//   · 只更新当前打开的材料条目，用 nanoka 的 item_all 补全中文名 / 英文名 /
//     稀有度 / 说明 / 获取来源 / 图标；类型、用途、排序保持不动（类型有单独的
//     「类型修复」工具，跨条目分类不在单条爬虫的职责里）。
//   · 复用角色爬虫已经拉取过的 item_all 数据，不额外访问 wiki。
// ═══════════════════════════════════════════════════════════
ipcMain.handle('crawl-material', async (_event, materialId, name, options = {}) => {
  try {
    const items = await getItemAll();
    // 英文目录只用于补 name_en，拉取失败时不要连中文正文一起失败
    let itemsEn = {};
    try {
      itemsEn = await getItemAllEn();
    } catch (e) {
      console.warn('[crawl-material] 英文目录获取失败，保留原英文名:', e.message);
    }
    let key = materialId != null && materialId !== '' ? String(materialId) : '';
    let info = key ? items[key] : null;
    if (!info && name) {
      key = Object.keys(items).find(k => items[k] && items[k].name === name) || '';
      info = key ? items[key] : null;
    }
    if (!info) return { success: false, error: `未找到材料: ${name || materialId}` };

    const en = itemsEn[key] || {};
    const sourceList = Array.isArray(info.source_list) ? info.source_list : [];
    const data = {
      id: Number(key) || null,
      name_zh: info.name || '',
      name_en: en.name || '',
      // rank 缺失时不猜 1：落库层会跳过空稀有度，避免把已有的 4/5 星降成 1 星
      rarity: Number(info.rank) || null,
      description: convertColorMarkup(info.desc || ''),
      source: sourceList.filter(Boolean).join('；'),
      icon: info.icon || '',
      // 仅供日志/排错，落库时不写 type
      type: info.type || '',
    };
    try {
      const filled = await auxSources.supplementMaterial(data, options);
      if (filled.length > 0) console.log('[crawl-material] 辅助源补充:', data.name_zh, filled.join(', '));
    } catch (e) {
      console.warn('[crawl-material] 辅助源补充失败:', e.message);
    }
    console.log('[crawl-material]', key, data.name_zh, 'icon:', data.icon || '(none)');
    return { success: true, data };
  } catch (e) {
    console.error('[crawl-material] error:', e.message);
    return { success: false, error: e.message };
  }
});

ipcMain.handle('crawl-food', async (_event, foodName, options = {}) => {
  try {
    const catalog = await getFoodCatalog();
    const entry = resolveFoodEntry(catalog, foodName, options.foodId);
    if (!entry) return { success: false, error: `未找到食物: ${foodName || options.foodId}` };
    const ingredientIndex = await getIngredientIndex();
    // options.source：'auto'（默认，wiki 优先、观测枢兜底）/ 'biligame' / 'mihoyo'
    const source = options.source || 'auto';
    let wiki = null;
    let mihoyo = null;
    if (options.withWiki !== false && source !== 'mihoyo') {
      const pages = await fetchWikiFoodPages([entry.base]);
      wiki = normalizeWikiFood(pages.get(entry.base));
    }
    // bilibili wiki 没有配方时回退观测枢（逐条请求，所以只在必要时发）
    if (options.withWiki !== false && source !== 'biligame' && (!wiki || wiki.ingredients.length === 0)) {
      mihoyo = await fetchMihoyoFoodRecipe(entry.base);
    }
    const data = buildFoodPayload(entry, catalog, wiki, ingredientIndex, mihoyo);
    data.db_id = options.foodId != null ? options.foodId : null;
    console.log('[crawl-food]', entry.base, '| variants:', data.variants.length,
      '| materials:', data.materials.length, `(${data.materials_source})`, '| wiki:', data.wiki_found, '| mihoyo:', data.mihoyo_found);
    return { success: true, data };
  } catch (e) {
    console.error('[crawl-food] error:', e);
    return { success: false, error: e.message };
  }
});

// ── 食物爬虫：批量（多选批量爬取 / 查漏补缺共用；wiki 按批合并请求）──
ipcMain.handle('crawl-foods', async (_event, requests, options = {}) => {
  try {
    const list = Array.isArray(requests) ? requests : [];
    if (list.length === 0) return { success: true, results: [] };
    const catalog = await getFoodCatalog();
    const ingredientIndex = await getIngredientIndex();

    const resolved = [];
    for (const req of list) {
      const name = typeof req === 'string' ? req : (req && req.name);
      const foodId = typeof req === 'string' ? null : (req && req.id);
      const entry = resolveFoodEntry(catalog, name, foodId);
      resolved.push({ req, entry });
    }

    const source = options.source || 'auto';
    let wikiPages = new Map();
    if (options.withWiki !== false && source !== 'mihoyo') {
      const titles = resolved.filter(r => r.entry).map(r => r.entry.base);
      wikiPages = await fetchWikiFoodPages(titles);
    }

    const results = [];
    for (const { req, entry } of resolved) {
      const name = typeof req === 'string' ? req : (req && req.name);
      const foodId = typeof req === 'string' ? null : (req && req.id);
      if (!entry) { results.push({ success: false, error: `未找到食物: ${name || foodId}`, request: req }); continue; }
      const wiki = (options.withWiki === false || source === 'mihoyo') ? null : normalizeWikiFood(wikiPages.get(entry.base));
      // wiki 没给出配方时，逐条回退观测枢（串行，避免把对方接口打爆）
      let mihoyo = null;
      if (options.withWiki !== false && source !== 'biligame' && (!wiki || wiki.ingredients.length === 0)) {
        mihoyo = await fetchMihoyoFoodRecipe(entry.base);
      }
      const data = buildFoodPayload(entry, catalog, wiki, ingredientIndex, mihoyo);
      data.db_id = foodId != null ? foodId : null;
      results.push({ success: true, data, request: req });
    }
    console.log('[crawl-foods] done:', results.filter(r => r.success).length, '/', results.length);
    return { success: true, results };
  } catch (e) {
    console.error('[crawl-foods] error:', e);
    return { success: false, error: e.message };
  }
});

// ── 食物查漏：返回线上全部食物条目，供渲染进程与数据库比对 ──
ipcMain.handle('check-missing-foods', async () => {
  try {
    const catalog = await getFoodCatalog();
    const ids = [];
    const names = {};
    for (const entry of catalog.entries) {
      const id = Number(entry.id);
      ids.push(id);
      names[id] = {
        zh: entry.base,
        en: entry.en || '',
        hasVariants: entry.hasVariants,
        variantIds: [entry.id, entry.weird && entry.weird.id, entry.tasty && entry.tasty.id].filter(Boolean).map(Number),
        type: classifyFoodType(entry, null),
      };
    }
    return {
      success: true,
      total: ids.length,
      ids,
      names,
      version: await getDataVersion(),
      versionFallback: _dataVersionFallback,
    };
  } catch (e) {
    console.error('[check-missing-foods] error:', e);
    return { success: false, error: e.message };
  }
});

// ── 食物图片下载（复用 getImageUrl 的 CDN 规则，批量落盘到图包目录）──
// 返回值里带上「图标名 → 实际落盘文件名」的映射：nanoka 的素材是 webp，
// 文件按内容嗅探出的扩展名落盘，调用方要拿这个真实文件名写库，
// 否则库里会存成 .png 而盘上是 .webp（能显示，但是错的）。
ipcMain.handle('download-food-images', async (_event, iconNames) => {
  if (!dbDir) return { success: false, error: '数据库未初始化' };
  const list = [...new Set((Array.isArray(iconNames) ? iconNames : []).filter(Boolean))];
  const files = {};
  let saved = 0;
  let skipped = 0;
  let failed = 0;
  for (const icon of list) {
    try {
      const r = await downloadImage(getImageUrl(icon), icon, 'png');
      if (r && r.ok && r.filename) {
        files[icon] = r.filename;
        if (r.existed) skipped++; else saved++;
      } else {
        failed++;
      }
    } catch (_) { failed++; }
  }
  console.log('[download-food-images] saved:', saved, 'skipped:', skipped, 'failed:', failed, '/', list.length);
  return { success: true, saved, skipped, failed, total: list.length, files };
});


// ═══════════════════════════════════════════════════════════
// 敌情爬虫（开发者模式）
//   一次完整刷新：索引 → 558 只详情 → 三类挑战 103 期 → 本地地图标点，
//   解析全部在 electron/enemy-crawl.cjs，这里只发请求、写进度、落库。
//   网络请求并发 8，失败重试 2 次；单只失败不阻断整批。
// ═══════════════════════════════════════════════════════════
async function mapLimit(items, limit, worker) {
  const list = Array.from(items || []);
  const results = new Array(list.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (cursor < list.length) {
      const index = cursor++;
      results[index] = await worker(list[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

ipcMain.handle('crawl-enemies', async (_event, options = {}) => {
  if (!devMode) return { success: false, error: '仅开发者模式可更新敌情档案' };
  if (!db) return { success: false, error: '数据库未初始化' };
  const send = (payload) => {
    try { mainWindow?.webContents.send('enemy-crawl-progress', payload); } catch (_) {}
  };
  const base = enemyCrawl.BASE;
  try {
    send({ stage: 'index', label: '读取敌人索引', done: 0, total: 1 });
    const index = await fetchWithRetry(`${base}/monster.json`, 2);
    const ids = Object.keys(index?.Templates || {}).sort();
    if (!ids.length) throw new Error('敌人索引为空');

    const details = {};
    let detailDone = 0;
    let detailFailed = 0;
    send({ stage: 'monsters', label: '抓取敌人详情', done: 0, total: ids.length });
    await mapLimit(ids, 8, async (id) => {
      try {
        details[id] = await fetchWithRetry(`${base}/monster/${id}.json`, 2);
      } catch (e) {
        detailFailed++;
        console.warn('[crawl-enemies] detail failed:', id, e.message);
      }
      detailDone++;
      if (detailDone % 10 === 0 || detailDone === ids.length) {
        send({ stage: 'monsters', label: '抓取敌人详情', done: detailDone, total: ids.length, failed: detailFailed });
      }
    });

    const phaseIndexes = {};
    for (const mode of ['abyss', 'theater', 'stygian']) {
      phaseIndexes[mode] = await fetchWithRetry(`${base}/${mode}.json`, 2);
    }
    const phases = [];
    for (const mode of ['abyss', 'theater', 'stygian']) {
      for (const p of (phaseIndexes[mode]?.Phases || [])) phases.push({ mode, id: p._id });
    }
    const phaseData = { abyss: {}, theater: {}, stygian: {} };
    let phaseDone = 0;
    send({ stage: 'phases', label: '抓取挑战期次', done: 0, total: phases.length });
    await mapLimit(phases, 6, async ({ mode, id }) => {
      try {
        phaseData[mode][id] = await fetchWithRetry(`${base}/${mode}/${id}.json`, 2);
      } catch (e) {
        console.warn('[crawl-enemies] phase failed:', mode, id, e.message);
      }
      phaseDone++;
      if (phaseDone % 5 === 0 || phaseDone === phases.length) {
        send({ stage: 'phases', label: '抓取挑战期次', done: phaseDone, total: phases.length });
      }
    });

    send({ stage: 'build', label: '整理档案与地图标点', done: 0, total: 1 });
    const placements = dbAll(`SELECT p.id AS placement_id, p.map_id, p.world_x, p.world_y,
                                     p.special_function,
                                     COALESCE(NULLIF(p.custom_name, ''), m.name_zh) AS name_zh,
                                     m.image_filename, mm.name_zh AS map_name
                              FROM map_marker_placements p
                              JOIN map_markers m ON m.id = p.marker_id
                              LEFT JOIN map_maps mm ON mm.id = p.map_id
                              WHERE m.marker_type = 'enemy'`, []);
    const challenges = dbAll('SELECT id, version, type, start_date, end_date FROM challenges', []);
    const archive = enemyCrawl.buildArchive({
      index, details, phaseIndexes, phaseData, placements, challenges,
      generatedAt: new Date().toISOString(),
    });
    if (!archive.monsters.length) throw new Error('解析结果为空');

    // 观测枢只补「强敌 / 地方传奇 / 幽境危战」等首领类的背景故事，
    // 不逐条补全部小怪（556 条搜索请求太慢，也没必要）。
    if (auxSources.normalizeAux(options).useObc) {
      send({ stage: 'supplement', label: '观测枢补充首领描述', done: 0, total: 1 });
      try {
        const filled = await auxSources.fillEnemyDescriptions(archive.monsters, fetch, { withDescriptions: true });
        archive.meta = { ...(archive.meta || {}), descriptionFilled: filled };
        console.log('[crawl-enemies] 观测枢补充描述:', filled);
      } catch (e) {
        console.warn('[crawl-enemies] 观测枢补充描述失败:', e.message);
      }
      send({ stage: 'supplement', label: '观测枢补充首领描述', done: 1, total: 1 });
    }

    // 新怪物/缺失图标补进图包，目录与启动时一致（图包根目录/Enemies）。
    const needIcons = archive.monsters.filter(m => m.icon && m.image_url && !m.local_image);
    if (needIcons.length) {
      let iconDone = 0;
      let iconSaved = 0;
      let iconExisted = 0;
      let iconFailed = 0;
      send({ stage: 'icons', label: '补齐怪物图标', done: 0, total: needIcons.length });
      await mapLimit(needIcons, 4, async (m) => {
        try {
          const r = await downloadImage(m.image_url, m.icon, 'webp', { subdir: 'Monster' });
          if (r?.ok) {
            if (r.existed) iconExisted++;
            else iconSaved++;
          }
          else iconFailed++;
        } catch (e) {
          iconFailed++;
          console.warn('[crawl-enemies] icon failed:', m.icon, e.message);
        }
        iconDone++;
        if (iconDone % 10 === 0 || iconDone === needIcons.length) {
          send({ stage: 'icons', label: '补齐怪物图标', done: iconDone, total: needIcons.length, failed: iconFailed });
        }
      });
      archive.meta = { ...(archive.meta || {}), iconChecked: needIcons.length, iconSaved, iconExisted, iconFailed };
      console.log('[crawl-enemies] icons:', { checked: needIcons.length, fetched: iconSaved, existed: iconExisted, failed: iconFailed });
    }

    dbRun('BEGIN');
    try {
      dbRun('DELETE FROM enemy_appearances');
      dbRun('DELETE FROM enemy_locations');
      dbRun('DELETE FROM enemy_archive');
      writeEnemyArchive(archive);
      dbRun('COMMIT');
    } catch (e) {
      try { dbRun('ROLLBACK'); } catch (_) {}
      throw e;
    }
    dbSave();
    console.log('[crawl-enemies] saved:', archive.meta);
    send({ stage: 'done', label: '更新完成', done: 1, total: 1, meta: archive.meta });
    return {
      success: true,
      detailFailed,
      meta: archive.meta,
    };
  } catch (e) {
    console.error('[crawl-enemies] error:', e.message);
    send({ stage: 'error', label: e.message, done: 0, total: 1 });
    return { success: false, error: e.message };
  }
});

// ═══════════════════════════════════════════════════════════
// 敌情详情手动编辑（只改现有档案，不增删条目）
//   enemy_overrides        存详情补丁，爬虫重导档案时保留
//   enemy_manual_locations 存手动关联的摹忆中枢标点，独立于自动标点
// ═══════════════════════════════════════════════════════════
const ENEMY_EDIT_FIELDS = new Set([
  'name_zh', 'title', 'category', 'subgroup', 'element', 'map_kind',
  'description', 'hp', 'hp_curve', 'atk', 'atk_curve',
  'res_base', 'res_states', 'immune', 'custom_notes',
])

function cleanEnemyPatch(raw) {
  const out = {}
  if (!raw || typeof raw !== 'object') return out
  for (const key of ENEMY_EDIT_FIELDS) {
    if (!(key in raw)) continue
    const value = raw[key]
    if (key === 'hp' || key === 'hp_curve' || key === 'atk' || key === 'atk_curve') {
      if (value === '' || value == null) { out[key] = null; continue }
      const n = Number(value)
      if (Number.isFinite(n)) out[key] = n
    } else if (key === 'res_base' || key === 'res_states' || key === 'immune') {
      out[key] = Array.isArray(value) ? value : []
    } else if (key === 'custom_notes' || key === 'description') {
      out[key] = String(value == null ? '' : value)
    } else {
      const text = String(value == null ? '' : value).trim()
      out[key] = text || null
    }
  }
  // 名称不能改空；留空时保留原值
  if (!out.name_zh) delete out.name_zh
  return out
}

ipcMain.handle('save-enemy-profile', async (_event, payload) => {
  try {
    if (!db) throw new Error('数据库未打开')
    const enemyId = String(payload?.enemyId || '').trim()
    if (!enemyId) throw new Error('缺少敌人 ID')
    const exists = dbAll('SELECT id FROM enemy_archive WHERE id = ?', [enemyId])
    if (!exists.length) throw new Error('敌人档案不存在')
    const patch = cleanEnemyPatch(payload?.patch)
    const validPlacements = new Set(
      dbAll('SELECT id FROM map_marker_placements', []).map(row => String(row.id))
    )
    const links = []
    const seen = new Set()
    for (const item of Array.isArray(payload?.locations) ? payload.locations.slice(0, 200) : []) {
      const placementId = String(item?.placementId || '').trim()
      if (!placementId) continue
      if (!validPlacements.has(placementId)) throw new Error(`摹忆中枢标点不存在：${placementId}`)
      if (seen.has(placementId)) continue
      seen.add(placementId)
      links.push({ placementId, note: String(item?.note || '').trim() || null })
    }

    dbRun('BEGIN')
    try {
      if (Object.keys(patch).length) {
        dbRun(`INSERT OR REPLACE INTO enemy_overrides (enemy_id, patch_json, updated_at)
               VALUES (?, ?, datetime('now', 'localtime'))`, [enemyId, JSON.stringify(patch)])
      } else {
        dbRun('DELETE FROM enemy_overrides WHERE enemy_id = ?', [enemyId])
      }
      dbRun('DELETE FROM enemy_manual_locations WHERE enemy_id = ?', [enemyId])
      links.forEach((link, index) => {
        dbRun(`INSERT INTO enemy_manual_locations (enemy_id, placement_id, note, sort_order)
               VALUES (?, ?, ?, ?)`, [enemyId, link.placementId, link.note, index])
      })
      dbRun('COMMIT')
    } catch (e) {
      try { dbRun('ROLLBACK') } catch (_) {}
      throw e
    }
    dbSave()
    return { success: true, patched: Object.keys(patch).length, locations: links.length }
  } catch (e) {
    console.error('[save-enemy-profile] error:', e.message)
    return { success: false, error: e.message }
  }
})

ipcMain.handle('reset-enemy-profile', async (_event, enemyId) => {
  try {
    if (!db) throw new Error('数据库未打开')
    const id = String(enemyId || '').trim()
    if (!id) throw new Error('缺少敌人 ID')
    dbRun('BEGIN')
    try {
      dbRun('DELETE FROM enemy_overrides WHERE enemy_id = ?', [id])
      dbRun('DELETE FROM enemy_manual_locations WHERE enemy_id = ?', [id])
      dbRun('COMMIT')
    } catch (e) {
      try { dbRun('ROLLBACK') } catch (_) {}
      throw e
    }
    dbSave()
    return { success: true }
  } catch (e) {
    console.error('[reset-enemy-profile] error:', e.message)
    return { success: false, error: e.message }
  }
})

// 清理爬虫窗口（批量爬取结束后调用）
ipcMain.handle('cleanup-scrape-window', async () => {
  destroyScrapeWindow();
  return { success: true };
});

// ═══════════════════════════════════════════════════════════
// 书籍爬虫
//   · 主体数据：bilibili wiki（wiki.biligame.com/ys）
//     action=ask 一次请求即返回「分类:书籍」的全部 105 本书 —— 含稀有度、体裁、
//     国家、实装版本、图鉴，以及每本的卷名/获取地点/描述/正文。筛选维度只有这里有。
//   · 正文与作者：米游社观测枢（channel_id=68）逐条取 entry_page，
//     正文是规整的 <p> 段落，另有作者与「获取方式」分类；观测枢缺失时回退 wiki 正文。
//   · 封面：HoYoLAB 原神 wiki 的官方 icon（menu_id=12）优先；未收录的书回退
//     bilibili wiki 的 File:<书名>.png / 观测枢 icon。
//
//   各源的配对/清洗规则全部在 electron/book-crawl.cjs（可用 node 直接单测），
//   这里只负责发请求与缓存。
// ═══════════════════════════════════════════════════════════

const HOYOLAB_WIKI_API = 'https://sg-wiki-api.hoyolab.com/hoyowiki/wapi';
const HOYOLAB_BOOK_MENU_ID = '12';
let _cachedHoyolabCovers = null;

function hoyolabCoverCachePath() {
  if (!dbDir) return null;
  return path.join(dbDir, 'cache', 'book-covers-hoyolab.json');
}

function writeHoyolabCoverCache(items) {
  const file = hoyolabCoverCachePath();
  if (!file) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ savedAt: beijingISO(), items }), 'utf-8');
  } catch (e) { console.warn('[hoyolab-book-covers] cache write failed:', e.message); }
}

function readHoyolabCoverCache() {
  const file = hoyolabCoverCachePath();
  if (!file || !fs.existsSync(file)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return Array.isArray(raw.items) && raw.items.length > 0 ? raw.items : null;
  } catch (_) { return null; }
}

/**
 * HoYoLAB 原神 wiki 的书籍封面目录（官方原图）。
 * 目录接口按 30 条分页，返回 { id, name, url }；失败时回退本地缓存。
 */
async function fetchHoyolabBookCovers() {
  if (_cachedHoyolabCovers) return _cachedHoyolabCovers;
  try {
    const items = [];
    let total = 0;
    for (let page = 1; page <= 10; page++) {
      const resp = await fetch(`${HOYOLAB_WIKI_API}/get_entry_page_list`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-rpc-language': 'zh-cn',
          'Referer': 'https://wiki.hoyolab.com',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122 Safari/537.36',
        },
        body: JSON.stringify({
          filters: [],
          menu_id: HOYOLAB_BOOK_MENU_ID,
          page_num: page,
          page_size: 30,
          use_es: true,
        }),
        signal: AbortSignal.timeout(30000),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      if (data.retcode !== 0) throw new Error(data.message || `retcode ${data.retcode}`);
      const list = (data.data && data.data.list) || [];
      total = Number(data.data && data.data.total) || total;
      for (const b of list) {
        if (!b || !b.name || !b.icon_url) continue;
        items.push({ id: String(b.entry_page_id || ''), name: String(b.name), url: String(b.icon_url) });
      }
      if (list.length === 0 || items.length >= total) break;
    }
    if (items.length === 0) throw new Error('目录为空');
    _cachedHoyolabCovers = items;
    writeHoyolabCoverCache(items);
    console.log('[hoyolab-book-covers]', items.length, '/', total);
    return items;
  } catch (e) {
    const cached = readHoyolabCoverCache();
    if (cached) {
      _cachedHoyolabCovers = cached;
      console.warn('[hoyolab-book-covers] live fetch failed, using cache:', e.message);
      return cached;
    }
    throw e;
  }
}

const MIHOYO_BOOK_LIST_API = 'https://api-static.mihoyo.com/common/blackboard/ys_obc/v1/home/content/list?app_sn=ys_obc&channel_id=68';
const MIHOYO_ENTRY_API_BASE = 'https://act-api-takumi-static.mihoyo.com/hoyowiki/genshin/wapi/entry_page?entry_page_id=';
// 观测枢条目的卷正文在模块里，页面本身与卷序无关，逐条取回后由 book-crawl.cjs 配对
const BOOK_ASK_PROPERTIES = (() => {
  const props = ['书籍名', '卷数', '稀有度', '体裁', '国家', '图鉴', '实装版本', '相关角色'];
  for (let i = 1; i <= 12; i++) props.push(`卷${i}名`, `卷${i}获取地点`, `卷${i}描述`, `卷${i}内容`);
  return props;
})();

let _cachedBookCatalog = null;

/**
 * wiki 的文件地址（内容寻址，必须走 API）。
 * 入参是**带扩展名的完整文件标题**（`清泉之心.png`、`出发吧！嘟嘟可-插图1.png`），
 * 返回「文件标题 → CDN 地址」，标题里没有的文件不会出现在结果里。
 */
async function fetchWikiFileUrls(fileTitles) {
  const urls = new Map();
  const list = [...new Set((fileTitles || []).filter(Boolean))];
  const BATCH = 45;
  for (let i = 0; i < list.length; i += BATCH) {
    const batch = list.slice(i, i + BATCH);
    const url = `${WIKI_API}?action=query&prop=imageinfo&iiprop=url&format=json&redirects=1&titles=`
      + encodeURIComponent(batch.map(t => `File:${t}`).join('|'));
    let data;
    try {
      data = await fetchWithRetry(url);
    } catch (e) {
      console.warn('[crawl-book] 文件地址批量获取失败:', e.message);
      continue;
    }
    const pages = (data && data.query && data.query.pages) || {};
    for (const page of Object.values(pages)) {
      if (!page || page.missing !== undefined) continue;
      const info = (page.imageinfo || [])[0];
      if (!info || !info.url) continue;
      // 归一化后的标题带「文件:」前缀，回填时去掉
      const key = String(page.title || '').replace(/^(File|文件|Image)\s*:\s*/i, '');
      urls.set(key, info.url);
    }
  }
  return urls;
}

/**
 * 取这些书的页面原文并解析 {{书籍}} 字段。
 *
 * 只有正文里出现 `UNIQ--…-QINU` 占位符的书才需要（实测 4 本）：SMW 存下来的
 * 卷正文会把 <tabber> / <nowiki> / <ref> 换成占位符，插图就在被换掉的那段里。
 */
async function fetchWikiBookRawFields(titles) {
  const out = new Map();
  const list = [...new Set((titles || []).filter(Boolean))];
  const BATCH = 20;
  for (let i = 0; i < list.length; i += BATCH) {
    const batch = list.slice(i, i + BATCH);
    const url = `${WIKI_API}?action=query&prop=revisions&rvprop=content&rvslots=main&format=json&redirects=1&titles=`
      + encodeURIComponent(batch.join('|'));
    let data;
    try {
      data = await fetchWithRetry(url);
    } catch (e) {
      console.warn('[crawl-book] 页面原文批量获取失败:', e.message);
      continue;
    }
    const pages = (data && data.query && data.query.pages) || {};
    for (const page of Object.values(pages)) {
      if (!page || page.missing !== undefined) continue;
      const content = ((page.revisions || [])[0] || {}).slots?.main?.['*'] || '';
      if (!content) continue;
      const fields = bookCrawl.parseWikiBookTemplate(content);
      if (fields) out.set(String(page.title || ''), fields);
    }
  }
  return out;
}

/**
 * 书籍目录的本地缓存。
 *
 * wiki 的 action=ask 一次要拉 2MB，而 bilibili 的 WAF 时不时会拦一下（HTTP 567）。
 * 每次重试都重新下 2MB 既慢又更容易触发拦截，所以成功一次就落盘；
 * **只在实时请求失败时才回退到缓存**（不做「多久之内直接用缓存」的新鲜度窗口）——
 * 查漏补缺的意义就是比对最新目录，能用线上时不能拿旧数据糊弄。
 */
function bookCatalogCachePath() {
  if (!dbDir) return null;
  return path.join(dbDir, 'cache', 'book-catalog.json');
}

function writeBookCatalogCache(wikiBooks, coverUrls, imageUrls) {
  const file = bookCatalogCachePath();
  if (!file) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({
      savedAt: beijingISO(),
      wikiBooks,
      coverUrls: [...coverUrls.entries()],
      imageUrls: [...(imageUrls || new Map()).entries()],
    }), 'utf-8');
  } catch (e) {
    console.warn('[crawl-book] 目录缓存写入失败:', e.message);
  }
}

function readBookCatalogCache() {
  const file = bookCatalogCachePath();
  if (!file || !fs.existsSync(file)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8'));
    if (!Array.isArray(raw.wikiBooks) || raw.wikiBooks.length === 0) return null;
    return {
      savedAt: raw.savedAt || '', wikiBooks: raw.wikiBooks,
      coverUrls: new Map(raw.coverUrls || []), imageUrls: new Map(raw.imageUrls || []),
    };
  } catch (e) {
    console.warn('[crawl-book] 目录缓存解析失败:', e.message);
    return null;
  }
}

/** 书籍目录（wiki 全集 + 观测枢全集，进程内缓存） */
async function getBookCatalog() {
  if (_cachedBookCatalog) return _cachedBookCatalog;
  const askUrl = `${WIKI_API}?action=ask&format=json&query=`
    + encodeURIComponent(`[[分类:书籍]]|${BOOK_ASK_PROPERTIES.map(p => '?' + p).join('|')}|limit=1000`);

  let wikiBooks = null;
  let coverUrls = new Map();
  let imageUrls = new Map();     // 正文插图：文件标题 → CDN 地址
  let stale = false;
  let cachedAt = '';
  let staleReason = '';
  try {
    wikiBooks = bookCrawl.parseWikiAsk(await fetchWithRetry(askUrl, 4, 1200));

    // 卷正文里出现 UNIQ 占位符的书，用页面原文重解析一次（插图/脚注就藏在被替换的标签里）
    const needRaw = wikiBooks.filter(b => (b.volumes || []).some(v => v.needs_raw));
    if (needRaw.length > 0) {
      const rawFields = await fetchWikiBookRawFields(needRaw.map(b => b.title));
      const patched = bookCrawl.applyRawVolumeContent(
        needRaw.filter(b => rawFields.has(b.title)), rawFields);
      console.log('[crawl-book] 用页面原文修复卷正文:', patched, '卷 /', rawFields.size, '本');
    }

    // 封面（File:<书名>.png）与正文插图一起取地址：同一个 API，合成一批更省请求
    const coverFiles = wikiBooks.map(b => `${b.title}.png`);
    const contentFiles = [];
    for (const b of wikiBooks) {
      for (const v of b.volumes || []) for (const img of v.images || []) contentFiles.push(img.file);
    }
    const allFiles = await fetchWikiFileUrls([...coverFiles, ...contentFiles]);
    for (const b of wikiBooks) {
      const u = allFiles.get(`${b.title}.png`);
      if (u) coverUrls.set(b.title, u);
    }
    for (const f of contentFiles) {
      const u = allFiles.get(f);
      if (u) imageUrls.set(f, u);
    }
    writeBookCatalogCache(wikiBooks, coverUrls, imageUrls);
  } catch (e) {
    const cached = readBookCatalogCache();
    if (!cached) throw e;
    wikiBooks = cached.wikiBooks;
    coverUrls = cached.coverUrls;
    imageUrls = cached.imageUrls;
    stale = true;
    cachedAt = cached.savedAt;
    staleReason = e.message;
    console.warn('[crawl-book] wiki 目录获取失败（' + e.message + '），回退本地缓存（' + cachedAt + '）');
  }

  let mihoyoBooks = [];
  try {
    mihoyoBooks = bookCrawl.parseMihoyoList(await fetchJson(MIHOYO_BOOK_LIST_API));
  } catch (e) {
    console.warn('[crawl-book] 观测枢目录获取失败，仅使用 bilibili wiki:', e.message);
  }

  const { merged, onlyMihoyo, redundantMihoyo } = bookCrawl.matchBooks(wikiBooks, mihoyoBooks);

  // 封面优先 HoYoLAB wiki 的官方原图；拿不到时回退 bilibili wiki / 观测枢。
  let hoyolabCovers = [];
  try {
    hoyolabCovers = await fetchHoyolabBookCovers();
  } catch (e) {
    console.warn('[crawl-book] HoYoLAB 封面目录获取失败，回退 bilibili wiki:', e.message);
  }
  let hoyolabCoverCount = 0;

  const byKey = new Map();
  const entries = [];
  for (const item of merged) {
    const name = item.wiki.name_zh || item.wiki.title;
    const biligameCover = coverUrls.get(item.wiki.title) || '';
    const hoyolabCover = bookCrawl.matchHoyolabCover(name, hoyolabCovers);
    const mihoyoCover = (item.mihoyo && item.mihoyo.icon) || '';
    const coverUrl = (hoyolabCover && hoyolabCover.url) || biligameCover || mihoyoCover;
    const coverSource = hoyolabCover ? 'hoyolab' : (biligameCover ? 'biligame' : (mihoyoCover ? 'mihoyo' : ''));
    if (hoyolabCover) hoyolabCoverCount++;
    const entry = {
      name,
      wiki: item.wiki,
      mihoyo: item.mihoyo,
      coverUrl,
      coverSource,
      biligameCover,
      imageUrls,
      sources: ['biligame', ...(item.mihoyo ? ['mihoyo'] : [])],
    };
    entries.push(entry);
    byKey.set(bookCrawl.matchKey(name), entry);
  }
  for (const item of onlyMihoyo) {
    const name = item.mihoyo.name;
    const hoyolabCover = bookCrawl.matchHoyolabCover(name, hoyolabCovers);
    const mihoyoCover = item.mihoyo.icon || '';
    const coverUrl = (hoyolabCover && hoyolabCover.url) || mihoyoCover;
    const coverSource = hoyolabCover ? 'hoyolab' : (mihoyoCover ? 'mihoyo' : '');
    if (hoyolabCover) hoyolabCoverCount++;
    const entry = { name, wiki: null, mihoyo: item.mihoyo, coverUrl, coverSource, biligameCover: '', imageUrls, sources: ['mihoyo'] };
    entries.push(entry);
    byKey.set(bookCrawl.matchKey(name), entry);
  }

  _cachedBookCatalog = { entries, byKey, wikiBooks, mihoyoBooks, coverUrls, hoyolabCovers, stale, cachedAt, staleReason };
  console.log('[getBookCatalog] wiki:', wikiBooks.length, stale ? '(缓存 ' + cachedAt + ')' : '', '/ 观测枢:', mihoyoBooks.length,
    '/ HoYoLAB 封面:', hoyolabCoverCount, '/ 合并后:', entries.length, '/ 双源:', merged.filter(m => m.mihoyo).length,
    '/ 观测枢独有:', onlyMihoyo.length,
    '/ 跳过重复建页:', redundantMihoyo.map(r => r.name).join('、') || '无');
  return _cachedBookCatalog;
}

/** 观测枢条目详情 → 已配对的卷（按条目缓存，重爬同一本不再请求） */
const _mihoyoBookEntryCache = new Map();
async function getMihoyoBookVolumes(contentId) {
  if (!contentId) return [];
  if (_mihoyoBookEntryCache.has(contentId)) return _mihoyoBookEntryCache.get(contentId);
  let volumes = [];
  try {
    const data = await fetchJson(`${MIHOYO_ENTRY_API_BASE}${contentId}`, 45000);
    const page = data && data.data && data.data.page;
    if (page) {
      const parsed = bookCrawl.parseMihoyoEntry(page);
      volumes = bookCrawl.pairMihoyoVolumes(parsed.bases, parsed.bodies);
    }
  } catch (e) {
    console.warn('[crawl-book] 观测枢条目获取失败:', contentId, e.message);
  }
  _mihoyoBookEntryCache.set(contentId, volumes);
  return volumes;
}

/** 按书名解析目录条目（支持「野猪公主·卷一」这类派生名与去括号兜底） */
function resolveBookEntry(catalog, bookName) {
  const name = String(bookName || '').trim();
  if (!name) return null;
  const key = bookCrawl.matchKey(name);
  if (catalog.byKey.has(key)) return catalog.byKey.get(key);
  // 传入的是某一卷的名字时，回退到书名
  const base = name.split(/[·•・]/)[0].trim();
  if (base && catalog.byKey.has(bookCrawl.matchKey(base))) return catalog.byKey.get(bookCrawl.matchKey(base));
  for (const [k, v] of catalog.byKey) {
    if (k.length >= 2 && (k.includes(key) || key.includes(k))) return v;
  }
  return null;
}

/** 目录条目 → 可落库的书籍结构（含封面下载地址与卷正文） */
async function buildBookCrawlResult(entry, options = {}) {
  const withMihoyo = options.withMihoyo !== false;
  const mihoyoVolumes = withMihoyo && entry.mihoyo
    ? await getMihoyoBookVolumes(entry.mihoyo.contentId)
    : [];
  const mihoyo = entry.mihoyo ? { ...entry.mihoyo, volumes: mihoyoVolumes } : null;
  const data = bookCrawl.buildBookPayload({
    wiki: entry.wiki,
    mihoyo,
    // coverUrl 是最终选用的（HoYoLAB 优先）；wikiCoverUrl 只作备选地址，
    // 不能把 HoYoLAB 地址同时塞进主/备，否则下载失败时没有第二来源可退。
    wikiCoverUrl: entry.biligameCover || '',
    coverUrl: entry.coverUrl,
    coverSource: entry.coverSource,
    bookId: options.bookId,
  });
  if (data) {
    data.sources = entry.sources;
    // 给插图补上下载地址（查不到地址的保留在列表里，前端会显示占位）
    const urlMap = entry.imageUrls || new Map();
    data.images = (data.images || []).map(img => ({ ...img, url: urlMap.get(img.file) || '' }));
  }
  return data;
}

// ── 书籍爬虫：单条 ──
ipcMain.handle('crawl-book', async (_event, bookName, options = {}) => {
  try {
    const catalog = await getBookCatalog();
    const entry = resolveBookEntry(catalog, bookName);
    if (!entry) return { success: false, error: `未找到书籍: ${bookName}` };
    const data = await buildBookCrawlResult(entry, { ...options, bookId: options.bookId ?? null });
    if (!data) return { success: false, error: `书籍数据为空: ${bookName}` };
    console.log('[crawl-book]', data.name_zh, '| 卷:', data.volume_count,
      '| 正文 观测枢', data.debug.body_from_mihoyo, '/ wiki', data.debug.body_from_wiki,
      '/ 缺', data.debug.body_missing, '| 假正文', data.debug.fake_bodies);
    return { success: true, data };
  } catch (e) {
    console.error('[crawl-book] error:', e);
    return { success: false, error: e.message };
  }
});

// ── 书籍爬虫：批量（多选批量爬取 / 查漏补缺共用）──
// 观测枢的正文必须逐条取（卷序无法从目录推断），因此这里串行 + 间隔，
// 目录与 wiki 正文只在第一次调用时拉一次（进程内缓存）。
ipcMain.handle('crawl-books', async (_event, requests, options = {}) => {
  try {
    const list = Array.isArray(requests) ? requests : [];
    if (list.length === 0) return { success: true, results: [] };
    const catalog = await getBookCatalog();

    const resolved = list.map(req => {
      const name = typeof req === 'string' ? req : (req && req.name);
      return { req, entry: resolveBookEntry(catalog, name) };
    });

    const results = [];
    for (const { req, entry } of resolved) {
      const name = typeof req === 'string' ? req : (req && req.name);
      if (!entry) { results.push({ success: false, error: `未找到书籍: ${name}`, request: req }); continue; }
      const bookId = req && typeof req === 'object' ? req.id : null;
      const data = await buildBookCrawlResult(entry, { ...options, bookId });
      if (!data) { results.push({ success: false, error: `书籍数据为空: ${name}`, request: req }); continue; }
      data.sources = entry.sources;
      results.push({ success: true, data, request: req });
      // 观测枢限流不明确，串行之间留一点间隔
      if (entry.mihoyo) await new Promise(r => setTimeout(r, 250));
    }
    console.log('[crawl-books] done:', results.filter(r => r.success).length, '/', results.length);
    return { success: true, results };
  } catch (e) {
    console.error('[crawl-books] error:', e);
    return { success: false, error: e.message };
  }
});

// ── 书籍查漏：返回线上全部书籍，供渲染进程与数据库比对 ──
ipcMain.handle('check-missing-books', async () => {
  try {
    const catalog = await getBookCatalog();
    const items = catalog.entries.map(e => ({
      name: e.name,
      sources: e.sources,
      rarity: e.wiki ? e.wiki.rarity : (e.mihoyo ? null : null),
      genre: e.wiki ? e.wiki.genres.join('、') : '',
      country: e.wiki ? e.wiki.countries : '',
      version: e.wiki ? bookCrawl.normalizeVersions(e.wiki.versions) : '',
      illustrated: e.wiki ? (e.wiki.illustrated ? 1 : 0) : 0,
      volumeCount: e.wiki ? e.wiki.volumes.length : 0,
      // 线上这本文正文里有多少张插图——用来发现"库里的正文被旧版爬虫洗掉了插图"
      imageCount: e.wiki
        ? e.wiki.volumes.reduce((sum, v) => sum + ((v.images || []).length), 0)
        : 0,
      mihoyoId: e.mihoyo ? e.mihoyo.contentId : null,
    }));
    return {
      success: true, total: items.length, items,
      stale: !!catalog.stale, cachedAt: catalog.cachedAt || '', staleReason: catalog.staleReason || '',
      version: await getDataVersion(), versionFallback: _dataVersionFallback,
    };
  } catch (e) {
    console.error('[check-missing-books] error:', e);
    return { success: false, error: e.message };
  }
});


// ═══════════════════════════════════════════════════════════
// 北陆图书馆 — 原神考据智库
//   · 内容源：bilibili wiki「北陆图书馆」单页（层级标题 + 正文）
//   · 同步：开发者模式下手动拉取最新页面，整体替换基准库词条
//   · 解析规则见 electron/northland-crawl.cjs（可 node 单测）
// ═══════════════════════════════════════════════════════════

const NORTHLAND_PAGE_TITLE = northlandCrawl.PAGE_TITLE;

/**
 * 取页面原文（供 #section-h 转写与「详见词条 [[X]]」展开使用）：请求标题 → wikitext。
 *
 * 这里用 action=parse 单页请求，不用 action=query 批量：bilibili wiki 的
 * action=query 连续请求会返回反爬 HTML（567 / 挑战页），而 action=parse 稳定；
 * 目标页只有几十个，串行 + 小间隔即可。
 */
async function fetchWikiPageWikitexts(titles) {
  const out = new Map();
  const list = [...new Set((titles || []).filter(Boolean))];
  for (const title of list) {
    const url = `${WIKI_API}?action=parse&page=${encodeURIComponent(title)}`
      + '&prop=wikitext&format=json&formatversion=2';
    let page = null;
    try {
      const data = await fetchWithRetry(url, 3, 900);
      if (data && data.error) throw new Error(data.error.info || data.error.code || '页面不存在');
      page = data && data.parse;
    } catch (e) {
      console.warn('[northland] 页面抓取失败，保留指针链接:', title, e.message);
    }
    if (page && page.wikitext) {
      out.set(title, page.wikitext);
      if (page.title && page.title !== title) out.set(page.title, page.wikitext);
    }
    await new Promise(resolve => setTimeout(resolve, 260));
  }
  return out;
}

async function fetchNorthlandPage() {
  const url = `${WIKI_API}?action=parse&page=${encodeURIComponent(NORTHLAND_PAGE_TITLE)}`
    + '&prop=wikitext%7Csections%7Crevid&format=json&formatversion=2';
  const data = await fetchWithRetry(url, 4, 1200);
  const page = data && data.parse;
  if (!page || !page.wikitext) throw new Error('wiki 响应缺少页面正文');
  return page;
}

function northlandMetaFromDb() {
  try {
    return dbAll('SELECT * FROM northland_meta WHERE id = 1', [])[0] || null;
  } catch (_) { return null; }
}

ipcMain.handle('northland-sync', async () => {
  if (!db) return { success: false, error: '数据库未初始化' };
  // 前端会隐藏/提示按钮，但权限判断必须放在主进程：直接调 IPC 也不能绕开。
  if (!devMode) return { success: false, error: '同步功能仅开发者模式可用' };
  try {
    const page = await fetchNorthlandPage();
    // 北陆图书馆大量词条正文是 {{#section-h:独立页面|章节}} 转写（古名、七龙王、
    // 纳贝里士……）。先递归抓回这些页面的原文，再让解析器把对应章节正文注入，
    // 否则词条里只剩一句「详见词条」。
    let sectionCache = new Map();
    try {
      sectionCache = await northlandCrawl.buildSectionCache(
        page.title || NORTHLAND_PAGE_TITLE,
        page.wikitext,
        fetchWikiPageWikitexts,
        { maxDepth: 3 },
      );
    } catch (e) {
      // 抓不到转写页就整次放弃：把已有正文覆盖成「详见词条」比同步失败更糟
      throw new Error('北陆图书馆转写页抓取失败，已保留原数据：' + e.message);
    }
    const sectionResolver = northlandCrawl.createSectionResolver(sectionCache);
    const pageResolver = northlandCrawl.createPageResolver(sectionCache, { sectionResolver });
    console.log('[northland] 转写页面:', sectionCache.size, '个');
    const parsed = northlandCrawl.parseNorthlandPage(page.wikitext, page.sections || [], {
      revid: page.revid,
      pageTitle: page.title,
      last_synced_at: new Date().toISOString(),
    }, { sectionResolver, pageResolver });
    if (!parsed.entries || parsed.entries.length < 10) {
      throw new Error('解析结果异常（词条数 ' + (parsed.entries ? parsed.entries.length : 0) + '），已保留原数据');
    }

    db.exec('BEGIN');
    try {
      dbRun('DELETE FROM northland_entries');
      insertNorthlandEntries(parsed.entries);
      dbRun(
        `INSERT OR REPLACE INTO northland_meta (id, source_page, source_url, revision, entry_count, intro, last_synced_at, seed_version)
         VALUES (1, ?, ?, ?, ?, ?, ?, 0)`,
        [
          parsed.meta.page_title || NORTHLAND_PAGE_TITLE,
          parsed.meta.source_url || northlandCrawl.PAGE_URL,
          parsed.meta.revid || '',
          parsed.entries.length,
          parsed.intro || '',
          parsed.meta.last_synced_at || new Date().toISOString(),
        ],
      );
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      throw e;
    }
    dbSave();
    console.log('[northland] synced:', parsed.entries.length, 'entries, revid', parsed.meta.revid);
    return {
      success: true,
      count: parsed.entries.length,
      meta: northlandMetaFromDb(),
      revid: parsed.meta.revid || '',
    };
  } catch (e) {
    console.error('[northland] sync failed:', e.message);
    return { success: false, error: e.message || '同步失败' };
  }
});


ipcMain.handle('wisehall-sync', async () => {
  if (!db) return { success: false, error: '数据库未初始化' };
  // 权限判断放主进程：前端隐藏按钮不算数，直接调用 IPC 也不能绕开。
  if (!devMode) return { success: false, error: '同步功能仅开发者模式可用' };
  try {
    console.log('[wisehall] 开始同步:', wisehallCrawl.SITE);
    const seed = await fetchWisehallSeed();
    const sectionCount = seed.pages.reduce((sum, page) => sum + (page.sections?.length || 0), 0);
    if (seed.pages.length < 10 || sectionCount < 200) {
      throw new Error(`解析结果异常（${seed.pages.length} 篇 / ${sectionCount} 节），已保留原数据`);
    }
    const stats = replaceWisehallData(seed, { seedVersion: 0, sourceKind: 'sync' });
    dbSave();
    console.log('[wisehall] synced:', stats.pages, 'pages,', stats.sections, 'sections');
    return {
      success: true,
      ...stats,
      message: `已同步 ${stats.pages} 篇 / ${stats.sections} 节`,
    };
  } catch (e) {
    console.error('[wisehall] sync failed:', e.message);
    return { success: false, error: e.message || '同步失败' };
  }
});

// ── 书籍封面下载 ──
// 入参：[{ name: 图标基名, url: 主地址, altUrl: 备选地址 }]
// 返回 name → 实际落盘文件名（真实扩展名由内容嗅探决定，必须回传给写库逻辑）
ipcMain.handle('download-book-images', async (_event, items) => {
  if (!dbDir) return { success: false, error: '数据库未初始化' };
  const list = Array.isArray(items) ? items : [];
  const files = {};
  let saved = 0;
  let skipped = 0;
  let failed = 0;
  for (const item of list) {
    const name = item && item.name;
    if (!name) continue;
    const candidates = [item.url, item.altUrl].filter(Boolean);
    if (candidates.length === 0) { failed++; continue; }
    let done = false;
    for (const url of candidates) {
      try {
        const r = await downloadImage(url, name, 'png', {
          force: !!item.force,
          subdir: item.subdir || 'Book',
        });
        if (r && r.ok && r.filename) {
          files[name] = r.filename;
          if (r.existed) skipped++; else saved++;
          done = true;
          break;
        }
      } catch (_) { /* 试下一个地址 */ }
    }
    if (!done) failed++;
  }
  console.log('[download-book-images] saved:', saved, 'skipped:', skipped, 'failed:', failed, '/', list.length);
  return { success: true, saved, skipped, failed, total: list.length, files };
});

// ═══════════════════════════════════════════════════════════
// 世界树 — 原神数据爬取（米游社 API）
// ═══════════════════════════════════════════════════════════

// ── DS 签名生成 / 米游社版本适配 ──
// 版本号与 salt 由 electron/miyoushe-version.js 在启动、登录时自动从官方商店与
// 社区上游刷新；旧的 (版本, salt) 组合保留为回退，发版后无需再改这里。
const HOYOLAB_SALT_X4 = 'xV8v4Qu54lUKrEYFZkJhB8cuOh9Asafs'
const HOYOLAB_SALT_LK2 = 't0qEgfub6kuefrUSD8VkOjRLQ4IfDqId'
function getHoyolabAppVersion() {
  try { return getMihoyoAppVersion() || '2.95.1' } catch (_) { return '2.95.1' }
}
function getPreferredDSSalt() {
  try { return getPreferredProfile().salts?.x4 || HOYOLAB_SALT_X4 } catch (_) { return HOYOLAB_SALT_X4 }
}

// 祈愿类型映射（米游社 API）
const GACHA_TYPES = [
  { id: 100, name: '新手祈愿', icon: '🌟' },
  { id: 200, name: '常驻祈愿', icon: '⭐' },
  { id: 301, name: '角色活动祈愿', icon: '👤' },
  { id: 302, name: '武器活动祈愿', icon: '⚔️' },
  { id: 400, name: '角色活动祈愿-2', icon: '👥' },
  { id: 500, name: '集录祈愿', icon: '📜' },
]

// ── 设备指纹持久化（跨会话复用，避免每次都判为新设备）──
function getAppIdentity(key) {
  try {
    const udb = ensureUserDb()
    if (!udb) return null
    const stmt = udb.prepare("SELECT value FROM _app_identity WHERE key = ?")
    stmt.bind([key])
    if (stmt.step()) { const r = stmt.getAsObject(); stmt.free(); return r.value }
    stmt.free()
  } catch (_) {}
  return null
}

function setAppIdentity(key, value) {
  try {
    const udb = ensureUserDb()
    if (!udb) return
    const stmt = udb.prepare("INSERT OR REPLACE INTO _app_identity (key, value) VALUES (?, ?)")
    stmt.bind([key, String(value)]); stmt.step(); stmt.free()
    userDbSave()
  } catch (_) {}
}

// 米游社版本 / salt 自动刷新结果持久化到 _app_identity，离线时复用上次配置
setAuthConfigCache({ load: getAppIdentity, save: setAppIdentity })

/** 持久化的 53 位设备 ID（生成后恒定，跨会话复用） */
function getOrCreateDeviceId53() {
  let id = getAppIdentity('device_id_53')
  if (id && id.length === 53) return id
  id = Array.from({ length: 53 }, () => {
    const chars = "abcdefghijklmnopqrstuvwxyz0123456789"
    return chars[Math.floor(Math.random() * chars.length)]
  }).join("")
  setAppIdentity('device_id_53', id)
  return id
}

/** 持久化的设备指纹元数据（跨会话复用） */
function loadFingerprint() {
  return {
    deviceFp: getAppIdentity('device_fp'),
    deviceId: getAppIdentity('device_id'),
    seedId: getAppIdentity('seed_id'),
    bbsDeviceId: getAppIdentity('bbs_device_id'),
  }
}

function saveFingerprint(fp) {
  if (fp.deviceFp) setAppIdentity('device_fp', fp.deviceFp)
  if (fp.deviceId) setAppIdentity('device_id', fp.deviceId)
  if (fp.seedId) setAppIdentity('seed_id', fp.seedId)
  if (fp.bbsDeviceId) setAppIdentity('bbs_device_id', fp.bbsDeviceId)
}
const HOYOLAB_DEVICE_ID = crypto.randomUUID()

function generateDS(query = '', body = '', salt = getPreferredDSSalt(), includeChars = false) {
  const t = Math.floor(Date.now() / 1000)
  let r
  if (includeChars) {
    // PROD salt: 6-char lowercase+number random string (matching Core.Random.GetLowerAndNumberString(6))
    const chars = "abcdefghijklmnopqrstuvwxyz0123456789"
    r = Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join("")
  } else {
    r = Math.floor(Math.random() * 100001 + 100000)
    if (r === 100000) r = 642367
  }
  const main = `salt=${salt}&t=${t}&r=${r}&b=${body}&q=${query}`
  const ds = crypto.createHash('md5').update(main).digest('hex')
  return `${t},${r},${ds}`
}

function getHoyolabHeaders(query = '', body = '') {
  const appVersion = getHoyolabAppVersion()
  return {
    'x-rpc-app_version': appVersion,
    'x-rpc-client_type': '5',
    'User-Agent': `Mozilla/5.0 (Linux; Android 9; Unspecified Device) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/39.0.0.0 Mobile Safari/537.36 miHoYoBBS/${appVersion}`,
    'DS': generateDS(query, body),
    'Referer': 'https://webstatic.mihoyo.com/app/community-game-records/index.html?v=6',
    'Origin': 'https://webstatic.mihoyo.com',
  }
}


// ── 世界树：一键登录 + 爬取 ──
let _genshinCookies = null
let _gachaCookies = null
const QRCODE = require("qrcode")

// ── 世界树登录态持久化 ──
// 实时便笺的 API 需要 Cookie；只在内存里保存会导致重启后 60 秒自动同步全部失效。
// 这里用 Electron safeStorage 加密后放到数据库目录，退出登录时删除。
const GENSHIN_SESSION_FILE = 'genshin-session.json'
function genshinSessionPath() {
  return dbDir ? path.join(dbDir, GENSHIN_SESSION_FILE) : null
}
function saveGenshinSession(session) {
  try {
    const file = genshinSessionPath()
    if (!file || !session?.cookieStr) return
    let payload = null
    try {
      if (safeStorage.isEncryptionAvailable()) {
        payload = {
          v: 1,
          encrypted: true,
          data: safeStorage.encryptString(JSON.stringify(session)).toString('base64'),
        }
      }
    } catch (e) {
      console.warn('[genshin-session] encrypt failed, fallback to plaintext:', e.message)
    }
    // 某些 Linux 桌面没有可用的系统密钥环；退化为 0600 权限的本地文件
    if (!payload) payload = { v: 1, encrypted: false, data: session }
    fs.writeFileSync(file, JSON.stringify(payload), { mode: 0o600 })
    try { fs.chmodSync(file, 0o600) } catch (_) {}
  } catch (e) {
    console.warn('[genshin-session] save failed:', e.message)
  }
}
function loadGenshinSession() {
  try {
    const file = genshinSessionPath()
    if (!file || !fs.existsSync(file)) return null
    const payload = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!payload) return null
    if (payload.encrypted) {
      if (!safeStorage.isEncryptionAvailable()) return null
      const text = safeStorage.decryptString(Buffer.from(String(payload.data || ''), 'base64'))
      const session = JSON.parse(text)
      return session?.cookieStr ? session : null
    }
    return payload.data?.cookieStr ? payload.data : null
  } catch (e) {
    console.warn('[genshin-session] load failed:', e.message)
    return null
  }
}
function clearGenshinSession() {
  try {
    const file = genshinSessionPath()
    if (file && fs.existsSync(file)) fs.unlinkSync(file)
  } catch (_) {}
}
/** 扫码/密码登录成功：两个板块共用同一份米游社登录态 */
function rememberAuthSession(loginResult) {
  const session = { cookieStr: loginResult.cookieStr, stokenObj: loginResult.stokenObj }
  _genshinCookies = session
  _gachaCookies = session
  saveGenshinSession(session)
  return session
}

// 53 位设备 ID 改用持久化版本（跨会话复用）
function getDeviceId53() { return getOrCreateDeviceId53() }

/** 扫码登录：QR码 → stoken → cookie_token + ltoken，返回 { cookieStr, stokenObj } */
async function doQRLogin() {
  await refreshAuthConfig().catch(() => {})
  const hypVersions = getHypVersions()
  const cookies = await new Promise(async (resolve, reject) => {
    try {
      let qrData = null
      let hypVersion = hypVersions[0]
      let createError = ""
      for (const version of hypVersions) {
        try {
          const qrResp = await fetch("https://passport-api.mihoyo.com/account/ma-cn-passport/app/createQRLogin", {
            method: "POST",
            headers: {
              "User-Agent": `HYPContainer/${version}`,
              "x-rpc-app_id": "ddxf5dufpuyo",
              "x-rpc-client_type": "3",
              "x-rpc-device_id": getDeviceId53(),
              "Content-Type": "application/json",
            },
            body: "{}"
          })
          const data = await qrResp.json()
          if (data.retcode === 0 && data.data?.ticket) {
            qrData = data
            hypVersion = version
            break
          }
          createError = "生成二维码失败: " + (data.message || data.retcode)
        } catch (e) {
          createError = "生成二维码失败: " + e.message
        }
      }
      if (!qrData) { reject(new Error(createError || "生成二维码失败")); return }
      const ticket = qrData.data.ticket
      const qrUrl = qrData.data.url
      console.log("[login] QR ticket:", ticket)
      const qrDataUrl = await QRCODE.toDataURL(qrUrl, { width: 200, margin: 1, color: { dark: "#000", light: "#fff" } })
      const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
        body{display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;
        margin:0;background:#1a1a2e;color:#eee;font-family:sans-serif}
        #qrcode{background:white;padding:16px;border-radius:12px;margin:16px}
        #qrcode img{display:block;width:200px;height:200px}
        h3{margin:0 0 8px;color:#aaa;font-weight:400}
        .hint{font-size:13px;color:#888;margin-top:12px;text-align:center}
      </style></head><body>
        <h3>请使用米游社 App 扫描二维码</h3>
        <div id="qrcode"><img src="${qrDataUrl}" alt="QR"/></div>
        <p class="hint">打开米游社App → 我的 → 右上角扫一扫</p>
      </body></html>`
      const loginWin = new BrowserWindow({
        width: 430, height: 580,
        title: "请用米游社App扫码登录",
        webPreferences: { nodeIntegration: false, contextIsolation: true }
      })
      loginWin.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html))
      let polled = false
      const pollTimer = setInterval(async () => {
        if (loginWin.isDestroyed()) { clearInterval(pollTimer); return }
        if (polled) return
        try {
          const statusResp = await fetch("https://passport-api.mihoyo.com/account/ma-cn-passport/app/queryQRLoginStatus", {
            method: "POST",
            headers: {
              "User-Agent": `HYPContainer/${hypVersion}`,
              "x-rpc-app_id": "ddxf5dufpuyo",
              "x-rpc-client_type": "3",
              "x-rpc-device_id": getDeviceId53(),
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ ticket })
          })
          const statusData = await statusResp.json()
          if (statusData.retcode === -3501 || statusData.retcode === 3501) {
            polled = true; clearInterval(pollTimer); loginWin.close()
            reject(new Error("二维码已过期，请重新获取"))
            return
          }
          if (statusData.retcode === -3505 || statusData.retcode === 3505) {
            polled = true; clearInterval(pollTimer); loginWin.close()
            reject(new Error("已取消扫码"))
            return
          }
          if (statusData.retcode !== 0) return
          const status = statusData.data?.status
          if (status === "Expired" || status === "Invalid") {
            polled = true; clearInterval(pollTimer); loginWin.close()
            reject(new Error("二维码已过期，请重新获取"))
            return
          }
          if (status === "Confirmed" && statusData.data?.tokens?.length > 0) {
            polled = true; clearInterval(pollTimer)
            const stokenToken = statusData.data.tokens.find(t => t.token_type === 1)
            if (!stokenToken) { reject(new Error("未获取到 stoken")); return }
            const stoken = stokenToken.token
            const userInfo = statusData.data.user_info || {}
            const stuid = userInfo.aid || ""
            const mid = userInfo.mid || ""
            loginWin.close()
            resolve({ stoken, stuid, mid })
          } else if (status === "Confirmed" && statusData.data?.need_realperson) {
            polled = true; clearInterval(pollTimer); loginWin.close()
            reject(new Error("该账号需要先完成实名认证"))
          }
        } catch (_) {}
      }, 3000)
      loginWin.on("closed", () => { clearInterval(pollTimer); if (!polled) reject(new Error("扫码窗口被关闭")) })
    } catch (e) { reject(e) }
  }).catch(e => ({ error: e.message }))
  if (cookies.error) return { success: false, error: cookies.error }
  if (!cookies.stoken) return { success: false, error: "登录失败：未能获取 stoken" }
  // 扫码拿到的是 v2 stoken，旧 GET 换票接口已失效，统一走通行证 V2 换票
  return await buildCookieFromStoken({
    stoken: cookies.stoken,
    stuid: cookies.stuid,
    mid: cookies.mid,
    deviceId: getDeviceId53(),
  })
}

/** 账号密码登录：打开米哈游通行证页面，用户手动登录后关闭窗口，从 session 中提取 stoken */
async function doPasswordLogin() {
  await refreshAuthConfig().catch(() => {})
  const loginWin = new BrowserWindow({
    width: 520, height: 680,
    title: "米哈游通行证登录",
    webPreferences: {
      partition: 'persist:password_login',
      nodeIntegration: false, contextIsolation: true,
    }
  })
  loginWin.loadURL('https://user.mihoyo.com/#/login')

  // 拦截关闭：先抓 cookies 再真正销毁（避免关闭后 webContents 不可用）
  let capturedCookies = null
  loginWin.on('close', (e) => {
    if (capturedCookies === null) {
      e.preventDefault()
      loginWin.webContents.session.cookies.get({})
        .then(c => { capturedCookies = c; loginWin.destroy() })
        .catch(() => { capturedCookies = []; loginWin.destroy() })
    }
  })

  // 等待窗口被 destroy
  await new Promise((resolve) => {
    const check = () => { if (loginWin.isDestroyed()) resolve(); else setTimeout(check, 400) }
    loginWin.on('closed', () => setTimeout(check, 200))
  })

  // 从抓取的 cookies 中提取所有可用凭据（同时识别 V1 与 V2 字段）
  const cookieMap = {}
  for (const c of (capturedCookies || [])) cookieMap[c.name] = c.value
  const pick = (...names) => names.map(n => cookieMap[n]).find(Boolean) || ''
  const stuid = pick('stuid')
  let stoken = pick('stoken')
  const mid = pick('mid', 'ltmid_v2', 'account_mid_v2')
  const cookieTokenV1 = pick('cookie_token')
  const ltokenV1 = pick('ltoken')
  const cookieTokenV2 = pick('cookie_token_v2')
  const ltokenV2 = pick('ltoken_v2')
  const accountId = pick('account_id_v2', 'account_id', 'ltuid_v2', 'ltuid', 'stuid')
  const ltuid = pick('ltuid', 'ltuid_v2', 'account_id', 'account_id_v2', 'stuid')
  const loginTicket = pick('login_ticket')
  const effectiveStuid = stuid || accountId
  console.log('[login] captured cookies:', (capturedCookies || []).length, 'names:', (capturedCookies || []).map(c => c.name).join(', '))

  // 情况1: 有 stoken → 换成 cookie_token + ltoken
  if (stoken && effectiveStuid) {
    // 网页登录若已带回 V2 凭据，直接拼成完整 Cookie；旧版 V1 凭据已不被 7.3 接口接受，必须走 V2 换票
    if (cookieTokenV2 && ltokenV2) {
      const cookieStr = composeCookie({
        cookieToken: cookieTokenV1,
        ltoken: ltokenV1,
        cookieTokenV2,
        ltokenV2,
        accountId,
        mid,
        stoken,
        stuid: effectiveStuid,
      })
      return { success: true, cookieStr, stokenObj: { stoken, stuid: effectiveStuid, mid } }
    }
    return await buildCookieFromStoken({
      stoken,
      stuid: effectiveStuid,
      mid,
      deviceId: getDeviceId53(),
    })
  }

  // 情况2: 有 login_ticket → 兑换 stoken
  if (loginTicket && effectiveStuid) {
    try {
      const appVersion = getHoyolabAppVersion()
      const tkResp = await fetch(`https://api-takumi.mihoyo.com/auth/api/getMultiTokenByLoginTicket?login_ticket=${loginTicket}&uid=${effectiveStuid}&token_types=3`, {
        headers: {
          'User-Agent': `Mozilla/5.0 (Linux; Android 9) Mobile miHoYoBBS/${appVersion}`,
        }
      })
      const tkData = await tkResp.json()
      if (tkData.retcode === 0 && tkData.data?.list?.length) {
        const stokenTk = tkData.data.list.find(t => t.token_type === 1)
        if (stokenTk) {
          stoken = stokenTk.token
          const exchange = await buildCookieFromStoken({
            stoken,
            stuid: effectiveStuid,
            mid,
            deviceId: getDeviceId53(),
          })
          if (exchange.success) return exchange
        }
      }
    } catch (_) {}
  }

  // 情况3: 有 cookie_token + account_id（纯网页登录产物，gacha 可能不可用）
  if (cookieTokenV2 && ltokenV2) {
    const cookieStr = composeCookie({
      cookieToken: cookieTokenV1,
      ltoken: ltokenV1,
      cookieTokenV2,
      ltokenV2,
      accountId,
      mid,
      stuid: effectiveStuid,
    })
    console.log('[login] using web v2 cookie auth without stoken (gacha unavailable)')
    return { success: true, cookieStr, stokenObj: { cookieToken: cookieTokenV2, accountId, ltoken: ltokenV2, ltuid, mid } }
  }
  if (cookieTokenV1 || ltokenV1) {
    console.log('[login] only legacy v1 web cookie found; 7.3+ requires v2 credentials')
    return { success: false, error: '网页登录只返回了旧版凭据，原神 7.3 起需要米游社 V2 凭据，请改用扫码登录' }
  }

  console.log('[login] no valid auth found, cookies:', (capturedCookies || []).map(c => `${c.name}=${c.value.slice(0, 8)}...`).join(', '))
  return { success: false, error: '未检测到登录信息，请确保完成登录后关闭窗口' }
}

ipcMain.handle("genshin-login-and-crawl", async () => {
  const outputDir = path.join(require("os").homedir(), "Downloads")

  const loginResult = await doQRLogin()
  if (!loginResult.success) return loginResult
  rememberAuthSession(loginResult)
  const cookies = loginResult.stokenObj
  const finalCookieStr = loginResult.cookieStr

  return await performGenshinCrawl(finalCookieStr, cookies, outputDir)
})

/** 密码登录 + 爬取（密码登录后调用爬取逻辑） */
ipcMain.handle("genshin-password-login-and-crawl", async () => {
  const outputDir = path.join(require("os").homedir(), "Downloads")
  const loginResult = await doPasswordLogin()
  if (!loginResult.success) return loginResult
  rememberAuthSession(loginResult)
  return await performGenshinCrawl(loginResult.cookieStr, loginResult.stokenObj, outputDir)
})

/** 核心爬取逻辑（登录后执行），被 genshin-login-and-crawl 和 genshin-password-login-and-crawl 共用 */
const GENSHIN_EXT_FIELDS = JSON.stringify({
  proxyStatus: 0, isRoot: 0, romCapacity: "512",
  deviceName: "XiaoMi13", productName: "redmi_k70",
  romRemain: "512", hostname: "dg02-pool03-kvm87",
  screenSize: "1440x2905", isTablet: 0, aaid: "",
  model: "XiaoMi13", brand: "XiaoMi", hardware: "qcom",
  deviceType: "OP5913L1", devId: "REL", serialNumber: "unknown",
  sdCapacity: 512215, buildTime: "1693626947000",
  buildUser: "android-build", simState: 5, ramRemain: "239814",
  appUpdateTimeDiff: 1702604034482,
  deviceInfo: "XiaoMi/redmi_k70/OP5913L1:13/SKQ1.221119.001/T.118e6c7-5aa23-73911:user/release-keys",
  vaid: "", buildType: "user", sdkVersion: "34",
  ui_mode: "UI_MODE_TYPE_NORMAL", isMockLocation: 0,
  cpuType: "arm64-v8a", isAirMode: 0, ringMode: 2,
  chargeStatus: 1, manufacturer: "XiaoMi", emulatorStatus: 0,
  appMemory: "512", osVersion: "14", vendor: "unknown",
  accelerometer: "1.4883357x7.1712894x6.2847486", sdRemain: 239600,
  buildTags: "release-keys", packageName: "com.mihoyo.hyperion",
  networkType: "WiFi", oaid: "", debugStatus: 1,
  ramCapacity: "469679", magnetometer: "20.081251x-27.487501x2.1937501",
  display: "redmi_k70_13.1.0.181(CN01)", appInstallTimeDiff: 1688455751496,
  packageVersion: "2.20.1", gyroscope: "0.030226856x0.014647375x0.010652636",
  batteryStatus: 100, hasKeyboard: 0, board: "taro",
})

/** 获取设备指纹（传入已有指纹续期，或生成全新设备信息） */
async function fetchDeviceFp(prevDeviceFp, deviceId, seedId, bbsDeviceId) {
  const newDeviceId = deviceId || crypto.randomBytes(8).toString("hex")
  const newSeedId = seedId || crypto.randomUUID()
  const newBbsDeviceId = bbsDeviceId || crypto.randomUUID().replace(/-/g, "")
  // 无旧指纹时传随机 13 位占位指纹（匹配胡桃 HutaoDeviceFingerprint：新设备注册）
  // 传空字符串会导致米游社返回未激活指纹 → 后续请求全部 5003
  const fpForBody = prevDeviceFp || crypto.randomBytes(7).toString("hex").slice(0, 13)
  const resp = await fetch("https://public-data-api.mihoyo.com/device-fp/api/getFp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      device_id: newDeviceId,
      bbs_device_id: newBbsDeviceId,
      seed_id: newSeedId,
      seed_time: String(Date.now()),
      platform: "2",
      device_fp: fpForBody,
      app_name: "bbs_cn",
      ext_fields: GENSHIN_EXT_FIELDS,
    }),
  })
  const data = await resp.json()
  return { deviceFp: data?.data?.device_fp || prevDeviceFp, deviceId: newDeviceId, seedId: newSeedId, bbsDeviceId: newBbsDeviceId }
}

/** 核心爬取逻辑（登录后执行），被 genshin-login-and-crawl 和 genshin-password-login-and-crawl 共用 */
async function performGenshinCrawl(finalCookieStr, cookies, outputDir, options = {}) {
  await refreshAuthConfig().catch(() => {})
  let activeCookieStr = finalCookieStr
  let activeSession = cookies ? { cookieStr: finalCookieStr, stokenObj: cookies } : null
  let authRefreshAttempted = false
  const AUTH_RETCODES = new Set([-100, 10001, 10101, 10102])
  // 登录态失效（常见于旧版 V1 会话）时用 stoken 自动重新 V2 换票，最多一次
  const tryRefreshAuth = async () => {
    if (authRefreshAttempted || !activeSession?.stokenObj?.stoken) return false
    authRefreshAttempted = true
    try {
      const refreshed = await refreshSessionCookie(activeSession, { deviceId: getDeviceId53() })
      if (!refreshed) return false
      rememberAuthSession(refreshed)
      activeSession = refreshed
      activeCookieStr = refreshed.cookieStr
      console.log('[genshin] auth cookie refreshed via stoken')
      return true
    } catch (e) {
      console.log('[genshin] auth refresh failed:', e.message)
      return false
    }
  }
  // 获取设备指纹 — 优先从 _app_identity 复用（跨会话）
  let fp = loadFingerprint()
  let deviceFp = fp.deviceFp, deviceId = fp.deviceId, seedId = fp.seedId, bbsDeviceId = fp.bbsDeviceId
  // 尝试从 API 获取/刷新指纹
  try {
    if (!deviceId) deviceId = crypto.randomBytes(8).toString("hex")  // 16 hex chars
    if (!seedId) seedId = crypto.randomUUID()
    if (!bbsDeviceId) bbsDeviceId = crypto.randomUUID().replace(/-/g, "")
    const extFields = GENSHIN_EXT_FIELDS
    // 持久化指纹有效则续期；失效/缺失时用随机 13 位占位注册新设备（避免空字符串返回未激活指纹 → 5003）
    const fpForBody = deviceFp || crypto.randomBytes(7).toString("hex").slice(0, 13)
    const fpBody = JSON.stringify({
      device_id: deviceId,
      bbs_device_id: bbsDeviceId,
      seed_id: seedId,
      seed_time: String(Date.now()),
      platform: "2",
      device_fp: fpForBody,
      app_name: "bbs_cn",
      ext_fields: extFields,
    })
    const fpResp = await fetch("https://public-data-api.mihoyo.com/device-fp/api/getFp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: fpBody,
    })
    const fpText = await fpResp.text()
    console.log("[genshin] device_fp API status:", fpResp.status, "body:", fpText.slice(0, 100))
    try {
      const fpData = JSON.parse(fpText)
      if (fpData?.data?.device_fp) {
        deviceFp = fpData.data.device_fp
        console.log("[genshin] device_fp obtained:", deviceFp.slice(0, 8) + "...")
      }
    } catch (_) {}
  } catch (e) { console.log("[genshin] device_fp fetch failed:", e.message, e.cause) }

  const appVersion = getHoyolabAppVersion()
  const hd = (ds, post) => ({
    "Accept": "application/json",
    "x-rpc-app_version": appVersion,
    "x-rpc-client_type": "5",
    "x-rpc-device_id": getDeviceId53(),
    "x-rpc-device_fp": deviceFp,
    "User-Agent": `Mozilla/5.0 (Linux; Android 15; Pixel 8 Pro) Mobile miHoYoBBS/${appVersion}`,
    "DS": ds,
    "Referer": "https://webstatic.mihoyo.com/app/community-game-records/index.html?v=6",
    "Cookie": activeCookieStr,
    "X-Requested-With": "com.mihoyo.hyperion",
    ...(post ? { "Content-Type": "application/json" } : {}),
  })

  // geetest 验证辅助函数（匹配胡桃 CardClient + RetryIf1034Async）
  async function solveGeetest(cookieStr, challengePath) {
    // Step 1: createVerification
    const createUrl = "https://api-takumi-record.mihoyo.com/game_record/app/card/wapi/createVerification?is_high=true"
    const cvResp = await fetch(createUrl, {
      headers: {
        "Cookie": cookieStr,
        "x-rpc-challenge_game": "2",
        "x-rpc-challenge_path": challengePath,
        "DS": generateDS("is_high=true", ""),
        "x-rpc-app_version": appVersion, "x-rpc-client_type": "5",
        "x-rpc-device_id": getDeviceId53(), "x-rpc-device_fp": deviceFp,
        "User-Agent": `Mozilla/5.0 (Linux; Android 15; Pixel 8 Pro) Mobile miHoYoBBS/${appVersion}`,
      }
    })
    const cvData = await cvResp.json()
    console.log("[genshin] createVerification retcode:", cvData.retcode)
    if (cvData.retcode !== 0) return null

    const { gt, challenge, new_captcha } = cvData.data || {}
    if (!gt || !challenge) { console.log("[genshin] geetest: no gt/challenge"); return null }

    // Step 2: 在 BrowserWindow 中显示极验滑块（匹配胡桃 GeetestWebView2ContentProvider）
    const geetestHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
      body{display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;
      margin:0;background:#1a1a2e;color:#eee;font-family:sans-serif}
      h3{margin:0 0 20px;color:#aaa;font-weight:400;font-size:15px}
    </style></head><body>
      <h3>请完成安全验证</h3>
      <div id="captcha"></div>
      <script src="https://static.geetest.com/static/js/gt.0.5.2.js"></script>
      <script>
        window.geetestDone = null;
        initGeetest({
          protocol: "https://",
          gt: "${gt}",
          challenge: "${challenge}",
          new_captcha: true,
          product: "bind",
          api_server: "api.geetest.com"
        }, function(captchaObj) {
          captchaObj.appendTo("#captcha");
          captchaObj.onReady(function() { captchaObj.verify(); });
          captchaObj.onSuccess(function() {
            var result = captchaObj.getValidate();
            window.geetestDone = JSON.stringify(result);
          });
          captchaObj.onError(function(e) {
            window.geetestDone = JSON.stringify({error: e.message || 'captcha error'});
          });
        });
      </script>
    </body></html>`

    return new Promise((resolve) => {
      const gw = new BrowserWindow({
        width: 400, height: 430,
        title: "安全验证",
        webPreferences: { nodeIntegration: false, contextIsolation: true }
      })
      gw.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(geetestHtml))
      const checkTimer = setInterval(async () => {
        if (gw.isDestroyed()) { clearInterval(checkTimer); resolve(null); return }
        try {
          const result = await gw.webContents.executeJavaScript("window.geetestDone")
          if (result) {
            clearInterval(checkTimer)
            const parsed = JSON.parse(result)
            if (parsed.error) { console.log("[genshin] geetest error:", parsed.error); gw.close(); resolve(null); return }
            console.log("[genshin] geetest completed, geetest_validate:", parsed.geetest_validate?.slice(0, 20) + "...")
            // Step 3: verifyVerification
            const vvBody = JSON.stringify({ geetest_challenge: parsed.geetest_challenge, geetest_validate: parsed.geetest_validate, geetest_seccode: parsed.geetest_seccode })
            const vvResp = await fetch("https://api-takumi-record.mihoyo.com/game_record/app/card/wapi/verifyVerification", {
              method: "POST",
              headers: {
                "Cookie": cookieStr,
                "Content-Type": "application/json",
                "x-rpc-challenge_game": "2",
                "x-rpc-challenge_path": challengePath,
                "DS": generateDS("", vvBody),
                "x-rpc-app_version": appVersion, "x-rpc-client_type": "5",
                "x-rpc-device_id": getDeviceId53(), "x-rpc-device_fp": deviceFp,
                "User-Agent": `Mozilla/5.0 (Linux; Android 15; Pixel 8 Pro) Mobile miHoYoBBS/${appVersion}`,
              },
              body: vvBody
            })
            const vvData = await vvResp.json()
            const challengeFromHeader = vvResp.headers.get("x-rpc-challenge")
            const challengeFromBody = vvData?.data?.challenge || vvData?.challenge
            const challengeHeader = challengeFromHeader || challengeFromBody
            console.log("[genshin] verifyVerification retcode:", vvData.retcode, "header:", !!challengeFromHeader, "body:", !!challengeFromBody)
            gw.close()
            resolve(challengeHeader ? { challenge: challengeHeader, validate: parsed.geetest_validate } : null)
          }
        } catch (_) {}
      }, 1000)
      gw.on("closed", () => { clearInterval(checkTimer); resolve(null) })
    })
  }

  let uid = options.uid ? String(options.uid) : null
  let server = options.server ? String(options.server) : null
  let geetestCancelled = false
  // 匹配胡桃 BindingClient.GetUserGameRolesByCookieAsync:
  // HttpClientConfiguration.Default (无 DS!), CookieType.LToken only
  if (!uid || !server) {
    try {
      const fetchRoles = async () => {
        const r = await fetch(`https://api-takumi.mihoyo.com/binding/api/getUserGameRolesByCookie?game_biz=hk4e_cn`, {
          headers: { "Cookie": activeCookieStr }
        })
        return r.json()
      }
      let d = await fetchRoles()
      if (AUTH_RETCODES.has(d.retcode) && await tryRefreshAuth()) d = await fetchRoles()
      console.log("[genshin] getUserGameRolesByStoken retcode:", d.retcode, "msg:", d.message, "listLen:", d.data?.list?.length)
      if (d.retcode === 0 && d.data?.list?.length > 0) {
        const role = uid ? d.data.list.find(item => String(item.game_uid) === uid) : d.data.list[0]
        if (role) { uid = role.game_uid; server = role.region }
      }
    } catch (e) { console.log("[genshin] getUserGameRolesByStoken error:", e.message) }
  }
  if (!uid) return { success: false, error: "未找到绑定的原神账号" }
  if (!server) server = "cn_gf01"

  const results = {}, BASE = "https://api-takumi-record.mihoyo.com/game_record/app/genshin/api"
  const ts = new Date().toISOString().replace(/[:.]/g, "-"), pf = `genshin_${uid}_${ts}`
  // 读取用户配置：世界树测试开关（控制是否保存 JSON 到 Downloads）
  let saveJson = false
  try {
    const config = _getUserConfigCache()
    if (config?.worldTreeTest) saveJson = true
  } catch (_) {}
  const maybeSave = (fp, data) => { if (saveJson) fs.writeFileSync(fp, data) }
  const crawl = async (key, url, postBody, retryOn1034 = true) => {
    try {
      // 查询参数按字母序排列（DS 签名要求，匹配胡桃 DataSignOptions）
      const qsParts = [];
      if (!postBody) {
        qsParts.push(`role_id=${uid}`, `server=${server}`);
        if (key === "spiralAbyss") qsParts.push("schedule_type=1");
        if (key === "spiralAbyssPrev") qsParts.push("schedule_type=2");
      }
      const qs = qsParts.sort().join("&");
      const body = postBody ? JSON.stringify(postBody, Object.keys(postBody).sort()) : ""
      const ds = generateDS(qs, body)
      const doFetch = (extraHeaders = {}) => fetch(postBody ? url : `${url}?${qs}`, {
        method: postBody ? "POST" : "GET",
        headers: { ...hd(ds, !!postBody), ...extraHeaders },
        ...(postBody ? { body } : {})
      })
      const r = await doFetch()
      let d = await r.json()
      // Cookie 过期 / 只有旧版 V1 凭据时，先用 stoken 刷新再重试一次
      if (AUTH_RETCODES.has(d.retcode) && await tryRefreshAuth()) {
        const rRetry = await doFetch()
        const dRetry = await rRetry.json()
        console.log(`[genshin] ${key}: retcode=${d.retcode} → ${dRetry.retcode} after auth refresh`)
        d = dRetry
      }

      // 5003: 设备指纹不被信任（多为账号/设备级风控，换指纹无效且会加重风控）
      // → 等待后按原指纹重试；仍失败则保留旧数据，等待冷却后下次爬取再试
      if (d.retcode === 5003) {
        console.log(`[genshin] ${key}: retcode=5003, waiting then retrying with same fp...`)
        let d2 = null
        for (let waitTry = 0; waitTry < 2; waitTry++) {
          await new Promise(r => setTimeout(r, 15000 + waitTry * 10000))
          try {
            const r2 = await doFetch()
            d2 = await r2.json()
            if (d2.retcode !== 5003) break
            console.log(`[genshin] ${key}: retcode=5003 (retry ${waitTry+2}), waiting more...`)
          } catch (e) { console.log(`[genshin] ${key}: retry fetch failed:`, e.message) }
        }
        if (d2 && d2.retcode !== 5003) {
          results[key] = d2
          maybeSave(`${outputDir}/${pf}_${key}.json`, JSON.stringify(d2, null, 2))
          console.log(`[genshin] ${key}: retcode=${d2.retcode} (after 5003 retry)`)
          if (d2.retcode === 1034 && retryOn1034) {
            console.log(`[genshin] ${key}: 1034 after 5003 retry, starting geetest...`)
            const pathMap = { index: "index", dailyNote: "dailyNote", characters: "character/list", spiralAbyss: "spiralAbyss", roleBasicInfo: "roleBasicInfo" }
            const challengePath = `/game_record/app/genshin/api/${pathMap[key] || key}`
            const geetestResult = await solveGeetest(activeCookieStr, challengePath)
            if (geetestResult) {
              const r3 = await doFetch({
                "x-rpc-challenge": geetestResult.challenge,
                "x-rpc-validate": geetestResult.validate,
                "x-rpc-seccode": geetestResult.validate + "|jordan",
              })
              const d3 = await r3.json()
              results[key] = d3
              maybeSave(`${outputDir}/${pf}_${key}.json`, JSON.stringify(d3, null, 2))
              console.log(`[genshin] ${key}: retcode=${d3.retcode} (after geetest)`)
            } else {
              geetestCancelled = true
            }
          }
          return
        }
        // 等待重试仍 5003：保留原始 5003 结果（不覆盖旧数据，等待冷却后重试）
        results[key] = d
        maybeSave(`${outputDir}/${pf}_${key}.json`, JSON.stringify(d, null, 2))
        console.log(`[genshin] ${key}: retcode=${d.retcode} (persisted, account cooling down)`)
        return
      }

      // 1034: 需要极验验证（匹配胡桃 RetryIf1034Async）
      if (geetestCancelled) { results[key] = d; return }
      if (d.retcode === 1034 && retryOn1034) {
        console.log(`[genshin] ${key}: 1034, starting geetest...`)
        // 端点路径映射（匹配胡桃 CardVerificationHeaders）
        const pathMap = { index: "index", dailyNote: "dailyNote", characters: "character/list", spiralAbyss: "spiralAbyss", roleBasicInfo: "roleBasicInfo" }
        const challengePath = `/game_record/app/genshin/api/${pathMap[key] || key}`
        const geetestResult = await solveGeetest(activeCookieStr, challengePath)
        if (geetestResult) {
          console.log(`[genshin] ${key}: retrying with challenge...`)
          const r2 = await doFetch({
            "x-rpc-challenge": geetestResult.challenge,
            "x-rpc-validate": geetestResult.validate,
            "x-rpc-seccode": geetestResult.validate + "|jordan",
          })
          const d2 = await r2.json()
          results[key] = d2
          maybeSave(path.join(outputDir, `${pf}_${key}.json`), JSON.stringify(d2, null, 2))
          console.log(`[genshin] ${key}: retcode=${d2.retcode} (after geetest)`)
          return
        }
        console.log(`[genshin] ${key}: geetest failed, saving original 1034 result`)
        geetestCancelled = true
      }

      results[key] = d
      maybeSave(path.join(outputDir, `${pf}_${key}.json`), JSON.stringify(d, null, 2))
      console.log(`[genshin] ${key}: retcode=${d.retcode}`)
    } catch (e) { results[key] = { error: e.message } }
  }
  await crawl("index", `${BASE}/index`)
  await crawl("dailyNote", `${BASE}/dailyNote`)
  await crawl("characters", `${BASE}/character/list`, { role_id: String(uid), server, sort_type: 1 })
  await crawl("spiralAbyss", `${BASE}/spiralAbyss`)
  await crawl("spiralAbyssPrev", `${BASE}/spiralAbyss`)
  await crawl("roleBasicInfo", `${BASE}/roleBasicInfo`)
  // 额外接口（匹配胡桃 GameRecordClient）
  await crawl("actCalendar", `${BASE}/act_calendar`, { role_id: String(uid), server })
  await crawl("roleCombat", `${BASE}/role_combat`)  // 幻想真境剧诗
  await crawl("hardChallenge", `${BASE}/hard_challenge`)  // 幽境危战
  // index 缓存滞后兜底：新版更新后 index 端点可能比 character/list 旧
  // （avatars 数量偏少、缺少新探索区域），等待后重拉一次 index
  if (results.characters?.retcode === 0 && results.index?.retcode === 0) {
    const chLen = results.characters?.data?.list?.length || 0
    for (let attempt = 1; attempt <= 3; attempt++) {
      const avLen = results.index?.data?.avatars?.length || 0
      if (avLen >= chLen) break
      console.log(`[genshin] index avatars(${avLen}) < characters(${chLen}), refetching index (${attempt}/3) after cache delay...`)
      await new Promise(r => setTimeout(r, 8000))
      await crawl("index", `${BASE}/index`)
      console.log(`[genshin] index after refetch ${attempt}: avatars=${results.index?.data?.avatars?.length}`)
    }
  }
  // 角色详细数据（圣遗物+面板），获取所有角色数据（参考胡桃传参，API 支持一次传入全部角色）
  // 米游社 character/detail 有服务端快照缓存（账号维度），多次请求/等待可触发刷新；不要换指纹（会触发 5003 风控）
  const allCharacterIds = (results.characters?.data?.list || []).map(c => c.id)
  if (allCharacterIds.length > 0) {
    // 多轮重试：等待服务端刷新快照，直到角色详情齐全
    for (let round = 0; round < 3; round++) {
      if (round > 0) {
        console.log(`[genshin] characterDetail round ${round+1}/3: waiting for snapshot refresh...`)
        await new Promise(r => setTimeout(r, 8000))
      }
      await crawl("characterDetail", `${BASE}/character/detail`,
        { role_id: String(uid), server, character_ids: allCharacterIds, sort_type: 1 })
      const gotIds = new Set((results.characterDetail?.data?.list || []).map(c => c.base?.id))
      const missingIds = allCharacterIds.filter(id => !gotIds.has(id))
      console.log(`[genshin] characterDetail round ${round+1}: ${results.characterDetail?.data?.list?.length} chars, missing ${missingIds.length}`)
      if (missingIds.length === 0) break
    }
    // 仍未拿到的角色（可能服务端尚未生成快照）：按缺失的角色单独重试
    const gotIds = new Set((results.characterDetail?.data?.list || []).map(c => c.base?.id))
    const missingIds = allCharacterIds.filter(id => !gotIds.has(id))
    if (missingIds.length > 0) {
      console.log(`[genshin] characterDetail still missing ${missingIds.length} chars, retrying individually...`)
      for (const cid of missingIds) {
        await crawl(`characterDetail_${cid}`, `${BASE}/character/detail`,
          { role_id: String(uid), server, character_ids: [cid], sort_type: 1 })
        const retryRes = results[`characterDetail_${cid}`]
        if (retryRes?.retcode === 0 && retryRes.data?.list?.length) {
          results.characterDetail.data.list.push(...retryRes.data.list)
        }
        delete results[`characterDetail_${cid}`]
      }
      console.log(`[genshin] characterDetail after retry: ${results.characterDetail?.data?.list?.length} chars`)
    }
  }

  const summary = {}
  for (const [k, v] of Object.entries(results)) { summary[k] = v.retcode !== undefined ? { retcode: v.retcode } : { error: v.error } }

  // 保存爬取数据到 user.db — 保存所有成功端点的数据，失败的不覆盖
  // 防止爬取失败（1034/5003）覆盖已有数据
  const hasValidData = Object.values(results).some(v => v?.retcode === 0)
  if (hasValidData) {
    try {
      const db = ensureUserDb()
      if (db) {
        // 加载旧数据，只合并成功的响应 — 从旧数据开始，只覆盖成功的新数据
        let merged = { ...results, _meta: results._meta }
        try {
          const oldStmt = db.prepare("SELECT data_json FROM genshin_accounts WHERE uid = ?")
          oldStmt.bind([String(uid)])
          if (oldStmt.step()) {
            const oldRow = oldStmt.getAsObject()
            const oldData = JSON.parse(oldRow.data_json || '{}')
            oldStmt.free()
            // 从旧数据开始，只替换成功的新端点
            merged = oldData
            for (const [k, v] of Object.entries(results)) {
              if (v?.retcode === 0) merged[k] = v  // 新数据成功 → 更新
            }
            if (oldData._meta) merged._meta = oldData._meta
          } else { oldStmt.free() }
        } catch (_) {}
        // 保存当前设备标识到 _meta 供下次复用
        if (!merged._meta) merged._meta = {}
        merged._meta.device_fp = deviceFp
        merged._meta.device_id = deviceId
        merged._meta.seed_id = seedId
        merged._meta.bbs_device_id = bbsDeviceId
        // 同步保存到 _app_identity（跨会话持久化）
        saveFingerprint({ deviceFp, deviceId, seedId, bbsDeviceId })

        const nickname = merged.index?.data?.role?.nickname || merged.roleBasicInfo?.data?.nickname || ''
        const level = merged.index?.data?.role?.level || merged.roleBasicInfo?.data?.level || 0
        const dataJson = JSON.stringify(merged)
        const stmt = db.prepare(`INSERT OR REPLACE INTO genshin_accounts (uid, server, data_json, nickname, level, updated_at)
          VALUES (?, ?, ?, ?, ?, datetime('now','localtime'))`)
        stmt.bind([String(uid), server, dataJson, nickname, level])
        stmt.step(); stmt.free()
        userDbSave()
        console.log("[genshin] data saved to user.db for UID", uid, "- valid endpoints:", Object.entries(merged).filter(([_,v]) => v?.retcode === 0).map(([k])=>k).join(','))
      }
    } catch (e) { console.log("[genshin] user.db save failed:", e.message) }
  } else {
    console.log("[genshin] no valid data from any endpoint, skipping save")
  }

  return { success: true, uid, server, outputDir, summary, data: results }
}

ipcMain.handle("genshin-logout", () => {
  _genshinCookies = null
  _gachaCookies = null
  clearGenshinSession()
  return { success: true }
})

ipcMain.handle("gacha-login", async () => {
  const result = await doQRLogin()
  if (result.success) rememberAuthSession(result)
  return result
})

ipcMain.handle("gacha-logout", () => {
  _gachaCookies = null
  _genshinCookies = null
  clearGenshinSession()
  return { success: true }
})

ipcMain.handle("gacha-password-login", async () => {
  const result = await doPasswordLogin()
  if (result.success) rememberAuthSession(result)
  return result
})

// 用两个板块共享的登录态爬取世界树账号（祈愿捕捉站扫码后勾选「同时更新世界树」走这里）
ipcMain.handle("genshin-crawl-with-session", async (_event, uid, server) => {
  try {
    if (!_genshinCookies) _genshinCookies = _gachaCookies || loadGenshinSession()
    if (!_genshinCookies?.cookieStr) return { success: false, error: "未登录，请先扫码登录" }
    const outputDir = path.join(require("os").homedir(), "Downloads")
    const result = await performGenshinCrawl(
      _genshinCookies.cookieStr,
      _genshinCookies.stokenObj,
      outputDir,
      { uid: uid ? String(uid) : null, server: server || null },
    )
    if (result && result.success) {
      _gachaCookies = _genshinCookies
      saveGenshinSession(_genshinCookies)
    }
    return result
  } catch (e) {
    return { success: false, error: e.message }
  }
})


// ── 世界树：账号数据 CRUD ──
ipcMain.handle("genshin-list-accounts", () => {
  try {
    const udb = ensureUserDb()
    if (!udb) return { success: true, accounts: [] }
    const stmt = udb.prepare("SELECT uid, server, nickname, level, updated_at FROM genshin_accounts ORDER BY updated_at DESC")
    const accounts = []; while (stmt.step()) accounts.push(stmt.getAsObject()); stmt.free()
    return { success: true, accounts }
  } catch (e) { return { success: false, error: e.message } }
})

ipcMain.handle("genshin-get-account", (_event, uid) => {
  try {
    const udb = ensureUserDb()
    if (!udb) return { success: false, error: "user.db 未初始化" }
    const stmt = udb.prepare("SELECT * FROM genshin_accounts WHERE uid = ?")
    stmt.bind([String(uid)])
    if (stmt.step()) {
      const row = stmt.getAsObject()
      row.data = JSON.parse(row.data_json || '{}')
      stmt.free()
      return { success: true, account: row }
    }
    stmt.free()
    return { success: false, error: "账号不存在" }
  } catch (e) { return { success: false, error: e.message } }
})

ipcMain.handle("genshin-delete-account", (_event, uid) => {
  try {
    const udb = ensureUserDb()
    if (!udb) return { success: false, error: "user.db 未初始化" }
    const stmt = udb.prepare("DELETE FROM genshin_accounts WHERE uid = ?")
    stmt.bind([String(uid)]); stmt.step(); stmt.free()
    userDbSave()
    return { success: true }
  } catch (e) { return { success: false, error: e.message } }
})

// ── GOODScanner 项目更新检查：只读 GitHub latest release，供数据追踪与导入弹窗使用 ──
let _goodscannerReleaseCache = null
ipcMain.handle('check-goodscanner-release', async () => {
  try {
    const now = Date.now()
    if (_goodscannerReleaseCache && now - _goodscannerReleaseCache.at < 10 * 60 * 1000) {
      return { success: true, ..._goodscannerReleaseCache.data, cached: true }
    }
    const release = await fetchJson('https://api.github.com/repos/Anyrainel/GOODScanner/releases/latest', 20000)
    const data = {
      tag: release.tag_name || '',
      name: release.name || release.tag_name || '',
      publishedAt: release.published_at || '',
      url: release.html_url || 'https://github.com/Anyrainel/GOODScanner/releases',
    }
    _goodscannerReleaseCache = { at: now, data }
    return { success: true, ...data }
  } catch (e) {
    return { success: false, error: e.message }
  }
})

// ═══════════════════════════════════════════════════════════════
// 成就目录：随包内置快照 + 用户目录运行时更新
//   · 界面始终先拿到内置数据，后台检查 amos-data 新提交；
//   · 只有新数据校验通过且数量不倒退时才写入 userData；
//   · 更新成功后广播给所有窗口，成就面板无需重启即可看到新条目。
// ═══════════════════════════════════════════════════════════════
let achievementStore = null;

function getAchievementStore() {
  if (achievementStore) return achievementStore;
  achievementStore = createAchievementStore({
    userDataDir: app.getPath('userData'),
    fetchJson: (requestUrl, timeoutMs, headers) => fetchJson(requestUrl, timeoutMs, headers),
    fetchText: (requestUrl, timeoutMs, headers) => fetchText(requestUrl, timeoutMs, headers),
    logger: console,
  });
  achievementStore.onUpdate((payload) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('achievements-catalog-updated', payload);
    }
  });
  return achievementStore;
}

ipcMain.handle('achievements-load', () => {
  try {
    return { success: true, ...getAchievementStore().getSnapshot() };
  } catch (e) {
    console.warn('[achievements] load failed:', e.message);
    return { success: false, error: e.message };
  }
});

ipcMain.handle('achievements-sync', async () => {
  try {
    return await getAchievementStore().sync({ automatic: false, force: true });
  } catch (e) {
    console.warn('[achievements] sync failed:', e.message);
    return { success: false, updated: false, upToDate: false, error: e.message };
  }
});

// ═══════════════════════════════════════════════════════════════
// 数据追踪：远程只读检查 + 本地快照
//   · 只抓目录 / 版本 / revision，不写业务库；
//   · 渲染进程拿本地清单做比对（dbQuery 会合并 user.db）；
//   · 快照只保存成功项，用于区分「本次新增」与「历史待补齐」。
// ═══════════════════════════════════════════════════════════════
const DATA_TRACKING_SNAPSHOT = 'data-tracking.json'
function dataTrackingSnapshotPath() {
  return path.join(app.getPath('userData'), DATA_TRACKING_SNAPSHOT)
}

function trackingCheckedAt() {
  return new Date().toISOString()
}

async function trackingCharacters() {
  const version = await getDataVersion()
  const list = await getCharacterList()
  const items = Object.entries(list)
    .filter(([id, info]) => /^\d+$/.test(id)
      && info.zh !== '旅行者'
      && (info.rank === 'QUALITY_ORANGE' || info.rank === 'QUALITY_PURPLE'))
    .map(([id, info]) => ({ id: Number(id), name: info.zh || info.en || String(id) }))
    .sort((a, b) => a.id - b.id)
  return { items, count: items.length, version }
}

async function trackingWeapons() {
  const version = await getDataVersion()
  const list = await getWeaponList()
  const items = Object.entries(list)
    .filter(([, info]) => info && info.rank >= 1)
    .map(([id, info]) => ({ id: Number(id), name: info.zh || info.en || String(id) }))
  return { items, count: items.length, version }
}

async function trackingArtifacts() {
  const version = await getDataVersion()
  const list = await getArtifactList()
  const items = Object.entries(list)
    .filter(([, info]) => info && info.rank && info.rank.length > 0)
    .map(([id, info]) => {
      const firstAffix = Object.values(info.set || {})[0]
      return { id: Number(id), name: firstAffix?.name?.zh || firstAffix?.name?.en || String(id) }
    })
  return { items, count: items.length, version }
}

async function trackingFoods() {
  const version = await getDataVersion()
  const catalog = await getFoodCatalog()
  const items = (catalog.entries || []).map(entry => ({
    id: Number(entry.id),
    name: entry.base || String(entry.id),
  }))
  return { items, count: items.length, version }
}

async function trackingBooks() {
  const url = `${WIKI_API}?action=query&list=categorymembers`
    + `&cmtitle=${encodeURIComponent('Category:书籍')}&cmlimit=500&format=json&formatversion=2`
  const data = await fetchWithRetry(url, 3, 1200)
  const members = (data && data.query && data.query.categorymembers) || []
  const items = members
    .filter(m => m && m.ns === 0 && m.title)
    .map(m => ({ id: m.title, name: m.title }))
  return { items, count: items.length }
}

async function trackingCharacterVoices() {
  // wiki 没有「角色语音」分类；用 intitle 搜索拿到「<角色名>语音」页面标题。
  // 搜索会混入「旅行者/草语音」「旧版安柏语音」「更新计划/角色语音」等页面，
  // 用 nanoka 角色目录交叉过滤，只保留真实可玩角色的语音页。
  const url = `${WIKI_API}?action=query&list=search`
    + `&srsearch=${encodeURIComponent('intitle:语音')}&srlimit=500&format=json&formatversion=2`
  const [data, characterList] = await Promise.all([
    fetchWithRetry(url, 2, 1200),
    getCharacterList(),
  ])
  const playable = new Set(
    Object.values(characterList || {})
      .map(info => String(info?.zh || '').trim())
      .filter(name => name && name !== '旅行者'),
  )
  const hits = (data && data.query && data.query.search) || []
  const items = []
  for (const hit of hits) {
    const title = String(hit && hit.title || '').trim()
    if (!title.endsWith('语音')) continue
    const name = title.slice(0, -2).trim()
    if (!name || name.includes('/') || !playable.has(name)) continue
    items.push({ id: name, name })
  }
  return { items, count: items.length, totalHits: data?.query?.searchinfo?.totalhits || items.length }
}

function parseWishTrackingSections(raw) {
  // 往期祈愿页会把旧卡池整段注释掉；先移除 HTML 注释，避免把注释里的旧期数算进目录。
  const text = String(raw || '').replace(/<!--[\s\S]*?-->/g, '')
  const moonVersionMap = {}
  for (let i = 1; i <= 8; i++) {
    moonVersionMap[`月之${['', '一', '二', '三', '四', '五', '六', '七', '八'][i]}`] = `6.${i - 1}`
  }
  const sectionRe = /===\s*([^=\n]+?)\s*===/g
  const heads = []
  let match
  while ((match = sectionRe.exec(text)) !== null) {
    heads.push({ header: match[1].trim(), index: match.index, bodyStart: sectionRe.lastIndex })
  }
  const items = []
  for (let i = 0; i < heads.length; i++) {
    const head = heads[i]
    const body = text.slice(head.bodyStart, i + 1 < heads.length ? heads[i + 1].index : text.length)
    if (!/(月之[一二三四五六七八]·第[一二三123]期|\d+\.\d+·第[一二三123]期)/.test(head.header)) continue
    const start = body.match(/\|\s*开始时间\s*=\s*([^\n|]+)/)
      || body.match(/\|\s*开始时间描述\s*=\s*([^\n|]+)/)
    const date = start ? start[1].trim() : ''
    const abs = head.header.match(/^(\d+)\.(\d+)·第([一二三123])期$/)
    const moon = head.header.match(/^(月之[一二三四五六七八])·第([一二三123])期$/)
    const phaseMap = { 一: 1, 二: 2, 三: 3, 1: 1, 2: 2, 3: 3 }
    const version = abs ? `${abs[1]}.${abs[2]}` : (moon ? (moonVersionMap[moon[1]] || '') : '')
    const phase = abs ? (phaseMap[abs[3]] || 1) : (moon ? (phaseMap[moon[2]] || 1) : 1)
    items.push({ id: head.header, name: head.header, label: head.header, date, version, phase })
  }
  items.sort((a, b) => String(a.date).localeCompare(String(b.date)))
  return items
}

async function trackingWishes() {
  // action=raw 只适用于 index.php；走 api.php 会返回 HTML 错误页。
  const rawUrl = `https://wiki.biligame.com/ys/index.php?title=${encodeURIComponent('往期祈愿')}&action=raw`
  const raw = await fetchText(rawUrl, 60000)
  const items = parseWishTrackingSections(raw)
  if (!items.length) throw new Error('往期祈愿页面没有解析到卡池段落')
  const latest = items[items.length - 1]
  return { items, count: items.length, latest }
}

async function trackingChallenges() {
  const version = await getDataVersion()
  const specs = [
    { key: 'tower', type: 'spiral_abyss' },
    { key: 'rolecombat', type: 'imaginarium_theater' },
    { key: 'leyline', type: 'perilous_trail' },
  ]
  const groups = await Promise.all(specs.map(async spec => {
    const data = await fetchJson(`${NANOKA_GI_BASE}/${version}/${spec.key}.json`, 30000)
    return Object.entries(data || {}).map(([id, info]) => ({
      id: Number(id),
      name: (info && (info.zh || info.en)) || String(id),
      begin: (info && info.begin) || '',
      end: (info && info.end) || '',
      type: spec.type,
    }))
  }))
  const items = groups.flat().filter(item => item.begin)
  items.sort((a, b) => String(a.begin).localeCompare(String(b.begin)))
  const latestItem = items[items.length - 1] || null
  const latest = latestItem
    ? { ...latestItem, date: latestItem.begin, label: latestItem.name }
    : null
  return { items: items.map(item => ({ ...item, label: item.name, date: item.begin })), count: items.length, latest, version }
}

async function trackingNorthland() {
  const page = await fetchNorthlandPage()
  return {
    revision: String(page.revid || ''),
    title: page.title || NORTHLAND_PAGE_TITLE,
    charCount: (page.wikitext || '').length,
  }
}

async function trackingWisehall() {
  const xml = await fetchText('https://genshinlore.makotowu.cn/sitemap.xml', 30000)
  const entries = []
  const urlRe = /<url>([\s\S]*?)<\/url>/g
  let match
  while ((match = urlRe.exec(xml)) !== null) {
    const block = match[1]
    const loc = (block.match(/<loc>([\s\S]*?)<\/loc>/) || [])[1] || ''
    const lastmod = (block.match(/<lastmod>([\s\S]*?)<\/lastmod>/) || [])[1] || ''
    if (loc) entries.push({ loc: loc.trim(), lastmod: lastmod.trim() })
  }
  if (!entries.length) throw new Error('sitemap 没有解析到页面')
  entries.sort((a, b) => String(a.lastmod).localeCompare(String(b.lastmod)))
  return {
    count: entries.length,
    lastmod: entries[entries.length - 1].lastmod,
    pages: entries.map(e => e.loc),
  }
}

async function trackingQuests() {
  const payload = await fetchQuestJson(questCrawl.questIndexUrl(), 60000)
  const index = questCrawl.parseQuestIndex(payload)
  if (!index.total) throw new Error('旅记线上目录为空')
  const items = index.chapters.map(chapter => ({
    id: Number(chapter.id),
    name: chapter.chapterTitle || String(chapter.id),
    type: chapter.type || '',
  }))
  return { items, count: items.length, counts: index.counts }
}

async function trackingAchievements() {
  const url = 'https://api.github.com/repos/YuehaiTeam/amos-data/commits'
    + '?path=json%2Fachievements%2Findex.json&per_page=1'
  const commits = await fetchJson(url, 20000)
  const first = Array.isArray(commits) ? commits[0] : null
  if (!first || !first.sha) throw new Error('amos-data 提交记录为空')
  return {
    commit: first.sha,
    date: first.commit?.committer?.date || first.commit?.author?.date || '',
    url: first.html_url || 'https://github.com/YuehaiTeam/amos-data/commits/main/json/achievements/index.json',
  }
}

async function trackingGoodscanner() {
  const release = await fetchJson(
    'https://api.github.com/repos/Anyrainel/GOODScanner/releases/latest', 20000)
  return {
    tag: release.tag_name || '',
    name: release.name || release.tag_name || '',
    publishedAt: release.published_at || '',
    url: release.html_url || 'https://github.com/Anyrainel/GOODScanner/releases',
  }
}

ipcMain.handle('data-tracking-check', async (_event, sourceId) => {
  try {
    const id = String(sourceId || '')
    let data
    switch (id) {
      case 'characters': data = await trackingCharacters(); break
      case 'character-voices': data = await trackingCharacterVoices(); break
      case 'weapons': data = await trackingWeapons(); break
      case 'artifacts': data = await trackingArtifacts(); break
      case 'foods': data = await trackingFoods(); break
      case 'materials':
        throw new Error('材料没有独立在线目录；请在角色 / 武器 / 食物爬虫里补齐')
      case 'books': data = await trackingBooks(); break
      case 'wishes': data = await trackingWishes(); break
      case 'challenges': data = await trackingChallenges(); break
      case 'northland': data = await trackingNorthland(); break
      case 'wisehall': data = await trackingWisehall(); break
      case 'quests': data = await trackingQuests(); break
      case 'achievements': data = await trackingAchievements(); break
      case 'goodscanner': data = await trackingGoodscanner(); break
      default:
        throw new Error(`未知的追踪数据源：${id}`)
    }
    return { success: true, source: id, checkedAt: trackingCheckedAt(), data }
  } catch (e) {
    console.warn('[data-tracking] check failed:', sourceId, e.message)
    return { success: false, source: String(sourceId || ''), error: e.message }
  }
})

ipcMain.handle('data-tracking-load', () => {
  try {
    const file = dataTrackingSnapshotPath()
    if (!fs.existsSync(file)) return { success: true, snapshot: null }
    const raw = fs.readFileSync(file, 'utf-8')
    const snapshot = JSON.parse(raw)
    if (!snapshot || typeof snapshot !== 'object' || !snapshot.sources) {
      return { success: true, snapshot: null, warning: '快照格式无效，已忽略' }
    }
    return { success: true, snapshot }
  } catch (e) {
    return { success: false, error: e.message }
  }
})

ipcMain.handle('data-tracking-save', (_event, snapshot) => {
  try {
    if (!snapshot || typeof snapshot !== 'object' || !snapshot.sources || typeof snapshot.sources !== 'object') {
      throw new Error('快照格式无效')
    }
    const text = JSON.stringify(snapshot, null, 2)
    if (Buffer.byteLength(text, 'utf8') > 2 * 1024 * 1024) throw new Error('快照超过 2 MB，已拒绝写入')
    const file = dataTrackingSnapshotPath()
    const tmp = file + '.tmp'
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(tmp, text, 'utf-8')
    fs.renameSync(tmp, file)
    return { success: true }
  } catch (e) {
    return { success: false, error: e.message }
  }
})

// ── GOOD 数据：选择文件 / 快照读写（终端只负责读取 GGScanner 的结果）──
const GOOD_MAX_BYTES = 64 * 1024 * 1024

function validateGoodText(text) {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, error: '文件内容为空' }
  if (Buffer.byteLength(text, 'utf8') > GOOD_MAX_BYTES) return { ok: false, error: '文件超过 64 MB，已拒绝' }
  let data
  try { data = JSON.parse(text) } catch (e) { return { ok: false, error: `JSON 解析失败：${e.message}` } }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, error: '不是有效的 GOOD 对象' }
  // 既接受 GGScanner 的顶层 GOOD，也接受 ggcapture 的 { schema, engine, data } 信封
  const document = data.data && typeof data.data === 'object' && data.data.format === 'GOOD' ? data.data : data
  if (document.format !== 'GOOD') return { ok: false, error: 'format 应为 "GOOD"' }
  if (Number(document.version) !== 3) return { ok: false, error: `只支持 GOOD v3，实际是 v${document.version}` }
  return { ok: true, data }
}

ipcMain.handle('good-import-pick', async () => {
  try {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择 GOOD 数据文件',
      filters: [{ name: 'GOOD JSON', extensions: ['json'] }],
      properties: ['openFile'],
    })
    if (result.canceled || !result.filePaths?.length) return { success: false, canceled: true }
    const filePath = result.filePaths[0]
    const stat = fs.statSync(filePath)
    if (!stat.isFile()) return { success: false, error: '选择的不是文件' }
    if (stat.size > GOOD_MAX_BYTES) return { success: false, error: '文件超过 64 MB，已拒绝' }
    const text = fs.readFileSync(filePath, 'utf8')
    return { success: true, path: filePath, fileName: path.basename(filePath), text }
  } catch (e) { return { success: false, error: e.message } }
})

ipcMain.handle('good-import-save', (_event, payload) => {
  try {
    const { text, uid = '', source = '', stats = null, capturedAt = null, captureStartedAt = null, elapsedMs = null } = payload || {}
    const checked = validateGoodText(text)
    if (!checked.ok) return { success: false, error: checked.error }
    const udb = ensureUserDb()
    if (!udb) return { success: false, error: 'user.db 未初始化' }
    const id = crypto.randomUUID()
    const uidText = String(uid || '').trim().slice(0, 32) || null
    const sourceText = String(source || '').trim().slice(0, 512) || null
    const statsText = stats && typeof stats === 'object' ? JSON.stringify(stats) : null
    const captured = Number(capturedAt) > 0 ? Math.round(Number(capturedAt)) : null
    const started = Number(captureStartedAt) > 0 ? Math.round(Number(captureStartedAt)) : null
    const elapsed = elapsedMs != null && Number(elapsedMs) >= 0 ? Math.round(Number(elapsedMs)) : null
    const stmt = udb.prepare('INSERT INTO good_snapshots (id, uid, source, text, stats, captured_at, capture_started_at, elapsed_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    stmt.bind([id, uidText, sourceText, text, statsText, captured, started, elapsed])
    stmt.step(); stmt.free()
    userDbSave()
    return { success: true, id }
  } catch (e) { return { success: false, error: e.message } }
})

ipcMain.handle('good-import-list', () => {
  try {
    const udb = ensureUserDb()
    if (!udb) return { success: true, snapshots: [] }
    const stmt = udb.prepare('SELECT id, uid, source, stats, captured_at, capture_started_at, elapsed_ms, created_at FROM good_snapshots ORDER BY created_at DESC LIMIT 500')
    const snapshots = []
    while (stmt.step()) {
      const row = stmt.getAsObject()
      try { row.stats = row.stats ? JSON.parse(row.stats) : null } catch (_) { row.stats = null }
      snapshots.push(row)
    }
    stmt.free()
    return { success: true, snapshots }
  } catch (e) { return { success: false, error: e.message } }
})

ipcMain.handle('good-import-get', (_event, id) => {
  try {
    const udb = ensureUserDb()
    if (!udb) return { success: false, error: 'user.db 未初始化' }
    const stmt = udb.prepare('SELECT * FROM good_snapshots WHERE id = ?')
    stmt.bind([String(id)])
    if (!stmt.step()) { stmt.free(); return { success: false, error: '快照不存在' } }
    const row = stmt.getAsObject()
    stmt.free()
    try { row.stats = row.stats ? JSON.parse(row.stats) : null } catch (_) { row.stats = null }
    return { success: true, snapshot: row }
  } catch (e) { return { success: false, error: e.message } }
})

ipcMain.handle('good-import-latest', (_event, uid) => {
  try {
    const udb = ensureUserDb()
    if (!udb) return { success: false, error: 'user.db 未初始化' }
    const key = String(uid ?? '').trim()
    if (!key) return { success: false, error: '缺少 UID' }
    const stmt = udb.prepare('SELECT * FROM good_snapshots WHERE uid = ? ORDER BY created_at DESC, rowid DESC LIMIT 1')
    stmt.bind([key])
    if (!stmt.step()) { stmt.free(); return { success: false, error: '该账号还没有 GOOD 快照' } }
    const row = stmt.getAsObject()
    stmt.free()
    try { row.stats = row.stats ? JSON.parse(row.stats) : null } catch (_) { row.stats = null }
    return { success: true, snapshot: row }
  } catch (e) { return { success: false, error: e.message } }
})

ipcMain.handle('good-import-bind', (_event, id, uid) => {
  try {
    const udb = ensureUserDb()
    if (!udb) return { success: false, error: 'user.db 未初始化' }
    const key = String(uid ?? '').trim().slice(0, 32)
    if (!key) return { success: false, error: 'UID 不能为空' }
    const stmt = udb.prepare('UPDATE good_snapshots SET uid = ? WHERE id = ?')
    stmt.bind([key, String(id)]); stmt.step(); stmt.free()
    userDbSave()
    return { success: true }
  } catch (e) { return { success: false, error: e.message } }
})

ipcMain.handle('good-import-delete', (_event, id) => {
  try {
    const udb = ensureUserDb()
    if (!udb) return { success: false, error: 'user.db 未初始化' }
    const stmt = udb.prepare('DELETE FROM good_snapshots WHERE id = ?')
    stmt.bind([String(id)]); stmt.step(); stmt.free()
    userDbSave()
    return { success: true }
  } catch (e) { return { success: false, error: e.message } }
})

// ── 世界树 · 圣遗物练度分析：加载/保存角色有效副词条配置（user.db，按角色ID跨账号生效）──
ipcMain.handle("worldtree-build-load", (_event, characterId) => {
  try {
    const udb = ensureUserDb()
    if (!udb) return { success: true, config: null }
    const stmt = udb.prepare("SELECT effective_subs, weights FROM worldtree_build_configs WHERE character_id = ?")
    stmt.bind([Number(characterId)])
    if (stmt.step()) {
      const row = stmt.getAsObject(); stmt.free()
      return { success: true, config: { effectiveSubs: JSON.parse(row.effective_subs || '[]'), weights: JSON.parse(row.weights || '{}') } }
    }
    stmt.free()
    return { success: true, config: null }
  } catch (e) { return { success: false, error: e.message } }
})

ipcMain.handle("worldtree-build-save", (_event, characterId, config) => {
  try {
    const udb = ensureUserDb()
    if (!udb) return { success: false, error: "user.db 未初始化" }
    const subs = JSON.stringify(config?.effectiveSubs || [])
    const weights = JSON.stringify(config?.weights || {})
    const stmt = udb.prepare(`INSERT OR REPLACE INTO worldtree_build_configs (character_id, effective_subs, weights, updated_at)
      VALUES (?, ?, ?, datetime('now','localtime'))`)
    stmt.bind([Number(characterId), subs, weights]); stmt.step(); stmt.free()
    userDbSave()
    return { success: true }
  } catch (e) { return { success: false, error: e.message } }
})

// ── 世界树 · 圣遗物分配方案（user.db，按账号 + 角色保存；含实战分析配置）──
ipcMain.handle("worldtree-artifact-plans-load", (_event, uid, characterId) => {
  try {
    const udb = ensureUserDb()
    if (!udb) return { success: true, plans: [] }
    const stmt = udb.prepare("SELECT plans_json FROM worldtree_artifact_plans WHERE account_uid = ? AND character_id = ?")
    stmt.bind([String(uid || 'na'), Number(characterId)])
    if (stmt.step()) {
      const row = stmt.getAsObject(); stmt.free()
      let plans = []
      try { plans = JSON.parse(row.plans_json || '[]') } catch (_) {}
      return { success: true, plans: Array.isArray(plans) ? plans : [] }
    }
    stmt.free()
    return { success: true, plans: [] }
  } catch (e) { return { success: false, error: e.message, plans: [] } }
})

ipcMain.handle("worldtree-artifact-plans-save", (_event, uid, characterId, plans) => {
  try {
    const udb = ensureUserDb()
    if (!udb) return { success: false, error: "user.db 未初始化" }
    const stmt = udb.prepare(`INSERT OR REPLACE INTO worldtree_artifact_plans (account_uid, character_id, plans_json, updated_at)
      VALUES (?, ?, ?, datetime('now','localtime'))`)
    stmt.bind([String(uid || 'na'), Number(characterId), JSON.stringify(Array.isArray(plans) ? plans : [])])
    stmt.step(); stmt.free()
    userDbSave()
    return { success: true }
  } catch (e) { return { success: false, error: e.message } }
})

// ── 提瓦特实战分析局：多配装存档（user.db）──
function ensureCombatLabTable(targetDb) {
  if (!targetDb) return
  try {
    targetDb.exec(`CREATE TABLE IF NOT EXISTS combat_lab_loadouts (
      id TEXT PRIMARY KEY,
      character_id INTEGER,
      character_name TEXT,
      name TEXT NOT NULL,
      data_json TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now','localtime')),
      updated_at TEXT DEFAULT (datetime('now','localtime'))
    )`)
    targetDb.exec('CREATE INDEX IF NOT EXISTS idx_combat_lab_loadouts_char ON combat_lab_loadouts(character_id)')
  } catch (e) { console.warn('[combat-lab] ensure table failed:', e.message) }
}

function parseCombatLabRow(row) {
  let data = {}
  try { data = JSON.parse(row.data_json || '{}') } catch (_) {}
  return {
    id: row.id,
    characterId: row.character_id == null ? null : Number(row.character_id),
    characterName: row.character_name || '',
    name: row.name || '未命名配装',
    data: data && typeof data === 'object' ? data : {},
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
  }
}

ipcMain.handle('combat-lab-loadouts-list', () => {
  try {
    const udb = ensureUserDb()
    if (!udb) return { success: true, loadouts: [] }
    ensureCombatLabTable(udb)
    const rows = safeCombatRows(udb, 'SELECT * FROM combat_lab_loadouts ORDER BY updated_at DESC, created_at DESC')
    return { success: true, loadouts: rows.map(parseCombatLabRow) }
  } catch (e) {
    console.error('[combat-lab-loadouts-list]', e.message)
    return { success: false, error: e.message, loadouts: [] }
  }
})

ipcMain.handle('combat-lab-loadouts-save', (_event, payload = {}) => {
  try {
    const udb = ensureUserDb()
    if (!udb) return { success: false, error: 'user.db 未初始化' }
    ensureCombatLabTable(udb)
    const id = String(payload.id || `lab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
    const characterId = payload.characterId == null || payload.characterId === '' ? null : Number(payload.characterId)
    const characterName = String(payload.characterName || '')
    const name = String(payload.name || '未命名配装').trim() || '未命名配装'
    const data = payload.data && typeof payload.data === 'object' ? payload.data : {}
    dbRunOnDb(udb, `INSERT OR REPLACE INTO combat_lab_loadouts
      (id, character_id, character_name, name, data_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, COALESCE((SELECT created_at FROM combat_lab_loadouts WHERE id = ?), datetime('now','localtime')), datetime('now','localtime'))`,
      [id, Number.isFinite(characterId) ? characterId : null, characterName, name, JSON.stringify(data), id])
    userDbSave()
    return { success: true, id }
  } catch (e) {
    console.error('[combat-lab-loadouts-save]', e.message)
    return { success: false, error: e.message }
  }
})

ipcMain.handle('combat-lab-loadouts-delete', (_event, id) => {
  try {
    const udb = ensureUserDb()
    if (!udb) return { success: false, error: 'user.db 未初始化' }
    ensureCombatLabTable(udb)
    const value = String(id || '')
    if (!value) return { success: false, error: '缺少配装 id' }
    dbRunOnDb(udb, 'DELETE FROM combat_lab_loadouts WHERE id = ?', [value])
    userDbSave()
    return { success: true }
  } catch (e) {
    console.error('[combat-lab-loadouts-delete]', e.message)
    return { success: false, error: e.message }
  }
})

// 世界树「实战最佳搭配」搜索使用：取该角色最近一次保存的分析配置
ipcMain.handle('combat-lab-latest-config', (_event, characterId) => {
  try {
    const udb = ensureUserDb()
    if (!udb) return { success: true, config: null }
    ensureCombatLabTable(udb)
    const id = Number(characterId)
    const rows = Number.isFinite(id) && id > 0
      ? safeCombatRows(udb, 'SELECT * FROM combat_lab_loadouts WHERE character_id = ? ORDER BY updated_at DESC LIMIT 1', [id])
      : safeCombatRows(udb, 'SELECT * FROM combat_lab_loadouts ORDER BY updated_at DESC LIMIT 1')
    const row = rows[0]
    if (!row) return { success: true, config: null }
    const parsed = parseCombatLabRow(row)
    return {
      success: true,
      config: parsed.data?.analysis && typeof parsed.data.analysis === 'object' ? parsed.data.analysis : null,
      loadoutName: parsed.name,
      loadoutId: parsed.id,
      updatedAt: parsed.updatedAt,
    }
  } catch (e) {
    console.error('[combat-lab-latest-config]', e.message)
    return { success: false, error: e.message, config: null }
  }
})


// ── 实战分析 v2：增减益包 / 测试组合（基准库 + user.db）──
function parseCombatPackageRow(row, storage) {
  let config = {};
  let data = {};
  try { config = JSON.parse(row.config_json || '{}') } catch (_) {}
  try { data = JSON.parse(row.data_json || '{}') } catch (_) {}
  return {
    id: row.id,
    seriesId: row.series_id,
    name: row.name,
    ownerType: row.owner_type || 'other',
    ownerKey: row.owner_key || '',
    ownerName: row.owner_name || '',
    ownerImage: row.owner_image || '',
    config: config && typeof config === 'object' ? config : {},
    baseVariant: Number(row.base_variant) === 1,
    data: data && typeof data === 'object' ? data : {},
    storage,
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
  };
}

function safeCombatRows(targetDb, sql, params = []) {
  if (!targetDb) return [];
  try { return dbAllOnDb(targetDb, sql, params); } catch (_) { return []; }
}

function combatPackageSortKey(row) {
  const config = (() => { try { return JSON.parse(row.config_json || '{}'); } catch (_) { return {}; } })();
  return Number(config.constellation ?? config.refinement ?? config.order ?? 0);
}

ipcMain.handle('combat-packages-list', () => {
  try {
    ensureCombatTables(db);
    const udb = ensureUserDb();
    ensureCombatTables(udb);
    const baseline = safeCombatRows(db, 'SELECT * FROM combat_buff_packages').map((row) => parseCombatPackageRow(row, 'baseline'));
    const user = safeCombatRows(udb, 'SELECT * FROM combat_buff_packages').map((row) => parseCombatPackageRow(row, 'user'));
    const merged = new Map();
    for (const row of baseline) merged.set(row.id, row);
    // user 覆盖同 id 的基准库包（只在 id 冲突时；系列可以分居两侧）
    for (const row of user) merged.set(row.id, row);
    const packages = [...merged.values()].sort((a, b) => (
      String(a.seriesId).localeCompare(String(b.seriesId))
      || Number(b.baseVariant) - Number(a.baseVariant)
      || combatPackageSortKey({ config_json: JSON.stringify(a.config) }) - combatPackageSortKey({ config_json: JSON.stringify(b.config) })
      || String(a.name).localeCompare(String(b.name))
    ));
    return { success: true, packages };
  } catch (e) {
    console.error('[combat-packages-list]', e.message);
    return { success: false, error: e.message, packages: [] };
  }
});

ipcMain.handle('combat-packages-save', (_event, payload = {}) => {
  try {
    const storage = payload.storage === 'baseline' ? 'baseline' : 'user';
    if (storage === 'baseline' && !devMode) return { success: false, error: '只有开发者模式可以写入基准库' };
    const target = storage === 'baseline' ? db : ensureUserDb();
    if (!target) return { success: false, error: '数据库未初始化' };
    ensureCombatTables(target);
    const id = String(payload.id || `pkg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    const seriesId = String(payload.seriesId || id);
    const name = String(payload.name || '未命名增减益包').trim() || '未命名增减益包';
    const ownerType = String(payload.ownerType || 'other');
    const config = payload.config && typeof payload.config === 'object' ? payload.config : {};
    const data = payload.data && typeof payload.data === 'object' ? payload.data : {};
    const baseVariant = payload.baseVariant === true || payload.baseVariant === 1 ? 1 : 0;
    dbRunOnDb(target, `INSERT OR REPLACE INTO combat_buff_packages
      (id, series_id, name, owner_type, owner_key, owner_name, owner_image, config_json, base_variant, data_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT created_at FROM combat_buff_packages WHERE id = ?), datetime('now','localtime')), datetime('now','localtime'))`,
      [id, seriesId, name, ownerType, String(payload.ownerKey || ''), String(payload.ownerName || ''),
        String(payload.ownerImage || ''), JSON.stringify(config), baseVariant, JSON.stringify(data), id]);
    if (storage === 'baseline') dbSave(); else userDbSave();
    return { success: true, id, seriesId, storage };
  } catch (e) {
    console.error('[combat-packages-save]', e.message);
    return { success: false, error: e.message };
  }
});

ipcMain.handle('combat-packages-delete', (_event, payload = {}) => {
  try {
    const storage = payload.storage === 'baseline' ? 'baseline' : 'user';
    if (storage === 'baseline' && !devMode) return { success: false, error: '基准库包只读；请使用开发者模式' };
    const target = storage === 'baseline' ? db : ensureUserDb();
    if (!target) return { success: false, error: '数据库未初始化' };
    ensureCombatTables(target);
    const id = String(payload.id || '');
    if (!id) return { success: false, error: '缺少包 id' };
    const current = safeCombatRows(target, 'SELECT series_id FROM combat_buff_packages WHERE id = ?', [id])[0];
    dbRunOnDb(target, 'DELETE FROM combat_buff_packages WHERE id = ?', [id]);
    // 如果删掉的是标准包，把同系列剩余的最低配置提升为标准
    if (current?.series_id) {
      const remaining = safeCombatRows(target, 'SELECT * FROM combat_buff_packages WHERE series_id = ?', [current.series_id]);
      if (remaining.length && !remaining.some((row) => Number(row.base_variant) === 1)) {
        const promoted = [...remaining].sort((a, b) => combatPackageSortKey(a) - combatPackageSortKey(b))[0];
        if (promoted) dbRunOnDb(target, 'UPDATE combat_buff_packages SET base_variant = 1, updated_at = datetime(\'now\',\'localtime\') WHERE id = ?', [promoted.id]);
      }
    }
    if (storage === 'baseline') dbSave(); else userDbSave();
    return { success: true };
  } catch (e) {
    console.error('[combat-packages-delete]', e.message);
    return { success: false, error: e.message };
  }
});

ipcMain.handle('combat-packages-transfer', (_event, payload = {}) => {
  try {
    if (!devMode) return { success: false, error: '只有开发者模式可以转移增减益包' };
    const forward = payload.direction !== 'toUser'; // 默认转入基准库
    const targetStorage = forward ? 'baseline' : 'user';
    const target = forward ? db : ensureUserDb();
    const other = forward ? ensureUserDb() : db;
    if (!target || !other) return { success: false, error: '数据库未初始化' };
    ensureCombatTables(target);
    ensureCombatTables(other);
    const seriesId = String(payload.seriesId || '');
    if (!seriesId) return { success: false, error: '缺少系列 id' };
    const baselineRows = safeCombatRows(db, 'SELECT * FROM combat_buff_packages WHERE series_id = ?', [seriesId]);
    const userRows = safeCombatRows(ensureUserDb(), 'SELECT * FROM combat_buff_packages WHERE series_id = ?', [seriesId]);
    // 整系列合并：同一 id 以 user 行为准，避免转移时丢失任一侧的差分
    const merged = new Map();
    for (const row of baselineRows) merged.set(row.id, row);
    for (const row of userRows) merged.set(row.id, row);
    const rows = [...merged.values()];
    if (!rows.length) return { success: false, error: '没有找到该系列' };
    // 先把合并结果提交到目标库，再删除来源库；避免中途失败时两边都被清空。
    try {
      target.exec('BEGIN TRANSACTION');
      for (const row of rows) {
        dbRunOnDb(target, `INSERT OR REPLACE INTO combat_buff_packages
          (id, series_id, name, owner_type, owner_key, owner_name, owner_image, config_json, base_variant, data_json, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now','localtime'))`,
          [row.id, row.series_id, row.name, row.owner_type, row.owner_key, row.owner_name, row.owner_image,
            row.config_json, Number(row.base_variant) || 0, row.data_json, row.created_at || '']);
      }
      target.exec('COMMIT');
    } catch (e) {
      try { target.exec('ROLLBACK'); } catch (_) {}
      throw e;
    }
    // 目标库已包含两侧全部变体；来源库只删同系列，避免误删目标库刚写入的行。
    dbRunOnDb(other, 'DELETE FROM combat_buff_packages WHERE series_id = ?', [seriesId]);
    dbSave();
    userDbSave();
    return { success: true, direction: targetStorage, count: rows.length };
  } catch (e) {
    console.error('[combat-packages-transfer]', e.message);
    return { success: false, error: e.message };
  }
});

function parseCombatComboRow(row) {
  let data = {};
  try { data = JSON.parse(row.data_json || '{}'); } catch (_) {}
  return {
    id: row.id,
    characterId: row.character_id == null ? null : Number(row.character_id),
    characterName: row.character_name || '',
    name: row.name,
    data: data && typeof data === 'object' ? data : {},
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
  };
}

ipcMain.handle('combat-combos-list', () => {
  try {
    const udb = ensureUserDb();
    if (!udb) return { success: true, combos: [] };
    ensureCombatTables(udb);
    const rows = safeCombatRows(udb, 'SELECT * FROM combat_test_combinations ORDER BY updated_at DESC, created_at DESC');
    return { success: true, combos: rows.map(parseCombatComboRow) };
  } catch (e) {
    console.error('[combat-combos-list]', e.message);
    return { success: false, error: e.message, combos: [] };
  }
});

ipcMain.handle('combat-combos-save', (_event, payload = {}) => {
  try {
    const udb = ensureUserDb();
    if (!udb) return { success: false, error: 'user.db 未初始化' };
    ensureCombatTables(udb);
    const id = String(payload.id || `combo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    const name = String(payload.name || '未命名测试组合').trim() || '未命名测试组合';
    const data = payload.data && typeof payload.data === 'object' ? payload.data : {};
    dbRunOnDb(udb, `INSERT OR REPLACE INTO combat_test_combinations
      (id, character_id, character_name, name, data_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, COALESCE((SELECT created_at FROM combat_test_combinations WHERE id = ?), datetime('now','localtime')), datetime('now','localtime'))`,
      [id, payload.characterId == null ? null : Number(payload.characterId), String(payload.characterName || ''),
        name, JSON.stringify(data), id]);
    userDbSave();
    return { success: true, id };
  } catch (e) {
    console.error('[combat-combos-save]', e.message);
    return { success: false, error: e.message };
  }
});

ipcMain.handle('combat-combos-rename', (_event, payload = {}) => {
  try {
    const udb = ensureUserDb();
    if (!udb) return { success: false, error: 'user.db 未初始化' };
    ensureCombatTables(udb);
    const id = String(payload.id || '');
    const name = String(payload.name || '').trim();
    if (!id) return { success: false, error: '缺少组合 id' };
    if (!name) return { success: false, error: '组合名称不能为空' };
    dbRunOnDb(udb, "UPDATE combat_test_combinations SET name = ?, updated_at = datetime('now','localtime') WHERE id = ?", [name, id]);
    userDbSave();
    return { success: true, id, name };
  } catch (e) {
    console.error('[combat-combos-rename]', e.message);
    return { success: false, error: e.message };
  }
});

ipcMain.handle('combat-combos-delete', (_event, id) => {
  try {
    const udb = ensureUserDb();
    if (!udb) return { success: false, error: 'user.db 未初始化' };
    ensureCombatTables(udb);
    dbRunOnDb(udb, 'DELETE FROM combat_test_combinations WHERE id = ?', [String(id || '')]);
    userDbSave();
    return { success: true };
  } catch (e) {
    console.error('[combat-combos-delete]', e.message);
    return { success: false, error: e.message };
  }
});

// ── 养成计算器：计算状态读写（user.db，跨会话保留）──
// 每个角色/武器一份：进度条区间、已有材料、合成加成选人；'ui' 存全局偏好与上次打开的实体
ipcMain.handle("traincalc-state-load", (_event, entityKey) => {
  try {
    const udb = ensureUserDb()
    if (!udb) return { success: true, state: null }
    const stmt = udb.prepare("SELECT data_json FROM traincalc_states WHERE entity_key = ?")
    stmt.bind([String(entityKey)])
    if (stmt.step()) {
      const row = stmt.getAsObject(); stmt.free()
      return { success: true, state: JSON.parse(row.data_json || '{}') }
    }
    stmt.free()
    return { success: true, state: null }
  } catch (e) { return { success: false, error: e.message } }
})

ipcMain.handle("traincalc-state-save", (_event, entityKey, state) => {
  try {
    const udb = ensureUserDb()
    if (!udb) return { success: false, error: "user.db 未初始化" }
    const stmt = udb.prepare(`INSERT OR REPLACE INTO traincalc_states (entity_key, data_json, updated_at)
      VALUES (?, ?, datetime('now','localtime'))`)
    stmt.bind([String(entityKey), JSON.stringify(state || {})]); stmt.step(); stmt.free()
    userDbSave()
    return { success: true }
  } catch (e) { return { success: false, error: e.message } }
})

// 一次性取回全部状态（打开计算器时用，避免逐条 IPC）
ipcMain.handle("traincalc-state-load-all", () => {
  try {
    const udb = ensureUserDb()
    if (!udb) return { success: true, states: {} }
    const stmt = udb.prepare("SELECT entity_key, data_json FROM traincalc_states")
    const states = {}
    while (stmt.step()) {
      const row = stmt.getAsObject()
      try { states[row.entity_key] = JSON.parse(row.data_json || '{}') } catch (_) { states[row.entity_key] = {} }
    }
    stmt.free()
    return { success: true, states }
  } catch (e) { return { success: false, error: e.message } }
})

ipcMain.handle("traincalc-state-clear", (_event, entityKey) => {
  try {
    const udb = ensureUserDb()
    if (!udb) return { success: false, error: "user.db 未初始化" }
    if (entityKey) {
      const stmt = udb.prepare("DELETE FROM traincalc_states WHERE entity_key = ?")
      stmt.bind([String(entityKey)]); stmt.step(); stmt.free()
    } else {
      udb.exec("DELETE FROM traincalc_states")
    }
    userDbSave()
    return { success: true }
  } catch (e) { return { success: false, error: e.message } }
})

// ── 世界树：刷新实时便笺 ──
ipcMain.handle("genshin-refetch-daily", async (_event, uid) => {
  try {
    await refreshAuthConfig().catch(() => {})
    // 重新读取账号获取 cookie
    const udb = ensureUserDb()
    if (!udb) return { success: false, error: "user.db 未初始化" }
    const accStmt = udb.prepare("SELECT data_json FROM genshin_accounts WHERE uid = ?")
    accStmt.bind([String(uid)])
    if (!accStmt.step()) { accStmt.free(); return { success: false, error: "账号不存在" } }
    const row = accStmt.getAsObject(); accStmt.free()
    const data = JSON.parse(row.data_json || '{}')
    const crawlData = data.index?.data
    if (!crawlData?.role) return { success: false, error: "无角色数据" }

    // 重启后内存里的登录态会丢失：首次同步时从加密文件恢复
    if (!_genshinCookies) _genshinCookies = loadGenshinSession()
    if (!_genshinCookies?.cookieStr) return { success: false, error: "登录已失效，请重新扫码登录" }

    // 使用持久化设备指纹与自动刷新的版本号（不再硬编码旧 iOS 指纹 / 版本）
    let fpNow = loadFingerprint()
    if (!fpNow.deviceFp) {
      try {
        const freshFp = await fetchDeviceFp(fpNow.deviceFp, fpNow.deviceId, fpNow.seedId, fpNow.bbsDeviceId)
        saveFingerprint(freshFp)
        fpNow = freshFp
      } catch (_) {}
    }
    const dailyDeviceFp = fpNow.deviceFp || ""
    const dailyDeviceId = getDeviceId53()
    const appVersion = getHoyolabAppVersion()
    const hdGen = (cookieStr) => (ds, post) => ({
      "Accept": "application/json",
      "x-rpc-app_version": appVersion,
      "x-rpc-client_type": "5",
      "x-rpc-device_id": dailyDeviceId,
      "x-rpc-device_fp": dailyDeviceFp,
      "User-Agent": `Mozilla/5.0 (Linux; Android 15; Pixel 8 Pro) Mobile miHoYoBBS/${appVersion}`,
      "DS": ds,
      "Referer": "https://webstatic.mihoyo.com/app/community-game-records/index.html?v=6",
      "Cookie": cookieStr || "",
      ...(post ? { "Content-Type": "application/json" } : {}),
    })
    const BASE = "https://api-takumi-record.mihoyo.com/game_record/app/genshin/api"
    const uidNum = String(uid)
    const serverVal = crawlData.role.region === "天空岛" ? "cn_gf01" : "cn_qd01"
    const fetchDaily = async (cookieStr) => {
      const qsDaily = `role_id=${uidNum}&server=${serverVal}`
      const dsDaily = generateDS(qsDaily, "")
      const rDaily = await fetch(`${BASE}/dailyNote?${qsDaily}`, { headers: hdGen(cookieStr)(dsDaily, false) })
      return rDaily.json()
    }
    let dDaily = await fetchDaily(_genshinCookies.cookieStr)
    if (dDaily.retcode !== 0) {
      const authCodes = new Set([-100, 10001, 10101, 10102])
      // 旧会话 / 旧版 V1 凭据失效时，用 stoken 自动 V2 换票后再试一次
      if (authCodes.has(dDaily.retcode) && _genshinCookies.stokenObj?.stoken) {
        const refreshed = await refreshSessionCookie(_genshinCookies, { deviceId: dailyDeviceId })
        if (refreshed) {
          rememberAuthSession(refreshed)
          _genshinCookies = refreshed
          dDaily = await fetchDaily(refreshed.cookieStr)
        }
      }
      if (dDaily.retcode !== 0) {
        if (authCodes.has(dDaily.retcode)) {
          // 过期 Cookie 不要反复重试：清掉内存与文件，让界面引导重新登录
          _genshinCookies = null
          clearGenshinSession()
          return { success: false, error: "登录已失效，请重新扫码登录" }
        }
        return { success: false, error: `API 返回 ${dDaily.retcode}` }
      }
    }

    // 更新数据
    data.dailyNote = dDaily
    const updateStmt = udb.prepare("UPDATE genshin_accounts SET data_json = ?, updated_at = datetime('now','localtime') WHERE uid = ?")
    updateStmt.bind([JSON.stringify(data), String(uid)]); updateStmt.step(); updateStmt.free()
    userDbSave()
    return { success: true, daily: dDaily.data }
  } catch (e) { return { success: false, error: e.message } }
})

// ── 祈愿捕捉站：辅助函数 ──

async function generateGachaAuthkey(authObj, uid, region, fullCookieStr = '') {
  // 优先使用完整会话 Cookie（含 V2 字段）；否则兼容 stoken / cookie_token 两种旧格式
  let cookieStr = ''
  if (fullCookieStr && /(?:^|;\s*)stoken=/.test(fullCookieStr)) {
    cookieStr = fullCookieStr
  } else if (authObj.stoken) {
    cookieStr = `mid=${authObj.mid || ''};stoken=${authObj.stoken};stuid=${authObj.stuid}`
  } else if (authObj.cookieToken) {
    cookieStr = `cookie_token=${authObj.cookieToken};account_id=${authObj.accountId}`
    if (authObj.ltoken) cookieStr += `;ltoken=${authObj.ltoken};ltuid=${authObj.ltuid || authObj.accountId}`
  } else {
    throw new Error('无效的认证凭据')
  }
  const bodyData = { auth_appid: 'webview_gacha', game_biz: 'hk4e_cn', game_uid: parseInt(uid), region: region || 'cn_gf01' }
  const body = JSON.stringify(bodyData)
  // 按 profile 从新到旧尝试；某个版本的 LK2 salt 失效时自动回退到旧版本
  let profiles = []
  try { profiles = getAuthProfiles() } catch (_) {}
  if (!profiles.length) profiles = [{ version: getHoyolabAppVersion(), salts: { lk2: HOYOLAB_SALT_LK2 } }]
  let lastError = ''
  for (const profile of profiles) {
    const version = profile.version || getHoyolabAppVersion()
    const salt = profile.salts?.lk2 || profile.salts?.x6 || profile.salts?.x4 || HOYOLAB_SALT_LK2
    const ds = generateDS('', body, salt)
    try {
      const resp = await fetch('https://api-takumi.mihoyo.com/binding/api/genAuthKey', {
        method: 'POST',
        headers: {
          'Cookie': cookieStr, 'Content-Type': 'application/json',
          'x-rpc-app_version': version, 'x-rpc-client_type': '5',
          'DS': ds, 'Referer': 'https://app.mihoyo.com',
          'User-Agent': `Mozilla/5.0 (Linux; Android 9) Mobile miHoYoBBS/${version}`,
        }, body
      })
      const data = await resp.json()
      if (data.retcode === 0) return data.data
      lastError = `生成 authkey 失败: ${data.message || data.retcode}`
    } catch (e) {
      lastError = `生成 authkey 失败: ${e.message}`
    }
  }
  throw new Error(lastError || '生成 authkey 失败')
}

async function fetchGachaLogPage(authkeyData, gachaType, endId = '0', maxRetries = 3) {
  const params = new URLSearchParams({
    authkey: authkeyData.authkey, authkey_ver: String(authkeyData.authkey_ver),
    sign_type: String(authkeyData.sign_type), gacha_type: String(gachaType),
    size: '20', end_id: String(endId), lang: 'zh-cn'
  })
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const resp = await fetch(`https://public-operation-hk4e.mihoyo.com/gacha_info/api/getGachaLog?${params}`, {
        headers: { 'User-Agent': `Mozilla/5.0 (Linux; Android 9) Mobile miHoYoBBS/${getHoyolabAppVersion()}` }
      })
      const data = await resp.json()
      if (data.retcode !== 0) {
        const msg = data.message || String(data.retcode)
        if (msg.includes('visit too frequently') && attempt < maxRetries) {
          const waitMs = 5000 + Math.random() * 5000
          console.log(`[gacha] retry ${attempt}/${maxRetries} after ${Math.round(waitMs)}ms (${msg})`)
          await new Promise(r => setTimeout(r, waitMs))
          continue
        }
        throw new Error(`获取祈愿记录失败: ${msg}`)
      }
      return data.data
    } catch (e) {
      if (attempt < maxRetries && e.message.includes('fetch')) {
        await new Promise(r => setTimeout(r, 3000))
        continue
      }
      throw e
    }
  }
  throw new Error('重试耗尽')
}

function getLocalMaxId(udb, uid, gachaType) {
  try {
    const stmt = udb.prepare("SELECT id FROM gacha_items WHERE uid = ? AND gacha_type = ? ORDER BY id DESC LIMIT 1")
    stmt.bind([String(uid), gachaType])
    if (stmt.step()) { const r = stmt.getAsObject(); stmt.free(); return r.id || '0' }
    stmt.free()
  } catch (_) {}
  return '0'
}

function itemExistsInDb(udb, uid, itemId) {
  try {
    const stmt = udb.prepare("SELECT 1 FROM gacha_items WHERE id = ? AND uid = ? LIMIT 1")
    stmt.bind([String(itemId), String(uid)])
    const exists = stmt.step(); stmt.free(); return exists
  } catch (_) { return false }
}

function getLocalItemCount(udb, uid) {
  try {
    const stmt = udb.prepare("SELECT COUNT(*) as cnt FROM gacha_items WHERE uid = ?")
    stmt.bind([String(uid)])
    if (stmt.step()) { const r = stmt.getAsObject(); stmt.free(); return r.cnt || 0 }
    stmt.free()
  } catch (_) {}
  return 0
}

// ── 祈愿捕捉站：IPC handlers ──

ipcMain.handle("gacha-list-archives", () => {
  try {
    const udb = ensureUserDb()
    if (!udb) return { success: true, archives: [] }
    const stmt = udb.prepare(`SELECT a.*, (SELECT COUNT(*) FROM gacha_items WHERE uid = a.uid) as item_count FROM gacha_archives a ORDER BY a.updated_at DESC`)
    const archives = []; while (stmt.step()) archives.push(stmt.getAsObject()); stmt.free()
    return { success: true, archives }
  } catch (e) { return { success: false, error: e.message } }
})

ipcMain.handle("gacha-get-archive", (_event, uid) => {
  try {
    const udb = ensureUserDb()
    if (!udb) return { success: false, error: "user.db 未初始化" }
    const stmt = udb.prepare("SELECT * FROM gacha_archives WHERE uid = ?")
    stmt.bind([String(uid)])
    if (!stmt.step()) { stmt.free(); return { success: false, error: "档案不存在" } }
    const archive = stmt.getAsObject(); stmt.free()
    const countStmt = udb.prepare("SELECT gacha_type, rank_type, COUNT(*) as cnt FROM gacha_items WHERE uid = ? GROUP BY gacha_type, rank_type")
    countStmt.bind([String(uid)])
    const stats = []; while (countStmt.step()) stats.push(countStmt.getAsObject()); countStmt.free()
    const recentStmt = udb.prepare("SELECT * FROM gacha_items WHERE uid = ? ORDER BY time DESC LIMIT 5000")
    recentStmt.bind([String(uid)])
    const items = []; while (recentStmt.step()) items.push(recentStmt.getAsObject()); recentStmt.free()
    return { success: true, archive, stats, items }
  } catch (e) { return { success: false, error: e.message } }
})

ipcMain.handle("gacha-delete-archive", (_event, uid) => {
  try {
    const udb = ensureUserDb()
    if (!udb) return { success: false, error: "user.db 未初始化" }
    const d1 = udb.prepare("DELETE FROM gacha_items WHERE uid = ?"); d1.bind([String(uid)]); d1.step(); d1.free()
    const d2 = udb.prepare("DELETE FROM gacha_archives WHERE uid = ?"); d2.bind([String(uid)]); d2.step(); d2.free()
    userDbSave(); return { success: true }
  } catch (e) { return { success: false, error: e.message } }
})

ipcMain.handle("gacha-fetch-and-save", async (_event, uid, server) => {
  const sendProgress = (current, done, total) => {
    try { _event.sender.send('gacha-fetch-progress', { current, done, total }) } catch {}
  }
  try {
    await refreshAuthConfig().catch(() => {})
    if (!_gachaCookies) _gachaCookies = _genshinCookies || loadGenshinSession()
    if (!_gachaCookies || !_gachaCookies.stokenObj) {
      return { success: false, error: "未登录，请先扫码登录", needLogin: true }
    }
    // 网页登录的 cookie_token 无法用于 genAuthKey
    if (!_gachaCookies.stokenObj.stoken) {
      return { success: false, error: "当前登录方式不支持祈愿捕捉站，请使用扫码登录", needRelogin: true }
    }
    const udb = ensureUserDb()
    if (!udb) return { success: false, error: "user.db 未初始化" }
    let finalUid = String(uid); let finalServer = server || 'cn_gf01'
    if (!finalUid || finalUid === 'undefined' || finalUid === 'null') {
      const roleResp = await fetch('https://api-takumi.mihoyo.com/binding/api/getUserGameRolesByCookie?game_biz=hk4e_cn', {
        headers: { 'Cookie': _gachaCookies.cookieStr }
      })
      const roleData = await roleResp.json()
      if (roleData.retcode !== 0 || !roleData.data?.list?.length) {
        return { success: false, error: '未找到绑定的原神账号' }
      }
      finalUid = roleData.data.list[0].game_uid
      finalServer = roleData.data.list[0].region
    }
    sendProgress('正在生成 authkey...', 0, 6)
    let authkeyData
    try {
      authkeyData = await generateGachaAuthkey(_gachaCookies.stokenObj, finalUid, finalServer, _gachaCookies.cookieStr)
    } catch (e) {
      // 会话凭据过期时用 stoken 自动刷新一次
      const refreshed = await refreshSessionCookie(_gachaCookies, { deviceId: getDeviceId53() }).catch(() => null)
      if (!refreshed) throw e
      rememberAuthSession(refreshed)
      _gachaCookies = refreshed
      authkeyData = await generateGachaAuthkey(_gachaCookies.stokenObj, finalUid, finalServer, refreshed.cookieStr)
    }
    const results = {}; let totalNew = 0
    sendProgress('正在拉取数据...', 0, 6)
    for (const [gi, gt] of GACHA_TYPES.entries()) {
      sendProgress(`${gt.name}...`, gi, 6)
      // 每两个类型之间延迟 3~5 秒，避免限流
      if (gi > 0) await new Promise(r => setTimeout(r, 3000 + Math.random() * 2000))
      const gachaType = gt.id; const localMaxId = getLocalMaxId(udb, finalUid, gachaType); let endId = '0'
      let pageItems = []; let keepFetching = true; let pageNum = 0
      while (keepFetching && pageNum < 200) {
        const pageData = await fetchGachaLogPage(authkeyData, gachaType, endId)
        if (!pageData?.list?.length) { keepFetching = false; break }
        const newItems = []
        for (const item of pageData.list) {
          const idStr = String(item.id)
          if (localMaxId !== '0' && (idStr === localMaxId || itemExistsInDb(udb, finalUid, idStr))) { keepFetching = false; break }
          newItems.push({
            id: idStr, uid: finalUid, gacha_type: gachaType,
            item_id: item.item_id || '', count: item.count != null ? parseInt(item.count) : 1,
            time: item.time, name: item.name, lang: item.lang || 'zh-cn',
            item_type: item.item_type || '', rank_type: item.rank_type != null ? parseInt(item.rank_type) : 0
          })
        }
        if (!newItems.length) { keepFetching = false; break }
        pageItems = pageItems.concat(newItems)
        endId = String(newItems[newItems.length - 1].id); pageNum++
        // 每页之间延迟 0.8~1.2 秒
        await new Promise(r => setTimeout(r, 800 + Math.random() * 400))
      }
      results[gachaType] = { count: pageItems.length, items: pageItems }
      totalNew += pageItems.length
      sendProgress(`${gt.name} 完成`, gi + 1, 6)
    }
    sendProgress('保存数据中...', 6, 6)
    if (totalNew > 0) {
      const upsertArch = udb.prepare("INSERT OR REPLACE INTO gacha_archives (uid, server, nickname, updated_at) VALUES (?, ?, ?, datetime('now','localtime'))")
      upsertArch.bind([finalUid, finalServer, '']); upsertArch.step(); upsertArch.free()
      const insertStmt = udb.prepare("INSERT OR IGNORE INTO gacha_items (id, uid, gacha_type, item_id, count, time, name, lang, item_type, rank_type) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      for (const gt of GACHA_TYPES) {
        for (const item of (results[gt.id]?.items || [])) {
          insertStmt.bind([item.id, item.uid, item.gacha_type, item.item_id, item.count, item.time, item.name, item.lang, item.item_type, item.rank_type])
          insertStmt.step(); insertStmt.reset()
        }
      }
      insertStmt.free()
      try {
        const qs = `role_id=${finalUid}&server=${finalServer}`
        const infoResp = await fetch(`https://api-takumi-record.mihoyo.com/game_record/app/genshin/api/index?${qs}`, {
          headers: { 'Cookie': _gachaCookies.cookieStr, ...getHoyolabHeaders(qs, '') }
        })
        const infoData = await infoResp.json()
        if (infoData.retcode === 0 && infoData.data?.role?.nickname) {
          const updStmt = udb.prepare("UPDATE gacha_archives SET nickname = ? WHERE uid = ?")
          updStmt.bind([infoData.data.role.nickname, finalUid]); updStmt.step(); updStmt.free()
        }
      } catch (_) {}
      userDbSave()
    }
    const totalLocal = getLocalItemCount(udb, finalUid)
    return { success: true, uid: finalUid, server: finalServer, newItems: totalNew, totalItems: totalLocal }
  } catch (e) {
    console.error('[gacha] fetch error:', e.message)
    return { success: false, error: e.message }
  }
})

ipcMain.handle("gacha-get-items-by-type", (_event, uid, gachaType) => {
  try {
    const udb = ensureUserDb()
    if (!udb) return { success: false, error: "user.db 未初始化" }
    const itemsStmt = udb.prepare("SELECT * FROM gacha_items WHERE uid = ? AND gacha_type = ? ORDER BY time ASC")
    itemsStmt.bind([String(uid), gachaType])
    const items = []; while (itemsStmt.step()) items.push(itemsStmt.getAsObject()); itemsStmt.free()
    const statsStmt = udb.prepare("SELECT rank_type, COUNT(*) as cnt FROM gacha_items WHERE uid = ? AND gacha_type = ? GROUP BY rank_type")
    statsStmt.bind([String(uid), gachaType])
    const stats = []; while (statsStmt.step()) stats.push(statsStmt.getAsObject()); statsStmt.free()
    return { success: true, items, stats }
  } catch (e) { return { success: false, error: e.message } }
})

// ═══════════════════════════════════════════
// 析构万理 — 解包引擎（native/xigou 侧车进程）
// ═══════════════════════════════════════════
//
// 与既有模块的约定保持一致：
//   * 请求-响应走 ipcMain.handle，返回 { success, ... } 而不跨 IPC 抛异常
//   * 长任务推送走 <channel>-event，渲染进程通过 preload 的 onXxx() 订阅
//   * 任务注册表 + cancel(id) 的模式对齐 download-manager

function xigou() {
  // 单例：协议处理器（xigou-media 的可读根目录）与 IPC 必须共用同一实例，
  // 否则 UI 选择导出目录后协议侧看不到登记结果。
  return getXigouManager({
    projectRoot: path.join(__dirname, '..'),
    resourcesPath: process.resourcesPath,
    isPackaged: app.isPackaged,
  });
}

ipcMain.handle('xigou-detect-runtime', async (_event, force) => {
  try {
    return { success: true, runtime: await xigou().detectRuntime({ force: Boolean(force) }) };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── 全量解包：扫描 + 分批执行 ──────────────────────────────────────────────
// 把用户选的目录解析成真正的游戏数据目录。
// 用户常选到 Genshin Impact Game（上一层）甚至更上，这里向下探一层 *_Data。
ipcMain.handle('xigou-resolve-game-dir', async (_e, picked) => {
  try {
    const fs = require('fs');
    const path = require('path');
    if (!picked || !fs.existsSync(picked)) return { success: false, error: '目录不存在' };

    const base = path.basename(picked);
    if (/_Data$/i.test(base)) return { success: true, gameDir: picked };

    const subs = fs.readdirSync(picked, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /_Data$/i.test(d.name))
      .map((d) => path.join(picked, d.name));

    if (subs.length === 1) return { success: true, gameDir: subs[0], descended: true };
    if (subs.length > 1) {
      // 多个候选（例如同时装了原神与星穹铁道）时挑看起来最像原神的
      const gi = subs.find((d) => /YuanShen_Data$/i.test(d)) || subs[0];
      return { success: true, gameDir: gi, descended: true, candidates: subs };
    }

    // 没有再往下找一层（有些布局是 <根>/<游戏>/<游戏>_Data）
    for (const d of fs.readdirSync(picked, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const inner = path.join(picked, d.name);
      try {
        const hit = fs.readdirSync(inner, { withFileTypes: true })
          .find((x) => x.isDirectory() && /_Data$/i.test(x.name));
        if (hit) return { success: true, gameDir: path.join(inner, hit.name), descended: true };
      } catch { /* 读不了就跳过 */ }
    }

    return { success: true, gameDir: picked };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('xigou-scan-game', async (_e, gameDir) => {
  try {
    return { success: true, ...getXigouManager().scanGameDir(gameDir) };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('xigou-start-batch', async (e, params) => {
  try {
    return await getXigouManager().startBatch(params, e.sender);
  } catch (e2) {
    return { success: false, error: e2.message };
  }
});

// ── 资源库：扫描已解包的目录 ────────────────────────────────────────────────
ipcMain.handle('xigou-preview-resume', async (_e, gameDir, outputDir) => {
  try {
    return getXigouManager().previewResume(gameDir, outputDir);
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('xigou-pause', async (_e, jobId) => {
  try {
    return getXigouManager().pause(jobId);
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('xigou-resume-job', async (_e, jobId) => {
  try {
    return getXigouManager().resumeJob(jobId);
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('xigou-diff-packages', async (_e, gameDir, outputDir) => {
  try {
    return getXigouManager().previewResume(gameDir, outputDir);
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── 包体索引：反查「想要 X 该解哪个包」 ──────────────────────────────────────
ipcMain.handle('xigou-build-index', async (e, gameDir, options) => {
  try {
    return await getXigouManager().buildPackageIndex(gameDir, options || {}, e.sender);
  } catch (e2) {
    return { success: false, error: e2.message };
  }
});

ipcMain.handle('xigou-load-index', async (_e, gameDir) => {
  try {
    const idx = getXigouManager().loadPackageIndex(gameDir);
    if (!idx) return { success: false, reason: 'no-index' };
    return {
      success: true,
      builtAt: idx.builtAt,
      count: Object.keys(idx.packages || {}).length,
    };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('xigou-search-index', async (_e, gameDir, query, opts) => {
  try {
    return getXigouManager().searchPackageIndex(gameDir, query, opts || {});
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('xigou-library-stats', async (_e, root) => {
  try {
    return getXigouManager().libraryStats(root);
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('xigou-library-index-info', async (_e, root) => {
  try {
    return { success: true, ...getXigouManager().libraryIndexInfo(root) };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('xigou-build-library-index', async (e, root, options) => {
  try {
    return await getXigouManager().buildLibraryIndex(root, options || {}, e.sender);
  } catch (e2) {
    return { success: false, error: e2.message };
  }
});

ipcMain.handle('xigou-scan-library', async (_e, root) => {
  try {
    return await getXigouManager().scanLibrary(root);
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('xigou-query-library', async (_e, root, opts) => {
  try {
    // 走磁盘索引的流式查询：产物可达上千万文件，不能整体读进内存
    const mgr = getXigouManager();
    const q = mgr.queryLibraryIndex(root, opts || {});
    if (!q.success) return q;
    const page = mgr.libraryPageFromHits(root, q._hits, q.offset | 0, q.limit || 200);
    return {
      success: true,
      total: q.total,
      indexed: q.indexed,
      builtAt: q.builtAt,
      capped: q.capped,
      offset: q.offset,
      limit: q.limit,
      page,
    };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('xigou-library-folders', async () => {
  try {
    return await getXigouManager().listKnownOutputs();
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('xigou-list-games', async () => {
  try {
    return await xigou().listGames();
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('xigou-pick-input', async (_event, mode) => {
  try {
    const win = BrowserWindow.getAllWindows()[0];
    // mode: 'files' 选资源包文件；'folder' 选游戏资源目录（推荐，能带上流式资源）
    const properties = mode === 'folder'
      ? ['openDirectory', 'createDirectory']
      : ['openFile', 'multiSelections'];

    const result = await dialog.showOpenDialog(win, {
      title: mode === 'folder' ? '选择游戏资源目录' : '选择要解包的资源包',
      properties,
      filters: mode === 'folder' ? undefined : [{ name: '资源包', extensions: ['blk', 'block', 'unity3d', 'bundle', 'bin', 'pck', 'bnk'] }],
    });

    if (result.canceled || !result.filePaths.length) return { canceled: true };
    return { success: true, paths: result.filePaths };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('xigou-pick-output', async (_event, defaultPath) => {
  try {
    const win = BrowserWindow.getAllWindows()[0];
    const result = await dialog.showOpenDialog(win, {
      title: '选择导出目录',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: defaultPath || undefined,
    });
    if (result.canceled || !result.filePaths.length) return { canceled: true };
    return { success: true, path: result.filePaths[0] };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('xigou-start', async (event, params) => {
  try {
    return await xigou().start(params, event.sender);
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('xigou-cancel', (_event, jobId) => {
  try {
    return xigou().cancel(jobId);
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('xigou-list-jobs', () => {
  try {
    return { success: true, jobs: xigou().getActiveSummaries() };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('xigou-get-job', (_event, jobId) => {
  try {
    const job = xigou().getJob(jobId);
    return job ? { success: true, job } : { success: false, error: '任务不存在' };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('xigou-reveal', (_event, targetPath) => {
  try {
    if (!targetPath) return { success: false, error: '缺少路径' };
    shell.showItemInFolder(targetPath);
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});
