// v0.3.24：user 级记忆开关、自动固化 token 上限、自检三开关接入运行时设置。
// 全部用最小 fake ctx，不启动宿主。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { apply } from '../index.js'
import { apply as autoMemory } from '../packages/auto-memory/lib/auto-memory-host.js'
import { AUTO_MEMORY_SETTING_KEYS, HUB_SETTING_FIELDS, createHubSettings } from 'dsh-memory-hub-core/hub-settings'
import { readRecallUsage, summarizeRecallUsage } from 'dsh-memory-hub-core/recall-usage'
import { renderReport } from '../packages/recall-check/lib/recall-check-host.js'

function fakeCtx(services = {}) {
  const tools = []
  const listeners = new Map()
  const routes = []
  const ctx = {
    tools: { register: (tool) => { tools.push(tool); return () => {} }, get: (name) => tools.find((tool) => tool.name === name) },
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
    inject: (_services, cb) => { if (typeof cb === 'function') cb(ctx); return () => {} },
    get: (key) => services[key],
    systemPrompt: { section: () => {} },
    webServer: { register: (route) => { routes.push(route); return () => {} } },
    logger: { warn: () => {}, info: () => {}, error: () => {}, debug: () => {} },
  }
  return { ctx, tools, listeners, routes }
}

async function mount(overrides = {}, services = {}) {
  const root = mkdtempSync(join(tmpdir(), 'dsh-memory-hub-runtime-'))
  const memory = join(root, 'memory')
  const notes = join(root, 'notes')
  const dshHome = join(root, 'dsh-home')
  mkdirSync(memory, { recursive: true })
  mkdirSync(notes, { recursive: true })
  mkdirSync(join(dshHome, 'storages'), { recursive: true })
  const oldEnv = process.env.DSH_HOME
  process.env.DSH_HOME = dshHome
  // 便捷入口：需要覆盖 hub 设置（hub-settings.json）时用它，避免把设置字段混进模块 config。
  if (overrides.hubSettings) {
    writeFileSync(join(memory, 'hub-settings.json'), JSON.stringify(overrides.hubSettings), 'utf8')
    const { hubSettings: _ignored, ...rest } = overrides
    overrides = rest
  }
  const harness = fakeCtx(services)
  await apply(harness.ctx, {
    ...overrides,
    memoryDir: memory,
    notes: { rootDir: notes },
    recall: { memoryDir: memory, notesDir: notes, ...(overrides.recall ?? {}) },
    backup: { dir: join(root, 'vault'), userDataDir: join(root, 'userdata') },
  })
  return {
    root, memory, notes, dshHome, ...harness,
    restore: () => { if (oldEnv === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = oldEnv },
  }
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

async function callRoute(route, { method = 'GET', url, body, contentType, headers, remoteAddress } = {}) {
  const req = {
    method,
    url: url ?? route.path,
    headers: { host: '127.0.0.1:11878', ...(contentType ? { 'content-type': contentType } : {}), ...(headers ?? {}) },
    socket: { remoteAddress: remoteAddress ?? '127.0.0.1' },
  }
  if (body !== undefined) {
    req[Symbol.asyncIterator] = async function* () {
      yield Buffer.from(JSON.stringify(body), 'utf8')
    }
  }
  let status = 0
  let raw = ''
  const res = { writeHead(value) { status = value }, end(value) { raw = String(value ?? '') } }
  route.handler(req, res)
  await waitFor(() => raw !== '')
  return { status, body: raw === '' ? null : JSON.parse(raw) }
}

const NEW_FIELDS = {
  enableUserScope: true,
  autoSummarizeMaxTokens: 2048,
  recallEnabled: true,
  recallInjectReminder: true,
  recallDedupe: true,
}

test('v0.3.24：新增 5 项运行时设置——默认值/范围/类型校验/持久化/null 恢复默认', async () => {
  const h = await mount()
  try {
    const route = h.routes.find((r) => r.path === '/api/memory-hub/settings')
    const g = await callRoute(route)
    assert.equal(g.status, 200)
    for (const [key, value] of Object.entries(NEW_FIELDS)) assert.equal(g.body.values[key], value, key)
    assert.equal(g.body.fields.autoSummarizeMaxTokens.kind, 'integer')
    assert.equal(g.body.fields.autoSummarizeMaxTokens.min, 64)
    assert.equal(g.body.fields.autoSummarizeMaxTokens.max, 131072)
    assert.equal(g.body.fields.autoSummarizeMaxTokens.step, 64)

    for (const bad of [
      { autoSummarizeMaxTokens: 63 },
      { autoSummarizeMaxTokens: 131073 },
      { autoSummarizeMaxTokens: 2048.5 },
      { enableUserScope: 'yes' },
      { recallEnabled: 1 },
      { recallInjectReminder: 'false' },
    ]) {
      const r = await callRoute(route, { method: 'POST', body: { patch: bad } })
      assert.equal(r.status, 400, JSON.stringify(bad))
    }

    const patch = {
      enableUserScope: false,
      autoSummarizeMaxTokens: 4096,
      recallEnabled: false,
      recallInjectReminder: false,
      recallDedupe: false,
    }
    const saved = await callRoute(route, { method: 'POST', body: { patch } })
    assert.equal(saved.status, 200)
    for (const [key, value] of Object.entries(patch)) assert.equal(saved.body.values[key], value, key)
    const disk = JSON.parse(readFileSync(join(h.memory, 'hub-settings.json'), 'utf8'))
    for (const [key, value] of Object.entries(patch)) assert.equal(disk[key], value, key)

    const reset = await callRoute(route, {
      method: 'POST',
      body: { patch: { enableUserScope: null, autoSummarizeMaxTokens: null, recallEnabled: null, recallInjectReminder: null, recallDedupe: null } },
    })
    assert.equal(reset.status, 200)
    for (const [key, value] of Object.entries(NEW_FIELDS)) assert.equal(reset.body.values[key], value, key)
    const disk2 = JSON.parse(readFileSync(join(h.memory, 'hub-settings.json'), 'utf8'))
    assert.equal(Object.keys(disk2).length, 0)
  } finally {
    h.restore()
  }
})

test('v2.16.0：自动写入命中近义记忆时并入目标而不是跳过', async () => {
  let h
  const agentStub = {
    options: { provider: 'rec-merge-provider', model: 'rec-merge-model' },
    model: { current: () => ({ provider: 'rec-merge-provider', model: 'rec-merge-model' }) },
    session: { id: 'session-rt20', header: { get cwd() { return join(h.root, 'proj') } } },
  }
  h = await mount({ hubSettings: { autoWriteEnabled: true, autoWriteMaxItems: 3 } }, {
    agents: {
      get: () => agentStub,
    },
    llm: {
      stream: async function* () {
        yield {
          type: 'text-delta', index: 0,
          text: JSON.stringify({
            memories: [{
              name: 'merge-auto-target', description: '同主题记忆', type: 'reference',
              body: '同一段正文，用来触发语义重复检测的自动写入测试。',
            }],
            notes: [], skills: [],
          }),
        }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
  })
  try {
    const write = h.tools.find((tool) => tool.name === 'memory_write')
    assert.ok(write, 'memory_write 应已注册')
    const exec = { agent: { session: { id: 'auto-merge-session', header: { cwd: h.memory } } } }
    await write.execute({
      name: 'merge-baseline', description: '同主题记忆', type: 'reference',
      body: '同一段正文，用来触发语义重复检测的自动写入测试。', scope: 'user',
    }, exec)
    const cwd = join(h.root, 'proj')
    mkdirSync(cwd, { recursive: true })
    const events = [{
      type: 'assistant/message', seq: 1, time: Date.now(),
      data: { message: { content: [{ type: 'text', text: '这轮记一条与已有条目近似的记忆。' }] } },
    }]
    const session = { id: 'session-rt20', header: { cwd }, snapshotEvents: () => events }
    const listeners = h.listeners.get('session/event') ?? []
    const emit = (type, data = {}) => {
      for (const listener of listeners) listener(session, { type, seq: events.length + 1, time: Date.now(), data })
    }
    emit('assistant/message', events[0].data)
    emit('turn/end')
    const targetFile = join(h.memory, '_user', 'merge-baseline.md')
    await waitFor(() => existsSync(targetFile) && readFileSync(targetFile, 'utf8').includes('## 自动合并'), 3000)
    const target = readFileSync(targetFile, 'utf8')
    assert.ok(target.includes('## 自动合并（自「merge-auto-target」）'), '近义记忆应并入已有条目')
    assert.ok(!existsSync(join(h.memory, '_user', 'merge-auto-target.md')), '不应新增近似条目')
  } finally {
    h.restore()
  }
})

test('v2.17.0：关闭 autoWriteDebugEnabled 后不再写调试日志', async () => {
  const h = await mount({ hubSettings: { autoWriteEnabled: true, autoWriteDebugEnabled: false } }, {
    agents: {
      get: () => ({
        options: { provider: 'rec-dbg-provider', model: 'rec-dbg-model' },
        model: { current: () => ({ provider: 'rec-dbg-provider', model: 'rec-dbg-model' }) },
      }),
    },
    llm: {
      stream: async function* () {
        yield {
          type: 'text-delta', index: 0,
          text: JSON.stringify({
            memories: [{ name: 'debug-off-memory', description: '关闭调试日志验证', type: 'reference', body: '不应写调试日志。' }],
            notes: [], skills: [],
          }),
        }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
  })
  try {
    const cwd = join(h.root, 'proj')
    mkdirSync(cwd, { recursive: true })
    const events = [{
      type: 'assistant/message', seq: 1, time: Date.now(),
      data: { message: { content: [{ type: 'text', text: '记录一条用于验证调试日志开关。' }] } },
    }]
    const session = { id: 'session-rt21', header: { cwd }, snapshotEvents: () => events }
    const listeners = h.listeners.get('session/event') ?? []
    const emit = (type, data = {}) => {
      for (const listener of listeners) listener(session, { type, seq: events.length + 1, time: Date.now(), data })
    }
    emit('assistant/message', events[0].data)
    emit('turn/end')
    await waitFor(() => existsSync(join(h.memory, '_user', 'debug-off-memory.md')), 3000)
    assert.ok(!existsSync(join(h.memory, '_user', 'auto-write-debug.log')), '关闭 autoWriteDebugEnabled 后不应写调试日志')
  } finally {
    h.restore()
  }
})

test('v2.1.0：旧 profile 显式运行时可调项一次性迁为 hub-settings 覆盖；恢复默认回内置默认', async () => {
  const h = await mount({
    enableUserScope: false,
    autoSummarizeMaxTokens: 4096,
    recall: { enabled: false, injectReminder: false, dedupe: false },
  })
  try {
    const route = h.routes.find((r) => r.path === '/api/memory-hub/settings')
    const g = await callRoute(route)
    assert.equal(g.body.values.enableUserScope, false)
    assert.equal(g.body.values.autoSummarizeMaxTokens, 4096)
    assert.equal(g.body.values.recallEnabled, false)
    assert.equal(g.body.values.recallInjectReminder, false)
    assert.equal(g.body.values.recallDedupe, false)
    assert.equal(g.body.sources.enableUserScope, 'override', '旧 profile 值已迁入统一设置覆盖层')
    const disk = JSON.parse(readFileSync(join(h.memory, 'hub-settings.json'), 'utf8'))
    assert.equal(disk.enableUserScope, false)
    assert.equal(disk.recallEnabled, false)
    assert.equal(Object.values(g.body.sources).includes('profile'), false, '迁移后不再有透明 profile 覆盖层')

    const saved = await callRoute(route, { method: 'POST', body: { patch: { enableUserScope: true } } })
    assert.equal(saved.body.values.enableUserScope, true)
    const reset = await callRoute(route, { method: 'POST', body: { patch: { enableUserScope: null } } })
    assert.equal(reset.body.values.enableUserScope, true, 'null 恢复内置默认，而不是旧 profile 值')
    assert.equal(reset.body.sources.enableUserScope, 'default')
  } finally {
    h.restore()
  }
})

test('v0.3.24：enableUserScope 运行时热生效——关掉立即拒绝 user 作用域写入，打开立即允许', async () => {
  const h = await mount()
  try {
    const route = h.routes.find((r) => r.path === '/api/memory-hub/settings')
    const write = h.tools.find((t) => t.name === 'memory_write')
    const exec = { agent: { session: { id: 'sess', header: { cwd: h.root } } } }
    const base = { name: 'scope-switch-test', description: 'd', type: 'project', body: 'BODY_FOR_SCOPE_SWITCH', scope: 'user' }

    await write.execute(base, exec)

    let saved = await callRoute(route, { method: 'POST', body: { patch: { enableUserScope: false } } })
    assert.equal(saved.status, 200)
    await assert.rejects(write.execute({ ...base, name: 'scope-switch-blocked' }, exec), /user scope is disabled/)

    saved = await callRoute(route, { method: 'POST', body: { patch: { enableUserScope: true } } })
    assert.equal(saved.status, 200)
    await write.execute({ ...base, name: 'scope-switch-again' }, exec)

    saved = await callRoute(route, { method: 'POST', body: { patch: { enableUserScope: null } } })
    assert.equal(saved.body.values.enableUserScope, true)
  } finally {
    h.restore()
  }
})

test('v2.1.0：autoSummarizeMaxTokens 立即同步到记忆 live 配置（config.get 来源与 hub-settings 一致）', async () => {
  const fetches = []
  const h = await mount({ autoSummarizeMaxTokens: 4096 }, {
    connection: { fetch: { register: (spec) => { fetches.push(spec); return () => {} } } },
  })
  try {
    const cfgGet = fetches.find((f) => f.path === '/api/auto-memory/config.get')
    assert.ok(cfgGet, 'memory config.get route should be registered')
    const read = async () => (await cfgGet.fetch(new Request('http://127.0.0.1/api/auto-memory/config.get'))).json()
    const before = await read()
    assert.equal(before.effective.autoSummarizeMaxTokens, 4096)
    assert.equal(before.sources.autoSummarizeMaxTokens, 'override', '旧 profile 值迁为覆盖')

    const route = h.routes.find((r) => r.path === '/api/memory-hub/settings')
    const saved = await callRoute(route, { method: 'POST', body: { patch: { autoSummarizeMaxTokens: 8192 } } })
    assert.equal(saved.status, 200)
    const after = await read()
    assert.equal(after.effective.autoSummarizeMaxTokens, 8192)
    assert.equal(after.sources.autoSummarizeMaxTokens, 'override')

    const reset = await callRoute(route, { method: 'POST', body: { patch: { autoSummarizeMaxTokens: null } } })
    assert.equal(reset.status, 200)
    const back = await read()
    assert.equal(back.effective.autoSummarizeMaxTokens, HUB_SETTING_FIELDS.autoSummarizeMaxTokens.default)
    assert.equal(back.sources.autoSummarizeMaxTokens, 'default')
  } finally {
    h.restore()
  }
})

test('v0.3.24：自检三开关运行时生效——recallEnabled 关自动自检、injectReminder 只写报告不注入、dedupe 控制重复提醒', async () => {
  const injected = []
  const h = await mount({}, { agents: { get: () => ({ inject: (message) => injected.push(message) }) } })
  try {
    const cwd = join(h.root, 'proj')
    mkdirSync(cwd, { recursive: true })
    const events = [{
      type: 'assistant/message',
      seq: 1,
      time: Date.now(),
      data: { message: { content: [{ type: 'text', text: '这套取数流程必须走 `frobnicateWidget(42)`，否则会漏项。' }] } },
    }]
    const session = { id: 'session-rt01', header: { cwd }, snapshotEvents: () => events }
    const listeners = h.listeners.get('session/event') ?? []
    const fire = (type) => {
      for (const listener of listeners) {
        listener(session, { type, seq: 9, time: Date.now(), data: type === 'compaction/summary' ? { summary: [{ type: 'text', text: '摘要' }] } : {} })
      }
    }
    const reportFile = join(h.dshHome, 'storages', 'dsh-recall-check', 'reports', 'session-rt01.md')
    const route = h.routes.find((r) => r.path === '/api/memory-hub/settings')
    const patch = async (value) => {
      const r = await callRoute(route, { method: 'POST', body: { patch: value } })
      assert.equal(r.status, 200)
      return r
    }

    // 1. recallEnabled=false（总开关关）：即使开了每轮自检也不跑；手动 recall_check 仍可用
    await patch({ recallOnTurnEnd: true, recallEnabled: false })
    fire('turn/end')
    await new Promise((resolve) => setTimeout(resolve, 60))
    assert.equal(injected.length, 0)
    assert.equal(existsSync(reportFile), false)
    const manual = h.tools.find((t) => t.name === 'recall_check')
    const text = await manual.execute({}, { agent: { session } })
    assert.match(String(text), /frobnicateWidget/)
    assert.equal(existsSync(reportFile), true)

    // 2. recallEnabled=true 且 injectReminder=false：跑自检并写报告，但不注入提醒
    await patch({ recallEnabled: true, recallInjectReminder: false })
    fire('turn/end')
    await new Promise((resolve) => setTimeout(resolve, 60))
    assert.equal(injected.length, 0)

    // 3. 打开 injectReminder，dedupe=true：该候选已在同一会话提醒过 → 不重复注入
    await patch({ recallInjectReminder: true })
    fire('turn/end')
    await new Promise((resolve) => setTimeout(resolve, 60))
    assert.equal(injected.length, 0)

    // 4. 关闭 dedupe：同一会话同一候选再次注入
    await patch({ recallDedupe: false })
    fire('turn/end')
    const message = await waitFor(() => injected.find((item) => String(item?.content?.[0]?.text ?? '').includes('frobnicateWidget')))
    assert.ok(message, '关闭 dedupe 后应再次注入自检提醒')
    assert.match(String(message.content[0].text), /\[记忆自检\]/)
    assert.match(String(message.source?.kind ?? ''), /dsh-recall-check/)

    // 5. dedupe=false 时再来一轮仍会注入
    const before = injected.length
    fire('compaction/summary')
    const second = await waitFor(() => injected.length > before)
    assert.ok(second, 'dedupe=false 时 compaction 时点也应再次注入')
  } finally {
    h.restore()
  }
})

test('v2.6.1：默认每轮回答结束后自动自检（准确性优先）；可显式关闭每轮；compaction 时点仍自动自检', async () => {
  const injected = []
  const h = await mount({}, { agents: { get: () => ({ inject: (message) => injected.push(message) }) } })
  try {
    const cwd = join(h.root, 'proj')
    mkdirSync(cwd, { recursive: true })
    const events = [{
      type: 'assistant/message',
      seq: 1,
      time: Date.now(),
      data: { message: { content: [{ type: 'text', text: '这套取数流程必须走 `frobnicateWidget(42)`，否则会漏项。' }] } },
    }]
    const session = { id: 'session-rt02', header: { cwd }, snapshotEvents: () => events }
    const listeners = h.listeners.get('session/event') ?? []
    const emit = (type, data = {}) => {
      for (const listener of listeners) listener(session, { type, seq: 9, time: Date.now(), data })
    }
    const reportFile = join(h.dshHome, 'storages', 'dsh-recall-check', 'reports', 'session-rt02.md')
    const route = h.routes.find((r) => r.path === '/api/memory-hub/settings')
    const g = await callRoute(route)
    assert.equal(g.body.values.recallEnabled, true)
    assert.equal(g.body.values.recallOnTurnEnd, true)
    assert.equal(g.body.fields.recallOnTurnEnd.default, true)

    // 默认：每轮结束自动自检、写报告并注入提醒（趁原文还在上下文里）
    emit('turn/end')
    const first = await waitFor(() => injected.find((item) => String(item?.content?.[0]?.text ?? '').includes('frobnicateWidget')))
    assert.ok(first, '默认每轮结束应自动自检并注入提醒')
    const firstText = String(first.content[0].text)
    assert.match(firstText, /本轮结束时/)
    assert.match(firstText, /不是全面价值判断/)
    assert.match(firstText, /都不是免检信号/)
    assert.match(firstText, /决策、方法\/流程、边界条件、教训、验证数据或偏好/)
    assert.doesNotMatch(firstText, /同轮登记 note-index/)
    assert.equal(existsSync(reportFile), true)
    const firstReport = readFileSync(reportFile, 'utf8')
    assert.match(firstReport, /## 自检范围/)
    assert.match(firstReport, /不是对整轮结论价值的审计/)

    // 显式关闭每轮自检：新助手消息后的 turn/end 不再注入
    const saved = await callRoute(route, { method: 'POST', body: { patch: { recallOnTurnEnd: false } } })
    assert.equal(saved.status, 200)
    assert.equal(saved.body.values.recallOnTurnEnd, false)
    emit('assistant/message', { message: { content: [{ type: 'text', text: '另一条必须走 `quuxifyGizmo(99)` 才能取到结果。' }] } })
    const before = injected.length
    emit('turn/end')
    await new Promise((resolve) => setTimeout(resolve, 60))
    assert.equal(injected.length, before)

    // 压缩时点仍自动自检（与每轮开关无关）：新候选 quuxifyGizmo 被提醒
    emit('compaction/summary', { summary: [{ type: 'text', text: '摘要' }] })
    const second = await waitFor(() => injected.find((item) => String(item?.content?.[0]?.text ?? '').includes('quuxifyGizmo')))
    assert.ok(second, '关闭每轮自检后压缩时点仍应自动自检并提醒新候选')

    // v0.6.0 采纳率埋点：两次提醒各记一条 reminder；随后的 memory_write 记 write，覆盖 quuxifyGizmo
    const usageFile = join(h.dshHome, 'storages', 'dsh-recall-check', 'usage.jsonl')
    const usage = readRecallUsage(usageFile)
    assert.equal(usage.filter((e) => e.type === 'reminder').length, 2)
    assert.equal(usage.filter((e) => e.type === 'write').length, 0)
    const writeTool = h.tools.find((t) => t.name === 'memory_write')
    await writeTool.execute({ name: 'usage-probe-memory', description: 'usage probe', type: 'project', body: '记录 quuxifyGizmo(99) 的用法。' }, { agent: { session } })
    const afterWrite = readRecallUsage(usageFile)
    assert.equal(afterWrite.filter((e) => e.type === 'write').length, 1)
    const summary = summarizeRecallUsage(afterWrite)
    assert.equal(summary.offered, 2)
    assert.equal(summary.adopted, 1)
    assert.equal(summary.adoptionRate, 0.5)
  } finally {
    h.restore()
  }
})

test('v0.3.24：createHubSettings defaults 参数只收合法字段，非法值退回静态默认', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memory-hub-baseline-'))
  const file = join(dir, 'hub-settings.json')
  const s = createHubSettings(file, {
    defaults: {
      autoSummarizeMaxTokens: 8192,
      enableUserScope: false,
      recallEnabled: 'bad',
      recallDedupe: false,
      unknown: 1,
    },
  })
  const v = s.values()
  assert.equal(v.autoSummarizeMaxTokens, 8192)
  assert.equal(v.enableUserScope, false)
  assert.equal(v.recallEnabled, true)
  assert.equal(v.recallDedupe, false)
  assert.equal('unknown' in v, false)

  let r = await s.update({ autoSummarizeMaxTokens: 1024 })
  assert.equal(r.ok, true)
  assert.equal(r.values.autoSummarizeMaxTokens, 1024)
  r = await s.update({ autoSummarizeMaxTokens: null })
  assert.equal(r.ok, true)
  assert.equal(r.values.autoSummarizeMaxTokens, 8192)

  r = await s.update({ recallEnabled: 'bad' })
  assert.equal(r.ok, false)
  r = await s.update({ unknown: 1 })
  assert.equal(r.ok, false)
})


test('v2.1.0：默认基线两端口径一致；autoSummarize 默认关，可显式开启并恢复默认', async () => {
  const fetches = []
  const h = await mount({}, { connection: { fetch: { register: (spec) => { fetches.push(spec); return () => {} } } } })
  try {
    const route = h.routes.find((r) => r.path === '/api/memory-hub/settings')
    const g = await callRoute(route)
    assert.equal(g.body.values.autoSummarize, false)
    assert.equal(g.body.values.maxBytes, 16384)
    assert.equal(g.body.overrides && Object.keys(g.body.overrides).length, 0)
    assert.equal(g.body.sources.autoSummarize, 'default')
    const cfgGet = fetches.find((f) => f.path === '/api/auto-memory/config.get')
    const read = async () => (await cfgGet.fetch(new Request('http://127.0.0.1/api/auto-memory/config.get'))).json()
    const before = await read()
    for (const k of ['maxBytes', 'enableUserScope', 'minImportance', 'staleAfterDays', 'autoSummarize', 'autoSummarizeMaxMemories', 'autoSummarizeMaxTokens']) {
      assert.equal(before.effective[k], g.body.values[k], k + ' must match hub-settings values')
    }
    // v0.5.0：非覆盖来源统一标 default（不再把内置默认/基线误标成 profile）
    assert.equal(before.sources.maxBytes, 'default')
    assert.equal(before.sources.autoSummarize, 'default')
    const saved = await callRoute(route, { method: 'POST', body: { patch: { autoSummarize: true } } })
    assert.equal(saved.status, 200)
    assert.equal((await read()).effective.autoSummarize, true)
    assert.equal(saved.body.sources.autoSummarize, 'override')
    const reset = await callRoute(route, { method: 'POST', body: { patch: { autoSummarize: null } } })
    assert.equal(reset.status, 200)
    assert.equal(reset.body.values.autoSummarize, false)
    assert.equal((await read()).effective.autoSummarize, false)
    assert.equal(reset.body.sources.autoSummarize, 'default')
  } finally {
    h.restore()
  }
})

test('v0.3.29：profile 显式设置的默认值在所有共享字段上生效并同步到两端', async () => {
  const fetches = []
  const h = await mount({ maxBytes: 8192, autoSummarize: false, minImportance: 6, staleAfterDays: 3, autoSummarizeMaxMemories: 9 }, { connection: { fetch: { register: (spec) => { fetches.push(spec); return () => {} } } } })
  try {
    const route = h.routes.find((r) => r.path === '/api/memory-hub/settings')
    const g = await callRoute(route)
    assert.equal(g.body.values.maxBytes, 8192)
    assert.equal(g.body.values.autoSummarize, false)
    assert.equal(g.body.values.minImportance, 6)
    assert.equal(g.body.values.staleAfterDays, 3)
    assert.equal(g.body.values.autoSummarizeMaxMemories, 9)
    const cfgGet = fetches.find((f) => f.path === '/api/auto-memory/config.get')
    const read = async () => (await cfgGet.fetch(new Request('http://127.0.0.1/api/auto-memory/config.get'))).json()
    const before = await read()
    for (const k of ['maxBytes', 'autoSummarize', 'minImportance', 'staleAfterDays', 'autoSummarizeMaxMemories']) {
      assert.equal(before.effective[k], g.body.values[k], k)
    }
  } finally {
    h.restore()
  }
})


test('v2.2.1：备份时间窗默认值定为 backupIntervalMinutes 30 / backupHourlyHours 6 / backupDailyDays 3（原配置定为默认），可调为 0 关闭，范围校验生效', async () => {
  const h = await mount()
  try {
    const route = h.routes.find((r) => r.path === '/api/memory-hub/settings')
    const g = await callRoute(route)
    assert.equal(g.body.values.backupIntervalMinutes, 30)
    assert.equal(g.body.values.backupHourlyHours, 6)
    assert.equal(g.body.values.backupDailyDays, 3)
    assert.equal(g.body.defaults.backupIntervalMinutes, 30)
    assert.equal(g.body.defaults.backupHourlyHours, 6)
    assert.equal(g.body.defaults.backupDailyDays, 3)
    assert.equal(g.body.fields.backupHourlyHours.default, 6)
    assert.equal(g.body.fields.backupDailyDays.default, 3)
    assert.equal(g.body.fields.backupHourlyHours.min, 0)
    assert.equal(g.body.fields.backupDailyDays.min, 0)
    assert.equal(g.body.sources.backupHourlyHours, 'default')
    assert.equal(g.body.sources.backupDailyDays, 'default')
    const bad = await callRoute(route, { method: 'POST', body: { patch: { backupHourlyHours: 169 } } })
    assert.equal(bad.status, 400)
    const saved = await callRoute(route, { method: 'POST', body: { patch: { backupHourlyHours: 0, backupDailyDays: 30 } } })
    assert.equal(saved.status, 200)
    assert.equal(saved.body.values.backupHourlyHours, 0)
    assert.equal(saved.body.values.backupDailyDays, 30)
    const reset = await callRoute(route, { method: 'POST', body: { patch: { backupHourlyHours: null, backupDailyDays: null } } })
    assert.equal(reset.body.values.backupHourlyHours, 6)
    assert.equal(reset.body.values.backupDailyDays, 3)
  } finally { h.restore() }
})

test('v0.4.7：auto-memory 共享字段名单只在 hub-settings 定义一次，且每项都有完整规格', async () => {
  assert.equal(AUTO_MEMORY_SETTING_KEYS.length, 8)
  assert.equal(new Set(AUTO_MEMORY_SETTING_KEYS).size, 8)
  for (const key of AUTO_MEMORY_SETTING_KEYS) {
    assert.ok(HUB_SETTING_FIELDS[key], key + ' 必须在 HUB_SETTING_FIELDS 中定义')
    assert.ok(Object.prototype.hasOwnProperty.call(HUB_SETTING_FIELDS[key], 'default'), key + ' 必须有 default')
  }
})

test('v0.4.7：auto-memory 缺少有效共享设置句柄时拒绝挂载（不再回退旧 settings.json）', async () => {
  // 不传 hubSettings 时允许复用已预挂的共享句柄（测试 setup/嵌入场景）；显式 null 或非法对象仍拒绝。
  assert.throws(() => autoMemory({}, { memoryDir: tmpdir(), hubSettings: null }), /shared hub settings handle/)
  assert.throws(() => autoMemory({}, { memoryDir: tmpdir(), hubSettings: {} }), /shared hub settings handle/)
})

test('v0.4.7：config.get 的 8 个 effective 字段与 hub-settings.values() 全量一致（默认/覆盖/恢复后）', async () => {
  const fetches = []
  const h = await mount({}, { connection: { fetch: { register: (spec) => { fetches.push(spec); return () => {} } } } })
  try {
    const route = h.routes.find((r) => r.path === '/api/memory-hub/settings')
    const cfgGet = fetches.find((f) => f.path === '/api/auto-memory/config.get')
    const read = async () => (await cfgGet.fetch(new Request('http://127.0.0.1/api/auto-memory/config.get'))).json()
    const pick = (values) => Object.fromEntries(AUTO_MEMORY_SETTING_KEYS.map((k) => [k, values[k]]))
    const compare = async () => {
      const g = await callRoute(route)
      const data = await read()
      assert.deepEqual(data.effective, pick(g.body.values))
    }
    await compare()
    const saved = await callRoute(route, { method: 'POST', body: { patch: { maxBytes: 32768, importSources: ['C:/src-a', 'C:/src-b'] } } })
    assert.equal(saved.status, 200)
    await compare()
    assert.equal((await read()).effective.maxBytes, 32768)
    const reset = await callRoute(route, { method: 'POST', body: { patch: { maxBytes: null, importSources: null } } })
    assert.equal(reset.status, 200)
    await compare()
  } finally {
    h.restore()
  }
})

test('v0.4.7：挂载后旧 settings.json 不再被读取（没有第二份运行时来源）', async () => {
  const fetches = []
  const h = await mount({}, { connection: { fetch: { register: (spec) => { fetches.push(spec); return () => {} } } } })
  try {
    writeFileSync(join(h.memory, 'settings.json'), JSON.stringify({ maxBytes: 1024, minImportance: 1 }))
    const route = h.routes.find((r) => r.path === '/api/memory-hub/settings')
    const g = await callRoute(route)
    assert.equal(g.body.values.maxBytes, HUB_SETTING_FIELDS.maxBytes.default)
    assert.equal(g.body.values.minImportance, HUB_SETTING_FIELDS.minImportance.default)
    const cfgGet = fetches.find((f) => f.path === '/api/auto-memory/config.get')
    const data = await (await cfgGet.fetch(new Request('http://127.0.0.1/api/auto-memory/config.get'))).json()
    assert.equal(data.effective.maxBytes, HUB_SETTING_FIELDS.maxBytes.default)
    assert.equal(data.overrides.maxBytes, undefined)
  } finally {
    h.restore()
  }
})

test('v0.4.7：auto-memory config.set 经共享句柄校验——非法值整体拒绝、null 恢复默认、未知字段 400', async () => {
  const fetches = []
  const h = await mount({}, { connection: { fetch: { register: (spec) => { fetches.push(spec); return () => {} } } } })
  try {
    const cfgGet = fetches.find((f) => f.path === '/api/auto-memory/config.get')
    const cfgSet = fetches.find((f) => f.path === '/api/auto-memory/config.set')
    const read = async () => (await cfgGet.fetch(new Request('http://127.0.0.1/api/auto-memory/config.get'))).json()
    const post = (body) => cfgSet.fetch(new Request('http://127.0.0.1/api/auto-memory/config.set', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }))
    const hubFile = join(h.memory, 'hub-settings.json')

    let r = await post({ maxBytes: 10 })
    assert.equal(r.status, 400)
    assert.equal(existsSync(hubFile), false, '非法值不得落盘')
    assert.equal((await read()).effective.maxBytes, HUB_SETTING_FIELDS.maxBytes.default)

    r = await post({ unknownField: 1 })
    assert.equal(r.status, 400)
    assert.match((await r.json()).error, /unknown fields/)

    r = await post({ minImportance: 2 })
    assert.equal(r.status, 200)
    assert.equal((await r.json()).overrides.minImportance, 2)
    assert.equal((await read()).effective.minImportance, 2)
    assert.equal(JSON.parse(readFileSync(hubFile, 'utf8')).minImportance, 2)

    r = await post({ minImportance: null })
    assert.equal(r.status, 200)
    assert.equal((await r.json()).overrides.minImportance, undefined)
    assert.equal((await read()).effective.minImportance, HUB_SETTING_FIELDS.minImportance.default)
  } finally {
    h.restore()
  }
})

test('v2.0.1：自动交接阈值触发前先跑一次记忆自检并注入提醒，再发交接提醒（显式关闭 recallOnTurnEnd 时仍能触发）', async () => {
  const injected = []
  const prompts = []
  const order = []
  let pressureRatio = 0.1
  const h = await mount(
    { handoff: { enabled: true, thresholdRatio: 0.3, thresholdTokens: 0, cooldownMs: 600000 } },
    {
      agents: { get: () => ({ inject: (message) => { injected.push(message); order.push('inject') } }) },
      tokenMeter: { contextPressure: () => ({ pressureTokens: Math.round(pressureRatio * 1000), contextWindow: 1000 }) },
      sessionController: { prompt: async (req) => { prompts.push(req); order.push('prompt') } },
    },
  )
  try {
    const cwd = join(h.root, 'proj')
    mkdirSync(cwd, { recursive: true })
    const events = [{
      type: 'assistant/message',
      seq: 1,
      time: Date.now(),
      data: { message: { content: [{ type: 'text', text: '这套取数流程必须走 `frobnicateWidget(42)`，否则会漏项。' }] } },
    }]
    const session = { id: 'session-rt03', header: { cwd }, snapshotEvents: () => events }
    const listeners = h.listeners.get('session/event') ?? []
    const emitTurnEnd = () => {
      for (const listener of listeners) listener(session, { type: 'turn/end', seq: 9, time: Date.now(), data: { turn: 1 } })
    }
    const reportFile = join(h.dshHome, 'storages', 'dsh-recall-check', 'reports', 'session-rt03.md')
    const route = h.routes.find((r) => r.path === '/api/memory-hub/settings')
    const g = await callRoute(route)
    assert.equal(g.body.values.recallOnTurnEnd, true, 'v2.6.1 起每轮结束自检默认应为开')
    const off = await callRoute(route, { method: 'POST', body: { patch: { recallOnTurnEnd: false } } })
    assert.equal(off.body.values.recallOnTurnEnd, false, '本测试显式关掉每轮自检，验证 before-handoff 自检仍触发')

    // 压力未到交接阈值：不触发交接提醒，也不触发自检
    emitTurnEnd()
    await new Promise((resolve) => setTimeout(resolve, 60))
    assert.equal(prompts.length, 0)
    assert.equal(injected.length, 0)
    assert.equal(existsSync(reportFile), false)

    // 压力到交接阈值：先自检并注入提醒（handoff 原因），再发自动交接提醒
    pressureRatio = 0.9
    emitTurnEnd()
    const first = await waitFor(() => injected.length > 0 && prompts.length > 0)
    assert.ok(first, '达到交接阈值应同时产生自检提醒与自动交接提醒')
    const reminder = injected.find((item) => String(item?.content?.[0]?.text ?? '').includes('frobnicateWidget'))
    assert.ok(reminder, '交接前自检应注入未记录候选的提醒')
    assert.match(String(reminder.content[0].text), /即将自动交接/)
    assert.match(String(reminder.content[0].text), /旧会话归档后/)
    assert.match(String(reminder.source?.kind ?? ''), /dsh-recall-check/)
    assert.equal(existsSync(reportFile), true, '交接前自检应写报告')
    const nudge = prompts[0]
    assert.match(String(nudge?.content?.[0]?.text ?? ''), /^\[自动交接\]/)
    assert.match(String(nudge?.content?.[0]?.text ?? ''), /\[记忆自检\]/)
    assert.match(String(nudge?.content?.[0]?.text ?? ''), /先.*补记.*再|先用.*补记/)
    assert.deepEqual(order.slice(0, 2), ['inject', 'prompt'], '自检提醒应先于自动交接提醒进入队列')

    // 冷却期内再次 turn/end：不再重复提醒
    emitTurnEnd()
    await new Promise((resolve) => setTimeout(resolve, 60))
    assert.equal(prompts.length, 1)
    assert.equal(injected.length, 1)

    // 交接被禁用：不再触发 before-handoff 自检（即使压力高）
    const handoffRoute = h.routes.find((r) => r.path === '/api/memory-hub/handoff')
    const disabled = await callRoute(handoffRoute, { method: 'POST', contentType: 'application/json', body: { action: 'config', patch: { enabled: false } } })
    assert.equal(disabled.status, 200)
    emitTurnEnd()
    await new Promise((resolve) => setTimeout(resolve, 60))
    assert.equal(prompts.length, 1)
    assert.equal(injected.length, 1)
  } finally {
    h.restore()
  }
})

test('v2.1.0：交接前不再自动调用整理 LLM；只有显式开启后的手动 memory_consolidate 才整理', async () => {
  let sessionRef
  let agentRef
  const prompts = []
  const llmRequests = []
  const candidate = [{
    name: 'manual-consolidate-memory',
    title: '手动整理',
    description: '手动整理在用户明确要求后成功写入了这条项目记忆。',
    type: 'project',
    scope: 'project',
    importance: 8,
    body: '手动整理真正运行了一次。',
  }]
  const h = await mount(
    { handoff: { enabled: true, thresholdRatio: 0.3, thresholdTokens: 0, cooldownMs: 600000 } },
    {
      agents: { get: (id) => (id === 'session-rt04' && agentRef !== undefined ? agentRef : undefined) },
      llm: { stream: async function* (request) { llmRequests.push(request); yield { type: 'text', text: JSON.stringify(candidate) } } },
      tokenMeter: { contextPressure: () => ({ pressureTokens: 900, contextWindow: 1000 }) },
      sessionController: { prompt: async (req) => { prompts.push(req) } },
    },
  )
  try {
    const cwd = join(h.root, 'proj')
    mkdirSync(cwd, { recursive: true })
    const events = []
    sessionRef = {
      id: 'session-rt04',
      header: { cwd },
      snapshotEvents: () => events,
      inject: () => {},
    }
    agentRef = { session: sessionRef, options: { provider: 'test-provider', model: 'test-model' }, inject: () => {} }
    const listeners = h.listeners.get('session/event') ?? []
    const emit = (type, data = {}) => {
      for (const listener of listeners) listener(sessionRef, { type, seq: events.length + 1, time: Date.now(), data })
    }
    // 供 auto-memory 的会话缓冲：真实用户消息 + 助手回复
    const userEvent = { type: 'user/message', seq: 1, time: Date.now(), data: { source: { kind: 'user' }, content: [{ type: 'text', text: '请记住：这个项目的交付包统一放在 projects/releases 目录。' }] } }
    const assistantEvent = { type: 'assistant/message', seq: 2, time: Date.now(), data: { message: { content: [{ type: 'text', text: '明白，交付包统一放在 projects/releases 目录。' }] } } }
    events.push(userEvent, assistantEvent)
    emit('user/message', userEvent.data)
    emit('assistant/message', assistantEvent.data)

    // 默认 autoSummarize=false：手动整理被明确拒绝，不发 LLM 请求
    const route = h.routes.find((r) => r.path === '/api/memory-hub/settings')
    const g = await callRoute(route)
    assert.equal(g.body.values.autoSummarize, false, 'v2.1.0 起手动整理默认关')
    const tool = h.tools.find((t) => t.name === 'memory_consolidate')
    assert.ok(tool, '应注册显式的手动整理工具 memory_consolidate')
    const denied = await tool.execute({}, { agent: agentRef })
    assert.match(String(denied), /未开启/)
    assert.equal(llmRequests.length, 0)

    // 即使显式打开 autoSummarize，自动交接阈值也不触发任何整理 LLM（P0-2）
    // 本用例只验证「交接 / 手动整理」，v2.9.0 起轮末自动写入默认开且会另调一次模型，
    // 这里显式关掉自动写入，让 llmRequests 的计数只反映整理调用。
    const enabled = await callRoute(route, { method: 'POST', body: { patch: { autoSummarize: true, autoWriteEnabled: false } } })
    assert.equal(enabled.status, 200)
    emit('turn/end', { turn: 1 })
    const nudged = await waitFor(() => prompts.length === 1)
    assert.ok(nudged, '交接提醒仍应发出')
    await new Promise((resolve) => setTimeout(resolve, 100))
    assert.equal(llmRequests.length, 0, '交接提醒只提醒模型自己补记，不额外调用整理 LLM')
    const auditFile = join(h.memory, 'audit.jsonl')
    assert.equal(existsSync(auditFile), false, '交接时点不产生 consolidation 审计')

    // 用户明确要求整理：手动工具触发一次整理并落盘
    const result = await tool.execute({}, { agent: agentRef })
    assert.match(String(result), /记忆整理已完成/)
    const completed = readFileSync(auditFile, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line))
      .filter((entry) => entry.kind === 'consolidation')
    assert.equal(completed.length, 1)
    assert.equal(completed[0].outcome, 'completed')
    assert.equal(completed[0].trigger, 'manual')
    assert.ok(completed[0].written >= 1, '整理结果应真正写入记忆库')
    assert.equal(llmRequests.length, 1)
    assert.equal(llmRequests[0].provider, 'test-provider')
    assert.equal(llmRequests[0].model, 'test-model')
    assert.equal(llmRequests[0].sessionId, 'session-rt04')

    // 同一份缓冲已被取走：再次调用不会重复烧 LLM
    const second = await tool.execute({}, { agent: agentRef })
    assert.match(String(second), /没有可整理的对话缓冲/)
    assert.equal(llmRequests.length, 1)

    // 只读 status 可观察：仅手动模式、最近一次整理来自 manual、交接活动已记录
    const statusRoute = h.routes.find((r) => r.path === '/api/memory-hub/status')
    assert.ok(statusRoute, '应注册只读状态路由')
    const st = await callRoute(statusRoute)
    assert.equal(st.status, 200)
    assert.equal(st.body.maintenance.mode, 'manual-only')
    assert.equal(st.body.maintenance.lastRun.trigger, 'manual')
    assert.equal(st.body.activity.handoff.sessionId, 'session-rt04')

    // 记忆库确有新写入
    const { listFilesRecursive } = await import('../packages/vault/lib/vault-host.js')
    const memoryFiles = listFilesRecursive(h.memory).filter((file) => file.includes('manual-consolidate-memory') || file.endsWith('.md'))
    assert.ok(memoryFiles.length > 0)
  } finally {
    h.restore()
  }
})

test('v2.6.2：零候选报告也声明只是词面覆盖，并提醒做结论复盘', () => {
  const text = renderReport({ memoryFiles: 3, noteFiles: 33, total: 0, missing: [], weakOnly: [] }, 40)
  assert.match(text, /未发现技术断言词级遗漏候选/)
  assert.match(text, /## 自检范围/)
  assert.match(text, /不是对整轮结论价值的审计/)
  assert.match(text, /不等于本轮没有值得记录的结论/)
  assert.match(text, /决策、方法\/流程、边界条件、教训、验证数据或偏好/)
  assert.doesNotMatch(text, /手登记 note-index|同轮登记 note-index/)
})

test('v2.7.0：turn/end 自检结果留给界面（结束即可见）；提示路由仅本机、可消费、报告可读', async () => {
  const injected = []
  const h = await mount({}, { agents: { get: () => ({ inject: (message) => injected.push(message) }) } })
  try {
    const cwd = join(h.root, 'proj')
    mkdirSync(cwd, { recursive: true })
    const events = [{
      type: 'assistant/message',
      seq: 1,
      time: Date.now(),
      data: { message: { content: [{ type: 'text', text: '这套取数流程必须走 `frobnicateWidget(42)`，否则会漏项。' }] } },
    }]
    const session = { id: 'session-rt05', header: { cwd }, snapshotEvents: () => events }
    const listeners = h.listeners.get('session/event') ?? []
    const emit = (type, data = {}) => {
      for (const listener of listeners) listener(session, { type, seq: 9, time: Date.now(), data })
    }
    const noticeRoute = h.routes.find((r) => r.path === '/api/memory-hub/recall-notice')
    const reportRoute = h.routes.find((r) => r.path === '/api/memory-hub/recall-notice/report')
    assert.ok(noticeRoute && reportRoute, '应注册提示路由与报告路由')

    const empty = await callRoute(noticeRoute)
    assert.equal(empty.status, 200)
    assert.equal(empty.body.ok, true)
    assert.deepEqual(empty.body.notices, [])

    // 关掉 next-step 注入也仍给界面提示（界面提示不依赖下一轮 step）；但不注入提醒
    const settingsRoute = h.routes.find((r) => r.path === '/api/memory-hub/settings')
    const off = await callRoute(settingsRoute, { method: 'POST', body: { patch: { recallInjectReminder: false } } })
    assert.equal(off.status, 200)
    emit('turn/end')
    await new Promise((resolve) => setTimeout(resolve, 60))
    assert.equal(injected.length, 0, 'injectReminder=false 时仍不注入下一轮提醒')

    const got = await callRoute(noticeRoute)
    assert.equal(got.status, 200)
    assert.equal(got.body.notices.length, 1)
    const notice = got.body.notices[0]
    assert.equal(notice.sessionId, 'session-rt05')
    assert.equal(notice.reason, 'turn/end')
    assert.equal(notice.missing, 1)
    assert.equal(notice.fresh, 1)
    assert.deepEqual(notice.tokens, ['frobnicateWidget(42)'])
    assert.equal(typeof notice.id, 'string')
    assert.ok(notice.id.length > 0)

    // 报告可读；非法/不存在的 sessionId 被拒
    const rep = await callRoute(reportRoute, { url: '/api/memory-hub/recall-notice/report?sessionId=session-rt05' })
    assert.equal(rep.status, 200)
    assert.match(rep.body.report, /frobnicateWidget/)
    const bad = await callRoute(reportRoute, { url: '/api/memory-hub/recall-notice/report?sessionId=' + encodeURIComponent('../x') })
    assert.equal(bad.status, 400)
    const missing = await callRoute(reportRoute, { url: '/api/memory-hub/recall-notice/report?sessionId=session-none' })
    assert.equal(missing.status, 404)

    // 仅本机：非 loopback 地址、跨站请求被拒；POST 必须 application/json
    assert.equal((await callRoute(noticeRoute, { remoteAddress: '10.0.0.5' })).status, 403)
    assert.equal((await callRoute(noticeRoute, { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403)
    assert.equal((await callRoute(noticeRoute, { method: 'POST', body: { action: 'consume', id: notice.id } })).status, 415)

    // 消费后不再返回；重复消费幂等 consumed=false
    const consumed = await callRoute(noticeRoute, {
      method: 'POST', contentType: 'application/json', body: { action: 'consume', id: notice.id },
    })
    assert.equal(consumed.status, 200)
    assert.equal(consumed.body.consumed, true)
    assert.equal((await callRoute(noticeRoute)).body.notices.length, 0)
    const again = await callRoute(noticeRoute, {
      method: 'POST', contentType: 'application/json', body: { action: 'consume', id: notice.id },
    })
    assert.equal(again.body.consumed, false)

    // compaction 时点不产生界面提示；turn/end 的新候选会生成一条新的提示
    emit('assistant/message', { message: { content: [{ type: 'text', text: '另一条必须走 `quuxifyGizmo(99)` 才能取到结果。' }] } })
    emit('compaction/summary', { summary: [] })
    await new Promise((resolve) => setTimeout(resolve, 30))
    assert.equal((await callRoute(noticeRoute)).body.notices.length, 0)
    emit('assistant/message', { message: { content: [{ type: 'text', text: '最后一步必须走 `zapWidget(7)` 才能完成。' }] } })
    emit('turn/end')
    await new Promise((resolve) => setTimeout(resolve, 30))
    const latest = await callRoute(noticeRoute)
    assert.equal(latest.body.notices.length, 1)
    assert.deepEqual(latest.body.notices[0].tokens, ['zapWidget(7)'])
  } finally {
    h.restore()
  }
})

test('v2.8.0：零候选的 turn/end 不再静默——有助手正文就注入结论复盘提醒；同一批正文不重复、不产生界面提示', async () => {
  const injected = []
  const h = await mount({}, { agents: { get: () => ({ inject: (message) => injected.push(message) }) } })
  try {
    const cwd = join(h.root, 'proj')
    mkdirSync(cwd, { recursive: true })
    const events = []
    const session = { id: 'session-rt06', header: { cwd }, snapshotEvents: () => events }
    const listeners = h.listeners.get('session/event') ?? []
    const emit = (type, data = {}) => {
      for (const listener of listeners) listener(session, { type, seq: 9, time: Date.now(), data })
    }
    const noticeRoute = h.routes.find((r) => r.path === '/api/memory-hub/recall-notice')
    const reportFile = join(h.dshHome, 'storages', 'dsh-recall-check', 'reports', 'session-rt06.md')

    // 没有助手正文（例如空白轮次）：零候选不注入，避免无意义提醒
    const quiet = { id: 'session-rt06b', header: { cwd }, snapshotEvents: () => [] }
    for (const listener of listeners) listener(quiet, { type: 'turn/end', seq: 9, time: Date.now(), data: {} })
    await new Promise((resolve) => setTimeout(resolve, 60))
    assert.equal(injected.length, 0, '没有助手正文的轮次不发结论复盘提醒')

    // 纯决策/流程结论，没有任何反引号技术断言词
    events.push({
      type: 'assistant/message', seq: 1, time: Date.now(),
      data: { message: { content: [{ type: 'text', text: '以后交付都按这个顺序：先给结论，再给证据，最后列待办；对外材料一律不带内部路径。' }] } },
    })
    emit('assistant/message', events[0].data)
    emit('turn/end')
    const first = await waitFor(() => (injected.length === 1 ? injected[0] : undefined))
    const t1 = String(first?.content?.[0]?.text ?? '')
    assert.match(t1, /\[记忆自检\]/)
    assert.match(t1, /没有新的未记录技术断言候选/)
    assert.match(t1, /不是全面价值判断/)
    assert.match(t1, /决策、方法\/流程、边界条件、教训、验证数据或偏好/)
    assert.match(t1, /memory_write 或 note_write/)
    assert.match(String(first?.source?.kind ?? ''), /dsh-recall-check/)
    assert.match(t1, /约定执行自检/, 'v2.17.1：轮末提醒应包含约定执行自检')
    assert.match(t1, /skill 同步检查/, 'v2.17.1：轮末提醒应包含 skill 同步检查')
    assert.match(t1, /\$DSH_HOME\/skills\/\*\/SKILL\.md/, 'v2.17.1：轮末提醒应给出 skill 路径锚点')
    assert.match(t1, /强断言 0 或候选只是现场文件名，都不是免检信号/, 'v2.18.0：明确禁止把强断言 0 当免检信号')
    assert.match(t1, /必须在回复里逐项给出可核验结果/, 'v2.18.0：要求可核验收尾结果而非仅追问')
    assert.match(t1, /特别检查过程中的排障方法与失败边界/, 'v2.18.0：结论复盘须覆盖过程方法')
    assert.match(t1, /① 结论复盘.*② 约定执行自检.*③ skill 同步检查/s, 'v2.18.0：三项核对清单完整')
    // 零候选只发复盘提醒：不写报告，但产生一条界面提示（v2.18.0 结束即可见）
    assert.equal(existsSync(reportFile), false, '零候选不写自检报告（与旧行为一致）')
    const reviewNotices = (await callRoute(noticeRoute)).body.notices
    assert.equal(reviewNotices.length, 1, 'v2.18.0：零候选复盘提醒同步留一条界面提示')
    assert.equal(reviewNotices[0].reviewOnly, true)
    assert.equal((await callRoute(noticeRoute, {
      method: 'POST', contentType: 'application/json', body: { action: 'consume', id: reviewNotices[0].id },
    })).body.consumed, true)
    assert.deepEqual((await callRoute(noticeRoute)).body.notices, [])

    // 同一批正文再来一次 turn/end：不重复注入
    emit('turn/end')
    await new Promise((resolve) => setTimeout(resolve, 60))
    assert.equal(injected.length, 1, '同一批正文不重复发结论复盘提醒')

    // compaction 时点不加结论复盘提醒
    emit('compaction/summary', { summary: [{ type: 'text', text: '摘要' }] })
    await new Promise((resolve) => setTimeout(resolve, 60))
    assert.equal(injected.length, 1, 'compaction 时点只在有候选时提醒，不额外发结论复盘')

    // 新一轮有新的助手正文（仍无技术断言词）：再次提醒
    events.push({
      type: 'assistant/message', seq: 2, time: Date.now(),
      data: { message: { content: [{ type: 'text', text: '另外记住：方案评审必须先写失败场景，再写通过标准。' }] } },
    })
    emit('assistant/message', events[1].data)
    emit('turn/end')
    const second = await waitFor(() => (injected.length === 2 ? injected[1] : undefined))
    assert.match(String(second?.content?.[0]?.text ?? ''), /没有新的未记录技术断言候选/)
  } finally {
    h.restore()
  }
})

test('v2.8.0：有候选时只发一条候选提醒（不叠加仅复盘）；recallInjectReminder=false 时零候选也不注入', async () => {
  const injected = []
  const h = await mount({}, { agents: { get: () => ({ inject: (message) => injected.push(message) }) } })
  try {
    const cwd = join(h.root, 'proj')
    mkdirSync(cwd, { recursive: true })
    const events = [{
      type: 'assistant/message', seq: 1, time: Date.now(),
      data: { message: { content: [{ type: 'text', text: '这套取数流程必须走 `frobnicateWidget(42)`，否则会漏项。' }] } },
    }]
    const session = { id: 'session-rt07', header: { cwd }, snapshotEvents: () => events }
    const listeners = h.listeners.get('session/event') ?? []
    const emit = (type, data = {}) => {
      for (const listener of listeners) listener(session, { type, seq: 9, time: Date.now(), data })
    }
    const settingsRoute = h.routes.find((r) => r.path === '/api/memory-hub/settings')

    // 第一轮有候选：只发候选提醒，不叠加结论复盘提醒
    emit('turn/end')
    const first = await waitFor(() => (injected.length === 1 ? injected[0] : undefined))
    const t1 = String(first?.content?.[0]?.text ?? '')
    assert.match(t1, /frobnicateWidget/)
    assert.doesNotMatch(t1, /没有新的未记录技术断言候选/)
    await new Promise((resolve) => setTimeout(resolve, 40))
    assert.equal(injected.length, 1, '有候选时一轮只发一条提醒')

    // 下一轮纯结论（无技术断言词），已有候选已提醒过 → 结论复盘提醒补上
    events.push({
      type: 'assistant/message', seq: 2, time: Date.now(),
      data: { message: { content: [{ type: 'text', text: '还有一条结论：遇到同类流程都先跑校验，再动数据。' }] } },
    })
    emit('assistant/message', events[1].data)
    emit('turn/end')
    const second = await waitFor(() => (injected.length === 2 ? injected[1] : undefined))
    assert.match(String(second?.content?.[0]?.text ?? ''), /没有新的未记录技术断言候选/)

    // 关掉 recallInjectReminder：零候选的 turn/end 也不再注入
    const off = await callRoute(settingsRoute, { method: 'POST', body: { patch: { recallInjectReminder: false } } })
    assert.equal(off.status, 200)
    events.push({
      type: 'assistant/message', seq: 3, time: Date.now(),
      data: { message: { content: [{ type: 'text', text: '再补充一个约定：材料归档前先核对版本号。' }] } },
    })
    emit('assistant/message', events[2].data)
    emit('turn/end')
    await new Promise((resolve) => setTimeout(resolve, 60))
    assert.equal(injected.length, 2, 'recallInjectReminder=false 时不注入（含仅结论复盘提醒）')
  } finally {
    h.restore()
  }
})

test('v2.9.4：AgentOptions 为空但会话有记录的模型选择时，轮末自动写入仍调用模型并落盘', async () => {
  const requests = []
  const payload = [
    '{"memories":[{"name":"auto-write-route-fallback","description":"自动写入的路由以会话记录为准","type":"project",',
    '"body":"轮末自动写入取会话记录的模型选择，AgentOptions 只在无选择时兜底。"}],',
    '"notes":[{"title":"自动写入路由探针","content":"轮末自动写入确实落盘了。","tags":["probe"],"triggers":["自动写入探针"]}],',
    '"skills":[]}',
  ].join('')
  const h = await mount({}, {
    agents: {
      get: () => ({
        options: {},
        model: { current: () => ({ provider: 'rec-route-provider', model: 'rec-route-model' }) },
      }),
    },
    llm: {
      stream: async function* (request) {
        requests.push(request)
        yield { type: 'text-delta', index: 0, text: payload }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
  })
  try {
    const cwd = join(h.root, 'proj')
    mkdirSync(cwd, { recursive: true })
    const events = []
    const session = { id: 'session-rt09', header: { cwd }, snapshotEvents: () => events }
    const listeners = h.listeners.get('session/event') ?? []
    const emit = (type, data = {}) => {
      for (const listener of listeners) listener(session, { type, seq: events.length + 1, time: Date.now(), data })
    }
    events.push({
      type: 'assistant/message', seq: 1, time: Date.now(),
      data: { message: { content: [{ type: 'text', text: '这轮定下一条约定：轮末自动写入按会话记录的模型选择调用。' }] } },
    })
    emit('assistant/message', events[0].data)
    emit('turn/end')

    const done = await waitFor(() => (requests.length === 1 ? requests[0] : undefined))
    assert.ok(done, '轮末应调用一次模型（AgentOptions 为空不再是拦截条件）')
    assert.equal(done.provider, 'rec-route-provider')
    assert.equal(done.model, 'rec-route-model')
    assert.equal(done.sessionId, 'session-rt09')

    await new Promise((resolve) => setTimeout(resolve, 60))
    const memoryFile = join(h.memory, '_user', 'auto-write-route-fallback.md')
    assert.ok(existsSync(memoryFile), '记忆应写入 memory/_user')
    assert.match(readFileSync(memoryFile, 'utf8'), /^---\nname: auto-write-route-fallback/)
    // v2.9.10：目录不存在时不凭空造目录，笔记落根目录（真实环境的「记忆中枢」目录存在时会归入其中）
    const noteFile = join(h.notes, '自动写入路由探针.md')
    assert.ok(existsSync(noteFile), '笔记应写入笔记库')
    const debugFile = join(h.memory, '_user', 'auto-write-debug.log')
    assert.ok(existsSync(debugFile), '调试落点应写入执行记录')
    assert.match(readFileSync(debugFile, 'utf8'), / written /)
  } finally {
    h.restore()
  }
})

test('v2.9.5：流被中断（finish=error）且 JSON 截断时，仍救回前几条并落盘', async () => {
  // 真机首个执行就是 finish=error：模型已输出 792 字符但被中断，v2.9.4 直接丢弃。
  const truncated = '{"memories":[{"name":"auto-write-partial","description":"截断也能救回","type":"project",'
    + '"body":"条目甲完整。"}], "notes":[{"title":"截断笔记","content":"乙条目被截断'
  const h = await mount({}, {
    agents: {
      get: () => ({
        options: { provider: 'rec-route-provider', model: 'rec-route-model' },
        model: { current: () => ({ provider: 'rec-route-provider', model: 'rec-route-model' }) },
      }),
    },
    llm: {
      stream: async function* () {
        yield { type: 'text-delta', index: 0, text: truncated }
        yield { type: 'finish', reason: { kind: 'error', failure: { message: 'upstream reset', code: 'provider-error', status: 502 } } }
      },
    },
  })
  try {
    const cwd = join(h.root, 'proj')
    mkdirSync(cwd, { recursive: true })
    const events = []
    const session = { id: 'session-rt10', header: { cwd }, snapshotEvents: () => events }
    const listeners = h.listeners.get('session/event') ?? []
    const emit = (type, data = {}) => {
      for (const listener of listeners) listener(session, { type, seq: events.length + 1, time: Date.now(), data })
    }
    events.push({
      type: 'assistant/message', seq: 1, time: Date.now(),
      data: { message: { content: [{ type: 'text', text: '这轮只记一条：中断也要救回已写出的完整条目。' }] } },
    })
    emit('assistant/message', events[0].data)
    emit('turn/end')
    await new Promise((resolve) => setTimeout(resolve, 100))

    const memoryFile = join(h.memory, '_user', 'auto-write-partial.md')
    assert.ok(existsSync(memoryFile), '中断时也应写入截断前完整的记忆条目')
    assert.match(readFileSync(memoryFile, 'utf8'), /name: auto-write-partial/)
    const debugText = readFileSync(join(h.memory, '_user', 'auto-write-debug.log'), 'utf8')
    assert.match(debugText, /stream-not-stop/, '中断原因应写进调试日志')
    assert.match(debugText, /upstream reset/, '日志应带上失败消息')
    assert.match(debugText, /written/, '救回后的写入结果应记录')
  } finally {
    h.restore()
  }
})

test('v2.9.7：上游无任何输出即报错时重试一次，第二次成功则照常落盘', async () => {
  let calls = 0
  const payload = '{"memories":[{"name":"auto-write-retry-ok","description":"重试后成功","type":"project",'
    + '"body":"第一次无输出，第二次成功。"}],"notes":[],"skills":[]}'
  const h = await mount({}, {
    agents: {
      get: () => ({
        options: { provider: 'rec-route-provider', model: 'rec-route-model' },
        model: { current: () => ({ provider: 'rec-route-provider', model: 'rec-route-model' }) },
      }),
    },
    llm: {
      stream: async function* () {
        calls += 1
        if (calls === 1) {
          yield { type: 'finish', reason: { kind: 'error', failure: { message: 'Response incomplete: length', code: 'PI_AI_ERROR' } } }
          return
        }
        yield { type: 'text-delta', index: 0, text: payload }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
  })
  try {
    const cwd = join(h.root, 'proj')
    mkdirSync(cwd, { recursive: true })
    const events = []
    const session = { id: 'session-rt11', header: { cwd }, snapshotEvents: () => events }
    const listeners = h.listeners.get('session/event') ?? []
    const emit = (type, data = {}) => {
      for (const listener of listeners) listener(session, { type, seq: events.length + 1, time: Date.now(), data })
    }
    events.push({
      type: 'assistant/message', seq: 1, time: Date.now(),
      data: { message: { content: [{ type: 'text', text: '这轮定一条：无输出报错就重试一次。' }] } },
    })
    emit('assistant/message', events[0].data)
    emit('turn/end')

    const memoryFile = join(h.memory, '_user', 'auto-write-retry-ok.md')
    const ok = await waitFor(() => (existsSync(memoryFile) ? true : undefined), 9000)
    assert.ok(ok, '重试后应写入记忆')
    assert.equal(calls, 2, '应恰好重试一次')
    assert.match(readFileSync(join(h.memory, '_user', 'auto-write-debug.log'), 'utf8'), /retry/)
  } finally {
    h.restore()
  }
})

test('v2.9.8：写入侧跳过同名条目，不覆盖已有记忆', async () => {
  const h = await mount({}, {
    agents: {
      get: () => ({
        options: { provider: 'rec-route-provider', model: 'rec-route-model' },
        model: { current: () => ({ provider: 'rec-route-provider', model: 'rec-route-model' }) },
      }),
    },
    llm: {
      stream: async function* () {
        yield { type: 'text-delta', index: 0, text: '{"memories":[{"name":"auto-write-exists","description":"d","type":"project","body":"新内容不应覆盖旧内容。"}],"notes":[],"skills":[]}' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
  })
  try {
    const cwd = join(h.root, 'proj')
    mkdirSync(cwd, { recursive: true })
    const seed = join(h.memory, '_user', 'auto-write-exists.md')
    mkdirSync(join(h.memory, '_user'), { recursive: true })
    const original = '---\nname: auto-write-exists\ndescription: 旧条目\ntype: project\nscope: user\n---\n\n旧内容。\n'
    writeFileSync(seed, original, 'utf8')
    const events = []
    const session = { id: 'session-rt12', header: { cwd }, snapshotEvents: () => events }
    const listeners = h.listeners.get('session/event') ?? []
    const emit = (type, data = {}) => {
      for (const listener of listeners) listener(session, { type, seq: events.length + 1, time: Date.now(), data })
    }
    events.push({
      type: 'assistant/message', seq: 1, time: Date.now(),
      data: { message: { content: [{ type: 'text', text: '这轮再讲一遍同名条目：只保留原记录。' }] } },
    })
    emit('assistant/message', events[0].data)
    emit('turn/end')
    await new Promise((resolve) => setTimeout(resolve, 150))

    assert.equal(readFileSync(seed, 'utf8'), original, '同名条目不应被覆盖')
    assert.match(readFileSync(join(h.memory, '_user', 'auto-write-debug.log'), 'utf8'), /skipped/)
  } finally {
    h.restore()
  }
})

test('v2.9.9：自动写入的笔记按现有文件夹归纳，匹配不到才放根目录', async () => {
  const entries = [
    { title: 'DSH 插件热修流程', content: '私改插件的方法。', tags: ['DSH'], triggers: ['插件热修'] },
    { title: '插件热修的另一条记录', content: '标题不含目录名，靠语义兜底。', tags: [], triggers: ['插件热修'] },
    { title: '泛泛的一条笔记', content: '没有归属线索。', tags: [], triggers: [] },
  ]
  const h = await mount({ hubSettings: { autoWriteMaxItems: 5 } }, {
    agents: {
      get: () => ({
        options: { provider: 'rec-route-provider', model: 'rec-route-model' },
        model: { current: () => ({ provider: 'rec-route-provider', model: 'rec-route-model' }) },
      }),
    },
    llm: {
      stream: async function* () {
        yield { type: 'text-delta', index: 0, text: JSON.stringify({ memories: [], notes: entries, skills: [] }) }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
  })
  try {
    for (const rel of ['DSH', join('DSH', '插件与热修')]) mkdirSync(join(h.notes, rel), { recursive: true })
    const cwd = join(h.root, 'proj')
    mkdirSync(cwd, { recursive: true })
    const events = []
    const session = { id: 'session-rt13', header: { cwd }, snapshotEvents: () => events }
    const listeners = h.listeners.get('session/event') ?? []
    const emit = (type, data = {}) => {
      for (const listener of listeners) listener(session, { type, seq: events.length + 1, time: Date.now(), data })
    }
    events.push({
      type: 'assistant/message', seq: 1, time: Date.now(),
      data: { message: { content: [{ type: 'text', text: '这轮讲了三类做法：插件热修、外部工具用法，以及一条泛笔记。' }] } },
    })
    emit('assistant/message', events[0].data)
    emit('turn/end')
    await new Promise((resolve) => setTimeout(resolve, 150))

    assert.ok(existsSync(join(h.notes, 'DSH', 'DSH-插件热修流程.md')), '标题含目录名的笔记应归入该目录')
    assert.ok(existsSync(join(h.notes, 'DSH', '插件热修的另一条记录.md')), '标题不含目录名时按语义兜底归入 DSH')
    const rootNote = join(h.notes, '泛泛的一条笔记.md')
    assert.ok(existsSync(rootNote), '无线索的笔记放根目录')
    assert.ok(!existsSync(join(h.notes, 'DSH', '外部工具-使用说明.md')), '不应把第二条误归入 DSH')
    const debugText = readFileSync(join(h.memory, '_user', 'auto-write-debug.log'), 'utf8')
    assert.match(debugText, /noteFolders/, '日志应记录笔记归入的目录')
  } finally {
    h.restore()
  }
})

test('v2.9.11：宿主持有 memory_write 工具时，记忆走工具写入（以便重建索引）', async () => {
  const toolCalls = []
  let h
  const agentStub = {
    options: { provider: 'rec-route-provider', model: 'rec-route-model' },
    model: { current: () => ({ provider: 'rec-route-provider', model: 'rec-route-model' }) },
    session: { id: 'session-rt14', header: { get cwd() { return join(h.root, 'proj') } } },
  }
  h = await mount({}, {
    agents: {
      get: () => agentStub,
    },
    llm: {
      stream: async function* () {
        yield {
          type: 'text-delta',
          index: 0,
          text: JSON.stringify({
            memories: [{ name: 'via-tool-memory', description: '走工具写入', type: 'reference', body: '经 memory_write 写入，索引随之重建。' }],
            notes: [{ title: '工具路径笔记', content: '笔记仍落盘。', tags: ['probe'], triggers: ['工具路径'] }],
            skills: [],
          }),
        }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
  })
  try {
    h.ctx.tools.get = () => ({
      name: 'memory_write',
      execute: async (args, exec) => {
        toolCalls.push({ args, hasAgent: exec?.agent !== undefined })
        return { operation: 'create', name: args.name, scope: args.scope }
      },
    })
    const cwd = join(h.root, 'proj')
    mkdirSync(cwd, { recursive: true })
    const events = []
    const session = { id: 'session-rt14', header: { cwd }, snapshotEvents: () => events }
    const listeners = h.listeners.get('session/event') ?? []
    const emit = (type, data = {}) => {
      for (const listener of listeners) listener(session, { type, seq: events.length + 1, time: Date.now(), data })
    }
    events.push({
      type: 'assistant/message', seq: 1, time: Date.now(),
      data: { message: { content: [{ type: 'text', text: '这轮定下：记忆写入统一走工具，索引才会跟着更新。' }] } },
    })
    emit('assistant/message', events[0].data)
    emit('turn/end')
    await new Promise((resolve) => setTimeout(resolve, 150))

    assert.equal(toolCalls.length, 1, '应调用一次 memory_write 工具')
    assert.equal(toolCalls[0].args.name, 'via-tool-memory')
    assert.equal(toolCalls[0].args.scope, 'user')
    assert.equal(toolCalls[0].args.type, 'reference')
    assert.ok(toolCalls[0].hasAgent, '应把 agent 传给工具')
    assert.ok(!existsSync(join(h.memory, '_user', 'via-tool-memory.md')), '走工具时不应再直写记忆文件')
    assert.ok(existsSync(join(h.notes, '工具路径笔记.md')), '笔记仍按文件落盘')
    const debugText = readFileSync(join(h.memory, '_user', 'auto-write-debug.log'), 'utf8')
    assert.match(debugText, /"memoryVia":"tool"/, '日志应标明写入方式')
  } finally {
    h.restore()
  }
})

test('v2.9.12：标题带版本号且正文含多版本小节的笔记，归到「记忆中枢/开发日志」', async () => {
  const devLog = {
    title: '记忆中枢 v2.9 自动写入：inject 缺 llm/agents 导致静默不执行',
    content: ['## v2.9.0 起因', '## v2.9.1 修法', '## v2.9.4 根因', 'commit 9cd543c / tag v2.9.8', '评分 Δ+3.85'].join('\n'),
    tags: ['记忆中枢', '自动写入'],
    triggers: ['记忆中枢 自动写入'],
  }
  const plain = { title: '普通自动写入笔记', content: '只是规则说明。', tags: ['记忆中枢'], triggers: ['自动写入'] }
  const h = await mount({ hubSettings: { autoWriteMaxItems: 5 } }, {
    agents: {
      get: () => ({
        options: { provider: 'rec-route-provider', model: 'rec-route-model' },
        model: { current: () => ({ provider: 'rec-route-provider', model: 'rec-route-model' }) },
      }),
    },
    llm: {
      stream: async function* () {
        yield { type: 'text-delta', index: 0, text: JSON.stringify({ memories: [], notes: [devLog, plain], skills: [] }) }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
  })
  try {
    mkdirSync(join(h.notes, '记忆中枢', '开发日志'), { recursive: true })
    const cwd = join(h.root, 'proj')
    mkdirSync(cwd, { recursive: true })
    const events = []
    const session = { id: 'session-rt15', header: { cwd }, snapshotEvents: () => events }
    const listeners = h.listeners.get('session/event') ?? []
    const emit = (type, data = {}) => {
      for (const listener of listeners) listener(session, { type, seq: events.length + 1, time: Date.now(), data })
    }
    events.push({
      type: 'assistant/message', seq: 1, time: Date.now(),
      data: { message: { content: [{ type: 'text', text: '这轮定下：开发日志按内容性质归到深层目录。' }] } },
    })
    emit('assistant/message', events[0].data)
    emit('turn/end')
    await new Promise((resolve) => setTimeout(resolve, 150))

    const devLogFile = join(h.notes, '记忆中枢', '开发日志', '记忆中枢-v29-自动写入inject-缺-llmagents-导致静默不执行.md')
    assert.ok(existsSync(devLogFile), '开发日志应归入深层目录')
    assert.ok(existsSync(join(h.notes, '记忆中枢', '普通自动写入笔记.md')), '普通笔记仍归浅层「记忆中枢」')
    assert.match(readFileSync(join(h.memory, '_user', 'auto-write-debug.log'), 'utf8'), /记忆中枢\/开发日志/)
  } finally {
    h.restore()
  }
})

test('v2.13.0：自动写入按正文线索归档，模型建议的新目录一轮最多建一个', async () => {
  const entries = [
    { title: '正文带线索的笔记', content: '正文里提到外部工具的用法。', tags: [], triggers: [] },
    { title: '全新主题笔记', content: '没有现成目录可归。', tags: [], triggers: [], folder: '新主题' },
    { title: '第二个新主题笔记', content: '同轮第二个新目录。', tags: [], triggers: [], folder: '另一主题' },
  ]
  const h = await mount({ hubSettings: { autoWriteMaxItems: 5 } }, {
    agents: {
      get: () => ({
        options: { provider: 'rec-route-provider', model: 'rec-route-model' },
        model: { current: () => ({ provider: 'rec-route-provider', model: 'rec-route-model' }) },
      }),
    },
    llm: {
      stream: async function* () {
        yield { type: 'text-delta', index: 0, text: JSON.stringify({ memories: [], notes: entries, skills: [] }) }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
  })
  try {
    mkdirSync(join(h.notes, '外部工具'), { recursive: true })
    const cwd = join(h.root, 'proj')
    mkdirSync(cwd, { recursive: true })
    const events = []
    const session = { id: 'session-rt18', header: { cwd }, snapshotEvents: () => events }
    const listeners = h.listeners.get('session/event') ?? []
    const emit = (type, data = {}) => {
      for (const listener of listeners) listener(session, { type, seq: events.length + 1, time: Date.now(), data })
    }
    events.push({
      type: 'assistant/message', seq: 1, time: Date.now(),
      data: { message: { content: [{ type: 'text', text: '这轮记三条：外部工具用法、两个新主题。' }] } },
    })
    emit('assistant/message', events[0].data)
    emit('turn/end')
    await new Promise((resolve) => setTimeout(resolve, 150))

    assert.ok(existsSync(join(h.notes, '外部工具', '正文带线索的笔记.md')), '正文命中目录名时应归入该目录')
    assert.ok(existsSync(join(h.notes, '新主题', '全新主题笔记.md')), '模型建议的新目录应被创建')
    assert.ok(existsSync(join(h.notes, '新主题', '第二个新主题笔记.md')), '同轮后续命中刚建的目录应复用它，不再新建')
    assert.ok(!existsSync(join(h.notes, '另一主题')), '不应创建第二个新目录')
  } finally {
    h.restore()
  }
})
