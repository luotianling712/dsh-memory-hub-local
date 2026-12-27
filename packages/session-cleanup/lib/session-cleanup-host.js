// 闲置会话清理：列出「未收藏、且超过 N 天既没有活动也没有被查看」的会话，
// 经用户确认后调用 dsh-manage-session 的清理接口真删（不可恢复）。
// 扫描只读；删除必须带用户确认过的 sessionIds，并重新校验仍符合条件。
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { isLoopbackRequest, parseUrl, readJsonBody, writeJson } from 'dsh-memory-hub-core/http-guards'
import { readSessionViews, recordSessionViews } from 'dsh-memory-hub-core/session-views'

const SEEN_API = '/api/memory-hub/sessions/seen'
const CLEANUP_API = '/api/memory-hub/sessions/cleanup'
const DAY_MS = 24 * 60 * 60 * 1000
const DEFAULT_DAYS = 30
const MAX_PURGE = 500

function dshHome() {
  return resolveDshHome()
}

function favoritesFile() {
  return join(dshHome(), 'storages', 'manage-session-favorites.json')
}

/**
 * 收藏是清理的保护条件：文件不存在 = 没有收藏（空集）；
 * 文件存在但读失败/解析失败/格式异常必须抛错，让扫描中止（fail-closed），
 * 不能退化成空集把收藏的会话暴露进候选。
 */
function readFavorites() {
  const file = favoritesFile()
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch (error) {
    if (error && error.code === 'ENOENT') return new Set()
    throw new Error(`收藏列表读取失败：${error instanceof Error ? error.message : String(error)}`)
  }
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('收藏列表文件损坏，无法确认哪些会话被收藏')
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.favoriteSessionIds)) {
    throw new Error('收藏列表格式异常（缺少 favoriteSessionIds 数组），无法确认哪些会话被收藏')
  }
  return new Set(parsed.favoriteSessionIds.filter((id) => typeof id === 'string'))
}

/** 递归统计目录内全部文件的最新 mtime 与总字节数（子目录活动也要算，不跟随符号链接）。 */
function collectStats(dirPath) {
  let mtimeMs = 0
  let bytes = 0
  let entries = []
  try {
    entries = readdirSync(dirPath, { withFileTypes: true })
  } catch {
    return { mtimeMs, bytes }
  }
  for (const entry of entries) {
    const full = join(dirPath, entry.name)
    if (entry.isDirectory()) {
      const sub = collectStats(full)
      if (sub.mtimeMs > mtimeMs) mtimeMs = sub.mtimeMs
      bytes += sub.bytes
    } else if (entry.isFile()) {
      try {
        const st = statSync(full)
        if (st.mtimeMs > mtimeMs) mtimeMs = st.mtimeMs
        bytes += st.size
      } catch {}
    }
  }
  return { mtimeMs, bytes }
}

/** 扫 sessions 目录：目录名 = 会话 id，返回 { id: { mtimeMs, bytes } }。 */
function scanSessionDirs() {
  const out = new Map()
  const root = join(dshHome(), 'sessions')
  let buckets = []
  try {
    buckets = readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory())
  } catch {
    return out
  }
  for (const bucket of buckets) {
    const bucketPath = join(root, bucket.name)
    let entries = []
    try {
      entries = readdirSync(bucketPath, { withFileTypes: true }).filter((e) => e.isDirectory())
    } catch {
      continue
    }
    for (const entry of entries) {
      const stats = collectStats(join(bucketPath, entry.name))
      if (stats.mtimeMs > 0) out.set(entry.name, stats)
    }
  }
  return out
}

function clampDays(raw, defaultDays = DEFAULT_DAYS) {
  const n = Number.parseInt(String(raw ?? ''), 10)
  if (!Number.isInteger(n) || n < 1) return defaultDays
  return Math.min(n, 3650)
}

async function titleMap(sq, ids) {
  const map = new Map()
  try {
    if (typeof sq?.readTitleSnapshots !== 'function' || ids.length === 0) return map
    const results = await sq.readTitleSnapshots(ids)
    for (const item of results ?? []) {
      if (item?.status !== 'fulfilled') continue
      const title = item.value?.title?.title
      if (typeof title === 'string' && title !== '') map.set(item.sessionId, title)
    }
  } catch {}
  return map
}

/**
 * @returns {Promise<{ok:true, days:number, items:Array, generatedAt:number} | {ok:false, status:number, error:string}>}
 */
async function computeCandidates(ctx, days) {
  const sq = ctx.get?.('sessionQuery')
  if (!sq || typeof sq.listSessions !== 'function') {
    return { ok: false, status: 503, error: '当前宿主没有 sessionQuery 服务，无法扫描会话' }
  }
  let records = []
  try {
    records = (await sq.listSessions()) ?? []
  } catch (error) {
    return { ok: false, status: 500, error: error instanceof Error ? error.message : String(error) }
  }
  let views
  let favorites
  try {
    views = readSessionViews()
    favorites = readFavorites()
  } catch (error) {
    return {
      ok: false,
      status: 500,
      error: `保护性数据不可用，已中止扫描（避免误把受保护会话列为候选）：${error instanceof Error ? error.message : String(error)}`,
    }
  }
  const dirs = scanSessionDirs()
  const cutoff = Date.now() - days * DAY_MS
  const ids = records.map((r) => r?.header?.id).filter((id) => typeof id === 'string' && id !== '')
  const titles = await titleMap(sq, ids)
  const items = []
  for (const record of records) {
    const header = record?.header ?? {}
    const id = header.id
    if (typeof id !== 'string' || id === '') continue
    if (record?.live === true) continue
    if (favorites.has(id)) continue
    const dir = dirs.get(id)
    const lastActiveAt = dir?.mtimeMs ?? (typeof header.createdAt === 'number' ? header.createdAt : 0)
    const lastViewedAt = typeof views[id] === 'number' ? views[id] : null
    const lastTouched = Math.max(lastActiveAt, lastViewedAt ?? 0)
    if (lastTouched > cutoff) continue
    items.push({
      id,
      title: titles.get(id) ?? '',
      cwd: typeof header.cwd === 'string' ? header.cwd : null,
      origin: header.origin ?? null,
      createdAt: header.createdAt ?? null,
      lastActiveAt: lastActiveAt > 0 ? lastActiveAt : null,
      lastViewedAt,
      bytes: dir?.bytes ?? 0,
    })
  }
  items.sort((a, b) => (a.lastActiveAt ?? 0) - (b.lastActiveAt ?? 0))
  return { ok: true, days, items, generatedAt: Date.now() }
}

function manageSessionOrigin(ctx, req) {
  const ws = ctx?.webServer
  try {
    if (ws && typeof ws.getOrigin === 'function') return ws.getOrigin()
  } catch {}
  const host = req?.headers?.host
  if (typeof host === 'string' && host !== '') return 'http://' + host
  if (ws && typeof ws.port === 'number') return `http://127.0.0.1:${ws.port}`
  return ''
}

async function purgeViaManageSession(ctx, req, sessionIds) {
  const origin = manageSessionOrigin(ctx, req)
  if (!origin) return { ok: false, error: '无法确定宿主地址，不能调用会话管理接口' }
  let res
  try {
    res = await fetch(origin.replace(/\/$/, '') + '/manage-session/api/session-history-purge', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionIds }),
    })
  } catch (error) {
    return { ok: false, error: '会话管理接口不可用：' + (error instanceof Error ? error.message : String(error)) }
  }
  let data = null
  try { data = await res.json() } catch {}
  if (!data || typeof data !== 'object') return { ok: false, error: `会话管理接口无响应（HTTP ${res.status}）` }
  if (!res.ok || data.ok !== true) return { ok: false, error: data.error ?? `会话管理接口返回 HTTP ${res.status}` }
  return data
}

function validIds(value) {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((id) => typeof id === 'string' && id.trim() !== '').map((id) => id.trim()))]
}

/**
 * D-002 修复：优先走宿主进程内的删除 provider（dsh-manage-session 的 `sessionDeletionProvider`，version 1），
 * 不再以裸 HTTP 回环调用 `/manage-session/api/session-history-purge`——那条路要过 Web GUI 鉴权，
 * 插件进程没有浏览器 cookie，实测拿到 HTTP 401（报错原文「会话管理接口无响应（HTTP 401）」）。
 */
function hostDeletionProvider(ctx) {
  try {
    const provider = ctx?.get?.('sessionDeletionProvider')
    if (provider && typeof provider.delete === 'function') return provider
  } catch {}
  return undefined
}

/** 逐条经宿主 provider 删除；provider 自报不可用时返回 null，由调用方回退 HTTP 通道。 */
async function purgeViaProvider(provider, sessionIds) {
  if (typeof provider.available === 'function') {
    try { if (!(await provider.available())) return null } catch { return null }
  }
  const purged = []
  const failed = []
  for (const id of sessionIds) {
    try {
      await provider.delete(id)
      purged.push(id)
    } catch (error) {
      failed.push({ id, error: error instanceof Error ? error.message : String(error) })
    }
  }
  if (purged.length === 0) {
    return { ok: false, error: '会话删除被宿主拒绝：' + failed.map((f) => f.id + '→' + f.error).join('；').slice(0, 300), failed }
  }
  return { ok: true, purged: purged.length, purgedIds: purged, failed }
}

/** 统一删除入口：provider 优先，缺失或不可用才回退 manage-session HTTP。 */
async function purgeSessions(ctx, req, sessionIds) {
  const provider = hostDeletionProvider(ctx)
  if (provider) {
    const viaProvider = await purgeViaProvider(provider, sessionIds)
    if (viaProvider) return { ...viaProvider, via: 'provider' }
  }
  const viaHttp = await purgeViaManageSession(ctx, req, sessionIds)
  return { ...viaHttp, via: 'http' }
}

const toolOutput = {
  schema: { type: 'string' },
  render: (_args, value) => [{ type: 'text', text: value }],
}

function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
  return (bytes / 1024 / 1024).toFixed(1) + ' MB'
}

function formatDay(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '无记录'
  try { return new Date(ms).toISOString().slice(0, 10) } catch { return '无记录' }
}

export function apply(ctx, config = {}) {
  // 体验设置里的闲置天数作为默认值（未显式传 days 时使用）
  const defaultDays = () => {
    const v = config?.hubSettings?.values?.()
    const n = v?.cleanupDays
    return Number.isInteger(n) && n >= 1 ? Math.min(n, 3650) : DEFAULT_DAYS
  }
  const seenRoute = (req, res) => {
    void (async () => {
      try {
        if (!isLoopbackRequest(req)) return writeJson(res, 403, { ok: false, error: 'loopback only' })
        if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method not allowed' })
        const body = await readJsonBody(req)
        if (!body.ok) return writeJson(res, 400, { ok: false, error: body.error })
        const payload = body.body ?? {}
        const ids = validIds(payload.sessionIds)
        if (ids.length === 0 && typeof payload.sessionId === 'string' && payload.sessionId.trim() !== '') {
          ids.push(payload.sessionId.trim())
        }
        if (ids.length === 0) return writeJson(res, 400, { ok: false, error: '缺少会话 id' })
        await recordSessionViews(ids)
        writeJson(res, 200, { ok: true, count: ids.length })
      } catch (error) {
        writeJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
      }
    })()
  }

  const cleanupRoute = (req, res) => {
    void (async () => {
      try {
        if (!isLoopbackRequest(req)) return writeJson(res, 403, { ok: false, error: 'loopback only' })
        if (req.method === 'GET') {
          const url = parseUrl(req, CLEANUP_API)
          const days = clampDays(url.searchParams.get('days'), defaultDays())
          const result = await computeCandidates(ctx, days)
          if (!result.ok) return writeJson(res, result.status, { ok: false, error: result.error })
          return writeJson(res, 200, result)
        }
        if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method not allowed' })
        const body = await readJsonBody(req)
        if (!body.ok) return writeJson(res, 400, { ok: false, error: body.error })
        const payload = body.body ?? {}
        const ids = validIds(payload.sessionIds)
        if (ids.length === 0) return writeJson(res, 400, { ok: false, error: '缺少 sessionIds 数组' })
        if (ids.length > MAX_PURGE) return writeJson(res, 400, { ok: false, error: `单次最多清理 ${MAX_PURGE} 个会话` })
        const days = clampDays(payload.days, defaultDays())
        const candidates = await computeCandidates(ctx, days)
        if (!candidates.ok) return writeJson(res, candidates.status, { ok: false, error: candidates.error })
        const eligible = new Set(candidates.items.map((item) => item.id))
        const blocked = ids.filter((id) => !eligible.has(id))
        if (blocked.length > 0) {
          return writeJson(res, 409, {
            ok: false,
            error: '这些会话已不在可清理列表里（可能已收藏、有活动或刚被查看）',
            blocked,
          })
        }
        const result = await purgeSessions(ctx, req, ids)
        if (!result.ok) return writeJson(res, 502, result)
        writeJson(res, 200, result)
      } catch (error) {
        writeJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
      }
    })()
  }

  ctx.effect(
    () => ctx.webServer.register({ kind: 'exact', path: SEEN_API, handler: seenRoute }),
    'dsh-memory-hub: sessions seen route',
  )
  ctx.effect(
    () => ctx.webServer.register({ kind: 'exact', path: CLEANUP_API, handler: cleanupRoute }),
    'dsh-memory-hub: sessions cleanup route',
  )

  const scanTool = defineTool({
    name: 'session_cleanup_scan',
    description:
      '列出可清理的闲置会话：未收藏，且超过指定天数（未指定时用会话设置里的闲置天数，内置默认 7 天）既没有对话活动也没有被查看。只读，不删除。' +
      '清理前必须先让用户确认，确认后才能调用 session_cleanup_delete。',
    parameters: {
      days: { type: 'number', description: '闲置天数，未传时用会话设置里的闲置天数（内置默认 7 天）' },
    },
    output: toolOutput,
    async execute(args) {
      const days = clampDays(args?.days, defaultDays())
      const result = await computeCandidates(ctx, days)
      if (!result.ok) return `扫描失败：${result.error}`
      if (result.items.length === 0) return `没有符合条件的闲置会话（未收藏且 ${days} 天内无活动、无查看）。`
      const lines = result.items.map((item, index) => {
        const title = item.title || '(无标题)'
        return `${index + 1}. ${title} [${item.id}] 最后活动 ${formatDay(item.lastActiveAt)} / 最后查看 ${formatDay(item.lastViewedAt)} / ${formatBytes(item.bytes)}` +
          (item.origin === 'subagent' ? ' / 子会话' : '')
      })
      const total = result.items.reduce((sum, item) => sum + (item.bytes ?? 0), 0)
      return (
        `符合条件（未收藏，${days} 天内无活动也无查看）的会话共 ${result.items.length} 个，约 ${formatBytes(total)}：\n\n` +
        lines.join('\n') +
        '\n\n删除前请先逐项让用户确认；确认后再调用 session_cleanup_delete 并传入用户确认的 sessionIds。'
      )
    },
  })

  const deleteTool = defineTool({
    name: 'session_cleanup_delete',
    description:
      '永久删除指定的闲置会话（必须来自 session_cleanup_scan 的候选，且已由用户明确确认）。' +
      '删除不可恢复；会重新校验会话是否仍符合闲置条件，并调用 dsh-manage-session 的清理接口。',
    parameters: {
      sessionIds: {
        type: 'array',
        items: { type: 'string' },
        required: true,
        description: '用户确认要删除的会话 id 列表',
      },
      days: { type: 'number', description: '闲置天数，未传时用会话设置里的闲置天数（内置默认 7 天）' },
    },
    output: toolOutput,
    async execute(args) {
      const ids = validIds(args?.sessionIds)
      if (ids.length === 0) return 'sessionIds 不能为空。'
      const days = clampDays(args?.days, defaultDays())
      const candidates = await computeCandidates(ctx, days)
      if (!candidates.ok) return `扫描失败：${candidates.error}`
      const eligible = new Set(candidates.items.map((item) => item.id))
      const blocked = ids.filter((id) => !eligible.has(id))
      if (blocked.length > 0) {
        return `以下会话已不在可清理列表里（可能已收藏、有新活动或刚被查看），未执行删除：${blocked.join(', ')}`
      }
      const result = await purgeSessions(ctx, null, ids)
      if (!result.ok) return `删除失败：${result.error}`
      const bytesById = new Map(candidates.items.map((item) => [item.id, item.bytes ?? 0]))
      const freedBytes = Number.isFinite(result.freedBytes)
        ? result.freedBytes
        : (Array.isArray(result.purgedIds) ? result.purgedIds : ids)
          .reduce((sum, id) => sum + (bytesById.get(id) ?? 0), 0)
      return `已清理 ${result.purged ?? ids.length} 个会话，释放约 ${formatBytes(freedBytes)}。` +
        (result.requiresRestart ? '（侧栏显示可能需刷新或重启后更新）' : '')
    },
  })

  ctx.tools.register(scanTool)
  ctx.tools.register(deleteTool)
}

export default apply
