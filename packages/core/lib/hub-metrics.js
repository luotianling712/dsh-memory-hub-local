// 记忆中枢自有指标层（2027-01-02 从自迭代迁入）：审计/自动写入日志读取、实时注入读数、
// 分诊汇总、体检（调 hub-health）。被检产品的指标归产品自己，检查方只读结果。
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WORKSPACE as WS } from './hub-health-workspace.js'
export const WORKSPACE = WS

const HERE = dirname(fileURLToPath(import.meta.url))
const DSH_HOME = process.env.DSH_HOME && process.env.DSH_HOME.trim() !== '' ? resolve(process.env.DSH_HOME) : join(homedir(), '.dsh')
export const MEMDIR = join(DSH_HOME, 'memory')
export const AUDIT = join(MEMDIR, 'audit.jsonl')
export const AUTO_LOG = join(MEMDIR, '_user', 'auto-write-debug.log')
export const LEDGER = join(WORKSPACE, 'logs', 'plugin-runtime-issues.md')
export const TRIAGE_SCRIPT = join(WORKSPACE, 'tools', 'plugin-issue-triage.mjs')
const HEALTH_CLI = join(HERE, '..', '..', '..', 'tools', 'hub-health.mjs')
export function pct(arr, p) {
  if (!arr.length) return 0
  const s = [...arr].sort((a, b) => a - b)
  return s[Math.floor((s.length - 1) * p)]
}

export function readJsonl(path) {
  if (!existsSync(path)) return []
  return readFileSync(path, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => {
    try { return JSON.parse(line) } catch { return null }
  }).filter(Boolean)
}


/** 体检读数：调用本插件自己的 hub-health CLI（算法单源在 hub-health.js）。 */
export function runLint() {
  let out = ''
  try {
    out = execFileSync(process.execPath, [HEALTH_CLI, '--json'], { cwd: WORKSPACE, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024 })
  } catch (err) { out = err.stdout ?? '' }
  if (!out.includes('{')) return { indexBytes: null, indexChars: null, lintErrors: null, lintWarnings: null, activeMemories: null, highSimilar: null, rawTail: '' }
  const j = JSON.parse(out.slice(out.indexOf('{')))
  return {
    indexBytes: j.indexBytesTotal ?? null,
    indexChars: j.indexCharsTotal ?? null,
    lintErrors: j.errors?.length ?? null,
    lintWarnings: j.warnings?.length ?? null,
    activeMemories: j.counts?.memories ?? null,
    highSimilar: j.duplicatePairTotal ?? 0,
    rawTail: '',
  }
}
export function liveInjection(opts = {}) {
  const memoryDir = opts.memoryDir ?? MEMDIR
  const maxBytes = opts.maxBytes ?? 16384
  const lines = []
  for (const dir of [join(memoryDir, '_user'), ...(opts.projectDirs ?? findProjectDirs(memoryDir))]) {
    const idxFile = join(dir, 'MEMORY.md')
    if (!existsSync(idxFile)) continue
    // 软静音（disabled: true）的条目仍留在 MEMORY.md，但不注入；读索引行时必须排除，
    // 否则注入读数虚高（2026-12-31 实测 count 166 而实际注入少 3 条）。
    const muted = new Set()
    try {
      for (const n of readdirSync(dir)) {
        if (!n.endsWith('.md') || n === 'MEMORY.md') continue
        const head = readFileSync(join(dir, n), 'utf8').split('\n---')[0]
        if (/^disabled:\s*true/m.test(head)) muted.add(n.replace(/\.md$/i, ''))
      }
    } catch {}
    for (const line of readFileSync(idxFile, 'utf8').split(/\r?\n/)) {
      const m = /^- \[[^\]]+\]\([^)]+\.md\)/.exec(line)
      if (!m) continue
      const file = (line.match(/^- \[[^\]]+\]\(([^)]+)\.md\)/)?.[1] ?? '').split('/').pop()
      if (file && muted.has(file)) continue
      lines.push(line)
    }
  }
  // 全量索引字节（与 memory-lint 的 indexBytesTotal 同口径：含 MEMORY.md 全部行，未按预算截断）。
  // 多源交叉必须拿「同一不变量的两套独立测量」比，不能用截断后的 bytes 去比全量 indexBytes。
  const rawBytes = lines.reduce((s, l) => s + Buffer.byteLength(l + '\n', 'utf8'), 0)
  let allIndexBytes = 0
  for (const dir of [join(memoryDir, '_user'), ...(opts.projectDirs ?? findProjectDirs(memoryDir))]) {
    const idxFile = join(dir, 'MEMORY.md')
    if (existsSync(idxFile)) allIndexBytes += Buffer.byteLength(readFileSync(idxFile, 'utf8'), 'utf8')
  }
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '')
  const names = lines.map((l) => norm(l.match(/^- \[[^\]]+\]\(([^)]+)\.md\)/)?.[1] ?? ''))
  let used = 0
  let count = 0
  for (const line of lines) {
    const sz = Buffer.byteLength(line + '\n', 'utf8')
    if (used + sz > maxBytes) break
    used += sz
    count += 1
  }
  return { injectedCount: count, bytes: used, rawBytes: allIndexBytes, indexBytes: allIndexBytes, activeRows: lines.length, totalRows: lines.length, names }
}

function findProjectDirs(memoryDir) {
  try {
    return readdirSync(memoryDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name.startsWith('--f-') && d.name.endsWith('--') && existsSync(join(memoryDir, d.name, 'MEMORY.md')))
      .map((d) => join(memoryDir, d.name))
  } catch { return [] }
}

export function runTriage() {
  const out = execFileSync(process.execPath, [TRIAGE_SCRIPT, '--json'], { cwd: WORKSPACE, encoding: 'utf8' })
  return JSON.parse(out)
}

export function collectLogs() {
  if (!existsSync(AUTO_LOG)) {
    return { startCount: 0, promptCharsLast20Median: 0, writtenErrors: 0, writtenMaxTokens: 0 }
  }
  const events = readJsonl(AUTO_LOG)
  const lines = events.length ? null : readFileSync(AUTO_LOG, 'utf8').split(/\r?\n/)
  const starts = (lines ?? []).map((l) => /^\S+ start (\{.*\})$/.exec(l)).filter(Boolean).map((m) => JSON.parse(m[1]))
  const promptChars = starts.map((x) => x.promptChars).filter(Number.isFinite)
  const written = (lines ?? []).map((l) => /^\S+ written (\{.*\})$/.exec(l)).filter(Boolean).map((m) => JSON.parse(m[1]))
  // 2027-01-02：只统计「真写坏」。写入被输入校验拒绝（名称未 kebab-case、超长等）时 written=0、
  // 没有任何落盘副作用，属校验按设计生效；把它计入错误会让一次历史校验拒绝永久报红。
  const isBenignError = (x) => (x.written ?? 0) === 0
    && (x.errors ?? []).every((e) => /must normalize|kebab-case|too long|invalid|not allowed|拒绝|超长/i.test(String(e)))
  return {
    startCount: starts.length,
    promptCharsLast20Median: pct(promptChars.slice(-20), 0.5),
    writtenErrors: written.filter((x) => (x.errors?.length ?? 0) > 0 && !isBenignError(x)).length,
    writtenMaxTokens: written.filter((x) => x.finishKind === 'max-tokens').length,
  }
}

export function sha256(file) {
  return createHash('sha256').update(readFileSync(file, 'utf8')).digest('hex')
}


