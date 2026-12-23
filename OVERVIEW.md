# remote-workspaces-sidebar（Workspace Host Tree）

Paseo 侧边栏插件：把多台主机上的项目与工作区汇总到一个侧边栏视图里，按主机或按状态分组展示，并提供搜索、排序、置顶、重命名、归档与项目移除等快捷操作。

- 插件 ID：`remote-workspaces-sidebar`；显示名：**Workspace Host Tree**；侧边栏入口：**主机与项目**。
- 最低 Paseo 版本：`>=0.22.2`（舰队统一底线，派单 137-D 抬升；运行底线保持 `>=0.22.2`，无新接口依赖）；SDK：`@getpaseo/plugin` / `@getpaseo/client` / `@getpaseo/protocol` `0.22.3`（派单 152-A 精确对齐，0.22.3 与 0.22.2 的 plugin/client/protocol/relay 包除各自 package.json 外逐字节相同）。
- 只使用公开插件 API（`addSidebarView`、`addSettingsScreen`、`defineRpc`、`useHosts` / `useWorkspaces` / `useProjects` / `useAgents`、`getPaseoClient(serverId).projects.list()` 等），不依赖 Paseo 内部状态、React Fiber 或 DOM 结构。

## 功能

| 区域 | 能力 |
| --- | --- |
| 视图切换 | 「按主机」（主机 → 项目 → 工作区）与「按状态」（运行中 / 待确认 / 已完成等）两种分组；搜索时自动展开所有分组 |
| 顶部置顶区 | 固定在列表最上方展示已置顶的工作区，并汇总活跃数量与状态 |
| 搜索与排序 | 跨主机搜索主机名、项目名、工作区名、分支名与会话标题；会话标题命中时所属工作区出现并自动展开（不写偏好，清空搜索恢复原折叠）；按最近 / 名称排序并可切换方向；「运行优先」把非完成状态排在前面 |
| 工作区行 | 左侧宿主原生状态图标（Clock/警告环/红叉/旋转环等，不再合成有效状态）、标题（所有工作区标题一律加粗 fontWeight600，选中/未选中/运行/未读/无会话均同）、宿主自定义标签；右侧为与所有分组标题同款的 `CountBadge`「活跃数/总数」（分子仅官方活跃桶需处理/出错/运行中/等待中；`有新结果`、空闲不填分子；分子0只显灰色总数；无可见会话不显示），分子颜色取最紧急官方活跃桶；第二行只保留主机/项目/分支/增删行数等上下文，无信息不渲染第二行；宿主自定义状态标签保留。有可列会话时显示展开箭头，无可列会话不画箭头但保留同宽、可点击打开工作区的占位；默认折叠，偏好持久化；点行仍打开工作区，点箭头只展开/折叠；顶层会话图标与工作区图标同列、标题对齐第二行，子级每级缩进并由深度2封顶。无障碍读作「打开工作区 X，状态/自定义标签，N 个活跃，共 M 个会话[，另有 K 个空闲未列出]」。长按或点击「···」打开贴边菜单：置顶/取消置顶、重命名、复制路径、复制分支名、归档。粗指针触屏控件热区≥44px |
| 工作区下的会话 | 状态只取官方 `deriveAgentStateBucket` 的六类：需处理 `needs_input`、出错 `failed`、运行中 `running`、等待中 `waiting`、有新结果 `attention`（低调品牌绿7px圆点）、空闲 `done`（muted空心Circle）。看过的错误和普通 initializing 按官方算空闲；不再有任何父/子状态推导。正常展开只列非 done 行（搜索标题命中的 done 行例外显示）；空闲父有可列子时子提升顶层；完成未读被查看变 done 随即移出。排序按官方桶优先级 需处理>出错>运行中>等待中>有新结果>空闲，同桶按最近活动再按 host-qualified key。仅 attention 顶层根超过5个才用「显示更多」，其他活跃行与搜索命中 done 行豁免；旧空闲名额逻辑删除。计数分母含隐藏 done，全 done 无箭头无空行偏好保留，重新活跃按偏好展开，焦点行消失回收到工作区。「显示更多」文字、跨主机「来自 …」副行、全局空状态跟随同一 canonical 会话文字边界。后台会话默认隐藏；同主机同工作区父子仅用于缩进挂载（视觉最多2级）与归档范围；父不可见/已归档/别的工作区时顶层；跨主机子会话留自己工作区并标来源。会话菜单：打开、复制会话 ID、归档（二次确认；运行中提示中断；结果未知不自动重发） |
| 项目菜单 | 复制项目根路径、移除项目（见下文） |
| 设置页 | 「主机与项目侧边栏」：是否显示后台工作区、是否显示后台会话、文字大小（小 / 标准 / 大 / 特大 / 超大，仅保存在本设备） |

**唯一官方状态源（R160追加四；r9-fix主控复核）**：会话状态直接调用公开 `@getpaseo/protocol/agent-state-bucket#deriveAgentStateBucket`；通过公开 `getPaseoClient(serverId).agents.list({includeBackground:true,filter:{includeArchived:false,includeBackground:true},subscribe:{}})` 对每台在线主机（本机与中继其他主机同一 runtime store/API）订阅完整 `PaseoAgent`，翻完所有 cursor 页并接收 `agent_update` upsert/remove 增量；按 `hostId+agentId` 由 `OfficialAgentStateDirectory` 保存。期望在线集合与实际连接分开：首次 list、后续页或订阅 error 使当前连接失效时，只要主机仍期望在线，目录类自动按 1/2/5/10/30 秒梯级（此后每30秒）仅排一个计时器重建，完整成功清零；离线/卸载取消计时并释放，重连新建 generation 使旧连接迟到回调完全失效；无轮询、无逐会话 refresh。连接有效时完整快照始终权威（轻量更新较新也不闪空闲）；失效时最后已知完整快照仅在不旧于精简 updatedAt 时继续用，精简严格更新则由同一官方函数按精简字段重算。翻页结果不得覆盖连接建立后收到的实时更新（含同 updatedAt 不同 waitingOn 或实时 remove）；只有重建并翻完全部页后才清掉该主机已不存在的旧快照，中途失败保留；snapshot 缺 entries 直接忽略，不回落旧首屏。工作区图标、底色、按状态分组、运行优先排序一律使用宿主原生 `indicator`（标题字重固定600，不再随状态变500/400），撤销 R8 的父子推导 waiting 与工作区有效状态合成。归档运行中断仍只按原始 `status==="running"`。

后台工作区默认隐藏，但只要其下存在未归档的活跃会话仍会强制显示。后台会话（`background: true` 的助手会话）默认隐藏，可在设置页开启；它不改变后台工作区的可见性规则。隐藏的后台子会话仍参与全局父子状态推导（其活动父会话可显示等待中），但自身不计入工作区可见会话总数与活跃分子；打开开关后计入。偏好（视图模式、排序、折叠状态、工作区会话展开状态、是否显示后台会话、文字大小）通过 `defineSettings` 以 `device` 作用域保存。

## 架构

```
index.client.tsx                注册侧边栏、设置页、移除执行器；解析本机 serverId
client/host-tree-view.tsx       侧边栏视图与贴边菜单（React Native 跨端组件）
client/anchor-menu.tsx          基于锚点矩形定位的弹出菜单（有界高度 + 内容滚动 + 固定底部操作行）
client/anchor-position.ts       菜单定位计算（高度按视口 clamp，顶部永不挤出屏外）
client/tree-model.ts            分组、搜索、原生 indicator 严重度/运行优先排序、CountBadge 官方活跃桶配色、SessionSummary 求和聚合（项目/主机/状态 header）、自定义标签过滤（纯函数）
client/session-model.ts         轻量会话投影编解码、官方桶装饰/状态标签/排序/相对时间、SessionSummary 与组间 merge、只列非done/搜索例外/attention 五条、父子森林与断环、归档提示与错误分类（纯函数）
client/text-scale.ts            文字缩放上下文
client/settings-screen.tsx      设置页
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

「移除项目不动磁盘文件」这一用户契约，当前由宿主 `0.22.2` 的 `COMPAT(workspaceArchiveWarnings)` legacy 分支承载：本插件本机与隧道内的 `hello` 都**显式省略** `workspace_archive_warnings`（`capabilities: {}`），宿主 `handleProjectRemoveRequest` 据此判定客户端不支持归档警告，转走 `removeProjectLegacy`——不做归档安全检查、也不删除 worktree 的 backing 目录，恰好等于「只删项目记录 + 归档工作区 + 不动磁盘 + 自动停代理」。宿主 `session.js` 原文标注：`COMPAT(workspaceArchiveWarnings): added in v0.22.0, remove after 2027-06-15 once client floor >= v0.22.0. Clients without workspace_archive_warnings keep the legacy flow`。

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

测试使用 Node 24 原生 type stripping 直接导入 `.ts` 文件，因此被测模块不使用 `enum` 与构造函数参数属性。发布流程见 [RELEASING.md](./RELEASING.md)。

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

## 版本说明

### v0.11.0（2026-12-23）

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

- 【历史，已被本批 R160 追加四取代，状态推导与工作区有效状态不再生效；仅保留审计】- 派单 160 / R47 R8（`feat/session-status-rollup`，自 dev `afe62bf` 新建，仅推功能分支，不合 dev、不发版、不升级主机）：**会话“等待中”推导 + 工作区有效状态 + 右侧“活跃数/总数”计数（桌面、移动同一套）**。
  - **唯一有效状态**：`client/session-model.ts#rollupSessionStatuses(rows)` 对全量 `useAgents` 快照一次线性迭代：按 `sessionKey(hostId,id)` 建全局父子索引（跨主机/跨工作区/多层/隐藏后台行都计入，同裸 ID 不同主机不串），Kahn 叶子剥离自底向上，剩余有向环作为整体收敛；自身基础非需处理/出错/运行中且任一后代有效 kind ∈ {需处理,运行中,等待中,启动中} → `waiting`；错误/有新结果/空闲/已归档后代不驱动；父自身需处理/出错/运行中不覆盖；6000 层链不爆栈，环/自环不死循环。仅被覆盖的行生成冻结副本带 `rollupKind`（WeakMap 缓存，未变行保持身份），`sessionStatusKind` 返回该唯一结果；`sessionStatusLabel`、`sessionIsIdleLimited`、`buildSessionTree` 排序/豁免、摘要计数、UI `SessionRow` 全部消费它；归档 `computeSessionArchiveImpact/sessionArchiveSummary` 仍只数原始 `running`。`buildSessionIndex` 在任何分组前对全量 rows 做一次 rollup。
  - **工作区有效状态**：`tree-model.ts#resolveWorkspaceEffectiveIndicator(native, hasWaitingSession)`：仅原生 `done`/`attention` 且本工作区有有效 waiting 可见会话时→`waiting`；原生 `needs_input`/`failed`/`running`/`waiting` 原样。根组件从 `sessionViews.visibleRows`（全量可见行，不被搜索命中收窄）算等待工作区集合并传 `hasDerivedWaiting` 给三视图共用的 `WorkspaceRow`；左侧 `StatusGlyph(indicatorVisual(effective))`、行底色/标题字重、按状态分组（`workspaceGroupKeys(ws,effective)`/`encodeProjectGroupMeta(ws,effective)`）、项目/主机/置顶计数与 `runningFirst` 排序（`compareWorkspaceSnapshots(..., resolver)`）共用。原生 done 置顶工作区 + 跨主机运行子会话的父空闲时，工作区 Clock 青色/等待 tint、`2/4`，置顶头/项目/h1 `2/2` 青色与 h2 `1/1` 蓝色一致；原生 attention 非置顶工作区在按状态视图归入「等待中」、不出现「待查看」。
  - **右侧活跃/总数**：`SessionSummary={total,running,active,leadKind}`；`active` 只数有效 kind 需处理/出错/运行中/等待中/启动中，`running` 只数有效 running，`leadKind` 取最紧急；`formatSessionSummary` 与第二行 `N 个会话 · M 运行中` 退役。`WorkspaceRow` 行尾渲染主机行同款 `CountBadge`（`flexShrink:0`，右内边距与主机头一致 8px）：active>0 显示彩色 `active/total`（分子 600、分母 muted），active=0 只显单个灰色总数，无可见会话不渲染；分子颜色 `sessionCountColor(leadKind, colors)` 映射现有 `indicatorColor`：needs_attention→needs_input 警告色、error→failed 危险色、running→运行蓝（浅 #2563EB/深 #60A5FA）、waiting→等待青（浅 #0E7490/深 #22D3EE）、initializing→indicatorColor("done") muted；new_result/idle 不计入。隐藏后台会话不计分子分母（开关开启后计入）；搜索按现有命中口径——仅标题命中只数命中行（空闲命中只显灰色 `1`），工作区自身命中数全部可见行。第二行只留主机/项目/分支/diff 与 done 宿主自定义标签，无信息不留空白。`resolveWorkspaceStatusDisplay` 只保留与原生默认名称不同的 `indicatorLabel`（active 右侧徽标、done 原 meta 位），默认名/相同名/旧 done fallback 不再显示；`showStatusFallback`/`hideRedundantBadge` 旧行为退役。无障碍有会话读 `打开工作区 X，有效状态，N 个活跃，共 M 个会话`，无会话读标题与状态。
  - **响应式/主题/触屏**：计数徽标固定不缩，长标题 `flex:1/minWidth:72` 单行 ellipsis 不遮数字；工作区计数右缘与主机行计数右缘在 1280/300/390 × 浅/深共 6 组真实 Chromium 中差 ≤0.5px；RN 主机或 `(pointer: coarse)` 下工作区/会话主按钮、箭头、工作区/会话菜单触发器实际热区 ≥44px，细指针保持原 28/36px。测试替身 `tests/browser/host.jsx` 支持主题/深色框架，`TextInput` 默认透明无浏览器原生框以忠实呈现深色截图（不影响显式样式）。
  - **先红后绿**：`red-r8-status-rollup.log`（旧码缺新导出）、`red-r8-session-model.log`（22 条 3 红：摘要形状）、`red-r8-tree-model.log`（25 条 2 红：旧默认标签）、`red-r8-ui-structure.log`（4 红：旧等待徽标/旧摘要/旧 done fallback；失败断言跳过卸载致 interval 残留，完整用例结果已记录后终止）、`red-r8-browser.log`（34 条 20 过 14 红：旧等待徽标、旧摘要 8 条、新 R160 4 条）；`red-r8-evidence/` 保留。开发期 `r8-dev-typecheck-1.log` 发现摘要无 `waiting` 字段，改按有效 kind 判定可见行后 `r8-dev-typecheck-2.log` exit0；`r8-dev-status-rollup-1.log` 9/9，session-model+tree-model 47/47，`r8-dev-ui-structure-1.log` 34/34；`r8-dev-browser-r160-1.log` 2 过 2 败为新测试自身漏 await/自设宽度阈值，无产品改动，`-2` 4/4；`r8-dev-browser-full-1.log` 34/34。`r8-dev-browser-touch-1.log` 验证去掉 `isMobile` 仅 `hasTouch` 仍 coarse 且截图正常 390px。测试文件 `tests/status-rollup.test.mjs` 新增 9 条纯模型用例，更新 `tests/session-model.test.mjs`（摘要形状/退役 formatSessionSummary）、`tests/tree-model.test.mjs`（resolve 新契约）、`tests/ui-structure/host-tree-view.test.ts`（旧徽标/摘要/fallback）、`tests/browser/{ui.test.mjs,host.jsx,fixture.jsx}`（旧摘要→CountBadge 断言 + 4 条新 R160 真实浏览器用例）。
  - **最终门禁（末次改动后，suite-lock）**：`r8-final-npm-test-final.log` exit0 外层105,888ms 等待0s：主单测 **781/781**（4,448.73ms，旧772+9新）、ui-structure **34/34**（1,041.35ms）、真实无头浏览器 **34/34**（97,294.78ms，旧30+4新）；前一轮 `r8-final-npm-test.log` 同内容（触摸夹具投影调整前）也 781/34/34 全绿。性能：最终日志单次 mount 2,782.1ms/update181.9ms；前一轮 1,255.6ms/117.4ms；另单跑 `r8-perf-recheck-1/2.log` 2,106ms/184.7ms 与1,785.8ms/138.2ms（共享机同时有其他派单门禁，墙钟波动大，不宣称更快）；三轮 `useAgents`=1、挂载各组件渲染次数相同、单会话更新仅 sessionOpen/sessionMenu/workspaceOpen/workspaceArrow 各 1、折叠 1000→995 残留 0。纯模型微基准 1000 行全量 rollup≈0.69ms、buildSessionIndex 单会话变化≈0.69ms（单次观测）。其余门禁与证据见 `artifacts/self-check-133/fix-153/report-153-r3.md` R8 节与 `evidence-r8/`（77 PNG、2,522,296 字节）。

### v0.10.4（2026-12-21）

- 派单 120-C（G3-RWS-01..05）：锚点菜单保活（移除把 measuredHeight 清零的被动 effect，改函数式更新）与测试宿主替身忠实对齐 0.22.2 react-native-web 单例 ResizeObserver；SDK 三包精确 pin `0.22.2`；defaultSleep 支持 AbortSignal 取消，取消/卸载立即 clearTimeout；项目移除开 socket 前先做阶段预算前置校验，预算耗尽快失败不建新连接；精简过时 SDK 注释；同步清理旧凭据与 `sockPath` 死分支引用。
- 派单 125-Fix-Z101：同步共享母版脱敏门禁 `check-log-sanitize.mjs` 的 `console.*` 全覆盖（consoleRe 扩展至 log/warn/error/info/debug/dir/trace/table，并覆盖 `process.stdout/stderr.write` 全部生产日志出口）；本仓仅同步该门禁脚本，运行时代码零改动。

### v0.10.3（2026-12-20）

- 派单 102-B（RWS-F1，仅推 dev 不发版）：整次项目移除调用建立单一绝对总截止时间（默认 `DEFAULT_OVERALL_BUDGET_MS` 27s，严格 < 30s 宿主 invoke 帽），根治多阶段串行等待（本机最坏 5+5+22=32s、路由最坏 4×5+22=42s、含 stale 回退更高）叠加超过宿主帽的残留缺口：每一个异步等待阶段收敛为 `min(阶段预算, 剩余时间)`，剩余 ≤0 按阶段归属抛结构化错误（发送前 LOCAL/ROUTE 可换路、发送后 RESPONSE_TIMEOUT 不重发）；显式 `timeoutMs` 保持自定义测试行为并兼作总预算。新增 4 项最坏时序对抗回归（慢连接+慢握手+静默移除、慢路由链、发送前预算耗尽归属、27s 常量契约），先红后绿（旧代码 31.8s/33.2s/2.0s 超预算红 → 修后总预算内结构化返回绿）；REQUIREMENTS REQ-03/REQ-04 同步增补与绑定。
- 派单 100-D（RWS-1/2/3/4 + G1-14 + 底线 `>=0.22.0`，仅推 dev 不发版）：项目移除超时预算收紧到宿主 30s invoke RPC 帽以内（`DEFAULT_TIMEOUT_MS` 15s→5s、`DEFAULT_REMOVE_TIMEOUT_MS` 45s→22s，connect/handshake + remove ≤ 28s），让结构化 `RWS_RESPONSE_TIMEOUT` 先于宿主裸超时返回（RWS-1）；客户端对极端情况下仍收到的裸 `Plugin RPC timed out` 纵深兜底映射为 REQ-04 中文安全指引「移除项目响应超时，远端执行结果未知，未自动重发，请刷新核对项目状态」，且 `shouldFailoverToNextCandidate` 对其返回 false 绝不重发（RWS-1）。路由移除等待改为单一绝对 deadline，持续无关路由帧不再延展超时预算（RWS-2）。本机/路由路径握手后发送瞬间 socket 同步抛错统一包码 `RWS_LOCAL_DAEMON_UNAVAILABLE`，`requestSent` 移到发送成功之后，发送失败即确未发出、正常触发 REQ-03 故障转移（RWS-3）。OVERVIEW 现时态连接主路径纠偏为 0.22.1 实况（owner IPC 命名管道主路径、legacy listen 回退，历史 v0.9.4 原文不动）（RWS-4）。宿主底线 `>=0.21.5`→`>=0.22.0`；同步共享母版门禁 G1-11（release 强制 `--managed-install`）/G1-12（log-sanitize 覆盖 stdout/stderr）/G1-14（local-daemon-connection 严格限长）。最坏时序对抗先红后绿回归：红基线 5 项（宿主帽竞态、无关帧重置、发送瞬间断连本机/路由、裸超时映射）→ 全绿。

### v0.10.2（2026-12-20）

- 派单 82-A（L2 根治 + G8）：贴边菜单 `AnchorMenu` 增加有界最大高度 `max(120, windowHeight - 2*margin)`，内容区改为可滚动 `ScrollView`（flexGrow:0 / flexShrink:1），重命名/归档/移除确认的底部按钮行移入 flexShrink:0 固定 footer 槽——矮窗口（如 400px）+ 大字号（xxlarge）+ 多条宿主归档警告或移除失败长诊断时，「强制归档 / 确认移除」永不裁出窗外，警告文本可滚动触达；`anchor-position` 定位高度同步 clamp，超高估计不再把顶部挤出屏外。新增真实无头浏览器 DOM 渲染 + 真实点击 E2E（`tests/browser`，仅 devDependencies 引入 `playwright-core` + `react-dom`，系统 Edge 无头回退）：多主机分组/空主机保留/搜索/排序/置顶/折叠/复制路径、归档两步确认（无 force→警告→force）、400px+xxlarge+≥4 警告 L2 回归（先红后绿）、移除失败长诊断同型、偏好快速连打单在途合并保存；`verify:ui` 串入 `npm test` 并 5 连跑 0 失败。运行时依赖零改动；真实 0.22.1 宿主编译与 `--managed-install` PASS。移动抽屉手势/Android 返回键关闭为真机专属项（M4），待用户确认。
- Dispatch 65-E (C1/C2/C6): synced check-docs / check-log-sanitize gates and the precise check-requirements skip-detection; configured paseoGates.sanitizers; added the missing v0.10.1 version note below (C1 drift fix).
- 派单 76-C：SDK 对齐 Paseo `0.22.1`（`@getpaseo/protocol` 运行时依赖与 `@getpaseo/plugin` / `@getpaseo/client` devDependency 三包 `0.22.0` → `0.22.1`，lock 同步，未引入 `zod-aot`），运行时零改动；`@getpaseo/protocol/messages` 规范导入路径保持不变；清单要求保持 `>=0.21.5`。真实 `0.22.1` 宿主只读核验：21/21 锚点 PASS；protocol 0.22.1 运行时依赖仅 `semver`/`zod`，`ws-outbound.aot` 产物不再导入 `zod-aot`；SDK `client/contracts.d.ts` 与 `server/lifecycle.d.ts` 与 `0.22.0` 字节级一致；safer-archive 警告/强制归档契约复核未变。

### v0.10.1（2026-12-20）— 项目移除未知结果不重发（G3，派单 51-C）+ 门禁同步

- 派单 51-C G3：项目移除「未知结果不重发」统一客户端与服务端契约（传输中断且请求可能已发出时保守不换路重发，提示核对）。
- 派单 53 门禁同步：check-requirements 门禁、精确 ASAR pickle 读取、脱敏 local-daemon-connection。

### v0.10.0（2026-12-19）— 适配 Paseo 0.22.0 safer-archive + 托管安装门禁（R13，派单 34-S1/36-S1）

- SDK 三包 `@getpaseo/plugin` / `@getpaseo/client` / `@getpaseo/protocol` pin 升到 `0.22.0`（含 lock）；`requirements.paseo` 保持 `>=0.21.5`（舰队统一底线，未提高）。
- 工作区归档接入 0.22.0 safer-archive：首次「确认归档」由宿主跑安全检查（运行中代理、即将删除的目录内容、插件 `workspace.archive.before` 警告）；被阻止时不做任何变更，弹窗保留并逐条展示宿主返回的 `warnings`（插件警告冠插件名），按钮变为「强制归档」，二次明确确认后才以 `archive({ force: true })` 跳过检查重试。未声明警告能力的旧宿主（0.21.6）首次确认即归档，行为不变；无警告的错误仍按原 toast 提示。
- 【历史实现记录，其措辞与让位结论已被r6取代】旧「将同时停止 N 个正在运行/等待中的代理」预检曾为确认前提示（覆盖旧宿主与宿主内置检查不计的 waiting 代理）；宿主警告到达后让位隐藏。官方 `inspectWorkspaceArchive` 仅在低层 `DaemonClient` 上，插件公开面（`PaseoApi` / `PluginPaseoApi`）未暴露，故权威警告取自 `archive()` 响应。
- 托管安装兼容：归档警告类型改从 `@getpaseo/protocol/messages` 导入 `WorkspaceArchiveWarning`（type-only）。宿主编译器对 type-only 的 `@getpaseo/protocol/*` 导入豁免本地解析；而 `@getpaseo/client` 是 devDep、`npm ci --omit=dev` 不装且不在外部化豁免名单，type-only 导入它会在托管编译硬失败。**本仓未引入 zod-aot 运行时依赖**：源码无 protocol/client 运行时导入，编译不触及 protocol 0.22.0 的 `ws-outbound.aot.d.ts → zod-aot` 声明链；托管模拟实测 zod-aot 未安装下编译 PASS、bundle 0 处 zod-aot（舰队 zod-aot pin 仅适用于运行时拖入该链的仓库）。
- 同步舰队托管安装门禁 `scripts/check-host-compile.mjs --managed-install`（派单 36，sync-gates 同步）：复制插件树 → `npm ci --omit=dev` → 真实宿主编译器编译，捕获 dev 树隐藏的类型依赖。
- 测试 harness 新增 `workspaceArchiveImpl` 注入归档结果，mock `archive(options)` 记录并透传 options；新增 3 个 ui-structure 用例（阻止→警告→强制、无警告错误、旧宿主直接成功）。
- 升 **minor**：归档警告/强制功能用到 0.22.0 才有的 `archive({force})` 与 `result.warnings` API（派单 36 步骤 3「用到 0.22.0 才有 API → minor」），非纯兼容修复；`requirements.paseo` 未提高，旧宿主优雅降级。

### v0.9.7（2026-12-19）— 共享本机守护进程连接模块 + 项目移除多监听解析（R10，派单 27A/29A）

- 接入舰队共享 `server/local-daemon-connection.ts`（sync-gates 同步，5 仓逐字节一致，仅依赖 node: 内置模块）。`server/project-remover.ts` 的 `resolvePaseoHome`/`resolveOwnerEndpoint`/`resolveDaemonEndpoint`/`readLocalCredential` 委托该模块（保留精确规范化 URL 与通配映射、owner IPC 校验与安全边界）。
- 项目移除的本机 daemon 解析支持多监听地址：新增 `resolveListenEndpoint`，对 `paseo.pid.listen` 逗号拆分（如 cage `127.0.0.1:6767,127.0.0.1:6768`）取首个本地候选，修复此前只认单个地址的限制；非本地候选仍拒拨。
- 文字更正：`client/tree-model.ts` 将 projectless（projectId:null）表述改为「0.21.6 之后的版本（截至 0.21.6 尚未包含）」，防御代码 workspaceProjectRef 保留。
- 新增 `tests/local-daemon-connection.test.mjs` 回归（多监听/null 就绪/非回环/owner 优先/规范化/owner 拒绝）。既有测试与门禁保留。升 patch：缺陷修复+内部重构；`requirements.paseo` 保持 `>=0.21.5`，SDK pin 不变。

- 派单 160 / R47 R9（2026-12-23，追加一至四合并定稿；同批另提供前序 R8 提交 `00f60e42b460a97e3fe3913ec8b953379f20fb75`，本批仅推 `feat/session-status-rollup`，不合 dev、不发版、不升级主机、不删文件）：**官方唯一状态源 + 对齐 + 只列非空闲 + 分组标题会话求和**。①新增 `client/official-agent-state.ts`：公开六类 `deriveAgentStateBucket` 薄包装、`OfficialAgentStateDirectory` 逐在线主机公开 `agents.list` 首订阅+cursor 翻页+`agent_update` upsert/remove、最后已知完整快照、离线/重连/卸载释放与重建；删除 `sessionStatusKind`、全部自写判断、`rollupSessionStatuses`/`rollupKind` 及 `resolveWorkspaceEffectiveIndicator`/`hasDerivedWaiting`/`active-pinned`/按工作区计数字段。②`client/session-model.ts`：`decorateSessionStates` 用官方桶装饰行，`sessionStateBucket/sessionStatusLabel/sessionIsListed/sessionIsUnreadLimited/sessionStateBucket` 等消费；`SessionSummary={total,running,active,leadKind,idle}` 仅官方活跃桶，`mergeSessionSummaries` 供组间求和；父只作视觉嵌套/归档，不再影响状态；只列非done、搜索done例外、仅 attention 超5显示更多。③`client/tree-model.ts`：`encodeProjectGroupMeta/workspaceGroupKeys/compareWorkspaceSnapshots` 回归原生 indicator；删除旧工作区计数；`ProjectSectionModel/HostSectionModel/StatusSectionModel.sessionSummary` 与 `workspaceSessionSummaries` 同一来源；`sessionCountColor` 官方 needs_input/failed/running/waiting。④`client/host-tree-view.tsx`：根挂官方目录订阅；顶栏/项目/置顶/状态所有分组 CountBadge 渲染会话 active/total（0不显，active0灰总数），颜色取全组最紧急官方活跃桶，aria 改「N个活跃，共M个会话」；保留追加一共享缩进、顶层同列、常规字重、右对齐空状态等；保留追加二隐藏空闲/焦点回收。⑤测试：原 `status-rollup.test.mjs` 重写为官方一致性与订阅生命周期；`session-model/r9-additions/tree-model/workspace-views` 增改官方桶与求和；ui-structure/browser 全量适配官方非done与组标题会话计数，新增追加一真实几何、追加二用户场景与动态、追加三四官方完整数据/多主机分组计数桌面深色与390浅色截图。证据、红绿与性能数字见 `artifacts/self-check-133/fix-153/report-153-r3.md` r9 节。

- 派单 160 / R47 R9-fix（2026-12-23，主控看过 r9 截图与 `7ed0e49` 后两处必修，另起提交仅推 `feat/session-status-rollup`，不发版、不合 dev、不升级、不删文件）：①**订阅失败自动恢复（阻塞）**：`OfficialAgentStateDirectory` 增设独立 `desiredHostIds`、每主机单计时器 `retryTimers`、`consecutiveFailures` 与 `liveHostIds/isHostLive`；默认/可注入 scheduler，退避 1000/2000/5000/10000/30000ms 后维持30000，订阅建立且全部页成功才清零；首 list/翻页/订阅 error 只失效当前 generation，在线主机自动重建；离线/卸载 clearTimeout 不再重连；旧连接迟到 snapshot/update/error 全部忽略。`decorateSessionStates` 接收有效主机集合：有效时完整权威不闪空闲；失效时仅完整 updatedAt ≥ 精简时沿用，精简更新则官方函数按精简字段重算；`session-model` wire v1 保留 updatedAt。翻页/快照基线跳过本连接已收实时 id（含 remove），实时新增/更新保留；全部分页成功后清理不存在旧快照，失败/不完整不清理；snapshot 缺 entries 忽略不回落 first.entries。②**工作区标题字重**：`host-tree-view` 从 `active?600:isActive?500:400` 改为一律600，会话仍400；选中仍由 surface2 背景区分，未选中原生 tint/透明保持不变。③新增 `tests/r9-reconnect.test.mjs` 7条先红于旧码后绿；真实 Chromium 字重新旧对照红绿（`red-r9-fix-browser-weight.log`）；REQUIREMENTS 绑定140条、OVERVIEW现行契约同步；完整门禁与重拍列表/对齐/分组四组合截图证据见报告 r9-fix 节。