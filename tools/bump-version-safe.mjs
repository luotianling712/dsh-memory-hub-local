/** 安全升版：只改 version 与内部子包依赖值，不改键名；用法 node tools/bump-version-safe.mjs 2.17.1 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ver = process.argv[2]
if (!/^\d+\.\d+\.\d+$/.test(ver || '')) {
  console.error('usage: node tools/bump-version-safe.mjs <n.n.n>')
  process.exit(1)
}
import { readdirSync } from 'node:fs'
const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const pkgs = ['package.json']
for (const dir of readdirSync(join(root, 'packages'), { withFileTypes: true })) {
  if (dir.isDirectory()) pkgs.push(join('packages', dir.name, 'package.json'))
}
const internal = new Set(['dsh-memory-hub-core', 'dsh-memory-hub-auto-memory', 'dsh-memory-hub-notes',
  'dsh-memory-hub-recall-check', 'dsh-memory-hub-auto-handoff', 'dsh-memory-hub-session-history',
  'dsh-memory-hub-session-cleanup', 'dsh-memory-hub-instructions', 'dsh-memory-hub-vault'])

for (const rel of pkgs) {
  const p = join(root, rel)
  const data = JSON.parse(readFileSync(p, 'utf8'))
  data.version = ver
  for (const section of ['dependencies', 'devDependencies']) {
    if (data[section]) {
      for (const k of Object.keys(data[section])) {
        if (internal.has(k)) data[section][k] = ver
      }
    }
  }
  writeFileSync(p, JSON.stringify(data, null, 2) + '\n', 'utf8')
  console.log('bumped', rel, ver)
}
