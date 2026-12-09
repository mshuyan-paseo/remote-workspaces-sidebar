import type { PluginClientContext } from "@getpaseo/plugin/client";
import { CrossHostSubagentsPill } from "./client/cross-host-pill.tsx";
import { HostTreeSidebarView } from "./client/host-tree-view.tsx";
import { HostTreeSettingsScreen } from "./client/settings-screen.tsx";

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
  ];
  // Runtime-guarded for older apps without the composer pill item API.
  if (typeof client.addComposerPillItem === "function") {
    cleanups.push(
      client.addComposerPillItem({
        id: "cross-host-subagents",
        title: "跨主机子任务",
        Component: CrossHostSubagentsPill,
      }),
    );
  }
  return () => {
    for (const cleanup of cleanups.reverse()) cleanup();
  };
}
