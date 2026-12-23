# remote-workspaces-sidebar（Workspace Host Tree）

Paseo 侧边栏插件：把多台主机上的项目与工作区汇总到一个侧边栏视图里，按主机或按状态分组展示，并提供搜索、排序、置顶、重命名、归档与项目移除等快捷操作。

- 插件 ID：`remote-workspaces-sidebar`；显示名：**Workspace Host Tree**；侧边栏入口：**主机与项目**。
- 最低 Paseo 版本：`>=0.22.2`（舰队统一底线，派单 137-D 抬升；运行底线保持 `>=0.22.2`，无新接口依赖）；SDK：`@getpaseo/plugin` / `@getpaseo/client` / `@getpaseo/protocol` `0.22.4`（派单 177 前置精确对齐公司-pc 现时态 Paseo `0.22.4`，`package-lock.json` 同步锁定 `@getpaseo/relay` `0.22.4`；`PluginAgentSnapshot`、`PluginSidebarViewProps` 与归档警告类型等公开插件契约未变，插件自身版本保持 `0.12.4`）。
- 只使用公开插件 API（`addSidebarView`、`addSettingsScreen`、`defineRpc`、`useHosts` / `useWorkspaces` / `useProjects` / `useAgents`、`getPaseoClient(serverId).projects.list()` 等），不依赖 Paseo 内部状态、React Fiber 或 DOM 结构。

## 功能

| 区域 | 能力 |
| --- | --- |
| 视图切换 | 「按主机」（主机 → 项目 → 工作区）与「按状态」（运行中 / 待确认 / 已完成等）两种分组；搜索时自动展开所有分组。顶部「按主机 / 按状态 / 最近 / 名称 / 运行优先」胶囊统一为中性分层：选中 `surface2` 填充＋中性 `border` 细边＋`foreground` 半粗，未选中透明底＋同一柔和 `border`＋`foregroundMuted` 常规字重，不再出现 accent 绿框（R70 / v0.12.4） |
| 顶部置顶区 | 固定在列表最上方展示已置顶的工作区，并汇总活跃数量与状态 |
| 搜索与排序 | 跨主机搜索主机名、项目名、工作区名、分支名与会话标题；会话标题命中时所属工作区出现并自动展开（不写偏好，清空搜索恢复原折叠）；按最近 / 名称排序并可切换方向；「运行优先」把非完成状态排在前面 |
| 工作区行 | 左侧宿主原生状态图标（Clock/警告环/红叉/旋转环等，不再合成有效状态）、标题（所有工作区标题一律加粗 fontWeight600，选中/未选中/运行/未读/无会话均同）、置顶图钉（中性 `foregroundMuted`，不再用 accent 绿争色）、宿主自定义标签；右侧为与所有分组标题同款的 `CountBadge`「活跃数/总数」（分子仅官方活跃桶需处理/出错/运行中/等待中；`有新结果`、空闲不填分子；分子0只显灰色总数；无可见会话不显示），分子颜色取最紧急官方活跃桶；第二行只保留主机/项目/分支/增删行数等上下文，无信息不渲染第二行；宿主自定义状态标签保留。只要可见会话总数>0（含有新结果或全部空闲）就始终显示展开箭头；展开块在箭头列以 border 令牌画1px引导线贯穿到块末并留6px块后间距；展开后默认只列非空闲，底部显示克制的文字按钮「查看全部 (N 个空闲)」，点击后列出当前工作区全部官方 `done` 空闲会话并切换为「收起空闲」，全空闲工作区同样由用户点击才列；总数0才不画箭头但保留同宽、可点击打开工作区的占位；右侧计数固定宽槽右对齐（空槽也保留），1、3/5、10/25与空槽的…触发器恒同列；默认折叠，偏好持久化；点行仍打开工作区，点箭头只展开/折叠；顶层会话图标与工作区图标同列、标题对齐第二行；R72 起只列顶层工作区会话，任何子会话不列出、不缩进、不计数。无障碍读作「打开工作区 X，状态/自定义标签，N 个活跃，共 M 个会话[，另有 K 个空闲未列出]」。长按或点击「···」打开贴边菜单：置顶/取消置顶、重命名、复制路径、复制分支名、归档。粗指针触屏控件热区≥44px |
| 工作区下的会话 | 状态只取官方 `deriveAgentStateBucket` 的六类：需处理 `needs_input`、出错 `failed`、运行中 `running`、等待中 `waiting`、有新结果 `attention`（低调品牌绿7px圆点）、空闲 `done`（muted空心Circle）。看过的错误和普通 initializing 按官方算空闲；不再有任何父/子状态推导。正常展开只列顶层且非 done 行（搜索标题命中的顶层 done 行例外显示）；R72 起子会话在源头排除，不存在“空闲父提升子会话”；完成未读被查看变 done 随即移出。排序按官方桶优先级 需处理>出错>运行中>等待中>有新结果>空闲，同桶按最近活动再按 host-qualified key。仅 attention 顶层根超过5个才用「显示更多」，其他活跃行与搜索命中 done 行豁免；旧空闲名额逻辑删除。计数分母只含顶层隐藏 done，全 done 仍可展开但默认无空闲行、偏好保留，重新活跃按偏好展开，焦点行消失回收到工作区。次级文字按钮「显示更多」「查看全部 (N 个空闲)」「收起空闲」统一为 `foregroundMuted` 常规 `400` 小号透明底（R70 起去 accent 绿与加粗），悬停/按下仅以微弱中性 `surface2` 底与 `foreground` 文字反馈，点按功能与布局不变；「显示更多」文字、全局空状态跟随同一 canonical 会话文字边界。**R72 子会话彻底排除**：`encodeSessionGroup` 按与 `paseo-island-reporter/server/filter.ts` 一致的三重信号（`parentAgent`/非空 `parentAgentId`、自有标签 `paseo.parent-agent-id`、自有标签 `paseo.parent-server-id`）把 `isChild` 编入 `Group.title`；`buildSessionIndex` 无条件跳过 `isChildSession(row)=Boolean(row.isChild||row.parentAgent)`，所以工作区展开列表、查看全部空闲、搜索、`summaryAll`/`summaryMatched`、`unlistedIdle`、工作区/置顶/项目/主机/状态计数与箭头全部只统计顶层工作区会话；仅有子会话的工作区显示为 0 会话、无箭头、无子行，也不再渲染跨主机“来自 …”副行。后台顶层会话默认隐藏，可在设置页开启（子会话不受开关影响、永不显示或计数）。唯一保留的子会话用途是父会话归档确认：`SessionPopoverMenu` 仍接收未过滤全量 `sessionRows` 计算同主机同工作区级联影响。会话菜单：打开、复制会话 ID、重命名、归档（二次确认；运行中提示中断；结果未知不自动重发） |
| 项目菜单 | 复制项目根路径、移除项目（见下文） |
| 设置页 | 「主机与项目侧边栏」：是否显示后台工作区、是否显示后台会话、文字大小（小 / 标准 / 大 / 特大 / 超大，仅保存在本设备） |

**配色层级（R70 / v0.12.4 派单 172）**：视觉焦点只留给会话标题、工作区标题与真正的官方状态。次级操作与导航筛选全部退到中性灰层级：①「查看全部 (N 个空闲)」「收起空闲」「显示更多」由共享 `QuietTextButton` 渲染，静止态 `foregroundMuted`、`fontWeight:"400"`、11px 级、透明底无边框；悬停或按下时文字轻提亮到 `foreground`、底色变为微弱 `surface2`，移出/释放即恢复，不改变热区（粗指针 ≥44px、桌面 ≥28px）与任何布局。②顶部「按主机 / 按状态 / 最近 / 名称 / 运行优先」胶囊选中态为 `surface2` 填充 + 中性 `border` 细边 + `foreground`（`600`），未选中态透明底 + 同一柔和 `border` + `foregroundMuted`（`400`）；浅色/深色主题都只靠中性填充层、文字色与字重区分选中，不再使用 accent 绿描边。③置顶分区标题与置顶工作区行的 `Pin` 图钉改用 `foregroundMuted` 中性色。④**明确保留的语义彩色**：会话/工作区官方状态图标与计数分子仍由 `indicatorColor`/`indicatorVisual`/`sessionCountColor` 映射（运行中蓝、等待中青、待确认橙、出错红；空闲 `done` 灰），有新结果 7px 圆点仍为低调品牌绿 `accent`；重命名对话框「保存」主按钮仍为 `accent` 填充 + `accentForeground`；归档工作区/会话与移除项目等危险确认仍为 `statusDanger` 红底 + `accentForeground` 标签。工作区标题 600、会话标题 400、行高、1px 引导线、块后 6px 间距、图标/“…”同列与全部菜单/对话框逻辑不变。

**唯一官方状态源（R160追加四；r9-fix主控复核）**：会话状态直接调用公开 `@getpaseo/protocol/agent-state-bucket#deriveAgentStateBucket`；通过公开 `getPaseoClient(serverId).agents.list({includeBackground:true,filter:{includeArchived:false,includeBackground:true},subscribe:{}})` 对每台在线主机（本机与中继其他主机同一 runtime store/API）订阅完整 `PaseoAgent`，翻完所有 cursor 页并接收 `agent_update` upsert/remove 增量；按 `hostId+agentId` 由 `OfficialAgentStateDirectory` 保存。期望在线集合与实际连接分开：首次 list、后续页或订阅 error 使当前连接失效时，只要主机仍期望在线，目录类自动按 1/2/5/10/30 秒梯级（此后每30秒）仅排一个计时器重建，完整成功清零；离线/卸载取消计时并释放，重连新建 generation 使旧连接迟到回调完全失效；无轮询、无逐会话 refresh。连接有效时完整快照始终权威（轻量更新较新也不闪空闲）；失效时最后已知完整快照仅在不旧于精简 updatedAt 时继续用，精简严格更新则由同一官方函数按精简字段重算。翻页结果不得覆盖连接建立后收到的实时更新（含同 updatedAt 不同 waitingOn 或实时 remove）；只有重建并翻完全部页后才清掉该主机已不存在的旧快照，中途失败保留；snapshot 缺 entries 直接忽略，不回落旧首屏。工作区图标、底色、按状态分组、运行优先排序一律使用宿主原生 `indicator`（标题字重固定600，不再随状态变500/400），撤销 R8 的父子推导 waiting 与工作区有效状态合成。归档运行中断仍只按原始 `status==="running"`。

后台工作区默认隐藏，但只要其下存在未归档的顶层活跃会话（非子会话、非后台助手）仍会强制显示；仅有子会话的后台工作区不会被强制显示。后台会话（`background: true` 的顶层助手会话）默认隐藏，可在设置页开启；它不改变后台工作区的可见性规则。R160 起不存在父子状态推导；R72 起任何子会话（含后台子会话）在工作区会话索引源头无条件排除，既不列出也不计入任何总数/活跃/空闲/搜索/分组或箭头，打开后台开关也不会让子会话出现，开关只影响顶层后台会话是否可见与计入。偏好（视图模式、排序、折叠状态、工作区会话展开状态、是否显示后台会话、文字大小）通过 `defineSettings` 以 `device` 作用域保存。

## 架构

```
index.client.tsx                注册侧边栏、设置页、移除执行器；解析本机 serverId
client/host-tree-view.tsx       侧边栏视图与贴边菜单（React Native 跨端组件）
client/anchor-menu.tsx          基于锚点矩形定位的弹出菜单（有界高度 + 内容滚动 + 固定底部操作行）
client/anchor-position.ts       菜单定位计算（高度按视口 clamp，顶部永不挤出屏外）
client/tree-model.ts            分组、搜索、原生 indicator 严重度/运行优先排序、CountBadge 官方活跃桶配色、SessionSummary 求和聚合（项目/主机/状态 header）、自定义标签过滤（纯函数）
client/session-model.ts         轻量会话投影编解码（R72 三重信号 isChild 编码/容错解码、isChildSession、buildSessionIndex 源头无条件排除子会话）、官方桶装饰/状态标签/排序/相对时间、SessionSummary 与组间 merge、只列顶层非done/搜索例外/attention 五条、通用原始森林断环原语、归档级联预测与错误分类（纯函数）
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

- R9-ui-fix（2026-12-23，v0.12.1，用户手机置顶区截图新报；先于会话重命名单独提交）：有会话 total>0 即画箭头，全空闲展开显示空闲入口（原隐藏提示，v0.12.3已改为可点击查看全部/收起空闲）；展开块箭头列 border 令牌1px引导线+块后6px间距；计数固定列右对齐（34px经字号缩放）使1、3/5、10/25/空槽的…同列。不改图标同列/600/400字重/行高热区；真实Chromium390、1280浅深四组合覆盖。

- R67（v0.12.2）：会话…菜单新增重命名（Pencil，复制ID后/分隔线前），共享 RenameEditor/Footer；目标主机插件RPC用公开 execCommand（argv/shell:false/超时）执行官方 paseo agent update --name，客户端按serverId只路由目标executor；trim1..200/控制字符校验；英文双引号 `"` 在 Windows `.cmd` 实际执行通道由目标主机服务端前置明确拒收并保留草稿（绝不静默丢引号、不依赖内部打包路径），POSIX 直接 `paseo` 与直接非 `.cmd/.bat` 可执行文件允许原样透传，中文引号可用；离线旧版归档不存在超时明确提示，失败保留输入，标题以宿主推送为真值。
- R-ShowAllIdle（v0.12.3，真机体验改进）：去掉不可点击静态“另有 N 个空闲未列出”；展开默认仍只列非空闲，底部真实文字按钮“查看全部 (N 个空闲)”/“收起空闲”按需列/收当前工作区全部官方done会话（正常灰空闲行，可打开、菜单含重命名），全空闲工作区同样适用。模型 withIdleTree 完整唯一树保留父子/排序；折叠或搜索词变化重置临时态，标题命中done仍自动列出；与attention“显示更多”正交不重不漏；1px引导线与6px块尾间距覆盖按钮+空闲行，图标/…同列，390粗指针热区≥44px。
- R70（v0.12.4，派单172，用户iPhone真机反馈配色过扎眼）：只收敛亮色噪音、保留全部功能/布局/热区。`QuietTextButton` 让「查看全部 (N 个空闲)/收起空闲/显示更多」静止为 `foregroundMuted` 常规400小号透明底，悬停/按下仅 `surface2`/`foreground` 微弱中性反馈；`ToolbarChip` 去 accent 绿框，选中 `surface2`+中性 `border`+`foreground`(600)，未选中透明+`border`+`foregroundMuted`(400)；置顶 `Pin` 改 `foregroundMuted`。官方状态图标/计数分子（运行蓝/等待青/待确认橙/出错红）、有新结果绿点、重命名保存主按钮、危险归档红钮全部保留；行高、工作区600/会话400、1px引导线、6px块后间距、图标/…同列不变。真实 Chromium 1280/390 × 浅/深计算样式与悬停/按下/恢复/真实点击覆盖，红基线2红1绿→新码3绿，改前/改后截图见 `fix-172/screenshots/`。

- R72（派单177，基于 v0.12.4 `c4e761c`，独立工作树 `feat/hide-subagent-sessions`，未发版）：先以独立提交 `524fae5` 把 SDK 精确对齐 Paseo `0.22.4`（插件版本保持 `0.12.4`）。用户 iPhone 截图要求“只需要列出工作区下的会话，会话下的子会话没必要列出，也不应该作为计数”。`encodeSessionGroup` 新增与 `paseo-island-reporter/server/filter.ts` 相同的子会话判定并编码 `isChild`（父指针/非空 `parentAgentId`/自有标签 `paseo.parent-agent-id`、`paseo.parent-server-id`），解码兼容旧 v1 缺省；`buildSessionIndex` 在分组前无条件跳过 `isChildSession(row)`，所有列表、查看全部空闲、搜索、工作区徽标、置顶/项目/主机/状态组头、隐藏空闲与展开箭头只含顶层会话；仅含子会话的工作区为 0 会话无箭头。`host-tree-view.tsx` 不再渲染跨主机“来自 …”副行，`workspacesWithAgents` 也只认顶层非后台会话；`SessionPopoverMenu` 归档确认仍以未过滤全量 `sessionRows` 计算同主机同工作区级联子会话与运行中断数。真实 Chromium 1280/390 覆盖默认/查看全部/搜索/各级计数/归档预警；证据在 `artifacts/self-check-133/fix-177/`（不入 Git）。
