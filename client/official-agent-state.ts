/**
 * R160 addendum 4 — one official state source for every sidebar session row.
 *
 * Status comes only from `@getpaseo/protocol/agent-state-bucket`'s
 * `deriveAgentStateBucket`. The complete `PaseoAgent` snapshots are obtained
 * from each online host's public `getPaseoClient(serverId).agents.list(...)`
 * subscription (one per host, first page subscribed + remaining pages
 * followed by cursor, incremental `agent_update` upserts/removes afterwards).
 * No polling and no per-agent refresh.
 *
 * No React / DOM / Paseo runtime import: the directory is plain TypeScript and
 * unit-testable with a fake public agents API.
 */
import {
  deriveAgentStateBucket,
  type AgentStateBucketInput,
  type WorkspaceStateBucket,
} from "@getpaseo/protocol/agent-state-bucket";
import { readPendingChoiceExpiries } from "./session-workbench-choices.ts";
import {
  earliestWorkbenchReviewExpiresAt,
  earliestWorkbenchReviewExpiresFromSummary,
  hasWorkbenchReview,
  summarizeWorkbenchReview,
  workbenchReviewStatus,
  workbenchReviewStatusFromSummary,
  type WorkbenchReviewStatus,
  type WorkbenchReviewSummary,
} from "./session-workbench-qa.ts";
import {
  PARENT_AGENT_LABEL,
  PARENT_SERVER_LABEL,
  deriveUnifiedSessionState,
  isChildSessionSignals,
  type UnifiedSessionState,
} from "../shared/session-state-machine.ts";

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

export type OfficialAgentStateBucket = WorkspaceStateBucket;

export interface OfficialAgentBackgroundWork {
  readonly count: number;
  readonly runningCount?: number;
  readonly heartbeatCount?: number;
}

/** Structural subset of the public complete `PaseoAgent` payload used for status. */
export interface OfficialAgentSnapshot {
  readonly id: string;
  readonly status: string;
  readonly updatedAt?: string | null;
  readonly waitingOn?: number | null;
  readonly pendingPermissions?: readonly unknown[] | null;
  /** Not present on today's payload (pendingPermissions is); tolerated if a host supplies it. */
  readonly pendingPermissionCount?: number | null;
  readonly requiresAttention?: boolean | null;
  readonly attentionReason?: string | null;
  readonly backgroundWork?: OfficialAgentBackgroundWork | null;
  readonly background?: boolean;
  readonly archivedAt?: string | null;
  /** R165: optional parent/label signals carried by complete public PaseoAgent snapshots. */
  readonly parentAgentId?: string | null;
  readonly parentAgent?: { readonly id?: string | null } | string | null;
  readonly parent?: unknown;
  readonly labels?: Readonly<Record<string, string>> | null;
  /**
   * R50/RWS-01: plugin-owned metadata carried verbatim by the complete
   * `PaseoAgent` snapshot AND by the real Paseo 0.22.4 light
   * `PluginAgentSnapshot` projection (its public contract carries `metadata`).
   * The sidebar only reads `SESSION_WORKBENCH_CHOICES_METADATA_KEY`; the light
   * wire projects that document into a compact read-only pending summary.
   */
  readonly metadata?: Readonly<Record<string, unknown>> | null;
}

/** Structural subset of `PluginAgentSnapshot` used before complete data arrives. */
export interface ReducedSessionStateFields {
  readonly status: string;
  readonly requiresAttention: boolean;
  readonly attentionReason: string | null;
  readonly backgroundWork: { readonly count: number };
}

export interface OfficialAgentListEntry {
  readonly agent: OfficialAgentSnapshot;
}

export interface OfficialAgentPageInfo {
  readonly nextCursor?: string | null;
  readonly prevCursor?: string | null;
  readonly hasMore?: boolean;
  readonly totalCount?: number;
}

export interface OfficialAgentSubscriptionSnapshot {
  readonly entries?: readonly OfficialAgentListEntry[];
  readonly pageInfo?: OfficialAgentPageInfo;
  readonly subscriptionId?: string;
}

export interface OfficialAgentUpdatePayload {
  readonly kind?: string;
  readonly agent?: OfficialAgentSnapshot | null;
  readonly agentId?: string | null;
  readonly subscriptionId?: string;
}

export interface OfficialAgentSubscriptionMessage {
  readonly type?: string;
  readonly payload?: OfficialAgentUpdatePayload | null;
}

export interface OfficialAgentSubscriptionObserver {
  snapshot(snapshot: OfficialAgentSubscriptionSnapshot): void;
  update(message: OfficialAgentSubscriptionMessage): void;
  error?(error: unknown): void;
}

/** Public `OwnedSubscription<FetchAgentsPayload>` surface used by the directory. */
export interface OfficialAgentSubscription {
  readonly subscriptionId?: string | null;
  subscribe(observer: OfficialAgentSubscriptionObserver): () => void;
  release(): Promise<void>;
}

export interface OfficialAgentListResult {
  readonly entries?: readonly OfficialAgentListEntry[];
  readonly pageInfo?: OfficialAgentPageInfo;
  readonly subscriptionId?: string | null;
  readonly subscription?: OfficialAgentSubscription;
}

export interface OfficialAgentListOptions {
  readonly includeBackground?: boolean;
  readonly filter?: { readonly includeArchived?: boolean; readonly includeBackground?: boolean };
  readonly page?: { readonly limit?: number; readonly cursor?: string };
  readonly subscribe?: Record<string, never>;
}

/** The public plugin `getPaseoClient(serverId)` exposes this shape at `agents.list`. */
export interface OfficialAgentsClient {
  readonly agents: {
    list(options?: OfficialAgentListOptions): Promise<OfficialAgentListResult>;
  };
}

/** Same host-qualified key formula as `sessionKey(hostId, id)` (re-exported there). */
export function agentStateKey(hostId: string, agentId: string): string {
  return `${hostId}\u0000${agentId}`;
}

function lifecycleStatus(raw: string): AgentStateBucketInput["status"] {
  return raw as AgentStateBucketInput["status"];
}

function attentionReason(raw: string | null | undefined): AgentStateBucketInput["attentionReason"] {
  return raw as AgentStateBucketInput["attentionReason"];
}

function pendingPermissionCountOf(snapshot: OfficialAgentSnapshot): number {
  if (typeof snapshot.pendingPermissionCount === "number" && Number.isFinite(snapshot.pendingPermissionCount)) {
    return Math.max(0, Math.trunc(snapshot.pendingPermissionCount));
  }
  return Array.isArray(snapshot.pendingPermissions) ? snapshot.pendingPermissions.length : 0;
}

/** Official derivation from one complete PaseoAgent snapshot. */
export function deriveOfficialAgentBucket(snapshot: OfficialAgentSnapshot): OfficialAgentStateBucket {
  return deriveAgentStateBucket({
    status: lifecycleStatus(snapshot.status),
    pendingPermissionCount: pendingPermissionCountOf(snapshot),
    requiresAttention: snapshot.requiresAttention === true,
    attentionReason: attentionReason(snapshot.attentionReason),
    backgroundWork: snapshot.backgroundWork ?? null,
    waitingOn: typeof snapshot.waitingOn === "number" ? snapshot.waitingOn : snapshot.waitingOn ?? null,
  });
}

/**
 * R201: the concrete parent session address resolved from every public signal.
 * `parentAgentId` is the host-qualified parent's agent id; `parentServerId` is
 * the parent's host id. This is the pure resolver used by BOTH snapshot paths
 * (light `PluginAgentSnapshot` and complete `PaseoAgent`): a dsh-orchestrator
 * worker carries only labels (`paseo.parent-agent-id` /
 * `paseo.parent-server-id`), so a boolean `isChild` alone is not enough to
 * attribute an active child to its parent. Mirrors Paseo 0.22.4
 * `getParentAddressFromLabels` priority (trimmed own label value first, absent
 * parent-server label means the child's own host) and additionally falls back
 * to the public direct pointer fields `parentAgentId` and `parentAgent.id`
 * (then the tolerated legacy `parent.id`).
 */
export interface SessionParentAddress {
  readonly parentAgentId: string;
  readonly parentServerId: string;
}

export interface SessionParentSignals {
  readonly hostId?: unknown;
  readonly labels?: unknown;
  readonly parentAgentId?: unknown;
  readonly parentAgent?: unknown;
  readonly parent?: unknown;
}

function nonBlankTrimmed(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Own enumerable-or-not string label only; inherited/prototype keys never count. */
function ownLabelString(labels: unknown, key: string): string | null {
  if (typeof labels !== "object" || labels === null || Array.isArray(labels)) return null;
  try {
    if (!Object.prototype.hasOwnProperty.call(labels, key)) return null;
    return nonBlankTrimmed((labels as Record<string, unknown>)[key]);
  } catch {
    // Hostile getters/proxies fail closed like every other state input.
    return null;
  }
}

function pointerAgentId(value: unknown): string | null {
  const direct = nonBlankTrimmed(value);
  if (direct !== null) return direct;
  if (typeof value !== "object" || value === null) return null;
  try {
    return nonBlankTrimmed((value as { readonly id?: unknown }).id);
  } catch {
    return null;
  }
}

function pointerHostId(value: unknown): string | null {
  if (typeof value !== "object" || value === null) return null;
  try {
    return nonBlankTrimmed((value as { readonly hostId?: unknown }).hostId);
  } catch {
    return null;
  }
}

export function resolveSessionParentAddress(
  signals: SessionParentSignals | null | undefined,
): SessionParentAddress | null {
  if (typeof signals !== "object" || signals === null) return null;
  try {
    const labels = signals.labels;
    const labelParentId = ownLabelString(labels, PARENT_AGENT_LABEL);
    const directParentId = nonBlankTrimmed(signals.parentAgentId);
    const refParentId = pointerAgentId(signals.parentAgent);
    const parentAgentId =
      labelParentId ??
      directParentId ??
      refParentId ??
      pointerAgentId(signals.parent);
    if (parentAgentId === null) return null;
    // S2 + R2-S1: the public `parentAgent` ref describes the same parent
    // whenever its trimmed id equals the final resolved parent id — regardless
    // of whether that final id came from a label, direct parentAgentId or the
    // ref itself. In that case its non-blank trimmed `hostId` is preferred over
    // the child's own host, so mixed lineage shapes and legacy-wire decoding
    // agree on cross-host refs. A ref with a different id never leaks its host;
    // a missing/blank ref host still falls back to the child's own host, and an
    // explicit parent-server-id label remains the highest-priority host source.
    const refPreferredHost = refParentId !== null && refParentId === parentAgentId
      ? pointerHostId(signals.parentAgent)
      : null;
    const parentServerId =
      ownLabelString(labels, PARENT_SERVER_LABEL) ??
      refPreferredHost ??
      nonBlankTrimmed(signals.hostId);
    if (parentServerId === null) return null;
    return Object.freeze({ parentAgentId, parentServerId });
  } catch {
    return null;
  }
}

export interface UnifiedOfficialOverlayOptions {
  readonly isChild?: boolean;
  readonly goalRunning?: boolean;
  readonly hasActiveChild?: boolean;
}

/**
 * R140 + R201: the ONE overlay function that maps an upstream official bucket
 * to the effective official bucket before the shared six-state transition.
 * It never invents a seventh state and never re-orders the shared priority:
 *   - `goalRunning` (R140) may hold an official attention/done as running;
 *   - `hasActiveChild` (R201) may lift ONLY a non-child main session whose
 *     official bucket is attention/done (and that was not already lifted to
 *     running by the goal overlay) to official `waiting`. needs_input/failed/
 *     running/waiting and every child/background session pass through
 *     unchanged; QA needs_confirm still wins inside the shared transition.
 */
export function applyUnifiedOfficialOverlays(
  officialBucket: OfficialAgentStateBucket,
  options: UnifiedOfficialOverlayOptions = {},
): OfficialAgentStateBucket {
  if (options.goalRunning === true && (officialBucket === "attention" || officialBucket === "done")) {
    return "running";
  }
  if (
    options.hasActiveChild === true &&
    options.isChild !== true &&
    (officialBucket === "attention" || officialBucket === "done")
  ) {
    return "waiting";
  }
  return officialBucket;
}

/**
 * R165/R201: the ONE complete-snapshot -> unified six-state adapter for the sidebar.
 * Official Paseo buckets stay upstream in `deriveOfficialAgentBucket`; child/background
 * classification and workbench confirmation are the two orthogonal authoritative signals
 * normalized by the shared state machine (which also forces child QA signals inert and
 * maps a finished child straight to `done`). `goalRunning` is the R140 display-only
 * overlay for an idle session with an active unstalled workbench goal: it may only turn
 * an underlying official attention/done into an effective official running bucket before
 * the shared transition runs. R201 `hasActiveChild` is the same kind of pre-transition
 * overlay: an idle main session with a still-active descendant is waiting on that child
 * (official `waiting`, never a new state), while QA confirmation, error and own running
 * keep their higher shared priority.
 */
export function deriveUnifiedAgentState(
  snapshot: OfficialAgentSnapshot,
  options: { readonly nowMs?: number; readonly goalRunning?: boolean; readonly hasActiveChild?: boolean } = {},
): UnifiedSessionState {
  const isChild = isChildSessionSignals(snapshot);
  const officialBucket = deriveOfficialAgentBucket(snapshot);
  const effectiveOfficial = applyUnifiedOfficialOverlays(officialBucket, {
    isChild,
    goalRunning: options.goalRunning,
    hasActiveChild: options.hasActiveChild,
  });
  return deriveUnifiedSessionState({
    officialBucket: effectiveOfficial,
    isChild,
    hasPendingWorkbenchConfirmation: hasWorkbenchReview(snapshot, options.nowMs ?? Date.now()),
  });
}

/** R201: same overlay for the reduced/light official bucket input. */
export function deriveUnifiedLightState(
  officialBucket: OfficialAgentStateBucket,
  input: UnifiedOfficialOverlayOptions & { readonly hasPendingWorkbenchConfirmation?: boolean },
): UnifiedSessionState {
  return deriveUnifiedSessionState({
    officialBucket: applyUnifiedOfficialOverlays(officialBucket, input),
    isChild: input.isChild === true,
    hasPendingWorkbenchConfirmation: input.hasPendingWorkbenchConfirmation === true,
  });
}

/**
 * R50 (dispatch 186) — authoritative pending-user-choices contract source:
 * session-workbench/shared/choices.ts (`CHOICES_METADATA_KEY`,
 * `summarizePendingChoices`). The sidebar has no RPC/polling of its own: it only
 * reads this exclusive key from the complete PaseoAgent metadata snapshot.
 */
export const SESSION_WORKBENCH_CHOICES_METADATA_KEY = "session-workbench-choices";

export interface PendingUserChoicesStatus {
  readonly pending: boolean;
  readonly count: number;
  readonly earliestExpiresAt: number | null;
}

/**
 * RWS-01: compact read-only pending-choice summary embedded in the light wire.
 * It contains only the finite `expiresAt` values of cards that were open
 * (submission == null && resolved == null) in an eligible, unarchived,
 * non-closed `PluginAgentSnapshot.metadata["session-workbench-choices"]`
 * document. No card title/items/note or other host metadata is copied.
 */
export interface PendingUserChoicesSummary {
  readonly expiresAt: readonly number[];
}

const EMPTY_PENDING_USER_CHOICES: PendingUserChoicesStatus = Object.freeze({
  pending: false,
  count: 0,
  earliestExpiresAt: null,
});

function isChoicesRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The one pending-choice predicate over open card expiry timestamps at `now`. */
function pendingStatusFromExpiries(expiries: readonly number[], now: number): PendingUserChoicesStatus {
  if (typeof now !== "number" || !Number.isFinite(now)) return EMPTY_PENDING_USER_CHOICES;
  let count = 0;
  let earliestExpiresAt: number | null = null;
  for (const expiresAt of expiries) {
    if (typeof expiresAt !== "number" || !Number.isFinite(expiresAt) || !(expiresAt > now)) continue;
    count += 1;
    if (earliestExpiresAt === null || expiresAt < earliestExpiresAt) earliestExpiresAt = expiresAt;
  }
  if (count === 0) return EMPTY_PENDING_USER_CHOICES;
  return { pending: true, count, earliestExpiresAt };
}

/**
 * Pure, fail-closed evaluation of the session-workbench choices document inside
 * one complete PaseoAgent snapshot at `now`:
 *   - only non-archived, non-closed sessions are eligible;
 *   - the whole metadata[key] document must satisfy the strict
 *     session-workbench v0.7.4 choicesDocSchema (all cards, unknown keys,
 *     required fields, bounds and delivery/sendFailed consistency);
 *   - doc.agentId must equal the current snapshot's own agent id;
 *   - doc.archivedAt must be null (a non-null archivedAt means archived -> never pending);
 *   - a card is pending iff submission === null && resolved == null &&
 *     expiresAt (safe nonnegative integer per schema) > now.
 * Any malformed/foreign document yields the empty status; throwing getters
 * degrade instead of crashing a render.
 */
export function pendingUserChoicesStatus(complete: unknown, now: number): PendingUserChoicesStatus {
  try {
    const expiries = readPendingChoiceExpiries(complete);
    if (!expiries) return EMPTY_PENDING_USER_CHOICES;
    return pendingStatusFromExpiries(expiries, now);
  } catch {
    // Damaged/hostile metadata must never crash the sidebar or invent a state.
    return EMPTY_PENDING_USER_CHOICES;
  }
}

/**
 * RWS-01: derive the compact read-only pending summary from the real light
 * `PluginAgentSnapshot` (its `metadata` is part of the public 0.22.4
 * projection). Uses the same extraction/predicate as the complete evaluator;
 * returns null when nothing can ever be pending (no open finite-expiry card).
 */
export function summarizePendingUserChoices(source: unknown): PendingUserChoicesSummary | null {
  try {
    const expiries = readPendingChoiceExpiries(source);
    if (!expiries || expiries.length === 0) return null;
    return Object.freeze({ expiresAt: Object.freeze(expiries) });
  } catch {
    return null;
  }
}

/** RWS-01: evaluate a decoded light wire summary with the same predicate at `now`. */
export function pendingUserChoicesStatusFromSummary(summary: unknown, now: number): PendingUserChoicesStatus {
  if (!isChoicesRecord(summary) || !Array.isArray(summary.expiresAt)) return EMPTY_PENDING_USER_CHOICES;
  const expiries: number[] = [];
  for (const expiresAt of summary.expiresAt) {
    if (typeof expiresAt !== "number" || !Number.isFinite(expiresAt)) return EMPTY_PENDING_USER_CHOICES;
    expiries.push(expiresAt);
  }
  return pendingStatusFromExpiries(expiries, now);
}

/** True iff the top-level session still awaits user confirmation at `now`. */
export function hasPendingUserChoices(complete: unknown, now: number): boolean {
  return pendingUserChoicesStatus(complete, now).pending;
}

/** Earliest expiry among active pending cards, or null when none is pending. */
export function earliestPendingUserChoicesExpiresAt(complete: unknown, now: number): number | null {
  return pendingUserChoicesStatus(complete, now).earliestExpiresAt;
}

/** RWS-01: earliest light-summary expiry at `now`, or null when absent/expired. */
export function earliestPendingUserChoicesExpiresFromSummary(summary: unknown, now: number): number | null {
  return pendingUserChoicesStatusFromSummary(summary, now).earliestExpiresAt;
}

/**
 * Same official function with only the reduced fields available before the
 * complete snapshot arrives (no waitingOn / pending permission count known).
 */
export function deriveReducedSessionBucket(session: ReducedSessionStateFields): OfficialAgentStateBucket {
  return deriveAgentStateBucket({
    status: lifecycleStatus(session.status),
    requiresAttention: session.requiresAttention === true,
    attentionReason: attentionReason(session.attentionReason),
    backgroundWork: session.backgroundWork ?? null,
  });
}

function updatedAtMs(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * RWS-01: the ONE complete-vs-light authority decision shared by the official
 * base bucket, the R50 pending-choice promotion and the directory expiry timer.
 *
 * - while the host's complete subscription is live, the complete snapshot is
 *   authoritative even if the light projection carries a newer timestamp;
 * - once the connection is invalid/failed, the retained complete snapshot is
 *   authoritative only when it is not older than the light row's updatedAt;
 * - a strictly newer light row (or a missing complete snapshot) is authoritative.
 */
export function isCompleteSnapshotAuthoritative(
  completeUpdatedAt: string | null | undefined,
  lightUpdatedAt: string | null | undefined,
  connectionLive: boolean,
): boolean {
  if (connectionLive) return true;
  const completeMs = updatedAtMs(completeUpdatedAt);
  const reducedMs = updatedAtMs(lightUpdatedAt);
  return !(reducedMs > 0 && reducedMs > completeMs);
}

/** RWS-01: the light projection's pending-relevant state tracked by the directory timer. */
export interface LightSessionPendingState {
  /** Effective light timestamp compared with the complete snapshot (`updatedAt ?? lastActivityAt`). */
  readonly updatedAt?: string | null;
  /** Compact summary decoded from the light wire; null/undefined means no pending card. */
  readonly pendingChoices?: PendingUserChoicesSummary | null;
  /**
   * R147: authoritative compact review summary decoded from the light wire.
   * When present (even `{source:"qa-v1", items:[]}`) it governs the single
   * expiry timer and legacy `pendingChoices` is ignored for this row.
   */
  readonly workbenchReview?: WorkbenchReviewSummary | null;
  /**
   * R147-03 r2: the light wire declared its own workbenchReview key but it was
   * malformed. Fail closed: no expiry timer and never fall back to pendingChoices.
   */
  readonly workbenchReviewStatus?: "invalid";
}

/**
 * R147: earliest still-valid expiry from the authority-selected light summary.
 * The new workbenchReview summary (when present) is the only source; older wires
 * without it keep the R140 pendingChoices summary path for backward tolerance.
 */
function earliestLightReviewExpiresAt(light: LightSessionPendingState | undefined, at: number): number | null {
  if (light?.workbenchReviewStatus === "invalid") return null;
  if (light && light.workbenchReview !== undefined && light.workbenchReview !== null) {
    return earliestWorkbenchReviewExpiresFromSummary(light.workbenchReview, at);
  }
  return earliestPendingUserChoicesExpiresFromSummary(light?.pendingChoices, at);
}

export interface OfficialAgentStateDirectoryOptions {
  readonly getClient: (serverId: string) => OfficialAgentsClient;
  readonly pageLimit?: number;
  readonly onChange?: () => void;
  /** Injectable timer scheduler; production uses global setTimeout/clearTimeout. */
  readonly scheduler?: OfficialRetryScheduler;
  /** Injectable backoff ladder; default is [1000, 2000, 5000, 10000, 30000] ms. */
  readonly retryDelaysMs?: readonly number[];
  /** Injectable clock for pending-choice expiry evaluation; production uses Date.now. */
  readonly now?: () => number;
}

export interface OfficialRetryScheduler {
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

interface HostConnection {
  readonly hostId: string;
  generation: number;
  stopped: boolean;
  /**
   * R140 R2: subscription held is NOT the same thing as an authoritative
   * baseline. `subscriptionOpen` is true while this connection owns a live
   * subscription and may receive realtime updates. `baselineAuthoritative` is
   * true ONLY after every cursor page of the CURRENT generation has been read
   * and committed to `fullStates`; until then the retained older complete
   * snapshot is merely a fallback that loses to a strictly newer light row.
   */
  subscriptionOpen: boolean;
  baselineAuthoritative: boolean;
  unsubscribe: (() => void) | null;
  subscription: OfficialAgentSubscription | null;
  /**
   * Agent ids updated/removed by realtime agent_update in the current baseline generation.
   * R101: reset when a re-delivered snapshot starts a new authoritative generation.
   */
  realtimeAgentIds: Set<string>;
  /** Agent ids positively seen in the current baseline generation (snapshot + pages + realtime deltas). */
  observedAgentIds: Set<string>;
  /** True once a subscription snapshot actually carried an entries array. */
  sawBaseline: boolean;
  /**
   * R101: identity of the newest baseline generation on this connection. Cursor
   * pages captured from an older token are discarded when they settle late.
   */
  baselineToken: object | null;
  /**
   * True once the first subscription snapshot of this connection was accepted.
   * A second or later snapshot is a new authoritative baseline, not an increment.
   */
  receivedInitialSnapshot: boolean;
}

const DEFAULT_PAGE_LIMIT = 200;
const DEFAULT_RETRY_DELAYS_MS: readonly number[] = Object.freeze([1000, 2000, 5000, 10000, 30000]);
const MAX_PAGES_PER_REBUILD = 10000;
/** Largest delay a browser/Node timer accepts without overflowing to an immediate tick. */
const MAX_PENDING_TIMER_DELAY_MS = 2_147_483_647;

const DEFAULT_SCHEDULER: OfficialRetryScheduler = {
  setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * One subscription per online host; complete snapshots keyed hostId+agentId.
 * - first page: `agents.list({includeBackground:true, filter:{includeArchived:false, includeBackground:true}, page:{limit}, subscribe:{}})`
 * - remaining pages: same query with `page.cursor=nextCursor` until `hasMore` is false
 * - live: subscription `agent_update` upsert (complete agent) / remove (agentId)
 * - failure while the host is still desired online: automatic rebuild after
 *   1s, 2s, 5s, 10s, then every 30s; a complete successful rebuild resets the ladder
 * - offline host / unmount: cancel timer, unsubscribe + release, retaining last
 *   known states for cached rows (states are not dropped just because offline)
 * - rebuild success: after every page was read, drop this host's snapshots that
 *   are absent from the complete new directory; partial rebuilds never clean up.
 */
export class OfficialAgentStateDirectory {
  private readonly getClient: (serverId: string) => OfficialAgentsClient;
  private readonly pageLimit: number;
  private readonly onChange: (() => void) | undefined;
  private readonly scheduler: OfficialRetryScheduler;
  private readonly retryDelaysMs: readonly number[];
  private readonly now: () => number;
  private readonly listeners = new Set<() => void>();
  /** Current actual connection attempt/subscription per host (connecting or live). */
  private readonly hosts = new Map<string, HostConnection>();
  /** Independently tracked desired online set: failure never removes a host from here. */
  private readonly desiredHostIds = new Set<string>();
  /** At most one pending reconnect per desired host. */
  private readonly retryTimers = new Map<string, unknown>();
  /** Consecutive failed attempts for each desired host; cleared only by a complete successful rebuild. */
  private readonly consecutiveFailures = new Map<string, number>();
  private readonly fullStates = new Map<string, OfficialAgentSnapshot>();
  /**
   * R101 r2: hosts that have completed at least one full baseline (every cursor
   * page read successfully). Once a host is in here, every later rebuild —
   * silent reconnect, backoff retry or error-triggered rebuild — stages all
   * pages and replaces the host state atomically. Only a host that has never
   * completed a baseline keeps the first-load page-by-page incremental display.
   */
  private readonly completeBaselineHostIds = new Set<string>();
  /** RWS-01: light pending summaries (keyed like fullStates) so the one expiry timer can track them too. */
  private readonly lightStates = new Map<string, LightSessionPendingState>();
  /** R50/RWS-01: the single lightweight re-evaluation timer for the earliest pending-choice expiry across both sources. */
  private pendingChoicesTimer: unknown = null;
  /**
   * RWS-207-T01: directory-clock instant of the last subscriber notification. Subscribers refresh
   * their frozen evaluation clock (`officialEvalNowMs`) on every notify, so an open card whose
   * `expiresAt` is at or before this instant is already known-expired to them; one whose expiry
   * falls after it may still be rendered as pending by a stale UI clock and needs one notify.
   */
  private lastSubscriberClockRefreshAtMs: number | null = null;
  private disposed = false;

  constructor(options: OfficialAgentStateDirectoryOptions) {
    this.getClient = options.getClient;
    this.pageLimit = options.pageLimit ?? DEFAULT_PAGE_LIMIT;
    this.onChange = options.onChange;
    this.scheduler = options.scheduler ?? DEFAULT_SCHEDULER;
    this.now = options.now ?? (() => Date.now());
    const ladder = options.retryDelaysMs?.filter((delay) => Number.isFinite(delay) && delay >= 0);
    this.retryDelaysMs = ladder && ladder.length > 0 ? [...ladder] : DEFAULT_RETRY_DELAYS_MS;
  }

  /** Last known complete snapshots (retained across offline/failure), keyed `agentStateKey(hostId, agentId)`. */
  get states(): ReadonlyMap<string, OfficialAgentSnapshot> {
    return this.fullStates;
  }

  /**
   * Hosts whose current connection is valid/complete-authoritative this render.
   * An invalid connection is absent even though its last known snapshots remain
   * in `states` for not-older-than-reduced fallback.
   */
  get liveHostIds(): ReadonlySet<string> {
    const live = new Set<string>();
    for (const connection of this.hosts.values()) {
      if (!connection.stopped && connection.subscriptionOpen && connection.baselineAuthoritative) live.add(connection.hostId);
    }
    return live;
  }

  /** True only while a live subscription is held for this desired online host. */
  hasSubscription(hostId: string): boolean {
    const connection = this.hosts.get(hostId);
    return Boolean(connection && !connection.stopped && connection.subscriptionOpen);
  }

  /**
   * RWS-01: publish the current light rows' pending-relevant state for the
   * single expiry timer. Called from the sidebar render/commit with decoded
   * `useAgents` rows; no RPC, no extra subscription, no polling. Mutates only
   * the timer schedule (never notifies synchronously during render).
   */
  setLightStates(states: ReadonlyMap<string, LightSessionPendingState>): void {
    if (this.disposed) return;
    this.lightStates.clear();
    for (const [key, state] of states) {
      if (state) this.lightStates.set(key, state);
    }
    // RWS-207-T01: a row can reach this effect already expired (a hidden background card that
    // expired while untracked, a late light update, or a render/effect racing the timer
    // callback). refreshPendingChoicesTimer() then finds no future expiry to arm, so without
    // an explicit notification the UI keeps its old officialEvalNowMs and stays orange forever.
    // Notify at most once per stale expiry: the notify records the refreshed clock instant, so
    // the synchronous React re-render that follows is silent.
    const clockStale = this.refreshPendingChoicesTimer();
    if (clockStale) this.notify();
  }

  /** Whether complete snapshots for this host are authoritative right now. */
  isHostLive(hostId: string): boolean {
    const connection = this.hosts.get(hostId);
    return Boolean(connection && !connection.stopped && connection.subscriptionOpen && connection.baselineAuthoritative);
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    // R50: every snapshot/live update keeps at most one expiry timer armed for
    // the earliest still-pending card. When it fires it notifies again, so the
    // sidebar re-evaluates with its fresh clock even without an agent_update.
    this.refreshPendingChoicesTimer();
    // RWS-207-T01: every subscriber notification advances the sidebar's evaluation clock to real
    // time; remember the directory instant so already-expired cards do not notify again.
    const notifiedNow = this.now();
    if (typeof notifiedNow === "number" && Number.isFinite(notifiedNow)) {
      this.lastSubscriberClockRefreshAtMs = notifiedNow;
    }
    this.onChange?.();
    for (const listener of [...this.listeners]) {
      // A synchronous listener may dispose the directory for later listeners.
      if (this.disposed) break;
      listener();
    }
  }

  private clearPendingChoicesTimer(): void {
    if (this.pendingChoicesTimer === null) return;
    const handle = this.pendingChoicesTimer;
    this.pendingChoicesTimer = null;
    try {
      this.scheduler.clearTimeout(handle);
    } catch {
      // A broken cancel must not keep a stale pending-choice timer entry.
    }
  }

  /**
   * Re-arms the single expiry timer. Returns true when an open pending card has an expiry at or
   * before the directory's real `now()` that is newer than the last subscriber clock refresh —
   * i.e. the UI's frozen evaluation instant may still classify it as pending. The caller decides
   * whether to notify (setLightStates does; notify itself is already a refresh).
   */
  private refreshPendingChoicesTimer(): boolean {
    this.clearPendingChoicesTimer();
    if (this.disposed || (this.fullStates.size === 0 && this.lightStates.size === 0)) return false;
    const now = this.now();
    if (typeof now !== "number" || !Number.isFinite(now)) return false;
    let earliest: number | null = null;
    let staleEvalClock = false;
    // Expiries strictly newer than the last refreshed subscriber clock. At the first publication
    // every finite positive expiry qualifies, so an already-expired first summary still notifies.
    const refreshedAt = this.lastSubscriberClockRefreshAtMs ?? Number.MIN_SAFE_INTEGER;
    const keys = new Set<string>([...this.fullStates.keys(), ...this.lightStates.keys()]);
    for (const key of keys) {
      const complete = this.fullStates.get(key);
      const light = this.lightStates.get(key);
      const separator = key.indexOf("\u0000");
      const hostId = separator >= 0 ? key.slice(0, separator) : "";
      const connectionLive = hostId.length > 0 ? this.isHostLive(hostId) : false;
      // RWS-01: same authority source as decorateSessionStates. Without any
      // light row (directory-only tests or agents not yet projected) the
      // retained complete snapshot remains the only source, as before.
      const useComplete = Boolean(complete) && (
        !light || isCompleteSnapshotAuthoritative(complete!.updatedAt, light.updatedAt, connectionLive)
      );
      // R147: the single timer takes the earliest still-valid awaiting expiry
      // from the authoritative review source (QA v1 or legacy). Pure blue
      // unread items have no expiry and never arm a timer.
      const expiresAt = useComplete
        ? earliestWorkbenchReviewExpiresAt(complete, now)
        : earliestLightReviewExpiresAt(light, now);
      if (expiresAt !== null && (earliest === null || expiresAt < earliest)) earliest = expiresAt;
      if (!staleEvalClock) {
        // Same authority source, evaluated at the last refreshed clock: the earliest open expiry
        // that was pending at (or arrived after) that refresh. If it has now elapsed, a subscriber
        // still holding the old clock would render it as pending.
        const firstAfterRefresh = useComplete
          ? earliestWorkbenchReviewExpiresAt(complete, refreshedAt)
          : earliestLightReviewExpiresAt(light, refreshedAt);
        if (firstAfterRefresh !== null && firstAfterRefresh <= now) staleEvalClock = true;
      }
    }
    if (earliest === null) return staleEvalClock;
    // Pending requires expiresAt > now, so ceil is at least 1ms. Very distant
    // (still finite) expiry values are clamped to a legal timeout; the wake-up
    // simply re-evaluates and re-arms instead of spinning or firing early.
    const delay = Math.max(1, Math.min(MAX_PENDING_TIMER_DELAY_MS, Math.ceil(earliest - now)));
    let handle: unknown;
    handle = this.scheduler.setTimeout(() => {
      if (this.pendingChoicesTimer !== handle) return;
      this.pendingChoicesTimer = null;
      if (this.disposed) return;
      this.notify();
    }, delay);
    this.pendingChoicesTimer = handle;
    return staleEvalClock;
  }

  private isCurrent(connection: HostConnection, generation: number): boolean {
    return !this.disposed && !connection.stopped && connection.generation === generation && this.hosts.get(connection.hostId) === connection;
  }

  /** True only while `connection`/`generation` is current AND `token` is still its newest baseline. */
  private isCurrentBaseline(connection: HostConnection, generation: number, token: object): boolean {
    return this.isCurrent(connection, generation) && connection.baselineToken === token;
  }

  /** Existing complete-vs-complete rule: an older updatedAt never overwrites newer complete data. */
  private isNewerSnapshot(previous: OfficialAgentSnapshot | undefined, incoming: OfficialAgentSnapshot): boolean {
    if (!previous) return true;
    const incomingMs = updatedAtMs(incoming.updatedAt);
    const previousMs = updatedAtMs(previous.updatedAt);
    return !(incomingMs > 0 && previousMs > 0 && incomingMs < previousMs);
  }

  private clearRetryTimer(hostId: string): void {
    if (!this.retryTimers.has(hostId)) return;
    const handle = this.retryTimers.get(hostId);
    this.retryTimers.delete(hostId);
    try {
      this.scheduler.clearTimeout(handle);
    } catch {
      // A broken cancel must not keep a stale timer entry.
    }
  }

  private connectHost(hostId: string): void {
    if (this.disposed || !this.desiredHostIds.has(hostId) || this.hosts.has(hostId)) return;
    const connection: HostConnection = {
      hostId,
      generation: 0,
      stopped: false,
      subscriptionOpen: false,
      baselineAuthoritative: false,
      unsubscribe: null,
      subscription: null,
      realtimeAgentIds: new Set<string>(),
      observedAgentIds: new Set<string>(),
      sawBaseline: false,
      baselineToken: null,
      receivedInitialSnapshot: false,
    };
    this.hosts.set(hostId, connection);
    void this.startConnection(connection);
  }

  private scheduleRetry(hostId: string): void {
    if (this.disposed || !this.desiredHostIds.has(hostId) || this.hosts.has(hostId) || this.retryTimers.has(hostId)) return;
    const failures = this.consecutiveFailures.get(hostId) ?? 0;
    const delayMs = this.retryDelaysMs[Math.min(failures, this.retryDelaysMs.length - 1)]!;
    this.consecutiveFailures.set(hostId, failures + 1);
    let handle: unknown;
    handle = this.scheduler.setTimeout(() => {
      if (this.retryTimers.get(hostId) !== handle) return;
      this.retryTimers.delete(hostId);
      if (this.disposed || !this.desiredHostIds.has(hostId) || this.hosts.has(hostId)) return;
      this.connectHost(hostId);
    }, delayMs);
    this.retryTimers.set(hostId, handle);
  }

  /**
   * Adds subscriptions for newly online hosts and releases hosts that are no
   * longer desired. This desired set is separate from actual connections:
   * connection failure never removes a host from it, so retries can fire with
   * the online-host list unchanged. Repeated calls are idempotent.
   */
  setOnlineHosts(hostIds: readonly string[]): void {
    if (this.disposed) return;
    const desired = new Set(hostIds.filter((id) => typeof id === "string" && id.length > 0));
    let stoppedLive = false;
    for (const hostId of [...this.desiredHostIds]) {
      if (desired.has(hostId)) continue;
      this.desiredHostIds.delete(hostId);
      this.clearRetryTimer(hostId);
      this.consecutiveFailures.delete(hostId);
      const connection = this.hosts.get(hostId);
      if (connection) {
        // R101 r3: defer the invalidation notify until the whole desired-set
        // transition is consistent, so a synchronous dispose()/setOnlineHosts()
        // inside notify cannot race the remaining loop iterations above.
        const wasLive = this.stopConnection(connection, false);
        if (wasLive) stoppedLive = true;
      }
    }
    for (const hostId of desired) {
      if (!this.desiredHostIds.has(hostId)) {
        this.desiredHostIds.add(hostId);
        this.consecutiveFailures.delete(hostId);
      }
      if (!this.hosts.has(hostId) && !this.retryTimers.has(hostId)) this.connectHost(hostId);
    }
    if (stoppedLive && !this.disposed) this.notify();
  }

  /** Releases transport resources for one actual connection; does not touch desired online state. */
  private stopConnection(connection: HostConnection, notify = true): boolean {
    if (connection.stopped) return false;
    const wasLive = connection.subscriptionOpen || connection.baselineAuthoritative;
    connection.stopped = true;
    connection.subscriptionOpen = false;
    connection.baselineAuthoritative = false;
    connection.generation += 1;
    connection.baselineToken = null;
    const unsubscribe = connection.unsubscribe;
    connection.unsubscribe = null;
    if (unsubscribe) {
      try {
        unsubscribe();
      } catch {
        // A failed observer unsubscribe must not keep the host or its channel alive.
      }
    }
    const subscription = connection.subscription;
    connection.subscription = null;
    if (subscription) {
      try {
        const released = subscription.release();
        if (released && typeof released.catch === "function") released.catch(() => undefined);
      } catch {
        // Release is best effort on an already-broken transport.
      }
    }
    if (this.hosts.get(connection.hostId) === connection) this.hosts.delete(connection.hostId);
    if (wasLive && notify && !this.disposed) this.notify();
    return wasLive;
  }

  /** Invalidates one current connection, releases it, and schedules its single retry if still desired. */
  private failConnection(connection: HostConnection, generation: number): void {
    if (!this.isCurrent(connection, generation)) return;
    const hostId = connection.hostId;
    const wasLive = this.stopConnection(connection, false);
    if (this.disposed) return;
    if (this.desiredHostIds.has(hostId)) this.scheduleRetry(hostId);
    if (wasLive) this.notify();
  }

  private listOptions(subscribe: boolean, cursor?: string): OfficialAgentListOptions {
    return {
      includeBackground: true,
      filter: { includeArchived: false, includeBackground: true },
      page: cursor ? { limit: this.pageLimit, cursor } : { limit: this.pageLimit },
      ...(subscribe ? { subscribe: {} } : {}),
    };
  }

  private async startConnection(connection: HostConnection): Promise<void> {
    const generation = (connection.generation += 1);
    const initialToken = {};
    connection.baselineToken = initialToken;
    const hostId = connection.hostId;
    // R101 r2: only a host that already owns a complete baseline stages atomically.
    // The very first load (never completed) keeps page-by-page incremental display.
    const staged = this.completeBaselineHostIds.has(hostId);
    try {
      const client = this.getClient(hostId);
      const first = await client.agents.list(this.listOptions(true));
      if (!this.isCurrent(connection, generation)) {
        if (first.subscription) {
          try {
            void first.subscription.release().catch(() => undefined);
          } catch {
            // Already-released stale transport.
          }
        }
        return;
      }
      const subscription = first.subscription;
      if (!subscription) throw new Error(`agents.list subscription missing for ${hostId}`);
      connection.subscription = subscription;
      // R140 R2: the transport subscription is now held and may deliver
      // realtime updates, but this generation becomes authoritative only after
      // every cursor page has been read and committed in runBaseline below.
      connection.subscriptionOpen = true;
      connection.baselineAuthoritative = false;
      const unsubscribe = subscription.subscribe({
        snapshot: (snapshot) => {
          if (!this.isCurrent(connection, generation)) return;
          // Never fall back to the stale first-page payload when entries are absent.
          if (!Array.isArray(snapshot?.entries)) return;
          if (!connection.receivedInitialSnapshot) {
            // The cached first snapshot is owned by startConnection below (same first payload).
            connection.receivedInitialSnapshot = true;
            return;
          }
          // R101: the owned subscription survived a silent transport reconnect and
          // delivered a fresh authoritative baseline through the same observer.
          this.beginSnapshotBaseline(connection, generation, snapshot.entries, snapshot.pageInfo);
        },
        update: (message) => {
          if (!this.isCurrent(connection, generation)) return;
          this.applyUpdate(connection, message);
        },
        error: () => {
          this.failConnection(connection, generation);
        },
      });
      if (!this.isCurrent(connection, generation)) {
        try {
          unsubscribe();
        } catch {
          // Subscription already failed synchronously.
        }
        return;
      }
      connection.unsubscribe = unsubscribe;
      // First loads keep the existing early notification (the subscription is
      // open and incremental pages follow). A staged rebuild/retry of a host
      // that already owns a complete baseline publishes only on commit or
      // failure, so a held-but-uncommitted subscription is never rendered as
      // authoritative.
      if (!staged) this.notify();
      // R101 r3: a synchronous onChange/listener may have disposed this directory
      // or replaced/stopped this connection inside notify().
      if (!this.isCurrentBaseline(connection, generation, initialToken)) return;
      await this.runBaseline(connection, generation, initialToken, first.entries, first.pageInfo, staged);
    } catch {
      // A page rejection from a superseded baseline generation is stale noise:
      // it must never invalidate the newer generation that now owns the connection.
      if (!this.isCurrentBaseline(connection, generation, initialToken)) return;
      this.failConnection(connection, generation);
    }
  }

  /**
   * R101: second or later snapshot on the SAME owned subscription.
   *
   * Host 0.22.4 keeps the subscription handle across a silent transport
   * disconnect and re-delivers a fresh full snapshot when it reconnects
   * (`@getpaseo/client/dist/connection/owned.js` disconnected/restore/deliver).
   * It is a new baseline generation on the same connection: reset this
   * generation's realtime/observed sets and run the shared baseline driver.
   * A host that already completed a baseline stages atomically; a host that
   * never completed one keeps incremental page display.
   */
  private beginSnapshotBaseline(
    connection: HostConnection,
    generation: number,
    entries: readonly OfficialAgentListEntry[],
    pageInfo: OfficialAgentPageInfo | undefined,
  ): void {
    if (!this.isCurrent(connection, generation)) return;
    const token = {};
    connection.baselineToken = token;
    // R140 R2: a new generation on the same subscription is not authoritative
    // until its own pagination pass commits; the previous committed baseline
    // stays in fullStates as the fallback while this flag is false.
    connection.baselineAuthoritative = false;
    connection.realtimeAgentIds = new Set<string>();
    connection.observedAgentIds = new Set<string>();
    const staged = this.completeBaselineHostIds.has(connection.hostId);
    void this.runBaseline(connection, generation, token, entries, pageInfo, staged);
  }

  private stageAgent(staged: Map<string, OfficialAgentSnapshot>, agent: OfficialAgentSnapshot): void {
    if (!this.isNewerSnapshot(staged.get(agent.id), agent)) return;
    staged.set(agent.id, agent);
  }

  /** Realtime ids of this generation always win over a stale cursor page body. */
  private stagePageEntries(connection: HostConnection, staged: Map<string, OfficialAgentSnapshot>, entries: readonly OfficialAgentListEntry[]): void {
    for (const entry of entries) {
      const agent = entry?.agent;
      if (!agent || typeof agent.id !== "string" || !agent.id) continue;
      if (connection.realtimeAgentIds.has(agent.id)) continue;
      connection.observedAgentIds.add(agent.id);
      this.stageAgent(staged, agent);
    }
  }

  /**
   * The ONE pagination driver shared by first load, silent reconnect, backoff
   * retry and error-triggered rebuild.
   *
   * - `staged === true` (the host already has a complete baseline): snapshot +
   *   every cursor page are staged privately; only after all pages succeed is
   *   the host state replaced atomically (one notify). Any failure discards the
   *   staged map and keeps the old complete baseline intact.
   * - `staged === false` (first open, never completed): snapshot/pages apply
   *   incrementally so the sidebar does not wait for all pages; absence is
   *   cleaned only after every page succeeded, which is when the host records
   *   its first complete baseline. A mid-load failure leaves the partial rows
   *   visible, invalidates the connection and retries incrementally, because
   *   the host still owns no complete baseline.
   *
   * Realtime updates/removes during any generation apply immediately to
   * `fullStates`; staged pages skip ids in this generation's realtime set and
   * the atomic commit takes their live value. After every await (and in catch)
   * the baseline token is checked: late success or rejection from an older
   * generation is discarded without touching state, timers, notifications or
   * the newer connection.
   */
  private async runBaseline(
    connection: HostConnection,
    generation: number,
    token: object,
    entries: readonly OfficialAgentListEntry[] | undefined,
    initialPageInfo: OfficialAgentPageInfo | undefined,
    staged: boolean,
  ): Promise<void> {
    const hostId = connection.hostId;
    const stagedEntries = staged ? new Map<string, OfficialAgentSnapshot>() : null;
    try {
      // R101 r3: never write to a disposed/superseded generation, even if called
      // synchronously after a notify() that re-entered dispose() or setOnlineHosts().
      if (!this.isCurrentBaseline(connection, generation, token)) return;
      if (!Array.isArray(entries)) throw new Error(`agents.list snapshot entries missing for ${hostId}`);
      const snapshotEntries: readonly OfficialAgentListEntry[] = entries;
      connection.sawBaseline = true;
      if (stagedEntries) {
        for (const entry of snapshotEntries) {
          const agent = entry?.agent;
          if (!agent || typeof agent.id !== "string" || !agent.id) continue;
          connection.observedAgentIds.add(agent.id);
          this.stageAgent(stagedEntries, agent);
        }
      } else {
        this.applySnapshotEntries(connection, snapshotEntries);
        // applySnapshotEntries() may notify synchronously; re-check before touching anything else.
        if (!this.isCurrentBaseline(connection, generation, token)) return;
      }
      let pageInfo = initialPageInfo;
      let pages = 1;
      while (pageInfo?.hasMore) {
        if (!this.isCurrentBaseline(connection, generation, token)) return;
        if (!pageInfo.nextCursor) throw new Error(`agents.list page cursor missing for ${hostId}`);
        if (pages >= MAX_PAGES_PER_REBUILD) throw new Error(`agents.list page limit exceeded for ${hostId}`);
        const page = await this.getClient(hostId).agents.list(this.listOptions(false, pageInfo.nextCursor));
        // Late results from a superseded generation are discarded without touching state, timers or newer generations.
        if (!this.isCurrentBaseline(connection, generation, token)) return;
        if (!Array.isArray(page.entries)) throw new Error(`agents.list page entries missing for ${hostId}`);
        if (stagedEntries) this.stagePageEntries(connection, stagedEntries, page.entries);
        else {
          this.applyPageEntries(connection, page.entries);
          // applyPageEntries() may notify synchronously; stop if the directory/connection changed underneath us.
          if (!this.isCurrentBaseline(connection, generation, token)) return;
        }
        pageInfo = page.pageInfo;
        pages += 1;
      }
      if (!this.isCurrentBaseline(connection, generation, token)) return;
      // R140 R2: every page of this generation is now present. Mark authority
      // only at this point, before the atomic publish/cleanup notification so
      // subscribers observe the new baseline and its authority together.
      connection.baselineAuthoritative = true;
      let published = false;
      if (stagedEntries) {
        // Complete rebuild success: replace the whole host in one atomic publish.
        published = this.commitRebaseline(connection, stagedEntries);
      } else if (connection.sawBaseline) {
        // First complete baseline success: only now remove rows absent from the new directory.
        published = this.cleanupAbsentSnapshots(hostId, connection.observedAgentIds);
      }
      // commitRebaseline()/cleanupAbsentSnapshots() may notify synchronously and the
      // callback may dispose() or offline/replace this host. Only a still-current
      // generation may record completion bookkeeping.
      if (!this.isCurrentBaseline(connection, generation, token)) return;
      // Authority itself is a visible change: if the commit did not already
      // notify (identical data / nothing absent), publish it exactly once.
      if (!published) this.notify();
      if (!this.isCurrentBaseline(connection, generation, token)) return;
      this.completeBaselineHostIds.add(hostId);
      this.consecutiveFailures.delete(hostId);
    } catch {
      // A rejected page from an older generation is stale noise, not a failure of the current connection.
      if (!this.isCurrentBaseline(connection, generation, token)) return;
      this.failConnection(connection, generation);
    }
  }

  /** Atomically replaces one host's complete snapshots with the finished baseline generation. */
  private commitRebaseline(connection: HostConnection, staged: ReadonlyMap<string, OfficialAgentSnapshot>): boolean {
    const hostId = connection.hostId;
    const prefix = `${hostId}\u0000`;
    const finalStates = new Map<string, OfficialAgentSnapshot>();
    for (const [id, agent] of staged) {
      if (connection.realtimeAgentIds.has(id)) continue;
      finalStates.set(id, agent);
    }
    for (const id of connection.realtimeAgentIds) {
      // Realtime upserts/removes were already applied to fullStates during pagination:
      // an upsert's latest value is kept; a remove leaves no entry, so the stale page cannot revive it.
      const realtime = this.fullStates.get(agentStateKey(hostId, id));
      if (realtime) finalStates.set(id, realtime);
    }
    let changed = false;
    for (const key of [...this.fullStates.keys()]) {
      if (!key.startsWith(prefix)) continue;
      const agentId = key.slice(prefix.length);
      if (finalStates.has(agentId)) continue;
      this.fullStates.delete(key);
      changed = true;
    }
    for (const [id, agent] of finalStates) {
      const key = agentStateKey(hostId, id);
      if (this.fullStates.get(key) !== agent) {
        this.fullStates.set(key, agent);
        changed = true;
      }
    }
    if (changed) this.notify();
    return changed;
  }

  private upsert(hostId: string, agent: OfficialAgentSnapshot): boolean {
    if (!agent || typeof agent.id !== "string" || !agent.id) return false;
    const key = agentStateKey(hostId, agent.id);
    const previous = this.fullStates.get(key);
    if (!this.isNewerSnapshot(previous, agent)) return false;
    this.fullStates.set(key, agent);
    return true;
  }

  /** First/complete subscription snapshot baseline. Missing entries are ignored by the caller. */
  private applySnapshotEntries(connection: HostConnection, entries: readonly OfficialAgentListEntry[]): void {
    connection.sawBaseline = true;
    let changed = false;
    for (const entry of entries) {
      const agent = entry?.agent;
      if (!agent || typeof agent.id !== "string" || !agent.id) continue;
      // Never let an older snapshot body overwrite a realtime update received on this connection.
      if (connection.realtimeAgentIds.has(agent.id)) continue;
      connection.observedAgentIds.add(agent.id);
      if (this.upsert(connection.hostId, agent)) changed = true;
    }
    if (changed) this.notify();
  }

  /** Cursor pages can arrive after realtime updates; ids touched live after establishment always win. */
  private applyPageEntries(connection: HostConnection, entries: readonly OfficialAgentListEntry[]): void {
    let changed = false;
    for (const entry of entries) {
      const agent = entry?.agent;
      if (!agent || typeof agent.id !== "string" || !agent.id) continue;
      if (connection.realtimeAgentIds.has(agent.id)) continue;
      connection.observedAgentIds.add(agent.id);
      if (this.upsert(connection.hostId, agent)) changed = true;
    }
    if (changed) this.notify();
  }

  private cleanupAbsentSnapshots(hostId: string, observedAgentIds: ReadonlySet<string>): boolean {
    const prefix = `${hostId}\u0000`;
    let removed = false;
    for (const key of [...this.fullStates.keys()]) {
      if (!key.startsWith(prefix)) continue;
      const agentId = key.slice(prefix.length);
      if (observedAgentIds.has(agentId)) continue;
      this.fullStates.delete(key);
      removed = true;
    }
    if (removed) this.notify();
    return removed;
  }

  private applyUpdate(connection: HostConnection, message: OfficialAgentSubscriptionMessage): void {
    if (!message || message.type !== "agent_update") return;
    const payload = message.payload;
    if (!payload || typeof payload !== "object") return;
    if (payload.kind === "upsert" && payload.agent) {
      if (typeof payload.agent.id !== "string" || !payload.agent.id) return;
      connection.realtimeAgentIds.add(payload.agent.id);
      connection.observedAgentIds.add(payload.agent.id);
      if (this.upsert(connection.hostId, payload.agent)) this.notify();
      return;
    }
    if (payload.kind === "remove" && typeof payload.agentId === "string" && payload.agentId) {
      connection.realtimeAgentIds.add(payload.agentId);
      connection.observedAgentIds.delete(payload.agentId);
      if (this.fullStates.delete(agentStateKey(connection.hostId, payload.agentId))) this.notify();
    }
  }

  /** Cancels retries and releases every subscription (component unmount). Snapshots are dropped with the instance. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearPendingChoicesTimer();
    for (const hostId of [...this.retryTimers.keys()]) this.clearRetryTimer(hostId);
    this.retryTimers.clear();
    this.consecutiveFailures.clear();
    this.desiredHostIds.clear();
    for (const connection of [...this.hosts.values()]) this.stopConnection(connection, false);
    this.hosts.clear();
    this.fullStates.clear();
    this.completeBaselineHostIds.clear();
    this.lightStates.clear();
    this.listeners.clear();
  }
}
