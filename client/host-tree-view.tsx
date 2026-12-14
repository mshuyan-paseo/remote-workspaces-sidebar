import type { PluginAgentSnapshot, PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import {
  type AgentRef,
  type PluginHostSummary,
  type PluginSidebarViewController,
  type PluginSidebarViewProps,
  type ProjectRef,
  type WorkspaceRef,
  getPaseoClient,
  useAgents,
  useHosts,
  usePaseo,
  useProject,
  useProjects,
  useRpc,
  useSettings,
  useWorkspace,
  useWorkspaces,
} from "@getpaseo/plugin/client";
import { Icon, ProjectIcon, TextInput, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { executeProjectRemoval, formatProjectRemovalError } from "./project-removal.ts";
import { type PreferenceSync, createPreferenceSync } from "./preference-sync.ts";
import { type ProjectListReadiness, createProjectListReadiness } from "./project-list-readiness.ts";
import { makeScaleSize, TextScaleContext, useScaleSize } from "./text-scale.ts";
import {
  ActivityIndicator,
  type GestureResponderEvent,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { removeProjectRpc } from "../shared/contracts.ts";
import {
  type AnchorRect,
  AnchorCompactButton,
  AnchorMenu,
  AnchorMenuDivider,
  AnchorMenuItem,
} from "./anchor-menu.tsx";
import {
  type CollapseKeyScope,
  type HostTreePreferences,
  type PreferenceChange,
  buildCollapseKeyScope,
  defaultHostTreePreferences,
  hostTreePreferences,
  pruneCollapsedKeys,
  textScaleFor,
} from "../shared/preferences.ts";
import {
  STATUS_GROUP_ORDER,
  type CrossHostCollabSummary,
  type HostSummaryLike,
  type IndicatorVisual,
  type ParentCrossHostActivity,
  type ProjectSectionModel,
  type StatusSectionModel,
  type WorkspaceBadgeKind,
  type WorkspaceIndicator,
  WORKSPACE_TITLE_MIN_WIDTH,
  assembleHostTree,
  assembleStatusSections,
  compareWorkspaceSnapshots,
  decodeAgentLineageEntries,
  decodeProjectGroupMeta,
  deriveCrossHostRelationships,
  encodeAgentLineageMeta,
  hostEmptyProjectsLabel,
  hostStatusLabel,
  indicatorColor,
  indicatorHostIds,
  indicatorVisual,
  isHostOnline,
  isVisibleWorkspace,
  matchesProjectQuery,
  matchesWorkspaceQuery,
  mergeWorkspaceIndicator,
  parseSearchTerms,
  partitionWorkspaceGroups,
  resolveWorkspaceStatusDisplay,
  workspaceBadgePlan,
  workspaceDisplayTitle,
  workspaceGroupKeys,
} from "./tree-model.ts";

type MenuAction =
  | {
      target: "workspace";
      kind: "menu";
      ref: WorkspaceRef;
      anchor: AnchorRect;
      crossHostCollab?: CrossHostCollabSummary;
      parentCrossHostActivity?: ParentCrossHostActivity;
    }
  | { target: "workspace"; kind: "rename"; ref: WorkspaceRef; draft: string; anchor: AnchorRect }
  | { target: "workspace"; kind: "archive"; ref: WorkspaceRef; anchor: AnchorRect }
  | {
      target: "project";
      kind: "menu";
      ref: ProjectRef;
      workspaceCount: number;
      hostOnline: boolean;
      anchor: AnchorRect;
    }
  | {
      target: "project";
      kind: "remove";
      ref: ProjectRef;
      workspaceCount: number;
      hostOnline: boolean;
      anchor: AnchorRect;
      errorMessage?: string;
    };

function measureTriggerAnchor(
  triggerView: View | null,
  event: GestureResponderEvent | undefined,
  onMeasured: (anchor: AnchorRect) => void,
): void {
  const pageX = event?.nativeEvent?.pageX;
  const pageY = event?.nativeEvent?.pageY;
  const fallback = (): AnchorRect => ({
    x: Math.max(8, (typeof pageX === "number" ? pageX : 220) - 12),
    y: Math.max(8, (typeof pageY === "number" ? pageY : 120) - 12),
    width: 24,
    height: 24,
  });

  if (triggerView && typeof triggerView.measureInWindow === "function") {
    triggerView.measureInWindow((x, y, width, height) => {
      if (width > 0 && height > 0) {
        onMeasured({ x, y, width, height });
      } else {
        onMeasured(fallback());
      }
    });
    return;
  }
  onMeasured(fallback());
}

function StatusGlyph({
  indicator,
  theme,
  size = "row",
}: {
  indicator: WorkspaceIndicator;
  theme: PluginSidebarViewProps["theme"];
  size?: "row" | "header";
}) {
  const fs = useScaleSize();
  const visual = indicatorVisual(indicator, theme.colors);
  const boxSize = size === "row" ? Math.max(16, fs(16)) : Math.max(14, fs(14));
  const iconSize = size === "row" ? Math.max(13, fs(13)) : Math.max(11, fs(11));

  let content;
  switch (visual.glyphKind) {
    case "spinner": {
      const scale =
        size === "row"
          ? Math.min(0.85, Math.max(0.64, fs(14) / 20))
          : Math.min(0.76, Math.max(0.56, fs(12) / 20));
      content = (
        <ActivityIndicator
          size="small"
          color={visual.color}
          style={{ transform: [{ scale }] }}
        />
      );
      break;
    }
    case "warning":
      content = <Icon name="AlertCircle" size={iconSize} color={visual.color} />;
      break;
    case "waiting":
      // Static clock: waiting is idle-by-design, unlike the running spinner.
      content = <Icon name="Clock" size={iconSize} color={visual.color} />;
      break;
    case "error":
      content = (
        <View
          style={{
            width: iconSize,
            height: iconSize,
            borderRadius: iconSize / 2,
            backgroundColor: visual.color,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon
            name="X"
            size={Math.max(8, Math.round(iconSize * 0.65))}
            color="#FFFFFF"
          />
        </View>
      );
      break;
    case "attention":
      content = (
        <View
          style={{
            width: iconSize,
            height: iconSize,
            borderRadius: iconSize / 2,
            backgroundColor: visual.color,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon
            name="Check"
            size={Math.max(8, Math.round(iconSize * 0.65))}
            color="#FFFFFF"
          />
        </View>
      );
      break;
    case "done":
      content = (
        <View style={{ opacity: visual.iconOpacity }}>
          <Icon
            name="Check"
            size={Math.max(11, iconSize - 1)}
            color={visual.color}
          />
        </View>
      );
      break;
  }

  return (
    <View
      style={{
        width: boxSize,
        height: boxSize,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      {content}
    </View>
  );
}

function StatusBadge({
  label,
  visual,
}: {
  label: string;
  visual: IndicatorVisual;
}) {
  const fs = useScaleSize();
  return (
    <View
      style={{
        flexShrink: 0,
        borderWidth: 1,
        borderRadius: 999,
        paddingHorizontal: 6,
        paddingVertical: 1,
        backgroundColor: visual.badgeBackground,
        borderColor: visual.badgeBorder,
      }}
    >
      <Text
        numberOfLines={1}
        style={{
          fontSize: fs(10),
          lineHeight: fs(13),
          fontWeight: "600",
          color: visual.color,
        }}
      >
        {label}
      </Text>
    </View>
  );
}

/** Solid "协作 N" / "子任务 N" chip that opens the related cross-host session. */
function ActivityBadge({
  label,
  accessibilityLabel,
  color,
  theme,
  onPress,
}: {
  label: string;
  accessibilityLabel: string;
  color: string;
  theme: PluginSidebarViewProps["theme"];
  onPress: () => void;
}) {
  const fs = useScaleSize();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={{ flexShrink: 0 }}
    >
      <View
        style={{
          borderWidth: 1,
          borderRadius: 999,
          paddingHorizontal: 6,
          paddingVertical: 1,
          backgroundColor: color,
          borderColor: color,
        }}
      >
        <Text
          numberOfLines={1}
          style={{
            fontSize: fs(10),
            lineHeight: fs(13),
            fontWeight: "600",
            color: theme.colors.accentForeground,
          }}
        >
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

function WorkspaceRow({
  reference,
  active,
  compact,
  theme,
  navigation,
  onOpenMenu,
  hostLabelMap,
  crossHostCollab,
  parentCrossHostActivity,
  showStatusFallback = false,
  hideRedundantBadge = false,
}: {
  reference: WorkspaceRef;
  active: boolean;
  compact: boolean;
  theme: PluginSidebarViewProps["theme"];
  navigation: PluginSidebarViewProps["navigation"];
  onOpenMenu: (ref: WorkspaceRef, anchor: AnchorRect) => void;
  hostLabelMap?: ReadonlyMap<string, string>;
  crossHostCollab?: CrossHostCollabSummary;
  parentCrossHostActivity?: ParentCrossHostActivity;
  showStatusFallback?: boolean;
  hideRedundantBadge?: boolean;
}) {
  const fs = useScaleSize();
  const menuTriggerRef = useRef<View>(null);
  const workspace = useWorkspace(reference);
  if (!workspace) return null;

  const title = workspaceDisplayTitle(workspace);
  const effectiveIndicator = mergeWorkspaceIndicator(
    workspace.indicator,
    parentCrossHostActivity?.indicator,
  );
  const elevatedByCrossHost =
    Boolean(parentCrossHostActivity && parentCrossHostActivity.count > 0) &&
    effectiveIndicator !== workspace.indicator;
  const crossHostStatusLabel = elevatedByCrossHost
    ? effectiveIndicator === "needs_input"
      ? "跨主机待确认"
      : "跨主机运行中"
    : null;
  const visual = indicatorVisual(effectiveIndicator, theme.colors);
  const { badgeLabel, metaStatusLabel } = resolveWorkspaceStatusDisplay({
    indicator: effectiveIndicator,
    indicatorLabel: crossHostStatusLabel ?? workspace.indicatorLabel,
    showStatusFallback,
    hideRedundantBadge,
  });
  const diffText =
    workspace.diffStat && (workspace.diffStat.additions > 0 || workspace.diffStat.deletions > 0)
      ? `+${workspace.diffStat.additions} -${workspace.diffStat.deletions}`
      : null;
  const contextLabel = hostLabelMap
    ? `${hostLabelMap.get(workspace.hostId) ?? workspace.hostId} · ${workspace.projectDisplayName}`
    : null;
  const metaParts = [contextLabel, workspace.branch, diffText, metaStatusLabel].filter(Boolean);
  // Narrow sidebars: keep the title readable by moving activity badges to the
  // meta line once the title row would hold more than two badges.
  const badgePlan = workspaceBadgePlan({
    statusBadge: Boolean(badgeLabel),
    background: Boolean(workspace.background),
    collab: Boolean(crossHostCollab && crossHostCollab.count > 0),
    parent: Boolean(parentCrossHostActivity && parentCrossHostActivity.count > 0),
  });
  const onMetaLine = (kind: WorkspaceBadgeKind) => badgePlan.metaRow.includes(kind);
  const collabBadge =
    crossHostCollab && crossHostCollab.count > 0 ? (
      <ActivityBadge
        label={`协作 ${crossHostCollab.count}`}
        accessibilityLabel={`打开跨主机协作会话 ${crossHostCollab.count} 个`}
        color={indicatorColor(crossHostCollab.indicator, theme.colors)}
        theme={theme}
        onPress={() => navigation.openAgent(crossHostCollab.agentRef)}
      />
    ) : null;
  const parentBadge =
    parentCrossHostActivity && parentCrossHostActivity.count > 0 ? (
      <ActivityBadge
        label={`子任务 ${parentCrossHostActivity.count}`}
        accessibilityLabel={`打开运行中的跨主机子会话 ${parentCrossHostActivity.count} 个`}
        color={indicatorColor(parentCrossHostActivity.indicator, theme.colors)}
        theme={theme}
        onPress={() => navigation.openAgent(parentCrossHostActivity.agentRef)}
      />
    ) : null;

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        minHeight: compact ? 36 : 28,
        paddingLeft: 10,
        paddingRight: 6,
        borderRadius: 6,
        backgroundColor: active ? theme.colors.surface2 : visual.rowTint,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`打开工作区 ${title}，${badgeLabel ?? metaStatusLabel ?? visual.label}`}
        onPress={() => navigation.openWorkspace(reference)}
        onLongPress={(event) =>
          measureTriggerAnchor(menuTriggerRef.current, event, (anchor) =>
            onOpenMenu(reference, anchor),
          )
        }
        style={{
          flex: 1,
          flexDirection: "row",
          alignItems: "center",
          gap: 7,
          paddingVertical: compact ? 6 : 4,
          minWidth: 0,
        }}
      >
        <StatusGlyph indicator={effectiveIndicator} theme={theme} size="row" />
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            {Boolean(workspace.pinnedAt) && (
              <Icon name="Pin" size={fs(11)} color={theme.colors.accent} />
            )}
            <Text
              numberOfLines={1}
              style={{
                flex: 1,
                // Never let badges squeeze the title below a readable width.
                minWidth: fs(WORKSPACE_TITLE_MIN_WIDTH),
                fontSize: fs(12),
                lineHeight: fs(16),
                fontWeight: active ? "600" : visual.isActive ? "500" : "400",
                color: theme.colors.foreground,
              }}
            >
              {title}
            </Text>
            {workspace.background && (
              <View
                style={{
                  flexShrink: 0,
                  borderWidth: 1,
                  borderRadius: 999,
                  paddingHorizontal: 5,
                  paddingVertical: 1,
                  backgroundColor: theme.colors.surface2,
                  borderColor: theme.colors.border,
                }}
              >
                <Text
                  numberOfLines={1}
                  style={{
                    fontSize: fs(10),
                    lineHeight: fs(13),
                    fontWeight: "600",
                    color: theme.colors.foregroundMuted,
                  }}
                >
                  后台
                </Text>
              </View>
            )}
          </View>
          {(metaParts.length > 0 || badgePlan.metaRow.length > 0) && (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
              {metaParts.length > 0 && (
                <Text
                  numberOfLines={1}
                  style={{
                    flexShrink: 1,
                    minWidth: 0,
                    fontSize: fs(11),
                    lineHeight: fs(14),
                    color: theme.colors.foregroundMuted,
                  }}
                >
                  {metaParts.join(" · ")}
                </Text>
              )}
              {onMetaLine("collab") && collabBadge}
              {onMetaLine("parent") && parentBadge}
            </View>
          )}
        </View>
        {badgeLabel && <StatusBadge label={badgeLabel} visual={visual} />}
      </Pressable>
      {badgePlan.titleRow.includes("collab") && collabBadge}
      {badgePlan.titleRow.includes("parent") && parentBadge}
      <View ref={menuTriggerRef} collapsable={false}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`工作区操作 ${title}`}
          onPress={(event) =>
            measureTriggerAnchor(menuTriggerRef.current, event, (anchor) =>
              onOpenMenu(reference, anchor),
            )
          }
          hitSlop={6}
          style={{
            padding: 4,
            borderRadius: 4,
          }}
        >
          <Icon name="MoreHorizontal" size={fs(14)} color={theme.colors.foregroundMuted} />
        </Pressable>
      </View>
    </View>
  );
}

function CountBadge({
  activeCount,
  totalCount,
  indicator,
  theme,
}: {
  activeCount: number;
  totalCount: number;
  indicator: WorkspaceIndicator;
  theme: PluginSidebarViewProps["theme"];
}) {
  const fs = useScaleSize();
  if (activeCount <= 0) {
    return <Text style={{ fontSize: fs(11), color: theme.colors.foregroundMuted }}>{totalCount}</Text>;
  }
  const activeColor =
    indicator === "done" ? theme.colors.accent : indicatorColor(indicator, theme.colors);
  return (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <Text style={{ fontSize: fs(11), fontWeight: "600", color: activeColor }}>
        {activeCount}
      </Text>
      <Text style={{ fontSize: fs(11), color: theme.colors.foregroundMuted }}>
        /{totalCount}
      </Text>
    </View>
  );
}

function ProjectSection({
  section,
  collapsed,
  searching,
  hostOnline,
  activeWorkspaceKey,
  compact,
  theme,
  navigation,
  crossHostCollabByWorkspace,
  parentActivityByWorkspace,
  onToggle,
  onOpenWorkspaceMenu,
  onOpenProjectMenu,
}: {
  section: ProjectSectionModel;
  collapsed: boolean;
  searching: boolean;
  hostOnline: boolean;
  activeWorkspaceKey: string | null;
  compact: boolean;
  theme: PluginSidebarViewProps["theme"];
  navigation: PluginSidebarViewProps["navigation"];
  crossHostCollabByWorkspace: ReadonlyMap<string, CrossHostCollabSummary>;
  parentActivityByWorkspace: ReadonlyMap<string, ParentCrossHostActivity>;
  onToggle: (projectKey: string) => void;
  onOpenWorkspaceMenu: (ref: WorkspaceRef, anchor: AnchorRect) => void;
  onOpenProjectMenu: (
    ref: ProjectRef,
    workspaceCount: number,
    hostOnline: boolean,
    anchor: AnchorRect,
  ) => void;
}) {
  const fs = useScaleSize();
  const menuTriggerRef = useRef<View>(null);
  const project = useProject(section.projectRef);
  const displayName = project?.displayName ?? section.fallbackDisplayName ?? section.projectRef.id;
  if (!project && !section.fallbackDisplayName) return null;

  const expanded = searching || !collapsed;

  return (
    <View style={{ marginBottom: 2 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          minHeight: compact ? 34 : 28,
          paddingLeft: 8,
          paddingRight: 6,
          borderRadius: 6,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`切换项目 ${displayName}${section.activeCount > 0 ? `，${section.activeCount} 活跃，共 ${section.workspaceRefs.length} 个` : `，共 ${section.workspaceRefs.length} 个`}`}
          onPress={() => onToggle(section.projectRef.key)}
          style={{
            flex: 1,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingVertical: 4,
            minWidth: 0,
          }}
        >
          <Icon
            name={expanded ? "ChevronDown" : "ChevronRight"}
            size={fs(12)}
            color={theme.colors.foregroundMuted}
          />
          <StatusGlyph indicator={section.indicator} theme={theme} size="header" />
          {project && (
            <ProjectIcon project={section.projectRef} displayName={displayName} size={fs(15)} />
          )}
          <Text
            numberOfLines={1}
            style={{
              flex: 1,
              fontSize: fs(12),
              lineHeight: fs(16),
              fontWeight: "600",
              color: theme.colors.foreground,
            }}
          >
            {displayName}
          </Text>
          <CountBadge
            activeCount={section.activeCount}
            totalCount={section.workspaceRefs.length}
            indicator={section.indicator}
            theme={theme}
          />
        </Pressable>
        {project && hostOnline && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`在 ${displayName} 新建工作区`}
            onPress={() => navigation.openProject(section.projectRef)}
            hitSlop={6}
            style={{ padding: 4, borderRadius: 4 }}
          >
            <Icon name="Plus" size={fs(13)} color={theme.colors.foregroundMuted} />
          </Pressable>
        )}
        {project && (
          <View ref={menuTriggerRef} collapsable={false}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`项目操作 ${displayName}`}
              onPress={(event) =>
                measureTriggerAnchor(menuTriggerRef.current, event, (anchor) =>
                  onOpenProjectMenu(
                    section.projectRef,
                    section.workspaceRefs.length,
                    hostOnline,
                    anchor,
                  ),
                )
              }
              hitSlop={6}
              style={{ padding: 4, borderRadius: 4 }}
            >
              <Icon name="MoreHorizontal" size={fs(13)} color={theme.colors.foregroundMuted} />
            </Pressable>
          </View>
        )}
      </View>

      {expanded && section.workspaceRefs.length > 0 && (
        <View
          style={{
            marginLeft: 14,
            paddingLeft: 6,
            borderLeftWidth: 1,
            borderLeftColor: theme.colors.border,
          }}
        >
          {section.workspaceRefs.map((wsRef) => (
            <WorkspaceRow
              key={wsRef.key}
              reference={wsRef}
              active={activeWorkspaceKey === wsRef.key}
              compact={compact}
              theme={theme}
              navigation={navigation}
              onOpenMenu={onOpenWorkspaceMenu}
              crossHostCollab={crossHostCollabByWorkspace.get(wsRef.key)}
              parentCrossHostActivity={parentActivityByWorkspace.get(wsRef.key)}
            />
          ))}
        </View>
      )}
    </View>
  );
}

function PinnedSection({
  pinnedRefs,
  activeCount,
  indicator,
  collapsed,
  searching,
  hostLabelMap,
  activeWorkspaceKey,
  compact,
  theme,
  navigation,
  crossHostCollabByWorkspace,
  parentActivityByWorkspace,
  onToggle,
  onOpenWorkspaceMenu,
}: {
  pinnedRefs: readonly WorkspaceRef[];
  activeCount: number;
  indicator: WorkspaceIndicator;
  collapsed: boolean;
  searching: boolean;
  hostLabelMap: ReadonlyMap<string, string>;
  activeWorkspaceKey: string | null;
  compact: boolean;
  theme: PluginSidebarViewProps["theme"];
  navigation: PluginSidebarViewProps["navigation"];
  crossHostCollabByWorkspace: ReadonlyMap<string, CrossHostCollabSummary>;
  parentActivityByWorkspace: ReadonlyMap<string, ParentCrossHostActivity>;
  onToggle: () => void;
  onOpenWorkspaceMenu: (ref: WorkspaceRef, anchor: AnchorRect) => void;
}) {
  const fs = useScaleSize();
  if (pinnedRefs.length === 0) return null;
  const expanded = searching || !collapsed;
  return (
    <View style={{ marginBottom: 4 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`切换置顶分组${activeCount > 0 ? `，${activeCount} 活跃，共 ${pinnedRefs.length} 个` : `，共 ${pinnedRefs.length} 个`}`}
        onPress={onToggle}
        style={{
          flexDirection: "row",
          alignItems: "center",
          minHeight: compact ? 34 : 28,
          paddingHorizontal: 8,
          gap: 6,
        }}
      >
        <Icon
          name={expanded ? "ChevronDown" : "ChevronRight"}
          size={fs(12)}
          color={theme.colors.foregroundMuted}
        />
        <Icon name="Pin" size={fs(12)} color={theme.colors.accent} />
        <Text
          numberOfLines={1}
          style={{
            flex: 1,
            fontSize: fs(12),
            lineHeight: fs(16),
            fontWeight: "600",
            color: theme.colors.foreground,
          }}
        >
          置顶
        </Text>
        <CountBadge
          activeCount={activeCount}
          totalCount={pinnedRefs.length}
          indicator={indicator}
          theme={theme}
        />
      </Pressable>
      {expanded && (
        <View
          style={{
            marginLeft: 10,
            paddingLeft: 6,
            borderLeftWidth: 1,
            borderLeftColor: theme.colors.border,
          }}
        >
          {pinnedRefs.map((wsRef) => (
            <WorkspaceRow
              key={`pinned:${wsRef.key}`}
              reference={wsRef}
              active={activeWorkspaceKey === wsRef.key}
              compact={compact}
              theme={theme}
              navigation={navigation}
              onOpenMenu={onOpenWorkspaceMenu}
              hostLabelMap={hostLabelMap}
              crossHostCollab={crossHostCollabByWorkspace.get(wsRef.key)}
              parentCrossHostActivity={parentActivityByWorkspace.get(wsRef.key)}
              showStatusFallback
            />
          ))}
        </View>
      )}
    </View>
  );
}

function StatusSection({
  section,
  collapsed,
  searching,
  hostLabelMap,
  activeWorkspaceKey,
  compact,
  theme,
  navigation,
  crossHostCollabByWorkspace,
  parentActivityByWorkspace,
  onToggle,
  onOpenWorkspaceMenu,
}: {
  section: StatusSectionModel;
  collapsed: boolean;
  searching: boolean;
  hostLabelMap: ReadonlyMap<string, string>;
  activeWorkspaceKey: string | null;
  compact: boolean;
  theme: PluginSidebarViewProps["theme"];
  navigation: PluginSidebarViewProps["navigation"];
  crossHostCollabByWorkspace: ReadonlyMap<string, CrossHostCollabSummary>;
  parentActivityByWorkspace: ReadonlyMap<string, ParentCrossHostActivity>;
  onToggle: (groupKey: string) => void;
  onOpenWorkspaceMenu: (ref: WorkspaceRef, anchor: AnchorRect) => void;
}) {
  const fs = useScaleSize();
  const expanded = searching || !collapsed;
  const dotColor = indicatorColor(section.indicator, theme.colors);
  const activeStatus = section.indicator !== "done";
  return (
    <View style={{ marginBottom: 4 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`切换状态 ${section.label}`}
        onPress={() => onToggle(section.groupKey)}
        style={{
          flexDirection: "row",
          alignItems: "center",
          minHeight: compact ? 34 : 28,
          paddingHorizontal: 8,
          gap: 6,
        }}
      >
        <Icon
          name={expanded ? "ChevronDown" : "ChevronRight"}
          size={fs(12)}
          color={theme.colors.foregroundMuted}
        />
        <StatusGlyph indicator={section.indicator} theme={theme} size="header" />
        <Text
          numberOfLines={1}
          style={{
            flex: 1,
            fontSize: fs(12),
            lineHeight: fs(16),
            fontWeight: "600",
            color: theme.colors.foreground,
          }}
        >
          {section.label}
        </Text>
        <Text
          style={{
            fontSize: fs(11),
            fontWeight: activeStatus ? "600" : "400",
            color: activeStatus ? dotColor : theme.colors.foregroundMuted,
          }}
        >
          {section.workspaceRefs.length}
        </Text>
      </Pressable>
      {expanded && (
        <View
          style={{
            marginLeft: 10,
            paddingLeft: 6,
            borderLeftWidth: 1,
            borderLeftColor: theme.colors.border,
          }}
        >
          {section.workspaceRefs.map((wsRef) => (
            <WorkspaceRow
              key={wsRef.key}
              reference={wsRef}
              active={activeWorkspaceKey === wsRef.key}
              compact={compact}
              theme={theme}
              navigation={navigation}
              onOpenMenu={onOpenWorkspaceMenu}
              hostLabelMap={hostLabelMap}
              crossHostCollab={crossHostCollabByWorkspace.get(wsRef.key)}
              parentCrossHostActivity={parentActivityByWorkspace.get(wsRef.key)}
              hideRedundantBadge
            />
          ))}
        </View>
      )}
    </View>
  );
}

function HostHeader({
  host,
  workspaceCount,
  activeCount,
  indicator,
  expanded,
  compact,
  theme,
  onToggle,
}: {
  host: HostSummaryLike;
  workspaceCount: number;
  activeCount: number;
  indicator: WorkspaceIndicator;
  expanded: boolean;
  compact: boolean;
  theme: PluginSidebarViewProps["theme"];
  onToggle: () => void;
}) {
  const fs = useScaleSize();
  const online = isHostOnline(host);
  const statusLabel = hostStatusLabel(host.status);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`主机 ${host.label}${activeCount > 0 ? `，${activeCount} 活跃，共 ${workspaceCount} 个` : `，共 ${workspaceCount} 个`}`}
      onPress={onToggle}
      style={{
        flexDirection: "row",
        alignItems: "center",
        minHeight: compact ? 34 : 28,
        paddingHorizontal: 8,
        gap: 6,
      }}
    >
      <Icon
        name={expanded ? "ChevronDown" : "ChevronRight"}
        size={fs(12)}
        color={theme.colors.foregroundMuted}
      />
      <Icon
        name="Server"
        size={fs(13)}
        color={online ? theme.colors.foreground : theme.colors.foregroundMuted}
      />
      <Text
        numberOfLines={1}
        style={{
          flex: 1,
          fontSize: fs(12),
          lineHeight: fs(16),
          fontWeight: "600",
          color: online ? theme.colors.foreground : theme.colors.foregroundMuted,
        }}
      >
        {host.label}
      </Text>
      {statusLabel && (
        <Text style={{ fontSize: fs(11), color: theme.colors.foregroundMuted }}>
          {statusLabel}
        </Text>
      )}
      <CountBadge
        activeCount={activeCount}
        totalCount={workspaceCount}
        indicator={indicator}
        theme={theme}
      />
    </Pressable>
  );
}

function AnchoredActionMenu({
  action,
  theme,
  navigation,
  onChangeAction,
  onClose,
}: {
  action: MenuAction;
  theme: PluginSidebarViewProps["theme"];
  navigation: PluginSidebarViewProps["navigation"];
  onChangeAction: (next: MenuAction) => void;
  onClose: () => void;
}) {
  if (action.target === "project") {
    return (
      <ProjectPopoverMenu
        action={action}
        theme={theme}
        onChangeAction={onChangeAction}
        onClose={onClose}
      />
    );
  }
  return (
    <WorkspacePopoverMenu
      action={action}
      theme={theme}
      navigation={navigation}
      onChangeAction={onChangeAction}
      onClose={onClose}
    />
  );
}

function WorkspacePopoverMenu({
  action,
  theme,
  navigation,
  onChangeAction,
  onClose,
}: {
  action: Extract<MenuAction, { target: "workspace" }>;
  theme: PluginSidebarViewProps["theme"];
  navigation: PluginSidebarViewProps["navigation"];
  onChangeAction: (next: MenuAction) => void;
  onClose: () => void;
}) {
  const fs = useScaleSize();
  const paseo = usePaseo();
  const toast = useToast();
  const workspace = useWorkspace(action.ref);
  const [busy, setBusy] = useState(false);

  if (!workspace) return null;

  const title = workspaceDisplayTitle(workspace);
  const pinned = Boolean(workspace.pinnedAt);

  const runAction = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const width = action.kind === "rename" ? 244 : action.kind === "archive" ? 232 : 184;
  const extraMenuItems =
    action.kind === "menu"
      ? (action.crossHostCollab && action.crossHostCollab.count > 0 ? 1 : 0) +
        (action.parentCrossHostActivity && action.parentCrossHostActivity.count > 0 ? 1 : 0)
      : 0;
  const estimatedHeight =
    action.kind === "rename"
      ? 128
      : action.kind === "archive"
        ? 124
        : (workspace.branch ? 186 : 150) + extraMenuItems * 32;

  return (
    <AnchorMenu
      anchor={action.anchor}
      width={width}
      estimatedHeight={estimatedHeight}
      busy={busy}
      theme={theme}
      onClose={onClose}
    >
      {action.kind === "menu" && (
        <View>
          {action.crossHostCollab && action.crossHostCollab.count > 0 && (
            <AnchorMenuItem
              icon="Users"
              label={`打开跨主机协作 (${action.crossHostCollab.count})`}
              color={theme.colors.foreground}
              theme={theme}
              disabled={busy}
              onPress={() => {
                navigation.openAgent(action.crossHostCollab!.agentRef);
                onClose();
              }}
            />
          )}
          {action.parentCrossHostActivity && action.parentCrossHostActivity.count > 0 && (
            <AnchorMenuItem
              icon="Activity"
              label={`打开运行中的子会话 (${action.parentCrossHostActivity.count})`}
              color={theme.colors.foreground}
              theme={theme}
              disabled={busy}
              onPress={() => {
                navigation.openAgent(action.parentCrossHostActivity!.agentRef);
                onClose();
              }}
            />
          )}
          <AnchorMenuItem
            icon={pinned ? "PinOff" : "Pin"}
            label={pinned ? "取消置顶" : "置顶工作区"}
            color={theme.colors.foreground}
            theme={theme}
            disabled={busy}
            onPress={() =>
              void runAction(async () => {
                await paseo.workspaces.ref(action.ref).setPinned(!pinned);
                toast.show(pinned ? "已取消置顶" : "已置顶", { variant: "success" });
              })
            }
          />
          <AnchorMenuItem
            icon="Pencil"
            label="重命名"
            color={theme.colors.foreground}
            theme={theme}
            disabled={busy}
            onPress={() =>
              onChangeAction({
                target: "workspace",
                kind: "rename",
                ref: action.ref,
                draft: title,
                anchor: action.anchor,
              })
            }
          />
          <AnchorMenuItem
            icon="Copy"
            label="复制路径"
            color={theme.colors.foreground}
            theme={theme}
            disabled={busy}
            onPress={() =>
              void runAction(async () => {
                await copyText(workspace.directory);
                toast.show("已复制工作区路径", { variant: "success" });
              })
            }
          />
          {Boolean(workspace.branch) && (
            <AnchorMenuItem
              icon="GitBranch"
              label="复制分支名"
              color={theme.colors.foreground}
              theme={theme}
              disabled={busy}
              onPress={() =>
                void runAction(async () => {
                  await copyText(workspace.branch!);
                  toast.show("已复制分支名", { variant: "success" });
                })
              }
            />
          )}
          <AnchorMenuDivider theme={theme} />
          <AnchorMenuItem
            icon="Archive"
            label="归档工作区"
            color={theme.colors.statusDanger}
            theme={theme}
            disabled={busy}
            onPress={() =>
              onChangeAction({
                target: "workspace",
                kind: "archive",
                ref: action.ref,
                anchor: action.anchor,
              })
            }
          />
        </View>
      )}

      {action.kind === "rename" && (
        <View style={{ padding: 6, gap: 8 }}>
          <Text
            numberOfLines={1}
            style={{ fontSize: fs(12), fontWeight: "600", color: theme.colors.foreground }}
          >
            重命名工作区
          </Text>
          <TextInput
            value={action.draft}
            onChangeText={(text) => onChangeAction({ ...action, draft: text })}
            placeholder="输入新名称（留空则恢复默认）"
            placeholderTextColor={theme.colors.foregroundMuted}
            editable={!busy}
            style={{
              borderWidth: 1,
              borderColor: theme.colors.border,
              borderRadius: 6,
              paddingHorizontal: 8,
              paddingVertical: 6,
              fontSize: fs(12),
              color: theme.colors.foreground,
              backgroundColor: theme.colors.surface1,
            }}
          />
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 6 }}>
            <AnchorCompactButton
              label="取消"
              borderColor={theme.colors.border}
              backgroundColor="transparent"
              textColor={theme.colors.foreground}
              disabled={busy}
              onPress={onClose}
            />
            <AnchorCompactButton
              label={busy ? "保存中..." : "保存"}
              borderColor={theme.colors.accent}
              backgroundColor={theme.colors.accent}
              textColor={theme.colors.accentForeground}
              disabled={busy}
              onPress={() =>
                void runAction(async () => {
                  const next = action.draft.trim();
                  await paseo.workspaces.ref(action.ref).setTitle(next || null);
                  toast.show("名称已更新", { variant: "success" });
                })
              }
            />
          </View>
        </View>
      )}

      {action.kind === "archive" && (
        <View style={{ padding: 6, gap: 8 }}>
          <Text
            numberOfLines={2}
            style={{ fontSize: fs(12), fontWeight: "600", color: theme.colors.foreground }}
          >
            归档「{title}」？
          </Text>
          <Text style={{ fontSize: fs(11), lineHeight: fs(15), color: theme.colors.foregroundMuted }}>
            归档后从侧边栏隐藏，不删除磁盘文件夹。
          </Text>
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 6 }}>
            <AnchorCompactButton
              label="取消"
              borderColor={theme.colors.border}
              backgroundColor="transparent"
              textColor={theme.colors.foreground}
              disabled={busy}
              onPress={onClose}
            />
            <AnchorCompactButton
              label={busy ? "归档中..." : "确认归档"}
              borderColor={theme.colors.statusDanger}
              backgroundColor={theme.colors.statusDanger}
              textColor={theme.colors.accentForeground}
              disabled={busy}
              onPress={() =>
                void runAction(async () => {
                  const result = await paseo.workspaces.ref(action.ref).archive();
                  if (result.error) throw new Error(result.error);
                  if (!result.archivedAt) throw new Error("主机未确认工作区归档");
                  toast.show("已归档工作区", { variant: "success" });
                })
              }
            />
          </View>
        </View>
      )}
    </AnchorMenu>
  );
}

function ProjectPopoverMenu({
  action,
  theme,
  onChangeAction,
  onClose,
}: {
  action: Extract<MenuAction, { target: "project" }>;
  theme: PluginSidebarViewProps["theme"];
  onChangeAction: (next: MenuAction) => void;
  onClose: () => void;
}) {
  const fs = useScaleSize();
  const toast = useToast();
  const project = useProject(action.ref);
  const removeProject = useRpc(removeProjectRpc);
  // Live hosts feed the offline-host diagnostic; the hook is read here so the
  // parent props stay unchanged for older callers.
  const hosts = useHosts();
  // Removal re-reads host status on every round, so hand it the latest list lazily.
  const hostsRef = useRef(hosts);
  hostsRef.current = hosts;
  const [busy, setBusy] = useState(false);
  const [retrying, setRetrying] = useState(false);
  // Async RPC callbacks must not touch state or props after the popover closes.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  if (!project) return null;

  const width = action.kind === "remove" ? 244 : 184;
  // Error state needs room for a multi-line Chinese diagnostic plus the CLI copy row.
  const estimatedHeight =
    action.kind === "remove" ? (action.errorMessage ? 268 : 140) : 84;
  const cliDeleteCommand = `paseo project delete ${action.ref.id}`;

  const handleCopyPath = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await copyText(project.rootPath);
      if (!mountedRef.current) return;
      toast.show("已复制项目路径", { variant: "success" });
      onClose();
    } catch (err) {
      if (!mountedRef.current) return;
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleCopyCliCommand = async () => {
    if (busy) return;
    try {
      await copyText(cliDeleteCommand);
      if (!mountedRef.current) return;
      toast.show("已复制 CLI 删除命令", { variant: "success" });
    } catch (err) {
      if (!mountedRef.current) return;
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleConfirmRemove = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await executeProjectRemoval({
        targetServerId: action.ref.hostId,
        projectId: action.ref.id,
        hostOnline: action.hostOnline,
        getHosts: () => hostsRef.current,
        fallbackInvoke: removeProject,
        isCancelled: () => !mountedRef.current,
        onAttempting: () => {
          if (mountedRef.current) setRetrying(false);
        },
        onRetrying: () => {
          if (mountedRef.current) setRetrying(true);
        },
      });
      if (!mountedRef.current) return;
      toast.show("已移除项目（磁盘文件未改动）", { variant: "success" });
      onClose();
    } catch (err) {
      if (!mountedRef.current) return;
      const latestHost = hostsRef.current.find((h) => h.serverId === action.ref.hostId);
      const liveHostOnline = latestHost ? isHostOnline(latestHost) : action.hostOnline;
      const message = formatProjectRemovalError(err, {
        hostOnline: liveHostOnline,
        hosts: hostsRef.current,
      });
      toast.error(message);
      // Persist the freshly-read status so a retry does not fall back to the
      // value captured when the menu was opened.
      onChangeAction({
        target: "project",
        kind: "remove",
        ref: action.ref,
        workspaceCount: action.workspaceCount,
        hostOnline: liveHostOnline,
        anchor: action.anchor,
        errorMessage: message,
      });
    } finally {
      if (mountedRef.current) {
        setRetrying(false);
        setBusy(false);
      }
    }
  };

  return (
    <AnchorMenu
      anchor={action.anchor}
      width={width}
      estimatedHeight={estimatedHeight}
      busy={busy}
      theme={theme}
      onClose={onClose}
    >
      {action.kind === "menu" && (
        <View>
          <AnchorMenuItem
            icon="Copy"
            label="复制路径"
            color={theme.colors.foreground}
            theme={theme}
            disabled={busy}
            onPress={() => void handleCopyPath()}
          />
          <AnchorMenuDivider theme={theme} />
          <AnchorMenuItem
            icon="Trash2"
            label={action.hostOnline ? "移除项目" : "移除项目（主机离线）"}
            color={action.hostOnline ? theme.colors.statusDanger : theme.colors.foregroundMuted}
            theme={theme}
            disabled={busy || !action.hostOnline}
            onPress={() =>
              onChangeAction({
                target: "project",
                kind: "remove",
                ref: action.ref,
                workspaceCount: action.workspaceCount,
                hostOnline: action.hostOnline,
                anchor: action.anchor,
              })
            }
          />
        </View>
      )}

      {action.kind === "remove" && (
        <View style={{ padding: 6, gap: 8 }}>
          <Text
            numberOfLines={2}
            style={{ fontSize: fs(12), fontWeight: "600", color: theme.colors.foreground }}
          >
            移除「{project.displayName}」？
          </Text>
          <Text style={{ fontSize: fs(11), lineHeight: fs(15), color: theme.colors.foregroundMuted }}>
            仅从 Paseo 移除记录，不会删除磁盘上的工作目录文件夹。
            {action.workspaceCount > 0
              ? ` 其下 ${action.workspaceCount} 个工作区将被归档。`
              : ""}
          </Text>
          {Boolean(action.errorMessage) && (
            <View style={{ gap: 4 }}>
              <Text
                numberOfLines={6}
                style={{ fontSize: fs(11), lineHeight: fs(15), color: theme.colors.statusDanger }}
              >
                {action.errorMessage}
              </Text>
              <AnchorMenuItem
                icon="Copy"
                label="复制 CLI 删除命令"
                color={theme.colors.foreground}
                theme={theme}
                disabled={busy}
                onPress={() => void handleCopyCliCommand()}
              />
            </View>
          )}
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 6 }}>
            <AnchorCompactButton
              label="取消"
              borderColor={theme.colors.border}
              backgroundColor="transparent"
              textColor={theme.colors.foreground}
              disabled={busy}
              onPress={onClose}
            />
            <AnchorCompactButton
              label={busy ? (retrying ? "重连中..." : "移除中...") : "确认移除"}
              borderColor={theme.colors.statusDanger}
              backgroundColor={theme.colors.statusDanger}
              textColor={theme.colors.accentForeground}
              disabled={busy}
              onPress={() => void handleConfirmRemove()}
            />
          </View>
        </View>
      )}
    </AnchorMenu>
  );
}

export function HostTreeSidebarView({
  active,
  navigation,
  theme,
  layout,
  sidebarView,
}: PluginSidebarViewProps & {
  /** Passed through from `client.sidebarView` by the entry; absent on older hosts. */
  sidebarView?: PluginSidebarViewController;
}) {
  const hosts = useHosts();
  const settings = useSettings(hostTreePreferences);
  const toast = useToast();
  const [searchQuery, setSearchQuery] = useState("");
  const [menuAction, setMenuAction] = useState<MenuAction | null>(null);

  // Preferences go through a serializing controller: the view shows its
  // optimistic document, and changes made while a save is in flight are merged
  // into the next save instead of racing it with a stale revision.
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const pruneScopeRef = useRef<CollapseKeyScope & { prunable: boolean }>({
    hostIds: [],
    projectKeys: [],
    groupKeys: [],
    readyHostIds: [],
    prunable: false,
  });
  const [prefValues, setPrefValues] = useState<HostTreePreferences>(() =>
    settings.status === "ready" ? settings.values : defaultHostTreePreferences(),
  );
  const prefSyncRef = useRef<PreferenceSync | null>(null);
  if (!prefSyncRef.current) {
    prefSyncRef.current = createPreferenceSync({
      getSettings: () => {
        const current = settingsRef.current;
        return current.status === "ready"
          ? { values: current.values, revision: current.revision }
          : null;
      },
      save: (values, revision) => settingsRef.current.save(values, revision),
      onChange: setPrefValues,
      onConflict: () =>
        toastRef.current.error("设置已在别处修改，本次更改未保存，请重试"),
      transform: (values) => {
        // Only prune once the host directory has answered; before that every key looks stale.
        const scope = pruneScopeRef.current;
        return scope.prunable ? pruneCollapsedKeys(values, scope) : values;
      },
    });
  }
  const prefSync = prefSyncRef.current;

  // Authoritative "project list loaded" readiness for hosts whose store is
  // empty (a genuinely 0-project host never produces refs). One projects.list
  // probe per online session confirms an empty list; see project-list-readiness.ts
  // and the design doc. A probe confirmation bumps a tick so the next render
  // rebuilds the prune scope with the newly ready host.
  const [, setReadinessTick] = useState(0);
  const readinessRef = useRef<ProjectListReadiness | null>(null);
  if (!readinessRef.current) {
    readinessRef.current = createProjectListReadiness({
      probe: async (serverId) => {
        // Older apps may not supply getPaseoClient; without it nothing is
        // confirmed and pruning stays conservative (the probe rejects).
        if (typeof getPaseoClient !== "function") throw new Error("getPaseoClient unavailable");
        const result = await getPaseoClient(serverId).projects.list();
        return result.projects.length;
      },
      onUpdate: () => setReadinessTick((tick) => tick + 1),
    });
  }
  const readiness = readinessRef.current;
  useEffect(() => () => readiness.dispose(), [readiness]);

  const settingsRevision = settings.status === "ready" ? settings.revision : null;
  const settingsValues = settings.status === "ready" ? settings.values : null;
  useEffect(() => {
    prefSync.sync();
  }, [prefSync, settings.status, settingsRevision, settingsValues]);

  const prefs = prefValues;
  const textScale = textScaleFor(prefs.textSize, theme.fontSize?.base);
  const fs = makeScaleSize(textScale);
  const searchTerms = useMemo(() => parseSearchTerms(searchQuery), [searchQuery]);
  const searching = searchTerms.length > 0;

  const hostLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const host of hosts) map.set(host.serverId, host.label);
    return map;
  }, [hosts]);

  // Feature-guard useAgents defensively; 0.20.3 hosts expose it, but the guard costs nothing.
  const useAgentsHook = typeof useAgents === "function" ? useAgents : undefined;

  // One subscription carries workspace membership and cross-host lineage metadata alike:
  // one group per agent, lineage encoded in the group title (projections only yield refs).
  const agentLineageGroups = useAgentsHook
    ? useAgentsHook({
        where: () => true,
        groupBy: (a: PluginAgentSnapshot) => ({
          key: `${a.hostId}:${a.id}`,
          title: encodeAgentLineageMeta(a),
        }),
      })
    : [];

  const agentLineageEntries = useMemo(
    () => decodeAgentLineageEntries(agentLineageGroups),
    [agentLineageGroups],
  );

  // Stale snapshots from hosts that are explicitly offline must not lock
  // ancestor workspaces into "running"; a reconnecting host keeps its last one.
  const trustedHostIds = useMemo(() => indicatorHostIds(hosts), [hosts]);

  const { workspacesWithAgents, crossHostCollabByWorkspace, parentActivityByWorkspace } =
    useMemo(
      () => deriveCrossHostRelationships(agentLineageEntries, trustedHostIds),
      [agentLineageEntries, trustedHostIds],
    );

  // Effective workspace state: own indicator elevated by active cross-host descendants.
  const resolveIndicator = useCallback(
    (ws: PluginWorkspaceSnapshot) =>
      mergeWorkspaceIndicator(ws.indicator, parentActivityByWorkspace.get(ws.ref.key)?.indicator),
    [parentActivityByWorkspace],
  );

  const allProjectRefs = useProjects({ orderBy: "displayName" });
  const matchingProjectRefs = useProjects({
    orderBy: "displayName",
    where: (project) =>
      matchesProjectQuery(project, hostLabelMap.get(project.hostId) ?? project.hostId, searchTerms),
  });
  // One workspace subscription feeds every view. Each workspace joins the
  // groups it belongs to (project, pinned, status, active counts) in a single
  // pass, so the store is filtered and sorted once per change rather than five
  // times; `partitionWorkspaceGroups` splits the result per view.
  const mergedWorkspaceGroups = useWorkspaces({
    where: (ws) =>
      isVisibleWorkspace(ws, prefs, workspacesWithAgents) &&
      matchesWorkspaceQuery(ws, hostLabelMap.get(ws.hostId) ?? ws.hostId, searchTerms),
    orderBy: (left, right) => compareWorkspaceSnapshots(left, right, prefs, resolveIndicator),
    groupBy: (ws) => workspaceGroupKeys(ws, resolveIndicator(ws)),
  });
  const {
    pinnedRefs,
    workspaceGroups,
    statusGroups,
    projectIndicatorGroups,
    activePinnedCount,
    pinnedIndicator,
  } = useMemo(
    () => partitionWorkspaceGroups(mergedWorkspaceGroups),
    [mergedWorkspaceGroups],
  );

  const tree = useMemo(
    () =>
      assembleHostTree({
        hosts,
        allProjectRefs,
        matchingProjectRefs,
        workspaceGroups,
        projectIndicatorGroups,
        crossHostCollabByWorkspace,
        parentActivityByWorkspace,
        searchTerms,
      }),
    [
      hosts,
      allProjectRefs,
      matchingProjectRefs,
      workspaceGroups,
      projectIndicatorGroups,
      crossHostCollabByWorkspace,
      parentActivityByWorkspace,
      searchTerms,
    ],
  );
  const statusSections = useMemo(
    () => assembleStatusSections({ statusGroups }),
    [statusGroups],
  );

  const updatePrefs = useCallback(
    (change: PreferenceChange) => {
      prefSync.submit(change);
    },
    [prefSync],
  );

  // Collapse keys of hosts and projects that no longer exist are dropped from
  // the next save — but project keys only for hosts that are online and whose
  // project list is known complete, so an offline or still-loading host keeps
  // its collapse state (see buildCollapseKeyScope). Workspace groups alone do
  // not make a host ready: they can arrive before the project list does and
  // only attribute "unassigned (syncing)" placeholder keys. Project keys come
  // from the unfiltered project list so a running search does not make hidden
  // projects look removed. A host whose store is empty is probed once per
  // online session; an authoritative empty answer also makes it ready.
  readiness.observe(hosts, allProjectRefs);
  pruneScopeRef.current = buildCollapseKeyScope({
    hosts,
    projects: allProjectRefs,
    projectGroups: workspaceGroups.map((group) => ({
      key: group.key,
      metaHostId: decodeProjectGroupMeta(group.title)?.hostId ?? null,
    })),
    // Status group keys are a fixed, small set and never go stale.
    groupKeys: [...STATUS_GROUP_ORDER.map((indicator) => `status:${indicator}`), "pinned"],
    confirmedEmptyHostIds: readiness.confirmedEmptyHostIds(),
  });

  const collapsedHostSet = useMemo(() => new Set(prefs.collapsedHosts), [prefs.collapsedHosts]);
  const collapsedProjectSet = useMemo(
    () => new Set(prefs.collapsedProjects),
    [prefs.collapsedProjects],
  );
  const collapsedGroupSet = useMemo(() => new Set(prefs.collapsedGroups), [prefs.collapsedGroups]);

  const allHostIds = useMemo(() => tree.map((section) => section.host.serverId), [tree]);
  const allProjectKeys = useMemo(
    () => tree.flatMap((section) => section.projects.map((p) => p.projectRef.key)),
    [tree],
  );
  const allStatusGroupKeys = useMemo(() => {
    const keys = statusSections.map((section) => section.groupKey);
    return pinnedRefs.length > 0 ? ["pinned", ...keys] : keys;
  }, [pinnedRefs.length, statusSections]);

  const isStatusView = prefs.viewMode === "status";
  const allCollapsed = isStatusView
    ? allStatusGroupKeys.length > 0 &&
      allStatusGroupKeys.every((key) => collapsedGroupSet.has(key))
    : allHostIds.length > 0 && allHostIds.every((id) => collapsedHostSet.has(id));
  const hasMainSections = isStatusView ? statusSections.length > 0 : tree.length > 0;
  const isEmpty = !hasMainSections && pinnedRefs.length === 0;

  return (
    <TextScaleContext.Provider value={textScale}>
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      <View
        style={{
          paddingHorizontal: 10,
          paddingTop: 8,
          paddingBottom: 6,
          gap: 6,
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            borderWidth: 1,
            borderColor: theme.colors.border,
            borderRadius: 6,
            paddingHorizontal: 8,
            minHeight: layout.compact ? 34 : 28,
            backgroundColor: theme.colors.surface1,
          }}
        >
          <Icon name="Search" size={fs(13)} color={theme.colors.foregroundMuted} />
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="搜索主机、项目、工作区或分支"
            placeholderTextColor={theme.colors.foregroundMuted}
            accessibilityLabel="搜索主机与工作区"
            style={{
              flex: 1,
              fontSize: fs(12),
              paddingVertical: 4,
              color: theme.colors.foreground,
            }}
          />
          {searching && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="清空搜索"
              onPress={() => setSearchQuery("")}
              hitSlop={6}
            >
              <Icon name="X" size={fs(13)} color={theme.colors.foregroundMuted} />
            </Pressable>
          )}
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <ToolbarChip
            label="按主机"
            active={prefs.viewMode === "host"}
            theme={theme}
            onPress={() => updatePrefs({ type: "viewMode", value: "host" })}
          />
          <ToolbarChip
            label="按状态"
            active={prefs.viewMode === "status"}
            theme={theme}
            onPress={() => updatePrefs({ type: "viewMode", value: "status" })}
          />
          <View style={{ width: 1, height: 14, backgroundColor: theme.colors.border }} />
          <ToolbarChip
            label={
              prefs.sort === "recent"
                ? `最近 ${prefs.direction === "desc" ? "↓" : "↑"}`
                : "最近"
            }
            active={prefs.sort === "recent"}
            theme={theme}
            onPress={() => updatePrefs({ type: "sort", value: "recent" })}
          />
          <ToolbarChip
            label={
              prefs.sort === "name" ? `名称 ${prefs.direction === "asc" ? "↑" : "↓"}` : "名称"
            }
            active={prefs.sort === "name"}
            theme={theme}
            onPress={() => updatePrefs({ type: "sort", value: "name" })}
          />
          <ToolbarChip
            label="运行优先"
            active={prefs.runningFirst}
            theme={theme}
            onPress={() => updatePrefs({ type: "runningFirst", value: !prefs.runningFirst })}
          />
          <ToolbarChip
            label="后台"
            active={prefs.showBackgroundWorkspaces}
            theme={theme}
            onPress={() =>
              updatePrefs({
                type: "showBackgroundWorkspaces",
                value: !prefs.showBackgroundWorkspaces,
              })
            }
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={allCollapsed ? "全部展开" : "全部折叠"}
            onPress={() =>
              isStatusView
                ? updatePrefs({
                    type: "setAllGroupsCollapsed",
                    groupKeys: allStatusGroupKeys,
                    collapsed: !allCollapsed,
                  })
                : updatePrefs({
                    type: "setAllCollapsed",
                    hostIds: allHostIds,
                    projectKeys: allProjectKeys,
                    collapsed: !allCollapsed,
                  })
            }
            style={{ marginLeft: "auto", padding: 4 }}
          >
            <Icon
              name={allCollapsed ? "ChevronsDownUp" : "ChevronsUpDown"}
              size={fs(13)}
              color={theme.colors.foregroundMuted}
            />
          </Pressable>
          {sidebarView && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="切换到 Paseo 默认侧栏"
              onPress={() => void sidebarView.selectDefault()}
              hitSlop={6}
              style={{ padding: 4 }}
            >
              <Icon name="PanelLeft" size={fs(13)} color={theme.colors.foregroundMuted} />
            </Pressable>
          )}
        </View>
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 6, paddingVertical: 6, gap: 4 }}
      >
        <PinnedSection
          pinnedRefs={pinnedRefs}
          activeCount={activePinnedCount}
          indicator={pinnedIndicator}
          collapsed={collapsedGroupSet.has("pinned")}
          searching={searching}
          hostLabelMap={hostLabelMap}
          activeWorkspaceKey={active.workspace?.key ?? null}
          compact={layout.compact}
          theme={theme}
          navigation={navigation}
          crossHostCollabByWorkspace={crossHostCollabByWorkspace}
          parentActivityByWorkspace={parentActivityByWorkspace}
          onToggle={() => updatePrefs({ type: "toggleGroup", groupKey: "pinned" })}
          onOpenWorkspaceMenu={(ref, anchor) =>
            setMenuAction({
              target: "workspace",
              kind: "menu",
              ref,
              anchor,
              crossHostCollab: crossHostCollabByWorkspace.get(ref.key),
              parentCrossHostActivity: parentActivityByWorkspace.get(ref.key),
            })
          }
        />
        {pinnedRefs.length > 0 && hasMainSections && (
          <View
            style={{
              height: 1,
              backgroundColor: theme.colors.border,
              marginHorizontal: 8,
              marginVertical: 2,
            }}
          />
        )}
        {isEmpty ? (
          <View style={{ padding: 16, alignItems: "center" }}>
            <Text style={{ fontSize: fs(12), color: theme.colors.foregroundMuted }}>
              {searching
                ? isStatusView
                  ? "没有匹配的工作区"
                  : "没有匹配的主机、项目或工作区"
                : isStatusView
                  ? "暂无工作区"
                  : "暂无连接的主机或项目"}
            </Text>
          </View>
        ) : isStatusView ? (
          statusSections.map((statusSection) => (
            <StatusSection
              key={statusSection.groupKey}
              section={statusSection}
              collapsed={collapsedGroupSet.has(statusSection.groupKey)}
              searching={searching}
              hostLabelMap={hostLabelMap}
              activeWorkspaceKey={active.workspace?.key ?? null}
              compact={layout.compact}
              theme={theme}
              navigation={navigation}
              crossHostCollabByWorkspace={crossHostCollabByWorkspace}
              parentActivityByWorkspace={parentActivityByWorkspace}
              onToggle={(groupKey) => updatePrefs({ type: "toggleGroup", groupKey })}
              onOpenWorkspaceMenu={(ref, anchor) =>
                setMenuAction({
                  target: "workspace",
                  kind: "menu",
                  ref,
                  anchor,
                  crossHostCollab: crossHostCollabByWorkspace.get(ref.key),
                  parentCrossHostActivity: parentActivityByWorkspace.get(ref.key),
                })
              }
            />
          ))
        ) : (
          tree.map((hostSection) => {
            const hostExpanded = searching || !collapsedHostSet.has(hostSection.host.serverId);
            const hostOnline = isHostOnline(hostSection.host);
            return (
              <View key={hostSection.host.serverId} style={{ marginBottom: 4 }}>
                <HostHeader
                  host={hostSection.host}
                  workspaceCount={hostSection.workspaceCount}
                  activeCount={hostSection.activeCount}
                  indicator={hostSection.indicator}
                  expanded={hostExpanded}
                  compact={layout.compact}
                  theme={theme}
                  onToggle={() =>
                    updatePrefs({ type: "toggleHost", hostId: hostSection.host.serverId })
                  }
                />
                {hostExpanded && (
                  <View
                    style={{
                      marginLeft: 10,
                      paddingLeft: 6,
                      borderLeftWidth: 1,
                      borderLeftColor: theme.colors.border,
                    }}
                  >
                    {hostSection.projects.length === 0 ? (
                      <Text
                        style={{
                          paddingHorizontal: 10,
                          paddingVertical: 4,
                          fontSize: fs(11),
                          color: theme.colors.foregroundMuted,
                        }}
                      >
                        {hostEmptyProjectsLabel(hostSection.host.status)}
                      </Text>
                    ) : (
                      hostSection.projects.map((projectSection) => (
                        <ProjectSection
                          key={projectSection.projectRef.key}
                          section={projectSection}
                          collapsed={collapsedProjectSet.has(projectSection.projectRef.key)}
                          searching={searching}
                          hostOnline={hostOnline}
                          activeWorkspaceKey={active.workspace?.key ?? null}
                          compact={layout.compact}
                          theme={theme}
                          navigation={navigation}
                          crossHostCollabByWorkspace={crossHostCollabByWorkspace}
                          parentActivityByWorkspace={parentActivityByWorkspace}
                          onToggle={(projectKey) =>
                            updatePrefs({ type: "toggleProject", projectKey })
                          }
                          onOpenWorkspaceMenu={(ref, anchor) =>
                            setMenuAction({
                              target: "workspace",
                              kind: "menu",
                              ref,
                              anchor,
                              crossHostCollab: crossHostCollabByWorkspace.get(ref.key),
                              parentCrossHostActivity: parentActivityByWorkspace.get(ref.key),
                            })
                          }
                          onOpenProjectMenu={(ref, workspaceCount, projectHostOnline, anchor) =>
                            setMenuAction({
                              target: "project",
                              kind: "menu",
                              ref,
                              workspaceCount,
                              hostOnline: projectHostOnline,
                              anchor,
                            })
                          }
                        />
                      ))
                    )}
                  </View>
                )}
              </View>
            );
          })
        )}
      </ScrollView>

      {menuAction && (
        <AnchoredActionMenu
          action={menuAction}
          theme={theme}
          navigation={navigation}
          onChangeAction={setMenuAction}
          onClose={() => setMenuAction(null)}
        />
      )}
    </View>
    </TextScaleContext.Provider>
  );
}

function ToolbarChip({
  label,
  active,
  theme,
  onPress,
}: {
  label: string;
  active: boolean;
  theme: PluginSidebarViewProps["theme"];
  onPress: () => void;
}) {
  const fs = useScaleSize();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={{
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 5,
        borderWidth: 1,
        borderColor: active ? theme.colors.accent : theme.colors.border,
        backgroundColor: active ? theme.colors.surface2 : "transparent",
      }}
    >
      <Text
        style={{
          fontSize: fs(11),
          color: active ? theme.colors.foreground : theme.colors.foregroundMuted,
          fontWeight: active ? "600" : "400",
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}
