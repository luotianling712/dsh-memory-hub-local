// v0.4.6: 在 Worker 线程里执行保险库快照，避免同步读取/哈希大目录阻塞主线程。
// workerData = { options, settings, reason }；结果以 { ok, result | error } 发回主线程。
import { parentPort, workerData } from 'node:worker_threads'
import { createVault } from './vault-host.js'

try {
  const vault = createVault({
    ...workerData.options,
    hubSettings: { values: () => workerData.settings },
  })
  const result = vault.takeSnapshot(workerData.reason)
  parentPort.postMessage({ ok: true, result })
} catch (error) {
  parentPort.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) })
}
