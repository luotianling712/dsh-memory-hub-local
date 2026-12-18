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
    'memory_consolidate',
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
    "mountSync('settings'",
    'export async function apply',
    'acquireHubRuntime',
    'authoritativeDefaults: true',
    'embeddedInHub: true',
    'legacyProfileRuntimeDefaults',
    '/api/memory-hub/status',
    'hubSettings.snapshot()',
    "import('dsh-memory-hub-auto-memory')",
    "import('dsh-memory-hub-vault')",
    "moduleLoading: 'dynamic-per-enabled'",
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
    'export function migrateHubSettings',
    'sources: ()',
  ]],
  // v2.2.0：client.js 是 rolldown 压缩产物，源码结构守门改为检查可读构建输入 client-hub-tail.js。
  ['tools/client-hub-tail.js', [
    "prefsTitle: '记忆中枢设置'",
    "prefsImportSources",
    'prefsEnableUserScope',
    'prefsRecallEnabled',
    'recallEnabled',
    'vaultDirSave',
    'vaultDirSourceDefault',
  ]],
  ['client.js', ['__ModuleLoader__', 'dsh-memory-hub-local']],
]

// v1.0.0：上游源码树已 vendored，补丁的上游侧锚点直接检查 vendor 源（升级上游时先看这些）。
const sourceChecks = [
  ['vendor/dsh-auto-memory/src/store.ts', ['export function requireHubSettings()', 'memorySettingsOverrides', 'archiveMemorySnapshot', 'pruneOrphanSnapshots', 'AUTO_MEMORY_SETTING_KEYS']],
  ['vendor/dsh-auto-memory/src/tools.ts', ['recordRecallWrite', '正文超过 ${limits.bodyChars} 字符', 'snapshots']],
  ['vendor/dsh-auto-memory/src/memory-api.ts', ['allSources[field]', 'hub.sources']],
  ['vendor/dsh-auto-memory/src/client/MemoryPage.tsx', ['renderHubPrefs']],
  ['vendor/dsh-auto-memory/src/index.ts', ['export const name =', "export const inject = ['tools', 'systemPrompt']", 'memory_consolidate', "consolidateNow(agent, 'manual')", 'v2.1.0（复盘 P0-2）', "when: ({ agent }) => sessionMode(agent.session) !== 'off'"]],
  ['vendor/dsh-auto-memory/src/consolidate.ts', ['consolidateNow', 'runForAgent', 'trigger', "ctx.on('agent/disposed', ({ agent }) => { runForAgent(agent) })"]],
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
