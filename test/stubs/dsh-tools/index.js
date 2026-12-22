// 测试替身：保留 defineTool 的透传行为，并模拟宿主对参数 schema 的严格校验。
export function defineTool(options) {
  // 宿主规则：required 键一旦出现就必须为 true；可选参数应省略 required 字段。
  for (const [name, spec] of Object.entries(options.parameters ?? {})) {
    if (spec && Object.prototype.hasOwnProperty.call(spec, 'required') && spec.required !== true) {
      throw new Error(`unsupported JSON schema: parameters.${name}.required must be true when present`)
    }
  }
  return options
}
