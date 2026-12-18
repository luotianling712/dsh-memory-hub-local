// 信息丢失防护：清理 fail-closed（保护数据损坏时中止扫描）、递归统计活动时间、
// memory_write 超长显式报错、同名覆盖前保存 .history 快照并在 memory_read 暴露。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { apply } from '../index.js'

function fakeCtx(services = {}) {
  const tools = []
  const routes = []
  const ctx = {
    tools: { register: (tool) => { tools.push(tool); return () => {} } },
    on: () => () => {},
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
    webServer: { register: (route) => { routes.push(route); return () => {} }, getOrigin: () => 'http://127.0.0.1:11878' },
    logger: { warn: () => {}, info: () => {}, error: () => {}, debug: () => {} },
  }
  return { ctx, tools, routes }
}

async function mount(services = {}) {
  const root = mkdtempSync(join(tmpdir(), 'dsh-memory-hub-hardening-'))
  const dshHome = join(root, 'dsh-home')
  mkdirSync(join(dshHome, 'storages'), { recursive: true })
  mkdirSync(join(root, 'memory'), { recursive: true })
  mkdirSync(join(root, 'notes'), { recursive: true })
  const oldEnv = process.env.DSH_HOME
  process.env.DSH_HOME = dshHome
  const harness = fakeCtx(services)
  await apply(harness.ctx, {
    memoryDir: join(root, 'memory'),
    notes: { rootDir: join(root, 'notes') },
    recall: { memoryDir: join(root, 'memory'), notesDir: join(root, 'notes') },
    backup: { dir: join(root, 'vault'), userDataDir: join(root, 'userdata') },
  })
  return {
    root, dshHome, ...harness,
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

async function callRoute(route, { method = 'GET', url, body } = {}) {
  const req = {
    method,
    url: url ?? route.path,
    headers: { host: '127.0.0.1:11878' },
    socket: { remoteAddress: '127.0.0.1' },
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

function walkFiles(dir, out = []) {
  let entries = []
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walkFiles(full, out)
    else if (entry.isFile()) out.push(full)
  }
  return out
}

const OLD = Date.UTC(2026, 0, 1)

function makeSessionDir(dshHome, id, mtime) {
  const dir = join(dshHome, 'sessions', '--C-w--', id)
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'session.v4.jsonl.zstd')
  writeFileSync(file, 'x'.repeat(64))
  const date = new Date(mtime)
  utimesSync(file, date, date)
}

function sessionQueryFor(sessions) {
  return {
    listSessions: async () => sessions,
    readTitleSnapshots: async (ids) => ids.map((sessionId) => ({
      sessionId, status: 'fulfilled', value: { title: { title: 'T-' + sessionId } },
    })),
  }
}

test('收藏文件损坏时清理扫描 fail-closed：GET/POST 都报错且不调用 purge', async () => {
  const sessions = [{ header: { id: 'session-old', cwd: 'C:/w', createdAt: OLD, origin: null }, live: false }]
  const h = await mount({ sessionQuery: sessionQueryFor(sessions) })
  const originalFetch = globalThis.fetch
  let called = false
  globalThis.fetch = async () => { called = true; throw new Error('must not be called') }
  try {
    makeSessionDir(h.dshHome, 'session-old', OLD)
    writeFileSync(join(h.dshHome, 'storages', 'manage-session-favorites.json'), '{not json')
    const route = h.routes.find((r) => r.path === '/api/memory-hub/sessions/cleanup')

    const scan = await callRoute(route, { url: '/api/memory-hub/sessions/cleanup?days=30' })
    assert.equal(scan.status, 500)
    assert.equal(scan.body.ok, false)
    assert.match(scan.body.error, /保护性数据不可用/)

    const del = await callRoute(route, { method: 'POST', body: { sessionIds: ['session-old'], days: 30 } })
    assert.equal(del.status, 500)
    assert.equal(del.body.ok, false)
    assert.equal(called, false)
  } finally {
    globalThis.fetch = originalFetch
    h.restore()
  }
})

test('查看记录文件损坏时清理 fail-closed，且上报查看不会把损坏文件覆盖成空表', async () => {
  const sessions = [{ header: { id: 'session-old', cwd: 'C:/w', createdAt: OLD, origin: null }, live: false }]
  const h = await mount({ sessionQuery: sessionQueryFor(sessions) })
  try {
    makeSessionDir(h.dshHome, 'session-old', OLD)
    const viewFile = join(h.dshHome, 'storages', 'dsh-memory-hub-session-views.json')
    writeFileSync(viewFile, '{broken')
    const cleanupRoute = h.routes.find((r) => r.path === '/api/memory-hub/sessions/cleanup')
    const seenRoute = h.routes.find((r) => r.path === '/api/memory-hub/sessions/seen')

    const scan = await callRoute(cleanupRoute, { url: '/api/memory-hub/sessions/cleanup?days=30' })
    assert.equal(scan.status, 500)
    assert.match(scan.body.error, /保护性数据不可用/)

    const seen = await callRoute(seenRoute, { method: 'POST', body: { sessionIds: ['session-old'] } })
    assert.equal(seen.status, 500)
    assert.equal(readFileSync(viewFile, 'utf8'), '{broken')
  } finally {
    h.restore()
  }
})

test('会话活动时间递归统计子目录：子目录里有新文件就不算闲置', async () => {
  const sessions = [
    { header: { id: 'session-nested-active', cwd: 'C:/w', createdAt: OLD, origin: null }, live: false },
    { header: { id: 'session-really-old', cwd: 'C:/w', createdAt: OLD, origin: null }, live: false },
  ]
  const h = await mount({ sessionQuery: sessionQueryFor(sessions) })
  try {
    makeSessionDir(h.dshHome, 'session-nested-active', OLD)
    const nested = join(h.dshHome, 'sessions', '--C-w--', 'session-nested-active', 'sub')
    mkdirSync(nested, { recursive: true })
    const nestedFile = join(nested, 'child.jsonl')
    writeFileSync(nestedFile, 'fresh')
    const now = new Date()
    utimesSync(nestedFile, now, now)
    makeSessionDir(h.dshHome, 'session-really-old', OLD)
    writeFileSync(join(h.dshHome, 'storages', 'manage-session-favorites.json'), JSON.stringify({ favoriteSessionIds: [] }))

    const route = h.routes.find((r) => r.path === '/api/memory-hub/sessions/cleanup')
    const scan = await callRoute(route, { url: '/api/memory-hub/sessions/cleanup?days=1' })
    assert.equal(scan.status, 200)
    assert.deepEqual(scan.body.items.map((item) => item.id), ['session-really-old'])
  } finally {
    h.restore()
  }
})

test('memory_write 超长字段显式报错且不落盘（不再静默截断）', async () => {
  const h = await mount()
  try {
    const write = h.tools.find((t) => t.name === 'memory_write')
    const exec = { agent: { session: { id: 'sess', header: { cwd: h.root } } } }
    const base = { name: 'too-long', description: 'd', type: 'project', body: 'ok' }

    await assert.rejects(write.execute({ ...base, body: 'x'.repeat(2001) }, exec), /正文超过 2000/)
    await assert.rejects(write.execute({ ...base, description: 'x'.repeat(161) }, exec), /描述超过 160/)
    await assert.rejects(write.execute({ ...base, title: 'x'.repeat(81) }, exec), /标题超过 80/)
    await assert.rejects(write.execute({ ...base, keywords: 'a,b,c,d,e,f' }, exec), /关键词最多 5 个/)
    await assert.rejects(write.execute({ ...base, keywords: 'x'.repeat(25) }, exec), /关键词超过 24 字符/)

    const files = walkFiles(join(h.root, 'memory')).filter((f) => f.endsWith('too-long.md'))
    assert.equal(files.length, 0)
  } finally {
    h.restore()
  }
})

test('memory_write 同名覆盖前保存旧正文快照，memory_read includeHistory 能看到快照', async () => {
  const h = await mount()
  try {
    const write = h.tools.find((t) => t.name === 'memory_write')
    const read = h.tools.find((t) => t.name === 'memory_read')
    const exec = { agent: { session: { id: 'sess', header: { cwd: h.root } } } }
    await write.execute({ name: 'snap-test', description: 'v1', type: 'project', body: 'FIRST_VERSION_BODY' }, exec)
    await write.execute({ name: 'snap-test', description: 'v2', type: 'project', body: 'SECOND_VERSION_BODY' }, exec)

    const all = walkFiles(join(h.root, 'memory'))
    const snapshots = all.filter((f) => f.includes(join('.history', 'snap-test')))
    assert.equal(snapshots.length, 1)
    assert.match(readFileSync(snapshots[0], 'utf8'), /FIRST_VERSION_BODY/)
    const current = all.find((f) => f.endsWith('snap-test.md'))
    assert.ok(current, 'current memory file should exist')
    assert.match(readFileSync(current, 'utf8'), /SECOND_VERSION_BODY/)

    const value = await read.execute({ name: 'snap-test', scope: 'project', includeHistory: true }, exec)
    assert.ok(Array.isArray(value.snapshots))
    assert.equal(value.snapshots.length, 1)
    assert.equal(typeof value.snapshots[0].file, 'string')
    const rendered = read.output.render({}, value).map((part) => part.text).join('\n')
    assert.match(rendered, /Local snapshots before overwrite/)
    assert.match(rendered, /FIRST_VERSION_BODY|snap-test/)
    assert.ok(statSync(snapshots[0]).size > 0)
  } finally {
    h.restore()
  }
})

test('体验设置路由：GET 返回默认值与范围，POST 保存、非法值 400、null 恢复默认', async () => {
  const h = await mount()
  try {
    const route = h.routes.find((r) => r.path === '/api/memory-hub/settings')
    const get1 = await callRoute(route)
    assert.equal(get1.status, 200)
    assert.equal(get1.body.ok, true)
    assert.equal(get1.body.values.memoryBodyChars, 2000)
    assert.equal(get1.body.values.cleanupDays, 7)
    assert.equal(get1.body.fields.cleanupDays.max, 3650)

    const bad = await callRoute(route, { method: 'POST', body: { patch: { memoryBodyChars: 5 } } })
    assert.equal(bad.status, 400)
    assert.match(bad.body.error, /需为 200–20000 的整数/)
    const unknown = await callRoute(route, { method: 'POST', body: { patch: { nope: 1 } } })
    assert.equal(unknown.status, 400)

    const saved = await callRoute(route, { method: 'POST', body: { patch: { cleanupDays: 7, snapshotLimit: 0 } } })
    assert.equal(saved.status, 200)
    assert.equal(saved.body.values.cleanupDays, 7)
    assert.equal(saved.body.values.snapshotLimit, 0)
    const get2 = await callRoute(route)
    assert.equal(get2.body.values.cleanupDays, 7)
    assert.ok(statSync(join(h.root, 'memory', 'hub-settings.json')).size > 0)

    const reset = await callRoute(route, { method: 'POST', body: { patch: { cleanupDays: null } } })
    assert.equal(reset.status, 200)
    assert.equal(reset.body.values.cleanupDays, 7)
  } finally {
    h.restore()
  }
})

test('体验设置改写入上限后 memory_write 立即按新上限校验；snapshotLimit=0 不保存旧版快照', async () => {
  const h = await mount()
  try {
    const settings = h.routes.find((r) => r.path === '/api/memory-hub/settings')
    const write = h.tools.find((t) => t.name === 'memory_write')
    const exec = { agent: { session: { id: 'sess', header: { cwd: h.root } } } }
    const base = { name: 'limit-test', description: 'd', type: 'project' }

    const saved = await callRoute(settings, { method: 'POST', body: { patch: { memoryBodyChars: 300, snapshotLimit: 0 } } })
    assert.equal(saved.status, 200)

    await assert.rejects(write.execute({ ...base, body: 'x'.repeat(301) }, exec), /正文超过 300/)
    await write.execute({ ...base, body: 'A'.repeat(250) }, exec)
    await write.execute({ ...base, description: 'd2', body: 'B'.repeat(250) }, exec)
    const snapshots = walkFiles(join(h.root, 'memory')).filter((f) => f.includes(join('.history', 'limit-test')))
    assert.equal(snapshots.length, 0)
  } finally {
    h.restore()
  }
})

test('体验设置 cleanupDays 作为清理默认天数（不传 days 时生效）', async () => {
  const sessions = [{ header: { id: 'session-2d', cwd: 'C:/w', createdAt: OLD, origin: null }, live: false }]
  const h = await mount({ sessionQuery: sessionQueryFor(sessions) })
  try {
    makeSessionDir(h.dshHome, 'session-2d', Date.now() - 2 * 24 * 60 * 60 * 1000)
    const settings = h.routes.find((r) => r.path === '/api/memory-hub/settings')
    const cleanup = h.routes.find((r) => r.path === '/api/memory-hub/sessions/cleanup')

    const before = await callRoute(cleanup)
    assert.equal(before.status, 200)
    assert.equal(before.body.days, 7)
    assert.deepEqual(before.body.items, [])

    const saved = await callRoute(settings, { method: 'POST', body: { patch: { cleanupDays: 1 } } })
    assert.equal(saved.status, 200)

    const after = await callRoute(cleanup)
    assert.equal(after.status, 200)
    assert.equal(after.body.days, 1)
    assert.deepEqual(after.body.items.map((item) => item.id), ['session-2d'])
  } finally {
    h.restore()
  }
})

test('memory_delete 后对应 .history 快照目录被清理（无孤儿堆积）', async () => {
  const h = await mount()
  try {
    const write = h.tools.find((t) => t.name === 'memory_write')
    const del = h.tools.find((t) => t.name === 'memory_delete')
    const exec = { agent: { session: { id: 'sess', header: { cwd: h.root } } } }
    await write.execute({ name: 'orphan-test', description: 'v1', type: 'project', body: 'OLD_BODY' }, exec)
    await write.execute({ name: 'orphan-test', description: 'v2', type: 'project', body: 'NEW_BODY' }, exec)
    const before = walkFiles(join(h.root, 'memory')).filter((f) => f.includes(join('.history', 'orphan-test')))
    assert.equal(before.length, 1)
    await del.execute({ name: 'orphan-test', scope: 'project' }, exec)
    const after = walkFiles(join(h.root, 'memory')).filter((f) => f.includes(join('.history', 'orphan-test')))
    assert.equal(after.length, 0)
  } finally {
    h.restore()
  }
})

test('旧版 memory/settings.json 迁移进 hub-settings.json 并改名留档（含 0.3.24 新增的 enableUserScope / autoSummarizeMaxTokens）', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-memory-hub-migrate-'))
  const dshHome = join(root, 'dsh-home')
  const memoryDir = join(root, 'memory')
  const notesDir = join(root, 'notes')
  mkdirSync(join(dshHome, 'storages'), { recursive: true })
  mkdirSync(memoryDir, { recursive: true })
  mkdirSync(notesDir, { recursive: true })
  writeFileSync(join(memoryDir, 'settings.json'), JSON.stringify({
    minImportance: 2,
    autoSummarize: true,
    autoSummarizeMaxMemories: 7,
    staleAfterDays: 120,
    importSources: ['C:/legacy-src'],
    enableUserScope: false,
    autoSummarizeMaxTokens: 4096,
  }))
  const oldEnv = process.env.DSH_HOME
  process.env.DSH_HOME = dshHome
  try {
    const h = fakeCtx()
    await apply(h.ctx, { memoryDir, notes: { rootDir: notesDir }, backup: { dir: join(root, 'vault'), userDataDir: join(root, 'userdata') } })
    const hub = JSON.parse(readFileSync(join(memoryDir, 'hub-settings.json'), 'utf8'))
    assert.equal(hub.minImportance, 2)
    assert.equal(hub.autoSummarize, true)
    assert.equal(hub.autoSummarizeMaxMemories, 7)
    assert.equal(hub.staleAfterDays, 120)
    assert.deepEqual(hub.importSources, ['C:/legacy-src'])
    assert.equal(hub.enableUserScope, false)
    assert.equal(hub.autoSummarizeMaxTokens, 4096)
    assert.equal(existsSync(join(memoryDir, 'settings.json')), false)
    assert.equal(readFileSync(join(memoryDir, 'settings.json.migrated'), 'utf8').includes('minImportance'), true)
  } finally {
    if (oldEnv === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = oldEnv
  }
})

test('记忆模块的 config.get/config.set 与 hub 设置同源：共享设置写入后记忆 live 配置立即更新', async () => {
  const fetches = []
  const h = await mount({
    connection: { fetch: { register: (spec) => { fetches.push(spec); return () => {} } } },
  })
  try {
    const cfgGet = fetches.find((f) => f.path === '/api/auto-memory/config.get')
    const cfgSet = fetches.find((f) => f.path === '/api/auto-memory/config.set')
    assert.ok(cfgGet && cfgSet, 'memory config routes should be registered')
    const settings = h.routes.find((r) => r.path === '/api/memory-hub/settings')
    const saved = await callRoute(settings, { method: 'POST', body: { patch: { maxBytes: 32768, autoSummarize: true } } })
    assert.equal(saved.status, 200)

    const data1 = await (await cfgGet.fetch(new Request('http://127.0.0.1/api/auto-memory/config.get'))).json()
    assert.equal(data1.effective.maxBytes, 32768)
    assert.equal(data1.effective.autoSummarize, true)
    assert.equal(data1.sources.maxBytes, 'override')

    const data2 = await (await cfgSet.fetch(new Request('http://127.0.0.1/api/auto-memory/config.set', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ staleAfterDays: 30 }),
    }))).json()
    assert.equal(data2.ok, true)
    assert.equal(data2.overrides.staleAfterDays, 30)

    const get2 = await callRoute(settings)
    assert.equal(get2.body.values.staleAfterDays, 30)
    assert.equal(get2.body.values.maxBytes, 32768)
    const hub = JSON.parse(readFileSync(join(h.root, 'memory', 'hub-settings.json'), 'utf8'))
    assert.equal(hub.staleAfterDays, 30)
    assert.equal(hub.maxBytes, 32768)
  } finally {
    h.restore()
  }
})
