// src/import-generic.ts — 通用记忆文件导入桥
// 扩展「从 Claude Code 导入」到任意文件夹和其他 AI 工具的记忆文件。
// 来源目录由 hub-settings 的 importSources (string[]) 配置；每个目录作为
// 一个虚拟 project，slug 形如 "generic:<hash-of-abs-path>"，sourceDir 为绝对路径。
// 复用 parseClaudeMemory / sourceFingerprint / runClaudeImport / revokeClaudeImports。

import { promises as fsp } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { normalizeName } from './store.ts'
import { parseClaudeMemory, scanClaudeMemory, sourceFingerprint } from './import-claude.ts'
import type { ClaudeImportItem, ClaudeProjectScan, ClaudeScanResult, ScannedFile } from './import-claude.ts'

/** 由绝对路径生成稳定的虚拟 slug（避免 slug 超过长度限制，隐藏具体路径）。 */
export function genericSlug(absDir: string): string {
  return 'generic:' + createHash('sha256').update(absDir).digest('hex').slice(0, 12)
}

/**
 * 扫描通用来源目录。只读，无副作用。
 * 递归扫描目录下的 *.md（跳过 node_modules/.git 与 MEMORY.md 索引），
 * 也识别无 frontmatter 的纯文本记忆（如 Codex/Gemini 的 AGENTS.md）。
 * @param sources 绝对目录路径数组
 */
export async function scanGenericMemory(sources: string[]): Promise<ClaudeScanResult> {
  const projects: ClaudeProjectScan[] = []
  if (!Array.isArray(sources) || sources.length === 0) return { home: '', projects, totalImportable: 0 }
  for (const source of sources) {
    if (typeof source !== 'string' || source.trim().length === 0) continue
    let absDir: string
    try { absDir = resolve(source) } catch { continue }
    let stat
    try { stat = await fsp.lstat(absDir) } catch { continue }
    if (!stat.isDirectory()) continue
    const files: ScannedFile[] = []
    const seen = new Set<string>()
    const walk = async (dir: string, depth: number): Promise<void> => {
      if (depth > 6) return
      let entries
      try { entries = await fsp.readdir(dir, { withFileTypes: true }) } catch { return }
      entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
      for (const entry of entries) {
        if (entry.name === 'node_modules' || entry.name === '.git' || entry.name.startsWith('.')) continue
        const full = join(dir, entry.name)
        if (entry.isDirectory()) { await walk(full, depth + 1); continue }
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue
        if (entry.name.toLowerCase() === 'memory.md') continue
        if (seen.has(full)) continue
        seen.add(full)
        const raw = await fsp.readFile(full, 'utf8').catch(() => null)
        if (raw === null) { files.push({ file: full, ok: false, reason: 'unreadable' }); continue }
        const item = parseClaudeMemory(raw, entry.name.replace(/\.md$/i, ''))
        if (item === null) {
          // 无 frontmatter 的纯 Markdown 记忆：把全文作为正文，首行/首个 H1 作描述
          const text = raw.trim()
          if (text.length === 0) continue
          const lines = text.split('\n')
          const h1 = lines.find(l => /^#\s+/.test(l.trim()))
          const desc = (h1 ? h1.trim().replace(/^#\s+/, '') : lines.find(l => l.trim().length > 0)?.trim() ?? '').slice(0, 160)
          if (desc.length === 0) continue
          let name: string
          try { name = normalizeName(entry.name.replace(/\.md$/i, '')) } catch { continue }
          const plain: ClaudeImportItem = { name, description: desc, type: 'reference', body: text.slice(0, 4000), title: desc.slice(0, 80) }
          files.push({ file: full, ok: true, name: plain.name, description: plain.description, type: plain.type, fingerprint: sourceFingerprint(plain), plain })
          continue
        }
        files.push({ file: full, ok: true, name: item.name, description: item.description, type: item.type, fingerprint: sourceFingerprint(item) })
      }
    }
    await walk(absDir, 0)
    const importable = files.filter(f => f.ok).length
    if (importable === 0) continue
    projects.push({ slug: genericSlug(absDir), sourceDir: absDir, cwd: null, files, importable, generic: true, label: absDir })
  }
  return { home: '', projects, totalImportable: projects.reduce((sum, p) => sum + p.importable, 0) }
}

/** 合并 Claude 项目与通用来源，供 API/定时器统一使用。 */
export async function scanAllImportSources(homeDir: string, sources: string[]): Promise<ClaudeScanResult> {
  const [claudeScan, genericScan] = await Promise.all([
    scanClaudeMemory(homeDir),
    scanGenericMemory(sources),
  ])
  return {
    home: claudeScan.home,
    projects: [...claudeScan.projects, ...genericScan.projects],
    totalImportable: claudeScan.totalImportable + genericScan.totalImportable,
  }
}
