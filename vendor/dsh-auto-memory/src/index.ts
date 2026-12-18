/**
 * dsh-auto-memory — 把 Claude Code 的 auto-memory 机制移植为 DeepSeek Harness 原生插件。
 *
 * MEMORY.md 索引自动注入系统提示词 + 类型化记忆文件(单文件 + frontmatter)
 * + memory_write/read/list/delete 四工具。轻量、纯文件、无外部服务。
 *
 * 插件形态:export const name / inject / Config / apply(严禁 default export,
 * Loader 会折叠默认导出并丢失 inject —— 官方 postmortem 0001)。
 */

import { join, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
// 类型层面:使 AssembleContext 的 agent 字段声明合并生效(来自 dsh-agent)
import type {} from '@deepseek-ai/dsh-agent'
import { MemoryStore, attachHubSettings, requireHubSettings } from './store.ts'
import { AUTO_MEMORY_SETTING_KEYS, HUB_SETTING_FIELDS } from './hub-settings.js'
import { registerMemoryTools } from './tools.ts'
import { MEMORY_SECTION } from './prompt.ts'
import { appendAudit, appendSearchExposure, registerInjectionAudit } from './audit.ts'
import { WorktreeReferences } from './worktree-references.ts'
import { SessionMemoryModes } from './session-memory.ts'
import { registerConsolidation } from './consolidate.ts'
import { registerDreaming } from './dream.ts'
import { registerMemoryApi } from './memory-api.ts'

export const name = 'dsh-auto-memory'
export const inject = ['tools', 'systemPrompt']

/** 插件配置(schemastery 声明,默认值写在 schema;用户经 profile patch 覆盖,整表替换)。 */
export interface Config {
  /** 注入索引段(含写入指导)的字节预算。 */
  maxBytes: number
  /** 记忆根目录;缺省 $DSH_HOME/memory(跟随 $DSH_HOME > ~/.dsh)。 */
  memoryDir?: string
  /** 是否启用用户级作用域(_user 目录注入所有会话)。 */
  enableUserScope: boolean
  /** v2.1.0：允许手动整理记忆（默认关；由 memory_consolidate 显式触发，不再在交接前/会话结束时偷偷调用）。 */
  autoSummarize: boolean
  /** 单次固化最多写入的新记忆数。 */
  autoSummarizeMaxMemories: number
  /** 固化模型调用的输出 token 上限。 */
  autoSummarizeMaxTokens: number
  /** #17 固化价值门槛:候选有效分(importance ?? 类型缺省)低于此值直接丢弃,不落盘。 */
  minImportance: number
  /** P1:软淘汰阈值(天)——超过且从未被读取的记忆在索引重建时从注入索引隐藏(文件保留)。0 禁用。 */
  staleAfterDays: number
  /** 记忆中枢共享设置句柄（由 dsh-memory-hub-local 的 index.js 注入；独立运行时缺失会拒绝挂载）。 */
  hubSettings?: unknown
}

export const Config: z<Config> = z.object({
  maxBytes: z.number().default(HUB_SETTING_FIELDS.maxBytes.default as number),
  memoryDir: z.string(),
  enableUserScope: z.boolean().default(HUB_SETTING_FIELDS.enableUserScope.default as boolean),
  autoSummarize: z.boolean().default(HUB_SETTING_FIELDS.autoSummarize.default as boolean),
  autoSummarizeMaxMemories: z.number().default(HUB_SETTING_FIELDS.autoSummarizeMaxMemories.default as number),
  autoSummarizeMaxTokens: z.number().default(HUB_SETTING_FIELDS.autoSummarizeMaxTokens.default as number),
  minImportance: z.number().default(HUB_SETTING_FIELDS.minImportance.default as number),
  staleAfterDays: z.number().default(HUB_SETTING_FIELDS.staleAfterDays.default as number),
})

export function apply(ctx: Context, config: Config): void {
  // 共享设置句柄必需：唯一来源是 hub-settings.json（默认值+覆盖值），缺失直接拒绝挂载。
  // 整包/独立安装总是显式传 config.hubSettings；测试 setup 可先用 attachHubSettings 预挂默认句柄。
  // 两处都没有时 requireHubSettings 抛同样的「requires the shared hub settings handle」，不静默回退旧 settings.json。
  const hubSettings = config.hubSettings === undefined ? requireHubSettings() : attachHubSettings(config.hubSettings)
  // resolve 归一:相对路径的记忆根会随 dsh 启动目录漂移,静默破坏持久性
  const rootDir = config.memoryDir !== undefined && config.memoryDir !== undefined && config.memoryDir.length > 0
    ? resolve(config.memoryDir)
    : join(resolveDshHome(), 'memory')
  const live: Config = { ...config }
  // 共享字段每次读取都直接取 hubSettings.values()（默认基线 + 覆盖值），
  // 不再维护配置拷贝，也不依赖变更订阅补丁。
  for (const field of AUTO_MEMORY_SETTING_KEYS) {
    Object.defineProperty(live, field, {
      enumerable: true,
      configurable: true,
      get: () => hubSettings.values()[field],
    })
  }
  const store = new MemoryStore(rootDir, {})
  Object.defineProperty(store, 'staleAfterDays', {
    get: () => live.staleAfterDays,
    configurable: true,
  })

  const worktrees = new WorktreeReferences(rootDir)
  const modes = new SessionMemoryModes(rootDir, id => ctx.get('sessions')?.get(id))
  const sessionMode: SessionMemoryModes['mode'] = session => modes.mode(session)
  registerMemoryTools(ctx, store, live, { worktrees, sessionMode, onSearch: event => appendSearchExposure(rootDir, event) })
  ctx.on('session/event', (session, event) => {
    if (event.type === 'turn/start' || event.type === 'user/message' || event.type === 'request/header') modes.markStarted(session)
  })

  // v0.3.4：压缩不再写记忆，改由 dsh-memory-hub-local 的 recall-check 在 compaction/summary 时点自检。
  const consolidation = registerConsolidation(ctx, store, live, run => appendAudit(rootDir, run), sessionMode)
  // v2.1.0（复盘 P0-2）：撤掉 before-handoff 的自动 LLM 整理——交接时点只保留
  // 「提醒模型自己补记」这条可观测主路径，不再与它并发写记忆库、不再多花一轮生成。
  // 整理改为用户在明确要求时调用 memory_consolidate（还需先在设置里允许 autoSummarize）；
  // agent/disposed 原兜底保留（显式开启 autoSummarize 时才会触发）。
  ctx.tools.register(defineTool({
    name: 'memory_consolidate',
    description: '手动整理记忆：把当前会话中尚未整理的对话提炼成少量长期记忆并写入记忆库。只在用户明确要求「整理记忆 / 手动整理」时调用；它会额外发起一次 LLM 请求（消耗 token），并要求记忆中枢设置里的「允许手动整理记忆」已开启（默认关）。',
    parameters: {},
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(_args, exec) {
      const agent = exec?.agent
      if (!agent?.session?.id) return '无法取得当前会话，未执行记忆整理。'
      if (live.autoSummarize !== true) return '记忆整理当前未开启（默认关）。请先在记忆中枢设置 → 记忆里打开「允许手动整理记忆」，再明确要求整理。'
      const result = await consolidation.consolidateNow(agent, 'manual')
      if (result === undefined) return '当前会话没有可整理的对话缓冲（可能刚加载插件、会话记忆模式为 off，或是子代理会话）。请在本会话正常对话几轮后再试。'
      if (result.outcome === 'completed') {
        return `记忆整理已完成：检查 ${result.candidates} 条候选，写入 ${result.written} 条（单次最多写入 ${live.autoSummarizeMaxMemories} 条，模型输出上限 ${live.autoSummarizeMaxTokens} token）。`
      }
      return `记忆整理未写入新记忆：${result.outcome}（检查 ${result.candidates} 条候选）。`
    },
    presentCall: () => ({ card: 'generic', title: 'Memory consolidate (manual)', kind: 'other', rawInput: {} }),
  }), {
    // 与其它 memory_* 工具一致：会话记忆模式 off 时不下发、不可调用（workspace/default 仍可显式要求整理）。
    when: ({ agent }) => sessionMode(agent.session) !== 'off',
  })

  // P2-2:Web 面板 API(宿主半路由)。connection 服务由 web-app 组合提供,
  // 加载顺序晚于本插件——用 inject 回调等待服务就绪再注册(非 web 组合永不回调)。
  // 回调使用框架给的 fiber ctx 注册,依赖消失时路由 effect 随作用域自动回收。
  // 1.4.0:传 live 对象——预算/淘汰参数在设置变更后立即反映到面板
  ctx.inject(['connection'], fiberCtx => {
    registerMemoryApi(fiberCtx, store, rootDir, live as unknown as Parameters<typeof registerMemoryApi>[3], modes, worktrees)
  })

  // P1:软淘汰/有效期的会话启动评估:两者都是索引重建时的惰性评估,
  // 无新写入的仓库永远等不到重建——每个会话首 agent 创建时刷新一次两层索引。
  // 无条件执行:1.6.0 起有效期与 staleAfterDays 无关(过期记忆也要在重建时
  // 移出索引);无过期记忆时重建内容幂等,代价可忽略
  const refreshed = new Set<string>()
  // 0.2.2 事件面:handler 签名从 void 收紧为 undefined | Promise<undefined>
  // ——fire-and-forget 逻辑显式返回 undefined 适配(fix 1.8.0 宿主对齐)
  ctx.on('agent/created', ({ agent }) => {
    const session = agent.session
    try { modes.bindChild(session) } catch { ctx.logger.warn('[dsh-auto-memory] Could not persist the inherited session memory mode') }
    const mode = sessionMode(session)
    const cwd = session.header.cwd
    if (cwd === undefined || mode === 'off') return undefined
    if (refreshed.has(agent.session.id)) return undefined
    refreshed.add(agent.session.id)
    void store.refreshIndex('project', cwd)
    if (mode === 'default' && live.enableUserScope) void store.refreshIndex('user')
    return undefined
  })
  ctx.on('session/disposed', session => { refreshed.delete(session.id); return undefined })

  // 1.10.0 dreaming 建议清单(只建议不执行):门控 ≥24h 且 ≥3 会话结束,
  // 库 <8 条不分析;路由取最近一次 agent 的 provider/model(与固化同源)。
  const dreaming = registerDreaming(ctx, store, rootDir, () => live.autoSummarize)
  let lastRoute: { provider: string, model: string } | undefined
  ctx.on('agent/created', ({ agent }) => {
    if (sessionMode(agent.session) === 'default' && agent.options.provider !== undefined && agent.options.model !== undefined) {
      lastRoute = { provider: agent.options.provider, model: agent.options.model }
    }
    return undefined
  })

  // 唯一注入段:动态 text,每个 step 重组装时按当前 agent 的 cwd 重新求值;
  // 两层均无记忆时返回空串(整段消失,对齐 Claude Code"有记忆才注入")。
  // memory_write/delete 改动 MEMORY.md 后,下一个请求自动带上新索引(无需失效通知)。
  // 注意:0.1.5-rc.2 的 PromptSection 尚无 interpolate 开关(0.1.6-alpha.2 才有),
  // 严格插值下记忆内容含字面 {{ }} 会炸组装 —— 由 renderMemoryIndexText 内部中和;
  // peer 升级到 >=0.1.6 后可改用 interpolate: false 并去掉中和逻辑。
  // 0.9.0:注入经 registerInjectionAudit 包装——注入集合(按会话)变化时追加
  // audit.jsonl(注入审计 #11);返回值即注入文本,审计纯副作用绝不影响注入。
  // 1.3.0(#18):固化 handle 的 getQueryText 传入——注入侧冻结会话词集,
  // 超预算时按相关性截断(词集由 audit 层冻结,KV-safe)
  // 1.4.0 修复(审查 major):传 live 而非冻结 config——设置中心改 maxBytes
  // 后注入预算立即生效(此前传 config 导致设置永不作用于注入路径,重启也不恢复)
  const audit = registerInjectionAudit(store, live, rootDir, consolidation.getQueryText)
  ctx.effect(function* () {
    yield async () => { await audit.flush() }
  }, 'dsh-auto-memory audit drain')
  ctx.systemPrompt.section({
    name: MEMORY_SECTION,
    order: 4000,
    text: context => {
      const session = context.agent?.session
      return audit.text(session?.header.cwd, session?.id, sessionMode(session))
    },
  })
  ctx.on('session/disposed', session => {
    audit.cleanup(session.id)
    consolidation.cleanup(session.id)
    if (sessionMode(session) !== 'default') return
    dreaming.noteSessionEnded()
    dreaming.tryRun(() => lastRoute)
  })
}
