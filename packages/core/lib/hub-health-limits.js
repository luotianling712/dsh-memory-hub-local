// 记忆体检门限（记忆中枢自有单源，2027-01-02 由自迭代 hub-limits 迁入）。
// 阈值属被检产品的门限：记忆中枢独立安装时也必须自带，不能依赖检查方插件。
export const THRESHOLDS_VERSION = '2026-12-27-v6'

export const LIMITS = Object.freeze({
  indexBytes: 16384,
  indexBytesDelta: 1200,
  rolling3BytesDelta: 1800,
  injectedCount: 130,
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
  injectedCount: 'absolute',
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
