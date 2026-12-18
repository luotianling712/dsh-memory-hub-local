// dsh-memory-hub-auto-handoff — 自动会话交接宿主插件（2.0.0 拆包封装；v2.1.0 统一设置源）。
// 整包挂载时 config = { hubRuntime, hubSettings, embeddedInHub: true }；
// 独立安装时本行 Config 只保留 memoryDir 锚点；旧版的 enabled/thresholdRatio/thresholdTokens/cooldownMs
// 仍作为可选兼容字段接收（只作为本子包显式配置的默认基线），运行时可变项一律由共享 hub-settings 提供。
import z from '@deepseek-ai/schemastery'
import { apply as applyHost } from './lib/auto-handoff-host.js'
import { acquireHubRuntime, hubRuntimeOfSettings } from 'dsh-memory-hub-core/runtime'

export const name = 'dsh-memory-hub-auto-handoff'
export const inject = ['tools', 'systemPrompt', 'webServer']

export const Config = z.object({
  memoryDir: z.string(),
  // 已废弃（旧 profile 兼容）：显式给出时仅作为独立安装的默认基线
  enabled: z.boolean(),
  thresholdRatio: z.number(),
  thresholdTokens: z.number(),
  cooldownMs: z.number(),
})

export function apply(ctx, config = {}) {
  const embedded = config?.embeddedInHub === true
  // v2.0.1：与同记忆根的 recall-check 共用运行时事件，交接前先让它自检一次。
  let runtime = config?.hubRuntime
  if (!runtime && typeof config?.hubSettings?.values === 'function') runtime = hubRuntimeOfSettings(config.hubSettings)
  if (!runtime) {
    const defaults = {}
    if (config.enabled !== undefined) defaults.handoffEnabled = config.enabled
    if (config.thresholdRatio !== undefined) defaults.handoffThresholdRatio = config.thresholdRatio
    if (config.thresholdTokens !== undefined) defaults.handoffThresholdTokens = config.thresholdTokens
    if (config.cooldownMs !== undefined) defaults.handoffCooldownMs = config.cooldownMs
    runtime = acquireHubRuntime({
      memoryDir: typeof config?.memoryDir === 'string' ? config.memoryDir : undefined,
      defaults,
      owner: name,
    })
  }
  const hubSettings = config?.hubSettings && typeof config.hubSettings.values === 'function' ? config.hubSettings : runtime.settings
  return applyHost(ctx, { hubSettings, hubRuntime: runtime, embeddedInHub: embedded })
}
