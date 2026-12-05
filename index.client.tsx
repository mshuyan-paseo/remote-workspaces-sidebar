import type { PluginClientContext } from "@getpaseo/plugin/client";
import { HostTreeSidebarView } from "./client/host-tree-view.tsx";

export default function contribute(client: PluginClientContext) {
  return client.addSidebarView({
    id: "host-tree",
    title: "主机与项目",
    description: "按主机分组展示项目与工作区，支持跨主机搜索、排序与快捷操作",
    Component: HostTreeSidebarView,
  });
}
