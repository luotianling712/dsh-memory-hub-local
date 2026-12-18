// 测试替身：单进程内顺序写，不实现跨进程文件锁。
import { mkdir, writeFile, rename } from 'node:fs/promises'
import { dirname } from 'node:path'

export async function writeFileAtomic(file, data) {
  await mkdir(dirname(file), { recursive: true })
  const tmp = file + '.tmp-' + process.pid + '-' + Math.random().toString(36).slice(2)
  await writeFile(tmp, data)
  await rename(tmp, file)
}

export async function withFileLock(_file, fn) {
  return fn()
}
