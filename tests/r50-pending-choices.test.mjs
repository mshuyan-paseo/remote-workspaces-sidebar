/**
 * R50 / dispatch 186 — sidebar consumes the authoritative session-workbench
 * pending-user-choices metadata from complete PaseoAgent snapshots.
 *
 * Contract authority: session-workbench/shared/choices.ts (R50, dispatch 158/186):
 *   metadata["session-workbench-choices"] = choices doc
 *   pending card := submission == null && resolved == null && finite expiresAt > now
 * The sidebar adds no seventh state: a pending top-level session is promoted to
 * the official highest orange bucket `needs_input`, and naturally rolls out
 * through every count, glyph, workspace indicator, grouping and sort.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as official from "../client/official-agent-state.ts";
import * as sessionModel from "../client/session-model.ts";
import * as treeModel from "../client/tree-model.ts";

const KEY = "session-workbench-choices";
const NOW = Date.parse("2026-12-24T12:00:00.000Z");
const iso = (ms) => new Date(ms).toISOString();
const refKey = (hostId, id) => JSON.stringify([hostId, id]);
const agentRef = (hostId, id) => ({ kind: "agent", key: refKey(hostId, id), hostId, id });
const wsRef = (hostId, id) => ({ kind: "workspace", key: refKey(hostId, id), hostId, id });

function card(over = {}) {
  return {
    cardId: "card-1",
    inputKey: "确认发布",
    title: "确认发布",
    mode: "multi",
    allowNote: false,
    groups: [],
    items: [{ id: "yes", label: "继续" }],
    actions: [{ id: "submit", label: "提交", kind: "primary", submitsSelections: true }],
    createdAt: NOW - 60_000,
    expiresAt: NOW + 60_000,
    submission: null,
    resolved: null,
    ...over,
  };
}
function doc(over = {}, agentId = "agent-1") {
  return {
    version: 1,
    agentId,
    nextSeq: 2,
    archivedAt: null,
    updatedAt: NOW - 60_000,
    cards: { "card-1": card() },
    ...over,
  };
}
function metadataWith(docValue) {
  return { [KEY]: docValue };
}
// R140 R1: session-workbench choices docs are owner-scoped. Older R50
// authority/timer tests below exercise other fields with the historical
// default fixture owner "agent-1"; stamp that sentinel to the snapshot's own
// id so those fixtures remain valid owned docs. Explicit non-default owners
// are never rewritten (foreign-owner rejection is covered by R140 R1 tests).
function ownedMetadataFor(id, metadata) {
  if (typeof id !== "string" || id.length === 0) return metadata;
  if (typeof metadata !== "object" || metadata === null || Array.isArray(metadata)) return metadata;
  if (!Object.prototype.hasOwnProperty.call(metadata, KEY)) return metadata;
  try {
    const docValue = metadata[KEY];
    if (typeof docValue !== "object" || docValue === null || Array.isArray(docValue)) return metadata;
    if (docValue.agentId !== "agent-1" || id === "agent-1") return metadata;
    return { ...metadata, [KEY]: { ...docValue, agentId: id } };
  } catch {
    return metadata;
  }
}
function completeAgent(id, extra = {}) {
  const agent = {
    id,
    status: "running",
    updatedAt: iso(NOW),
    createdAt: iso(NOW - 60_000),
    waitingOn: null,
    backgroundWork: { count: 0, runningCount: 0, heartbeatCount: 0 },
    pendingPermissions: [],
    requiresAttention: false,
    attentionReason: null,
    archivedAt: null,
    background: false,
    title: id,
    metadata: metadataWith(doc({}, id)),
    ...extra,
  };
  agent.metadata = ownedMetadataFor(id, agent.metadata);
  return agent;
}
/** Real public light snapshot fed through the plugin's own encode/decode projection. */
function lightAgent(hostId, workspaceId, id, extra = {}) {
  const agent = {
    ref: agentRef(hostId, id),
    hostId,
    workspace: wsRef(hostId, workspaceId),
    parentAgent: null,
    id,
    workspaceId,
    provider: "dsh",
    status: "idle",
    backgroundWork: { count: 0 },
    background: false,
    createdAt: iso(NOW - 600_000),
    updatedAt: iso(NOW - 60_000),
    lastActivityAt: iso(NOW - 60_000),
    title: id,
    cwd: "/work/example",
    model: null,
    currentModeId: null,
    thinkingOptionId: null,
    requiresAttention: false,
    attentionReason: null,
    parentAgentId: null,
    labels: {},
    metadata: {},
    ...extra,
  };
  agent.metadata = ownedMetadataFor(id, agent.metadata);
  return agent;
}
function toRows(agents) {
  return agents.map((agent) => {
    const group = sessionModel.encodeSessionGroup(agent);
    const row = sessionModel.decodeSessionSnapshot(group.title);
    assert.ok(row, `encoded ${agent.id} decodes`);
    return row;
  });
}
function rowWith(agent, extra = {}) {
  return { ...toRows([agent])[0], ...extra };
}

function wireDocValidation() {
  assert.equal(official.SESSION_WORKBENCH_CHOICES_METADATA_KEY, KEY, "exclusive metadata key");
  assert.equal(sessionModel.SESSION_WORKBENCH_CHOICES_METADATA_KEY, KEY, "session-model re-exports the same key");
  assert.equal(typeof official.hasPendingUserChoices, "function", "official-agent-state exports hasPendingUserChoices");
  assert.equal(official.hasPendingUserChoices, sessionModel.hasPendingUserChoices, "one shared pure predicate");
}

test("R50 contract: metadata key and hasPendingUserChoices defensive document validation", () => {
  wireDocValidation();
  const pending = official.hasPendingUserChoices;
  assert.equal(pending(completeAgent("ok"), NOW), true, "one unsubmitted, unresolved, unexpired card is pending");
  // R140 R1: strict workbench v0.7.4 schema — archivedAt is a required
  // nullable nonnegative integer; only explicit null means "not archived".
  assert.equal(pending(completeAgent("ok", { metadata: metadataWith(doc({ archivedAt: null })) }), NOW), true, "archivedAt === null is active");
  assert.equal(pending(completeAgent("ok", { metadata: metadataWith(doc({ archivedAt: undefined })) }), NOW), false, "archivedAt undefined fails the strict schema (fail-closed)");

  // Complete snapshot shape and metadata container.
  for (const [name, value] of [
    ["null snapshot", null],
    ["undefined snapshot", undefined],
    ["string snapshot", "agent"],
    ["number snapshot", 42],
  ]) assert.equal(pending(value, NOW), false, `${name} fails closed`);
  for (const [name, metadata] of [
    ["metadata missing", undefined],
    ["metadata null", null],
    ["metadata string", "garbage"],
    ["metadata number", 7],
    ["metadata array", [doc()]],
  ]) assert.equal(pending(completeAgent("a", { metadata }), NOW), false, `${name} is not a record`);
  const inherited = Object.create({ [KEY]: doc() });
  inherited.own = true;
  assert.equal(pending(completeAgent("a", { metadata: inherited }), NOW), false, "prototype-inherited metadata key never counts");
  assert.equal(pending(completeAgent("a", { metadata: {} }), NOW), false, "absent key is not pending");
  assert.equal(pending(completeAgent("a", { metadata: { "session-workbench-choices-v2": doc() } }), NOW), false, "only the exclusive key is read");
  const throwingMetadata = {};
  Object.defineProperty(throwingMetadata, KEY, { enumerable: true, get() { throw new Error("damaged metadata"); } });
  assert.equal(pending(completeAgent("a", { metadata: throwingMetadata }), NOW), false, "a throwing metadata getter degrades instead of crashing");

  // choices doc container.
  for (const [name, value] of [
    ["doc null", null],
    ["doc undefined", undefined],
    ["doc string", "garbage"],
    ["doc number", 3],
    ["doc boolean", true],
    ["doc array", [doc()]],
  ]) assert.equal(pending(completeAgent("a", { metadata: metadataWith(value) }), NOW), false, `${name} is not a document object`);
  for (const archivedAt of [0, 1, NOW - 1, NOW, iso(NOW), "archived", undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(pending(completeAgent("a", { metadata: metadataWith(doc({ archivedAt })) }), NOW), false, `archivedAt=${String(archivedAt)} is archived, never pending`);
  }

  // cards container and card entries.
  for (const [name, cards] of [
    ["cards missing", undefined],
    ["cards null", null],
    ["cards array", [card()]],
    ["cards string", "garbage"],
    ["cards number", 1],
    ["cards empty", {}],
  ]) assert.equal(pending(completeAgent("a", { metadata: metadataWith(doc({ cards })) }), NOW), false, `${name} has no pending card`);
  for (const [name, cards] of [
    ["null card", { a: null }],
    ["string card", { a: "garbage" }],
    ["number card", { a: 1 }],
    ["array card", { a: [card()] }],
    ["array-valued cards mixed with a real pending card", { bad: [card()], good: card() }],
  ]) {
    // R140 R1: ANY malformed card rejects the whole document, including a
    // valid pending card mixed with a damaged sibling (no loose per-card scan).
    assert.equal(pending(completeAgent("a", { metadata: metadataWith(doc({ cards })) }), NOW), false, `${name}: any damaged entry rejects the whole document`);
  }
  const throwingCards = { get x() { throw new Error("damaged cards"); } };
  assert.equal(pending(completeAgent("a", { metadata: metadataWith({ archivedAt: null, cards: throwingCards }) }), NOW), false, "a throwing cards getter degrades instead of crashing");

  // Card field predicates: submitted (even sendFailed), resolved/withdrawn, expired or malformed expiry.
  const cases = [
    ["submission object", { submission: { action: "submit", selectedIds: ["yes"], messageId: "m", submittedAt: NOW - 1, sendFailed: false } }, false],
    ["sendFailed submission", { submission: { action: "submit", selectedIds: ["yes"], messageId: "m", submittedAt: NOW - 1, sendFailed: true } }, false],
    ["empty submission object still counts as submitted", { submission: {} }, false],
    ["resolved withdrawn", { resolved: { at: NOW - 1, reason: "withdrawn" } }, false],
    ["resolved answered_in_chat", { resolved: { at: NOW - 1, reason: "answered_in_chat" } }, false],
    ["resolved superseded + unsubmitted", { resolved: { at: NOW - 1, reason: "superseded" } }, false],
    ["resolved empty object still resolved", { resolved: {} }, false],
    ["expiresAt === now", { expiresAt: NOW }, false],
    ["expiresAt in the past", { expiresAt: NOW - 1 }, false],
    ["expiresAt string", { expiresAt: String(NOW + 60_000) }, false],
    ["expiresAt null", { expiresAt: null }, false],
    ["expiresAt missing", { expiresAt: undefined }, false],
    ["expiresAt NaN", { expiresAt: Number.NaN }, false],
    ["expiresAt +Infinity", { expiresAt: Number.POSITIVE_INFINITY }, false],
    ["expiresAt -Infinity", { expiresAt: Number.NEGATIVE_INFINITY }, false],
    ["expiresAt one millisecond in the future", { expiresAt: NOW + 1 }, true],
    ["plain pending", {}, true],
  ];
  for (const [name, cardOverride, expected] of cases) {
    const value = official.hasPendingUserChoices(completeAgent("a", { metadata: metadataWith(doc({ cards: { c: card(cardOverride) } })) }), NOW);
    assert.equal(value, expected, `${name}: expected ${expected}`);
  }
  assert.equal(pending(completeAgent("a", { metadata: metadataWith(doc({ cards: { a: card({ cardId: "a", submission: { action: "submit", selectedIds: ["yes"], messageId: "m", submittedAt: NOW, sendFailed: false } }), b: card({ cardId: "b", resolved: { at: NOW, reason: "withdrawn" } }) } })) }), NOW), false, "all cards validly submitted/resolved is not pending");
  assert.equal(pending(completeAgent("a", { metadata: metadataWith(doc({ cards: { a: card({ expiresAt: NOW }), b: card() } })) }), NOW), true, "one expired card does not hide another active pending card");

  // Session-level guards: archived or closed snapshots never count.
  assert.equal(pending(completeAgent("a", { status: "closed" }), NOW), false, "closed official lifecycle is excluded");
  assert.equal(pending(completeAgent("a", { archivedAt: iso(NOW - 10) }), NOW), false, "archived agent snapshot is excluded");
  for (const status of ["running", "idle", "error", "initializing"]) {
    assert.equal(pending(completeAgent("a", { status }), NOW), true, `status=${status} is eligible when not archived/closed`);
  }
  // now must be a usable finite clock; NaN cannot satisfy expiresAt > now.
  assert.equal(pending(completeAgent("a"), Number.NaN), false, "NaN now never promotes");
});

test("R50 contract: earliestExpiresAt is the smallest expiry among active pending cards only", () => {
  wireDocValidation();
  assert.equal(typeof official.pendingUserChoicesStatus, "function", "official-agent-state exports pendingUserChoicesStatus");
  assert.equal(typeof official.earliestPendingUserChoicesExpiresAt, "function", "official-agent-state exports earliestPendingUserChoicesExpiresAt");
  const status = official.pendingUserChoicesStatus;
  const earliest = official.earliestPendingUserChoicesExpiresAt;
  const cards = {
    submittedEarlier: card({ cardId: "submitted", expiresAt: NOW + 1000, submission: { action: "submit", selectedIds: [], messageId: "m", submittedAt: NOW, sendFailed: true } }),
    resolvedEarlier: card({ cardId: "resolved", expiresAt: NOW + 1500, resolved: { at: NOW, reason: "withdrawn" } }),
    expiredEarlier: card({ cardId: "expired", expiresAt: NOW - 1000 }),
    later: card({ cardId: "later", expiresAt: NOW + 9000 }),
    earliest: card({ cardId: "earliest", expiresAt: NOW + 4000 }),
  };
  const snap = completeAgent("multi", { metadata: metadataWith(doc({ cards })) });
  assert.deepEqual(status(snap, NOW), { pending: true, count: 2, earliestExpiresAt: NOW + 4000 });
  assert.equal(earliest(snap, NOW), NOW + 4000, "valid submitted/resolved/expired cards never drive the timer");
  // R140 R1: a corrupt sibling card invalidates the whole document instead
  // of being skipped while other cards still drive the timer.
  const corruptMixed = completeAgent("multi", { metadata: metadataWith(doc({ cards: { ...cards, corruptLater: card({ cardId: "corrupt", expiresAt: "soon" }) } })) });
  assert.equal(earliest(corruptMixed, NOW), null, "malformed mixed document drives no timer");
  const atBoundary = NOW + 4000;
  assert.deepEqual(status(snap, atBoundary), { pending: true, count: 1, earliestExpiresAt: NOW + 9000 }, "the earliest expiry leaves exactly at expiresAt === now");
  assert.deepEqual(status(snap, NOW + 9000), { pending: false, count: 0, earliestExpiresAt: null }, "all expired means no timer");
  assert.equal(earliest(snap, NOW + 9000), null);
  assert.equal(earliest(completeAgent("none", { metadata: {} }), NOW), null);
});

test("R50 model: every underlying unified state is promoted to needs_confirm while QA pending and restores its underlying state after", () => {
  wireDocValidation();
  const cases = [
    ["running", { status: "running" }, "running", "运行中"],
    ["waiting waitingOn>0", { status: "idle", waitingOn: 2 }, "waiting", "等待中"],
    ["attention finished unread", { status: "idle", requiresAttention: true, attentionReason: "finished" }, "needs_review", "待查看"],
    ["done idle", { status: "idle" }, "done", "已完成"],
    ["failed error", { status: "error", requiresAttention: true, attentionReason: "error" }, "error", "出错"],
    ["already needs_input approval", { status: "running", pendingPermissions: [{ id: "p1" }] }, "needs_confirm", "待确认"],
  ];
  for (const [name, officialPatch, baseBucket, baseLabel] of cases) {
    const complete = completeAgent("agent-x", { ...officialPatch, metadata: metadataWith(doc()) });
    const light = lightAgent("h1", "w1", "agent-x", {
      status: complete.status,
      requiresAttention: complete.requiresAttention,
      attentionReason: complete.attentionReason,
      backgroundWork: { count: 0 },
      title: name,
    });
    const row = toRows([light])[0];
    const states = new Map([[official.agentStateKey("h1", "agent-x"), complete]]);
    // Control: without pending metadata the official function is untouched.
    const controlComplete = { ...complete, metadata: {} };
    const [control] = sessionModel.decorateSessionStates([row], new Map([[official.agentStateKey("h1", "agent-x"), controlComplete]]), undefined, NOW);
    assert.equal(sessionModel.sessionStateBucket(control), baseBucket, `${name}: control keeps official bucket`);
    assert.equal(sessionModel.sessionStatusLabel(control), baseLabel, `${name}: control keeps official label`);

    const [promoted] = sessionModel.decorateSessionStates([row], states, undefined, NOW);
    assert.equal(sessionModel.sessionStateBucket(promoted), "needs_confirm", `${name}: pending choices promotes to unified needs_confirm`);
    assert.equal(sessionModel.sessionStatusLabel(promoted), "待确认", `${name}: accessible label uses the unified needs_confirm wording`);
    assert.equal(sessionModel.sessionIsListed(promoted), true, `${name}: promoted rows are listed (native done included)`);
    const summary = sessionModel.summarizeSessions([promoted]);
    assert.equal(summary.total, 1);
    assert.equal(summary.active, 1, `${name}: promoted session counts as active`);
    assert.equal(summary.leadKind, "needs_confirm", `${name}: summary lead is unified needs_confirm`);
    assert.equal(summary.state, "needs_confirm");
    assert.equal(summary.running, 0, `${name}: running count follows the effective bucket only`);
    assert.equal(summary.idle, 0, `${name}: a promoted native done row is no longer idle`);

    // Clearing conditions restore exactly the original official bucket.
    const clears = {
      "submission sendFailed:true": { ...complete, metadata: metadataWith(doc({ cards: { c: card({ cardId: "c", submission: { action: "submit", selectedIds: ["yes"], messageId: "m", submittedAt: NOW, sendFailed: true } }) } }, "agent-x")) },
      "resolved withdrawn": { ...complete, metadata: metadataWith(doc({ cards: { c: card({ cardId: "c", resolved: { at: NOW, reason: "withdrawn" } }) } }, "agent-x")) },
      "expired at now": { ...complete, metadata: metadataWith(doc({ cards: { c: card({ cardId: "c", expiresAt: NOW }) } }, "agent-x")) },
      "doc archived": { ...complete, metadata: metadataWith(doc({ archivedAt: NOW }, "agent-x")) },
    };
    for (const [clearName, clearedComplete] of Object.entries(clears)) {
      const [restored] = sessionModel.decorateSessionStates([row], new Map([[official.agentStateKey("h1", "agent-x"), clearedComplete]]), undefined, NOW);
      assert.equal(sessionModel.sessionStateBucket(restored), baseBucket, `${name} / ${clearName}: restores official ${baseBucket}`);
      assert.equal(sessionModel.sessionStatusLabel(restored), baseLabel, `${name} / ${clearName}: restores official label`);
    }
    // Advancing the clock past expiresAt restores without any new agent payload.
    const [expiredByTime] = sessionModel.decorateSessionStates([row], states, undefined, NOW + 60_000);
    assert.equal(sessionModel.sessionStateBucket(expiredByTime), baseBucket, `${name}: expiry at expiresAt restores official ${baseBucket}`);
  }
  // Closed is excluded by the contract even when a damaged document still has a pending card.
  const closedComplete = completeAgent("closed", { status: "closed", metadata: metadataWith(doc()) });
  const closedLight = lightAgent("h1", "w1", "closed", { status: "closed", title: "closed" });
  const [closedRow] = sessionModel.decorateSessionStates(
    toRows([closedLight]),
    new Map([[official.agentStateKey("h1", "closed"), closedComplete]]),
    undefined,
    NOW,
  );
  assert.equal(sessionModel.sessionStateBucket(closedRow), "done", "closed snapshots never promote even with pending-looking metadata");
});

test("R50 model: buildSessionIndex promotes top-level rows, rolls summaries and trees up, and drops pending children at the R72 source", () => {
  wireDocValidation();
  const pending = (id, patch) => completeAgent(id, { metadata: metadataWith(doc()), ...patch });
  const runningLight = lightAgent("h1", "w-mixed", "run", { status: "running", lastActivityAt: iso(NOW - 1000) });
  const waitingLight = lightAgent("h1", "w-mixed", "wait", { status: "idle", lastActivityAt: iso(NOW - 2000) });
  const attentionLight = lightAgent("h1", "w-mixed", "attn", { status: "idle", requiresAttention: true, attentionReason: "finished", lastActivityAt: iso(NOW - 3000) });
  const doneLight = lightAgent("h1", "w-mixed", "done", { status: "idle", lastActivityAt: iso(NOW - 4000) });
  const controlLight = lightAgent("h1", "w-mixed", "control", { status: "running", lastActivityAt: iso(NOW - 5000) });
  const rows = toRows([runningLight, waitingLight, attentionLight, doneLight, controlLight]);
  const states = new Map([
    [official.agentStateKey("h1", "run"), pending("run", { status: "running" })],
    [official.agentStateKey("h1", "wait"), pending("wait", { status: "idle", waitingOn: 2 })],
    [official.agentStateKey("h1", "attn"), pending("attn", { status: "idle", requiresAttention: true, attentionReason: "finished" })],
    [official.agentStateKey("h1", "done"), pending("done", { status: "idle" })],
    [official.agentStateKey("h1", "control"), completeAgent("control", { status: "running", metadata: {} })],
  ]);
  const index = sessionModel.buildSessionIndex(rows, { showBackgroundSessions: false, searchTerms: [], fullAgentStates: states, nowMs: NOW });
  const view = index.views.get(refKey("h1", "w-mixed"));
  assert.ok(view, "top-level workspace has a view");
  assert.deepEqual(view.summaryAll, { total: 5, running: 1, active: 5, leadKind: "needs_confirm", state: "needs_confirm", idle: 0 }, "four promoted rows + control running: all active, only control counts running, no idle left");
  assert.deepEqual(view.visibleRows.map((row) => [row.id, sessionModel.sessionStateBucket(row)]), [
    ["run", "needs_confirm"], ["wait", "needs_confirm"], ["attn", "needs_confirm"], ["done", "needs_confirm"], ["control", "running"],
  ]);
  assert.deepEqual(view.listedTree.roots.map((node) => node.row.id), ["run", "wait", "attn", "done", "control"], "promoted native done is listed in priority order; needs_confirm leads");
  assert.equal(view.withIdleTree, view.listedTree, "no idle rows remain so the additive idle tree is the same tree");
  assert.equal(view.unlistedIdle, 0);
  assert.equal(view.summaryMatched, view.summaryAll);

  // Advancing now without new payloads expires only the pending metadata and restores native buckets.
  const expiredIndex = sessionModel.buildSessionIndex(rows, { showBackgroundSessions: false, searchTerms: [], fullAgentStates: states, nowMs: NOW + 60_000 }, index.cache);
  const expiredView = expiredIndex.views.get(refKey("h1", "w-mixed"));
  assert.deepEqual(expiredView.summaryAll, { total: 5, running: 2, active: 4, leadKind: "running", state: "running", idle: 1 }, "after expiry unified running/waiting/needs_review/done return (all but done are active)");
  assert.deepEqual(expiredView.listedTree.roots.map((node) => node.row.id), ["run", "control", "wait", "attn"], "native done leaves the default list again");
  assert.ok(expiredView.unlistedIdle === 1);

  // Child isolation: pending metadata on children never reaches any workspace view, count or glyph.
  const parentLight = lightAgent("h1", "w-parent", "parent", { status: "running" });
  const childLight = lightAgent("h1", "w-parent", "child", { status: "running", parentAgent: agentRef("h1", "parent") });
  const orphanChildLight = lightAgent("h1", "w-child-only", "orphan-child", { status: "running", parentAgentId: "remote-parent" });
  const childRows = toRows([parentLight, childLight, orphanChildLight]);
  const childStates = new Map([
    [official.agentStateKey("h1", "parent"), completeAgent("parent", { status: "running", metadata: {} })],
    [official.agentStateKey("h1", "child"), pending("child", { status: "running" })],
    [official.agentStateKey("h1", "orphan-child"), pending("orphan-child", { status: "running" })],
  ]);
  const childIndex = sessionModel.buildSessionIndex(childRows, { showBackgroundSessions: false, searchTerms: [], fullAgentStates: childStates, nowMs: NOW });
  const parentView = childIndex.views.get(refKey("h1", "w-parent"));
  assert.deepEqual(parentView.visibleRows.map((row) => row.id), ["parent"], "pending child is absent from visibleRows");
  assert.deepEqual(parentView.summaryAll, { total: 1, running: 1, active: 1, leadKind: "running", state: "running", idle: 0 }, "pending child never promotes its parent workspace to needs_confirm");
  assert.equal(parentView.listedTree.roots[0].row.id, "parent");
  assert.equal(sessionModel.sessionStateBucket(parentView.listedTree.roots[0].row), "running", "top-level running parent stays running");
  assert.equal(childIndex.views.has(refKey("h1", "w-child-only")), false, "a workspace with only a pending child is not listed or counted at all");
});

test("R50/R165 workspace indicator: the shared aggregate summary state drives the effective indicator for glyph, grouping and running-first sort", () => {
  assert.equal(typeof treeModel.effectiveWorkspaceIndicator, "function", "tree-model exports the single effective workspace indicator rule");
  const effective = treeModel.effectiveWorkspaceIndicator;
  assert.equal(effective("running", { state: "needs_confirm" }), "needs_confirm", "pending-QA aggregate upgrades any native indicator");
  assert.equal(effective("done", { state: "needs_confirm" }), "needs_confirm");
  assert.equal(effective("waiting", { state: "needs_confirm" }), "needs_confirm");
  assert.equal(effective("attention", { state: "needs_confirm" }), "needs_confirm");
  assert.equal(effective("failed", { state: "needs_confirm" }), "needs_confirm");
  assert.equal(effective("running", { state: "running" }), "running");
  assert.equal(effective("done", { state: "error" }), "error", "any unified aggregate state is authoritative, not only confirmation");
  assert.equal(effective("running", { state: "done" }), "done", "an all-done aggregate overrides a stale native running indicator");
  assert.equal(effective("attention", { state: "needs_review" }), "needs_review");
  assert.equal(effective("running", { state: "waiting" }), "waiting");
  assert.equal(effective("waiting", null), "waiting");
  assert.equal(effective("waiting", undefined), "waiting");

  const projectRef = { kind: "project", key: refKey("h1", "p1"), hostId: "h1", id: "p1" };
  const workspace = (id, indicator, lastPromptAt, extra = {}) => ({
    ref: wsRef("h1", id), hostId: "h1", project: projectRef, id, indicator, name: id, title: id,
    pinnedAt: null, createdAt: iso(NOW - 600_000), lastPromptAt: iso(lastPromptAt), statusEnteredAt: null,
    ...extra,
  });
  const pendingIndicator = workspace("pending-done", "done", NOW - 600_000);
  const controlRunning = workspace("control-running", "running", NOW - 1000);
  const summaries = new Map([
    [pendingIndicator.ref.key, { total: 1, running: 0, active: 1, leadKind: "needs_confirm", state: "needs_confirm", idle: 0 }],
    [controlRunning.ref.key, { total: 1, running: 1, active: 1, leadKind: "running", state: "running", idle: 0 }],
  ]);
  const resolveIndicator = (ws) => effective(ws.indicator, summaries.get(ws.ref.key));
  assert.equal(resolveIndicator(pendingIndicator), "needs_confirm");
  assert.equal(resolveIndicator(controlRunning), "running");

  // Grouping: project meta, status group and active-project header all use the effective indicator.
  const keys = treeModel.workspaceGroupKeys(pendingIndicator, resolveIndicator);
  const byKey = new Map(keys.map((entry) => [entry.key, entry.title]));
  assert.equal(byKey.get(`project:${projectRef.key}`), JSON.stringify({ hostId: "h1", indicator: "needs_confirm", latestAt: Date.parse(iso(NOW - 600_000)) }), "project group metadata carries effective needs_confirm for the header glyph");
  assert.equal(byKey.get("status:needs_confirm"), "needs_confirm", "status group is needs_confirm");
  assert.equal(byKey.has("status:done"), false, "native done status group is not used while promoted");
  assert.equal(byKey.get(`active-project:${projectRef.key}:needs_confirm`), "needs_confirm", "project header severity group upgrades");
  const controlKeys = new Map(treeModel.workspaceGroupKeys(controlRunning, resolveIndicator).map((entry) => [entry.key, entry.title]));
  assert.equal(controlKeys.get("status:running"), "running");

  // Running-first sort: pending native done outranks a newer native running workspace.
  const prefs = { sort: "recent", direction: "desc", runningFirst: true };
  assert.ok(treeModel.compareWorkspaceSnapshots(pendingIndicator, controlRunning, prefs, resolveIndicator) < 0, "pending workspace sorts first under 运行优先");
  assert.ok(treeModel.compareWorkspaceSnapshots(controlRunning, pendingIndicator, prefs, resolveIndicator) > 0);
  assert.ok(treeModel.compareWorkspaceSnapshots(controlRunning, pendingIndicator, prefs) < 0, "without the resolver native semantics remain unchanged");

  // Host-tree assembly: project header indicator follows active project severity; status sections consume effective status groups.
  const grouped = treeModel.workspaceGroupKeys(pendingIndicator, resolveIndicator).concat(treeModel.workspaceGroupKeys(controlRunning, resolveIndicator));
  // Simulate the store's group merge by key in insertion order: project groups
  // get each workspace ref, status groups only non-pinned workspaces,
  // active-project groups active workspaces.
  void grouped;
  const groups = new Map();
  const add = (entry, ref) => {
    if (!groups.has(entry.key)) groups.set(entry.key, { key: entry.key, title: entry.title, color: null, items: [] });
    groups.get(entry.key).items.push(ref);
  };
  for (const ws of [pendingIndicator, controlRunning]) {
    for (const entry of treeModel.workspaceGroupKeys(ws, resolveIndicator)) add(entry, ws.ref);
  }
  const partitioned = treeModel.partitionWorkspaceGroups([...groups.values()]);
  assert.deepEqual(partitioned.pinnedRefs, []);
  assert.deepEqual(partitioned.statusGroups.map((group) => [group.key, group.items.map((item) => item.id)]), [["needs_confirm", ["pending-done"]], ["running", ["control-running"]]]);
  const statusSections = treeModel.assembleStatusSections({ statusGroups: partitioned.statusGroups, workspaceSessionSummaries: summaries });
  assert.deepEqual(statusSections.map((section) => [section.indicator, section.label, section.workspaceRefs.map((ref) => ref.id)]), [["needs_confirm", "待确认", ["pending-done"]], ["running", "运行中", ["control-running"]]]);
  assert.equal(statusSections[0].sessionSummary.leadKind, "needs_confirm");
  const hostTree = treeModel.assembleHostTree({
    hosts: [{ serverId: "h1", label: "主机一", status: "online" }],
    allProjectRefs: [projectRef],
    matchingProjectRefs: [],
    workspaceGroups: partitioned.workspaceGroups,
    projectIndicatorGroups: partitioned.projectIndicatorGroups,
    searchTerms: [],
    workspaceSessionSummaries: summaries,
  });
  const projectSection = hostTree[0].projects[0];
  assert.equal(projectSection.indicator, "needs_confirm", "project header glyph upgrades to needs_confirm when a member workspace leads with needs_confirm");
  assert.deepEqual(projectSection.sessionSummary, { total: 2, running: 1, active: 2, leadKind: "needs_confirm", state: "needs_confirm", idle: 0 });
  assert.deepEqual(hostTree[0].sessionSummary, projectSection.sessionSummary, "host header count inherits orange needs_input lead");
});

// ---------------------------------------------------------------------------
// Directory-owned single expiry timer (fake scheduler + injectable clock).
// ---------------------------------------------------------------------------
const flush = async () => {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
};
function createFakeClock(start) {
  let now = start;
  let nextId = 0;
  let cleared = 0;
  const pending = new Map();
  return {
    now: () => now,
    scheduler: {
      setTimeout(callback, delayMs) {
        nextId += 1;
        pending.set(nextId, { callback, delayMs });
        return nextId;
      },
      clearTimeout(handle) {
        if (pending.delete(handle)) cleared += 1;
      },
    },
    advance(ms) { now += ms; },
    pendingDelays() { return [...pending.values()].map((task) => task.delayMs); },
    pendingCount() { return pending.size; },
    async runNext() {
      const next = pending.entries().next().value;
      if (!next) throw new Error("no pending timer");
      const [id, task] = next;
      pending.delete(id);
      await task.callback();
      await flush();
      return task.delayMs;
    },
  };
}
function createFakeHost(serverId, initialAgents) {
  let current = initialAgents.map((agent) => ({ ...agent }));
  let activeObserver = null;
  let released = 0;
  const host = {
    serverId,
    released: () => released,
    failActive() { activeObserver?.error?.(new Error("complete directory degraded")); },
    pushUpsert(agent) { activeObserver?.update({ type: "agent_update", payload: { kind: "upsert", agent, subscriptionId: "sub" } }); },
    pushRemove(agentId) { activeObserver?.update({ type: "agent_update", payload: { kind: "remove", agentId, subscriptionId: "sub" } }); },
    api: {
      agents: {
        list: async (options = {}) => {
          const entries = current.map((agent) => ({ agent, project: null }));
          const pageInfo = { hasMore: false, nextCursor: null, prevCursor: null, totalCount: entries.length };
          if (!options.subscribe) return { requestId: "page", entries, pageInfo };
          const subscription = {
            subscriptionId: "sub-1",
            subscribe(observer) {
              activeObserver = observer;
              observer.snapshot({ requestId: "snap", subscriptionId: "sub-1", entries, pageInfo });
              return () => { if (activeObserver === observer) activeObserver = null; };
            },
            release: async () => {
              released += 1;
              activeObserver = null;
            },
          };
          return { requestId: "snap", subscriptionId: "sub-1", entries, pageInfo, subscription };
        },
      },
    },
  };
  return host;
}

test("R50 directory: one lightweight expiry timer re-evaluates at earliest pending expiry, follows updates and is cleared on dispose", async () => {
  assert.equal(typeof official.OfficialAgentStateDirectory, "function");
  const clock = createFakeClock(NOW);
  const agentA = completeAgent("a", { metadata: metadataWith(doc({ cards: { a: card({ cardId: "a", expiresAt: NOW + 5000 }) } })) });
  const agentB = completeAgent("b", { metadata: {} });
  const host = createFakeHost("h1", [agentA, agentB]);
  const directory = new official.OfficialAgentStateDirectory({
    getClient: () => host.api,
    scheduler: clock.scheduler,
    now: clock.now,
  });
  let notifications = 0;
  directory.subscribe(() => { notifications += 1; });
  directory.setOnlineHosts(["h1"]);
  await flush();
  assert.equal(directory.states.size, 2, "both complete snapshots stored");
  assert.deepEqual(clock.pendingDelays(), [5000], "one single timer is armed for the earliest active pending expiry");

  // A later live upsert introduces an earlier expiry and replaces the same single timer.
  const bUntil3000 = { ...agentB, updatedAt: iso(NOW + 10), metadata: metadataWith(doc({ cards: { b: card({ cardId: "b", expiresAt: NOW + 3000 }) } }, "b")) };
  host.pushUpsert(bUntil3000);
  assert.deepEqual(clock.pendingDelays(), [3000], "earliest expiry wins and the previous timer is cleared");
  assert.equal(clock.pendingCount(), 1, "still exactly one pending-choice timer");

  // Resolving B re-arms for A only.
  const bResolved = { ...bUntil3000, updatedAt: iso(NOW + 20), metadata: metadataWith(doc({ cards: { b: card({ cardId: "b", expiresAt: NOW + 3000, resolved: { at: NOW + 20, reason: "answered_in_chat" } }) } }, "b")) };
  host.pushUpsert(bResolved);
  assert.deepEqual(clock.pendingDelays(), [5000], "resolved card no longer drives the timer");

  // Reintroduce B pending with an earlier expiry, then let time pass without any agent_update.
  const bPendingAgain = { ...agentB, updatedAt: iso(NOW + 30), metadata: metadataWith(doc({ cards: { b: card({ cardId: "b", expiresAt: NOW + 2000 }) } }, "b")) };
  host.pushUpsert(bPendingAgain);
  assert.deepEqual(clock.pendingDelays(), [2000]);
  assert.equal(official.hasPendingUserChoices(directory.states.get(official.agentStateKey("h1", "b")), NOW + 2000), false, "at the boundary B is expired");
  assert.equal(official.hasPendingUserChoices(directory.states.get(official.agentStateKey("h1", "a")), NOW + 2000), true, "A is still pending");
  const beforeExpiryNotifications = notifications;
  clock.advance(2000);
  const firedDelay = await clock.runNext();
  assert.equal(firedDelay, 2000, "timer fires exactly at B's expiresAt");
  assert.ok(notifications > beforeExpiryNotifications, "expiry notifies subscribers so React re-evaluates without any agent_update");
  assert.deepEqual(clock.pendingDelays(), [3000], "after B auto-expires the one timer is re-armed for the next earliest pending (A)");
  assert.equal(directory.states.get(official.agentStateKey("h1", "b")).metadata, bPendingAgain.metadata, "no payload was rewritten; expiry is evaluated at read time");

  // Advance to A's expiry: no timer remains once nothing is pending.
  clock.advance(3000);
  const notificationsBeforeSecond = notifications;
  assert.equal(await clock.runNext(), 3000);
  assert.ok(notifications > notificationsBeforeSecond, "last pending expiry notifies subscribers again");
  assert.equal(clock.pendingCount(), 0, "no timer is left armed when no pending card remains");
  assert.equal(official.hasPendingUserChoices(directory.states.get(official.agentStateKey("h1", "a")), NOW + 5000), false);

  // A new live pending document arms a fresh timer; dispose clears it and releases the subscription.
  const cPending = completeAgent("c", { updatedAt: iso(NOW + 5000), metadata: metadataWith(doc({ cards: { c: card({ cardId: "c", expiresAt: NOW + 50_000 }) } })) });
  host.pushUpsert(cPending);
  assert.deepEqual(clock.pendingDelays(), [45_000], "new pending metadata after expiry arms one new timer");
  const clearedBeforeDispose = clock.cleared ?? 0;
  directory.dispose();
  assert.equal(clock.pendingCount(), 0, "dispose cancels the pending-choice timer (no leak)");
  assert.equal(host.released(), 1, "dispose still releases the subscription");
  assert.equal(directory.states.size, 0);
  void clearedBeforeDispose;

  // Removing a pending agent live also clears its timer.
  const clock2 = createFakeClock(NOW);
  const host2 = createFakeHost("h1", [completeAgent("only", { metadata: metadataWith(doc({ cards: { c: card({ expiresAt: NOW + 7000 }) } })) })]);
  const directory2 = new official.OfficialAgentStateDirectory({ getClient: () => host2.api, scheduler: clock2.scheduler, now: clock2.now });
  directory2.setOnlineHosts(["h1"]);
  await flush();
  assert.deepEqual(clock2.pendingDelays(), [7000]);
  host2.pushRemove("only");
  assert.equal(clock2.pendingCount(), 0, "removing the last pending snapshot cancels the timer");
  directory2.dispose();
});

test("R50 directory: very distant finite expiry is clamped to a valid timeout and rescheduled without hot-spin", async () => {
  assert.equal(typeof official.OfficialAgentStateDirectory, "function");
  const clock = createFakeClock(NOW);
  const distant = NOW + 5_000_000_000; // far beyond 2^31-1 ms; must not overflow setTimeout into an immediate loop
  const host = createFakeHost("h1", [completeAgent("far", { metadata: metadataWith(doc({ cards: { far: card({ expiresAt: distant }) } })) })]);
  const directory = new official.OfficialAgentStateDirectory({ getClient: () => host.api, scheduler: clock.scheduler, now: clock.now });
  directory.setOnlineHosts(["h1"]);
  await flush();
  const delays = clock.pendingDelays();
  assert.equal(delays.length, 1, "one timer only");
  assert.ok(delays[0] > 0 && delays[0] <= 2_147_483_647, `clamped delay is a legal timeout (${delays[0]})`);
  // Firing the clamped timer without the clock advancing keeps it pending and re-arms, never dropping orange early.
  const notificationsBefore = clock.pendingCount();
  await clock.runNext();
  assert.equal(official.hasPendingUserChoices(directory.states.get(official.agentStateKey("h1", "far")), clock.now()), true);
  assert.equal(clock.pendingCount(), notificationsBefore, "still exactly one timer after a clamped wake-up");
  assert.ok(clock.pendingDelays()[0] > 0, "re-armed delay stays positive");
  directory.dispose();
  assert.equal(clock.pendingCount(), 0);
});

// ---------------------------------------------------------------------------
// RWS-01 (dispatch 207-B): light wire summary + one shared authority source.
// ---------------------------------------------------------------------------
test("RWS-01 model: encodeSessionGroup carries only a read-only pending summary derived from the real light PluginAgentSnapshot metadata", () => {
  const light = lightAgent("h1", "w1", "a", {
    status: "running",
    updatedAt: iso(NOW + 1000),
    metadata: metadataWith(doc({ cards: { a: card({ expiresAt: NOW + 60_000 }) } })),
  });
  const group = sessionModel.encodeSessionGroup(light);
  const wire = JSON.parse(group.title);
  assert.deepEqual(wire.pendingChoices, { expiresAt: [NOW + 60_000] }, "the light wire carries the pending-choice expiry summary");
  assert.equal(wire.metadata, undefined, "the raw host metadata document is not copied into the wire");
  assert.equal(group.title.includes("确认下一步"), false, "the read-only summary contains no card title/items/actions payload");
  const row = sessionModel.decodeSessionSnapshot(group.title);
  assert.deepEqual(row.pendingChoices, { expiresAt: [NOW + 60_000] });
  assert.equal(official.pendingUserChoicesStatusFromSummary(row.pendingChoices, NOW).pending, true);
  assert.equal(official.pendingUserChoicesStatusFromSummary(row.pendingChoices, NOW + 60_000).pending, false, "expiry is evaluated at read time");

  const resolved = lightAgent("h1", "w1", "a", {
    status: "running",
    updatedAt: iso(NOW + 2000),
    metadata: metadataWith(doc({ cards: { a: card({ submission: { action: "submit", sendFailed: true } }) } })),
  });
  const resolvedRow = toRows([resolved])[0];
  assert.equal(resolvedRow.pendingChoices, undefined, "submitted/resolved cards leave no pending summary");
  const expired = lightAgent("h1", "w1", "a", {
    status: "running",
    updatedAt: iso(NOW + 2000),
    metadata: metadataWith(doc({ cards: { a: card({ expiresAt: "not-a-number" }) } })),
  });
  assert.equal(toRows([expired])[0].pendingChoices, undefined, "malformed expiry yields no summary");
  const archivedDoc = lightAgent("h1", "w1", "a", {
    status: "running",
    metadata: metadataWith(doc({ archivedAt: NOW })),
  });
  assert.equal(toRows([archivedDoc])[0].pendingChoices, undefined, "archived choices doc yields no summary");
  const closed = lightAgent("h1", "w1", "a", { status: "closed", metadata: metadataWith(doc()) });
  assert.equal(toRows([closed])[0].pendingChoices, undefined, "closed sessions yield no summary");
  for (const [name, metadata] of [
    ["missing metadata", undefined],
    ["non-record metadata", "garbage"],
    ["throwing metadata", Object.defineProperty({}, KEY, { enumerable: true, get() { throw new Error("damaged"); } })],
  ]) {
    const agent = lightAgent("h1", "w1", "a", { metadata });
    assert.equal(toRows([agent])[0].pendingChoices, undefined, `${name} fails closed`);
  }
  // Malformed summary in a decoded wire is ignored (fail-closed), never crashes or promotes.
  for (const bogus of [{}, { expiresAt: "soon" }, { expiresAt: [1, "x"] }, { expiresAt: [Number.NaN] }, "garbage", [NOW + 1]]) {
    // R147: strip the valid legacy workbenchReview projection so this case exercises only the malformed R140 pendingChoices summary.
    const forged = sessionModel.decodeSessionSnapshot(JSON.stringify({ ...wire, pendingChoices: bogus, workbenchReview: null }));
    assert.equal(forged.pendingChoices, undefined, `malformed pendingChoices ${JSON.stringify(bogus)} is ignored`);
    assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([forged], null, new Set(), NOW)[0]), "running", "forged summary never invents orange");
  }
});

test("RWS-01 model: official bucket and R50 promotion share one useComplete authority — stale complete never overrides newer light state, light-only pending promotes and expires", () => {
  const key = official.agentStateKey("h1", "s");
  const live = new Set(["h1"]);
  const invalid = new Set();
  const staleComplete = completeAgent("s", {
    status: "running",
    updatedAt: iso(NOW),
    metadata: metadataWith(doc({ cards: { c: card({ expiresAt: NOW + 60_000 }) } })),
  });
  const stateMap = new Map([[key, staleComplete]]);
  const submittedMeta = metadataWith(doc({ cards: { c: card({ expiresAt: NOW + 60_000, submission: { action: "submit", sendFailed: true } }) } }));
  const resolvedMeta = metadataWith(doc({ cards: { c: card({ expiresAt: NOW + 60_000, resolved: { at: NOW, reason: "withdrawn" } }) } }));
  const lightWith = (extra = {}) => toRows([lightAgent("h1", "w1", "s", { status: "running", updatedAt: iso(NOW + 1000), metadata: submittedMeta, ...extra })])[0];
  const decorate = (row, states, liveHostIds, now = NOW + 1000) => sessionModel.decorateSessionStates([row], states, liveHostIds, now)[0];

  // Live complete connection stays authoritative even when light is newer (R9-fix invariant preserved).
  assert.equal(sessionModel.sessionStateBucket(decorate(lightWith(), stateMap, live)), "needs_confirm", "live complete is authoritative for both the base bucket and unified promotion");
  // Invalid connection + newer light submitted/resolved: stale complete pending must not re-promote.
  assert.equal(sessionModel.sessionStateBucket(decorate(lightWith(), stateMap, invalid)), "running", "newer light submission clears orange instead of being overwritten by stale complete pending");
  assert.equal(sessionModel.sessionStateBucket(decorate(lightWith({ metadata: resolvedMeta }), stateMap, invalid)), "running", "newer light withdrawal clears orange");
  assert.equal(sessionModel.sessionStateBucket(decorate(lightWith({ status: "closed", metadata: resolvedMeta }), stateMap, invalid)), "done", "newer closed light row follows reduced official bucket, never stale pending");
  // Equal or older light data cannot override the retained complete snapshot.
  assert.equal(sessionModel.sessionStateBucket(decorate(lightWith({ updatedAt: iso(NOW), metadata: submittedMeta }), stateMap, invalid)), "needs_confirm", "equal updatedAt → complete not older → complete still authoritative");
  assert.equal(sessionModel.sessionStateBucket(decorate(lightWith({ updatedAt: iso(NOW - 500), metadata: submittedMeta }), stateMap, invalid)), "needs_confirm", "older light cannot override newer complete");
  // Stale complete without pending + newer light pending: light summary promotes.
  const staleNonPending = { ...staleComplete, metadata: {} };
  const pendingLight = lightWith({ metadata: metadataWith(doc({ cards: { c: card({ expiresAt: NOW + 60_000 }) } })) });
  assert.equal(sessionModel.sessionStateBucket(decorate(pendingLight, new Map([[key, staleNonPending]]), invalid, NOW + 1000)), "needs_confirm", "newer light pending promotes while stale complete has no pending metadata");
  assert.equal(sessionModel.sessionStateBucket(decorate(pendingLight, new Map([[key, staleNonPending]]), invalid, NOW + 60_000)), "running", "light summary expiry restores the reduced official bucket without any complete update");
  // Missing complete snapshot at all: the light summary still promotes/expires on its own.
  assert.equal(sessionModel.sessionStateBucket(decorate(pendingLight, null, invalid, NOW + 1000)), "needs_confirm", "light-only pending promotes when complete data is absent");
  assert.equal(sessionModel.sessionStateBucket(decorate(pendingLight, new Map(), invalid, NOW + 1000)), "needs_confirm", "light-only pending promotes when complete map lacks the agent");
  assert.equal(sessionModel.sessionStateBucket(decorate(pendingLight, null, invalid, NOW + 60_000)), "running", "light-only pending expires at its own expiresAt");
  // Newer complete without pending stays authoritative over an older light pending row.
  const freshNonPending = { ...staleNonPending, updatedAt: iso(NOW + 5000) };
  assert.equal(sessionModel.sessionStateBucket(decorate(pendingLight, new Map([[key, freshNonPending]]), invalid, NOW + 1000)), "running", "newer complete non-pending wins over older light pending");
});

test("RWS-01 directory: the single expiry timer tracks light pending summaries and the same useComplete authority, without extra RPC or polling", async () => {
  assert.equal(typeof official.summarizePendingUserChoices, "function");
  const clock = createFakeClock(NOW);
  const completeA = completeAgent("a", {
    updatedAt: iso(NOW - 5000),
    metadata: metadataWith(doc({ cards: { a: card({ cardId: "a", expiresAt: NOW + 5000 }) } })),
  });
  const host = createFakeHost("h1", [completeA]);
  const directory = new official.OfficialAgentStateDirectory({
    getClient: () => host.api,
    scheduler: clock.scheduler,
    now: clock.now,
  });
  let notifications = 0;
  directory.subscribe(() => { notifications += 1; });
  directory.setOnlineHosts(["h1"]);
  await flush();
  assert.equal(directory.isHostLive("h1"), true);
  assert.deepEqual(clock.pendingDelays(), [5000], "live complete pending drives the single timer");

  const lightRow = (id, extra = {}) => toRows([lightAgent("h1", "w1", id, { status: "running", ...extra })])[0];
  const lightState = (row) => ({ updatedAt: row.updatedAt ?? row.lastActivityAt, pendingChoices: row.pendingChoices });
  const rowB = lightRow("b", { updatedAt: iso(NOW), metadata: metadataWith(doc({ cards: { b: card({ cardId: "b", expiresAt: NOW + 3000 }) } })) });
  directory.setLightStates(new Map([[official.agentStateKey("h1", "b"), lightState(rowB)]]));
  assert.deepEqual(clock.pendingDelays(), [3000], "the same single timer follows an earlier light-only pending summary");
  assert.equal(clock.pendingCount(), 1);

  // Complete directory degrades; complete A stays retained but stale. Light A is newer and resolved.
  // (Taking the host offline invalidates the connection without scheduling retry timers in this fake clock.)
  directory.setOnlineHosts([]);
  await flush();
  assert.equal(directory.isHostLive("h1"), false);
  const rowAResolved = lightRow("a", { updatedAt: iso(NOW + 1000), metadata: metadataWith(doc({ cards: { a: card({ cardId: "a", expiresAt: NOW + 5000, submission: { action: "submit", sendFailed: true } }) } })) });
  directory.setLightStates(new Map([
    [official.agentStateKey("h1", "a"), lightState(rowAResolved)],
    [official.agentStateKey("h1", "b"), lightState(rowB)],
  ]));
  assert.deepEqual(clock.pendingDelays(), [3000], "stale complete pending expiry (5000) is ignored once newer light A is resolved; only light B (3000) remains");

  // Resolving light B as well clears the timer entirely while complete A still looks pending.
  const rowBResolved = lightRow("b", { updatedAt: iso(NOW + 2000), metadata: metadataWith(doc({ cards: { b: card({ cardId: "b", expiresAt: NOW + 3000, resolved: { at: NOW + 2000, reason: "withdrawn" } }) } })) });
  directory.setLightStates(new Map([
    [official.agentStateKey("h1", "a"), lightState(rowAResolved)],
    [official.agentStateKey("h1", "b"), lightState(rowBResolved)],
  ]));
  assert.equal(clock.pendingCount(), 0, "no timer is armed for stale complete pending when light is newer and resolved");

  // A new light-only pending card arms the single timer; expiry fires and notifies without any request.
  const rowB2 = lightRow("b", { updatedAt: iso(NOW + 2500), metadata: metadataWith(doc({ cards: { b: card({ cardId: "b", expiresAt: NOW + 2500 }) } })) });
  directory.setLightStates(new Map([
    [official.agentStateKey("h1", "a"), lightState(rowAResolved)],
    [official.agentStateKey("h1", "b"), lightState(rowB2)],
  ]));
  assert.deepEqual(clock.pendingDelays(), [2500], "light-only pending summary arms the one timer at its earliest expiry");
  const before = notifications;
  clock.advance(2500);
  assert.equal(await clock.runNext(), 2500, "timer fires exactly at the light summary's expiresAt");
  assert.ok(notifications > before, "light-summary expiry notifies subscribers so the sidebar re-evaluates with no update");
  // At NOW+2500 complete A still has expiry NOW+5000. Light A is OLDER than complete A, so complete remains authoritative.
  const rowAOlder = lightRow("a", { updatedAt: iso(NOW - 10_000), metadata: {} });
  directory.setLightStates(new Map([
    [official.agentStateKey("h1", "a"), lightState(rowAOlder)],
    [official.agentStateKey("h1", "b"), lightState(lightRow("b", { updatedAt: iso(NOW + 3000), metadata: {} }))],
  ]));
  assert.deepEqual(clock.pendingDelays(), [2500], "when light is older than retained complete while invalid, complete remains authoritative and its remaining expiry drives the one timer");
  const clearedBeforeDispose = clock.pendingCount();
  assert.equal(clearedBeforeDispose, 1);
  directory.dispose();
  assert.equal(clock.pendingCount(), 0, "dispose clears the light-summary timer");
  assert.equal(host.released(), 1);
});

// ---------------------------------------------------------------------------
// RWS-207-T01 (dispatch 215-A): stale evaluation clock must be refreshed once.
// ---------------------------------------------------------------------------
test("RWS-207-T01 directory: an already-expired light summary triggers exactly one explicit clock-refresh notification (never a sync re-render loop)", () => {
  const clock = createFakeClock(NOW);
  const directory = new official.OfficialAgentStateDirectory({
    getClient: () => { throw new Error("complete directory is degraded in this scenario"); },
    scheduler: clock.scheduler,
    now: clock.now,
  });
  // The UI freezes its evaluation instant at NOW until the directory notifies.
  let uiEvalNowMs = NOW;
  let notifications = 0;
  directory.subscribe(() => {
    uiEvalNowMs = clock.now();
    notifications += 1;
  });
  const expiredSummary = { expiresAt: [NOW + 1500] };
  const key = official.agentStateKey("h1", "expired-light");
  // Real time is already past the summary's expiry when it first reaches the timer.
  clock.advance(2000);
  directory.setLightStates(new Map([[key, { updatedAt: iso(NOW), pendingChoices: expiredSummary }]]));
  assert.equal(notifications, 1, "arrival of an already-expired summary notifies subscribers exactly once");
  assert.equal(uiEvalNowMs, NOW + 2000, "the notification lets the UI advance officialEvalNowMs to real time");
  assert.equal(official.pendingUserChoicesStatusFromSummary(expiredSummary, uiEvalNowMs).pending, false, "with the refreshed clock the row is no longer orange");
  assert.equal(clock.pendingCount(), 0, "an already-expired summary never arms a timer");

  // React re-renders synchronously after setState and its effect republishes the same light states.
  for (let rerender = 0; rerender < 5; rerender += 1) {
    directory.setLightStates(new Map([[key, { updatedAt: iso(NOW), pendingChoices: { expiresAt: [NOW + 1500] } }]]));
  }
  assert.equal(notifications, 1, "once the clock has been advanced past the stale expiry, later effect passes are silent (no infinite loop)");
  assert.equal(uiEvalNowMs, NOW + 2000);
  assert.equal(clock.pendingCount(), 0);
  directory.dispose();
});

test("RWS-207-T01 directory: a real expiry race (render effect clears/republishes after expiresAt but before the timer callback) still notifies once and clears orange", () => {
  const clock = createFakeClock(NOW);
  const directory = new official.OfficialAgentStateDirectory({
    getClient: () => { throw new Error("no complete subscription in this scenario"); },
    scheduler: clock.scheduler,
    now: clock.now,
  });
  let uiEvalNowMs = NOW;
  let notifications = 0;
  directory.subscribe(() => {
    uiEvalNowMs = clock.now();
    notifications += 1;
  });
  const key = official.agentStateKey("h1", "visible-light");
  const summary = { expiresAt: [NOW + 2500] };
  directory.setLightStates(new Map([[key, { updatedAt: iso(NOW), pendingChoices: summary }]]));
  assert.deepEqual(clock.pendingDelays(), [2500], "a future light expiry arms the one timer");
  assert.equal(notifications, 0);

  // The timer is due but its callback has not run yet; an unrelated render commits and
  // republishes the same rows with the still-frozen evaluation clock.
  clock.advance(3000);
  assert.equal(official.pendingUserChoicesStatusFromSummary(summary, uiEvalNowMs).pending, true, "the UI's frozen clock would still promote the row to orange");
  directory.setLightStates(new Map([[key, { updatedAt: iso(NOW), pendingChoices: { expiresAt: [NOW + 2500] } }]]));
  assert.equal(notifications, 1, "the stale-clock render race notifies subscribers once even though no future expiry remains");
  assert.equal(uiEvalNowMs, NOW + 3000, "the UI evaluation clock is advanced to real time");
  assert.equal(official.pendingUserChoicesStatusFromSummary(summary, uiEvalNowMs).pending, false, "the row immediately evaluates as expired instead of staying orange forever");
  assert.equal(clock.pendingCount(), 0, "the cleared/republished stale timer leaves no phantom timer behind");

  directory.setLightStates(new Map([[key, { updatedAt: iso(NOW), pendingChoices: { expiresAt: [NOW + 2500] } }]]));
  assert.equal(notifications, 1, "subsequent effect passes at the same real time stay silent");
  directory.dispose();
});

test("RWS-207-T01 directory: a still-future pending summary never triggers an eager clock notification, it only arms the single timer", () => {
  const clock = createFakeClock(NOW);
  const directory = new official.OfficialAgentStateDirectory({
    getClient: () => { throw new Error("no complete subscription in this scenario"); },
    scheduler: clock.scheduler,
    now: clock.now,
  });
  let notifications = 0;
  directory.subscribe(() => { notifications += 1; });
  const key = official.agentStateKey("h1", "future");
  directory.setLightStates(new Map([[key, { updatedAt: iso(NOW), pendingChoices: { expiresAt: [NOW + 4000] } }]]));
  assert.deepEqual(clock.pendingDelays(), [4000]);
  assert.equal(notifications, 0, "arming a future timer does not re-render subscribers");
  directory.setLightStates(new Map([[key, { updatedAt: iso(NOW), pendingChoices: { expiresAt: [NOW + 4000] } }]]));
  assert.equal(notifications, 0, "republishing still-future rows stays silent");
  directory.dispose();
  assert.equal(clock.pendingCount(), 0);
});
