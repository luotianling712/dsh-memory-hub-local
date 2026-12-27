// 自动会话交接测试：上下文压力触发 nudge、handoff_now 落盘与建会话、客户端轮询路由。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { apply } from '../index.js'
import { readNextActionAuth } from '../packages/auto-handoff/lib/auto-handoff-host.js'

function tempRoots() {
  const root = mkdtempSync(join(tmpdir(), 'dsh-memory-hub-handoff-'))
  const memory = join(root, 'memory')
  const notes = join(root, 'notes')
  mkdirSync(memory, { recursive: true })
  mkdirSync(notes, { recursive: true })
  return { root, memory, notes }
}

async function harness({ pressure = null, tokenMeter = null, registry = null, failPrompt = false, cwdOf = null } = {}) {
  const dirs = tempRoots()
  const tools = []
  const listeners = new Map()
  const routes = []
  const prompts = []
  const creates = []
  const renames = []
  const ctx = {
    tools: { register: (tool) => { tools.push(tool); return () => {} } },
    on: (event, fn) => { listeners.set(event, [...(listeners.get(event) ?? []), fn]); return () => {} },
    effect: (fn) => {
      if (typeof fn !== 'function') return undefined
      const result = fn()
      return typeof result === 'function' ? result : () => {}
    },
    inject: (_services, cb) => { if (typeof cb === 'function') cb(ctx); return () => {} },
    get: (key) => {
      if (key === 'workingDirectory') return { get: (session) => (cwdOf ? cwdOf(session) : dirs.root) }
      if (key === 'tokenMeter') return tokenMeter ?? { contextPressure: () => pressure ?? { pressureTokens: 0, contextWindow: 100 } }
      if (key === 'sessionController') {
        return {
          prompt: async (request) => {
            if (failPrompt) throw new Error('prompt rejected')
            prompts.push(request)
            return { accepted: true }
          },
          create: async (request) => {
            creates.push(request)
            return { sessionId: 'session-new-' + creates.length }
          },
          rename: async (request) => {
            renames.push(request)
            return { title: request.title, seq: 1 }
          },
        }
      }
      if (key === 'workspaceRegistry') return registry ?? undefined
      return undefined
    },
    systemPrompt: { section: () => () => {} },
    webServer: { register: (route) => { routes.push(route); return () => {} } },
    logger: { warn: () => {}, info: () => {}, error: () => {}, debug: () => {} },
  }
  await apply(ctx, {
    memoryDir: dirs.memory,
    notes: { rootDir: dirs.notes },
    recall: { memoryDir: dirs.memory, notesDir: dirs.notes },
    backup: { dir: join(dirs.root, 'vault'), userDataDir: join(dirs.root, 'userdata') },
    handoff: { enabled: true, thresholdRatio: 0.5, thresholdTokens: 0, cooldownMs: 0 },
  })
  return { ...dirs, tools, listeners, routes, prompts, creates, renames, ctx }
}

function emitTurnEnd(h, session) {
  for (const listener of h.listeners.get('session/event') ?? []) {
    listener(session, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  }
}

async function waitFor(predicate, timeoutMs = 4000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('waitFor timed out')
}

function callRoute(route, { method = 'GET', body, headers = {}, url = '/api/memory-hub/handoff' } = {}) {
  const req = {
    method,
    url,
    headers: { host: '127.0.0.1:11878', ...headers },
    socket: { remoteAddress: '127.0.0.1' },
    async *[Symbol.asyncIterator]() {
      if (body !== undefined) yield Buffer.from(JSON.stringify(body))
    },
  }
  let status = 0
  let raw = ''
  const res = {
    writeHead(value) { status = value },
    end(value) { raw = Buffer.isBuffer(value) ? value.toString('utf8') : String(value ?? '') },
  }
  route.handler(req, res)
  return { get status() { return status }, get body() { return raw ? JSON.parse(raw) : undefined } }
}

test('上下文压力达到阈值时向当前会话注入交接指令', async () => {
  const h = await harness({ pressure: { pressureTokens: 60, contextWindow: 100 } })
  const session = { id: 'session-old', header: { cwd: h.root } }
  emitTurnEnd(h, session)
  await waitFor(() => h.prompts.length === 1)
  assert.equal(h.prompts[0].sessionId, 'session-old')
  assert.ok(h.prompts[0].content[0].text.includes('handoff_now'))
  assert.equal(h.creates.length, 0)
})

test('上下文压力未到阈值时不触发交接', async () => {
  const h = await harness({ pressure: { pressureTokens: 30, contextWindow: 100 } })
  emitTurnEnd(h, { id: 'session-low', header: { cwd: h.root } })
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(h.prompts.length, 0)
})

test('handoff_now 保存交接单、创建新会话并暴露待打开状态', async () => {
  const h = await harness()
  const tool = h.tools.find((t) => t.name === 'handoff_now')
  assert.ok(tool, '应注册 handoff_now')
  const session = { id: 'session-old-1234', header: { cwd: h.root } }
  const result = await tool.execute({ content: '# 交接单\n\n## 任务\n- 测试交接' }, { agent: { session } })
  assert.match(result, /session-new-1/)
  assert.equal(h.creates.length, 1)
  assert.equal(h.creates[0].cwd, h.root)
  assert.equal(h.prompts.length, 1)
  assert.equal(h.prompts[0].sessionId, 'session-new-1')
  assert.ok(h.prompts[0].content[0].text.includes('projects/session-handoff/current.md'))
  assert.equal(h.renames.length, 1)
  assert.equal(h.renames[0].sessionId, 'session-new-1')
  assert.ok(typeof h.renames[0].title === 'string' && h.renames[0].title.length > 0, '应设置非空标题')

  const file = join(h.root, 'projects', 'session-handoff', 'current.md')
  assert.equal(existsSync(file), true)
  const written = readFileSync(file, 'utf8')
  assert.ok(written.includes('测试交接'))
  assert.ok(written.includes('session-old-1234'), '应自动附加旧会话指针')

  const route = h.routes.find((r) => r.path === '/api/memory-hub/handoff')
  assert.ok(route, '应注册 handoff 轮询路由')
  const pending = callRoute(route)
  await waitFor(() => pending.body !== undefined)
  assert.equal(pending.status, 200)
  assert.equal(pending.body.pending.sessionId, 'session-new-1')
  assert.equal(pending.body.pending.sourceSessionId, 'session-old-1234')

  const consumed = callRoute(route, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:11878' },
    body: { action: 'consume', sessionId: 'session-new-1' },
  })
  await waitFor(() => consumed.body !== undefined)
  assert.equal(consumed.body.consumed, true)
  const after = callRoute(route)
  await waitFor(() => after.body !== undefined)
  assert.equal(after.body.pending, null)
})

test('handoff_now 用传入的 title 作新会话标题，不传则从交接单提取', async () => {
  const h = await harness()
  const tool = h.tools.find((t) => t.name === 'handoff_now')
  const session = { id: 'session-old-title', header: { cwd: h.root } }
  const note =
    '# 交接单\n\n## 任务\n- 目标：修复评分系统满分修复门的判定\n- 验收：回归通过\n'
  const r1 = await tool.execute(
    { content: note, title: '评分系统满分修复门判定' },
    { agent: { session } },
  )
  assert.match(r1, /标题「评分系统满分修复门判定」已设置/)
  assert.equal(h.renames[0].title, '评分系统满分修复门判定')

  const h2 = await harness()
  const tool2 = h2.tools.find((t) => t.name === 'handoff_now')
  await tool2.execute({ content: note }, { agent: { session: { id: 'session-old-2', header: { cwd: h2.root } } } })
  assert.equal(h2.renames[0].title, '修复评分系统满分修复门的判定', '未传 title 时从「任务-目标」行提取')
})

test('已交接的旧会话不会再次被提醒', async () => {
  const h = await harness({ pressure: { pressureTokens: 90, contextWindow: 100 } })
  const tool = h.tools.find((t) => t.name === 'handoff_now')
  const session = { id: 'session-old-done', header: { cwd: h.root } }
  await tool.execute({ content: '# 交接单' }, { agent: { session } })
  const before = h.prompts.length
  emitTurnEnd(h, session)
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(h.prompts.length, before)
})

test('v2.11.0：新工作区首次交接自动写入内置模板', async () => {
  const h = await harness()
  const tool = h.tools.find((t) => t.name === 'handoff_now')
  const session = { id: 'session-old-tpl', header: { cwd: h.root } }
  await tool.execute({ content: '# 交接单\n\n## 任务\n- 目标：测试模板' }, { agent: { session } })
  const template = join(h.root, 'projects', 'session-handoff', 'template.md')
  assert.equal(existsSync(template), true, '应写入内置模板')
  const text = readFileSync(template, 'utf8')
  assert.ok(text.includes('## 已否决方案') && text.includes('## 常驻约束引用'), '模板字段应完整')
})

test('v2.11.0：待打开会话按 cwd 隔离，一个工作区看不到另一个的 pending', async () => {
  const dirA = mkdtempSync(join(tmpdir(), 'dsh-handoff-A-'))
  const dirB = mkdtempSync(join(tmpdir(), 'dsh-handoff-B-'))
  const h = await harness({ cwdOf: (s) => (s.cwdKey === 'A' ? dirA : dirB) })
  const tool = h.tools.find((t) => t.name === 'handoff_now')
  await tool.execute({ content: '# 交接单' }, { agent: { session: { id: 'old-A', cwdKey: 'A', header: { cwd: dirA } } } })
  await tool.execute({ content: '# 交接单' }, { agent: { session: { id: 'old-B', cwdKey: 'B', header: { cwd: dirB } } } })
  const route = h.routes.find((r) => r.path === '/api/memory-hub/handoff')

  const forA = callRoute(route, { url: '/api/memory-hub/handoff?cwd=' + encodeURIComponent(dirA) })
  await waitFor(() => forA.body !== undefined)
  assert.equal(forA.body.pending.sessionId, 'session-new-1', 'A 工作区拿到自己的会话')
  const forB = callRoute(route, { url: '/api/memory-hub/handoff?cwd=' + encodeURIComponent(dirB) })
  await waitFor(() => forB.body !== undefined)
  assert.equal(forB.body.pending.sessionId, 'session-new-2', 'B 工作区拿到自己的会话')

  // A 消费自己的会话后，A 看不到 pending，B 仍然看得到。
  const consumedA = callRoute(route, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:11878' },
    body: { action: 'consume', sessionId: 'session-new-1' },
  })
  await waitFor(() => consumedA.body !== undefined)
  assert.equal(consumedA.body.consumed, true)
  const afterA = callRoute(route, { url: '/api/memory-hub/handoff?cwd=' + encodeURIComponent(dirA) })
  await waitFor(() => afterA.body !== undefined)
  assert.equal(afterA.body.pending, null)
  const afterB = callRoute(route, { url: '/api/memory-hub/handoff?cwd=' + encodeURIComponent(dirB) })
  await waitFor(() => afterB.body !== undefined)
  assert.equal(afterB.body.pending.sessionId, 'session-new-2', 'A 消费不影响 B')
})

test('handoff 设置可通过路由读取、修改、重置并立即生效', async () => {
  const h = await harness()
  const route = h.routes.find((r) => r.path === '/api/memory-hub/handoff')
  assert.ok(route)
  const initial = callRoute(route)
  await waitFor(() => initial.body !== undefined)
  assert.equal(initial.body.config.enabled, true)
  assert.equal(initial.body.config.thresholdRatio, 0.5)
  assert.equal(initial.body.config.thresholdTokens, 0)

  const saved = callRoute(route, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:11878' },
    body: { action: 'config', patch: { thresholdRatio: 0.3, thresholdTokens: 70000, cooldownMs: 1000, enabled: true } },
  })
  await waitFor(() => saved.body !== undefined)
  assert.equal(saved.status, 200)
  assert.equal(saved.body.ok, true)
  assert.equal(saved.body.config.thresholdRatio, 0.3)
  assert.equal(saved.body.config.thresholdTokens, 70000)
  // v2.1.0：交接设置写入统一的 hub-settings.json（handoff* 字段），不再写 handoff.json。
  const persisted = JSON.parse(readFileSync(join(h.memory, 'hub-settings.json'), 'utf8'))
  assert.equal(persisted.handoffThresholdRatio, 0.3)
  assert.equal(persisted.handoffThresholdTokens, 70000)
  assert.equal(persisted.handoffCooldownMs, 1000)
  assert.equal(persisted.handoffEnabled, true)
  assert.equal(existsSync(join(h.memory, 'handoff.json')), false, '新版本不再创建 handoff.json 旁车')
  assert.equal(saved.body.sources.thresholdRatio, 'override')

  const reset = callRoute(route, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:11878' },
    body: { action: 'config', patch: { thresholdRatio: null, thresholdTokens: null, cooldownMs: null, enabled: null } },
  })
  await waitFor(() => reset.body !== undefined)
  assert.equal(reset.status, 200)
  assert.equal(reset.body.config.thresholdRatio, 0.5)
  assert.equal(reset.body.config.thresholdTokens, 0)
  // v2.1.0：旧 profile 的显式 cooldownMs=0 已迁为覆盖值；null 恢复的是内置默认 600000。
  assert.equal(reset.body.config.cooldownMs, 600000)
  assert.equal(reset.body.sources.cooldownMs, 'default')

  const bad = callRoute(route, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:11878' },
    body: { action: 'config', patch: { thresholdRatio: 9 } },
  })
  await waitFor(() => bad.body !== undefined)
  assert.equal(bad.status, 400)
  assert.equal(bad.body.ok, false)
})

test('handoff 路由 full 视图返回当前交接单与历史', async () => {
  const h = await harness()
  const dir = join(h.root, 'projects', 'session-handoff')
  mkdirSync(join(dir, 'history'), { recursive: true })
  writeFileSync(join(dir, 'current.md'), '# 当前交接单\n', 'utf8')
  writeFileSync(join(dir, 'history', 'current-old.md'), '# 旧交接单\n', 'utf8')
  const route = h.routes.find((r) => r.path === '/api/memory-hub/handoff')
  const req = {
    method: 'GET',
    url: `/api/memory-hub/handoff?view=full&cwd=${encodeURIComponent(h.root)}`,
    headers: { host: '127.0.0.1:11878' },
    socket: { remoteAddress: '127.0.0.1' },
  }
  let status = 0
  let raw = ''
  const res = { writeHead(v) { status = v }, end(v) { raw = String(v ?? '') } }
  route.handler(req, res)
  await waitFor(() => raw !== '')
  const body = JSON.parse(raw)
  assert.equal(status, 200)
  assert.equal(body.handoff.current, '# 当前交接单\n')
  assert.equal(body.handoff.history.length, 1)
  assert.equal(body.handoff.history[0].name, 'current-old.md')
})

test('handoff_now 首条提示注入失败时仍登记待打开会话，不产生孤儿', async () => {
  const h = await harness({ failPrompt: true })
  const tool = h.tools.find((t) => t.name === 'handoff_now')
  const session = { id: 'session-old-promptfail', header: { cwd: h.root } }
  const result = await tool.execute({ content: '# 交接单' }, { agent: { session } })
  assert.equal(h.creates.length, 1)
  assert.match(result, /session-new-1/)
  assert.match(result, /首条交接提示注入失败/)
  const route = h.routes.find((r) => r.path === '/api/memory-hub/handoff')
  const pending = callRoute(route)
  await waitFor(() => pending.body !== undefined)
  assert.equal(pending.body.pending.sessionId, 'session-new-1')
})

test('新会话创建成功后 prompt 失败也会触发界面切换', async () => {
  const h = await harness({ failPrompt: true })
  const tool = h.tools.find((t) => t.name === 'handoff_now')
  const session = { id: 'session-old-fail2', header: { cwd: h.root } }
  await tool.execute({ content: '# 交接单' }, { agent: { session } })
  const route = h.routes.find((r) => r.path === '/api/memory-hub/handoff')
  const pending = callRoute(route)
  await waitFor(() => pending.body !== undefined)
  assert.equal(pending.body.pending.sourceSessionId, 'session-old-fail2')
})

test('handoff 路由拒绝跨站请求', async () => {
  const h = await harness()
  const route = h.routes.find((r) => r.path === '/api/memory-hub/handoff')
  const req = {
    method: 'GET',
    url: '/api/memory-hub/handoff',
    headers: { host: '127.0.0.1:11878', 'sec-fetch-site': 'cross-site' },
    socket: { remoteAddress: '127.0.0.1' },
  }
  let status = 0
  let raw = ''
  const res = { writeHead(v) { status = v }, end(v) { raw = String(v ?? '') } }
  route.handler(req, res)
  await waitFor(() => raw !== '')
  assert.equal(status, 403)
})

test('handoff_now 带上 cwd 所属工作区与 agent preset', async () => {
  const registry = {
    calls: [],
    resolveByPath: async (path) => {
      registry.calls.push(path)
      return { id: 'ws-1', title: 'demo-workspace' }
    },
  }
  const h = await harness({ registry })
  const tool = h.tools.find((t) => t.name === 'handoff_now')
  const session = { id: 'session-ws', header: { cwd: h.root, agentPreset: 'desktop' } }
  const result = await tool.execute({ content: '# 交接单\n\n## 任务\n- 工作区' }, { agent: { session } })
  assert.equal(h.creates.length, 1)
  // session.create 拒绝同时给 workspaceId 与 cwd，只能二选一
  assert.equal(h.creates[0].workspaceId, 'ws-1', '新会话应带 workspaceId，避免落进未分组')
  assert.equal(h.creates[0].cwd, undefined, '带 workspaceId 时不能再传 cwd')
  assert.equal(h.creates[0].agentPreset, 'desktop', '应沿用当前会话的 agent preset')
  assert.deepEqual(registry.calls, [h.root])
  assert.match(result, /demo-workspace/)
})

test('工作区解析失败时降级为只传 cwd', async () => {
  const registry = {
    resolveByPath: async () => {
      throw new Error('realpath failed')
    },
  }
  const h = await harness({ registry })
  const tool = h.tools.find((t) => t.name === 'handoff_now')
  const session = { id: 'session-nost', header: { cwd: h.root } }
  const result = await tool.execute({ content: '# 交接单' }, { agent: { session } })
  assert.equal(h.creates.length, 1)
  assert.equal(h.creates[0].workspaceId, undefined)
  assert.equal(h.creates[0].cwd, h.root)
  assert.match(result, /session-new-1/)
  assert.doesNotMatch(result, /已归入工作区/)
})

test('工作区服务缺失时同样不传 workspaceId', async () => {
  const h = await harness()
  const tool = h.tools.find((t) => t.name === 'handoff_now')
  const session = { id: 'session-no-svc', header: { cwd: h.root } }
  await tool.execute({ content: '# 交接单' }, { agent: { session } })
  assert.equal(h.creates[0].workspaceId, undefined)
  assert.equal(h.creates[0].cwd, h.root, '没有工作区时回退到 cwd')
})

test('attach 路由把未分组的历史会话挂回工作区', async () => {
  const attached = []
  const registry = {
    resolveByPath: async () => ({
      id: 'ws-1',
      title: 'demo-workspace',
      attachSession: async (id) => { attached.push(id) },
    }),
  }
  const h = await harness({ registry })
  const route = h.routes.find((r) => r.path === '/api/memory-hub/handoff')
  const ok = callRoute(route, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:11878' },
    body: { action: 'attach', cwd: h.root, sessionId: 'session-orphan' },
  })
  await waitFor(() => ok.body !== undefined)
  assert.equal(ok.status, 200)
  assert.equal(ok.body.ok, true)
  assert.equal(ok.body.workspaceId, 'ws-1')
  assert.deepEqual(attached, ['session-orphan'])

  const missing = callRoute(route, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:11878' },
    body: { action: 'attach', cwd: h.root },
  })
  await waitFor(() => missing.body !== undefined)
  assert.equal(missing.status, 400)
  assert.match(missing.body.error, /sessionId/)
})

test('attach 遇到 header cwd 不匹配时把宿主错误原样返回', async () => {
  const registry = {
    resolveByPath: async () => ({
      id: 'ws-1',
      title: 'demo-workspace',
      attachSession: async () => { throw new Error('its cwd resolves to X:\\elsewhere') },
    }),
  }
  const h = await harness({ registry })
  const route = h.routes.find((r) => r.path === '/api/memory-hub/handoff')
  const bad = callRoute(route, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:11878' },
    body: { action: 'attach', cwd: h.root, sessionId: 'session-elsewhere' },
  })
  await waitFor(() => bad.body !== undefined)
  assert.equal(bad.status, 400)
  assert.equal(bad.body.ok, false)
  assert.match(bad.body.error, /elsewhere/)
})

// D-001 修复：自动交接必须尊重交接单的授权状态，不得把「需授权」的动作当成已确认（历史事故：S-022 被自动越过）。
test('readNextActionAuth：只认「下一步第一个动作」节的显式标记', () => {
  const granted = '## 任务\n- 目标：x\n\n## 下一步第一个动作\n- `auth: granted`（用户已授权）\n- 跑自检\n'
  assert.equal(readNextActionAuth(granted), 'granted')
  const required = '## 下一步第一个动作\n- `auth: required` 改插件代码\n## 旧会话指针\n- auth: granted\n'
  assert.equal(readNextActionAuth(required), 'required')
  // 自然语言「需用户授权」也算需授权（历史交接单写法）。
  assert.equal(readNextActionAuth('## 下一步第一个动作\n- 该动作需用户授权\n'), 'required')
  // 两种标记同时出现按 required（保守）。
  assert.equal(readNextActionAuth('## 下一步第一个动作\n- auth: granted 读文件\n- auth: required 改代码\n'), 'required')
  // 没有标记、没有该节：都按 unmarked 交给调用方保守处理。
  assert.equal(readNextActionAuth('## 下一步第一个动作\n- 跑自检\n'), 'unmarked')
  assert.equal(readNextActionAuth('## 任务\n- 目标：x\n'), 'unmarked')
  assert.equal(readNextActionAuth(''), 'unmarked')
  // 自然语言「用户已授权」不算显式 granted：没有 auth: granted 标记就按保守口径判 unmarked（宁可多问一次）。
  assert.equal(readNextActionAuth('## 下一步第一个动作\n- 用户已授权，直接做\n'), 'unmarked')
})

test('handoff_now 对 auth: required 的交接单注入「须确认」而不是「直接执行」', async () => {
  const h = await harness()
  const tool = h.tools.find((t) => t.name === 'handoff_now')
  const session = { id: 'session-auth-required', header: { cwd: h.root } }
  await tool.execute({
    content: '# 交接单\n\n## 任务\n- 目标：改插件\n\n## 下一步第一个动作\n- `auth: required` 改 auto-handoff 注入层\n',
  }, { agent: { session } })
  assert.equal(h.prompts.length, 1)
  const text = h.prompts[0].content[0].text
  assert.match(text, /请求确认|须用户确认/)
  assert.doesNotMatch(text, /直接执行/)
})

test('handoff_now 对 auth: granted 的交接单保持直接执行', async () => {
  const h = await harness()
  const tool = h.tools.find((t) => t.name === 'handoff_now')
  const session = { id: 'session-auth-granted', header: { cwd: h.root } }
  await tool.execute({
    content: '# 交接单\n\n## 任务\n- 目标：继续\n\n## 下一步第一个动作\n- `auth: granted` 跑自检\n',
  }, { agent: { session } })
  assert.match(h.prompts[0].content[0].text, /直接执行/)
})

test('handoff_now 对未标注授权状态的交接单按保守口径要求确认', async () => {
  const h = await harness()
  const tool = h.tools.find((t) => t.name === 'handoff_now')
  const session = { id: 'session-auth-unmarked', header: { cwd: h.root } }
  await tool.execute({
    content: '# 交接单\n\n## 任务\n- 目标：未知授权\n\n## 下一步第一个动作\n- 跑自检\n',
  }, { agent: { session } })
  const text = h.prompts[0].content[0].text
  assert.match(text, /请求确认|须用户确认/)
  assert.doesNotMatch(text, /直接执行/)
})
