// 记忆体检门限（记忆中枢自有单源，2027-01-02 由自迭代 hub-limits 迁入）。
// 阈值属被检产品的门限：记忆中枢独立安装时也必须自带，不能依赖检查方插件。
export const THRESHOLDS_VERSION = '2026-12-27-v6'

export const LIMITS = Object.freeze({
  indexBytes: 16384,
  indexBytesDelta: 1200,
  rolling3BytesDelta: 1800,
  // 注入条数（2027-01-02 由 130 调至 160，与自迭代 hub-limits 同步）：
  // 它是软上限——条数超出只是索引行装不进去、条目仍可用 memory_search 检索，不丢数据；
  // 硬门是索引字节（净预算内零截断）与记忆层重复对。137 条记忆 × 约 94 B ≈ 12896 B，
  // 字节门在约 148 条时才先触发；条数门设 160 避免「条数与字节两个门同时贴线、任何新增同时报红」。
  injectedCount: 160,
  injectedCountDelta: 4,
  warnings: 5,
  highSimilar: 15,
  promptChars: 5700,
  promptCharsPerIndexChar: 1.5,
  promptCharsRatio: 0.2,
  unknown: 1,
  maxTokensWritten: 6,
  indexCharsHint: 6000,
})

export const LIMIT_KIND = Object.freeze({
  indexBytes: 'absolute',
  indexBytesDelta: 'delta',
  rolling3BytesDelta: 'delta',
  // 2027-01-02 与自迭代同步：软上限不参与零余量（超出只是索引行装不进上下文，正文仍可检索）。
  injectedCount: 'soft',
  injectedCountDelta: 'delta',
  warnings: 'absolute',
  highSimilar: 'absolute',
  promptChars: 'baseline',
  promptCharsPerIndexChar: 'ratio',
  promptCharsRatio: 'ratio',
  unknown: 'absolute',
  maxTokensWritten: 'baseline',
  indexCharsHint: 'baseline',
})

export const ZERO_MARGIN_RATIO = 0.15
