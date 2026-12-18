// 会话历史检索：把宿主 ctx.sessionQuery 的检索能力接进统一面板与模型工具。
//
// 依赖都按可选处理：sessionQuery 缺失时路由返回 503、工具返回明确提示，
// 不影响记忆、笔记、自检与交接。模型工具按工作区（精确 cwd）隔离，
// 只能检索当前会话所在工作区的历史会话，与官方 session-query 工具同一安全边界。
import { defineTool } from '@deepseek-ai/dsh-tools'
import { isAbsolute } from 'node:path'
import { isLoopbackRequest, normalizeCwdForCompare, parseUrl, writeJson } from 'dsh-memory-hub-core/http-guards'
import { recordSessionViews } from 'dsh-memory-hub-core/session-views'

const SEARCH_API = '/api/memory-hub/sessions'
const EVENTS_API = '/api/memory-hub/sessions/events'
const READ_API = '/api/memory-hub/sessions/read'
const RECENT_API = '/api/memory-hub/sessions/recent'

/** 两个 cwd 是否指向同一目录（容忍尾斜杠与 Windows 大小写）。 */
function sameCwd(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  return normalizeCwdForCompare(a) === normalizeCwdForCompare(b)
}

/**
 * 解析查询参数里的 cwd。空串表示「全部工作区」；非空但不是绝对路径是非法输入，
 * 不能当成不限范围（旧实现 `!isAbsolute(cwd)` 会静默放开成全量，这里直接报错）。
 * @returns {{ ok: true, cwd: string } | { ok: false, error: string }}
 */
function readCwdParam(url) {
  const raw = (url.searchParams.get('cwd') ?? '').trim()
  if (raw === '') return { ok: true, cwd: '' }
  if (!isAbsolute(raw)) return { ok: false, error: 'cwd 必须为空或绝对路径' }
  return { ok: true, cwd: raw }
}

function clampInt(value, fallback, min, max) {
  const n = Number.parseInt(String(value ?? ''), 10)
  if (!Number.isInteger(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

function sessionCwd(ctx, session) {
  const workingDirectory = ctx.get?.('workingDirectory')
  try {
    const current = workingDirectory?.get?.(session)
    if (typeof current === 'string' && current !== '') return current
  } catch {}
  const headerCwd = session?.header?.cwd
  return typeof headerCwd === 'string' ? headerCwd : ''
}

function blockText(blocks) {
  if (typeof blocks === 'string') return blocks
  if (!Array.isArray(blocks)) return ''
  return blocks
    .map((block) => {
      if (!block || typeof block !== 'object') return ''
      if (block.type === 'text' && typeof block.text === 'string') return block.text
      if (block.type === 'reasoning' && typeof block.text === 'string') return block.text
      return ''
    })
    .filter(Boolean)
    .join('\n')
}

function eventText(event) {
  if (!event || typeof event !== 'object') return ''
  const d = event.data ?? {}
  if (event.type === 'user/message') {
    const t = blockText(d.content) || blockText(d.message?.content)
    if (t) return t
  }
  if (event.type === 'assistant/message' || event.type === 'system/message' || event.type === 'developer/message') {
    const t = blockText(d.message?.content) || blockText(d.content)
    if (t) return t
  }
  if (event.type === 'tool/result') {
    const t = blockText(d.message?.content) || blockText(d.content)
    if (t) return t
  }
  if (event.type === 'tool/call') {
    return `${d.name ?? 'tool'} ${d.arguments ?? ''}`.trim()
  }
  if (event.type === 'compaction/summary') {
    const t = blockText(d.summary)
    if (t) return t
  }
  try {
    return JSON.stringify(event, null, 2)
  } catch {
    return String(event.type ?? 'event')
  }
}

function truncateText(text, max) {
  const value = typeof text === 'string' ? text : String(text ?? '')
  if (value.length <= max) return value
  return value.slice(0, max) + `\n…（已截断，原长 ${value.length} 字符）`
}

function formatTime(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return ''
  try {
    return new Date(ms).toISOString()
  } catch {
    return ''
  }
}

async function titleMap(query, records) {
  const map = new Map()
  const ids = [...new Set(records.map((r) => r?.header?.id).filter((id) => typeof id === 'string' && id !== ''))]
  if (ids.length === 0) return map
  try {
    const results = await query.readTitleSnapshots(ids)
    for (const item of results ?? []) {
      if (item?.status !== 'fulfilled') continue
      const title = item.value?.title?.title
      if (typeof title === 'string' && title !== '') map.set(item.sessionId, title)
    }
  } catch {}
  return map
}

function publicSession(record, title, bestMatch) {
  const header = record?.header ?? {}
  return {
    id: header.id ?? '',
    title: title ?? '',
    cwd: header.cwd ?? null,
    createdAt: header.createdAt ?? null,
    parentSession: header.parentSession ?? null,
    live: record?.live === true,
    persisted: record?.persisted === true,
    bestMatch: bestMatch
      ? {
          seq: bestMatch.seq,
          type: bestMatch.type,
          time: bestMatch.time ?? null,
          surface: bestMatch.surface ?? null,
          snippet: typeof bestMatch.snippet === 'string' ? truncateText(bestMatch.snippet, 2000) : '',
        }
      : null,
  }
}

function eventSummary(event, max) {
  return {
    seq: event?.seq ?? null,
    type: event?.type ?? '',
    time: event?.time ?? null,
    surface: event?.surface ?? null,
    text: truncateText(eventText(event), max),
  }
}

export function apply(ctx, config = {}) {
  const service = () => ctx.get?.('sessionQuery')
  // 体验设置里的会话列表每页条数作为默认值（未传 limit 时使用）
  const defaultListLimit = () => {
    const n = config?.hubSettings?.values?.()?.sessionListLimit
    return Number.isInteger(n) && n >= 1 ? Math.min(n, 50) : 8
  }

  const searchRoute = (req, res) => {
    void (async () => {
      try {
        if (!isLoopbackRequest(req)) return writeJson(res, 403, { ok: false, error: 'loopback only' })
        const sq = service()
        if (!sq || typeof sq.searchSessions !== 'function') {
          return writeJson(res, 503, { ok: false, error: '当前宿主没有 sessionQuery 服务，会话历史检索不可用' })
        }
        const url = parseUrl(req, SEARCH_API)
        const q = (url.searchParams.get('q') ?? '').trim()
        const cwdParam = readCwdParam(url)
        if (!cwdParam.ok) return writeJson(res, 400, { ok: false, error: cwdParam.error })
        const cwd = cwdParam.cwd
        const limit = clampInt(url.searchParams.get('limit'), defaultListLimit(), 1, 50)
        let records = []
        const matches = new Map()
        if (q === '') {
          const all = await sq.listSessions()
          records = (all ?? [])
            .filter((r) => r?.header?.origin !== 'subagent')
            .filter((r) => cwd === '' || sameCwd(r?.header?.cwd, cwd))
            .sort((a, b) => (b?.header?.createdAt ?? 0) - (a?.header?.createdAt ?? 0))
            .slice(0, limit)
        } else {
          const sessionFilters = cwd === '' ? undefined : [{ kind: 'cwd', values: [cwd] }]
          const page = await sq.searchSessions({ query: q, sessionFilters, limit })
          records = (page?.items ?? []).filter((r) => r?.header?.origin !== 'subagent')
          for (const record of records) matches.set(record.header?.id, record.bestMatch)
        }
        const titles = await titleMap(sq, records)
        const items = records.map((record) => publicSession(record, titles.get(record.header?.id) ?? '', matches.get(record.header?.id)))
        // 非空查询的命中算一次「检索查看」；空查询只是列表浏览，不记。
        if (q !== '') {
          try { await recordSessionViews(records.map((record) => record?.header?.id)) } catch {}
        }
        writeJson(res, 200, { ok: true, items })
      } catch (error) {
        writeJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
      }
    })()
  }

  const eventsRoute = (req, res) => {
    void (async () => {
      try {
        if (!isLoopbackRequest(req)) return writeJson(res, 403, { ok: false, error: 'loopback only' })
        const sq = service()
        if (!sq || typeof sq.searchEvents !== 'function') {
          return writeJson(res, 503, { ok: false, error: '当前宿主没有 sessionQuery 服务，会话历史检索不可用' })
        }
        const url = parseUrl(req, EVENTS_API)
        const sessionId = (url.searchParams.get('sessionId') ?? '').trim()
        const q = (url.searchParams.get('q') ?? '').trim()
        const cwdParam = readCwdParam(url)
        if (!cwdParam.ok) return writeJson(res, 400, { ok: false, error: cwdParam.error })
        const cwd = cwdParam.cwd
        if (sessionId === '' || q === '') return writeJson(res, 400, { ok: false, error: 'sessionId 与 q 必填' })
        const limit = clampInt(url.searchParams.get('limit'), 10, 1, 30)
        const page = await sq.searchEvents({ sessionId, query: q, limit })
        if (isAbsolute(cwd) && !sameCwd(page?.session?.cwd, cwd)) {
          return writeJson(res, 403, { ok: false, error: '该会话不在当前工作区' })
        }
        const titles = await titleMap(sq, [{ header: page?.session ?? { id: sessionId } }])
        const items = (page?.items ?? []).map((hit) => ({
          seq: hit.seq,
          type: hit.type,
          time: hit.time ?? null,
          surface: hit.surface ?? null,
          snippet: truncateText(hit.snippet ?? '', 2000),
        }))
        try { await recordSessionViews([sessionId]) } catch {}
        writeJson(res, 200, {
          ok: true,
          session: { id: page?.session?.id ?? sessionId, title: titles.get(sessionId) ?? '', cwd: page?.session?.cwd ?? null },
          items,
          hasMore: page?.nextCursor !== undefined,
        })
      } catch (error) {
        writeJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
      }
    })()
  }

  const readRoute = (req, res) => {
    void (async () => {
      try {
        if (!isLoopbackRequest(req)) return writeJson(res, 403, { ok: false, error: 'loopback only' })
        const sq = service()
        if (!sq || typeof sq.readEvent !== 'function') {
          return writeJson(res, 503, { ok: false, error: '当前宿主没有 sessionQuery 服务，会话历史检索不可用' })
        }
        const url = parseUrl(req, READ_API)
        const sessionId = (url.searchParams.get('sessionId') ?? '').trim()
        const seq = Number.parseInt(url.searchParams.get('seq') ?? '', 10)
        const cwdParam = readCwdParam(url)
        if (!cwdParam.ok) return writeJson(res, 400, { ok: false, error: cwdParam.error })
        const cwd = cwdParam.cwd
        if (sessionId === '' || !Number.isInteger(seq) || seq < 0) {
          return writeJson(res, 400, { ok: false, error: 'sessionId 与 seq 必填' })
        }
        const before = clampInt(url.searchParams.get('before'), 2, 0, 10)
        const after = clampInt(url.searchParams.get('after'), 2, 0, 10)
        const window = await sq.readEvent({ sessionId, seq, before, after })
        if (isAbsolute(cwd) && !sameCwd(window?.session?.cwd, cwd)) {
          return writeJson(res, 403, { ok: false, error: '该会话不在当前工作区' })
        }
        try { await recordSessionViews([sessionId]) } catch {}
        writeJson(res, 200, {
          ok: true,
          session: { id: window?.session?.id ?? sessionId, cwd: window?.session?.cwd ?? null },
          target: eventSummary(window?.target, 20000),
          events: (window?.events ?? []).map((event) => eventSummary(event, 400)),
          startSeq: window?.startSeq ?? null,
          endSeq: window?.endSeq ?? null,
        })
      } catch (error) {
        writeJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
      }
    })()
  }

  const recentRoute = (req, res) => {
    void (async () => {
      try {
        if (!isLoopbackRequest(req)) return writeJson(res, 403, { ok: false, error: 'loopback only' })
        const sq = service()
        if (!sq || typeof sq.readSurface !== 'function') {
          return writeJson(res, 503, { ok: false, error: '当前宿主没有 sessionQuery 服务，会话历史检索不可用' })
        }
        const url = parseUrl(req, RECENT_API)
        const sessionId = (url.searchParams.get('sessionId') ?? '').trim()
        const cwdParam = readCwdParam(url)
        if (!cwdParam.ok) return writeJson(res, 400, { ok: false, error: cwdParam.error })
        const cwd = cwdParam.cwd
        if (sessionId === '') return writeJson(res, 400, { ok: false, error: 'sessionId 必填' })
        const limit = clampInt(url.searchParams.get('limit'), 10, 1, 30)
        const surface = await sq.readSurface(sessionId)
        if (isAbsolute(cwd) && !sameCwd(surface?.session?.cwd, cwd)) {
          return writeJson(res, 403, { ok: false, error: '该会话不在当前工作区' })
        }
        const titles = await titleMap(sq, [{ header: surface?.session ?? { id: sessionId } }])
        const events = (surface?.events ?? [])
          .slice(-limit)
          .map((event) => eventSummary(event, 2000))
        try { await recordSessionViews([sessionId]) } catch {}
        writeJson(res, 200, {
          ok: true,
          session: { id: surface?.session?.id ?? sessionId, title: titles.get(sessionId) ?? '', cwd: surface?.session?.cwd ?? null },
          events,
        })
      } catch (error) {
        writeJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
      }
    })()
  }

  ctx.effect(
    () => ctx.webServer.register({ kind: 'exact', path: SEARCH_API, handler: searchRoute }),
    'dsh-memory-hub: sessions search route',
  )
  ctx.effect(
    () => ctx.webServer.register({ kind: 'exact', path: EVENTS_API, handler: eventsRoute }),
    'dsh-memory-hub: sessions events route',
  )
  ctx.effect(
    () => ctx.webServer.register({ kind: 'exact', path: READ_API, handler: readRoute }),
    'dsh-memory-hub: sessions read route',
  )
  ctx.effect(
    () => ctx.webServer.register({ kind: 'exact', path: RECENT_API, handler: recentRoute }),
    'dsh-memory-hub: sessions recent route',
  )

  const toolOutput = {
    schema: { type: 'string' },
    render: (_args, value) => [{ type: 'text', text: value }],
  }

  const searchTool = defineTool({
    name: 'session_history_search',
    description:
      '在当前工作区的历史会话中按关键词全文检索（不包含当前会话）。返回会话标题、sessionId 与最佳匹配片段；' +
      '需要查看某个历史会话里的匹配事件时调用 session_history_events，需要看某条事件的上下文时调用 session_history_read。' +
      '只用于检索过去会话说过做过的东西，不要用它写记忆。',
    parameters: {
      query: { type: 'string', required: true, description: '关键词或短语（按字面量全文检索，不是 FTS 语法）' },
    },
    output: toolOutput,
    async execute(args, exec) {
      const sq = service()
      if (!sq || typeof sq.searchSessions !== 'function') return '当前宿主没有 sessionQuery 服务，无法检索会话历史。'
      const queryText = typeof args?.query === 'string' ? args.query.trim() : ''
      if (queryText === '') return 'query 不能为空。'
      const session = exec?.agent?.session
      const cwd = sessionCwd(ctx, session)
      if (cwd === '') return '无法确定当前会话的工作目录，无法检索会话历史。'
      try {
        const page = await sq.searchSessions({
          query: queryText,
          sessionFilters: [{ kind: 'cwd', values: [cwd] }],
          limit: 20,
        })
        const records = (page?.items ?? [])
          .filter((r) => r?.header?.origin !== 'subagent')
          .filter((r) => r?.header?.id !== session?.id)
          .slice(0, 10)
        if (records.length === 0) return `没有在当前工作区（${cwd}）的历史会话中找到与「${queryText}」匹配的内容。`
        try { await recordSessionViews(records.map((record) => record?.header?.id)) } catch {}
        const titles = await titleMap(sq, records)
        const lines = records.map((record, index) => {
          const header = record.header ?? {}
          const match = record.bestMatch
          return `${index + 1}. ${titles.get(header.id) || '(无标题)'} [${header.id}] ${formatTime(header.createdAt)}` +
            (match ? `\n   命中 seq=${match.seq} type=${match.type}: ${truncateText(String(match.snippet ?? '').replace(/\s+/g, ' '), 280)}` : '')
        })
        return truncateText(
          `在 ${records.length} 个历史会话中找到匹配（工作区 ${cwd}）：\n\n${lines.join('\n')}\n\n` +
            '下一步：用 session_history_events 查看某个会话内的匹配事件，或用 session_history_read 读某条事件的上下文。',
          12000,
        )
      } catch (error) {
        return `会话历史检索失败：${error instanceof Error ? error.message : String(error)}`
      }
    },
  })

  const eventsTool = defineTool({
    name: 'session_history_events',
    description:
      '在同一个工作区的某个历史会话内按关键词检索事件。sessionId 来自 session_history_search 的结果；' +
      '返回命中事件的 seq、类型与片段，用 seq 调用 session_history_read 看上下文。',
    parameters: {
      sessionId: { type: 'string', required: true, description: '历史会话 id（来自 session_history_search）' },
      query: { type: 'string', required: true, description: '关键词或短语' },
    },
    output: toolOutput,
    async execute(args, exec) {
      const sq = service()
      if (!sq || typeof sq.searchEvents !== 'function') return '当前宿主没有 sessionQuery 服务，无法检索会话历史。'
      const sessionId = typeof args?.sessionId === 'string' ? args.sessionId.trim() : ''
      const queryText = typeof args?.query === 'string' ? args.query.trim() : ''
      if (sessionId === '' || queryText === '') return 'sessionId 与 query 不能为空。'
      const session = exec?.agent?.session
      const cwd = sessionCwd(ctx, session)
      if (cwd === '') return '无法确定当前会话的工作目录，无法检索会话历史。'
      try {
        const page = await sq.searchEvents({ sessionId, query: queryText, limit: 20 })
        if (!sameCwd(page?.session?.cwd, cwd)) return '该会话不在当前工作区，拒绝检索。'
        if (page?.session?.id === session?.id) return '不检索当前会话自身；当前会话的内容请在上下文里查看。'
        if (page?.session?.origin === 'subagent' || (page?.session?.delegationDepth ?? 0) > 0) {
          return '不检索 subagent 子会话，只检索顶层历史会话。'
        }
        const items = (page?.items ?? []).slice(0, 15)
        if (items.length === 0) return `该会话中没有与「${queryText}」匹配的事件。`
        try { await recordSessionViews([sessionId]) } catch {}
        const lines = items.map((hit) =>
          `- seq=${hit.seq} type=${hit.type} ${formatTime(hit.time)}: ${truncateText(String(hit.snippet ?? '').replace(/\s+/g, ' '), 300)}`)
        return truncateText(
          `会话 ${sessionId} 内匹配到 ${items.length} 条事件：\n${lines.join('\n')}\n\n用 session_history_read(sessionId, seq) 读取某条事件的完整内容与前后文。`,
          12000,
        )
      } catch (error) {
        return `会话历史检索失败：${error instanceof Error ? error.message : String(error)}`
      }
    },
  })

  const readTool = defineTool({
    name: 'session_history_read',
    description: '读取同一个工作区的一个历史会话中指定事件（seq）的完整内容，以及前后各 2 条事件的摘要。',
    parameters: {
      sessionId: { type: 'string', required: true, description: '历史会话 id' },
      seq: { type: 'number', required: true, description: '事件序号 seq（非负整数）' },
    },
    output: toolOutput,
    async execute(args, exec) {
      const sq = service()
      if (!sq || typeof sq.readEvent !== 'function') return '当前宿主没有 sessionQuery 服务，无法读取会话历史。'
      const sessionId = typeof args?.sessionId === 'string' ? args.sessionId.trim() : ''
      const seq = Number(args?.seq)
      if (sessionId === '' || !Number.isInteger(seq) || seq < 0) return 'sessionId 与 seq 必填，seq 必须是非负整数。'
      const session = exec?.agent?.session
      const cwd = sessionCwd(ctx, session)
      if (cwd === '') return '无法确定当前会话的工作目录，无法读取会话历史。'
      try {
        const window = await sq.readEvent({ sessionId, seq, before: 2, after: 2 })
        if (!sameCwd(window?.session?.cwd, cwd)) return '该会话不在当前工作区，拒绝读取。'
        if (window?.session?.id === session?.id) return '不读取当前会话自身；当前会话的内容请在上下文里查看。'
        if (window?.session?.origin === 'subagent' || (window?.session?.delegationDepth ?? 0) > 0) {
          return '不读取 subagent 子会话，只检索顶层历史会话。'
        }
        try { await recordSessionViews([sessionId]) } catch {}
        const target = window?.target
        const neighbors = (window?.events ?? [])
          .filter((event) => event.seq !== seq)
          .map((event) => `- seq=${event.seq} type=${event.type} ${formatTime(event.time)}: ${truncateText(String(eventText(event)).replace(/\s+/g, ' '), 160)}`)
        const targetText = truncateText(eventText(target), 16000)
        return truncateText(
          `会话 ${sessionId} · seq=${seq} · type=${target?.type ?? '?'} · ${formatTime(target?.time)}\n\n${targetText}\n\n` +
            (neighbors.length > 0 ? `前后事件摘要：\n${neighbors.join('\n')}` : ''),
          20000,
        )
      } catch (error) {
        return `会话历史读取失败：${error instanceof Error ? error.message : String(error)}`
      }
    },
  })

  ctx.tools.register(searchTool)
  ctx.tools.register(eventsTool)
  ctx.tools.register(readTool)
}

export default apply
