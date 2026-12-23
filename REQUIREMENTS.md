# Workspace Host Tree — 原始需求档案

- 插件 ID：`remote-workspaces-sidebar`
- 最后更新：`2026-12-23`（派单 152-A：SDK `@getpaseo/plugin`/`client`/`protocol` 精确对齐 `0.22.3`，运行底线保持 `>=0.22.2`；派单 153 / R47（含主控复核返工）：侧边栏在工作区下一级显示会话，新增 REQ-07，仅推 `feat/workspace-sessions`，不合入 dev、不发版）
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
  3. **被拒保存在途期间新提交的变更不得静默丢失（RWS-R46-01，派单 137-D）**：保存被拒且宿主 revision 已前进时，重放必须把「被拒批次 + 该轮往返内新提交并已排队的变更」按提交顺序一起应用到宿主较新文档（`[...batch, ...unsaved].reduce(applyPreferenceChange, latest.values)`），因为下一轮保存的文档取自 `transform(values)`；只重放被拒批次会让在途新变更从显示与存储永久丢失且 `conflicts=0`（假零冲突）。真实并发写者为设置页 `client/settings-screen.tsx` 直写同一 device 文档。重放按提交顺序归约且从宿主文档起算，故 toggle 语义正确（撤销不被吞）、每键恰应用一次（无重复）；二次被拒仍只回滚一次并报告恰好 1 条冲突（既有冲突契约不削弱）。搁浅补存路径同根因同契约。
- 验证级别：`auto`
- 自动化验证：
  - `tests/preference-sync.test.mjs` :: `quick successive changes are merged and each save uses the latest revision`
  - `tests/preference-sync-recovery.test.mjs` :: `stranded queue is flushed automatically when settings recover`
  - `tests/project-list-readiness.test.mjs` :: `online host with an empty store probes once and confirms on an empty answer`
  - `tests/preference-sync.test.mjs` :: `RWS-R46-01: a change submitted while a rejected save is in flight survives the replay`
  - `tests/preference-sync.test.mjs` :: `RWS-R46-01: an in-flight undo of the rejected batch is replayed in order, not double-applied`
  - `tests/preference-sync.test.mjs` :: `RWS-R46-01: a third change during the replay round trip is neither duplicated nor lost`
  - `tests/preference-sync.test.mjs` :: `RWS-R46-01: a second rejection still rolls back once and reports one conflict with in-flight changes`
  - `tests/preference-sync-recovery.test.mjs` :: `RWS-R46-01: recovery replay keeps a change submitted while the rejected recovery save is in flight`
  - `tests/browser/ui.test.mjs` :: `I5/RWS-R46-01: 设置页并发直写被拒后，往返内的折叠点击不静默丢失`

### REQ-03：项目移除多执行器故障转移（连接前失败）
- 状态：`active`
- 来源：历史提交与文档还原（待用户核对）——`OVERVIEW.md` 移除执行路径段；G3-03 修订见 dispatch 51-C。
- 原始需求：移除项目只删 Paseo 项目记录并归档其工作区，不动磁盘文件。每个主机插件实例注册绑定自身 daemon 的执行器；目标主机在线时优先由其直接执行，否则按 serverId 排序由其他在线主机经 hosts.route 转发；已知离线/连接中/出错主机不被联系；连接前失败（执行器不可用、本机 daemon 不可达、中继路由不可用）故障转移到下一在线执行器。
- 验收场景与真实宿主契约：
  1. 真实 `shouldFailoverToNextCandidate` 对 RWS_LOCAL_DAEMON_UNAVAILABLE 总是换路、RWS_ROUTE_UNAVAILABLE 仅中继换路、执行器不可用英文文本换路；目标主机离线不重试。
  2. 仅目标在线且某执行器主机仍 connecting 时有限次重试；空池且全离线快速失败。
  3. 握手后、发送请求瞬间 socket 同步抛错（请求确未发出）统一包码 RWS_LOCAL_DAEMON_UNAVAILABLE 并正常故障转移；`requestSent` 仅在发送成功后置位（RWS-3，派单 100-D）。
  4. 整次调用总预算在发送前耗尽时，按所属通道抛连接前错误码（本机/路由打开前 RWS_LOCAL_DAEMON_UNAVAILABLE、隧道内发送前 RWS_ROUTE_UNAVAILABLE），请求确未发出、正常故障转移，绝不把发送前失败误报为结果未知（RWS-F1，派单 102-B）。
  5. **移除流对宿主 COMPAT 分支的显式依赖（RWS-R46-02，派单 137-D；前向兼容观察项，当前 0.22.2 不可触发）**：本机与隧道内 `hello` 均**显式省略** `workspace_archive_warnings`（`capabilities: {}`），宿主 `0.22.2` `handleProjectRemoveRequest` 据此判 `!supports(workspaceArchiveWarnings)` 走 `removeProjectLegacy`——无归档安全检查、不 dispose worktree backing 目录，恰好实现「只删项目记录 + 归档工作区 + 不动磁盘文件 + 自动停代理」的用户契约。宿主 `session.js` 原文：`COMPAT(workspaceArchiveWarnings): added in v0.22.0, remove after 2027-06-15 once client floor >= v0.22.0. Clients without workspace_archive_warnings keep the legacy flow`。**该 COMPAT 分支移除前（上游观察点 2027-06-15，列入升级自检观察项）必须先改代码**：显式声明 `workspace_archive_warnings` 并为移除补「宿主 warnings 展示 + 显式 force 二次确认」两步流程（对齐 REQ-05）；否则移除会进入 `archiveSet`，运行中代理即 `accepted:false` + 警告摘要 → `RWS_TARGET_REJECTED` 死路（移除确认流程尚无归档那样的强制二次确认，见 REQ-05），且 backing 目录被删除违背「不动磁盘」承诺。当前契约由 hello 帧断言锁定，防无声漂移。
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
  - `tests/project-remover-ws.test.mjs` :: `RWS-R46-02: the local hello explicitly omits workspace_archive_warnings (host COMPAT legacy contract)`
  - `tests/project-remover-ws.test.mjs` :: `RWS-R46-02: the routed inner hello omits workspace_archive_warnings as well`

### REQ-04：项目移除未知结果不重发
- 状态：`active`
- 来源：用户原始指令（2026-12-20 `paseo-island/dispatch-51c-agy-rws-fix.md` §二.1 G3-03；依据 `artifacts/goal-zero/r1-audit-G3.md` G3-03）。
- 原始需求：移除请求可能已发出并生效后的中断一律按结果未知保守处理——不自动换另一执行器重发可能已生效的不可逆移除，向用户清晰提示刷新核对项目状态。服务端请求发出后连接/路由中断报 RWS_RESPONSE_TIMEOUT；客户端 SDK 传输中断（Transport not connected / DAEMON_CONNECTION_LOST）同样不换路、不退避重试，与连接前失败正常故障转移明确区分。
- 验收场景与真实宿主契约：
  1. 真实 `shouldFailoverToNextCandidate` 对传输断开（含 DAEMON_CONNECTION_LOST 与嵌套 cause）返回 false；`executeProjectRemoval` 立即抛出、不调用下一执行器、不 sleep 重试；`formatProjectRemovalError` 输出「结果未知，未自动重发，请刷新核对项目状态」。`formatProjectRemovalError` 的分类判断依赖原始错误文本（先判断），其输出在显示出口（提示与内联错误文本）经 REQ-06 漏斗 `formatUiError` 脱敏后才渲染（后脱敏）。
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
  - `tests/project-remover-ws.test.mjs` :: `D146-N: driveUntil waits for a slow real paseo.pid read beyond the old 2000-turn budget`
  - `tests/project-remover-ws.test.mjs` :: `D146-N: a real-time timeout in driveUntil cleans pending sockets and timers so the hung call settles`

### REQ-05：0.22.0 安全归档警告与强归档二次确认
- 状态：`active`
- 来源：历史提交与文档还原（待用户核对）——`OVERVIEW.md` v0.10.0 段、`CHANGELOG` 归档警告/强制功能。
- 原始需求：归档工作区时宿主可能以警告阻止（如有运行中代理）；首次确认让宿主跑安全检查，被阻止时弹层保留并显示宿主警告，确认按钮变为显式「强制归档」二次确认（force 跳过检查）；无警告错误仍 toast 并保留普通确认；旧宿主（无 warnings 字段）首次确认直接归档。
- 验收场景与真实宿主契约：
  1. 真实 `>=0.22.0`（含 `0.22.2`）`paseo.workspaces.ref().archive()` 响应携带 warnings；插件归档警告钩子经宿主 workspace-archive-check 聚合进归档结果；force 第二次确认才跳过检查。宿主警告文本（`warning.message`）在渲染时经 REQ-06 漏斗 `formatUiError` 脱敏（绝对路径不出现，fs 错误码给中文，未识别英文保留脱敏细节并加中文说明）；插件名等功能性标识保持原样。
  2. 旧宿主响应无 warnings 字段时首次确认直接成功（防御性向后兼容分支保留；舰队底线已统一为 `requirements.paseo >=0.22.2`，派单 137-D 抬升，四机 + 桌面端 + iPhone 均在 0.22.2）。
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

### REQ-06：错误与告警文本统一显示漏斗（toast/内联/归档警告，路径脱敏与中文说明）
- 状态：`active`
- 来源：用户原始指令（2026-12-22 派单 139 扩展，依据 audit-138-z2 横扫结论与主控核对）。
- 原始需求：所有把错误、告警文本显示给用户的出口都经过本仓唯一漏斗 `shared/ui-error.ts` 的 `formatUiError`；绝对路径不得出现；Node fs 错误码给中文；未识别英文保留脱敏后的细节并加中文说明（不要求逐句翻译宿主文案）；脱敏先于截断。自 2026-12-23 派单 144 起，路径/凭据/URL 查询串规则唯一来自母版同步的 `shared/private-text-redaction.ts`，本仓不再自带路径或凭据正则，只保留 fs 码中文映射、传输包装剥离、`操作失败：` 中文前缀、空白压缩、300 上限与历史占位配置；共享连接日志漏斗 `redactAndCapLog` 同样由母版模板委托共享模块。功能性路径（用户需要看到的工作区/项目目录）与计数提示保持原样，只处理错误与告警文本。依赖原始错误文本的判断（isTransportDisconnectedError/removalErrorCodeOf/cleanRemovalErrorText 传输剥离/fs 码分类）先判断、后脱敏，仅在显示时处理。
- 验收场景与真实宿主契约：
  1. `formatUiError` 语义与 MFO 漏斗一致：fs 错误码（EACCES/EPERM/EBUSY/ENOENT/EMFILE/ENFILE/EIO/EISDIR/ENOTDIR + 通用 E*/UNKNOWN）映射中文；未知文本先单行化，再委托共享 `redactPrivateText`（mode `all`、占位 `[路径已隐藏]`（含主目录整段）、凭据占位保留 `[redacted]`、邮箱默认关、先脱敏后严格限长 300 且 `…` 计入上限）：覆盖带空格/撇号/`Program Files (x86)`/纯字母尾词/中文目录的引号与无引号绝对路径、Windows 正反斜杠/UNC/file:///POSIX，修复 RWS-Z2-01 残片；URL userinfo/查询串、Bearer/Basic、常见令牌前缀、单双引号与 JSON 键值、`PGPASSWORD` 等无分隔符前缀键名均遮罩，修复 RWS-Z2-02 引号/JSON 凭据明文；**全角标点 ，。；：！？、 为路径硬边界**，路径后指引正文保留；清理后压缩多空白并 trim，为空给「操作失败，请稍后重试。」，非中文开头加 `操作失败：` 前缀，中文结果幂等通过；传输包装（Request failed:/requestType=/[RWS_*]）剥离；正常 URL、`audio/mpeg`、`and/or`、含 `/` 普通文字不误伤。
  2. 全部显示出口接线：host-tree-view.tsx 的 4 处 catch toast（runAction/runArchive/复制路径/复制 CLI）、移除失败 toast 与内联 errorMessage（formatProjectRemovalError 输出经漏斗）、归档警告 `warning.message` 渲染、settings-screen 的 error prop 均经 `formatUiError`；wiring 锁静态扫描保证未来新增 toast/errorMessage 绕过漏斗即变红。
  3. 服务端日志出口：母版同步的 `server/local-daemon-connection.ts` 的 `redactAndCapLog` 委托共享 `redactPrivateText`（mode `home`、`homeDirs` 注入主目录、homePlaceholder `~`、credentialPlaceholder `<REDACTED>`、redactEmails `true`、默认 800 且 `…[truncated]` 计入上限），保留 Error 取 `stack ?? message`、折行与失败重试节流；最终失败/重试日志中主目录整段为 `~`、邮箱 `<邮箱已隐藏>`、凭据 `<REDACTED>`，其余诊断原因保留。
  4. 真实无头浏览器：桌面宽屏归档警告携带 fs 错误与私有路径 → 中文分类像素可见且零路径；390 宽移除失败含空格私有路径 → 内联错误像素可读、toast 与内联均零路径；D144-N 桌面归档警告同时携带撇号路径、`Program Files (x86)` 路径与 `PGPASSWORD=…` 前缀凭据 → 共享漏斗后中文像素可见、原因与占位符保留、零哨兵残留。
- 验证级别：`auto`
- 自动化验证：
  - `tests/ui-error.test.mjs` :: `ui-error: Node fs error codes map to Chinese, never leaking the path`
  - `tests/ui-error.test.mjs` :: `ui-error: unquoted absolute paths with spaces are fully redacted (R1 semantics)`
  - `tests/ui-error.test.mjs` :: `ui-error: credentials redacted, unknown gains Chinese prefix, Chinese passes through`
  - `tests/ui-error.test.mjs` :: `ui-error: transport wrapping stripped; normal URLs / MIME / slash prose safe`
  - `tests/ui-error.test.mjs` :: `ui-error: redaction precedes truncation across the 300-char boundary`
  - `tests/ui-error-wiring.test.mjs` :: `wiring: every toast.error argument goes through formatUiError (or is a pure Chinese literal)`
  - `tests/ui-error-wiring.test.mjs` :: `wiring: every errorMessage display-state assignment goes through formatUiError`
  - `tests/ui-error-wiring.test.mjs` :: `wiring: archive-warning render funnels warning.message`
  - `tests/ui-error-wiring.test.mjs` :: `wiring: settings screen funnels its error prop`
  - `tests/browser/ui.test.mjs` :: `R139: 桌面宽屏归档警告携带 fs 错误与私有路径`
  - `tests/browser/ui.test.mjs` :: `R139: 390 宽移除失败含空格私有路径`
  - `tests/ui-structure/settings-screen.test.ts` :: `ui-structure: settings error text is funneled — fs Chinese and no private path (REQ-06)`
  - `tests/ui-error.test.mjs` :: `ui-error: a plain object carrying a string message is extracted, not stringified`
  - `tests/path-redaction-vectors.test.mjs` :: `path-redaction anchor: full-width punctuation hard boundary keeps guidance (win-cjk-guidance)`
  - `tests/path-redaction-vectors.test.mjs` :: `path-redaction anchor: long prefix crosses the cap boundary with no fragment (win-unquoted-space)`
  - `tests/redaction-regression.test.mjs` :: `D144-N: formatUiError hides spaced/apostrophe paths and prefixed credentials, keeping the reason (idempotent, capped)`
  - `tests/redaction-regression.test.mjs` :: `D144-N: redactAndCapLog hides home paths, emails and prefixed credentials in the final log line`
   - `tests/browser/ui.test.mjs` :: `D144-N: 归档警告含空格/撇号路径与前缀凭据——共享漏斗后原因保留、像素可见、零泄漏`

### REQ-07：工作区下一级显示会话（R47，派单 153）
- 状态：`active`
- 来源：用户原始指令（2026-12-23 `artifacts/self-check-133/dispatch-153.md`）。
- 原始需求：在每个工作区行下一级显示该工作区的会话。工作区行增加展开箭头与会话汇总（如“3 个会话 · 1 运行中”），默认折叠，展开状态随现有 device 偏好保存；没有可见会话不显示箭头；点工作区行仍是打开工作区，点箭头只展开/折叠。会话行显示状态图标、标题（空标题兜底“未命名会话”）与相对时间；需处理和运行中优先，其余按最近活动。`closed` 只表示未载入内存，必须与 `idle` 一样按空闲中性呈现，不得显示成出错或已结束。空闲（含 `closed`）顶层会话默认只显最近 5 个，其余用“显示更多”；需处理、运行中、出错（以及启动中）不受 5 个限制，含活跃后代的顶层父会话同样不受限。后台会话默认隐藏，设置页提供“显示后台会话”开关并保存到 device 偏好。同主机同工作区的子会话缩进挂在父会话下，视觉缩进最多 2 级；父会话不可见、已归档或在别的工作区时子会话作为顶层显示；跨主机子会话留在自己的工作区并标注“来自 <主机>”；父子成环不得死循环或丢行。搜索命中会话标题时所属工作区必须出现并自动展开，清空搜索恢复原折叠状态且不写入偏好。会话菜单提供打开、复制会话 ID、归档（二次确认；运行中明确提示会中断）；不提供重命名或中断；归档结果未知时不自动重发并明确提示刷新核对。全树只保留一份 `useAgents` 会话订阅，禁止逐行订阅；折叠的工作区不渲染会话行；适配 4 主机 / 200 工作区 / 1000 会话并报告渲染与单会话状态变化的重渲染范围。颜色、字号、行高取宿主令牌并与现有工作区行一致；按主机、按状态、置顶区三处行为一致；390 宽度下标题不得被挤没，点击区不小于现有行。主机离线、归档失败、会话增删时展开状态稳定。
- 验收场景与真实宿主契约：
  1. 真实 `@getpaseo/plugin` 0.22.3 `useAgents({ groupBy })` 只调用一次：`groupBy` 收到不可变 `PluginAgentSnapshot`，其 `ref / hostId / workspace / parentAgent / id / workspaceId / status / backgroundWork.count / background / title / lastActivityAt / requiresAttention / attentionReason` 以及由 `labels` 派生的 `openAgentTab`（任一 `paseo.open-agent-tab.* === "true"`，供归档级联范围判断）被编码进单个分组标题（沿用 `encodeProjectGroupMeta` 的公开 `Group.title` 通道），行组件不调用 `useAgent`。真实 0.22.3 宿主渲染包（`app.asar`/`app-dist`）只把未归档且有 `workspaceId` 的会话投影给插件，`parentAgent` 由宿主从 labels 还原（跨主机同样带 `hostId`）；`closed` 是合法的未载入状态。状态映射：`requiresAttention`（或 `attentionReason` 非空）→需处理警告色；`running`→运行中旋转指示；`error`→出错危险色；`initializing`→启动中；`idle`/`closed`→空闲中性静态圆点（`foregroundMuted`），绝不使用表示结束的 done 勾或出错红叉。排序：需处理 > 运行中 > 其余按 `lastActivityAt` 降序（同值按 id 稳定）；出错/启动中始终展示但不占用优先桶。汇总仅统计可见会话总数与 `status === "running"` 数，格式 `N 个会话`（运行数为 0）或 `N 个会话 · M 运行中`。
  2. 展开箭头与汇总仅在可见会话数 > 0 时渲染；箭头按钮独立于 `打开工作区` 按钮，`onPress` 只提交 `toggleWorkspaceSessions` 偏好，不触发 `navigation.openWorkspace`。**没有可见会话时不渲染箭头按钮，但工作区主按钮内部保留与有箭头时同宽的左侧占位内边距**；占位区仍属于 `打开工作区` 的真实点击面，同一视图中带箭头与不带箭头的工作区图标起点、标题起点分别对齐（项目区、置顶区和状态分组一致）。偏好 schema 新增 `showBackgroundSessions: boolean = false` 与 `expandedWorkspaceSessions: string[] = []`（旧文档缺字段由 zod 默认补齐）；展开键为工作区 `ref.key`，不随会话增删改变，`showBackgroundSessions` 经 `applyPreferenceChange` 持久化。展开键清理复用 `pruneCollapsedKeys` 的既有保守机制：另接一个无过滤工作区清单只用于识别仍存在的工作区；只有**在线且本次在线会话已正收到非空工作区清单**的主机才可裁剪该主机已不存在的展开键，离线、仍在加载、尚未收到任何工作区引用的主机保留全部展开键，搜索/后台隐藏不影响清单完整性；已就绪主机确认消失的键在下一次普通偏好保存时清理，已从主机目录移除或不可归属的“确定陈旧”键沿用现有上限（保留最近使用的末尾条目，超限淘汰最前旧条目），主机目录未应答前不清理也不套上限。开关切换把重新展开的键追加到末尾，重挂载/删除/离线不会丢有效展开态。
  3. 空闲上限：对每个工作区构建只含可见会话的森林，顶层根按优先级/最近活动排序；`node.exempt = 自身非空闲或任一后代非空闲`。默认保留全部 exempt 根与前 5 个非 exempt（idle/closed）根，其余顶层根计数进入“显示更多”；点击后本地 `showAll` 展示全部根；所有已显示根的子树完整展示。空闲上限只数顶层根，嵌套子会话不单独占用 5 个名额；搜索激活时展示全部命中行。后台过滤：`background === true` 的会话仅在 `showBackgroundSessions` 开启时进入可见集合；工作区强制可见性仍只看 `!a.background` 的会话归属（既有 REQ-01 口径不变）。
  4. 嵌套：仅当 `parentAgent.hostId === row.hostId` 且父会话在**同一工作区的可见会话集合**内时挂到父节点；`parentAgent.hostId !== row.hostId` 的跨主机子会话不嵌套，留在 `row.workspace` 对应工作区并以 `hostLabelMap` 标注“来自 <父主机名>”（主机未知回退父 hostId）；同主机但父不在可见集合（被后台设置隐藏、被搜索过滤、已归档/已从快照消失、在别的工作区）时子会话为顶层且无“来自”。森林构建对有向父指针做确定性断环（访问状态 + 选择环内排序最靠前节点置空父指针），自环同型；每行恰出现一次，不使用递归跟随未断环的指针。视觉 depth 为 `min(实际深度, 2)`。**布局缩进从工作区真实布局共用常量和实际字号推导**：工作区行 `paddingLeft 10 + arrowSlot(compact:36 / 桌面:28)` 为内容起点，会话行外层左内边距 = 内容起点 + `levelStep × (1 + visualDepth)`；`levelStep = fs(11) + 4 + 2`（Pin 图标宽 + 标题前导间距 + 2px 余量，默认字号为 18px），工作区与会话共用行图标盒 `max(16,fs(16))`、`gap 7` 与同一标题文字令牌，因此顶层会话状态图标与标题都比工作区图标/标题更靠右（即使工作区标题前有 Pin 图标仍至少右 2px），子会话及孙会话每级右移一个 `levelStep`，第四代起回到深度上限不再增加。
  5. 搜索：`matchesSessionTitle` 只匹配会话显示标题（空标题用兜底文案）且要求全部词命中，后台隐藏的会话不参与命中；`titleHit` 表示至少一个可见会话标题命中。工作区 `where` 保留原有工作区自身字段匹配，并额外放行 `titleHit` 的工作区；标题命中但工作区自身不匹配时只展示命中标题的会话森林并强制展开，工作区自身也匹配时展示全部可见会话并自动展开；两者都不命中不出现。搜索自动展开只作为渲染态，不提交偏好、不改变 `expandedWorkspaceSessions`；清空搜索后按偏好中的原展开键恢复。
  6. 会话菜单由树根部单一 `AnchoredActionMenu` 承载：`打开` 调 `navigation.openAgent(row.ref)`（真实 0.22.3 宿主按 ref 自带 `hostId` 跨主机导航）；`复制会话 ID` 调 `copyText(row.id)`；`归档会话` 先切二次确认面板，再调 `usePaseo().agents.ref(row.ref).archive()`（已核实真实宿主：`getPluginClientApi` 的 `createPluginReferenceApi` 对带 `hostId` 的 `AgentRef` 走 `resolveHost(hostId).agents.ref(id)`，SDK `createAgentHandle.archive()` 调 `daemonClient.archiveAgent(id)`，返回 `{archivedAt}`；`getPaseoClient(serverId)` 亦要求主机在线）。菜单只有打开、复制会话 ID、归档会话三项及分隔线，不提供重命名或中断。**归档级联范围（只读核实 0.22.3 真实 `AgentManager.archiveAgent/archiveAgentForClient/cascadeArchiveChildren`、`shouldDetachFromArchivedParent`、`create-agent/intent.js`、`protocol/agent-labels.js`）**：父归档只扫描父所在主机的本机 active registry，按 `paseo.parent-agent-id` 递归处理；同主机且同工作区的子会话随父递归归档（孙会话同样递归）；同主机但位于不同工作区或标签含任一 `paseo.open-agent-tab.* === "true"` 的子会话被 detach，不归档（其子树也不归档）；`detached:true` 创建的交接会话不带父标签，或已 detach 清除父标签，快照 `parentAgent` 为 null，不进入级联；跨主机子会话存放在另一主机 registry，父主机的本地级联不会扫描，不承诺它随父归档，也不计入“将一并归档”。真实 0.22.3 Web UI 的 `resolveArchiveSubagentDialog` 仅用于 provider 跟踪的单个 subagent 归档提示，不等于上述 MCP/公开子会话级联。确认面板用**完整未过滤的会话快照**（非当前可见行）计算并始终显示“将一并归档 N 个子会话，其中 M 个正在运行。”：`N` 为按上述规则会被递归归档的全部后代（含折叠、被空闲上限隐藏、设置隐藏的后台 `background:true` 子会话及更深后代），`M` 为其中 `status === "running"` 的个数；被宿主分离的同主机子树单独披露“会被分离，不随本次归档”，跨主机后代子树只披露已知数量并明确未计入、是否归档由所在主机决定，绝不编造会归档数量。父会话自身运行中明确“该会话正在运行，归档会中断当前轮次。”，`initializing` 或 `backgroundWork.count > 0` 也给出对应中断提示；父有活动工作或 `M > 0` 时确认按钮为“确认归档并中断”，否则普通“确认归档”。所有错误 toast 经 `formatUiError`。归档调用恰好一次：`classifySessionArchiveError` 将明确未连接/未知主机/插件停止归为已知失败（toast 原因、可手动重试）；将 timeout、DAEMON_CONNECTION_LOST、transport/connection/socket 丢失（含嵌套 cause）归为结果未知，toast 固定提示“归档结果未知，未自动重发，请刷新核对会话状态。”并禁用再次提交，不自动重发。本插件不自行替宿主归档子会话，只如实告知并调用父会话归档 API。
  7. 性能与重渲染边界：根组件唯一 `useAgents({ groupBy: encodeSessionGroup })` 订阅同时提供后台工作区归属与全部会话行；编码按不可变快照对象 `WeakMap` 缓存，解码按分组标题复用行对象，纯模型按工作区缓存视图对象（该工作区的可见行引用与选项不变即复用整棵森林），节点按行对象与 depth 复用。`WorkspaceRow`、会话行使用 `React.memo`，根回调 `useCallback` 稳定；折叠工作区的 `SessionList` 返回 null 不渲染任何会话行。真实浏览器以 4 主机 / 200 工作区 / 1000 会话实测并在报告给出首挂载耗时、展开后会话行数量、单会话状态变化后的重渲染组件/行范围、折叠时会话行 DOM 数为 0、全树 `useAgents` 调用次数为 1。
  8. 视觉与三处一致性：会话行标题 `fontSize fs(12)/lineHeight fs(16)/color foreground`、相对时间 `fs(11)/lineHeight fs(14)/foregroundMuted`、行 `minHeight compact?36:28`、圆角/内边距/底色取自同一 `theme.colors` 与 `useScaleSize`；运行/等待/出错颜色复用 `indicatorColor`/`theme.colors.statusWarning|statusDanger`。`WorkspaceRow` 在按主机项目区、按状态分组、置顶区三处是同一组件，箭头/汇总/会话列表/菜单逻辑完全共享；置顶区与项目区同时展示同一工作区时都读取同一偏好展开键。**真实浏览器用 `getBoundingClientRect` 断言实际左右关系**：带箭头与无箭头工作区的图标起点与标题起点分别相等；顶层会话状态图标和标题都位于所属工作区图标/标题右侧（含 Pin 前缀的置顶标题仍更靠右）；子、孙会话每级继续右移同一 `levelStep`；无会话工作区的空白占位区真实鼠标点击打开工作区；上述关系在按主机、按状态、置顶视图均成立，桌面与 390 宽度均检查。测试夹具 `Icon` 按传入像素尺寸绘制带 `currentColor` 的可辨认 SVG 占位图形（圆点/警告/叉/勾/时钟/箭头/Pin/搜索/复制/归档等），`ActivityIndicator` 绘制可见圆环，`ProjectIcon` 显示带底色的首字母，不再空白。390px 宽度下工作区标题与会话标题保持 `flex:1/minWidth:0` 且浏览器实测宽度 ≥60px（工作区 ≥72px）、可见完整或省略号可辨；箭头点击区高度随行 stretch、宽度桌面 28px / compact 36px，主按钮/菜单按钮沿用现有结构。搜索框占位文案为“搜索主机、项目、工作区、分支或会话”。
  9. 兼容与稳定性：主机离线时缓存快照（若有）仍正常渲染，归档/打开失败经漏斗 toast 不白屏；会话新增/删除/状态变化只替换对应行对象，不改 `expandedWorkspaceSessions`，其他工作区视图保持引用相等；偏好重挂载后从 settings values 恢复展开；现有 REQ-01..06 的树模型、偏好重放、归档警告、移除与脱敏行为不回归。
- 验证级别：`auto`
- 自动化验证：
  - `tests/session-model.test.mjs` :: `session-model: encoded group round-trips every list field and rejects malformed titles`
  - `tests/session-model.test.mjs` :: `session-model: closed and idle render as neutral idle, never error or done`
  - `tests/session-model.test.mjs` :: `session-model: needs-attention first, running second, the rest by recent activity`
  - `tests/session-model.test.mjs` :: `session-model: blank titles fall back to 未命名会话 and relative times bucket deterministically`
  - `tests/session-model.test.mjs` :: `session-model: summary counts running sessions and omits the running part at zero`
  - `tests/session-model.test.mjs` :: `session-model: idle cap shows recent five top-level rows and exempts attention, running, error and initializing`
  - `tests/session-model.test.mjs` :: `session-model: active descendants exempt an otherwise idle top-level parent from the cap`
  - `tests/session-model.test.mjs` :: `session-model: same-host same-workspace children nest with visual depth capped at two`
  - `tests/session-model.test.mjs` :: `session-model: invisible, archived, other-workspace and cross-host parents promote the child`
  - `tests/session-model.test.mjs` :: `session-model: parent cycles break deterministically without losing a row`
  - `tests/session-model.test.mjs` :: `session-model: background sessions are hidden by default and search hits titles only`
  - `tests/session-model.test.mjs` :: `session-model: unchanged workspaces keep view identity when one session changes`
  - `tests/session-model.test.mjs` :: `session-model: archive warning names interruption only for live work`
  - `tests/session-model.test.mjs` :: `session-model: archive impact counts every descendant the host cascades, including background helpers`
  - `tests/session-model.test.mjs` :: `session-model: archive impact excludes cross-host, other-workspace, open-tab and detached children`
  - `tests/session-model.test.mjs` :: `session-model: archive error classification separates known failures from unknown outcomes`
  - `tests/session-model.test.mjs` :: `session-model: preferences default, toggle and legacy-document parsing keep expansion keys`
  - `tests/session-model.test.mjs` :: `session-model: expanded workspace keys are pruned only for ready hosts and keep recent-use order`
  - `tests/ui-structure/settings-screen.test.ts` :: `ui-structure: settings shows the background sessions switch off by default and saves it (REQ-07)`
  - `tests/ui-structure/host-tree-view.test.ts` :: `ui-structure: REQ-07 workspace arrow toggles only sessions and session rows render tokens with closed as idle`
  - `tests/browser/ui.test.mjs` :: `R47: 桌面完整点击流——箭头只展开、点行仍打开、跨主机跳转、复制 ID、菜单范围与归档二次确认`
  - `tests/browser/ui.test.mjs` :: `R47: 390 宽度标题不被挤没、点击区不小于现有行、展开跳转与归档仍可点`
  - `tests/browser/ui.test.mjs` :: `R47: 显示更多只限制空闲顶层会话，需处理/运行中/出错始终可见`
  - `tests/browser/ui.test.mjs` :: `R47: 子会话缩进最多两级，跨主机子会话标注来自父主机并留在自己的主机`
  - `tests/browser/ui.test.mjs` :: `R47: 搜索命中会话标题自动展开所属工作区，清空恢复原折叠且不写偏好`
  - `tests/browser/ui.test.mjs` :: `R47: 设置页显示后台会话开关默认关闭并持久化，开启后展示后台会话`
  - `tests/browser/ui.test.mjs` :: `R47: 归档失败保留菜单且不自动重发，结果未知时只发一次并明确提示`
  - `tests/browser/ui.test.mjs` :: `R47: 主机离线列出缓存会话，跳转/归档失败可读不白屏`
  - `tests/browser/ui.test.mjs` :: `R47: 按主机、按状态、置顶区三处会话行为与令牌一致`
  - `tests/browser/ui.test.mjs` :: `R47: 会话增删不改变展开状态，重新挂载后从偏好恢复展开`
  - `tests/browser/ui.test.mjs` :: `R47: 真实浏览器性能——4 主机 200 工作区 1000 会话渲染与单会话重渲染范围`
  - `tests/browser/ui.test.mjs` :: `R47: 会话图标与标题均在所属工作区右侧并逐级右移，三种视图无会话占位同宽且可点`
  - `tests/browser/ui.test.mjs` :: `R47: 归档父会话确认框写明一并归档与运行中子会话数，含隐藏后台并披露跨主机`
  - `tests/browser/ui.test.mjs` :: `R47: 展开键随已就绪主机的保存清理，离线与未就绪主机的键保留`

## 非目标与显式取舍

- 只使用公开插件 API，不依赖 Paseo 内部状态、React Fiber 或 DOM 结构（客户端跨 RN/Web）。
- 移除项目不动磁盘文件，只删 Paseo 项目记录并归档工作区。
- 不依赖低层 DaemonClient 的 inspectWorkspaceArchive（公开 PaseoWorkspaceApi 未暴露）；归档警告取自公开 archive() 响应。
- 传输中断按未知结果保守停手（G3-03），牺牲自动重试便利换取不重复发送可能已生效的不可逆移除。

## 需求变更记录

- `2026-12-23`（派单 153 / R47 主控复核返工，基线已变基到 `origin/dev` `d079a6b`，沿用独立工作树 `.work/r47`、分支 `feat/workspace-sessions`；不合入 dev、不发版、不改版本号、不打 tag）：**按主控截图/代码复核修六项并重证**。① 几何反了：原会话 icon/title x=58/82、工作区=74/98；改为从工作区真实布局共用常量推导 `paddingLeft = 10 + arrowSlot(桌面28/compact36) + levelStep*(1+可视化depth)`，`levelStep=fs(11)+4+2`（Pin 图标+前导间距+2px，默认18），图标盒/间距同令牌；实测带/无箭头工作区图标与标题对齐，非置顶会话 icon/title 均比工作区右18px，置顶 Pin 前缀标题仍右2px，子/孙再各右移18px，第四代起封顶；桌面与390长标题仍可读。② 无可见会话不画箭头但主按钮保留同宽左内边距占位，占位真实点击打开工作区，项目/置顶/状态三视图一致。③ 只读核实0.22.3真实server/Web：`AgentManager.cascadeArchiveChildren` 仅父所在主机本地 active registry，同主机同工作区后代递归归档，同主机跨工作区或 `paseo.open-agent-tab.*="true"` 被 detach 不归档，`detached:true`/已 detach 无父标签不参与，跨主机在别的主机 registry 未计入且不保证；Web `resolveArchiveSubagentDialog` 仅 provider 单个 subagent 提示。新增 `computeSessionArchiveImpact`（编码补 `openAgentTab`），从完整未过滤快照（含折叠/隐藏/后台）计数，确认框固定显示“将一并归档 N 个子会话，其中 M 个正在运行。”（M 为其中 `status==="running"`），跨主机已知子树与同主机将被分离的子树分别如实披露且不计入 N；父或子有运行工作时按钮“确认归档并中断”。④ 搜索占位改为“搜索主机、项目、工作区、分支或会话”。⑤ `pruneCollapsedKeys` 复用既有就绪主机/确定失效上限机制清理陈旧 `expandedWorkspaceSessions`：另用同一工作区源的 unfiltered 清单，仅在线且本次在线已收到该主机非空清单的主机可裁剪；离线、未就绪、空初始主机全部保留，搜索/后台隐藏不影响清单；已移除/不可归属键沿用200上限按最旧淘汰，重新展开移到末尾。⑥ 浏览器夹具 `Icon` 改为真实尺寸可辨认SVG占位（含状态/箭头/Pin/菜单等）、`ActivityIndicator` 可见圆环、`ProjectIcon` 首字母徽记。先红后绿证据在 `fix-153/`：旧生产码上新几何/390/确认框/展开键/搜索六条真实浏览器用例6红（`red-r2-browser.log`）、纯模型新导出缺失1文件红（`red-r2-session-model.log`）；实现后最终完整 `npm test` exit0：主单测768/768（原765+3）、ui-structure 34/34、真实浏览器26/26（R47共14条）；第二轮 `typecheck` 通过；本机0.22.3宿主 `build:check` PASS（`r2-dev-build-check-0223.log`，clientBytes=144484）；最终性能挂载约1.14s、单会话更新约94ms且只重渲染该会话行/菜单触发器/所属工作区行各1、useAgents=1、折叠1000→995残留0。最终截图在 `artifacts/self-check-133/fix-153/evidence-r2/`（含桌面、嵌套、390、含子会话数确认框、三视图对齐/键清理）。
- `2026-12-23`（派单 152-A 前置分批对齐，基线 dev `4105948` / v0.10.4，仅推 dev 不发版）：`package.json` 的 `@getpaseo/protocol`（dependencies）与 `@getpaseo/client`、`@getpaseo/plugin`（devDependencies）由精确 `0.22.2` 升精确 `0.22.3`，`package-lock.json` 同步；`paseo-plugin.json` 的 `requirements.paseo` 保持 `>=0.22.2`；OVERVIEW 现时态 SDK 叙述同步为 0.22.3，宿主 COMPAT/下限语义与历史记录保留。未改业务代码/版本号/母版；本阶段只跑 typecheck/build:check(本机 0.22.3)/check-docs/check-requirements，完整套件待主控安排。
- `2026-12-23`（派单 153 / R47，基线 `4105948`，独立工作树 `.work/r47`，分支 `feat/workspace-sessions`；仅推该分支、不合入 dev、不发版、不改版本号、不打 tag）：**新增 REQ-07 工作区下一级显示会话**。新增 `client/session-model.ts`（纯函数：快照经公开 `Group.title` 编码/解码、`closed` 与 `idle` 同为空闲中性呈现、需处理/运行中优先其余按最近活动、标题兜底与相对时间、汇总、顶层空闲 5 条上限与活跃后代豁免、同主机同工作区父子森林与断环、最多 2 级视觉缩进、跨主机「来自 <主机>」、归档中断提示与错误分类）；`shared/preferences.ts` 新增 `showBackgroundSessions` 与 `expandedWorkspaceSessions`、`showBackgroundSessions`/`toggleWorkspaceSessions` 变更，折叠键剪枝保留展开键；`client/settings-screen.tsx` 新增「显示后台会话」开关；`client/host-tree-view.tsx` 全树仍只调用一次 `useAgents({groupBy})`，工作区行新增独立展开箭头与汇总，在按主机/按状态/置顶区三处共用同一 `WorkspaceRow` 呈现会话行、显示更多、嵌套与跨主机标记；会话菜单仅打开/复制会话 ID/归档，归档经公开 `usePaseo().agents.ref(ref).archive()`（真实宿主确认可解析远端主机在线 API），运行中明确提示并需二次确认，已知失败保留菜单可手动重试，结果未知不自动重发且禁用重复提交；搜索命中可见会话标题时工作区出现并自动展开（不写偏好，清空恢复原折叠）。测试：`tests/session-model.test.mjs` 15 条纯模型用例；`tests/ui-structure/settings-screen.test.ts` 三行与 REQ-07 开关保存、`tests/ui-structure/host-tree-view.test.ts` REQ-07 箭头只展开/closed 空闲/令牌；`tests/browser/ui.test.mjs` 11 条 R47 真实无头浏览器用例（桌面/390/显示更多/嵌套跨主机/搜索/后台开关/归档失败未知/离线重连/三视图/增删重挂载/1000 会话性能）。先红后绿：旧代码红基线 `fix-153/red-session-model.log`（模块缺失）、`red-ui-structure.log`（8 红）、`red-browser-r47.log`（11/11 红）；实现后定向纯模型 15/15、ui-structure 34/34、浏览器整文件 23/23（含 R47 11/11）。测试替身同步：`scripts/ui-structure/{harness-state.ts,client-mock.tsx}` 支持会话归档注入，`tests/browser/{host.jsx,fixture.jsx}` 忠实化 `useWorkspace/useProject/useAgent` 的选择器重渲染语义并新增 `useAgent`、会话归档、`useAgentsCalls` 与仅测试 `renderLog`。证据见 `artifacts/self-check-133/fix-153/`。
- `2026-12-23`（派单 146-N 返工，基线 dev `16d301a`，仅推 dev 不发版、不改版本号、不打 tag；仅改测试基础设施 `tests/project-remover-ws.test.mjs`，生产代码零改动）：**计时用例真实 I/O 等待稳定性**——旧 `driveUntil`（2000 次 setImmediate 上限，实测约 12–20 ms 用完）、`waitForSocket`（5000 次上限，约 21 ms）、`driveClock`（按模拟步数推进）在机械盘繁忙时会把真实 `paseo.pid`/凭据读取误判为超时；且 `driveUntil` 失败后挂起的 FakeDaemonSocket/mock timers 让失败测试进程不退出。先确认 Node 24 `mock.timers.enable({apis:["setTimeout","Date"]})` 不接管 `performance.now()`（证据 `fix-146/probe-d146-perf-clock.log`：Date 推进 60000 ms 时 performance.now 仅 0.272 ms）。改造：`driveUntil` 保留原“先 predicate → await setImmediate → tick(0)”循环体与 true/false 返回断言，改以未 mock 的 `performance.now()` 给默认 30 秒真实时间上限；`waitForSocket` 改同口径真实 30 秒上限；`driveClock` 增加同口径真实时间保护。超时/失败路径由 `cleanupTimedOutDrive(t)` 关闭所有已记录 FakeDaemonSocket（触发 pending reader 拒绝并让生产 finally 清理）、标记迟到 socket 清理、`mock.timers.reset()` 恢复真实计时器。新增 D146-N 对抗回归：用 `fs.promises` + `syncBuiltinESMExports()` 给真实生产 `paseo.pid` 读取人为加 150 ms、用原始未 mock 的 setTimeout 延迟，旧实现红（旧算法在 `fix-146/red-d146-rws-old-driveuntil.log`：`reached=false after 16.7 ms real; paseo.pid delayed reads=1; outcome=still pending`）→ 新实现绿（`D146-N: driveUntil waits...` 157.9 ms PASS，整文件 42/42，1.5 s，自然退出）；另增失败清理回归（真实时间上限 80 ms 命中后返回 false，挂起 promise 因 socket 关闭而 settle，不残留句柄）。证据见 `artifacts/self-check-133/fix-146/`。
- `2026-12-23`（派单 144，基线 dev `ecaa797`，仅推 dev 不发版、不改版本号、不打 tag）：**RWS-Z2-01/02 根治＋接入共享私有文本脱敏**——新增 `shared/private-text-redaction.ts`（sync-gates 母版同步）；`shared/ui-error.ts` 删除本仓引号/无引号路径扫描器与 URL/令牌/键值正则，只保留 fs 码中文映射、`stripTransportWrapping`、`操作失败：` 中文前缀、空白压缩、传输包装剥离、300 上限与历史占位 `[路径已隐藏]`/`[redacted]`，路径/凭据/截断委托共享 `redactPrivateText`；母版模板同步重写 `server/local-daemon-connection.ts` 的 `redactAndCapLog`（委托共享 mode home、`<REDACTED>`、邮箱打码、严格限长）。修复撇号/空格/括号路径残片与单双引号/JSON 键值/`PGPASSWORD=…` 前缀键名凭据明文。同步 237 条统一向量夹具：普通向量走真实 `formatUiError`（fs 映射向量断言精确中文、`[redacted]` 占位归一比对），带 `options` 的共享可选模式向量按显式选项直测共享函数；长前缀改中性重复词以真实跨过截断边界。新增 `tests/redaction-regression.test.mjs`（显示出口 + `redactAndCapLog`）与真实无头浏览器 D144-N 归档警告像素/零泄漏回归。先红后绿：旧 `formatUiError` 用例红（输出原样残留 `Files (x86)`、`O'Brien` 片段与 `PGPASSWORD=syntheticPGPASS123`）、浏览器 11/12 仅 D144-N 红 → 修后定向单测 488/488、真实浏览器 12/12 全绿。证据见 `artifacts/self-check-133/fix-144/`。
- `2026-12-22`（派单 139 补充，基线 dev `b7fba3d`，仅推 dev 不发版）：**三仓统一路径脱敏验收样例**——20 条合成样例入仓 `tests/path-redaction-vectors.json` 夹具（运行时不引用仓外文件），`tests/path-redaction-vectors.test.mjs` 逐条断言 mustNotContain/mustContain/幂等 + 自适应长前缀跨越 300 字符截断边界（先脱敏后截断、零残片）。`shared/ui-error.ts` 按规则把全角标点 ，。；：！？、 纳入无引号路径起点字符类与续段分隔符（硬边界），路径后指引正文「，请检查权限后重试」保留（不写样例特判）。先红后绿：win-cjk-guidance base 1 红（39/40）→ 修后样例 40/40、漏斗/wiring 单测全绿。REQ-06 验收 1 补全角硬边界口径并补绑 3 条。证据见 `fix-139/rws-vectors-*.log`。
- `2026-12-22`（派单 139 扩展，基线 dev `4687de8` / v0.10.4，仅推 dev 不发版、不改版本号、不打 tag）：**错误/告警显示统一漏斗（新增 REQ-06）**——新建 `shared/ui-error.ts` 的 `formatUiError`（与 MFO 同语义：fs 错误码中文、引号/无引号跨空格绝对路径脱敏、凭据脱敏、`操作失败：` 中文前缀、先脱敏后限长 300、幂等、传输包装剥离；本仓独立实现不跨仓 import）。接线 host-tree-view.tsx 全部 toast 与内联错误（4 处 catch toast、移除 toast+errorMessage、归档警告 warning.message 渲染）与 settings-screen error prop；`formatProjectRemovalError`/`cleanRemovalErrorText`/`removalErrorCodeOf` 等依赖原始文本的判断保持先判断、仅在显示时脱敏。新增 wiring 锁（tests/ui-error-wiring.test.mjs，未来绕过漏斗即红）+ 漏斗单测 5 条 + 真实浏览器桌面/390 宽 2 条（零路径像素断言）。先红后绿：wiring 4 红 + 浏览器 3 红（I2 英文警告契约更新 + R139 两路径泄漏）→ 修后 wiring/单测 9/9、浏览器 11/11（I5 首败为同机负载时序抖动，隔离复跑全绿，首败日志保留）。REQ-04/REQ-05 验收补显示漏斗口径。证据见 `fix-139/rws-*.log`。
- `2026-12-22`（派单 137-D，基线 dev `cc23eda` / v0.10.4，仅推 dev 不发版、不改版本号、不打 tag）：① **RWS-R46-01 必修根治**——`client/preference-sync.ts` 被拒保存重放由 `batch.reduce(...)` 改为 `[...batch, ...unsaved].reduce(applyPreferenceChange, latest.values)`，根治「A 在途被外部写者拒绝 + 往返内用户提交 B」时 B 从显示与存储永久静默丢失且零冲突提示的缺陷；先红后绿：旧代码单测 4 红（`srv_b` 双丢、撤销被吞、第三轮变更丢失、搁浅补存同根因）+ 真实无头浏览器 1 红（设置页并发直写后 `collapsedHosts` 为 `[]`），修后单测 27/27、浏览器 9/9 全绿，`srv_x`/`srv_a`/`srv_b` 全保、零假零冲突、toggle 语义与「恰应用一次」均锁定。② **RWS-R46-02 前向兼容文档化 + 契约锁**——用户契约不变（移除不动磁盘 + 自动停代理），在 `server/project-remover.ts` 本机与隧道内 hello 两处注释、本文件 REQ-03 验收 5 与 `OVERVIEW.md` 显式文档化对宿主 `0.22.2` `COMPAT(workspaceArchiveWarnings)`（2027-06-15 到期观察点）的依赖，并写明 COMPAT 移除前必须补「显式声明能力 + warnings/force 两步确认」的路线；新增 2 条 hello 帧契约锁单测（本机 + 路由内层均显式省略 `workspace_archive_warnings`）。该项为文档化与契约锁定，非行为缺陷，新增锁定测试在旧代码即绿（契约本就成立），红基线仅适用于 RWS-R46-01。③ **C1 底线抬升**——`paseo-plugin.json` `requirements.paseo` `>=0.22.0` → `>=0.22.2`（手改，`sync-gates --apply` 不写清单），OVERVIEW 现时态底线同步。④ **母版对齐**——`sync-gates --apply` 同步 5 个门禁脚本 + release/release-selftest + 共享 `server/local-daemon-connection.ts`（137-M 的 S9 主目录脱敏与 JSON 引号键脱敏升级）+ `package.json paseoGates.sanitizers`。REQ-02 新增验收 3 并补绑 6 条测试，REQ-03 新增验收 5 并补绑 2 条契约锁。先红后绿证据见 `artifacts/self-check-133/fix-137d/`（不入 Git）。
- `2026-12-21`（派单 120-C，基线 dev `c711174a` / v0.10.3，仅推 dev 不发版）：① G3-RWS-01 先修 `tests/browser/host.jsx` 的 `useOnLayout` 对齐真实 `0.22.2` 单例 `ResizeObserver` 并跑出 `opacity: 0` 红基线，再根治 `AnchorMenu` 移除清零 `measuredHeight` 的被动 `useEffect`（首次测高后保持可见，位置/尺寸平滑更新），`I2`/`I3` 同步校验 `opacity === 1`。② G3-RWS-02 SDK 三包（`@getpaseo/protocol`/`@getpaseo/client`/`@getpaseo/plugin`）精确升至 `0.22.2` 并同步 lockfile（`requirements.paseo` 保持 `>=0.22.0`）。③ G3-RWS-03 `createServerIdResolver` 与 `executeProjectRemoval` 的 `defaultSleep` 接入 `AbortSignal`，取消/卸载立即 `clearTimeout`。④ G3-RWS-04 `openSocket` 在 `openDaemonSocket(target)` 前先校验剩余预算，耗尽即快失败。⑤ G3-RWS-05 精简 `client/tree-model.ts` 过时 `0.22.0 SDK` 注释。⑥ G1-MASTER-04 同步母版彻底清理 `server/project-remover.ts` 与测试中的旧 `local-credential`/`parseLocalCredential`/`sockPath` 引用。先红后绿证据见 `artifacts/self-check-0222/fix-120-c/`（不入 Git）。
- `2026-12-21`（派单 102-B）：RWS-F1 根治移除链路多阶段串行预算总和可超宿主 30s invoke 帽的残留缺口（101-F3 终审立项，非上轮引入）——`removeProjectOnHost` 入口建立整次调用单一绝对截止时间（默认 `DEFAULT_OVERALL_BUDGET_MS` 27s，严格 < 30s；显式 `timeoutMs` 保持自定义测试行为并兼作总预算），每一个异步等待阶段（connect、stale 回退 connect、握手、路由打开、隧道内握手、移除响应）收敛为 `min(阶段预算, 剩余时间)`，剩余 ≤0 时按阶段归属抛结构化错误（发送前 RWS_LOCAL_DAEMON_UNAVAILABLE / RWS_ROUTE_UNAVAILABLE 可换路，发送后 RWS_RESPONSE_TIMEOUT 不重发）。新增 4 项最坏时序对抗回归（慢连接+慢握手+静默移除、慢路由链、发送前预算耗尽归属、27s 常量契约；先红后绿：旧代码 31.8s/33.2s/2.0s 超预算红 → 修后 27s/1s 内结构化返回绿）。REQ-03 新增验收 4、REQ-04 验收 3 增补总 deadline 口径并补绑 4 条新测试。对应提交：dispatch 102-B dev 修复（仅推 dev 不发版）。
- `2026-12-20`（派单 100-D）：RWS-1/2/3/4 移除链路根治——超时预算收紧到宿主 30s invoke 帽内（`DEFAULT_TIMEOUT_MS` 15s→5s、`DEFAULT_REMOVE_TIMEOUT_MS` 45s→22s，和 ≤28s）使结构化 RWS_RESPONSE_TIMEOUT 先于宿主裸超时；客户端裸 `Plugin RPC timed out` 兜底映射 REQ-04 中文安全指引且不换路重发；路由等待改单一绝对 deadline（无关帧不重置预算）；本机/路由发送前 socket 同步抛错包码 RWS_LOCAL_DAEMON_UNAVAILABLE、`requestSent` 后置使发送失败正常故障转移；OVERVIEW 连接主路径纠偏 0.22.1（owner IPC 主路径、legacy listen 回退）。底线 `>=0.21.5`→`>=0.22.0`；同步母版门禁 G1-11/G1-12/G1-14。REQ-03/REQ-04 增补最坏时序对抗绑定（先红后绿：红基线 5 项→全绿）；A2-RWS-3 常量契约测试随新预算同步更新（契约变更，非削弱断言）。对应提交：dispatch 100-D dev 修复。
- `2026-12-20`（派单 82-A）：L2 根治——AnchorMenu 增加有界最大高度 `max(120, windowHeight-2*margin)` 与内容区 ScrollView（flexGrow:0/flexShrink:1），重命名/归档/移除确认的按钮行移入 flexShrink:0 固定 footer 槽，永不被裁出窗口；anchor-position 定位高度同步 clamp，超高估计不再退化顶部 clamp。新增真实无头浏览器 DOM 渲染 + 真实点击 E2E（tests/browser，仅 devDependencies 引入 playwright-core + react-dom，系统 Edge 无头回退）：REQ-01 补齐侧边栏全交互与偏好合并保存绑定（验收场景 3），REQ-05 补齐矮窗大字号多警告 L2 回归与定位退化分支绑定（验收场景 3）；verify:ui 串入 npm test。对应提交：dispatch 82-A dev 修复（L2 + G8）。
- `2026-12-20`：派单 76-C（四机升级 Paseo 0.22.1 后 SDK 对齐，仅推 dev 不发版）：`@getpaseo/protocol` 运行时依赖与 `@getpaseo/plugin` / `@getpaseo/client` devDependency 三包 0.22.0 → 0.22.1，lock 同步（未引入 zod-aot；protocol 0.22.1 的 zod-aot 仅为其上游 devDependency，`ws-outbound.aot.d.ts` 已不含 zod-aot 导入）；`@getpaseo/protocol/messages` 规范导入路径保持不变；OVERVIEW 头部 SDK 基线同步 0.22.1，Unreleased 追加 76-C 条目；REQ-05 现时态口径加注 0.22.1 复核（历史版本条目原文保留）。真实 0.22.1 宿主只读核验：21/21 锚点 PASS；SDK client/contracts.d.ts 与 server/lifecycle.d.ts 与 0.22.0 字节级一致；归档警告类型导出与 archive(options) 契约在位。运行时零改动，测试绑定不变。
- `2026-12-20`：首次建立需求档案（依据 requirements-spec.md 与 AGENTS.md 新增约束）。新增 REQ-04（G3-03 未知结果不重发，客户端传输断开不再故障转移/重试）；REQ-03 修订为仅连接前失败故障转移、重试仅由 connecting 主机驱动；REQ-01/02/05 为历史需求忠实还原（待用户核对）；G3-07 同步 tree-model 注释至 0.22.0 SDK 事实并移除冗余 cast。对应提交：dispatch 51-C dev 修复（G3-03/07）。
