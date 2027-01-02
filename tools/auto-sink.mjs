// auto-sink：记忆索引到阈值后自动下沉。
// 下沉 = 记忆文件置 disabled:true（软静音，索引行保留但不进每轮注入）
//      + 正文改为指向笔记的指针
//      + 正文全文归档为笔记（零注入，可 knowledge_search 检索）
// 默认 dry-run；--apply 才写入。写前快照，台账留痕，支持 --rollback。
// 用法：
//   node tools/auto-sink.mjs --dry-run [--max 10] [--threshold 160]   （默认 = LIMITS.injectedCount）
//   node tools/auto-sink.mjs --apply [--max 10]
//   node tools/auto-sink.mjs --rollback <snapshotDir>
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, copyFileSync, appendFileSync } from 'node:fs'
import { join, basename, dirname } from 'node:path'
import { homedir } from 'node:os'
import { LIMITS } from '../packages/core/lib/hub-health-limits.js'

const HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const MEM = join(HOME, 'memory')
const STORE = join(HOME, 'storages', 'dsh-auto-sink')
const LEDGER = join(STORE, 'ledger.jsonl')
const SNAP = join(STORE, 'snapshots')
const NOTE_ROOT = process.env.DSH_SINK_NOTE_ROOT || 'F:\\deepseek-work\\notes'
const NOTE_SUB = '记忆下沉'
const THRESHOLD_COUNT = LIMITS.injectedCount   // 门限单源：软上限，不再硬编码
const BYTES_RATIO = 0.9          // 索引字节到 maxBytes 的 90% 触发
const MAX_BYTES_DEFAULT = LIMITS.indexBytes

const argv = process.argv.slice(2)
const APPLY = argv.includes('--apply')
const LIMIT = Number(argv[argv.indexOf('--max') + 1]) || 10
const ROLLBACK = argv.includes('--rollback') ? argv[argv.indexOf('--rollback') + 1] : ''
const THRESH = Number(argv[argv.indexOf('--threshold') + 1]) || THRESHOLD_COUNT

function readText(p) { try { return readFileSync(p, 'utf8') } catch { return '' } }

function parseFront(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/)
  if (!m) return { fm: {}, body: text }
  const fm = {}
  for (const line of m[1].split(/\r?\n/)) {
    const i = line.indexOf(':')
    if (i < 0) continue
    const k = line.slice(0, i).trim()
    let v = line.slice(i + 1).trim()
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
    fm[k] = v
  }
  return { fm, body: text.slice(m[0].length) }
}

function frontLines(fm) {
  return Object.entries(fm).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}: ${v}`)
}

function scopes() {
  if (!existsSync(MEM)) return []
  return readdirSync(MEM)
    .filter((d) => d === '_user' || d.startsWith('--'))
    .map((d) => ({ dir: join(MEM, d), name: d, user: d === '_user' }))
    .filter((s) => existsSync(join(s.dir, 'MEMORY.md')))
}

function indexRows(scope) {
  const raw = readText(join(scope.dir, 'MEMORY.md'))
  const rows = []
  for (const line of raw.split(/\r?\n/)) {
    // 索引行有两种：带描述「- [title](f.md) 📌 — desc」与无描述「- [title](f.md)」
    const m = line.match(/^- \[(.+?)\]\((.+?\.md)\)\s*(.*)$/)
    if (m) rows.push({ line, file: m[2], pinned: m[3].includes('📌'), desc: m[3].replace('📌', '').replace(/^[—-]\s*/, '').trim() })
  }
  return { raw, rows }
}

function liveCountAndBytes() {
  let count = 0
  let bytes = 0
  for (const s of scopes()) {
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

function candidates(s) {
  const { rows } = indexRows(s)
  const SAFE = /(state|record|report|plan|event|legacy|archive|history|复盘|记录|历史|旧|退役|交付|快照|发布)/i
  const ACTIVE = /(当前|active|进行中|本周|待办|活跃)/i
  const out = []
  for (const row of rows) {
    if (row.pinned) continue
    const file = join(s.dir, row.file)
    if (!existsSync(file)) continue
    const { fm, body } = parseFront(readText(file))
    if (fm.disabled === 'true') continue
    if (fm.type === 'feedback' || fm.type === 'user') continue
    if (body.trimStart().startsWith('已下沉')) continue
    const updated = Number(fm.updated || fm.created || 0)
    const reads = Number(fm.reads || 0)
    const ageDays = updated ? (Date.now() - updated) / 86400000 : 999
    // 只沉「可确认是过去式」的条目：零引用、至少 14 天、名字或描述含记录/事件/交付类词，且不是活跃项目。
    if (reads > 0 || ageDays < 14) continue
    const hay = `${row.file} ${row.desc}`
    if (!SAFE.test(hay) || ACTIVE.test(row.desc)) continue
    out.push({ scope: s.name, file: row.file, path: file, name: fm.name || basename(row.file, '.md'), desc: row.desc, fm, body, ageDays, reads, bytes: Buffer.byteLength(body, 'utf8') })
  }
  out.sort((a, b) => (b.ageDays - a.ageDays) || (b.bytes - a.bytes))
  return out
}

function plan() {
  const { count, bytes } = liveCountAndBytes()
  const budget = MAX_BYTES_DEFAULT - 1200 // 近似 policy 文本开销
  const needCount = Math.max(0, count - THRESH)
  const needBytes = Math.max(0, bytes - budget * BYTES_RATIO)
  if (needCount > 0 || needBytes > 0) {
    const list = []
    for (const s of scopes()) for (const c of candidates(s)) list.push(c)
    list.sort((a, b) => (b.ageDays - a.ageDays) || (b.bytes - a.bytes))
    return { needed: true, count, bytes, budget, needCount, needBytes, take: list.slice(0, LIMIT) }
  }
  return { needed: false, count, bytes, budget, needCount, needBytes, take: [] }
}

function notePath(c) {
  return join(NOTE_ROOT, NOTE_SUB, c.scope, `${c.name}.md`)
}

function sinkOne(c, snapDir) {
  mkdirSync(join(snapDir, c.scope), { recursive: true })
  copyFileSync(c.path, join(snapDir, c.scope, c.file))
  const np = notePath(c)
  mkdirSync(dirname(np), { recursive: true })
  const triggers = c.fm.keywords ? `[${c.fm.keywords}]` : '[]'
  const note = [
    '---',
    `title: ${c.name}（由记忆下沉）`,
    `tags: [下沉记忆, ${c.fm.type || 'project'}]`,
    `triggers: ${triggers}`,
    `source_memory: ${c.scope}/${c.name}`,
    '---',
    '',
    c.body.trimEnd(),
    '',
  ].join('\n')
  writeFileSync(np, note, 'utf8')
  const pointer = [
    `已下沉为笔记：${np}`,
    `摘要：${c.desc}`,
    '需要时用 knowledge_search 检索该笔记；本条记忆仅留指针，不再进每轮注入。',
  ].join('\n')
  const fmOut = { ...c.fm, disabled: 'true', updated: String(Date.now()) }
  writeFileSync(c.path, ['---', ...frontLines(fmOut), '---', '', pointer, ''].join('\n'), 'utf8')
  appendFileSync(join(snapDir, 'ledger.jsonl'), JSON.stringify({ at: Date.now(), scope: c.scope, name: c.name, file: c.file, note: np, bytes: c.bytes }) + '\n')
  return { np }
}

function rollback(dir) {
  if (!existsSync(dir)) throw new Error('快照目录不存在：' + dir)
  let n = 0
  for (const s of scopes()) {
    const d = join(dir, s.name)
    if (!existsSync(d)) continue
    for (const f of readdirSync(d)) {
      if (!f.endsWith('.md')) continue
      copyFileSync(join(d, f), join(s.dir, f))
      n += 1
    }
  }
  return n
}

function main() {
  if (ROLLBACK) {
    const n = rollback(ROLLBACK)
    console.log(JSON.stringify({ rollback: ROLLBACK, restored: n }))
    return
  }
  const p = plan()
  if (!p.needed) {
    console.log(JSON.stringify({ status: 'ok', message: '未达阈值', count: p.count, bytes: p.bytes }))
    return
  }
  if (!APPLY) {
    console.log(JSON.stringify({ status: 'dry-run', count: p.count, bytes: p.bytes, needCount: p.needCount, needBytes: p.needBytes, take: p.take.map((c) => ({ name: c.name, scope: c.scope, ageDays: Math.round(c.ageDays), reads: c.reads, bytes: c.bytes })) }, null, 2))
    return
  }
  const ts = new Date().toISOString().replace(/[:.]/g, '')
  const snapDir = join(SNAP, ts)
  mkdirSync(join(snapDir), { recursive: true })
  for (const s of scopes()) copyFileSync(join(s.dir, 'MEMORY.md'), join(snapDir, `${s.name}-MEMORY.md`))
  const done = []
  for (const c of p.take) {
    try { sinkOne(c, snapDir); done.push(c.name) } catch (e) { done.push(`${c.name} FAILED: ${e.message}`) }
  }
  appendFileSync(LEDGER, JSON.stringify({ at: Date.now(), snapshot: snapDir, done, before: { count: p.count, bytes: p.bytes } }) + '\n')
  const after = liveCountAndBytes()
  console.log(JSON.stringify({ status: 'applied', snapshot: snapDir, done, after }, null, 2))
}

main()
