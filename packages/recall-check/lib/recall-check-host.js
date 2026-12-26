import { defineTool } from '@deepseek-ai/dsh-tools'
import { BlockAssembler, createUserMessage } from '@deepseek-ai/dsh-llm'
import { createHash, randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { assistantTextFromMessage, assistantTextsFromEvents, compare } from 'dsh-memory-hub-core/extract'
import { recordRecallReminder } from 'dsh-memory-hub-core/recall-usage'
import { onHubRuntimeEvent, recordHubRuntimeActivity } from 'dsh-memory-hub-core/runtime'
import { isLoopbackRequest, parseUrl, readJsonBody, writeJson } from 'dsh-memory-hub-core/http-guards'

/** v2.12.0：写入侧语义避重阈值（与 tools/memory-lint.mjs 高相似报告口径一致：containment>=0.30 或 jaccard>=0.18）。 */
const SEMANTIC_DUP_CONTAINMENT = 0.30
const SEMANTIC_DUP_JACCARD = 0.18
const shinglesOf = (text) => {
	const n = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
	const set = new Set()
	for (let i = 0; i + 5 <= n.length; i++) set.add(n.slice(i, i + 5))
	return set
}
/** v2.12.0：与 tools/memory-lint.mjs 同款的 5-gram shingle 相似度，命中返回已有条目名，否则空串。 */
export function findSemanticDuplicate(candidateText, docs) {
	const a = shinglesOf(candidateText)
	if (a.size < 8) return ''
	for (const d of docs) {
		const b = shinglesOf(d.text)
		if (b.size < 8) continue
		let inter = 0
		for (const s of a) if (b.has(s)) inter++
		if (inter === 0) continue
		const containment = inter / Math.min(a.size, b.size)
		const jaccard = inter / (a.size + b.size - inter)
		if (containment >= SEMANTIC_DUP_CONTAINMENT || jaccard >= SEMANTIC_DUP_JACCARD) return d.name
	}
	return ''
}
export const semanticDuplicateConstants = { containment: SEMANTIC_DUP_CONTAINMENT, jaccard: SEMANTIC_DUP_JACCARD }

/**
 * 插件配置。默认值写在这里，用户经 profile patch 按 id 整表覆盖。
 * @typedef {object} Config
 * @property {string} memoryDir 记忆库目录；缺省 $DSH_HOME/memory
 * @property {string} notesDir 笔记库目录；缺省 $DSH_HOME/notes
 * @property {boolean} enabled 自动自检总开关（每轮结束 + 上下文压缩时 + 自动交接前；每轮结束自检由 hub 设置 recallOnTurnEnd 控制，v2.6.1 起默认 true）
 * @property {number} reportLimit 单次报告最多列出的候选条数
 * @property {boolean} injectReminder 发现遗漏时是否向下一轮注入提醒
 * @property {boolean} dedupe 同一会话内已提醒过的候选不重复提醒
 */

/** 解析 DSH 家目录：优先 $DSH_HOME，回退 ~/.dsh */
function dshHome() {
	return process.env.DSH_HOME || join(homedir(), '.dsh')
}

/** 递归收集一个目录下的所有 .md 文本 */
function collectMarkdown(dir) {
	let text = ''
	let count = 0
	if (!existsSync(dir)) return { text, count }
	const walk = (d) => {
		let entries
		try {
			entries = readdirSync(d, { withFileTypes: true })
		} catch {
			return
		}
		for (const e of entries) {
			const p = join(d, e.name)
			if (e.isDirectory()) walk(p)
			else if (e.name.endsWith('.md')) {
				try {
					text += readFileSync(p, 'utf8')
					text += '\n'
					count++
				} catch {}
			}
		}
	}
	walk(dir)
	return { text, count }
}

/** 记忆库与笔记库的合并文本。 */
function loadCorpus(config, session) {
	const home = dshHome()
	const memory = collectMarkdown(config.memoryDir || join(home, 'memory'))
	let notesDir = config.notesDir
	if (!notesDir) {
		const workspaceNotes = session?.header?.cwd ? join(session.header.cwd, 'notes') : ''
		notesDir = workspaceNotes && existsSync(workspaceNotes) ? workspaceNotes : join(home, 'notes')
	}
	const notes = collectMarkdown(notesDir)
	return {
		text: memory.text + '\n' + notes.text,
		memoryFiles: memory.count,
		noteFiles: notes.count,
	}
}

/** 报告输出目录 */
function reportDir() {
	return join(dshHome(), 'storages', 'dsh-recall-check', 'reports')
}

function writeReport(sessionId, report) {
	try {
		mkdirSync(reportDir(), { recursive: true })
		const target = join(reportDir(), `${sessionId}.md`)
		// 原子写：写临时文件再 rename，避免并发自检或中断时留下半截报告。
		const tmp = `${target}.${process.pid}-${randomUUID()}.tmp`
		writeFileSync(tmp, report, 'utf8')
		try {
			renameSync(tmp, target)
		} catch (error) {
			try { rmSync(tmp, { force: true }) } catch {}
			throw error
		}
	} catch {}
}

/**
 * 对一个会话做自检。
 * @returns {{missing: Array, weakOnly: Array, total: number, memoryFiles: number, noteFiles: number}}
 */
export function checkSession(session, config, texts) {
	const corpus = loadCorpus(config, session)
	const events = session.snapshotEvents?.() ?? session.events ?? []
	const source = texts ?? assistantTextsFromEvents(events)
	const result = compare(source, corpus.text)
	return { ...result, memoryFiles: corpus.memoryFiles, noteFiles: corpus.noteFiles }
}

const REPORT_SCOPE_NOTE = [
	'## 自检范围',
	'',
	'- 本报告只做**技术断言词**（文件名、路径、函数/接口名等）的词面覆盖扫描，不是对整轮结论价值的审计。',
	'- **没有候选、或候选只是一次性现场文件名，都不等于本轮没有值得记录的结论。** 请另做结论复盘：本轮有没有值得长期保留的决策、方法/流程、边界条件、教训、验证数据或偏好？',
	'- 记笔记用 note_write（frontmatter triggers 自动生成索引，不需要手动登记 note-index）；只有跨会话有复用价值的才写，现场值跳过。',
].join('\n')

const CONCLUSION_REVIEW_HINT = '注意：本检查只做技术断言词（文件名、路径、函数/接口名等）的词面覆盖，不是全面价值判断；强断言 0 或候选只是现场文件名，都不是免检信号。收尾前必须在回复里逐项给出可核验结果（结论为「无」也要写明），不得以「已检查」一带而过：① 结论复盘——本轮有无值得长期保留的决策、方法/流程、边界条件、教训、验证数据或偏好？有则用 memory_write 或 note_write 记下（笔记索引自动生成，无需手登记 note-index）；特别检查过程中的排障方法与失败边界，不要只记最终配置或结果。② 约定执行自检——逐项核对本轮是否未查源码/未量化就以「改动面积大、成本高、要过门禁」为由排除或降级治本方案还称作最优，是否只留「待改/待确认」记忆就收尾，是否授权后中途收窄范围，是否留半截改动到下一轮；命中任一条即未完成，须补齐、完整回退或显式征得确认。③ skill 同步检查——本轮改动流程、工具参数或校验口径，或实际用到某个 skill 并发现过时时，必须核对 $DSH_HOME/skills/*/SKILL.md 的具体位置与改法，已授权直接落盘，未授权只给一个最小确认项，不得以「待改」记忆代替；查过不存在或未改动也要写明依据。'

/**
 * v2.8.0：「零候选也做结论复盘」。旧行为在 missing/fresh 为空时直接静默 return，
 * v2.6.2 加进提醒里的结论复盘清单根本发不出去。现在 turn/end 只要本轮有助手正文，
 * 就会发一条简短复盘提醒（无新候选时走这条；有候选时仍走原来的候选提醒，不重复发）。
 */
const CONCLUSION_REVIEW_ONLY_HEAD = '[记忆自检] 本轮词面覆盖检查没有新的未记录技术断言候选。'

/**
 * v2.7.0：「结束即可见」提示。turn/end 自检发现新候选时，宿主把一条提示留在内存里，
 * 客户端每 2 秒轮询取走并显示；不写会话日志、不启动新 step（next-step 提醒仍照旧注入）。
 */
const NOTICE_ROUTE = '/api/memory-hub/recall-notice'
const REPORT_ROUTE = '/api/memory-hub/recall-notice/report'
const NOTICE_TTL_MS = 10 * 60 * 1000
const NOTICE_MAX = 50

/** 把结果渲染成人可读的 Markdown */
export function renderReport(result, limit) {
	const lines = []
	lines.push('# 记忆自检报告')
	lines.push('')
	lines.push(`- 生成时间：${new Date().toISOString()}`)
	lines.push(`- 记忆库：${result.memoryFiles} 个 md；笔记库：${result.noteFiles} 个 md`)
	lines.push(`- 提取技术断言候选：${result.total} 个`)
	lines.push(`- 强断言未覆盖：${result.missing.length} 个；弱断言：${result.weakOnly.length} 个`)
	lines.push('')
	if (result.missing.length === 0) {
		lines.push('未发现技术断言词级遗漏候选。')
		lines.push('')
		lines.push(REPORT_SCOPE_NOTE)
		return lines.join('\n')
	}
	lines.push('## 强断言候选（优先处理）')
	lines.push('')
	for (const m of result.missing.slice(0, limit)) {
		lines.push(`- **[${m.kind}]** \`${m.token}\``)
		lines.push(`  - ${m.sentence}`)
	}
	if (result.missing.length > limit) {
		lines.push('')
		lines.push(`（另有 ${result.missing.length - limit} 条未列出）`)
	}
	if (result.weakOnly.length) {
		lines.push('')
		lines.push('## 弱断言候选（多半是现场值，通常可忽略）')
		lines.push('')
		lines.push(result.weakOnly.map((m) => `\`${m.token}\``).join('、'))
	}
	lines.push('')
	lines.push(REPORT_SCOPE_NOTE)
	return lines.join('\n')
}

/** 应用插件 */
export function apply(ctx, config = {}) {
	const cfg = {
		memoryDir: config.memoryDir || '',
		notesDir: config.notesDir || '',
		enabled: config.enabled !== false,
		reportLimit: Number(config.reportLimit ?? 40),
		injectReminder: config.injectReminder !== false,
		dedupe: config.dedupe !== false,
		hubSettings: config.hubSettings,
		runtime: config.hubRuntime,
	}
	// 体验设置里的自检报告条目上限覆盖配置默认值（保存后立即生效）
	const reportLimit = () => {
		const n = cfg.hubSettings?.values?.()?.recallReportLimit
		return Number.isInteger(n) && n >= 1 ? Math.min(n, 200) : cfg.reportLimit
	}
	// 自检行为开关从共享设置现读（保存后立即生效；句柄缺失或字段缺失时退回 profile 值）
	const settingFlag = (key, fallback) => {
		const v = cfg.hubSettings?.values?.()?.[key]
		return typeof v === 'boolean' ? v : fallback
	}

	// ===== v2.9.0：轮末自动写入（记忆 / 笔记 / skill） =====
	// v2.9.4：默认开。开启后每轮 turn/end 自检时，用当前会话的**实际模型选择**调一次模型，
	// 让它按 content-routing 规则从本轮正文挑出值得长期保留的条目，直接落盘。
	// v2.9.6：调试落点降级——正常写入只记一行 `written`，跳过与失败原因照常全记（便于复现，又不天天写盘）；
	//        提示词注入已有条目名，避免每轮重复生成同义记忆。
	const AUTO_WRITE_DEBUG_MAX_BYTES = 256 * 1024
	const autoWriteDebugFile = () => join(cfg.memoryDir || join(dshHome(), 'memory'), '_user', 'auto-write-debug.log')
	const autoWriteDebug = (stage, detail = {}) => {
		try {
			// v2.17.0：调试日志加设置开关（默认开）；关闭后连日志文件都不再写，避免长期裸文件增长。
			if (!settingFlag('autoWriteDebugEnabled', true)) return
			const file = autoWriteDebugFile()
			mkdirSync(dirname(file), { recursive: true })
			try {
				if (statSync(file).size > AUTO_WRITE_DEBUG_MAX_BYTES) writeFileSync(file, '', 'utf8')
			} catch {}
			appendFileSync(file, `${new Date().toISOString()} ${stage} ${JSON.stringify(detail)}\n`, 'utf8')
		} catch {}
	}
	const autoWriteTargets = () => {
		const v = cfg.hubSettings?.values?.()?.autoWriteTargets
		return Array.isArray(v) && v.length > 0 ? v : ['memory', 'notes', 'skills']
	}
	const autoWriteMax = () => {
		const n = cfg.hubSettings?.values?.()?.autoWriteMaxItems
		return Number.isInteger(n) && n >= 1 ? Math.min(n, 10) : 3
	}
	const autoSlug = (s, fallback) => {
		const t = String(s || '').trim().toLowerCase().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}_-]+/gu, '').slice(0, 60)
		return t || (fallback + '-' + Date.now())
	}
	/**
	 * 已有条目 id 集合（只取文件名/相对路径，不读正文）。
	 * memory 段返回 `<name>`；notes 段返回 `<folder>/<name>`（v2.9.9 起按目录区分，避免不同目录同名误判）。
	 */
	const existingEntryNames = () => {
		const home = dshHome()
		const names = []
		const pushName = (file, rel = '') => {
			if (!file.endsWith('.md') || names.length >= 60) return
			const base = file.slice(0, -3)
			if (base === 'MEMORY' || base.startsWith('auto-write-debug')) return
			names.push(rel === '' ? base : `${rel}/${base}`)
		}
		try {
			for (const e of readdirSync(join(cfg.memoryDir || join(home, 'memory'), '_user'), { withFileTypes: true })) {
				if (e.isFile()) pushName(e.name)
			}
		} catch {}
		const walk = (dir, depth, rel) => {
			if (names.length >= 60 || depth > 4) return
			let entries
			try {
				entries = readdirSync(dir, { withFileTypes: true })
			} catch {
				return
			}
			for (const e of entries) {
				if (names.length >= 60) return
				if (e.isDirectory()) {
					if (e.name.startsWith('.')) continue
					walk(join(dir, e.name), depth + 1, rel === '' ? e.name : `${rel}/${e.name}`)
				} else if (e.isFile()) pushName(e.name, rel)
			}
		}
		walk(cfg.notesDir || join(home, 'notes'), 0, '')
		return names
	}
	/**
	 * v2.12.0：读取已有 user 记忆的正文，用于写入侧语义避重。
	 * 只做本地读取、不写文件；最多 80 条，避免大库拖慢每轮收尾。
	 */
	const existingMemoryDocs = () => {
		const dir = join(cfg.memoryDir || join(dshHome(), 'memory'), '_user')
		const docs = []
		try {
			for (const e of readdirSync(dir, { withFileTypes: true })) {
				if (docs.length >= 80) break
				if (!e.isFile() || !e.name.endsWith('.md') || e.name === 'MEMORY.md' || e.name.startsWith('auto-write-debug')) continue
				try {
					const raw = readFileSync(join(dir, e.name), 'utf8')
					const body = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
					docs.push({ name: e.name.slice(0, -3), text: body })
				} catch {}
			}
		} catch {}
		return docs
	}
	/** v2.9.9：笔记库现有目录（最多 30 个，跳过点目录与附件目录）。 */
	const noteFolders = () => {
		const root = cfg.notesDir || join(dshHome(), 'notes')
		const folders = []
		const walk = (dir, rel, depth) => {
			if (folders.length >= 30 || depth > 2) return
			let entries
			try {
				entries = readdirSync(dir, { withFileTypes: true })
			} catch {
				return
			}
			for (const e of entries) {
				if (folders.length >= 30) return
				if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'attachments') continue
				const path = rel === '' ? e.name : `${rel}/${e.name}`
				folders.push({ path, name: e.name })
				walk(join(dir, e.name), path, depth + 1)
			}
		}
		walk(root, '', 0)
		return folders
	}
	/**
	 * v2.9.9：把自动写入的笔记归到现有文件夹。
	 * 先按「目录名出现在标题/触发词/标签里」匹配（同名取更深的那个），再按固定兜底规则；
	 * 都不命中就放回根目录。只看文件系统事实，不往提示词里塞清单。
	 */
	const NOTE_FOLDER_HINTS = [
		{
			folder: '记忆中枢',
			re: /记忆中枢|自动写入|recall|auto-write|memory-hub|笔记库|记忆库|评分|台账|复核|索引|注入|预算|容量|淘汰|交接|工作区/i,
		},
		{
			folder: '外部工具',
			re: /dlsite|ocr|word|\bcom\b|cremator|prts|chrome|浏览器|爬虫|模板|翻译|pywinauto|trados|powershell|utf-?8|pillow|mcp|json|脚本|命令行|office|excel|图片|图像/i,
		},
		{
			folder: 'DSH',
			re: /\bdsh\b|插件|热修|机制|配置|会话|web\s?gui|启动|bundle|技能|skill|升级|代理/i,
		},
	]
	/**
	 * v2.9.12：深层目录的「内容性质」规则——标题/触发词/标签里没出现目录名时也归对。
	 * 只在目标目录确实存在时才用；判定要足够强（版本历史 + 发布要素），避免把普通笔记误归开发日志。
	 * 仍在写入侧做，不往提示词塞清单（长清单曾诱发上游 length 零输出）。
	 */
	const DEEP_FOLDER_RULES = [
		{
			path: '记忆中枢/开发日志',
			test: (note) => {
				const title = String(note.title ?? '')
				const content = String(note.content ?? '')
				if (/开发日志/.test(title)) return true
				if (!/v\d+\.\d+(\.\d+)?/i.test(title)) return false
				// 标题带版本号，且正文含多个版本小节或发布要素 → 视为开发日志
				const versionHeadings = (content.match(/^#{1,4}\s*v?\d+\.\d+/gim) ?? []).length
				return versionHeadings >= 2 || /commit|tag\s*v\d+\.\d+|评分|发布|tag v\d/i.test(content)
			},
		},
	]
	const noteFolderFor = (note) => {
		const hay = [
			String(note.title ?? ''),
			Array.isArray(note.triggers) ? note.triggers.join(' ') : '',
			Array.isArray(note.tags) ? note.tags.join(' ') : '',
			// v2.13.0：正文也参与判定——标题/标签常有遗漏，正文主题词才最稳。
			typeof note.content === 'string' ? note.content.slice(0, 4000) : '',
		].join(' ')
		const folders = noteFolders()
		const available = new Set(folders.map((folder) => folder.path))
		// v2.9.12：深层内容规则优先于浅层目录名匹配。
		for (const rule of DEEP_FOLDER_RULES) {
			if (available.has(rule.path) && rule.test(note)) return rule.path
		}
		let matched = null
		for (const folder of folders) {
			if (folder.name.length < 2 || !hay.includes(folder.name)) continue
			if (matched === null || folder.name.length > matched.name.length) matched = folder
		}
		if (matched !== null) return matched.path
		// v2.9.10：目录名没直接命中时按语义兜底，但只在目标目录确实存在时才用（不凭空造目录）。
		for (const hint of NOTE_FOLDER_HINTS) {
			if (hint.re.test(hay) && available.has(hint.folder)) return hint.folder
		}
		return ''
	}
	/**
	 * v2.13.0：把模型建议的目录名清洗成合法的一级目录名（只允许中英文数字与 - _）。
	 * 建议目录优先复用已存在的；确实没有合适目录时，一轮最多新建一个。
	 */
	const suggestFolderName = (value) => {
		if (typeof value !== 'string') return ''
		const cleaned = value.trim()
			.replace(/[/\\:*?"<>|\0]/g, '')
			.replace(/\s+/g, '-')
			.replace(/[.\s]+$/g, '')
		if (cleaned === '' || cleaned === '.' || cleaned === '..') return ''
		if (cleaned.length < 2 || cleaned.length > 12) return ''
		return cleaned
	}
	const AUTO_WRITE_PROMPT = (transcript, targets, max) => [
		'你是记忆中枢的自动写入器。从下面这一轮对话里挑出**确实值得长期保留**的条目，按载体分流。只输出一个 JSON 对象，不要解释。',
		'',
		'载体规则：',
		'- memory：跨会话常驻的事实与规则——用户身份/偏好、被确认的工作方式纠错、进行中的项目目标与约束、外部资源指针。',
		'- notes：低频查阅的技术方法/流程/边界条件/教训/验证数据，frontmatter 用 title/tags/triggers。',
		'- skills：可反复执行的操作 SOP（只有在确实是一套重复步骤时才写，格式 name/description/content）。',
		'',
		'输出格式：',
		'{"memories":[{"name":"kebab-case-名","description":"<=160字","type":"user|feedback|project|reference","scope":"user","body":"markdown 正文"}],',
		' "notes":[{"title":"标题","content":"markdown 正文","tags":["标签"],"triggers":["触发场景词"],"folder":"可选目录名"}],',
		' "skills":[{"name":"技能名","description":"<=160字","content":"SKILL.md 正文"}]}',
		'',
		`约束：目标载体 ${targets.join('/')}；总共最多 ${max} 条；没有值得留的就给空数组；不要写一次性文件名、会话 ID、时间戳这类现场值。`,
		'notes 的 folder 可选：内容明显属于某个主题就填 2-6 字的目录名（写入侧优先复用已存在目录，确实没有合适目录时才新建一个）；拿不准就留空。',
		'已有同名的条目不要重复写（写入侧会跳过同名条目）。',
		'',
		'本轮对话正文：',
		transcript,
	].join('\n')
	const parseAutoWrite = (text) => {
		const use = (s) => {
			try {
				const data = JSON.parse(s)
				return data !== null && typeof data === 'object' ? data : null
			} catch {
				return null
			}
		}
		const a = text.indexOf('{')
		if (a < 0) return null
		const b = text.lastIndexOf('}')
		if (b > a) {
			const whole = use(text.slice(a, b + 1))
			if (whole !== null) return whole
		}
		// v2.9.5：流被中断时输出可能截断（finish=error/aborted/max-tokens），从末尾逐个右括号回退尝试，
		// 能救回前几条完整条目，好过整段丢弃（v2.9.4 的首个真机执行就栽在这里）。
		let tries = 0
		for (let i = text.length - 1; i > a && tries < 40; i -= 1) {
			if (text[i] !== '}') continue
			tries += 1
			const head = text.slice(a, i + 1)
			// 顶层对象被截断时，右括号之后的容器闭合也一并补齐（'"memories":[{...}]' + '}'）。
			for (const suffix of ['', '}', ']}', '}]}', '}]}]']) {
				const rescued = use(head + suffix)
				if (rescued !== null) return rescued
			}
		}
		return null
	}
	const writeAutoEntries = async (data, targets, max, agent) => {
		const home = dshHome()
		const limit = Math.min(max, 10)
		const on = (k) => targets.includes(k)
		const errors = []
		const skipped = []
		const merged = []
		const noteFoldersWritten = []
		// v2.9.8：避重改到写入侧——已有同名条目就跳过，不覆盖、也不依赖模型自己认出来。
		const existingNames = new Set(existingEntryNames().map((n) => n.toLowerCase()))
		// v2.12.0：写入侧语义避重——同名未命中时再查已有 user 记忆正文，命中近义条目则跳过，避免同主题反复新增。
		const existingMemoryTexts = existingMemoryDocs()
		// v2.9.11：记忆优先走宿主注册的 memory_write 工具——它会重建 MEMORY.md 索引并做长度/scope 校验；
		// 直接写文件会绕过索引重建，导致注入内容与磁盘不一致（memory-lint 报「索引条数 ≠ 磁盘条数」）。
		const memoryTool = typeof ctx.tools?.get === 'function' ? ctx.tools.get('memory_write') : undefined
		const memoryViaTool = []
		const useMemoryTool = memoryTool !== undefined && typeof memoryTool.execute === 'function' && agent !== undefined && agent.session !== undefined
		let written = 0
		if (on('memory')) {
			const dir = join(cfg.memoryDir || join(home, 'memory'), '_user')
			for (const m of Array.isArray(data.memories) ? data.memories.slice(0, limit) : []) {
				if (!m || typeof m.name !== 'string' || typeof m.body !== 'string') continue
				const slug = autoSlug(m.name, 'memory')
				if (existingNames.has(slug.toLowerCase())) {
					skipped.push(`memory:${slug}`)
					continue
				}
				const dupOf = findSemanticDuplicate(`${m.name}\n${m.description ?? ''}\n${m.body}`, existingMemoryTexts)
				if (dupOf !== '') {
					// v2.16.0：命中近义条目时改为「并入」而非「跳过」——与 memory_write 的写入前合并同策略，
					// 避免自动写入侧把重复内容丢掉、或在阈值边缘新增近似条目。
					if (useMemoryTool) {
						try {
							const targetFile = join(dir, dupOf + '.md')
							const targetRaw = readFileSync(targetFile, 'utf8')
							const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(targetRaw)?.[1] ?? ''
							const rawDescription = (/^description:\s*(.*)$/m.exec(fm)?.[1] ?? '').trim()
							const rawType = (/^type:\s*(.*)$/m.exec(fm)?.[1] ?? '').trim()
							const type = ['user', 'feedback', 'project', 'reference'].includes(rawType) ? rawType : 'reference'
							const targetBody = targetRaw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trimEnd()
							const mergedBody = `${targetBody}\n\n## 自动合并（自「${m.name}」）\n${m.body.trim()}`
							if (mergedBody.length <= 2000) {
								await memoryTool.execute({
									name: dupOf,
									description: rawDescription !== '' ? rawDescription : String(m.description ?? '').replace(/\n/g, ' ').slice(0, 160),
									type,
									body: mergedBody,
									scope: 'user',
								}, { agent })
								merged.push(`${slug}≈${dupOf}`)
								written++
								continue
							}
							skipped.push(`memory-semantic-dup-oversize:${slug}≈${dupOf}`)
							continue
						} catch (error) {
							skipped.push(`memory-semantic-dup-merge-failed:${slug}≈${dupOf}:${error instanceof Error ? error.message : String(error)}`)
							continue
						}
					}
					skipped.push(`memory-semantic-dup:${slug}≈${dupOf}`)
					continue
				}
				if (useMemoryTool) {
					try {
						await memoryTool.execute({
							name: slug,
							description: String(m.description ?? '').replace(/\n/g, ' ').slice(0, 160),
							type: m.type ?? 'reference',
							body: m.body,
							scope: 'user',
						}, { agent })
						existingNames.add(slug.toLowerCase())
						memoryViaTool.push(slug)
						existingMemoryTexts.push({ name: slug, text: m.body })
						written++
					} catch (error) {
						// 工具拒绝（超长/格式/权限）时不回退写文件——否则等于绕过校验又制造索引不一致。
						errors.push(`memory-tool:${slug}:${error instanceof Error ? error.message : String(error)}`)
					}
					continue
				}
				try {
					mkdirSync(dir, { recursive: true })
					writeFileSync(join(dir, slug + '.md'),
						'---\nname: ' + m.name + '\ndescription: ' + String(m.description || '').replace(/\n/g, ' ') +
						'\ntype: ' + (m.type || 'reference') + '\nscope: user\n---\n\n' + m.body + '\n', 'utf8')
					existingNames.add(slug.toLowerCase())
					existingMemoryTexts.push({ name: slug, text: m.body })
					written++
				} catch (error) {
					errors.push(`memory:${m.name}:${error instanceof Error ? error.message : String(error)}`)
				}
			}
		}
		if (on('notes')) {
			const root = cfg.notesDir || join(home, 'notes')
			// v2.13.0：模型建议的目录不存在时一轮最多新建一个，避免目录碎片化。
			let createdFolders = 0
			for (const n of Array.isArray(data.notes) ? data.notes.slice(0, limit) : []) {
				if (!n || typeof n.title !== 'string' || typeof n.content !== 'string') continue
				const slug = autoSlug(n.title, 'note')
				let folder = noteFolderFor(n)
				if (folder === '') {
					const suggestion = suggestFolderName(n.folder)
					if (suggestion !== '') {
						if (existsSync(join(root, suggestion))) folder = suggestion
						else if (createdFolders < 1) folder = suggestion
					}
				}
				const id = folder === '' ? slug : `${folder}/${slug}`
				if (existingNames.has(id.toLowerCase())) {
					skipped.push(`note:${id}`)
					continue
				}
				try {
					const dir = folder === '' ? root : join(root, folder)
					const existed = folder !== '' && existsSync(dir)
					mkdirSync(dir, { recursive: true })
					if (!existed) createdFolders += 1
					const tags = Array.isArray(n.tags) ? n.tags.map((x) => String(x)).join(', ') : ''
					const triggers = Array.isArray(n.triggers) ? n.triggers.map((x) => String(x)).join(', ') : ''
					writeFileSync(join(dir, slug + '.md'),
						'---\ntitle: ' + n.title + '\ntags: [' + tags + ']\ntriggers: [' + triggers + ']\n---\n\n# ' + n.title + '\n\n' + n.content + '\n', 'utf8')
					existingNames.add(id.toLowerCase())
					noteFoldersWritten.push(folder === '' ? '(root)' : folder)
					written++
				} catch (error) {
					errors.push(`note:${n.title}:${error instanceof Error ? error.message : String(error)}`)
				}
			}
		}
		if (on('skills')) {
			const root = join(home, 'skills')
			for (const s of Array.isArray(data.skills) ? data.skills.slice(0, limit) : []) {
				if (!s || typeof s.name !== 'string' || typeof s.content !== 'string') continue
				const slug = autoSlug(s.name, 'skill')
				if (existingNames.has(slug.toLowerCase())) {
					skipped.push(`skill:${slug}`)
					continue
				}
				try {
					const dir = join(root, slug)
					mkdirSync(dir, { recursive: true })
					writeFileSync(join(dir, 'SKILL.md'),
						'---\nname: ' + s.name + '\ndescription: ' + String(s.description || '').replace(/\n/g, ' ') + '\n---\n\n' + s.content + '\n', 'utf8')
					existingNames.add(slug.toLowerCase())
					written++
				} catch (error) {
					errors.push(`skill:${s.name}:${error instanceof Error ? error.message : String(error)}`)
				}
			}
		}
		return { written, errors, skipped, merged, noteFolders: noteFoldersWritten, memoryVia: useMemoryTool ? 'tool' : 'file', memoryViaTool }
	}
	const autoWrite = (session, reason) => {
		try {
			if (reason !== 'turn/end') return
			if (!settingFlag('autoWriteEnabled', false)) return
			const agent = ctx.get('agents')?.get?.(session.id)
			if (agent === undefined) {
				autoWriteDebug('skip:agent-missing', { sessionId: session.id })
				return
			}
			// v2.9.4：模型路由以会话实际记录的选择为准，AgentOptions 只在完全没有选择时兜底。
			// 旧实现只读 options，用户切换过模型（或由默认模型插件记录选择）时 options 为空 → 静默返回。
			const selection = agent.model?.current?.() ?? null
			const provider = selection?.provider ?? agent.options?.provider
			const model = selection?.model ?? agent.options?.model
			if (!provider || !model) {
				autoWriteDebug('skip:no-route', { sessionId: session.id, hasSelection: selection !== null, options: agent.options ?? null })
				return
			}
			const llm = ctx.get('llm')
			if (llm === undefined) {
				autoWriteDebug('skip:llm-missing', { provider, model })
				return
			}
			const transcript = textsFor(session).slice(-6).join('\n\n')
			if (transcript.trim() === '') {
				autoWriteDebug('skip:empty-transcript', { provider, model })
				return
			}
			const targets = autoWriteTargets()
			const max = autoWriteMax()
			const prompt = AUTO_WRITE_PROMPT(transcript.slice(0, 16000), targets, max)
			autoWriteDebug('start', { provider, model, targets, max, chars: transcript.length, promptChars: prompt.length })
			setTimeout(async () => {
				try {
					const request = {
						provider,
						model,
						messages: [createUserMessage({ content: [{ type: 'text', text: prompt }], source: { kind: 'dsh-recall-check' } })],
						maxTokens: 6000,
						sessionId: session.id,
					}
					const streamOnce = async () => {
						const assembler = new BlockAssembler()
						for await (const chunk of llm.stream(request)) assembler.push(chunk)
						const blocks = assembler.blocks()
						return {
							finish: assembler.finish,
							out: blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n'),
							// v2.9.8：记录思考块长度——上游把「思考耗尽输出额度」报成 "Response incomplete: length"，
							// 只看文本长度无法区分这种情况。
							reasoningChars: blocks.filter((b) => b.type === 'reasoning').reduce((n, b) => n + (b.text?.length ?? 0), 0),
						}
					}
					let run = await streamOnce()
					// v2.9.7：上游偶发「无任何输出就报错」（实测 PI_AI_ERROR "Response incomplete: length"、
					// outChars=0），重试一次；有产出则不重试（截断内容已由 parseAutoWrite 容错）。
					if (run.out.trim() === '' && run.finish?.kind !== 'stop') {
						const failure = run.finish?.failure
						autoWriteDebug('retry', {
							finishKind: run.finish?.kind,
							failure: failure === undefined ? undefined : { message: String(failure.message ?? ''), code: failure.code, status: failure.status },
						})
						await new Promise((resolve) => setTimeout(resolve, 4000))
						run = await streamOnce()
					}
					const finish = run.finish
					const finishKind = finish?.kind
					const out = run.out
					if (finishKind !== 'stop') {
						const failure = finish?.failure
						autoWriteDebug('stream-not-stop', {
							finishKind,
							failure: failure === undefined ? undefined : {
								message: String(failure.message ?? ''),
								code: failure.code,
								status: failure.status,
								providerRetryAfterMs: failure.providerRetryAfterMs,
								requestId: failure.requestId,
							},
							outChars: out.length,
							head: out.slice(0, 200),
						})
					}
					if (finishKind !== 'stop' && run.reasoningChars > 0) {
						autoWriteDebug('reasoning-share', { reasoningChars: run.reasoningChars, outChars: out.length })
					}
					// v2.9.5：中断（error/aborted/max-tokens）也保留已产出的文本去解析，parseAutoWrite 会做截断容错。
					if (out.trim() === '') {
						autoWriteDebug('empty-output', { finishKind, reasoningChars: run.reasoningChars })
						return
					}
					const data = parseAutoWrite(out)
					if (data === null) {
						autoWriteDebug('parse-fail', { finishKind, outChars: out.length, head: out.slice(0, 200), tail: out.slice(-200) })
						return
					}
					const result = await writeAutoEntries(data, targets, max, agent)
					autoWriteDebug('written', {
						finishKind, written: result.written, skipped: result.skipped, merged: result.merged, errors: result.errors, noteFolders: result.noteFolders,
						memoryVia: result.memoryVia, memoryViaTool: result.memoryViaTool,
						provider, model, chars: transcript.length, targets,
					})
					try {
						recordHubRuntimeActivity(cfg.runtime, 'auto-write', { sessionId: session.id, written: result.written, finishKind })
					} catch {}
					ctx.logger?.info?.(`[dsh-recall-check] auto-write: ${result.written} entr${result.written === 1 ? 'y' : 'ies'} (finish=${finishKind})`)
				} catch (error) {
					autoWriteDebug('stream-error', { message: error instanceof Error ? error.message : String(error) })
				}
			}, 0)
		} catch (error) {
			autoWriteDebug('outer-error', { message: error instanceof Error ? error.message : String(error) })
		}
	}

	/**
	 * v2.7.0：会话 id → 最近一条待界面展示的自检提示（仅内存）。turn/end 自检有「新候选」时写入；
	 * 客户端轮询 GET 拿到后展示，并 POST {action:'consume', id} 确认；10 分钟未被取走自动过期。
	 */
	const pendingNotices = new Map()
	const pruneNotices = () => {
		const now = Date.now()
		for (const [sid, notice] of pendingNotices) {
			if (now - notice.createdAt > NOTICE_TTL_MS) pendingNotices.delete(sid)
		}
	}
	const rememberNotice = (sessionId, detail) => {
		pruneNotices()
		pendingNotices.set(sessionId, { id: randomUUID(), sessionId, createdAt: Date.now(), ...detail })
		while (pendingNotices.size > NOTICE_MAX) {
			const oldest = pendingNotices.keys().next().value
			pendingNotices.delete(oldest)
		}
	}

	/** 每个会话累计的助手正文，供后续轮次增量使用 */
	const textsBySession = new Map()
	/** 已经用日志补全过历史的会话 */
	const seededSessions = new Set()
	/** 每个会话已经提醒过的强断言 token */
	const reportedBySession = new Map()
	/** v2.8.0：每个会话在上一次 turn/end 时已处理过的助手正文条数（判断本轮有无新正文） */
	const turnTextCursor = new Map()
	/** v2.8.0：每个会话最近一次注入候选（技术断言词）提醒时的助手正文条数；同一批正文不重复发结论复盘提醒 */
	const lastReminderTextCount = new Map()
	/** 会话记忆模式（auto-memory 的 session-memory-modes 旁车文件）：off 时跳过自动自检。 */
	const memoryModeOf = (ctx, session, memoryDir) => {
		try {
			const modes = ctx.get?.('sessionMemoryModes')
			if (modes && typeof modes.mode === 'function') return modes.mode(session)
		} catch {}
		// 兼容：按 auto-memory 的存储布局直接读旁车文件（sha256(sessionId).json）。
		try {
			const root = memoryDir || join(dshHome(), 'memory')
			const file = join(root, 'session-memory-modes', createHash('sha256').update(String(session.id)).digest('hex') + '.json')
			if (!existsSync(file)) return 'default'
			const value = JSON.parse(readFileSync(file, 'utf8'))
			return value === 'off' || value === 'workspace' || value === 'default' ? value : 'off'
		} catch {
			return 'default'
		}
	}

	/** 取会话的助手正文；首次调用从日志补全，之后用增量缓存 */
	const textsFor = (session) => {
		if (seededSessions.has(session.id)) return textsBySession.get(session.id) ?? []
		const seeded = assistantTextsFromEvents(session.snapshotEvents?.() ?? session.events ?? [])
		textsBySession.set(session.id, seeded)
		seededSessions.add(session.id)
		return seeded
	}

	const tool = defineTool({
		name: 'recall_check',
		description:
			'记忆完整性自检（技术断言词级）：扫描当前会话里讲过的技术断言词（文件名、路径、函数/接口名等），比对记忆库与笔记库，列出「讲过但词面找不到」的候选。' +
			'它只是词面覆盖扫描，不是对整轮是否值得记录的价值判断——没有候选或候选只是现场文件名，不等于本轮没有值得长期保留的决策、方法、边界或教训；请另做一次结论复盘。' +
			'收尾时若怀疑有知识没记下来，可用它查漏；返回的候选清单需人工判断哪些是真漏。',
		parameters: {},
		output: {
			schema: { type: 'string' },
			render: (_args, value) => [{ type: 'text', text: value }],
		},
		async execute(_args, exec) {
			const session = exec?.agent?.session
			if (!session) return '无法取得当前会话，未执行自检。'
			const result = checkSession(session, cfg, textsFor(session))
			const report = renderReport(result, reportLimit())
			writeReport(session.id, report)
			return report
		},
	})

	ctx.tools.register(tool)

	/**
	 * v2.7.0：turn/end 自检的「结束即可见」投递。客户端（记忆中枢的统一界面外壳）
	 * 在既有的 2 秒轮询里顺带 GET 这里取待展示提示，展示后 POST consume 确认；
	 * 报告正文另走只读的 REPORT_ROUTE。仅本机 loopback 可读；不写会话日志、不启动新 step。
	 */
	const noticeRoute = (req, res) => {
		void (async () => {
			try {
				if (!isLoopbackRequest(req)) return writeJson(res, 403, { ok: false, error: 'loopback only' })
				if (req.method === 'GET') {
					pruneNotices()
					return writeJson(res, 200, { ok: true, notices: [...pendingNotices.values()] })
				}
				if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method not allowed' })
				const contentType = String(req.headers?.['content-type'] ?? '').split(';')[0].trim().toLowerCase()
				if (contentType !== 'application/json') return writeJson(res, 415, { ok: false, error: 'content-type application/json required' })
				const parsed = await readJsonBody(req)
				if (!parsed.ok) return writeJson(res, 400, { ok: false, error: parsed.error })
				const body = parsed.body
				if (!body || body.action !== 'consume') return writeJson(res, 400, { ok: false, error: 'unsupported request' })
				pruneNotices()
				const target = [...pendingNotices.values()].find((n) => n.id === body.id)
				if (target) pendingNotices.delete(target.sessionId)
				return writeJson(res, 200, { ok: true, consumed: Boolean(target) })
			} catch (error) {
				return writeJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
			}
		})()
	}
	const reportRoute = (req, res) => {
		try {
			if (!isLoopbackRequest(req)) return writeJson(res, 403, { ok: false, error: 'loopback only' })
			if (req.method !== 'GET') return writeJson(res, 405, { ok: false, error: 'method not allowed' })
			const url = parseUrl(req, REPORT_ROUTE)
			const sessionId = url.searchParams.get('sessionId') ?? ''
			if (!/^[A-Za-z0-9._-]+$/.test(sessionId) || sessionId.includes('..')) {
				return writeJson(res, 400, { ok: false, error: 'invalid sessionId' })
			}
			const file = join(reportDir(), `${sessionId}.md`)
			if (!existsSync(file)) return writeJson(res, 404, { ok: false, error: 'report not found' })
			return writeJson(res, 200, { ok: true, sessionId, report: readFileSync(file, 'utf8') })
		} catch (error) {
			return writeJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
		}
	}
	if (typeof ctx.webServer?.register === 'function') {
		ctx.effect(
			() => ctx.webServer.register({ kind: 'exact', path: NOTICE_ROUTE, handler: noticeRoute }),
			'dsh-memory-hub: recall notice route',
		)
		ctx.effect(
			() => ctx.webServer.register({ kind: 'exact', path: REPORT_ROUTE, handler: reportRoute }),
			'dsh-memory-hub: recall report route',
		)
	}

	/**
	 * `turn/end` 是会话事件（SessionEventMap），不是 ctx.on 的宿主事件；
	 * 必须经 `session/event` 订阅。用 turn/end 而不是 agent/disposed：
	 * 后者触发时 agent 正在销毁，依赖它的调用会被中断——`dsh-auto-memory`
	 * 的自动固化就是这样 44 次全部 aborted、静默失败的。
	 */
	/** v2.8.0：把一条提醒排进该会话的 next-step 队列（依赖此前已有的 reentry 延迟约定）。 */
	const queueInject = (session, text) => {
		queueMicrotask(() => {
			try {
				ctx.get('agents')
					?.get?.(session.id)
					?.inject?.(
						createUserMessage({
							content: [{ type: 'text', text }],
							source: { kind: 'dsh-recall-check' },
						}),
					)
			} catch {}
		})
	}

	/** v2.8.0：本次 turn/end 看到的助手正文条数；hasNew=自上次 turn/end 以来是否有新正文。 */
	const noteTurnText = (session) => {
		const total = textsFor(session).length
		const cursor = turnTextCursor.get(session.id) ?? 0
		turnTextCursor.set(session.id, total)
		return { total, hasNew: total > cursor }
	}

	/**
	 * v2.8.0：turn/end 没有发出「技术断言词候选」提醒时，只要本轮有新的助手正文，
	 * 就发一条结论复盘提醒（价值判断与写入由主模型完成，不额外调 LLM）。
	 * 同一批正文如果已经发过候选提醒（lastReminderTextCount 已追平），不重复发。
	 */
	const queueConclusionReview = (session, turnState) => {
		if (!turnState || !turnState.hasNew) return false
		if ((lastReminderTextCount.get(session.id) ?? -1) >= turnState.total) return false
		if (!settingFlag('recallInjectReminder', cfg.injectReminder)) return false
		const text = CONCLUSION_REVIEW_ONLY_HEAD + CONCLUSION_REVIEW_HINT + '不确定值不值得记的可以跳过。'
		queueInject(session, text)
		rememberNotice(session.id, { reason: 'turn/end', reviewOnly: true })
		return true
	}

	/**
	 * 跑一次自检并把候选摘要注入会话。`reason` 决定提醒文案：
	 * `turn/end` 是本轮收尾，`compaction` 是上下文刚压缩（原文已移出窗口，最危险）。
	 * 两个时点共用同一份去重集合，避免同一 token 反复提醒。
	 * v2.8.0：turn/end 在零候选/无新候选时不再静默，改为发一条结论复盘提醒（见 queueConclusionReview）。
	 */
	const selfCheck = (session, reason) => {
		try {
			autoWrite(session, reason)
			const result = checkSession(session, cfg, textsFor(session))
			const turnState = reason === 'turn/end' ? noteTurnText(session) : null
			if (result.missing.length === 0) {
				reportedBySession.delete(session.id)
				const reviewOnly = queueConclusionReview(session, turnState)
				try {
					recordHubRuntimeActivity(cfg.runtime, 'recall', {
						sessionId: session.id, reason, missing: 0, fresh: 0, injected: reviewOnly === true, ...(reviewOnly ? { reviewOnly: true } : {}),
					})
				} catch {}
				return
			}
			const reported = reportedBySession.get(session.id) ?? new Set()
			const fresh = settingFlag('recallDedupe', cfg.dedupe) ? result.missing.filter((m) => !reported.has(m.token)) : result.missing
			if (fresh.length === 0) {
				const reviewOnly = queueConclusionReview(session, turnState)
				try {
					recordHubRuntimeActivity(cfg.runtime, 'recall', {
						sessionId: session.id, reason, missing: result.missing.length, fresh: 0, injected: reviewOnly === true, ...(reviewOnly ? { reviewOnly: true } : {}),
					})
				} catch {}
				return
			}
			const report = renderReport(result, reportLimit())
			writeReport(session.id, report)
			for (const m of fresh) reported.add(m.token)
			reportedBySession.set(session.id, reported)
			// v2.7.0：turn/end 自检有「新候选」时留一条界面提示——不管下一轮 step 来不来，界面都能立刻看到；
			// 是否向下一轮注入提醒仍由 recallInjectReminder 单独控制。
			if (reason === 'turn/end') {
				rememberNotice(session.id, {
					reason,
					missing: result.missing.length,
					fresh: fresh.length,
					tokens: fresh.slice(0, 8).map((m) => m.token),
				})
			}
			const injectReminder = settingFlag('recallInjectReminder', cfg.injectReminder)
			try {
				recordHubRuntimeActivity(cfg.runtime, 'recall', {
					sessionId: session.id, reason, missing: result.missing.length, fresh: fresh.length, injected: injectReminder === true,
				})
			} catch {}
			if (!injectReminder) return
			// v2.8.0：这一批正文已经有候选提醒发出，记下正文条数，之后同一批正文不再补发「仅结论复盘」提醒。
			lastReminderTextCount.set(session.id, textsFor(session).length)
			const list = fresh
				.slice(0, 8)
				.map((m) => `\`${m.token}\``)
				.join('、')
			// v0.6.0 采纳率埋点：只记实际注入给模型的 token（最多 8 个）；写失败不影响自检。
			try {
				recordRecallReminder({
					sessionId: session.id,
					reason,
					tokens: fresh.slice(0, 8).map((m) => m.token),
					missing: result.missing.length,
					weakOnly: result.weakOnly.length,
				})
			} catch {}
			const head = reason === 'compaction'
				? `[记忆自检] 上下文刚发生压缩，压缩前的原文已移出当前窗口。词面覆盖检查发现 ${result.missing.length} 条技术断言词在记忆库/笔记库中找不到对应记录；其中 ${fresh.length} 条是新候选：${list}。`
				: reason === 'handoff'
					? `[记忆自检] 上下文即将自动交接（旧会话将归档、新会话只带交接单）。词面覆盖检查发现 ${result.missing.length} 条技术断言词在记忆库/笔记库中找不到对应记录；其中 ${fresh.length} 条是新候选：${list}。`
					: `[记忆自检] 本轮结束时发现 ${result.missing.length} 条技术断言词在记忆库/笔记库中找不到对应记录；其中 ${fresh.length} 条是新候选：${list}。`
			const advice = reason === 'compaction'
				? '压缩后这些原文不会再回到上下文，请优先把其中确实值得长期保留的结论用 memory_write 或 note_write 写下来。'
				: reason === 'handoff'
					? '旧会话归档后这些原文不会再回到新会话的上下文，请先用 memory_write 或 note_write 把其中确实值得长期保留的结论写下来，再完成交接。'
					: '若其中有确实值得长期保留的结论，请用 memory_write 或 note_write 补记。'
			const text = head + advice + CONCLUSION_REVIEW_HINT + '不确定值不值得记的可以跳过。完整报告已写入 ~/.dsh/storages/dsh-recall-check/reports/。'
			/**
			 * `session/event` 回调运行在 Session.append() 的发布阶段；
			 * `agent.inject()` 会向该会话写入 `agent/inbox/spliced`，
			 * 同步调用会撞上 reentry 保护而被抛出。必须推迟到本轮发布结束之后。
			 */
			queueInject(session, text)
		} catch {
			// 自检失败不得影响会话
		}
	}

	/**
	 * v2.0.1：自动交接会在压缩之前切走旧会话（交接阈值通常早于压缩阈值），
	 * 所以「压缩时点自检」在本机默认配置下几乎不会发生。改由 auto-handoff 在
	 * 达到交接阈值、发出交接提醒之前触发 before-handoff 运行时事件，
	 * 这里补做一次与压缩同级的自检，让"旧会话即将归档"成为真实的自动检查时点。
	 */
	if (cfg.runtime) {
		ctx.effect(
			() => onHubRuntimeEvent(cfg.runtime, 'before-handoff', (session) => {
				if (!session) return
				if (!settingFlag('recallEnabled', cfg.enabled)) return
				if (session.header?.origin === 'subagent' || (session.header?.delegationDepth ?? 0) > 0) return
				if (memoryModeOf(ctx, session, cfg.memoryDir) === 'off') return
				selfCheck(session, 'handoff')
			}),
			'dsh-memory-hub-recall-check: before-handoff self-check',
		)
	}

	/**
	 * `turn/end` 是会话事件（SessionEventMap），不是 ctx.on 的宿主事件；
	 * 必须经 `session/event` 订阅。用 turn/end 而不是 agent/disposed：
	 * 后者触发时 agent 正在销毁，依赖它的调用会被中断——`dsh-auto-memory`
	 * 的自动固化就是这样 44 次全部 aborted、静默失败的。
	 *
	 * `compaction/summary` 也走同一套：压缩是上下文最危险的时点，此时补一次
	 * 自检比把摘要文本写进记忆库有用得多（v0.3.4 起压缩不再写 `compaction-*` 记忆）。
	 */
	ctx.on('session/event', (session, event) => {
		if (!session || !event) return
		if (event.type === 'assistant/message') {
			if (!seededSessions.has(session.id)) return
			const text = assistantTextFromMessage(event.data?.message)
			if (!text) return
			const list = textsBySession.get(session.id) ?? []
			list.push(text)
			textsBySession.set(session.id, list)
			return
		}
		if (!settingFlag('recallEnabled', cfg.enabled)) return
		if (session.header?.origin === 'subagent' || (session.header?.delegationDepth ?? 0) > 0) return
		if (memoryModeOf(ctx, session, cfg.memoryDir) === 'off') return
		if (event.type === 'turn/end') {
			// v2.6.1: 准确性优先——默认每轮结束即自动自检（趁原文还在上下文里）；可显式在 hub 设置 recallOnTurnEnd=false 关闭。
			if (!settingFlag('recallOnTurnEnd', true)) return
			selfCheck(session, 'turn/end')
			return
		}
		if (event.type === 'compaction/summary') selfCheck(session, 'compaction')
	})

	ctx.on('session/disposed', (session) => {
		if (!session) return
		textsBySession.delete(session.id)
		seededSessions.delete(session.id)
		reportedBySession.delete(session.id)
		turnTextCursor.delete(session.id)
		lastReminderTextCount.delete(session.id)
	})

	console.log('[dsh-recall-check] ready — tool "recall_check" + 每轮结束 / compaction / 自动交接前自检（每轮默认开启，可显式关闭 recallOnTurnEnd=false）')
}

export default apply
