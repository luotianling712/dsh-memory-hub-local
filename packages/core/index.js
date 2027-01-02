// dsh-memory-hub-core — 2.0.0 拆包后的共享库入口。
// 不含 DSH 插件行；只被 dsh-memory-hub-local 与 8 个子包以裸包名引用：
//   dsh-memory-hub-core/runtime      共享运行时、路径解析、版本读取
//   dsh-memory-hub-core/hub-settings 设置 schema、校验、句柄
//   dsh-memory-hub-core/http-guards  本地回环路由守卫
//   dsh-memory-hub-core/extract      自检候选提取/覆盖比较（唯一实现）
//   dsh-memory-hub-core/recall-usage 采纳率埋点
//   dsh-memory-hub-core/session-views 会话「已查看」记录
//   dsh-memory-hub-core/knowledge   统一知识检索的纯函数层（分词/BM25/片段）
export * from './lib/runtime.js'
export * from './lib/hub-settings.js'
export * from './lib/http-guards.js'
export * from './lib/extract.js'
export * from './lib/recall-usage.js'
export * from './lib/session-views.js'
export * from './lib/knowledge.js'
export * from './lib/auto-sink.js'
