#!/usr/bin/env node
// 记忆体检 CLI（记忆中枢自有能力）：输出 JSON 或文本报告，供本插件自检与外部检查方读取。
// 本文件只是入口，实现在 packages/core/lib/hub-health.js（算法单源）。
// 用法：node tools/hub-health.mjs [--json]
import '../packages/core/lib/hub-health.js'
