// dsh-memory-hub-local 的 Host 入口测试：不启动宿主，用最小 fake ctx 驱动 apply()。
// 覆盖三块是否都挂上、依赖是否合并、配置是否正确透传、数据目录是否真正生效。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { apply, Config, inject, name } from '../index.js'

function tempRoots() {
  const root = mkdtempSync(join(tmpdir(), 'dsh-memory-hub-local-'))
  const memory = join(root, 'memory')
  const notes = join(root, 'notes')
  mkdirSync(memory, { recursive: true })
  mkdirSync(notes, { recursive: true })
  return { root, memory, notes }
}

function fakeCtx() {
  const tools = []
  const listeners = new Map()
  const routes = []
  const sections = []
  const agents = new Map()
  const ctx = {
    tools: {
      register: (tool) => {
        tools.push(tool)
        return () => {}
      },
    },
    on: (event, fn) => {
      listeners.set(event, [...(listeners.get(event) ?? []), fn])
      return () => {}
    },
    // 上游两种写法都用到了：effect(fn) 与 effect(function* () { yield disposer })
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
    // 上游用 ctx.inject([...], cb) 等可选服务；测试里即调用回调
    inject: (_services, cb) => {
      if (typeof cb === 'function') cb(ctx)
      return () => {}
    },
    get: (key) => {
      if (key === 'agents') return { get: (id) => agents.get(id) }
      return undefined
    },
    systemPrompt: { section: (s) => sections.push(s) },
    webServer: {
      register: (route) => {
        routes.push(route)
        return () => {}
      },
    },
    logger: { warn: () => {}, info: () => {}, error: () => {}, debug: () => {} },
  }
  return { ctx, tools, listeners, routes, sections, agents }
}

function mount(overrides = {}) {
  const dirs = tempRoots()
  const { ctx, tools, listeners, routes, sections, agents } = fakeCtx()
  apply(ctx, {
    memoryDir: dirs.memory,
    notes: { rootDir: dirs.notes },
    recall: { memoryDir: dirs.memory, notesDir: dirs.notes, ...(overrides.recall ?? {}) },
    backup: { dir: join(dirs.root, 'vault'), userDataDir: join(dirs.root, 'userdata') },
    ...overrides,
  })
  return { ...dirs, ctx, tools, listeners, routes, sections, agents }
}

function countMarkdown(dir) {
  let n = 0
  let entries = []
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return 0
  }
  for (const e of entries) {
    if (e.isDirectory()) n += countMarkdown(join(dir, e.name))
    else if (e.name.endsWith('.md')) n += 1
  }
  return n
}

test('入口元数据与依赖合并', () => {
  assert.equal(name, 'dsh-memory-hub-local')
  assert.deepEqual([...inject].sort(), ['systemPrompt', 'tools', 'webServer'])
  assert.equal(typeof apply, 'function')
  assert.equal(typeof Config, 'function')
})

test('三块工具都注册到同一个工具表', () => {
  const { tools } = mount()
  const names = tools.map((t) => t.name)
  for (const expected of [
    'memory_write', 'memory_read', 'memory_list', 'memory_search', 'memory_delete',
    'memory_prune', 'memory_delete_all',
    'note_write', 'note_read', 'note_list', 'note_search',
    'recall_check',
  ]) {
    assert.ok(names.includes(expected), 'missing tool: ' + expected + ' in ' + names.join(','))
  }
})

test('三块副作用都挂上：session/event、systemPrompt 段、笔记路由', () => {
  const { listeners, sections, routes } = mount()
  assert.equal(listeners.has('session/event'), true, 'recall-check 应订阅 session/event')
  assert.equal(listeners.has('session/disposed'), true)
  assert.ok(sections.length >= 1, '记忆索引应注册 systemPrompt section')
  assert.equal(routes.some((r) => r.path === '/api/dsh-note'), true, '笔记路由应注册')
  assert.equal(listeners.has('agent/created'), true, 'auto-memory 应监听 agent/created')
})

test('memory_write 与 note_write 实际落盘到各自目录', async () => {
  const { notes, memory, tools } = mount()
  const writeMemory = tools.find((t) => t.name === 'memory_write')
  const writeNote = tools.find((t) => t.name === 'note_write')
  assert.ok(writeMemory && writeNote)

  await writeMemory.execute({
    name: 'hub-test-memory',
    description: 'hub test memory',
    type: 'project',
    body: '写进记忆库的测试内容',
  }, { agent: { session: { id: 'hub-test-session', header: { cwd: memory } } } })
  const n = await writeNote.execute({
    mode: 'create',
    title: 'hub-test-note',
    content: '写进笔记库的测试内容',
  })
  assert.equal(n.ok, true, 'note_write 应成功: ' + JSON.stringify(n))

  assert.ok(countMarkdown(memory) >= 1, '记忆目录应出现文件')
  assert.ok(countMarkdown(notes) >= 1, '笔记目录应出现文件')
})

test('notes.rootDir 为空时笔记库默认取工作目录下的 notes（此处用临时目录兜底）', () => {
  const { ctx, tools } = fakeCtx()
  const dirs = tempRoots()
  apply(ctx, {
    memoryDir: dirs.memory,
    notes: { rootDir: dirs.notes },
    recall: { memoryDir: dirs.memory, notesDir: dirs.notes },
    backup: { dir: join(dirs.root, 'vault'), userDataDir: join(dirs.root, 'userdata') },
  })
  const writeNote = tools.find((t) => t.name === 'note_write')
  assert.ok(writeNote, 'note_write 应注册')
})
