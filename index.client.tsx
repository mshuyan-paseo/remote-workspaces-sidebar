import type { PluginClientContext } from "@getpaseo/plugin/client";
import { HostTreeSidebarView } from "./client/host-tree-view.tsx";
import { registerRemovalRpcExecutor } from "./client/removal-rpc-pool.ts";
import { asRenameSessionInvoke, registerRenameRpcExecutor } from "./client/rename-rpc-pool.ts";
import { createServerIdResolver, type ServerIdResolver } from "./client/server-id-resolver.ts";
import { HostTreeSettingsScreen } from "./client/settings-screen.tsx";
import { removeProjectRpc, renameSessionRpc } from "./shared/contracts.ts";

export default function contribute(client: PluginClientContext) {
  // Every host's plugin instance contributes an executor bound to its own
  // daemon; the sidebar borrows any online one when its own host is offline.
  const rpcRegistration = registerRemovalRpcExecutor((input) => {
    // Lazy re-fetch: a removal that arrives while the identity is still unknown
    // gets another bounded round of lookup attempts first.
    resolver.refresh();
    return client.rpc(removeProjectRpc, input);
  });
  // R67: only the host that owns this contribution may execute the local official CLI.
  const renameRegistration = registerRenameRpcExecutor(asRenameSessionInvoke((input) => client.rpc(renameSessionRpc, input)));
  const resolver: ServerIdResolver = createServerIdResolver({
    fetchSelfServerId: async () => {
      const directory = await client.paseo.hosts.list();
      return directory?.self?.serverId;
    },
    onResolved: (selfId) => {
      rpcRegistration.setServerId(selfId);
      renameRegistration.setServerId(selfId);
    },
  });
  // Bounded startup retries; until an id arrives the entry still serves as a
  // last-resort executor with a null serverId.
  resolver.start();

  const cleanups = [
    () => {
      resolver.cancel();
      rpcRegistration.unregister();
      renameRegistration.unregister();
    },
    client.addSidebarView({
      id: "host-tree",
      title: "主机与项目",
      description: "按主机分组展示项目与工作区，支持跨主机搜索、排序与快捷操作",
      Component: HostTreeSidebarView,
    }),
    // A global action/keybinding/Command Center row switches back to the default
    // sidebar without taking any toolbar space inside the view.
    client.addAction({
      id: "toggle-host-tree",
      title: "切换主机与项目侧边栏",
      icon: "PanelLeft",
      context: "global",
      run: () => client.sidebarView.toggle("host-tree"),
    }),
    client.addKeybinding({ action: "toggle-host-tree", combo: "Mod+Shift+H" }),
    client.addCommandCenterItem({
      id: "toggle-host-tree",
      action: "toggle-host-tree",
      keywords: ["主机", "项目", "侧边栏", "sidebar", "host tree"],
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
