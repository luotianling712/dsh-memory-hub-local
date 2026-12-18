# vendor/ — 上游源码树（固定版本，含本仓库补丁）

| 目录 | 上游仓库 | 版本 / 克隆 commit | 许可证 | 形态 |
|---|---|---|---|---|
| `dsh-auto-memory/` | https://github.com/AskTheWay/dsh-auto-memory | 1.13.0 @ `57ac233d7532ce664bfdd7a3137518c0656c6ae0` | MIT | TypeScript/TSX 源码 + `tsdown.config.ts`（与 npm `dsh-auto-memory@1.13.0` 同版本） |
| `dsh-note/` | https://github.com/SivanCola/dsh-note | 0.2.0 @ `b147a1ea2f34dce8be2e95fc5147a7bd1d9281e7` | MIT | 上游原始 JS（`index.js` + `client.js`，无构建步骤） |

本仓库的自有补丁**直接落在源码里**（不再只是对打包产物人工打补丁）：

- `dsh-auto-memory/src/`：hub-settings 接入（`store.ts` 的 `requireHubSettings` / `memoryLimits` / `memorySettingsOverrides`；`memory-api.ts` 的 `config.get`/`config.set`、`sources` 非覆盖=`default`；`index.ts` 的 `attachHubSettings`）；快照历史（`store.ts` / `tools.ts`）；中文工具描述与报错（`tools.ts` / `client/locales.ts`）；`memory_read` 的 snapshots；`config.get` 的 `AUTO_MEMORY_SETTING_KEYS` 8 字段；`recordRecallWrite` 埋点（`tools.ts`）。
- `dsh-auto-memory/src/client/`：`MemoryPage.tsx` 的 `renderHubPrefs`、`index.ts` 的 `memoryFace` 导出、`tabs` 恢复 `settings`/`settingsTitle`、中文/英文旧术语清理（`locales.ts` 等）、`budget.ts` 注释。
- `dsh-auto-memory/src/hub-settings.ts`、`src/recall-usage.ts`：**仅 TypeScript 类型桩**（tsdown external，不打包）；v2.0.0 起运行时由 `packages/core/lib/hub-settings.js`、`packages/core/lib/recall-usage.js`（`dsh-memory-hub-core/hub-settings`、`dsh-memory-hub-core/recall-usage`）提供。
- `dsh-note/client.js`：统一外壳需要的 12 处改动（`page.settings`、`showSettings` 设置按钮、`liveBridge`、`openNote`/`openMemoryHubPanel` 守卫、`apply(ctx, {unified})` 等）；CRLF 已转为 LF。`index.js` 未改。
- 历史补丁清单见根目录 `PATCHES.md`（v0.3.x–v0.5.0 的条目记录的是 bundle 时代的位置；v1.0.0 起补丁位置以本文件与源码为准）。`node tools/check-vendor-patches.mjs` 会同时检查 vendor 源与构建产物里的关键锚点。

## 构建（真 bundler，不再自切分）

前置：Node ≥ 22.19。`vendor/dsh-auto-memory/node_modules/` 与 `lib/` 被上游 `.gitignore` 忽略、**不提交**；首次或升级上游后在该目录 `npm ci`。

```sh
# 1) 从上游 TS/TSX 源码用 tsdown（rolldown）构建 host + client
cd vendor/dsh-auto-memory && npm run build

# 2) 组装统一 client.js，并把 host 产物同步到 packages/auto-memory/lib/
cd ../.. && node tools/build-client.mjs
```

`tools/build-client.mjs` 默认先执行 `vendor/dsh-auto-memory` 的 `npm run build`（`SKIP_VENDOR_BUILD=1` 可跳过），再从 `vendor/dsh-auto-memory/lib/client.js` 与 `vendor/dsh-note/client.js` 提取两份工厂体，接上 `tools/client-hub-tail.js`，写出根 `client.js`。

`packages/auto-memory/lib/auto-memory-host.js` 是 `vendor/dsh-auto-memory/lib/index.js` 的构建产物副本。`tools/build-client.mjs` 在写出 `client.js` 后会把该产物同步到 `packages/auto-memory/lib/auto-memory-host.js`，并把外部的 `./hub-settings.js`、`./recall-usage.js` 两条 import 改写成 `dsh-memory-hub-core/hub-settings`、`dsh-memory-hub-core/recall-usage`（v2.0.0 拆包），所以一条 `node tools/build-client.mjs` 即可同时重建两者。
