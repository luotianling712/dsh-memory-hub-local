// dsh-memory-hub-auto-memory — 持久记忆宿主插件（vendor dsh-auto-memory 构建产物 + 2.0.0 拆包封装）。
// 只做命名导出（上游 postmortem 0001：default export 会被 Loader 折叠并丢失 inject）。
//
// 两种调用方式：
//   · 整包 dsh-memory-hub-local 挂载：config 带内部 hubSettings + hubRuntime（运行时可调项只在 hub-settings.json）；
//   · 独立安装：没有 hubSettings 时用 dsh-memory-hub-core/runtime 的共享运行时；
//     本行 Config 的运行时可调字段为旧版兼容（可选、无默认值）：显式给出时作为 profile 默认基线。
// v2.1.0（P0-2）：不再在 before-handoff 自动调用整理 LLM；整理改为用户显式调用 memory_consolidate。
import z from '@deepseek-ai/schemastery'
import { apply as applyHost } from './lib/auto-memory-host.js'
import { AUTO_MEMORY_SETTING_KEYS, HUB_SETTING_FIELDS } from 'dsh-memory-hub-core/hub-settings'
import { acquireHubRuntime, hubRuntimeOfSettings } from 'dsh-memory-hub-core/runtime'

export const name = 'dsh-memory-hub-auto-memory'
export const inject = ['tools', 'systemPrompt', 'webServer']

export const Config = z.object({
  // 锚点
  memoryDir: z.string(),
  // 旧版运行时可调项（deprecated；可选，显式给出时作为独立安装的默认基线）
  maxBytes: z.number(),
  enableUserScope: z.boolean(),
  autoSummarize: z.boolean(),
  autoSummarizeMaxMemories: z.number(),
  autoSummarizeMaxTokens: z.number(),
  minImportance: z.number(),
  staleAfterDays: z.number(),
})

export function apply(ctx, config = {}) {
  if (config?.embeddedInHub === true || (config?.hubSettings !== null && typeof config?.hubSettings?.values === 'function')) {
    // 整包挂载：运行时可调项全部由 hubSettings（hub-settings.json）提供，不再从 profile 注入默认值。
    const runtime = config.hubRuntime
      ?? hubRuntimeOfSettings(config.hubSettings)
      ?? acquireHubRuntime({ memoryDir: typeof config.memoryDir === 'string' && config.memoryDir !== '' ? config.memoryDir : undefined, owner: name })
    return applyHost(ctx, { ...config, hubRuntime: runtime })
  }
  const defaults = {}
  for (const key of AUTO_MEMORY_SETTING_KEYS) {
    if (config[key] !== undefined) defaults[key] = config[key]
  }
  const runtime = acquireHubRuntime({ memoryDir: config.memoryDir, defaults, owner: name })
  return applyHost(ctx, {
    memoryDir: config.memoryDir,
    hubSettings: runtime.settings,
    hubRuntime: runtime,
  })
}
