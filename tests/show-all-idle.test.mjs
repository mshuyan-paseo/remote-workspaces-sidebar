import assert from "node:assert/strict";
import { test } from "node:test";
import {
  allocateVisibleRoots,
  buildSessionIndex,
  sessionKey,
  sessionStateBucket,
  summarizeSessions,
} from "../client/session-model.ts";

const NOW = Date.parse("2026-12-23T12:00:00.000Z");
const at = (minutesAgo) => new Date(NOW - minutesAgo * 60_000).toISOString();
const refKey = (hostId, id) => JSON.stringify([hostId, id]);
const agentRef = (hostId, id) => ({ kind: "agent", key: refKey(hostId, id), hostId, id });
const wsRef = (hostId, id) => ({ kind: "workspace", key: refKey(hostId, id), hostId, id });
function makeRow(id, extra = {}) {
  const hostId = extra.hostId ?? "h1";
  const workspaceId = extra.workspaceId ?? "w1";
  return {
    ref: agentRef(hostId, id), hostId, workspace: wsRef(hostId, workspaceId), parentAgent: null, openAgentTab: false, id, workspaceId,
    status: "idle", backgroundWork: { count: 0 }, background: false, title: id, lastActivityAt: at(10), requiresAttention: false, attentionReason: null,
    ...extra,
  };
}
const ids = (nodes) => nodes.map((node) => node.row.id);
const flatten = (nodes, out = []) => { for (const node of nodes) { out.push(node); flatten(node.children, out); } return out; };
const W1 = refKey("h1", "w1");
const NO_BG = { showBackgroundSessions: false, searchTerms: [] };

test("R-ShowAllIdle model: default listedTree stays non-idle; additive withIdleTree contains every visible official done row once, including all-done workspaces and parent trees, without changing official summary", () => {
  const rows = [
    makeRow("run", { status: "running", lastActivityAt: at(1) }),
    makeRow("unread", { status: "idle", requiresAttention: true, attentionReason: "finished", lastActivityAt: at(2) }),
    makeRow("idle-a", { status: "idle", lastActivityAt: at(3) }),
    makeRow("closed-b", { status: "closed", lastActivityAt: at(4) }),
    makeRow("init-c", { status: "initializing", lastActivityAt: at(5) }),
    makeRow("read-error-d", { status: "error", requiresAttention: false, attentionReason: "error", lastActivityAt: at(6) }),
  ];
  const view = buildSessionIndex(rows, NO_BG).views.get(W1);
  assert.ok(view);
  assert.deepEqual(ids(view.listedTree.roots), ["run", "unread"], "default expanded tree still excludes every official done row");
  assert.deepEqual(ids(view.withIdleTree.roots), ["run", "unread", "idle-a", "closed-b", "init-c", "read-error-d"], "additive tree uses normal sort and appends idle rows only after higher-priority buckets");
  assert.deepEqual(flatten(view.withIdleTree.roots).map((node) => sessionKey(node.row.hostId, node.row.id)), rows.map((row) => sessionKey(row.hostId, row.id)), "each visible row appears exactly once, none lost or duplicated");
  for (const id of ["idle-a", "closed-b", "init-c", "read-error-d"]) {
    assert.equal(sessionStateBucket(rows.find((row) => row.id === id)), "done");
    assert.ok(ids(view.withIdleTree.roots).includes(id));
  }
  assert.deepEqual(view.summaryAll, { total: 6, running: 1, active: 2, leadKind: "running", state: "running", idle: 4 });
  assert.equal(view.unlistedIdle, 4);
  assert.equal(view.unlistedIdleInOwnSearch, 4);
  assert.deepEqual(summarizeSessions(rows), view.summaryAll, "viewing idle rows does not synthesize extra states or alter counts");

  const quietRows = [makeRow("q-idle", { status: "idle", lastActivityAt: at(1) }), makeRow("q-closed", { status: "closed", lastActivityAt: at(2) }), makeRow("q-init", { status: "initializing", lastActivityAt: at(3) })];
  const quiet = buildSessionIndex(quietRows, NO_BG).views.get(W1);
  assert.equal(quiet.listedTree.roots.length, 0, "all-idle default still lists nothing");
  assert.deepEqual(ids(quiet.withIdleTree.roots), ["q-idle", "q-closed", "q-init"], "all-idle workspace can explicitly reveal its rows");
  assert.equal(flatten(quiet.withIdleTree.roots).length, 3);
  assert.equal(quiet.unlistedIdle, 3);
});

test("R-ShowAllIdle model: R72 withIdleTree lists only top-level sessions (no child indentation), and search-matched done rows remain in existing matched/search trees while additive view never duplicates them", () => {
  const doneParent = makeRow("done-parent", { status: "idle", lastActivityAt: at(50) });
  const runningChild = makeRow("running-child", { status: "running", parentAgent: doneParent.ref, lastActivityAt: at(1) });
  const doneChild = makeRow("done-child", { status: "closed", parentAgent: doneParent.ref, lastActivityAt: at(3) });
  const view = buildSessionIndex([doneParent, runningChild, doneChild], NO_BG).views.get(W1);
  assert.deepEqual(view.visibleRows.map((row) => row.id), ["done-parent"], "R72: both child rows are skipped at the source before any tree is built");
  assert.deepEqual(ids(view.listedTree.roots), ["done-parent"], "R201: the parent is promoted to waiting on its active child and listed; the running child itself is never promoted");
  assert.deepEqual(ids(view.withIdleTree.roots), ["done-parent"], "with idle shown the real done parent becomes the root once");
  assert.equal(view.withIdleTree.roots[0].depth, 0);
  assert.deepEqual(view.withIdleTree.roots[0].children, [], "查看全部 never reveals or nests running/done sub-sessions");
  assert.equal(flatten(view.withIdleTree.roots).length, 1, "only the top-level session is reachable; children are not duplicated as promoted or nested rows");
  assert.deepEqual(view.summaryAll, { total: 1, running: 0, active: 1, leadKind: "waiting", state: "waiting", idle: 0 }, "R201: only the top-level parent counts as one active waiting session; both children are excluded from totals and the running child never inflates the numerator");
  assert.equal(view.unlistedIdle, 0);

  const searching = buildSessionIndex([makeRow("idle-hit", { title: "发布检查空闲" }), makeRow("idle-other", { title: "普通空闲" })], { ...NO_BG, searchTerms: ["发布"] }).views.get(W1);
  assert.deepEqual(ids(searching.matchedTree.roots), ["idle-hit"], "title-only search keeps listing matched official done rows without any click");
  assert.ok(searching.searchListedTree);
  assert.deepEqual(flatten(searching.withIdleTree.roots).map((node) => node.row.id).sort(), ["idle-hit", "idle-other"], "explicit show-all tree is a complete unique set including unmatched idle");
  assert.equal(searching.unlistedIdleInOwnSearch, 1, "own-workspace search hides only unmatched idle until asked");
});

test("R-ShowAllIdle model: withIdleTree coexists with attention pagination; all idle rows are exempt from显示更多 and every row is reachable exactly once in default/expanded allocations", () => {
  const rows = [];
  for (let i = 0; i < 7; i += 1) rows.push(makeRow(`unread-${i}`, { status: "idle", requiresAttention: true, attentionReason: "finished", lastActivityAt: at(10 + i) }));
  for (let i = 0; i < 3; i += 1) rows.push(makeRow(`done-${i}`, { status: "idle", lastActivityAt: at(120 + i) }));
  const view = buildSessionIndex(rows, NO_BG).views.get(W1);
  const listedDefault = allocateVisibleRoots(view.listedTree, false);
  assert.equal(listedDefault.roots.length, 5);
  assert.equal(listedDefault.hiddenCount, 2);
  assert.equal(flatten(listedDefault.roots).some((node) => node.row.id.startsWith("done-")), false);

  const withIdlePaged = allocateVisibleRoots(view.withIdleTree, false);
  assert.equal(withIdlePaged.roots.length, 8, "five attention roots plus all three exempt idle roots");
  assert.equal(withIdlePaged.hiddenCount, 2, "查看全部 does not silently bypass the existing attention pagination");
  const pagedIds = flatten(withIdlePaged.roots).map((node) => node.row.id);
  assert.equal(new Set(pagedIds).size, pagedIds.length, "no duplicate rows in paged show-all state");
  assert.deepEqual(pagedIds.filter((id) => id.startsWith("done-")), ["done-0", "done-1", "done-2"], "no done row is ever lost behind 显示更多");
  assert.deepEqual(pagedIds.filter((id) => id.startsWith("unread-")), ["unread-0", "unread-1", "unread-2", "unread-3", "unread-4"]);

  const withIdleAll = allocateVisibleRoots(view.withIdleTree, true);
  assert.equal(withIdleAll.hiddenCount, 0);
  const allIds = flatten(withIdleAll.roots).map((node) => node.row.id);
  assert.equal(allIds.length, 10);
  assert.equal(new Set(allIds).size, 10, "显示更多 then查看全部 yields all ten rows once: no duplicate and no lost row");
  for (const id of allIds) assert.equal(rows.filter((row) => row.id === id).length, 1);
  assert.equal(view.unlistedIdle, 3);
});
