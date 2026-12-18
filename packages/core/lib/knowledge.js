// dsh-memory-hub-core/knowledge — v2.5.0 统一知识检索的纯函数层（零依赖）。
//
// 输入是一组已由宿主读取好的文档：{ kind, id, title, summary, tags, triggers, body, ...meta }。
// 这里只做分词、BM25 打分、精确别名/标题加权和片段截取，不碰磁盘，方便单测。
//
// 设计取舍（见 REVIEW-20261218）：
//   · 先做词法检索：中文按二元组（bigram），英文/标识符按小写词切分（camelCase 再拆），
//     不引入向量或外部索引，规模在几十~几百篇时足够；
//   · frontmatter triggers / keywords / tags / title 作为「别名」加权，查询与别名互为子串时额外加分，
//     这样「clash-proxy 技能加载失败」这类描述性问法能直接命中带该 trigger 的笔记；
//   · 没有命中任何词项的文档不返回；结果附带可直接调用的读取提示（readWith）。

/** 所有受支持的文档类型。 */
export const KNOWLEDGE_KINDS = Object.freeze(['memory', 'note', 'skill', 'skill_reference'])

/** 字段权重：triggers（人工别名）> title > tags ≈ summary > body。 */
export const KNOWLEDGE_FIELD_WEIGHTS = Object.freeze({ title: 3, triggers: 4, tags: 2, summary: 2, body: 1 })

/** BM25 参数（文档都很短，b 取 0.6 避免长开发日志被过度惩罚）。 */
const BM25_K1 = 1.2
const BM25_B = 0.6

/** 精确别名命中加分；命中描述性问句里包含的别名加次一级。 */
const BOOST = Object.freeze({ aliasExact: 12, aliasPart: 5, title: 3, titlePart: 3, tag: 2, summary: 1.5 })

const HAN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/

/** 小写并压缩空白，用于短语/别名比较。 */
export function normalizePhrase(value) {
  return String(value ?? '').toLowerCase().replace(/\s+/g, ' ').trim()
}

/**
 * 词项拆分。
 *   - 英文/数字：先按 camelCase 拆词，再按小写字母数字段切分（knowledge_search → knowledge, search）；
 *     长度 < 2 的拉丁词项丢弃（中文单字保留）；
 *   - 中文：连续汉字段长度 ≥ 2 时输出相邻二元组，单字段输出该字本身。
 */
export function tokenize(value) {
  const raw = String(value ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
  const out = []
  for (const match of raw.matchAll(/[a-z0-9]+|[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+/g)) {
    const run = match[0]
    if (HAN.test(run[0])) {
      if (run.length === 1) out.push(run)
      else for (let i = 0; i + 1 < run.length; i += 1) out.push(run.slice(i, i + 2))
    } else if (run.length >= 2) {
      out.push(run)
    }
  }
  return out
}

function asStringList(value) {
  if (!Array.isArray(value)) return []
  return value.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean)
}

function termFrequency(text) {
  const tf = new Map()
  for (const token of tokenize(text)) tf.set(token, (tf.get(token) ?? 0) + 1)
  return tf
}

/** 为单篇文档建带字段权重的词频表与加权长度。 */
function analyzeDoc(doc) {
  const tf = new Map()
  let length = 0
  const add = (text, weight) => {
    for (const [token, count] of termFrequency(text)) {
      tf.set(token, (tf.get(token) ?? 0) + count * weight)
      length += count * weight
    }
  }
  add(doc.title, KNOWLEDGE_FIELD_WEIGHTS.title)
  add(asStringList(doc.triggers).join(' '), KNOWLEDGE_FIELD_WEIGHTS.triggers)
  add(asStringList(doc.tags).join(' '), KNOWLEDGE_FIELD_WEIGHTS.tags)
  add(doc.summary, KNOWLEDGE_FIELD_WEIGHTS.summary)
  add(doc.body, KNOWLEDGE_FIELD_WEIGHTS.body)
  return { tf, length }
}

function plainText(value) {
  return String(value ?? '')
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/[`~]/g, ' '))
    .replace(/!\[[^\]]*\]\([^\n)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^\n)]*\)/g, '$1')
    .replace(/[#>*`|_~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * 截取命中词附近的片段（不修改原文）。优先整句查询，其次查询词项，最后文档开头。
 * @param {string} text
 * @param {string} query
 * @param {number} [max=160]
 */
export function makeSnippet(text, query, max = 160) {
  const plain = plainText(text)
  if (plain === '') return ''
  const lowered = plain.toLowerCase()
  const candidates = [normalizePhrase(query), ...tokenize(query)].filter((term) => term.length >= 2)
  let at = -1
  for (const term of candidates) {
    const index = lowered.indexOf(term)
    if (index >= 0 && (at < 0 || index < at)) at = index
  }
  const start = at <= 0 ? 0 : Math.max(0, at - Math.min(48, Math.floor(max / 3)))
  const end = Math.min(plain.length, start + max)
  const body = plain.slice(start, end).trim()
  return (start > 0 ? '…' : '') + body + (end < plain.length ? '…' : '')
}

function includesAlias(haystack, needle) {
  return needle.length >= 2 && haystack.includes(needle)
}

function boostFor(doc, query) {
  const q = query
  const title = normalizePhrase(doc.title)
  const summary = normalizePhrase(doc.summary)
  const triggers = asStringList(doc.triggers).map(normalizePhrase).filter(Boolean)
  const tags = asStringList(doc.tags).map(normalizePhrase).filter(Boolean)
  const id = normalizePhrase(doc.id)
  let boost = 0
  const aliases = [...new Set([...triggers, ...tags, id, title].filter(Boolean))]
  if (aliases.includes(q)) boost += BOOST.aliasExact
  else {
    for (const alias of aliases) {
      if (includesAlias(alias, q) || includesAlias(q, alias)) boost += BOOST.aliasPart
    }
  }
  if (title.length >= 2 && !aliases.includes(q)) {
    if (includesAlias(title, q) || includesAlias(q, title)) boost += BOOST.titlePart
  }
  if (summary.length >= 2 && (includesAlias(summary, q) || includesAlias(q, summary))) boost += BOOST.summary
  return boost
}

/**
 * 统一检索入口。
 * @param {Array<object>} docs 文档数组（每项至少 kind/id/title/body；可选 summary/tags/triggers 及其他元数据）。
 * @param {string} query 查询串。
 * @param {{ limit?: number, kinds?: string[]|string, maxSnippet?: number }} [options]
 * @returns {Array<object>} 命中的文档副本（去掉 body，加入 score 与 snippet），按分数降序。
 */
export function searchKnowledge(docs, query, options = {}) {
  const q = normalizePhrase(query)
  if (q === '') return []
  const queryTerms = [...new Set(tokenize(query))]
  if (queryTerms.length === 0) return []
  const limitRaw = Number.isFinite(options.limit) ? Math.floor(options.limit) : 8
  const limit = Math.max(1, Math.min(50, limitRaw))
  const maxSnippet = Number.isFinite(options.maxSnippet) ? Math.max(40, Math.min(600, Math.floor(options.maxSnippet))) : 160
  let allowedKinds = null
  if (Array.isArray(options.kinds) && options.kinds.length > 0) allowedKinds = new Set(options.kinds)
  else if (typeof options.kinds === 'string' && options.kinds !== '' && options.kinds !== 'all') allowedKinds = new Set([options.kinds])

  const pool = (Array.isArray(docs) ? docs : []).filter((doc) => doc && typeof doc === 'object'
    && typeof doc.kind === 'string' && typeof doc.id === 'string'
    && (allowedKinds === null || allowedKinds.has(doc.kind)))
  if (pool.length === 0) return []

  const analyzed = pool.map((doc) => ({ doc, ...analyzeDoc(doc) }))
  const total = analyzed.length
  const avgLength = analyzed.reduce((sum, item) => sum + item.length, 0) / total || 1
  const df = new Map()
  for (const item of analyzed) {
    for (const term of new Set(item.tf.keys())) df.set(term, (df.get(term) ?? 0) + 1)
  }

  const hits = []
  for (const item of analyzed) {
    let score = 0
    for (const term of queryTerms) {
      const tf = item.tf.get(term) ?? 0
      if (tf === 0) continue
      const n = df.get(term) ?? 0
      const idf = Math.log(1 + (total - n + 0.5) / (n + 0.5))
      score += idf * (tf * (BM25_K1 + 1)) / (tf + BM25_K1 * (1 - BM25_B + BM25_B * (item.length / avgLength)))
    }
    if (score <= 0) continue
    score += boostFor(item.doc, q)
    const { body, ...meta } = item.doc
    hits.push({
      ...meta,
      score: Math.round(score * 1000) / 1000,
      snippet: makeSnippet(body, query, maxSnippet),
    })
  }
  const kindOrder = { memory: 0, note: 1, skill: 2, skill_reference: 3 }
  hits.sort((a, b) => b.score - a.score
    || (kindOrder[a.kind] ?? 9) - (kindOrder[b.kind] ?? 9)
    || String(a.title ?? '').localeCompare(String(b.title ?? ''))
    || String(a.id).localeCompare(String(b.id)))
  return hits.slice(0, limit)
}
