// 校验对上游 vendor 文件的自有补丁锚点是否健在（上游升级后先跑这个）
// v2.0.0：宿主实现已移到 packages/<模块>/lib，锚点路径随之更新；共享设置/运行时在 packages/core/lib。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const root = join(here, '..')

const checks = [
  ['packages/auto-memory/lib/auto-memory-host.js', [
    'function memoryLimits()',
    'function memorySettingsOverrides()',
    'function requireHubSettings()',
    'import { AUTO_MEMORY_SETTING_KEYS, HUB_SETTING_FIELDS } from "dsh-memory-hub-core/hub-settings";',
    'from "dsh-memory-hub-core/recall-usage"',
    'get: () => hubSettings.values()[field]',
    'HUB_SETTING_FIELDS.autoSummarizeMaxTokens.default',
    'HUB_SETTING_FIELDS.enableUserScope.default',
    'async function archiveMemorySnapshot',
    'async function pruneOrphanSnapshots',
    '正文超过 ${limits.bodyChars} 字符',
    '写入或更新一条持久记忆',
    'snapshots: {',
    'before-handoff consolidation',
    'consolidateNow',
  ]],
  ['packages/notes/lib/note-host.js', [
    "import { withFileLock } from '@deepseek-ai/dsh-atomic-write'",
    "from 'dsh-memory-hub-core/http-guards'",
    "from 'dsh-memory-hub-core/recall-usage'",
    'return withFileLock(path, async () => {',
    'function assertRootReachable(root)',
    'expandHomePath',
  ]],
  ['index.js', [
    "mountModule('settings'",
    'acquireHubRuntime',
    'authoritativeDefaults: true',
    'embeddedInHub: true',
    'enableUserScope: memoryConfig.enableUserScope',
    'recallEnabled: recallConfig.enabled',
    "import * as autoMemory from 'dsh-memory-hub-auto-memory'",
  ]],
  ['packages/core/lib/runtime.js', [
    'export function acquireHubRuntime',
    'export function resolveMemoryRoot',
    'export function resolveNotesRoot',
    'return text.replace(/^~(?=$|[\\\\/])/, homedir())',
    "legacyFile: join(memoryRootDir, 'settings.json')",
    'HUB_MODULE_PACKAGES',
  ]],
  ['packages/core/lib/hub-settings.js', [
    'export function createHubSettings',
    'configure(defaults)',
    'export const HUB_SETTING_FIELDS',
    'AUTO_MEMORY_SETTING_KEYS',
  ]],
  ['client.js', [
    "const tabs = [\n\t\t\t[\"library\", \"libraryTab\"],\n\t\t\t[\"activity\", \"activityTab\"],\n\t\t\t[\"maintenance\", \"maintenanceTab\"],\n\t\t\t[\"settings\", \"settingsTitle\"]\n\t\t];",
    'renderHubPrefs ? renderHubPrefs() : null',
    "prefsTitle: '记忆中枢设置'",
    "prefsImportSources",
    'prefsEnableUserScope',
    'prefsRecallEnabled',
    'recallEnabled',
    'const [showSettings, setShowSettings] = useState(false)',
    "page.settings",
    'vaultDirSave',
    'vaultDirSourceDefault',
  ]],
]

// v1.0.0：上游源码树已 vendored，补丁的上游侧锚点直接检查 vendor 源（升级上游时先看这些）。
const sourceChecks = [
  ['vendor/dsh-auto-memory/src/store.ts', ['export function requireHubSettings()', 'memorySettingsOverrides', 'archiveMemorySnapshot', 'pruneOrphanSnapshots', 'AUTO_MEMORY_SETTING_KEYS']],
  ['vendor/dsh-auto-memory/src/tools.ts', ['recordRecallWrite', '正文超过 ${limits.bodyChars} 字符', 'snapshots']],
  ['vendor/dsh-auto-memory/src/memory-api.ts', ["sources[field] = Object.prototype.hasOwnProperty.call(overrides, field) ? 'override' : 'default'"]],
  ['vendor/dsh-auto-memory/src/client/MemoryPage.tsx', ['renderHubPrefs']],
  ['vendor/dsh-auto-memory/src/index.ts', ['onBeforeHandoff', 'before-handoff consolidation', 'consolidation.consolidateNow(agent)']],
  ['vendor/dsh-auto-memory/src/consolidate.ts', ['consolidateNow', 'runForAgent', "ctx.on('agent/disposed', ({ agent }) => { runForAgent(agent) })"]],
  ['vendor/dsh-note/client.js', ['showSettings', "page.settings", 'SettingsPanel']],
]

let failed = 0
for (const [file, needles] of [...checks, ...sourceChecks]) {
  let text
  try {
    text = readFileSync(join(root, file), 'utf8')
  } catch {
    console.error(`MISSING FILE: ${file}`)
    failed++
    continue
  }
  for (const needle of needles) {
    if (!text.includes(needle)) {
      console.error(`MISSING in ${file}: ${needle.slice(0, 70)}`)
      failed++
    }
  }
}
if (failed > 0) {
  console.error(`\nvendor patch check failed: ${failed} anchor(s) missing`)
  process.exitCode = 1
} else {
  console.log('all vendor patch anchors present')
}
