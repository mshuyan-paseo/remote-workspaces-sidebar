/**
 * R201 rework #1 — independent cross-host review findings M1/M2/M3/M4 + S1/S2.
 * Written before the production rework and expected RED on 5a64ace4:
 *   M1 idle child whose derived unified state is needs_confirm (official permission)
 *      is active for its parent on both light and complete paths; closed/error/
 *      archived residual permissions never revive.
 *   M2 child holding an actionable QA / legacy confirmation card is active for
 *      the parent on both paths while the child itself stays un-tinted and hidden.
 *   M3 wire decoding rejects blank/non-string new fields fail-closed; archivedAt
 *      is tri-state, malformed archive never encodes as null, and one-sided
 *      archive in mixed complete/light authority never revives a parent (S1).
 *   M4 an intermediate child that is active-eligible (idle/done/finished-unread/
 *      running/initializing/waiting/needs_confirm, unarchived) conducts roll-up
 *      to ancestors; archived (valid or malformed) / closed / error truncates it.
 *   S2 parentAgent.hostId fallback is consistent across new and legacy wires.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as sessionModel from "../client/session-model.ts";
import * as officialState from "../client/official-agent-state.ts";

const {
  buildSessionIndex,
  decodeSessionSnapshot,
  decorateSessionStates,
  encodeSessionGroup,
} = sessionModel;
const { agentStateKey, resolveSessionParentAddress } = officialState;

const NOW = Date.parse("2026-12-27T12:00:00.000Z");
const at = (minutesAgo) => new Date(NOW - minutesAgo * 60_000).toISOString();
const refKey = (hostId, id) => JSON.stringify([hostId, id]);
const agentRef = (hostId, id) => ({ kind: "agent", key: refKey(hostId, id), hostId, id });
const wsRef = (hostId, id) => ({ kind: "workspace", key: refKey(hostId, id), hostId, id });

const PARENT_AGENT_LABEL = "paseo.parent-agent-id";
const PARENT_SERVER_LABEL = "paseo.parent-server-id";
const CHOICES_KEY = "session-workbench-choices";
const W = wsRef("h1", "w-main").key;
const NO_BG = { showBackgroundSessions: false, searchTerms: [], nowMs: NOW };

const dshWorkerLabels = (parentId, extra = {}) => ({
  "dsh-orchestrator.role": "worker",
  [PARENT_AGENT_LABEL]: parentId,
  ...extra,
});

function lightAgent(hostId, workspaceId, id, extra = {}) {
  return {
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
    createdAt: at(600),
    updatedAt: at(2),
    lastActivityAt: at(2),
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
}

function completeAgent(id, extra = {}) {
  return {
    id,
    status: "idle",
    updatedAt: at(2),
    createdAt: at(600),
    waitingOn: 0,
    backgroundWork: { count: 0, runningCount: 0, heartbeatCount: 0 },
    pendingPermissions: [],
    requiresAttention: false,
    attentionReason: null,
    archivedAt: null,
    background: false,
    title: id,
    parentAgentId: null,
    labels: {},
    metadata: {},
    ...extra,
  };
}

function lightRow(agent) {
  const row = decodeSessionSnapshot(encodeSessionGroup(agent).title);
  assert.ok(row, `encoded ${agent.hostId}:${agent.id} decodes`);
  return row;
}

function toRows(agents) {
  return agents.map(lightRow);
}

function stateMap(hostId, agents) {
  return new Map(agents.map((agent) => [agentStateKey(hostId, agent.id), agent]));
}

function indexOf(rows, options = {}, previous = null) {
  return buildSessionIndex(rows, { ...NO_BG, ...options }, previous);
}

function parentKeysFor(rows, options = {}) {
  assert.equal(typeof sessionModel.computeActiveChildParentKeys, "function");
  return sessionModel.computeActiveChildParentKeys(rows, { nowMs: NOW, ...options });
}

function viewOf(rows, options = {}) {
  return indexOf(rows, options).views.get(W);
}

function expectParentWaiting(rows, parentId, options = {}) {
  const view = viewOf(rows, options);
  assert.ok(view, "parent workspace has a view");
  assert.deepEqual(view.visibleRows.map((row) => row.id), [parentId], "only the top-level parent is visible (R72)");
  assert.equal(view.visibleRows[0].stateBucket, "waiting", "parent is promoted to unified waiting");
  assert.deepEqual({ ...view.summaryAll }, { total: 1, running: 0, active: 1, leadKind: "waiting", state: "waiting", idle: 0 });
  assert.equal(view.listedTree.roots[0].children.length, 0);
  return view;
}

function expectParentDone(rows, parentId, options = {}) {
  const view = viewOf(rows, options);
  assert.ok(view, "parent workspace has a view");
  assert.deepEqual(view.visibleRows.map((row) => row.id), [parentId], "only the top-level parent is visible");
  assert.equal(view.visibleRows[0].stateBucket, "done", "parent stays truly done");
  assert.deepEqual({ ...view.summaryAll }, { total: 1, running: 0, active: 0, leadKind: null, state: "done", idle: 1 });
  assert.equal(view.listedTree.roots.length, 0, "done parent stays hidden by default");
  return view;
}

const REVIEW_PENDING = { source: "qa-v1", items: [{ unreadAssistant: false, awaitingExpiresAt: NOW + 60_000 }] };
const REVIEW_UNREAD = { source: "qa-v1", items: [{ unreadAssistant: true, awaitingExpiresAt: null }] };
const REVIEW_EXPIRED = { source: "qa-v1", items: [{ unreadAssistant: false, awaitingExpiresAt: NOW - 1 }] };

/** Valid legacy session-workbench choices doc with one open card (same shape as UI-structure fixtures). */
function pendingChoicesDoc(agentId, nowMs, expiresAt) {
  return {
    version: 1,
    agentId,
    nextSeq: 2,
    archivedAt: null,
    updatedAt: nowMs,
    cards: {
      "card-1": {
        cardId: "card-1",
        inputKey: "确认",
        title: "确认下一步",
        mode: "multi",
        allowNote: false,
        groups: [],
        items: [{ id: "yes", label: "继续" }],
        actions: [{ id: "submit", label: "提交", submitsSelections: true }],
        createdAt: nowMs,
        expiresAt,
        submission: null,
        resolved: null,
      },
    },
  };
}

/* ---------------------------------------------------------------------------------------------
 * M1 — idle child derived needs_confirm (official permission) is active for the parent
 * ------------------------------------------------------------------------------------------- */

test("R201 rework M1: idle child awaiting official approval is active for the parent on light and complete paths; closed/error/archived residual permissions never revive", () => {
  const parent = lightAgent("h1", "w-main", "parent-main", { status: "idle", title: "父会话" });
  const permissionLightVariants = [
    ["permission attention with requiresAttention=true", { status: "idle", requiresAttention: true, attentionReason: "permission" }],
    ["permission attentionReason alone", { status: "idle", requiresAttention: false, attentionReason: "permission" }],
  ];

  for (const [label, extra] of permissionLightVariants) {
    const worker = lightAgent("h1", "w-main", `worker-${label.length}`, {
      title: "待审批子会话",
      labels: dshWorkerLabels("parent-main"),
      ...extra,
    });
    const rows = toRows([parent, worker]);
    expectParentWaiting(rows, "parent-main");
    const decorated = decorateSessionStates(rows, null, null, NOW);
    assert.equal(decorated.find((row) => row.id === "parent-main").stateBucket, "waiting", `${label}: parent waits on approval`);
    assert.equal(decorated.find((row) => row.id === worker.id).stateBucket, "needs_confirm", `${label}: child itself keeps unified needs_confirm (R165)`);
    assert.equal(parentKeysFor(rows).has(agentStateKey("h1", "parent-main")), true, `${label}: parent key marked from idle permission child`);
  }

  // Complete live path: status idle + pendingPermissions[...] derives needs_confirm for the child.
  const lightRows = toRows([
    parent,
    lightAgent("h1", "w-main", "worker-complete-perm", { status: "idle", title: "完整待审批子会话", labels: dshWorkerLabels("parent-main") }),
  ]);
  const completePending = stateMap("h1", [
    completeAgent("parent-main", { status: "idle", updatedAt: at(1) }),
    completeAgent("worker-complete-perm", {
      status: "idle", updatedAt: at(0), pendingPermissions: [{ id: "perm-1" }], labels: dshWorkerLabels("parent-main"),
    }),
  ]);
  expectParentWaiting(lightRows, "parent-main", { fullAgentStates: completePending, liveAgentHostIds: new Set(["h1"]) });
  const completeKeys = parentKeysFor(lightRows, { fullAgentStates: completePending, liveAgentHostIds: new Set(["h1"]) });
  assert.equal(completeKeys.has(agentStateKey("h1", "parent-main")), true, "complete live pendingPermissions marks the parent");

  // Closed / error / archived children with residual permissions are never active again.
  const residualLightCases = [
    ["closed + permission", { status: "closed", requiresAttention: true, attentionReason: "permission" }],
    ["error + permission", { status: "error", requiresAttention: true, attentionReason: "permission" }],
    ["archived + permission", { status: "idle", requiresAttention: true, attentionReason: "permission", archivedAt: at(1) }],
    ["closed + archived + permission", { status: "closed", requiresAttention: true, attentionReason: "permission", archivedAt: at(1) }],
  ];
  for (const [label, extra] of residualLightCases) {
    const rows = toRows([
      parent,
      lightAgent("h1", "w-main", `residual-${label.length}`, { title: "残留权限子会话", labels: dshWorkerLabels("parent-main"), ...extra }),
    ]);
    expectParentDone(rows, "parent-main");
    assert.equal(parentKeysFor(rows).has(agentStateKey("h1", "parent-main")), false, `${label}: never marks the parent`);
  }
  const residualCompleteCases = [
    ["complete closed + pendingPermissions", { status: "closed", pendingPermissions: [{ id: "p" }] }],
    ["complete error + pendingPermissions", { status: "error", pendingPermissions: [{ id: "p" }] }],
    ["complete archived + pendingPermissions", { status: "idle", pendingPermissions: [{ id: "p" }], archivedAt: at(1) }],
    ["complete closed + permission reason", { status: "closed", requiresAttention: true, attentionReason: "permission" }],
  ];
  for (const [label, extra] of residualCompleteCases) {
    const rows = toRows([
      parent,
      lightAgent("h1", "w-main", "worker-residual-complete", { status: "idle", title: "完整残留权限子会话", labels: dshWorkerLabels("parent-main") }),
    ]);
    const full = stateMap("h1", [
      completeAgent("parent-main", { status: "idle", updatedAt: at(1) }),
      completeAgent("worker-residual-complete", { status: "idle", updatedAt: at(0), labels: dshWorkerLabels("parent-main"), ...extra }),
    ]);
    expectParentDone(rows, "parent-main", { fullAgentStates: full, liveAgentHostIds: new Set(["h1"]) });
  }
});

/* ---------------------------------------------------------------------------------------------
 * M2 — child holding QA / legacy confirmation card is active for parent, child stays un-tinted
 * ------------------------------------------------------------------------------------------- */

test("R201 rework M2: child holding actionable QA or legacy confirmation is active for the parent on light and complete paths while the child stays un-tinted and hidden", () => {
  const parentRow = lightRow(lightAgent("h1", "w-main", "parent-main", { status: "idle", title: "父会话" }));
  const childBase = lightRow(lightAgent("h1", "w-main", "child-qa", {
    status: "idle",
    title: "挂起在确认卡的子会话",
    labels: dshWorkerLabels("parent-main"),
  }));

  const actionableLightRows = [
    ["qa-v1 awaiting pending", { workbenchReview: REVIEW_PENDING }],
    ["qa-v1 unread assistant", { workbenchReview: REVIEW_UNREAD }],
    ["legacy pendingChoices", { workbenchReview: undefined, pendingChoices: { expiresAt: [NOW + 60_000] } }],
  ];
  for (const [label, extra] of actionableLightRows) {
    const childRow = { ...childBase, ...extra };
    const rows = [parentRow, childRow];
    const view = expectParentWaiting(rows, "parent-main");
    assert.equal(view.visibleRows.length, 1, `${label}: QA child is never listed under R72`);
    assert.equal(view.summaryAll.total, 1);
    assert.equal(view.summaryAll.active, 1);
    assert.equal(parentKeysFor(rows).has(agentStateKey("h1", "parent-main")), true, `${label}: raw pending confirmation marks parent`);
    const decorated = decorateSessionStates(rows, null, null, NOW);
    const decoratedChild = decorated.find((row) => row.id === "child-qa");
    assert.equal(decoratedChild.stateBucket, "done", `${label}: child itself stays un-tinted done (R165 child QA inert)`);
    assert.equal(decorated.find((row) => row.id === "parent-main").stateBucket, "waiting");
  }

  // Explicit invalid sentinel fails closed (never falls back to legacy/forged pending summaries).
  const invalidRow = {
    ...childBase,
    workbenchReview: REVIEW_PENDING,
    workbenchReviewStatus: "invalid",
    pendingChoices: { expiresAt: [NOW + 60_000] },
  };
  expectParentDone([parentRow, invalidRow], "parent-main");
  assert.equal(parentKeysFor([parentRow, invalidRow]).has(agentStateKey("h1", "parent-main")), false, "invalid review sentinel never marks parent");
  assert.equal(decorateSessionStates([parentRow, invalidRow], null, null, NOW).find((row) => row.id === "child-qa").stateBucket, "done");

  // Expired awaiting without unread assistant is not actionable.
  const expiredRow = { ...childBase, workbenchReview: REVIEW_EXPIRED };
  expectParentDone([parentRow, expiredRow], "parent-main");
  assert.equal(parentKeysFor([parentRow, expiredRow]).has(agentStateKey("h1", "parent-main")), false);

  // Complete live path: hasWorkbenchReview(complete, nowMs) sees the legacy choices document.
  const lightRows = toRows([
    lightAgent("h1", "w-main", "parent-main", { status: "idle", title: "父会话" }),
    lightAgent("h1", "w-main", "child-qa", { status: "idle", title: "挂起在确认卡的子会话", labels: dshWorkerLabels("parent-main") }),
  ]);
  const completePending = stateMap("h1", [
    completeAgent("parent-main", { status: "idle", updatedAt: at(1) }),
    completeAgent("child-qa", {
      status: "idle",
      updatedAt: at(0),
      labels: dshWorkerLabels("parent-main"),
      metadata: { [CHOICES_KEY]: pendingChoicesDoc("child-qa", NOW, NOW + 120_000) },
    }),
  ]);
  expectParentWaiting(lightRows, "parent-main", { fullAgentStates: completePending, liveAgentHostIds: new Set(["h1"]) });
  assert.equal(
    parentKeysFor(lightRows, { fullAgentStates: completePending, liveAgentHostIds: new Set(["h1"]) }).has(agentStateKey("h1", "parent-main")),
    true,
    "complete live metadata pending card marks the parent",
  );
  const completeDecorated = decorateSessionStates(lightRows, completePending, new Set(["h1"]), NOW);
  assert.equal(completeDecorated.find((row) => row.id === "child-qa").stateBucket, "done", "complete QA child also stays un-tinted done");
  assert.equal(completeDecorated.find((row) => row.id === "parent-main").stateBucket, "waiting");

  const completeExpired = stateMap("h1", [
    completeAgent("parent-main", { status: "idle", updatedAt: at(1) }),
    completeAgent("child-qa", {
      status: "idle",
      updatedAt: at(0),
      labels: dshWorkerLabels("parent-main"),
      metadata: { [CHOICES_KEY]: pendingChoicesDoc("child-qa", NOW, NOW - 1) },
    }),
  ]);
  expectParentDone(lightRows, "parent-main", { fullAgentStates: completeExpired, liveAgentHostIds: new Set(["h1"]) });
});

/* ---------------------------------------------------------------------------------------------
 * M3 + S1 — strict wire decode, tri-state archivedAt, irreversible archive / mixed authority
 * ------------------------------------------------------------------------------------------- */

test("R201 rework M3a: wire decode fail-closes blank and non-string parentAgentId, parentServerId and archivedAt while missing/null stay compatible", () => {
  const worker = lightAgent("h1", "w-main", "worker-valid", {
    status: "running", title: "worker", labels: dshWorkerLabels("parent-home"),
  });
  const baseWire = JSON.parse(encodeSessionGroup(worker).title);
  assert.equal(baseWire.parentAgentId, "parent-home");
  assert.equal(baseWire.parentServerId, "h1");
  assert.equal(baseWire.archivedAt, null);

  const badValues = ["", "   ", "\t\n ", 42, 0, true, false, {}, [], { id: "x" }];
  for (const field of ["parentAgentId", "parentServerId", "archivedAt"]) {
    for (const bad of badValues) {
      const mutated = { ...baseWire, [field]: bad };
      assert.equal(
        decodeSessionSnapshot(JSON.stringify(mutated)),
        null,
        `${field}=${JSON.stringify(bad)} must reject the whole wire row fail-closed`,
      );
    }
    // undefined (key missing) and null remain valid wire shapes (legacy / encoder default).
    const missing = { ...baseWire };
    delete missing[field];
    assert.ok(decodeSessionSnapshot(JSON.stringify(missing)), `${field} missing stays compatible`);
    const explicitNull = { ...baseWire, [field]: null };
    assert.ok(decodeSessionSnapshot(JSON.stringify(explicitNull)), `${field}:null stays compatible`);
  }

  // Encoder default for non-child fields is null and decodes cleanly.
  const topWire = JSON.parse(encodeSessionGroup(lightAgent("h1", "w-main", "top", { status: "idle", title: "顶层" })).title);
  assert.equal(topWire.parentAgentId, null);
  assert.equal(topWire.parentServerId, null);
  assert.equal(topWire.archivedAt, null);
  const topRow = decodeSessionSnapshot(JSON.stringify(topWire));
  assert.ok(topRow);
  assert.equal(topRow.archivedAt ?? null, null);
  // Valid non-blank archivedAt is accepted and preserved.
  const archivedRow = decodeSessionSnapshot(JSON.stringify({ ...baseWire, archivedAt: at(1) }));
  assert.ok(archivedRow);
  assert.equal(archivedRow.archivedAt, at(1));
  // A valid archivedAt wire for a non-parent top-level row still decodes (archive is orthogonal to parent refs).
  const topArchived = decodeSessionSnapshot(JSON.stringify({ ...topWire, archivedAt: at(1) }));
  assert.ok(topArchived);
  assert.equal(topArchived.archivedAt, at(1));
});

test("R201 rework M3a decoy: blank parentServerId cannot reroute a cross-host worker onto a same-id local decoy parent", () => {
  const realParent = lightRow(lightAgent("h1", "w-home", "parent-home", { status: "idle", title: "真实父会话 h1" }));
  const decoyParent = lightRow(lightAgent("h2", "w-other", "parent-home", { status: "idle", title: "同 ID 诱饵父会话 h2" }));
  const crossWorker = lightAgent("h2", "w-other", "worker-cross", {
    status: "running",
    title: "跨机 worker",
    labels: dshWorkerLabels("parent-home", { [PARENT_SERVER_LABEL]: "h1" }),
  });
  const wire = JSON.parse(encodeSessionGroup(crossWorker).title);
  assert.equal(wire.parentAgentId, "parent-home");
  assert.equal(wire.parentServerId, "h1");
  const validDecoded = decodeSessionSnapshot(JSON.stringify(wire));
  assert.ok(validDecoded, "valid cross-host wire decodes");
  assert.equal(validDecoded.parentServerId, "h1");
  for (const bad of ["", "   ", "\t"]) {
    const mutated = { ...wire, parentServerId: bad };
    assert.equal(
      decodeSessionSnapshot(JSON.stringify(mutated)),
      null,
      `parentServerId=${JSON.stringify(bad)} must reject the wire row instead of falling back to the child host`,
    );
  }
  // The valid cross-host worker marks only the h1 parent, never the h2 decoy.
  const validKeys = parentKeysFor([realParent, decoyParent, validDecoded]);
  assert.equal(validKeys.has(agentStateKey("h1", "parent-home")), true);
  assert.equal(validKeys.has(agentStateKey("h2", "parent-home")), false);
});

test("R201 rework M3b/S1: malformed archivedAt never encodes as null, archived tri-state is fail-closed and one-sided archive in mixed authority never resurrects the parent", () => {
  const parent = lightAgent("h1", "w-main", "parent-main", { status: "idle", title: "父会话" });
  const runningWorker = lightAgent("h1", "w-main", "worker-1", {
    status: "running", title: "worker", labels: dshWorkerLabels("parent-main"),
  });
  const parentRow = lightRow(parent);
  const childRow = lightRow(runningWorker);
  const malformed = ["", "   ", "\t\n", 42, 0, true, {}, [], { archivedAt: null }];

  for (const bad of malformed) {
    // Encoder must not silently turn a malformed light archivedAt into null.
    const group = encodeSessionGroup({ ...runningWorker, archivedAt: bad });
    const wire = JSON.parse(group.title);
    assert.notEqual(wire.archivedAt, null, `malformed archivedAt=${JSON.stringify(bad)} must not encode as null`);
    assert.notEqual(wire.archivedAt, undefined, `malformed archivedAt=${JSON.stringify(bad)} must not be dropped`);
    assert.equal(decodeSessionSnapshot(group.title), null, `malformed encoded archivedAt=${JSON.stringify(bad)} must fail decode closed`);

    // Raw light row malformed archive is inactive (fail-closed), not unarchived.
    const badRow = { ...childRow, archivedAt: bad };
    assert.equal(parentKeysFor([parentRow, badRow]).has(agentStateKey("h1", "parent-main")), false, `raw light row archivedAt=${JSON.stringify(bad)} is not active`);
    expectParentDone([parentRow, badRow], "parent-main");

    // Complete live malformed archive is inactive as well.
    const badComplete = stateMap("h1", [
      completeAgent("parent-main", { status: "idle", updatedAt: at(1) }),
      completeAgent("worker-1", { status: "running", updatedAt: at(0), labels: dshWorkerLabels("parent-main"), archivedAt: bad }),
    ]);
    expectParentDone([parentRow, childRow], "parent-main", { fullAgentStates: badComplete, liveAgentHostIds: new Set(["h1"]) });
  }

  // Undefined / null archive = unarchived: encoder writes null and running child keeps parent waiting.
  for (const unarchived of [undefined, null]) {
    const group = encodeSessionGroup({ ...runningWorker, archivedAt: unarchived });
    const wire = JSON.parse(group.title);
    assert.equal(wire.archivedAt, null);
    const decoded = decodeSessionSnapshot(group.title);
    assert.ok(decoded);
    assert.equal(decoded.archivedAt ?? null, null);
    expectParentWaiting([parentRow, decoded], "parent-main");
  }
  // Valid nonblank archive string encodes/decodes and never marks the parent.
  const archiveIso = at(1);
  const archivedWire = JSON.parse(encodeSessionGroup({ ...runningWorker, archivedAt: archiveIso }).title);
  assert.equal(archivedWire.archivedAt, archiveIso);
  const archivedDecoded = decodeSessionSnapshot(JSON.stringify(archivedWire));
  assert.ok(archivedDecoded);
  assert.equal(archivedDecoded.archivedAt, archiveIso);
  expectParentDone([parentRow, archivedDecoded], "parent-main");

  // Mixed authority: complete archive field missing (undefined) falls back to trusted light row archive.
  const archivedRow = { ...childRow, archivedAt: at(1) };
  const completeWithoutArchiveField = stateMap("h1", [
    completeAgent("parent-main", { status: "idle", updatedAt: at(1) }),
    completeAgent("worker-1", { status: "running", updatedAt: at(0), archivedAt: undefined, labels: dshWorkerLabels("parent-main") }),
  ]);
  expectParentDone([parentRow, archivedRow], "parent-main", { fullAgentStates: completeWithoutArchiveField, liveAgentHostIds: new Set(["h1"]) });
  assert.equal(
    parentKeysFor([parentRow, archivedRow], { fullAgentStates: completeWithoutArchiveField, liveAgentHostIds: new Set(["h1"]) }).has(agentStateKey("h1", "parent-main")),
    false,
    "missing complete archivedAt falls back to archived light row",
  );

  // Mixed authority: complete explicitly null but light row archived -> any side archive wins.
  const completeNullArchive = stateMap("h1", [
    completeAgent("parent-main", { status: "idle", updatedAt: at(1) }),
    completeAgent("worker-1", { status: "running", updatedAt: at(0), archivedAt: null, labels: dshWorkerLabels("parent-main") }),
  ]);
  expectParentDone([parentRow, archivedRow], "parent-main", { fullAgentStates: completeNullArchive, liveAgentHostIds: new Set(["h1"]) });

  // Mixed authority: complete live active but light row has malformed archive -> fail-closed inactive.
  for (const bad of ["", "   ", 42, {}]) {
    const badRow = { ...childRow, archivedAt: bad };
    expectParentDone([parentRow, badRow], "parent-main", { fullAgentStates: completeNullArchive, liveAgentHostIds: new Set(["h1"]) });
  }

  // S1: host offline, light row running newer than retained complete archived snapshot -> irreversible archive wins, no resurrection.
  const offlineLightRows = toRows([
    parent,
    lightAgent("h1", "w-main", "worker-offline", { status: "running", updatedAt: at(0), lastActivityAt: at(0), title: "离线较新轻量行", labels: dshWorkerLabels("parent-main") }),
  ]);
  const olderCompleteArchived = stateMap("h1", [
    completeAgent("parent-main", { status: "idle", updatedAt: at(30) }),
    completeAgent("worker-offline", { status: "running", updatedAt: at(30), archivedAt: at(30), labels: dshWorkerLabels("parent-main") }),
  ]);
  expectParentDone(offlineLightRows, "parent-main", { fullAgentStates: olderCompleteArchived, liveAgentHostIds: new Set() });
  assert.equal(
    parentKeysFor(offlineLightRows, { fullAgentStates: olderCompleteArchived, liveAgentHostIds: new Set() }).has(agentStateKey("h1", "parent-main")),
    false,
    "S1: offline newer running light row never resurrects a child archived in the complete snapshot",
  );
  // Sanity: the same offline newer light row without any archive side does mark the parent.
  expectParentWaiting(offlineLightRows, "parent-main", {
    fullAgentStates: stateMap("h1", [
      completeAgent("parent-main", { status: "idle", updatedAt: at(30) }),
      completeAgent("worker-offline", { status: "running", updatedAt: at(30), labels: dshWorkerLabels("parent-main") }),
    ]),
    liveAgentHostIds: new Set(),
  });
});

/* ---------------------------------------------------------------------------------------------
 * M4 — intermediate child gates multi-level propagation
 * ------------------------------------------------------------------------------------------- */

test("R201 rework M4: intermediate child idle/done/finished-unread/running/initializing/waiting/needs_confirm conducts to ancestors; archived/closed/error truncates", () => {
  const main = lightAgent("h1", "w-main", "main-a", { status: "idle", title: "主会话 A" });
  const grandchild = lightAgent("h1", "w-main", "grand-c", {
    status: "running", title: "孙会话 C", labels: dshWorkerLabels("child-b"),
  });
  // Build raw SessionRowSnapshot rows and override B directly so malformed
  // archivedAt values reach the pure state logic without passing through the
  // (intentionally fail-closed) light wire codec.
  const rowsWithIntermediate = (extra = {}) => toRows([
    main,
    lightAgent("h1", "w-main", "child-b", { status: "idle", title: "中间子会话 B", labels: dshWorkerLabels("main-a") }),
    grandchild,
  ]).map((row) => (row.id === "child-b" ? { ...row, ...extra } : row));

  const validIntermediates = [
    ["idle/done", { status: "idle" }],
    ["finished-unread", { status: "idle", requiresAttention: true, attentionReason: "finished" }],
    ["running", { status: "running" }],
    ["initializing", { status: "initializing" }],
    ["waiting on background work", { status: "idle", backgroundWork: { count: 1 } }],
    ["needs_confirm via permission", { status: "idle", requiresAttention: false, attentionReason: "permission" }],
    ["needs_confirm via QA card", { status: "idle", workbenchReviewFromRow: true }],
  ];
  for (const [label, extra] of validIntermediates) {
    const { workbenchReviewFromRow, ...rawExtra } = extra;
    if (workbenchReviewFromRow) {
      const rows = rowsWithIntermediate(rawExtra).map((row) =>
        row.id === "child-b" ? { ...row, workbenchReview: REVIEW_PENDING } : row,
      );
      const keys = parentKeysFor(rows);
      assert.equal(keys.has(agentStateKey("h1", "child-b")), true, `${label}: valid intermediate B marked`);
      assert.equal(keys.has(agentStateKey("h1", "main-a")), true, `${label}: valid intermediate B conducts to main A`);
      expectParentWaiting(rows, "main-a");
      continue;
    }
    const rows = rowsWithIntermediate(rawExtra);
    const keys = parentKeysFor(rows);
    assert.equal(keys.has(agentStateKey("h1", "child-b")), true, `${label}: valid intermediate B marked`);
    assert.equal(keys.has(agentStateKey("h1", "main-a")), true, `${label}: valid intermediate B conducts to main A`);
    expectParentWaiting(rows, "main-a");
  }

  const truncatedIntermediates = [
    ["archived valid timestamp", { archivedAt: at(1) }],
    ["archived blank string (malformed)", { archivedAt: "   " }],
    ["archived empty string (malformed)", { archivedAt: "" }],
    ["archived number (malformed)", { archivedAt: 42 }],
    ["archived object (malformed)", { archivedAt: {} }],
    ["closed", { status: "closed" }],
    ["closed with residual permission", { status: "closed", requiresAttention: true, attentionReason: "permission" }],
    ["error unread", { status: "error", requiresAttention: true, attentionReason: "error" }],
    ["error read", { status: "error", requiresAttention: false, attentionReason: null }],
    ["error with residual permission", { status: "error", requiresAttention: true, attentionReason: "permission" }],
  ];
  for (const [label, extra] of truncatedIntermediates) {
    const rows = rowsWithIntermediate(extra);
    const keys = parentKeysFor(rows);
    assert.equal(keys.has(agentStateKey("h1", "child-b")), false, `${label}: blocked intermediate B is not a valid waiting parent`);
    assert.equal(keys.has(agentStateKey("h1", "main-a")), false, `${label}: propagation truncates before main A`);
    const view = expectParentDone(rows, "main-a");
    assert.deepEqual(view.visibleRows.map((row) => row.id), ["main-a"], `${label}: children stay hidden`);
  }

  // Complete live authority agrees: invalid intermediate B truncates, valid finished-unread B conducts.
  const completeAuthority = (bExtra) => stateMap("h1", [
    completeAgent("main-a", { status: "idle", updatedAt: at(1) }),
    completeAgent("child-b", { status: "idle", updatedAt: at(0), labels: dshWorkerLabels("main-a"), ...bExtra }),
    completeAgent("grand-c", { status: "running", updatedAt: at(0), labels: dshWorkerLabels("child-b") }),
  ]);
  const lightRows = rowsWithIntermediate();
  for (const [label, extra] of [
    ["complete B archived", { archivedAt: at(1) }],
    ["complete B archived malformed", { archivedAt: "   " }],
    ["complete B closed", { status: "closed" }],
    ["complete B error unread", { status: "error", requiresAttention: true, attentionReason: "error" }],
    ["complete B error read", { status: "error", requiresAttention: false, attentionReason: null }],
  ]) {
    const options = { fullAgentStates: completeAuthority(extra), liveAgentHostIds: new Set(["h1"]) };
    const keys = parentKeysFor(lightRows, options);
    assert.equal(keys.has(agentStateKey("h1", "child-b")), false, `${label}: complete blocked B not marked`);
    assert.equal(keys.has(agentStateKey("h1", "main-a")), false, `${label}: complete blocked B truncates main A`);
    expectParentDone(lightRows, "main-a", options);
  }
  const completeFinishedUnread = {
    fullAgentStates: completeAuthority({ status: "idle", requiresAttention: true, attentionReason: "finished" }),
    liveAgentHostIds: new Set(["h1"]),
  };
  const completeValidKeys = parentKeysFor(lightRows, completeFinishedUnread);
  assert.equal(completeValidKeys.has(agentStateKey("h1", "child-b")), true);
  assert.equal(completeValidKeys.has(agentStateKey("h1", "main-a")), true);
  expectParentWaiting(lightRows, "main-a", completeFinishedUnread);

  // S1 mixed archive on intermediate B in complete authority: complete says active, trusted light row says archived -> truncate.
  const completeActiveB = completeAuthority({ status: "idle" });
  const rowsWithArchivedB = rowsWithIntermediate({ archivedAt: at(1) });
  const mixedKeys = parentKeysFor(rowsWithArchivedB, { fullAgentStates: completeActiveB, liveAgentHostIds: new Set(["h1"]) });
  assert.equal(mixedKeys.has(agentStateKey("h1", "child-b")), false, "one-sided archived intermediate B is blocked");
  assert.equal(mixedKeys.has(agentStateKey("h1", "main-a")), false, "one-sided archived intermediate B truncates main A");
  expectParentDone(rowsWithArchivedB, "main-a", { fullAgentStates: completeActiveB, liveAgentHostIds: new Set(["h1"]) });
});

/* ---------------------------------------------------------------------------------------------
 * S2 — parentAgent.hostId pointer fallback consistency
 * ------------------------------------------------------------------------------------------- */

test("R201 rework S2: parentAgent.hostId fallback is consistent between new light wire and legacy wire across hosts", () => {
  const refOnly = resolveSessionParentAddress({
    hostId: "h-child",
    labels: {},
    parentAgentId: null,
    parentAgent: agentRef(" ref-host ", "ref-parent"),
  });
  assert.deepEqual(refOnly, { parentAgentId: "ref-parent", parentServerId: "ref-host" }, "parentAgent.hostId is trimmed and preferred over the child's own host");

  const refBlankHost = resolveSessionParentAddress({
    hostId: "h-child",
    labels: {},
    parentAgentId: null,
    parentAgent: { kind: "agent", key: "k", hostId: "   ", id: "ref-parent" },
  });
  assert.deepEqual(refBlankHost, { parentAgentId: "ref-parent", parentServerId: "h-child" }, "blank parentAgent.hostId falls back to child host");
  const refMissingHost = resolveSessionParentAddress({
    hostId: "h-child",
    labels: {},
    parentAgentId: null,
    parentAgent: { kind: "agent", key: "k", id: "ref-parent" },
  });
  assert.deepEqual(refMissingHost, { parentAgentId: "ref-parent", parentServerId: "h-child" }, "missing parentAgent.hostId falls back to child host");

  // Direct parentAgentId / label sources keep their existing host semantics (child host unless parent-server label exists).
  const direct = resolveSessionParentAddress({
    hostId: "h-child",
    labels: {},
    parentAgentId: "direct-parent",
    parentAgent: agentRef("ref-host", "ref-parent"),
  });
  assert.deepEqual(direct, { parentAgentId: "direct-parent", parentServerId: "h-child" }, "direct parentAgentId does not borrow the unrelated ref host");
  const labelWithRef = resolveSessionParentAddress({
    hostId: "h-child",
    labels: dshWorkerLabels("label-parent"),
    parentAgentId: null,
    parentAgent: agentRef("ref-host", "ref-parent"),
  });
  assert.deepEqual(labelWithRef, { parentAgentId: "label-parent", parentServerId: "h-child" }, "label parent id without parent-server label means same host");

  // New light wire and legacy wire (new keys deleted) decode to identical concrete parent refs.
  const pointerWorker = lightAgent("h-child", "w-child", "pointer-worker", {
    status: "running",
    title: "仅父引用 cross-host worker",
    parentAgent: agentRef("ref-host", "ref-parent"),
    parentAgentId: null,
    labels: {},
  });
  const newWire = JSON.parse(encodeSessionGroup(pointerWorker).title);
  assert.equal(newWire.parentAgentId, "ref-parent");
  assert.equal(newWire.parentServerId, "ref-host", "new wire encodes parentAgent.hostId");
  const newDecoded = decodeSessionSnapshot(JSON.stringify(newWire));
  assert.ok(newDecoded);
  const legacyWire = { ...newWire };
  delete legacyWire.parentAgentId;
  delete legacyWire.parentServerId;
  delete legacyWire.archivedAt;
  const legacyDecoded = decodeSessionSnapshot(JSON.stringify(legacyWire));
  assert.ok(legacyDecoded, "legacy wire without R201 fields still decodes");
  for (const [label, decoded] of [["new wire", newDecoded], ["legacy wire", legacyDecoded]]) {
    assert.equal(decoded.parentAgentId, "ref-parent", `${label}: parent id`);
    assert.equal(decoded.parentServerId, "ref-host", `${label}: parent host matches parentAgent.hostId`);
  }

  // Cross-host integration: h-child has a same-id decoy parent; only the real ref-host parent is promoted.
  const decoyParent = lightRow(lightAgent("h-child", "w-child", "ref-parent", { status: "idle", title: "h-child 同 ID 诱饵" }));
  const realParent = lightRow(lightAgent("ref-host", "w-real", "ref-parent", { status: "idle", title: "ref-host 真实父会话" }));
  const rows = [decoyParent, realParent, newDecoded];
  const keys = parentKeysFor(rows);
  assert.equal(keys.has(agentStateKey("ref-host", "ref-parent")), true, "real parent on parentAgent.hostId is marked");
  assert.equal(keys.has(agentStateKey("h-child", "ref-parent")), false, "same-id parent on the child host is never marked");
  const index = indexOf(rows);
  const realView = index.views.get(wsRef("ref-host", "w-real").key);
  const decoyView = index.views.get(wsRef("h-child", "w-child").key);
  assert.equal(realView.visibleRows.find((row) => row.id === "ref-parent").stateBucket, "waiting");
  assert.equal(decoyView.visibleRows.find((row) => row.id === "ref-parent").stateBucket, "done");
});
