// client bundle 冒烟测试：不启动浏览器，伪造 __ModuleLoader__ 与 React，
// 验证合并后的 factory 能注册、inject 取到并集、两个子块 apply 都会被调用。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const clientPath = new URL('../client.js', import.meta.url)
const source = readFileSync(clientPath, 'utf8')
// v2.2.0：client.js 是压缩产物；可读的界面源码在 tools/client-hub-tail.js（构建输入），
// 源码结构/文案键的守门断言读它，行为断言仍执行真实压缩产物。
const tailSource = readFileSync(new URL('../tools/client-hub-tail.js', import.meta.url), 'utf8')

/** 在沙箱里执行 client.js，捕获注册的 factory。 */
function loadFactory(overrides = {}) {
  let registered = null
  const sandbox = {
    window: { __ModuleLoader__: { load: (entry) => { registered = entry } } },
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    queueMicrotask,
    URL,
    TextEncoder,
    TextDecoder,
    localStorage: { getItem: () => null, setItem: () => {} },
    document: { querySelector: () => null, createElement: () => ({ dataset: {} }), head: { appendChild: (t) => ({ dataset: t.dataset, remove: () => {} }) } },
    ...overrides,
  }
  sandbox.globalThis = sandbox
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  return registered
}

const fakeReact = {
  createElement: () => null,
  useState: (v) => [v, () => {}],
  useEffect: () => {},
  useMemo: (f) => f(),
  useRef: (v) => ({ current: v }),
  useCallback: (f) => f,
  Fragment: Symbol('fragment'),
  isValidElement: () => false,
  cloneElement: (c) => c,
}

test('client.js 注册 dsh-memory-hub-local 工厂', () => {
  const registered = loadFactory()
  assert.ok(registered, '应调用 __ModuleLoader__.load')
  assert.equal(registered.id, 'dsh-memory-hub-local')
  assert.equal(typeof registered.factory, 'function')
  assert.ok(source.length < 400_000, '压缩后的 client.js 应小于 400KB，实际 ' + source.length)
})

test('factory 导出合并后的 inject 与 apply，两个子块都挂上', () => {
  const registered = loadFactory()
  const calls = []
  const fakeCtx = {
    effect: (fn) => { if (typeof fn === 'function') fn(); return () => {} },
    on: () => () => {},
    get: () => undefined,
    inject: (services, cb) => { if (typeof cb === 'function') cb(fakeCtx); return () => {} },
    locale: { register: () => () => {}, bind: () => (k) => k },
    slots: {
      inject: (name, cb) => { calls.push({ kind: 'slot-inject', name }); cb(); return () => {} },
      register: (opts, comp) => { calls.push({ kind: 'slot-register', opts, comp }); return () => {} },
    },
    sessions: { get: () => undefined },
    sidebarRight: {},
    sidebarRightTabs: { register: () => () => {} },
    uiConversation: { userText: { register: () => () => {} }, events: { register: () => () => {} } },
    uiSession: {},
    layout: {},
    uiWorkspace: {},
    conversation: {},
  }
  const exports = registered.factory((spec) => {
    if (spec === 'react') return fakeReact
    if (spec === 'react/jsx-runtime') return { jsx: () => null, jsxs: () => null, Fragment: Symbol('f') }
    throw new Error('unexpected require: ' + spec)
  })
  assert.equal(typeof exports.apply, 'function')
  assert.ok(Array.isArray(exports.inject))
  // 并集至少包含两侧共有的 slots/locale，以及 note 侧的 layout/uiWorkspace 等
  for (const s of ['slots', 'locale', 'sessions']) assert.ok(exports.inject.includes(s))

  exports.apply(fakeCtx)
  // 统一界面：只保留一个侧栏入口与一个主面板
  const sidebar = calls.filter((c) => c.kind === 'slot-register' && c.opts?.name === 'sidebar.panellist')
  assert.equal(sidebar.length, 1, '应只注册一个侧栏入口，实际: ' + sidebar.map((c) => c.opts.id).join(','))
  assert.equal(sidebar[0].opts.id, 'memory-hub')
  const main = calls.filter((c) => c.kind === 'slot-register' && c.opts?.name === 'main')
  assert.equal(main.length, 1, '应只注册一个主面板，实际: ' + main.map((c) => c.opts.key).join(','))
  assert.equal(main[0].opts.key, 'memory-hub')
  const settingsSections = calls.filter((c) => c.kind === 'slot-register' && c.opts?.name === 'settings.section')
  assert.equal(settingsSections.length, 0, '笔记设置应并入统一面板，不再单独占据宿主设置页')
})

test('会话标签带工作区范围选择与 attach 文案', () => {
  assert.ok(tailSource.includes('sessionsScopeCwd'), '应有「当前工作区」范围选项')
  assert.ok(tailSource.includes('sessionsScopeAll'), '应有「全部工作区」范围选项')
  assert.ok(tailSource.includes("scope === 'all'"), '范围切换应影响 cwd 参数')
})

test('闲置清理面板带全选 / 取消全选按钮', () => {
  // 候选多时逐个点太慢：全选只作用于本次扫描出的候选，已全选时按钮变为取消全选，重新扫描重置选择。
  for (const key of ['cleanupSelectAll', 'cleanupClearSelection']) {
    assert.ok(tailSource.includes(key + ':'), '缺少文案键 ' + key)
  }
  assert.ok(tailSource.includes('const toggleAllCleanup = () =>'), '应有全选切换逻辑')
  assert.ok(tailSource.includes('const allSelected = '), '应计算当前候选是否已全选')
  assert.ok(tailSource.includes('cleanupItems.every('), '全选判定应基于当前扫描出的候选')
  assert.ok(tailSource.includes('onClick: toggleAllCleanup'), '按钮应接到全选切换')
  assert.ok(tailSource.includes('setCleanupSelected({})'), '重新扫描应重置选择')
})

test('会话详情带「归入当前工作区」入口并以 attach 动作打到交接路由', () => {
  // SessionsPanel 不对外导出，只能守门式断言构建产物里的接线与文案键。
  assert.ok(tailSource.includes("action: 'attach'"), '应发送 attach 动作')
  assert.ok(tailSource.includes("sessionId: target.id"), 'attach 应带上选中会话 id')
  assert.ok(tailSource.includes("'/api/memory-hub/handoff'"), 'attach 应打到 handoff 路由')
  for (const key of ['sessionsAttach', 'sessionsAttachBusy', 'sessionsAttached', 'sessionsAttachFailed', 'sessionsAttachNoCwd']) {
    assert.ok(tailSource.includes(key + ':'), '缺少文案键 ' + key)
  }
})

test('设置页带数据保险库卡片：文案键、状态接口与备份/校验/恢复入口都在构建产物里', () => {
  for (const key of ['vaultTitle', 'vaultDesc', 'vaultSnapshotNow', 'vaultVerify', 'vaultRestore', 'vaultRestoreConfirm', 'vaultRestored', 'vaultVerifyOk', 'vaultLastRestored']) {
    assert.ok(tailSource.includes(key + ':'), '缺少文案键 ' + key)
  }
  assert.ok(tailSource.includes('function VaultCard('), '应有 VaultCard 组件')
  assert.ok(tailSource.includes("'/api/memory-hub/vault'"), '保险库卡片应打到 vault 路由')
  assert.ok(tailSource.includes('backupEnabled:'), '体验设置应含 backupEnabled 标签映射')
  assert.ok(tailSource.includes("act('snapshot')") && tailSource.includes("act('verify')") && tailSource.includes("act('restore')"))
})

test('轮询到待打开的交接会话时调用 uiWorkspace.openSession 并确认消费', async () => {
  const intervalFns = []
  const fetched = []
  const opened = []
  const fetchStub = async (url, init = {}) => {
    fetched.push({ url, method: init.method ?? 'GET', body: init.body })
    if ((init.method ?? 'GET') === 'GET') {
      return { ok: true, json: async () => ({ ok: true, pending: { sessionId: 'session-new-9', sourceSessionId: 'session-old' } }) }
    }
    return { ok: true, json: async () => ({ ok: true, consumed: true }) }
  }
  const registered = loadFactory({
    fetch: fetchStub,
    setInterval: (fn) => { intervalFns.push(fn); return 1 },
    clearInterval: () => {},
  })
  const fakeCtx = {
    effect: (fn) => { if (typeof fn === 'function') fn(); return () => {} },
    on: () => () => {},
    get: (key) => (key === 'uiWorkspace' ? { openSession: (id) => opened.push(id) } : undefined),
    inject: (services, cb) => { if (typeof cb === 'function') cb(fakeCtx); return () => {} },
    locale: { register: () => () => {}, bind: () => (k) => k },
    slots: {
      inject: (name, cb) => { cb(); return () => {} },
      register: () => () => {},
    },
    sessions: { get: () => undefined },
    sidebarRight: {},
    sidebarRightTabs: { register: () => () => {} },
    uiConversation: { userText: { register: () => () => {} }, events: { register: () => () => {} } },
    uiSession: {},
    layout: {},
    uiWorkspace: {},
    conversation: {},
  }
  const exports = registered.factory((spec) => {
    if (spec === 'react') return fakeReact
    if (spec === 'react/jsx-runtime') return { jsx: () => null, jsxs: () => null, Fragment: Symbol('f') }
    throw new Error('unexpected require: ' + spec)
  })
  exports.apply(fakeCtx)
  assert.ok(intervalFns.length > 0, '应注册交接轮询定时器')
  for (const fn of intervalFns) await fn()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(opened, ['session-new-9'])
  // v2.7.0：同一轮询里先顺带取 recall-notice 提示，再走原有的 handoff 取/消费
  assert.equal(fetched.length, 3)
  assert.equal(fetched[0].url, '/api/memory-hub/recall-notice')
  assert.equal(fetched[0].method, 'GET')
  assert.equal(fetched[1].url, '/api/memory-hub/handoff')
  assert.equal(fetched[1].method, 'GET')
  assert.equal(fetched[2].method, 'POST')
  assert.match(fetched[2].body, /consume/)
})

test('v2.7.0：注册 conversation.input.overlay 自检提示槽位，复用既有轮询与官方 primitives', () => {
  assert.ok(tailSource.includes("'/api/memory-hub/recall-notice'"), '应请求提示路由')
  assert.ok(tailSource.includes("'/api/memory-hub/recall-notice/report'"), '应请求报告路由')
  assert.ok(tailSource.includes("ctx.slots.inject('conversation.input.overlay'"), '应注册会话内浮层槽位')
  assert.ok(tailSource.includes("id: 'memory-hub-recall-notice'"), '槽位 id 应固定')
  assert.ok(tailSource.includes("require('@deepseek-ai/dsh-client-ui-primitives/client')"), '应复用官方 primitives（Toast/Modal）')
  assert.ok(tailSource.includes('function RecallNoticeOverlay('), '应有提示浮层组件')
  for (const key of ['recallToastText', 'recallToastView', 'recallReportTitle', 'recallReportLoading', 'recallReportFailed', 'recallReportClose']) {
    assert.ok(tailSource.includes(key + ':'), '缺少文案键 ' + key)
  }
  // 压缩后的产物里也应保留槽位注册与轮询接线（不只是可读源码里改了）
  assert.ok(source.includes('memory-hub-recall-notice'), 'client.js 应包含槽位 id')
  assert.ok(source.includes('/api/memory-hub/recall-notice'), 'client.js 应包含提示路由')
})
