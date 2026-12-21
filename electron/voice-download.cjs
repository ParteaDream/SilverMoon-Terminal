/**
 * 角色语音离线下载（主进程）
 *
 * 文件与 manifest 都放在 <数据库目录>/user_images/voice/ 下：
 *   voice/c-<characterId>/<sha1(url)>.mp3
 *   voice/manifest.json
 *
 * 单独抽成纯模块，方便在 node 里用临时目录 / 本地 HTTP 服务做回归测试；
 * 主进程只负责注入 net.fetch、dbDir 与进度回传。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const VOICE_SUBDIR = 'voice';
const MANIFEST_FILE = 'manifest.json';
const MAX_ENTRIES = 500;
const MAX_AUDIO_BYTES = 20 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 30_000;
const LANGS = ['zh', 'ja', 'en', 'ko'];
const ALLOWED_AUDIO_HOSTS = ['mihoyo.com', 'hoyoverse.com'];

function voiceRoot(userImagesDir) {
  return path.join(userImagesDir, VOICE_SUBDIR);
}

function manifestPath(userImagesDir) {
  return path.join(voiceRoot(userImagesDir), MANIFEST_FILE);
}

function sha1(text) {
  return crypto.createHash('sha1').update(String(text)).digest('hex');
}

function nowISO() {
  return new Date().toISOString();
}

function emptyManifest() {
  return { version: 1, updated_at: null, entries: {} };
}

function readManifest(userImagesDir) {
  const file = manifestPath(userImagesDir);
  if (!fs.existsSync(file)) return emptyManifest();
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
    if (!parsed || typeof parsed !== 'object' || !parsed.entries || typeof parsed.entries !== 'object') {
      throw new Error('manifest 结构不正确');
    }
    return {
      version: 1,
      updated_at: parsed.updated_at || null,
      entries: parsed.entries,
    };
  } catch (err) {
    // 不静默丢数据：坏文件改名保留，下一次下载重新建索引。
    try {
      fs.renameSync(file, `${file}.corrupt-${Date.now()}`);
    } catch (_) { /* 忽略备份失败 */ }
    console.warn('[voice-download] manifest 读取失败，已重置:', err.message);
    return emptyManifest();
  }
}

function writeManifest(userImagesDir, manifest) {
  const root = voiceRoot(userImagesDir);
  fs.mkdirSync(root, { recursive: true });
  const file = path.join(root, MANIFEST_FILE);
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2), 'utf-8');
  try {
    fs.renameSync(tmp, file);
  } catch (_) {
    // Windows 上 rename 覆盖已有文件可能失败，退回删旧再改名。
    try { fs.rmSync(file, { force: true }); } catch (_) {}
    fs.renameSync(tmp, file);
  }
}

function sanitizeCharacterId(id) {
  const raw = String(id ?? '').trim();
  const safe = raw.replace(/[^0-9A-Za-z_-]/g, '_').slice(0, 40);
  return safe || 'unknown';
}

/** 目录名只由角色 id + URL 决定，标题/分类变化不会让旧文件变成孤儿。 */
function audioRelPath(characterId, url) {
  return `c-${sanitizeCharacterId(characterId)}/${sha1(url).slice(0, 24)}.mp3`;
}

function isAllowedAudioUrl(raw) {
  let parsed;
  try { parsed = new URL(String(raw)); } catch (_) { return false; }
  if (parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase();
  return ALLOWED_AUDIO_HOSTS.some(suffix => host === suffix || host.endsWith(`.${suffix}`));
}

function safeText(value, max = 5000) {
  if (value == null) return '';
  return String(value).slice(0, max);
}

function normalizeEntryKey(key) {
  const value = safeText(key, 300).trim();
  return value || null;
}

function buildManifestEntry(entry, audio, previous) {
  return {
    ...previous,
    key: entry.key,
    character_id: entry.character_id,
    character_name: safeText(entry.character_name, 80),
    card_art: entry.card_art ? safeText(entry.card_art, 500) : null,
    category: safeText(entry.category || '角色语音', 80),
    title: safeText(entry.title, 300),
    content: safeText(entry.content, 5000),
    sort_order: Number(entry.sort_order) || 0,
    occurrence: Number(entry.occurrence) || 0,
    audio: { ...(previous?.audio || {}), ...audio },
    downloaded_at: nowISO(),
  };
}

async function fetchWithTimeout(fetchImpl, url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetchImpl(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'SilverMoon-Terminal/3.0 (character voice offline download)',
        Accept: 'audio/mpeg,audio/*;q=0.9,*/*;q=0.8',
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function downloadOne({ fetchImpl, root, rel, url }) {
  const dest = path.join(root, rel);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 0) {
    return { skipped: true, size: fs.statSync(dest).size };
  }

  const res = await fetchWithTimeout(fetchImpl, url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (res.url && !isAllowedAudioUrl(res.url)) throw new Error('音频重定向到了未知域名');
  const declared = Number(res.headers.get('content-length')) || 0;
  if (declared > MAX_AUDIO_BYTES) throw new Error('音频文件过大');

  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length === 0) throw new Error('音频内容为空');
  if (buffer.length > MAX_AUDIO_BYTES) throw new Error('音频文件过大');

  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.${process.pid}.${Date.now()}.part`;
  fs.writeFileSync(tmp, buffer);
  try {
    fs.renameSync(tmp, dest);
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch (_) {}
    throw err;
  }
  return { skipped: false, size: buffer.length };
}

/**
 * 下载一批语音（单条 / 整个分类共用）。
 * @param {object} options
 * @param {string} options.userImagesDir 数据库目录下的 user_images
 * @param {object} options.payload { id, kind, label, entries:[{key, character_id, ... audio:{zh,ja,en,ko}}] }
 * @param {Function} options.fetchImpl (url, opts) => Promise<Response>
 * @param {Function} [options.onProgress] 进度回调
 */
async function downloadBatchInternal({ userImagesDir, payload, fetchImpl, onProgress = () => {} }) {
  if (!userImagesDir) throw new Error('数据库目录未初始化');
  if (typeof fetchImpl !== 'function') throw new Error('缺少下载实现');
  const root = voiceRoot(userImagesDir);
  fs.mkdirSync(root, { recursive: true });

  const entries = Array.isArray(payload?.entries) ? payload.entries.slice(0, MAX_ENTRIES) : [];
  const job = {
    id: safeText(payload?.id, 80),
    kind: payload?.kind === 'category' ? 'category' : 'single',
    label: safeText(payload?.label, 120),
  };

  const manifest = readManifest(userImagesDir);
  const tasks = [];
  for (const entry of entries) {
    for (const lang of LANGS) {
      if (entry?.audio?.[lang]) tasks.push({ entry, lang, url: entry.audio[lang] });
    }
  }

  let done = 0;
  let failed = 0;
  let skipped = 0;
  let downloaded = 0;
  let savedEntries = 0;
  const failedDetails = [];

  const emit = (current) => {
    try {
      onProgress({
        ...job,
        phase: current ? 'file' : 'progress',
        total: tasks.length,
        done,
        failed,
        skipped,
        downloaded,
        current: current || null,
      });
    } catch (_) { /* 进度回调不应影响下载 */ }
  };

  for (const entry of entries) {
    const key = normalizeEntryKey(entry?.key);
    if (!key) {
      for (const lang of LANGS) {
        if (!entry?.audio?.[lang]) continue;
        done += 1;
        failed += 1;
        failedDetails.push({ title: safeText(entry?.title, 120), lang, error: '缺少条目 key' });
      }
      continue;
    }

    const audio = {};
    for (const lang of LANGS) {
      const url = entry?.audio?.[lang];
      if (!url) continue;
      const current = { characterName: safeText(entry.character_name, 80), title: safeText(entry.title, 120), lang };
      emit(current);
      if (!isAllowedAudioUrl(url)) {
        done += 1;
        failed += 1;
        failedDetails.push({ ...current, error: '音频地址不在允许的域名内' });
        emit(null);
        continue;
      }
      const rel = audioRelPath(entry.character_id, url);
      try {
        const result = await downloadOne({ fetchImpl, root, rel, url });
        const size = result.size;
        audio[lang] = { file: rel.replace(/\\/g, '/'), url, size, downloaded_at: nowISO() };
        if (result.skipped) skipped += 1;
        else downloaded += 1;
      } catch (err) {
        failed += 1;
        failedDetails.push({ ...current, error: err?.message || String(err) });
      }
      done += 1;
      emit(null);
    }

    if (Object.keys(audio).length > 0) {
      const previous = manifest.entries[key];
      manifest.entries[key] = buildManifestEntry(entry, audio, previous);
      savedEntries += 1;
    }
  }

  manifest.updated_at = nowISO();
  writeManifest(userImagesDir, manifest);

  const result = {
    success: failed === 0,
    total: tasks.length,
    downloaded,
    skipped,
    failed,
    savedEntries,
    failedDetails,
    label: job.label,
  };
  onProgress({ ...job, phase: 'done', total: tasks.length, done, failed, skipped, downloaded, current: null });
  return result;
}

/** 读取 manifest，并剔除已经不存在的本地文件（不修改 manifest）。 */
function isFileInside(root, fp) {
  try {
    const realRoot = fs.realpathSync(root);
    const realFp = fs.realpathSync(fp);
    return realFp === realRoot || realFp.startsWith(realRoot + path.sep);
  } catch (_) {
    return false;
  }
}

function removeDownloadsInternal(userImagesDir, keys) {
  const root = voiceRoot(userImagesDir);
  const manifest = readManifest(userImagesDir);
  const rawKeys = Array.isArray(keys) ? keys : [keys];
  const keyList = [...new Set(rawKeys.map(normalizeEntryKey).filter(Boolean))].slice(0, MAX_ENTRIES);
  if (!keyList.length) return { success: true, removed: 0, files_removed: 0, removed_keys: [], missing_keys: [] };

  const removedKeys = [];
  const missingKeys = [];
  const candidates = new Set();
  for (const key of keyList) {
    const entry = manifest.entries[key];
    if (!entry || typeof entry !== 'object') {
      missingKeys.push(key);
      continue;
    }
    for (const lang of LANGS) {
      const rel = entry.audio?.[lang]?.file;
      if (typeof rel === 'string' && rel) candidates.add(rel);
    }
    delete manifest.entries[key];
    removedKeys.push(key);
  }

  // 同一音频可能被多个条目引用（例如 wiki 同名台词），只删除已无引用的文件。
  const stillReferenced = new Set();
  for (const entry of Object.values(manifest.entries)) {
    for (const lang of LANGS) {
      const rel = entry?.audio?.[lang]?.file;
      if (typeof rel === 'string' && rel) stillReferenced.add(path.normalize(rel));
    }
  }

  const failedFiles = [];
  let filesRemoved = 0;
  for (const rel of candidates) {
    if (stillReferenced.has(path.normalize(rel))) continue;
    const fp = path.resolve(root, rel);
    if (fp !== root && !fp.startsWith(root + path.sep)) continue;
    try {
      if (!fs.existsSync(fp)) continue;
      if (!isFileInside(root, fp)) throw new Error('文件不在下载目录内');
      fs.rmSync(fp, { force: true });
      filesRemoved += 1;
      try { fs.rmdirSync(path.dirname(fp)); } catch (_) { /* 目录非空或不存在 */ }
    } catch (err) {
      failedFiles.push({ file: rel, error: err.message });
    }
  }

  if (removedKeys.length > 0) {
    manifest.updated_at = nowISO();
    writeManifest(userImagesDir, manifest);
  }
  return {
    success: failedFiles.length === 0,
    removed: removedKeys.length,
    files_removed: filesRemoved,
    removed_keys: removedKeys,
    missing_keys: missingKeys,
    failed: failedFiles,
  };
}

function listDownloads(userImagesDir) {
  const root = voiceRoot(userImagesDir);
  const manifest = readManifest(userImagesDir);
  const entries = [];
  for (const [key, raw] of Object.entries(manifest.entries)) {
    if (!raw || typeof raw !== 'object') continue;
    const audio = {};
    let missing = 0;
    let size = 0;
    for (const lang of LANGS) {
      const item = raw.audio?.[lang];
      if (!item?.file) continue;
      const fp = path.join(root, item.file);
      try {
        if (!isFileInside(root, fp)) throw new Error('outside');
        const stat = fs.statSync(fp);
        if (!stat.isFile() || stat.size <= 0) throw new Error('empty');
        audio[lang] = { ...item, size: stat.size };
        size += stat.size;
      } catch (_) {
        missing += 1;
      }
    }
    entries.push({
      ...raw,
      key,
      audio,
      missing_count: missing,
      size,
    });
  }
  entries.sort((a, b) => {
    const charCmp = String(a.character_name || '').localeCompare(String(b.character_name || ''), 'zh');
    if (charCmp !== 0) return charCmp;
    const orderCmp = (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0);
    if (orderCmp !== 0) return orderCmp;
    return String(a.title || '').localeCompare(String(b.title || ''), 'zh');
  });
  return {
    entries,
    total: entries.length,
    audio_count: entries.reduce((sum, entry) => sum + Object.keys(entry.audio).length, 0),
    size: entries.reduce((sum, entry) => sum + (entry.size || 0), 0),
    updated_at: manifest.updated_at,
  };
}

let mutationQueue = Promise.resolve();

/** 下载与移除都会改 manifest / 文件，串行执行，避免相互覆盖。 */
function enqueueMutation(work) {
  const next = mutationQueue.then(work, work);
  mutationQueue = next.catch(() => {});
  return next;
}

function downloadBatch(options) {
  return enqueueMutation(() => downloadBatchInternal(options));
}

function removeDownloads(userImagesDir, keys) {
  return enqueueMutation(() => removeDownloadsInternal(userImagesDir, keys));
}

module.exports = {
  VOICE_SUBDIR,
  LANGS,
  voiceRoot,
  manifestPath,
  readManifest,
  writeManifest,
  sanitizeCharacterId,
  audioRelPath,
  isAllowedAudioUrl,
  downloadBatch,
  removeDownloads,
  listDownloads,
};
