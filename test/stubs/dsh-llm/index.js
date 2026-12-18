// 测试替身：仅保留 createUserMessage 与 BlockAssembler 的最小行为。
export function createUserMessage(input) {
  return { ...input, role: 'user', id: 'test-message' }
}

export class BlockAssembler {
  constructor() { this._blocks = []; this.finish = { kind: 'stop' } }
  push(block) {
    if (block && typeof block === 'object' && 'finish' in block) { this.finish = block.finish; return }
    if (block && block.type === 'text') this._blocks.push(block)
  }
  blocks() { return this._blocks }
  text() { return this._blocks.map((b) => b.text ?? '').join('') }
  messages() { return [] }
}
