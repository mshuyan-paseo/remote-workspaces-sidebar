import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const hostTreePreferencesSchema = z.object({
  viewMode: z.enum(["host", "status"]).default("host"),
  sort: z.enum(["recent", "name"]).default("recent"),
  direction: z.enum(["desc", "asc"]).default("desc"),
  runningFirst: z.boolean().default(true),
  showBackgroundWorkspaces: z.boolean().default(false),
  /** R47: background sessions (helper agents) stay hidden unless explicitly shown. */
  showBackgroundSessions: z.boolean().default(false),
  /** R153: the sidebar search box is hidden by default to save vertical space; opt in from settings. */
  showSearchBar: z.boolean().default(false),
  /** R160 r2: graphical style of the mobile top resource bar; persisted per device, unknown/missing values fall back to bars. */
  mobileResourceBarStyle: z.enum(["bars", "rings"]).catch("bars").default("bars"),
  /** R47: workspace keys whose session list the user expanded; collapsed by default. */
  expandedWorkspaceSessions: z.array(z.string()).default([]),
  collapsedHosts: z.array(z.string()).default([]),
  collapsedProjects: z.array(z.string()).default([]),
  collapsedGroups: z.array(z.string()).default([]),
  textSize: z
    .enum(["auto", "small", "standard", "large", "xlarge", "xxlarge"])
    .catch("auto")
    .default("auto"),
});

export type HostTreePreferences = z.infer<typeof hostTreePreferencesSchema>;
export type TextSize = HostTreePreferences["textSize"];
export type MobileResourceBarStyle = HostTreePreferences["mobileResourceBarStyle"];

/** R160 r2: choices for the persisted mobile top resource-bar style (settings segmented control + bar renderer). */
export const MOBILE_RESOURCE_BAR_STYLE_OPTIONS: readonly {
  readonly value: MobileResourceBarStyle;
  readonly label: string;
  readonly description: string;
}[] = [
  { value: "bars", label: "双竖立柱", description: "均衡器 + 百分比" },
  { value: "rings", label: "双同心圆环", description: "外环 CPU、内环内存 + 百分比" },
];

/**
 * Body text size per option. "auto" follows Paseo's appearance font size
 * (`theme.fontSize.base`, 14 when the host does not supply one); "standard"
 * matches Paseo's default UI base size (14). The fixed options keep their own
 * per-device base sizes. The `base` of "auto" is only the fallback shown when
 * the host base is unknown; `textScaleFor` computes the live scale for it.
 */
export const TEXT_SIZE_OPTIONS: readonly { value: TextSize; label: string; base: number }[] = [
  { value: "auto", label: "跟随 Paseo 外观", base: 14 },
  { value: "small", label: "小（13）", base: 13 },
  { value: "standard", label: "标准（14，与 Paseo 默认一致）", base: 14 },
  { value: "large", label: "大（16）", base: 16 },
  { value: "xlarge", label: "特大（18）", base: 18 },
  { value: "xxlarge", label: "超大（20）", base: 20 },
];

/** Layout sizes in the view were designed for a 13px body; scale relative to that. */
const DESIGN_BASE = 13;

export function textScaleFor(size: TextSize, hostBaseFontSize?: number): number {
  if (size === "auto") {
    const base =
      typeof hostBaseFontSize === "number" && Number.isFinite(hostBaseFontSize) && hostBaseFontSize > 0
        ? hostBaseFontSize
        : 14;
    return base / DESIGN_BASE;
  }
  return (TEXT_SIZE_OPTIONS.find((option) => option.value === size)?.base ?? 14) / DESIGN_BASE;
}

export const defaultHostTreePreferences = (): HostTreePreferences =>
  hostTreePreferencesSchema.parse({});

export const hostTreePreferences = defineSettings({
  id: "host-tree-view",
  scope: "device",
  version: 1,
  schema: hostTreePreferencesSchema,
});

export type PreferenceChange =
  | { type: "viewMode"; value: HostTreePreferences["viewMode"] }
  | { type: "sort"; value: HostTreePreferences["sort"] }
  | { type: "direction"; value: HostTreePreferences["direction"] }
  | { type: "runningFirst"; value: boolean }
  | { type: "showBackgroundWorkspaces"; value: boolean }
  | { type: "showBackgroundSessions"; value: boolean }
  | { type: "showSearchBar"; value: boolean }
  | { type: "mobileResourceBarStyle"; value: MobileResourceBarStyle }
  | { type: "toggleWorkspaceSessions"; workspaceKey: string }
  | { type: "textSize"; value: TextSize }
  | { type: "toggleHost"; hostId: string }
  | { type: "toggleProject"; projectKey: string }
  | { type: "toggleGroup"; groupKey: string }
  | { type: "setAllCollapsed"; hostIds: readonly string[]; projectKeys: readonly string[]; collapsed: boolean }
  | { type: "setAllGroupsCollapsed"; groupKeys: readonly string[]; collapsed: boolean };

export function toggleKey(list: readonly string[], key: string): string[] {
  const next = new Set(list);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return [...next];
}

/** Keys that still have a matching host, project, or status group. */
export interface CollapseKeyScope {
  hostIds: Iterable<string>;
  projectKeys: Iterable<string>;
  groupKeys: Iterable<string>;
  /**
   * Hosts that are online AND have delivered their project list (at least one
   * project ref; workspace groups do not count). Only stale project keys
   * owned by a ready host may be pruned; every other project key is kept,
   * because an offline or still-loading host's snapshot is absent, not removed.
   */
  readyHostIds: Iterable<string>;
  /**
   * Whether the host directory has answered (the same signal the view gates
   * all pruning on). The definitely-stale key cap only applies when this is
   * exactly `true`; before the directory answers, an empty `hostIds` cannot be
   * told apart from "not loaded yet", so nothing is evicted. Absent is treated
   * conservatively as "not answered".
   */
  prunable?: boolean;
  /**
   * Every workspace ref still present in the unfiltered host snapshots. Used
   * only for `expandedWorkspaceSessions`; omitted by legacy callers, which
   * therefore never prune expansion keys.
   */
  workspaceKeys?: Iterable<string>;
  /**
   * Online hosts whose workspace inventory has positively arrived in this
   * session (at least one unfiltered workspace ref). Only stale expansion keys
   * owned by these hosts are pruned. Offline, still-loading or empty-first
   * snapshots are never treated as "deleted".
   */
  readyWorkspaceHostIds?: Iterable<string>;
}

/**
 * Placeholder group for a workspace whose project ref has not synced yet:
 * `__unassigned__:<hostId>:<projectKey>` (built in `client/tree-model.ts`).
 */
export const UNASSIGNED_PREFIX = "__unassigned__:";

/**
 * Group for workspaces that genuinely have no project (`ws.project === null`,
 * allowed since Paseo 0.21.4): `__projectless__:<hostId>`. Distinct from the
 * unassigned placeholder — these workspaces are synced, just projectless.
 */
export const PROJECTLESS_GROUP_PREFIX = "__projectless__:";

/** Parses a project ref key, which the SDK builds as `JSON.stringify([hostId, id])`. */
function parseProjectRefKey(key: string): readonly [string, string] | null {
  if (!key.startsWith("[")) return null;
  try {
    const parsed: unknown = JSON.parse(key);
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === "string" &&
      typeof parsed[1] === "string"
    ) {
      return [parsed[0], parsed[1]];
    }
  } catch {
    // Not a project ref key.
  }
  return null;
}

/**
 * The host a collapsed project key belongs to, or `null` when it cannot be
 * determined. Regular keys are the SDK's `JSON.stringify([hostId, id])`
 * (`createEntityRefs` in `@getpaseo/plugin/dist/client/refs.js`, identical in
 * the 0.20.3 app bundle). Unassigned placeholders are
 * `__unassigned__:<hostId>:<projectKey>` (see `client/tree-model.ts`); the
 * inner ref key repeats the hostId, so each candidate split is validated
 * against it instead of guessing at separators. Projectless groups are
 * `__projectless__:<hostId>` and carry their owner directly in the suffix.
 */
export function hostIdOfProjectKey(key: string): string | null {
  if (key.startsWith(PROJECTLESS_GROUP_PREFIX)) {
    return key.slice(PROJECTLESS_GROUP_PREFIX.length) || null;
  }
  if (key.startsWith(UNASSIGNED_PREFIX)) {
    const rest = key.slice(UNASSIGNED_PREFIX.length);
    let separator = rest.indexOf(":[");
    while (separator !== -1) {
      const hostId = rest.slice(0, separator);
      const inner = parseProjectRefKey(rest.slice(separator + 1));
      if (inner && inner[0] === hostId) return hostId;
      separator = rest.indexOf(":[", separator + 1);
    }
    return null;
  }
  return parseProjectRefKey(key)?.[0] ?? null;
}

/**
 * Upper bound on DEFINITELY-stale retained project keys: keys whose owning
 * host has been removed from the host directory, and keys that cannot be
 * attributed to any host. Those would otherwise accumulate without limit
 * across frequent host/project churn. Keys of hosts still registered in the
 * directory (offline or online-but-not-ready) are NEVER evicted by this cap:
 * their count is bounded by the host's real project count, and their stale
 * keys are pruned by the per-host rule once the host becomes ready. Evicting
 * them would lose valid collapse state depending on data arrival order
 * (review S1). The bound is generous (normal use is far below it); when
 * exceeded, the oldest definitely-stale keys are evicted first. Array order
 * approximates recency: `toggleKey` re-adds a re-collapsed key at the end, so
 * the front holds the least recently collapsed keys — an LRU-like eviction
 * without adding timestamps to the settings schema.
 */
export const MAX_RETAINED_STALE_PROJECT_KEYS = 200;

/**
 * Drops collapse keys whose host, project, or group no longer exists. Keys
 * only ever grow while toggling, so a removed host or project would otherwise
 * stay in the document until "expand all". An unchanged document is returned
 * as-is so callers can skip a redundant save.
 *
 * Host keys are pruned against the configured host directory. Project keys
 * are pruned per owning host: a stale key is dropped only when its host is
 * ready (online and its project list has arrived or was confirmed empty);
 * keys of offline or still-loading hosts, and keys whose owner cannot be
 * determined, are kept. Of those, only the DEFINITELY-stale keys — owner
 * removed from the directory, or owner unattributable — are capped at
 * `MAX_RETAINED_STALE_PROJECT_KEYS` (oldest evicted first), and only once the
 * host directory has answered (`scope.prunable === true`). Keys of hosts still
 * registered in the directory are never evicted by the cap. Known keys
 * (projects that still exist) are never evicted and keep their relative order.
 * Expanded workspace session keys reuse the same conservative rule against
 * `scope.workspaceKeys` / `scope.readyWorkspaceHostIds`, plus the same cap for
 * definitely-stale owners once the directory is prunable.
 */
export function pruneCollapsedKeys(
  values: HostTreePreferences,
  scope: CollapseKeyScope,
): HostTreePreferences {
  const keepKnown = (list: readonly string[], known: ReadonlySet<string>): string[] => {
    const kept = list.filter((key) => known.has(key));
    return kept.length === list.length ? [...list] : kept;
  };
  const knownProjects = new Set(scope.projectKeys);
  const readyHosts = new Set(scope.readyHostIds);
  const knownWorkspaces = new Set(scope.workspaceKeys);
  const readyWorkspaceHosts = new Set(scope.readyWorkspaceHostIds);
  const collapsedHosts = keepKnown(values.collapsedHosts, new Set(scope.hostIds));
  let collapsedProjects = values.collapsedProjects.filter((key) => {
    if (knownProjects.has(key)) return true;
    const owner = hostIdOfProjectKey(key);
    return owner === null || !readyHosts.has(owner);
  });
  // Cap only the DEFINITELY-stale retained keys: owner removed from the host
  // directory, or owner unattributable. Keys of hosts still registered in the
  // directory (offline or online-but-not-ready) are never evicted — their
  // count is bounded by the host's real project count, and the per-host rule
  // above prunes their stale keys once ready. The cap applies only once the
  // host directory has answered (scope.prunable); before that, nothing is
  // evicted. Evict from the front (oldest); known keys are never dropped.
  if (scope.prunable === true) {
    const directoryHosts = new Set(scope.hostIds);
    const definitelyStale = (key: string): boolean => {
      if (knownProjects.has(key)) return false;
      const owner = hostIdOfProjectKey(key);
      return owner === null || !directoryHosts.has(owner);
    };
    let staleCount = 0;
    for (const key of collapsedProjects) if (definitelyStale(key)) staleCount += 1;
    if (staleCount > MAX_RETAINED_STALE_PROJECT_KEYS) {
      let toDrop = staleCount - MAX_RETAINED_STALE_PROJECT_KEYS;
      const bounded: string[] = [];
      for (const key of collapsedProjects) {
        if (toDrop > 0 && definitelyStale(key)) {
          toDrop -= 1;
          continue;
        }
        bounded.push(key);
      }
      collapsedProjects = bounded;
    }
  }
  const collapsedGroups = keepKnown(values.collapsedGroups, new Set(scope.groupKeys));
  let expandedWorkspaceSessions = [...values.expandedWorkspaceSessions];
  if (scope.prunable === true) {
    expandedWorkspaceSessions = expandedWorkspaceSessions.filter((key) => {
      if (knownWorkspaces.has(key)) return true;
      const owner = hostIdOfProjectKey(key);
      return owner === null || !readyWorkspaceHosts.has(owner);
    });
    const directoryHosts = new Set(scope.hostIds);
    const definitelyStaleExpanded = (key: string): boolean => {
      if (knownWorkspaces.has(key)) return false;
      const owner = hostIdOfProjectKey(key);
      return owner === null || !directoryHosts.has(owner);
    };
    let staleExpanded = 0;
    for (const key of expandedWorkspaceSessions) if (definitelyStaleExpanded(key)) staleExpanded += 1;
    if (staleExpanded > MAX_RETAINED_STALE_PROJECT_KEYS) {
      let toDrop = staleExpanded - MAX_RETAINED_STALE_PROJECT_KEYS;
      const bounded: string[] = [];
      for (const key of expandedWorkspaceSessions) {
        if (toDrop > 0 && definitelyStaleExpanded(key)) {
          toDrop -= 1;
          continue;
        }
        bounded.push(key);
      }
      expandedWorkspaceSessions = bounded;
    }
  }
  if (
    collapsedHosts.length === values.collapsedHosts.length &&
    collapsedProjects.length === values.collapsedProjects.length &&
    collapsedGroups.length === values.collapsedGroups.length &&
    expandedWorkspaceSessions.length === values.expandedWorkspaceSessions.length &&
    collapsedHosts.every((key, index) => key === values.collapsedHosts[index]) &&
    collapsedProjects.every((key, index) => key === values.collapsedProjects[index]) &&
    collapsedGroups.every((key, index) => key === values.collapsedGroups[index]) &&
    expandedWorkspaceSessions.every((key, index) => key === values.expandedWorkspaceSessions[index])
  ) {
    return values;
  }
  return { ...values, collapsedHosts, collapsedProjects, collapsedGroups, expandedWorkspaceSessions };
}

export interface CollapseScopeHost {
  readonly serverId: string;
  readonly status: string;
}

export interface CollapseScopeProjectGroup {
  readonly key: string;
  /** Host decoded from the group metadata; used when the project ref is unknown. */
  readonly metaHostId: string | null;
}

/**
 * Builds the prune scope from the live subscriptions. A host is "ready" for
 * project-key pruning only when it is online AND its project list is known to
 * be complete. There are two authoritative sources of completeness:
 *
 *  1. Project refs have arrived (`arrivedHostIds`). The host app fills its
 *     workspace map and its project map from two separate responses, so a
 *     workspace group can arrive while the project list is still empty;
 *     workspace groups therefore only attribute `__unassigned__` placeholder
 *     and `__projectless__` group keys and never make a host ready on their own.
 *  2. An empty project list was authoritatively confirmed for this online
 *     session (`confirmedEmptyHostIds`, fed by `client/project-list-readiness.ts`
 *     from a resolved `projects.list()` probe). A host that genuinely has zero
 *     projects never produces refs, so without this signal it would never be
 *     ready and its deleted projects' keys would linger forever (R4 C5). An
 *     empty answer counts as loaded.
 *
 * Before a host is ready its keys look stale but must be kept. `prunable`
 * stays false until the host directory has answered, so host keys are never
 * pruned against an empty directory.
 */
export function buildCollapseKeyScope(input: {
  hosts: readonly CollapseScopeHost[];
  projects: readonly { readonly key: string; readonly hostId: string }[];
  projectGroups: readonly CollapseScopeProjectGroup[];
  groupKeys: Iterable<string>;
  /** Online hosts whose project list was authoritatively confirmed empty this session. */
  confirmedEmptyHostIds?: Iterable<string>;
  /** Unfiltered workspace inventory for expandedWorkspaceSessions cleanup (optional, legacy callers omit it). */
  workspaceKeys?: Iterable<string>;
  /** Online hosts observed with a non-empty workspace inventory for expanded-key cleanup. */
  readyWorkspaceHostIds?: Iterable<string>;
}): CollapseKeyScope & { prunable: boolean } {
  const hostIdByProjectKey = new Map<string, string>();
  const arrivedHostIds = new Set<string>();
  for (const project of input.projects) {
    hostIdByProjectKey.set(project.key, project.hostId);
    arrivedHostIds.add(project.hostId);
  }
  const projectKeys = [...hostIdByProjectKey.keys()];
  for (const group of input.projectGroups) {
    if (group.key.startsWith(PROJECTLESS_GROUP_PREFIX)) {
      // Projectless group keys (`__projectless__:<hostId>`) are already the
      // exact collapse keys the tree toggles; they never match a project ref.
      projectKeys.push(group.key);
      continue;
    }
    // Same resolution order as assembleHostTree: project ref first, group meta second.
    const hostId = hostIdByProjectKey.get(group.key) ?? group.metaHostId;
    if (hostId === null || hostId === undefined) continue;
    if (!hostIdByProjectKey.has(group.key)) {
      projectKeys.push(`${UNASSIGNED_PREFIX}${hostId}:${group.key}`);
    }
  }
  const confirmedEmpty = new Set(input.confirmedEmptyHostIds ?? []);
  const readyHostIds = input.hosts
    .filter(
      (host) =>
        host.status === "online" &&
        (arrivedHostIds.has(host.serverId) || confirmedEmpty.has(host.serverId)),
    )
    .map((host) => host.serverId);
  return {
    prunable: input.hosts.length > 0,
    hostIds: input.hosts.map((host) => host.serverId),
    projectKeys,
    readyHostIds,
    groupKeys: input.groupKeys,
    ...(input.workspaceKeys ? { workspaceKeys: input.workspaceKeys } : {}),
    ...(input.readyWorkspaceHostIds ? { readyWorkspaceHostIds: input.readyWorkspaceHostIds } : {}),
  };
}

export function applyPreferenceChange(
  current: HostTreePreferences,
  change: PreferenceChange,
): HostTreePreferences {
  switch (change.type) {
    case "viewMode":
      return current.viewMode === change.value ? current : { ...current, viewMode: change.value };
    case "sort": {
      if (current.sort === change.value) {
        return { ...current, direction: current.direction === "desc" ? "asc" : "desc" };
      }
      return {
        ...current,
        sort: change.value,
        direction: change.value === "name" ? "asc" : "desc",
      };
    }
    case "direction":
      return current.direction === change.value ? current : { ...current, direction: change.value };
    case "runningFirst":
      return current.runningFirst === change.value
        ? current
        : { ...current, runningFirst: change.value };
    case "showBackgroundWorkspaces":
      return current.showBackgroundWorkspaces === change.value
        ? current
        : { ...current, showBackgroundWorkspaces: change.value };
    case "showBackgroundSessions":
      return current.showBackgroundSessions === change.value
        ? current
        : { ...current, showBackgroundSessions: change.value };
    case "showSearchBar":
      return current.showSearchBar === change.value
        ? current
        : { ...current, showSearchBar: change.value };
    case "mobileResourceBarStyle":
      return current.mobileResourceBarStyle === change.value
        ? current
        : { ...current, mobileResourceBarStyle: change.value };
    case "toggleWorkspaceSessions":
      return {
        ...current,
        expandedWorkspaceSessions: toggleKey(current.expandedWorkspaceSessions, change.workspaceKey),
      };
    case "textSize":
      return current.textSize === change.value ? current : { ...current, textSize: change.value };
    case "toggleHost":
      return { ...current, collapsedHosts: toggleKey(current.collapsedHosts, change.hostId) };
    case "toggleProject":
      return { ...current, collapsedProjects: toggleKey(current.collapsedProjects, change.projectKey) };
    case "toggleGroup":
      return { ...current, collapsedGroups: toggleKey(current.collapsedGroups, change.groupKey) };
    case "setAllCollapsed":
      return change.collapsed
        ? {
            ...current,
            collapsedHosts: [...new Set(change.hostIds)],
            collapsedProjects: [...new Set(change.projectKeys)],
          }
        : { ...current, collapsedHosts: [], collapsedProjects: [] };
    case "setAllGroupsCollapsed":
      return change.collapsed
        ? { ...current, collapsedGroups: [...new Set(change.groupKeys)] }
        : { ...current, collapsedGroups: [] };
  }
}
