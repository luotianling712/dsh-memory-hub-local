/**
 * 技术断言的提取与比对——全工作区唯一一份实现。
 *
 * 插件（lib/recall-check-host.js）与收尾 CLI（tools/session-recall-check-cli.js，
 * 由工作区 tools/session-recall-check.js 转发）都 import 这里；不要在别处再复制
 * STRONG_CUES / TOKEN_PATTERNS / extractCandidates / isCovered。
 */

/** 反引号。用字符串拼接构造正则，避免字面量里的反引号在传输中丢失。 */
const BT = String.fromCharCode(96);

/** 强断言语气——句子命中其一，候选才采信为「结论」 */
const STRONG_CUES = [
  /(?:是|就是|即|等于|意为|指的是)/,
  /(?:必须|不能|不会|总是|永远|只能|一律|优先|取决于|前提是|关键在于)/,
  /(?:意味着|因此|所以|故|可见|可知|说明|结论是|真相是)/,
  /(?:规则|机制|原理|语义|逻辑|判定|判据|边界|陷阱|坑)/,
  /(?:由|经)\s*`?[A-Za-z_][\w.\-]*\(/,
];

/** 弱语气——只当上下文，不单独构成候选 */
const WEAK_CUES = [
  /(?:位于|在)\s*`?[^`\n。]{4,80}/,
  /(?:例如|比如|见|详见)/,
];

/** 技术标识符模式 */
const TOKEN_PATTERNS = [
  { re: new RegExp(BT + '([A-Za-z_$][\\w$]*(?:\\.[\\w$]+)+)' + BT, 'g'), kind: '标识符' },
  { re: new RegExp(BT + '([a-z][a-z0-9]*(?:-[a-z0-9]+){1,})' + BT, 'g'), kind: '标识符' },
  { re: new RegExp(BT + '([A-Za-z_$][\\w$]*(?:\\/[\\w$]+)+)' + BT, 'g'), kind: '标识符' },
  { re: new RegExp(BT + '([A-Z_]{4,})' + BT, 'g'), kind: '常量' },
  { re: new RegExp(BT + '([A-Za-z_$][\\w$]*(?:\\.[\\w$]+)*\\([^' + BT + ']{0,40}\\))' + BT, 'g'), kind: '调用' },
  { re: new RegExp(BT + '([^' + BT + '\\n]{2,60}\\.(?:ts|js|mjs|py|yml|yaml|json|md|zstd|cjs))' + BT, 'g'), kind: '文件' },
  { re: new RegExp(BT + '(~?\\/[A-Za-z0-9._\\-]+(?:\\/[A-Za-z0-9._\\-*<>]+)+)' + BT, 'g'), kind: '路径' },
  { re: new RegExp(BT + '(\\$env:[A-Z_]+)' + BT, 'g'), kind: '环境变量' },
  { re: new RegExp(BT + '([A-Za-z]:\\\\[^\\s' + BT + ']{4,70})' + BT, 'g'), kind: '路径' },
];

/** 一次性产物命名——出现不代表值得记录 */
const TRANSIENT = [
  /^_tmp_/, /^_probe/, /\.bak-/, /^\.bak/, /^_dl_/, /^_fix_/, /^_scan/,
  /^_ascii/, /^_summary/, /^_inspect/, /^_frames/, /^_zstd/, /^_diff_/, /^_find_/,
  /^_check_/, /^_add_/, /^_download/, /^_cdn_url/, /^_speedtest/, /^_range_test/,
  /^_merge_/, /^_restore_/, /^_dl_model/, /^_ocr_test/, /^_deadcheck/,
];

/** 一次性 ID 形态（会话 ID 之类） */
const ONE_OFF_ID = /^session-[0-9a-f]{8}-[0-9a-f]{4}-/i;

/** 已知的一次性现场值 */
const ONE_OFF_VALUE = new Set([
  'gongzuo_old', 'workspaces', 'gongzuo', 'junk', 'tmp-probe', 'pack-zh',
  'src-backups', 'ocr-env', 'ocr-model', 'notes', 'projects', 'tools', 'logs',
]);

/** 通用词——出现不代表是技术结论 */
const NOISE_TOKEN = new Set([
  'ok', 'true', 'false', 'null', 'undefined', 'const', 'let', 'var', 'return',
  'import', 'export', 'default', 'string', 'number', 'boolean', 'object', 'array',
  'json', 'text', 'utf-8', 'utf8', 'http', 'https', 'get', 'post', 'put', 'delete',
  'node', 'python', 'powershell', 'windows', 'linux', 'yaml', 'markdown',
]);

/** 源码文件名——探测过程中提到的位置，不是结论本身 */
const SOURCE_FILE = /\.(?:ts|js|mjs|cjs|py)$/i;

/** 纯字段名（a.b）——配置项的值，不是机制知识 */
const FIELD_LIKE = /^[a-z][\w]*\.[\w.]+$/;

function isTransient(token) {
  if (TRANSIENT.some((re) => re.test(token))) return true;
  if (ONE_OFF_ID.test(token)) return true;
  const segs = token.split(/[\\/]/).filter(Boolean);
  const last = segs[segs.length - 1] ?? '';
  if (last && ONE_OFF_VALUE.has(last.toLowerCase())) return true;
  return false;
}

/** 去掉围栏代码块。行内代码保留——标识符就在里面。 */
export function stripFencedCode(text) {
  return text.replace(/```[\s\S]*?```/g, ' ');
}

/**
 * 从一段自然语言里提取技术断言候选。
 * @param {string} text 助手消息正文（已剥离围栏代码块）
 * @returns {Map<string, {kind: string, weak: boolean, sentence: string}>}
 */
export function extractCandidates(text) {
  const candidates = new Map();
  const seen = new Set();
  const sentences = text.split(/(?<=[。；！？\n])/).filter((s) => s.length > 6);

  for (const s of sentences) {
    const strong = STRONG_CUES.some((re) => re.test(s));
    const weak = WEAK_CUES.some((re) => re.test(s));
    if (!strong && !weak) continue;
    for (const { re, kind } of TOKEN_PATTERNS) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(s)) !== null) {
        const token = (m[1] ?? '').trim();
        if (!token || token.length < 4) continue;
        if (NOISE_TOKEN.has(token.toLowerCase())) continue;
        if (isTransient(token)) continue;
        let isWeak = !strong;
        if (SOURCE_FILE.test(token) || FIELD_LIKE.test(token)) isWeak = true;
        if (seen.has(token)) continue;
        seen.add(token);
        candidates.set(token, { kind, weak: isWeak, sentence: s.trim().slice(0, 170) });
      }
    }
  }
  return candidates;
}

export const normalize = (s) => s.toLowerCase().replace(/[^a-z0-9一-鿿]+/g, '');

/**
 * 剥掉调用表达式里的参数列表（支持嵌套括号），得到「被调用的链路」骨架。
 * 例：`record.sessionIds.filter(id => candidateMatches(id, path))` → `record.sessionIds.filter`。
 * 库里记的是同一个表达式的完整写法或回调用法时，骨架仍能在归一化文本里命中。
 */
function stripCallArguments(token) {
  let current = String(token);
  for (let i = 0; i < 8; i++) {
    const next = current.replace(/\([^()]*\)/g, '');
    if (next === current) break;
    current = next;
  }
  return current;
}

/** 归一化后判断 token 是否已在库文本中出现 */
export function isCovered(token, corpusNorm) {
  const t = normalize(token);
  if (t.length < 4) return true;
  if (corpusNorm.includes(t)) return true;
  // 同一表达式被转述（参数名不同、去掉了箭头函数等）时，按调用链路骨架再判一次。
  const skeleton = normalize(stripCallArguments(token));
  if (skeleton.length >= 8 && skeleton !== t && corpusNorm.includes(skeleton)) return true;
  const segs = t.match(/[a-z0-9]{4,}|[一-鿿]{2,}/g) ?? [];
  if (segs.length && segs.every((s) => corpusNorm.includes(s))) return true;
  return false;
}

/**
 * 主比对入口。
 * @param {string[]} assistantTexts 助手消息正文列表
 * @param {string} corpus 记忆库 + 笔记库的合并文本
 * @returns {{missing: Array, weakOnly: Array, total: number}}
 */
export function compare(assistantTexts, corpus) {
  const corpusNorm = normalize(corpus);
  const all = new Map();
  for (const text of assistantTexts) {
    for (const [token, info] of extractCandidates(stripFencedCode(text))) {
      if (!all.has(token)) all.set(token, info);
    }
  }
  const missing = [];
  const weakOnly = [];
  for (const [token, info] of all) {
    if (isCovered(token, corpusNorm)) continue;
    if (info.weak) weakOnly.push({ token, ...info });
    else missing.push({ token, ...info });
  }
  return { missing, weakOnly, total: all.size };
}

/** 从一条消息取助手正文（text block 拼接；字符串直取） */
export function assistantTextFromMessage(msg) {
  if (!msg) return '';
  const content = msg.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const b of content) {
    if (b?.type === 'text' && typeof b.text === 'string') parts.push(b.text);
  }
  return parts.join('\n');
}

/** 从会话事件里取出助手消息的正文 */
export function assistantTextsFromEvents(events) {
  const out = [];
  for (const ev of events) {
    if (ev?.type !== 'assistant/message') continue;
    const msg = ev?.data?.message ?? ev?.message;
    const text = assistantTextFromMessage(msg);
    if (text) out.push(text);
  }
  return out;
}
