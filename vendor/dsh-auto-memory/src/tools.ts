/**
 * 模型可见的记忆工具面:memory_write / memory_read / memory_list / memory_delete。
 * 语义对齐 Claude Code 的 Memory 工具。
 *
 * 审查修复后的统一规则:
 * - 所有需要 project 作用域的工具在无 owning agent(无可信 cwd)时一律拒绝,
 *   与 memory_write 一致——绝不静默落到 process.cwd() 派生的错误项目目录。
 * - enableUserScope=false 时,user 层从一切路径(读/列/删的默认搜索、显式指定)
 *   一并剔除,不只挡写入——"跨项目不串扰"对全部工具成立。
 * - memory_write 未指定 scope 时先全层查重:已有同名记忆在哪个层就更新哪个层
 *   (查重更新优先于新建,避免跨层同名分叉)。
 * - 不追加自定义会话事件(第三方事件类型会导致 resume 拒读);审计走 tool/result。
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { MemoryStore } from './store.ts'
import { normalizeName, memoryScore, DEFAULT_IMPORTANCE, detectSecrets, isCurrentMemory } from './store.ts'
import { indexByteBudget } from './prompt.ts'
import { LIBRARY_QUERY_LIMIT, recallState, recallNotes, searchRecall } from './recall.ts'
import { availableForRecall } from './procedure.ts'
import type { SearchExposure } from './audit.ts'
import { crossProjectSources, loadCrossProjectMemories } from './cross-project.ts'
import type { WorktreeReferences } from './worktree-references.ts'
import { readSourceContext, SOURCE_CONTEXT_STATES } from './source-context.ts'
import { buildMemoryHistory, HISTORY_ISSUES, parseMemoryInstant, resolveMemoryAt, type MemoryAtFailure } from './memory-history.ts'
import { listMemorySnapshots, memoryLimits, projectKey } from './store.ts'
import { recordRecallWrite } from './recall-usage.js'
import { expandLinks } from './links.ts'
import { isEventDate } from './event-date.ts'
import type { MemoryRecord, MemoryScope, SessionMemoryMode } from './types.ts'
import { descriptionSimilarity, nameCoverage, MATCH } from './matching.ts'

const recallFields = {
  event: { type: 'boolean', description: '这条记忆是一次独立记录的事件' },
  occurredOn: { type: 'string', description: '已知的事件日期（YYYY-MM-DD）' },
  status: { type: 'string', enum: ['candidate', 'verified', 'disputed', 'superseded'] },
  disabled: { type: 'boolean', description: '该记忆被用户排除在自动注入之外时出现' },
  expired: { type: 'boolean', description: '该记忆超过保质期（validUntil）时出现' },
  supersededBy: { type: 'string', description: '该记忆的继任者名称（已知时）' },
} as const

const memoryAtErrors: Record<MemoryAtFailure, string> = {
  'invalid-time': 'Use a past or present ISO timestamp with a timezone offset.',
  'incomplete-history': 'Version history has broken or conflicting links; the version at this time is unknown.',
  'unconfirmed-time': 'A required effective time has not been confirmed in the Memory Library.',
  'conflicting-dates': 'Saved validity dates conflict; review them in the Memory Library.',
  'outside-interval': 'No saved version was effective at the requested time.',
  disputed: 'The version at the requested time is disputed; verify its source before relying on it.',
}

/**
 * 索引占用分档(1.8.0,纯函数):75%/90% 两级(受 Claude Code 官方 auto-memory
 * 近限提示启发;官方为行数/字节硬顶的提醒+报错,我们折成净预算占用比)。
 */
export function indexLevelFor(usageRatio: number): 'getting-full' | 'near-cap' | undefined {
  return usageRatio >= 0.9 ? 'near-cap' : usageRatio >= 0.75 ? 'getting-full' : undefined
}

/** 解析可选 scope 参数;未指定时返回 undefined(由调用方按查重/配置语义决定)。 */
function parseExplicitScope(raw: string | undefined): MemoryScope | undefined {
  if (raw === undefined) return undefined
  if (raw === 'user' || raw === 'project') return raw
  throw new Error(`invalid scope: ${JSON.stringify(raw)} (expected 'project' or 'user')`)
}

/** 注册记忆工具。 */
/** 注册记忆工具。enableUserScope/maxBytes 传**可变配置对象**(1.4.0 设置中心热切换;读时求值)。 */
export function registerMemoryTools(ctx: Context, store: MemoryStore, config: { enableUserScope: boolean, maxBytes: number }, options: {
  worktrees?: WorktreeReferences
  sessionMode?: (session: Session | undefined) => SessionMemoryMode
  onSearch?: (event: SearchExposure) => Promise<void>
} = {}): void {
  const canReadOtherProjects = (session: Session | undefined) => (options.sessionMode?.(session) ?? 'default') === 'default'
  const requireCrossProjectAccess = (session: Session | undefined): void => {
    if (!canReadOtherProjects(session)) throw new Error('本会话只能访问当前工作区的记忆。')
  }
  const readOnlySource = async (scope: string | undefined, session: Session | undefined, signal?: AbortSignal, project?: string) => {
    if (scope !== 'cross_project' && scope !== 'worktree') return undefined
    requireCrossProjectAccess(session)
    const cwd = session?.header.cwd
    if (scope === 'cross_project') {
      if (project === undefined) throw new Error('读取跨项目结果时请使用搜索结果里的项目 ID。')
      const [source] = await crossProjectSources(store, requireCwd(cwd), project, signal)
      return { source: source!, scope, current: () => canReadOtherProjects(session) }
    }
    const grant = cwd ? await options.worktrees?.resolve(cwd, signal) : undefined
    if (!cwd || grant === undefined) throw new Error('请先在记忆库中关联 worktree，或审核现有链接。')
    return {
      source: grant.source, scope,
      current: async () => (options.sessionMode?.(session) ?? 'default') === 'default'
        && await options.worktrees?.current(cwd, grant) === true,
    }
  }
  const access = (session: Session | undefined) => {
    const mode = options.sessionMode?.(session) ?? 'default'
    if (mode === 'off') throw new Error('本会话已关闭持久记忆。')
    const user = mode === 'default' && config.enableUserScope
    const scopes = (scope?: MemoryScope): readonly MemoryScope[] => {
      if (scope === undefined) return user ? ['user', 'project'] : ['project']
      if (scope === 'user' && !user) throw new Error(mode === 'workspace'
        ? '本会话只能访问当前工作区的记忆。'
        : "user scope is disabled by configuration (enableUserScope: false); use 'project'")
      return [scope]
    }
    return { user, scopes }
  }
  const register = (definition: Parameters<typeof ctx.tools.register>[0]): void => {
    ctx.tools.register(definition, options.sessionMode === undefined ? undefined : {
      when: ({ agent }) => options.sessionMode?.(agent.session) !== 'off',
    })
  }

  /** 需要 project 作用域时可信赖的会话 cwd;缺失即拒绝(与官方 tool-todo 同语义)。 */
  const requireCwd = (cwd: string | undefined): string => {
    if (cwd === undefined) throw new Error('该记忆工具需要所属的 agent 会话（缺少会话 cwd，无法解析 project 作用域）')
    return cwd
  }

  register(defineTool({
    name: 'memory_write',
    description: '写入或更新一条持久记忆（应跨会话保留的事实）。更新已有记忆时复用同一个 name，不要另起新名造成近似重复。何时写：用户自述身份或偏好（user）；用户纠正或确认你的工作方式（feedback，正文包含 **Why:** 与 **How to apply:** 行）；出现进行中的工作、目标或约束（project，日期写绝对日期）；值得再访的外部资源（reference）。不要保存代码库或 AGENTS.md/CLAUDE.md 已记录的内容。',
    parameters: {
      name: {
        type: 'string', required: true,
        description: 'kebab-case 标识符（如 "user-prefers-python"）；也是存储键——复用即更新',
      },
      description: {
        type: 'string', required: true,
        description: '注入记忆索引的一行摘要，尽量不超过约 160 字符',
      },
      type: {
        type: 'string', required: true, enum: ['user', 'feedback', 'project', 'reference'],
        description: 'user=用户是谁；feedback=该怎样工作（Why/How to apply）；project=进行中的工作/目标；reference=外部指针',
      },
      body: {
        type: 'string', required: true,
        description: 'Markdown 正文。可用 [[other-name]] 交叉引用。普通 feedback 含 **Why:** 与 **How to apply:** 行。',
      },
      procedure: { type: 'boolean', description: '提出一条供人工审核的可复用流程（此前已验证）。type 用 feedback，并含四段 Markdown：## Preconditions、## Steps、## Verification、## Source。记录成功的检查过程与观察位置。' },
      title: {
        type: 'string',
        description: '可选的、显示在索引里的易读标题（任意语言）；缺省用 name',
      },
      pinned: {
        type: 'boolean',
        description: '置顶该记忆：在索引里排最前，预算截断时不丢，也不会因过期被隐藏。仅在用户明确要求永久保留时使用；传 false 取消置顶',
      },
      disabled: {
        type: 'boolean',
        description: '软静音：文件保留但不进入注入索引（模型看不到，但未删除）。用户说「别再提这个」之类时使用；传 false 取消静音',
      },
      scope: {
        type: 'string', enum: ['project', 'user'],
        description: 'project：仅当前工作区的会话；user：该用户的所有会话。默认：在同名记忆已存在的层级更新，否则 project',
      },
      validUntilDays: {
        type: 'integer',
        description: '可选保质期（天，1-3650），用于时效性事实（计划、价格、版本、日程）。过期后停止注入直到续期——传新值续期，传 0 清除。永久记忆省略该项',
      },
      keywords: {
        type: 'string',
        description: '可选 3-5 个逗号分隔的同义词/别名（如 "db,postgres,psycopg2"）；措辞不同时帮助召回。不确定可省略',
      },
      autoMerge: {
        type: 'boolean',
        description: '默认 true：写入前自动查重，若已有条目与新内容高度重复（描述复述或名字几乎同名）直接把新内容并入该条目、不新建。确实需要保留两条独立记忆时才传 false。',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string', required: true },
          operation: { type: 'string', required: true, enum: ['created', 'updated', 'merged'] },
          scope: { type: 'string', required: true, enum: ['project', 'user'] },
          pinned: { type: 'boolean', required: true },
          redacted: { type: 'integer' },
          procedurePendingReview: { type: 'boolean' },
          indexLevel: { type: 'string', enum: ['getting-full', 'near-cap'] },
          similar: {
            type: 'array',
            items: { type: 'object', additionalProperties: false, properties: { name: { type: 'string' }, scope: { type: 'string' }, score: { type: 'number' } } },
          },
          mergedInto: {
            type: 'object', additionalProperties: false,
            properties: { name: { type: 'string' }, scope: { type: 'string' }, score: { type: 'number' } },
          },
        },
      },
      render: (_args, value) => [{ type: 'text', text: `Memory ${value.operation}: ${value.name} (${value.scope}${value.pinned ? ', pinned' : ''})${value.procedurePendingReview ? ' — procedure awaiting review in Memory Library' : ''}${(value.redacted ?? 0) > 0 ? ` — ⚠ ${String(value.redacted)} secret(s) detected and redacted; do not store credentials in memories` : ''}${value.indexLevel === 'getting-full' ? ' — note: the memory index is filling up' : ''}${value.indexLevel === 'near-cap' ? ' — note: the memory index is near its budget; consider merging related memories instead of adding new ones' : ''}${value.mergedInto !== undefined ? ' — 已自动并入「' + value.mergedInto.name + '」（相似度 ' + Math.round(value.mergedInto.score * 100) + '%），未新建；如确需两条独立记忆可传 autoMerge=false' : ''}${Array.isArray(value.similar) && value.similar.length > 0 ? ` — 可能重复（仅提示，不阻塞）：` + value.similar.map((item: { name: string, scope: string, score: number }) => `${item.name} (${item.scope}, ${Math.round(item.score * 100)}%)`).join('、') + '；可 memory_read 对照后合并或改名' : ''}` }],
    },
    async execute(args, exec) {
      const policy = access(exec.agent?.session)
      const cwd = requireCwd(exec.agent?.session.header.cwd)
      const name = normalizeName(args.name)
      // 未显式指定 scope:先在可访问层内查重,命中层即更新层;未命中落到 project
      const explicit = parseExplicitScope(args.scope)
      if (explicit !== undefined) policy.scopes(explicit)
      const existing = await store.findIn(name, policy.scopes(), cwd)
      const scope = explicit ?? existing?.scope ?? 'project'
      const limits = memoryLimits()
      if (args.body.length > limits.bodyChars && (args.procedure === true || (existing?.scope === scope && existing.procedure === true))) {
        throw new Error(`procedure 正文超过 ${limits.bodyChars} 字符（含来源与验证段落），未写入记忆。`)
      }
      const titleText = args.title !== undefined ? args.title.trim() : ''
      const descriptionText = args.description.trim()
      const keywordList = args.keywords !== undefined ? args.keywords.split(/[,，、]/).map(k => k.trim()).filter(k => k.length > 0) : []
      if (titleText.length > limits.titleChars) throw new Error(`标题超过 ${limits.titleChars} 字符（当前 ${titleText.length} 字符），未写入记忆——请缩短标题。`)
      if (descriptionText.length > limits.descriptionChars) throw new Error(`描述超过 ${limits.descriptionChars} 字符（当前 ${descriptionText.length} 字符），未写入记忆——请缩短描述，或把细节写进正文。`)
      if (args.body.length > limits.bodyChars) throw new Error(`正文超过 ${limits.bodyChars} 字符（当前 ${args.body.length} 字符），未写入记忆——请压缩正文、拆分记忆，或把长内容保存为笔记。`)
      if (keywordList.length > limits.keywordCount) throw new Error(`关键词最多 ${limits.keywordCount} 个（收到 ${keywordList.length} 个），未写入记忆。`)
      const longKeyword = keywordList.find(k => k.length > limits.keywordChars)
      if (longKeyword !== undefined) throw new Error(`关键词超过 ${limits.keywordChars} 字符（${JSON.stringify(longKeyword)}），未写入记忆。`)
      // 密钥透明告警(1.6.0):脱敏一直在 store 单点发生(静默),这里给写入方
      // 一句明确回执——模型知道自己刚试图存密钥,下次学会不存。
      // title 也过 store 脱敏但不在 body/description 主战场——一并计数防漏报(审查修复)
      const secretHits = detectSecrets(`${args.description}\n${args.body}\n${args.title ?? ''}`)
      // 有效期(1.6.0):天数 → epoch;0 = 清除哨兵;越界(负数/超上限)按未传
      // 处理(继承/永久)——与固化层 sanitize 同口径,防"出生即过期"的不可见记忆(审查修复)
      const days = args.validUntilDays
      const validUntil = days === undefined
        ? undefined
        : days === 0
          ? 0
          : Number.isSafeInteger(days) && days >= 1 && days <= 3650
            ? Date.now() + days * 86_400_000
            : undefined
      // v2.15.0：写入前自动查重合并——与现有条目描述复述（Jaccard ≥ 匹配阈值）或名字几乎同名时，
      // 把新内容并入该条目（正文追加、关键词并集、标题/描述/类型保留原条目），不新建条目。
      // 护栏：procedure / 事件记忆不合并（会破坏验证与审计语义）；合并后正文超限则退回新建。
      let mergeTarget: MemoryRecord | undefined
      let mergeScore = 0
      // v2.15.1：仅「新建」走自动合并；同名更新（已有条目）直接更新目标，不再并到相近条目——
      // 2.15.0 的 bug：更新一条记忆时被并进另一条相似记忆，目标本身反而不更新。
      if (existing === null && args.autoMerge !== false) {
        try {
          const readable = policy.scopes()
          for (const item of await store.listAll(cwd)) {
            if (!readable.includes(item.scope) || (item.name === name && item.scope === scope)) continue
            if (item.disabled === true || item.status === 'superseded' || item.procedure === true || item.event === true) continue
            const score = Math.max(descriptionSimilarity(item.description, descriptionText), nameCoverage(item.name, name))
            if (score >= MATCH.DESCRIPTION_SIMILARITY && score > mergeScore) {
              mergeTarget = item
              mergeScore = score
            }
          }
        } catch {}
      }
      if (mergeTarget !== undefined) {
        const mergedBody = `${mergeTarget.body.trim()}\n\n## 自动合并（自「${args.title ?? name}」）\n${args.body.trim()}`
        if (mergedBody.length <= limits.bodyChars) {
          const mergedKeywords = [...(mergeTarget.keywords ?? []), ...keywordList]
            .filter((keyword, index, list) => list.indexOf(keyword) === index)
            .slice(0, limits.keywordCount)
          await store.write({
            name: mergeTarget.name,
            title: mergeTarget.title,
            description: mergeTarget.description,
            type: mergeTarget.type,
            body: mergedBody,
            ...(mergeTarget.pinned === true ? { pinned: true } : {}),
            ...(mergeTarget.validUntil !== undefined ? { validUntil: mergeTarget.validUntil } : {}),
            ...(mergedKeywords.length > 0 ? { keywords: mergedKeywords } : {}),
          }, mergeTarget.scope, cwd)
          try { recordRecallWrite(`${args.title ?? ''}\n${args.description ?? ''}\n${args.body ?? ''}`, 'memory') } catch {}
          const mergeBudget = indexByteBudget(config.maxBytes)
          const mergeIdxBytes = (policy.user && mergeTarget.scope !== 'user'
            ? Buffer.byteLength(store.readIndexSync('user') ?? '', 'utf8')
            : 0)
            + Buffer.byteLength(store.readIndexSync(mergeTarget.scope, cwd) ?? '', 'utf8')
          const mergeUsage = mergeBudget > 0 ? mergeIdxBytes / mergeBudget : 0
          const mergeLevel = indexLevelFor(mergeUsage)
          return {
            name: mergeTarget.name,
            operation: 'merged' as const,
            scope: mergeTarget.scope,
            pinned: mergeTarget.pinned === true,
            mergedInto: { name: mergeTarget.name, scope: mergeTarget.scope, score: Math.round(mergeScore * 100) / 100 },
            ...(mergeLevel !== undefined ? { indexLevel: mergeLevel } : {}),
          }
        }
      }
      const saved = await store.write({
        name,
        title: titleText.length > 0 ? titleText : undefined,
        ...(args.pinned !== undefined ? { pinned: args.pinned } : {}),
        ...(args.disabled !== undefined ? { disabled: args.disabled } : {}),
        ...(validUntil !== undefined ? { validUntil } : {}),
        ...(keywordList.length > 0 ? { keywords: keywordList } : {}),
        description: descriptionText,
        type: args.type,
        body: args.body,
        ...(args.procedure === true ? { procedure: true } : {}),
      }, scope, cwd)
      try {
        recordRecallWrite(`${args.title ?? ''}\n${args.description ?? ''}\n${args.body ?? ''}`, 'memory')
      } catch {}
      const operation: 'created' | 'updated' = existing === null || existing.scope !== scope ? 'created' : 'updated'
      // 轻量查重提示：同权限可见范围内，描述相近或名称高度覆盖的其他记忆；只提示不阻塞（v2.6.0）
      let similar: Array<{ name: string, scope: MemoryScope, score: number }> = []
      try {
        const readable = policy.scopes()
        const pool = await store.listAll(cwd)
        similar = pool
          .filter((item) => readable.includes(item.scope) && !(item.name === name && item.scope === scope) && item.disabled !== true && item.status !== 'superseded')
          .map((item) => ({ name: item.name, scope: item.scope, score: Math.max(nameCoverage(item.name, name), descriptionSimilarity(item.description, args.description)) }))
          .filter((item) => item.score >= 0.45)
          .sort((a, b) => b.score - a.score)
          .slice(0, 3)
          .map((item) => ({ name: item.name, scope: item.scope, score: Math.round(item.score * 100) / 100 }))
      } catch {}
      // 索引硬顶回执(1.7.0 引入,1.8.0 升两级——受 Claude Code 官方 auto-memory
      // 近限提示启发):75% 温和预告,90% 强提示建议合并。口径=注入整段(两层
      // 索引和;scope=user 时不再叠 user 层防双计,审查 major 修复)。劝告不阻断。
      const budgetNow = indexByteBudget(config.maxBytes)
      const idxBytes = (policy.user && scope !== 'user'
        ? Buffer.byteLength(store.readIndexSync('user') ?? '', 'utf8')
        : 0)
        + Buffer.byteLength(store.readIndexSync(scope, cwd) ?? '', 'utf8')
      const usageRatio = budgetNow > 0 ? idxBytes / budgetNow : 0
      const indexLevel = indexLevelFor(usageRatio)
      return {
        name, operation, scope, pinned: (args.pinned ?? existing?.pinned) === true,
        ...(saved?.procedure === true && saved.status !== 'verified' ? { procedurePendingReview: true } : {}),
        ...(secretHits > 0 ? { redacted: secretHits } : {}),
        ...(indexLevel !== undefined ? { indexLevel } : {}),
        ...(similar.length > 0 ? { similar } : {}),
      }
    },
    presentCall: args => ({ card: 'generic', title: `Memory write: ${String(args.name)}`, kind: 'other', rawInput: args }),
  }))

  register(defineTool({
    name: 'memory_read',
    description: '按名称读取一条持久记忆（完整正文，并解析一层 [[name]] 交叉引用）。若存在已保存的来源证据也会列出。先在注入的记忆索引里找名称。',
    parameters: {
      name: { type: 'string', required: true, description: '索引中的记忆名称（kebab-case）' },
      scope: { type: 'string', enum: ['project', 'user', 'cross_project', 'worktree'], description: '默认先查 user 再查 project。scope 用 cross_project 并配合 project 可读取另一个工作区的示例；worktree 用于读取关联 worktree。' },
      project: { type: 'string', description: 'scope 为 cross_project 时，指定结果来源的项目 ID，或精确的工作区路径或唯一的项目名。' },
      includeSourceContext: { type: 'boolean', description: '在当前工作区内，按保存的引文定位其来源会话中前后一小段上下文' },
      includeHistory: { type: 'boolean', description: '显示同一 scope 内已保存的版本及任何断裂或冲突的版本链。用于比较版本，或查找替换了某条历史记录的版本。' },
      at: { type: 'string', description: '读取在该过去时间点生效的版本，如 2026-11-23T14:30:00+08:00。需要先在记忆库确认生效时间。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string', required: true },
          description: { type: 'string', required: true },
          type: { type: 'string', required: true },
          body: { type: 'string', required: true },
          scope: { type: 'string', required: true },
          procedure: { type: 'boolean', description: '经过审核的可复用流程。先核对它的前置条件，再执行其验证动作。' },
          project: { type: 'string', description: '跨项目示例的来源项目 ID' },
          referenceProject: { type: 'string', description: '只读来源项目的标识' },
          ...recallFields,
          evidence: {
            type: 'object', additionalProperties: false,
            properties: {
              sessionId: { type: 'string', required: true },
              quote: { type: 'string', required: true },
            },
          },
          sourceContext: {
            type: 'object', additionalProperties: false,
            properties: {
              state: { type: 'string', required: true, enum: [...SOURCE_CONTEXT_STATES] },
              text: { type: 'string' },
              fromSequence: { type: 'integer' },
              toSequence: { type: 'integer' },
            },
          },
          asOf: {
            type: 'object', additionalProperties: false,
            properties: {
              at: { type: 'string', required: true, description: '查询所用的 UTC ISO 时间戳' },
              validFromMs: { type: 'integer', required: true, description: '解析区间的起始（含）' },
              validUntilMs: { type: 'integer', description: '解析区间的结束（不含），已知时给出' },
            },
          },
          history: {
            type: 'object', additionalProperties: false,
            properties: {
              latest: { type: 'string', description: '版本链完整时的最后一版。依赖前先检查它的状态与过期时间。' },
              versions: {
                type: 'array', required: true, items: {
                  type: 'object', additionalProperties: false,
                  properties: {
                    name: { type: 'string', required: true },
                    description: { type: 'string', required: true },
                    ...recallFields,
                    validFromMs: { type: 'integer', description: '用户确认的生效时间（epoch 毫秒）' },
                    validUntilMs: { type: 'integer', description: '保存的过期时间（epoch 毫秒）' },
                    sourceSession: { type: 'string' },
                  },
                },
              },
              issues: {
                type: 'array', required: true, items: {
                  type: 'object', additionalProperties: false,
                  properties: {
                    kind: { type: 'string', required: true, enum: [...HISTORY_ISSUES] },
                    name: { type: 'string', required: true },
                    related: { type: 'array', items: { type: 'string' } },
                  },
                },
              },
            },
          },
          snapshots: {
            type: 'array',
            description: '该记忆覆盖前保存在 .history 下的本地快照（新的在前）。把快照文件复制回 <name>.md 即可恢复。',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                file: { type: 'string', required: true },
                savedAt: { type: 'string', required: true },
                bytes: { type: 'integer', required: true },
              },
            },
          },
          ageDays: { type: 'integer', description: '该记忆上次更新距今天数（新鲜度信号）' },
          linked: {
            type: 'array',
            description: '正文中通过 [[name]] 引用的记忆的一行摘要',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                name: { type: 'string', required: true },
                description: { type: 'string', required: true },
                ...recallFields,
              },
            },
          },
        },
      },
      render: (_args, value) => {
        // 新鲜度(1.7.0):召回时明示信息年龄,旧信息是线索不是事实
        // 与 EXPIRED 互斥(审查 nit):过期段已是最强提示,不再叠新鲜度
        const days = value.ageDays
        const showFresh = days !== undefined && value.expired !== true && days >= 30
        const freshness = !showFresh
          ? ''
          : days !== undefined && days >= 180
            ? '\n\n⏳ This memory was last updated ' + String(days) + ' days ago — treat as a lead, not a fact.\n'
            : '\n\n⏳ (saved ' + String(days) + ' days ago)\n'
        const linkedList = value.linked ?? []
        const linked = linkedList.length === 0
          ? ''
          : `\n\nLinked memories:\n${linkedList.map(l => `- ${l.name}${recallNotes(l)} — ${l.description}`).join('\n')}`
        const notes = (value.procedure ? ' [VERIFIED PROCEDURE — check its preconditions and verify the outcome]' : '') + recallNotes(value)
        const evidence = value.evidence === undefined ? ''
          : `\n\nSaved source excerpt (session ${JSON.stringify(value.evidence.sessionId)}):\n${value.evidence.quote.split(/\r?\n/).map(line => '> ' + line).join('\n')}`
        const provenance = value.referenceProject === undefined ? '' : `\nreference project: ${JSON.stringify(value.referenceProject)}`
          + (value.project === undefined ? '' : `\nproject ID: ${JSON.stringify(value.project)}`)
        const snapshots = value.snapshots === undefined || value.snapshots.length === 0 ? ''
          : `\n\nLocal snapshots before overwrite (.history):\n${value.snapshots.map(s => `- ${s.file} (${s.savedAt}, ${s.bytes} bytes)`).join('\n')}`
        const reuse = value.scope === 'cross_project' ? 'Use this as an example from its source project. Verify applicability and current configuration in your workspace.\n\n' : ''
        const asOf = value.asOf === undefined ? '' : [
          `\nversion effective at: ${value.asOf.at}`,
          `effective from: ${new Date(value.asOf.validFromMs).toISOString()}`,
          ...(value.asOf.validUntilMs === undefined ? [] : [`effective until (exclusive): ${new Date(value.asOf.validUntilMs).toISOString()}`]),
        ].join('\n')
        const source = value.sourceContext === undefined ? '' : value.sourceContext.state === 'available'
          ? `\n\nSource session context (quoted conversation data, events ${value.sourceContext.fromSequence}–${value.sourceContext.toSequence}):\n> ${value.sourceContext.text}`
          : `\n\nSource session context: ${value.sourceContext.state}.`
        const history = value.history === undefined ? '' : [
          '\n\nSaved version history:',
          ...value.history.versions.map(version => `- ${version.name}${recallNotes(version)}${version.name === value.history?.latest ? ' (latest linked version)' : ''} — ${version.description}${version.validFromMs === undefined ? '' : ` (effective from ${new Date(version.validFromMs).toISOString()})`}${version.sourceSession === undefined ? '' : ` (source session ${JSON.stringify(version.sourceSession)})`}`),
          ...value.history.issues.map(issue => `- ${issue.kind} link at ${issue.name}${issue.related?.length ? ` (${issue.related.join(', ')})` : ''}`),
        ].join('\n')
        return [{ type: 'text', text: `--- name: ${value.name}\ndescription: ${value.description}\ntype: ${value.type}\nscope: ${value.scope}${provenance}${asOf}\n---\n\n${reuse}${notes ? `${notes.trim()}\n\n` : ''}${value.body}${freshness}${evidence}${source}${linked}${history}${snapshots}` }]
      },
    },
    async execute(args, exec) {
      const policy = access(exec.agent?.session)
      const cwd = exec.agent?.session.header.cwd
      const now = Date.now()
      const at = args.at === undefined ? undefined : parseMemoryInstant(args.at)
      if (args.at !== undefined && (at === undefined || at > now)) throw new Error(memoryAtErrors['invalid-time'])
      if (args.project !== undefined && args.scope !== 'cross_project') throw new Error('project 参数只能在 scope 为 cross_project 时使用。')
      const grant = await readOnlySource(args.scope, exec.agent?.session, exec.signal, args.project)
      const requested = await (async () => {
        if (grant !== undefined) return store.readReference(grant.source, args.name)
        const explicit = parseExplicitScope(args.scope)
        return store.findIn(args.name, policy.scopes(explicit), requireCwd(cwd))
      })()
      if (requested === null) throw new Error(`memory not found: ${JSON.stringify(normalizeName(args.name))} — call memory_list to see available names`)
      const history = at !== undefined || args.includeHistory === true
        ? buildMemoryHistory(grant === undefined ? await store.list(requested.scope, cwd, exec.signal)
          : await store.listReference(grant.source, exec.signal), requested.name)
        : undefined
      if (grant !== undefined && !(await grant.current())) throw new Error('项目引用已变化，请用当前引用重试。')
      const historical = history !== undefined && at !== undefined ? resolveMemoryAt(history, at, now) : undefined
      if (historical !== undefined && historical.state !== 'available') throw new Error(memoryAtErrors[historical.state])
      const snapshots = grant === undefined && args.includeHistory === true
        ? await listMemorySnapshots(store.dir(requested.scope, cwd), requested.name)
        : undefined
      const record = historical?.version ?? requested
      if (!availableForRecall(record, now)) throw new Error('该 procedure 当前不可复用，请在记忆库查看其状态。')
      // 读取计数(best-effort,失败不影响返回)
      if (grant === undefined && at === undefined) void store.touch(record.name, record.scope, cwd).catch(() => {})
      // 召回展开:一层 [[name]] 链接摘要(纯函数见 src/links.ts)
      const { linked } = at === undefined ? await expandLinks(record.body, record.name, async name => {
        const related = grant === undefined ? await store.findIn(name, policy.scopes(), cwd) : await store.readReference(grant.source, name)
        return related !== null && availableForRecall(related, now) ? related : null
      }, now) : { linked: [] }
      const referenceProject = grant === undefined ? undefined : await store.referenceLabel(grant.source)
      const sourceContext = args.includeSourceContext !== true ? undefined
        : grant?.scope === 'cross_project' && record.evidence !== undefined ? { state: 'outside-workspace' as const }
        : await readSourceContext(ctx, record.evidence, cwd, exec.signal)
      if (grant !== undefined && !(await grant.current())) throw new Error('项目引用已变化，请用当前引用重试。')
      // 新鲜度(1.7.0,sage-mem 思路):召回时明示"这段信息多旧"——模型自行
      // 打折旧信息,引用动作不该让陈旧记忆显得更权威
      const ageAnchor = record.updatedMs ?? record.createdMs
      const ageDays = ageAnchor !== undefined
        ? Math.max(0, Math.floor((now - ageAnchor) / 86_400_000))
        : undefined
      return {
        name: record.name, description: record.description, type: record.type, body: record.body,
        scope: grant?.scope ?? record.scope, linked,
        ...(record.procedure === true ? { procedure: true } : {}),
        ...(ageDays !== undefined && at === undefined ? { ageDays } : {}),
        ...(record.evidence !== undefined ? { evidence: record.evidence } : {}),
        ...(sourceContext !== undefined ? { sourceContext } : {}),
        ...(grant?.scope === 'cross_project' ? { project: grant.source } : {}),
        ...(referenceProject !== undefined ? { referenceProject } : {}),
        ...(historical === undefined || at === undefined ? {} : { asOf: {
          at: new Date(at).toISOString(), validFromMs: historical.from,
          ...(historical.until === undefined ? {} : { validUntilMs: historical.until }),
        } }),
        ...(history === undefined || args.includeHistory !== true ? {} : { history: {
          ...history,
          latest: history.versions.some(version => version.name === history.latest && availableForRecall(version, now)) ? history.latest : undefined,
          versions: history.versions.filter(version => availableForRecall(version, now)).map(version => ({
            name: version.name, description: version.description.slice(0, 160), ...recallState(version, now),
            ...(version.validFrom === undefined ? {} : { validFromMs: version.validFrom }),
            ...(version.validUntil === undefined ? {} : { validUntilMs: version.validUntil }),
            ...(version.evidence === undefined ? {} : { sourceSession: version.evidence.sessionId }),
          })),
        } }),
        ...(snapshots === undefined || snapshots.length === 0 ? {} : { snapshots }),
        ...recallState(record, at ?? now),
      }
    },
    isConcurrencySafe: () => true,
    presentCall: args => ({ card: 'generic', title: `Memory read: ${String(args.name)}`, kind: 'other', rawInput: args }),
  }))

  register(defineTool({
    name: 'memory_list',
    description: '列出持久记忆（name、description、type、scope）。写入前先看一遍以避免重复。',
    parameters: {
      scope: { type: 'string', enum: ['project', 'user'], description: '只列某一个 scope；默认两个都列' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          memories: {
            type: 'array', required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                name: { type: 'string', required: true },
                description: { type: 'string', required: true },
                type: { type: 'string', required: true },
                scope: { type: 'string', required: true },
                pinned: { type: 'boolean', required: true },
                importance: { type: 'integer', required: true },
              },
            },
          },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.memories.length === 0
          ? 'No memories yet.'
          : value.memories.map(m => `- ${m.name}${m.pinned ? ' 📌' : ''} (${m.scope}/${m.type}) — ${m.description}`).join('\n'),
      }],
    },
    async execute(args, exec) {
      const cwd = exec.agent?.session.header.cwd
      const scopes = access(exec.agent?.session).scopes(parseExplicitScope(args.scope))
      const memories = (await Promise.all(scopes.map(async scope => {
        const records = scope === 'project' ? await store.list(scope, requireCwd(cwd)) : await store.list(scope)
        // 三因子排序(与注入索引一致):pinned → importance×recency → name
        const now = Date.now()
        return records.filter(record => availableForRecall(record, now))
          .sort((a, b) => {
            const pa = a.pinned === true ? 0 : 1
            const pb = b.pinned === true ? 0 : 1
            if (pa !== pb) return pa - pb
            const sa = memoryScore(a, now)
            const sb = memoryScore(b, now)
            return sa !== sb ? sb - sa : a.name < b.name ? -1 : 1
          })
          .map(r => ({ name: r.name, description: r.description, type: r.type, scope: r.scope, pinned: r.pinned === true, importance: r.importance ?? DEFAULT_IMPORTANCE[r.type] }))
      }))).flat()
      return { memories }
    },
    isConcurrencySafe: () => true,
    presentCall: () => ({ card: 'generic', title: 'Memory list', kind: 'other', rawInput: null }),
  }))

  register(defineTool({
    name: 'memory_search',
    description: '按词、别名或技术标识符搜索持久记忆（支持中文）。在当前项目与 user 记忆中查找本地事实。用户提到其他项目或本地缺示例时用 cross_project。跨项目结果只是来源工作区的经验，当前工作区的事实仍需本地核实。用 memory_read 并按结果的 name、scope、project ID 读取，可配合 at 或 includeHistory 查历史版本。统计事件的累计次数时，用 eventOnly 搜索该主题并可加日期范围。聚合前先读每条命中的事件；搜索结果有上限，达到上限时缩小日期范围。',
    parameters: {
      query: { type: 'string', required: true, description: '要搜索的词、短语、路径、版本或错误码' },
      currentOnly: { type: 'boolean', description: '排除被取代、存疑、禁用和过期的记录。跨项目搜索默认 true。刻意查历史或非活跃记录时传 false。' },
      eventOnly: { type: 'boolean', description: '只搜索已记录的事件（occurrence）。非活跃条目默认排除。' },
      occurredFrom: { type: 'string', description: '最早的事件日期，含当天（YYYY-MM-DD）。无日期的记录不匹配。' },
      occurredThrough: { type: 'string', description: '最晚的事件日期，含当天（YYYY-MM-DD）。无日期的记录不匹配。' },
      procedureOnly: { type: 'boolean', description: '只返回经过人工审核的可复用流程。用于重复排查或迁移任务。' },
      scope: { type: 'string', enum: ['project', 'user', 'cross_project', 'worktree'], description: '默认搜索当前项目与 user。cross_project 返回其他项目最多五个示例。worktree 搜索关联 worktree。' },
      project: { type: 'string', description: '配合 scope cross_project 使用（可选）。把搜索限定到精确的工作区路径、唯一的项目名或已知的来源项目 ID。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          matches: {
            type: 'array', required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                name: { type: 'string', required: true },
                description: { type: 'string', required: true },
                type: { type: 'string', required: true },
                scope: { type: 'string', required: true },
                score: { type: 'number', required: true, description: '本次查询的相对排名分（0 到 1）' },
                excerpt: { type: 'string', required: true },
                procedure: { type: 'boolean' },
                project: { type: 'string', description: '把这个来源项目 ID 传给 memory_read' },
                projectLabel: { type: 'string', description: '示例来源的工作区' },
                ...recallFields,
              },
            },
          },
          query: { type: 'string', required: true },
          referenceProject: { type: 'string', description: '只读来源项目的标识' },
        },
      },
      render: (args, value) => [{
        type: 'text',
        text: value.matches.length === 0
          ? `No memories match ${JSON.stringify(value.query)}${args.scope === 'cross_project' ? ' in the selected cross-project scope.' : args.currentOnly === true ? ' among current records.' : ' — call memory_list to see all.'}`
          : (value.referenceProject === undefined ? '' : `Read-only reference project: ${JSON.stringify(value.referenceProject)}\n`) +
            value.matches.map(m => `- ${m.name} (${m.scope}/${m.type})${m.procedure ? ' [VERIFIED PROCEDURE]' : ''}${recallNotes(m)} — ${m.description}${m.project === undefined ? '' : `\n  source: ${JSON.stringify(m.projectLabel)} (project ID: ${JSON.stringify(m.project)})`}\n  excerpt: ${m.excerpt}`).join('\n'),
      }],
    },
    async execute(args, exec) {
      const session = exec.agent?.session
      const policy = access(session)
      const cwd = session?.header.cwd
      const query = String(args.query ?? '').trim()
      if (query.length === 0) throw new Error('query 必须是非空字符串')
      const from = args.occurredFrom
      const through = args.occurredThrough
      if ((from !== undefined && !isEventDate(from)) || (through !== undefined && !isEventDate(through))
        || (from !== undefined && through !== undefined && from > through)) {
        throw new Error('日期范围请用 YYYY-MM-DD 形式，起止升序且包含两端。')
      }
      const dated = from !== undefined || through !== undefined
      const events = args.eventOnly === true || dated
      const crossProject = args.scope === 'cross_project'
      if (args.project !== undefined && !crossProject) throw new Error('project 参数只能在 scope 为 cross_project 时使用。')
      if (crossProject) {
        requireCrossProjectAccess(session)
        if (query.length > LIBRARY_QUERY_LIMIT) throw new Error(`Use a cross-project query of at most ${LIBRARY_QUERY_LIMIT} characters.`)
      }
      const grant = crossProject ? undefined : await readOnlySource(args.scope, session, exec.signal)
      const sources = crossProject ? await crossProjectSources(store, requireCwd(cwd), args.project, exec.signal) : []
      const all = crossProject ? await loadCrossProjectMemories(store, sources, exec.signal)
        : grant !== undefined ? await store.listReference(grant.source, exec.signal)
        : (await Promise.all(policy.scopes(parseExplicitScope(args.scope)).map(scope =>
          store.list(scope, scope === 'project' ? requireCwd(cwd) : undefined, exec.signal)))).flat()
      const now = Date.now()
      const currentOnly = args.currentOnly ?? (crossProject || events)
      const candidates = all.filter(record => (!currentOnly || isCurrentMemory(record, now))
        && (args.procedureOnly !== true || record.procedure === true)
        && (!events || record.event === true)
        && (!dated || (record.occurredOn !== undefined
          && (from === undefined || record.occurredOn >= from)
          && (through === undefined || record.occurredOn <= through))))
      const ranked = searchRecall(candidates, query, now, { preferVerified: crossProject })
      const matches = crossProject ? ranked.slice(0, 5) : ranked
      const referenceProject = grant === undefined ? undefined : await store.referenceLabel(grant.source)
      const defaultProjectSlug = grant?.source ?? (cwd ? projectKey(cwd) : undefined)
      const byProject = Map.groupBy(matches, match => match.project ?? defaultProjectSlug)
      const labels = crossProject ? new Map(await Promise.all([...byProject.keys()].filter(key => key !== undefined)
        .map(async key => [key, await store.referenceLabel(key)] as const))) : undefined
      if (crossProject) requireCrossProjectAccess(session)
      if (grant !== undefined && !(await grant.current())) throw new Error('项目引用已变化，请用当前引用重试。')
      for (const [projectSlug, rows] of byProject) {
        void options.onSearch?.({ cwd, projectSlug, items: rows.map(({ name, scope }) => ({ name, scope })) }).catch(() => {})
      }
      const rows = matches.map(row => row.project !== undefined
        ? { ...row, scope: 'cross_project', projectLabel: labels?.get(row.project) ?? row.project }
        : grant === undefined ? row : { ...row, scope: grant.scope })
      return { matches: rows, query, ...(referenceProject !== undefined ? { referenceProject } : {}) }
    },
    isConcurrencySafe: () => true,
    presentCall: () => ({ card: 'generic', title: 'Memory search', kind: 'other', rawInput: null }),
  }))

  register(defineTool({
    name: 'memory_delete',
    description: '按名称删除一条持久记忆。记忆有误或过时时使用。',
    parameters: {
      name: { type: 'string', required: true, description: '要删除的记忆名称（kebab-case）' },
      scope: { type: 'string', enum: ['project', 'user'], description: '从哪个 scope 删除；默认先查 user 再查 project' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string', required: true },
          scope: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: `Deleted memory: ${value.name} (${value.scope})` }],
    },
    async execute(args, exec) {
      const cwd = exec.agent?.session.header.cwd
      const name = normalizeName(args.name)
      const searchScopes = access(exec.agent?.session).scopes(parseExplicitScope(args.scope))
      for (const scope of searchScopes) {
        const targetCwd = scope === 'project' ? requireCwd(cwd) : cwd
        if (await store.delete(name, scope, targetCwd)) {
          return { name, scope }
        }
      }
      throw new Error(`memory not found: ${JSON.stringify(name)}`)
    },
    presentCall: args => ({ card: 'generic', title: `Memory delete: ${String(args.name)}`, kind: 'other', rawInput: args }),
  }))

  register(defineTool({
    name: 'memory_prune',
    description: '列出（默认 dry-run）或删除超过 olderThanDays 天未更新的记忆。保持记忆库健康：先 dry-run，把候选给用户看，经用户同意后再删。没有生命周期元数据的记忆永远不会匹配。',
    parameters: {
      olderThanDays: { type: 'integer', required: true, description: '匹配最后更新早于该天数的记忆' },
      scope: { type: 'string', enum: ['project', 'user'], description: '只限一个 scope；默认两个' },
      dryRun: { type: 'boolean', description: 'true（默认）：只列候选；false：删除它们' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          dryRun: { type: 'boolean', required: true },
          deleted: { type: 'integer', required: true, description: '实际删除的数量（dry-run 时为 0）' },
          candidates: {
            type: 'array', required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                name: { type: 'string', required: true },
                description: { type: 'string', required: true },
                scope: { type: 'string', required: true },
                daysSinceUpdate: { type: 'integer', required: true },
              },
            },
          },
        },
      },
      render: (_args, value) => {
        const head = value.dryRun
          ? `Prune dry-run: ${value.candidates.length} candidate(s) older than threshold — re-run with dryRun=false to delete`
          : `Pruned ${value.deleted} of ${value.candidates.length} candidate(s)`
        const lines = value.candidates.map(c => `- ${c.name} (${c.scope}, ${c.daysSinceUpdate}d since update) — ${c.description}`)
        return [{ type: 'text', text: lines.length === 0 ? `${head}.` : `${head}\n${lines.join('\n')}` }]
      },
    },
    async execute(args, exec) {
      // 下限校验(审查 minor 修复):0/负数会匹配全部有元数据记忆,等于绕过确认的批量删除
      if (!Number.isSafeInteger(args.olderThanDays) || args.olderThanDays < 1) {
        throw new Error('olderThanDays 必须是 ≥ 1 的整数')
      }
      const cwd = exec.agent?.session.header.cwd
      const scopes = access(exec.agent?.session).scopes(parseExplicitScope(args.scope))
      const now = Date.now()
      const candidates: { name: string; scope: MemoryScope; description: string; days: number }[] = []
      for (const scope of scopes) {
        const records = scope === 'project' ? await store.list(scope, requireCwd(cwd)) : await store.list(scope)
        for (const record of records) {
          const updated = record.updatedMs ?? record.createdMs
          if (updated === undefined) continue
          const days = Math.floor((now - updated) / 86_400_000)
          if (days >= args.olderThanDays) candidates.push({ name: record.name, scope, description: record.description, days })
        }
      }
      const dryRun = args.dryRun !== false
      let deleted = 0
      if (!dryRun) {
        // 单条失败不中断整批(审查 minor 修复):如实计数,失败项留在候选清单中可重试
        for (const candidate of candidates) {
          try {
            if (await store.delete(candidate.name, candidate.scope, candidate.scope === 'project' ? requireCwd(cwd) : cwd)) {
              deleted += 1
            }
          } catch {
            // 跳过失败项,计数如实
          }
        }
      }
      return {
        dryRun,
        deleted,
        candidates: candidates.map(c => ({ name: c.name, description: c.description, scope: c.scope, daysSinceUpdate: c.days })),
      }
    },
    presentCall: args => ({ card: 'generic', title: `Memory prune: ${String(args.olderThanDays)}d`, kind: 'other', rawInput: args }),
  }))

  register(defineTool({
    name: 'memory_delete_all',
    description: '清空一个 scope（或两个）的全部记忆。破坏性操作——必须 confirm=true，且用户明确表示要全部忘记。',
    parameters: {
      scope: { type: 'string', enum: ['project', 'user'], description: '要清空的 scope；默认两个' },
      confirm: { type: 'boolean', required: true, description: '必须显式传 true 才会删除' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          scopes: {
            type: 'array', required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                scope: { type: 'string', required: true },
                deleted: { type: 'integer', required: true },
              },
            },
          },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `Deleted ${value.scopes.map(s => `${s.deleted} in ${s.scope}`).join(', ')}`,
      }],
    },
    async execute(args, exec) {
      if (args.confirm !== true) throw new Error('memory_delete_all 必须传 confirm=true（破坏性操作），请先询问用户')
      const cwd = exec.agent?.session.header.cwd
      const scopes = access(exec.agent?.session).scopes(parseExplicitScope(args.scope))
      const results = []
      for (const scope of scopes) {
        const deleted = await store.clear(scope, scope === 'project' ? requireCwd(cwd) : cwd)
        results.push({ scope, deleted })
      }
      return { scopes: results }
    },
    presentCall: args => ({ card: 'generic', title: `Memory delete-all${args.scope === undefined ? '' : ` (${String(args.scope)})`}`, kind: 'other', rawInput: args }),
  }))

  // 破坏性操作的硬闸(审查 major 修复:模型自证 confirm 可被注入伪造):
  // tools/pre-execute 返回 ask → 交由 dsh 审批服务向用户弹确认(allowed-once 才执行,
  // 无审批服务的组合按 deny 处理)。模型无法单方通过。
  ctx.on('tools/pre-execute', async (exec, next) => {
    const decision = await next()
    if (decision.kind !== 'allow') return decision
    if (exec.name === 'memory_delete_all') {
      return { kind: 'ask', reason: 'memory_delete_all permanently deletes every memory in scope' }
    }
    if (exec.name === 'memory_prune' && (exec.arguments as { dryRun?: boolean } | null)?.dryRun === false) {
      return { kind: 'ask', reason: 'memory_prune (dryRun=false) permanently deletes matching memories' }
    }
    return decision
  })
}
