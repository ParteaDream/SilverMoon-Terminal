/**
 * materialCrawlSave.mjs — 背包「材料爬虫」的落库规则
 *
 * 与 foodCrawlSave.mjs 同样的理由独立成模块：哪些字段能写、哪些绝不能覆盖，
 * 集中在纯逻辑里，方便单测。**只更新当前条目**，不新建、不改主键、不迁移关联：
 * 用户是在背包里打开某一条后点爬虫，目标就是这一条的文字与图片。
 *
 * 数据源（electron/main.js · crawl-material）：
 *  - nanoka item_all：name / desc / rank / icon / source_list / type
 *  - nanoka item_all en：name
 *
 * 刻意不写：
 *  - type：材料分类存在中英文混用与「Boss掉落 / 周本掉落」这种依赖稀有度的口径，
 *    属于跨条目分类，交给工具栏的「类型修复」；单条爬虫只负责文字和图片。
 *  - usage / sort_order：人工维护的内容，爬虫没有可靠来源。
 */

const clampRarity = (value) => {
  const n = Number(value)
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null
}

/**
 * 构造 materials 表的 UPDATE 字段列表。
 *
 * 空值不覆盖：nanoka 偶尔缺 desc / source / 英文名，直接写空会把人工补录或
 * 角色爬虫已经写好的内容抹掉。name_zh 有 UNIQUE 约束，改名撞到别的条目时跳过。
 *
 * @param {object} data 主进程 crawl-material 返回的 data
 * @param {object} [ctx]
 * @param {string} [ctx.currentName] 数据库里当前的中文名
 * @param {Set<string>|string[]} [ctx.takenNames] 已被其它材料占用的 name_zh
 * @param {string} [ctx.imageName] 图片实际落盘文件名（下载成功后传入）
 * @returns {{fields: string[], values: any[], skipped: string[]}}
 */
export function buildMaterialUpdate(data, ctx = {}) {
  const fields = []
  const values = []
  const skipped = []
  const taken = ctx.takenNames instanceof Set ? ctx.takenNames : new Set(ctx.takenNames || [])

  const name = String((data && data.name_zh) || '').trim()
  if (name && name !== String(ctx.currentName || '').trim()) {
    if (taken.has(name)) skipped.push(`name_zh（"${name}" 已被其它材料占用）`)
    else { fields.push('name_zh = ?'); values.push(name) }
  }

  const nameEn = String((data && data.name_en) || '').trim()
  if (nameEn) { fields.push('name_en = ?'); values.push(nameEn) }

  const rarity = clampRarity(data && data.rarity)
  if (rarity != null) { fields.push('rarity = ?'); values.push(rarity) }

  // 说明：主进程字段叫 description，落库列叫 description_zh
  const description = String((data && (data.description_zh ?? data.description)) || '').trim()
  if (description) { fields.push('description_zh = ?'); values.push(description) }

  const source = String((data && data.source) || '').trim()
  if (source) { fields.push('source = ?'); values.push(source) }

  const imageName = String(ctx.imageName || '').trim()
  if (imageName) { fields.push('image = ?'); values.push(imageName) }

  return { fields, values, skipped }
}

/**
 * 把一次材料爬取结果写进数据库（原地更新，不动主键）。
 *
 * @param {(sql: string, params?: any[]) => Promise<any>} query useDb().query
 * @param {object} data 主进程 crawl-material 返回的 data
 * @param {object} opts
 * @param {number|string} opts.materialId 当前打开的材料 ID
 * @param {string} [opts.imageName] 下载后的实际图片文件名
 * @returns {Promise<{materialId: number, updated: boolean, skipped: string[], name: string}>}
 */
export async function saveMaterialData(query, data, opts = {}) {
  if (!data) throw new Error('爬取结果为空')
  const materialId = Number(opts.materialId)
  if (!Number.isInteger(materialId) || materialId <= 0) throw new Error('缺少材料 ID')

  const current = await query('SELECT id, name_zh FROM materials WHERE id = ?', [materialId])
  const row = current && current.data && current.data[0]
  if (!row) throw new Error('该材料已不存在，请刷新背包后重试')

  const currentName = String(row.name_zh || '')
  const nextName = String(data.name_zh || '').trim()
  let takenNames
  if (nextName && nextName !== currentName) {
    const dup = await query('SELECT id FROM materials WHERE name_zh = ? AND id <> ?', [nextName, materialId])
    if (dup && dup.data && dup.data.length > 0) takenNames = new Set([nextName])
  }

  const { fields, values, skipped } = buildMaterialUpdate(data, {
    currentName,
    takenNames,
    imageName: opts.imageName,
  })
  if (fields.length === 0) {
    return { materialId, updated: false, skipped, name: currentName }
  }

  await query(`UPDATE materials SET ${fields.join(', ')} WHERE id = ?`, [...values, materialId])
  return { materialId, updated: true, skipped, name: nextName || currentName }
}
