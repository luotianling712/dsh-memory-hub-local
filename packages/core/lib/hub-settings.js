// 记忆中枢的「设置」旁车文件（<记忆根>/hub-settings.json）——唯一的运行时设置入口。
// 覆盖值存这里（JSON 平铺对象），模块在用到时现读，保存后立即生效。
// 文件缺失/损坏退回默认值；单字段非法丢弃；写入整段在文件锁内完成。
// 兼容旧版：记忆模块曾把覆盖值写在同目录 settings.json，创建时一次性并入并改名为 .migrated。
// v2.1.0：GET 可给出 overrides / defaults / sources；旧版「整表保存」留下的默认值在迁移中清掉。
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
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
 * kind: integer | number | boolean | array（字符串数组）。
 */
export const HUB_SETTING_FIELDS = {
  // --- 记忆注入与控制（原记忆模块 settings.json 的字段，已并入） ---
  maxBytes: { kind: 'integer', default: 16384, min: 1024, max: 65536, step: 512, label: '每轮自动带入记忆的大小上限（字节）' },
  enableUserScope: { kind: 'boolean', default: true, label: '启用跨工作区共享的用户记忆' },
  minImportance: { kind: 'integer', default: 7, min: 0, max: 10, step: 1, label: '自动带入记忆的最低重要度（0–10）' },
  staleAfterDays: { kind: 'integer', default: 30, min: 0, max: 3650, step: 1, label: '记忆多少天未更新后不再自动带入（0 = 关闭）' },
  // v2.1.0（P0-2）：不再在交接前/会话结束时偷偷发第二次 LLM 请求。默认关；开启后仅供用户显式要求时调用 memory_consolidate。
  autoSummarize: { kind: 'boolean', default: false, label: '允许手动整理记忆（默认关；不再自动触发，只在明确要求整理时运行）' },
  autoSummarizeMaxMemories: { kind: 'integer', default: 5, min: 1, max: 20, step: 1, label: '每次手动整理最多新增几条记忆' },
  autoSummarizeMaxTokens: { kind: 'integer', default: 2048, min: 64, max: 131072, step: 64, label: '手动整理时单次模型输出上限（token）' },
  importSources: { kind: 'array', default: [], maxItems: 50, maxLen: 1024, label: '从哪些目录导入外部记忆' },
  // --- 记忆写入上限与快照 ---
  memoryBodyChars: { kind: 'integer', default: 2000, min: 200, max: 20000, step: 100, label: '记忆正文上限（字符）' },
  memoryDescriptionChars: { kind: 'integer', default: 160, min: 20, max: 1000, step: 10, label: '记忆描述上限（字符）' },
  memoryTitleChars: { kind: 'integer', default: 80, min: 10, max: 300, step: 10, label: '记忆标题上限（字符）' },
  memoryKeywordCount: { kind: 'integer', default: 5, min: 1, max: 20, step: 1, label: '每条记忆最多几个关键词' },
  memoryKeywordChars: { kind: 'integer', default: 24, min: 4, max: 64, step: 1, label: '单个关键词最长（字符）' },
  snapshotLimit: { kind: 'integer', default: 10, min: 0, max: 50, step: 1, label: '单条记忆被改写前的旧版本保留份数（0 = 不保留）' },
  // --- 记忆自检（recall-check） ---
  // v2.6.1: 准确性优先——每轮回答结束即自动检查（原文还在上下文里），默认开；上下文压缩后与自动交接前自检仍保留作兜底/补充。
  recallEnabled: { kind: 'boolean', default: true, label: '自动检查记忆遗漏的总开关（每轮回答结束后、上下文压缩或自动交接前自动检查；关闭后只剩手动 recall_check）' },
  recallOnTurnEnd: { kind: 'boolean', default: true, label: '每轮回答结束后也自动检查记忆遗漏（默认开；每轮都跑，可显式关闭）' },
  recallInjectReminder: { kind: 'boolean', default: true, label: '检查发现遗漏时在下一轮提醒我' },
  recallDedupe: { kind: 'boolean', default: true, label: '同一会话内已提醒过的内容不重复提醒' },
  autoWriteEnabled: { kind: 'boolean', default: true, label: '轮末自动把值得保留的结论写入记忆、笔记或 skill（默认开；开启后每轮结束调用一次模型）' },
  autoWriteTargets: { kind: 'array', default: ['memory', 'notes', 'skills'], maxItems: 50, maxLen: 1024, label: '自动写入的目标载体（memory / notes / skills）' },
  autoWriteMaxItems: { kind: 'integer', default: 1, min: 1, max: 10, step: 1, label: '每次自动写入最多几条' },
  autoWriteDebugEnabled: { kind: 'boolean', default: true, label: '把自动写入的每轮诊断写入 auto-write-debug.log（排障用；关闭后不再写日志文件）' },
  // --- 自动交接（v2.1.0 起从 profile Config / handoff.json 收进统一设置） ---
  handoffEnabled: { kind: 'boolean', default: true, label: '启用自动交接（达到阈值时提醒模型写交接单并换新会话）' },
  handoffThresholdRatio: { kind: 'number', default: 0.5, min: 0.01, max: 1, step: 0.01, label: '上下文用到多少比例时触发交接（0.01–1）' },
  handoffThresholdTokens: { kind: 'integer', default: 0, min: 0, max: 100000000, step: 1000, label: '上下文达到多少 token 时触发交接（0 = 只用比例阈值）' },
  handoffCooldownMs: { kind: 'integer', default: 600000, min: 0, max: 86400000, step: 1000, label: '同一会话两次交接提醒的最小间隔（毫秒）' },
  // --- 数据保险库（防升级覆盖 / 误删导致数据丢失） ---
  backupEnabled: { kind: 'boolean', default: true, label: '自动备份与自动恢复（数据保险库）' },
  backupKeep: { kind: 'integer', default: 10, min: 1, max: 200, step: 1, label: '最近快照最少保留份数（保底，非总数上限）' },
  backupIntervalMinutes: { kind: 'integer', default: 30, min: 1, max: 1440, step: 1, label: '定时备份检查间隔（分钟；与保留范围无关）' },
  backupHourlyHours: { kind: 'integer', default: 6, min: 0, max: 168, step: 1, label: '每小时留 1 份：回看最近多少小时（0 = 关闭）' },
  backupDailyDays: { kind: 'integer', default: 3, min: 0, max: 90, step: 1, label: '每天留 1 份：回看最近多少天（0 = 关闭）' },
  // --- 其他体验参数 ---
  cleanupDays: { kind: 'integer', default: 7, min: 1, max: 3650, step: 1, label: '闲置会话清理：超过多少天没活动就算闲置' },
  sessionListLimit: { kind: 'integer', default: 8, min: 1, max: 50, step: 1, label: '会话列表每页默认显示条数' },
  recallReportLimit: { kind: 'integer', default: 40, min: 10, max: 200, step: 10, label: '自检报告最多列出多少条' },
}

/** v2.0.2 的静态默认值快照：只用于 v2.1.0 一次性迁移时识别「整表保存」冻结的旧默认值。 */
export const HUB_SETTING_DEFAULTS_V202 = Object.freeze({
  maxBytes: 16384,
  enableUserScope: true,
  minImportance: 4,
  staleAfterDays: 0,
  autoSummarize: true,
  autoSummarizeMaxMemories: 5,
  autoSummarizeMaxTokens: 2048,
  importSources: [],
  memoryBodyChars: 2000,
  memoryDescriptionChars: 160,
  memoryTitleChars: 80,
  memoryKeywordCount: 5,
  memoryKeywordChars: 24,
  snapshotLimit: 10,
  recallEnabled: true,
  recallOnTurnEnd: false,
  recallInjectReminder: true,
  recallDedupe: true,
  backupEnabled: true,
  backupKeep: 10,
  backupIntervalMinutes: 30,
  backupHourlyHours: 24,
  backupDailyDays: 7,
  cleanupDays: 7,
  sessionListLimit: 8,
  recallReportLimit: 40,
  handoffEnabled: true,
  handoffThresholdRatio: 0.5,
  handoffThresholdTokens: 0,
  handoffCooldownMs: 600000,
})

/** 所有字段的默认值。 */
export function hubSettingsDefaults() {
  const out = {}
  for (const [key, spec] of Object.entries(HUB_SETTING_FIELDS)) out[key] = Array.isArray(spec.default) ? [...spec.default] : spec.default
  return out
}

function cloneValue(value) {
  return Array.isArray(value) ? [...value] : value
}

function sameValue(a, b) {
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => item === b[index])
  }
  return a === b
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
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  if (spec.kind === 'integer' && !Number.isInteger(value)) return undefined
  if (value < spec.min || value > spec.max) return undefined
  return value
}

/** 给非法值的报错文案。 */
function describeSpec(key) {
  const spec = HUB_SETTING_FIELDS[key]
  if (spec.kind === 'boolean') return `${spec.label} 需为布尔值`
  if (spec.kind === 'array') return `${spec.label} 需为字符串数组（最多 ${spec.maxItems} 项，每项不超过 ${spec.maxLen} 字符）`
  return `${spec.label} 需为 ${spec.min}–${spec.max} 的${spec.kind === 'integer' ? '整数' : '数字'}`
}

/**
 * 插件配置（profile patch）给的默认值：只收 HUB_SETTING_FIELDS 里存在的字段，
 * 非法值丢回静态默认。用于让「恢复默认」回到用户写的 profile 配置而非硬编码值。
 * v2.1.0：整包不再把运行时可调项当 profile 默认值；此入口保留给独立子包与兼容 API。
 */
function configuredDefaults(raw) {
  const out = {}
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const key of Object.keys(HUB_SETTING_FIELDS)) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue
    const value = validateField(key, raw[key])
    if (value !== undefined) out[key] = cloneValue(value)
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
    if (value !== undefined) out[key] = cloneValue(value)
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
      merged[key] = cloneValue(value)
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

// ---------------------------------------------------------------------------
// v2.1.0 一次性迁移：P0-1（清掉整表保存冻结的默认值）+ P0-3（profile 旧运行时可调项、
// handoff.json 旧覆盖层 → 统一并入 hub-settings.json）。由固定 migration id 标记，只跑一次。
// ---------------------------------------------------------------------------

/** 迁移标记 id（固定值，不随包版本变化；以后有新迁移另加 id）。 */
export const HUB_SETTINGS_MIGRATION_ID = 'v2.1.0-settings-source-unification'
export const HUB_SETTINGS_MIGRATION_TAG = '2.1.0'
export const HUB_SETTINGS_MIGRATION_OUTPUTS = Object.freeze({
  hubBackupSuffix: `.pre-${HUB_SETTINGS_MIGRATION_TAG}.bak`,
  handoffBackupSuffix: `.pre-${HUB_SETTINGS_MIGRATION_TAG}.bak`,
  marker: 'hub-settings.migrations.json',
})

const HANDOFF_LEGACY_FIELDS = Object.freeze([
  ['enabled', 'handoffEnabled'],
  ['thresholdRatio', 'handoffThresholdRatio'],
  ['thresholdTokens', 'handoffThresholdTokens'],
  ['cooldownMs', 'handoffCooldownMs'],
])

/** 迁移标记/审计文件路径（与 hub-settings.json 同目录）。 */
export function hubSettingsMigrationFile(file) {
  return join(dirname(file), HUB_SETTINGS_MIGRATION_OUTPUTS.marker)
}

/** 读取迁移记录（文件缺失/损坏 → { migrations: {} }）。 */
export function readHubSettingsMigrations(file) {
  try {
    const parsed = JSON.parse(readFileSync(hubSettingsMigrationFile(file), 'utf8'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.migrations && typeof parsed.migrations === 'object' && !Array.isArray(parsed.migrations)) {
      return parsed
    }
  } catch {}
  return { migrations: {} }
}

function writeJsonAtomicSync(file, value) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  try {
    renameSync(tmp, file)
  } catch (error) {
    try { writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8') } catch { try { writeFileSync(tmp, '') } catch {} }
    throw error
  }
}

/**
 * v2.1.0 设置源统一迁移（幂等，按固定 id 只跑一次）。
 *
 * 规则（保留实际生效值，去掉整表保存冻结的默认值）：
 * 1. hub-settings.json 里等于「旧默认基线」（旧 profile 显式值，缺省为 v2.0.2 静态默认）的项删除；
 * 2. handoff.json 中不等于旧默认基线的值迁入 hub-settings 对应字段；其原文件先备份、再改名 .migrated；
 * 3. profile 里旧运行时可调项（显式出现的 deprecated 字段）若尚未被 hub 覆盖，且不等于新静态默认，
 *    迁为 hub-settings 覆盖值；autoSummarize 不迁（语义由「自动整理」改为「仅手动」，新默认 false）；
 * 4. 迁移前备份 hub-settings.json → *.pre-2.1.0.bak；迁移报告写入 hub-settings.migrations.json。
 *
 * @param {string} file hub-settings.json 路径
 * @param {{legacyDefaults?: object, handoffFile?: string, now?: number}} [options]
 * @returns {{applied:boolean, report:object}}
 */
export function migrateHubSettings(file, options = {}) {
  const now = typeof options.now === 'number' ? options.now : Date.now()
  const state = readHubSettingsMigrations(file)
  if (state.migrations[HUB_SETTINGS_MIGRATION_ID]) {
    return { applied: false, report: state.migrations[HUB_SETTINGS_MIGRATION_ID] }
  }
  const legacy = configuredDefaults(options.legacyDefaults)
  const hubExisted = existsSync(file)
  const existing = readHubSettings(file)
  const next = {}
  const report = {
    id: HUB_SETTINGS_MIGRATION_ID,
    appliedAt: new Date(now).toISOString(),
    backup: null,
    handled: [],
    kept: [],
    dropped: [],
    fromHandoff: [],
    handoffDropped: [],
    fromProfile: [],
    handoffRetired: null,
    handoffInvalid: false,
    skippedInvalidProfile: [],
  }
  const oldBaseline = (key) => Object.prototype.hasOwnProperty.call(legacy, key) ? legacy[key] : HUB_SETTING_DEFAULTS_V202[key]
  for (const [key, value] of Object.entries(existing)) {
    const base = oldBaseline(key)
    if (base !== undefined && sameValue(value, base)) report.dropped.push(key)
    else { next[key] = cloneValue(value); report.kept.push(key) }
  }
  report.handled = [...report.dropped, ...report.kept]

  const handoffFile = typeof options.handoffFile === 'string' ? options.handoffFile : ''
  if (handoffFile !== '' && existsSync(handoffFile)) {
    let parsed
    let readable = false
    try {
      parsed = JSON.parse(readFileSync(handoffFile, 'utf8'))
      readable = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
    } catch {}
    if (readable) {
      for (const [oldKey, hubKey] of HANDOFF_LEGACY_FIELDS) {
        if (!Object.prototype.hasOwnProperty.call(parsed, oldKey)) continue
        const value = validateField(hubKey, parsed[oldKey])
        if (value === undefined) continue
        if (Object.prototype.hasOwnProperty.call(next, hubKey)) continue
        const base = oldBaseline(hubKey)
        if (sameValue(value, base)) report.handoffDropped.push(hubKey)
        else { next[hubKey] = cloneValue(value); report.fromHandoff.push(hubKey) }
      }
      // 只有成功读出对象才退役旧文件（先备份）；内容无效时保留原文件供人工检查。
      try {
        const backup = `${handoffFile}${HUB_SETTINGS_MIGRATION_OUTPUTS.handoffBackupSuffix}`
        if (!existsSync(backup)) copyFileSync(handoffFile, backup)
        let target = `${handoffFile}.migrated`
        if (existsSync(target)) target = `${handoffFile}.migrated-${now}`
        renameSync(handoffFile, target)
        report.handoffRetired = target
      } catch {
        report.handoffRetired = null
      }
    } else {
      report.handoffInvalid = true
    }
  }

  for (const [key, raw] of Object.entries(legacy)) {
    if (Object.prototype.hasOwnProperty.call(next, key)) continue
    if (key === 'autoSummarize') continue
    const value = validateField(key, raw)
    if (value === undefined) { report.skippedInvalidProfile.push(key); continue }
    const newDefault = HUB_SETTING_FIELDS[key].default
    if (sameValue(value, newDefault)) continue
    next[key] = cloneValue(value)
    report.fromProfile.push(key)
  }

  if (hubExisted) {
    try {
      const backup = `${file}${HUB_SETTINGS_MIGRATION_OUTPUTS.hubBackupSuffix}`
      if (!existsSync(backup)) copyFileSync(file, backup)
      report.backup = backup
    } catch {}
  }
  try {
    if (hubExisted || Object.keys(next).length > 0) {
      writeJsonAtomicSync(file, next)
    }
    state.migrations[HUB_SETTINGS_MIGRATION_ID] = report
    writeJsonAtomicSync(hubSettingsMigrationFile(file), state)
  } catch (error) {
    // 迁移失败不阻断启动：调用方仍按原文件读取；下次启动会重试。
    return { applied: false, error: error instanceof Error ? error.message : String(error), report }
  }
  return { applied: true, report }
}

/**
 * 创建设置句柄：内存缓存 + 更新入口 + 变更通知。
 * @param {string} file hub-settings.json 的绝对路径
 * @param {{legacyFile?: string, defaults?: object}} [options]
 *   defaults 是 profile 配置给的初始值（缺省用 HUB_SETTING_FIELDS 里的静态默认）；来源标记为 profile。
 */
export function createHubSettings(file, options = {}) {
  let overrides = readHubSettings(file)
  if (typeof options.legacyFile === 'string' && options.legacyFile !== '') {
    overrides = migrateLegacyMemorySettings(options.legacyFile, file, overrides)
  }
  const staticDefaults = hubSettingsDefaults()
  let profileDefaults = configuredDefaults(options.defaults)
  let baseline = { ...staticDefaults, ...profileDefaults }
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

  const snapshot = () => {
    const values = { ...current }
    const defaults = {}
    const sources = {}
    for (const key of Object.keys(HUB_SETTING_FIELDS)) {
      const overridden = Object.prototype.hasOwnProperty.call(overrides, key)
      const fromProfile = Object.prototype.hasOwnProperty.call(profileDefaults, key)
      defaults[key] = cloneValue(baseline[key])
      sources[key] = overridden ? 'override' : fromProfile ? 'profile' : 'default'
    }
    const overrideValues = {}
    for (const [key, value] of Object.entries(overrides)) overrideValues[key] = cloneValue(value)
    return { values, overrides: overrideValues, defaults, sources }
  }

  const handle = {
    file,
    /** 生效值（默认值 + 覆盖）。 */
    values: () => ({ ...current }),
    /** 仅覆盖层（写进 hub-settings.json 的字段）。 */
    overrides: () => {
      const out = {}
      for (const [key, value] of Object.entries(overrides)) out[key] = cloneValue(value)
      return out
    },
    /** 未覆盖时的默认基线（内置默认 + profile/贡献者默认）。 */
    defaults: () => ({ ...baseline }),
    /** 每个字段的生效来源：override / profile / default。 */
    sources: () => snapshot().sources,
    /** { values, overrides, defaults, sources } 的完整只读快照。 */
    snapshot,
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
      profileDefaults = configuredDefaults(defaults)
      baseline = { ...staticDefaults, ...profileDefaults }
      overrides = readHubSettings(file)
      current = { ...baseline, ...overrides }
      notify()
      return { ...current }
    },
    /** 只重读磁盘覆盖层（迁移或外部写入后刷新内存）。 */
    reload() {
      overrides = readHubSettings(file)
      current = { ...baseline, ...overrides }
      notify()
      return { ...current }
    },
    /**
     * 校验并保存补丁。值为 null 表示恢复默认（删除覆盖）。
     * 任一字段非法则整体不写并返回 { ok:false, error }。
     * 只写 patch 里出现的 key：绝不会把未改动的字段写成覆盖值。
     * @returns {Promise<{ok:true, values:object, overrides:object, defaults:object, sources:object}|{ok:false, status:number, error:string}>}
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
            else nextOverrides[key] = cloneValue(validateField(key, raw))
          }
          await writeFileAtomic(file, `${JSON.stringify(nextOverrides, null, 2)}\n`, { mode: 384, dirMode: 448 })
          overrides = nextOverrides
          current = { ...baseline, ...overrides }
        })
        notify()
        return { ok: true, ...snapshot() }
      } catch (error) {
        return { ok: false, status: 500, error: `写入失败：${error instanceof Error ? error.message : String(error)}` }
      }
    },
  }
  return handle
}
