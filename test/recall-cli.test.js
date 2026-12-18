// v0.5.0：收尾 CLI 与插件共用 extract.js（唯一判定实现；v2.0.0 起在 dsh-memory-hub-core），并覆盖 CLI 的日志解码/语料/端到端行为。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { collectCorpus, decodeZstdMultiFrame, readAssistantTexts } from '../tools/session-recall-check-cli.js'

const CLI = fileURLToPath(new URL('../tools/session-recall-check-cli.js', import.meta.url))

function makeLog(lines) {
  const root = mkdtempSync(join(tmpdir(), 'dsh-recall-cli-'))
  const home = join(root, 'home')
  const memory = join(home, 'memory')
  const notes = join(root, 'notes')
  mkdirSync(memory, { recursive: true })
  mkdirSync(notes, { recursive: true })
  const log = join(root, 'session.v4.jsonl.zstd')
  const text = lines.join('\n')
  const half = text.indexOf('\n') + 1
  writeFileSync(log, Buffer.concat([
    zstdCompressSync(Buffer.from(text.slice(0, half))),
    zstdCompressSync(Buffer.from(text.slice(half))),
  ]))
  return { root, home, memory, notes, log }
}

test('v0.5.0：收尾 CLI 不再自带第二套判定，直接 import dsh-memory-hub-core/extract', () => {
  const cli = readFileSync(CLI, 'utf8')
  assert.match(cli, /from 'dsh-memory-hub-core\/extract'/)
  for (const dup of ['STRONG_CUES = [', 'TOKEN_PATTERNS = [', 'function extractCandidates', 'function isCovered', 'function stripCallArguments']) {
    assert.equal(cli.includes(dup), false, 'CLI 不应再包含重复判定: ' + dup)
  }
})

test('v0.5.0：readAssistantTexts 解 zstd 多帧并只取 assistant/message 正文', () => {
  const { log } = makeLog([
    JSON.stringify({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '甲必须用 `alphaBeta()`。' }] } } }),
    JSON.stringify({ type: 'user/message', data: { message: { content: '忽略' } } }),
    JSON.stringify({ type: 'assistant/message', data: { message: { content: '乙必须用 `gammaDelta()`。' } } }),
  ])
  const { texts, assistantCount } = readAssistantTexts([log])
  assert.equal(assistantCount, 2)
  assert.equal(texts.length, 2)
  assert.match(texts[0], /alphaBeta/)
  assert.equal(decodeZstdMultiFrame(readFileSync(log)).includes('gammaDelta'), true)
})

test('v0.5.0：collectCorpus 默认读 DSH_HOME/memory 与 cwd/notes（不写死本机工作区路径）', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-recall-cli-corpus-'))
  const home = join(root, 'home')
  const memory = join(home, 'memory')
  const notes = join(root, 'notes')
  mkdirSync(memory, { recursive: true })
  mkdirSync(notes, { recursive: true })
  writeFileSync(join(memory, 'a.md'), '记忆内容 `fooBar()` 必须记录。')
  writeFileSync(join(notes, 'b.md'), '笔记内容')
  const corpus = collectCorpus({ env: { DSH_HOME: home }, cwd: root })
  assert.equal(corpus.memCount, 1)
  assert.equal(corpus.noteCount, 1)
  assert.match(corpus.memory, /fooBar/)
  assert.match(corpus.notes, /笔记内容/)
})

test('v0.5.0：CLI 端到端——未覆盖候选时退出码 1 并输出 token，覆盖后退出码 0', () => {
  const { root, home, memory, notes, log } = makeLog([
    JSON.stringify({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '这一步必须走 `frobnicateWidget(42)`，否则会漏项。' }] } } }),
  ])
  const env = { ...process.env, DSH_HOME: home, DSH_NOTES_DIR: notes }
  const first = spawnSync(process.execPath, [CLI, log], { cwd: root, env, encoding: 'utf8' })
  assert.equal(first.status, 1, first.stdout + first.stderr)
  assert.match(first.stdout, /frobnicateWidget/)
  assert.match(first.stdout, /强断言.*1 个/)

  writeFileSync(join(memory, 'note.md'), '已记录：必须走 `frobnicateWidget(42)`。')
  const second = spawnSync(process.execPath, [CLI, log], { cwd: root, env, encoding: 'utf8' })
  assert.equal(second.status, 0, second.stdout + second.stderr)
  assert.match(second.stdout, /强断言.*0 个/)
})
