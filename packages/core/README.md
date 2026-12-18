# dsh-memory-hub-core 2.0.0

`dsh-memory-hub-local` 2.x 拆包后的共享库（**不是** DSH 插件行，不注册任何工具/路由）。8 个独立子包与整包都以裸包名引用它：

| 子路径 | 文件 | 内容 |
|---|---|---|
| `dsh-memory-hub-core/runtime` | `lib/runtime.js` | `acquireHubRuntime` / `findHubRuntime` / `resolveMemoryRoot` / `resolveNotesRoot` / `readOwnVersion`；按记忆根缓存的进程级运行时注册表（`globalThis[Symbol.for('dsh-memory-hub.runtime.v2')]`） |
| `dsh-memory-hub-core/hub-settings` | `lib/hub-settings.js` | `HUB_SETTING_FIELDS`（26 个设置字段的唯一 schema）、`AUTO_MEMORY_SETTING_KEYS`、`createHubSettings`（v2.0.0 新增 `configure(defaults)`：同一句柄重算默认基线并重读覆盖层）、`readHubSettings` |
| `dsh-memory-hub-core/http-guards` | `lib/http-guards.js` | 本地回环请求守卫 `isLoopbackRequest`、`readJsonBody`、`writeJson`、`parseUrl`、`normalizeCwdForCompare` |
| `dsh-memory-hub-core/extract` | `lib/extract.js` | 候选提取与覆盖比较（插件 recall-check 与工作区收尾自检 CLI 共用的唯一实现） |
| `dsh-memory-hub-core/recall-usage` | `lib/recall-usage.js` | 提醒 → 采纳率埋点（`usage.jsonl`） |
| `dsh-memory-hub-core/session-views` | `lib/session-views.js` | 会话「已查看」记录 |

共享设置磁盘文件仍是 `<记忆根>/hub-settings.json`（缺省 `<DSH_HOME>/memory`）；旧 `settings.json` 首次创建时迁移为 `.migrated`。
字段、校验范围、默认值与 1.0.0 完全一致；整包保留旧 Config 作为默认基线的来源（`authoritativeDefaults: true` 整体替换），独立子包只贡献自己那一份默认值。

整包与子包的分发方式（`bundleDependencies` 随包携带本库）见仓库 [`docs/PACKAGES.md`](../../docs/PACKAGES.md)（tgz 内不包含仓库 docs，完整仓库：https://github.com/luotianling712/dsh-memory-hub-local）。
