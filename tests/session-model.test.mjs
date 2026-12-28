/**
 * R47 (dispatch 153) — pure model for workspace-level session lists.
 * These tests were derived from the original request before implementation.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_SESSION_INDENT_DEPTH,
  SESSION_ARCHIVE_UNKNOWN_MESSAGE,
  SESSION_UNREAD_LIMIT,
  UNTITLED_SESSION_LABEL,
  allocateVisibleRoots,
  buildSessionIndex,
  buildSessionTree,
  classifySessionArchiveError,
  computeSessionArchiveImpact,
  decodeSessionSnapshot,
  encodeSessionGroup,
  formatRelativeTime,
  isChildSession,
  sessionArchiveSummary,
  sessionDisplayTitle,
  sessionIsListed,
  sessionIsUnreadLimited,
  sessionStateBucket,
  sessionStatusLabel,
  summarizeSessions,
} from "../client/session-model.ts";
import {
  applyPreferenceChange,
  defaultHostTreePreferences,
  hostTreePreferencesSchema,
  MAX_RETAINED_STALE_PROJECT_KEYS,
  pruneCollapsedKeys,
} from "../shared/preferences.ts";

const NOW = Date.parse("2026-12-23T12:00:00.000Z");
const at = (minutesAgo) => new Date(NOW - minutesAgo * 60_000).toISOString();
const wsKey = (hostId, id) => JSON.stringify([hostId, id]);
const agentRef = (hostId, id) => ({ kind: "agent", key: wsKey(hostId, id), hostId, id });
const wsRef = (hostId, id) => ({ kind: "workspace", key: wsKey(hostId, id), hostId, id });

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

function ids(nodes) {
  return nodes.map((node) => node.row.id);
}

function flatten(nodes, out = []) {
  const stack = [...nodes].reverse();
  while (stack.length > 0) {
    const node = stack.pop();
    out.push(node);
    for (let index = node.children.length - 1; index >= 0; index -= 1) {
      stack.push(node.children[index]);
    }
  }
  return out;
}

test("session-model: encoded group round-trips every list field and rejects malformed titles", () => {
  const agent = {
    ref: agentRef("h2", "agent-9"),
    hostId: "h2",
    workspace: wsRef("h2", "w7"),
    parentAgent: agentRef("h1", "parent-1"),
    id: "agent-9",
    workspaceId: "w7",
    provider: "dsh",
    status: "running",
    backgroundWork: { count: 3 },
    background: true,
    createdAt: at(300),
    updatedAt: at(5),
    lastActivityAt: at(2),
    title: "修复登录 · \"quoted\"",
    cwd: "/work/example",
    model: "deepseek",
    currentModeId: null,
    thinkingOptionId: null,
    requiresAttention: true,
    attentionReason: "permission",
    parentAgentId: "parent-1",
    labels: { parentAddress: "h1:parent-1", "paseo.open-agent-tab.client-1": "true" },
    metadata: { ignored: true },
  };
  const encoded = encodeSessionGroup(agent);
  assert.equal(typeof encoded.key, "string");
  assert.equal(typeof encoded.title, "string");
  assert.deepEqual(encodeSessionGroup(agent), encoded, "the immutable snapshot's encoding is stable");
  const decoded = decodeSessionSnapshot(encoded.title);
  assert.ok(decoded);
  assert.deepEqual(decoded.ref, agent.ref);
  assert.equal(decoded.hostId, "h2");
  assert.deepEqual(decoded.workspace, agent.workspace);
  assert.deepEqual(decoded.parentAgent, agent.parentAgent);
  assert.equal(decoded.id, "agent-9");
  assert.equal(decoded.workspaceId, "w7");
  assert.equal(decoded.status, "running");
  assert.deepEqual(decoded.backgroundWork, { count: 3 });
  assert.equal(decoded.background, true);
  assert.equal(decoded.title, agent.title);
  assert.equal(decoded.lastActivityAt, agent.lastActivityAt);
  assert.equal(decoded.requiresAttention, true);
  assert.equal(decoded.attentionReason, "permission");
  assert.equal(decoded.openAgentTab, true);
  assert.equal(decoded.isChild, true, "a snapshot with a parent pointer encodes the R72 child flag");
  assert.equal(isChildSession(decoded), true);
  for (const malformed of [null, undefined, "", "{", "{}", "[]", JSON.stringify({ id: 1 })]) {
    assert.equal(decodeSessionSnapshot(malformed), null, `malformed title ${String(malformed)} is ignored`);
  }
});

test("session-model: reduced official buckets map through the shared six-state machine to unified states and labels", () => {
  for (const row of [
    makeRow("closed", { status: "closed" }),
    makeRow("idle", { status: "idle" }),
    makeRow("initializing", { status: "initializing" }),
    makeRow("read-error-reason", { status: "error", requiresAttention: false, attentionReason: "error" }),
    makeRow("stale-finished", { status: "idle", requiresAttention: false, attentionReason: "finished" }),
    makeRow("future-reason-read", { status: "closed", requiresAttention: false, attentionReason: "waiting_for_review" }),
  ]) {
    assert.equal(sessionStateBucket(row), "done", `${row.id}: official done`);
    assert.equal(sessionStatusLabel(row), "已完成");
    assert.ok(!/空闲|有新结果|待确认|出错|失败|error|attention/i.test(sessionStatusLabel(row)));
  }
  // needs_input: permission reason (even without requiresAttention) or pending approval in complete data.
  for (const row of [
    makeRow("permission-idle", { status: "idle", requiresAttention: true, attentionReason: "permission" }),
    makeRow("permission-reason-only", { status: "closed", requiresAttention: false, attentionReason: "permission" }),
    makeRow("permission-over-error", { status: "error", requiresAttention: true, attentionReason: "permission" }),
  ]) {
    assert.equal(sessionStateBucket(row), "needs_confirm", row.id);
    assert.equal(sessionStatusLabel(row), "待确认");
  }
  // failed: only an unread error (requiresAttention=true && reason=error); a read error is official done.
  for (const row of [
    makeRow("unread-error-status-error", { status: "error", requiresAttention: true, attentionReason: "error" }),
    makeRow("unread-error-idle", { status: "idle", requiresAttention: true, attentionReason: "error" }),
    makeRow("unread-error-closed", { status: "closed", requiresAttention: true, attentionReason: "error" }),
    makeRow("unread-error-over-running", { status: "running", requiresAttention: true, attentionReason: "error" }),
  ]) {
    assert.equal(sessionStateBucket(row), "error", row.id);
    assert.equal(sessionStatusLabel(row), "出错");
  }
  assert.equal(sessionStateBucket(makeRow("read-error-no-reason", { status: "error", requiresAttention: false })), "done");
  // running: only lifecycle running (error notification outranks it, finished notice does not).
  for (const row of [
    makeRow("run", { status: "running" }),
    makeRow("run-finished", { status: "running", requiresAttention: true, attentionReason: "finished" }),
    makeRow("run-legacy-attention", { status: "running", requiresAttention: true }),
  ]) {
    assert.equal(sessionStateBucket(row), "running", row.id);
    assert.equal(sessionStatusLabel(row), "运行中");
  }
  // attention -> unified needs_review: finished unread after running/waiting; green 待查看.
  for (const row of [
    makeRow("finished-idle", { status: "idle", requiresAttention: true, attentionReason: "finished" }),
    makeRow("finished-closed", { status: "closed", requiresAttention: true, attentionReason: "finished" }),
    makeRow("finished-initializing", { status: "initializing", requiresAttention: true, attentionReason: "finished" }),
    makeRow("legacy-no-reason", { status: "closed", requiresAttention: true, attentionReason: null }),
    makeRow("unknown-future-reason", { status: "idle", requiresAttention: true, attentionReason: "waiting_for_review" }),
  ]) {
    assert.equal(sessionStateBucket(row), "needs_review", row.id);
    assert.equal(sessionStatusLabel(row), "待查看");
  }
  assert.equal(sessionStateBucket(makeRow("reason-only-finished", { status: "idle", requiresAttention: false, attentionReason: "finished" })), "done");
  assert.equal(sessionStateBucket(makeRow("error-reason-no-flag", { status: "closed", requiresAttention: false, attentionReason: "error" })), "done");
  assert.equal(sessionStateBucket(makeRow("raw-error-no-notice", { status: "error", requiresAttention: false })), "done");
});

test("session-model: reduced public backgroundWork waiting follows official precedence, is listed/exempt and is never counted as running", () => {
  const waitingCases = [
    makeRow("idle-work", { status: "idle", backgroundWork: { count: 1 } }),
    makeRow("closed-work", { status: "closed", backgroundWork: { count: 2 } }),
    makeRow("idle-finished-work", { status: "idle", requiresAttention: true, attentionReason: "finished", backgroundWork: { count: 1 } }),
    makeRow("closed-finished-work", { status: "closed", requiresAttention: true, attentionReason: "finished", backgroundWork: { count: 2 } }),
    makeRow("legacy-finished-work", { status: "idle", requiresAttention: false, attentionReason: "finished", backgroundWork: { count: 1 } }),
    makeRow("initializing-work", { status: "initializing", backgroundWork: { count: 1 } }),
    makeRow("initializing-finished-work", { status: "initializing", requiresAttention: true, attentionReason: "finished", backgroundWork: { count: 1 } }),
  ];
  for (const row of waitingCases) {
    assert.equal(sessionStateBucket(row), "waiting", `${row.id}: reduced backgroundWork.count>0 follows the official function to waiting`);
    assert.equal(sessionStatusLabel(row), "等待中");
    assert.equal(sessionIsListed(row), true);
    assert.equal(sessionIsUnreadLimited(row), false);
  }
  const permission = makeRow("permission-busy", { status: "idle", requiresAttention: true, attentionReason: "permission", backgroundWork: { count: 3 } });
  const lifecycleError = makeRow("error-busy", { status: "error", backgroundWork: { count: 3 } });
  const reasonError = makeRow("reason-error-busy", { status: "idle", requiresAttention: true, attentionReason: "error", backgroundWork: { count: 3 } });
  const running = makeRow("running-busy", { status: "running", backgroundWork: { count: 3 } });
  const runningUnread = makeRow("running-unread-busy", { status: "running", requiresAttention: true, attentionReason: "finished", backgroundWork: { count: 1 } });
  assert.equal(sessionStateBucket(permission), "needs_confirm");
  assert.equal(sessionStateBucket(lifecycleError), "waiting", "official: lifecycle error without an unread error notice is not failed; its running background work is waiting");
  assert.equal(sessionStateBucket(reasonError), "error");
  assert.equal(sessionStateBucket(running), "running");
  assert.equal(sessionStateBucket(runningUnread), "running");
  for (const row of [permission, lifecycleError, reasonError, running, runningUnread]) {
    assert.equal(sessionIsListed(row), true, `${row.id}: official non-done buckets are listed`);
    assert.equal(sessionIsUnreadLimited(row), false, `${row.id}: only unified needs_review is limited`);
  }
  assert.equal(sessionStateBucket(makeRow("idle-zero", { status: "idle", backgroundWork: { count: 0 } })), "done");
  assert.equal(sessionStateBucket(makeRow("unread-zero", { status: "idle", requiresAttention: true, attentionReason: "finished", backgroundWork: { count: 0 } })), "needs_review");
  assert.equal(sessionStateBucket(makeRow("initializing-zero", { status: "initializing", backgroundWork: { count: 0 } })), "done");
  assert.equal(sessionStateBucket(makeRow("closed-zero", { status: "closed", backgroundWork: { count: 0 } })), "done");

  const idleTail = Array.from({ length: 8 }, (_, index) => makeRow(`idleTail${index + 1}`, { status: "idle", lastActivityAt: at(20 + index) }));
  const rows = [
    makeRow("idleNewest", { status: "idle", lastActivityAt: at(1) }),
    makeRow("waitingWarm", { status: "closed", backgroundWork: { count: 2 }, lastActivityAt: at(2) }),
    makeRow("waitingUnread", { status: "idle", requiresAttention: true, attentionReason: "finished", backgroundWork: { count: 1 }, lastActivityAt: at(3) }),
    makeRow("initPlain", { status: "initializing", lastActivityAt: at(4) }),
    makeRow("newUnread", { status: "idle", requiresAttention: true, attentionReason: "finished", lastActivityAt: at(5) }),
    makeRow("waitingOld", { status: "idle", backgroundWork: { count: 1 }, lastActivityAt: at(400) }),
    makeRow("runningOld", { status: "running", lastActivityAt: at(500) }),
    makeRow("runningBusy", { status: "running", backgroundWork: { count: 4 }, lastActivityAt: at(700) }),
    makeRow("errorOld", { status: "error", requiresAttention: true, attentionReason: "error", lastActivityAt: at(600) }),
    makeRow("permissionOld", { status: "closed", requiresAttention: true, attentionReason: "permission", lastActivityAt: at(1000) }),
    ...idleTail,
  ];
  const view = buildSessionIndex(rows, { showBackgroundSessions: false, searchTerms: [] }).views.get(wsKey("h1", "w1"));
  const expectedListed = ["permissionOld", "errorOld", "runningOld", "runningBusy", "waitingWarm", "waitingUnread", "waitingOld", "newUnread"];
  assert.deepEqual(ids(view.listedTree.roots), expectedListed, "unified priority: needs_confirm > error > running > waiting > needs_review; done omitted");
  const capped = allocateVisibleRoots(view.listedTree, false);
  assert.deepEqual(ids(capped.roots), expectedListed);
  assert.equal(capped.hiddenCount, 0, "only one needs_review root, under the five-slot threshold");
  const waitingParent = makeRow("waitingParent", { status: "idle", lastActivityAt: at(300) });
  // R72: the reduced-waiting row is exercised as a top-level session; a child
  // row would be dropped by the index before any bucket is shown.
  const waitingSolo = makeRow("waitingSolo", { status: "idle", backgroundWork: { count: 1 }, lastActivityAt: at(500) });
  const familyRows = [waitingParent, waitingSolo];
  for (let i = 1; i <= 6; i += 1) familyRows.push(makeRow(`familyIdle${i}`, { lastActivityAt: at(i) }));
  const familyTree = buildSessionIndex(familyRows, { showBackgroundSessions: false, searchTerms: [] }).views.get(wsKey("h1", "w1")).listedTree;
  assert.deepEqual(ids(familyTree.roots), ["waitingSolo"], "official waiting is its own backgroundWork; the idle parent is not derived waiting and stays an unlisted done row");
  assert.equal(familyTree.roots[0].depth, 0);
  assert.equal(familyTree.roots[0].exempt, true);
  assert.deepEqual(summarizeSessions(rows), { total: 18, running: 2, active: 8, leadKind: "needs_confirm", state: "needs_confirm", idle: 10 });
  assert.deepEqual(view.summaryAll, { total: 18, running: 2, active: 8, leadKind: "needs_confirm", state: "needs_confirm", idle: 10 });
  assert.equal(view.unlistedIdle, 10);
  assert.deepEqual(summarizeSessions([
    makeRow("idle-bg", { status: "idle", backgroundWork: { count: 2 } }),
    makeRow("running-bg", { status: "running", backgroundWork: { count: 3 } }),
    makeRow("running-unread-bg", { status: "running", requiresAttention: true, attentionReason: "finished", backgroundWork: { count: 1 } }),
    makeRow("failed-bg", { status: "error", requiresAttention: true, attentionReason: "error", backgroundWork: { count: 1 } }),
  ]), { total: 4, running: 2, active: 4, leadKind: "error", state: "error", idle: 0 });
});

test("session-model: unified priority needs_confirm, error, running, waiting, needs_review, done with recent activity inside a state", () => {
  const rows = [
    makeRow("initDone", { status: "initializing", lastActivityAt: at(4) }),
    makeRow("closedDone", { status: "closed", lastActivityAt: at(3) }),
    makeRow("doneNewest", { status: "idle", lastActivityAt: at(1) }),
    makeRow("runningBusy", { status: "running", backgroundWork: { count: 4 }, lastActivityAt: at(700) }),
    makeRow("runningOld", { status: "running", lastActivityAt: at(500) }),
    makeRow("failedOld", { status: "error", requiresAttention: true, attentionReason: "error", lastActivityAt: at(80) }),
    makeRow("needsOld", { status: "closed", requiresAttention: true, attentionReason: "permission", lastActivityAt: at(1000) }),
    makeRow("waitingOld", { status: "idle", backgroundWork: { count: 1 }, lastActivityAt: at(400) }),
    makeRow("attentionRecent", { status: "idle", requiresAttention: true, attentionReason: "finished", lastActivityAt: at(2) }),
    makeRow("readErrorDone", { status: "error", requiresAttention: false, attentionReason: "error", lastActivityAt: at(5) }),
  ];
  const tree = buildSessionTree(rows);
  assert.deepEqual(ids(tree.roots), ["needsOld", "failedOld", "runningOld", "runningBusy", "waitingOld", "attentionRecent", "doneNewest", "closedDone", "initDone", "readErrorDone"]);
  assert.deepEqual(tree.summary, { total: 10, running: 2, active: 6, leadKind: "needs_confirm", state: "needs_confirm", idle: 4 });
});

test("session-model: summary counts every non-done unified state as active, keeps running true running only, and includes needs_review", () => {
  const rows = [
    makeRow("a", { status: "running" }),
    makeRow("b", { status: "running", requiresAttention: true, attentionReason: "finished" }),
    makeRow("c", { status: "closed", requiresAttention: true, attentionReason: "finished" }),
    makeRow("d", { status: "initializing" }),
    makeRow("e", { status: "running", requiresAttention: true, attentionReason: "error" }),
    makeRow("f", { status: "idle", requiresAttention: true, attentionReason: "permission" }),
  ];
  assert.deepEqual(summarizeSessions(rows), { total: 6, running: 2, active: 5, leadKind: "needs_confirm", state: "needs_confirm", idle: 1 });
  assert.deepEqual(summarizeSessions([]), { total: 0, running: 0, active: 0, leadKind: null, state: "done", idle: 0 });
});

test("session-model: twenty closed finished-unread results stay inside the five-row cap; active rows remain listed and done rows are omitted", () => {
  const rows = [];
  for (let i = 1; i <= 20; i += 1) rows.push(makeRow(`unread${String(i).padStart(2, "0")}`, { status: "closed", requiresAttention: true, attentionReason: "finished", title: `已完成待查看 ${i}`, lastActivityAt: at(i) }));
  for (let i = 1; i <= 7; i += 1) rows.push(makeRow(`plain${i}`, { status: i % 2 === 0 ? "closed" : "idle", lastActivityAt: at(100 + i) }));
  const view = buildSessionIndex(rows, { showBackgroundSessions: false, searchTerms: [] }).views.get(wsKey("h1", "w1"));
  const tree = view.listedTree;
  assert.equal(tree.roots.length, 20);
  assert.equal(view.visibleRows.length, 27);
  assert.deepEqual(summarizeSessions(rows), { total: 27, running: 0, active: 20, leadKind: "needs_review", state: "needs_review", idle: 7 });
  assert.deepEqual(view.summaryAll, { total: 27, running: 0, active: 20, leadKind: "needs_review", state: "needs_review", idle: 7 });
  assert.equal(view.unlistedIdle, 7);
  for (const node of tree.roots) {
    assert.equal(sessionStateBucket(node.row), "needs_review");
    assert.equal(sessionStatusLabel(node.row), "待查看");
    assert.equal(node.exempt, false);
  }
  const capped = allocateVisibleRoots(tree, false);
  assert.equal(capped.roots.length, SESSION_UNREAD_LIMIT);
  assert.equal(capped.hiddenCount, 15);
  assert.deepEqual(ids(capped.roots), ["unread01", "unread02", "unread03", "unread04", "unread05"]);
  assert.equal(allocateVisibleRoots(tree, true).roots.length, 20);
  assert.equal(allocateVisibleRoots(tree, true).hiddenCount, 0);

  const withActionable = [
    ...rows,
    makeRow("closedPermission", { status: "closed", requiresAttention: true, attentionReason: "permission", lastActivityAt: at(5000) }),
    makeRow("closedUnreadError", { status: "closed", requiresAttention: true, attentionReason: "error", lastActivityAt: at(6000) }),
  ];
  const actionableView = buildSessionIndex(withActionable, { showBackgroundSessions: false, searchTerms: [] }).views.get(wsKey("h1", "w1"));
  const actionableTree = actionableView.listedTree;
  const visible = allocateVisibleRoots(actionableTree, false);
  assert.deepEqual(ids(visible.roots).slice(0, 2), ["closedPermission", "closedUnreadError"]);
  assert.equal(sessionStatusLabel(actionableTree.roots[0].row), "待确认");
  assert.equal(sessionStatusLabel(actionableTree.roots[1].row), "出错");
  assert.equal(visible.roots.length, 7);
  assert.equal(visible.hiddenCount, 15);
  assert.deepEqual(actionableView.summaryAll, { total: 29, running: 0, active: 22, leadKind: "needs_confirm", state: "needs_confirm", idle: 7 });
  assert.equal(actionableView.unlistedIdle, 7);
});

test("session-model: R72 excludes a running child of an idle parent from lists and counts; the generic raw-row forest primitive still nests pointers", () => {
  const parent = makeRow("parent", { lastActivityAt: at(100) });
  const child = makeRow("child", { status: "running", parentAgent: parent.ref, lastActivityAt: at(1) });
  const rows = [parent, child];
  for (let i = 1; i <= 6; i += 1) rows.push(makeRow(`other${i}`, { lastActivityAt: at(i) }));
  const view = buildSessionIndex(rows, { showBackgroundSessions: false, searchTerms: [] }).views.get(wsKey("h1", "w1"));
  assert.deepEqual(view.visibleRows.map((row) => row.id), ["parent", "other1", "other2", "other3", "other4", "other5", "other6"], "the child row is skipped at the source; only top-level rows belong to the workspace view");
  assert.equal(view.visibleRows.some((row) => row.id === "child"), false, "the running child is absent from every visible row");
  assert.deepEqual(ids(view.listedTree.roots), ["parent"], "R201: the idle parent is promoted to unified waiting and listed; the running child is never promoted into its place or listed");
  assert.deepEqual(ids(view.withIdleTree.roots), ["parent", "other1", "other2", "other3", "other4", "other5", "other6"], "查看全部 lists the waiting parent first, then the other top-level done rows most recent first, with no nested child nodes");
  for (const root of view.withIdleTree.roots) {
    assert.equal(root.depth, 0);
    assert.equal(root.children.length, 0);
  }
  assert.equal(sessionStateBucket(parent), "done");
  assert.equal(sessionStateBucket(child), "running", "official status of the raw child row itself is unchanged");
  assert.deepEqual(view.summaryAll, { total: 7, running: 0, active: 1, leadKind: "waiting", state: "waiting", idle: 6 }, "R201: only the waiting parent counts active; the running child adds neither active nor total; the other 6 top-level done rows remain idle");
  assert.equal(view.unlistedIdle, 6);
  const all = buildSessionTree(rows);
  const forestParent = all.roots.find((node) => node.row.id === "parent");
  assert.ok(forestParent, "generic forest builder without the display index filter still nests raw rows by parent pointers only");
  assert.deepEqual(ids(forestParent.children), ["child"]);
  assert.deepEqual(all.summary, { total: 8, running: 1, active: 1, leadKind: "running", state: "running", idle: 7 });
});
test("session-model: blank titles fall back to 未命名会话 and relative times bucket deterministically", () => {
  assert.equal(UNTITLED_SESSION_LABEL, "未命名会话");
  assert.equal(sessionDisplayTitle(makeRow("a", { title: null })), "未命名会话");
  assert.equal(sessionDisplayTitle(makeRow("a", { title: "   \t\n " })), "未命名会话");
  assert.equal(sessionDisplayTitle(makeRow("a", { title: "  正常标题  " })), "正常标题");
  assert.equal(sessionDisplayTitle(makeRow("a", { title: "x".repeat(8000) })).length, 8000);
  assert.equal(formatRelativeTime(new Date(NOW - 30_000).toISOString(), NOW), "刚刚");
  assert.equal(formatRelativeTime(new Date(NOW + 60_000).toISOString(), NOW), "刚刚", "clock skew never yields negative text");
  assert.equal(formatRelativeTime(new Date(NOW - 59_000).toISOString(), NOW), "刚刚");
  assert.equal(formatRelativeTime(new Date(NOW - 60_000).toISOString(), NOW), "1 分钟前");
  assert.equal(formatRelativeTime(new Date(NOW - 59 * 60_000).toISOString(), NOW), "59 分钟前");
  assert.equal(formatRelativeTime(new Date(NOW - 60 * 60_000).toISOString(), NOW), "1 小时前");
  assert.equal(formatRelativeTime(new Date(NOW - 23 * 3_600_000).toISOString(), NOW), "23 小时前");
  assert.equal(formatRelativeTime(new Date(NOW - 24 * 3_600_000).toISOString(), NOW), "昨天");
  assert.equal(formatRelativeTime(new Date(NOW - 3 * 86_400_000).toISOString(), NOW), "3 天前");
  assert.equal(formatRelativeTime(new Date(NOW - 40 * 86_400_000).toISOString(), NOW), "1 个月前");
  assert.equal(formatRelativeTime(new Date(NOW - 400 * 86_400_000).toISOString(), NOW), "1 年前");
  assert.equal(formatRelativeTime("not-a-date", NOW), "时间未知");
  assert.equal(formatRelativeTime(null, NOW), "时间未知");
});

test("session-model: generic buildSessionTree raw-row primitive nests same-workspace children with visual depth capped at two (display index never passes child rows after R72)", () => {
  assert.equal(MAX_SESSION_INDENT_DEPTH, 2);
  const a = makeRow("a", { lastActivityAt: at(1) });
  const b = makeRow("b", { parentAgent: a.ref, lastActivityAt: at(2) });
  const c = makeRow("c", { parentAgent: b.ref, lastActivityAt: at(3) });
  const d = makeRow("d", { parentAgent: c.ref, lastActivityAt: at(4) });
  const e = makeRow("e", { parentAgent: d.ref, lastActivityAt: at(5) });
  const sibling = makeRow("sibling", { parentAgent: a.ref, lastActivityAt: at(6) });
  const tree = buildSessionTree([e, c, sibling, a, d, b]);
  assert.deepEqual(ids(tree.roots), ["a"]);
  assert.deepEqual(ids(tree.roots[0].children), ["b", "sibling"]);
  const flat = flatten(tree.roots);
  assert.equal(flat.length, 6, "every row appears exactly once");
  assert.equal(new Set(flat.map((node) => node.row.id)).size, 6);
  const depth = Object.fromEntries(flat.map((node) => [node.row.id, node.depth]));
  assert.deepEqual(depth, { a: 0, b: 1, c: 2, d: 2, e: 2, sibling: 1 });
  assert.deepEqual(ids(tree.roots[0].children[0].children), ["c"]);
});

test("session-model: R72 drops children of hidden, archived, other-workspace and cross-host parents from the index; showBackgroundSessions never promotes a child", () => {
  // Background parent hidden by default.
  const hiddenParent = makeRow("hiddenParent", { background: true, status: "running", lastActivityAt: at(1) });
  const hiddenChild = makeRow("hiddenChild", { status: "running", parentAgent: hiddenParent.ref, lastActivityAt: at(2) });
  // Parent lives in another workspace (and another host's id reuses the same workspace id).
  const otherWsParent = makeRow("otherWsParent", { workspaceId: "w2", status: "running", lastActivityAt: at(3) });
  const otherWsChild = makeRow("otherWsChild", { status: "running", parentAgent: otherWsParent.ref, lastActivityAt: at(4) });
  // Archived parent is absent from the snapshot entirely.
  const archivedChild = makeRow("archivedChild", {
    parentAgent: agentRef("h1", "archived-parent"),
    status: "idle",
    requiresAttention: true,
    attentionReason: "finished",
    lastActivityAt: at(5),
  });
  // Cross-host parent keeps the child in its own host/workspace and reports origin.
  const remoteParentRef = agentRef("h2", "remote-parent");
  const crossChild = makeRow("crossChild", { status: "running", parentAgent: remoteParentRef, lastActivityAt: at(6) });
  const rows = [hiddenParent, hiddenChild, otherWsParent, otherWsChild, archivedChild, crossChild];
  const index = buildSessionIndex(rows, { showBackgroundSessions: false, searchTerms: [] });
  assert.equal(index.views.has(wsKey("h1", "w1")), false, "w1 has only a hidden background parent and children; no child is promoted into a visible view");
  const w2 = index.views.get(wsKey("h1", "w2"));
  assert.deepEqual(ids(w2.listedTree.roots), ["otherWsParent"]);
  assert.deepEqual(w2.visibleRows.map((row) => row.id), ["otherWsParent"], "the child living in w1 is not listed in its own w1 view either");
  // Turning background on reveals the top-level parent; its child still never appears or nests.
  const shown = buildSessionIndex(rows, { showBackgroundSessions: true, searchTerms: [] });
  const shownW1 = shown.views.get(wsKey("h1", "w1"));
  assert.ok(shownW1);
  assert.deepEqual(shownW1.visibleRows.map((row) => row.id), ["hiddenParent"]);
  assert.deepEqual(ids(shownW1.listedTree.roots), ["hiddenParent"]);
  assert.deepEqual(shownW1.listedTree.roots[0].children, []);
  assert.deepEqual(shownW1.summaryAll, { total: 1, running: 1, active: 1, leadKind: "running", state: "running", idle: 0 });
  for (const childId of ["hiddenChild", "otherWsChild", "archivedChild", "crossChild"]) {
    assert.ok(!shownW1.visibleRows.some((row) => row.id === childId), `${childId} never becomes a visible row even with background sessions on`);
  }
});

test("session-model: parent cycles break deterministically without losing a row", () => {
  const self = makeRow("self", { lastActivityAt: at(1) });
  self.parentAgent = self.ref;
  const selfTree = buildSessionTree([self]);
  assert.deepEqual(ids(selfTree.roots), ["self"]);
  assert.equal(selfTree.roots[0].depth, 0);

  const a = makeRow("a", { lastActivityAt: at(1) });
  const b = makeRow("b", { lastActivityAt: at(2) });
  const c = makeRow("c", { lastActivityAt: at(3) });
  const d = makeRow("d", { lastActivityAt: at(4) });
  const treeParent = makeRow("treeParent", { lastActivityAt: at(5) });
  a.parentAgent = c.ref;
  b.parentAgent = a.ref;
  c.parentAgent = b.ref;
  d.parentAgent = treeParent.ref;
  treeParent.parentAgent = b.ref;
  const rows = [d, treeParent, c, a, b];
  const first = buildSessionTree(rows);
  const second = buildSessionTree([...rows].reverse());
  const firstFlat = flatten(first.roots);
  const secondFlat = flatten(second.roots);
  assert.equal(firstFlat.length, 5);
  assert.equal(new Set(firstFlat.map((node) => node.row.id)).size, 5);
  assert.deepEqual(ids(first.roots), ids(second.roots), "cycle breaking does not depend on input order");
  assert.deepEqual(firstFlat.map((node) => node.row.id), secondFlat.map((node) => node.row.id));
  assert.equal(first.roots.length, 1);
  assert.equal(first.roots[0].row.id, "a", "the earliest node in sorted order inside the cycle becomes the root");
  const depth = Object.fromEntries(firstFlat.map((node) => [node.row.id, node.depth]));
  assert.equal(depth.a, 0);
  assert.ok(depth.b === 1 || depth.b === 2);
  for (const value of Object.values(depth)) assert.ok(value <= MAX_SESSION_INDENT_DEPTH);
});

test("session-model: background sessions are hidden by default and search hits titles only", () => {
  const bg = makeRow("bg", { background: true, title: "后台秘密", lastActivityAt: at(1) });
  const normal = makeRow("normal", { title: "修复登录", lastActivityAt: at(2) });
  const blank = makeRow("blank", { title: null, lastActivityAt: at(3) });
  const deploy = makeRow("deploy", { title: "部署生产", lastActivityAt: at(4) });
  const onlyBg = makeRow("onlyBg", { background: true, workspaceId: "w-bg", title: "仅后台", lastActivityAt: at(5) });
  const rows = [bg, normal, blank, deploy, onlyBg];
  const off = buildSessionIndex(rows, { showBackgroundSessions: false, searchTerms: [] });
  const offW1 = off.views.get(wsKey("h1", "w1"));
  assert.equal(offW1.summaryAll.total, 3);
  assert.equal(offW1.summaryAll.idle, 3, "the three visible rows are plain idle and remain in the visible denominator");
  assert.equal(off.views.get(wsKey("h1", "w1")).visibleRows.some((row) => row.id === "bg"), false, "background sessions are hidden from visibleRows by default");
  assert.equal(offW1.unlistedIdle, 3);
  assert.deepEqual(ids(offW1.listedTree.roots), [], "plain idle rows are not listed when not searching");
  assert.equal(off.views.has(wsKey("h1", "w-bg")), false, "a workspace with only hidden background sessions has no visible tree");
  assert.equal(offW1.titleHit, false);
  const on = buildSessionIndex(rows, { showBackgroundSessions: true, searchTerms: [] });
  const onW1 = on.views.get(wsKey("h1", "w1"));
  assert.equal(onW1.summaryAll.total, 4);
  assert.equal(onW1.visibleRows.some((row) => row.id === "bg"), true, "turning the preference on makes the background row visible");
  assert.equal(onW1.summaryAll.idle, 4);
  assert.equal(onW1.unlistedIdle, 4);
  assert.deepEqual(ids(onW1.listedTree.roots), [], "visible idle rows still stay out of the normal expanded list");
  assert.equal(on.views.get(wsKey("h1", "w-bg")).summaryAll.total, 1);

  const hit = buildSessionIndex(rows, { showBackgroundSessions: false, searchTerms: ["登录"] });
  const hitW1 = hit.views.get(wsKey("h1", "w1"));
  assert.equal(hitW1.titleHit, true);
  assert.deepEqual(hitW1.titleMatches.map((row) => row.id), ["normal"]);
  assert.deepEqual(ids(hitW1.matchedTree.roots), ["normal"]);
  assert.equal(hitW1.summaryMatched.total, 1);
  assert.deepEqual(hitW1.summaryMatched, { total: 1, running: 0, active: 0, leadKind: null, state: "done", idle: 1 }, "a title-matched idle row is shown through the search exception");
  assert.equal(hitW1.summaryAll.total, 3, "the unfiltered summary is still available to the workspace row");

  const fallbackHit = buildSessionIndex(rows, { showBackgroundSessions: false, searchTerms: ["未命名"] });
  assert.deepEqual(fallbackHit.views.get(wsKey("h1", "w1")).titleMatches.map((row) => row.id), ["blank"]);
  const bgHit = buildSessionIndex(rows, { showBackgroundSessions: false, searchTerms: ["后台"] });
  assert.equal(bgHit.views.get(wsKey("h1", "w1")).titleHit, false, "hidden background titles never match");
  assert.equal(bgHit.views.has(wsKey("h1", "w-bg")), false);
  const bgShownHit = buildSessionIndex(rows, { showBackgroundSessions: true, searchTerms: ["后台"] });
  assert.equal(bgShownHit.views.get(wsKey("h1", "w1")).titleHit, true);
  assert.equal(bgShownHit.views.get(wsKey("h1", "w-bg")).titleHit, true);
  const multi = buildSessionIndex(rows, { showBackgroundSessions: false, searchTerms: ["修复", "部署"] });
  assert.equal(multi.views.get(wsKey("h1", "w1")).titleHit, false, "all terms must hit the same display title");
  const workspaceWord = buildSessionIndex(rows, { showBackgroundSessions: false, searchTerms: ["w1"] });
  assert.equal(workspaceWord.views.get(wsKey("h1", "w1")).titleHit, false, "workspace ids are not session titles");
});

test("session-model: unchanged workspaces keep view identity when one session changes", () => {
  const unread = { status: "idle", requiresAttention: true, attentionReason: "finished" };
  const a = makeRow("a", { ...unread, lastActivityAt: at(1) });
  const b = makeRow("b", { ...unread, lastActivityAt: at(2) });
  const c = makeRow("c", { ...unread, workspaceId: "w2", lastActivityAt: at(3) });
  const rows = [a, b, c];
  const options = { showBackgroundSessions: false, searchTerms: [] };
  const first = buildSessionIndex(rows, options);
  const second = buildSessionIndex(rows, options, first.cache);
  assert.equal(second.views.get(wsKey("h1", "w1")), first.views.get(wsKey("h1", "w1")));
  assert.equal(second.views.get(wsKey("h1", "w2")), first.views.get(wsKey("h1", "w2")));
  const nodeB = first.views.get(wsKey("h1", "w1")).listedTree.roots.find((node) => node.row.id === "b");
  assert.ok(nodeB, "completed-unread rows are listed so node reuse is observable");

  const a2 = makeRow("a", { status: "running", lastActivityAt: at(0.5) });
  const third = buildSessionIndex([a2, b, c], options, second.cache);
  const w1 = third.views.get(wsKey("h1", "w1"));
  assert.notEqual(w1, first.views.get(wsKey("h1", "w1")), "the changed workspace gets a new view");
  assert.equal(third.views.get(wsKey("h1", "w2")), first.views.get(wsKey("h1", "w2")), "other workspaces keep identity");
  assert.deepEqual(ids(w1.listedTree.roots), ["a", "b"]);
  assert.equal(w1.summaryAll.running, 1);
  assert.deepEqual(w1.summaryAll, { total: 2, running: 1, active: 2, leadKind: "running", state: "running", idle: 0 });
  const nodeBAfter = w1.listedTree.roots.find((node) => node.row.id === "b");
  assert.equal(nodeBAfter, nodeB, "an unchanged row node is reused inside the rebuilt workspace");
  const nodeA = w1.listedTree.roots.find((node) => node.row.id === "a").row;
  assert.notEqual(nodeA, a2, "rows are decorated copies carrying the official bucket");
  assert.equal(nodeA.stateBucket, "running");
  assert.equal(sessionStateBucket(nodeA), "running");
  assert.equal(a2.stateBucket, undefined, "the raw decoded snapshot stays immutable");
  assert.ok(!rows.includes(a2));
});

test("session-model: compact archive summary has only the four decision consequences plus silence", () => {
  const running = makeRow("run", { status: "running" });
  const idle = makeRow("idle", { status: "idle" });
  assert.equal(sessionArchiveSummary(idle, { children: 4, running: 3 }), "连同 4 个子会话，3 个运行中将中断");
  assert.equal(sessionArchiveSummary(idle, { children: 4, running: 0 }), "连同 4 个子会话");
  assert.equal(sessionArchiveSummary(running, { children: 0, running: 0 }), "正在运行，将中断");
  assert.equal(sessionArchiveSummary(running, { children: 4, running: 3 }), "连同 4 个子会话，共 4 个运行中将中断");
  assert.equal(sessionArchiveSummary(running, { children: 2, running: 0 }), "连同 2 个子会话，共 1 个运行中将中断");
  assert.equal(sessionArchiveSummary(idle, { children: 0, running: 0 }), null);
  for (const status of ["closed", "error", "initializing"]) {
    assert.equal(sessionArchiveSummary(makeRow(status, { status }), { children: 0, running: 0 }), null);
  }
});

test("session-model: archive impact counts every descendant the host cascades, including background helpers", () => {
  const parent = makeRow("parent", { title: "父会话", status: "running" });
  const runningChild = makeRow("running-child", { title: "运行中子会话", status: "running", parentAgent: parent.ref });
  const backgroundChild = makeRow("background-child", { title: "后台子会话", status: "idle", background: true, parentAgent: parent.ref });
  const backgroundWorkChild = makeRow("bg-work-child", { title: "有后台工作的子会话", status: "idle", backgroundWork: { count: 2 }, parentAgent: parent.ref });
  const runningGrandchild = makeRow("running-grandchild", { title: "运行中孙会话", status: "running", parentAgent: runningChild.ref });
  const idleGrandchild = makeRow("idle-grandchild", { title: "空闲孙会话", status: "idle", parentAgent: backgroundWorkChild.ref });
  const rows = [parent, runningChild, backgroundChild, backgroundWorkChild, runningGrandchild, idleGrandchild];
  assert.deepEqual(computeSessionArchiveImpact(rows, parent), {
    children: 5,
    running: 2,
  });
  // A leaf has an explicit zero impact rather than an omitted count.
  assert.deepEqual(computeSessionArchiveImpact(rows, idleGrandchild), {
    children: 0,
    running: 0,
  });
});

test("session-model: archive impact counts only same-host same-workspace cascaded children; non-archived branches have no retired counters", () => {
  const parent = makeRow("parent", { title: "父会话", hostId: "h1", workspaceId: "w1" });
  const crossHostChild = makeRow("cross-host-child", { title: "跨主机子会话", hostId: "h2", workspaceId: "w1", parentAgent: parent.ref, status: "running" });
  const crossHostGrandchild = makeRow("cross-host-grandchild", { title: "跨主机孙会话", hostId: "h2", workspaceId: "w1", parentAgent: crossHostChild.ref, status: "running" });
  const otherWorkspaceChild = makeRow("other-workspace-child", { title: "跨工作区子会话", hostId: "h1", workspaceId: "w2", parentAgent: parent.ref, status: "running" });
  const otherWorkspaceGrandchild = makeRow("other-workspace-grandchild", { title: "跨工作区孙会话", hostId: "h1", workspaceId: "w2", parentAgent: otherWorkspaceChild.ref, status: "running" });
  const openTabChild = makeRow("open-tab-child", { title: "已固定标签页的子会话", hostId: "h1", workspaceId: "w1", parentAgent: parent.ref, status: "running", openAgentTab: true });
  const openTabGrandchild = makeRow("open-tab-grandchild", { title: "已固定标签页的孙会话", hostId: "h1", workspaceId: "w1", parentAgent: openTabChild.ref, status: "idle" });
  const detachedHandoff = makeRow("detached-handoff", { title: "已分离交接会话", hostId: "h1", workspaceId: "w1", parentAgent: null, status: "running" });
  const archivedChild = makeRow("archived-child", { title: "会一并归档的子会话", hostId: "h1", workspaceId: "w1", parentAgent: parent.ref, status: "idle", background: true });
  const rows = [
    parent, crossHostChild, crossHostGrandchild, otherWorkspaceChild, otherWorkspaceGrandchild,
    openTabChild, openTabGrandchild, detachedHandoff, archivedChild,
  ];
  assert.deepEqual(computeSessionArchiveImpact(rows, parent), {
    children: 1,
    running: 0,
  });
  // Detached handoffs have no parent link in snapshots, so they are never counted for any parent.
  assert.deepEqual(computeSessionArchiveImpact(rows, detachedHandoff), {
    children: 0,
    running: 0,
  });
});

test("session-model: R3-01 host-qualified session/parent keys keep archive impact identical for forward, reverse and shuffled multi-host snapshots", () => {
  const EMPTY_IMPACT = { children: 0, running: 0 };
  const treeKeys = (tree) => flatten(tree.roots).map((node) => `${node.row.hostId}:${node.row.id}@${node.depth}`);

  // Case 1 (review): two unrelated roots on h1/h2 both have bare id "same"
  // and each owns its own child. Neither child belongs to the other root.
  const p1 = makeRow("same", { hostId: "h1", workspaceId: "w1" });
  const c1 = makeRow("c1", { hostId: "h1", workspaceId: "w1", parentAgent: agentRef("h1", "same") });
  const p2 = makeRow("same", { hostId: "h2", workspaceId: "w2" });
  const c2 = makeRow("c2", { hostId: "h2", workspaceId: "w2", parentAgent: agentRef("h2", "same") });
  const case1Orders = [
    [p1, c1, p2, c2],
    [c2, p2, c1, p1],
    [p1, p2, c1, c2],
    [c1, p2, p1, c2],
  ];
  for (const order of case1Orders) {
    const label = `same-root order ${order.map((row) => `${row.hostId}:${row.id}`).join(",")}`;
    assert.deepEqual(computeSessionArchiveImpact(order, p1), { ...EMPTY_IMPACT, children: 1 }, label);
    assert.deepEqual(computeSessionArchiveImpact(order, p2), { ...EMPTY_IMPACT, children: 1 }, label);
    const tree = buildSessionTree(order);
    assert.deepEqual(tree.roots.map((node) => `${node.row.hostId}:${node.row.id}`), ["h1:same", "h2:same"], label);
    assert.deepEqual(treeKeys(tree), ["h1:same@0", "h1:c1@1", "h2:same@0", "h2:c2@1"], label);
  }

  // Case 2 (review): h1's local child and h2's cross-host child both have bare
  // id "dup". h1 archives L→LC (2); h2's Rrem→RC is one foreign branch of 2
  // rows. Archiving Rrem on h2 sees only its own local RC child.
  const root = makeRow("root", { hostId: "h1", workspaceId: "w1" });
  const localDup = makeRow("dup", { hostId: "h1", workspaceId: "w1", parentAgent: agentRef("h1", "root") });
  const localDupChild = makeRow("lc", { hostId: "h1", workspaceId: "w1", parentAgent: agentRef("h1", "dup") });
  const remoteDup = makeRow("dup", { hostId: "h2", workspaceId: "w2", parentAgent: agentRef("h1", "root") });
  const remoteDupChild = makeRow("rc", { hostId: "h2", workspaceId: "w2", parentAgent: agentRef("h2", "dup") });
  const case2Orders = [
    [root, localDup, localDupChild, remoteDup, remoteDupChild],
    [root, remoteDup, remoteDupChild, localDup, localDupChild],
    [remoteDupChild, remoteDup, localDupChild, localDup, root],
    [localDupChild, remoteDup, localDup, root, remoteDupChild],
  ];
  for (const order of case2Orders) {
    const label = `dup-child order ${order.map((row) => `${row.hostId}:${row.id}`).join(",")}`;
    assert.deepEqual(computeSessionArchiveImpact(order, root), { ...EMPTY_IMPACT, children: 2 }, `${label}: host1 cascade + foreign branch`);
    assert.deepEqual(computeSessionArchiveImpact(order, remoteDup), { ...EMPTY_IMPACT, children: 1 }, `${label}: Rrem only owns RC on h2`);
    const tree = buildSessionTree(order);
    assert.equal(flatten(tree.roots).length, 5, `${label}: every row appears once`);
    assert.deepEqual(treeKeys(tree), ["h1:root@0", "h1:dup@1", "h1:lc@2", "h2:dup@0", "h2:rc@1"], label);
  }

  // Deeper collision sweep: bare ids "dup", "x2" and "c" recur on three
  // hosts. Only h1's local branch and h1's single foreign branch count.
  const deepRoot = makeRow("root", { hostId: "h1", workspaceId: "w1" });
  const deepA = makeRow("a", { hostId: "h1", workspaceId: "w1", parentAgent: agentRef("h1", "root") });
  const deepB = makeRow("b", { hostId: "h1", workspaceId: "w1", status: "running", parentAgent: agentRef("h1", "a") });
  const deepC = makeRow("c", { hostId: "h1", workspaceId: "w1", parentAgent: agentRef("h1", "b") });
  const unrelatedRoot = makeRow("u", { hostId: "h2", workspaceId: "w2" });
  const unrelatedX = makeRow("dup", { hostId: "h2", workspaceId: "w2", parentAgent: agentRef("h2", "u") });
  const unrelatedY = makeRow("x2", { hostId: "h2", workspaceId: "w2", parentAgent: agentRef("h2", "dup") });
  const unrelatedZ = makeRow("c", { hostId: "h2", workspaceId: "w2", parentAgent: agentRef("h2", "x2") });
  const foreignQ = makeRow("dup", { hostId: "h3", workspaceId: "w3", parentAgent: agentRef("h1", "root") });
  const foreignS = makeRow("x2", { hostId: "h3", workspaceId: "w3", parentAgent: agentRef("h3", "dup") });
  const foreignT = makeRow("c", { hostId: "h3", workspaceId: "w3", parentAgent: agentRef("h3", "x2") });
  const deepRows = [deepRoot, deepA, deepB, deepC, unrelatedRoot, unrelatedX, unrelatedY, unrelatedZ, foreignQ, foreignS, foreignT];
  const deepOrders = [
    deepRows,
    [...deepRows].reverse(),
    [foreignQ, deepRoot, unrelatedZ, deepA, foreignT, unrelatedX, deepC, unrelatedRoot, foreignS, deepB, unrelatedY],
  ];
  for (const order of deepOrders) {
    assert.deepEqual(computeSessionArchiveImpact(order, deepRoot), { ...EMPTY_IMPACT, children: 3, running: 1 }, "deep h1 local + h3 foreign branch; h2 unrelated same-id branch excluded");
    assert.deepEqual(computeSessionArchiveImpact(order, unrelatedRoot), { ...EMPTY_IMPACT, children: 3 }, "h2 unrelated root counts only its own descendants");
    assert.deepEqual(computeSessionArchiveImpact(order, foreignQ), { ...EMPTY_IMPACT, children: 2 }, "h3 direct branch counts only its h3 descendants");
  }
});

test("session-model: explicit stacks build 6000-level trees and count deep archive branches without overflowing", () => {
  const DEPTH = 6000;
  const pad = (value) => String(value).padStart(5, "0");
  const chain = Array.from({ length: DEPTH + 1 }, (_, index) => makeRow(`chain-${pad(index)}`, { lastActivityAt: at(100) }));
  for (let index = 1; index <= DEPTH; index += 1) chain[index].parentAgent = chain[index - 1].ref;
  const tree = buildSessionTree([...chain].reverse());
  assert.equal(tree.roots.length, 1);
  assert.equal(tree.roots[0].row.id, `chain-${pad(0)}`);
  const flat = flatten(tree.roots);
  assert.equal(flat.length, DEPTH + 1, "the iterative traversal keeps every deep row exactly once");
  assert.equal(new Set(flat.map((node) => node.row.id)).size, DEPTH + 1);
  for (let index = 0; index <= DEPTH; index += 1) {
    assert.equal(flat[index].row.id, `chain-${pad(index)}`);
    assert.equal(flat[index].depth, Math.min(index, MAX_SESSION_INDENT_DEPTH));
  }
  assert.deepEqual(computeSessionArchiveImpact(chain, chain[0]), {
    children: DEPTH,
    running: 0,
  });

  // A single cross-host boundary followed by a 6001-row branch exercises the iterative subtree collector.
  const root = makeRow("cross-root", { hostId: "h1", workspaceId: "w1" });
  const remote = Array.from({ length: DEPTH + 1 }, (_, index) => makeRow(`remote-${pad(index)}`, {
    hostId: "h2",
    workspaceId: "w1",
    status: index % 2 === 0 ? "running" : "idle",
    lastActivityAt: at(100),
  }));
  for (let index = 0; index <= DEPTH; index += 1) remote[index].parentAgent = index === 0 ? root.ref : remote[index - 1].ref;
  assert.deepEqual(computeSessionArchiveImpact([root, ...remote], root), {
    children: 0,
    running: 0,
  });
});

test("session-model: archive error classification separates known failures from unknown outcomes", () => {
  assert.equal(SESSION_ARCHIVE_UNKNOWN_MESSAGE, "归档结果未知，未自动重发，请刷新核对会话状态。");
  for (const message of [
    "Paseo host is disconnected: h2",
    "Unknown Paseo host: h9",
    "Plugin has stopped",
  ]) {
    const result = classifySessionArchiveError(new Error(message));
    assert.equal(result.outcomeUnknown, false, `known pre-send failure: ${message}`);
    assert.equal(result.reason, message);
  }
  for (const error of [
    new Error("Request timed out"),
    Object.assign(new Error("Request failed"), { code: "DAEMON_CONNECTION_LOST" }),
    new Error("Transport not connected"),
    new Error("outer wrapper", { cause: new Error("socket closed before response") }),
    new Error("ECONNRESET while waiting for agent_archived"),
  ]) {
    const result = classifySessionArchiveError(error);
    assert.equal(result.outcomeUnknown, true, `unknown outcome for ${error.message}`);
    assert.equal(result.reason, error.message);
  }
  const rejected = classifySessionArchiveError(new Error("archive rejected by host policy"));
  assert.equal(rejected.outcomeUnknown, false);
  assert.equal(rejected.reason, "archive rejected by host policy");
  const plain = classifySessionArchiveError("plain timeout string");
  assert.equal(plain.outcomeUnknown, true);
  assert.equal(plain.reason, "plain timeout string");
  // Cyclic cause chains must terminate.
  const cyclic = new Error("wrapper");
  cyclic.cause = cyclic;
  assert.equal(classifySessionArchiveError(cyclic).outcomeUnknown, false);
});

test("session-model: preferences default, toggle and legacy-document parsing keep expansion keys", () => {
  const defaults = defaultHostTreePreferences();
  assert.equal(defaults.showBackgroundSessions, false);
  assert.deepEqual(defaults.expandedWorkspaceSessions, []);
  const key = wsKey("h1", "w1");
  const expanded = applyPreferenceChange(defaults, { type: "toggleWorkspaceSessions", workspaceKey: key });
  assert.deepEqual(expanded.expandedWorkspaceSessions, [key]);
  assert.equal(expanded.showBackgroundSessions, false);
  const collapsedAgain = applyPreferenceChange(expanded, { type: "toggleWorkspaceSessions", workspaceKey: key });
  assert.deepEqual(collapsedAgain.expandedWorkspaceSessions, []);
  const withBackground = applyPreferenceChange(expanded, { type: "showBackgroundSessions", value: true });
  assert.equal(withBackground.showBackgroundSessions, true);
  assert.deepEqual(withBackground.expandedWorkspaceSessions, [key], "toggling one preference keeps the other");
  assert.equal(
    applyPreferenceChange(withBackground, { type: "showBackgroundSessions", value: true }),
    withBackground,
    "an unchanged value returns the same document",
  );
  const legacy = hostTreePreferencesSchema.parse({ sort: "name", collapsedHosts: ["h9"] });
  assert.equal(legacy.showBackgroundSessions, false);
  assert.deepEqual(legacy.expandedWorkspaceSessions, []);
  assert.equal(legacy.sort, "name");
  const pruned = pruneCollapsedKeys(
    { ...withBackground, collapsedHosts: ["h-gone"], collapsedProjects: ["[\\\"h-gone\\\",\\\"p1\\\"]"] },
    { hostIds: ["h1"], projectKeys: [], groupKeys: [], readyHostIds: ["h1"], prunable: true },
  );
  assert.equal(pruned.showBackgroundSessions, true);
  assert.deepEqual(pruned.expandedWorkspaceSessions, [key], "collapse pruning never drops expansion keys");
  assert.deepEqual(pruned.collapsedHosts, []);
  assert.deepEqual(hostTreePreferencesSchema.parse(pruned), pruned);
});

test("session-model: expanded workspace keys are pruned only for ready hosts and keep recent-use order", () => {
  const readyStale = wsKey("h1", "gone");
  const readyKnown = wsKey("h1", "alive");
  const readyOtherKnown = wsKey("h_off", "kept-offline");
  const offlineStale = wsKey("h_off", "old-offline");
  const loadingStale = wsKey("h_load", "old-loading");
  const unknownOwner = "not-a-workspace-ref";
  const values = {
    ...defaultHostTreePreferences(),
    expandedWorkspaceSessions: [readyStale, readyKnown, offlineStale, loadingStale, unknownOwner],
  };
  const scope = {
    hostIds: ["h1", "h_off", "h_load"],
    projectKeys: [],
    groupKeys: [],
    readyHostIds: ["h1"],
    prunable: true,
    workspaceKeys: [readyKnown, readyOtherKnown],
    readyWorkspaceHostIds: ["h1"],
  };
  const pruned = pruneCollapsedKeys(values, scope);
  assert.deepEqual(
    pruned.expandedWorkspaceSessions,
    [readyKnown, offlineStale, loadingStale, unknownOwner],
    "only the stale key of a ready host is dropped; offline, loading and unattributable keys survive",
  );
  assert.deepEqual(values.expandedWorkspaceSessions.length, 5, "input document is not mutated");

  // Known keys of a ready host survive even when the same host also loses stale keys.
  const knownOnly = { ...defaultHostTreePreferences(), expandedWorkspaceSessions: [readyKnown, readyOtherKnown] };
  const unchanged = pruneCollapsedKeys(knownOnly, scope);
  assert.equal(unchanged, knownOnly, "unchanged expansion keys return the same document");

  // Before the host directory has answered, nothing is pruned even if a caller supplies a ready list.
  const unprunable = pruneCollapsedKeys(values, { ...scope, prunable: false });
  assert.equal(unprunable, values, "no expanded key is pruned before the directory is prunable");

  // Definitely stale keys (owner removed from the directory or unattributable) reuse the existing
  // bounded stale-key cap once the directory is prunable; the oldest entries at the front go first.
  const manyStale = Array.from({ length: MAX_RETAINED_STALE_PROJECT_KEYS + 5 }, (_, index) => wsKey("h_removed", `gone-${index}`));
  const capped = pruneCollapsedKeys(
    { ...defaultHostTreePreferences(), expandedWorkspaceSessions: manyStale },
    { hostIds: ["h1"], projectKeys: [], groupKeys: [], readyHostIds: [], prunable: true, workspaceKeys: [], readyWorkspaceHostIds: [] },
  );
  assert.equal(capped.expandedWorkspaceSessions.length, MAX_RETAINED_STALE_PROJECT_KEYS);
  assert.deepEqual(capped.expandedWorkspaceSessions, manyStale.slice(5), "oldest definitely-stale expansion keys are evicted first");

  // Expanding is an LRU-like append: re-expanding after collapse moves the key to the recent end.
  const a = wsKey("h1", "a");
  const b = wsKey("h1", "b");
  const c = wsKey("h1", "c");
  let recent = defaultHostTreePreferences();
  for (const key of [a, b, c]) recent = applyPreferenceChange(recent, { type: "toggleWorkspaceSessions", workspaceKey: key });
  assert.deepEqual(recent.expandedWorkspaceSessions, [a, b, c]);
  recent = applyPreferenceChange(recent, { type: "toggleWorkspaceSessions", workspaceKey: a });
  assert.deepEqual(recent.expandedWorkspaceSessions, [b, c]);
  recent = applyPreferenceChange(recent, { type: "toggleWorkspaceSessions", workspaceKey: a });
  assert.deepEqual(recent.expandedWorkspaceSessions, [b, c, a], "the most recently expanded key is last");
});
