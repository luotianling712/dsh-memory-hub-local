// v0.3.25：跨机可移植性——profile 里显式配置的笔记库落在不存在的盘时，必须报明确错误而不是空库。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { apply } from '../index.js'

function fakeCtx() {
  const tools = []
  const routes = []
  const disposers = []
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
      const dispose = typeof result === 'function' ? result : () => {}
      disposers.push(dispose)
      return dispose
    },
    inject: (_services, cb) => { if (typeof cb === 'function') cb(ctx); return () => {} },
    get: () => undefined,
    systemPrompt: { section: () => {} },
    webServer: { register: (route) => { routes.push(route); return () => {} }, getOrigin: () => 'http://127.0.0.1:11878' },
    logger: { warn: () => {}, info: () => {}, error: () => {}, debug: () => {} },
  }
  return { ctx, tools, routes, disposers }
}

async function callRoute(route, { url = route.path, method = 'GET' } = {}) {
  const req = {
    method,
    url,
    headers: { host: '127.0.0.1:11878' },
    socket: { remoteAddress: '127.0.0.1' },
  }
  let status = 0
  let raw = ''
  const res = { writeHead(value) { status = value }, end(value) { raw = String(value ?? '') } }
  route.handler(req, res)
  const started = Date.now()
  while (raw === '' && Date.now() - started < 3000) await new Promise((resolve) => setTimeout(resolve, 15))
  return { status, body: raw === '' ? null : JSON.parse(raw) }
}

test('v0.3.25：notes.rootDir 指向不存在的盘时返回明确错误而不是空笔记库', async () => {
  if (process.platform !== 'win32') return
  const missing = ['Z', 'Y', 'X', 'W', 'V', 'U', 'T', 'S', 'R', 'Q'].map((letter) => `${letter}:`).find((drive) => !existsSync(`${drive}\\`))
  if (!missing) return
  const root = mkdtempSync(join(tmpdir(), 'dsh-memory-hub-portability-'))
  const memory = join(root, 'memory')
  mkdirSync(memory, { recursive: true })
  const oldHome = process.env.DSH_HOME
  process.env.DSH_HOME = join(root, 'dsh-home')
  const h = fakeCtx()
  try {
    await apply(h.ctx, {
      memoryDir: memory,
      notes: { rootDir: `${missing}\\no-such-notes-dir` },
      backup: { dir: join(root, 'vault'), userDataDir: join(root, 'userdata') },
      recall: { memoryDir: memory, notesDir: `${missing}\\no-such-notes-dir` },
    })
    const route = h.routes.find((r) => r.path === '/api/dsh-note')
    assert.ok(route, 'notes route should be registered')
    const res = await callRoute(route, { url: `${route.path}?action=list` })
    assert.equal(res.status, 500)
    assert.match(String(res.body?.error ?? ''), /当前不可用/)
    assert.match(String(res.body?.error ?? ''), /笔记设置|notes\.rootDir/)

    // 正常目录仍为空库、不报错
    const okRoot = join(root, 'notes-ok')
    const h2 = fakeCtx()
    try {
      await apply(h2.ctx, { memoryDir: memory, notes: { rootDir: okRoot }, backup: { dir: join(root, 'vault'), userDataDir: join(root, 'userdata') }, recall: { memoryDir: memory, notesDir: okRoot } })
      const route2 = h2.routes.find((r) => r.path === '/api/dsh-note')
      const ok = await callRoute(route2, { url: `${route2.path}?action=list` })
      assert.equal(ok.status, 200)
      assert.equal(ok.body.ok, true)
      assert.deepEqual(ok.body.notes, [])
    } finally {
      for (const dispose of h2.disposers) { try { dispose() } catch {} }
    }
  } finally {
    for (const dispose of h.disposers) { try { dispose() } catch {} }
    if (oldHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = oldHome
  }
})
