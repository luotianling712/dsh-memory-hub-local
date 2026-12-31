import { Worker } from 'node:worker_threads'
// 数据保险库（vault）：应对 DSH 升级覆盖安装目录（$DSH_HOME 可能位于安装目录内）
// 导致整个记忆库丢失的事故。把记忆中枢掌握的数据自动快照到安装目录 / $DSH_HOME 之外，
// 并在启动时发现记忆数据「消失」且本地没有曾经初始化过的标记时自动从最新快照恢复。
//
// 快照范围（datasets）：
//   memory        <memoryDir> 全部（_user、项目桶、.history 旧版本、hub-settings/handoff.json 等）
//   notes         <notesDir> 全部（记忆中枢笔记；外部目录，正常不会丢）
//   instructions  $DSH_HOME/AGENTS.md 与 $DSH_AGENTS_HOME/AGENTS.md（用户全局指令）
//   skills        $DSH_HOME/skills 全部（用户自建 skill 层，v2.3.0 起纳入 core；原来只在 full 的 home-extra 里）
//   desktop-userdata 桌面端 Electron userData（v0.3.27 起；设置/Cookies/Local Storage 等小状态，Chromium 缓存跳过）
// 根级 audit.jsonl / search-usage.jsonl 是注入审计流水，不进快照也不影响去重。
//
// 快照布局：<vaultDir>/snapshots/<id>/{manifest.json,data/<dataset>/<relpath>}
// manifest 里每个文件有 sha256 与字节数，contentHash 是全部文件哈希的摘要；校验可复算。
//
// 自动恢复的判定（防止「用户主动删光记忆」被复活）：
//   只有 memoryDir 里没有任何 .md 文件 **且** memoryDir/.memory-hub-vault.json 标记不存在时，
//   才认为记忆库被外部清空（升级覆盖 / 误删目录），从最新同路径快照恢复。
//   用户主动清空全部记忆（memory_delete_all）只删 .md 与 .history，标记仍在 → 不会自动恢复。
//   手动在界面点「从最新备份恢复」不受此限，且恢复前会先给当前状态拍一份 pre-restore 快照。
import { createHash, randomBytes } from 'node:crypto'
import {
  existsSync, linkSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, watch, writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, parse, posix, relative, resolve, sep, win32 } from 'node:path'
import { isLoopbackRequest, readJsonBody, writeJson } from 'dsh-memory-hub-core/http-guards'

export const VAULT_MARKER_FILENAME = '.memory-hub-vault.json'
export const DEFAULT_VAULT_DIRNAME = 'dsh-memory-hub-backup'
export const VAULT_SCHEMA = 1
export const VAULT_API_PATH = '/api/memory-hub/vault'

const VOLATILE_ROOT_FILES = new Set(['audit.jsonl', 'search-usage.jsonl'])
const CHANGE_DEBOUNCE_MS = 1500
const TICK_MS = 60000
// 非记忆/笔记目录（sessions/storages/attachments）的改动用较低频率快照，
// 避免会话流式写入时每 1.5 秒就生成一份新快照把旧快照挤掉。
const EXTRA_WATCH_MIN_GAP_MS = 120000

const sha256 = (data) => createHash('sha256').update(data).digest('hex')

function sleepSync(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) } catch {}
}

/** 读单个文件，瞬时占用/消失时重试几次，返回 { ok, data } 或 { ok:false, error }。 */
function readFileStable(file) {
  let lastError = null
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return { ok: true, data: readFileSync(file) }
    } catch (error) {
      lastError = error
      if (attempt < 2) sleepSync(20)
    }
  }
  return { ok: false, error: lastError }
}

function samePath(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a === '' || b === '') return false
  const x = resolve(a)
  const y = resolve(b)
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y
}

/** 展开路径开头的 `~`（`~`、`~/x`、`~\x`）。 */
function expandHome(input, home = homedir()) {
  const value = String(input ?? '').trim()
  if (value === '~') return home
  if (value.startsWith('~/') || value.startsWith('~\\')) return join(home, value.slice(2))
  return value
}

/**
 * 默认保险库目录（v0.3.25 起）：与盘符 / DSH_HOME 位置无关的每用户数据目录。
 *   win32  : %LOCALAPPDATA%\dsh-memory-hub\vault（缺省 %USERPROFILE%\AppData\Local）
 *   darwin : ~/Library/Application Support/dsh-memory-hub/vault
 *   linux  : $XDG_DATA_HOME/dsh-memory-hub/vault（缺省 ~/.local/share）
 * 个别机器的偏好（例如想放到另一块盘）用 config.backup.dir 显式指定，不写进默认值。
 */
export function defaultVaultDir(options = {}) {
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const home = options.homedir ?? homedir()
  const P = platform === 'win32' ? win32 : posix
  const readEnv = (name) => {
    const v = env[name]
    return typeof v === 'string' && v.trim() !== '' ? expandHome(v, home) : ''
  }
  if (platform === 'win32') {
    const local = readEnv('LOCALAPPDATA') || P.join(home, 'AppData', 'Local')
    return P.join(local, 'dsh-memory-hub', 'vault')
  }
  if (platform === 'darwin') return P.join(home, 'Library', 'Application Support', 'dsh-memory-hub', 'vault')
  const data = readEnv('XDG_DATA_HOME')
  const xdg = data !== '' && P.isAbsolute(data) ? data : P.join(home, '.local', 'share')
  return P.join(xdg, 'dsh-memory-hub', 'vault')
}

/**
 * 保险库目录：显式配置（插件 config.backup.dir / 环境变量 DSH_MEMORY_HUB_VAULT_DIR）优先，支持 `~`；
 * 否则用 defaultVaultDir()。返回绝对路径；相对路径由 validateVaultDir 拒绝（不悄悄落到 cwd）。
 */
export function resolveVaultDir(configured, options = {}) {
  const env = options.env ?? process.env
  const explicit = typeof configured === 'string' ? configured.trim() : ''
  const fromEnv = typeof env.DSH_MEMORY_HUB_VAULT_DIR === 'string' ? env.DSH_MEMORY_HUB_VAULT_DIR.trim() : ''
  const raw = explicit !== '' ? explicit : fromEnv
  if (raw !== '') return resolve(expandHome(raw, options.homedir))
  return defaultVaultDir({ platform: options.platform, env, homedir: options.homedir })
}

/** 保险库目录来源：config（profile backup.dir）→ env（DSH_MEMORY_HUB_VAULT_DIR）→ default。 */
export function vaultDirSource(configured, options = {}) {
  if (typeof configured === 'string' && configured.trim() !== '') return 'config'
  const env = options.env ?? process.env
  if (typeof env.DSH_MEMORY_HUB_VAULT_DIR === 'string' && env.DSH_MEMORY_HUB_VAULT_DIR.trim() !== '') return 'env'
  return 'default'
}

/**
 * v0.3.27：桌面端 Electron userData 目录。默认 = 平台 AppData 下的 `@deepseek-ai/dsh-desktop`
 * （该路径可能是指向别的盘的 Junction，readdir 会穿过它）；
 * 可用 config.backup.userDataDir 或环境变量 DSH_DESKTOP_USER_DATA_DIR 覆盖，支持 `~`。
 */
export function resolveUserDataDir(configured, options = {}) {
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const home = options.homedir ?? homedir()
  const P = platform === 'win32' ? win32 : posix
  const explicit = typeof configured === 'string' ? configured.trim() : ''
  const fromEnv = typeof env.DSH_DESKTOP_USER_DATA_DIR === 'string' ? env.DSH_DESKTOP_USER_DATA_DIR.trim() : ''
  const raw = explicit !== '' ? explicit : fromEnv
  if (raw !== '') {
    const expanded = raw === '~' ? home : raw.startsWith('~/') || raw.startsWith('~\\') ? P.join(home, raw.slice(2)) : raw
    return P.resolve(expanded)
  }
  if (platform === 'win32') {
    const appData = typeof env.APPDATA === 'string' && env.APPDATA.trim() !== '' ? env.APPDATA.trim() : P.join(home, 'AppData', 'Roaming')
    return P.join(appData, '@deepseek-ai', 'dsh-desktop')
  }
  if (platform === 'darwin') return P.join(home, 'Library', 'Application Support', '@deepseek-ai', 'dsh-desktop')
  const configHome = typeof env.XDG_CONFIG_HOME === 'string' && P.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : P.join(home, '.config')
  return P.join(configHome, '@deepseek-ai', 'dsh-desktop')
}

// 桌面端 userData 里只备份小型的非可重建状态；Chromium 的可重建缓存/着色器目录按名字跳过。
const USER_DATA_SKIP_DIR_RE = /^(?:Cache|Code Cache|GPUCache|GPUPersistentCache|GrShaderCache|ShaderCache|DawnGraphiteCache|DawnWebGPUCache|Shared Dictionary)(?:\..*)?$/
function userDataSkipDir(rel) {
  return rel.split('/').some((segment) => USER_DATA_SKIP_DIR_RE.test(segment))
}
function userDataSkipFile(rel) {
  const name = rel.split('/').pop() || ''
  return (
    rel === 'Network/Cookies' ||
    name === 'Local State' ||
    name === 'lockfile' ||
    name === 'LOCK' ||
    name.endsWith('-journal') ||
    name === 'SingletonLock' ||
    name === 'SingletonCookie' ||
    name === 'SingletonSocket'
  )
}

function sameOrInside(parent, child) {
  let rel
  try {
    rel = relative(resolve(parent), resolve(child))
  } catch {
    return false
  }
  if (process.platform === 'win32') rel = rel.toLowerCase()
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/**
 * 校验保险库目录（纯路径规则，不碰磁盘）：拒绝相对路径、盘符根，
 * 以及位于记忆库 / 笔记库 / DSH_HOME 内部（或就是它们）的目录——否则快照会把保险库自身包进去。
 */
const realOrResolved = (p) => { try { return realpathSync(p) } catch { return resolve(p) } }

export function validateVaultDir(dir, options = {}) {
  if (typeof dir !== 'string' || dir.trim() === '') return { ok: false, error: '保险库目录为空' }
  if (!isAbsolute(dir)) return { ok: false, error: '保险库目录必须是绝对路径（可用 ~ 开头）' }
  const resolvedDir = resolve(dir)
  const root = parse(resolvedDir).root
  if (root !== '' && resolvedDir === root) return { ok: false, error: '不能直接使用磁盘根目录，请指定一个子目录' }
  for (const [label, key] of [['记忆库', 'memoryDir'], ['笔记库', 'notesDir'], ['DSH_HOME', 'dshHome'], ['桌面端 userData', 'userDataDir']]) {
    const src = options[key]
    if (typeof src !== 'string' || src === '') continue
    if (sameOrInside(realOrResolved(src), realOrResolved(resolvedDir))) return { ok: false, error: `保险库目录不能是${label}目录或位于其内部：${src}` }
  }
  return { ok: true }
}

/** 建目录并做一次「写文件再删除」探针，确认当前用户确实能写。 */
export function probeVaultDirWritable(dir) {
  try {
    mkdirSync(dir, { recursive: true })
    const probe = join(dir, `.write-probe-${process.pid}-${randomBytes(4).toString('hex')}`)
    writeFileSync(probe, 'ok')
    try {
      rmSync(probe, { force: true })
    } catch {}
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

/** 列出目录下所有普通文件的相对 POSIX 路径；跳过符号链接与根级注入审计流水。目录不存在 → []。 */
export function listFilesRecursive(root, { keepVolatile = false, skipDir, skipFile } = {}) {
  const out = []
  const walk = (dir, rel) => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue
      const relPath = rel === '' ? entry.name : `${rel}/${entry.name}`
      if (entry.isDirectory()) {
        if (typeof skipDir === 'function' && skipDir(relPath)) continue
        walk(join(dir, entry.name), relPath)
      } else if (entry.isFile()) {
        if (!keepVolatile && rel === '' && VOLATILE_ROOT_FILES.has(entry.name)) continue
        if (typeof skipFile === 'function' && skipFile(relPath)) continue
        out.push(relPath)
      }
    }
  }
  walk(root, '')
  return out
}

/** memoryDir 里是否存在任何 .md 文件（含 .history 与各作用域桶）。 */
function memoryHasMarkdown(root) {
  const stack = [root]
  while (stack.length > 0) {
    const dir = stack.pop()
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) stack.push(join(dir, entry.name))
      else if (entry.isFile() && /\.md$/i.test(entry.name)) return true
    }
  }
  return false
}

function brief(manifest) {
  return {
    id: manifest.id,
    createdAt: manifest.createdAt,
    createdAtMs: manifest.createdAtMs,
    reason: manifest.reason,
    totalFiles: manifest.totalFiles,
    totalBytes: manifest.totalBytes,
    complete: manifest.complete !== false,
  }
}

/**
 * 创建保险库句柄（不注册路由/定时器，便于单测）。
 * @param {{memoryDir:string, notesDir?:string, dshHome?:string, vaultDir:string, pluginVersion?:string, hubSettings?:object, logger?:object}} options
 */
/** v0.4.0 时间分档保留：最近 keep 份 + hourlyHours 内每小时最新一份 + dailyDays 内每天最新一份 + 最近一份 pre-restore；缺省时间窗 6h/3d 与 hub-settings 内置默认一致。 */
export function snapshotsToPrune(list, keep, nowMs, options = {}) {
  if (list.length <= keep) return []
  const HOUR = 3600000
  const DAY = 86400000
  const hourlyHours = Number.isFinite(Number(options.hourlyHours)) && Number(options.hourlyHours) >= 0 ? Math.floor(Number(options.hourlyHours)) : 6
  const dailyDays = Number.isFinite(Number(options.dailyDays)) && Number(options.dailyDays) >= 0 ? Math.floor(Number(options.dailyDays)) : 3
  const protectedIds = new Set([list[list.length - 1].id])
  const hourSeen = new Set()
  const daySeen = new Set()
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const m = list[i]
    const ts = Number.isFinite(m.createdAtMs) ? m.createdAtMs : Date.parse(m.createdAt || '')
    if (!Number.isFinite(ts)) continue
    const age = nowMs - ts
    if (hourlyHours > 0 && age <= hourlyHours * HOUR) { const b = Math.floor(ts / HOUR); if (!hourSeen.has(b)) { hourSeen.add(b); protectedIds.add(m.id) } }
    if (dailyDays > 0 && age <= dailyDays * DAY) { const b = Math.floor(ts / DAY); if (!daySeen.has(b)) { daySeen.add(b); protectedIds.add(m.id) } }
  }
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (list[i].reason === 'pre-restore') { protectedIds.add(list[i].id); break }
  }
  const target = Math.max(keep, protectedIds.size)
  if (list.length <= target) return []
  const out = []
  let remaining = list.length
  for (const m of list) {
    if (remaining <= target) break
    if (protectedIds.has(m.id)) continue
    out.push(m)
    remaining -= 1
  }
  return out
}

export function createVault(options = {}) {
  const memoryDir = resolve(options.memoryDir)
  const notesDir = typeof options.notesDir === 'string' && options.notesDir !== '' ? resolve(options.notesDir) : ''
  const dshHome = typeof options.dshHome === 'string' && options.dshHome !== '' ? resolve(options.dshHome) : ''
  const userDataDir = typeof options.userDataDir === 'string' && options.userDataDir.trim() !== '' ? resolve(options.userDataDir) : ''
  const skillsDir = dshHome !== '' ? join(dshHome, 'skills') : ''
  const vaultDir = resolveVaultDir(options.vaultDir, { dshHome, env: options.env, platform: options.platform, homedir: options.homedir })
  const dirSource = vaultDirSource(options.vaultDir, { env: options.env })
  const configuredDir = typeof options.vaultDir === 'string' ? options.vaultDir.trim() : ''
  const pluginVersion = options.pluginVersion ?? '0.0.0'
  // v0.4.0: 默认只备份 core（memory/notes/instructions）；v2.3.0 起 skills 也属于 core；系统态数据集要显式 full=true。
  const full = options.full !== false
  const hubSettings = options.hubSettings
  const logger = options.logger
  const snapshotsDir = join(vaultDir, 'snapshots')
  const state = {
    dirWritable: null,
    dirError: null,
    lastError: null,
    lastRestoredAt: null,
    lastSnapshotAtMs: 0,
    lastSuccessAtMs: 0,
    lastSnapshotId: null,
    lastComplete: null,
    lastSkipped: [],
  }

  const settingsValues = () =>
    hubSettings && typeof hubSettings.values === 'function' ? hubSettings.values() : {}

  // 数据集定义。instructions 用「逻辑名 → 当前绝对路径」的映射，恢复时按当前环境重新定位。
  const datasets = [{ id: 'memory', kind: 'dir', root: memoryDir }]
  if (notesDir !== '' && notesDir !== memoryDir) datasets.push({ id: 'notes', kind: 'dir', root: notesDir })
  if (dshHome !== '') {
    const agentsHome =
      typeof process.env.DSH_AGENTS_HOME === 'string' && process.env.DSH_AGENTS_HOME !== ''
        ? resolve(process.env.DSH_AGENTS_HOME)
        : join(homedir(), '.agents')
    datasets.push({
      id: 'instructions',
      kind: 'files',
      items: [
        { rel: 'dsh-home-AGENTS.md', path: join(dshHome, 'AGENTS.md') },
        { rel: 'agents-home-AGENTS.md', path: join(agentsHome, 'AGENTS.md') },
      ],
    })
    // v2.3.0：用户自建 skill 层（$DSH_HOME/skills）与记忆/笔记同等重要，纳入 core（full=false 也备份）。
    // 目录不存在时 listFilesRecursive 返回空，不影响没有 skill 的安装。
    if (skillsDir !== '') datasets.push({ id: 'skills', kind: 'dir', root: skillsDir })

    // v0.4.0：系统态数据集默认不备份，只有 backup.full=true 才加入。
    if (full) {
    // 全量 DSH_HOME 覆盖（v0.3.21）：会话、状态、附件、profile 配置等。
    datasets.push({ id: 'sessions', kind: 'dir', root: join(dshHome, 'sessions') })
    datasets.push({ id: 'storages', kind: 'dir', root: join(dshHome, 'storages'), skipFile: (rel) => /^session-search\.db(?:-wal|-shm)?$/.test(rel) })
    datasets.push({ id: 'attachments', kind: 'dir', root: join(dshHome, 'attachments') })
    datasets.push({
      id: 'profiles',
      kind: 'dir',
      root: join(dshHome, 'profiles'),
      skipDir: (rel) => rel === 'node_modules' || rel.endsWith('/node_modules'),
      // 2026-12-31：cordis.patch.yml 是 profile 的插件配置本体（插件启用、notes.rootDir、backup 设置等），
      // 此前被 skipFile 排除会导致「整机/整个 DSH_HOME 被删后恢复」缺配置、变了样。不再排除。
    })
    // home-extra：dshHome 下其余内容（顶层凭据/设置、data 下的插件配置等）。已单独覆盖的目录、
    // cache、plugins（空/占位）、任意 node_modules 与可重建内容（*.log、data 下的 bin/、cache.db）跳过。
    const coveredTop = new Set(['sessions', 'storages', 'attachments', 'profiles', 'cache', 'plugins', 'skills'])
    try {
      const relMemory = relative(dshHome, memoryDir)
      if (relMemory !== '' && !relMemory.startsWith('..') && !isAbsolute(relMemory)) {
        coveredTop.add(relMemory.split(sep)[0])
      }
    } catch {}
    datasets.push({
      id: 'home-extra',
      kind: 'dir',
      root: dshHome,
      skipDir: (rel) => {
        const top = rel.split('/')[0]
        if (coveredTop.has(top)) return true
        if (top === 'data' && rel.split('/').includes('bin')) return true
        if (rel === 'dsh-market/catalog-served') return true
        return false
      },
      skipFile: (rel) => {
        const top = rel.split('/')[0]
        if (rel === 'AGENTS.md') return true
        // 2026-12-31：凭据类（.credentials.yaml / video-settings-token / openai-gateway/api-key）不再排除——
        // 用户要求「整个被删也能尽量恢复原样」，并明确接受保险库/私有仓保存明文凭据。
        if (/\.log$/i.test(rel)) return true
        if (top === 'data' && rel.endsWith('/cache.db')) return true
        return false
      },
    })
    }
  }
  // 桌面端 Electron userData（v0.3.27）：只收小型状态文件（设置/Cookies/Local Storage/plugin-operations 等），
  // 不监听（缓存写入频繁）；靠启动/定时/退出/手动快照带上它的变化。
  if (full && userDataDir !== '') {
    datasets.push({ id: 'desktop-userdata', kind: 'dir', root: userDataDir, skipDir: userDataSkipDir, skipFile: userDataSkipFile, optional: true })
  }

  // 2026-12-31：用户目标改为「agent 整个被意外删除后尽量恢复原样」。
  // full 模式额外纳入 DSH_HOME 之外的凭据与启动项：~/.ssh、~/.oci、Windows Startup 文件夹。
  // 注意：root 必须无条件注册（即使目录当前不存在），否则被删后 datasets 里就找不到同 id 的数据集，恢复会 skip。
  if (full) {
    const homeSsh = join(homedir(), '.ssh')
    const homeOci = join(homedir(), '.oci')
    datasets.push({ id: 'home-ssh', kind: 'dir', root: homeSsh, optional: true })
    datasets.push({ id: 'home-oci', kind: 'dir', root: homeOci, optional: true })
    if (process.platform === 'win32' && process.env.APPDATA) {
      const startupDir = join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup')
      datasets.push({ id: 'windows-startup', kind: 'dir', root: startupDir, optional: true })
    }
  }

  function listSnapshots() {
    let names = []
    try {
      names = readdirSync(snapshotsDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
        .map((entry) => entry.name)
        .sort()
    } catch {
      return []
    }
    const out = []
    for (const id of names) {
      try {
        const manifest = JSON.parse(readFileSync(join(snapshotsDir, id, 'manifest.json'), 'utf8'))
        if (manifest && manifest.schema === VAULT_SCHEMA && manifest.id === id) out.push(manifest)
      } catch {}
    }
    return out.sort((a, b) => a.createdAtMs - b.createdAtMs)
  }

  function datasetHasContent(ds) {
    if (ds.kind === 'dir') return listFilesRecursive(ds.root, { skipDir: ds.skipDir, skipFile: ds.skipFile }).length > 0
    return ds.items.some((item) => existsSync(item.path))
  }

  function dataPathOf(snapshotId, dataset, relPath) {
    return join(snapshotsDir, snapshotId, 'data', dataset, ...relPath.split('/'))
  }

  function makeId(nowMs, reason) {
    const stamp = new Date(nowMs).toISOString().replace(/[-:.]/g, '')
    const tag = String(reason).replace(/[^a-z0-9-]/gi, '').slice(0, 24) || 'snapshot'
    let id = `${stamp}-${tag}`
    for (let n = 2; existsSync(join(snapshotsDir, id)); n += 1) id = `${stamp}-${tag}-${n}`
    return id
  }

  /**
   * 拍一份快照。内容与最近一份完全一致时不重复写（除非 force）。
   * @returns {{created:boolean, snapshot:ReturnType<typeof brief>, snapshots:number}}
   */
  function takeSnapshot(reason = 'manual', force = false) {
    try {
      if (state.dirError) throw new Error(state.dirError)
      const before = listSnapshots()
      const latest = before.length > 0 ? before[before.length - 1] : null
      const previousIndex = new Map()
      if (latest) {
        for (const file of latest.files ?? []) previousIndex.set(`${file.dataset}\0${file.path}`, file)
      }

      const records = []
      const datasetInfo = []
      const skipped = []
      // optional 数据集（桌面端 userData）里被运行时锁住的文件（如运行中 Chromium 的 Cookies）只记入
      // optionalSkippedFiles，不让整份快照变成 complete=false——否则每一份新快照都会校验失败。
      const optionalSkipped = []
      for (const ds of datasets) {
        const rels =
          ds.kind === 'dir'
            ? listFilesRecursive(ds.root, { skipDir: ds.skipDir, skipFile: ds.skipFile })
            : ds.items.filter((item) => {
                try {
                  return statSync(item.path).isFile()
                } catch {
                  return false
                }
              }).map((item) => item.rel)
        let bytes = 0
        let readCount = 0
        for (const rel of rels) {
          const source =
            ds.kind === 'dir' ? join(ds.root, ...rel.split('/')) : ds.items.find((item) => item.rel === rel).path
          const read = readFileStable(source)
          if (!read.ok) {
            if (ds.optional) {
              optionalSkipped.push({
                dataset: ds.id,
                path: rel,
                error: String((read.error && (read.error.code || read.error.message)) || read.error),
              })
              continue
            }
            // 单个文件持续读失败不能阻断整份快照；但必须如实记录，
            // 标记 complete=false 让状态接口可见，恢复校验时会拒绝这份快照。
            skipped.push({
              dataset: ds.id,
              path: rel,
              error: String((read.error && (read.error.code || read.error.message)) || read.error),
            })
            continue
          }
          const data = read.data
          bytes += data.length
          readCount += 1
          records.push({ dataset: ds.id, path: rel, sha256: sha256(data), size: data.length, data })
        }
        datasetInfo.push({
          id: ds.id,
          kind: ds.kind,
          source: ds.kind === 'dir' ? ds.root : undefined,
          fileCount: readCount,
          bytes,
        })
      }

      const contentHash = sha256(records.map((r) => `${r.dataset}\0${r.path}\0${r.sha256}`).join('\n'))
      const complete = skipped.length === 0
      state.lastComplete = complete
      state.lastSkipped = skipped.slice(0, 50)
      state.lastOptionalSkipped = optionalSkipped.slice(0, 50)
      if (skipped.length > 0) {
        state.lastError = `快照不完整：${skipped.length} 个文件读取失败（${skipped.slice(0, 3).map((f) => `${f.dataset}:${f.path}`).join('、')}${skipped.length > 3 ? ' 等' : ''}）`
      }
      if (!force && latest && latest.contentHash === contentHash && complete && latest.complete !== false) {
        state.lastError = null
        state.lastSuccessAtMs = latest.createdAtMs ?? state.lastSuccessAtMs
        state.lastSnapshotId = latest.id
        return { created: false, snapshot: brief(latest), snapshots: before.length, skipped: 0 }
      }

      const now = Date.now()
      const id = makeId(now, reason)
      const staging = join(snapshotsDir, `.staging-${id}-${randomBytes(4).toString('hex')}`)
      mkdirSync(staging, { recursive: true })
      let hardlinked = 0
      try {
        for (const record of records) {
          const out = join(staging, 'data', record.dataset, ...record.path.split('/'))
          mkdirSync(dirname(out), { recursive: true })
          let linked = false
          if (latest) {
            const prev = previousIndex.get(`${record.dataset}\0${record.path}`)
            if (prev && prev.sha256 === record.sha256 && prev.size === record.size) {
              try {
                linkSync(dataPathOf(latest.id, prev.dataset, prev.path), out)
                linked = true
                hardlinked += 1
              } catch {}
            }
          }
          if (!linked) writeFileSync(out, record.data)
        }
        const manifest = {
          schema: VAULT_SCHEMA,
          id,
          createdAt: new Date(now).toISOString(),
          createdAtMs: now,
          reason,
          pluginVersion,
          memoryDir,
          notesDir,
          contentHash,
          complete,
          skippedFiles: skipped,
          optionalSkippedFiles: optionalSkipped,
          totalFiles: records.length,
          totalBytes: records.reduce((sum, r) => sum + r.size, 0),
          datasets: datasetInfo,
          files: records.map(({ dataset, path, sha256: hash, size }) => ({ dataset, path, sha256: hash, size })),
        }
        writeFileSync(join(staging, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
        renameSync(staging, join(snapshotsDir, id))
      } catch (error) {
        rmSync(staging, { recursive: true, force: true })
        throw error
      }

      // v0.4.0: 保留策略不再是「只留 keep 份」——keep 是最新若干份，另有小时/天代表与 pre-restore 保护。
      const keepRaw = Number(settingsValues().backupKeep)
      const keep = Number.isFinite(keepRaw) && keepRaw >= 1 ? Math.min(200, Math.floor(keepRaw)) : 10
      const after = listSnapshots()
      const pruned = snapshotsToPrune(after, keep, now, { hourlyHours: settingsValues().backupHourlyHours, dailyDays: settingsValues().backupDailyDays })
      for (const old of pruned) rmSync(join(snapshotsDir, old.id), { recursive: true, force: true })
      state.lastSnapshotAtMs = now
      if (complete) state.lastSuccessAtMs = now
      state.lastSnapshotId = id
      if (skipped.length === 0) state.lastError = null
      return {
        created: true,
        snapshot: brief(after[after.length - 1]),
        snapshots: after.length - pruned.length,
        skipped: skipped.length,
        hardlinked,
      }
    } catch (error) {
      state.lastError = error instanceof Error ? error.message : String(error)
      state.lastComplete = false
      throw error
    }
  }

  /** 校验一份已加载 manifest 的快照：逐文件重算 sha256，再复算 contentHash。 */
  function verifyTarget(target) {
    const problems = []
    let checked = 0
    for (const file of target.files) {
      let data
      try {
        data = readFileSync(dataPathOf(target.id, file.dataset, file.path))
      } catch {
        problems.push({ dataset: file.dataset, path: file.path, error: 'missing' })
        continue
      }
      checked += 1
      if (sha256(data) !== file.sha256) problems.push({ dataset: file.dataset, path: file.path, error: 'sha256-mismatch' })
    }
    if (target.complete === false) {
      problems.push({ dataset: '*', path: '*', error: 'snapshot-incomplete' })
    }
    const contentHashOk = sha256(target.files.map((f) => `${f.dataset}\0${f.path}\0${f.sha256}`).join('\n')) === target.contentHash
    return {
      ok: problems.length === 0 && contentHashOk,
      snapshotId: target.id,
      checked,
      total: target.files.length,
      contentHashOk,
      complete: target.complete !== false,
      problems: problems.slice(0, 20),
    }
  }

  /** 校验快照：逐文件重算 sha256，再复算 contentHash。 */
  function verify(id) {
    try {
      const list = listSnapshots()
      const target = id !== undefined ? list.find((m) => m.id === id) : list[list.length - 1]
      if (!target) return { ok: false, error: '没有可校验的快照', snapshotId: null, checked: 0, total: 0, problems: [] }
      return verifyTarget(target)
    } catch (error) {
      state.lastError = error instanceof Error ? error.message : String(error)
      throw error
    }
  }

  /**
   * 从快照恢复文件到当前的数据目录。
   * auto=true：memory 总是恢复；其他 core（notes/skills）仅在目录为空/缺失时恢复；instructions 只补缺失的文件。
   * auto=false：全部数据集按快照覆盖写回（快照里没有的现有文件保留不删），恢复前先给当前状态拍 pre-restore 快照。
   */
  function restore(id, { auto = false, scope = 'all' } = {}) {
    try {
      const list = listSnapshots()
      const target = id !== undefined ? list.find((m) => m.id === id) : list[list.length - 1]
      if (!target) throw new Error('没有可恢复的快照')
      // 恢复前必须校验通过；损坏、缺文件或被截断的快照不能覆盖现有数据。
      const checked = verifyTarget(target)
      if (!checked.ok) {
        const why = checked.problems.map((p) => `${p.dataset}:${p.path} ${p.error}`).slice(0, 3).join('; ')
        throw new Error(`快照 ${target.id} 校验未通过，拒绝恢复${why ? '：' + why : ''}`)
      }

      let preRestoreSnapshotId = null
      if (!auto && datasets.some((ds) => datasetHasContent(ds))) {
        try {
          const pre = takeSnapshot('pre-restore')
          if (pre.created) preRestoreSnapshotId = pre.snapshot.id
        } catch {}
      }

      const present = new Map(datasets.map((ds) => [ds.id, datasetHasContent(ds)]))
      let restored = 0
      let skipped = 0
      const SYSTEM_DATASETS = new Set(['sessions', 'storages', 'attachments', 'profiles', 'home-extra', 'desktop-userdata', 'home-ssh', 'home-oci', 'windows-startup'])
      for (const file of target.files) {
        const ds = datasets.find((d) => d.id === file.dataset)
        if (!ds) {
          skipped += 1
          continue
        }
        // v0.4.5: 手动恢复默认只动 core（memory/notes/instructions；v2.3.0 起含 skills）；系统态要显式 scope='all'。
        if (!auto && scope !== 'all' && SYSTEM_DATASETS.has(ds.id)) {
          skipped += 1
          continue
        }
        let dest
        if (ds.kind === 'dir') dest = join(ds.root, ...file.path.split('/'))
        else {
          const item = ds.items.find((i) => i.rel === file.path)
          if (!item) {
            skipped += 1
            continue
          }
          dest = item.path
        }
        if (auto && ds.id !== 'memory') {
          if (ds.kind === 'dir' && present.get(ds.id)) {
            skipped += 1
            continue
          }
          if (ds.kind === 'files' && existsSync(dest)) {
            skipped += 1
            continue
          }
        }
        const buffer = readFileSync(dataPathOf(target.id, file.dataset, file.path))
        mkdirSync(dirname(dest), { recursive: true })
        const tmp = `${dest}.vault-restore-${process.pid}-${randomBytes(4).toString('hex')}`
        writeFileSync(tmp, buffer)
        renameSync(tmp, dest)
        restored += 1
      }

      if (!existsSync(markerPath())) writeMarker()
      if (auto) state.lastRestoredAt = new Date().toISOString()
      state.lastError = null
      return { restored, skipped, snapshotId: target.id, preRestoreSnapshotId, auto, scope: auto ? 'auto' : (scope === 'all' ? 'all' : 'core') }
    } catch (error) {
      state.lastError = error instanceof Error ? error.message : String(error)
      throw error
    }
  }

  function markerPath() {
    return join(memoryDir, VAULT_MARKER_FILENAME)
  }

  function writeMarker() {
    mkdirSync(memoryDir, { recursive: true })
    if (!existsSync(markerPath())) {
      writeFileSync(markerPath(), `${JSON.stringify({ schema: VAULT_SCHEMA, installedAt: new Date().toISOString() })}\n`, 'utf8')
    }
  }

  /** 启动检查：判断是否为「曾被清空」→ 自动恢复 → 写标记 → 拍 startup 快照。 */
  function init() {
    try {
      mkdirSync(memoryDir, { recursive: true })
      const dirCheck = validateVaultDir(vaultDir, { memoryDir, notesDir, dshHome, userDataDir })
      if (!dirCheck.ok) {
        state.dirWritable = false
        state.dirError = dirCheck.error
        state.lastError = dirCheck.error
        if (logger && typeof logger.warn === 'function') logger.warn('[dsh-memory-hub-local] 数据保险库不可用：' + dirCheck.error)
        if (!existsSync(markerPath())) writeMarker()
        return
      }
      const probe = probeVaultDirWritable(vaultDir)
      state.dirWritable = probe.ok
      if (!probe.ok) {
        state.dirError = `保险库目录不可写：${vaultDir}（${probe.error}）`
        state.lastError = state.dirError
        if (logger && typeof logger.warn === 'function') logger.warn('[dsh-memory-hub-local] ' + state.dirError)
        if (!existsSync(markerPath())) writeMarker()
        return
      }
      state.dirError = null
      const values = settingsValues()
      const autoEnabled = values.backupEnabled !== false
      if (autoEnabled && !existsSync(markerPath()) && !memoryHasMarkdown(memoryDir)) {
        // 优先同路径快照；找不到时退回任意最新快照——DSH_HOME 换过盘符/路径后，旧快照里的
        // memoryDir 是旧路径，不能因此拒绝自动恢复。
        const all = listSnapshots()
        const same = all.filter((m) => samePath(m.memoryDir, memoryDir))
        const candidates = same.length > 0 ? same : all
        let restored = false
        for (let i = candidates.length - 1; i >= 0; i -= 1) {
          try {
            if (!verifyTarget(candidates[i]).ok) continue
            restore(candidates[i].id, { auto: true })
            restored = true
            break
          } catch (error) {
            state.lastError = error instanceof Error ? error.message : String(error)
          }
        }
        if (!restored && candidates.length > 0) {
          state.lastError = state.lastError || '自动恢复失败：所有快照都未通过校验'
        }
      }
      if (!existsSync(markerPath())) writeMarker()
      if (autoEnabled) takeSnapshot('startup')
    } catch (error) {
      state.lastError = error instanceof Error ? error.message : String(error)
      if (logger && typeof logger.warn === 'function') {
        logger.warn('[dsh-memory-hub-local] 数据保险库初始化失败（不影响其他模块）：', error)
      }
    }
  }

  function status() {
    const values = settingsValues()
    const list = listSnapshots()
    return {
      dir: vaultDir,
      dirSource,
      configuredDir,
      writable: state.dirWritable,
      dirError: state.dirError,
      memoryDir,
      notesDir: notesDir || null,
      skillsDir: skillsDir || null,
      userDataDir: userDataDir || null,
      enabled: values.backupEnabled !== false,
      keep: Number.isFinite(Number(values.backupKeep)) ? Number(values.backupKeep) : 10,
      intervalMinutes: Number.isFinite(Number(values.backupIntervalMinutes)) ? Number(values.backupIntervalMinutes) : 30,
      snapshots: list.slice().reverse().map(brief),
      latest: list.length > 0 ? brief(list[list.length - 1]) : null,
      lastError: state.lastError,
      lastRestoredAt: state.lastRestoredAt,
      lastSuccessAtMs: state.lastSuccessAtMs || null,
      lastSnapshotId: state.lastSnapshotId,
      lastComplete: state.lastComplete,
      lastSkipped: state.lastSkipped,
      lastOptionalSkipped: state.lastOptionalSkipped || [],
    }
  }

  return {
    dir: vaultDir,
    dshHome,
    userDataDir,
    memoryDir,
    notesDir: notesDir || null,
    skillsDir: skillsDir || null,
    init,
    takeSnapshot,
    verify,
    restore,
    status,
    lastSnapshotAtMs: () => state.lastSnapshotAtMs,
    state,
  }
}

function makeHandler(vault, ctx) {
  return (req, res) => {
    void (async () => {
      try {
        if (!isLoopbackRequest(req)) return writeJson(res, 403, { ok: false, error: 'loopback only' })
        if (req.method === 'GET') return writeJson(res, 200, { ok: true, ...vault.status() })
        if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method not allowed' })
        const parsed = await readJsonBody(req)
        if (!parsed.ok) return writeJson(res, 400, { ok: false, error: parsed.error })
        const body = parsed.body && typeof parsed.body === 'object' ? parsed.body : {}
        const action = body.action
        if (action === 'snapshot') return writeJson(res, 200, { ok: true, result: vault.takeSnapshot('manual') })
        if (action === 'verify') {
          return writeJson(res, 200, { ok: true, result: vault.verify(typeof body.id === 'string' ? body.id : undefined) })
        }
        if (action === 'restore') {
          return writeJson(res, 200, {
            ok: true,
            result: vault.restore(typeof body.id === 'string' ? body.id : undefined, { auto: false, scope: body.scope === 'all' ? 'all' : 'core' }),
          })
        }
        if (action === 'set-dir') {
          const editor = typeof ctx?.get === 'function' ? ctx.get('configEditor') : undefined
          const entry = ctx?.fiber?.entry
          if (editor === undefined || typeof editor.edit !== 'function' || entry === undefined) {
            return writeJson(res, 400, { ok: false, error: '当前 profile 不支持保存插件配置' })
          }
          const raw = typeof body.dir === 'string' ? body.dir.trim() : ''
          if (raw !== '') {
            const home = homedir()
            const expanded = raw === '~' ? home : raw.startsWith('~/') || raw.startsWith('~\\') ? join(home, raw.slice(2)) : raw
            if (!isAbsolute(expanded)) return writeJson(res, 400, { ok: false, error: '请填写绝对路径，或留空使用默认目录' })
            const target = resolve(expanded)
            const check = validateVaultDir(target, { memoryDir: vault.memoryDir, notesDir: vault.notesDir, dshHome: vault.dshHome, userDataDir: vault.userDataDir })
            if (!check.ok) return writeJson(res, 400, { ok: false, error: check.error })
            const probe = probeVaultDirWritable(target)
            if (!probe.ok) return writeJson(res, 400, { ok: false, error: `目录不可写：${target}（${probe.error}）` })
          }
          writeJson(res, 200, { ok: true, dir: raw, reloading: true })
          // 先答再存：写 profile 配置会让本插件重载，迟一步避免把响应截断（同 note-host 的 set-root）。
          setTimeout(() => {
            editor.edit(entry, (current) => {
              const nextConfig = { ...current, backup: { ...(current?.backup ?? {}) } }
              if (raw === '') delete nextConfig.backup.dir
              else nextConfig.backup.dir = raw
              return nextConfig
            }).catch((error) => {
              console.warn('[dsh-memory-hub-local] saving backup.dir failed:', error instanceof Error ? error.message : String(error))
            })
          }, 120)
          return
        }
        return writeJson(res, 400, { ok: false, error: `未知操作：${String(action)}` })
      } catch (error) {
        writeJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
      }
    })()
  }
}

/**
 * 挂载数据保险库：启动快照/自动恢复 + 监听变化 + 周期检查 + HTTP 路由。
 * @param {object} ctx
 * @param {{memoryDir:string, notesDir?:string, dshHome?:string, vaultDir?:string, pluginVersion?:string, hubSettings?:object, logger?:object, extraMinGapMs?:number}} config
 */
export function apply(ctx, config = {}) {
  const vault = createVault({
    memoryDir: config.memoryDir,
    notesDir: config.notesDir,
    dshHome: config.dshHome,
    userDataDir: config.userDataDir,
    vaultDir: config.vaultDir,
    pluginVersion: config.pluginVersion,
    full: config.full,
    hubSettings: config.hubSettings,
    logger: config.logger ?? ctx.logger,
  })
  const values = () => (config.hubSettings && typeof config.hubSettings.values === 'function' ? config.hubSettings.values() : {})

  vault.init()

  let stopped = false
  let debounce = null
  let externalTimer = null
  let externalDirty = false
  const extraMinGapMs = Number.isFinite(Number(config.extraMinGapMs))
    ? Math.max(0, Number(config.extraMinGapMs))
    : EXTRA_WATCH_MIN_GAP_MS

  // v0.4.6: 自动触发的快照在 Worker 中执行（同步读+哈希会阻塞主线程）。
  // 直接手动 takeSnapshot（startup/exit/HTTP 手动快照）仍走同步路径。
  let snapshotWorker = null
  let snapshotBusy = false
  let queuedSnapshotReason = null
  const finishAsyncSnapshot = (worker) => {
    if (snapshotWorker !== worker) return
    snapshotWorker = null
    snapshotBusy = false
    if (queuedSnapshotReason !== null && !stopped) {
      const next = queuedSnapshotReason
      queuedSnapshotReason = null
      runSnapshotInWorker(next)
    }
  }
  const runSnapshotInWorker = (reason) => {
    if (stopped) return
    if (snapshotBusy) { queuedSnapshotReason = reason; return }
    snapshotBusy = true
    const options = {
      memoryDir: vault.memoryDir,
      notesDir: vault.notesDir || '',
      dshHome: vault.dshHome || '',
      userDataDir: vault.userDataDir || '',
      vaultDir: vault.dir,
      pluginVersion: config.pluginVersion,
      full: config.full,
    }
    let worker
    try {
      worker = new Worker(new URL('./vault-snapshot-worker.js', import.meta.url), {
        workerData: { options, settings: { ...values() }, reason },
      })
    } catch (error) {
      snapshotBusy = false
      vault.state.lastError = error instanceof Error ? error.message : String(error)
      vault.state.lastComplete = false
      return
    }
    snapshotWorker = worker
    let settled = false
    worker.once('message', (msg) => {
      if (msg && msg.ok) {
        const r = msg.result || {}
        vault.state.lastSnapshotAtMs = Date.now()
        if (r.snapshot && typeof r.snapshot === 'object') {
          vault.state.lastSnapshotId = r.snapshot.id
          vault.state.lastComplete = r.snapshot.complete !== false
        }
        if (r.created) {
          vault.state.lastSuccessAtMs = r.snapshot && r.snapshot.createdAtMs ? r.snapshot.createdAtMs : Date.now()
          vault.state.lastError = null
          vault.state.lastSkipped = []
          vault.state.lastOptionalSkipped = []
        } else if (r.snapshot && r.snapshot.createdAtMs) {
          vault.state.lastSuccessAtMs = r.snapshot.createdAtMs
        }
      } else {
        vault.state.lastError = (msg && msg.error) || 'snapshot worker failed'
        vault.state.lastComplete = false
      }
      settled = true
      finishAsyncSnapshot(worker)
    })
    worker.once('error', (error) => {
      vault.state.lastError = error instanceof Error ? error.message : String(error)
      vault.state.lastComplete = false
      settled = true
      finishAsyncSnapshot(worker)
    })
    worker.once('exit', () => {
      if (!settled) {
        if (!stopped) {
          vault.state.lastError = vault.state.lastError || 'snapshot worker exited unexpectedly'
          vault.state.lastComplete = false
        }
        settled = true
        finishAsyncSnapshot(worker)
      }
    })
  }
  const triggerSnapshot = (reason) => {
    runSnapshotInWorker(reason)
    return null
  }

  const schedule = (reason) => {
    if (stopped) return
    if (values().backupEnabled === false) return
    if (debounce) clearTimeout(debounce)
    debounce = setTimeout(() => {
      debounce = null
      if (stopped) return
      triggerSnapshot(reason)
    }, CHANGE_DEBOUNCE_MS)
    if (typeof debounce.unref === 'function') debounce.unref()
  }

  // 会话等大目录的写入是常态：不重置已排定的计时器，最多每 extraMinGapMs 拍一份。
  const fireExternal = () => {
    externalTimer = null
    if (stopped || !externalDirty) return
    if (values().backupEnabled === false) return
    const wait = vault.lastSnapshotAtMs() + extraMinGapMs - Date.now()
    if (wait > 0) {
      externalTimer = setTimeout(fireExternal, wait)
      if (typeof externalTimer.unref === 'function') externalTimer.unref()
      return
    }
    externalDirty = false
    triggerSnapshot('change')
  }

  const markExternalDirty = () => {
    if (stopped) return
    if (values().backupEnabled === false) return
    externalDirty = true
    if (externalTimer) return
    const wait = Math.max(CHANGE_DEBOUNCE_MS, vault.lastSnapshotAtMs() + extraMinGapMs - Date.now())
    externalTimer = setTimeout(fireExternal, wait)
    if (typeof externalTimer.unref === 'function') externalTimer.unref()
  }

  const watchers = []
  const watchDir = (dir, recursive, external = false) => {
    try {
      const watcher = watch(dir, recursive ? { recursive: true } : {}, () => {
        if (external) markExternalDirty()
        else schedule('change')
      })
      if (typeof watcher.on === 'function') watcher.on('error', () => {})
      if (typeof watcher.unref === 'function') watcher.unref()
      watchers.push(watcher)
    } catch {}
  }
  watchDir(vault.memoryDir, true)
  if (vault.notesDir && existsSync(vault.notesDir)) watchDir(vault.notesDir, true)
  if (vault.skillsDir && existsSync(vault.skillsDir)) watchDir(vault.skillsDir, true)
  // v0.3.22：补会话/状态/附件/profile 变化的低频监听（不递归 profiles/node_modules）。
  if (typeof config.dshHome === 'string' && config.dshHome !== '') {
    for (const name of ['sessions', 'storages', 'attachments']) {
      const dir = join(config.dshHome, name)
      if (existsSync(dir)) watchDir(dir, true, true)
    }
    watchDir(config.dshHome, false, true)
    const profilesDir = join(config.dshHome, 'profiles')
    if (existsSync(profilesDir)) watchDir(profilesDir, false, true)
    const desktopProfile = join(profilesDir, 'desktop')
    if (existsSync(desktopProfile)) watchDir(desktopProfile, false, true)
  }

  const ticker = setInterval(() => {
    if (stopped) return
    const v = values()
    if (v.backupEnabled === false) return
    const minutes = Number(v.backupIntervalMinutes)
    const intervalMs = (Number.isFinite(minutes) && minutes >= 1 ? minutes : 30) * 60000
    if (Date.now() - vault.lastSnapshotAtMs() >= intervalMs) {
      triggerSnapshot('timer')
    }
  }, TICK_MS)
  if (typeof ticker.unref === 'function') ticker.unref()

  // 正常退出/关闭应用时补一份 exit 快照（takeSnapshot 全是同步 I/O，可在 exit 事件里跑）。
  const onExit = () => {
    if (stopped) return
    if (values().backupEnabled === false) return
    try {
      vault.takeSnapshot('exit')
    } catch {}
  }
  process.on('exit', onExit)

  ctx.effect(() => () => {
    stopped = true
    if (snapshotWorker) { try { snapshotWorker.terminate() } catch {} snapshotWorker = null }
    if (debounce) clearTimeout(debounce)
    if (externalTimer) clearTimeout(externalTimer)
    process.off('exit', onExit)
    clearInterval(ticker)
    for (const watcher of watchers) {
      try {
        watcher.close()
      } catch {}
    }
  }, 'dsh-memory-hub: vault watchers/timers')

  ctx.effect(
    () => ctx.webServer.register({ kind: 'exact', path: VAULT_API_PATH, handler: makeHandler(vault, ctx) }),
    'dsh-memory-hub: vault route',
  )
  return vault
}

export default apply
