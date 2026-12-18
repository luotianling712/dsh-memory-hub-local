// v0.6.0：recall 采纳率埋点的纯逻辑与 JSONL 读写测试。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  appendRecallUsage,
  readRecallUsage,
  recallUsageFile,
  recordRecallReminder,
  recordRecallWrite,
  summarizeRecallUsage,
} from 'dsh-memory-hub-core/recall-usage'

test('v0.6.0：summarizeRecallUsage 只算提醒之后窗口内的写入，按 isCovered 同口径', () => {
  const hour = 3600000
  const events = [
    { type: 'reminder', ts: 1_000_000, sessionId: 's1', reason: 'compaction', tokens: ['alphaBeta()', 'gammaDelta', 'epsilonZeta', 'thetaIota', 'alphaBeta()'], missing: 4, weakOnly: 1 },
    { type: 'write', ts: 900_000, source: 'memory', text: '太早：thetaIota' },
    { type: 'write', ts: 1_100_000, source: 'note', text: '已记录 alphaBeta 的用法。' },
    { type: 'write', ts: 2_000_000, source: 'memory', text: 'gammaDelta 也被写入。' },
    { type: 'write', ts: 1_000_000 + 24 * hour + 1, source: 'memory', text: '太晚：epsilonZeta' },
    { type: 'junk', ts: 1 },
  ]
  const s = summarizeRecallUsage(events)
  assert.equal(s.reminders, 1)
  assert.equal(s.writes, 4)
  assert.equal(s.offered, 4, '重复 token 只算一次')
  assert.equal(s.adopted, 2, 'alphaBeta 与 gammaDelta 在窗口内被写入覆盖')
  assert.equal(s.adoptionRate, 0.5)
  assert.equal(s.windowHours, 24)
  assert.equal(s.details.length, 1)
  assert.equal(s.details[0].adopted, 2)

  const custom = summarizeRecallUsage(events, { windowMs: 600000 })
  assert.equal(custom.adopted, 1, '窗口缩为 10 分钟后 gammaDelta 的写入在窗口外')
})

test('v0.6.0：没有提醒时 adoptionRate 为 null；空事件不炸', () => {
  assert.equal(summarizeRecallUsage([]).adoptionRate, null)
  assert.equal(summarizeRecallUsage([{ type: 'write', ts: 1, text: 'x' }]).reminders, 0)
})

test('v0.6.0：recordRecallWrite 在还没有任何提醒记录时不创建文件、不写日志', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-recall-usage-'))
  const file = join(dir, 'usage.jsonl')
  assert.equal(recordRecallWrite('必须记下 alphaBeta()', 'memory', file), false)
  assert.equal(existsSync(file), false)
})

test('v0.6.0：recordRecallReminder 建文件并去重 token；之后 recordRecallWrite 追加；坏行被忽略', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-recall-usage-'))
  const file = join(dir, 'usage.jsonl')
  assert.equal(recordRecallReminder({ ts: Date.now() - 1000, sessionId: 's2', reason: 'compaction', tokens: ['alphaBeta()', 'alphaBeta()', '', 7], missing: 2, weakOnly: 1 }, file), true)
  assert.equal(existsSync(file), true)
  assert.equal(recordRecallWrite('写入 alphaBeta 的说明', 'note', file), true)
  appendRecallUsage({ type: 'write', ts: 5000, source: 'memory', text: '后来又在记忆里记了 gammaDelta' }, file)
  appendFileSync(file, 'not json\n', 'utf8')
  const events = readRecallUsage(file)
  assert.equal(events.length, 3)
  assert.deepEqual(events[0].tokens, ['alphaBeta()'])
  const s = summarizeRecallUsage(events)
  assert.equal(s.adoptionRate, 1, '窗口内两次写入覆盖了唯一 token')
  assert.equal(s.writes, 2)
})

test('v0.6.0：usage 文件路径跟随 DSH_HOME', () => {
  const old = process.env.DSH_HOME
  const dir = mkdtempSync(join(tmpdir(), 'dsh-recall-home-'))
  process.env.DSH_HOME = dir
  try {
    assert.equal(recallUsageFile(), join(dir, 'storages', 'dsh-recall-check', 'usage.jsonl'))
  } finally {
    if (old === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = old
  }
})
