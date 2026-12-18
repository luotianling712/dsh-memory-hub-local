/**
 * dsh-memory-hub-local — 记忆中枢整包（v2.0.0 拆包后的整包/门面插件）。
 *
 * 宿主实现已拆成 8 个独立的 npm 包（各自 package.json + dsh bundle 清单 + cordis.patch.yml）：
 *   dsh-memory-hub-auto-memory     持久记忆库（工具 memory_*、索引注入、自动整理、API）
 *   dsh-memory-hub-notes           本地 Markdown 笔记库（工具 note_*、/api/dsh-note）
 *   dsh-memory-hub-recall-check    记忆完整性自检（recall_check、压缩时点自动自检）
 *   dsh-memory-hub-auto-handoff    自动会话交接（handoff_now、上下文压力触发）
 *   dsh-memory-hub-session-history 会话历史检索（依赖可选 ctx.sessionQuery）
 *   dsh-memory-hub-session-cleanup 闲置会话清理
 *   dsh-memory-hub-instructions    会话指令记忆（AGENTS.md 链）
 *   dsh-memory-hub-vault           数据保险库（备份/校验/分级恢复）
 * 共享库 dsh-memory-hub-core 提供设置 schema/句柄、路径、HTTP 守卫、自检判定与埋点。
 *
 * 本文件只做：保留与 1.0.0 完全相同的 Config（旧 profile 的 id: memory-hub 覆盖继续生效）、
 * 组装共享运行时（设置 + 路径）、按 modules.* 决定是否挂载子包、注册 /api/memory-hub/settings。
 * client.js 界面仍在整包（单一「记忆中枢」面板），由 tools/build-client.mjs 从 vendor 源码重建。
 */
import z from '@deepseek-ai/schemastery'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import * as autoMemory from 'dsh-memory-hub-auto-memory'
import * as notes from 'dsh-memory-hub-notes'
import * as recallCheck from 'dsh-memory-hub-recall-check'
import * as autoHandoff from 'dsh-memory-hub-auto-handoff'
import * as sessionHistory from 'dsh-memory-hub-session-history'
import * as sessionCleanup from 'dsh-memory-hub-session-cleanup'
import * as instructions from 'dsh-memory-hub-instructions'
import * as vaultHost from 'dsh-memory-hub-vault'
import { resolveUserDataDir } from 'dsh-memory-hub-vault'
import { HUB_SETTING_FIELDS, hubSettingsDefaults } from 'dsh-memory-hub-core/hub-settings'
import { readJsonBody, writeJson, isLoopbackRequest } from 'dsh-memory-hub-core/http-guards'
import { acquireHubRuntime, readOwnVersion, resolveMemoryRoot, resolveNotesRoot } from 'dsh-memory-hub-core/runtime'

export const name = 'dsh-memory-hub-local'

/**
 * 统一配置：auto-memory 的字段平铺在顶层（兼容旧 profile patch 的写法的字段名），
 * 笔记与自检各自的字段分别挂在 notes / recall 下；整包子包（dsh-memory-hub-*）的默认值不在这里。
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
  // ---- 模块开关（v0.5.0；v2.0.0 起控制 8 个独立子包的挂载）----
  // 只用某个子集时可在 profile patch 里把不用的模块设为 false：不加载/不注册它的工具/路由/监听（启动或重载插件后生效）。
  // 设置路由始终保留；模块默认全开，保持旧行为。子包也可单独安装（见 docs/PACKAGES.md）。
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

/**
 * 依赖按子包需要合并：tools/systemPrompt 来自记忆/清理等，webServer 来自笔记/保险库等。
 * 少注册任何一项都会让对应的子包静默失活，所以在这里显式取并集。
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

  const memoryRootDir = resolveMemoryRoot(memoryConfig.memoryDir)
  const notesRootDir = resolveNotesRoot(ctx, notesConfig.rootDir)
  const handoffConfig = {
    enabled: config.handoff?.enabled !== false,
    thresholdRatio: config.handoff?.thresholdRatio ?? 0.5,
    thresholdTokens: config.handoff?.thresholdTokens ?? 0,
    cooldownMs: config.handoff?.cooldownMs ?? 600000,
    // 交接阈值等运行时覆盖写入与记忆同目录的 handoff.json
    settingsDir: memoryRootDir,
  }

  // 体验设置：写入上限、快照份数、清理天数等，存在记忆根下的 hub-settings.json，面板「设置」页可调，保存后立即生效。
  // v2.0.0：由 core 的共享运行时按记忆根缓存同一句柄；整包重载时整体替换 profile 默认基线（同一句柄对象，其他子包闭包立即看到新值）。
  const runtime = acquireHubRuntime({
    memoryDir: memoryRootDir,
    notesDir: notesRootDir,
    // profile 配置作为这些开关/阈值的初始默认值：没有显式覆盖时生效值与 UI 显示都是它。
    defaults: {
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
    authoritativeDefaults: true,
    owner: name,
    pluginVersion: readOwnVersion(import.meta.url),
  })
  const hubSettings = runtime.settings

  // 数据保险库：自动快照到安装目录/$DSH_HOME 之外，启动时发现记忆库被清空会自动恢复。
  const vaultConfig = {
    memoryDir: runtime.memoryRootDir,
    notesDir: runtime.notesRootDir,
    dshHome: resolveDshHome(),
    vaultDir: typeof config.backup?.dir === 'string' ? config.backup.dir.trim() : '',
    userDataDir: resolveUserDataDir(config.backup?.userDataDir),
    full: config.backup?.full === true,
    pluginVersion: runtime.pluginVersion,
    hubSettings,
    logger: ctx.logger,
    embeddedInHub: true,
  }

  // 逐子包挂载 + 故障隔离：任一模块被 profile 的 modules.* 关掉就跳过（不加载实现、不注册它的工具/路由/监听）；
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
  mountModule('auto-memory', () => autoMemory.apply(ctx, { ...memoryConfig, hubSettings, hubRuntime: runtime, embeddedInHub: true }), moduleEnabled('autoMemory'))
  mountModule('notes', () => notes.apply(ctx, { ...notesConfig, embeddedInHub: true }), moduleEnabled('notes'))
  mountModule('recall-check', () => recallCheck.apply(ctx, { ...recallConfig, hubSettings, hubRuntime: runtime, embeddedInHub: true }), moduleEnabled('recallCheck'))
  mountModule('auto-handoff', () => autoHandoff.apply(ctx, { ...handoffConfig, hubRuntime: runtime, embeddedInHub: true }), moduleEnabled('autoHandoff'))
  mountModule('session-history', () => sessionHistory.apply(ctx, { hubSettings, embeddedInHub: true }), moduleEnabled('sessionHistory'))
  mountModule('session-cleanup', () => sessionCleanup.apply(ctx, { hubSettings, embeddedInHub: true }), moduleEnabled('sessionCleanup'))
  mountModule('instructions', () => instructions.apply(ctx), moduleEnabled('instructions'))
  mountModule('vault', () => vaultHost.apply(ctx, { ...vaultConfig, embeddedInHub: true }), moduleEnabled('vault'))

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
