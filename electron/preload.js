const { contextBridge, ipcRenderer } = require('electron');

// createWindow 只在 --safe-mode 启动时通过 additionalArguments 传这个标记。
// sandbox 下 process.argv 仍可用；取不到就按正常模式处理。
const safeMode = (() => {
  try { return process.argv.includes('--silvermoon-safe-mode'); }
  catch (_) { return false; }
})();

contextBridge.exposeInMainWorld('electronAPI', {
  // 崩溃兜底：渲染进程错误写主进程日志；安全模式重启
  logRendererError: (payload) => ipcRenderer.invoke('log-renderer-error', payload),
  relaunchSafeMode: () => ipcRenderer.invoke('relaunch-safe-mode'),
  safeMode,
  selectDbLocation: () => ipcRenderer.invoke('select-db-location'),
  selectAlbumFolder: () => ipcRenderer.invoke('select-album-folder'),
  getConfig: () => ipcRenderer.invoke('get-config'),
  getDbPath: () => ipcRenderer.invoke('get-db-path'),
  dbQuery: (sql, params) => ipcRenderer.invoke('db-query', sql, params),
  dbExecFile: (sql) => ipcRenderer.invoke('db-exec-file', sql),
  // 基准库 settings 单键读写（画廊卡片大小等「随基准库走的默认值」）
  settingsGetBaseline: (key) => ipcRenderer.invoke('settings-get-baseline', key),
  settingsSetBaseline: (key, value) => ipcRenderer.invoke('settings-set-baseline', key, value),
  initDatabase: () => ipcRenderer.invoke('init-database'),
  updateDatabase: () => ipcRenderer.invoke('update-database'),
  getSeedStats: () => ipcRenderer.invoke('get-seed-stats'),
  saveImage: (filename, buffer) => ipcRenderer.invoke('save-image', { filename, buffer }),
  importImage: () => ipcRenderer.invoke('import-image'),
  importImageFile: (srcPath) => ipcRenderer.invoke('import-image-file', srcPath),
  deleteImage: (filename) => ipcRenderer.invoke('delete-image', filename),
  readImage: (filename, maxWidth) => ipcRenderer.invoke('read-image', filename, maxWidth),
  warmThumbWorker: () => ipcRenderer.invoke('warm-thumb-worker'),
  startImageDrag: (filename) => ipcRenderer.invoke('start-image-drag', filename),
  startFileDrag: (filePath) => ipcRenderer.invoke('start-file-drag', filePath),
  importUserImage: () => ipcRenderer.invoke('import-user-image'),
  importPresetImage: (presetName) => ipcRenderer.invoke('import-preset-image', presetName),
  importUserImageFile: (srcPath) => ipcRenderer.invoke('import-user-image-file', srcPath),
  importAndThumbnail: (srcPath, maxWidth) => ipcRenderer.invoke('import-and-thumbnail', srcPath, maxWidth),
  readUserImage: (filename, maxWidth) => ipcRenderer.invoke('read-user-image', filename, maxWidth),
  renameUserImage: (oldName, newName) => ipcRenderer.invoke('rename-user-image', oldName, newName),
  deleteUserImage: (filename) => ipcRenderer.invoke('delete-user-image', filename),
  // 阅览：user_images 内的书籍文件
  listReaderDocs: () => ipcRenderer.invoke('list-reader-docs'),
  importReaderDocs: () => ipcRenderer.invoke('import-reader-docs'),
  importReaderDocPaths: (paths) => ipcRenderer.invoke('import-reader-doc-paths', paths),
  readReaderDoc: (relPath) => ipcRenderer.invoke('read-reader-doc', relPath),
  deleteReaderDoc: (relPath) => ipcRenderer.invoke('delete-reader-doc', relPath),
  revealReaderDoc: (relPath) => ipcRenderer.invoke('reveal-reader-doc', relPath),
  openReaderFolder: () => ipcRenderer.invoke('open-reader-folder'),
  listDbFiles: () => ipcRenderer.invoke('list-db-files'),
  listDirectory: (dirPath) => ipcRenderer.invoke('list-directory', dirPath),
  openFolder: (folderPath) => ipcRenderer.invoke('open-folder', folderPath),
  openFile: (filePath) => ipcRenderer.invoke('open-file', filePath),
  readFilePreview: (filePath, maxWidth) => ipcRenderer.invoke('read-file-preview', filePath, maxWidth),
  saveCoverThumbnail: (sourcePath, maxWidth, savePath) => ipcRenderer.invoke('save-cover-thumbnail', sourcePath, maxWidth, savePath),
  scanAlbumIndex: (rootPath) => ipcRenderer.invoke('scan-album-index', rootPath),
  readAlbumManifest: (rootPath) => ipcRenderer.invoke('read-album-manifest', rootPath),
  readIndexThumb: (rootPath, thumbRelPath) => ipcRenderer.invoke('read-index-thumb', rootPath, thumbRelPath),
  exportImageFile: (data, defaultName) => ipcRenderer.invoke('export-image-file', { data, defaultName }),
  exportImageFileRaw: (filename) => ipcRenderer.invoke('export-image-file-raw', filename),
  backupDatabase: () => ipcRenderer.invoke('backup-database'),
  importDatabase: () => ipcRenderer.invoke('import-database'),
  // iOS 查询版：构建 / 取消 / 导出 / 定位产物
  ipaBuildInfo: () => ipcRenderer.invoke('ipa-build-info'),
  ipaBuild: () => ipcRenderer.invoke('ipa-build'),
  ipaBuildCancel: () => ipcRenderer.invoke('ipa-build-cancel'),
  ipaExport: () => ipcRenderer.invoke('ipa-export'),
  ipaReveal: () => ipcRenderer.invoke('ipa-reveal'),
  onIpaBuildProgress: (callback) => {
    const handler = (_e, progress) => callback(progress);
    ipcRenderer.on('ipa-build-progress', handler);
    return () => ipcRenderer.removeListener('ipa-build-progress', handler);
  },
  listBackups: () => ipcRenderer.invoke('list-backups'),
  createBackup: (note) => ipcRenderer.invoke('create-backup', note),
  restoreBackup: (filename) => ipcRenderer.invoke('restore-backup', filename),
  deleteBackup: (filename) => ipcRenderer.invoke('delete-backup', filename),
  listBaselineDbs: () => ipcRenderer.invoke('list-baseline-dbs'),
  switchBaselineDb: (filename) => ipcRenderer.invoke('switch-baseline-db', filename),
  exportSeed: (version) => ipcRenderer.invoke('export-seed', version),
  crawlCharacter: (characterName, options) => ipcRenderer.invoke('crawl-character', characterName, options),
  checkMissingCharacters: () => ipcRenderer.invoke('check-missing-characters'),
  crawlCharacterVoices: (characterName) => ipcRenderer.invoke('crawl-character-voices', characterName),
  // 角色语音在线音频：按角色名取米游社观测枢四语言音频表；种子缺失时主进程现场补抓并缓存
  getCharacterVoiceAudio: (characterName) => ipcRenderer.invoke('get-character-voice-audio', characterName),
  // 爬虫保存语音后补抓音频：带本次文字，按标题 + 台词对齐
  crawlCharacterVoiceAudio: (characterName, localVoices) => ipcRenderer.invoke('crawl-character-voice-audio', characterName, localVoices),
  // 连接指示灯：主进程 HEAD 探测在线音频源是否可达
  probeVoiceAudioConnection: (url) => ipcRenderer.invoke('probe-voice-audio-connection', url),
  // 角色语音离线下载：单条 / 整个分类；文件落到 user_images/voice
  downloadVoiceAudio: (payload) => ipcRenderer.invoke('download-voice-audio', payload),
  getVoiceDownloads: () => ipcRenderer.invoke('get-voice-downloads'),
  removeVoiceDownloads: (keys) => ipcRenderer.invoke('remove-voice-downloads', keys),
  onVoiceDownloadProgress: (callback) => {
    const handler = (_e, progress) => callback(progress);
    ipcRenderer.on('voice-download-progress', handler);
    return () => ipcRenderer.removeListener('voice-download-progress', handler);
  },
  crawlWeapon: (weaponName, options) => ipcRenderer.invoke('crawl-weapon', weaponName, options),
  checkMissingWeapons: () => ipcRenderer.invoke('check-missing-weapons'),
  crawlArtifact: (artifactName, options) => ipcRenderer.invoke('crawl-artifact', artifactName, options),
  checkMissingArtifacts: () => ipcRenderer.invoke('check-missing-artifacts'),
  crawlMaterial: (materialId, name, options) => ipcRenderer.invoke('crawl-material', materialId, name, options),
  crawlFood: (foodName, options) => ipcRenderer.invoke('crawl-food', foodName, options),
  crawlFoods: (requests, options) => ipcRenderer.invoke('crawl-foods', requests, options),
  checkMissingFoods: () => ipcRenderer.invoke('check-missing-foods'),
  downloadFoodImages: (iconNames) => ipcRenderer.invoke('download-food-images', iconNames),
  crawlBook: (bookName, options) => ipcRenderer.invoke('crawl-book', bookName, options),
  crawlBooks: (requests, options) => ipcRenderer.invoke('crawl-books', requests, options),
  // 敌情档案：开发者模式下一次刷新 alioth 全量 + 本地地图标点
  crawlEnemies: (options) => ipcRenderer.invoke('crawl-enemies', options),
  saveEnemyProfile: (payload) => ipcRenderer.invoke('save-enemy-profile', payload),
  resetEnemyProfile: (enemyId) => ipcRenderer.invoke('reset-enemy-profile', enemyId),
  onEnemyCrawlProgress: (callback) => {
    const handler = (_e, progress) => callback(progress)
    ipcRenderer.on('enemy-crawl-progress', handler)
    return () => ipcRenderer.removeListener('enemy-crawl-progress', handler)
  },
  checkMissingBooks: () => ipcRenderer.invoke('check-missing-books'),
  downloadBookImages: (items) => ipcRenderer.invoke('download-book-images', items),
  // 北陆图书馆：开发者模式下从 wiki 同步最新词条（写入基准库）
  northlandSync: () => ipcRenderer.invoke('northland-sync'),
  // 智慧宫·日月全事：开发者模式下重新抓取站点原文（写入基准库）
  wisehallSync: () => ipcRenderer.invoke('wisehall-sync'),
  // 旅记：目录 / 正文库（quest.db）/ 开发者模式同步
  questCatalogList: () => ipcRenderer.invoke('quest-catalog-list'),
  questDbStatus: () => ipcRenderer.invoke('quest-db-status'),
  questDetail: (chapterId) => ipcRenderer.invoke('quest-detail', chapterId),
  questQuery: (sql, options) => ipcRenderer.invoke('quest-query', sql, options),
  // 对话人索引：按「章节 × 说话人」聚合的台词数（目录搜索与全局搜索共用）
  questSpeakerIndex: () => ipcRenderer.invoke('quest-speaker-index'),
  // 正文检索：按需扫 quest.db 的台词 / 步骤 / 任务简介（全局搜索用）
  questContentSearch: (payload) => ipcRenderer.invoke('quest-content-search', payload),
  questSync: (options) => ipcRenderer.invoke('quest-sync', options),
  questDbRemove: () => ipcRenderer.invoke('quest-db-remove'),
  questEnsureImages: (payload) => ipcRenderer.invoke('quest-ensure-images', payload),
  onQuestSyncProgress: (callback) => {
    const handler = (_e, progress) => callback(progress);
    ipcRenderer.on('quest-sync-progress', handler);
    return () => ipcRenderer.removeListener('quest-sync-progress', handler);
  },
  crawlWishes: () => ipcRenderer.invoke('crawl-wishes'),
  crawlWishImages: (periods) => ipcRenderer.invoke('crawl-wish-images', periods),
  challengeCatalog: (type, options) => ipcRenderer.invoke('challenge-catalog', type, options),
  challengeDetail: (type, id, options) => ipcRenderer.invoke('challenge-detail', type, id, options),
  downloadBannerImage: (url, filename) => ipcRenderer.invoke('download-banner-image', url, filename),
  getCharacterList: () => ipcRenderer.invoke('get-character-list'),
  cleanupScrapeWindow: () => ipcRenderer.invoke('cleanup-scrape-window'),
  downloadMaterialImage: (iconName) => ipcRenderer.invoke('download-material-image', iconName),
  cleanUnusedImages: () => ipcRenderer.invoke('clean-unused-images'),
  checkDbIntegrity: () => ipcRenderer.invoke('db-check-integrity'),
  repairWebsites: () => ipcRenderer.invoke('db-repair-websites'),
  getUserConfig: () => ipcRenderer.invoke('get-user-config'),
  setUserConfig: (key, value) => ipcRenderer.invoke('set-user-config', key, value),
  // Beta备忘录：user.db 读写
  betamemoLoadTasks: () => ipcRenderer.invoke('betamemo-load-tasks'),
  betamemoSaveTasks: (tasks) => ipcRenderer.invoke('betamemo-save-tasks', tasks),
  betamemoMigrateFromJson: () => ipcRenderer.invoke('betamemo-migrate-from-json'),
  // 北国银行：user.db 读写
  northlandbankLoadRecords: () => ipcRenderer.invoke('northlandbank-load-records'),
  northlandbankSaveRecords: (records) => ipcRenderer.invoke('northlandbank-save-records', records),
  northlandbankMigrateFromJson: () => ipcRenderer.invoke('northlandbank-migrate-from-json'),
  // 北国银行 · 祈愿分析：卡池组合方案
  wishanalysisLoadPlans: () => ipcRenderer.invoke('wishanalysis-load-plans'),
  wishanalysisSavePlans: (plans) => ipcRenderer.invoke('wishanalysis-save-plans', plans),
  // 希穆兰卡（祈愿模拟器）：多存档
  wishsimListArchives: () => ipcRenderer.invoke('wishsim-list-archives'),
  wishsimLoadArchive: (id) => ipcRenderer.invoke('wishsim-load-archive', id),
  wishsimSaveArchive: (archive) => ipcRenderer.invoke('wishsim-save-archive', archive),
  wishsimDeleteArchive: (id) => ipcRenderer.invoke('wishsim-delete-archive', id),
  wishsimRenameArchive: (id, name) => ipcRenderer.invoke('wishsim-rename-archive', id, name),
  // 神区话鉴：排行存档 + 自定义物品全局库
  shenquListArchives: () => ipcRenderer.invoke('shenqu-list-archives'),
  shenquLoadArchive: (id) => ipcRenderer.invoke('shenqu-load-archive', id),
  shenquSaveArchive: (archive) => ipcRenderer.invoke('shenqu-save-archive', archive),
  shenquDeleteArchive: (id) => ipcRenderer.invoke('shenqu-delete-archive', id),
  shenquRenameArchive: (id, name) => ipcRenderer.invoke('shenqu-rename-archive', id, name),
  shenquListCustomItems: () => ipcRenderer.invoke('shenqu-list-custom-items'),
  shenquSaveCustomItem: (item) => ipcRenderer.invoke('shenqu-save-custom-item', item),
  shenquDeleteCustomItem: (id) => ipcRenderer.invoke('shenqu-delete-custom-item', id),
  shenquExportImage: (payload) => ipcRenderer.invoke('shenqu-export-image', payload),
  // 通用分享卡（角色/武器/圣遗物/背包/食物/书籍/祈愿/挑战/数据）
  shareCardExport: (payload) => ipcRenderer.invoke('share-card-export', payload),
  readAlbumTags: () => ipcRenderer.invoke('read-album-tags'),
  saveAlbumTags: (data) => ipcRenderer.invoke('save-album-tags', data),
  setDevMode: (enabled) => ipcRenderer.invoke('set-dev-mode', enabled),
  getDevMode: () => ipcRenderer.invoke('get-dev-mode'),
  setDualDbMode: (enabled) => ipcRenderer.invoke('set-dual-db-mode', enabled),
  getDualDbMode: () => ipcRenderer.invoke('get-dual-db-mode'),
  loadPageStates: () => ipcRenderer.invoke('load-page-states'),
  savePageStates: (states) => ipcRenderer.invoke('save-page-states', states),
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  getAppVersionTag: () => ipcRenderer.invoke('get-app-version-tag'),
  setAppVersionTag: (tag) => ipcRenderer.invoke('set-app-version-tag', tag),
  getDataVersion: () => ipcRenderer.invoke('get-data-version'),
  listImagePacks: () => ipcRenderer.invoke('list-image-packs'),
  setActiveImagePack: (packName) => ipcRenderer.invoke('set-active-image-pack', packName),
  clearActiveImagePack: () => ipcRenderer.invoke('clear-active-image-pack'),
  deleteImagePack: (packPath) => ipcRenderer.invoke('delete-image-pack', packPath),
  generateManifest: (packPath) => ipcRenderer.invoke('generate-manifest', packPath),
  checkPackUpdate: (packPath, packType) => ipcRenderer.invoke('check-pack-update', packPath, packType),
  downloadPackFiles: (packPath, packType, fileList) => ipcRenderer.invoke('download-pack-files', packPath, packType, fileList),
  downloadFullPack: (packType) => ipcRenderer.invoke('download-full-pack', packType),
  exportPackDiff: (packPath, packType) => ipcRenderer.invoke('export-pack-diff', packPath, packType),
  startPackDownload: (packPath, packType, fileList) => ipcRenderer.invoke('start-pack-download', packPath, packType, fileList),
  getDownloadProgress: () => ipcRenderer.invoke('get-download-progress'),
  cancelDownload: (downloadId) => ipcRenderer.invoke('cancel-download', downloadId),
  resumeDownload: (packPath) => ipcRenderer.invoke('resume-download', packPath),
  getPersistedDownload: (packPath) => ipcRenderer.invoke('get-persisted-download', packPath),
  deleteExtraFiles: (packPath, filePaths) => ipcRenderer.invoke('delete-extra-files', packPath, filePaths),

  // Download progress push from main process (survives page navigation)
  onDownloadProgress: (callback) => {
    const handler = (_event, progress) => callback(progress);
    ipcRenderer.on('download-progress', handler);
    return () => ipcRenderer.removeListener('download-progress', handler);
  },

  // 窗口控制
  minimizeWindow: () => ipcRenderer.invoke('window-minimize'),
  maximizeWindow: () => ipcRenderer.invoke('window-maximize'),
  closeWindow: () => ipcRenderer.invoke('window-close'),
  isMaximized: () => ipcRenderer.invoke('window-is-maximized'),
  getWindowPosition: () => ipcRenderer.invoke('window-get-position'),
  setWindowPosition: (x, y) => ipcRenderer.invoke('window-set-position', x, y),

  onRequestDbLocation: (callback) => {
    ipcRenderer.on('request-db-location', callback);
    return () => ipcRenderer.removeAllListeners('request-db-location');
  },

  // 自动更新
  checkForUpdate: () => ipcRenderer.invoke('check-for-update'),
  downloadUpdate: () => ipcRenderer.invoke('download-update'),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  getUpdateAutoCheck: () => ipcRenderer.invoke('get-update-auto-check'),
  setUpdateAutoCheck: (enabled) => ipcRenderer.invoke('set-update-auto-check', enabled),
  clearUpdateCache: () => ipcRenderer.invoke('clear-update-cache'),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  setAppIcon: (filename, pngData) => ipcRenderer.invoke('set-app-icon', { filename, pngData }),
  undoAppIcon: () => ipcRenderer.invoke('undo-app-icon'),
  clearAppCache: () => ipcRenderer.invoke('clear-app-cache'),
  getCacheSize: () => ipcRenderer.invoke('get-cache-size'),

  // 世界树 — 原神数据爬取（一键登录+爬取）
  genshinLoginAndCrawl: () => ipcRenderer.invoke('genshin-login-and-crawl'),
  genshinLogout: () => ipcRenderer.invoke('genshin-logout'),
  genshinListAccounts: () => ipcRenderer.invoke('genshin-list-accounts'),
  genshinGetAccount: (uid) => ipcRenderer.invoke('genshin-get-account', uid),
  genshinDeleteAccount: (uid) => ipcRenderer.invoke('genshin-delete-account', uid),
  genshinRefetchDaily: (uid) => ipcRenderer.invoke('genshin-refetch-daily', uid),
  genshinCrawlWithSession: (uid, server) => ipcRenderer.invoke('genshin-crawl-with-session', uid, server),

  // 世界树 · 圣遗物练度分析
  worldtreeBuildLoad: (characterId) => ipcRenderer.invoke('worldtree-build-load', characterId),
  worldtreeBuildSave: (characterId, config) => ipcRenderer.invoke('worldtree-build-save', characterId, config),
  worldtreeArtifactPlansLoad: (uid, characterId) => ipcRenderer.invoke('worldtree-artifact-plans-load', uid, characterId),
  worldtreeArtifactPlansSave: (uid, characterId, plans) => ipcRenderer.invoke('worldtree-artifact-plans-save', uid, characterId, plans),

  // 提瓦特实战分析局：多配装存档
  combatLabLoadoutsList: () => ipcRenderer.invoke('combat-lab-loadouts-list'),
  combatLabLoadoutsSave: (payload) => ipcRenderer.invoke('combat-lab-loadouts-save', payload),
  combatLabLoadoutsDelete: (id) => ipcRenderer.invoke('combat-lab-loadouts-delete', id),
  combatLabLatestConfig: (characterId) => ipcRenderer.invoke('combat-lab-latest-config', characterId),

  // 实战分析 v2：增减益包 / 测试组合
  combatPackagesList: () => ipcRenderer.invoke('combat-packages-list'),
  combatPackagesSave: (payload) => ipcRenderer.invoke('combat-packages-save', payload),
  combatPackagesDelete: (payload) => ipcRenderer.invoke('combat-packages-delete', payload),
  combatPackagesTransfer: (payload) => ipcRenderer.invoke('combat-packages-transfer', payload),
  combatCombosList: () => ipcRenderer.invoke('combat-combos-list'),
  combatCombosSave: (payload) => ipcRenderer.invoke('combat-combos-save', payload),
  combatCombosDelete: (id) => ipcRenderer.invoke('combat-combos-delete', id),
  combatCombosRename: (payload) => ipcRenderer.invoke('combat-combos-rename', payload),

  // 养成计算器 — 每个角色/武器一份计算状态（进度条区间 + 已有材料 + 合成加成选人）
  trainCalcStateLoad: (entityKey) => ipcRenderer.invoke('traincalc-state-load', entityKey),
  trainCalcStateSave: (entityKey, state) => ipcRenderer.invoke('traincalc-state-save', entityKey, state),
  trainCalcStateLoadAll: () => ipcRenderer.invoke('traincalc-state-load-all'),
  trainCalcStateClear: (entityKey) => ipcRenderer.invoke('traincalc-state-clear', entityKey),

  // 祈愿捕捉站 — 祈愿数据
  gachaListArchives: () => ipcRenderer.invoke('gacha-list-archives'),
  gachaGetArchive: (uid) => ipcRenderer.invoke('gacha-get-archive', uid),
  gachaDeleteArchive: (uid) => ipcRenderer.invoke('gacha-delete-archive', uid),
  gachaFetchAndSave: (uid, server) => ipcRenderer.invoke('gacha-fetch-and-save', uid, server),
  gachaGetItemsByType: (uid, gachaType) => ipcRenderer.invoke('gacha-get-items-by-type', uid, gachaType),
  // GOOD 数据：读取 GGScanner 导出结果（终端只做导入，不负责抓包）
  goodImportPick: () => ipcRenderer.invoke('good-import-pick'),
  checkGoodscannerRelease: () => ipcRenderer.invoke('check-goodscanner-release'),
  dataTrackingCheck: (sourceId) => ipcRenderer.invoke('data-tracking-check', sourceId),
  dataTrackingLoad: () => ipcRenderer.invoke('data-tracking-load'),
  dataTrackingSave: (snapshot) => ipcRenderer.invoke('data-tracking-save', snapshot),
  achievementsLoad: () => ipcRenderer.invoke('achievements-load'),
  achievementsSync: () => ipcRenderer.invoke('achievements-sync'),
  onAchievementsCatalogUpdated: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('achievements-catalog-updated', handler);
    return () => ipcRenderer.removeListener('achievements-catalog-updated', handler);
  },
  goodImportSave: (payload) => ipcRenderer.invoke('good-import-save', payload),
  goodImportList: () => ipcRenderer.invoke('good-import-list'),
  goodImportGet: (id) => ipcRenderer.invoke('good-import-get', id),
  goodImportLatest: (uid) => ipcRenderer.invoke('good-import-latest', uid),
  goodImportBind: (id, uid) => ipcRenderer.invoke('good-import-bind', id, uid),
  goodImportDelete: (id) => ipcRenderer.invoke('good-import-delete', id),
  gachaLogin: () => ipcRenderer.invoke('gacha-login'),
  gachaLogout: () => ipcRenderer.invoke('gacha-logout'),
  gachaPasswordLogin: () => ipcRenderer.invoke('gacha-password-login'),
  genshinPasswordLoginAndCrawl: () => ipcRenderer.invoke('genshin-password-login-and-crawl'),
  onGachaFetchProgress: (callback) => {
    ipcRenderer.on('gacha-fetch-progress', (_e, progress) => callback(progress));
    return () => ipcRenderer.removeAllListeners('gacha-fetch-progress');
  },

  // RateFetcher：角色技能倍率导出
  fetchRateCharData: (charId) => ipcRenderer.invoke('fetch-rate-char-data', charId),
  saveRateCsv: (options) => ipcRenderer.invoke('save-rate-csv', options),
  // 通用 XLSX 导出（技能倍率表 / 数据板块表格）
  saveXlsxFile: (payload) => ipcRenderer.invoke('save-xlsx-file', payload),
  getRateDefaultOutput: () => ipcRenderer.invoke('get-rate-default-output'),
  selectOutputFolder: () => ipcRenderer.invoke('select-output-folder'),

  onUpdateStatus: (callback) => {
    ipcRenderer.on('update-status', (_e, status) => callback(status));
    return () => ipcRenderer.removeAllListeners('update-status');
  },

  // ═══════════════════════════════════════════════════
  // 摹忆中枢 — 大地图模块
  // ═══════════════════════════════════════════════════
  mapQuery: (sql, params) => ipcRenderer.invoke('map-query', sql, params),
  mapExecBaseline: (sql, params) => ipcRenderer.invoke('map-exec-baseline', sql, params),
  mapExecUser: (sql, params) => ipcRenderer.invoke('map-exec-user', sql, params),
  mapGetConfig: (mapId) => ipcRenderer.invoke('map-get-config', mapId),
  mapSaveConfig: (mapId, nameZh, config) => ipcRenderer.invoke('map-save-config', mapId, nameZh, config),
  mapInitCalibration: (existingMapId) => ipcRenderer.invoke('map-init-calibration', existingMapId),
  mapStartSlice: (mapId, srcPath, config) => ipcRenderer.invoke('map-start-slice', mapId, srcPath, config),
  mapReadTile: (mapId, worldRow, worldCol, maxWidth) => ipcRenderer.invoke('map-read-tile', mapId, worldRow, worldCol, maxWidth),
  mapListTiles: (mapId) => ipcRenderer.invoke('map-list-tiles', mapId),
  mapDelete: (mapId) => ipcRenderer.invoke('map-delete', mapId),
  mapReorder: (orderedIds) => ipcRenderer.invoke('map-reorder', orderedIds),
  mapUpdateMarkerCategory: (markerId, category) => ipcRenderer.invoke('map-update-marker-category', markerId, category),
  mapUpdateMarker: (markerId, updates) => ipcRenderer.invoke('map-update-marker', markerId, updates),
  mapDeleteMarker: (markerId) => ipcRenderer.invoke('map-delete-marker', markerId),
  mapReorderMarkers: (orderedIds) => ipcRenderer.invoke('map-reorder-markers', orderedIds),
  mapReorderPlacements: (items) => ipcRenderer.invoke('map-reorder-placements', items),
  mapDeletePlacement: (placementId) => ipcRenderer.invoke('map-delete-placement', placementId),
  mapDeletePlacements: (placementIds) => ipcRenderer.invoke('map-delete-placements', placementIds),
  mapUpdatePlacement: (placementId, updates) => ipcRenderer.invoke('map-update-placement', placementId, updates),
  mapUpdateTextbox: (id, updates) => ipcRenderer.invoke('map-update-textbox', id, updates),
  mapClearTiles: (mapId) => ipcRenderer.invoke('map-clear-tiles', mapId),
  mapGenerateFull: (mapId) => ipcRenderer.invoke('map-generate-full', mapId),
  // 地图全局默认配置
  mapGetGlobalDefaults: () => ipcRenderer.invoke('map-get-global-defaults'),
  mapSaveGlobalDefault: (key, value) => ipcRenderer.invoke('map-save-global-default', key, value),
  // 用户 per-map 覆盖配置
  mapGetUserConfig: (mapId) => ipcRenderer.invoke('map-get-user-config', mapId),
  mapSaveUserConfig: (mapId, config) => ipcRenderer.invoke('map-save-user-config', mapId, config),
  mapResetUserConfig: (mapId) => ipcRenderer.invoke('map-reset-user-config', mapId),
  // 时之沙
  hourglassSelectAndReadDb: () => ipcRenderer.invoke('hourglass-select-and-read-db'),
  hourglassReadExternalDb: (filePath) => ipcRenderer.invoke('hourglass-read-external-db', filePath),
  hourglassReadCurrentDb: () => ipcRenderer.invoke('hourglass-read-current-db'),

  // AI 助手：会话记录（user.db）与数据库 AI 能力
  aiLoadConversations: () => ipcRenderer.invoke('ai-load-conversations'),
  aiSaveConversation: (payload) => ipcRenderer.invoke('ai-save-conversation', payload),
  aiDeleteConversation: (id) => ipcRenderer.invoke('ai-delete-conversation', id),
  aiGetSchema: () => ipcRenderer.invoke('ai-get-schema'),
  aiDescribeTable: (table) => ipcRenderer.invoke('ai-describe-table', table),
  aiQueryDb: (sql, params, options) => ipcRenderer.invoke('ai-query-db', sql, params, options),
  aiChat: (payload) => ipcRenderer.invoke('ai-chat', payload),
  aiChatAbort: (requestId) => ipcRenderer.invoke('ai-chat-abort', requestId),
  aiTestConnection: (settings) => ipcRenderer.invoke('ai-test-connection', settings),
  onAiChatEvent: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('ai-chat-event', handler);
    return () => ipcRenderer.removeListener('ai-chat-event', handler);
  },
  // ── 析构万理：本地解包引擎（native/xigou 侧车进程）──
  xigouDetectRuntime: (force) => ipcRenderer.invoke('xigou-detect-runtime', force),
  xigouListGames: () => ipcRenderer.invoke('xigou-list-games'),
  xigouPickInput: (mode) => ipcRenderer.invoke('xigou-pick-input', mode),
  xigouPickOutput: (defaultPath) => ipcRenderer.invoke('xigou-pick-output', defaultPath),
  xigouStart: (params) => ipcRenderer.invoke('xigou-start', params),
  xigouCancel: (jobId) => ipcRenderer.invoke('xigou-cancel', jobId),
  xigouListJobs: () => ipcRenderer.invoke('xigou-list-jobs'),
  xigouGetJob: (jobId) => ipcRenderer.invoke('xigou-get-job', jobId),
  xigouBuildIndex: (gameDir, options) => ipcRenderer.invoke('xigou-build-index', gameDir, options),
  xigouLoadIndex: (gameDir) => ipcRenderer.invoke('xigou-load-index', gameDir),
  xigouSearchIndex: (gameDir, query, opts) => ipcRenderer.invoke('xigou-search-index', gameDir, query, opts),
  xigouPreviewResume: (gameDir, outputDir) => ipcRenderer.invoke('xigou-preview-resume', gameDir, outputDir),
  xigouPause: (jobId) => ipcRenderer.invoke('xigou-pause', jobId),
  xigouResumeJob: (jobId) => ipcRenderer.invoke('xigou-resume-job', jobId),
  xigouDiffPackages: (gameDir, outputDir) => ipcRenderer.invoke('xigou-diff-packages', gameDir, outputDir),
  xigouResolveGameDir: (picked) => ipcRenderer.invoke('xigou-resolve-game-dir', picked),
  xigouScanGame: (gameDir) => ipcRenderer.invoke('xigou-scan-game', gameDir),
  xigouStartBatch: (params) => ipcRenderer.invoke('xigou-start-batch', params),
  xigouLibraryStats: (root) => ipcRenderer.invoke('xigou-library-stats', root),
  xigouLibraryIndexInfo: (root) => ipcRenderer.invoke('xigou-library-index-info', root),
  xigouBuildLibraryIndex: (root, options) => ipcRenderer.invoke('xigou-build-library-index', root, options),
  xigouScanLibrary: (root) => ipcRenderer.invoke('xigou-scan-library', root),
  xigouQueryLibrary: (root, opts) => ipcRenderer.invoke('xigou-query-library', root, opts),
  xigouLibraryFolders: () => ipcRenderer.invoke('xigou-library-folders'),
  xigouReveal: (targetPath) => ipcRenderer.invoke('xigou-reveal', targetPath),
  onXigouEvent: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('xigou-event', handler);
    return () => ipcRenderer.removeListener('xigou-event', handler);
  },
});
