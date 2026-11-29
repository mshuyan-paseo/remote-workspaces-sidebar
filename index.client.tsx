import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { WorkspaceHostTreeActivation } from "./client/workspace-host-tree";
import { installWorkspaceArchiveSync } from './client/archive-sync';

export function RemoteWorkspacesSidebar(props: PluginSidebarItemProps) {
  return <WorkspaceHostTreeActivation {...props} />;
}

export default function contribute(client: PluginClientContext) {
  const stopArchiveSync = installWorkspaceArchiveSync();
  const remove = client.addSidebarHeaderItem({
    id: "workspace-host-tree",
    title: "主机与项目",
    Component: RemoteWorkspacesSidebar,
  });
  return async function cleanupWorkspaceHostTree() {
    stopArchiveSync();
    await remove();
  };
}
