#!/usr/bin/env node
// 记忆中枢基线护栏：采集发布前后快照、对比阈值、计算无上限展示净增分，并执行不变量覆盖门（G5，S-022）。
// 用法：
//   node tools/hub-baseline-check.mjs snapshot --before --version 2.19.0 --out logs/baseline/v2.19.0-before.json
//   node tools/hub-baseline-check.mjs snapshot --after  --version 2.19.0 --out logs/baseline/v2.19.0-after.json
//   node tools/hub-baseline-check.mjs compare <before.json> <after.json> [--dry-run]
//   node tools/hub-baseline-check.mjs compare <before.json> <after.json> --release --changes logs/baseline/v2.19.0-changes.json
//   node tools/hub-baseline-check.mjs invariants --changes logs/baseline/v2.19.0-changes.json
// 只读用户数据；--dry-run 只输出不阻断。正式发布（--release）必须提供 --changes 并通过不变量覆盖校验。
// 门限单源：上限与阈值版本在 tools/hub-limits.mjs；指标采集在 tools/hub-metrics.mjs。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { LIMITS, THRESHOLDS_VERSION } from './hub-health-limits.js'
import { AUDIT, AUTO_LOG, LEDGER, collectLogs, liveInjection, readJsonl, runLint, runTriage, sha256 } from './hub-metrics.js'
import { existsSync as fsExists, readFileSync as fsRead } from 'node:fs'

// 记忆中枢自有基线护栏（2027-01-02 从自迭代迁入）：G0 快照可信 / G2 基线对比 / 展示净增分。\n// 复用外部已采集的 lint 结果：memory-lint 单次约 1.6 秒，机检里被 snapshot(2 次)、
// failure-pattern-probes、crossCheck 重复调用，传 --lint-cache <json> 可省 3-4 次重复采集。
function sharedLint() {
  const i = process.argv.indexOf('--lint-cache')
  if (i < 0) return null
  const p = process.argv[i + 1]
  if (!p || !fsExists(p)) return null
  try { return JSON.parse(fsRead(p, 'utf8')).lint ?? null } catch { return null }
}
import { checkCoverage } from './hub-coverage.js'

// 兼容旧引用：growth-budget-check 等仍从本文件 import LIMITS。
export { LIMITS, THRESHOLDS_VERSION }

function snapshot(mode, version, note, lintShared) {
  const audit = readJsonl(AUDIT)
  const byProject = {}
  for (const row of audit) {
    const key = row.projectSlug || '?'
    ;(byProject[key] ??= []).push(row.bytes)
  }
  const lastProject = audit.at(-1)?.projectSlug ?? '?'
  const projBytes = byProject[lastProject] ?? []
  const lint = lintShared ?? runLint()
  const triage = runTriage()
  const logs = collectLogs()
  const live = liveInjection()
  const snap = {
    capturedAt: new Date().toISOString(),
    mode,
    version: version ?? 'unspecified',
    note: note ?? '',
    thresholdsVersion: THRESHOLDS_VERSION,
    ledgerFingerprint: existsSync(LEDGER) ? sha256(LEDGER) : null,
    lastProjectSlug: lastProject,
    auditLastBytes: audit.at(-1)?.bytes ?? null,
    auditLastInjectedCount: audit.at(-1)?.injected?.length ?? null,
    // 当前真实注入读数（审计日志是会话级定格快照，容量治理后不会刷新）。
    liveInjectedCount: live.injectedCount,
    liveInjectedBytes: live.bytes,
    liveInjectedRows: live.totalRows,
    auditProjectBytes: Object.fromEntries(Object.entries(byProject).map(([k, v]) => [k, { n: v.length, last: v.at(-1), max: Math.max(...v) }])),
    rolling3BytesDelta: projBytes.length >= 4 ? projBytes.at(-1) - projBytes.at(-4) : null,
    lint,
    triage: { buckets: triage.buckets, totalLines: triage.totalLines, unknownCandidates: triage.unknownCandidates },
    logs,
  }
  // 源数据指纹：用于识别 before/after 快照是否来自同一份原始日志，防止篡改基线。
  snap.sourceFingerprint = {
    audit: sha256(AUDIT),
    autoLog: sha256(AUTO_LOG),
    lintIndexBytes: lint.indexBytes,
    lintWarnings: lint.lintWarnings,
  }
  return snap
}

function compare(before, after, dryRun, gateOpts = {}) {
  const errors = []
  const warns = []
  const add = (label, ok, detail) => { if (!ok) errors.push(label + ': ' + detail) }

  // G0 时序与来源校验：防止 before/after 倒置或基线被篡改
  add('chronology', before.capturedAt <= after.capturedAt,
    `before ${before.capturedAt} > after ${after.capturedAt}`)
  add('thresholdsVersion', before.thresholdsVersion === after.thresholdsVersion,
    `before ${before.thresholdsVersion} / after ${after.thresholdsVersion}（阈值变更须单独提案并在报告写明理由）`)
  if (before.sourceFingerprint && after.sourceFingerprint) {
    if (before.sourceFingerprint.audit === after.sourceFingerprint.audit
      && before.sourceFingerprint.autoLog === after.sourceFingerprint.autoLog
      && before.version === after.version) {
      warns.push('前后快照源数据指纹完全相同，可能是无改动的同刻对照')
    }
  }

  // G1 基本回归
  add('lintErrors', after.lint.lintErrors === 0, 'lint error=' + after.lint.lintErrors)

  // G2 基线护栏（同项目口径 + 显式快照）
  const sameProject = before.lastProjectSlug === after.lastProjectSlug
  // 防绕过：跨项目时若跳过字节门，必须显式声明重基线，不能静默放行。
  const rebase = /REBASE:\S+/.test(after.note ?? '')
  if (!sameProject) {
    if (rebase) warns.push('发布前后 projectSlug 不同，已声明 REBASE，字节与成本项跳过')
    else errors.push('projectSlugMismatch: 跨项目快照不可比，须在 after.note 写 REBASE:<理由> 显式重基线，或补同项目快照')
  }
  // 注入字节/条目门：只读实时索引（与宿主 renderMemoryIndexDetail 同口径），不读会话定格审计快照。
  // rolling3BytesDelta 仍用于看审计日志的时序增长趋势，但治理后已下降时按实时字节判定。
  const bBytes = before.liveInjectedBytes ?? before.auditLastBytes
  const aBytes = after.liveInjectedBytes ?? after.auditLastBytes
  if (aBytes !== null) add('indexBytes', aBytes <= LIMITS.indexBytes, aBytes + ' > ' + LIMITS.indexBytes)
  if (sameProject && bBytes !== null && aBytes !== null) {
    add('indexBytesDelta', aBytes - bBytes <= LIMITS.indexBytesDelta, (aBytes - bBytes) + ' > ' + LIMITS.indexBytesDelta)
  }
  // 滚动 3 次字节增量：审计日志是历史定格快照，容量治理使实时注入下降后，
  // 仍拿旧审计 rolling 判红会把「已治理」误判为「回归」。仅在实时注入较基线上升时才应用该趋势门。
  const rolling = after.rolling3BytesDelta
  if (rolling !== null && bBytes !== null && aBytes !== null && aBytes > bBytes) {
    add('rolling3BytesDelta', rolling <= LIMITS.rolling3BytesDelta, rolling + ' > ' + LIMITS.rolling3BytesDelta)
  }
  // 注入条目门：只读实时索引（与宿主 renderMemoryIndexDetail 同口径），不读会话定格审计快照。
  const bCount = before.liveInjectedCount ?? before.auditLastInjectedCount
  const aCount = after.liveInjectedCount ?? after.auditLastInjectedCount
  if (sameProject && bCount !== null && aCount !== null) {
    add('injectedCount', aCount <= LIMITS.injectedCount, aCount + ' > ' + LIMITS.injectedCount)
    add('injectedCountDelta', aCount - bCount <= LIMITS.injectedCountDelta, (aCount - bCount) + ' > ' + LIMITS.injectedCountDelta)
  }
  add('lintWarnings', after.lint.lintWarnings <= LIMITS.warnings, after.lint.lintWarnings + ' > ' + LIMITS.warnings)
  add('highSimilar', after.lint.highSimilar <= LIMITS.highSimilar, after.lint.highSimilar + ' > ' + LIMITS.highSimilar)
  // 方案要求「不增加」：即使未触绝对上限，较 before 净增也须阻断（S-012）。
  add('lintWarningsDelta', after.lint.lintWarnings - before.lint.lintWarnings <= 0,
    (after.lint.lintWarnings - before.lint.lintWarnings) + ' > 0（' + before.lint.lintWarnings + '→' + after.lint.lintWarnings + '）')
  add('highSimilarDelta', after.lint.highSimilar - before.lint.highSimilar <= 0,
    (after.lint.highSimilar - before.lint.highSimilar) + ' > 0（' + before.lint.highSimilar + '→' + after.lint.highSimilar + '）')
  const bPrompt = before.logs.promptCharsLast20Median
  const aPrompt = after.logs.promptCharsLast20Median
  if (bPrompt > 0 && aPrompt > 0) {
    // 口径修正（thresholds v6）：promptChars 由索引字数驱动（自动写入 prompt 含索引全文），绝对值降为警告；
    // 硬门改为「prompt 字数 / 索引字数」的膨胀比，索引缩小时门自动收紧。
    if (aPrompt > LIMITS.promptChars) {
      warns.push('promptChars ' + aPrompt + ' > 绝对参考值 ' + LIMITS.promptChars + '（仅警告，已改用相对口径）')
    }
    const idxChars = Number(after.lint.indexChars)
    if (Number.isFinite(idxChars) && idxChars > 0) {
      const perChar = aPrompt / idxChars
      add('promptCharsPerIndexChar', perChar <= LIMITS.promptCharsPerIndexChar,
        perChar.toFixed(2) + ' > ' + LIMITS.promptCharsPerIndexChar + '（' + aPrompt + ' 字 / 索引 ' + idxChars + ' 字）')
    }
    add('promptCharsRatio', (aPrompt - bPrompt) / bPrompt <= LIMITS.promptCharsRatio,
      (((aPrompt - bPrompt) / bPrompt) * 100).toFixed(1) + '% > 20%')
  }
  add('writtenErrors', after.logs.writtenErrors === 0, after.logs.writtenErrors + ' != 0')
  const plugin = after.triage.buckets.plugin ?? 0
  const bUnknown = before.triage.buckets.unknown ?? 0
  const aUnknown = after.triage.buckets.unknown ?? 0
  add('triagePlugin', plugin === 0, plugin + ' != 0')
  add('triageUnknown', aUnknown <= LIMITS.unknown && aUnknown <= bUnknown, `unknown ${bUnknown}->${aUnknown}`)
  if (after.logs.writtenMaxTokens > LIMITS.maxTokensWritten) {
    warns.push('written.max-tokens ' + after.logs.writtenMaxTokens + ' > 基线 ' + LIMITS.maxTokensWritten + '（仅警告）')
  }

  // G5 不变量覆盖门（S-022）：正式发布必须带改动声明且校验通过。
  // 非发布路径（同刻对照、故障注入）不要求声明，但结果里必须写明「未提供」的理由，不做静默豁免。
  let gate
  if (gateOpts.changesPath) {
    let decl = null
    try { decl = JSON.parse(readFileSync(resolve(gateOpts.changesPath), 'utf8')) }
    catch (err) {
      gate = { required: true, provided: false, ok: false, errors: ['改动声明无法读取：' + String(err?.message ?? err).slice(0, 100)] }
    }
    if (decl) {
      const r = checkCoverage(decl)
      gate = { required: true, provided: true, path: gateOpts.changesPath, ...r }
      if (!r.ok) errors.push('invariantsCoverage: ' + r.errors.join('；'))
      else warns.push('不变量覆盖门通过（' + (r.details.declaredProbes.join('、') || 'manual') + '）')
    }
  } else if (gateOpts.release) {
    gate = { required: true, provided: false, ok: false, errors: ['--release 正式发布必须提供 --changes <改动声明>.json（不变量陈述 + 覆盖用例）'] }
    errors.push('invariantsCoverage: ' + gate.errors[0])
  } else {
    gate = { required: false, provided: false, ok: null, reason: '未声明 --release/--changes：按同刻对照或故障注入场景放行（正式发布必须走 --release）' }
  }

  // 展示净增分（无上限，不参与门禁）
  const costDelta = sameProject && bBytes !== null && aBytes !== null ? (bBytes - aBytes) / 100 : 0
  const tidyDelta = -((after.lint.lintWarnings - before.lint.lintWarnings) * 2)
    - ((after.lint.highSimilar - before.lint.highSimilar) * 2)
  const stableDelta = -(plugin * 10) - (Math.max(0, aUnknown - bUnknown) * 5)
    - (Math.max(0, after.logs.writtenMaxTokens - LIMITS.maxTokensWritten) * 1)
  // 展示分为纯净增：回归全过不额外加分（失败已由硬门阻断），无改动的同刻对照应为 0 分。
  const display = {
    regression: 0,
    cost: Math.round(costDelta * 10) / 10,
    tidiness: tidyDelta,
    stability: stableDelta,
    note: '缺陷修复与证据分由发布报告按台账填写，脚本不猜测；回归全过是硬门基线，不计净增分',
    comparable: sameProject,
  }
  display.baselineDelta = {
    lintIndexBytes: after.lint.indexBytes - before.lint.indexBytes,
    lintWarnings: after.lint.lintWarnings - before.lint.lintWarnings,
    highSimilar: after.lint.highSimilar - before.lint.highSimilar,
    auditBytes: sameProject && bBytes !== null && aBytes !== null ? aBytes - bBytes : null,
  }
  display.total = Math.round((display.regression + display.cost + display.tidiness + display.stability) * 10) / 10

  return {
    beforeVersion: before.version, afterVersion: after.version, sameProject, dryRun: !!dryRun,
    limits: LIMITS, errors, warns, invariantGate: gate, publishable: errors.length === 0, display,
    verdict: errors.length === 0 ? (dryRun ? '试跑通过（不阻断）' : '硬门通过，可发布') : '硬门不通过：' + errors.join('；'),
  }
}

function main() {
  const [cmd, ...rest] = process.argv.slice(2)
  const flag = (name) => rest.includes(name)
  const val = (name, dflt) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : dflt }
  if (cmd === 'snapshot') {
    const snap = snapshot(flag('--before') ? 'before' : flag('--after') ? 'after' : 'manual',
      val('--version'), val('--note'), sharedLint())
    const out = val('--out')
    if (out) { mkdirSync(dirname(resolve(out)), { recursive: true }); writeFileSync(resolve(out), JSON.stringify(snap, null, 2), 'utf8') }
    console.log(JSON.stringify(snap, null, 2))
    return
  }
  if (cmd === 'compare') {
    // 位置参数只取两个快照路径；带值的长参数（--changes 等）的值不能被误当成快照。
    const VALUE_FLAGS = ['--changes', '--version', '--note', '--out', '--lint-cache']
    const positional = []
    for (let i = 0; i < rest.length; i += 1) {
      const x = rest[i]
      if (VALUE_FLAGS.includes(x)) { i += 1; continue }
      if (x.startsWith('--')) continue
      positional.push(x)
    }
    const [b, a] = positional
    if (!b || !a) { console.error('用法：compare <before.json> <after.json> [--dry-run] [--release] [--changes path]'); process.exit(1) }
    const changesPath = val('--changes')
    const result = compare(JSON.parse(readFileSync(b, 'utf8')), JSON.parse(readFileSync(a, 'utf8')), flag('--dry-run'),
      { changesPath, release: flag('--release') })
    console.log(JSON.stringify(result, null, 2))
    if (!result.publishable && !flag('--dry-run')) process.exitCode = 2
    return
  }
  if (cmd === 'invariants') {
    const changesPath = val('--changes') ?? rest.find((x) => !x.startsWith('--'))
    if (!changesPath) { console.error('用法：invariants --changes <改动声明.json>'); process.exit(1) }
    let decl = null
    try { decl = JSON.parse(readFileSync(resolve(changesPath), 'utf8')) }
    catch (err) { console.error('改动声明不是合法 JSON：' + String(err?.message ?? err).slice(0, 120)); process.exit(1) }
    const r = checkCoverage(decl)
    console.log(JSON.stringify(r, null, 2))
    if (!r.ok) process.exitCode = 2
    return
  }
  console.error('用法：snapshot --before|--after [--version V] [--out path] | compare <before.json> <after.json> [--dry-run] [--release] [--changes path] | invariants --changes path')
  process.exit(1)
}
if (/(hub-baseline|hub-baseline-check)\.(mjs|js)$/.test(process.argv[1] || '')) main()


