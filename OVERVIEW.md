# remote-workspaces-sidebar（Workspace Host Tree）

Paseo 侧边栏插件：把多台主机上的项目与工作区汇总到一个侧边栏视图里，按主机或按状态分组展示，并提供搜索、排序、置顶、重命名、归档与项目移除等快捷操作。

- 插件 ID：`remote-workspaces-sidebar`；显示名：**Workspace Host Tree**；侧边栏入口：**主机与项目**。
- 最低 Paseo 版本：`>=0.20.3`；SDK：`@getpaseo/plugin` / `@getpaseo/client` / `@getpaseo/protocol` `0.20.3`。
- 只使用公开插件 API（`addSidebarView`、`addSettingsScreen`、`defineRpc`、`useHosts` / `useWorkspaces` / `useProjects` / `useAgents` 等），不依赖 Paseo 内部状态、React Fiber 或 DOM 结构。

## 功能

| 区域 | 能力 |
| --- | --- |
| 视图切换 | 「按主机」（主机 → 项目 → 工作区）与「按状态」（运行中 / 待确认 / 已完成等）两种分组；搜索时自动展开所有分组 |
| 顶部置顶区 | 固定在列表最上方展示已置顶的工作区，并汇总活跃数量与状态 |
| 搜索与排序 | 跨主机搜索主机名、项目名、工作区名与分支名；按最近 / 名称排序并可切换方向；「运行优先」把非完成状态排在前面 |
| 工作区行 | 状态图标、分支、增删行数、主机名；长按或点击「···」打开贴边菜单：置顶 / 取消置顶、重命名、复制路径、复制分支名、归档 |
| 跨主机协作 | 根据 agent 的血缘元数据推导「协作 N」（跨主机子会话）与「子任务 N」（运行中的跨主机子任务）徽标，点击可跳转到对应会话；离线主机的过期快照不会把祖先工作区锁定为「运行中」 |
| 项目菜单 | 复制项目根路径、移除项目（见下文） |
| 设置页 | 「主机与项目侧边栏」：是否显示后台工作区、文字大小（小 / 标准 / 大 / 特大 / 超大，仅保存在本设备） |

后台工作区默认隐藏，但只要其下存在未归档的活跃会话仍会强制显示。偏好（视图模式、排序、折叠状态、文字大小）通过 `defineSettings` 以 `device` 作用域保存。

## 架构

```
index.client.tsx                注册侧边栏、设置页、移除执行器；解析本机 serverId
client/host-tree-view.tsx       侧边栏视图与贴边菜单（React Native 跨端组件）
client/anchor-menu.tsx          基于锚点矩形定位的弹出菜单
client/anchor-position.ts       菜单定位计算
client/tree-model.ts            分组、搜索、排序、跨主机关系推导（纯函数）
client/text-scale.ts            文字缩放上下文
client/settings-screen.tsx      设置页
client/project-removal.ts       移除项目的候选执行器选择、故障转移与重试（纯函数）
client/removal-rpc-pool.ts      跨宿主共享的移除执行器池（globalThis 上的 Symbol.for 键）
client/server-id-resolver.ts    本机 serverId 的有限重试与惰性重取（纯函数）
shared/contracts.ts             removeProjectRpc 契约（zod）
shared/preferences.ts           偏好 schema 与变更归约
index.server.ts                 服务端：注册 RPC 处理器
server/project-remover.ts       通过本机 daemon 的 WebSocket 执行 project.remove
```

客户端代码同时运行在 React Native 与 Web 上，因此 `client/` 与 `index.client.tsx` 中不直接使用 `document` / `window` / `navigator` / `localStorage` / `className` / `onClick`；仓库门禁会用 `git grep` 静态检查这一点。

## 移除项目的执行路径

「移除项目」只删除 Paseo 中的项目记录并归档其工作区，不会改动磁盘上的文件。由于每个主机的插件实例都各自注册了一个绑定到自身 daemon 的 RPC 执行器，移除按以下顺序选择执行器：

1. 目标主机在线时，优先由目标主机自己的执行器直接执行。
2. 否则按 `serverId` 排序尝试其他在线主机的执行器，由它通过 Paseo 的 `hosts.route` 转发到目标主机。
3. 已知离线 / 连接中 / 出错的主机不会被联系；没有在线执行器时给出明确提示。
4. 仅在目标主机在线且失败看起来是暂时性（传输断开、某个执行器主机仍在重连）时做有限次重试；业务拒绝与「请求已发出但响应超时」不会重试，避免重复发送。

服务端 `removeProjectOnHost` 读取本机 `~/.paseo/paseo.pid` 的监听地址与 `local-credential`，用本地凭据连接 daemon 后发送 `project.remove.request`；目标主机不是本机时先建立 `hosts.route` 再在隧道内握手。监听地址为通配地址（`0.0.0.0` / `[::]`）时会映射到对应的环回地址（`127.0.0.1` / `[::1]`），与 Paseo 自身的处理一致；Unix Socket 与 Windows 命名管道监听不受支持，会直接报错说明。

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
