#!/usr/bin/env node
// 记忆中枢指标汇总 CLI：一次输出体检/注入/分诊/自动写入日志读数，供外部检查方读取。
// 检查方（自迭代）只读本入口，不 import 本仓库代码。
import { collectLogs, liveInjection, runLint, runTriage, AUDIT, AUTO_LOG } from '../packages/core/lib/hub-metrics.js'

const want = process.argv.slice(2).includes('--json')
const payload = {
  capturedAt: new Date().toISOString(),
  lint: runLint(),
  live: liveInjection(),
  triage: runTriage(),
  logs: collectLogs(),
  paths: { memoryDir: AUDIT.replace(/\\audit\.jsonl$/, ''), autoLog: AUTO_LOG },
}
if (want) console.log(JSON.stringify(payload, null, 2))
else {
  const l = payload.lint
  console.log(`索引 ${l.indexBytes} B / 错误 ${l.lintErrors} / 警告 ${l.lintWarnings} / 高相似 ${l.highSimilar} / 注入 ${payload.live.injectedCount} 条 ${payload.live.bytes} B`)
}
