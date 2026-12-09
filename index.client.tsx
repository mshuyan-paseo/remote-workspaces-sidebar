import type { PluginClientContext } from "@getpaseo/plugin/client";
import { HostTreeSidebarView } from "./client/host-tree-view.tsx";
import { registerRemovalRpcExecutor } from "./client/removal-rpc-pool.ts";
import { HostTreeSettingsScreen } from "./client/settings-screen.tsx";
import { removeProjectRpc } from "./shared/contracts.ts";

export default function contribute(client: PluginClientContext) {
  // Every host's plugin instance contributes an executor bound to its own
  // daemon; the sidebar borrows any online one when its own host is offline.
  const rpcRegistration = registerRemovalRpcExecutor((input) => client.rpc(removeProjectRpc, input));
  let active = true;
  void Promise.resolve(client.paseo?.hosts?.list?.())
    .then((directory) => {
      const selfId = directory?.self?.serverId?.trim();
      if (active && selfId) {
        rpcRegistration.setServerId(selfId);
      }
    })
    .catch(() => {
      // Keep serverId null; the entry still serves as a last-resort executor.
    });

  const cleanups = [
    () => {
      active = false;
      rpcRegistration.unregister();
    },
    client.addSidebarView({
      id: "host-tree",
      title: "主机与项目",
      description: "按主机分组展示项目与工作区，支持跨主机搜索、排序与快捷操作",
      Component: HostTreeSidebarView,
    }),
    client.addSettingsScreen({
      id: "host-tree-settings",
      title: "主机与项目侧边栏",
      icon: "Server",
      Component: HostTreeSettingsScreen,
    }),
  ];
  return () => {
    for (const cleanup of cleanups.reverse()) cleanup();
  };
}
