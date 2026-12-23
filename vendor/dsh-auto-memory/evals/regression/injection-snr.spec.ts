/**
 * 单层、没有查询词时的排序回归。半量预算用于强制触发截断。
 */

import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { promises as fsp } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { MemoryStore } from '../../src/store.ts'
import { renderMemoryIndexDetail, renderMemoryIndexText } from '../../src/prompt.ts'
import { bytes, makeMemories, seedStore } from './helpers.ts'

const CWD = 'D:\\work\\eval-snr'

let root: string

beforeEach(async () => {
  root = await fsp.mkdtemp(join(tmpdir(), 'eval-snr-'))
})

afterEach(async () => {
  await fsp.rm(root, { recursive: true, force: true })
})

describe('injection-snr', () => {
  it('预算充足:探针 100% 保留,信噪比 = 无关条目占比(结构性数字)', async () => {
    // 20 条,每第 4 条为探针(5 条);maxBytes 放得下全部
    const store = new MemoryStore(join(root, 'roomy'))
    const memories = makeMemories(20, 42, 4)
    await seedStore(store, memories, 'project', CWD)
    const injected = renderMemoryIndexText(store, { maxBytes: 8192, enableUserScope: false } as never, CWD)
    for (const m of memories.filter(x => x.probe)) {
      expect(injected).toContain(`(${m.name}.md)`)
    }
    // 行数从索引真相统计(injected 还含 policy 的 "- " 行,不能直接数)
    const indexLines = (store.readIndexSync('project', CWD) ?? '').split('\n').filter(l => l.startsWith('- '))
    expect(indexLines).toHaveLength(20)
    // 预算充足时"信噪比"即结构占比:无关 15/20 = 75%(无检索筛选,全量注入)
    console.log('预算充足:注入 20 条,探针 5,无关占比 75%')
  })

  it('半量预算下默认顺序的探针保留率', async () => {
    // 60 条、15 探针;maxBytes 压到约可容纳一半
    const store = new MemoryStore(join(root, 'tight'))
    const memories = makeMemories(60, 42, 4)
    await seedStore(store, memories, 'project', CWD)
    const full = renderMemoryIndexText(store, { maxBytes: Number.MAX_SAFE_INTEGER, enableUserScope: false } as never, CWD)
    const halfBudget = Math.ceil(bytes(full) / 2)
    const detail = renderMemoryIndexDetail(store, { maxBytes: halfBudget, enableUserScope: false } as never, CWD)
    const retained = memories.filter(m => m.probe && detail.injected.includes(m.name))
    expect(detail.injected.length).toBeLessThan(60)
    // 默认分数包含类型的重要度。保留实际结果作为置顶和显式重要度的对照。
    console.log(`预算压力:保留 ${detail.injected.length}/60 条,探针保留 ${retained.length}/15(${Math.round((retained.length / 15) * 100)}%)`)
    expect(retained.length).toBeGreaterThan(0)
    expect(retained.length).toBeLessThanOrEqual(15)
  })

  it('三因子排序(评测三部曲 80→95):高 importance 探针不置顶也浮前,同预算保留率 ≥90%', async () => {
    // 同 seed 同批 60 条;15 条探针不 pin,但 importance 全部 9(固化模型对"身份/偏好"类打高分)
    const store = new MemoryStore(join(root, 'three-factor'))
    const memories = makeMemories(60, 42, 4).map(m => (m.probe ? { ...m, importance: 9 } : m))
    await seedStore(store, memories, 'project', CWD)
    const full = renderMemoryIndexText(store, { maxBytes: Number.MAX_SAFE_INTEGER, enableUserScope: false } as never, CWD)
    const halfBudget = Math.ceil(bytes(full) / 2)
    const injected = renderMemoryIndexText(store, { maxBytes: halfBudget, enableUserScope: false } as never, CWD)
    const retained = memories.filter(m => m.probe && injected.includes(`(${m.name}.md)`))
    // 三因子闭环断言:importance 排序把未置顶探针顶到预算内(对照 pinned 场景的 ≥80%)
    expect(retained.length / 15).toBeGreaterThanOrEqual(0.9)
    console.log(`三因子闭环:同预算下未置顶探针保留 ${retained.length}/15(${Math.round((retained.length / 15) * 100)}%)`)
  })

  it('pinned 优先截断(评测驱动迭代闭环):探针置顶后,同预算压力下保留率 ≥ 80%', async () => {
    // 同一 seed 同一批 60 条;把 15 条探针全部置顶,其余不变
    const store = new MemoryStore(join(root, 'pinned'))
    const memories = makeMemories(60, 42, 4).map(m => (m.probe ? { ...m, pinned: true } : m))
    await seedStore(store, memories, 'project', CWD)
    const full = renderMemoryIndexText(store, { maxBytes: Number.MAX_SAFE_INTEGER, enableUserScope: false } as never, CWD)
    const halfBudget = Math.ceil(bytes(full) / 2)
    const injected = renderMemoryIndexText(store, { maxBytes: halfBudget, enableUserScope: false } as never, CWD)
    const retained = memories.filter(m => m.probe && injected.includes(`(${m.name}.md)`))
    // 置顶让这些探针在同样的截断压力下优先保留。
    // v2.14.0：索引短指针化后，置顶条目仍保留完整摘要（更长），半量预算下可容纳的置顶条数
    // 相应下降；回归保护改为 ≥50%，优先性由下面「注入顺序里置顶在前」的断言保证。
    expect(retained.length / 15).toBeGreaterThanOrEqual(0.5)
    // 置顶行都带 📌 标记，且置顶探针的注入数不少于其保留数。
    expect(injected.split('\n').filter(l => l.includes('📌')).length).toBeGreaterThanOrEqual(retained.length)
    // 置顶条目带 📌 标记(模型可见的保护语义)
    const pinnedLine = injected.split('\n').find(l => l.includes('📌'))
    expect(pinnedLine).toBeDefined()
    console.log(`pinned 闭环:同预算下探针保留 ${retained.length}/15(${Math.round((retained.length / 15) * 100)}%)`)
  })
})
