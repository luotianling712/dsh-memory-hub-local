// 记忆中枢的「设置」旁车文件（<记忆根>/hub-settings.json）——唯一的运行时设置入口。
// 覆盖值存这里（JSON 平铺对象），模块在用到时现读，保存后立即生效。
// 文件缺失/损坏退回默认值；单字段非法丢弃；写入整段在文件锁内完成。
// 兼容旧版：记忆模块曾把覆盖值写在同目录 settings.json，创建时一次性并入并改名为 .migrated。
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'

export const HUB_SETTINGS_FILENAME = 'hub-settings.json'

/**
 * auto-memory 与 hub-settings 共享的字段名（唯一一份名单）。
 * 旧版记忆模块 settings.json 里可能出现的字段也是这同一组（0.4.7 前迁移漏了后两项，现补齐），
 * 迁移时复用本名单；range/校验/默认值只在 HUB_SETTING_FIELDS 里定义一次。
 */
export const AUTO_MEMORY_SETTING_KEYS = Object.freeze([
  'maxBytes', 'minImportance', 'staleAfterDays', 'autoSummarize', 'autoSummarizeMaxMemories',
  'autoSummarizeMaxTokens', 'enableUserScope', 'importSources',
])

/**
 * 可调字段：范围与默认值。
 * kind: integer | boolean | array（字符串数组）。
 */
export const HUB_SETTING_FIELDS = {
  // --- 记忆注入与控制（原记忆模块 settings.json 的字段，已并入） ---
  maxBytes: { kind: 'integer', default: 16384, min: 1024, max: 65536, step: 512, label: '每轮自动带入记忆的大小上限（字节）' },
  enableUserScope: { kind: 'boolean', default: true, label: '启用跨工作区共享的用户记忆' },
  minImportance: { kind: 'integer', default: 4, min: 0, max: 10, step: 1, label: '自动带入记忆的最低重要度（0–10）' },
  staleAfterDays: { kind: 'integer', default: 0, min: 0, max: 3650, step: 1, label: '记忆多少天未更新后不再自动带入（0 = 关闭）' },
  autoSummarize: { kind: 'boolean', default: true, label: '会话结束后自动整理并保存记忆' },
  autoSummarizeMaxMemories: { kind: 'integer', default: 5, min: 1, max: 20, step: 1, label: '每次自动整理最多新增几条记忆' },
  autoSummarizeMaxTokens: { kind: 'integer', default: 2048, min: 64, max: 131072, step: 64, label: '自动整理时单次模型输出上限（token）' },
  importSources: { kind: 'array', default: [], maxItems: 50, maxLen: 1024, label: '从哪些目录导入外部记忆' },
  // --- 记忆写入上限与快照 ---
  memoryBodyChars: { kind: 'integer', default: 2000, min: 200, max: 20000, step: 100, label: '记忆正文上限（字符）' },
  memoryDescriptionChars: { kind: 'integer', default: 160, min: 20, max: 1000, step: 10, label: '记忆描述上限（字符）' },
  memoryTitleChars: { kind: 'integer', default: 80, min: 10, max: 300, step: 10, label: '记忆标题上限（字符）' },
  memoryKeywordCount: { kind: 'integer', default: 5, min: 1, max: 20, step: 1, label: '每条记忆最多几个关键词' },
  memoryKeywordChars: { kind: 'integer', default: 24, min: 4, max: 64, step: 1, label: '单个关键词最长（字符）' },
  snapshotLimit: { kind: 'integer', default: 10, min: 0, max: 50, step: 1, label: '单条记忆被改写前的旧版本保留份数（0 = 不保留）' },
  // --- 记忆自检（recall-check） ---
  // v0.5.0: 自动检查默认只在上下文压缩时触发（低频、原文刚移出窗口）；每轮结束自检默认关，手动 recall_check 始终可用。
  recallEnabled: { kind: 'boolean', default: true, label: '自动检查记忆遗漏的总开关（上下文压缩或自动交接前自动检查；关闭后只剩手动 recall_check）' },
  recallOnTurnEnd: { kind: 'boolean', default: false, label: '每轮回答结束后也自动检查记忆遗漏（默认关；开启后每轮都跑）' },
  recallInjectReminder: { kind: 'boolean', default: true, label: '检查发现遗漏时在下一轮提醒我' },
  recallDedupe: { kind: 'boolean', default: true, label: '同一会话内已提醒过的内容不重复提醒' },
  // --- 数据保险库（防升级覆盖 / 误删导致数据丢失） ---
  backupEnabled: { kind: 'boolean', default: true, label: '自动备份与自动恢复（数据保险库）' },
  backupKeep: { kind: 'integer', default: 10, min: 1, max: 200, step: 1, label: '最近快照最少保留份数（保底，非总数上限）' },
  backupIntervalMinutes: { kind: 'integer', default: 30, min: 1, max: 1440, step: 1, label: '定时备份检查间隔（分钟；与保留范围无关）' },
  backupHourlyHours: { kind: 'integer', default: 24, min: 0, max: 168, step: 1, label: '每小时留 1 份：回看最近多少小时（0 = 关闭）' },
  backupDailyDays: { kind: 'integer', default: 7, min: 0, max: 90, step: 1, label: '每天留 1 份：回看最近多少天（0 = 关闭）' },
  // --- 其他体验参数 ---
  cleanupDays: { kind: 'integer', default: 7, min: 1, max: 3650, step: 1, label: '闲置会话清理：超过多少天没活动就算闲置' },
  sessionListLimit: { kind: 'integer', default: 8, min: 1, max: 50, step: 1, label: '会话列表每页默认显示条数' },
  recallReportLimit: { kind: 'integer', default: 40, min: 10, max: 200, step: 10, label: '自检报告最多列出多少条' },
}

/** 所有字段的默认值。 */
export function hubSettingsDefaults() {
  const out = {}
  for (const [key, spec] of Object.entries(HUB_SETTING_FIELDS)) out[key] = Array.isArray(spec.default) ? [...spec.default] : spec.default
  return out
}

/** 校验单个字段：类型与范围都合法才返回规整后的值，否则 undefined。 */
function validateField(key, value) {
  const spec = HUB_SETTING_FIELDS[key]
  if (spec === undefined) return undefined
  if (spec.kind === 'boolean') return typeof value === 'boolean' ? value : undefined
  if (spec.kind === 'array') {
    if (!Array.isArray(value) || value.length > spec.maxItems) return undefined
    const out = []
    for (const item of value) {
      if (typeof item !== 'string' || item.length === 0 || item.length > spec.maxLen) return undefined
      out.push(item)
    }
    return out
  }
  if (typeof value !== 'number' || !Number.isInteger(value)) return undefined
  if (value < spec.min || value > spec.max) return undefined
  return value
}

/** 给非法值的报错文案。 */
function describeSpec(key) {
  const spec = HUB_SETTING_FIELDS[key]
  if (spec.kind === 'boolean') return `${spec.label} 需为布尔值`
  if (spec.kind === 'array') return `${spec.label} 需为字符串数组（最多 ${spec.maxItems} 项，每项不超过 ${spec.maxLen} 字符）`
  return `${spec.label} 需为 ${spec.min}–${spec.max} 的整数`
}

/**
 * 插件配置（profile patch）给的默认值：只收 HUB_SETTING_FIELDS 里存在的字段，
 * 非法值丢回静态默认。用于让「恢复默认」回到用户写的 profile 配置而非硬编码值。
 */
function configuredDefaults(raw) {
  const out = {}
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const key of Object.keys(HUB_SETTING_FIELDS)) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue
    const value = validateField(key, raw[key])
    if (value !== undefined) out[key] = value
  }
  return out
}

/** 读取旁车文件里的覆盖值（文件缺失/损坏 → 空；只保留合法字段）。 */
export function readHubSettings(file) {
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch {
    return {}
  }
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    return {}
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const out = {}
  for (const key of Object.keys(HUB_SETTING_FIELDS)) {
    const value = validateField(key, parsed[key])
    if (value !== undefined) out[key] = value
  }
  return out
}

/**
 * 旧版记忆 settings.json 一次性迁移：把合法字段并入 hub-settings.json，并把旧文件改名为
 * settings.json.migrated 留档（不删除用户数据）。迁移失败则保留旧文件、内存里仍生效。
 */
function migrateLegacyMemorySettings(legacyFile, hubFile, existingOverrides) {
  let raw
  try {
    raw = readFileSync(legacyFile, 'utf8')
  } catch {
    return existingOverrides
  }
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    return existingOverrides
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return existingOverrides
  const merged = { ...existingOverrides }
  let changed = false
  for (const key of AUTO_MEMORY_SETTING_KEYS) {
    if (merged[key] !== undefined) continue
    const value = validateField(key, parsed[key])
    if (value !== undefined) {
      merged[key] = value
      changed = true
    }
  }
  try {
    mkdirSync(dirname(hubFile), { recursive: true })
    const tmp = `${hubFile}.${process.pid}.migrate.tmp`
    writeFileSync(tmp, `${JSON.stringify(merged, null, 2)}\n`, 'utf8')
    renameSync(tmp, hubFile)
    renameSync(legacyFile, `${legacyFile}.migrated`)
  } catch {
    return merged
  }
  return merged
}

/**
 * 创建设置句柄：内存缓存 + 更新入口 + 变更通知。
 * @param {string} file hub-settings.json 的绝对路径
 * @param {{legacyFile?: string, defaults?: object}} [options]
 *   defaults 是 profile 配置给的初始值（缺省用 HUB_SETTING_FIELDS 里的静态默认）。
 */
export function createHubSettings(file, options = {}) {
  let overrides = readHubSettings(file)
  if (typeof options.legacyFile === 'string' && options.legacyFile !== '') {
    overrides = migrateLegacyMemorySettings(options.legacyFile, file, overrides)
  }
  let baseline = { ...hubSettingsDefaults(), ...configuredDefaults(options.defaults) }
  let current = { ...baseline, ...overrides }
  const listeners = new Set()

  const notify = () => {
    const snapshot = { ...current }
    for (const listener of listeners) {
      try {
        listener(snapshot)
      } catch {}
    }
  }

  return {
    file,
    /** 生效值（默认值 + 覆盖）。 */
    values: () => ({ ...current }),
    /** 仅覆盖层（写进 hub-settings.json 的字段）。 */
    overrides: () => ({ ...overrides }),
    /** 订阅变更（保存后回调）。返回取消订阅函数。 */
    onChange(listener) {
      if (typeof listener === 'function') listeners.add(listener)
      return () => listeners.delete(listener)
    },
    /**
     * v2.0.0：拆包后由共享运行时在插件重载时调用——用新的 profile 配置重算默认基线，
     * 并重读覆盖层；句柄对象本身不变，其他持有它的模块调用 values() 立即看到新值。
     * @param {object} [defaults] profile 配置给的默认值（只收合法字段）
     */
    configure(defaults) {
      baseline = { ...hubSettingsDefaults(), ...configuredDefaults(defaults) }
      overrides = readHubSettings(file)
      current = { ...baseline, ...overrides }
      notify()
      return { ...current }
    },
    /**
     * 校验并保存补丁。值为 null 表示恢复默认（删除覆盖）。
     * 任一字段非法则整体不写并返回 { ok:false, error }。
     * @returns {Promise<{ok:true, values:object}|{ok:false, status:number, error:string}>}
     */
    async update(patch) {
      if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
        return { ok: false, status: 400, error: 'patch 必须是对象' }
      }
      const entries = Object.entries(patch)
      if (entries.length === 0) return { ok: false, status: 400, error: '没有可保存的设置字段' }
      for (const [key] of entries) {
        if (!(key in HUB_SETTING_FIELDS)) {
          return { ok: false, status: 400, error: `未知设置项：${key}` }
        }
      }
      for (const [key, raw] of entries) {
        if (raw === null) continue
        if (validateField(key, raw) === undefined) {
          return { ok: false, status: 400, error: describeSpec(key) }
        }
      }
      try {
        mkdirSync(dirname(file), { recursive: true })
        await withFileLock(file, async () => {
          const nextOverrides = readHubSettings(file)
          for (const [key, raw] of entries) {
            if (raw === null) delete nextOverrides[key]
            else nextOverrides[key] = validateField(key, raw)
          }
          await writeFileAtomic(file, `${JSON.stringify(nextOverrides, null, 2)}\n`, { mode: 384, dirMode: 448 })
          overrides = nextOverrides
          current = { ...baseline, ...overrides }
        })
        notify()
        return { ok: true, values: { ...current } }
      } catch (error) {
        return { ok: false, status: 500, error: `写入失败：${error instanceof Error ? error.message : String(error)}` }
      }
    },
  }
}
