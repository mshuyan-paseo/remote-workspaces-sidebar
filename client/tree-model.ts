import type {
  PluginAgentSnapshot,
  PluginProjectSnapshot,
  PluginTheme,
  PluginWorkspaceSnapshot,
  WorkspaceIndicator,
} from "@getpaseo/plugin";
import type {
  AgentRef,
  Group,
  PluginHostSummary,
  ProjectRef,
  WorkspaceRef,
} from "@getpaseo/plugin/client";
import type { HostTreePreferences } from "../shared/preferences.ts";

export type { WorkspaceIndicator };

const ACTIVE_PRIORITY: Record<WorkspaceIndicator, number> = {
  needs_input: 4,
  running: 3,
  failed: 2,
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
    ws.projectDisplayName,
    ws.projectRootPath,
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
): number {
  const leftPinned = Boolean(left.pinnedAt);
  const rightPinned = Boolean(right.pinnedAt);
  if (leftPinned !== rightPinned) return leftPinned ? -1 : 1;

  if (prefs.runningFirst) {
    const leftPriority = ACTIVE_PRIORITY[left.indicator];
    const rightPriority = ACTIVE_PRIORITY[right.indicator];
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
    needs_input: 4,
    failed: 3,
    running: 2,
    attention: 1,
    done: 0,
  };
  return rank[right] - rank[left];
}

export interface ProjectGroupSummary {
  hostId: string;
  indicator: WorkspaceIndicator;
  latestAt: number;
}

export function encodeProjectGroupMeta(ws: PluginWorkspaceSnapshot): string {
  const meta: ProjectGroupSummary = {
    hostId: ws.hostId,
    indicator: ws.indicator,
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

export interface ProjectSectionModel {
  projectRef: ProjectRef;
  fallbackDisplayName?: string;
  workspaceRefs: readonly WorkspaceRef[];
  activeCount: number;
  indicator: WorkspaceIndicator;
  crossHostCollabCount: number;
}

export interface HostSectionModel {
  host: PluginHostSummary;
  projects: ProjectSectionModel[];
  workspaceCount: number;
  activeCount: number;
  indicator: WorkspaceIndicator;
  crossHostCollabCount: number;
}

export interface CrossHostCollabSummary {
  count: number;
  indicator: WorkspaceIndicator;
  /** Reference to the most severe representative agent, for navigation. */
  agentRef: AgentRef;
}

export function agentSnapshotToIndicator(agent: PluginAgentSnapshot): WorkspaceIndicator {
  if (agent.requiresAttention) {
    if (agent.attentionReason === "permission") return "needs_input";
    return "attention";
  }
  if (agent.status === "running" || agent.status === "initializing") return "running";
  if (agent.status === "error") return "failed";
  return "done";
}

function agentSnapshotIsCrossHostCollab(
  agent: PluginAgentSnapshot,
  localActiveAgentIdsByHost: ReadonlyMap<string, Set<string>>,
): boolean {
  const parentServerId = agent.labels["paseo.parent-server-id"];
  if (parentServerId && parentServerId !== agent.hostId) {
    return true;
  }
  if (agent.parentAgentId) {
    const localIds = localActiveAgentIdsByHost.get(agent.hostId);
    if (!localIds || !localIds.has(agent.parentAgentId)) {
      return true;
    }
  }
  return false;
}

export function summarizeCrossHostCollabByWorkspace(
  agents: readonly PluginAgentSnapshot[],
  knownLocalAgentIdsByHost: ReadonlyMap<string, Set<string>> = new Map(),
): Map<string, CrossHostCollabSummary> {
  const result = new Map<string, CrossHostCollabSummary>();
  for (const agent of agents) {
    if (!agent.workspace) continue;
    if (!agentSnapshotIsCrossHostCollab(agent, knownLocalAgentIdsByHost)) continue;

    const indicator = agentSnapshotToIndicator(agent);
    const workspaceKey = agent.workspace.key;
    const existing = result.get(workspaceKey);
    if (!existing || compareIndicatorSeverity(existing.indicator, indicator) > 0) {
      result.set(workspaceKey, {
        count: (existing?.count ?? 0) + 1,
        indicator,
        agentRef: agent.ref,
      });
    } else {
      result.set(workspaceKey, { ...existing, count: existing.count + 1 });
    }
  }
  return result;
}

export function assembleHostTree(input: {
  hosts: readonly PluginHostSummary[];
  allProjectRefs: readonly ProjectRef[];
  matchingProjectRefs: readonly ProjectRef[];
  workspaceGroups: readonly Group<WorkspaceRef>[];
  projectIndicatorGroups?: readonly Group<WorkspaceRef>[];
  crossHostCollabByWorkspace?: ReadonlyMap<string, CrossHostCollabSummary>;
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
      crossHostCollabCount: 0,
    });
  }

  const ensureHostSection = (hostId: string): HostSectionModel => {
    let section = hostSections.get(hostId);
    if (!section) {
      section = {
        host: { serverId: hostId, label: hostId, status: "online" },
        projects: [],
        workspaceCount: 0,
        activeCount: 0,
        indicator: "done",
        crossHostCollabCount: 0,
      };
      hostSections.set(hostId, section);
    }
    return section;
  };

  const crossHostCollabByWorkspace = input.crossHostCollabByWorkspace;
  const seenProjectKeys = new Set<string>();
  for (const group of input.workspaceGroups) {
    const projectRef = projectRefByKey.get(group.key);
    const meta = decodeProjectGroupMeta(group.title);
    const hostId = projectRef?.hostId ?? meta?.hostId;
    if (!hostId) continue;

    let effectiveProjectRef = projectRef;
    let fallbackDisplayName: string | undefined;
    if (!effectiveProjectRef) {
      effectiveProjectRef = {
        kind: "project",
        key: `__unassigned__:${hostId}:${group.key}`,
        hostId,
        id: "__unassigned__",
      };
      fallbackDisplayName = "未分组工作区（同步中）";
    }

    const section = ensureHostSection(hostId);
    seenProjectKeys.add(effectiveProjectRef.key);
    const activeInfo = activeGroupByProject.get(effectiveProjectRef.key);
    let indicator = activeInfo?.indicator ?? (hasIndicatorGroups ? "done" : meta?.indicator ?? "done");
    const activeCount = hasIndicatorGroups
      ? Math.min(activeInfo?.count ?? 0, group.items.length)
      : 0;

    let projectCrossHostCollabCount = 0;
    for (const wsRef of group.items) {
      const collab = crossHostCollabByWorkspace?.get(wsRef.key);
      if (collab) {
        projectCrossHostCollabCount += collab.count;
        if (compareIndicatorSeverity(collab.indicator, section.indicator) < 0) {
          section.indicator = collab.indicator;
        }
        if (compareIndicatorSeverity(collab.indicator, indicator) < 0) {
          indicator = collab.indicator;
        }
      }
    }

    section.projects.push({
      projectRef: effectiveProjectRef,
      fallbackDisplayName,
      workspaceRefs: group.items,
      activeCount,
      indicator,
      crossHostCollabCount: projectCrossHostCollabCount,
    });
    section.workspaceCount += group.items.length;
    section.activeCount += activeCount;
    section.crossHostCollabCount += projectCrossHostCollabCount;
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
      projectRef,
      workspaceRefs: [],
      activeCount: 0,
      indicator: "done",
      crossHostCollabCount: 0,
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

export const STATUS_GROUP_ORDER: readonly WorkspaceIndicator[] = [
  "needs_input",
  "running",
  "failed",
  "attention",
  "done",
];

export const STATUS_GROUP_LABELS: Record<WorkspaceIndicator, string> = {
  needs_input: "等待输入",
  running: "运行中",
  failed: "失败",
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

export type StatusGlyphKind = "spinner" | "warning" | "error" | "attention" | "done";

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
    case "attention":
      return colors.statusSuccess;
    case "done":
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
    glyphKind: INDICATOR_GLYPH_KINDS[indicator],
    color,
    label: STATUS_GROUP_LABELS[indicator],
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

export function resolveWorkspaceStatusDisplay(input: {
  indicator: WorkspaceIndicator;
  indicatorLabel?: string | null;
  showStatusFallback?: boolean;
  hideRedundantBadge?: boolean;
}): { badgeLabel: string | null; metaStatusLabel: string | null } {
  const customLabel = input.indicatorLabel?.trim() || null;
  if (input.indicator === "done") {
    return {
      badgeLabel: null,
      metaStatusLabel: customLabel ?? (input.showStatusFallback ? STATUS_GROUP_LABELS.done : null),
    };
  }

  const defaultLabel = STATUS_GROUP_LABELS[input.indicator];
  const resolved = customLabel ?? defaultLabel;
  if (input.hideRedundantBadge) {
    return {
      badgeLabel: customLabel && customLabel !== defaultLabel ? customLabel : null,
      metaStatusLabel: null,
    };
  }
  return {
    badgeLabel: resolved,
    metaStatusLabel: null,
  };
}
