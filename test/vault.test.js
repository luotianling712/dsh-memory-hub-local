// 数据保险库测试：启动快照、内容去重、校验、升级清空后自动恢复、
// 主动清空不复活、手动恢复、保留份数、路由与设置。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { apply } from '../index.js'
import { apply as vaultApply, VAULT_MARKER_FILENAME, createVault, listFilesRecursive, resolveUserDataDir, resolveVaultDir, snapshotsToPrune, validateVaultDir, vaultDirSource } from '../packages/vault/lib/vault-host.js'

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
      const d = typeof result === 'function' ? result : () => {}
      disposers.push(d)
      return d
    },
    inject: (_services, cb) => { if (typeof cb === 'function') cb(ctx); return () => {} },
    get: () => undefined,
    systemPrompt: { section: () => {} },
    webServer: { register: (route) => { routes.push(route); return () => {} }, getOrigin: () => 'http://127.0.0.1:11878' },
    logger: { warn: () => {}, info: () => {}, error: () => {}, debug: () => {} },
  }
  return { ctx, tools, routes, disposers }
}

function makeWorld() {
  const root = mkdtempSync(join(tmpdir(), 'dsh-memory-hub-vault-'))
  const memory = join(root, 'memory')
  const notes = join(root, 'notes')
  const dshHome = join(root, 'dsh-home')
  const agentsHome = join(root, 'agents-home')
  const vault = join(root, 'vault')
  const userData = join(root, 'userdata')
  mkdirSync(memory, { recursive: true })
  mkdirSync(notes, { recursive: true })
  mkdirSync(dshHome, { recursive: true })
  mkdirSync(agentsHome, { recursive: true })
  mkdirSync(userData, { recursive: true })
  return { root, memory, notes, dshHome, agentsHome, vault, userData, oldHg: process.env.DSH_HOME, oldAg: process.env.DSH_AGENTS_HOME }
}

function useWorldEnv(world) {
  process.env.DSH_HOME = world.dshHome
  process.env.DSH_AGENTS_HOME = world.agentsHome
}

function restoreEnv(world) {
  if (world.oldHg === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = world.oldHg
  if (world.oldAg === undefined) delete process.env.DSH_AGENTS_HOME
  else process.env.DSH_AGENTS_HOME = world.oldAg
}

async function mount(world, extra = {}) {
  useWorldEnv(world)
  const harness = fakeCtx()
  await apply(harness.ctx, {
    memoryDir: world.memory,
    notes: { rootDir: world.notes },
    backup: { dir: world.vault, userDataDir: world.userData, full: true },
    recall: { memoryDir: world.memory, notesDir: world.notes },
    ...extra,
  })
  return harness
}

function dispose(harness) {
  for (const d of harness.disposers) {
    try { d() } catch {}
  }
}

async function waitFor(predicate, timeoutMs = 4000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const value = predicate()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return undefined
}

async function callRoute(route, { method = 'GET', body, remoteAddress } = {}) {
  const req = {
    method,
    url: '/api/memory-hub/vault',
    headers: { host: '127.0.0.1:11878' },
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

function vaultRoute(harness) {
  const route = harness.routes.find((r) => r.path === '/api/memory-hub/vault')
  assert.ok(route, 'vault route should be registered')
  return route
}

function snapshotIds(world) {
  try {
    return readdirSync(join(world.vault, 'snapshots')).filter((n) => !n.startsWith('.')).sort()
  } catch {
    return []
  }
}

function writeMemory(world, name, body) {
  writeFileSync(join(world.memory, `${name}.md`), `---\nname: ${name}\ndescription: desc\ntype: project\n---\n\n${body}\n`, 'utf8')
}

test('v0.3.25：默认保险库是与盘符/DSH_HOME 无关的用户数据目录，显式配置与环境变量优先，支持 ~', async () => {
  const prev = process.env.DSH_MEMORY_HUB_VAULT_DIR
  delete process.env.DSH_MEMORY_HUB_VAULT_DIR
  try {
    assert.equal(
      resolveVaultDir('', { platform: 'win32', env: {}, homedir: 'C:\\Users\\alice' }),
      'C:\\Users\\alice\\AppData\\Local\\dsh-memory-hub\\vault',
    )
    assert.equal(
      resolveVaultDir('', { platform: 'win32', env: { LOCALAPPDATA: 'D:\\AppData\\Local' }, homedir: 'C:\\Users\\alice' }),
      'D:\\AppData\\Local\\dsh-memory-hub\\vault',
    )
    assert.equal(
      resolveVaultDir('', { platform: 'darwin', env: {}, homedir: '/Users/alice' }),
      '/Users/alice/Library/Application Support/dsh-memory-hub/vault',
    )
    assert.equal(
      resolveVaultDir('', { platform: 'linux', env: {}, homedir: '/home/alice' }),
      '/home/alice/.local/share/dsh-memory-hub/vault',
    )
    assert.equal(
      resolveVaultDir('', { platform: 'linux', env: { XDG_DATA_HOME: '/data/xdg' }, homedir: '/home/alice' }),
      '/data/xdg/dsh-memory-hub/vault',
    )
    // dshHome 与盘符不再参与默认值推导
    assert.equal(
      resolveVaultDir('', { platform: 'win32', env: {}, homedir: 'C:\\Users\\alice', dshHome: 'E:\\sample-dsh-home' }),
      'C:\\Users\\alice\\AppData\\Local\\dsh-memory-hub\\vault',
    )
    assert.equal(vaultDirSource('', { env: {} }), 'default')
    assert.equal(vaultDirSource('', { env: { DSH_MEMORY_HUB_VAULT_DIR: '/x/vault' } }), 'env')
    assert.equal(vaultDirSource('/x/vault', { env: { DSH_MEMORY_HUB_VAULT_DIR: '/y/vault' } }), 'config')
    // ~ 展开、显式配置优先于环境变量
    assert.equal(resolveVaultDir('~', { env: {} }), resolve(homedir()))
    assert.equal(resolveVaultDir('~/custom-vault', { env: {} }), resolve(join(homedir(), 'custom-vault')))
    const explicit = join(tmpdir(), 'explicit-vault')
    const envVault = join(tmpdir(), 'env-vault')
    assert.equal(resolveVaultDir(explicit, { env: { DSH_MEMORY_HUB_VAULT_DIR: envVault } }), resolve(explicit))
    assert.equal(resolveVaultDir('', { env: { DSH_MEMORY_HUB_VAULT_DIR: envVault } }), resolve(envVault))
  } finally {
    if (prev === undefined) delete process.env.DSH_MEMORY_HUB_VAULT_DIR
    else process.env.DSH_MEMORY_HUB_VAULT_DIR = prev
  }
})

test('启动即自动快照：记忆、笔记、全局 AGENTS.md 都进保险库，内容未变不重复备份且可校验', async () => {
  const world = makeWorld()
  try {
    writeMemory(world, 'alpha', 'ALPHA BODY')
    writeFileSync(join(world.notes, 'n1.md'), '# note one\n')
    writeFileSync(join(world.dshHome, 'AGENTS.md'), '# agents\n')
    const h = await mount(world)
    try {
      const ids = snapshotIds(world)
      assert.equal(ids.length, 1, '启动应拍一份快照')
      const manifest = JSON.parse(readFileSync(join(world.vault, 'snapshots', ids[0], 'manifest.json'), 'utf8'))
      assert.equal(manifest.reason, 'startup')
      assert.ok(manifest.files.some((f) => f.dataset === 'memory' && f.path === 'alpha.md'))
      assert.ok(manifest.files.some((f) => f.dataset === 'notes' && f.path === 'n1.md'))
      assert.ok(manifest.files.some((f) => f.dataset === 'instructions' && f.path === 'dsh-home-AGENTS.md'))
      assert.ok(existsSync(join(world.memory, VAULT_MARKER_FILENAME)), '应写初始化标记')

      // 内容没变：手动再拍不会新建快照
      const again = await callRoute(vaultRoute(h), { method: 'POST', body: { action: 'snapshot' } })
      assert.equal(again.status, 200)
      assert.equal(again.body.ok, true)
      assert.equal(again.body.result.created, false)
      assert.equal(snapshotIds(world).length, 1)

      // 校验通过
      const verify = await callRoute(vaultRoute(h), { method: 'POST', body: { action: 'verify' } })
      assert.equal(verify.status, 200)
      assert.equal(verify.body.result.ok, true)
      assert.equal(verify.body.result.checked, manifest.totalFiles)

      const get = await callRoute(vaultRoute(h))
      assert.equal(get.status, 200)
      assert.equal(get.body.ok, true)
      assert.equal(get.body.dir, world.vault)
      assert.equal(get.body.latest.id, ids[0])
      assert.equal(get.body.enabled, true)
    } finally {
      dispose(h)
    }
  } finally {
    restoreEnv(world)
  }
})

test('模拟升级清空：memoryDir 被整个删掉后重启，自动从最新快照恢复记忆与缺失的 AGENTS.md，不覆盖已有笔记', async () => {
  const world = makeWorld()
  try {
    writeMemory(world, 'alpha', 'ALPHA BODY')
    writeFileSync(join(world.memory, 'MEMORY.md'), '- [alpha](alpha.md) — desc\n')
    writeFileSync(join(world.notes, 'n1.md'), '# note original\n')
    writeFileSync(join(world.dshHome, 'AGENTS.md'), '# agents original\n')
    mkdirSync(join(world.dshHome, 'skills', 'demo-skill'), { recursive: true })
    writeFileSync(join(world.dshHome, 'skills', 'demo-skill', 'SKILL.md'), '# demo skill original\n')
    const h1 = await mount(world)
    dispose(h1)
    const originalAlpha = readFileSync(join(world.memory, 'alpha.md'), 'utf8')

    // 模拟安装程序整目录覆盖：memoryDir 消失、$DSH_HOME/AGENTS.md 消失；笔记被用户改过。
    rmSync(world.memory, { recursive: true, force: true })
    rmSync(join(world.dshHome, 'AGENTS.md'), { force: true })
    rmSync(join(world.dshHome, 'skills'), { recursive: true, force: true })
    writeFileSync(join(world.notes, 'n1.md'), '# note changed later\n')

    const h2 = await mount(world)
    try {
      assert.equal(existsSync(join(world.memory, 'alpha.md')), true, 'alpha.md 应被自动恢复')
      assert.equal(readFileSync(join(world.memory, 'alpha.md'), 'utf8'), originalAlpha)
      assert.equal(readFileSync(join(world.dshHome, 'AGENTS.md'), 'utf8'), '# agents original\n', '缺失的全局指令应补回')
      assert.equal(
        readFileSync(join(world.dshHome, 'skills', 'demo-skill', 'SKILL.md'), 'utf8'),
        '# demo skill original\n',
        '缺失的用户 skill 应随 core 自动恢复',
      )
      assert.equal(readFileSync(join(world.notes, 'n1.md'), 'utf8'), '# note changed later\n', '已有的笔记不能被旧快照覆盖')
      const get = await callRoute(vaultRoute(h2))
      assert.ok(get.body.lastRestoredAt, '应记录最近一次自动恢复时间')
    } finally {
      dispose(h2)
    }
  } finally {
    restoreEnv(world)
  }
})

test('v2.3.0：用户 skill 层纳入 core 快照（full=false 也备份；full=true 时 home-extra 不重复）', async () => {
  const world = makeWorld()
  try {
    writeMemory(world, 'a', 'x')
    const sdir = join(world.dshHome, 'skills', 'demo-skill')
    mkdirSync(join(sdir, 'scripts'), { recursive: true })
    writeFileSync(join(sdir, 'SKILL.md'), '---\nname: demo-skill\ndescription: demo\n---\n# demo\nBODY\n')
    writeFileSync(join(sdir, 'scripts', 'run.py'), 'print(1)\n')
    // full=false 的 core 快照也要带上 skills
    const v = createVault({ memoryDir: world.memory, notesDir: world.notes, dshHome: world.dshHome, vaultDir: world.vault, pluginVersion: '2.3.0', full: false })
    v.init()
    v.takeSnapshot('manual')
    const ids = snapshotIds(world)
    assert.equal(ids.length, 1)
    const m = JSON.parse(readFileSync(join(world.vault, 'snapshots', ids[0], 'manifest.json'), 'utf8'))
    assert.ok(m.files.some((f) => f.dataset === 'skills' && f.path === 'demo-skill/SKILL.md'), 'SKILL.md 应进 core 快照')
    assert.ok(m.files.some((f) => f.dataset === 'skills' && f.path === 'demo-skill/scripts/run.py'), 'skill 脚本应进 core 快照')
    assert.ok(m.datasets.some((d) => d.id === 'skills' && d.fileCount === 2))
    // full=true 时 skills 仍归 skills 数据集，不重复进 home-extra
    const vault2 = join(world.root, 'vault-full')
    const v2 = createVault({ memoryDir: world.memory, notesDir: world.notes, dshHome: world.dshHome, vaultDir: vault2, pluginVersion: '2.3.0', full: true, userDataDir: world.userData })
    v2.init()
    v2.takeSnapshot('manual')
    const id2 = v2.status().latest.id
    const m2 = JSON.parse(readFileSync(join(vault2, 'snapshots', id2, 'manifest.json'), 'utf8'))
    assert.ok(m2.files.some((f) => f.dataset === 'skills' && f.path === 'demo-skill/SKILL.md'))
    assert.equal(m2.files.some((f) => f.dataset === 'home-extra' && f.path.startsWith('skills/')), false, 'home-extra 不应重复收 skills')
  } finally {
    restoreEnv(world)
    rmSync(world.root, { recursive: true, force: true })
  }
})

test('用户主动清空全部记忆（标记仍在）后重启，不会自动复活被删的记忆', async () => {
  const world = makeWorld()
  try {
    writeMemory(world, 'temp', 'TEMP BODY')
    writeMemory(world, 'keepme', 'KEEP BODY')
    const h1 = await mount(world)
    dispose(h1)

    // 模拟 memory_delete_all：只删 .md 与 .history，标记与设置文件保留
    for (const f of readdirSync(world.memory)) {
      if (f.endsWith('.md')) rmSync(join(world.memory, f))
    }
    assert.ok(existsSync(join(world.memory, VAULT_MARKER_FILENAME)))

    const h2 = await mount(world)
    try {
      assert.equal(existsSync(join(world.memory, 'keepme.md')), false, '不能把用户主动删掉的记忆复活')
      assert.equal(existsSync(join(world.memory, 'temp.md')), false)
    } finally {
      dispose(h2)
    }
  } finally {
    restoreEnv(world)
  }
})

test('已有记忆但无标记的旧库首次加载：不触发自动恢复，只写标记并备份', async () => {
  const world = makeWorld()
  try {
    writeMemory(world, 'alpha', 'ALPHA BODY')
    const h1 = await mount(world)
    dispose(h1)
    rmSync(join(world.memory, VAULT_MARKER_FILENAME), { force: true })
    writeMemory(world, 'alpha', 'UPDATED BODY')
    const h2 = await mount(world)
    try {
      assert.match(readFileSync(join(world.memory, 'alpha.md'), 'utf8'), /UPDATED BODY/)
      assert.ok(existsSync(join(world.memory, VAULT_MARKER_FILENAME)))
    } finally {
      dispose(h2)
    }
  } finally {
    restoreEnv(world)
  }
})

test('保留份数 backupKeep=2：只留最新两份，旧快照被清；不同内容才产生新快照', async () => {
  const world = makeWorld()
  try {
    writeFileSync(join(world.memory, 'hub-settings.json'), JSON.stringify({ backupKeep: 2 }))
    writeMemory(world, 'a', 'v1')
    const h = await mount(world)
    try {
      const route = vaultRoute(h)
      assert.equal(snapshotIds(world).length, 1)
      for (const v of ['v2', 'v3']) {
        writeMemory(world, 'a', v)
        const r = await callRoute(route, { method: 'POST', body: { action: 'snapshot' } })
        assert.equal(r.body.result.created, true)
      }
      const ids = snapshotIds(world)
      assert.equal(ids.length, 2, '只应保留最新 2 份')
      const manifests = ids.map((id) => JSON.parse(readFileSync(join(world.vault, 'snapshots', id, 'manifest.json'), 'utf8')))
      assert.deepEqual(manifests.map((m) => m.reason), ['manual', 'manual'])
      // 最新一份里是 v3
      const newestDir = join(world.vault, 'snapshots', ids[ids.length - 1])
      assert.match(readFileSync(join(newestDir, 'data', 'memory', 'a.md'), 'utf8'), /v3/)
    } finally {
      dispose(h)
    }
  } finally {
    restoreEnv(world)
  }
})

test('手动恢复：把当前内容覆盖回旧快照，并先保存 pre-restore 快照（当前内容不丢）', async () => {
  const world = makeWorld()
  try {
    writeMemory(world, 'a', 'V1')
    const h = await mount(world)
    try {
      const route = vaultRoute(h)
      const first = snapshotIds(world)[0]
      writeMemory(world, 'a', 'V2')
      await callRoute(route, { method: 'POST', body: { action: 'snapshot' } })
      writeMemory(world, 'a', 'V3-CURRENT')

      const r = await callRoute(route, { method: 'POST', body: { action: 'restore', id: first } })
      assert.equal(r.status, 200)
      assert.equal(r.body.ok, true)
      assert.ok(r.body.result.restored >= 1)
      assert.match(readFileSync(join(world.memory, 'a.md'), 'utf8'), /V1/, '应恢复到 V1')

      const pre = snapshotIds(world).map((id) => JSON.parse(readFileSync(join(world.vault, 'snapshots', id, 'manifest.json'), 'utf8')))
        .find((m) => m.reason === 'pre-restore')
      assert.ok(pre, '恢复前应拍 pre-restore 快照')
      const preFile = join(world.vault, 'snapshots', pre.id, 'data', 'memory', 'a.md')
      assert.match(readFileSync(preFile, 'utf8'), /V3-CURRENT/, 'pre-restore 快照应保存着恢复前的内容')
    } finally {
      dispose(h)
    }
  } finally {
    restoreEnv(world)
  }
})

test('verify 检测快照数据被篡改；路由拒绝非 loopback 与未知动作', async () => {
  const world = makeWorld()
  try {
    writeMemory(world, 'a', 'GOOD')
    const h = await mount(world)
    try {
      const route = vaultRoute(h)
      const ok = await callRoute(route, { method: 'POST', body: { action: 'verify' } })
      assert.equal(ok.body.result.ok, true)

      const id = snapshotIds(world)[0]
      writeFileSync(join(world.vault, 'snapshots', id, 'data', 'memory', 'a.md'), 'TAMPERED')
      const bad = await callRoute(route, { method: 'POST', body: { action: 'verify' } })
      assert.equal(bad.status, 200)
      assert.equal(bad.body.result.ok, false)
      assert.ok(bad.body.result.problems.length >= 1)
      assert.equal(bad.body.result.problems[0].error, 'sha256-mismatch')

      const denied = await callRoute(route, { remoteAddress: '10.0.0.8' })
      assert.equal(denied.status, 403)

      const unknown = await callRoute(route, { method: 'POST', body: { action: 'nope' } })
      assert.equal(unknown.status, 400)
    } finally {
      dispose(h)
    }
  } finally {
    restoreEnv(world)
  }
})

test('记忆写入后（fs.watch 防抖）自动产生 change 快照', async () => {
  const world = makeWorld()
  try {
    writeMemory(world, 'a', 'initial')
    const h = await mount(world)
    try {
      assert.equal(snapshotIds(world).length, 1)
      writeMemory(world, 'a', 'changed by write')
      const found = await waitFor(() => {
        return snapshotIds(world).map((id) => JSON.parse(readFileSync(join(world.vault, 'snapshots', id, 'manifest.json'), 'utf8')))
          .find((m) => m.reason === 'change')
      }, 6000)
      assert.ok(found, '写入后应出现 change 快照')
      assert.match(readFileSync(join(world.vault, 'snapshots', found.id, 'data', 'memory', 'a.md'), 'utf8'), /changed by write/)
    } finally {
      dispose(h)
    }
  } finally {
    restoreEnv(world)
  }
})

test('设置接口暴露保险库开关/份数/间隔并可保存；关闭后启动不再自动备份', async () => {
  const world = makeWorld()
  try {
    writeMemory(world, 'a', 'x')
    const h1 = await mount(world)
    try {
      const settings = h1.routes.find((r) => r.path === '/api/memory-hub/settings')
      const get = await callRoute(settings)
      assert.equal(get.body.values.backupEnabled, true)
      assert.equal(get.body.values.backupKeep, 10)
      assert.equal(get.body.values.backupIntervalMinutes, 30)
      const saved = await callRoute(settings, { method: 'POST', body: { patch: { backupEnabled: false, backupKeep: 12 } } })
      assert.equal(saved.status, 200)
      assert.equal(saved.body.values.backupKeep, 12)
    } finally {
      dispose(h1)
    }
    assert.equal(existsSync(join(world.memory, 'hub-settings.json')), true)

    // 关闭后重挂：不再自动快照（已有份数不变）
    const before = snapshotIds(world).length
    const h2 = await mount(world)
    try {
      assert.equal(snapshotIds(world).length, before)
    } finally {
      dispose(h2)
    }
  } finally {
    restoreEnv(world)
  }
})

test('根级审计流水不进快照，不影响去重；listFilesRecursive 跳过符号链接目标外的内容', async () => {
  const world = makeWorld()
  try {
    writeMemory(world, 'a', 'x')
    writeFileSync(join(world.memory, 'audit.jsonl'), '{"x":1}\n')
    const h = await mount(world)
    try {
      const id = snapshotIds(world)[0]
      const manifest = JSON.parse(readFileSync(join(world.vault, 'snapshots', id, 'manifest.json'), 'utf8'))
      assert.equal(manifest.files.some((f) => f.path === 'audit.jsonl'), false)
      const all = listFilesRecursive(world.memory, { keepVolatile: true })
      assert.ok(all.includes('audit.jsonl'))
    } finally {
      dispose(h)
    }
  } finally {
    restoreEnv(world)
  }
})

test('v0.3.25：validateVaultDir 拒绝相对路径、盘符根以及位于记忆库/笔记库/DSH_HOME 内的目录', async () => {
  const memory = join(tmpdir(), 'vd-mem')
  const notes = join(tmpdir(), 'vd-notes')
  const dsh = join(tmpdir(), 'vd-dsh')
  assert.equal(validateVaultDir('', {}).ok, false)
  assert.equal(validateVaultDir('relative/path', { memoryDir: memory }).ok, false)
  assert.equal(validateVaultDir(memory, { memoryDir: memory }).ok, false)
  assert.equal(validateVaultDir(join(memory, 'vault'), { memoryDir: memory }).ok, false)
  assert.equal(validateVaultDir(join(notes, 'vault'), { notesDir: notes }).ok, false)
  assert.equal(validateVaultDir(join(dsh, 'vault'), { dshHome: dsh }).ok, false)
  assert.equal(validateVaultDir(join(tmpdir(), 'vd-independent-ok'), { memoryDir: memory, notesDir: notes, dshHome: dsh }).ok, true)
  if (process.platform === 'win32') {
    assert.equal(validateVaultDir('C:\\', {}).ok, false)
    assert.equal(validateVaultDir('F:\\', {}).ok, false)
  }
})

test('v0.3.25：保险库目录不可写时 init 记 lastError、writable=false，快照拒绝执行且不抛出宿主', async () => {
  const world = makeWorld()
  try {
    const blocker = join(world.root, 'blocker-file')
    writeFileSync(blocker, 'not a directory')
    const v = createVault({ memoryDir: world.memory, notesDir: world.notes, dshHome: world.dshHome, vaultDir: blocker, pluginVersion: '0.3.25' })
    assert.equal(v.dir, resolve(blocker))
    assert.equal(v.init(), undefined)
    const st = v.status()
    assert.equal(st.writable, false)
    assert.equal(st.dirSource, 'config')
    assert.match(String(st.lastError || ''), /不可写/)
    assert.throws(() => v.takeSnapshot('manual'), /不可写/)
    assert.equal(existsSync(join(world.memory, VAULT_MARKER_FILENAME)), true, '记忆目录标记仍应写入')
  } finally {
    restoreEnv(world)
    rmSync(world.root, { recursive: true, force: true })
  }
})

test('v0.3.25：目录位于 memoryDir 内部时拒绝启用保险库，不改动源目录', async () => {
  const world = makeWorld()
  try {
    writeMemory(world, 'alpha', 'ALPHA')
    const bad = join(world.memory, 'vault')
    const v = createVault({ memoryDir: world.memory, notesDir: world.notes, dshHome: world.dshHome, vaultDir: bad, pluginVersion: '0.3.25' })
    v.init()
    const st = v.status()
    assert.equal(st.writable, false)
    assert.match(String(st.lastError || ''), /记忆库/)
    assert.equal(existsSync(bad), false, '不应在 memoryDir 内创建保险库目录')
    assert.equal(existsSync(join(world.memory, VAULT_MARKER_FILENAME)), true)
  } finally {
    restoreEnv(world)
    rmSync(world.root, { recursive: true, force: true })
  }
})

test('v0.3.21/0.4.0 + 2026-12-31：full=true 时 DSH_HOME 全覆盖（含凭据与 cordis.patch.yml）；node_modules/cache/二进制/日志仍不进', async () => {
  const world = makeWorld()
  try {
    writeMemory(world, 'a', 'x')
    const put = (rel, body) => {
      const p = join(world.dshHome, ...rel.split('/'))
      mkdirSync(join(p, '..'), { recursive: true })
      writeFileSync(p, body)
    }
    put('sessions/s1.md', 'SESSION')
    put('storages/workspace.json', '{"w":1}')
    put('attachments/a.bin', 'ATTACH')
    put('profiles/desktop/cordis.patch.yml', '# config')
    put('profiles/desktop/settings.json', '{}')
    put('profiles/desktop/node_modules/pkg/index.js', 'SKIP')
    put('cache/c.bin', 'SKIP-CACHE')
    put('data/sample-plugin/config.json', '{"proxy":1}')
    put('data/sample-plugin/bin/core.bin', 'BINARY')
    put('data/sample-plugin/cache.db', 'CACHE-DB')
    put('sample-tool/settings.json', '{}')
    put('sample-tool/cli-probe.log', 'LOG')
    put('channel-pack/checkin.json', '{}')
    put('skills/foo/SKILL.md', 'SKILL')
    put('.credentials.yaml', 'secret: yes')
    writeFileSync(join(world.dshHome, 'AGENTS.md'), '# agents\n')
    const h = await mount(world)
    try {
      const id = snapshotIds(world)[0]
      const manifest = JSON.parse(readFileSync(join(world.vault, 'snapshots', id, 'manifest.json'), 'utf8'))
      const all = manifest.files.map((f) => `${f.dataset}:${f.path}`)
      for (const want of [
        'sessions:s1.md', 'storages:workspace.json', 'attachments:a.bin',
        'profiles:desktop/settings.json', 'home-extra:data/sample-plugin/config.json',
        'home-extra:sample-tool/settings.json', 'home-extra:channel-pack/checkin.json',
        'instructions:dsh-home-AGENTS.md',
        'skills:foo/SKILL.md',
        'profiles:desktop/cordis.patch.yml', 'home-extra:.credentials.yaml',
      ]) assert.ok(all.includes(want), `缺少 ${want}`)
      for (const bad of ['node_modules', 'cache/c.bin', 'cache.db', 'bin/core.bin', 'cli-probe.log']) {
        assert.equal(all.some((x) => x.includes(bad)), false, `不应包含 ${bad}`)
      }
      // AGENTS.md 归 instructions 数据集，home-extra 不重复收
      const dup = manifest.files.filter((f) => f.dataset === 'home-extra' && f.path === 'AGENTS.md')
      assert.equal(dup.length, 0)
      assert.equal(manifest.files.some((f) => f.dataset === 'home-extra' && f.path.startsWith('skills/')), false, 'skills 只归 skills 数据集')
    } finally {
      dispose(h)
    }
  } finally {
    restoreEnv(world)
  }
})

test('v0.3.21：memoryDir 路径变化（DSH_HOME 迁移）后仍能从旧快照自动恢复', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-vault-pathchange-'))
  const dsh = join(root, 'dsh-home')
  const notes = join(root, 'notes')
  const vault = join(root, 'vault')
  mkdirSync(notes, { recursive: true })
  const memA = join(dsh, 'memory-old')
  mkdirSync(memA, { recursive: true })
  writeFileSync(join(memA, 'a.md'), 'BODY A')
  try {
    const v1 = createVault({ memoryDir: memA, notesDir: notes, dshHome: dsh, vaultDir: vault, pluginVersion: '0.3.21' })
    v1.init()
    assert.equal(v1.status().snapshots.length, 1)
    rmSync(memA, { recursive: true, force: true })
    const memB = join(dsh, 'memory')
    const v2 = createVault({ memoryDir: memB, notesDir: notes, dshHome: dsh, vaultDir: vault, pluginVersion: '0.3.21' })
    v2.init()
    assert.equal(existsSync(join(memB, 'a.md')), true, '路径变了也要能自动恢复')
    assert.equal(readFileSync(join(memB, 'a.md'), 'utf8'), 'BODY A')
    assert.ok(v2.status().lastRestoredAt)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

function vaultSettings() {
  return { values: () => ({ backupEnabled: true, backupKeep: 30, backupIntervalMinutes: 5 }) }
}

function manifestOf(world, id) {
  return JSON.parse(readFileSync(join(world.vault, 'snapshots', id, 'manifest.json'), 'utf8'))
}

test('v0.3.22：sessions/attachments 等非记忆目录变化也触发快照，且采用低频合并（不刷屏）', async () => {
  const world = makeWorld()
  try {
    useWorldEnv(world)
    mkdirSync(join(world.dshHome, 'sessions'), { recursive: true })
    writeFileSync(join(world.dshHome, 'sessions', 's1.txt'), 'v1')
    const h = fakeCtx()
    const vault = vaultApply(h.ctx, {
      memoryDir: world.memory, notesDir: world.notes, dshHome: world.dshHome, vaultDir: world.vault,
      pluginVersion: '0.3.22', hubSettings: vaultSettings(), extraMinGapMs: 0,
    })
    try {
      assert.equal(snapshotIds(world).length, 1)
      writeFileSync(join(world.dshHome, 'sessions', 's1.txt'), 'v2-CHANGED')
      const found = await waitFor(() => {
        return snapshotIds(world).map((id) => manifestOf(world, id)).find((m) => m.reason === 'change' && m.files.some((f) => f.dataset === 'sessions' && f.path === 's1.txt'))
      }, 6000)
      assert.ok(found, 'sessions 写入后应出现 change 快照')
      assert.equal(readFileSync(join(world.vault, 'snapshots', found.id, 'data', 'sessions', 's1.txt'), 'utf8'), 'v2-CHANGED')
      assert.equal(found.complete, true)
    } finally {
      dispose(h)
      void vault
    }
  } finally {
    restoreEnv(world)
  }
})

test('v0.3.22：恢复前先校验；篡改的快照被拒绝且不覆盖当前数据；自动恢复跳过坏快照回退到旧的好快照', async () => {
  const world = makeWorld()
  try {
    useWorldEnv(world)
    writeMemory(world, 'a', 'V1-OLD')
    const v1 = createVault({ memoryDir: world.memory, notesDir: world.notes, dshHome: world.dshHome, vaultDir: world.vault, pluginVersion: '0.3.22' })
    v1.init()
    const id1 = snapshotIds(world)[0]

    writeMemory(world, 'a', 'V2-NEW')
    const made = v1.takeSnapshot('manual')
    assert.equal(made.created, true)
    assert.equal(made.snapshot.complete, true)
    const id2 = snapshotIds(world).at(-1)
    assert.notEqual(id2, id1)

    // 篡改最新快照的数据文件（manifest 不变）→ verify 失败，restore 必须拒绝且不改当前文件。
    writeFileSync(join(world.vault, 'snapshots', id2, 'data', 'memory', 'a.md'), 'TAMPERED-CONTENT')
    const badVerify = v1.verify(id2)
    assert.equal(badVerify.ok, false)
    assert.equal(badVerify.problems[0].error, 'sha256-mismatch')
    assert.throws(() => v1.restore(id2), /校验未通过，拒绝恢复/)
    assert.match(readFileSync(join(world.memory, 'a.md'), 'utf8'), /V2-NEW/)

    // 模拟整库被清空后重启：最新的 id2 已坏，自动恢复应跳过它，用 id1 恢复出 V1-OLD。
    rmSync(world.memory, { recursive: true, force: true })
    const v2 = createVault({ memoryDir: world.memory, notesDir: world.notes, dshHome: world.dshHome, vaultDir: world.vault, pluginVersion: '0.3.22' })
    v2.init()
    assert.match(readFileSync(join(world.memory, 'a.md'), 'utf8'), /V1-OLD/, '应回退到未被篡改的旧快照')
    assert.ok(v2.status().lastRestoredAt)
  } finally {
    restoreEnv(world)
  }
})

test('v0.3.22：不完整快照（complete=false）校验不通过且被拒绝恢复', async () => {
  const world = makeWorld()
  try {
    useWorldEnv(world)
    writeMemory(world, 'a', 'GOOD')
    const v = createVault({ memoryDir: world.memory, notesDir: world.notes, dshHome: world.dshHome, vaultDir: world.vault, pluginVersion: '0.3.22' })
    v.init()
    const id = snapshotIds(world)[0]
    const mf = join(world.vault, 'snapshots', id, 'manifest.json')
    const m = JSON.parse(readFileSync(mf, 'utf8'))
    m.complete = false
    m.skippedFiles = [{ dataset: 'memory', path: 'a.md', error: 'EBUSY' }]
    writeFileSync(mf, JSON.stringify(m, null, 2) + '\n')
    const checked = v.verify()
    assert.equal(checked.ok, false)
    assert.ok(checked.problems.some((p) => p.error === 'snapshot-incomplete'))
    assert.equal(checked.complete, false)
    assert.throws(() => v.restore(), /校验未通过，拒绝恢复/)
    assert.match(readFileSync(join(world.memory, 'a.md'), 'utf8'), /GOOD/)
    // 状态接口能体现不完整
    assert.equal(v.status().latest.complete, false)
  } finally {
    restoreEnv(world)
  }
})

test('v0.3.22：跨快照硬链接去重——未变文件共享 inode，两份快照都校验通过', async () => {
  const world = makeWorld()
  try {
    useWorldEnv(world)
    writeMemory(world, 'a', 'A1')
    writeMemory(world, 'big', 'UNCHANGED-BODY-'.repeat(100))
    const v = createVault({ memoryDir: world.memory, notesDir: world.notes, dshHome: world.dshHome, vaultDir: world.vault, pluginVersion: '0.3.22' })
    v.init()
    const id1 = snapshotIds(world)[0]
    writeMemory(world, 'a', 'A2')
    const made = v.takeSnapshot('manual')
    assert.equal(made.created, true)
    const id2 = snapshotIds(world).at(-1)
    if (made.hardlinked > 0) {
      const p1 = join(world.vault, 'snapshots', id1, 'data', 'memory', 'big.md')
      const p2 = join(world.vault, 'snapshots', id2, 'data', 'memory', 'big.md')
      assert.equal(statSync(p1).ino, statSync(p2).ino, '未变文件应硬链接共享 inode')
      assert.ok(statSync(p1).nlink >= 2)
    }
    assert.equal(v.verify(id1).ok, true)
    assert.equal(v.verify(id2).ok, true)
    assert.match(readFileSync(join(world.vault, 'snapshots', id2, 'data', 'memory', 'a.md'), 'utf8'), /A2/)
    assert.match(readFileSync(join(world.vault, 'snapshots', id1, 'data', 'memory', 'a.md'), 'utf8'), /A1/)
  } finally {
    restoreEnv(world)
  }
})

test('v0.3.22：退出前补拍 exit 快照（process exit 监听在 dispose 时移除）', async () => {
  const world = makeWorld()
  let h
  try {
    useWorldEnv(world)
    writeMemory(world, 'a', 'INIT')
    const before = new Set(process.listeners('exit'))
    h = fakeCtx()
    vaultApply(h.ctx, {
      memoryDir: world.memory, notesDir: world.notes, dshHome: world.dshHome, vaultDir: world.vault,
      pluginVersion: '0.3.22', hubSettings: vaultSettings(),
    })
    const added = process.listeners('exit').filter((fn) => !before.has(fn))
    assert.equal(added.length, 1, '应注册一个 exit 监听')
    writeMemory(world, 'a', 'BEFORE-EXIT')
    added[0](0)
    const manifests = snapshotIds(world).map((id) => manifestOf(world, id))
    assert.ok(manifests.some((m) => m.reason === 'exit'), '应生成 exit 快照')
    const exitManifest = manifests.find((m) => m.reason === 'exit')
    assert.match(readFileSync(join(world.vault, 'snapshots', exitManifest.id, 'data', 'memory', 'a.md'), 'utf8'), /BEFORE-EXIT/)
    dispose(h)
    h = null
    assert.equal(process.listeners('exit').some((fn) => !before.has(fn)), false, 'dispose 后应移除 exit 监听')
  } finally {
    if (h) dispose(h)
    restoreEnv(world)
  }
})

test('v0.3.25：set-dir 校验目标并写入 profile backup.dir（保留其它字段；空值清除回默认）', async () => {
  const world = makeWorld()
  const edits = []
  const h = fakeCtx()
  const services = {
    configEditor: {
      edit: async (_entry, update) => {
        edits.push(update({ notes: { rootDir: world.notes }, backup: { dir: world.vault, keep: 7 } }))
      },
    },
  }
  h.ctx.get = (key) => services[key]
  h.ctx.fiber = { entry: { id: 'memory-hub' } }
  useWorldEnv(world)
  try {
    vaultApply(h.ctx, { memoryDir: world.memory, notesDir: world.notes, dshHome: world.dshHome, vaultDir: world.vault, pluginVersion: '0.3.25' })
    const route = vaultRoute(h)
    const get = await callRoute(route)
    assert.equal(get.body.dirSource, 'config')
    assert.equal(get.body.configuredDir, world.vault)
    assert.equal(get.body.writable, true)

    let r = await callRoute(route, { method: 'POST', body: { action: 'set-dir', dir: 'relative/vault' } })
    assert.equal(r.status, 400)
    r = await callRoute(route, { method: 'POST', body: { action: 'set-dir', dir: join(world.memory, 'vault') } })
    assert.equal(r.status, 400)
    assert.match(r.body.error, /记忆库/)
    assert.equal(edits.length, 0)

    const next = join(world.root, 'vault-next')
    r = await callRoute(route, { method: 'POST', body: { action: 'set-dir', dir: next } })
    assert.equal(r.status, 200)
    assert.equal(r.body.reloading, true)
    await waitFor(() => edits.length === 1)
    assert.equal(edits[0].backup.dir, next)
    assert.equal(edits[0].backup.keep, 7, '保留 backup 其它字段')
    assert.equal(edits[0].notes.rootDir, world.notes, '保留其它栏目配置')
    assert.equal(existsSync(next), true)

    r = await callRoute(route, { method: 'POST', body: { action: 'set-dir', dir: '' } })
    assert.equal(r.status, 200)
    await waitFor(() => edits.length === 2)
    assert.equal('dir' in edits[1].backup, false)
    assert.equal(edits[1].backup.keep, 7)

    // 没有 configEditor 时明确拒绝，而不是假装保存成功
    delete services.configEditor
    r = await callRoute(route, { method: 'POST', body: { action: 'set-dir', dir: next } })
    assert.equal(r.status, 400)
  } finally {
    dispose(h)
    restoreEnv(world)
    rmSync(world.root, { recursive: true, force: true })
  }
})

test('v0.3.27：resolveUserDataDir 默认位置按平台、配置与环境变量覆盖', async () => {
  assert.equal(
    resolveUserDataDir('', { platform: 'win32', env: { APPDATA: 'C:\\Users\\alice\\AppData\\Roaming' }, homedir: 'C:\\Users\\alice' }),
    'C:\\Users\\alice\\AppData\\Roaming\\@deepseek-ai\\dsh-desktop',
  )
  assert.equal(
    resolveUserDataDir('', { platform: 'win32', env: {}, homedir: 'C:\\Users\\alice' }),
    'C:\\Users\\alice\\AppData\\Roaming\\@deepseek-ai\\dsh-desktop',
  )
  assert.equal(
    resolveUserDataDir('', { platform: 'darwin', env: {}, homedir: '/Users/alice' }),
    '/Users/alice/Library/Application Support/@deepseek-ai/dsh-desktop',
  )
  assert.equal(
    resolveUserDataDir('', { platform: 'linux', env: {}, homedir: '/home/alice' }),
    '/home/alice/.config/@deepseek-ai/dsh-desktop',
  )
  assert.equal(
    resolveUserDataDir('', { platform: 'linux', env: { XDG_CONFIG_HOME: '/data/config' }, homedir: '/home/alice' }),
    '/data/config/@deepseek-ai/dsh-desktop',
  )
  assert.equal(
    resolveUserDataDir('', { platform: 'linux', env: { DSH_DESKTOP_USER_DATA_DIR: '~/override' }, homedir: '/home/alice' }),
    '/home/alice/override',
  )
  assert.equal(
    resolveUserDataDir('~/explicit', { platform: 'linux', env: { DSH_DESKTOP_USER_DATA_DIR: '~/override' }, homedir: '/home/alice' }),
    '/home/alice/explicit',
  )
})

test('v0.3.27/0.4.0：桌面端 userData 进保险库（full=true；跳过 Chromium 缓存、锁文件与 Cookies/Local State），手动恢复写回非敏感文件', async () => {
  const world = makeWorld()
  try {
    writeMemory(world, 'alpha', 'ALPHA BODY')
    mkdirSync(join(world.userData, 'desktop'), { recursive: true })
    writeFileSync(join(world.userData, 'desktop', 'settings.json'), '{"v":1}\n')
    writeFileSync(join(world.userData, 'Preferences'), '{}')
    mkdirSync(join(world.userData, 'Network'), { recursive: true })
    writeFileSync(join(world.userData, 'Network', 'Cookies'), 'COOKIES-V1')
    mkdirSync(join(world.userData, 'Local Storage'), { recursive: true })
    writeFileSync(join(world.userData, 'Local Storage', 'leveldb'), 'LOCAL-V1')
    mkdirSync(join(world.userData, 'Cache'), { recursive: true })
    writeFileSync(join(world.userData, 'Cache', 'data_0'), 'CACHE')
    mkdirSync(join(world.userData, 'GPUCache.clean-1'), { recursive: true })
    writeFileSync(join(world.userData, 'GPUCache.clean-1', 'data_0'), 'GPU')
    mkdirSync(join(world.userData, 'Code Cache', 'js'), { recursive: true })
    writeFileSync(join(world.userData, 'Code Cache', 'js', 'x'), 'CODE')
    writeFileSync(join(world.userData, 'lockfile'), '')
    assert.equal(validateVaultDir(join(world.userData, 'vault'), { userDataDir: world.userData }).ok, false)

    const h = await mount(world)
    try {
      const ids = snapshotIds(world)
      const manifest = JSON.parse(readFileSync(join(world.vault, 'snapshots', ids[0], 'manifest.json'), 'utf8'))
      const files = manifest.files.filter((f) => f.dataset === 'desktop-userdata').map((f) => f.path).sort()
      assert.deepEqual(files, ['Local Storage/leveldb', 'Preferences', 'desktop/settings.json'])
      const info = manifest.datasets.find((d) => d.id === 'desktop-userdata')
      assert.equal(info.source, world.userData)
      const get = await callRoute(vaultRoute(h))
      assert.equal(get.body.userDataDir, world.userData)

      // 改动后手动恢复最新快照 → 写回旧值；被跳过的缓存不在快照里，不会被删
      writeFileSync(join(world.userData, 'desktop', 'settings.json'), '{"v":2}\n')
      writeFileSync(join(world.userData, 'Network', 'Cookies'), 'COOKIES-V2')
      const res = await callRoute(vaultRoute(h), { method: 'POST', body: { action: 'restore', scope: 'all' } })
      assert.equal(res.status, 200)
      assert.equal(readFileSync(join(world.userData, 'desktop', 'settings.json'), 'utf8'), '{"v":1}\n')
      assert.equal(readFileSync(join(world.userData, 'Network', 'Cookies'), 'utf8'), 'COOKIES-V2', 'cookie 文件不进备份，恢复不应覆盖它')
      assert.equal(readFileSync(join(world.userData, 'Cache', 'data_0'), 'utf8'), 'CACHE')
    } finally {
      dispose(h)
    }
  } finally {
    restoreEnv(world)
    rmSync(world.root, { recursive: true, force: true })
  }
})


test('v0.4.0/2.3.0：index 默认 backup.full=false 只备份 core（memory/notes/instructions/skills），系统态目录与凭据不进快照', async () => {
  const world = makeWorld()
  try {
    useWorldEnv(world)
    writeMemory(world, 'core-note', 'CORE')
    writeFileSync(join(world.notes, 'n.md'), '# note\n')
    writeFileSync(join(world.dshHome, 'AGENTS.md'), '# agents\n')
    mkdirSync(join(world.dshHome, 'skills', 'core-skill'), { recursive: true })
    writeFileSync(join(world.dshHome, 'skills', 'core-skill', 'SKILL.md'), '---\nname: core-skill\ndescription: x\n---\nBODY\n')
    mkdirSync(join(world.dshHome, 'sessions'), { recursive: true }); writeFileSync(join(world.dshHome, 'sessions', 's.md'), 'S')
    mkdirSync(join(world.dshHome, 'storages'), { recursive: true }); writeFileSync(join(world.dshHome, 'storages', 'x.json'), '{}')
    writeFileSync(join(world.dshHome, '.credentials.yaml'), 'secret: yes')
    const harness = fakeCtx()
    await apply(harness.ctx, { memoryDir: world.memory, notes: { rootDir: world.notes }, recall: { memoryDir: world.memory, notesDir: world.notes }, backup: { dir: world.vault, userDataDir: world.userData } })
    try {
      const ids = snapshotIds(world)
      const manifest = JSON.parse(readFileSync(join(world.vault, 'snapshots', ids[0], 'manifest.json'), 'utf8'))
      assert.deepEqual(manifest.datasets.map((d) => d.id), ['memory', 'notes', 'instructions', 'skills'])
      const all = manifest.files.map((f) => f.dataset + ':' + f.path)
      assert.ok(all.some((x) => x.startsWith('memory:') && x.includes('core-note')), 'memory included')
      assert.ok(all.includes('notes:n.md'))
      assert.ok(all.includes('skills:core-skill/SKILL.md'), 'skills 属于 core，默认也备份')
      assert.equal(all.some((x) => /^(sessions|storages|attachments|profiles|home-extra|desktop-userdata):/.test(x)), false, 'no system datasets by default')
    } finally { dispose(harness) }
  } finally { restoreEnv(world); rmSync(world.root, { recursive: true, force: true }) }
})

test('v0.4.0：时间分档保留——keep 份之外保留每小时代表 + 每天代表（v2.2.1 起缺省 6h/3d）', async () => {
  const now = Date.UTC(2026, 11, 18, 12, 0, 0)
  const H = 3600000
  const mk = (id, ago, reason = 'change') => ({ id, createdAtMs: now - ago, createdAt: new Date(now - ago).toISOString(), reason })
  const list = [mk('a', 30 * H), mk('b', 28 * H), mk('c', 5 * H), mk('d', 4 * H), mk('e', 3 * H), mk('f', 10 * 60000), mk('g', 5 * 60000)]
  assert.deepEqual(snapshotsToPrune(list, 3, now).map((m) => m.id), ['a', 'f'])
  assert.deepEqual(snapshotsToPrune(list, 10, now), [])
  assert.deepEqual(snapshotsToPrune(list, 3, now, { hourlyHours: 0, dailyDays: 7 }).map((m) => m.id), ['a', 'c', 'd', 'e'])
  assert.deepEqual(snapshotsToPrune(list, 3, now, { hourlyHours: 0, dailyDays: 0 }).map((m) => m.id), ['a', 'b', 'c', 'd'])
})


test('v0.4.5：手动恢复默认只恢复 core（memory/notes/instructions），系统文件不动；scope=all 才恢复系统态', async () => {
  const world = makeWorld()
  try {
    writeMemory(world, 'scope-core', 'V1')
    writeFileSync(join(world.dshHome, 'system.txt'), 'SYS-V1')
    const h = await mount(world)
    try {
      const route = vaultRoute(h)
      const ids = snapshotIds(world)
      const first = ids[0]
      writeMemory(world, 'scope-core', 'V2')
      writeFileSync(join(world.dshHome, 'system.txt'), 'SYS-V2')
      const r1 = await callRoute(route, { method: 'POST', body: { action: 'restore', id: first } })
      assert.equal(r1.status, 200)
      assert.equal(r1.body.result.scope, 'core')
      assert.match(readFileSync(join(world.memory, 'scope-core.md'), 'utf8'), /V1/, 'core 记忆应恢复')
      assert.equal(readFileSync(join(world.dshHome, 'system.txt'), 'utf8'), 'SYS-V2', '默认恢复不应动系统文件')
      const r2 = await callRoute(route, { method: 'POST', body: { action: 'restore', id: first, scope: 'all' } })
      assert.equal(r2.status, 200)
      assert.equal(r2.body.result.scope, 'all')
      assert.equal(readFileSync(join(world.dshHome, 'system.txt'), 'utf8'), 'SYS-V1', 'scope=all 才恢复系统文件')
    } finally { dispose(h) }
  } finally { restoreEnv(world); rmSync(world.root, { recursive: true, force: true }) }
})
