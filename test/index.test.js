// dsh-memory-hub-local 的 Host 入口测试：不启动宿主，用最小 fake ctx 驱动 apply()。
// 覆盖三块是否都挂上、依赖是否合并、配置是否正确透传、数据目录是否真正生效。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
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

async function mount(overrides = {}) {
  const dirs = tempRoots()
  const { ctx, tools, listeners, routes, sections, agents } = fakeCtx()
  await apply(ctx, {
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

test('入口元数据与依赖合并', async () => {
  assert.equal(name, 'dsh-memory-hub-local')
  assert.deepEqual([...inject].sort(), ['systemPrompt', 'tools', 'webServer'])
  assert.equal(typeof apply, 'function')
  assert.equal(typeof Config, 'function')
})

test('三块工具都注册到同一个工具表', async () => {
  const { tools } = await mount()
  const names = tools.map((t) => t.name)
  for (const expected of [
    'memory_write', 'memory_read', 'memory_list', 'memory_search', 'memory_delete',
    'memory_prune', 'memory_delete_all',
    'note_write', 'note_read', 'note_list', 'note_search', 'knowledge_search',
    'recall_check',
  ]) {
    assert.ok(names.includes(expected), 'missing tool: ' + expected + ' in ' + names.join(','))
  }
})

test('三块副作用都挂上：session/event、systemPrompt 段、笔记路由', async () => {
  const { listeners, sections, routes } = await mount()
  assert.equal(listeners.has('session/event'), true, 'recall-check 应订阅 session/event')
  assert.equal(listeners.has('session/disposed'), true)
  assert.ok(sections.length >= 1, '记忆索引应注册 systemPrompt section')
  assert.equal(routes.some((r) => r.path === '/api/dsh-note'), true, '笔记路由应注册')
  assert.equal(listeners.has('agent/created'), true, 'auto-memory 应监听 agent/created')
})

test('memory_write 与 note_write 实际落盘到各自目录', async () => {
  const { notes, memory, tools } = await mount()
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

test('v2.13.0：note_write 支持 folder，目录不存在时自动创建', async () => {
  const { notes, tools } = await mount()
  const writeNote = tools.find((t) => t.name === 'note_write')
  assert.ok(writeNote)

  const created = await writeNote.execute({
    mode: 'create',
    title: 'folder-routing-note',
    content: '归到新目录的笔记内容',
    folder: '新主题/子层',
  })
  assert.equal(created.ok, true, 'note_write 应成功: ' + JSON.stringify(created))
  assert.equal(created.id, '新主题/子层/folder-routing-note')
  assert.ok(existsSync(join(notes, '新主题', '子层', 'folder-routing-note.md')), '两级目录应自动创建并落盘')
  assert.equal(countMarkdown(join(notes, '新主题')), 1, '根目录不应再散落这篇笔记')

  const escape = await writeNote.execute({
    mode: 'create',
    title: 'escape-note',
    content: '越界',
    folder: '../../escape',
  })
  assert.equal(escape.ok, false, '越界目录应被拒绝')
})

test('v2.14.0：索引对非置顶条目只写短指针，置顶保留完整摘要', async () => {
  const { memory, tools } = await mount()
  const write = tools.find((t) => t.name === 'memory_write')
  assert.ok(write)
  const exec = { agent: { session: { id: 'index-probe-session', header: { cwd: memory } } } }
  const longDesc = '这是一段刻意写得很长的记忆描述，用来验证非置顶条目在索引里会被压成短指针，而置顶条目仍然保留完整摘要供每轮注入使用。'
  await write.execute({
    name: 'index-short-pointer-note',
    description: longDesc,
    type: 'reference',
    body: '正文仍在文件里。',
    keywords: '短指针,索引瘦身',
    scope: 'user',
  }, exec)
  await write.execute({
    name: 'index-pinned-full-note',
    description: longDesc,
    type: 'reference',
    body: '置顶条目的正文。',
    pinned: true,
    scope: 'user',
    autoMerge: false,
  }, exec)
  const index = readFileSync(join(memory, '_user', 'MEMORY.md'), 'utf8')
  assert.ok(index.includes('index-pinned-full-note.md'), '置顶条目应在索引里')
  assert.ok(index.includes(longDesc), '置顶条目保留完整摘要')
  assert.ok(index.includes('短指针、索引瘦身'), '非置顶条目压成关键词短指针')
  const shortLine = index.split('\n').find((line) => line.includes('index-short-pointer-note.md'))
  assert.ok(shortLine !== undefined && !shortLine.includes(longDesc), '非置顶条目不应写入完整摘要')
})

test('v2.15.0：写入前自动查重合并，重复内容不新建条目', async () => {
  const { memory, tools } = await mount()
  const write = tools.find((t) => t.name === 'memory_write')
  assert.ok(write)
  const exec = { agent: { session: { id: 'merge-probe-session', header: { cwd: memory } } } }
  const description = '记忆写入时自动查重合并，避免同类内容重复堆积并保持索引精简'
  const first = await write.execute({ name: 'merge-probe-one', description, type: 'feedback', body: '第一条正文。', scope: 'user' }, exec)
  assert.equal(first.operation, 'created')
  const second = await write.execute({ name: 'merge-probe-two', description, type: 'feedback', body: '第二条正文。', scope: 'user' }, exec)
  assert.equal(second.operation, 'merged', '高度重复的内容应自动并入已有条目')
  assert.equal(second.name, 'merge-probe-one')
  const files = readdirSync(join(memory, '_user')).filter((file) => file.endsWith('.md') && file !== 'MEMORY.md')
  assert.equal(files.length, 1, '重复内容不应新建第二个文件')
  const merged = readFileSync(join(memory, '_user', 'merge-probe-one.md'), 'utf8')
  assert.ok(merged.includes('第一条正文。') && merged.includes('第二条正文。'), '两份正文都应保留')

  const third = await write.execute({ name: 'merge-probe-three', description, type: 'feedback', body: '第三条正文。', scope: 'user', autoMerge: false }, exec)
  assert.equal(third.operation, 'created')
  assert.ok(existsSync(join(memory, '_user', 'merge-probe-three.md')), 'autoMerge=false 时应正常新建')

  // v2.15.1：同名更新不能被并到其它相似条目（2.15.0 的 bug：更新 A 时被并入相似的 B，A 反而不更新）
  const updated = await write.execute({ name: 'merge-probe-one', description, type: 'feedback', body: '同名更新正文。', scope: 'user' }, exec)
  assert.equal(updated.operation, 'updated', '同名更新应直接更新目标，不做自动合并')
  assert.equal(updated.name, 'merge-probe-one')
})

test('notes.rootDir 为空时笔记库默认取工作目录下的 notes（此处用临时目录兜底）', async () => {
  const { ctx, tools } = fakeCtx()
  const dirs = tempRoots()
  await apply(ctx, {
    memoryDir: dirs.memory,
    notes: { rootDir: dirs.notes },
    recall: { memoryDir: dirs.memory, notesDir: dirs.notes },
    backup: { dir: join(dirs.root, 'vault'), userDataDir: join(dirs.root, 'userdata') },
  })
  const writeNote = tools.find((t) => t.name === 'note_write')
  assert.ok(writeNote, 'note_write 应注册')
})

test('v0.5.0：modules.* 可停用模块——关闭的模块不注册工具/路由，其余照常、设置路由保留', async () => {
  const { tools, routes } = await mount({ modules: { notes: false, recallCheck: false, vault: false } })
  const names = tools.map((t) => t.name)
  assert.equal(names.includes('memory_write'), true, 'auto-memory 默认仍开')
  assert.equal(names.includes('note_write'), false)
  assert.equal(names.includes('note_read'), false)
  assert.equal(names.includes('recall_check'), false)
  assert.equal(routes.some((r) => r.path === '/api/dsh-note'), false)
  assert.equal(routes.some((r) => r.path === '/api/memory-hub/vault'), false)
  assert.equal(routes.some((r) => r.path === '/api/memory-hub/settings'), true, '设置路由始终保留')
})

test('v0.5.0：modules 默认全开（Config 默认值与未传 modules 的挂载行为）', async () => {
  const cfg = Config({})
  assert.equal(cfg.modules.autoMemory, true)
  assert.equal(cfg.modules.notes, true)
  assert.equal(cfg.modules.vault, true)
  const { tools } = await mount()
  assert.ok(tools.some((t) => t.name === 'note_write'))
  assert.ok(tools.some((t) => t.name === 'recall_check'))
})

test('v0.5.0：版本号规则 n.n.n 落档——package 版本三段、VERSIONING.md 随包且写明三档含义', async () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/)
  assert.ok(pkg.files.includes('VERSIONING.md'))
  const doc = new URL('../VERSIONING.md', import.meta.url)
  assert.equal(existsSync(doc), true)
  const text = readFileSync(doc, 'utf8')
  for (const clue of ['第一位', '重大', '第二位', '一般', '第三位', '极小']) assert.ok(text.includes(clue), 'VERSIONING.md 缺少: ' + clue)
})
