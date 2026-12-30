// WorkspaceArchiveWarning is the protocol contract behind PaseoWorkspaceArchiveResult.warnings
// (@getpaseo/client re-exports it as PaseoArchiveWarning). Import it from protocol, not client:
// the host compiler exempts type-only @getpaseo/protocol/* imports from local resolution, while
// @getpaseo/client is a devDependency absent from managed installs (npm ci --omit=dev) and a
// type-only import of it hard-fails the host compile (dispatch 34-S1 addendum managed simulation).
import type { WorkspaceArchiveWarning } from "@getpaseo/protocol/messages";
import type { PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import {
  type AgentRef,
  type PluginHostSummary,
  type PluginSidebarViewProps,
  type ProjectRef,
  type WorkspaceRef,
  getPaseoClient,
  useAgent,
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
import {
  Component,
  type ReactNode,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { executeProjectRemoval, formatProjectRemovalError, isProjectRemovalBlockedResult } from "./project-removal.ts";
import { asRenameSessionInvoke, executeSessionRename, getRenameRpcPoolEntries } from "./rename-rpc-pool.ts";
import { sessionRenameDraftState } from "../shared/session-rename.ts";
import { formatUiError } from "../shared/ui-error.ts";
import { type PreferenceSync, createPreferenceSync } from "./preference-sync.ts";
import { type ProjectListReadiness, createProjectListReadiness } from "./project-list-readiness.ts";
import { type ScaleSize, makeScaleSize, TextScaleContext, useScaleSize } from "./text-scale.ts";
import {
  ActivityIndicator,
  type GestureResponderEvent,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { removeProjectRpc, renameSessionRpc, type RemoveProjectBlockedWarning } from "../shared/contracts.ts";
import {
  EMPTY_SESSION_SUMMARY,
  type SessionSummary,
  type SessionIndexCache,
  type SessionNode,
  type SessionRowSnapshot,
  type SessionStatusKind,
  type SessionTree,
  type WorkspaceSessionsView,
  EMPTY_DONE_SESSION_SUMMARY,
  MAX_SESSION_INDENT_DEPTH,
  SESSION_ARCHIVE_UNKNOWN_MESSAGE,
  allocateVisibleRoots,
  buildSessionIndex,
  classifySessionArchiveError,
  computeSessionArchiveImpact,
  decodeSessionSnapshot,
  encodeSessionGroup,
  formatRelativeTime,
  isChildSession,
  sessionArchiveSummary,
  sessionDisplayTitle,
  sessionKey,
  sessionStateBucket,
  sessionStatusLabel,
  mergeSessionSummaries,
} from "./session-model.ts";
import {
  OfficialAgentStateDirectory,
  agentStateKey,
  type OfficialAgentsClient,
  type LightSessionPendingState,
} from "./official-agent-state.ts";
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
  type HostSummaryLike,
  type IndicatorVisual,
  type ProjectSectionModel,
  type StatusSectionModel,
  type WorkspaceIndicator,
  WORKSPACE_TITLE_MIN_WIDTH,
  assembleHostTree,
  assembleStatusSections,
  compareWorkspaceSnapshots,
  decodeProjectGroupMeta,
  effectiveWorkspaceIndicator,
  hostEmptyProjectsLabel,
  hostStatusLabel,
  indicatorColor,
  indicatorVisual,
  isHostOnline,
  isVisibleWorkspace,
  matchesProjectQuery,
  matchesTerms,
  matchesWorkspaceQuery,
  parseSearchTerms,
  partitionWorkspaceGroups,
  resolveWorkspaceStatusDisplay,
  sessionCountColor,
  summarizeActiveAgents,
  toUnifiedWorkspaceIndicator,
  workspaceDisplayTitle,
  workspaceGroupKeys,
  workspaceProjectRef,
} from "./tree-model.ts";
import { idleTogglePresentation } from "./idle-toggle-presentation.ts";
import {
  getSidebarTopSlotRegistry,
  type SidebarTopSlotContribution,
  type SidebarTopSlotProps,
} from "../shared/sidebar-top-slot.ts";

/** Minimal focus contract shared by RN-web Pressable refs and the browser host double. */
interface FocusableHandle {
  focus?: () => void;
}

/* ---------------------------------------------------------------------------------------------
 * R164 — thin sidebar top slot consumer (zero RWS-owned resource bar).
 *
 * Any plugin publishes through the global Symbol.for("paseo.plugin.sidebarTopSlot.v1")
 * registry (CHO v0.12.0 mobile resource bar is just one contribution). RWS only subscribes
 * with useSyncExternalStore and renders the current frozen snapshot in registry order.
 * No contributions -> literally null (no wrapper, no reserved height/blank row).
 * Every contribution is wrapped in its own error boundary: a plugin that throws during
 * render is replaced by null without taking down its siblings or the sidebar.
 * ------------------------------------------------------------------------------------------- */

const subscribeTopSlot = (listener: () => void): (() => void) => getSidebarTopSlotRegistry().subscribe(listener);
const getTopSlotSnapshot = (): readonly SidebarTopSlotContribution[] => getSidebarTopSlotRegistry().getSnapshot();

interface TopSlotBoundaryProps {
  readonly contribution: SidebarTopSlotContribution;
  readonly hosts: SidebarTopSlotProps["hosts"];
  readonly theme: SidebarTopSlotProps["theme"];
  readonly layout: SidebarTopSlotProps["layout"];
}

class SidebarTopSlotErrorBoundary extends Component<TopSlotBoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidUpdate(previous: TopSlotBoundaryProps): void {
    // A same-id contribution may be replaced by a fresh registry item; give it a clean try.
    if (previous.contribution !== this.props.contribution && this.state.failed) {
      this.setState({ failed: false });
    }
  }

  render(): ReactNode {
    if (this.state.failed) return null;
    const Contribution = this.props.contribution.Component as unknown as (props: SidebarTopSlotProps) => ReactNode;
    return (
      <Contribution
        hosts={this.props.hosts}
        theme={this.props.theme}
        layout={this.props.layout}
      />
    );
  }
}

/** Thin top-of-sidebar outlet. Exported for the R164 structure/browser tests. */
export function SidebarTopSlotOutlet({ hosts, theme, layout }: SidebarTopSlotProps) {
  const contributions = useSyncExternalStore(subscribeTopSlot, getTopSlotSnapshot, getTopSlotSnapshot);
  if (contributions.length === 0) return null;
  return (
    <>
      {contributions.map((contribution) => (
        <SidebarTopSlotErrorBoundary
          key={contribution.id}
          contribution={contribution}
          hosts={hosts}
          theme={theme}
          layout={layout}
        />
      ))}
    </>
  );
}

type MenuAction =
  | {
      target: "workspace";
      kind: "menu";
      ref: WorkspaceRef;
      anchor: AnchorRect;
    }
  | { target: "workspace"; kind: "rename"; ref: WorkspaceRef; draft: string; anchor: AnchorRect }
  | { target: "workspace"; kind: "archive"; ref: WorkspaceRef; anchor: AnchorRect }
  | { target: "session"; kind: "menu"; ref: AgentRef; anchor: AnchorRect }
  | { target: "session"; kind: "rename"; ref: AgentRef; draft: string; anchor: AnchorRect }
  | { target: "session"; kind: "archive"; ref: AgentRef; anchor: AnchorRect }
  | {
      target: "project";
      kind: "menu";
      ref: ProjectRef;
      hostOnline: boolean;
      anchor: AnchorRect;
    }
  | {
      target: "project";
      kind: "remove";
      ref: ProjectRef;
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
  const boxSize = size === "row" ? rowGlyphBoxSize(fs) : Math.max(14, fs(14));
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

/** Exactly the workspace fields a row renders; anything else must not re-render it. */
interface WorkspaceRowSelection {
  title: string;
  indicator: WorkspaceIndicator;
  indicatorLabel: string | null;
  diffStat: { additions: number; deletions: number } | null;
  branch: string | null;
  pinnedAt: string | null;
  background: boolean;
  hostId: string;
  /** Null for projectless workspaces (Paseo 0.21.4); never rendered as "null". */
  projectDisplayName: string | null;
  /** Same searchable fields as matchesWorkspaceQuery, captured once per snapshot. */
  searchHaystack: string;
}

function selectWorkspaceRow(workspace: PluginWorkspaceSnapshot): WorkspaceRowSelection {
  return {
    title: workspaceDisplayTitle(workspace),
    indicator: toUnifiedWorkspaceIndicator(workspace.indicator),
    indicatorLabel: workspace.indicatorLabel,
    diffStat: workspace.diffStat,
    branch: workspace.branch,
    pinnedAt: workspace.pinnedAt,
    background: workspace.background,
    hostId: workspace.hostId,
    projectDisplayName: (workspace.projectDisplayName as string | null) ?? null,
    searchHaystack: workspaceSearchHaystack(workspace),
  };
}

/** Same searchable workspace fields as matchesWorkspaceQuery, shared by row and group aggregation. */
function workspaceSearchHaystack(workspace: PluginWorkspaceSnapshot): string {
  return [
    workspace.projectDisplayName ?? "",
    workspace.projectRootPath ?? "",
    workspace.directory,
    workspace.title ?? "",
    workspace.name,
    workspace.branch ?? "",
    workspace.labels.join(" "),
  ].join(" ");
}

/** Shallow equality over a plain selection object (the SDK exports no public comparator). */
function shallowEqualSelection(
  left: WorkspaceRowSelection | null,
  right: WorkspaceRowSelection | null,
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  const leftKeys = Object.keys(left) as Array<keyof WorkspaceRowSelection>;
  if (leftKeys.length !== Object.keys(right).length) return false;
  for (const key of leftKeys) {
    if (!Object.is(left[key], right[key])) return false;
  }
  return true;
}

// Shared row geometry. R72: only top-level sessions are listed, so session rows
// always use the workspace row's real top-level layout (outer padding + arrow
// slot). Workspace rows without an arrow reserve that same slot as clickable
// padding, and session rows reuse the glyph box and gap tokens, so both glyph
// origins and title origins share one text-scale-aware alignment.
const WORKSPACE_ROW_PADDING_LEFT = 10;
// R160: the workspace row's active/total badge is the last element on the
// right and shares the host header's 8px right padding, so both numbers end at
// exactly the same x in every view.
const WORKSPACE_ROW_PADDING_RIGHT = 8;
const WORKSPACE_ROW_GAP = 7;
const WORKSPACE_ROW_GAP_COARSE = 6;
const WORKSPACE_ARROW_SLOT_REGULAR = 28;
const WORKSPACE_ARROW_SLOT_COMPACT = 36;
/** R160: coarse pointers keep an ~18px painted arrow column (plus the 6px row gap) and use invisible hitSlop for the ≥44px touch target. */
const WORKSPACE_ARROW_SLOT_COARSE = 18;
const WORKSPACE_ARROW_COARSE_HIT_SLOP = 13;
/** R160: coarse rows leave 6px between the painted arrow slot and the status glyph (invisible layout gap, not part of the painted hit box). */
const WORKSPACE_ARROW_SPACING_COARSE = 6;
/** R160: row-end … is a compact 22×22 painted trigger with invisible hitSlop reaching ≥44×44. */
const ROW_MENU_VISUAL_SIZE = 22;
const ROW_MENU_COARSE_HIT_SLOP = 11;
/** Coarse-pointer (touch) minimum hit target for the row controls. */
const TOUCH_TARGET_SIZE = 44;
const ROW_GLYPH_MIN_SIZE = 16;
const WORKSPACE_PIN_ICON_SIZE = 11;
const WORKSPACE_TITLE_LEADING_GAP = 4;
// The session title must clear even a pinned workspace title, whose Pin glyph
// and leading gap precede the title text. Both terms come from WorkspaceRow.
const SESSION_TREE_LEVEL_MARGIN = 2;

/**
 * Touch devices (React Native hosts, or a web host whose primary pointer is
 * coarse) get a real 44px target for the row controls; fine-pointer desktop
 * keeps the existing 28px / compact 36px geometry.
 */
function isCoarsePointer(): boolean {
  const media = (globalThis as { matchMedia?: (query: string) => { matches: boolean } }).matchMedia;
  return Platform.OS !== "web" || Boolean(media?.call(globalThis, "(pointer: coarse)").matches);
}

function rowMinimumHeight(compact: boolean, coarse: boolean): number {
  return coarse ? TOUCH_TARGET_SIZE : compact ? 36 : 28;
}

/**
 * R73: the compact micro-fold idle row is tighter than an ordinary row on
 * desktop/compact layouts, while coarse pointers keep a real 44px touch target.
 */
function idleToggleRowMinimumHeight(compact: boolean, coarse: boolean): number {
  if (coarse) return TOUCH_TARGET_SIZE;
  return compact ? 28 : 24;
}

function workspaceArrowSlotWidth(compact: boolean, coarse = false): number {
  return coarse ? WORKSPACE_ARROW_SLOT_COARSE : compact ? WORKSPACE_ARROW_SLOT_COMPACT : WORKSPACE_ARROW_SLOT_REGULAR;
}

function workspaceArrowSpacing(coarse: boolean): number {
  return coarse ? WORKSPACE_ARROW_SPACING_COARSE : 0;
}

function workspaceRowGap(coarse: boolean): number {
  return coarse ? WORKSPACE_ROW_GAP_COARSE : WORKSPACE_ROW_GAP;
}

function workspaceRowContentStart(compact: boolean, coarse = false): number {
  return WORKSPACE_ROW_PADDING_LEFT + workspaceArrowSlotWidth(compact, coarse) + workspaceArrowSpacing(coarse);
}

function rowGlyphBoxSize(fs: (size: number) => number): number {
  return Math.max(ROW_GLYPH_MIN_SIZE, fs(ROW_GLYPH_MIN_SIZE));
}

function sessionTreeLevelIndent(fs: (size: number) => number): number {
  return fs(WORKSPACE_PIN_ICON_SIZE) + WORKSPACE_TITLE_LEADING_GAP + SESSION_TREE_LEVEL_MARGIN;
}

/**
 * R160 addendum 1: a top-level session's status glyph shares the workspace
 * status glyph column (the arrow column stays empty as the hierarchy cue);
 * R72: the display index sends only top-level rows, so every rendered session
 * uses depth 0 and no indentation step. The capped step is kept only for the
 * generic raw-forest primitive, never for a listed child.
 */
function sessionTreePaddingLeft(fs: (size: number) => number, compact: boolean, depth: number, coarse = false): number {
  const visualDepth = Math.min(depth, MAX_SESSION_INDENT_DEPTH);
  return workspaceRowContentStart(compact, coarse) + sessionTreeLevelIndent(fs) * visualDepth;
}

function sessionTopLevelPaddingLeft(fs: (size: number) => number, compact: boolean, coarse = false): number {
  return sessionTreePaddingLeft(fs, compact, 0, coarse);
}

/**
 * Left edge of top-level session text: the same x as the workspace title and
 * its second-line text (glyph box + shared row gap after the arrow slot).
 * "显示更多" and the empty state follow this one text boundary. R72 renders
 * no child rows and no cross-host "来自 …" origin sub-line.
 */
function sessionContentLeft(fs: (size: number) => number, compact: boolean, coarse = false): number {
  return sessionTopLevelPaddingLeft(fs, compact, coarse) + rowGlyphBoxSize(fs) + workspaceRowGap(coarse);
}

function SessionStatusIcon({
  kind,
  theme,
}: {
  kind: SessionStatusKind;
  theme: PluginSidebarViewProps["theme"];
}) {
  const fs = useScaleSize();
  // R165: four active unified states reuse the host-native workspace/tab glyphs 1:1.
  if (kind === "needs_confirm" || kind === "error" || kind === "running" || kind === "waiting") {
    return <StatusGlyph indicator={kind} theme={theme} size="row" />;
  }
  const boxSize = rowGlyphBoxSize(fs);
  if (kind === "needs_review") {
    // R165: 待查看 is green (statusSuccess), only for a finished-unread main session.
    // Finished children/background tasks are already `done` upstream, never here.
    return (
      <View style={{ width: boxSize, height: boxSize, alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
        <View
          testID="session-new-result-dot"
          style={{ width: 7, height: 7, borderRadius: 999, backgroundColor: indicatorColor("needs_review", theme.colors) }}
        />
      </View>
    );
  }
  // Unified `done` (已完成): calm neutral Circle for read/idle/closed rows and every
  // normally finished child/background task.
  return (
    <View style={{ width: boxSize, height: boxSize, alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
      <Icon name="Circle" size={Math.max(11, fs(12))} color={theme.colors.foregroundMuted} />
    </View>
  );
}

interface SessionRowProps {
  session: SessionRowSnapshot;
  depth: number;
  compact: boolean;
  theme: PluginSidebarViewProps["theme"];
  onOpenSession: (ref: AgentRef) => void;
  nowMs: number;
  onOpenMenu: (ref: AgentRef, anchor: AnchorRect) => void;
  /** R160 addendum 2: keyboard focus recovery when the focused row leaves the list. */
  workspaceFocusRef?: { readonly current: View | null };
  registerSessionFocusTarget?: (key: string, target: FocusableHandle | null) => void;
  onFocusSession?: (
    key: string,
    workspaceKey: string,
    rowTarget: FocusableHandle | null,
    workspaceTarget: FocusableHandle | null,
  ) => void;
  onBlurSession?: (key: string) => void;
}

const SessionRow = memo(function SessionRow({
  session,
  depth,
  compact,
  theme,
  onOpenSession,
  nowMs,
  onOpenMenu,
  workspaceFocusRef,
  registerSessionFocusTarget,
  onFocusSession,
  onBlurSession,
}: SessionRowProps) {
  const fs = useScaleSize();
  const coarse = isCoarsePointer();
  const menuTriggerRef = useRef<View>(null);
  const rowFocusRef = useRef<View>(null);
  const rowKey = sessionKey(session.hostId, session.id);
  useLayoutEffect(() => {
    registerSessionFocusTarget?.(rowKey, (rowFocusRef.current as unknown as FocusableHandle | null) ?? null);
    return () => registerSessionFocusTarget?.(rowKey, null);
  }, [rowKey, registerSessionFocusTarget]);
  const title = sessionDisplayTitle(session);
  const kind = sessionStateBucket(session);
  const statusLabel = sessionStatusLabel(session);
  const relative = formatRelativeTime(session.lastActivityAt, nowMs);
  const backgroundWorkCount = Math.max(0, Number(session.backgroundWork?.count ?? 0) || 0);
  const accessibilityLabel =
    `打开会话 ${title}，${statusLabel}` +
    `${session.background ? "，后台" : ""}` +
    `${backgroundWorkCount > 0 ? `，后台工作 ${backgroundWorkCount} 项` : ""}` +
    `，${relative}`;
  const paddingLeft = sessionTreePaddingLeft(fs, compact, depth, coarse);

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        minHeight: rowMinimumHeight(compact, coarse),
        paddingLeft,
        paddingRight: WORKSPACE_ROW_PADDING_RIGHT,
        borderRadius: 6,
        backgroundColor: "transparent",
      }}
    >
      <Pressable
        ref={rowFocusRef}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        onPress={() => onOpenSession(session.ref)}
        onFocus={() =>
          onFocusSession?.(
            rowKey,
            session.workspace.key,
            (rowFocusRef.current as unknown as FocusableHandle | null) ?? null,
            (workspaceFocusRef?.current as unknown as FocusableHandle | null) ?? null,
          )
        }
        onBlur={() => onBlurSession?.(rowKey)}
        style={{
          flex: 1,
          flexDirection: "row",
          alignItems: "center",
          gap: workspaceRowGap(coarse),
          paddingVertical: compact ? 6 : 4,
          minWidth: 0,
          minHeight: rowMinimumHeight(compact, coarse),
        }}
      >
        <SessionStatusIcon kind={kind} theme={theme} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4, minWidth: 0 }}>
            <Text
              numberOfLines={1}
              style={{
                flex: 1,
                minWidth: 0,
                fontSize: fs(12),
                lineHeight: fs(16),
                fontWeight: "400",
                color: theme.colors.foreground,
              }}
            >
              {title}
            </Text>
            {session.background && (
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
        </View>
        <Text
          numberOfLines={1}
          style={{
            flexShrink: 0,
            fontSize: fs(11),
            lineHeight: fs(14),
            color: theme.colors.foregroundMuted,
          }}
        >
          {relative}
        </Text>
      </Pressable>
      <View ref={menuTriggerRef} collapsable={false}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`会话操作 ${title}`}
          onPress={(event) =>
            measureTriggerAnchor(menuTriggerRef.current, event, (anchor) =>
              onOpenMenu(session.ref, anchor),
            )
          }
          hitSlop={coarse ? ROW_MENU_COARSE_HIT_SLOP : 6}
          style={{
            width: ROW_MENU_VISUAL_SIZE,
            height: ROW_MENU_VISUAL_SIZE,
            alignItems: "center",
            justifyContent: "center",
            padding: 0,
            borderRadius: 4,
          }}
        >
          <Icon name="MoreHorizontal" size={fs(14)} color={theme.colors.foregroundMuted} />
        </Pressable>
      </View>
    </View>
  );
});

function SessionTreeNodes({
  nodes,
  theme,
  compact,
  onOpenSession,
  nowMs,
  onOpenMenu,
  workspaceFocusRef,
  registerSessionFocusTarget,
  onFocusSession,
  onBlurSession,
}: {
  nodes: readonly SessionNode[];
  theme: PluginSidebarViewProps["theme"];
  compact: boolean;
  onOpenSession: (ref: AgentRef) => void;
  nowMs: number;
  onOpenMenu: (ref: AgentRef, anchor: AnchorRect) => void;
  workspaceFocusRef?: { readonly current: View | null };
  registerSessionFocusTarget?: (key: string, target: FocusableHandle | null) => void;
  onFocusSession?: (
    key: string,
    workspaceKey: string,
    rowTarget: FocusableHandle | null,
    workspaceTarget: FocusableHandle | null,
  ) => void;
  onBlurSession?: (key: string) => void;
}) {
  // Flatten pre-order with an explicit stack. R72: the display index feeds
  // only top-level rows, so nodes have no children and depth stays 0; the
  // explicit stack keeps the generic primitive safe for deep raw forests.
  const flattened: SessionNode[] = [];
  const pending: SessionNode[] = [];
  for (let index = nodes.length - 1; index >= 0; index -= 1) pending.push(nodes[index]!);
  while (pending.length > 0) {
    const node = pending.pop()!;
    flattened.push(node);
    for (let index = node.children.length - 1; index >= 0; index -= 1) pending.push(node.children[index]!);
  }
  return (
    <>
      {flattened.map((node) => {
        const rowKey = sessionKey(node.row.hostId, node.row.id);
        return (
          <View key={rowKey}>
            <SessionRow
              session={node.row}
              depth={node.depth}
              theme={theme}
              compact={compact}
              onOpenSession={onOpenSession}
              nowMs={nowMs}
              onOpenMenu={onOpenMenu}
              workspaceFocusRef={workspaceFocusRef}
              registerSessionFocusTarget={registerSessionFocusTarget}
              onFocusSession={onFocusSession}
              onBlurSession={onBlurSession}
            />
          </View>
        );
      })}
    </>
  );
}

/**
 * R70: secondary expand/collapse actions ("查看全部 (N 个空闲)", "收起空闲",
 * "显示更多") are quiet navigation affordances, not status. They stay regular
 * foregroundMuted text on a transparent background so the eye lands on the
 * session titles and official status glyphs; hover/press adds only a faint
 * neutral surface2 wash with foreground text. Geometry is unchanged.
 */
function QuietTextButton({
  label,
  onPress,
  theme,
  fs,
  compact,
  coarse,
  testID,
  accessibilityState,
}: {
  label: string;
  onPress: () => void;
  theme: PluginSidebarViewProps["theme"];
  fs: ScaleSize;
  compact: boolean;
  coarse: boolean;
  testID?: string;
  accessibilityState?: { expanded?: boolean };
}) {
  const [hovered, setHovered] = useState(false);
  const [pressed, setPressed] = useState(false);
  const highlighted = hovered || pressed;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={accessibilityState}
      aria-expanded={accessibilityState?.expanded}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      style={{
        alignSelf: "flex-start",
        justifyContent: "center",
        minHeight: rowMinimumHeight(compact, coarse),
        paddingLeft: sessionContentLeft(fs, compact, coarse),
        paddingRight: 8,
        paddingVertical: 4,
        borderRadius: 6,
        backgroundColor: highlighted ? theme.colors.surface2 : "transparent",
      }}
    >
      <Text
        numberOfLines={1}
        style={{
          fontSize: fs(11),
          lineHeight: fs(14),
          fontWeight: "400",
          color: highlighted ? theme.colors.foreground : theme.colors.foregroundMuted,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * R73 (dispatch 186) — compact micro-fold idle row shown beneath an expanded
 * workspace. Geometry is shared with the session list: the same top-level
 * paddingLeft and the same `rowGlyphBoxSize(fs)` slot place the small muted
 * chevron exactly on the session status-icon column, and the text begins on
 * the session title column. Copy is only "N 个空闲" / "收起空闲"; the complete
 * action + count lives in accessibilityLabel with accessibilityState.expanded.
 * Visual feedback stays neutral (faint surface2 wash + foreground lift).
 */
function IdleToggleRow({
  idleCount,
  expanded,
  onPress,
  theme,
  fs,
  compact,
  coarse,
}: {
  idleCount: number;
  expanded: boolean;
  onPress: () => void;
  theme: PluginSidebarViewProps["theme"];
  fs: ScaleSize;
  compact: boolean;
  coarse: boolean;
}) {
  const [hovered, setHovered] = useState(false);
  const [pressed, setPressed] = useState(false);
  const presentation = idleTogglePresentation(idleCount, expanded);
  if (!presentation) return null;
  const highlighted = hovered || pressed;
  const boxSize = rowGlyphBoxSize(fs);
  const quietColor = highlighted ? theme.colors.foreground : theme.colors.foregroundMuted;
  return (
    <Pressable
      testID="workspace-show-idle-toggle"
      accessibilityRole="button"
      accessibilityLabel={presentation.accessibilityLabel}
      accessibilityState={presentation.accessibilityState}
      aria-expanded={presentation.accessibilityState.expanded}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      style={{
        alignSelf: "stretch",
        flexDirection: "row",
        alignItems: "center",
        gap: workspaceRowGap(coarse),
        minHeight: idleToggleRowMinimumHeight(compact, coarse),
        paddingLeft: sessionTopLevelPaddingLeft(fs, compact, coarse),
        paddingRight: WORKSPACE_ROW_PADDING_RIGHT,
        paddingVertical: 0,
        borderRadius: 6,
        backgroundColor: highlighted ? theme.colors.surface2 : "transparent",
      }}
    >
      <View
        testID="workspace-show-idle-glyph"
        style={{
          width: boxSize,
          height: boxSize,
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        <Icon name={presentation.glyph} size={fs(10)} color={quietColor} />
      </View>
      <Text
        numberOfLines={1}
        style={{
          flexShrink: 1,
          minWidth: 0,
          fontSize: fs(10),
          lineHeight: fs(14),
          fontWeight: "400",
          color: quietColor,
        }}
      >
        {presentation.visibleLabel}
      </Text>
    </Pressable>
  );
}

function SessionList({
  tree,
  idleTree,
  idleCount,
  idleScopeKey,
  theme,
  compact,
  onOpenSession,
  nowMs,
  autoExpanded,
  onOpenMenu,
  workspaceFocusRef,
  registerSessionFocusTarget,
  onFocusSession,
  onBlurSession,
}: {
  tree: SessionTree;
  /** Additive full tree used only while this workspace's idle toggle is expanded. */
  idleTree: SessionTree | null;
  /** Number of official done sessions omitted by the current default tree (0 disables the toggle). */
  idleCount: number;
  /** Search/normal context: changing query or clearing search resets temporary idle expansion. */
  idleScopeKey: string;
  theme: PluginSidebarViewProps["theme"];
  compact: boolean;
  onOpenSession: (ref: AgentRef) => void;
  nowMs: number;
  autoExpanded: boolean;
  onOpenMenu: (ref: AgentRef, anchor: AnchorRect) => void;
  workspaceFocusRef?: { readonly current: View | null };
  registerSessionFocusTarget?: (key: string, target: FocusableHandle | null) => void;
  onFocusSession?: (
    key: string,
    workspaceKey: string,
    rowTarget: FocusableHandle | null,
    workspaceTarget: FocusableHandle | null,
  ) => void;
  onBlurSession?: (key: string) => void;
}) {
  const fs = useScaleSize();
  const coarse = isCoarsePointer();
  const [showAll, setShowAll] = useState(false);
  const [idleState, setIdleState] = useState<{ scope: string; expanded: boolean }>({ scope: idleScopeKey, expanded: false });
  const idleAvailable = Boolean(idleTree && idleCount > 0);
  const showingIdle = idleState.expanded && idleState.scope === idleScopeKey && idleAvailable;
  // Render-phase normalization: collapse/clear-data/query changes reset the
  // temporary "查看全部" state before laying out rows, so an old normal-mode
  // expansion can never reactivate after a search is cleared.
  if (idleState.scope !== idleScopeKey || (idleState.expanded && !idleAvailable)) {
    setIdleState({ scope: idleScopeKey, expanded: false });
  }
  const displayedTree = showingIdle && idleTree ? idleTree : tree;
  const allocation = allocateVisibleRoots(displayedTree, showAll || autoExpanded);
  return (
    <View>
      <SessionTreeNodes
        nodes={allocation.roots}
        theme={theme}
        compact={compact}
        onOpenSession={onOpenSession}
        nowMs={nowMs}
        onOpenMenu={onOpenMenu}
        workspaceFocusRef={workspaceFocusRef}
        registerSessionFocusTarget={registerSessionFocusTarget}
        onFocusSession={onFocusSession}
        onBlurSession={onBlurSession}
      />
      {allocation.hiddenCount > 0 && (
        <QuietTextButton
          label="显示更多"
          onPress={() => setShowAll(true)}
          theme={theme}
          fs={fs}
          compact={compact}
          coarse={coarse}
        />
      )}
      {idleAvailable && (
        <IdleToggleRow
          idleCount={idleCount}
          expanded={showingIdle}
          onPress={() => setIdleState({ scope: idleScopeKey, expanded: !showingIdle })}
          theme={theme}
          fs={fs}
          compact={compact}
          coarse={coarse}
        />
      )}
    </View>
  );
}

/** r9-ui-fix: breathing room after an expanded session block before the next workspace row. */
const SESSION_BLOCK_BOTTOM_GAP = 6;

const NO_SESSION_HOST_LABELS: ReadonlyMap<string, string> = new Map();
const NOOP_OPEN_SESSION_MENU = (_ref: AgentRef, _anchor: AnchorRect) => {};
const NO_SEARCH_TERMS: readonly string[] = Object.freeze([]);

interface WorkspaceSessionSearchMeta {
  readonly hostId: string;
  readonly searchHaystack: string;
}

/** Carries only the fields needed to decide workspace-own search hits to group aggregation. */
function encodeWorkspaceSessionSearchMeta(workspace: PluginWorkspaceSnapshot): string {
  const meta: WorkspaceSessionSearchMeta = {
    hostId: workspace.hostId,
    searchHaystack: workspaceSearchHaystack(workspace),
  };
  return JSON.stringify(meta);
}

function decodeWorkspaceSessionSearchMeta(title: string | null | undefined): WorkspaceSessionSearchMeta | null {
  if (!title) return null;
  try {
    const parsed = JSON.parse(title) as Partial<WorkspaceSessionSearchMeta> | null;
    if (parsed && typeof parsed.hostId === "string" && typeof parsed.searchHaystack === "string") {
      return { hostId: parsed.hostId, searchHaystack: parsed.searchHaystack };
    }
  } catch {
    // Foreign title shape: treated as missing metadata.
  }
  return null;
}

function workspaceOwnMatchesSearch(
  hostLabels: ReadonlyMap<string, string>,
  meta: WorkspaceSessionSearchMeta | undefined,
  terms: readonly string[],
): boolean {
  if (terms.length === 0) return true;
  if (!meta) return true;
  const hostLabel = hostLabels.get(meta.hostId) ?? meta.hostId;
  return matchesTerms(`${hostLabel} ${meta.searchHaystack}`, terms);
}

/**
 * R160 addenda 2/3: one selection of displayed tree/summary/hidden-idle for a
 * workspace row. Group headers sum the very same SessionSummary object chosen
 * here for each member workspace, so every number equals its rows' sum.
 */
function selectDisplayedWorkspaceSessions(
  view: WorkspaceSessionsView | undefined,
  searching: boolean,
  workspaceOwnMatch: boolean,
  filteredEmpty = false,
): {
  readonly activeSessionTree: SessionTree | null;
  readonly sessionSummary: SessionSummary | null;
  readonly hiddenIdleCount: number;
} {
  if (!view) {
    // R211: a workspace with input rows but zero visible top-level sessions is
    // an explicit unified done workspace with the shared immutable empty summary.
    if (filteredEmpty) {
      return { activeSessionTree: null, sessionSummary: EMPTY_DONE_SESSION_SUMMARY, hiddenIdleCount: 0 };
    }
    return { activeSessionTree: null, sessionSummary: null, hiddenIdleCount: 0 };
  }
  const titleOnlySearch = searching && view.titleHit && !workspaceOwnMatch;
  const activeSessionTree = titleOnlySearch
    ? view.matchedTree
    : searching
      ? view.searchListedTree
      : view.listedTree;
  const sessionSummary = titleOnlySearch ? view.summaryMatched : view.summaryAll;
  const hiddenIdleCount = titleOnlySearch
    ? 0
    : searching
      ? view.unlistedIdleInOwnSearch
      : view.unlistedIdle;
  return { activeSessionTree, sessionSummary, hiddenIdleCount };
}

/** R160 addendum 3: headers announce session counts, never workspace counts. */
function sessionSummaryAccessibility(summary: SessionSummary): string {
  return summary.total > 0 ? `，${summary.active} 个活跃，共 ${summary.total} 个会话` : "";
}
const NO_TEMPORARY_SEARCH_COLLAPSES: ReadonlySet<string> = new Set();

const WorkspaceRow = memo(function WorkspaceRow({
  reference,
  active,
  compact,
  theme,
  navigation,
  onOpenMenu,
  hostLabelMap,
  hostLabels = NO_SESSION_HOST_LABELS,
  searchTerms = NO_SEARCH_TERMS,
  sessionView,
  filteredEmpty = false,
  savedSessionsExpanded = false,
  temporarilyCollapsedBySearch = false,
  statusViewIndicator,
  nowMs,
  onToggleSessions,
  onOpenSessionMenu = NOOP_OPEN_SESSION_MENU,
  onOpenSession,
  registerSessionFocusTarget,
  onFocusSession,
  onBlurSession,
}: {
  reference: WorkspaceRef;
  active: boolean;
  compact: boolean;
  theme: PluginSidebarViewProps["theme"];
  navigation: PluginSidebarViewProps["navigation"];
  onOpenMenu: (ref: WorkspaceRef, anchor: AnchorRect) => void;
  hostLabelMap?: ReadonlyMap<string, string>;
  hostLabels?: ReadonlyMap<string, string>;
  searchTerms?: readonly string[];
  sessionView?: WorkspaceSessionsView;
  /** R211: workspace had input rows but all were filtered by R72 / hidden-background rules. */
  filteredEmpty?: boolean;
  savedSessionsExpanded?: boolean;
  temporarilyCollapsedBySearch?: boolean;
  /** R160 approved_v3_unified: inside the status view, rows inherit the canonical group indicator (native attention renders as the orange 待查看 bucket there). Other views keep the native indicator. */
  statusViewIndicator?: WorkspaceIndicator;
  nowMs: number;
  onToggleSessions?: (workspaceKey: string) => void;
  onOpenSessionMenu?: (ref: AgentRef, anchor: AnchorRect) => void;
  onOpenSession: (ref: AgentRef) => void;
  registerSessionFocusTarget?: (key: string, target: FocusableHandle | null) => void;
  onFocusSession?: (
    key: string,
    workspaceKey: string,
    rowTarget: FocusableHandle | null,
    workspaceTarget: FocusableHandle | null,
  ) => void;
  onBlurSession?: (key: string) => void;
}) {
  const fs = useScaleSize();
  const coarse = isCoarsePointer();
  const menuTriggerRef = useRef<View>(null);
  const workspaceFocusRef = useRef<View>(null);
  const workspace = useWorkspace(reference, selectWorkspaceRow, shallowEqualSelection);
  if (!workspace) return null;

  const title = workspace.title;
  const diffText =
    workspace.diffStat && (workspace.diffStat.additions > 0 || workspace.diffStat.deletions > 0)
      ? `+${workspace.diffStat.additions} -${workspace.diffStat.deletions}`
      : null;
  const hostLabel = hostLabelMap
    ? (hostLabelMap.get(workspace.hostId) ?? workspace.hostId)
    : null;
  // Projectless rows show only the host; never "主机名 · null" or a trailing " · ".
  const contextLabel = hostLabel
    ? [hostLabel, workspace.projectDisplayName?.trim() || null].filter(Boolean).join(" · ")
    : null;
  const searching = searchTerms.length > 0;
  const hostIdLabel = hostLabels.get(workspace.hostId) ?? workspace.hostId;
  const workspaceOwnMatch =
    !searching || matchesTerms(`${hostIdLabel} ${workspace.searchHaystack}`, searchTerms);
  // R160 addendum 2: normal expanded lists show only official non-done rows.
  // Title-only search shows exactly the matched rows (idle matches included so
  // they stay searchable); a workspace-own match shows every active/unread row
  // plus only the done rows whose titles match.
  const { activeSessionTree, sessionSummary, hiddenIdleCount } = selectDisplayedWorkspaceSessions(
    sessionView,
    searching,
    workspaceOwnMatch,
    filteredEmpty,
  );
  // R165: one effective indicator root rule. The displayed SessionSummary carries
  // the shared aggregate of all unified row states; it drives the glyph/tint/text
  // even while folded. Native indicators are only a normalized fallback.
  const nativeIndicator = workspace.indicator;
  const effectiveIndicator = statusViewIndicator ?? effectiveWorkspaceIndicator(nativeIndicator, sessionSummary);
  const visual = indicatorVisual(effectiveIndicator, theme.colors);
  const { badgeLabel, metaStatusLabel } = resolveWorkspaceStatusDisplay({
    indicator: effectiveIndicator,
    // A host custom label belongs to the host-native indicator; when the unified
    // aggregate differs from the normalized native state its wording follows the aggregate.
    indicatorLabel: effectiveIndicator === toUnifiedWorkspaceIndicator(nativeIndicator) ? workspace.indicatorLabel : null,
  });
  // r9-ui-fix: any session (including an all-idle workspace) earns an arrow so its
  // expanded idle toggle is reachable; only a zero-session workspace has none.
  const hasSessionsForArrow = Boolean(sessionSummary && sessionSummary.total > 0);
  const idleNotice = hiddenIdleCount > 0 ? `，另有 ${hiddenIdleCount} 个空闲未列出` : "";
  const statusText = badgeLabel ?? metaStatusLabel ?? visual.label;
  const accessibilityLabel =
    sessionSummary && sessionSummary.total > 0
      ? `打开工作区 ${title}，${statusText}，${sessionSummary.active} 个活跃，共 ${sessionSummary.total} 个会话${idleNotice}`
      : `打开工作区 ${title}，${statusText}`;
  const autoExpandSessions = searching && Boolean(sessionView?.titleHit);
  // While search is force-expanding a title hit, the arrow only toggles a
  // session-local temporary collapse; the saved preference is neither read as
  // an override nor written. Clearing/changing the search restores saved state.
  const sessionsOpen = hasSessionsForArrow
    && (autoExpandSessions ? !temporarilyCollapsedBySearch : savedSessionsExpanded);
  // R160: the session summary text is gone from the second line. Only context
  // (host/project, branch, diff) and a host-provided custom done label remain;
  // with none of those the second line is not rendered at all.
  const metaParts = [contextLabel, workspace.branch, diffText, metaStatusLabel].filter(Boolean);
  const hasSessionCount = Boolean(sessionSummary && sessionSummary.total > 0);
  const sessionCountColorValue =
    sessionSummary && sessionSummary.leadKind
      ? sessionCountColor(sessionSummary.leadKind, theme.colors)
      : theme.colors.foregroundMuted;
  return (
    <>
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        minHeight: rowMinimumHeight(compact, coarse),
        paddingLeft: WORKSPACE_ROW_PADDING_LEFT,
        paddingRight: WORKSPACE_ROW_PADDING_RIGHT,
        borderRadius: 6,
        backgroundColor: active ? theme.colors.surface2 : visual.rowTint,
      }}
    >
      {hasSessionsForArrow && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${sessionsOpen ? "折叠" : "展开"}会话 ${title}`}
          accessibilityState={{ expanded: sessionsOpen }}
          aria-expanded={sessionsOpen}
          onPress={() => onToggleSessions?.(reference.key)}
          hitSlop={
            coarse
              ? { top: 0, bottom: 0, left: WORKSPACE_ARROW_COARSE_HIT_SLOP, right: WORKSPACE_ARROW_COARSE_HIT_SLOP }
              : undefined
          }
          style={{
            alignSelf: "stretch",
            justifyContent: "center",
            alignItems: "center",
            width: workspaceArrowSlotWidth(compact, coarse),
            minWidth: workspaceArrowSlotWidth(compact, coarse),
            minHeight: rowMinimumHeight(compact, coarse),
            marginRight: workspaceArrowSpacing(coarse),
            flexShrink: 0,
          }}
        >
          <Icon
            name={sessionsOpen ? "ChevronDown" : "ChevronRight"}
            size={fs(12)}
            color={theme.colors.foregroundMuted}
          />
        </Pressable>
      )}
      <Pressable
        ref={workspaceFocusRef}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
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
          gap: workspaceRowGap(coarse),
          // Without an arrow the reserved slot stays inside this Pressable, so
          // its blank area still opens the workspace and titles stay aligned.
          paddingLeft: hasSessionsForArrow ? 0 : workspaceArrowSlotWidth(compact, coarse) + workspaceArrowSpacing(coarse),
          paddingVertical: compact ? 6 : 4,
          minWidth: 0,
          minHeight: rowMinimumHeight(compact, coarse),
        }}
      >
        <StatusGlyph indicator={effectiveIndicator} theme={theme} size="row" />
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: WORKSPACE_TITLE_LEADING_GAP }}>
            {Boolean(workspace.pinnedAt) && (
              <Icon name="Pin" size={fs(WORKSPACE_PIN_ICON_SIZE)} color={theme.colors.foregroundMuted} />
            )}
            <Text
              numberOfLines={1}
              style={{
                flex: 1,
                // Never let badges squeeze the title below a readable width.
                minWidth: fs(WORKSPACE_TITLE_MIN_WIDTH),
                fontSize: fs(12),
                lineHeight: fs(16),
                // r9-fix: workspace titles are always bold 600; selection stays distinguishable by the row background.
                fontWeight: "600",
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
          {metaParts.length > 0 && (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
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
            </View>
          )}
        </View>
        {badgeLabel && <StatusBadge label={badgeLabel} visual={visual} />}
      </Pressable>
      <View ref={menuTriggerRef} collapsable={false}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`工作区操作 ${title}`}
          onPress={(event) =>
            measureTriggerAnchor(menuTriggerRef.current, event, (anchor) =>
              onOpenMenu(reference, anchor),
            )
          }
          hitSlop={coarse ? ROW_MENU_COARSE_HIT_SLOP : 6}
          style={{
            width: ROW_MENU_VISUAL_SIZE,
            height: ROW_MENU_VISUAL_SIZE,
            alignItems: "center",
            justifyContent: "center",
            padding: 0,
            borderRadius: 4,
          }}
        >
          <Icon name="MoreHorizontal" size={fs(14)} color={theme.colors.foregroundMuted} />
        </Pressable>
      </View>
      {hasSessionCount && sessionSummary && (
        <View
          style={{
            marginLeft: coarse ? 6 : 4,
            flexShrink: 0,
            alignItems: "flex-end",
            justifyContent: "center",
          }}
        >
          <CountBadge
            activeCount={sessionSummary.active}
            totalCount={sessionSummary.total}
            indicator={effectiveIndicator}
            activeColor={sessionCountColorValue}
            testID="workspace-session-count"
            theme={theme}
          />
        </View>
      )}
    </View>
    {sessionsOpen && activeSessionTree && (activeSessionTree.roots.length > 0 || hiddenIdleCount > 0) && (
      <View
        testID="workspace-session-block"
        style={{ position: "relative", marginBottom: SESSION_BLOCK_BOTTOM_GAP }}
      >
        <View
          testID="workspace-session-guide"
          pointerEvents="none"
          style={{
            position: "absolute",
            left: WORKSPACE_ROW_PADDING_LEFT + workspaceArrowSlotWidth(compact, coarse) / 2 - 0.5,
            top: 0,
            bottom: 0,
            width: 1,
            backgroundColor: theme.colors.border,
          }}
        />
        <SessionList
          tree={activeSessionTree}
          idleTree={sessionView?.withIdleTree ?? null}
          idleCount={hiddenIdleCount}
          idleScopeKey={searching ? `search:${searchTerms.join("\u0000")}` : "normal"}
          theme={theme}
          compact={compact}
          onOpenSession={onOpenSession}
          nowMs={nowMs}
          autoExpanded={autoExpandSessions && !temporarilyCollapsedBySearch}
          onOpenMenu={onOpenSessionMenu}
          workspaceFocusRef={workspaceFocusRef}
          registerSessionFocusTarget={registerSessionFocusTarget}
          onFocusSession={onFocusSession}
          onBlurSession={onBlurSession}
        />
      </View>
    )}
    </>
  );
});

function CountBadge({
  activeCount,
  totalCount,
  indicator,
  theme,
  activeColor: activeColorOverride,
  testID,
  showZero = false,
}: {
  activeCount: number;
  totalCount: number;
  indicator: WorkspaceIndicator;
  theme: PluginSidebarViewProps["theme"];
  /** R160: explicit numerator colour (workspace session counts pass the most urgent session kind). */
  activeColor?: string;
  testID?: string;
  /** R160: group headers always show an accurate count, including a muted 0 for a visible zero-session group. Workspace rows keep omitting the badge. */
  showZero?: boolean;
}) {
  const fs = useScaleSize();
  if (totalCount <= 0) {
    if (!showZero) return null;
    return (
      <View testID={testID} style={{ flexDirection: "row", alignItems: "center", flexShrink: 0 }}>
        <Text style={{ fontSize: fs(11), color: theme.colors.foregroundMuted }}>0</Text>
      </View>
    );
  }
  if (activeCount <= 0) {
    return (
      <View testID={testID} style={{ flexDirection: "row", alignItems: "center", flexShrink: 0 }}>
        <Text style={{ fontSize: fs(11), color: theme.colors.foregroundMuted }}>{totalCount}</Text>
      </View>
    );
  }
  const activeColor =
    activeColorOverride ??
    (indicator === "done" ? theme.colors.accent : indicatorColor(indicator, theme.colors));
  return (
    <View testID={testID} style={{ flexDirection: "row", alignItems: "center", flexShrink: 0 }}>
      <Text style={{ fontSize: fs(11), fontWeight: "600", color: activeColor }}>
        {activeCount}
      </Text>
      <Text style={{ fontSize: fs(11), color: theme.colors.foregroundMuted }}>
        /{totalCount}
      </Text>
    </View>
  );
}

interface WorkspaceSessionBindings {
  sessionViews: ReadonlyMap<string, WorkspaceSessionsView>;
  /** R211: workspaces with input rows but zero visible top-level sessions (resolved done). */
  filteredEmptyWorkspaces: ReadonlySet<string>;
  expandedWorkspaceSet: ReadonlySet<string>;
  /** Search-scoped, non-persisted temporary collapses for auto-expanded title hits. */
  searchCollapsedWorkspaceSet: ReadonlySet<string>;
  searchTerms: readonly string[];
  hostLabels: ReadonlyMap<string, string>;
  nowMs: number;
  onToggleSessions: (workspaceKey: string) => void;
  onOpenSessionMenu: (ref: AgentRef, anchor: AnchorRect) => void;
  onOpenSession: (ref: AgentRef) => void;
  /** R160 addendum 2: keyboard focus recovery for rows that leave the list. */
  registerSessionFocusTarget: (key: string, target: FocusableHandle | null) => void;
  onFocusSession: (
    key: string,
    workspaceKey: string,
    rowTarget: FocusableHandle | null,
    workspaceTarget: FocusableHandle | null,
  ) => void;
  onBlurSession: (key: string) => void;
}

interface ProjectSectionProps extends WorkspaceSessionBindings {
  section: ProjectSectionModel;
  collapsed: boolean;
  searching: boolean;
  hostOnline: boolean;
  activeWorkspaceKey: string | null;
  compact: boolean;
  theme: PluginSidebarViewProps["theme"];
  navigation: PluginSidebarViewProps["navigation"];
  onToggle: (projectKey: string) => void;
  onOpenWorkspaceMenu: (ref: WorkspaceRef, anchor: AnchorRect) => void;
  onOpenProjectMenu: (ref: ProjectRef, hostOnline: boolean, anchor: AnchorRect) => void;
}

/**
 * Header row plus workspace list shared by real project sections and the
 * placeholder groups (unassigned / projectless). `leadingIcon` and
 * `headerActions` are only supplied for real projects.
 */
function ProjectSectionFrame({
  section,
  collapsed,
  searching,
  compact,
  theme,
  navigation,
  activeWorkspaceKey,
  onToggle,
  onOpenWorkspaceMenu,
  sessionViews,
  filteredEmptyWorkspaces,
  expandedWorkspaceSet,
  searchCollapsedWorkspaceSet,
  searchTerms,
  hostLabels,
  nowMs,
  onToggleSessions,
  onOpenSessionMenu,
  onOpenSession,
  registerSessionFocusTarget,
  onFocusSession,
  onBlurSession,
  displayName,
  noun,
  leadingIcon,
  headerActions,
}: ProjectSectionProps & {
  displayName: string;
  noun: string;
  leadingIcon?: ReactNode;
  headerActions?: ReactNode;
}) {
  const fs = useScaleSize();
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
          accessibilityLabel={`切换${noun} ${displayName}${sessionSummaryAccessibility(section.sessionSummary)}`}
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
          {leadingIcon}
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
            activeCount={section.sessionSummary.active}
            totalCount={section.sessionSummary.total}
            indicator={section.indicator}
            activeColor={sessionCountColor(section.sessionSummary.leadKind, theme.colors)}
            testID="project-count"
            showZero
            theme={theme}
          />
        </Pressable>
        {headerActions}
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
              hostLabels={hostLabels}
              searchTerms={searchTerms}
              sessionView={sessionViews.get(wsRef.key)}
              filteredEmpty={filteredEmptyWorkspaces.has(wsRef.key)}
              registerSessionFocusTarget={registerSessionFocusTarget}
              onFocusSession={onFocusSession}
              onBlurSession={onBlurSession}
              savedSessionsExpanded={expandedWorkspaceSet.has(wsRef.key)}
              temporarilyCollapsedBySearch={searchCollapsedWorkspaceSet.has(wsRef.key)}
              nowMs={nowMs}
              onToggleSessions={onToggleSessions}
              onOpenSessionMenu={onOpenSessionMenu}
              onOpenSession={onOpenSession}
            />
          ))}
        </View>
      )}
    </View>
  );
}

/** A real project: resolves the live snapshot and offers project actions. */
function RealProjectSection(props: ProjectSectionProps) {
  const { section, hostOnline, theme, navigation, onOpenProjectMenu } = props;
  const fs = useScaleSize();
  const coarse = isCoarsePointer();
  // R140 R3: project header +/… controls stay compact on fine pointers and
  // become real 44x44 hit targets on coarse-pointer touch devices.
  const headerActionStyle = coarse
    ? { minWidth: TOUCH_TARGET_SIZE, minHeight: TOUCH_TARGET_SIZE, alignItems: "center" as const, justifyContent: "center" as const, padding: 4, borderRadius: 4 }
    : { padding: 4, borderRadius: 4 };
  const menuTriggerRef = useRef<View>(null);
  const project = useProject(section.projectRef);
  if (!project) return null;
  const displayName = project.displayName;

  return (
    <ProjectSectionFrame
      {...props}
      displayName={displayName}
      noun="项目"
      leadingIcon={
        <ProjectIcon project={section.projectRef} displayName={displayName} size={fs(15)} />
      }
      headerActions={
        <>
          {hostOnline && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`在 ${displayName} 新建工作区`}
              onPress={() => navigation.openProject(section.projectRef)}
              hitSlop={6}
              style={headerActionStyle}
            >
              <Icon name="Plus" size={fs(13)} color={theme.colors.foregroundMuted} />
            </Pressable>
          )}
          <View ref={menuTriggerRef} collapsable={false}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`项目操作 ${displayName}`}
              onPress={(event) =>
                measureTriggerAnchor(menuTriggerRef.current, event, (anchor) =>
                  onOpenProjectMenu(section.projectRef, hostOnline, anchor),
                )
              }
              hitSlop={6}
              style={headerActionStyle}
            >
              <Icon name="MoreHorizontal" size={fs(13)} color={theme.colors.foregroundMuted} />
            </Pressable>
          </View>
        </>
      }
    />
  );
}

/**
 * Placeholder groups (unassigned syncing / projectless). They have no project
 * snapshot: never call `useProject`, never render the project icon, the `+`
 * new-workspace button or the `···` project menu.
 */
function PlaceholderProjectSection(props: ProjectSectionProps) {
  const { section } = props;
  const displayName = section.fallbackDisplayName ?? section.projectRef.id;
  return <ProjectSectionFrame {...props} displayName={displayName} noun="分组" />;
}

function ProjectSection(props: ProjectSectionProps) {
  if (props.section.kind === "project") return <RealProjectSection {...props} />;
  return <PlaceholderProjectSection {...props} />;
}

function PinnedSection({
  pinnedRefs,
  sessionSummary,
  collapsed,
  searching,
  hostLabelMap,
  activeWorkspaceKey,
  compact,
  theme,
  navigation,
  onToggle,
  onOpenWorkspaceMenu,
  sessionViews,
  filteredEmptyWorkspaces,
  expandedWorkspaceSet,
  searchCollapsedWorkspaceSet,
  searchTerms,
  hostLabels,
  nowMs,
  onToggleSessions,
  onOpenSessionMenu,
  onOpenSession,
  registerSessionFocusTarget,
  onFocusSession,
  onBlurSession,
}: WorkspaceSessionBindings & {
  pinnedRefs: readonly WorkspaceRef[];
  sessionSummary: SessionSummary;
  collapsed: boolean;
  searching: boolean;
  hostLabelMap: ReadonlyMap<string, string>;
  activeWorkspaceKey: string | null;
  compact: boolean;
  theme: PluginSidebarViewProps["theme"];
  navigation: PluginSidebarViewProps["navigation"];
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
        accessibilityLabel={`切换置顶分组${sessionSummaryAccessibility(sessionSummary)}`}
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
        <Icon name="Pin" size={fs(12)} color={theme.colors.foregroundMuted} />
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
          activeCount={sessionSummary.active}
          totalCount={sessionSummary.total}
          indicator="done"
          activeColor={sessionCountColor(sessionSummary.leadKind, theme.colors)}
          testID="pinned-count"
          showZero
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
              hostLabels={hostLabels}
              searchTerms={searchTerms}
              sessionView={sessionViews.get(wsRef.key)}
              filteredEmpty={filteredEmptyWorkspaces.has(wsRef.key)}
              registerSessionFocusTarget={registerSessionFocusTarget}
              onFocusSession={onFocusSession}
              onBlurSession={onBlurSession}
              savedSessionsExpanded={expandedWorkspaceSet.has(wsRef.key)}
              temporarilyCollapsedBySearch={searchCollapsedWorkspaceSet.has(wsRef.key)}
              nowMs={nowMs}
              onToggleSessions={onToggleSessions}
              onOpenSessionMenu={onOpenSessionMenu}
              onOpenSession={onOpenSession}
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
  onToggle,
  onOpenWorkspaceMenu,
  sessionViews,
  filteredEmptyWorkspaces,
  expandedWorkspaceSet,
  searchCollapsedWorkspaceSet,
  searchTerms,
  hostLabels,
  nowMs,
  onToggleSessions,
  onOpenSessionMenu,
  onOpenSession,
  registerSessionFocusTarget,
  onFocusSession,
  onBlurSession,
}: WorkspaceSessionBindings & {
  section: StatusSectionModel;
  collapsed: boolean;
  searching: boolean;
  hostLabelMap: ReadonlyMap<string, string>;
  activeWorkspaceKey: string | null;
  compact: boolean;
  theme: PluginSidebarViewProps["theme"];
  navigation: PluginSidebarViewProps["navigation"];
  onToggle: (groupKey: string) => void;
  onOpenWorkspaceMenu: (ref: WorkspaceRef, anchor: AnchorRect) => void;
}) {
  const fs = useScaleSize();
  const expanded = searching || !collapsed;
  return (
    <View style={{ marginBottom: 4 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`切换状态 ${section.label}${sessionSummaryAccessibility(section.sessionSummary)}`}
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
        <CountBadge
          activeCount={section.sessionSummary.active}
          totalCount={section.sessionSummary.total}
          indicator={section.indicator}
          activeColor={sessionCountColor(section.sessionSummary.leadKind, theme.colors)}
          testID="status-count"
          showZero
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
              hostLabels={hostLabels}
              searchTerms={searchTerms}
              sessionView={sessionViews.get(wsRef.key)}
              filteredEmpty={filteredEmptyWorkspaces.has(wsRef.key)}
              statusViewIndicator={section.indicator}
              registerSessionFocusTarget={registerSessionFocusTarget}
              onFocusSession={onFocusSession}
              onBlurSession={onBlurSession}
              savedSessionsExpanded={expandedWorkspaceSet.has(wsRef.key)}
              temporarilyCollapsedBySearch={searchCollapsedWorkspaceSet.has(wsRef.key)}
              nowMs={nowMs}
              onToggleSessions={onToggleSessions}
              onOpenSessionMenu={onOpenSessionMenu}
              onOpenSession={onOpenSession}
            />
          ))}
        </View>
      )}
    </View>
  );
}

function HostHeader({
  host,
  sessionSummary,
  expanded,
  compact,
  theme,
  onToggle,
}: {
  host: HostSummaryLike;
  sessionSummary: SessionSummary;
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
      accessibilityLabel={`主机 ${host.label}${sessionSummaryAccessibility(sessionSummary)}`}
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
        activeCount={sessionSummary.active}
        totalCount={sessionSummary.total}
        indicator="done"
        activeColor={sessionCountColor(sessionSummary.leadKind, theme.colors)}
        testID="host-count"
        showZero
        theme={theme}
      />
    </Pressable>
  );
}

function AnchoredActionMenu({
  action,
  allSessions,
  theme,
  navigation,
  onChangeAction,
  onClose,
}: {
  action: MenuAction;
  allSessions: readonly SessionRowSnapshot[];
  theme: PluginSidebarViewProps["theme"];
  navigation: PluginSidebarViewProps["navigation"];
  onChangeAction: (next: MenuAction) => void;
  onClose: () => void;
}) {
  if (action.target === "session") {
    return (
      <SessionPopoverMenu
        action={action}
        allSessions={allSessions}
        theme={theme}
          navigation={navigation}
          onChangeAction={onChangeAction}
          onClose={onClose}
        />
    );
  }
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
        onChangeAction={onChangeAction}
        onClose={onClose}
      />
  );
}

/** R67: one compact inline rename editor/footer shared by workspace and session actions. */
function RenameFooter({ theme, busy, canSubmit, onCancel, onSubmit, submitLabel = "保存" }: {
  theme: PluginSidebarViewProps["theme"]; busy: boolean; canSubmit: boolean; onCancel: () => void; onSubmit: () => void; submitLabel?: string;
}) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 6, paddingHorizontal: 6, paddingBottom: 4, paddingTop: 4 }}>
      <AnchorCompactButton theme={theme} label="取消" borderColor={theme.colors.border} backgroundColor="transparent" textColor={theme.colors.foreground} disabled={busy} onPress={onCancel} />
      <AnchorCompactButton theme={theme} label={busy ? "保存中…" : submitLabel} borderColor={theme.colors.accent} backgroundColor={theme.colors.accent} textColor={theme.colors.accentForeground} disabled={busy || !canSubmit} onPress={onSubmit} />
    </View>
  );
}

function RenameEditor({ heading, draft, placeholder, error, theme, busy, onChange, onCancel, onSubmit }: {
  heading: string; draft: string; placeholder: string; error: string | null; theme: PluginSidebarViewProps["theme"]; busy: boolean; onChange: (text: string) => void; onCancel: () => void; onSubmit: () => void;
}) {
  const fs = useScaleSize();
  return (
    <View style={{ paddingHorizontal: 8, paddingTop: 8, paddingBottom: 4, gap: 4 }}>
      <Text numberOfLines={1} style={{ fontSize: fs(12), fontWeight: "600", color: theme.colors.foreground }}>{heading}</Text>
      <TextInput
        accessibilityLabel={heading}
        testID="rename-session-input"
        value={draft}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={theme.colors.foregroundMuted}
        editable={!busy}
        autoFocus
        maxLength={1000}
        onKeyPress={(event: { nativeEvent?: { key?: string } }) => {
          const key = event?.nativeEvent?.key;
          if (key === "Escape" && !busy) onCancel();
          if (key === "Enter") onSubmit();
        }}
        style={{ borderWidth: 1, borderColor: error ? theme.colors.statusDanger : theme.colors.border, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4, fontSize: fs(12), color: theme.colors.foreground, backgroundColor: theme.colors.surface1 }}
      />
      {error ? <Text testID="rename-error" style={{ fontSize: fs(11), lineHeight: fs(15), color: theme.colors.statusDanger }}>{error}</Text> : null}
    </View>
  );
}

function WorkspacePopoverMenu({
  action,
    theme,
    onChangeAction,
    onClose,
  }: {
  action: Extract<MenuAction, { target: "workspace" }>;
    theme: PluginSidebarViewProps["theme"];
    onChangeAction: (next: MenuAction) => void;
    onClose: () => void;
  }) {
  const fs = useScaleSize();
  const paseo = usePaseo();
  const toast = useToast();
  const workspace = useWorkspace(action.ref);
  // Archiving stops the workspace's agents; the count comes from the live agent
  // collection plus the workspace's own native waiting indicator. Agent refs do
  // not carry their workspace, so the query groups by `workspace.key`.
  const runningAgentGroups = useAgents({
    where: (agent) => agent.status === "running" && agent.workspace.key === action.ref.key,
    groupBy: (agent) => agent.workspace.key,
  });
  const [busy, setBusy] = useState(false);
  // 0.22.0 safer-archive: the host may block an archive with warnings (running
  // agents, directory contents about to be deleted, plugin checks). A blocked
  // attempt changes nothing; the warnings stay visible in the popover until the
  // user explicitly forces a second attempt. Older hosts never send warnings.
  const [archiveWarnings, setArchiveWarnings] = useState<WorkspaceArchiveWarning[] | null>(null);

  if (!workspace) return null;

  const activeAgents = summarizeActiveAgents({
    runningWorkspaceKeys: runningAgentGroups.flatMap((group) =>
      group.items.map(() => group.key),
    ),
    waitingWorkspaceKeys: workspace.indicator === "waiting" ? [action.ref.key] : [],
    scopeWorkspaceKeys: new Set([action.ref.key]),
  });
  const activeAgentWarning = activeAgents.total > 0 ? `将中断 ${activeAgents.total} 个活跃代理` : null;

  const title = workspaceDisplayTitle(workspace);
  const pinned = Boolean(workspace.pinnedAt);

  const runAction = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      onClose();
    } catch (err) {
      toast.error(formatUiError(err));
    } finally {
      setBusy(false);
    }
  };

  // Two-step archive confirmation: the first attempt lets the host run its safety
  // checks; when blocked, the popover stays open with the host's warnings and the
  // confirm button becomes an explicit force retry (`force` skips the checks).
  // Hosts without the warnings capability archive directly on the first attempt.
  const runArchive = async (force: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await paseo.workspaces
        .ref(action.ref)
        .archive(force ? { force: true } : undefined);
      if (result.archivedAt) {
        toast.show("已归档工作区", { variant: "success" });
        onClose();
        return;
      }
      if (result.warnings && result.warnings.length > 0) {
        setArchiveWarnings(result.warnings);
        return;
      }
      throw new Error(result.error ?? "主机未确认工作区归档");
    } catch (err) {
      toast.error(formatUiError(err));
    } finally {
      setBusy(false);
    }
  };

  const width = action.kind === "rename" ? 244 : action.kind === "archive" ? 232 : 184;
  const estimatedHeight =
    action.kind === "rename"
      ? 108
      : action.kind === "archive"
        ? archiveWarnings
          ? 116 + archiveWarnings.length * 15
          : activeAgentWarning
            ? 98
            : 82
        : workspace.branch
          ? 186
          : 150;

  // Fixed bottom action rows (L2, dispatch 82-A): rendered in AnchorMenu's
  // flexShrink:0 footer slot so warnings / big text / short viewports can never
  // push the confirm action out of bounds. Compact r6 spacing.
  const footerRowStyle = {
    flexDirection: "row" as const,
    justifyContent: "flex-end" as const,
    gap: 6,
    paddingHorizontal: 6,
    paddingBottom: 4,
    paddingTop: 4,
  };
  const submitWorkspaceRename = () => {
    if (busy || action.kind !== "rename") return;
    void runAction(async () => {
      const next = action.draft.trim();
      await paseo.workspaces.ref(action.ref).setTitle(next || null);
      toast.show("名称已更新", { variant: "success" });
    });
  };
  const renameFooter = (
    <RenameFooter theme={theme} busy={busy} canSubmit onCancel={onClose} onSubmit={submitWorkspaceRename} />
  );
  const archiveFooter = (
    <View style={footerRowStyle}>
      <AnchorCompactButton
        theme={theme}
        label="取消"
        borderColor={theme.colors.border}
        backgroundColor="transparent"
        textColor={theme.colors.foreground}
        disabled={busy}
        onPress={onClose}
      />
      <AnchorCompactButton
        theme={theme}
        label={busy ? "归档中…" : archiveWarnings ? "强制归档" : "归档"}
        borderColor={theme.colors.statusDanger}
        backgroundColor={theme.colors.statusDanger}
        textColor={theme.colors.accentForeground}
        disabled={busy}
        onPress={() => void runArchive(Boolean(archiveWarnings))}
      />
    </View>
  );

  return (
    <AnchorMenu
      anchor={action.anchor}
      width={width}
      estimatedHeight={estimatedHeight}
        busy={busy}
        theme={theme}
        onClose={onClose}
        footer={action.kind === "rename" ? renameFooter : action.kind === "archive" ? archiveFooter : undefined}
    >
      {action.kind === "menu" && (
        <View>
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
        <RenameEditor heading="重命名工作区" draft={action.draft} placeholder="输入新名称（留空则恢复默认）" error={null} theme={theme} busy={busy} onChange={(text) => onChangeAction({ ...action, draft: text })} onCancel={onClose} onSubmit={submitWorkspaceRename} />
      )}

      {action.kind === "archive" && (
        <View style={{ paddingHorizontal: 8, paddingTop: 8, paddingBottom: 4, gap: 4 }}>
          <Text
            numberOfLines={1}
            style={{ fontSize: fs(12), lineHeight: fs(16), fontWeight: "600", color: theme.colors.foreground }}
          >
            归档「{title}」？
          </Text>
          {!archiveWarnings && !activeAgentWarning && (
            <Text numberOfLines={1} style={{ fontSize: fs(11), lineHeight: fs(15), color: theme.colors.foregroundMuted }}>
              仅隐藏，不删除磁盘文件
            </Text>
          )}
          {activeAgentWarning && !archiveWarnings && (
            <Text
              numberOfLines={1}
              style={{ fontSize: fs(11), lineHeight: fs(15), color: theme.colors.statusWarning }}
            >
              {activeAgentWarning}
            </Text>
          )}
          {archiveWarnings && (
            <View style={{ gap: 4 }}>
              <Text
                style={{
                  fontSize: fs(11),
                  lineHeight: fs(15),
                  fontWeight: "600",
                  color: theme.colors.statusWarning,
                }}
              >
                主机阻止了本次归档：
              </Text>
              {archiveWarnings.map((warning, index) => (
                <Text
                  key={`${warning.code ?? "warning"}-${index}`}
                  style={{ fontSize: fs(11), lineHeight: fs(15), color: theme.colors.statusWarning }}
                >
                  {warning.plugin ? `${warning.plugin.name}：${formatUiError(warning.message)}` : formatUiError(warning.message)}
                </Text>
              ))}
            </View>
          )}
        </View>
      )}
    </AnchorMenu>
  );
}

function SessionPopoverMenu({
  action,
  allSessions,
  theme,
    navigation,
    onChangeAction,
    onClose,
  }: {
  action: Extract<MenuAction, { target: "session" }>;
  allSessions: readonly SessionRowSnapshot[];
  theme: PluginSidebarViewProps["theme"];
    navigation: PluginSidebarViewProps["navigation"];
    onChangeAction: (next: MenuAction) => void;
    onClose: () => void;
  }) {
  const fs = useScaleSize();
  const paseo = usePaseo();
  const toast = useToast();
  const session = useAgent(action.ref);
  const hosts = useHosts();
  const renameSession = useRpc(renameSessionRpc);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [outcomeUnknown, setOutcomeUnknown] = useState(false);
  if (!session) return null;

  const title = sessionDisplayTitle(session);
  // Counts come from the whole unfiltered snapshot (including collapsed,
  // hidden-by-limit and background children), never from rendered rows.
  const archiveImpact = computeSessionArchiveImpact(allSessions, session);
  const archiveSummary = sessionArchiveSummary(session, archiveImpact);

  const handleOpen = () => {
    if (busy) return;
    try {
      navigation.openAgent(action.ref);
      onClose();
    } catch (err) {
      toast.error(formatUiError(err));
    }
  };

  const handleCopyId = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await copyText(session.id);
      toast.show("已复制会话 ID", { variant: "success" });
      onClose();
    } catch (err) {
      toast.error(formatUiError(err));
    } finally {
      setBusy(false);
    }
  };

  // Exactly one archive call per explicit confirmation. A definite failure
  // keeps the menu open for a manual retry; an unknown outcome locks the
  // confirm action and never resends on its own.
  const runArchive = async () => {
    if (busy || outcomeUnknown) return;
    setBusy(true);
    setErrorMessage(null);
    try {
      const result = await paseo.agents.ref(action.ref).archive();
      if (result && typeof result.archivedAt === "string" && result.archivedAt.length > 0) {
        toast.show("已归档会话", { variant: "success" });
        onClose();
        return;
      }
      throw new Error("主机未确认会话归档");
    } catch (err) {
      const classified = classifySessionArchiveError(err);
      if (classified.outcomeUnknown) {
        setOutcomeUnknown(true);
        setErrorMessage(SESSION_ARCHIVE_UNKNOWN_MESSAGE);
        toast.error(formatUiError(SESSION_ARCHIVE_UNKNOWN_MESSAGE));
      } else {
        const message = formatUiError(err);
        setErrorMessage(message);
        toast.error(message);
      }
    } finally {
      setBusy(false);
    }
  };

  const renameState = action.kind === "rename" ? sessionRenameDraftState(action.draft, title) : null;
  const submitSessionRename = async () => {
    if (action.kind !== "rename" || busy || outcomeUnknown) return;
    if (!renameState?.valid) return;
    if (!renameState.changed) {
      onClose();
      return;
    }
    setBusy(true);
    setErrorMessage(null);
    try {
      const result = await executeSessionRename({
        targetServerId: action.ref.hostId,
        hosts,
        poolEntries: getRenameRpcPoolEntries(),
        fallbackInvoke: asRenameSessionInvoke(renameSession),
        input: { agentId: action.ref.id, title: renameState.title },
      });
      if (result.ok) {
        toast.show(result.message, { variant: "success" });
        onClose();
        return;
      }
      const message = formatUiError(result.message);
      if (result.outcomeUnknown) setOutcomeUnknown(true);
      setErrorMessage(message);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  };
  const submitFromKeyboard = () => {
    if (action.kind !== "rename" || busy || outcomeUnknown || !renameState?.valid) return;
    if (!renameState.changed) {
      onClose();
      return;
    }
    void submitSessionRename();
  };

  const width = action.kind === "menu" ? 190 : 244;
  const estimatedHeight = action.kind === "menu"
    ? 190
    : action.kind === "rename"
      ? 108 + (errorMessage ? 34 : 0)
      : 94 + (archiveSummary ? 19 : 0) + (errorMessage ? 34 : 0);
  const footerRowStyle = {
    flexDirection: "row" as const,
    justifyContent: "flex-end" as const,
    gap: 6,
    paddingHorizontal: 6,
    paddingBottom: 4,
    paddingTop: 4,
  };
  const confirmLabel = busy
    ? "归档中…"
    : outcomeUnknown
      ? "结果未知"
      : "归档";
  const archiveFooter = (
    <View style={footerRowStyle}>
      <AnchorCompactButton
        theme={theme}
        label="取消"
        borderColor={theme.colors.border}
        backgroundColor="transparent"
        textColor={theme.colors.foreground}
        disabled={busy}
        onPress={onClose}
      />
      <AnchorCompactButton
        theme={theme}
        label={confirmLabel}
        borderColor={theme.colors.statusDanger}
        backgroundColor={theme.colors.statusDanger}
        textColor={theme.colors.accentForeground}
        disabled={busy || outcomeUnknown}
        onPress={() => void runArchive()}
      />
    </View>
  );
  const renameFooter = (
    <RenameFooter
      theme={theme}
      busy={busy}
      canSubmit={Boolean(renameState?.valid && !outcomeUnknown)}
      onCancel={onClose}
      onSubmit={() => void submitSessionRename()}
    />
  );

  return (
    <AnchorMenu
      anchor={action.anchor}
      width={width}
      estimatedHeight={estimatedHeight}
        busy={busy}
        theme={theme}
        onClose={onClose}
        footer={action.kind === "archive" ? archiveFooter : action.kind === "rename" ? renameFooter : undefined}
    >
      {action.kind === "menu" && (
        <View>
          <AnchorMenuItem
            icon="ExternalLink"
            label="打开"
            color={theme.colors.foreground}
            theme={theme}
            disabled={busy}
            onPress={handleOpen}
          />
          <AnchorMenuItem
            icon="Copy"
            label="复制会话 ID"
            color={theme.colors.foreground}
            theme={theme}
            disabled={busy}
            onPress={() => void handleCopyId()}
          />
          <AnchorMenuItem
            icon="Pencil"
            label="重命名"
            color={theme.colors.foreground}
            theme={theme}
            disabled={busy}
            onPress={() => {
              setErrorMessage(null);
              setOutcomeUnknown(false);
              onChangeAction({ target: "session", kind: "rename", ref: action.ref, draft: title, anchor: action.anchor });
            }}
          />
          <AnchorMenuDivider theme={theme} />
          <AnchorMenuItem
            icon="Archive"
            label="归档会话"
            color={theme.colors.statusDanger}
            theme={theme}
            disabled={busy}
            onPress={() => {
              setErrorMessage(null);
              setOutcomeUnknown(false);
              onChangeAction({ target: "session", kind: "archive", ref: action.ref, anchor: action.anchor });
            }}
          />
        </View>
      )}

      {action.kind === "archive" && (
        <View style={{ paddingHorizontal: 8, paddingTop: 8, paddingBottom: 4, gap: 4 }}>
          <Text
            numberOfLines={1}
            style={{ fontSize: fs(12), lineHeight: fs(16), fontWeight: "600", color: theme.colors.foreground }}
          >
            归档「{title}」？
          </Text>
          {archiveSummary && (
            <Text
              numberOfLines={1}
              style={{
                fontSize: fs(11),
                lineHeight: fs(15),
                color: archiveSummary.includes("中断") ? theme.colors.statusWarning : theme.colors.foregroundMuted,
              }}
            >
              {archiveSummary}
            </Text>
          )}
          {errorMessage && (
            <Text style={{ fontSize: fs(11), lineHeight: fs(15), color: theme.colors.statusDanger }}>
              {errorMessage}
            </Text>
          )}
        </View>
      )}
      {action.kind === "rename" && renameState && (
        <RenameEditor
          heading="重命名会话"
          draft={action.draft}
          placeholder="输入新的会话标题"
          // R140 R6: a fully cleared draft is an ordinary invalid form value;
          // show its "会话标题不能为空。" validation error like whitespace-only
          // drafts instead of hiding it while merely disabling Save.
          error={errorMessage ?? renameState.error}
          theme={theme}
          busy={busy || outcomeUnknown}
          onChange={(text) => onChangeAction({ ...action, draft: text })}
          onCancel={onClose}
          onSubmit={submitFromKeyboard}
        />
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
  // R222-R1 M01/c-152: blocked project removal is recoverable. Keep the
  // sanitized host warnings in the confirmation panel and require a second,
  // explicit "强制移除" click before sending force:true. Cancelling closes the
  // panel without another request; a failed forced attempt clears this state.
  const [removalBlocked, setRemovalBlocked] = useState<RemoveProjectBlockedWarning[] | null>(null);
  // Async RPC callbacks must not touch state or props after the popover closes.
  const mountedRef = useRef(true);
  const removalAbortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    setRemovalBlocked(null);
  }, [action.kind, action.ref.hostId, action.ref.id]);
  useEffect(() => {
    mountedRef.current = true;
    const controller = new AbortController();
    removalAbortRef.current = controller;
    return () => {
      mountedRef.current = false;
      controller.abort();
      if (removalAbortRef.current === controller) removalAbortRef.current = null;
    };
  }, []);

  // Removing a project archives every workspace under it, which stops that
  // project's running/waiting agents. Count them from the same live collections
  // the tree renders instead of trusting a stale workspace count. The query is
  // unfiltered by search/background settings; workspaces already archiving are
  // excluded because they will not be archived again by the removal.
  const projectWorkspaces = useWorkspaces({
    where: (workspace) =>
      workspaceProjectRef(workspace)?.key === action.ref.key && workspace.archivingAt === null,
  });
  const projectWorkspaceKeys = useMemo(
    () => new Set(projectWorkspaces.map((workspace) => workspace.key)),
    [projectWorkspaces],
  );
  const projectRunningAgents = useAgents({
    where: (agent) =>
      agent.status === "running" && projectWorkspaceKeys.has(agent.workspace.key),
    groupBy: (agent) => agent.workspace.key,
  });
  const projectWaitingWorkspaces = useWorkspaces({
    where: (workspace) =>
      workspaceProjectRef(workspace)?.key === action.ref.key && workspace.indicator === "waiting",
  });

  if (!project) return null;

  const projectActiveAgents = summarizeActiveAgents({
    runningWorkspaceKeys: projectRunningAgents.flatMap((group) =>
      group.items.map(() => group.key),
    ),
    waitingWorkspaceKeys: projectWaitingWorkspaces.map((workspace) => workspace.key),
    scopeWorkspaceKeys: projectWorkspaceKeys,
  }).total;
  const projectWorkspaceCount = projectWorkspaces.length;
  const removeSummary = projectActiveAgents > 0
    ? projectWorkspaceCount > 0
      ? `归档 ${projectWorkspaceCount} 个工作区并中断 ${projectActiveAgents} 个代理`
      : `将中断 ${projectActiveAgents} 个活跃代理`
    : projectWorkspaceCount > 0
      ? `归档 ${projectWorkspaceCount} 个工作区（外部项目目录不删除）`
      : "仅移除项目记录，外部项目目录不删除";

  const width = action.kind === "remove" ? 244 : 184;
  // The compact normal copy is one optional line; an exceptional host error
  // still expands the bounded scroll area for the full diagnostic + CLI row.
  const estimatedHeight =
    action.kind === "remove"
      ? removalBlocked
        ? 148 + removalBlocked.length * 30
        : action.errorMessage ? 268 : 98
      : 84;
  const cliDeleteCommand = `paseo project delete ${action.ref.id}`;

  // Fixed bottom action row (L2, dispatch 82-A): the long failure diagnostic
  // and the CLI copy row scroll above it; the confirm/retry action stays
  // reachable inside the window at any text size / viewport height.
  const removeFooter = (
    <View
      style={{
        flexDirection: "row",
        justifyContent: "flex-end",
        gap: 6,
        paddingHorizontal: 6,
        paddingBottom: 4,
        paddingTop: 4,
      }}
    >
      <AnchorCompactButton
        theme={theme}
        label="取消"
        borderColor={theme.colors.border}
        backgroundColor="transparent"
        textColor={theme.colors.foreground}
        disabled={busy}
        onPress={onClose}
      />
      <AnchorCompactButton
        theme={theme}
        label={
          busy
            ? retrying
              ? "重连中…"
              : removalBlocked
                ? "强制移除中…"
                : "移除中…"
            : removalBlocked
              ? "强制移除"
              : "移除"
        }
        borderColor={theme.colors.statusDanger}
        backgroundColor={theme.colors.statusDanger}
        textColor={theme.colors.accentForeground}
        disabled={busy}
        onPress={() => void handleConfirmRemove(removalBlocked !== null)}
      />
    </View>
  );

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
      toast.error(formatUiError(err));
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
      toast.error(formatUiError(err));
    }
  };

  const handleConfirmRemove = async (force: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await executeProjectRemoval({
        targetServerId: action.ref.hostId,
        projectId: action.ref.id,
        force,
        hostOnline: action.hostOnline,
        getHosts: () => hostsRef.current,
        fallbackInvoke: removeProject,
        isCancelled: () => !mountedRef.current,
        signal: removalAbortRef.current?.signal,
        onAttempting: () => {
          if (mountedRef.current) setRetrying(false);
        },
        onRetrying: () => {
          if (mountedRef.current) setRetrying(true);
        },
      });
      if (!mountedRef.current) return;
      if (isProjectRemovalBlockedResult(result)) {
        setRemovalBlocked(result.warnings);
        setRetrying(false);
        // Clear any previous terminal error; the warning list replaces it.
        onChangeAction({
          target: "project",
          kind: "remove",
          ref: action.ref,
          hostOnline: action.hostOnline,
          anchor: action.anchor,
        });
        return;
      }
      setRemovalBlocked(null);
      toast.show(force ? "已强制移除项目" : "已移除项目", { variant: "success" });
      onClose();
    } catch (err) {
      if (!mountedRef.current) return;
      setRemovalBlocked(null);
      const latestHost = hostsRef.current.find((h) => h.serverId === action.ref.hostId);
      const liveHostOnline = latestHost ? isHostOnline(latestHost) : action.hostOnline;
      // Judgment first (formatProjectRemovalError classifies the RAW error), then the
      // single display funnel redacts paths / adds the Chinese explanation at display time.
      const message = formatUiError(formatProjectRemovalError(err, {
        hostOnline: liveHostOnline,
        hosts: hostsRef.current,
      }));
      toast.error(message);
      // Persist the freshly-read status so a retry does not fall back to the
      // value captured when the menu was opened.
      onChangeAction({
        target: "project",
        kind: "remove",
        ref: action.ref,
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
        footer={action.kind === "remove" ? removeFooter : undefined}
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
                hostOnline: action.hostOnline,
                anchor: action.anchor,
              })
            }
          />
        </View>
      )}

      {action.kind === "remove" && (
        <View style={{ paddingHorizontal: 8, paddingTop: 8, paddingBottom: 4, gap: 4 }}>
          <Text
            numberOfLines={1}
            style={{ fontSize: fs(12), lineHeight: fs(16), fontWeight: "600", color: theme.colors.foreground }}
          >
            移除「{project.displayName}」？
          </Text>
          {!removalBlocked && (
            <Text
              numberOfLines={1}
              style={{
                fontSize: fs(11),
                lineHeight: fs(15),
                color: projectActiveAgents > 0 ? theme.colors.statusWarning : theme.colors.foregroundMuted,
              }}
            >
              {removeSummary}
            </Text>
          )}
          {removalBlocked && (
            <View style={{ gap: 4 }}>
              <Text
                style={{
                  fontSize: fs(11),
                  lineHeight: fs(15),
                  fontWeight: "600",
                  color: theme.colors.statusWarning,
                }}
              >
                主机阻止了本次移除：
              </Text>
              {removalBlocked.length === 0 && (
                <Text style={{ fontSize: fs(11), lineHeight: fs(15), color: theme.colors.statusWarning }}>
                  目标主机未返回具体警告。
                </Text>
              )}
              {removalBlocked.map((warning, index) => {
                const workspaceLabel = warning.workspaceId;
                const pluginPrefix = warning.pluginName ? `${warning.pluginName}：` : "";
                return (
                  <Text
                    key={`${warning.workspaceId}-${warning.code ?? "warning"}-${index}`}
                    style={{ fontSize: fs(11), lineHeight: fs(15), color: theme.colors.statusWarning }}
                  >
                    {`${workspaceLabel}：${pluginPrefix}${formatUiError(warning.message)}`}
                  </Text>
                );
              })}
              <Text style={{ fontSize: fs(11), lineHeight: fs(15), color: theme.colors.foregroundMuted }}>
                取消不会更改项目；点击「强制移除」才会继续。
              </Text>
            </View>
          )}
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
}: PluginSidebarViewProps) {
  const coarse = isCoarsePointer();
  const hosts = useHosts();
  const settings = useSettings(hostTreePreferences);
  const toast = useToast();
  const [searchQuery, setSearchQuery] = useState("");
  // Search-only expansion overrides. They live in component memory and reset
  // as soon as the normalized search changes or clears; preferences never see them.
  const [searchExpansion, setSearchExpansion] = useState<{
    readonly searchKey: string;
    readonly collapsed: ReadonlySet<string>;
  } | null>(null);
    const [menuAction, setMenuAction] = useState<MenuAction | null>(null);
  // One shared minute clock keeps relative times fresh without a timer per row.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const sessionDecodeCacheRef = useRef(new Map<string, { title: string; row: SessionRowSnapshot }>());
  const sessionIndexCacheRef = useRef<SessionIndexCache | null>(null);
  // R160 addendum 2: keyboard focus tracking. A row that becomes idle leaves
  // the list; if it held focus, the next commit moves focus to the owning
  // workspace button (still on the page) instead of letting it fall to <body>.
  const focusedSessionRef = useRef<{
    readonly key: string;
    readonly workspaceKey: string;
    readonly workspaceTarget: FocusableHandle | null;
  } | null>(null);
  const mountedSessionTargetsRef = useRef(new Map<string, FocusableHandle>());
  const registerSessionFocusTarget = useCallback((key: string, target: FocusableHandle | null) => {
    if (target) mountedSessionTargetsRef.current.set(key, target);
    else mountedSessionTargetsRef.current.delete(key);
  }, []);
  const handleSessionFocus = useCallback(
    (
      key: string,
      workspaceKey: string,
      _rowTarget: FocusableHandle | null,
      workspaceTarget: FocusableHandle | null,
    ) => {
      focusedSessionRef.current = { key, workspaceKey, workspaceTarget };
    },
    [],
  );
  const handleSessionBlur = useCallback((key: string) => {
    if (focusedSessionRef.current?.key === key) focusedSessionRef.current = null;
  }, []);
  useLayoutEffect(() => {
    const focused = focusedSessionRef.current;
    if (!focused) return;
    if (mountedSessionTargetsRef.current.has(focused.key)) return;
    focusedSessionRef.current = null;
    const workspaceTarget = focused.workspaceTarget;
    if (workspaceTarget && typeof workspaceTarget.focus === "function") {
      workspaceTarget.focus();
      return;
    }
    for (const target of mountedSessionTargetsRef.current.values()) {
      if (typeof target.focus === "function") {
        target.focus();
        return;
      }
    }
  });
  const searchToggleContextRef = useRef<{
    readonly searching: boolean;
    readonly searchKey: string;
    readonly sessionViews: ReadonlyMap<string, WorkspaceSessionsView>;
  } | null>(null);
  // Online hosts observed with a non-empty workspace inventory this session.
  // Used only for pruning stale expandedWorkspaceSessions on save.
  const workspaceReadyHostIdsRef = useRef(new Set<string>());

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
    workspaceKeys: [],
    readyWorkspaceHostIds: [],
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
        const result = await getPaseoClient(serverId).projects.list();
        return result.projects.length;
      },
      onUpdate: () => setReadinessTick((tick) => tick + 1),
    });
  }
  const readiness = readinessRef.current;
  useEffect(() => () => readiness.dispose(), [readiness]);

  // R160 addendum 4: official complete PaseoAgent snapshots for every online
  // host, through the public getPaseoClient(serverId).agents.list subscription.
  // The directory is plain TypeScript; this tick only asks React to re-render
  // after a snapshot/update/release. No polling and no per-agent refresh.
  // R50: `officialEvalNowMs` is the evaluation instant for pending-choice expiry
  // only. It is deliberately separate from the minute `nowMs` clock passed to
  // rows for relative times, so an ordinary live update never invalidates every
  // memoized SessionRow through a changed prop.
  const [, setOfficialStateTick] = useState(0);
  const [officialEvalNowMs, setOfficialEvalNowMs] = useState(() => Date.now());
  const officialDirectoryRef = useRef<OfficialAgentStateDirectory | null>(null);
  const officialOnlineHostIds = useMemo(
    () => hosts.filter((host) => isHostOnline(host)).map((host) => host.serverId),
    [hosts],
  );
  const officialOnlineHostIdsKey = officialOnlineHostIds.join("\u0000");
  const officialOnlineHostIdsRef = useRef(officialOnlineHostIds);
  officialOnlineHostIdsRef.current = officialOnlineHostIds;
  useEffect(() => {
    const directory = new OfficialAgentStateDirectory({
      getClient: (serverId) => getPaseoClient(serverId) as unknown as OfficialAgentsClient,
    });
    officialDirectoryRef.current = directory;
    // R50: both live snapshots and the directory's pending-choice expiry wake-up
    // refresh the evaluation clock; no extra subscription, RPC or polling.
    const unsubscribe = directory.subscribe(() => {
      setOfficialEvalNowMs(Date.now());
      setOfficialStateTick((tick) => tick + 1);
    });
    const initialHostIds = officialOnlineHostIdsRef.current;
    if (initialHostIds.length > 0) directory.setOnlineHosts(initialHostIds);
    return () => {
      unsubscribe();
      directory.dispose();
      if (officialDirectoryRef.current === directory) officialDirectoryRef.current = null;
    };
  }, []);
  useEffect(() => {
    officialDirectoryRef.current?.setOnlineHosts(officialOnlineHostIds);
    // officialOnlineHostIdsKey captures membership/content; the array itself may be a fresh derivation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [officialOnlineHostIdsKey]);

  const settingsRevision = settings.status === "ready" ? settings.revision : null;
  const settingsValues = settings.status === "ready" ? settings.values : null;
  useEffect(() => {
    prefSync.sync();
  }, [prefSync, settings.status, settingsRevision, settingsValues]);

  const prefs = prefValues;
  const textScale = textScaleFor(prefs.textSize, theme.fontSize?.base);
  const fs = makeScaleSize(textScale);
  // R153: the top search box is opt-in. While hidden it renders nothing and
  // contributes zero filter terms, so no invisible filtering state can linger.
  const searchEnabled = prefs.showSearchBar === true;
  const searchTerms = useMemo<readonly string[]>(
    () => (searchEnabled ? parseSearchTerms(searchQuery) : NO_SEARCH_TERMS),
    [searchEnabled, searchQuery],
  );
  const searching = searchTerms.length > 0;
  const searchKey = searching ? searchTerms.join("\u001f") : "";
  const updateSearchQuery = useCallback((next: string) => {
    setSearchQuery(next);
    const nextTerms = parseSearchTerms(next);
    const nextKey = nextTerms.length > 0 ? nextTerms.join("\u001f") : "";
    setSearchExpansion((previous) => {
      if (previous === null) return previous;
      // Same normalized search keeps its temporary presentation; a different
      // query or clearing search discards every override and restores saved state.
      return nextKey !== "" && previous.searchKey === nextKey ? previous : null;
    });
  }, []);
  useEffect(() => {
    if (searchEnabled) return;
    // Turning the box off forgets any hidden query, so re-enabling later starts
    // from a clean, unfiltered sidebar instead of resurrecting an old search.
    setSearchQuery((previous) => (previous === "" ? previous : ""));
    setSearchExpansion((previous) => (previous === null ? previous : null));
  }, [searchEnabled]);

  const hostLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const host of hosts) map.set(host.serverId, host.label);
    return map;
  }, [hosts]);

  // R47: the whole tree still holds exactly one session subscription. Each
  // immutable PluginAgentSnapshot is projected once into an encoded group
  // title (cached per snapshot object); decoded row objects are reused by group
  // key + title so unchanged rows keep their identity across renders.
  const sessionGroups = useAgents({ groupBy: encodeSessionGroup });
  const sessionRows: SessionRowSnapshot[] = [];
  const decodedSessions = sessionDecodeCacheRef.current;
  const seenSessionKeys = new Set<string>();
  for (const group of sessionGroups) {
    const title = group.title;
    if (typeof title !== "string") continue;
    const previous = decodedSessions.get(group.key);
    if (previous && previous.title === title) {
      sessionRows.push(previous.row);
      seenSessionKeys.add(group.key);
      continue;
    }
    const row = decodeSessionSnapshot(title);
    if (row) {
      decodedSessions.set(group.key, { title, row });
      seenSessionKeys.add(group.key);
      sessionRows.push(row);
    }
  }
  for (const key of [...decodedSessions.keys()]) {
    if (!seenSessionKeys.has(key)) decodedSessions.delete(key);
  }
  // RWS-01: publish only the pending-relevant light projection to the single
  // directory expiry timer. Child/sub-sessions (R72) never promote and never
  // drive it. RWS-207-T01: every top-level session — including background
  // sessions hidden by `showBackgroundSessions=false` — must be published so
  // its expiry is tracked while hidden; visibility only filters the listing.
  const lightPendingStates = new Map<string, LightSessionPendingState>();
  for (const row of sessionRows) {
    if (isChildSession(row)) continue;
    lightPendingStates.set(agentStateKey(row.hostId, row.id), {
      updatedAt: row.updatedAt ?? row.lastActivityAt,
      pendingChoices: row.pendingChoices ?? null,
      workbenchReview: row.workbenchReview ?? null,
      workbenchReviewStatus: row.workbenchReviewStatus,
    });
  }
  useEffect(() => {
    officialDirectoryRef.current?.setLightStates(lightPendingStates);
  });
  // Only workspace membership is needed so background workspaces with unarchived
  // agents stay visible even when `showBackgroundWorkspaces` is off. Background
  // helper agents are excluded: a background workspace whose only agents are its
  // own `background: true` helpers must not be forced visible.
  const workspacesWithAgents = new Set<string>();
  for (const row of sessionRows) {
    // R72: only top-level workspace sessions can force a hidden background
    // workspace visible; a child/sub-session is never a workspace session.
    if (!isChildSession(row) && !row.background) workspacesWithAgents.add(row.workspace.key);
  }
  const sessionIndexResult = buildSessionIndex(
    sessionRows,
    {
      showBackgroundSessions: prefs.showBackgroundSessions,
      searchTerms,
      fullAgentStates: officialDirectoryRef.current?.states,
      liveAgentHostIds: officialDirectoryRef.current?.liveHostIds,
      nowMs: officialEvalNowMs,
    },
    sessionIndexCacheRef.current,
  );
  sessionIndexCacheRef.current = sessionIndexResult.cache;
  const sessionViews = sessionIndexResult.views;
  const filteredEmptyWorkspaces = sessionIndexResult.filteredEmptyWorkspaces;
  searchToggleContextRef.current = { searching, searchKey, sessionViews };
  const activeSearchCollapsedSet =
    searching && searchExpansion?.searchKey === searchKey
      ? searchExpansion.collapsed
      : NO_TEMPORARY_SEARCH_COLLAPSES;

  const allProjectRefs = useProjects({ orderBy: "displayName" });
  const matchingProjectRefs = useProjects({
    orderBy: "displayName",
    where: (project) =>
      matchesProjectQuery(project, hostLabelMap.get(project.hostId) ?? project.hostId, searchTerms),
  });
  // Render stays pure: observing readiness mutates the probe registry and may
  // confirm an empty host, so it runs after commit instead of during render.
  useEffect(() => {
    readiness.observe(hosts, allProjectRefs);
  }, [readiness, hosts, allProjectRefs]);
  // Unfiltered workspace inventory for expanded-key cleanup and for per-workspace
  // search metadata used by group session sums. A running
  // search, hidden background workspace or archived-by-preference view must
  // never make an existing workspace look deleted. Readiness requires the
  // host be online AND have positively delivered workspace refs in this online
  // session; empty/loading/offline snapshots never prune expansion state.
  const workspaceInventoryGroups = useWorkspaces({
    groupBy: (ws) => ({ key: ws.ref.key, title: encodeWorkspaceSessionSearchMeta(ws) }),
  });
  const workspaceSearchMetaByKey = useMemo(() => {
    const map = new Map<string, WorkspaceSessionSearchMeta>();
    for (const group of workspaceInventoryGroups) {
      for (const ref of group.items) {
        const meta = decodeWorkspaceSessionSearchMeta(group.title);
        if (meta) map.set(ref.key, meta);
      }
    }
    return map;
  }, [workspaceInventoryGroups]);
  const allWorkspaceRefs = useMemo(
    () => workspaceInventoryGroups.flatMap((group) => (group.items.length > 0 ? [group.items[0]!] : [])),
    [workspaceInventoryGroups],
  );
  // R160 addendum 3: every group header sums the displayed SessionSummary of
  // its current member workspaces (same object the workspace row's CountBadge
  // renders, title-only search included). Group membership itself is unchanged.
  const workspaceSessionSummaries = useMemo(() => {
    const map = new Map<string, SessionSummary>();
    for (const [workspaceKey, view] of sessionViews) {
      const ownMatch = workspaceOwnMatchesSearch(
        hostLabelMap,
        workspaceSearchMetaByKey.get(workspaceKey),
        searchTerms,
      );
      const summary = selectDisplayedWorkspaceSessions(view, searching, ownMatch).sessionSummary;
      if (summary) map.set(workspaceKey, summary);
    }
    // R211: filtered-only workspaces get the shared zero/done summary so the
    // indicator resolver, status/project groups, running-first order and
    // section sums never fall back to the polluted native workspace.indicator.
    for (const workspaceKey of filteredEmptyWorkspaces) {
      if (!map.has(workspaceKey)) map.set(workspaceKey, EMPTY_DONE_SESSION_SUMMARY);
    }
    return map;
  }, [sessionViews, filteredEmptyWorkspaces, workspaceSearchMetaByKey, hostLabelMap, searchTerms, searching]);
  // R50: the single effective workspace indicator resolver shared by sorting
  // (运行优先), status/pinned/project grouping and the project-header glyph. It
  // reads the same displayed SessionSummary the row CountBadge renders, so a
  // pending-choice needs_input lead upgrades the workspace consistently even
  // while its row is folded. Other leads keep the host-native indicator.
  const resolveWorkspaceIndicator = useCallback(
    (workspace: PluginWorkspaceSnapshot): WorkspaceIndicator =>
      effectiveWorkspaceIndicator(workspace.indicator, workspaceSessionSummaries.get(workspace.ref.key)),
    [workspaceSessionSummaries],
  );
  // One workspace subscription feeds every view. Each workspace joins the
  // groups it belongs to (project, pinned, status, effective indicator) in a
  // single pass, so the store is filtered and sorted once per change rather
  // than five times; `partitionWorkspaceGroups` splits the result per view.
  const mergedWorkspaceGroups = useWorkspaces({
    where: (ws) =>
      isVisibleWorkspace(ws, prefs, workspacesWithAgents) &&
      (matchesWorkspaceQuery(ws, hostLabelMap.get(ws.hostId) ?? ws.hostId, searchTerms) ||
        (searching && (sessionViews.get(ws.ref.key)?.titleHit ?? false))),
    orderBy: (left, right) => compareWorkspaceSnapshots(left, right, prefs, resolveWorkspaceIndicator),
    groupBy: (ws) => workspaceGroupKeys(ws, resolveWorkspaceIndicator),
  });
  const {
    pinnedRefs,
    workspaceGroups,
    statusGroups,
    projectIndicatorGroups,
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
        searchTerms,
        workspaceSessionSummaries,
      }),
    [
      hosts,
      allProjectRefs,
      matchingProjectRefs,
      workspaceGroups,
      projectIndicatorGroups,
      searchTerms,
      workspaceSessionSummaries,
    ],
  );
  const statusSections = useMemo(
    () => assembleStatusSections({ statusGroups, workspaceSessionSummaries }),
    [statusGroups, workspaceSessionSummaries],
  );
  const pinnedSessionSummary = useMemo(
    () =>
      mergeSessionSummaries(
        pinnedRefs
          .map((ref) => workspaceSessionSummaries.get(ref.key))
          .filter((summary): summary is SessionSummary => summary !== undefined),
      ),
    [pinnedRefs, workspaceSessionSummaries],
  );

  const updatePrefs = useCallback(
    (change: PreferenceChange) => {
      prefSync.submit(change);
    },
    [prefSync],
  );
  const expandedWorkspaceSet = useMemo(
    () => new Set(prefs.expandedWorkspaceSessions),
    [prefs.expandedWorkspaceSessions],
  );
  const toggleWorkspaceSessions = useCallback(
    (workspaceKey: string) => {
      const context = searchToggleContextRef.current;
      if (context?.searching && context.sessionViews.get(workspaceKey)?.titleHit) {
        const activeSearchKey = context.searchKey;
        setSearchExpansion((previous) => {
          const collapsed = new Set(
            previous?.searchKey === activeSearchKey
              ? previous.collapsed
              : NO_TEMPORARY_SEARCH_COLLAPSES,
          );
          if (collapsed.has(workspaceKey)) collapsed.delete(workspaceKey);
          else collapsed.add(workspaceKey);
          return { searchKey: activeSearchKey, collapsed };
        });
        return;
      }
      updatePrefs({ type: "toggleWorkspaceSessions", workspaceKey });
    },
    [updatePrefs],
  );
  const openWorkspaceMenu = useCallback((ref: WorkspaceRef, anchor: AnchorRect) => {
    setMenuAction({ target: "workspace", kind: "menu", ref, anchor });
  }, []);
  const openProjectMenu = useCallback((ref: ProjectRef, hostOnline: boolean, anchor: AnchorRect) => {
    setMenuAction({ target: "project", kind: "menu", ref, hostOnline, anchor });
  }, []);
  const openSessionMenu = useCallback((ref: AgentRef, anchor: AnchorRect) => {
    setMenuAction({ target: "session", kind: "menu", ref, anchor });
  }, []);
  const openSession = useCallback(
    (ref: AgentRef) => {
      try {
        navigation.openAgent(ref);
      } catch (err) {
        // Offline / vanished sessions must fail readably instead of white-screening the sidebar.
        toastRef.current.error(formatUiError(err));
      }
    },
    [navigation],
  );

  const onlineHostIds = new Set(hosts.filter((host) => isHostOnline(host)).map((host) => host.serverId));
  for (const hostId of [...workspaceReadyHostIdsRef.current]) {
    if (!onlineHostIds.has(hostId)) workspaceReadyHostIdsRef.current.delete(hostId);
  }
  for (const ref of allWorkspaceRefs) {
    if (onlineHostIds.has(ref.hostId)) workspaceReadyHostIdsRef.current.add(ref.hostId);
  }

  // Collapse keys of hosts and projects that no longer exist are dropped from
  // the next save — but project keys only for hosts that are online and whose
  // project list is known complete, so an offline or still-loading host keeps
  // its collapse state (see buildCollapseKeyScope). Workspace groups alone do
  // not make a host ready: they can arrive before the project list does and
  // only attribute "unassigned (syncing)" placeholder keys. Project keys come
  // from the unfiltered project list so a running search does not make hidden
  // projects look removed. A host whose store is empty is probed once per
  // online session; an authoritative empty answer also makes it ready.
  pruneScopeRef.current = buildCollapseKeyScope({
    hosts,
    projects: allProjectRefs,
    projectGroups: workspaceGroups.map((group) => ({
      key: group.key,
      metaHostId: decodeProjectGroupMeta(group.title)?.hostId ?? null,
    })),
    // Status group keys are a fixed, small set and never go stale.
    groupKeys: [...STATUS_GROUP_ORDER.map((indicator) => `status:${indicator}`), "pinned"],
    workspaceKeys: allWorkspaceRefs.map((ref) => ref.key),
    readyWorkspaceHostIds: [...workspaceReadyHostIdsRef.current],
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
      {/* R164: thin generic top slot at the very top, above the search box/toolbar.
          RWS owns no resource bar; CHO and any other plugin publish contributions through
          the shared Symbol.for registry. Zero contributions renders null with zero gap. */}
      <SidebarTopSlotOutlet hosts={hosts} theme={theme} layout={layout} />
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
        {searchEnabled ? (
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
              onChangeText={updateSearchQuery}
              placeholder="搜索主机、项目、工作区、分支或会话"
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
                onPress={() => updateSearchQuery("")}
                hitSlop={6}
                style={coarse
                  ? { minWidth: TOUCH_TARGET_SIZE, minHeight: TOUCH_TARGET_SIZE, alignItems: "center", justifyContent: "center" }
                  : undefined}
              >
                <Icon name="X" size={fs(13)} color={theme.colors.foregroundMuted} />
              </Pressable>
            )}
          </View>
        ) : null}

        {/* R154: permanent single-row toolbar. Chips + divider live in a flex:1
            minWidth:0 horizontal ScrollView; the collapse-all button sits outside
            it at the far right (flexShrink:0) and can never fall to a second row. */}
        <View testID="host-tree-toolbar" style={{ flexDirection: "row", alignItems: "center", flexWrap: "nowrap", gap: 4 }}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            testID="host-tree-toolbar-scroll"
            style={{ flex: 1, minWidth: 0 }}
            contentContainerStyle={{ flexDirection: "row", alignItems: "center", gap: 4 }}
          >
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
          <View style={{ width: 1, height: 14, backgroundColor: theme.colors.border, flexShrink: 0 }} />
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
          </ScrollView>
          <Pressable
            testID="host-tree-collapse-all"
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
            hitSlop={{ top: 9, bottom: 9, left: 9, right: 9 }}
            style={{
              flexShrink: 0,
              width: 26,
              height: 26,
              borderRadius: 6,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon
              name={allCollapsed ? "ChevronsDownUp" : "ChevronsUpDown"}
              size={fs(13)}
              color={theme.colors.foregroundMuted}
            />
          </Pressable>
        </View>
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 6, paddingVertical: 6, gap: 4 }}
      >
        <PinnedSection
          pinnedRefs={pinnedRefs}
          sessionSummary={pinnedSessionSummary}
          collapsed={collapsedGroupSet.has("pinned")}
          searching={searching}
          hostLabelMap={hostLabelMap}
          activeWorkspaceKey={active.workspace?.key ?? null}
          compact={layout.compact}
          theme={theme}
          navigation={navigation}
          onToggle={() => updatePrefs({ type: "toggleGroup", groupKey: "pinned" })}
          onOpenWorkspaceMenu={openWorkspaceMenu}
          sessionViews={sessionViews}
          filteredEmptyWorkspaces={filteredEmptyWorkspaces}
          registerSessionFocusTarget={registerSessionFocusTarget}
          onFocusSession={handleSessionFocus}
          onBlurSession={handleSessionBlur}
          expandedWorkspaceSet={expandedWorkspaceSet}
          searchCollapsedWorkspaceSet={activeSearchCollapsedSet}
          searchTerms={searchTerms}
          hostLabels={hostLabelMap}
          nowMs={nowMs}
          onToggleSessions={toggleWorkspaceSessions}
          onOpenSessionMenu={openSessionMenu}
          onOpenSession={openSession}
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
          <View
            style={{
              paddingLeft: sessionContentLeft(fs, layout.compact, isCoarsePointer()),
              paddingRight: 16,
              paddingVertical: 16,
              alignItems: "flex-start",
            }}
          >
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
              onToggle={(groupKey) => updatePrefs({ type: "toggleGroup", groupKey })}
              onOpenWorkspaceMenu={openWorkspaceMenu}
              sessionViews={sessionViews}
              filteredEmptyWorkspaces={filteredEmptyWorkspaces}
              registerSessionFocusTarget={registerSessionFocusTarget}
              onFocusSession={handleSessionFocus}
              onBlurSession={handleSessionBlur}
              expandedWorkspaceSet={expandedWorkspaceSet}
              searchCollapsedWorkspaceSet={activeSearchCollapsedSet}
              searchTerms={searchTerms}
              hostLabels={hostLabelMap}
              nowMs={nowMs}
              onToggleSessions={toggleWorkspaceSessions}
              onOpenSessionMenu={openSessionMenu}
              onOpenSession={openSession}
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
                  sessionSummary={hostSection.sessionSummary}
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
                          sessionViews={sessionViews}
                          filteredEmptyWorkspaces={filteredEmptyWorkspaces}
                          registerSessionFocusTarget={registerSessionFocusTarget}
                          onFocusSession={handleSessionFocus}
                          onBlurSession={handleSessionBlur}
              expandedWorkspaceSet={expandedWorkspaceSet}
              searchCollapsedWorkspaceSet={activeSearchCollapsedSet}
              searchTerms={searchTerms}
                          hostLabels={hostLabelMap}
                          nowMs={nowMs}
                          onToggleSessions={toggleWorkspaceSessions}
                          onOpenSessionMenu={openSessionMenu}
                          onOpenSession={openSession}
                          onToggle={(projectKey) =>
                            updatePrefs({ type: "toggleProject", projectKey })
                          }
                          onOpenWorkspaceMenu={openWorkspaceMenu}
                          onOpenProjectMenu={openProjectMenu}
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
          allSessions={sessionRows}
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
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      // R153: restore the crisp v0.12.9 visual pill (26px high). Touch comfort
      // comes from invisible hitSlop instead of stretching the painted box.
      hitSlop={{ top: 9, bottom: 9, left: 4, right: 4 }}
      style={{
        height: 26,
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 6,
        borderWidth: 1,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        // R70: selection is a calm neutral layer — surface2 fill + soft border
        // + foreground text for the active chip; inactive chips stay transparent
        // with muted text. Never use the semantic accent green as a frame here.
        borderColor: theme.colors.border,
        backgroundColor: active ? theme.colors.surface2 : "transparent",
      }}
    >
      <Text
        style={{
          fontSize: 12,
          color: active ? theme.colors.foreground : theme.colors.foregroundMuted,
          fontWeight: active ? "600" : "400",
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}
