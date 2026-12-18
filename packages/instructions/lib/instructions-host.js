// 会话指令记忆（AGENTS.md 链）的读写接口：给统一面板的「设置」标签提供编辑器。
//
// 只读写 dsh-agent-instructions 会加载的那几类文件：
//   - 用户全局：$DSH_HOME/AGENTS.md 与共享根 $DSH_AGENTS_HOME/AGENTS.md（默认 ~/.agents/AGENTS.md），两者同属一个去重组
//   - 工作区链：项目根（有 .git 的目录；没有则 loader 把 cwd 自身当根）到 cwd 每一层的
//     AGENTS.md / CLAUDE.md 与 AGENTS.local.md / CLAUDE.local.md 叠加层，每个目录一个去重组
// 展示与写入规则参照 dsh-agent-instructions 加载器与 dsh-agent-instructions-editor：
//   - 预算 maxBytes=65536（用户全局链、项目链各自独立计算），单文件 >1MiB 加载器直接跳过（不计入预算）
//   - 同组内去掉首尾空白的 trim 后 SHA-1 相同的文件只保留最早一个，展示为 dedupWith
//   - 保存带 expectedMtimeMs 乐观锁，磁盘被外部改过返回 409；同进程内按路径串行写
//   - 原子替换：pid+随机临时文件、清理过期临时文件、EPERM 重试、写后 stat 校验
// 保存后新会话保证生效；已开启的会话由指令加载器在下一次文件操作后自动同步。
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { isLoopbackRequest, parseUrl, readJsonBody as readGuardJsonBody, writeJson } from 'dsh-memory-hub-core/http-guards'

const API = '/api/memory-hub/instructions'
const MAX_SOURCE_BYTES = 1024 * 1024
const BUDGET_BYTES = 65536
const BASE_CANDIDATES = ['AGENTS.md', 'CLAUDE.md']
const LOCAL_CANDIDATES = ['AGENTS.local.md', 'CLAUDE.local.md']
const ALL_CANDIDATES = [...BASE_CANDIDATES, ...LOCAL_CANDIDATES]
const USER_GLOBAL_GROUP = 'user-global'

async function readJsonBody(req) {
  return readGuardJsonBody(req, 4 * 1024 * 1024)
}

function normalizePath(path) {
  const full = resolve(path)
  // Windows 路径大小写不敏感；统一成小写用于白名单比较。
  return process.platform === 'win32' ? full.toLowerCase() : full
}

function trimmedDigest(content) {
  return createHash('sha1').update(content.trim(), 'utf8').digest('hex')
}

function globalEntries() {
  const entries = []
  const dshHome = resolveDshHome()
  entries.push({ path: join(dshHome, 'AGENTS.md'), scope: 'user', label: '~/.dsh/AGENTS.md', group: USER_GLOBAL_GROUP })
  const agentsHome =
    typeof process.env.DSH_AGENTS_HOME === 'string' && process.env.DSH_AGENTS_HOME !== ''
      ? resolve(process.env.DSH_AGENTS_HOME)
      : join(homedir(), '.agents')
  entries.push({ path: join(agentsHome, 'AGENTS.md'), scope: 'shared', label: '~/.agents/AGENTS.md', group: USER_GLOBAL_GROUP })
  return entries
}

/** loader 语义：向上找 .git 标记；找不到就把 cwd 自身当项目根（不走上去到盘符根）。 */
function projectChainDirs(cwd) {
  const start = resolve(cwd)
  let dir = start
  for (let i = 0; i < 64; i++) {
    if (existsSync(join(dir, '.git'))) return ancestorChain(dir, start)
    const parent = dirname(dir)
    if (parent === dir) return [start]
    dir = parent
  }
  return [start]
}

function ancestorChain(root, cwd) {
  const chain = []
  let current = resolve(cwd)
  const resolvedRoot = resolve(root)
  while (current !== resolvedRoot) {
    chain.push(current)
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  chain.push(resolvedRoot)
  return chain.reverse()
}

function candidateEntries(cwd) {
  const entries = globalEntries()
  if (typeof cwd === 'string' && cwd !== '' && isAbsolute(cwd)) {
    for (const dir of projectChainDirs(cwd)) {
      for (const name of ALL_CANDIDATES) {
        entries.push({ path: join(dir, name), scope: 'project', label: join(dir, name), group: 'dir:' + normalizePath(dir) })
      }
    }
  }
  return entries
}

function itemFor(entry) {
  let exists = false
  let bytes = 0
  let mtimeMs = null
  let content = ''
  let tooLarge = false
  let readFailed = false
  try {
    const stat = statSync(entry.path)
    if (stat.isFile()) {
      exists = true
      bytes = stat.size
      mtimeMs = stat.mtimeMs
      if (bytes <= MAX_SOURCE_BYTES) {
        try {
          content = readFileSync(entry.path, 'utf8')
        } catch {
          readFailed = true
        }
      } else tooLarge = true
    }
  } catch {}
  return {
    id: entry.path,
    path: entry.path,
    label: entry.label,
    scope: entry.scope,
    exists,
    bytes,
    mtimeMs,
    tooLarge,
    readFailed,
    content,
  }
}

/**
 * 按加载器规则计算：同组去重 + 预算计数（>1MiB 的文件不计入，加载器会跳过）。
 * @returns {{ items: object[], budgetBytes: number, globalBytes: number, projectBytes: number }}
 */
function inspectInstructions(cwd) {
  const entries = candidateEntries(cwd)
  const start = typeof cwd === 'string' && cwd !== '' && isAbsolute(cwd) ? resolve(cwd) : ''
  const items = []
  const seenByGroup = new Map()
  const seenPaths = new Set()
  let globalBytes = 0
  let projectBytes = 0
  for (const entry of entries) {
    const item = itemFor(entry)
    const creatableHere =
      start !== '' &&
      entry.scope === 'project' &&
      dirname(entry.path) === start &&
      (entry.path.endsWith('AGENTS.md') || entry.path.endsWith('AGENTS.local.md'))
    if (!item.exists && !creatableHere) continue
    const key = normalizePath(entry.path)
    if (seenPaths.has(key)) continue
    seenPaths.add(key)
    if (item.exists && !item.tooLarge && !item.readFailed) {
      const digest = trimmedDigest(item.content)
      let seen = seenByGroup.get(entry.group)
      if (!seen) {
        seen = new Map()
        seenByGroup.set(entry.group, seen)
      }
      const winner = seen.get(digest)
      if (winner !== undefined) item.dedupWith = winner
      else {
        seen.set(digest, entry.path)
        if (entry.scope === 'project') projectBytes += item.bytes
        else globalBytes += item.bytes
      }
    }
    items.push(item)
  }
  return { items, budgetBytes: BUDGET_BYTES, globalBytes, projectBytes }
}

/** 只展示实际存在的文件，以及当前工作目录下可新建的 AGENTS.md / AGENTS.local.md。 */
function visibleItems(cwd) {
  return inspectInstructions(cwd).items
}

/** 同进程内按目标路径串行化写入，避免并发保存互相覆盖。 */
const writeQueues = new Map()
function enqueueWrite(key, task) {
  const run = (writeQueues.get(key) ?? Promise.resolve()).then(task, task)
  const tail = run.then(() => undefined, () => undefined)
  writeQueues.set(key, tail)
  tail.then(() => {
    if (writeQueues.get(key) === tail) writeQueues.delete(key)
  })
  return run
}

function atomicWrite(targetPath, content) {
  const directory = dirname(targetPath)
  mkdirSync(directory, { recursive: true })
  // 清理 60 秒前残留的临时文件
  try {
    const now = Date.now()
    const prefix = `.${basename(targetPath)}.tmp-`
    for (const name of readdirSync(directory)) {
      if (!name.startsWith(prefix)) continue
      const stalePath = join(directory, name)
      try {
        const info = statSync(stalePath)
        if (now - info.mtimeMs > 60_000) rmSync(stalePath, { force: true })
      } catch {}
    }
  } catch {}
  const tmp = join(directory, `.${basename(targetPath)}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`)
  try {
    writeFileSync(tmp, content, 'utf8')
    try {
      renameSync(tmp, targetPath)
    } catch (error) {
      if (error?.code !== 'EPERM') throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)
      renameSync(tmp, targetPath)
    }
  } catch (error) {
    try { rmSync(tmp, { force: true }) } catch {}
    throw error
  }
  const stat = statSync(targetPath)
  if (!stat.isFile()) throw new Error('写入后校验失败')
  return { bytes: stat.size, mtimeMs: stat.mtimeMs }
}

/**
 * 保存一个指令文件。
 * @returns {{ status: number, body: object }}
 */
function saveInstruction(cwd, path, content, expectedMtimeMs) {
  const entries = candidateEntries(cwd)
  const target = entries.find((entry) => normalizePath(entry.path) === normalizePath(path))
  if (!target) {
    return { status: 400, body: { ok: false, error: '只能编辑 dsh-agent-instructions 会加载的 AGENTS.md / CLAUDE.md 候选文件' } }
  }
  if (typeof content !== 'string') return { status: 400, body: { ok: false, error: 'content 必须是字符串' } }
  if (Buffer.byteLength(content, 'utf8') > MAX_SOURCE_BYTES) {
    return { status: 413, body: { ok: false, error: `内容超过 ${MAX_SOURCE_BYTES} 字节上限` } }
  }
  return enqueueWrite(normalizePath(target.path), () => {
    let stat = null
    try { stat = statSync(target.path) } catch {}
    const exists = stat !== null && stat.isFile()
    if (expectedMtimeMs !== undefined) {
      if (exists) {
        if (typeof expectedMtimeMs !== 'number' || Math.abs(stat.mtimeMs - expectedMtimeMs) > 1) {
          return { status: 409, body: { ok: false, error: 'conflict', exists: true, bytes: stat.size, mtimeMs: stat.mtimeMs } }
        }
      } else if (expectedMtimeMs !== null) {
        return { status: 409, body: { ok: false, error: 'conflict', exists: false } }
      }
    }
    try {
      const written = atomicWrite(target.path, content)
      return { status: 200, body: { ok: true, item: itemFor(target), ...written } }
    } catch (error) {
      return { status: 500, body: { ok: false, error: `写入失败：${error instanceof Error ? error.message : String(error)}` } }
    }
  })
}

/**
 * 已登记的工作区（workspaceRegistry.list()），供设置页切换到其它项目编辑指令文件。
 * 过滤掉家目录、盘符根、DSH home 这类噪音目录。
 */
function workspaceProjects(ctx) {
  const registry = ctx.get?.('workspaceRegistry')
  if (!registry || typeof registry.list !== 'function') return []
  let list = []
  try { list = registry.list() } catch { return [] }
  const home = homedir()
  const dshHome = resolveDshHome()
  const out = []
  for (const item of list ?? []) {
    const p = typeof item?.path === 'string' ? item.path : ''
    if (p === '') continue
    const resolved = resolve(p)
    if (resolved === resolve(home) || resolved === resolve(dshHome)) continue
    if (dirname(resolved) === resolved) continue
    out.push({ path: resolved, title: typeof item.title === 'string' && item.title !== '' ? item.title : basename(resolved) })
  }
  return out
}

export function apply(ctx) {
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: API,
        handler: (req, res) => {
          void (async () => {
            try {
              if (!isLoopbackRequest(req)) return writeJson(res, 403, { ok: false, error: 'loopback only' })
              if (req.method === 'GET') {
                const url = parseUrl(req, API)
                const cwd = url.searchParams.get('cwd') ?? ''
                const view = inspectInstructions(cwd)
                writeJson(res, 200, { ok: true, cwd, ...view, projects: workspaceProjects(ctx) })
                return
              }
              if (req.method === 'POST') {
                const contentType = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
                if (contentType !== 'application/json') {
                  return writeJson(res, 415, { ok: false, error: 'content-type application/json required' })
                }
                const read = await readJsonBody(req)
                if (!read.ok) {
                  return writeJson(res, read.error === 'body-too-large' ? 413 : 400, { ok: false, error: read.error })
                }
                const body = read.body
                if (!body || typeof body !== 'object' || Array.isArray(body)) {
                  return writeJson(res, 400, { ok: false, error: 'JSON body required' })
                }
                const cwd = typeof body.cwd === 'string' ? body.cwd : ''
                if (cwd === '' || !isAbsolute(cwd)) return writeJson(res, 400, { ok: false, error: 'cwd 必填' })
                const result = await saveInstruction(cwd, String(body.path ?? ''), body.content, body.expectedMtimeMs)
                writeJson(res, result.status, result.body)
                return
              }
              writeJson(res, 405, { ok: false, error: 'method not allowed' })
            } catch (error) {
              writeJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
            }
          })()
        },
      }),
    'dsh-memory-hub: instructions route',
  )
}

export default apply
