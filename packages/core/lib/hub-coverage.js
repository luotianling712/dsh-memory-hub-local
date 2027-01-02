// 记忆中枢自有改动覆盖门（G3「改动有据」的简化版）：只校验声明结构，不依赖自迭代的探测器注册表。
// 两个插件各自的门各自定，不互相引用。
export function checkCoverage(decl) {
  const errors = []
  const warnings = []
  if (!decl || typeof decl !== 'object' || Array.isArray(decl)) {
    return { ok: false, errors: ['改动声明缺失或不是 JSON 对象'], warnings, details: {} }
  }
  const touch = decl.touch
  if (!Array.isArray(touch) || touch.length === 0 || touch.some((t) => typeof t !== 'string' || !t.trim())) {
    errors.push('touch 必须是至少一项的字符串数组（说清改动触及的机制面）')
  }
  if (typeof decl.mechanism !== 'boolean') errors.push('mechanism 必须是布尔值（纯文档改动也要显式写 false）')
  const invariants = Array.isArray(decl.invariants) ? decl.invariants : []
  if (decl.mechanism === true && invariants.length === 0) errors.push('机制类改动必须声明至少一条不变量')
  if (decl.invariants !== undefined && !Array.isArray(decl.invariants)) errors.push('invariants 必须是数组')
  const declaredProbes = []
  invariants.forEach((it, i) => {
    const label = 'invariants[' + i + ']'
    if (typeof it?.statement !== 'string' || it.statement.trim().length < 10) errors.push(label + '：不变量陈述缺失或过短（≥10 字）')
    const probe = typeof it?.probe === 'string' ? it.probe.trim() : ''
    if (!probe) errors.push(label + '：缺覆盖探测器（probe）')
    else { declaredProbes.push(probe) }
  })
  if (decl.tests !== undefined && !Array.isArray(decl.tests)) errors.push('tests 必须是数组')
  return { ok: errors.length === 0, errors, warnings, details: { declaredProbes } }
}
