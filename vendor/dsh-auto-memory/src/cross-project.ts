import { win32 } from 'node:path'
import { isProjectKey, projectKey, type MemoryStore } from './store.ts'
import type { MemoryRecord } from './types.ts'

export async function crossProjectSources(store: MemoryStore, cwd: string, project: string | undefined, signal?: AbortSignal): Promise<string[]> {
  const current = projectKey(cwd).toLowerCase()
  const keys = (await store.referenceProjects(signal)).filter(key => key.toLowerCase() !== current)
  if (project === undefined) return keys
  const selector = project.trim()
  if (!selector || selector.length > 1024) throw new Error('请用来源项目 ID、精确的项目名或工作区路径。')
  const path = /^(?:[a-z]:[\\/]|[\\/])/i.test(selector)
  const wanted = path ? projectKey(selector) : selector
  if (path || isProjectKey(wanted)) {
    const key = keys.find(key => key.toLowerCase() === wanted.toLowerCase())
    if (key !== undefined) return [key]
  } else {
    const matches: Array<{ key: string; label: string }> = []
    for (const key of keys) {
      signal?.throwIfAborted()
      const label = await store.referenceLabel(key)
      if (win32.basename(label).toLowerCase() === selector.toLowerCase()) matches.push({ key, label })
    }
    if (matches.length === 1) return [matches[0]!.key]
    if (matches.length > 1) throw new Error(`More than one project has this name. Use an exact path or project ID: ${JSON.stringify(matches.slice(0, 5))}`)
  }
  throw new Error('在其他项目的记忆库中找不到该来源项目。查当前工作区请用 scope project，查其他工作区请省略 project。')
}

export async function loadCrossProjectMemories(store: MemoryStore, sources: readonly string[], signal?: AbortSignal): Promise<Array<MemoryRecord & { project: string }>> {
  const results: Array<MemoryRecord & { project: string }> = []
  for (const project of sources) {
    const records = await store.listReference(project, signal)
    for (const record of records) results.push({ ...record, project })
  }
  return results
}
