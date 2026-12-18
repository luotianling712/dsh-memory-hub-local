# dsh-memory-hub-session-history 2.0.0

通过宿主可选服务 sessionQuery 检索当前/全部工作区过去会话说过、做过什么：提供 session_history_* 工具与 /api/memory-hub/sessions* 路由；宿主没有该服务时路由返回明确提示。

## 用法

- **整包（推荐）**：安装 `dsh-memory-hub-local`，本包会随整包分发，由整包按 `modules.sessionHistory` 开关挂载（默认开；设为 false 后不加载本包、不注册任何工具/路由/监听）。
- **独立安装**：用 DSH 的插件管理安装本包 tgz（或本地目录），会作为独立插件行 `memory-hub-session-history` 运行；可用 `modules` 之外的本行配置。独立安装不包含「记忆中枢」面板与 `/api/memory-hub/settings` 设置路由。
- 不要把整包与本包同时安装（会重复挂载同一模块）。

## 配置字段（独立安装时）

`memoryDir`（可选，用于独立安装时取得共享设置 `sessionListLimit`）。

## 说明

依赖宿主可选的 `sessionQuery` 服务；没有它时插件仍可加载，只是检索路由提示不可用。

共享设置文件为 `<记忆根>/hub-settings.json`；共享库见 `dsh-memory-hub-core`。设计见整包仓库 `docs/PACKAGES.md`。
