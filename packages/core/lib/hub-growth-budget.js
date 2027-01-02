// 增长预算扫描：把每个有上限的资源算成「余量 + 按历史速率预计撞线天数」，
// 用来发现「当刻达标、将来必撞线」的零余量或无轮转问题（S-019 第 3 级时序演化）。
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { LIMITS } from './hub-baseline.js'
import { liveInjection, runLint } from './hub-metrics.js'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { WORKSPACE } from './hub-metrics.js'


const HOME = homedir()
const MEM = join(HOME, '.dsh', 'memory')
const OUT = []
const fmt = (n, d = 0) => (Number.isFinite(n) ? n.toFixed(d) : 'n/a')

function row(name, current, cap, ratePerDay, note, sampleDays) {
  const margin = cap - current
  // 样本不足 3 天时速率外推不可靠（归档后窗口会变短），标低置信避免误报。
  const lowConf = typeof sampleDays === 'number' && sampleDays < 3
  const days = ratePerDay > 0 ? margin / ratePerDay : Infinity
  const verdict = margin <= 0 ? '已超线' : days < 30 ? '⚠ 30天内撞线' : days < 90 ? '留意(90天内)' : days < 365 ? '留意(<1年)' : '充足'
  OUT.push({ name, current, cap, margin, ratePerDay, days, verdict, note, lowConf })
  console.log(name.padEnd(28) + ' 现值 ' + fmt(current).padStart(7) + ' / 上限 ' + fmt(cap).padStart(7)
    + ' | 余量 ' + fmt(margin).padStart(7) + ' | 速率 ' + fmt(ratePerDay, 2).padStart(8) + '/天'
    + ' | 撞线 ' + (Number.isFinite(days) ? fmt(days).padStart(6) + ' 天' : '     ∞ ') + ' | ' + verdict
    + (lowConf ? '（样本' + fmt(sampleDays, 1) + '天，低置信）' : '') + (note ? ' | ' + note : ''))
}

// ---- 注入预算（硬门见 hub-limits：indexBytes / injectedCount）----
const audit = readFileSync(join(MEM, 'audit.jsonl'), 'utf8').trim().split(/\r?\n/).map(JSON.parse)
const live = liveInjection()
const an = { ...audit.at(-1), bytes: live.bytes, injected: Array.from({ length: live.injectedCount }, (_, i) => i) }
// 用近 7 天窗口算速率：首末差值在密集开发期会严重失真（曾算出负速率）。
const cut = an.ts - 7 * 86400000
const recent = audit.filter((r) => r.ts >= cut)
const b0 = recent[0] ?? a0
const spanDays = Math.max((an.ts - b0.ts) / 86400000, 0.5)
const byteRate = (an.bytes - b0.bytes) / spanDays
const itemRate = ((an.injected?.length ?? 0) - (b0.injected?.length ?? 0)) / spanDays
row('注入字节', live.bytes, LIMITS.indexBytes, byteRate, '实时索引；硬门 ≤' + LIMITS.indexBytes + ' B', spanDays)
row('注入条目', live.injectedCount, LIMITS.injectedCount, itemRate, '实时索引；硬门 ≤' + LIMITS.injectedCount + ' 条', spanDays)

// ---- lint 类（含零余量判定）----
// 单源：走 hub-metrics.runLint()（读 --json 的 duplicatePairTotal），不再解析文本展示条数。
const lint = runLint()
const warnings = lint.lintWarnings ?? -1
const highSimilar = lint.highSimilar ?? -1
const indexBytes = lint.indexBytes ?? -1
row('lint warning', warnings, LIMITS.warnings, 0, warnings >= LIMITS.warnings ? '零余量' : '余量 ' + (LIMITS.warnings - warnings))
row('高相似对', highSimilar, LIMITS.highSimilar, 0, highSimilar >= LIMITS.highSimilar ? '零余量：新增 1 对即撞线' : '余量 ' + (LIMITS.highSimilar - highSimilar))
row('索引字节', indexBytes, LIMITS.indexBytes, 0, '与注入字节同源，见上')

// ---- 无轮转的增长文件 ----
for (const rel of ['audit.jsonl', 'search-usage.jsonl', '_user/auto-write-debug.log']) {
  const p = join(MEM, rel)
  if (!existsSync(p)) continue
  const lines = readFileSync(p, 'utf8').trim().split(/\r?\n/)
  const bytes = statSync(p).size
  let days = 1
  if (rel === 'audit.jsonl') {
    // 审计行是 JSON，时间戳在 ts 字段（毫秒），行首没有 ISO 文本。
    try {
      const f0 = JSON.parse(lines[0])
      const f1 = JSON.parse(lines.at(-1))
      if (Number.isFinite(f0.ts) && Number.isFinite(f1.ts) && f1.ts > f0.ts) days = (f1.ts - f0.ts) / 86400000
    } catch {}
  } else {
    const t0 = Date.parse((lines[0].match(/^\d{4}-\d\d-\d\dT[\d:.]+Z/) ?? [])[0] ?? '')
    const t1 = Date.parse((lines.at(-1).match(/^\d{4}-\d\d-\d\dT[\d:.]+Z/) ?? [])[0] ?? '')
    if (Number.isFinite(t0) && Number.isFinite(t1) && t1 > t0) days = (t1 - t0) / 86400000
  }
  row('文件:' + rel.slice(-24), Math.round(bytes / 1024), 5120, (bytes / 1024) / Math.max(days, 1),
    '无轮转，按 5 MB 观察线（样本 ' + days.toFixed(1) + ' 天）', days)
}

// ---- 报告目录与会话数量 ----
const reports = join(HOME, '.dsh', 'storages', 'dsh-recall-check', 'reports')
const nReports = existsSync(reports) ? readdirSync(reports).filter((f) => f.endsWith('.md')).length : 0
row('recall-check 报告', nReports, 500, 0, '按会话累积，无清理')

const sessionsDir = join(HOME, '.dsh', 'sessions')
const nSessions = readdirSync(sessionsDir).flatMap((b) => readdirSync(join(sessionsDir, b))).length
row('会话数量', nSessions, 500, 0, 'new 形态每周 +1，清理靠人工确认')

const bad = OUT.filter((r) => !r.lowConf && (r.verdict === '已超线' || r.verdict === '⚠ 30天内撞线'))
const watch = OUT.filter((r) => r.verdict === '留意(90天内)')
const zeroMargin = OUT.filter((r) => r.margin <= 0)
console.log('\n== 结论 ==')
console.log('零余量项：' + (zeroMargin.length ? zeroMargin.map((r) => r.name).join('、') : '无'))
console.log('30 天内撞线：' + (bad.length ? bad.map((r) => r.name).join('、') : '无'))
console.log('90 天内需留意：' + (watch.length ? watch.map((r) => r.name).join('、') : '无'))
if (bad.length > 0) process.exitCode = 2


