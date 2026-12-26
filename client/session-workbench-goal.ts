/**
 * R140 R5 (242-A2 audit) — display-only projection of session-workbench's
 * durable goal document (`agent.metadata["session-workbench-goal"]`).
 *
 * The workbench owns and writes the goal engine; this module only mirrors the
 * read-only "active unstalled goal" predicate used by paseo-island-reporter
 * (`server/classify.ts#readActiveUnstalledGoal`, v0.1.26, parity reference
 * checked against session-workbench v0.7.4 goal contracts). It never writes
 * metadata, never runs a goal engine and never invents stop/retry decisions.
 *
 * Display contract:
 *   - an active, unarchived, unpaused, unobstructed/unexpired goal is active;
 *   - paused / terminal obstruction / stalled / exhausted loop / malformed
 *     pending intent / retryPlan past its 1h orphan grace / confirmed intent
 *     past its 30s confirmation window -> null (never shown as running);
 *   - the sidebar only uses this as a post-layer on official `attention` or
 *     `done` + idle buckets; official needs_input / failed / waiting / running
 *     buckets are never replaced by the goal projection.
 *
 * Pure, zero-dependency TypeScript usable by the client bundle, React Native
 * and `node --test` (no DOM/window access).
 */
export const SESSION_WORKBENCH_GOAL_METADATA_KEY = "session-workbench-goal";

/** Constants mirrored from session-workbench v0.7.4 goal contract (contracts.ts/runtime.ts). */
export const GOAL_RETRY_PLAN_STALE_GRACE_MS = 3_600_000;
export const GOAL_CONFIRMATION_WINDOW_MS = 30_000;
const GOAL_STOP_REASONS: ReadonlySet<string> = new Set([
  "user_stopped", "user_paused", "turn_failed", "network_timeout", "process_exit", "max_continuations",
  "no_progress", "send_failed", "delivery_unknown", "agent_error", "quota_wait", "relay_missed",
  "native_loop_lost", "unrecoverable", "too_frequent", "retry_exhausted", "unknown",
]);
const GOAL_TERMINAL_STOP_REASONS: ReadonlySet<string> = new Set([
  "user_stopped", "no_progress", "unrecoverable", "too_frequent", "retry_exhausted",
]);
const GOAL_RETRY_MODES: ReadonlySet<string> = new Set(["transient", "quota_reset", "quota_unknown"]);

export type ActiveGoalLoopState = "running" | "waiting" | "resuming";

export interface ActiveUnstalledGoal {
  readonly loopState: ActiveGoalLoopState | null;
}

export type GoalLoopSnapshotState = ActiveGoalLoopState | "stalled";
export type GoalLastTurnOutcome = "completed" | "failed" | "canceled";

/**
 * Compact, JSON-safe facts needed to re-evaluate readActiveUnstalledGoal at a
 * later render clock. No goal text, rationale, history, provider/model or any
 * other raw metadata is copied into the light session-group wire.
 */
export interface GoalActivityFacts {
  readonly v: 1;
  readonly loopState: GoalLoopSnapshotState | null;
  readonly maxContinuations: number | null;
  readonly continuationCount: number | null;
  readonly lastTurn: GoalLastTurnOutcome | null;
  readonly interruptedBySwitch: boolean;
  readonly hasObstruction: boolean;
  readonly obstructionReason: string | null;
  readonly retryPlanAt: number | null;
  readonly continuationIntentValid: boolean;
  readonly continuationIntentSentAt: number | null;
  readonly continuationIntentPresent: boolean;
  readonly switchRelayPresent: boolean;
  readonly malformedPendingIntent: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function isBoundedText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max;
}

/** Island parity: valid retryPlan requires the real persisted plan shape. */
function isValidRetryPlan(value: unknown): value is { at: number } {
  if (!isRecord(value)) return false;
  return isBoundedText(value.id, 240)
    && isNonNegativeInteger(value.at)
    && typeof value.reason === "string" && GOAL_STOP_REASONS.has(value.reason)
    && isPositiveInteger(value.failures)
    && isNonNegativeInteger(value.firstFailureAt)
    && typeof value.mode === "string" && GOAL_RETRY_MODES.has(value.mode);
}

/** Island parity: sentAt omitted = written but not yet confirmed; still a valid resuming intent. */
function isValidContinuationIntent(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (!isBoundedText(value.key, 300)) return false;
  if (!(value.turnId === null || typeof value.turnId === "string")) return false;
  if (!isNonNegativeInteger(value.at)) return false;
  if (value.sentAt !== undefined && !isNonNegativeInteger(value.sentAt)) return false;
  if (value.messageId !== undefined && !isBoundedText(value.messageId, 400)) return false;
  return true;
}

function extractFacts(goal: Record<string, unknown>): GoalActivityFacts {
  const obstruction = goal.obstruction;
  const obstructionReason = isRecord(obstruction) && typeof obstruction.reason === "string" ? obstruction.reason : null;
  const loop = goal.loop;
  let loopState: GoalLoopSnapshotState | null = null;
  if (isRecord(loop)) {
    const state = loop.state;
    if (state === "running" || state === "waiting" || state === "resuming" || state === "stalled") loopState = state;
  }
  const lastTurnRecord = isRecord(goal.lastTurn) ? goal.lastTurn : null;
  const rawOutcome = lastTurnRecord?.outcome;
  const lastTurn: GoalLastTurnOutcome | null = rawOutcome === "completed" || rawOutcome === "failed" || rawOutcome === "canceled"
    ? rawOutcome
    : null;
  const intent = goal.continuationIntent;
  const intentValid = isValidContinuationIntent(intent);
  const intentRecord = isRecord(intent) ? intent : null;
  // Island R57 third-round E/T5: a messageId-only pending intent (crashed d472)
  // without text/action is delivery_unknown, never resuming.
  const malformedPendingIntent = intentRecord !== null
    && intentRecord.sentAt === undefined
    && typeof intentRecord.messageId === "string" && intentRecord.messageId.length > 0
    && (typeof intentRecord.text !== "string" || intentRecord.text.length === 0 || typeof intentRecord.action !== "string");
  return {
    v: 1,
    loopState,
    maxContinuations: isNonNegativeInteger(goal.maxContinuations) ? goal.maxContinuations : null,
    continuationCount: isNonNegativeInteger(goal.continuationCount) ? goal.continuationCount : null,
    lastTurn,
    interruptedBySwitch: lastTurnRecord?.interruptedBySwitch === true,
    hasObstruction: obstruction != null,
    obstructionReason,
    retryPlanAt: isValidRetryPlan(goal.retryPlan) ? goal.retryPlan.at : null,
    continuationIntentValid: intentValid,
    continuationIntentSentAt: intentValid && isRecord(intent) && typeof intent.sentAt === "number" ? intent.sentAt : null,
    continuationIntentPresent: intent != null,
    switchRelayPresent: goal.switchRelay != null,
    malformedPendingIntent,
  };
}

function factsFromMetadata(metadata: unknown): GoalActivityFacts | null {
  if (!isRecord(metadata)) return null;
  const goal = metadata[SESSION_WORKBENCH_GOAL_METADATA_KEY];
  if (!isRecord(goal)) return null;
  if (goal.active !== true || goal.archivedAt != null) return null;
  if (goal.paused === true) return null;
  return extractFacts(goal);
}

/** Shared pure evaluation; mirrors island readActiveUnstalledGoal ordering exactly. */
export function evaluateGoalActivity(facts: GoalActivityFacts, now: number = Date.now()): ActiveUnstalledGoal | null {
  const obstructionReason = facts.obstructionReason;
  if (obstructionReason !== null && GOAL_TERMINAL_STOP_REASONS.has(obstructionReason)) return null;
  if (obstructionReason === "delivery_unknown") return null;
  let legacyLoopState: ActiveGoalLoopState | null = null;
  if (facts.loopState === "running") {
    // Old loop running@max is stale: workbench treats it as unknown/no auto-run.
    if (facts.maxContinuations !== null && facts.continuationCount !== null && facts.continuationCount >= facts.maxContinuations) return null;
    legacyLoopState = "running";
  } else if (facts.loopState === "stalled") {
    return null;
  } else if (facts.loopState === "waiting" || facts.loopState === "resuming") {
    legacyLoopState = facts.loopState;
  }
  if (facts.malformedPendingIntent) return null;
  // Confirmed intent beyond the 30s workbench confirmation window -> status unknown, release.
  if (facts.continuationIntentValid && facts.continuationIntentSentAt !== null
    && now - facts.continuationIntentSentAt >= GOAL_CONFIRMATION_WINDOW_MS) return null;
  // Retry already authorized/sent after a failed turn -> resuming.
  if (facts.lastTurn === "failed" && facts.continuationIntentValid) return { loopState: "resuming" };
  // Valid persisted retryPlan wins over a non-terminal obstruction; stale orphan plans release after 1h grace.
  if (facts.retryPlanAt !== null) {
    if (now - facts.retryPlanAt > GOAL_RETRY_PLAN_STALE_GRACE_MS) return null;
    return { loopState: "waiting" };
  }
  if (facts.hasObstruction) return null;
  if (facts.lastTurn === "canceled" || facts.lastTurn === "failed") {
    return facts.interruptedBySwitch ? { loopState: "resuming" } : null;
  }
  if (facts.lastTurn === "completed") {
    const continuationPending = facts.interruptedBySwitch || facts.continuationIntentPresent || facts.switchRelayPresent;
    return { loopState: continuationPending ? "resuming" : "waiting" };
  }
  return { loopState: legacyLoopState };
}

/** Complete-snapshot / raw agent metadata entry point. Never throws on malformed metadata. */
export function readActiveUnstalledGoal(agent: { readonly metadata?: unknown }, now: number = Date.now()): ActiveUnstalledGoal | null {
  try {
    const facts = factsFromMetadata(agent?.metadata);
    return facts ? evaluateGoalActivity(facts, now) : null;
  } catch {
    return null;
  }
}

/** Encode-time extraction for the light wire: null when no potentially active goal is present. */
export function extractGoalActivity(metadata: unknown): GoalActivityFacts | null {
  try {
    return factsFromMetadata(metadata);
  } catch {
    return null;
  }
}

const FACTS_KEYS: ReadonlySet<string> = new Set([
  "v", "loopState", "maxContinuations", "continuationCount", "lastTurn", "interruptedBySwitch",
  "hasObstruction", "obstructionReason", "retryPlanAt", "continuationIntentValid",
  "continuationIntentSentAt", "continuationIntentPresent", "switchRelayPresent", "malformedPendingIntent",
]);

/** Decode-time validation of a wire goalActivity summary (forged/malformed -> null, fail-closed). */
export function parseGoalActivityFacts(value: unknown): GoalActivityFacts | null {
  if (!isRecord(value)) return null;
  for (const key of Object.keys(value)) if (!FACTS_KEYS.has(key)) return null;
  if (Object.keys(value).length !== FACTS_KEYS.size) return null;
  if (value.v !== 1) return null;
  if (value.loopState !== null && value.loopState !== "running" && value.loopState !== "waiting" && value.loopState !== "resuming" && value.loopState !== "stalled") return null;
  if (value.maxContinuations !== null && !isNonNegativeInteger(value.maxContinuations)) return null;
  if (value.continuationCount !== null && !isNonNegativeInteger(value.continuationCount)) return null;
  if (value.lastTurn !== null && value.lastTurn !== "completed" && value.lastTurn !== "failed" && value.lastTurn !== "canceled") return null;
  if (typeof value.interruptedBySwitch !== "boolean") return null;
  if (typeof value.hasObstruction !== "boolean") return null;
  if (value.obstructionReason !== null && typeof value.obstructionReason !== "string") return null;
  if (value.retryPlanAt !== null && !isNonNegativeInteger(value.retryPlanAt)) return null;
  if (typeof value.continuationIntentValid !== "boolean") return null;
  if (value.continuationIntentSentAt !== null && !isNonNegativeInteger(value.continuationIntentSentAt)) return null;
  if (typeof value.continuationIntentPresent !== "boolean") return null;
  if (typeof value.switchRelayPresent !== "boolean") return null;
  if (typeof value.malformedPendingIntent !== "boolean") return null;
  return Object.freeze({
    v: 1,
    loopState: value.loopState as GoalLoopSnapshotState | null,
    maxContinuations: value.maxContinuations as number | null,
    continuationCount: value.continuationCount as number | null,
    lastTurn: value.lastTurn as GoalLastTurnOutcome | null,
    interruptedBySwitch: value.interruptedBySwitch,
    hasObstruction: value.hasObstruction,
    obstructionReason: value.obstructionReason as string | null,
    retryPlanAt: value.retryPlanAt as number | null,
    continuationIntentValid: value.continuationIntentValid,
    continuationIntentSentAt: value.continuationIntentSentAt as number | null,
    continuationIntentPresent: value.continuationIntentPresent,
    switchRelayPresent: value.switchRelayPresent,
    malformedPendingIntent: value.malformedPendingIntent,
  });
}
