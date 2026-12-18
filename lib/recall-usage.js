// v0.6.0：recall-check「候选是否被采纳」埋点。
// 用法事件追加写本地 JSONL（$DSH_HOME/storages/dsh-recall-check/usage.jsonl）：
//   {type:'reminder', ts, sessionId, reason, tokens:[...], missing, weakOnly}
//   {type:'write', ts, source:'memory'|'note', text}
// 采纳定义：一次提醒后的 windowMs（默认 24 小时）内，有一次 memory_write / note_write
// 的写入文本覆盖了该 token（用 lib/extract.js 的 isCovered，与判定同一口径）。
// 所有写失败都吞掉，不能影响记忆/笔记写入或自检本身。
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { isCovered, normalize } from './extract.js'

export const RECALL_USAGE_WINDOW_MS = 24 * 60 * 60 * 1000

/** 当前 $DSH_HOME 下的 usage.jsonl 路径（每次现算，测试可换 DSH_HOME）。 */
export function recallUsageFile() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, 'storages', 'dsh-recall-check', 'usage.jsonl')
}

/** 追加一条事件；返回是否写入成功（失败不抛）。 */
export function appendRecallUsage(event, file = recallUsageFile()) {
  try {
    mkdirSync(dirname(file), { recursive: true })
    appendFileSync(file, `${JSON.stringify(event)}\n`, 'utf8')
    return true
  } catch {
    return false
  }
}

/** 记录一次真正注入给模型的提醒（只记模型实际看到的 token，最多 8 个）。 */
export function recordRecallReminder(event, file = recallUsageFile()) {
  const tokens = [...new Set((Array.isArray(event?.tokens) ? event.tokens : []).filter((t) => typeof t === 'string' && t.length > 0))]
  return appendRecallUsage({
    type: 'reminder',
    ts: Number.isFinite(event?.ts) ? event.ts : Date.now(),
    sessionId: typeof event?.sessionId === 'string' ? event.sessionId : '',
    reason: typeof event?.reason === 'string' ? event.reason : '',
    tokens,
    missing: Number.isFinite(event?.missing) ? event.missing : 0,
    weakOnly: Number.isFinite(event?.weakOnly) ? event.weakOnly : 0,
  }, file)
}

/**
 * 记录一次成功写入的 memory/note 文本。
 * 只有已经存在 usage.jsonl（即至少记录过一次提醒）才写，避免普通使用产生无用日志。
 */
export function recordRecallWrite(text, source, file = recallUsageFile()) {
  if (!existsSync(file)) return false
  const clean = String(text ?? '').slice(0, 8192)
  if (clean === '') return false
  return appendRecallUsage({ type: 'write', ts: Date.now(), source, text: clean }, file)
}

/** 读取全部事件；文件缺失/坏行忽略。 */
export function readRecallUsage(file = recallUsageFile()) {
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch {
    return []
  }
  const out = []
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    try {
      const ev = JSON.parse(line)
      if (ev !== null && typeof ev === 'object') out.push(ev)
    } catch {}
  }
  return out
}

/**
 * 汇总：每条提醒的 token 是否在之后的写入里被覆盖。
 * @returns {{reminders:number, writes:number, offered:number, adopted:number, adoptionRate:number|null, windowHours:number, details:Array}}
 */
export function summarizeRecallUsage(events, { windowMs = RECALL_USAGE_WINDOW_MS } = {}) {
  const reminders = (Array.isArray(events) ? events : []).filter((e) => e?.type === 'reminder' && Array.isArray(e.tokens))
  const writes = (Array.isArray(events) ? events : []).filter((e) => e?.type === 'write' && typeof e.text === 'string' && Number.isFinite(e.ts))
  const writeNorms = writes.map((w) => ({ ts: w.ts, norm: normalize(w.text) }))
  let offered = 0
  let adopted = 0
  const details = []
  for (const r of reminders) {
    const ts = Number.isFinite(r.ts) ? r.ts : 0
    const unique = [...new Set(r.tokens.filter((t) => typeof t === 'string' && t.length > 0))]
    const later = writeNorms.filter((w) => w.ts > ts && w.ts <= ts + windowMs)
    let hits = 0
    for (const token of unique) {
      if (later.some((w) => isCovered(token, w.norm))) hits += 1
    }
    offered += unique.length
    adopted += hits
    details.push({ ts, sessionId: r.sessionId ?? '', reason: r.reason ?? '', offered: unique.length, adopted: hits })
  }
  return {
    reminders: reminders.length,
    writes: writes.length,
    offered,
    adopted,
    adoptionRate: offered > 0 ? adopted / offered : null,
    windowHours: windowMs / 3600000,
    details,
  }
}
