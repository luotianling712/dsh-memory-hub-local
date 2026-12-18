// dsh-memory-hub-core/runtime — v2.0.0 拆包后的共享运行时。
//
// 8 个子包与整包（dsh-memory-hub-local）在同一进程里共享「同一个记忆根 → 同一个 hub-settings 句柄」：
//   · 整包 apply 时用完整旧版 Config 取得运行时（authoritativeDefaults: true，整体替换默认基线）；
//   · 子包单独安装、独立 apply 时也能取得同一份运行时（只贡献自己那份配置默认值）。
// 句柄对象在重载后保持同一引用，其他模块闭包里的 hubSettings.values() 仍立即看到新基线/新覆盖。
import { readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { createHubSettings, hubSettingsDefaults, HUB_SETTINGS_FILENAME, migrateHubSettings } from './hub-settings.js'

/** 进程级注册表的 Symbol（跨多份 core 副本也指向同一个 Map）。 */
export const RUNTIME_REGISTRY_KEY = Symbol.for('dsh-memory-hub.runtime.v2')

/** 8 个可拆模块的 key（与旧 Config.modules.* 的键一致）。 */
export const HUB_MODULE_KEYS = Object.freeze([
  'autoMemory', 'notes', 'recallCheck', 'autoHandoff',
  'sessionHistory', 'sessionCleanup', 'instructions', 'vault',
])

/** 独立子包安装时用到的包名（用于贡献者去重与 patch 行 id）。 */
export const HUB_MODULE_PACKAGES = Object.freeze({
  autoMemory: 'dsh-memory-hub-auto-memory',
  notes: 'dsh-memory-hub-notes',
  recallCheck: 'dsh-memory-hub-recall-check',
  autoHandoff: 'dsh-memory-hub-auto-handoff',
  sessionHistory: 'dsh-memory-hub-session-history',
  sessionCleanup: 'dsh-memory-hub-session-cleanup',
  instructions: 'dsh-memory-hub-instructions',
  vault: 'dsh-memory-hub-vault',
})

/** 展开路径开头的 ~（与旧 index.js 的 resolveNotesRoot 同一口径）。 */
function expandHome(text) {
  return text.replace(/^~(?=$|[\\/])/, homedir())
}

/** 记忆根目录：显式给定则解析为绝对路径，否则 <DSH_HOME>/memory（与 1.0.0 一致）。 */
export function resolveMemoryRoot(configured) {
  const value = typeof configured === 'string' ? configured.trim() : ''
  if (value === '') return join(resolveDshHome(), 'memory')
  return resolve(expandHome(value))
}

/** 笔记根目录：显式给定 > DSH_NOTES_DIR > <工作区默认目录>/notes > <home>/notes。 */
export function resolveNotesRoot(ctx, configured) {
  const value = typeof configured === 'string' ? configured.trim() : ''
  if (value !== '') return resolve(expandHome(value))
  if (typeof process.env.DSH_NOTES_DIR === 'string' && process.env.DSH_NOTES_DIR.trim() !== '') {
    return resolve(expandHome(process.env.DSH_NOTES_DIR.trim()))
  }
  const workingDirectory = ctx && typeof ctx.get === 'function' ? ctx.get('workingDirectory') : undefined
  const base = typeof workingDirectory?.defaultDirectory === 'string' ? workingDirectory.defaultDirectory : homedir()
  return join(base, 'notes')
}

/** 运行时注册表键：存在时取 realpath，Windows 大小写不敏感。 */
export function runtimeKeyFor(memoryRootDir) {
  let key = resolve(memoryRootDir)
  try {
    key = realpathSync.native(key)
  } catch {}
  return process.platform === 'win32' ? key.toLowerCase() : key
}

/** 取进程级注册表（globalThis 上，跨 HMR 重新 import 仍保留）。 */
export function hubRuntimeRegistry() {
  const g = globalThis
  if (!(g[RUNTIME_REGISTRY_KEY] instanceof Map)) g[RUNTIME_REGISTRY_KEY] = new Map()
  return g[RUNTIME_REGISTRY_KEY]
}

function mergedContributorDefaults(contributors) {
  const out = {}
  for (const defaults of contributors.values()) {
    if (defaults === null || typeof defaults !== 'object') continue
    for (const [key, value] of Object.entries(defaults)) {
      if (value !== undefined) out[key] = value
    }
  }
  return out
}

/**
 * 取得（或创建）共享运行时。
 * @param {object} [options]
 * @param {string} [options.memoryDir] 记忆根（决定注册表键；空 = <DSH_HOME>/memory）
 * @param {string} [options.notesDir] 笔记根（非空时记入运行时，供独立安装的 vault 等使用）
 * @param {object} [options.defaults] profile 配置提供的默认值（只收 HUB_SETTING_FIELDS 合法字段）
 * @param {boolean} [options.authoritativeDefaults] true = 整包重载：清掉别的贡献者，整体替换默认基线
 * @param {string} [options.owner] 默认值贡献者 id（独立子包传自己的包名）
 * @param {string} [options.pluginVersion] 写入快照/状态用的插件版本
 * @param {{legacyDefaults?: object, handoffFile?: string}} [options.migration]
 *   v2.1.0：一次性设置源统一迁移（固定 id 幂等）；整包首次挂载时传入旧 profile 的显式运行时可调项。
 * @returns {{key:string,memoryRootDir:string,settings:object,notesRootDir:string,pluginVersion:string,contributors:Map}}
 */
export function acquireHubRuntime(options = {}) {
  const memoryRootDir = resolveMemoryRoot(options.memoryDir)
  const key = runtimeKeyFor(memoryRootDir)
  const registry = hubRuntimeRegistry()
  let entry = registry.get(key)
  const hubFile = join(memoryRootDir, HUB_SETTINGS_FILENAME)
  let migrated = false
  if (options.migration && typeof options.migration === 'object') {
    try {
      const result = migrateHubSettings(hubFile, {
        ...options.migration,
        handoffFile: typeof options.migration.handoffFile === 'string'
          ? options.migration.handoffFile
          : join(memoryRootDir, 'handoff.json'),
      })
      migrated = result?.applied === true
    } catch {}
  }
  const incoming = options.defaults !== undefined && options.defaults !== null && typeof options.defaults === 'object'
    ? { ...options.defaults }
    : undefined
  // 热升级保护：旧版插件实例可能把旧 hub-settings 句柄留在进程级注册表里。
  // v2.1.0：v2.0.2 的句柄只具备 values/overrides/update/configure，没有 snapshot/sources/reload；
  //         继续复用会 500、新交接字段读不到 → 重建句柄（磁盘覆盖值保留），清掉旧 contributor 默认值。
  // v2.2.1：内置默认值本身变化（backupHourlyHours 24→6、backupDailyDays 7→3）时，旧句柄闭包里的
  //         staticDefaults 仍是旧值；只按「缺方法」判断不够。条目记录创建时的内置默认指纹，
  //         指纹不一致（含 2.2.0 创建、没有该字段的条目）或句柄形状过旧时，用当前模块的 schema 重建句柄。
  const defaultsFingerprint = JSON.stringify(hubSettingsDefaults())
  if (entry !== undefined) {
    const handle = entry.settings
    const outdated = handle === null || typeof handle !== 'object'
      || typeof handle.values !== 'function' || typeof handle.snapshot !== 'function'
      || typeof handle.sources !== 'function' || typeof handle.reload !== 'function'
    const defaultsChanged = entry.staticDefaultsFingerprint !== defaultsFingerprint
    if (outdated || defaultsChanged) {
      entry.settings = createHubSettings(hubFile, {
        legacyFile: join(memoryRootDir, 'settings.json'),
        defaults: incoming,
      })
      entry.contributors = new Map()
      if (incoming !== undefined) entry.contributors.set(String(options.owner ?? '_default'), incoming)
      if (outdated) entry.upgradedLegacyHandle = true
      else entry.rebuiltForDefaults = true
    }
    entry.staticDefaultsFingerprint = defaultsFingerprint
    if (!(entry.contributors instanceof Map)) entry.contributors = new Map()
    if (!(entry.hooks instanceof Map)) entry.hooks = new Map()
    if (entry.activity === null || typeof entry.activity !== 'object') entry.activity = {}
  }
  if (entry === undefined) {
    entry = {
      key,
      memoryRootDir,
      contributors: new Map(),
      hooks: new Map(),
      settings: null,
      notesRootDir: '',
      pluginVersion: '',
      activity: {},
      staticDefaultsFingerprint: defaultsFingerprint,
    }
    entry.settings = createHubSettings(hubFile, {
      legacyFile: join(memoryRootDir, 'settings.json'),
      defaults: incoming,
    })
    if (incoming !== undefined) entry.contributors.set(String(options.owner ?? '_default'), incoming)
    registry.set(key, entry)
  } else if (incoming !== undefined) {
    const owner = String(options.owner ?? '_default')
    if (options.authoritativeDefaults === true) entry.contributors.clear()
    entry.contributors.set(owner, incoming)
    entry.settings.configure(mergedContributorDefaults(entry.contributors))
  } else if (migrated && typeof entry.settings.reload === 'function') {
    entry.settings.reload()
  }
  if (typeof options.notesDir === 'string' && options.notesDir.trim() !== '') {
    entry.notesRootDir = resolve(expandHome(options.notesDir.trim()))
  }
  if (typeof options.pluginVersion === 'string' && options.pluginVersion !== '') {
    entry.pluginVersion = options.pluginVersion
  }
  return entry
}

/** 按记忆根查找已存在的运行时（找不到返回 undefined）。 */
export function findHubRuntime(memoryDir) {
  return hubRuntimeRegistry().get(runtimeKeyFor(resolveMemoryRoot(memoryDir)))
}

/**
 * v2.0.1：同一记忆根下的子包之间用运行时事件协作（如 recall-check 在自动交接前自检）。
 * 事件处理函数同步调用；单个处理函数抛错不影响其它处理函数与主流程。
 */
export function onHubRuntimeEvent(runtime, event, handler) {
  if (!runtime || typeof runtime !== 'object' || typeof handler !== 'function') return () => {}
  if (!(runtime.hooks instanceof Map)) runtime.hooks = new Map()
  let handlers = runtime.hooks.get(event)
  if (!(handlers instanceof Set)) {
    handlers = new Set()
    runtime.hooks.set(event, handlers)
  }
  handlers.add(handler)
  return () => { handlers.delete(handler) }
}

/** 触发运行时事件；返回成功执行的处理器个数（处理器抛错被隔离）。 */
export function emitHubRuntimeEvent(runtime, event, ...args) {
  if (!runtime || typeof runtime !== 'object') return 0
  if (!(runtime.hooks instanceof Map)) runtime.hooks = new Map()
  const handlers = runtime.hooks.get(event)
  if (!(handlers instanceof Set)) return 0
  let count = 0
  for (const handler of [...handlers]) {
    try {
      handler(...args)
      count++
    } catch {}
  }
  return count
}

/** 由已取得的 hub-settings 句柄反查它所属的共享运行时（找不到返回 undefined）。 */
export function hubRuntimeOfSettings(settings) {
  if (!settings || typeof settings !== 'object') return undefined
  for (const entry of hubRuntimeRegistry().values()) {
    if (entry.settings === settings) return entry
  }
  return undefined
}

/**
 * v2.1.0：记录最近一次模块活动，供只读 /api/memory-hub/status 观察「为什么没跑 / 最近跑了什么」。
 * 只保留内存里的小对象，不写磁盘、不影响业务；runtime 缺失时静默忽略。
 */
export function recordHubRuntimeActivity(runtime, kind, detail = {}) {
  if (!runtime || typeof runtime !== 'object' || typeof kind !== 'string' || kind === '') return
  if (runtime.activity === null || typeof runtime.activity !== 'object') runtime.activity = {}
  runtime.activity[kind] = { at: Date.now(), ...detail }
}

/** 读取本包 package.json 的版本号（传 import.meta.url）。 */
export function readOwnVersion(importMetaUrl) {
  try {
    const pkg = JSON.parse(readFileSync(new URL('./package.json', importMetaUrl), 'utf8'))
    return typeof pkg.version === 'string' ? pkg.version : '0.0.0'
  } catch {
    return '0.0.0'
  }
}

/** 仅测试/排查使用：清空进程级注册表，不影响磁盘上的 hub-settings.json。 */
export function clearHubRuntimes() {
  hubRuntimeRegistry().clear()
}
