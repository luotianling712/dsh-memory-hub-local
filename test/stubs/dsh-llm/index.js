// 测试替身：仅保留 createUserMessage 与 BlockAssembler 的最小行为。
export function createUserMessage(input) {
  return { ...input, role: 'user', id: 'test-message' }
}

export class BlockAssembler {
  constructor() { this.blocks = [] }
  push(block) { this.blocks.push(block) }
  text() { return this.blocks.map((b) => b.text ?? '').join('') }
  messages() { return [] }
}
