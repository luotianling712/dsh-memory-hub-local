// 记忆自动下沉：索引注入条目/字节达阈值时，把「确认是过去式」的记忆
// 软静音（disabled:true，不进每轮注入）并把正文归档为笔记，记忆正文改留指针。
// 安全边界：只沉 feedback/user 之外的、零引用、≥14 天、名字或描述含记录/事件/交付类词，
// 且不是「当前/活跃」项目的条目；无候选就只报告，不硬沉。
// 每次写入前快照到 storages/dsh-auto-sink/snapshots，台账 ledger.jsonl，支持回滚。
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, copyFileSync, appendFileSync } from 'node:fs'
import { join, basename, dirname } from 'node:path'
import { LIMITS } from './hub-health-limits.js'

// 门限单源：注入条数取记忆体检的 LIMITS（软上限 160）。此处禁止再写数字，
// 2027-01-02 实证：这里曾硬编码 130，130→160 调整后未同步，下沉会提前触发。
const THRESHOLD_COUNT = LIMITS.injectedCount
const BYTES_RATIO = 0.9
const MAX_BYTES = LIMITS.indexBytes

function readText(p) { try { return readFileSync(p, 'utf8') } catch { return '' } }

function parseFront(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/)
  if (!m) return { fm: {}, body: text }
  const fm = {}
  for (const line of m[1].split(/\r?\n/)) {
    const i = line.indexOf(':')
    if (i < 0) continue
    fm[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^["']|["']$/g, '')
  }
  return { fm, body: text.slice(m[0].length) }
}

function frontLines(fm) {
  return Object.entries(fm).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}: ${v}`)
}

function scopes(memoryRoot) {
  if (!existsSync(memoryRoot)) return []
  return readdirSync(memoryRoot)
    .filter((d) => d === '_user' || d.startsWith('--'))
    .map((d) => ({ dir: join(memoryRoot, d), name: d }))
    .filter((s) => existsSync(join(s.dir, 'MEMORY.md')))
}

function indexRows(scope) {
  const raw = readText(join(scope.dir, 'MEMORY.md'))
  const rows = []
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^- \[(.+?)\]\((.+?\.md)\)\s*(.*)$/)
    if (m) rows.push({ line, file: m[2], pinned: m[3].includes('📌'), desc: m[3].replace('📌', '').replace(/^[—-]\s*/, '').trim() })
  }
  return { raw, rows }
}

function liveCountAndBytes(memoryRoot) {
  let count = 0
  let bytes = 0
  for (const s of scopes(memoryRoot)) {
    const { raw, rows } = indexRows(s)
    bytes += Buffer.byteLength(raw, 'utf8')
    for (const row of rows) {
      const md = parseFront(readText(join(s.dir, row.file)))
      if (md.fm.disabled === 'true') continue
      count += 1
    }
  }
  return { count, bytes }
}

function candidates(scope) {
  const { rows } = indexRows(scope)
  const SAFE = /(state|record|report|plan|event|legacy|archive|history|复盘|记录|历史|旧|退役|交付|快照|发布)/i
  const ACTIVE = /(当前|active|进行中|本周|待办|活跃)/i
  const out = []
  for (const row of rows) {
    if (row.pinned) continue
    const file = join(scope.dir, row.file)
    if (!existsSync(file)) continue
    const { fm, body } = parseFront(readText(file))
    if (fm.disabled === 'true' || fm.type === 'feedback' || fm.type === 'user') continue
    if (body.trimStart().startsWith('已下沉')) continue
    const updated = Number(fm.updated || fm.created || 0)
    const reads = Number(fm.reads || 0)
    const ageDays = updated ? (Date.now() - updated) / 86400000 : 999
    if (reads > 0 || ageDays < 14) continue
    const hay = `${row.file} ${row.desc}`
    if (!SAFE.test(hay) || ACTIVE.test(row.desc)) continue
    out.push({ scope: scope.name, file: row.file, path: file, name: fm.name || basename(row.file, '.md'), desc: row.desc, fm, body, ageDays, bytes: Buffer.byteLength(body, 'utf8') })
  }
  out.sort((a, b) => (b.ageDays - a.ageDays) || (b.bytes - a.bytes))
  return out
}

export function planSink({ memoryRoot, threshold = THRESHOLD_COUNT, maxBytes = MAX_BYTES, limit = 10 } = {}) {
  const { count, bytes } = liveCountAndBytes(memoryRoot)
  const budget = Math.max(1024, maxBytes - 1200)
  const needCount = Math.max(0, count - threshold)
  const needBytes = Math.max(0, bytes - budget * BYTES_RATIO)
  if (needCount <= 0 && needBytes <= 0) return { needed: false, count, bytes, needCount, needBytes, take: [] }
  const list = []
  for (const s of scopes(memoryRoot)) for (const c of candidates(s)) list.push(c)
  list.sort((a, b) => (b.ageDays - a.ageDays) || (b.bytes - a.bytes))
  return { needed: true, count, bytes, needCount, needBytes, take: list.slice(0, limit) }
}

export function runAutoSink({ memoryRoot, noteRoot, threshold = THRESHOLD_COUNT, maxBytes = MAX_BYTES, limit = 10, apply = true } = {}) {
  const p = planSink({ memoryRoot, threshold, maxBytes, limit })
  if (!p.needed) return { status: 'ok', message: '未达阈值', count: p.count, bytes: p.bytes }
  // 超阈值但没有满足安全条件的候选：只报告，不硬沉、不建空快照。
  if (p.take.length === 0) return { status: 'no-candidate', message: '已超阈值，但没有可安全下沉的条目', count: p.count, bytes: p.bytes, needCount: p.needCount, needBytes: p.needBytes }
  if (!apply) return { status: 'dry-run', ...p }
  const snapDir = join(memoryRoot, '..', 'storages', 'dsh-auto-sink', 'snapshots', new Date().toISOString().replace(/[:.]/g, ''))
  mkdirSync(snapDir, { recursive: true })
  for (const s of scopes(memoryRoot)) {
    const f = join(s.dir, 'MEMORY.md')
    if (existsSync(f)) copyFileSync(f, join(snapDir, `${s.name}-MEMORY.md`))
  }
  const done = []
  for (const c of p.take) {
    try {
      mkdirSync(join(snapDir, c.scope), { recursive: true })
      copyFileSync(c.path, join(snapDir, c.scope, c.file))
      const np = join(noteRoot, '记忆下沉', c.scope, `${c.name}.md`)
      mkdirSync(dirname(np), { recursive: true })
      const triggers = c.fm.keywords ? `[${c.fm.keywords}]` : '[]'
      writeFileSync(np, ['---', `title: ${c.name}（由记忆下沉）`, `tags: [下沉记忆, ${c.fm.type || 'project'}]`, `triggers: ${triggers}`, `source_memory: ${c.scope}/${c.name}`, '---', '', c.body.trimEnd(), ''].join('\n'), 'utf8')
      const pointer = [`已下沉为笔记：${np}`, `摘要：${c.desc}`, '需要时用 knowledge_search 检索该笔记；本条记忆仅留指针，不再进每轮注入。'].join('\n')
      writeFileSync(c.path, ['---', ...frontLines({ ...c.fm, disabled: 'true', updated: String(Date.now()) }), '---', '', pointer, ''].join('\n'), 'utf8')
      done.push({ name: c.name, note: np })
    } catch (e) {
      done.push({ name: c.name, error: String(e?.message ?? e) })
    }
  }
  appendFileSync(join(snapDir, 'ledger.jsonl'), JSON.stringify({ at: Date.now(), done }) + '\n')
  const after = liveCountAndBytes(memoryRoot)
  return { status: 'applied', snapshot: snapDir, done, after }
}
