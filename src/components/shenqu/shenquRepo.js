// 神区话鉴：数据库目录读取 + user.db 存档/自定义物品 IPC 包装
import {
  buildCharacterItems, buildWeaponItems, buildArtifactItems, buildMaterialItems,
  buildBookItems, buildFoodItems, buildPerilousItems, buildDataItems,
  buildWebsiteItems, buildCustomItems, buildCatalog,
} from '../../utils/shenquCatalog.mjs'

async function safeQuery(query, sql, fallback = []) {
  try {
    const res = await query(sql)
    return Array.isArray(res?.data) ? res.data : fallback
  } catch (e) {
    console.warn('[shenqu] query failed:', sql.slice(0, 100), e?.message || e)
    return fallback
  }
}

/**
 * 读取全部可选板块的目录。
 * 各表分别查询（双库模式下聚合/join 的合并行为不可靠），最后在纯函数里拼装。
 */
export async function loadShenquCatalog(query) {
  const [
    characters, outfits, weapons, artifacts, materials,
    books, foods, bosses, dataEntries, websites,
  ] = await Promise.all([
    safeQuery(query, 'SELECT id, name_zh, rarity, card_art, splash_art, active_outfit_id FROM characters ORDER BY id'),
    safeQuery(query, 'SELECT id, character_id, name_zh, image, avatar_image, is_default FROM character_outfits ORDER BY character_id, is_default DESC, id'),
    safeQuery(query, 'SELECT id, name_zh, rarity, image, simple_art, category FROM weapons ORDER BY id'),
    safeQuery(query, 'SELECT id, name_zh, max_rarity, image, flower_image, circlet_image, flower_name_zh, circlet_name_zh FROM artifacts ORDER BY sort_order, id'),
    safeQuery(query, 'SELECT id, name_zh, type, rarity, image FROM materials ORDER BY sort_order, id'),
    safeQuery(query, 'SELECT id, name_zh, genre, rarity, image FROM books ORDER BY sort_order, id'),
    safeQuery(query, 'SELECT id, name_zh, rarity, type, category, image FROM foods ORDER BY sort_order, id'),
    safeQuery(query, 'SELECT id, challenge_id, difficulty, boss_index, boss_name, boss_image FROM perilous_trail_bosses ORDER BY challenge_id, boss_index, difficulty'),
    safeQuery(query, 'SELECT id, title_zh, category FROM game_data ORDER BY sort_order, id'),
    safeQuery(query, 'SELECT id, title_zh, url, icon FROM websites ORDER BY sort_order, id'),
  ])

  return buildCatalog({
    characters: buildCharacterItems(characters, outfits),
    weapons: buildWeaponItems(weapons),
    artifacts: buildArtifactItems(artifacts),
    materials: buildMaterialItems(materials),
    books: buildBookItems(books),
    foods: buildFoodItems(foods),
    perilous: buildPerilousItems(bosses),
    data: buildDataItems(dataEntries),
    websites: buildWebsiteItems(websites),
    custom: [],
  })
}

export function buildCustomSectionItems(rows) {
  return buildCustomItems(rows)
}

// ── IPC 包装 ────────────────────────────────────────────────────
function api() {
  return typeof window !== 'undefined' ? window.electronAPI : null
}

export async function listArchives() {
  const res = await api()?.shenquListArchives?.()
  if (!res || res.success === false) {
    return { success: false, archives: [], error: res?.error || '无法读取存档库' }
  }
  return { success: true, archives: Array.isArray(res.archives) ? res.archives : [] }
}

export async function loadArchive(id) {
  const res = await api()?.shenquLoadArchive?.(id)
  if (!res || res.success === false) return { success: false, error: res?.error || '无法打开存档' }
  return res
}

export async function saveArchive(archive) {
  const res = await api()?.shenquSaveArchive?.(archive)
  if (!res || res.success === false) return { success: false, error: res?.error || '保存失败' }
  return res
}

export async function removeArchive(id) {
  const res = await api()?.shenquDeleteArchive?.(id)
  if (!res || res.success === false) return { success: false, error: res?.error || '删除失败' }
  return res
}

export async function renameArchive(id, name) {
  const res = await api()?.shenquRenameArchive?.(id, name)
  if (!res || res.success === false) return { success: false, error: res?.error || '重命名失败' }
  return res
}

export async function listCustomItems() {
  const res = await api()?.shenquListCustomItems?.()
  if (!res || res.success === false) {
    return { success: false, items: [], error: res?.error || '无法读取自定义物品库' }
  }
  return { success: true, items: Array.isArray(res.items) ? res.items : [] }
}

export async function saveCustomItem(item) {
  const res = await api()?.shenquSaveCustomItem?.(item)
  if (!res || res.success === false) return { success: false, error: res?.error || '保存失败' }
  return res
}

export async function removeCustomItem(id) {
  const res = await api()?.shenquDeleteCustomItem?.(id)
  if (!res || res.success === false) return { success: false, error: res?.error || '删除失败' }
  return res
}
