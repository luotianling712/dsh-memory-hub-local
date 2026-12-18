// 测试期桥接：生产构建时 tsdown 把 './hub-settings.js' 标为 external，运行时由
// packages/auto-memory/lib/auto-memory-host.js 的改写指向 dsh-memory-hub-core/hub-settings。
// 但 vendor 的 vitest 直接跑 src/*.ts，需要同一份真实 schema（默认值/字段名/范围），
// 否则空类型桩会让 Config/HUB_SETTING_FIELDS 在 import 时崩溃。这里只供测试与类型使用。
export {
  AUTO_MEMORY_SETTING_KEYS,
  HUB_SETTING_FIELDS,
} from '../../../packages/core/lib/hub-settings.js'

export interface HubSettingFieldSpec {
  readonly kind: string
  readonly default: unknown
  readonly min?: number
  readonly max?: number
  readonly step?: number
  readonly label?: string
}
