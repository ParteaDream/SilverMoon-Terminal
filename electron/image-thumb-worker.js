/**
 * 渲染进程缩略图兜底。
 *
 * 背景：部分图包资源（例如 images-Medium/Wallpaper 下的 *.webp，VP8/VP8L，
 * 4096×2304）主进程的 nativeImage 无法解码，导致 generateThumbnailBuffer 返回
 * null，readImageFile 回落到「直读原文件」，把整张 4K 原图 base64 后送进渲染进程
 * —— maxWidth 参数被静默忽略（实测单张 3494 KB）。
 *
 * 渲染进程（Chromium）可以正常解码这些文件，因此这里用隐藏窗口做兜底：
 * 解码 → canvas 缩放 → 编码为 WebP，比主进程重编码 PNG 小一个数量级
 * （实测 4096×2304 → 512px：PNG 417.8 KB / WebP 45.6 KB / 原图 9439 KB）。
 *
 * 设计约束：
 * - 窗口懒创建，只在主进程缩略失败后才会出现，用户不可见。
 * - 每个窗口同一时刻只处理一张图；两个窗口轮转，滚动时可并行编码两张。
 * - 任何失败都返回 null，调用方回落原有行为，不抛错、不阻塞。
 * - 必须在主窗口关闭 / 应用退出时销毁，否则 window-all-closed 不会触发。
 */
const { BrowserWindow, app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

// 逃生开关：出问题时设为 1 即可完全回到旧行为
const DISABLED = process.env.SILVERMOON_DISABLE_THUMB_WORKER === '1';
const REQUEST_TIMEOUT_MS = 15000;
// 大图才值得绕这一圈；小图直读的绝对耗时更低（虽然载荷大一些）。
// 这是防止「图库里有几千张中等图」时每张都白等一次 worker 往返。
const MIN_BYTES_FOR_WORKER = 256 * 1024;
// 上限兜底：即使调用方传入更大的 maxWidth，也不会生成超大缩略图，避免载荷失控
// （当前最大的调用方是 Changelog 版本背景，请求 2048）。
const MAX_TARGET_WIDTH = 2048;
// 并行窗口数：单张 720 缩略的 toDataURL('image/webp') 实测约 100ms，全在渲染
// 进程主线程上跑。串行时一次滚动进来的 50 多张版本壁纸要 8 秒才补齐；两个窗口
// 并行编码能把最坏等待压掉一半，又不至于多开到抢主线程。
const WORKER_COUNT = 2;
// 空闲回收：藏着的两个渲染进程各占几十 MB，连续一分钟没人要图就收掉，
// 下次需要时再懒创建（再付一次窗口冷启动，但只发生在长时间闲置之后）。
const IDLE_DESTROY_MS = 60000;

/** 每个窗口一个槽位：懒创建窗口 + 串行队列 + 待处理数（用于挑最闲的） */
const slots = Array.from({ length: WORKER_COUNT }, () => ({
  ready: null,
  queue: Promise.resolve(),
  pending: 0,
  win: null,
}));
let destroyed = false;
let idleTimer = null;

function ensureWorker(slot) {
  if (DISABLED || destroyed) return Promise.resolve(null);
  if (slot.ready) return slot.ready;
  slot.ready = (async () => {
    try {
      const w = new BrowserWindow({
        show: false,
        width: 320,
        height: 240,
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          backgroundThrottling: false,
        },
      });
      // 页面随应用代码一起打包，避免依赖外部路径
      w.webContents.setAudioMuted(true);
      w.on('closed', () => { slot.win = null; slot.ready = null; });
      await w.loadFile(path.join(__dirname, 'thumb-worker.html'));
      slot.win = w;
      return w;
    } catch (e) {
      slot.ready = null;
      return null;
    }
  })();
  return slot.ready;
}

const RUN = `(async () => {
  const url = __URL__, target = __TARGET__, quality = __QUALITY__;
  const load = await new Promise(res => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => res(null);
    im.src = url;
  });
  if (!load) return null;
  const w = load.naturalWidth, h = load.naturalHeight;
  // 解码成功但拿不到自然尺寸：宁可返回 null 让调用方回落，也不要发原图
  if (!w || !h) return null;
  // 只在明显超采样时才缩放（留 1.1 倍余量，避免为几像素差异重编码）。
  // 注意：这里必须真的生成缩略图，不能因为源图比目标大就直接返回 null ——
  // 那会让调用方回落到「直读原文件」，正是本模块要修掉的问题。
  const tw = Math.round(target);
  if (w <= tw * 1.1) return null;
  const th = Math.max(1, Math.round(h * (target / w)));
  const c = document.createElement('canvas');
  c.width = tw; c.height = th;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(load, 0, 0, tw, th);
  let out = null;
  try { out = c.toDataURL('image/webp', quality); } catch (_) {}
  if (!out || out.indexOf('data:image/webp') !== 0) {
    try { out = c.toDataURL('image/jpeg', quality); } catch (_) {}
  }
  return out || null;
})()`;

function makeRunScript(fp, maxWidth, quality) {
  const url = pathToFileURL(fp).href;
  return RUN
    .replace('__URL__', JSON.stringify(url))
    .replace('__TARGET__', String(maxWidth))
    .replace('__QUALITY__', String(quality));
}

function destroySlot(slot) {
  if (!slot) return;
  slot.ready = null;
  try { if (slot.win && !slot.win.isDestroyed()) slot.win.destroy(); } catch (_) {}
  slot.win = null;
}

function scheduleIdleDestroy() {
  if (IDLE_DESTROY_MS <= 0) return;
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (destroyed) return;
    if (slots.some(slot => slot.pending > 0)) { scheduleIdleDestroy(); return; }
    for (const slot of slots) destroySlot(slot);
  }, IDLE_DESTROY_MS);
  if (idleTimer && typeof idleTimer.unref === 'function') idleTimer.unref();
}

/** 挑当前待处理最少的窗口（数量相同时自然轮流） */
function pickSlot() {
  let best = slots[0];
  for (let i = 1; i < slots.length; i++) {
    if (slots[i].pending < best.pending) best = slots[i];
  }
  return best;
}

/**
 * 用隐藏渲染窗口生成缩略图。
 * @param {string} fp 源文件绝对路径
 * @param {number} maxWidth 目标宽度（只降采样）
 * @param {number} [quality] WebP 质量，默认 0.82
 * @returns {Promise<string|null>} data URL，失败返回 null
 */
async function rendererThumbnail(fp, maxWidth, quality = 0.82) {
  if (DISABLED) return null;
  if (!fp || !maxWidth || maxWidth <= 0) return null;
  try {
    const st = fs.statSync(fp);
    if (!st.isFile() || st.size < MIN_BYTES_FOR_WORKER) return null;
  } catch (_) { return null; }

  const slot = pickSlot();
  slot.pending++;

  const run = async () => {
    const w = await ensureWorker(slot);
    if (!w || w.isDestroyed()) return null;
    const script = makeRunScript(fp, Math.min(MAX_TARGET_WIDTH, Math.round(maxWidth)), quality);
    let timer = null;
    try {
      return await Promise.race([
        w.webContents.executeJavaScript(script, true),
        new Promise(res => { timer = setTimeout(() => res(null), REQUEST_TIMEOUT_MS); }),
      ]);
    } catch (_) {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  // 同一窗口内串行：避免同时解码多张大图把渲染进程主线程堵死
  const result = slot.queue.then(run, run);
  slot.queue = result.then(() => undefined, () => undefined);
  try {
    return await result;
  } finally {
    slot.pending--;
    scheduleIdleDestroy();
  }
}

/**
 * 预热：用户进入 Changelog 这类大图板块时先把隐藏窗口建起来。
 * 首次创建隐藏窗口实测要 1–3 秒（渲染进程冷启动 + 加载 thumb-worker.html），
 * 如果等到第一张 4K 壁纸滚进视口才开始，那几秒会直接表现为「图片半天不出现」。
 */
function warmRendererThumbnail() {
  if (DISABLED || destroyed) return;
  ensureWorker(slots[0]);
  // 第二个窗口延后建：避免和页面首帧抢渲染进程启动，又能在连续滚动前就绪
  const timer = setTimeout(() => { if (!destroyed) ensureWorker(slots[1]); }, 400);
  if (timer && typeof timer.unref === 'function') timer.unref();
}

/** 程序退出前必须调用，否则隐藏窗口会阻止 window-all-closed。 */
function destroyRendererThumbnailWorker() {
  destroyed = true;
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  for (const slot of slots) destroySlot(slot);
}

// 双保险：正常退出路径上也清理一次
try { app.on('will-quit', destroyRendererThumbnailWorker); } catch (_) {}

module.exports = { rendererThumbnail, warmRendererThumbnail, destroyRendererThumbnailWorker };
