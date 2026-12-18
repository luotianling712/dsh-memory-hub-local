/**
 * dsh-memory-hub-local — 记忆、笔记、自检与自动交接的统一 Client 半。
 *
 * 本文件由 tools/build-client.mjs 从 vendor/ 下的上游源码重建：
 *   vendor/dsh-auto-memory（tsdown 从 TS/TSX 构建出的 client 工厂）
 *   vendor/dsh-note（上游原始 JS）
 * 外壳在 tools/client-hub-tail.js；不要手改生成物。
 */
window.__ModuleLoader__.load({
  id: 'dsh-memory-hub-local',
  factory(require) {
    function mountAutoMemory(require) {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react = require("react");
		let react_jsx_runtime = require("react/jsx-runtime");
		/** Derive a chain from one scope directory. Both sides must point to each other. */
		function buildMemoryHistory(records, name) {
			const byName = Map.groupBy(records, (record) => record.name);
			const anchor = byName.get(name);
			if (anchor === void 0) return {
				versions: [],
				issues: [{
					kind: "missing",
					name
				}]
			};
			if (anchor.length > 1) return {
				versions: [],
				issues: [{
					kind: "conflict",
					name
				}]
			};
			const anchorRecord = anchor[0];
			const previousLinks = Map.groupBy(records.filter((record) => record.supersededBy), (record) => record.supersededBy);
			const nextLinks = Map.groupBy(records.filter((record) => record.supersedes), (record) => record.supersedes);
			const issues = [];
			const seen = /* @__PURE__ */ new Set([name]);
			function neighbors(record, direction) {
				const pointer = direction === "next" ? record.supersededBy : record.supersedes;
				const claims = (direction === "next" ? nextLinks : previousLinks).get(record.name) ?? [];
				return [.../* @__PURE__ */ new Set([...claims.map((claim) => claim.name), ...pointer ? [pointer] : []])];
			}
			function walk(direction) {
				const traversed = [];
				let current = anchorRecord;
				while (true) {
					const related = neighbors(current, direction);
					const next = related[0];
					if (next === void 0) {
						if (direction === "next" && current.status === "superseded") issues.push({
							kind: "unconfirmed",
							name: current.name
						});
						break;
					}
					function stop(kind, recordName = current.name, refs = related) {
						issues.push({
							kind,
							name: recordName,
							related: refs.slice(0, 4)
						});
					}
					const versions = byName.get(next);
					if (related.length > 1 || (versions?.length ?? 0) > 1) {
						stop("conflict");
						break;
					}
					if (versions === void 0) {
						stop("missing");
						break;
					}
					if (seen.has(next)) {
						stop("cycle");
						break;
					}
					const neighbor = versions[0];
					const opposite = neighbors(neighbor, direction === "next" ? "previous" : "next");
					if (opposite.length > 1) {
						stop("conflict", neighbor.name, opposite);
						break;
					}
					const [before, after] = direction === "next" ? [current, neighbor] : [neighbor, current];
					if (before.status !== "superseded" || before.supersededBy !== after.name || after.supersedes !== before.name) {
						stop("unconfirmed");
						break;
					}
					if (seen.size >= 12) {
						stop("limit");
						break;
					}
					seen.add(next);
					traversed.push(neighbor);
					current = neighbor;
				}
				return traversed;
			}
			const versions = [
				...walk("previous").reverse(),
				anchorRecord,
				...walk("next")
			];
			const latest = issues.length === 0 && versions.length > 1 ? versions.at(-1).name : void 0;
			return {
				versions,
				issues,
				...latest === void 0 ? {} : { latest }
			};
		}
		function isMemoryTimestamp(value) {
			return typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= 864e13;
		}
		/** Accept an ISO timestamp with a known offset. Date.parse alone normalizes some invalid dates. */
		function parseMemoryInstant(value) {
			if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:[0-5]\d)$/.test(value) || value.endsWith("-00:00")) return void 0;
			const day = value.slice(0, 10);
			const midnight = /* @__PURE__ */ new Date(day + "T00:00:00Z");
			if (Number.isNaN(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== day) return void 0;
			const instant = Date.parse(value);
			return isMemoryTimestamp(instant) ? instant : void 0;
		}
		/** Resolve from explicit validity metadata only. An unknown successor blocks claims about the prior interval. */
		function resolveMemoryAt(history, at, now = Date.now()) {
			if (!isMemoryTimestamp(at) || at > now) return { state: "invalid-time" };
			if (history.issues.length > 0 || history.versions.length === 0) return { state: "incomplete-history" };
			let previous = 0;
			let selected = -1;
			for (const [index, version] of history.versions.entries()) {
				const from = version.validFrom;
				if (from === void 0) continue;
				if (!isMemoryTimestamp(from) || from <= previous || version.validUntil !== void 0 && (!isMemoryTimestamp(version.validUntil) || version.validUntil <= from)) return { state: "conflicting-dates" };
				previous = from;
				if (from <= at) selected = index;
			}
			if (selected === -1) return { state: history.versions[0].validFrom === void 0 ? "unconfirmed-time" : "outside-interval" };
			const version = history.versions[selected];
			const next = history.versions[selected + 1];
			if (next !== void 0 && next.validFrom === void 0) return { state: "unconfirmed-time" };
			const until = Math.min(version.validUntil ?? Infinity, next?.validFrom ?? Infinity);
			if (until <= at) return { state: "outside-interval" };
			if (version.status === "disputed") return { state: "disputed" };
			return {
				state: "available",
				version,
				from: version.validFrom,
				...Number.isFinite(until) ? { until } : {}
			};
		}
		// src/client/panel-model.tsx
		const memoryTypes = {
			user: "kindUser",
			feedback: "kindFeedback",
			project: "kindProject",
			reference: "kindReference"
		};
		const memoryStatuses = {
			candidate: "statusCandidate",
			verified: "statusVerified",
			disputed: "statusDisputed",
			superseded: "statusSuperseded",
			expired: "expiredBadge",
			disabled: "mutedShort",
			stale: "staleShort",
			active: "activeState"
		};
		function memoryTypeLabel(type, t) {
			const label = Object.hasOwn(memoryTypes, type) ? memoryTypes[type] : void 0;
			return label === void 0 ? type : t(label);
		}
		function memoryStatus(memory) {
			if (memory.status === "disputed" || memory.status === "superseded") return memory.status;
			if (memory.disabled) return "disabled";
			if (memory.expired) return "expired";
			if (memory.stale) return "stale";
			if (memory.status === "candidate" || memory.status === "verified") return memory.status;
			return "active";
		}
		function matchesStatus(memory, status) {
			if (status === "disabled" || status === "expired" || status === "stale") return memory[status];
			return status === "all" || memory.status === status || memoryStatus(memory) === status;
		}
		function MemoryStatus({ memory, t, includeTrust }) {
			const primary = memoryStatus(memory);
			const trust = memory.status === "candidate" || memory.status === "verified" ? memory.status : null;
			return (includeTrust && trust !== null && trust !== primary ? [primary, trust] : [primary]).map((state) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
				className: "dam-state",
				"data-state": state,
				children: t(memoryStatuses[state])
			}, state));
		}
		/** 标识由作用域目录与文件名共同决定，避免同名记录串到另一个工作区。 */
		function entryKey(group, name) {
			return encodeURIComponent(JSON.stringify([group.key, name]));
		}
		function entryTitle(memory) {
			return memory.title?.trim() || memory.name;
		}
		function formatBytes(bytes) {
			return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
		}
		function workspaceName(cwd) {
			return cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? cwd;
		}
		function groupName(group, cwd, t) {
			if (group.scope === "user") return t("userScopeShort");
			if (group.current && cwd) return workspaceName(cwd);
			const label = group.slug.replace(/~p2~[a-f0-9]{64}--$/i, "--").replace(/^--|--$/g, "");
			const short = label.length > 40 ? `…${label.slice(-39)}` : label;
			return group.legacy ? t("legacyProjectName", { name: short }) : short;
		}
		function formatDate(ms) {
			return new Intl.DateTimeFormat(void 0, {
				dateStyle: "medium",
				timeStyle: "short"
			}).format(ms);
		}
		function localDateTimeValue(ms) {
			if (ms === void 0) return "";
			const wallTime = /* @__PURE__ */ new Date(ms - new Date(ms).getTimezoneOffset() * 6e4);
			return Number.isNaN(wallTime.getTime()) ? "" : wallTime.toISOString().slice(0, -1);
		}
		function parseLocalDateTime(value) {
			const wallTime = parseMemoryInstant(value + "Z");
			if (wallTime === void 0) return void 0;
			const selected = new Date(value).getTime();
			const day = 864e5;
			const matching = [...new Set([
				selected - day,
				selected,
				selected + day
			].map((time) => wallTime + new Date(time).getTimezoneOffset() * 6e4))].filter((time) => time - new Date(time).getTimezoneOffset() * 6e4 === wallTime);
			return matching.length === 1 && matching[0] === selected ? selected : void 0;
		}
		const icons = {
			search: ["M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z", "m21 21-4.3-4.3"],
			refresh: ["M21 12a9 9 0 1 1-2.6-6.4", "M21 3v6h-6"],
			download: [
				"M12 3v12",
				"m7 10 5 5 5-5",
				"M4 21h16"
			],
			upload: [
				"M12 21V9",
				"m7 14 5-5 5 5",
				"M4 3h16"
			],
			chevron: ["m9 6 6 6-6 6"],
			back: ["M20 12H4", "m11 5-7 7 7 7"],
			close: ["M6 6l12 12", "M18 6 6 18"],
			user: ["M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2", "M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"],
			folder: ["M3 7a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"],
			pin: ["M12 17v5", "M9 3h6l-1 7 2 4H8l2-4-1-7Z"],
			check: ["m5 12 4 4L19 6"],
			edit: ["M12 20h9", "M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"]
		};
		function Icon({ name, size = 16 }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
				width: size,
				height: size,
				viewBox: "0 0 24 24",
				fill: "none",
				stroke: "currentColor",
				strokeWidth: "1.7",
				strokeLinecap: "round",
				strokeLinejoin: "round",
				"aria-hidden": "true",
				focusable: "false",
				children: icons[name].map((path) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: path }, path))
			});
		}
		// src/client/ClaudeImport.tsx
		const fileKey = (slug, file) => `${slug}\u0000${file}`;
		const canSelect = (file) => file.state !== "modified" && file.state !== "conflict";
		function ClaudeImport({ t, scan, apply, reload, onClose, configGet, configSet }) {
			const [state, setState] = (0, react.useState)({ phase: "loading" });
			const dialogRef = (0, react.useRef)(null);
			const scanRef = (0, react.useRef)(scan);
			const [sourcesText, setSourcesText] = (0, react.useState)("");
			const [savingSources, setSavingSources] = (0, react.useState)(false);
			const runScan = async () => {
				const result = await scanRef.current();
				if (!result.found || result.projects.length === 0) {
					setState({ phase: "empty" });
					return;
				}
				const selected = Object.fromEntries(result.projects.flatMap((project) => project.files.map((file) => [fileKey(project.slug, file.file), true])));
				setState({
					phase: "select",
					projects: result.projects,
					selected,
					allToUser: false
				});
			};
			(0, react.useEffect)(() => {
				configGet?.().then((cfg) => {
					const list = cfg?.overrides?.importSources ?? cfg?.effective?.importSources ?? [];
					setSourcesText(Array.isArray(list) ? list.join("\n") : "");
				}).catch(() => {});
				const originalFocus = document.activeElement;
				const dialog = dialogRef.current;
				dialog?.showModal();
				let canceled = false;
				runScan().catch(() => {
					if (!canceled) setState({ phase: "scanFailed" });
				});
				return () => {
					canceled = true;
					dialog?.close();
					if (originalFocus instanceof HTMLElement && originalFocus.isConnected) originalFocus.focus();
				};
			}, []);
			const items = [];
			const revoke = [];
			if (state.phase === "select") for (const project of state.projects) for (const file of project.files) {
				const selected = state.selected[fileKey(project.slug, file.file)] === true;
				if (selected && file.state === "pending") items.push({
					slug: project.slug,
					file: file.file
				});
				if (!selected && (file.state === "imported" || file.state === "legacy")) revoke.push({
					slug: project.slug,
					file: file.file
				});
			}
			const saveSources = async () => {
				if (!configSet) return;
				setSavingSources(true);
				try {
					const response = await configSet({ importSources: sourcesText.split("\n").map((s) => s.trim()).filter((s) => s.length > 0) });
					if (!response.ok) throw new Error(String(response.status));
					setState({ phase: "loading" });
					await runScan();
				} catch {
					setState({ phase: "scanFailed" });
				} finally {
					setSavingSources(false);
				}
			};
			const run = async () => {
				if (state.phase !== "select" || items.length + revoke.length === 0) return;
				setState({ phase: "applying" });
				try {
					const response = await apply({
						items,
						revoke,
						allToUser: state.allToUser
					});
					if (!response.ok) throw new Error(String(response.status));
					const { imported, skipped, failed, revoked, keptModified, revokeMissing } = await response.json();
					await reload();
					const kept = keptModified + revokeMissing;
					setState({
						phase: "done",
						summary: t("importDone", {
							n: imported,
							s: skipped,
							f: failed,
							r: revoked
						}) + (kept > 0 ? ` ${t("importKeptNote", { k: kept })}` : "")
					});
				} catch {
					await reload();
					setState({ phase: "applyFailed" });
				}
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("dialog", {
				ref: dialogRef,
				className: "dam-dialog",
				"aria-labelledby": "dam-import-title",
				onCancel: (event) => {
					event.preventDefault();
					if (state.phase !== "applying") onClose();
				},
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("header", {
						className: "dam-dialog-head",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
							id: "dam-import-title",
							children: t("importTitle")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: "dam-icon-btn",
							"aria-label": t("cancel"),
							disabled: state.phase === "applying",
							onClick: onClose,
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Icon, { name: "close" })
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dam-dialog-body",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dam-import-sources",
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", { children: t("importSourcesLabel") }),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("textarea", {
										value: sourcesText,
										onChange: (e) => setSourcesText(e.target.value),
										rows: 3,
										placeholder: t("importSourcesPlaceholder"),
										"aria-label": t("importSourcesLabel")
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: "dam-btn",
										disabled: savingSources || state.phase === "applying",
										onClick: saveSources,
										children: savingSources ? t("importSourcesSaving") : t("importSourcesSave")
									})
								]
							}),
							state.phase === "loading" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								role: "status",
								children: t("loading")
							}),
							state.phase === "empty" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", { children: t("importEmpty") }),
							state.phase === "scanFailed" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								role: "alert",
								children: t("importScanFailed")
							}),
							state.phase === "applyFailed" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								role: "alert",
								children: t("importRunFailed")
							}),
							state.phase === "applying" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								role: "status",
								children: t("importApplying")
							}),
							state.phase === "done" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								role: "status",
								children: state.summary
							}),
							state.phase === "select" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "dam-import-list",
									children: state.projects.map((project) => {
										const selectable = project.files.filter(canSelect);
										const allChecked = selectable.length > 0 && selectable.every((file) => state.selected[fileKey(project.slug, file.file)] === true);
										const mixed = !allChecked && selectable.some((file) => state.selected[fileKey(project.slug, file.file)] === true);
										return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
											className: "dam-import-group",
											children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
												className: "dam-import-group-head",
												children: [selectable.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
													className: "dam-check",
													type: "checkbox",
													checked: allChecked,
													ref: (el) => {
														if (el) el.indeterminate = mixed;
													},
													onChange: (event) => {
														const checked = event.target.checked;
														setState({
															...state,
															selected: {
																...state.selected,
																...Object.fromEntries(selectable.map((file) => [fileKey(project.slug, file.file), checked]))
															}
														});
													}
												}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("strong", { children: project.slug }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("small", { children: project.targetScope === "user" ? t("userScopeShort") : project.targetDir })] })]
											}), project.files.map((file) => {
												const key = fileKey(project.slug, file.file);
												const statusLabel = file.state === "imported" ? t("importStateImported") : file.state === "legacy" ? t("importStateLegacy") : file.state === "modified" ? t("importStateModified") : file.state === "conflict" ? t("importStateConflict") : void 0;
												return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
													className: "dam-import-entry",
													children: [
														/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
															type: "checkbox",
															className: "dam-check",
															disabled: !canSelect(file),
															checked: state.selected[key] === true,
															onChange: (event) => {
																setState({
																	...state,
																	selected: {
																		...state.selected,
																		[key]: event.target.checked
																	}
																});
															}
														}),
														/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("strong", { children: file.name }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("small", { children: file.description })] }),
														statusLabel && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
															className: "dam-note",
															children: statusLabel
														})
													]
												}, key);
											})]
										}, project.slug);
									})
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
									className: "dam-import-option",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
										type: "checkbox",
										className: "dam-check",
										checked: state.allToUser,
										onChange: (event) => {
											setState({
												...state,
												allToUser: event.target.checked
											});
										}
									}), t("importAllToUser")]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									className: "dam-note",
									children: t("importRevokeWarning")
								})
							] })
						]
					}),
					state.phase !== "applying" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("footer", {
						className: "dam-dialog-actions",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: "dam-btn",
							onClick: onClose,
							children: t(state.phase === "done" ? "doneAction" : "cancel")
						}), state.phase === "select" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: "dam-btn dam-btn-primary",
							disabled: items.length + revoke.length === 0,
							onClick: () => {
								run();
							},
							children: t("importApplyCount", {
								n: items.length,
								r: revoke.length
							})
						})]
					})
				]
			});
		}
		// src/types.ts
		/** 用户级作用域的目录名(下划线前缀避免与项目 slug `--...--` 冲突)。 */
		const USER_SCOPE_DIR = "_user";
		// src/client/MemoryActivity.tsx
		const outcomeLabels = {
			completed: "auditRunCompleted",
			"no-transcript": "auditRunNoTranscript",
			"no-route": "auditRunNoRoute",
			unavailable: "auditRunUnavailable",
			truncated: "auditRunTruncated",
			"invalid-output": "auditRunInvalid",
			aborted: "auditRunAborted",
			failed: "auditRunFailed"
		};
		function memoryIdentity({ scope, slug, name }) {
			return JSON.stringify([
				scope,
				slug,
				name
			]);
		}
		function projectRows(timeline) {
			return [...Map.groupBy(timeline, (record) => record.cwd).entries()].map(([cwd, records]) => ({
				cwd,
				sessions: new Set(records.map((record) => record.sessionId)).size,
				injections: records.length,
				avgBytes: Math.round(records.reduce((sum, record) => sum + record.bytes, 0) / records.length),
				truncated: records.reduce((sum, record) => sum + record.truncated, 0),
				lastTs: Math.max(...records.map((record) => record.ts)),
				memories: 0
			})).sort((a, b) => b.injections - a.injections || b.lastTs - a.lastTs);
		}
		function MemoryActivity({ t, stats, active, loadWorkspace, ...view }) {
			const [chosenWorkspace, setWorkspace] = (0, react.useState)("");
			const [result, setResult] = (0, react.useState)(null);
			const [retry, setRetry] = (0, react.useState)(0);
			const workspaces = stats.workspaces ?? [];
			const workspace = workspaces.includes(chosenWorkspace) ? chosenWorkspace : "";
			const current = result?.cwd === workspace && result.source === stats ? result : null;
			const selected = workspace === "" ? stats : current?.data;
			(0, react.useEffect)(() => {
				if (!active || workspace === "") return;
				const request = new AbortController();
				loadWorkspace(workspace, request.signal).then((data) => {
					if (!request.signal.aborted) setResult({
						cwd: workspace,
						source: stats,
						data
					});
				}).catch(() => {
					if (!request.signal.aborted) setResult({
						cwd: workspace,
						source: stats,
						data: null
					});
				});
				return () => request.abort();
			}, [
				active,
				workspace,
				stats,
				retry,
				loadWorkspace
			]);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [workspaces.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dam-audit-toolbar",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
					htmlFor: "dam-audit-workspace",
					children: t("auditWorkspace")
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
					id: "dam-audit-workspace",
					className: "dam-select",
					value: workspace,
					onChange: (event) => setWorkspace(event.target.value),
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
						value: "",
						children: t("projectScope")
					}), workspaces.map((cwd) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
						value: cwd,
						children: cwd === "unknown" ? t("auditUnknownWorkspace") : cwd
					}, cwd))]
				})]
			}), selected ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ActivityView, {
				t,
				stats: selected,
				active,
				...view
			}, workspace) : current?.data === null ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dam-actions",
				role: "alert",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
					className: "dam-note",
					children: t("actionUnavailable")
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
					type: "button",
					className: "dam-btn",
					onClick: () => {
						setResult(null);
						setRetry((n) => n + 1);
					},
					children: t("retry")
				})]
			}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
				className: "dam-note",
				role: "status",
				children: t("loading")
			})] });
		}
		function ActivityView({ t, stats, groups, budget, active, onLocate, canLocate }) {
			const [selectedKey, setSelectedKey] = (0, react.useState)(null);
			const [sortBy, setSortBy] = (0, react.useState)("injected");
			const [showAllMemories, setShowAllMemories] = (0, react.useState)(false);
			const [showAllProjects, setShowAllProjects] = (0, react.useState)(false);
			const chartRef = (0, react.useRef)(null);
			const eventRef = (0, react.useRef)(null);
			const firstIndex = Math.max(0, stats.timeline.length - 24);
			const recent = stats.timeline.slice(firstIndex).map((record, index) => ({
				record,
				key: JSON.stringify([
					record.ts,
					record.sessionId,
					record.cwd,
					firstIndex + index
				])
			}));
			const selected = recent.find((row) => row.key === selectedKey) ?? recent.at(-1);
			const projects = stats.projects ?? projectRows(stats.timeline);
			const mean = stats.avgBytes ?? (stats.timeline.length === 0 ? 0 : Math.round(stats.timeline.reduce((sum, record) => sum + record.bytes, 0) / stats.timeline.length));
			const max = Math.max(1, budget, ...recent.map((row) => row.record.bytes));
			(0, react.useEffect)(() => {
				const chart = chartRef.current;
				const bar = chart?.querySelector("[aria-pressed=\"true\"]");
				if (!active || !chart || !bar) return;
				const bounds = chart.getBoundingClientRect();
				const button = bar.getBoundingClientRect();
				if (button.left < bounds.left) chart.scrollLeft += button.left - bounds.left - 4;
				if (button.right > bounds.right) chart.scrollLeft += button.right - bounds.right + 4;
			}, [active, selected?.key]);
			(0, react.useEffect)(() => {
				if (eventRef.current) eventRef.current.scrollTop = 0;
			}, [selected?.key]);
			const memoryRows = (0, react.useMemo)(() => {
				const known = stats.scopedMemories ?? stats.memories.map((record) => ({
					name: record.name,
					scope: "unknown",
					injectedCount: record.injectedCount,
					truncatedCount: record.truncatedCount ?? 0
				}));
				const rows = new Map(known.map((record) => [memoryIdentity(record), {
					target: record,
					injected: record.injectedCount,
					truncated: record.truncatedCount
				}]));
				for (const target of stats.searchShown ?? []) {
					const key = memoryIdentity(target);
					rows.set(key, {
						injected: 0,
						truncated: 0,
						...rows.get(key),
						target,
						shown: target.shown
					});
				}
				for (const group of groups) {
					if (stats.projectSlug === null) break;
					if (stats.projectSlug !== void 0 && group.scope === "project" && group.slug !== stats.projectSlug) continue;
					for (const memory of group.memories) {
						const target = {
							scope: group.scope,
							slug: group.slug,
							name: memory.name
						};
						const key = memoryIdentity(target);
						const previous = rows.get(key);
						if (previous || memory.reads > 0) rows.set(key, {
							injected: 0,
							truncated: 0,
							...previous,
							target,
							reads: memory.reads
						});
					}
				}
				return [...rows.values()].sort((a, b) => (b[sortBy] ?? -1) - (a[sortBy] ?? -1) || a.target.name.localeCompare(b.target.name));
			}, [
				stats.memories,
				stats.scopedMemories,
				stats.searchShown,
				stats.projectSlug,
				groups,
				sortBy
			]);
			const scopeLabel = (target) => {
				if (target.scope === "unknown") return t("auditScopeUnknown");
				if (target.scope === "user") return t("userScopeShort");
				const group = groups.find((group) => group.scope === target.scope && group.slug === target.slug);
				return group === void 0 ? target.slug ?? t("projectScope") : groupName(group, void 0, t);
			};
			const renderTarget = (target) => target.scope !== "unknown" && target.slug !== void 0 && canLocate(target) ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
				type: "button",
				className: "dam-text-action",
				onClick: () => onLocate(target),
				children: target.name
			}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
				className: "dam-ellipsize",
				title: target.name,
				children: target.name
			});
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dam-activity",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
						className: "dam-activity-overview",
						"aria-labelledby": "dam-activity-title",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "dam-section-head",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
								id: "dam-activity-title",
								children: t("activityTab")
							}), stats.injections > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: "dam-note",
								children: t("auditSummary", {
									injections: stats.injections,
									sessions: stats.sessions,
									bytes: formatBytes(mean)
								})
							})] }), recent.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dam-chart-legend",
								children: [recent.some(({ record }) => record.truncated > 0) && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: "dam-legend-excluded",
									children: t("auditTruncated")
								}), budget > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
									className: "dam-legend-limit",
									children: [
										t("indexLimit"),
										" ",
										formatBytes(budget)
									]
								})]
							})]
						}), recent.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "dam-empty dam-empty-inline",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", { children: t("auditEmpty") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", { children: t("auditEmptyHint") })]
						}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "dam-activity-split",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("figure", {
								className: "dam-chart",
								"aria-label": t("auditLatest", { n: recent.length }),
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: "dam-chart-axes",
										"aria-hidden": "true",
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: formatBytes(max) }),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: formatBytes(Math.round(max / 2)) }),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "0" })
										]
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										className: "dam-chart-scroll",
										ref: chartRef,
										children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											className: "dam-chart-plot",
											style: { minWidth: recent.length * 22 },
											children: [
												/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
													className: "dam-chart-mid",
													"aria-hidden": "true"
												}),
												budget > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
													className: "dam-chart-limit",
													"aria-hidden": "true",
													style: { bottom: `${budget * 100 / max}%` }
												}),
												/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
													className: "dam-chart-bars",
													role: "group",
													"aria-label": t("auditVolume"),
													onKeyDown: (event) => {
														const index = recent.findIndex((row) => row.key === selected?.key);
														const last = recent.length - 1;
														const next = event.key === "ArrowLeft" ? Math.max(0, index - 1) : event.key === "ArrowRight" ? Math.min(last, index + 1) : event.key === "Home" ? 0 : event.key === "End" ? last : null;
														if (next === null) return;
														event.preventDefault();
														setSelectedKey(recent[next].key);
														event.currentTarget.querySelectorAll("button")[next]?.focus({ preventScroll: true });
													},
													children: recent.map(({ key, record }) => {
														const label = t("auditSelect", {
															date: formatDate(record.ts),
															project: workspaceName(record.cwd) || t("auditUnknownWorkspace"),
															bytes: formatBytes(record.bytes),
															n: record.truncated
														});
														return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
															type: "button",
															className: "dam-chart-bar",
															"aria-pressed": selected?.key === key,
															tabIndex: selected?.key === key ? 0 : -1,
															"data-excluded": record.truncated > 0 ? "true" : void 0,
															title: label,
															"aria-label": label,
															onClick: () => {
																setSelectedKey(key);
															},
															children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
																"aria-hidden": "true",
																style: { height: `${Math.max(1, record.bytes * 100 / max)}%` }
															})
														}, key);
													})
												})
											]
										})
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("figcaption", { children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: formatDate(recent[0].record.ts) }),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("auditLatest", { n: recent.length }) }),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: formatDate(recent.at(-1).record.ts) })
									] })
								]
							}), selected && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("article", {
								className: "dam-event",
								ref: eventRef,
								"aria-live": "polite",
								"aria-labelledby": "dam-event-title",
								tabIndex: 0,
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: "dam-event-head",
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", {
												id: "dam-event-title",
												className: "dam-ellipsize",
												title: selected.record.cwd,
												children: workspaceName(selected.record.cwd) || t("auditUnknownWorkspace")
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("time", {
												dateTime: new Date(selected.record.ts).toISOString(),
												children: formatDate(selected.record.ts)
											}),
											selected.record.sessionId && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
												className: "dam-event-session dam-note",
												children: [
													t("auditSession"),
													" ",
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", { children: selected.record.sessionId })
												]
											})
										] }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("dl", {
											className: "dam-event-metrics",
											children: [
												/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dt", { children: t("auditVolume") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("dd", { children: formatBytes(selected.record.bytes) })] }),
												selected.record.budget !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dt", { children: t("auditHistoricalBudget") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("dd", { children: formatBytes(selected.record.budget) })] }),
												/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
													"data-result": "included",
													children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dt", { children: t("auditEventMemory") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("dd", { children: selected.record.count })]
												}),
												/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
													"data-result": selected.record.truncated > 0 ? "excluded" : void 0,
													children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dt", { children: t("auditTruncated") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("dd", { children: selected.record.truncated })]
												})
											]
										})]
									}),
									selected.record.frozen !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
										className: "dam-note",
										children: t(selected.record.frozen ? "auditFrozen" : "auditProvisional")
									}),
									selected.record.items?.length || selected.record.injected?.length || selected.record.truncatedNames?.length ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: "dam-event-content",
										children: [
											selected.record.items === void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
												className: "dam-note dam-event-legacy",
												children: t("auditLegacyDetails")
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)(AuditItems, {
												result: "included",
												title: t("auditEventMemory"),
												event: selected.record,
												count: selected.record.count,
												scopeLabel,
												renderTarget
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)(AuditItems, {
												result: "excluded",
												title: t("auditEventTruncated"),
												event: selected.record,
												count: selected.record.truncated,
												scopeLabel,
												renderTarget
											})
										]
									}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
										className: "dam-note",
										children: t("auditEventNoNames")
									})
								]
							})]
						})]
					}),
					stats.consolidationEnabled !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
						className: "dam-surface",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("header", {
							className: "dam-section-head",
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", { children: t("auditConsolidation") })
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "dam-audit-run",
							children: [!stats.consolidationEnabled && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: "dam-note",
								children: t("auditRunDisabled")
							}), stats.consolidation ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", { children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("strong", { children: t(outcomeLabels[stats.consolidation.outcome]) }),
								" · ",
								formatDate(stats.consolidation.ts)
							] }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
								className: "dam-note",
								children: [
									workspaceName(stats.consolidation.cwd),
									" · ",
									t("auditRunCounts", {
										candidates: stats.consolidation.candidates,
										written: stats.consolidation.written
									})
								]
							})] }) : stats.consolidationEnabled && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: "dam-note",
								children: t("auditRunEmpty")
							})]
						})]
					}),
					(memoryRows.length > 0 || projects.length > 0) && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dam-audit-tables",
						children: [memoryRows.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
							className: "dam-surface",
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("header", {
									className: "dam-section-head",
									children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", { children: t("auditByMemory") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
										className: "dam-note",
										children: t("auditComparisonNote")
									})] })
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "dam-table-scroll",
									children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("table", {
										className: "dam-data-table",
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("thead", { children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("tr", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("th", {
											scope: "col",
											children: t("memoryName")
										}), [
											["injected", "statsProjectInjections"],
											["truncated", "auditTruncated"],
											["shown", "memoryShown"],
											["reads", "memoryReads"]
										].map(([key, label]) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("th", {
											scope: "col",
											"aria-sort": sortBy === key ? "descending" : "none",
											children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
												className: "dam-column-sort",
												type: "button",
												onClick: () => {
													setSortBy(key);
												},
												children: [t(label), sortBy === key && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
													"aria-hidden": "true",
													children: "↓"
												})]
											})
										}, key))] }) }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("tbody", { children: (showAllMemories ? memoryRows : memoryRows.slice(0, 8)).map((row) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("tr", { children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("th", {
												scope: "row",
												children: [renderTarget(row.target), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
													className: "dam-note",
													children: scopeLabel(row.target)
												})]
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("td", { children: row.injected }),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("td", { children: row.truncated }),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("td", { children: row.shown ?? (stats.searchShown !== void 0 && row.target.scope !== "unknown" ? 0 : "—") }),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("td", { children: row.reads ?? "—" })
										] }, memoryIdentity(row.target))) })]
									})
								}),
								memoryRows.length > 8 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: "dam-btn dam-btn-quiet dam-more",
									"aria-expanded": showAllMemories,
									onClick: () => {
										setShowAllMemories((v) => !v);
									},
									children: showAllMemories ? t("auditLessRows") : t("auditAllRows", { n: memoryRows.length })
								})
							]
						}), projects.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
							className: "dam-surface",
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("header", {
									className: "dam-section-head",
									children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", { children: t("auditByWorkspace") }), stats.projects === void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
										className: "dam-note",
										children: t("statsProjectsRecent")
									})] })
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "dam-table-scroll",
									children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("table", {
										className: "dam-data-table",
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("thead", { children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("tr", { children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("th", {
												scope: "col",
												children: t("auditWorkspace")
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("th", {
												scope: "col",
												children: t("statsProjectInjections")
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("th", {
												scope: "col",
												children: t("auditTruncated")
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("th", {
												scope: "col",
												children: t("statsProjectAvg")
											})
										] }) }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("tbody", { children: (showAllProjects ? projects : projects.slice(0, 8)).map((project) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("tr", { children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("th", {
												scope: "row",
												children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
													className: "dam-ellipsize",
													title: project.cwd,
													children: workspaceName(project.cwd) || t("auditUnknownWorkspace")
												})
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("td", { children: project.injections }),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("td", { children: project.truncated }),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("td", { children: formatBytes(project.avgBytes) })
										] }, project.cwd)) })]
									})
								}),
								projects.length > 8 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: "dam-btn dam-btn-quiet dam-more",
									"aria-expanded": showAllProjects,
									onClick: () => {
										setShowAllProjects((v) => !v);
									},
									children: showAllProjects ? t("auditLessRows") : t("auditAllRows", { n: projects.length })
								})
							]
						})]
					})
				]
			});
		}
		function AuditItems({ result, title, event, count, scopeLabel, renderTarget }) {
			const included = result === "included";
			const names = included ? event.injected : event.truncatedNames;
			const targets = event.items === void 0 ? (names ?? []).map((name) => ({
				name,
				scope: "unknown"
			})) : event.items.filter((item) => item.included === included).map((item) => ({
				name: item.name,
				scope: item.scope,
				slug: item.scope === "user" ? USER_SCOPE_DIR : event.projectSlug
			}));
			if (targets.length === 0) return null;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				"data-result": result,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("h4", { children: [title, count > targets.length && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
					className: "dam-note",
					children: [
						" ",
						targets.length,
						" / ",
						count
					]
				})] }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", { children: targets.map((target, i) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("li", { children: [renderTarget(target), target.scope !== "unknown" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
					className: "dam-note",
					children: ["· ", scopeLabel(target)]
				})] }, `${i}:${memoryIdentity(target)}`)) })]
			});
		}
		// src/procedure.ts
		const PROCEDURE_SECTIONS = [
			"preconditions",
			"steps",
			"verification",
			"source"
		];
		const headings = /^[ \t]{0,3}##[ \t]+(Preconditions|前置条件|Steps|步骤|Verification|验证|Source|来源)[ \t]*\r?$/gim;
		const labels = {
			preconditions: "preconditions",
			前置条件: "preconditions",
			steps: "steps",
			步骤: "steps",
			verification: "verification",
			验证: "verification",
			source: "source",
			来源: "source"
		};
		/** A small Markdown convention shared by the editor, storage, and Agent tools. */
		function parseProcedure(body) {
			const matches = [...body.matchAll(headings)];
			if (matches.length !== PROCEDURE_SECTIONS.length || body.slice(0, matches[0].index).trim() !== "") return void 0;
			const result = {};
			for (const [index, match] of matches.entries()) {
				const section = PROCEDURE_SECTIONS[index];
				const text = body.slice(match.index + match[0].length, matches[index + 1]?.index).trim();
				if (labels[match[1].toLowerCase()] !== section || !/[\p{L}\p{N}]/u.test(text)) return void 0;
				result[section] = text;
			}
			return result;
		}
		// src/client/PanelDialog.tsx
		function PanelDialog({ t, title, wide, children, onClose }) {
			const titleId = (0, react.useId)();
			const ref = (0, react.useRef)(null);
			(0, react.useLayoutEffect)(() => {
				const dialog = ref.current;
				dialog?.showModal();
				return () => dialog?.close();
			}, []);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("dialog", {
				ref,
				className: wide ? "dam-dialog dam-dialog-wide" : "dam-dialog",
				"aria-labelledby": titleId,
				onCancel: (event) => {
					event.preventDefault();
					onClose();
				},
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("header", {
					className: "dam-dialog-head",
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
						id: titleId,
						children: title
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
						type: "button",
						className: "dam-icon-btn",
						"aria-label": t("closeDialog"),
						onClick: onClose,
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Icon, { name: "close" })
					})]
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: "dam-dialog-body",
					children
				})]
			});
		}
		// src/client/MemoryHistory.tsx
		const issueLabels = {
			missing: "historyMissing",
			unconfirmed: "historyUnconfirmed",
			conflict: "historyConflict",
			cycle: "historyCycle",
			limit: "historyLimit"
		};
		const timeErrors = {
			"invalid-time": "historyTimeInvalid",
			"incomplete-history": "historyTimeIncomplete",
			"unconfirmed-time": "historyTimeUnconfirmed",
			"conflicting-dates": "historyTimeConflict",
			"outside-interval": "historyTimeOutside",
			disputed: "historyTimeDisputed"
		};
		function MemoryHistory({ t, history, anchor, timeLookup, onClose, onLocate }) {
			const [selectedName, setSelectedName] = (0, react.useState)(anchor);
			const [query, setQuery] = (0, react.useState)("");
			const [submitted, setSubmitted] = (0, react.useState)(null);
			const snapshot = submitted === null || !timeLookup ? null : resolveMemoryAt({
				...history,
				versions: history.versions.map(({ name, status, validFromMs, validUntilMs }) => ({
					name,
					status,
					validFrom: validFromMs,
					validUntil: validUntilMs
				}))
			}, parseLocalDateTime(submitted) ?? NaN);
			const selected = snapshot === null ? history.versions.find((version) => version.name === selectedName) ?? history.versions[0] : snapshot.state === "available" ? history.versions.find((version) => version.name === snapshot.version.name) : void 0;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(PanelDialog, {
				t,
				title: t("historyTitle"),
				wide: true,
				onClose,
				children: [history.issues.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
					className: "dam-history-issues",
					children: history.issues.map((issue, index) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("li", {
						className: "dam-note",
						children: [
							t(issueLabels[issue.kind]),
							" ",
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", { children: issue.name }),
							issue.related && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [" · ", /* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", { children: issue.related.join(", ") })] })
						]
					}, index))
				}), history.versions.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
					timeLookup && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("form", {
						className: "dam-history-date",
						onSubmit: (event) => {
							event.preventDefault();
							setSubmitted(query);
						},
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
								htmlFor: "dam-history-at",
								children: t("historyTimeLabel")
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
								id: "dam-history-at",
								type: "datetime-local",
								step: "0.001",
								required: true,
								value: query,
								onChange: (event) => {
									setQuery(event.target.value);
									setSubmitted(null);
								}
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "submit",
								className: "dam-btn",
								children: t("historyTimeLookup")
							})
						]
					}),
					snapshot !== null && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: "dam-history-result dam-note",
						role: "status",
						children: snapshot.state === "available" ? snapshot.until === void 0 ? t("historyTimeFrom", { from: formatDate(snapshot.from) }) : t("historyTimeRange", {
							from: formatDate(snapshot.from),
							until: formatDate(snapshot.until)
						}) : t(timeErrors[snapshot.state])
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dam-split dam-history-split",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: "dam-split-nav",
							role: "group",
							"aria-label": t("historyTitle"),
							children: history.versions.map((version) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
								type: "button",
								className: "dam-split-option",
								"aria-pressed": selected?.name === version.name,
								onClick: () => {
									setSelectedName(version.name);
									setSubmitted(null);
								},
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: entryTitle(version) }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(MemoryStatus, {
									memory: version,
									t
								})]
							}, version.name))
						}), selected && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
							className: "dam-history-version",
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", { children: entryTitle(selected) }),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", { children: selected.description }),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dam-actions",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(MemoryStatus, {
										memory: selected,
										t,
										includeTrust: true
									}), selected.name === history.latest && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dam-note",
										children: t("historyLatest")
									})]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									className: "dam-note",
									children: selected.validFromMs === void 0 ? t("historyTimeUnconfirmed") : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
										t("effectiveTime"),
										" · ",
										formatDate(selected.validFromMs)
									] })
								}),
								selected.validUntilMs !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
									className: "dam-note",
									children: [
										t("recordValidity"),
										" · ",
										formatDate(selected.validUntilMs)
									]
								}),
								selected.evidence && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dam-evidence-box",
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h4", { children: t("evidenceTitle") }),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("blockquote", { children: selected.evidence.quote }),
										/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
											className: "dam-evidence-source",
											children: [
												t("sourceSession"),
												" ",
												/* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", { children: selected.evidence.sessionId })
											]
										})
									]
								}),
								selected.name !== anchor && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
									type: "button",
									className: "dam-btn",
									onClick: () => onLocate(selected),
									children: [t("historyOpenRecord"), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Icon, {
										name: "chevron",
										size: 14
									})]
								})
							]
						})]
					})
				] })]
			});
		}
		// src/client/EventTimeline.tsx
		function eventMonthKey(memory) {
			return memory.occurredOn?.slice(0, 7) ?? "unknown";
		}
		function eventMonthCounts(records) {
			const counts = /* @__PURE__ */ new Map();
			for (const record of records) {
				const key = eventMonthKey(record);
				counts.set(key, (counts.get(key) ?? 0) + 1);
			}
			const months = [...counts].filter(([key]) => key !== "unknown").sort(([a], [b]) => b.localeCompare(a));
			const unknown = counts.get("unknown");
			if (unknown !== void 0) months.push(["unknown", unknown]);
			return months;
		}
		function EventTimeline({ t, records, value, disabled, onChange }) {
			const months = eventMonthCounts(records);
			const peak = months.reduce((largest, [, count]) => Math.max(largest, count), 1);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: "dam-event-timeline",
				"aria-label": t("eventTimeline"),
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", { children: t("eventOccurredOn") }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "dam-event-months",
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
						type: "button",
						className: "dam-btn dam-event-month",
						"aria-pressed": value === "all",
						disabled,
						onClick: () => onChange("all"),
						children: t("eventAllMonths", { n: records.length })
					}), months.map(([month, count]) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
						type: "button",
						className: "dam-btn dam-event-month",
						"aria-pressed": value === month,
						disabled,
						onClick: () => onChange(month),
						children: [t(month === "unknown" ? "eventUnknownMonth" : "eventMonth", {
							month,
							n: count
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "dam-event-month-bar",
							style: { width: String(count / peak * 100) + "%" },
							"aria-hidden": "true"
						})]
					}, month))]
				})]
			});
		}
		// src/client/MemoryLibrary.tsx
		const procedureLabels = {
			preconditions: "procedurePreconditions",
			steps: "procedureSteps",
			verification: "procedureVerification",
			source: "procedureSource"
		};
		function MemoryLibrary({ t, groups, workspaceCwd, revision, effectiveTimeEditing, active, busy, target, search, read, write, del, act, onImport, onEditing }) {
			const [query, setQuery] = (0, react.useState)("");
			const [scope, setScope] = (0, react.useState)("all");
			const [kind, setKind] = (0, react.useState)("all");
			const [month, setMonth] = (0, react.useState)("all");
			const timeline = kind === "event";
			const [status, setStatus] = (0, react.useState)("all");
			const [selectedKey, setSelectedKey] = (0, react.useState)(null);
			const [showDetail, setShowDetail] = (0, react.useState)(false);
			const [indexPreviewKey, setIndexPreviewKey] = (0, react.useState)(null);
			const [historyKey, setHistoryKey] = (0, react.useState)(null);
			const [bodyResult, setBodyResult] = (0, react.useState)(null);
			const [searchResult, setSearchResult] = (0, react.useState)(null);
			const [readRetry, setReadRetry] = (0, react.useState)(0);
			const [editing, setEditing] = (0, react.useState)(null);
			const [deleteKey, setDeleteKey] = (0, react.useState)(null);
			const [returnFocus, setReturnFocus] = (0, react.useState)(false);
			const lastTarget = (0, react.useRef)(null);
			const headingRef = (0, react.useRef)(null);
			const searchRef = (0, react.useRef)(null);
			const total = groups.reduce((n, g) => n + g.memories.length, 0);
			const needle = query.trim().toLowerCase();
			const filtering = needle.length > 0 || scope !== "all" || kind !== "all" || status !== "all";
			const searchUser = scope === "all" || scope === "user";
			const searchCwd = groups.find((group) => scope === `workspace:${group.key}`)?.workspaceCwd ?? (scope === "all" || scope === "current" || scope === "project" ? workspaceCwd : void 0);
			const searchKey = JSON.stringify([
				needle,
				searchUser,
				searchCwd,
				revision
			]);
			const needsSearch = needle.length > 0 && (searchUser || searchCwd !== void 0);
			const currentSearch = needsSearch && searchResult?.key === searchKey ? searchResult : null;
			const searching = needsSearch && currentSearch === null;
			(0, react.useEffect)(() => {
				if (!active || !needsSearch) return;
				const request = new AbortController();
				const timer = setTimeout(() => {
					search({
						query: needle,
						user: searchUser,
						cwd: searchCwd
					}, request.signal).then(({ hits }) => {
						if (!request.signal.aborted) setSearchResult({
							key: searchKey,
							hits
						});
					}).catch(() => {
						if (!request.signal.aborted) setSearchResult({
							key: searchKey,
							failed: true
						});
					});
				}, 180);
				return () => {
					clearTimeout(timer);
					request.abort();
				};
			}, [
				active,
				needsSearch,
				needle,
				searchUser,
				searchCwd,
				searchKey,
				search
			]);
			const searchHits = (0, react.useMemo)(() => new Map(currentSearch !== null && "hits" in currentSearch ? currentSearch.hits.map((hit) => [JSON.stringify([
				hit.scope,
				hit.slug,
				hit.name
			]), hit]) : []), [currentSearch]);
			const filtered = (0, react.useMemo)(() => groups.filter((group) => scope === "all" || group.scope === scope || scope === "current" && group.current || scope === `workspace:${group.key}`).toSorted((a, b) => Number(b.current === true) - Number(a.current === true) || Number(b.scope === "user") - Number(a.scope === "user")).map((group) => ({
				group,
				memories: group.memories.filter((memory) => (kind === "all" || (kind === "event" ? memory.event === true : kind === "procedure" ? memory.procedure === true : memory.type === kind)) && matchesStatus(memory, status) && (!needle || `${entryTitle(memory)}\n${memory.description}\n${memory.name}`.toLowerCase().includes(needle) || searchHits.has(JSON.stringify([
					group.scope,
					group.slug,
					memory.name
				]))))
			})).filter((result) => result.memories.length > 0), [
				groups,
				scope,
				kind,
				status,
				needle,
				searchHits
			]);
			const timelineRecords = (0, react.useMemo)(() => timeline ? filtered.flatMap((row) => row.memories) : [], [timeline, filtered]);
			const results = (0, react.useMemo)(() => timeline ? filtered.map((row) => ({
				group: row.group,
				memories: row.memories.filter((memory) => month === "all" || eventMonthKey(memory) === month).toSorted((a, b) => (b.occurredOn ?? "").localeCompare(a.occurredOn ?? "") || (b.createdMs ?? 0) - (a.createdMs ?? 0) || a.name.localeCompare(b.name))
			})).filter((row) => row.memories.length > 0) : filtered, [
				filtered,
				month,
				timeline
			]);
			const matches = results.reduce((n, row) => n + row.memories.length, 0);
			const first = results[0];
			const selectedGroup = results.find(({ group, memories }) => memories.some((memory) => entryKey(group, memory.name) === selectedKey));
			const selectedMemory = selectedGroup?.memories.find((memory) => entryKey(selectedGroup.group, memory.name) === selectedKey);
			const entry = editing?.entry ?? (selectedGroup && selectedMemory ? {
				group: selectedGroup.group,
				memory: selectedMemory
			} : first === void 0 ? null : {
				group: first.group,
				memory: first.memories[0]
			});
			const activeKey = entry === null ? null : entryKey(entry.group, entry.memory.name);
			const name = entry?.memory.name;
			const groupMemories = entry?.group.memories;
			const history = (0, react.useMemo)(() => groupMemories !== void 0 && name !== void 0 ? buildMemoryHistory(groupMemories, name) : null, [groupMemories, name]);
			const entryScope = entry?.group.scope;
			const entryCwd = editing !== null ? editing.cwd : entryScope === "project" && entry?.group.current ? workspaceCwd : void 0;
			const editable = entryScope === "user" || entryCwd !== void 0;
			const requestKey = `${revision}:${readRetry}:${activeKey ?? ""}:${entryCwd ?? ""}`;
			const currentBody = bodyResult?.key === requestKey ? bodyResult : null;
			const procedure = entry?.memory.procedure && currentBody !== null && "body" in currentBody ? parseProcedure(currentBody.body) : void 0;
			(0, react.useEffect)(() => {
				if (!active || !editable || name === void 0 || entryScope === void 0) return;
				let canceled = false;
				read({
					name,
					scope: entryScope,
					cwd: entryCwd
				}).then((detail) => {
					if (!canceled) setBodyResult({
						key: requestKey,
						body: detail.body
					});
				}).catch(() => {
					if (!canceled) setBodyResult({
						key: requestKey,
						failed: true
					});
				});
				return () => {
					canceled = true;
				};
			}, [
				active,
				editable,
				name,
				entryScope,
				entryCwd,
				requestKey,
				read
			]);
			(0, react.useEffect)(() => {
				if (target === null || target === lastTarget.current || editing !== null) return;
				lastTarget.current = target;
				setQuery("");
				setScope("all");
				setKind("all");
				setMonth("all");
				setStatus("all");
				setSelectedKey(entryKey(target.group, target.memory.name));
				setDeleteKey(null);
				setShowDetail(true);
			}, [target, editing]);
			(0, react.useEffect)(() => {
				if (!showDetail || !active || activeKey === null) return;
				headingRef.current?.focus({ preventScroll: true });
			}, [
				showDetail,
				active,
				activeKey,
				target
			]);
			(0, react.useEffect)(() => {
				if (!active || !returnFocus) return;
				const row = activeKey === null ? null : document.getElementById(`dam-record-${activeKey}`);
				if (row === null) searchRef.current?.focus();
				else row.focus({ preventScroll: true });
				setReturnFocus(false);
			}, [
				returnFocus,
				active,
				activeKey
			]);
			const choose = (group, memory) => {
				setSelectedKey(entryKey(group, memory.name));
				setDeleteKey(null);
				setShowDetail(true);
			};
			const back = () => {
				setShowDetail(false);
				setDeleteKey(null);
				setReturnFocus(true);
			};
			const resetFilters = () => {
				setQuery("");
				setScope("all");
				setKind("all");
				setMonth("all");
				setStatus("all");
				setShowDetail(false);
			};
			const beginEdit = () => {
				if (entry === null || currentBody === null || !("body" in currentBody)) return;
				setEditing({
					entry,
					body: currentBody.body,
					cwd: entryCwd
				});
				setDeleteKey(null);
				onEditing(true);
			};
			const finishEdit = () => {
				setEditing(null);
				onEditing(false);
			};
			const update = (patch, keepBody) => {
				if (!entry || !editable) return Promise.resolve(false);
				const { group, memory } = entry;
				const snapshot = {
					name: memory.name,
					scope: group.scope,
					cwd: entryCwd
				};
				return act(async () => {
					const body = keepBody ? (await read(snapshot)).body : patch.body ?? "";
					const flags = memory.procedure && patch.status === "verified" && !keepBody ? {} : {
						pinned: memory.pinned,
						disabled: memory.disabled
					};
					return write({
						...snapshot,
						title: memory.title,
						description: memory.description,
						type: memory.type,
						body,
						...flags,
						...patch
					});
				});
			};
			const verify = () => {
				if (!entry?.memory.procedure) update({ status: "verified" }, true);
				else if (procedure !== void 0 && currentBody !== null && "body" in currentBody) update({
					status: "verified",
					body: currentBody.body
				}, false);
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
				/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "dam-library-tools",
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dam-search",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Icon, {
								name: "search",
								size: 16
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
								ref: searchRef,
								type: "search",
								name: "memory-search",
								autoComplete: "off",
								spellCheck: false,
								maxLength: 256,
								value: query,
								placeholder: t("searchPlaceholder"),
								"aria-label": t("searchPlaceholder"),
								disabled: editing !== null,
								onChange: (event) => {
									setQuery(event.target.value);
									setMonth("all");
									setShowDetail(false);
									setDeleteKey(null);
								}
							}),
							query && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: "dam-icon-btn",
								"aria-label": t("clearSearch"),
								disabled: editing !== null,
								onClick: () => {
									setQuery("");
									setMonth("all");
									setShowDetail(false);
									searchRef.current?.focus();
								},
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Icon, {
									name: "close",
									size: 14
								})
							})
						]
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dam-filters",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
								className: "dam-select",
								"aria-label": t("scopeFilter"),
								value: scope,
								disabled: editing !== null,
								onChange: (event) => {
									setScope(event.target.value);
									setMonth("all");
									setShowDetail(false);
									setDeleteKey(null);
								},
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
										value: "all",
										children: t("allScopes")
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
										value: "user",
										children: t("userScopeShort")
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
										value: "current",
										children: t("currentScope")
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
										value: "project",
										children: t("projectScope")
									}),
									groups.some((g) => g.scope === "project" && !g.current) && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("optgroup", {
										label: t("auditWorkspace"),
										children: groups.filter((g) => g.scope === "project" && !g.current).map((g) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
											value: `workspace:${g.key}`,
											children: groupName(g, workspaceCwd, t)
										}, g.key))
									})
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
								className: "dam-select",
								"aria-label": t("typeFilter"),
								value: kind,
								disabled: editing !== null,
								onChange: (event) => {
									setKind(event.target.value);
									setMonth("all");
									setShowDetail(false);
									setDeleteKey(null);
								},
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
										value: "all",
										children: t("allTypes")
									}),
									groups.some((group) => group.memories.some((memory) => memory.event)) && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
										value: "event",
										children: t("eventTimeline")
									}),
									Object.entries(memoryTypes).map(([value, label]) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
										value,
										children: t(label)
									}, value)),
									groups.some((group) => group.memories.some((memory) => memory.procedure)) && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
										value: "procedure",
										children: t("procedureLabel")
									})
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
								className: "dam-select",
								"aria-label": t("statusFilter"),
								value: status,
								disabled: editing !== null,
								onChange: (event) => {
									setStatus(event.target.value);
									setMonth("all");
									setShowDetail(false);
									setDeleteKey(null);
								},
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
									value: "all",
									children: t("allStatuses")
								}), Object.entries(memoryStatuses).map(([value, label]) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
									value,
									children: t(label)
								}, value))]
							})
						]
					})]
				}),
				needle && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
					className: "dam-note dam-search-status",
					role: "status",
					children: t(searching ? "searchingBodies" : currentSearch !== null && "failed" in currentSearch ? "searchBodyFailed" : !needsSearch ? "searchMetadataOnly" : "searchBodyScope")
				}),
				timeline && timelineRecords.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(EventTimeline, {
					t,
					records: timelineRecords,
					value: month,
					disabled: editing !== null,
					onChange: (value) => {
						setMonth(value);
						setShowDetail(false);
						setDeleteKey(null);
					}
				}),
				total === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "dam-empty",
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", { children: t("emptyTitle") }),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", { children: t("emptyLibrary") }),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: "dam-btn",
							onClick: onImport,
							children: t("importBtn")
						})
					]
				}) : matches === 0 && !editing ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "dam-empty",
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", { children: t(searching ? "searchingBodies" : timeline ? "eventNoMatches" : "noSearchHits") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
						type: "button",
						className: "dam-btn",
						onClick: resetFilters,
						children: t("clearFilters")
					})]
				}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "dam-library-grid",
					"data-detail": showDetail ? "open" : "closed",
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
						className: "dam-record-list",
						"aria-label": t("resultList"),
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "dam-record-columns",
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									"aria-live": "polite",
									children: filtering ? t("filteredCount", {
										n: matches,
										total
									}) : t("memoryCount", { n: total })
								}), filtering && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: "dam-text-action",
									disabled: editing !== null,
									onClick: resetFilters,
									children: t("clearFilters")
								})] }),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("memoryState") }),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("memoryReads") })
							]
						}), results.map(({ group, memories }) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
							className: "dam-record-group",
							"aria-label": groupName(group, workspaceCwd, t),
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("h3", {
								className: "dam-record-group-head",
								"data-scope": group.current ? "current" : group.scope,
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Icon, {
										name: group.scope === "user" ? "user" : "folder",
										size: 14
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dam-ellipsize",
										title: group.slug,
										children: groupName(group, workspaceCwd, t)
									}),
									group.current && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dam-group-caption",
										children: t("currentBadge")
									}),
									group.scope === "project" && !group.current && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dam-group-caption",
										children: t("readonlyBadge")
									})
								]
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
								className: "dam-records",
								children: memories.map((memory) => {
									const key = entryKey(group, memory.name);
									const hit = searchHits.get(JSON.stringify([
										group.scope,
										group.slug,
										memory.name
									]));
									const summary = hit === void 0 ? memory.description : `${t(hit.field === "body" ? "searchHitBody" : "searchHitKeyword")} · ${hit.excerpt}`;
									return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("li", { children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
										type: "button",
										className: "dam-record",
										id: `dam-record-${key}`,
										"data-kind": memory.type,
										"aria-current": key === activeKey ? "true" : void 0,
										disabled: editing !== null && key !== activeKey,
										onClick: () => {
											choose(group, memory);
										},
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
												className: "dam-record-main",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
													className: "dam-record-title",
													children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
														className: "dam-ellipsize",
														children: entryTitle(memory)
													}), memory.pinned && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Icon, {
														name: "pin",
														size: 13
													})]
												}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
													className: "dam-record-summary",
													children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
														className: "dam-record-kind",
														children: memory.event ? memory.occurredOn ?? t("eventUnknownDate") : memory.procedure ? t("procedureLabel") : memoryTypeLabel(memory.type, t)
													}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
														className: "dam-ellipsize",
														title: summary,
														children: summary
													})]
												})]
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)(MemoryStatus, {
												memory,
												t
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: "dam-record-reads",
												children: memory.reads
											})
										]
									}) }, key);
								})
							})]
						}, group.key))]
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("aside", {
						className: "dam-inspector",
						"aria-label": t("recordDetails"),
						children: entry === null ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: "dam-note",
							children: t("pickMemory")
						}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
								type: "button",
								className: "dam-btn dam-btn-quiet dam-back",
								disabled: editing !== null,
								onClick: back,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Icon, { name: "back" }), t("backToList")]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("header", {
								className: "dam-inspector-head",
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: "dam-inspector-location",
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Icon, {
												name: entry.group.scope === "user" ? "user" : "folder",
												size: 14
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: "dam-ellipsize",
												title: entry.group.slug,
												children: groupName(entry.group, workspaceCwd, t)
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: "dam-inspector-kind",
												"data-kind": entry.memory.type,
												children: entry.memory.event ? t("trackedEvent") : entry.memory.procedure ? t("procedureLabel") : memoryTypeLabel(entry.memory.type, t)
											})
										]
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
										ref: headingRef,
										tabIndex: -1,
										children: entryTitle(entry.memory)
									}),
									entry.memory.description ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", { children: entry.memory.description }) : null
								]
							}),
							editing !== null ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(MemoryEditor, {
								t,
								memory: editing.entry.memory,
								body: editing.body,
								effectiveTimeEditing,
								busy,
								onCancel: finishEdit,
								onSave: async (patch) => {
									if (await update(patch, false)) finishEdit();
								}
							}, activeKey) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("dl", {
									className: "dam-record-facts",
									children: [
										entry.memory.event && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dt", { children: t("eventOccurredOn") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("dd", { children: entry.memory.occurredOn ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("time", {
											dateTime: entry.memory.occurredOn,
											children: entry.memory.occurredOn
										}) : t("eventUnknownDate") })] }),
										/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dt", { children: t("memoryState") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("dd", {
											className: "dam-detail-states",
											children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(MemoryStatus, {
												memory: entry.memory,
												t,
												includeTrust: true
											})
										})] }),
										/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dt", { children: t("memoryReads") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("dd", { children: entry.memory.reads })] }),
										(entry.memory.legacyReads ?? 0) > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dt", { children: t("memoryLegacyReads") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("dd", { children: entry.memory.legacyReads })] }),
										entry.memory.indexed !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dt", { children: t("diskIndex") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("dd", { children: t(entry.memory.indexed ? "indexIncluded" : "indexExcluded") })] }),
										entry.memory.updatedMs !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dt", { children: t("recordUpdated") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("dd", { children: formatDate(entry.memory.updatedMs) })] }),
										entry.memory.validUntilMs !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dt", { children: t("recordValidity") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("dd", { children: formatDate(entry.memory.validUntilMs) })] }),
										entry.memory.validFromMs !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dt", { children: t("effectiveTime") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("dd", { children: formatDate(entry.memory.validFromMs) })] })
									]
								}),
								history && (history.versions.length > 1 || history.issues.length > 0 || entry.memory.validFromMs !== void 0) && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: "dam-btn dam-history-button",
									"aria-haspopup": "dialog",
									onClick: () => {
										setShowDetail(true);
										setHistoryKey(activeKey);
									},
									children: t("historyTitle")
								}), historyKey !== null && historyKey === activeKey && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(MemoryHistory, {
									t,
									anchor: entry.memory.name,
									history,
									timeLookup: effectiveTimeEditing,
									onClose: () => setHistoryKey(null),
									onLocate: (memory) => {
										setHistoryKey(null);
										resetFilters();
										choose(entry.group, memory);
									}
								})] }),
								(entry.memory.status === "candidate" || entry.memory.status === "disputed" || entry.memory.evidence !== void 0) && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
									className: "dam-evidence-box",
									"data-state": entry.memory.status,
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", { children: t("evidenceTitle") }),
										entry.memory.evidence === void 0 ? !entry.memory.procedure && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
											className: "dam-note",
											children: t("reviewEvidenceMissing")
										}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("blockquote", { children: entry.memory.evidence.quote }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
											className: "dam-evidence-source",
											children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("sourceSession") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", {
												title: entry.memory.evidence.sessionId,
												children: entry.memory.evidence.sessionId
											})]
										})] }),
										entry.memory.status === "candidate" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
											className: "dam-note",
											children: t(entry.memory.procedure ? "reviewProcedureHint" : entry.memory.aging ? "reviewCandidateAging" : "reviewCandidateHint")
										}),
										entry.memory.status === "disputed" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
											className: "dam-note",
											children: t("reviewDisputedHint")
										}),
										editable && entry.memory.status === "candidate" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											className: "dam-actions",
											children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
												type: "button",
												className: "dam-btn dam-btn-primary",
												disabled: busy || entry.memory.procedure && procedure === void 0,
												onClick: verify,
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Icon, { name: "check" }), t("verifyAction")]
											}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
												type: "button",
												className: "dam-btn",
												disabled: busy,
												onClick: () => {
													update({ status: "disputed" }, true);
												},
												children: t("disputeAction")
											})]
										}),
										editable && entry.memory.status === "disputed" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
											type: "button",
											className: "dam-btn",
											disabled: busy,
											onClick: () => {
												update({ status: "candidate" }, true);
											},
											children: t("restoreAction")
										})
									]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
									className: "dam-body-section",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", { children: t(entry.memory.procedure ? "procedureLabel" : "bodyField") }), !editable ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
										className: "dam-note",
										children: t("projectNeedsSession")
									}) : currentBody === null ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
										className: "dam-note",
										role: "status",
										children: t("bodyLoading")
									}) : "failed" in currentBody ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: "dam-actions",
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
											className: "dam-note",
											children: t("bodyLoadFailed")
										}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
											type: "button",
											className: "dam-btn",
											onClick: () => {
												setReadRetry((n) => n + 1);
											},
											children: t("retry")
										})]
									}) : procedure === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [entry.memory.procedure && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
										className: "dam-danger-text",
										children: t("procedureFormatInvalid")
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("pre", {
										className: "dam-body",
										children: currentBody.body || "—"
									})] }) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("dl", {
										className: "dam-procedure-body",
										children: PROCEDURE_SECTIONS.map((section) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dt", { children: t(procedureLabels[section]) }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("dd", { children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("pre", {
											className: "dam-body",
											children: procedure[section]
										}) })] }, section))
									})]
								}),
								entry.memory.importedFrom && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									className: "dam-note",
									children: t("importedBadge")
								}),
								entry.group.indexText && !editable && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: "dam-btn dam-index-preview-button",
									"aria-haspopup": "dialog",
									onClick: () => {
										setShowDetail(true);
										setIndexPreviewKey(activeKey);
									},
									children: t("indexPreview")
								}), indexPreviewKey !== null && indexPreviewKey === activeKey && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(PanelDialog, {
									t,
									title: t("indexPreview"),
									wide: true,
									onClose: () => setIndexPreviewKey(null),
									children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("pre", {
										className: "dam-body dam-index-preview",
										tabIndex: 0,
										"aria-label": t("indexPreview"),
										children: entry.group.indexText
									})
								})] }),
								editable && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dam-inspector-actions",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: "dam-actions",
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
												type: "button",
												className: "dam-btn",
												disabled: busy || currentBody === null || "failed" in currentBody,
												onClick: beginEdit,
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Icon, {
													name: "edit",
													size: 14
												}), t("edit")]
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
												type: "button",
												className: "dam-btn",
												disabled: busy,
												onClick: () => {
													update({ pinned: !entry.memory.pinned }, true);
												},
												children: t(entry.memory.pinned ? "unpinAction" : "pinAction")
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
												type: "button",
												className: "dam-btn",
												disabled: busy,
												onClick: () => {
													update({ disabled: !entry.memory.disabled }, true);
												},
												children: t(entry.memory.disabled ? "unmuteAction" : "muteAction")
											}),
											entry.memory.status === "superseded" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
												type: "button",
												className: "dam-btn",
												disabled: busy,
												onClick: () => {
													update({
														status: "candidate",
														supersedes: ""
													}, true);
												},
												children: t("restoreAction")
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
												type: "button",
												className: "dam-btn dam-btn-quiet dam-danger-text",
												disabled: busy,
												onClick: () => {
													setDeleteKey(activeKey);
												},
												children: t("delete")
											})
										]
									}), deleteKey !== null && deleteKey === activeKey && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: "dam-delete-confirm",
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", { children: t("confirmDelete") }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											className: "dam-actions",
											children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
												type: "button",
												className: "dam-btn dam-btn-danger",
												disabled: busy,
												onClick: () => {
													act(() => del({
														name: entry.memory.name,
														scope: entry.group.scope,
														cwd: entryCwd
													}), t("deleteFailed")).then((success) => {
														if (success) {
															setSelectedKey(null);
															back();
														}
													});
												},
												children: t("delete")
											}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
												type: "button",
												className: "dam-btn",
												disabled: busy,
												onClick: () => {
													setDeleteKey(null);
												},
												children: t("cancel")
											})]
										})]
									})]
								})
							] })
						] })
					})]
				})
			] });
		}
		function MemoryEditor({ t, memory, body, effectiveTimeEditing, busy, onCancel, onSave }) {
			const [title, setTitle] = (0, react.useState)(memory.title ?? "");
			const [description, setDescription] = (0, react.useState)(memory.description);
			const [draft, setDraft] = (0, react.useState)(body);
			const [initialDays] = (0, react.useState)(() => {
				const remaining = Math.ceil(((memory.validUntilMs ?? 0) - Date.now()) / 864e5);
				return remaining > 0 ? String(remaining) : "";
			});
			const [days, setDays] = (0, react.useState)(initialDays);
			const [initialFrom] = (0, react.useState)(() => localDateTimeValue(memory.validFromMs));
			const [from, setFrom] = (0, react.useState)(initialFrom);
			const [invalidFrom, setInvalidFrom] = (0, react.useState)(false);
			const titleRef = (0, react.useRef)(null);
			(0, react.useEffect)(() => {
				titleRef.current?.focus();
			}, []);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("form", {
				className: "dam-editor",
				onSubmit: (event) => {
					event.preventDefault();
					if (busy || !description.trim()) return;
					const parsedDays = Number(days);
					if (days !== "" && !Number.isSafeInteger(parsedDays)) return;
					const validUntilMs = days === initialDays ? void 0 : days === "" ? 0 : Date.now() + parsedDays * 864e5;
					const timeChanged = effectiveTimeEditing && from !== initialFrom;
					const validFromMs = !timeChanged ? void 0 : from === "" ? 0 : parseLocalDateTime(from);
					const expiry = validUntilMs ?? memory.validUntilMs;
					if (timeChanged && (validFromMs === void 0 || validFromMs > Date.now() || validFromMs > 0 && expiry !== void 0 && expiry > 0 && validFromMs >= expiry)) {
						setInvalidFrom(true);
						return;
					}
					onSave({
						title: title.trim() || void 0,
						description: description.trim(),
						body: draft,
						...validUntilMs === void 0 ? {} : { validUntilMs },
						...validFromMs === void 0 ? {} : { validFromMs }
					});
				},
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", { children: [t("titleField"), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
						ref: titleRef,
						name: "title",
						autoComplete: "off",
						maxLength: 80,
						value: title,
						disabled: busy,
						onChange: (e) => {
							setTitle(e.target.value);
						}
					})] }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", { children: [t("descriptionField"), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("textarea", {
						name: "description",
						required: true,
						maxLength: 160,
						rows: 2,
						value: description,
						disabled: busy,
						onChange: (e) => {
							setDescription(e.target.value);
						}
					})] }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", { children: [t("bodyField"), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("textarea", {
						name: "body",
						rows: 7,
						value: draft,
						disabled: busy,
						onChange: (e) => {
							setDraft(e.target.value);
						}
					})] }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", { children: [t("validUntilField"), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
						name: "validity",
						type: "number",
						min: 1,
						step: 1,
						value: days,
						disabled: busy,
						placeholder: t(memory.expired ? "expiredBadge" : "validUntilNone"),
						title: t("validUntilHint"),
						onChange: (e) => {
							setDays(e.target.value);
						}
					})] }),
					effectiveTimeEditing && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", { children: [t("effectiveTimeLocal"), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
							name: "effective-from",
							type: "datetime-local",
							step: "0.001",
							value: from,
							disabled: busy,
							"aria-describedby": "dam-effective-time-help",
							"aria-invalid": invalidFrom || void 0,
							onChange: (event) => {
								setFrom(event.target.value);
								setInvalidFrom(false);
							}
						})] }),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							id: "dam-effective-time-help",
							className: "dam-note",
							children: t("effectiveTimeHelp")
						}),
						invalidFrom && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: "dam-danger-text",
							role: "alert",
							children: t("effectiveTimeInvalid")
						})
					] }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dam-actions",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "submit",
							className: "dam-btn dam-btn-primary",
							disabled: busy || !description.trim(),
							children: t("save")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: "dam-btn",
							disabled: busy,
							onClick: onCancel,
							children: t("cancel")
						})]
					})
				]
			});
		}
		// src/client/MemoryMaintenance.tsx
		const sections = [
			["queue", "queueTitle"],
			["expired", "maintenanceExpired"],
			["conflicts", "maintenanceConflicts"],
			["idle", "maintenanceIdle"],
			["links", "maintenanceLinks"],
			["suggestions", "dreamTitle"]
		];
		function MemoryMaintenance({ t, queue, health, workspaceCwd, revision, busy, onLocate, canLocate, canRenew, onRenew, dreamProposals, dreamApply, act }) {
			const [section, setSection] = (0, react.useState)("queue");
			const locate = (target, label = t("maintenanceInspect")) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
				type: "button",
				className: "dam-btn dam-btn-quiet",
				disabled: !canLocate(target) || busy,
				onClick: () => {
					onLocate(target);
				},
				children: [label, /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Icon, {
					name: "chevron",
					size: 13
				})]
			});
			const counts = {
				queue: queue.length,
				expired: health?.expired.length,
				conflicts: health?.conflicts.length,
				idle: health?.zombies.length,
				links: health?.deadLinks.length,
				suggestions: void 0
			};
			const queueOrder = section === "queue" ? queue.toSorted((a, b) => Number(b.memory.status === "disputed") - Number(a.memory.status === "disputed")) : [];
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dam-split dam-maintenance",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: "dam-split-nav",
					role: "group",
					"aria-label": t("maintenanceTab"),
					children: sections.map(([key, label]) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
						type: "button",
						className: "dam-split-option",
						"aria-pressed": section === key,
						"aria-controls": "dam-maintenance-content",
						onClick: () => setSection(key),
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t(label) }), counts[key] !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "dam-list-count",
							children: counts[key]
						})]
					}, key))
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					id: "dam-maintenance-content",
					className: "dam-maintenance-content",
					children: [
						section === "queue" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
							className: "dam-surface",
							"aria-labelledby": "dam-queue-title",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("header", {
								className: "dam-section-head",
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
									id: "dam-queue-title",
									children: t("queueTitle")
								})
							}), queueOrder.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: "dam-note dam-section-empty",
								children: t("queueEmpty")
							}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
								className: "dam-review-list",
								children: queueOrder.map(({ group, memory }) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("li", { children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: "dam-review-main",
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: "dam-review-name",
											children: entryTitle(memory)
										}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: "dam-note dam-ellipsize",
											children: groupName(group, workspaceCwd, t)
										})]
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)(MemoryStatus, {
										memory,
										t
									}),
									locate({
										name: memory.name,
										scope: group.scope,
										slug: group.slug
									})
								] }, entryKey(group, memory.name)))
							})]
						}),
						health === null && section !== "queue" && section !== "suggestions" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: "dam-note dam-section-empty",
							role: "status",
							children: t("actionUnavailable")
						}),
						health !== null && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
							section === "expired" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(CheckList, {
								label: t("maintenanceExpired"),
								count: health.expired.length,
								empty: t("healthNone"),
								children: health.expired.map((item) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("li", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dam-review-main",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dam-review-name",
										children: item.name
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dam-note",
										children: t("expiredAgo", { n: item.expiredDays })
									})]
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dam-actions",
									children: [canRenew(item) && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: "dam-btn",
										disabled: busy,
										onClick: () => {
											onRenew(item);
										},
										children: t("renewAction")
									}), locate(item)]
								})] }, JSON.stringify([
									item.scope,
									item.slug,
									item.name
								])))
							}),
							section === "conflicts" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(CheckList, {
								label: t("maintenanceConflicts"),
								count: health.conflicts.length,
								empty: t("healthNone"),
								children: health.conflicts.map(({ kind, a, b }, index) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("li", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dam-review-main",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
										className: "dam-review-name",
										children: [
											a.name,
											" / ",
											b.name
										]
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dam-note",
										children: t(kind === "cross-scope" ? "healthCrossScope" : "healthNearDup")
									})]
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dam-actions",
									children: [locate(a, t(a.scope === "user" ? "scopeUser" : "scopeProject")), locate(b, t(b.scope === "user" ? "scopeUser" : "scopeProject"))]
								})] }, JSON.stringify([
									a,
									b,
									index
								])))
							}),
							section === "idle" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(CheckList, {
								label: t("maintenanceIdle"),
								count: health.zombies.length,
								empty: t("healthNone"),
								children: health.zombies.map((item) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("li", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dam-review-main",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dam-review-name",
										children: item.name
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dam-note",
										children: t("maintenanceIdleMeta", { n: item.ageDays })
									})]
								}), locate(item)] }, JSON.stringify([
									item.scope,
									item.slug,
									item.name
								])))
							}),
							section === "links" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(CheckList, {
								label: t("maintenanceLinks"),
								count: health.deadLinks.length,
								empty: t("healthNone"),
								children: health.deadLinks.map((item) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("li", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dam-review-main",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dam-review-name",
										children: item.from
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", { children: item.target })]
								}), locate({
									name: item.from,
									scope: item.scope,
									slug: item.slug
								})] }, JSON.stringify([
									item.scope,
									item.slug,
									item.from,
									item.target
								])))
							})
						] }),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)(MaintenanceSuggestions, {
							t,
							revision,
							workspaceCwd,
							busy,
							visible: section === "suggestions",
							fetchSuggestions: dreamProposals,
							applySuggestion: dreamApply,
							act
						})
					]
				})]
			});
		}
		function CheckList({ label, count, empty, children }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: "dam-surface",
				"aria-labelledby": "dam-checklist-title",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("header", {
					className: "dam-section-head",
					children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
						id: "dam-checklist-title",
						children: label
					})
				}), count > 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
					className: "dam-review-list",
					children
				}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
					className: "dam-note dam-section-empty",
					children: empty
				})]
			});
		}
		function MaintenanceSuggestions({ t, revision, workspaceCwd, busy, visible, fetchSuggestions, applySuggestion, act }) {
			const [data, setData] = (0, react.useState)(null);
			const [failed, setFailed] = (0, react.useState)(false);
			const [confirmed, setConfirmed] = (0, react.useState)(null);
			(0, react.useEffect)(() => {
				let canceled = false;
				fetchSuggestions().then((result) => {
					if (!canceled) {
						setData(result);
						setFailed(false);
					}
				}).catch(() => {
					if (!canceled) setFailed(true);
				});
				return () => {
					canceled = true;
				};
			}, [fetchSuggestions, revision]);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: "dam-surface",
				"aria-labelledby": "dam-suggestions-title",
				hidden: !visible,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("header", {
					className: "dam-section-head",
					children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
						id: "dam-suggestions-title",
						children: t("dreamTitle")
					})
				}), failed ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
					className: "dam-note dam-section-empty",
					children: t("maintenanceProposalUnavailable")
				}) : data === null ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
					className: "dam-note dam-section-empty",
					role: "status",
					children: t("loading")
				}) : data.stale ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
					className: "dam-note dam-section-empty",
					children: t("dreamStale")
				}) : data.proposals.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
					className: "dam-note dam-section-empty",
					children: t("dreamEmpty")
				}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
					className: "dam-review-list",
					children: data.proposals.map((proposal) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("li", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dam-review-main",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: "dam-review-name",
								children: proposal.summary
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: "dam-note",
								children: proposal.reason
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", { children: proposal.targets.join(", ") })
						]
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
						type: "button",
						className: "dam-btn",
						disabled: busy || confirmed === proposal.id,
						onClick: () => {
							act(() => applySuggestion({
								id: proposal.id,
								cwd: workspaceCwd
							}), t("dreamFailed")).then((success) => {
								if (success) setConfirmed(proposal.id);
							});
						},
						children: confirmed === proposal.id ? t("dreamApplied") : t(proposal.kind === "merge" ? "dreamMerge" : proposal.kind === "promote" ? "dreamPromote" : "dreamRetire")
					})] }, proposal.id))
				})]
			});
		}
		// src/client/WorktreeReference.tsx
		function WorktreeReference(props) {
			const [open, setOpen] = (0, react.useState)(false);
			if (props.sessions.length === 0) return null;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
				type: "button",
				className: "dam-btn dam-reference-button",
				"aria-haspopup": "dialog",
				onClick: () => setOpen(true),
				children: props.t("worktreeMode")
			}), open && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(PanelDialog, {
				t: props.t,
				title: props.t("worktreeMode"),
				onClose: () => setOpen(false),
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(WorktreeForm, { ...props })
			})] });
		}
		function WorktreeForm({ t, sessions, getWorktreeReference, setWorktreeReference }) {
			const [sessionId, setSessionId] = (0, react.useState)(sessions[0]?.id ?? "");
			const [source, setSource] = (0, react.useState)("");
			const [result, setResult] = (0, react.useState)(null);
			const [busy, setBusy] = (0, react.useState)(false);
			const [error, setError] = (0, react.useState)(false);
			const receiver = sessions.find((session) => session.id === sessionId);
			const status = result?.sessionId === sessionId ? result.status : void 0;
			const candidates = status?.candidates ?? [];
			const active = status?.source;
			(0, react.useEffect)(() => {
				if (!sessionId) return;
				const request = new AbortController();
				getWorktreeReference(sessionId, request.signal).then((value) => {
					if (request.signal.aborted) return;
					setResult({
						sessionId,
						status: value
					});
					setSource(value.source ?? "");
				}).catch(() => {
					if (!request.signal.aborted) setError(true);
				});
				return () => request.abort();
			}, [getWorktreeReference, sessionId]);
			const save = async (next) => {
				if (!receiver || !status || busy) return;
				setBusy(true);
				setError(false);
				try {
					const response = await setWorktreeReference(receiver.id, next);
					if (!response.ok) throw new Error(String(response.status));
					setResult({
						sessionId,
						status: {
							...status,
							source: next,
							active: next !== null
						}
					});
					setSource(next ?? "");
				} catch {
					setError(true);
				} finally {
					setBusy(false);
				}
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dam-reference-form",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: "dam-note",
						children: t("worktreeHelp")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dam-reference-fields",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", { children: [t("referenceReceiver"), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
							className: "dam-select",
							value: receiver?.id ?? "",
							disabled: busy,
							onChange: (event) => {
								setResult(null);
								setSource("");
								setError(false);
								setSessionId(event.target.value);
							},
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
								value: "",
								children: t("referenceSelectSession")
							}), sessions.map((session) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("option", {
								value: session.id,
								children: [
									session.title ? `${session.title} · ` : "",
									session.cwd,
									" · ",
									session.id.slice(-8)
								]
							}, session.id))]
						})] }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", { children: [t("referenceSource"), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
							className: "dam-select",
							value: candidates.some((row) => row.slug === source) ? source : "",
							disabled: busy || !status?.canLink || candidates.length === 0,
							onChange: (event) => setSource(event.target.value),
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
								value: "",
								children: t("referenceSelectSource")
							}), candidates.map((row) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
								value: row.slug,
								children: row.cwd
							}, row.slug))]
						})] })]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dam-actions",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: "dam-btn dam-reference-allow",
							disabled: busy || !status?.canLink || !candidates.some((row) => row.slug === source),
							onClick: () => {
								save(source);
							},
							children: t("worktreeAllow")
						}), active && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: "dam-btn",
							disabled: busy,
							onClick: () => {
								save(null);
							},
							children: t("referenceRevoke")
						})]
					}),
					receiver && !status && !error && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: "dam-note",
						role: "status",
						children: t("loading")
					}),
					status && !status.canLink && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: "dam-note",
						children: t("worktreeDefaultOnly")
					}),
					status && !status.available && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: "dam-note",
						children: t("worktreeUnavailable")
					}),
					status?.available && candidates.length === 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: "dam-note",
						children: t("worktreeNoSources")
					}),
					active && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: "dam-note",
						role: "status",
						children: t(status?.active ? "worktreeActive" : "worktreeStale", { project: candidates.find((row) => row.slug === active)?.cwd ?? active })
					}),
					error && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: "dam-note",
						role: "alert",
						children: t("referenceFailed")
					})
				]
			});
		}
		// src/client/SessionMemoryControl.tsx
		const modes = [
			[
				"default",
				"sessionModeDefault",
				"sessionModeDefaultHelp"
			],
			[
				"workspace",
				"sessionModeWorkspace",
				"sessionModeWorkspaceHelp"
			],
			[
				"off",
				"sessionModeOff",
				"sessionModeOffHelp"
			]
		];
		function SessionMemoryControl({ t, sessions, getMode, setMode }) {
			const [open, setOpen] = (0, react.useState)(false);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
				type: "button",
				className: "dam-btn dam-reference-button",
				"aria-haspopup": "dialog",
				onClick: () => setOpen(true),
				children: t("sessionModeTitle")
			}), open && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(PanelDialog, {
				t,
				title: t("sessionModeTitle"),
				onClose: () => setOpen(false),
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(SessionMemoryForm, {
					t,
					sessions: sessions(),
					getMode,
					setMode
				})
			})] });
		}
		function SessionMemoryForm({ t, sessions, getMode, setMode }) {
			const [sessionId, setSessionId] = (0, react.useState)("");
			const [current, setCurrent] = (0, react.useState)(null);
			const [draft, setDraft] = (0, react.useState)("default");
			const [busy, setBusy] = (0, react.useState)(false);
			const [error, setError] = (0, react.useState)(null);
			const [saved, setSaved] = (0, react.useState)(false);
			(0, react.useEffect)(() => {
				if (!sessionId) return;
				const request = new AbortController();
				getMode(sessionId, request.signal).then((value) => {
					if (request.signal.aborted) return;
					setCurrent(value);
					setDraft(value.mode);
				}).catch(() => {
					if (!request.signal.aborted) setError("load");
				});
				return () => request.abort();
			}, [getMode, sessionId]);
			async function apply() {
				if (busy || !current?.editable || draft === current.mode) return;
				setBusy(true);
				setSaved(false);
				setError(null);
				try {
					const response = await setMode(sessionId, draft);
					if (response.status === 409) {
						const value = await getMode(sessionId, AbortSignal.timeout(5e3));
						setCurrent(value);
						setDraft(value.mode);
						return;
					}
					if (!response.ok) throw new Error(String(response.status));
					const value = await response.json();
					setCurrent(value);
					setDraft(value.mode);
					setSaved(true);
				} catch {
					setError("save");
				} finally {
					setBusy(false);
				}
			}
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("form", {
				className: "dam-reference-form",
				onSubmit: (event) => {
					event.preventDefault();
					apply();
				},
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: "dam-note",
						children: t("sessionModeHelp")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
						className: "dam-session-memory-picker",
						children: [t("referenceReceiver"), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
							className: "dam-select",
							value: sessionId,
							disabled: busy || sessions.length === 0,
							onChange: (event) => {
								setError(null);
								setSaved(false);
								setCurrent(null);
								setSessionId(event.target.value);
							},
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
								value: "",
								children: t("referenceSelectSession")
							}), sessions.map((session) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("option", {
								value: session.id,
								children: [
									session.title ? `${session.title} · ` : "",
									session.cwd,
									" · ",
									session.id.slice(-8)
								]
							}, session.id))]
						})]
					}),
					sessionId && current === null && error === null && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: "dam-note",
						role: "status",
						children: t("loading")
					}),
					current !== null && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("fieldset", {
						className: "dam-session-memory-modes",
						disabled: busy || !current.editable,
						"aria-label": t("sessionModeTitle"),
						children: modes.map(([value, label, help]) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
							type: "radio",
							name: "dam-session-mode",
							value,
							checked: draft === value,
							onChange: () => {
								setDraft(value);
								setSaved(false);
							}
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", { children: [t(label), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("small", {
							className: "dam-note",
							children: t(help)
						})] })] }, value))
					}), current.editable ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dam-actions",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "submit",
							className: "dam-btn dam-btn-primary",
							disabled: busy || draft === current.mode,
							children: t("save")
						}), saved && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: "dam-note",
							role: "status",
							children: t("sessionModeSaved")
						})]
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: "dam-note",
						role: "status",
						children: t("sessionModeLocked")
					})] }),
					error && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: "dam-danger-text",
						role: "alert",
						children: t(error === "load" ? "sessionModeOpenRequired" : "sessionModeSaveFailed")
					})
				]
			});
		}
		// src/client/MemoryPage.tsx
		const tabs = [
			["library", "libraryTab"],
			["activity", "activityTab"],
			["maintenance", "maintenanceTab"],
			["settings", "settingsTitle"]
		];
		function MemoryPage({ t, list, adoptLegacy, referenceSessions, getWorktreeReference, setWorktreeReference, getSessionMemoryMode, setSessionMemoryMode, search, read, write, del, currentCwd, importScan, importApply, auditStats, healthReport, exportAgents, configGet, configSet, dreamProposals, dreamApply, renderHubPrefs }) {
			const [data, setData] = (0, react.useState)(null);
			const [stats, setStats] = (0, react.useState)(null);
			const [health, setHealth] = (0, react.useState)(null);
			const [settings, setSettings] = (0, react.useState)(null);
			const [tab, setTab] = (0, react.useState)("library");
			const [target, setTarget] = (0, react.useState)(null);
			const [error, setError] = (0, react.useState)(false);
			const [busy, setBusy] = (0, react.useState)(false);
			const [refreshing, setRefreshing] = (0, react.useState)(true);
			const [editing, setEditing] = (0, react.useState)(false);
			const [importOpen, setImportOpen] = (0, react.useState)(false);
			const [notice, setNotice] = (0, react.useState)(null);
			const rootRef = (0, react.useRef)(null);
			const refreshId = (0, react.useRef)(0);
			const busyRef = (0, react.useRef)(false);
			const load = (0, react.useCallback)(async () => {
				const revision = ++refreshId.current;
				const workspaceCwd = currentCwd();
				const isCurrent = () => refreshId.current === revision;
				setRefreshing(true);
				await Promise.allSettled([
					list().then((library) => {
						if (!isCurrent()) return;
						setData({
							groups: library.groups,
							budget: library.maxBytes,
							netBudget: library.budgetBytes ?? library.maxBytes,
							importCount: library.claudeImportPending ?? 0,
							workspaceCwd,
							revision,
							effectiveTimeEditing: library.effectiveTimeEditing === true,
							sessionMemoryModes: library.sessionMemoryModes === true,
							worktreeReferences: library.worktreeReferences === true,
							legacyProject: library.legacyProject ?? null
						});
						setError(false);
					}).catch(() => {
						if (isCurrent()) setError(true);
					}),
					auditStats().then((audit) => {
						if (isCurrent()) setStats(audit);
					}),
					healthReport().then((report) => {
						if (isCurrent()) setHealth(report);
					}),
					configGet().then((config) => {
						if (isCurrent()) setSettings(config);
					})
				]);
				if (isCurrent()) setRefreshing(false);
			}, [
				list,
				currentCwd,
				auditStats,
				healthReport,
				configGet
			]);
			(0, react.useEffect)(() => {
				load();
				return () => {
					refreshId.current++;
				};
			}, [load]);
			(0, react.useEffect)(() => {
				rootRef.current?.scrollTo({ top: 0 });
			}, [tab]);
			const act = async (request, failure = t("saveFailed")) => {
				if (busyRef.current) return false;
				busyRef.current = true;
				setBusy(true);
				setNotice(null);
				try {
					const response = await request();
					if (!response.ok) throw new Error(String(response.status));
					await load();
					return true;
				} catch {
					setNotice({
						text: failure,
						error: true
					});
					return false;
				} finally {
					busyRef.current = false;
					setBusy(false);
				}
			};
			const find = (target) => {
				const candidates = (data?.groups ?? []).filter((group) => group.scope === target.scope && (target.slug === void 0 || group.slug === target.slug)).flatMap((group) => group.memories.filter((memory) => memory.name === target.name).map((memory) => ({
					group,
					memory
				})));
				return candidates.length === 1 ? candidates[0] : null;
			};
			const locate = (record) => {
				if (editing) {
					setTab("library");
					setNotice({ text: t("keepEditing") });
					return;
				}
				const entry = find(record);
				if (!entry) return;
				setTarget(entry);
				setTab("library");
				rootRef.current?.scrollTo({ top: 0 });
			};
			const canRenew = (record) => {
				const entry = find(record);
				return entry?.group.scope === "user" || entry?.group.current === true && data?.workspaceCwd !== void 0;
			};
			const renew = async (record) => {
				const entry = find(record);
				if (!entry || !canRenew(record)) return;
				const { group, memory } = entry;
				const key = {
					name: memory.name,
					scope: group.scope,
					cwd: group.scope === "project" ? data?.workspaceCwd : void 0
				};
				await act(async () => write({
					...key,
					title: memory.title,
					description: memory.description,
					type: memory.type,
					body: (await read(key)).body,
					pinned: memory.pinned,
					disabled: memory.disabled,
					status: memory.status,
					validUntilMs: Date.now() + 7776e6
				}), t("renewFailed"));
			};
			const copyLegacy = async (cwd, slug) => {
				if (currentCwd() !== cwd || editing) return;
				let result;
				if (await act(async () => {
					const response = await adoptLegacy(cwd, slug);
					if (response.ok) result = await response.json();
					return response;
				}, t("legacyAdoptFailed")) && result !== void 0) setNotice({ text: t("legacyAdopted", {
					copied: result.copied,
					conflicts: result.conflicts.length,
					skipped: result.skipped
				}) });
			};
			const queue = data?.groups.filter((group) => !group.legacy).flatMap((group) => group.memories.filter((memory) => memory.status === "candidate" || memory.status === "disputed").map((memory) => ({
				group,
				memory
			}))) ?? [];
			const copy = () => {
				exportAgents().then((result) => navigator.clipboard.writeText(result.content)).then(() => {
					setNotice({ text: t("exportDone") });
				}).catch(() => {
					setNotice({
						text: t("exportFailed"),
						error: true
					});
				});
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				className: "dam-root",
				ref: rootRef,
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "dam-shell",
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("header", {
							className: "dam-header",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h1", { children: t("title") }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dam-header-actions",
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: "dam-icon-btn",
										title: t("refresh"),
										"aria-label": t("refresh"),
										disabled: busy || refreshing,
										onClick: () => {
											setNotice(null);
											load();
										},
										children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Icon, { name: "refresh" })
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
										type: "button",
										className: "dam-btn dam-btn-quiet",
										title: t("exportTip"),
										disabled: busy,
										onClick: copy,
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Icon, {
											name: "upload",
											size: 15
										}), t("exportShort")]
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
										type: "button",
										className: "dam-btn",
										disabled: busy || editing,
										onClick: () => {
											setImportOpen(true);
										},
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Icon, {
												name: "download",
												size: 15
											}),
											t("importShort"),
											data !== null && data.importCount > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: "dam-action-count",
												title: t("importHint", { n: data.importCount }),
												children: data.importCount
											})
										]
									})
								]
							})]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("nav", {
							className: "dam-tabs",
							role: "tablist",
							"aria-label": t("panel"),
							children: tabs.map(([key, label], index) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
								type: "button",
								className: "dam-tab",
								id: `dam-tab-${key}`,
								role: "tab",
								"aria-selected": tab === key,
								"aria-controls": `dam-pane-${key}`,
								tabIndex: tab === key ? 0 : -1,
								onClick: () => {
									setNotice(null);
									setTab(key);
								},
								onKeyDown: (event) => {
									const length = tabs.length;
									const next = event.key === "ArrowRight" ? (index + 1) % length : event.key === "ArrowLeft" ? (index + length - 1) % length : event.key === "Home" ? 0 : event.key === "End" ? length - 1 : null;
									if (next === null) return;
									event.preventDefault();
									const nextTab = tabs[next][0];
									setNotice(null);
									setTab(nextTab);
									document.getElementById(`dam-tab-${nextTab}`)?.focus();
								},
								children: [t(label), key === "maintenance" && queue.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: "dam-tab-count",
									children: queue.length
								})]
							}, key))
						}),
						notice && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "dam-notice",
							role: notice.error ? "alert" : "status",
							"data-error": notice.error ? "true" : void 0,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: notice.text }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: "dam-icon-btn",
								"aria-label": t("dismissAction"),
								onClick: () => {
									setNotice(null);
								},
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Icon, {
									name: "close",
									size: 14
								})
							})]
						}),
						error && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "dam-notice",
							role: "alert",
							"data-error": "true",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("error") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: "dam-btn",
								disabled: refreshing,
								onClick: () => {
									load();
								},
								children: t("retry")
							})]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("section", {
							className: "dam-pane",
							id: "dam-pane-library",
							"aria-labelledby": "dam-tab-library",
							role: "tabpanel",
							hidden: tab !== "library",
							children: data === null ? refreshing && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: "dam-note",
								role: "status",
								children: t("loading")
							}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(IndexBudget, {
									t,
									data
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dam-library-utilities",
									children: [
										data.legacyProject?.state === "available" && data.workspaceCwd && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(LegacyAdoption, {
											t,
											cwd: data.workspaceCwd,
											slug: data.legacyProject.slug,
											disabled: busy || editing,
											onCopy: copyLegacy
										}, data.workspaceCwd),
										data.sessionMemoryModes && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(SessionMemoryControl, {
											t,
											sessions: referenceSessions,
											getMode: getSessionMemoryMode,
											setMode: setSessionMemoryMode
										}),
										data.worktreeReferences && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(WorktreeReference, {
											t,
											sessions: referenceSessions(),
											getWorktreeReference,
											setWorktreeReference
										})
									]
								}),
								data.legacyProject?.state === "claimed" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									className: "dam-note",
									children: t("legacyClaimed")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(MemoryLibrary, {
									t,
									groups: data.groups,
									workspaceCwd: data.workspaceCwd,
									revision: data.revision,
									active: tab === "library",
									busy,
									target,
									effectiveTimeEditing: data.effectiveTimeEditing,
									search,
									read,
									write,
									del,
									act,
									onImport: () => {
										if (!editing && !busy) setImportOpen(true);
									},
									onEditing: setEditing
								})
							] })
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("section", {
							className: "dam-pane",
							id: "dam-pane-activity",
							"aria-labelledby": "dam-tab-activity",
							role: "tabpanel",
							hidden: tab !== "activity",
							children: stats === null ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: "dam-note",
								role: "status",
								children: t(refreshing ? "loading" : "actionUnavailable")
							}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(MemoryActivity, {
								t,
								stats,
								groups: data?.groups ?? [],
								budget: data?.budget ?? 0,
								active: tab === "activity",
								loadWorkspace: auditStats,
								onLocate: locate,
								canLocate: (target) => find(target) !== null
							})
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("section", {
							className: "dam-pane",
							id: "dam-pane-maintenance",
							"aria-labelledby": "dam-tab-maintenance",
							role: "tabpanel",
							hidden: tab !== "maintenance",
							children: data === null ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: "dam-note",
								role: "status",
								children: t(refreshing ? "loading" : "actionUnavailable")
							}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(MemoryMaintenance, {
								t,
								queue,
								health,
								workspaceCwd: data.workspaceCwd,
								revision: data.revision,
								busy,
								onLocate: locate,
								canLocate: (record) => find(record) !== null,
								canRenew,
								onRenew: renew,
								dreamProposals,
								dreamApply,
								act
							})
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("section", {
							className: "dam-pane",
							id: "dam-pane-settings",
							"aria-labelledby": "dam-tab-settings",
							role: "tabpanel",
							hidden: tab !== "settings",
							children: renderHubPrefs ? renderHubPrefs() : null
						}),
						importOpen && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ClaudeImport, {
							t,
							scan: importScan,
							apply: importApply,
							reload: load,
							configGet,
							configSet,
							onClose: () => {
								setImportOpen(false);
							}
						})
					]
				})
			});
		}
		function IndexBudget({ t, data }) {
			const [open, setOpen] = (0, react.useState)(false);
			const groups = data.groups.filter((group) => (group.current || group.scope === "user") && group.indexBytes > 0);
			const size = groups.reduce((sum, group) => sum + group.indexBytes, 0);
			const fixed = size === 0 ? 0 : Math.max(0, data.budget - data.netBudget);
			const over = Math.max(0, size + fixed - data.budget);
			const budget = Math.max(1, data.budget);
			const fixedPct = Math.min(100, fixed * 100 / budget);
			const contentPct = Math.min(100 - fixedPct, size * 100 / budget);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
				type: "button",
				className: "dam-index-usage",
				"aria-haspopup": "dialog",
				onClick: () => setOpen(true),
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: "dam-index-label",
						children: t("indexEstimate")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
						className: "dam-index-meter",
						"aria-hidden": "true",
						"data-over": over > 0 ? "true" : void 0,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("i", { style: { width: `${contentPct}%` } }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("i", { style: { width: `${fixedPct}%` } })]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
						className: "dam-index-size",
						children: [
							formatBytes(size + fixed),
							" / ",
							formatBytes(data.budget)
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Icon, {
						name: "chevron",
						size: 14
					})
				]
			}), open && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(PanelDialog, {
				t,
				title: t("indexEstimate"),
				wide: true,
				onClose: () => setOpen(false),
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "dam-index-body",
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: "dam-note",
							children: t("indexNote")
						}),
						groups.length === 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: "dam-note",
							children: t("indexNoRows")
						}),
						over > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: "dam-danger-text",
							children: t("overBudget", { bytes: formatBytes(over) })
						}),
						fixed > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
							className: "dam-note",
							children: [
								t("fixedAllowance"),
								" ",
								formatBytes(fixed)
							]
						}),
						groups.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(IndexContents, {
							t,
							groups,
							workspaceCwd: data.workspaceCwd
						})
					]
				})
			})] });
		}
		function IndexContents({ t, groups, workspaceCwd }) {
			const [selectedKey, setSelectedKey] = (0, react.useState)(null);
			const selected = groups.find((group) => group.key === selectedKey) ?? groups[0];
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dam-split dam-index-split",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: "dam-split-nav",
					role: "group",
					"aria-label": t("scopeFilter"),
					children: groups.map((group) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
						type: "button",
						className: "dam-split-option",
						"aria-pressed": group.key === selected.key,
						onClick: () => setSelectedKey(group.key),
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: groupName(group, workspaceCwd, t) }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "dam-index-size",
							children: formatBytes(group.indexBytes)
						})]
					}, group.key))
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("pre", {
					className: "dam-body dam-index-preview",
					tabIndex: 0,
					"aria-label": t("indexPreview"),
					children: selected.indexText ?? "—"
				}, selected.key)]
			});
		}
		function LegacyAdoption({ t, cwd, slug, disabled, onCopy }) {
			const [open, setOpen] = (0, react.useState)(false);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
				type: "button",
				className: "dam-btn dam-legacy-button",
				"aria-haspopup": "dialog",
				disabled,
				onClick: () => setOpen(true),
				children: t("legacyAdoptReview")
			}), open && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(PanelDialog, {
				t,
				title: t("legacyAdoptReview"),
				onClose: () => setOpen(false),
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "dam-index-body",
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: "dam-note",
						children: t("legacyAdoptDetails", {
							cwd,
							slug
						})
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
						type: "button",
						className: "dam-btn dam-btn-primary",
						disabled,
						onClick: () => {
							setOpen(false);
							onCopy(cwd, slug);
						},
						children: t("legacyAdoptConfirm")
					})]
				})
			})] });
		}
		// src/client/panel-style.ts
		/** 页面与面板底色沿用 DSH，记忆类型、状态和图表使用独立强调色。 */
		const PANEL_CSS = `
.dam-root {
  --dam-bg: var(--dsw-alias-bg-base, #f8f9fb);
  --dam-surface: var(--dsw-alias-bg-layer-1, #fff);
  --dam-soft: var(--dsw-alias-bg-layer-2, #eff2f6);
  --dam-ink: var(--dsw-alias-label-primary, #17222f);
  --dam-muted: var(--dsw-alias-label-secondary, #536174);
  --dam-line: var(--dsw-alias-border-l1, #dce2ea);
  --dam-line-strong: var(--dsw-alias-border-l2, #bfc9d6);
  --dam-accent: var(--dsw-alias-brand-primary, #315fb3);
  --dam-warn: var(--dsw-alias-state-warn-primary, #b17227);
  --dam-danger: var(--dsw-alias-state-error-primary, #bc4044);
  --dam-hover: var(--dsw-alias-interactive-bg-hover, #edf1f7);
  --dam-selected: color-mix(in srgb, var(--dam-surface) 88%, var(--dam-accent));
  --dam-green: #21654e;
  --dam-on-green: #fff;
  --dam-blue: #2e5a83;
  --dam-on-blue: #fff;
  --dam-plum: #6e4887;
  --dam-on-plum: #fff;
  --dam-clay: #963f31;
  --dam-gold: #815016;
  --dam-chart-fill: #4b7b96;
  --dam-chart-cut: #b4583e;
  color: var(--dam-ink);
  width: 100%;
  height: 100%;
  overflow: auto;
  container-type: inline-size;
  scrollbar-width: thin;
}
:where(body[data-ds-dark-theme]) .dam-root {
  --dam-green: #8cd7b4;
  --dam-on-green: #17352a;
  --dam-blue: #a3c7eb;
  --dam-on-blue: #172c42;
  --dam-plum: #d0b1e7;
  --dam-on-plum: #271631;
  --dam-clay: #f4a391;
  --dam-gold: #efc385;
  --dam-chart-fill: #6d9db9;
  --dam-chart-cut: #df8a70;
}
.dam-root *, .dam-root *::before, .dam-root *::after { box-sizing: border-box; }
.dam-shell {
  width: 100%;
  max-width: 1300px;
  padding: 28px clamp(14px, 3.1cqi, 42px) 36px;
  margin-inline: auto;
  font-size: 13px;
  line-height: 1.55;
}
.dam-shell h1, .dam-shell h2, .dam-shell h3, .dam-shell h4, .dam-shell p { margin: 0; }
.dam-shell h1 { font-size: 27px; line-height: 1.24; font-weight: 650; letter-spacing: -0.02em; }
.dam-shell h2 { font-size: 16px; line-height: 1.4; font-weight: 620; }
.dam-shell h3 { font-size: 13px; line-height: 1.45; font-weight: 620; }
.dam-shell h4 { font-size: 12px; line-height: 1.45; font-weight: 620; }
.dam-shell :is(button, input, textarea, select) { font: inherit; }
.dam-shell :is(button, a, input, textarea, select, [tabindex="0"]):focus-visible {
  outline: 2px solid var(--dam-accent);
  outline-offset: 2px;
}
.dam-shell button { cursor: pointer; touch-action: manipulation; }
.dam-shell button:disabled { cursor: default; opacity: .5; }
.dam-shell [hidden] { display: none !important; }
.dam-shell svg { flex: none; }
.dam-note { color: var(--dam-muted); font-size: 12px; overflow-wrap: anywhere; }
.dam-ellipsize { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dam-danger-text { color: var(--dam-danger) !important; }
.dam-pane { min-width: 0; padding-top: 18px; }
.dam-header, .dam-section-head, .dam-event-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.dam-header { min-height: 42px; flex-wrap: wrap; }
.dam-header-actions, .dam-actions { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.dam-btn, .dam-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 34px;
  padding: 5px 10px;
  border: 1px solid var(--dam-line-strong);
  border-radius: 6px;
  background: var(--dam-surface);
  color: var(--dam-ink);
  white-space: nowrap;
}
.dam-icon-btn { width: 34px; padding: 0; background: transparent; border-color: transparent; color: var(--dam-muted); }
.dam-btn:not(:disabled):hover, .dam-icon-btn:not(:disabled):hover { background: var(--dam-hover); }
.dam-btn-quiet { background: transparent; border-color: transparent; }
.dam-btn-primary {
  background: var(--dam-accent);
  border-color: var(--dam-accent);
  color: var(--dsw-alias-label-inverse, #fff);
  font-weight: 600;
}
.dam-btn-primary:not(:disabled):hover { background: color-mix(in srgb, var(--dam-accent) 89%, var(--dam-ink)); }
.dam-btn-danger { color: var(--dam-danger); border-color: color-mix(in srgb, var(--dam-danger) 55%, var(--dam-line)); }
.dam-btn-danger:not(:disabled):hover { background: color-mix(in srgb, var(--dam-danger) 10%, var(--dam-surface)); }
.dam-text-action {
  border: 0;
  padding: 1px 0;
  background: transparent;
  color: var(--dam-accent);
  text-align: left;
  text-decoration: underline;
  text-underline-offset: 3px;
  overflow-wrap: anywhere;
}
.dam-action-count, .dam-tab-count, .dam-list-count {
  font-variant-numeric: tabular-nums;
  font-size: 11px;
  min-width: 18px;
  text-align: center;
  padding-inline: 4px;
  border-radius: 4px;
  color: var(--dam-muted);
  background: var(--dam-soft);
}
.dam-tabs {
  display: flex;
  gap: 20px;
  border-bottom: 1px solid var(--dam-line-strong);
  margin-top: 13px;
  overflow-x: auto;
  scrollbar-width: thin;
}
.dam-tab {
  display: flex;
  align-items: center;
  gap: 7px;
  min-height: 41px;
  padding: 0 4px;
  white-space: nowrap;
  color: var(--dam-muted);
  background: transparent;
  border: 0;
  border-bottom: 2px solid transparent;
}
#dam-tab-library { --dam-tab-ink: var(--dam-green); }
#dam-tab-activity { --dam-tab-ink: var(--dam-blue); }
#dam-tab-maintenance { --dam-tab-ink: var(--dam-clay); }
#dam-tab-settings { --dam-tab-ink: var(--dam-plum); }
.dam-tab:is(:hover, [aria-selected="true"]) { color: var(--dam-tab-ink, var(--dam-ink)); }
.dam-tab[aria-selected="true"] { border-bottom-color: var(--dam-tab-ink, var(--dam-accent)); font-weight: 620; }
.dam-tab-count { color: var(--dam-clay); }
.dam-tab:focus-visible { outline-offset: -3px; }
.dam-notice {
  margin-top: 12px;
  padding: 3px 6px 3px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  border: 1px solid var(--dam-line);
  border-radius: 6px;
  overflow-wrap: anywhere;
  background: var(--dam-surface);
}
.dam-notice[data-error] { border-inline-start: 3px solid var(--dam-danger); }
.dam-library-tools { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; flex-wrap: wrap; }
.dam-shell .dam-search-status { margin-bottom: 10px; }
.dam-search {
  flex: 1 1 250px;
  min-width: 0;
  min-height: 36px;
  display: flex;
  align-items: center;
  gap: 9px;
  padding-inline: 11px 4px;
  border: 1px solid var(--dam-line-strong);
  border-radius: 6px;
  color: var(--dam-muted);
  background: var(--dam-surface);
}
.dam-search:focus-within { border-color: var(--dam-accent); }
.dam-search input {
  min-width: 0;
  flex: 1;
  height: 34px;
  background: transparent;
  color: var(--dam-ink);
  border: 0;
  padding: 0;
}
.dam-search input::placeholder { color: var(--dam-muted); }
.dam-search input::-webkit-search-cancel-button { appearance: none; }
.dam-search .dam-icon-btn { min-height: 28px; width: 28px; }
.dam-event-timeline { margin: 0 0 12px; }
.dam-event-timeline h3 { margin: 0 0 7px; font-size: 13px; color: var(--dam-ink); }
.dam-event-months { display: flex; flex-wrap: wrap; gap: 6px; }
.dam-event-month { position: relative; overflow: hidden; padding-bottom: 6px; font-variant-numeric: tabular-nums; }
.dam-event-month[aria-pressed="true"] { color: var(--dam-ink); border-color: var(--dam-plum); background: var(--dam-selected); }
.dam-event-month-bar { position: absolute; inset: auto auto 0 0; height: 3px; background: var(--dam-plum); pointer-events: none; }
.dam-filters { display: flex; flex-wrap: wrap; gap: 7px; min-width: 0; }
.dam-select {
  min-height: 36px;
  max-width: min(100%, 190px);
  padding: 4px 8px;
  background: var(--dam-surface);
  border: 1px solid var(--dam-line-strong);
  border-radius: 6px;
  color: var(--dam-ink);
  text-overflow: ellipsis;
}
.dam-library-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.19fr) minmax(300px, 1fr);
  align-items: start;
  min-height: 405px;
  background: var(--dam-surface);
  border: 1px solid var(--dam-line-strong);
  border-radius: 8px;
}
.dam-record-list { align-self: stretch; min-width: 0; border-inline-end: 1px solid var(--dam-line); }
.dam-record-columns, .dam-record {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 84px 42px;
  align-items: center;
  gap: 12px;
  padding-inline: 14px;
  text-align: left;
}
.dam-record-columns {
  min-height: 40px;
  color: var(--dam-muted);
  font-size: 12px;
  border-block-end: 1px solid var(--dam-line);
}
.dam-record-columns div { display: flex; align-items: baseline; flex-wrap: wrap; column-gap: 9px; }
.dam-record-columns > :last-child { text-align: right; }
.dam-record-group-head {
  display: flex;
  align-items: center;
  gap: 7px;
  min-height: 36px;
  padding: 5px 14px;
  background: var(--dam-soft);
  color: var(--dam-ink);
  border-block-end: 1px solid var(--dam-line);
}
.dam-record-group-head svg { color: var(--dam-blue); }
.dam-record-group-head[data-scope="current"] svg { color: var(--dam-green); }
.dam-record-group-head[data-scope="user"] svg { color: var(--dam-plum); }
.dam-group-caption { color: var(--dam-muted); }
.dam-group-caption { white-space: nowrap; font-size: 11px; font-weight: 400; }
.dam-records, .dam-review-list { list-style: none; padding: 0; margin: 0; }
.dam-records li { content-visibility: auto; contain-intrinsic-block-size: auto 57px; }
.dam-record {
  position: relative;
  width: 100%;
  min-height: 57px;
  padding-block: 7px;
  color: var(--dam-ink);
  background: transparent;
  border: 0;
  border-block-end: 1px solid var(--dam-line);
  border-radius: 0;
}
:is(.dam-record, .dam-inspector-kind)[data-kind="project"] { --dam-kind-ink: var(--dam-green); }
:is(.dam-record, .dam-inspector-kind)[data-kind="user"] { --dam-kind-ink: var(--dam-plum); }
:is(.dam-record, .dam-inspector-kind)[data-kind="feedback"] { --dam-kind-ink: var(--dam-clay); }
:is(.dam-record, .dam-inspector-kind)[data-kind="reference"] { --dam-kind-ink: var(--dam-blue); }
.dam-record:not(:disabled):hover { background: var(--dam-hover); }
.dam-record[aria-current="true"] { background: var(--dam-selected); box-shadow: inset 2px 0 var(--dam-kind-ink, var(--dam-accent)); }
.dam-record:focus-visible { outline-offset: -3px; }
.dam-record-main { min-width: 0; }
.dam-record-title, .dam-record-summary { display: flex; align-items: center; gap: 7px; min-width: 0; }
.dam-record-title { font-size: 13px; font-weight: 610; }
.dam-record-title svg { color: var(--dam-muted); }
.dam-record-summary { margin-top: 1px; color: var(--dam-muted); font-size: 11.5px; }
.dam-record-kind, .dam-inspector-kind {
  flex: none;
  padding-inline: 4px;
  border-radius: 3px;
  color: var(--dam-kind-ink, var(--dam-muted));
  background: color-mix(in srgb, currentColor 9%, transparent);
  font-weight: 600;
}
.dam-record-reads, .dam-index-size { color: var(--dam-muted); font-variant-numeric: tabular-nums; }
.dam-record-reads { text-align: right; }
:is(.dam-state, .dam-evidence-box)[data-state="candidate"], .dam-state[data-state="expired"] { --dam-state-ink: var(--dam-gold); }
:is(.dam-state, .dam-evidence-box)[data-state="disputed"] { --dam-state-ink: var(--dam-clay); }
:is(.dam-state, .dam-evidence-box)[data-state="verified"] { --dam-state-ink: var(--dam-green); }
.dam-state[data-state="superseded"] { --dam-state-ink: var(--dam-plum); }
.dam-state { display: inline-flex; align-items: baseline; gap: 6px; color: var(--dam-state-ink, var(--dam-muted)); font-size: 12px; white-space: nowrap; }
.dam-state::before { content: ''; width: 6px; height: 6px; flex: none; border-radius: 50%; background: var(--dam-state-ink, var(--dam-line-strong)); align-self: center; }
.dam-inspector {
  position: sticky;
  top: 8px;
  max-height: calc(100dvh - 28px);
  overflow: auto;
  min-width: 0;
  padding: 17px 19px 19px;
  scrollbar-width: thin;
}
.dam-back { display: none; margin: -5px 0 9px -6px; }
.dam-inspector-head { overflow-wrap: anywhere; }
.dam-inspector-location { display: flex; align-items: center; gap: 7px; margin-bottom: 9px; color: var(--dam-muted); font-size: 12px; }
.dam-inspector-head h2 { font-size: 20px; line-height: 1.35; letter-spacing: -.01em; }
.dam-inspector-head p { margin-top: 5px; color: var(--dam-muted); }
.dam-record-facts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 9px 14px; margin: 15px 0; padding: 11px 0; border-block: 1px solid var(--dam-line); }
.dam-record-facts dt, .dam-event-metrics dt { color: var(--dam-muted); font-size: 11px; }
.dam-record-facts dd, .dam-event-metrics dd { margin: 1px 0 0; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.dam-detail-states { display: flex; flex-wrap: wrap; gap: 3px 9px; }
.dam-evidence-box {
  padding: 11px 13px;
  border-inline-start: 2px solid var(--dam-state-ink, var(--dam-line-strong));
  background: var(--dam-soft);
  margin-bottom: 15px;
}
.dam-evidence-box h3 { color: var(--dam-state-ink, var(--dam-ink)); }
.dam-evidence-box .dam-btn-primary {
  background: var(--dam-green);
  border-color: var(--dam-green);
  color: var(--dam-on-green);
}
.dam-evidence-box .dam-btn-primary:not(:disabled):hover { background: color-mix(in srgb, var(--dam-green) 89%, var(--dam-ink)); }
.dam-evidence-box blockquote { margin: 7px 0; overflow-wrap: anywhere; }
.dam-evidence-box p + p { margin-top: 6px; }
.dam-evidence-box .dam-actions, .dam-evidence-box > button { margin-top: 10px; }
.dam-evidence-source { display: flex; align-items: baseline; gap: 8px; color: var(--dam-muted); font-size: 11px; }
.dam-evidence-source code { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dam-body-section h3 { margin-bottom: 7px; }
.dam-body {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: inherit;
  font-size: 13px;
  line-height: 1.62;
  margin: 5px 0 0;
}
.dam-inspector-actions { margin-top: 16px; border-block-start: 1px solid var(--dam-line); padding-top: 12px; }
.dam-delete-confirm { margin-top: 11px; padding: 10px 12px; border: 1px solid var(--dam-line); border-inline-start: 2px solid var(--dam-danger); }
.dam-delete-confirm p { margin-bottom: 7px; }
.dam-editor { display: grid; gap: 11px; margin-top: 15px; }
.dam-editor label { display: grid; gap: 5px; }
.dam-editor :is(input, textarea) {
  width: 100%;
  min-height: 34px;
  padding: 6px 8px;
  color: var(--dam-ink);
  border: 1px solid var(--dam-line-strong);
  border-radius: 6px;
  background: var(--dam-surface);
}
.dam-editor textarea { resize: vertical; }
.dam-empty { display: grid; justify-items: start; gap: 7px; min-height: 158px; padding: 27px 19px; border: 1px solid var(--dam-line); border-radius: 8px; }
.dam-empty p { color: var(--dam-muted); }
.dam-index-usage {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  margin-bottom: 12px;
  padding: 8px 11px;
  min-height: 36px;
  color: var(--dam-ink);
  border: 1px solid var(--dam-line);
  border-radius: 6px;
  background: transparent;
  text-align: start;
}
.dam-index-usage:hover { background: var(--dam-hover); }
.dam-index-label { flex: none; font-size: 12px; }
.dam-index-size { font-size: 12px; white-space: nowrap; }
.dam-index-meter {
  flex: 1;
  height: 5px;
  overflow: hidden;
  background: var(--dam-line);
  border-radius: 2px;
  display: flex;
}
.dam-index-meter i { height: 100%; background: var(--dam-accent); }
.dam-index-meter i + i { background: var(--dam-line-strong); }
.dam-index-meter[data-over] i:first-child { background: var(--dam-warn); }
.dam-index-body { display: grid; gap: 9px; }
.dam-index-body > button { justify-self: start; }
.dam-index-preview { padding: 10px; background: var(--dam-soft); border-radius: 6px; max-block-size: min(54dvh, 600px); overflow: auto; }
.dam-index-preview-button { margin-top: 8px; }
.dam-history-button { margin: 0 0 12px; }
.dam-history-date { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
.dam-history-date input { min-height: 34px; max-width: 100%; padding: 4px 7px; border: 1px solid var(--dam-line-strong); border-radius: 6px; background: var(--dam-surface); color: var(--dam-ink); }
.dam-shell .dam-history-result { margin-bottom: 12px; }
.dam-history-issues { margin: 0 0 12px; padding: 8px 12px 8px 28px; border-inline-start: 2px solid var(--dam-warn); }
.dam-history-version { display: grid; justify-items: start; gap: 8px; min-width: 0; padding: 8px 10px; }
.dam-history-version .dam-evidence-box { width: 100%; margin: 0; }
.dam-procedure-body { display: grid; gap: 8px; margin: 0; }
.dam-procedure-body > div { padding: 8px 10px; border: 1px solid var(--dam-line); border-radius: 6px; }
.dam-procedure-body dt { color: var(--dam-clay); font-weight: 600; }
.dam-procedure-body dd { margin: 0; min-width: 0; }
.dam-history-split .dam-split-option { flex-wrap: wrap; }
.dam-library-utilities { display: flex; flex-wrap: wrap; gap: 7px; }
.dam-library-utilities:not(:empty) { margin-bottom: 12px; }
.dam-legacy-button { color: var(--dam-gold); }
.dam-reference-button { color: var(--dam-blue); }
.dam-reference-form, .dam-reference-fields label { display: grid; gap: 8px; min-width: 0; }
.dam-reference-form { gap: 13px; }
.dam-reference-form .dam-reference-allow {
  background: var(--dam-blue);
  border-color: var(--dam-blue);
  color: var(--dam-on-blue);
  font-weight: 600;
}
.dam-reference-form .dam-reference-allow:not(:disabled):hover {
  background: color-mix(in srgb, var(--dam-blue) 94%, var(--dam-surface));
}
.dam-reference-form .dam-reference-allow:disabled {
  background: var(--dam-soft);
  border-color: var(--dam-line);
  color: var(--dam-ink);
  opacity: 1;
}
.dam-reference-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.dam-reference-fields .dam-select { width: 100%; max-width: none; min-width: 0; }
.dam-session-memory-picker { display: grid; gap: 7px; min-width: 0; }
.dam-session-memory-picker .dam-select { width: 100%; min-width: 0; max-width: none; }
.dam-session-memory-modes { display: grid; gap: 6px; min-width: 0; margin: 0; padding: 0; border: 0; }
.dam-session-memory-modes label {
  display: flex; align-items: baseline; gap: 8px; padding: 8px 10px; border: 1px solid var(--dam-line);
  border-radius: 6px; cursor: pointer;
}
.dam-session-memory-modes label:has(:checked) { border-color: var(--dam-accent); background: var(--dam-selected); }
.dam-session-memory-modes:disabled label { cursor: default; }
.dam-session-memory-modes input { margin: 0; accent-color: var(--dam-accent); }
.dam-session-memory-modes small { display: block; }
.dam-split { display: grid; grid-template-columns: minmax(165px, .29fr) minmax(0, 1fr); gap: 12px; align-items: start; }
.dam-split-nav {
  display: grid;
  gap: 3px;
  min-width: 0;
  padding: 5px;
  border: 1px solid var(--dam-line);
  border-radius: 8px;
  background: var(--dam-surface);
}
.dam-split-option {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  min-height: 37px;
  padding: 7px 9px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--dam-ink);
  text-align: start;
}
.dam-split-option > :first-child { overflow-wrap: anywhere; }
.dam-split-option:hover { background: var(--dam-hover); }
.dam-split-option[aria-pressed="true"] {
  background: var(--dam-selected);
  border-color: var(--dam-line);
  box-shadow: inset 2px 0 var(--dam-split-accent, var(--dam-accent));
  font-weight: 600;
}
.dam-activity, .dam-settings-form { display: grid; gap: 15px; }
.dam-audit-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 12px; }
.dam-audit-toolbar .dam-select { max-width: min(100%, 560px); }
.dam-audit-run { padding: 0 16px 12px; }
.dam-surface, .dam-activity-overview { min-width: 0; border: 1px solid var(--dam-line); border-radius: 8px; background: var(--dam-surface); }
.dam-section-head { align-items: baseline; padding: 13px 16px; }
#dam-pane-activity .dam-section-head h2 { color: var(--dam-blue); }
#dam-pane-maintenance .dam-section-head h2 { color: var(--dam-clay); }
#dam-pane-settings .dam-section-head h2 { color: var(--dam-plum); }
.dam-section-head .dam-note { margin-top: 3px; }
.dam-section-empty { padding: 1px 16px 15px; }
.dam-review-list > li {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 8px 16px;
  border-block-start: 1px solid var(--dam-line);
}
.dam-review-main { display: grid; gap: 1px; flex: 1; min-width: 0; overflow-wrap: anywhere; }
.dam-review-name { font-weight: 560; }
.dam-review-main code { color: var(--dam-muted); font-size: 11px; }
.dam-maintenance { --dam-split-accent: var(--dam-clay); }
.dam-maintenance-content { min-width: 0; }
.dam-maintenance-content .dam-review-list { max-block-size: min(60dvh, 600px); overflow: auto; scrollbar-width: thin; }
.dam-activity-split {
  display: grid;
  grid-template-columns: minmax(0, 1.12fr) minmax(0, 1fr);
  border-block-start: 1px solid var(--dam-line);
}
.dam-chart-legend { display: flex; flex-wrap: wrap; gap: 4px 14px; }
.dam-legend-limit, .dam-legend-excluded { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; color: var(--dam-muted); font-size: 11px; }
.dam-legend-limit::before { content: ''; width: 16px; border-block-start: 1px dashed var(--dam-plum); }
.dam-legend-excluded::before { content: ''; width: 10px; height: 8px; background: var(--dam-chart-cut); border-radius: 2px; }
.dam-chart-scroll { min-width: 0; overflow-x: auto; scrollbar-width: thin; padding-block: 3px 4px; }
.dam-chart { margin: 13px 16px; min-width: 0; align-self: start; display: grid; grid-template-columns: 49px minmax(0, 1fr); column-gap: 8px; }
.dam-chart-axes { display: flex; flex-direction: column; align-items: end; justify-content: space-between; block-size: 142px; padding-block: 3px 1px; color: var(--dam-muted); font-size: 10px; }
.dam-chart-plot { position: relative; height: 139px; border-block-end: 1px solid var(--dam-line-strong); }
.dam-chart-mid, .dam-chart-limit { position: absolute; inset-inline: 0; border-block-start: 1px solid var(--dam-line); pointer-events: none; }
.dam-chart-mid { bottom: 50%; }
.dam-chart-limit { border-block-start: 1px dashed var(--dam-plum); z-index: 1; }
.dam-chart-bars { position: absolute; inset: 0 0 0; display: flex; align-items: stretch; gap: min(1.05cqi, 9px); padding-inline: 3px; }
.dam-chart-bar {
  --dam-bar-fill: var(--dam-chart-fill);
  min-width: 12px;
  flex: 1;
  padding: 0;
  border: 0;
  background: transparent;
  display: flex;
  align-items: end;
  justify-content: center;
}
.dam-chart-bar span { width: 100%; max-width: 50px; background: var(--dam-bar-fill); border-radius: 3px 3px 0 0; }
.dam-chart-bar[data-excluded] { --dam-bar-fill: var(--dam-chart-cut); }
.dam-chart-bar[data-excluded] span { border-block-start: 3px solid var(--dam-clay); }
.dam-chart-bar:is(:hover, [aria-pressed="true"]) span { background: color-mix(in srgb, var(--dam-bar-fill) 75%, var(--dam-ink)); }
.dam-chart-bar[aria-pressed="true"] span { box-shadow: inset 0 0 0 1px var(--dam-ink); }
.dam-chart-bar:focus-visible { outline-offset: -2px; }
.dam-chart figcaption {
  grid-column: 2;
  margin-top: 7px;
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 5px;
  color: var(--dam-muted);
  font-size: 10.5px;
}
.dam-event {
  min-width: 0;
  padding: 12px 16px 15px;
  border-inline-start: 1px solid var(--dam-line);
  max-block-size: min(52dvh, 430px);
  overflow: auto;
  scrollbar-width: thin;
  overflow-wrap: anywhere;
}
.dam-event:focus-visible { outline-offset: -3px; }
.dam-event-head { align-items: start; flex-wrap: wrap; }
.dam-event-head > div { min-width: 0; }
.dam-event-head time { font-size: 11px; color: var(--dam-muted); }
.dam-shell .dam-event-session { font-size: 11px; }
.dam-event-metrics { display: flex; gap: 20px; flex-wrap: wrap; margin: 0; }
.dam-event-metrics dd { font-weight: 610; }
.dam-event-content { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-top: 10px; }
.dam-event-legacy { grid-column: 1 / -1; }
.dam-event-content h4 { color: var(--dam-muted); }
.dam-event [data-result="included"] :is(h4, dd) { color: var(--dam-green); }
.dam-event [data-result="excluded"] :is(h4, dd) { color: var(--dam-clay); }
.dam-event-content ul { margin: 4px 0 0; padding-inline-start: 17px; font-size: 11.5px; overflow-wrap: anywhere; }
.dam-audit-tables { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; align-items: start; }
.dam-table-scroll { max-block-size: 390px; overflow: auto; scrollbar-width: thin; }
.dam-data-table { width: 100%; table-layout: fixed; border-collapse: collapse; font-variant-numeric: tabular-nums; }
.dam-data-table tr > * { padding: 7px 9px; text-align: right; border-block-start: 1px solid var(--dam-line); }
.dam-data-table thead { color: var(--dam-muted); background: var(--dam-soft); font-size: 11.5px; }
.dam-data-table thead th { position: sticky; top: 0; background: var(--dam-soft); z-index: 1; }
.dam-data-table tr > :first-child { width: 49%; padding-inline-start: 16px; text-align: left; }
.dam-data-table tr > :last-child { padding-inline-end: 16px; }
.dam-data-table tbody th { font-weight: 500; }
.dam-data-table tbody th span { display: block; }
.dam-column-sort { color: inherit; border: 0; padding: 0; background: transparent; white-space: nowrap; }
.dam-column-sort span { margin-inline-start: 3px; }
.dam-more { margin: 5px 8px; }
.dam-empty-inline { border: 0; min-height: auto; padding: 8px 16px 17px; }
.dam-settings-form { max-width: 840px; }
.dam-setting-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(175px, .78fr);
  align-items: start;
  gap: 18px;
  padding: 13px 16px;
  border-block-start: 1px solid var(--dam-line);
}
.dam-setting-copy label { font-weight: 610; }
.dam-setting-copy p { margin-top: 3px; }
.dam-setting-field { display: grid; gap: 4px; }
.dam-range { display: flex; align-items: center; gap: 10px; }
.dam-range input { flex: 1; min-width: 70px; accent-color: var(--dam-plum); }
.dam-range output { min-width: 60px; text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.dam-setting-source { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 6px; color: var(--dam-muted); font-size: 11px; }
.dam-preset-group { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 7px; padding: 0 16px 12px; }
.dam-preset { display: grid; gap: 2px; padding: 8px 10px; border: 1px solid var(--dam-line); border-radius: 5px; color: var(--dam-ink); background: transparent; text-align: left; }
.dam-preset span + span { color: var(--dam-muted); font-variant-numeric: tabular-nums; font-size: 11px; }
.dam-preset[aria-pressed="true"] { border-color: var(--dam-plum); background: var(--dam-selected); }
.dam-settings-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 9px; }
.dam-settings-actions .dam-btn-primary {
  background: var(--dam-plum);
  border-color: var(--dam-plum);
  color: var(--dam-on-plum);
}
.dam-settings-actions .dam-btn-primary:not(:disabled):hover {
  background: color-mix(in srgb, var(--dam-plum) 90%, var(--dam-on-plum));
}
.dam-settings-actions .dam-btn-primary:disabled {
  background: transparent;
  border-color: var(--dam-line);
  color: var(--dam-muted);
  opacity: 1;
}
.dam-settings-draft { color: var(--dam-plum); font-weight: 550; }
.dam-check { margin: 0; width: 15px; height: 15px; accent-color: var(--dam-accent); }
.dam-settings-form .dam-check { accent-color: var(--dam-plum); }
.dam-dialog {
  margin: auto;
  padding: 0;
  background: var(--dam-surface);
  color: var(--dam-ink);
  border: 1px solid var(--dam-line-strong);
  border-radius: 9px;
  width: min(640px, calc(100vw - 30px));
  max-height: calc(100dvh - 30px);
  overscroll-behavior: contain;
}
.dam-dialog::backdrop { background: rgb(16 25 38 / 49%); }
.dam-dialog-wide { width: min(880px, calc(100vw - 30px)); }
.dam-dialog-head, .dam-dialog-actions { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 11px 15px; }
.dam-dialog-head { border-block-end: 1px solid var(--dam-line); }
.dam-dialog-actions { justify-content: flex-end; border-block-start: 1px solid var(--dam-line); }
.dam-dialog-body { padding: 14px 15px; min-width: 0; overflow-wrap: anywhere; }
.dam-import-sources { display: grid; gap: 6px; margin-bottom: 12px; padding-bottom: 12px; border-bottom: 1px solid var(--dam-line); }
.dam-import-sources label { font-size: 12px; color: var(--dam-muted); }
.dam-import-sources textarea { width: 100%; box-sizing: border-box; resize: vertical; padding: 7px 9px; font: inherit; font-size: 13px; color: var(--dam-text); background: var(--dam-soft); border: 1px solid var(--dam-line); border-radius: 6px; }
.dam-import-sources button { justify-self: start; }
.dam-import-list { max-height: min(46vh, 480px); overflow: auto; scrollbar-width: thin; }
.dam-import-group + .dam-import-group { margin-top: 12px; }
.dam-import-group-head, .dam-import-entry, .dam-import-option { display: flex; align-items: center; gap: 9px; cursor: pointer; padding: 8px 7px; }
.dam-import-group-head { background: var(--dam-soft); }
.dam-import-entry { border-block-end: 1px solid var(--dam-line); }
.dam-import-entry > span:nth-child(2), .dam-import-group-head > span { min-width: 0; flex: 1; display: grid; gap: 2px; }
.dam-import-entry small, .dam-import-group-head small { font-size: 11px; color: var(--dam-muted); }
.dam-import-option { margin-top: 7px; }

@container (max-width: 790px) {
  .dam-audit-tables { grid-template-columns: minmax(0, 1fr); }
}
@container (max-width: 670px) {
  .dam-library-grid { display: block; min-height: 0; }
  .dam-record-list { border: 0; }
  .dam-inspector { position: static; max-height: none; }
  .dam-library-grid[data-detail="closed"] .dam-inspector, .dam-library-grid[data-detail="open"] .dam-record-list { display: none; }
  .dam-back { display: inline-flex; }
  .dam-maintenance, .dam-activity-split { grid-template-columns: minmax(0, 1fr); }
  .dam-maintenance .dam-split-nav { display: flex; flex-wrap: wrap; }
  .dam-event { border-inline-start: 0; border-block-start: 1px solid var(--dam-line); }
}
@container (max-width: 500px) {
  .dam-shell { padding-block-start: 16px; }
  .dam-header h1 { font-size: 22px; }
  .dam-tabs { gap: 10px; }
  .dam-filters { width: 100%; }
  .dam-filters .dam-select { flex: 1 1 90px; max-width: none; min-width: 0; }
  .dam-record-columns, .dam-record { grid-template-columns: minmax(0, 1fr) 67px 30px; column-gap: 7px; padding-inline: 10px; }
  .dam-record-group-head { padding-inline: 10px; }
  .dam-group-caption { font-size: 10px; }
  .dam-inspector { padding: 13px; }
  .dam-index-usage { flex-wrap: wrap; gap: 5px 10px; }
  .dam-index-meter { flex-basis: 100%; order: 2; }
  .dam-index-label { flex: 1; }
  .dam-section-head, .dam-review-list > li { padding-inline: 11px; }
  .dam-review-list > li { gap: 7px; flex-wrap: wrap; }
  .dam-section-head { flex-wrap: wrap; }
  .dam-chart figcaption > :nth-child(2) { flex-basis: 100%; order: 1; }
  .dam-setting-row { grid-template-columns: minmax(0, 1fr); gap: 7px; }
  .dam-event-content { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 570px) {
  .dam-index-split, .dam-history-split, .dam-reference-fields { grid-template-columns: minmax(0, 1fr); }
  :is(.dam-index-split, .dam-history-split) .dam-split-nav { display: flex; flex-wrap: wrap; }
}
`;
		// src/client/MemoryPanelIcon.tsx
		function MemoryPanelIcon(_props) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
				"aria-hidden": true,
				width: "16",
				height: "16",
				viewBox: "0 0 24 24",
				fill: "none",
				stroke: "currentColor",
				strokeWidth: "1.7",
				strokeLinecap: "round",
				strokeLinejoin: "round",
				style: {
					display: "block",
					margin: "auto"
				},
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M9.5 3a3 3 0 0 0-3 3 3 3 0 0 0-2.4 4.6A3.2 3.2 0 0 0 4.5 16a3 3 0 0 0 3 4.5c.9.6 2 .5 2-.5V4.5c0-1-.9-1.5-2-1.5Z" }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M14.5 3a3 3 0 0 1 3 3 3 3 0 0 1 2.4 4.6 3.2 3.2 0 0 1-.4 5.4 3 3 0 0 1-3 4.5c-.9.6-2 .5-2-.5V4.5c0-1 .9-1.5 2-1.5Z" }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
						cx: "8",
						cy: "9",
						r: "0.6",
						fill: "currentColor",
						stroke: "none"
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
						cx: "10",
						cy: "13.5",
						r: "0.6",
						fill: "currentColor",
						stroke: "none"
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
						cx: "16",
						cy: "9",
						r: "0.6",
						fill: "currentColor",
						stroke: "none"
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
						cx: "14",
						cy: "13.5",
						r: "0.6",
						fill: "currentColor",
						stroke: "none"
					})
				]
			});
		}
		// src/client/locales.ts
		/** 记忆面板的简体中文与英文词典。 */
		const zh = {
			panel: "记忆",
			title: "持久记忆",
			loading: "正在读取记忆…",
			error: "暂时无法读取记忆。",
			retry: "重试",
			refresh: "刷新",
			empty: "还没有任何记忆。对智能体说\"记住…\"即可写入第一条。",
			emptyTitle: "还没有记忆",
			userScopeShort: "用户记忆",
			allScopes: "全部作用域",
			clearFilters: "清除筛选",
			projectScope: "全部工作区",
			activeState: "正常",
			muteAction: "停用",
			unmuteAction: "恢复",
			reads: "次读取",
			edit: "编辑",
			save: "保存",
			cancel: "取消",
			delete: "删除",
			confirmDelete: "删除这条记忆？",
			deleteFailed: "无法删除这条记忆。",
			saveFailed: "无法保存记忆，请重试。",
			pinAction: "置顶",
			unpinAction: "取消置顶",
			projectNeedsSession: "打开此工作区的会话后，可以读取正文和修改记忆。",
			currentBadge: "当前工作区",
			searchPlaceholder: "搜索记忆、正文或关键词…",
			searchingBodies: "正在搜索正文…",
			searchBodyFailed: "正文搜索失败。当前结果来自标题、摘要和名称。",
			searchMetadataOnly: "此范围可搜索标题、摘要和名称。",
			searchBodyScope: "正文搜索覆盖所选范围内的用户记忆，以及当前或选定工作区。",
			searchHitBody: "正文命中",
			searchHitKeyword: "关键词命中",
			noSearchHits: "没有匹配的记忆。",
			staleShort: "陈旧",
			mutedShort: "已停用",
			allTypes: "全部类型",
			readonlyBadge: "只读",
			bodyLoading: "读取正文…",
			bodyLoadFailed: "正文读取失败。",
			descriptionField: "摘要",
			bodyField: "正文",
			titleField: "标题",
			importBtn: "从文件导入记忆…",
			importSourcesLabel: "来源目录（每行一个，支持任意文件夹，扫描其中的 .md 记忆文件）",
			importSourcesPlaceholder: "例如：D:\\我的记忆\nC:\\Users\\me\\.codex",
			importSourcesSave: "保存并重新扫描",
			importSourcesSaving: "保存中…",
			importTitle: "导入 Claude Code 记忆",
			importEmpty: "没有找到 Claude Code 的记忆文件。",
			importScanFailed: "扫描失败。",
			importRunFailed: "导入/撤销执行失败(已完成的不会重复,可重试;列表已刷新)。",
			importAllToUser: "全部存到用户记忆",
			importApplyCount: "应用（导入 {n} / 撤销 {r}）",
			importApplying: "应用中…",
			importRevokeWarning: "取消勾选已导入的条目可撤销导入。修改过的记忆会保留。",
			importStateImported: "已导入",
			importStateLegacy: "旧版导入",
			importStateModified: "已修改",
			importStateConflict: "同名占用",
			importKeptNote: "另有 {k} 条已修改/找不到,未撤销。",
			importDone: "导入 {n} 条，撤销 {r} 条，跳过 {s} 条，失败 {f} 条。",
			importedBadge: "从 Claude Code 导入",
			statsProjectsRecent: "按最近的注入记录统计。",
			statsProjectInjections: "注入",
			statsProjectAvg: "平均体积",
			scopeUser: "用户级",
			scopeProject: "项目级",
			statusCandidate: "待验证",
			statusVerified: "已验证",
			statusDisputed: "有争议",
			statusSuperseded: "已取代",
			verifyAction: "验证",
			disputeAction: "质疑",
			restoreAction: "恢复为待验证",
			evidenceTitle: "会话摘录",
			healthNone: "暂无条目。",
			healthCrossScope: "跨层同名",
			healthNearDup: "内容近似",
			exportTip: "复制未过期的已验证或无状态记忆。",
			exportDone: "已复制到剪贴板",
			exportFailed: "导出失败",
			importHint: "Claude Code 有 {n} 条记忆可同步",
			settingsTitle: "设置",
			presetFocus: "精简",
			presetCompanion: "宽松",
			setMaxBytes: "每轮自动带入记忆的大小上限（字节）",
			setMaxBytesHint: "索引和固定提示词共用这个上限。",
			setMinImportance: "新记忆的最低重要度",
			setMinImportanceHint: "低于此分的候选不会新建记录。0 表示关闭门槛。",
			setStaleDays: "隐藏长期未读的记忆",
			setStaleDaysHint: "超过指定天数且从未被读取的记忆退出自动注入，文件会保留。0 表示关闭。",
			setAutoSummarize: "会话结束后提取记忆",
			setAutoSummarizeMax: "单次写入上限",
			setSave: "保存设置",
			setSaved: "设置已保存。",
			setSaveFailed: "保存失败",
			expiredBadge: "已过期",
			expiredAgo: "已过期 {n} 天",
			renewAction: "续期 90 天",
			renewFailed: "续期失败",
			validUntilField: "有效期（天）",
			validUntilHint: "填数字设置或续期。清空已有数值可改为永久保留。",
			validUntilNone: "永久",
			dreamTitle: "维护建议",
			dreamMerge: "合并",
			dreamPromote: "置顶",
			dreamRetire: "停用",
			dreamApply: "应用",
			dreamApplied: "已应用",
			dreamFailed: "应用失败",
			dreamEmpty: "暂无维护建议。",
			dreamStale: "记忆库已更新，旧建议已过期。",
			libraryTab: "记忆库",
			activityTab: "注入记录",
			maintenanceTab: "维护",
			memoryCount: "{n} 条记忆",
			filteredCount: "{n} / {total} 条",
			memoryName: "记忆",
			memoryState: "状态",
			memoryReads: "主动读取",
			memoryShown: "搜索展示",
			memoryLegacyReads: "旧版混合计数",
			resultList: "记忆列表",
			scopeFilter: "按作用域筛选",
			typeFilter: "按类型筛选",
			statusFilter: "按状态筛选",
			allStatuses: "全部状态",
			currentScope: "当前工作区",
			kindUser: "用户",
			kindFeedback: "反馈",
			kindProject: "项目",
			kindReference: "引用",
			emptyLibrary: "在对话里让智能体记住一件事，或从 Claude Code 导入。",
			clearSearch: "清空搜索",
			pickMemory: "从列表中选择一条记忆查看详情。",
			backToList: "返回列表",
			recordDetails: "记忆详情",
			recordUpdated: "最近更新",
			diskIndex: "磁盘索引",
			indexIncluded: "已列入",
			indexExcluded: "未列入",
			recordValidity: "有效期",
			sourceSession: "来源会话",
			historyTitle: "版本历史",
			historyLatest: "版本链末项",
			historyOpenRecord: "打开这条记忆",
			historyMissing: "找不到关联版本",
			historyUnconfirmed: "版本关系未确认，可能已撤销或只写入了一侧",
			historyConflict: "存在多个版本指向，无法判断先后",
			historyCycle: "版本链接形成循环",
			historyLimit: "已达到单次版本展示上限",
			effectiveTime: "事实生效时间",
			effectiveTimeLocal: "事实生效时间（本地时间）",
			effectiveTimeHelp: "根据来源填写。修改记忆内容或有效期后，需要重新确认生效时间。",
			effectiveTimeInvalid: "请选择明确的本地时间，且不得晚于现在或达到有效期截止时间。",
			historyTimeLabel: "按时间查版本（本地时间）",
			historyTimeLookup: "查版本",
			historyTimeFrom: "匹配的版本从 {from} 起生效。",
			historyTimeRange: "匹配的版本从 {from} 生效，到 {until} 结束。",
			historyTimeInvalid: "请选择明确的本地时间，且不得晚于现在。",
			historyTimeIncomplete: "版本链不完整，无法判断指定时间的版本。",
			historyTimeUnconfirmed: "所需的事实生效时间尚未确认。",
			historyTimeConflict: "已记录的生效时间或有效期有冲突，请核对。",
			historyTimeOutside: "这个时间没有处于有效期内的已存版本。",
			historyTimeDisputed: "这个时间对应的版本有争议，请先核对来源。",
			reviewEvidenceMissing: "这条记忆没有保存会话摘录。",
			procedureLabel: "流程",
			trackedEvent: "事件",
			eventTimeline: "事件时间线",
			eventMonth: "{month} · {n} 条",
			eventUnknownMonth: "日期未知 · {n} 条",
			eventAllMonths: "全部日期 · {n} 条",
			eventOccurredOn: "发生日期",
			eventUnknownDate: "日期未知",
			eventNoMatches: "当前筛选条件下没有事件",
			procedurePreconditions: "前置条件",
			procedureSteps: "操作步骤",
			procedureVerification: "验证方法",
			procedureSource: "来源",
			procedureFormatInvalid: "补齐前置条件、步骤、验证和来源后即可复核。",
			reviewProcedureHint: "核对下方的适用条件、操作步骤和验证结果。确认后 Agent 可复用这一版流程。",
			reviewCandidateHint: "待验证的记忆可以参与自动注入。",
			reviewCandidateAging: "超过 90 天未验证，自动注入时排序降权。",
			reviewDisputedHint: "有争议的记忆不会进入后续会话的自动注入。",
			queueTitle: "待复核",
			queueEmpty: "目前没有待验证或有争议的记忆。",
			actionUnavailable: "暂时无法加载此页。",
			indexPreview: "查看索引",
			indexEstimate: "当前作用域的索引估算",
			legacyProjectName: "旧版 · {name}",
			legacyAdoptReview: "确认旧版记忆归属",
			legacyAdoptDetails: "请确认目录 {slug} 的记录属于 {cwd}。确认后复制到当前工作区，保留原文件和现有同名记录。",
			legacyAdoptConfirm: "确认归属并复制",
			legacyAdopted: "已复制 {copied} 条记忆。保留 {conflicts} 条同名记录，跳过 {skipped} 条无法识别的旧记录。",
			legacyAdoptFailed: "复制旧版记忆失败。请刷新后确认当前工作区和旧版目录的归属。",
			legacyClaimed: "对应的旧版记忆目录已分配给另一工作区。",
			worktreeMode: "同仓 worktree",
			worktreeHelp: "选择接收工作区中的打开会话，再选择同一 Git 仓库中的来源 worktree。关联保存到工作区，默认模式的 Agent 可以按需查阅。",
			worktreeAllow: "保存关联",
			worktreeActive: "已连接 {project}。用 memory_search 的 worktree 作用域查阅。",
			worktreeStale: "与 {project} 的关联暂不可用。Git 工作树可能已移除或迁移。",
			worktreeUnavailable: "未能验证接收会话属于本机的 Git worktree。",
			worktreeDefaultOnly: "使用默认记忆模式的会话才能建立关联。",
			worktreeNoSources: "同仓库的其他 worktree 暂无可关联的记忆库。",
			sessionModeTitle: "会话记忆",
			sessionModeHelp: "在第一次发送消息前选择空白会话并保存。托管子会话沿用父会话的模式。",
			sessionModeDefault: "默认",
			sessionModeDefaultHelp: "使用当前工作区和已启用的用户记忆。Agent 可按需检索其他项目的经验。",
			sessionModeWorkspace: "仅工作区",
			sessionModeWorkspaceHelp: "注入、记忆工具和固化只使用当前工作区。",
			sessionModeOff: "禁用记忆",
			sessionModeOffHelp: "停用此插件的注入、记忆工具和自动整理并保存记忆。",
			sessionModeLocked: "这个会话的记忆模式已锁定。请为新的空白会话设置模式。",
			sessionModeOpenRequired: "请先在 DSH 打开这个会话。",
			sessionModeSaved: "已保存会话记忆模式。",
			sessionModeSaveFailed: "未能保存会话记忆模式。",
			referenceReceiver: "接收会话",
			referenceSelectSession: "选择会话",
			referenceSource: "来源工作树",
			referenceSelectSource: "选择工作树",
			referenceRevoke: "撤销关联",
			referenceFailed: "无法更新工作树关联。请打开接收会话后重试。",
			indexLimit: "当前上限",
			indexNote: "含提示词固定开销，历史实际用量见注入记录。",
			indexNoRows: "当前作用域没有索引内容。",
			overBudget: "预计超出预算 {bytes}",
			fixedAllowance: "固定开销预留",
			auditEmpty: "还没有注入记录。",
			auditEmptyHint: "当会话装入记忆索引，记录会出现在这里。",
			auditSummary: "{injections} 次注入，{sessions} 个会话，平均 {bytes}",
			auditSession: "会话",
			auditHistoricalBudget: "当时上限",
			auditFrozen: "首条用户消息后定格的会话快照。",
			auditProvisional: "首条用户消息前或无用户输入时的注入。",
			auditScopeUnknown: "旧日志未记录作用域",
			auditLegacyDetails: "旧版日志只记录了记忆名称，无法区分来自用户还是工作区。",
			auditConsolidation: "最近一次自动整理并保存记忆",
			auditRunDisabled: "自动整理并保存记忆当前已关闭。",
			auditRunEmpty: "当前范围还没有固化记录。",
			auditRunCompleted: "完成",
			auditRunNoTranscript: "无可固化的转写",
			auditRunNoRoute: "会话未选模型",
			auditRunUnavailable: "模型服务不可用",
			auditRunTruncated: "模型输出达到上限",
			auditRunInvalid: "模型输出格式无效",
			auditRunAborted: "已中止",
			auditRunFailed: "固化失败",
			auditRunCounts: "{candidates} 条模型候选，写入 {written} 条",
			auditLatest: "最近 {n} 次注入",
			auditSelect: "{date}，{project}，{bytes}，截断 {n} 条",
			auditVolume: "注入体积",
			auditEventMemory: "已注入",
			auditEventTruncated: "超出预算",
			auditEventNoNames: "这次记录未保存具体条目。",
			auditTruncated: "截断",
			auditWorkspace: "工作区",
			auditUnknownWorkspace: "未知工作区",
			auditByMemory: "按记忆",
			auditByWorkspace: "按工作区",
			auditComparisonNote: "注入、截断和搜索展示按所选工作区统计。主动读取是记忆的累计次数。搜索展示以保留日志为准。",
			auditAllRows: "显示全部 {n} 条",
			auditLessRows: "收起列表",
			maintenanceExpired: "已过期",
			maintenanceIdle: "长期未读",
			maintenanceConflicts: "可能重复",
			maintenanceLinks: "找不到目标的引用",
			maintenanceIdleMeta: "{n} 天未读",
			maintenanceInspect: "查看",
			maintenanceProposalUnavailable: "暂时无法加载维护建议。",
			settingsBudget: "注入与保留",
			settingsConsolidation: "自动整理并保存记忆",
			presetLabel: "预算预设",
			presetBalanced: "标准",
			defaultProfile: "配置默认值",
			overrideValue: "已自定义",
			settingOff: "关闭",
			settingDays: "{n} 天",
			resetSetting: "重置 {name}",
			settingsDraft: "有未保存的改动",
			settingsAutoHint: "在会话结束后提取值得长期保留的事实。",
			settingsMaxHint: "限制每次自动整理并保存记忆新写入的条数。",
			keepEditing: "请先保存或取消编辑。",
			importShort: "导入…",
			exportShort: "复制 AGENTS.md 片段",
			doneAction: "完成",
			dismissAction: "关闭提示",
			closeDialog: "关闭"
		};
		const en = {
			panel: "Memory",
			title: "Persistent memory",
			loading: "Loading memories…",
			error: "Could not load memories right now.",
			retry: "Retry",
			refresh: "Refresh",
			empty: "No memories yet. Tell the agent \"remember…\" to write the first one.",
			emptyTitle: "No memories yet",
			userScopeShort: "User memories",
			allScopes: "All scopes",
			clearFilters: "Clear filters",
			projectScope: "All workspaces",
			activeState: "Active",
			muteAction: "Mute",
			unmuteAction: "Unmute",
			reads: "reads",
			edit: "Edit",
			save: "Save",
			cancel: "Cancel",
			delete: "Delete",
			confirmDelete: "Delete this memory?",
			deleteFailed: "Could not delete the memory.",
			saveFailed: "Could not save the memory. Try again.",
			pinAction: "Pin",
			unpinAction: "Unpin",
			projectNeedsSession: "Open a session in this workspace to read the body or make changes.",
			currentBadge: "Current workspace",
			searchPlaceholder: "Search memories, body text, or keywords…",
			searchingBodies: "Searching body text…",
			searchBodyFailed: "Body search failed. Results use titles, summaries, and names.",
			searchMetadataOnly: "This scope supports title, summary, and name search.",
			searchBodyScope: "Body search covers user memory and the current or selected workspace within the chosen scope.",
			searchHitBody: "Body match",
			searchHitKeyword: "Keyword match",
			noSearchHits: "No matching memories.",
			staleShort: "stale",
			mutedShort: "muted",
			allTypes: "All types",
			readonlyBadge: "read-only",
			bodyLoading: "Loading body…",
			bodyLoadFailed: "Could not load the body.",
			descriptionField: "Description",
			bodyField: "Body",
			titleField: "Title",
			importBtn: "Import memories from files…",
			importSourcesLabel: "Source folders (one per line; any folder, scans .md memory files within)",
			importSourcesPlaceholder: "e.g. D:\\MyMemories\nC:\\Users\\me\\.codex",
			importSourcesSave: "Save & rescan",
			importSourcesSaving: "Saving…",
			importTitle: "Import Claude Code memories",
			importEmpty: "No Claude Code memory files were found.",
			importScanFailed: "Scan failed.",
			importRunFailed: "Import/revoke run failed (completed items are kept; safe to retry — list refreshed).",
			importAllToUser: "Import into user memories",
			importApplyCount: "Apply ({n} import / {r} remove)",
			importApplying: "Applying…",
			importRevokeWarning: "Uncheck an imported item to remove it. Edited memories are kept.",
			importStateImported: "imported",
			importStateLegacy: "legacy import",
			importStateModified: "modified",
			importStateConflict: "name taken",
			importKeptNote: "{k} changed/missing entries were kept.",
			importDone: "Imported {n}, removed {r}, skipped {s}, failed {f}.",
			importedBadge: "Imported from Claude Code",
			statsProjectsRecent: "Based on the recent injection log.",
			statsProjectInjections: "Injections",
			statsProjectAvg: "Avg. size",
			scopeUser: "User scope",
			scopeProject: "Project scope",
			statusCandidate: "candidate",
			statusVerified: "verified",
			statusDisputed: "disputed",
			statusSuperseded: "superseded",
			verifyAction: "Verify",
			disputeAction: "Dispute",
			restoreAction: "Restore as unverified",
			evidenceTitle: "Session excerpt",
			healthNone: "No items.",
			healthCrossScope: "same name, both layers",
			healthNearDup: "Similar content",
			exportTip: "Copy unexpired verified or unmarked memories.",
			exportDone: "Copied to clipboard",
			exportFailed: "Export failed",
			importHint: "{n} Claude Code memories ready to sync",
			settingsTitle: "Settings",
			presetFocus: "Compact",
			presetCompanion: "Expanded",
			setMaxBytes: "Max size of memory auto-included each turn (bytes)",
			setMaxBytesHint: "The index and fixed prompt text share this limit.",
			setMinImportance: "Minimum importance for new memories",
			setMinImportanceHint: "Candidates below this score are skipped. Set to 0 to disable the minimum.",
			setStaleDays: "Hide old unread memories",
			setStaleDaysHint: "Never-read memories older than this leave automatic injection. Their files are kept. Set to 0 to disable.",
			setAutoSummarize: "Extract memories at session end",
			setAutoSummarizeMax: "Maximum writes per run",
			setSave: "Save settings",
			setSaved: "Settings saved.",
			setSaveFailed: "Save failed",
			expiredBadge: "expired",
			expiredAgo: "expired {n} d ago",
			renewAction: "Renew for 90 days",
			renewFailed: "renew failed",
			validUntilField: "Retention (days)",
			validUntilHint: "Enter a number to set or renew the expiry. Clear a saved value to keep the memory indefinitely.",
			validUntilNone: "permanent",
			dreamTitle: "Maintenance suggestions",
			dreamMerge: "merge",
			dreamPromote: "pin",
			dreamRetire: "mute",
			dreamApply: "Apply",
			dreamApplied: "applied",
			dreamFailed: "apply failed",
			dreamEmpty: "No maintenance suggestions.",
			dreamStale: "The library changed. The previous suggestions expired.",
			libraryTab: "Library",
			activityTab: "Injection log",
			maintenanceTab: "Review",
			memoryCount: "{n} memories",
			filteredCount: "{n} of {total}",
			memoryName: "Memory",
			memoryState: "Status",
			memoryReads: "Explicit reads",
			memoryShown: "Shown in search",
			memoryLegacyReads: "Legacy mixed count",
			resultList: "Memory list",
			scopeFilter: "Filter by scope",
			typeFilter: "Filter by type",
			statusFilter: "Filter by status",
			allStatuses: "All statuses",
			currentScope: "Current workspace",
			kindUser: "User",
			kindFeedback: "Feedback",
			kindProject: "Project",
			kindReference: "Reference",
			emptyLibrary: "Ask an agent to remember something in chat, or import from Claude Code.",
			clearSearch: "Clear search",
			pickMemory: "Select a memory from the list to see its details.",
			backToList: "Back to list",
			recordDetails: "Memory details",
			recordUpdated: "Last updated",
			diskIndex: "On-disk index",
			indexIncluded: "Listed",
			indexExcluded: "Unlisted",
			recordValidity: "Expires",
			sourceSession: "Source session",
			historyTitle: "Version history",
			historyLatest: "Latest linked version",
			historyOpenRecord: "Open this memory",
			historyMissing: "Linked version missing",
			historyUnconfirmed: "Link unconfirmed. It may have been revoked or saved on one side only",
			historyConflict: "Conflicting links make version order unclear",
			historyCycle: "Version links form a cycle",
			historyLimit: "Reached the version display limit",
			effectiveTime: "Effective from",
			effectiveTimeLocal: "Effective from (local time)",
			effectiveTimeHelp: "Confirm the start time from your sources. Review it again after updating the content or retention period.",
			effectiveTimeInvalid: "Choose an unambiguous local time at or before now and earlier than the expiry.",
			historyTimeLabel: "Find a version by local time",
			historyTimeLookup: "Find version",
			historyTimeFrom: "The matching version took effect on {from}.",
			historyTimeRange: "The matching version was effective from {from} until {until}.",
			historyTimeInvalid: "Choose an unambiguous local time at or before now.",
			historyTimeIncomplete: "The version history is incomplete. The version at this time is unknown.",
			historyTimeUnconfirmed: "A required effective time has yet to be confirmed.",
			historyTimeConflict: "The saved effective dates or expiry dates conflict.",
			historyTimeOutside: "No saved version was effective at this time.",
			historyTimeDisputed: "The version at this time is disputed. Check its source before relying on it.",
			reviewEvidenceMissing: "No session excerpt was saved for this memory.",
			procedureLabel: "Procedure",
			trackedEvent: "Event",
			eventTimeline: "Event timeline",
			eventMonth: "{month} · {n}",
			eventUnknownMonth: "Unknown date · {n}",
			eventAllMonths: "All dates · {n}",
			eventOccurredOn: "Occurred on",
			eventUnknownDate: "Unknown date",
			eventNoMatches: "No events match the current filters",
			procedurePreconditions: "Preconditions",
			procedureSteps: "Steps",
			procedureVerification: "Verification",
			procedureSource: "Source",
			procedureFormatInvalid: "Complete the preconditions, steps, verification, and source before review.",
			reviewProcedureHint: "Check the preconditions, steps, and successful verification below. Approval lets the agent reuse this version.",
			reviewCandidateHint: "Unverified memories can be injected automatically.",
			reviewCandidateAging: "Unverified for over 90 days. Ranked lower for automatic injection.",
			reviewDisputedHint: "Disputed memories are excluded from automatic injection in future sessions.",
			queueTitle: "Needs review",
			queueEmpty: "No unverified or disputed memories.",
			actionUnavailable: "This view is temporarily unavailable.",
			indexPreview: "View index",
			indexEstimate: "Index estimate for active scopes",
			legacyProjectName: "Legacy · {name}",
			legacyAdoptReview: "Review ownership of legacy memories",
			legacyAdoptDetails: "Confirm that {slug} belongs to {cwd}. This copies memories to the current workspace and preserves the original files and existing entries with the same name.",
			legacyAdoptConfirm: "Confirm ownership and copy",
			legacyAdopted: "Copied {copied} memories. Kept {conflicts} existing entries with the same name and skipped {skipped} unreadable legacy entries.",
			legacyAdoptFailed: "Could not copy legacy memories. Refresh and check which workspace owns the legacy directory.",
			legacyClaimed: "The matching legacy directory was assigned to another workspace.",
			worktreeMode: "Same-repo worktree",
			worktreeHelp: "Choose an open session in the receiving workspace, then a source worktree in the same Git repository. This saves the link for on-demand reads from sessions in default memory mode.",
			worktreeAllow: "Save link",
			worktreeActive: "Linked to {project}. Search using the worktree scope in memory_search.",
			worktreeStale: "The link to {project} is unavailable. The Git worktree may have moved or been removed.",
			worktreeUnavailable: "Could not verify the receiving session as a local Git worktree.",
			worktreeDefaultOnly: "Create a link from a session in default memory mode.",
			worktreeNoSources: "Other worktrees in this repository have no memory library to link.",
			sessionModeTitle: "Session memory",
			sessionModeHelp: "Select a blank session and save before sending its first message. Managed subagents inherit their parent session’s mode.",
			sessionModeDefault: "Default",
			sessionModeDefaultHelp: "Use the current workspace and enabled user memory. The agent can look up examples from other projects on demand.",
			sessionModeWorkspace: "Workspace only",
			sessionModeWorkspaceHelp: "Injection, memory tools, and consolidation use this workspace only.",
			sessionModeOff: "Disable memory",
			sessionModeOffHelp: "Disable this plugin’s injection, memory tools, and automatic memory saving.",
			sessionModeLocked: "This session’s memory mode is locked. Choose a new blank session to set a mode.",
			sessionModeOpenRequired: "Open this session in DSH first.",
			sessionModeSaved: "Session memory mode saved.",
			sessionModeSaveFailed: "Could not save the session memory mode.",
			referenceReceiver: "Receiving session",
			referenceSelectSession: "Choose a session",
			referenceSource: "Source worktree",
			referenceSelectSource: "Choose a worktree",
			referenceRevoke: "Remove link",
			referenceFailed: "Could not update the worktree link. Open the receiving session and try again.",
			indexLimit: "Current limit",
			indexNote: "Includes a prompt allowance. See the injection log for measured usage.",
			indexNoRows: "No index content for the active scopes.",
			overBudget: "Estimated {bytes} over budget",
			fixedAllowance: "Prompt allowance",
			auditEmpty: "No injections recorded yet.",
			auditEmptyHint: "Records appear here when a session loads the memory index.",
			auditSummary: "{injections} injections, {sessions} sessions, {bytes} on average",
			auditSession: "Session",
			auditHistoricalBudget: "Budget at the time",
			auditFrozen: "Session snapshot frozen after the first user message.",
			auditProvisional: "Injection before the first user message or in a session without user input.",
			auditScopeUnknown: "Older log, scope unknown",
			auditLegacyDetails: "This older log recorded memory names only. Their user or workspace scope is unknown.",
			auditConsolidation: "Latest automatic memory save",
			auditRunDisabled: "Automatic memory saving is off.",
			auditRunEmpty: "No automatic memory saving recorded for this scope yet.",
			auditRunCompleted: "Completed",
			auditRunNoTranscript: "No transcript to consolidate",
			auditRunNoRoute: "No model selected",
			auditRunUnavailable: "Model service unavailable",
			auditRunTruncated: "Model output limit reached",
			auditRunInvalid: "Invalid model output",
			auditRunAborted: "Cancelled",
			auditRunFailed: "Automatic memory saving failed",
			auditRunCounts: "{candidates} model candidates, {written} saved",
			auditLatest: "Last {n} injections",
			auditSelect: "{date}, {project}, {bytes}, {n} excluded",
			auditVolume: "Injected size",
			auditEventMemory: "Included",
			auditEventTruncated: "Excluded by budget",
			auditEventNoNames: "This entry has no saved item names.",
			auditTruncated: "Excluded",
			auditWorkspace: "Workspace",
			auditUnknownWorkspace: "Unknown workspace",
			auditByMemory: "By memory",
			auditByWorkspace: "By workspace",
			auditComparisonNote: "Inclusions, exclusions, and search displays use the workspace filter. Explicit reads are lifetime counts. Search displays cover the retained log.",
			auditAllRows: "Show all {n}",
			auditLessRows: "Show fewer",
			maintenanceExpired: "Expired",
			maintenanceIdle: "Long unread",
			maintenanceConflicts: "Possible duplicates",
			maintenanceLinks: "Broken references",
			maintenanceIdleMeta: "Unread for {n} days",
			maintenanceInspect: "View",
			maintenanceProposalUnavailable: "Maintenance suggestions are temporarily unavailable.",
			settingsBudget: "Injection and retention",
			settingsConsolidation: "Auto-save memories",
			presetLabel: "Budget presets",
			presetBalanced: "Standard",
			defaultProfile: "Profile default",
			overrideValue: "Customized",
			settingOff: "Off",
			settingDays: "{n} days",
			resetSetting: "Reset {name}",
			settingsDraft: "Unsaved changes",
			settingsAutoHint: "Extract durable facts after a session ends.",
			settingsMaxHint: "Limit how many memories one auto-organize run can write.",
			keepEditing: "Save or cancel the current edit first.",
			importShort: "Import…",
			exportShort: "Copy AGENTS.md snippet",
			doneAction: "Done",
			dismissAction: "Dismiss",
			closeDialog: "Close"
		};
		// src/client/index.ts
		/** 词典命名空间。 */
		const NS = "autoMemory";
		/** 侧栏入口与主面板共用的面板 id。 */
		const PANEL_ID = "auto-memory";
		/** 浏览器半依赖的服务(slots/locale 为 web 组合必有;sessions 来自基线 client-store)。 */
		const inject = [
			"slots",
			"locale",
			"sessions"
		];
		const BASE = "/api/auto-memory";
		function memoryFace(ctx) {
			return {
				list: async () => {
					const cwd = currentCwd(ctx);
					const query = cwd === void 0 ? "" : `?cwd=${encodeURIComponent(cwd)}`;
					const response = await fetch(`${BASE}/groups.list${query}`, { headers: { "cache-control": "no-store" } });
					if (!response.ok) throw new Error(`groups.list HTTP ${String(response.status)}`);
					return await response.json();
				},
				adoptLegacy: (cwd, slug) => fetch(`${BASE}/project.legacy.adopt`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({
						cwd,
						slug,
						confirmed: true
					})
				}),
				referenceSessions: () => {
					const byId = ctx.get("sessions")?.list?.getSnapshot?.()?.byId ?? {};
					return Object.entries(byId).sort(([, a], [, b]) => Number(b.running === true) - Number(a.running === true) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0)).flatMap(([id, info]) => info.cwd ? [{
						id,
						cwd: info.cwd,
						title: info.title
					}] : []);
				},
				getWorktreeReference: async (sessionId, signal) => {
					const response = await fetch(`${BASE}/project.worktree-reference?${new URLSearchParams({ sessionId })}`, {
						signal,
						cache: "no-store"
					});
					if (!response.ok) throw new Error(`project.worktree-reference HTTP ${response.status}`);
					return await response.json();
				},
				setWorktreeReference: (sessionId, source) => fetch(`${BASE}/project.worktree-reference?${new URLSearchParams({ sessionId })}`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ source })
				}),
				getSessionMemoryMode: async (sessionId, signal) => {
					const response = await fetch(`${BASE}/session.memory-mode?${new URLSearchParams({ sessionId })}`, {
						signal,
						cache: "no-store"
					});
					if (!response.ok) throw new Error(`session.memory-mode HTTP ${response.status}`);
					return await response.json();
				},
				setSessionMemoryMode: (sessionId, mode) => fetch(`${BASE}/session.memory-mode?${new URLSearchParams({ sessionId })}`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ mode })
				}),
				search: async (query, signal) => {
					const response = await fetch(`${BASE}/library.search`, {
						method: "POST",
						signal,
						headers: { "content-type": "application/json" },
						body: JSON.stringify(query)
					});
					if (!response.ok) throw new Error(`library.search HTTP ${String(response.status)}`);
					return await response.json();
				},
				read: async ({ name, scope, cwd }) => {
					const params = new URLSearchParams({
						name,
						scope
					});
					if (cwd !== void 0) params.set("cwd", cwd);
					const response = await fetch(`${BASE}/memory.read?${params}`);
					if (!response.ok) throw new Error(`memory.read HTTP ${String(response.status)}`);
					return await response.json();
				},
				write: (payload) => fetch(`${BASE}/memory.write`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify(payload)
				}),
				del: (payload) => fetch(`${BASE}/memory.delete`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify(payload)
				}),
				importScan: async () => {
					const response = await fetch(`${BASE}/import.claude.scan`, { headers: { "cache-control": "no-store" } });
					if (!response.ok) throw new Error(`import.claude.scan HTTP ${String(response.status)}`);
					return await response.json();
				},
				importApply: (payload) => fetch(`${BASE}/import.claude.apply`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify(payload)
				}),
				auditStats: async (cwd, signal) => {
					const query = cwd === void 0 ? "" : `?${new URLSearchParams({ cwd })}`;
					const response = await fetch(`${BASE}/audit.stats${query}`, {
						signal,
						headers: { "cache-control": "no-store" }
					});
					if (!response.ok) throw new Error(`audit.stats HTTP ${String(response.status)}`);
					return await response.json();
				},
				healthReport: async () => {
					const response = await fetch(`${BASE}/health.report`, { headers: { "cache-control": "no-store" } });
					if (!response.ok) throw new Error(`health.report HTTP ${String(response.status)}`);
					return await response.json();
				},
				dreamProposals: async () => {
					const response = await fetch(`${BASE}/dream.proposals`, { headers: { "cache-control": "no-store" } });
					if (!response.ok) throw new Error(`dream.proposals HTTP ${String(response.status)}`);
					return await response.json();
				},
				dreamApply: (payload) => fetch(`${BASE}/dream.apply`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify(payload)
				}),
				exportAgents: async () => {
					const response = await fetch(`${BASE}/export.agents`, { headers: { "cache-control": "no-store" } });
					if (!response.ok) throw new Error(`export.agents HTTP ${String(response.status)}`);
					return await response.json();
				},
				configGet: async () => {
					const response = await fetch(`${BASE}/config.get`, { headers: { "cache-control": "no-store" } });
					if (!response.ok) throw new Error(`config.get HTTP ${String(response.status)}`);
					return await response.json();
				},
				configSet: (payload) => fetch(`${BASE}/config.set`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify(payload)
				}),
				currentCwd: () => currentCwd(ctx)
			};
		}
		/** 从 sessions 快照解析当前工作区 cwd(#9:多工作区并存时不再取首个)。 */
		function currentCwd(ctx) {
			const byId = ctx.get("sessions")?.list?.getSnapshot?.()?.byId;
			if (byId === void 0) return void 0;
			const rows = Object.values(byId).filter((session) => session.cwd !== void 0 && session.cwd.length > 0);
			if (rows.length === 0) return void 0;
			const running = rows.filter((session) => session.running === true);
			const pool = running.length > 0 ? running : rows;
			pool.sort((a, b) => {
				const delta = (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
				return delta !== 0 ? delta : a.cwd < b.cwd ? -1 : 1;
			});
			return pool[0]?.cwd;
		}
		/** 样式与插件实例一起卸载，热更新时替换旧样式。 */
		function injectPanelCss() {
			if (typeof document === "undefined") return () => {};
			const tagId = "dsh-auto-memory/panel.css";
			document.querySelector("style[data-plugin-css=\"dsh-auto-memory/panel.css\"]")?.remove();
			const tag = document.createElement("style");
			tag.dataset.plugin = "dsh-auto-memory";
			tag.dataset.pluginCss = tagId;
			tag.textContent = PANEL_CSS;
			document.head.appendChild(tag);
			return () => {
				tag.remove();
			};
		}
		/**
		* 注册侧栏入口与记忆管理面板。
		* unified 模式只注册词典与样式，界面由外层「记忆中枢」统一外壳承载。
		*/
		function apply(ctx, options = {}) {
			ctx.effect(() => ctx.locale.register(NS, {
				zh,
				en
			}), "dsh-auto-memory: dictionaries");
			ctx.effect(injectPanelCss, "dsh-auto-memory: styles");
			if (options && options.unified) return;
			const t = ctx.locale.bind(NS);
			ctx.slots.inject("main", () => ctx.slots.register({
				name: "main",
				key: PANEL_ID,
				locale: NS,
				inject: () => memoryFace(ctx)
			}, MemoryPage));
			ctx.slots.inject("sidebar.panellist", () => ctx.slots.register({
				name: "sidebar.panellist",
				id: PANEL_ID,
				order: 50,
				label: () => t("panel"),
				locale: NS
			}, MemoryPanelIcon));
		}
		exports.MemoryPage = MemoryPage;
		exports.NS = NS;
		exports.PANEL_CSS = PANEL_CSS;
		exports.PANEL_ID = PANEL_ID;
		exports.apply = apply;
		exports.inject = inject;
		exports.memoryFace = memoryFace;
      return module.exports
    }

    function mountNotes(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useMemo, useRef, useCallback } = React

    const NS = 'dsh-note'
    const API = '/api/dsh-note'

    // ------------------------------------------------------------- host tips
    // 宿主的核心按钮都用设计系统的 Tooltip 包一层（深色气泡、悬停即出）；插件塞进
    // 宿主插槽的按钮宿主不会替它包。只挂原生 title 的话，提示要等约一秒、跟随鼠标、
    // 还是系统样式，观感上像"这个图标没有提示"。能拿到 primitives 就复用宿主组件，
    // 拿不到（更老的宿主）退回原生 title。
    const hostPrimitives = (() => {
      try {
        return require('@deepseek-ai/dsh-client-ui-primitives')
      } catch {
        return null
      }
    })()
    const HostTooltip = hostPrimitives && typeof hostPrimitives.Tooltip === 'function' ? hostPrimitives.Tooltip : null

    /** 提示文案落到按钮上：补 aria-label，去掉会被系统接管的原生 title。 */
    function tipChild(child, label) {
      const props = child.props || {}
      const extra = {}
      if (props['aria-label'] === undefined) extra['aria-label'] = label
      if (props.title !== undefined) extra.title = undefined
      if (HostTooltip === null) extra.title = label
      return React.cloneElement(child, extra)
    }

    /** 宿主风格气泡提示；宿主没提供 Tooltip 时退回原生 title。 */
    function Tip({ label, side = 'bottom', delayMs = 0, children }) {
      if (!React.isValidElement(children) || label === undefined || label === null || label === '') return children
      const child = tipChild(children, label)
      return HostTooltip === null ? child : h(HostTooltip, { label, side, delayMs, portal: true }, child)
    }

    // ---------------------------------------------------------------- locale
    const ZH = {
      'panel.label': '笔记',
      'page.new': '新建',
      'page.newFolder': '新建文件夹',
      'page.folderName': '文件夹名称',
      'page.create': '创建',
      'page.cancel': '取消',
      'page.allNotes': '全部笔记',
      'page.showSummary': '切换到摘要列表',
      'page.showTree': '切换到目录树',
      'page.sortTitle': '按标题排序',
      'page.sortUpdated': '按更新时间排序',
      'page.collapseAll': '收起全部文件夹',
      'page.newInFolder': '在此文件夹新建笔记',
      'page.folderError': '创建失败，名称可能已存在',
      'link.join': '加入对话',
      'link.saveAnswer': '存为笔记 · 这条回答',
      'link.saveTitle': '存为笔记',
      'link.related': '关联笔记',
      'link.relatedScope': '关联笔记 · 本会话引用的笔记',
      'link.sources': '来源与关联',
      'link.source': '来源回答',
      'link.openNote': '打开笔记',
      'link.openSaved': '打开刚存的笔记',
      'link.current': '当前对话',
      'link.newSession': '新建对话（当前工作区）',
      'link.draftHint': '内容会加入对话草稿，保留已有草稿和引用，由你发送。',
      'link.snapshotHint': '加入的是此刻的笔记快照，后续编辑不会改变已发送的内容。',
      'link.saved': '回答已保存',
      'link.existing': '这条回答已经保存，可直接打开笔记。',
      'link.createNote': '新建笔记',
      'link.appendNote': '追加到已有笔记',
      'link.target': '目标笔记',
      'link.targetSearch': '搜索标题或文件夹…',
      'link.selected': '已选',
      'link.noTargetMatch': '没有匹配的笔记',
      'link.title': '笔记标题',
      'link.folder': '保存位置',
      'link.vaultRoot': '笔记库根目录',
      'link.loading': '读取中…',
      'link.save': '保存',
      'link.close': '关闭',
      'link.noNotes': '还没有关联笔记',
      'link.full': '整篇笔记',
      'link.selection': '选中文字',
      'link.reference': '加入过此会话草稿',
      'link.back': '返回来源会话',
      'link.waitSave': '正在保存笔记，请稍后加入对话',
      'link.blocked': '目标对话暂时不能编辑，内容仍保留在此窗口。请稍后重试。',
      'link.truncated': '内容较长，本次只加入前 12000 个字符；可改为选中一段文字。',
      'page.search': '搜索笔记',
      'page.emptyList': '还没有笔记',
      'page.emptyListHint': '点击「新建」写第一篇',
      'page.emptySelect': '选择左侧的一篇笔记',
      'page.emptySelectHint': '或者新建一篇，支持 Markdown 与双栏预览',
      'page.count': (n) => `共 ${n} 篇`,
      'page.copy': '复制',
      'page.copied': '已复制',
      'page.delete': '删除',
      'page.deleteConfirm': '删除后不可恢复，确定删除这篇笔记？',
      'page.pin': '置顶',
      'page.unpin': '取消置顶',
      'page.star': '收藏',
      'page.unstar': '取消收藏',
      'page.searchTodos': '搜索待办、笔记标题或标签',
      'page.noMatch': '没有匹配的笔记',
      'page.noMatchHint': '试试更短的关键词，或换一个标签',
      'page.searchResults': (n) => `搜索结果 · ${n} 篇`,
      'page.more': '更多操作',
      'page.views': '切换视图',
      'right.title': '工作区笔记',
      'right.guide': '按工作区浏览笔记，点开即读',
      'right.workspace': '工作区',
      'right.all': '全部笔记',
      'right.wholeVault': '整个笔记库',
      'right.folder': (name) => `文件夹 · ${name}`,
      'right.noWorkspace': '未识别当前工作区，显示全部笔记',
      'right.count': (n) => `${n} 篇`,
      'right.search': '搜索工作区笔记',
      'right.refresh': '刷新',
      'right.loading': '读取中…',
      'right.loadFailed': '读取笔记失败',
      'right.empty': '这个工作区还没有笔记',
      'right.emptyHint': '可以查看全部笔记，或在这里新建一篇。',
      'right.emptyAll': '笔记库还是空的',
      'right.emptyAllHint': '新建一篇，开始记录。',
      'right.noMatch': '没有匹配的笔记',
      'right.noMatchHint': '换个关键词，或清空搜索。',
      'right.clearSearch': '清空搜索',
      'right.newNote': '新建笔记',
      'right.untitled': '未命名笔记',
      'right.openPanel': '在完整面板打开',
      'right.edit': '在完整面板中编辑',
      'insert.button': '插入笔记',
      'insert.chipLabel': '笔记',
      'insert.title': '插入笔记到对话',
      'insert.hint': '选一篇或几篇笔记加入当前对话草稿：只插入此刻的快照，不会自动发送。',
      'insert.search': '搜索笔记…',
      'insert.empty': '没有匹配的笔记',
      'insert.confirm': (n) => `插入 ${n} 篇`,
      'insert.scope': '插入范围',
      'insert.scopeFull': '整篇笔记',
      'insert.scopeSelection': '选中片段',
      'insert.noSelection': '先在笔记正文里选中一段文字，再点这枚按钮，就能只带那一段。',
      'right.back': '返回列表',
      'right.updated': (day) => `更新于 ${day}`,
      'right.showAll': '查看全部笔记',
      'right.showScoped': '只看工作区',
      'right.createFailed': '新建笔记失败',
      'page.noStars': '还没有收藏的笔记',
      'page.noStarsHint': '点击笔记右上角的星标即可收藏',
      'page.reload': '重新载入',
      'page.reloadConfirm': '重新载入会放弃当前尚未保存的修改，是否继续？',
      'page.preview': '预览',
      'page.split': '分栏',
      'page.resize': '调整分栏宽度',
      'page.edit': '编辑',
      'page.titlePlaceholder': '笔记标题',
      'page.tagsPlaceholder': '添加标签',
      'page.saved': '已保存',
      'page.saving': '保存中…',
      'page.dirty': '未保存',
      'page.saveFailed': '保存失败',
      'page.deposit': '存为笔记',
      'page.depositScope': '存为笔记 · 整段会话',
      'page.depositing': '保存中…',
      'page.deposited': '已沉淀为笔记',
      'page.depositFailed': '沉淀失败',
      'nav.all': '笔记',
      'nav.recent': '最近',
      'nav.todos': '待办',
      'nav.starred': '收藏',
      'nav.tags': '标签',
      'todos.empty': '还没有待办',
      'todos.noMatch': '没有匹配的待办',
      'todos.done': '已完成',
      'todos.all': '全部',
      'todos.open': '未完成',
      'todos.noOpen': '没有未完成待办',
      'todos.noDone': '还没有完成的待办',
      'todos.summary': (done, total) => `${done} / ${total} 已完成`,
      'todos.from': '来自',
      'toolbar.body': '正文',
      'toolbar.bold': '加粗',
      'toolbar.italic': '斜体',
      'toolbar.code': '行内代码',
      'toolbar.codeBlock': '代码块',
      'toolbar.heading': '标题',
      'toolbar.list': '列表',
      'toolbar.task': '待办项',
      'toolbar.quote': '引用',
      'toolbar.link': '链接',
      'toolbar.table': '表格',
      'status.refresh': '刷新',
      'view.hint': '⌘S 保存 · ⌘K 搜索',
      'page.settings': '笔记设置',
      'settings.label': '笔记',
      'settings.root': '笔记库目录',
      'settings.rootDesc': 'Markdown 文件所在的文件夹；保存后插件会重新加载并立即使用新目录',
      'settings.save': '保存',
      'settings.saved': '已保存，插件正在重新加载…',
      'settings.saveFailed': '保存失败',
      'settings.stats': '当前库',
      'settings.statsValue': (counts) => `${counts.notes} 篇 · ${counts.folders} 个文件夹 · ${counts.tags} 个标签 · ${counts.todos} 个待办`,
      'settings.open': '打开笔记面板',
      'settings.openDesc': '与对话页平级的笔记库',
      'settings.openButton': '打开',
      'settings.shortcuts': '快捷键',
      'settings.shortcutsDesc': '⌘K 搜索笔记 · ⌘S 立即保存',
      'settings.format': '数据格式',
      'settings.formatDesc': '每篇笔记一个 Markdown 文件，frontmatter 存标题、标签、时间与来源；可直接用 git 或 Obsidian 打开',
      'settings.loadFailed': '读取笔记库失败',
      'settings.font': '字号',
      'settings.fontDesc': '笔记列表与正文的文字大小，只影响本机',
      'settings.fontSmall': '小',
      'settings.fontStandard': '标准',
      'settings.fontLarge': '大',
      'settings.fontXLarge': '特大',
    }

    const EN = {
      'panel.label': 'Notes',
      'page.new': 'New',
      'page.newFolder': 'New folder',
      'page.folderName': 'Folder name',
      'page.create': 'Create',
      'page.cancel': 'Cancel',
      'page.allNotes': 'All notes',
      'page.showSummary': 'Switch to summary list',
      'page.showTree': 'Switch to folder tree',
      'page.sortTitle': 'Sort by title',
      'page.sortUpdated': 'Sort by last update',
      'page.collapseAll': 'Collapse all folders',
      'page.newInFolder': 'New note in this folder',
      'page.folderError': 'Could not create folder; the name may already exist',
      'link.join': 'Add to chat',
      'link.saveAnswer': 'Save as note · this answer',
      'link.saveTitle': 'Save as note',
      'link.related': 'Linked notes',
      'link.relatedScope': 'Linked notes · cited in this chat',
      'link.sources': 'Sources and links',
      'link.source': 'Source answer',
      'link.openNote': 'Open note',
      'link.openSaved': 'Open the saved note',
      'link.current': 'Current chat',
      'link.newSession': 'New chat (current workspace)',
      'link.draftHint': 'Add this snapshot to the draft, preserving existing text and references. You choose when to send.',
      'link.snapshotHint': 'Later note edits do not change the snapshot already sent.',
      'link.saved': 'Answer saved',
      'link.existing': 'This answer is already saved. You can open the note.',
      'link.createNote': 'New note',
      'link.appendNote': 'Append to an existing note',
      'link.target': 'Target note',
      'link.targetSearch': 'Search titles or folders…',
      'link.selected': 'Selected',
      'link.noTargetMatch': 'No matching notes',
      'link.title': 'Note title',
      'link.folder': 'Folder',
      'link.vaultRoot': 'Vault root',
      'link.loading': 'Loading…',
      'link.save': 'Save',
      'link.close': 'Close',
      'link.noNotes': 'No linked notes yet',
      'link.full': 'Whole note',
      'link.selection': 'Selected text',
      'link.reference': 'Added to this chat draft',
      'link.back': 'Return to source chat',
      'link.waitSave': 'Wait for the note to finish saving before adding it to a chat',
      'link.blocked': 'The target draft cannot be edited yet. Your content is retained here; try again later.',
      'link.truncated': 'Only the first 12000 characters will be added. You can select a shorter passage instead.',
      'page.search': 'Search notes',
      'page.emptyList': 'No notes yet',
      'page.emptyListHint': 'Use New to write the first one',
      'page.emptySelect': 'Select a note on the left',
      'page.emptySelectHint': 'Or create one — Markdown with split preview',
      'page.count': (n) => `${n} notes`,
      'page.copy': 'Copy',
      'page.copied': 'Copied',
      'page.delete': 'Delete',
      'page.deleteConfirm': 'Delete this note? This cannot be undone.',
      'page.pin': 'Pin',
      'page.unpin': 'Unpin',
      'page.star': 'Star',
      'page.unstar': 'Unstar',
      'page.searchTodos': 'Search todos, note titles or tags',
      'page.noMatch': 'No matching notes',
      'page.noMatchHint': 'Try a shorter keyword or another tag',
      'page.searchResults': (n) => `${n} result${n === 1 ? '' : 's'}`,
      'page.more': 'More actions',
      'page.views': 'Switch view',
      'right.title': 'Workspace notes',
      'right.guide': 'Browse notes in this workspace',
      'right.workspace': 'Workspace',
      'right.all': 'All notes',
      'right.wholeVault': 'Whole vault',
      'right.folder': (name) => `Folder · ${name}`,
      'right.noWorkspace': 'Workspace not found; showing all notes',
      'right.count': (n) => `${n} note${n === 1 ? '' : 's'}`,
      'right.search': 'Search workspace notes',
      'right.refresh': 'Refresh',
      'right.loading': 'Loading…',
      'right.loadFailed': 'Could not load notes',
      'right.empty': 'No notes in this workspace yet',
      'right.emptyHint': 'Show all notes, or create one here.',
      'right.emptyAll': 'The vault is empty',
      'right.emptyAllHint': 'Create a note to start.',
      'right.noMatch': 'No matching notes',
      'right.noMatchHint': 'Try another keyword or clear the search.',
      'right.clearSearch': 'Clear search',
      'right.newNote': 'New note',
      'right.untitled': 'Untitled note',
      'right.openPanel': 'Open in full panel',
      'right.edit': 'Edit in full panel',
      'insert.button': 'Insert notes',
      'insert.chipLabel': 'Note',
      'insert.title': 'Insert notes into the chat',
      'insert.hint': 'Add one or more notes to the draft. Only this snapshot goes in, and nothing is sent for you.',
      'insert.search': 'Search notes…',
      'insert.empty': 'No matching notes',
      'insert.confirm': (n) => `Insert ${n}`,
      'insert.scope': 'What to insert',
      'insert.scopeFull': 'Whole notes',
      'insert.scopeSelection': 'Selected passage',
      'insert.noSelection': 'Select a passage in a note first, then use this button to carry just that text over.',
      'right.back': 'Back to list',
      'right.updated': (day) => `Updated ${day}`,
      'right.showAll': 'Show all notes',
      'right.showScoped': 'Workspace only',
      'right.createFailed': 'Could not create the note',
      'page.noStars': 'No starred notes yet',
      'page.noStarsHint': 'Use the star in the note header to add one',
      'page.reload': 'Reload',
      'page.reloadConfirm': 'Reloading discards unsaved local edits. Continue?',
      'page.preview': 'Preview',
      'page.split': 'Split',
      'page.resize': 'Resize split panes',
      'page.edit': 'Edit',
      'page.titlePlaceholder': 'Note title',
      'page.tagsPlaceholder': 'Add tag',
      'page.saved': 'Saved',
      'page.saving': 'Saving…',
      'page.dirty': 'Unsaved',
      'page.saveFailed': 'Save failed',
      'page.deposit': 'Save as note',
      'page.depositScope': 'Save as note · whole chat',
      'page.depositing': 'Saving…',
      'page.deposited': 'Saved as note',
      'page.depositFailed': 'Failed',
      'nav.all': 'Notes',
      'nav.recent': 'Recent',
      'nav.todos': 'Todos',
      'nav.starred': 'Starred',
      'nav.tags': 'Tags',
      'todos.empty': 'No todos yet',
      'todos.noMatch': 'No matching todos',
      'todos.done': 'Completed',
      'todos.all': 'All',
      'todos.open': 'Open',
      'todos.noOpen': 'No open todos',
      'todos.noDone': 'Nothing completed yet',
      'todos.summary': (done, total) => `${done} / ${total} done`,
      'todos.from': 'from',
      'toolbar.body': 'Body',
      'toolbar.bold': 'Bold',
      'toolbar.italic': 'Italic',
      'toolbar.code': 'Inline code',
      'toolbar.codeBlock': 'Code block',
      'toolbar.heading': 'Heading',
      'toolbar.list': 'List',
      'toolbar.task': 'Task',
      'toolbar.quote': 'Quote',
      'toolbar.link': 'Link',
      'toolbar.table': 'Table',
      'status.refresh': 'Refresh',
      'view.hint': '⌘S save · ⌘K search',
      'page.settings': 'Note settings',
      'settings.label': 'Notes',
      'settings.root': 'Vault directory',
      'settings.rootDesc': 'Folder holding the Markdown files; saving reloads the plugin and switches to it immediately',
      'settings.save': 'Save',
      'settings.saved': 'Saved — the plugin is reloading…',
      'settings.saveFailed': 'Save failed',
      'settings.stats': 'Current vault',
      'settings.statsValue': (counts) => `${counts.notes} notes · ${counts.folders} folders · ${counts.tags} tags · ${counts.todos} todos`,
      'settings.open': 'Open the notes panel',
      'settings.openDesc': 'The vault sitting beside the conversation',
      'settings.openButton': 'Open',
      'settings.shortcuts': 'Shortcuts',
      'settings.shortcutsDesc': '⌘K search notes · ⌘S save now',
      'settings.format': 'Data format',
      'settings.formatDesc': 'One Markdown file per note, with title, tags, timestamps and sources in frontmatter; opens directly in git or Obsidian',
      'settings.loadFailed': 'Could not read the vault',
      'settings.font': 'Text size',
      'settings.fontDesc': 'Size of the note list and body text; stored on this machine',
      'settings.fontSmall': 'Small',
      'settings.fontStandard': 'Default',
      'settings.fontLarge': 'Large',
      'settings.fontXLarge': 'XL',
    }

    // ------------------------------------------------------------------- api
    async function api(action, payload) {
      const response = await fetch(API, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, ...(payload ?? {}) }),
      })
      let body
      try {
        body = await response.json()
      } catch {
        throw new Error('HTTP ' + response.status)
      }
      if (body.ok !== true) throw new Error(body.error ?? 'HTTP ' + response.status)
      return body
    }

    // -------------------------------------------------------------- markdown
    function escapeHtml(value) {
      return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
    }

    function inline(text) {
      let out = escapeHtml(text)
      out = out.replace(/`([^`]+)`/g, '<code>$1</code>')
      out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>')
      out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
      out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer noopener">$1</a>')
      return out
    }

    function renderMarkdown(source) {
      const lines = String(source ?? '').replace(/\r\n/g, '\n').split('\n')
      const out = []
      let index = 0
      let listOpen = false
      let listTag = 'ul'

      const splitRow = (row) =>
        row
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((cell) => cell.trim())

      const alignOf = (cell) => {
        const left = cell.startsWith(':')
        const right = cell.endsWith(':')
        if (left && right) return 'center'
        if (right) return 'right'
        if (left) return 'left'
        return ''
      }

      const closeList = () => {
        if (!listOpen) return
        out.push('</' + listTag + '>')
        listOpen = false
      }
      const openList = (tag, className) => {
        if (listOpen && listTag !== tag) closeList()
        if (listOpen) return
        listTag = tag
        out.push('<' + tag + (className ? ' class="' + className + '"' : '') + '>')
        listOpen = true
      }

      while (index < lines.length) {
        const line = lines[index]

        if (/^```/.test(line)) {
          closeList()
          const lang = line.slice(3).trim()
          index += 1
          const buffer = []
          while (index < lines.length && !/^```/.test(lines[index])) {
            buffer.push(lines[index])
            index += 1
          }
          index += 1
          out.push(
            '<pre class="dn-code" data-lang="' + escapeHtml(lang) + '"><code>' + escapeHtml(buffer.join('\n')) + '</code></pre>',
          )
          continue
        }

        if (/^\s*$/.test(line)) {
          closeList()
          index += 1
          continue
        }

        const heading = /^(#{1,6})\s+(.*)$/.exec(line)
        if (heading !== null) {
          closeList()
          const level = heading[1].length
          out.push('<h' + level + '>' + inline(heading[2]) + '</h' + level + '>')
          index += 1
          continue
        }

        if (/^\s*([-*_])\s*\1\s*\1[\s\1]*$/.test(line)) {
          closeList()
          out.push('<hr/>')
          index += 1
          continue
        }

        const task = /^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/.exec(line)
        if (task !== null) {
          openList('ul', 'dn-tasks')
          const done = task[1] !== ' '
          out.push(
            '<li class="dn-task' + (done ? ' dn-task-done' : '') + '"><span class="dn-check">' + (done ? '✓' : '') + '</span><span>' + inline(task[2]) + '</span></li>',
          )
          index += 1
          continue
        }

        const bullet = /^\s*[-*]\s+(.*)$/.exec(line)
        if (bullet !== null) {
          openList('ul')
          out.push('<li>' + inline(bullet[1]) + '</li>')
          index += 1
          continue
        }

        const ordered = /^\s*\d+\.\s+(.*)$/.exec(line)
        if (ordered !== null) {
          openList('ol')
          out.push('<li>' + inline(ordered[1]) + '</li>')
          index += 1
          continue
        }

        const quote = /^\s*>\s?(.*)$/.exec(line)
        if (quote !== null) {
          closeList()
          out.push('<blockquote>' + inline(quote[1]) + '</blockquote>')
          index += 1
          continue
        }

        const isTableHead = line.includes('|') && index + 1 < lines.length && /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/.test(lines[index + 1]) && lines[index + 1].includes('-')
        if (isTableHead) {
          closeList()
          const header = splitRow(line)
          const aligns = splitRow(lines[index + 1]).map(alignOf)
          index += 2
          const rows = []
          while (index < lines.length && lines[index].includes('|') && !/^\s*$/.test(lines[index])) {
            rows.push(splitRow(lines[index]))
            index += 1
          }
          const th = header
            .map((cell, column) => '<th' + (aligns[column] ? ' style="text-align:' + aligns[column] + '"' : '') + '>' + inline(cell) + '</th>')
            .join('')
          const body = rows
            .map(
              (row) =>
                '<tr>' +
                row
                  .map((cell, column) => '<td' + (aligns[column] ? ' style="text-align:' + aligns[column] + '"' : '') + '>' + inline(cell) + '</td>')
                  .join('') +
                '</tr>',
            )
            .join('')
          out.push('<table><thead><tr>' + th + '</tr></thead><tbody>' + body + '</tbody></table>')
          continue
        }

        closeList()
        const paragraph = [line]
        index += 1
        while (
          index < lines.length &&
          !/^\s*$/.test(lines[index]) &&
          !/^(#{1,6}\s|```|\s*[-*]\s|\s*\d+\.\s|\s*>)/.test(lines[index]) &&
          !(lines[index].includes('|') && index + 1 < lines.length && lines[index + 1].includes('|') && /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/.test(lines[index + 1]))
        ) {
          paragraph.push(lines[index])
          index += 1
        }
        out.push('<p>' + inline(paragraph.join(' ')) + '</p>')
      }

      closeList()
      return out.join('\n')
    }

    /** Markdown with wide tables wrapped so they scroll inside narrow panes. */
    function renderPreview(source) {
      return renderMarkdown(source)
        .replace(/<table>/g, '<div class="dn-table-wrap"><table>')
        .replace(/<\/table>/g, '</table></div>')
    }

    // ---------------------------------------------------------------- styles
    const CSS = `      /* ------------------------------------------------------------- paper & ink
         Warm paper surfaces over the Harness theme, ink text, a teal brush
         accent, and a vermillion seal kept for favourites and pins. Every
         colour derives from the host tokens, so light and dark both follow. */
      .dn-page,.dn-set,.dn-modal-shade,.dn-hdrbtn,.dn-answer-action,.dn-link,.dn-right,.dn-composer-action{
        --dn-ink:var(--dsw-alias-label-primary);
        --dn-ink-2:var(--dsw-alias-label-secondary);
        --dn-paper:color-mix(in srgb,var(--dsw-alias-bg-base) 96%,#c9a06a);
        --dn-paper-2:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 95%,#c9a06a);
        --dn-paper-3:color-mix(in srgb,var(--dsw-alias-bg-layer-2) 94%,#c9a06a);
        --dn-line:color-mix(in srgb,var(--dn-ink) 14%,transparent);
        --dn-line-soft:color-mix(in srgb,var(--dn-ink) 7%,transparent);
        --dn-accent:color-mix(in srgb,#2f6f6b 74%,var(--dn-ink));
        --dn-accent-soft:color-mix(in srgb,var(--dn-accent) 12%,transparent);
        --dn-seal:color-mix(in srgb,#b8432c 80%,var(--dn-ink));
        --dn-serif:"Songti SC","Noto Serif CJK SC","Source Han Serif SC","STSong",Georgia,serif;
        --dn-mono:var(--ds-font-family-code,ui-monospace,SFMono-Regular,Menlo,monospace);
        --dn-r-sm:4px;--dn-r-md:8px;--dn-r-lg:12px;
        --dn-fs-2xs:max(11px,calc(var(--dn-fs,13px) * .846));
        --dn-fs-xs:max(12px,calc(var(--dn-fs,13px) * .923));
        --dn-fs-sm:var(--dn-fs,13px);
        --dn-fs-md:calc(var(--dn-fs,13px) * 1.077);
        --dn-fs-lg:calc(var(--dn-fs,13px) * 1.231);
        --dn-fs-xl:calc(var(--dn-fs,13px) * 1.385);
        --dn-fs-2xl:calc(var(--dn-fs,13px) * 1.615);
        --dn-ease:150ms cubic-bezier(.2,.7,.3,1);
      }
      .dn-page{position:relative;isolation:isolate;display:flex;height:100%;min-height:0;width:100%;background:var(--dn-paper);color:var(--dn-ink);font-size:var(--dn-fs-sm);container-type:inline-size;}
      .dn-page::before{content:"";position:absolute;inset:0;z-index:0;pointer-events:none;opacity:.05;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");}
      .dn-page>*{position:relative;z-index:1;}
      .dn-page :where(button,a,summary,[tabindex]):focus-visible,.dn-set :where(button,[tabindex]):focus-visible,.dn-right :where(button,a,summary,[tabindex]):focus-visible{outline:2px solid var(--dn-accent);outline-offset:2px;}
      .dn-page :where(input,textarea):focus-visible,.dn-set :where(input):focus-visible,.dn-right :where(input,textarea):focus-visible{outline:none;}
      .dn-page :where(button,input,textarea){font:inherit;}
      .dn-right :where(button,input,textarea){font:inherit;}
      @media (prefers-reduced-motion:reduce){.dn-page *,.dn-set *,.dn-modal-shade *,.dn-right *{transition-duration:0ms!important;animation-duration:0ms!important;}}

      /* -------------------------------------------------------- brand & views */
      .dn-viewmenu{flex:1;min-width:0;}
      .dn-viewtrigger{display:flex;align-items:center;gap:6px;min-width:0;padding:2px 0;border-radius:var(--dn-r-sm);color:var(--dn-ink);cursor:pointer;list-style:none;}
      .dn-viewtrigger::-webkit-details-marker{display:none;}
      .dn-viewtrigger:hover .dn-sectiontitle{color:var(--dn-accent);}
      .dn-viewtrigger>svg{flex:none;width:12px;height:12px;color:var(--dn-ink-2);transform:rotate(90deg);transition:transform var(--dn-ease),color var(--dn-ease);}
      .dn-viewmenu[open] .dn-viewtrigger>svg{transform:rotate(-90deg);color:var(--dn-accent);}
      .dn-seal-mark{flex:none;display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:4px;background:var(--dn-seal);color:#fff7ee;font-family:var(--dn-serif);font-size:11px;font-weight:600;line-height:1;transform:rotate(-2deg);box-shadow:inset 0 0 0 1px #ffffff2e;user-select:none;}
      .dn-viewpanel{position:absolute;left:12px;right:12px;top:calc(100% + 4px);z-index:40;display:flex;flex-direction:column;gap:1px;padding:5px;border:1px solid var(--dn-line);border-radius:var(--dn-r-md);background:var(--dn-paper);box-shadow:0 12px 32px color-mix(in srgb,var(--dn-ink) 16%,transparent);}
      .dn-viewitem{display:flex;align-items:center;gap:8px;width:100%;padding:7px 9px;border:0;border-radius:var(--dn-r-sm);background:transparent;color:var(--dn-ink);font:inherit;font-size:var(--dn-fs-xs);text-align:left;cursor:pointer;transition:background var(--dn-ease),color var(--dn-ease);}
      .dn-viewitem:hover{background:var(--dn-paper-3);}
      .dn-viewitem.on{color:var(--dn-accent);font-weight:600;}
      .dn-viewitem svg{flex:none;width:16px;height:16px;}
      .dn-viewlabel{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
      .dn-viewcount{flex:none;min-width:18px;padding:0 5px;border-radius:999px;background:var(--dn-accent-soft);color:var(--dn-accent);font-size:var(--dn-fs-2xs);line-height:1.6;text-align:center;font-variant-numeric:tabular-nums;}
      .dn-viewcheck{flex:none;display:inline-flex;color:var(--dn-accent);}
      .dn-viewcheck svg{width:13px;height:13px;}
      .dn-viewsep{height:1px;margin:4px;background:var(--dn-line-soft);}

      /* ------------------------------------------------------------- list pane */
      .dn-listpane{width:268px;box-sizing:border-box;flex:none;display:flex;flex-direction:column;min-height:0;border-right:1px solid var(--dn-line);background:var(--dn-paper-2);}
      .dn-listhead{display:flex;flex-direction:column;gap:8px;padding:14px 12px 10px;}
      .dn-listtop{display:flex;flex-direction:column;align-items:stretch;gap:8px;}
      .dn-search{width:100%;box-sizing:border-box;height:30px;padding:0 10px;border-radius:var(--dn-r-md);border:1px solid var(--dn-line);background:var(--dn-paper-3);color:var(--dn-ink);font-size:var(--dn-fs-xs);outline:none;transition:border-color var(--dn-ease),background var(--dn-ease);}
      .dn-search::placeholder{color:var(--dn-ink-2);}
      .dn-search:focus{border-color:var(--dn-accent);background:var(--dn-paper);}
      .dn-new{flex:none;display:inline-flex;align-items:center;justify-content:center;gap:6px;height:32px;padding:0 12px;border-radius:var(--dn-r-md);border:1px solid transparent;background:var(--dn-accent);color:var(--dn-paper);font-size:var(--dn-fs-xs);font-weight:600;cursor:pointer;transition:background var(--dn-ease),color var(--dn-ease),transform var(--dn-ease),filter var(--dn-ease);}
      .dn-new:hover{filter:brightness(1.08);}
      .dn-new:active{transform:translateY(1px);}
      .dn-new:disabled{opacity:.45;cursor:default;transform:none;}
      .dn-new svg{width:14px;height:14px;}
      .dn-listmeta{display:flex;align-items:center;justify-content:space-between;color:var(--dn-ink-2);font-size:var(--dn-fs-2xs);font-variant-numeric:tabular-nums;}
      .dn-sectionhead{position:relative;display:flex;align-items:center;gap:2px;margin:0;padding:8px 12px;border-top:1px solid var(--dn-line-soft);min-height:38px;}
      .dn-sectiontitle{flex:1;min-width:0;font-family:var(--dn-serif);font-size:var(--dn-fs-md);font-weight:600;letter-spacing:.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
      .dn-listaction{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:4px;border:0;border-radius:var(--dn-r-sm);background:transparent;color:var(--dn-ink-2);cursor:pointer;transition:background var(--dn-ease),color var(--dn-ease);}
      .dn-listaction svg{width:14px;height:14px;}
      .dn-listaction:hover{background:var(--dn-paper-3);color:var(--dn-accent);}
      .dn-viewmenu[open]~.dn-listaction{opacity:0;visibility:hidden;pointer-events:none;}
      .dn-folderform{display:flex;flex-direction:column;gap:8px;padding:8px 12px 12px;font-size:var(--dn-fs-2xs);}
      .dn-folderform input{width:100%;box-sizing:border-box;}
      .dn-folderform-actions{display:flex;justify-content:flex-end;gap:6px;}
      .dn-foldererror{color:var(--dsw-alias-state-error-primary);}
      .dn-tagrow{display:flex;flex-wrap:wrap;gap:5px;padding:8px 12px;border-bottom:1px solid var(--dn-line-soft);}
      .dn-tagchip{border:1px solid var(--dn-line);background:transparent;color:var(--dn-ink-2);border-radius:999px;padding:2px 9px;font:inherit;font-size:var(--dn-fs-2xs);cursor:pointer;line-height:1.6;transition:background var(--dn-ease),color var(--dn-ease),border-color var(--dn-ease);}
      .dn-tagchip:hover{color:var(--dn-ink);border-color:var(--dn-line);background:var(--dn-paper-3);}
      .dn-tagchip.on{background:var(--dn-accent);border-color:transparent;color:#fff;}

      /* ------------------------------------------------------------ list rows */
      .dn-rows{flex:1;min-height:0;overflow-y:auto;margin:0;padding:4px 8px 12px;list-style:none;scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--dn-ink) 18%,transparent) transparent;}
      .dn-row{position:relative;display:flex;flex-direction:column;gap:3px;padding:8px 10px;margin:2px 0;border-radius:var(--dn-r-md);cursor:pointer;border:1px solid transparent;transition:background var(--dn-ease),box-shadow var(--dn-ease);}
      .dn-row:hover{background:var(--dn-paper-3);}
      .dn-row.on{background:color-mix(in srgb,var(--dn-accent) 10%,var(--dn-paper-2));box-shadow:inset 2px 0 0 var(--dn-accent);}
      .dn-row-top{display:flex;align-items:center;gap:6px;min-width:0;}
      .dn-row-title{flex:1;min-width:0;font-size:var(--dn-fs-sm);font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
      .dn-row.on .dn-row-title{color:var(--dn-accent);}
      .dn-row-excerpt{font-size:var(--dn-fs-xs);line-height:1.5;color:var(--dn-ink-2);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word;}
      .dn-row-meta{display:flex;align-items:center;gap:6px;color:var(--dn-ink-2);font-size:var(--dn-fs-2xs);font-variant-numeric:tabular-nums;}
      .dn-pin{color:var(--dn-seal);flex:none;font-size:var(--dn-fs-2xs);}
      .dn-pin svg{width:12px;height:12px;}
      .dn-summary-list{list-style:none;margin:0;padding:0;}
      .dn-tree-scroll{padding-left:0;padding-right:0;}
      .dn-tree,.dn-tree ul{list-style:none;margin:0;padding:0;}
      .dn-tree{padding:0 8px 12px;}
      .dn-tree ul{position:relative;}
      .dn-tree ul::before{content:'';position:absolute;left:calc(13px + var(--dn-level,0)*14px);top:0;bottom:0;width:1px;background:var(--dn-line-soft);pointer-events:none;}
      .dn-tree-node{position:relative;margin:0;padding:0;outline:none;}
      .dn-tree-line{display:flex;align-items:center;gap:6px;height:30px;box-sizing:border-box;padding:0 6px 0 calc(6px + var(--dn-level,0)*14px);border-radius:var(--dn-r-sm);cursor:pointer;transition:background var(--dn-ease),box-shadow var(--dn-ease);}
      .dn-tree-line:hover{background:var(--dn-paper-3);}
      .dn-tree-node[aria-selected=true]>.dn-tree-line{background:color-mix(in srgb,var(--dn-accent) 11%,var(--dn-paper-2));box-shadow:inset 2px 0 0 var(--dn-accent);}
      .dn-tree-node:focus-visible>.dn-tree-line{outline:2px solid var(--dn-accent);outline-offset:-2px;}
      .dn-tree-caret{display:inline-flex;flex:none;width:12px;color:var(--dn-ink-2);}
      .dn-tree-caret svg{width:11px;height:11px;transition:transform 150ms ease;}
      .dn-tree-caret.open svg{transform:rotate(90deg);}
      .dn-tree-icon{display:inline-flex;flex:none;color:var(--dn-ink-2);opacity:.8;}
      .dn-tree-icon svg{width:14px;height:14px;stroke-width:1.5;}
      .dn-tree-node[aria-selected=true]>.dn-tree-line .dn-tree-icon{color:var(--dn-accent);opacity:1;}
      .dn-tree-node[aria-expanded]>.dn-tree-line .dn-tree-label{font-weight:600;}
      .dn-tree-label{flex:1;min-width:0;font-size:var(--dn-fs-xs);font-weight:400;line-height:1.4;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
      .dn-folder-add{opacity:0;flex:none;width:20px;height:20px;}
      .dn-tree-line:hover .dn-folder-add,.dn-tree-line:focus-within .dn-folder-add{opacity:1;}
      .dn-breadcrumb{display:flex;align-items:center;gap:6px;min-height:34px;padding:0 20px;border-bottom:1px solid var(--dn-line-soft);color:var(--dn-ink-2);font-size:var(--dn-fs-2xs);white-space:nowrap;overflow:hidden;}
      .dn-breadcrumb button{border:0;background:transparent;color:inherit;font:inherit;cursor:pointer;padding:2px 0;flex:none;transition:color var(--dn-ease);}
      .dn-breadcrumb button:hover{color:var(--dn-accent);}
      .dn-breadcrumb-current{overflow:hidden;text-overflow:ellipsis;color:var(--dn-ink);}

      /* ------------------------------------------------------- links & sources */
      .dn-note-sources{padding:8px 20px;border-bottom:1px solid var(--dn-line-soft);font-size:var(--dn-fs-2xs);color:var(--dn-ink-2);}
      .dn-note-sources summary{cursor:pointer;}
      .dn-source-row{display:flex;align-items:center;gap:8px;margin:6px 0;}
      .dn-link{border:0;background:transparent;color:var(--dn-accent);font:inherit;cursor:pointer;text-align:left;padding:2px 0;}
      .dn-link:hover{text-decoration:underline;text-underline-offset:2px;}
      .dn-answer-action{display:inline-flex;flex:none;align-items:center;justify-content:center;width:calc(28px + var(--dsh-content-font-delta,0px));height:calc(28px + var(--dsh-content-font-delta,0px));box-sizing:border-box;border:0;background:transparent;color:var(--dsw-alias-label-tertiary,var(--dn-ink-2));line-height:1;cursor:pointer;padding:0;border-radius:var(--dn-r-sm);transition:background var(--dn-ease),color var(--dn-ease);}
      .dn-answer-action:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dn-paper-3));color:var(--dsw-alias-label-secondary,var(--dn-ink));}
      .dn-answer-action:focus-visible{outline:2px solid var(--dn-accent);outline-offset:2px;}
      .dn-answer-action svg{width:calc(17px + var(--dsh-content-font-delta,0px));height:calc(17px + var(--dsh-content-font-delta,0px));}

      /* --------------------------------------------------------------- modals */
      .dn-modal-shade{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;background:color-mix(in srgb,var(--dn-ink) 45%,transparent);backdrop-filter:blur(2px);padding:24px;color:var(--dn-ink);font-size:var(--dn-fs-sm);animation:dn-fade 160ms ease-out;}
      .dn-modal{display:flex;flex-direction:column;width:min(620px,100%);max-height:85vh;box-sizing:border-box;padding:24px;gap:16px;border:1px solid var(--dn-line);border-radius:var(--dn-r-lg);background:var(--dn-paper);box-shadow:0 24px 80px color-mix(in srgb,var(--dn-ink) 28%,transparent);animation:dn-rise 180ms cubic-bezier(.2,.7,.3,1);}
      @keyframes dn-fade{from{opacity:0}to{opacity:1}}
      @keyframes dn-rise{from{opacity:0;transform:translateY(8px) scale(.99)}to{opacity:1;transform:none}}
      @keyframes dn-pulse{0%,100%{opacity:1}50%{opacity:.35}}
      .dn-modal-heading{display:flex;align-items:center;gap:12px;}
      .dn-modal-heading h2{font-family:var(--dn-serif);font-size:var(--dn-fs-lg);line-height:1.4;margin:0;flex:1;font-weight:600;letter-spacing:.01em;}
      .dn-modal-main{min-height:0;overflow:auto;display:flex;flex-direction:column;gap:12px;}
      .dn-modal label{display:flex;flex-direction:column;gap:6px;font-size:var(--dn-fs-xs);color:var(--dn-ink-2);}
      .dn-modal input,.dn-modal select{box-sizing:border-box;width:100%;height:34px;border:1px solid var(--dn-line);border-radius:var(--dn-r-md);padding:0 10px;background:var(--dn-paper-3);color:var(--dn-ink);font:inherit;font-size:var(--dn-fs-sm);outline:none;transition:border-color var(--dn-ease),background var(--dn-ease);}
      .dn-modal input:focus,.dn-modal select:focus{border-color:var(--dn-accent);background:var(--dn-paper);}
      .dn-target-picker{display:flex;flex-direction:column;gap:8px;min-width:0;}
      .dn-target-search{position:relative;display:flex;align-items:center;}
      .dn-target-search>svg{position:absolute;left:10px;width:15px;height:15px;color:var(--dn-ink-2);pointer-events:none;}
      .dn-target-search input{padding-left:32px;}
      .dn-target-selected{display:flex;align-items:baseline;gap:6px;min-width:0;font-size:var(--dn-fs-2xs);line-height:1.5;color:var(--dn-ink-2);}
      .dn-target-selected span{flex:none;}
      .dn-target-selected strong{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dn-ink);font-weight:600;}
      .dn-target-list{position:relative;display:flex;flex-direction:column;gap:1px;max-height:216px;min-height:44px;overflow-y:auto;overscroll-behavior:contain;padding:4px;border:1px solid var(--dn-line);border-radius:var(--dn-r-md);background:var(--dn-paper-2);scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--dn-ink) 18%,transparent) transparent;}
      .dn-target-option{display:flex;align-items:flex-start;gap:8px;width:100%;box-sizing:border-box;padding:7px 8px;border:0;border-radius:var(--dn-r-sm);background:transparent;color:var(--dn-ink);font:inherit;text-align:left;cursor:pointer;}
      .dn-target-option:hover{background:color-mix(in srgb,var(--dn-ink) 5%,transparent);}
      .dn-target-option[data-active=true]{background:color-mix(in srgb,var(--dn-ink) 7%,transparent);box-shadow:inset 0 0 0 1px var(--dn-line);}
      .dn-target-option[aria-selected=true]{background:var(--dn-accent-soft);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--dn-accent) 32%,transparent);}
      .dn-target-option[aria-selected=true] .dn-target-title{color:var(--dn-accent);font-weight:600;}
      .dn-target-check{flex:none;display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;margin-top:2px;color:var(--dn-accent);}
      .dn-target-check svg{width:14px;height:14px;}
      .dn-target-copy{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;}
      .dn-target-title{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere;font-size:var(--dn-fs-sm);font-weight:500;line-height:1.4;}
      .dn-target-folder{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dn-ink-2);font-size:var(--dn-fs-2xs);line-height:1.4;}
      .dn-target-empty{padding:12px 10px;text-align:center;color:var(--dn-ink-2);font-size:var(--dn-fs-xs);}
      .dn-folderfield{display:flex;flex-direction:column;gap:6px;}
      .dn-folderpick{display:flex;align-items:center;gap:6px;min-width:0;}
      .dn-folderpick select{flex:1;min-width:0;}
      .dn-folderadd{flex:none;display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;padding:0;border:1px solid var(--dn-line);border-radius:var(--dn-r-md);background:var(--dn-paper-3);color:var(--dn-ink-2);cursor:pointer;transition:background var(--dn-ease),color var(--dn-ease),border-color var(--dn-ease);}
      .dn-folderadd:hover{background:var(--dn-paper);color:var(--dn-ink);border-color:color-mix(in srgb,var(--dn-accent) 40%,var(--dn-line));}
      .dn-folderadd:disabled{opacity:.5;cursor:default;}
      .dn-folderadd:disabled:hover{background:var(--dn-paper-3);color:var(--dn-ink-2);border-color:var(--dn-line);}
      .dn-folderadd svg{width:16px;height:16px;}
      .dn-foldercreate{border:1px dashed var(--dn-line);border-radius:var(--dn-r-md);background:var(--dn-paper-2);}
      .dn-foldercreate .dn-iconbtn{height:32px;}
      .dn-modal-actions{display:flex;justify-content:flex-end;align-items:center;gap:8px;}
      .dn-modal-primary{border:0;border-radius:var(--dn-r-md);padding:8px 18px;background:var(--dn-accent);color:var(--dn-paper);font:inherit;font-weight:600;cursor:pointer;transition:background var(--dn-ease),color var(--dn-ease),filter var(--dn-ease);}
      .dn-modal-primary:hover{filter:brightness(1.08);}
      .dn-modal button:disabled{opacity:.5;cursor:default;}
      .dn-modal-hint{color:var(--dn-ink-2);font-size:var(--dn-fs-xs);line-height:1.6;margin:0;}
      .dn-modal-error{color:var(--dsw-alias-state-error-primary);font-size:var(--dn-fs-xs);line-height:1.5;white-space:pre-wrap;}
      .dn-modal-preview{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;font-size:var(--dn-fs-xs);line-height:1.6;max-height:240px;overflow:auto;padding:12px;background:var(--dn-paper-2);border:1px solid var(--dn-line-soft);border-radius:var(--dn-r-md);}
      .dn-modal-result{font-size:var(--dn-fs-sm);line-height:1.6;}
      .dn-modal-result .dn-preview{padding:0;}

      /* ----------------------------------------------------------- empty view */
      .dn-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:48px 20px;color:var(--dn-ink-2);text-align:center;font-size:var(--dn-fs-xs);line-height:1.6;}
      .dn-empty-art{color:color-mix(in srgb,var(--dn-accent) 55%,var(--dn-ink-2));opacity:.9;margin-bottom:2px;}
      .dn-empty-title{font-family:var(--dn-serif);font-size:var(--dn-fs-lg);font-weight:600;color:var(--dn-ink);}

      /* --------------------------------------------------------------- editor */
      .dn-editorpane{flex:1;min-width:0;display:flex;flex-direction:column;min-height:0;background:radial-gradient(120% 70% at 18% -10%,color-mix(in srgb,var(--dn-paper) 94%,#fff) 0%,var(--dn-paper) 60%);}
      .dn-editorbody{flex:1;min-width:0;display:flex;flex-direction:column;min-height:0;}
      .dn-edhead{display:flex;align-items:flex-start;gap:10px;padding:16px 24px 6px;}
      .dn-title{flex:1;min-width:0;border:0;background:transparent;color:var(--dn-ink);font-family:var(--dn-serif);font-size:var(--dn-fs-2xl);font-weight:600;letter-spacing:.01em;line-height:1.35;outline:none;padding:0;}
      .dn-title::placeholder{color:var(--dn-ink-2);opacity:.7;}
      .dn-edactions{display:flex;align-items:center;gap:2px;flex:none;padding-top:2px;}
      .dn-iconbtn{display:inline-flex;align-items:center;justify-content:center;gap:4px;height:28px;min-width:28px;padding:0 8px;border-radius:var(--dn-r-sm);border:1px solid transparent;background:transparent;color:var(--dn-ink-2);font-size:var(--dn-fs-xs);cursor:pointer;transition:background var(--dn-ease),color var(--dn-ease),border-color var(--dn-ease);}
      .dn-iconbtn:hover{background:var(--dn-paper-3);color:var(--dn-ink);}
      .dn-iconbtn.on{color:var(--dn-seal);}
      .dn-iconbtn.on svg{fill:currentColor;}
      .dn-iconbtn.danger:hover{color:var(--dsw-alias-state-error-primary);}
      .dn-more{position:relative;display:inline-flex;}
      .dn-more>summary{list-style:none;cursor:pointer;}
      .dn-more>summary::-webkit-details-marker{display:none;}
      .dn-more-menu{position:absolute;right:0;top:calc(100% + 6px);z-index:30;min-width:136px;padding:4px;border:1px solid var(--dn-line);border-radius:var(--dn-r-md);background:var(--dn-paper);box-shadow:0 12px 32px color-mix(in srgb,var(--dn-ink) 18%,transparent);display:flex;flex-direction:column;gap:2px;}
      .dn-more-menu button{display:flex;align-items:center;gap:8px;width:100%;padding:7px 9px;border:0;border-radius:var(--dn-r-sm);background:transparent;color:var(--dn-ink);font:inherit;font-size:var(--dn-fs-xs);text-align:left;cursor:pointer;}
      .dn-more-menu button:hover{background:var(--dn-paper-3);}
      .dn-more-menu button.danger{color:var(--dsw-alias-state-error-primary);}
      .dn-more-menu svg{width:14px;height:14px;}
      .dn-editor-error{display:flex;gap:12px;align-items:center;padding:8px 24px;color:var(--dsw-alias-state-error-primary);font-size:var(--dn-fs-xs);}
      .dn-edsub{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:2px 24px 10px;border-bottom:1px solid var(--dn-line-soft);}
      .dn-edtags{display:flex;align-items:center;gap:5px;flex-wrap:wrap;}
      .dn-edtag{display:inline-flex;align-items:center;gap:4px;background:var(--dn-paper-3);border:1px solid var(--dn-line-soft);border-radius:999px;padding:1px 8px;font-size:var(--dn-fs-2xs);color:var(--dn-ink-2);line-height:1.7;}
      .dn-edtag button{border:0;background:transparent;color:inherit;cursor:pointer;padding:0;font:inherit;opacity:.6;}
      .dn-edtag button:hover{opacity:1;color:var(--dn-seal);}
      .dn-taginput{width:92px;border:0;background:transparent;color:var(--dn-ink);font-size:var(--dn-fs-xs);outline:none;padding:2px 0;}
      .dn-taginput::placeholder{color:var(--dn-ink-2);}
      .dn-spacer{flex:1;}
      .dn-status{display:inline-flex;align-items:center;gap:6px;font-size:var(--dn-fs-2xs);color:var(--dn-ink-2);font-variant-numeric:tabular-nums;}
      .dn-status::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-success-primary);flex:none;}
      .dn-status.is-dirty::before{background:var(--dn-seal);}
      .dn-status.is-saving::before{background:var(--dsw-alias-state-warn-primary);animation:dn-pulse 1s ease-in-out infinite;}
      .dn-status.err{color:var(--dsw-alias-state-error-primary);}
      .dn-status.err::before{background:var(--dsw-alias-state-error-primary);}
      .dn-modes{display:inline-flex;padding:2px;border:1px solid var(--dn-line);border-radius:var(--dn-r-md);background:var(--dn-paper-3);}
      .dn-mode{border:0;background:transparent;color:var(--dn-ink-2);font-size:var(--dn-fs-2xs);padding:4px 10px;border-radius:calc(var(--dn-r-md) - 3px);cursor:pointer;transition:background var(--dn-ease),color var(--dn-ease),box-shadow var(--dn-ease);}
      .dn-mode:hover{color:var(--dn-ink);}
      .dn-mode.on{background:var(--dn-paper);color:var(--dn-ink);font-weight:600;box-shadow:0 1px 2px color-mix(in srgb,var(--dn-ink) 12%,transparent);}

      /* -------------------------------------------------------------- toolbar */
      .dn-toolbar{display:flex;align-items:center;gap:1px;flex-wrap:wrap;padding:6px 20px;border-bottom:1px solid var(--dn-line-soft);background:color-mix(in srgb,var(--dn-paper) 80%,var(--dn-paper-2));}
      .dn-tool{min-width:30px;height:30px;padding:0 5px;border-radius:var(--dn-r-sm);border:0;background:transparent;color:var(--dn-ink-2);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;font-size:var(--dn-fs-xs);white-space:nowrap;line-height:1;transition:background var(--dn-ease),color var(--dn-ease);}
      .dn-tool:hover{background:var(--dn-paper-3);color:var(--dn-ink);}
      .dn-tool svg{width:16px;height:16px;}
      .dn-toolsep{width:1px;height:16px;background:var(--dn-line);margin:0 5px;}
      .dn-toolmenu{position:relative;display:inline-flex;}
      .dn-toolmenu>summary{list-style:none;}
      .dn-toolmenu>summary::-webkit-details-marker{display:none;}
      .dn-toolmenu-panel{position:absolute;left:0;top:calc(100% + 6px);z-index:30;display:flex;flex-direction:column;gap:2px;min-width:88px;padding:4px;border:1px solid var(--dn-line);border-radius:var(--dn-r-md);background:var(--dn-paper);box-shadow:0 12px 32px color-mix(in srgb,var(--dn-ink) 16%,transparent);}
      .dn-toolmenu-panel button{border:0;background:transparent;color:var(--dn-ink);font:inherit;font-size:var(--dn-fs-xs);text-align:left;padding:6px 9px;border-radius:var(--dn-r-sm);cursor:pointer;}
      .dn-toolmenu-panel button:hover{background:var(--dn-paper-3);}

      /* ----------------------------------------------------- source & preview */
      .dn-body{flex:1;min-height:0;display:flex;}
      .dn-source{flex:1;min-width:0;border:0;outline:none;resize:none;background:transparent;color:var(--dn-ink);font-family:var(--dn-mono);font-size:var(--dn-fs-xs);line-height:1.8;padding:18px 24px;tab-size:2;scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--dn-ink) 18%,transparent) transparent;transition:background var(--dn-ease);}
      .dn-source:focus{background:color-mix(in srgb,var(--dn-accent) 3%,transparent);}
      .dn-preview{flex:1;min-width:0;overflow-y:auto;padding:12px 24px 64px;line-height:1.85;font-size:var(--dn-fs-md);scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--dn-ink) 18%,transparent) transparent;}
      .dn-preview>*{max-width:760px;margin-left:auto;margin-right:auto;}
      .dn-preview>:first-child{margin-top:0;}
      .dn-body.split .dn-source{flex:1 1 50%;}
      .dn-body.split .dn-preview{border-left:1px solid var(--dn-line);}
      .dn-splitter{flex:none;width:7px;margin:0 -3px;cursor:col-resize;position:relative;z-index:2;background:transparent;}
      .dn-splitter::before{content:"";position:absolute;inset:0 3px;border-radius:2px;background:transparent;transition:background var(--dn-ease);}
      .dn-splitter:hover::before,.dn-splitter:focus-visible::before{background:var(--dn-accent-soft);}
      .dn-preview h1,.dn-preview h2,.dn-preview h3,.dn-preview h4{margin:28px 0 10px;line-height:1.35;font-family:var(--dn-serif);font-weight:600;letter-spacing:.01em;}
      .dn-preview h1{font-size:var(--dn-fs-2xl);}
      .dn-preview h2{font-size:var(--dn-fs-xl);padding-bottom:6px;border-bottom:1px solid var(--dn-line-soft);}
      .dn-preview h3{font-size:var(--dn-fs-lg);}
      .dn-preview h4{font-size:var(--dn-fs-md);}
      .dn-preview p{margin:10px 0;}
      .dn-preview p,.dn-preview li,.dn-preview blockquote,.dn-preview th,.dn-preview td,.dn-preview code{overflow-wrap:break-word;}
      .dn-preview ul,.dn-preview ol{margin:10px 0;padding-left:24px;}
      .dn-preview li{margin:4px 0;}
      .dn-preview li::marker{color:var(--dn-accent);}
      .dn-preview blockquote{margin:14px 0;padding:10px 16px;border-left:3px solid var(--dn-seal);color:var(--dn-ink-2);background:var(--dn-paper-2);border-radius:0 var(--dn-r-md) var(--dn-r-md) 0;font-family:var(--dn-serif);}
      .dn-preview blockquote p{margin:0;}
      .dn-preview hr{border:0;border-top:1px solid var(--dn-line);margin:24px 0;}
      .dn-preview a{color:var(--dn-accent);text-decoration:underline;text-decoration-color:color-mix(in srgb,var(--dn-accent) 35%,transparent);text-underline-offset:3px;}
      .dn-preview a:hover{text-decoration-color:currentColor;}
      .dn-table-wrap{max-width:760px;margin:14px auto;overflow-x:auto;border:1px solid var(--dn-line);border-radius:var(--dn-r-md);}
      .dn-preview table{margin:0;border-collapse:collapse;width:100%;font-size:var(--dn-fs-xs);font-variant-numeric:tabular-nums;}
      .dn-preview th,.dn-preview td{border:0;border-bottom:1px solid var(--dn-line-soft);padding:8px 12px;text-align:left;}
      .dn-preview th{position:sticky;top:0;background:var(--dn-paper-3);font-weight:600;border-bottom:1px solid var(--dn-line);}
      .dn-preview tbody tr:last-child td{border-bottom:0;}
      .dn-preview tbody tr:hover{background:color-mix(in srgb,var(--dn-accent) 5%,transparent);}
      .dn-preview code{font-family:var(--dn-mono);font-size:.92em;background:var(--dn-paper-3);padding:1px 5px;border-radius:4px;}
      .dn-preview pre.dn-code{margin:14px 0;padding:14px 16px;background:var(--dn-paper-2);border:1px solid var(--dn-line-soft);border-radius:var(--dn-r-md);overflow:auto;}
      .dn-preview pre.dn-code code{background:transparent;padding:0;font-size:var(--dn-fs-xs);line-height:1.7;}
      .dn-preview .dn-tasks{list-style:none;padding-left:2px;}
      .dn-task{display:flex;align-items:flex-start;gap:8px;}
      .dn-check{display:inline-flex;align-items:center;justify-content:center;flex:none;width:16px;height:16px;margin-top:4px;border:1.5px solid color-mix(in srgb,var(--dn-ink) 30%,transparent);border-radius:4px;font-size:10px;text-align:center;color:var(--dn-paper);}
      .dn-task-done .dn-check{background:var(--dn-accent);border-color:transparent;}
      .dn-task-done>span:last-child{color:var(--dn-ink-2);text-decoration:line-through;text-decoration-color:color-mix(in srgb,var(--dn-ink) 35%,transparent);}
      mark.dn-mark{background:color-mix(in srgb,var(--dn-seal) 18%,transparent);color:inherit;padding:0 1px;border-radius:2px;}
      .dn-preview>h1,.dn-preview>h2,.dn-preview>h3,.dn-preview>h4,
      .dn-preview>p,.dn-preview>ul,.dn-preview>ol,
      .dn-preview>blockquote,.dn-preview>pre,.dn-preview>hr,
      .dn-preview>.dn-table-wrap{max-width:760px;margin-left:0;margin-right:auto;}

      /* ------------------------------------------------------------ todo pane */
      .dn-todo-progress{padding:14px 12px 8px;display:flex;flex-direction:column;gap:8px;}
      .dn-todo-progress-top{display:flex;align-items:baseline;justify-content:space-between;gap:8px;font-size:var(--dn-fs-2xs);color:var(--dn-ink-2);}
      .dn-todo-progress-count{font-family:var(--dn-serif);font-size:var(--dn-fs-md);font-weight:600;color:var(--dn-ink);}
      .dn-progress{height:4px;border-radius:999px;background:color-mix(in srgb,var(--dn-ink) 10%,transparent);overflow:hidden;}
      .dn-progress>div{height:100%;border-radius:999px;background:linear-gradient(90deg,var(--dn-accent),color-mix(in srgb,var(--dn-accent) 60%,var(--dn-seal)));transition:width 240ms var(--dn-ease);}
      .dn-todo-filters{display:flex;gap:4px;padding:0 8px 8px;}
      .dn-filter{border:1px solid transparent;background:transparent;color:var(--dn-ink-2);font-size:var(--dn-fs-2xs);padding:3px 9px;border-radius:999px;cursor:pointer;transition:background var(--dn-ease),color var(--dn-ease);}
      .dn-filter:hover{background:var(--dn-paper-3);color:var(--dn-ink);}
      .dn-filter.on{background:var(--dn-accent-soft);color:var(--dn-accent);font-weight:600;}
      .dn-todo-row{display:flex;align-items:flex-start;gap:10px;padding:8px 10px;border-radius:var(--dn-r-md);border:1px solid transparent;transition:background var(--dn-ease);}
      .dn-todo-row:hover{background:var(--dn-paper-3);}
      .dn-todo-row button.dn-check{padding:0;cursor:pointer;background:transparent;font:inherit;font-size:10px;width:22px;height:22px;margin-top:0;border-radius:5px;}
      .dn-todo-row button:disabled{opacity:.5;cursor:wait;}
      .dn-todo-text{flex:1;min-width:0;font-size:var(--dn-fs-sm);line-height:1.5;word-break:break-word;}
      .dn-todo-row.done .dn-todo-text{color:var(--dn-ink-2);text-decoration:line-through;text-decoration-color:color-mix(in srgb,var(--dn-ink) 30%,transparent);}
      .dn-todo-row.done button.dn-check{background:var(--dn-accent);border-color:transparent;}
      .dn-todo-src{display:block;color:var(--dn-ink-2);font-size:var(--dn-fs-2xs);margin-top:3px;border:0;padding:0;background:transparent;text-align:left;cursor:pointer;}
      .dn-todo-src:hover{color:var(--dn-accent);}

      /* --------------------------------------------------------- header pills */
      .dn-hdrbtn{display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 12px;border-radius:999px;border:1px solid var(--dn-line);background:transparent;color:var(--dn-ink-2);font-size:var(--dn-fs-2xs);cursor:pointer;white-space:nowrap;transition:background var(--dn-ease),color var(--dn-ease),border-color var(--dn-ease);}
      .dn-hdrbtn:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dn-paper-3));color:var(--dsw-alias-label-primary,var(--dn-ink));border-color:transparent;}
      .dn-hdrbtn.ok{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 45%,transparent);}
      .dn-hdrbtn.err{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 45%,transparent);}
      /* Icon-only header buttons copy the host's own utilities: no border at rest,
         a 28px box with an 8px hover chip, secondary ink going primary on hover,
         and the notes teal kept out of the header entirely. Emphasis between the
         two is ink weight, not a second colour system. */
      .dn-hdrbtn.icon{width:28px;padding:0;justify-content:center;border-color:transparent;border-radius:var(--dsw-radius-sm,8px);color:var(--dsw-alias-label-secondary,var(--dn-ink-2));}
      .dn-hdrbtn.icon.lead{color:var(--dsw-alias-label-primary,var(--dn-ink));}
      /* --dsw-alias-bg-layer-2 resolves to pure #fff in the light palette, so an
         icon chip painted with it is invisible on the header. The host's own
         utilities hover with the translucent interactive token instead. */
      .dn-hdrbtn.icon:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(38,48,72,.06));color:var(--dsw-alias-label-primary,var(--dn-ink));}
      .dn-hdrbtn.icon:active{background:var(--dsw-alias-interactive-bg-active,rgba(38,48,72,.1));}
      .dn-hdrbtn.icon.ok{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 16%,transparent);color:var(--dsw-alias-state-success-primary);}
      .dn-hdrbtn.icon.err{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 16%,transparent);color:var(--dsw-alias-state-error-primary);}
      .dn-sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0;}
      /* Composer entry: same hit area and hover chip as the host's own tool row. */
      .dn-composer-action{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:1px solid transparent;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-secondary,var(--dn-ink-2));cursor:pointer;transition:background var(--dn-ease),color var(--dn-ease);}
      .dn-composer-action:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(38,48,72,.06));color:var(--dsw-alias-label-primary,var(--dn-ink));}
      .dn-scope{display:flex;gap:6px;flex-wrap:wrap;}
      .dn-scope-btn{flex:none;padding:3px 11px;border:1px solid var(--dn-line);border-radius:999px;background:transparent;color:var(--dn-ink-2);font-size:var(--dn-fs-2xs);line-height:1.7;cursor:pointer;transition:background var(--dn-ease),color var(--dn-ease),border-color var(--dn-ease);}
      .dn-scope-btn:hover{border-color:var(--dn-accent);color:var(--dn-accent);}
      .dn-scope-btn.on{border-color:transparent;background:var(--dn-accent-soft);color:var(--dn-accent);font-weight:600;}
      .dn-scope-btn:disabled{opacity:.45;cursor:default;}
      .dn-scope-btn:disabled:hover{border-color:var(--dn-line);color:var(--dn-ink-2);}
      .dn-scope-preview{margin:0;padding:8px 10px;border:1px solid var(--dn-line);border-radius:var(--dn-r-md);background:var(--dn-paper-2);color:var(--dn-ink-2);font-size:var(--dn-fs-2xs);line-height:1.6;max-height:170px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;}

      /* -------------------------------------------------------------- settings */
      .dn-set{display:flex;flex-direction:column;padding:4px 0 24px;max-width:760px;container-type:inline-size;}
      .dn-set-row{display:flex;flex-direction:column;gap:10px;padding:18px 2px;border-bottom:1px solid var(--dn-line-soft);}
      .dn-set-row:last-of-type{border-bottom:0;}
      .dn-set-main{min-width:0;display:flex;flex-direction:column;gap:4px;}
      .dn-set-label{font-size:var(--dn-fs-sm);line-height:1.4;color:var(--dn-ink);font-weight:500;}
      .dn-set-desc{font-size:var(--dn-fs-xs);line-height:1.6;color:var(--dn-ink-2);word-break:break-word;}
      .dn-set-control{display:flex;align-items:center;gap:8px;min-width:0;}
      .dn-set-input{flex:1;min-width:0;max-width:430px;height:32px;padding:0 10px;border-radius:var(--dn-r-md);border:1px solid var(--dn-line);background:var(--dn-paper-2);color:var(--dn-ink);font:inherit;font-size:var(--dn-fs-xs);outline:none;transition:border-color var(--dn-ease),background var(--dn-ease);}
      .dn-set-input:focus{border-color:var(--dn-accent);background:var(--dn-paper);}
      .dn-set-btn{height:32px;padding:0 14px;border-radius:var(--dn-r-md);border:1px solid var(--dn-line);background:var(--dn-paper-2);color:var(--dn-ink);font:inherit;font-size:var(--dn-fs-xs);cursor:pointer;white-space:nowrap;flex:none;transition:background var(--dn-ease),color var(--dn-ease),border-color var(--dn-ease);}
      .dn-set-btn:hover{border-color:var(--dn-ink-2);}
      .dn-set-btn:disabled{opacity:.5;cursor:wait;}
      .dn-set-btn.primary{background:var(--dn-accent);border-color:transparent;color:var(--dn-paper);font-weight:600;}
      .dn-set-btn.primary:hover{filter:brightness(1.08);}
      .dn-set-stat{font-size:var(--dn-fs-xs);color:var(--dn-ink-2);font-variant-numeric:tabular-nums;}
      .dn-set-seg{display:inline-flex;border:1px solid var(--dn-line);border-radius:var(--dn-r-md);padding:2px;background:var(--dn-paper-3);}
      .dn-set-seg button{border:0;background:transparent;color:var(--dn-ink-2);font:inherit;font-size:var(--dn-fs-xs);line-height:1.5;padding:4px 12px;border-radius:calc(var(--dn-r-md) - 3px);cursor:pointer;white-space:nowrap;transition:background var(--dn-ease),color var(--dn-ease);}
      .dn-set-seg button:hover{color:var(--dn-ink);}
      .dn-set-seg button.on{background:var(--dn-paper);color:var(--dn-ink);font-weight:600;box-shadow:0 1px 2px color-mix(in srgb,var(--dn-ink) 12%,transparent);}
      .dn-set-msg{padding:10px 2px 0;font-size:var(--dn-fs-xs);color:var(--dn-ink-2);}
      .dn-set-msg.ok{color:var(--dsw-alias-state-success-primary);}
      .dn-set-msg.err{color:var(--dsw-alias-state-error-primary);}
      @container (min-width: 640px){
        .dn-set-row{flex-direction:row;align-items:center;gap:16px;}
        .dn-set-main{flex:1;}
        .dn-set-control{flex:none;}
        .dn-set-input{width:300px;flex:none;}
        .dn-set-stat{text-align:right;}
      }

      /* ------------------------------------------------------------ responsive */
      @container (max-width: 980px){.dn-listpane{width:236px;}}
      @container (max-width: 780px){
        .dn-listpane{width:216px;}
        .dn-title{font-size:var(--dn-fs-xl);}
        .dn-preview{padding:10px 22px 48px;}
        .dn-source{padding:14px 18px;}
      }
      @media (max-width: 640px){
        .dn-page{flex-direction:column;}
        .dn-listpane{width:100%;max-height:42vh;border-right:0;border-bottom:1px solid var(--dn-line);}
        .dn-editorpane{min-height:0;}
        .dn-edhead{padding:12px 16px 4px;}
        .dn-edsub{padding:2px 16px 8px;}
        .dn-toolbar{padding:6px 12px;}
        .dn-preview{padding:8px 18px 40px;}
        .dn-source{padding:12px 16px;}
        .dn-breadcrumb{padding:0 16px;}
        .dn-body.split{flex-direction:column;}
        .dn-body.split .dn-preview{border-left:0;border-top:1px solid var(--dn-line);}
        .dn-splitter{display:none;}
      }

      /* ------------------------------------------------------- workspace tab
         The right-sidebar page: a compact workspace-scoped index that opens
         one note for reading. It shares the paper-and-ink tokens and the
         Markdown renderer with the main panel, but nothing else — the list
         header stays pinned, and the body is one scroll container. */
      .dn-right,.dn-right *{box-sizing:border-box;}
      .dn-right{position:relative;isolation:isolate;display:flex;flex-direction:column;height:100%;min-height:0;width:100%;overflow:hidden;background:var(--dn-paper);color:var(--dn-ink);font-size:var(--dn-fs-sm);}
      .dn-right::before{content:"";position:absolute;inset:0;z-index:0;pointer-events:none;opacity:.035;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");}
      .dn-right>*{position:relative;z-index:1;}
      .dn-right-listview{display:flex;flex:1;min-height:0;flex-direction:column;}
      .dn-right-listview[hidden]{display:none!important;}
      .dn-right-head{flex:none;padding:10px 12px 8px;border-bottom:1px solid var(--dn-line-soft);}
      .dn-right-brand{display:flex;align-items:center;gap:7px;min-width:0;}
      .dn-right-title{flex:1;min-width:0;font-family:var(--dn-serif);font-size:var(--dn-fs-md);font-weight:600;line-height:1.35;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
      .dn-right-icon{flex:none;display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;border:0;border-radius:var(--dn-r-sm);background:transparent;color:var(--dn-ink-2);cursor:pointer;transition:background var(--dn-ease),color var(--dn-ease),opacity var(--dn-ease);}
      .dn-right-icon:hover{background:var(--dn-paper-3);color:var(--dn-ink);}
      .dn-right-icon:disabled{opacity:.4;cursor:default;}
      .dn-right-icon svg{width:16px;height:16px;}
      .dn-right-icon.is-busy svg{animation:dn-right-spin 900ms linear infinite;}
      @keyframes dn-right-spin{to{transform:rotate(360deg);}}
      .dn-right-meta{display:flex;align-items:center;gap:5px;margin-top:2px;color:var(--dn-ink-2);font-size:var(--dn-fs-2xs);line-height:1.5;}
      .dn-right-meta>span{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
      .dn-right-dot{flex:none;opacity:.5;}
      .dn-right-chips{display:flex;align-items:center;gap:5px;margin-top:7px;}
      .dn-right-chip{display:inline-flex;align-items:center;max-width:65%;padding:1px 9px;border:1px solid var(--dn-line);border-radius:999px;background:transparent;color:var(--dn-ink-2);font-size:var(--dn-fs-2xs);line-height:1.8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer;transition:background var(--dn-ease),color var(--dn-ease),border-color var(--dn-ease);}
      .dn-right-chip:hover{border-color:var(--dn-accent);color:var(--dn-accent);}
      .dn-right-chip.on{border-color:transparent;background:var(--dn-accent-soft);color:var(--dn-accent);font-weight:600;}
      .dn-right-search{display:block;width:100%;margin-top:7px;padding:5px 9px;border:1px solid var(--dn-line);border-radius:var(--dn-r-sm);background:var(--dn-paper-2);color:var(--dn-ink);font-size:var(--dn-fs-xs);line-height:1.5;outline:none;transition:border-color var(--dn-ease),background var(--dn-ease);}
      .dn-right-search::placeholder{color:var(--dn-ink-2);opacity:.8;}
      .dn-right-search:focus{border-color:var(--dn-accent);background:var(--dn-paper);}
      .dn-right-error{margin:6px 0 0;color:var(--dn-seal);font-size:var(--dn-fs-2xs);line-height:1.5;}
      .dn-right-hint{margin:4px 0 0;color:var(--dn-ink-2);font-size:var(--dn-fs-2xs);line-height:1.5;}
      .dn-right-list{flex:1;min-height:0;display:flex;flex-direction:column;gap:1px;overflow-y:auto;overscroll-behavior:contain;padding:4px 6px 18px;scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--dn-ink) 18%,transparent) transparent;}
      .dn-right-note{display:flex;flex-direction:column;gap:3px;width:100%;padding:8px 8px 9px;border:0;border-left:2px solid transparent;border-radius:0 var(--dn-r-md) var(--dn-r-md) 0;background:transparent;color:var(--dn-ink);text-align:left;cursor:pointer;transition:background var(--dn-ease),border-color var(--dn-ease);}
      .dn-right-note:hover{background:var(--dn-paper-2);}
      .dn-right-note.on{background:var(--dn-accent-soft);border-left-color:var(--dn-accent);}
      .dn-right-note-top{display:flex;align-items:center;gap:5px;min-width:0;}
      .dn-right-note-title{flex:1;min-width:0;font-size:var(--dn-fs-sm);font-weight:600;line-height:1.5;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
      .dn-right-note.on .dn-right-note-title{color:var(--dn-accent);}
      .dn-right-mark{flex:none;display:inline-flex;color:var(--dn-seal);}
      .dn-right-mark svg{width:12px;height:12px;}
      .dn-right-note-meta{display:flex;align-items:center;gap:5px;min-width:0;color:var(--dn-ink-2);font-size:var(--dn-fs-2xs);line-height:1.5;}
      .dn-right-folder{min-width:0;max-width:55%;color:var(--dn-accent);opacity:.9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
      .dn-right-date{flex:none;font-variant-numeric:tabular-nums;}
      .dn-right-tag{min-width:0;max-width:72px;color:var(--dn-ink-2);opacity:.8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
      .dn-right-note-excerpt{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;color:var(--dn-ink-2);font-size:var(--dn-fs-xs);line-height:1.55;word-break:break-word;}
      .dn-right-empty{display:flex;flex:1;min-height:200px;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:28px 20px;text-align:center;color:var(--dn-ink-2);}
      .dn-right-empty-mark{display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:6px;background:var(--dn-seal);color:#fff7ee;font-family:var(--dn-serif);font-size:17px;font-weight:600;line-height:1;transform:rotate(-3deg);box-shadow:inset 0 0 0 1px #ffffff2e;opacity:.92;}
      .dn-right-empty-title{margin:2px 0 0;font-family:var(--dn-serif);font-size:var(--dn-fs-md);font-weight:600;color:var(--dn-ink);}
      .dn-right-empty-hint{margin:0;max-width:250px;font-size:var(--dn-fs-xs);line-height:1.65;word-break:break-word;}
      .dn-right-empty-actions{display:flex;flex-wrap:wrap;justify-content:center;gap:6px;margin-top:4px;}
      .dn-right-action{display:inline-flex;align-items:center;gap:4px;padding:3px 11px;border:1px solid var(--dn-line);border-radius:999px;background:var(--dn-paper);color:var(--dn-ink);font-size:var(--dn-fs-xs);line-height:1.7;cursor:pointer;transition:background var(--dn-ease),color var(--dn-ease),border-color var(--dn-ease);}
      .dn-right-action:hover{border-color:var(--dn-accent);color:var(--dn-accent);}
      .dn-right-action:disabled{opacity:.5;cursor:default;}
      .dn-right-action.primary{border-color:transparent;background:var(--dn-accent);color:var(--dn-paper);font-weight:600;}
      .dn-right-action.primary:hover{filter:brightness(1.08);color:var(--dn-paper);}
      .dn-right-detail{display:flex;flex:1;min-height:0;flex-direction:column;}
      .dn-right-detailhead{flex:none;display:flex;align-items:center;gap:6px;padding:9px 10px;border-bottom:1px solid var(--dn-line-soft);}
      .dn-right-back{transform:rotate(180deg);}
      .dn-right-detailtitle{flex:1;min-width:0;font-family:var(--dn-serif);font-size:var(--dn-fs-sm);font-weight:600;line-height:1.4;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
      .dn-right-detailmeta{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:5px 7px;padding:6px 12px;border-bottom:1px solid var(--dn-line-soft);color:var(--dn-ink-2);font-size:var(--dn-fs-2xs);line-height:1.5;}
      .dn-right-detailmeta>span{white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis;}
      .dn-right-scroll{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--dn-ink) 18%,transparent) transparent;}
      .dn-right .dn-preview{overflow:visible;flex:none;padding:14px 16px 52px;font-size:var(--dn-fs-sm);line-height:1.8;}
      .dn-right .dn-preview>*{max-width:none;}
      .dn-right .dn-preview h1,.dn-right .dn-preview h2,.dn-right .dn-preview h3,.dn-right .dn-preview h4{margin-top:20px;}
      .dn-right .dn-preview h1{font-size:var(--dn-fs-xl);}
      .dn-right .dn-preview h2{font-size:var(--dn-fs-lg);}
      .dn-right .dn-preview h3{font-size:var(--dn-fs-md);}
      .dn-right .dn-preview h4{font-size:var(--dn-fs-sm);}
      .dn-right .dn-preview p{margin:8px 0;}
      .dn-right .dn-preview blockquote{margin:12px 0;padding:8px 12px;}
      .dn-right .dn-preview .dn-table-wrap{margin:12px 0;}
      .dn-right .dn-preview pre.dn-code{padding:10px 12px;}
      .dn-right .dn-preview pre.dn-code code{font-size:var(--dn-fs-2xs);}
      .dn-right .dn-preview ul,.dn-right .dn-preview ol{padding-left:20px;}
`

    // ----------------------------------------------------------------- icons
    function svg(paths, size, strokeWidth = 1.8) {
      return h(
        'svg',
        {
          viewBox: '0 0 24 24',
          width: size ?? 18,
          height: size ?? 18,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
        },
        paths.map((path, index) => h('path', { key: index, d: path })),
      )
    }

    const ICONS = {
      all: () => svg(['M4 5h16', 'M4 12h16', 'M4 19h10']),
      recent: () => svg(['M12 7v5l3 2', 'M21 12a9 9 0 1 1-3.2-6.9']),
      todos: () => svg(['M4 6h7', 'M4 12h7', 'M4 18h7', 'M15 6l2 2 3-3', 'M15 15l2 2 3-3']),
      starred: (size) => svg(['M12 4l2.4 5 5.6.8-4 3.9 1 5.5-5-2.6-5 2.6 1-5.5-4-3.9 5.6-.8z'], size),
      tags: () => svg(['M4 12V5a1 1 0 0 1 1-1h7l8 8-8 8-8-8z', 'M8.5 8.5h.01']),
      note: (size) => svg(['M6 3h9l4 4v14H6z', 'M15 3v4h4', 'M9 12h7', 'M9 16h5'], size),
      open: (size) => svg(['M14 4h6v6', 'M20 4l-9 9', 'M20 14v6H4V4h6'], size),
      plus: () => svg(['M12 5v14', 'M5 12h14']),
      search: () => svg(['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'M21 21l-4.3-4.3']),
      pin: (size) => svg(['M12 17v5', 'M8 3h8l-1 6 3 4H6l3-4-1-6z'], size),
      trash: (size) => svg(['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 14h10l1-14'], size),
      copy: (size) => svg(['M9 9h10v12H9z', 'M5 3h10v2', 'M5 3v12h2'], size),
      check: (size) => svg(['M4 12l5 5L20 6'], size),
      /* The two note actions take verb glyphs, not objects: writing a note (page +
         plus) versus linking to one (chain). Sharing the page silhouette with
         ICONS.note at 14px made the header pair read as one icon twice. */
      deposit: (size) => svg(['M6 3h9l4 4v14H6z', 'M15 3v4h4', 'M12.5 11.5v5', 'M10 14h5'], size),
      relate: (size) => svg(['M10.5 13.5a4 4 0 0 0 5.7 0l2-2a4 4 0 0 0-5.7-5.7l-1 1', 'M13.5 10.5a4 4 0 0 0-5.7 0l-2 2a4 4 0 0 0 5.7 5.7l1-1'], size),
      edit: (size) => svg(['M4 20h4L19 9l-4-4L4 16z', 'M14 5l4 4'], size),
      insert: (size) => svg(['M6 3h9l4 4v14H6z', 'M15 3v4h4', 'M9 11.5h4.5', 'M11.5 9.5l2 2-2 2'], size),
      refresh: () => svg(['M3 12a9 9 0 0 1 15-6.7L21 8', 'M21 4v4h-4', 'M21 12a9 9 0 0 1-15 6.7L3 16', 'M3 20v-4h4']),
      folder: () => svg(['M3 7V5h6l2 2h10v13H3z']),
      chevron: () => svg(['M9 5l7 7-7 7']),
      summary: () => svg(['M4 5h16', 'M4 10h16', 'M4 15h16', 'M4 20h10']),
      tree: () => svg(['M4 4v16h5', 'M4 9h5', 'M12 6h8v6h-8z', 'M12 17h8v5h-8z']),
      sort: () => svg(['M4 5h12', 'M4 11h9', 'M4 17h6', 'M19 4v16', 'M16 17l3 3 3-3']),
      collapse: () => svg(['M4 4h12v12H4z', 'M8 20h12V8', 'M7 10h6']),
      more: () => svg(['M5 12h.01', 'M12 12h.01', 'M19 12h.01'], 16, 2.6),
      bold: () => svg(['M7 4h6a4 4 0 0 1 0 8H7z', 'M7 12h7a4 4 0 0 1 0 8H7z'], 16),
      italic: () => svg(['M10 4h8', 'M6 20h8', 'M14 4l-4 16'], 16),
      code: () => svg(['M9 7l-5 5 5 5', 'M15 7l5 5-5 5'], 16),
      heading: () => svg(['M6 5v14', 'M18 5v14', 'M6 12h12'], 16),
      list: () => svg(['M9 6h11', 'M9 12h11', 'M9 18h11', 'M5 6h.01', 'M5 12h.01', 'M5 18h.01'], 16, 2),
      task: () => svg(['M4 5h5v5H4z', 'M12 7.5h8', 'M4 15h5v5H4z', 'M12 17.5h8'], 16),
      quote: () => svg(['M9 7H5v5h4c0 3-1 4-3 5', 'M19 7h-4v5h4c0 3-1 4-3 5'], 16),
      codeblock: () => svg(['M4 5h16v14H4z', 'M9 10l-2 2 2 2', 'M15 10l2 2-2 2'], 16),
      link: () => svg(['M10.5 13.5a4 4 0 0 0 5.7 0l2-2a4 4 0 0 0-5.7-5.7l-1 1', 'M13.5 10.5a4 4 0 0 0-5.7 0l-2 2a4 4 0 0 0 5.7 5.7l1-1'], 16),
      table: () => svg(['M4 5h16v14H4z', 'M4 10h16', 'M4 15h16', 'M10 5v14', 'M15 5v14'], 16),
      empty: (size = 76) => h(
        'svg',
        {
          viewBox: '0 0 96 96',
          width: size,
          height: size,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.4,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          className: 'dn-empty-art',
          'aria-hidden': true,
        },
        h('rect', { x: 20, y: 10, width: 56, height: 72, rx: 6 }),
        h('path', { d: 'M32 28h32M32 40h32M32 52h20' }),
        h('rect', { x: 56, y: 60, width: 20, height: 20, rx: 4, fill: 'currentColor', opacity: 0.14, stroke: 'none' }),
        h('circle', { cx: 66, cy: 70, r: 6 }),
      ),
    }

    function readPreference(key, fallback) {
      try { return JSON.parse(localStorage.getItem('dsh-note:' + key)) ?? fallback } catch { return fallback }
    }

    function usePreference(key, fallback) {
      const [value, setValue] = useState(() => readPreference(key, fallback))
      useEffect(() => {
        try { localStorage.setItem('dsh-note:' + key, JSON.stringify(value)) } catch { /* Storage may be disabled. */ }
      }, [key, value])
      return [value, setValue]
    }

    /** Text sizes the notes page offers; everything else derives from this base. */
    const FONT_SIZES = [12, 13, 14.5, 16]
    const DEFAULT_FONT_SIZE = 13

    function clampFontSize(value) {
      const size = Number(value)
      return FONT_SIZES.includes(size) ? size : DEFAULT_FONT_SIZE
    }

    function currentFontSize() {
      return clampFontSize(readPreference('fontSize', DEFAULT_FONT_SIZE))
    }

    /** Persist the choice and let an open notes page restyle without a reload. */
    function applyFontSize(size) {
      const next = clampFontSize(size)
      try { localStorage.setItem('dsh-note:fontSize', JSON.stringify(next)) } catch { /* Storage may be disabled. */ }
      window.dispatchEvent(new CustomEvent('dsh-note:font-size', { detail: next }))
    }

    function parentFolder(id) {
      return id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : ''
    }

    let liveBridge = null

    /** One plugin-owned bridge; Harness remains the owner of sessions, drafts and navigation. */
    function createIntegrationBridge(ctx, rightSidebar) {
      let state = { modal: null, noteId: null, editNote: false, openRequest: 0, asideNote: null, asideRequest: 0, revision: 0 }
      const listeners = new Set()
      let sequence = 0
      let alive = true
      const emit = (patch) => {
        if (!alive) return
        state = { ...state, ...patch }
        for (const listener of listeners) listener()
      }
      const bridge = {
        getSnapshot: () => state,
        subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
        sessions: () => ctx.sessions.list.getSnapshot(),
        currentSession: () => Object.values(ctx.sessions.list.getSnapshot().byId).find((row) => (row.retainedBy?.mainView ?? 0) > 0),
        sessionLabel: (id) => ctx.sessions.list.getSnapshot().byId[id]?.displayTitle || id,
        selectNote: (id) => emit({ noteId: id }),
        changed: () => {
          emit({ revision: state.revision + 1 })
          window.dispatchEvent(new CustomEvent('dsh-note:changed'))
        },
        show: (kind, data = {}) => emit({ modal: { ...data, kind, key: ++sequence } }),
        close: () => emit({ modal: null }),
        error: (error) => bridge.show('error', { error: String(error?.message ?? error) }),
        /** Preview a note where it does not interrupt the chat: the right Sidebar. */
        async openAside(id) {
          try {
            await api('get', { id })
            if (!alive) return
            // A note may have been created outside this panel (right pane, an agent
            // tool). Let every open list pick it up before selecting.
            bridge.changed()
            emit({ asideNote: id, asideRequest: state.asideRequest + 1, modal: null, revision: state.revision + 1 })
            const sidebar = rightSidebar()
            if (sidebar && typeof sidebar.openTab === 'function') sidebar.openTab(RIGHT_TAB_KIND, {})
            else ctx.layout.openRightbar(false, false)
          } catch (error) { bridge.error(error) }
        },
        async openNote(id, options) {
          try {
            await api('get', { id })
            if (!alive) return
            // A note may have been created outside this panel (the right pane,
            // an agent tool). Let every open list pick it up before selecting.
            bridge.changed()
            emit({ noteId: id, modal: null, editNote: options?.edit === true, openRequest: state.openRequest + 1, revision: state.revision + 1 })
            if (typeof openMemoryHubPanel === 'function') openMemoryHubPanel(ctx, 'notes')
            else ctx.layout.selectPanel('dsh-note')
          } catch (error) { bridge.error(error) }
        },
        async openSource(source) {
          try {
            await ctx.sessions.using(source.sessionId, { source: 'dsh-note' }, async (reference) => {
              await reference.ready
              if (!alive) return
              ctx.uiWorkspace.openSession(source.sessionId)
              if (source.messageId) bridge.show('source', source)
              else bridge.show('links', { sessionId: source.sessionId })
            })
          } catch (error) { bridge.error(error) }
        },
        /** Drop one or more prepared references into the current draft, without navigating. */
        async addReferences(sessionId, preparedList) {
          if (!Array.isArray(preparedList) || preparedList.length === 0) return
          const reference = ctx.sessions.retain(sessionId, { source: 'dsh-note' })
          try {
            if (reference && typeof reference.ready?.then === 'function') await reference.ready
            const source = ctx.uiSession.bindingSource(reference).getSnapshot()
            const input = source.props.inputActions
            if (!input) throw new Error(translate('link.blocked'))
            for (const prepared of preparedList) {
              if (!input.insertQuote(prepared.prompt, referenceSummary(prepared))) throw new Error(translate('link.blocked'))
            }
            input.persistDraft()
          } finally { reference.release() }
          for (const prepared of preparedList) {
            try {
              await api('recordReference', { id: prepared.note.id, sessionId, referenceId: prepared.referenceId,
                revision: prepared.revision, scope: prepared.scope })
            } catch { /* The draft already carries the text; the link record is best effort. */ }
          }
          bridge.changed()
        },
        async addReference(targetId, prepared) {
          const insert = (reference) => {
            if (!alive) throw new Error('笔记插件已卸载')
            const source = ctx.uiSession.bindingSource(reference).getSnapshot()
            const input = source.props.inputActions
            if (!input) throw new Error('Harness 会话输入接口尚未就绪')
            // A chip keeps the composer readable; the payload expands on send.
            if (!input.insertQuote(prepared.prompt, referenceSummary(prepared))) throw new Error(translate('link.blocked'))
            input.persistDraft()
          }
          const record = async (sessionId) => {
            let linkFailure = null
            try {
              await api('recordReference', { id: prepared.note.id, sessionId, referenceId: prepared.referenceId,
                revision: prepared.revision, scope: prepared.scope })
              bridge.changed()
            } catch (error) { linkFailure = error }
            if (!alive) return
            if (linkFailure) {
              const scope = ctx.sessions.scope(sessionId)
              if (scope) ctx.conversation.input.for(scope).notify('error', '已加入草稿，但关联记录保存失败：' + linkFailure.message)
            }
          }
          if (targetId === 'new') {
            const current = bridge.currentSession()
            const workspaces = ctx.get('workspaces')?.list.getSnapshot().items ?? []
            const workspace = workspaces.find((item) => item.sessionIds.includes(current?.id))
              || workspaces.find((item) => item.path === current?.cwd)
              || (workspaces.length === 1 ? workspaces[0] : undefined)
            if (!workspace) throw new Error('请先在 Harness 中选择工作区，再新建对话')
            let selectedId
            await ctx.uiWorkspace.openWorkspace(workspace.workspaceId, (sessionId) => {
              const reference = ctx.sessions.retain(sessionId, { source: 'dsh-note' })
              try { insert(reference); selectedId = sessionId } finally { reference.release() }
            })
            if (!selectedId) throw new Error('导航已取消，笔记内容仍保留在此窗口')
            bridge.close()
            await record(selectedId)
          } else {
            const signal = ctx.layout.beginNavigation()
            await ctx.sessions.using(targetId, { source: 'dsh-note', signal }, async (reference) => {
              await reference.ready
              signal.throwIfAborted()
              insert(reference)
              ctx.uiWorkspace.openSession(targetId)
              bridge.close()
              await record(targetId)
            })
          }
        },
        dispose: () => { alive = false; listeners.clear() },
      }
      return bridge
    }

    /** The composer chip that stands in for a note's payload while it waits in draft. */
    function referenceSummary(prepared) {
      const id = String(prepared?.note?.id ?? '')
      const folder = id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : ''
      return {
        label: translate('insert.chipLabel'),
        title: prepared?.note?.title || prepared?.note?.id || '',
        ...(folder ? { detail: folder } : {}),
        body: prepared?.preview || '',
      }
    }

    function useBridge(bridge) {
      const [snapshot, setSnapshot] = useState(bridge.getSnapshot)
      useEffect(() => {
        const update = () => setSnapshot(bridge.getSnapshot())
        const dispose = bridge.subscribe(update)
        update()
        return dispose
      }, [bridge])
      return snapshot
    }

    /** Recent means last updated; pin ordering does not change membership in that list. */
    function filterNotes(notes, { view, activeTag, query, sort }) {
      let result = notes
      if (view === 'starred') result = result.filter((note) => note.starred)
      else if (view === 'recent') result = [...result].sort((a, b) => String(b.updated).localeCompare(String(a.updated))).slice(0, 15)
      else if (view === 'tag' && activeTag) result = result.filter((note) => note.tags.includes(activeTag))
      const needle = query.trim().toLowerCase()
      if (needle) result = result.filter((note) => (note.title + '\n' + note.content).toLowerCase().includes(needle))
      return sort === 'title' ? [...result].sort((a, b) => a.title.localeCompare(b.title, 'zh-CN', { numeric: true })) : result
    }

    function filterTodos(todos, notes, query) {
      const needle = query.trim().toLowerCase()
      if (!needle) return todos
      const byId = new Map(notes.map((note) => [note.id, note]))
      return todos.filter((todo) => [plainInline(todo.text), todo.noteTitle, ...(byId.get(todo.noteId)?.tags ?? [])].join('\n').toLowerCase().includes(needle))
    }

    /** Rank append targets: exact, prefix, substring and folder hits before loose subsequences. */
    function filterTargetNotes(notes, query) {
      const needle = String(query ?? '').trim().toLowerCase()
      if (!needle) return notes
      const ranked = []
      notes.forEach((note, index) => {
        const title = String(note?.title ?? '').toLowerCase()
        const folder = parentFolder(String(note?.id ?? '')).toLowerCase()
        let score = null
        if (title === needle) score = 0
        else if (title.startsWith(needle)) score = 1
        else if (title.includes(needle)) score = 2
        else if (folder.includes(needle)) score = 3
        else {
          const titleGap = subsequenceGap(title, needle)
          const folderGap = titleGap === null ? subsequenceGap(folder, needle) : null
          if (titleGap !== null) score = 4 + titleGap
          else if (folderGap !== null) score = 5 + folderGap
        }
        if (score !== null) ranked.push({ note, score, index })
      })
      return ranked.sort((a, b) => a.score - b.score || a.index - b.index).map((entry) => entry.note)
    }

    /** Count skipped characters for a loose subsequence match; null means no match. */
    function subsequenceGap(text, needle) {
      let from = 0
      let gap = 0
      for (const char of needle) {
        const at = text.indexOf(char, from)
        if (at < 0) return null
        gap += at - from
        from = at + char.length
      }
      return gap
    }

    /** Own editable fields, sequential saves and clean-only adoption of refreshed note content. */
    function createEditorDraft(note, save) {
      let baseline = note
      let revision = note.revision
      let version = 0
      let savedVersion = 0
      let pending = null
      const listeners = new Set()
      let state = { title: note.title, content: note.content, tags: note.tags, status: 'saved', savedAt: note.updated, error: '' }
      const publish = (patch) => {
        state = { ...state, ...patch }
        for (const listener of listeners) listener()
      }
      const draft = {
        getSnapshot: () => state,
        subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
        dirty: () => version !== savedVersion,
        edit(patch) { version += 1; publish({ ...patch, status: 'dirty', error: '' }) },
        sync(next, force = false) {
          if (!force && (draft.dirty() || pending)) return
          baseline = next
          revision = next.revision
          savedVersion = version
          if (state.title !== next.title || state.content !== next.content || JSON.stringify(state.tags) !== JSON.stringify(next.tags)
            || state.savedAt !== next.updated || state.status !== 'saved') {
            publish({ title: next.title, content: next.content, tags: next.tags, savedAt: next.updated, status: 'saved', error: '' })
          }
        },
        flush() {
          if (pending) return pending
          if (!draft.dirty()) return Promise.resolve()
          pending = (async () => {
            while (draft.dirty()) {
              const capturedVersion = version
              const { title, content, tags } = state
              publish({ status: 'saving', error: '' })
              try {
                const result = await save({ id: baseline.id, title, content, tags, expectedRevision: revision })
                baseline = result.note
                revision = result.revision
                savedVersion = capturedVersion
                publish({ status: draft.dirty() ? 'dirty' : 'saved', savedAt: result.note.updated })
              } catch (error) {
                publish({ status: 'error', error: String(error?.message ?? error) })
                throw error
              }
            }
          })().finally(() => { pending = null })
          return pending
        },
      }
      return draft
    }

    /** Searchable target-note picker for appending an answer to an existing note. */
    function NoteTargetPicker({ notes, value, disabled, onChange }) {
      const t = useT()
      const [query, setQuery] = useState('')
      const [active, setActive] = useState(0)
      const searchRef = useRef(null)
      const listRef = useRef(null)
      const visible = useMemo(() => filterTargetNotes(notes, query), [notes, query])
      const selected = notes.find((note) => note.id === value) ?? null
      const activeIndex = visible.length === 0 ? -1 : Math.min(active, visible.length - 1)
      const listId = 'dn-target-listbox'
      const optionId = (index) => `dn-target-option-${index}`

      useEffect(() => {
        const selectedIndex = visible.findIndex((note) => note.id === value)
        setActive(selectedIndex >= 0 ? selectedIndex : 0)
        if (listRef.current) listRef.current.scrollTop = 0
      }, [query])

      const reveal = (index) => {
        const list = listRef.current
        const row = list?.querySelector(`[data-index="${index}"]`)
        if (!list || !row) return
        if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop
        else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) {
          list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight
        }
      }

      const choose = (note, index) => {
        if (disabled || !note) return
        setActive(index)
        onChange(note.id)
        searchRef.current?.focus({ preventScroll: true })
      }

      const onKeyDown = (event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          if (visible.length === 0) return
          const step = event.key === 'ArrowDown' ? 1 : -1
          const next = (activeIndex + step + visible.length) % visible.length
          setActive(next)
          reveal(next)
        } else if (event.key === 'Home' || event.key === 'End') {
          if (visible.length === 0) return
          event.preventDefault()
          const next = event.key === 'Home' ? 0 : visible.length - 1
          setActive(next)
          reveal(next)
        } else if (event.key === 'Enter' && activeIndex >= 0) {
          event.preventDefault()
          choose(visible[activeIndex], activeIndex)
        }
      }

      return h('div', { className: 'dn-target-picker' },
        h('label', { htmlFor: 'dn-target-search' }, t('link.target')),
        h('div', { className: 'dn-target-search' },
          ICONS.search(15),
          h('input', {
            id: 'dn-target-search',
            ref: searchRef,
            type: 'search',
            value: query,
            disabled,
            autoFocus: true,
            autoComplete: 'off',
            spellCheck: false,
            role: 'combobox',
            'aria-expanded': true,
            'aria-controls': listId,
            'aria-autocomplete': 'list',
            'aria-activedescendant': activeIndex >= 0 ? optionId(activeIndex) : undefined,
            placeholder: t('link.targetSearch'),
            onChange: (event) => setQuery(event.target.value),
            onKeyDown,
          }),
        ),
        selected ? h('div', { className: 'dn-target-selected' },
          h('span', null, t('link.selected')),
          h('strong', { title: selected.title }, selected.title),
        ) : null,
        h('div', { className: 'dn-target-list', id: listId, role: 'listbox', 'aria-label': t('link.target'), ref: listRef },
          visible.length === 0
            ? h('div', { className: 'dn-target-empty' }, t('link.noTargetMatch'))
            : visible.map((note, index) => {
              const folder = parentFolder(note.id)
              const isSelected = note.id === value
              return h('div', {
                key: note.id,
                id: optionId(index),
                role: 'option',
                'aria-selected': isSelected,
                'data-index': index,
                'data-active': index === activeIndex ? 'true' : undefined,
                className: 'dn-target-option',
                title: folder ? note.title + ' · ' + folder : note.title,
                onMouseDown: (event) => event.preventDefault(),
                onMouseEnter: () => setActive(index),
                onClick: () => choose(note, index),
              },
                h('span', { className: 'dn-target-check', 'aria-hidden': true }, isSelected ? ICONS.check(14) : null),
                h('span', { className: 'dn-target-copy' },
                  h('span', { className: 'dn-target-title' }, highlightText(note.title, query)),
                  folder ? h('span', { className: 'dn-target-folder' }, highlightText(folder, query)) : null,
                ),
              )
            }),
        ),
      )
    }

    /** The same overlay hosts save, provenance and draft choices without a second chat implementation. */
    function IntegrationDialog({ bridge, modal }) {
      const t = useT()
      const [data, setData] = useState(null)
      const [error, setError] = useState(modal.error || '')
      const [busy, setBusy] = useState(false)
      const [result, setResult] = useState(null)
      const [target, setTarget] = useState(() => bridge.currentSession()?.id || 'new')
      const [saveMode, setSaveMode] = useState('create')
      const [title, setTitle] = useState('')
      const [folder, setFolder] = useState('')
      const [targetNote, setTargetNote] = useState('')
      const [loadKey, setLoadKey] = useState(0)
      const [folderDraft, setFolderDraft] = useState(null)
      const [folderBusy, setFolderBusy] = useState(false)
      const [folderError, setFolderError] = useState('')
      const dialog = useRef(null)
      const folderSelectRef = useRef(null)
      const folderAddRef = useRef(null)
      const alive = useRef(true)
      useEffect(() => {
        const previous = document.activeElement
        const root = dialog.current
        const focus = root.querySelector('input,select,button')
        focus?.focus()
        const onKey = (event) => {
          if (event.key === 'Escape' && !busy) { event.preventDefault(); bridge.close() }
          if (event.key !== 'Tab') return
          const controls = [...root.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),[tabindex="0"]')]
          const first = controls[0], last = controls.at(-1)
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
        }
        root.addEventListener('keydown', onKey)
        return () => { root.removeEventListener('keydown', onKey); if (previous?.isConnected) previous.focus() }
      }, [bridge, busy])
      useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
      useEffect(() => {
        let current = true
        const load = async () => {
          try {
            let next
            if (modal.kind === 'join') next = await api('prepareReference', { id: modal.noteId, selectedText: modal.selectedText })
            else if (modal.kind === 'save') {
              const [answer, vault] = await Promise.all([api('answer', modal), api('list')])
              next = { ...answer, ...vault }
            } else if (modal.kind === 'source') next = await api('answer', modal)
            else if (modal.kind === 'links') next = await api('links', modal)
            else next = {}
            if (!current) return
            setData(next)
            if (next.answer) setTitle(next.answer.title)
          } catch (failure) { if (current) setError(String(failure?.message ?? failure)) }
        }
        load()
        return () => { current = false }
      }, [modal, loadKey])
      const run = async () => {
        if (busy || !data) return
        setBusy(true)
        setError('')
        try {
          if (modal.kind === 'join') await bridge.addReference(target, data)
          else {
            const selected = data.notes.find((note) => note.id === targetNote)
            const saved = await api('saveAnswer', { sessionId: modal.sessionId, messageId: modal.messageId,
              ...(saveMode === 'append' ? { targetId: targetNote, expectedRevision: selected?.revision } : { title, folder }) })
            bridge.changed()
            if (alive.current) setResult(saved)
          }
        } catch (failure) {
          if (alive.current) {
            setError(String(failure?.message ?? failure))
            if (modal.kind === 'save') { setData(null); setLoadKey((value) => value + 1) }
          }
        } finally { if (alive.current) setBusy(false) }
      }
      const beginFolder = () => {
        if (busy || folderBusy || folderDraft !== null) return
        setFolderDraft('')
        setFolderError('')
      }
      const cancelFolder = () => {
        if (folderBusy) return
        setFolderDraft(null)
        setFolderError('')
        window.requestAnimationFrame(() => folderAddRef.current?.focus())
      }
      const createFolder = async (event) => {
        event.preventDefault()
        const name = folderDraft?.trim() ?? ''
        if (name === '' || folderBusy) return
        setFolderBusy(true)
        setFolderError('')
        try {
          const created = await api('createFolder', { name, parent: folder })
          if (!alive.current) return
          setData((current) => current ? { ...current, folders: [...current.folders, created.folder] } : current)
          setFolder(created.folder.path)
          setFolderDraft(null)
          bridge.changed()
          window.requestAnimationFrame(() => folderSelectRef.current?.focus())
        } catch {
          if (alive.current) setFolderError(t('page.folderError'))
        } finally {
          if (alive.current) setFolderBusy(false)
        }
      }
      const label = modal.kind === 'join' ? t('link.join') : modal.kind === 'save' ? t('link.saveTitle')
        : modal.kind === 'source' ? t('link.source') : modal.kind === 'links' ? t('link.related') : t('page.saveFailed')
      const sessionList = bridge.sessions()
      const options = sessionList.ids.map((id) => sessionList.byId[id]).filter((row) => row.origin !== 'subagent')
      const current = bridge.currentSession()?.id
      const field = (label, control) => h('label', null, label, control)
      return h('div', { className: 'dn-modal-shade' },
        h('div', { className: 'dn-modal', role: 'dialog', 'aria-modal': true, 'aria-labelledby': 'dn-integration-title', ref: dialog },
          h('div', { className: 'dn-modal-heading' }, h('h2', { id: 'dn-integration-title' }, label),
            h('button', { className: 'dn-iconbtn', disabled: busy, onClick: bridge.close }, t('link.close'))),
          h('div', { className: 'dn-modal-main' },
            error ? h('div', { className: 'dn-modal-error', role: 'alert' }, error) : null,
            !data && !error ? h('p', { className: 'dn-modal-hint' }, t('link.loading')) : null,
            result ? h('div', { className: 'dn-modal-result', role: 'status' },
              h('p', null, result.existing ? t('link.existing') : t('link.saved')),
              h('button', { className: 'dn-modal-primary', onClick: () => bridge.openAside(result.note.id) }, t('link.openNote') + ' · ' + result.note.title),
            ) : data && modal.kind === 'join' ? h(React.Fragment, null,
              h('p', { className: 'dn-modal-hint' }, data.note.title + ' · ' + t(modal.selectedText ? 'link.selection' : 'link.full')),
              field(t('link.join'), h('select', { value: target, onChange: (event) => setTarget(event.target.value), disabled: busy },
                h('option', { value: 'new' }, t('link.newSession')),
                options.map((row) => h('option', { key: row.id, value: row.id }, (row.id === current ? t('link.current') + ' · ' : '') + row.displayTitle)),
              )),
              h('p', { className: 'dn-modal-hint' }, t('link.draftHint')),
              h('p', { className: 'dn-modal-hint' }, t('link.snapshotHint')),
              data.truncated ? h('p', { className: 'dn-modal-error' }, t('link.truncated')) : null,
              h('details', null, h('summary', null, t('page.preview')), h('pre', { className: 'dn-modal-preview' }, data.prompt)),
            ) : data && modal.kind === 'save' ? h(React.Fragment, null,
              field(t('link.save'), h('select', { value: saveMode, disabled: busy || folderBusy, onChange: (event) => {
                const next = event.target.value
                setSaveMode(next)
                if (next === 'append') { setFolderDraft(null); setFolderError('') }
              } },
                h('option', { value: 'create' }, t('link.createNote')), h('option', { value: 'append' }, t('link.appendNote')))),
              saveMode === 'create' ? h(React.Fragment, null,
                field(t('link.title'), h('input', { value: title, disabled: busy, onChange: (event) => setTitle(event.target.value) })),
                h('div', { className: 'dn-folderfield' },
                  h('label', { htmlFor: 'dn-save-folder' }, t('link.folder')),
                  h('div', { className: 'dn-folderpick' },
                    h('select', { id: 'dn-save-folder', ref: folderSelectRef, value: folder, disabled: busy || folderBusy || folderDraft !== null, onChange: (event) => setFolder(event.target.value) },
                      h('option', { value: '' }, t('link.vaultRoot')),
                      [...data.folders]
                        .sort((left, right) => left.path.localeCompare(right.path, 'zh-CN', { numeric: true }))
                        .map((item) => h('option', { key: item.path, value: item.path }, item.path))),
                    h('button', { type: 'button', className: 'dn-folderadd', ref: folderAddRef, title: t('page.newFolder'), 'aria-label': t('page.newFolder'), 'aria-expanded': folderDraft !== null, 'aria-controls': folderDraft !== null ? 'dn-new-folder' : undefined, disabled: busy || folderBusy || folderDraft !== null, onClick: beginFolder }, ICONS.plus()),
                  ),
                ),
                folderDraft !== null ? h('form', { className: 'dn-folderform dn-foldercreate', onSubmit: createFolder },
                  h('label', { htmlFor: 'dn-new-folder' }, t('page.newFolder') + ' · ' + (folder || t('link.vaultRoot'))),
                  h('input', { id: 'dn-new-folder', autoFocus: true, value: folderDraft, placeholder: t('page.folderName'), disabled: folderBusy, onChange: (event) => { setFolderDraft(event.target.value); setFolderError('') } }),
                  folderError ? h('span', { className: 'dn-foldererror', role: 'alert' }, folderError) : null,
                  h('div', { className: 'dn-folderform-actions' },
                    h('button', { type: 'button', className: 'dn-iconbtn', disabled: folderBusy, onClick: cancelFolder }, t('page.cancel')),
                    h('button', { type: 'submit', className: 'dn-new', disabled: folderBusy || folderDraft.trim() === '' }, t('page.create')),
                  ),
                ) : null,
              ) : h(NoteTargetPicker, { notes: data.notes, value: targetNote, disabled: busy, onChange: setTargetNote }),
              h('pre', { className: 'dn-modal-preview' }, data.answer.content),
            ) : data && modal.kind === 'source' ? h(React.Fragment, null,
              h('p', { className: 'dn-modal-hint' }, bridge.sessionLabel(modal.sessionId) + ' · Turn ' + data.answer.turn + ' · ' + new Date(data.answer.time).toLocaleString()),
              h('div', { className: 'dn-modal-result' }, h('div', { className: 'dn-preview', dangerouslySetInnerHTML: { __html: renderMarkdown(data.answer.content) } })),
            ) : data && modal.kind === 'links' ? h(React.Fragment, null,
              h('p', { className: 'dn-modal-hint' }, bridge.sessionLabel(modal.sessionId)),
              data.notes.length === 0 ? h('p', null, t('link.noNotes')) : data.notes.map((note) => h('button', { key: note.id, className: 'dn-link', onClick: () => bridge.openAside(note.id) }, note.title)),
            ) : null,
          ),
          !result && data && ['join', 'save'].includes(modal.kind) ? h('div', { className: 'dn-modal-actions' },
            h('button', { className: 'dn-modal-primary', onClick: run, disabled: busy || (modal.kind === 'save' && (saveMode === 'append' ? !targetNote : (!title.trim() || folderDraft !== null))) }, busy ? t('page.saving') : t(modal.kind === 'join' ? 'link.join' : 'link.save')),
          ) : null,
        ),
      )
    }

    function IntegrationOverlay({ bridge }) {
      const { modal } = useBridge(bridge)
      if (!modal) return null
      if (modal.kind === 'insert') return h(InsertDialog, { key: modal.key, bridge, modal })
      return h(IntegrationDialog, { key: modal.key, bridge, modal })
    }

    function AnswerSaveAction({ bridge, sessionId, messageId }) {
      const label = translate('link.saveAnswer')
      return h(Tip, { label }, h('button', {
        type: 'button',
        className: 'dn-answer-action',
        onClick: () => bridge.show('save', { sessionId, messageId }),
      }, ICONS.deposit()))
    }

    function RelatedNotesAction({ bridge, sessionId }) {
      return h(Tip, { label: translate('link.relatedScope') }, h('button', {
        type: 'button',
        className: 'dn-hdrbtn icon',
        onClick: () => bridge.show('links', { sessionId }),
      }, ICONS.relate(14)))
    }

    /** Composer entry: drop one or more notes into the draft straight from the input row. */
    function ComposerInsert({ bridge, sessionId }) {
      const label = translate('insert.button')
      // Clicking a button collapses the DOM selection, so the mousedown is held
      // back: a passage selected in a note preview survives into the picker.
      const open = () => {
        const active = window.getSelection?.()
        const text = String(active?.toString?.() ?? '').trim()
        const holder = active?.anchorNode?.parentElement?.closest?.('.dn-preview[data-note-id]')
        if (!text || !holder) { bridge.show('insert', { sessionId }); return }
        bridge.show('insert', { sessionId, selection: { noteId: holder.dataset.noteId, text } })
      }
      return h(Tip, { label }, h('button', {
        type: 'button',
        className: 'dn-composer-action',
        onMouseDown: (event) => event.preventDefault(),
        onClick: open,
      }, ICONS.insert(16)))
    }

    /** Multi-select picker for the composer entry; the draft is the only target. */
    function InsertDialog({ bridge, modal }) {
      const t = useT()
      const [notes, setNotes] = useState([])
      const [query, setQuery] = useState('')
      const [picked, setPicked] = useState([])
      const [loading, setLoading] = useState(true)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const selection = modal.selection ?? null
      const [scope, setScope] = useState(selection ? 'selection' : 'full')
      const dialog = useRef(null)
      const alive = useRef(true)

      useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
      useEffect(() => {
        let current = true
        api('list').then((result) => {
          if (!current) return
          setNotes(Array.isArray(result?.notes) ? result.notes : [])
          setLoading(false)
        }).catch((failure) => {
          if (!current) return
          setError(String(failure?.message ?? failure))
          setLoading(false)
        })
        return () => { current = false }
      }, [])
      useEffect(() => {
        const previous = document.activeElement
        const root = dialog.current
        root?.querySelector('input')?.focus()
        const onKey = (event) => {
          if (event.key !== 'Escape' || busy) return
          event.preventDefault()
          bridge.close()
        }
        root?.addEventListener('keydown', onKey)
        return () => {
          root?.removeEventListener('keydown', onKey)
          if (previous?.isConnected) previous.focus()
        }
      }, [bridge, busy])

      const visible = useMemo(() => filterTargetNotes(notes, query), [notes, query])
      const toggle = (id) => setPicked((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]))
      const ready = scope === 'selection' ? Boolean(selection) : picked.length > 0
      const submit = async () => {
        if (busy || !ready) return
        setBusy(true)
        setError('')
        try {
          const prepared = []
          if (scope === 'selection') {
            prepared.push(await api('prepareReference', { id: selection.noteId, selectedText: selection.text }))
          } else {
            for (const id of picked) prepared.push(await api('prepareReference', { id }))
          }
          await bridge.addReferences(modal.sessionId, prepared)
          if (alive.current) bridge.close()
        } catch (failure) {
          if (alive.current) setError(String(failure?.message ?? failure))
        } finally { if (alive.current) setBusy(false) }
      }

      return h('div', { className: 'dn-modal-shade' },
        h('div', { className: 'dn-modal', role: 'dialog', 'aria-modal': true, 'aria-labelledby': 'dn-insert-title', ref: dialog },
          h('div', { className: 'dn-modal-heading' },
            h('h2', { id: 'dn-insert-title' }, t('insert.title')),
            h('button', { className: 'dn-iconbtn', disabled: busy, onClick: bridge.close }, t('link.close'))),
          h('div', { className: 'dn-modal-main' },
            error ? h('div', { className: 'dn-modal-error', role: 'alert' }, error) : null,
            h('p', { className: 'dn-modal-hint' }, t('insert.hint')),
            h('div', { className: 'dn-scope', role: 'group', 'aria-label': t('insert.scope') },
              h('button', {
                type: 'button',
                className: 'dn-scope-btn' + (scope === 'full' ? ' on' : ''),
                'aria-pressed': scope === 'full',
                disabled: busy,
                onClick: () => setScope('full'),
              }, t('insert.scopeFull')),
              h('button', {
                type: 'button',
                className: 'dn-scope-btn' + (scope === 'selection' ? ' on' : ''),
                'aria-pressed': scope === 'selection',
                disabled: busy || !selection,
                title: selection ? undefined : t('insert.noSelection'),
                onClick: () => { if (selection) setScope('selection') },
              }, t('insert.scopeSelection'))),
            !selection ? h('p', { className: 'dn-modal-hint' }, t('insert.noSelection')) : null,
            scope === 'selection' && selection
              ? h('div', { className: 'dn-scope-preview' }, selection.text)
              : h('div', { className: 'dn-target-search' },
              ICONS.search(15),
              h('input', {
                type: 'search',
                value: query,
                disabled: busy,
                autoComplete: 'off',
                spellCheck: false,
                placeholder: t('insert.search'),
                'aria-label': t('insert.search'),
                onChange: (event) => setQuery(event.target.value),
              })),
            scope === 'selection' && selection ? null : loading
              ? h('p', { className: 'dn-modal-hint' }, t('link.loading'))
              : h('div', { className: 'dn-target-list', role: 'group', 'aria-label': t('insert.title') },
                  visible.length === 0
                    ? h('p', { className: 'dn-target-empty' }, t('insert.empty'))
                    : visible.map((note) => {
                        const on = picked.includes(note.id)
                        const folder = relativeFolderOf(note.id, '')
                        return h('button', {
                          key: note.id,
                          type: 'button',
                          className: 'dn-target-option',
                          'aria-pressed': on,
                          onClick: () => toggle(note.id),
                        },
                          h('span', { className: 'dn-target-check', 'aria-hidden': true }, on ? ICONS.check(14) : null),
                          h('span', { className: 'dn-target-copy' },
                            h('span', { className: 'dn-target-title' }, note.title || note.id),
                            folder ? h('span', { className: 'dn-target-folder' }, folder) : null),
                        )
                      })),
          ),
          h('div', { className: 'dn-modal-actions' },
            h('button', { className: 'dn-iconbtn', disabled: busy, onClick: bridge.close }, t('page.cancel')),
            h('button', { className: 'dn-modal-primary', type: 'button', disabled: busy || !ready, onClick: submit },
              busy ? t('page.saving') : t('insert.confirm')(scope === 'selection' ? 1 : picked.length))),
        ),
      )
    }

    function NoteReference({ bridge, node, interactive, raw }) {
      return interactive ? h('button', { className: 'dn-link', onClick: () => bridge.openAside(node.data.noteId) }, node.data.label) : h('span', null, node.data.label || raw)
    }

    /** Build the hierarchy from actual vault directories; filters retain ancestors. */
    function noteTree(notes, folders, includeEmpty = true) {
      const root = { path: '', folders: [], notes: [] }
      const nodes = new Map([['', root]])
      const ensure = (path) => {
        if (nodes.has(path)) return nodes.get(path)
        const node = { path, name: path.split('/').pop(), folders: [], notes: [] }
        nodes.set(path, node)
        ensure(parentFolder(path)).folders.push(node)
        return node
      }
      if (includeEmpty) for (const folder of folders) ensure(folder.path)
      for (const note of notes) ensure(parentFolder(note.id)).notes.push(note)
      for (const node of nodes.values()) node.folders.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))
      return root
    }

    function NoteTree(props) {
      const { notes, folders, selectedId, expanded, onExpand, onSelect, onFolder, onCreate, filtered, t, query } = props
      const root = useMemo(() => noteTree(notes, folders, !filtered), [notes, folders, filtered])
      const [focused, setFocused] = useState(null)
      const treeRef = useRef(null)
      const visiblePaths = []
      const collect = (branch) => {
        for (const folder of branch.folders) {
          visiblePaths.push(folder.path)
          if (filtered || expanded.includes(folder.path)) collect(folder)
        }
        visiblePaths.push(...branch.notes.map((note) => note.id))
      }
      collect(root)
      const tabStop = visiblePaths.includes(focused) ? focused : visiblePaths.includes(selectedId) ? selectedId : visiblePaths[0]
      const focus = (element) => {
        if (element) {
          setFocused(element.dataset.path)
          element.focus()
        }
      }
      const onKeyDown = (event) => {
        if (event.target !== event.currentTarget) return
        const node = event.currentTarget
        const visible = [...treeRef.current.querySelectorAll('.dn-tree-node')]
        const index = visible.indexOf(node)
        const path = node.dataset.path
        const folder = node.dataset.kind === 'folder'
        const open = folder && (filtered || expanded.includes(path))
        switch (event.key) {
          case 'ArrowDown': focus(visible[index + 1]); break
          case 'ArrowUp': focus(visible[index - 1]); break
          case 'Home': focus(visible[0]); break
          case 'End': focus(visible[visible.length - 1]); break
          case 'ArrowRight':
            if (folder && !open) onExpand(path, true)
            else if (folder) focus(node.querySelector('.dn-tree-node'))
            break
          case 'ArrowLeft':
            if (open && !filtered) onExpand(path, false)
            else focus(visible.find((item) => item.dataset.kind === 'folder' && item.dataset.path === parentFolder(path)))
            break
          case 'Enter':
          case ' ':
            if (folder) { onFolder(path); onExpand(path, !open) }
            else onSelect(path)
            break
          default: return
        }
        event.preventDefault()
        event.stopPropagation()
      }
      const nodeProps = (path, level, folder) => ({
        className: 'dn-tree-node', role: 'treeitem', 'data-path': path, 'data-kind': folder ? 'folder' : 'note',
        'aria-level': level + 1, 'aria-selected': !folder && selectedId === path,
        tabIndex: tabStop === path ? 0 : -1,
        onFocus: (event) => { if (event.target === event.currentTarget) setFocused(path) },
        onKeyDown,
      })
      const render = (branch, level) => [
        ...branch.folders.map((folder) => {
          const open = filtered || expanded.includes(folder.path)
          return h('li', { key: 'folder:' + folder.path, ...nodeProps(folder.path, level, true), 'aria-expanded': open },
            h('div', { className: 'dn-tree-line', style: { '--dn-level': level }, onClick: () => { onFolder(folder.path); onExpand(folder.path, !open) } },
              h('span', { className: 'dn-tree-caret' + (open ? ' open' : '') }, ICONS.chevron()),
              h('span', { className: 'dn-tree-icon' }, ICONS.folder()),
              h('span', { className: 'dn-tree-label', title: folder.path }, folder.name),
              h(Tip, { label: t('page.newInFolder') },
                h('button', { className: 'dn-listaction dn-folder-add', onClick: (event) => { event.stopPropagation(); onCreate(folder.path) } }, ICONS.plus()),
              ),
            ),
            open ? h('ul', { role: 'group', style: { '--dn-level': level } }, render(folder, level + 1)) : null,
          )
        }),
        ...branch.notes.map((note) => h('li', { key: 'note:' + note.id, ...nodeProps(note.id, level, false) },
          h('div', { className: 'dn-tree-line', style: { '--dn-level': level }, onClick: () => onSelect(note.id) },
            h('span', { className: 'dn-tree-caret' }),
            h('span', { className: 'dn-tree-icon' }, ICONS.note()),
            h('span', { className: 'dn-tree-label', title: note.title }, highlightText(note.title, query)),
            note.pinned ? h('span', { className: 'dn-pin', title: t('page.pin') }, ICONS.pin()) : null,
            note.starred ? h('span', { className: 'dn-pin', title: t('page.star') }, ICONS.starred()) : null,
          ),
        )),
      ]
      return h('ul', { className: 'dn-tree', role: 'tree', 'aria-label': t('page.allNotes'), ref: treeRef }, render(root, 0))
    }

    // ------------------------------------------------------------ list pane
    function NoteRow(props) {
      const { note, selected, onSelect, t, query } = props
      return h(
        'li',
        { className: 'dn-row' + (selected ? ' on' : ''), onClick: () => onSelect(note.id) },
        h(
          'div',
          { className: 'dn-row-top' },
          h('span', { className: 'dn-row-title', title: note.title }, highlightText(note.title, query)),
          note.pinned ? h('span', { className: 'dn-pin', title: t('page.pin') }, ICONS.pin()) : null,
          note.starred ? h('span', { className: 'dn-pin', title: t('page.star') }, ICONS.starred()) : null,
        ),
        note.excerpt ? h('div', { className: 'dn-row-excerpt' }, highlightText(note.excerpt, query)) : null,
        h(
          'div',
          { className: 'dn-row-meta' },
          h('span', null, formatDay(note.updated)),
          note.tags.length > 0 ? h('span', null, '· ' + note.tags.slice(0, 3).join(' / ')) : null,
        ),
      )
    }

    function formatDay(iso) {
      if (typeof iso !== 'string' || iso === '') return ''
      const date = new Date(iso)
      if (Number.isNaN(date.getTime())) return iso.slice(0, 10)
      const now = new Date()
      const sameYear = date.getFullYear() === now.getFullYear()
      const pad = (n) => String(n).padStart(2, '0')
      return sameYear ? pad(date.getMonth() + 1) + '-' + pad(date.getDate()) : date.getFullYear() + '-' + pad(date.getMonth() + 1)
    }

    function formatTime(iso) {
      const date = new Date(iso)
      if (Number.isNaN(date.getTime())) return ''
      const pad = (n) => String(n).padStart(2, '0')
      return pad(date.getHours()) + ':' + pad(date.getMinutes())
    }

    /** Plain one-line text for compact rows that should not show markdown noise. */
    function plainInline(value) {
      return String(value ?? '')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/\*([^*\n]+)\*/g, '$1')
        .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '$1')
        .trim()
    }

    /** Split text into React nodes so a search hit is visible inside a row. */
    function highlightText(value, query) {
      const text = String(value ?? '')
      const needle = String(query ?? '').trim()
      if (needle === '') return text
      const lower = text.toLowerCase()
      const target = needle.toLowerCase()
      const parts = []
      let from = 0
      let at = lower.indexOf(target)
      let key = 0
      while (at >= 0) {
        if (at > from) parts.push(text.slice(from, at))
        parts.push(h('mark', { key: 'hit-' + key++, className: 'dn-mark' }, text.slice(at, at + needle.length)))
        from = at + needle.length
        at = lower.indexOf(target, from)
      }
      if (parts.length === 0) return text
      if (from < text.length) parts.push(text.slice(from))
      return parts
    }

    // --------------------------------------------------------------- editor
    function Editor(props) {
      const { note, t, onChanged, onDeleted, bridge } = props
      const [draft] = useState(() => createEditorDraft(note, (input) => api('save', input)))
      const { title, content, tags, status, savedAt, error: saveError } = useBridge(draft)
      const setTitle = (value) => draft.edit({ title: value })
      const setContent = (value) => draft.edit({ content: value })
      const setTags = (value) => draft.edit({ tags: value })
      const changedRef = useRef(onChanged)
      changedRef.current = onChanged
      const [mode, setMode] = usePreference('editorMode', 'preview')
      useEffect(() => {
        if (props.startEditing) setMode('edit')
      }, [props.startEditing, setMode])
      const [tagDraft, setTagDraft] = useState('')
      const [copied, setCopied] = useState(false)
      const [flagBusy, setFlagBusy] = useState(false)
      const [actionError, setActionError] = useState('')
      const textarea = useRef(null)
      const bodyRef = useRef(null)
      const [splitRatio, setSplitRatio] = useState(() => {
        const stored = Number(readPreference('splitRatio', 0.5))
        return Number.isFinite(stored) ? Math.min(0.72, Math.max(0.28, stored)) : 0.5
      })
      const previewHtml = useMemo(
        () => renderPreview(content),
        [content],
      )

      useEffect(() => {
        draft.sync(note)
      }, [draft, note])

      useEffect(() => {
        const closeMenus = (event) => {
          document.querySelectorAll('.dn-more[open], .dn-toolmenu[open]').forEach((node) => {
            if (!node.contains(event.target)) node.open = false
          })
        }
        const closeOnEscape = (event) => {
          if (event.key !== 'Escape') return
          document.querySelectorAll('.dn-more[open], .dn-toolmenu[open]').forEach((node) => { node.open = false })
        }
        document.addEventListener('pointerdown', closeMenus)
        document.addEventListener('keydown', closeOnEscape)
        return () => {
          document.removeEventListener('pointerdown', closeMenus)
          document.removeEventListener('keydown', closeOnEscape)
        }
      }, [])

      useEffect(() => {
        if (status !== 'dirty') return undefined
        const timer = setTimeout(() => {
          draft.flush().then(() => changedRef.current?.()).catch((error) => {
            console.warn('[dsh-note] save failed', error) // The draft retains its text and exposes the failure in the editor.
          })
        }, 650)
        return () => clearTimeout(timer)
      }, [draft, title, content, tags, status])

      useEffect(() => {
        const handle = { id: note.id, flush: async () => {
          const needsSave = draft.dirty()
          await draft.flush()
          if (needsSave) await changedRef.current?.()
        } }
        props.editorHandle.current = handle
        return () => { if (props.editorHandle.current === handle) props.editorHandle.current = null }
      }, [draft, note.id, props.editorHandle])

      const insert = (before, after = '', linePrefix = '') => {
        const element = textarea.current
        if (!element) return
        const start = element.selectionStart
        const end = element.selectionEnd
        const value = content
        if (linePrefix !== '') {
          const lineStart = value.lastIndexOf('\n', start - 1) + 1
          const next = value.slice(0, lineStart) + linePrefix + value.slice(lineStart)
          setContent(next)
          requestAnimationFrame(() => {
            element.focus()
            element.setSelectionRange(start + linePrefix.length, end + linePrefix.length)
          })
          return
        }
        const next = value.slice(0, start) + before + value.slice(start, end) + after + value.slice(end)
        setContent(next)
        requestAnimationFrame(() => {
          element.focus()
          element.setSelectionRange(start + before.length, end + before.length)
        })
      }

      const addTag = (raw) => {
        const value = String(raw ?? '').trim().replace(/^#/, '')
        if (value === '' || tags.includes(value)) return
        setTags([...tags, value])
      }

      const removeTag = (tag) => {
        setTags(tags.filter((item) => item !== tag))
      }

      const toggleFlag = async (field) => {
        if (flagBusy) return
        setFlagBusy(true)
        setActionError('')
        try {
          await draft.flush()
          await api('save', { id: note.id, [field]: !note[field] })
          await onChanged?.()
        } catch (error) {
          setActionError(String(error?.message ?? error))
        } finally { setFlagBusy(false) }
      }

      const copyNote = async () => {
        try {
          await navigator.clipboard.writeText('# ' + title + '\n\n' + content)
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        } catch {
          setCopied(false)
        }
      }

      const removeNote = async () => {
        if (!window.confirm(t('page.deleteConfirm'))) return
        try {
          await api('delete', { id: note.id })
          onDeleted?.()
        } catch (error) {
          console.warn('[dsh-note] delete failed', error)
        }
      }

      const joinConversation = () => {
        if (draft.dirty() || status !== 'saved') return
        let selectedText = ''
        const element = textarea.current
        if (element && element.selectionEnd > element.selectionStart) selectedText = content.slice(element.selectionStart, element.selectionEnd)
        else {
          const selection = window.getSelection()
          const preview = selection?.anchorNode?.parentElement?.closest('.dn-preview')
          if (preview && preview.contains(selection.focusNode)) selectedText = selection.toString()
        }
        bridge.show('join', { noteId: note.id, selectedText })
      }

      const statusText =
        status === 'saving'
          ? t('page.saving')
          : status === 'dirty'
            ? t('page.dirty')
            : status === 'error'
              ? t('page.saveFailed')
              : t('page.saved') + ' ' + formatTime(savedAt)
      const statusClass = 'dn-status' + (status === 'error' ? ' err' : status === 'dirty' ? ' is-dirty' : status === 'saving' ? ' is-saving' : '')
      const clampSplit = (value) => Math.min(0.72, Math.max(0.28, Number.isFinite(value) ? value : 0.5))
      const persistSplit = (value) => {
        try { localStorage.setItem('dsh-note:splitRatio', JSON.stringify(value)) } catch { /* Storage may be disabled. */ }
      }
      const startSplit = (event) => {
        event.preventDefault()
        const body = bodyRef.current
        if (!body) return
        const rect = body.getBoundingClientRect()
        let last = splitRatio
        const move = (moveEvent) => {
          last = clampSplit((moveEvent.clientX - rect.left) / Math.max(1, rect.width))
          setSplitRatio(last)
        }
        const stop = () => {
          persistSplit(last)
          window.removeEventListener('pointermove', move)
          window.removeEventListener('pointerup', stop)
        }
        window.addEventListener('pointermove', move)
        window.addEventListener('pointerup', stop)
      }
      const nudgeSplit = (event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        const next = clampSplit(splitRatio + (event.key === 'ArrowLeft' ? -0.02 : 0.02))
        setSplitRatio(next)
        persistSplit(next)
      }

      const tools = [
        { key: 'bold', icon: ICONS.bold, title: t('toolbar.bold'), run: () => insert('**', '**') },
        { key: 'italic', icon: ICONS.italic, title: t('toolbar.italic'), run: () => insert('*', '*') },
        { key: 'code', icon: ICONS.code, title: t('toolbar.code'), run: () => insert('`', '`') },
        { key: 'sep1', sep: true },
        { key: 'heading', heading: true, title: t('toolbar.heading') },
        { key: 'list', icon: ICONS.list, title: t('toolbar.list'), run: () => insert('', '', '- ') },
        { key: 'task', icon: ICONS.task, title: t('toolbar.task'), run: () => insert('', '', '- [ ] ') },
        { key: 'quote', icon: ICONS.quote, title: t('toolbar.quote'), run: () => insert('', '', '> ') },
        { key: 'sep2', sep: true },
        { key: 'codeblock', icon: ICONS.codeblock, title: t('toolbar.codeBlock'), run: () => insert('```\n', '\n```') },
        { key: 'link', icon: ICONS.link, title: t('toolbar.link'), run: () => insert('[', '](https://)') },
        { key: 'table', icon: ICONS.table, title: t('toolbar.table'), run: () => insert('| 列 1 | 列 2 |\n| --- | --- |\n|  |  |\n') },
      ]

      return h(
        'div',
        { className: 'dn-editorbody' },
        h(
          'div',
          { className: 'dn-edhead' },
          h('input', {
            className: 'dn-title',
            value: title,
            autoFocus: props.startEditing === true,
            onFocus: (event) => { if (props.startEditing) event.target.select() },
            placeholder: t('page.titlePlaceholder'),
            onChange: (event) => {
              setTitle(event.target.value)
            },
          }),
          h(
            'div',
            { className: 'dn-edactions' },
            h('button', { className: 'dn-hdrbtn', disabled: status !== 'saved' || draft.dirty(),
              title: status !== 'saved' ? t('link.waitSave') : t('link.join'),
              onMouseDown: (event) => event.preventDefault(), onClick: joinConversation }, t('link.join')),
            h(Tip, { label: t(note.starred ? 'page.unstar' : 'page.star') },
              h(
                'button',
                { className: 'dn-iconbtn' + (note.starred ? ' on' : ''), 'aria-pressed': note.starred, disabled: flagBusy, onClick: () => toggleFlag('starred') },
                ICONS.starred(),
              ),
            ),
            h(Tip, { label: t(note.pinned ? 'page.unpin' : 'page.pin') },
              h(
                'button',
                { className: 'dn-iconbtn' + (note.pinned ? ' on' : ''), 'aria-pressed': note.pinned, disabled: flagBusy, onClick: () => toggleFlag('pinned') },
                ICONS.pin(),
              ),
            ),
            h(
              'details',
              { className: 'dn-more' },
              h(Tip, { label: t('page.more') }, h('summary', { className: 'dn-iconbtn' }, ICONS.more())),
              h(
                'div',
                { className: 'dn-more-menu', role: 'menu' },
                h(
                  'button',
                  {
                    role: 'menuitem',
                    onClick: (event) => {
                      const details = event.currentTarget.closest('details')
                      if (details) details.open = false
                      copyNote()
                    },
                  },
                  copied ? ICONS.check(14) : ICONS.copy(14),
                  t(copied ? 'page.copied' : 'page.copy'),
                ),
                h(
                  'button',
                  {
                    role: 'menuitem',
                    className: 'danger',
                    onClick: (event) => {
                      const details = event.currentTarget.closest('details')
                      if (details) details.open = false
                      removeNote()
                    },
                  },
                  ICONS.trash(14),
                  t('page.delete'),
                ),
              ),
            ),
          ),
        ),
        saveError || actionError ? h('div', { className: 'dn-editor-error', role: 'alert' },
          saveError || actionError,
          saveError ? h('button', { className: 'dn-link', onClick: async () => {
            if (!window.confirm(t('page.reloadConfirm'))) return
            try {
              const result = await api('get', { id: note.id })
              draft.sync({ ...result.note, revision: result.revision }, true)
              await onChanged?.()
            } catch (error) { setActionError(String(error?.message ?? error)) }
          } }, t('page.reload')) : null,
        ) : null,
        h(
          'div',
          { className: 'dn-edsub' },
          h(
            'div',
            { className: 'dn-edtags' },
            tags.map((tag) =>
              h(
                'span',
                { className: 'dn-edtag', key: tag },
                '#' + tag,
                h('button', { onClick: () => removeTag(tag), title: '×' }, '×'),
              ),
            ),
            h('input', {
              className: 'dn-taginput',
              value: tagDraft,
              placeholder: t('page.tagsPlaceholder'),
              onChange: (event) => setTagDraft(event.target.value),
              onKeyDown: (event) => {
                if (event.key !== 'Enter' && event.key !== ',') return
                event.preventDefault()
                addTag(tagDraft)
                setTagDraft('')
              },
              onBlur: () => {
                if (tagDraft.trim() !== '') {
                  addTag(tagDraft)
                  setTagDraft('')
                }
              },
            }),
          ),
          h('span', { className: 'dn-spacer' }),
          h('span', { className: statusClass }, statusText),
          h(
            'div',
            { className: 'dn-modes' },
            h('button', { className: 'dn-mode' + (mode === 'edit' ? ' on' : ''), onClick: () => setMode('edit') }, t('page.edit')),
            h('button', { className: 'dn-mode' + (mode === 'split' ? ' on' : ''), onClick: () => setMode('split') }, t('page.split')),
            h(
              'button',
              { className: 'dn-mode' + (mode === 'preview' ? ' on' : ''), onClick: () => setMode('preview') },
              t('page.preview'),
            ),
          ),
        ),
        note.sources?.length ? h('details', { className: 'dn-note-sources' },
          h('summary', null, t('link.sources') + ' · ' + note.sources.length),
          note.sources.map((source, index) => h('div', { key: source.referenceId || source.messageId || index, className: 'dn-source-row' },
            h('span', null, t(source.kind === 'reference' ? 'link.reference' : source.kind === 'answer' ? 'link.source' : 'page.deposit')),
            h('button', { className: 'dn-link', onClick: () => bridge.openSource(source) },
              bridge.sessionLabel(source.sessionId) + (source.turn ? ' · Turn ' + source.turn : '')),
          )),
        ) : null,
        mode !== 'preview' ? h(
          'div',
          { className: 'dn-toolbar' },
          tools.map((tool, index) =>
            tool.sep
              ? h('span', { className: 'dn-toolsep', key: 'sep' + index })
              : tool.heading
                ? h(
                    'details',
                    { className: 'dn-toolmenu', key: tool.key },
                    h(Tip, { label: tool.title }, h('summary', { className: 'dn-tool' }, ICONS.heading())),
                    h(
                      'div',
                      { className: 'dn-toolmenu-panel', role: 'menu' },
                      [1, 2, 3].map((level) =>
                        h(
                          'button',
                          {
                            key: level,
                            role: 'menuitem',
                            onClick: (event) => {
                              insert('', '', '#'.repeat(level) + ' ')
                              const details = event.currentTarget.closest('details')
                              if (details) details.open = false
                            },
                          },
                          'H' + level,
                        ),
                      ),
                    ),
                  )
                : h(
                    Tip,
                    { key: tool.key, label: tool.title },
                    h(
                      'button',
                      {
                        className: 'dn-tool',
                        onMouseDown: (event) => event.preventDefault(),
                        onClick: tool.run,
                      },
                      tool.icon(),
                    ),
                  ),
          ),
        ) : null,
        h(
          'div',
          { className: 'dn-body' + (mode === 'split' ? ' split' : ''), ref: bodyRef },
          mode !== 'preview'
            ? h('textarea', {
                ref: textarea,
                className: 'dn-source',
                value: content,
                spellCheck: false,
                placeholder: '# 开始写…',
                style: mode === 'split' ? { flex: '0 1 ' + (splitRatio * 100) + '%' } : undefined,
                onChange: (event) => {
                  setContent(event.target.value)
                },
                onKeyDown: (event) => {
                  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
                    event.preventDefault()
                    draft.flush().then(() => changedRef.current?.()).catch((error) => console.warn('[dsh-note] save failed', error))
                  }
                },
              })
            : null,
          mode === 'split'
            ? h('div', {
                className: 'dn-splitter',
                role: 'separator',
                'aria-orientation': 'vertical',
                'aria-label': t('page.resize'),
                'aria-valuemin': 28,
                'aria-valuemax': 72,
                'aria-valuenow': Math.round(splitRatio * 100),
                tabIndex: 0,
                onPointerDown: startSplit,
                onDoubleClick: () => {
                  setSplitRatio(0.5)
                  persistSplit(0.5)
                },
                onKeyDown: nudgeSplit,
              })
            : null,
          mode !== 'edit'
            ? h('div', {
                className: 'dn-preview',
                'data-note-id': note.id,
                style: mode === 'split' ? { flex: '0 1 ' + ((1 - splitRatio) * 100) + '%' } : undefined,
                dangerouslySetInnerHTML: { __html: previewHtml },
              })
            : null,
        ),
      )
    }

    // ------------------------------------------------------------- todo pane
    function TodoPane(props) {
      const { todos, t, onToggle, onOpen, searching, busy, query } = props
      const [filter, setFilter] = useState('all')
      const doneCount = todos.filter((todo) => todo.done).length
      const total = todos.length
      const percent = total === 0 ? 0 : Math.round((doneCount / total) * 100)
      if (todos.length === 0) {
        return h(
          'div',
          { className: 'dn-empty' },
          ICONS.empty(64),
          h('div', { className: 'dn-empty-title' }, t(searching ? 'todos.noMatch' : 'todos.empty')),
          searching ? h('div', null, t('page.noMatchHint')) : null,
        )
      }
      const visible = filter === 'open' ? todos.filter((todo) => !todo.done) : filter === 'done' ? todos.filter((todo) => todo.done) : todos
      const open = visible.filter((todo) => !todo.done)
      const done = visible.filter((todo) => todo.done)
      const emptyLabel = searching ? 'todos.noMatch' : filter === 'open' ? 'todos.noOpen' : filter === 'done' ? 'todos.noDone' : 'todos.empty'
      const renderRow = (todo) =>
        h(
          'div',
          {
            className: 'dn-todo-row' + (todo.done ? ' done' : ''),
            key: todo.noteId + ':' + todo.line,
          },
          h('button', { className: 'dn-check' + (todo.done ? ' dn-check-on' : ''), role: 'checkbox', 'aria-checked': todo.done,
            'aria-label': plainInline(todo.text), disabled: busy, onClick: () => onToggle(todo) }, todo.done ? '✓' : ''),
          h(
            'div',
            { className: 'dn-todo-text' },
            highlightText(plainInline(todo.text), query),
            h(
              'button',
              {
                className: 'dn-todo-src',
                onClick: () => onOpen(todo.noteId),
              },
              t('todos.from') + ' · ' + todo.noteTitle,
            ),
          ),
        )
      return h(
        'div',
        { key: 'todos' },
        h(
          'div',
          { className: 'dn-todo-progress' },
          h(
            'div',
            { className: 'dn-todo-progress-top' },
            h('span', { className: 'dn-todo-progress-count' }, t('todos.summary')(doneCount, total)),
            h('span', null, percent + '%'),
          ),
          h('div', { className: 'dn-progress', role: 'progressbar', 'aria-valuenow': percent, 'aria-valuemin': 0, 'aria-valuemax': 100 },
            h('div', { style: { width: percent + '%' } }),
          ),
        ),
        h(
          'div',
          { className: 'dn-todo-filters', role: 'group', 'aria-label': t('nav.todos') },
          [['all', 'todos.all'], ['open', 'todos.open'], ['done', 'todos.done']].map(([key, label]) =>
            h('button', {
              key,
              className: 'dn-filter' + (filter === key ? ' on' : ''),
              'aria-pressed': filter === key,
              onClick: () => setFilter(key),
            }, t(label)),
          ),
        ),
        open.length > 0 ? h('div', null, open.map(renderRow)) : null,
        done.length > 0
          ? h('div', null,
              filter === 'all' ? h('div', { className: 'dn-listmeta', style: { padding: '10px 10px 2px' } }, t('todos.done')) : null,
              done.map(renderRow))
          : null,
        visible.length === 0 ? h('div', { className: 'dn-empty' }, t(emptyLabel)) : null,
      )
    }

    // ------------------------------------------------------------- page shell
    function NotesPage({ bridge }) {
      const t = useT()
      const integration = useBridge(bridge)
      const [data, setData] = useState({ notes: [], folders: [], tags: [], todos: [], root: '' })
      const [view, setView] = useState('all')
      const [activeTag, setActiveTag] = useState('')
      const [query, setQuery] = useState('')
      const [selectedId, setSelectedId] = useState(() => bridge.getSnapshot().noteId)
      const [editingNewId, setEditingNewId] = useState(null)
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      const [layout, setLayout] = usePreference('listLayout', 'tree')
      const [sort, setSort] = usePreference('listSort', 'updated')
      const [expanded, setExpanded] = usePreference('expandedFolders', [])
      const [activeFolder, setActiveFolder] = useState('')
      const [folderDraft, setFolderDraft] = useState(null)
      const [folderParent, setFolderParent] = useState('')
      const [folderError, setFolderError] = useState('')
      const [creatingFolder, setCreatingFolder] = useState(false)
      const [todoBusy, setTodoBusy] = useState(false)
      const [fontSize, setFontSize] = useState(currentFontSize)
      const [showSettings, setShowSettings] = useState(false)
      const editorHandle = useRef(null)
      const searchRef = useRef(null)
      useEffect(() => {
        const onFontSize = (event) => setFontSize(event?.detail === undefined ? currentFontSize() : clampFontSize(event.detail))
        window.addEventListener('dsh-note:font-size', onFontSize)
        return () => window.removeEventListener('dsh-note:font-size', onFontSize)
      }, [])
      useEffect(() => {
        if (!integration.noteId) return
        setSelectedId(integration.noteId)
        setView('all')
        setQuery('')
        setActiveFolder(parentFolder(integration.noteId))
        revealFolder(parentFolder(integration.noteId))
        // Landing from the preview with "edit" opens the source editor, the same
        // way a freshly created note starts in edit mode.
        if (integration.editNote) setEditingNewId(integration.noteId)
      }, [integration.openRequest])

      const refresh = useCallback(async (keepSelection = true) => {
        try {
          const result = await api('list')
          setData(result)
          setError('')
          setSelectedId((current) => {
            const requested = bridge.getSnapshot().noteId
            if (requested && result.notes.some((note) => note.id === requested)) return requested
            if (keepSelection && current !== null && result.notes.some((note) => note.id === current)) return current
            return result.notes.length > 0 ? result.notes[0].id : null
          })
        } catch (failure) {
          setError(String(failure?.message ?? failure))
        } finally {
          setLoading(false)
        }
      }, [])

      useEffect(() => {
        refresh(false)
        const changed = () => refresh(true)
        window.addEventListener('dsh-note:changed', changed)
        const onFocus = () => refresh(true)
        window.addEventListener('focus', onFocus)
        const timer = setInterval(() => refresh(true), 20000)
        return () => {
          window.removeEventListener('dsh-note:changed', changed)
          window.removeEventListener('focus', onFocus)
          clearInterval(timer)
        }
      }, [refresh])

      useEffect(() => {
        const onKey = (event) => {
          if (!(event.metaKey || event.ctrlKey)) return
          const key = event.key.toLowerCase()
          if (key === 'k') {
            event.preventDefault()
            searchRef.current?.focus()
          }
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [])

      useEffect(() => {
        const closeMenus = (event) => {
          document.querySelectorAll('.dn-viewmenu[open]').forEach((node) => {
            if (!node.contains(event.target)) node.open = false
          })
        }
        const closeOnEscape = (event) => {
          if (event.key !== 'Escape') return
          document.querySelectorAll('.dn-viewmenu[open]').forEach((node) => { node.open = false })
        }
        document.addEventListener('pointerdown', closeMenus)
        document.addEventListener('keydown', closeOnEscape)
        return () => {
          document.removeEventListener('pointerdown', closeMenus)
          document.removeEventListener('keydown', closeOnEscape)
        }
      }, [])

      const filtered = useMemo(() => filterNotes(data.notes, { view, activeTag, query, sort }), [data.notes, view, activeTag, query, sort])
      const filteredTodos = useMemo(() => filterTodos(data.todos, data.notes, query), [data.todos, data.notes, query])

      const selected = useMemo(
        () => data.notes.find((note) => note.id === selectedId) ?? null,
        [data.notes, selectedId],
      )

      const revealFolder = (folder) => {
        const ancestors = []
        for (let path = folder; path; path = parentFolder(path)) ancestors.push(path)
        setExpanded((current) => [...new Set([...current, ...ancestors])])
      }

      const selectNote = async (id) => {
        try {
          if (id !== selectedId) await editorHandle.current?.flush()
          setEditingNewId(null)
          setShowSettings(false)
          setSelectedId(id)
          bridge.selectNote(id)
          setActiveFolder(parentFolder(id))
          revealFolder(parentFolder(id))
        } catch (failure) { setError(String(failure?.message ?? failure)) }
      }

      const expandFolder = (path, open) => {
        setExpanded((current) => open ? [...new Set([...current, path])] : current.filter((item) => item !== path))
      }

      const createNote = async (folder) => {
        try {
          const target = typeof folder === 'string' ? folder : activeFolder
          const result = await api('create', { title: '未命名笔记', content: '', folder: target })
          await refresh(false)
          await selectNote(result.note.id)
          setEditingNewId(result.note.id)
          setView('all')
          setQuery('')
        } catch (failure) {
          setError(String(failure?.message ?? failure))
        }
      }

      const createFolder = async (event) => {
        event.preventDefault()
        if (folderDraft?.trim() === '' || creatingFolder) return
        setCreatingFolder(true)
        setFolderError('')
        try {
          const result = await api('createFolder', { name: folderDraft, parent: folderParent })
          await refresh(true)
          setActiveFolder(result.folder.path)
          revealFolder(result.folder.path)
          setFolderDraft(null)
          setView('all')
          setQuery('')
          setLayout('tree')
        } catch {
          setFolderError(t('page.folderError'))
        } finally {
          setCreatingFolder(false)
        }
      }

      const toggleTodo = async (todo) => {
        if (todoBusy) return
        setTodoBusy(true)
        try {
          await editorHandle.current?.flush()
          await api('todo', { id: todo.noteId, line: todo.line, done: !todo.done, revision: todo.revision })
          await refresh(true)
        } catch (failure) {
          await refresh(true)
          setError(String(failure?.message ?? failure))
        } finally { setTodoBusy(false) }
      }

      const navItems = [
        { key: 'recent', label: t('nav.recent'), icon: ICONS.recent },
        { key: 'all', label: t('page.allNotes'), icon: ICONS.note },
        { key: 'starred', label: t('nav.starred'), icon: ICONS.starred },
        { key: 'tag', label: t('nav.tags'), icon: ICONS.tags },
        { key: 'todos', label: t('nav.todos'), icon: ICONS.todos },
      ]

      const showTagRow = view === 'tag' && data.tags.length > 0
      const searching = query.trim() !== ''
      const displayLayout = searching ? 'summary' : layout
      const filtering = searching || view !== 'all'
      const heading = searching
        ? t('page.searchResults')(filtered.length)
        : view === 'all' ? t('page.allNotes') : t('nav.' + (view === 'tag' ? 'tags' : view))
      const folders = data.folders ?? []
      const openTodoCount = data.todos.filter((todo) => !todo.done).length
      const showCollapse = view !== 'todos' && !searching && layout === 'tree' && folders.length > 0

      return h(
        'div',
        { className: 'dn-page', style: { '--dn-fs': fontSize + 'px' } },
        h(
          'section',
          { className: 'dn-listpane' },
          h(
            'div',
            { className: 'dn-listhead' },
            h(
              'div',
              { className: 'dn-listtop' },
              h('input', {
                ref: searchRef,
                className: 'dn-search',
                value: query,
                placeholder: t(view === 'todos' ? 'page.searchTodos' : 'page.search'),
                onChange: (event) => setQuery(event.target.value),
              }),
              h('button', { className: 'dn-new', onClick: () => createNote(), title: activeFolder ? t('page.newInFolder') + ' · ' + activeFolder : t('page.new') }, ICONS.plus(), h('span', null, t('page.new'))),
              h('button', { className: 'dn-new', type: 'button', onClick: () => setShowSettings((value) => !value), 'aria-pressed': showSettings, title: t('page.settings') }, h('span', null, t('page.settings'))),
            ),
          ),
          h('div', { className: 'dn-sectionhead' },
            h('details', { className: 'dn-viewmenu' },
              h('summary', { className: 'dn-viewtrigger', title: t('page.views') },
                h('span', { className: 'dn-seal-mark', 'aria-hidden': true }, '记'),
                h('span', { className: 'dn-sectiontitle', title: data.root + ' · ' + t('page.count')(filtered.length) }, heading),
                ICONS.chevron(),
              ),
              h('div', { className: 'dn-viewpanel', role: 'menu', 'aria-label': t('page.views') },
                navItems.map((item) =>
                  h('button', {
                    key: item.key,
                    type: 'button',
                    role: 'menuitemradio',
                    'aria-checked': view === item.key,
                    className: 'dn-viewitem' + (view === item.key ? ' on' : ''),
                    onClick: (event) => {
                      setView(item.key)
                      if (item.key !== 'tag') setActiveTag('')
                      setFolderDraft(null)
                      const menu = event.currentTarget.closest('details')
                      if (menu) menu.open = false
                    },
                  },
                    item.icon(),
                    h('span', { className: 'dn-viewlabel' }, item.label),
                    item.key === 'todos' && openTodoCount > 0 ? h('span', { className: 'dn-viewcount' }, openTodoCount) : null,
                    view === item.key ? h('span', { className: 'dn-viewcheck' }, ICONS.check(13)) : null,
                  ),
                ),
                h('div', { className: 'dn-viewsep' }),
                showCollapse
                  ? h('button', {
                      type: 'button',
                      role: 'menuitem',
                      className: 'dn-viewitem',
                      onClick: (event) => {
                        setExpanded([])
                        const menu = event.currentTarget.closest('details')
                        if (menu) menu.open = false
                      },
                    }, ICONS.collapse(), h('span', { className: 'dn-viewlabel' }, t('page.collapseAll')))
                  : null,
                h('button', {
                  type: 'button',
                  role: 'menuitem',
                  className: 'dn-viewitem',
                  onClick: (event) => {
                    refresh(true)
                    const menu = event.currentTarget.closest('details')
                    if (menu) menu.open = false
                  },
                }, ICONS.refresh(), h('span', { className: 'dn-viewlabel' }, t('status.refresh'))),
              ),
            ),
            view !== 'todos' ? h(Tip, { label: t('page.newFolder') }, h('button', { className: 'dn-listaction', onClick: () => { setFolderParent(activeFolder); setFolderDraft(''); setFolderError('') } }, ICONS.folder())) : null,
            searching || view === 'todos' ? null : h(Tip, { label: layout === 'tree' ? t('page.showSummary') : t('page.showTree') }, h('button', { className: 'dn-listaction', onClick: () => setLayout(layout === 'tree' ? 'summary' : 'tree') }, layout === 'tree' ? ICONS.summary() : ICONS.tree())),
            view === 'todos' ? null : h(Tip, { label: sort === 'updated' ? t('page.sortTitle') : t('page.sortUpdated') }, h('button', { className: 'dn-listaction', onClick: () => setSort(sort === 'updated' ? 'title' : 'updated') }, ICONS.sort())),
          ),
          folderDraft !== null ? h('form', { className: 'dn-folderform', onSubmit: createFolder },
            h('label', { htmlFor: 'dn-folder-name' }, t('page.newFolder') + ' · ' + (folderParent || t('page.allNotes'))),
            h('input', { id: 'dn-folder-name', className: 'dn-search', autoFocus: true, value: folderDraft, placeholder: t('page.folderName'), disabled: creatingFolder, onChange: (event) => setFolderDraft(event.target.value), onKeyDown: (event) => { if (event.key === 'Escape' && !creatingFolder) setFolderDraft(null) } }),
            folderError ? h('span', { className: 'dn-foldererror', role: 'alert' }, folderError) : null,
            h('div', { className: 'dn-folderform-actions' },
              h('button', { type: 'button', className: 'dn-iconbtn', disabled: creatingFolder, onClick: () => setFolderDraft(null) }, t('page.cancel')),
              h('button', { type: 'submit', className: 'dn-new', disabled: creatingFolder || folderDraft.trim() === '' }, t('page.create')),
            ),
          ) : null,
          showTagRow
            ? h(
                'div',
                { className: 'dn-tagrow' },
                data.tags.map((tag) =>
                  h(
                    'button',
                    {
                      key: tag.name,
                      className: 'dn-tagchip' + (activeTag === tag.name ? ' on' : ''),
                      onClick: () => setActiveTag(activeTag === tag.name ? '' : tag.name),
                    },
                    '#' + tag.name + ' ' + tag.count,
                  ),
                ),
              )
            : null,
          view === 'todos'
            ? h('div', { className: 'dn-rows' }, h(TodoPane, {
                todos: filteredTodos,
                searching,
                busy: todoBusy,
                t,
                query,
                onToggle: toggleTodo,
                onOpen: (id) => {
                  selectNote(id)
                },
              }))
            : h(
                'div',
                { className: 'dn-rows' + (displayLayout === 'tree' ? ' dn-tree-scroll' : '') },
                loading
                  ? h('div', { className: 'dn-empty' }, '…')
                  : filtered.length === 0 && (filtering || folders.length === 0)
                    ? h(
                        'div',
                        { className: 'dn-empty' },
                        ICONS.empty(72),
                        h('div', { className: 'dn-empty-title' }, t(searching ? 'page.noMatch' : view === 'starred' ? 'page.noStars' : 'page.emptyList')),
                        h('div', null, searching ? t('page.noMatchHint') : t(view === 'starred' ? 'page.noStarsHint' : 'page.emptyListHint')),
                        searching ? null : h('button', { className: 'dn-new', style: { marginTop: 4 }, onClick: () => createNote() }, ICONS.plus(), h('span', null, t('page.new'))),
                      )
                    : displayLayout === 'tree' ? h(NoteTree, {
                        notes: filtered, folders, selectedId, expanded, onExpand: expandFolder,
                        onSelect: selectNote, onFolder: setActiveFolder, onCreate: createNote, filtered: filtering, t, query,
                      }) : h('ul', { className: 'dn-summary-list' }, filtered.map((note) =>
                        h(NoteRow, {
                          key: note.id,
                          note,
                          selected: note.id === selectedId,
                          onSelect: selectNote,
                          t,
                          query,
                        }),
                      )),
              ),
          error !== '' ? h('div', { className: 'dn-empty', style: { color: 'var(--dsw-alias-state-error-primary)' } }, error) : null,
        ),
        h(
          'section',
          { className: 'dn-editorpane' },
          !showSettings && selected !== null ? h('div', { className: 'dn-breadcrumb' },
            h('button', { onClick: () => { setView('all'); setQuery(''); setActiveFolder(''); setLayout('tree') } }, t('page.allNotes')),
            ...parentFolder(selected.id).split('/').filter(Boolean).map((name, index, parts) => h(React.Fragment, { key: index },
              h('span', { 'aria-hidden': true }, '›'),
              h('button', { onClick: () => { const folder = parts.slice(0, index + 1).join('/'); setView('all'); setQuery(''); setActiveFolder(folder); revealFolder(folder); setLayout('tree') } }, name),
            )),
            h('span', { 'aria-hidden': true }, '›'),
            h('span', { className: 'dn-breadcrumb-current', title: selected.title }, selected.title),
          ) : null,
          showSettings
            ? h(SettingsPanel, { close: () => setShowSettings(false), onOpen: () => setShowSettings(false) })
            : selected !== null
            ? h(Editor, {
                key: selected.id,
                note: selected,
                bridge,
                editorHandle,
                startEditing: editingNewId === selected.id,
                t,
                onChanged: () => refresh(true),
                onDeleted: () => {
                  setSelectedId(null)
                  refresh(false)
                },
              })
            : h(
                'div',
                { className: 'dn-empty', style: { flex: 1 } },
                ICONS.empty(80),
                h('div', { className: 'dn-empty-title' }, t('page.emptySelect')),
                h('div', null, t('page.emptySelectHint')),
                h('button', { className: 'dn-new', style: { marginTop: 4 }, onClick: createNote }, ICONS.plus(), h('span', null, t('page.new'))),
              ),
        ),
      )
    }

    // ------------------------------------------------------- session deposit
    function DepositAction(props) {
      const t = useT()
      const [state, setState] = useState('idle')
      const [savedNoteId, setSavedNoteId] = useState(null)
      const run = async () => {
        if (state === 'saving') return
        setState('saving')
        try {
          const result = await api('deposit', { sessionId: props.sessionId })
          if (result.ok !== true) throw new Error(result.error ?? t('page.depositFailed'))
          setSavedNoteId(result.note.id)
          props.bridge.changed()
          setState('done')
          window.dispatchEvent(new CustomEvent('dsh-note:changed'))
        } catch (failure) {
          console.warn('[dsh-note] deposit failed', failure)
          setState('error')
        }
        setTimeout(() => setState('idle'), 2200)
      }
      /* No visible label: the pill is the glyph, so its hint carries both the
         action and its scope, and a state change has to announce itself because
         the text that used to do that is gone. */
      const label =
        state === 'saving'
          ? t('page.depositing')
          : state === 'done'
            ? t('page.deposited')
            : state === 'error'
              ? t('page.depositFailed')
              : t('page.depositScope')
      return h(React.Fragment, null, h(
        Tip,
        { label },
        h(
          'button',
          {
            type: 'button',
            className: 'dn-hdrbtn icon lead' + (state === 'done' ? ' ok' : state === 'error' ? ' err' : ''),
            'aria-busy': state === 'saving' ? 'true' : undefined,
            onClick: run,
          },
          ICONS.deposit(14),
        ),
      ), state === 'idle' ? null : h('span', { className: 'dn-sr', role: 'status' }, label),
      savedNoteId ? h(Tip, { label: t('link.openSaved') }, h('button', {
        type: 'button',
        className: 'dn-hdrbtn icon',
        onClick: () => props.bridge.openAside(savedNoteId),
      }, ICONS.open(14))) : null)
    }

    // -------------------------------------------------------------- settings
    /** One settings page: where the vault lives, what it holds, and how to open it. */
    function SettingsPanel(props) {
      const t = useT()
      const { close, onOpen } = props
      const [counts, setCounts] = useState({ notes: 0, folders: 0, tags: 0, todos: 0 })
      const [root, setRoot] = useState('')
      const [draft, setDraft] = useState('')
      const [loading, setLoading] = useState(true)
      const [saving, setSaving] = useState(false)
      const [fontSize, setFontSize] = useState(currentFontSize)
      const [status, setStatus] = useState({ kind: '', text: '' })

      const load = useCallback(async () => {
        try {
          const result = await api('list')
          setCounts({
            notes: Array.isArray(result.notes) ? result.notes.length : 0,
            folders: Array.isArray(result.folders) ? result.folders.length : 0,
            tags: Array.isArray(result.tags) ? result.tags.length : 0,
            todos: Array.isArray(result.todos) ? result.todos.filter((todo) => !todo.done).length : 0,
          })
          setRoot(typeof result.root === 'string' ? result.root : '')
          setDraft(typeof result.root === 'string' ? result.root : '')
          setStatus({ kind: '', text: '' })
        } catch (failure) {
          setStatus({ kind: 'err', text: t('settings.loadFailed') + '：' + String(failure?.message ?? failure) })
        } finally {
          setLoading(false)
        }
      }, [t])

      useEffect(() => {
        load()
      }, [load])

      const save = async () => {
        if (saving) return
        setSaving(true)
        setStatus({ kind: '', text: '' })
        try {
          await api('set-root', { rootDir: draft })
          setStatus({ kind: 'ok', text: t('settings.saved') })
        } catch (failure) {
          setStatus({ kind: 'err', text: t('settings.saveFailed') + '：' + String(failure?.message ?? failure) })
        } finally {
          setSaving(false)
        }
      }

      const row = (key, label, desc, ...controls) =>
        h(
          'div',
          { className: 'dn-set-row', key },
          h(
            'div',
            { className: 'dn-set-main' },
            h('div', { className: 'dn-set-label' }, label),
            desc ? h('div', { className: 'dn-set-desc' }, desc) : null,
          ),
          controls.length > 0 ? h('div', { className: 'dn-set-control' }, ...controls) : null,
        )

      return h(
        'div',
        { className: 'dn-set' },
        row(
          'root',
          t('settings.root'),
          t('settings.rootDesc'),
          h('input', {
            className: 'dn-set-input',
            value: draft,
            placeholder: '…/notes',
            spellCheck: false,
            onChange: (event) => setDraft(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Enter') save()
            },
          }),
          h(
            'button',
            { className: 'dn-set-btn primary', onClick: save, disabled: saving },
            saving ? '…' : t('settings.save'),
          ),
        ),
        row(
          'stats',
          t('settings.stats'),
          root,
          h('span', { className: 'dn-set-stat' }, loading ? '…' : t('settings.statsValue')(counts)),
        ),
        row(
          'font',
          t('settings.font'),
          t('settings.fontDesc'),
          h(
            'div',
            { className: 'dn-set-seg', role: 'group', 'aria-label': t('settings.font') },
            [
              { size: 12, key: 'settings.fontSmall' },
              { size: 13, key: 'settings.fontStandard' },
              { size: 14.5, key: 'settings.fontLarge' },
              { size: 16, key: 'settings.fontXLarge' },
            ].map((choice) =>
              h(
                'button',
                {
                  key: choice.size,
                  className: fontSize === choice.size ? 'on' : '',
                  'aria-pressed': fontSize === choice.size,
                  onClick: () => {
                    setFontSize(choice.size)
                    applyFontSize(choice.size)
                  },
                },
                t(choice.key),
              ),
            ),
          ),
        ),
        row(
          'open',
          t('settings.open'),
          t('settings.openDesc'),
          h(
            'button',
            {
              className: 'dn-set-btn',
              onClick: () => {
                try {
                  onOpen?.()
                } catch (error) {
                  console.warn('[dsh-note] opening the panel failed', error)
                }
                close?.()
              },
            },
            t('settings.openButton'),
          ),
        ),
        row('shortcuts', t('settings.shortcuts'), t('settings.shortcutsDesc')),
        row('format', t('settings.format'), t('settings.formatDesc')),
        status.text !== '' ? h('div', { className: 'dn-set-msg ' + status.kind, role: 'status' }, status.text) : null,
      )
    }

    // ------------------------------------------------------ workspace notes tab
    const RIGHT_TAB_ID = 'dsh-note-workspace'
    const RIGHT_TAB_KIND = 'dsh-note.workspace'

    function pathText(value) {
      return String(value ?? '').replace(/\\/g, '/').replace(/\/+$/, '')
    }

    function baseName(value) {
      const parts = pathText(value).split('/').filter(Boolean)
      return parts[parts.length - 1] ?? ''
    }

    function parentPathOf(id) {
      const value = String(id ?? '')
      const at = value.lastIndexOf('/')
      return at === -1 ? '' : value.slice(0, at)
    }

    /** The part of a note's folder below the workspace folder, or the whole path when it lies outside. */
    function relativeFolderOf(id, scopeFolder) {
      const folder = parentPathOf(id)
      if (folder === '' || scopeFolder === '') return folder
      if (folder.toLowerCase() === scopeFolder.toLowerCase()) return ''
      if (folder.toLowerCase().startsWith(scopeFolder.toLowerCase() + '/')) return folder.slice(scopeFolder.length + 1)
      return folder
    }

    function samePath(left, right) {
      return pathText(left).toLowerCase() === pathText(right).toLowerCase()
    }

    function pathInside(child, parent) {
      const inner = pathText(child).toLowerCase()
      const outer = pathText(parent).toLowerCase()
      return outer !== '' && inner !== outer && inner.startsWith(outer + '/')
    }

    /**
     * Map a workspace onto the vault. A vault inside the workspace belongs to
     * it whole; a workspace folder inside the vault maps to that folder; for
     * unrelated paths, the vault folder with the workspace's basename is used.
     * The folder need not exist yet — creating the first note makes it.
     */
    function workspaceScopeOf(workspace, folders, root) {
      const rootPath = pathText(root)
      const workspacePath = pathText(workspace?.path)
      if (workspacePath === '') return { mode: 'all', folder: '' }
      if (rootPath === '' || samePath(rootPath, workspacePath) || pathInside(rootPath, workspacePath)) {
        return { mode: 'all', folder: '' }
      }
      if (pathInside(workspacePath, rootPath)) {
        return { mode: 'folder', folder: workspacePath.slice(rootPath.length + 1) }
      }
      const name = baseName(workspacePath)
      if (name === '') return { mode: 'all', folder: '' }
      const candidates = (folders ?? [])
        .map((folder) => pathText(folder?.path))
        .filter((path) => path !== '' && baseName(path).toLowerCase() === name.toLowerCase())
        .sort((left, right) => left.split('/').length - right.split('/').length)
      return { mode: 'folder', folder: candidates[0] ?? name }
    }

    function notesInScope(notes, scope) {
      if (scope.mode !== 'folder' || scope.folder === '') return notes
      const prefix = scope.folder.toLowerCase() + '/'
      return notes.filter((note) => String(note?.id ?? '').toLowerCase().startsWith(prefix))
    }

    function WorkspaceNotesArtwork({ size = 36, className }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 36 36', fill: 'none', className, 'aria-hidden': true },
        h('path', {
          d: 'M9.5 5.5h11.5L27 11.5v19H9.5z',
          fill: 'currentColor',
          fillOpacity: 0.06,
          stroke: 'currentColor',
          strokeOpacity: 0.35,
          strokeWidth: 1.3,
          strokeLinejoin: 'round',
        }),
        h('path', { d: 'M21 5.5v6h6', stroke: 'currentColor', strokeOpacity: 0.35, strokeWidth: 1.3, strokeLinejoin: 'round' }),
        h('path', {
          d: 'M13 15.5h10M13 19.5h10M13 23.5h6',
          stroke: 'currentColor',
          strokeOpacity: 0.55,
          strokeWidth: 1.5,
          strokeLinecap: 'round',
        }),
        h('rect', { x: 21.5, y: 21.5, width: 9.5, height: 9.5, rx: 2.2, fill: '#b8432c' }),
        h('path', {
          d: 'M23.7 26.2l1.9 1.9 3.2-3.8',
          stroke: '#fff7ee',
          strokeWidth: 1.4,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      )
    }

    function useCurrentWorkspace(runtime, sessionId) {
      const read = useCallback(() => {
        let row
        try {
          row = sessionId ? runtime.sessions.list.getSnapshot().byId[sessionId] : undefined
        } catch {
          row = undefined
        }
        let items = []
        try {
          items = runtime.get('workspaces')?.list.getSnapshot().items ?? []
        } catch {
          items = []
        }
        const cwd = pathText(row?.cwd)
        const listed =
          items.find((item) => Array.isArray(item?.sessionIds) && item.sessionIds.includes(sessionId)) ??
          (cwd === '' ? undefined : items.find((item) => samePath(item?.path, cwd))) ??
          (cwd === '' ? undefined : items
            .filter((item) => pathInside(cwd, item?.path))
            .sort((left, right) => pathText(right?.path).length - pathText(left?.path).length)[0])
        if (listed) return { id: listed.workspaceId, path: pathText(listed.path), title: listed.title || baseName(listed.path) }
        if (cwd !== '') return { id: undefined, path: cwd, title: baseName(cwd) }
        return undefined
      }, [runtime, sessionId])
      const [workspace, setWorkspace] = useState(read)
      useEffect(() => {
        const update = () => setWorkspace((current) => {
          const next = read()
          if (current === undefined || next === undefined) return current === next ? current : next
          return current.id === next.id && current.path === next.path && current.title === next.title ? current : next
        })
        let offSessions = () => {}
        let offWorkspaces = () => {}
        try {
          offSessions = runtime.sessions.list.subscribe(update) ?? offSessions
        } catch {
          /* A missing session list only costs live workspace switches. */
        }
        try {
          const store = runtime.get('workspaces')
          offWorkspaces = store?.list?.subscribe?.(update) ?? offWorkspaces
        } catch {
          /* The session cwd remains a usable fallback. */
        }
        update()
        return () => {
          offSessions()
          offWorkspaces()
        }
      }, [runtime, read])
      return workspace
    }

    function useWorkspaceVault() {
      const [data, setData] = useState({ notes: [], folders: [], root: '', loading: true, error: '' })
      const [tick, setTick] = useState(0)
      const refresh = useCallback(() => setTick((value) => value + 1), [])
      useEffect(() => {
        let alive = true
        setData((current) => ({ ...current, loading: true, error: '' }))
        api('list')
          .then((result) => {
            if (!alive) return
            setData({
              notes: Array.isArray(result?.notes) ? result.notes : [],
              folders: Array.isArray(result?.folders) ? result.folders : [],
              root: typeof result?.root === 'string' ? result.root : '',
              loading: false,
              error: '',
            })
          })
          .catch((failure) => {
            if (!alive) return
            setData((current) => ({ ...current, loading: false, error: String(failure?.message ?? failure) }))
          })
        return () => {
          alive = false
        }
      }, [tick])
      useEffect(() => {
        const changed = () => refresh()
        const focused = () => refresh()
        window.addEventListener('dsh-note:changed', changed)
        window.addEventListener('focus', focused)
        return () => {
          window.removeEventListener('dsh-note:changed', changed)
          window.removeEventListener('focus', focused)
        }
      }, [refresh])
      return { ...data, refresh }
    }

    function WorkspaceNotesPane({ bridge, runtime, rightSessionId }) {
      const t = useT()
      const bridgeState = useBridge(bridge)
      const vault = useWorkspaceVault()
      const workspace = useCurrentWorkspace(runtime, rightSessionId)
      const [fontSize, setFontSize] = useState(currentFontSize)
      const [query, setQuery] = useState('')
      const [showAll, setShowAll] = useState(false)
      const [selectedId, setSelectedId] = useState(null)
      const [busy, setBusy] = useState(false)
      const [actionError, setActionError] = useState('')
      const listRef = useRef(null)
      const backRef = useRef(null)

      useEffect(() => {
        const onFontSize = (event) =>
          setFontSize(event?.detail === undefined ? currentFontSize() : clampFontSize(event.detail))
        window.addEventListener('dsh-note:font-size', onFontSize)
        return () => window.removeEventListener('dsh-note:font-size', onFontSize)
      }, [])

      useEffect(() => {
        setShowAll(false)
        setSelectedId(null)
        setQuery('')
        setActionError('')
      }, [workspace?.path])

      useEffect(() => {
        // A refresh in flight has not listed a note created moments ago; clearing
        // now would drop the selection the user just made.
        if (vault.loading) return
        if (selectedId && !vault.notes.some((note) => note.id === selectedId)) setSelectedId(null)
      }, [vault.notes, selectedId, vault.loading])

      // Opening a note replaces the visible list; land focus on the detail's
      // back control instead of leaving it on a row that is now hidden.
      useEffect(() => {
        if (selectedId) backRef.current?.focus({ preventScroll: true })
      }, [selectedId])

      const backToList = () => {
        const previousId = selectedId
        setSelectedId(null)
        window.requestAnimationFrame(() => {
          if (previousId === null) return
          const row = Array.from(listRef.current?.querySelectorAll('[data-note-id]') ?? [])
            .find((node) => node.dataset.noteId === previousId)
          row?.focus()
        })
      }

      const scope = useMemo(
        () => workspaceScopeOf(workspace, vault.folders, vault.root),
        [workspace, vault.folders, vault.root],
      )
      const scopedNotes = useMemo(
        () => (showAll ? vault.notes : notesInScope(vault.notes, scope)),
        [vault.notes, scope, showAll],
      )
      const needle = query.trim().toLowerCase()
      const visible = useMemo(() => {
        if (needle === '') return scopedNotes
        return scopedNotes.filter((note) => {
          const haystack = [note.title, note.excerpt, note.content, (note.tags ?? []).join(' ')]
            .join('\n')
            .toLowerCase()
          return haystack.includes(needle)
        })
      }, [scopedNotes, needle])
      // The header's "open" lands here instead of taking over the main panel, so a
      // saved note is one glance away and the chat keeps its place. Only the latest
      // request is honoured; a refresh of the vault list must not re-select.
      const asideSeen = useRef(0)
      useEffect(() => {
        const request = bridgeState.asideRequest
        if (!request || bridgeState.asideNote === null || asideSeen.current === request) return
        asideSeen.current = request
        setActionError('')
        setSelectedId(bridgeState.asideNote)
        if (scopedNotes.every((note) => note.id !== bridgeState.asideNote)) setShowAll(true)
      }, [bridgeState.asideRequest, bridgeState.asideNote, scopedNotes])

      const selected = selectedId ? vault.notes.find((note) => note.id === selectedId) : undefined
      const resolving = vault.loading && vault.root === ''
      const scoped = workspace !== undefined && !resolving && scope.mode === 'folder'
      const workspaceName = workspace?.title || baseName(workspace?.path) || t('right.workspace')
      const listScopeFolder = showAll || scope.mode !== 'folder' ? '' : scope.folder
      const scopeLabel = !workspace
        ? t('right.all')
        : resolving
          ? t('right.loading')
          : scope.mode === 'all'
            ? t('right.wholeVault')
            : showAll
              ? t('right.all')
              : t('right.workspace')

      const ensureFolder = async (folder) => {
        if (folder === '' || vault.folders.some((item) => samePath(item.path, folder))) return
        const parts = folder.split('/').filter(Boolean)
        let parent = ''
        for (const part of parts) {
          try {
            await api('createFolder', { name: part, parent })
          } catch {
            /* It may already exist; create below reports a genuine failure. */
          }
          parent = parent === '' ? part : parent + '/' + part
        }
      }

      const createNote = async () => {
        if (busy || vault.loading) return
        setBusy(true)
        setActionError('')
        const folder = scope.mode === 'folder' ? scope.folder : ''
        try {
          await ensureFolder(folder)
          const result = await api('create', { title: t('right.untitled'), folder })
          setBusy(false)
          vault.refresh()
          setSelectedId(result.note.id)
        } catch (failure) {
          setBusy(false)
          setActionError(t('right.createFailed') + ' · ' + String(failure?.message ?? failure))
        }
      }

      const emptyState = () => {
        if (vault.loading && vault.notes.length === 0) {
          return h('div', { className: 'dn-right-empty' }, h('p', { className: 'dn-right-empty-title' }, t('right.loading')))
        }
        if (vault.error !== '' && vault.notes.length === 0) {
          return h(
            'div',
            { className: 'dn-right-empty' },
            h('span', { className: 'dn-right-empty-mark', 'aria-hidden': true }, '记'),
            h('p', { className: 'dn-right-empty-title' }, t('right.loadFailed')),
            h('p', { className: 'dn-right-empty-hint' }, vault.error),
            h('div', { className: 'dn-right-empty-actions' },
              h('button', { className: 'dn-right-action', type: 'button', onClick: vault.refresh },
                ICONS.refresh(14), t('right.refresh'))),
          )
        }
        if (needle !== '') {
          return h(
            'div',
            { className: 'dn-right-empty' },
            h('span', { className: 'dn-right-empty-mark', 'aria-hidden': true }, '记'),
            h('p', { className: 'dn-right-empty-title' }, t('right.noMatch')),
            h('p', { className: 'dn-right-empty-hint' }, t('right.noMatchHint')),
            h('div', { className: 'dn-right-empty-actions' },
              h('button', { className: 'dn-right-action', type: 'button', onClick: () => setQuery('') }, t('right.clearSearch'))),
          )
        }
        if (vault.notes.length === 0) {
          return h(
            'div',
            { className: 'dn-right-empty' },
            h('span', { className: 'dn-right-empty-mark', 'aria-hidden': true }, '记'),
            h('p', { className: 'dn-right-empty-title' }, t('right.emptyAll')),
            h('p', { className: 'dn-right-empty-hint' }, t('right.emptyAllHint')),
            h('div', { className: 'dn-right-empty-actions' },
              h('button', { className: 'dn-right-action primary', type: 'button', onClick: createNote, disabled: busy || vault.loading }, t('right.newNote'))),
          )
        }
        return h(
          'div',
          { className: 'dn-right-empty' },
          h('span', { className: 'dn-right-empty-mark', 'aria-hidden': true }, '记'),
          h('p', { className: 'dn-right-empty-title' }, t('right.empty')),
          h('p', { className: 'dn-right-empty-hint' }, t('right.emptyHint')),
          h('div', { className: 'dn-right-empty-actions' },
            scoped ? h('button', { className: 'dn-right-action', type: 'button', onClick: () => setShowAll(true) }, t('right.showAll')) : null,
            h('button', { className: 'dn-right-action primary', type: 'button', onClick: createNote, disabled: busy }, t('right.newNote'))),
        )
      }

      const list = h(
        'div',
        { className: 'dn-right-list', ref: listRef },
        visible.length === 0
          ? emptyState()
          : visible.map((note) => {
              const folderPath = relativeFolderOf(note.id, listScopeFolder)
              const tags = Array.isArray(note.tags) ? note.tags.slice(0, 2) : []
              const excerpt = plainInline(note.excerpt || note.content || '').slice(0, 160)
              return h(
                'button',
                {
                  key: note.id,
                  className: 'dn-right-note' + (note.id === selectedId ? ' on' : ''),
                  type: 'button',
                  title: note.title || note.id,
                  'data-note-id': note.id,
                  onClick: () => {
                    setSelectedId(note.id)
                    setActionError('')
                  },
                },
                h('span', { className: 'dn-right-note-top' },
                  h('span', { className: 'dn-right-note-title' }, highlightText(note.title || note.id, query)),
                  note.pinned
                    ? h('span', { className: 'dn-right-mark', title: t('page.pin') }, ICONS.pin(12))
                    : note.starred
                      ? h('span', { className: 'dn-right-mark', title: t('page.star') }, ICONS.starred(12))
                      : null),
                h('span', { className: 'dn-right-note-meta' },
                  folderPath !== '' ? h('span', { className: 'dn-right-folder', title: folderPath }, folderPath) : null,
                  formatDay(note.updated) !== '' ? h('span', { className: 'dn-right-date' }, formatDay(note.updated)) : null,
                  tags.map((tag) => h('span', { key: tag, className: 'dn-right-tag' }, '#' + tag))),
                h('span', { className: 'dn-right-note-excerpt' }, highlightText(excerpt, query)),
              )
            }),
      )

      let detail = null
      if (selected) {
        const folderPath = parentPathOf(selected.id)
        detail = h(
          'div',
          {
            className: 'dn-right-detail',
            onKeyDown: (event) => {
              if (event.key !== 'Escape') return
              event.preventDefault()
              event.stopPropagation()
              backToList()
            },
          },
            h(
              'div',
              { className: 'dn-right-detailhead' },
              h(Tip, { label: t('right.back') },
                h(
                  'button',
                  {
                    className: 'dn-right-icon dn-right-back',
                    type: 'button',
                    ref: backRef,
                    onClick: backToList,
                  },
                  ICONS.chevron(),
                ),
              ),
              h('span', { className: 'dn-right-detailtitle', title: selected.title }, selected.title || selected.id),
              h(Tip, { label: t('right.edit') },
                h(
                  'button',
                  {
                    className: 'dn-right-icon',
                    type: 'button',
                    onClick: () => bridge.openNote(selected.id, { edit: true }),
                  },
                  ICONS.edit(16),
                ),
              ),
              h(Tip, { label: t('right.openPanel') },
                h(
                  'button',
                  {
                    className: 'dn-right-icon',
                    type: 'button',
                    onClick: () => bridge.openNote(selected.id),
                  },
                  ICONS.open(16),
                ),
              ),
            ),
            h(
              'div',
              { className: 'dn-right-detailmeta' },
              folderPath !== '' ? h('span', { className: 'dn-right-folder', title: folderPath }, folderPath) : null,
              formatDay(selected.updated) !== '' ? h('span', null, t('right.updated')(formatDay(selected.updated))) : null,
              (Array.isArray(selected.tags) ? selected.tags : []).map((tag) => h('span', { key: tag, className: 'dn-right-tag' }, '#' + tag)),
            ),
            h(
              'div',
              { className: 'dn-right-scroll' },
              h('div', {
                className: 'dn-preview dn-right-preview',
                'data-note-id': selected.id,
                dangerouslySetInnerHTML: { __html: renderPreview(selected.content) },
              }),
            ),
        )
      }

      return h(
        'div',
        { className: 'dn-right', style: { '--dn-fs': fontSize + 'px' } },
        h(
          'div',
          { className: 'dn-right-listview', hidden: selected !== undefined },
          h(
            'div',
            { className: 'dn-right-head' },
            h(
              'div',
              { className: 'dn-right-brand' },
              h('span', { className: 'dn-seal-mark', 'aria-hidden': true }, '记'),
              h(
                'span',
                { className: 'dn-right-title', title: workspace?.path || undefined },
                workspace ? workspaceName : t('right.title'),
              ),
              h(Tip, { label: t('right.newNote') },
                h(
                  'button',
                  {
                    className: 'dn-right-icon',
                    type: 'button',
                    disabled: busy || vault.loading,
                    onClick: createNote,
                  },
                  ICONS.plus(),
                ),
              ),
              h(Tip, { label: t('right.refresh') },
                h(
                  'button',
                  {
                    className: 'dn-right-icon' + (vault.loading ? ' is-busy' : ''),
                    type: 'button',
                    disabled: vault.loading,
                    onClick: vault.refresh,
                  },
                  ICONS.refresh(),
                ),
              ),
            ),
            h(
              'div',
              { className: 'dn-right-meta' },
              h(
                'span',
                { title: workspace ? (showAll ? workspace.path : scope.folder || workspace.path) : undefined },
                workspace ? scopeLabel : t('right.all'),
              ),
              h('span', { className: 'dn-right-dot', 'aria-hidden': true }, '·'),
              h('span', null, t('right.count')(visible.length)),
            ),
            !workspace && !vault.loading ? h('p', { className: 'dn-right-hint' }, t('right.noWorkspace')) : null,
            scoped
              ? h(
                  'div',
                  { className: 'dn-right-chips' },
                  h(
                    'button',
                    {
                      className: 'dn-right-chip' + (showAll ? '' : ' on'),
                      type: 'button',
                      'aria-pressed': !showAll,
                      title: showAll ? t('right.showScoped') : t('right.folder')(scope.folder || t('right.workspace')),
                      onClick: () => setShowAll(false),
                    },
                    t('right.workspace'),
                  ),
                  h(
                    'button',
                    {
                      className: 'dn-right-chip' + (showAll ? ' on' : ''),
                      type: 'button',
                      'aria-pressed': showAll,
                      title: t('right.showAll'),
                      onClick: () => setShowAll(true),
                    },
                    t('right.all'),
                  ),
                )
              : null,
            h('input', {
              className: 'dn-right-search',
              value: query,
              placeholder: t('right.search'),
              'aria-label': t('right.search'),
              autoComplete: 'off',
              spellCheck: false,
              onChange: (event) => setQuery(event.target.value),
            }),
            actionError !== '' ? h('p', { className: 'dn-right-error', role: 'alert' }, actionError) : null,
            vault.error !== '' && vault.notes.length > 0
              ? h('p', { className: 'dn-right-error', role: 'status' }, t('right.loadFailed') + ' · ' + vault.error)
              : null,
          ),
          list,
        ),
        detail,
      )
    }

    // ------------------------------------------------------------ translation
    let translate = (key, ...rest) => (typeof key === 'string' ? key : '')

    function useT() {
      return translate
    }

    /** Register panels, the session action, and the stylesheet. */
    function apply(ctx, options = {}) {
      const unified = options && options.unified
      let rightSidebar = null
      const bridge = createIntegrationBridge(ctx, () => rightSidebar)
      liveBridge = bridge
      ctx.effect(() => () => bridge.dispose(), 'dsh-note: integration lifetime')
      ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'dsh-note: dictionaries')

      const bound = ctx.locale.bind(NS)
      translate = bound

      ctx.effect(() => {
        return () => {
          translate = (key) => key
        }
      }, 'dsh-note: translate')

      ctx.effect(() => {
        const style = document.createElement('style')
        style.dataset.plugin = 'dsh-note'
        style.textContent = CSS
        document.head.appendChild(style)
        return () => style.remove()
      }, 'dsh-note: styles')

      if (!unified) {
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            {
              name: 'sidebar.panellist',
              id: 'dsh-note',
              order: 15,
              label: () => translate('panel.label'),
              locale: NS,
            },
            PanelIcon,
          ),
        )

        ctx.slots.inject('main', () =>
          ctx.slots.register({ name: 'main', key: 'dsh-note', locale: NS }, (props) => h(NotesPage, { ...props, bridge })),
        )
      }

      // The right sidebar is optional in a stripped-down Harness build. Wait for
      // its tab service instead of making it a hard dependency of the panel.
      ctx.inject(['sidebarRightTabs', 'sidebarRight'], (rightCtx) => {
        rightSidebar = rightCtx.sidebarRight
        rightCtx.effect(() => () => { if (rightSidebar === rightCtx.sidebarRight) rightSidebar = null })
        rightCtx.effect(() => rightCtx.sidebarRightTabs.register({
          id: RIGHT_TAB_ID,
          kind: RIGHT_TAB_KIND,
          title: () => translate('right.title'),
          guide: [{
            id: 'workspace',
            order: 55,
            title: () => translate('right.title'),
            description: () => translate('right.guide'),
            icon: WorkspaceNotesArtwork,
          }],
        }), 'dsh-note: workspace tab type')
        rightCtx.slots.inject('sidebar.right.pane.tab', () => rightCtx.slots.register({
          name: 'sidebar.right.pane.tab',
          key: RIGHT_TAB_ID,
          locale: NS,
          inject: (sessionId) => ({ bridge, runtime: ctx, rightSessionId: sessionId }),
        }, (props) => h(WorkspaceNotesPane, { ...props })))
      })

      ctx.slots.inject('conversation.session.header.actions', () =>
        ctx.slots.register(
          {
            name: 'conversation.session.header.actions',
            id: 'dsh-note-deposit',
            order: 30,
            locale: NS,
          },
          (props) => h(DepositAction, { ...props, bridge }),
        ),
      )

      if (!unified) {
        ctx.slots.inject('settings.section', () =>
          ctx.slots.register(
            {
              name: 'settings.section',
              id: 'dsh-note',
              order: 310,
              label: () => translate('settings.label'),
              locale: NS,
            },
            (props) =>
              h(SettingsPanel, {
                ...props,
                onOpen: () => {
                  if (typeof openMemoryHubPanel === 'function') openMemoryHubPanel(ctx, 'notes')
                  else ctx.layout.selectPanel('dsh-note')
                },
              }),
          ),
        )
      }
      ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
        name: 'conversation.session.header.actions', id: 'dsh-note-links', order: 31, locale: NS,
      }, (props) => h(RelatedNotesAction, { ...props, bridge })))
      ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
        name: 'conversation.input.left', id: 'dsh-note-insert', order: 40, locale: NS,
      }, (props) => h(ComposerInsert, { ...props, bridge })))
      ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
        name: 'conversation.chat.assistant-actions', id: 'dsh-note-save-answer', order: 25, locale: NS,
      }, (props) => h(AnswerSaveAction, { ...props, bridge })))
      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay', id: 'dsh-note-integration', order: 30, locale: NS,
      }, () => h(IntegrationOverlay, { bridge })))
      ctx.effect(() => ctx.uiConversation.userText.register({
        id: 'dsh-note', order: 15,
        match(text, from) {
          const pattern = /\[笔记：([^\]\n]*)\]\(dsh-note:([^\s)]+)\)/g
          pattern.lastIndex = from
          for (let match; (match = pattern.exec(text));) {
            try {
              return { id: 'dsh-note', start: match.index, end: pattern.lastIndex,
                data: { label: '笔记：' + match[1], noteId: decodeURIComponent(match[2]) } }
            } catch { /* Malformed URI text stays visible as ordinary text. */ }
          }
          return undefined
        },
      }), 'dsh-note: user-text references')
      ctx.slots.inject('conversation.user.text.node', () => ctx.slots.register({
        name: 'conversation.user.text.node', key: 'dsh-note', locale: NS,
      }, (props) => h(NoteReference, { ...props, bridge })))
    }

    function PanelIcon(props) {
      const size = typeof props?.size === 'number' ? props.size : 18
      return h(
        'span',
        { style: { display: 'inline-flex', color: props?.active ? 'var(--dsw-alias-brand-primary)' : 'currentColor' } },
        ICONS.note(size),
      )
    }

      return { inject: ['slots', 'locale', 'sessions', 'uiSession', 'layout', 'uiWorkspace', 'uiConversation', 'conversation'], apply, NotesPage, SettingsPanel, getBridge: () => liveBridge }
    }

    const memories = mountAutoMemory(require)
    const notes = mountNotes(require)
    const mergedInject = [...new Set([...memories.inject, ...notes.inject])]

    const React = require('react')
    const createEl = React.createElement

    const HUB_NS = 'memoryHub'
    const HUB_PANEL_ID = 'memory-hub'
    const HUB_TABS = [
      ['memory', 'tabMemory'],
      ['notes', 'tabNotes'],
      ['sessions', 'tabSessions'],
      ['handoff', 'tabHandoff'],
      ['settings', 'tabSettings'],
      ['about', 'tabAbout'],
    ]

    const HUB_ZH = {
      panel: '记忆中枢',
      title: '记忆中枢',
      tabMemory: '记忆',
      tabNotes: '笔记',
      tabSessions: '会话',
      tabHandoff: '交接',
      tabSettings: '设置',
      tabAbout: '关于与致谢',
      memorySettingsHint: '记忆自动带入大小、写入限制与自动整理的设置，在「记忆」页的「设置」标签里。',
      prefsTitle: '记忆中枢设置',
      prefsDesc: '这里只放没有独立栏目归属的通用设置；记忆、笔记、会话、交接与数据保险库的设置已放到各自栏目中。',
      prefsMaxBytes: '每轮自动带入记忆的大小上限（字节）',
      prefsEnableUserScope: '启用跨工作区共享的用户记忆',
      prefsMinImportance: '自动带入记忆的最低重要度（0–10）',
      prefsStaleAfterDays: '记忆多少天未更新后不再自动带入（0 = 关闭）',
      prefsAutoSummarize: '允许手动整理记忆（默认关；不再自动触发，只在明确要求整理时运行）',
      prefsAutoSummarizeMaxMemories: '每次手动整理最多新增几条记忆',
      prefsAutoSummarizeMaxTokens: '手动整理时单次模型输出上限（token）',
      prefsImportSources: '从哪些目录导入外部记忆',
      prefsBodyChars: '记忆正文上限（字符）',
      prefsDescriptionChars: '记忆描述上限（字符）',
      prefsTitleChars: '记忆标题上限（字符）',
      prefsKeywordCount: '每条记忆最多几个关键词',
      prefsKeywordChars: '单个关键词最长（字符）',
      prefsSnapshotLimit: '单条记忆被改写前的旧版本保留份数（0 = 不保留）',
      prefsCleanupDays: '闲置会话清理：超过多少天没活动就算闲置',
      prefsSessionListLimit: '会话列表每页默认显示条数',
      prefsRecallReportLimit: '自检报告最多列出多少条',
      prefsRecallEnabled: '自动检查记忆遗漏的总开关（上下文压缩或自动交接前自动检查；关闭后只剩手动 recall_check）',
      prefsRecallOnTurnEnd: '每轮回答结束后也自动检查记忆遗漏（默认关；开启后每轮都跑）',
      prefsRecallInjectReminder: '检查发现遗漏时在下一轮提醒我',
      prefsRecallDedupe: '同一会话内已提醒过的内容不重复提醒',
      prefsSave: '保存设置',
      prefsSaved: '设置已保存，立即生效。',
      prefsSaveFailed: '保存设置失败',
      prefsLoadFailed: '读取设置失败',
      prefsLoading: '正在读取设置…',
      prefsReset: '恢复默认',
      prefsNoChanges: '没有改动，无需保存。',
      prefsSourceOverride: '已覆盖',
      prefsSourceProfile: '来自 profile',
      prefsSourceDefault: '内置默认',
      prefsResetField: '恢复默认',
      prefsHandoffEnabled: '启用自动交接（达到阈值时提醒模型写交接单并换新会话）',
      prefsHandoffRatio: '上下文用到多少比例时触发（0.01–1；0.5 = 50%）',
      prefsHandoffTokens: '上下文达到多少 token 时触发（0 = 只用比例阈值）',
      prefsHandoffCooldown: '同一会话两次交接提醒的最小间隔（毫秒；600000 = 10 分钟）',
      statusTitle: '运行状态（诊断）',
      statusIntro: '只读诊断：模块是否真的挂载、当前设置来自哪里、最近一次交接/自检/整理活动。',
      statusRefresh: '刷新状态',
      statusLoading: '正在读取运行状态…',
      statusLoadFailed: '读取运行状态失败',
      statusVersion: '版本',
      statusModules: '已挂载模块',
      statusSettings: '设置来源',
      statusSettingsValue: '覆盖 {o} · profile {p} · 内置 {d}（共 {total} 项）',
      statusHandoff: '交接',
      statusExtraLlm: '交接前额外 LLM 调用：{n}',
      statusRecall: '自检',
      statusRecallValue: '自动自检 {enabled} · 每轮 {turnEnd} · 交接前 {beforeHandoff}',
      statusMaintenance: '记忆整理',
      statusMaintenanceValue: '{mode} · 手动整理开关 {enabled} · 单次上限 {maxMemories} 条 / {maxTokens} token',
      statusMaintenanceOn: '已开启',
      statusMaintenanceOff: '未开启',
      statusManualOnly: '仅手动（memory_consolidate）',
      statusLastHandoff: '最近交接提醒',
      statusLastRecall: '最近自检',
      statusLastConsolidation: '最近整理',
      statusNone: '暂无记录',
      statusLastRecallValue: '{time} · {reason} · 遗漏 {missing} 条 / 新候选 {fresh} 条 · 已提醒 {injected}',
      statusLastConsolidationValue: '{time} · {trigger} · {outcome} · 候选 {candidates} 条 / 写入 {written} 条',
      statusYes: '是',
      statusNo: '否',
      prefsMemoryIntro: '以下设置属于「记忆」栏目：自动带入的记忆大小、写入上限、手动整理与旧版本保留。每个字段标出当前来源；「已覆盖」的字段可单独恢复默认。',
      prefsSessionsTitle: '会话设置',
      prefsSessionsIntro: '以下设置属于「会话」栏目：闲置多久算闲置的判定天数，以及会话列表每页条数。',
      prefsVaultSettings: '备份设置',
      prefsVaultIntro: '以下设置属于「数据保险库」：自动备份开关与三档保留。「份数」是最新快照的保底数量，不是总数上限；小时档/每日档不是备份间隔——它们是回看范围：在最近 N 小时内，每个小时从已有快照里挑最新的一份留下（不额外产生快照），每日档同理。总份数可能高于保底份数。',
      prefsBackupEnabled: '自动备份与自动恢复（数据保险库）',
      prefsBackupKeep: '最近快照最少保留份数（保底）',
      prefsBackupHourlyHours: '每小时留 1 份：回看最近多少小时（0 = 关闭）',
      prefsBackupDailyDays: '每天留 1 份：回看最近多少天（0 = 关闭）',
      prefsBackupIntervalMinutes: '定时备份检查间隔（分钟；与保留范围无关）',
      vaultTitle: '数据保险库（备份与恢复）',
      vaultDesc: '默认把记忆、笔记与用户全局 AGENTS.md 打包成带 SHA-256 校验的快照（配置 backup.full=true 才把会话、附件、配置等系统内容一并打包；缓存与明文凭据始终排除），存到当前用户的数据目录（不在 DSH 安装目录与 $DSH_HOME 内）：Windows 为 %LOCALAPPDATA%\\dsh-memory-hub\\vault，macOS 为 ~/Library/Application Support/dsh-memory-hub/vault，Linux 为 $XDG_DATA_HOME/dsh-memory-hub/vault。可在下方「存储位置」改用别的目录（例如另一块盘）。DSH 或插件更新后若发现记忆数据消失，会自动从最新快照恢复。手动「恢复」只恢复记忆、笔记和全局指令，不会动会话、设置等系统内容；完整系统恢复需显式 scope=all。',
      vaultDir: '保险库目录',
      vaultDirSource: '目录来源',
      vaultDirSourceConfig: 'profile 配置',
      vaultDirSourceEnv: '环境变量 DSH_MEMORY_HUB_VAULT_DIR',
      vaultDirSourceDefault: '默认（用户数据目录）',
      vaultDirWritable: '可写状态',
      vaultDirWritableOk: '可写',
      vaultDirWritableNo: '不可写',
      vaultDirWritableUnknown: '未检测',
      vaultLastError: '最近错误',
      vaultDirEditTitle: '存储位置',
      vaultDirEditPlaceholder: '绝对路径，留空使用默认目录；如 D:\\dsh-memory-hub-backup',
      vaultDirEditHint: '保存后写入 profile 配置并自动重载插件；原位置的旧快照不会自动搬走。目标目录须可写，且不能位于记忆库、笔记库或 DSH_HOME 内。',
      vaultDirSave: '保存位置',
      vaultDirSaved: '已保存，插件正在重载，稍后刷新显示新位置',
      vaultSnapshots: '快照数',
      vaultLatest: '最近备份',
      vaultLatestNone: '还没有备份。',
      vaultLatestLine: '{time} · {reason} · {files} 个文件 · {size}',
      vaultLastRestored: '上次自动恢复：{time}',
      vaultSnapshotNow: '立即备份',
      vaultVerify: '校验最新备份',
      vaultRestore: '恢复记忆、笔记与指令…',
      vaultRestoreConfirm: '再点一次确认恢复记忆/笔记/指令（会先给当前状态拍一份快照；不会动会话、设置等系统内容）',
      vaultRestoring: '正在恢复…',
      vaultRestored: '已从快照恢复 {n} 个文件。',
      vaultSnapshotDone: '备份已创建。',
      vaultSnapshotUpToDate: '内容与最近一份快照相同，无需重复备份。',
      vaultVerifyOk: '校验通过：{n} 个文件哈希一致。',
      vaultVerifyFailed: '校验失败：{n} 个文件不一致或缺失。',
      vaultActionFailed: '操作失败',
      vaultLoading: '正在读取保险库状态…',
      vaultLoadFailed: '读取保险库状态失败',
      settingsNotesTitle: '笔记设置',
      goMemorySettings: '前往记忆页设置',
      notesUnavailable: '笔记模块尚未就绪。',
      sessionsTitle: '会话历史检索',
      sessionsDesc: '检索当前工作区里过去会话说过、做过的东西（基于宿主 sessionQuery 的全文索引）。输入关键词搜索；不输关键词时列出最近的会话。点击会话查看匹配事件或最近内容，点击事件查看完整内容与前后文。',
      sessionsScopeLabel: '检索范围',
      sessionsScopeCwd: '当前工作区',
      sessionsScopeAll: '全部工作区',
      sessionsPlaceholder: '输入关键词，检索过去会话…',
      sessionsSearch: '搜索会话',
      sessionsLoading: '检索中…',
      sessionsLive: '在线',
      sessionsUntitled: '（无标题）',
      instructionsSaving: '正在保存…',
      sessionsEmpty: '没有匹配的历史会话。',
      sessionsNoRecent: '当前工作区还没有历史会话。',
      sessionsEventsTitle: '匹配事件',
      sessionsRecentTitle: '最近内容',
      sessionsEventsEmpty: '该会话没有可显示的事件。',
      sessionsDetailLabel: '事件内容',
      sessionsError: '检索失败',
      sessionsEventsFailed: '读取会话内容失败',
      sessionsEventsLoading: '正在读取事件…',
      sessionsAttach: '归入当前工作区',
      sessionsAttachBusy: '正在归入…',
      sessionsAttached: '已归入当前工作区。',
      sessionsAttachedTo: '已归入工作区「{name}」，刷新侧栏后可见分组变化。',
      sessionsAttachFailed: '归入工作区失败',
      sessionsAttachNoCwd: '当前上下文没有工作目录，无法归入工作区。',
      cleanupTitle: '闲置会话清理',
      cleanupDesc: '列出未收藏、且超过「会话设置」里设定天数没有对话活动、也没有被查看/检索的会话。从侧栏打开一个会话、或在这里检索/查看它，都算「查看」。清理前需要你勾选并确认；删除不可恢复，会释放会话文件与投影缓存占用的磁盘空间。',
      cleanupScan: '扫描闲置会话',
      cleanupScanning: '正在扫描…',
      cleanupEmpty: '没有符合条件的闲置会话。',
      cleanupLastActive: '最后活动',
      cleanupLastViewed: '最后查看',
      cleanupNever: '从未记录',
      cleanupSelected: '已选 {n} 个会话',
      cleanupDelete: '删除选中会话…',
      cleanupConfirmDelete: '再次点击确认删除（不可恢复）',
      cleanupConfirmAgain: '再点一次删除按钮确认；删除不可恢复。',
      cleanupBusy: '正在删除…',
      cleanupDone: '已清理 {n} 个会话。',
      cleanupNoneSelected: '请先勾选要删除的会话。',
      cleanupError: '清理失败',
      cleanupHint: '如长期不用，可在「会话管理」里取消收藏自动保留；这里只做筛选与确认，不替你做决定。',
      instructionsTitle: '会话指令记忆（AGENTS.md）',
      instructionsDesc: '维护 dsh-agent-instructions 会加载的指令文件：用户全局 ~/.dsh/AGENTS.md、共享根 ~/.agents/AGENTS.md，以及当前工作区从项目根到本目录的 AGENTS.md / CLAUDE.md 与本地叠加层。保存会原子写回磁盘；每条链（用户全局 / 项目）各有 64 KiB 预算，超出时较宽泛的文件先被省略，单文件超过 1 MiB 会被加载器跳过。同组内容重复的文件只保留最早一个。保存后新会话保证生效；已开启的会话会在下一次文件操作后自动同步。',
      instructionsLoading: '正在读取指令文件…',
      instructionsSelectLabel: '选择要编辑的指令文件',
      instructionsProjectLabel: '目标工作区（项目链按它计算）',
      instructionsProjectCurrent: '当前会话工作目录',
      instructionsMissing: '（未创建）',
      instructionsSave: '保存指令文件',
      instructionsRefresh: '重新读取',
      instructionsSaved: '指令文件已保存。',
      instructionsSaveFailed: '保存指令文件失败',
      instructionsLoadFailed: '读取指令文件失败',
      instructionsEmpty: '没有可编辑的指令文件。',
      instructionsNoCwd: '当前上下文没有工作目录，无法列出项目指令文件。',
      instructionsBytes: '字节',
      instructionsBudget: '预算：用户全局链 {global} 字节、项目链 {project} 字节（每条链上限 {budget} 字节；超预算时较宽泛的文件先被省略）',
      instructionsTooLarge: '（超过 1 MiB，加载器会跳过）',
      instructionsTooLargeNote: '该文件超过 1 MiB，加载器会直接跳过它，编辑器也不允许修改。',
      instructionsDedup: '（与前面同组文件内容重复，加载器只取前者）',
      instructionsDedupNote: '与前面的同组文件内容重复（trim 后 SHA-1 相同），加载器只保留前者：',
      instructionsConflict: '文件已被外部修改（mtime 不一致），本次未写入。可以重新加载，或确认覆盖。',
      instructionsConflictReload: '重新加载',
      instructionsConflictOverwrite: '覆盖保存',
      handoffTitle: '自动会话交接',
      handoffDesc: '上下文压力到达阈值时，提醒当前会话写交接单并切换到新会话。比例阈值或 Token 阈值任一达到即触发；Token 阈值设为 0 表示只用比例阈值（不是关闭自动交接）。',
      handoffEnabled: '启用自动交接',
      handoffRatio: '上下文用到多少比例时触发（%）',
      handoffTokens: '上下文达到多少 token 时触发（0 = 关闭此项）',
      handoffCooldown: '两次触发之间至少间隔（秒）',
      handoffSave: '保存交接设置',
      handoffReset: '恢复配置默认值',
      handoffSaved: '交接设置已保存，立即生效。',
      handoffSaveFailed: '保存交接设置失败',
      handoffLoadFailed: '读取交接设置失败',
      handoffLoading: '正在读取交接设置…',
      handoffCurrent: '当前交接单',
      handoffNoCurrent: '当前工作区还没有交接单（projects/session-handoff/current.md 不存在）。',
      handoffDocsFailed: '读取交接单失败。',
      handoffHistory: '历史交接单',
      handoffNoHistory: '暂无历史交接单。',
      aboutTitle: '关于与第三方致谢',
      aboutIntro: '本插件包（dsh-memory-hub-local，中文名「记忆中枢」）整合并改写了以下第三方开源作品，并在指令编辑器设计上参考了 dsh-agent-instructions-editor，在此明确致谢并保留其版权与许可声明：',
      aboutMemoryTitle: '持久记忆：dsh-auto-memory 1.13.0（作者 AskTheWay）',
      aboutMemoryBody: 'MIT 许可。本插件复用并整合了它的记忆后端、memory_* 工具、/api/auto-memory 路由与记忆界面。项目地址：',
      aboutNotesTitle: '本地笔记：@sivancola/dsh-note 0.2.0（作者 Sivan / SivanCola）',
      aboutNotesBody: 'MIT 许可。本插件复用并整合了它的笔记后端、note_* 工具、/api/dsh-note 路由、笔记界面与右侧栏/会话集成。项目地址：',
      aboutInstructionsTitle: '指令编辑器设计参考：dsh-agent-instructions-editor 0.2.6（作者 MaRi23333）',
      aboutInstructionsBody: 'Apache-2.0 AND MIT 许可。本插件的 AGENTS.md 指令编辑器参照其设计实现了与 dsh-agent-instructions 加载器一致的预算显示、同组去重、项目根发现、保存乐观锁与原子写加固；记为独立实现，未复制其代码。项目地址：',
      aboutLocalTitle: '本地新增内容',
      aboutLocalBody: '记忆自检（recall_check）、自动会话交接（handoff_now 与阈值触发）、会话历史检索（session_history_*，基于宿主 sessionQuery）、压缩时点与自动交接前自检提醒、AGENTS.md 指令文件编辑以及本插件的统一界面外壳为本地新增，不来自上述第三方包。',
      aboutLicense: '完整版权与许可文本随包附带于 THIRD-PARTY-NOTICES.md 与 LICENSE。',
    }

    const HUB_EN = {
      panel: 'Memory Hub',
      title: 'Memory Hub',
      tabMemory: 'Memory',
      tabNotes: 'Notes',
      tabSessions: 'Sessions',
      tabHandoff: 'Handoff',
      tabSettings: 'Settings',
      tabAbout: 'About & Credits',
      memorySettingsHint: 'Auto-include size, write limits and auto-organize settings live in the Settings tab of the Memory page.',
      prefsTitle: 'Memory Hub settings',
      prefsDesc: 'Only general settings without a home tab live here. Memory, notes, sessions, handoff and the data vault each keep their settings in their own tab.',
      prefsMaxBytes: 'Max size of memory auto-included each turn (bytes)',
      prefsEnableUserScope: 'Enable user memories shared across workspaces',
      prefsMinImportance: 'Minimum importance for auto-included memories (0–10)',
      prefsStaleAfterDays: 'Stop auto-including a memory after this many days without updates (0 = off)',
      prefsAutoSummarize: 'Allow manual memory consolidation (off by default; no automatic runs, only when explicitly requested)',
      prefsAutoSummarizeMaxMemories: 'Max new memories per manual consolidate run',
      prefsAutoSummarizeMaxTokens: 'Model output limit per manual consolidate run (tokens)',
      prefsImportSources: 'Directories to import external memories from',
      prefsBodyChars: 'Memory body limit (characters)',
      prefsDescriptionChars: 'Memory description limit (characters)',
      prefsTitleChars: 'Memory title limit (characters)',
      prefsKeywordCount: 'Max keywords per memory',
      prefsKeywordChars: 'Max keyword length (characters)',
      prefsSnapshotLimit: 'Keep old versions before a memory is rewritten (0 = off)',
      prefsCleanupDays: 'Idle cleanup: days without activity to count as idle',
      prefsSessionListLimit: 'Rows per session list page (default)',
      prefsRecallReportLimit: 'Max items listed in a recall report',
      prefsRecallEnabled: 'Master switch for automatic recall checks (runs on context compaction or before automatic handoff; off leaves only manual recall_check)',
      prefsRecallOnTurnEnd: 'Also run the recall check after every turn (off by default; each turn when on)',
      prefsRecallInjectReminder: 'Remind me in the next turn when gaps are found',
      prefsRecallDedupe: 'Within a session, never repeat a reminder already shown',
      prefsSave: 'Save settings',
      prefsSaved: 'Settings saved and applied.',
      prefsSaveFailed: 'Failed to save settings',
      prefsLoadFailed: 'Failed to load settings',
      prefsLoading: 'Loading settings…',
      prefsReset: 'Reset to defaults',
      prefsNoChanges: 'Nothing changed; nothing to save.',
      prefsSourceOverride: 'Overridden',
      prefsSourceProfile: 'From profile',
      prefsSourceDefault: 'Built-in default',
      prefsResetField: 'Reset to default',
      prefsHandoffEnabled: 'Enable automatic handoff (remind the model to write a handoff and switch sessions at the threshold)',
      prefsHandoffRatio: 'Trigger when this share of context is used (0.01–1; 0.5 = 50%)',
      prefsHandoffTokens: 'Trigger at this many tokens (0 = ratio only)',
      prefsHandoffCooldown: 'Minimum wait between handoff reminders in one session (ms; 600000 = 10 minutes)',
      statusTitle: 'Runtime status (diagnostics)',
      statusIntro: 'Read-only diagnostics: whether modules are really mounted, where settings come from, and the latest handoff / recall / consolidation activity.',
      statusRefresh: 'Refresh status',
      statusLoading: 'Loading runtime status…',
      statusLoadFailed: 'Could not load runtime status',
      statusVersion: 'Version',
      statusModules: 'Mounted modules',
      statusSettings: 'Setting sources',
      statusSettingsValue: 'override {o} · profile {p} · default {d} ({total} total)',
      statusHandoff: 'Handoff',
      statusExtraLlm: 'Extra LLM calls before handoff: {n}',
      statusRecall: 'Recall',
      statusRecallValue: 'auto recall {enabled} · every turn {turnEnd} · before handoff {beforeHandoff}',
      statusMaintenance: 'Memory consolidation',
      statusMaintenanceValue: '{mode} · manual switch {enabled} · per-run limits {maxMemories} items / {maxTokens} tokens',
      statusMaintenanceOn: 'on',
      statusMaintenanceOff: 'off',
      statusManualOnly: 'manual only (memory_consolidate)',
      statusLastHandoff: 'Latest handoff reminder',
      statusLastRecall: 'Latest recall check',
      statusLastConsolidation: 'Latest consolidation',
      statusNone: 'No activity recorded',
      statusLastRecallValue: '{time} · {reason} · missing {missing} / fresh {fresh} · injected {injected}',
      statusLastConsolidationValue: '{time} · {trigger} · {outcome} · candidates {candidates} / written {written}',
      statusYes: 'yes',
      statusNo: 'no',
      prefsMemoryIntro: 'These settings belong to Memory: how much memory is auto-included, write limits, manual consolidation and old-version retention. Every field shows its current source; an overridden field can be reset on its own.',
      prefsSessionsTitle: 'Session settings',
      prefsSessionsIntro: 'These settings belong to Sessions: how many days without activity count as idle, and rows per session list.',
      prefsVaultSettings: 'Backup settings',
      prefsVaultIntro: 'Backup switch and three retention layers. The snapshot minimum covers the newest snapshots (not a total cap). The hourly/daily settings are LOOK-BACK WINDOWS, not backup intervals and not snapshot-creation frequency: within the last N hours/days, keep the newest existing snapshot of each hour/day. The total may exceed the minimum.',
      prefsBackupEnabled: 'Automatic backup & auto-restore (data vault)',
      prefsBackupKeep: 'Minimum recent snapshots to keep',
      prefsBackupHourlyHours: 'Keep 1 per hour: look back (hours; 0 = off)',
      prefsBackupDailyDays: 'Keep 1 per day: look back (days; 0 = off)',
      prefsBackupIntervalMinutes: 'Scheduled backup check interval (minutes; unrelated to look-back)',
      vaultTitle: 'Data vault (backup & restore)',
      vaultDesc: 'By default snapshots memories, notes and the user-global AGENTS.md with SHA-256 checks (set backup.full=true to include sessions, attachments, configs and other system state; caches and plaintext credentials are always excluded) into a per-user data directory outside the DSH install directory and $DSH_HOME: %LOCALAPPDATA%\\dsh-memory-hub\\vault on Windows, ~/Library/Application Support/dsh-memory-hub/vault on macOS, $XDG_DATA_HOME/dsh-memory-hub/vault on Linux. Use the storage location field below to keep it elsewhere, e.g. on another drive. If memory data disappears after a DSH or plugin update, the latest snapshot is restored automatically on startup. The manual Restore only restores memories, notes and global instructions; sessions, settings and other system data are left untouched (full restore requires explicit scope=all).',
      vaultDir: 'Vault directory',
      vaultDirSource: 'Directory source',
      vaultDirSourceConfig: 'profile config',
      vaultDirSourceEnv: 'environment variable DSH_MEMORY_HUB_VAULT_DIR',
      vaultDirSourceDefault: 'default (per-user data directory)',
      vaultDirWritable: 'Writable',
      vaultDirWritableOk: 'yes',
      vaultDirWritableNo: 'no',
      vaultDirWritableUnknown: 'not checked',
      vaultLastError: 'Last error',
      vaultDirEditTitle: 'Storage location',
      vaultDirEditPlaceholder: 'Absolute path; leave empty for the default, e.g. D:\\dsh-memory-hub-backup',
      vaultDirEditHint: 'Saving writes the profile config and reloads the plugin; existing snapshots stay where they are. The target must be writable and must not be inside the memory dir, notes dir, or DSH_HOME.',
      vaultDirSave: 'Save location',
      vaultDirSaved: 'Saved. The plugin is reloading; the new location will appear here shortly.',
      vaultSnapshots: 'Snapshots',
      vaultLatest: 'Latest backup',
      vaultLatestNone: 'No backups yet.',
      vaultLatestLine: '{time} · {reason} · {files} files · {size}',
      vaultLastRestored: 'Last auto-restore: {time}',
      vaultSnapshotNow: 'Back up now',
      vaultVerify: 'Verify latest backup',
      vaultRestore: 'Restore memories, notes & instructions…',
      vaultRestoreConfirm: 'Click again to confirm restoring memories/notes/instructions (current state is snapshotted first; sessions, settings and other system data are not touched)',
      vaultRestoring: 'Restoring…',
      vaultRestored: 'Restored {n} files from the snapshot.',
      vaultSnapshotDone: 'Snapshot created.',
      vaultSnapshotUpToDate: 'Content matches the latest snapshot; nothing to back up.',
      vaultVerifyOk: 'Verification passed: {n} file hashes match.',
      vaultVerifyFailed: 'Verification failed: {n} files differ or are missing.',
      vaultActionFailed: 'Action failed',
      vaultLoading: 'Reading vault status…',
      vaultLoadFailed: 'Could not read vault status',
      settingsNotesTitle: 'Notes settings',
      goMemorySettings: 'Open Memory settings',
      notesUnavailable: 'The notes module is not ready yet.',
      sessionsTitle: 'Session history search',
      sessionsDesc: 'Search what past sessions in this workspace said and did, using the host sessionQuery full-text index. Enter keywords to search, or leave empty to list recent sessions. Click a session to see its matching events or recent content, then click an event to read its full text and neighbours.',
      sessionsScopeLabel: 'Search scope',
      sessionsScopeCwd: 'This workspace',
      sessionsScopeAll: 'All workspaces',
      sessionsPlaceholder: 'Search past sessions…',
      sessionsSearch: 'Search sessions',
      sessionsLoading: 'Searching…',
      sessionsLive: 'live',
      sessionsUntitled: '(untitled)',
      instructionsSaving: 'Saving…',
      sessionsEmpty: 'No matching sessions.',
      sessionsNoRecent: 'This workspace has no past sessions yet.',
      sessionsEventsTitle: 'Matching events',
      sessionsRecentTitle: 'Recent content',
      sessionsEventsEmpty: 'No events to show for this session.',
      sessionsDetailLabel: 'Event content',
      sessionsError: 'Search failed',
      sessionsEventsFailed: 'Failed to read session content',
      sessionsEventsLoading: 'Loading events…',
      sessionsAttach: 'Add to this workspace',
      sessionsAttachBusy: 'Adding…',
      sessionsAttached: 'Added to this workspace.',
      sessionsAttachedTo: 'Added to workspace "{name}"; refresh the sidebar to see the grouping.',
      sessionsAttachFailed: 'Could not add to the workspace',
      sessionsAttachNoCwd: 'There is no working directory in this context, so it cannot be added to a workspace.',
      cleanupTitle: 'Dormant session cleanup',
      cleanupDesc: 'Lists sessions that are not favorited and have had neither conversation activity nor viewing/search for longer than the number of days set in Session settings. Opening a session from the sidebar, or searching/viewing it here, counts as viewed. Tick the sessions and confirm; deletion is permanent and frees the session files and projection cache.',
      cleanupScan: 'Scan dormant sessions',
      cleanupScanning: 'Scanning…',
      cleanupEmpty: 'No dormant sessions match.',
      cleanupLastActive: 'Last active',
      cleanupLastViewed: 'Last viewed',
      cleanupNever: 'never recorded',
      cleanupSelected: '{n} session(s) selected',
      cleanupDelete: 'Delete selected…',
      cleanupConfirmDelete: 'Click again to confirm deletion (permanent)',
      cleanupConfirmAgain: 'Click the delete button again to confirm; deletion is permanent.',
      cleanupBusy: 'Deleting…',
      cleanupDone: 'Deleted {n} session(s).',
      cleanupNoneSelected: 'Tick at least one session first.',
      cleanupError: 'Cleanup failed',
      cleanupHint: 'Use session management to un-favorite a session you want to keep; this panel only lists candidates and asks for confirmation.',
      instructionsTitle: 'Session instructions (AGENTS.md)',
      instructionsDesc: 'Edit the instruction files loaded by dsh-agent-instructions: user-global ~/.dsh/AGENTS.md, shared ~/.agents/AGENTS.md, and the workspace chain from project root to this directory (AGENTS.md / CLAUDE.md and their local overlays). Saves are atomic. The default budget is 64 KiB per chain; excess content is truncated or omitted per DSH rules. New sessions pick up changes immediately; the current session needs a successful read of the file (or a new session) to refresh its instruction baseline.',
      instructionsLoading: 'Loading instruction files…',
      instructionsSelectLabel: 'Instruction file to edit',
      instructionsProjectLabel: 'Target workspace (the project chain is computed from it)',
      instructionsProjectCurrent: 'Current session working directory',
      instructionsMissing: ' (not created)',
      instructionsSave: 'Save instruction file',
      instructionsRefresh: 'Reload',
      instructionsSaved: 'Instruction file saved.',
      instructionsSaveFailed: 'Failed to save instruction file',
      instructionsLoadFailed: 'Failed to load instruction files',
      instructionsEmpty: 'No editable instruction files.',
      instructionsNoCwd: 'No working directory in this context, so project instruction files cannot be listed.',
      instructionsBytes: 'bytes',
      instructionsBudget: 'Budget: user-global chain {global} bytes, project chain {project} bytes (each chain capped at {budget} bytes; when over budget the broader files are omitted first)',
      instructionsTooLarge: ' (over 1 MiB, skipped by the loader)',
      instructionsTooLargeNote: 'This file is over 1 MiB; the loader skips it and the editor refuses to modify it.',
      instructionsDedup: ' (content duplicate within its group; the loader keeps only the earlier file)',
      instructionsDedupNote: 'Same trimmed content (SHA-1) as an earlier file in its group; the loader keeps only the earlier one:',
      instructionsConflict: 'The file was changed outside the editor (mtime mismatch), so nothing was written. Reload, or overwrite on purpose.',
      instructionsConflictReload: 'Reload',
      instructionsConflictOverwrite: 'Overwrite',
      handoffTitle: 'Automatic session handoff',
      handoffDesc: 'When context pressure reaches a threshold, the current session is asked to write a handoff note and switch to a new session. Triggering happens when either the ratio threshold or the token threshold is reached; a token threshold of 0 means the ratio threshold alone applies (it does not disable auto-handoff).',
      handoffEnabled: 'Enable automatic handoff',
      handoffRatio: 'Trigger when this share of the context is used (%)',
      handoffTokens: 'Trigger at this many tokens (0 = turn this trigger off)',
      handoffCooldown: 'Minimum wait between two triggers (seconds)',
      handoffSave: 'Save handoff settings',
      handoffReset: 'Reset to profile defaults',
      handoffSaved: 'Handoff settings saved and applied.',
      handoffSaveFailed: 'Failed to save handoff settings',
      handoffLoadFailed: 'Failed to load handoff settings',
      handoffLoading: 'Loading handoff settings…',
      handoffCurrent: 'Current handoff note',
      handoffNoCurrent: 'No handoff note in the current workspace yet (projects/session-handoff/current.md does not exist).',
      handoffDocsFailed: 'Failed to read handoff notes.',
      handoffHistory: 'Handoff history',
      handoffNoHistory: 'No archived handoff notes.',
      aboutTitle: 'About & third-party credits',
      aboutIntro: 'This plugin package (dsh-memory-hub-local, "Memory Hub") integrates and adapts the following third-party open-source works, and follows the design of dsh-agent-instructions-editor for its instruction editor. Their copyrights and license notices are retained below:',
      aboutMemoryTitle: 'Persistent memory: dsh-auto-memory 1.13.0 by AskTheWay',
      aboutMemoryBody: 'MIT License. This plugin reuses and integrates its memory backend, memory_* tools, /api/auto-memory routes and memory UI. Project:',
      aboutNotesTitle: 'Local notes: @sivancola/dsh-note 0.2.0 by Sivan / SivanCola',
      aboutNotesBody: 'MIT License. This plugin reuses and integrates its notes backend, note_* tools, /api/dsh-note routes, notes UI and right-sidebar / conversation integrations. Project:',
      aboutInstructionsTitle: 'Instruction editor design reference: dsh-agent-instructions-editor 0.2.6 by MaRi23333',
      aboutInstructionsBody: 'Apache-2.0 AND MIT. The AGENTS.md instruction editor in this plugin follows its design to match the dsh-agent-instructions loader: budget display, per-group dedup, project-root discovery, optimistic save locking and hardened atomic writes. It is an independent implementation; none of its code was copied. Project:',
      aboutLocalTitle: 'Local additions',
      aboutLocalBody: 'Recall self-check (recall_check), automatic session handoff (handoff_now and threshold triggers), session history search (session_history_*, backed by the host sessionQuery), compaction-point and pre-handoff self-check reminders, AGENTS.md instruction editing, and the unified UI shell of this plugin are local additions, not derived from the third-party packages above.',
      aboutLicense: 'Full copyright and license texts ship with the package in THIRD-PARTY-NOTICES.md and LICENSE.',
    }

    // 共享的“打开统一面板并定位标签”通道：笔记/设置里的跳转经过这里；
    // 面板尚未挂载时先暂存目标标签，等 HubPage 挂载后消费。
    let hubPendingTab = null
    function hubRequestTab(tab) {
      if (typeof tab !== 'string' || tab === '') return
      hubPendingTab = tab
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('dsh-memory-hub:navigate', { detail: { tab } }))
      }
    }
    function openMemoryHubPanel(ctx, tab) {
      if (tab) hubRequestTab(tab)
      try {
        ctx.layout.selectPanel(HUB_PANEL_ID)
      } catch {}
    }

    const HUB_CSS = `
.mh-root{display:flex;flex-direction:column;width:100%;height:100%;min-height:0;background:var(--dsw-alias-bg-base,#f8f9fb);color:var(--dsw-alias-label-primary,#17222f);}
.mh-top{display:flex;align-items:center;flex-wrap:wrap;gap:6px 16px;padding:10px clamp(14px,2.4cqi,24px);border-bottom:1px solid var(--dsw-alias-border-l1,#dce2ea);background:var(--dsw-alias-bg-layer-1,#fff);}
.mh-title{margin:0;font-size:14px;font-weight:650;letter-spacing:.01em;}
.mh-tabs{display:flex;flex-wrap:wrap;gap:2px;}
.mh-tab{appearance:none;border:0;background:transparent;color:inherit;padding:6px 12px;border-radius:8px;font:inherit;font-size:13px;line-height:1.4;cursor:pointer;opacity:.72;}
.mh-tab:hover{background:var(--dsw-alias-interactive-bg-hover,#edf1f7);opacity:1;}
.mh-tab[aria-selected="true"]{background:color-mix(in srgb,var(--dsw-alias-brand-primary,#315fb3) 12%,transparent);color:var(--dsw-alias-brand-primary,#315fb3);font-weight:600;opacity:1;}
.mh-tab:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#315fb3);outline-offset:1px;}
.mh-body{position:relative;flex:1 1 auto;min-height:0;display:flex;}
.mh-pane{flex:1 1 auto;width:100%;height:100%;min-height:0;min-width:0;}
.mh-pane>div{width:100%;height:100%;}
.mh-scroll{flex:1 1 auto;width:100%;height:100%;min-height:0;overflow:auto;padding:22px clamp(14px,3cqi,36px) 40px;box-sizing:border-box;}
.mh-card{max-width:920px;margin:0 auto;padding:20px 24px 26px;border:1px solid var(--dsw-alias-border-l1,#dce2ea);border-radius:14px;background:var(--dsw-alias-bg-layer-1,#fff);font-size:13px;line-height:1.6;box-sizing:border-box;}
.mh-card h2{margin:0 0 8px;font-size:16px;font-weight:620;}
.mh-card h3{margin:0 0 4px;font-size:13px;font-weight:620;}
.mh-muted{margin:0 0 10px;color:var(--dsw-alias-label-secondary,#536174);font-size:12px;line-height:1.6;}
.mh-form{display:flex;flex-direction:column;gap:12px;margin:14px 0 4px;}
.mh-field{display:flex;flex-direction:column;gap:5px;font-size:12px;}
.mh-field-label{font-weight:560;}
.mh-input{height:32px;max-width:320px;padding:0 10px;border:1px solid var(--dsw-alias-border-l1,#dce2ea);border-radius:8px;background:var(--dsw-alias-bg-base,#f8f9fb);color:inherit;font:inherit;font-size:13px;}
.mh-check{display:flex;align-items:center;gap:8px;font-size:13px;}
.mh-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:4px;}
.mh-btn{appearance:none;border:1px solid var(--dsw-alias-border-l1,#dce2ea);background:var(--dsw-alias-bg-layer-1,#fff);color:inherit;padding:7px 14px;border-radius:8px;font:inherit;font-size:13px;cursor:pointer;}
.mh-btn-primary{border-color:transparent;background:var(--dsw-alias-brand-primary,#315fb3);color:#fff;}
.mh-btn:disabled{opacity:.55;cursor:default;}
.mh-btn-small{padding:2px 8px;font-size:11px;border-radius:6px;line-height:1.5;}
.mh-field-row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:13px;}
.mh-field-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
.mh-field-meta{display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;}
.mh-badge{display:inline-block;padding:1px 7px;border-radius:999px;font-size:11px;line-height:1.6;border:1px solid var(--dsw-alias-border-l1,#dce2ea);color:var(--dsw-alias-label-secondary,#536174);background:var(--dsw-alias-bg-base,#f8f9fb);}
.mh-badge-override{border-color:#9bb4d8;color:#315fb3;background:rgba(49,95,179,.08);}
.mh-badge-profile{border-color:#c9b47a;color:#7a5b12;background:rgba(201,180,122,.12);}
.mh-status-row{display:flex;gap:10px;align-items:flex-start;padding:5px 0;border-bottom:1px dashed var(--dsw-alias-border-l1,#dce2ea);font-size:12px;line-height:1.55;}
.mh-status-row:last-of-type{border-bottom:0;}
.mh-status-label{flex:0 0 132px;color:var(--dsw-alias-label-secondary,#536174);}
.mh-notice{font-size:12px;color:var(--dsw-alias-label-secondary,#536174);}
.mh-doc{max-height:340px;overflow:auto;margin:8px 0 0;padding:12px 14px;border-radius:10px;background:var(--dsw-alias-bg-layer-2,#eff2f6);font-family:var(--ds-font-family-code,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:12px;line-height:1.55;white-space:pre-wrap;word-break:break-word;}
.mh-history{margin:6px 0 0;padding-left:18px;font-size:12px;}
.mh-about-block{padding:12px 0;border-top:1px solid var(--dsw-alias-border-l1,#dce2ea);}
.mh-link{color:var(--dsw-alias-brand-primary,#315fb3);word-break:break-all;}
.mh-section-gap{margin-top:22px;}
.mh-card-gap{margin-top:16px;}
.mh-list{list-style:none;margin:8px 0 0;padding:0;display:flex;flex-direction:column;gap:6px;}
.mh-list-item{display:flex;flex-direction:column;gap:4px;width:100%;text-align:left;border:1px solid var(--dsw-alias-border-l1,#dce2ea);background:var(--dsw-alias-bg-layer-1,#fff);color:inherit;border-radius:10px;padding:9px 12px;cursor:pointer;font:inherit;font-size:13px;box-sizing:border-box;}
.mh-list-item:hover{background:var(--dsw-alias-interactive-bg-hover,#edf1f7);}
.mh-list-item-active{border-color:var(--dsw-alias-brand-primary,#315fb3);}
.mh-list-title{font-weight:600;font-size:13px;line-height:1.4;}
.mh-list-meta{font-size:11px;color:var(--dsw-alias-label-secondary,#536174);}
.mh-list-snippet{font-size:12px;color:var(--dsw-alias-label-secondary,#536174);line-height:1.5;word-break:break-word;}
.mh-search{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:6px;}
.mh-input-wide{flex:1 1 280px;max-width:none;}
.mh-subsection{margin-top:16px;padding-top:12px;border-top:1px solid var(--dsw-alias-border-l1,#dce2ea);}
.mh-subsection h3{margin:0 0 6px;font-size:13px;font-weight:620;}
.mh-event-list{list-style:none;margin:8px 0 0;padding:0;display:flex;flex-direction:column;gap:4px;max-height:300px;overflow:auto;}
.mh-event-item{display:block;width:100%;text-align:left;border:0;background:transparent;color:inherit;padding:6px 8px;border-radius:8px;cursor:pointer;font:inherit;font-size:12px;line-height:1.5;word-break:break-word;}
.mh-event-item:hover{background:var(--dsw-alias-interactive-bg-hover,#edf1f7);}
.mh-error{color:#c0392b;font-size:12px;margin:8px 0 0;}
.mh-select{height:32px;max-width:100%;padding:0 8px;border:1px solid var(--dsw-alias-border-l1,#dce2ea);border-radius:8px;background:var(--dsw-alias-bg-base,#f8f9fb);color:inherit;font:inherit;font-size:12px;}
.mh-textarea{width:100%;min-height:240px;resize:vertical;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1,#dce2ea);border-radius:10px;background:var(--dsw-alias-bg-base,#f8f9fb);color:inherit;font-family:var(--ds-font-family-code,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:12px;line-height:1.55;box-sizing:border-box;}
`

    function injectHubCss() {
      if (typeof document === 'undefined') return () => {}
      const previous = document.querySelector('style[data-plugin-css="dsh-memory-hub/panel.css"]')
      if (previous && typeof previous.remove === 'function') previous.remove()
      const tag = document.createElement('style')
      tag.dataset.plugin = 'dsh-memory-hub'
      tag.dataset.pluginCss = 'dsh-memory-hub/panel.css'
      tag.textContent = HUB_CSS
      document.head.appendChild(tag)
      return () => {
        if (typeof tag.remove === 'function') tag.remove()
      }
    }

    function HubPanelIcon(props) {
      const size = typeof props?.size === 'number' ? props.size : 18
      const color = props?.active ? 'var(--dsw-alias-brand-primary)' : 'currentColor'
      return createEl(
        'span',
        { style: { display: 'inline-flex', color } },
        createEl(
          'svg',
          {
            width: size,
            height: size,
            viewBox: '0 0 24 24',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.7,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
            'aria-hidden': true,
          },
          createEl('path', { d: 'M12 6.2C10.4 5 8.3 4.3 5.5 4.3H4v13.4h1.5c2.8 0 4.9.7 6.5 1.9' }),
          createEl('path', { d: 'M12 6.2c1.6-1.2 3.7-1.9 6.5-1.9H20v13.4h-1.5c-2.8 0-4.9.7-6.5 1.9' }),
          createEl('path', { d: 'M12 6.2v13.4' }),
        ),
      )
    }

    function HandoffPanel({ t, hub }) {
      const [docs, setDocs] = React.useState(null)

      React.useEffect(() => {
        let cancelled = false
        const run = async () => {
          try {
            const cwd = hub.currentCwd ? hub.currentCwd() : undefined
            let url = '/api/memory-hub/handoff?view=full'
            if (typeof cwd === 'string' && cwd !== '') url += '&cwd=' + encodeURIComponent(cwd)
            const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store' })
            if (!res.ok) throw new Error('HTTP ' + res.status)
            const data = await res.json()
            if (!cancelled) setDocs(data.handoff || null)
          } catch {
            if (!cancelled) setDocs({ error: true })
          }
        }
        run()
        return () => { cancelled = true }
      }, [hub])

      const currentDoc = docs && docs.current
        ? createEl('pre', { className: 'mh-doc' }, docs.current)
        : createEl('p', { className: 'mh-muted' }, docs && docs.error ? t('handoffDocsFailed') : t('handoffNoCurrent'))

      const historyList = docs && Array.isArray(docs.history) && docs.history.length > 0
        ? createEl(
            'ul',
            { className: 'mh-history' },
            docs.history.map((item) => createEl('li', { key: item.name }, item.name)),
          )
        : createEl('p', { className: 'mh-muted' }, t('handoffNoHistory'))

      return createEl(
        'div',
        { className: 'mh-scroll' },
        createEl(
          'section',
          { className: 'mh-card' },
          createEl('h2', null, t('handoffTitle')),
          createEl('p', { className: 'mh-muted' }, t('handoffDesc')),
          // v2.1.0：交接设置与其它运行时可调项共用同一个 HubPrefsPanel（只提交改动的字段，逐字段可恢复）。
          createEl(HubPrefsPanel, { t, keys: PREF_GROUPS.handoff }),
          createEl('h2', { className: 'mh-section-gap' }, t('handoffCurrent')),
          currentDoc,
          createEl('h2', { className: 'mh-section-gap' }, t('handoffHistory')),
          historyList,
        ),
      )
    }

    function hubFormatTime(ms) {
      if (typeof ms !== 'number' || !Number.isFinite(ms)) return ''
      try { return new Date(ms).toLocaleString() } catch { return '' }
    }

    function SessionsPanel({ t, hub }) {
      const [query, setQuery] = React.useState('')
      const [items, setItems] = React.useState(null)
      const [loading, setLoading] = React.useState(false)
      const [error, setError] = React.useState('')
      const [active, setActive] = React.useState(null)
      const [events, setEvents] = React.useState(null)
      const [eventsLoading, setEventsLoading] = React.useState(false)
      const [eventsError, setEventsError] = React.useState('')
      const [detail, setDetail] = React.useState(null)
      const [detailLoading, setDetailLoading] = React.useState(false)
      const [detailError, setDetailError] = React.useState('')
      const [attachBusy, setAttachBusy] = React.useState(false)
      const [attachNotice, setAttachNotice] = React.useState('')
      const [attachError, setAttachError] = React.useState('')
      // —— 闲置会话清理（30 天未收藏、无活动、无查看）——
      const [cleanupItems, setCleanupItems] = React.useState(null)
      const [cleanupLoading, setCleanupLoading] = React.useState(false)
      const [cleanupError, setCleanupError] = React.useState('')
      const [cleanupSelected, setCleanupSelected] = React.useState({})
      const [cleanupBusy, setCleanupBusy] = React.useState(false)
      const [cleanupConfirm, setCleanupConfirm] = React.useState(false)
      const [cleanupNotice, setCleanupNotice] = React.useState('')
      // 检索范围：默认只查当前工作区；「全部工作区」不传 cwd，宿主侧本就支持不传即不限。
      const [scope, setScope] = React.useState('cwd')
      const cwd = typeof hub.currentCwd === 'function' ? hub.currentCwd() : ''
      const cwdPart = scope === 'all'
        ? ''
        : typeof cwd === 'string' && cwd !== '' ? '&cwd=' + encodeURIComponent(cwd) : ''

      const loadSessions = async (q) => {
        setLoading(true)
        setError('')
        try {
          let url = '/api/memory-hub/sessions?limit=12' + cwdPart
          if (q !== '') url += '&q=' + encodeURIComponent(q)
          const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store' })
          const data = await res.json()
          if (!res.ok || data.ok !== true) throw new Error(data.error || ('HTTP ' + res.status))
          setItems(data.items || [])
        } catch (errorValue) {
          setError(t('sessionsError') + '：' + (errorValue && errorValue.message ? errorValue.message : String(errorValue)))
          setItems([])
        } finally {
          setLoading(false)
        }
      }

      React.useEffect(() => { loadSessions('') }, [cwdPart])

      const submit = (event) => {
        event.preventDefault()
        setActive(null)
        setEvents(null)
        setDetail(null)
        setDetailError('')
        loadSessions(query.trim())
      }

      const openSession = async (item) => {
        const q = query.trim()
        setActive(item)
        setEvents(null)
        setEventsError('')
        setDetail(null)
        setDetailError('')
        setEventsLoading(true)
        try {
          const sid = encodeURIComponent(item.id)
          const url = q !== ''
            ? '/api/memory-hub/sessions/events?sessionId=' + sid + '&q=' + encodeURIComponent(q) + '&limit=20' + cwdPart
            : '/api/memory-hub/sessions/recent?sessionId=' + sid + '&limit=15' + cwdPart
          const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store' })
          const data = await res.json()
          if (!res.ok || data.ok !== true) throw new Error(data.error || ('HTTP ' + res.status))
          setEvents(q !== '' ? (data.items || []) : (data.events || []))
        } catch (errorValue) {
          setEventsError(t('sessionsEventsFailed') + '：' + (errorValue && errorValue.message ? errorValue.message : String(errorValue)))
          setEvents([])
        } finally {
          setEventsLoading(false)
        }
      }

      const openEvent = async (item, ev) => {
        setDetail(null)
        setDetailError('')
        setDetailLoading(true)
        try {
          const url = '/api/memory-hub/sessions/read?sessionId=' + encodeURIComponent(item.id) +
            '&seq=' + encodeURIComponent(String(ev.seq)) + cwdPart
          const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store' })
          const data = await res.json()
          if (!res.ok || data.ok !== true) throw new Error(data.error || ('HTTP ' + res.status))
          setDetail(data)
        } catch (errorValue) {
          setDetailError(t('sessionsEventsFailed') + '：' + (errorValue && errorValue.message ? errorValue.message : String(errorValue)))
        } finally {
          setDetailLoading(false)
        }
      }

      const attachSession = async () => {
        const target = active
        if (!target || attachBusy) return
        if (typeof cwd !== 'string' || cwd === '') {
          setAttachNotice('')
          setAttachError(t('sessionsAttachNoCwd'))
          return
        }
        setAttachBusy(true)
        setAttachNotice('')
        setAttachError('')
        try {
          const res = await fetch('/api/memory-hub/handoff', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ action: 'attach', cwd, sessionId: target.id }),
          })
          const data = await res.json()
          if (!res.ok || data.ok !== true) throw new Error(data.error || ('HTTP ' + res.status))
          setAttachNotice(
            data.workspaceTitle
              ? t('sessionsAttachedTo').replace('{name}', data.workspaceTitle)
              : t('sessionsAttached'),
          )
        } catch (errorValue) {
          setAttachError(
            t('sessionsAttachFailed') + '：' + (errorValue && errorValue.message ? errorValue.message : String(errorValue)),
          )
        } finally {
          setAttachBusy(false)
        }
      }

      const scanCleanup = async () => {
        setCleanupLoading(true)
        setCleanupError('')
        setCleanupNotice('')
        setCleanupConfirm(false)
        try {
          const res = await fetch('/api/memory-hub/sessions/cleanup', { credentials: 'same-origin', cache: 'no-store' })
          const data = await res.json()
          if (!res.ok || data.ok !== true) throw new Error(data.error || ('HTTP ' + res.status))
          setCleanupItems(Array.isArray(data.items) ? data.items : [])
          setCleanupSelected({})
        } catch (errorValue) {
          setCleanupError(t('cleanupError') + '：' + (errorValue && errorValue.message ? errorValue.message : String(errorValue)))
          setCleanupItems([])
        } finally {
          setCleanupLoading(false)
        }
      }

      const toggleCleanup = (id) => {
        setCleanupConfirm(false)
        setCleanupSelected((prev) => {
          const next = Object.assign({}, prev)
          if (next[id]) delete next[id]
          else next[id] = true
          return next
        })
      }

      const deleteCleanup = async () => {
        const ids = Object.keys(cleanupSelected).filter((id) => cleanupSelected[id])
        if (ids.length === 0) {
          setCleanupError(t('cleanupNoneSelected'))
          return
        }
        if (cleanupConfirm !== true) {
          setCleanupConfirm(true)
          setCleanupNotice(t('cleanupConfirmAgain'))
          return
        }
        setCleanupBusy(true)
        setCleanupError('')
        setCleanupNotice('')
        try {
          const res = await fetch('/api/memory-hub/sessions/cleanup', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ sessionIds: ids }),
          })
          const data = await res.json()
          if (!res.ok || data.ok !== true) throw new Error(data.error || ('HTTP ' + res.status))
          setCleanupNotice(t('cleanupDone').replace('{n}', String(data.purged !== undefined ? data.purged : ids.length)))
          setCleanupConfirm(false)
          await scanCleanup()
        } catch (errorValue) {
          setCleanupError(t('cleanupError') + '：' + (errorValue && errorValue.message ? errorValue.message : String(errorValue)))
          setCleanupConfirm(false)
        } finally {
          setCleanupBusy(false)
        }
      }

      const results = items === null
        ? null
        : items.length === 0
          ? createEl('p', { className: 'mh-muted' }, query.trim() !== '' ? t('sessionsEmpty') : t('sessionsNoRecent'))
          : createEl('ul', { className: 'mh-list' }, items.map((item) => createEl(
              'li',
              { key: item.id },
              createEl(
                'button',
                {
                  type: 'button',
                  className: 'mh-list-item' + (active && active.id === item.id ? ' mh-list-item-active' : ''),
                  onClick: () => openSession(item),
                },
                createEl('span', { className: 'mh-list-title' }, (item.title || t('sessionsUntitled')) + (item.live ? ' · ' + t('sessionsLive') : '')),
                createEl('span', { className: 'mh-list-meta' }, item.id + ' · ' + hubFormatTime(item.createdAt)),
                item.bestMatch && item.bestMatch.snippet
                  ? createEl('span', { className: 'mh-list-snippet' }, item.bestMatch.snippet)
                  : null,
              ),
            )))

      let sessionView = null
      if (active) {
        let body
        if (eventsLoading) body = createEl('p', { className: 'mh-muted' }, t('sessionsEventsLoading'))
        else if (eventsError !== '') body = createEl('p', { className: 'mh-error' }, eventsError)
        else if (!events || events.length === 0) body = createEl('p', { className: 'mh-muted' }, t('sessionsEventsEmpty'))
        else {
          body = createEl('ul', { className: 'mh-event-list' }, events.map((ev) => createEl(
            'li',
            { key: String(ev.seq) + ':' + ev.type },
            createEl(
              'button',
              { type: 'button', className: 'mh-event-item', onClick: () => openEvent(active, ev) },
              createEl('div', { className: 'mh-list-meta' }, 'seq=' + ev.seq + ' · ' + ev.type + ' · ' + hubFormatTime(ev.time)),
              createEl('div', null, String(ev.snippet !== undefined ? ev.snippet : ev.text || '').slice(0, 300)),
            ),
          )))
        }
        sessionView = createEl(
          'div',
          { className: 'mh-subsection' },
          createEl('h3', null, (active.title || active.id) + ' · ' + (query.trim() !== '' ? t('sessionsEventsTitle') : t('sessionsRecentTitle'))),
          createEl(
            'div',
            { className: 'mh-actions' },
            createEl(
              'button',
              { type: 'button', className: 'mh-btn', disabled: attachBusy, onClick: () => attachSession() },
              attachBusy ? t('sessionsAttachBusy') : t('sessionsAttach'),
            ),
          ),
          attachNotice !== '' ? createEl('p', { className: 'mh-notice' }, attachNotice) : null,
          attachError !== '' ? createEl('p', { className: 'mh-error' }, attachError) : null,
          body,
          detailLoading ? createEl('p', { className: 'mh-muted' }, t('sessionsEventsLoading')) : null,
          detailError !== '' ? createEl('p', { className: 'mh-error' }, detailError) : null,
          detail
            ? createEl(
                'div',
                { className: 'mh-subsection' },
                createEl('h3', null, t('sessionsDetailLabel') + ' · seq=' + detail.target.seq + ' · ' + detail.target.type + ' · ' + hubFormatTime(detail.target.time)),
                createEl('pre', { className: 'mh-doc' }, detail.target.text),
              )
            : null,
        )
      }

      const cleanupList = cleanupItems === null
        ? null
        : cleanupItems.length === 0
          ? createEl('p', { className: 'mh-muted' }, t('cleanupEmpty'))
          : createEl('ul', { className: 'mh-list' }, cleanupItems.map((item) => createEl(
              'li',
              { key: item.id },
              createEl(
                'label',
                { className: 'mh-list-item', style: { cursor: 'pointer' } },
                createEl('input', {
                  type: 'checkbox',
                  checked: cleanupSelected[item.id] === true,
                  onChange: () => toggleCleanup(item.id),
                }),
                createEl('span', { className: 'mh-list-title' }, (item.title || t('sessionsUntitled')) + ' · ' + item.id),
                createEl(
                  'span',
                  { className: 'mh-list-meta' },
                  t('cleanupLastActive') + ' ' + hubFormatTime(item.lastActiveAt) +
                    ' · ' + t('cleanupLastViewed') + ' ' + (item.lastViewedAt ? hubFormatTime(item.lastViewedAt) : t('cleanupNever')) +
                    (item.bytes ? ' · ' + Math.round(item.bytes / 1024) + ' KB' : ''),
                ),
              ),
            )))
      const selectedCount = Object.keys(cleanupSelected).filter((id) => cleanupSelected[id]).length
      const cleanupCard = createEl(
        'section',
        { className: 'mh-card' },
        createEl('h2', null, t('cleanupTitle')),
        createEl('p', { className: 'mh-muted' }, t('cleanupDesc')),
        createEl(
          'div',
          { className: 'mh-actions' },
          createEl('button', { type: 'button', className: 'mh-btn', disabled: cleanupLoading, onClick: scanCleanup }, cleanupLoading ? t('cleanupScanning') : t('cleanupScan')),
          createEl(
            'button',
            { type: 'button', className: 'mh-btn mh-btn-primary', disabled: cleanupBusy || selectedCount === 0, onClick: deleteCleanup },
            cleanupBusy ? t('cleanupBusy') : (cleanupConfirm ? t('cleanupConfirmDelete') : t('cleanupDelete')),
          ),
        ),
        cleanupNotice !== '' ? createEl('p', { className: 'mh-notice' }, cleanupNotice) : null,
        cleanupError !== '' ? createEl('p', { className: 'mh-error' }, cleanupError) : null,
        selectedCount > 0 ? createEl('p', { className: 'mh-muted' }, t('cleanupSelected').replace('{n}', String(selectedCount))) : null,
        cleanupList,
        createEl('p', { className: 'mh-muted' }, t('cleanupHint')),
      )

      return createEl(
        'div',
        { className: 'mh-scroll' },
        createEl(
          'section',
          { className: 'mh-card' },
          createEl('h2', null, t('sessionsTitle')),
          createEl('p', { className: 'mh-muted' }, t('sessionsDesc')),
          createEl(
            'form',
            { className: 'mh-search', onSubmit: submit },
            createEl('input', {
              className: 'mh-input mh-input-wide',
              type: 'search',
              value: query,
              placeholder: t('sessionsPlaceholder'),
              disabled: loading,
              onChange: (event) => setQuery(event.target.value),
            }),
            createEl(
              'select',
              {
                className: 'mh-select',
                value: scope,
                disabled: loading,
                'aria-label': t('sessionsScopeLabel'),
                onChange: (event) => {
                  setScope(event.target.value === 'all' ? 'all' : 'cwd')
                  setActive(null)
                  setEvents(null)
                  setDetail(null)
                },
              },
              createEl('option', { value: 'cwd' }, t('sessionsScopeCwd')),
              createEl('option', { value: 'all' }, t('sessionsScopeAll')),
            ),
            createEl('button', { type: 'submit', className: 'mh-btn mh-btn-primary', disabled: loading }, loading ? t('sessionsLoading') : t('sessionsSearch')),
          ),
          error !== '' ? createEl('p', { className: 'mh-error' }, error) : null,
          results,
          sessionView,
        ),
        cleanupCard,
        createEl(
          'details',
          { className: 'mh-card mh-card-gap' },
          createEl('summary', { style: { cursor: 'pointer', fontWeight: 620 } }, t('prefsSessionsTitle')),
          createEl(HubPrefsPanel, { t, keys: PREF_GROUPS.sessions, intro: t('prefsSessionsIntro') }),
        ),
      )
    }

    function InstructionsEditor({ t, hub }) {
      const [items, setItems] = React.useState(null)
      const [budget, setBudget] = React.useState({ budgetBytes: 0, globalBytes: 0, projectBytes: 0 })
      const [selected, setSelected] = React.useState('')
      const [draft, setDraft] = React.useState('')
      const [loading, setLoading] = React.useState(false)
      const [saving, setSaving] = React.useState(false)
      const [status, setStatus] = React.useState('')
      const [error, setError] = React.useState('')
      const [conflict, setConflict] = React.useState(null)
      const [projects, setProjects] = React.useState([])
      const cwd = typeof hub.currentCwd === 'function' ? hub.currentCwd() : ''
      const [targetCwd, setTargetCwd] = React.useState(cwd)
      React.useEffect(() => { setTargetCwd(cwd) }, [cwd])
      const effectiveCwd = targetCwd !== '' ? targetCwd : cwd

      const applyData = (data, preferredPath) => {
        const list = data.items || []
        setItems(list)
        setProjects(Array.isArray(data.projects) ? data.projects : [])
        setBudget({
          budgetBytes: Number(data.budgetBytes) || 0,
          globalBytes: Number(data.globalBytes) || 0,
          projectBytes: Number(data.projectBytes) || 0,
        })
        const baseCwd = effectiveCwd
        const cwdAgents = typeof baseCwd === 'string' && baseCwd !== ''
          ? baseCwd.replace(/[\\/]+$/, '') + (baseCwd.includes('\\') ? '\\' : '/') + 'AGENTS.md'
          : ''
        const wanted = preferredPath || selected || cwdAgents
        let found = cwdAgents !== '' && wanted === cwdAgents
          ? list.find((entry) => entry.path === cwdAgents)
          : list.find((entry) => entry.path === wanted)
        if (!found && wanted !== '') found = list.find((entry) => entry.path.toLowerCase() === String(wanted).toLowerCase())
        if (!found) found = list.find((entry) => entry.scope === 'project' && entry.path.toLowerCase().endsWith('agents.md')) || list[0]
        if (found) {
          setSelected(found.path)
          setDraft(found.content || '')
        } else {
          setSelected('')
          setDraft('')
        }
      }

      const load = async (preferredPath) => {
        const baseCwd = effectiveCwd
        if (baseCwd === '') {
          setItems([])
          setError(t('instructionsNoCwd'))
          return
        }
        setLoading(true)
        setError('')
        setStatus('')
        setConflict(null)
        try {
          const res = await fetch('/api/memory-hub/instructions?cwd=' + encodeURIComponent(baseCwd), { credentials: 'same-origin', cache: 'no-store' })
          const data = await res.json()
          if (!res.ok || data.ok !== true) throw new Error(data.error || ('HTTP ' + res.status))
          applyData(data, preferredPath)
        } catch (errorValue) {
          setError(t('instructionsLoadFailed') + '：' + (errorValue && errorValue.message ? errorValue.message : String(errorValue)))
          setItems([])
        } finally {
          setLoading(false)
        }
      }

      React.useEffect(() => { load('') }, [effectiveCwd])

      const choose = (path) => {
        const entry = (items || []).find((item) => item.path === path)
        setSelected(path)
        setDraft(entry ? entry.content || '' : '')
        setStatus('')
        setError('')
        setConflict(null)
      }

      const save = async (force) => {
        if (selected === '' || saving) return
        setSaving(true)
        setStatus('')
        setError('')
        setConflict(null)
        try {
          const entry = (items || []).find((item) => item.path === selected)
          const payload = { cwd: effectiveCwd, path: selected, content: draft }
          if (!force) payload.expectedMtimeMs = entry && entry.exists ? entry.mtimeMs : null
          const res = await fetch('/api/memory-hub/instructions', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify(payload),
          })
          const data = await res.json()
          if (res.status === 409) {
            setConflict({ exists: data.exists, bytes: data.bytes, mtimeMs: data.mtimeMs })
            setError(t('instructionsConflict'))
            return
          }
          if (!res.ok || data.ok !== true) throw new Error(data.error || ('HTTP ' + res.status))
          await load(selected)
          setStatus(t('instructionsSaved'))
        } catch (errorValue) {
          setError(t('instructionsSaveFailed') + '：' + (errorValue && errorValue.message ? errorValue.message : String(errorValue)))
        } finally {
          setSaving(false)
        }
      }

      let bytes = draft.length
      try {
        if (typeof TextEncoder !== 'undefined') bytes = new TextEncoder().encode(draft).length
      } catch {}

      const current = (items || []).find((item) => item.path === selected) || null
      const budgetNote = budget.budgetBytes > 0
        ? t('instructionsBudget')
            .replace('{global}', String(budget.globalBytes))
            .replace('{project}', String(budget.projectBytes))
            .replace('{budget}', String(budget.budgetBytes))
        : ''

      if (items === null) {
        return createEl('p', { className: 'mh-muted' }, t('instructionsLoading'))
      }
      if (items.length === 0) {
        return createEl('p', { className: 'mh-muted' }, error !== '' ? error : t('instructionsEmpty'))
      }
      return createEl(
        'div',
        null,
        projects.length > 0
          ? createEl(
              'label',
              { className: 'mh-field' },
              createEl('span', { className: 'mh-field-label' }, t('instructionsProjectLabel')),
              createEl(
                'select',
                {
                  className: 'mh-select',
                  value: effectiveCwd,
                  disabled: loading || saving,
                  onChange: (event) => {
                    setTargetCwd(event.target.value)
                    setSelected('')
                    setDraft('')
                    setStatus('')
                    setError('')
                  },
                },
                createEl('option', { key: '__cwd', value: cwd }, t('instructionsProjectCurrent')),
                projects
                  .filter((project) => project.path !== cwd)
                  .map((project) => createEl('option', { key: project.path, value: project.path }, project.title + ' — ' + project.path)),
              ),
            )
          : null,
        createEl(
          'label',
          { className: 'mh-field' },
          createEl('span', { className: 'mh-field-label' }, t('instructionsSelectLabel')),
          createEl(
            'select',
            {
              className: 'mh-select',
              value: selected,
              disabled: loading || saving,
              onChange: (event) => choose(event.target.value),
            },
            items.map((entry) => createEl(
              'option',
              { key: entry.path, value: entry.path },
              entry.label
                + (entry.exists ? '' : t('instructionsMissing'))
                + (entry.tooLarge ? t('instructionsTooLarge') : '')
                + (entry.dedupWith ? t('instructionsDedup') : ''),
            )),
          ),
        ),
        createEl(
          'div',
          { className: 'mh-actions', style: { margin: '10px 0 8px' } },
          createEl('button', { type: 'button', className: 'mh-btn', disabled: loading || saving, onClick: () => load(selected) }, t('instructionsRefresh')),
        ),
        current && current.dedupWith
          ? createEl('p', { className: 'mh-muted' }, t('instructionsDedupNote') + ' ' + current.dedupWith)
          : null,
        current && current.tooLarge
          ? createEl('p', { className: 'mh-error' }, t('instructionsTooLargeNote'))
          : null,
        budgetNote !== '' ? createEl('p', { className: 'mh-muted' }, budgetNote) : null,
        createEl('textarea', {
          className: 'mh-textarea',
          value: draft,
          spellCheck: false,
          disabled: loading || saving || (current !== null && current.tooLarge),
          onChange: (event) => setDraft(event.target.value),
        }),
        createEl(
          'div',
          { className: 'mh-actions' },
          createEl('button', { type: 'button', className: 'mh-btn mh-btn-primary', disabled: loading || saving || selected === '', onClick: () => save(false) }, saving ? t('instructionsSaving') : t('instructionsSave')),
          createEl('span', { className: 'mh-list-meta' }, bytes + ' ' + t('instructionsBytes')),
          status !== '' ? createEl('span', { className: 'mh-notice', role: 'status' }, status) : null,
        ),
        conflict !== null
          ? createEl(
              'div',
              { className: 'mh-actions' },
              createEl('button', { type: 'button', className: 'mh-btn', disabled: loading || saving, onClick: () => load(selected) }, t('instructionsConflictReload')),
              createEl('button', { type: 'button', className: 'mh-btn', disabled: loading || saving, onClick: () => save(true) }, t('instructionsConflictOverwrite')),
            )
          : null,
        error !== '' ? createEl('p', { className: 'mh-error' }, error) : null,
      )
    }

    function AboutPanel({ t }) {
      const block = (titleKey, bodyKey, href) => createEl(
        'div',
        { className: 'mh-about-block' },
        createEl('h3', null, t(titleKey)),
        createEl(
          'p',
          { className: 'mh-muted' },
          t(bodyKey) + ' ',
          href
            ? createEl('a', { className: 'mh-link', href, target: '_blank', rel: 'noopener noreferrer' }, href)
            : null,
        ),
      )
      return createEl(
        'div',
        { className: 'mh-scroll' },
        createEl(
          'section',
          { className: 'mh-card' },
          createEl('h2', null, t('aboutTitle')),
          createEl('p', { className: 'mh-muted' }, t('aboutIntro')),
          block('aboutMemoryTitle', 'aboutMemoryBody', 'https://github.com/AskTheWay/dsh-auto-memory'),
          block('aboutNotesTitle', 'aboutNotesBody', 'https://github.com/SivanCola/dsh-note'),
          block('aboutInstructionsTitle', 'aboutInstructionsBody', 'https://github.com/MaRi23333/dsh-agent-instructions-editor'),
          block('aboutLocalTitle', 'aboutLocalBody', null),
          createEl('p', { className: 'mh-muted' }, t('aboutLicense')),
        ),
      )
    }

    const PREF_GROUPS = {
      memory: [
        'maxBytes', 'enableUserScope', 'minImportance', 'staleAfterDays', 'autoSummarize', 'autoSummarizeMaxMemories', 'autoSummarizeMaxTokens', 'importSources',
        'memoryBodyChars', 'memoryDescriptionChars', 'memoryTitleChars', 'memoryKeywordCount', 'memoryKeywordChars',
        'snapshotLimit',
      ],
      handoff: ['handoffEnabled', 'handoffThresholdRatio', 'handoffThresholdTokens', 'handoffCooldownMs'],
      sessions: ['cleanupDays', 'sessionListLimit'],
      vault: ['backupEnabled', 'backupKeep', 'backupHourlyHours', 'backupDailyDays', 'backupIntervalMinutes'],
      general: ['recallReportLimit', 'recallEnabled', 'recallOnTurnEnd', 'recallInjectReminder', 'recallDedupe'],
    }
    const PREF_ORDER = Object.values(PREF_GROUPS).flat()

    function prefsEqual(a, b) {
      if (Array.isArray(a) || Array.isArray(b)) {
        return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => item === b[index])
      }
      return a === b
    }

    function HubPrefsPanel({ t, keys = PREF_ORDER, intro = '' }) {
      const fieldKeys = Array.isArray(keys) ? keys : PREF_ORDER
      const [fields, setFields] = React.useState(null)
      const [draft, setDraft] = React.useState(null)
      const [baseline, setBaseline] = React.useState(null)
      const [sources, setSources] = React.useState({})
      const [defaults, setDefaults] = React.useState({})
      const [overrides, setOverrides] = React.useState({})
      const [notice, setNotice] = React.useState('')
      const [busy, setBusy] = React.useState(false)

      const applySnapshot = (data, options = {}) => {
        const onlyKeys = Array.isArray(options.onlyKeys) ? options.onlyKeys : null
        if (options.clearNotice) setNotice('')
        if (data.fields) setFields(data.fields)
        setDefaults(data.defaults || {})
        setSources(data.sources || {})
        setOverrides(data.overrides || {})
        setBaseline((prev) => {
          const next = prev ? { ...prev } : {}
          const values = data.values || {}
          if (onlyKeys) {
            for (const key of onlyKeys) if (Object.prototype.hasOwnProperty.call(values, key)) next[key] = values[key]
          } else {
            for (const key of Object.keys(values)) next[key] = values[key]
          }
          return next
        })
        setDraft((prev) => {
          const values = data.values || {}
          if (onlyKeys && prev) {
            const next = { ...prev }
            for (const key of onlyKeys) if (Object.prototype.hasOwnProperty.call(values, key)) next[key] = values[key]
            return next
          }
          return { ...values }
        })
      }

      React.useEffect(() => {
        let cancelled = false
        const run = async () => {
          try {
            const res = await fetch('/api/memory-hub/settings', { credentials: 'same-origin', cache: 'no-store' })
            if (!res.ok) throw new Error('HTTP ' + res.status)
            const data = await res.json()
            if (cancelled || data.ok !== true) return
            setFields(data.fields || null)
            setDefaults(data.defaults || {})
            setSources(data.sources || {})
            setOverrides(data.overrides || {})
            const values = data.values ? { ...data.values } : {}
            setBaseline(values)
            setDraft({ ...values })
          } catch {
            if (!cancelled) setNotice(t('prefsLoadFailed'))
          }
        }
        run()
        return () => { cancelled = true }
      }, [t])

      const post = async (patch) => {
        if (busy) return null
        setBusy(true)
        setNotice('')
        try {
          const res = await fetch('/api/memory-hub/settings', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ patch }),
          })
          const data = await res.json()
          if (!res.ok || data.ok !== true) throw new Error(data.error || ('HTTP ' + res.status))
          return data
        } catch (error) {
          setNotice(t('prefsSaveFailed') + '：' + (error && error.message ? error.message : String(error)))
          return null
        } finally {
          setBusy(false)
        }
      }

      // 只提交与载入基线不同、且属于本面板的字段；其他面板的字段绝不连带写入。
      const saveDraft = async () => {
        if (draft === null || baseline === null) return
        const patch = {}
        for (const key of fieldKeys) {
          if (!Object.prototype.hasOwnProperty.call(draft, key) || !Object.prototype.hasOwnProperty.call(baseline, key)) continue
          if (!prefsEqual(draft[key], baseline[key])) patch[key] = draft[key]
        }
        if (Object.keys(patch).length === 0) {
          setNotice(t('prefsNoChanges'))
          return
        }
        const data = await post(patch)
        if (data === null) return
        applySnapshot(data)
        setNotice(t('prefsSaved'))
      }

      // 逐字段恢复默认：立即只对这一个 key 发 null；保留本面板其他未保存改动。
      const resetField = async (key) => {
        const data = await post({ [key]: null })
        if (data === null) return
        applySnapshot(data, { onlyKeys: [key] })
        setNotice(t('prefsSaved'))
      }

      // 恢复本组：只把本面板里当前有覆盖的 key 置 null，不碰其他分组的覆盖值。
      const resetGroup = async () => {
        const patch = {}
        for (const key of fieldKeys) {
          if (Object.prototype.hasOwnProperty.call(overrides, key)) patch[key] = null
        }
        if (Object.keys(patch).length === 0) {
          setNotice(t('prefsNoChanges'))
          return
        }
        const data = await post(patch)
        if (data === null) return
        applySnapshot(data, { onlyKeys: fieldKeys })
        setNotice(t('prefsSaved'))
      }

      if (fields === null || draft === null || baseline === null) {
        return createEl('p', { className: 'mh-muted' }, notice !== '' ? notice : t('prefsLoading'))
      }

      const labelFor = (key) => ({
        maxBytes: t('prefsMaxBytes'),
        enableUserScope: t('prefsEnableUserScope'),
        minImportance: t('prefsMinImportance'),
        staleAfterDays: t('prefsStaleAfterDays'),
        autoSummarize: t('prefsAutoSummarize'),
        autoSummarizeMaxMemories: t('prefsAutoSummarizeMaxMemories'),
        autoSummarizeMaxTokens: t('prefsAutoSummarizeMaxTokens'),
        importSources: t('prefsImportSources'),
        memoryBodyChars: t('prefsBodyChars'),
        memoryDescriptionChars: t('prefsDescriptionChars'),
        memoryTitleChars: t('prefsTitleChars'),
        memoryKeywordCount: t('prefsKeywordCount'),
        memoryKeywordChars: t('prefsKeywordChars'),
        snapshotLimit: t('prefsSnapshotLimit'),
        cleanupDays: t('prefsCleanupDays'),
        sessionListLimit: t('prefsSessionListLimit'),
        recallReportLimit: t('prefsRecallReportLimit'),
        recallEnabled: t('prefsRecallEnabled'),
        recallOnTurnEnd: t('prefsRecallOnTurnEnd'),
        recallInjectReminder: t('prefsRecallInjectReminder'),
        recallDedupe: t('prefsRecallDedupe'),
        backupEnabled: t('prefsBackupEnabled'),
        backupKeep: t('prefsBackupKeep'),
        backupHourlyHours: t('prefsBackupHourlyHours'),
        backupDailyDays: t('prefsBackupDailyDays'),
        backupIntervalMinutes: t('prefsBackupIntervalMinutes'),
        handoffEnabled: t('prefsHandoffEnabled'),
        handoffThresholdRatio: t('prefsHandoffRatio'),
        handoffThresholdTokens: t('prefsHandoffTokens'),
        handoffCooldownMs: t('prefsHandoffCooldown'),
      }[key] || key)

      const sourceMeta = (key) => {
        const source = sources[key] || 'default'
        const sourceLabel = source === 'override' ? t('prefsSourceOverride') : source === 'profile' ? t('prefsSourceProfile') : t('prefsSourceDefault')
        return createEl(
          'span',
          { className: 'mh-field-meta' },
          createEl('span', { className: 'mh-badge mh-badge-' + source }, sourceLabel),
          source === 'override'
            ? createEl('button', {
                type: 'button',
                className: 'mh-btn mh-btn-small',
                disabled: busy,
                onClick: () => { void resetField(key) },
              }, t('prefsResetField'))
            : null,
        )
      }

      const fieldHead = (key) => createEl(
        'span',
        { className: 'mh-field-head' },
        createEl('span', { className: 'mh-field-label' }, labelFor(key) + (fields[key] && fields[key].kind === 'array' ? '（每行一个）' : '')),
        sourceMeta(key),
      )

      return createEl(
        'form',
        {
          className: 'mh-form',
          onSubmit: (event) => { event.preventDefault(); void saveDraft() },
        },
        intro !== '' ? createEl('p', { className: 'mh-muted' }, intro) : null,
        fieldKeys.map((key) => {
          const spec = fields[key]
          if (!spec) return null
          if (spec.kind === 'boolean') {
            return createEl(
              'div',
              { key, className: 'mh-field-row' },
              createEl(
                'label',
                { className: 'mh-check' },
                createEl('input', {
                  type: 'checkbox',
                  checked: draft[key] === true,
                  disabled: busy,
                  onChange: (event) => setDraft({ ...draft, [key]: event.target.checked }),
                }),
                createEl('span', null, labelFor(key)),
              ),
              sourceMeta(key),
            )
          }
          if (spec.kind === 'array') {
            return createEl(
              'label',
              { key, className: 'mh-field' },
              fieldHead(key),
              createEl('textarea', {
                className: 'mh-textarea',
                style: { minHeight: '90px' },
                value: Array.isArray(draft[key]) ? draft[key].join('\n') : '',
                disabled: busy,
                onChange: (event) => setDraft({
                  ...draft,
                  [key]: String(event.target.value).split('\n').map((line) => line.trim()).filter((line) => line !== ''),
                }),
              }),
            )
          }
          return createEl(
            'label',
            { key, className: 'mh-field' },
            fieldHead(key),
            createEl('input', {
              className: 'mh-input',
              type: 'number',
              min: spec.min,
              max: spec.max,
              step: spec.step || 1,
              value: draft[key],
              disabled: busy,
              onChange: (event) => setDraft({ ...draft, [key]: spec.kind === 'number' ? Number(event.target.value) : Number(event.target.value) }),
            }),
          )
        }),
        createEl(
          'div',
          { className: 'mh-actions' },
          createEl('button', { type: 'submit', className: 'mh-btn mh-btn-primary', disabled: busy }, t('prefsSave')),
          createEl(
            'button',
            {
              type: 'button',
              className: 'mh-btn',
              disabled: busy,
              onClick: () => { void resetGroup() },
            },
            t('prefsReset'),
          ),
          notice !== '' ? createEl('span', { className: 'mh-notice', role: 'status' }, notice) : null,
        ),
      )
    }

    function StatusCard({ t }) {
      const [status, setStatus] = React.useState(null)
      const [notice, setNotice] = React.useState('')
      const [busy, setBusy] = React.useState(false)

      const load = async () => {
        setBusy(true)
        setNotice('')
        try {
          const res = await fetch('/api/memory-hub/status', { credentials: 'same-origin', cache: 'no-store' })
          if (!res.ok) throw new Error('HTTP ' + res.status)
          const data = await res.json()
          if (data && data.ok === true) setStatus(data)
          else setNotice(t('statusLoadFailed'))
        } catch {
          setNotice(t('statusLoadFailed'))
        } finally {
          setBusy(false)
        }
      }
      React.useEffect(() => { void load() }, [])

      const fmt = (ms) => { try { return new Date(ms).toLocaleString() } catch { return String(ms) } }
      const yesNo = (value) => value === true ? t('statusYes') : t('statusNo')
      const row = (label, value, rowKey) => createEl(
        'div',
        { key: rowKey || label, className: 'mh-status-row' },
        createEl('span', { className: 'mh-status-label' }, label),
        createEl('span', null, value),
      )

      if (status === null) {
        return createEl(
          'div',
          null,
          createEl('p', { className: 'mh-muted' }, notice !== '' ? notice : t('statusLoading')),
          createEl('button', { type: 'button', className: 'mh-btn', disabled: busy, onClick: () => { void load() } }, t('statusRefresh')),
        )
      }

      const modules = status.modules || {}
      const loaded = Object.values(modules).filter((m) => m && m.loaded).length
      const total = Object.keys(modules).length
      const settings = status.settings || {}
      const src = settings.sources || {}
      const handoff = status.handoff || {}
      const recall = status.recall || {}
      const maint = status.maintenance || {}
      const activity = status.activity || {}
      const lines = []
      if (activity.handoff) {
        const ratio = activity.handoff.ratio === null || activity.handoff.ratio === undefined ? '' : ' · ' + Math.round(Number(activity.handoff.ratio) * 100) + '%'
        lines.push(row(t('statusLastHandoff'), fmt(activity.handoff.at) + ' · ' + String(activity.handoff.sessionId || '') + ratio, 'handoff'))
      }
      if (activity.recall) {
        lines.push(row(t('statusLastRecall'), t('statusLastRecallValue')
          .replace('{time}', fmt(activity.recall.at))
          .replace('{reason}', String(activity.recall.reason || ''))
          .replace('{missing}', String(activity.recall.missing ?? '—'))
          .replace('{fresh}', String(activity.recall.fresh ?? '—'))
          .replace('{injected}', yesNo(activity.recall.injected)), 'recall'))
      }
      if (maint.lastRun) {
        lines.push(row(t('statusLastConsolidation'), t('statusLastConsolidationValue')
          .replace('{time}', fmt(maint.lastRun.at))
          .replace('{trigger}', String(maint.lastRun.trigger || ''))
          .replace('{outcome}', String(maint.lastRun.outcome || ''))
          .replace('{candidates}', String(maint.lastRun.candidates ?? '—'))
          .replace('{written}', String(maint.lastRun.written ?? '—')), 'consolidation'))
      }

      return createEl(
        'div',
        null,
        createEl('p', { className: 'mh-muted' }, t('statusIntro')),
        row(t('statusVersion'), String(status.version || '—')),
        row(t('statusModules'), loaded + '/' + total + ' · ' + Object.entries(modules).map(([k, m]) => k + (m && m.loaded ? '✓' : '✗')).join(' ')),
        row(t('statusSettings'), t('statusSettingsValue')
          .replace('{o}', String(src.override ?? 0))
          .replace('{p}', String(src.profile ?? 0))
          .replace('{d}', String(src.default ?? 0))
          .replace('{total}', String(settings.total ?? 0))),
        row(t('statusHandoff'), t('statusExtraLlm').replace('{n}', String(handoff.beforeHandoffExtraLlmCalls ?? 0))),
        row(t('statusRecall'), t('statusRecallValue')
          .replace('{enabled}', yesNo(recall.enabled))
          .replace('{turnEnd}', yesNo(recall.onTurnEnd))
          .replace('{beforeHandoff}', yesNo(recall.beforeHandoff))),
        row(t('statusMaintenance'), t('statusMaintenanceValue')
          .replace('{mode}', String(maint.mode || ''))
          .replace('{enabled}', maint.enabled ? t('statusMaintenanceOn') : t('statusMaintenanceOff'))
          .replace('{maxMemories}', String(maint.maxMemories ?? '—'))
          .replace('{maxTokens}', String(maint.maxTokens ?? '—'))),
        lines.length === 0 ? createEl('p', { className: 'mh-muted' }, t('statusNone')) : createEl('div', null, lines),
        createEl(
          'div',
          { className: 'mh-actions' },
          createEl('button', { type: 'button', className: 'mh-btn', disabled: busy, onClick: () => { void load() } }, t('statusRefresh')),
          notice !== '' ? createEl('span', { className: 'mh-notice', role: 'status' }, notice) : null,
        ),
      )
    }

    function formatVaultBytes(n) {
      const v = Number(n)
      if (!Number.isFinite(v)) return '—'
      if (v < 1024) return String(v) + ' B'
      if (v < 1024 * 1024) return (v / 1024).toFixed(1) + ' KB'
      return (v / 1024 / 1024).toFixed(2) + ' MB'
    }

    function VaultCard({ t }) {
      const [status, setStatus] = React.useState(null)
      const [notice, setNotice] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [confirming, setConfirming] = React.useState(false)
      const [dirDraft, setDirDraft] = React.useState('')

      const load = async () => {
        try {
          const res = await fetch('/api/memory-hub/vault', { credentials: 'same-origin', cache: 'no-store' })
          const data = await res.json()
          if (!res.ok || data.ok !== true) throw new Error(data.error || ('HTTP ' + res.status))
          setStatus(data)
          setDirDraft(typeof data.configuredDir === 'string' ? data.configuredDir : '')
          return data
        } catch (error) {
          setNotice(t('vaultLoadFailed') + '：' + (error && error.message ? error.message : String(error)))
          return null
        }
      }

      React.useEffect(() => { load() }, [])

      const act = async (action, extra) => {
        if (busy) return
        setBusy(true)
        setNotice('')
        try {
          const res = await fetch('/api/memory-hub/vault', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ action, ...(extra || {}) }),
          })
          const data = await res.json()
          if (!res.ok || data.ok !== true) throw new Error(data.error || ('HTTP ' + res.status))
          if (action === 'snapshot') {
            setNotice(data.result && data.result.created ? t('vaultSnapshotDone') : t('vaultSnapshotUpToDate'))
          } else if (action === 'verify') {
            const r = data.result || {}
            setNotice(r.ok
              ? t('vaultVerifyOk').replace('{n}', String(r.checked ?? 0))
              : t('vaultVerifyFailed').replace('{n}', String((r.problems && r.problems.length) || 0)))
          } else if (action === 'restore') {
            setNotice(t('vaultRestored').replace('{n}', String((data.result && data.result.restored) ?? 0)))
          } else if (action === 'set-dir') {
            setNotice(t('vaultDirSaved'))
            setTimeout(() => { load() }, 1500)
            return
          }
          await load()
        } catch (error) {
          setNotice(t('vaultActionFailed') + '：' + (error && error.message ? error.message : String(error)))
        } finally {
          setBusy(false)
        }
      }

      if (status === null) {
        return createEl('p', { className: 'mh-muted' }, notice !== '' ? notice : t('vaultLoading'))
      }

      const latest = status.latest
      const latestText = latest
        ? t('vaultLatestLine')
            .replace('{time}', new Date(latest.createdAtMs).toLocaleString())
            .replace('{reason}', String(latest.reason))
            .replace('{files}', String(latest.totalFiles))
            .replace('{size}', formatVaultBytes(latest.totalBytes))
        : t('vaultLatestNone')

      return createEl(
        'div',
        { className: 'mh-vault' },
        createEl('p', { className: 'mh-muted' }, t('vaultDesc')),
        createEl('div', { className: 'mh-list-meta' }, createEl('span', null, t('vaultDir') + '：' + status.dir)),
        status.dirSource
          ? createEl(
              'div',
              { className: 'mh-list-meta' },
              createEl(
                'span',
                null,
                t('vaultDirSource') + '：' + t(
                  status.dirSource === 'config'
                    ? 'vaultDirSourceConfig'
                    : status.dirSource === 'env'
                      ? 'vaultDirSourceEnv'
                      : 'vaultDirSourceDefault',
                ),
              ),
              createEl(
                'span',
                null,
                t('vaultDirWritable') + '：' + t(
                  status.writable === true
                    ? 'vaultDirWritableOk'
                    : status.writable === false
                      ? 'vaultDirWritableNo'
                      : 'vaultDirWritableUnknown',
                ),
              ),
            )
          : null,
        status.lastError
          ? createEl('p', { className: 'mh-notice', role: 'alert' }, t('vaultLastError') + '：' + status.lastError)
          : null,
        createEl(
          'div',
          { className: 'mh-list-meta' },
          createEl('span', null, t('vaultSnapshots') + '：' + String((status.snapshots || []).length)),
          createEl('span', null, t('vaultLatest') + '：' + latestText),
        ),
        status.lastRestoredAt
          ? createEl('p', { className: 'mh-notice' }, t('vaultLastRestored').replace('{time}', new Date(status.lastRestoredAt).toLocaleString()))
          : null,
        createEl(
          'div',
          { className: 'mh-actions' },
          createEl('button', { type: 'button', className: 'mh-btn mh-btn-primary', disabled: busy, onClick: () => act('snapshot') }, t('vaultSnapshotNow')),
          createEl('button', { type: 'button', className: 'mh-btn', disabled: busy, onClick: () => act('verify') }, t('vaultVerify')),
          createEl(
            'button',
            {
              type: 'button',
              className: 'mh-btn',
              disabled: busy,
              onClick: () => {
                if (!confirming) {
                  setConfirming(true)
                  setNotice(t('vaultRestoreConfirm'))
                  return
                }
                setConfirming(false)
                act('restore')
              },
            },
            confirming ? t('vaultRestoreConfirm') : t('vaultRestore'),
          ),
        ),
        createEl(
          'div',
          { className: 'mh-subsection' },
          createEl('label', { style: { fontWeight: 620, display: 'block', marginBottom: '4px' } }, t('vaultDirEditTitle')),
          createEl(
            'div',
            { className: 'mh-actions' },
            createEl('input', {
              type: 'text',
              value: dirDraft,
              placeholder: t('vaultDirEditPlaceholder'),
              disabled: busy,
              style: { minWidth: '360px', flex: '1' },
              onChange: (event) => setDirDraft(event.target.value),
            }),
            createEl('button', { type: 'button', className: 'mh-btn', disabled: busy, onClick: () => act('set-dir', { dir: dirDraft }) }, t('vaultDirSave')),
          ),
          createEl('p', { className: 'mh-muted', style: { fontSize: '12px' } }, t('vaultDirEditHint')),
        ),
        notice !== '' ? createEl('span', { className: 'mh-notice', role: 'status' }, notice) : null,
        createEl(
          'details',
          { className: 'mh-subsection' },
          createEl('summary', { style: { cursor: 'pointer', fontWeight: 620 } }, t('prefsVaultSettings')),
          createEl(HubPrefsPanel, { t, keys: PREF_GROUPS.vault, intro: t('prefsVaultIntro') }),
        ),
      )
    }

    function HubSettingsTab({ t, hub }) {
      return createEl(
        'div',
        { className: 'mh-scroll' },
        createEl(
          'section',
          { className: 'mh-card' },
          createEl('h2', null, t('prefsTitle')),
          createEl('p', { className: 'mh-muted' }, t('prefsDesc')),
          createEl(HubPrefsPanel, { t, keys: PREF_GROUPS.general }),
        ),
        createEl(
          'section',
          { className: 'mh-card mh-card-gap' },
          createEl('h2', null, t('vaultTitle')),
          createEl(VaultCard, { t }),
        ),
        createEl(
          'section',
          { className: 'mh-card mh-card-gap' },
          createEl('h2', null, t('instructionsTitle')),
          createEl('p', { className: 'mh-muted' }, t('instructionsDesc')),
          createEl(InstructionsEditor, { t, hub }),
        ),
        createEl(
          'section',
          { className: 'mh-card mh-card-gap' },
          createEl('h2', null, t('statusTitle')),
          createEl(StatusCard, { t }),
        ),
      )
    }

    function MemoryHubPage(props) {
      const { t, hub } = props
      const [tab, setTab] = React.useState(() => {
        const pending = hubPendingTab
        hubPendingTab = null
        return pending && HUB_TABS.some(([key]) => key === pending) ? pending : 'memory'
      })

      React.useEffect(() => {
        const onNav = (event) => {
          const next = event && event.detail && event.detail.tab
          if (typeof next === 'string' && HUB_TABS.some(([key]) => key === next)) {
            hubPendingTab = null
            setTab(next)
          }
        }
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          window.addEventListener('dsh-memory-hub:navigate', onNav)
          return () => window.removeEventListener('dsh-memory-hub:navigate', onNav)
        }
      }, [])

      const bridge = typeof hub.getBridge === 'function' ? hub.getBridge() : null
      const panes = [
        createEl(
          'div',
          { key: 'memory', className: 'mh-pane', role: 'tabpanel', style: { display: tab === 'memory' ? 'flex' : 'none' } },
          createEl(hub.MemoryPage, hub.memoryProps),
        ),
        createEl(
          'div',
          { key: 'notes', className: 'mh-pane', role: 'tabpanel', style: { display: tab === 'notes' ? 'flex' : 'none' } },
          bridge
            ? createEl(hub.NotesPage, { bridge })
            : createEl('div', { className: 'mh-scroll' }, createEl('p', { className: 'mh-muted' }, t('notesUnavailable'))),
        ),
      ]
      if (tab === 'sessions') {
        panes.push(
          createEl(
            'div',
            { key: 'sessions', className: 'mh-pane', role: 'tabpanel', style: { display: 'flex' } },
            createEl(SessionsPanel, { t, hub }),
          ),
        )
      }
      if (tab === 'handoff') {
        panes.push(
          createEl(
            'div',
            { key: 'handoff', className: 'mh-pane', role: 'tabpanel', style: { display: 'flex' } },
            createEl(HandoffPanel, { t, hub }),
          ),
        )
      }
      if (tab === 'settings') {
        panes.push(
          createEl(
            'div',
            { key: 'settings', className: 'mh-pane', role: 'tabpanel', style: { display: 'flex' } },
            createEl(HubSettingsTab, {
              t,
              hub,
              onOpenNotes: () => setTab('notes'),
              onOpenMemory: () => setTab('memory'),
            }),
          ),
        )
      }
      if (tab === 'about') {
        panes.push(
          createEl(
            'div',
            { key: 'about', className: 'mh-pane', role: 'tabpanel', style: { display: 'flex' } },
            createEl(AboutPanel, { t }),
          ),
        )
      }

      return createEl(
        'div',
        { className: 'mh-root' },
        createEl(
          'header',
          { className: 'mh-top' },
          createEl('h1', { className: 'mh-title' }, t('title')),
          createEl(
            'nav',
            { className: 'mh-tabs', role: 'tablist', 'aria-label': t('title') },
            HUB_TABS.map(([key, label]) => createEl(
              'button',
              {
                key,
                type: 'button',
                className: 'mh-tab',
                role: 'tab',
                'aria-selected': tab === key,
                onClick: () => setTab(key),
              },
              t(label),
            )),
          ),
        ),
        createEl('div', { className: 'mh-body' }, panes),
      )
    }

    function registerMemoryHub(ctx) {
      ctx.effect(() => ctx.locale.register(HUB_NS, { zh: HUB_ZH, en: HUB_EN }), 'dsh-memory-hub: dictionaries')
      ctx.effect(injectHubCss, 'dsh-memory-hub: styles')
      const t = ctx.locale.bind(HUB_NS)
      const memoryT = ctx.locale.bind(memories.NS)
      const memoryFace = memories.memoryFace(ctx)
      const hub = {
        MemoryPage: memories.MemoryPage,
        memoryProps: Object.assign(
          { t: memoryT, renderHubPrefs: () => createEl(HubPrefsPanel, { t, keys: PREF_GROUPS.memory, intro: t('prefsMemoryIntro') }) },
          memoryFace,
        ),
        NotesPage: notes.NotesPage,
        SettingsPanel: notes.SettingsPanel,
        getBridge: notes.getBridge,
        currentCwd: memoryFace.currentCwd,
      }
      ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        key: HUB_PANEL_ID,
        locale: HUB_NS,
      }, (props) => createEl(MemoryHubPage, Object.assign({}, props, { hub }))))
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: HUB_PANEL_ID,
        order: 15,
        label: () => t('panel'),
        locale: HUB_NS,
      }, HubPanelIcon))
    }

    function startAutoHandoffWatch(ctx) {
      if (typeof fetch !== 'function' || typeof setInterval !== 'function') return
      let busy = false
      const tick = async () => {
        if (busy) return
        busy = true
        try {
          const res = await fetch('/api/memory-hub/handoff', { credentials: 'same-origin', cache: 'no-store' })
          if (!res || !res.ok) return
          const data = await res.json()
          const target = data && data.pending && data.pending.sessionId
          if (typeof target !== 'string' || target === '') return
          const ui = ctx.get && ctx.get('uiWorkspace') || ctx.uiWorkspace
          if (!ui || typeof ui.openSession !== 'function') return
          ui.openSession(target)
          await fetch('/api/memory-hub/handoff', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ action: 'consume', sessionId: target }),
          }).catch(() => {})
        } catch {}
        finally { busy = false }
      }
      ctx.effect?.(() => {
        const timer = setInterval(tick, 2000)
        if (timer && typeof timer.unref === 'function') timer.unref()
        return () => clearInterval(timer)
      })
    }

    // 从侧栏/任意入口打开会话也算「查看」：盯住主视图持有的会话 id，变化时上报一次。
    function startSessionViewWatch(ctx) {
      if (typeof fetch !== 'function') return
      let last = ''
      const report = () => {
        try {
          const store = ctx.sessions && ctx.sessions.list
          if (!store || typeof store.getSnapshot !== 'function') return
          const snapshot = store.getSnapshot()
          const rows = snapshot && snapshot.byId ? Object.values(snapshot.byId) : []
          const current = rows.find((row) => (row && row.retainedBy && row.retainedBy.mainView > 0))
          const id = current && typeof current.id === 'string' ? current.id : ''
          if (id === '' || id === last) return
          last = id
          fetch('/api/memory-hub/sessions/seen', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ sessionIds: [id] }),
          }).catch(() => {})
        } catch {}
      }
      ctx.effect?.(() => {
        let off = () => {}
        try { off = ctx.sessions.list.subscribe(report) ?? off } catch {}
        report()
        return () => { try { off() } catch {} }
      })
    }

    function apply(ctx) {
      memories.apply(ctx, { unified: true })
      notes.apply(ctx, { unified: true })
      startAutoHandoffWatch(ctx)
      startSessionViewWatch(ctx)
      registerMemoryHub(ctx)
    }

    return { inject: mergedInject, apply }
  },
})
