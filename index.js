/**
 * dsh-memory-hub-local — 记忆中枢整包（v2.0.0 拆包后的整包/门面插件；v2.1.0 统一设置源）。
 *
 * 宿主实现已拆成 8 个独立的 npm 包（各自 package.json + dsh bundle 清单 + cordis.patch.yml）：
 *   dsh-memory-hub-auto-memory     持久记忆库（工具 memory_*、索引注入、手动整理、API）
 *   dsh-memory-hub-notes           本地 Markdown 笔记库（工具 note_*、/api/dsh-note）
 *   dsh-memory-hub-recall-check    记忆完整性自检（recall_check、压缩/交接前自动自检）
 *   dsh-memory-hub-auto-handoff    自动会话交接（handoff_now、上下文压力触发）
 *   dsh-memory-hub-session-history 会话历史检索（依赖可选 ctx.sessionQuery）
 *   dsh-memory-hub-session-cleanup 闲置会话清理
 *   dsh-memory-hub-instructions    会话指令记忆（AGENTS.md 链）
 *   dsh-memory-hub-vault           数据保险库（备份/校验/分级恢复）
 * 共享库 dsh-memory-hub-core 提供设置 schema/句柄、路径、HTTP 守卫、自检判定、埋点与运行时事件。
 *
 * v2.1.0（复盘 P0-1/P0-2/P0-3）：
 *   · 运行时可调项只在 hub-settings.json（默认值 + 显式覆盖），profile 只提供路径/模块开关等锚点；
 *   · 旧 profile 的显式可调项与 handoff.json 在首次启动迁移进 hub-settings（一次性、有备份）；
 *   · GET /api/memory-hub/settings 返回 overrides / defaults / sources；POST 只写 patch 的 key；
 *   · 新增只读 /api/memory-hub/status 供观察模块加载、设置来源与最近活动。
 * client.js 界面仍在整包（单一「记忆中枢」面板），由 tools/build-client.mjs 从 vendor 源码重建。
 */
import z from '@deepseek-ai/schemastery'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { HUB_SETTING_FIELDS, HUB_SETTINGS_FILENAME, readHubSettingsMigrations } from 'dsh-memory-hub-core/hub-settings'
import { readJsonBody, writeJson, isLoopbackRequest } from 'dsh-memory-hub-core/http-guards'
import { HUB_MODULE_KEYS, acquireHubRuntime, readOwnVersion, resolveMemoryRoot, resolveNotesRoot } from 'dsh-memory-hub-core/runtime'

export const name = 'dsh-memory-hub-local'

/**
 * 统一配置（v2.1.0 起 profile 只保留锚点与模块开关）：
 *   memoryDir / notes.rootDir / rootDir（旧）/ recall.memoryDir|notesDir / backup.* / modules.*
 * 旧版放在这里的运行时可调项仍保留为可选字段（仅用于一次性迁移到 hub-settings；新代码不再读取它们）。
 * 它们的默认值不再由 schema 填入，以免把「没写」误当成用户显式配置。
 */
export const Config = z.object({
  // ---- 路径锚点 ----
  memoryDir: z.string(),
  rootDir: z.string(), // 旧 pack 的顶层写法，保留作兼容；优先用 notes.rootDir
  notes: z.object({
    rootDir: z.string().default(''),
  }).default({ rootDir: '' }),
  // ---- 模块开关（v0.5.0；v2.0.0 起控制 8 个独立子包的挂载）----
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
  // ---- 数据保险库锚点 ----
  backup: z.object({
    dir: z.string().default(''),
    userDataDir: z.string().default(''),
    full: z.boolean().default(false),
  }).default({ dir: '', userDataDir: '', full: false }),
  // ---- 已废弃：旧 profile 运行时可调项（只有迁移代码读取，运行时一律读 hub-settings）----
  maxBytes: z.number(),
  enableUserScope: z.boolean(),
  autoSummarize: z.boolean(),
  autoSummarizeMaxMemories: z.number(),
  autoSummarizeMaxTokens: z.number(),
  minImportance: z.number(),
  staleAfterDays: z.number(),
  recall: z.object({
    enabled: z.boolean(),
    reportLimit: z.number(),
    injectReminder: z.boolean(),
    dedupe: z.boolean(),
    // 目录仍归 profile（未显式给时跟随记忆库与笔记库）
    memoryDir: z.string().default(''),
    notesDir: z.string().default(''),
  }).default({ memoryDir: '', notesDir: '' }),
  handoff: z.object({
    enabled: z.boolean(),
    thresholdRatio: z.number(),
    thresholdTokens: z.number(),
    cooldownMs: z.number(),
  }).default({}),
})

/** 读出旧 profile（已解析的 config）里显式出现的运行时可调项，交给迁移器；新运行路径不再使用。 */
export function legacyProfileRuntimeDefaults(config = {}) {
  const out = {}
  const take = (key, value) => { if (value !== undefined) out[key] = value }
  for (const key of ['maxBytes', 'enableUserScope', 'minImportance', 'staleAfterDays', 'autoSummarize', 'autoSummarizeMaxMemories', 'autoSummarizeMaxTokens']) {
    take(key, config[key])
  }
  const recall = config.recall
  if (recall && typeof recall === 'object') {
    take('recallEnabled', recall.enabled)
    take('recallReportLimit', recall.reportLimit)
    take('recallInjectReminder', recall.injectReminder)
    take('recallDedupe', recall.dedupe)
  }
  const handoff = config.handoff
  if (handoff && typeof handoff === 'object') {
    take('handoffEnabled', handoff.enabled)
    take('handoffThresholdRatio', handoff.thresholdRatio)
    take('handoffThresholdTokens', handoff.thresholdTokens)
    take('handoffCooldownMs', handoff.cooldownMs)
  }
  return out
}

/** 读 audit.jsonl 的最后一条 consolidation 记录（供 status 只读展示；文件缺失/坏行返回 null）。 */
function lastConsolidationRun(memoryRootDir) {
  try {
    const file = join(memoryRootDir, 'audit.jsonl')
    if (!existsSync(file)) return null
    const lines = readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean)
    for (let i = lines.length - 1; i >= Math.max(0, lines.length - 300); i--) {
      try {
        const parsed = JSON.parse(lines[i])
        if (parsed && parsed.kind === 'consolidation') {
          return {
            at: parsed.ts,
            sessionId: parsed.sessionId,
            cwd: parsed.cwd,
            outcome: parsed.outcome,
            candidates: parsed.candidates,
            written: parsed.written,
            trigger: typeof parsed.trigger === 'string' ? parsed.trigger : 'legacy',
          }
        }
      } catch {}
    }
  } catch {}
  return null
}

/**
 * 依赖按子包需要合并：tools/systemPrompt 来自记忆/清理等，webServer 来自笔记/保险库等。
 * 少注册任何一项都会让对应的子包静默失活，所以在这里显式取并集。
 */
export const inject = ['tools', 'systemPrompt', 'webServer']

/**
 * v2.1.1 收尾：按需动态加载——只为 `modules.*` 启用的子包调用 `import()`，且各子包并行加载；
 * 关闭的模块连实现代码都不进入内存。设置/状态路由在任何 await 之前同步注册，保证秒开可读。
 * Cordis 的 effect/apply 原生等待返回的 Promise（fiber 启动屏障），所以注册与清理顺序与同步挂载一致。
 */
export async function apply(ctx, config = {}) {
  const pluginVersion = readOwnVersion(import.meta.url)
  const memoryConfig = {
    memoryDir: typeof config.memoryDir === 'string' && config.memoryDir.trim() !== '' ? config.memoryDir.trim() : undefined,
  }
  const notesConfig = {
    rootDir: config.notes?.rootDir || config.rootDir || '',
  }
  const recallConfig = {
    // 未显式给目录时跟随记忆库与笔记库，不再各自猜默认路径
    memoryDir: config.recall?.memoryDir || memoryConfig.memoryDir || '',
    notesDir: config.recall?.notesDir || notesConfig.rootDir || '',
  }

  const memoryRootDir = resolveMemoryRoot(memoryConfig.memoryDir)
  const notesRootDir = resolveNotesRoot(ctx, notesConfig.rootDir)

  // v2.1.0：一次性把旧 profile 的显式运行时可调项、旧 hub-settings 的整表覆盖残留、
  // handoff.json 旧覆盖层统一迁移到 hub-settings（先备份，原文件改名为 .migrated，标记防重跑）。
  const migration = {
    legacyDefaults: legacyProfileRuntimeDefaults(config),
    handoffFile: join(memoryRootDir, 'handoff.json'),
  }

  // 共享运行时：整包重载时用空默认基线整体替换 contributor（运行时可调项的唯一来源是 hub-settings.json）。
  const runtime = acquireHubRuntime({
    memoryDir: memoryRootDir,
    notesDir: notesRootDir,
    defaults: {},
    migration,
    authoritativeDefaults: true,
    owner: name,
    pluginVersion,
  })
  const hubSettings = runtime.settings

  // 逐子包挂载状态（status 路由只读）：
  // 未启用 → 压根不调用 loader；启用 → loader 动态 import，apply 成功才算 loaded。
  const moduleStates = {}
  const moduleEnabled = (key) => config.modules?.[key] !== false
  const beginModule = (label, enabled) => {
    const state = { enabled: enabled !== false, loaded: false, error: null, loadMs: 0 }
    moduleStates[label] = state
    return state
  }
  const failModule = (label, state, error) => {
    state.error = error instanceof Error ? error.message : String(error)
    console.warn(`[dsh-memory-hub-local] ${label} 挂载失败，其余模块继续：`, error)
  }
  const mountSync = (label, mount, enabled = true) => {
    const state = beginModule(label, enabled)
    if (enabled === false) return
    const started = Date.now()
    try {
      mount()
      state.loaded = true
    } catch (error) {
      failModule(label, state, error)
    } finally {
      state.loadMs = Date.now() - started
    }
  }
  const mountAsync = async (label, loader, enabled = true) => {
    const state = beginModule(label, enabled)
    if (enabled === false) return
    const started = Date.now()
    try {
      const mod = await loader()
      if (!mod || typeof mod.apply !== 'function') throw new Error('子包缺少 apply 导出')
      await mod.apply(ctx)
      state.loaded = true
    } catch (error) {
      failModule(label, state, error)
    } finally {
      state.loadMs = Date.now() - started
    }
  }

  // 设置读写路由（同步注册）：GET 返回 values/overrides/defaults/sources + fields；POST { patch } 只写 patch 的 key（null = 恢复默认）。
  mountSync('settings', () => {
    const handler = (req, res) => {
      void (async () => {
        try {
          if (!isLoopbackRequest(req)) return writeJson(res, 403, { ok: false, error: 'loopback only' })
          if (req.method === 'GET') {
            return writeJson(res, 200, { ok: true, ...hubSettings.snapshot(), fields: HUB_SETTING_FIELDS })
          }
          if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method not allowed' })
          const parsed = await readJsonBody(req)
          if (!parsed.ok) return writeJson(res, 400, { ok: false, error: parsed.error })
          const body = parsed.body
          const patch = body && typeof body === 'object' ? (body.patch !== undefined ? body.patch : body) : null
          const result = await hubSettings.update(patch)
          if (!result.ok) return writeJson(res, result.status ?? 400, { ok: false, error: result.error })
          return writeJson(res, 200, {
            ok: true, values: result.values, overrides: result.overrides, defaults: result.defaults, sources: result.sources,
          })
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

  // 只读状态诊断入口（同步注册）——模块是否真的挂上、加载耗时、设置来源统计、最近一次交接/自检/整理活动。
  mountSync('status', () => {
    const handler = (req, res) => {
      try {
        if (!isLoopbackRequest(req)) return writeJson(res, 403, { ok: false, error: 'loopback only' })
        if (req.method !== 'GET') return writeJson(res, 405, { ok: false, error: 'method not allowed' })
        const values = hubSettings.values()
        const sources = hubSettings.sources()
        const overrides = hubSettings.overrides()
        const sourceCounts = { override: 0, profile: 0, default: 0 }
        for (const source of Object.values(sources)) sourceCounts[source] = (sourceCounts[source] ?? 0) + 1
        const migrations = readHubSettingsMigrations(join(runtime.memoryRootDir, HUB_SETTINGS_FILENAME)).migrations ?? {}
        // 2.4.0: 热升级自检——磁盘已装的版本 vs 当前进程里实际运行的旧模块版本。
        // install_bundle applied 只代表磁盘更新，旧模块可能仍在服务；有差异时明确告知需要重挂。
        const installedVersion = readOwnVersion(import.meta.url)
        const restartRequired = installedVersion !== '' && installedVersion !== pluginVersion
        const modules = {}
        const labels = {
          autoMemory: 'auto-memory', notes: 'notes', recallCheck: 'recall-check', autoHandoff: 'auto-handoff',
          sessionHistory: 'session-history', sessionCleanup: 'session-cleanup', instructions: 'instructions', vault: 'vault',
        }
        for (const key of HUB_MODULE_KEYS) {
          const state = moduleStates[labels[key]] ?? { enabled: false, loaded: false, error: null, loadMs: 0 }
          modules[key] = { enabled: state.enabled, loaded: state.loaded, ...(state.error ? { error: state.error } : {}), loadMs: state.loadMs }
        }
        const status = {
          ok: true,
          plugin: name,
          version: pluginVersion,
          installedVersion: installedVersion || pluginVersion,
          restartRequired,
          ...(restartRequired ? { reloadHint: 'installed package differs from the running module; set_plugin enabled=false→true for include:memory-hub (or restart DSH) to load it' } : {}),
          moduleLoading: 'dynamic-per-enabled',
          memoryRootDir: runtime.memoryRootDir,
          notesRootDir: runtime.notesRootDir,
          modules,
          settings: {
            total: Object.keys(sources).length,
            overrides: Object.keys(overrides).length,
            sources: sourceCounts,
            overriddenKeys: Object.keys(overrides),
            migrations,
          },
          activity: runtime.activity ?? {},
          handoff: {
            enabled: values.handoffEnabled,
            thresholdRatio: values.handoffThresholdRatio,
            thresholdTokens: values.handoffThresholdTokens,
            cooldownMs: values.handoffCooldownMs,
            beforeHandoffExtraLlmCalls: 0,
          },
          recall: {
            enabled: values.recallEnabled,
            onTurnEnd: values.recallOnTurnEnd,
            beforeHandoff: values.recallEnabled === true && values.handoffEnabled === true,
          },
          maintenance: {
            mode: 'manual-only',
            enabled: values.autoSummarize,
            tool: 'memory_consolidate',
            maxMemories: values.autoSummarizeMaxMemories,
            maxTokens: values.autoSummarizeMaxTokens,
            lastRun: lastConsolidationRun(runtime.memoryRootDir),
          },
        }
        return writeJson(res, 200, status)
      } catch (error) {
        return writeJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
      }
    }
    ctx.effect(
      () => ctx.webServer.register({ kind: 'exact', path: '/api/memory-hub/status', handler }),
      'dsh-memory-hub: status route',
    )
  })

  // 只动态 import 启用的子包；所有 loader 并行。autoMemory 总是第一个注册（其它模块的 token 预算/设置读取不依赖它自己）。
  await Promise.all([
    mountAsync('auto-memory', async () => {
      const autoMemory = await import('dsh-memory-hub-auto-memory')
      return { apply: () => autoMemory.apply(ctx, { ...memoryConfig, hubSettings, hubRuntime: runtime, embeddedInHub: true }) }
    }, moduleEnabled('autoMemory')),
    mountAsync('notes', async () => {
      const notes = await import('dsh-memory-hub-notes')
      return { apply: () => notes.apply(ctx, { ...notesConfig, memoryDir: runtime.memoryRootDir, hubRuntime: runtime, embeddedInHub: true }) }
    }, moduleEnabled('notes')),
    mountAsync('recall-check', async () => {
      const recallCheck = await import('dsh-memory-hub-recall-check')
      return { apply: () => recallCheck.apply(ctx, { ...recallConfig, hubSettings, hubRuntime: runtime, embeddedInHub: true }) }
    }, moduleEnabled('recallCheck')),
    mountAsync('auto-handoff', async () => {
      const autoHandoff = await import('dsh-memory-hub-auto-handoff')
      return { apply: () => autoHandoff.apply(ctx, { hubRuntime: runtime, hubSettings, embeddedInHub: true }) }
    }, moduleEnabled('autoHandoff')),
    mountAsync('session-history', async () => {
      const sessionHistory = await import('dsh-memory-hub-session-history')
      return { apply: () => sessionHistory.apply(ctx, { hubSettings, embeddedInHub: true }) }
    }, moduleEnabled('sessionHistory')),
    mountAsync('session-cleanup', async () => {
      const sessionCleanup = await import('dsh-memory-hub-session-cleanup')
      return { apply: () => sessionCleanup.apply(ctx, { hubSettings, embeddedInHub: true }) }
    }, moduleEnabled('sessionCleanup')),
    mountAsync('instructions', async () => {
      const instructions = await import('dsh-memory-hub-instructions')
      return { apply: () => instructions.apply(ctx) }
    }, moduleEnabled('instructions')),
    mountAsync('vault', async () => {
      // 保险库（含 resolveUserDataDir）也只在启用时才加载；关闭保险库时不解析/不备份任何用户目录。
      const vaultHost = await import('dsh-memory-hub-vault')
      const vaultConfig = {
        memoryDir: runtime.memoryRootDir,
        notesDir: runtime.notesRootDir,
        dshHome: resolveDshHome(),
        vaultDir: typeof config.backup?.dir === 'string' ? config.backup.dir.trim() : '',
        userDataDir: vaultHost.resolveUserDataDir(config.backup?.userDataDir),
        full: config.backup?.full === true,
        pluginVersion: runtime.pluginVersion,
        hubSettings,
        logger: ctx.logger,
        embeddedInHub: true,
      }
      return { apply: () => vaultHost.apply(ctx, vaultConfig) }
    }, moduleEnabled('vault')),
  ])

  // 自动下沉：索引注入条目/字节达阈值时，把「确认是过去式」的记忆软静音并归档为笔记。
  // 启动 5 秒后先跑一次（装机即可验证），之后每小时；写前快照，可回滚到 storages/dsh-auto-sink/snapshots。
  try {
    const { runAutoSink } = await import('dsh-memory-hub-core')
    const tick = () => {
      try {
        const values = hubSettings.values()
        runAutoSink({
          memoryRoot: memoryRootDir,
          noteRoot: notesRootDir,
          maxBytes: Number(values.maxBytes) || 16384,
          limit: 10,
          apply: true,
        })
      } catch (error) {
        console.warn('[dsh-memory-hub] auto-sink 运行失败：', error?.message ?? error)
      }
    }
    const first = setTimeout(tick, 5000)
    const timer = setInterval(tick, 3600 * 1000)
    ctx.effect(() => () => { clearTimeout(first); clearInterval(timer) }, 'dsh-memory-hub: auto-sink')
  } catch (error) {
    console.warn('[dsh-memory-hub] auto-sink 装载失败：', error?.message ?? error)
  }
}
