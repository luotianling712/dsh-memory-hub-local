// 测试替身：把 DSH_HOME 回退到临时目录，避免测试碰真实家目录。
import { join } from 'node:path'
import { tmpdir } from 'node:os'

export function resolveDshHome() {
  return process.env.DSH_HOME || join(tmpdir(), 'dsh-memory-hub-test-home')
}
