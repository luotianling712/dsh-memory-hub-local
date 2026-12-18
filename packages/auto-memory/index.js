// dsh-memory-hub-auto-memory — 持久记忆宿主插件（vendor dsh-auto-memory 构建产物 + 2.0.0 拆包封装）。
// 只做命名导出（上游 postmortem 0001：default export 会被 Loader 折叠并丢失 inject）。
//
// 两种调用方式：
//   · 整包 dsh-memory-hub-local 挂载：config 带内部 hubSettings + 已合并的 memoryConfig 字段；
//   · 独立安装：没有 hubSettings 时用 dsh-memory-hub-core/runtime 的共享运行时，
//     本行 Config 的 7 个共享字段作为 hub-settings 的默认基线。
import z from '@deepseek-ai/schemastery'
import applyHost from './lib/auto-memory-host.js'
import { AUTO_MEMORY_SETTING_KEYS, HUB_SETTING_FIELDS } from 'dsh-memory-hub-core/hub-settings'
import { acquireHubRuntime, hubRuntimeOfSettings, onHubRuntimeEvent } from 'dsh-memory-hub-core/runtime'

export const name = 'dsh-memory-hub-auto-memory'
export const inject = ['tools', 'systemPrompt', 'webServer']

export const Config = z.object({
  maxBytes: z.number().default(HUB_SETTING_FIELDS.maxBytes.default),
  memoryDir: z.string(),
  enableUserScope: z.boolean().default(HUB_SETTING_FIELDS.enableUserScope.default),
  autoSummarize: z.boolean().default(HUB_SETTING_FIELDS.autoSummarize.default),
  autoSummarizeMaxMemories: z.number().default(HUB_SETTING_FIELDS.autoSummarizeMaxMemories.default),
  autoSummarizeMaxTokens: z.number().default(HUB_SETTING_FIELDS.autoSummarizeMaxTokens.default),
  minImportance: z.number().default(HUB_SETTING_FIELDS.minImportance.default),
  staleAfterDays: z.number().default(HUB_SETTING_FIELDS.staleAfterDays.default),
})

function isEmbedded(config) {
  return config?.embeddedInHub === true || (config?.hubSettings !== null && typeof config?.hubSettings?.values === 'function')
}

/** v2.0.2：把 vendor 的「agent/disposed 才整理」补上「自动交接前」这个真实会话结束点。 */
function withBeforeHandoffHooks(config, runtime) {
  return {
    ...config,
    onBeforeHandoff: (handler) => onHubRuntimeEvent(runtime, 'before-handoff', handler),
  }
}

export function apply(ctx, config = {}) {
  if (isEmbedded(config)) {
    // 整包传入的是 1.0.0 index.js 组装好的 memoryConfig + hubSettings；交给 vendor 宿主，并挂上交接前钩子。
    const runtime = config.hubRuntime
      ?? hubRuntimeOfSettings(config.hubSettings)
      ?? acquireHubRuntime({ memoryDir: typeof config.memoryDir === 'string' && config.memoryDir !== '' ? config.memoryDir : undefined, owner: name })
    return applyHost(ctx, withBeforeHandoffHooks({ ...config, hubRuntime: runtime }, runtime))
  }
  const defaults = {}
  for (const key of AUTO_MEMORY_SETTING_KEYS) {
    if (config[key] !== undefined) defaults[key] = config[key]
  }
  const runtime = acquireHubRuntime({ memoryDir: config.memoryDir, defaults, owner: name })
  return applyHost(ctx, withBeforeHandoffHooks({
    maxBytes: defaults.maxBytes ?? HUB_SETTING_FIELDS.maxBytes.default,
    memoryDir: config.memoryDir,
    enableUserScope: defaults.enableUserScope ?? HUB_SETTING_FIELDS.enableUserScope.default,
    autoSummarize: defaults.autoSummarize ?? HUB_SETTING_FIELDS.autoSummarize.default,
    autoSummarizeMaxMemories: defaults.autoSummarizeMaxMemories ?? HUB_SETTING_FIELDS.autoSummarizeMaxMemories.default,
    autoSummarizeMaxTokens: defaults.autoSummarizeMaxTokens ?? HUB_SETTING_FIELDS.autoSummarizeMaxTokens.default,
    minImportance: defaults.minImportance ?? HUB_SETTING_FIELDS.minImportance.default,
    staleAfterDays: defaults.staleAfterDays ?? HUB_SETTING_FIELDS.staleAfterDays.default,
    hubSettings: runtime.settings,
  }, runtime))
}
