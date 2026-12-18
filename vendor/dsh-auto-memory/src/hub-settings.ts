// 类型桩：真实的 ./hub-settings.js 是 dsh-memory-hub-local 包的设置模块（与编译后的自动记忆宿主文件同目录）。
// tsdown 配置把 './hub-settings.js' 标为 external：本文件只提供类型，不会打进 lib/index.js；
// 产物保留 import { AUTO_MEMORY_SETTING_KEYS, HUB_SETTING_FIELDS } from "./hub-settings.js"。
export const AUTO_MEMORY_SETTING_KEYS: readonly string[] = []
export interface HubSettingFieldSpec {
  readonly kind: string
  readonly default: unknown
  readonly min?: number
  readonly max?: number
  readonly step?: number
  readonly label?: string
}
export const HUB_SETTING_FIELDS: Record<string, HubSettingFieldSpec> = {}
