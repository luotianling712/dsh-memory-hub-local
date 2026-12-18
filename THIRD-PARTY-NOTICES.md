# 第三方作品与许可声明（THIRD-PARTY-NOTICES）

本插件包 **dsh-memory-hub-local**（中文名「记忆中枢」）整合并改写了以下第三方开源作品。
我们保留其版权声明与 MIT 许可声明，并在此明确说明借用范围。

## 1. dsh-auto-memory 1.13.0

- 作者：AskTheWay
- 许可：MIT License
- 项目地址：https://github.com/AskTheWay/dsh-auto-memory
- 本插件中的借用范围：
  - `packages/auto-memory/lib/auto-memory-host.js`（`dsh-memory-hub-auto-memory`）：基于其 `lib/index.js` 的记忆后端、`memory_*` 工具、`/api/auto-memory` 路由与旁车设置能力；
  - `client.js` 中的记忆页面、样式与接口封装（由 `tools/build-client.mjs` 从原前端 bundle 保留）；
  - 工具名、数据目录与数据结构沿用上游约定。

```
MIT License

Copyright (c) 2026 AskTheWay

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 2. @sivancola/dsh-note 0.2.0

- 作者：Sivan（GitHub：SivanCola）
- 许可：MIT License
- 项目地址：https://github.com/SivanCola/dsh-note
- 本插件中的借用范围：
  - `packages/notes/lib/note-host.js`（`dsh-memory-hub-notes`）：基于其笔记后端、`note_*` 工具与 `/api/dsh-note` 路由；
  - `client.js` 中的笔记页面、样式与接口封装，以及右侧栏标签、会话页脚动作、会话输入框插入、回答存为笔记、来源覆盖层等会话集成；
  - 笔记库目录、Markdown 结构与设置项沿用上游约定。

```
MIT License

Copyright (c) 2026 Sivan

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 3. dsh-agent-instructions-editor 0.2.6（设计参考）

- 作者：MaRi23333
- 许可：Apache-2.0 AND MIT（插件自有代码为 Apache-2.0，社区下拉框修复为 MIT）
- 项目地址：https://github.com/MaRi23333/dsh-agent-instructions-editor
- 本插件中的借用范围（未复制其代码，独立实现）：
  - `packages/instructions/lib/instructions-host.js`（`dsh-memory-hub-instructions`）的「指令文件预算显示、同组 trim 后 SHA-1 去重、项目根发现、保存乐观锁（mtime 冲突 409）、同进程写队列、原子写加固、POST content-type 守卫、已登记工作区切换」等设计参照了该插件与宿主 `@deepseek-ai/dsh-agent-instructions` 加载器的语义；
  - 该独立插件已于 2026-12-16 从 profile 停用并移除，其功能由记忆中枢「设置 → 会话指令记忆」承接；本插件保留了独立安装入口的致谢与许可说明。
- 该插件完整许可文本见其 npm 包内 `LICENSE`（Apache-2.0）与 `CHANGELOG.md`（0.2.6 条目，MIT 部分为社区下拉框修复）。

## 4. 本地新增内容（非上述第三方）

- `packages/recall-check/lib/recall-check-host.js`（`dsh-memory-hub-recall-check`）与 `packages/core/lib/extract.js`（`dsh-memory-hub-core`）：记忆完整性自检（源自本工作区自研的 `dsh-recall-check`）；
- `packages/auto-handoff/lib/auto-handoff-host.js`（`dsh-memory-hub-auto-handoff`）：自动会话交接（`handoff_now`、阈值触发与 `/api/memory-hub/handoff` 路由）；
- `packages/session-history/lib/session-history-host.js`（`dsh-memory-hub-session-history`）：会话历史检索（调用宿主 `ctx.sessionQuery` 的 `/api/memory-hub/sessions*` 路由与 `session_history_*` 工具）；
- `packages/session-cleanup/lib/session-cleanup-host.js`（`dsh-memory-hub-session-cleanup`）、`packages/vault/lib/*`（`dsh-memory-hub-vault`）、`packages/core/lib/*`（`dsh-memory-hub-core`）：闲置会话清理、数据保险库与共享运行时/设置/守卫/埋点；
- `packages/instructions/lib/instructions-host.js`（`dsh-memory-hub-instructions`）：会话指令记忆编辑（`/api/memory-hub/instructions` 读写 `dsh-agent-instructions` 候选文件），设计参考见上文第 3 节，实现为独立代码；
- `packages/auto-memory/lib/auto-memory-host.js` 中 `compaction/summary` 写记忆的监听已于 v0.3.4 移除（该处不再有本地新增代码）；
- `index.js`、8 个子包的 `index.js` 封装与 `cordis.patch.yml`、统一界面外壳（`client.js` 中「记忆中枢」外壳与会话/交接/设置/致谢页）、`tools/build-client.mjs`、`tools/client-hub-tail.js`、`tools/pack-packages.mjs`、`cordis.patch.yml`；
- 这些部分的许可与 `LICENSE` 一致（MIT）。

## 5. 运行时依赖

本包不复制 `@deepseek-ai/*` 的源码，仅通过 `peerDependencies` 使用宿主 DeepSeek Harness 提供的运行时服务（cordis、tools、llm 等）。
