// 新增能力测试：会话历史检索（sessionQuery 路由与工具）、会话指令（AGENTS.md 链）读写、
// 以及压缩摘要事件沉淀进记忆。全部用最小 fake ctx，不启动宿主。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { apply } from '../index.js'

function fakeCtx(services = {}) {
  const tools = []
  const listeners = new Map()
  const routes = []
  const ctx = {
    tools: { register: (tool) => { tools.push(tool); return () => {} } },
    on: (event, fn) => {
      listeners.set(event, [...(listeners.get(event) ?? []), fn])
      return () => {}
    },
    effect: (fn) => {
      if (typeof fn !== 'function') return undefined
      const result = fn()
      if (result && typeof result.next === 'function') {
        const first = result.next()
        if (first.done === false && typeof first.value === 'function') return first.value
        return () => {}
      }
      return typeof result === 'function' ? result : () => {}
    },
    inject: (_services, cb) => {
      if (typeof cb === 'function') cb(ctx)
      return () => {}
    },
    get: (key) => services[key],
    systemPrompt: { section: () => {} },
    webServer: {
      register: (route) => {
        routes.push(route)
        return () => {}
      },
    },
    logger: { warn: () => {}, info: () => {}, error: () => {}, debug: () => {} },
  }
  return { ctx, tools, listeners, routes }
}

async function mount(services = {}) {
  const root = mkdtempSync(join(tmpdir(), 'dsh-memory-hub-new-'))
  const memory = join(root, 'memory')
  const notes = join(root, 'notes')
  const dshHome = join(root, 'dsh-home')
  mkdirSync(memory, { recursive: true })
  mkdirSync(notes, { recursive: true })
  mkdirSync(dshHome, { recursive: true })
  // 会话查看记录等宿主存储也落到临时目录，避免写进真实 ~/.dsh
  process.env.DSH_HOME = dshHome
  const harness = fakeCtx(services)
  await apply(harness.ctx, { memoryDir: memory, notes: { rootDir: notes }, recall: { memoryDir: memory, notesDir: notes }, backup: { dir: join(root, 'vault'), userDataDir: join(root, 'userdata') } })
  return { root, memory, notes, ...harness }
}

async function waitFor(predicate, timeoutMs = 2000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const value = predicate()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 15))
  }
  return undefined
}

async function callRoute(route, { method = 'GET', url, headers = {}, body } = {}) {
  const req = {
    method,
    url: url ?? route.path,
    headers: { host: '127.0.0.1:11878', ...headers },
    socket: { remoteAddress: '127.0.0.1' },
  }
  if (body !== undefined) {
    req[Symbol.asyncIterator] = async function* () {
      yield Buffer.from(JSON.stringify(body), 'utf8')
    }
  }
  let status = 0
  let raw = ''
  const res = {
    writeHead(value) { status = value },
    end(value) { raw = String(value ?? '') },
  }
  route.handler(req, res)
  await waitFor(() => raw !== '')
  return { status, body: raw === '' ? null : JSON.parse(raw) }
}

function findFile(dir, name, depth = 0) {
  if (depth > 6) return null
  let entries
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return null }
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isFile() && entry.name === name) return full
    if (entry.isDirectory()) {
      const found = findFile(full, name, depth + 1)
      if (found) return found
    }
  }
  return null
}

test('新增会话历史与指令编辑的工具和路由', async () => {
  const h = await mount()
  const names = h.tools.map((tool) => tool.name)
  for (const expected of ['session_history_search', 'session_history_events', 'session_history_read']) {
    assert.ok(names.includes(expected), 'missing tool: ' + expected)
  }
  for (const path of [
    '/api/memory-hub/sessions',
    '/api/memory-hub/sessions/events',
    '/api/memory-hub/sessions/read',
    '/api/memory-hub/sessions/recent',
    '/api/memory-hub/instructions',
  ]) {
    assert.ok(h.routes.some((route) => route.path === path), 'missing route: ' + path)
  }
})

test('会话指令编辑器只能读写候选指令文件，并能新建工作区 AGENTS.md', async () => {
  const h = await mount()
  const route = h.routes.find((r) => r.path === '/api/memory-hub/instructions')
  const cwd = join(h.root, 'work')
  mkdirSync(cwd, { recursive: true })
  const target = join(cwd, 'AGENTS.md')

  const listed = await callRoute(route, { url: '/api/memory-hub/instructions?cwd=' + encodeURIComponent(cwd) })
  assert.equal(listed.status, 200)
  assert.equal(listed.body.ok, true)
  const entry = listed.body.items.find((item) => item.path === target)
  assert.ok(entry, '应列出 cwd 下的 AGENTS.md（即使未创建）')
  assert.equal(entry.exists, false)

  const saved = await callRoute(route, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: { cwd, path: target, content: '# 指令\n- 中文回答\n' },
  })
  assert.equal(saved.status, 200)
  assert.equal(saved.body.ok, true)
  assert.equal(readFileSync(target, 'utf8'), '# 指令\n- 中文回答\n')

  const relisted = await callRoute(route, { url: '/api/memory-hub/instructions?cwd=' + encodeURIComponent(cwd) })
  const again = relisted.body.items.find((item) => item.path === target)
  assert.equal(again.exists, true)
  assert.equal(again.content, '# 指令\n- 中文回答\n')

  // 乐观锁：带上旧 mtime 再保存应 409，磁盘内容保持不变
  const conflict = await callRoute(route, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: { cwd, path: target, content: '陈旧写入', expectedMtimeMs: again.mtimeMs - 1000 },
  })
  assert.equal(conflict.status, 409)
  assert.equal(conflict.body.error, 'conflict')
  assert.equal(readFileSync(target, 'utf8'), '# 指令\n- 中文回答\n')

  const forced = await callRoute(route, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: { cwd, path: target, content: '覆盖写入\n', expectedMtimeMs: again.mtimeMs },
  })
  assert.equal(forced.status, 200)
  assert.equal(readFileSync(target, 'utf8'), '覆盖写入\n')

  const noType = await callRoute(route, {
    method: 'POST',
    body: { cwd, path: target, content: 'x' },
  })
  assert.equal(noType.status, 415)

  const rejected = await callRoute(route, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: { cwd, path: join(cwd, 'not-an-instruction.txt'), content: 'x' },
  })
  assert.equal(rejected.status, 400)
  assert.equal(rejected.body.ok, false)
  assert.equal(existsSync(join(cwd, 'not-an-instruction.txt')), false)
})

test('会话指令视图按加载器规则算预算与同组去重', async () => {
  const h = await mount()
  const route = h.routes.find((r) => r.path === '/api/memory-hub/instructions')
  const cwd = join(h.root, 'proj')
  mkdirSync(cwd, { recursive: true })
  writeFileSync(join(cwd, 'AGENTS.md'), '同一段指令\n', 'utf8')
  writeFileSync(join(cwd, 'CLAUDE.md'), '  同一段指令  \n\n', 'utf8')
  writeFileSync(join(cwd, 'AGENTS.local.md'), '本地叠加层\n', 'utf8')
  const listed = await callRoute(route, { url: '/api/memory-hub/instructions?cwd=' + encodeURIComponent(cwd) })
  assert.equal(listed.status, 200)
  assert.equal(listed.body.budgetBytes, 65536)
  const agents = listed.body.items.find((item) => item.path === join(cwd, 'AGENTS.md'))
  const claude = listed.body.items.find((item) => item.path === join(cwd, 'CLAUDE.md'))
  const local = listed.body.items.find((item) => item.path === join(cwd, 'AGENTS.local.md'))
  assert.equal(agents.dedupWith, undefined)
  assert.equal(claude.dedupWith, join(cwd, 'AGENTS.md'), 'trim 后内容相同应标为重复')
  assert.equal(local.dedupWith, undefined)
  assert.equal(listed.body.projectBytes, Buffer.byteLength('同一段指令\n', 'utf8') + Buffer.byteLength('本地叠加层\n', 'utf8'))
})

test('会话指令视图附带已登记工作区，可切换目标项目', async () => {
  const h = await mount({
    workspaceRegistry: {
      list: () => [
        { path: 'C:\\fake\\proj-a', title: 'proj-a' },
        { path: 'C:\\fake\\root', title: 'root' },
      ],
    },
  })
  const route = h.routes.find((r) => r.path === '/api/memory-hub/instructions')
  const listed = await callRoute(route, { url: '/api/memory-hub/instructions?cwd=' + encodeURIComponent(h.root) })
  assert.equal(listed.status, 200)
  assert.equal(listed.body.projects.length, 2)
  assert.equal(listed.body.projects[0].path, 'C:\\fake\\proj-a')
  assert.equal(listed.body.projects[0].title, 'proj-a')
})

test('会话历史路由按工作区检索并拒绝跨工作区读取', async () => {
  const workCwd = 'C:\\fake\\work'
  const otherCwd = 'C:\\fake\\other'
  const headerA = { id: 'session-a', cwd: workCwd, createdAt: 2000 }
  const headerC = { id: 'session-c', cwd: otherCwd, createdAt: 3000 }
  const records = [
    { header: headerA, live: false, persisted: true, bestMatch: { seq: 3, type: 'assistant/message', time: 2000, surface: 'current', snippet: 'remember the token' } },
    { header: headerC, live: false, persisted: true, bestMatch: { seq: 1, type: 'user/message', time: 3000, surface: 'current', snippet: 'other token' } },
  ]
  const sessionQuery = {
    async searchSessions(request) {
      assert.equal(request.query, 'token')
      const filters = request.sessionFilters
      return { items: records.filter((record) => !filters || filters[0].values.includes(record.header.cwd)) }
    },
    async listSessions() { return records },
    async readTitleSnapshots(ids) {
      return ids.map((id) => ({
        sessionId: id,
        status: 'fulfilled',
        value: { session: id === headerA.id ? headerA : headerC, title: { title: '标题 ' + id } },
      }))
    },
    async searchEvents({ sessionId }) {
      if (sessionId === headerA.id) {
        return { session: headerA, items: [{ seq: 3, type: 'assistant/message', time: 2000, surface: 'current', snippet: 'remember the token' }] }
      }
      return { session: headerC, items: [{ seq: 1, type: 'user/message', time: 3000, surface: 'current', snippet: 'other token' }] }
    },
    async readEvent({ sessionId, seq }) {
      const header = sessionId === headerA.id ? headerA : headerC
      return {
        session: header,
        target: {
          seq,
          type: 'assistant/message',
          time: 2000,
          data: { message: { content: [{ type: 'text', text: sessionId === headerA.id ? 'remember the token' : 'other token' }] } },
        },
        events: [],
        startSeq: seq,
        endSeq: seq,
      }
    },
    async readSurface(sessionId) {
      const header = sessionId === headerA.id ? headerA : headerC
      return { session: header, events: [{ seq: 3, type: 'assistant/message', time: 2000, data: { message: { content: [{ type: 'text', text: 'recent text' }] } } }] }
    },
  }
  const h = await mount({ sessionQuery })
  const search = h.routes.find((r) => r.path === '/api/memory-hub/sessions')
  const events = h.routes.find((r) => r.path === '/api/memory-hub/sessions/events')
  const read = h.routes.find((r) => r.path === '/api/memory-hub/sessions/read')
  const recent = h.routes.find((r) => r.path === '/api/memory-hub/sessions/recent')

  const cw = '&cwd=' + encodeURIComponent(workCwd)
  const found = await callRoute(search, { url: '/api/memory-hub/sessions?q=token' + cw })
  assert.equal(found.status, 200)
  assert.equal(found.body.items.length, 1)
  assert.equal(found.body.items[0].id, 'session-a')
  assert.equal(found.body.items[0].title, '标题 session-a')
  assert.equal(found.body.items[0].bestMatch.snippet, 'remember the token')

  const recentOk = await callRoute(events, { url: '/api/memory-hub/sessions/events?sessionId=session-a&q=token' + cw })
  assert.equal(recentOk.status, 200)
  assert.equal(recentOk.body.items[0].seq, 3)

  const cross = await callRoute(events, { url: '/api/memory-hub/sessions/events?sessionId=session-c&q=token' + cw })
  assert.equal(cross.status, 403)

  const detail = await callRoute(read, { url: '/api/memory-hub/sessions/read?sessionId=session-a&seq=3' + cw })
  assert.equal(detail.status, 200)
  assert.equal(detail.body.target.text, 'remember the token')

  const crossRead = await callRoute(read, { url: '/api/memory-hub/sessions/read?sessionId=session-c&seq=3' + cw })
  assert.equal(crossRead.status, 403)

  const tail = await callRoute(recent, { url: '/api/memory-hub/sessions/recent?sessionId=session-a' + cw })
  assert.equal(tail.status, 200)
  assert.equal(tail.body.events[0].text, 'recent text')

  // 非法 cwd（非空、非绝对路径）应报 400，不能当成「全部工作区」放开
  for (const r of [search, events, read, recent]) {
    const bad = await callRoute(r, { url: r.path + '?sessionId=session-a&seq=3&q=token&cwd=not-absolute' })
    assert.equal(bad.status, 400, r.path + ' 应拒绝非法 cwd')
  }
  // 空 cwd 仍表示不限范围
  const allWorkspaces = await callRoute(search, { url: '/api/memory-hub/sessions?q=token' })
  assert.equal(allWorkspaces.status, 200)
  assert.equal(allWorkspaces.body.items.length, 2)

  // 模型工具：只返回当前工作区、排除当前会话
  const searchTool = h.tools.find((tool) => tool.name === 'session_history_search')
  const eventsTool = h.tools.find((tool) => tool.name === 'session_history_events')
  const readTool = h.tools.find((tool) => tool.name === 'session_history_read')
  const exec = { agent: { session: { id: 'session-current', header: { cwd: workCwd } } } }
  const output = await searchTool.execute({ query: 'token' }, exec)
  assert.match(output, /session-a/)
  assert.doesNotMatch(output, /session-c/)

  // events / read 也必须排除当前会话与 subagent 会话
  const sameCwdSub = {
    header: { id: 'session-sub', cwd: workCwd, origin: 'subagent' },
    items: [],
    events: [],
    target: { seq: 3, type: 'assistant/message', time: 2000, data: { message: { content: [{ type: 'text', text: 'sub' }] } } },
    startSeq: 3,
    endSeq: 3,
  }
  const subQuery = {
    searchEvents: async () => ({ session: sameCwdSub.header, items: [{ seq: 3, type: 'assistant/message', time: 2000, snippet: 'sub' }] }),
    readEvent: async () => ({ ...sameCwdSub, session: sameCwdSub.header }),
  }
  const h2 = await mount({ sessionQuery: subQuery })
  const t2 = (name) => h2.tools.find((tool) => tool.name === name)
  const selfExec = { agent: { session: { id: 'session-sub', header: { cwd: workCwd } } } }
  const subEvents = await t2('session_history_events').execute({ sessionId: 'session-sub', query: 'sub' }, exec)
  assert.match(subEvents, /subagent/)
  const subRead = await t2('session_history_read').execute({ sessionId: 'session-sub', seq: 3 }, exec)
  assert.match(subRead, /subagent/)
  const selfRead = await t2('session_history_read').execute({ sessionId: 'session-sub', seq: 3 }, selfExec)
  assert.match(selfRead, /当前会话自身/)
  const subEventsSelf = await t2('session_history_events').execute({ sessionId: 'session-sub', query: 'sub' }, selfExec)
  assert.match(subEventsSelf, /当前会话自身/)
  assert.ok(eventsTool && readTool)
})

test('compaction/summary 不再把摘要写进记忆库', async () => {
  const h = await mount()
  const cwd = join(h.root, 'proj')
  mkdirSync(cwd, { recursive: true })
  const session = { id: 'session-abcdef12-0000', header: { cwd } }
  const listeners = h.listeners.get('session/event') ?? []
  assert.ok(listeners.length > 0)
  for (const listener of listeners) {
    listener(session, {
      type: 'compaction/summary',
      seq: 42,
      time: Date.now(),
      data: { summary: [{ type: 'text', text: '# Checkpoint\n- 已完成 A 项' }] },
    })
  }
  await new Promise((resolve) => setTimeout(resolve, 80))
  assert.equal(findFile(h.memory, 'compaction-abcdef12.md'), null, '压缩摘要不应再写成记忆文件')
})

test('compaction/summary 触发一次记忆自检提醒', async () => {
  const injected = []
  const h = await mount({ agents: { get: () => ({ inject: (message) => injected.push(message) }) } })
  const cwd = join(h.root, 'proj')
  mkdirSync(cwd, { recursive: true })
  const events = [{
    type: 'assistant/message',
    seq: 1,
    time: Date.now(),
    data: { message: { content: [{ type: 'text', text: '这套取数流程必须走 `frobnicateWidget(42)`，否则会漏项。' }] } },
  }]
  const session = { id: 'session-compact01', header: { cwd }, snapshotEvents: () => events }
  const listeners = h.listeners.get('session/event') ?? []
  for (const listener of listeners) {
    listener(session, { type: 'compaction/summary', seq: 9, time: Date.now(), data: { summary: [{ type: 'text', text: '摘要' }] } })
  }
  const message = await waitFor(() => injected.find((item) => String(item?.content?.[0]?.text ?? '').includes('压缩')))
  assert.ok(message, '压缩时点应注入一条自检提醒')
  const text = String(message.content[0].text)
  assert.match(text, /\[记忆自检\]/)
  assert.match(text, /frobnicateWidget/)
  assert.match(String(message.source?.kind ?? ''), /dsh-recall-check/)
})
