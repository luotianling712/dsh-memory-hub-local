# 2.0.0 拆包设计：共享 core + 8 个独立 npm 包 + 兼容整包

> 2026-12-18。实现与本文同步；未实现的东西不会写进"已实现"。

## 结论

把宿主侧 8 个常驻子系统从「一个 index.js 里全部 import、复制 lib 文件」改为**共享 core 库 + 8 个各自可独立安装的 npm 包**。
仓库根包 `dsh-memory-hub-local` 仍保留为整包（一键装全套、单一设置面板、单一 profile 配置入口），它依赖并按 `modules.*` 挂载子包；
每个子包也能单独打包成 tgz 并经 DSH `plugin_manager` 安装成自己的 bundle 行（独立使用，无统一面板/设置页）。

## 包清单（全部 version 2.0.0，private）

| 目录 | npm 名 | 职责 | 独立安装时的 bundle 行 id |
|---|---|---|---|
| `packages/core` | `dsh-memory-hub-core` | 共享库：settings schema/句柄、http 守卫、extract、recall 埋点、session-views、路径解析与运行时注册表；**不是 DSH 插件行** | — |
| `packages/auto-memory` | `dsh-memory-hub-auto-memory` | 持久记忆（vendor dsh-auto-memory 构建产物 `lib/auto-memory-host.js` + 薄封装 `index.js`） | `memory-hub-auto-memory` |
| `packages/notes` | `dsh-memory-hub-notes` | 本地 Markdown 笔记（原 `lib/note-host.js`） | `memory-hub-notes` |
| `packages/recall-check` | `dsh-memory-hub-recall-check` | 记忆自检（原 `lib/recall-check-host.js`） | `memory-hub-recall-check` |
| `packages/auto-handoff` | `dsh-memory-hub-auto-handoff` | 自动会话交接（原 `lib/auto-handoff-host.js`） | `memory-hub-auto-handoff` |
| `packages/session-history` | `dsh-memory-hub-session-history` | 会话历史检索（原 `lib/session-history-host.js`） | `memory-hub-session-history` |
| `packages/session-cleanup` | `dsh-memory-hub-session-cleanup` | 闲置会话清理（原 `lib/session-cleanup-host.js`） | `memory-hub-session-cleanup` |
| `packages/instructions` | `dsh-memory-hub-instructions` | AGENTS.md 指令编辑（原 `lib/instructions-host.js`） | `memory-hub-instructions` |
| `packages/vault` | `dsh-memory-hub-vault` | 数据保险库（原 `lib/vault-host.js` + `vault-snapshot-worker.js`） | `memory-hub-vault` |
| 根 `./` | `dsh-memory-hub-local` | 整包/门面：兼容旧 `id: memory-hub` 的完整 Config、设置路由、client.js 界面；按 `modules.*` 挂载 8 个子包 | `memory-hub`（不变） |

## 子包契约

每个子包都满足 DSH 插件与 bundle 的最低契约：

1. `package.json`：`name`/`version`/`type: module`/`main`/`exports`（`.`、`./locale/*.json`、`./icon`、`./package.json`）、`dsh.bundle.patch: ./cordis.patch.yml`、`dsh.manifestVersion: 1`；`dependencies: { "dsh-memory-hub-core": "2.0.0" }`；`bundleDependencies: ["dsh-memory-hub-core"]`；`files` 含全部运行文件；`locale/*.json` 有 `meta.title`/`meta.description`；自带 `icon.svg`。
2. `cordis.patch.yml`：`- insert: [{ id: memory-hub-<name>, name: dsh-memory-hub-<name> }]`，用于独立安装成 bundle。
3. `index.js`：只做命名导出（`name`、`inject`、`Config`（可选）、`apply`），**不 default export**（上游 postmortem 0001）；导入 core 用裸包名 `dsh-memory-hub-core/<subpath>`。
4. `apply(ctx, config)` 两种调用方式：
   - **整包挂载**：整包传入旧版宿主参数（含内部字段 `hubSettings`），子包直接调用自己的宿主实现 —— 与 1.0.0 行为等价；
   - **独立运行**：没有 `hubSettings` 时，子包用 `dsh-memory-hub-core/runtime` 的 `acquireHubRuntime()` 取得（或创建）共享运行时（hub-settings.json + 默认值），映射自己的 Config 字段。

## 共享运行时（core/runtime）

- `acquireHubRuntime({ memoryDir, notesDir?, defaults?, authoritativeDefaults? })`：按规范化后的记忆根目录缓存在 `globalThis[Symbol.for('dsh-memory-hub.runtime.v2')]` 的 `Map` 中；同一进程内所有子包共享同一个 hub-settings 句柄（旧实现由 index.js 创建后传引用）。
- `createHubSettings().configure(defaults)`（新增）：按新的 profile 配置重算 baseline 并重读覆盖层，但**保持同一个句柄对象**，所以其他模块闭包里的 `hubSettings.values()` 仍实时一致；整包用 `authoritativeDefaults: true` 整体替换 baseline，独立子包用累加缺失默认值的方式，不覆盖别的子包已贡献的 baseline。
- 运行时键：`resolve(expandHome(memoryDir))`，空则 `join(resolveDshHome(), 'memory')`（与 1.0.0 一致）；存在时取 realpath、Windows 不区分大小写。
- `resolveNotesRoot(ctx, configured)` 等路径规则从 index.js 抽到 core（`~` 展开、`DSH_NOTES_DIR`、`ctx.get('workingDirectory').defaultDirectory/notes`）。
- registry 只保存进程内共享状态（不落盘）；hub-settings.json 的磁盘格式、旧 settings.json 迁移、`HUB_SETTING_FIELDS` 字段与校验范围完全不变。

## 兼容策略

- **profile 配置不变**：根插件行仍是 `id: memory-hub` / `name: dsh-memory-hub-local`，旧的 `config.notes.rootDir`、`config.backup.*`、`config.handoff.*`、`config.recall.*`、`config.modules.*` 全部继续生效；不迁移 profile patch。（v2.1.0 起改为：运行时可调项迁入 hub-settings，详见文末 v2.1.0 补丁；路径/模块仍生效）
- **modules.* 开关不变**：整包 index.js 仍按 `config.modules.<key> !== false` 决定是否调用对应子包 `apply`；关闭的模块不加载实现、不注册工具/路由/监听；设置路由始终保留。
- **旧 lib 路径不保留转发层**：仓库源码与测试改为引用 packages 下的新位置；第三方或用户脚本若直接 import 旧 `lib/*.js` 不在兼容承诺内（没有对外 API 文档承诺过这些内部路径）。
- **client.js 不拆**：仍是根包的 `dsh.client`，仍由 `tools/build-client.mjs` 从 `vendor/` + `tools/client-hub-tail.js` 重建，界面仍是单一「记忆中枢」面板（REVIEW 明确把单面板列为要保留的优点）。代价是整包的界面代码仍在根包，子包目前只拆宿主（工具/路由/监听）；子包独立安装时没有设置页与该面板。
- **构建来源不变**：vendor/dsh-auto-memory 的 tsdown 产物仍由 `tools/build-client.mjs` 生成并拷到 `packages/auto-memory/lib/auto-memory-host.js`，拷后把两条相对 import 改写成 `dsh-memory-hub-core/*`；`tools/check-vendor-patches.mjs` 锚点同步新路径。

## 分发与安装

- `tools/pack-packages.mjs`：先 `build-client`（可 `--skip-build`），再在 `dist/pack/<pkg>/` 复制真实文件（不含符号链接），把 `dsh-memory-hub-core` 装进每个子包的 `node_modules`、把 core + 8 子包装进整包的 `node_modules`，然后 `npm pack`；产出 9 个 tgz（2.0.0）到指定目录（默认 `dist/`，本次发布放 `projects/dsh-upgrade-0.3.0/packages/`）。
- 分发靠 `bundleDependencies`：已验证 pnpm 11.28.5 安装带 bundled deps 的 tgz 只联网解析 tgz 本身，不向 registry 拉未发布的内部包；整包装进 profile 后 `node_modules/dsh-memory-hub-local/node_modules/` 内自带 core + 8 子包。
- 整包装法不变：`plugin_manager install_bundle` 指向 `dsh-memory-hub-local-2.0.0.tgz`（本机 profile 只换这一条依赖）。
- 单包安装：`plugin_manager install_bundle` 指向某个子包 tgz；它自带 core，可独立运行。**不要与整包同时安装同一个子模块**（会产生重复行）；独立安装不提供整包面板/设置路由。
- 不发布到 npmjs registry：仓库是 `private` 本地包，分发走 GitHub + tgz；"独立 npm 包"指各自有完整 package.json、可按 npm 包安装的独立单元，不是已上架 registry。

## 已否决的替代

- **整包 patch 插入 9 行、每个子包都是一个 DSH 插件行**：需要跨行全局运行时、把旧 `id: memory-hub` 的 notes/backup/handoff 配置搬到各子行（否则旧 profile 覆盖失效），note set-root 只重载 notes 行会让 vault 的静态 notesDir 过期；收益只是 plugin_manager 里多 8 行开关，而整包已有 `modules.*`，故不取。
- **把 client.js 再按模块拆成 8 个 dsh.client**：需重写统一面板的槽位与加载顺序，风险大且与"单面板"优点冲突，本版不做。
- **子包依赖 core 走 registry 版本**：未上架 registry 无法解析；已否决，改用 `bundleDependencies` 随包携带。

## 验收判据

- 9 个 package.json 同名同版本 2.0.0；每个子包有 `dsh.bundle.patch` 指向存在的 cordis patch、patch 行 name 等于包名；有 locale（en/zh 的 meta.title/meta.description）与 icon.svg；exports 含 `.`、`./locale/*.json`、`./icon`。
- vendor 锚点全过；`node tools/build-client.mjs` 幂等（git 无差异）。
- 自有测试全过，含新增：包清单/清单文件存在性与版本一致、各子包独立 `apply`（fake ctx）注册其工具/路由、独立子包可共享 hub-settings、`configure()` 重配后同一句柄生效、整包 `modules.*` 关闭模块后不调用该子包。
- tgz 包内容含全部依赖（`npm pack` 后 `tar -tzf` 核对）；本机 profile 安装整包 2.0.0 后 `plugin_manager` 报 applied，在线 `/api/memory-hub/settings`、vault 状态路由可用，工具仍在。

## v2.0.1 补丁：自动交接前自检（before-handoff）

2.0.0 的默认自检时点是 `compaction/summary`，但本机（以及默认配置）auto-handoff 会在上下文压力到阈值时先切到新会话，旧会话通常不会走到压缩——压缩时点的自动自检实际没有触发机会。2.0.1 在共享运行时上加了一个最小事件通道修复：

- `packages/core/lib/runtime.js`：`onHubRuntimeEvent(runtime, event, handler)` / `emitHubRuntimeEvent(runtime, event, ...args)`（同步、单个处理器抛错不影响其它处理器与主流程）/ `hubRuntimeOfSettings(settings)`（由句柄反查运行时）；事件表 `runtime.hooks` 懒初始化，跨 HMR 保留。
- `packages/auto-handoff`：整包挂载收 `hubRuntime`（整包 index 传入），独立安装时自取共享运行时；`turn/end` 达到阈值后、`nudge()` 发交接提醒之前 `emitHubRuntimeEvent(cfg.runtime, 'before-handoff', session)`。`[自动交接]` 文案增加：若本轮同时收到 `[记忆自检]` 提醒，先用 `memory_write`/`note_write` 补记真正值得保留的结论（不确定的跳过），再写交接单并调用 `handoff_now`。
- `packages/recall-check`：整包挂载由 `hubSettings` 反查运行时（`hubRuntimeOfSettings`），独立安装用 `acquireHubRuntime`；用 `ctx.effect(() => onHubRuntimeEvent(runtime, 'before-handoff', ...))` 注册自检钩子。到点时以 `reason: 'handoff'` 调用同一 `selfCheck`（同一 `checkSession`/去重/报告/埋点），提醒文案为「上下文即将自动交接（旧会话将归档、新会话只带交接单）……旧会话归档后这些原文不会再回到新会话的上下文，请先用 memory_write 或 note_write 把其中确实值得长期保留的结论写下来，再完成交接」；仍受 `recallEnabled`、记忆模式 `off`、`recallInjectReminder`、`recallDedupe` 约束。
- 顺序：`emitHubRuntimeEvent` 同步触发 `selfCheck`，其 `agent.inject` 走 `queueMicrotask` 先入队；随后 `nudge()` 的 `svc.prompt` 也走微任务后入队。测试断言回调顺序为 `['inject', 'prompt']`。
- `recallOnTurnEnd` 自 v2.6.1 起默认 `true`（每轮回答结束后自动自检；可在设置里显式关闭）；关闭 auto-handoff 时 `before-handoff` 不触发（压缩时点自检照旧）；手动 `handoff_now` 不触发该钩子（只在自动交接阈值路径上）。
- 版本：root、core、8 子包与 tgz 全部升到 2.0.1；新增 `test/runtime-settings.test.js` 最后一条 v2.0.1 用例；设置页 `recallEnabled` 文案改为「上下文压缩或自动交接前自动检查」。

## v2.0.2 补丁：autoSummarize 接到 before-handoff + 英文文案补齐

- 审计发现上游 `autoSummarize` 只在 `agent/disposed` 触发；长驻桌面会话几乎不发生（本机 audit.jsonl 69 条注入、0 条 consolidation），历史只在退出时尝试且 aborted。v2.0.2 让 auto-memory 也监听 `before-handoff`：vendor `index.ts` 收 `config.onBeforeHandoff` 回调（包装层在整包/独立安装都传入基于共享运行时的 `onHubRuntimeEvent` 注册器）；`consolidate.ts` 把原 `agent/disposed` 体抽为 `runForAgent(agent)`，handle 暴露 `consolidateNow`，原挂点改为 `ctx.on('agent/disposed', ({ agent }) => { runForAgent(agent) })` 保留兜底。触发时 `consolidateNow` 用 `ctx.get('agents')?.get(session.id)` 取仍存活的 agent（要求 `agent.options !== undefined`），capture 取出后不从 agent/disposed 重跑。`autoSummarize=false` 时 `runForAgent` 直接返回（不取 capture）。
- 整包 `index.js` 给 auto-memory 也传 `hubRuntime`；auto-memory 包装层嵌/独立两种路径都附加 `onBeforeHandoff`。独立安装时 auto-memory 与 auto-handoff 的 runtime 以记忆根为键，需配同一 `memoryDir`（都空即同默认根）。
- 英文 UI 同步 2.0.1：`tools/client-hub-tail.js` 的 `prefsRecallEnabled` / `aboutLocalBody`（en）改成 `context compaction or before automatic handoff` / `pre-compaction and pre-handoff`；中文已在 2.0.1 更新。重建 client.js 519,121 B；auto-memory-host 253,349 B。
- 测试：`test/stubs/dsh-llm` 的 `BlockAssembler` 补齐 `push`（text 块）、`blocks()`、`finish={kind:'stop'}`；`runtime-settings.test.js` 新增 v2.0.2 用例验证 before-handoff 触发 autoSummarize、审计 completed/written>=1、只跑一次。`check-vendor-patches.mjs` 新增 vendor index/consolidate 与 host 锚点。

## v2.1.0 补丁：设置单源（P0-1）/ 配置源统一（P0-3）/ 手动整理（P0-2）

- **core/hub-settings.js**：`HUB_SETTING_FIELDS` 增 `handoffEnabled` / `handoffThresholdRatio`（number, 0.01–1）/ `handoffThresholdTokens` / `handoffCooldownMs`（共 30 项）；`autoSummarize` 默认改 false。`createHubSettings` 新增 `snapshot()` / `sources()` / `defaults()` / `reload()`；`update` 只写 patch 的 key 并返回完整快照。来源：`override`（旁车文件）/ `profile`（contributor 默认，独立子包或兼容 API）/ `default`（内置默认）。`migrateHubSettings(file,{legacyDefaults,handoffFile})` 固定 id `v2.1.0-settings-source-unification` 幂等执行：清掉等于旧默认基线的 hub 覆盖（整表保存残留）、保留真正自定义值、把旧 handoff.json 与旧 profile 显式可调项并入 hub 覆盖；先备份 `hub-settings.json.pre-2.1.0.bak` / `handoff.json.pre-2.1.0.bak`，旧 handoff.json 改名 `.migrated`，报告写 `hub-settings.migrations.json`。
- **core/runtime.js**：`acquireHubRuntime` 新增 `migration` 选项（每次调用幂等尝试，已迁移直接跳过；迁移成功且已有条目时 reload 句柄）；runtime 增内存级 `activity` 与 `recordHubRuntimeActivity(runtime, kind, detail)`（供 status 诊断，不写盘）。
- **根 index.js**：`Config` 只保留锚点（memoryDir、notes.rootDir、旧 rootDir、recall.memoryDir/notesDir、backup.*、modules.*）；旧运行时可调项保留为**可选无默认**字段，只进 `legacyProfileRuntimeDefaults(config)` 交给迁移，运行时不再读它们。整包以 `defaults: {} + authoritativeDefaults: true` 创建共享运行时，因此面板默认为内置默认而非 profile。settings GET 返回 `values/overrides/defaults/sources/fields`；POST 返回更新后的四组；新增只读 `GET /api/memory-hub/status`（模块 enabled/loaded/error、设置来源统计与迁移摘要、activity、handoff/recall/maintenance 摘要与最近一次整理审计）；模块挂载状态逐项记录。
- **子包封装**：auto-memory / recall-check / auto-handoff 的 package index 在整包路径直接传 `hubSettings + hubRuntime`，独立安装时用 core/runtime 并把自己的旧可调 Config（可选无默认）作为 defaults；auto-handoff host 不再读写 handoff.json，改读 hub settings 的 handoff* 字段；`/api/memory-hub/handoff` config API 保留旧字段名映射并返回 sources/overrides。
- **vendor auto-memory**：撤掉 `before-handoff` 自动整理（index.ts 删除 `onBeforeHandoff`），新增 `memory_consolidate` 工具（需 autoSummarize=true，调用 `consolidation.consolidateNow(agent,'manual')` 并等待结果）；`runForAgent` 返回 `Promise<ConsolidationResult | undefined>`，审计 `ConsolidationRun` 增可选 `trigger: manual|disposed`；`memory-api config.get` 的 sources 改用 hub `sources()`。
- **client.js**：HubPrefsPanel 基线 diff、来源徽标、逐字段恢复；交接页改用 HubPrefsPanel（PREF_GROUPS.handoff）；设置页底部新增 StatusCard（读取 /api/memory-hub/status）。
- **热升级旧句柄（真机发现）**：`acquireHubRuntime` 发现注册表里的旧 v2.0.2 hub-settings 句柄（缺 `snapshot/sources/reload` 或缺少新字段读取能力）时，用新 core 重建句柄并清空旧 contributor 默认值、标记 `entry.upgradedLegacyHandle = true`；磁盘覆盖值保留。否则 DSH 在同进程热升级整包后新 `/settings`、`/status` 会 500，`autoSummarize` 回读旧默认 true、旧句柄里也没有 handoff* 字段。新增回归测试模拟旧句柄；真机 remove+install+applied 后在线只读与可回滚写验证通过。
- **测试**：新增 `test/settings-unification.test.js`（core 迁移、幂等/备份、GET/POST只写改动key、单字段恢复、整包启动迁移、status）；既有 auto-handoff / runtime-settings 受影响断言改写为 v2.1.0（交接设置写 hub-settings、autoSummarize 默认关、before-handoff 不再调 LLM、手动整理工具、status）。`check-vendor-patches.mjs` 锚点同步。

## v2.2.0 收尾优化

- **运行层按需加载**：根 index.js 不再静态 import 8 个子包；apply 改为 async，按 modules.* 只对启用的模块动态 import() 并并行加载（关闭的模块实现完全不进入内存）；设置/状态路由在 await 之前同步 mountSync 注册。status 增加 moduleLoading: 'dynamic-per-enabled' 与各模块 loadMs。vault 的 resolveUserDataDir 也随动态 import 延迟。Cordis Fiber 原生等待 apply 返回的 Promise。
- **client 压缩**：build-client.mjs 末尾用 vendor/dsh-auto-memory/node_modules/rolldown 对生成 client.js 做生产压缩（format iife, minify true, treeshake false）；529,793 → 346,687 B。check-vendor-patches 的 client 源码结构锚点改查 tools/client-hub-tail.js，client.js 只校验 __ModuleLoader__ 外壳；client.test.js 源码结构断言改读可读 tail，行为断言执行真实压缩产物并守门 <400KB。
- **vendor 测试基础设施与真实修复**：新增 vitest.config.ts + tests/setup-hub-settings.ts（每个用例挂真实 createHubSettings）；src/hub-settings.ts 空类型桩改为从 packages/core/lib/hub-settings.js 重导出真实 schema（仅测试/类型期，生产仍 external）；重写废弃的 tests/settings.spec.ts 为 hub-settings 契约测试；更新 registerMemoryApi（去掉旧 settings 兼容参数）、worktree（worktrees 位置）调用与本地化英文报错断言。真实修复：vendor src/index.ts 改为命名导出 name/inject/Config/apply 去掉 default（修 Cordis ctx.plugin 丢 inject）；memory_consolidate 注册加 when: ({ agent }) => sessionMode(agent.session) !== 'off'（off 模式不再下发）。结果 vendor vitest 298/298（29 文件），自有 120/120。
- **profile 清理**：本机 cordis.patch.yml 的 memory-hub 块删除已废弃 handoff.{thresholdRatio,thresholdTokens}（备份 src-backups/memory-hub-v2.1.0-pre/live/cordis.patch.before-v2.2.0-cleanup.yml）；保留 notes.rootDir / backup.dir 路径锚点。注意：本机 hub-settings 在 14:46（早于 15:02 profile 清理，非本轮测试/脚本写入）被外部/界面操作从 3 个覆盖改成只剩 {backupDailyDays:3}（vault 快照 20261218T064617432Z-change 等可见）；未擅自回滚。当前 handoffThresholdRatio 用默认 0.5（实际值不变）、backupHourlyHours 用默认 24（原 6，可在设置页重设）。（该段为 v2.2.0 当时状态；v2.2.1 已把 6/3 定为内置默认并清空本机覆盖，见下节。）
- **有意不做**：client 仍单 dsh.client 立即加载（DSH 单包单入口；本轮用运行时按需加载 + 压缩收尾，如需按 tab 拆包后续用包内 require.async chunk）；modules.* 默认仍全开（不破坏既有用户，精简需显式关闭）；真实模型/真实交接阈值的消耗性端到端未跑（fake LLM 单测覆盖）。

## v2.2.1 默认值调整

- **内置默认**：`packages/core/lib/hub-settings.js` 的 `HUB_SETTING_FIELDS.backupHourlyHours.default` 24→6、`backupDailyDays.default` 7→3（`backupIntervalMinutes` 仍为 30，其余 28 个字段默认值不变）。`HUB_SETTING_DEFAULTS_V202`（v2.1.0 一次性迁移用的 v2.0.2 旧基线快照）保持 24/7 不变。`packages/vault/lib/vault-host.js` 的 `snapshotsToPrune` 缺省时间窗同步为 6h/3d（与 schema 默认一致）。
- **热升级刷新默认基线**：`packages/core/lib/runtime.js` 在运行时条目上记录创建时的 `staticDefaultsFingerprint`；`acquireHubRuntime` 发现旧条目没有该指纹或指纹与当前 `hubSettingsDefaults()` 不一致时，用当前模块的 `createHubSettings` 重建句柄（磁盘覆盖值保留、contributor 默认值重配），标记 `rebuiltForDefaults = true`。修复从 2.2.0 同进程热升级时旧句柄闭包里的 `staticDefaults` 不更新、GET/UI 的 defaults 仍是 24/7 的问题；指纹一致时仍复用同一句柄。
- **本机状态**：升级 2.2.1 后清空之前的 3 个覆盖（`backupIntervalMinutes:30, backupHourlyHours:6, backupDailyDays:3`）→ 磁盘 `hub-settings.json` = `{}`、30 项来源全为 `default`、生效值仍为 30/6/3。上一节与 CHANGELOG 2.2.0 中「本机只有 backupDailyDays:3 覆盖 / backupHourlyHours 默认 24」的描述已被本节取代。
- **测试**：自有 121/121（runtime-settings 备份窗口断言改 30/6/3；settings-unification 新增 v2.2.1 热升级默认基线刷新用例）；vendor 298/298；`check-vendor-patches` 全过。

## v2.3.0 用户 skill 层纳入保险库 core

- **背景**：2026-12-18 事故找回用户自建 skill 后，skill 落在 `$DSH_HOME/skills`；v2.2.x 的保险库 core 只有 memory/notes/instructions，`backup.full=false` 下 skills 不在备份里，`full=true` 也只被 `home-extra` 顺带扫到。
- **实现**：`packages/vault/lib/vault-host.js` 的 `createVault` 新增 core 数据集 `{ id:'skills', kind:'dir', root: join(dshHome,'skills') }`（`dshHome` 非空时恒存在，空目录无文件），`coveredTop` 加 `skills` 避免 full=true 时 `home-extra` 重复；`skillsDir` 加入 `status()` 与返回对象，`applyVault` 对 skills 递归 `watch`（变化触发 change 快照）；自动恢复在 skills 目录缺失/为空时随 core 恢复、已有不覆盖；手动恢复 core 默认范围含 skills，`scope='all'` 语义不变。
- **测试**：`test/vault.test.js` 新增 v2.3.0 用例；自动恢复、full=true 全覆盖、默认 core 用例补 skills 断言。自有 **122/122**（原 121）；vendor 298/298；`check-vendor-patches` 全过。
- **版本**：根 `package.json` 与 9 个子包 `2.2.1→2.3.0`（子包对 core 依赖同步）；git tag `v2.3.0`；10 个 `*-2.3.0.tgz` 输出到 `projects/dsh-upgrade-0.3.0/packages/`。

## v2.4.0 注入确定性与热升级自检

- **注入**：`vendor/dsh-auto-memory/src/prompt.ts` 超预算分支删掉 query 相关性重排（原 `descriptionCoverage` 打分 + keywords 映射），改为确定性顺序：header/小节行 + pinned 行（`📌`）score=2 先装填，其余 score=0 保持原始索引行序；project/user 两层 60% 保底配额与回流逻辑保留，末尾 `…(index truncated at N bytes — call memory_list to see all)` 保留。构建：`vendor/dsh-auto-memory` 下 `npm run build`（tsdown），将生成的 `lib/index.js` 中 `./hub-settings.js`→`dsh-memory-hub-core/hub-settings`、`./recall-usage.js`→`dsh-memory-hub-core/recall-usage` 后写入 `packages/auto-memory/lib/auto-memory-host.js`。`tests/v13.spec.ts`、`evals/regression/index-budget.spec.ts` 的旧 query 保留断言改为「query 不改变注入文本/存活集合」；`descriptionCoverage` 函数本体仍在 matching.ts（其它测试覆盖），不再用于注入裁剪。
- **索引短指针化（v2.14.0）**：`vendor/dsh-auto-memory/src/store.ts` 的 `renderIndexBody()` 对非置顶条目只写短指针（`shortDigest()`：有 keywords 取前 3 个、总长 ≤40，否则返回空串——行尾只留标题、不带摘要）；置顶条目仍写完整 `description`。排序不变（pinned 优先 → `memoryScore` 重要度×新近度 → name）。`MEMORY.md` 字节随之下降（本机 16011 B → 7472 B），`indexByteBudget(maxBytes)` 与 `memory_write` 的 `indexLevel`、面板用量、工作区 `tools\memory-lint.mjs` 的字节口径一致。完整描述仍由 `memory_list` / `memory_read` 返回。改源后必须跑 `node tools/build-client.mjs` 重建 host（直接改 `packages/auto-memory/lib` 产物会被覆盖）。
- **写入自动查重合并（v2.15.0）**：`vendor/dsh-auto-memory/src/tools.ts` 的 `memory_write` 在 `store.write` 前扫描 `store.listAll(cwd)` 可读层，排除同名同 scope、disabled、superseded、procedure、事件记忆；用 `max(descriptionSimilarity, nameCoverage) ≥ MATCH.DESCRIPTION_SIMILARITY(0.7)` 判定重复，命中最高分则并入该条目（正文追加 `## 自动合并（自「标题」）`、关键词并集 ≤5、标题/描述/类型/pinned/validUntil 保留原条目）；合并后正文超 `bodyChars` 退回新建。返回 `operation:"merged"` + `mergedInto{name,scope,score}`；参数 `autoMerge:false` 保留两条独立记忆；`similar`（0.45 起提示）在未合并时照旧返回。
- **自动写入侧改并入（v2.16.0）**：`packages/recall-check/lib/recall-check-host.js` 的 `writeAutoEntries` 在 `findSemanticDuplicate` 命中时不再 `skipped` 跳过，而是读 `_user/<target>.md` 的 frontmatter（description/type）与正文，拼 `## 自动合并（自「标题」）` 后经宿主 `memory_write` 同名更新（工具侧同名更新不触发自动合并，且重建索引）；`useMemoryTool` 要求 `agent.session` 存在；合并后正文超 2000 字或目标不可读退回 `memory-semantic-dup*` 跳过；写入成功把新条目 push 进 `existingMemoryTexts` 供同轮后续查重；`written` debug 记录新增 `merged` 数组。
- **调试日志开关（v2.17.0）**：`hub-settings.js` 新增 `autoWriteDebugEnabled`（boolean，默认 true，recall 区字段）；`recall-check-host.js` 的 `autoWriteDebug` 在开关关闭时直接返回、不写 `_user/auto-write-debug.log`；256KB 自动清空逻辑保留（开启时仍有效）。
- **status**：`index.js` 在 `/api/memory-hub/status` 返回 `installedVersion`（实时 `readOwnVersion(import.meta.url)`）、`restartRequired`（与运行中 `pluginVersion` 不等）和 `reloadHint`；解决「磁盘已新版但进程仍旧版」的不可见问题。
- **测试**：自有 122/122；vendor 298/298；`check-vendor-patches` 全过。版本 2.3.0→2.4.0（root + 9 子包，依赖同步）；tag `v2.4.0`；10 个 `*-2.4.0.tgz`。

## v2.5.0 统一知识检索 `knowledge_search` 与笔记 frontmatter `triggers` 自动索引

- **core**：新增 `packages/core/lib/knowledge.js`（零依赖，`package.json` exports `./knowledge`，`core/index.js` 再导出）：`tokenize`（中文二元组、英文/标识符小写词并拆 camelCase/snake_case）、`searchKnowledge(docs, query, {limit, kinds})`（BM25：k1=1.2,b=0.6；字段权重 title×3 / triggers×4 / tags×2 / summary×2 / body×1；精确别名 +12、别名互为子串 +5、标题 +3、摘要 +1.5）、`makeSnippet`。没有词项命中的文档不返回；结果不带整篇 body，带 `score`、`snippet`、`readWith` 与原始元数据。
- **notes 取数层**：新增 `packages/notes/lib/knowledge-host.js`：`readMemoryDocs`（`_user` 与 `--*` 项目目录，跳过 `MEMORY.md`、disabled/superseded/过期记忆）、`readSkillDocs`（每个 `SKILL.md` 一个 `skill`；目录内 `.md/.txt/.mdx` 参考文档各一个 `skill_reference`，单文件上限 512 KiB、最多 400 个）、`collectKnowledgeDocs({notes, memoryRoot, skillsRoot})`。
- **notes 工具/路由**：`note-host.js` 的 `parseNote`/`serializeNote`/`createNote`/`updateNote` 读写 `triggers`（frontmatter 内联或块列表；含 `,[]` 时序列化为块列表），`noteRevision` 纳入 triggers；`note_write` 新增可选 `triggers` 参数，`note_read`/`note_list`/`action=list` 返回 triggers（`note_search` 的 haystack 也含 triggers/tags）。新增 `GET /api/dsh-note?action=index` 返回 `{ok, root, total, missing, rows}` 自动索引。`buildTools` 新增 `knowledge_search`（kind 过滤、limit 8/最大 30、渲染带读取提示）。
- **notes 归档目录（v2.13.0）**：`note_write` 新增可选 `folder`；`normalizeFolder()` 校验（最多两级、禁 `..`/绝对路径/路径破坏字符、单段≤24 字），`createNote()` 对合法 folder 用 `mkdir({recursive})` 按需建目录（仍在 `vaultPath` 的根内与符号链接检查之下），笔记 id 变为 `folder/slug`。`recall-check` 的 `noteFolderFor()` 把正文（前 4000 字）并入判定，`suggestFolderName()` 把模型建议清洗成一级目录名并优先复用，`createdFolders` 保证一轮最多新建一个。
- **接线**：`index.js` 整包把 `memoryDir: runtime.memoryRootDir` 与 `hubRuntime` 传给 notes 模块；`packages/notes/index.js` 的 Config 增加可选 `skillsDir`，并透传 `memoryDir`/`skillsDir`/`hubRuntime`（host 默认 `resolveDshHome()/skills`；`memoryRoot` 由 `core/runtime` 的 `resolveMemoryRoot` 解析）。`defineTool` 与 `withVault` 包装器透传 `(args, exec)`。独立安装 notes 包同样可用。
- **权限口径**：`readMemoryDocs` 的 project 层按目录内 `.auto-memory-project.json` 的 `cwd` 与当前会话 `exec.agent.session.header.cwd` 匹配（无 cwd 不含 project 层），`enableUserScope=false` 剔除 user 层；与 `memory_search` 的跨项目隔离一致。
- **本机数据迁移**：19 篇笔记补 frontmatter triggers（来自旧 note-index 表 19 行，按「、」拆子词，每篇 1~5 个）；`note-index` 记忆改为自动索引用法指针（`note-index` 无手维护表时 lint 要求每篇笔记有 triggers，缺则 error）；`content-routing-scheme`/`memory-maintenance-protocol` 同步改写。备份 `src-backups/memory-hub-2.5.0-data`。
- **测试**：自有 129/129（新增 `test/knowledge.test.js` 7 条）；vendor 298/298；`check-vendor-patches` 全过。版本 2.4.0→2.5.0（root + 9 子包 + core 依赖）；tag `v2.5.0`；10 个 `*-2.5.0.tgz`。

## v2.6.0 `memory_write` 写入查重提示（不阻塞）

- **vendor `src/tools.ts`**：`memory_write` 写入成功后对 `store.listAll(cwd)` 可见范围内其它记忆（排除同名同 scope、disabled、superseded）用 `nameCoverage`/`descriptionSimilarity` 取大值，≥0.45 取前 3 条，返回 `similar: [{name, scope, score}]`（0.01 精度）；输出 schema 增加可选 `similar`（`additionalProperties:false`）；渲染追加「可能重复（仅提示，不阻塞）：…；可 memory_read 对照后合并或改名」。写入/索引/不发报错照常。复用 `src/matching.ts` 既有实现，无新依赖。
- **测试/构建**：新增 `vendor/dsh-auto-memory/tests/write-similar.spec.ts`（相近→提示；同名更新不提示自己；无关不提示）；vendor 299/299、自有 129/129、补丁锚点全过；`node tools/build-client.mjs` 重新生成 vendor lib 与 `packages/auto-memory/lib/auto-memory-host.js`（255,434 B），`client.js` 未变。
- **评分/停止**：v2.5.0→v2.6.0 总分 78.45→79.55（Δ+1.10），准确性 8.5→8.5、成本 7.0→7.0、架构 7.5→8.0、便利 8.5→9.0，其余持平；W=2（中修），ROI 0.55 分/点；G1–G7 全过 → publishable=true、meaningful=false → 「收尾性提升，停止继续改造」。详见 `REVIEW-20261218-v2.6.0.md`。
- **版本/发布**：2.5.0→2.6.0（root + 9 子包 + core 依赖同步）；tag `v2.6.0`；10 个 `*-2.6.0.tgz`。

## v2.7.0「结束即可见」自检提示（turn/end 送达修复）

- **问题**：v2.6.1 起 `turn/end` 自检默认跑，但提醒走 `agent.inject()` → `agent/inbox/spliced` 的 next-step 队列；会话就地结束不再有下一个 step 时，提醒既不进模型上下文、界面也不显示（排查见 `logs/upgrade-fix-20261217/RECALL-CHECK-DELIVERY-20261218.md`）。
- **宿主（`packages/recall-check/lib/recall-check-host.js`）**：`selfCheck` 在 `turn/end` 且有新候选（`fresh.length > 0`）时，把 `{id, sessionId, createdAt, reason, missing, fresh, tokens[≤8]}` 记入进程内存的 `pendingNotices`（每会话只留最新一条，10 分钟 TTL，最多 50 条）；`compaction`/`handoff` 时点不记。新增两条只读/消费路由（仅 `isLoopbackRequest`）：`GET/POST /api/memory-hub/recall-notice`（GET 列出待展示提示；POST 仅 `application/json` 的 `{action:'consume', id}` 幂等消费）与 `GET /api/memory-hub/recall-notice/report?sessionId=…`（校验 `sessionId` 白名单字符，读 `reportDir()/<sessionId>.md` 返回正文）。不写会话日志、不启动新 step、不新增设置/依赖/LLM 调用；next-step 注入语义不变（`recallInjectReminder` 只控制注入，不控制界面提示）。
- **客户端（`tools/client-hub-tail.js` → 重建 `client.js`）**：`startAutoHandoffWatch` 既有的 2 秒轮询里先顺带 `GET /api/memory-hub/recall-notice`，把结果写入模块级 `recallNoticeStore`（无新定时器）；在 `conversation.input.overlay` 槽位注册 `memory-hub-recall-notice`（`order: 8`、`locale: HUB_NS`）的 `RecallNoticeOverlay`：只匹配当前 `sessionId`、同一页面生命周期不重复展示；用 DSH 官方 `@deepseek-ai/dsh-client-ui-primitives/client` 的 `Toast`（`holdMs: 8000`、probe `[data-composer-card]` 作 anchor）显示计数文案与「查看报告」动作，展示即 POST consume；「查看报告」取回正文后用官方 `Modal` 以 `<pre class="mh-doc">` 展示（加载中/失败有文案）。中英文案新增 `recallToastText/recallToastView/recallReportTitle/recallReportLoading/recallReportFailed/recallReportClose`。
- **测试**：`test/runtime-settings.test.js` 新增 v2.7.0 用例（turn/end 生成提示、`recallInjectReminder=false` 仍提示但不注入、报告正文可读、非法 `sessionId` 400、不存在 404、非 loopback / cross-site 403、非 JSON 415、consume 幂等、compaction 不提示、后续 turn/end 新提示）；`test/client.test.js` 轮询用例更新为 3 次 fetch（先 recall-notice，再 handoff 取/消费），新增槽位/文案/压缩产物断言。自有 132/132。
- **版本/发布**：2.6.2→2.7.0（root + 9 子包 + core 依赖同步）；tag `v2.7.0`；10 个 `*-2.7.0.tgz`。

## v2.8.0 自检「零候选也做结论复盘」提醒（turn/end 不再静默）

- **问题（用户指正）**：候选抽取仍只用反引号内技术断言词（`extractCandidates` 的 `TOKEN_PATTERNS`）；v2.6.2 只是把「词面覆盖≠价值判断」写进提醒/报告，v2.7.0 只是把「有候选时」的提醒送到界面；`selfCheck` 在 `missing.length===0` 或 `fresh.length===0` 时直接 return——所以一轮只有决策/方法/边界/教训/验证数据、没有技术断言词时，连结论复盘清单都不会发。
- **实现（`packages/recall-check/lib/recall-check-host.js`，+82 行）**：新增 `turnTextCursor`（每会话上次 turn/end 处理到的助手正文条数）、`lastReminderTextCount`（已发候选提醒时覆盖到的正文条数）、`noteTurnText`、`queueInject`、`queueConclusionReview`、`CONCLUSION_REVIEW_ONLY_HEAD`。`selfCheck` 在 turn/end 的零候选/无新候选分支先调用 `queueConclusionReview`：只要本轮有新的助手正文（自上次 turn/end 后新增）且 `recallInjectReminder` 开着，就向前一步注入一条仅结论复盘提醒（`CONCLUSION_REVIEW_ONLY_HEAD + CONCLUSION_REVIEW_HINT + 跳过句`，213 字符/557 B）；有候选提醒时只发候选提醒、不叠加并记下正文条数。同一批正文不重复；空白轮次不发；`compaction`/`handoff` 不加发；`recallEnabled`/`recallOnTurnEnd`/`recallInjectReminder`/子代理/`off` 模式过滤沿用。零候选仍不写报告、不发界面提示（界面只对应新候选）；`recordHubRuntimeActivity` 的 `injected` 反映是否实际注入了任一种提醒，仅复盘时附 `reviewOnly:true`。不新增 LLM 调用/设置/依赖，候选抽取算法不变；`client.js` 未改（无需重建）。
- **测试**：`test/runtime-settings.test.js` 新增 v2.8.0 两条用例（纯决策/流程/约定文案零候选→注入结论复盘提醒且无报告/无界面提示、空白轮次不发、同一批正文不重复、compaction 不发、新正文再次发；有候选只发候选提醒不叠加、下一轮纯结论补发复盘提醒、`recallInjectReminder=false` 不注入）。自有 **134/134**、vendor 30 files/299 tests、补丁锚点全过、lint 0 error；`client.js` 未变。
- **版本/发布**：2.7.0→2.8.0（root + 9 子包 + core 依赖同步）；tag `v2.8.0`；10 个 `*-2.8.0.tgz`。

## v2.17.1 轮末提醒补约定执行自检与 skill 同步检查

- **问题**：`turn/end` 的 `CONCLUSION_REVIEW_HINT` 只问结论复盘，即使常驻记忆已写明「不要因改动幅度过大放弃」「全量一致含 skill 同步」，也不会主动核对本轮是否照做；`recall-check` 强断言0 反而给出已收尾的错觉。
- **实现（`packages/recall-check/lib/recall-check-host.js`）**：`CONCLUSION_REVIEW_HINT` 增加两条固定核对项——① 约定执行自检（未查源码/未量化就降级治本方案、只留待改记忆、授权后收窄范围、半截改动留到下轮）；② skill 同步检查（改动流程/工具参数/校验口径或发现 skill 过时时核对 `$DSH_HOME/skills/*/SKILL.md` 具体位置与改法）。零候选与有新候选两处提醒均复用，零额外模型调用与读盘；不改自动写入器写盘路径。
- **测试/升版**：工程新增 3 条断言、153/153；vendor 299/299；补丁锚点全过；新增 `tools/bump-version-safe.mjs` 以 JSON 解析安全升版；root + 9 子包与 core 依赖同步 2.17.1；主包 362679 B / SHA256 `73FAB34644AAD68DD2B68445F416E3E2AF98C96B49C0BECBF763097CE069F449`。
- **评分/停止**：SCORING v1.3 同尺，Δ总分 +0.15、Δ准确性 0、W=1、ROI 0.15、G7 全过 → publishable=true、meaningful=false，收尾性提升，按停止条款不再启动下一项功能候选。

## v2.18.0 轮末提醒升级为可核验收尾清单

- **问题（用户指正）**：v2.17.1 的提醒仍是「追问」而非可核验输出要求；实际执行中仍把 `recall-check` 强断言 0 当免检信号，漏记过程排障方法，且未在同轮核对 skill 目录。
- **实现（`packages/recall-check/lib/recall-check-host.js`）**：`CONCLUSION_REVIEW_HINT` 改为三项必须逐项给出可核验结果（结论为「无」也要写明）——① 结论复盘（特别检查过程中的排障方法与失败边界，不只记最终配置或结果）；② 约定执行自检；③ skill 同步检查（查过不存在或未改动也写明依据）；首句明写「强断言 0 或候选只是现场文件名，都不是免检信号」。`queueConclusionReview` 同步调用 `rememberNotice`，零候选复盘提醒也留一条界面提示。零额外模型调用、零读盘，不改自动写入器写盘路径。
- **测试/升版**：`test/runtime-settings.test.js` 新增 5 条断言（158/158）；vendor 299/299；root + 9 子包与 core 依赖同步 2.18.0。

## v2.19.0 自动交接尊重交接单的授权状态（D-001）

- **问题**：交接单「下一步第一个动作」写着「需用户授权」时，`handoff_now` 的注入文案仍无条件「读取后直接执行」，导致需授权的功能改造被自动越过（2026-12-27 S-022 事故，`logs/dsh-mechanism-issues.md` D-001）。
- **实现（`packages/auto-handoff/lib/auto-handoff-host.js`，+40 行）**：新增导出 `readNextActionAuth(content)`，只解析「下一步第一个动作」节（到下一个 `##` 为止）——显式 `auth: required` 或「需用户授权 / 需要用户确认」判 `required`；只出现 `auth: granted` 判 `granted`；两者同现按 `required`；该节缺失或无标记判 `unmarked`。注入文案分支：`granted` 保持「直接执行」；其余（`required`/`unmarked`）改为「先做准备与取证，涉及执行、改配置、改插件代码、删除或覆盖数据前须用户确认」。内置交接单模板与工作区 `template.md` 的「下一步第一个动作」节要求每个动作标明授权状态。
- **设计取舍**：未标注按保守口径（须确认）——宁可多问一次，不让需授权动作被自动越过；自然语言「用户已授权」不算显式 `granted`（没有 `auth: granted` 标记就不直行）。
- **测试/升版**：`test/auto-handoff.test.js` 新增 4 条（解析函数 5 种标记形态、三种注入文案分支）；工程 157/157；vendor 299/299；补丁锚点全过；root + 9 子包与 core 依赖同步 2.19.0。

## v2.19.1 闲置会话清理改走进程内删除（D-002）

- **问题**：`session_cleanup_delete` 以裸 `fetch` 调 `http://<authority>/manage-session/api/session-history-purge`，该路由要过 Web GUI 鉴权；插件进程没有浏览器 cookie，删除被 401 拦下（报错文案「会话管理接口无响应（HTTP 401）」正是该分支）。
- **实现（`packages/session-cleanup/lib/session-cleanup-host.js`，+45 行）**：新增 `hostDeletionProvider(ctx)` 取宿主 `sessionDeletionProvider`（dsh-manage-session 提供、version 1）；`purgeViaProvider` 逐条 `delete()` 并汇总失败；`purgeSessions` 优先 provider，缺失或 `available()===false` 才回退原 HTTP。路由与工具统一返回 `via: provider|http`；工具释放字节按实际删除的候选求和，不再依赖宿主返回。
- **设计取舍**：不伪造 dsh-auth cookie、不读凭据文件；provider 是宿主公开契约，删除仍走与面板同一条物理删除链路，且 provider 会拒绝活跃/排程会话。
- **测试/升版**：`test/session-cleanup.test.js` 新增 3 条（provider 优先且不发 HTTP、provider 拒绝如实报错、不可用时回退 HTTP）；工程 160/160；vendor 299/299；补丁锚点全过；`tools/pack-packages.mjs` 增加打包前版本一致性校验（根依赖/子包/ core 依赖）；root + 9 子包与 core 依赖同步 2.19.1。

## v2.20.0 闲置清理加全选 / 取消全选

- **问题**：清理候选多时（本机实测 28 个）只能逐个勾选，批量清理成本高。
- **实现（`tools/client-hub-tail.js`，清理面板）**：扫描与删除按钮之间加切换按钮——`allSelected` 按当前扫描出的候选求值（`cleanupItems.every`），有任何一条未勾选时显示「全选」（一次勾满），已全选时显示「取消全选」（清空）；重新扫描沿用原有 `setCleanupSelected({})` 重置。中英文各加 `cleanupSelectAll` / `cleanupClearSelection` 文案键。
- **构建/测试/升版**：`SKIP_VENDOR_BUILD=1 node tools/build-client.mjs` 重建压缩产物（538859 → 351132 B）；`test/client.test.js` 新增 1 条守门断言；工程 161/161、vendor 299/299、补丁锚点全过；root + 9 子包与 core 依赖同步 2.20.0。
