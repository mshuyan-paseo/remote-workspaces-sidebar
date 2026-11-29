import { useHosts, type PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { useEffect, useMemo } from "react";
import { View } from "react-native";
import { mountWorkspaceHostTree } from "./web";

export function WorkspaceHostTreeActivation({
  host,
  theme,
  layout,
}: PluginSidebarItemProps) {
  const configuredHosts = useHosts();
  const roots = useMemo(() => {
    const ordered = configuredHosts.map((configuredHost) => ({
      serverId: configuredHost.serverId,
      label: configuredHost.label,
    }));
    if (!ordered.some((candidate) => candidate.serverId === host.id)) {
      ordered.push({ serverId: host.id, label: host.label });
    }
    return ordered;
  }, [configuredHosts, host.id, host.label]);

  useEffect(() => {
    if (layout.platform !== "web") return;
    return mountWorkspaceHostTree({
      roots,
      colors: {
        foreground: theme.colors.foreground,
        foregroundMuted: theme.colors.foregroundMuted,
        border: theme.colors.border,
      },
    });
  }, [
    layout.platform,
    roots,
    theme.colors.border,
    theme.colors.foreground,
    theme.colors.foregroundMuted,
  ]);

  return <View style={{ display: "none" }} />;
}
