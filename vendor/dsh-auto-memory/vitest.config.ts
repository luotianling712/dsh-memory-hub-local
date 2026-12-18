import { defineConfig } from 'vitest/config'

// 本仓库的 auto-memory fork 在 0.4.7 后把运行时可调项统一交给共享 hub-settings 句柄。
// vendor 上游测试仍按旧方式直接调用 apply()/MemoryStore；setup 为每个测试文件挂一份全新的
// 真实 hub-settings 句柄（默认值来自 packages/core 的唯一 schema），测试之间互不污染。
export default defineConfig({
  test: {
    setupFiles: ['./tests/setup-hub-settings.ts'],
  },
})
