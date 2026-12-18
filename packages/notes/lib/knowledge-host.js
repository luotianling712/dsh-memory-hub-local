// v2.5.0 统一检索的「取数」层：把记忆库、笔记库、技能文档读成统一的文档对象。
// 纯函数打分在 dsh-memory-hub-core/knowledge；这里只负责读磁盘与轻度清洗，不注册工具。
//
// 数据来源：
//   · 记忆   <memoryRoot>/_user/*.md 与 <memoryRoot>/--*/ *.md（MEMORY.md 索引不计入正文）
//   · 笔记   note-host 的 readVault 记录（title/tags/triggers/content）
//   · 技能   <skillsRoot>/<skill>/SKILL.md 与目录内 .md/.txt/.mdx 参考文档
//
// 读不到的文件/目录静默跳过：某类数据缺失不应让整次检索失败。
import { readdir, readFile, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const SKILL_REF_EXT = /\.(?:md|mdx|txt)$/i
const SKILL_REF_MAX_BYTES = 512 * 1024
const SKILL_REF_MAX_FILES = 400

/** 去掉一层引号。 */
function unquote(value) {
  const text = String(value ?? '').trim()
  if (text.length >= 2 && ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'")))) {
    return text.slice(1, -1)
  }
  return text
}

/** 极简 YAML-ish frontmatter：标量字段 + `- item` 块列表（足够读记忆与 SKILL.md）。 */
export function parseFrontmatter(raw) {
  const text = String(raw ?? '')
  const fields = {}
  let body = text
  if (text.startsWith('---\n') || text.startsWith('---\r\n')) {
    const end = text.indexOf('\n---', 4)
    if (end !== -1) {
      const head = text.slice(text.indexOf('\n') + 1, end)
      body = text.slice(end + 4).replace(/^\r?\n/, '')
      let listKey = null
      for (const line of head.split('\n')) {
        const top = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line.replace(/\r$/, ''))
        if (top) {
          const key = top[1]
          const value = top[2].trim()
          if (value === '') {
            fields[key] = ''
            listKey = key
          } else {
            fields[key] = unquote(value)
            listKey = null
          }
          continue
        }
        if (listKey !== null) {
          const item = /^\s+-\s+(.*)$/.exec(line.replace(/\r$/, ''))
          if (item) {
            if (!Array.isArray(fields[listKey])) fields[listKey] = []
            fields[listKey].push(unquote(item[1]))
          } else if (line.trim() !== '') {
            listKey = null
          }
        }
      }
    }
  }
  return { fields, body }
}

/** 把 `[a, b]` 或块列表统一成字符串数组（关键词上限 24 字与 memory_write 一致）。 */
function keywordList(value) {
  let items = []
  if (Array.isArray(value)) items = value
  else if (typeof value === 'string' && value.trim() !== '') {
    let inner = value.trim()
    if (inner.startsWith('[') && inner.endsWith(']')) inner = inner.slice(1, -1)
    items = inner.split(',').map(unquote)
  }
  const out = []
  for (const item of items) {
    if (typeof item !== 'string') continue
    const clean = item.replace(/\s+/g, ' ').trim()
    if (clean !== '' && !out.includes(clean)) out.push(clean)
  }
  return out
}

function expiredMemory(fields, now) {
  const raw = fields.validUntil ?? fields.expiresAt ?? fields.validAt
  if (raw === undefined || raw === '') return false
  let ms = Number(raw)
  if (!Number.isFinite(ms)) ms = Date.parse(String(raw))
  if (!Number.isFinite(ms)) return false
  if (ms < 1e11) ms *= 1000
  return ms <= now
}

async function listDir(dir) {
  try {
    return await readdir(dir, { withFileTypes: true })
  } catch {
    return []
  }
}

/** cwd 比较口径：Windows 大小写不敏感，去掉末尾分隔符。 */
function normalizeCwd(value) {
  let out = String(value ?? '').trim().replace(/[\\/]+$/, '')
  if (out === '') return ''
  try { out = resolve(out) } catch {}
  return process.platform === 'win32' ? out.toLowerCase() : out
}

/** 项目记忆目录自带 .auto-memory-project.json（cwd）；只认与当前会话 cwd 相同的目录。 */
async function projectDirMatches(dir, cwd) {
  if (typeof cwd !== 'string' || cwd.trim() === '') return false
  let raw
  try { raw = await readFile(join(dir, '.auto-memory-project.json'), 'utf8') } catch { return false }
  try {
    const info = JSON.parse(raw)
    return typeof info?.cwd === 'string' && normalizeCwd(info.cwd) === normalizeCwd(cwd)
  } catch { return false }
}

/**
 * 读取记忆库。默认与 memory_search 同权限口径：user 层在 enableUserScope=false 时剔除，
 * project 层只含当前会话 cwd 对应的目录（其它项目记忆不跨项目泄漏）。
 * 跳过纯索引、被禁用/取代/过期或内部文件。
 */
export async function readMemoryDocs(memoryRoot, now = Date.now(), options = {}) {
  const docs = []
  if (!memoryRoot) return docs
  const { cwd = '', includeUser = true } = options
  for (const dirEntry of await listDir(memoryRoot)) {
    if (!dirEntry.isDirectory()) continue
    const isUser = dirEntry.name === '_user'
    if (!isUser && !dirEntry.name.startsWith('--')) continue
    const dir = join(memoryRoot, dirEntry.name)
    if (isUser) {
      if (includeUser === false) continue
    } else if (!(await projectDirMatches(dir, cwd))) continue
    for (const file of await listDir(dir)) {
      if (!file.isFile() || !file.name.endsWith('.md') || file.name === 'MEMORY.md') continue
      let raw
      try { raw = await readFile(join(dir, file.name), 'utf8') } catch { continue }
      const { fields, body } = parseFrontmatter(raw)
      if (fields.disabled === 'true' || fields.status === 'superseded' || fields.status === 'expired') continue
      if (expiredMemory(fields, now)) continue
      const name = typeof fields.name === 'string' && fields.name !== '' ? fields.name : file.name.slice(0, -3)
      const keywords = keywordList(fields.keywords)
      docs.push({
        kind: 'memory',
        id: name,
        title: (typeof fields.title === 'string' && fields.title !== '') ? fields.title : name,
        ...(typeof fields.description === 'string' && fields.description !== '' ? { summary: fields.description } : {}),
        scope: isUser ? 'user' : 'project',
        ...(typeof fields.type === 'string' && fields.type !== '' ? { type: fields.type } : {}),
        pinned: fields.pinned === 'true',
        ...(keywords.length > 0 ? { triggers: keywords } : {}),
        readWith: 'memory_read',
        body,
      })
    }
  }
  return docs
}

async function walkSkillRefs(dir, rel, out, budget) {
  let entries
  try { entries = await readdir(join(dir, rel || '.'), { withFileTypes: true }) } catch { return }
  for (const entry of entries) {
    if (out.length >= SKILL_REF_MAX_FILES || budget.files <= 0) return
    if (entry.name.startsWith('.')) continue
    const childRel = rel === '' ? entry.name : rel + '/' + entry.name
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue
      await walkSkillRefs(dir, childRel, out, budget)
    } else if (entry.isFile() && childRel !== 'SKILL.md' && SKILL_REF_EXT.test(entry.name)) {
      out.push(childRel)
      budget.files -= 1
    }
  }
}

/** 读取用户 skill 目录：每份 SKILL.md 一个 skill 文档，其余 md/txt 参考文档各一个 skill_reference。 */
export async function readSkillDocs(skillsRoot) {
  const docs = []
  if (!skillsRoot) return docs
  for (const dirEntry of await listDir(skillsRoot)) {
    if (!dirEntry.isDirectory() || dirEntry.name.startsWith('.')) continue
    const dir = join(skillsRoot, dirEntry.name)
    let raw
    try { raw = await readFile(join(dir, 'SKILL.md'), 'utf8') } catch { continue }
    const main = parseFrontmatter(raw)
    const fields = main.fields
    docs.push({
      kind: 'skill',
      id: dirEntry.name,
      title: (typeof fields.name === 'string' && fields.name !== '') ? fields.name : dirEntry.name,
      ...(typeof fields.description === 'string' && fields.description !== '' ? { summary: fields.description } : {}),
      skill: dirEntry.name,
      path: join(dir, 'SKILL.md'),
      readWith: 'skill',
      body: (typeof fields.whenToUse === 'string' && fields.whenToUse !== '' ? fields.whenToUse + '\n' : '') + main.body,
    })
    const files = []
    await walkSkillRefs(dir, '', files, { files: SKILL_REF_MAX_FILES })
    for (const rel of files) {
      if (files.length > SKILL_REF_MAX_FILES) break
      const path = join(dir, ...rel.split('/'))
      try {
        const info = await stat(path)
        if (!info.isFile() || info.size > SKILL_REF_MAX_BYTES || info.size === 0) continue
        const content = await readFile(path, 'utf8')
        const doc = parseFrontmatter(content)
        docs.push({
          kind: 'skill_reference',
          id: dirEntry.name + '/' + rel,
          title: dirEntry.name + ' · ' + rel,
          skill: dirEntry.name,
          reference: rel,
          path,
          readWith: 'read',
          body: doc.body,
        })
      } catch {}
    }
  }
  return docs
}

function noteSummary(content) {
  return String(content ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*`|_~\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140)
}

/** 汇总三类来源为统一文档数组。 */
export async function collectKnowledgeDocs({ notes = [], memoryRoot = '', skillsRoot = '', now = Date.now(), cwd = '', includeUser = true } = {}) {
  const noteDocs = []
  const seen = new Set()
  for (const note of Array.isArray(notes) ? notes : []) {
    if (!note || typeof note.id !== 'string' || seen.has(note.id)) continue
    seen.add(note.id)
    const triggers = Array.isArray(note.triggers) ? note.triggers.filter((item) => typeof item === 'string' && item.trim() !== '') : []
    const tags = Array.isArray(note.tags) ? note.tags.filter((item) => typeof item === 'string' && item.trim() !== '') : []
    const summary = noteSummary(note.content)
    noteDocs.push({
      kind: 'note',
      id: note.id,
      title: note.title || note.id,
      ...(summary !== '' ? { summary } : {}),
      ...(tags.length > 0 ? { tags } : {}),
      ...(triggers.length > 0 ? { triggers } : {}),
      pinned: note.pinned === true,
      ...(typeof note.updated === 'string' && note.updated !== '' ? { updated: note.updated } : {}),
      readWith: 'note_read',
      body: note.content,
    })
  }
  const memoryDocs = await readMemoryDocs(memoryRoot, now, { cwd, includeUser })
  const skillDocs = await readSkillDocs(skillsRoot)
  return [...memoryDocs, ...noteDocs, ...skillDocs]
}
