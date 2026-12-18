// 自动会话交接：上下文压力到达阈值时，让当前 Agent 写交接单并换到新会话，
// 客户端轮询 /api/memory-hub/handoff 后自动打开新会话。
//
// 依赖的 Host 服务都按可选处理（tokenMeter / sessionController / workingDirectory），
// 缺失时对应功能降级，不影响记忆与笔记。
import { defineTool } from '@deepseek-ai/dsh-tools'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { isLoopbackRequest, writeJson } from 'dsh-memory-hub-core/http-guards'
import { emitHubRuntimeEvent } from 'dsh-memory-hub-core/runtime'

const API = '/api/memory-hub/handoff'
const PENDING_TTL_MS = 5 * 60 * 1000
const HANDOFF_RELATIVE = 'projects/session-handoff/current.md'
const TEMPLATE_RELATIVE = 'projects/session-handoff/template.md'

async function readJsonBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 1024 * 1024) return undefined
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return undefined
  }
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

function handoffDir(cwd) {
  return join(cwd, 'projects', 'session-handoff')
}

/**
 * 解析 cwd 所属的工作区；新建会话带上 workspaceId，会话才会归入该工作区而不是「未分组」。
 * workspaceRegistry 缺失、路径未在注册表里或 realpath 抛错时返回 null，调用方照旧只传 cwd。
 */
export async function resolveWorkspace(ctx, cwd) {
  const registry = ctx.get?.('workspaceRegistry')
  if (!registry || typeof registry.resolveByPath !== 'function') return null
  try {
    const workspace = await registry.resolveByPath(cwd)
    if (!workspace || typeof workspace.id !== 'string' || workspace.id === '') return null
    return workspace
  } catch {
    return null
  }
}

/**
 * 把已存在但未归组的会话挂到 cwd 所属工作区，用于补救历史遗留的「未分组」会话。
 * 宿主会校验会话 header 的 cwd 与工作区路径 canonical 一致，不一致直接报错，不会误挂。
 */
export async function attachWorkspaceSession(ctx, cwd, sessionId) {
  if (typeof cwd !== 'string' || cwd === '' || !isAbsolute(cwd)) {
    return { ok: false, error: 'cwd 必填且必须是绝对路径' }
  }
  const id = typeof sessionId === 'string' ? sessionId.trim() : ''
  if (id === '') return { ok: false, error: 'sessionId 必填' }
  const workspace = await resolveWorkspace(ctx, cwd)
  if (workspace === null) return { ok: false, error: '该目录没有登记的工作区，无法归组' }
  if (typeof workspace.attachSession !== 'function') {
    return { ok: false, error: '工作区实体不支持 attachSession' }
  }
  try {
    await workspace.attachSession(id)
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
  return {
    ok: true,
    sessionId: id,
    workspaceId: workspace.id,
    workspaceTitle: typeof workspace.title === 'string' ? workspace.title : '',
  }
}

/** Return the pressure readings, or null when the meter has nothing usable. */
export function readPressure(ctx, session) {
  const meter = ctx.get?.('tokenMeter')
  if (!meter || typeof meter.contextPressure !== 'function') return null
  let value
  try {
    value = meter.contextPressure(session)
  } catch {
    return null
  }
  if (!value || typeof value !== 'object') return null
  const tokens =
    typeof value.pressureTokens === 'number' && value.pressureTokens > 0
      ? value.pressureTokens
      : typeof value.projectedTokens === 'number' && value.projectedTokens > 0
        ? value.projectedTokens
        : null
  const window = typeof value.contextWindow === 'number' && value.contextWindow > 0 ? value.contextWindow : null
  const ratio = tokens !== null && window !== null ? tokens / window : null
  return { tokens, window, ratio }
}

function reachedThreshold(config, pressure) {
  if (pressure === null) return false
  if (config.thresholdTokens > 0 && pressure.tokens !== null && pressure.tokens >= config.thresholdTokens) return true
  return pressure.ratio !== null && pressure.ratio >= config.thresholdRatio
}

export function apply(ctx, config = {}) {
  const cfg = {
    enabled: config.enabled !== false,
    thresholdRatio: Number.isFinite(Number(config.thresholdRatio)) ? Number(config.thresholdRatio) : 0.5,
					thresholdTokens: Number.isFinite(Number(config.thresholdTokens)) ? Number(config.thresholdTokens) : 0,
    cooldownMs: Number.isFinite(Number(config.cooldownMs)) ? Number(config.cooldownMs) : 10 * 60 * 1000,
    // v2.0.1：同记忆根的共享运行时；达到交接阈值时先触发 before-handoff（recall-check 自检）再发交接提醒
    runtime: config.hubRuntime,
  }
  // 统一面板里的交接设置写入记忆根目录下的 handoff.json 旁车文件；
  // profile 配置仍是默认值，旁车只存用户覆盖，null 表示恢复 profile 默认。
  const defaults = { ...cfg }
  const settingsDir = typeof config.settingsDir === 'string' ? config.settingsDir : ''
  const settingsFile = settingsDir === '' ? '' : join(settingsDir, 'handoff.json')
  const CONFIG_KEYS = ['enabled', 'thresholdRatio', 'thresholdTokens', 'cooldownMs']

  const validateConfigField = (key, value) => {
    if (key === 'enabled') return typeof value === 'boolean' ? value : undefined
    if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
    if (key === 'thresholdRatio') return value > 0 && value <= 1 ? value : undefined
    if (key === 'thresholdTokens') return Number.isInteger(value) && value >= 0 && value <= 100000000 ? value : undefined
    if (key === 'cooldownMs') return Number.isInteger(value) && value >= 0 && value <= 86400000 ? value : undefined
    return undefined
  }

  const readConfigOverrides = () => {
    if (settingsFile === '') return {}
    let parsed
    try {
      parsed = JSON.parse(readFileSync(settingsFile, 'utf8'))
    } catch {
      return {}
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out = {}
    for (const key of CONFIG_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(parsed, key)) continue
      const value = validateConfigField(key, parsed[key])
      if (value !== undefined) out[key] = value
    }
    return out
  }

  const applyConfigOverrides = (overrides) => {
    for (const key of CONFIG_KEYS) cfg[key] = Object.prototype.hasOwnProperty.call(overrides, key) ? overrides[key] : defaults[key]
  }

  const publicConfig = () => ({
    enabled: cfg.enabled,
    thresholdRatio: cfg.thresholdRatio,
    thresholdTokens: cfg.thresholdTokens,
    cooldownMs: cfg.cooldownMs,
  })

  applyConfigOverrides(readConfigOverrides())

  const updateConfig = async (patch) => {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return { ok: false, error: 'patch 必须是对象' }
    if (settingsFile === '') return { ok: false, error: '未配置交接设置目录，无法保存' }
    const validated = {}
    for (const key of Object.keys(patch)) {
      if (!CONFIG_KEYS.includes(key)) return { ok: false, error: `未知字段：${key}` }
      if (patch[key] === null) {
        validated[key] = null
        continue
      }
      const value = validateConfigField(key, patch[key])
      if (value === undefined) return { ok: false, error: `字段不合法：${key}` }
      validated[key] = value
    }
    let next
    try {
      mkdirSync(settingsDir, { recursive: true })
      // 读-改-写在文件锁内完成，避免并发保存互相覆盖。
      await withFileLock(settingsFile, async () => {
        next = readConfigOverrides()
        for (const key of Object.keys(validated)) {
          if (validated[key] === null) delete next[key]
          else next[key] = validated[key]
        }
        // 原子写入：先写临时文件再 rename，避免中断时把 handoff.json 写成半截 JSON。
        const tmp = join(settingsDir, `.handoff.json.${process.pid}-${randomUUID()}.tmp`)
        writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
        try {
          renameSync(tmp, settingsFile)
        } catch (error) {
          try { rmSync(tmp, { force: true }) } catch {}
          throw error
        }
      })
    } catch (error) {
      return { ok: false, error: `写入失败：${error instanceof Error ? error.message : String(error)}` }
    }
    applyConfigOverrides(next)
    return { ok: true, config: publicConfig(), overrides: next }
  }

  const readHandoffDocs = (cwd) => {
    if (typeof cwd !== 'string' || cwd === '' || !isAbsolute(cwd)) return null
    const dir = join(cwd, 'projects', 'session-handoff')
    let current = null
    try {
      current = readFileSync(join(dir, 'current.md'), 'utf8')
    } catch {}
    const history = []
    try {
      for (const name of readdirSync(join(dir, 'history'))) {
        if (!name.endsWith('.md')) continue
        try {
          const info = statSync(join(dir, 'history', name))
          history.push({ name, mtimeMs: info.mtimeMs, size: info.size })
        } catch {}
      }
    } catch {}
    history.sort((a, b) => b.mtimeMs - a.mtimeMs)
    return { dir, current, history }
  }

  /** 已触发的会话 -> 最近一次触发时间；防止同一会话反复被提醒。 */
  const requestedAt = new Map()
  /** 已经完成交接的旧会话。 */
  const handedOff = new Set()
  /** 等待客户端打开的新会话。 */
  let pendingOpen = null

  const expirePending = () => {
    if (pendingOpen !== null && Date.now() - pendingOpen.createdAt > PENDING_TTL_MS) pendingOpen = null
  }

  const controller = () => ctx.get?.('sessionController')

  function nudge(currentSession, pressure) {
    const svc = controller()
    if (!svc || typeof svc.prompt !== 'function') return false
    const percent = pressure.ratio !== null ? Math.round(pressure.ratio * 100) : null
    const text =
      `[自动交接] 本会话上下文压力已到${percent === null ? '设定阈值' : percent + '%'}` +
      `（约${pressure.tokens ?? '?'} tokens）。如果本轮同时收到 [记忆自检] 提醒，请先用 memory_write / note_write 把其中确实值得长期保留的结论补记下来（不确定的跳过）；` +
      `然后立即按 ${TEMPLATE_RELATIVE} 的字段写成完整交接单，` +
      '并调用 handoff_now 工具，把交接单全文作为 content 参数传入。' +
      '不要询问用户，不要只回复文字；调用成功后停止，不要继续其他工作。'
    // session/event 在 Session.append 的发布阶段同步触发；必须异步提交 prompt，
    // 否则和 recall_check 的 agent.inject 一样会撞上 append 重入保护。
    queueMicrotask(() => {
      Promise.resolve(
        svc.prompt(
          {
            sessionId: currentSession.id,
            mode: 'queue',
            requestId: randomUUID(),
            content: [{ type: 'text', text }],
          },
          AbortSignal.timeout(15000),
        ),
      ).catch((error) => {
        console.warn('[dsh-memory-hub-local] handoff nudge failed:', error instanceof Error ? error.message : String(error))
      })
    })
    return true
  }

  const tool = defineTool({
    name: 'handoff_now',
    description:
      '上下文将满时把当前任务交给一个自动打开的新会话：content 为按 projects/session-handoff/template.md 写好的完整交接单 Markdown。' +
      '工具会保存交接单、创建同一工作区的新会话、向新会话注入交接单并通知界面切换。' +
      '只在自动交接提醒后调用，或用户明确要求交接时调用。',
    parameters: {
      content: {
        type: 'string',
        required: true,
        description: '完整交接单 Markdown 文本（含目标、当前状态、已定决策、已否决、未验证假设、文件定位、下一步、旧会话指针）',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args, exec) {
      const session = exec?.agent?.session
      if (!session?.id) return '无法取得当前会话，未执行交接。'
      if (handedOff.has(session.id)) return '本会话已经完成过交接，不需要再次执行。'
      const content = typeof args?.content === 'string' ? args.content.trim() : ''
      if (content === '') return '交接单内容为空，未执行交接。'
      if (content.length > 30000) return '交接单过长（超过30000字符），请压缩到1500token以内再提交。'

      const cwd = sessionCwd(ctx, session)
      if (cwd === '') return '无法确定当前会话的工作目录，未执行交接。'
      const svc = controller()
      if (!svc || typeof svc.create !== 'function' || typeof svc.prompt !== 'function') {
        return '当前主机没有 sessionController 服务，无法创建新会话。'
      }

      const dir = handoffDir(cwd)
      const current = join(dir, 'current.md')
      try {
        mkdirSync(dir, { recursive: true })
        if (existsSync(current)) {
          const history = join(dir, 'history')
          mkdirSync(history, { recursive: true })
          const stamp = new Date().toISOString().replace(/[:.]/g, '-')
          renameSync(current, join(history, `current-${stamp}.md`))
        }
        let text = content
        if (!text.includes(session.id)) {
          text +=
            `\n\n## 旧会话指针\n- sessionId：${session.id}\n` +
            '- 回查提示：需要追溯原始讨论时回查此会话。\n'
        }
        // 原子写入：先写临时文件再 rename，避免写到一半留下截断的交接单。
        const tmp = join(dir, `.current.md.${process.pid}-${randomUUID()}.tmp`)
        writeFileSync(tmp, text.endsWith('\n') ? text : text + '\n', 'utf8')
        try {
          renameSync(tmp, current)
        } catch (error) {
          try { rmSync(tmp, { force: true }) } catch {}
          throw error
        }
      } catch (error) {
        return `写入交接单失败：${error instanceof Error ? error.message : String(error)}`
      }

      let newSessionId
      let workspace = null
      let promptError = ''
      try {
        // sessionController.create 拒绝同时给 workspaceId 与 cwd
        // （"session.create accepts workspaceId or cwd, not both"），必须二选一：
        // 有工作区就只传 workspaceId（cwd 由 workspace.path 决定并自动 attachSession）。
        workspace = await resolveWorkspace(ctx, cwd)
        const createRequest = workspace !== null ? { workspaceId: workspace.id } : { cwd }
        // 沿用当前会话的 agent preset，否则新会话会退回默认 preset。
        const preset = session.header?.agentPreset
        if (typeof preset === 'string' && preset !== '') createRequest.agentPreset = preset
        const created = await svc.create(createRequest)
        newSessionId = created?.sessionId
        if (typeof newSessionId !== 'string' || newSessionId === '') {
          return '创建新会话失败：sessionController.create 没有返回 sessionId。'
        }
        // 新会话已经建出来：立刻登记（即使下面的首条提示注入失败，界面也能切过去、不会成孤儿）。
        handedOff.add(session.id)
        pendingOpen = { sessionId: newSessionId, sourceSessionId: session.id, createdAt: Date.now() }
        try {
          await svc.prompt(
            {
              sessionId: newSessionId,
              mode: 'queue',
              requestId: randomUUID(),
              content: [
                {
                  type: 'text',
                  text:
                    `[会话交接] 请先读 ${HANDOFF_RELATIVE}，按交接单继续。` +
                    '读取后直接执行交接单里的「下一步第一个动作」，不要重复询问已完成的信息。',
                },
              ],
            },
            AbortSignal.timeout(15000),
          )
        } catch (error) {
          promptError = error instanceof Error ? error.message : String(error)
        }
      } catch (error) {
        return `交接单已写入，但创建/启动新会话失败：${error instanceof Error ? error.message : String(error)}`
      }

      const workspaceNote =
        workspace !== null && typeof workspace.title === 'string' && workspace.title !== ''
          ? `（已归入工作区「${workspace.title}」）`
          : ''
      if (promptError !== '') {
        return (
          `交接单已写入 ${HANDOFF_RELATIVE}，新会话 ${newSessionId} 已创建${workspaceNote}，` +
          `但首条交接提示注入失败：${promptError}。界面仍会自动切换到新会话，请在那里手动提醒它读交接单。`
        )
      }
      return (
        `交接完成：交接单已写入 ${HANDOFF_RELATIVE}，新会话 ${newSessionId} 已创建并注入交接单${workspaceNote}，` +
        '界面将在数秒内自动切换到新会话。旧会话保留为档案。'
      )
    },
  })

  ctx.tools.register(tool)

  ctx.on('session/event', (session, event) => {
    if (!session || !event || event.type !== 'turn/end' || !cfg.enabled) return
    if (session.header?.origin === 'subagent' || (session.header?.delegationDepth ?? 0) > 0) return
    if (handedOff.has(session.id)) return
    const last = requestedAt.get(session.id)
    if (last !== undefined && Date.now() - last < cfg.cooldownMs) return
    const pressure = readPressure(ctx, session)
    if (!reachedThreshold(cfg, pressure)) return
    // v2.0.1：自动交接在压缩前切走旧会话，旧会话之后不会再触发 compaction/summary；
    // 在此触发 before-handoff，让 recall-check 有机会在归档前补做一次「压缩同级」自检并提醒。
    try { emitHubRuntimeEvent(cfg.runtime, 'before-handoff', session) } catch {}
    if (!nudge(session, pressure)) return
    requestedAt.set(session.id, Date.now())
  })

  ctx.on('session/disposed', (session) => {
    if (!session?.id) return
    requestedAt.delete(session.id)
    handedOff.delete(session.id)
  })

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: API,
        handler: (req, res) => {
          void (async () => {
            try {
              if (!isLoopbackRequest(req)) {
                writeJson(res, 403, { ok: false, error: 'loopback only' })
                return
              }
              if (req.method === 'GET') {
                expirePending()
                let url
                try {
                  url = new URL(req.url ?? API, 'http://127.0.0.1')
                } catch {
                  url = new URL(API, 'http://127.0.0.1')
                }
                const body = { ok: true, pending: pendingOpen, config: publicConfig() }
                if (url.searchParams.get('view') === 'full') {
                  body.handoff = readHandoffDocs(url.searchParams.get('cwd') ?? '')
                }
                writeJson(res, 200, body)
                return
              }
              if (req.method === 'POST') {
                const contentType = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
                if (contentType !== 'application/json') {
                  return writeJson(res, 415, { ok: false, error: 'content-type application/json required' })
                }
                const body = await readJsonBody(req)
                if (body?.action === 'consume') {
                  expirePending()
                  if (pendingOpen !== null && pendingOpen.sessionId === body.sessionId) {
                    pendingOpen = null
                    writeJson(res, 200, { ok: true, consumed: true, pending: null })
                  } else {
                    writeJson(res, 200, { ok: true, consumed: false, pending: pendingOpen })
                  }
                  return
                }
                if (body?.action === 'config') {
                  const result = await updateConfig(body.patch)
                  writeJson(res, result.ok ? 200 : 400, result)
                  return
                }
                if (body?.action === 'attach') {
                  const result = await attachWorkspaceSession(ctx, body.cwd, body.sessionId)
                  writeJson(res, result.ok ? 200 : 400, result)
                  return
                }
              }
              writeJson(res, 400, { ok: false, error: 'unsupported request' })
            } catch (error) {
              writeJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
            }
          })()
        },
      }),
    'dsh-memory-hub: handoff route',
  )
}

export default apply
