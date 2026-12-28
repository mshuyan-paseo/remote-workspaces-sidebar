/**
 * R201 — idle parent sessions with active child sessions show the unified
 * "waiting" state (Clock) without weakening R165 priority or R72 child hiding.
 *
 * Written before the production change: every scenario below is part of the
 * red baseline on the old baseline and turns green only after the single
 * authoritative active-child roll-up is wired through the light + complete
 * snapshot paths.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as sessionModel from "../client/session-model.ts";
import * as officialState from "../client/official-agent-state.ts";
import {
  UNIFIED_SESSION_STATE_LABELS,
  UNIFIED_SESSION_STATE_ORDER,
  deriveUnifiedSessionState,
} from "../shared/session-state-machine.ts";
import {
  effectiveWorkspaceIndicator,
  indicatorColor,
  indicatorVisual,
  sessionCountColor,
  workspaceGroupKeys,
} from "../client/tree-model.ts";

const {
  buildSessionIndex,
  decodeSessionSnapshot,
  decorateSessionStates,
  encodeSessionGroup,
  mergeSessionSummaries,
  sessionStatusLabel,
  summarizeSessions,
} = sessionModel;
const { agentStateKey, deriveUnifiedAgentState } = officialState;

const NOW = Date.parse("2026-12-27T12:00:00.000Z");
const at = (minutesAgo) => new Date(NOW - minutesAgo * 60_000).toISOString();
const refKey = (hostId, id) => JSON.stringify([hostId, id]);
const agentRef = (hostId, id) => ({ kind: "agent", key: refKey(hostId, id), hostId, id });
const wsRef = (hostId, id) => ({ kind: "workspace", key: refKey(hostId, id), hostId, id });

const PARENT_AGENT_LABEL = "paseo.parent-agent-id";
const PARENT_SERVER_LABEL = "paseo.parent-server-id";
const WORKER_ROLE_LABEL = "dsh-orchestrator.role";

const COLORS = Object.freeze({
  surface0: "#ffffff",
  surface1: "#f4f4f5",
  surface2: "#e4e4e7",
  border: "#d4d4d8",
  foreground: "#09090b",
  foregroundMuted: "#71717a",
  accent: "#16a34a",
  accentForeground: "#ffffff",
  statusSuccess: "#22c55e",
  statusWarning: "#d97706",
  statusDanger: "#dc2626",
});
const NO_BG = { showBackgroundSessions: false, searchTerms: [] };

/** Real public `PluginAgentSnapshot`-shaped light snapshot. */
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

/** Complete `PaseoAgent`-shaped snapshot consumed by the official directory. */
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
  const group = encodeSessionGroup(agent);
  const row = decodeSessionSnapshot(group.title);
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
  return buildSessionIndex(rows, { ...NO_BG, nowMs: NOW, ...options }, previous);
}

function expectWaitingWorkspace(view, parentId) {
  assert.ok(view, "parent workspace has a sessions view");
  assert.deepEqual(view.visibleRows.map((row) => row.id), [parentId], "R72: only the top-level parent is visible");
  const parent = view.visibleRows[0];
  assert.equal(parent.stateBucket, "waiting", "idle parent with an active child is promoted to unified waiting");
  assert.equal(sessionStatusLabel(parent), UNIFIED_SESSION_STATE_LABELS.waiting);
  assert.equal(parent.stateBucket === "done" || parent.stateBucket === "needs_review", false, "parent never remains gray done / green review while a child is active");
  assert.deepEqual(ids(view.listedTree.roots), [parentId], "default listed tree contains the waiting parent");
  assert.deepEqual(view.listedTree.roots[0].children, [], "the child never nests under the parent in the display tree");
  assert.deepEqual(view.summaryAll, {
    total: 1,
    running: 0,
    active: 1,
    leadKind: "waiting",
    state: "waiting",
    idle: 0,
  }, "workspace summary counts exactly one active waiting top-level session, not the child");
  assert.equal(view.unlistedIdle, 0, "the waiting parent is not hidden as idle");
  assert.equal(view.unlistedIdleInOwnSearch, 0);
}

function ids(nodes) {
  return nodes.map((node) => node.row.id);
}

function parentKeysFor(rows, options = {}) {
  assert.equal(typeof sessionModel.computeActiveChildParentKeys, "function", "R201: session-model must export the pure active-child parent roll-up");
  return sessionModel.computeActiveChildParentKeys(rows, { nowMs: NOW, ...options });
}

const dshWorkerLabels = (parentId, extra = {}) => ({
  [WORKER_ROLE_LABEL]: "worker",
  [PARENT_AGENT_LABEL]: parentId,
  ...extra,
});

/* ---------------------------------------------------------------------------------------------
 * Wire / source projection: the light title must carry concrete parent references
 * ------------------------------------------------------------------------------------------- */

test("R201 wire: light snapshots encode concrete parentAgentId/parentServerId (labels win, legacy decodes) and archivedAt for both snapshot paths", () => {
  assert.equal(typeof officialState.resolveSessionParentAddress, "function", "R201: official-agent-state must export the pure parent-address resolver");

  // Local dsh-orchestrator worker: parentAgent=null and parentAgentId=null, parent comes only from labels.
  const localWorker = lightAgent("h1", "w1", "worker-local", {
    status: "running",
    title: "worker 子会话",
    labels: dshWorkerLabels("parent-main"),
  });
  const localWire = JSON.parse(encodeSessionGroup(localWorker).title);
  assert.equal(localWire.isChild, true);
  assert.equal(localWire.parentAgentId, "parent-main", "light wire must preserve concrete parent id from labels");
  assert.equal(localWire.parentServerId, "h1", "absent parent-server label resolves to the child's own host");
  const localRow = lightRow(localWorker);
  assert.equal(localRow.parentAgentId, "parent-main");
  assert.equal(localRow.parentServerId, "h1");

  // Cross-host worker: explicit parent-server-id label points at the remote parent host.
  const remoteWire = JSON.parse(encodeSessionGroup(lightAgent("h2", "w2", "worker-remote", {
    status: "running",
    labels: dshWorkerLabels("parent-main", { [PARENT_SERVER_LABEL]: " h1 " }),
  })).title);
  assert.equal(remoteWire.parentAgentId, "parent-main");
  assert.equal(remoteWire.parentServerId, "h1", "parent-server label is trimmed and authoritative for host location");

  // Priority: labels["paseo.parent-agent-id"] > parentAgentId > parentAgent.id; labels parent-server-id > own host.
  const priority = officialState.resolveSessionParentAddress({
    hostId: "h-child",
    labels: { [PARENT_AGENT_LABEL]: " label-parent ", [PARENT_SERVER_LABEL]: " label-host " },
    parentAgentId: "direct-parent",
    parentAgent: agentRef("ref-host", "ref-parent"),
  });
  assert.deepEqual(priority, { parentAgentId: "label-parent", parentServerId: "label-host" });
  const direct = officialState.resolveSessionParentAddress({
    hostId: "h-child",
    labels: {},
    parentAgentId: " direct-parent ",
    parentAgent: agentRef("ref-host", "ref-parent"),
  });
  assert.deepEqual(direct, { parentAgentId: "direct-parent", parentServerId: "h-child" }, "parentAgentId beats parentAgent.id; host falls back to the child host");
  const refOnly = officialState.resolveSessionParentAddress({
    hostId: "h-child",
    labels: {},
    parentAgentId: null,
    parentAgent: agentRef("ref-host", "ref-parent"),
  });
  assert.deepEqual(refOnly, { parentAgentId: "ref-parent", parentServerId: "ref-host" }, "S2: parentAgent pointer fallback also carries parentAgent.hostId (trimmed) for cross-host refs; blank ref host falls back to the child host");
  assert.equal(officialState.resolveSessionParentAddress({ hostId: "h1", labels: {}, parentAgentId: null, parentAgent: null }), null);
  assert.equal(officialState.resolveSessionParentAddress({ hostId: "h1", labels: { [PARENT_AGENT_LABEL]: "   " }, parentAgentId: "", parentAgent: null }), null, "blank pointers never invent a parent");

  // Wire encodings of direct parentAgentId and parentAgent ref fallbacks.
  const directWire = JSON.parse(encodeSessionGroup(lightAgent("h-child", "w1", "direct-worker", {
    status: "running",
    parentAgentId: "direct-parent",
    parentAgent: agentRef("h9", "ref-parent"),
  })).title);
  assert.equal(directWire.parentAgentId, "direct-parent");
  assert.equal(directWire.parentServerId, "h-child");
  const refWire = JSON.parse(encodeSessionGroup(lightAgent("h-child", "w1", "ref-worker", {
    status: "running",
    parentAgent: agentRef("h9", "ref-parent"),
    parentAgentId: null,
  })).title);
  assert.equal(refWire.parentAgentId, "ref-parent");
  assert.equal(refWire.parentServerId, "h9", "S2: new light wire encodes parentAgent.hostId, matching legacy wire decoding");

  // Archived timestamp is projected for light rows, so active-child detection honors !archivedAt on both paths.
  const archivedWorker = lightAgent("h1", "w1", "worker-archived", {
    status: "running",
    archivedAt: at(1),
    labels: dshWorkerLabels("parent-main"),
  });
  const archivedWire = JSON.parse(encodeSessionGroup(archivedWorker).title);
  assert.equal(archivedWire.archivedAt, at(1));
  assert.equal(lightRow(archivedWorker).archivedAt, at(1));

  // Legacy wires written before R201 decode with the old tolerance; parentAgent refs still recover a parent id.
  const pointerLegacy = JSON.parse(encodeSessionGroup(lightAgent("h1", "w1", "legacy-pointer-worker", {
    status: "running",
    parentAgent: agentRef("h1", "legacy-parent"),
  })).title);
  delete pointerLegacy.parentAgentId;
  delete pointerLegacy.parentServerId;
  delete pointerLegacy.archivedAt;
  const decodedPointer = decodeSessionSnapshot(JSON.stringify(pointerLegacy));
  assert.ok(decodedPointer, "legacy parent ref wire still decodes");
  assert.equal(decodedPointer.isChild, true);
  assert.equal(decodedPointer.parentAgentId, "legacy-parent", "legacy parentAgent ref backfills the concrete parent id");
  assert.equal(decodedPointer.parentServerId, "h1");
  const labelLegacy = JSON.parse(encodeSessionGroup(localWorker).title);
  delete labelLegacy.parentAgentId;
  delete labelLegacy.parentServerId;
  const decodedLabelLegacy = decodeSessionSnapshot(JSON.stringify(labelLegacy));
  assert.ok(decodedLabelLegacy, "legacy label-only child wire still decodes and remains hidden");
  assert.equal(decodedLabelLegacy.isChild, true);
  assert.equal(decodedLabelLegacy.parentAgentId ?? null, null, "an old label-only wire cannot invent a parent pointer");
  for (const bogus of [42, {}, true]) {
    const malformed = { ...JSON.parse(encodeSessionGroup(localWorker).title), parentAgentId: bogus };
    assert.equal(decodeSessionSnapshot(JSON.stringify(malformed)), null, `malformed parentAgentId ${JSON.stringify(bogus)} is rejected fail-closed`);
    const malformedServer = { ...JSON.parse(encodeSessionGroup(localWorker).title), parentServerId: bogus };
    assert.equal(decodeSessionSnapshot(JSON.stringify(malformedServer)), null, `malformed parentServerId ${JSON.stringify(bogus)} is rejected fail-closed`);
    const malformedArchived = { ...JSON.parse(encodeSessionGroup(localWorker).title), archivedAt: bogus };
    assert.equal(decodeSessionSnapshot(JSON.stringify(malformedArchived)), null, `malformed archivedAt ${JSON.stringify(bogus)} is rejected fail-closed`);
  }
});

/* ---------------------------------------------------------------------------------------------
 * Primary scenario: local dsh-orchestrator worker → parent & workspace waiting, counts 1/1
 * ------------------------------------------------------------------------------------------- */

test("R201 local dsh-orchestrator worker: light and complete snapshots both promote an idle waitingOn=0 parent to waiting, and workspace/pinned/status aggregation shows active 1/1", () => {
  const parent = lightAgent("h1", "w-main", "parent-main", {
    status: "idle",
    waitingOn: 0,
    title: "LoserPlayer TV 热门榜单定制改造",
    lastActivityAt: at(1),
  });
  const worker = lightAgent("h1", "w-main", "worker-1", {
    status: "running",
    title: "worker 实现榜单任务",
    labels: dshWorkerLabels("parent-main"),
    lastActivityAt: at(0),
  });
  const rows = toRows([parent, worker]);
  const W = wsRef("h1", "w-main").key;

  // Path 1: light rows only.
  const light = indexOf(rows);
  const lightView = light.views.get(W);
  expectWaitingWorkspace(lightView, "parent-main");
  assert.equal(lightView.titleHit, false);
  assert.equal(lightView.summaryMatched.state, "waiting");
  assert.equal(lightView.summaryMatched.active, 1);
  assert.equal(lightView.withIdleTree.summary.state, "waiting", "explicit idle view also keeps the waiting state");

  // Workspace/pinned/status/project aggregation consumes the same promoted summary.
  assert.equal(effectiveWorkspaceIndicator("done", lightView.summaryAll), "waiting", "gray native done is overridden by the waiting parent aggregate");
  assert.equal(effectiveWorkspaceIndicator("attention", lightView.summaryAll), "waiting");
  const visual = indicatorVisual(effectiveWorkspaceIndicator("done", lightView.summaryAll), COLORS);
  assert.equal(visual.indicator, "waiting");
  assert.equal(visual.glyphKind, "waiting", "workspace glyph is the static waiting Clock, never a done check or spinner");
  assert.equal(visual.label, "等待中");
  assert.equal(indicatorColor("waiting", COLORS), sessionCountColor(lightView.summaryAll.leadKind, COLORS), "active count numerator uses the same waiting accent as the glyph");
  assert.notEqual(sessionCountColor(lightView.summaryAll.leadKind, COLORS), COLORS.foregroundMuted, "count numerator is never gray done");
  const pinnedSummary = mergeSessionSummaries([lightView.summaryAll]);
  assert.equal(pinnedSummary.state, "waiting");
  assert.deepEqual({ ...pinnedSummary }, { ...lightView.summaryAll }, "the pinned section summary inherits the workspace waiting aggregate");
  const groupKeys = workspaceGroupKeys({
    hostId: "h1",
    project: null,
    pinnedAt: null,
    labels: [],
    background: false,
    branch: null,
    createdAt: at(30),
    lastPromptAt: at(1),
    statusEnteredAt: null,
    indicator: "done",
    indicatorLabel: null,
    metadata: {},
  }, () => effectiveWorkspaceIndicator("done", lightView.summaryAll));
  assert.ok(groupKeys.some((entry) => (typeof entry === "string" ? entry : entry.key) === "status:waiting"), "the workspace joins the status:waiting group");
  assert.equal(groupKeys.some((entry) => (typeof entry === "string" ? entry : entry.key) === "status:done"), false, "it never remains in the done group while its child runs");

  // Path 2: complete official snapshots arrive (live directory) — identical result, zero flash back to done.
  const completeParent = completeAgent("parent-main", {
    status: "idle",
    waitingOn: 0,
    requiresAttention: false,
    title: "LoserPlayer TV 热门榜单定制改造",
    updatedAt: at(1),
  });
  const completeWorker = completeAgent("worker-1", {
    status: "running",
    title: "worker 实现榜单任务",
    updatedAt: at(0),
    labels: dshWorkerLabels("parent-main"),
  });
  const full = stateMap("h1", [completeParent, completeWorker]);
  const complete = indexOf(rows, { fullAgentStates: full, liveAgentHostIds: new Set(["h1"]) });
  const completeView = complete.views.get(W);
  expectWaitingWorkspace(completeView, "parent-main");
  assert.deepEqual({ ...completeView.summaryAll }, { ...lightView.summaryAll }, "light and complete paths produce byte-identical summaries");
  assert.equal(completeView.visibleRows[0].stateBucket, lightView.visibleRows[0].stateBucket, "light and complete paths produce the same parent state");

  // Complete path also works when light rows are still the only source of child parent labels
  // (a complete payload that omitted optional lineage fields must not degrade/flash the parent).
  const completeWithoutLineage = stateMap("h1", [
    completeParent,
    completeAgent("worker-1", { status: "running", title: "worker 实现榜单任务", updatedAt: at(0), labels: {} }),
  ]);
  const fallback = indexOf(rows, { fullAgentStates: completeWithoutLineage, liveAgentHostIds: new Set(["h1"]) });
  expectWaitingWorkspace(fallback.views.get(W), "parent-main");

  // Complete directory-only child (light projection momentarily lagging/absent) still marks the parent.
  const parentOnlyRows = rows.filter((row) => row.id === "parent-main");
  const fullOnlyChild = indexOf(parentOnlyRows, { fullAgentStates: full, liveAgentHostIds: new Set(["h1"]) });
  expectWaitingWorkspace(fullOnlyChild.views.get(W), "parent-main");
});

test("R201 R72 guard: active worker children stay hidden from top-level lists, idle view, search and every count; only the parent promotes", () => {
  const parent = lightAgent("h1", "w-main", "parent-main", { status: "idle", title: "编排父会话" });
  const workers = [
    lightAgent("h1", "w-main", "worker-a", { status: "running", title: "隐藏 worker 甲", labels: dshWorkerLabels("parent-main") }),
    lightAgent("h1", "w-main", "worker-b", { status: "running", title: "隐藏 worker 乙", labels: dshWorkerLabels("parent-main") }),
    lightAgent("h1", "w-main", "worker-c", { status: "running", title: "隐藏 worker 丙", labels: dshWorkerLabels("parent-main") }),
    lightAgent("h1", "w-cross", "worker-cross-ws", { status: "running", title: "隐藏跨区 worker", labels: dshWorkerLabels("parent-main") }),
  ];
  const rows = toRows([parent, ...workers]);
  const index = indexOf(rows);
  const view = index.views.get(wsRef("h1", "w-main").key);
  expectWaitingWorkspace(view, "parent-main");
  assert.equal(view.summaryAll.total, 1, "three running workers do not inflate total");
  assert.equal(view.summaryAll.active, 1, "workers do not inflate active");
  assert.equal(view.summaryAll.running, 0, "the waiting parent is not counted as running");
  assert.equal(view.summaryAll.idle, 0);
  assert.equal(view.listedTree.summary.total, 1);
  assert.equal(view.withIdleTree.roots.length, 1);
  assert.equal(view.withIdleTree.roots[0].row.id, "parent-main");
  assert.equal(view.withIdleTree.roots[0].children.length, 0);
  assert.equal(index.views.has(wsRef("h1", "w-cross").key), false, "a workspace containing only active worker children still has no sessions view");
  assert.equal(index.views.has(wsRef("h1", "w-cross").key), false, "R72: child-only workspace stays zero sessions");
  for (const term of ["worker", "隐藏 worker"]) {
    const searched = indexOf(rows, { searchTerms: [term] });
    for (const candidate of searched.views.values()) {
      assert.equal(candidate.titleHit, false, `search ${term}: no top-level title hit`);
      assert.deepEqual(candidate.titleMatches, [], `search ${term}: children never match`);
      assert.deepEqual(candidate.visibleRows.map((row) => row.id), ["parent-main"]);
    }
  }
  const withBackground = indexOf(rows, { showBackgroundSessions: true });
  assert.deepEqual(withBackground.views.get(wsRef("h1", "w-main").key).visibleRows.map((row) => row.id), ["parent-main"], "background preference still never promotes children");
  assert.equal(summarizeSessions(rows).total, 5, "the raw unfiltered snapshot still contains every worker for archive prediction; filtering happens at the index source");
});

/* ---------------------------------------------------------------------------------------------
 * Cross-host, multi-level propagation, cycle protection
 * ------------------------------------------------------------------------------------------- */

test("R201 cross-host: parent-server-id label routes an active remote child to the parent on another host; absent label stays same-host", () => {
  const parent = lightAgent("h1", "w-home", "parent-home", { status: "idle", title: "家-pc 主会话" });
  const remoteWorker = lightAgent("h2", "w-remote", "worker-remote", {
    status: "running",
    title: "远端 worker",
    labels: dshWorkerLabels("parent-home", { [PARENT_SERVER_LABEL]: "h1" }),
  });
  const rows = toRows([parent, remoteWorker]);
  const index = indexOf(rows);
  const view = index.views.get(wsRef("h1", "w-home").key);
  expectWaitingWorkspace(view, "parent-home");
  assert.equal(index.views.has(wsRef("h2", "w-remote").key), false, "remote worker-only workspace still shows zero sessions");
  const keys = parentKeysFor(rows);
  assert.equal(keys.has(agentStateKey("h1", "parent-home")), true, "cross-host label pins the parent on h1");
  assert.equal(keys.has(agentStateKey("h2", "parent-home")), false, "it must not mark a same-id agent on the child host");

  // Complete snapshots across hosts agree with the light path.
  const full = new Map([
    [agentStateKey("h1", "parent-home"), completeAgent("parent-home", { status: "idle" })],
    [agentStateKey("h2", "worker-remote"), completeAgent("worker-remote", {
      status: "running",
      labels: dshWorkerLabels("parent-home", { [PARENT_SERVER_LABEL]: "h1" }),
    })],
  ]);
  const complete = indexOf(rows, { fullAgentStates: full, liveAgentHostIds: new Set(["h1", "h2"]) });
  expectWaitingWorkspace(complete.views.get(wsRef("h1", "w-home").key), "parent-home");
  assert.deepEqual({ ...complete.views.get(wsRef("h1", "w-home").key).summaryAll }, { ...view.summaryAll });

  // Without parent-server-id the child points at its own host, so the h1 parent stays genuinely done.
  const sameHostOnlyChild = lightAgent("h2", "w-remote", "worker-same-host", {
    status: "running",
    title: "同机同 id worker",
    labels: dshWorkerLabels("parent-home"),
  });
  const noServerRows = toRows([parent, sameHostOnlyChild]);
  const noServer = indexOf(noServerRows);
  const homeView = noServer.views.get(wsRef("h1", "w-home").key);
  assert.equal(homeView.visibleRows[0].stateBucket, "done", "unrelated same-id parent on another host is not promoted");
  const noServerKeys = parentKeysFor(noServerRows);
  assert.equal(noServerKeys.has(agentStateKey("h2", "parent-home")), true);
  assert.equal(noServerKeys.has(agentStateKey("h1", "parent-home")), false);
});

test("R201 multi-level: main idle → child idle → grandchild running/waiting/initializing marks every ancestor main waiting; finished/error grandchildren release it", () => {
  const parent = lightAgent("h1", "w-tree", "main-a", { status: "idle", title: "主会话 A" });
  const child = lightAgent("h1", "w-tree", "child-b", {
    status: "idle",
    title: "中间子会话 B",
    labels: dshWorkerLabels("main-a"),
  });
  const buildGrandchild = (id, extra) => lightAgent("h1", "w-tree", id, {
    title: `孙会话 ${id}`,
    labels: dshWorkerLabels("child-b"),
    ...extra,
  });

  for (const [label, grandchildExtra] of [
    ["running", { status: "running" }],
    ["waiting via backgroundWork", { status: "idle", backgroundWork: { count: 1 } }],
    ["waiting via full waitingOn", { status: "idle", waitingOn: 2, backgroundWork: { count: 0 } }],
    ["initializing", { status: "initializing" }],
  ]) {
    const grandchild = buildGrandchild(`grand-${label.length}`, grandchildExtra);
    const agents = [parent, child, grandchild];
    const rows = toRows(agents);
    if (label === "waiting via full waitingOn") {
      // Light row has no waitingOn field; the complete directory is what knows the idle child waits on 2 items.
      const lightOnly = indexOf(rows);
      assert.equal(lightOnly.views.get(wsRef("h1", "w-tree").key).visibleRows[0].stateBucket, "done", "light-only cannot see waitingOn that its projection does not carry");
      const full = stateMap("h1", [
        completeAgent("main-a", { status: "idle" }),
        completeAgent("child-b", { status: "idle", labels: dshWorkerLabels("main-a") }),
        completeAgent(`grand-${label.length}`, { status: "idle", waitingOn: 2, labels: dshWorkerLabels("child-b") }),
      ]);
      const complete = indexOf(rows, { fullAgentStates: full, liveAgentHostIds: new Set(["h1"]) });
      expectWaitingWorkspace(complete.views.get(wsRef("h1", "w-tree").key), "main-a");
      const fullKeys = parentKeysFor(rows, { fullAgentStates: full, liveAgentHostIds: new Set(["h1"]) });
      assert.equal(fullKeys.has(agentStateKey("h1", "main-a")), true, `${label}: complete waitingOn propagates to the top-level main A`);
      assert.equal(fullKeys.has(agentStateKey("h1", "child-b")), true, `${label}: the direct parent child B is on the complete ancestor chain`);
      continue;
    }
    const keys = parentKeysFor(rows);
    assert.equal(keys.has(agentStateKey("h1", "main-a")), true, `${label}: active grandchild propagates to the top-level main A`);
    assert.equal(keys.has(agentStateKey("h1", "child-b")), true, `${label}: the direct parent child B is on the ancestor chain`);
    const index = indexOf(rows);
    expectWaitingWorkspace(index.views.get(wsRef("h1", "w-tree").key), "main-a");
  }

  // A finished/unread-error grandchild is not active: B and A both fall back to their real state.
  for (const [label, grandchildExtra] of [
    ["idle", { status: "idle" }],
    ["closed", { status: "closed" }],
    ["done-unread", { status: "idle", requiresAttention: true, attentionReason: "finished" }],
    ["error", { status: "error", requiresAttention: true, attentionReason: "error" }],
    ["archived", { status: "running", archivedAt: at(1) }],
  ]) {
    const grandchild = buildGrandchild(`grand-inactive-${label}`, grandchildExtra);
    const rows = toRows([parent, child, grandchild]);
    const keys = parentKeysFor(rows);
    assert.equal(keys.has(agentStateKey("h1", "main-a")), false, `${label}: inactive grandchild never marks main A`);
    const index = indexOf(rows);
    const view = index.views.get(wsRef("h1", "w-tree").key);
    assert.equal(view.visibleRows.length, 1, `${label}: only main A is top-level`);
    assert.equal(view.visibleRows[0].stateBucket, "done", `${label}: main A stays done when no descendant is active`);
  }
});

test("R201 cycle guard: cyclic and self-referential parent pointers terminate deterministically and never promote an unrelated main session", { timeout: 5000 }, () => {
  const main = lightAgent("h1", "w-main", "unrelated-main", { status: "idle", title: "无关主会话" });
  const cycleA = lightAgent("h1", "w-cycle", "cycle-a", { status: "running", title: "环 A", labels: dshWorkerLabels("cycle-b") });
  const cycleB = lightAgent("h1", "w-cycle", "cycle-b", { status: "running", title: "环 B", labels: dshWorkerLabels("cycle-a") });
  const selfParent = lightAgent("h1", "w-cycle", "self-parent", { status: "running", title: "自指", labels: dshWorkerLabels("self-parent") });
  const rows = toRows([main, cycleA, cycleB, selfParent]);
  const keys = parentKeysFor(rows);
  assert.equal(keys.has(agentStateKey("h1", "cycle-a")), true);
  assert.equal(keys.has(agentStateKey("h1", "cycle-b")), true);
  assert.equal(keys.has(agentStateKey("h1", "self-parent")), false, "a self-parent is not its own ancestor and never marks itself");
  assert.equal(keys.has(agentStateKey("h1", "unrelated-main")), false, "cycle keys never leak into an unrelated main session");
  assert.equal(keys.size, 2, "finite visited set: only the two cyclic child identities are ever marked");
  const index = indexOf(rows);
  const mainView = index.views.get(wsRef("h1", "w-main").key);
  assert.equal(mainView.visibleRows.length, 1);
  assert.equal(mainView.visibleRows[0].stateBucket, "done", "unrelated main stays done");
  assert.equal(index.views.has(wsRef("h1", "w-cycle").key), false, "cyclic children are still hidden by R72");
});

/* ---------------------------------------------------------------------------------------------
 * Release: idle / closed / archived / error children immediately restore the real parent state
 * ------------------------------------------------------------------------------------------- */

test("R201 release: when every active child becomes idle/closed/archived/error the parent immediately restores done or needs_review with zero waiting residue", () => {
  const parentDoneAgent = lightAgent("h1", "w-main", "parent-done", { status: "idle", title: "已完成父会话" });
  const parentReviewAgent = lightAgent("h1", "w-main", "parent-review", {
    status: "idle",
    requiresAttention: true,
    attentionReason: "finished",
    title: "待查看父会话",
  });
  const workerFor = (id, parentId, extra) => lightAgent("h1", "w-main", id, {
    title: `worker ${id}`,
    labels: dshWorkerLabels(parentId),
    ...extra,
  });
  const W = wsRef("h1", "w-main").key;

  // Parent real official state = done.
  const doneRows = toRows([parentDoneAgent]);
  let view = indexOf(doneRows).views.get(W);
  assert.equal(view.visibleRows[0].stateBucket, "done", "baseline without child is done");

  for (const [label, extra] of [
    ["running", { status: "running" }],
    ["waiting", { status: "idle", backgroundWork: { count: 1 } }],
    ["initializing", { status: "initializing" }],
  ]) {
    const rows = doneRows.concat(toRows([workerFor(`w-${label}`, "parent-done", extra)]));
    expectWaitingWorkspace(indexOf(rows).views.get(W), "parent-done");
  }

  for (const [label, extra] of [
    ["idle", { status: "idle" }],
    ["closed", { status: "closed" }],
    ["archived", { status: "running", archivedAt: at(1) }],
    ["error", { status: "error", requiresAttention: true, attentionReason: "error" }],
    ["error-read", { status: "error", requiresAttention: false, attentionReason: null }],
    ["finished-unread", { status: "idle", requiresAttention: true, attentionReason: "finished" }],
  ]) {
    const rows = doneRows.concat(toRows([workerFor(`w-${label}`, "parent-done", extra)]));
    const current = indexOf(rows).views.get(W);
    assert.equal(current.visibleRows.length, 1, `${label}: parent only`);
    assert.equal(current.visibleRows[0].stateBucket, "done", `${label}: child is not active so parent is immediately done`);
    assert.equal(current.summaryAll.active, 0, `${label}: active count returns to 0`);
    assert.equal(current.summaryAll.idle, 1);
    assert.equal(current.summaryAll.state, "done");
    assert.equal(current.listedTree.roots.length, 0, `${label}: done parent is hidden again by default`);
  }

  // Parent real official state = attention (finished unread) → needs_review, never stuck waiting.
  const reviewRows = toRows([parentReviewAgent]);
  assert.equal(indexOf(reviewRows).views.get(W).visibleRows[0].stateBucket, "needs_review");
  const withRunning = reviewRows.concat(toRows([workerFor("w-review-running", "parent-review", { status: "running" })]));
  expectWaitingWorkspace(indexOf(withRunning).views.get(W), "parent-review");
  for (const [label, extra] of [
    ["idle", { status: "idle" }],
    ["closed", { status: "closed" }],
    ["archived", { status: "running", archivedAt: at(1) }],
    ["error", { status: "error", requiresAttention: true, attentionReason: "error" }],
  ]) {
    const rows = reviewRows.concat(toRows([workerFor(`w-review-${label}`, "parent-review", extra)]));
    const current = indexOf(rows).views.get(W);
    assert.equal(current.visibleRows.length, 1, `${label}: parent only`);
    assert.equal(current.visibleRows[0].stateBucket, "needs_review", `${label}: parent restores green needs_review`);
    assert.equal(sessionStatusLabel(current.visibleRows[0]), "待查看");
    assert.equal(current.summaryAll.state, "needs_review");
    assert.equal(current.summaryAll.active, 1);
    assert.deepEqual(ids(current.listedTree.roots), ["parent-review"]);
  }

  // Complete-directory live update with the SAME cached light rows + previous index cache:
  // child finishes → parent immediately done; child starts again → parent waiting again.
  const completeParent = completeAgent("parent-done", { status: "idle", updatedAt: at(1) });
  const lightRows = toRows([
    parentDoneAgent,
    workerFor("w-full", "parent-done", { status: "running", updatedAt: at(0) }),
  ]);
  const runningFull = stateMap("h1", [completeParent, completeAgent("w-full", {
    status: "running", updatedAt: at(0), labels: dshWorkerLabels("parent-done"),
  })]);
  const first = indexOf(lightRows, { fullAgentStates: runningFull, liveAgentHostIds: new Set(["h1"]) });
  expectWaitingWorkspace(first.views.get(W), "parent-done");
  const idleFull = stateMap("h1", [completeParent, completeAgent("w-full", {
    status: "idle", updatedAt: at(-1), labels: dshWorkerLabels("parent-done"),
  })]);
  const second = indexOf(lightRows, { fullAgentStates: idleFull, liveAgentHostIds: new Set(["h1"]) }, first.cache);
  assert.equal(second.views.get(W).visibleRows[0].stateBucket, "done", "live complete update clears waiting even with cached light rows and previous index cache");
  assert.equal(second.views.get(W).summaryAll.active, 0);
  assert.equal(second.views.get(W).listedTree.roots.length, 0);
  const archivedFull = stateMap("h1", [completeParent, completeAgent("w-full", {
    status: "running", updatedAt: at(-2), archivedAt: at(-2), labels: dshWorkerLabels("parent-done"),
  })]);
  const third = indexOf(lightRows, { fullAgentStates: archivedFull, liveAgentHostIds: new Set(["h1"]) }, second.cache);
  assert.equal(third.views.get(W).visibleRows[0].stateBucket, "done", "archived complete child never holds the parent waiting");
  const restarted = indexOf(lightRows, { fullAgentStates: runningFull, liveAgentHostIds: new Set(["h1"]) }, third.cache);
  expectWaitingWorkspace(restarted.views.get(W), "parent-done");
});

/* ---------------------------------------------------------------------------------------------
 * Priority hard guards: needs_confirm / error / running / goal overlay outrank waiting
 * ------------------------------------------------------------------------------------------- */

test("R201 deriveUnifiedAgentState: hasActiveChild only lifts a non-child main from attention/done to waiting; needs_confirm, error, running and goalRunning outrank it", () => {
  assert.equal(typeof deriveUnifiedAgentState, "function");
  const mainDone = completeAgent("parent", { status: "idle" });
  const mainAttention = completeAgent("parent", { status: "idle", requiresAttention: true, attentionReason: "finished" });
  const mainRunning = completeAgent("parent", { status: "running" });
  const mainError = completeAgent("parent", { status: "error", requiresAttention: true, attentionReason: "error" });
  const mainPermission = completeAgent("parent", { status: "running", pendingPermissions: [{ id: "perm" }] });
  const mainPermissionReason = completeAgent("parent", { status: "idle", requiresAttention: true, attentionReason: "permission" });
  const mainWaiting = completeAgent("parent", { status: "idle", waitingOn: 2 });
  const mainGoallessAttention = completeAgent("parent", { status: "idle", requiresAttention: true, attentionReason: "finished" });

  // Baseline without the overlay stays exactly R165.
  assert.equal(deriveUnifiedAgentState(mainDone, { nowMs: NOW }), "done");
  assert.equal(deriveUnifiedAgentState(mainAttention, { nowMs: NOW }), "needs_review");
  assert.equal(deriveUnifiedAgentState(mainDone, { nowMs: NOW, hasActiveChild: false }), "done");
  assert.equal(deriveUnifiedAgentState(mainAttention, { nowMs: NOW, hasActiveChild: false }), "needs_review");

  // Promotion applies only to official attention/done of a non-child main session.
  assert.equal(deriveUnifiedAgentState(mainDone, { nowMs: NOW, hasActiveChild: true }), "waiting");
  assert.equal(deriveUnifiedAgentState(mainAttention, { nowMs: NOW, hasActiveChild: true }), "waiting");

  // Priority guards: never downgraded to waiting.
  assert.equal(deriveUnifiedAgentState(mainPermission, { nowMs: NOW, hasActiveChild: true }), "needs_confirm", "approval popup wins");
  assert.equal(deriveUnifiedAgentState(mainPermissionReason, { nowMs: NOW, hasActiveChild: true }), "needs_confirm");
  assert.equal(deriveUnifiedAgentState(mainError, { nowMs: NOW, hasActiveChild: true }), "error", "parent error wins");
  assert.equal(deriveUnifiedAgentState(mainRunning, { nowMs: NOW, hasActiveChild: true }), "running", "parent running wins");
  assert.equal(deriveUnifiedAgentState(mainWaiting, { nowMs: NOW, hasActiveChild: true }), "waiting", "an already-waiting parent stays waiting");
  assert.equal(deriveUnifiedAgentState(mainGoallessAttention, { nowMs: NOW, goalRunning: true, hasActiveChild: true }), "running", "goalRunning wins over active-child waiting");
  assert.equal(deriveUnifiedAgentState(mainDone, { nowMs: NOW, goalRunning: true, hasActiveChild: true }), "running");

  // Children never inherit the promotion; a child's own finished state stays done.
  const childAttention = completeAgent("child", {
    status: "idle", requiresAttention: true, attentionReason: "finished", parentAgentId: "parent",
  });
  const childDone = completeAgent("child", { status: "idle", parentAgentId: "parent" });
  const childRunning = completeAgent("child", { status: "running", parentAgentId: "parent" });
  assert.equal(deriveUnifiedAgentState(childAttention, { nowMs: NOW, hasActiveChild: true }), "done");
  assert.equal(deriveUnifiedAgentState(childDone, { nowMs: NOW, hasActiveChild: true }), "done");
  assert.equal(deriveUnifiedAgentState(childRunning, { nowMs: NOW, hasActiveChild: true }), "running");
  const labelChild = completeAgent("child", { status: "idle", requiresAttention: true, attentionReason: "finished", labels: dshWorkerLabels("parent") });
  assert.equal(deriveUnifiedAgentState(labelChild, { nowMs: NOW, hasActiveChild: true }), "done");

  // No seventh state is invented: every result stays inside the shared six-state vocabulary.
  for (const state of [mainDone, mainAttention, mainRunning, mainError, mainPermission, mainWaiting, childAttention]) {
    for (const hasActiveChild of [false, true]) {
      const result = deriveUnifiedAgentState(state, { nowMs: NOW, hasActiveChild });
      assert.ok(UNIFIED_SESSION_STATE_ORDER.includes(result), `${result} must be one of the six unified states`);
    }
  }
  assert.equal(UNIFIED_SESSION_STATE_ORDER.includes("waiting"), true);
});

test("R201 integration guards: QA pending card / approval / error / running parents keep their higher-priority state while an active worker exists; clearing QA falls to waiting", () => {
  const parent = lightAgent("h1", "w-main", "parent-main", { status: "running", title: "父会话" });
  const worker = lightAgent("h1", "w-main", "worker-1", { status: "running", title: "worker", labels: dshWorkerLabels("parent-main") });
  const W = wsRef("h1", "w-main").key;
  const REVIEW_PENDING = { source: "qa-v1", items: [{ unreadAssistant: false, awaitingExpiresAt: NOW + 60_000 }] };
  const REVIEW_UNREAD = { source: "qa-v1", items: [{ unreadAssistant: true, awaitingExpiresAt: null }] };
  const parentRow = lightRow(parent);
  const workerRow = lightRow(worker);

  // Light path: QA pending card (needs_confirm) wins even though parent would otherwise be promoted.
  for (const review of [REVIEW_PENDING, REVIEW_UNREAD]) {
    const decorated = decorateSessionStates([{ ...parentRow, workbenchReview: review }, workerRow], null, null, NOW);
    const parentDecorated = decorated.find((row) => row.id === "parent-main");
    assert.equal(parentDecorated.stateBucket, "needs_confirm", "actionable QA on the parent stays orange needs_confirm");
    assert.equal(sessionStatusLabel(parentDecorated), "待确认");
    assert.equal(decorated.find((row) => row.id === "worker-1").stateBucket, "running");
  }
  // Parent itself running: own running wins over waiting even though the worker is active.
  const runningIndex = indexOf([parentRow, workerRow]);
  const runningView = runningIndex.views.get(W);
  assert.equal(runningView.visibleRows[0].stateBucket, "running", "running parent stays running");
  assert.equal(runningView.summaryAll.state, "running");
  assert.equal(runningView.summaryAll.running, 1);
  assert.equal(runningView.summaryAll.active, 1);
  assert.equal(runningView.summaryAll.total, 1, "worker still excluded from totals");

  // Parent idle done, QA pending card wins; once QA clears (row without review) the same active child makes it waiting.
  const idleParent = lightAgent("h1", "w-main", "parent-main", { status: "idle", title: "父会话" });
  const idleRow = lightRow(idleParent);
  const qa = indexOf([{ ...idleRow, workbenchReview: REVIEW_PENDING }, workerRow]);
  assert.equal(qa.views.get(W).visibleRows[0].stateBucket, "needs_confirm", "idle parent with pending card is needs_confirm, not waiting");
  const cleared = indexOf([idleRow, workerRow]);
  expectWaitingWorkspace(cleared.views.get(W), "parent-main");

  // Error parent (unread official failed) wins; read error falls back to done → waiting because the child is active.
  const errorParent = lightAgent("h1", "w-main", "parent-main", {
    status: "error", requiresAttention: true, attentionReason: "error", title: "父会话",
  });
  const errorIndex = indexOf([lightRow(errorParent), workerRow]);
  const errorView = errorIndex.views.get(W);
  assert.equal(errorView.visibleRows[0].stateBucket, "error", "error parent stays red error");
  assert.equal(sessionStatusLabel(errorView.visibleRows[0]), "出错");
  const readErrorParent = lightAgent("h1", "w-main", "parent-main", {
    status: "error", requiresAttention: false, attentionReason: null, title: "父会话",
  });
  expectWaitingWorkspace(indexOf([lightRow(readErrorParent), workerRow]).views.get(W), "parent-main");

  // Complete path: real approval popup on parent wins; parent complete error wins; both never downgraded to waiting.
  const completeWorker = completeAgent("worker-1", { status: "running", updatedAt: at(0), labels: dshWorkerLabels("parent-main") });
  const rows = toRows([idleParent, worker]);
  const approvalFull = new Map([
    [agentStateKey("h1", "parent-main"), completeAgent("parent-main", { status: "running", pendingPermissions: [{ id: "perm" }], updatedAt: at(1) })],
    [agentStateKey("h1", "worker-1"), completeWorker],
  ]);
  const approvalView = indexOf(rows, { fullAgentStates: approvalFull, liveAgentHostIds: new Set(["h1"]) }).views.get(W);
  assert.equal(approvalView.visibleRows[0].stateBucket, "needs_confirm", "complete approval popup wins");
  const errorFull = new Map([
    [agentStateKey("h1", "parent-main"), completeAgent("parent-main", { status: "error", requiresAttention: true, attentionReason: "error", updatedAt: at(1) })],
    [agentStateKey("h1", "worker-1"), completeWorker],
  ]);
  const errorFullView = indexOf(rows, { fullAgentStates: errorFull, liveAgentHostIds: new Set(["h1"]) }).views.get(W);
  assert.equal(errorFullView.visibleRows[0].stateBucket, "error", "complete unread error wins");
  const runningFull = new Map([
    [agentStateKey("h1", "parent-main"), completeAgent("parent-main", { status: "running", updatedAt: at(1) })],
    [agentStateKey("h1", "worker-1"), completeWorker],
  ]);
  const runningFullView = indexOf(rows, { fullAgentStates: runningFull, liveAgentHostIds: new Set(["h1"]) }).views.get(W);
  assert.equal(runningFullView.visibleRows[0].stateBucket, "running", "complete own running wins");
  assert.equal(runningFullView.summaryAll.total, 1, "R72 count still excludes the worker");
});

test("R201 shared machine sanity: hasActiveChild never edits the shared six-state priority or child axioms", () => {
  // The shared template itself is untouched: priority order and direct transition inputs still behave exactly as R165.
  assert.deepEqual([...UNIFIED_SESSION_STATE_ORDER], ["needs_confirm", "error", "running", "waiting", "needs_review", "done"]);
  assert.equal(deriveUnifiedSessionState({ officialBucket: "attention", isChild: false, hasPendingWorkbenchConfirmation: false }), "needs_review");
  assert.equal(deriveUnifiedSessionState({ officialBucket: "attention", isChild: true, hasPendingWorkbenchConfirmation: false }), "done");
  assert.equal(deriveUnifiedSessionState({ officialBucket: "waiting", isChild: false, hasPendingWorkbenchConfirmation: false }), "waiting");
  assert.equal(deriveUnifiedSessionState({ officialBucket: "waiting", isChild: true, hasPendingWorkbenchConfirmation: false }), "waiting");
  assert.equal(deriveUnifiedSessionState({ officialBucket: "done", isChild: false, hasPendingWorkbenchConfirmation: true }), "needs_confirm");
  assert.equal(deriveUnifiedSessionState({ officialBucket: "failed", isChild: true, hasPendingWorkbenchConfirmation: false }), "error");
  // SessionStatusKind is still exactly the six-state vocabulary.
  assert.equal(typeof sessionModel.sessionStateBucket, "function");
});
