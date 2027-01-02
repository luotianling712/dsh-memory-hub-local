#!/usr/bin/env node
// 记忆中枢自有基线护栏 CLI：实现在 packages/core/lib/hub-baseline.js（单源）。
// 自迭代等检查方只通过本入口读取结果，不 import 对方代码。
import '../packages/core/lib/hub-baseline.js'
