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
  ws: Pick<PluginWorkspaceSnapshot, "background" | "archivingAt">,
): boolean {
  return !ws.background && !ws.archivingAt;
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
  workspaceRefs: readonly WorkspaceRef[];
  activeCount: number;
  indicator: WorkspaceIndicator;
}

export interface HostSectionModel {
  host: PluginHostSummary;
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
      section = {
        host: { serverId: hostId, label: hostId, status: "online" },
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
    const hostId = projectRef?.hostId ?? meta?.hostId;
    if (!projectRef || !hostId) continue;

    const section = ensureHostSection(hostId);
    seenProjectKeys.add(projectRef.key);
    const activeInfo = activeGroupByProject.get(projectRef.key);
    const indicator = activeInfo?.indicator ?? (hasIndicatorGroups ? "done" : meta?.indicator ?? "done");
    const activeCount = hasIndicatorGroups
      ? Math.min(activeInfo?.count ?? 0, group.items.length)
      : 0;
    section.projects.push({
      projectRef,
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
      return colors.accent;
    case "attention":
      return colors.statusSuccess;
    case "done":
      return colors.foregroundMuted;
  }
}
