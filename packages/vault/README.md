# dsh-memory-hub-vault 2.0.0

把记忆、笔记与全局 AGENTS.md 做成带 SHA-256 校验的快照：自动/手动备份、校验、分级恢复与 Worker 异步快照；默认排除可重建缓存与明文凭据。

## 用法

- **整包（推荐）**：安装 `dsh-memory-hub-local`，本包会随整包分发，由整包按 `modules.vault` 开关挂载（默认开；设为 false 后不加载本包、不注册任何工具/路由/监听）。
- **独立安装**：用 DSH 的插件管理安装本包 tgz（或本地目录），会作为独立插件行 `memory-hub-vault` 运行；可用 `modules` 之外的本行配置。独立安装不包含「记忆中枢」面板与 `/api/memory-hub/settings` 设置路由。
- 不要把整包与本包同时安装（会重复挂载同一模块）。

## 配置字段（独立安装时）

`memoryDir`、`notesDir`、`vaultDir`（空 = 用户数据目录下的默认位置）、`userDataDir`、`full`（false = 只备份 core）。整包配置入口是 `config.backup.*`。

## 说明

包含快照 Worker `lib/vault-snapshot-worker.js`；恢复默认只动 core（memory/notes/instructions），系统态恢复须显式 `scope=all`。

共享设置文件为 `<记忆根>/hub-settings.json`；共享库见 `dsh-memory-hub-core`。设计见整包仓库 `docs/PACKAGES.md`。
