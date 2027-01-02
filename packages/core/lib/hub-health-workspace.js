// 工作区根推导（记忆体检用）：优先显式环境变量，其次 notes 目录所在的工作区，最后回退 cwd。
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

function detectWorkspace() {
  const env = process.env
  for (const key of ['DSH_MEMORY_LINT_WORKSPACE', 'DSH_SELF_ITERATION_WORKSPACE', 'DSH_WORKSPACE']) {
    const v = env[key]
    if (v && v.trim() !== '') return resolve(v)
  }
  let cur = resolve(process.cwd())
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(cur, 'notes')) && existsSync(join(cur, 'tools'))) return cur
    const up = dirname(cur)
    if (up === cur) break
    cur = up
  }
  if (existsSync(join(resolve(process.cwd()), 'notes'))) return resolve(process.cwd())
  return resolve(process.cwd(), '..')
}

export const WORKSPACE = detectWorkspace()
