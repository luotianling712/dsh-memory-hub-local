// 会话查看记录：记录每个会话最后一次被看到（侧栏打开、面板查看、检索命中）的时间。
// 清理闲置会话时，没有记录或记录早于阈值的会话才算「一个月没被查看」。
// 读取是 fail-closed：文件缺失按「从未查看」处理；文件损坏/格式异常必须报错，
// 不能退化成空表（否则所有会话都会被误判为从未查看，放大清理误删面）。
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'

const MAX_ENTRIES = 5000
const KEEP_MS = 400 * 24 * 60 * 60 * 1000

export function sessionViewsPath() {
  return join(resolveDshHome(), 'storages', 'dsh-memory-hub-session-views.json')
}

export function readSessionViews() {
  const file = sessionViewsPath()
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch (error) {
    if (error && error.code === 'ENOENT') return {}
    throw new Error(`查看记录读取失败：${error instanceof Error ? error.message : String(error)}`)
  }
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('查看记录文件损坏，已拒绝按空记录处理（避免把已查看会话误判为从未查看）')
  }
  const views = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    && parsed.views && typeof parsed.views === 'object' && !Array.isArray(parsed.views)
    ? parsed.views
    : null
  if (views === null) {
    throw new Error('查看记录文件格式异常，已拒绝按空记录处理（避免把已查看会话误判为从未查看）')
  }
  const out = {}
  for (const [id, at] of Object.entries(views)) {
    if (typeof at === 'number' && Number.isFinite(at)) out[id] = at
  }
  return out
}

/**
 * 记录一批会话刚被查看（时间戳 now）。
 * 读取-修改-写入在文件锁内完成，避免并发上报互相覆盖；写失败会抛出，不再静默丢失。
 * @param {string|string[]} ids
 * @returns {Promise<Record<string, number>>}
 */
export async function recordSessionViews(ids) {
  const list = (Array.isArray(ids) ? ids : [ids])
    .filter((id) => typeof id === 'string' && id.trim() !== '')
    .map((id) => id.trim())
  if (list.length === 0) return readSessionViews()
  const now = Date.now()
  const file = sessionViewsPath()
  let next = {}
  mkdirSync(dirname(file), { recursive: true })
  await withFileLock(file, async () => {
    const views = readSessionViews()
    for (const id of list) views[id] = now
    // 截断：保留最近的 MAX_ENTRIES 条，并丢掉超过 KEEP_MS 的旧记录
    const entries = Object.entries(views)
      .filter(([, at]) => now - at <= KEEP_MS)
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_ENTRIES)
    next = Object.fromEntries(entries)
    await writeFileAtomic(file, JSON.stringify({
      unit: { name: 'dsh-memory-hub-session-views', version: 1 },
      views: next,
    }, null, 2) + '\n', { mode: 384, dirMode: 448 })
  })
  return next
}
