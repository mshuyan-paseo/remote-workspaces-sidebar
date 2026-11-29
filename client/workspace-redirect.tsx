import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";

/** Sidebar contributions lack navigation; use a tiny public screen as the bridge. */
export function WorkspaceRedirectScreen({ navigation, params, theme }: PluginScreenProps) {
  const opened = useRef("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const key = JSON.stringify([params.serverId, params.workspaceId]);
    if (opened.current === key) return;
    try {
      if (!params.serverId || !params.workspaceId || !navigation?.openWorkspace)
        throw new Error("无法打开工作区，请从完整导航页面重试。");
      navigation.openWorkspace({ serverId: params.serverId, workspaceId: params.workspaceId });
      opened.current = key;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  }, [navigation, params.serverId, params.workspaceId]);
  return (
    <View style={{ padding: 16 }}>
      <Text style={{ color: error ? theme.colors.statusDanger : theme.colors.foregroundMuted }}>
        {error ?? "正在打开工作区…"}
      </Text>
    </View>
  );
}
