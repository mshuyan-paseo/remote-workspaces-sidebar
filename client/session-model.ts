/**
 * R47 (dispatch 153) — pure model for sessions listed under each workspace.
 *
 * `useAgents({ groupBy })` is the light row/title projection, and its public
 * `Group.title` channel carries a compact JSON selection of the immutable
 * `PluginAgentSnapshot` (refs only on the group). R160 addendum 4 joins that
 * projection with the official complete-snapshot directory in
 * `official-agent-state.ts`; status is only `deriveAgentStateBucket`'s result.
 * R72: child/sub-session rows are tagged at encode time with the same triple
 * signal as paseo-island-reporter and unconditionally dropped at the source of
 * `buildSessionIndex`; only top-level workspace sessions are listed or counted.
 *
 * No DOM, React Native or Paseo runtime import: this module is safe in the
 * client bundle, React Native and plain `node --test`.
 */
import type { PluginAgentSnapshot } from "@getpaseo/plugin";
import type { AgentRef, WorkspaceRef } from "@getpaseo/plugin/client";
import {
  agentStateKey,
  deriveOfficialAgentBucket,
  deriveUnifiedAgentState,
  deriveUnifiedLightState,
  deriveReducedSessionBucket,
  isCompleteSnapshotAuthoritative,
  pendingUserChoicesStatusFromSummary,
  resolveSessionParentAddress,
  summarizePendingUserChoices,
  type OfficialAgentSnapshot,
  type OfficialAgentStateBucket,
  type PendingUserChoicesSummary,
  type SessionParentAddress,
} from "./official-agent-state.ts";
import {
  PARENT_AGENT_LABEL,
  UNIFIED_SESSION_STATE_LABELS,
  aggregateUnifiedSessionState,
  deriveUnifiedSessionState,
  isActiveUnifiedSessionState,
  isChildSessionSignals,
  unifiedSessionStatePriority,
  type UnifiedSessionState,
} from "../shared/session-state-machine.ts";
import {
  canUseLegacyWorkbenchFallback,
  hasOwnWorkbenchQaMetadataKey,
  hasWorkbenchReview,
  isWorkbenchSourceMetadataSafe,
  parseWorkbenchReviewSummary,
  summarizeWorkbenchReview,
  workbenchReviewStatusFromSummary,
  type WorkbenchReviewSummary,
} from "./session-workbench-qa.ts";
import {
  evaluateGoalActivity,
  extractGoalActivity,
  parseGoalActivityFacts,
  readActiveUnstalledGoal,
  type GoalActivityFacts,
} from "./session-workbench-goal.ts";
export {
  SESSION_WORKBENCH_CHOICES_METADATA_KEY,
  earliestPendingUserChoicesExpiresAt,
  hasPendingUserChoices,
  pendingUserChoicesStatus,
  pendingUserChoicesStatusFromSummary,
  summarizePendingUserChoices,
} from "./official-agent-state.ts";
export {
  GOAL_CONFIRMATION_WINDOW_MS,
  GOAL_RETRY_PLAN_STALE_GRACE_MS,
  SESSION_WORKBENCH_GOAL_METADATA_KEY,
  evaluateGoalActivity,
  extractGoalActivity,
  parseGoalActivityFacts,
  readActiveUnstalledGoal,
  type ActiveUnstalledGoal,
  type GoalActivityFacts,
} from "./session-workbench-goal.ts";
export {
  EMPTY_WORKBENCH_REVIEW_STATUS,
  MAX_WORKBENCH_REVIEW_ITEMS,
  SESSION_WORKBENCH_QA_ANSWERS_METADATA_KEY,
  SESSION_WORKBENCH_QA_METADATA_KEY,
  earliestWorkbenchReviewExpiresAt,
  earliestWorkbenchReviewExpiresFromSummary,
  evaluateWorkbenchReviewItems,
  hasWorkbenchReview,
  parseWorkbenchReviewSummary,
  summarizeWorkbenchReview,
  workbenchReviewStatus,
  workbenchReviewStatusFromSummary,
  type WorkbenchReviewItem,
  type WorkbenchReviewSource,
  type WorkbenchReviewStatus,
  type WorkbenchReviewSummary,
} from "./session-workbench-qa.ts";

export const UNTITLED_SESSION_LABEL = "未命名会话";
/** R160 addendum 2: "显示更多" exists only for completed-unread rows beyond five. */
export const SESSION_UNREAD_LIMIT = 5;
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
  /**
   * R72: true when the source snapshot was identified as a child/sub-session
   * (parent pointer, non-empty parentAgentId, or an own `paseo.parent-agent-id`
   * / `paseo.parent-server-id` label). Never listed or counted; still visible
   * to the parent archive cascade through the unfiltered snapshot.
   */
  readonly isChild?: boolean;
  /**
   * R201: concrete parent session reference resolved at light-wire encode time
   * from own labels (paseo.parent-agent-id / paseo.parent-server-id) or the
   * public parentAgentId / parentAgent.id fields. `parentAgentId` is the parent
   * session id, `parentServerId` the parent host id (own host when no
   * parent-server label exists). Absent on legacy wires / non-child rows.
   */
  readonly parentAgentId?: string | null;
  readonly parentServerId?: string | null;
  /** R201: archived timestamp projected from the light snapshot when present; non-empty means archived. */
  readonly archivedAt?: string | null;
  /** Host label `paseo.open-agent-tab.* === "true"`: archiving the parent detaches instead of cascading. */
  readonly openAgentTab: boolean;
  readonly id: string;
  readonly workspaceId: string;
  readonly status: SessionStatus;
  readonly backgroundWork: { readonly count: number };
  readonly background: boolean;
  readonly title: string | null;
  readonly lastActivityAt: string;
  /** Public light snapshot updatedAt; compared against the last complete snapshot only while the host connection is invalid. */
  readonly updatedAt?: string;
  readonly requiresAttention: boolean;
  readonly attentionReason: SessionAttentionReason | null;
  /**
   * RWS-01: compact read-only pending-user-choices summary derived at encode
   * time from the real light `PluginAgentSnapshot.metadata
   * ["session-workbench-choices"]`. Absent/null when no card can be pending.
   * Evaluated at read time with the same predicate as the complete snapshot.
   */
  readonly pendingChoices?: PendingUserChoicesSummary | null;
  /**
   * R147: compact display-only Workbench review summary projected from the
   * light snapshot. Contains only `source` plus `{unreadAssistant,
   * awaitingExpiresAt}` items — never topicId/title/body/card payload. A
   * present `{source:"qa-v1", items:[]}` is the authoritative no-todo.
   * Malformed wire summaries are ignored fail-closed while the row stays usable.
   */
  readonly workbenchReview?: WorkbenchReviewSummary;
  /**
   * R147-03 r2 sentinel: the light wire declared its own `workbenchReview` key
   * but the value was malformed (including explicit null). Downstream must fail
   * closed — never promote, never arm an expiry timer, never fall back to
   * pendingChoices. Absent entirely for valid summaries and older wires.
   */
  readonly workbenchReviewStatus?: "invalid";
  /**
   * R140 R5: compact display-only facts from the light snapshot's
   * `metadata["session-workbench-goal"]` (never raw goal text). Absent when no
   * potentially active goal exists; re-evaluated at `nowMs` on every decorate.
   */
  readonly goalActivity?: GoalActivityFacts;
  /**
   * R160 addendum 4: the official `WorkspaceStateBucket` for this row, attached
   * by `decorateSessionStates` from `deriveAgentStateBucket` (complete snapshot
   * when known, otherwise reduced fields). Every consumer goes through
   * `sessionStateBucket`.
   */
  readonly stateBucket?: SessionStatusKind;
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
  readonly isChild: boolean;
  readonly parentAgentId: string | null;
  readonly parentServerId: string | null;
  readonly archivedAt: string | null;
  readonly openAgentTab: boolean;
  readonly id: string;
  readonly workspaceId: string;
  readonly status: string;
  readonly backgroundWork: number;
  readonly background: boolean;
  readonly title: string | null;
  readonly lastActivityAt: string;
  readonly updatedAt: string;
  readonly requiresAttention: boolean;
  readonly attentionReason: string | null;
  readonly pendingChoices?: PendingUserChoicesSummary | null;
  readonly workbenchReview?: WorkbenchReviewSummary;
  readonly goalActivity?: GoalActivityFacts | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * R201 rework M3: optional wire fields accept only `undefined` (legacy key
 * absent), `null` (encoder default) or a non-blank string. Empty/whitespace
 * strings are rejected at the wire boundary just like non-string values.
 */
function isOptionalNonBlankWireString(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === "string" && value.trim().length > 0);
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
 * R72 structural child/sub-session tagging for display exclusion. R165 routes the
 * whole fleet through the ONE shared `isChildSessionSignals(...)` authority:
 * parent ref / non-blank parentAgentId / own `paseo.parent-agent-id` or
 * `paseo.parent-server-id` label. `background: false` deliberately keeps R72's
 * display tag structural — background helpers stay listable when the user opts
 * in, while the state machine still treats `background === true` as child-like.
 */
function snapshotIsChild(agent: PluginAgentSnapshot): boolean {
  return isChildSessionSignals({
    parentAgentId: agent.parentAgentId,
    parentAgent: agent.parentAgent,
    parent: (agent as unknown as { readonly parent?: unknown }).parent,
    labels: agent.labels,
    background: false,
  });
}

/**
 * R201 rework M3/S1: strict tri-state archive signal.
 *   undefined | null                -> unarchived
 *   non-blank string                -> archived (irreversible terminal)
 *   blank string / any other value  -> invalid, fail-closed as not active
 */
type ArchivedSignal = "unarchived" | "archived" | "invalid";

function archivedSignalOf(value: unknown): ArchivedSignal {
  if (value === undefined || value === null) return "unarchived";
  if (typeof value === "string") return value.trim().length > 0 ? "archived" : "invalid";
  return "invalid";
}

function isArchivedOrInvalid(value: unknown): boolean {
  return archivedSignalOf(value) !== "unarchived";
}

/**
 * M3: a malformed light `archivedAt` must never be silently encoded as `null`
 * (which would mean "unarchived"). Valid strings pass through (blank strings
 * are rejected fail-closed by the strict decoder); every other non-null
 * malformed value becomes a canonical non-null blank marker that the strict
 * decoder rejects as a whole row. `undefined`/`null` keep the default null.
 */
const INVALID_ARCHIVED_WIRE_MARKER = " ";

function snapshotArchivedAt(agent: PluginAgentSnapshot): string | null {
  try {
    const raw = (agent as unknown as { readonly archivedAt?: unknown }).archivedAt;
    if (raw === undefined || raw === null) return null;
    if (typeof raw === "string") return raw;
    return INVALID_ARCHIVED_WIRE_MARKER;
  } catch {
    return INVALID_ARCHIVED_WIRE_MARKER;
  }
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
    // RWS-01: real 0.22.4 light snapshots carry plugin metadata; project only
    // the read-only pending-choice summary (no raw metadata/card payload).
    // R147: a present `session-workbench-qa` own key (even explicit null or a
    // corrupt document) suppresses the legacy choices summary completely.
    const qaOwnKeyPresent = hasOwnWorkbenchQaMetadataKey(agent);
    // R147-01/02 r2: only descriptor-clean plain snapshots may take the legacy
    // R140 choices path; corrupt/accessor metadata never leaks a legacy wire.
    const pendingChoices = !qaOwnKeyPresent && canUseLegacyWorkbenchFallback(agent) ? summarizePendingUserChoices(agent) : null;
    const workbenchReview = summarizeWorkbenchReview(agent);
    // R140 R5: only compact goal activity facts cross the wire; raw goal text
    // and unrelated metadata never do.
    // R147-01 r2: read the root metadata descriptor without ever invoking a getter.
    const metadataDescriptor = Object.getOwnPropertyDescriptor(agent, "metadata");
    const safeMetadata = metadataDescriptor && "value" in metadataDescriptor && metadataDescriptor.get === undefined && metadataDescriptor.set === undefined && metadataDescriptor.enumerable === true && isWorkbenchSourceMetadataSafe(agent)
      ? metadataDescriptor.value
      : undefined;
    const goalActivity = extractGoalActivity(safeMetadata as PluginAgentSnapshot["metadata"]);
    // R201: the light projection carries the concrete parent reference (dsh
    // workers only expose labels), so wire/light and complete paths agree.
    const parentAddress = resolveSessionParentAddress(agent);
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
      isChild: snapshotIsChild(agent),
      parentAgentId: parentAddress?.parentAgentId ?? null,
      parentServerId: parentAddress?.parentServerId ?? null,
      archivedAt: snapshotArchivedAt(agent),
      openAgentTab: hasOpenAgentTabLabel(agent.labels),
      id: agent.id,
      workspaceId: agent.workspaceId,
      status: agent.status,
      backgroundWork: Math.max(0, Number(agent.backgroundWork?.count ?? 0) || 0),
      background: Boolean(agent.background),
      title: typeof agent.title === "string" ? agent.title : null,
      lastActivityAt: typeof agent.lastActivityAt === "string" ? agent.lastActivityAt : "",
      updatedAt: typeof agent.updatedAt === "string" ? agent.updatedAt : "",
      requiresAttention: Boolean(agent.requiresAttention),
      attentionReason: agent.attentionReason ?? null,
      ...(pendingChoices ? { pendingChoices } : {}),
      ...(workbenchReview ? { workbenchReview } : {}),
      ...(goalActivity ? { goalActivity } : {}),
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
    (parsed.isChild !== undefined && typeof parsed.isChild !== "boolean") ||
    !isOptionalNonBlankWireString(parsed.parentAgentId) ||
    !isOptionalNonBlankWireString(parsed.parentServerId) ||
    !isOptionalNonBlankWireString(parsed.archivedAt) ||
    (parsed.title !== null && typeof parsed.title !== "string") ||
    typeof parsed.lastActivityAt !== "string" ||
    typeof parsed.requiresAttention !== "boolean" ||
    (parsed.attentionReason !== null && typeof parsed.attentionReason !== "string")
  ) {
    return null;
  }
  let pendingChoices: PendingUserChoicesSummary | undefined;
  if (parsed.pendingChoices !== undefined && parsed.pendingChoices !== null) {
    const rawPending = parsed.pendingChoices;
    if (
      isRecord(rawPending) &&
      Array.isArray(rawPending.expiresAt) &&
      rawPending.expiresAt.every((value) => typeof value === "number" && Number.isFinite(value))
    ) {
      pendingChoices = Object.freeze({ expiresAt: Object.freeze([...rawPending.expiresAt as number[]]) });
    }
    // Malformed summaries fail closed to "no pending summary"; the row itself stays usable.
  }
  let workbenchReview: WorkbenchReviewSummary | undefined;
  let workbenchReviewStatus: "invalid" | undefined;
  if (Object.prototype.hasOwnProperty.call(parsed, "workbenchReview")) {
    const parsedReview = parseWorkbenchReviewSummary(parsed.workbenchReview);
    if (parsedReview) workbenchReview = parsedReview;
    else workbenchReviewStatus = "invalid";
    // R147-03 r2: a present-but-malformed summary keeps an explicit sentinel.
    // The row stays usable with its official bucket but never promotes or falls
    // back to legacy pendingChoices. Only a completely absent key stays legacy.
  }
  let goalActivity: GoalActivityFacts | undefined;
  if (parsed.goalActivity !== undefined && parsed.goalActivity !== null) {
    const parsedGoal = parseGoalActivityFacts(parsed.goalActivity);
    if (parsedGoal) goalActivity = parsedGoal;
    // Malformed/forged goal projections fail closed; the row keeps its official bucket.
  }
  // R201: concrete parent reference. New wires carry the canonical fields;
  // legacy wires fall back to the public parentAgent ref when present.
  const wireParentAgentId = typeof parsed.parentAgentId === "string" && parsed.parentAgentId.trim().length > 0
    ? parsed.parentAgentId.trim()
    : null;
  const decodedParentAgentId = wireParentAgentId ?? (parentAgent ? parentAgent.id : null);
  const wireParentServerId = typeof parsed.parentServerId === "string" && parsed.parentServerId.trim().length > 0
    ? parsed.parentServerId.trim()
    : null;
  const decodedParentServerId = decodedParentAgentId === null
    ? null
    : wireParentServerId ?? (parentAgent && typeof parentAgent.hostId === "string" && parentAgent.hostId.trim().length > 0
        ? parentAgent.hostId.trim()
        : parsed.hostId);
  const decodedArchivedAt = typeof parsed.archivedAt === "string" ? parsed.archivedAt : null;
  return {
    ref: { kind: "agent", key: ref.key, hostId: ref.hostId, id: ref.id },
    hostId: parsed.hostId,
    workspace: { kind: "workspace", key: workspace.key, hostId: workspace.hostId, id: workspace.id },
    parentAgent: parentAgent
      ? { kind: "agent", key: parentAgent.key, hostId: parentAgent.hostId, id: parentAgent.id }
      : null,
    // R72 backward tolerance: a v1 wire written before isChild existed falls
    // back to its parent pointer. A parent pointer always wins over a stale
    // explicit false so contradictory legacy rows can never be promoted.
    isChild: parsed.isChild === true || parentAgent !== null,
    ...(decodedParentAgentId !== null && decodedParentServerId !== null
      ? { parentAgentId: decodedParentAgentId, parentServerId: decodedParentServerId }
      : {}),
    ...(decodedArchivedAt !== null ? { archivedAt: decodedArchivedAt } : {}),
    openAgentTab: parsed.openAgentTab,
    id: parsed.id,
    workspaceId: parsed.workspaceId,
    status: parsed.status as SessionStatus,
    backgroundWork: { count: Math.max(0, parsed.backgroundWork) },
    background: parsed.background,
    title: parsed.title,
    lastActivityAt: parsed.lastActivityAt,
    updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : undefined,
    requiresAttention: parsed.requiresAttention,
    attentionReason: parsed.attentionReason as SessionAttentionReason | null,
    ...(pendingChoices ? { pendingChoices } : {}),
    ...(workbenchReview ? { workbenchReview } : {}),
    ...(workbenchReviewStatus ? { workbenchReviewStatus } : {}),
    ...(goalActivity ? { goalActivity } : {}),
  };
}

/**
 * R72 pure display-exclusion predicate: `Boolean(row.isChild || row.parentAgent)`.
 * The encoded label/parentAgentId-derived flag and the parent pointer are both
 * authoritative. `buildSessionIndex` skips every row for which this is true,
 * regardless of `showBackgroundSessions`; nothing downstream can list or count it.
 */
export function isChildSession(row: Pick<SessionRowSnapshot, "isChild" | "parentAgent">): boolean {
  return Boolean(row.isChild || row.parentAgent);
}

/* ---------------------------------------------------------------------------------------------
 * R201 — active-child roll-up: idle parents waiting on any still-active descendant.
 *
 * One pure computation shared by both snapshot paths:
 *   - light rows are authoritative when the complete directory is absent, stale
 *     (offline host with a newer light row) or not authoritative for that host;
 *   - complete snapshots are authoritative while the host connection is live
 *     and after the light row is not newer than the complete updatedAt, using
 *     the exact same `isCompleteSnapshotAuthoritative` rule as decoration.
 * A child's lineage is taken from the authoritative source first and may fall
 * back to the other path (parent links are immutable), so a complete payload
 * without optional lineage fields never flashes the parent back to done.
 * ------------------------------------------------------------------------------------------- */

function rowStateSignals(row: SessionRowSnapshot) {
  return {
    ...(typeof row.parentAgentId === "string" && row.parentAgentId.trim().length > 0
      ? { parentAgentId: row.parentAgentId }
      : {}),
    parentAgent: row.parentAgent,
    background: row.background === true,
    ...(row.isChild === true
      ? { labels: { [PARENT_AGENT_LABEL]: row.parentAgentId ?? "rws-encoded-child" } }
      : {}),
  };
}

function rowParentAddress(row: SessionRowSnapshot): SessionParentAddress | null {
  const parentAgentId =
    typeof row.parentAgentId === "string" && row.parentAgentId.trim().length > 0
      ? row.parentAgentId.trim()
      : typeof row.parentAgent?.id === "string" && row.parentAgent.id.trim().length > 0
        ? row.parentAgent.id.trim()
        : null;
  if (parentAgentId === null) return null;
  const labeledHost =
    typeof row.parentServerId === "string" && row.parentServerId.trim().length > 0
      ? row.parentServerId.trim()
      : null;
  const refHost =
    typeof row.parentAgent?.hostId === "string" && row.parentAgent.hostId.trim().length > 0
      ? row.parentAgent.hostId.trim()
      : null;
  const parentServerId = labeledHost ?? refHost ?? row.hostId;
  if (!parentServerId) return null;
  return { parentAgentId, parentServerId };
}

function completeParentAddress(complete: OfficialAgentSnapshot, hostId: string): SessionParentAddress | null {
  return resolveSessionParentAddress({
    hostId,
    labels: complete.labels,
    parentAgentId: complete.parentAgentId,
    parentAgent: complete.parentAgent,
    parent: complete.parent,
  });
}

function completeGoalRunning(
  complete: OfficialAgentSnapshot,
  baseOfficial: OfficialAgentStateBucket,
  nowMs: number,
): boolean {
  if ((baseOfficial === "attention" || baseOfficial === "done") && complete.status === "idle") {
    const activeGoal = readActiveUnstalledGoal(complete, nowMs);
    if (activeGoal && (baseOfficial === "attention" || activeGoal.loopState !== null)) return true;
  }
  return false;
}

function lightGoalRunning(
  row: SessionRowSnapshot,
  baseOfficial: OfficialAgentStateBucket,
  nowMs: number,
): boolean {
  if ((baseOfficial === "attention" || baseOfficial === "done") && row.status === "idle") {
    const activeGoal = row.goalActivity ? evaluateGoalActivity(row.goalActivity, nowMs) : null;
    if (activeGoal && (baseOfficial === "attention" || activeGoal.loopState !== null)) return true;
  }
  return false;
}

/**
 * M2: raw/authoritative pending confirmation signal on a light row, exactly
 * mirroring decoration's pending rule (QA v1 summary when present, explicit
 * invalid sentinel fails closed, otherwise legacy pending choices). This is
 * kept separate from the child's own unified state because R165 forces child
 * QA confirmation inert in the shared six-state machine.
 */
function hasLightPendingConfirmation(row: SessionRowSnapshot, nowMs: number): boolean {
  if (row.workbenchReviewStatus === "invalid") return false;
  if (row.workbenchReview !== undefined) {
    return workbenchReviewStatusFromSummary(row.workbenchReview, nowMs).actionable;
  }
  return pendingUserChoicesStatusFromSummary(row.pendingChoices, nowMs).pending;
}

/**
 * R201 rework M3/S1: archive is an irreversible terminal signal. Either side
 * (authoritative complete snapshot or trusted light row) showing a non-blank
 * archivedAt — or a malformed/blank archive value, fail-closed — makes the
 * child ineligible; it may never be resurrected by a newer light timestamp.
 */
function hasArchiveSignalOnEitherSide(row: SessionRowSnapshot | undefined, complete: OfficialAgentSnapshot | undefined): boolean {
  return Boolean(
    (row !== undefined && isArchivedOrInvalid(row.archivedAt)) ||
    (complete !== undefined && isArchivedOrInvalid(complete.archivedAt)),
  );
}

/**
 * R201 rework M1/M2 + R2-M1 active-child axiom: after excluding archived /
 * closed / error children, a child is active when its official lifecycle is
 * running/initializing, its own derived unified state is running/waiting, or
 * its derived state is needs_confirm (official permission approval on an idle
 * child). Raw QA/legacy pending confirmation is checked separately by callers
 * (M2) so the child itself stays un-tinted in R165.
 *
 * R2-M1: the authoritative official bucket "failed" (requiresAttention=true +
 * attentionReason="error", even when the raw lifecycle still says
 * running/initializing or idle) and its derived unified "error" are ALWAYS
 * ineligible — checked before any raw-status branch so leaves and intermediate
 * conduits follow the same axiom.
 */
function isActiveChildLifecycle(
  status: string,
  derived: UnifiedSessionState,
  officialBucket: OfficialAgentStateBucket,
): boolean {
  if (officialBucket === "failed" || derived === "error") return false;
  if (status === "closed" || status === "error") return false;
  return (
    status === "running" ||
    status === "initializing" ||
    derived === "running" ||
    derived === "waiting" ||
    derived === "needs_confirm"
  );
}

interface ActiveChildResolution {
  readonly active: boolean;
  readonly parent: SessionParentAddress | null;
}

const NOT_AN_ACTIVE_CHILD: ActiveChildResolution = Object.freeze({ active: false, parent: null });

function resolveCompleteChild(
  complete: OfficialAgentSnapshot,
  row: SessionRowSnapshot | undefined,
  hostId: string,
  nowMs: number,
): ActiveChildResolution {
  const completeIsChild = isChildSessionSignals(complete);
  const rowIsChild = row ? isChildSessionSignals(rowStateSignals(row)) : false;
  const isChild = completeIsChild || rowIsChild || (row ? isChildSession(row) : false);
  if (!isChild) return NOT_AN_ACTIVE_CHILD;
  const parent = completeParentAddress(complete, hostId) ?? (row ? rowParentAddress(row) : null);
  if (!parent) return NOT_AN_ACTIVE_CHILD;
  if (hasArchiveSignalOnEitherSide(row, complete)) return NOT_AN_ACTIVE_CHILD;
  if (complete.status === "closed" || complete.status === "error") return NOT_AN_ACTIVE_CHILD;
  const baseOfficial = deriveOfficialAgentBucket(complete);
  const goalRunning = completeGoalRunning(complete, baseOfficial, nowMs);
  // M2: raw authoritative QA/legacy confirmation on the complete snapshot is
  // read independently from the child's own (un-tinted) shared state.
  const pendingConfirmation = hasWorkbenchReview(complete, nowMs);
  // Preserve the exact merged child-state snapshot used by decoration when the
  // complete payload itself does not expose the row's encoded lineage.
  const stateSnapshot: OfficialAgentSnapshot = completeIsChild || !rowIsChild || !row
    ? complete
    : {
        ...complete,
        background: complete.background === true || row.background === true,
        ...(row.parentAgent && !complete.parentAgent ? { parentAgent: row.parentAgent } : {}),
        ...(row.parentAgentId && !complete.parentAgentId ? { parentAgentId: row.parentAgentId } : {}),
        labels: { ...(complete.labels ?? {}), [PARENT_AGENT_LABEL]: "rws-encoded-child" },
      };
  const derived = deriveUnifiedAgentState(stateSnapshot, { nowMs, goalRunning });
  // R2-M1: unified error from the authoritative official failed bucket wins
  // even over a raw QA card; never let pendingConfirmation OR it back to active.
  if (baseOfficial === "failed" || derived === "error") return NOT_AN_ACTIVE_CHILD;
  return { active: pendingConfirmation || isActiveChildLifecycle(complete.status, derived, baseOfficial), parent };
}

function resolveRowChild(
  row: SessionRowSnapshot,
  complete: OfficialAgentSnapshot | undefined,
  hostId: string,
  nowMs: number,
): ActiveChildResolution {
  const rowIsChild =
    isChildSessionSignals(rowStateSignals(row)) ||
    isChildSession(row) ||
    (complete ? isChildSessionSignals(complete) : false);
  if (!rowIsChild) return NOT_AN_ACTIVE_CHILD;
  const parent = rowParentAddress(row) ?? (complete ? completeParentAddress(complete, hostId) : null);
  if (!parent) return NOT_AN_ACTIVE_CHILD;
  if (hasArchiveSignalOnEitherSide(row, complete)) return NOT_AN_ACTIVE_CHILD;
  if (row.status === "closed" || row.status === "error") return NOT_AN_ACTIVE_CHILD;
  const baseOfficial = deriveReducedSessionBucket(row);
  const goalRunning = lightGoalRunning(row, baseOfficial, nowMs);
  // M2: child QA remains inert inside the shared six-state transition; the raw
  // pending confirmation is a separate active-for-parent signal.
  const pendingConfirmation = hasLightPendingConfirmation(row, nowMs);
  const derived = deriveUnifiedLightState(baseOfficial, {
    isChild: rowIsChild,
    goalRunning,
    hasActiveChild: false,
    hasPendingWorkbenchConfirmation: false,
  });
  if (baseOfficial === "failed" || derived === "error") return NOT_AN_ACTIVE_CHILD;
  return { active: pendingConfirmation || isActiveChildLifecycle(row.status, derived, baseOfficial), parent };
}

interface NodeAuthority {
  readonly row: SessionRowSnapshot | undefined;
  readonly complete: OfficialAgentSnapshot | undefined;
  readonly hostId: string;
  readonly useComplete: boolean;
}

function resolveNodeAuthority(
  key: string,
  rowsByKey: ReadonlyMap<string, SessionRowSnapshot>,
  fullStates: SessionStateMap | null | undefined,
  liveHostIds: ReadonlySet<string> | null | undefined,
): NodeAuthority | null {
  const row = rowsByKey.get(key);
  const complete = fullStates?.get(key);
  if (!row && !complete) return null;
  const separator = key.indexOf("\u0000");
  const hostId = separator >= 0 ? key.slice(0, separator) : row!.hostId;
  const connectionLive = liveHostIds ? liveHostIds.has(hostId) : true;
  const useComplete = Boolean(complete) && (
    !row || isCompleteSnapshotAuthoritative(
      complete!.updatedAt,
      row.updatedAt ?? row.lastActivityAt,
      connectionLive,
    )
  );
  return { row, complete, hostId, useComplete };
}

function authorityParentAddress(authority: NodeAuthority): SessionParentAddress | null {
  const { row, complete, hostId, useComplete } = authority;
  if (useComplete) return completeParentAddress(complete!, hostId) ?? (row ? rowParentAddress(row) : null);
  return (row ? rowParentAddress(row) : null) ?? (complete ? completeParentAddress(complete, hostId) : null);
}

/**
 * R201 rework M4 + R2-M1: an intermediate child gates multi-level roll-up. It
 * is a valid conduit while its authoritative state is unarchived and neither
 * raw closed/error nor unified error. R2-M1: the authoritative official bucket
 * is evaluated with the same source as leaf decoration —
 * deriveOfficialAgentBucket(complete) for the complete path and
 * deriveReducedSessionBucket(row) for the light path — so an unread error
 * (`requiresAttention=true`, `attentionReason="error"`, official "failed")
 * truncates even when the raw lifecycle still reads idle/running/initializing.
 * finished-unread, normal done/read-error done, running, waiting, initializing
 * and needs_confirm still conduct. The upward walk stops without marking this
 * intermediate or any ancestor above when blocked.
 */
function isBlockedIntermediate(authority: NodeAuthority): boolean {
  if (hasArchiveSignalOnEitherSide(authority.row, authority.complete)) return true;
  if (authority.useComplete) {
    const complete = authority.complete;
    if (!complete) return false;
    if (complete.status === "closed" || complete.status === "error") return true;
    return deriveOfficialAgentBucket(complete) === "failed";
  }
  const row = authority.row;
  if (!row) return false;
  if (row.status === "closed" || row.status === "error") return true;
  return deriveReducedSessionBucket(row) === "failed";
}

export interface ActiveChildParentOptions {
  /** Complete official snapshots keyed `hostId + "\\0" + agentId` (`OfficialAgentStateDirectory.states`). */
  readonly fullAgentStates?: SessionStateMap | null;
  /** Hosts whose complete subscription is live/authoritative (`OfficialAgentStateDirectory.liveHostIds`). */
  readonly liveAgentHostIds?: ReadonlySet<string> | null;
  /** Single evaluation instant for goal/activity overlays (defaults to Date.now()). */
  readonly nowMs?: number;
}

/**
 * R201 pure authority: returns the host-qualified `sessionKey` of every parent
 * (direct or transitive ancestor) that currently owns at least one active
 * child. All candidates come from the union of light rows and complete
 * snapshots so either path alone is sufficient. The upward walk is iterative
 * with a per-child `visited` set, so arbitrarily deep chains never overflow
 * the stack and cyclic/self-referential parent pointers always terminate.
 * Only child-session parent links participate: an unrelated main session or a
 * completed/archived child can never mark anyone. M1/M2: an idle child whose
 * derived state is needs_confirm (official approval) or that carries a raw
 * authoritative QA/legacy confirmation is active-for-parent while its own
 * unified state stays unchanged. M3/S1: archive is tri-state fail-closed and
 * irreversible — either complete or light side showing archived/malformed
 * makes the child ineligible. M4 + R2-M1: an intermediate child only conducts
 * roll-up when its authoritative state is unarchived and neither raw
 * closed/error nor official failed (unified error); leaves share the same
 * authoritative official-failed exclusion.
 */
export function computeActiveChildParentKeys(
  rows: readonly SessionRowSnapshot[],
  options: ActiveChildParentOptions = {},
): ReadonlySet<string> {
  const fullStates = options.fullAgentStates ?? null;
  const liveHostIds = options.liveAgentHostIds ?? null;
  const nowMs = typeof options.nowMs === "number" && Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const rowsByKey = new Map<string, SessionRowSnapshot>();
  for (const row of rows) rowsByKey.set(sessionKey(row.hostId, row.id), row);
  const candidates = new Set<string>(rowsByKey.keys());
  if (fullStates) for (const key of fullStates.keys()) candidates.add(key);

  const parentKeys = new Set<string>();
  for (const key of candidates) {
    const authority = resolveNodeAuthority(key, rowsByKey, fullStates, liveHostIds);
    if (!authority) continue;
    const { row, complete, hostId, useComplete } = authority;
    const resolution = useComplete
      ? resolveCompleteChild(complete!, row, hostId, nowMs)
      : row
        ? resolveRowChild(row, complete, hostId, nowMs)
        : NOT_AN_ACTIVE_CHILD;
    if (!resolution.active || !resolution.parent) continue;
    // Mark the direct parent and every transitive ancestor main through valid
    // intermediate children (M4). The child's own key is pre-visited so a
    // self-parent can never mark itself; cyclic pointers terminate via visited.
    const visited = new Set<string>([key]);
    let parent: SessionParentAddress | null = resolution.parent;
    while (parent !== null) {
      const parentKey = sessionKey(parent.parentServerId, parent.parentAgentId);
      if (visited.has(parentKey)) break;
      visited.add(parentKey);
      const parentAuthority = resolveNodeAuthority(parentKey, rowsByKey, fullStates, liveHostIds);
      if (!parentAuthority) {
        parentKeys.add(parentKey);
        break;
      }
      const parentAbove = authorityParentAddress(parentAuthority);
      // An intermediate child (one that itself has an ancestor pointer) must
      // be unarchived and neither closed nor error to conduct roll-up upward.
      if (parentAbove !== null && isBlockedIntermediate(parentAuthority)) break;
      parentKeys.add(parentKey);
      if (parentAbove === null) break;
      parent = parentAbove;
    }
  }
  return parentKeys;
}

/** Trimmed non-empty title, or the fixed fallback for blank/missing titles. */
export function sessionDisplayTitle(session: Pick<SessionRowSnapshot, "title">): string {
  const trimmed = session.title?.trim();
  return trimmed ? trimmed : UNTITLED_SESSION_LABEL;
}

/**
 * R165: the six mutually exclusive unified session states from the shared c-27
 * state machine. Official Paseo buckets remain upstream input only; no legacy
 * `needs_input`/`failed`/`attention` UI state exists on a decorated row.
 */
export type SessionStatusKind = UnifiedSessionState;
export type SessionStateMap = ReadonlyMap<string, OfficialAgentSnapshot>;

type SessionStatusSource = Pick<SessionRowSnapshot, "status" | "requiresAttention" | "attentionReason" | "backgroundWork" | "stateBucket">;

const decoratedRowCache = new WeakMap<SessionRowSnapshot, { readonly bucket: SessionStatusKind; readonly row: SessionRowSnapshot }>();

/**
 * R165: the single sidebar status is always one of the six unified states.
 * Decorated rows carry the shared-machine result; a raw/undecorated row still
 * maps its reduced official bucket through the same shared transition (never a
 * seventh/legacy UI state).
 */
export function sessionStateBucket(session: SessionStatusSource): SessionStatusKind {
  if (session.stateBucket !== undefined) return session.stateBucket;
  return deriveUnifiedSessionState({
    officialBucket: deriveReducedSessionBucket(session),
    isChild: false,
    hasPendingWorkbenchConfirmation: false,
  });
}

/**
 * Attaches the official bucket to each row exactly once per (row, bucket):
 * - complete snapshot known → `deriveAgentStateBucket` over its full fields;
 * - otherwise → the same function over the public reduced fields.
 * Authority (r9-fix): while `liveHostIds` says this host's connection is valid,
 * the complete snapshot always wins even if the light projection is newer, so
 * a live row never flashes reduced idle before waitingOn arrives. Once the
 * connection is invalid/failed/offline, the retained complete snapshot is used
 * only when it is not older than the light updatedAt; newer light data is
 * evaluated by the same official function over reduced fields. Omitting
 * `liveHostIds` treats supplied complete snapshots as live (plain model use).
 * Unchanged bucket keeps the cached decorated row identity so only affected
 * workspaces re-render.
 */
export function decorateSessionStates(
  rows: readonly SessionRowSnapshot[],
  fullStates?: SessionStateMap | null,
  liveHostIds?: ReadonlySet<string> | null,
  nowMs: number = Date.now(),
): readonly SessionRowSnapshot[] {
  if (rows.length === 0) return rows;
  // R201: one pure roll-up over EVERY row (children included) decides which
  // parents currently own an active child. Only those keys are lifted to
  // waiting; child rows themselves still fall through R72 below.
  const activeChildParentKeys = computeActiveChildParentKeys(rows, {
    fullAgentStates: fullStates,
    liveAgentHostIds: liveHostIds,
    nowMs,
  });
  return rows.map((row) => {
    const complete = fullStates?.get(agentStateKey(row.hostId, row.id));
    // RWS-01/R165: ONE authority decision drives the official base bucket, the
    // workbench confirmation signal and the final shared state. While the complete
    // connection is live it wins; once invalid, a strictly newer light row (or
    // missing complete data) replaces the retained complete snapshot for ALL
    // decisions. A stale complete snapshot can therefore never re-promote a
    // submitted/resolved light row, and pending QA visible only on light still lights.
    const connectionLive = liveHostIds ? liveHostIds.has(row.hostId) : true;
    const useComplete = Boolean(complete) && isCompleteSnapshotAuthoritative(
      complete!.updatedAt,
      row.updatedAt ?? row.lastActivityAt,
      connectionLive,
    );
    const baseOfficial: OfficialAgentStateBucket = useComplete
      ? deriveOfficialAgentBucket(complete!)
      : deriveReducedSessionBucket(row);
    let pending: boolean;
    if (useComplete) {
      // R147: one unified review predicate (QA v1 authoritative when its own
      // key is present, otherwise strict legacy choices + R122 unread answers).
      pending = hasWorkbenchReview(complete!, nowMs);
    } else {
      // R147: the new review summary (when present, even authoritative empty)
      // is the only light authority; older wires without it keep R140 pendingChoices.
      // R147-03 r2: an explicit invalid sentinel fails closed — never promote and
      // never fall back to pendingChoices even if a forged wire also carries one.
      pending = hasLightPendingConfirmation(row, nowMs);
    }
    // R165: every child/background decision goes through the shared signal
    // predicate. The row carries the R72 encoded structural tag + parent ref +
    // background flag; a live complete snapshot may also expose raw parent/label
    // fields. background === true is child-like for STATE only (it can still be
    // listed when the user opts into background sessions).
    const rowIsChild = isChildSessionSignals(rowStateSignals(row));
    // R140 R5 display-only goal overlay (same rule as island readActiveUnstalledGoal):
    // only an idle session whose underlying official bucket is attention/done may be
    // shown as running while an active unstalled goal exists. It is applied BEFORE
    // the shared transition, never as a local seventh state.
    const goalRunning = useComplete
      ? completeGoalRunning(complete!, baseOfficial, nowMs)
      : lightGoalRunning(row, baseOfficial, nowMs);
    const hasActiveChild = activeChildParentKeys.has(agentStateKey(row.hostId, row.id));
    let bucket: SessionStatusKind;
    if (useComplete) {
      const completeIsChild = isChildSessionSignals(complete!);
      const stateSnapshot = completeIsChild || !rowIsChild
        ? complete!
        : {
            ...complete!,
            background: complete!.background === true || row.background === true,
            ...(row.parentAgent && !complete!.parentAgent ? { parentAgent: row.parentAgent } : {}),
            ...(row.parentAgentId && !complete!.parentAgentId ? { parentAgentId: row.parentAgentId } : {}),
            labels: { ...(complete!.labels ?? {}), [PARENT_AGENT_LABEL]: "rws-encoded-child" },
          };
      bucket = deriveUnifiedAgentState(stateSnapshot, { nowMs, goalRunning, hasActiveChild });
    } else {
      bucket = deriveUnifiedLightState(baseOfficial, {
        isChild: rowIsChild,
        goalRunning,
        hasActiveChild,
        hasPendingWorkbenchConfirmation: pending,
      });
    }
    const previous = decoratedRowCache.get(row);
    if (previous && previous.bucket === bucket) return previous.row;
    const decorated = Object.freeze({ ...row, stateBucket: bucket });
    decoratedRowCache.set(row, { bucket, row: decorated });
    return decorated;
  });
}

/** R165: the shared c-27 Chinese labels are the only sidebar row label source. */
export function sessionStatusLabel(session: SessionStatusSource): string {
  return UNIFIED_SESSION_STATE_LABELS[sessionStateBucket(session)];
}

/**
 * R160 addendum 2 / R165: an expanded workspace lists every unified state except
 * the terminal `done` (completed/read/idle/closed, and every normally finished child).
 */
export function sessionIsListed(session: SessionStatusSource): boolean {
  return sessionStateBucket(session) !== "done";
}

/**
 * R165: only the unified `needs_review` state (green 待查看, finished-unread
 * interactive MAIN session) consumes one of the five default slots. Finished
 * children never reach it; every other active state is exempt and done rows omit.
 */
export function sessionIsUnreadLimited(session: SessionStatusSource): boolean {
  return sessionStateBucket(session) === "needs_review";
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

/** R165: every unified state except the terminal `done` is active (shared isActiveUnifiedSessionState). */
export type SessionActiveKind = Exclude<UnifiedSessionState, "done">;

export function sessionIsActiveKind(kind: SessionStatusKind): kind is SessionActiveKind {
  return isActiveUnifiedSessionState(kind);
}

export interface SessionSummary {
  readonly total: number;
  /** Unified state === "running" only. */
  readonly running: number;
  /** Count of every active unified state (needs_confirm/error/running/waiting/needs_review); done never counts. */
  readonly active: number;
  /** Most urgent active unified state present (c-27 priority), or null when active === 0. */
  readonly leadKind: SessionActiveKind | null;
  /** R165: shared aggregateUnifiedSessionState over ALL visible rows; "done" for empty/all-done. */
  readonly state: UnifiedSessionState;
  /** Visible unified `done` rows: kept in total, normally omitted from the list. */
  readonly idle: number;
}

/**
 * R211: the single immutable zero/done summary shared by the R165 empty
 * aggregate and the host view's known-empty filtered workspaces.
 */
export const EMPTY_DONE_SESSION_SUMMARY: SessionSummary = Object.freeze({
  total: 0,
  running: 0,
  active: 0,
  leadKind: null,
  state: "done",
  idle: 0,
});

export const EMPTY_SESSION_SUMMARY: SessionSummary = EMPTY_DONE_SESSION_SUMMARY;

type SessionActivitySource = SessionStatusSource;

/** Aggregate unified state over summary lead kinds; "done" identity for none. */
function aggregateLeadKinds(kinds: Iterable<SessionActiveKind | null>): UnifiedSessionState {
  const states: UnifiedSessionState[] = [];
  for (const kind of kinds) if (kind !== null) states.push(kind);
  return aggregateUnifiedSessionState(states);
}

/**
 * R160 summary behind the workspace row CountBadge and (addendum 3) summed for
 * every group header from the very same objects. R165 consumes only the unified
 * state attached to each row and delegates every aggregation to the shared module.
 */
export function summarizeSessions(rows: readonly SessionActivitySource[]): SessionSummary {
  let running = 0;
  let active = 0;
  let idle = 0;
  const states: UnifiedSessionState[] = [];
  for (const row of rows) {
    const kind = sessionStateBucket(row);
    states.push(kind);
    if (kind === "running") running += 1;
    if (kind === "done") idle += 1;
    if (isActiveUnifiedSessionState(kind)) active += 1;
  }
  const state = aggregateUnifiedSessionState(states);
  const leadKind: SessionActiveKind | null = state === "done" ? null : state;
  return { total: rows.length, running, active, leadKind, state, idle };
}

/**
 * R160 addendum 3: group headers sum the member workspaces' SessionSummary
 * objects; no second counting rule. total/running/active/idle add up and the
 * leadKind is the most urgent active bucket across the whole group.
 */
export function mergeSessionSummaries(summaries: Iterable<SessionSummary>): SessionSummary {
  let total = 0;
  let running = 0;
  let active = 0;
  let idle = 0;
  const leads: Array<SessionActiveKind | null> = [];
  for (const summary of summaries) {
    total += summary.total;
    running += summary.running;
    active += summary.active;
    idle += summary.idle;
    leads.push(summary.leadKind);
  }
  const state = aggregateLeadKinds(leads);
  const leadKind: SessionActiveKind | null = state === "done" ? null : state;
  return { total, running, active, leadKind, state, idle };
}

/**
 * R165 ordering uses the shared c-27 priority: needs_confirm(6) > error(5) >
 * running(4) > waiting(3) > needs_review(2) > done(1); rows in the same state use
 * most recent activity, with the host-qualified stable session key as tie-breaker.
 */
function priorityBucket(session: SessionStatusSource): number {
  return unifiedSessionStatePriority(sessionStateBucket(session));
}

/**
 * The one session identity used for session keys (own row, React key, menu
 * reservation, caches) and for parent keys (a parent address is its host + id).
 * Bare agent ids are never identity: different hosts may legitimately expose
 * the same id after cloning/restoring daemon data.
 */
export function sessionKey(hostId: string, id: string): string {
  return agentStateKey(hostId, id);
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
  if (leftBucket !== rightBucket) return rightBucket - leftBucket;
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
  /** R160 addendum 2: true when this row or any descendant is exempt from the completed-unread budget. */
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
    exempt: !sessionIsUnreadLimited(row) || children.some((child) => child.exempt),
  });
  byDepth.set(depth, node);
  return node;
}

/**
 * Generic raw-row forest primitive. R72: production display no longer passes
 * child rows here — `buildSessionIndex` drops them at the source — so this
 * function receives only top-level sessions and every node stays at depth 0.
 * Called directly with raw rows it keeps its original deterministic nesting:
 *
 * - Only same-host parents in the same visible workspace set can own a child.
 *   A cross-host parent never owns a node here.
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
  /** Number of completed-unread top-level rows hidden behind "显示更多". */
  readonly hiddenCount: number;
}

/**
 * R160 addendum 2: the old idle quota is gone. "显示更多" exists only when
 * completed-unread (official `attention`) top-level rows exceed five. Every active
 * kind and any search-matched idle row is exempt; idle rows otherwise never
 * exist in the workspace list tree at all. Descendants never consume budget
 * slots of their own.
 */
export function allocateVisibleRoots(tree: SessionTree, showAll: boolean): VisibleRootAllocation {
  if (showAll) return { roots: tree.roots, hiddenCount: 0 };
  const visible: SessionNode[] = [];
  let unreadShown = 0;
  let hiddenCount = 0;
  for (const root of tree.roots) {
    if (root.exempt) {
      visible.push(root);
      continue;
    }
    if (unreadShown < SESSION_UNREAD_LIMIT) {
      visible.push(root);
      unreadShown += 1;
    } else {
      hiddenCount += 1;
    }
  }
  return { roots: Object.freeze(visible), hiddenCount };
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
  /** R160 addendum 4: last known complete PaseoAgent snapshots keyed hostId+agentId. */
  readonly fullAgentStates?: SessionStateMap | null;
  /** r9-fix: hosts whose current complete subscription is live; absent hosts use freshness fallback. */
  readonly liveAgentHostIds?: ReadonlySet<string> | null;
  /** R50: single evaluation instant for pending-choice expiry (defaults to Date.now()). */
  readonly nowMs?: number;
}

export interface WorkspaceSessionsView {
  readonly workspaceKey: string;
  readonly optionsKey: string;
  /** R72: every top-level session visible after the background-session preference, idle included (row order). Child/sub-session rows never appear here. */
  readonly visibleRows: readonly SessionRowSnapshot[];
  /** Visible rows whose display title matches every search term. */
  readonly titleMatches: readonly SessionRowSnapshot[];
  /** True only while searching and at least one visible title matches. */
  readonly titleHit: boolean;
  /** R160 addendum 2: normal expanded list — visible non-idle rows only. */
  readonly listedTree: SessionTree;
  /**
   * Explicit user-expanded idle view: every visible top-level row (official
   * non-done plus done) in the normal sort. R72 never includes child rows.
   * Never selected by default; only when the user clicks the idle toggle.
   */
  readonly withIdleTree: SessionTree;
  /** Title-only search result: exactly the title matches, including matched idle rows (search exception). */
  readonly matchedTree: SessionTree;
  /** Workspace-own search result: every visible non-idle row plus idle rows whose title matches. */
  readonly searchListedTree: SessionTree;
  /** Counts over every visible top-level session (denominator includes idle rows that are not listed). */
  readonly summaryAll: SessionSummary;
  /** Counts over titleMatches for the title-only search口径. */
  readonly summaryMatched: SessionSummary;
  /** Visible idle sessions omitted by the normal expanded list. */
  readonly unlistedIdle: number;
  /** Visible idle sessions still omitted when the workspace itself matches the search. */
  readonly unlistedIdleInOwnSearch: number;
}

export interface SessionIndexCache {
  readonly optionsKey: string;
  readonly views: ReadonlyMap<string, WorkspaceSessionsView>;
}

export interface SessionIndexResult {
  readonly views: ReadonlyMap<string, WorkspaceSessionsView>;
  readonly cache: SessionIndexCache;
  /**
   * R211: workspaces that contributed at least one input row to
   * `buildSessionIndex` but ended with no visible top-level row after the R72
   * child exclusion and the hidden-background exclusion. `views` stays pure
   * (only workspaces with a visible top-level session), while the host view
   * consumes this fresh per-call set to resolve those workspaces as unified
   * `done` instead of falling back to the native `workspace.indicator`.
   * Workspaces with no input row at all appear in neither `views` nor here.
   */
  readonly filteredEmptyWorkspaces: ReadonlySet<string>;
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

  // R160 addendum 4 + R201: attach the unified bucket before any grouping.
  // `decorateSessionStates` is the single authority: complete snapshots (or
  // reduced light fields) feed the shared six-state transition, and the R201
  // active-child roll-up inside it lifts only idle non-child parents to
  // official waiting. R72 still drops every child row from the display below.
  const decoratedRows = decorateSessionStates(rows, options.fullAgentStates, options.liveAgentHostIds, options.nowMs);
  const seenWorkspaceKeys = new Set<string>();
  const grouped = new Map<string, SessionRowSnapshot[]>();
  for (const row of decoratedRows) {
    const key = row.workspace.key;
    seenWorkspaceKeys.add(key);
    // R72 single source exclusion: a child/sub-session is never a workspace
    // session, independent of any preference. Dropping it here means every
    // downstream tree, search result, summary, badge, group sum and arrow
    // decision automatically sees top-level rows only. The unfiltered raw
    // snapshot still serves the parent archive cascade prediction.
    if (isChildSession(row)) continue;
    if (row.background && !options.showBackgroundSessions) continue;
    const bucket = grouped.get(key);
    if (bucket) bucket.push(row);
    else grouped.set(key, [row]);
  }
  // R211: `views` keeps its original R72/R201 invariant (only workspaces with
  // at least one visible top-level session). A workspace that had input rows
  // but none survived the visibility filters is exposed separately so the UI
  // can give it the unified empty/done summary without inventing a view.
  // This set is recomputed on every call (never carried in `previous` cache),
  // so cache reuse cannot leak stale membership across live updates/options.
  const filteredEmptyWorkspaces = new Set<string>();
  for (const key of seenWorkspaceKeys) {
    if (!grouped.has(key)) filteredEmptyWorkspaces.add(key);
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
    // R160 addendum 2: only official non-done rows belong in the normal
    // expanded list. Counts keep summarising every visible row, so hidden done
    // sessions remain in the denominator and are announced separately.
    const listedRows = visibleRows.filter(sessionIsListed);
    const listedTree = buildSessionTree(listedRows);
    const matchedTree = searching ? buildSessionTree(titleMatches) : listedTree;
    const searchListedTree = searching
      ? buildSessionTree(visibleRows.filter((row) => sessionIsListed(row) || sessionMatchesTitle(row, terms)))
      : listedTree;
    const summaryAll = summarizeSessions(visibleRows);
    // R-ShowAllIdle: additive full tree for explicit "查看全部". With no done
    // rows it is byte-for-byte the same tree; default listedTree stays untouched.
    const withIdleTree = summaryAll.idle > 0 ? buildSessionTree(visibleRows) : listedTree;
    const summaryMatched =
      searching && !sameRows(titleMatches, visibleRows) ? summarizeSessions(titleMatches) : summaryAll;
    const unlistedIdleInOwnSearch = searching
      ? visibleRows.filter((row) => sessionStateBucket(row) === "done" && !sessionMatchesTitle(row, terms)).length
      : summaryAll.idle;
    views.set(
      workspaceKey,
      Object.freeze({
        workspaceKey,
        optionsKey,
        visibleRows: Object.freeze(visibleRows),
        titleMatches: Object.freeze(titleMatches),
        titleHit: searching && titleMatches.length > 0,
        listedTree,
        withIdleTree,
        matchedTree,
        searchListedTree,
        summaryAll,
        summaryMatched,
        unlistedIdle: summaryAll.idle,
        unlistedIdleInOwnSearch,
      }),
    );
  }
  return { views, cache: { optionsKey, views }, filteredEmptyWorkspaces };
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
 * snapshot (background and hidden child rows included), not the R72-filtered
 * display rows. Rows and parent addresses use the same host-qualified `sessionKey` and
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
