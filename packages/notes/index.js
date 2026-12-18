// dsh-memory-hub-notes — 本地 Markdown 笔记宿主插件（2.0.0 拆包封装）。
// 整包挂载时 config = { rootDir, embeddedInHub: true }；独立安装时本行 Config 读 rootDir / notes.rootDir。
// 保存笔记根目录的 /api/dsh-note action=set-root 会编辑「当前插件行」的 profile 配置：
//   · 整包挂载时 ctx.fiber.entry 是 id: memory-hub 的整包行，写回其 notes.rootDir（与 1.0.0 相同）；
//   · 独立安装时写回本包行的 notes.rootDir，因此本包 Config 同时接受 notes.rootDir。
import z from '@deepseek-ai/schemastery'
import { apply as applyHost } from './lib/note-host.js'
import { acquireHubRuntime } from 'dsh-memory-hub-core/runtime'

export const name = 'dsh-memory-hub-notes'
export const inject = ['tools', 'systemPrompt', 'webServer']

export const Config = z.object({
  rootDir: z.string().default(''),
  notes: z.object({
    rootDir: z.string().default(''),
  }).default({ rootDir: '' }),
  memoryDir: z.string(),
  skillsDir: z.string(),
})

export function apply(ctx, config = {}) {
  const configured = config?.notes && typeof config.notes.rootDir === 'string' && config.notes.rootDir !== ''
    ? config.notes.rootDir
    : typeof config?.rootDir === 'string'
      ? config.rootDir
      : ''
  const embedded = config?.embeddedInHub === true || (config?.hubSettings !== null && typeof config?.hubSettings?.values === 'function')
  let runtime = config?.hubRuntime
  if (!embedded && !runtime) {
    // 独立安装：登记 notesRootDir 供同进程独立安装的 vault 等使用（不覆盖任何默认值）。
    runtime = acquireHubRuntime({ memoryDir: config?.memoryDir, notesDir: configured !== '' ? configured : undefined, owner: name })
  }
  return applyHost(ctx, {
    rootDir: configured,
    ...(runtime ? { hubRuntime: runtime } : {}),
    ...(typeof config?.memoryDir === 'string' && config.memoryDir !== '' ? { memoryDir: config.memoryDir } : {}),
    ...(typeof config?.skillsDir === 'string' && config.skillsDir !== '' ? { skillsDir: config.skillsDir } : {}),
  })
}
