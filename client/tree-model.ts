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
  resolveIndicator?: (ws: PluginWorkspaceSnapshot) => WorkspaceIndicator,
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
  effectiveIndicator?: WorkspaceIndicator,
): string {
  const meta: ProjectGroupSummary = {
    hostId: ws.hostId,
    indicator: effectiveIndicator ?? ws.indicator,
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
 * Hosts whose workspace snapshots still count towards ancestor indicators.
 * A host that is reconnecting keeps feeding the last snapshot it delivered, so
 * its rows do not flip between "running" and "done" during a short reconnect.
 * Only hosts that are explicitly offline, idle, or in error are dropped.
 * `undefined` (an empty directory) keeps every host, as before the directory loads.
 */
export function indicatorHostIds(
  hosts: readonly PluginHostSummary[],
): ReadonlySet<string> | undefined {
  if (hosts.length === 0) return undefined;
  return new Set(
    hosts
      .filter((host) => host.status === "online" || host.status === "connecting")
      .map((host) => host.serverId),
  );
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
  host: HostSummaryLike;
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
  if (
    agent.status === "running" ||
    agent.status === "initializing" ||
    (agent.backgroundWork?.count ?? 0) > 0
  ) {
    return "running";
  }
  if (agent.status === "error") return "failed";
  return "done";
}

/**
 * Active-state projection used to feed cross-host descendants back into ancestor workspaces.
 * Only genuinely active sessions qualify: finished/idle/closed/error agents never qualify, even
 * when they still carry an unread "finished" attention flag.
 */
export function agentSnapshotToActiveCrossHostIndicator(
  agent: PluginAgentSnapshot,
): "needs_input" | "running" | null {
  if (agent.requiresAttention && agent.attentionReason === "permission") return "needs_input";
  if (
    agent.status === "running" ||
    agent.status === "initializing" ||
    (agent.backgroundWork?.count ?? 0) > 0
  ) {
    return "running";
  }
  return null;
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

export interface AgentLineageMeta {
  workspaceKey: string;
  parentAgentId: string | null;
  parentServerId: string | null;
  indicator: WorkspaceIndicator;
  activeIndicator: "needs_input" | "running" | null;
  title: string | null;
}

function buildAgentLineageMeta(agent: PluginAgentSnapshot): AgentLineageMeta {
  return {
    workspaceKey: agent.workspace.key,
    parentAgentId:
      agent.parentAgentId?.trim() || agent.labels["paseo.parent-agent-id"]?.trim() || null,
    parentServerId: agent.labels["paseo.parent-server-id"]?.trim() || null,
    indicator: agentSnapshotToIndicator(agent),
    activeIndicator: agentSnapshotToActiveCrossHostIndicator(agent),
    title: agent.title?.trim() || null,
  };
}

/**
 * useAgents group projections only carry AgentRef items, so lineage travels in the group title.
 * One group per `${hostId}:${agentId}` keeps the mapping lossless.
 */
export function encodeAgentLineageMeta(agent: PluginAgentSnapshot): string {
  return JSON.stringify(buildAgentLineageMeta(agent));
}

const WORKSPACE_INDICATOR_VALUES: readonly WorkspaceIndicator[] = [
  "needs_input",
  "failed",
  "running",
  "waiting",
  "attention",
  "done",
];

export function decodeAgentLineageMeta(title: string | null): AgentLineageMeta | null {
  if (!title) return null;
  try {
    const parsed: unknown = JSON.parse(title);
    if (!parsed || typeof parsed !== "object") return null;
    const meta = parsed as Partial<AgentLineageMeta>;
    if (typeof meta.workspaceKey !== "string" || meta.workspaceKey.length === 0) return null;
    if (!WORKSPACE_INDICATOR_VALUES.includes(meta.indicator as WorkspaceIndicator)) return null;
    return {
      workspaceKey: meta.workspaceKey,
      parentAgentId:
        typeof meta.parentAgentId === "string" && meta.parentAgentId ? meta.parentAgentId : null,
      parentServerId:
        typeof meta.parentServerId === "string" && meta.parentServerId ? meta.parentServerId : null,
      indicator: meta.indicator as WorkspaceIndicator,
      activeIndicator:
        meta.activeIndicator === "needs_input" || meta.activeIndicator === "running"
          ? meta.activeIndicator
          : null,
      title: typeof meta.title === "string" && meta.title ? meta.title : null,
    };
  } catch {
    // Ignore malformed metadata.
    return null;
  }
}

export interface ActiveCrossHostChild {
  agentRef: AgentRef;
  hostId: string;
  agentId: string;
  title: string | null;
  indicator: "needs_input" | "running";
}

export interface ParentCrossHostActivity {
  count: number;
  indicator: "needs_input" | "running";
  /** Reference to the most severe active descendant, for one-click navigation. */
  agentRef: AgentRef;
  children: readonly ActiveCrossHostChild[];
}

/**
 * Pick the more severe of two indicators
 * (needs_input > failed > running > waiting > attention > done).
 * A parent's own failed/needs_input state is never downgraded by a running descendant.
 */
export function mergeWorkspaceIndicator(
  base: WorkspaceIndicator,
  override?: WorkspaceIndicator | null,
): WorkspaceIndicator {
  if (!override) return base;
  return compareIndicatorSeverity(base, override) <= 0 ? base : override;
}

export interface AgentLineageEntry {
  ref: AgentRef;
  meta: AgentLineageMeta;
}

export interface CrossHostRelationships {
  workspacesWithAgents: Set<string>;
  crossHostCollabByWorkspace: Map<string, CrossHostCollabSummary>;
  parentActivityByWorkspace: Map<string, ParentCrossHostActivity>;
  parentActivityByAgent: Map<string, ParentCrossHostActivity>;
}

/** Decode one-agent-per-group useAgents projections back into lineage entries. */
export function decodeAgentLineageEntries(
  groups: readonly Group<AgentRef>[],
): AgentLineageEntry[] {
  const entries: AgentLineageEntry[] = [];
  for (const group of groups) {
    const ref = group.items[0];
    if (!ref) continue;
    const meta = decodeAgentLineageMeta(group.title);
    if (!meta) continue;
    entries.push({ ref, meta });
  }
  return entries;
}

function finalizeParentActivity(
  children: readonly ActiveCrossHostChild[],
): ParentCrossHostActivity | null {
  if (children.length === 0) return null;
  const sorted = [...children].sort(
    (a, b) =>
      compareIndicatorSeverity(a.indicator, b.indicator) ||
      a.hostId.localeCompare(b.hostId) ||
      a.agentId.localeCompare(b.agentId),
  );
  const representative = sorted[0];
  return {
    count: sorted.length,
    indicator: representative.indicator,
    agentRef: representative.agentRef,
    children: sorted,
  };
}

/**
 * Derive cross-host relationships from decoded lineage entries.
 *
 * - `crossHostCollabByWorkspace` keeps the original semantics: agents whose parent lives on
 *   another host (or is absent locally), counted per their own workspace, any status.
 * - `parentActivityByWorkspace` / `parentActivityByAgent` aggregate only ACTIVE descendants
 *   (`needs_input` / `running`) into every ancestor that sits on a DIFFERENT host, walking the
 *   parent chain with cycle detection. When `onlineHostIds` is provided, descendants on offline
 *   hosts are ignored so stale state cannot lock a parent workspace into "running".
 */
export function deriveCrossHostRelationships(
  entries: readonly AgentLineageEntry[],
  onlineHostIds?: ReadonlySet<string>,
): CrossHostRelationships {
  const workspacesWithAgents = new Set<string>();
  const entryByAgentKey = new Map<string, AgentLineageEntry>();
  const localAgentIdsByHost = new Map<string, Set<string>>();
  for (const entry of entries) {
    workspacesWithAgents.add(entry.meta.workspaceKey);
    entryByAgentKey.set(`${entry.ref.hostId}:${entry.ref.id}`, entry);
    let localIds = localAgentIdsByHost.get(entry.ref.hostId);
    if (!localIds) {
      localIds = new Set<string>();
      localAgentIdsByHost.set(entry.ref.hostId, localIds);
    }
    localIds.add(entry.ref.id);
  }

  const crossHostCollabByWorkspace = new Map<string, CrossHostCollabSummary>();
  for (const entry of entries) {
    const { meta, ref } = entry;
    const parentOnOtherHost = meta.parentServerId !== null && meta.parentServerId !== ref.hostId;
    const parentMissingLocally =
      meta.parentAgentId !== null &&
      !(localAgentIdsByHost.get(ref.hostId)?.has(meta.parentAgentId) ?? false);
    if (!parentOnOtherHost && !parentMissingLocally) continue;

    const existing = crossHostCollabByWorkspace.get(meta.workspaceKey);
    if (!existing || compareIndicatorSeverity(existing.indicator, meta.indicator) > 0) {
      crossHostCollabByWorkspace.set(meta.workspaceKey, {
        count: (existing?.count ?? 0) + 1,
        indicator: meta.indicator,
        agentRef: ref,
      });
    } else {
      crossHostCollabByWorkspace.set(meta.workspaceKey, {
        ...existing,
        count: existing.count + 1,
      });
    }
  }

  const childrenByAgent = new Map<string, ActiveCrossHostChild[]>();
  const childrenByWorkspace = new Map<string, Map<string, ActiveCrossHostChild>>();
  for (const entry of entries) {
    const activeIndicator = entry.meta.activeIndicator;
    if (!activeIndicator) continue;
    if (onlineHostIds && !onlineHostIds.has(entry.ref.hostId)) continue;

    const child: ActiveCrossHostChild = {
      agentRef: entry.ref,
      hostId: entry.ref.hostId,
      agentId: entry.ref.id,
      title: entry.meta.title,
      indicator: activeIndicator,
    };
    const visited = new Set<string>([`${entry.ref.hostId}:${entry.ref.id}`]);
    let current = entry;
    while (current.meta.parentAgentId) {
      const parentHostId = current.meta.parentServerId || current.ref.hostId;
      const parentKey = `${parentHostId}:${current.meta.parentAgentId}`;
      if (visited.has(parentKey)) break; // cycle guard
      visited.add(parentKey);
      const parent = entryByAgentKey.get(parentKey);
      if (!parent) break; // ancestor absent from the client snapshot; nothing to feed
      if (parent.ref.hostId !== entry.ref.hostId) {
        const agentKey = `${parent.ref.hostId}:${parent.ref.id}`;
        let agentChildren = childrenByAgent.get(agentKey);
        if (!agentChildren) {
          agentChildren = [];
          childrenByAgent.set(agentKey, agentChildren);
        }
        agentChildren.push(child);
        let workspaceChildren = childrenByWorkspace.get(parent.meta.workspaceKey);
        if (!workspaceChildren) {
          workspaceChildren = new Map<string, ActiveCrossHostChild>();
          childrenByWorkspace.set(parent.meta.workspaceKey, workspaceChildren);
        }
        // Dedupe per descendant: a chain may cross several ancestors in one workspace.
        workspaceChildren.set(entry.ref.key, child);
      }
      current = parent;
    }
  }

  const parentActivityByAgent = new Map<string, ParentCrossHostActivity>();
  for (const [agentKey, children] of childrenByAgent) {
    const activity = finalizeParentActivity(children);
    if (activity) parentActivityByAgent.set(agentKey, activity);
  }
  const parentActivityByWorkspace = new Map<string, ParentCrossHostActivity>();
  for (const [workspaceKey, children] of childrenByWorkspace) {
    const activity = finalizeParentActivity([...children.values()]);
    if (activity) parentActivityByWorkspace.set(workspaceKey, activity);
  }

  return {
    workspacesWithAgents,
    crossHostCollabByWorkspace,
    parentActivityByWorkspace,
    parentActivityByAgent,
  };
}

/** Snapshot-level wrapper around deriveCrossHostRelationships for callers and unit tests. */
export function deriveCrossHostRelationshipsFromAgents(
  agents: readonly PluginAgentSnapshot[],
  onlineHostIds?: ReadonlySet<string>,
): CrossHostRelationships {
  return deriveCrossHostRelationships(
    agents.map((agent) => ({ ref: agent.ref, meta: buildAgentLineageMeta(agent) })),
    onlineHostIds,
  );
}

export function assembleHostTree(input: {
  hosts: readonly PluginHostSummary[];
  allProjectRefs: readonly ProjectRef[];
  matchingProjectRefs: readonly ProjectRef[];
  workspaceGroups: readonly Group<WorkspaceRef>[];
  projectIndicatorGroups?: readonly Group<WorkspaceRef>[];
  crossHostCollabByWorkspace?: ReadonlyMap<string, CrossHostCollabSummary>;
  parentActivityByWorkspace?: ReadonlyMap<string, ParentCrossHostActivity>;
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
      // Not in the directory (still loading, or removed): never pretend it is online.
      section = {
        host: unknownHostSummary(hostId),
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
  const parentActivityByWorkspace = input.parentActivityByWorkspace;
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
      const activity = parentActivityByWorkspace?.get(wsRef.key);
      if (activity) {
        // Elevate the project/host indicator only. Active counts stay owned by
        // projectIndicatorGroups (built with the same resolved indicator), so workspaces
        // activated by cross-host descendants are counted exactly once.
        indicator = mergeWorkspaceIndicator(indicator, activity.indicator);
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
  indicator: WorkspaceIndicator,
): GroupKey[] {
  const keys: GroupKey[] = [
    {
      key: WORKSPACE_GROUP_PREFIXES.project + ws.project.key,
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
      key: WORKSPACE_GROUP_PREFIXES.activeProject + `${ws.project.key}:${indicator}`,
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

  const defaultLabel = STATUS_GROUP_LABELS[input.indicator] ?? "未知状态";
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

/** Design-pixel width a workspace title keeps no matter how many badges share its row. */
export const WORKSPACE_TITLE_MIN_WIDTH = 72;

/** Badges that may share the title row; the rest move to the meta line. */
export const MAX_TITLE_ROW_BADGES = 2;

export type WorkspaceBadgeKind = "status" | "background" | "collab" | "parent";

export interface WorkspaceBadgePlan {
  /** Badges rendered next to the title, in priority order. */
  titleRow: readonly WorkspaceBadgeKind[];
  /** Activity badges rendered on the meta line below the title. */
  metaRow: readonly WorkspaceBadgeKind[];
}

/**
 * Keeps the workspace title readable on narrow sidebars. Status and
 * "background" always stay next to the title; the two activity badges only
 * join them while the row holds at most `MAX_TITLE_ROW_BADGES` badges,
 * otherwise they move to the meta line where width is not contested.
 */
export function workspaceBadgePlan(input: {
  statusBadge: boolean;
  background: boolean;
  collab: boolean;
  parent: boolean;
}): WorkspaceBadgePlan {
  const titleRow: WorkspaceBadgeKind[] = [];
  if (input.statusBadge) titleRow.push("status");
  if (input.background) titleRow.push("background");
  const metaRow: WorkspaceBadgeKind[] = [];
  const candidates: WorkspaceBadgeKind[] = [];
  if (input.collab) candidates.push("collab");
  if (input.parent) candidates.push("parent");
  for (const badge of candidates) {
    if (titleRow.length < MAX_TITLE_ROW_BADGES) titleRow.push(badge);
    else metaRow.push(badge);
  }
  return { titleRow, metaRow };
}
