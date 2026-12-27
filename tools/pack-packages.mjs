// v2.0.0 拆包发布脚本：产出 9 个 tgz（共享 core + 8 个独立模块包 + 整包 dsh-memory-hub-local）。
//
// 做法：在 dist/.pack/<包名>/ 建真实文件副本（不走工作区符号链接），
// 把运行所需依赖放进该包的 node_modules 并列入 bundleDependencies，再 npm pack。
//   · 每个模块包：自带 node_modules/dsh-memory-hub-core（可单独安装、独立运行）
//   · 整包：node_modules 里带 core + 8 个模块包（子包不再重复带 core，统一用整包里的那一份）
// 用法：
//   node tools/pack-packages.mjs [--skip-build] [--out <目录>]
// 默认输出到 <repo>/dist；本次发布用 --out F:/deepseek-work/projects/dsh-upgrade-0.3.0/packages。
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const args = process.argv.slice(2)
const skipBuild = args.includes('--skip-build')
const outArgAt = args.indexOf('--out')
const outDir = resolve(outArgAt >= 0 ? args[outArgAt + 1] : join(root, 'dist'))

const rootPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const VERSION = rootPkg.version
const CORE_NAME = 'dsh-memory-hub-core'
const MODULE_DIRS = ['auto-memory', 'notes', 'recall-check', 'auto-handoff', 'session-history', 'session-cleanup', 'instructions', 'vault']

// 发布前一致性校验：根依赖、子包版本、core 依赖必须都等于本版版本号，任一处漏同步直接拦。
// 2.19.0 曾漏同步根包对 8 个子包的 dependencies（tgz 里带着 2.18.0 依赖，靠安装器兜底才没出事）。
{
  const problems = []
  const expected = [CORE_NAME, ...MODULE_DIRS.map((d) => 'dsh-memory-hub-' + d)]
  for (const name of expected) {
    const spec = rootPkg.dependencies?.[name]
    if (spec === undefined) problems.push('根依赖缺 ' + name)
    else if (spec !== VERSION) problems.push('根依赖 ' + name + '=' + spec + '（应为 ' + VERSION + '）')
  }
  for (const dir of MODULE_DIRS) {
    const pkg = JSON.parse(readFileSync(join(root, 'packages', dir, 'package.json'), 'utf8'))
    if (pkg.version !== VERSION) problems.push(pkg.name + ' version=' + pkg.version)
    if (pkg.dependencies?.[CORE_NAME] !== VERSION) problems.push(pkg.name + ' core 依赖=' + (pkg.dependencies?.[CORE_NAME] ?? '无'))
  }
  if (problems.length) throw new Error('版本未同步，拒绝打包：' + problems.join('；'))
}

if (!skipBuild) {
  console.log('> node tools/build-client.mjs')
  execFileSync(process.execPath, [join(here, 'build-client.mjs')], { cwd: root, stdio: 'inherit' })
}

const stageRoot = join(root, 'dist', '.pack')
rmSync(stageRoot, { recursive: true, force: true })
mkdirSync(stageRoot, { recursive: true })
mkdirSync(outDir, { recursive: true })

function copyIfExists(src, dst) {
  if (!existsSync(src)) throw new Error(`pack: missing ${src}`)
  cpSync(src, dst, { recursive: true })
}

function stagePackage(srcDir, dstDir, { withNodeModules }) {
  rmSync(dstDir, { recursive: true, force: true })
  mkdirSync(dstDir, { recursive: true })
  // 只带运行所需的文件（package.json 的 files 白名单由 npm pack 再次过滤）
  for (const entry of ['package.json', 'index.js', 'lib', 'cordis.patch.yml', 'locale', 'icon.svg', 'README.md',
    'client.js', 'CHANGELOG.md', 'VERSIONING.md', 'THIRD-PARTY-NOTICES.md', 'docs']) {
    const src = join(srcDir, entry)
    if (existsSync(src)) copyIfExists(src, join(dstDir, entry))
  }
  if (withNodeModules) mkdirSync(join(dstDir, 'node_modules'), { recursive: true })
}

function stageCore(dstNodeModules) {
  const dst = join(dstNodeModules, CORE_NAME)
  rmSync(dst, { recursive: true, force: true })
  stagePackage(join(root, 'packages', 'core'), dst, { withNodeModules: false })
  return dst
}

const outRecords = []
function pack(dstDir, label) {
  const out = execFileSync('npm', ['pack', '--pack-destination', outDir, '--json'], {
    cwd: dstDir, encoding: 'utf8', shell: process.platform === 'win32',
  })
  const parsed = JSON.parse(out.slice(out.indexOf('[')))
  const info = parsed[0]
  const tgz = join(outDir, info.filename)
  if (!existsSync(tgz)) throw new Error(`npm pack 未产出预期文件：${tgz}`)
  const size = statSync(tgz).size
  outRecords.push({ label, tgz, size, files: info.files?.length ?? null })
  console.log(`packed ${label}: ${info.filename} (${size} B, ${info.files?.length ?? '?'} files)`)
  return tgz
}

// 1) 8 个模块包：各自带 core
for (const dir of MODULE_DIRS) {
  const srcDir = join(root, 'packages', dir)
  const pkg = JSON.parse(readFileSync(join(srcDir, 'package.json'), 'utf8'))
  const stageDir = join(stageRoot, pkg.name)
  stagePackage(srcDir, stageDir, { withNodeModules: true })
  stageCore(join(stageDir, 'node_modules'))
  pack(stageDir, pkg.name)
}

// 2) core 自身也单独打包（库包，tgz 里不需要 node_modules）
{
  const coreStage = join(stageRoot, CORE_NAME)
  stagePackage(join(root, 'packages', 'core'), coreStage, { withNodeModules: false })
  pack(coreStage, CORE_NAME)
}

// 3) 整包：自带 core + 8 个子包（子包不再嵌套 core，统一用整包 node_modules 里的那一份）
{
  const stageDir = join(stageRoot, rootPkg.name)
  stagePackage(root, stageDir, { withNodeModules: true })
  const nodeModules = join(stageDir, 'node_modules')
  stageCore(nodeModules)
  for (const dir of MODULE_DIRS) {
    const srcDir = join(root, 'packages', dir)
    const pkg = JSON.parse(readFileSync(join(srcDir, 'package.json'), 'utf8'))
    stagePackage(srcDir, join(nodeModules, pkg.name), { withNodeModules: false })
  }
  // 整包的 bundledDependencies 与 dependencies 必须覆盖 core + 8 子包
  const bundled = new Set(rootPkg.bundleDependencies ?? [])
  for (const name of [CORE_NAME, ...MODULE_DIRS.map((d) => JSON.parse(readFileSync(join(root, 'packages', d, 'package.json'), 'utf8')).name)]) {
    if (!bundled.has(name)) throw new Error(`整包 package.json bundleDependencies 缺少 ${name}`)
    if (!existsSync(join(nodeModules, name, 'package.json'))) throw new Error(`整包 staging 缺少 node_modules/${name}`)
  }
  pack(stageDir, rootPkg.name)
}

console.log(`\n=== ${VERSION} packages ===`)
for (const r of outRecords) console.log(`${String(r.size).padStart(8)} B  ${r.tgz}`)
console.log(`outDir: ${outDir} (${outRecords.length} tarballs, version ${VERSION})`)
