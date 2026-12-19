// 测试替身：createUserMessage 与 BlockAssembler 的最小行为。
// v2.9.4：BlockAssembler 按真实 StreamChunk 契约组装（block-start / text-delta / block-end / finish），
// 同时保留旧的 {type:'text'} 与 {finish} 形态兼容既有用例。
export function createUserMessage(input) {
  return { ...input, role: 'user', id: 'test-message' }
}

export class BlockAssembler {
  constructor() {
    this._legacy = []
    this._parts = []
    this._finish = { kind: 'stop' }
  }

  get finish() {
    return this._finish
  }

  push(chunk) {
    if (!chunk || typeof chunk !== 'object') return
    const ensure = (index) => {
      if (!this._parts[index]) this._parts[index] = { blockType: 'text', text: '' }
      return this._parts[index]
    }
    switch (chunk.type) {
      case 'block-start': {
        const part = ensure(chunk.index)
        part.blockType = chunk.blockType ?? part.blockType
        if (part.block === undefined) part.block = undefined
        return
      }
      case 'text-delta':
      case 'reasoning-delta': {
        const part = ensure(chunk.index)
        if (chunk.type === 'reasoning-delta') part.blockType = 'reasoning'
        part.text += chunk.text ?? ''
        return
      }
      case 'block-end': {
        const part = ensure(chunk.index)
        part.block = chunk.block
        return
      }
      case 'finish': {
        this._finish = chunk.reason ?? { kind: 'stop' }
        return
      }
      case 'text': {
        this._legacy.push(chunk)
        return
      }
      default: {
        if ('finish' in chunk) this._finish = chunk.finish
      }
    }
  }

  blocks() {
    const assembled = []
    for (const part of this._parts) {
      if (part === undefined) continue
      if (part.block !== undefined) assembled.push(part.block)
      else if (part.blockType === 'text' || part.blockType === 'reasoning') assembled.push({ type: part.blockType, text: part.text })
    }
    return this._legacy.concat(assembled)
  }

  text() {
    return this.blocks().map((b) => b.text ?? '').join('')
  }

  messages() {
    return []
  }
}
