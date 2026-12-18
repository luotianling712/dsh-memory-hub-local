// 重建 dsh-memory-hub-local 的 client.js —— v0.6.0 起来自上游源码树 + 真 bundler（tsdown）。
//
// 来源：
//   vendor/dsh-auto-memory  上游 AskTheWay/dsh-auto-memory 1.13.0 的 TS/TSX 源码（含本仓库补丁）；
//                           `npm run build`（tsdown，rolldown）产出 vendor/dsh-auto-memory/lib/client.js
//   vendor/dsh-note         上游 SivanCola/dsh-note 0.2.0 的原始 JS（client.js 本身就是源码，无构建步骤）
//
// 本脚本：先确保 vendor/dsh-auto-memory 已构建（设 SKIP_VENDOR_BUILD=1 可跳过），
// 再分别取出两份上游 client 工厂的函数体，包进统一的 mountAutoMemory / mountNotes 作用域，
// 接上 tools/client-hub-tail.js 的统一外壳，写出项目根的 client.js；
// 并把 vendor/dsh-auto-memory 的 host 构建产物拷进 packages/auto-memory（改写为引用 dsh-memory-hub-core）。
//
// 用法：
//   node tools/build-client.mjs
//   SKIP_VENDOR_BUILD=1 node tools/build-client.mjs   # 复用已构建的 vendor lib/client.js
//
// 前置（仅首次或升级上游后）：cd vendor/dsh-auto-memory && npm ci
import { execSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const root = join(here, '..')
const OUT = join(root, 'client.js')
const AM_DIR = join(root, 'vendor', 'dsh-auto-memory')
const AM_CLIENT = join(AM_DIR, 'lib', 'client.js')
const NOTE_CLIENT = join(root, 'vendor', 'dsh-note', 'client.js')
const tailFile = join(here, 'client-hub-tail.js')

if (process.env.SKIP_VENDOR_BUILD !== '1') {
  console.log('building vendor/dsh-auto-memory with tsdown...')
  execSync('npm run build', { cwd: AM_DIR, stdio: 'inherit' })
}

const HEAD = `/**
 * dsh-memory-hub-local — 记忆、笔记、自检与自动交接的统一 Client 半。
 *
 * 本文件由 tools/build-client.mjs 从 vendor/ 下的上游源码重建：
 *   vendor/dsh-auto-memory（tsdown 从 TS/TSX 构建出的 client 工厂）
 *   vendor/dsh-note（上游原始 JS）
 * 外壳在 tools/client-hub-tail.js；不要手改生成物。
 */
window.__ModuleLoader__.load({
  id: 'dsh-memory-hub-local',
  factory(require) {
    function mountAutoMemory(require) {
`
const BETWEEN = `
      return module.exports
    }

    function mountNotes(require) {
`
const AM_START = 'factory: (require) => {\n'
const AM_RETURN = '\n\t\treturn module.exports;\n\t}\n});'
const NT_START = '  factory(require) {\n'
const NT_RETURN = '\n    return { inject: ['

const am = readFileSync(AM_CLIENT, 'utf8').replace(/\r\n/g, '\n')
const note = readFileSync(NOTE_CLIENT, 'utf8').replace(/\r\n/g, '\n')
const tail = readFileSync(tailFile, 'utf8').replace(/\r\n/g, '\n')
if (!tail.endsWith('\n')) throw new Error('client-hub-tail.js 应以换行结尾')

const amAt = am.indexOf(AM_START)
if (amAt < 0) throw new Error('vendor/dsh-auto-memory/lib/client.js 中找不到 factory 函数头（先 npm run build？）')
const amFrom = amAt + AM_START.length
const amTo = am.lastIndexOf(AM_RETURN)
if (amTo < amFrom) throw new Error('vendor/dsh-auto-memory/lib/client.js 中找不到 return module.exports 结尾')
const amBody = am.slice(amFrom, amTo)

const ntAt = note.indexOf(NT_START)
if (ntAt < 0) throw new Error('vendor/dsh-note/client.js 中找不到 factory 函数头')
const ntFrom = ntAt + NT_START.length
const ntTo = note.lastIndexOf(NT_RETURN)
if (ntTo < ntFrom) throw new Error('vendor/dsh-note/client.js 中找不到 return { inject: ... } 结尾')
const ntBody = note.slice(ntFrom, ntTo)

const out = HEAD + amBody + BETWEEN + ntBody + '\n' + tail
writeFileSync(OUT, out, 'utf8')
console.log('wrote', OUT, 'bytes:', Buffer.byteLength(out, 'utf8'), '| amBody:', amBody.length, 'ntBody:', ntBody.length)
// v2.2.0：单包只能声明一个立即加载的 client.js；不拆包的前提下，用 vendor 已安装的 rolldown
// 对整份生成物做一次生产压缩（保留 window.__ModuleLoader__.load 外壳与所有字符串/文案）。
// 可读源仍在 tools/client-hub-tail.js / vendor/*\/src；不要把压缩后的产物当源码手改。
if (process.env.SKIP_CLIENT_MINIFY !== '1') {
  const { rolldown } = await import(pathToFileURL(join(AM_DIR, 'node_modules', 'rolldown', 'dist', 'index.mjs')).href)
  const bundle = await rolldown({ input: OUT, platform: 'browser', treeshake: false })
  const { output } = await bundle.generate({ format: 'iife', minify: true })
  const minified = output[0].code
  if (typeof minified !== 'string' || !minified.includes('__ModuleLoader__')) throw new Error('client.js 压缩产物异常：缺少 __ModuleLoader__ 外壳')
  writeFileSync(OUT, minified, 'utf8')
  console.log('minified', OUT, 'bytes:', Buffer.byteLength(minified, 'utf8'), '(from', Buffer.byteLength(out, 'utf8'), ')')
}
// v2.0.0：宿主实现移到独立包 packages/auto-memory；共享助手改由 dsh-memory-hub-core 提供。
const hostOut = join(root, 'packages', 'auto-memory', 'lib', 'auto-memory-host.js')
let host = readFileSync(join(AM_DIR, 'lib', 'index.js'), 'utf8')
const rewrites = [
  ['from "./hub-settings.js"', 'from "dsh-memory-hub-core/hub-settings"'],
  ['from "./recall-usage.js"', 'from "dsh-memory-hub-core/recall-usage"'],
]
for (const [from, to] of rewrites) {
  if (!host.includes(from)) throw new Error(`vendor auto-memory host 中找不到待改写的导入：${from}`)
  host = host.replaceAll(from, to)
}
writeFileSync(hostOut, host, 'utf8')
console.log('updated', hostOut, 'bytes:', Buffer.byteLength(host, 'utf8'))
