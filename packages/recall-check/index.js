// dsh-memory-hub-recall-check — 记忆完整性自检宿主插件（2.0.0 拆包封装）。
// 整包挂载时 config 已带内部 hubSettings 与合并后的 recallConfig；
// 独立安装时由共享运行时取得 hub-settings，并把本行配置映射为对应字段的默认基线。
import z from '@deepseek-ai/schemastery'
import { apply as applyHost } from './lib/recall-check-host.js'
import { HUB_SETTING_FIELDS } from 'dsh-memory-hub-core/hub-settings'
import { acquireHubRuntime, hubRuntimeOfSettings } from 'dsh-memory-hub-core/runtime'

export const name = 'dsh-memory-hub-recall-check'
export const inject = ['tools', 'systemPrompt', 'webServer']

export const Config = z.object({
  enabled: z.boolean().default(true),
  reportLimit: z.number().default(HUB_SETTING_FIELDS.recallReportLimit.default),
  injectReminder: z.boolean().default(true),
  dedupe: z.boolean().default(true),
  memoryDir: z.string(),
  notesDir: z.string(),
})

export function apply(ctx, config = {}) {
  if (config?.embeddedInHub === true || (config?.hubSettings !== null && typeof config?.hubSettings?.values === 'function')) {
    // 整包挂载：由 hubSettings 句柄反查共享运行时（用于注册 before-handoff 自检钩子）
    const runtime = hubRuntimeOfSettings(config.hubSettings)
      ?? acquireHubRuntime({ memoryDir: typeof config.memoryDir === 'string' && config.memoryDir !== '' ? config.memoryDir : undefined, owner: name })
    return applyHost(ctx, { ...config, hubRuntime: runtime })
  }
  const enabled = config.enabled !== false
  const reportLimit = Number(config.reportLimit ?? HUB_SETTING_FIELDS.recallReportLimit.default)
  const injectReminder = config.injectReminder !== false
  const dedupe = config.dedupe !== false
  const runtime = acquireHubRuntime({
    memoryDir: config.memoryDir,
    notesDir: typeof config.notesDir === 'string' && config.notesDir !== '' ? config.notesDir : undefined,
    owner: name,
    defaults: {
      recallEnabled: enabled,
      recallReportLimit: reportLimit,
      recallInjectReminder: injectReminder,
      recallDedupe: dedupe,
    },
  })
  return applyHost(ctx, {
    enabled,
    reportLimit,
    injectReminder,
    dedupe,
    memoryDir: typeof config.memoryDir === 'string' && config.memoryDir !== '' ? config.memoryDir : runtime.memoryRootDir,
    notesDir: typeof config.notesDir === 'string' && config.notesDir !== '' ? config.notesDir : (runtime.notesRootDir || ''),
    hubSettings: runtime.settings,
    hubRuntime: runtime,
  })
}
