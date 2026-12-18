# 上游补丁清单（自有改动）

本包合并了上游 `dsh-auto-memory 1.13.0`、`@sivancola/dsh-note 0.2.0` 等代码。
每次升级上游后，先运行 `node tools/check-vendor-patches.mjs`，再按本清单重新应用补丁
（脚本只检查关键锚点存在，不会自动重放）。

> **v1.0.0 起**：上游源码树在 `vendor/`（`dsh-auto-memory` 1.13.0 的 TS/TSX 源码、`dsh-note` 0.2.0 原始 JS），**下方补丁直接落在 vendor 源文件里**；根 `lib/auto-memory-host.js` 与 `client.js` 由 `node tools/build-client.mjs`（tsdown 真构建 + 组装）生成，不再自切分旧 bundle。以下 v0.3.x–v0.5.0 的条目保留为历史说明；v1.0.0 的源码级位置见 `vendor/UPSTREAM.md` 与本文件末尾「v1.0.0 源码化」节。

> **v2.0.0 起路径变化**：下文及历史条目里出现的 `lib/<模块>-host.js` 已迁到 `packages/<模块>/lib/`（见文末「v2.0.0 拆包」节与 `docs/PACKAGES.md`）；`lib/hub-settings.js`、`lib/http-guards.js`、`lib/extract.js`、`lib/recall-usage.js`、`lib/session-views.js` 迁到 `packages/core/lib/`。补丁内容不变，只是文件位置与导入说明词改为 `dsh-memory-hub-core/*`。

## lib/auto-memory-host.js（上游 rolldown 打包产物，文件含一个 NUL 字节）

1. `memoryLimits()`：从 hub-settings 按次读取正文/描述/标题/关键词上限与快照份数。
2. `memorySettingsOverrides()` + `requireHubSettings()`：记忆覆盖设置只来自
   `<记忆根>/hub-settings.json`，共享句柄是必需依赖（缺失即拒绝挂载，不再回退旧 `settings.json`）。
   v0.4.7：删除本地重复的 `SETTABLE_FIELDS` 白名单/校验与旧 `settings.json` 读写（`readOverrides` /
   `loadSettings` / `applySettings`）；字段名单取 `hub-settings.js` 的 `AUTO_MEMORY_SETTING_KEYS`，
   默认值取 `HUB_SETTING_FIELDS`；`live` 的 8 个共享字段改为实时 getter（读 `hubSettings.values()`），
   不再有 `profileDefaults` / `onChange` 拷贝与补丁。`enableUserScope`、`autoSummarizeMaxTokens`
   与其余 6 个共享字段走同一份名单（自动固化的 `maxTokens` 读 `options.autoSummarizeMaxTokens`）。
3. `memory_write`：超长字段（而非 `procedure`）从静默截断改为显式报错不落盘；
   文案为中文。
4. 快照：`archiveMemorySnapshot()` 在同名覆盖且内容变化时写入 `.history/<name>/`，
   保留份数由 `snapshotLimit` 控制（0 关闭）；`pruneOrphanSnapshots()` 在 `rebuildIndex`
   时清理无对应记忆的孤儿快照目录；`clear` 删除整个 `.history`。
5. `memory_read`：输出 schema 与渲染增加 `snapshots`（`includeHistory` 时列出本地快照）。
6. `/api/auto-memory/config.get` / `config.set`：`config.get` 的 `effective` 直接取 `hubSettings.values()`；
   `config.set` 只接受 `AUTO_MEMORY_SETTING_KEYS` 内的字段并交给 `hubSettings.update` 统一校验/加锁/落盘/通知
   （非法值整体 400、`null` 恢复默认）。v0.5.0：`config.get` 的 `sources` 非覆盖字段改标 `"default"`
   （原 `"profile"` 会把内置默认也误标为 profile）；`override` 不变。
7. 文案中文化：7 个 `memory_*` 工具描述、参数描述、静态报错与超长报错统一为中文。

8. v2.6.0：`memory_write` 写入后轻量查重提示（可选输出 `similar`，最多 3 条，不阻塞写入）；复用 `src/matching.ts` 的 `nameCoverage`/`descriptionSimilarity`，无新依赖。

## lib/note-host.js（上游源码）

1. `updateNote()`：读-校验-写在 `withFileLock(path)` 内完成，防并发覆盖。
2. 引入 `@deepseek-ai/dsh-atomic-write` 的 `withFileLock`。
3. v0.3.25：`assertRootReachable(root)`——`notes.rootDir` 的盘符/挂载点不存在时抛明确错误，
   `handleApi`、`readVault`、`createNote` 均先检查，不再把「盘不存在」当成空笔记库；
   `expandHomePath()` 展开 `~` 同时兼容 `/` 与 `\`；`DSH_NOTES_DIR` 也支持 `~`。

## index.js（自有）

1. 逐模块 `try/catch` 挂载（故障隔离）。
2. 统一设置句柄 `hubSettings`（含旧 `settings.json` 迁移），注入 auto-memory /
   recall-check / session-history / session-cleanup。
   v0.3.24：创建时传 `defaults`，把 profile 的 `enableUserScope` / `autoSummarizeMaxTokens` /
   `recall.enabled` / `injectReminder` / `dedupe` 作为运行时设置的默认基线。
3. 注册 `GET/POST /api/memory-hub/settings`。
4. v0.3.25：`resolveNotesRoot` 与 note-host 同口径展开 `~`（含 `~\`）。

## client.js 与 tools/client-hub-tail.js

1. `client.js` 内嵌记忆页 `tabs` 数组恢复 `["settings", "settingsTitle"]`，`MemoryPage` 接收
   `renderHubPrefs` 并在设置 pane 渲染它（v0.3.23 起；不再用旧的 `MemorySettings` 表单）。
2. `client.js` 笔记页：新增 `showSettings` 状态与列表顶部「笔记设置」按钮，打开时在
   `dn-editorpane` 里渲染 `SettingsPanel`；选中笔记会收起；中英文新增 `page.settings`。
3. `tools/client-hub-tail.js`：`HubPrefsPanel` 改为按 `PREF_GROUPS` 分组渲染（`keys`/`intro`），
   记忆设置挂进记忆页设置标签，会话设置放进「会话」页底部可折叠卡片，数据保险库设置放进
   `VaultCard` 内部的「备份设置」，中心「记忆中枢设置」只保留 `PREF_GROUPS.general`。
   v0.3.24：记忆组加 `enableUserScope`、`autoSummarizeMaxTokens`，通用组加 `recallEnabled`、
    `recallInjectReminder`、`recallDedupe` 与对应中英文标签。
   v0.3.25：`VaultCard` 显示目录来源（`dirSource`）、可写状态（`writable`）、`lastError`，
   增加「存储位置」输入与「保存位置」按钮（`set-dir`）；`vaultDesc` 去掉写死的固定盘符文案。
   注意：`tools/build-client.mjs` 以当前 `client.js` 作为源切分两个 mount 函数，以上改动
   保留在 `client.js` 的 amBody/ntBody 与 tail 中，改完必须重新拼装。
   v0.5.0：通用组新增 `recallOnTurnEnd` 与中英文标签（每轮结束也自动检查，默认关）；`recallEnabled`
   标签改为自动自检总开关（压缩时点；手动 `recall_check` 始终可用）。
4. v0.5.0：内嵌上游 bundle 的旧术语清理——`setMaxBytes`「注入预算→每轮自动带入记忆的大小上限（字节）」、
   「自动固化→自动整理并保存记忆」等中英文 15 处；改的是 `client.js` 的 amBody 文本，再由
   `tools/build-client.mjs` 重拼（可重复运行、幂等）。

## 其他自有模块（非上游，无需补丁）

`index.js`、`lib/session-views.js`、`lib/session-cleanup-host.js`、`lib/session-history-host.js`、
`lib/auto-handoff-host.js`、`lib/recall-check-host.js`、
`lib/instructions-host.js`、`lib/hub-settings.js`、`lib/http-guards.js`、
`lib/vault-host.js`（v0.3.21 数据保险库；v0.3.25 默认目录改为 OS 每用户数据目录
`defaultVaultDir()` + 可写/路径校验 + `set-dir` 动作 + 状态字段 `dirSource/configuredDir/writable/dirError`；
v0.3.27 新增 `desktop-userdata` 数据集与 `resolveUserDataDir()`（跳过 Chromium 缓存目录与锁文件，
不单独监听；`userDataDir` 进入校验与状态；`index.js` 的 `backup` schema 增加 `userDataDir`）。

v0.5.0 补充：`lib/extract.js` 是候选判定唯一实现（插件 `recall-check-host.js` 与
`tools/session-recall-check-cli.js` 都 import 它；工作区 `tools/session-recall-check.js` 只是转发到 CLI 的薄包装）；
`index.js` 的 Config 新增 `modules.*`（默认全 true，设为 false 的模块不注册工具/路由/监听，重载插件后生效）；
`lib/hub-settings.js` 新增 `recallOnTurnEnd`（默认 false）。`VERSIONING.md` 定义 n.n.n 版本规则（自 v0.5.0 起）。

## v1.0.0 源码化（补丁现在落在哪里）

- host（`vendor/dsh-auto-memory/src/`）：`store.ts`（hub-settings 桥 requireHubSettings/memoryLimits/memorySettingsOverrides、快照历史 archiveMemorySnapshot/pruneOrphanSnapshots、legacy/generic origin、中文报错）、`tools.ts`（7 个 memory_* 工具中文化、memory_write 校验、recallFields、memory_read snapshots、recordRecallWrite 钩子）、`memory-api.ts`（config.get/config.set 走 hub-settings，sources 非覆盖='default'）、`index.ts`（attachHubSettings）、`import-claude.ts`、`import-generic.ts`、`cross-project.ts`、`worktree-references.ts`、`session-memory.ts`、`types.ts`；新增类型桩 `hub-settings.ts`、`recall-usage.ts`（external，不打包），`settings.ts` 已删除。
- client（`vendor/dsh-auto-memory/src/client/`）：`MemoryPage.tsx`（renderHubPrefs）、`index.ts`（memoryFace、tabs 恢复 settings/settingsTitle）、`locales.ts`（中文/英文术语清理）、`panel-model.tsx`、`panel-style.ts`、`ClaudeImport.tsx`、`budget.ts`。
- dsh-note（`vendor/dsh-note/client.js`）：12 处统一外壳改动（page.settings、showSettings、liveBridge、openNote/openMemoryHubPanel 守卫、apply(ctx,{unified})）；`index.js` 未改。
- 构建：`node tools/build-client.mjs`（先 `npm run build` in vendor/dsh-auto-memory；`SKIP_VENDOR_BUILD=1` 可跳过）；产物同步 `lib/auto-memory-host.js`，写 `client.js`。
- 并入 1.0.0 的 recall 采纳率埋点（开发时版本号 0.6.0 未发布）：`lib/recall-usage.js` + `tools/session-recall-usage.mjs` + host/note/recall-check 三处钩子。

## v2.0.0 拆包（补丁与构建产物现在在哪里）

- 共享库 `packages/core/lib/`：`hub-settings.js`（新增 `configure(defaults)`：同一句柄重算默认基线并重读覆盖层）、`http-guards.js`、`extract.js`、`recall-usage.js`、`session-views.js`、新增 `runtime.js`（`acquireHubRuntime` / `resolveMemoryRoot` / `resolveNotesRoot` / 运行时注册表）。
- 8 个子包各自 `packages/<模块>/index.js`（命名导出 `name`/`inject`/`Config?`/`apply`，独立安装时走共享运行时）+ `lib/<模块>-host.js`（原 `lib/` 同名文件迁入，仅改导入：`./http-guards.js` 等 → `dsh-memory-hub-core/*`）。
- `dsh-auto-memory` 补丁仍在 `vendor/dsh-auto-memory/src/`；构建产物现在是 `packages/auto-memory/lib/auto-memory-host.js`，`tools/build-client.mjs` 拷后把 `"./hub-settings.js"`、`"./recall-usage.js"` 两条 import 改写成 `"dsh-memory-hub-core/hub-settings"`、`"dsh-memory-hub-core/recall-usage"`。`tools/check-vendor-patches.mjs` 锚点已同步到新路径与新导入字符串。
- 整包 `index.js` 保留完整 Config 与 `modules.*` 开关，改为 `import * as autoMemory/notes/... from 'dsh-memory-hub-*'` 并按开关调用 `apply`；设置路由仍只在整包注册。
- `client.js` 与 `tools/client-hub-tail.js` 未拆、未改语义；vendor 两份上游 client 的补丁位置同 v1.0.0。
