#!/usr/bin/env node
/**
 * 收尾自检 CLI：找出「会话里讲过、但记忆/笔记库没记录」的技术结论。
 *
 * 判定逻辑（候选提取、强弱断言、覆盖判定）只在 packages/core/lib/extract.js 定义一次；
 * 本文件不复制任何 STRONG_CUES / TOKEN_PATTERNS / extractCandidates / isCovered。
 * 工作区的 tools/session-recall-check.js 只是转发到这里的薄包装。
 *
 * 用法：
 *   node session-recall-check-cli.js [会话日志路径] [--all]
 *   - 不带日志路径时读 DSH_SESSION_ID；没有该环境变量则取最近 3 个会话。
 *   - --all 扫全部会话（跨会话遗漏只有这样才查得到）。
 *   - 语料默认：<DSH_HOME 或 ~/.dsh>/memory 与 DSH_NOTES_DIR 或 <cwd>/notes。
 *
 * 退出码：0 = 无强断言遗漏候选；1 = 有候选，需人工判断；2 = 未找到会话日志。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'
import {
  assistantTextFromMessage,
  compare,
  normalize,
} from 'dsh-memory-hub-core/extract'

const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

/**
 * 解码多帧 zstd 会话日志。
 *
 * 关键点：`zlib.zstdDecompressSync` 遇到第一帧结束就返回，不会继续解后续帧；
 * 而如果把「当前帧→文件末尾」整段喂进去，它会先解出当前帧并返回——但旧实现
 * 每轮都从新的 off 重复喂到文件尾，帧数一多就变成 O(N²) 的解压量。
 * 实测 2.4MB / 2289 帧的日志曾把进程撑到 8.2GB。
 *
 * 因此这里逐帧切片：每帧只解自己那一段（约定「帧尾之后紧跟下一帧 MAGIC」）。
 * 若下一帧 MAGIC 恰好落在压缩数据内部（假边界），该段会解压失败，
 * 此时向后扩张到再下一个 MAGIC 重试，保证每帧只成功解压一次。
 */
export function decodeZstdMultiFrame(buf) {
  const parts = []
  let off = 0
  while (off < buf.length) {
    const start = buf.indexOf(ZSTD_MAGIC, off)
    if (start < 0) break
    let boundary = buf.indexOf(ZSTD_MAGIC, start + 4)
    let decoded = null
    let nextOff = buf.length
    while (true) {
      const end = boundary < 0 ? buf.length : boundary
      try {
        decoded = zlib.zstdDecompressSync(buf.subarray(start, end))
        nextOff = end
        break
      } catch {
        if (boundary < 0) break // 到文件尾仍失败：放弃该帧
        const further = buf.indexOf(ZSTD_MAGIC, end + 4)
        if (further < 0) {
          // 最后一帧：解到文件尾
          try { decoded = zlib.zstdDecompressSync(buf.subarray(start)) } catch {}
          nextOff = buf.length
          break
        }
        boundary = further
      }
    }
    if (decoded) parts.push(decoded)
    if (nextOff <= start) break
    off = nextOff
  }
  // 防御：极端长会话若解压后超过 64MB，只保留尾部（自检只看本会话近期内容），
  // 避免 split('\n') 等后续步骤把内存再翻几倍。
  const LIMIT = 64 * 1024 * 1024
  const total = parts.reduce((s, p) => s + p.length, 0)
  let out
  if (total > LIMIT) {
    let keep = []
    let acc = 0
    for (let i = parts.length - 1; i >= 0; i--) {
      keep.unshift(parts[i])
      acc += parts[i].length
      if (acc >= LIMIT) break
    }
    out = Buffer.concat(keep)
    console.error(`[recall-check] 日志解压后 ${Math.round(total / 1048576)}MB 超过 64MB，只检查尾部`)
  } else {
    out = Buffer.concat(parts)
  }
  return out.toString('utf8')
}

function dshHomeOf(env = process.env) {
  return env.DSH_HOME || path.join(os.homedir(), '.dsh')
}

export function findSessionLogs(arg, { argv = process.argv, env = process.env } = {}) {
  if (arg && fs.existsSync(arg) && fs.statSync(arg).isFile()) return [arg]

  const root = path.join(dshHomeOf(env), 'sessions')
  const id = env.DSH_SESSION_ID

  if (argv.includes('--all')) {
    const all = []
    for (const bucket of fs.readdirSync(root)) {
      const bdir = path.join(root, bucket)
      let subs = []
      try { subs = fs.readdirSync(bdir) } catch { continue }
      for (const s of subs) {
        const p = path.join(bdir, s, 'session.v4.jsonl.zstd')
        if (!fs.existsSync(p)) continue
        try {
          const st = fs.statSync(p)
          if (st.size < 4096) continue // 跳过空会话
          all.push({ p, m: st.mtimeMs, size: st.size })
        } catch {}
      }
    }
    all.sort((a, b) => b.m - a.m)
    return all.map((x) => x.p)
  }

  const out = []
  if (id) {
    for (const bucket of fs.readdirSync(root)) {
      const p = path.join(root, bucket, id, 'session.v4.jsonl.zstd')
      if (fs.existsSync(p)) out.push(p)
    }
  }
  if (!out.length) {
    const all = []
    for (const bucket of fs.readdirSync(root)) {
      const bdir = path.join(root, bucket)
      let subs = []
      try { subs = fs.readdirSync(bdir) } catch { continue }
      for (const s of subs) {
        const p = path.join(bdir, s, 'session.v4.jsonl.zstd')
        if (fs.existsSync(p)) all.push({ p, m: fs.statSync(p).mtimeMs })
      }
    }
    all.sort((a, b) => b.m - a.m)
    out.push(...all.slice(0, 3).map((x) => x.p))
  }
  return out
}

/** 收集记忆库与笔记库的合并文本（只扫 .md）。 */
export function collectCorpus({ env = process.env, cwd = process.cwd() } = {}) {
  const home = dshHomeOf(env)
  const memoryRoot = path.join(home, 'memory')
  const notesRoot = env.DSH_NOTES_DIR || path.join(cwd, 'notes')
  let memory = '', notes = ''
  let memCount = 0, noteCount = 0

  const walk = (dir, cb) => {
    let entries = []
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walk(p, cb)
      else if (e.name.endsWith('.md')) cb(p)
    }
  }
  walk(memoryRoot, (p) => { try { memory += fs.readFileSync(p, 'utf8'); memCount++ } catch {} })
  walk(notesRoot, (p) => { try { notes += fs.readFileSync(p, 'utf8'); noteCount++ } catch {} })

  return { memory, notes, memCount, noteCount, memoryRoot, notesRoot }
}

/** 从会话日志（或已解析记录数组）里取出助手消息正文列表。 */
export function readAssistantTexts(logPaths) {
  const texts = []
  let assistantCount = 0
  for (const p of logPaths) {
    let text = ''
    try {
      const raw = fs.readFileSync(p)
      text = raw.subarray(0, 4).equals(Buffer.from([0x28, 0xb5, 0x2f, 0xfd]))
        ? decodeZstdMultiFrame(raw)
        : raw.toString('utf8')
    } catch (e) { console.error('读取失败: ' + e.message); continue }
    for (const line of text.split('\n')) {
      if (!line.trim()) continue
      let rec
      try { rec = JSON.parse(line) } catch { continue }
      if (rec?.type !== 'assistant/message') continue
      assistantCount++
      const msg = rec?.data?.message ?? rec?.message
      texts.push(assistantTextFromMessage(msg))
    }
  }
  return { texts, assistantCount }
}

export function main(argv = process.argv, { env = process.env, cwd = process.cwd() } = {}) {
  const logs = findSessionLogs(argv[2], { argv, env })
  if (!logs.length) { console.error('未找到会话日志'); process.exitCode = 2; return }

  console.log('会话日志：')
  for (const p of logs) console.log('  ' + p)

  const corpus = collectCorpus({ env, cwd })
  console.log(`\n已扫描库：记忆 ${corpus.memCount} 个 md、笔记 ${corpus.noteCount} 个 md\n`)

  const { texts, assistantCount } = readAssistantTexts(logs)
  // 与插件完全同一份 compare：剥离围栏代码、候选提取、覆盖判定都在 packages/core/lib/extract.js。
  const result = compare(texts, corpus.memory + '\n' + corpus.notes)
  const { missing, weakOnly, total } = result

  console.log(`扫描助手消息 ${assistantCount} 条，提取技术断言候选 ${total} 个`)
  console.log(`\n【强断言】库中查不到对应记录的 ${missing.length} 个（优先看这些）：\n`)
  for (const m of missing) {
    console.log(`  [${m.kind}] ${m.token}`)
    console.log(`      ${m.sentence}`)
  }
  if (weakOnly.length) {
    console.log(`\n【弱断言】另有 ${weakOnly.length} 个弱候选（多半是现场值，通常可忽略）：`)
    console.log('  ' + weakOnly.map((m) => m.token).join(', '))
  }
  console.log('\n说明：强断言项需人工判断是否真漏；常见误报是一次性文件名、具体会话 ID。')
  process.exitCode = missing.length ? 1 : 0
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isDirectRun) main(process.argv)
