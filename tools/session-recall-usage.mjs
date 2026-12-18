#!/usr/bin/env node
// v0.6.0：查看 recall-check 采纳率埋点。
// 用法：node tools/session-recall-usage.mjs [--json] [--hours 24]
// 数据文件：$DSH_HOME/storages/dsh-recall-check/usage.jsonl（或 ~/.dsh 下的同一路径）
import { recallUsageFile, readRecallUsage, summarizeRecallUsage, RECALL_USAGE_WINDOW_MS } from 'dsh-memory-hub-core/recall-usage'

const args = process.argv.slice(2)
const json = args.includes('--json')
let windowMs = RECALL_USAGE_WINDOW_MS
const hi = args.indexOf('--hours')
if (hi !== -1 && args[hi + 1] !== undefined) {
  const hours = Number(args[hi + 1])
  if (Number.isFinite(hours) && hours > 0) windowMs = hours * 3600000
}
const file = recallUsageFile()
const events = readRecallUsage(file)
const s = summarizeRecallUsage(events, { windowMs })
if (json) {
  console.log(JSON.stringify({ file, ...s }, null, 2))
} else {
  console.log(`数据文件：${file}`)
  console.log(`提醒次数：${s.reminders}；写入事件：${s.writes}；窗口：${s.windowHours} 小时`)
  console.log(`被采纳 token：${s.adopted}/${s.offered}（${s.adoptionRate === null ? '暂无数据' : (s.adoptionRate * 100).toFixed(1) + '%'}）`)
  for (const d of s.details) {
    console.log(`- ${new Date(d.ts).toISOString()} ${d.reason || '?'} ${d.sessionId || '?'}: ${d.adopted}/${d.offered}`)
  }
}
