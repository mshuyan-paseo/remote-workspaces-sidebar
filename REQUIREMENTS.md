# Workspace Host Tree — 原始需求档案

- 插件 ID：`remote-workspaces-sidebar`
- 最后更新：`2026-12-21`（派单 120-C：G3-RWS-01 忠实单例 ResizeObserver 与 AnchorMenu 根治 + G3-RWS-02 SDK 0.22.2 + G3-RWS-03 可取消等待 + G3-RWS-04 openSocket 预算前校验 + G3-RWS-05 注释精简 + G1-MASTER-04 旧凭据/sockPath 清理）
- 维护规范：遵循 `paseo-island/requirements-spec.md`；凡需求新增、修改、纠偏或退役，须在同一次改动提交中同步更新本文件及对应自动化测试绑定。

## 需求条目

### REQ-01：多主机项目与工作区汇总到一个侧边栏视图
- 状态：`active`
- 来源：历史提交与文档还原（待用户核对）——`OVERVIEW.md` 功能表与架构段。
- 原始需求：用户能在一个侧边栏里按主机或按状态查看多台主机上的项目与工作区，支持跨主机搜索、排序、置顶、重命名、复制路径/分支、归档与项目移除；后台工作区默认隐藏但其下有未归档活跃会话时强制显示；空主机与离线主机仍保留分组。
- 验收场景与真实宿主契约：
  1. 真实宿主 `useWorkspaces`/`useProjects`/`useHosts`/`useAgents` 官方订阅投影分组；树模型纯函数按主机分组保留空/离线主机，过滤后台与归档中工作区。
  2. 等待状态直接依托宿主原生 `waiting` 指示器与 `waitingOn` 计数，插件不自行推导或覆写状态。
  3. 真实无头浏览器侧边栏视图：多主机分组/空主机保留/搜索过滤/排序切换/置顶/折叠展开/复制路径全真实点击可达；偏好连续快速点击合并为单在途保存且 revision 递进（派单 82-A G8）。
- 验证级别：`auto`
- 自动化验证：
  - `tests/tree-model.test.mjs` :: `groups projects and workspaces by host, keeping empty and offline hosts`
  - `tests/tree-model.test.mjs` :: `filters out background and archiving workspaces`
  - `tests/ui-structure/host-tree-view.test.ts` :: `ui-structure: waiting workspace renders a static Clock glyph`
  - `tests/browser/ui.test.mjs` :: `I1: 多主机分组保留空主机与离线主机`
  - `tests/browser/ui.test.mjs` :: `I1: 搜索过滤真实输入与清空`
  - `tests/browser/ui.test.mjs` :: `I1: 折叠展开与全部折叠真实点击`
  - `tests/browser/ui.test.mjs` :: `I5: 偏好连续快速点击合并保存`

### REQ-02：偏好保存串行化、冲突合并与搁浅补存
- 状态：`active`
- 来源：历史提交与文档还原（待用户核对）——`OVERVIEW.md` 偏好保存段。
- 原始需求：视图/排序/折叠/文字大小偏好以 device 作用域保存；快速连续修改不丢失（乐观本地文档+单一在途保存+合并下一批）；保存被拒先在较新文档上重放一次，再拒则回退宿主文档并提示冲突；设置短暂不可用期间搁浅的变更在恢复 ready 后自动补存。
- 验收场景与真实宿主契约：
  1. 真实 `useSettings().save(values, revision)` 整文档对 revision 写入只回 true/false；控制器同一时刻仅一个在途保存，后续修改合并进下一批并用上次保存后宿主发布的 revision。
  2. 折叠键剪枝仅在主机目录加载完成后进行，项目键只在归属主机在线且项目列表已到达（ref 或权威空应答）后裁剪；离线/加载中的主机键全保留。
- 验证级别：`auto`
- 自动化验证：
  - `tests/preference-sync.test.mjs` :: `quick successive changes are merged and each save uses the latest revision`
  - `tests/preference-sync-recovery.test.mjs` :: `stranded queue is flushed automatically when settings recover`
  - `tests/project-list-readiness.test.mjs` :: `online host with an empty store probes once and confirms on an empty answer`

### REQ-03：项目移除多执行器故障转移（连接前失败）
- 状态：`active`
- 来源：历史提交与文档还原（待用户核对）——`OVERVIEW.md` 移除执行路径段；G3-03 修订见 dispatch 51-C。
- 原始需求：移除项目只删 Paseo 项目记录并归档其工作区，不动磁盘文件。每个主机插件实例注册绑定自身 daemon 的执行器；目标主机在线时优先由其直接执行，否则按 serverId 排序由其他在线主机经 hosts.route 转发；已知离线/连接中/出错主机不被联系；连接前失败（执行器不可用、本机 daemon 不可达、中继路由不可用）故障转移到下一在线执行器。
- 验收场景与真实宿主契约：
  1. 真实 `shouldFailoverToNextCandidate` 对 RWS_LOCAL_DAEMON_UNAVAILABLE 总是换路、RWS_ROUTE_UNAVAILABLE 仅中继换路、执行器不可用英文文本换路；目标主机离线不重试。
  2. 仅目标在线且某执行器主机仍 connecting 时有限次重试；空池且全离线快速失败。
  3. 握手后、发送请求瞬间 socket 同步抛错（请求确未发出）统一包码 RWS_LOCAL_DAEMON_UNAVAILABLE 并正常故障转移；`requestSent` 仅在发送成功后置位（RWS-3，派单 100-D）。
  4. 整次调用总预算在发送前耗尽时，按所属通道抛连接前错误码（本机/路由打开前 RWS_LOCAL_DAEMON_UNAVAILABLE、隧道内发送前 RWS_ROUTE_UNAVAILABLE），请求确未发出、正常故障转移，绝不把发送前失败误报为结果未知（RWS-F1，派单 102-B）。
- 验证级别：`auto`
- 自动化验证：
  - `tests/project-removal.test.mjs` :: `shouldFailoverToNextCandidate fails over on pre-connection executor and local daemon errors`
  - `tests/project-removal.test.mjs` :: `executeProjectRemoval fails over on executor-unavailable and coded local daemon errors`
  - `tests/project-removal.test.mjs` :: `executeProjectRemoval never retries when the target host is offline`
  - `tests/project-remover-ws.test.mjs` :: `RWS-3: a socket that throws while sending the local remove request is a pre-send failure that fails over`
  - `tests/project-remover-ws.test.mjs` :: `RWS-3: a socket that throws while sending the routed remove request is a pre-send failure that fails over`
  - `tests/project-remover-ws.test.mjs` :: `RWS-F1: budget exhausted before the route-open send is a pre-send local failure that may fail over`
  - `tests/project-remover-ws.test.mjs` :: `G3-RWS-04: staleFallback does not open a new socket when the overall budget is already exhausted`
  - `tests/server-id-resolver.test.mjs` :: `G3-RWS-03: cancel() clears the real defaultSleep timer immediately`
  - `tests/project-removal.test.mjs` :: `G3-RWS-03: abort signal clears the real defaultSleep timer immediately`

### REQ-04：项目移除未知结果不重发
- 状态：`active`
- 来源：用户原始指令（2026-12-20 `paseo-island/dispatch-51c-agy-rws-fix.md` §二.1 G3-03；依据 `artifacts/goal-zero/r1-audit-G3.md` G3-03）。
- 原始需求：移除请求可能已发出并生效后的中断一律按结果未知保守处理——不自动换另一执行器重发可能已生效的不可逆移除，向用户清晰提示刷新核对项目状态。服务端请求发出后连接/路由中断报 RWS_RESPONSE_TIMEOUT；客户端 SDK 传输中断（Transport not connected / DAEMON_CONNECTION_LOST）同样不换路、不退避重试，与连接前失败正常故障转移明确区分。
- 验收场景与真实宿主契约：
  1. 真实 `shouldFailoverToNextCandidate` 对传输断开（含 DAEMON_CONNECTION_LOST 与嵌套 cause）返回 false；`executeProjectRemoval` 立即抛出、不调用下一执行器、不 sleep 重试；`formatProjectRemovalError` 输出「结果未知，未自动重发，请刷新核对项目状态」。
  2. 服务端 project-remover requestSent 后中断报 RWS_RESPONSE_TIMEOUT（最终态）；连接前失败（执行器/daemon/路由不可用）仍正常故障转移。
  3. 服务端移除响应等待预算严格压在宿主 30s invoke RPC 帽以内（`DEFAULT_TIMEOUT_MS + DEFAULT_REMOVE_TIMEOUT_MS <= 28s`），慢移除时结构化 RWS_RESPONSE_TIMEOUT 先于宿主裸超时返回；极端情况下客户端仍收到裸 `Plugin RPC timed out` 时，`formatProjectRemovalError` 兜底映射为「移除项目响应超时，远端执行结果未知，未自动重发，请刷新核对项目状态」且 `shouldFailoverToNextCandidate` 返回 false（RWS-1，派单 100-D）。整次 `removeProjectOnHost` 调用另共享单一绝对总截止时间（默认 `DEFAULT_OVERALL_BUDGET_MS` 27s，严格 < 30s 宿主帽）：connect、stale 回退 connect、握手、路由打开、隧道内握手、移除响应每一个异步等待阶段都收敛为 `min(阶段预算, 剩余时间)`，慢握手 + 慢移除叠加时结构化超时仍 100% 先于宿主帽返回；显式 `timeoutMs` 保持自定义测试行为并兼作总预算（RWS-F1，派单 102-B）。
  4. 路由移除等待采用单一绝对 deadline（`Date.now() + 预算`），等待期间持续到达的无关路由帧不延展超时预算，到点即报 RWS_RESPONSE_TIMEOUT（RWS-2，派单 100-D）。
- 验证级别：`auto`
- 自动化验证：
  - `tests/project-removal.test.mjs` :: `G3-03: shouldFailoverToNextCandidate never resends on a transport disconnect`
  - `tests/project-removal.test.mjs` :: `G3-03: executeProjectRemoval does not fail over to a relay on a transport drop`
  - `tests/project-removal.test.mjs` :: `G3-03: formatProjectRemovalError reports an unknown outcome on a transport drop`
  - `tests/project-remover-ws.test.mjs` :: `uncoded server prose never fails over; transport drops are unknown`
  - `tests/project-remover-ws.test.mjs` :: `RWS-1: the default remove-response budget returns a structured timeout before the host 30s RPC cap`
  - `tests/project-remover-ws.test.mjs` :: `RWS-2: continuous irrelevant route frames never extend the absolute remove-response deadline`
  - `tests/project-removal.test.mjs` :: `RWS-1: a bare host 'Plugin RPC timed out' maps to the REQ-04 unknown-outcome guidance and never resends`
  - `tests/project-remover-ws.test.mjs` :: `RWS-F1: the single overall budget is 27s, strictly under the host 30s invoke cap`
  - `tests/project-remover-ws.test.mjs` :: `RWS-F1: slow connect + slow handshake + silent remove still time out within the single overall budget`
  - `tests/project-remover-ws.test.mjs` :: `RWS-F1: a slow routed chain (route-open + inner handshake) cannot push the remove wait past the overall budget`

### REQ-05：0.22.0 安全归档警告与强归档二次确认
- 状态：`active`
- 来源：历史提交与文档还原（待用户核对）——`OVERVIEW.md` v0.10.0 段、`CHANGELOG` 归档警告/强制功能。
- 原始需求：归档工作区时宿主可能以警告阻止（如有运行中代理）；首次确认让宿主跑安全检查，被阻止时弹层保留并显示宿主警告，确认按钮变为显式「强制归档」二次确认（force 跳过检查）；无警告错误仍 toast 并保留普通确认；旧宿主（无 warnings 字段）首次确认直接归档。
- 验收场景与真实宿主契约：
  1. 真实 `>=0.22.0`（含 `0.22.2`）`paseo.workspaces.ref().archive()` 响应携带 warnings；插件归档警告钩子经宿主 workspace-archive-check 聚合进归档结果；force 第二次确认才跳过检查。
  2. 旧宿主响应无 warnings 字段时首次确认直接成功（防御性向后兼容；舰队底线保持 `requirements.paseo >=0.22.0`）。
  3. 贴边菜单有界且在真实 `0.22.2` 单例 `ResizeObserver` 下绝不隐形死锁：`AnchorMenu` 最大高度 `max(120, windowHeight-2*margin)`，内容区 `ScrollView` 可滚动、底部确认按钮行 `flexShrink:0` 固定；首次测得高度后保持 `opacity: 1` 可见，同尺寸锚点移动或模式切宽均平滑更新位置；400px 矮窗 + xxlarge 字号 + ≥4 条宿主警告（及移除失败长诊断）下「强制归档/确认移除」完整在窗内真实可点击且 `opacity === 1`（派单 82-A / 120-C G3-RWS-01）。
- 验证级别：`auto`
- 自动化验证：
  - `tests/ui-structure/host-tree-view.test.ts` :: `ui-structure: a host-blocked archive shows the warnings and forces only after an explicit second confirm`
  - `tests/ui-structure/host-tree-view.test.ts` :: `ui-structure: an archive error without warnings still toasts and keeps the normal confirm`
  - `tests/ui-structure/host-tree-view.test.ts` :: `ui-structure: a host without archive warnings archives on the first confirm`
  - `tests/browser/ui.test.mjs` :: `I2: 归档两步确认`
  - `tests/browser/ui.test.mjs` :: `I3/L2: 400px 矮窗 xxlarge ≥4 条警告`
  - `tests/browser/ui.test.mjs` :: `I3/L2: 移除失败长诊断 + CLI 复制行`
  - `tests/anchor-menu.test.mjs` :: `computePopoverPosition keeps the top on-screen when the estimate exceeds the window`
  - `tests/browser/ui.test.mjs` :: `G3-RWS-01: AnchorMenu stays visible (opacity=1) when anchor moves with unchanged size or width changes`

## 非目标与显式取舍

- 只使用公开插件 API，不依赖 Paseo 内部状态、React Fiber 或 DOM 结构（客户端跨 RN/Web）。
- 移除项目不动磁盘文件，只删 Paseo 项目记录并归档工作区。
- 不依赖低层 DaemonClient 的 inspectWorkspaceArchive（公开 PaseoWorkspaceApi 未暴露）；归档警告取自公开 archive() 响应。
- 传输中断按未知结果保守停手（G3-03），牺牲自动重试便利换取不重复发送可能已生效的不可逆移除。

## 需求变更记录

- `2026-12-21`（派单 120-C，基线 dev `c711174a` / v0.10.3，仅推 dev 不发版）：① G3-RWS-01 先修 `tests/browser/host.jsx` 的 `useOnLayout` 对齐真实 `0.22.2` 单例 `ResizeObserver` 并跑出 `opacity: 0` 红基线，再根治 `AnchorMenu` 移除清零 `measuredHeight` 的被动 `useEffect`（首次测高后保持可见，位置/尺寸平滑更新），`I2`/`I3` 同步校验 `opacity === 1`。② G3-RWS-02 SDK 三包（`@getpaseo/protocol`/`@getpaseo/client`/`@getpaseo/plugin`）精确升至 `0.22.2` 并同步 lockfile（`requirements.paseo` 保持 `>=0.22.0`）。③ G3-RWS-03 `createServerIdResolver` 与 `executeProjectRemoval` 的 `defaultSleep` 接入 `AbortSignal`，取消/卸载立即 `clearTimeout`。④ G3-RWS-04 `openSocket` 在 `openDaemonSocket(target)` 前先校验剩余预算，耗尽即快失败。⑤ G3-RWS-05 精简 `client/tree-model.ts` 过时 `0.22.0 SDK` 注释。⑥ G1-MASTER-04 同步母版彻底清理 `server/project-remover.ts` 与测试中的旧 `local-credential`/`parseLocalCredential`/`sockPath` 引用。先红后绿证据见 `artifacts/self-check-0222/fix-120-c/`（不入 Git）。
- `2026-12-21`（派单 102-B）：RWS-F1 根治移除链路多阶段串行预算总和可超宿主 30s invoke 帽的残留缺口（101-F3 终审立项，非上轮引入）——`removeProjectOnHost` 入口建立整次调用单一绝对截止时间（默认 `DEFAULT_OVERALL_BUDGET_MS` 27s，严格 < 30s；显式 `timeoutMs` 保持自定义测试行为并兼作总预算），每一个异步等待阶段（connect、stale 回退 connect、握手、路由打开、隧道内握手、移除响应）收敛为 `min(阶段预算, 剩余时间)`，剩余 ≤0 时按阶段归属抛结构化错误（发送前 RWS_LOCAL_DAEMON_UNAVAILABLE / RWS_ROUTE_UNAVAILABLE 可换路，发送后 RWS_RESPONSE_TIMEOUT 不重发）。新增 4 项最坏时序对抗回归（慢连接+慢握手+静默移除、慢路由链、发送前预算耗尽归属、27s 常量契约；先红后绿：旧代码 31.8s/33.2s/2.0s 超预算红 → 修后 27s/1s 内结构化返回绿）。REQ-03 新增验收 4、REQ-04 验收 3 增补总 deadline 口径并补绑 4 条新测试。对应提交：dispatch 102-B dev 修复（仅推 dev 不发版）。
- `2026-12-20`（派单 100-D）：RWS-1/2/3/4 移除链路根治——超时预算收紧到宿主 30s invoke 帽内（`DEFAULT_TIMEOUT_MS` 15s→5s、`DEFAULT_REMOVE_TIMEOUT_MS` 45s→22s，和 ≤28s）使结构化 RWS_RESPONSE_TIMEOUT 先于宿主裸超时；客户端裸 `Plugin RPC timed out` 兜底映射 REQ-04 中文安全指引且不换路重发；路由等待改单一绝对 deadline（无关帧不重置预算）；本机/路由发送前 socket 同步抛错包码 RWS_LOCAL_DAEMON_UNAVAILABLE、`requestSent` 后置使发送失败正常故障转移；OVERVIEW 连接主路径纠偏 0.22.1（owner IPC 主路径、legacy listen 回退）。底线 `>=0.21.5`→`>=0.22.0`；同步母版门禁 G1-11/G1-12/G1-14。REQ-03/REQ-04 增补最坏时序对抗绑定（先红后绿：红基线 5 项→全绿）；A2-RWS-3 常量契约测试随新预算同步更新（契约变更，非削弱断言）。对应提交：dispatch 100-D dev 修复。
- `2026-12-20`（派单 82-A）：L2 根治——AnchorMenu 增加有界最大高度 `max(120, windowHeight-2*margin)` 与内容区 ScrollView（flexGrow:0/flexShrink:1），重命名/归档/移除确认的按钮行移入 flexShrink:0 固定 footer 槽，永不被裁出窗口；anchor-position 定位高度同步 clamp，超高估计不再退化顶部 clamp。新增真实无头浏览器 DOM 渲染 + 真实点击 E2E（tests/browser，仅 devDependencies 引入 playwright-core + react-dom，系统 Edge 无头回退）：REQ-01 补齐侧边栏全交互与偏好合并保存绑定（验收场景 3），REQ-05 补齐矮窗大字号多警告 L2 回归与定位退化分支绑定（验收场景 3）；verify:ui 串入 npm test。对应提交：dispatch 82-A dev 修复（L2 + G8）。
- `2026-12-20`：派单 76-C（四机升级 Paseo 0.22.1 后 SDK 对齐，仅推 dev 不发版）：`@getpaseo/protocol` 运行时依赖与 `@getpaseo/plugin` / `@getpaseo/client` devDependency 三包 0.22.0 → 0.22.1，lock 同步（未引入 zod-aot；protocol 0.22.1 的 zod-aot 仅为其上游 devDependency，`ws-outbound.aot.d.ts` 已不含 zod-aot 导入）；`@getpaseo/protocol/messages` 规范导入路径保持不变；OVERVIEW 头部 SDK 基线同步 0.22.1，Unreleased 追加 76-C 条目；REQ-05 现时态口径加注 0.22.1 复核（历史版本条目原文保留）。真实 0.22.1 宿主只读核验：21/21 锚点 PASS；SDK client/contracts.d.ts 与 server/lifecycle.d.ts 与 0.22.0 字节级一致；归档警告类型导出与 archive(options) 契约在位。运行时零改动，测试绑定不变。
- `2026-12-20`：首次建立需求档案（依据 requirements-spec.md 与 AGENTS.md 新增约束）。新增 REQ-04（G3-03 未知结果不重发，客户端传输断开不再故障转移/重试）；REQ-03 修订为仅连接前失败故障转移、重试仅由 connecting 主机驱动；REQ-01/02/05 为历史需求忠实还原（待用户核对）；G3-07 同步 tree-model 注释至 0.22.0 SDK 事实并移除冗余 cast。对应提交：dispatch 51-C dev 修复（G3-03/07）。
