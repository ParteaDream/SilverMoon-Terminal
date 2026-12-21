import { createContext, useContext, useState, useEffect, useCallback } from 'react'
import { createImageQueue } from '../utils/imageQueue'
import {
  SIZES_SETTING_KEY, normalizeSizes, sizesDelta,
} from '../utils/gallerySize.mjs'

const DbContext = createContext(null)

export function useDb() {
  const ctx = useContext(DbContext)
  if (!ctx) throw new Error('useDb must be used within DbProvider')
  return ctx
}

export function DbProvider({ children }) {
  const [dbReady, setDbReady] = useState(false)
  const [dbPath, setDbPath] = useState(null)
  const [imagesDir, setImagesDir] = useState(null)
  const [needsSetup, setNeedsSetup] = useState(false)
  const [devMode, setDevMode] = useState(false)
  const [dualDbMode, setDualDbMode] = useState(true)
  const [defaultViewMode, setDefaultViewMode] = useState(null) // 全局默认视图模式
  // 画廊卡片大小的默认值（每板块一个最小格宽，px）——存在基准库 settings 里，
  // 由开发者工具栏调整；读取失败/老基准库没有该键时 normalizeSizes 回落到内置默认。
  const [gallerySizeDefaults, setGallerySizeDefaults] = useState(() => normalizeSizes(null))
  // 基准库里到底有没有这一行：没有时开发者工具栏也允许「保存」（把内置默认固化进基准库，
  // 这样 export-seed 才能把它带给别人），有且值相同时按钮才显示「已是最新」
  const [gallerySizeStored, setGallerySizeStored] = useState(false)

  const query = useCallback(async (sql, params = []) => {
    if (!window.electronAPI) {
      console.warn('[DbContext] electronAPI not available (browser mode), query skipped:', sql.slice(0, 80))
      return { data: [] }
    }
    const result = await window.electronAPI.dbQuery(sql, params)
    if (result.error) {
      console.error('[DbContext] query error:', result.error, '\nSQL:', sql.slice(0, 120))
      throw new Error(result.error)
    }
    return result
  }, [])

  const dataTrackingCheck = useCallback(async (sourceId) => {
    if (!window.electronAPI) return { success: false, error: 'electronAPI not available' }
    return await window.electronAPI.dataTrackingCheck(sourceId)
  }, [])

  const selectLocation = useCallback(async () => {
    if (!window.electronAPI) return { success: false, error: 'electronAPI not available' }
    const result = await window.electronAPI.selectDbLocation()
    console.log('[DbContext] selectLocation raw result:', JSON.stringify(result))
    if (result.error) {
      console.error('[DbContext] selectLocation error:', result.error)
      return { success: false, error: result.error }
    }
    if (result.success) {
      setDbPath(result.dbPath)
      setImagesDir(result.imagesDir)
      if (result.needsSeed) {
        setNeedsSetup(true)
      } else {
        setDbReady(true)
      }
    }
    return result
  }, [])

  const initSchema = useCallback(async () => {
    if (!window.electronAPI) return { success: false }
    const result = await window.electronAPI.initDatabase()
    if (result.error) throw new Error(result.error)
    return result
  }, [])

// ── 全局图片请求队列（模块级单例：去重 + 优先级调度 + 内存缓存）──
// 缓存 key 含尺寸（filename::w200），同一文件不同尺寸分别缓存，互不覆盖。
// 懒惰加载传 priority='high'（可视区内）的请求永远排在预加载带之前，
// 详见 src/utils/imageQueue.js 与 src/utils/lazyViewport.js。
const _imageQueue = createImageQueue({
  maxConcurrent: 6,   // 最大并发 IPC 调用数（过高会阻塞主进程导致窗口拖动卡顿）
  cacheMax: 1200,
  fetchImage: (filename, maxWidth) =>
    window.electronAPI.readImage(filename, maxWidth).then(result => (result && result.success ? result.data : null)),
})

  const readImage = useCallback(async (filename, maxWidth, priority) => {
    if (!filename || !window.electronAPI) return null
    return _imageQueue.read(filename, maxWidth, priority)
  }, [])

  const importImage = useCallback(async () => {
    if (!window.electronAPI) return null
    const result = await window.electronAPI.importImage()
    if (result.conflict) {
      alert(result.message)
      return null
    }
    if (result.success) return result.filename
    return null
  }, [])

  const deleteImage = useCallback(async (filename) => {
    if (!window.electronAPI) return
    await window.electronAPI.deleteImage(filename)
  }, [])

  const getDbPath = useCallback(async () => {
    if (!window.electronAPI) return { success: false }
    return await window.electronAPI.getDbPath()
  }, [])

  // ── 画廊卡片大小：默认值存在基准库 settings（key: gallery_card_size）──
  // 重新读取（切换基准库 / 开发者工具栏保存后调用）
  const reloadGallerySizeDefaults = useCallback(async () => {
    try {
      const res = await window.electronAPI?.settingsGetBaseline?.(SIZES_SETTING_KEY)
      const next = normalizeSizes(res?.value ?? null)
      setGallerySizeDefaults(next)
      setGallerySizeStored(typeof res?.value === 'string' && res.value.length > 0)
      return next
    } catch (_) {
      return null
    }
  }, [])

  // 写回基准库（只有开发者工具栏会调用）；成功后就地更新内存值，画廊立刻跟着变
  const saveGallerySizeDefaults = useCallback(async (sizes) => {
    const next = normalizeSizes(sizes)
    try {
      const res = await window.electronAPI?.settingsSetBaseline?.(SIZES_SETTING_KEY, JSON.stringify(next))
      if (res?.success) {
        setGallerySizeDefaults(next)
        setGallerySizeStored(true)
        return { success: true, changed: sizesDelta(next) }
      }
      return { success: false, error: res?.error || '写入基准库失败' }
    } catch (e) {
      return { success: false, error: e.message }
    }
  }, [])

  const updateDatabase = useCallback(async () => {
    if (!window.electronAPI) return { success: false }
    const result = await window.electronAPI.updateDatabase()
    if (result.error) throw new Error(result.error)
    return result
  }, [])

  const exportSeed = useCallback(async () => {
    if (!window.electronAPI) return { success: false }
    return await window.electronAPI.exportSeed()
  }, [])

  const backupDatabase = useCallback(async () => {
    if (!window.electronAPI) return { success: false }
    return await window.electronAPI.backupDatabase()
  }, [])

  const importDatabase = useCallback(async () => {
    if (!window.electronAPI) return { success: false }
    return await window.electronAPI.importDatabase()
  }, [])

  const listBackups = useCallback(async () => {
    if (!window.electronAPI) return { success: false, backups: [] }
    return await window.electronAPI.listBackups()
  }, [])

  const createBackup = useCallback(async (note) => {
    if (!window.electronAPI) return { success: false }
    return await window.electronAPI.createBackup(note)
  }, [])

  const restoreBackup = useCallback(async (filename) => {
    if (!window.electronAPI) return { success: false }
    return await window.electronAPI.restoreBackup(filename)
  }, [])

  const deleteBackup = useCallback(async (filename) => {
    if (!window.electronAPI) return { success: false }
    return await window.electronAPI.deleteBackup(filename)
  }, [])

  const listBaselineDbs = useCallback(async () => {
    if (!window.electronAPI) return { success: true, databases: [], active: 'silvermoon_terminal.db' }
    return await window.electronAPI.listBaselineDbs()
  }, [])

  const switchBaselineDb = useCallback(async (filename) => {
    if (!window.electronAPI) return { success: false, error: 'electronAPI not available' }
    return await window.electronAPI.switchBaselineDb(filename)
  }, [])

  const crawlCharacter = useCallback(async (characterName, options = {}) => {
    if (!window.electronAPI) return { success: false, error: 'electronAPI not available' }
    return await window.electronAPI.crawlCharacter(characterName, options)
  }, [])

  const crawlWeapon = useCallback(async (weaponName, options = {}) => {
    if (!window.electronAPI) return { success: false, error: 'electronAPI not available' }
    return await window.electronAPI.crawlWeapon(weaponName, options)
  }, [])

  const checkMissingCharacters = useCallback(async () => {
    if (!window.electronAPI) return { success: false, error: 'electronAPI not available' }
    return await window.electronAPI.checkMissingCharacters()
  }, [])

  const checkMissingWeapons = useCallback(async () => {
    if (!window.electronAPI) return { success: false, error: 'electronAPI not available' }
    return await window.electronAPI.checkMissingWeapons()
  }, [])

  const crawlArtifact = useCallback(async (artifactName, options = {}) => {
    if (!window.electronAPI) return { success: false, error: 'electronAPI not available' }
    return await window.electronAPI.crawlArtifact(artifactName, options)
  }, [])

  const crawlWishes = useCallback(async () => {
    if (!window.electronAPI) return { success: false, error: 'electronAPI not available' }
    return await window.electronAPI.crawlWishes()
  }, [])

  const crawlWishImages = useCallback(async (periods) => {
    if (!window.electronAPI) return { success: false, error: 'electronAPI not available' }
    return await window.electronAPI.crawlWishImages(periods)
  }, [])

  const challengeCatalog = useCallback(async (type, options = {}) => {
    if (!window.electronAPI) return { success: false, error: 'electronAPI not available' }
    return await window.electronAPI.challengeCatalog(type, options)
  }, [])

  const challengeDetail = useCallback(async (type, id, options = {}) => {
    if (!window.electronAPI) return { success: false, error: 'electronAPI not available' }
    return await window.electronAPI.challengeDetail(type, id, options)
  }, [])

  const downloadBannerImage = useCallback(async (url, filename) => {
    if (!window.electronAPI) return { success: false, error: 'electronAPI not available' }
    return await window.electronAPI.downloadBannerImage(url, filename)
  }, [])

  const checkMissingArtifacts = useCallback(async () => {
    if (!window.electronAPI) return { success: false, error: 'electronAPI not available' }
    return await window.electronAPI.checkMissingArtifacts()
  }, [])

  // ── 材料爬虫（背包单条目）──
  const crawlMaterial = useCallback(async (materialId, name, options = {}) => {
    if (!window.electronAPI) return { success: false, error: 'electronAPI not available' }
    return await window.electronAPI.crawlMaterial(materialId, name, options)
  }, [])

  // ── 食物爬虫 ──
  const crawlFood = useCallback(async (foodName, options = {}) => {
    if (!window.electronAPI) return { success: false, error: 'electronAPI not available' }
    return await window.electronAPI.crawlFood(foodName, options)
  }, [])

  const crawlFoods = useCallback(async (requests, options = {}) => {
    if (!window.electronAPI) return { success: false, error: 'electronAPI not available' }
    return await window.electronAPI.crawlFoods(requests, options)
  }, [])

  const checkMissingFoods = useCallback(async () => {
    if (!window.electronAPI) return { success: false, error: 'electronAPI not available' }
    return await window.electronAPI.checkMissingFoods()
  }, [])

  const downloadFoodImages = useCallback(async (iconNames) => {
    if (!window.electronAPI) return { success: false, error: 'electronAPI not available' }
    return await window.electronAPI.downloadFoodImages(iconNames)
  }, [])

  // ── 书籍爬虫 ──
  const crawlBook = useCallback(async (bookName, options = {}) => {
    if (!window.electronAPI) return { success: false, error: 'electronAPI not available' }
    return await window.electronAPI.crawlBook(bookName, options)
  }, [])

  const crawlBooks = useCallback(async (requests, options = {}) => {
    if (!window.electronAPI) return { success: false, error: 'electronAPI not available' }
    return await window.electronAPI.crawlBooks(requests, options)
  }, [])

  const checkMissingBooks = useCallback(async () => {
    if (!window.electronAPI) return { success: false, error: 'electronAPI not available' }
    return await window.electronAPI.checkMissingBooks()
  }, [])

  const downloadBookImages = useCallback(async (items) => {
    if (!window.electronAPI) return { success: false, error: 'electronAPI not available' }
    return await window.electronAPI.downloadBookImages(items)
  }, [])

  const cleanupScrapeWindow = useCallback(async () => {
    if (!window.electronAPI) return
    return await window.electronAPI.cleanupScrapeWindow()
  }, [])

  const downloadMaterialImage = useCallback(async (iconName) => {
    if (!window.electronAPI) return { success: false }
    return await window.electronAPI.downloadMaterialImage(iconName)
  }, [])

  const cleanUnusedImages = useCallback(async () => {
    if (!window.electronAPI) return { success: false }
    return await window.electronAPI.cleanUnusedImages()
  }, [])

  const checkDbIntegrity = useCallback(async () => {
    if (!window.electronAPI) return { ok: true, rows: [] }
    return await window.electronAPI.checkDbIntegrity()
  }, [])

  const repairWebsites = useCallback(async () => {
    if (!window.electronAPI) return { success: false }
    return await window.electronAPI.repairWebsites()
  }, [])

  const toggleDevMode = useCallback(async () => {
    const newVal = !devMode
    setDevMode(newVal)
    try {
      if (window.electronAPI) {
        await window.electronAPI.setUserConfig('devMode', newVal)
        await window.electronAPI.setDevMode(newVal) // 同步到后端
      }
    } catch (_) { /* non-fatal */ }
  }, [devMode])

  const toggleDualDbMode = useCallback(async () => {
    const newVal = !dualDbMode
    setDualDbMode(newVal)
    try {
      if (window.electronAPI) {
        await window.electronAPI.setUserConfig('dualDbMode', newVal)
        await window.electronAPI.setDualDbMode(newVal)
      }
    } catch (_) { /* non-fatal */ }
  }, [dualDbMode])

  useEffect(() => {
    async function init() {
      if (!window.electronAPI) {
        setDbReady(true) // Running in browser fallback
        return
      }
      try {
        const config = await window.electronAPI.getConfig()
        console.log('[DbContext] getConfig:', JSON.stringify(config))

        if (config.engineError) {
          // 数据库引擎加载失败，强制进设置页面
          setNeedsSetup(true)
          return
        }

        if (config.dbDir && config.dbPopulated) {
          // 已有配置且数据库存在并已初始化
          setDbPath(config.dbDir)
          setImagesDir(config.imagesDir)
          setDbReady(true)
        } else if (config.dbDir && !config.dbPopulated) {
          // 已有配置但数据库文件不存在或未初始化 → 需要重新初始化
          setDbPath(config.dbDir)
          setImagesDir(config.imagesDir)
          setNeedsSetup(true)
        } else {
          // 没有配置 → 需要设置
          setNeedsSetup(true)
          const cleanup = window.electronAPI.onRequestDbLocation(() => {
            setNeedsSetup(true)
          })
          return cleanup
        }
      } catch (e) {
        console.error('[DbContext] init error:', e)
        setNeedsSetup(true)
      }
    }
    init()
  }, [])

  // 加载用户配置（开发者模式等）
  useEffect(() => {
    if (!dbReady) return
    async function loadUserConfig() {
      try {
        if (window.electronAPI) {
          const res = await window.electronAPI.getUserConfig()
          if (res?.success && res.config) {
            setDevMode(!!res.config.devMode)
            if (window.electronAPI.setDevMode) {
              await window.electronAPI.setDevMode(!!res.config.devMode)
            }
            // 同步双数据库模式
            const ddMode = res.config.dualDbMode !== false // 默认 true
            setDualDbMode(ddMode)
            if (window.electronAPI.setDualDbMode) {
              await window.electronAPI.setDualDbMode(ddMode)
            }
            const DEFAULT_VIEWS = { characters: 'gallery', weapons: 'gallery', artifacts: 'gallery', materials: 'gallery', foods: 'gallery', books: 'gallery', wishes: 'images', perilous: 'card' }
            if (res.config.defaultViewMode) {
              const merged = { ...DEFAULT_VIEWS, ...res.config.defaultViewMode }
              setDefaultViewMode(merged)
              localStorage.setItem('default_view_mode', JSON.stringify(merged))
            } else {
              // 新文件夹没有默认视图设置 → 写入默认值，清除旧文件夹残留
              setDefaultViewMode(DEFAULT_VIEWS)
              localStorage.setItem('default_view_mode', JSON.stringify(DEFAULT_VIEWS))
              await window.electronAPI.setUserConfig('defaultViewMode', DEFAULT_VIEWS)
            }
          }
        }
      } catch (_) { /* non-fatal */ }
    }
    loadUserConfig()
  }, [dbReady])

  // 画廊卡片大小的默认值：与基准库同步（dbReady 之后再读，避免与初始化抢文件）
  useEffect(() => {
    if (!dbReady) return
    reloadGallerySizeDefaults()
  }, [dbReady, reloadGallerySizeDefaults])

  return (
    <DbContext.Provider value={{
      dbReady, dbPath, imagesDir, needsSetup, devMode, dualDbMode, defaultViewMode,
      gallerySizeDefaults, gallerySizeStored, reloadGallerySizeDefaults, saveGallerySizeDefaults,
      query, dataTrackingCheck, selectLocation, initSchema,
      readImage, importImage, deleteImage,
      getDbPath, updateDatabase, backupDatabase, importDatabase, exportSeed,
      listBackups, createBackup, restoreBackup, deleteBackup,
      crawlCharacter, checkMissingCharacters, crawlWeapon, checkMissingWeapons, crawlArtifact, checkMissingArtifacts, crawlWishes, crawlWishImages, challengeCatalog, challengeDetail, downloadBannerImage, cleanupScrapeWindow, downloadMaterialImage, cleanUnusedImages,
      crawlMaterial, crawlFood, crawlFoods, checkMissingFoods, downloadFoodImages,
      crawlBook, crawlBooks, checkMissingBooks, downloadBookImages,
      checkDbIntegrity, repairWebsites,
      toggleDevMode, toggleDualDbMode,
      listBaselineDbs, switchBaselineDb,
    }}>
      {children}
    </DbContext.Provider>
  )
}
