// 重建 dsh-memory-hub-local 的 client.js。
//
// 上游两个包（dsh-auto-memory、@sivancola/dsh-note）已从 profile 移除，
// 不再能按路径重新取到原始 bundle。因此构建改为“自切分”：从现有
// client.js 里切回 mountAutoMemory / mountNotes 两份函数体，再接上
// tools/client-hub-tail.js 的统一外壳，用当前包名重新拼装输出。
//
// 用法：
//   node tools/build-client.mjs [源 client.js] [输出路径]
// 默认源与输出都是项目根的 client.js（先全量读入再写回，不边读边写）。
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const SRC = process.argv[2] || join(here, '..', 'client.js')
const OUT = process.argv[3] || SRC
const tailFile = join(here, 'client-hub-tail.js')

const HEAD = `/**
 * dsh-memory-hub-local — 记忆、笔记、自检与自动交接的统一 Client 半。
 *
 * 本文件不是手写 UI：它把 dsh-auto-memory 与 @sivancola/dsh-note 两份前端
 * bundle 包进同一个 __ModuleLoader__.load 里，再由统一外壳合并成单个
 * 「记忆中枢」侧栏入口与单个面板。两个 mount 函数各自持有完整作用域，
 * 互不污染；统一外壳只负责导航、交接设置与第三方致谢。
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

const AM_START = '    function mountAutoMemory(require) {\n'
const AM_END = '\n      return module.exports\n    }\n'
const NT_START = '    function mountNotes(require) {\n'
// 只用作截断标记：保留 mountNotes 的 return 行以前的所有正文，返回值由 tail 提供。
const TAIL_RE = /\n      return \{ inject: \[[^\]]*\], apply[^\n]*\n    \}\n/

const src = readFileSync(SRC, 'utf8').replace(/\r\n/g, '\n')
const tail = readFileSync(tailFile, 'utf8').replace(/\r\n/g, '\n')
if (!tail.endsWith('\n')) throw new Error('client-hub-tail.js 应以换行结尾')

const amHead = src.indexOf(AM_START)
if (amHead < 0) throw new Error('client.js 中找不到 mountAutoMemory 函数头: ' + SRC)
const amEnd = src.indexOf(AM_END, amHead + AM_START.length)
if (amEnd < 0) throw new Error('找不到 mountAutoMemory 的 return module.exports')
const amBody = src.slice(amHead + AM_START.length, amEnd)

const ntStart = src.indexOf(NT_START, amEnd)
if (ntStart < 0) throw new Error('找不到 mountNotes 函数头')
const ntBodyStart = ntStart + NT_START.length
const rest = src.slice(ntBodyStart)
const tailMatch = TAIL_RE.exec(rest)
if (!tailMatch) throw new Error('找不到 mountNotes 的 return { inject, apply } 行')
const ntBody = rest.slice(0, tailMatch.index)

// TAIL_RE 的匹配从换行开始，ntBody 截断时把那个换行一起截掉了，这里补回。
const out = HEAD + amBody + BETWEEN + ntBody + '\n' + tail
writeFileSync(OUT, out, 'utf8')
console.log('wrote', OUT, 'bytes:', Buffer.byteLength(out, 'utf8'))
