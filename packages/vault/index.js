// dsh-memory-hub-vault — 数据保险库宿主插件（2.0.0 拆包封装）。
// 整包挂载时收到 1.0.0 index.js 组装的 vaultConfig（含 hubSettings / pluginVersion / dshHome 等内部字段）；
// 独立安装时由本行 Config + 共享运行时拼出同样的配置。
import z from '@deepseek-ai/schemastery'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import applyHost, { resolveUserDataDir } from './lib/vault-host.js'
import { acquireHubRuntime, readOwnVersion, resolveNotesRoot } from 'dsh-memory-hub-core/runtime'

export { resolveUserDataDir } from './lib/vault-host.js'

export const name = 'dsh-memory-hub-vault'
export const inject = ['tools', 'systemPrompt', 'webServer']

export const Config = z.object({
  memoryDir: z.string(),
  notesDir: z.string().default(''),
  vaultDir: z.string().default(''),
  userDataDir: z.string().default(''),
  full: z.boolean().default(false),
})

export function apply(ctx, config = {}) {
  if (config?.embeddedInHub === true || (config?.hubSettings !== null && typeof config?.hubSettings?.values === 'function')) {
    return applyHost(ctx, config)
  }
  const runtime = acquireHubRuntime({
    memoryDir: config.memoryDir,
    notesDir: typeof config.notesDir === 'string' && config.notesDir.trim() !== '' ? config.notesDir.trim() : undefined,
    owner: name,
  })
  const notesDir = typeof config.notesDir === 'string' && config.notesDir.trim() !== ''
    ? resolveNotesRoot(ctx, config.notesDir)
    : (runtime.notesRootDir || resolveNotesRoot(ctx, ''))
  return applyHost(ctx, {
    memoryDir: runtime.memoryRootDir,
    notesDir,
    dshHome: resolveDshHome(),
    vaultDir: typeof config.vaultDir === 'string' ? config.vaultDir.trim() : '',
    userDataDir: resolveUserDataDir(config.userDataDir),
    full: config.full === true,
    pluginVersion: readOwnVersion(import.meta.url),
    hubSettings: runtime.settings,
  })
}
