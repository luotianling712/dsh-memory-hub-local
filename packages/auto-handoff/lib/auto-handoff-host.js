// 自动会话交接：上下文压力到达阈值时，让当前 Agent 写交接单并换到新会话，
// 客户端轮询 /api/memory-hub/handoff 后自动打开新会话。
//
// 依赖的 Host 服务都按可选处理（tokenMeter / sessionController / workingDirectory），
// 缺失时对应功能降级，不影响记忆与笔记。
import { defineTool } from '@deepseek-ai/dsh-tools'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { isLoopbackRequest, normalizeCwdForCompare, writeJson } from 'dsh-memory-hub-core/http-guards'
import { emitHubRuntimeEvent, recordHubRuntimeActivity } from 'dsh-memory-hub-core/runtime'

const API = '/api/memory-hub/handoff'
const PENDING_TTL_MS = 5 * 60 * 1000
const HANDOFF_RELATIVE = 'projects/session-handoff/current.md'
const TEMPLATE_RELATIVE = 'projects/session-handoff/template.md'

/**
 * v2.11.0：内置交接单模板。新工作区首次交接时若本地没有 template.md，就按此内容写入，
 * 不依赖任何其它工作区是否已存在模板文件。
 */
const TEMPLATE_CONTENT = `# 交接单模板

> 写在新会话第一条消息之前。只写「新会话不读就会做错」的内容，控制在1500token以内。
> 已沉淀进记忆/笔记的只写一句引用，不重复抄。

## 任务
- 目标：
- 验收标准：

## 当前状态
- 已完成：
- 进行中 / 卡点：

## 已定决策
- 决策 → 理由

## 已否决方案
- 方案 → 否决原因（防止新会话重走）

## 未验证假设
- （标「待核实」）

## 文件与定位
- 路径或资源 → 用来干什么（关键行号附上）

## 下一步第一个动作
- 每个动作后标授权状态：auth: granted（用户已授权，可直接执行）/ auth: required（只能做方案准备与取证，执行前须用户确认）
- 具体到一个工具调用或一句指令

## 旧会话指针
- sessionId：
- 关键事件 seq 范围：
- 回查提示：什么情况下才需要翻旧会话

## 常驻约束引用
- 相关记忆名 / skill 名（不展开正文）
`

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
 * v2.10.0：为新交接会话生成一个可辨认的标题。
 * 优先用 Agent 在 handoff_now 里传来的 title（从交接单总结）；
 * 没传则从交接单正文提取「任务-目标」或一级标题；最后兜底到时间戳。
 * 标题限定单行、去掉 Markdown 标记，控制在 40 个字符以内。
 */
export function deriveHandoffTitle(content, passedTitle) {
  const normalize = (value) => {
    if (typeof value !== 'string') return ''
    return value
      .split('\n')[0]
      .replace(/^\s*#{1,6}\s*/, '')
      .replace(/^\s*[-*+]\s*/, '')
      .replace(/\*\*/g, '')
      .replace(/^\s*[（(]?目标[）)]?\s*[:：]?\s*/, '')
      .trim()
  }
  const fromPassed = normalize(passedTitle)
  if (fromPassed !== '') return fromPassed.slice(0, 40)
  const text = typeof content === 'string' ? content : ''
  const lines = text.split('\n')
  // 「## 任务」下的「- 目标：」行是交接单里最稳定的任务摘要来源。
  for (let i = 0; i < lines.length; i++) {
    if (/^##\s*任务/.test(lines[i])) {
      for (let j = i + 1; j < lines.length && j <= i + 6; j++) {
        if (/^##\s/.test(lines[j])) break
        const m = lines[j].match(/^\s*[-*+]\s*目标\s*[:：]\s*(.+)$/)
        if (m && normalize(m[1]) !== '') return normalize(m[1]).slice(0, 40)
      }
    }
  }
  for (const line of lines) {
    const m = line.match(/^\s*[-*+]\s*目标\s*[:：]\s*(.+)$/)
    if (m && normalize(m[1]) !== '') return normalize(m[1]).slice(0, 40)
  }
  for (const line of lines) {
    if (/^#\s+/.test(line)) {
      const heading = normalize(line)
      if (heading !== '') return heading.slice(0, 40)
    }
  }
  return '会话交接 ' + new Date().toISOString().slice(0, 16).replace('T', ' ')
}

/**
 * D-001 修复：从交接单的「下一步第一个动作」节解析授权状态，避免自动交接把「需授权」的动作当已确认。
 * 只读该节（到下一个 `##` 为止），避免正文其它位置的授权字样干扰。
 * 返回 'granted' | 'required' | 'unmarked'：
 * - 出现 `auth: required`（或「需授权/待授权」）= required；
 * - 只出现 `auth: granted` = granted；
 * - 两者同时出现按 required（保守）；该节缺失或没标 = unmarked（调用方按 required 处理）。
 */
export function readNextActionAuth(content) {
  const text = typeof content === 'string' ? content : ''
  const lines = text.split('\n')
  const body = []
  let inSection = false
  for (const line of lines) {
    if (!inSection) {
      if (/^##\s+下一步第一个动作/.test(line)) inSection = true
      continue
    }
    if (/^##\s+/.test(line)) break
    body.push(line)
  }
  if (!inSection) return 'unmarked'
  const section = body.join('\n')
  // 「需授权」要容得下「需用户授权」「需要用户确认」这几种自然语言写法，否则历史交接单会漏判。
  const required = /auth\s*[:：]\s*required/i.test(section) || /需(?:要)?[^。\n]{0,6}(?:授权|确认)|待(?:授权|确认)/.test(section)
  const granted = /auth\s*[:：]\s*granted/i.test(section)
  if (required) return 'required'
  if (granted) return 'granted'
  return 'unmarked'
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
  // v2.1.0（P0-3）：交接的 4 个运行时可调项统一存进 hub-settings.json；
  // handoff.json 不再读写（首次启动由 core 迁移器备份后改名为 .migrated）。
  // 这里的 HTTP 路由保留旧字段名（enabled/thresholdRatio/thresholdTokens/cooldownMs）兼容旧客户端，
  // 内部映射到 hub 字段 handoffEnabled/handoffThresholdRatio/handoffThresholdTokens/handoffCooldownMs。
  // v2.0.1：同记忆根的共享运行时；达到交接阈值时先触发 before-handoff（recall-check 自检）再发交接提醒。
  const runtime = config.hubRuntime
  const hubSettings = config.hubSettings && typeof config.hubSettings.values === 'function' ? config.hubSettings : undefined
  const FALLBACK = { handoffEnabled: true, handoffThresholdRatio: 0.5, handoffThresholdTokens: 0, handoffCooldownMs: 600000 }
  const currentSettings = () => hubSettings ? hubSettings.values() : FALLBACK
  const API_TO_HUB = {
    enabled: 'handoffEnabled',
    thresholdRatio: 'handoffThresholdRatio',
    thresholdTokens: 'handoffThresholdTokens',
    cooldownMs: 'handoffCooldownMs',
  }
  const publicConfig = () => {
    const s = currentSettings()
    return {
      enabled: s.handoffEnabled,
      thresholdRatio: s.handoffThresholdRatio,
      thresholdTokens: s.handoffThresholdTokens,
      cooldownMs: s.handoffCooldownMs,
    }
  }
  const publicSources = () => {
    const sources = hubSettings?.sources?.() ?? {}
    const out = {}
    for (const [apiKey, hubKey] of Object.entries(API_TO_HUB)) out[apiKey] = sources[hubKey] ?? 'default'
    return out
  }
  const publicOverrides = () => {
    const overrides = hubSettings?.overrides?.() ?? {}
    const out = {}
    for (const [apiKey, hubKey] of Object.entries(API_TO_HUB)) {
      if (Object.prototype.hasOwnProperty.call(overrides, hubKey)) out[apiKey] = overrides[hubKey]
    }
    return out
  }
  const updateConfig = async (patch) => {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return { ok: false, error: 'patch 必须是对象' }
    if (!hubSettings) return { ok: false, error: '共享设置句柄缺失，无法保存' }
    const mapped = {}
    for (const key of Object.keys(patch)) {
      const hubKey = API_TO_HUB[key]
      if (hubKey === undefined) return { ok: false, error: `未知字段：${key}` }
      mapped[hubKey] = patch[key]
    }
    const result = await hubSettings.update(mapped)
    if (!result.ok) return { ok: false, error: result.error }
    return { ok: true, config: publicConfig(), sources: publicSources(), overrides: publicOverrides() }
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
  /**
   * 等待客户端打开的新会话。v2.11.0：改为按工作区分别记录，避免两个工作区几乎同时交接时
   * 前端轮询拿到对方的会话。键为规范化 cwd，值为 {sessionId, sourceSessionId, createdAt, cwd}。
   */
  const pendingByCwd = new Map()
  /** 兼容旧视图：最近一条 pending，供不传 cwd 的调用方与既有测试读取。 */
  let pendingOpen = null

  const expirePending = () => {
    if (pendingOpen !== null && Date.now() - pendingOpen.createdAt > PENDING_TTL_MS) pendingOpen = null
    for (const [key, value] of pendingByCwd) {
      if (Date.now() - value.createdAt > PENDING_TTL_MS) pendingByCwd.delete(key)
    }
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
      '并调用 handoff_now 工具，把交接单全文作为 content 参数传入，' +
      '同时给出一个能区分本次任务的简短 title（不超过 40 字，作为新会话标题）。' +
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
      'title 为可选的新会话标题，请用一句话概括交接单里的任务，便于在会话列表里辨认；省略时插件会从交接单目标自动提取。' +
      '工具会保存交接单、创建同一工作区的新会话、用 title 命名、向新会话注入交接单并通知界面切换。' +
      '只在自动交接提醒后调用，或用户明确要求交接时调用。',
    parameters: {
      content: {
        type: 'string',
        required: true,
        description: '完整交接单 Markdown 文本（含目标、当前状态、已定决策、已否决、未验证假设、文件定位、下一步、旧会话指针）',
      },
      title: {
        type: 'string',
        description: '可选的新会话标题，一句话概括交接任务（不超过 40 字）；省略时从交接单目标自动提取。',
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
        // v2.11.0：新工作区首次交接时补一份模板，保证每个工作区都有同一份字段参考。
        const templatePath = join(dir, 'template.md')
        try {
          if (!existsSync(templatePath)) writeFileSync(templatePath, TEMPLATE_CONTENT, 'utf8')
        } catch (templateError) {
          // 模板写入失败不阻断交接本身。
          console.warn('[dsh-memory-hub-local] handoff template write failed:', templateError instanceof Error ? templateError.message : String(templateError))
        }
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
      let renameError = ''
      const title = deriveHandoffTitle(content, args?.title)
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
        const pendingValue = { sessionId: newSessionId, sourceSessionId: session.id, createdAt: Date.now(), cwd }
        pendingOpen = pendingValue
        pendingByCwd.set(normalizeCwdForCompare(cwd), pendingValue)
        try {
          // D-001 修复：注入文案不再无条件「直接执行」。交接单「下一步第一个动作」未标 granted 时，
          // 只允许准备与取证，执行前须用户确认（历史事故：需授权的功能改造被自动越过）。
          const auth = readNextActionAuth(content)
          const instruction = auth === 'granted'
            ? '读取后直接执行交接单里的「下一步第一个动作」，不要重复询问已完成的信息。'
            : '读取后先做允许的准备与取证（读文件、复现、对比现状），把方案与证据准备充分；' +
              '该动作被标注为需授权（或未标注授权状态），涉及执行、改配置、改插件代码、删除或覆盖数据之前必须向用户请求确认，不得自动越过。'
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
                    instruction,
                },
              ],
            },
            AbortSignal.timeout(15000),
          )
        } catch (error) {
          promptError = error instanceof Error ? error.message : String(error)
        }
        // v2.10.0：显式设置新会话标题，避免 DSH 根据首条提示生成千篇一律的「读取交接单并继续执行」。
        // rename 失败不影响交接本身（会话已建、提示已注入、界面照常切换），只记入返回值。
        try {
          if (typeof svc.rename === 'function') {
            await svc.rename({ sessionId: newSessionId, title })
          }
        } catch (error) {
          renameError = error instanceof Error ? error.message : String(error)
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
        `标题「${title}」${renameError === '' ? '已设置' : `设置失败（${renameError}）`}，` +
        '界面将在数秒内自动切换到新会话。旧会话保留为档案。'
      )
    },
  })

  ctx.tools.register(tool)

  ctx.on('session/event', (session, event) => {
    if (!session || !event || event.type !== 'turn/end') return
    const s = currentSettings()
    if (!s.handoffEnabled) return
    if (session.header?.origin === 'subagent' || (session.header?.delegationDepth ?? 0) > 0) return
    if (handedOff.has(session.id)) return
    const last = requestedAt.get(session.id)
    if (last !== undefined && Date.now() - last < s.handoffCooldownMs) return
    const pressure = readPressure(ctx, session)
    if (!reachedThreshold({ thresholdRatio: s.handoffThresholdRatio, thresholdTokens: s.handoffThresholdTokens }, pressure)) return
    // v2.0.1：自动交接在压缩前切走旧会话，旧会话之后不会再触发 compaction/summary；
    // 在此触发 before-handoff，让 recall-check 有机会在归档前补做一次「压缩同级」自检并提醒。
    try { emitHubRuntimeEvent(runtime, 'before-handoff', session) } catch {}
    if (!nudge(session, pressure)) return
    requestedAt.set(session.id, Date.now())
    recordHubRuntimeActivity(runtime, 'handoff', {
      sessionId: session.id,
      kind: 'nudge',
      ratio: pressure?.ratio ?? null,
      tokens: pressure?.tokens ?? null,
    })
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
                const cwdParam = url.searchParams.get('cwd')
                // v2.11.0：前端带 cwd 轮询时只返回本工作区的待打开会话；不带 cwd 时退回单例视图兼容旧调用。
                const scopedPending = cwdParam ? (pendingByCwd.get(normalizeCwdForCompare(cwdParam)) ?? null) : pendingOpen
                const body = { ok: true, pending: scopedPending, config: publicConfig(), sources: publicSources(), overrides: publicOverrides() }
                if (url.searchParams.get('view') === 'full') {
                  body.handoff = readHandoffDocs(cwdParam ?? '')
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
                  // v2.11.0：从所有工作区条目里按 sessionId 找到并消费，避免 A 工作区消费不到 B 的会话。
                  let consumed = false
                  for (const [key, value] of pendingByCwd) {
                    if (value.sessionId === body.sessionId) {
                      pendingByCwd.delete(key)
                      consumed = true
                      break
                    }
                  }
                  if (pendingOpen !== null && pendingOpen.sessionId === body.sessionId) pendingOpen = null
                  writeJson(res, 200, { ok: true, consumed, pending: pendingOpen })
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
