#!/usr/bin/env node
// 发布/CI 门：根包、九个子包、根 dependencies 里的内部包版本必须一致。
// 2027-01-02 立：首轮 CI 把这条检查写进 workflow 的内联 `node -e`，在 windows runner 上失败而本地通过，
// 无法从日志判断是脚本问题还是 shell 引号问题；抽成脚本后可本地复跑、失败信息可读。
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

const REPO = resolve(import.meta.dirname, '..')
const root = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'))
const bad = []
let subs = 0

for (const dir of readdirSync(join(REPO, 'packages'))) {
  const p = join(REPO, 'packages', dir, 'package.json')
  if (!existsSync(p)) continue
  subs += 1
  const sub = JSON.parse(readFileSync(p, 'utf8'))
  if (sub.version !== root.version) bad.push(`${sub.name}@${sub.version} ≠ 根 ${root.version}`)
}
if (subs === 0) bad.push('packages/ 下没有子包清单')

for (const [k, v] of Object.entries(root.dependencies ?? {})) {
  if (k.startsWith('dsh-memory-hub-') && v !== root.version) bad.push(`根依赖 ${k}@${v} ≠ ${root.version}`)
}

if (bad.length) {
  console.error('版本不一致：\n' + bad.join('\n'))
  process.exit(1)
}
console.log(`版本一致 ${root.version}（根 + ${subs} 个子包）`)
