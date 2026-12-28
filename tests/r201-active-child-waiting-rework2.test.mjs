/**
 * R201 rework #2 — second independent cross-host review (R2-M1 + R2-S1).
 * Written before production changes and expected RED on d755f12:
 *   R2-M1: leaf and intermediate active-child checks must both treat the
 *          authoritative official bucket "failed" (unified child state "error")
 *          as ineligible, including raw status idle/running/initializing with
 *          requiresAttention=true + attentionReason="error"; finished-unread,
 *          normal done / read-error done, running, waiting and needs_confirm
 *          intermediates must keep conducting.
 *   R2-S1: without paseo.parent-server-id, a parentAgent ref whose trimmed id
 *          equals the final parent id contributes its trimmed hostId no matter
 *          whether the final id came from parentAgentId, a label or the ref;
 *          new wire and legacy wire must agree across hosts.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as sessionModel from "../client/session-model.ts";
import * as officialState from "../client/official-agent-state.ts";

const { buildSessionIndex, decodeSessionSnapshot, decorateSessionStates, encodeSessionGroup } = sessionModel;
const { agentStateKey, resolveSessionParentAddress } = officialState;

const NOW = Date.parse("2026-12-27T12:00:00.000Z");
const at = (minutesAgo) => new Date(NOW - minutesAgo * 60_000).toISOString();
const refKey = (hostId, id) => JSON.stringify([hostId, id]);
const agentRef = (hostId, id) => ({ kind: "agent", key: refKey(hostId, id), hostId, id });
const wsRef = (hostId, id) => ({ kind: "workspace", key: refKey(hostId, id), hostId, id });
const PARENT_AGENT_LABEL = "paseo.parent-agent-id";
const PARENT_SERVER_LABEL = "paseo.parent-server-id";
const NO_BG = { showBackgroundSessions: false, searchTerms: [], nowMs: NOW };
const W = wsRef("h1", "w-main").key;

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

function indexOf(rows, options = {}) {
  return buildSessionIndex(rows, { ...NO_BG, ...options });
}

function parentKeysFor(rows, options = {}) {
  return sessionModel.computeActiveChildParentKeys(rows, { nowMs: NOW, ...options });
}

function viewOf(rows, options = {}, workspaceKey = W) {
  return indexOf(rows, options).views.get(workspaceKey);
}

function expectParentWaiting(rows, parentId, options = {}, workspaceKey = W) {
  const view = viewOf(rows, options, workspaceKey);
  assert.ok(view, "parent workspace has a view");
  assert.deepEqual(view.visibleRows.map((row) => row.id), [parentId], "only the top-level parent is visible");
  assert.equal(view.visibleRows[0].stateBucket, "waiting", "parent is promoted to unified waiting");
  assert.deepEqual({ ...view.summaryAll }, { total: 1, running: 0, active: 1, leadKind: "waiting", state: "waiting", idle: 0 });
  return view;
}

function expectParentDone(rows, parentId, options = {}, workspaceKey = W) {
  const view = viewOf(rows, options, workspaceKey);
  assert.ok(view, "parent workspace has a view");
  assert.deepEqual(view.visibleRows.map((row) => row.id), [parentId], "only the top-level parent is visible");
  assert.equal(view.visibleRows[0].stateBucket, "done", "parent stays truly done");
  assert.deepEqual({ ...view.summaryAll }, { total: 1, running: 0, active: 0, leadKind: null, state: "done", idle: 1 });
  assert.equal(view.listedTree.roots.length, 0, "done parent stays hidden by default");
  return view;
}

/* ---------------------------------------------------------------------------------------------
 * R2-M1 — official failed / unified error truncates leaves and intermediates
 * ------------------------------------------------------------------------------------------- */

test("R201 rework R2-M1: official failed/error unread children are inactive on leaf and truncate intermediate conduction for idle/running/initializing on light and complete paths", () => {
  const parent = lightAgent("h1", "w-main", "parent-main", { status: "idle", title: "父会话" });
  const rawStatuses = ["idle", "running", "initializing"];

  // Leaf / light: raw status idle/running/initializing + unread error => official failed, unified error.
  for (const status of rawStatuses) {
    const child = lightAgent("h1", "w-main", `leaf-light-${status}`, {
      status,
      title: `叶子 ${status} 未读报错`,
      requiresAttention: true,
      attentionReason: "error",
      labels: dshWorkerLabels("parent-main"),
    });
    const rows = toRows([parent, child]);
    expectParentDone(rows, "parent-main");
    assert.equal(parentKeysFor(rows).has(agentStateKey("h1", "parent-main")), false, `light leaf ${status}+unread error never marks parent`);
    const decorated = decorateSessionStates(rows, null, null, NOW);
    assert.equal(decorated.find((row) => row.id === child.id).stateBucket, "error", `light leaf ${status}+unread error decorates as unified error`);
    assert.equal(decorated.find((row) => row.id === "parent-main").stateBucket, "done");
  }

  // Leaf / complete live: same official failed result even when raw lifecycle says running/initializing.
  for (const status of rawStatuses) {
    const rows = toRows([
      parent,
      lightAgent("h1", "w-main", "leaf-complete", { status: "idle", title: "完整叶子", labels: dshWorkerLabels("parent-main") }),
    ]);
    const full = stateMap("h1", [
      completeAgent("parent-main", { status: "idle", updatedAt: at(1) }),
      completeAgent("leaf-complete", {
        status,
        updatedAt: at(0),
        requiresAttention: true,
        attentionReason: "error",
        labels: dshWorkerLabels("parent-main"),
      }),
    ]);
    const options = { fullAgentStates: full, liveAgentHostIds: new Set(["h1"]) };
    expectParentDone(rows, "parent-main", options);
    assert.equal(parentKeysFor(rows, options).has(agentStateKey("h1", "parent-main")), false, `complete leaf ${status}+unread error never marks parent`);
    const decorated = decorateSessionStates(rows, full, new Set(["h1"]), NOW);
    assert.equal(decorated.find((row) => row.id === "leaf-complete").stateBucket, "error", `complete leaf ${status}+unread error decorates as unified error`);
    assert.equal(decorated.find((row) => row.id === "parent-main").stateBucket, "done");
  }

  // Intermediate / light: A -> B(idle/running/initializing + unread error) -> C(running); B must truncate, A stays done.
  const main = lightAgent("h1", "w-main", "main-a", { status: "idle", title: "主会话 A" });
  const grandchild = lightAgent("h1", "w-main", "grand-c", {
    status: "running", title: "孙会话 C", labels: dshWorkerLabels("child-b"),
  });
  const baseIntermediateRows = () => toRows([
    main,
    lightAgent("h1", "w-main", "child-b", { status: "idle", title: "中间子会话 B", labels: dshWorkerLabels("main-a") }),
    grandchild,
  ]);
  for (const status of rawStatuses) {
    const rows = baseIntermediateRows().map((row) => (row.id === "child-b" ? {
      ...row,
      status,
      requiresAttention: true,
      attentionReason: "error",
    } : row));
    const keys = parentKeysFor(rows);
    assert.equal(keys.has(agentStateKey("h1", "child-b")), false, `light intermediate ${status}+unread error is blocked (not marked)`);
    assert.equal(keys.has(agentStateKey("h1", "main-a")), false, `light intermediate ${status}+unread error truncates main A`);
    expectParentDone(rows, "main-a");
  }

  // Intermediate / complete live: same unified error truncation on the complete authority path.
  for (const status of rawStatuses) {
    const full = stateMap("h1", [
      completeAgent("main-a", { status: "idle", updatedAt: at(1) }),
      completeAgent("child-b", {
        status,
        updatedAt: at(0),
        requiresAttention: true,
        attentionReason: "error",
        labels: dshWorkerLabels("main-a"),
      }),
      completeAgent("grand-c", { status: "running", updatedAt: at(0), labels: dshWorkerLabels("child-b") }),
    ]);
    const options = { fullAgentStates: full, liveAgentHostIds: new Set(["h1"]) };
    const rows = baseIntermediateRows();
    const keys = parentKeysFor(rows, options);
    assert.equal(keys.has(agentStateKey("h1", "child-b")), false, `complete intermediate ${status}+unread error is blocked`);
    assert.equal(keys.has(agentStateKey("h1", "main-a")), false, `complete intermediate ${status}+unread error truncates main A`);
    expectParentDone(rows, "main-a", options);
  }

  // A pending QA card cannot override the authoritative failed/error exclusion on a leaf (error wins / never active).
  const parentRow = lightRow(parent);
  const failedLeafRow = {
    ...lightRow(lightAgent("h1", "w-main", "leaf-failed-qa", {
      status: "running", title: "报错且挂 QA", requiresAttention: true, attentionReason: "error",
      labels: dshWorkerLabels("parent-main"),
    })),
    workbenchReview: { source: "qa-v1", items: [{ unreadAssistant: true, awaitingExpiresAt: null }] },
  };
  expectParentDone([parentRow, failedLeafRow], "parent-main");
  assert.equal(parentKeysFor([parentRow, failedLeafRow]).has(agentStateKey("h1", "parent-main")), false, "failed official bucket excludes even when raw QA card is present");
});

test("R201 rework R2-M1: finished-unread, normal done/read-error done, running, waiting and needs_confirm intermediates still conduct on light and complete paths", () => {
  const main = lightAgent("h1", "w-main", "main-a", { status: "idle", title: "主会话 A" });
  const grandchild = lightAgent("h1", "w-main", "grand-c", {
    status: "running", title: "孙会话 C", labels: dshWorkerLabels("child-b"),
  });
  const baseRows = () => toRows([
    main,
    lightAgent("h1", "w-main", "child-b", { status: "idle", title: "中间子会话 B", labels: dshWorkerLabels("main-a") }),
    grandchild,
  ]);
  const validLight = [
    ["finished-unread", { status: "idle", requiresAttention: true, attentionReason: "finished" }],
    ["normal done", { status: "idle", requiresAttention: false, attentionReason: null }],
    ["read error on idle (official done)", { status: "idle", requiresAttention: false, attentionReason: "error" }],
    ["running", { status: "running", requiresAttention: false, attentionReason: null }],
    ["running with read error reason", { status: "running", requiresAttention: false, attentionReason: "error" }],
    ["initializing", { status: "initializing", requiresAttention: false, attentionReason: null }],
    ["waiting on background work", { status: "idle", backgroundWork: { count: 1 } }],
    ["needs_confirm via permission", { status: "idle", requiresAttention: false, attentionReason: "permission" }],
  ];
  for (const [label, extra] of validLight) {
    const rows = baseRows().map((row) => (row.id === "child-b" ? { ...row, ...extra } : row));
    const keys = parentKeysFor(rows);
    assert.equal(keys.has(agentStateKey("h1", "child-b")), true, `light ${label}: valid intermediate B marked`);
    assert.equal(keys.has(agentStateKey("h1", "main-a")), true, `light ${label}: valid intermediate B conducts to main A`);
    expectParentWaiting(rows, "main-a");
  }

  const validComplete = [
    ["complete finished-unread", { status: "idle", requiresAttention: true, attentionReason: "finished" }],
    ["complete normal done", { status: "idle", requiresAttention: false, attentionReason: null }],
    ["complete read error on idle (official done)", { status: "idle", requiresAttention: false, attentionReason: "error" }],
    ["complete running", { status: "running", requiresAttention: false, attentionReason: null }],
    ["complete running with read error reason", { status: "running", requiresAttention: false, attentionReason: "error" }],
    ["complete initializing", { status: "initializing", requiresAttention: false, attentionReason: null }],
    ["complete waitingOn", { status: "idle", waitingOn: 1 }],
    ["complete needs_confirm via permission reason", { status: "idle", requiresAttention: false, attentionReason: "permission" }],
  ];
  for (const [label, extra] of validComplete) {
    const full = stateMap("h1", [
      completeAgent("main-a", { status: "idle", updatedAt: at(1) }),
      completeAgent("child-b", { status: "idle", updatedAt: at(0), labels: dshWorkerLabels("main-a"), ...extra }),
      completeAgent("grand-c", { status: "running", updatedAt: at(0), labels: dshWorkerLabels("child-b") }),
    ]);
    const options = { fullAgentStates: full, liveAgentHostIds: new Set(["h1"]) };
    const rows = baseRows();
    const keys = parentKeysFor(rows, options);
    assert.equal(keys.has(agentStateKey("h1", "child-b")), true, `${label}: valid intermediate B marked`);
    assert.equal(keys.has(agentStateKey("h1", "main-a")), true, `${label}: valid intermediate B conducts to main A`);
    expectParentWaiting(rows, "main-a", options);
  }
});

/* ---------------------------------------------------------------------------------------------
 * R2-S1 — matching parentAgent.id lets its hostId win regardless of id source
 * ------------------------------------------------------------------------------------------- */

test("R201 rework R2-S1: parentAgent.hostId wins whenever parentAgent.id matches the final parent id, making new wire and legacy wire agree across hosts", () => {
  // Direct parentAgentId + same-id remote parentAgent ref.
  const directSameId = resolveSessionParentAddress({
    hostId: "h-child",
    labels: {},
    parentAgentId: "parent-x",
    parentAgent: agentRef("ref-host", "parent-x"),
  });
  assert.deepEqual(directSameId, { parentAgentId: "parent-x", parentServerId: "ref-host" }, "direct parentAgentId matching remote ref id borrows ref host");

  // Label parent id + same-id remote parentAgent ref (id/host trimmed).
  const labelSameId = resolveSessionParentAddress({
    hostId: "h-child",
    labels: dshWorkerLabels("parent-x"),
    parentAgentId: null,
    parentAgent: agentRef(" ref-host ", " parent-x "),
  });
  assert.deepEqual(labelSameId, { parentAgentId: "parent-x", parentServerId: "ref-host" }, "label parent id matching remote ref id borrows trimmed ref host");

  // Label wins over a different direct parentAgentId, and the matching ref follows the final label parent id.
  const labelWinsWithMatchingRef = resolveSessionParentAddress({
    hostId: "h-child",
    labels: dshWorkerLabels(" parent-x "),
    parentAgentId: "direct-other",
    parentAgent: agentRef("ref-host", "parent-x"),
  });
  assert.deepEqual(labelWinsWithMatchingRef, { parentAgentId: "parent-x", parentServerId: "ref-host" });

  // parent-server label remains the highest-priority host source.
  const labeledHostWins = resolveSessionParentAddress({
    hostId: "h-child",
    labels: dshWorkerLabels("parent-x", { [PARENT_SERVER_LABEL]: " label-host " }),
    parentAgentId: "parent-x",
    parentAgent: agentRef("ref-host", "parent-x"),
  });
  assert.deepEqual(labeledHostWins, { parentAgentId: "parent-x", parentServerId: "label-host" }, "parent-server label beats matching ref host");

  // Blank/missing ref host still falls back to the child host.
  const blankRefHost = resolveSessionParentAddress({
    hostId: "h-child",
    labels: {},
    parentAgentId: "parent-x",
    parentAgent: { kind: "agent", key: "k", hostId: "   ", id: "parent-x" },
  });
  assert.deepEqual(blankRefHost, { parentAgentId: "parent-x", parentServerId: "h-child" });
  const missingRefHost = resolveSessionParentAddress({
    hostId: "h-child",
    labels: dshWorkerLabels("parent-x"),
    parentAgentId: null,
    parentAgent: { kind: "agent", key: "k", id: "parent-x" },
  });
  assert.deepEqual(missingRefHost, { parentAgentId: "parent-x", parentServerId: "h-child" });

  // Different ref id must never leak its host into the final parent address.
  const directMismatch = resolveSessionParentAddress({
    hostId: "h-child",
    labels: {},
    parentAgentId: "parent-x",
    parentAgent: agentRef("ref-host", "other-id"),
  });
  assert.deepEqual(directMismatch, { parentAgentId: "parent-x", parentServerId: "h-child" }, "different ref id never borrows ref host");
  const labelMismatch = resolveSessionParentAddress({
    hostId: "h-child",
    labels: dshWorkerLabels("label-x"),
    parentAgentId: null,
    parentAgent: agentRef("ref-host", "other-id"),
  });
  assert.deepEqual(labelMismatch, { parentAgentId: "label-x", parentServerId: "h-child" }, "different ref id never borrows ref host for label source");

  // New wire + legacy wire equality for both mixed-lineage shapes, and cross-host attribution integration.
  const shapes = [
    ["direct parentAgentId + same-id remote ref", {
      labels: {},
      parentAgentId: "parent-x",
      parentAgent: agentRef("h-remote", "parent-x"),
    }],
    ["label + same-id remote ref", {
      labels: dshWorkerLabels("parent-x"),
      parentAgentId: null,
      parentAgent: agentRef("h-remote", "parent-x"),
    }],
  ];
  for (const [label, lineage] of shapes) {
    const worker = lightAgent("h-child", "w-child", `worker-${label.length}`, {
      status: "running",
      title: `混合父引用 ${label}`,
      ...lineage,
    });
    const wire = JSON.parse(encodeSessionGroup(worker).title);
    assert.equal(wire.parentAgentId, "parent-x", `${label}: parent id`);
    assert.equal(wire.parentServerId, "h-remote", `${label}: new wire uses matching parentAgent.hostId`);
    const newDecoded = decodeSessionSnapshot(JSON.stringify(wire));
    assert.ok(newDecoded, `${label}: new wire decodes`);
    const legacyWire = { ...wire };
    delete legacyWire.parentAgentId;
    delete legacyWire.parentServerId;
    delete legacyWire.archivedAt;
    const legacyDecoded = decodeSessionSnapshot(JSON.stringify(legacyWire));
    assert.ok(legacyDecoded, `${label}: legacy wire decodes`);
    for (const [wireKind, decoded] of [["new", newDecoded], ["legacy", legacyDecoded]]) {
      assert.equal(decoded.parentAgentId, "parent-x", `${label}/${wireKind}: parent id`);
      assert.equal(decoded.parentServerId, "h-remote", `${label}/${wireKind}: parent host equals matching ref host`);
    }
    for (const [wireKind, decoded] of [["new", newDecoded], ["legacy", legacyDecoded]]) {
      const decoyParent = lightRow(lightAgent("h-child", "w-child", "parent-x", { status: "idle", title: "h-child 同 ID 诱饵" }));
      const realParent = lightRow(lightAgent("h-remote", "w-real", "parent-x", { status: "idle", title: "h-remote 真实父会话" }));
      const rows = [decoyParent, realParent, decoded];
      const keys = parentKeysFor(rows);
      assert.equal(keys.has(agentStateKey("h-remote", "parent-x")), true, `${label}/${wireKind}: real remote parent marked`);
      assert.equal(keys.has(agentStateKey("h-child", "parent-x")), false, `${label}/${wireKind}: same-id child-host decoy never marked`);
      const index = indexOf(rows);
      assert.equal(index.views.get(wsRef("h-remote", "w-real").key).visibleRows.find((row) => row.id === "parent-x").stateBucket, "waiting");
      assert.equal(index.views.get(wsRef("h-child", "w-child").key).visibleRows.find((row) => row.id === "parent-x").stateBucket, "done");
    }
  }
});
