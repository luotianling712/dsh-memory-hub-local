# dsh-memory-hub-notes 2.6.0

本地 Markdown 笔记库：note_* 工具、标签/待办/搜索/会话沉淀与 /api/dsh-note 路由。它是记忆中枢整包的「笔记」标签页宿主实现，整合改造自 @sivancola/dsh-note（Sivan，MIT）。

## 统一检索与 triggers（v2.5.0）

- `knowledge_search(query, limit?, kind?)`：统一检索持久记忆、笔记、技能主文档与 references（BM25 + triggers/标题算分别名加权），返回 kind/id/title/snippet/score/readWith 与读取提示；本包负责注册工具，打分在 `dsh-memory-hub-core/knowledge`。
- 笔记 frontmatter `triggers`（内联 `[a, b]` 或块列表 `- a`）是自动索引：`note_write` 可选 `triggers: string[]`，`note_read`/`note_list`/`/api/dsh-note?action=list` 返回；append 与 API save 未传 triggers 时保留旧值。
- `GET /api/dsh-note?action=index`：返回 `{ total, rows:[{id,title,triggers,tags,updated,pinned}], missing }`（`missing` 为缺 triggers 的笔记 id）。

## 用法

- **整包（推荐）**：安装 `dsh-memory-hub-local`，本包会随整包分发，由整包按 `modules.notes` 开关挂载（默认开；设为 false 后不加载本包、不注册任何工具/路由/监听）。
- **独立安装**：用 DSH 的插件管理安装本包 tgz（或本地目录），会作为独立插件行 `memory-hub-notes` 运行；可用 `modules` 之外的本行配置。独立安装不包含「记忆中枢」面板与 `/api/memory-hub/settings` 设置路由。
- 不要把整包与本包同时安装（会重复挂载同一模块）。

## 配置字段（独立安装时）

`rootDir`（或兼容写法 `notes.rootDir`）为笔记库目录，空则跟随 `DSH_NOTES_DIR` / 工作区 `notes/`；也可在笔记设置里保存根目录（写回本插件行配置）。`memoryDir` 用于与共享运行时对接及 `knowledge_search` 读取记忆；`skillsDir` 可选，默认 `$DSH_HOME/skills`。

## 说明

宿主实现来自整包仓库 `vendor/dsh-note`（SivanCola/dsh-note 0.2.0，MIT）的自有适配版 `lib/note-host.js`。

共享设置文件为 `<记忆根>/hub-settings.json`；共享库见 `dsh-memory-hub-core`。设计见整包仓库 `docs/PACKAGES.md`。
