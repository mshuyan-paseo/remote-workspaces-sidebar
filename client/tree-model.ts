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
  resolveIndicator?: (ws: PluginWorkspaceSnapshot) => WorkspaceIndicator,
): number {
  const leftPinned = Boolean(left.pinnedAt);
  const rightPinned = Boolean(right.pinnedAt);
  if (leftPinned !== rightPinned) return leftPinned ? -1 : 1;

  if (prefs.runningFirst) {
    const leftIndicator = resolveIndicator ? resolveIndicator(left) : left.indicator;
    const rightIndicator = resolveIndicator ? resolveIndicator(right) : right.indicator;
    const leftPriority = ACTIVE_PRIORITY[leftIndicator];
    const rightPriority = ACTIVE_PRIORITY[rightIndicator];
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

export function encodeProjectGroupMeta(
  ws: PluginWorkspaceSnapshot,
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
  workspaceId: string;
  background: boolean;
  lastActivityAt: number;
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
    workspaceId: agent.workspaceId,
    background: Boolean(agent.background),
    lastActivityAt: parseTimestampMs(agent.lastActivityAt || agent.updatedAt || agent.createdAt),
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
      workspaceId: typeof meta.workspaceId === "string" ? meta.workspaceId : "",
      background: meta.background === true,
      lastActivityAt:
        typeof meta.lastActivityAt === "number" && Number.isFinite(meta.lastActivityAt)
          ? meta.lastActivityAt
          : 0,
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
 * Pick the more severe of two indicators (needs_input > failed > running > attention > done).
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

export interface ActiveDescendantAgent {
  agentRef: AgentRef;
  hostId: string;
  agentId: string;
  workspaceId: string;
  title: string | null;
  indicator: "needs_input" | "running";
  isCrossHost: boolean;
}

export interface WorkspaceSessionActivity {
  agentRef: AgentRef;
  hostId: string;
  agentId: string;
  title: string | null;
  ownIndicator: WorkspaceIndicator;
  childrenIndicator: "needs_input" | "running" | null;
  effectiveIndicator: WorkspaceIndicator;
  lastActivityAt: number;
  isDelegatedFromOtherHost: boolean;
  activeChildren: readonly ActiveDescendantAgent[];
  localActiveCount: number;
  crossHostActiveCount: number;
}

export interface WorkspaceAgentActivityOverview {
  sessions: readonly WorkspaceSessionActivity[];
  totalSessionCount: number;
  activeSubagentCount: number;
  crossHostSubagentCount: number;
  localSubagentCount: number;
  activeSessionCount: number;
  subagentIndicator: "needs_input" | "running" | null;
  effectiveIndicator: WorkspaceIndicator;
}

function agentKeyOf(ref: AgentRef): string {
  return `${ref.hostId}:${ref.id}`;
}

/**
 * Workspace membership for the header-button overview. Exact `ref.hostId` + `meta.workspaceId`
 * match wins; legacy metas without a workspaceId fall back to the `hostId:workspace:<id>` key
 * suffix carried by workspaceKey.
 */
function entryBelongsToWorkspace(
  entry: AgentLineageEntry,
  hostId: string,
  workspaceId: string,
): boolean {
  if (entry.ref.hostId !== hostId) return false;
  if (entry.meta.workspaceId) return entry.meta.workspaceId === workspaceId;
  return entry.meta.workspaceKey.endsWith(`:workspace:${workspaceId}`);
}

/** Walk the parent chain (cycle-safe) and return the first ancestor present in `ancestorKeys`. */
function findAncestorInSet(
  entry: AgentLineageEntry,
  entryByAgentKey: ReadonlyMap<string, AgentLineageEntry>,
  ancestorKeys: ReadonlySet<string>,
): AgentLineageEntry | null {
  const visited = new Set<string>([agentKeyOf(entry.ref)]);
  let current = entry;
  while (current.meta.parentAgentId) {
    const parentHostId = current.meta.parentServerId || current.ref.hostId;
    const parentKey = `${parentHostId}:${current.meta.parentAgentId}`;
    if (visited.has(parentKey)) break; // cycle guard
    visited.add(parentKey);
    const parent = entryByAgentKey.get(parentKey);
    if (!parent) break; // ancestor absent from the client snapshot
    if (ancestorKeys.has(agentKeyOf(parent.ref))) return parent;
    current = parent;
  }
  return null;
}

/**
 * Derive the per-workspace session/subagent overview that feeds the header button.
 *
 * - Top-level sessions are the non-background agents of `(hostId, workspaceId)` that have no
 *   strict ancestor inside the same candidate set; same-workspace children fold into their
 *   ancestor's `activeChildren` instead of being listed twice.
 * - Every ACTIVE descendant (`needs_input` / `running`, non-background, on an online host when
 *   `onlineHostIds` is given) is aggregated into each top-level ancestor it reaches through the
 *   parent chain, locally or across hosts, deduped per descendant by `agentRef.key`.
 * - A session's own `failed` / `needs_input` state is never downgraded by active children.
 */
export function deriveWorkspaceAgentActivity(input: {
  entries: readonly AgentLineageEntry[];
  hostId: string;
  workspaceId: string;
  onlineHostIds?: ReadonlySet<string>;
}): WorkspaceAgentActivityOverview {
  const { entries, hostId, workspaceId, onlineHostIds } = input;
  const entryByAgentKey = new Map<string, AgentLineageEntry>();
  for (const entry of entries) {
    entryByAgentKey.set(agentKeyOf(entry.ref), entry);
  }

  const workspaceEntries = entries.filter(
    (entry) => !entry.meta.background && entryBelongsToWorkspace(entry, hostId, workspaceId),
  );
  const workspaceEntryKeys = new Set(workspaceEntries.map((entry) => agentKeyOf(entry.ref)));

  const topLevelEntries = workspaceEntries.filter(
    (entry) => !findAncestorInSet(entry, entryByAgentKey, workspaceEntryKeys),
  );
  const topLevelKeys = new Set(topLevelEntries.map((entry) => agentKeyOf(entry.ref)));

  const childrenByTopLevel = new Map<string, Map<string, ActiveDescendantAgent>>();
  for (const entry of entries) {
    if (entry.meta.background) continue;
    const activeIndicator = entry.meta.activeIndicator;
    if (!activeIndicator) continue;
    if (onlineHostIds && !onlineHostIds.has(entry.ref.hostId)) continue;
    const ancestor = findAncestorInSet(entry, entryByAgentKey, topLevelKeys);
    if (!ancestor) continue;
    const ancestorKey = agentKeyOf(ancestor.ref);
    let byDescendant = childrenByTopLevel.get(ancestorKey);
    if (!byDescendant) {
      byDescendant = new Map<string, ActiveDescendantAgent>();
      childrenByTopLevel.set(ancestorKey, byDescendant);
    }
    // Dedupe per descendant: one chain may cross several top-level ancestors.
    byDescendant.set(entry.ref.key, {
      agentRef: entry.ref,
      hostId: entry.ref.hostId,
      agentId: entry.ref.id,
      workspaceId: entry.meta.workspaceId,
      title: entry.meta.title,
      indicator: activeIndicator,
      isCrossHost: entry.ref.hostId !== ancestor.ref.hostId,
    });
  }

  const sessions: WorkspaceSessionActivity[] = topLevelEntries.map((entry) => {
    const activeChildren = [...(childrenByTopLevel.get(agentKeyOf(entry.ref))?.values() ?? [])].sort(
      (a, b) =>
        compareIndicatorSeverity(a.indicator, b.indicator) ||
        a.hostId.localeCompare(b.hostId) ||
        a.agentId.localeCompare(b.agentId),
    );
    const childrenIndicator = activeChildren[0]?.indicator ?? null;
    const ownIndicator = entry.meta.indicator;
    return {
      agentRef: entry.ref,
      hostId: entry.ref.hostId,
      agentId: entry.ref.id,
      title: entry.meta.title,
      ownIndicator,
      childrenIndicator,
      effectiveIndicator: mergeWorkspaceIndicator(ownIndicator, childrenIndicator),
      lastActivityAt: entry.meta.lastActivityAt,
      isDelegatedFromOtherHost: Boolean(
        entry.meta.parentServerId && entry.meta.parentServerId !== hostId,
      ),
      activeChildren,
      localActiveCount: activeChildren.filter((child) => !child.isCrossHost).length,
      crossHostActiveCount: activeChildren.filter((child) => child.isCrossHost).length,
    };
  });

  sessions.sort(
    (a, b) =>
      compareIndicatorSeverity(a.effectiveIndicator, b.effectiveIndicator) ||
      (b.activeChildren.length > 0 ? 1 : 0) - (a.activeChildren.length > 0 ? 1 : 0) ||
      b.lastActivityAt - a.lastActivityAt ||
      (a.title ?? "").localeCompare(b.title ?? "") ||
      a.agentId.localeCompare(b.agentId),
  );

  const allActiveDescendants = new Map<string, ActiveDescendantAgent>();
  for (const session of sessions) {
    for (const child of session.activeChildren) {
      allActiveDescendants.set(child.agentRef.key, child);
    }
  }
  let subagentIndicator: "needs_input" | "running" | null = null;
  let crossHostSubagentCount = 0;
  for (const child of allActiveDescendants.values()) {
    if (child.isCrossHost) crossHostSubagentCount += 1;
    if (!subagentIndicator || compareIndicatorSeverity(child.indicator, subagentIndicator) < 0) {
      subagentIndicator = child.indicator;
    }
  }

  let effectiveIndicator: WorkspaceIndicator = "done";
  let activeSessionCount = 0;
  for (const session of sessions) {
    if (session.effectiveIndicator === "running" || session.effectiveIndicator === "needs_input") {
      activeSessionCount += 1;
    }
    if (compareIndicatorSeverity(session.effectiveIndicator, effectiveIndicator) < 0) {
      effectiveIndicator = session.effectiveIndicator;
    }
  }

  return {
    sessions,
    totalSessionCount: sessions.length,
    activeSubagentCount: allActiveDescendants.size,
    crossHostSubagentCount,
    localSubagentCount: allActiveDescendants.size - crossHostSubagentCount,
    activeSessionCount,
    subagentIndicator,
    effectiveIndicator,
  };
}

/** Snapshot-level wrapper around deriveWorkspaceAgentActivity for callers and unit tests. */
export function deriveWorkspaceAgentActivityFromAgents(input: {
  agents: readonly PluginAgentSnapshot[];
  hostId: string;
  workspaceId: string;
  onlineHostIds?: ReadonlySet<string>;
}): WorkspaceAgentActivityOverview {
  return deriveWorkspaceAgentActivity({
    entries: input.agents.map((agent) => ({ ref: agent.ref, meta: buildAgentLineageMeta(agent) })),
    hostId: input.hostId,
    workspaceId: input.workspaceId,
    onlineHostIds: input.onlineHostIds,
  });
}

export function formatWorkspaceAgentsButtonText(overview: WorkspaceAgentActivityOverview): {
  title: string;
  label: string;
} {
  if (overview.subagentIndicator === "needs_input") {
    return {
      title: `会话与子任务 · ${overview.activeSubagentCount} 个待确认`,
      label: `子任务待确认 · ${overview.activeSubagentCount}`,
    };
  }
  if (overview.activeSubagentCount > 0) {
    return {
      title: `会话与子任务 · ${overview.activeSubagentCount} 个子任务运行中`,
      label: `子任务 · ${overview.activeSubagentCount}`,
    };
  }
  return {
    title:
      overview.totalSessionCount > 0
        ? `会话与子任务（${overview.totalSessionCount}）`
        : "会话与子任务",
    label: "会话",
  };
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
