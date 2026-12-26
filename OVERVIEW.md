# remote-workspaces-sidebar（Workspace Host Tree）

Paseo 侧边栏插件：把多台主机上的项目与工作区汇总到一个侧边栏视图里，按主机或按状态分组展示，并提供搜索、排序、置顶、重命名、归档与项目移除等快捷操作。

- 插件 ID：`remote-workspaces-sidebar`；显示名：**Workspace Host Tree**；侧边栏入口：**主机与项目**。
- 最低 Paseo 版本：`>=0.22.4`（共享母版 `REQUIRED_PASEO` 统一底线；派单 207-B / X-01 由 `>=0.22.2` 抬升至 `>=0.22.4`，四机已稳定 0.22.4）；SDK：`@getpaseo/plugin` / `@getpaseo/client` / `@getpaseo/protocol` `0.22.4`（`package-lock.json` 同步锁定 `@getpaseo/relay` `0.22.4`；真实 0.22.4 轻量 `PluginAgentSnapshot` 公开契约已携带 `metadata`，旧“轻量投影没有 metadata”注释已修正）；插件当前版本 `0.12.9` 已正式发布（tag `v0.12.9`，发布提交 `Release v0.12.9`，2026-12-25；R98 共享脱敏母版同步随本版发布，开发阶段包版本为 `0.12.8`，由零绕过 `release.mjs 0.12.9` 晋级）；派单 186 的 R50/R73 已随 `v0.12.6`（`97d0234`）发布，`dev` 上 207-B 等修复已随 `v0.12.7` 进入发布。派单 240-I / R101（含 r2/r3 复审收口）静默重连基线与统一原子重建修复已随 `v0.12.8` 正式发布，`CHANGELOG.md` 顶部为 `## v0.12.9`（发版前为 `## Unreleased`）。共享脱敏母版现时态：`shared/private-text-redaction.ts` 对齐 R98 权威共享脱敏母版（SHA-256 `28e5cc78f501d966bc3b5d29b51a0e6f54c498c1de214569d187a5075fa91c0f`，190,312 字节，派单 240-H 于 2026-12-25 同步），`tests/path-redaction-vectors.json` 560 条（SHA-256 `dcb110af…`）不变。
- 只使用公开插件 API（`addSidebarView`、`addSettingsScreen`、`defineRpc`、`useHosts` / `useWorkspaces` / `useProjects` / `useAgents`、`getPaseoClient(serverId).projects.list()` 等），不依赖 Paseo 内部状态、React Fiber 或 DOM 结构。

### R153 手机端 UI v2 1:1 预览落地、隐藏搜索框与 R151 调度抽屉（242-RWS-r153，2026-12-26，当前 `Unreleased`，预发布版本保持 `0.13.0`，后续发版目标 `v0.13.1`）

现时态版本说明：最新正式版本为 `v0.13.0`（`0b269d8d8dda2132a721d98734d6f94087824c30`，`origin/main == origin/dev == v0.13.0^{commit}`）。R153 从该精确基线在仓外独立克隆新建功能分支 `feat/r153-mobile-ui-v2-and-scheduler-drawer` 实施，仅推送功能分支，未修改正式仓、未发版/升级/重启；`CHANGELOG.md` 顶部为唯一 `## Unreleased`，`REQUIREMENTS.md` 新增 REQ-20 并修订 REQ-16/18/19 被取代的旧视觉/热区口径。受保护文件 `package*.json`、`paseo-plugin.json`、`shared/private-text-redaction.ts`、`tests/path-redaction-vectors.json`、`scripts/*` 零改动。

- **顶部资源条（`client/host-resource-bar.tsx`）**：`MobileHostResourceBar` 背景改为 `theme.colors.surface1` 与官方额度条/灰色顶部区融合，无顶/侧边框，仅底部 1px `border`。收起态左右 16px、`minHeight:34` + 上下 5px 无形 `hitSlop`；无 `●` 圆点，改为淡灰 12.5px/400 短名 + 13px/500 `tabular-nums` 数字对（淡灰 400 斜杠，正常 `foreground`，仅主机峰值 ≥65% `statusWarning`、≥85% `statusError ?? statusDanger`），保留 12px 间距、实测混合字重宽度预算、最多 4 枚与尾部 `+K`、`cpuReady:false` 显示 `--`、`aria-expanded`/`accessibilityState.expanded`。展开态同 `surface1` 区块内顶部 1px 分割线，每台主机 28px 单行：左完整名 13px/500 单行省略可收缩，右 `flexShrink:0` 显示淡灰 12px `CPU`/`内存` + 13px/500 tabular 百分比（各自阈值着色，未就绪 `—`）+ 淡灰 `›`；整块点击开抽屉。旧三行大绿条/圆点/粗进度条退役。
- **紧凑工具栏（`client/host-tree-view.tsx`）**：`ToolbarChip` 恢复 `height:26,paddingHorizontal:8,paddingVertical:4,borderRadius:6,borderWidth:1,fontSize:12`，激活 `surface2`+600、未选透明+400，`hitSlop {top:9,bottom:9,left:4,right:4}`；`host-tree-collapse-all` 26×26 圆角 6，`hitSlop` 四向 9；移除 R140 的 44px 视觉撑高但保留无形有效触控 ≥44 与 R154 严格 nowrap + 左侧横向 `ScrollView` + 右侧固定结构。真实 Edge 320/360/375/390/430 粗指针全单行、375/390/430 五芯片免滚全可见，240/280/320 细指针窄桌面可内部横滚。
- **搜索框默认隐藏与设置开关（`shared/preferences.ts`、`client/settings-screen.tsx`、`client/host-tree-view.tsx`）**：新增 `showSearchBar`（`z.boolean().default(false)`）与 `PreferenceChange {type:"showSearchBar";value:boolean}`；仅 `showSearchBar===true` 渲染顶部搜索框，默认零节点零高度、`searchTerms` 强制空、关闭时清空隐藏查询避免残留过滤，重开从空查询开始。设置页「显示」新增「显示顶部搜索框」开关（默认关，提示「默认隐藏侧边栏顶部搜索框以节省空间；开启后恢复显示」），保存走同一 `applyPreferenceChange` + revision。既有搜索测试显式开启开关后保留全部匹配/清空/自动展开逻辑。
- **满宽双列详情抽屉 + R151 调度（`client/host-resource-monitor.ts`、`client/host-resource-bar.tsx`）**：CHO R151（`feat/r151-minimal-doorbell-scheduler` `d413f0e`，`shared/scheduler.ts`/`host-resources-pool.ts`）在共享 `host-resources-pool.v1` 条目追加可选 `invokeView`/`invokeControl`。RWS 描述符只读发现，对在线主机调用 `cross-host-orchestrator.get-orchestrator-view` `{}`，本地严格镜像校验版本/role/生成时间/暂停/summaryLine/主机 20 字段/门铃 6 字段/nullable/范围/枚举/trim/Proxy fail-closed；按 controller `serverId` 字典序确定性选主控为权威。旧 CHO（无 `invokeView`/RPC 报错/畸形/仅 worker）或控制机离线时 `orchestratorView=null`，继续 `get-host-resources` 采样静默降级。控制 `cross-host-orchestrator.set-scheduler-control` 严格 union：`set_paused{paused:boolean}`、`cancel_doorbell{controllerAgentId,waitKey}`，仅路由控制机，`controlPending` 拒绝并发重入，超时/拒绝/畸形响应保留旧视图并只显示固定中文脱敏提示，成功响应校验后原子替换权威视图且不被更早慢刷新回滚。抽屉：`surface1` 顶角20/顶边1px、grabber、标题「主机资源与调度」/「主机资源详情」、视图存在才显示的 28px 暂停/恢复胶囊与 28px圆形 ✕、`surface2`圆角10 单源 `summaryLine` 总览条、仅 `doorbells.length>0` 的等待区（label/filterSummary/24px取消，无挂铃无空白）、每台一张满宽 `surface0` 圆角12 细边框卡片（7px状态微点+13px/600单行省略主机名+服务端 `statusText`/`statusTone` 柔和徽标；降级仅 `containerCapped` 中性「容器限额」），卡片下排 `row,gap:12` 两个 `flex:1,minWidth:0` 列：CPU/内存 11px 标签+12.5px/600 百分比、4px细进度条（正常前景中性、≥65琥珀、≥85柔红、未就绪灰空）、10.5px淡灰子行 `X.X / N 核`（未就绪「采样中…」；ready 但 used null「已用 — / 共 N 核」；真实0保留）与 `X.X / Y.Y GB`；底部左 `surface2` 圆角8 分段 5s/10s/15s/30s（各height30、选中 `surface0` 白卡+12px/600、显式 aria-selected/accessibilityState.selected），右 height34「手动刷新」。
- **验证与结构**：新增纯模型/UI结构/真实 Edge 测试 `tests/r153-host-resources-scheduler.test.mjs`（9）、`tests/ui-structure/r153-mobile-ui-v2.test.ts`（7）、`tests/browser/r153-mobile-ui-v2.test.mjs`（浅/深 2 条，截图写入仓外 `CA_EVIDENCE_DIR`）；旧 R149/R154/R140/settings/search 测试按新设计同步预期但保留全部原始数据边界/匹配/独立热区断言。红基线 `logs/red-baseline.log`、截图 `screenshots/`、报告 `report-242-RWS-r153-r1.md` 均在仓外 `artifacts/work-242-rws-r153/`，不入 Git。

- **R153 r2（X-01，2026-12-26，基于 `ea3375e1` 追加单笔提交，预发布版本仍 `0.13.0`）**：对齐已发布 CHO v0.11.0（`fa9421dc`）Zod 4.6.7 的 **Unicode 码点**字符串上限口径，`client/host-resource-monitor.ts` 公共 `unicodeCodePointLength = Array.from(value).length` 统一用于 `boundedTrimmedString`（trim 后计码点）、`rawBoundedString`（原样计码点）与 `summaryLine`/`generatedAt` 非空检查，不做单字段特判。覆盖 R151 全部 10 个有界字符串（hosts serverId/label/statusText；doorbells waitKey/controllerAgentId/controllerTitle/label/filterSummary；cancel_doorbell controllerAgentId/waitKey）及同 helper 的 get-host-resources serverId/hostname/platform。astral 字符码点 `<= max` 即使 UTF-16 `.length > max`（如 120 个 `😀`＝码点 120 / UTF-16 长度 240）也接受，码点 `max+1` 拒绝。新增 `tests/r153-r2-unicode-string-bounds.test.mjs` 14 条；未改生产码红基线 1 pass/13 fail（13 个有界字段逐一转红），修复后 14/14 绿；`rws-r153-r2` 调度全套门禁全绿（主单测 1576、UI 结构 48、真实 Edge 68），证据仓外 `logs\r2-red-baseline.log` 与 `report-242-RWS-r153-r2.md`。

### R98 共享脱敏母版同步（派单 240-H，2026-12-25，随 v0.12.9 发布）

本仓是组 B 独立仓：`shared/private-text-redaction.ts`（190,312 字节，SHA-256 `28e5cc78f501d966bc3b5d29b51a0e6f54c498c1de214569d187a5075fa91c0f`）已对齐经 R90 原子晋升的 R98 母版，向量夹具保持 560 条（`dcb110af…`）。R98 按隐私优先允许分号续接的空格路径：`tests/redaction-regression.test.mjs:16`（D144-N）中原样例的 `; custom failure at ` 紧夹在两条空格路径之间，随路径跨度整体遮为 `[路径已隐藏]`；仍保留 `操作失败：failed to launch`、`PGPASSWORD=[redacted]`、`rejected`、`[路径已隐藏]`、零泄露、≤300 限长与幂等断言，并新增独立非邻近诊断正控。`tests/redaction-regression.test.mjs:335`（228-M SDK logger）对象参数模式 `{"probe":"~"}` 断言不变；纯消息模式因 R98 将 `{}` 纳入合法路径字符，`{}` 并入前面的路径归一/隐藏跨度，期望同步为 `[sdk:error] diagnostic probe ${expected}`，全部路径零泄露断言保持。业务源码零改动，版本历史见根目录 `CHANGELOG.md`（本仓唯一版本历史源）。

### 242-A2 全量深审 R1~R7 根治（242-RWS-r140，2026-12-26，功能分支 `feat/r140-242-audit-fixes`）

基于 `v0.12.9` `e59f603` 的仓外隔离克隆一次性根治 242-A2 检出的全部 7 项，版本保持 `0.12.9`、未发版、未改动 `main`/`dev`/tag、未安装或重载线上插件、未改共享脱敏母版/向量/`package-lock.json`/`paseo-plugin.json`：

- **R1 严格待确认契约**（`client/official-agent-state.ts`）：`readPendingChoiceExpiries` 成为完整快照、light `encodeSessionGroup` 摘要与目录单一到期定时器的唯一解析入口；整档按 `session-workbench v0.7.4` 的 choices schema 严格校验（版本/字段/边界/嵌套卡/未知键/`delivery` 一致性）并强制 `doc.agentId === 当前快照 id`，任一坏卡或串属整档 fail-closed 归零，不再逐卡宽松跳过，杜绝持久幻影橙。
- **R2 权威基线拆分**（`client/official-agent-state.ts`）：`HostConnection` 以 `subscriptionOpen` 表示订阅已持有（`hasSubscription`）、`baselineAuthoritative` 表示本代全部 cursor 页已成功并原子提交（`isHostLive/liveHostIds` 及 R50 权威判定只认它）。退避重试首页暂存期间旧完整基线只作兜底，较新 light 提交/撤回继续胜出；后续页失败丢弃暂存并推进退避，下一轮全量成功才恢复权威。R101 代际隔离、实时优先、dispose 重入与原子重建保持不变。
- **R3 粗指针热区**（`client/anchor-menu.tsx`、`client/host-tree-view.tsx`）：coarse 指针下 `AnchorMenuItem`、搜索清空、全部折叠/展开、`ToolbarChip` 五个视图/排序胶囊、项目头新建/操作按钮统一为真实 ≥44×44 命中盒；桌面细指针仍保持原紧凑几何。真实 Chromium/Edge 390px 宽粗指针断言逐控件几何 ≥44、零横向溢出/重叠且真实点击可用。
- **R4 文档实态**：active `REQ-05` 第 3 条已同步为 r6 纯 `Modal` portal 与 `AnchorCompactButton` SM 28/12/12/粗指针 44 的现行验收；r4 行内占位仅保留在需求变更记录。`CHANGELOG.md` v0.12.6 历史条的过期 Unreleased 指针改为指向实际 `v0.12.7` 条目。
- **R5 目标模式运行中显示**（`client/session-workbench-goal.ts`、`client/session-model.ts`）：新增纯只读目标投影，与 `paseo-island-reporter` 的 `readActiveUnstalledGoal` 口径一致；仅在显示层对官方 `attention` 或 `done` 且会话 idle 的活跃未停 `session-workbench-goal` 叠加 `running`。官方 `needs_input`/`failed`/`waiting`/`running`（含 R50 待确认橙）绝不被覆盖；`paused`、终态受阻、stalled、旧 loop 达到上限、坏意图、超 30s 确认窗口、孤立 retryPlan 超过 1h 宽限均不误标运行。light wire 只携带紧凑 `goalActivity` 事实（不含目标正文等原始文本），在渲染时钟重算，畸形投影 fail-closed。
- **R6 空标题校验**（`client/host-tree-view.tsx`）：清空重命名输入后不再被 `draft.length>0` 隐藏，正常显示「会话标题不能为空。」，保存禁用且 Enter 不发请求；真实浏览器 R67 回归覆盖。
- **R7 Node 环境声明**：`package.json` 仅新增 `engines.node: ">=22.15.0"`（`version` 仍 `0.12.9`，依赖/lock 未动）；本文件开发段与 `RELEASING.md` 同步最低版本及推荐/实测 Node 24（`v24.24.0`）。

- **r2 R1 初版对齐真实跨仓契约（父提交 `577bff7f` 追加；其中数组预拷贝方案已由下方 r3 活数组循环取代）**：R2~R7 实现保持不变。新增零依赖纯模块 `client/session-workbench-choices.ts`（随客户端打包、无任何静态 `node:*` import），完整快照、light 摘要、到期定时器三处统一消费单次解析产出的冻结快照：17 个受限字符串改为 Unicode code point 计长；`cards` 精确镜像 `z.record(z.string(), card)`（仅普通对象、可枚举 symbol 拒收、忽略非枚举/继承键、自有可枚举 `__proto__` 读值前跳过）；7 个 strict object 按 `choices.ts` 字段声明顺序逐字段单读并即时校验，保留继承已知字段，读取完已知字段/嵌套后用 `for...in` 拒继承未知键、`Object.prototype` 污染与读取期注入，`resolved` 拒数组；`selectedIds/groups/items/actions` 以 `snapshotArray` 单读 `.length` 与各索引后冻结纯数组，Node 下经可选 `process.getBuiltinModule('node:util').types.isProxy` 对 Proxy 数组入口 fail-closed。新增 `tests/r140-r1-r2-oracle.test.mjs` 检测只读隔离克隆 `session-workbench v0.7.4` + `zod 4.6.7` 真实 oracle 差分（外部缺失时确定性反例仍全跑），删除手抄 schema。

- **r3 三项阻断集中根治（父提交 `0c82be6e` 追加；其中普通对象 presence 时机已由下方 r4 后移修正）**：R2~R7 与 r2 其余 R1 语义不变。① `CHANGELOG.md` 第 5 行严格独立 `## Unreleased`（无后缀/尾随空格），`scripts/release.mjs:338` `/^(#{2,3})[ \t]+Unreleased[ \t]*$/mi` 实测命中；② `client/session-workbench-choices.ts#isProxyValue` 经安全可选 `process.getBuiltinModule?.("node:util")?.types?.isProxy` 覆盖全部 JS Proxy（complete/metadata/doc/cards 容器/卡/group/item/action/submission/resolved/四类数组及嵌套元素），入口 fail-closed 整档拒收且零 trap；普通对象按 `$ZodObjectJIT` 先 `obj[key]` 单读再 `key in obj`：nonoptional 缺失立即拒收，optional 缺失按缺省并丢弃伪造返回值，defaulted `mode/allowNote` 按默认分支读取/校验；③ 删除 `snapshotArray`，新增 `validateArrayElements` 与真实 `$ZodArray` 同节奏的普通数组活循环：入口 `.length` 超 maxItems 直接拒收零元素读取；循环实时重读 `.length`（超限即刻硬停防无界 getter）、实时读 `value[i]` 并立即递归完整校验；push 非法尾项/替换兄弟/pop·shrink 丢弃非法尾项/grow 尾洞/selectedIds push 空串与真实 `session-workbench v0.7.4` + `zod@4.6.7` 零分歧。新增 `tests/r140-r3-blockers.test.mjs` 5 条，clean `0c82be6e` 红 0/5 → 绿 5/5，全套门禁通过，证据在仓外 `report-242-RWS-r140-r3.md`/`logs/r3-*.log`。

- **r4 最终封箱：普通对象 presence 判定时机后移（父提交 `0293c3b5` 追加）**：r3 的严格 `## Unreleased`、全 JS Proxy 15 位置零 trap fail-closed、普通数组活循环保持通过；仅将非 default 字段对齐 `zod@4.6.7 $ZodObjectJIT`：① `raw = obj[key]` 一次 → ② required 直接完整校验、optional（raw!==undefined）先完整递归解析嵌套对象/数组 → ③ 才执行 `key in obj`。required `!present` 整档拒收；optional `!present` 丢弃已解析值按缺省处理（实际 optional-in/out 分支 final absent 忽略内层 issues），present 非法仍拒收；`mode`/`allowNote` 保持 defaulted 分支仅 get 一次。required nullable archivedAt/submission 与 optional nullable resolved 均按此顺序；`parseChoiceResolved` 非 abortEarly 读全 at/reason/note 采集后续 getter 删除副作用。新增 `tests/r140-r4-presence-order.test.mjs` 4 条覆盖 7 个指定反例（doc.cards、card.groups/items/actions、submission.action、selectedIds[0] 删除父键均整档0；resolved.reason 解析后删除 card.resolved 丢弃仍 pending=1）及 optional raw 缺失/合法删除/非法 present/absent/嵌套 invalid 延后删除等矩阵，真实 `session-workbench v0.7.4 + zod 4.6.7` 对拍零分歧；clean `0293c3b5` 红 0/4 → 绿 4/4，证据 `report-242-RWS-r140-r4.md`/`logs/r4-*.log`。

## 功能

| 区域 | 能力 |
| --- | --- |
| 视图切换 | 「按主机」（主机 → 项目 → 工作区）与「按状态」（待查看 / 运行中 / 有新结果 / 已完成等）两种分组；搜索时自动展开所有分组。顶部「按主机 / 按状态 / 最近 / 名称 / 运行优先」胶囊统一为中性分层：选中 `surface2` 填充＋中性 `border` 细边＋`foreground` 半粗，未选中透明底＋同一柔和 `border`＋`foregroundMuted` 常规字重，不再出现 accent 绿框（R70 / v0.12.4） |
| 顶部置顶区 | 固定在列表最上方展示已置顶的工作区，并汇总活跃数量与状态 |
| 搜索与排序 | 跨主机搜索主机名、项目名、工作区名、分支名与会话标题；会话标题命中时所属工作区出现并自动展开（不写偏好，清空搜索恢复原折叠）；按最近 / 名称排序并可切换方向；「运行优先」把非完成状态排在前面 |
| 工作区行 | 左侧状态图标默认取宿主原生 indicator（Clock/警告环/红叉/旋转环等）；**R50 起**若其已显示顶层会话的最紧急官方活跃桶是 `needs_input`（无论来自官方权限等待还是 `session-workbench-choices` 待确认卡片提升），折叠/展开行统一升级为橙色 `needs_input` 警告环、底色 tint 与无障碍状态「等待输入」，同一有效指示器也驱动项目头图标、按状态分组与「运行优先」排序（`effectiveWorkspaceIndicator` 唯一根规则）。标题一律加粗 fontWeight600，置顶图钉中性 `foregroundMuted`，宿主自定义标签保留；右侧 `CountBadge`「活跃数/总数」分子仅官方活跃桶（需处理/出错/运行中/等待中；待确认提升后自然计入），颜色取最紧急官方活跃桶；第二行只保留主机/项目/分支/增删行数等上下文。可见会话总数>0 即始终显示展开箭头，展开块在箭头列以 border 令牌画 1px 引导线贯穿到块末并留 6px 块后间距；默认只列非空闲。**R73 紧凑微折叠空闲行**：底部不再是纯文字按钮，而是与树结构贴合的一行——左侧在与会话状态图标列完全相同的 `paddingLeft` 与 `rowGlyphBoxSize(fs)` 槽内居中放一枚淡灰小箭头（折叠 `▸` ChevronRight / 展开 `▾` ChevronDown，静止 `foregroundMuted`），紧跟小一号 `foregroundMuted` 精简文案（折叠态 `N 个空闲`，展开态 `收起空闲`；无障碍 `展开/收起 N 个空闲会话` + `accessibilityState.expanded`），点击才列出/收起当前工作区全部官方 `done` 空闲会话，全空闲工作区同样默认零行、点击才列。静止透明无边框，悬停/按下仅中性 `surface2`/`foreground` 微反馈，绝不使用亮色/绿色；桌面 24px、粗指针 ≥44px，1280/390 零横向溢出。总数 0 才不画箭头但保留同宽可点占位；右侧计数固定宽槽右对齐使 1、3/5、10/25 与空槽的「…」恒同列；默认折叠、偏好持久化；点行打开工作区、点箭头只展开/折叠；顶层会话图标与工作区图标同列、标题对齐第二行；**R72** 起只列顶层工作区会话，任何子会话不列出、不缩进、不计数。无障碍读作「打开工作区 X，状态/自定义标签，N 个活跃，共 M 个会话[，另有 K 个空闲未列出]」。长按或「···」打开贴边菜单：置顶/取消置顶、重命名、复制路径、复制分支名、归档。粗指针触屏控件热区 ≥44px |
| 工作区下的会话 | 状态只取官方 `deriveAgentStateBucket` 的六类：待查看 `needs_input`、出错 `failed`、运行中 `running`、等待中 `waiting`、有新结果 `attention`（低调品牌绿 7px 圆点）、空闲 `done`（muted 空心 Circle）；看过的错误和普通 initializing 按官方算空闲，不再有任何父子状态推导。**R50 待确认统一橙色**：侧边栏只从既有每台在线主机完整 `PaseoAgent` 快照（`agents.list({subscribe:{}})` + `agent_update`）的 `metadata["session-workbench-choices"]` 读取待确认文档（不新增 RPC/轮询）；派单 207-B RWS-01：官方桶与 R50 提升共用同一 `isCompleteSnapshotAuthoritative` 权威选择——完整目录降级且轻量行 `updatedAt` 更新时，过期完整快照绝不再覆盖新鲜轻量状态；轻量 wire 同步从真实 0.22.4 `PluginAgentSnapshot.metadata["session-workbench-choices"]` 经同一 pending 谓词派生只读到期摘要，单一到期定时器同时追踪完整快照与轻量摘要的最早到期（零新增 RPC/轮询），因此提交/撤回即时退场与轻量新建待确认显橙/自动到期在目录降级窗口同样成立；若存在未提交（`submission == null`）、未撤回/已解决（`resolved == null`）、未过期（有限 `expiresAt > now`）的卡片且文档未归档、会话非 closed，则将该顶层会话有效桶提升为官方最高优先级 `needs_input`——复用官方橙色警告图标与「需处理」无障碍，不新造第七态；无论原生为 running/waiting/attention/done/failed 都提升，提交后即使 `sendFailed:true` 也立即退场，`resolved` 或 `expiresAt <= now` 立即/到点恢复原官方状态。已提升的 native done 自动进入默认展开列表并计入活跃分子；同一 `leadKind="needs_input"` 自然贯穿工作区/置顶/项目/主机/状态组计数与图标。**R73 空闲切换行**见「工作区行」：折叠 `▸ N 个空闲` / 展开 `▾ 收起空闲`，是真实按钮但沿用 `foregroundMuted` 常规 400 小号、透明底、悬停/按下仅中性微反馈；「显示更多」仍为共享 `QuietTextButton`（11px 级、桌面 ≥28px、粗指针 ≥44px）。正常展开只列顶层且非 done 行（搜索标题命中的顶层 done 行例外显示）；R72 起子会话在源头排除，待确认子会话即使带合法元数据也绝不列出/计数/提升父工作区；完成未读被查看变 done 随即移出。排序按有效官方桶优先级 需处理>出错>运行中>等待中>有新结果>空闲，同桶按最近活动再按 host-qualified key；仅 attention 顶层根超过 5 个才「显示更多」，其他活跃行与搜索命中 done 行豁免。计数分母只含顶层隐藏 done，全 done 仍可展开但默认无空闲行、偏好保留，重新活跃按偏好展开，焦点行消失回收到工作区。**R72 子会话彻底排除**：`encodeSessionGroup` 按与 `paseo-island-reporter/server/filter.ts` 一致的三重信号（`parentAgent`/非空 `parentAgentId`、自有标签 `paseo.parent-agent-id`、自有标签 `paseo.parent-server-id`）把 `isChild` 编入 `Group.title`；`buildSessionIndex` 无条件跳过 `isChildSession(row)=Boolean(row.isChild||row.parentAgent)`，所以工作区展开列表、空闲展开树、搜索、各级摘要/计数与箭头全部只统计顶层工作区会话；仅有子会话的工作区显示为 0 会话、无箭头、无子行，也不再渲染跨主机“来自 …”副行。后台顶层会话默认隐藏，可在设置页开启（子会话不受开关影响、永不显示或计数）。唯一保留的子会话用途是父会话归档确认：`SessionPopoverMenu` 仍接收未过滤全量 `sessionRows` 计算同主机同工作区级联影响。会话菜单：打开、复制会话 ID、重命名、归档（二次确认；运行中提示中断；结果未知不自动重发） |
| 项目菜单 | 复制项目根路径、移除项目（见下文） |
| 设置页 | 「主机与项目侧边栏」：是否显示后台工作区、是否显示后台会话、**是否显示顶部搜索框（R153 新增，默认隐藏；提示「默认隐藏侧边栏顶部搜索框以节省空间；开启后恢复显示」）**、文字大小（小 / 标准 / 大 / 特大 / 超大，仅保存在本设备） |

**配色层级（R70 / v0.12.4 派单 172，R73/R50 派单 186 增量）**：视觉焦点只留给会话标题、工作区标题与真正的官方状态。①「显示更多」继续由共享 `QuietTextButton` 渲染（静止 `foregroundMuted`、`fontWeight:"400"`、11px 级、透明底无边框；悬停/按下仅微弱 `surface2`/`foreground`；粗指针 ≥44px、桌面 ≥28px）。原空闲入口的文字按钮由 **R73 `IdleToggleRow`** 取代：字体/图标更小（设计 `fs(10)`，默认宿主实际 11px）、桌面行高收紧到 24px、粗指针仍 ≥44px；折叠 `▸ N 个空闲`、展开 `▾ 收起空闲` 的箭头与文案静止均 `foregroundMuted` 常规 400、透明底，悬停/按下仅中性 `surface2`/`foreground` 提亮，绝不借 accent 绿或亮色；左侧固定 `rowGlyphBoxSize(fs)` 槽与 `paddingLeft` 使箭头精确落在会话状态图标纵线上，文案与会话标题同列。②顶部「按主机 / 按状态 / 最近 / 名称 / 运行优先」胶囊选中态为 `surface2` 填充 + 中性 `border` 细边 + `foreground`（`600`），未选中态透明底 + 同一柔和 `border` + `foregroundMuted`（`400`）；不再使用 accent 绿描边。③置顶分区标题与置顶工作区行的 `Pin` 图钉为 `foregroundMuted` 中性色。④**明确保留与新增的语义彩色**：会话/工作区官方状态图标与计数分子仍由 `indicatorColor`/`indicatorVisual`/`sessionCountColor` 映射（运行中蓝、等待中青、待确认橙、出错红；空闲 `done` 灰），有新结果 7px 圆点仍为低调品牌绿 `accent`；**R50** 待确认卡片提升为官方 `needs_input` 后，会话警告环、折叠/展开工作区行警告环与底 tint、置顶/项目/主机/状态分组计数分子与项目/状态头图标统一使用主题橙色 `statusWarning`（浅色 `rgb(217,119,6)` / 深色 `rgb(245,158,11)`），退场后恢复原官方颜色。重命名对话框「保存」主按钮仍为 `accent` 填充 + `accentForeground`；危险确认仍 `statusDanger` 红底。工作区标题 600、会话标题 400、1px 引导线、块后 6px 间距、图标/“…”同列与全部菜单/对话框逻辑保持。

**唯一官方状态源（R160追加四；r9-fix主控复核；R50派单186接入待确认）**：会话状态直接调用公开 `@getpaseo/protocol/agent-state-bucket#deriveAgentStateBucket`；通过公开 `getPaseoClient(serverId).agents.list({includeBackground:true,filter:{includeArchived:false,includeBackground:true},subscribe:{}})` 对每台在线主机（本机与中继其他主机同一 runtime store/API）订阅完整 `PaseoAgent`，翻完所有 cursor 页并接收 `agent_update` upsert/remove 增量；按 `hostId+agentId` 由 `OfficialAgentStateDirectory` 保存。期望在线集合与实际连接分开：首次 list、后续页或订阅 error 使当前连接失效时，只要主机仍期望在线，目录类自动按 1/2/5/10/30 秒梯级（此后每30秒）仅排一个计时器重建，完整成功清零；离线/卸载取消计时并释放，重连新建 generation 使旧连接迟到回调完全失效；无轮询、无逐会话 refresh。连接有效时完整快照始终权威（轻量更新较新也不闪空闲）；失效时最后已知完整快照仅在不旧于精简 updatedAt 时继续用，精简严格更新则由同一官方函数按精简字段重算。翻页结果不得覆盖连接建立后收到的实时更新（含同 updatedAt 不同 waitingOn 或实时 remove）；只有重建并翻完全页后才清掉该主机已不存在的旧快照，中途失败保留；snapshot 缺 entries 直接忽略，不回落旧首屏。**R101 静默重连与统一原子重建（派单 240-I / r2 / r3，2026-12-25，随 `v0.12.8` 正式发布）**：宿主 0.22.4 `OwnedSubscriptions` 在无 `error` 的断线重连后保持同一订阅并经同一 observer 再次投递完整快照（服务端 `subscriptionId` 轮换）；同一订阅的第二次及以后快照视为新一代权威基线——重置本代实时/已见集合，按快照 `pageInfo` 的 `updated_at` 键集游标重新翻完全部页。首次加载且该主机从未完成过完整基线时保留逐页增量显示（中途失败重试仍增量，直到首次全部页成功并清理缺席）；一旦主机已有完整基线，此后任何重建（静默重连、退避重试、error 后重建）统一走同一分页驱动的暂存路径：首页与全部 cursor 页暂存于私有 map，翻页期间实时更新/删除（含快照后立即投递的服务端缓冲更新）立即生效且优先于旧页，目录变化使后页行移到游标前方而被分页漏掉时由实时更新补齐；全部分页成功后一次性原子替换该主机状态并删除缺席会话（完成前保留旧内容不闪空），任一分页失败丢弃暂存、保留旧完整基线并按既有 1/2/5/10/30s 退避重建，重试再失败也不会混入新首页；旧代迟到的成功页（即使新代已提交）与迟到拒绝均整体丢弃，不释放当前连接、不通知、不重排重试；不使用定时全量刷新；`runBaseline` 入口与每次可能同步 `notify()` 的步骤（首快照/分页/原子提交/清理缺席）后及写入完整基线标记/退避计数前均校验连接与基线 token，`startConnection` 在首次 live 通知后同样复核，`setOnlineHosts` 把离线失效通知延后到整个期望集合更新完成且只通知一次，`notify()` 在同步 listener 调用 `dispose()` 后不再调用剩余 listener：同步回调中 `dispose()` 或切换/下线主机后，已销毁实例的 `fullStates`、`completeBaselineHostIds`、`desiredHostIds`、计时器与订阅等不会收到任何陈旧写入。**R50 待确认消费**：`OfficialAgentSnapshot` 携带只读 `metadata`，权威纯函数 `pendingUserChoicesStatus/hasPendingUserChoices/earliestPendingUserChoicesExpiresAt` 校验 `session-workbench-choices`（非归档/非 closed、doc.archivedAt==null、记录结构、未提交未撤回未过期、损坏 fail-closed）；`decorateSessionStates(..., nowMs)` 在官方结果之上把待确认行提升为 `needs_input`，目录类以全目录唯一轻量定时器在最早 `earliestExpiresAt` 醒来 notify（远到期 clamp 到合法 timeout、`dispose`/卸载清理，无额外 agent_update/RPC），组件用独立 `officialEvalNowMs` 重新装饰故不破坏相对时间分钟钟与 1000 行单行重绘。工作区有效指示器唯一规则 `effectiveWorkspaceIndicator(nativeIndicator, sessionSummary)`：仅当已显示会话摘要 `leadKind === "needs_input"` 时升级为 `needs_input`，否则保留宿主原生 indicator；`WorkspaceRow` 折叠/展开图标与 tint、`useWorkspaces` 的 orderBy/groupBy、项目头/状态分组头/各级计数全部复用同一对象，不再存在仅读宿主 indicator 而漏掉折叠工作区的分支。归档运行中断仍只按原始 `status==="running"`。

后台工作区默认隐藏，但只要其下存在未归档的顶层活跃会话（非子会话、非后台助手）仍会强制显示；仅有子会话的后台工作区不会被强制显示。后台会话（`background: true` 的顶层助手会话）默认隐藏，可在设置页开启；它不改变后台工作区的可见性规则。R160 起不存在父子状态推导；R72 起任何子会话（含后台子会话）在工作区会话索引源头无条件排除，既不列出也不计入任何总数/活跃/空闲/搜索/分组或箭头，打开后台开关也不会让子会话出现，开关只影响顶层后台会话是否可见与计入。偏好（视图模式、排序、折叠状态、工作区会话展开状态、是否显示后台会话、文字大小）通过 `defineSettings` 以 `device` 作用域保存。

## 架构

```
index.client.tsx                注册侧边栏、设置页、移除执行器；解析本机 serverId
client/host-tree-view.tsx       侧边栏视图与贴边菜单（React Native 跨端组件）
client/anchor-menu.tsx          基于锚点矩形定位的弹出菜单（有界高度 + 内容滚动 + 固定底部操作行）
client/anchor-position.ts       菜单定位计算（高度按视口 clamp，顶部永不挤出屏外）
client/tree-model.ts            分组、有效工作区指示器 effectiveWorkspaceIndicator（R50 needs_input 提升，其余保留原生）、运行优先排序、CountBadge 官方活跃桶配色、SessionSummary 求和聚合（项目/主机/状态 header）、自定义标签过滤（纯函数）
client/session-model.ts         轻量会话投影编解码（R72 三重信号 isChild 编码/容错解码、isChildSession、buildSessionIndex 源头无条件排除子会话）、官方桶装饰（R50 decorateSessionStates 以 nowMs 将待确认提升为 needs_input 并再导出权威纯函数）、状态标签/排序/相对时间、SessionSummary 与组间 merge、只列顶层非done/搜索例外/attention 五条、通用原始森林断环原语、归档级联预测与错误分类（纯函数）
client/idle-toggle-presentation.ts R73 紧凑微折叠行纯文案/图标/无障碍状态（N 个空闲 ↔ 收起空闲，ChevronRight ↔ ChevronDown）
client/text-scale.ts            文字缩放上下文
client/settings-screen.tsx      设置页
client/host-resource-monitor.ts 手机端多机资源采样 + R151 调度发现/严格校验/控制状态机（纯 TypeScript）
client/host-resource-bar.tsx    手机端同灰底排版资源条、28px 展开行与满宽双列调度/资源详情抽屉（React Native）
client/project-removal.ts       移除项目的候选执行器选择、故障转移与重试（纯函数）
client/preference-sync.ts       偏好保存的串行化：乐观本地文档 + 单一在途保存 + 冲突合并 + 设置恢复后补存搁浅变更（纯函数）
client/project-list-readiness.ts 空项目主机的权威就绪探测：每在线会话一次 projects.list，空应答确认就绪（纯函数）
client/removal-rpc-pool.ts      跨宿主共享的移除执行器池（globalThis 上的 Symbol.for 键）
client/server-id-resolver.ts    本机 serverId 的有限重试与惰性重取（纯函数）
shared/contracts.ts             removeProjectRpc 契约（zod）
shared/preferences.ts           偏好 schema、变更归约与折叠键清理
shared/removal-errors.ts        移除失败的稳定错误码（`[RWS_*]`），服务端与客户端共同遵守
shared/private-text-redaction.ts 母版同步的共享私有文本权威：路径 / 凭据 / 邮箱脱敏（零依赖纯函数）
shared/ui-error.ts              唯一显示漏斗 formatUiError：fs 码中文、传输包装剥离、中文前缀、占位与 300 上限
server/local-daemon-connection.ts 共享本机守护连接模块；其 redactAndCapLog 日志出口委托共享私有文本模块
index.server.ts                 服务端：注册 RPC 处理器
server/project-remover.ts       通过本机 daemon 的 WebSocket 执行 project.remove
```

客户端代码同时运行在 React Native 与 Web 上，因此 `client/` 与 `index.client.tsx` 中不直接使用 `document` / `window` / `navigator` / `localStorage` / `className` / `onClick`；仓库门禁会用 `git grep` 静态检查这一点。

错误/告警显示出口（toast、内联错误、归档警告、设置页错误）统一经 `shared/ui-error.ts` 的 `formatUiError`；服务端连接日志经 `redactAndCapLog`。两者都把路径、凭据（含引号/JSON 值及 `PGPASSWORD=…` 等前缀键名）与日志邮箱的识别委托给 `shared/private-text-redaction.ts`，本仓不再自带路径或凭据正则；原始错误上的 fs 码分类、传输包装剥离、`操作失败：` 前缀、空白压缩、历史占位与 300/800 上限由各漏斗保留。

## 偏好保存

视图只由一个带 `where` / `groupBy` 的 `useWorkspaces` 投影驱动：每个工作区在一次投影中同时归入所属项目、置顶、状态分组与活跃计数，再由 `partitionWorkspaceGroups` 拆分给各个视图；另有同一工作区数据源上的一个无过滤轻薄清单投影，只用于识别展开键对应的真实工作区是否仍存在。全树只用一份 `useAgents({ groupBy: encodeSessionGroup })` 会话订阅：公开投影只返回 `AgentRef`，因此每个不可变 `PluginAgentSnapshot` 的列表选择（状态、标题、活动时间、后台标记/工作计数、需处理原因、父会话 ref、是否打开独立标签页等）被编码进公开 `Group.title`（按快照对象缓存的 JSON，沿用 `encodeProjectGroupMeta` 的通道）；解码按分组标题复用行对象，`buildSessionIndex` 按工作区复用整棵视图，行组件不持有任何会话订阅。偏好（视图、排序、折叠、工作区会话展开、是否显示后台会话、文字大小）通过 `createPreferenceSync` 保存：界面立即显示本地文档，保存同一时刻只有一个在途；在途期间的新修改会合并进下一次保存，并使用上一次保存后宿主发布的 revision。保存被拒绝时先在较新的文档上重放一次修改（保留别处的改动），再次被拒绝则回退到宿主文档并提示“设置已在别处修改”。若设备设置在保存往返期间短暂不可用（例如重连），已排队的变更会搁浅；设置恢复 ready 后控制器自动补存这批变更，不再依赖下一次用户操作。每次保存前会裁掉已不存在的主机 / 项目留下的折叠键（仅在主机目录加载完成后进行；项目键只在归属主机在线且项目列表已到达后才裁剪——项目 ref 到达，或对该在线主机的 `projects.list()` 探测权威应答为空列表，二者任一即视为已加载；离线或仍在加载的主机的键全部保留）。保留的失效项目键中，只有“确定失效”的键——归属主机已被移除、或无法归属任何已知主机——设有全局上限（200 个），超限时按最旧优先淘汰；归属主机仍登记在目录中（无论在线未就绪还是离线）的键永不因上限淘汰，其数量受该主机真实项目数约束，主机就绪后失效键按上述规则裁剪。上限仅在主机目录已应答后生效；仍存在的项目键永不淘汰。`expandedWorkspaceSessions` 展开键复用同一保守清理：仅在线且本次在线会话已收到非空无过滤工作区清单的主机视为就绪，该主机确认已消失的键在下一次偏好保存时裁剪；离线、未就绪或从未收到清单的主机保留全部展开键，搜索/后台隐藏不影响清单。已从主机目录移除或不可归属的“确定失效”展开键同样只保留最近展开的 200 个（淘汰队列最前旧条目；重新展开会把键移到末尾），主机目录未应答前不清理也不套上限。

重放的范围包含**被拒批次本身与它往返期间新提交的全部变更**（按提交顺序归约，RWS-R46-01）：设置页会直写同一份 device 文档，是真实的并发写者；当它的保存先落盘使侧边栏的在途保存被拒时，用户在这轮往返内的再次点击必须一起重放到宿主较新文档上，否则下一轮保存的文档不含这些点击，它们会从界面与存储中静默消失且不提示冲突。重放从宿主文档起算，因此每个变更恰应用一次，折叠/展开这类 toggle 语义（先折叠再撤销）也不会被吞掉。二次被拒仍只回滚一次并提示一次冲突。

## 移除项目的执行路径

「移除项目」只删除 Paseo 中的项目记录并归档其工作区，不会改动磁盘上的文件。由于每个主机的插件实例都各自注册了一个绑定到自身 daemon 的 RPC 执行器，移除按以下顺序选择执行器：

1. 目标主机在线时，优先由目标主机自己的执行器直接执行。
2. 否则按 `serverId` 排序尝试其他在线主机的执行器，由它通过 Paseo 的 `hosts.route` 转发到目标主机。
3. 已知离线 / 连接中 / 出错的主机不会被联系；没有在线执行器时给出明确提示。
4. 仅在目标主机在线且某个执行器主机仍在重连（`connecting`）时做有限次重试。**连接前失败**（执行器不可用、本机 daemon 不可达 `RWS_LOCAL_DAEMON_UNAVAILABLE`、中继路由不可用 `RWS_ROUTE_UNAVAILABLE`）说明请求尚未发出，会故障转移到下一个在线执行器。**业务拒绝**（`RWS_TARGET_REJECTED`）、**请求已发出但响应未知**（`RWS_RESPONSE_TIMEOUT`）与**客户端↔执行器传输中断**（`Transport not connected` / `DAEMON_CONNECTION_LOST`，请求可能已发出并生效）一律视为最终结果：不重试、不自动换另一执行器重发，避免重复发送可能已生效的不可逆移除。

「未知结果不重发」契约（G3-03）：服务端 `project-remover.ts` 在请求发出后连接/路由中断时报 `RWS_RESPONSE_TIMEOUT`；客户端 `project-removal.ts` 进一步把 SDK 传输中断（`isTransportDisconnectedError`）也按「结果未知」处理——`shouldFailoverToNextCandidate` 不再因传输断开换路，`executeProjectRemoval` 立即抛出且不退避重试，`formatProjectRemovalError` 提示「移除请求可能已发出但连接中断，结果未知，未自动重发。请刷新核对项目状态后再决定是否重试」。这与「连接前失败正常故障转移」明确区分：只有能证明请求未发出的失败（执行器/daemon/路由不可用）才换路重发；凡请求可能已生效的中断都保守停手，交由用户刷新核对。

### 移除流对宿主 COMPAT 分支的依赖（前向兼容观察项，2027-06-15）

「移除项目不动磁盘文件」这一用户契约，当前由宿主 `0.22.4`（该 `COMPAT(workspaceArchiveWarnings)` 分支自 `0.22.0` 引入并沿用）的 legacy 分支承载：本插件本机与隧道内的 `hello` 都**显式省略** `workspace_archive_warnings`（`capabilities: {}`），宿主 `handleProjectRemoveRequest` 据此判定客户端不支持归档警告，转走 `removeProjectLegacy`——不做归档安全检查、也不删除 worktree 的 backing 目录，恰好等于「只删项目记录 + 归档工作区 + 不动磁盘 + 自动停代理」。宿主 `session.js` 原文标注：`COMPAT(workspaceArchiveWarnings): added in v0.22.0, remove after 2027-06-15 once client floor >= v0.22.0. Clients without workspace_archive_warnings keep the legacy flow`。

因此这是一项**有明确到期日的未文档化依赖**，现已显式记录并列入升级自检观察项。今天若主动声明该能力反而会破坏契约：移除会进入 `archiveSet` 先做检查，目标有运行中代理时直接 `accepted:false` + 警告摘要，落到 `RWS_TARGET_REJECTED` 死路（移除界面没有归档那样的「强制」二次确认），并且 backing 目录会被删除。**在宿主移除该 COMPAT 分支之前（观察点 2027-06-15）必须先改代码**：显式声明 `workspace_archive_warnings`，并为移除补齐与归档一致的两步确认（展示宿主 warnings → 用户显式「强制移除」才带 force 重试）。当前 `hello` 形态由 `tests/project-remover-ws.test.mjs` 的 RWS-R46-02 契约锁断言固定（本机与路由内层均断言 `capabilities` 为空且不含该键），防止无声漂移。

移除的超时预算分两段（A2-RWS-3 / RWS-1）：握手、路由建立与隧道内握手默认 5 秒（`DEFAULT_TIMEOUT_MS`），只有等待 `project.remove.response` 的阶段默认 22 秒（`DEFAULT_REMOVE_TIMEOUT_MS`，移除要归档目标主机上的工作区，可能明显慢于握手）；调用方显式传入 `timeoutMs` 时同时覆盖两段。两段预算之和严格压在宿主 30 秒 invoke RPC 帽以内（5 + 22 = 27 ≤ 28 秒）：宿主对 invoke 类 RPC 超时只 reject 客户端、不取消插件处理器，因此结构化 `RWS_RESPONSE_TIMEOUT` 必须先于宿主裸 `Plugin RPC timed out` 返回（RWS-1）。在此之上，整次 `removeProjectOnHost` 调用共享单一绝对总截止时间（RWS-F1，派单 102-B）：默认总预算 `DEFAULT_OVERALL_BUDGET_MS` 27 秒，严格 < 30 秒宿主帽；链路内每一个异步等待阶段（connect、stale 回退 connect、握手、路由打开、隧道内握手、移除响应）的超时上限都收敛为 `min(阶段预算, 剩余时间)`，一旦剩余 ≤0 立即按阶段归属抛结构化错误（发送前 `RWS_LOCAL_DAEMON_UNAVAILABLE` / `RWS_ROUTE_UNAVAILABLE`，发送后 `RWS_RESPONSE_TIMEOUT`）——即使慢中继握手与慢移除叠加，结构化错误也 100% 先于宿主 30 秒帽返回；显式 `timeoutMs` 保持自定义测试行为并兼作总预算。请求发出后超时仍按「结果未知」报告（`RWS_RESPONSE_TIMEOUT`），绝不重发。路由路径的移除等待采用单一绝对 deadline（`Date.now() + 预算`，且不超过整次总截止时间），等待期间到达的无关路由帧不再重置超时预算（RWS-2）。本机与路由路径在握手后、发送请求瞬间若 socket 同步抛错，统一包码为 `RWS_LOCAL_DAEMON_UNAVAILABLE`，且 `requestSent` 仅在发送成功后置位——发送失败即确未发出，按连接前失败正常故障转移（RWS-3）。

服务端 `removeProjectOnHost` 的每个失败都以 `RemovalError` 抛出，消息以稳定的机器可读代码开头，客户端只按代码决定是否换路（文案可以随时调整）：

| 代码 | 含义 | 是否换下一个执行器 |
| --- | --- | --- |
| `RWS_INVALID_INPUT` | 缺少目标主机或项目 ID，请求未发出 | 否 |
| `RWS_LOCAL_DAEMON_UNAVAILABLE` | 执行器所在主机的本机 daemon 无法连接或握手失败 | 是 |
| `RWS_ROUTE_UNAVAILABLE` | 转发执行器无法建立或维持到目标主机的路由 | 仅转发时 |
| `RWS_RESPONSE_TIMEOUT` | 请求已发出但没有得到应答（超时，或应答到达前连接 / 路由中断），结果未知 | 否 |
| `RWS_TARGET_REJECTED` | 目标主机已应答并拒绝 | 否 |

插件 SDK 自身的 RPC 层错误（如 `Transport not connected`、`Plugin has stopped`）不带代码，仍按其稳定的英文文案识别。v0.7.2 起不再保留按中文文案匹配的回退：其他不带代码的服务端消息（例如尚未升级的旧版服务端返回的文案）一律视为未知失败，保守处理——不换下一个执行器，也不重发，用户看到的是原始错误。

服务端 `removeProjectOnHost` 读取本机 `~/.paseo/paseo.pid`，按 #13415 双轨解析连接地址：优先采用合法本地 `ownerEndpoint`（daemon 私有 IPC，owner 预准入，hello 不携带 `auth`）；无 `ownerEndpoint` 时回退 `paseo.pid.listen`（仅环回 TCP 或本地 IPC）。经 `0.22.2` 宿主实证，`>=0.22.0` daemon 已不再写入 `local-credential`，owner IPC 与 loopback 回退均不再读取或发送任何本地凭据文件（`G1-MASTER-04` 已同步清理母版与插件中的旧凭据/`sockPath` 死分支）。若 `ownerEndpoint` 陈旧（管道/socket 已不存在）且存在本地回退 `listen`，在整次预算仍充足时自动回退一次（预算耗尽则立即快失败不建新 socket）。目标主机不是本机时先建立 `hosts.route` 再在隧道内握手。地址由 Paseo 的 `parseHostTarget` 解析：通配地址（`0.0.0.0` / `[::]`）映射到对应的环回地址（`127.0.0.1` / `[::1]`）；Unix Socket 与 Windows 命名管道统一按上游 21b2705 形状拨号（`new WebSocket("ws://localhost/ws", { createConnection: () => net.connect(socketPath) })`）。远端 IP / 域名 / 远程 UNC / 目录穿越注入一律拒绝：监听为非环回 LAN / Tailscale 地址时会在拨号前明确报错并提示改用环回监听或 `paseo project delete`。

每个宿主实例的本机 `serverId` 通过 `client.paseo.hosts.list()` 获取。获取失败或返回为空时，会以递增间隔（1s、2s、5s）做有限次重试；之后每次执行器被调用而身份仍未知时，再触发一轮同样的有限重试。拿到 `serverId` 之前，该执行器仍以未知身份作为最后手段参与。

## 开发与验证

```bash
npm ci
npm run typecheck
npm test
node --test scripts/release-selftest.mjs
git grep -nE "document\.|window\.|localStorage|navigator\.|className=|onClick=" client/ index.client.tsx   # 期望 0 命中
```

**Node 工具链（R140 R7）**：`package.json` 已声明 `engines.node >=22.15.0`；本仓 `npm test`（含 `test:ui-structure` 的 `--experimental-strip-types` 与 `module.registerHooks`）要求 Node `>=22.15.0`，推荐并使用实测 **Node 24**（`v24.24.0`）；如本机默认 Node 低于最低版本，请在 `PATH` 前置 Node 22.15+/24 可执行目录，不要用默认 PATH 的 Node 20 运行或降级脚本。测试使用 Node 原生 type stripping 直接导入 `.ts` 文件，因此被测模块不使用 `enum` 与构造函数参数属性。Paseo 运行时加载已打包产物，不直接依赖开发机 Node 版本。发布流程见 [RELEASING.md](./RELEASING.md)。

- R9-ui-fix（2026-12-23，v0.12.1，用户手机置顶区截图新报；先于会话重命名单独提交）：有会话 total>0 即画箭头，全空闲展开显示空闲入口（原隐藏提示，v0.12.3已改为可点击查看全部/收起空闲）；展开块箭头列 border 令牌1px引导线+块后6px间距；计数固定列右对齐（34px经字号缩放）使1、3/5、10/25/空槽的…同列。不改图标同列/600/400字重/行高热区；真实Chromium390、1280浅深四组合覆盖。

- R67（v0.12.2）：会话…菜单新增重命名（Pencil，复制ID后/分隔线前），共享 RenameEditor/Footer；目标主机插件RPC用公开 execCommand（argv/shell:false/超时）执行官方 paseo agent update --name，客户端按serverId只路由目标executor；trim1..200/控制字符校验；英文双引号 `"` 在 Windows `.cmd` 实际执行通道由目标主机服务端前置明确拒收并保留草稿（绝不静默丢引号、不依赖内部打包路径），POSIX 直接 `paseo` 与直接非 `.cmd/.bat` 可执行文件允许原样透传，中文引号可用；离线旧版归档不存在超时明确提示，失败保留输入，标题以宿主推送为真值。
- R-ShowAllIdle（v0.12.3，真机体验改进）：去掉不可点击静态“另有 N 个空闲未列出”；展开默认仍只列非空闲，底部真实文字按钮“查看全部 (N 个空闲)”/“收起空闲”按需列/收当前工作区全部官方done会话（正常灰空闲行，可打开、菜单含重命名），全空闲工作区同样适用。模型 withIdleTree 完整唯一树保留父子/排序；折叠或搜索词变化重置临时态，标题命中done仍自动列出；与attention“显示更多”正交不重不漏；1px引导线与6px块尾间距覆盖按钮+空闲行，图标/…同列，390粗指针热区≥44px。
- R70（v0.12.4，派单172，用户iPhone真机反馈配色过扎眼）：只收敛亮色噪音、保留全部功能/布局/热区。`QuietTextButton` 让「查看全部 (N 个空闲)/收起空闲/显示更多」静止为 `foregroundMuted` 常规400小号透明底，悬停/按下仅 `surface2`/`foreground` 微弱中性反馈；`ToolbarChip` 去 accent 绿框，选中 `surface2`+中性 `border`+`foreground`(600)，未选中透明+`border`+`foregroundMuted`(400)；置顶 `Pin` 改 `foregroundMuted`。官方状态图标/计数分子（运行蓝/等待青/待确认橙/出错红）、有新结果绿点、重命名保存主按钮、危险归档红钮全部保留；行高、工作区600/会话400、1px引导线、6px块后间距、图标/…同列不变。真实 Chromium 1280/390 × 浅/深计算样式与悬停/按下/恢复/真实点击覆盖，红基线2红1绿→新码3绿，改前/改后截图见 `fix-172/screenshots/`。

- R72（派单177，基于 v0.12.4 `c4e761c`，独立工作树 `feat/hide-subagent-sessions`，未发版）：先以独立提交 `524fae5` 把 SDK 精确对齐 Paseo `0.22.4`（插件版本保持 `0.12.4`）。用户 iPhone 截图要求“只需要列出工作区下的会话，会话下的子会话没必要列出，也不应该作为计数”。`encodeSessionGroup` 新增与 `paseo-island-reporter/server/filter.ts` 相同的子会话判定并编码 `isChild`（父指针/非空 `parentAgentId`/自有标签 `paseo.parent-agent-id`、`paseo.parent-server-id`），解码兼容旧 v1 缺省；`buildSessionIndex` 在分组前无条件跳过 `isChildSession(row)`，所有列表、查看全部空闲、搜索、工作区徽标、置顶/项目/主机/状态组头、隐藏空闲与展开箭头只含顶层会话；仅含子会话的工作区为 0 会话无箭头。`host-tree-view.tsx` 不再渲染跨主机“来自 …”副行，`workspacesWithAgents` 也只认顶层非后台会话；`SessionPopoverMenu` 归档确认仍以未过滤全量 `sessionRows` 计算同主机同工作区级联子会话与运行中断数。真实 Chromium 1280/390 覆盖默认/查看全部/搜索/各级计数/归档预警；证据在 `artifacts/self-check-133/fix-177/`（不入 Git）。
