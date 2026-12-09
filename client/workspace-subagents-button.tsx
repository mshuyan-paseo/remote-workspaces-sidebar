import type { PluginAgentSnapshot } from "@getpaseo/plugin";
import {
  type PluginButtonContentProps,
  type PluginButtonIconProps,
  type PluginClientContext,
  type PluginHostSummary,
  openExternalUrl,
  useAgents,
  useHosts,
  useWorkspaceLayout,
} from "@getpaseo/plugin/client";
import { Icon, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import {
  type WorkspaceAgentActivityOverview,
  type WorkspaceIndicator,
  type WorkspaceSessionActivity,
  decodeAgentLineageEntries,
  deriveWorkspaceAgentActivity,
  encodeAgentLineageMeta,
  formatWorkspaceAgentsButtonText,
  indicatorColor,
  indicatorVisual,
} from "./tree-model.ts";

// Feature guards for older hosts (manifest floor is >=0.17.3): every newer client API is
// optional at runtime, so the button degrades instead of crashing the whole plugin.
const useAgentsHook = typeof useAgents === "function" ? useAgents : undefined;
const useHostsHook = typeof useHosts === "function" ? useHosts : undefined;
const useWorkspaceLayoutHook =
  typeof useWorkspaceLayout === "function" ? useWorkspaceLayout : undefined;
const useToastHook = typeof useToast === "function" ? useToast : undefined;
const openExternalUrlFn = typeof openExternalUrl === "function" ? openExternalUrl : undefined;

const EMPTY_OVERVIEW: WorkspaceAgentActivityOverview = {
  sessions: [],
  totalSessionCount: 0,
  activeSubagentCount: 0,
  crossHostSubagentCount: 0,
  localSubagentCount: 0,
  activeSessionCount: 0,
  subagentIndicator: null,
  effectiveIndicator: "done",
};

const EMPTY_HOST_LABELS: ReadonlyMap<string, string> = new Map();

/**
 * Shared lineage projection: one useAgents subscription carries every agent as one group whose
 * title encodes the lineage meta (same mechanism as host-tree-view.tsx). The overview for the
 * requested workspace is derived from the decoded entries plus the live host list.
 */
function useWorkspaceAgentOverview(
  hostId: string,
  workspaceId: string,
): { overview: WorkspaceAgentActivityOverview; hostLabelById: ReadonlyMap<string, string> } {
  const agentLineageGroups = useAgentsHook
    ? useAgentsHook({
        where: () => true,
        groupBy: (a: PluginAgentSnapshot) => ({
          key: `${a.hostId}:${a.id}`,
          title: encodeAgentLineageMeta(a),
        }),
      })
    : [];
  const hosts: readonly PluginHostSummary[] = useHostsHook ? useHostsHook() : [];

  const entries = useMemo(() => decodeAgentLineageEntries(agentLineageGroups), [agentLineageGroups]);
  const onlineHostIds = useMemo(() => {
    if (hosts.length === 0) return undefined;
    return new Set(hosts.filter((host) => host.status === "online").map((host) => host.serverId));
  }, [hosts]);
  const hostLabelById = useMemo(() => {
    const map = new Map<string, string>();
    for (const host of hosts) map.set(host.serverId, host.label);
    return map;
  }, [hosts]);

  const overview = useMemo(
    () =>
      entries.length > 0
        ? deriveWorkspaceAgentActivity({ entries, hostId, workspaceId, onlineHostIds })
        : EMPTY_OVERVIEW,
    [entries, hostId, workspaceId, onlineHostIds],
  );
  return { overview, hostLabelById: hosts.length > 0 ? hostLabelById : EMPTY_HOST_LABELS };
}

function shortAgentId(agentId: string): string {
  return agentId.length > 8 ? agentId.slice(0, 8) : agentId;
}

function ActivityGlyph({
  indicator,
  size,
  colors,
}: {
  indicator: WorkspaceIndicator;
  size: number;
  colors: Parameters<typeof indicatorColor>[1];
}) {
  const visual = indicatorVisual(indicator, colors);
  if (indicator === "running") {
    const scale = Math.min(0.85, Math.max(0.5, size / 20));
    return (
      <ActivityIndicator size="small" color={visual.color} style={{ transform: [{ scale }] }} />
    );
  }
  if (indicator === "needs_input") {
    return <Icon name="AlertCircle" size={size} color={visual.color} />;
  }
  return (
    <View
      style={{
        width: Math.max(6, Math.round(size * 0.55)),
        height: Math.max(6, Math.round(size * 0.55)),
        borderRadius: size,
        backgroundColor: visual.color,
        opacity: visual.iconOpacity,
      }}
    />
  );
}

function MiniBadge({
  label,
  color,
  background,
  border,
}: {
  label: string;
  color: string;
  background: string;
  border: string;
}) {
  return (
    <View
      style={{
        flexShrink: 0,
        borderWidth: 1,
        borderRadius: 999,
        paddingHorizontal: 6,
        paddingVertical: 1,
        backgroundColor: background,
        borderColor: border,
      }}
    >
      <Text numberOfLines={1} style={{ fontSize: 10, lineHeight: 13, fontWeight: "600", color }}>
        {label}
      </Text>
    </View>
  );
}

function childrenCountLabel(session: WorkspaceSessionActivity): string {
  const parts: string[] = [];
  if (session.localActiveCount > 0) parts.push(`${session.localActiveCount} 本地`);
  if (session.crossHostActiveCount > 0) parts.push(`${session.crossHostActiveCount} 跨主机`);
  return parts.join(" + ");
}

// --- Stable component identities -------------------------------------------------------------
// The popover component is created once at module scope. Each register call creates its own
// installation-scoped text registry plus one stable icon wrapper closing over it, so multiple
// hosts or plugin reloads never share mutable state. reg.update({title,label}) never changes
// the icon/Content references and cannot close an open popover or sheet.
interface HeaderButtonRegistryEntry {
  update: (patch: { title: string; label: string }) => void;
  lastText: { title: string; label: string } | null;
}

function HeaderButtonIconView({
  size,
  color,
  theme,
  host,
  workspaceId,
  registry,
}: PluginButtonIconProps & { registry: Map<string, HeaderButtonRegistryEntry> }) {
  const { overview } = useWorkspaceAgentOverview(host.id, workspaceId);
  const text = formatWorkspaceAgentsButtonText(overview);
  const lastTextRef = useRef<{ title: string; label: string } | null>(null);

  useEffect(() => {
    const entry = registry.get(workspaceId);
    if (!entry) return;
    const previous = lastTextRef.current ?? entry.lastText;
    if (previous && previous.title === text.title && previous.label === text.label) return;
    lastTextRef.current = text;
    entry.lastText = text;
    // Presentation-only patch: never pass behavior/visible/disabled here, or an open
    // popover/sheet could be closed by the update.
    entry.update({ title: text.title, label: text.label });
  }, [workspaceId, text.title, text.label, registry]);

  if (overview.subagentIndicator === "needs_input") {
    return (
      <Icon name="AlertCircle" size={size} color={indicatorColor("needs_input", theme.colors)} />
    );
  }
  if (overview.subagentIndicator === "running") {
    const scale = Math.min(0.85, Math.max(0.5, size / 20));
    return (
      <ActivityIndicator
        size="small"
        color={indicatorColor("running", theme.colors)}
        style={{ transform: [{ scale }] }}
      />
    );
  }
  return <Icon name="Users" size={size} color={color} />;
}

function HeaderButtonPopover({ theme, layout, workspaceId, host, close }: PluginButtonContentProps) {
  const { overview, hostLabelById } = useWorkspaceAgentOverview(host.id, workspaceId);
  const toast = useToastHook ? useToastHook() : undefined;
  const workspaceLayoutHandle = useWorkspaceLayoutHook ? useWorkspaceLayoutHook(workspaceId) : null;
  const focusedAgentId = useWorkspaceLayoutHook
    ? useWorkspaceLayoutHook(workspaceId, (state) => {
        const tab = state.tabs.find((item) => item.id === state.focusedTabId);
        const agentId = tab?.params.agentId;
        return typeof agentId === "string" ? agentId : null;
      })
    : null;

  const jumpToAgent = async (targetHostId: string, agentId: string, targetWorkspaceId: string) => {
    const sameHostSameWorkspace = targetHostId === host.id && targetWorkspaceId === workspaceId;
    if (sameHostSameWorkspace && workspaceLayoutHandle) {
      try {
        workspaceLayoutHandle.open({ panelId: "paseo/agent", params: { agentId } });
        close();
        return;
      } catch {
        // Workspace unknown to this client or panel unavailable: fall through to the deep link.
      }
    }
    if (!openExternalUrlFn) {
      toast?.error("当前客户端不支持跳转会话");
      return;
    }
    try {
      await openExternalUrlFn(
        `paseo://h/${encodeURIComponent(targetHostId)}/agent/${encodeURIComponent(agentId)}`,
      );
      close();
    } catch (err) {
      toast?.error(err instanceof Error ? err.message : String(err));
    }
  };

  const compact = layout.compact;
  const padding = compact ? 12 : 10;

  return (
    <View style={{ flex: 1, minHeight: 0, backgroundColor: theme.colors.surface0 }}>
      <View
        style={{
          paddingHorizontal: padding,
          paddingTop: padding,
          paddingBottom: 8,
          gap: 6,
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
        }}
      >
        <Text
          numberOfLines={1}
          style={{ fontSize: 13, fontWeight: "600", color: theme.colors.foreground }}
        >
          工作区会话与子任务
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          {overview.activeSubagentCount > 0 ? (
            <>
              <MiniBadge
                label={`运行中子任务 ${overview.activeSubagentCount}`}
                color={indicatorColor(overview.subagentIndicator ?? "running", theme.colors)}
                background={theme.colors.surface2}
                border={theme.colors.border}
              />
              {overview.crossHostSubagentCount > 0 && (
                <MiniBadge
                  label={`跨主机 ${overview.crossHostSubagentCount}`}
                  color={theme.colors.foreground}
                  background={theme.colors.surface2}
                  border={theme.colors.border}
                />
              )}
            </>
          ) : (
            <Text style={{ fontSize: 11, color: theme.colors.foregroundMuted }}>
              暂无运行中子任务
            </Text>
          )}
          <MiniBadge
            label={`共 ${overview.totalSessionCount} 个会话`}
            color={theme.colors.foregroundMuted}
            background={theme.colors.surface2}
            border={theme.colors.border}
          />
        </View>
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding, gap: 8 }}
      >
        {overview.sessions.length === 0 && (
          <Text style={{ fontSize: 12, color: theme.colors.foregroundMuted }}>
            当前工作区暂无活动会话
          </Text>
        )}
        {overview.sessions.map((session) => {
          const visual = indicatorVisual(session.effectiveIndicator, theme.colors);
          const isCurrent = focusedAgentId === session.agentId;
          const sessionTitle = session.title ?? shortAgentId(session.agentId);
          return (
            <View
              key={session.agentRef.key}
              style={{
                borderRadius: 8,
                borderWidth: 1,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface1,
                overflow: "hidden",
              }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`打开会话 ${sessionTitle}，${visual.label}`}
                onPress={() => {
                  void jumpToAgent(session.hostId, session.agentId, workspaceId);
                }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingHorizontal: 10,
                  paddingVertical: compact ? 9 : 7,
                  backgroundColor: visual.rowTint,
                }}
              >
                <ActivityGlyph
                  indicator={session.effectiveIndicator}
                  size={14}
                  colors={theme.colors}
                />
                <Text
                  numberOfLines={1}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    fontSize: 12,
                    fontWeight: visual.isActive ? "600" : "400",
                    color: theme.colors.foreground,
                  }}
                >
                  {sessionTitle}
                </Text>
                {isCurrent && (
                  <MiniBadge
                    label="当前"
                    color={theme.colors.accentForeground}
                    background={theme.colors.accent}
                    border={theme.colors.accent}
                  />
                )}
                {session.isDelegatedFromOtherHost && (
                  <MiniBadge
                    label="其他主机委派"
                    color={theme.colors.foregroundMuted}
                    background={theme.colors.surface2}
                    border={theme.colors.border}
                  />
                )}
                {session.activeChildren.length > 0 && (
                  <MiniBadge
                    label={childrenCountLabel(session)}
                    color={visual.color}
                    background={visual.badgeBackground}
                    border={visual.badgeBorder}
                  />
                )}
                {session.effectiveIndicator !== "done" && (
                  <MiniBadge
                    label={visual.label}
                    color={visual.color}
                    background={visual.badgeBackground}
                    border={visual.badgeBorder}
                  />
                )}
              </Pressable>
              {session.activeChildren.length > 0 && (
                <View
                  style={{
                    marginLeft: 16,
                    paddingLeft: 8,
                    borderLeftWidth: 1,
                    borderLeftColor: theme.colors.border,
                  }}
                >
                  {session.activeChildren.map((child) => {
                    const childVisual = indicatorVisual(child.indicator, theme.colors);
                    const childTitle = child.title ?? shortAgentId(child.agentId);
                    const locationLabel = child.isCrossHost
                      ? `跨主机 · ${hostLabelById.get(child.hostId) ?? child.hostId}`
                      : "本机";
                    const childWorkspaceId = child.workspaceId || workspaceId;
                    return (
                      <Pressable
                        key={child.agentRef.key}
                        accessibilityRole="button"
                        accessibilityLabel={`打开子任务 ${childTitle}，${locationLabel}，${childVisual.label}`}
                        onPress={() => {
                          void jumpToAgent(child.hostId, child.agentId, childWorkspaceId);
                        }}
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 7,
                          paddingVertical: compact ? 7 : 5,
                          paddingRight: 8,
                        }}
                      >
                        <ActivityGlyph
                          indicator={child.indicator}
                          size={12}
                          colors={theme.colors}
                        />
                        <Text
                          numberOfLines={1}
                          style={{
                            flex: 1,
                            minWidth: 0,
                            fontSize: 11,
                            color: theme.colors.foreground,
                          }}
                        >
                          {childTitle}
                        </Text>
                        {!child.isCrossHost && focusedAgentId === child.agentId && (
                          <MiniBadge
                            label="当前"
                            color={theme.colors.accentForeground}
                            background={theme.colors.accent}
                            border={theme.colors.accent}
                          />
                        )}
                        <Text
                          numberOfLines={1}
                          style={{ fontSize: 10, color: theme.colors.foregroundMuted }}
                        >
                          {locationLabel}
                        </Text>
                        <MiniBadge
                          label={childVisual.label}
                          color={childVisual.color}
                          background={childVisual.badgeBackground}
                          border={childVisual.badgeBorder}
                        />
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

/**
 * Register the workspace "会话与子任务" header button for every active workspace.
 * Subscribe first, then page through the full workspace list; cleanup is idempotent and
 * releases the listener, the owned subscription, and every registration.
 */
export function registerWorkspaceSubagentsHeaderButtons(client: PluginClientContext): () => void {
  if (typeof client.addHeaderButton !== "function" || !client.paseo?.workspaces) {
    return () => {};
  }
  const workspaces = client.paseo.workspaces;
  // Installation-scoped state: never shared across hosts or plugin reloads.
  const textRegistry = new Map<string, HeaderButtonRegistryEntry>();
  // One stable icon wrapper per register call; every addHeaderButton reuses this identity.
  const HeaderButtonIcon = (props: PluginButtonIconProps) => (
    <HeaderButtonIconView {...props} registry={textRegistry} />
  );
  const registrations = new Map<string, { remove: () => void }>();
  let disposed = false;
  let unsubscribeUpdates: (() => void) | null = null;
  let ownedSubscription: { release: () => Promise<void> } | null = null;

  const removeRegistration = (workspaceId: string) => {
    const registration = registrations.get(workspaceId);
    registrations.delete(workspaceId);
    textRegistry.delete(workspaceId);
    if (registration) {
      try {
        registration.remove();
      } catch {
        // Removal is best-effort; the host also drops registrations when the plugin stops.
      }
    }
  };

  const ensureRegistration = (workspaceId: string) => {
    if (disposed || registrations.has(workspaceId)) return;
    let registration: { update: (patch: { title: string; label: string }) => void; remove: () => void };
    try {
      registration = client.addHeaderButton({
        id: "workspace-subagents",
        workspaceId,
        button: {
          title: "会话与子任务",
          label: "会话",
          icon: HeaderButtonIcon,
          behavior: { kind: "popover", Content: HeaderButtonPopover },
        },
      });
    } catch {
      // A failed registration must not pollute the maps or break the subscription callback.
      return;
    }
    registrations.set(workspaceId, registration);
    textRegistry.set(workspaceId, {
      update: (patch) => {
        try {
          registration.update(patch);
        } catch {
          // Never let a host-side update failure escape the icon's useEffect.
        }
      },
      lastText: null,
    });
  };

  // Subscribe before the first fetch so no upsert/remove between pages is missed.
  try {
    unsubscribeUpdates = workspaces.subscribe((update) => {
      if (disposed) return;
      if (update.kind === "upsert") {
        if (update.workspace.archivingAt) {
          removeRegistration(update.workspace.id);
        } else {
          ensureRegistration(update.workspace.id);
        }
      } else if (update.kind === "remove") {
        removeRegistration(update.id);
      }
    });
  } catch {
    unsubscribeUpdates = null;
  }

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (unsubscribeUpdates) {
      try {
        unsubscribeUpdates();
      } catch {
        // Ignore listener teardown failures.
      }
      unsubscribeUpdates = null;
    }
    const subscription = ownedSubscription;
    ownedSubscription = null;
    if (subscription) {
      try {
        void subscription.release().catch(() => {});
      } catch {
        // Ignore subscription release failures.
      }
    }
    for (const workspaceId of [...registrations.keys()]) {
      removeRegistration(workspaceId);
    }
  };

  void (async () => {
    try {
      let cursor: string | undefined;
      const maxPages = 20;
      for (let page = 0; page < maxPages; page += 1) {
        if (disposed) return;
        // Only the first page opens the owned subscription; passing `subscribe` again would
        // create an additional observation per page (the SDK assigns ids itself and rejects
        // caller-supplied subscriptionId), so later pages are plain cursor fetches.
        const result =
          page === 0
            ? await workspaces.list({ subscribe: {}, page: { limit: 200 } })
            : await workspaces.list({ page: { limit: 200, cursor } });
        if (!ownedSubscription && result.subscription) {
          ownedSubscription = result.subscription;
        }
        if (disposed) return;
        for (const workspace of result.entries) {
          if (workspace.archivingAt) {
            removeRegistration(workspace.id);
          } else {
            ensureRegistration(workspace.id);
          }
        }
        const nextCursor = result.pageInfo.nextCursor;
        if (!result.pageInfo.hasMore || !nextCursor) break;
        cursor = nextCursor;
      }
    } catch {
      // Fetch failures leave whatever the subscription already delivered registered.
    } finally {
      if (disposed) {
        const subscription = ownedSubscription;
        ownedSubscription = null;
        if (subscription) {
          try {
            void subscription.release().catch(() => {});
          } catch {
            // Ignore subscription release failures.
          }
        }
        for (const workspaceId of [...registrations.keys()]) {
          removeRegistration(workspaceId);
        }
      }
    }
  })();

  return dispose;
}