// 校验对上游 vendor 文件的自有补丁锚点是否健在（上游升级后先跑这个）
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const root = join(here, '..')

const checks = [
  ['lib/auto-memory-host.js', [
    'function memoryLimits()',
    'function memorySettingsOverrides()',
    'function requireHubSettings()',
    'import { AUTO_MEMORY_SETTING_KEYS, HUB_SETTING_FIELDS } from "./hub-settings.js";',
    'get: () => hubSettings.values()[field]',
    'HUB_SETTING_FIELDS.autoSummarizeMaxTokens.default',
    'HUB_SETTING_FIELDS.enableUserScope.default',
    'async function archiveMemorySnapshot',
    'async function pruneOrphanSnapshots',
    '正文超过 ${limits.bodyChars} 字符',
    '写入或更新一条持久记忆',
    'snapshots: {',
  ]],
  ['lib/note-host.js', [
    "import { withFileLock } from '@deepseek-ai/dsh-atomic-write'",
    'return withFileLock(path, async () => {',
    'function assertRootReachable(root)',
    'expandHomePath',
  ]],
  ['index.js', [
    'mountModule(\'settings\'',
    'createHubSettings',
    "legacyFile: join(memoryRootDir, 'settings.json')",
    'enableUserScope: memoryConfig.enableUserScope',
    'recallEnabled: recallConfig.enabled',
    "const expand = (text) => text.replace(/^~(?=$|[\\\\/])/, homedir())",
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
