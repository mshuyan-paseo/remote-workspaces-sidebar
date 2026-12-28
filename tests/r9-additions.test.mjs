/**
 * Dispatch 160 addenda 2/3/4 — pure official-bucket contracts:
 * - only non-done official sessions are listed; done (idle/closed/initializing/read-error) is not;
 * - official waiting comes from complete waitingOn/pendingPermissions or reduced backgroundWork,
 *   never from parent/child propagation;
 * - title-matched done rows stay visible only through search;
 * - "显示更多" caps only official attention (有新结果) roots beyond five;
 * - counts span every visible session, group headers sum the same SessionSummary objects.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SESSION_UNREAD_LIMIT,
  allocateVisibleRoots,
  buildSessionIndex,
  buildSessionTree,
  computeSessionArchiveImpact,
  decorateSessionStates,
  mergeSessionSummaries,
  sessionArchiveSummary,
  sessionIsListed,
  sessionIsUnreadLimited,
  sessionStateBucket,
  sessionStatusLabel,
  summarizeSessions,
} from "../client/session-model.ts";
import { agentStateKey } from "../client/official-agent-state.ts";

const NOW = Date.parse("2026-12-23T12:00:00.000Z");
const at = (minutesAgo) => new Date(NOW - minutesAgo * 60_000).toISOString();
const refKey = (hostId, id) => JSON.stringify([hostId, id]);
const agentRef = (hostId, id) => ({ kind: "agent", key: refKey(hostId, id), hostId, id });
const wsRef = (hostId, id) => ({ kind: "workspace", key: refKey(hostId, id), hostId, id });

function makeRow(id, extra = {}) {
  const hostId = extra.hostId ?? "h1";
  const workspaceId = extra.workspaceId ?? "w1";
  return {
    ref: agentRef(hostId, id),
    hostId,
    workspace: wsRef(hostId, workspaceId),
    parentAgent: null,
    openAgentTab: false,
    id,
    workspaceId,
    status: "idle",
    backgroundWork: { count: 0 },
    background: false,
    title: id,
    lastActivityAt: at(10),
    requiresAttention: false,
    attentionReason: null,
    ...extra,
  };
}

/** Complete PaseoAgent-shaped snapshot keyed hostId+agentId. */
function fullSnapshot(row, extra = {}) {
  return {
    id: row.id,
    status: row.status,
    updatedAt: row.lastActivityAt,
    waitingOn: null,
    backgroundWork: { count: row.backgroundWork?.count ?? 0 },
    pendingPermissions: [],
    requiresAttention: row.requiresAttention,
    attentionReason: row.attentionReason,
    ...extra,
  };
}
const fullMap = (rows, extras = {}) =>
  new Map(rows.map((row) => [agentStateKey(row.hostId, row.id), fullSnapshot(row, extras[row.id])]));

const ids = (nodes) => nodes.map((node) => node.row.id);
const W1 = refKey("h1", "w1");
const NO_BG = { showBackgroundSessions: false, searchTerms: [] };

test("session-listing: addendum 4 lists only non-done unified states; official waitingOn/pendingPermissions and reduced fallback share the shared state machine", () => {
  const idle = makeRow("idle-plain", { status: "idle", lastActivityAt: at(1) });
  const closed = makeRow("closed-plain", { status: "closed", lastActivityAt: at(2) });
  const init = makeRow("initializing", { status: "initializing", lastActivityAt: at(3) });
  // Official: an error that was already read is done/idle, not "出错".
  const readError = makeRow("read-error", { status: "error", requiresAttention: false, attentionReason: "error", lastActivityAt: at(4) });
  const unreadError = makeRow("unread-error", { status: "error", requiresAttention: true, attentionReason: "error", lastActivityAt: at(5) });
  const permission = makeRow("permission", { status: "idle", requiresAttention: true, attentionReason: "permission", lastActivityAt: at(6) });
  const unreadFinished = makeRow("unread-finished", { status: "idle", requiresAttention: true, attentionReason: "finished", lastActivityAt: at(7) });
  const running = makeRow("running", { status: "running", lastActivityAt: at(8) });
  const waitingBg = makeRow("waiting-bg", { status: "idle", backgroundWork: { count: 1 }, lastActivityAt: at(9) });
  const waitingOn = makeRow("waiting-on", { status: "idle", lastActivityAt: at(10) });
  const raw = [closed, init, idle, readError, unreadError, permission, unreadFinished, running, waitingBg, waitingOn];
  const complete = fullMap([...raw.filter((row) => row.id !== "waiting-on")], {
    "waiting-on": { status: "idle", waitingOn: 2 },
    permission: { pendingPermissions: [{ id: "approval-1" }], requiresAttention: false, attentionReason: null },
    "unread-error": { status: "error", requiresAttention: true, attentionReason: "error", pendingPermissions: [] },
    "read-error": { status: "error", requiresAttention: false, attentionReason: "error", pendingPermissions: [] },
  });
  complete.set(agentStateKey("h1", "waiting-on"), fullSnapshot(waitingOn, { waitingOn: 2 }));

  assert.equal(sessionIsListed(idle), false);
  assert.equal(sessionIsListed(closed), false);
  assert.equal(sessionIsListed(readError), false);
  assert.equal(sessionIsListed(init), false, "official rule: initializing is not a separate bucket");
  assert.equal(sessionIsListed(permission), true);
  assert.equal(sessionIsListed(unreadError), true);
  assert.equal(sessionIsListed(unreadFinished), true);
  assert.equal(sessionIsUnreadLimited(unreadFinished), true);
  for (const exempt of [permission, unreadError, running, waitingBg, waitingOn, idle, readError]) {
    assert.equal(sessionIsUnreadLimited(exempt), false, `${exempt.id} never consumes a 显示更多 slot`);
  }
  assert.deepEqual(
    Object.fromEntries(raw.map((row) => [row.id, sessionStatusLabel(row)])),
    {
      "idle-plain": "已完成", "closed-plain": "已完成", initializing: "已完成", "read-error": "已完成",
      "unread-error": "出错", permission: "待确认", "unread-finished": "待查看",
      running: "运行中", "waiting-bg": "等待中", "waiting-on": "已完成",
    },
    "reduced public fields alone follow the official function (unknown waitingOn falls back to reduced attention/done)",
  );

  const index = buildSessionIndex(raw, { ...NO_BG, fullAgentStates: complete });
  const view = index.views.get(W1);
  assert.ok(view);
  assert.equal(view.visibleRows.length, 10, "visibleRows keeps every visible session including hidden done rows");
  assert.deepEqual(ids(view.listedTree.roots), ["permission", "unread-error", "running", "waiting-bg", "waiting-on", "unread-finished"]);
  for (const hidden of [idle, closed, init, readError]) assert.ok(!ids(view.listedTree.roots).includes(hidden.id));
  assert.deepEqual(view.listedTree.roots.map((node) => sessionStatusLabel(node.row)), ["待确认", "出错", "运行中", "等待中", "等待中", "待查看"]);
  assert.deepEqual(view.summaryAll, { total: 10, running: 1, active: 6, leadKind: "needs_confirm", state: "needs_confirm", idle: 4 });
  assert.equal(view.unlistedIdle, 4);
  assert.equal(view.unlistedIdleInOwnSearch, 4);
  assert.equal(view.titleMatches, view.visibleRows);
  assert.equal(view.listedTree.summary.total, 6, "listed tree itself contains only listable rows");
  assert.equal(summarizeSessions(raw).idle, 5, "without complete data the same official function sees waiting-on as reduced done");

  // Viewing the green 待查看 / error notice flips needs_review/error→done immediately: it leaves the list but stays in total.
  const viewedFinished = { ...unreadFinished, requiresAttention: false };
  const viewedError = { ...unreadError, requiresAttention: false };
  const afterRaw = raw.map((row) => row.id === "unread-finished" ? viewedFinished : row.id === "unread-error" ? viewedError : row);
  const afterFull = new Map(complete);
  afterFull.set(agentStateKey("h1", "unread-finished"), fullSnapshot(viewedFinished));
  afterFull.set(agentStateKey("h1", "unread-error"), fullSnapshot(viewedError));
  const after = buildSessionIndex(afterRaw, { ...NO_BG, fullAgentStates: afterFull }).views.get(W1);
  assert.deepEqual(ids(after.listedTree.roots), ["permission", "running", "waiting-bg", "waiting-on"]);
  assert.deepEqual(after.summaryAll, { total: 10, running: 1, active: 4, leadKind: "needs_confirm", state: "needs_confirm", idle: 6 });
  assert.equal(after.unlistedIdle, 6);

  const quiet = buildSessionIndex([idle, closed, readError, init], { ...NO_BG, fullAgentStates: complete }).views.get(W1);
  assert.equal(quiet.listedTree.roots.length, 0, "all-done workspace has no rows, no arrow target and no blank list");
  assert.deepEqual(quiet.summaryAll, { total: 4, running: 0, active: 0, leadKind: null, state: "done", idle: 4 });
  assert.equal(quiet.unlistedIdle, 4);
});

test("session-listing: addendum 2/4 + R72 drops every child from lists and counts (no promotion or nesting), keeps the official parent bucket, and keeps every archive child counted", () => {
  const doneParent = makeRow("done-parent", { status: "idle", lastActivityAt: at(50) });
  const runningChild = makeRow("running-child", { status: "running", parentAgent: doneParent.ref, lastActivityAt: at(1) });
  const promoted = buildSessionIndex([doneParent, runningChild], NO_BG).views.get(W1);
  assert.deepEqual(promoted.visibleRows.map((row) => row.id), ["done-parent"], "only the top-level done parent belongs to the workspace view");
  assert.deepEqual(ids(promoted.listedTree.roots), ["done-parent"], "R201: the idle parent is listed as waiting on its active child; the running child itself is never promoted into the default list");
  assert.deepEqual(ids(promoted.withIdleTree.roots), ["done-parent"], "查看全部 lists the done parent only, with no child rows");
  assert.equal(promoted.withIdleTree.roots[0].depth, 0);
  assert.equal(promoted.withIdleTree.roots[0].children.length, 0);
  assert.equal(sessionStateBucket(doneParent), "done", "the raw undecorated parent row keeps its own official bucket; only the display index decorates it as R201 waiting");
  assert.equal(sessionStateBucket(promoted.visibleRows[0]), "waiting", "R201: the decorated top-level parent is unified waiting while its child is active");
  assert.equal(sessionStateBucket(runningChild), "running", "the raw child row keeps its own official bucket even though it is never shown");
  assert.deepEqual(promoted.summaryAll, { total: 1, running: 0, active: 1, leadKind: "waiting", state: "waiting", idle: 0 }, "R201: only the top-level parent counts as one active waiting session; the running child adds neither active nor total to the workspace");
  assert.equal(promoted.unlistedIdle, 0);

  // Official waiting also comes from complete waitingOn>0: then the parent itself is waiting and listed, still without children.
  const waitingParent = makeRow("waiting-parent", { status: "idle", lastActivityAt: at(49) });
  const nestedChild = makeRow("nested-child", { status: "running", parentAgent: waitingParent.ref, lastActivityAt: at(2) });
  const waitingFull = new Map([[agentStateKey("h1", "waiting-parent"), fullSnapshot(waitingParent, { status: "idle", waitingOn: 1 })]]);
  const family = buildSessionIndex([waitingParent, nestedChild], { ...NO_BG, fullAgentStates: waitingFull }).views.get(W1);
  assert.deepEqual(ids(family.listedTree.roots), ["waiting-parent"]);
  assert.equal(sessionStateBucket(family.listedTree.roots[0].row), "waiting");
  assert.deepEqual(family.visibleRows.map((row) => row.id), ["waiting-parent"]);
  assert.deepEqual(family.listedTree.roots[0].children, [], "a running child never nests under a waiting parent in the display tree");
  assert.deepEqual(family.summaryAll, { total: 1, running: 0, active: 1, leadKind: "waiting", state: "waiting", idle: 0 });

  const pendingParent = makeRow("pending-parent", { status: "idle", lastActivityAt: at(48) });
  const hiddenDoneKid = makeRow("hidden-done-kid", { status: "closed", parentAgent: pendingParent.ref, lastActivityAt: at(3) });
  const pendingFull = new Map([[agentStateKey("h1", "pending-parent"), fullSnapshot(pendingParent, { pendingPermissions: [{ id: "p" }] })]]);
  const pendingView = buildSessionIndex([pendingParent, hiddenDoneKid], { ...NO_BG, fullAgentStates: pendingFull }).views.get(W1);
  assert.deepEqual(ids(pendingView.listedTree.roots), ["pending-parent"]);
  assert.equal(sessionStateBucket(pendingView.listedTree.roots[0].row), "needs_confirm");
  assert.equal(pendingView.listedTree.roots[0].children.length, 0);
  assert.deepEqual(pendingView.summaryAll, { total: 1, running: 0, active: 1, leadKind: "needs_confirm", state: "needs_confirm", idle: 0 }, "a done child is not counted in total/idle either");
  assert.equal(pendingView.unlistedIdle, 0);

  // Done parent + unread child + read-error child: only the top-level done parent belongs to the workspace; no child is promoted or counted.
  const unreadChild = makeRow("unread-child", { status: "idle", requiresAttention: true, attentionReason: "finished", parentAgent: doneParent.ref, lastActivityAt: at(4) });
  const readErrorKid = makeRow("read-error-kid", { status: "error", requiresAttention: false, attentionReason: "error", parentAgent: doneParent.ref, lastActivityAt: at(5) });
  const promotedKids = buildSessionIndex([doneParent, unreadChild, readErrorKid], NO_BG).views.get(W1);
  assert.deepEqual(promotedKids.visibleRows.map((row) => row.id), ["done-parent"]);
  assert.deepEqual(ids(promotedKids.listedTree.roots), [], "an unread child is not promoted into the default list");
  assert.deepEqual(ids(promotedKids.withIdleTree.roots), ["done-parent"]);
  assert.deepEqual(promotedKids.summaryAll, { total: 1, running: 0, active: 0, leadKind: null, state: "done", idle: 1 });
  assert.equal(promotedKids.unlistedIdle, 1);

  // Listed parent: children are absent from the display and every counter, but archive impact/confirmation count every complete-snapshot child.
  const failedParent = makeRow("failed-parent", { status: "error", requiresAttention: true, attentionReason: "error", lastActivityAt: at(47) });
  const hiddenIdleKid = makeRow("hidden-idle-kid", { status: "idle", parentAgent: failedParent.ref, lastActivityAt: at(6) });
  const runningKid = makeRow("running-kid", { status: "running", parentAgent: failedParent.ref, lastActivityAt: at(7) });
  const unreadKid = makeRow("unread-kid", { status: "idle", requiresAttention: true, attentionReason: "finished", parentAgent: failedParent.ref, lastActivityAt: at(8) });
  const errorFamily = [failedParent, hiddenIdleKid, runningKid, unreadKid];
  const view = buildSessionIndex(errorFamily, NO_BG).views.get(W1);
  assert.deepEqual(view.visibleRows.map((row) => row.id), ["failed-parent"]);
  assert.deepEqual(ids(view.listedTree.roots), ["failed-parent"]);
  assert.deepEqual(ids(view.listedTree.roots[0].children), [], "running and unread children are not nested under the failed parent");
  assert.deepEqual(view.withIdleTree.roots.map((node) => node.row.id), ["failed-parent"]);
  assert.deepEqual(view.summaryAll, { total: 1, running: 0, active: 1, leadKind: "error", state: "error", idle: 0 }, "only the failed top-level parent counts as unified error");
  assert.equal(view.unlistedIdle, 0);
  assert.deepEqual(computeSessionArchiveImpact(errorFamily, failedParent), { children: 3, running: 1 }, "archive prediction still consumes the full unfiltered rows");
  assert.equal(sessionArchiveSummary(failedParent, computeSessionArchiveImpact(errorFamily, failedParent)), "连同 3 个子会话，1 个运行中将中断");
  assert.equal(sessionArchiveSummary({ status: "idle" }, { children: 3, running: 1 }), "连同 3 个子会话，1 个运行中将中断");
});

test("session-listing: addendum 2/4 显示更多 caps only unified needs_review roots over five; active and matched done rows are exempt", () => {
  assert.equal(SESSION_UNREAD_LIMIT, 5);
  const active = [
    makeRow("needs", { status: "idle", requiresAttention: true, attentionReason: "permission", lastActivityAt: at(100) }),
    makeRow("failed", { status: "error", requiresAttention: true, attentionReason: "error", lastActivityAt: at(101) }),
    makeRow("running", { status: "running", lastActivityAt: at(102) }),
    makeRow("waiting", { status: "closed", backgroundWork: { count: 2 }, lastActivityAt: at(103) }),
  ];
  const unreadRows = Array.from({ length: 6 }, (_, index) => makeRow(`attention-${index + 1}`, {
    status: "idle", requiresAttention: true, attentionReason: "finished", lastActivityAt: at(index + 1),
  }));
  const doneRows = [
    ...Array.from({ length: 4 }, (_, index) => makeRow(`done-${index + 1}`, { status: "idle", lastActivityAt: at(0.1) })),
    makeRow("closed-done", { status: "closed", lastActivityAt: at(0.2) }),
    makeRow("init-done", { status: "initializing", lastActivityAt: at(0.3) }),
    makeRow("read-error-done", { status: "error", requiresAttention: false, attentionReason: "error", lastActivityAt: at(0.4) }),
  ];
  const view = buildSessionIndex([...active, ...unreadRows, ...doneRows], NO_BG).views.get(W1);
  assert.deepEqual(ids(view.listedTree.roots), [
    "needs", "failed", "running", "waiting",
    "attention-1", "attention-2", "attention-3", "attention-4", "attention-5", "attention-6",
  ], "unified priority: needs_confirm→error→running→waiting→needs_review; done never listed");
  assert.deepEqual(view.summaryAll, { total: 17, running: 1, active: 10, leadKind: "needs_confirm", state: "needs_confirm", idle: 7 });

  const capped = allocateVisibleRoots(view.listedTree, false);
  assert.deepEqual(ids(capped.roots), [...ids(view.listedTree.roots).slice(0, 9)]);
  assert.equal(capped.hiddenCount, 1);
  for (const node of view.listedTree.roots) {
    assert.equal(node.exempt, !node.row.id.startsWith("attention-"), `${node.row.id}: only unified needs_review consumes slots`);
  }
  const all = allocateVisibleRoots(view.listedTree, true);
  assert.equal(all.roots.length, 10);
  assert.equal(all.hiddenCount, 0);

  const five = buildSessionIndex([...active, ...unreadRows.slice(0, 5), ...doneRows], NO_BG).views.get(W1);
  const fiveAllocation = allocateVisibleRoots(five.listedTree, false);
  assert.equal(fiveAllocation.roots.length, 9);
  assert.equal(fiveAllocation.hiddenCount, 0, "exactly five attention roots need no 显示更多");
  const quiet = buildSessionIndex(doneRows, NO_BG).views.get(W1);
  assert.equal(quiet.listedTree.roots.length, 0);
  assert.equal(allocateVisibleRoots(quiet.listedTree, false).hiddenCount, 0, "no done-only 显示更多");

  // Search exception: matched done rows are listed and exempt; they do not consume attention slots.
  const matchedDone = makeRow("done-matched", { status: "idle", title: "待看空闲整理", lastActivityAt: at(0.2) });
  const matchedAttention = Array.from({ length: 6 }, (_, index) => makeRow(`matched-attention-${index + 1}`, {
    status: "idle", requiresAttention: true, attentionReason: "finished", title: `待看完成 ${index + 1}`, lastActivityAt: at(index + 1),
  }));
  const searchView = buildSessionIndex([...matchedAttention, matchedDone], { showBackgroundSessions: false, searchTerms: ["待看"] }).views.get(W1);
  assert.equal(searchView.titleHit, true);
  assert.ok(ids(searchView.matchedTree.roots).includes("done-matched"));
  assert.deepEqual(searchView.summaryMatched, { total: 7, running: 0, active: 6, leadKind: "needs_review", state: "needs_review", idle: 1 });
  const searchAllocation = allocateVisibleRoots(searchView.matchedTree, false);
  assert.equal(searchAllocation.roots.length, 6);
  assert.ok(ids(searchAllocation.roots).includes("done-matched"));
  assert.deepEqual(ids(searchAllocation.roots).filter((id) => id.startsWith("matched-attention-")), ["matched-attention-1", "matched-attention-2", "matched-attention-3", "matched-attention-4", "matched-attention-5"]);
  assert.equal(searchAllocation.hiddenCount, 1);
  assert.equal(searchView.matchedTree.roots.find((node) => node.row.id === "done-matched").exempt, true);
});

test("session-listing: addendum 2/4 search lists title-matched done rows, and workspace-own search lists unified non-done rows plus only matched done", () => {
  const deploy = makeRow("deploy", { status: "running", title: "部署运行", lastActivityAt: at(1) });
  const attention = makeRow("attention", { status: "idle", requiresAttention: true, attentionReason: "finished", title: "完成待看", lastActivityAt: at(2) });
  const tidyDone = makeRow("tidy-idle", { status: "idle", title: "整理空闲", lastActivityAt: at(3) });
  const closedDone = makeRow("closed-idle", { status: "closed", title: "休眠记录", lastActivityAt: at(4) });
  const readErrorDone = makeRow("read-error-idle", { status: "error", requiresAttention: false, attentionReason: "error", title: "已读错误记录", lastActivityAt: at(5) });
  const hiddenBgDone = makeRow("bg-idle", { status: "idle", title: "后台空闲", background: true, lastActivityAt: at(6) });
  const raw = [deploy, attention, tidyDone, closedDone, readErrorDone, hiddenBgDone];
  const options = (searchTerms, showBackgroundSessions = false) => ({ showBackgroundSessions, searchTerms });

  const normal = buildSessionIndex(raw, options([])).views.get(W1);
  assert.deepEqual(ids(normal.listedTree.roots), ["deploy", "attention"], "normally only official non-done rows are listed");
  assert.equal(normal.titleMatches, normal.visibleRows);
  assert.equal(normal.matchedTree, normal.listedTree);
  assert.equal(normal.searchListedTree, normal.listedTree);
  assert.deepEqual(normal.summaryAll, { total: 5, running: 1, active: 2, leadKind: "running", state: "running", idle: 3 }, "hidden background done is outside visible totals; needs_review is listed and active");
  assert.equal(normal.unlistedIdle, 3);
  assert.equal(normal.unlistedIdleInOwnSearch, 3);

  const idleHit = buildSessionIndex(raw, options(["整理"])).views.get(W1);
  assert.equal(idleHit.titleHit, true);
  assert.deepEqual(idleHit.titleMatches.map((row) => row.id), ["tidy-idle"]);
  assert.deepEqual(ids(idleHit.matchedTree.roots), ["tidy-idle"]);
  assert.equal(sessionStateBucket(idleHit.matchedTree.roots[0].row), "done");
  assert.equal(idleHit.matchedTree.roots[0].depth, 0);
  assert.deepEqual(idleHit.summaryAll, { total: 5, running: 1, active: 2, leadKind: "running", state: "running", idle: 3 });
  assert.deepEqual(idleHit.summaryMatched, { total: 1, running: 0, active: 0, leadKind: null, state: "done", idle: 1 });
  assert.equal(idleHit.unlistedIdle, 3);
  assert.equal(idleHit.unlistedIdleInOwnSearch, 2, "only the matched done title joins the workspace-own list");
  assert.deepEqual(ids(idleHit.searchListedTree.roots), ["deploy", "attention", "tidy-idle"]);

  const closedHit = buildSessionIndex(raw, options(["休眠"])).views.get(W1);
  assert.deepEqual(ids(closedHit.matchedTree.roots), ["closed-idle"], "closed rows are official done and still searchable by title");
  assert.equal(sessionStateBucket(closedHit.matchedTree.roots[0].row), "done");
  const readErrorHit = buildSessionIndex(raw, options(["已读错误"])).views.get(W1);
  assert.deepEqual(ids(readErrorHit.matchedTree.roots), ["read-error-idle"], "official: a read error is done and searchable like other done rows");
  assert.equal(sessionStateBucket(readErrorHit.matchedTree.roots[0].row), "done");

  const activeHit = buildSessionIndex(raw, options(["部署"])).views.get(W1);
  assert.deepEqual(ids(activeHit.matchedTree.roots), ["deploy"]);
  assert.deepEqual(activeHit.summaryMatched, { total: 1, running: 1, active: 1, leadKind: "running", state: "running", idle: 0 });
  assert.equal(activeHit.unlistedIdleInOwnSearch, 3);
  const attentionHit = buildSessionIndex(raw, options(["待看"])).views.get(W1);
  assert.deepEqual(ids(attentionHit.matchedTree.roots), ["attention"]);
  assert.deepEqual(attentionHit.summaryMatched, { total: 1, running: 0, active: 1, leadKind: "needs_review", state: "needs_review", idle: 0 });

  const ownOnly = buildSessionIndex(raw, options(["前端"])).views.get(W1);
  assert.equal(ownOnly.titleHit, false);
  assert.equal(ownOnly.titleMatches.length, 0);
  assert.equal(ownOnly.matchedTree.roots.length, 0);
  assert.deepEqual(ids(ownOnly.searchListedTree.roots), ["deploy", "attention"]);
  assert.equal(ownOnly.unlistedIdleInOwnSearch, 3);
  assert.deepEqual(ownOnly.summaryAll, normal.summaryAll);

  const bgOffSearch = buildSessionIndex(raw, options(["后台空闲"])).views.get(W1);
  assert.equal(bgOffSearch.titleHit, false);
  assert.equal(bgOffSearch.unlistedIdle, 3);
  const bgOn = buildSessionIndex(raw, options([], true)).views.get(W1);
  assert.deepEqual(bgOn.summaryAll, { total: 6, running: 1, active: 2, leadKind: "running", state: "running", idle: 4 });
  assert.equal(bgOn.unlistedIdle, 4);
  const bgOnHit = buildSessionIndex(raw, options(["后台空闲"], true)).views.get(W1);
  assert.equal(bgOnHit.titleHit, true);
  assert.deepEqual(ids(bgOnHit.matchedTree.roots), ["bg-idle"]);
  assert.equal(bgOnHit.unlistedIdleInOwnSearch, 3);

  const direct = buildSessionTree(decorateSessionStates([deploy, attention]));
  assert.deepEqual(direct.roots.map((node) => sessionStateBucket(node.row)), ["running", "needs_review"]);
  assert.deepEqual(direct.summary, { total: 2, running: 1, active: 2, leadKind: "running", state: "running", idle: 0 });
});

test("session-counts: addendum 3 group sums reuse SessionSummary and unified priority/state for the group lead color", () => {
  const running = [makeRow("r1", { status: "running" }), makeRow("r2", { status: "running" })];
  const waiting = [makeRow("w1", { status: "idle", backgroundWork: { count: 1 } })];
  const done = [makeRow("d1", { status: "idle" }), makeRow("d2", { status: "closed" })];
  const attention = [makeRow("a1", { status: "idle", requiresAttention: true, attentionReason: "finished" })];
  const failed = [makeRow("f1", { status: "error", requiresAttention: true, attentionReason: "error" })];
  const needs = [makeRow("n1", { status: "idle", requiresAttention: true, attentionReason: "permission" })];
  const all = [...running, ...waiting, ...done, ...attention, ...failed, ...needs];
  const summaries = new Map([
    ["p1", summarizeSessions([...running, ...waiting])],
    ["p2", summarizeSessions([...done, ...attention])],
    ["p3", summarizeSessions([...failed, ...needs])],
    ["p4", summarizeSessions([])],
  ]);
  assert.deepEqual(summaries.get("p1"), { total: 3, running: 2, active: 3, leadKind: "running", state: "running", idle: 0 }, "user scenario: 2 running + 1 waiting displays 3/3 with blue lead");
  assert.deepEqual(summaries.get("p2"), { total: 3, running: 0, active: 1, leadKind: "needs_review", state: "needs_review", idle: 2 }, "needs_review is an active green lead; done stays hidden idle");
  assert.deepEqual(summaries.get("p4"), { total: 0, running: 0, active: 0, leadKind: null, state: "done", idle: 0 });

  const whole = mergeSessionSummaries(summaries.values());
  assert.deepEqual(whole, summarizeSessions(all), "merging member summaries equals summarizing the union");
  assert.deepEqual(whole, { total: 8, running: 2, active: 6, leadKind: "needs_confirm", state: "needs_confirm", idle: 2 });
  assert.deepEqual(mergeSessionSummaries([summaries.get("p1"), summaries.get("p2")]), { total: 6, running: 2, active: 4, leadKind: "running", state: "running", idle: 2 });
  const reversed = mergeSessionSummaries([summaries.get("p2"), summaries.get("p1")]);
  assert.deepEqual(reversed, mergeSessionSummaries([summaries.get("p1"), summaries.get("p2")]), "order independent");
  const priorities = ["done", "needs_review", "waiting", "running", "error", "needs_confirm"];
  for (const kind of priorities) {
    const row = kind === "needs_confirm" ? needs[0] : kind === "error" ? failed[0] : kind === "running" ? running[0] : kind === "waiting" ? waiting[0] : kind === "needs_review" ? attention[0] : done[0];
    const summary = summarizeSessions([row]);
    assert.equal(summary.state, kind);
    if (kind !== "done") assert.equal(summary.leadKind, kind);
    else assert.equal(summary.leadKind, null);
  }
});
