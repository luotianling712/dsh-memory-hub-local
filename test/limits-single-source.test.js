// 门限单源守门（2027-01-02 立）：注入条数 / 重复对 / 索引字节三个门限只能定义在
// packages/core/lib/hub-health-limits.js，其它模块必须 import LIMITS 取值。
//
// 立此测试的实证原因：auto-sink 两处曾硬编码 130，2027-01-02 把门限 130→160 后未同步，
// docs/auto-sink.md 还注释「与 hub-limits 硬门一致」；而跨插件对拍（自迭代侧）只认两份
// LIMITS 文件，扫不到这类第三个副本，导致「单源」声明与事实不符。
import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve, extname } from 'node:path'
import { LIMITS } from '../packages/core/lib/hub-health-limits.js'

const REPO = resolve(import.meta.dirname, '..')
const ROOTS = ['packages/core/lib', 'tools']
const LIMITS_FILE = 'hub-health-limits.js'
// 语义为「门限」的键：值必须是 LIMITS 引用，不能是数字字面量。
const KEYS = ['injectedCount', 'highSimilar', 'indexBytes', 'THRESHOLD_COUNT', 'MAX_BYTES_DEFAULT']
// 已废弃的门限数字：出现即判违规（130 已由 160 取代，160 也只能在 LIMITS 里）。
const RETIRED = [130]

function walk(dir) {
  const out = []
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, ent.name)
    if (ent.isDirectory()) out.push(...walk(p))
    else if (['.js', '.mjs'].includes(extname(ent.name))) out.push(p)
  }
  return out
}

// 去掉块注释与行注释后再判，避免把「说明文字里的数字」当硬编码。
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(/\r?\n/)
    .map((line) => line.replace(/\/\/.*$/, ''))
    .join('\n')
}

test('门限数字不得在 hub-health-limits.js 之外硬编码', () => {
  const violations = []
  for (const rel of ROOTS) {
    for (const file of walk(join(REPO, rel))) {
      if (file.endsWith(LIMITS_FILE)) continue
      const code = stripComments(readFileSync(file, 'utf8'))
      for (const key of KEYS) {
        const m = new RegExp(`\\b${key}\\s*[=:]\\s*(\\d+)`).exec(code)
        if (m) violations.push(`${file.replace(REPO, '.')}：${key} = ${m[1]}（应取 LIMITS）`)
      }
      for (const n of RETIRED) {
        if (new RegExp(`\\b${n}\\b`).test(code)) violations.push(`${file.replace(REPO, '.')}：出现已废弃门限 ${n}`)
      }
    }
  }
  assert.deepEqual(violations, [], `门限单源被破坏：\n${violations.join('\n')}`)
})

test('auto-sink 两处必须引用 LIMITS，不得自带数字', () => {
  const files = [
    join(REPO, 'packages/core/lib/auto-sink.js'),
    join(REPO, 'tools/auto-sink.mjs'),
  ]
  for (const f of files) {
    const code = stripComments(readFileSync(f, 'utf8'))
    assert.match(code, /from '.*hub-health-limits(\.js'|\/hub-health-limits\.js')/, `${f} 必须 import hub-health-limits.js`)
    assert.match(code, /THRESHOLD_COUNT = LIMITS\.injectedCount/, `${f} 的 THRESHOLD_COUNT 必须取 LIMITS.injectedCount`)
  }
  // 门限语义自洽：注入条数必须是软上限而非硬门（数值与记忆体检同源）。
  assert.equal(LIMITS.injectedCount, 160)
})
