import type { PluginAgentSnapshot } from "@getpaseo/plugin";
import {
  type PluginComposerPillItemProps,
  type PluginComposerPillPopoverProps,
  useAgents,
  useHosts,
} from "@getpaseo/plugin/client";
import { ComposerPill, Icon, ScrollView, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { useMemo } from "react";
import { Pressable, Text, View } from "react-native";
import {
  type AgentLineageEntry,
  type ParentCrossHostActivity,
  decodeAgentLineageEntries,
  deriveCrossHostRelationships,
  encodeAgentLineageMeta,
} from "./tree-model.ts";

// Feature-guard useAgents for older hosts that may not expose it (manifest requires >=0.17.3).
const useAgentsHook = typeof useAgents === "function" ? useAgents : undefined;

function useAgentLineageEntries(): AgentLineageEntry[] {
  const groups = useAgentsHook
    ? useAgentsHook({
        where: () => true,
        groupBy: (a: PluginAgentSnapshot) => ({
          key: `${a.hostId}:${a.id}`,
          title: encodeAgentLineageMeta(a),
        }),
      })
    : [];
  return useMemo(() => decodeAgentLineageEntries(groups), [groups]);
}

function useOnlineHostIds(): ReadonlySet<string> | undefined {
  const hosts = useHosts();
  return useMemo(() => {
    if (hosts.length === 0) return undefined;
    return new Set(
      hosts.filter((host) => host.status === "online").map((host) => host.serverId),
    );
  }, [hosts]);
}

/**
 * Active cross-host descendants of the given agent, or null when there is nothing to show.
 * The exact `${host.id}:${agentId}` key from the pill's host props wins; when it misses
 * (or host props are absent on older apps), fall back to the agent snapshot's own hostId.
 * Older hosts pass an empty agentId; the lookup then yields null and the pill stays hidden.
 */
function useParentActivityForAgent(
  hostId: string | null | undefined,
  agentId: string | null | undefined,
): ParentCrossHostActivity | null {
  const entries = useAgentLineageEntries();
  const onlineHostIds = useOnlineHostIds();
  return useMemo(() => {
    if (!agentId) return null;
    const { parentActivityByAgent } = deriveCrossHostRelationships(entries, onlineHostIds);
    if (hostId) {
      const exact = parentActivityByAgent.get(`${hostId}:${agentId}`);
      if (exact) return exact;
    }
    const self = entries.find((entry) => entry.ref.id === agentId);
    if (!self) return null;
    return parentActivityByAgent.get(`${self.ref.hostId}:${self.ref.id}`) ?? null;
  }, [entries, onlineHostIds, hostId, agentId]);
}

export function CrossHostSubagentsPill({ host, agentId, openPopover }: PluginComposerPillItemProps) {
  const activity = useParentActivityForAgent(host?.id, agentId);
  if (!activity || activity.count === 0) return null;
  const needsInput = activity.indicator === "needs_input";
  return (
    <ComposerPill
      icon={needsInput ? "AlertCircle" : "Loader"}
      label={
        needsInput
          ? `跨主机待确认 · ${activity.count}`
          : `跨主机运行中 · ${activity.count}`
      }
      onPress={() => openPopover(CrossHostSubagentsPopover)}
    />
  );
}

/**
 * Detail list for the pill. PluginComposerPillPopoverProps has no navigation action, so each
 * child is shown read-only with a copy-ID affordance instead of a jump link.
 */
export function CrossHostSubagentsPopover({
  theme,
  layout,
  host,
  agentId,
}: PluginComposerPillPopoverProps) {
  const activity = useParentActivityForAgent(host?.id, agentId);
  const hosts = useHosts();
  const toast = useToast();
  const hostLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const host of hosts) map.set(host.serverId, host.label);
    return map;
  }, [hosts]);

  if (!activity || activity.count === 0) return null;

  return (
    <View style={{ flex: 1, minHeight: 0, padding: 12, gap: 8 }}>
      <Text
        numberOfLines={1}
        style={{
          fontSize: layout.compact ? 13 : 14,
          fontWeight: "600",
          color: theme.colors.foreground,
        }}
      >
        跨主机子任务 · {activity.count}
      </Text>
      <ScrollView style={{ flex: 1 }}>
        <View style={{ gap: 8 }}>
          {activity.children.map((child) => (
            <View
              key={child.agentRef.key}
              style={{
                borderWidth: 1,
                borderColor: theme.colors.border,
                borderRadius: 8,
                backgroundColor: theme.colors.surface1,
                padding: 8,
                gap: 4,
              }}
            >
              <Text
                numberOfLines={1}
                style={{
                  fontSize: 12,
                  fontWeight: "600",
                  color: theme.colors.foreground,
                }}
              >
                {child.title ?? child.agentId.slice(0, 8)}
              </Text>
              <Text
                numberOfLines={1}
                style={{ fontSize: 11, color: theme.colors.foregroundMuted }}
              >
                {hostLabelMap.get(child.hostId) ?? child.hostId} ·{" "}
                {child.indicator === "needs_input" ? "等待确认" : "运行中"}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`复制子会话 ID ${child.agentId}`}
                onPress={() => {
                  void copyText(child.agentId).then(() => {
                    toast.show("已复制子会话 ID", { variant: "success" });
                  });
                }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  alignSelf: "flex-start",
                  paddingVertical: 2,
                }}
              >
                <Icon name="Copy" size={12} color={theme.colors.accent} />
                <Text style={{ fontSize: 11, color: theme.colors.accent }}>复制 ID</Text>
              </Pressable>
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}