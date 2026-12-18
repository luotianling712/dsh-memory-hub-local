// 插件回归测试：在 node:test 里用纯 JS 验证 extract.js 的纯逻辑。
// 只测能在没有宿主服务的情况下验证的部分；宿主服务相关路径以语法检查和逻辑审阅为准。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extractCandidates, compare, isCovered, stripFencedCode, assistantTextFromMessage, assistantTextsFromEvents } from 'dsh-memory-hub-core/extract'

test('提取强断言候选', () => {
	const text = '`dsh-auto-memory` 是插件。'
	const c = extractCandidates(text)
	assert.equal(c.has('dsh-auto-memory'), true)
	assert.equal(c.get('dsh-auto-memory').weak, false)
})

test('可调用表达式与斜杠事件名都能提取', () => {
	const c = extractCandidates('`agent.inject()` 必须推迟到本轮发布结束后。`session/event` 是宿主事件。')
	assert.equal(c.has('agent.inject()'), true)
	assert.equal(c.has('session/event'), true)
})

test('围栏代码块被剥离，行内代码保留', () => {
	const text = '```js\nconst x = foo.bar\n```\n`dsh-auto-memory` 是插件。'
	const stripped = stripFencedCode(text)
	assert.equal(stripped.includes('foo.bar'), false)
	const c = extractCandidates(stripped)
	assert.equal(c.has('dsh-auto-memory'), true)
})

test('库中已出现的 token 判定为覆盖', () => {
	const corpus = '调用 `session.snapshotEvents()` 读事件。'
	const norm = corpus.toLowerCase().replace(/[^a-z0-9一-鿿]+/g, '')
	assert.equal(isCovered('session.snapshotEvents', norm), true)
	assert.equal(isCovered('session.neverSeen', norm), false)
})

test('同一调用链的转述写法判定为覆盖（参数不同不误报）', () => {
	const corpus = '`record.sessionIds.filter(id => candidateMatches(id, path))` 是 getter 的过滤写法。'
	const norm = corpus.toLowerCase().replace(/[^a-z0-9一-鿿]+/g, '')
	assert.equal(isCovered('record.sessionIds.filter(candidateMatches)', norm), true)
	assert.equal(isCovered('record.sessionIds.filter(id => candidateMatches(id, path))', norm), true)
	// 完全不同的调用链仍应判未覆盖
	assert.equal(isCovered('some.otherThing.filter(id => x(id))', norm), false)
})

test('compare 报告未覆盖的候选', () => {
	const texts = ['`agent.inject()` 必须推迟到本轮发布结束后。']
	const result = compare(texts, '这里只记了别的东西。')
	assert.equal(result.missing.some((m) => m.token === 'agent.inject()'), true)
})

test('assistantTextFromMessage 拼接 text block', () => {
	const msg = { content: [{ type: 'text', text: '甲' }, { type: 'tool-call' }, { type: 'text', text: '乙' }] }
	assert.equal(assistantTextFromMessage(msg), '甲\n乙')
	assert.equal(assistantTextFromMessage({ content: '纯字符串' }), '纯字符串')
})

test('assistantTextsFromEvents 过滤非 assistant/message', () => {
	const events = [
		{ type: 'user/message', data: { message: { content: '忽略' } } },
		{ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '结论' }] } } },
	]
	const out = assistantTextsFromEvents(events)
	assert.deepEqual(out, ['结论'])
})
