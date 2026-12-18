// 测试期共享设置句柄：走真实的两段式 handle/overrides，而不是偷懒的伪对象。
// 每次 beforeEach 都换一个唯一临时文件，避免测试文件之间/用例之间的覆盖值泄漏。
import { afterEach, beforeEach } from 'vitest'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { attachHubSettings } from '../src/store.ts'
import { createHubSettings } from '../../../packages/core/lib/hub-settings.js'

let testDir: string | undefined

beforeEach(() => {
  testDir = mkdtempSync(join(tmpdir(), 'dsh-auto-memory-hub-settings-'))
  const handle = createHubSettings(join(testDir, 'hub-settings.json'))
  attachHubSettings(handle)
})

afterEach(() => {
  if (testDir !== undefined) {
    rmSync(testDir, { recursive: true, force: true })
    testDir = undefined
  }
})

/** 供个别测试自定义初始默认值（例如 maxBytes: 4096 / autoSummarize: true），用完自动随 beforeEach 重置。 */
export function attachTestHubSettings(defaults: Record<string, unknown>): void {
  if (testDir === undefined) throw new Error('test hub settings not initialized')
  attachHubSettings(createHubSettings(join(testDir, 'hub-settings.json'), { defaults }))
}

export function currentHubSettingsFile(): string {
  if (testDir === undefined) throw new Error('test hub settings not initialized')
  return join(testDir, 'hub-settings.json')
}

export function hubSettingsFileExists(): boolean {
  return testDir !== undefined && existsSync(join(testDir, 'hub-settings.json'))
}
