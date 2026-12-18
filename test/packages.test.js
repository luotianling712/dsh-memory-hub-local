// v2.0.0 拆包契约测试：共享 core + 8 个独立 npm 包（各自 package.json / dsh 清单 / cordis patch / locale / icon），
// 以及子包独立 apply（fake ctx）与共享 hub-settings 运行时。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { clearHubRuntimes, acquireHubRuntime, findHubRuntime } from 'dsh-memory-hub-core/runtime'

const pkgOf = (rel) => JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8'))
const exists = (rel) => existsSync(new URL(rel, import.meta.url))

const MODULES = [
  { key: 'autoMemory', dir: 'auto-memory', pkg: 'dsh-memory-hub-auto-memory', row: 'memory-hub-auto-memory', tool: 'memory_write', route: null, hasConfig: true },
  { key: 'notes', dir: 'notes', pkg: 'dsh-memory-hub-notes', row: 'memory-hub-notes', tool: 'note_write', route: '/api/dsh-note', hasConfig: true },
  { key: 'recallCheck', dir: 'recall-check', pkg: 'dsh-memory-hub-recall-check', row: 'memory-hub-recall-check', tool: 'recall_check', route: null, hasConfig: true },
  { key: 'autoHandoff', dir: 'auto-handoff', pkg: 'dsh-memory-hub-auto-handoff', row: 'memory-hub-auto-handoff', tool: 'handoff_now', route: '/api/memory-hub/handoff', hasConfig: true },
  { key: 'sessionHistory', dir: 'session-history', pkg: 'dsh-memory-hub-session-history', row: 'memory-hub-session-history', tool: 'session_history_search', route: '/api/memory-hub/sessions', hasConfig: true },
  { key: 'sessionCleanup', dir: 'session-cleanup', pkg: 'dsh-memory-hub-session-cleanup', row: 'memory-hub-session-cleanup', tool: 'session_cleanup_scan', route: null, hasConfig: true },
  { key: 'instructions', dir: 'instructions', pkg: 'dsh-memory-hub-instructions', row: 'memory-hub-instructions', tool: null, route: '/api/memory-hub/instructions', hasConfig: false },
  { key: 'vault', dir: 'vault', pkg: 'dsh-memory-hub-vault', row: 'memory-hub-vault', tool: null, route: '/api/memory-hub/vault', hasConfig: true },
]

function fakeCtx() {
  const tools = []
  const listeners = new Map()
  const routes = []
  const sections = []
  const disposers = []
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
    effect: (fn) => {
      if (typeof fn !== 'function') return undefined
      const result = fn()
      if (result && typeof result.next === 'function') {
        const first = result.next()
        if (first.done === false && typeof first.value === 'function') return first.value
        return () => {}
      }
      if (typeof result === 'function') {
        disposers.push(result)
        return result
      }
      return () => {}
    },
    inject: (_services, cb) => {
      if (typeof cb === 'function') cb(ctx)
      return () => {}
    },
    get: () => undefined,
    systemPrompt: { section: (s) => sections.push(s) },
    webServer: {
      register: (route) => {
        routes.push(route)
        return () => {}
      },
    },
    logger: { warn: () => {}, info: () => {}, error: () => {}, debug: () => {} },
  }
  return { ctx, tools, routes, sections, listeners, disposers }
}

function tempRoots() {
  const root = mkdtempSync(join(tmpdir(), 'dsh-memory-hub-packages-'))
  const memory = join(root, 'memory')
  const notes = join(root, 'notes')
  mkdirSync(memory, { recursive: true })
  mkdirSync(notes, { recursive: true })
  return { root, memory, notes }
}

test('v2.0.0：根包与共享 core、8 个子包同名同版本（n.n.n）', () => {
  const root = pkgOf('../package.json')
  const core = pkgOf('../packages/core/package.json')
  const VERSION = root.version
  assert.match(VERSION, /^\d+\.\d+\.\d+$/)
  assert.equal(root.name, 'dsh-memory-hub-local')
  assert.equal(root.version, VERSION)
  assert.equal(core.name, 'dsh-memory-hub-core')
  assert.equal(core.version, VERSION)
  assert.equal(core.dsh, undefined, 'core 是共享库，不占 DSH 插件行')
  for (const key of Object.keys(core.exports)) {
    if (key === './package.json') continue
    assert.ok(exists('../packages/core/' + core.exports[key].replace('./', '')), `core 导出 ${key} 指向的文件不存在`)
  }
  assert.equal(root.dependencies['dsh-memory-hub-core'], VERSION)
  assert.ok(root.bundleDependencies.includes('dsh-memory-hub-core'))
  assert.equal(root.workspaces.includes('packages/*'), true)
  for (const m of MODULES) {
    assert.equal(root.dependencies[m.pkg], VERSION, `根包 dependencies 缺 ${m.pkg}`)
    assert.ok(root.bundleDependencies.includes(m.pkg), `根包 bundleDependencies 缺 ${m.pkg}`)
    const pkg = pkgOf(`../packages/${m.dir}/package.json`)
    assert.equal(pkg.name, m.pkg)
    assert.equal(pkg.version, VERSION)
    assert.equal(pkg.type, 'module')
    assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
    assert.equal(pkg.dependencies['dsh-memory-hub-core'], VERSION)
    assert.ok(pkg.bundleDependencies.includes('dsh-memory-hub-core'))
    for (const exp of ['.', './locale/*.json', './icon']) assert.ok(pkg.exports[exp], `${pkg.name} exports 缺 ${exp}`)
    for (const f of ['index.js', 'cordis.patch.yml', 'icon.svg', 'README.md', 'locale/en.json', 'locale/zh.json']) {
      assert.ok(exists(`../packages/${m.dir}/${f}`), `${pkg.name} 缺文件 ${f}`)
    }
    // dsh.bundle.patch 文件存在且插入自己的行
    const patch = readFileSync(new URL(`../packages/${m.dir}/${pkg.dsh.bundle.patch}`, import.meta.url), 'utf8')
    assert.ok(patch.includes(`id: ${m.row}`), `${pkg.name} patch 缺自己的行 id`)
    assert.ok(patch.includes(`name: '${pkg.name}'`) || patch.includes(`name: "${pkg.name}"`) || patch.includes(`name: ${pkg.name}`), `${pkg.name} patch 行 name 不是包名`)
    // 可见性元数据：中英 title/description 与有效 SVG 图标
    for (const lang of ['en', 'zh']) {
      const locale = JSON.parse(readFileSync(new URL(`../packages/${m.dir}/locale/${lang}.json`, import.meta.url), 'utf8'))
      assert.equal(typeof locale.meta.title, 'string')
      assert.ok(locale.meta.title.length > 0)
      assert.equal(typeof locale.meta.description, 'string')
      assert.ok(locale.meta.description.length > 20)
    }
    const svg = readFileSync(new URL(`../packages/${m.dir}/icon.svg`, import.meta.url), 'utf8')
    assert.match(svg, /^<svg[^>]*viewBox="0 0 32 32"[^>]*>/)
    assert.ok(svg.includes('</svg>'))
    for (const f of ['index.js', 'lib', 'cordis.patch.yml', 'locale/*.json', 'icon.svg', 'README.md']) assert.ok(pkg.files.includes(f), `${pkg.name} files 缺 ${f}`)
  }
})

test('v2.0.0：子包入口只做命名导出，不默认导出', async () => {
  for (const m of MODULES) {
    const mod = await import(m.pkg)
    assert.equal(mod.name, m.pkg)
    assert.equal(typeof mod.apply, 'function')
    assert.ok(Array.isArray(mod.inject))
    assert.equal('default' in mod, false, `${m.pkg} 不应有 default export`)
    if (m.hasConfig) assert.equal(typeof mod.Config, 'function', `${m.pkg} 应有 Config`)
  }
})

test('v2.0.0：8 个子包逐个独立 apply（fake ctx）都注册自己的工具/路由', async () => {
  for (const m of MODULES) {
    clearHubRuntimes()
    const dirs = tempRoots()
    const fake = fakeCtx()
    const mod = await import(m.pkg)
    const config = m.key === 'autoMemory'
      ? { memoryDir: dirs.memory, maxBytes: 9000, minImportance: 5 }
      : m.key === 'notes'
        ? { rootDir: dirs.notes }
        : m.key === 'recallCheck'
          ? { memoryDir: dirs.memory, notesDir: dirs.notes }
          : m.key === 'autoHandoff'
            ? { memoryDir: dirs.memory, thresholdRatio: 0.3 }
            : m.key === 'vault'
              ? { memoryDir: dirs.memory, notesDir: dirs.notes, vaultDir: join(dirs.root, 'vault'), userDataDir: join(dirs.root, 'userdata') }
              : { memoryDir: dirs.memory }
    mod.apply(fake.ctx, config)
    const names = fake.tools.map((t) => t.name)
    if (m.tool) assert.ok(names.includes(m.tool), `${m.pkg} 独立 apply 未注册工具 ${m.tool}；实际：${names.join(',')}`)
    if (m.route) assert.ok(fake.routes.some((r) => r.path === m.route), `${m.pkg} 独立 apply 未注册路由 ${m.route}`)
    assert.ok(fake.tools.length + fake.routes.length > 0, `${m.pkg} 独立 apply 什么都没注册`)
    for (const dispose of fake.disposers) {
      try { dispose() } catch {}
    }
    clearHubRuntimes()
  }
})

test('v2.0.0：独立子包共享同一 hub-settings 句柄；configure 重配后同一句柄立即生效并尊重覆盖层', async () => {
  clearHubRuntimes()
  const dirs = tempRoots()
  const auto = await import('dsh-memory-hub-auto-memory')
  const recall = await import('dsh-memory-hub-recall-check')
  const fake1 = fakeCtx()
  auto.apply(fake1.ctx, { memoryDir: dirs.memory, maxBytes: 9000, autoSummarize: false })
  const runtime = findHubRuntime(dirs.memory)
  assert.ok(runtime, '独立 auto-memory 应创建共享运行时')
  const handle = runtime.settings
  assert.equal(handle.values().maxBytes, 9000)
  assert.equal(handle.values().autoSummarize, false)

  const fake2 = fakeCtx()
  recall.apply(fake2.ctx, { memoryDir: dirs.memory, notesDir: dirs.notes, reportLimit: 60 })
  assert.equal(findHubRuntime(dirs.memory), runtime, '同一记忆根应命中同一个运行时')
  assert.equal(runtime.settings, handle, '同一记忆根应共享同一个 hub-settings 句柄')
  assert.equal(handle.values().recallReportLimit, 60, '第二个子包贡献的默认基线应合并生效')
  assert.equal(handle.values().maxBytes, 9000, '合并默认基线不应抹掉已有贡献者字段')

  // 整包式 authoritative 重配：同一句柄、整体替换默认基线
  acquireHubRuntime({
    memoryDir: dirs.memory,
    defaults: { maxBytes: 12345, autoSummarize: false, recallReportLimit: 60 },
    authoritativeDefaults: true,
    owner: 'dsh-memory-hub-local',
  })
  assert.equal(runtime.settings, handle)
  assert.equal(handle.values().maxBytes, 12345)
  assert.equal(handle.values().recallReportLimit, 60)

  // 覆盖层优先：update 写入磁盘后再次 configure，覆盖值仍生效
  const updated = await handle.update({ maxBytes: 11264 })
  assert.equal(updated.ok, true)
  acquireHubRuntime({
    memoryDir: dirs.memory,
    defaults: { maxBytes: 12345, autoSummarize: false, recallReportLimit: 60 },
    authoritativeDefaults: true,
    owner: 'dsh-memory-hub-local',
  })
  assert.equal(handle.values().maxBytes, 11264, 'configure 重算基线后覆盖值应保留')

  for (const dispose of [...fake1.disposers, ...fake2.disposers]) {
    try { dispose() } catch {}
  }
  clearHubRuntimes()
})

test('v2.0.0：整包 modules.* 仍可停用子包（既有 index.test 行为），关闭的模块不注册其工具/路由', async () => {
  clearHubRuntimes()
  const rootModule = await import('../index.js')
  const dirs = tempRoots()
  const fake = fakeCtx()
  await rootModule.apply(fake.ctx, {
    memoryDir: dirs.memory,
    notes: { rootDir: dirs.notes },
    backup: { dir: join(dirs.root, 'vault'), userDataDir: join(dirs.root, 'userdata') },
    modules: { notes: false, vault: false, sessionHistory: false },
  })
  const names = fake.tools.map((t) => t.name)
  assert.ok(names.includes('memory_write'))
  assert.equal(names.includes('note_write'), false)
  assert.equal(fake.routes.some((r) => r.path === '/api/dsh-note'), false)
  assert.equal(fake.routes.some((r) => r.path === '/api/memory-hub/vault'), false)
  // 注意 session-cleanup 自己也注册 /api/memory-hub/sessions/seen；这里只断言 sessionHistory 的列表/检索路由没注册
  assert.equal(fake.routes.some((r) => r.path === '/api/memory-hub/sessions'), false)
  assert.equal(fake.routes.some((r) => r.path === '/api/memory-hub/sessions/seen'), true)
  assert.equal(fake.routes.some((r) => r.path === '/api/memory-hub/settings'), true)
  for (const dispose of fake.disposers) {
    try { dispose() } catch {}
  }
  clearHubRuntimes()
})
