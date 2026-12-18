/**
 * dsh-memory-hub-local — 记忆、笔记、自检合成一个插件包后的 Host 入口。
 *
 * 三块各自的实现都在 lib/ 下独立文件里，保持与上游一致的函数作用域：
 *   lib/auto-memory-host.js  持久记忆库（工具 memory_*、索引注入、自动固化、面板 API）
 *   lib/note-host.js         本地 Markdown 笔记库（工具 note_*、/api/dsh-note 路由）
 *   lib/recall-check-host.js 记忆完整性自检（工具 recall_check、turn/end 自动自检）
 *   lib/auto-handoff-host.js 自动会话交接（工具 handoff_now、上下文压力触发、新会话切换）
 *   lib/session-history-host.js 会话历史检索（依赖可选 ctx.sessionQuery；工具 session_history_* 与 /api/memory-hub/sessions*）
 *   lib/instructions-host.js 会话指令记忆（AGENTS.md 链读写接口 /api/memory-hub/instructions）
 * 本文件只做三件事：合并依赖声明、汇总配置、把各份 apply 挂到同一个 ctx 上。
 *
 * 为什么不直接 import 三个 apply 了事：它们都导出同名 `name`/`inject`/`apply`，
 * 且 auto-memory 用 default schemastery 的 Config，note 与 recall 没有 Config。
 * 子模块因此改为默认导出各自的 apply 与可选 Config，名字在注册时由本包决定。
 */
import z from '@deepseek-ai/schemastery'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import autoMemory from './lib/auto-memory-host.js'
import notes from './lib/note-host.js'
import recallCheck from './lib/recall-check-host.js'
import autoHandoff from './lib/auto-handoff-host.js'
import sessionHistory from './lib/session-history-host.js'
import sessionCleanup from './lib/session-cleanup-host.js'
import instructions from './lib/instructions-host.js'
import { createHubSettings, HUB_SETTING_FIELDS, hubSettingsDefaults, HUB_SETTINGS_FILENAME } from './lib/hub-settings.js'
import { readJsonBody, writeJson, isLoopbackRequest } from './lib/http-guards.js'
import vaultHost, { resolveUserDataDir } from './lib/vault-host.js'

export const name = 'dsh-memory-hub-local'

/**
 * 统一配置：auto-memory 的字段平铺在顶层（兼容旧 profile patch 的写法的字段名），
 * 笔记与自检各自的字段分别挂在 notes / recall 下。三者互不重叠，互不干扰。
 */
export const Config = z.object({
  // ---- 持久记忆（来自 dsh-auto-memory）----
  // v0.3.29: 默认值统一取自 HUB_SETTING_FIELDS，这里不再写第二份数字。
  maxBytes: z.number().default(HUB_SETTING_FIELDS.maxBytes.default),
  memoryDir: z.string(),
  enableUserScope: z.boolean().default(HUB_SETTING_FIELDS.enableUserScope.default),
  autoSummarize: z.boolean().default(HUB_SETTING_FIELDS.autoSummarize.default),
  autoSummarizeMaxMemories: z.number().default(HUB_SETTING_FIELDS.autoSummarizeMaxMemories.default),
  autoSummarizeMaxTokens: z.number().default(HUB_SETTING_FIELDS.autoSummarizeMaxTokens.default),
  minImportance: z.number().default(HUB_SETTING_FIELDS.minImportance.default),
  staleAfterDays: z.number().default(HUB_SETTING_FIELDS.staleAfterDays.default),
  // ---- 模块开关（v0.5.0）----
  // 只用某个子集时可在 profile patch 里把不用的模块设为 false：不注册它的工具/路由/监听（启动或重载插件后生效）。
  // 设置路由始终保留；模块默认全开，保持旧行为。
  modules: z.object({
    autoMemory: z.boolean().default(true),
    notes: z.boolean().default(true),
    recallCheck: z.boolean().default(true),
    autoHandoff: z.boolean().default(true),
    sessionHistory: z.boolean().default(true),
    sessionCleanup: z.boolean().default(true),
    instructions: z.boolean().default(true),
    vault: z.boolean().default(true),
  }).default({
    autoMemory: true, notes: true, recallCheck: true, autoHandoff: true,
    sessionHistory: true, sessionCleanup: true, instructions: true, vault: true,
  }),
  // ---- 笔记（来自 @sivancola/dsh-note）----
  rootDir: z.string(), // 旧 pack 的顶层写法，保留作兼容；优先用 notes.rootDir
  notes: z.object({
    rootDir: z.string().default(''),
  }).default({ rootDir: '' }),
  // ---- 自检（来自 dsh-recall-check）----
  recall: z.object({
    enabled: z.boolean().default(true),
    reportLimit: z.number().default(HUB_SETTING_FIELDS.recallReportLimit.default),
    injectReminder: z.boolean().default(true),
    dedupe: z.boolean().default(true),
    memoryDir: z.string().default(''),
    notesDir: z.string().default(''),
  }).default({ enabled: true, reportLimit: 40, injectReminder: true, dedupe: true, memoryDir: '', notesDir: '' }),
  // ---- 自动交接（上下文压力到阈值时换新会话）----
  handoff: z.object({
    enabled: z.boolean().default(true),
    thresholdRatio: z.number().default(0.5),
    thresholdTokens: z.number().default(0),
    cooldownMs: z.number().default(600000),
  }).default({ enabled: true, thresholdRatio: 0.5, thresholdTokens: 0, cooldownMs: 600000 }),
  // ---- 数据保险库：默认在用户主目录下（~/.dsh-memory-hub-backup），不在 DSH 安装目录里 ----
  backup: z.object({
    dir: z.string().default(''),
    userDataDir: z.string().default(''),
    // v0.4.0: false（默认）= 只备份 core：memory + notes + AGENTS；true = 连同系统态数据集一起备份。
    full: z.boolean().default(false),
  }).default({ dir: '', userDataDir: '', full: false }),
})

function readPluginVersion() {
  try {
    const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
    return typeof pkg.version === 'string' ? pkg.version : '0.0.0'
  } catch {
    return '0.0.0'
  }
}

/** 与 note-host 的 resolveRoot 同一口径（只在保险库这里需要知道笔记目录的真实位置）。 */
function resolveNotesRoot(ctx, configured) {
  const expand = (text) => text.replace(/^~(?=$|[\\/])/, homedir())
  const value = typeof configured === 'string' ? configured.trim() : ''
  if (value !== '') return resolve(expand(value))
  if (typeof process.env.DSH_NOTES_DIR === 'string' && process.env.DSH_NOTES_DIR.trim() !== '') {
    return resolve(expand(process.env.DSH_NOTES_DIR.trim()))
  }
  const workingDirectory = typeof ctx.get === 'function' ? ctx.get('workingDirectory') : undefined
  const base = typeof workingDirectory?.defaultDirectory === 'string' ? workingDirectory.defaultDirectory : homedir()
  return join(base, 'notes')
}

/**
 * 依赖按三块合并：tools/systemPrompt 来自记忆，webServer 来自笔记。
 * 少注册任何一项都会让对应的子块静默失活，所以在这里显式取并集。
 */
export const inject = ['tools', 'systemPrompt', 'webServer']

export function apply(ctx, config = {}) {
  const settingDefaults = hubSettingsDefaults()
  const memoryConfig = {
    maxBytes: config.maxBytes ?? settingDefaults.maxBytes,
    memoryDir: config.memoryDir,
    enableUserScope: config.enableUserScope ?? settingDefaults.enableUserScope,
    autoSummarize: config.autoSummarize ?? settingDefaults.autoSummarize,
    autoSummarizeMaxMemories: config.autoSummarizeMaxMemories ?? settingDefaults.autoSummarizeMaxMemories,
    autoSummarizeMaxTokens: config.autoSummarizeMaxTokens ?? settingDefaults.autoSummarizeMaxTokens,
    minImportance: config.minImportance ?? settingDefaults.minImportance,
    staleAfterDays: config.staleAfterDays ?? settingDefaults.staleAfterDays,
  }

  const notesConfig = {
    rootDir: config.notes?.rootDir || config.rootDir || '',
  }

  const recallConfig = {
    enabled: config.recall?.enabled !== false,
    reportLimit: config.recall?.reportLimit ?? settingDefaults.recallReportLimit,
    injectReminder: config.recall?.injectReminder !== false,
    dedupe: config.recall?.dedupe !== false,
    // 未显式给目录时跟随记忆库与笔记库，不再各自猜默认路径
    memoryDir: config.recall?.memoryDir || memoryConfig.memoryDir || '',
    notesDir: config.recall?.notesDir || notesConfig.rootDir || '',
  }

  const memoryRootDir =
    typeof memoryConfig.memoryDir === 'string' && memoryConfig.memoryDir.length > 0
      ? resolve(memoryConfig.memoryDir)
      : join(resolveDshHome(), 'memory')
  const handoffConfig = {
    enabled: config.handoff?.enabled !== false,
    thresholdRatio: config.handoff?.thresholdRatio ?? 0.5,
    thresholdTokens: config.handoff?.thresholdTokens ?? 0,
    cooldownMs: config.handoff?.cooldownMs ?? 600000,
    // 交接阈值等运行时覆盖写入与记忆同目录的 handoff.json
    settingsDir: memoryRootDir,
  }

  // 体验设置：影响使用体验的数值（写入上限、快照份数、清理天数等），
  // 存在记忆根下的 hub-settings.json，面板「设置」页可调，保存后立即生效。
  const hubSettings = createHubSettings(join(memoryRootDir, HUB_SETTINGS_FILENAME), {
    legacyFile: join(memoryRootDir, 'settings.json'),
    // profile 配置作为这些开关/阈值的初始默认值：没有显式覆盖时生效值与 UI 显示都是它。
    defaults: {
      // v0.3.29: 所有共享字段的 profile 值都传入 baseline，不再只传 5 个。
      maxBytes: memoryConfig.maxBytes,
      enableUserScope: memoryConfig.enableUserScope,
      minImportance: memoryConfig.minImportance,
      staleAfterDays: memoryConfig.staleAfterDays,
      autoSummarize: memoryConfig.autoSummarize,
      autoSummarizeMaxMemories: memoryConfig.autoSummarizeMaxMemories,
      autoSummarizeMaxTokens: memoryConfig.autoSummarizeMaxTokens,
      recallEnabled: recallConfig.enabled,
      recallReportLimit: recallConfig.reportLimit,
      recallInjectReminder: recallConfig.injectReminder,
      recallDedupe: recallConfig.dedupe,
    },
  })

  // 数据保险库：自动快照到安装目录/$DSH_HOME 之外，启动时发现记忆库被清空会自动恢复。
  const vaultConfig = {
    memoryDir: memoryRootDir,
    notesDir: resolveNotesRoot(ctx, notesConfig.rootDir),
    dshHome: resolveDshHome(),
    vaultDir: typeof config.backup?.dir === 'string' ? config.backup.dir.trim() : '',
    userDataDir: resolveUserDataDir(config.backup?.userDataDir),
    full: config.backup?.full === true,
    pluginVersion: readPluginVersion(),
    hubSettings,
    logger: ctx.logger,
  }

  // 逐模块挂载 + 故障隔离：任一模块被 profile 的 modules.* 关掉就跳过（不注册它的工具/路由/监听）；
  // 注册抛错只影响自己，不阻断其余模块。设置路由始终保留。
  const moduleEnabled = (key) => config.modules?.[key] !== false
  const mountModule = (label, mount, enabled = true) => {
    if (enabled === false) return
    try {
      mount()
    } catch (error) {
      console.warn(`[dsh-memory-hub-local] ${label} 挂载失败，其余模块继续：`, error)
    }
  }
  mountModule('auto-memory', () => autoMemory(ctx, { ...memoryConfig, hubSettings }), moduleEnabled('autoMemory'))
  mountModule('notes', () => notes(ctx, notesConfig), moduleEnabled('notes'))
  mountModule('recall-check', () => recallCheck(ctx, { ...recallConfig, hubSettings }), moduleEnabled('recallCheck'))
  mountModule('auto-handoff', () => autoHandoff(ctx, handoffConfig), moduleEnabled('autoHandoff'))
  mountModule('session-history', () => sessionHistory(ctx, { hubSettings }), moduleEnabled('sessionHistory'))
  mountModule('session-cleanup', () => sessionCleanup(ctx, { hubSettings }), moduleEnabled('sessionCleanup'))
  mountModule('instructions', () => instructions(ctx), moduleEnabled('instructions'))
  mountModule('vault', () => vaultHost(ctx, vaultConfig), moduleEnabled('vault'))

  // 设置读写路由：GET 返回当前值与字段范围；POST { patch } 保存（null = 恢复默认）。
  mountModule('settings', () => {
    const handler = (req, res) => {
      void (async () => {
        try {
          if (!isLoopbackRequest(req)) return writeJson(res, 403, { ok: false, error: 'loopback only' })
          if (req.method === 'GET') {
            return writeJson(res, 200, { ok: true, values: hubSettings.values(), fields: HUB_SETTING_FIELDS })
          }
          if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method not allowed' })
          const parsed = await readJsonBody(req)
          if (!parsed.ok) return writeJson(res, 400, { ok: false, error: parsed.error })
          const body = parsed.body
          const patch = body && typeof body === 'object' ? (body.patch !== undefined ? body.patch : body) : null
          const result = await hubSettings.update(patch)
          if (!result.ok) return writeJson(res, result.status ?? 400, { ok: false, error: result.error })
          return writeJson(res, 200, { ok: true, values: result.values })
        } catch (error) {
          writeJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
        }
      })()
    }
    ctx.effect(
      () => ctx.webServer.register({ kind: 'exact', path: '/api/memory-hub/settings', handler }),
      'dsh-memory-hub: settings route',
    )
  })
}
