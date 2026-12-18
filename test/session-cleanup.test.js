// 闲置会话清理：扫描候选（未收藏 + 超期无活动无查看）、查看记录、删除重校验与调用 manage-session。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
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
  const root = mkdtempSync(join(tmpdir(), 'dsh-memory-hub-cleanup-'))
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
  return { root, dshHome, ...harness, restore: () => { if (oldEnv === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = oldEnv } }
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

const OLD = Date.UTC(2026, 0, 1)

test('扫描候选、记录查看并重校验后调用 manage-session 清理', async () => {
  const sessions = [
    { header: { id: 'session-old', cwd: 'C:/w', createdAt: OLD, origin: null }, live: false },
    { header: { id: 'session-fav', cwd: 'C:/w', createdAt: OLD, origin: null }, live: false },
    { header: { id: 'session-live', cwd: 'C:/w', createdAt: OLD, origin: null }, live: true },
    { header: { id: 'session-recent', cwd: 'C:/w', createdAt: OLD, origin: null }, live: false },
  ]
  const h = await mount({
    sessionQuery: {
      listSessions: async () => sessions,
      readTitleSnapshots: async (ids) => ids.map((sessionId) => ({
        sessionId, status: 'fulfilled', value: { title: { title: 'T-' + sessionId } },
      })),
    },
  })
  try {
    // 会话目录：目录名 = 会话 id
    const put = (id, mtime) => {
      const dir = join(h.dshHome, 'sessions', '--C-w--', id)
      mkdirSync(dir, { recursive: true })
      const file = join(dir, 'session.v4.jsonl.zstd')
      writeFileSync(file, 'x'.repeat(2048))
      const date = mtime instanceof Date ? mtime : new Date(mtime)
      utimesSync(file, date, date)
    }
    put('session-old', OLD)
    put('session-fav', OLD)
    put('session-live', OLD)
    put('session-recent', new Date())
    writeFileSync(join(h.dshHome, 'storages', 'manage-session-favorites.json'), JSON.stringify({
      unit: { name: 'manage-session-favorites', version: 1 },
      favoriteSessionIds: ['session-fav'],
    }))

    const cleanupRoute = h.routes.find((r) => r.path === '/api/memory-hub/sessions/cleanup')
    const seenRoute = h.routes.find((r) => r.path === '/api/memory-hub/sessions/seen')
    assert.ok(cleanupRoute && seenRoute)
    assert.ok(h.tools.some((tool) => tool.name === 'session_cleanup_scan'))
    assert.ok(h.tools.some((tool) => tool.name === 'session_cleanup_delete'))

    const sc1 = await callRoute(cleanupRoute, { url: '/api/memory-hub/sessions/cleanup?days=30' })
    assert.equal(sc1.status, 200)
    assert.deepEqual(sc1.body.items.map((item) => item.id), ['session-old'])
    const first = sc1.body.items[0]
    assert.equal(first.title, 'T-session-old')
    assert.equal(first.bytes, 2048)
    assert.equal(first.lastViewedAt, null)

    // 查看 session-old 后，它不再出现在候选里
    const seen = await callRoute(seenRoute, { method: 'POST', body: { sessionIds: ['session-old'] } })
    assert.equal(seen.status, 200)
    const sc2 = await callRoute(cleanupRoute, { url: '/api/memory-hub/sessions/cleanup?days=30' })
    assert.equal(sc2.status, 200)
    assert.equal(sc2.body.items.length, 0)

    // 视图记录落盘在临时 DSH_HOME 下
    const views = JSON.parse(readFileSync(join(h.dshHome, 'storages', 'dsh-memory-hub-session-views.json'), 'utf8'))
    assert.ok(views.views['session-old'] > 0)

    // 删除：已不在候选里 → 409，不调用 fetch
    const blocked = await callRoute(cleanupRoute, { method: 'POST', body: { sessionIds: ['session-old'], days: 30 } })
    assert.equal(blocked.status, 409)
    assert.deepEqual(blocked.body.blocked, ['session-old'])

    // 把 session-old 的视图改回旧的，再删除 → 调用 manage-session 清理接口
    const viewFile = join(h.dshHome, 'storages', 'dsh-memory-hub-session-views.json')
    writeFileSync(viewFile, JSON.stringify({ views: { 'session-old': OLD } }))
    const originalFetch = globalThis.fetch
    let called = null
    globalThis.fetch = async (url, init) => {
      called = { url, body: JSON.parse(init.body) }
      return { ok: true, status: 200, json: async () => ({ ok: true, purged: 1, freedBytes: 2048, requiresRestart: true }) }
    }
    try {
      const ok = await callRoute(cleanupRoute, { method: 'POST', body: { sessionIds: ['session-old'], days: 30 } })
      assert.equal(ok.status, 200)
      assert.equal(ok.body.ok, true)
      assert.equal(ok.body.purged, 1)
      assert.equal(called.url, 'http://127.0.0.1:11878/manage-session/api/session-history-purge')
      assert.deepEqual(called.body, { sessionIds: ['session-old'] })
    } finally {
      globalThis.fetch = originalFetch
    }

    // 工具扫描文案
    const scanTool = h.tools.find((tool) => tool.name === 'session_cleanup_scan')
    const text = await scanTool.execute({ days: 30 })
    assert.match(text, /session-old/)
  } finally {
    h.restore()
  }
})
