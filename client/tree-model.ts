import type {
  PluginProjectSnapshot,
  PluginTheme,
  PluginWorkspaceSnapshot,
  WorkspaceIndicator,
} from "@getpaseo/plugin";
import type {
  Group,
  PluginHostSummary,
  ProjectRef,
  WorkspaceRef,
} from "@getpaseo/plugin/client";
import type { HostTreePreferences } from "../shared/preferences.ts";
import { PROJECTLESS_GROUP_PREFIX, UNASSIGNED_PREFIX } from "../shared/preferences.ts";
import type { SessionActiveKind } from "./session-model.ts";

export type { WorkspaceIndicator };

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

const ACTIVE_PRIORITY: Record<WorkspaceIndicator, number> = {
  needs_input: 5,
  running: 4,
  failed: 3,
  waiting: 2,
  attention: 1,
  done: 0,
};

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
    const leftIndicator = resolveIndicator ? resolveIndicator(left) : left.indicator;
    const rightIndicator = resolveIndicator ? resolveIndicator(right) : right.indicator;
    const leftPriority = ACTIVE_PRIORITY[leftIndicator] ?? 0;
    const rightPriority = ACTIVE_PRIORITY[rightIndicator] ?? 0;
    if (leftPriority !== rightPriority) return rightPriority - leftPriority;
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
  const rank: Record<WorkspaceIndicator, number> = {
    needs_input: 5,
    failed: 4,
    running: 3,
    waiting: 2,
    attention: 1,
    done: 0,
  };
  return (rank[right] ?? 0) - (rank[left] ?? 0);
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
    indicator: indicatorOverride ?? ws.indicator,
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
      return parsed as ProjectGroupSummary;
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
  activeCount: number;
  indicator: WorkspaceIndicator;
}

export interface HostSectionModel {
  host: HostSummaryLike;
  projects: ProjectSectionModel[];
  workspaceCount: number;
  activeCount: number;
  indicator: WorkspaceIndicator;
}

export function assembleHostTree(input: {
  hosts: readonly PluginHostSummary[];
  allProjectRefs: readonly ProjectRef[];
  matchingProjectRefs: readonly ProjectRef[];
  workspaceGroups: readonly Group<WorkspaceRef>[];
  projectIndicatorGroups?: readonly Group<WorkspaceRef>[];
  searchTerms: readonly string[];
}): HostSectionModel[] {
  const projectRefByKey = new Map<string, ProjectRef>();
  for (const ref of input.allProjectRefs) {
    projectRefByKey.set(ref.key, ref);
  }

  const hasIndicatorGroups = input.projectIndicatorGroups !== undefined;
  const activeGroupByProject = new Map<string, { indicator: WorkspaceIndicator; count: number }>();
  for (const group of input.projectIndicatorGroups ?? []) {
    activeGroupByProject.set(group.key, {
      indicator: (group.title as WorkspaceIndicator | null) ?? "done",
      count: group.items.length,
    });
  }

  const hostSections = new Map<string, HostSectionModel>();
  for (const host of input.hosts) {
    hostSections.set(host.serverId, {
      host,
      projects: [],
      workspaceCount: 0,
      activeCount: 0,
      indicator: "done",
    });
  }

  const ensureHostSection = (hostId: string): HostSectionModel => {
    let section = hostSections.get(hostId);
    if (!section) {
      // Not in the directory (still loading, or removed): never pretend it is online.
      section = {
        host: unknownHostSummary(hostId),
        projects: [],
        workspaceCount: 0,
        activeCount: 0,
        indicator: "done",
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
      const activeCount = hasIndicatorGroups
        ? Math.min(activeInfo?.count ?? 0, group.items.length)
        : 0;
      section.projects.push({
        kind: "projectless",
        projectRef: { kind: "project", key: group.key, hostId, id: "__projectless__" },
        fallbackDisplayName: PROJECTLESS_GROUP_LABEL,
        workspaceRefs: group.items,
        activeCount,
        indicator,
      });
      section.workspaceCount += group.items.length;
      section.activeCount += activeCount;
      if (compareIndicatorSeverity(indicator, section.indicator) < 0) {
        section.indicator = indicator;
      }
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
    const activeCount = hasIndicatorGroups
      ? Math.min(activeInfo?.count ?? 0, group.items.length)
      : 0;

    section.projects.push({
      kind: projectRef ? "project" : "unassigned",
      projectRef: effectiveProjectRef,
      fallbackDisplayName,
      workspaceRefs: group.items,
      activeCount,
      indicator,
    });
    section.workspaceCount += group.items.length;
    section.activeCount += activeCount;
    if (compareIndicatorSeverity(indicator, section.indicator) < 0) {
      section.indicator = indicator;
    }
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
      activeCount: 0,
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
  /** Key: project + indicator; active workspaces only. Feeds per-project active counts. */
  activeProject: "active-project:",
  /** Key: indicator; active pinned workspaces only. Feeds the pinned header. */
  activePinned: "active-pinned:",
});

type GroupKey = string | { readonly key: string; readonly title?: string };

/**
 * Every group the workspace belongs to, in insertion order. The project group
 * comes first so project sections keep the display order of the sorted list.
 */
export function workspaceGroupKeys(
  ws: Pick<PluginWorkspaceSnapshot, "project" | "pinnedAt"> & ProjectGroupMetaSource,
  indicatorOverride?: WorkspaceIndicator,
): GroupKey[] {
  // R160: status-view grouping, active-project/active-pinned counts and the
  // project metadata title all read the one effective indicator supplied by
  // the caller; without an override this is the native indicator unchanged.
  const indicator = indicatorOverride ?? ws.indicator;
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
    keys.push({ key: WORKSPACE_GROUP_PREFIXES.status + indicator, title: indicator });
  }
  if (indicator !== "done") {
    keys.push({
      key: WORKSPACE_GROUP_PREFIXES.activeProject + `${projectKey}:${indicator}`,
      title: indicator,
    });
    if (ws.pinnedAt) {
      keys.push({ key: WORKSPACE_GROUP_PREFIXES.activePinned + indicator, title: indicator });
    }
  }
  return keys;
}

/** The five views the sidebar derives from the one workspace projection. */
export interface WorkspaceViews {
  /** Pinned workspaces in display order. */
  pinnedRefs: readonly WorkspaceRef[];
  /** Per project, in display order; titles carry the project group metadata. */
  workspaceGroups: readonly Group<WorkspaceRef>[];
  /** Non-pinned workspaces per resolved indicator. */
  statusGroups: readonly Group<WorkspaceRef>[];
  /** Active workspaces per project; the title is the most severe indicator. */
  projectIndicatorGroups: readonly Group<WorkspaceRef>[];
  /** Number of active pinned workspaces. */
  activePinnedCount: number;
  /** Most severe indicator among the active pinned workspaces. */
  pinnedIndicator: WorkspaceIndicator;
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
  const activePinned = new Map<WorkspaceIndicator, number>();
  let pinnedIndicator: WorkspaceIndicator = "done";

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
    } else if (startsWith(key, WORKSPACE_GROUP_PREFIXES.activePinned)) {
      const indicator = key.slice(WORKSPACE_GROUP_PREFIXES.activePinned.length) as WorkspaceIndicator;
      activePinned.set(indicator, (activePinned.get(indicator) ?? 0) + group.items.length);
    } else if (startsWith(key, WORKSPACE_GROUP_PREFIXES.status)) {
      // Consumers key by the bare indicator / project key, not by the merged prefix.
      statusGroups.push({ ...group, key: key.slice(WORKSPACE_GROUP_PREFIXES.status.length) });
    } else if (startsWith(key, WORKSPACE_GROUP_PREFIXES.project)) {
      workspaceGroups.push({ ...group, key: key.slice(WORKSPACE_GROUP_PREFIXES.project.length) });
    } else if (key === WORKSPACE_GROUP_PREFIXES.pinned) {
      pinnedRefs.push(...group.items);
    }
  }

  let activePinnedCount = 0;
  for (const [indicator, count] of activePinned) {
    activePinnedCount += count;
    if (compareIndicatorSeverity(pinnedIndicator, indicator) > 0) pinnedIndicator = indicator;
  }

  return {
    pinnedRefs,
    workspaceGroups,
    statusGroups,
    projectIndicatorGroups: [...activeByProject.values()],
    activePinnedCount,
    pinnedIndicator,
  };
}

export const STATUS_GROUP_ORDER: readonly WorkspaceIndicator[] = [
  "needs_input",
  "running",
  "failed",
  "waiting",
  "attention",
  "done",
];

export const STATUS_GROUP_LABELS: Record<WorkspaceIndicator, string> = {
  needs_input: "等待输入",
  running: "运行中",
  failed: "失败",
  waiting: "等待中",
  attention: "待查看",
  done: "已完成",
};

export interface StatusSectionModel {
  indicator: WorkspaceIndicator;
  groupKey: string;
  label: string;
  workspaceRefs: readonly WorkspaceRef[];
}

export function assembleStatusSections(input: {
  statusGroups: readonly Group<WorkspaceRef>[];
}): StatusSectionModel[] {
  const groupByIndicator = new Map<string, Group<WorkspaceRef>>();
  for (const group of input.statusGroups) {
    groupByIndicator.set(group.key, group);
  }

  const sections: StatusSectionModel[] = [];
  for (const indicator of STATUS_GROUP_ORDER) {
    const group = groupByIndicator.get(indicator);
    if (!group || group.items.length === 0) continue;
    sections.push({
      indicator,
      groupKey: `status:${indicator}`,
      label: STATUS_GROUP_LABELS[indicator],
      workspaceRefs: group.items,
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
  running: "spinner",
  needs_input: "warning",
  failed: "error",
  waiting: "waiting",
  attention: "attention",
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
  switch (indicator) {
    case "needs_input":
      return colors.statusWarning;
    case "failed":
      return colors.statusDanger;
    case "running":
      return isDarkColor(colors.surface0) ? RUNNING_DARK_COLOR : RUNNING_LIGHT_COLOR;
    case "waiting":
      return isDarkColor(colors.surface0) ? WAITING_DARK_COLOR : WAITING_LIGHT_COLOR;
    case "attention":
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
  const dark = isDarkColor(colors.surface0);
  const color = indicatorColor(indicator, colors);
  const isActive = indicator !== "done";
  const rowTintAlpha =
    indicator === "done"
      ? 0
      : indicator === "attention"
        ? dark
          ? 0.07
          : 0.04
        : dark
          ? 0.09
          : 0.05;

  return {
    indicator,
    // Unknown future indicators fall back to a static, legal glyph and label
    // instead of undefined (which would crash color parsing downstream).
    glyphKind: INDICATOR_GLYPH_KINDS[indicator] ?? "done",
    color,
    label: STATUS_GROUP_LABELS[indicator] ?? "未知状态",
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
 * R160 effective workspace status. Native indicators are authoritative; only a
 * native `done` or `attention` workspace that owns at least one derived
 * `waiting` session is shown as `waiting` so the workspace row never
 * contradicts its sessions. needs_input/failed/running/waiting are never
 * rewritten. The result feeds the same indicatorVisual(), status grouping,
 * active-project/active-pinned counts and runningFirst ordering.
 */
export function resolveWorkspaceEffectiveIndicator(
  indicator: WorkspaceIndicator,
  hasWaitingSession: boolean,
): WorkspaceIndicator {
  if (!hasWaitingSession) return indicator;
  return indicator === "done" || indicator === "attention" ? "waiting" : indicator;
}

/**
 * R160 display labels only: default status names (运行中/等待中/已完成…) are no
 * longer drawn as text on workspace rows — the right side carries the
 * active/total CountBadge and the glyph carries the status. A host-provided
 * custom label that differs from the default name for its native indicator is
 * preserved: active states keep it as the right-side badge, done keeps its
 * existing second-line meta placement. Parameters from the retired default
 * label fallbacks are ignored for backwards compatibility.
 */
export function resolveWorkspaceStatusDisplay(input: {
  indicator: WorkspaceIndicator;
  indicatorLabel?: string | null;
  showStatusFallback?: boolean;
  hideRedundantBadge?: boolean;
}): { badgeLabel: string | null; metaStatusLabel: string | null } {
  const custom = input.indicatorLabel?.trim() || null;
  const defaultLabel = STATUS_GROUP_LABELS[input.indicator] ?? "未知状态";
  const customLabel = custom !== null && custom !== defaultLabel ? custom : null;
  if (input.indicator === "done") {
    return { badgeLabel: null, metaStatusLabel: customLabel };
  }
  return { badgeLabel: customLabel, metaStatusLabel: null };
}

const SESSION_COUNT_INDICATOR: Record<SessionActiveKind, WorkspaceIndicator> = {
  needs_attention: "needs_input",
  error: "failed",
  running: "running",
  waiting: "waiting",
  // indicatorColor("done") is the muted foreground token; "done" is mapped
  // directly so the active numerator never borrows the accent-green header rule.
  initializing: "done",
};

/**
 * R160 colour of the active numerator: the most urgent active session kind
 * rendered through the existing indicatorColor mapping. initializing falls to
 * the muted foreground (indicatorColor("done")), never accent green.
 */
export function sessionCountColor(
  kind: SessionActiveKind | null,
  colors: PluginTheme["colors"],
): string {
  if (kind === null) return colors.foregroundMuted;
  return indicatorColor(SESSION_COUNT_INDICATOR[kind], colors);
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
