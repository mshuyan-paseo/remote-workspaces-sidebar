import type {
  PluginProjectSnapshot,
  PluginTheme,
  PluginWorkspaceSnapshot,
} from "@getpaseo/plugin";
import type {
  Group,
  PluginHostSummary,
  ProjectRef,
  WorkspaceRef,
} from "@getpaseo/plugin/client";
import type { HostTreePreferences } from "../shared/preferences.ts";
import { PROJECTLESS_GROUP_PREFIX, UNASSIGNED_PREFIX } from "../shared/preferences.ts";
import {
  UNIFIED_SESSION_STATE_LABELS,
  UNIFIED_SESSION_STATE_ORDER,
  aggregateUnifiedSessionState,
  compareUnifiedSessionState,
  deriveUnifiedSessionState,
  isActiveUnifiedSessionState,
  unifiedSessionStatePriority,
  type UnifiedSessionState,
} from "../shared/session-state-machine.ts";
import {
  EMPTY_SESSION_SUMMARY,
  mergeSessionSummaries,
  type SessionActiveKind,
  type SessionSummary,
} from "./session-model.ts";

/** R165: every workspace/status indicator rendered by the sidebar is one of the six unified states. */
export type WorkspaceIndicator = UnifiedSessionState;

/**
 * Boundary normalizer: native Paseo workspace snapshots still speak official buckets
 * (needs_input/failed/running/waiting/attention/done). R165 maps them through the shared
 * state machine exactly once at the edge; unified names already in hand pass through.
 */
export function toUnifiedWorkspaceIndicator(
  indicator: PluginWorkspaceSnapshot["indicator"] | WorkspaceIndicator | string,
): WorkspaceIndicator {
  switch (indicator) {
    case "needs_input":
    case "failed":
    case "attention":
      return deriveUnifiedSessionState({ officialBucket: indicator, isChild: false, hasPendingWorkbenchConfirmation: false });
    case "needs_confirm":
    case "error":
    case "running":
    case "waiting":
    case "needs_review":
    case "done":
      return indicator;
    default:
      return "done";
  }
}

/** Fixed header label for the per-host group of workspaces without a project. */
export const PROJECTLESS_GROUP_LABEL = "独立工作区";

/**
 * The workspace's project ref, or `null` for a projectless workspace. Paseo
 * delivers `project: null` (and null `projectId` / `projectDisplayName` /
 * `projectRootPath`) for workspaces created without a project. The SDK types
 * `project` directly as `ProjectRef | null`; this helper stays as the single
 * named accessor for the projectless read so callers never scatter nullable handling.
 */
export function workspaceProjectRef(
  ws: Pick<PluginWorkspaceSnapshot, "project">,
): ProjectRef | null {
  return ws.project ?? null;
}

export function parseSearchTerms(query: string): string[] {
  return query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
}

export function parseTimestampMs(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export function workspaceActivityMs(
  ws: Pick<PluginWorkspaceSnapshot, "lastPromptAt" | "statusEnteredAt" | "createdAt">,
): number {
  return Math.max(
    parseTimestampMs(ws.lastPromptAt),
    parseTimestampMs(ws.statusEnteredAt),
    parseTimestampMs(ws.createdAt),
  );
}

export function workspaceDisplayTitle(ws: Pick<PluginWorkspaceSnapshot, "title" | "name">): string {
  const title = ws.title?.trim();
  return title ? title : ws.name;
}

export function isVisibleWorkspace(
  ws: Pick<PluginWorkspaceSnapshot, "ref" | "background" | "archivingAt">,
  prefs: Pick<HostTreePreferences, "showBackgroundWorkspaces">,
  activeWorkspaceKeys?: ReadonlySet<string>,
): boolean {
  if (ws.archivingAt) return false;
  if (!ws.background) return true;
  return (
    prefs.showBackgroundWorkspaces ||
    (activeWorkspaceKeys?.has(ws.ref.key) ?? false)
  );
}

export function isActiveWorkspace(
  ws: Pick<PluginWorkspaceSnapshot, "indicator">,
): boolean {
  return ws.indicator !== "done";
}

export function matchesTerms(text: string, terms: readonly string[]): boolean {
  if (terms.length === 0) return true;
  const lower = text.toLocaleLowerCase();
  return terms.every((term) => lower.includes(term));
}

export function matchesWorkspaceQuery(
  ws: PluginWorkspaceSnapshot,
  hostLabel: string,
  terms: readonly string[],
): boolean {
  if (terms.length === 0) return true;
  const haystack = [
    hostLabel,
    // Projectless workspaces (Paseo 0.21.4) carry null project fields; their
    // directory is the searchable path instead.
    ws.projectDisplayName ?? "",
    ws.projectRootPath ?? "",
    ws.directory,
    ws.title ?? "",
    ws.name,
    ws.branch ?? "",
    ws.labels.join(" "),
  ].join(" ");
  return matchesTerms(haystack, terms);
}

export function matchesProjectQuery(
  project: PluginProjectSnapshot,
  hostLabel: string,
  terms: readonly string[],
): boolean {
  if (terms.length === 0) return true;
  return matchesTerms(`${hostLabel} ${project.displayName} ${project.rootPath}`, terms);
}

export function compareWorkspaceSnapshots(
  left: PluginWorkspaceSnapshot,
  right: PluginWorkspaceSnapshot,
  prefs: Pick<HostTreePreferences, "sort" | "direction" | "runningFirst">,
  resolveIndicator?: (workspace: PluginWorkspaceSnapshot) => WorkspaceIndicator,
): number {
  const leftPinned = Boolean(left.pinnedAt);
  const rightPinned = Boolean(right.pinnedAt);
  if (leftPinned !== rightPinned) return leftPinned ? -1 : 1;

  if (prefs.runningFirst) {
    const leftState = resolveIndicator ? resolveIndicator(left) : toUnifiedWorkspaceIndicator(left.indicator);
    const rightState = resolveIndicator ? resolveIndicator(right) : toUnifiedWorkspaceIndicator(right.indicator);
    const priorityOrder = compareUnifiedSessionState(leftState, rightState);
    if (priorityOrder !== 0) return priorityOrder;
  }

  const direction = prefs.direction === "asc" ? 1 : -1;
  if (prefs.sort === "name") {
    const cmp = workspaceDisplayTitle(left).localeCompare(workspaceDisplayTitle(right), undefined, {
      numeric: true,
      sensitivity: "base",
    });
    return cmp !== 0 ? direction * cmp : left.id.localeCompare(right.id);
  }

  const leftTime = workspaceActivityMs(left);
  const rightTime = workspaceActivityMs(right);
  if (leftTime !== rightTime) {
    if (leftTime === 0) return 1;
    if (rightTime === 0) return -1;
    return direction * (leftTime - rightTime);
  }

  return (
    workspaceDisplayTitle(left).localeCompare(workspaceDisplayTitle(right), undefined, {
      numeric: true,
      sensitivity: "base",
    }) || left.id.localeCompare(right.id)
  );
}

export function compareIndicatorSeverity(
  left: WorkspaceIndicator,
  right: WorkspaceIndicator,
): number {
  return compareUnifiedSessionState(toUnifiedWorkspaceIndicator(left), toUnifiedWorkspaceIndicator(right));
}

/**
 * R50 -> R165: the effective workspace indicator is the shared
 * `aggregateUnifiedSessionState` result carried by the displayed SessionSummary
 * (`summary.state`: highest-priority unified state across visible sessions, or
 * "done" when none/all done). It drives every folded/expanded row glyph/tint/
 * accessibility label, status grouping, project header glyph and running-first
 * ordering. A just-finished child is `done` and can never tint the workspace.
 * Native host indicators are used only when no displayed SessionSummary exists,
 * mapped once through the shared state machine at the boundary.
 */
export function effectiveWorkspaceIndicator(
  nativeIndicator: WorkspaceIndicator | PluginWorkspaceSnapshot["indicator"] | string,
  sessionSummary: Pick<SessionSummary, "state"> | null | undefined,
): WorkspaceIndicator {
  if (sessionSummary) return sessionSummary.state;
  return toUnifiedWorkspaceIndicator(nativeIndicator);
}

export interface ProjectGroupSummary {
  hostId: string;
  indicator: WorkspaceIndicator;
  latestAt: number;
}

type ProjectGroupMetaSource = Pick<
  PluginWorkspaceSnapshot,
  "hostId" | "indicator" | "lastPromptAt" | "statusEnteredAt" | "createdAt"
>;

export function encodeProjectGroupMeta(
  ws: ProjectGroupMetaSource,
  indicatorOverride?: WorkspaceIndicator,
): string {
  const meta: ProjectGroupSummary = {
    hostId: ws.hostId,
    indicator: indicatorOverride ?? toUnifiedWorkspaceIndicator(ws.indicator),
    latestAt: workspaceActivityMs(ws),
  };
  return JSON.stringify(meta);
}

export function decodeProjectGroupMeta(title: string | null): ProjectGroupSummary | null {
  if (!title) return null;
  try {
    const parsed: unknown = JSON.parse(title);
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof (parsed as ProjectGroupSummary).hostId === "string" &&
      typeof (parsed as ProjectGroupSummary).indicator === "string" &&
      typeof (parsed as ProjectGroupSummary).latestAt === "number"
    ) {
      const meta = parsed as ProjectGroupSummary;
      return { ...meta, indicator: toUnifiedWorkspaceIndicator(meta.indicator) };
    }
  } catch {
    // Ignore malformed metadata.
  }
  return null;
}

/** Connection state of a host section; `"unknown"` marks a host missing from the directory. */
export type HostConnectionStatus = PluginHostSummary["status"] | "unknown";

/** A known host from the directory, or a placeholder for one that is not listed. */
export interface HostSummaryLike {
  readonly serverId: string;
  readonly label: string;
  readonly status: HostConnectionStatus;
}

/** Placeholder for a host that owns workspaces but has no directory entry yet. */
export function unknownHostSummary(serverId: string): HostSummaryLike {
  return { serverId, label: serverId, status: "unknown" };
}

/** Only an online host can run actions; unknown and connecting hosts are not usable yet. */
export function isHostOnline(host: { readonly status: string }): boolean {
  return host.status === "online";
}

/**
 * Short status text shown next to a host title, or `null` when the host is
 * online. A reconnecting host is reported as such instead of "offline".
 */
export function hostStatusLabel(status: HostConnectionStatus): string | null {
  switch (status) {
    case "online":
      return null;
    case "connecting":
      return "连接中";
    case "unknown":
      return "状态未知";
    default:
      return "离线";
  }
}

/** Text shown under an expanded host that has no projects. */
export function hostEmptyProjectsLabel(status: HostConnectionStatus): string {
  switch (status) {
    case "online":
      return "暂无项目";
    case "connecting":
      return "主机连接中";
    case "unknown":
      return "主机状态未知";
    default:
      return "主机离线";
  }
}

/**
 * What a project section actually is:
 *  - "project": a real project ref from the host's project list;
 *  - "unassigned": placeholder for a workspace whose project ref has not
 *    synced yet ("未分组工作区（同步中）");
 *  - "projectless": workspaces that genuinely have no project (Paseo 0.21.4
 *    `ws.project === null`), grouped per host under a fixed label.
 * Only "project" sections may resolve `useProject` or offer project actions.
 */
export type ProjectSectionKind = "project" | "unassigned" | "projectless";

export interface ProjectSectionModel {
  kind: ProjectSectionKind;
  projectRef: ProjectRef;
  fallbackDisplayName?: string;
  workspaceRefs: readonly WorkspaceRef[];
  /** R160 addendum 3: sum of member workspace SessionSummary objects for the header numbers/color. */
  sessionSummary: SessionSummary;
  /** Native workspace status aggregation still used for the project header glyph. */
  indicator: WorkspaceIndicator;
}

export interface HostSectionModel {
  host: HostSummaryLike;
  projects: ProjectSectionModel[];
  /** Sum of the host's project/member-workspace session summaries. */
  sessionSummary: SessionSummary;
}

export function assembleHostTree(input: {
  hosts: readonly PluginHostSummary[];
  allProjectRefs: readonly ProjectRef[];
  matchingProjectRefs: readonly ProjectRef[];
  workspaceGroups: readonly Group<WorkspaceRef>[];
  projectIndicatorGroups?: readonly Group<WorkspaceRef>[];
  searchTerms: readonly string[];
  /** Per-workspace displayed SessionSummary (title-only search already resolved by the caller). */
  workspaceSessionSummaries?: ReadonlyMap<string, SessionSummary>;
}): HostSectionModel[] {
  const projectRefByKey = new Map<string, ProjectRef>();
  for (const ref of input.allProjectRefs) {
    projectRefByKey.set(ref.key, ref);
  }

  const summaryForRefs = (refs: readonly WorkspaceRef[]): SessionSummary =>
    mergeSessionSummaries(
      refs
        .map((ref) => input.workspaceSessionSummaries?.get(ref.key))
        .filter((summary): summary is SessionSummary => summary !== undefined),
    );

  const hasIndicatorGroups = input.projectIndicatorGroups !== undefined;
  const activeGroupByProject = new Map<string, { indicator: WorkspaceIndicator }>();
  for (const group of input.projectIndicatorGroups ?? []) {
    activeGroupByProject.set(group.key, {
      indicator: toUnifiedWorkspaceIndicator((group.title as string | null) ?? "done"),
    });
  }

  const hostSections = new Map<string, HostSectionModel>();
  for (const host of input.hosts) {
    hostSections.set(host.serverId, {
      host,
      projects: [],
      sessionSummary: EMPTY_SESSION_SUMMARY,
    });
  }

  const ensureHostSection = (hostId: string): HostSectionModel => {
    let section = hostSections.get(hostId);
    if (!section) {
      // Not in the directory (still loading, or removed): never pretend it is online.
      section = {
        host: unknownHostSummary(hostId),
        projects: [],
        sessionSummary: EMPTY_SESSION_SUMMARY,
      };
      hostSections.set(hostId, section);
    }
    return section;
  };

  const seenProjectKeys = new Set<string>();
  for (const group of input.workspaceGroups) {
    const projectRef = projectRefByKey.get(group.key);
    const meta = decodeProjectGroupMeta(group.title);

    // Projectless workspaces (Paseo 0.21.4 `ws.project === null`) share one
    // fixed group per host, keyed `__projectless__:<hostId>` by workspaceGroupKeys.
    if (!projectRef && group.key.startsWith(PROJECTLESS_GROUP_PREFIX)) {
      const hostId = group.key.slice(PROJECTLESS_GROUP_PREFIX.length);
      if (!hostId) continue;
      const section = ensureHostSection(hostId);
      seenProjectKeys.add(group.key);
      const activeInfo = activeGroupByProject.get(group.key);
      const indicator = activeInfo?.indicator ?? (hasIndicatorGroups ? "done" : meta?.indicator ?? "done");
      const sessionSummary = summaryForRefs(group.items);
      section.projects.push({
        kind: "projectless",
        projectRef: { kind: "project", key: group.key, hostId, id: "__projectless__" },
        fallbackDisplayName: PROJECTLESS_GROUP_LABEL,
        workspaceRefs: group.items,
        sessionSummary,
        indicator,
      });
      section.sessionSummary = mergeSessionSummaries([section.sessionSummary, sessionSummary]);
      continue;
    }

    const hostId = projectRef?.hostId ?? meta?.hostId;
    if (!hostId) continue;

    let effectiveProjectRef = projectRef;
    let fallbackDisplayName: string | undefined;
    if (!effectiveProjectRef) {
      effectiveProjectRef = {
        kind: "project",
        key: `${UNASSIGNED_PREFIX}${hostId}:${group.key}`,
        hostId,
        id: "__unassigned__",
      };
      fallbackDisplayName = "未分组工作区（同步中）";
    }

    const section = ensureHostSection(hostId);
    seenProjectKeys.add(effectiveProjectRef.key);
    // Active groups are keyed by the ORIGINAL project key; the unassigned
    // placeholder rewrites the key, so querying the rewritten key would always
    // miss and report done/0 for syncing projects.
    const activeInfo = activeGroupByProject.get(group.key);
    const indicator = activeInfo?.indicator ?? (hasIndicatorGroups ? "done" : meta?.indicator ?? "done");
    const sessionSummary = summaryForRefs(group.items);

    section.projects.push({
      kind: projectRef ? "project" : "unassigned",
      projectRef: effectiveProjectRef,
      fallbackDisplayName,
      workspaceRefs: group.items,
      sessionSummary,
      indicator,
    });
    section.sessionSummary = mergeSessionSummaries([section.sessionSummary, sessionSummary]);
  }

  // Append projects without matching workspaces only when no search query is active
  // or when the project itself (displayName/rootPath/host) matches the search query.
  const trailingProjects =
    input.searchTerms.length === 0 ? input.allProjectRefs : input.matchingProjectRefs;
  for (const projectRef of trailingProjects) {
    if (seenProjectKeys.has(projectRef.key)) continue;
    const section = ensureHostSection(projectRef.hostId);
    section.projects.push({
      kind: "project",
      projectRef,
      workspaceRefs: [],
      sessionSummary: EMPTY_SESSION_SUMMARY,
      indicator: "done",
    });
  }

  const result: HostSectionModel[] = [];
  for (const section of hostSections.values()) {
    if (
      input.searchTerms.length > 0 &&
      section.projects.length === 0 &&
      !matchesTerms(section.host.label, input.searchTerms)
    ) {
      continue;
    }
    result.push(section);
  }
  return result;
}

/**
 * Group keys of the single workspace projection. One `useWorkspaces` query
 * puts every visible workspace into the groups below at once, so the store is
 * filtered and sorted once per change instead of once per view.
 */
export const WORKSPACE_GROUP_PREFIXES = Object.freeze({
  /** Key: project; title: project group metadata. Feeds the host tree. */
  project: "project:",
  /** Pinned workspaces of every indicator. Feeds the pinned section. */
  pinned: "pinned",
  /** Key: resolved indicator; non-pinned workspaces only. Feeds the status view. */
  status: "status:",
  /** Key: project + indicator; active workspaces only. Carries most-severe native indicator for project header glyph. */
  activeProject: "active-project:",
});

type GroupKey = string | { readonly key: string; readonly title?: string };

/**
 * Every group the workspace belongs to, in insertion order. The project group
 * comes first so project sections keep the display order of the sorted list.
 */
export function workspaceGroupKeys(
  ws: Pick<PluginWorkspaceSnapshot, "project" | "pinnedAt"> & ProjectGroupMetaSource,
  resolveIndicator?: (workspace: PluginWorkspaceSnapshot) => WorkspaceIndicator,
): GroupKey[] {
  // R165: unified indicator from the caller's aggregate resolver, or the native
  // indicator normalized through the shared state machine at the boundary.
  const indicator = resolveIndicator
    ? toUnifiedWorkspaceIndicator(resolveIndicator(ws as PluginWorkspaceSnapshot))
    : toUnifiedWorkspaceIndicator(ws.indicator);
  // Projectless workspaces (Paseo 0.21.4) join one fixed group per host instead
  // of dereferencing a null project ref; never the "__unassigned__" placeholder,
  // which means "project ref still syncing".
  const projectKey = workspaceProjectRef(ws)?.key ?? `${PROJECTLESS_GROUP_PREFIX}${ws.hostId}`;
  const keys: GroupKey[] = [
    {
      key: WORKSPACE_GROUP_PREFIXES.project + projectKey,
      title: encodeProjectGroupMeta(ws, indicator),
    },
  ];
  if (ws.pinnedAt) {
    keys.push({ key: WORKSPACE_GROUP_PREFIXES.pinned, title: indicator });
  } else {
    // R165: every unified state (including green needs_review) keeps its own
    // status group; no legacy folding into orange.
    const statusIndicator = statusViewGroupIndicator(indicator);
    keys.push({ key: WORKSPACE_GROUP_PREFIXES.status + statusIndicator, title: statusIndicator });
  }
  if (indicator !== "done") {
    keys.push({
      key: WORKSPACE_GROUP_PREFIXES.activeProject + `${projectKey}:${indicator}`,
      title: indicator,
    });
  }
  return keys;
}

/** Views the sidebar derives from the one workspace projection. */
export interface WorkspaceViews {
  /** Pinned workspaces in display order. */
  pinnedRefs: readonly WorkspaceRef[];
  /** Per project, in display order; titles carry the project group metadata. */
  workspaceGroups: readonly Group<WorkspaceRef>[];
  /** Non-pinned workspaces per resolved indicator. */
  statusGroups: readonly Group<WorkspaceRef>[];
  /** Active workspaces per project; the title is the most severe indicator. */
  projectIndicatorGroups: readonly Group<WorkspaceRef>[];
}

function startsWith(key: string, prefix: string): boolean {
  return key.startsWith(prefix);
}

/**
 * Splits the merged workspace groups into the views the sidebar renders. The
 * output shape matches what the former five separate queries produced, so
 * `assembleHostTree` and `assembleStatusSections` consume it unchanged.
 */
export function partitionWorkspaceGroups(
  groups: readonly Group<WorkspaceRef>[],
): WorkspaceViews {
  const pinnedRefs: WorkspaceRef[] = [];
  const workspaceGroups: Group<WorkspaceRef>[] = [];
  const statusGroups: Group<WorkspaceRef>[] = [];
  const activeByProject = new Map<string, Group<WorkspaceRef>>();

  for (const group of groups) {
    const { key } = group;
    if (startsWith(key, WORKSPACE_GROUP_PREFIXES.activeProject)) {
      // `active-project:<projectKey>:<indicator>`; indicators never contain ":".
      const indicator = key.slice(key.lastIndexOf(":") + 1) as WorkspaceIndicator;
      const projectKey = key.slice(
        WORKSPACE_GROUP_PREFIXES.activeProject.length,
        key.length - indicator.length - 1,
      );
      const existing = activeByProject.get(projectKey);
      const items = existing ? [...existing.items, ...group.items] : [...group.items];
      const title =
        existing && compareIndicatorSeverity(existing.title as WorkspaceIndicator, indicator) <= 0
          ? existing.title
          : indicator;
      activeByProject.set(projectKey, { key: projectKey, title, color: null, items });
    } else if (startsWith(key, WORKSPACE_GROUP_PREFIXES.status)) {
      // Consumers key by the bare indicator / project key, not by the merged prefix.
      statusGroups.push({ ...group, key: key.slice(WORKSPACE_GROUP_PREFIXES.status.length) });
    } else if (startsWith(key, WORKSPACE_GROUP_PREFIXES.project)) {
      workspaceGroups.push({ ...group, key: key.slice(WORKSPACE_GROUP_PREFIXES.project.length) });
    } else if (key === WORKSPACE_GROUP_PREFIXES.pinned) {
      pinnedRefs.push(...group.items);
    }
  }

  return {
    pinnedRefs,
    workspaceGroups,
    statusGroups,
    projectIndicatorGroups: [...activeByProject.values()],
  };
}

/** R165: the one c-27 priority order from the shared state machine. */
export const STATUS_GROUP_ORDER: readonly WorkspaceIndicator[] = UNIFIED_SESSION_STATE_ORDER;

/** R165: the shared six Chinese labels (待确认/出错/运行中/等待中/待查看/已完成). */
export const STATUS_GROUP_LABELS: Readonly<Record<WorkspaceIndicator, string>> = UNIFIED_SESSION_STATE_LABELS;

/**
 * R165: status grouping uses the same six unified states. Native boundary names
 * are normalized (attention -> green needs_review, needs_input -> orange
 * needs_confirm, failed -> error); nothing is folded into another state.
 */
export function statusViewGroupIndicator(indicator: WorkspaceIndicator | PluginWorkspaceSnapshot["indicator"] | string): WorkspaceIndicator {
  return toUnifiedWorkspaceIndicator(indicator);
}

export interface StatusSectionModel {
  indicator: WorkspaceIndicator;
  groupKey: string;
  label: string;
  workspaceRefs: readonly WorkspaceRef[];
  /** R160 addendum 3: sum of member workspace SessionSummary objects for the group header numbers/color. */
  sessionSummary: SessionSummary;
}

export function assembleStatusSections(input: {
  statusGroups: readonly Group<WorkspaceRef>[];
  workspaceSessionSummaries?: ReadonlyMap<string, SessionSummary>;
}): StatusSectionModel[] {
  // R165: normalize boundary/native group names and order strictly by the c-27
  // unified priority. Every distinct unified state keeps its own group.
  const itemsByIndicator = new Map<WorkspaceIndicator, WorkspaceRef[]>();
  for (const group of input.statusGroups) {
    const indicator = statusViewGroupIndicator(group.key);
    if (!STATUS_GROUP_ORDER.includes(indicator)) continue;
    const existing = itemsByIndicator.get(indicator);
    if (existing) existing.push(...group.items);
    else itemsByIndicator.set(indicator, [...group.items]);
  }

  const sections: StatusSectionModel[] = [];
  for (const indicator of STATUS_GROUP_ORDER) {
    const items = itemsByIndicator.get(indicator);
    if (!items || items.length === 0) continue;
    sections.push({
      indicator,
      groupKey: `status:${indicator}`,
      label: STATUS_GROUP_LABELS[indicator],
      workspaceRefs: items,
      sessionSummary: mergeSessionSummaries(
        items
          .map((ref) => input.workspaceSessionSummaries?.get(ref.key))
          .filter((summary): summary is SessionSummary => summary !== undefined),
      ),
    });
  }
  return sections;
}

const RUNNING_LIGHT_COLOR = "#2563EB";
const RUNNING_DARK_COLOR = "#60A5FA";
/** Calm cyan for "waiting": distinct from running blue, warning amber, danger red, success green. */
const WAITING_LIGHT_COLOR = "#0E7490";
const WAITING_DARK_COLOR = "#22D3EE";

export type StatusGlyphKind = "spinner" | "warning" | "error" | "waiting" | "attention" | "done";

export interface IndicatorVisual {
  indicator: WorkspaceIndicator;
  glyphKind: StatusGlyphKind;
  color: string;
  label: string;
  isActive: boolean;
  badgeBackground: string;
  badgeBorder: string;
  rowTint: string;
  iconOpacity: number;
}

const INDICATOR_GLYPH_KINDS: Record<WorkspaceIndicator, StatusGlyphKind> = {
  needs_confirm: "warning",
  error: "error",
  running: "spinner",
  waiting: "waiting",
  needs_review: "attention",
  done: "done",
};

export function parseRgbChannels(color: string): [number, number, number] | null {
  const trimmed = color.trim();
  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(trimmed);
  if (hexMatch) {
    const hex = hexMatch[1];
    if (hex.length === 3) {
      return [
        Number.parseInt(hex[0] + hex[0], 16),
        Number.parseInt(hex[1] + hex[1], 16),
        Number.parseInt(hex[2] + hex[2], 16),
      ];
    }
    return [
      Number.parseInt(hex.slice(0, 2), 16),
      Number.parseInt(hex.slice(2, 4), 16),
      Number.parseInt(hex.slice(4, 6), 16),
    ];
  }

  const rgbMatch =
    /^rgba?\(\s*([+-]?\d+(?:\.\d+)?)\s*[,\s]\s*([+-]?\d+(?:\.\d+)?)\s*[,\s]\s*([+-]?\d+(?:\.\d+)?)(?:\s*[,/]\s*([+-]?\d*(?:\.\d+)?%?))?\s*\)$/i.exec(
      trimmed,
    );
  if (!rgbMatch) return null;

  const r = Math.min(255, Math.max(0, Math.round(Number(rgbMatch[1]))));
  const g = Math.min(255, Math.max(0, Math.round(Number(rgbMatch[2]))));
  const b = Math.min(255, Math.max(0, Math.round(Number(rgbMatch[3]))));
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return null;
  return [r, g, b];
}

export function isDarkColor(color: string): boolean {
  const rgb = parseRgbChannels(color);
  if (!rgb) return false;
  const [r, g, b] = rgb;
  return 0.299 * r + 0.587 * g + 0.114 * b < 128;
}

export function withColorAlpha(color: string, alpha: number, fallback: string): string {
  const rgb = parseRgbChannels(color);
  if (!rgb) return fallback;
  const clamped = Math.min(1, Math.max(0, alpha));
  const normalizedAlpha = Math.round(clamped * 1000) / 1000;
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${normalizedAlpha})`;
}

export function indicatorColor(
  indicator: WorkspaceIndicator,
  colors: PluginTheme["colors"],
): string {
  switch (toUnifiedWorkspaceIndicator(indicator)) {
    case "needs_confirm":
      return colors.statusWarning;
    case "error":
      return colors.statusDanger;
    case "running":
      return isDarkColor(colors.surface0) ? RUNNING_DARK_COLOR : RUNNING_LIGHT_COLOR;
    case "waiting":
      return isDarkColor(colors.surface0) ? WAITING_DARK_COLOR : WAITING_LIGHT_COLOR;
    case "needs_review":
      return colors.statusSuccess;
    case "done":
      return colors.foregroundMuted;
    default:
      // Future Paseo indicators must never crash the color pipeline.
      return colors.foregroundMuted;
  }
}

export function indicatorVisual(
  indicator: WorkspaceIndicator,
  colors: PluginTheme["colors"],
): IndicatorVisual {
  const state = toUnifiedWorkspaceIndicator(indicator);
  const dark = isDarkColor(colors.surface0);
  const color = indicatorColor(state, colors);
  const isActive = isActiveUnifiedSessionState(state);
  const rowTintAlpha =
    state === "done"
      ? 0
      : state === "needs_review"
        ? dark
          ? 0.07
          : 0.04
        : dark
          ? 0.09
          : 0.05;

  return {
    indicator: state,
    // Unknown future indicators fall back to a static, legal glyph and label
    // instead of undefined (which would crash color parsing downstream).
    glyphKind: INDICATOR_GLYPH_KINDS[state] ?? "done",
    color,
    label: STATUS_GROUP_LABELS[state] ?? "未知状态",
    isActive,
    badgeBackground: isActive
      ? withColorAlpha(color, dark ? 0.18 : 0.12, colors.surface2)
      : "transparent",
    badgeBorder: isActive
      ? withColorAlpha(color, dark ? 0.4 : 0.3, colors.border)
      : "transparent",
    rowTint: isActive ? withColorAlpha(color, rowTintAlpha, "transparent") : "transparent",
    iconOpacity: isActive ? 1 : 0.45,
  };
}

/**
 * R165 r3 D1/S-2: trim, collapse all whitespace (explicitly including NBSP) and
 * case-fold with locale-independent `toLowerCase()` for comparing host labels.
 */
function canonicalWorkspaceStatusLabel(value: string): string {
  return value.replace(/[\s\u00a0]+/g, " ").trim().toLowerCase();
}

/**
 * R165 r3 authoritative Paseo 0.22.4 statusBucket default labels across ALL 9
 * shipped locales × 6 official buckets. Upstream `createPluginWorkspaceSnapshot`
 * puts `indicatorLabel: i18n.t(statusBucket[key])` on every workspace; these are
 * host default wording, NOT plugin custom labels.
 *
 * Keep this table as the single structured source of truth (keys are official
 * Paseo bucket names, values are verbatim from Paseo 0.22.4 locale packs).
 */
export const PASEO_0224_DEFAULT_STATUS_BUCKET_LABELS = Object.freeze({
  en: Object.freeze({
    needs_input: "Needs input",
    failed: "Failed",
    attention: "Ready to review",
    running: "Working",
    waiting: "Waiting",
    done: "Done",
  }),
  "zh-CN": Object.freeze({
    needs_input: "需要输入",
    failed: "失败",
    attention: "待查看",
    running: "运行中",
    waiting: "等待中",
    done: "已完成",
  }),
  ar: Object.freeze({
    needs_input: "تحتاج إدخالاً",
    failed: "فشل",
    attention: "جاهزة للمراجعة",
    running: "قيد العمل",
    waiting: "في الانتظار",
    done: "تم",
  }),
  es: Object.freeze({
    needs_input: "Necesita datos",
    failed: "Con error",
    attention: "Para revisar",
    running: "En ejecución",
    waiting: "En espera",
    done: "Terminado",
  }),
  fr: Object.freeze({
    needs_input: "Attend une réponse",
    failed: "Échec",
    attention: "À relire",
    running: "En cours",
    waiting: "En attente",
    done: "Terminé",
  }),
  ja: Object.freeze({
    needs_input: "入力待ち",
    failed: "失敗",
    attention: "レビュー待ち",
    running: "実行中",
    waiting: "待機中",
    done: "完了",
  }),
  ko: Object.freeze({
    needs_input: "입력 필요",
    failed: "실패",
    attention: "검토 대기",
    running: "실행 중",
    waiting: "대기 중",
    done: "완료",
  }),
  "pt-BR": Object.freeze({
    needs_input: "Precisa de resposta",
    failed: "Com falha",
    attention: "Para revisar",
    running: "Em execução",
    waiting: "Aguardando",
    done: "Concluído",
  }),
  ru: Object.freeze({
    needs_input: "Ожидает ввода",
    failed: "Ошибка",
    attention: "На проверку",
    running: "В работе",
    waiting: "Ожидание",
    done: "Готово",
  }),
});

/**
 * R165 r2/r3 D1: host `indicatorLabel` is nullable, but Paseo 0.22.4 still sends
 * localized host defaults there. After the unified six-state migration those
 * names differ from the new default labels, so comparing only against the
 * current state's unified name leaks them as fake custom badges ("orange
 * 待确认 + 需要输入", "blue 运行中 + Working", "green 待查看 + Ready to review").
 *
 * Suppress by label text the union of: current unified six-state defaults, the
 * full official Paseo 0.22.4 9-locale table, and historical old RWS/native
 * Chinese/English defaults from earlier releases. Keep only labels that are
 * genuinely custom, e.g. 待审批命令 / 构建失败待重试 / 有新结果待复核 / 已停止.
 */
const HOST_DEFAULT_WORKSPACE_STATUS_LABELS: ReadonlySet<string> = new Set(
  [
    // Current unified six-state defaults.
    ...Object.values(STATUS_GROUP_LABELS),
    // Authoritative official Paseo 0.22.4 defaults: all 9 locales × 6 buckets.
    ...Object.values(PASEO_0224_DEFAULT_STATUS_BUCKET_LABELS).flatMap((labels) => Object.values(labels)),
    // Legacy Paseo host-native defaults (Chinese).
    "待查看",
    "失败",
    "有新结果",
    "运行中",
    "等待中",
    "已完成",
    "空闲",
    // Historical/extra English aliases from older SDKs and earlier RWS releases.
    "Needs confirmation",
    "Needs confirm",
    "Needs attention",
    "Needs review",
    "New result",
    "New results",
    "Attention",
    "Error",
    "Running",
    "Completed",
    "Complete",
    "Idle",
  ].map(canonicalWorkspaceStatusLabel),
);

/**
 * R160/R165 display labels only: default status names (橙 待确认 / 红 出错 / 蓝
 * 运行中 / 青 等待中 / 绿 待查看 / 灰 已完成) are never drawn as custom text on
 * workspace rows — the right side carries the active/total CountBadge and the
 * glyph carries the status. Official Paseo 0.22.4 localized defaults, historical
 * host-native defaults and unified defaults are all suppressed too (D1); only a
 * genuinely custom label survives: active states keep it as the
 * right-side badge, done keeps its second-line meta placement. Parameters from
 * the retired default label fallbacks are ignored for backwards compatibility.
 */
export function resolveWorkspaceStatusDisplay(input: {
  indicator: WorkspaceIndicator;
  indicatorLabel?: string | null;
  showStatusFallback?: boolean;
  hideRedundantBadge?: boolean;
}): { badgeLabel: string | null; metaStatusLabel: string | null } {
  const state = toUnifiedWorkspaceIndicator(input.indicator);
  const custom = input.indicatorLabel?.trim() || null;
  const isDefaultLabel =
    custom !== null && HOST_DEFAULT_WORKSPACE_STATUS_LABELS.has(canonicalWorkspaceStatusLabel(custom));
  const customLabel = custom !== null && !isDefaultLabel ? custom : null;
  if (state === "done") {
    return { badgeLabel: null, metaStatusLabel: customLabel };
  }
  return { badgeLabel: customLabel, metaStatusLabel: null };
}

/**
 * R165 colour of the active numerator (workspace row and every group header):
 * the most urgent unified active state rendered through the same indicatorColor
 * mapping. needs_review is green, needs_confirm warning, error danger, etc.;
 * null (no active row) renders the muted total only.
 */
export function sessionCountColor(
  kind: SessionActiveKind | null,
  colors: PluginTheme["colors"],
): string {
  if (kind === null) return colors.foregroundMuted;
  return indicatorColor(kind, colors);
}

/** Design-pixel width a workspace title keeps no matter how many badges share its row. */
export const WORKSPACE_TITLE_MIN_WIDTH = 72;

/** How many agents an archive or project-removal confirmation would stop. */
export interface ActiveAgentSummary {
  /** Agents whose own status is `running`. */
  readonly running: number;
  /** Workspaces waiting on background work with no running agent of their own. */
  readonly waiting: number;
  readonly total: number;
}

/**
 * Counts the agents a destructive confirmation would stop.
 *
 * Agent snapshots expose `running` but not `waiting`; a workspace's native
 * `waiting` indicator is what proves at least one of its agents is waiting on
 * background work. Running agents are counted directly, then a waiting
 * workspace is counted once only when it has no running agent, so the same
 * agent is never counted twice.
 */
export function summarizeActiveAgents(input: {
  runningWorkspaceKeys: Iterable<string>;
  waitingWorkspaceKeys: Iterable<string>;
  scopeWorkspaceKeys: ReadonlySet<string>;
}): ActiveAgentSummary {
  const runningWorkspaces = new Set<string>();
  let running = 0;
  for (const key of input.runningWorkspaceKeys) {
    if (!input.scopeWorkspaceKeys.has(key)) continue;
    running += 1;
    runningWorkspaces.add(key);
  }
  let waiting = 0;
  for (const key of input.waitingWorkspaceKeys) {
    if (!input.scopeWorkspaceKeys.has(key) || runningWorkspaces.has(key)) continue;
    waiting += 1;
  }
  return { running, waiting, total: running + waiting };
}

/** The warning line shown in a destructive confirmation, or null when idle. */
export function describeActiveAgents(summary: ActiveAgentSummary): string | null {
  if (summary.total <= 0) return null;
  return `将同时停止 ${summary.total} 个正在运行/等待中的代理。`;
}
