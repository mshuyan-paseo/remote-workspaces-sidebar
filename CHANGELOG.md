# Changelog

本文件是 `remote-workspaces-sidebar` 的唯一版本历史源；现行功能与架构见 [OVERVIEW.md](./OVERVIEW.md)，发布步骤见 [RELEASING.md](./RELEASING.md)。

## v0.13.1（2026-12-26）

### R153 手机端 UI v2 1:1 预览落地、默认隐藏搜索框与 R151 调度抽屉（2026-12-26，预发布版本保持 `0.13.0`，后续发版目标 `v0.13.1`）

> 242-RWS-r153，基于刚发布的 `v0.13.0` 精确基线 `0b269d8d8dda2132a721d98734d6f94087824c30`（`origin/main == origin/dev == v0.13.0^{commit}`），在仓外独立克隆新建分支 `feat/r153-mobile-ui-v2-and-scheduler-drawer`；仅推送该功能分支，不改正式仓、不发版/不升级插件/不重启 Paseo，`package*.json`、`paseo-plugin.json`、`shared/private-text-redaction.ts`、`tests/path-redaction-vectors.json`、`scripts/*` 全部未改。

- **资源条迁入同一浅灰区块并改为克制排版摘要**：`client/host-resource-bar.tsx` 的 `MobileHostResourceBar` 背景由 `surface0` 改为 `theme.colors.surface1`，顶部零边框、底部仅 1px `colors.border`。收起态左右 16px 内边距、`minHeight:34` 紧凑视觉 + 上下 5px 无形 `hitSlop`（有效触控高 ≥44）；彻底移除 `●` 深绿状态点，改为淡灰 12.5px/400 短名 + 13px/500 `tabular-nums` 数字与淡灰 400 斜杠，正常态 `foreground`、仅主机峰值 ≥65% 暖琥珀（`statusWarning`）、≥85% 柔红（`statusError ?? statusDanger`）；`cpuReady:false` CPU 文本保持 `--`，不伪造 0%。保留 12px 芯片间距、混合字重实测宽度预算、最多 4 枚、5+ 主机/超宽短名尾部 `+K`、`aria-expanded` 与 `accessibilityState={{ expanded }}`。展开态仍在该 `surface1` 区块内，顶部 1px 分割线，每台主机 28px 极简单行：左侧 13px/500 主机名单行尾部省略且 `flexGrow:1,flexShrink:1,flexBasis:0,minWidth:0`，右侧 `flexShrink:0` 显示 `CPU 38% 内存 59% ›`（按各自阈值着色；`cpuReady:false` 诚实 `—`），整块点击打开详情抽屉；无圆点、无三行大绿条。
- **筛选工具栏恢复 v0.12.9 紧凑胶囊**：撤销 R140 对 `client/host-tree-view.tsx` 的 `ToolbarChip` 与 `host-tree-collapse-all` 的 `minWidth/minHeight:44` 视觉撑高。`ToolbarChip` 恢复 `height:26,paddingHorizontal:8,paddingVertical:4,borderRadius:6,borderWidth:1,fontSize:12`，激活 `surface2`+`foreground`+600、未选透明+`foregroundMuted`+400，配 `hitSlop={ top:9,bottom:9,left:4,right:4 }`；折叠/展开全部按钮恢复 26×26 圆角 6 居中，配 `hitSlop` 四向 9。保留 R154 的 `flexWrap:"nowrap"` 外层、左侧 `flex:1,minWidth:0` 横向 `ScrollView` 与右侧固定 `flexShrink:0` 结构；真实 Edge 粗指针 320–430 单行，375/390/430 五芯片免滚全可见，320/360 仅内部横滚。R140 旧测试仅将这两类控件断言更新为视觉 24..30px + 无形 hitSlop 有效命中区 ≥44，独立行/按钮 ≥44 断言保留。
- **顶部搜索框默认隐藏、设置可按需恢复**：`shared/preferences.ts` 新增 `showSearchBar: z.boolean().default(false)` 与 `PreferenceChange` `{ type:"showSearchBar"; value:boolean }`；`HostTreeSidebarView` 仅 `prefs.showSearchBar===true` 时渲染搜索框，默认零节点零高度，`searchTerms` 按空处理并在关闭时清空隐藏查询，绝不残留隐形过滤态，重新开启查询为空；`client/settings-screen.tsx`「显示」新增 `SettingsSwitch`「显示顶部搜索框」（默认关，提示「默认隐藏侧边栏顶部搜索框以节省空间；开启后恢复显示」），保存经 `applyPreferenceChange` 携带当前 revision。既有搜索/目录匹配测试显式开启 `showSearchBar:true` 后保留全部匹配、清空按钮与自动展开逻辑。
- **满宽双列详情抽屉 + R151 多机调度 RPC（旧 CHO 优雅降级）**：`client/host-resource-monitor.ts` 以描述符只读 CHO 共享池可选 `invokeView`/`invokeControl`，对在线主机调用 `cross-host-orchestrator.get-orchestrator-view` input `{}`，按真实 CHO R151 `shared/scheduler.ts @ d413f0e` 精确 strict schema 本地校验（顶层 `version:1/role/generatedAt/doorbellPaused/summaryLine/hosts[]/doorbells[]`；主机 20 键全部 nullable/整数/枚举边界与 trim；门铃 6 键长度/armedAt；未知键/缺失/Proxy fail-closed）。仅 `role==="controller"` 有效视图参与并按 `serverId` 字典序确定性发现主控；旧 CHO 无 `invokeView`/RPC 报错/畸形/仅 worker/控制机离线时 `orchestratorView=null`，继续用 `get-host-resources` 逐机采样静默降级。`set-scheduler-control` 严格校验 `{action:"set_paused",paused:boolean}` 与 `{action:"cancel_doorbell",controllerAgentId,waitKey}`（trim/长度），仅路由已发现控制机；`controlPending` busy 状态拒绝并发重入；超时/拒绝/畸形响应保留旧视图并只暴露固定中文脱敏提示（绝不带原始异常/路径/令牌）；成功返回值再次校验后原子替换权威视图，`viewEpoch` 保证更早开始的慢刷新不能回滚控制结果。`client/host-resource-bar.tsx` 抽屉按批准预览重设计：`surface1` 顶角 20px 顶边 hairline，36×4 grabber，标题「主机资源与调度」/降级「主机资源详情」，仅视图存在显示 28px 暂停/恢复胶囊与 28px 圆形 ✕；`surface2` 圆角 10px 调度总览条逐字渲染服务端单源 `summaryLine`；仅 `doorbells.length>0` 渲染等待区（label + filterSummary + 24px 取消按钮，无挂铃零空白）；每台主机一张满宽 `surface0` 圆角 12px 细边框卡片：7px 状态微点 + 13px/600 单行省略主机名 + 柔和状态徽标（有视图用服务端 `statusText`/`statusTone`：ok 绿/cool accent/busy 琥珀/warn 柔红/controller·offline 中性灰；降级仅 `containerCapped` 标中性「容器限额」，移除「容器限额：是/否」整行），下排 `flexDirection:"row",gap:12` 左右 50/50 列：CPU/内存标题行标签 11px + 加粗 12.5px 百分比（不可用 `—`），4px 细进度条（正常前景中性、≥65 琥珀、≥85 柔红、未就绪灰空），淡灰 10.5px 子行 `formatHostCpuCardUsage`（`cpuReady:false`→「采样中…」；ready 但 used null→「已用 — / 共 N 核」；真实 0→`0.0 / N 核`）与 `formatHostMemCardUsage`（`X.X / Y.Y GB`）；底部单行左 `surface2` 圆角 8 分段周期选择器（5s/10s/15s/30s 各 height30、选中 `surface0` 白卡 + 12px/600、显式 `aria-selected`/`accessibilityState.selected`），右 height34「手动刷新」。真实 Edge 390×844 浅/深计算样式与交互全过，零重叠/零溢出/零裁剪/零 console/page error。
- **验证与证据（均仓外不入 Git）**：先红后绿——在未改 `0b269d8d` 上新增 `tests/r153-host-resources-scheduler.test.mjs` 9/9 红、`tests/ui-structure/r153-mobile-ui-v2.test.ts` 7/7 红、真实 Edge `tests/browser/r153-mobile-ui-v2.test.mjs` 2/2 红，红基线 `artifacts/work-242-rws-r153/logs/red-baseline.log`；实现后三组全绿，旧测试仅按新设计同步预期（`tests/r149-host-resources.test.mjs` 芯片间距 8→12；`tests/ui-structure/r149-mobile-resource-bar.test.ts`、`tests/browser/r149-mobile-resource-bar.test.mjs` 改为新视觉下保留边界/长名/+K/CPU 未就绪/降级覆盖；`tests/browser/r154-toolbar-single-line.test.mjs` 与 `tests/browser/ui.test.mjs` R140 R3 改为紧凑视觉+hitSlop，其余既有测试显式 opt-in 搜索）。全套门禁：`typecheck`、`build:check`、`check-host-compile --managed-install`、`npm test`（主单测 + UI 结构 + `CA_BROWSER_CHANNEL=msedge` 真实 Edge `verify:ui`）、`check-requirements`、`check-docs`、`check-log-sanitize` 全绿；真实 Edge 截图 `artifacts/work-242-rws-r153/screenshots/r153-390-{light,dark}-{collapsed,expanded,drawer-full,drawer-degraded}.png` 与 `r153-390-light-search-enabled.png`，详版报告 `artifacts/work-242-rws-r153/report-242-RWS-r153-r1.md`。需求同步见 `REQUIREMENTS.md` REQ-20（并修订 REQ-16/18/19 旧口径与绑定）与 `OVERVIEW.md`。

### R153 r2 X-01 根治——有界字符串统一按 Unicode 码点计数，对齐 CHO v0.11.0 Zod 4.6.7 上限（2026-12-26，基于 `ea3375e13c093300ad423cfa52bf0e1e7482ad4c` 追加单笔提交，预发布版本保持 `0.13.0`）

- **根因与修复**：已正式发布的 `cross-host-orchestrator v0.11.0`（`fa9421dc`）使用 Zod 4.6.7 `z.string().max(N)` 与 `Array.from(...).slice(0, maxChars)`，上限按 **Unicode 码点数**计算；RWS `client/host-resource-monitor.ts` 的 `boundedTrimmedString` / `rawBoundedString` 原用 JS UTF-16 `.length`，含 astral 字符（如 61 个 `😀`：码点 61≤120、UTF-16 长度 122>120）的合法 CHO 输出会被整视图误拒并降级。现统一收敛到单一 `unicodeCodePointLength(value) = Array.from(value).length`：`boundedTrimmedString` 先 `trim()` 再按码点数校验 min/max；`rawBoundedString` 按码点数校验并原样返回；`summaryLine`/`generatedAt` 非空下限同口径。无单字段特判。
- **覆盖范围**：R151 全部 10 个有界字符串字段——`hosts[].serverId`(200)/`hosts[].label`(120)/`hosts[].statusText`(120)、`doorbells[].waitKey`(64)/`doorbells[].controllerAgentId`(200)/`doorbells[].controllerTitle`(120)/`doorbells[].label`(80)/`doorbells[].filterSummary`(300)、`set-scheduler-control` `cancel_doorbell.controllerAgentId`(200)/`waitKey`(64)；同一 helper 的 `get-host-resources` 有界串 `serverId`(200)/`hostname`(255)/`platform`(32) 同步按码点校验。`summaryLine`/`generatedAt`/`error` 等无上限字符串保持接受任意 astral 原文，空串仍按非空约束拒绝。
- **验证**：先红后绿——在未改生产码 `ea3375e1` 上新增 `tests/r153-r2-unicode-string-bounds.test.mjs` 14 条（13 个有界字段逐一 astral 码点 `=== max` 接受[UTF-16 长度为 2×max] / `=== max+1` 拒绝 + 1 条其余无上限字符串），红基线真实结果 `tests 14 / pass 1 / fail 13`（全部 13 个有界字段转红，唯一通过的是无上限对照），日志仓外 `artifacts/work-242-rws-r153/logs/r2-red-baseline.log`；修复后定向 **14/14 绿**。经 `node E:\ai-workspace\杂项\paseo-plugins-repos\scripts\test-scheduler.mjs run --label rws-r153-r2 -- ...` 调度跑全套门禁：`typecheck`、`build:check`、`check-host-compile --managed-install`、`npm test`（主单测 1576/1576 含新增 14、UI 结构 48/48、真实 Edge 68/68）、`check-requirements`、`check-docs`、`check-log-sanitize` 全部 exit 0 / 0 fail / 0 skipped。证据与 r2 报告 `report-242-RWS-r153-r2.md` 均仓外不入 Git。

### R153 r3 X-02 根治——get-host-resources 精确镜像 CHO v0.11.0 19 键快照（2026-12-26，基于 `1dc9643938aa903f92d99025528305730669939a` 追加单笔普通提交，预发布版本保持 `0.13.0`）

- **根因**：已正式发布的 `cross-host-orchestrator v0.11.0`（`fa9421dc5e621ec2322a843a050de15a1e78dd0f`）在 `shared/host-resources.ts:37,50,52` 为 `get-host-resources` 输出新增可选 nullable 字段 `cpuAvg60s`、`runningCount`、`dshRunningCount`，且 `server/host-resources.ts:941-960` 始终构造 19 键快照；RWS `client/host-resource-monitor.ts` 的 `SNAPSHOT_KEYS` 仍为旧 16 键，strict unknown-key 把真实 v0.11.0 输出整份判 null，`HostResourceMonitor` 无 `samples`，手机资源条/展开态/抽屉整块 `return null` 消失。
- **修复（精确契约镜像 `fa9421dc:shared/host-resources.ts` 全部字段）**：只读核对已发布官方源后，`HostResourceSnapshot` 增加可选字段 `cpuAvg60s?: number|null`、`runningCount?: number|null`、`dshRunningCount?: number|null`；`SNAPSHOT_KEYS` 扩为 19 键。`parseHostResourceSnapshot` 对三字段逐条镜像 Zod 4.6.7：
  - `cpuAvg60s`：缺省 / 显式 `undefined` / `null` 接受；有限数且在闭区间 `[0,1]` 接受（含 0/1/小数）；越界（-0.0001/-0.1/1.0001/1.5）、`NaN`/`±Infinity`、字符串/布尔/对象/数组/bigint 拒绝。
  - `runningCount`、`dshRunningCount`：缺省 / 显式 `undefined` / `null` 接受；安全非负整数且在闭区间 `[0, 1_000_000]` 接受（0/1/1_000_000 等）；负数、小数、`1_000_001` 及以上、超安全整数、`NaN`/`±Infinity`、字符串/布尔/对象/数组/bigint 拒绝。
  - 旧 CHO v0.10.1 **16 键**（三键缺省）继续接受，输出保持恰好 16 个自有键（不注入 undefined/null）；新 CHO v0.11.0 **19 键**全值/全 null/混合/显式 undefined（输出保留显式 undefined 自有键，对齐 Zod optional）均接受并返回冻结副本；严格未知键保持——合法 19 键再加第 20 个未知键或旧 16 键+未知键仍整份拒绝；顶层 Proxy 继续 fail-closed。
- **消费路径核查**：全仓 `HostResourceSnapshot` 生产消费者为 `parseHostResourceSnapshot`（唯一构造）→ `HostResourceMonitor.refresh` 产出 `samples` → `client/host-resource-bar.tsx` 的摘要格式化/展开行/双列卡片；`readyCpuPercent`/`readyMemPercent`、`formatHostCpuCardUsage`/`formatHostMemCardUsage`、`hostResourceSeverity`、卡片 `containerCapped` 与调度视图合并均只读取原有必填字段，不枚举键集合，新增可选字段安全透传且不影响 `cpuReady:false`/used null 等既有诚实语义。`tests/ui-structure/r153-mobile-ui-v2.test.ts` 与 `tests/browser/r153-mobile-ui-v2.test.mjs` 夹具升级为真实 19 键形状（旧 `r149-*` 测试继续覆盖 16 键旧 CHO）。
- **先红后绿**：未改生产码 `1dc96439` 上新增 `tests/r153-r3-cho-v011-snapshot.test.mjs` 10 条 + `tests/ui-structure/r153-r3-cho-v011.test.ts` 2 条，红基线真实结果纯模型 `tests 10 / pass 4 / fail 6`、UI 结构 `tests 2 / pass 0 / fail 2`（日志 `artifacts/work-242-rws-r153/logs/r3-red-baseline.log`；旧代码拒绝全部 19 键，兼容/非法拒绝守卫基线已通过）。修复后定向纯模型 **10/10**、UI 结构 **2/2** 全绿；经 `test-scheduler.mjs run --label rws-r153-r3` 全套门禁：`typecheck`、`build:check`、`check-host-compile --managed-install`、`npm test`（主单测 1586/1586 含新增 10、UI 结构 50/50 含新增 2、真实 Edge 68/68）、`check-requirements`（`bindings 354→366`）、`check-docs`、`check-log-sanitize` 全 exit 0 / 0 fail / 0 skipped。证据与 `report-242-RWS-r153-r3.md` 均仓外不入 Git。

## v0.13.0（2026-12-26）

> 242-RWS-r147-r149（同批 `rws-v0.13.0`）未发版变更，基于 `v0.12.10` `e53a6093cb213fe7f936cc9f7af7714083cc6c81`；仅功能分支 `feat/r147-r149-qa-and-mobile-bar`，版本号保持 `0.12.10`。

### R147 会话状态统一「待查看」与 Workbench QA v1 权威契约（2026-12-26，版本号保持 `0.12.10`）

- **统一权威契约**：新增零静态依赖纯模块 `client/session-workbench-qa.ts`，严格解析 `agent.metadata["session-workbench-qa"]` v1 顶层 `version/agentId/revision/nextSeq/archivedAt/updatedAt/review/topics`；`agentId` 必须严格等于所在 agent `id`，`archivedAt` 非 null 不提升，`review.items <= 40`、`topicId` 唯一且匹配 `qa-[1-9]\d{0,8}`、未知键/原型污染/访问器/任意位置 JS Proxy 全部 fail-closed 且零 trap。
- **实时重算**：`pending = awaitingExpiresAt !== null && awaitingExpiresAt > now`；否则 `unreadAssistant === true` 计未读；`actionable = pendingCount + unreadCount > 0`；`earliestExpiresAt` 取所有仍有效 `awaitingExpiresAt > now` 的最小值。纯蓝未读永不排到期；到期后仍 `unreadAssistant=true` 保持橙待查看，无未读恢复原官方桶。
- **优先级硬不变量**：`metadata["session-workbench-qa"]` 自有键存在（含显式 `null`/`undefined`）即只信新契约，合法空为权威无待办；损坏/错属/Proxy 一律 fail-closed 且绝不回落 legacy。仅当新键完全 absent 时回退 R140 严格 `session-workbench-choices` + R122 旧 `session-workbench-qa-answers`（仅 `read:false`）。
- **完整/轻量权威与到期**：`client/official-agent-state.ts#hasWorkbenchReview` 驱动完整快照；`OfficialAgentStateDirectory` 单一 expiry timer 同时追踪完整与轻量 review 的最早有效 awaiting；`client/session-model.ts` 轻量 wire 新增可选 `workbenchReview: {source:"qa-v1"|"legacy", items:[{unreadAssistant, awaitingExpiresAt}]}`（绝不带 topicId/title/正文/card payload；新键 present 即使空 items 也带 `source:"qa-v1"`），`decodeSessionSnapshot` 严格边界校验、畸形摘要 fail-closed 忽略但行可用；`decorateSessionStates` 沿用 `isCompleteSnapshotAuthoritative`，任意橙/蓝 actionable 提升至官方 `needs_input`（保持原橙色 `theme.colors.statusWarning`、badge/tint/计数/排序，不新增第七桶）。
- **文案统一**：`session-model.ts#SESSION_STATUS_LABELS.needs_input` 与 `tree-model.ts#STATUS_GROUP_LABELS.needs_input` 统一为「待查看」；`STATUS_GROUP_LABELS.attention` 改为「有新结果」，绿色 `statusSuccess` 与语义/计数不变；清理旧「需处理」「等待输入」「待确认」可见状态文案并更新受影响测试。

### R149 手机端顶部无缝融合多机资源条（2026-12-26，版本号保持 `0.12.10`）

- **显示边界**：仅在原生移动端 / compact / 窄视口（≤640px）由 `client/host-tree-view.tsx` 的 `HostTreeSidebarView` 最顶部、搜索框上方直接渲染 `client/host-resource-bar.tsx`，与官方额度条同 `theme.colors.surface0`、无卡框无标题无「▾」；PC 宽屏桌面 1280/1920 不渲染也不轮询（由 CHO 底栏负责，零重复）。
- **精确数据契约**：新增 `client/host-resource-monitor.ts`；读取 CHO 在 `Symbol.for("paseo.plugin.cross-host-orchestrator.host-resources-pool.v1")` 注册的各在线主机只读执行器（各执行器调用公开 RPC `cross-host-orchestrator.get-host-resources` input `{}`），本地按 strict output 逐字段校验（含 `serverId` 归属与 `capacityState` 枚举）；未装 CHO / RPC 报错 / 畸形输出 / 超时（默认 4s）单机优雅降级，全部不可用则静默隐藏不占空间、不弹错误。
- **默认收起单行摘要**：`●公 44/68 ●家 18/51 ●本 72/88 ●笼 --/51` 四机单行；`公司-pc→公`、`家-pc→家`、`公司-笔记本→本`、`cage/公司-pc-cage→笼`，未知主机取前 1-2 字且冲突升级保持唯一；彩色状态圆点按当前 CPU/内存峰值着色（绿/橙/红取宿主 `statusSuccess/statusWarning/statusError`，Paseo 主题无 `statusError` 时取 `statusDanger`）；`cpuReady===false` 显示 `--/内存%` 绝不伪造 `0%`。
- **零误触交互**：点击顶部摘要行展开/收起实时明细（内存态记忆偏好）；展开区无单独「详情」按钮行，整块为同一可按区域，点击任意位置弹出底部详情抽屉/弹层（显示各机完整核数/内存已用与总量 `7.0/16核 · 17.5/32G`、`容器限额：是/否`、5s/10s/15s/30s 刷新周期切换、手动刷新与关闭）；移动端所有触控目标 ≥44px，390px 下零横向溢出零裁切。
- **轮询生命周期**：默认前台 10s，可切换 5s/10s/15s/30s 并记忆；仅组件挂载、移动端生效且页面可见时轮询，组件卸载/页面隐藏立即清定时器并取消代际，迟到响应/超时后迟到结果永不发布；偏好严格内存态，零磁盘/日志写入。
- **R148 审查 4 条 UI 防坑并入（2026-12-26）**：① 顶部单行摘要按容器实测宽度（内层行 `onLayout`）与每个芯片真实视觉宽度（浏览器 Canvas 2D `measureText` 继承宿主字体 + 原生确定性逐码点估算，含 CJK 两字冲突短名 `零三/零四`）做容量预算，最多 4 枚，4 台常规全展示，5+ 台或超宽短名尾部折叠为紧凑 `+K` 徽标（不在摘要渲染被折叠主机），390px 零横向溢出；冲突短名优先 CJK 两字 token，避免落入 `p/pc` 等泛化 ASCII 尾段。② 展开行主机名 `<Text>` 强制 `flexShrink:1,minWidth:0,numberOfLines:1,ellipsizeMode:"tail"`，父行 `minWidth:0`，右侧已用/总量指标 `flexShrink:0`，未知超长中英文名尾部省略零溢出。③ `formatCpuUsedTotal` 对 `cpuUsedCores===null`（即使 `cpuReady===true`）绝不拼出 `0.0/16核`：就绪时回退「采样中…」并保留真实 CPU 百分比（抽屉 `CPU：采样中… · 37%`），未就绪保持 `--/N核`；真实 `0` 仍显示 `0.0/N核`。④ 摘要切换行 `accessibilityState={{expanded}}`、周期按钮 `accessibilityState={{selected}}` 继续由真实 Edge `aria-expanded`/`aria-selected` 断言覆盖。

### 验证（2026-12-26）

- 先红后绿：首轮新增 `tests/r147-workbench-qa.test.mjs`（13 条）、`tests/r149-host-resources.test.mjs`（9 条）、`tests/ui-structure/r149-mobile-resource-bar.test.ts`（5 条）、`tests/browser/r149-mobile-resource-bar.test.mjs`（真实 Edge 5 条），在未改生产代码的 `e53a6093` 上先跑红基线（仓外 `artifacts/work-242-rws-r147-r149/logs/red-baseline.log`）。R148 4 条 UI 防坑并入时先追加边界用例：`tests/r149-host-resources.test.mjs` 增至 10 条（短名 CJK 冲突、实测宽预算 4/5+/超宽 `+K`、null used cores 采样中回退）、UI 结构增至 6 条（5 机折叠 + 展开截断属性）、真实 Edge 增至 7 条（390px 5 机折叠含 `零三/零四`、超长中英文名尾部省略 + `cpuReady:true && cpuUsedCores:null` + `aria-expanded/aria-selected`），在实现前落盘红基线 `logs/red-baseline-r148-reminders.log`（单元 7/10、UI 结构 4/6、Edge 0/2），实现后全部转绿；证据日志与真实 Edge 390px 截图（含 `r149-390-5hosts-folded.png`、`r149-390-boundary-expanded.png`、`r149-390-boundary-drawer.png` 等）均在仓外同目录（不入 Git）。

### R147/R149 r2 审查阻断根治（2026-12-26，基于 `dbf0cc142a94a77b8f2f030175c08276567f5e24`，版本号保持 `0.12.10`）

- **R147-01 访问器/getter 零执行**：`client/session-workbench-qa.ts` 全面改为 `Object.getOwnPropertyDescriptor` 先核实自有可枚举数据属性（`"value" in desc && desc.get === undefined && desc.set === undefined && desc.enumerable === true`）后读取快照值；`metadata`、根快照 `status/id/archivedAt/metadata`、`doc`、`review`、`items` 及每个数组索引/嵌套 `topics`、甚至 legacy `session-workbench-qa-answers` 文档与条目均不再执行任何 getter；发现访问器即整档 fail-closed，零副作用、不提升、不编码进 wire、不回落 legacy（含旧错误正例改为负例：带副作用 item getter 被拒且调用次数 0）。
- **R147-02 严格普通对象/纯数组**：仅接受 `!Proxy && !Array.isArray && prototype ∈ {Object.prototype,null}` 的普通对象与 `!Proxy && Array.isArray && prototype === Array.prototype` 的纯数组；`Reflect.ownKeys` 审核全部自有键（含不可枚举与 Symbol）：对象仅白名单内可枚举数据属性，数组仅标准 `0..length-1` 可枚举数据索引 + `length`；任何非普通原型、class/Array 子类、隐藏/额外属性、Symbol、访问器、稀疏洞或非枚举索引一律拒收。模块初始化捕获 `Object.prototype`/`Array.prototype` 原始自有键与可枚举基线，运行期任一原型新增键（字符串或 Symbol、含不可枚举）或可枚举性被污染时新契约与 legacy 摘要编码全部 fail-closed；legacy choices 仅在根/metadata 经描述符审核为干净 plain 对象且新键 absent 时才允许走 R140 路径。
- **R147-03 畸形轻量 wire 哨兵**：`client/session-model.ts` 解码时以自有键存在性为准：`workbenchReview` 自有键存在但畸形（含显式 `null`、错误 source/items、非法/越界字段、超上限、未知键）⇒ 行保留 `workbenchReviewStatus:"invalid"` 且不产出可用摘要；`decorateSessionStates` 与 `OfficialAgentStateDirectory`（`LightSessionPendingState.workbenchReviewStatus`，由 `host-tree-view.tsx` 传递）见哨兵一律不提升 `needs_input`、不排 expiry、不回落同一 wire 的 `pendingChoices`；仅当新键完全 absent 时旧 `pendingChoices` 兼容路径才生效。合法摘要不带哨兵，正常提升/排定时器。
- **R149-01 CPU 未就绪优先级**：`formatCpuUsedTotal` 先判 `cpuReady !== true` → 无论 `cpuUsedCores` 为 `7`、`0` 或 `null` 均返回 `--/N核`，仅 `cpuReady===true` 且有限数值才显示精确 `X.X/N核`（真实 0 仍 `0.0/N核`，ready 但 null 仍 `采样中…`）；新增 `formatCpuDetailUsage` 供详情抽屉使用：未就绪或采样中一律 `采样中…`，绝不显示 `7.0/N核`、伪造 `0.0/N核` 或展开行占位 `--/N核`，CPU 百分比/进度条对未就绪样本保持 `--%`/空。
- **审查建议闭合**：legacy `qa-answers` 与答案条目 getter 零执行且严格拒收；legacy `workbenchReview` 摘要上限放宽到 512 项并保持 QA v1 ≤40，41+ 条 legacy unread 答案在完整路径、轻量 wire、解码、提升与定时器口径完全一致（41 unread 均 actionable，不截断为 40，纯蓝不排定时器）；CHO 执行器池逐条以自有数据描述符读取并独立 `try/catch`，损坏 Proxy/抛错 getter/null 不抛同步异常、不执行 getter、不影响健康条目；已打开的资源详情抽屉不再因 `samples` 数量瞬时波动自动关闭，恢复采样后保持打开直至用户关闭或离开移动布局。

### R154 手机端侧边栏工具栏永久单行不换行（2026-12-26，用户 iPhone `v0.12.10` 真机回归）

- **根因**：`client/host-tree-view.tsx` 工具栏外层原为 `flexWrap:"wrap"` 且右侧全部折叠/展开按钮与 5 个筛选排序芯片同一普通行流；390px 粗指针下芯片（各 ≥44px 触控）与右侧 44×44 按钮总宽超出栏宽，按钮掉到第二行。
- **修复**：外层改为 `testID="host-tree-toolbar"`、`flexDirection:"row", alignItems:"center", flexWrap:"nowrap", gap:4` 的严格单行；5 个芯片 + 分隔线放入 `testID="host-tree-toolbar-scroll"` 横向 `ScrollView`（`horizontal`、`showsHorizontalScrollIndicator={false}`、`style:{flex:1,minWidth:0}`、`contentContainerStyle:{flexDirection:"row",alignItems:"center",gap:4}`）；`ToolbarChip` 水平内边距收紧为粗指针 6 / 细指针 4，粗指针继续 `minWidth:44,minHeight:44`；右侧全部折叠/展开按钮 `testID="host-tree-collapse-all"` 位于 ScrollView 之外最右、`flexShrink:0`，粗指针保持 `minWidth:44,minHeight:44`、细指针紧凑 padding4。375/390 粗指针 5 芯片 + 右侧按钮无需横向滚动即可同屏单行完整显示；320 及更窄可横向平滑滚动，240/280/320 细指针桌面窄栏保持单行（300px 默认桌面宽度亦全可见无重叠、需要时可横滚）；页面/frame 零横向溢出、零重叠。
- **测试宿主同步**：`tests/browser/host.jsx` 的 `ScrollView` 按 RN 语义支持 `horizontal`（真实 `overflow-x:auto; overflow-y:hidden; flexDirection:row`、内容行布局、`data-horizontal`/指示器属性），垂直既有行为不变。

### r2 验证（2026-12-26）

- 先红后绿：在未改生产的 `dbf0cc142a94a77b8f2f030175c08276567f5e24` 上落盘 `logs/r2-red-baseline.log`：新增 `tests/r147-r2-blockers.test.mjs` 4 条全红（R147-01 getter 被执行/提升、R147-02 class-instance 等被接受、R147-03 无 invalid 哨兵并回落、legacy 41 项被丢弃）；`tests/r149-host-resources.test.mjs` 8/10（R149-01 未就绪 used=7 仍显示核数、损坏池条目同步抛错）；R149 UI 结构 6/7（抽屉被瞬时波动关闭）；真实 Edge R149-01 边界 0/1、R154 新文件 0/2（缺单行工具栏结构）。
- 修复后全套门禁与真实 Edge 证据在仓外 `artifacts/work-242-rws-r147-r149/logs/`（最终日志 `r2-final-*.log`、证据目录 `evidence-edge-r2-final/`，不入 Git）。

### R145 真实权威契约对拍追补（2026-12-26，session-workbench `feat/r145-qa-v3-panel` `166c0a3d0ac4beae3f9dc37399666921cb4eb440`，版本号保持 `0.12.10`）

- **真实权威源**：在仓外拉取并检出真实 `session-workbench` R145 `166c0a3d0ac4beae3f9dc37399666921cb4eb440`，逐行核对 `shared/qa-contract.ts#projectQaReview`、`effectiveReviewOfDoc`、`qaReviewSchema`、`qaReviewEnvelopeSchema` 与 `tests/fixtures/qa-canonical-vectors.json`（`digest: sha256:7e3ffe3e0b464ee437bfbd3f23806bc8a948a5c09b6d0ab6677ba869aa71e1c6`）。真实 oracle 在 34 时间/边界用例上 34/34 与 fixture expected 一致。
- **`client/session-workbench-qa.ts` 按真实语义纠偏**：新增导出 `projectQaReview(raw, expectedAgentId, now)`（与真实函数同名、同参数、同六字段 `EffectiveReview` 输出含 `alertRevision`）及 `ProjectedQaReview` 类型；继续零 Node 静态依赖、全描述符读取。① 严格校验 envelope：顶层仅 8 个白名单键、`version:1`、`agentId` 符合真实 `qaAgentIdSchema`（1..256、无首尾空白、ASCII `^[A-Za-z0-9][A-Za-z0-9._:-]*$`）、`revision` 安全非负整数、`nextSeq` 0..999_999_999、`archivedAt` 安全非负整数|null、`updatedAt` 安全非负整数；② 完整对齐 `qaReviewSchema`：各计数 0..40、`items` ≤40 且项为有效 `topicId`/boolean/安全非负整数|null、**禁止非可处理项（`unreadAssistant:false && awaitingExpiresAt:null`）**、`actionableCount === pendingCount + unreadCount === items.length`、`pendingCount===0 ⇒ earliestExpiresAt===null`、topicId 唯一；③ **实时结果改由 `doc.topics` 派生**而非 stored `review.items`：任意 `now` 下 `pending := awaiting !== null && awaiting.expiresAt > now`，否则 `unreadAssistant === true` 计 unread，`earliest` 取 pending 最小 expiresAt，`alertRevision` 沿用 envelope 校验后的 `review.alertRevision`；因此 stored review 过期/与 topics 不一致时以真实 oracle 的 topics 派生结果为准；④ **消费者 envelope-only 容忍面**：`emoji-title-49-over-limit`、`too-many-active-topics`（31 pending）、`topic.revision` 超 `maxTopicSeq`、重复 `cardBinding.cardId/callId` 等私有大文档 schema 违规在真实 `projectQaReview` 中仍被投影（fixture `fullSchemaValid:false` 但 expected 非 null），本镜像同样接受并输出真实计数；⑤ **archived 语义**：`archivedAt !== null` 时 `projectQaReview` 返回 `null`（不是权威空）；`summarizeWorkbenchReview` 不再把已归档文档编码成 `{source:"qa-v1",items:[]}`，而是不产出摘要且仍抑制 legacy choices；⑥ 轻量 wire 摘要改由 topics 的 awaiting/unread 实时投影派生，`parseWorkbenchReviewSummary` 同步拒绝非可处理摘要项；完整/状态/摘要/编码/解码/装饰全链路与真实 oracle 同语义。
- **保留更严格安全边界**：真实 oracle 的 `JSON.stringify/parse` 归一化会触发 getter/toJSON；本镜像拒绝任何访问器/Proxy/Symbol/不可枚举键/自定义原型且零执行，`tests/r147-workbench-qa.test.mjs` 与 `tests/r147-r2-blockers.test.mjs` 的 getter/Proxy 全量零 trap/零调用回归继续通过。既有测试夹具已改为真实 writer 一致的 `topics` 与算术自洽 `review`，原“stale review.items 直接驱动”断言改为 R145 topics 实时派生；归档编码预期改为 fail-closed 无摘要。
- **对拍测试固化**：将真实 `166c0a3d` 的 `tests/fixtures/qa-canonical-vectors.json` 原字节引入 `tests/fixtures/qa-canonical-vectors.json`（SHA-256 `43B8A788E8E337ADB1BAFA81A546F18A66DAB44AD0D369DCC61B07194641FE4D9`），新增 `tests/r145-qa-canonical-parity.test.mjs` 2 条：digest 校验 + **34/34** `projectQaReview` 深度精确相等（含 `alertRevision`）及 complete status/has、light summary/wire/decode/decorate 全链路一致；另 7 项漂移探针（review/topics 不一致双向、emoji49、31 active、revision 越界+重复 cardBinding、archived）与真实 oracle 仓外实测 7/7 MATCH；fixture legacySamples 4 项布尔口径 4/4 一致。

### r3 终核 4 项精准阻断封箱（2026-12-26，基于 `18520b9953e3b3b82e82274b47e9159d1e436fdc`，版本号保持 `0.12.10`）

- **R149-02 真实 RNW DOM ARIA**：真实 `react-native-web@0.21.2` 只透传显式 `aria-*`，不映射 `accessibilityState`。`client/host-resource-bar.tsx` 摘要按钮保留 `accessibilityState={{expanded:!collapsed}}` 并显式 `aria-expanded={!collapsed}`；抽屉刷新周期按钮保留 `accessibilityState={{selected}}` 并显式 `aria-selected={selected}`。测试宿主 `tests/browser/host.jsx` 的 `Pressable` 彻底删除把 `accessibilityState.expanded/selected` 伪映射成 `aria-*` 的失真代码（第699行改为仅透传显式 `"aria-expanded"`/`"aria-selected"` props）；同时为 `client/host-tree-view.tsx` 既有依赖真实 DOM `aria-expanded` 的空闲行开关/工作区开关/会话箭头补显式 `aria-expanded`，真实 Edge R149（展开/收起、周期 10→5→10 等）与 R73 均直接锁定真实 DOM 属性。
- **R147-04 >64 KiB QA 文档 fail-closed**：`client/session-workbench-qa.ts` 新增 `MAX_WORKBENCH_QA_DOC_UTF8_BYTES = 64 * 1024` 与 `measureSafeJsonUtf8WithinLimit`：先全描述符校验普通对象/纯数组/原始值，再以**纯函数按 RFC 8259 转义规则精确累加 UTF-8 字节**——数字用 ECMAScript `String(number)` ASCII 长度，字符串/对象键自实现引号/反斜线/`\b\t\n\f\r`/`\u00xx` 控制符与 BMP/代理对/孤立代理 UTF-8 宽度，完全零调用原生 JSON 序列化 API（包括对象数组与字符串/数字/布尔/null 基本类型）；同步计入完整、轻量摘要、wire、目录所共用的 `parseQaV1Doc`。`===65536` 合法接受，`65537` 与 `padding:"x".repeat(70*1024)`（>70KB）以及多字节 UTF-8 越界均整档无效、不提升、不排定时器、wire 无摘要且抑制 legacy；带抛错 getter/Proxy 的越界输入保持零执行。
- **R147-04 同源 toJSON 防绕过追补（兄弟仓 R146 终核提醒）**：对象/数组/基本类型一律不走原生序列化；`Object.prototype.toJSON` / `Array.prototype.toJSON` / `String.prototype.toJSON` / `Number.prototype.toJSON` / `Boolean.prototype.toJSON` 被定义为非枚举 getter（可返回 `"ok"`）时零调用、无法缩小字节计数或绕过 64 KiB；新增零原生调用 spy、进程内污染 fail-closed、导入前即污染的全新子进程（baseline 已含 getter）下合法文档仍接受、65537B/70KiB 仍拒绝且 getter 计数 0，以及引号/反斜线/控制符/2-4字节 UTF-8/孤立代理/指数数字在 65536 接受、65537 拒绝的 RFC 精度回归。
- **R147-05 非法 `awaiting.expiresAt` 双路径统一 fail-closed**：`parseProjectionTopic` 的 `expiresAt` 由有限 number 收紧为 `isSafeNonNegInt`；`NOW+1000.5`、`-5`、`Number.MAX_SAFE_INTEGER+100`（及 NaN/Infinity）完整投影返回 null、不提升，`summarizeWorkbenchReview` 同步 null，wire 不产摘要/解码无 invalid 分裂；合法安全非负整数仍完整/轻量一致。
- **R147-06 >40 可行动主题双路径统一 fail-closed**：`parseQaV1Doc` 在 topics 描述符投影后统计潜在可行动主题（`awaitingExpiresAt !== null || unreadAssistant === true`），超过 `MAX_WORKBENCH_REVIEW_ITEMS=40` 即整档拒绝，完整/status/摘要/wire/目录一致；41 个 pending、41 个 unread、30 pending+11 unread 全部不提升且无轻量摘要，40 个可行动主题边界仍完整/轻量接受；真实 canonical `too-many-active-topics` 31 项及 34/34 规范对拍全部保持通过。

#### r3 先红后绿（仓外 `logs/r3-red-baseline.log`）

- 红基线严格在未改生产的 `18520b9953e3b3b82e82274b47e9159d1e436fdc` 上（仅新增/调整测试及诚实化测试宿主）：新增 `tests/r147-r3-containment.test.mjs` **0/3**（R147-04 65537B 仍被完整/轻量投影；R147-05 浮点 expiresAt 完整提升；R147-06 41 可行动主题完整提升）；R149 UI 结构 **4/7**（3 条缺显式 `aria-expanded`/`aria-selected` props）；真实 Edge R149 去掉伪映射后 **4/8**（摘要/展开点击/R148-1/R148-2 的 `aria-expanded`/`aria-selected` 真实 DOM 断言失败）；附带暴露既有 R73 工作区空闲开关真实 DOM `aria-expanded` 缺失 **0/1**。
- toJSON 追补红基线 `logs/r3-tojson-red-baseline.log`：在旧生产 `d341057` 的临时 worktree（仅注入新回归测试）上 containment **4/5**（新 toJSON 守卫用例失败：旧模块源码仍含原生序列化调用）；改纯 RFC 8259 累加后 **5/5**。
- 修复后 r3 定向：新 containment **5/5**、R145 canonical parity **2/2（34/34+漂移）**、R149 UI **7/7**、真实 Edge R149 **8/8**、真实 Edge R73 **1/1**；最终全套门禁计数见 `logs/r3-final-*.log`（追补后终跑）。

### r4 对齐 R145 r2（`ffd733b3`）严格 topics 信封（2026-12-26，基于 `b2c150aeb16f6a04069ab576e31a970757b7b8da`，版本号保持 `0.12.10`）

- **真实权威源更新**：仓外只读参考仓 `ref-session-workbench-r145/` 拉取并切到 `ffd733b3e22789c8aed692d761ad6f8562e33674`（`fix(qa): R145 r2 独立审查 12 项必修与 2 项加固根治`）；核对真实 `shared/qa-contract.ts:427–484` 的 `projectQaReview` / `reviewTopicsEnvelopeIsWellFormed` 及最新 `tests/fixtures/qa-canonical-vectors.json`（181,489B；25 组 / **42 用例** + 4 组 legacy；payload digest `sha256:f0a507ff2e7f5dd1b3aa9ae8e81ab271a5c92da2e696a0abc4f3d03922161228`；文件 SHA-256 `D9C56FEECCB37364FAE491FCC27AB8F9176100A18B8C88B6350BB7ECA3A7D036`）。仓内 fixture 已逐字节更新并锁定新 digest。
- **`client/session-workbench-qa.ts` 严格补齐 topics 信封（仍全描述符、零 getter、零 Proxy trap、零原生 JSON 序列化）**：
  - `topics` 必须是严格普通对象映射（`isStrictPlainObject` + 纯数组根拒绝），`topics:null/string/number/boolean/[]/[topic]` 及非普通原型、继承键、Symbol、不可枚举隐藏键、访问器全部整档 fail-closed；根键必须匹配 `qa-[1-9]\d{0,8}`。
  - 每个 topic 必须恰有真实 `qaTopicSchema` 的 **13 个自有可枚举数据属性**：`topicId,seq,title,createdAt,updatedAt,settledAt,revision,unreadAssistant,awaiting,turnCount,turnIds,lastAssistantTurnId,cardBindings`；缺任一键、任何未知私字段（如 `evil`/`padding`/`body`/`__proto__`）、隐藏键或 `topic.topicId !== 根键` 一律拒收。`unreadAssistant` 保持 boolean。
  - `awaiting === null` 合法；非 null 时必须恰为 `{cardIds,expiresAt}` 两键；`cardIds` 必须纯数组、**1..8 个互不重复的合法卡号** `^c-[1-9]\d{0,8}$`（对齐 R145 r2 `maxAwaitingCardsPerTopic:8`），空数组/9个/重复/非法 id/非数组均拒收；`expiresAt` 继续 `isSafeNonNegInt`（浮点/负数/超安全整数仍拒）。
  - `cardBindings` 必须为纯数组，每项必须是恰含 `{cardId,callId,turnId,attachedAt}` 的普通对象（缺失/未知键/null/非数组/隐藏键/Symbol/访问器拒收）；保持真实消费者容忍面：重复已有 `cardId`/`callId` 值的合法形状绑定、revision 超 `maxTopicSeq`、emoji 标题49、31 active 等私有 schema 违规仍按真实投影语义处理；64 个合法形状绑定接受。
  - r3 安全基线全部保留：64 KiB 纯 RFC 8259 字节守卫（零原生序列化、`toJSON` 五原型污染零调用）、非法 expiresAt fail-closed、>40 可行动主题完整/轻量统一拒绝、R147-01..06 零回归。
- **测试**：`tests/fixtures/qa-canonical-vectors.json` 更新为 `ffd733b3` 原字节；`tests/r145-qa-canonical-parity.test.mjs` 升级锁定 25组/42用例+4 legacy（重建真实 getter/customPrototype/symbolKey 变换），新增 `tests/r145-r2-topics-envelope.test.mjs` 3 条合成边界（topics 映射/13键；awaiting.cardIds 1..8 与异常；cardBindings 结构/64条/重复容忍）。既有 R147/r3 夹具改用 13 schema 键内的 `title`/`turnIds` 作为字节探针载体，不再使用非法 `padding`/`numProbe` 私字段。
- **r4 先红后绿**：在未改生产的 `b2c150a` 上以新 fixture/测试跑出 `logs/r4-red-baseline.log`：镜像逐用例 **40/42**，仅 `topics-array`（旧把 `[]` 当合法空）与 `topics-unknown-nested-key`（旧把 `evil:"x"` 静默忽略）失败；新增合成严格 topics 用例 **0/3**（三个维度均红）。修复后真实 `ffd733b3` 对拍 **42/42 精确一致 + legacy 4/4**，合成边界 **3/3**，其余回归全绿；最终全套门禁计数见 `logs/r4-final-*.log`。

## v0.12.10（2026-12-26）

> 242-RWS-r140 系列未发版变更，基于 `v0.12.9`；仅功能分支 `feat/r140-242-audit-fixes`，版本号保持 `0.12.9`。

### 242-A2 全量深审 R1~R7 一次性根治（2026-12-26，版本号保持 `0.12.9`）

- **R1 必修跨插件契约**：`client/official-agent-state.ts` 的 choices 单一读取入口改为与 `session-workbench v0.7.4` `choicesDocSchema/storedChoiceCardSchema` 对齐的严格整档校验，并强制 `doc.agentId === 当前快照agent.id`；完整快照、light `encodeSessionGroup` 摘要、目录单一到期定时器三处同源 fail-closed，任一坏卡、未知字段、缺必填或串属文档整档归零，根治持久幻影橙与幻影定时器。新增 Zod 全字段差分、串属/混合坏卡/合法到期重算回归。
- **R2 退避重试权威竞态**：`OfficialAgentStateDirectory` 将 `HostConnection` 拆为 `subscriptionOpen`（订阅已持有，可收实时更新）与 `baselineAuthoritative`（本代全部分页成功提交后才权威）；`liveHostIds/isHostLive` 与待确认权威判定只认后者。多页退避重试首页暂存期间，较新的 light 提交/撤回仍胜出，旧完整 pending 不再压回幻影橙；后续页挂起/失败两分支、重试再成功与原有 R101 代际/原子/dispose 语义回归全绿。
- **R3 粗指针触控热区**：`client/anchor-menu.tsx#AnchorMenuItem` 与 `client/host-tree-view.tsx` 的搜索清空、全部折叠/展开、`ToolbarChip`、项目头新建/操作按钮在 coarse 指针下均为真实 ≥44×44 命中盒；桌面细指针保持原紧凑尺寸。真实 Chromium/Edge 在 390px 宽 `hasTouch` 粗指针下逐控件测 `getBoundingClientRect` ≥44、零横向溢出、零重叠、真实点击可用，1280px 细指针锁定保持紧凑。
- **R4 文档现时态**：`REQUIREMENTS.md` active `REQ-05` 第 3 条改写为 r6 纯 `Modal` portal 与 `AnchorCompactButton` SM 28/12/12/粗指针 44 的现行契约（r4 行内占位只保留在变更记录）；本文件 v0.12.6 派单 186 条过期“顶部 `## Unreleased`”指针修正为实际 `v0.12.7` 条目。
- **R5 目标模式显示对齐灵动岛**：新增纯只读 `client/session-workbench-goal.ts`，复用 `paseo-island-reporter` 的 `readActiveUnstalledGoal` 口径；`decorateSessionStates` 仅将官方 `attention`/`done`+idle 的活跃未停 `session-workbench-goal` 叠加为运行中，绝不覆盖 `needs_input/failed/waiting/running`，paused/终态受阻/stalled/超 1h 宽限孤立 retryPlan/超 30s 确认窗口意图均不误标；light wire 仅携带紧凑事实并在渲染时钟重算。
- **R6 清空标题校验**：重命名输入全选删除清空后正常显示「会话标题不能为空。」，保存禁用且 Enter 零请求；真实浏览器 R67 用例新增断言。
- **R7 环境声明**：`package.json` 仅新增 `engines.node >=22.15.0`（版本仍 `0.12.9`、依赖与 lock 未动）；`OVERVIEW.md` 与 `RELEASING.md` 明示最低 Node 与推荐/实测 Node 24。
- **验证**：先红后绿；`tests/r140-audit-fixes.test.mjs` 8 条 + 真实浏览器 R140 R3/R67 R6 2 条。证据在仓外 `artifacts/work-242-rws-r140/`（不入 Git）。

### 242-RWS-r140 r2 集中收口：R1 与真实 `session-workbench v0.7.4` + `zod@4.6.7` 精确对齐（2026-12-26，父提交 `577bff7f` 追加；版本保持 `0.12.9`）

- 保留 r1 已通过独立审查的 R2~R7 实现不变；新增零静态依赖客户端模块 `client/session-workbench-choices.ts`，`client/official-agent-state.ts` 删除手写布尔校验并统一调用其单次读取快照解析器，完整快照、light 摘要、目录到期定时器三处只消费冻结快照。
- **Unicode code point 计长**：`codePointLength` 对齐 `zod@4.6.7`（代理对计 1、孤立代理计 1、trim 后按码点）；全部 17 个受限字符串字段在 `.max(n)` 边界与真实 Zod 一致，`😀`.repeat(61) 标题不再误拒自身或拖累同档正常 pending 卡。
- **`cards` record 精确镜像**：Zod `isPlainObject` 拒 Date/Map/Set/RegExp/class/TypedArray/Array；`Reflect.ownKeys + propertyIsEnumerable`；可枚举 symbol 整档拒收；非枚举/继承键忽略；自有可枚举 `__proto__` 在读值前跳过且不连累合法兄弟卡。
- **7 个 strict object**：doc/card/group/item/action/submission/resolved 按 `choices.ts` 字段声明顺序逐字段单次读取、即时校验并产出冻结快照；允许继承已知字段；读完全部已知字段与嵌套值后用 `for...in` 拒继承未知键、`Object.prototype` 污染、getter 动态注入未知键；`resolved` 严格拒数组。有状态 `expiresAt`/`submission`/`resolved`/`cards` getter 不再造成幻影橙或丢橙。
- **`snapshotArray`（r2 历史方案，已由 r3 活数组循环取代，见下）**：`selectedIds/groups/items/actions` 固定单次读取 `.length`（非负安全整数且不超上限）并逐索引各读一次拷贝为 `Object.freeze` 纯数组；客户端零静态 `node:*` import，Node 下经安全可选 `process.getBuiltinModule('node:util').types.isProxy` 对 Proxy 数组入口 fail-closed，浏览器/RN 走单读冻结快照。
- **真实跨仓 oracle 测试**：删除 r1 手抄 zod schema，新增 `tests/r140-r1-r2-oracle.test.mjs` 检测 `SESSION_WORKBENCH_ROOT` 只读 `session-workbench v0.7.4` + 本仓 `zod 4.6.7` 直接差分，外部检出缺失时全部确定性反例仍断言显式期望；本机 700 例 seeded 合法/变异文档零分歧。文档中私有本机 Node 绝对路径清理为通用 `Node >=22.15.0`/`PATH` 前置说明。r2 红基线 7/7 红 → 修复后 7/7 绿，全套门禁与证据见仓外报告 `report-242-RWS-r140-r2.md`。

### 242-RWS-r140 r3 集中根治三项阻断（2026-12-26，父提交 `0c82be6e` 追加；版本保持 `0.12.9`；其中 presence 判定时机已由 r4 后移修正，见下）

- **严格 Unreleased 标题**：`CHANGELOG.md` 第 5 行改为严格独立的 `## Unreleased`（无全角括号后缀、无尾随空格），分支/基线上下文移至其下引用行，r1/r2 变更内容完整保留；`scripts/release.mjs:338` 的 `/^(#{2,3})[ \t]+Unreleased[ \t]*$/mi` 实测命中。
- **全部 JS Proxy 入口 fail-closed**：`client/session-workbench-choices.ts` 的 `isProxyValue`（Node 经安全可选 `process.getBuiltinModule?.("node:util")?.types?.isProxy`，零静态 `node:*` import）覆盖任意对象与数组 Proxy：完整快照、metadata、doc、cards 容器、卡、group、item、action、submission、resolved、groups/items/actions/selectedIds 数组及嵌套元素一律整档拒收；`util.types.isProxy` 内部槽检测不触发 get/has/ownKeys/描述符/原型 trap，实测矩阵所有 trap 计数为 0。
- **普通对象 presence 语义镜像 `$ZodObjectJIT`**：7 个 strict object 按 `choices.ts` 字段声明顺序先 `obj[key]` 单读，再对 nonoptional/optional 字段执行 `key in obj`。nonoptional 字段缺失（含返回合法值后自删的 getter，或读取后被删除）立即整档拒收；`.optional()` 字段缺失时按缺省处理并丢弃伪造返回值（即使 getter 返回非法对象也不误报）；`.default(...)` 字段 `mode`/`allowNote` 与 Zod 默认分支一致仅读一次，`undefined` 取默认值、非 `undefined` 仍校验并使用；读取完所有已知字段/嵌套值后仍以 `for...in` 检查未知键。浏览器/RN 无 `node:util` 时同样按此 get→`in` 顺序执行。
- **普通非 Proxy 数组改回活数组循环，删除 r2 `snapshotArray` 预拷贝**：新增 `validateArrayElements(value,maxItems,minItems,parseElement)` 对齐真实 `$ZodArray` 时序——入口先 `isProxyValue` 拒 Proxy，再读当前 `.length` 校验上限（超限立即拒收、零元素读取）；循环每次实时读取当前 `.length`（超过该数组 `maxItems` 立即硬停拒收，防无界自增 getter 死循环），实时读取 `value[i]` 并立即递归完整校验该元素；`minItems` 在循环后检查。push 非法尾项、替换未访问兄弟、pop/shrink 丢弃未访问非法尾项、grow 产生尾洞、`selectedIds` push 空串等与真实 `session-workbench v0.7.4` + `zod@4.6.7` 逐例一致；校验结果仍冻结，后续 pending/摘要/定时器不再读取活输入。
- **先红后绿与证据**：在未含 r3 改动的 `0c82be6e` clean archive 上新增 `tests/r140-r3-blockers.test.mjs`（5 条）实测 **0/5 pass → 5/5 pass**；确定性矩阵在有/无真实跨仓检出时均运行，真实 `choices.ts` 差分零分歧，既有 r2 7 条 oracle/700 例 seeded 差分与全套门禁保持通过。日志 `logs/r3-red-baseline.log` 与详版 `report-242-RWS-r140-r3.md`（均仓外不入 Git）。

### 242-RWS-r140 r4 最终封箱：普通对象 presence 判定时机对齐 Zod（2026-12-26，父提交 `0293c3b5` 追加；版本保持 `0.12.9`）

- **唯一必修阻断**：独立审查确认 r3 的严格 `## Unreleased`（保留第 5 行精确独立标题）、全 JS Proxy 15 位置零 trap fail-closed、普通数组活循环全部通过且修复引入 0；r4 仅修正普通对象 `key in obj` 的判定时机。
- **严格 `$ZodObjectJIT`/`handlePropertyResult` 顺序**：每个非 default 字段 ① 一次 `raw = obj[key]` → ② required 直接完整校验值；optional 当 `raw !== undefined` 先完整解析嵌套对象/数组（嵌套 getter 可在解析期间删除父键）→ ③ 嵌套解析完成后再执行 `present = key in obj`。required `!present` 整档拒收；optional `!present` 丢弃已解析值按缺省处理；present 非法仍拒收、合法则使用解析结果。`mode`/`allowNote` 仍按 Zod defaulted 分支 get 一次、undefined 取默认且不查 presence。
- **实现**：`client/session-workbench-choices.ts` 删除 r3 的即时 `readRequiredField/readOptionalField`，改为 `parseRequiredField`/`parseOptionalField` 高阶解析助手；required nullable `archivedAt`/`submission` 手动先处理 null/校验 raw 再查 presence；optional nullable `resolved` 先完整解析非空对象再查 final presence；可选对象内层 `parseChoiceResolved` 按 Zod 非 abortEarly 读完 at/reason/note 以采集后续 getter 删除父键的副作用，final absent 时忽略内层 issues 并丢弃已解析值。
- **7 个指定反例全部落地且真实 oracle 零分歧**：`tests/r140-r4-presence-order.test.mjs`（4 条，fresh fixture / 每 RWS 与 oracle 独立工厂）：① `doc.cards` 卡值 getter 解析中 `delete doc.cards`→count0；② `card.groups` 元素 getter 解析中 `delete card.groups`→0；③ `card.items`→0；④ `card.actions`→0；⑤ `submission.action` getter `delete card.submission`（含 pending 兄弟 b）→整档0；⑥ `selectedIds[0]` getter `delete submission.selectedIds`（含 b）→整档0；⑦ optional `resolved.reason` getter 返回合法 reason 同时 `delete card.resolved`→解析后 `!("resolved" in card)` 丢弃已解析值仍 pending=1。另对拍 optional `raw===undefined` 且 parent key 在/不在、合法 raw 删除、非法 raw/present、非法 raw/absent、嵌套 invalid 当场/较晚内层 getter 删除、present 非法、resolved note 伪造值、required 非法/合法自删等，全部与真实 `session-workbench v0.7.4 + zod@4.6.7` 一致；r1/r2/r3 既有 19 条定向与 r2 700 seeded 差分保持全绿。
- **先红后绿**：clean `0293c3b5` archive + 最终 r4 测试实测 **0/4 → 4/4**；r4 红基线 `logs/r4-red-baseline.log`、全套门禁与报告 `report-242-RWS-r140-r4.md` 均仓外不入 Git。r3 已通过的 Proxy/活数组/Unicode/cards 等语义未回退。

## v0.12.9（2026-12-25）

### 派单 240-H / R98 共享脱敏母版同步与契约适配（目标版本 v0.12.9，2026-12-25）

- **权威母版与向量**：`shared/private-text-redaction.ts` 同步为 R98 权威共享脱敏母版（SHA-256 `28e5cc78f501d966bc3b5d29b51a0e6f54c498c1de214569d187a5075fa91c0f`，190,312 字节）；`tests/path-redaction-vectors.json` 保持 560 条、SHA-256 `dcb110af…` 不变。本仓仅母版、真实出口回归与文档变更，业务源码零改动。
- **D144-N 显示漏斗（`tests/redaction-regression.test.mjs:16`，`formatUiError`）**：R98 按隐私优先允许分号续接的空格路径，原混合诊断中紧夹在两条路径之间的 `; custom failure at ` 被并入 `[路径已隐藏]`，实际输出 `操作失败：failed to launch [路径已隐藏] '[路径已隐藏]'; PGPASSWORD=[redacted] rejected`。测试保留全部隐私零泄露、`[路径已隐藏]`、`操作失败：failed to launch`、`PGPASSWORD=[redacted]`、`rejected`、`formatUiError` ≤300 限长与二次显示幂等断言；新增断言夹在路径跨度内的短语不再单独出现，并加入独立非邻近诊断 `custom failure at step 4; rejected` 的逐字保留/首尾/限长/幂等正控。
- **228-M SDK logger 纯消息模式（`tests/redaction-regression.test.mjs:335`）**：对象参数模式仍精确断言 `[sdk:error] diagnostic probe {"probe":"~"}` 等 JSON 对象输出不变。R98 将 `{}` 纳入合法路径字符，纯消息模式下 `{}` 与前面路径的归一 `~` 或隐藏跨度 `[路径已隐藏]` 合并，尾段期望同步为 `[sdk:error] diagnostic probe ${expected}`（不再带独立 ` {}` 尾缀）；home/POSIX/ProgramData/自定义盘符/UNC 等全部原始路径零泄露断言不变。
- **验证口径**：三条相关单测定向全绿，完整 `release.mjs 0.12.9` 零绕过门禁与全套测试结果见发布记录；旧 R76 母版与旧断言仅作为版本历史保留，现行以本条 R98 口径为准。

## v0.12.8（2026-12-25）

> 发布说明：以下 R101（r1 静默重连 + r2/r3 复审收口）随 `v0.12.8` 正式发布。各 r2/r3 条目中的“dev 本地提交/只推 `origin/dev`/版本保持 `0.12.7`/不推送、不发版”均为发布前的时点状态；2026-12-25 由 `Release v0.12.8` 发布提交正式发布并同步 `dev`、`main` 与附注标签 `v0.12.8`。

### 派单 240-I（R101 + r2 复审收口）：静默重连后同一订阅再次投递快照——新一代权威基线与统一原子重建

- **根因**：宿主 `@getpaseo/client` 0.22.4 `dist/connection/owned.js` 在传输静默中断后保留同一订阅与 observer，重连 `restore()` 时经同一 `observer.snapshot(...)` 再次投递完整快照且不触发 `error`；旧 `OfficialAgentStateDirectory` 把第二次及以后快照当增量：命中旧代 `realtimeAgentIds` 的会话被跳过、快照缺席会话不删除、也不按快照 `pageInfo` 翻后续 cursor 页，导致重连后状态陈旧。
- **修复（`client/official-agent-state.ts`）**：`HostConnection` 增加 `baselineToken`/`receivedInitialSnapshot`；`OfficialAgentStateDirectory` 用 `completeBaselineHostIds` 记录“该主机已完成过至少一次全部分页的完整基线”。所有建连/重建共用同一个 `runBaseline` 分页驱动：`staged=true`（该主机已有完整基线）时，静默重连、退避重试与 error 后重建一律把快照首页和全部后续 cursor 页暂存到私有 map，全部页成功后单次 `notify` 原子替换该主机状态并删除缺席会话；任一分页失败都丢弃暂存、保留旧完整基线、失效连接并按 1/2/5/10/30s 既有梯级续退避，重试再次失败也不会把旧基线和新首页混在一起。`staged=false` 仅用于从未完成过完整基线的首次加载：保留逐页增量显示以避免首次打开变慢，中途失败时已显示的首页/部分页保留、连接失效并按既有退避重试，重试仍逐页增量，直到首次全部页成功才清理缺席并记入完整基线；此后任何重建才转为原子暂存。两条路径复用同一分页循环，无重复循环。翻页期间实时 upsert/remove 立即作用于 `fullStates` 并记入本代实时集，暂存页跳过实时触及 id，提交时实时值优先；每次 `await` 后与 `catch` 中都以 `baselineToken` 校验，旧代迟到的成功页（即使新代已提交）与迟到拒绝都整体丢弃，不释放/失效当前连接、不通知、不重排重试；离线/卸载释放订阅并清理计时，无定时全量刷新。
- **测试与先红后绿**：`tests/r101-silent-reconnect.test.mjs` 扩至 13 条（OwnedSubscriptions 形状替身：无 error 静默断线、同一 observer 再投递快照；重连轮换服务端 `subscriptionId`；`updated_at DESC` 键集游标；快照后立即投递的服务端缓冲更新）。r2 在 `5ada4b6` 旧生产代码上先跑：R101 新回归“失败重试再次失败不得混入 n1/n2”失败（实测 `n1,n2,o1,o2,o3`，期望仅 `o1,o2,o3`），既有 `r9-reconnect` 改写后的 error 后重建用例同时失败（实测 `new-1,new-2,old-1,old-2,old-3`），联合 20 条中 18 通过、2 失败；修复后 R101 定向 13/13 绿、联合 `r101+r9+status-rollup+r50-pending-choices` 39/39 绿。r2 新增用例覆盖：失败重试仍原子不混数据；从未有完整基线时首次加载逐页显示与中途失败重试行为；旧代迟到分页拒绝不得释放当前连接/通知/重排重试；新代已提交后旧代才成功被丢弃；快照后缓冲更新立即生效并压过暂存旧页；目录变化使后页行移到键集游标前方而被分页漏掉、由实时更新补齐。**变异验证**：删除 `catch` 中旧代 token 校验 → 迟到拒绝用例 1/1 红（当前连接被误失效）；删除成功路径两处旧代 token 校验 → 旧代成功后到用例 1/1 红（旧代覆盖新代状态）；强制新建连 `staged=false` → 原子重建两用例 2 失败（复现混入 `n1,n2,o1,o2,o3`），恢复源文件后全部转绿。`tests/browser/host.jsx` 同步改为真实键集游标、重连轮换 `subscriptionId`、支持快照后缓冲更新并记录 `cursorPages`；`tests/browser/ui.test.mjs` R101 真实 Chromium 用例扩至 7 条（新增缓冲更新即时生效、键集漏项由实时补齐两例，原 5 条同步适配轮换 ID 与键集游标），定向 7/7 绿。
- **文档与证据**：`OVERVIEW.md` 现时态补充统一原子重建与首次加载例外；`REQUIREMENTS.md` 顶栏最后更新、REQ-07 第 4 条、REQ-14 与绑定同步 r2 行为，REQ-14 绑定扩至 20 条（13 条单测 + 7 条真实浏览器）并同步更新 r9 1 条绑定标题，明确“失败保留旧完整基线、首次无完整基线时增量重试”的边界。r2 红/绿/变异日志见 `artifacts/self-check-240/rws-240i-r2/`，r1 证据见 `artifacts/self-check-240/rws-240i/`（均不入 Git）。

### 派单 240-I-r3（R101 复审收口）：同步重入 `dispose()` 后停止一切陈旧写入（基于 `512f9af`；发布前在 `dev` 本地提交，已随 `v0.12.8` 正式发布）

- **修复引入缺陷**：r2 引入的共享 `runBaseline` 在 `notify()` 后缺少重入校验。场景 A：首次加载 `staged=false` 在写入首快照前 `notify()`，若同步 `onChange`/订阅者在回调内 `dispose()`，返回后仍进入 `runBaseline` 把首快照写入已清空的 `fullStates` 并二次通知；场景 B：原子 `commitRebaseline` 通知时同步 `dispose()` 清空 `completeBaselineHostIds`，返回后仍无条件 `add(hostId)` 残留已销毁实例的私有标记。同类横扫发现 `setOnlineHosts` 循环内同步 `stopConnection` 通知若重入 `dispose()`，外层循环后续仍可能把保留主机重新加入 `desiredHostIds`。
- **修复（`client/official-agent-state.ts`）**：`runBaseline` 入口与每个可能同步 `notify()` 的步骤（`applySnapshotEntries`、`applyPageEntries`、`commitRebaseline`、`cleanupAbsentSnapshots`）之后以及写入 `completeBaselineHostIds`/`consecutiveFailures` 之前统一以 `isCurrentBaseline(connection,generation,token)` 校验（其内部 `isCurrent` 已隐含 `!this.disposed`）；`startConnection` 在 live `notify()` 后、`await runBaseline` 前校验同一 token 并修正缩进；`setOnlineHosts` 批量停用在线主机的失效通知合并到期望集合与连接全部更新完成后单次 `notify()`，通知后无任何写入；`notify()` 的订阅者循环在同步回调 `dispose()` 后不再调用剩余 listener。其余 `notify()` 出口（`setLightStates`、到期定时器、`applyUpdate`、`commitRebaseline`/`applySnapshotEntries`/`applyPageEntries`/`cleanupAbsentSnapshots` 方法尾、`failConnection`、`stopConnection` 调用方）逐一审计，调用后无继续写已销毁/已切换实例的代码行。
- **先红后绿与测试**：`tests/r101-silent-reconnect.test.mjs` 新增 3 条 `R101 dispose reentrancy` 用例（首次加载 live 通知内同步 `dispose`；原子提交通知内同步 `dispose` 并断言公开状态与 `completeBaselineHostIds`/`consecutiveFailures`/`desiredHostIds`/`hosts`/`retryTimers`/`fullStates`/`lightStates` 等私有集合为空、无残留计时/订阅；离线失效通知内同步 `dispose` 断言 `desiredHostIds` 不被重填）。在 `512f9af` 上先跑 **3/3 红**：场景 A `notifications` 实际 2 期望 1；场景 B `completeBaselineHostIds.size` 实际 1 期望 0；离线重入 `desiredHostIds.size` 实际 1 期望 0。修复后未命名模式全量 R101 单测 **16/16 绿**。`REQUIREMENTS.md` 顶栏、REQ-14 验收与绑定、变更记录同步 r3（R101 绑定 23 条：16 单测 + 7 浏览器）。日志见 `artifacts/self-check-240/rws-240i-r3/`（不入 Git）。

## v0.12.7（2026-12-25）

> 时点说明：以下 258-B、R73 测试加固、228-C、224-C、220-B、218-B、207-B 各条均为 `v0.12.7` 发布前在 `dev` 上的历史记录，其中“版本号保持已发布 `0.12.6`、仅推 `origin/dev`”等仅描述当时状态；2026-12-25 发布提交 `0b4e9e7`（tag `v0.12.7`）已将版本升至 `0.12.7` 并正式发布，上列各条修复均已包含在 `v0.12.7` 中。

### 派单 258-B（R76 终审共享脱敏母版同步；当时仅推 `origin/dev`、版本号当时保持已发布 `0.12.6`；随后已随发布提交 `0b4e9e7` 正式发布为 `v0.12.7`）

- 仅对 `remote-workspaces-sidebar` 执行 `node scripts/sync-gates.mjs --apply --repos` 同步终审母版 `shared/private-text-redaction.ts`（SHA-256 `8d87cd8229261e8ac6f418ca1302c677956d0cc1e108b0af4896ad2806face6a`，140098 字节），向量夹具 `tests/path-redaction-vectors.json` 保持 560 条、SHA-256 `dcb110af…` 不变；终审母版修复 PIR JSON 转义 Windows 路径与 CCE `PGPASSWORD=` 截断两处回归。本仓仅共享模块变更（`+1429/-138`），生产代码与测试零改动，`typecheck`、`build:check`、定向脱敏/向量测试与三项静态门禁均通过。

### R73 浏览器测试悬停竞争加固（仅测试稳定性；版本号保持已发布 `0.12.6`）

- **`tests/browser/ui.test.mjs`**：R73 微折叠行切换会插入/移除空闲会话行，使被点击的开关滑出指针下方；Chromium 的合成 `pointerleave`/`mouseleave` 要等后续渲染帧才发出，React 已提交展开布局时，快速或无头帧调度可能把在途悬停色误采样为静止色。新增 `parkPointerForIdleToggleRest`：每次真实点击展开/收起后先把指针移开至 `(1,1)` 并等待两帧（`settleFrames`）再读取静止颜色，覆盖各视口/主题组合的展开与收起断言；仅测试时序加固，生产代码与视觉口径零改动。

### 派单 228-C（228-M 母版精准同步、PEM 私钥整块脱敏与 SDK logger 默认全路径隐藏回归；仅推 `origin dev`，版本号保持已发布 `0.12.6`，不改 main、不打 tag、不跑 release、不装机）

- 经 `node scripts/sync-gates.mjs --apply --repos remote-workspaces-sidebar,cross-host-orchestrator,dsh-orchestrator` 仅同步三仓；本仓 `shared/private-text-redaction.ts`（SHA-256 `13a1fb26…`）、`tests/path-redaction-vectors.json`（487 条，SHA-256 `a494b1f3…`）与共享 `server/local-daemon-connection.ts`（SHA-256 `c779a7e2…`）逐字节对齐 228-M 母版；**当前状态向量计数 487 条**（原 475 条及更早历史条目数字保持原样）。228-M 统一整块遮罩标准 PEM 私钥（含 <32 字短末行、未闭合截断态 fail-closed），`createSanitizedSdkLogger` 默认 `pathMode:"all"` 隐藏全部非主目录绝对路径（导出 `redactAndCapLog` 仍默认 `mode:"home"`）；本仓生产代码除母版同步外零改动，无业务文本误伤。
- `tests/redaction-regression.test.mjs` 追加两条 228-M 强回归：合成假 PEM 闭合块与未闭合截断态经 `formatUiError`/`redactAndCapLog`（string/Error）精确输出单占位符且零头尾/体/短末行残留并幂等；共享 SDK logger 默认隐藏 home、/etc、/opt、/var、`C:\ProgramData`、`D:\CorpSecrets`、UNC 合成路径，主目录归一 `~`、普通诊断保留。`tests/path-redaction-vectors.test.mjs` 为 3 条原始换行/长公钥向量适配 `formatUiError` 既有单行化+300 字截断：先在共享原文上完整核验母版契约，再精确断言漏斗结果是同一脱敏结果的单行化截断视图；其余通用循环与既有测试期望零变更。旧副本红基线 8/10（新增 2 条全红）→ 同步后定向 10/10 绿；REQ-06 新增验收项 8 与两条绑定；全套门禁经 `suite-lock.mjs` 串行执行通过；证据与门禁日志见 `artifacts/self-check-204/fix-228c/`（不入 Git）。

### 派单 224-C（224-M 正式母版续同步、默认遮蔽收紧回归；仅推 `origin dev`，版本号保持已发布 `0.12.6`，不改 main、不打 tag、不跑 release、不装机）

- 经 `node scripts/sync-gates.mjs --apply --repos session-workbench,remote-workspaces-sidebar,cross-host-orchestrator,dsh-orchestrator,paseo-island-reporter` 仅同步本批五仓；本仓 `shared/private-text-redaction.ts`（SHA-256 `615c3dcf…`）与 `tests/path-redaction-vectors.json`（475 条，SHA-256 `728c3557…`）逐字节对齐 224-M 正式母版；**当前状态向量计数 475 条**（原 444 条及更早历史条目数字保持原样）。224-M 将邮箱脱敏改为默认遮蔽、仅保留三类整域名例外（80 项未委派资源扩展名；数字密度资源名；预发布标识均为纯数字/字母数字混合/14 个未委派预发布词的完整版本号），并新增 `emailPlaceholder` 回调能力；本仓生产出口仍用默认字符串占位符 `[邮箱已隐藏]`，无生产代码改动。
- `tests/redaction-regression.test.mjs` 追加两条 224-M 强回归，经真实生产出口 `formatUiError` 与 `redactAndCapLog`（string/Error 精确结果含堆栈折叠）精确断言并幂等：混写变音符 IDN `alice@example.vermögensberater`、版本前缀真实 TLD `alice@v1.2.3-rc.example.com`、预发布词表外真实 TLD `pkg@1.2.3-rc.dev`/`pkg@1.2.3-rc.next`、`alice@v1.2.3-rc.example.zip` 与数字尾标签 `alice@example.com1`/`co1m`/`com2024年` 整封遮为 `[邮箱已隐藏]` 并保留外部标点、词缀与正文「年」；完整版本 `pkg@2.0.0-beta.1`/`pkg@1.3.0-rc`、资源扩展名 `report@example.docx`/`icon@example.woff2`、数字密度资源名 `clip@2x.mov`/`data@2x.map`、非地址令牌 `pkg@1.2.3`/`actions/checkout@v4.1.1`/`left-pad@1.3.0-rc` 及非邮箱形态 `alice@example.c`/`alice@example.com1.2` 原样保留。既有测试期望零变更；REQ-06 新增验收项 7 与两条测试绑定；全套门禁经 `suite-lock.mjs` 串行执行通过；先例为版本前缀真实 TLD、`com1` 类与混写 IDN 的旧放行，均属 224-M 明示收紧，不涉及业务日志误伤；证据与门禁日志见 `artifacts/self-check-204/fix-224c/`（不入 Git）。

### 派单 220-B 阶段二（220-M 定稿母版同步与五类边界回归；仅推 `origin dev`，版本号保持已发布 `0.12.6`，不改 main、不打 tag、不跑 release、不装机）

- 经 `node scripts/sync-gates.mjs --apply --repos session-workbench,paseo-island-reporter,remote-workspaces-sidebar,cross-host-orchestrator,dsh-orchestrator` 仅同步本批五仓；本仓 `shared/private-text-redaction.ts`（SHA-256 `f165b1e5…`）与 `tests/path-redaction-vectors.json`（444 条，SHA-256 `a711ddcb…`）逐字节对齐定稿 220-M 母版；**当前状态向量计数 444 条**（215/217/218 历史条目数字保持原样）。
- `tests/redaction-regression.test.mjs` 追加两条 220-M 强回归，经真实生产出口 `formatUiError` 与 `redactAndCapLog`（string/Error 精确结果含堆栈折叠）精确断言并幂等：引号内含 @ 的 `"alice@example.com"@example.org` 整封遮为 `操作失败：[邮箱已隐藏]`／日志 `[邮箱已隐藏]`（不再泄露 `@example.org`）；域字面量 `user@[192.168.1.1]` 整封遮蔽；新增已委派中文 TLD `alice@example.网站优化` → `[邮箱已隐藏]优化` 保留尾词「优化」；真实 `.mov` 后缀 `alice@example.mov` 遮蔽；资源名 `clip@2x.mov` 原样保留，展示仅加既有中文前缀 `操作失败：`。旧副本红基线 4/6（新增两条全红）→ 同步后定向 6/6 绿。REQ-06 新增验收项 6 与两条测试绑定；全套门禁经 `suite-lock.mjs` 串行执行通过；先红后绿证据与门禁日志见 `artifacts/self-check-204/fix-220b/stage2/`（不入 Git）。

### 派单 220-B（阶段一：219-Z1-03/05 测试清理与文档更正；仅推 `origin dev`，版本号保持已发布 `0.12.6`，不改 main、不打 tag、不跑 release、不装机）

- **219-Z1-05 历史计数更正**：按 `HEAD^` 原文把 `REQUIREMENTS.md` 顶栏「此前更新」内派单 215-A 与需求变更记录的派单 215-A 历史条目向量数由 353 恢复为当时真实的 292；218-B/217-M 历史条目保持 353（派单 220-B 阶段二已同步 220-M 定稿母版，当前状态向量为 444 条）。
- **219-Z1-03 同类横扫**：`tests/session-rename.test.mjs` 的 `rws-207b-rename-tree-*` 夹具 `t.after` 不再吞掉清理异常，改为无捕获 `rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })`，清理失败即令用例失败；定向 `node --test tests/session-rename.test.mjs` 8/8 绿（含两条真实 Windows 进程树），运行前后 `%TEMP%` 快照差异 0。`tests/browser/ui.test.mjs` 的默认证据目录 `r26-82a-rws-evidence` 为有意保留的真实浏览器证据输出，不改；本仓其余 `mkdtemp` 夹具均在 `finally`/`t.after`/`afterEach` 等待删除。阶段一证据见 `artifacts/self-check-204/fix-220b/`（不入 Git）。
- **需求档案结构（220-B 补充）**：`REQUIREMENTS.md` 中误置在 `## 需求变更记录` 标题之前的 218-B 变更记录移回标题之后，REQ-06 第 5 条编号验收项移回 `- 验证级别` 之前；只移动整行、不改写任何内容，移动前后每文件物理行排序多重集完全相等；`check-requirements` 与 `check-docs` 复跑 PASS。

### 派单 218-B：阶段二终轮收敛 B 批——续同步 217-M 共享脱敏母版 + 连字符/IDN/atext/引号本地部/CJK 尾词强回归（仅推 `origin dev`，版本号保持已发布 `0.12.6`，不改 main、不打 tag、不跑 release、不装机）

- 经 `node scripts/sync-gates.mjs --apply --repos remote-workspaces-sidebar` 将 `shared/private-text-redaction.ts`（SHA-256 `dbf9a776…`）与 `tests/path-redaction-vectors.json`（353 条向量）同步为 217-M 根治版；`formatUiError`、`redactAndCapLog` 继续只经共享权威，无本地正则。`tests/redaction-regression.test.mjs` 追加两条 218-B 强回归：`SMTP rejected alice@example.com-please` → `SMTP rejected [邮箱已隐藏]-please`（`formatUiError` 带 `操作失败：` 前缀）、`alice@example.中国`/`alice&bob@example.com`/`"alice ops"@example.com` → `[邮箱已隐藏]`、`联系 alice@例子.公司失败` → `联系 [邮箱已隐藏]失败`（尾词「失败」保留，绝不吞并）并幂等；`icon@2x.webp`、`left-pad@1.3.0-rc` 原样可读。先红后绿证据与全套门禁日志见 `artifacts/self-check-204/fix-218b/`（不入 Git）。

### 派单 207-B：阶段二集中根治（RWS-01/02/03 + X-01 + 邮箱脱敏横扫；仅推 `origin dev`，版本号保持已发布 `0.12.6`，不改 main、不打 tag、不跑 release、不装机）

- **RWS-01（必修）R50 待确认在目录降级窗口的权威源与轻量摘要**：`client/official-agent-state.ts` 新增唯一 `isCompleteSnapshotAuthoritative(completeUpdatedAt, lightUpdatedAt, connectionLive)`——在线时完整快照权威；连接失效后仅当完整快照不早于轻量行才继续用完整快照，否则（或完整缺失）基础桶与 R50 抬升都改用轻量数据。`decorateSessionStates` 用同一 `useComplete` 决定基础官方桶与待确认来源，过期完整快照的旧 pending metadata 绝不再覆盖新鲜轻量的提交（含 `sendFailed:true`）/撤回/关闭状态。真实 Paseo 0.22.4 `PluginAgentSnapshot` 轻量投影公开契约已携带 `metadata`：`encodeSessionGroup` 经与完整路径同一提取/判定派生只读 `pendingChoices: { expiresAt: number[] }` 摘要（不复制卡片标题/条目/其他 metadata，畸形摘要 fail-closed），`pendingUserChoicesStatusFromSummary` 在读取时以注入 `nowMs` 判断到期；完整 `pendingUserChoicesStatus` 与轻量摘要共用 `pendingStatusFromExpiries`。`OfficialAgentStateDirectory` 新增 `setLightStates`（`host-tree-view.tsx` 提交后喂入顶层可见轻量行，无新增 RPC/轮询），单一到期定时器用同一权威判定同时追踪保留完整快照与轻量摘要的最早到期，轻量新建待确认在完整目录降级/缺失时同样显橙并按期自动退橙；`dispose()` 清理。修正 `official-agent-state.ts:42-47` 与真实 0.22.4 相反的“轻量投影没有 metadata”注释。`tests/browser/host.jsx` 拆分完整目录与轻量通道（`fullAgentsError`/`failFullAgents()`/`updateLightAgents()`/`recoverFullAgents()`）忠实复现“目录 error/重试失败保留旧完整快照 + 轻量已更新/新建待确认”最坏时序。**先红后绿**：旧生产代码上新增模型/目录回归 3 红（`artifacts/self-check-204/fix-207b/logs/rws01-red-unit.log`）与真实浏览器两条最坏时序回归 2 红（`rws01-red-browser.log`：降级后轻量提交 `sendFailed:true` 橙色不退、仅轻量存在的待确认不亮橙）→ 修复后模型 17/17 绿（`rws01-green-unit.log`）与真实浏览器两条全绿（`rws01-green-browser.log`）。
- **RWS-02（建议）Windows 重命名整树终止**：`server/session-rename.ts` 不再使用只终止 `cmd.exe` 的 SDK `execCommand`；默认执行器改用 SDK `spawnProcess`（保持 argv-only、`shell:false`、`windowsHide:true`）自管 stdout/stderr 各 1MiB 上限与 12s 超时，任一超限/超时调用 SDK `terminateProcess`（Windows `taskkill /PID <pid> /T /F` 整棵进程树）并等待进程退出，再返回 `timeout` + `outcomeUnknown:true`（结果未知不自动重发），不泄露 CLI 原始 stderr。新增真实 Windows `.cmd → node 子进程 PID` 回归：shim 启动写下 PID、稍后准备写副作用标记的孙进程，断言超时返回后整树 PID 已退出且延迟副作用永不发生；另测输出超 1MiB 同样终止整树、快速返回超时未知。自定义 `exec` 注入仅保留既有参数/错误分类单测用途，默认生产路径由真实进程树测试覆盖。
- **RWS-03 / X-01**：修正 `OVERVIEW.md`、`REQUIREMENTS.md` 与本文件已发布 `v0.12.6` 仍写“保持 0.12.5、未发版、待验收”的过时现时态为历史时间线 + 已发布事实，R50/R73 与 R72 现时态同步为已发布；新增本 `## Unreleased`。`paseo-plugin.json` 的 `requirements.paseo` 由 `>=0.22.2` 抬升至 `>=0.22.4`（与共享母版 `REQUIRED_PASEO` 一致），经 `node scripts/sync-gates.mjs --apply --repos remote-workspaces-sidebar` 同步门禁模板。版本号保持 `0.12.6`，只推 `origin dev`。
- **邮箱脱敏横扫**：`shared/ui-error.ts` 的唯一显示漏斗 `formatUiError` 在共享配置中启用 `redactEmails: true`、占位 `[邮箱已隐藏]`（先脱敏后 300 字截断），不再放过普通邮箱；与 `server/local-daemon-connection.ts#redactAndCapLog` 的 `redactEmails: true`（`[邮箱已隐藏]`）一起覆盖本仓全部脱敏出口。`tests/ui-error.test.mjs` 新增“RWS-03 email sweep”断言区（未知错误、中文提示、多地址、路径/凭据/邮箱组合、300 边界均无明文或局部泄漏）；`tests/path-redaction-vectors.test.mjs` 对共享默认向量 `email-default-kept` 仍验证共享模块默认行为，同时断言 RWS 漏斗遮蔽该普通邮箱。全套单测/结构/真实浏览器与门禁日志见 `artifacts/self-check-204/fix-207b/logs/`（不入 Git）。

## v0.12.6（2026-12-24）

### 派单 186：R73 紧凑微折叠空闲行 + R50 侧边栏统一橙色待确认（基于 `v0.12.5` `a5d246a`；开发阶段在功能分支 `feat/r50-pending-and-r73-idle-row` 以 0.12.5 开发，随后已正式发布 `v0.12.6` `97d0234`；派单 207-B 修复已随 `v0.12.7` 发布，见本文件 `## v0.12.7` 的派单 207-B 条目）

- **R73（REQ-12）空闲切换入口由文字按钮改为贴合树结构的紧凑微折叠行**：新增纯函数模块 `client/idle-toggle-presentation.ts`，`client/host-tree-view.tsx` 新增 `IdleToggleRow` 取代空闲位的 `QuietTextButton`。可见文案折叠态只写 `N 个空闲`、展开态写 `收起空闲`，旧 `查看全部 (N 个空闲)` 从 DOM 与无障碍名彻底移除；无障碍名保留完整动作与数量 `展开 N 个空闲会话` / `收起 N 个空闲会话`，并输出 `accessibilityState.expanded`。左侧在与会话状态图标列完全相同的顶层 `paddingLeft` 与 `rowGlyphBoxSize(fs)` 图标槽内居中放置淡灰小箭头（折叠 `▸` ChevronRight、展开 `▾` ChevronDown，静止 `theme.colors.foregroundMuted`，绝不使用 accent 绿或亮色），紧跟更小号（设计 `fs(10)`、默认宿主实际 11px）`foregroundMuted` 常规 400 文案，左缘与会话标题列一致；透明底无边框，悬停/按下仅以微弱中性 `surface2` 与 `foreground` 反馈并即时恢复。桌面行高收紧为 24px（旧 28px），粗指针保持 ≥44px 触控热区；活跃+空闲混合工作区与全空闲工作区统一同一组件与几何；1280 与 390（浅/深）真实 Chromium 像素级验证图标槽左缘/中心/实际箭头中心、标题列、引导线贯穿、块后 6px 间距、无横向溢出及真实 ▸/▾ 点击切换。`显示更多`、搜索标题命中例外与 attention 五条分页语义不变。
- **R50（REQ-13）侧边栏只读官方完整快照的待确认元数据并统一显橙**：`OfficialAgentSnapshot` 补充只读 `metadata`；`client/official-agent-state.ts` 严格按 `session-workbench` 唯一权威契约新增 `SESSION_WORKBENCH_CHOICES_METADATA_KEY = "session-workbench-choices"`、`pendingUserChoicesStatus`、`hasPendingUserChoices(complete, now)`、`earliestPendingUserChoicesExpiresAt`——仅非归档、非 `closed` 会话；metadata 自有该键且文档/`cards` 为记录；`doc.archivedAt == null`；卡片仅当 `submission == null && resolved == null && typeof expiresAt === "number" && Number.isFinite(expiresAt) && expiresAt > now` 才待确认；缺失/损坏/数组/错误类型/原型继承/抛异常 getter 全部 fail-closed。`client/session-model.ts#decorateSessionStates` 以同一评估时钟 `nowMs`（`buildSessionIndex` 透传）把待确认顶层会话提升为官方最高优先级 `needs_input` 橙色警告 `AlertCircle` 与「需处理」无障碍，不新造第七态；`summarizeSessions` 的活跃分子、`leadKind`、`running/idle` 自动按有效桶重算，native done 被提升后自动进入默认展开列表。
- **一处根治折叠工作区、项目、主机、置顶、状态分组与排序**：`client/tree-model.ts` 新增唯一有效工作区指示器规则 `effectiveWorkspaceIndicator(nativeIndicator, sessionSummary)`（仅当已显示摘要 `leadKind === "needs_input"` 时升级，其余保留宿主原生）。`WorkspaceRow` 折叠/展开两种状态均用有效指示器派生警告环 `StatusGlyph`、`indicatorVisual`（橙色 tint）、无障碍状态「等待输入」与 `CountBadge`；`HostTreeSidebarView` 用同一 `resolveWorkspaceIndicator` 驱动 `useWorkspaces` 的 `orderBy`（运行优先）与 `groupBy`，`encodeProjectGroupMeta`/`workspaceGroupKeys` 同步有效 indicator，使项目头最严重度、状态 `needs_input` 分组与头图标自然升级；置顶/主机头计数分子经 `mergeSessionSummaries` 的 `leadKind` 统一橙色。不再存在只读 `workspace.indicator` 而漏掉折叠工作区的分支。
- **到期自动退场、单定时器与性能**：`OfficialAgentStateDirectory` 维护全目录唯一轻量待确认到期定时器（`scheduler` 与 `now` 可注入测试）：每次 notify 清旧定时器并按保留完整快照活跃卡片最小 `earliestExpiresAt` 重排一个 `setTimeout`（下限 1ms，上限 `2147483647`ms 防远到期溢出热旋，醒来仅重评估/重排并 notify）；到期回调不依赖任何新 `agent_update` 或 RPC，组件以独立 `officialEvalNowMs` 重新装饰自动恢复原官方 running/waiting/attention/done/failed 状态与颜色。`dispose()`/卸载必定 `clearTimeout`，无活跃卡片或移除快照不残留定时器。评估时钟与传给会话行相对时间的分钟钟分离，避免普通实时更新令全部 memo 行重绘，1000 行单会话更新仍仅重绘 1 行。提交（含 `sendFailed:true`）、`resolved` 撤回/已解决或 `expiresAt <= now` 即时/到点退场；子会话待确认仍被 R72 源头 `isChildSession` 无条件排除，不进入任何列表、计数、图标或汇总。
- **测试先红后绿与文档同步**：新增 `tests/r50-pending-choices.test.mjs`（10 项中 7 项 R50：契约防御/最早到期/全官方桶提升恢复/索引与子会话隔离/有效指示器分组排序/目录单定时器/远到期 clamp 与 dispose）、`tests/r73-idle-row.test.mjs`（3 项纯文案/无障碍/退役文案与非法计数）、`tests/ui-structure/host-tree-view.test.ts` 两项（R73 真实组件树样式槽/图标/点击状态；R50 真实目录订阅注入下折叠/展开橙色图标与各级计数）以及 `tests/browser/ui.test.mjs` 三条真实 Chromium（R73 1280/390 × 浅/深四组合；R50 四组合全链路＋动态生命周期与定时自动退场）。旧 `v0.12.5` `a5d246a` 生产代码上先跑红基线：`E:\ai-workspace\杂项\artifacts\self-check-133\fix-186\red-r50-r73.log`（R50 单测 7/7 红、R73 单测缺新模块 1 红；UI 结构 2/2 红：旧码找不到 `展开 3 个空闲会话`、仍只列 native running 且无橙色；真实 Chromium 3/3 红：等待新空闲行/橙色超时）。实现后同步演进旧测试中过时的文案、DOM 文本节点、桌面行高与状态分组期望（R72 空闲入口、R47 三视图状态分组、R160 r9-ui-fix 两处、R-ShowAllIdle 两处、R70 palette；1000 行性能守卫保留并因评估时钟分离继续通过），未削弱任何功能、分页、引导线、触控或语义色守卫。全套门禁日志 `artifacts/self-check-133/fix-186/gates-r50-r73.log`，改前/改后桌面 1280 与 390 浅/深截图在 `artifacts/self-check-133/fix-186/screenshots/`（均不入 Git）。`REQUIREMENTS.md` 新增 REQ-12/REQ-13 并修订 REQ-09/REQ-10 视觉口径，`OVERVIEW.md` 同步现时态。开发阶段插件 `version` 保持 `0.12.5`、SDK `0.22.4` 精确不变，先普通推送功能分支 `origin/feat/r50-pending-and-r73-idle-row` 待验收；随后验收通过并由发布提交 `97d0234` 正式发布 `v0.12.6`（package/lock/manifest 均为 `0.12.6`，tag `v0.12.6`），未安装到任何主机。

## v0.12.5（2026-12-24）

### 派单 177 前置：SDK 精确对齐 Paseo 0.22.4

- 公司-pc 已运行 Paseo `0.22.4`（CLI `paseo --version` 与 `check-host-compile` 探测的 `D:\software\Paseo` 一致），而 `v0.12.4`（`c4e761c`）仍精确 pin `0.22.3`，真实宿主编译门禁因版本不等直接拒绝。本前置提交只把 `@getpaseo/protocol`（dependencies）与 `@getpaseo/client`、`@getpaseo/plugin`（devDependencies）由精确 `0.22.3` 升到精确 `0.22.4`，并同步 `package-lock.json`（连同 `@getpaseo/relay` 锁定到 `0.22.4`）；`paseo-plugin.json` 的运行底线 `requirements.paseo >=0.22.2` 保持不变，插件自身 `version` 仍为 `0.12.4`。
- 只读比对 npm `0.22.3` 与 `0.22.4` tarball：`@getpaseo/plugin` 仅 `dist/server/lifecycle.d.ts` 与 `package.json` 变化；`@getpaseo/client` 仅内部 `dist/sync/registry.js`/`.d.ts` 与 `package.json`；`@getpaseo/protocol` 的 `PluginAgentSnapshot` 与 `agent-state-bucket` 未变，变化在 `agent-attention-notification`/`messages`/`notification-preferences`/`validation/ws-outbound-envelope` 的声明与实现；`@getpaseo/relay` 增加 `pending-sends` 并更新 Cloudflare 适配/加密通道。本插件只使用公开 `addSidebarView`/`useAgents`/`deriveAgentStateBucket` 等稳定入口，业务代码零改动，`OVERVIEW.md` 现时态 SDK 叙述同步为 `0.22.4`。`check-docs` 的 SDK pin 门禁是唯一版本锁定检查（无独立单测文件）。

### R72 / 派单 177：侧边栏彻底排除子会话展示与计数（开发阶段在功能分支 `feat/hide-subagent-sessions`；已随 `v0.12.5` 正式发布）

- **用户原始需求**：iPhone 侧边栏截图显示置顶 `杂项` 在父会话下缩进列出子会话并把计数算成 `3/6`，`公司-pc` 把跨主机子会话算成 `2/7`。用户要求：“只需要列出工作区下的会话，会话下的子会话没必要列出，也不应该作为计数”。
- **统一子会话判定（与 `paseo-island-reporter/server/filter.ts` 完全一致）**：`client/session-model.ts` 的 `encodeSessionGroup` 计算 `isChild`：`Boolean(agent.parentAgent)` 或非空 `parentAgentId`，或 `labels` 自有键 `paseo.parent-agent-id`，或自有键 `paseo.parent-server-id`（只看 `Object.hasOwn`，值与继承键无关）。`EncodedSessionWire` 与 `SessionRowSnapshot` 携带 `isChild`，解码保留旧 v1 缺省 wire 按父指针回退、非布尔拒收；新增并导出纯函数 `isChildSession(row)=Boolean(row.isChild||row.parentAgent)`。
- **一处根治、全部下游一致**：`buildSessionIndex(rows, options, previous)` 在官方桶装饰后、分组前无条件 `if (isChildSession(row)) continue;`，不受 `showBackgroundSessions` 影响。于是 `visibleRows`、`listedTree`（默认工作区列表）、`withIdleTree`（查看全部空闲/收起空闲）、`matchedTree`/`searchListedTree`/`titleMatches`/`titleHit`（搜索）、`summaryAll`/`summaryMatched`、`unlistedIdle`/`unlistedIdleInOwnSearch`、工作区 `CountBadge`、置顶/项目/主机/状态组头与 `hasSessionsForArrow` 全部自动只统计顶层工作区会话；仅有子会话而无顶层会话的工作区计数为 0、不显示展开箭头、不列出任何子行。`host-tree-view.tsx` 的 `workspacesWithAgents` 也跳过子会话且只认顶层非后台会话，并删除不再可达的跨主机“来自 …”副行/无障碍文案与 `sessionOriginHostId`；通用 `buildSessionTree` 原始森林原语保留既有嵌套/断环/6000 层深栈单测，但生产显示索引不再向其传入子行。
- **父会话归档级联预警完整保留**：`AnchoredActionMenu`/`SessionPopoverMenu` 仍接收未过滤的原始 `sessionRows`（含同工作区/跨工作区/跨主机/后台/标签子会话）；`computeSessionArchiveImpact` 与紧凑确认文案“连同 N 个子会话，M 个运行中将中断”继续按宿主同主机同工作区递归规则从全量快照计算，打开独立标签页的子分支仍不计入级联数。
- **测试同步（先红后绿，未削弱有效守卫）**：新增 `tests/r72-hide-subagents.test.mjs` 覆盖三重信号/旧 wire 容错、同工作区子会话、多层孙/曾孙、跨工作区、跨主机、仅标签/仅 `parentAgentId` 识别、后台子会话开关、默认树/查看全部/搜索/摘要/隐藏空闲、仅子会话工作区零计数及归档影响不变；真实 Chromium 新增 1280/390 R72 全场景用例（工作区/项目/主机/置顶计数、箭头、默认/查看全部/搜索、无缩进/无来源副行、归档弹窗仍报 `连同 4 个子会话，3 个运行中将中断`）。旧模型/UI 结构/浏览器断言按新权威期望演进：`session-model.test.mjs`（空闲父的运行子会话不再提升/不再嵌套计入、隐藏/归档/跨工作区/跨主机父的子会话一律排除；通用 `buildSessionTree` 原语与全部归档级联/深栈/六桶/摘要测试保留）、`r9-additions.test.mjs`（官方父桶与归档计数保留，子行不列出不计入）、`show-all-idle.test.mjs`（查看全部只列顶层空闲，不再父子缩进）、`host-tree-view.test.ts`（仅子会话的远端工作区无计数/无箭头/无会话行，等待态原生 Clock 与官方父会话隐藏空闲仍验证）、`ui.test.mjs` 的 R47 桌面流/R3-01/归档确认/R160 对齐用例与 R67 改名（目标由子会话改为同置顶工作区顶层第二会话，仍用不同 UUID 验证本机+跨主机独立路由与宿主推送）；R160 六桶/非 done/搜索例外/attention 五条上限/分组求和/R6 紧凑确认框/R-ShowAllIdle 查看全部与分页/R70 配色全部保留并通过。红基线 `artifacts/self-check-133/fix-177/red-r72.log`（旧生产码上纯模型/UI结构/浏览器改写用例均按预期红），实现后全套门禁日志 `gates-r72.log`、桌面 1280 与 390 对比截图均在 `artifacts/self-check-133/fix-177/`（不入 Git）。同步更新 `REQUIREMENTS.md`（新增 REQ-11、修订 REQ-07/08/09 旧口径）、`OVERVIEW.md` 现时态说明。开发阶段先普通推送功能分支 `origin/feat/hide-subagent-sessions` 待验收，未安装到主机；随后验收通过并已随 `v0.12.5` 正式发布。

## v0.12.4（2026-12-23）

### R70 / 派单 172：侧边栏整体配色收敛调优（基于 v0.12.3 `ffd4de7`）

- **用户反馈与目标**：iPhone 真机查看 v0.12.3 后指出“查看全部”“几个空闲”“收起空闲”等绿色文字过于扎眼、不希望吸引太多目光，要求调整整体风格配色。核心原则：让视觉焦点回到会话标题与真正的状态图标/计数，所有次级操作与导航筛选退居克制的有机中性灰，贴合 Paseo 原生极简质感；只收敛过多亮色噪音，保留全部功能、布局、热区与对齐。
- **次级展开/收起文字按钮去绿**：`client/host-tree-view.tsx` 新增共享 `QuietTextButton`，`查看全部 (N 个空闲)`、`收起空闲`、`显示更多` 去掉 `theme.colors.accent` 与 `fontWeight:"600"`；静止态改为 `foregroundMuted` + 常规 `400` 字重 + 小号 11px 级透明底无边框，仍左对齐会话文本列；悬停或按下仅轻提亮到 `foreground` 文字与微弱 `surface2` 底色，移出/释放恢复，绝不抢会话行目光。粗指针触控热区 ≥44px、桌面 ≥28px、1px `border` 引导线贯穿按钮与空闲行、块后 6px 间距、展开/收起/分页全部逻辑不变。
- **筛选/排序胶囊去绿框改中性分层**：`ToolbarChip`（按主机 / 按状态 / 最近 / 名称 / 运行优先）不再使用 accent 描边。选中态为 `backgroundColor: surface2` + 柔和中性 `borderColor: border` + 中性 `foreground` + `fontWeight:"600"`；未选中态透明底 + 同一柔和 `border` + `foregroundMuted` + `400`。浅色主题选中为浅灰面深色半粗字、深色主题选中为 `#374151` 中性面亮字，两种主题下选中/未选中都一眼可辨且不刺眼不花哨。
- **置顶图钉中性化**：置顶分区标题与置顶工作区行的 `<Icon name="Pin" .../>` 由 `accent` 改为 `foregroundMuted`，不再与官方状态圆点争色。
- **明确保留的语义彩色**：官方会话/工作区状态图标及计数分子（运行中蓝、等待中青、待确认橙、出错红）、有新结果 7px 绿点、重命名对话框“保存”主按钮（accent 填充 + accentForeground）、危险归档/移除按钮（statusDanger 红底 + accentForeground）全部保留未动；`CountBadge`/`indicatorColor`/`indicatorVisual`/`sessionCountColor` 映射不改。所有行高、工作区标题 600 / 会话标题 400、灰色空闲 Circle、图标与右侧“…”同列、菜单与对话框布局均不变。
- **测试与文档同步**：新增三条 R70 真实 Chromium 计算样式用例（1280/390 × 浅/深，覆盖静止/悬停/按下/恢复与真实点击切换、Pin 中性、语义色保留）；测试替身 `tests/browser/host.jsx` 的 `Pressable` 补齐 `onPressIn/onPressOut/onHoverIn/onHoverOut` 转发。旧 `R-ShowAllIdle` 用例中唯一硬编码旧视觉的 `fontWeight === '600'` 断言同步为 `400` 并新增 `foregroundMuted` 断言，未削弱任何功能/布局断言。同步 `REQUIREMENTS.md`（新增 REQ-10、修订 REQ-09 第 4 条视觉口径）与 `OVERVIEW.md` 配色层级。严格先红后绿：旧 v0.12.3 `ffd4de7` 上新用例 2 红 1 绿（红基线日志 `artifacts/self-check-133/fix-172/red-r70.log`，语义色守卫本就为真），实现后三条 R70 + 两条 REQ-09 全绿；改前/改后桌面 1280 与手机 390 × 浅深两套主题截图保存 `artifacts/self-check-133/fix-172/screenshots/before|after/`（均不入 Git）。本次为补丁版本 v0.12.4，不升级主机插件、不重启正式 Paseo、不改依赖/宿主底线。

## v0.12.3（2026-12-23）

### R-ShowAllIdle：展开工作区后按需查看全部空闲会话

- 去掉展开块底部不可点击的静态“另有 N 个空闲未列出”，替换为克制的 accent 色文字按钮 `查看全部 (N 个空闲)`；点击后列出当前工作区全部官方空闲（`done`）会话，按钮切换为 `收起空闲`，再点只收起空闲并恢复默认非空闲列表。
- 不点击时默认态不变：混合工作区仍只列非空闲；全空闲工作区展开后先显示按钮，不自动列 done。空闲行复用正常会话行：灰色空闲图标、可点击打开、右侧“…”含重命名等全部菜单均可用。
- 模型新增增量 `withIdleTree` 完整可见树（不改默认 `listedTree` 与任何统计/官方状态），保留正常排序与父子缩进，每个会话恰出现一次；折叠工作区、查询改变或清空搜索会重置临时展开态，标题命中 done 仍按原搜索规则自动展示。
- 与“显示更多”衔接：done 根不占 completed-unread 名额，查看全部不会绕过 attention 分页；显示更多与查看全部组合后无重复、无丢行，收起空闲不会误收起已显示的非空闲行。
- 真实 Chromium 1280/390 × 浅/深 + 390 粗指针 44px 热区验证；1px 引导线贯穿默认按钮、展开后空闲行和收起按钮，块后 6px 间距、图标同列、右侧“…”同列保持。旧 v0.12.2 上纯模型与真实浏览器红基线均失败，新码全绿；真机物理屏/触感仍为 device-only。
## v0.12.2（2026-12-23）

### R67：会话菜单重命名（目标主机官方 CLI）

- 会话“…”菜单新增“重命名”，位于“复制会话 ID”之后、分隔线之前，复用工作区 Pencil 图标、菜单间距与共享紧凑改名对话框；预填当前标题，支持保存/取消/Enter/Esc、提交中禁用防重复，空白/控制字符/超200不可提交，trim后原名直接关闭不发请求。
- 目标会话所在主机的插件服务端通过公开 `@getpaseo/plugin/server#execCommand`（shell:false、argv数组、超时）执行该机官方 `paseo agent update --json --name=<标题> -- <agentId>`；定位宿主 `PASEO_CLI`/随包资源/PATH，不走 internal/私有RPC/直改文件。客户端只选择目标 serverId executor，不转发其它主机、不自动重发；离线/插件过旧未就绪/已归档不存在/超时结果未知分别中文提示，失败保留输入，标题只由宿主推送/持久化为真值。
- 真实隔离 daemon 验证已完成关闭的持久化会话可改名、重启后保留；真实 Chromium 1280/390 浅深验证菜单/对话框/键盘缩小可视区域。**Windows `.cmd` 参数边界（主控裁决方案1）**：使用官方公开 `.cmd` 通道时，ASCII 英文双引号 `"` 与 CR/LF/控制字符均明确拒收，绝不静默改字；英文双引号返回脱敏中文“Windows 端官方命令行暂不支持英文双引号，请改用中文引号或去掉后重试。”，界面保留草稿，中文引号可用。`& | % ^`、前导横线安全作为标题值，不解释为命令或选项；不依赖或硬编码 `app.asar.unpacked` 内部打包路径。边界由目标主机服务端按实际执行平台与命令类型判定：POSIX/Linux/macOS 直接 `paseo`（如 cage）及 Windows 直接非 `.cmd/.bat` 可执行文件可原样透传英文双引号，共享客户端校验保持平台中立，避免误杀跨主机合法改名。
## v0.12.1（2026-12-23）

### r9-ui-fix：工作区层级辨识、展开引导线与计数固定列

- **有会话始终有展开箭头**：只要工作区可见会话总数大于 0（包括全部为官方 `done` 空闲的会话）就显示箭头；全空闲展开后显示原有“另有 N 个空闲未列出”提示，不列任何 `done` 行。只有会话总数为 0 的工作区不画箭头，左侧占位宽度、整行点击打开与触屏热区保持不变。
- **展开块引导线与间距**：展开且有内容（列出会话或隐藏空闲提示）的块在箭头列中心绘制 1px 细竖线，颜色使用当前主题现有边框令牌，从首行贯穿至块末；块后固定留 6px 小间距再到下一工作区，避免无箭头工作区被误认成会话行。
- **右侧计数列对齐**：工作区行始终保留固定宽度的计数槽（随字号缩放），有会话时数字右对齐显示在槽内，零会话保留空槽；`1`、`3/5`、`10/25` 等常见长度下所有工作区行的“…”按钮保持同一列，长标题继续弹性省略。
- **适用与不变量**：置顶区、按主机、按状态共用同一 `WorkspaceRow`；会话图标与工作区图标仍同列，工作区标题保持 600、会话标题 400，行高与点击热区不变；官方状态、隐藏空闲计数、分组会话求和规则不变。真实 Chromium 在 390／1280、浅色／深色四组合验证并重拍截图；完整门禁结果以发布记录为准。

## v0.12.0（2026-12-23）

### 派单 160 / R47 v0.12.0：官方会话状态、左移对齐、只列非空闲与分组会话计数

- **唯一官方状态源**：侧边栏会话不再由插件自行推导。新增 `client/official-agent-state.ts`，状态逐会话委托公开 `@getpaseo/protocol/agent-state-bucket#deriveAgentStateBucket`，输入取每台在线主机（本机与跨主机）公开 `getPaseoClient(serverId).agents.list({includeBackground:true,filter:{includeArchived:false,includeBackground:true},subscribe:{}})` 的完整 `PaseoAgent`；每机一个订阅、翻完所有 cursor 页并消费 `agent_update` upsert/remove，不轮询、不逐会话 refresh。官方六桶显示为需处理、出错、运行中、等待中、有新结果、空闲；看过的错误与普通初始化按官方归空闲，删除旧 `sessionStatusKind` 自写映射、父子推导等待、工作区“有效状态”合成及旧空闲名额逻辑。工作区左侧图标、底色、运行优先排序与按状态分组恢复使用宿主原生 `indicator`。
- **订阅失败自动恢复与权威新鲜度**：期望在线主机集合与实际连接分开；首次 list、翻页或订阅 error 时仍期望在线的主机由目录类自动按 1、2、5、10、30 秒退避重建，此后每 30 秒，每机至多一个计时器，订阅建立且全部分页完成才清零。离线/卸载取消计时并释放，旧连接迟到 snapshot/update/error 完全隔离。连接有效时完整快照始终权威、不闪回空闲；失效时完整不旧于精简 `updatedAt` 则继续用，精简更新则由同一官方函数按精简字段重算。翻页不覆盖建连后的实时更新（含同 `updatedAt` 不同 `waitingOn` 与实时移除）；只有完整重建翻完所有页后才清理该主机已不存在的旧快照，中途失败不清理；snapshot 缺 `entries` 直接忽略，不回落旧首屏。
- **只列官方非空闲**：工作区展开仅显示非 `done` 会话；空闲父有可列子时提升顶层；官方 `done` 仍计入总数、隐藏并在无障碍注明“另有 N 个空闲未列出”；搜索标题命中的 `done` 行照常显示；“显示更多”仅用于顶层 `attention` 有新结果超过 5 个，其他活跃行与搜索命中的 `done` 行豁免。归档确认仍统计全部级联子会话（含隐藏后台/空闲）。运行→完成未读→查看变空闲即时移出；全空闲无箭头、无空行、不跳标题、保留展开偏好，重新活跃恢复按偏好展开，键盘焦点行消失回收到所属工作区。
- **对齐与字重**：顶层会话状态图标与工作区图标同列、标题对齐工作区第二行；子级沿用共享步长且视觉深度仍封顶两级；显示更多、全局空状态与跨主机“来自 …”副行跟随同一会话文字边界。工作区标题统一加粗 `600`（选中、未选中、活跃、未读标题或 done 无会话行均同），会话标题保持常规 `400`；选中继续以 `surface2` 背景与未选中的原生状态底色/透明背景区分，前景色不变，桌面与移动一致。
- **分组标题统计会话**：置顶、主机、项目、按状态分组标题数字统一来自各成员工作区行展示的 `SessionSummary` 求和，分子只含官方活跃桶（需处理/出错/运行中/等待中），全组颜色取最紧急官方活跃桶；`attention`/`done` 不填分子；零会话不显示数字、零活跃只显灰色总数；折叠不改数字，搜索/隐藏后台工作区按现有可见成员规则，跨主机同 ID 独立；无障碍读作“N 个活跃，共 M 个会话”。归档/移除确认仍按工作区语义。
- **验证**：新增/重写官方状态一致性、订阅分页与生命周期、退避重连、失效新鲜度、翻页实时优先、重建清理、缺失 snapshot entries、列表过滤、搜索例外、摘要聚合与真实 Chromium 对齐/字重/分组计数用例；发布前完整门禁主单测 789/789、UI 结构 34/34、真实浏览器 38/38，typecheck、build:check、`--managed-install`、requirements（140 绑定）、docs、log-sanitize 全 PASS。截图证据见主控验收记录，不随插件分发。
- **兼容性**：公开 SDK/宿主要求保持 `0.22.3`／`>=0.22.2`；不提升最低 Paseo 版本、不改依赖；本次升 minor（新增会话视图、官方状态自动恢复与分组展示能力）。


## v0.7.0 变化

- daemon 以 `0.0.0.0` 或 `[::]` 监听时，移除项目能正确连接到本机 daemon。
- 「复制 CLI 删除命令」失败时弹出错误提示，不再产生未捕获的 Promise 异常。
- 移除失败后，菜单状态记录最新的主机在线状态，再次重试时以此为依据。
- 本机 `serverId` 获取失败后不再永久放弃：启动阶段有限次重试，后续调用时惰性重取。
- 最低 Paseo 版本提高到 `>=0.20.3`，SDK 升级到 `0.20.3`。

## v0.7.1 变化

- 快速连续修改偏好（例如连续折叠两台主机）不再丢失后一次操作：保存被串行化，界面立即显示本地结果。
- 主机“连接中”显示为“连接中”而不是“离线”，并在重连期间保留其上一次的工作区状态指示；不在主机目录中的主机显示为“状态未知”，其“新建工作区”和“移除项目”入口不可用。
- 工作区数据由 5 个并行订阅合并为 1 个，搜索和状态变化时的重算开销相应降低。
- 已移除的主机或项目留下的折叠状态会在下次保存偏好时清理。
- 移除项目失败时按稳定错误码决定是否换路，不再依赖中文文案；请求发出后连接中断会被报告为“结果未知”且不会自动重发。
- 窄侧边栏中，工作区标题保留最小宽度；“协作 N”“子任务 N”徽标在标题行放不下时移到第二行。

## v0.7.2 变化

- 折叠键按主机裁剪：只有归属主机在线且数据已到达时，该项目已不存在的折叠键才会被清理；离线或仍在加载的主机的折叠状态不再丢失。
- 移除项目失败的提示去掉传输层包装（`requestType=… code=…`、`Request failed: ` 前缀与 `[RWS_*]` 代码），只显示可读的失败原因。
- 删除按中文文案匹配的旧回退：不带错误码的服务端消息视为未知失败，不换路、不重发（见上文“移除项目的执行路径”）。

## v0.7.3 变化

- 宿主的工作区列表与项目列表是分别到达的。此前某台在线主机的工作区先到、项目列表尚未到达时，一次偏好保存会把该主机的全部项目折叠键误当作已失效而清除；现在只有项目列表真正到达后才会裁剪该主机的项目键，工作区分组本身不再被视为“数据已到达”。

## v0.7.4 变化

- 0 项目的在线主机不再永久滞留失效折叠键：侧边栏对每台在线且项目列表为空的主机，在每个“空列表段落”发起一次 `getPaseoClient(serverId).projects.list()` 只读探测，权威应答为空即视为“项目列表已加载”，其已删除项目的折叠键在确认后的下一次偏好保存时被清理。只有发起探测时段落仍是当前段落，应答才会确认（段落中途项目列表变非空再变空会重新探测，旧应答作废）；探测失败、宿主未提供该 API 或主机离线时保守保留，不裁剪；每个段落至多探测一次，失败不重试。
- 重连窗口搁浅的偏好变更自动补存：设备设置在保存往返期间短暂不可用导致排队变更搁浅时，设置恢复 ready 后控制器立即恢复保存，不再等到下一次用户操作；补存仍遵守既有的冲突重放 / 回滚契约。
- “确定失效”的保留项目折叠键（归属主机已移除、或无法归属任何已知主机）设有全局上限（200 个），超限按最旧优先淘汰，覆盖频繁增删主机时已移除主机键的累积；仍登记主机（离线 / 加载中）的键永不因上限淘汰，仍存在的项目键永不淘汰；主机目录未应答时不淘汰任何键。

## v0.9.0 变化

- 状态完全信任 Paseo 原生工作区指示器：删除整套跨主机血缘推导引擎（状态覆写、「跨主机运行中 / 跨主机待确认」与「协作 N」「子任务 N」徽标及其跳转菜单项）。等待状态与跨主机子任务等待由 Paseo `>=0.21.2` 原生 `waiting` 指示器与 `waitingOn` 等待计数承载，不再被客户端推导掩盖。
- 全主机 `useAgents` 订阅精简为仅按 `a.workspace.key` 维护后台工作区归属，零 JSON 序列化，不随 agent 状态或标题更新重投影；「显示后台工作区关闭时，含未归档活跃会话的后台工作区仍强制显示」契约保持不变。
- `compareWorkspaceSnapshots`、`encodeProjectGroupMeta`、`workspaceGroupKeys` 去掉额外的指示器解析参数，`assembleHostTree` 去掉跨主机协作 / 父会话活动参数，项目与主机状态直接由原生指示器聚合。
- 最低 Paseo 版本提高到 `>=0.21.2`，SDK 升级到 `0.21.3`。

## v0.9.1 变化

- 保留「移除项目」，并修复非环回监听与本地 IPC 的兼容：监听地址改由 Paseo 的 `parseHostTarget` 解析，通配地址仍映射到环回；Unix Socket / Windows 命名管道改走本地 IPC（`ws` 的 `socketPath`），不再直接报“不支持”。Paseo 0.21 起只在环回或本地 IPC 上接受本地凭证，非环回 LAN / Tailscale 监听会在读取凭据前明确报错，避免静默发送注定被拒的 `localCredential`。
- 确认前的本地活动提示一行显示：工作区归档为`将中断 N 个活跃代理`（无活跃时代之以`仅隐藏，不删除磁盘文件`），移除项目把实时工作区归档数与活跃代理数合成一行（`归档 N 个工作区并中断 A 个代理`等）。宿主返回的具体warnings/错误仍全文经`formatUiError`可见，不吞关键后果；旧“将同时停止 N 个…”冗长复句已被r6紧凑文案取代。
- 渲染纯度与 Hook 规则：`readiness.observe` 从渲染期迁入 `useEffect`；去掉 `useAgents` 的条件调用与 `getPaseoClient` 的运行期存在性检查；`WorkspaceRow` 用字段 selector + 浅比较订阅，无关 metadata 变化不再重渲染整行。
- 新增全局动作、快捷键 `Mod+Shift+H` 与 Command Center 条目，一键在「主机与项目」和 Paseo 默认侧栏之间切换，不占用视图工具栏空间。
- 新增 `@getpaseo/protocol` 与 `ws` 运行时依赖，安装时以 `npm ci --omit=dev` 准备 IPC 传输。

## v0.9.4 变化

- 适配上游 #13415 私有 IPC（`ownerEndpoint`）：「移除项目」优先拨 `paseo.pid.ownerEndpoint` 本地命名管道 / Unix socket（owner 预准入，无需 `local-credential`，hello 不带 `auth`）。（本条当时「新 daemon 不再写 `local-credential`」的表述对 0.21.5 不成立，已在下文「dev 变化」纠偏：0.21.5 仍无条件写该文件，legacy 为现生效主路径、owner 轨为前向兼容保留。）
- 旧 daemon 回退容错：无 `ownerEndpoint` 时回退 `listen` 环回/本地 IPC，`local-credential` 缺失、为空或非法一律按无凭据连接，彻底消除 `ENOENT` 抛错。
- 陈旧 `ownerEndpoint`（daemon 重启换管道名等）连接失败时自动回退一次本地 `listen`；每次移除都新鲜读取 `paseo.pid`，重启后的新随机管道名即时生效。
- IPC 拨号统一为上游 21b2705 形状：`new WebSocket("ws://localhost/ws", { createConnection: () => net.connect(socketPath), maxPayload })`，Windows 命名管道实测稳定。
- 安全边界不放松：`ownerEndpoint` 仅接受合法本地 IPC（Windows 命名管道 / 绝对 Unix socket 路径），远程 UNC、目录穿越、相对路径与非 IPC 目标一律拒绝；非环回监听仍在拨号前明确报错。
- 新增真实 OS 级本地 IPC 集成测试（`tests/project-remover-ipc.test.mjs`）：真实 `http` + `ws WebSocketServer` 监听 Windows 命名管道 / Unix socket，覆盖无凭据 owner 握手、无 `ownerEndpoint` 无凭据不抛 `ENOENT`、陈旧端点回退、重启换新管道重读与远端/注入拒绝。
- 修正 `client/tree-model.ts` 过时的 0.21.3 SDK 注释为 0.21.4。

## dev 变化（Impl-3 文档纠偏 + 底线对齐）

- 连接主路径现时态纠偏（RWS-4，派单 100-D）：舰队统一 0.22.1 后，本机 `paseo.pid` 携带 `ownerEndpoint`（Windows 命名管道），owner IPC 私有通道为当前实际生效的主路径，legacy `listen` 降为回退轨；凭据读取的缺失容错保持不变。此前基于 0.21.5 源码核实的「legacy listen 为主路径、owner 轨休眠」表述在 0.22.1 已不成立（0.21.5 当时属实，作为历史注记保留）；v0.9.4 历史条目原文不动。
- 版本底线统一提高到 `>=0.21.5`（舰队统一底线；此前为跨端底线 min(PC 0.21.5, 移动端 0.21.4)）。
- 私有项目移除执行器、跨主机执行器池与手写 WS 协议层零改动（用户未选 F1，执行器为 #13413 上游缺口下的唯一合法解）；非环回拒拨与 UNC 拒绝等安全边界不变。


## v0.11.0（2026-12-23）

- 派单 152-A（SDK 精确对齐 Paseo 0.22.3，仅推 dev 不发版、不改版本号/tag）：`@getpaseo/protocol`（dependencies）与 `@getpaseo/client`、`@getpaseo/plugin`（devDependencies）由精确 `0.22.2` 升精确 `0.22.3` 并同步 `package-lock.json`（连带锁定的 relay 同为 0.22.3）；`requirements.paseo` 保持 `>=0.22.2`。OVERVIEW 现时态 SDK 叙述同步为 0.22.3，宿主 COMPAT/下限语义与历史记录保留；未改业务代码/版本号/母版。
- 派单 153 / R47（`feat/workspace-sessions` 分支，仅推该分支、不合入 dev、不发版、不改版本号）：侧边栏在每个工作区行下一级显示会话。
  - 新增纯函数模块 `client/session-model.ts`：不可变 `PluginAgentSnapshot` 经 `Group.title` JSON 编码/解码（按对象缓存编码、按标题复用行对象）；**唯一状态映射 `sessionStatusKind`** 与是否载入无关——permission/未知原因/无原因旧 requiresAttention→需处理（AlertCircle 警告色，最高优先、豁免上限）；`status=error` 或 reason error→出错（红叉、排需处理之后、豁免上限）；普通 running/initializing 保持运行中旋转环/启动中灰环（豁免、排在错误之后）；`finished`+requiresAttention 未读→新增「有新结果」（行图标盒内 7px 实心 accent 圆点，低调未读标记，不用警告/危险色，排启动中之后、普通空闲之前，**计入**最近五条且不豁免）；其余 idle/closed→空闲中性空心圆点（普通 closed 绝不显示成出错/done）；真实 0.22.3 `attentionReason` 仅 `finished|error|permission|null`，原生 `deriveAgentStateBucket` 也把 permission 归 needs_input、未读 error 归 failed、其余 finished 归通用 attention（Ready to review），与本次细分一致；插件公开快照无 pendingPermissions，只能据公开 requires/ reason 映射。排序 需处理 > 出错 > 运行中 > 启动中 > 有新结果 > 普通空闲，同桶按 `lastActivityAt` 降序（同值按身份稳定）；标题空白兜底「未命名会话」；中文相对时间（刚刚 / N 分钟前 / N 小时前 / 昨天 / N 天前 / N 个月前 / N 年前）；汇总 `N 个会话[ · M 运行中]` 的 M 同样由 `sessionStatusKind==="running"` 得出，不直接数原始 status。
  - 嵌套与几何：仅同主机且同一工作区可见集合内的父会话挂载子会话，视觉深度封顶 2 级；缩进由工作区真实布局共用常量推导为 `paddingLeft(10) + 箭头槽(桌面 28 / compact 36) + levelStep × (1 + min(depth,2))`，`levelStep = fs(11) + 4 + 2`（Pin 图标 + 标题前导间距 + 2px 余量，默认字号 18px），图标盒与间距同令牌，因此会话状态图标和标题都位于工作区图标/标题右侧（Pin 前缀的置顶标题也至少右 2px），子、孙会话逐级右移；无可见会话的工作区不画箭头，但主按钮内部保留同宽左内边距作为可点击打开工作区的占位。跨主机父不嵌套并标「来自 <父主机名>」，留在自己的工作区；父为后台隐藏/不可见/已归档/在别的工作区时子会话为顶层；有向父指针用显式访问状态确定性断环（环内排序最靠前节点置空父指针），自环同型，不丢行、不递归未断环指针。
  - 上限与后台：`idle`/`closed` 与未读 `new_result` 是受限种类，共享顶层最近 5 个名额，其余显示「显示更多」；20 条 closed+finished 未读最多显示最近五条，不刷屏；顶层自身或任一后代为需处理/出错/运行中/启动中即 exempt，始终显示（旧 closed+permission / closed+error 再多再旧也必可见）；子会话不单独占名额；后台会话默认隐藏，设置页新增「显示后台会话」开关（device 偏好 `showBackgroundSessions`），后台会话不参与后台工作区强制显示口径；工作区无可见会话不显示箭头。
  - 偏好：`HostTreePreferences` 新增 `showBackgroundSessions`（默认 false）与 `expandedWorkspaceSessions`（默认 []，旧文档缺字段由 zod 补默认）；`PreferenceChange` 新增 `showBackgroundSessions` 与 `toggleWorkspaceSessions`；`pruneCollapsedKeys` 扩展为同时按就绪主机清单裁剪陈旧展开键并复用 200 个确定失效键上限，离线/未就绪主机保留（详见「偏好保存」）。箭头按钮独立于「打开工作区」按钮；普通时提交持久 toggle，搜索自动展开期间只翻转组件内临时折叠、不写偏好。工作区行在按主机/按状态/置顶区三处共用同一组件与同一偏好键。
  - 搜索：`matchesSessionTitle` 只匹配可见会话的显示标题（全部词命中，后台隐藏不参与）；会话标题命中但工作区自身不匹配时只渲染命中会话并自动展开，工作区自身也匹配时展示全部可见会话并自动展开；搜索自动展开不写偏好、不改变展开键。根以 `{searchKey,collapsed:Set}` 保存本次搜索的临时折叠：搜索强制展开时点箭头只翻转临时集合（折叠后重点可再展开），即使原本 savedExpanded 的工作区也可临时折叠且零 `saveCalls/settings` 改动；词变/清空即丢弃覆盖，清空必回搜索前保存的展开/折叠状态。
  - 会话菜单（根部单一 `AnchoredActionMenu`）：打开（真实宿主 `navigation.openAgent(ref)` 自带 hostId 跨主机）、复制会话 ID、归档会话（仅此三项，无重命名/中断）。归档走公开 `usePaseo().agents.ref(ref).archive()`（真实 0.22.3 宿主 `createPluginReferenceApi` 对带 hostId 的 AgentRef 解析到目标主机在线 API，SDK 句柄调用 `daemonClient.archiveAgent(id)`）；已核实 `getPaseoClient(serverId)` 同样只在主机在线时可用。二次确认面板按真实 0.22.3 `AgentManager.cascadeArchiveChildren` / `shouldDetachFromArchivedParent` / `detachAgentUnlocked` 语义，从完整未过滤快照（含折叠、隐藏、后台子会话）计算并显示「将一并归档 N 个子会话，其中 M 个正在运行。」：同主机同工作区的后代递归计入；同主机直接子会话跨工作区或打开独立标签页时，宿主只 detach 该直接子节点，其下级仍跟随该子节点均不归档。`detached` 只数直接被分离的直接子节点；`detachedDescendants` 另数其下级保留数。确认文案为「X 个子会话会保留并脱离此会话（其下 K 个也保留）。」，K=0 时省略括号。跨主机子树只披露数量并明确未计入（是否归档取决于所在主机），已 detach 的交接会话无父链接不参与；本插件只归档父会话，不代宿主级联。父会话运行中显示「该会话正在运行，归档会中断当前轮次。」且按钮为「确认归档并中断」，`initializing`/后台工作>0 或存在运行中子会话时也升级为中断确认。`classifySessionArchiveError` 区分明确未连接/未知主机/插件停止（已知失败，可手动重试）与 timeout/传输断开（结果未知）：调用恰一次、提示「归档结果未知，未自动重发，请刷新核对会话状态。」并禁用再次提交。打开/归档失败经 `formatUiError` toast，不白屏。
  - 性能：全树每渲染仍仅调用一次 `useAgents`；`SessionRow` 与 `WorkspaceRow` 记忆化、根回调 `useCallback` 稳定、节点按行对象与深度复用、工作区视图按可见行引用与选项复用；折叠工作区不渲染任何会话行。真实无头浏览器 4 主机 / 200 工作区 / 1000 会话实测（`tests/browser/ui.test.mjs` R47 性能用例，最终 `npm test` 数字见 `artifacts/self-check-133/fix-153/report-153-r3.md`）：首挂载约 1.29s（1000 会话行各渲染 1 次），单会话状态变化约 128ms 且只重渲染该会话行、其菜单触发器与所属工作区行各 1 个（其余 199 工作区 / 999 会话行由 memo 跳过），单次更新 `useAgents` 调用 1 次，折叠一个工作区使其 5 条会话行从 DOM 消失。
  - 健壮性：断环后的 `buildSessionTree` 改为显式帧栈后序构造（复用 `reusableNode` 身份），归档影响 `computeSessionArchiveImpact` 的遍历与跨主机/分离分支子树计数改显式栈，`SessionTreeNodes` 改显式栈前序扁平行渲染；不存在随逻辑父链深度增长的递归。6000 层同主机同工作区单链和跨主机边界下 6001 行深支均完整建成并正确计数，深度仍封顶2。
  - 测试：`tests/session-model.test.mjs` 20 条纯模型用例（原18 + 20条closed/finished未读上限与closed权限/错误必可见1条 + 6000层树与计数边界1条；既有状态/排序/上限/分离断言同步终审口径）；`tests/ui-structure/settings-screen.test.ts` 扩为三行并新增开关保存用例；`tests/ui-structure/host-tree-view.test.ts` 新增箭头只展开/令牌/closed 空闲用例；`tests/browser/ui.test.mjs` 共 27 条（原12既有 + R47 15条：桌面完整流、390宽、显示更多、嵌套/跨主机、搜索自动展开及搜索中临时折叠两次点击零保存、后台开关、归档失败/未知、离线/重连、三视图一致性、增删/重挂载、1000会话性能、几何/占位三视图、级联确认框子会话数、展开键清理、closed finished未读/权限/错误同列的桌面+390截图断言）。测试宿主替身 `tests/browser/host.jsx` 的 `useWorkspace/useProject/useAgent` 为忠实的 `useSyncExternalStoreWithSelector` 语义，并新增会话归档、`useAgent`、`openAgentImpl` 与仅测试用 `renderLog` 探针；`Icon` 按真实像素尺寸绘制 SVG 占位图形、`ActivityIndicator` 绘制可见圆环、`ProjectIcon` 绘制首字母徽记。先红后绿：旧代码首轮纯模型缺失红、ui-structure8红、浏览器R47 11/11红；二轮 `red-r2-session-model.log`/`red-r2-browser.log` 六条定向全红；终审返工轮 `red-r3-session-model.log` 20条中8红（closed权限被吞、finished未读旧归需处理/排序/上限错、分离计数含孙辈、6000层旧递归失败等），`red-r3-browser.log` 五条定向0/5红（搜索旧实现点击无效却写偏好、状态新用例超时、桌面/更多旧排序、旧分离文案）；修复后定向与最终门禁全绿，最终数字见 `artifacts/self-check-133/fix-153/report-153-r3.md`。
- 派单 153 / R47 r4（主控对 `r47-r3-archive-cascade-confirm.png` 的布局复核；在 `2228f90` 上另起提交，仅推 `feat/workspace-sessions` 不合入 dev/不发版）：【历史与撤回说明：主控复审已撤回r4“确认框底边不得盖过下一行、必须流内占位让位”的错误前提，r6已删除整条占位机制；r4的rnStyle测试替身修复仍有效。r4正文仅作历史归档，当前契约见r6】原记录：行内确认框按实测高度让位下一行 + 确认 Button 对齐真实宿主 md 指标 + 修正测试替身失真。
  - 真实源码依据：本机 Paseo 渲染包 `Button`（module1551）`base` 为 row / center / center / gap8 / 1px border；默认 md 用 `createControlGeometry`（module783）`minHeight` pointer32、touch44，`paddingHorizontal` pointer16、touch24，label 用 `fontSize.base=14`、`fontWeight.medium=500`；`AppearanceText numberOfLines` 仅透传调用方可选值，不强制截断或 nowrap，minHeight 不是固定 height，长标签可换行增高。插件没有导入宿主 Button，而在 `AnchorCompactButton` 自绘：现按上述 md 几何用 minHeight（不写死 height）、无垂直 padding、row/center/center、1px solid、font14/500（用户大字偏好只增不减）、`flexShrink:1` 自然换行；pointer/coarse 分支对应 32/16 与 44/24。
  - 真实布局问题与修复：旧 `AnchorMenu` 仅 portal absolute 覆盖在列表上，实测级联确认框 top216/bottom427 压住下一交互行 top214，底下主机二两侧残片可见。现 `AnchorMenu` 仍保持 viewport 有界 maxHeight、单例 ResizeObserver、首测后 opacity1 和固定 footer，同时把实测面板高度经 `onMeasuredHeight` 交根；根 `MenuReservationContext` 按 `{target,rowKey,height=实测高度+ANCHOR_POPOVER_GAP}` 在所属行（WorkspaceRow 行后、SessionTreeNodes 对应会话行后、ProjectSectionFrame 项目头行后）的正常文档流插入 `MenuFlowSpacer`。后续行整体下移，确认框底边不越下一行顶边；高度全来自实测，无固定菜单/行高。
  - 测试替身：`tests/browser/host.jsx` 新增 `rnStyle`，View/Pressable/Text/ScrollView/TextInput 统一把 RN `padding/marginHorizontal/Vertical` 转为 CSS，并按 RN/RN-web 默认只对确有宽度的边给 solid border 默认值（不再静默丢 padding、也不会给单边误加通配 borderStyle 产生黑框）。旧探针 confirm 仅91×17、padding0/border0 是替身失真；修复后真实 DOM confirm132×32、文字98×18居中，水平padding16、solid1px。测试仍用真实 Chromium 布局/点击，不放松断言。
  - 横扫覆盖：真实浏览器新增 `R47: 300与390宽确认框底边不越过下一行顶边，短文案与最长文案按钮均不溢出文字` 与 `R47: 行内确认框同类横扫——重命名、强制归档与删除项目在300和390宽均让位下一行并含住按钮文字`；原级联确认用例及400矮窗xxlarge多条警告/长诊断两用例追加同一几何 helper（menu.bottom≤nextRow.top、footer/button在实测面板内、按钮实际高/minHeight/padding/border/row对齐/字号字重/标签内容盒不溢出及scrollWidth）。旧代码红基线 `red-r4-browser.log` 三条定向0/3；修复后定向3/3、I3/L2 2/2、完整浏览器29/29；最终typecheck/build:check/完整npm test数字及新截图见 `artifacts/self-check-133/fix-153/report-153-r3.md` r4续节。
- 派单 153 / R47 r6（主控撤回r4让位前提+确认框精简；基线`543f5a6`，功能分支另起提交；完整门禁后授权合dev并发v0.11.0，不升级主机不删文件）：**撤占位恢复纯Modal浮层 + 紧凑确认框**。
  - 浮层真实要求：`AnchorMenu`是Modal portal，覆盖后面列表行正常；删除`MenuReservationContext/MenuFlowSpacer/MenuRowReservation/onMeasuredHeight/menuMeasuredHeight`及host引用，撤销`ANCHOR_POPOVER_GAP`额外导出。r6先红`red-r6-browser.log`在543f5a6上打开首步菜单即见列表下移；实现后真实浏览器桌面1280/300/390验证不透明背景、四边1px solid、命中按钮中心为自身、按钮文字无溢出、浮层全在视口，打开/关闭前后所有列表按钮矩形完全不变；底部向上弹、300/390均不产生占位留白。
  - 外观与按钮：正文/底部间距收紧不出现大片空白；保留既有菜单宽；`AnchorCompactButton`桌面按宿主SM：pointer最小高28、水平padding12、默认标签12/500，xxlarge按偏好增到17；触屏minHeight44。按钮短文字：会话/工作区归档`取消`/`归档`（强制态`强制归档`），项目`取消`/`移除`，重命名`取消`/`保存`；busy用`归档中…/移除中…/重连中…/保存中…`，未知结果禁用`结果未知`。
  - 会话确认：标题`归档「名」？`单行省略；唯一`sessionArchiveSummary(session,impact)`只输出四种一行后果：有子会话且子运行中`连同 N 个子会话，M 个运行中将中断`；有子会话均未运行`连同 N 个子会话`；无子会话自身运行`正在运行，将中断`；自身运行且有子会话把自身计入运行数`连同 N 个子会话，共 M+1 个运行中将中断`；否则无说明。running后果用warning色，其余muted；旧三段隐藏/跨主机/脱离文案与crossHost/detached/detachedDescendants统计、类型、渲染、断言全部删除；`computeSessionArchiveImpact`只剩`{children,running}`并继续用r5 host-qualified共享索引，跨主机同ID用例保留只断言精确级联数。宿主归档错误仍全文显示/ toast，已知失败可重试、未知不重发。
  - 其他确认：工作区正常标题+`仅隐藏，不删除磁盘文件`或`将中断 N 个活跃代理`一行；强制态保留每条宿主原文警告、删静态“将跳过这些检查”，按钮`强制归档`；项目移除一行摘要随实时工作区/活跃代理计数在`仅移除记录，不删除磁盘文件`、`归档 N 个工作区，不删除磁盘文件`、`将中断 A 个活跃代理`、`归档 N 个工作区并中断 A 个代理`间取值，未提交改动等具体损失警告及错误/诊断/CLI复制行均保留；重命名同步紧间距小按钮。
  - 验证：`r6-dev-typecheck-2.log`exit0；ui-structure34/34；纯模型22/22；真实浏览器R6定向通过（桌面/300/390全场景、逐种文案精确、说明单行无裁切、按钮文字不溢出、打开关闭行位置不变）。最终完整门禁/发版提交/版本/截图以报告r6与发布记录为准。
- 派单 153 / R47 r5（独立复审`report-154-d.md`第九节 R3-01阻塞/R3-02；在`32cf930`上另起提交，仅推功能分支，不合dev不发版）：**统一 host-qualified 会话键/父子索引 + 对齐公开 backgroundWork 等待态 + 更正r3报告叙述**。
  - R3-01：`session-model.ts` 原先只有显示树用 host+id、归档影响仍按裸父/子 id 建桶与 visited。现唯一 `sessionKey(hostId,id)`（hostId+NUL+id）同时生成自身键与父地址；唯一 `indexSessionRelations(rows)` 以自身键建`rowsByKey`、以父地址建`childrenByParent`，`buildSessionTree` 的可见性/断环与 `computeSessionArchiveImpact` 的主栈/跨主机与分离子树收集/visited 全部消费这同一索引。无关同名根 h1/h2 `same` 互不串；h1 `R→L(dup)→LC` 与 h2 `Rrem(dup)→RC` 在任意输入顺序一致得到 h1 R `children2,crossHost2`、h2 Rrem `children1,crossHost0`；深层 dup/x2/c 同名跨三主机也稳定。UI 的编码分组/解码缓存键、SessionTreeNodes React key、菜单占位 rowKey 改用同一 sessionKey；节点缓存按行对象WeakMap，workspace 分组/折叠用已有 host-qualified workspace ref.key，打开/归档 API始终传完整 `AgentRef{hostId,id,key}`（`useAgent(action.ref)`/`navigation.openAgent(action.ref)`/`paseo.agents.ref(action.ref).archive()`）；`copyText(session.id)`仅复制展示用裸 ID值，不作身份索引。真实浏览器两主机裸 dup 独立行/跳转/归档和确认计数均通过。
  - R3-02：公开 `PluginAgentSnapshot` 有 `backgroundWork:{count}`、无 `waitingOn`；宿主投影 `createPluginAgentSnapshot` 用 `countedBackgroundWork`(`runningCount ?? count ??0`)填该count，不投影daemon waitingOn。插件只读公开count，不读内部状态。唯一映射新增 `waiting`：权限/未读error→running→公开backgroundWork.count>0 waiting→generic finished/initializing→idle；waiting排运行中之后、启动中/有新结果/空闲之前，标签“等待中”，图标复用 `StatusGlyph indicator="waiting"` 的静态Clock与indicatorVisual克制青色；pending权限和出错仍先于等待。等待中是活跃后台工作，参照宿主 `isAgentBusy`/桶优先级列exempt，不占五条名额且其祖先继承免限；summary.total含它、running只数kind running。纯模型22项中含新增等待优先级/继承/上限/汇总用例；真实浏览器桌面+390新截图 `r47-r5-waiting-desktop.png`/`r47-r5-waiting-mobile-390.png` 验证4条waiting均Clock青色无新结果点，运行中+后台仍spinner，真实无后台finished未读仍绿点，旧waiting行默认/展开都可见。公开接口看不到仅内部waitingOn的边界在需求/报告诚实列明。
  - r3报告第74行已改正：旧码先closed→idle只显unread01..05/hidden15不刷屏；只有旧idle+finished夹具才会误归需处理借免责刷屏。红基线`red-r5-session-model.log`22条中2红（waiting实际idle、归档影响crossHost1而非0），`red-r5-browser.log`两条定向0/2（旧等待顺序把finished误作new_result、旧h1 dup确认错误披露h2跨主机1）；修复后定向2/2。完整门禁结果见 `artifacts/self-check-133/fix-153/report-153-r3.md` r5续节。
- 派单 149（共享脱敏母版定稿同步，仅推 dev 不发版）：经 `sync-gates --apply --repos remote-workspaces-sidebar` 同步 `shared/private-text-redaction.ts`，定稿母版 SHA-256 `58e29410020bb707c3520ad3de4133b705f53e6b9eb8b01a5d458bf0d485d653`；新增导出 `isSensitiveKeyName`、中文凭据标签（密码/口令/密钥/令牌）与 `credential`/`credentials` 敏感词尾规则；只同步共享产物，无本仓业务代码改动。 错误/告警展示与连接日志出口不变，全量门禁通过（typecheck/build:check/npm test/check-requirements/check-docs/check-log-sanitize/sync-gates --check）。
- 派单 146-N 返工（仅测试基础设施 `tests/project-remover-ws.test.mjs`，生产代码零改动，仅推 dev 不发版、不改版本号、不打 tag）：
  - 修复 `driveUntil` 用 2000 次 `setImmediate` 轮数（约 12–20 ms）等待真实 `paseo.pid`/凭据 I/O、机械盘繁忙即误败的问题：改为以未被 mock 的 `performance.now()` 单调时钟给 30 秒真实时间上限，原循环体与断言不变；`waitForSocket`（旧 5000 轮约 21 ms）同口径改真实 30 秒上限，`driveClock` 增加同口径真实时间保护。首次失败后进程不退出的根因由失败/超时清理处理：`cleanupTimedOutDrive(t)` 关闭挂起 FakeDaemonSocket（pending reader 拒绝、生产 finally 正常收尾）、迟到 socket 标记中止、`mock.timers.reset()` 恢复真实计时器。
  - 新增 D146-N 对抗回归：给真实生产 `paseo.pid` 的 `fs.promises.readFile` 加 150 ms 真实延迟，旧 2000 轮算法 16.7 ms 即放弃并红，新实现等待约 158 ms 后通过；另有真实时间上限命中后的清理回归。证据见 `artifacts/self-check-133/fix-146/`。
- 派单 144（RWS-Z2-01/02 根治＋接入共享私有文本脱敏，仅推 dev 不发版、不改版本号、不打 tag）：
  - 新增 `shared/private-text-redaction.ts`（sync-gates 母版同步，唯一路径/凭据/邮箱规则来源）。`shared/ui-error.ts` 的 `formatUiError` 删除自带引号/无引号路径扫描与 URL/令牌/键值正则：保留 fs 码中文映射、传输包装剥离、`操作失败：` 中文前缀、空白压缩、300 上限与历史占位 `[路径已隐藏]`/`[redacted]`，脱敏与截断委托共享 `redactPrivateText`。修复撇号/空格/`Program Files (x86)` 路径残片（RWS-Z2-01）与单双引号/JSON 键值凭据明文（RWS-Z2-02），`PGPASSWORD=…` 等无分隔符前缀键名同样遮罩。
  - 母版 `server/local-daemon-connection.ts` 的 `redactAndCapLog` 改为委托共享模块（mode `home`、主目录整段 `~`、凭据 `<REDACTED>`、邮箱打码、`…[truncated]` 计入上限），旧本地路径/凭据正则删除。
  - 同步 237 条统一向量夹具；普通向量走真实 `formatUiError`（fs 映射断言精确中文、占位归一），显式 `options` 向量直测共享可选模式，长前缀用中性重复词真实跨过 300 字符边界。新增 `tests/redaction-regression.test.mjs` 与真实无头浏览器 D144-N 归档警告像素/零泄漏回归。先红后绿，证据见 `artifacts/self-check-133/fix-144/`。
- 派单 139 补充（三仓统一路径脱敏验收，仅推 dev 不发版）：20 条合成验收样例入仓作夹具，逐条断言不得含私有路径片段、保留指引正文、幂等，并加长前缀使路径跨越截断边界验证先脱敏后截断。按规则把全角标点（，。；：！？、）设为路径硬边界——路径后的中文指引（如「，请检查权限后重试」）不再被吞。
- 派单 139 扩展（错误/告警显示统一漏斗，仅推 dev 不发版、不改版本号、不打 tag）：
  - 新增本仓唯一显示漏斗 `shared/ui-error.ts` 的 `formatUiError`，语义与文件打开插件一致：Node fs 错误码给中文；绝对路径脱敏（引号内整体、无引号跨空格延伸，覆盖 Windows 正反斜杠/UNC/file:///POSIX，含空格与中文目录，宁多遮不漏）；URL 凭据/令牌脱敏；未识别英文保留脱敏细节并加「操作失败：」中文说明；先脱敏后限长 300、中文结果幂等。侧边栏全部错误/告警出口（操作失败 toast、归档警告、移除失败 toast 与内联提示、设置页错误）统一经此漏斗；依赖原始错误文本的故障转移/超时判断保持先判断、仅显示时脱敏。功能性路径（工作区/项目目录）与计数提示不受影响。新增 wiring 锁：未来新增 toast 或错误文本绕过漏斗即测试变红。真实无头浏览器桌面与 390 宽各一条零路径像素断言。
- 派单 137-D（R46 集中根治，仅推 dev 不发版、不改版本号、不打 tag）：
  - `RWS-R46-01`（必修）：偏好被拒保存的重放改为 `[...batch, ...unsaved].reduce(applyPreferenceChange, latest.values)`，根治「保存在途被并发写者拒绝 + 往返内用户再次点击」时后一次变更从显示与存储永久静默丢失、且零冲突提示的缺陷。先红后绿：旧代码单测 4 红 + 真实无头浏览器 1 红（设置页真实点击并发直写后 `collapsedHosts` 为 `[]`），修后单测 27/27、浏览器 9/9 全绿；新增最坏时序对抗回归覆盖在途新变更、撤销语义、第三轮变更、二次被拒回滚与搁浅补存路径。
  - `RWS-R46-02`（前向兼容）：用户契约不变，显式文档化移除流对宿主 `0.22.2` `COMPAT(workspaceArchiveWarnings)` legacy 分支的依赖与 2027-06-15 到期观察点，写明 COMPAT 移除前必须补「显式声明能力 + warnings/force 两步确认」；本机与隧道内 `hello` 两处注释同步，新增 2 条 hello 契约锁单测。
  - `C1`：`requirements.paseo` `>=0.22.0` → `>=0.22.2`（舰队统一底线）。
  - 母版对齐：`sync-gates --apply` 同步门禁脚本与共享 `server/local-daemon-connection.ts`（137-M 的主目录脱敏 + JSON 引号键脱敏升级），运行时无业务改动。

## v0.10.4（2026-12-21）

- 派单 120-C（G3-RWS-01..05）：锚点菜单保活（移除把 measuredHeight 清零的被动 effect，改函数式更新）与测试宿主替身忠实对齐 0.22.2 react-native-web 单例 ResizeObserver；SDK 三包精确 pin `0.22.2`；defaultSleep 支持 AbortSignal 取消，取消/卸载立即 clearTimeout；项目移除开 socket 前先做阶段预算前置校验，预算耗尽快失败不建新连接；精简过时 SDK 注释；同步清理旧凭据与 `sockPath` 死分支引用。
- 派单 125-Fix-Z101：同步共享母版脱敏门禁 `check-log-sanitize.mjs` 的 `console.*` 全覆盖（consoleRe 扩展至 log/warn/error/info/debug/dir/trace/table，并覆盖 `process.stdout/stderr.write` 全部生产日志出口）；本仓仅同步该门禁脚本，运行时代码零改动。

## v0.10.3（2026-12-20）

- 派单 102-B（RWS-F1，仅推 dev 不发版）：整次项目移除调用建立单一绝对总截止时间（默认 `DEFAULT_OVERALL_BUDGET_MS` 27s，严格 < 30s 宿主 invoke 帽），根治多阶段串行等待（本机最坏 5+5+22=32s、路由最坏 4×5+22=42s、含 stale 回退更高）叠加超过宿主帽的残留缺口：每一个异步等待阶段收敛为 `min(阶段预算, 剩余时间)`，剩余 ≤0 按阶段归属抛结构化错误（发送前 LOCAL/ROUTE 可换路、发送后 RESPONSE_TIMEOUT 不重发）；显式 `timeoutMs` 保持自定义测试行为并兼作总预算。新增 4 项最坏时序对抗回归（慢连接+慢握手+静默移除、慢路由链、发送前预算耗尽归属、27s 常量契约），先红后绿（旧代码 31.8s/33.2s/2.0s 超预算红 → 修后总预算内结构化返回绿）；REQUIREMENTS REQ-03/REQ-04 同步增补与绑定。
- 派单 100-D（RWS-1/2/3/4 + G1-14 + 底线 `>=0.22.0`，仅推 dev 不发版）：项目移除超时预算收紧到宿主 30s invoke RPC 帽以内（`DEFAULT_TIMEOUT_MS` 15s→5s、`DEFAULT_REMOVE_TIMEOUT_MS` 45s→22s，connect/handshake + remove ≤ 28s），让结构化 `RWS_RESPONSE_TIMEOUT` 先于宿主裸超时返回（RWS-1）；客户端对极端情况下仍收到的裸 `Plugin RPC timed out` 纵深兜底映射为 REQ-04 中文安全指引「移除项目响应超时，远端执行结果未知，未自动重发，请刷新核对项目状态」，且 `shouldFailoverToNextCandidate` 对其返回 false 绝不重发（RWS-1）。路由移除等待改为单一绝对 deadline，持续无关路由帧不再延展超时预算（RWS-2）。本机/路由路径握手后发送瞬间 socket 同步抛错统一包码 `RWS_LOCAL_DAEMON_UNAVAILABLE`，`requestSent` 移到发送成功之后，发送失败即确未发出、正常触发 REQ-03 故障转移（RWS-3）。OVERVIEW 现时态连接主路径纠偏为 0.22.1 实况（owner IPC 命名管道主路径、legacy listen 回退，历史 v0.9.4 原文不动）（RWS-4）。宿主底线 `>=0.21.5`→`>=0.22.0`；同步共享母版门禁 G1-11（release 强制 `--managed-install`）/G1-12（log-sanitize 覆盖 stdout/stderr）/G1-14（local-daemon-connection 严格限长）。最坏时序对抗先红后绿回归：红基线 5 项（宿主帽竞态、无关帧重置、发送瞬间断连本机/路由、裸超时映射）→ 全绿。

## v0.10.2（2026-12-20）

- 派单 82-A（L2 根治 + G8）：贴边菜单 `AnchorMenu` 增加有界最大高度 `max(120, windowHeight - 2*margin)`，内容区改为可滚动 `ScrollView`（flexGrow:0 / flexShrink:1），重命名/归档/移除确认的底部按钮行移入 flexShrink:0 固定 footer 槽——矮窗口（如 400px）+ 大字号（xxlarge）+ 多条宿主归档警告或移除失败长诊断时，「强制归档 / 确认移除」永不裁出窗外，警告文本可滚动触达；`anchor-position` 定位高度同步 clamp，超高估计不再把顶部挤出屏外。新增真实无头浏览器 DOM 渲染 + 真实点击 E2E（`tests/browser`，仅 devDependencies 引入 `playwright-core` + `react-dom`，系统 Edge 无头回退）：多主机分组/空主机保留/搜索/排序/置顶/折叠/复制路径、归档两步确认（无 force→警告→force）、400px+xxlarge+≥4 警告 L2 回归（先红后绿）、移除失败长诊断同型、偏好快速连打单在途合并保存；`verify:ui` 串入 `npm test` 并 5 连跑 0 失败。运行时依赖零改动；真实 0.22.1 宿主编译与 `--managed-install` PASS。移动抽屉手势/Android 返回键关闭为真机专属项（M4），待用户确认。
- Dispatch 65-E (C1/C2/C6): synced check-docs / check-log-sanitize gates and the precise check-requirements skip-detection; configured paseoGates.sanitizers; added the missing v0.10.1 version note below (C1 drift fix).
- 派单 76-C：SDK 对齐 Paseo `0.22.1`（`@getpaseo/protocol` 运行时依赖与 `@getpaseo/plugin` / `@getpaseo/client` devDependency 三包 `0.22.0` → `0.22.1`，lock 同步，未引入 `zod-aot`），运行时零改动；`@getpaseo/protocol/messages` 规范导入路径保持不变；清单要求保持 `>=0.21.5`。真实 `0.22.1` 宿主只读核验：21/21 锚点 PASS；protocol 0.22.1 运行时依赖仅 `semver`/`zod`，`ws-outbound.aot` 产物不再导入 `zod-aot`；SDK `client/contracts.d.ts` 与 `server/lifecycle.d.ts` 与 `0.22.0` 字节级一致；safer-archive 警告/强制归档契约复核未变。

## v0.10.1（2026-12-20）— 项目移除未知结果不重发（G3，派单 51-C）+ 门禁同步

- 派单 51-C G3：项目移除「未知结果不重发」统一客户端与服务端契约（传输中断且请求可能已发出时保守不换路重发，提示核对）。
- 派单 53 门禁同步：check-requirements 门禁、精确 ASAR pickle 读取、脱敏 local-daemon-connection。

## v0.10.0（2026-12-19）— 适配 Paseo 0.22.0 safer-archive + 托管安装门禁（R13，派单 34-S1/36-S1）

- SDK 三包 `@getpaseo/plugin` / `@getpaseo/client` / `@getpaseo/protocol` pin 升到 `0.22.0`（含 lock）；`requirements.paseo` 保持 `>=0.21.5`（舰队统一底线，未提高）。
- 工作区归档接入 0.22.0 safer-archive：首次「确认归档」由宿主跑安全检查（运行中代理、即将删除的目录内容、插件 `workspace.archive.before` 警告）；被阻止时不做任何变更，弹窗保留并逐条展示宿主返回的 `warnings`（插件警告冠插件名），按钮变为「强制归档」，二次明确确认后才以 `archive({ force: true })` 跳过检查重试。未声明警告能力的旧宿主（0.21.6）首次确认即归档，行为不变；无警告的错误仍按原 toast 提示。
- 【历史实现记录，其措辞与让位结论已被r6取代】旧「将同时停止 N 个正在运行/等待中的代理」预检曾为确认前提示（覆盖旧宿主与宿主内置检查不计的 waiting 代理）；宿主警告到达后让位隐藏。官方 `inspectWorkspaceArchive` 仅在低层 `DaemonClient` 上，插件公开面（`PaseoApi` / `PluginPaseoApi`）未暴露，故权威警告取自 `archive()` 响应。
- 托管安装兼容：归档警告类型改从 `@getpaseo/protocol/messages` 导入 `WorkspaceArchiveWarning`（type-only）。宿主编译器对 type-only 的 `@getpaseo/protocol/*` 导入豁免本地解析；而 `@getpaseo/client` 是 devDep、`npm ci --omit=dev` 不装且不在外部化豁免名单，type-only 导入它会在托管编译硬失败。**本仓未引入 zod-aot 运行时依赖**：源码无 protocol/client 运行时导入，编译不触及 protocol 0.22.0 的 `ws-outbound.aot.d.ts → zod-aot` 声明链；托管模拟实测 zod-aot 未安装下编译 PASS、bundle 0 处 zod-aot（舰队 zod-aot pin 仅适用于运行时拖入该链的仓库）。
- 同步舰队托管安装门禁 `scripts/check-host-compile.mjs --managed-install`（派单 36，sync-gates 同步）：复制插件树 → `npm ci --omit=dev` → 真实宿主编译器编译，捕获 dev 树隐藏的类型依赖。
- 测试 harness 新增 `workspaceArchiveImpl` 注入归档结果，mock `archive(options)` 记录并透传 options；新增 3 个 ui-structure 用例（阻止→警告→强制、无警告错误、旧宿主直接成功）。
- 升 **minor**：归档警告/强制功能用到 0.22.0 才有的 `archive({force})` 与 `result.warnings` API（派单 36 步骤 3「用到 0.22.0 才有 API → minor」），非纯兼容修复；`requirements.paseo` 未提高，旧宿主优雅降级。

## v0.9.7（2026-12-19）— 共享本机守护进程连接模块 + 项目移除多监听解析（R10，派单 27A/29A）

- 接入舰队共享 `server/local-daemon-connection.ts`（sync-gates 同步，5 仓逐字节一致，仅依赖 node: 内置模块）。`server/project-remover.ts` 的 `resolvePaseoHome`/`resolveOwnerEndpoint`/`resolveDaemonEndpoint`/`readLocalCredential` 委托该模块（保留精确规范化 URL 与通配映射、owner IPC 校验与安全边界）。
- 项目移除的本机 daemon 解析支持多监听地址：新增 `resolveListenEndpoint`，对 `paseo.pid.listen` 逗号拆分（如 cage `127.0.0.1:6767,127.0.0.1:6768`）取首个本地候选，修复此前只认单个地址的限制；非本地候选仍拒拨。
- 文字更正：`client/tree-model.ts` 将 projectless（projectId:null）表述改为「0.21.6 之后的版本（截至 0.21.6 尚未包含）」，防御代码 workspaceProjectRef 保留。
- 新增 `tests/local-daemon-connection.test.mjs` 回归（多监听/null 就绪/非回环/owner 优先/规范化/owner 拒绝）。既有测试与门禁保留。升 patch：缺陷修复+内部重构；`requirements.paseo` 保持 `>=0.21.5`，SDK pin 不变。
