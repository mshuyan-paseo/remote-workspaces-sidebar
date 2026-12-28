/**
 * R72 / 派单 177 — workspace sessions only: sub-sessions (subagents) are never
 * listed and never counted, regardless of where they were created.
 *
 * Authority for the child criterion is paseo-island-reporter/server/filter.ts:
 * a session is a child when ANY signal holds —
 *   1. the snapshot parent field is non-empty (`parentAgent` / `parentAgentId`),
 *   2. labels own the `paseo.parent-agent-id` key,
 *   3. labels own the `paseo.parent-server-id` key.
 * `buildSessionIndex` drops every child row before grouping, while
 * `computeSessionArchiveImpact` keeps consuming the full unfiltered snapshot.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as sessionModel from "../client/session-model.ts";

const {
  allocateVisibleRoots,
  buildSessionIndex,
  computeSessionArchiveImpact,
  decodeSessionSnapshot,
  encodeSessionGroup,
  sessionArchiveSummary,
  summarizeSessions,
} = sessionModel;

const NOW = Date.parse("2026-12-23T12:00:00.000Z");
const at = (minutesAgo) => new Date(NOW - minutesAgo * 60_000).toISOString();
const refKey = (hostId, id) => JSON.stringify([hostId, id]);
const agentRef = (hostId, id) => ({ kind: "agent", key: refKey(hostId, id), hostId, id });
const wsRef = (hostId, id) => ({ kind: "workspace", key: refKey(hostId, id), hostId, id });

const PARENT_AGENT_LABEL = "paseo.parent-agent-id";
const PARENT_SERVER_LABEL = "paseo.parent-server-id";

/** A real public `PluginAgentSnapshot`-shaped object as passed to `encodeSessionGroup`. */
function makeAgent(hostId, workspaceId, id, extra = {}) {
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
    updatedAt: at(10),
    lastActivityAt: at(10),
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

function isChildSession(row) {
  assert.equal(typeof sessionModel.isChildSession, "function", "R72: session-model must export the pure isChildSession(row) helper");
  return sessionModel.isChildSession(row);
}

function toRows(agents) {
  const seen = new Set();
  const rows = [];
  for (const agent of agents) {
    const group = encodeSessionGroup(agent);
    if (seen.has(group.key)) continue;
    seen.add(group.key);
    const row = decodeSessionSnapshot(group.title);
    assert.ok(row, `encoded agent ${agent.hostId}:${agent.id} decodes`);
    rows.push(row);
  }
  return rows;
}

const ids = (nodes) => nodes.map((node) => node.row.id);
const W1 = refKey("h1", "w1");
const W_CROSS = refKey("h1", "w2");
const W_REMOTE = refKey("h2", "w3");
const NO_BG = { showBackgroundSessions: false, searchTerms: [] };

test("R72 child criterion: parentAgent, parentAgentId and either parent label (own key) encode as isChild; decode tolerates legacy wires", () => {
  const top = makeAgent("h1", "w1", "top-session", { title: "顶层会话", status: "running" });
  const topRow = toRows([top])[0];
  assert.equal(topRow.isChild, false, "a plain top-level session encodes isChild:false");
  assert.equal(isChildSession(topRow), false);

  const childCases = [
    ["snapshot parentAgent ref", { parentAgent: agentRef("h1", "top-session") }],
    ["snapshot parentAgentId only", { parentAgent: null, parentAgentId: "top-session" }],
    ["label paseo.parent-agent-id only", { parentAgent: null, parentAgentId: null, labels: { [PARENT_AGENT_LABEL]: "top-session" } }],
    ["label paseo.parent-server-id only", { parentAgent: null, parentAgentId: null, labels: { [PARENT_SERVER_LABEL]: "h2" } }],
    ["label own key with empty value still identifies a child", { labels: { [PARENT_AGENT_LABEL]: "" } }],
    ["label own key parent-server-id with remote id", { labels: { [PARENT_SERVER_LABEL]: "公司-pc", unrelated: "yes" } }],
  ];
  for (const [label, extra] of childCases) {
    const agent = makeAgent("h1", "w1", `child-${label.length}`, { title: `子会话 ${label}`, status: "running", ...extra });
    const row = toRows([agent])[0];
    assert.equal(row.isChild, true, `${label}: encoded row carries isChild:true`);
    assert.equal(isChildSession(row), true, `${label}: helper identifies the child`);
  }

  // The labels check is Object.hasOwn, exactly like the reporter: inherited
  // prototype keys are not own labels and never turn a top-level row into a child.
  const inherited = Object.create({ [PARENT_AGENT_LABEL]: "top-session" });
  inherited.unrelated = "own";
  const inheritedAgent = makeAgent("h1", "w1", "inherited-label", { labels: inherited });
  const inheritedRow = toRows([inheritedAgent])[0];
  assert.equal(inheritedRow.isChild, false, "inherited label keys are ignored");
  assert.equal(isChildSession(inheritedRow), false);
  // Empty parent fields are not non-empty signals.
  const emptyFields = toRows([makeAgent("h1", "w1", "empty-parent-fields", { parentAgent: null, parentAgentId: "" })])[0];
  assert.equal(emptyFields.isChild, false);
  assert.equal(isChildSession(emptyFields), false);

  // Raw row helper semantics: Boolean(row.isChild || row.parentAgent).
  assert.equal(isChildSession({ parentAgent: agentRef("h1", "p") }), true, "a row carrying only parentAgent is still a child");
  assert.equal(isChildSession({ isChild: true, parentAgent: null }), true, "the encoded label-derived flag is authoritative");
  assert.equal(isChildSession({ isChild: false, parentAgent: agentRef("h1", "p") }), true, "a contradictory legacy flag never promotes a row with a parent pointer");
  assert.equal(isChildSession({ parentAgent: null }), false);

  // Legacy cache tolerance: a v1 wire written before isChild existed falls
  // back to the parent pointer; invalid explicit isChild values stay rejected.
  const parentRefWire = JSON.parse(encodeSessionGroup(makeAgent("h1", "w1", "legacy-pointer", { parentAgent: agentRef("h1", "top-session") })).title);
  delete parentRefWire.isChild;
  const legacyPointer = decodeSessionSnapshot(JSON.stringify(parentRefWire));
  assert.ok(legacyPointer, "legacy wire without isChild still decodes");
  assert.equal(legacyPointer.isChild, true, "legacy parent-pointer row falls back to parentAgent");
  assert.equal(isChildSession(legacyPointer), true);

  const legacyTopWire = JSON.parse(encodeSessionGroup(top).title);
  delete legacyTopWire.isChild;
  const legacyTop = decodeSessionSnapshot(JSON.stringify(legacyTopWire));
  assert.ok(legacyTop);
  assert.equal(legacyTop.isChild, false, "legacy top-level wire without isChild decodes as not-a-child");
  assert.equal(isChildSession(legacyTop), false);

  for (const bogus of ["true", 1, null, {}]) {
    const malformed = { ...JSON.parse(encodeSessionGroup(top).title), isChild: bogus };
    assert.equal(decodeSessionSnapshot(JSON.stringify(malformed)), null, `malformed isChild ${JSON.stringify(bogus)} is rejected`);
  }
});

function r72Family() {
  const parent = makeAgent("h1", "w1", "parent", {
    title: "父编排会话", status: "idle", requiresAttention: true, attentionReason: "finished", lastActivityAt: at(10),
  });
  const siblingRun = makeAgent("h1", "w1", "sibling-run", { title: "同级运行会话", status: "running", lastActivityAt: at(2) });
  const topDone = makeAgent("h1", "w1", "top-done", { title: "顶层归档整理", status: "idle", lastActivityAt: at(50) });
  const topBackground = makeAgent("h1", "w1", "top-bg", { title: "顶层后台助手", status: "running", background: true, lastActivityAt: at(1) });

  // Every shape of descendant that must never be listed or counted.
  const childSameWorkspace = makeAgent("h1", "w1", "child-same-ws", {
    title: "隐藏子会话甲", status: "running", parentAgent: parent.ref, lastActivityAt: at(3),
  });
  const grandchild = makeAgent("h1", "w1", "grandchild", {
    title: "隐藏孙会话乙", status: "running", parentAgent: childSameWorkspace.ref, lastActivityAt: at(4),
  });
  const greatGrandchild = makeAgent("h1", "w1", "great-grandchild", {
    title: "隐藏曾孙会话丙", status: "error", requiresAttention: true, attentionReason: "error", parentAgent: grandchild.ref, lastActivityAt: at(5),
  });
  const backgroundChild = makeAgent("h1", "w1", "bg-child", {
    title: "隐藏后台子会话丁", status: "running", background: true, parentAgent: parent.ref, lastActivityAt: at(6),
  });
  const labelParentAgent = makeAgent("h1", "w1", "label-parent-agent", {
    title: "隐藏标签父标识戊", status: "running", parentAgent: null, parentAgentId: null, labels: { [PARENT_AGENT_LABEL]: "parent" }, lastActivityAt: at(7),
  });
  const labelParentServer = makeAgent("h1", "w1", "label-parent-server", {
    title: "隐藏标签父主机己", status: "running", parentAgent: null, parentAgentId: null, labels: { [PARENT_SERVER_LABEL]: "家-pc" }, lastActivityAt: at(8),
  });
  const parentIdOnly = makeAgent("h1", "w1", "parent-id-only", {
    title: "隐藏父ID字段庚", status: "running", parentAgent: null, parentAgentId: "parent", lastActivityAt: at(9),
  });
  // Same host, different workspace: child belongs to neither display list/count.
  const crossWorkspaceChild = makeAgent("h1", "w2", "cross-workspace-child", {
    title: "隐藏跨工作区子会话辛", status: "running", parentAgent: parent.ref, lastActivityAt: at(11),
  });
  // Cross-host child lives on h2's own registry/workspace.
  const crossHostChild = makeAgent("h2", "w3", "cross-host-child", {
    title: "隐藏跨主机子会话壬", status: "running", parentAgent: parent.ref, lastActivityAt: at(12),
  });
  const crossHostGrandchild = makeAgent("h2", "w3", "cross-host-grandchild", {
    title: "隐藏跨主机孙会话癸", status: "running", parentAgent: crossHostChild.ref, lastActivityAt: at(13),
  });
  const remoteTop = makeAgent("h2", "w3", "remote-top", { title: "远端顶层会话", status: "running", lastActivityAt: at(14) });

  const agents = [
    parent, siblingRun, topDone, topBackground,
    childSameWorkspace, grandchild, greatGrandchild, backgroundChild,
    labelParentAgent, labelParentServer, parentIdOnly,
    crossWorkspaceChild, crossHostChild, crossHostGrandchild, remoteTop,
  ];
  return { agents, parent, rows: toRows(agents) };
}

test("R72 source exclusion: buildSessionIndex drops every child shape unconditionally; lists, idle view, search, summaries and hidden-idle counts only top-level sessions", () => {
  const { rows, parent } = r72Family();

  const off = buildSessionIndex(rows, NO_BG);
  assert.deepEqual([...off.views.keys()], [W1, W_REMOTE], "only workspaces with top-level rows have a view; the child-only cross-workspace has none");
  const w1 = off.views.get(W1);
  assert.ok(w1);
  assert.deepEqual(w1.visibleRows.map((row) => row.id), ["parent", "sibling-run", "top-done"], "visibleRows contains only non-background top-level rows; every child row (background or not) is skipped before grouping");
  assert.deepEqual(w1.summaryAll, { total: 3, running: 1, active: 2, leadKind: "running", state: "running", idle: 1 }, "summaryAll counts only the 3 top-level rows; R201 promotes the parent with active children to waiting, which is active");
  assert.equal(w1.unlistedIdle, 1, "only the top-level done row is an unlisted idle session");
  assert.equal(w1.unlistedIdleInOwnSearch, 1);
  assert.deepEqual(ids(w1.listedTree.roots), ["sibling-run", "parent"], "default expanded list is top-level non-done only: running then R201 waiting parent");
  for (const root of w1.listedTree.roots) {
    assert.equal(root.depth, 0, `${root.row.id} stays at top-level depth 0`);
    assert.equal(root.children.length, 0, `${root.row.id} owns no nested display nodes`);
  }
  assert.equal(w1.listedTree.summary.total, 2, "listed tree counts only the listed top-level rows");
  assert.deepEqual(ids(w1.withIdleTree.roots), ["sibling-run", "parent", "top-done"], "查看全部 idle tree adds only the top-level done row, never any child");
  for (const root of w1.withIdleTree.roots) {
    assert.equal(root.depth, 0);
    assert.equal(root.children.length, 0);
  }
  assert.deepEqual(w1.withIdleTree.summary, { total: 3, running: 1, active: 2, leadKind: "running", state: "running", idle: 1 });
  assert.equal(allocateVisibleRoots(w1.listedTree, false).roots.length, 2);
  assert.equal(allocateVisibleRoots(w1.withIdleTree, false).roots.length, 3);
  assert.deepEqual(summarizeSessions(rows), { total: 15, running: 12, active: 14, leadKind: "error", state: "error", idle: 1 }, "the raw snapshot still has every child; unified needs_review is active, error is the raw lead; only buildSessionIndex filters the display");
  assert.deepEqual(summarizeSessions(w1.visibleRows), w1.summaryAll);
  for (const row of w1.visibleRows) {
    assert.equal(isChildSession(row), false, `${row.id} is top-level`);
  }
  assert.equal(isChildSession(parent), false, "the parent itself is a top-level session");

  // The remote workspace owns one top-level running session; its cross-host
  // child and grandchild are dropped and never listed/counted. A workspace
  // containing only a cross-workspace child has no view, zero sessions, no arrow target.
  assert.equal(off.views.get(W_CROSS), undefined, "same-host cross-workspace child-only workspace has no sessions view");
  const offRemote = off.views.get(W_REMOTE);
  assert.ok(offRemote);
  assert.deepEqual(offRemote.visibleRows.map((row) => row.id), ["remote-top"], "remote workspace lists only its own top-level session; cross-host children are excluded");
  assert.deepEqual(ids(offRemote.listedTree.roots), ["remote-top"]);
  assert.deepEqual(offRemote.listedTree.roots[0].children, []);
  assert.deepEqual(offRemote.summaryAll, { total: 1, running: 1, active: 1, leadKind: "running", state: "running", idle: 0 });
  assert.equal(offRemote.unlistedIdle, 0);

  // Search never digs a child out of the snapshot, even when its title is unique.
  for (const term of ["隐藏", "隐藏子会话甲", "隐藏跨主机子会话壬", "隐藏标签父标识戊"]) {
    const hit = buildSessionIndex(rows, { showBackgroundSessions: false, searchTerms: [term] });
    for (const [key, view] of hit.views) {
      assert.equal(view.titleHit, false, `search ${term}: ${key} has no title hit`);
      assert.deepEqual(view.titleMatches, [], `search ${term}: ${key} surfaces no title match (children are not in visibleRows)`);
      assert.deepEqual(ids(view.matchedTree.roots), []);
      assert.deepEqual(ids(view.searchListedTree.roots), ids(view.listedTree.roots), `search ${term}: ${key} workspace-own search lists only the existing top-level non-done rows`);
      for (const node of view.searchListedTree.roots) {
        assert.equal(isChildSession(node.row), false, `search ${term}: ${key} never lists a child row`);
        assert.equal(node.depth, 0);
        assert.deepEqual(node.children, []);
      }
      assert.deepEqual(view.summaryMatched, { total: 0, running: 0, active: 0, leadKind: null, state: "done", idle: 0 });
    }
    assert.ok(!hit.views.has(W_CROSS), `search ${term}: child-only workspace never appears`);
  }
  const hiddenHitOnW1 = buildSessionIndex(rows, { showBackgroundSessions: true, searchTerms: ["隐藏"] });
  assert.ok(hiddenHitOnW1.views.size > 0, "top-level rows still produce views while searching");
  for (const view of hiddenHitOnW1.views.values()) {
    assert.equal(view.titleHit, false, "even with background sessions enabled, searching a hidden child title yields no title hit");
    assert.deepEqual(view.titleMatches, []);
  }

  // Top-level title-only hits still work, including the done search exception.
  const doneHit = buildSessionIndex(rows, { showBackgroundSessions: false, searchTerms: ["归档整理"] }).views.get(W1);
  assert.ok(doneHit);
  assert.equal(doneHit.titleHit, true);
  assert.deepEqual(doneHit.titleMatches.map((row) => row.id), ["top-done"]);
  assert.deepEqual(ids(doneHit.matchedTree.roots), ["top-done"]);
  assert.deepEqual(doneHit.summaryMatched, { total: 1, running: 0, active: 0, leadKind: null, state: "done", idle: 1 });
  assert.deepEqual(doneHit.summaryAll, { total: 3, running: 1, active: 2, leadKind: "running", state: "running", idle: 1 });
  assert.equal(doneHit.unlistedIdleInOwnSearch, 0, "the only done top-level row is the matched one");
  assert.deepEqual(ids(doneHit.searchListedTree.roots), ["sibling-run", "parent", "top-done"]);
  assert.equal(doneHit.withIdleTree.roots.some((node) => node.children.length > 0), false);

  const parentHit = buildSessionIndex(rows, { showBackgroundSessions: false, searchTerms: ["父编排"] }).views.get(W1);
  assert.ok(parentHit);
  assert.deepEqual(parentHit.titleMatches.map((row) => row.id), ["parent"]);
  assert.deepEqual(parentHit.summaryMatched, { total: 1, running: 0, active: 1, leadKind: "waiting", state: "waiting", idle: 0 }, "R201: parent attention with active running children is waiting and counts as one matched active top-level session, not as running or idle");
  assert.deepEqual(ids(parentHit.searchListedTree.roots), ["sibling-run", "parent"], "workspace-own search lists non-done top-level rows only");

  const runningHit = buildSessionIndex(rows, { showBackgroundSessions: false, searchTerms: ["同级运行"] }).views.get(W1);
  assert.ok(runningHit);
  assert.deepEqual(runningHit.summaryMatched, { total: 1, running: 1, active: 1, leadKind: "running", state: "running", idle: 0 });

  // Background preference still applies only to top-level rows; a background
  // child of a listed parent stays excluded, a background top-level session joins.
  const on = buildSessionIndex(rows, { showBackgroundSessions: true, searchTerms: [] });
  assert.deepEqual([...on.views.keys()], [W1, W_REMOTE], "with background sessions on, only workspaces with top-level rows join");
  const w1On = on.views.get(W1);
  assert.ok(w1On);
  assert.deepEqual(w1On.visibleRows.map((row) => row.id).sort(), ["parent", "sibling-run", "top-bg", "top-done"].sort());
  assert.deepEqual(w1On.summaryAll, { total: 4, running: 2, active: 3, leadKind: "running", state: "running", idle: 1 });
  assert.equal(w1On.visibleRows.some((row) => row.id === "bg-child"), false, "a background sub-session is never promoted to a visible row");
  assert.deepEqual(ids(w1On.withIdleTree.roots), ["top-bg", "sibling-run", "parent", "top-done"], "running rows sort by recent activity, then R201 waiting parent, then done");
  for (const root of w1On.withIdleTree.roots) {
    assert.equal(root.depth, 0);
    assert.equal(root.children.length, 0);
  }
  assert.deepEqual(on.views.get(W_REMOTE).visibleRows.map((row) => row.id), ["remote-top"], "cross-host child workspace lists only its own top-level session");
  assert.deepEqual(on.views.get(W_REMOTE).summaryAll, { total: 1, running: 1, active: 1, leadKind: "running", state: "running", idle: 0 });
  assert.equal(on.views.get(W_CROSS), undefined, "a child-only workspace stays empty even with the background preference on");
});

test("R72 archive protection: parent cascade impact still counts every archived child from the unfiltered snapshot while the display lists only the parent", () => {
  const parent = makeAgent("h1", "w1", "archive-parent", {
    title: "待归档父会话", status: "idle", requiresAttention: true, attentionReason: "finished", lastActivityAt: at(10),
  });
  const runningChild = makeAgent("h1", "w1", "archive-child-running", {
    title: "归档运行子会话", status: "running", background: true, parentAgent: parent.ref, lastActivityAt: at(1),
  });
  const runningGrandchild = makeAgent("h1", "w1", "archive-grandchild", {
    title: "归档运行孙会话", status: "running", parentAgent: runningChild.ref, lastActivityAt: at(2),
  });
  const idleChild = makeAgent("h1", "w1", "archive-child-idle", {
    title: "归档空闲子会话", status: "idle", parentAgent: parent.ref, lastActivityAt: at(3),
  });
  const openTabChild = makeAgent("h1", "w1", "archive-open-tab", {
    title: "固定标签页子会话", status: "running", parentAgent: parent.ref, openAgentTab: true,
    labels: { "paseo.open-agent-tab.client-x": "true" }, lastActivityAt: at(4),
  });
  const openTabGrandchild = makeAgent("h1", "w1", "archive-open-tab-child", {
    title: "固定标签页子会话的下级", status: "running", parentAgent: openTabChild.ref, lastActivityAt: at(5),
  });
  const otherWorkspaceChild = makeAgent("h1", "w2", "archive-other-ws", {
    title: "归档跨工作区子会话", status: "running", parentAgent: parent.ref, lastActivityAt: at(6),
  });
  const crossHostChild = makeAgent("h2", "w3", "archive-cross-host", {
    title: "归档跨主机子会话", status: "running", parentAgent: parent.ref, lastActivityAt: at(7),
  });
  const labelOnlyChild = makeAgent("h1", "w1", "archive-label-only", {
    title: "仅标签识别的子会话", status: "running", parentAgent: null, parentAgentId: null,
    labels: { [PARENT_AGENT_LABEL]: "archive-parent" }, lastActivityAt: at(8),
  });
  const rows = toRows([
    parent, runningChild, runningGrandchild, idleChild,
    openTabChild, openTabGrandchild, otherWorkspaceChild, crossHostChild, labelOnlyChild,
  ]);

  const index = buildSessionIndex(rows, NO_BG);
  assert.deepEqual([...index.views.keys()], [W1], "only the parent's workspace has a top-level session");
  const view = index.views.get(W1);
  assert.ok(view);
  assert.deepEqual(view.visibleRows.map((row) => row.id), ["archive-parent"], "all eight child rows are excluded from the display, including background, open-tab and label-only rows");
  assert.deepEqual(ids(view.listedTree.roots), ["archive-parent"]);
  assert.deepEqual(view.listedTree.roots[0].children, []);
  assert.deepEqual(view.summaryAll, { total: 1, running: 0, active: 1, leadKind: "waiting", state: "waiting", idle: 0 }, "R201: the parent is waiting on its active archived/label children and is the only counted session");
  assert.equal(view.unlistedIdle, 0);

  // Raw rows are still passed whole to the daemon-faithful cascade predictor:
  // background same-workspace children are archived; open-tab and foreign
  // workspace/host branches are detached/not reached; label-only row has no
  // parent pointer for the host registry to cascade from.
  const impact = computeSessionArchiveImpact(rows, parent);
  assert.deepEqual(impact, { children: 3, running: 2 }, "running child + running grandchild + idle child are archived; open-tab branch, other workspace, cross-host and label-only row are not");
  assert.equal(sessionArchiveSummary(parent, impact), "连同 3 个子会话，2 个运行中将中断", "the compact parent archive warning remains accurate");
  assert.equal(computeSessionArchiveImpact(rows, runningChild).children, 1, "deep cascade prediction still sees the grandchild");
  assert.equal(computeSessionArchiveImpact(rows, runningChild).running, 1);
});
