/**
 * 共享设置接入测试（v2.1.0 架构）。
 *
 * 上游 1.x 的 src/settings.ts（旧 settings.json 旁车 + 白名单读写）在本仓库 0.4.7 已删除，
 * 运行时可调项统一由 dsh-memory-hub-core 的 hub-settings 句柄提供（setup-hub-settings.ts 为每个测试用例挂真实句柄）。
 * 这里覆盖 auto-memory 与 hub-settings 的契约：Config 默认值来自同一份 schema、update 只写 patch 字段、
 * null 恢复默认、非法值整体拒绝、memorySettingsOverrides 只暴露 auto-memory 字段。
 */
import { describe, expect, it } from 'vitest'
import { Config } from '../src/index.ts'
import { requireHubSettings, memorySettingsOverrides } from '../src/store.ts'
import { AUTO_MEMORY_SETTING_KEYS, HUB_SETTING_FIELDS } from '../src/hub-settings.ts'

describe('共享设置句柄（hub-settings）', () => {
  it('Config 默认值来自共享 schema：maxBytes 16384、autoSummarize 默认关、importSources 为空', () => {
    const current = Config({} as never)
    expect(current.maxBytes).toBe(HUB_SETTING_FIELDS.maxBytes.default)
    expect(current.maxBytes).toBe(16_384)
    expect(current.autoSummarize).toBe(false)
    expect(current.autoSummarizeMaxMemories).toBe(5)
    expect(current.autoSummarizeMaxTokens).toBe(2048)
    expect(HUB_SETTING_FIELDS.importSources.default).toEqual([])
    expect(current.enableUserScope).toBe(true)
  })

  it('Config 仍可接收旧 profile 可调项（仅兼容解析；运行时权威在 hub-settings）', () => {
    expect(Config({ maxBytes: 4096 } as never).maxBytes).toBe(4096)
    expect(Config({ autoSummarize: true } as never).autoSummarize).toBe(true)
  })

  it('update 只写 patch 出现的 key 并立即生效；null 只恢复该字段默认', async () => {
    const hub = requireHubSettings()
    const first = await hub.update({ maxBytes: 4096 })
    expect(first.ok).toBe(true)
    expect(hub.values().maxBytes).toBe(4096)
    expect(memorySettingsOverrides()).toEqual({ maxBytes: 4096 })

    const second = await hub.update({ minImportance: 2 })
    expect(second.ok).toBe(true)
    expect(hub.values().maxBytes).toBe(4096)
    expect(hub.values().minImportance).toBe(2)
    expect(memorySettingsOverrides()).toEqual({ maxBytes: 4096, minImportance: 2 })

    const reset = await hub.update({ maxBytes: null })
    expect(reset.ok).toBe(true)
    expect(hub.values().maxBytes).toBe(HUB_SETTING_FIELDS.maxBytes.default)
    expect(hub.values().minImportance).toBe(2)
    expect(memorySettingsOverrides()).toEqual({ minImportance: 2 })
  })

  it('越界/类型错误/未知字段整体拒绝，已有覆盖不被改写', async () => {
    const hub = requireHubSettings()
    await hub.update({ maxBytes: 4096 })
    for (const patch of [{ maxBytes: 1 }, { maxBytes: 4096.5 }, { maxBytes: 'big' }, { unknownField: 1 }, { autoSummarize: 'yes' }]) {
      const result = await hub.update(patch as never)
      expect(result.ok, JSON.stringify(patch)).toBe(false)
      expect(hub.values().maxBytes).toBe(4096)
      expect(memorySettingsOverrides()).toEqual({ maxBytes: 4096 })
    }
  })

  it('memorySettingsOverrides 只暴露 auto-memory 可调字段，别的模块字段不泄露', async () => {
    const hub = requireHubSettings()
    await hub.update({ maxBytes: 4096, cleanupDays: 12 })
    expect(Object.keys(memorySettingsOverrides())).toEqual(['maxBytes'])
    expect([...AUTO_MEMORY_SETTING_KEYS].sort()).toEqual([
      'autoSummarize', 'autoSummarizeMaxMemories', 'autoSummarizeMaxTokens', 'enableUserScope',
      'importSources', 'maxBytes', 'minImportance', 'staleAfterDays',
    ])
  })
})
