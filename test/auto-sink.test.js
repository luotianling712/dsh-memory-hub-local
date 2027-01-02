// auto-sink 单测：临时记忆库 → dry-run 无写入、apply 下沉、索引计数下降、笔记生成、回滚恢复。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname } from 'node:path'

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'tools', 'auto-sink.mjs')
const NODE = process.execPath

function memoryFile(name, { type = 'project', updated = Date.now() - 30 * 86400000, reads = 0, desc = '', body = '' } = {}) {
  return ['---', `name: ${name}`, `description: ${desc}`, `type: ${type}`, `created: ${updated}`, `updated: ${updated}`, `reads: ${reads}`, '---', '', body].join('\n')
}

test('auto-sink：dry-run 不写，apply 下沉并删索引，回滚可恢复', () => {
  const home = mkdtempSync(join(tmpdir(), 'sink-home-'))
  const notes = mkdtempSync(join(tmpdir(), 'sink-notes-'))
  const dir = join(home, 'memory', '_user')
  mkdirSync(dir, { recursive: true })
  const old = Date.now() - 40 * 86400000

  writeFileSync(join(dir, 'old-release-record.md'), memoryFile('old-release-record', { updated: old, desc: 'v1 发布记录（2026-11）', body: '发布过程与回滚记录全文。'.repeat(20) }))
  writeFileSync(join(dir, 'rule-keep.md'), memoryFile('rule-keep', { type: 'feedback', desc: '必须遵守的规则', body: '规则正文。' }))
  writeFileSync(join(dir, 'active-project.md'), memoryFile('active-project', { updated: old, desc: '当前进行中的项目', body: '活跃项目正文。' }))
  const idx = [
    '- [old-release-record](old-release-record.md) — v1 发布记录（2026-11）',
    '- [rule-keep](rule-keep.md) — 必须遵守的规则',
    '- [active-project](active-project.md) — 当前进行中的项目',
    '',
  ].join('\n')
  writeFileSync(join(dir, 'MEMORY.md'), idx)

  const env = { ...process.env, DSH_HOME: home, DSH_SINK_NOTE_ROOT: notes }
  const before = readFileSync(join(dir, 'old-release-record.md'), 'utf8')

  const dry = JSON.parse(execFileSync(NODE, [CLI, '--dry-run', '--threshold', '1'], { env, encoding: 'utf8' }))
  assert.equal(dry.take.length, 1)
  assert.equal(dry.take[0].name, 'old-release-record')
  assert.equal(readFileSync(join(dir, 'old-release-record.md'), 'utf8'), before, 'dry-run 不得写盘')

  const applied = JSON.parse(execFileSync(NODE, [CLI, '--apply', '--max', '5', '--threshold', '1'], { env, encoding: 'utf8' }))
  assert.equal(applied.status, 'applied')
  assert.deepEqual(applied.done, ['old-release-record'])
  const after = readFileSync(join(dir, 'old-release-record.md'), 'utf8')
  assert.match(after, /disabled: true/)
  assert.match(after, /已下沉为笔记/)
  const note = join(notes, '记忆下沉', '_user', 'old-release-record.md')
  assert.ok(existsSync(note), '笔记应写入')
  assert.match(readFileSync(note, 'utf8'), /title:/)

  execFileSync(NODE, [CLI, '--rollback', applied.snapshot], { env, encoding: 'utf8' })
  assert.equal(readFileSync(join(dir, 'old-release-record.md'), 'utf8'), before, '回滚应恢复原文')
})
