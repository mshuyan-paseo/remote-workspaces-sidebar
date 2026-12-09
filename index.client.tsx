import type { PluginClientContext } from "@getpaseo/plugin/client";
import { HostTreeSidebarView } from "./client/host-tree-view.tsx";
import { HostTreeSettingsScreen } from "./client/settings-screen.tsx";
import { registerWorkspaceSubagentsHeaderButtons } from "./client/workspace-subagents-button.tsx";

export default function contribute(client: PluginClientContext) {
  const cleanups = [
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
    registerWorkspaceSubagentsHeaderButtons(client),
  ];
  return () => {
    for (const cleanup of cleanups.reverse()) cleanup();
  };
}
