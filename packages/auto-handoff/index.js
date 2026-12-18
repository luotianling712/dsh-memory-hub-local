// dsh-memory-hub-auto-handoff — 自动会话交接宿主插件（2.0.0 拆包封装）。
// 整包挂载时 config = { enabled, thresholdRatio, thresholdTokens, cooldownMs, settingsDir: memoryRootDir, embeddedInHub: true }；
// 独立安装时 settingsDir 取本行 memoryDir 解析出的记忆根。
import z from '@deepseek-ai/schemastery'
import { apply as applyHost } from './lib/auto-handoff-host.js'
import { acquireHubRuntime, hubRuntimeOfSettings, resolveMemoryRoot } from 'dsh-memory-hub-core/runtime'

export const name = 'dsh-memory-hub-auto-handoff'
export const inject = ['tools', 'systemPrompt', 'webServer']

export const Config = z.object({
  enabled: z.boolean().default(true),
  thresholdRatio: z.number().default(0.5),
  thresholdTokens: z.number().default(0),
  cooldownMs: z.number().default(600000),
  memoryDir: z.string(),
})

export function apply(ctx, config = {}) {
  const embedded = config?.embeddedInHub === true
  // v2.0.1：与同记忆根的 recall-check 共用运行时事件，交接前先让它自检一次。
  let runtime = config?.hubRuntime
  if (!runtime && typeof config?.hubSettings?.values === 'function') runtime = hubRuntimeOfSettings(config.hubSettings)
  if (!runtime) runtime = acquireHubRuntime({ memoryDir: typeof config?.memoryDir === 'string' ? config.memoryDir : undefined, owner: name })
  const settingsDir = embedded && typeof config.settingsDir === 'string' && config.settingsDir !== ''
    ? config.settingsDir
    : (runtime?.memoryRootDir || resolveMemoryRoot(config?.memoryDir))
  return applyHost(ctx, {
    enabled: config?.enabled !== false,
    thresholdRatio: config?.thresholdRatio ?? 0.5,
    thresholdTokens: config?.thresholdTokens ?? 0,
    cooldownMs: config?.cooldownMs ?? 600000,
    settingsDir,
    hubRuntime: runtime,
  })
}
