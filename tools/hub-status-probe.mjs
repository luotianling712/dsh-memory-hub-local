// 临时探针：用短时 dsh-auth cookie 读记忆中枢运行状态（不落盘 cookie、不打印 secret）。
import { readFileSync } from 'node:fs'
import { createHmac, createHash, randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'

const port = process.argv[2] ?? '3054'
const authority = `127.0.0.1:${port}`

const credPath = join(homedir(), '.dsh', '.credentials.yaml')
const text = readFileSync(credPath, 'utf8')
// records 是 YAML 映射：client-connection/browser-session: → payload: → secret
const lines = text.split(/\r?\n/)
const start = lines.findIndex((l) => l.includes('client-connection/browser-session:'))
if (start < 0) throw new Error('browser-session record not found')
let block = ''
for (let i = start + 1; i < lines.length; i++) {
  const line = lines[i]
  if (line.trim() === '') continue
  const indent = line.match(/^\s*/)[0].length
  if (indent <= 2) break
  block += line + '\n'
}
const secretMatch = block.match(/secret:\s*['"]?([A-Za-z0-9_\-+=/.]*)['"]?/)
if (!secretMatch) throw new Error('secret not found')
const secret = Buffer.from(secretMatch[1], 'base64url')
if (secret.length !== 32) throw new Error(`secret length ${secret.length}`)

const b64u = (buf) => Buffer.from(buf).toString('base64url')
const now = Date.now()
const payload = { version: 1, authority, issuedAt: now - 2000, expiresAt: now + 600000, deviceKind: 'browser', nonce: b64u(randomBytes(16)) }
const body = b64u(JSON.stringify(payload))
const sig = b64u(createHmac('sha256', secret).update(body).digest())
const cookieName = 'dsh-auth-' + b64u(createHash('sha256').update(authority).digest())
const cookie = `${cookieName}=v1.${body}.${sig}`

const paths = process.argv.slice(3)
const routes = paths.length > 0 ? paths : ['/api/memory-hub/status', '/api/memory-hub/settings']
for (const path of routes) {
  const res = await fetch(`http://${authority}${path}`, { headers: { cookie } })
  const text = await res.text()
  console.log('###', path, res.status)
  if (path === '/api/memory-hub/status') {
    const data = JSON.parse(text)
    console.log(JSON.stringify({
      version: data.version,
      installedVersion: data.installedVersion,
      restartRequired: data.restartRequired,
      moduleLoading: data.moduleLoading,
      modules: Array.isArray(data.modules) ? data.modules.map((m) => `${m.key}:${m.loaded}`).join(' ') : data.modules,
      activity: data.activity,
      settings: data.settings,
    }, null, 2))
  } else if (path === '/api/memory-hub/settings') {
    const data = JSON.parse(text)
    const keys = ['autoWriteEnabled', 'autoWriteTargets', 'autoWriteMaxItems']
    const picked = {}
    for (const k of keys) picked[k] = { value: data.values?.[k], default: data.defaults?.[k], source: data.sources?.[k] }
    console.log(JSON.stringify({ total: data.settings?.total ?? data.total, overrides: data.overrides, picked }, null, 2))
  } else {
    console.log(text.slice(0, 1200))
  }
}
