// 类型桩：真实的 ./recall-usage.js 由 dsh-memory-hub-local 提供（与编译后的宿主文件同目录）。
// tsdown 将 './recall-usage.js' 标为 external：不会打进 lib/index.js，产物保留 import。
export function recordRecallWrite(text: string, source: 'memory' | 'note', file?: string): boolean {
  void text; void source; void file
  return false
}
