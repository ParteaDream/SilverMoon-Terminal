// ── AI 助手：API 消息构建与工具定义（独立模块便于测试）──

const MAX_HISTORY = 30

// ── 工具定义：数据库只读查询 ──
export const DB_TOOL = {
  type: 'function',
  function: {
    name: 'query_database',
    description: '对本地数据库执行只读 SQL 查询（仅允许 SELECT / WITH / PRAGMA / EXPLAIN）。数据库包含角色、武器、圣遗物、材料、元素反应、游戏机制、祈愿记录、世界树、实战分析局、北陆图书馆、地图、备忘录、收支记录等表，用户修改过的数据已自动合并。单次查询最多返回 500 行；超长单元格（如 character_talents.skill_table 等 JSON 字段）默认截断为 500 字符，需要完整内容时通过 max_cell_chars 申请更大的单格上限（最大 20000）。不熟悉表结构时，先调用 search_database_schema / describe_database_table，不要凭表名猜。',
    parameters: {
      type: 'object',
      properties: {
        sql: { type: 'string', description: '只读 SQL 语句，例如：SELECT name_zh, rarity FROM characters LIMIT 10' },
        explain: { type: 'string', description: '用一句话说明这次查询的目的（显示给用户看）' },
        max_cell_chars: { type: 'integer', description: '可选。单格内容最大字符数，默认 500，最大 20000。读取 skill_table 等长 JSON 字段时建议设为 5000~20000，避免数据被截断。' },
      },
      required: ['sql'],
    },
  },
}

// ── 工具定义：本地 schema 导航（不需要写 SQL）──
export const SEARCH_SCHEMA_TOOL = {
  type: 'function',
  function: {
    name: 'search_database_schema',
    description: '按自然语言任务搜索本地数据库的表。返回每张候选表的用途、关键列、外键关联、行数与示例 SQL。收到任何数据问题都应先用它定位表，尤其是角色、武器、圣遗物、材料、祈愿、世界树、实战分析局、北陆图书馆、地图等跨模块问题。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '任务关键词或一句话，例如：角色的天赋倍率 / 某个套装的两件套效果 / 世界树配装方案 / 最近抽卡记录' },
        limit: { type: 'integer', description: '可选，返回表数量，默认 8，最大 20。' },
      },
      required: ['query'],
    },
  },
}

export const DESCRIBE_TABLE_TOOL = {
  type: 'function',
  function: {
    name: 'describe_database_table',
    description: '查看一张表的实时结构：完整列（类型 / 主键 / 默认值）、外键、索引、基础库与 user.db 行数、建表 SQL、最多 2 行样例。写 SQL 前用它确认 JSON 字段与关联列；比 PRAGMA 更完整。',
    parameters: {
      type: 'object',
      properties: {
        table: { type: 'string', description: '表名，例如 character_talents' },
      },
      required: ['table'],
    },
  },
}

export const GET_GUIDE_TOOL = {
  type: 'function',
  function: {
    name: 'get_database_guide',
    description: '读取本地数据库导览全文，或按领域取一节（角色与养成 / 武器 / 圣遗物与实战 / 材料 / 食物 / 书籍 / 祈愿 / 挑战与版本 / 世界与机制 / 地图 / 世界树 / 提瓦特实战分析局 / 北陆图书馆 / 养成计算器 / 其他本地数据 / 数据库底层）。导览包含领域路由、表目录、常用查询配方与注意事项。',
    parameters: {
      type: 'object',
      properties: {
        section: { type: 'string', description: '可选领域名；留空返回全文。' },
      },
    },
  },
}

const QUEST_DB_TOOL = {
  type: 'function',
  function: {
    name: 'query_quest_database',
    description: '查询「旅记」的独立正文库 quest.db（只读 SELECT / WITH / PRAGMA）。原神任务剧情、完整台词、章节正文只存在这里，主数据库 query_database 查不到，也不能与主库 JOIN。表：quest_chapters / quests / quest_steps / quest_meta。台词在 quest_steps.lines_json（JSON 数组：role / text / black / alt / kind），step_key 形如 chapterId:questId:index；quest_steps 常配合 quests 的 title 过滤。目录与章节统计在基准库 quest_catalog（用 query_database）。',
    parameters: {
      type: 'object',
      properties: {
        sql: { type: 'string', description: '针对 quest.db 的只读 SQL，例如：SELECT q.title, s.title FROM quests q JOIN quest_steps s ON s.quest_id=q.id LIMIT 10' },
        explain: { type: 'string', description: '用一句话说明这次查询的目的（显示给用户看）' },
        max_cell_chars: { type: 'number', description: '可选：单格最大字符数，读 lines_json 时建议 5000–20000' },
      },
      required: ['sql'],
    },
  },
}

// ── 工具定义：世界观认知层（预整理的主张 + 原文引文 + 置信度）──
export const SEARCH_LORE_TOOL = {
  type: 'function',
  function: {
    name: 'search_lore_index',
    description: '检索本地「世界观认知层」。它把本地文本（日月全事、旅记任务一手台词等）里容易分散、互相矛盾的世界观、考据、剧情因果、人物身份、专有名词整理成「主张 + 原文引文 + 来源 + 置信度」条目。旅记来源会带 stepKey、说话人与「角色台词 / 旁白 / 任务描述」区分；角色台词不能直接当成客观事实。适合回答设定、考据、剧情分析类问题；只返回目录级结果，需要细节再调用 read_lore_dossier。认知层不是官方设定集，也不是完整数据库：未命中时明确说「认知层暂未覆盖」，再查数据库或原文。回答必须保留原文直述 / 合理推断 / 原文存疑 / 文本冲突的区分，不得把存疑或冲突写成确定结论。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '自然语言问题或关键词，例如：三月女神和葬火之战的关系 / 神之心是什么 / 坎瑞亚建立时间' },
        category: { type: 'string', enum: ['cosmology', 'history', 'nations', 'factions', 'characters', 'concepts'], description: '可选。限定条目分类：cosmology 世界底层 / history 历史事件 / nations 国家与文明 / factions 组织与势力 / characters 人物 / concepts 概念与装置。' },
        limit: { type: 'integer', description: '可选，返回条目数，默认 6，最大 8。' },
      },
      required: ['query'],
    },
  },
}

export const READ_LORE_TOOL = {
  type: 'function',
  function: {
    name: 'read_lore_dossier',
    description: '读取一个认知层条目的完整证据链：每条主张都带原文引文、来源（日月全事 section_key / 旅记 stepKey）、置信度（原文直述 / 多源一致 / 合理推断 / 原文存疑 / 文本冲突）与备注，另有未决问题与相关条目。用于世界观、考据、剧情分析。引用时保留置信度与来源；关键结论仍应回原文核对，不得把推断或存疑内容升级成确定结论。',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '条目 id，例如 descenders / heavenly-principles / funeral-fire' },
      },
      required: ['id'],
    },
  },
}

export const AI_DB_TOOLS = [SEARCH_LORE_TOOL, READ_LORE_TOOL, DB_TOOL, SEARCH_SCHEMA_TOOL, DESCRIBE_TABLE_TOOL, GET_GUIDE_TOOL, QUEST_DB_TOOL]
// 快速模式：保留定位 + 确认结构的工具，去掉完整导览，减少上下文与轮次
export const QUICK_DB_TOOLS = [SEARCH_LORE_TOOL, READ_LORE_TOOL, DB_TOOL, SEARCH_SCHEMA_TOOL, DESCRIBE_TABLE_TOOL, QUEST_DB_TOOL]

/**
 * 组装发给 LLM 的消息（含系统提示词 + 表结构 + 历史 + 工具调用链）。
 * convMessages 可包含带 toolCalls/toolResults 的 assistant 消息，
 * 它们会被展开为 assistant(tool_calls) + tool 结果消息，保证多轮工具查询的上下文完整。
 */
function isToolCallAssistant(m) {
  if (!m || m.role !== 'assistant') return false
  const tc = m.tool_calls || m.toolCalls
  return Array.isArray(tc) && tc.length > 0
}

/**
 * 组装发给 LLM 的消息（含系统提示词 + 表结构 + 历史 + 工具调用链）。
 * convMessages 可包含带 toolCalls/toolResults 的 assistant 消息，
 * 它们会被展开为 assistant(tool_calls) + tool 结果消息，保证多轮工具查询的上下文完整。
 * 截断时保证 tool 消息与其 assistant(tool_calls) 配对不被拆散，孤儿 tool 会被过滤。
 */
export function buildApiMessages(convMessages, userText, systemPrompt, schema, defaultSystemPrompt, guideBrief = '') {
  const guideBlock = guideBrief ? '\n\n' + guideBrief : ''
  const schemaBlock = schema
    ? '\n\n数据库表结构（只读查询可用，用户修改自动合并）：\n' + schema
    : ''
  const msgs = [{ role: 'system', content: (systemPrompt || defaultSystemPrompt || '') + guideBlock + schemaBlock }]

  // 数量截断：最多保留最近 MAX_HISTORY 条；若起点是 tool 消息，向前扩展包含其配对的 assistant(tool_calls)
  const arr = Array.isArray(convMessages) ? convMessages : []
  let start = Math.max(0, arr.length - MAX_HISTORY)
  if (start < arr.length && arr[start] && arr[start].role === 'tool') {
    let j = start - 1
    while (j >= 0 && !isToolCallAssistant(arr[j])) j--
    if (j >= 0) start = j
  }
  const history = arr.slice(start)

  let lastWasToolCallAssistant = false
  for (const m of history) {
    if (!m || typeof m !== 'object') continue
    if (m.role === 'user') {
      msgs.push({ role: 'user', content: m.content })
      lastWasToolCallAssistant = false
    } else if (m.role === 'assistant') {
      // 配对完整性：toolResults 必须覆盖每个 tool_call_id，否则降级为普通 assistant 消息，
      // 避免发送带 tool_calls 却缺少 tool 响应导致 API 400
      const resultsOk = Array.isArray(m.toolResults) && m.toolCalls.every(tc =>
        m.toolResults.some(tr => tr && tr.tool_call_id === tc.id)
      )
      if (isToolCallAssistant(m) && resultsOk) {
        msgs.push({
          role: 'assistant',
          content: m.content || null,
          tool_calls: m.toolCalls.map(tc => ({ id: tc.id, type: 'function', function: { name: tc.name, arguments: tc.arguments } })),
        })
        lastWasToolCallAssistant = true
        for (const tr of m.toolResults) {
          msgs.push({ role: 'tool', tool_call_id: tr.tool_call_id, content: tr.content })
        }
      } else {
        msgs.push({ role: 'assistant', content: m.content })
        lastWasToolCallAssistant = false
      }
    } else if (m.role === 'tool') {
      // 孤儿 tool（前面没有 assistant(tool_calls)）：丢弃，避免 API 400
      if (!lastWasToolCallAssistant) continue
      msgs.push({ role: 'tool', tool_call_id: m.tool_call_id, content: m.content })
    }
  }
  if (userText) msgs.push({ role: 'user', content: userText })
  return msgs
}
