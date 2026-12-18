// v2.1.0：设置单源（P0-1）与配置源统一（P0-3）的回归测试。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { apply } from '../index.js'
import { createHubSettings, migrateHubSettings, HUB_SETTING_FIELDS } from 'dsh-memory-hub-core/hub-settings'
import { acquireHubRuntime, clearHubRuntimes } from 'dsh-memory-hub-core/runtime'

function fakeCtx() {
  const tools = []
  const routes = []
  const listeners = new Map()
  const ctx = {
    tools: { register: (tool) => { tools.push(tool); return () => {} } },
    on: (event, fn) => { listeners.set(event, [...(listeners.get(event) ?? []), fn]); return () => {} },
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
    get: () => undefined,
    systemPrompt: { section: () => {} },
    webServer: { register: (route) => { routes.push(route); return () => {} } },
    logger: { warn: () => {}, info: () => {}, error: () => {}, debug: () => {} },
  }
  return { ctx, tools, routes, listeners }
}

function tempRoots(prefix) {
  const root = mkdtempSync(join(tmpdir(), prefix))
  const memory = join(root, 'memory')
  const notes = join(root, 'notes')
  mkdirSync(memory, { recursive: true })
  mkdirSync(notes, { recursive: true })
  return { root, memory, notes }
}

async function callRoute(route, { method = 'GET', url, body } = {}) {
  const req = {
    method,
    url: url ?? route.path,
    headers: { host: '127.0.0.1:11878', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    socket: { remoteAddress: '127.0.0.1' },
  }
  if (body !== undefined) {
    req[Symbol.asyncIterator] = async function* () { yield Buffer.from(JSON.stringify(body), 'utf8') }
  }
  let status = 0
  let raw = ''
  const res = { writeHead(value) { status = value }, end(value) { raw = String(value ?? '') } }
  route.handler(req, res)
  const started = Date.now()
  while (raw === '' && Date.now() - started < 3000) await new Promise((resolve) => setTimeout(resolve, 10))
  return { status, body: raw === '' ? null : JSON.parse(raw) }
}

const OLD_FULL_HUB = {
  maxBytes: 16384, enableUserScope: true, minImportance: 4, staleAfterDays: 0,
  autoSummarize: true, autoSummarizeMaxMemories: 5, autoSummarizeMaxTokens: 2048, importSources: [],
  memoryBodyChars: 2000, memoryDescriptionChars: 160, memoryTitleChars: 80, memoryKeywordCount: 5, memoryKeywordChars: 24,
  snapshotLimit: 10, recallEnabled: true, recallOnTurnEnd: false, recallInjectReminder: true, recallDedupe: true,
  backupEnabled: true, backupKeep: 10, backupIntervalMinutes: 30, backupHourlyHours: 6, backupDailyDays: 3,
  cleanupDays: 7, sessionListLimit: 8, recallReportLimit: 40,
}

test('v2.1.0 迁移：清掉整表保存冻结的默认值，保留真正自定义值，合并旧 profile 与 handoff.json，有备份且幂等', () => {
  const dirs = tempRoots('dsh-memory-hub-mig-')
  const hubFile = join(dirs.memory, 'hub-settings.json')
  const handoffFile = join(dirs.memory, 'handoff.json')
  const originalHub = JSON.stringify({
    maxBytes: 8192,          // 等于旧 profile 基线 → 整表保存残留，应删
    enableUserScope: true,   // 等于旧默认 → 删
    autoSummarize: true,     // 等于旧默认；新语义默认 false → 删
    recallOnTurnEnd: false,  // 等于旧默认 → 删
    backupHourlyHours: 24,   // 等于旧默认 → 删
    backupDailyDays: 3,      // 真正自定义 → 保留
    snapshotLimit: 10,       // 等于旧默认 → 删
  }, null, 2)
  const originalHandoff = JSON.stringify({ enabled: true, thresholdRatio: 0.5, thresholdTokens: 0, cooldownMs: 600000 }, null, 2)
  writeFileSync(hubFile, originalHub)
  writeFileSync(handoffFile, originalHandoff)

  const legacyDefaults = {
    maxBytes: 8192, enableUserScope: true, autoSummarize: true, recallEnabled: false,
    handoffEnabled: true, handoffThresholdRatio: 0.3, handoffThresholdTokens: 0, handoffCooldownMs: 600000,
  }
  const first = migrateHubSettings(hubFile, { legacyDefaults, handoffFile })
  assert.equal(first.applied, true)
  assert.deepEqual(first.report.dropped.sort(), ['autoSummarize', 'backupHourlyHours', 'enableUserScope', 'maxBytes', 'recallOnTurnEnd', 'snapshotLimit'].sort())
  assert.deepEqual(first.report.kept, ['backupDailyDays'])
  assert.deepEqual(first.report.fromHandoff, ['handoffThresholdRatio'], 'handoff.json 的实际上生效值 0.5 优先于旧 profile 默认 0.3 迁入')
  assert.deepEqual(first.report.fromProfile.sort(), ['maxBytes', 'recallEnabled'])
  assert.deepEqual(JSON.parse(readFileSync(hubFile, 'utf8')), {
    backupDailyDays: 3,
    handoffThresholdRatio: 0.5,
    maxBytes: 8192,
    recallEnabled: false,
  })
  // 原文件保留为备份；handoff.json 备份后改名为 .migrated，不再被运行时读取
  assert.equal(readFileSync(`${hubFile}.pre-2.1.0.bak`, 'utf8'), originalHub)
  assert.equal(existsSync(handoffFile), false)
  assert.equal(readFileSync(`${handoffFile}.migrated`, 'utf8'), originalHandoff)
  assert.equal(existsSync(`${handoffFile}.pre-2.1.0.bak`), true)
  const marker = JSON.parse(readFileSync(join(dirs.memory, 'hub-settings.migrations.json'), 'utf8'))
  assert.ok(marker.migrations['v2.1.0-settings-source-unification'])

  // 二次启动：不重跑、不改动、不重写备份
  const before = readFileSync(hubFile, 'utf8')
  const second = migrateHubSettings(hubFile, { legacyDefaults, handoffFile })
  assert.equal(second.applied, false)
  assert.equal(readFileSync(hubFile, 'utf8'), before)
  assert.equal(readFileSync(`${hubFile}.pre-2.1.0.bak`, 'utf8'), originalHub)
})

test('v2.1.0 迁移：默认 autoSummarize 旧 true 不迁移（新默认 false），旧 profile 不同值迁为明确覆盖', () => {
  const dirs = tempRoots('dsh-memory-hub-mig-default-')
  const hubFile = join(dirs.memory, 'hub-settings.json')
  writeFileSync(hubFile, JSON.stringify({ autoSummarize: true, maxBytes: 8192, enableUserScope: false, backupKeep: 10 }))
  migrateHubSettings(hubFile, { legacyDefaults: { maxBytes: 8192, enableUserScope: false, handoffThresholdRatio: 0.3 } })
  const disk = JSON.parse(readFileSync(hubFile, 'utf8'))
  assert.equal(disk.autoSummarize, undefined, '旧默认 true 属于整表冻结残留，不应阻止新默认 false 生效')
  assert.equal(disk.maxBytes, 8192, '旧 profile 显式值迁成覆盖，保留用户意图')
  assert.equal(disk.enableUserScope, false)
  assert.equal(disk.handoffThresholdRatio, 0.3)
  assert.equal(disk.backupKeep, undefined)
  const s = createHubSettings(hubFile)
  assert.equal(s.values().autoSummarize, false)
  assert.equal(s.values().maxBytes, 8192)
  assert.equal(s.sources().autoSummarize, 'default')
  assert.equal(s.sources().maxBytes, 'override')
})

test('v2.1.0 设置 API：GET 返回 overrides/defaults/sources；POST 只写改动 key；单字段恢复不碰其他字段', async () => {
  const dirs = tempRoots('dsh-memory-hub-settings-diff-')
  const harness = fakeCtx()
  await apply(harness.ctx, {
    memoryDir: dirs.memory,
    notes: { rootDir: dirs.notes },
    backup: { dir: join(dirs.root, 'vault'), userDataDir: join(dirs.root, 'userdata') },
  })
  const route = harness.routes.find((r) => r.path === '/api/memory-hub/settings')
  assert.ok(route, '设置路由应存在')
  const fieldCount = Object.keys(HUB_SETTING_FIELDS).length

  const g0 = await callRoute(route)
  assert.equal(g0.status, 200)
  assert.equal(Object.keys(g0.body.fields).length, fieldCount)
  assert.equal(Object.keys(g0.body.defaults).length, fieldCount)
  assert.equal(Object.keys(g0.body.sources).length, fieldCount)
  assert.deepEqual(g0.body.overrides, {})
  assert.ok(Object.values(g0.body.sources).every((s) => s === 'default'))
  for (const key of ['handoffEnabled', 'handoffThresholdRatio', 'handoffThresholdTokens', 'handoffCooldownMs']) {
    assert.ok(G0exists(g0.body.fields, key), '统一设置应含交接字段 ' + key)
    assert.ok(Object.prototype.hasOwnProperty.call(g0.body.defaults, key), 'defaults 应含 ' + key)
  }
  assert.equal(g0.body.values.handoffEnabled, true)
  assert.equal(g0.body.values.handoffThresholdRatio, 0.5)
  assert.equal(g0.body.values.handoffThresholdTokens, 0)
  assert.equal(g0.body.values.handoffCooldownMs, 600000)

  // 只改一个字段：磁盘只有这一个 key
  const save1 = await callRoute(route, { method: 'POST', body: { patch: { maxBytes: 32768 } } })
  assert.equal(save1.status, 200)
  assert.equal(save1.body.sources.maxBytes, 'override')
  assert.equal(save1.body.sources.backupKeep, 'default')
  assert.deepEqual(JSON.parse(readFileSync(join(dirs.memory, 'hub-settings.json'), 'utf8')), { maxBytes: 32768 })

  // 再改另一个：两个 key 都在，其他仍未写
  const save2 = await callRoute(route, { method: 'POST', body: { patch: { backupKeep: 20 } } })
  assert.equal(save2.status, 200)
  assert.deepEqual(JSON.parse(readFileSync(join(dirs.memory, 'hub-settings.json'), 'utf8')), { maxBytes: 32768, backupKeep: 20 })
  assert.equal(save2.body.values.maxBytes, 32768)
  assert.equal(save2.body.sources.maxBytes, 'override')
  assert.equal(save2.body.sources.backupKeep, 'override')

  // 单字段恢复默认：只删 maxBytes，backupKeep 保留
  const resetOne = await callRoute(route, { method: 'POST', body: { patch: { maxBytes: null } } })
  assert.equal(resetOne.status, 200)
  assert.equal(resetOne.body.values.maxBytes, 16384)
  assert.equal(resetOne.body.sources.maxBytes, 'default')
  assert.equal(resetOne.body.values.backupKeep, 20)
  assert.equal(resetOne.body.sources.backupKeep, 'override')
  assert.deepEqual(JSON.parse(readFileSync(join(dirs.memory, 'hub-settings.json'), 'utf8')), { backupKeep: 20 })

  // 刷新（重新 GET）来源仍正确
  const g1 = await callRoute(route)
  assert.equal(g1.body.sources.backupKeep, 'override')
  assert.equal(g1.body.sources.maxBytes, 'default')
  assert.equal(Object.keys(g1.body.overrides).length, 1)
})

function G0exists(fields, key) {
  return Object.prototype.hasOwnProperty.call(fields, key)
}

test('v2.1.0 整包启动迁移：旧全量 hub-settings + handoff.json 自动整理，autoSummarize 默认关，自定义备份窗口保留', async () => {
  const dirs = tempRoots('dsh-memory-hub-root-mig-')
  const originalHub = `${JSON.stringify(OLD_FULL_HUB, null, 2)}\n`
  const originalHandoff = `${JSON.stringify({ enabled: true, thresholdRatio: 0.5, thresholdTokens: 0, cooldownMs: 600000 }, null, 2)}\n`
  writeFileSync(join(dirs.memory, 'hub-settings.json'), originalHub)
  writeFileSync(join(dirs.memory, 'handoff.json'), originalHandoff)
  const harness = fakeCtx()
  await apply(harness.ctx, {
    memoryDir: dirs.memory,
    notes: { rootDir: dirs.notes },
    backup: { dir: join(dirs.root, 'vault'), userDataDir: join(dirs.root, 'userdata') },
    handoff: { thresholdRatio: 0.3, thresholdTokens: 0 },
  })
  const route = harness.routes.find((r) => r.path === '/api/memory-hub/settings')
  const g = await callRoute(route)
  assert.equal(g.status, 200)
  assert.equal(g.body.values.autoSummarize, false)
  assert.equal(g.body.sources.autoSummarize, 'default')
  assert.equal(g.body.values.backupHourlyHours, 6)
  assert.equal(g.body.values.backupDailyDays, 3)
  assert.equal(g.body.sources.backupHourlyHours, 'override')
  assert.equal(g.body.values.handoffThresholdRatio, 0.5, '保留旧 handoff.json 的实际生效值，并升级为显式可见覆盖')
  assert.equal(g.body.sources.handoffThresholdRatio, 'override')
  assert.equal(g.body.values.handoffEnabled, true)
  assert.equal(g.body.sources.handoffEnabled, 'default')
  assert.equal(Object.keys(g.body.overrides).length, 3)
  assert.deepEqual(JSON.parse(readFileSync(join(dirs.memory, 'hub-settings.json'), 'utf8')), {
    backupHourlyHours: 6, backupDailyDays: 3, handoffThresholdRatio: 0.5,
  })
  assert.equal(existsSync(join(dirs.memory, 'handoff.json')), false)
  assert.equal(existsSync(join(dirs.memory, 'handoff.json.migrated')), true)
  assert.equal(readFileSync(join(dirs.memory, 'hub-settings.json.pre-2.1.0.bak'), 'utf8'), originalHub)

  // 交接路由与统一设置同源：GET 返回同一组值
  const handoffRoute = harness.routes.find((r) => r.path === '/api/memory-hub/handoff')
  const hg = await callRoute(handoffRoute)
  assert.equal(hg.status, 200)
  assert.equal(hg.body.config.thresholdRatio, 0.5)
  assert.equal(hg.body.config.enabled, true)
  assert.equal(hg.body.sources.thresholdRatio, 'override')

  // 只读状态路由：真实反映模块挂载与设置来源
  const statusRoute = harness.routes.find((r) => r.path === '/api/memory-hub/status')
  const st = await callRoute(statusRoute)
  assert.equal(st.status, 200)
  assert.equal(st.body.version, JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version)
  for (const key of ['autoMemory', 'notes', 'recallCheck', 'autoHandoff', 'sessionHistory', 'sessionCleanup', 'instructions', 'vault']) {
    assert.equal(st.body.modules[key].enabled, true, key)
    assert.equal(st.body.modules[key].loaded, true, key + ' 应真正挂载')
  }
  assert.equal(st.body.settings.overrides, 3)
  assert.equal(st.body.settings.sources.override, 3)
  assert.equal(st.body.handoff.beforeHandoffExtraLlmCalls, 0)
  assert.equal(st.body.maintenance.mode, 'manual-only')
  assert.equal(st.body.maintenance.enabled, false)
})

test('v2.1.0 热升级：注册表遗留旧版 hub-settings 句柄时重建新句柄，不丢磁盘覆盖，不复活旧默认值', () => {
  const dirs = tempRoots('dsh-memory-hub-hot-upgrade-')
  clearHubRuntimes()
  try {
    const first = acquireHubRuntime({ memoryDir: dirs.memory, owner: 'old-memory-module', defaults: { maxBytes: 8192, autoSummarize: true } })
    // 模拟 v2.0.2 遗留在 globalThis 注册表里的旧句柄：只有 values/overrides/update/configure。
    first.settings = {
      values: () => ({ maxBytes: 8192, autoSummarize: true }),
      overrides: () => ({}),
      update: async () => ({ ok: false }),
      configure: () => ({}),
    }
    writeFileSync(join(dirs.memory, 'hub-settings.json'), JSON.stringify({ maxBytes: 32768, backupKeep: 12 }))
    const second = acquireHubRuntime({
      memoryDir: dirs.memory, owner: 'dsh-memory-hub-local', defaults: {}, authoritativeDefaults: true, pluginVersion: '2.1.0',
    })
    assert.equal(second, first, '运行时条目对象保持同一引用')
    assert.equal(typeof second.settings.snapshot, 'function')
    assert.equal(typeof second.settings.sources, 'function')
    assert.equal(second.upgradedLegacyHandle, true)
    assert.equal(second.settings.values().maxBytes, 32768, '磁盘显式覆盖保留')
    assert.equal(second.settings.values().backupKeep, 12)
    assert.equal(second.settings.values().autoSummarize, false, '旧默认 true 不复活，新默认 false 生效')
    assert.equal(second.settings.values().handoffThresholdRatio, 0.5, '新交接字段可读')
    assert.equal(second.settings.sources().maxBytes, 'override')
    assert.equal(second.settings.sources().autoSummarize, 'default')
    const snap = second.settings.snapshot()
    assert.equal(Object.keys(snap.fields ?? {}).length, 0, 'snapshot 只含四组，不含 fields')
  } finally {
    clearHubRuntimes()
  }
})

test('v2.2.1 热升级：注册表里旧默认基线的句柄在默认值变化后重建；磁盘覆盖保留，新默认生效', () => {
  const dirs = tempRoots('dsh-memory-hub-defaults-hot-')
  clearHubRuntimes()
  try {
    const first = acquireHubRuntime({ memoryDir: dirs.memory, owner: 'dsh-memory-hub-local', defaults: {}, authoritativeDefaults: true, pluginVersion: '2.2.0' })
    // 模拟 2.2.0 进程里遗留的条目：没有记录内置默认指纹，句柄闭包里的 staticDefaults 仍是旧默认（24/7）。
    delete first.staticDefaultsFingerprint
    const oldHandle = createHubSettings(join(dirs.memory, 'hub-settings.json'), { defaults: { backupHourlyHours: 24, backupDailyDays: 7 } })
    first.settings = oldHandle
    assert.equal(oldHandle.values().backupHourlyHours, 24)
    assert.equal(oldHandle.values().backupDailyDays, 7)
    writeFileSync(join(dirs.memory, 'hub-settings.json'), JSON.stringify({ backupHourlyHours: 6, backupDailyDays: 3 }))
    const second = acquireHubRuntime({ memoryDir: dirs.memory, owner: 'dsh-memory-hub-local', defaults: {}, authoritativeDefaults: true, pluginVersion: '2.2.1' })
    assert.equal(second, first, '运行时条目对象保持同一引用')
    assert.notEqual(second.settings, oldHandle, '旧默认基线的句柄应被重建')
    assert.equal(second.rebuiltForDefaults, true)
    assert.equal(second.settings.values().backupHourlyHours, 6, '磁盘覆盖值 6 保留')
    assert.equal(second.settings.values().backupDailyDays, 3, '磁盘覆盖值 3 保留')
    assert.equal(second.settings.sources().backupHourlyHours, 'override')
    assert.equal(second.settings.snapshot().fields, undefined, 'snapshot 仍只含四组')
    // 再取一次（指纹一致）不应再重建
    const third = acquireHubRuntime({ memoryDir: dirs.memory, owner: 'dsh-memory-hub-local', defaults: {}, authoritativeDefaults: true, pluginVersion: '2.2.1' })
    assert.equal(third.settings, second.settings)
    // 新内置默认基线生效：清掉覆盖后仍为 6/3，来源为 default。
    writeFileSync(join(dirs.memory, 'hub-settings.json'), '{}')
    second.settings.reload()
    assert.equal(second.settings.values().backupHourlyHours, 6)
    assert.equal(second.settings.values().backupDailyDays, 3)
    assert.equal(second.settings.sources().backupHourlyHours, 'default')
    assert.equal(second.settings.sources().backupDailyDays, 'default')
  } finally {
    clearHubRuntimes()
  }
})

test('v2.2.0 按需加载：根入口无静态子包导入；关闭的模块不加载，status 给出 loaded/loadMs', async () => {
  const dirs = tempRoots('dsh-memory-hub-lazy-')
  const rootSource = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const subpackages = [
    'dsh-memory-hub-auto-memory', 'dsh-memory-hub-notes', 'dsh-memory-hub-recall-check', 'dsh-memory-hub-auto-handoff',
    'dsh-memory-hub-session-history', 'dsh-memory-hub-session-cleanup', 'dsh-memory-hub-instructions', 'dsh-memory-hub-vault',
  ]
  for (const pkg of subpackages) {
    assert.equal(new RegExp(`^import .*['"]${pkg}['"]`, 'm').test(rootSource), false, `${pkg} 不应再被根入口静态导入`)
    assert.ok(rootSource.includes(`import('${pkg}')`), `${pkg} 应有动态 import`)
  }
  const harness = fakeCtx()
  await apply(harness.ctx, {
    memoryDir: dirs.memory,
    notes: { rootDir: dirs.notes },
    backup: { dir: join(dirs.root, 'vault'), userDataDir: join(dirs.root, 'userdata') },
    modules: { notes: false, vault: false, sessionHistory: false },
  })
  const statusRoute = harness.routes.find((r) => r.path === '/api/memory-hub/status')
  const st = await callRoute(statusRoute)
  assert.equal(st.status, 200)
  assert.equal(st.body.moduleLoading, 'dynamic-per-enabled')
  for (const key of ['notes', 'vault', 'sessionHistory']) {
    assert.equal(st.body.modules[key].enabled, false, key + ' enabled=false')
    assert.equal(st.body.modules[key].loaded, false, key + ' 不应加载')
    assert.equal(st.body.modules[key].loadMs, 0, key + ' 未加载就没有耗时')
    assert.equal(st.body.modules[key].error, undefined, key + ' 不因未加载报错')
  }
  for (const key of ['autoMemory', 'recallCheck', 'autoHandoff', 'sessionCleanup', 'instructions']) {
    assert.equal(st.body.modules[key].enabled, true, key + ' enabled=true')
    assert.equal(st.body.modules[key].loaded, true, key + ' 应已挂载')
    assert.equal(typeof st.body.modules[key].loadMs, 'number', key + ' loadMs 应为数字')
    assert.ok(st.body.modules[key].loadMs >= 0)
  }
  assert.equal(harness.tools.some((t) => t.name === 'memory_write'), true)
  assert.equal(harness.tools.some((t) => t.name === 'note_write'), false, '关闭的 notes 不注册 note_write')
  assert.equal(harness.routes.some((r) => r.path === '/api/memory-hub/vault'), false, '关闭的 vault 不注册路由')
})
