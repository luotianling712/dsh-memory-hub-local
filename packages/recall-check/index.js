// dsh-memory-hub-recall-check — 记忆完整性自检宿主插件（2.0.0 拆包封装；v2.1.0 统一设置源）。
// 整包挂载时 config 已带内部 hubSettings 与 hubRuntime（运行时可调项只在 hub-settings.json）；
// 独立安装时由共享运行时取得 hub-settings；本行旧版可调字段仅作为可选兼容输入（显式给出时为默认基线）。
import z from '@deepseek-ai/schemastery'
import { apply as applyHost } from './lib/recall-check-host.js'
import { acquireHubRuntime, hubRuntimeOfSettings } from 'dsh-memory-hub-core/runtime'

export const name = 'dsh-memory-hub-recall-check'
export const inject = ['tools', 'systemPrompt', 'webServer', 'llm', 'agents']

export const Config = z.object({
  memoryDir: z.string(),
  notesDir: z.string(),
  // 已废弃（旧 profile 兼容）：显式给出时仅作为独立安装的默认基线
  enabled: z.boolean(),
  reportLimit: z.number(),
  injectReminder: z.boolean(),
  dedupe: z.boolean(),
})

export function apply(ctx, config = {}) {
  if (config?.embeddedInHub === true || (config?.hubSettings !== null && typeof config?.hubSettings?.values === 'function')) {
    // 整包挂载：由 hubSettings 句柄反查共享运行时（用于注册 before-handoff 自检钩子）。
    const runtime = config.hubRuntime
      ?? hubRuntimeOfSettings(config.hubSettings)
      ?? acquireHubRuntime({ memoryDir: typeof config.memoryDir === 'string' && config.memoryDir !== '' ? config.memoryDir : undefined, owner: name })
    return applyHost(ctx, { ...config, hubRuntime: runtime })
  }
  const defaults = {}
  if (config.enabled !== undefined) defaults.recallEnabled = config.enabled
  if (config.reportLimit !== undefined) defaults.recallReportLimit = config.reportLimit
  if (config.injectReminder !== undefined) defaults.recallInjectReminder = config.injectReminder
  if (config.dedupe !== undefined) defaults.recallDedupe = config.dedupe
  const runtime = acquireHubRuntime({
    memoryDir: config.memoryDir,
    notesDir: typeof config.notesDir === 'string' && config.notesDir !== '' ? config.notesDir : undefined,
    owner: name,
    defaults,
  })
  return applyHost(ctx, {
    memoryDir: typeof config.memoryDir === 'string' && config.memoryDir !== '' ? config.memoryDir : runtime.memoryRootDir,
    notesDir: typeof config.notesDir === 'string' && config.notesDir !== '' ? config.notesDir : (runtime.notesRootDir || ''),
    hubSettings: runtime.settings,
    hubRuntime: runtime,
  })
}
