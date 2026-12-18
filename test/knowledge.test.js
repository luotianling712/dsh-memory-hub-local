// v2.5.0 统一检索（knowledge_search）+ note frontmatter triggers 自动索引。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { tokenize, searchKnowledge, makeSnippet } from 'dsh-memory-hub-core/knowledge'
import * as notesModule from 'dsh-memory-hub-notes'
import { apply as applyRoot } from '../index.js'

const DEMO_CWD = 'F:\\demo'
const demoExec = { agent: { session: { header: { cwd: DEMO_CWD } } } }

function roots() {
  const root = mkdtempSync(join(tmpdir(), 'dsh-memory-hub-knowledge-'))
  const memory = join(root, 'memory')
  const notes = join(root, 'notes')
  const skills = join(root, 'skills')
  mkdirSync(join(memory, '_user'), { recursive: true })
  mkdirSync(notes, { recursive: true })
  mkdirSync(skills, { recursive: true })
  return { root, memory, notes, skills }
}

function fakeCtx() {
  const tools = []
  const routes = []
  const ctx = {
    tools: { register: (tool) => { tools.push(tool); return () => {} } },
    on: () => () => {},
    effect: (fn) => {
      if (typeof fn !== 'function') return undefined
      const result = fn()
      if (result && typeof result.next === 'function') {
        const first = result.next()
        if (first.done === false && typeof first.value === 'function') return first.value
        return () => {}
      }
      return typeof result === 'function' ? result : () => {}
    },
    inject: (_services, cb) => { if (typeof cb === 'function') cb(ctx); return () => {} },
    get: () => undefined,
    systemPrompt: { section: () => {} },
    webServer: { register: (route) => { routes.push(route); return () => {} } },
    logger: { warn: () => {}, info: () => {}, error: () => {}, debug: () => {} },
  }
  return { ctx, tools, routes }
}

async function callRoute(route, { url = route.path, method = 'GET', body } = {}) {
  const req = {
    method,
    url,
    headers: { host: '127.0.0.1:11878' },
    socket: { remoteAddress: '127.0.0.1' },
    async *[Symbol.asyncIterator]() {
      if (body !== undefined) yield Buffer.from(JSON.stringify(body))
    },
  }
  let status = 0
  let raw = ''
  const res = { writeHead(value) { status = value }, end(value) { raw = String(value ?? '') } }
  route.handler(req, res)
  const started = Date.now()
  while (raw === '' && Date.now() - started < 3000) await new Promise((resolve) => setTimeout(resolve, 15))
  return { status, body: raw === '' ? null : JSON.parse(raw) }
}

function writeMemory(memory, rel, text) {
  writeFileSync(join(memory, rel), text, 'utf8')
}

function mountNotes(dirs) {
  const fake = fakeCtx()
  notesModule.apply(fake.ctx, { rootDir: dirs.notes, memoryDir: dirs.memory, skillsDir: dirs.skills })
  return fake
}

test('tokenize：中文二元组、英文小写词与 camelCase/snake_case 拆分', () => {
  const tokens = tokenize('Clash-Proxy 技能加载失败 upstreamProxyMode knowledge_search')
  for (const expected of ['clash', 'proxy', '技能', '加载', '失败', 'upstream', 'mode', 'knowledge', 'search']) {
    assert.ok(tokens.includes(expected), '缺词项 ' + expected + '：' + tokens.join(','))
  }
  assert.ok(!tokens.includes('技能加'), '三字中文不应产生三元组')
  assert.deepEqual(tokenize(''), [])
  assert.ok(tokenize('锁').includes('锁'), '中文单字保留')
})

test('searchKnowledge：triggers 别名命中排在前，正文命中随后；不泄漏 body', () => {
  const docs = [
    { kind: 'note', id: 'a', title: 'clash-proxy 技能 SKILL.md 加载失败修复', triggers: ['clash-proxy 技能卡片正常但 SKILL.md 报加载失败'], body: '修复细节', readWith: 'note_read' },
    { kind: 'note', id: 'b', title: '其他排障', body: '顺带提到 clash-proxy 与 技能加载失败 两个词', readWith: 'note_read' },
    { kind: 'note', id: 'c', title: '无关笔记', body: '完全无关的内容', readWith: 'note_read' },
  ]
  const hits = searchKnowledge(docs, 'clash-proxy 技能加载失败')
  assert.ok(hits.length >= 2)
  assert.equal(hits[0].id, 'a', '标题+triggers 命中应排第一')
  assert.ok(hits[0].score > hits[1].score)
  assert.equal('body' in hits[0], false, '结果不应带整篇 body')
  assert.equal(typeof hits[0].snippet, 'string')
  assert.ok(hits.some((hit) => hit.id === 'b'))
  assert.equal(hits.some((hit) => hit.id === 'c'), false, '无词项命中不返回')
})

test('searchKnowledge：精确别名加分、kind 过滤、limit 与空查询', () => {
  const docs = [
    { kind: 'note', id: 'exact', title: '定时巡检', triggers: ['备份'], body: '日常维护说明' },
    { kind: 'note', id: 'body', title: '杂项', body: '备份 备份 备份 备份 备份 备份 很多次备份' },
    { kind: 'memory', id: 'mem', title: '备份偏好', triggers: ['备份'], body: '备份相关规则' },
  ]
  const hits = searchKnowledge(docs, '备份')
  assert.equal(hits[0].kind, 'memory', '同为精确别名时分数接近，memory 在并列时排前')
  const onlyNotes = searchKnowledge(docs, '备份', { kinds: ['note'] })
  assert.ok(onlyNotes.length > 0)
  assert.ok(onlyNotes.every((hit) => hit.kind === 'note'))
  assert.equal(searchKnowledge(docs, '备份', { limit: 1 }).length, 1)
  assert.deepEqual(searchKnowledge(docs, '   '), [])
  assert.deepEqual(searchKnowledge(docs, '不存在词项xyz'), [])
  assert.ok(makeSnippet('A'.repeat(200) + '关键词在这里' + 'B'.repeat(200), '关键词', 60).includes('关键词'))
})

test('knowledge_search 集成：记忆+笔记+技能+参考文档统一命中，triggers 可写入/回读/保留', async () => {
  const dirs = roots()
  writeMemory(dirs.memory, '_user/alpha.md', [
    '---', 'name: alpha', 'title: Alpha 记忆', 'description: 关于定时任务的持久记忆', 'type: project',
    'keywords:', '  - 定时任务', '  - 调度', '---', '', '正文里的量子存储约定。',
  ].join('\n'))
  writeMemory(dirs.memory, '_user/disabled.md', '---\nname: disabled-one\ndescription: 已禁用\ndisabled: true\n---\n量子存储约定\n')
  writeMemory(dirs.memory, '_user/MEMORY.md', '- [alpha](alpha.md) — 索引行不该被当成记忆正文\n')
  writeMemory(dirs.memory, '_user/expired.md', '---\nname: expired-one\ndescription: 过期\nvalidUntil: 2000-01-01\n---\n量子存储约定\n')
  mkdirSync(join(dirs.memory, '--f-demo--'), { recursive: true })
  writeFileSync(join(dirs.memory, '--f-demo--', '.auto-memory-project.json'), JSON.stringify({ cwd: DEMO_CWD }))
  writeMemory(dirs.memory, '--f-demo--/proj.md', '---\nname: proj-memory\ntitle: 项目记忆\ndescription: 项目专属的瀑布发布规则\ntype: project\npinned: true\n---\n项目正文。\n')

  const skillDir = join(dirs.skills, 'demo-skill')
  mkdirSync(join(skillDir, 'references'), { recursive: true })
  writeFileSync(join(skillDir, 'SKILL.md'), '---\nname: demo-skill\ndescription: 演示技能：处理稀有流程\nwhenToUse: 需要演示技能的时候。\n---\n# 演示技能\n\n主文档提到翡翠流程。\n')
  writeFileSync(join(skillDir, 'references', 'fonts.md'), '# 字体\n\n字体授权清单：商业使用需要逐项确认。\n')

  const fake = mountNotes(dirs)
  const byName = (name) => fake.tools.find((tool) => tool.name === name)
  const writeNote = byName('note_write')
  const readNote = byName('note_read')
  const listNotes = byName('note_list')
  const search = byName('knowledge_search')
  assert.ok(writeNote && readNote && listNotes && search, 'note_* 与 knowledge_search 应全部注册')

  const created = await writeNote.execute({ mode: 'create', title: '发布流程', content: '部署步骤见下。', tags: ['流程'], triggers: ['发版', '升级记忆中枢'] })
  assert.equal(created.ok, true)
  const rawNote = readFileSync(join(dirs.notes, created.id + '.md'), 'utf8')
  assert.match(rawNote, /triggers: \[发版, 升级记忆中枢\]/, ' triggers 应写入 frontmatter')
  const read1 = await readNote.execute({ id: created.id })
  assert.deepEqual(read1.note.triggers, ['发版', '升级记忆中枢'])
  // 追加（不传 triggers）必须保留原 triggers
  const appended = await writeNote.execute({ mode: 'append', id: created.id, content: '追加一行。' })
  assert.equal(appended.ok, true)
  assert.deepEqual((await readNote.execute({ id: created.id })).note.triggers, ['发版', '升级记忆中枢'])
  const listed = await listNotes.execute({})
  assert.deepEqual(listed.notes.find((note) => note.id === created.id).triggers, ['发版', '升级记忆中枢'])

  // 另一篇没有 triggers 的笔记，用来验证自动索引的 missing
  await writeNote.execute({ mode: 'create', title: '随手记', content: '没有触发词的流水账' })
  // 一篇正文命中、triggers 不命中的笔记，验证正文检索
  await writeNote.execute({ mode: 'create', title: '杂项排障', content: '这里顺带提到 定时任务 的排错方法' })

  // API：自动生成的 note-index（来自 triggers）
  const api = fake.routes.find((route) => route.path === '/api/dsh-note')
  const index = await callRoute(api, { url: '/api/dsh-note?action=index' })
  assert.equal(index.status, 200)
  assert.equal(index.body.ok, true)
  assert.equal(index.body.total, 3)
  assert.equal(index.body.rows.find((row) => row.id === created.id).triggers.length, 2)
  assert.ok(index.body.missing.includes('随手记'))
  const saved = await callRoute(api, { method: 'POST', body: { action: 'save', id: created.id, content: '经 API 保存后的正文。' } })
  assert.equal(saved.body.ok, true)
  assert.deepEqual((await readNote.execute({ id: created.id })).note.triggers, ['发版', '升级记忆中枢'], 'API save 不得丢 triggers')

  // 1) 记忆：keywords 别名命中；scope/readWith 正确
  const memHits = await search.execute({ query: '定时任务' }, demoExec)
  assert.equal(memHits.ok, true)
  const memoryTop = memHits.hits.find((hit) => hit.kind === 'memory')
  assert.equal(memoryTop.id, 'alpha')
  assert.equal(memoryTop.scope, 'user')
  assert.equal(memoryTop.readWith, 'memory_read')
  const projectHits = await search.execute({ query: '瀑布发布规则' }, demoExec)
  const projectHit = projectHits.hits.find((hit) => hit.id === 'proj-memory')
  assert.ok(projectHit, '项目记忆应命中')
  assert.equal(projectHit.scope, 'project')
  assert.equal(projectHit.pinned, true)
  assert.equal(memHits.hits.some((hit) => hit.id === 'disabled-one' || hit.id === 'expired-one'), false, '禁用/过期记忆不应出现')
  assert.equal(memHits.hits.some((hit) => hit.snippet?.includes('索引行不该')), false, 'MEMORY.md 不应被当正文')

  // 2) 笔记：triggers 命中（正文里没有「发版」二字）
  const noteHits = await search.execute({ query: '发版' }, demoExec)
  assert.equal(noteHits.hits[0].kind, 'note')
  assert.equal(noteHits.hits[0].id, created.id)
  assert.equal(noteHits.hits[0].readWith, 'note_read')
  // 正文命中（不靠 triggers）
  const bodyHits = await search.execute({ query: '流水账', kind: 'note' }, demoExec)
  assert.ok(bodyHits.hits.some((hit) => hit.title === '随手记'))

  // 3) 技能主文档 与 4) 技能 references
  const skillHits = await search.execute({ query: '翡翠流程', kind: 'skill' }, demoExec)
  assert.equal(skillHits.hits[0].kind, 'skill')
  assert.equal(skillHits.hits[0].id, 'demo-skill')
  assert.equal(skillHits.hits[0].readWith, 'skill')
  assert.match(skillHits.hits[0].path, /SKILL\.md$/)
  const refHits = await search.execute({ query: '字体授权清单' }, demoExec)
  assert.equal(refHits.hits[0].kind, 'skill_reference')
  assert.equal(refHits.hits[0].id, 'demo-skill/references/fonts.md')
  assert.equal(refHits.hits[0].skill, 'demo-skill')
  assert.equal(refHits.hits[0].readWith, 'read')
  assert.match(refHits.hits[0].path, /fonts\.md$/)

  // 渲染输出给模型看时带读取提示
  assert.equal(search.output.render({}, noteHits).length, 1)
  assert.match(search.output.render({}, noteHits)[0].text, /note_read\(id: /)
  assert.match(search.output.render({}, memHits)[0].text, /memory_read\(name: /)
  assert.match(search.output.render({}, skillHits)[0].text, /skill\(name: /)

  // 空查询/无命中
  const empty = await search.execute({ query: '  ' }, demoExec)
  assert.equal(empty.ok, false)
  const none = await search.execute({ query: '绝对不存在的词项xyzqv' }, demoExec)
  assert.equal(none.ok, true)
  assert.deepEqual(none.hits, [])

  // kind 过滤
  const onlyNotes = await search.execute({ query: '定时任务', kind: 'note' }, demoExec)
  assert.ok(onlyNotes.hits.length > 0)
  assert.ok(onlyNotes.hits.every((hit) => hit.kind === 'note'))
})

test('frontmatter triggers：块列表解析 + 含逗号时序列化为块列表', async () => {
  const dirs = roots()
  writeFileSync(join(dirs.notes, 'block.md'), '---\ntitle: 块列表\ntags: [a, b]\ntriggers:\n  - 含逗号,的触发词\n  - 普通触发词\ncreated: 2026-01-01T00:00:00.000Z\nupdated: 2026-01-01T00:00:00.000Z\npinned: false\nstarred: false\n---\n\n正文\n', 'utf8')
  const fake = mountNotes(dirs)
  const read = fake.tools.find((tool) => tool.name === 'note_read')
  const got = await read.execute({ id: 'block' })
  assert.deepEqual(got.note.triggers, ['含逗号,的触发词', '普通触发词'])
  const write = fake.tools.find((tool) => tool.name === 'note_write')
  await write.execute({ mode: 'create', title: '序列化', content: 'x', triggers: ['含,逗号', 'b'] })
  const raw = readFileSync(join(dirs.notes, '序列化.md'), 'utf8')
  assert.match(raw, /triggers:\n  - 含,逗号\n  - b\n/)
  const read2 = await read.execute({ id: '序列化' })
  assert.deepEqual(read2.note.triggers, ['含,逗号', 'b'])
})

test('整包接线：index.js 把 memoryDir 传给 notes 模块，knowledge_search 检索传入记忆根而非默认目录', async () => {
  const dirs = roots()
  writeMemory(dirs.memory, '_user/root-mem.md', '---\nname: root-mem\ndescription: 整包接线探针\n---\n独有词项 紫罗兰回声\n')
  const fake = fakeCtx()
  const oldHome = process.env.DSH_HOME
  process.env.DSH_HOME = dirs.root
  try {
    await applyRoot(fake.ctx, {
      memoryDir: dirs.memory,
      notes: { rootDir: dirs.notes },
      backup: { dir: join(dirs.root, 'vault'), userDataDir: join(dirs.root, 'userdata') },
    })
    const search = fake.tools.find((tool) => tool.name === 'knowledge_search')
    assert.ok(search, '整包挂载应注册 knowledge_search')
    const res = await search.execute({ query: '紫罗兰回声' }, demoExec)
    assert.ok(res.hits.some((hit) => hit.kind === 'memory' && hit.id === 'root-mem'), '应命中传入记忆根里的条目')
    assert.equal(res.hits.some((hit) => hit.kind === 'skill' || hit.kind === 'skill_reference'), false, 'skillsRoot 应取 DSH_HOME/skills（临时目录为空）')
  } finally {
    if (oldHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = oldHome
  }
})

test('knowledge_search 权限口径：project 记忆按会话 cwd 隔离，enableUserScope=false 剔除 user 记忆', async () => {
  const dirs = roots()
  writeMemory(dirs.memory, '_user/user-only.md', '---\nname: user-only\ndescription: 用户层独有\n---\n用户层独有词项 琥珀灯塔\n')
  mkdirSync(join(dirs.memory, '--f-demo--'))
  writeFileSync(join(dirs.memory, '--f-demo--', '.auto-memory-project.json'), JSON.stringify({ cwd: DEMO_CWD }))
  writeMemory(dirs.memory, '--f-demo--/demo.md', '---\nname: demo-proj\ndescription: 当前项目\n---\n项目独有词项 三角洲信号\n')
  mkdirSync(join(dirs.memory, '--f-other--'))
  writeFileSync(join(dirs.memory, '--f-other--', '.auto-memory-project.json'), JSON.stringify({ cwd: 'F:\\other' }))
  writeMemory(dirs.memory, '--f-other--/other.md', '---\nname: other-proj\ndescription: 别的项目\n---\n别的项目独有词项 紫藤计划\n')

  const fake = mountNotes(dirs)
  const search = fake.tools.find((tool) => tool.name === 'knowledge_search')
  const demoHits = await search.execute({ query: '三角洲信号' }, demoExec)
  assert.ok(demoHits.hits.some((hit) => hit.id === 'demo-proj' && hit.scope === 'project'))
  const otherHits = await search.execute({ query: '紫藤计划' }, demoExec)
  assert.equal(otherHits.hits.some((hit) => hit.id === 'other-proj'), false, '别的项目的 project 记忆不应泄漏到当前会话')
  assert.equal(otherHits.hits.length, 0)
  // 没有 exec/cwd 时不返回任何 project 记忆（只有 user 层仍可查）
  const noExecHits = await search.execute({ query: '三角洲信号' })
  assert.equal(noExecHits.hits.some((hit) => hit.kind === 'memory'), false)

  // enableUserScope=false：user 层记忆被剔除，project 层仍按 cwd 命中
  const fakeNoUser = fakeCtx()
  notesModule.apply(fakeNoUser.ctx, {
    rootDir: dirs.notes,
    memoryDir: dirs.memory,
    skillsDir: dirs.skills,
    hubRuntime: { settings: { values: () => ({ enableUserScope: false }) } },
  })
  const search2 = fakeNoUser.tools.find((tool) => tool.name === 'knowledge_search')
  const userHits = await search2.execute({ query: '琥珀灯塔' }, demoExec)
  assert.equal(userHits.hits.some((hit) => hit.id === 'user-only'), false, 'enableUserScope=false 时不应命中 user 记忆')
  const projHits = await search2.execute({ query: '三角洲信号' }, demoExec)
  assert.ok(projHits.hits.some((hit) => hit.id === 'demo-proj'))
})
