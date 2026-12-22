// v2.12.0：写入侧语义避重算法测试（同义不同名不重复写入，不同结论不误杀）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findSemanticDuplicate, semanticDuplicateConstants } from '../packages/recall-check/lib/recall-check-host.js'

const existing = [
  {
    name: 'evaluation-cost-includes-time-maintenance',
    text: '以后评估成本或判断什么是大头时，不要顺着未经验证的说法下结论；先查本机记录、按口径区分金额、执行成本与资源占用。脚本安装调试升级由 Agent 执行，不是用户本人的时间；成本表现为 Agent 工具调用轮次、生成 token、试错 uncached token 与墙钟等待。缓存命中 token 单价低但总量上升时费用不低，钱主要看 token 累计含缓存，执行成本主要看 Agent 轮次，两者同向变动。',
  },
]

test('v2.12.0：同义不同名的记忆命中语义避重', () => {
  const candidate = '成本口径最终更正：在该工作流中，脚本安装、调试、升级由 Agent 执行，不是人的主动时间；应计入 Agent 轮次、生成 token、试错 uncached token 和墙钟等待。缓存命中单价虽低，但长会话每轮重复读常驻上下文，累计费用不能忽略。钱看 token 累计含缓存，执行成本看 Agent 轮次，两者通常同向变动。'
  assert.equal(findSemanticDuplicate(candidate, existing), 'evaluation-cost-includes-time-maintenance')
})

test('v2.12.0：不同主题的记忆不被误判为重复', () => {
  const candidate = '自动交接新建的会话标题按任务区分：handoff_now 可传 title，建会话后显式改名；宿主 schema 不接受 required:false，可选参数须省略 required 字段。'
  assert.equal(findSemanticDuplicate(candidate, existing), '')
})

test('v2.12.0：极短文本不参与语义避重', () => {
  assert.equal(findSemanticDuplicate('OK', existing), '')
  assert.equal(semanticDuplicateConstants.containment, 0.30)
  assert.equal(semanticDuplicateConstants.jaccard, 0.18)
})
