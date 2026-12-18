// dsh-memory-hub-session-history — 会话历史检索宿主插件（2.0.0 拆包封装）。
// 依赖宿主可选服务 sessionQuery；整包挂载时直接收 hubSettings，独立安装时由共享运行时提供。
import z from '@deepseek-ai/schemastery'
import { apply as applyHost } from './lib/session-history-host.js'
import { acquireHubRuntime } from 'dsh-memory-hub-core/runtime'

export const name = 'dsh-memory-hub-session-history'
export const inject = ['tools', 'systemPrompt', 'webServer']

export const Config = z.object({
  memoryDir: z.string(),
})

export function apply(ctx, config = {}) {
  if (config?.embeddedInHub === true || (config?.hubSettings !== null && typeof config?.hubSettings?.values === 'function')) {
    return applyHost(ctx, config)
  }
  const runtime = acquireHubRuntime({ memoryDir: config?.memoryDir, owner: name })
  return applyHost(ctx, { hubSettings: runtime.settings })
}
