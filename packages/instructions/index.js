// dsh-memory-hub-instructions — AGENTS.md 指令编辑宿主插件（2.0.0 拆包封装）。
// 无配置字段、不依赖共享设置；整包与独立安装都用同一个 apply。
import { apply as applyHost } from './lib/instructions-host.js'

export const name = 'dsh-memory-hub-instructions'
export const inject = ['tools', 'systemPrompt', 'webServer']

export function apply(ctx) {
  return applyHost(ctx)
}
