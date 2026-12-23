/**
 * R47 (dispatch 153) — pure model for sessions listed under each workspace.
 *
 * `useAgents({ groupBy })` is the only session subscription the tree may hold,
 * and the public projection returns `Group<AgentRef>` (refs only). The public
 * `Group.title` channel carries a compact JSON selection of the immutable
 * `PluginAgentSnapshot` exactly like `encodeProjectGroupMeta` already does for
 * workspace groups, so every row can render status, title, relative time and
 * parent links without per-row `useAgent` subscriptions.
 *
 * No DOM, React Native or Paseo runtime import: this module is safe in the
 * client bundle, React Native and plain `node --test`.
 */
import type { PluginAgentSnapshot } from "@getpaseo/plugin";
import type { AgentRef, WorkspaceRef } from "@getpaseo/plugin/client";

export const UNTITLED_SESSION_LABEL = "未命名会话";
export const SESSION_IDLE_LIMIT = 5;
export const MAX_SESSION_INDENT_DEPTH = 2;
export const SESSION_ARCHIVE_UNKNOWN_MESSAGE = "归档结果未知，未自动重发，请刷新核对会话状态。";

export type SessionStatus = PluginAgentSnapshot["status"];
export type SessionAttentionReason = NonNullable<PluginAgentSnapshot["attentionReason"]>;

/** Immutable list row decoded from one encoded group title. */
export interface SessionRowSnapshot {
  readonly ref: AgentRef;
  readonly hostId: string;
  readonly workspace: WorkspaceRef;
  readonly parentAgent: AgentRef | null;
  /** Host label `paseo.open-agent-tab.* === "true"`: archiving the parent detaches instead of cascading. */
  readonly openAgentTab: boolean;
  readonly id: string;
  readonly workspaceId: string;
  readonly status: SessionStatus;
  readonly backgroundWork: { readonly count: number };
  readonly background: boolean;
  readonly title: string | null;
  readonly lastActivityAt: string;
  readonly requiresAttention: boolean;
  readonly attentionReason: SessionAttentionReason | null;
  /**
   * R160: effective status computed once by `rollupSessionStatuses` over the
   * full host-qualified parent/child forest. Present only when a passive base
   * kind is overridden to `waiting` because a descendant is still in progress;
   * absent means the base mapping already is the effective kind. Every
   * consumer goes through `sessionStatusKind`.
   */
  readonly rollupKind?: SessionStatusKind;
}

export interface SessionGroupDescriptor {
  readonly key: string;
  readonly title: string;
}

interface EncodedSessionWire {
  readonly v: 1;
  readonly ref: AgentRef;
  readonly hostId: string;
  readonly workspace: WorkspaceRef;
  readonly parentAgent: AgentRef | null;
  readonly openAgentTab: boolean;
  readonly id: string;
  readonly workspaceId: string;
  readonly status: string;
  readonly backgroundWork: number;
  readonly background: boolean;
  readonly title: string | null;
  readonly lastActivityAt: string;
  readonly requiresAttention: boolean;
  readonly attentionReason: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isRef(value: unknown, kind: "agent" | "workspace"): value is AgentRef & WorkspaceRef {
  return (
    isRecord(value) &&
    value.kind === kind &&
    typeof value.key === "string" &&
    typeof value.hostId === "string" &&
    typeof value.id === "string"
  );
}

function refOf(value: unknown, kind: "agent" | "workspace"): AgentRef | WorkspaceRef | null {
  return isRef(value, kind) ? value : null;
}

const encodedTitleCache = new WeakMap<object, string>();
const OPEN_AGENT_TAB_LABEL_PREFIX = "paseo.open-agent-tab.";

/** Host protocol `hasOpenAgentTab`: a pinned child tab survives its parent's archive. */
function hasOpenAgentTabLabel(labels: PluginAgentSnapshot["labels"]): boolean {
  return Object.entries(labels ?? {}).some(
    ([label, value]) => label.startsWith(OPEN_AGENT_TAB_LABEL_PREFIX) && value === "true",
  );
}

/**
 * One agent -> one stable group: the key is the agent identity and the title
 * carries the row selection. Unchanged frozen snapshots reuse their cached
 * string, so a store projection over 1000 sessions stays cheap.
 */
export function encodeSessionGroup(agent: PluginAgentSnapshot): SessionGroupDescriptor {
  const key = `session:${sessionKey(agent.hostId, agent.id)}`;
  let title = encodedTitleCache.get(agent);
  if (title === undefined) {
    const wire: EncodedSessionWire = {
      v: 1,
      ref: {
        kind: "agent",
        key: agent.ref.key,
        hostId: agent.ref.hostId,
        id: agent.ref.id,
      },
      hostId: agent.hostId,
      workspace: {
        kind: "workspace",
        key: agent.workspace.key,
        hostId: agent.workspace.hostId,
        id: agent.workspace.id,
      },
      parentAgent: agent.parentAgent
        ? {
            kind: "agent",
            key: agent.parentAgent.key,
            hostId: agent.parentAgent.hostId,
            id: agent.parentAgent.id,
          }
        : null,
      openAgentTab: hasOpenAgentTabLabel(agent.labels),
      id: agent.id,
      workspaceId: agent.workspaceId,
      status: agent.status,
      backgroundWork: Math.max(0, Number(agent.backgroundWork?.count ?? 0) || 0),
      background: Boolean(agent.background),
      title: typeof agent.title === "string" ? agent.title : null,
      lastActivityAt: typeof agent.lastActivityAt === "string" ? agent.lastActivityAt : "",
      requiresAttention: Boolean(agent.requiresAttention),
      attentionReason: agent.attentionReason ?? null,
    };
    title = JSON.stringify(wire);
    encodedTitleCache.set(agent, title);
  }
  return { key, title };
}

/** Decodes the row selection; malformed or foreign titles yield null. */
export function decodeSessionSnapshot(title: string | null | undefined): SessionRowSnapshot | null {
  if (typeof title !== "string" || title.length === 0) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(title);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.v !== 1) return null;
  const ref = refOf(parsed.ref, "agent");
  const workspace = refOf(parsed.workspace, "workspace");
  const parentAgent = parsed.parentAgent === null ? null : refOf(parsed.parentAgent, "agent");
  if (!ref || !workspace) return null;
  if (parsed.parentAgent !== null && !parentAgent) return null;
  if (
    typeof parsed.hostId !== "string" ||
    typeof parsed.id !== "string" ||
    typeof parsed.workspaceId !== "string" ||
    typeof parsed.status !== "string" ||
    typeof parsed.backgroundWork !== "number" ||
    !Number.isFinite(parsed.backgroundWork) ||
    typeof parsed.background !== "boolean" ||
    typeof parsed.openAgentTab !== "boolean" ||
    (parsed.title !== null && typeof parsed.title !== "string") ||
    typeof parsed.lastActivityAt !== "string" ||
    typeof parsed.requiresAttention !== "boolean" ||
    (parsed.attentionReason !== null && typeof parsed.attentionReason !== "string")
  ) {
    return null;
  }
  return {
    ref: { kind: "agent", key: ref.key, hostId: ref.hostId, id: ref.id },
    hostId: parsed.hostId,
    workspace: { kind: "workspace", key: workspace.key, hostId: workspace.hostId, id: workspace.id },
    parentAgent: parentAgent
      ? { kind: "agent", key: parentAgent.key, hostId: parentAgent.hostId, id: parentAgent.id }
      : null,
    openAgentTab: parsed.openAgentTab,
    id: parsed.id,
    workspaceId: parsed.workspaceId,
    status: parsed.status as SessionStatus,
    backgroundWork: { count: Math.max(0, parsed.backgroundWork) },
    background: parsed.background,
    title: parsed.title,
    lastActivityAt: parsed.lastActivityAt,
    requiresAttention: parsed.requiresAttention,
    attentionReason: parsed.attentionReason as SessionAttentionReason | null,
  };
}

/** Trimmed non-empty title, or the fixed fallback for blank/missing titles. */
export function sessionDisplayTitle(session: Pick<SessionRowSnapshot, "title">): string {
  const trimmed = session.title?.trim();
  return trimmed ? trimmed : UNTITLED_SESSION_LABEL;
}

export type SessionStatusKind = "needs_attention" | "error" | "running" | "waiting" | "initializing" | "new_result" | "idle";

type SessionStatusSource = Pick<SessionRowSnapshot, "status" | "requiresAttention" | "attentionReason" | "backgroundWork"> & {
  readonly rollupKind?: SessionStatusKind;
};

/**
 * Single status mapping for icons, labels, ordering, row budget and summary.
 *
 * Lifecycle (`idle`/`closed`) only says whether the agent is loaded. Attention
 * semantics are independent of that:
 * - permission-class reasons (and unknown future reasons) are warning-level
 *   `needs_attention`; legacy `requiresAttention` without a reason is also kept
 *   visible as `needs_attention`;
 * - lifecycle `error` or an `error` reason is `error`;
 * - plain `running` / `initializing` keep their existing kinds (a still-running
 *   turn outranks a finished notification that has not been read yet);
 * - counted public `backgroundWork.count > 0` is active waiting: it follows
 *   running and precedes generic finished attention/initializing, exactly as
 *   the host's `isWaitingOnAnything` check precedes `requiresAttention`.
 *   `PluginAgentSnapshot` has no public `waitingOn` field, so only the public
 *   `backgroundWork.count` (already projected by the host through
 *   `countedBackgroundWork`) is read here; no internal/raw daemon state is read;
 * - `finished` + `requiresAttention` is the quiet `new_result` unread marker;
 * - remaining idle/closed rows are neutral `idle`, never error or done.
 *
 * Real 0.22.3 host values are `finished | error | permission | null`. Native
 * `deriveAgentStateBucket` makes permission/pending approval `needs_input`,
 * unread error `failed`, and other attention (`finished`) the generic
 * `attention` bucket rendered as "Ready to review" — not a failure/warning.
 */
function baseSessionStatusKind(session: SessionStatusSource): SessionStatusKind {
  const reason: string | null = typeof session.attentionReason === "string" ? session.attentionReason : null;
  // Permission/input requests are warning-level. Unknown reasons are never
  // swallowed: they fall here as needs-attention as well.
  if (reason !== null && reason !== "finished" && reason !== "error") return "needs_attention";
  if (reason === "error" || session.status === "error") return "error";
  const backgroundCount = Number(session.backgroundWork?.count ?? 0);
  const waitingOnPublicBackground = Number.isFinite(backgroundCount) && backgroundCount > 0;
  if (session.status === "running") {
    // Keep the legacy no-reason attention warning; real host running+finished
    // (or any known reason) stays running even when background work remains.
    return session.requiresAttention && reason === null ? "needs_attention" : "running";
  }
  // Legacy/generic signal with no reason is the plugin's warning stand-in for
  // generic attention. Host waiting precedes that generic attention bucket.
  if (session.requiresAttention && reason === null) return waitingOnPublicBackground ? "waiting" : "needs_attention";
  // Host deriveAgentStateBucket order after running: waitingOn/backgroundWork
  // → waiting, before generic requiresAttention (finished unread). Because the
  // public snapshot exposes no waitingOn, backgroundWork.count is the only
  // public waiting signal available here.
  if (waitingOnPublicBackground) return "waiting";
  if (session.status === "initializing") return "initializing";
  if (reason === "finished") return session.requiresAttention ? "new_result" : "idle";
  if (session.requiresAttention) return "needs_attention";
  return "idle";
}

/**
 * R160 single status result for every consumer (icon, label, ordering, budget,
 * summary, count). A row decorated by `rollupSessionStatuses` exposes its
 * effective kind; every other input is mapped from its own public fields.
 */
export function sessionStatusKind(session: SessionStatusSource): SessionStatusKind {
  return session.rollupKind ?? baseSessionStatusKind(session);
}

/** Effective kinds that mean live work is still going on (R160). Error is not in progress. */
const IN_PROGRESS_KINDS: ReadonlySet<SessionStatusKind> = new Set<SessionStatusKind>([
  "needs_attention",
  "running",
  "waiting",
  "initializing",
]);

export interface SessionStatusRollup {
  /** Effective kind per host-qualified `sessionKey(hostId, id)` for every input row. */
  readonly kindByKey: ReadonlyMap<string, SessionStatusKind>;
  /** Same rows in the same order; only rows whose effective kind differs from their base are decorated copies. */
  readonly rows: readonly SessionRowSnapshot[];
}

interface DecoratedRowCacheEntry {
  readonly base: SessionStatusKind;
  readonly effective: SessionStatusKind;
  readonly row: SessionRowSnapshot;
}

const decoratedRowCache = new WeakMap<SessionRowSnapshot, DecoratedRowCacheEntry>();

function decorateSessionRow(
  row: SessionRowSnapshot,
  base: SessionStatusKind,
  effective: SessionStatusKind,
): SessionRowSnapshot {
  const previous = decoratedRowCache.get(row);
  if (previous && previous.base === base && previous.effective === effective) return previous.row;
  let result: SessionRowSnapshot;
  if (effective === base) {
    if (row.rollupKind === undefined) {
      result = row;
    } else {
      const { rollupKind: _dropped, ...plain } = row;
      result = Object.freeze(plain as SessionRowSnapshot);
    }
  } else if (row.rollupKind === effective) {
    result = row;
  } else {
    result = Object.freeze({ ...row, rollupKind: effective });
  }
  decoratedRowCache.set(row, { base, effective, row: result });
  return result;
}

/**
 * R160: derives every session's effective status in one linear, iterative pass
 * over the complete host-qualified parent/child graph.
 *
 * - The index covers all rows given here: every host, every workspace, and
 *   hidden background rows. Callers pass the full `useAgents` projection, never
 *   one workspace's visible subset.
 * - A session keeps `needs_attention`, `error` or `running` even when it has
 *   live descendants. Any other base kind (idle, new_result, initializing, or
 *   already waiting on public background work) becomes `waiting` when any
 *   descendant is still in progress: effective `running`, `initializing`,
 *   `waiting` or `needs_attention`. Descendants that are error, new_result,
 *   idle/closed or archived do not count.
 * - Parent pointers may form cycles (including a self-parent). Leaf peeling
 *   finalizes every acyclic subtree bottom-up; each remaining directed cycle is
 *   then resolved as one unit, so no traversal can loop and no recursion grows
 *   with depth.
 * - The returned decorated rows are cached per input row object: unchanged
 *   rows keep their identity and memoized components do not re-render.
 */
export function rollupSessionStatuses(rows: readonly SessionRowSnapshot[]): SessionStatusRollup {
  const count = rows.length;
  const kindByKey = new Map<string, SessionStatusKind>();
  if (count === 0) return { kindByKey, rows: Object.freeze([]) };

  const keys = new Array<string>(count);
  const indexByKey = new Map<string, number>();
  const base = new Array<SessionStatusKind>(count);
  for (let index = 0; index < count; index += 1) {
    const row = rows[index]!;
    keys[index] = sessionKey(row.hostId, row.id);
    indexByKey.set(keys[index]!, index);
    base[index] = baseSessionStatusKind(row);
  }

  // Every row has at most one parent edge; parent addresses are host-qualified.
  const parentIndex = new Int32Array(count).fill(-1);
  const pendingChildren = new Int32Array(count);
  for (let index = 0; index < count; index += 1) {
    const parent = rows[index]!.parentAgent;
    if (!parent) continue;
    const parentAt = indexByKey.get(sessionKey(parent.hostId, parent.id));
    if (parentAt === undefined) continue;
    parentIndex[index] = parentAt;
    pendingChildren[parentAt] += 1;
  }

  const effective = new Array<SessionStatusKind>(count);
  const subtreeActive = new Uint8Array(count);
  // OR of finalized children's subtreeActive, accumulated before a parent resolves.
  const childActive = new Uint8Array(count);
  const finalize = (index: number, hasActiveDescendant: boolean): void => {
    const own = base[index]!;
    const override =
      hasActiveDescendant && (own === "idle" || own === "new_result" || own === "initializing");
    const kind: SessionStatusKind = override ? "waiting" : own;
    effective[index] = kind;
    subtreeActive[index] = IN_PROGRESS_KINDS.has(kind) || hasActiveDescendant ? 1 : 0;
  };

  // Kahn leaf peeling from children up to parents. Rows left with pending
  // children afterwards are exactly the members of directed parent cycles.
  const queue: number[] = [];
  for (let index = 0; index < count; index += 1) {
    if (pendingChildren[index] === 0) queue.push(index);
  }
  let head = 0;
  while (head < queue.length) {
    const index = queue[head++]!;
    finalize(index, childActive[index] === 1);
    const parentAt = parentIndex[index]!;
    if (parentAt === -1) continue;
    if (subtreeActive[index] === 1) childActive[parentAt] = 1;
    pendingChildren[parentAt] -= 1;
    if (pendingChildren[parentAt] === 0) queue.push(parentAt);
  }

  const cycleSeen = new Uint8Array(count);
  for (let start = 0; start < count; start += 1) {
    if (pendingChildren[start] === 0 || cycleSeen[start] === 1) continue;
    const members: number[] = [];
    let current = start;
    while (current !== -1 && cycleSeen[current] === 0) {
      cycleSeen[current] = 1;
      members.push(current);
      current = parentIndex[current]!;
    }
    // Either an external active subtree feeds the cycle, or one member is
    // itself in progress. In both cases every member has a live descendant
    // (possibly through another member); otherwise none of them does.
    let cycleActive = false;
    for (const member of members) {
      if (childActive[member] === 1 || IN_PROGRESS_KINDS.has(base[member]!)) {
        cycleActive = true;
        break;
      }
    }
    for (const member of members) finalize(member, cycleActive);
  }

  const decorated = new Array<SessionRowSnapshot>(count);
  for (let index = 0; index < count; index += 1) {
    const kind = effective[index]!;
    kindByKey.set(keys[index]!, kind);
    decorated[index] = decorateSessionRow(rows[index]!, base[index]!, kind);
  }
  return { kindByKey, rows: Object.freeze(decorated) };
}

const SESSION_STATUS_LABELS: Record<SessionStatusKind, string> = {
  needs_attention: "需处理",
  error: "出错",
  running: "运行中",
  waiting: "等待中",
  initializing: "启动中",
  new_result: "有新结果",
  idle: "空闲",
};

export function sessionStatusLabel(session: SessionStatusSource): string {
  return SESSION_STATUS_LABELS[sessionStatusKind(session)];
}

/**
 * Plain idle/closed rows and quiet new-result rows count against the recent-five
 * budget. Active waiting (like running/initializing/attention/error) is exempt:
 * it is still live work, so it neither occupies nor hides behind idle slots.
 */
export function sessionIsIdleLimited(session: SessionStatusSource): boolean {
  const kind = sessionStatusKind(session);
  return kind === "idle" || kind === "new_result";
}

function parseActivityMs(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

const RELATIVE_MINUTE = 60_000;
const RELATIVE_HOUR = 3_600_000;
const RELATIVE_DAY = 86_400_000;

/** Coarse Chinese relative time; invalid timestamps never crash a row. */
export function formatRelativeTime(
  value: string | number | null | undefined,
  nowMs: number = Date.now(),
): string {
  let timestamp = 0;
  if (typeof value === "number") timestamp = Number.isFinite(value) && value > 0 ? value : 0;
  else if (typeof value === "string") timestamp = parseActivityMs(value);
  if (timestamp <= 0) return "时间未知";
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const diff = Math.max(0, now - timestamp);
  if (diff < RELATIVE_MINUTE) return "刚刚";
  if (diff < RELATIVE_HOUR) return `${Math.floor(diff / RELATIVE_MINUTE)} 分钟前`;
  if (diff < RELATIVE_DAY) return `${Math.floor(diff / RELATIVE_HOUR)} 小时前`;
  const days = Math.floor(diff / RELATIVE_DAY);
  if (days === 1) return "昨天";
  if (days < 30) return `${days} 天前`;
  if (days < 365) return `${Math.floor(days / 30)} 个月前`;
  return `${Math.floor(days / 365)} 年前`;
}

/** Kinds that fill the active numerator of a workspace's active/total count. */
export type SessionActiveKind = "needs_attention" | "error" | "running" | "waiting" | "initializing";

const SESSION_ACTIVE_KINDS: ReadonlySet<SessionStatusKind> = new Set<SessionStatusKind>([
  "needs_attention",
  "error",
  "running",
  "waiting",
  "initializing",
]);

export function sessionIsActiveKind(kind: SessionStatusKind): kind is SessionActiveKind {
  return SESSION_ACTIVE_KINDS.has(kind);
}

export interface SessionSummary {
  readonly total: number;
  /** Effective kind === "running" only (a waiting parent is never counted as running). */
  readonly running: number;
  /** needs_attention + error + running + waiting + initializing; new_result and idle never count. */
  readonly active: number;
  /** Most urgent active kind present (same priority as ordering), or null when active === 0. */
  readonly leadKind: SessionActiveKind | null;
}

type SessionActivitySource = SessionStatusSource;

/**
 * R160 summary behind the workspace right-side CountBadge. It consumes the
 * same effective kinds as icons, labels, ordering and the idle budget.
 */
export function summarizeSessions(rows: readonly SessionActivitySource[]): SessionSummary {
  let running = 0;
  let active = 0;
  let leadKind: SessionActiveKind | null = null;
  for (const row of rows) {
    const kind = sessionStatusKind(row);
    if (kind === "running") running += 1;
    if (!sessionIsActiveKind(kind)) continue;
    active += 1;
    if (leadKind === null || SESSION_KIND_PRIORITY[kind] < SESSION_KIND_PRIORITY[leadKind]) leadKind = kind;
  }
  return { total: rows.length, running, active, leadKind };
}

/** Total display order derived only from the one status mapping. */
const SESSION_KIND_PRIORITY: Record<SessionStatusKind, number> = {
  needs_attention: 0,
  error: 1,
  running: 2,
  waiting: 3,
  initializing: 4,
  new_result: 5,
  idle: 6,
};

/**
 * Ordering: needs-attention, error, running, waiting, initializing, unread new
 * results, then plain idle/closed; rows in the same kind use most recent
 * activity, with the host-qualified stable session key as the tie-breaker.
 */
function priorityBucket(session: SessionStatusSource): number {
  return SESSION_KIND_PRIORITY[sessionStatusKind(session)];
}

/**
 * The one session identity used for session keys (own row, React key, menu
 * reservation, caches) and for parent keys (a parent address is its host + id).
 * Bare agent ids are never identity: different hosts may legitimately expose
 * the same id after cloning/restoring daemon data.
 */
export function sessionKey(hostId: string, id: string): string {
  return `${hostId}\u0000${id}`;
}

/**
 * One host-qualified parent→children relation index shared by the display
 * forest and archive-impact prediction. Children are keyed by the full parent
 * address (`parentAgent.hostId + parentAgent.id`); rows by their own address.
 */
export interface SessionRelationIndex {
  readonly rowsByKey: ReadonlyMap<string, SessionRowSnapshot>;
  readonly childrenByParent: ReadonlyMap<string, readonly SessionRowSnapshot[]>;
}

export function indexSessionRelations(rows: readonly SessionRowSnapshot[]): SessionRelationIndex {
  const rowsByKey = new Map<string, SessionRowSnapshot>();
  const childrenByParent = new Map<string, SessionRowSnapshot[]>();
  for (const row of rows) {
    rowsByKey.set(sessionKey(row.hostId, row.id), row);
    const parent = row.parentAgent;
    if (!parent) continue;
    const parentKey = sessionKey(parent.hostId, parent.id);
    const bucket = childrenByParent.get(parentKey);
    if (bucket) bucket.push(row);
    else childrenByParent.set(parentKey, [row]);
  }
  return { rowsByKey, childrenByParent };
}

function compareSessionRows(left: SessionRowSnapshot, right: SessionRowSnapshot): number {
  const leftBucket = priorityBucket(left);
  const rightBucket = priorityBucket(right);
  if (leftBucket !== rightBucket) return leftBucket - rightBucket;
  const leftTime = parseActivityMs(left.lastActivityAt);
  const rightTime = parseActivityMs(right.lastActivityAt);
  if (leftTime !== rightTime) return rightTime - leftTime;
  const leftId = sessionKey(left.hostId, left.id);
  const rightId = sessionKey(right.hostId, right.id);
  return leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
}

export interface SessionNode {
  readonly row: SessionRowSnapshot;
  /** Visual indentation depth, already capped at MAX_SESSION_INDENT_DEPTH. */
  readonly depth: number;
  readonly children: readonly SessionNode[];
  /** True when this row or any descendant is exempt from the idle budget. */
  readonly exempt: boolean;
}

export interface SessionTree {
  readonly roots: readonly SessionNode[];
  readonly summary: SessionSummary;
}

const nodeCache = new WeakMap<SessionRowSnapshot, Map<number, SessionNode>>();

function reusableNode(
  row: SessionRowSnapshot,
  depth: number,
  children: readonly SessionNode[],
): SessionNode {
  let byDepth = nodeCache.get(row);
  if (!byDepth) {
    byDepth = new Map();
    nodeCache.set(row, byDepth);
  }
  const previous = byDepth.get(depth);
  if (
    previous &&
    previous.children.length === children.length &&
    previous.children.every((child, index) => child === children[index])
  ) {
    return previous;
  }
  const node: SessionNode = Object.freeze({
    row,
    depth,
    children: Object.freeze([...children]),
    exempt: !sessionIsIdleLimited(row) || children.some((child) => child.exempt),
  });
  byDepth.set(depth, node);
  return node;
}

/**
 * Builds one workspace's session forest.
 *
 * - Only same-host parents in the same visible workspace set can own a child.
 *   A cross-host parent never owns a node here (the child stays top-level in
 *   its own workspace and `sessionOriginHostId` reports where it came from).
 * - Parent cycles are broken once, deterministically, at the earliest node in
 *   sorted order inside the cycle. Every visible row becomes exactly one node.
 * - Children reuse cached node objects when their row and subtree are
 *   unchanged, so a single status update only invalidates its own path.
 */
export function buildSessionTree(rows: readonly SessionRowSnapshot[]): SessionTree {
  const sorted = [...rows].sort(compareSessionRows);
  // Same host-qualified parent/child index the archive prediction consumes.
  const relations = indexSessionRelations(sorted);
  const orderIndex = new Map<string, number>();
  sorted.forEach((row, index) => orderIndex.set(sessionKey(row.hostId, row.id), index));

  const effectiveParent = new Map<string, string | null>();
  for (const row of sorted) effectiveParent.set(sessionKey(row.hostId, row.id), null);
  // Only same-host parents present in this visible row set and living in the
  // same workspace own a child. Cross-host or foreign-workspace relations stay
  // top-level even though the shared relation index already grouped them by
  // the parent's address.
  for (const [parentKey, children] of relations.childrenByParent) {
    const parent = relations.rowsByKey.get(parentKey);
    if (!parent) continue;
    for (const child of children) {
      if (child.hostId !== parent.hostId) continue;
      if (child.workspace.key !== parent.workspace.key) continue;
      effectiveParent.set(sessionKey(child.hostId, child.id), parentKey);
    }
  }

  // Cycle detection with an explicit visiting/done state. When a back edge
  // reaches a node on the current path, the earliest cycle member in sorted
  // order loses its parent pointer, turning the cycle into a rooted tree.
  const state = new Map<string, 1 | 2>();
  for (const row of sorted) {
    const start = sessionKey(row.hostId, row.id);
    if (state.has(start)) continue;
    const path: string[] = [];
    const positionInPath = new Map<string, number>();
    let current: string | null = start;
    while (current !== null && !state.has(current)) {
      state.set(current, 1);
      positionInPath.set(current, path.length);
      path.push(current);
      current = effectiveParent.get(current) ?? null;
    }
    if (current !== null && state.get(current) === 1) {
      const cycleStart = positionInPath.get(current);
      if (cycleStart !== undefined) {
        const cycle = path.slice(cycleStart);
        let breakAt = cycle[0]!;
        for (const member of cycle) {
          if ((orderIndex.get(member) ?? 0) < (orderIndex.get(breakAt) ?? 0)) breakAt = member;
        }
        effectiveParent.set(breakAt, null);
      }
    }
    for (const visited of path) state.set(visited, 2);
  }

  const roots = sorted.filter((row) => effectiveParent.get(sessionKey(row.hostId, row.id)) === null);

  // Iterative post-order build: a deep, acyclic parent chain must not overflow
  // the JavaScript call stack. Children still finish before their parent, so
  // reusableNode sees the same (row, capped depth, child refs) inputs as before.
  type BuildFrame = {
    readonly row: SessionRowSnapshot;
    readonly depth: number;
    readonly childRows: readonly SessionRowSnapshot[];
    nextChild: number;
    readonly childNodes: SessionNode[];
  };
  const rootNodes: SessionNode[] = [];
  const stack: BuildFrame[] = [];
  const pushFrame = (row: SessionRowSnapshot, depth: number): void => {
    const rowKey = sessionKey(row.hostId, row.id);
    // The shared raw index is filtered through the post-cycle effective parent;
    // no second parent/id lookup table is constructed here.
    const childRows = (relations.childrenByParent.get(rowKey) ?? []).filter(
      (child) => effectiveParent.get(sessionKey(child.hostId, child.id)) === rowKey,
    );
    stack.push({
      row,
      depth,
      childRows,
      nextChild: 0,
      childNodes: [],
    });
  };
  for (const root of roots) {
    pushFrame(root, 0);
    while (stack.length > 0) {
      const frame = stack[stack.length - 1]!;
      if (frame.nextChild < frame.childRows.length) {
        const child = frame.childRows[frame.nextChild++]!;
        pushFrame(child, Math.min(frame.depth + 1, MAX_SESSION_INDENT_DEPTH));
        continue;
      }
      stack.pop();
      const node = reusableNode(frame.row, frame.depth, frame.childNodes);
      const parentFrame = stack[stack.length - 1];
      if (parentFrame) parentFrame.childNodes.push(node);
      else rootNodes.push(node);
    }
  }
  return {
    roots: Object.freeze(rootNodes),
    summary: summarizeSessions(sorted),
  };
}

export interface VisibleRootAllocation {
  readonly roots: readonly SessionNode[];
  /** Number of idle top-level rows hidden behind "显示更多". */
  readonly hiddenCount: number;
}

/**
 * Applies the recent-five budget to top-level rows only. Exempt roots (self or
 * any descendant needs attention / error / running / initializing) are always
 * kept (including active background `waiting`, which is still live work).
 * Plain idle/closed rows AND quiet new-result rows share the five slots, so
 * finished-unread notifications cannot flood the default list; descendants
 * never consume budget slots of their own.
 */
export function allocateVisibleRoots(tree: SessionTree, showAll: boolean): VisibleRootAllocation {
  if (showAll) return { roots: tree.roots, hiddenCount: 0 };
  const visible: SessionNode[] = [];
  let idleShown = 0;
  let hiddenCount = 0;
  for (const root of tree.roots) {
    if (root.exempt) {
      visible.push(root);
      continue;
    }
    if (idleShown < SESSION_IDLE_LIMIT) {
      visible.push(root);
      idleShown += 1;
    } else {
      hiddenCount += 1;
    }
  }
  return { roots: Object.freeze(visible), hiddenCount };
}

/**
 * Cross-host origin of a child session, or null when it has no cross-host
 * parent. Same-host parents are either nested (same workspace) or simply
 * promoted without an origin badge.
 */
export function sessionOriginHostId(session: Pick<SessionRowSnapshot, "hostId" | "parentAgent">): string | null {
  const parent = session.parentAgent;
  if (!parent) return null;
  return parent.hostId !== session.hostId ? parent.hostId : null;
}

/** Whether a session's display title contains every search term. */
export function sessionMatchesTitle(
  session: Pick<SessionRowSnapshot, "title">,
  terms: readonly string[],
): boolean {
  if (terms.length === 0) return true;
  const title = sessionDisplayTitle(session).toLocaleLowerCase();
  return terms.every((term) => {
    const needle = term.toLocaleLowerCase();
    return needle.length === 0 || title.includes(needle);
  });
}

export interface SessionIndexOptions {
  readonly showBackgroundSessions: boolean;
  /** Normalized lower-case search terms (empty when not searching). */
  readonly searchTerms?: readonly string[];
}

export interface WorkspaceSessionsView {
  readonly workspaceKey: string;
  readonly optionsKey: string;
  /** Sessions visible after the background-session preference (row order). */
  readonly visibleRows: readonly SessionRowSnapshot[];
  /** Visible rows whose display title matches every search term. */
  readonly titleMatches: readonly SessionRowSnapshot[];
  /** True only while searching and at least one visible title matches. */
  readonly titleHit: boolean;
  readonly allTree: SessionTree;
  readonly matchedTree: SessionTree;
  readonly summaryAll: SessionSummary;
  readonly summaryMatched: SessionSummary;
}

export interface SessionIndexCache {
  readonly optionsKey: string;
  readonly views: ReadonlyMap<string, WorkspaceSessionsView>;
}

export interface SessionIndexResult {
  readonly views: ReadonlyMap<string, WorkspaceSessionsView>;
  readonly cache: SessionIndexCache;
}

function sameRows(left: readonly SessionRowSnapshot[], right: readonly SessionRowSnapshot[]): boolean {
  return left.length === right.length && left.every((row, index) => row === right[index]);
}

/**
 * Groups visible sessions by workspace and reuses each workspace's whole view
 * when its visible row objects and options did not change. One changed session
 * therefore replaces exactly one workspace view; every other view keeps its
 * identity and its memoized rows stay untouched.
 */
export function buildSessionIndex(
  rows: readonly SessionRowSnapshot[],
  options: SessionIndexOptions,
  previous: SessionIndexCache | null = null,
): SessionIndexResult {
  const terms = (options.searchTerms ?? []).filter((term) => term.length > 0);
  const optionsKey = `${options.showBackgroundSessions ? "1" : "0"}\u0000${terms.join("\u0000")}`;
  const previousViews = previous && previous.optionsKey === optionsKey ? previous.views : null;

  // R160: one global rollup over every host's complete session snapshot before
  // any per-workspace grouping. Hidden background rows, other workspaces and
  // other hosts therefore all contribute to an ancestor's waiting state.
  const rolledRows = rollupSessionStatuses(rows).rows;
  const grouped = new Map<string, SessionRowSnapshot[]>();
  for (const row of rolledRows) {
    if (row.background && !options.showBackgroundSessions) continue;
    const key = row.workspace.key;
    const bucket = grouped.get(key);
    if (bucket) bucket.push(row);
    else grouped.set(key, [row]);
  }

  const views = new Map<string, WorkspaceSessionsView>();
  for (const [workspaceKey, visibleRows] of grouped) {
    const reusable = previousViews?.get(workspaceKey);
    if (reusable && reusable.optionsKey === optionsKey && sameRows(reusable.visibleRows, visibleRows)) {
      views.set(workspaceKey, reusable);
      continue;
    }
    const searching = terms.length > 0;
    const titleMatches = searching
      ? visibleRows.filter((row) => sessionMatchesTitle(row, terms))
      : visibleRows;
    const allTree = buildSessionTree(visibleRows);
    const matchedTree =
      searching && !sameRows(titleMatches, visibleRows) ? buildSessionTree(titleMatches) : allTree;
    views.set(
      workspaceKey,
      Object.freeze({
        workspaceKey,
        optionsKey,
        visibleRows: Object.freeze(visibleRows),
        titleMatches: Object.freeze(titleMatches),
        titleHit: searching && titleMatches.length > 0,
        allTree,
        matchedTree,
        summaryAll: allTree.summary,
        summaryMatched: matchedTree.summary,
      }),
    );
  }
  return { views, cache: { optionsKey, views } };
}

export interface SessionArchiveImpact {
  /** Same-host same-workspace children (recursively) the daemon archives together with the parent. */
  readonly children: number;
  /** How many of those `children` have a running turn right now. */
  readonly running: number;
}

/**
 * Predicts the daemon's parent archive cascade from the complete session
 * snapshot. 0.22.3 `AgentManager.cascadeArchiveChildren` scans only this
 * host's active registry by direct `parent-agent-id`, recursively archives a
 * child only when it is in the same workspace and has no open-agent-tab label,
 * and otherwise detaches only that direct child without archiving it. This
 * confirmation only needs the rows archived together (`children`) and how many
 * of them are `running`; the removed cross-host/detached disclosures no longer
 * consume any counts. Cross-host rows live in another host's registry and are
 * not reached. `rows` must be the unfiltered
 * snapshot (background and hidden rows included), not a workspace's visible
 * rows. Rows and parent addresses use the same host-qualified `sessionKey` and
 * shared `indexSessionRelations` as the display forest, so equal bare ids on
 * different hosts never share a bucket or visited entry. Both traversals use
 * explicit stacks, so minified chains cannot overflow the call stack;
 * `visited` also makes parent cycles terminate.
 */
export function computeSessionArchiveImpact(
  rows: readonly SessionRowSnapshot[],
  parent: Pick<SessionRowSnapshot, "hostId" | "id" | "workspaceId">,
): SessionArchiveImpact {
  // The same host-qualified relation index used by buildSessionTree. Every
  // lookup and visited entry below is a full session key, never a bare id.
  const { childrenByParent } = indexSessionRelations(rows);
  const visited = new Set<string>([sessionKey(parent.hostId, parent.id)]);
  const impact = { children: 0, running: 0 };
  type ImpactFrame = { readonly parentKey: string; readonly parentHostId: string; readonly parentWorkspaceId: string };
  const pending: ImpactFrame[] = [{
    parentKey: sessionKey(parent.hostId, parent.id),
    parentHostId: parent.hostId,
    parentWorkspaceId: parent.workspaceId,
  }];
  while (pending.length > 0) {
    const frame = pending.pop()!;
    for (const child of childrenByParent.get(frame.parentKey) ?? []) {
      const childKey = sessionKey(child.hostId, child.id);
      if (visited.has(childKey)) continue;
      // The host's registry is per daemon: a child on another host is neither
      // archived nor counted here. A different workspace/open tab is detached
      // by the host, not archived, so it is not part of the compact copy.
      if (child.hostId !== frame.parentHostId) continue;
      if (child.workspaceId !== frame.parentWorkspaceId || child.openAgentTab) continue;
      visited.add(childKey);
      impact.children += 1;
      if (child.status === "running") impact.running += 1;
      pending.push({ parentKey: childKey, parentHostId: child.hostId, parentWorkspaceId: child.workspaceId });
    }
  }
  return impact;
}

/**
 * One optional consequence line for a session archive confirmation. Running
 * children are counted from the cascade impact; when the target itself is
 * running it is included in the displayed total. No children + not running
 * needs no explanation.
 */
export function sessionArchiveSummary(
  session: Pick<SessionRowSnapshot, "status">,
  impact: Pick<SessionArchiveImpact, "children" | "running">,
): string | null {
  const selfRunning = session.status === "running";
  if (impact.children > 0) {
    if (selfRunning) return `连同 ${impact.children} 个子会话，共 ${impact.running + 1} 个运行中将中断`;
    if (impact.running > 0) return `连同 ${impact.children} 个子会话，${impact.running} 个运行中将中断`;
    return `连同 ${impact.children} 个子会话`;
  }
  return selfRunning ? "正在运行，将中断" : null;
}

export interface SessionArchiveFailure {
  readonly outcomeUnknown: boolean;
  readonly reason: string;
}

const MAX_CAUSE_DEPTH = 4;
const KNOWN_PRE_SEND_FAILURE = /unknown paseo host|paseo host is disconnected|plugin has stopped|no online host|not online/i;
const UNKNOWN_ARCHIVE_OUTCOME =
  /timed?\s*out|timeout|etimedout|daemon_connection_lost|transport\s+not\s+connected|connection\s+(lost|closed|reset|refused)|connection.*(disconnected|lost|closed)|socket\s+(closed|hang\s*up|error|not connected|end)|econnreset|econnaborted|epipe|broken pipe|no response|response.*(lost|never arrived)|stream.*closed/i;

/**
 * Classifies an `archive()` rejection without ever deciding to resend:
 * - definite pre-send failures (offline host, unknown host, stopped plugin)
 *   are known failures: show the reason, the user may retry manually;
 * - transport loss or timeout after the request may have reached the host is
 *   an unknown outcome: show the fixed guidance and never resend automatically.
 */
export function classifySessionArchiveError(error: unknown): SessionArchiveFailure {
  const messages: string[] = [];
  const visited = new Set<unknown>();
  let hasLostCode = false;
  if (typeof error === "string") {
    messages.push(error);
  } else {
    let current: unknown = error;
    for (let depth = 0; depth <= MAX_CAUSE_DEPTH; depth += 1) {
      if (!isRecord(current) || visited.has(current)) break;
      visited.add(current);
      if (current.code === "DAEMON_CONNECTION_LOST") hasLostCode = true;
      if (typeof current.message === "string" && current.message) messages.push(current.message);
      if (typeof current.userMessage === "string" && current.userMessage && current.userMessage !== current.message) {
        messages.push(current.userMessage);
      }
      current = current.cause;
    }
  }
  if (messages.length === 0) messages.push(String(error));
  const combined = messages.join("\n");
  if (KNOWN_PRE_SEND_FAILURE.test(combined)) {
    return { outcomeUnknown: false, reason: messages[0]! };
  }
  if (hasLostCode || UNKNOWN_ARCHIVE_OUTCOME.test(combined)) {
    return { outcomeUnknown: true, reason: messages[0]! };
  }
  return { outcomeUnknown: false, reason: messages[0]! };
}
