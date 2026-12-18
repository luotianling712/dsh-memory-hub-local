# dsh-memory-hub-session-cleanup 2.0.0

列出并永久删除闲置会话，记录各会话的「已查看」时间供闲置判定使用；闲置天数来自共享设置 cleanupDays（默认 7 天）。

## 用法

- **整包（推荐）**：安装 `dsh-memory-hub-local`，本包会随整包分发，由整包按 `modules.sessionCleanup` 开关挂载（默认开；设为 false 后不加载本包、不注册任何工具/路由/监听）。
- **独立安装**：用 DSH 的插件管理安装本包 tgz（或本地目录），会作为独立插件行 `memory-hub-session-cleanup` 运行；可用 `modules` 之外的本行配置。独立安装不包含「记忆中枢」面板与 `/api/memory-hub/settings` 设置路由。
- 不要把整包与本包同时安装（会重复挂载同一模块）。

## 配置字段（独立安装时）

`memoryDir`（可选，用于独立安装时取得共享设置 `cleanupDays` / `sessionListLimit`）。

## 说明

清理天数与每页条数取自 `hub-settings.json`。

共享设置文件为 `<记忆根>/hub-settings.json`；共享库见 `dsh-memory-hub-core`。设计见整包仓库 `docs/PACKAGES.md`。
