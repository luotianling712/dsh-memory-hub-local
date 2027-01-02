#!/usr/bin/env node
// 记忆体检（记忆中枢自有能力，2027-01-02 从自迭代迁入）：索引一致、笔记索引覆盖、失效链接、预算、时效、skill 元数据与重复度。\n// Memory / skill / notes 三级载体体检：索引一致、笔记索引覆盖、失效链接、预算、时效、skill 元数据与重复度。
// 用法：node tools/memory-lint.mjs [--json] [--verbose] [--min-sim=0.30]
// 退出码：有 error 为 1；只有 warning 为 0。默认路径可用环境变量 DSH_HOME、DSH_MEMORY_LINT_NOTES、DSH_MEMORY_LINT_SKILLS 覆盖。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
// 门限与工作区单源：索引字节上限与字数提示线从 hub-limits 取；工作区根从 hub-metrics 推导。
import { LIMITS } from './hub-health-limits.js';
import { WORKSPACE } from './hub-health-workspace.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const JSON_OUT = args.includes('--json');
const VERBOSE = args.includes('--verbose');
const argVal = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(name + '='));
  return hit ? hit.slice(name.length + 1) : fallback;
};
const MIN_SIM = Number(argVal('--min-sim', '0.30'));

const dshHome = process.env.DSH_HOME && process.env.DSH_HOME.trim() !== '' ? path.resolve(process.env.DSH_HOME) : path.join(os.homedir(), '.dsh');
const ROOTS = {
  memory: path.join(dshHome, 'memory'),
  notes: process.env.DSH_MEMORY_LINT_NOTES || path.join(WORKSPACE, 'notes'),
  skills: process.env.DSH_MEMORY_LINT_SKILLS || path.join(dshHome, 'skills'),
};
// v2.14.0：索引「短指针化」（非置顶条目只写关键词/24 字摘要）后，按运行时同尺核对：
// 真正决定截断的是 MEMORY.md 的字节数 vs LIMITS.indexBytes，字数只作成本提示。
const BUDGET = { indexBytes: LIMITS.indexBytes, indexCharsInfo: LIMITS.indexCharsHint, description: 150, descriptionHard: 160, bodyChars: 2000 };

const errors = [];
const warnings = [];
const infos = [];
const fail = (where, msg) => errors.push({ where, msg });
const warn = (where, msg) => warnings.push({ where, msg });
const info = (msg) => infos.push(msg);

function readText(p) { return fs.readFileSync(p, 'utf8'); }
function parseFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return { data: {}, body: text, has: false };
  const data = {};
  let listKey = null;
  for (const line of m[1].split(/\r?\n/)) {
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (item && listKey) {
      if (!Array.isArray(data[listKey])) data[listKey] = [];
      data[listKey].push(item[1].trim().replace(/^["']|["']$/g, ''));
      continue;
    }
    const mm = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (!mm) { listKey = null; continue; }
    let v = mm[2].trim();
    if (v === '' && (mm[1] === 'triggers' || mm[1] === 'tags')) {
      data[mm[1]] = [];
      listKey = mm[1];
      continue;
    }
    listKey = null;
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    data[mm[1]] = v;
  }
  return { data, body: text.slice(m[0].length), has: true };
}
function frontList(value) {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  if (typeof value !== 'string' || value.trim() === '') return [];
  let inner = value.trim();
  if (inner.startsWith('[') && inner.endsWith(']')) inner = inner.slice(1, -1);
  return inner.split(',').map((v) => v.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
}
function stripCode(text) {
  return text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
}

// ---------- 记忆 ----------
const userDir = path.join(ROOTS.memory, '_user');
const projectDirs = fs.existsSync(ROOTS.memory)
  ? fs.readdirSync(ROOTS.memory, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name.startsWith('--f-')).map((d) => path.join(ROOTS.memory, d.name))
  : [];
const scopes = [];
for (const [label, dir] of [['user', userDir], ...projectDirs.map((d) => ['project', d])]) {
  if (!fs.existsSync(dir)) { fail(label, `目录不存在：${dir}`); continue; }
  // 空 project 桶（插件按 cwd 预建、尚无记忆）结构等价于空索引，不因缺 MEMORY.md 误判为索引失配。
  if (label === 'project' && !fs.existsSync(path.join(dir, 'MEMORY.md'))
    && !fs.readdirSync(dir).some((f) => f.endsWith('.md'))) continue;
  scopes.push({ label, dir });
}

const memories = [];
let indexCharsTotal = 0;
let indexBytesTotal = 0;
for (const sc of scopes) {
  // 软静音（disabled: true）的记忆：正文与索引行保留，但不计入每轮注入，也不要求出现在索引里。
  const allMd = fs.readdirSync(sc.dir, { withFileTypes: true }).filter((d) => d.isFile() && d.name.endsWith('.md') && d.name !== 'MEMORY.md');
  const isDisabled = (f) => /^disabled:\s*true\s*$/m.test(fs.readFileSync(path.join(sc.dir, f.name), 'utf8'));
  const entries = allMd.filter((d) => !isDisabled(d));
  const index = path.join(sc.dir, 'MEMORY.md');
  const links = [];
  if (!fs.existsSync(index)) fail(sc.label, '缺少 MEMORY.md');
  else {
    const idxText = readText(index);
    indexCharsTotal += idxText.length;
    indexBytesTotal += Buffer.byteLength(idxText, 'utf8');
    for (const line of idxText.split(/\r?\n/)) {
      // 兼容置顶标记 📌（- [name](name.md) 📌 — desc）：
      const m = /^- \[(.*?)\]\(([^)]+)\)(?:\s*📌)?(?:\s*—\s*(.*))?$/u.exec(line.trim());
      if (m) links.push({ title: m[1], file: m[2], desc: m[3] ?? '' });
      else if (line.trim() !== '') warn(`index:${sc.label}`, `无法解析的索引行：${line.trim().slice(0, 80)}`);
    }
  }
  const linkFiles = new Set(links.map((l) => l.file));
  for (const l of links) if (!entries.some((e) => e.name === l.file)) fail(`index:${sc.label}`, `索引指向不存在的文件 ${l.file}`);
  for (const e of entries) {
    if (!linkFiles.has(e.name)) fail(`index:${sc.label}`, `磁盘记忆 ${e.name} 未出现在 MEMORY.md`);
    const raw = readText(path.join(sc.dir, e.name));
    const fm = parseFrontmatter(raw);
    const name = (fm.data.name || e.name.replace(/\.md$/, '')).trim();
    const desc = (fm.data.description || '').trim();
    const mem = { scope: sc.label, dir: sc.dir, file: e.name, name, desc, type: fm.data.type || '', body: fm.body.trim(), fm: fm.data, raw, chars: fm.body.trim().length, bytes: Buffer.byteLength(raw, 'utf8'), sha: crypto.createHash('sha256').update(raw).digest('hex') };
    memories.push(mem);
    const where = `memory:${sc.label}/${name}`;
    if (!fm.has) fail(where, '缺少 YAML frontmatter');
    if (!desc) fail(where, '缺少 description');
    // 容量/质量提示只作 warning：内容必要时可保留并通过检查，由人决定压缩措辞或把细节移到正文/笔记；只有结构不一致才是 error。
    if (desc.length > BUDGET.descriptionHard) warn(where, `description ${desc.length} 字超过 ${BUDGET.descriptionHard}（索引会截断这句摘要，属精度风险；把细节移到正文并缩短 description，不要删必要内容）`);
    else if (desc.length > BUDGET.description) warn(where, `description ${desc.length} 字超过软预算 ${BUDGET.description}`);
    if (mem.chars > BUDGET.bodyChars) warn(where, `正文 ${mem.chars} 字超过 ${BUDGET.bodyChars} 字工具上限`);
    if (!['user', 'feedback', 'project', 'reference'].includes(mem.type)) warn(where, `type=${mem.type || '(空)'} 不规范`);
    if (/\b\d+\.\d+\.\d+\b|\b[0-9a-f]{7,40}\b|20\d\d-\d\d-\d\d|现装|当前版本/.test(desc)) warn(where, 'description 里像有易过期的版本号/哈希/日期（移到正文或笔记）');
    // 过期检查：兼容 validUntil / expiresAt 之类字段（秒或毫秒/ISO）
    for (const k of Object.keys(fm.data)) {
      if (!/^(validUntil|expiresAt|expireAt|validUntilMs|expiresAtMs)$/i.test(k)) continue;
      const v = fm.data[k];
      const n = Number(v);
      const t = Number.isFinite(n) ? (n < 1e12 ? n * 1000 : n) : Date.parse(v);
      if (Number.isFinite(t) && t < Date.now()) warn(where, `${k} 已过期（${v}）`);
    }
  }
  if (links.length !== entries.length) fail(`index:${sc.label}`, `条数不一致：MEMORY.md ${links.length} 行 / 磁盘活跃 ${entries.length} 个 md`);
}

// ---------- 笔记 ----------
const notes = [];
if (!fs.existsSync(ROOTS.notes)) fail('notes', `目录不存在：${ROOTS.notes}`);
else {
  // 递归读取笔记子文件夹（note-host readVault 同样递归；id = 相对 notes 根的路径去 .md，用 / 分隔）。
  // 跳过点目录与符号链接，与 note-host 一致。
  const noteFiles = [];
  const walkNotes = (dir, rel) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const d of entries) {
      if (d.isSymbolicLink() || d.name.startsWith('.')) continue;
      const relPath = rel ? rel + '/' + d.name : d.name;
      const absPath = path.join(dir, d.name);
      if (d.isDirectory()) walkNotes(absPath, relPath);
      else if (d.isFile() && d.name.endsWith('.md')) noteFiles.push({ rel: relPath, abs: absPath });
    }
  };
  walkNotes(ROOTS.notes, '');
  for (const f of noteFiles) {
    const raw = readText(f.abs);
    const fm = parseFrontmatter(raw);
    let title = (fm.data.title || '').trim();
    if (!title) { const h = /^#\s+(.+)$/m.exec(fm.body); title = h ? h[1].trim() : f.rel.replace(/\.md$/, ''); }
    notes.push({ file: f.rel, id: f.rel.replace(/\.md$/, ''), title, fm: fm.data, triggers: frontList(fm.data.triggers), body: fm.body.trim(), raw, bytes: Buffer.byteLength(raw, 'utf8') });
    if (!fm.has) warn(`note:${f.rel}`, '无 frontmatter（旧笔记；标题取一级标题/文件名）');
  }
}

// note-index 覆盖：v2.5.0 起优先用 frontmatter triggers（自动生成索引，无手维护表）；
// 旧的手维护表仍然校验（向后兼容），两种形态都不丢登记。
const noteIndex = memories.find((m) => m.name === 'note-index' || m.file === 'note-index.md');
const triggeredNotes = notes.filter((n) => n.triggers.length > 0);
if (!noteIndex) fail('note-index', '找不到常驻记忆 note-index');
else {
  const rows = [];
  for (const line of noteIndex.body.split(/\r?\n/)) {
    if (!line.trim().startsWith('|')) continue;
    const cells = line.split('|').map((s) => s.trim());
    if (cells.length < 4) continue;
    const left = cells[1], right = cells[2];
    if (/^:?-{2,}/.test(left) || left === '触发场景') continue;
    rows.push({ scene: left, title: right });
  }
  const noteTitles = notes.map((n) => n.title);
  if (rows.length > 0) {
    const rowTitles = rows.map((r) => r.title);
    for (const r of rows) if (!noteTitles.includes(r.title)) fail('note-index', `表行指向不存在的笔记标题：${r.title}`);
    for (const n of notes) if (!rowTitles.includes(n.title)) fail('note-index', `笔记未登记进 note-index：${n.title}`);
    const dupRows = rowTitles.filter((t, i) => rowTitles.indexOf(t) !== i);
    if (dupRows.length) warn('note-index', `重复登记：${[...new Set(dupRows)].join('、')}`);
    if (rows.length !== notes.length) fail('note-index', `条数不一致：表行 ${rows.length} / 笔记 ${notes.length}`);
    info(`note-index: ${rows.length} 行 / notes ${notes.length} 篇（手维护表；另有 ${triggeredNotes.length} 篇带 triggers）`);
  } else {
    for (const n of notes) if (n.triggers.length === 0) fail('note-index', `笔记未登记：note-index 无手维护表，且 frontmatter 缺 triggers：${n.title}（${n.file}）`);
    info(`note-index: 无手维护表；frontmatter triggers 自动索引 ${triggeredNotes.length}/${notes.length} 篇`);
  }
}

// ---------- 技能 ----------
const skills = [];
if (fs.existsSync(ROOTS.skills)) {
  for (const d of fs.readdirSync(ROOTS.skills, { withFileTypes: true }).filter((x) => x.isDirectory())) {
    const dir = path.join(ROOTS.skills, d.name);
    const sk = path.join(dir, 'SKILL.md');
    if (!fs.existsSync(sk)) { fail(`skill:${d.name}`, '缺少 SKILL.md'); continue; }
    const raw = readText(sk);
    const fm = parseFrontmatter(raw);
    const where = `skill:${d.name}`;
    if (!fm.has) fail(where, 'SKILL.md 缺少 YAML frontmatter');
    const name = (fm.data.name || '').trim();
    const desc = (fm.data.description || '').trim();
    if (name !== d.name) fail(where, `frontmatter name="${name}" 与目录名不一致`);
    if (!desc) fail(where, '缺少 description');
    if (!fm.data.whenToUse) warn(where, '缺少 whenToUse');
    if (!fm.data.version) warn(where, '缺少 version');
    const files = [];
    const walk = (rel) => {
      for (const x of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
        const r = rel ? rel + '/' + x.name : x.name;
        if (x.isDirectory()) walk(r); else files.push(r);
      }
    };
    walk('');
    const refs = new Set();
    const rx = /(?:^|[^\w])((?:references|scripts|assets)\/[A-Za-z0-9_.\-\u4e00-\u9fa5]+(?:\.[A-Za-z0-9]+)?)/g;
    let m;
    while ((m = rx.exec(raw)) !== null) refs.add(m[1]);
    const missingRefs = [...refs].filter((r) => !files.includes(r));
    for (const r of missingRefs) warn(where, `正文提到了 ${r} 但目录下没找到（也可能是示例/规划中的文件名，请人工核对，不判错）`);
    skills.push({ name: d.name, desc, fm: fm.data, body: fm.body.trim(), raw, files, bytes: Buffer.byteLength(raw, 'utf8') });
  }
} else warn('skills', `目录不存在：${ROOTS.skills}`);

// ---------- 失效 wiki 链接 ----------
const memoryTargets = new Set();
for (const m of memories) { memoryTargets.add(m.name); memoryTargets.add(m.file.replace(/\.md$/, '')); }
// 软静音记忆仍可用 memory_read 读取，wiki 链接不算失效（与 index 一致性口径一致）。
for (const sc of scopes) {
  for (const f of fs.readdirSync(sc.dir).filter((x) => x.endsWith('.md') && x !== 'MEMORY.md')) {
    const raw = fs.readFileSync(path.join(sc.dir, f), 'utf8');
    if (/^disabled:\s*true\s*$/m.test(raw)) {
      const name = (parseFrontmatter(raw).data.name || f.replace(/\.md$/, '')).trim();
      memoryTargets.add(name);
      memoryTargets.add(f.replace(/\.md$/, ''));
    }
  }
}
const noteTargets = new Set(notes.flatMap((n) => [n.title, n.id]));
const validTargets = new Set([...memoryTargets, ...noteTargets]);
function checkWiki(label, text) {
  for (const m of stripCode(text).matchAll(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)) {
    const t = m[1].trim();
    if (t === 'name') continue; // memory-maintenance-protocol 里的语法占位符
    if (!validTargets.has(t)) warn(label, `失效 wiki 链接 [[${t}]]`);
  }
}
for (const m of memories) checkWiki(`memory:${m.scope}/${m.name}`, m.body);
for (const n of notes) checkWiki(`note:${n.file}`, n.body);

// ---------- 重复度（字符 5-gram 包含率/Jaccard） ----------
const docs = [
  ...memories.map((m) => ({ id: `memory:${m.scope}/${m.name}`, kind: 'memory', text: m.body })),
  ...notes.map((n) => ({ id: `note:${n.title}`, kind: 'note', text: n.body })),
  ...skills.map((s) => ({ id: `skill:${s.name}`, kind: 'skill', text: s.body })),
];
const norm = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
for (const d of docs) {
  const n = norm(d.text);
  d.len = n.length;
  const set = new Set();
  const K = 5;
  for (let i = 0; i + K <= n.length; i++) set.add(n.slice(i, i + K));
  d.shingles = set;
}
const dupPairs = [];
for (let i = 0; i < docs.length; i++) {
  for (let j = i + 1; j < docs.length; j++) {
    const a = docs[i], b = docs[j];
    if (a.len < 40 || b.len < 40) continue;
    if (a.shingles.size === 0 || b.shingles.size === 0) continue;
    let inter = 0;
    for (const s of a.shingles) if (b.shingles.has(s)) inter++;
    if (inter === 0) continue;
    const containment = inter / Math.min(a.shingles.size, b.shingles.size);
    const jaccard = inter / (a.shingles.size + b.shingles.size - inter);
    if (containment >= MIN_SIM || jaccard >= 0.18) dupPairs.push({ a: a.id, b: b.id, containment: +containment.toFixed(3), jaccard: +jaccard.toFixed(3), ka: a.kind, kb: b.kind });
  }
}
dupPairs.sort((x, y) => y.containment - x.containment || y.jaccard - x.jaccard);
const exactDup = new Map();
for (const [label, arr] of [['memory', memories], ['note', notes], ['skill', skills]]) {
  for (const x of arr) {
    const h = crypto.createHash('sha256').update(x.raw).digest('hex');
    const k = label + ':' + h;
    if (!exactDup.has(k)) exactDup.set(k, []);
    exactDup.get(k).push(x.name || x.title || x.file);
  }
}
for (const [k, v] of exactDup) if (v.length > 1) warn('dup', `内容逐字节相同：${v.join('、')}（${k.slice(0, 8)}…）`);

// ---------- 预算/汇总 ----------
if (indexBytesTotal > BUDGET.indexBytes) warn('budget', `索引字节 ${indexBytesTotal} 超过 maxBytes ${BUDGET.indexBytes}（超出部分不会进每轮上下文，属截断提示，不是内容错误；必要时缩短描述或合并同主题条目）`);
else if (indexCharsTotal > BUDGET.indexCharsInfo) warn('budget', `索引字数 ${indexCharsTotal} 超过成本提示线 ${BUDGET.indexCharsInfo}（字节仍在上限内，不是错误）`);
const memBytes = memories.reduce((s, m) => s + m.bytes, 0);
const noteBytes = notes.reduce((s, n) => s + n.bytes, 0);
const skillBytes = skills.reduce((s, k) => s + k.bytes, 0);
// ---------- 重复对口径（2027-01-02 修正） ----------
// 旧口径把「记忆/笔记/技能」三库正文的 5-gram 相似对全塞进一个总数（本机实测 151 对，
// 其中 note-note 94、memory-note 75、memory-memory 只有 17）。笔记层历史重复是档案常态、
// 记忆与笔记正文互相引用是跨层引用，两类都不该被当成「记忆质量」错误；门限 15 只对
// 「记忆↔记忆」有意义。故：duplicatePairTotal 改报记忆层对数，三库分组计数另列，供台账查。
const pairKinds = {};
for (const p of dupPairs) {
  const k = [p.ka, p.kb].sort().join('-');
  pairKinds[k] = (pairKinds[k] ?? 0) + 1;
}
const memMemPairs = dupPairs.filter((p) => p.ka === 'memory' && p.kb === 'memory');
const summary = {
  roots: ROOTS,
  counts: { memories: memories.length, userMemories: memories.filter((m) => m.scope === 'user').length, projectMemories: memories.filter((m) => m.scope === 'project').length, notes: notes.length, skills: skills.length },
  bytes: { memories: memBytes, notes: noteBytes, skills: skillBytes },
  indexCharsTotal,
  indexBytesTotal,
  budgets: BUDGET,
  errors, warnings,
  info: infos,
  duplicatePairs: memMemPairs.slice(0, 20),
  // 门限读这个字段：只算记忆↔记忆（门限 15 的语义）。
  duplicatePairTotal: memMemPairs.length,
  // 全库三库口径与分组：只作台账/诊断，不参与门限判定。
  duplicatePairTotalAllKinds: dupPairs.length,
  duplicatePairByKind: pairKinds,
};
if (JSON_OUT) {
  console.log(JSON.stringify(summary, null, 2));
} else {
  console.log('== 记忆体检 ==');
  console.log(`记忆 ${summary.counts.memories}（user ${summary.counts.userMemories} / project ${summary.counts.projectMemories}），索引 ${indexBytesTotal} B（上限 ${BUDGET.indexBytes} B、${indexCharsTotal} 字）；记忆正文 ${memBytes} B`);
  console.log(`笔记 ${notes.length} 篇，${noteBytes} B；技能 ${skills.length} 个，SKILL.md 合计 ${skillBytes} B`);
  if (VERBOSE) {
    console.log('\n-- 记忆条目 --');
    for (const m of memories.sort((a, b) => a.scope.localeCompare(b.scope) || a.name.localeCompare(b.name))) console.log(`  [${m.scope}/${m.type}] ${m.name}  desc=${m.desc.length}字 body=${m.chars}字`);
    console.log('\n-- 技能 --');
    for (const s of skills) console.log(`  ${s.name}  desc=${s.desc.length}字 version=${s.fm.version || '-'} whenToUse=${s.fm.whenToUse ? '有' : '缺'} files=${s.files.length}`);
  }
  if (errors.length) { console.log(`\n❌ 错误 ${errors.length}:`); for (const e of errors) console.log(`  - [${e.where}] ${e.msg}`); }
  if (warnings.length) { console.log(`\n⚠️ 警告 ${warnings.length}:`); for (const w of warnings) console.log(`  - [${w.where}] ${w.msg}`); }
  if (!errors.length) console.log('\n✅ 错误 0 项');
  if (dupPairs.length) {
    console.log(`\n-- 高相似对（containment ≥ ${MIN_SIM} 或 jaccard ≥ 0.18；仅信息，不是错误）--`);
    for (const d of dupPairs.slice(0, 12)) console.log(`  containment ${d.containment.toFixed(2)} / jaccard ${d.jaccard.toFixed(2)}  ${d.a}  ↔  ${d.b}`);
  } else console.log('\n-- 无高相似重复对 --');
}
process.exitCode = errors.length ? 1 : 0;

