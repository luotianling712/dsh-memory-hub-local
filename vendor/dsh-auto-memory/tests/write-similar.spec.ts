/**
 * v2.6.0 memory_write 查重提示：写入成功后对可见的其它记忆做轻量相似度提示（不阻塞）。
 */
import { promises as fsp } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { describe, expect, it } from 'vitest'
import { MemoryStore } from '../src/store.ts'
import { registerMemoryTools } from '../src/tools.ts'

describe('memory_write 查重提示（不阻塞）', () => {
  it('相近描述写入时给出 similar 提示且仍创建成功；同名更新与无关记忆不提示', async () => {
    const root = await fsp.mkdtemp(join(tmpdir(), 'dsh-write-similar-'))
    const cwd = join(root, 'current')
    const ctx = new Context()
    const store = new MemoryStore(root)
    try {
      await ctx.plugin(SystemPrompt, {})
      await ctx.plugin(ToolRuntime, {})
      registerMemoryTools(ctx, store, { enableUserScope: true, maxBytes: 16_384 })
      const tool = ctx.tools.get('memory_write')!
      const exec = { agent: { session: { header: { cwd } } } } as Parameters<typeof tool.execute>[1]
      const base = { type: 'feedback' as const, scope: 'project' as const }
      const first = await tool.execute({ ...base, name: 'clash-proxy', description: 'clash-proxy 技能加载失败修复', body: '排查与修复记录。\n\n**Why:** 说明\n\n**How to apply:** 做法' }, exec) as { similar?: Array<{ name: string, scope: string, score: number }>, operation: string }
      expect(first).toMatchObject({ operation: 'created' })
      expect(first.similar).toBeUndefined()

      // 同名更新不把自己当重复项
      const update = await tool.execute({ ...base, name: 'clash-proxy', description: 'clash-proxy 技能加载失败修复', body: '更新后的正文。\n\n**Why:** 说明\n\n**How to apply:** 做法' }, exec) as { similar?: unknown[] }
      expect(update.similar).toBeUndefined()

      // 换名但描述几乎相同 → v2.15.0 默认自动并入已有条目，不新建
      const dup = await tool.execute({ ...base, name: 'clash-proxy-copy', description: 'clash-proxy 技能加载失败修复', body: '另一份记录。\n\n**Why:** 说明\n\n**How to apply:** 做法' }, exec) as { similar?: unknown[], operation: string, mergedInto?: { name: string, scope: string, score: number } }
      expect(dup.operation).toBe('merged')
      expect(dup.mergedInto).toMatchObject({ name: 'clash-proxy', scope: 'project' })
      expect(dup.mergedInto?.score).toBeGreaterThanOrEqual(0.7)

      // autoMerge=false → 保留旧行为：照常新建并给 similar 提示
      const optOut = await tool.execute({ ...base, name: 'clash-proxy-copy2', description: 'clash-proxy 技能加载失败修复', body: '第三份记录。\n\n**Why:** 说明\n\n**How to apply:** 做法', autoMerge: false }, exec) as { similar?: Array<{ name: string, scope: string, score: number }>, operation: string }
      expect(optOut.operation).toBe('created')
      expect(optOut.similar?.[0]).toMatchObject({ name: 'clash-proxy', scope: 'project' })
      expect(optOut.similar?.[0]?.score).toBeGreaterThanOrEqual(0.7)

      // 无关记忆不提示
      const unrelated = await tool.execute({ ...base, name: 'chinese-typography', description: '中文数字与单位之间不加空格', body: '排版约定。\n\n**Why:** 说明\n\n**How to apply:** 做法' }, exec) as { similar?: unknown[] }
      expect(unrelated.similar).toBeUndefined()
    } finally {
      await ctx.fiber.dispose()
      await fsp.rm(root, { recursive: true, force: true })
    }
  }, 20_000)
})
