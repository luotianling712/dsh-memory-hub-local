// 记忆中枢各 HTTP 路由共用的守卫与 JSON 读写工具。
// 原先 auto-handoff-host / instructions-host / session-history-host 各自复制了一份，
// 抽到这里后安全修复只需改一处。
import { resolve } from 'node:path'

export const LOOPBACK_JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
}

export function writeJson(res, status, body) {
  res.writeHead(status, LOOPBACK_JSON_HEADERS)
  res.end(JSON.stringify(body))
}

/**
 * 读取 JSON 请求体。上限默认 1 MiB，超限返回 { ok:false, error:'body-too-large' }。
 * @returns {Promise<{ok:true, body:any} | {ok:false, error:string}>}
 */
export async function readJsonBody(req, maxBytes = 1024 * 1024) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > maxBytes) return { ok: false, error: 'body-too-large' }
    chunks.push(chunk)
  }
  try {
    return { ok: true, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  } catch {
    return { ok: false, error: 'bad-json' }
  }
}

export function isLoopbackRequest(request) {
  const address = request.socket?.remoteAddress
  if (address !== '127.0.0.1' && address !== '::1' && address !== '::ffff:127.0.0.1') return false
  const host = request.headers?.host
  if (typeof host !== 'string') return false
  let hostUrl
  try {
    hostUrl = new URL('http://' + host)
  } catch {
    return false
  }
  if (hostUrl.hostname !== '127.0.0.1' && hostUrl.hostname !== 'localhost' && hostUrl.hostname !== '[::1]') return false
  if (request.headers['sec-fetch-site'] === 'cross-site') return false
  const origin = request.headers.origin
  if (origin === undefined) return true
  try {
    return new URL(origin).host === hostUrl.host
  } catch {
    return false
  }
}

export function parseUrl(request, fallbackPath) {
  try {
    return new URL(request.url ?? fallbackPath, 'http://127.0.0.1')
  } catch {
    return new URL(fallbackPath, 'http://127.0.0.1')
  }
}

/** 规范化 cwd 用于比较：resolve + 去尾斜杠；Win32 下大小写不敏感统一小写。 */
export function normalizeCwdForCompare(path) {
  if (typeof path !== 'string' || path === '') return ''
  try {
    const resolved = resolve(path)
    const trimmed = resolved.length > 1 ? resolved.replace(/[\\/]+$/, '') : resolved
    return process.platform === 'win32' ? trimmed.toLowerCase() : trimmed
  } catch {
    return path
  }
}
