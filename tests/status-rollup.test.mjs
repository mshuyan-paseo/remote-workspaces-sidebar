/**
 * Dispatch 160 / R47-R8 — status rollup, effective workspace status and
 * active/total counts. Derived from the dispatch before implementation.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SESSION_IDLE_LIMIT,
  allocateVisibleRoots,
  buildSessionIndex,
  buildSessionTree,
  computeSessionArchiveImpact,
  rollupSessionStatuses,
  sessionArchiveSummary,
  sessionIsIdleLimited,
  sessionKey,
  sessionStatusKind,
  sessionStatusLabel,
  summarizeSessions,
} from "../client/session-model.ts";
import {
  assembleHostTree,
  assembleStatusSections,
  compareWorkspaceSnapshots,
  encodeProjectGroupMeta,
  indicatorColor,
  indicatorVisual,
  partitionWorkspaceGroups,
  resolveWorkspaceEffectiveIndicator,
  resolveWorkspaceStatusDisplay,
  sessionCountColor,
  workspaceGroupKeys,
} from "../client/tree-model.ts";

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

function kindOf(rollup, row) {
  return rollup.kindByKey.get(sessionKey(row.hostId, row.id));
}

function ids(nodes) {
  return nodes.map((node) => node.row.id);
}

// ---------------------------------------------------------------------------
// 1. Parent waits on any in-progress descendant.
// ---------------------------------------------------------------------------
test("status-rollup: R160 an idle parent waits on any in-progress descendant across hosts and restores as soon as it settles", () => {
  const parent = makeRow("parent-idle", { hostId: "h1", workspaceId: "w1", lastActivityAt: at(50) });
  const child = makeRow("child-remote", {
    hostId: "h2", workspaceId: "w2", status: "running", parentAgent: parent.ref, lastActivityAt: at(1),
  });
  const first = rollupSessionStatuses([parent, child]);
  assert.equal(kindOf(first, parent), "waiting");
  assert.equal(kindOf(first, child), "running");
  assert.equal(sessionStatusLabel(first.rows[0]), "等待中");
  assert.equal(sessionStatusKind(first.rows[0]), "waiting", "the decorated row is the single result every consumer sees");
  assert.equal(sessionIsIdleLimited(first.rows[0]), false);

  const variants = [
    [{ status: "initializing" }, "waiting"],
    [{ status: "idle", requiresAttention: true, attentionReason: "permission" }, "waiting"],
    [{ status: "closed", requiresAttention: true, attentionReason: "needs_input" }, "waiting"],
    [{ status: "idle", backgroundWork: { count: 1 } }, "waiting"],
    [{ status: "closed", backgroundWork: { count: 3 } }, "waiting"],
    [{ status: "idle", requiresAttention: true, attentionReason: "finished" }, "idle"],
    [{ status: "closed", requiresAttention: true, attentionReason: "finished" }, "idle"],
    [{ status: "error" }, "idle"],
    [{ status: "idle", requiresAttention: true, attentionReason: "error" }, "idle"],
    [{ status: "idle" }, "idle"],
    [{ status: "closed" }, "idle"],
  ];
  for (const [patch, expected] of variants) {
    const updated = { ...child, ...patch };
    const result = rollupSessionStatuses([parent, updated]);
    assert.equal(kindOf(result, parent), expected, `descendant ${JSON.stringify(patch)} → parent ${expected}`);
    assert.equal(kindOf(result, updated), sessionStatusKind({ ...updated, rollupKind: undefined }));
  }
  // Archiving removes the child from the snapshot: the parent restores at once.
  const archived = rollupSessionStatuses([parent]);
  assert.equal(kindOf(archived, parent), "idle");
  assert.equal(sessionStatusLabel(archived.rows[0]), "空闲");
});

test("status-rollup: R160 precedence keeps self needs-attention/error/running and propagates through idle intermediates", () => {
  const selfCases = [
    [{ status: "idle", requiresAttention: true, attentionReason: "permission" }, "needs_attention"],
    [{ status: "error" }, "error"],
    [{ status: "idle", requiresAttention: true, attentionReason: "error" }, "error"],
    [{ status: "running" }, "running"],
    [{ status: "running", requiresAttention: true, attentionReason: "finished" }, "running"],
  ];
  for (const [patch, expected] of selfCases) {
    const parent = makeRow(`parent-${expected}`, patch);
    const child = makeRow("child-running", { status: "running", parentAgent: parent.ref });
    const result = rollupSessionStatuses([parent, child]);
    assert.equal(kindOf(result, parent), expected, `self ${expected} is never overwritten by a running descendant`);
  }

  const unreadParent = makeRow("unread-parent", {
    status: "idle", requiresAttention: true, attentionReason: "finished", lastActivityAt: at(40),
  });
  const initParent = makeRow("init-parent", { status: "initializing", lastActivityAt: at(30) });
  const runningChild = makeRow("running-child", { status: "running", parentAgent: unreadParent.ref });
  const initChild = makeRow("init-child", { status: "initializing", parentAgent: initParent.ref });
  const waitingParent = makeRow("waiting-parent", { status: "idle", backgroundWork: { count: 2 } });
  const result = rollupSessionStatuses([unreadParent, initParent, runningChild, initChild, waitingParent]);
  assert.equal(kindOf(result, unreadParent), "waiting", "a finished-unread parent with a live descendant waits instead of showing the quiet unread dot");
  assert.equal(kindOf(result, initParent), "waiting", "self is not needs-attention/error/running → a starting parent with a live descendant waits");
  assert.equal(kindOf(result, runningChild), "running");
  assert.equal(kindOf(result, initChild), "initializing");
  assert.equal(kindOf(result, waitingParent), "waiting", "public backgroundWork waiting stays waiting");
  const labels = Object.fromEntries(result.rows.map((row) => [row.id, sessionStatusLabel(row)]));
  assert.equal(labels["unread-parent"], "等待中");
  assert.equal(labels["init-parent"], "等待中");
  assert.equal(labels["waiting-parent"], "等待中");

  // Without a live descendant both passive bases restore to themselves.
  const settled = rollupSessionStatuses([unreadParent, initParent, waitingParent]);
  assert.equal(kindOf(settled, unreadParent), "new_result");
  assert.equal(kindOf(settled, initParent), "initializing");
  assert.equal(kindOf(settled, waitingParent), "waiting");

  // Transitive: root idle → middle idle → leaf running.
  const root = makeRow("root", { lastActivityAt: at(100) });
  const middle = makeRow("middle", { lastActivityAt: at(50) });
  const leaf = makeRow("leaf", { status: "running", lastActivityAt: at(1) });
  middle.parentAgent = root.ref;
  leaf.parentAgent = middle.ref;
  const chain = rollupSessionStatuses([leaf, root, middle]);
  assert.equal(kindOf(chain, root), "waiting");
  assert.equal(kindOf(chain, middle), "waiting");
  assert.equal(kindOf(chain, leaf), "running");

  // Error is not in progress: an idle middle over an errored leaf stays idle.
  const erroredLeaf = { ...leaf, status: "error" };
  const errored = rollupSessionStatuses([erroredLeaf, root, middle]);
  assert.equal(kindOf(errored, root), "idle");
  assert.equal(kindOf(errored, middle), "idle");
  assert.equal(kindOf(errored, erroredLeaf), "error");

  // An errored middle keeps error, yet a running grandchild is still a descendant of root.
  const errorMiddle = makeRow("error-middle", { status: "error", parentAgent: root.ref });
  const deepRunning = makeRow("deep-running", { status: "running", parentAgent: errorMiddle.ref });
  const mixed = rollupSessionStatuses([root, errorMiddle, deepRunning]);
  assert.equal(kindOf(mixed, errorMiddle), "error");
  assert.equal(kindOf(mixed, root), "waiting");
  assert.equal(kindOf(mixed, deepRunning), "running");

  // A sibling that is in progress is enough even when another sibling errored/finished.
  const secondParent = makeRow("second-parent");
  const runningSibling = makeRow("running-sibling", { status: "running", parentAgent: secondParent.ref });
  const finishedSibling = makeRow("finished-sibling", { status: "idle", requiresAttention: true, attentionReason: "finished", parentAgent: secondParent.ref });
  const erroredSibling = makeRow("errored-sibling", { status: "error", parentAgent: secondParent.ref });
  const siblingResult = rollupSessionStatuses([secondParent, erroredSibling, finishedSibling]);
  assert.equal(kindOf(siblingResult, secondParent), "idle", "only error/new-result/idle descendants do not make the parent wait");
  assert.equal(kindOf(siblingResult, finishedSibling), "new_result");
  const withRunning = rollupSessionStatuses([secondParent, erroredSibling, finishedSibling, runningSibling]);
  assert.equal(kindOf(withRunning, secondParent), "waiting");
});

test("status-rollup: R160 the global index spans workspaces, hidden background rows and isolates identical bare ids on different hosts", () => {
  const crossWsParent = makeRow("cross-ws-parent", { hostId: "h1", workspaceId: "w1" });
  const crossWsChild = makeRow("cross-ws-child", { hostId: "h1", workspaceId: "w2", status: "running", parentAgent: crossWsParent.ref });
  const hiddenParent = makeRow("hidden-parent", { hostId: "h1", workspaceId: "w1" });
  const hiddenBgChild = makeRow("hidden-bg-child", { hostId: "h1", workspaceId: "w3", status: "running", background: true, parentAgent: hiddenParent.ref });
  const raw = [crossWsParent, crossWsChild, hiddenParent, hiddenBgChild];

  const off = buildSessionIndex(raw, { showBackgroundSessions: false, searchTerms: [] });
  const w1 = off.views.get(refKey("h1", "w1"));
  assert.ok(w1);
  assert.deepEqual(ids(w1.allTree.roots).sort(), ["cross-ws-parent", "hidden-parent"]);
  for (const node of w1.allTree.roots) {
    assert.equal(node.row.rollupKind, "waiting", `${node.row.id} waits on a descendant that is not in its visible workspace tree`);
    assert.equal(node.exempt, true);
  }
  assert.equal(w1.summaryAll.total, 2, "hidden background sessions stay out of the visible denominator");
  assert.equal(w1.summaryAll.active, 2);
  assert.deepEqual(w1.summaryAll, { total: 2, running: 0, active: 2, leadKind: "waiting" }, "both visible parents are active waiting rows in the summary");
  assert.equal(w1.allTree.roots.find((node) => node.row.id === "cross-ws-parent").children.length, 0, "cross-workspace child is not nested visually");
  assert.equal(off.views.has(refKey("h1", "w3")), false, "a workspace whose only session is a hidden background helper has no visible view");
  assert.equal(off.views.get(refKey("h1", "w2")).allTree.roots[0].row.id, "cross-ws-child");
  assert.equal(sessionStatusKind(off.views.get(refKey("h1", "w2")).allTree.roots[0].row), "running");

  const on = buildSessionIndex(raw, { showBackgroundSessions: true, searchTerms: [] });
  assert.equal(on.views.get(refKey("h1", "w1")).summaryAll.total, 2);
  const w3 = on.views.get(refKey("h1", "w3"));
  assert.ok(w3, "turning hidden background sessions on makes the helper visible in its own workspace");
  assert.equal(sessionStatusKind(w3.allTree.roots[0].row), "running");

  // Same bare ids on two hosts never share a parent link or a kind.
  const h1Same = makeRow("same", { hostId: "h1", status: "idle" });
  const h2Same = makeRow("same", { hostId: "h2", status: "running" });
  const h1Root = makeRow("root", { hostId: "h1", status: "idle" });
  const h1Dup = makeRow("dup", { hostId: "h1", status: "idle", parentAgent: h1Root.ref });
  const h2Dup = makeRow("dup", { hostId: "h2", status: "running" });
  const isolated = [h1Same, h2Same, h1Root, h1Dup, h2Dup];
  for (const order of [isolated, [...isolated].reverse(), [h2Dup, h1Dup, h2Same, h1Root, h1Same]]) {
    const result = rollupSessionStatuses(order);
    assert.equal(kindOf(result, h1Same), "idle", "h1 same stays idle while h2 same runs");
    assert.equal(kindOf(result, h2Same), "running");
    assert.equal(kindOf(result, h1Root), "idle", "h2 running dup never becomes a child of h1 root");
    assert.equal(kindOf(result, h1Dup), "idle");
    assert.equal(kindOf(result, h2Dup), "running");
  }
});

test("status-rollup: R160 parent cycles terminate deterministically and deep chains stay iterative", () => {
  const a = makeRow("a", { status: "idle" });
  const b = makeRow("b", { status: "idle" });
  a.parentAgent = b.ref;
  b.parentAgent = a.ref;
  const idleCycle = rollupSessionStatuses([a, b]);
  assert.equal(kindOf(idleCycle, a), "idle");
  assert.equal(kindOf(idleCycle, b), "idle");
  assert.equal(kindOf(rollupSessionStatuses([b, a]), a), "idle", "input order does not change the cycle result");

  const self = makeRow("self", { status: "idle" });
  self.parentAgent = self.ref;
  assert.equal(kindOf(rollupSessionStatuses([self]), self), "idle", "a self-parented idle row is not its own live descendant");

  const runner = makeRow("runner", { status: "running" });
  const sleeper = makeRow("sleeper", { status: "idle" });
  runner.parentAgent = sleeper.ref;
  sleeper.parentAgent = runner.ref;
  const activeCycle = rollupSessionStatuses([runner, sleeper]);
  assert.equal(kindOf(activeCycle, runner), "running", "running is never overwritten inside a cycle");
  assert.equal(kindOf(activeCycle, sleeper), "waiting", "the other member waits on the running cycle member");

  const errorOne = makeRow("error-one", { status: "error" });
  const idleTwo = makeRow("idle-two", { status: "idle" });
  errorOne.parentAgent = idleTwo.ref;
  idleTwo.parentAgent = errorOne.ref;
  const quietErrorCycle = rollupSessionStatuses([errorOne, idleTwo]);
  assert.equal(kindOf(quietErrorCycle, errorOne), "error");
  assert.equal(kindOf(quietErrorCycle, idleTwo), "idle", "error alone is not in progress");

  const external = makeRow("external-runner", { status: "running" });
  const errorWithChild = makeRow("error-with-child", { status: "error", parentAgent: idleTwo.ref });
  idleTwo.parentAgent = errorWithChild.ref;
  external.parentAgent = errorWithChild.ref;
  const fedCycle = rollupSessionStatuses([errorWithChild, idleTwo, external]);
  assert.equal(kindOf(fedCycle, errorWithChild), "error", "self error/cycle is never overridden");
  assert.equal(kindOf(fedCycle, idleTwo), "waiting", "external running descendant reaches the idle cycle member");
  assert.equal(kindOf(fedCycle, external), "running");

  // 6000-level acyclic chain, deepest row running: no recursion, every ancestor waits.
  const DEPTH = 6000;
  const pad = (value) => String(value).padStart(5, "0");
  const chain = Array.from({ length: DEPTH + 1 }, (_, index) => makeRow(`deep-${pad(index)}`, { lastActivityAt: at(100) }));
  for (let index = 1; index <= DEPTH; index += 1) chain[index].parentAgent = chain[index - 1].ref;
  chain[DEPTH].status = "running";
  const started = performance.now();
  const deep = rollupSessionStatuses([...chain].reverse());
  const elapsed = performance.now() - started;
  assert.equal(deep.rows.length, DEPTH + 1);
  for (let index = 0; index < DEPTH; index += 1) {
    assert.equal(kindOf(deep, chain[index]), "waiting", `deep ancestor ${index} waits iteratively`);
  }
  assert.equal(kindOf(deep, chain[DEPTH]), "running");
  assert.ok(elapsed < 5000, `linear rollup of 6001 rows stays fast (${elapsed.toFixed(1)} ms)`);
});

// ---------------------------------------------------------------------------
// 2. One effective result drives labels, ordering, exemption and counts.
// ---------------------------------------------------------------------------
test("status-rollup: R160 effective kinds drive labels, ordering, five-row exemption, summaries and archive running counts", () => {
  const staleParent = makeRow("stale-parent", { status: "idle", lastActivityAt: at(900) });
  const activeChild = makeRow("active-child", { status: "running", parentAgent: staleParent.ref, lastActivityAt: at(1) });
  const unreadParent = makeRow("unread-parent", {
    status: "idle", requiresAttention: true, attentionReason: "finished", lastActivityAt: at(800),
  });
  const unreadChild = makeRow("unread-child", { status: "initializing", parentAgent: unreadParent.ref, lastActivityAt: at(2) });
  const runningRoot = makeRow("running-root", { status: "running", lastActivityAt: at(5) });
  const initRoot = makeRow("init-root", { status: "initializing", lastActivityAt: at(4) });
  const newLeaf = makeRow("new-leaf", { status: "idle", requiresAttention: true, attentionReason: "finished", lastActivityAt: at(6) });
  const idleRoots = Array.from({ length: 6 }, (_, index) => makeRow(`idle-${index + 1}`, { lastActivityAt: at(10 + index) }));
  const rows = [staleParent, activeChild, unreadParent, unreadChild, runningRoot, initRoot, newLeaf, ...idleRoots];

  const rollup = rollupSessionStatuses(rows);
  const byId = new Map(rollup.rows.map((row) => [row.id, row]));
  assert.equal(sessionStatusKind(byId.get("stale-parent")), "waiting");
  assert.equal(sessionStatusLabel(byId.get("stale-parent")), "等待中");
  assert.equal(sessionStatusKind(byId.get("unread-parent")), "waiting", "derived waiting outranks the quiet new-result dot");
  assert.equal(sessionStatusLabel(byId.get("unread-parent")), "等待中");
  assert.equal(sessionIsIdleLimited(byId.get("unread-parent")), false, "derived waiting parents are exempt from the five-row budget");
  assert.equal(sessionStatusKind(byId.get("unread-child")), "initializing");
  assert.equal(sessionStatusLabel(byId.get("unread-child")), "启动中");
  assert.equal(sessionStatusLabel(byId.get("active-child")), "运行中");
  assert.equal(sessionStatusLabel(byId.get("new-leaf")), "有新结果");
  assert.equal(sessionIsIdleLimited(byId.get("new-leaf")), true);

  const tree = buildSessionTree(rollup.rows);
  assert.deepEqual(ids(tree.roots), [
    "running-root", "unread-parent", "stale-parent", "init-root", "new-leaf",
    "idle-1", "idle-2", "idle-3", "idle-4", "idle-5", "idle-6",
  ], "running → waiting (most recent first) → initializing → new result → idle");
  const capped = allocateVisibleRoots(tree, false);
  assert.deepEqual(ids(capped.roots), [
    "running-root", "unread-parent", "stale-parent", "init-root", "new-leaf",
    "idle-1", "idle-2", "idle-3", "idle-4",
  ], "waiting parents are exempt and consume none of the five limited slots");
  assert.equal(capped.hiddenCount, 2);
  assert.equal(SESSION_IDLE_LIMIT, 5);
  assert.equal(tree.roots.find((node) => node.row.id === "unread-parent").exempt, true);
  assert.deepEqual(tree.roots.find((node) => node.row.id === "unread-parent").children.map((node) => node.row.id), ["unread-child"]);

  assert.deepEqual(summarizeSessions(rollup.rows), { total: 13, running: 2, active: 6, leadKind: "running" });
  assert.deepEqual(tree.summary, { total: 13, running: 2, active: 6, leadKind: "running" });

  // Archive confirmation keeps counting only raw status==="running" rows.
  assert.deepEqual(computeSessionArchiveImpact(rollup.rows, staleParent), { children: 1, running: 1 });
  assert.deepEqual(computeSessionArchiveImpact(rollup.rows, unreadParent), { children: 1, running: 0 });
  const rawParent = { status: "idle" };
  assert.equal(sessionArchiveSummary(rawParent, { children: 1, running: 1 }), "连同 1 个子会话，1 个运行中将中断");
  assert.equal(sessionArchiveSummary(staleParent, computeSessionArchiveImpact(rollup.rows, staleParent)), "连同 1 个子会话，1 个运行中将中断",
    "a waiting-displayed parent whose own raw status is idle is not counted as running in the interruption notice");
});

test("status-rollup: R160 summaries expose active numerator and lead kind from effective kinds, including search hits", () => {
  const row = (id, patch) => makeRow(id, patch);
  assert.deepEqual(summarizeSessions([]), { total: 0, running: 0, active: 0, leadKind: null });
  const quiet = [
    row("q-idle", { status: "idle" }),
    row("q-closed", { status: "closed" }),
    row("q-unread", { status: "idle", requiresAttention: true, attentionReason: "finished" }),
    row("q-unread-closed", { status: "closed", requiresAttention: true, attentionReason: "finished" }),
  ];
  assert.deepEqual(summarizeSessions(quiet), { total: 4, running: 0, active: 0, leadKind: null }, "idle, closed and new-result rows never fill the numerator");

  const needs = row("m-needs", { status: "idle", requiresAttention: true, attentionReason: "permission" });
  const error = row("m-error", { status: "error" });
  const running = row("m-running", { status: "running" });
  const waiting = row("m-waiting", { status: "idle", backgroundWork: { count: 1 } });
  const init = row("m-init", { status: "initializing" });
  const unread = row("m-unread", { status: "idle", requiresAttention: true, attentionReason: "finished" });
  const idle = row("m-idle", { status: "idle" });
  const full = [idle, init, unread, waiting, running, error, needs];
  assert.deepEqual(summarizeSessions(full), { total: 7, running: 1, active: 5, leadKind: "needs_attention" });
  assert.equal(summarizeSessions([needs, error, running, waiting, init, unread, idle]).leadKind, "needs_attention");
  assert.equal(summarizeSessions([error, running, waiting, init, unread, idle]).leadKind, "error");
  assert.equal(summarizeSessions([running, waiting, init, unread, idle]).leadKind, "running");
  assert.equal(summarizeSessions([waiting, init, unread, idle]).leadKind, "waiting");
  assert.equal(summarizeSessions([init, unread, idle]).leadKind, "initializing");
  assert.deepEqual(summarizeSessions([waiting, init]), { total: 2, running: 0, active: 2, leadKind: "waiting" });

  const parent = row("s-parent", { status: "idle", title: "整理发布计划" });
  const child = row("s-child", { status: "initializing", parentAgent: parent.ref });
  const derived = rollupSessionStatuses([parent, child, idle]);
  assert.deepEqual(summarizeSessions(derived.rows), { total: 3, running: 0, active: 2, leadKind: "waiting" },
    "the derived waiting parent and the starting child are both active; waiting outranks initializing");
  const runningChild = { ...child, status: "running" };
  assert.deepEqual(summarizeSessions(rollupSessionStatuses([{ ...parent }, runningChild, idle]).rows), { total: 3, running: 1, active: 2, leadKind: "running" });

  // Search uses the existing hit口径: the matched view summarises exactly the matched rows.
  const fix = makeRow("fix-login", { title: "修复登录超时", status: "running", lastActivityAt: at(1) });
  const deploy = makeRow("deploy", { title: "部署脚本", status: "running", lastActivityAt: at(2) });
  const tidy = makeRow("tidy", { title: "日常整理", status: "idle", lastActivityAt: at(3) });
  const hiddenHelper = makeRow("bg-helper", { title: "后台运行助手", status: "running", background: true, lastActivityAt: at(4) });
  const all = [fix, deploy, tidy, hiddenHelper];
  const off = buildSessionIndex(all, { showBackgroundSessions: false, searchTerms: [] });
  const viewOff = off.views.get(refKey("h1", "w1"));
  assert.deepEqual(viewOff.summaryAll, { total: 3, running: 2, active: 2, leadKind: "running" }, "hidden background running helpers stay out of both numerator and denominator");

  const on = buildSessionIndex(all, { showBackgroundSessions: true, searchTerms: [] });
  assert.deepEqual(on.views.get(refKey("h1", "w1")).summaryAll, { total: 4, running: 3, active: 3, leadKind: "running" });

  const loginHit = buildSessionIndex(all, { showBackgroundSessions: false, searchTerms: ["登录"] });
  assert.deepEqual(loginHit.views.get(refKey("h1", "w1")).summaryMatched, { total: 1, running: 1, active: 1, leadKind: "running" });
  assert.deepEqual(loginHit.views.get(refKey("h1", "w1")).summaryAll, { total: 3, running: 2, active: 2, leadKind: "running" });
  const tidyHit = buildSessionIndex(all, { showBackgroundSessions: false, searchTerms: ["整理"] });
  assert.deepEqual(tidyHit.views.get(refKey("h1", "w1")).summaryMatched, { total: 1, running: 0, active: 0, leadKind: null }, "a matched idle-only hit shows a grey total and no active numerator");
  assert.equal(tidyHit.views.get(refKey("h1", "w1")).titleHit, true);
});

// ---------------------------------------------------------------------------
// 3. Workspace effective status and count colours (tree-model).
// ---------------------------------------------------------------------------
function makeProject(id, displayName, hostId = "h1") {
  return {
    ref: { kind: "project", key: `${hostId}:project:${id}`, hostId, id },
    hostId,
    displayName,
    rootPath: `/work/${id}`,
    kind: "git",
    iconRevision: null,
  };
}

function makeWorkspace(hostId, project, id, opts = {}) {
  return {
    ref: { kind: "workspace", key: `${hostId}:workspace:${id}`, hostId, id },
    hostId,
    project: project.ref,
    pinnedAt: opts.pinnedAt ?? null,
    labels: [],
    background: false,
    branch: opts.branch ?? null,
    createdAt: opts.createdAt ?? "2026-12-01T00:00:00Z",
    lastPromptAt: opts.lastPromptAt ?? null,
    parentAgent: null,
    parentWorkspace: null,
    indicator: opts.indicator ?? "done",
    indicatorLabel: opts.indicatorLabel ?? null,
    id,
    projectId: project.ref.id,
    projectDisplayName: project.displayName,
    projectRootPath: project.rootPath,
    directory: project.rootPath,
    projectKind: "git",
    kind: "worktree",
    name: opts.title ?? id,
    title: opts.title ?? null,
    status: opts.indicator ?? "done",
    statusEnteredAt: null,
    archivingAt: null,
    diffStat: null,
    metadata: {},
  };
}

const LIGHT_THEME = {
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
};
const DARK_THEME = {
  ...LIGHT_THEME,
  surface0: "#111827",
  surface1: "#1f2937",
  surface2: "#374151",
  border: "#374151",
  foreground: "#f9fafb",
  foregroundMuted: "#9ca3af",
  statusWarning: "#f59e0b",
  statusDanger: "#f87171",
};

test("tree-model: R160 effective workspace status overrides only native done or attention that own a waiting session", () => {
  for (const native of ["needs_input", "failed", "running", "waiting", "done", "attention"]) {
    assert.equal(resolveWorkspaceEffectiveIndicator(native, false), native, `${native} without waiting sessions is untouched`);
  }
  for (const native of ["needs_input", "failed", "running", "waiting"]) {
    assert.equal(resolveWorkspaceEffectiveIndicator(native, true), native, `${native} is never overridden by a derived waiting session`);
  }
  assert.equal(resolveWorkspaceEffectiveIndicator("done", true), "waiting");
  assert.equal(resolveWorkspaceEffectiveIndicator("attention", true), "waiting");
  const effective = resolveWorkspaceEffectiveIndicator("done", true);
  const visual = indicatorVisual(effective, LIGHT_THEME);
  assert.equal(visual.label, "等待中");
  assert.equal(visual.glyphKind, "waiting");
  assert.equal(visual.color, "#0E7490");
  assert.deepEqual(visual, indicatorVisual("waiting", LIGHT_THEME), "effective waiting reuses the one native waiting visual");
  assert.equal(indicatorVisual("attention", LIGHT_THEME).label, "待查看", "the native attention visual itself is unchanged");

  assert.equal(sessionCountColor("needs_attention", LIGHT_THEME), indicatorColor("needs_input", LIGHT_THEME));
  assert.equal(sessionCountColor("needs_attention", DARK_THEME), DARK_THEME.statusWarning);
  assert.equal(sessionCountColor("error", LIGHT_THEME), LIGHT_THEME.statusDanger);
  assert.equal(sessionCountColor("error", DARK_THEME), DARK_THEME.statusDanger);
  assert.equal(sessionCountColor("running", LIGHT_THEME), "#2563EB");
  assert.equal(sessionCountColor("running", DARK_THEME), "#60A5FA");
  assert.equal(sessionCountColor("waiting", LIGHT_THEME), "#0E7490");
  assert.equal(sessionCountColor("waiting", DARK_THEME), "#22D3EE");
  assert.equal(sessionCountColor("initializing", LIGHT_THEME), indicatorColor("done", LIGHT_THEME));
  assert.equal(sessionCountColor("initializing", LIGHT_THEME), LIGHT_THEME.foregroundMuted);
  assert.equal(sessionCountColor("initializing", DARK_THEME), DARK_THEME.foregroundMuted);
  assert.equal(sessionCountColor(null, LIGHT_THEME), LIGHT_THEME.foregroundMuted);
  for (const theme of [LIGHT_THEME, DARK_THEME]) {
    assert.notEqual(sessionCountColor("running", theme), theme.accent, "running numerator is the indicator blue, never the accent green");
  }
});

test("tree-model: R160 resolveWorkspaceStatusDisplay keeps only host custom labels and drops default status labels", () => {
  assert.deepEqual(resolveWorkspaceStatusDisplay({ indicator: "running" }), { badgeLabel: null, metaStatusLabel: null });
  assert.deepEqual(resolveWorkspaceStatusDisplay({ indicator: "waiting" }), { badgeLabel: null, metaStatusLabel: null });
  assert.deepEqual(resolveWorkspaceStatusDisplay({ indicator: "needs_input" }), { badgeLabel: null, metaStatusLabel: null });
  assert.deepEqual(resolveWorkspaceStatusDisplay({ indicator: "attention" }), { badgeLabel: null, metaStatusLabel: null });
  assert.deepEqual(resolveWorkspaceStatusDisplay({ indicator: "done" }), { badgeLabel: null, metaStatusLabel: null });
  assert.deepEqual(resolveWorkspaceStatusDisplay({ indicator: "running", indicatorLabel: "正在执行构建" }), {
    badgeLabel: "正在执行构建",
    metaStatusLabel: null,
  });
  assert.deepEqual(resolveWorkspaceStatusDisplay({ indicator: "running", indicatorLabel: "  运行中  " }), {
    badgeLabel: null,
    metaStatusLabel: null,
  }, "a host label equal to the default name is still the default label and is dropped");
  assert.deepEqual(resolveWorkspaceStatusDisplay({ indicator: "needs_input", indicatorLabel: "待审批命令" }), {
    badgeLabel: "待审批命令",
    metaStatusLabel: null,
  });
  assert.deepEqual(resolveWorkspaceStatusDisplay({ indicator: "needs_input", indicatorLabel: "等待输入" }), {
    badgeLabel: null,
    metaStatusLabel: null,
  });
  assert.deepEqual(resolveWorkspaceStatusDisplay({ indicator: "done", indicatorLabel: "已停止" }), {
    badgeLabel: null,
    metaStatusLabel: "已停止",
  }, "a custom label on a done workspace keeps its existing meta placement");
  assert.deepEqual(resolveWorkspaceStatusDisplay({ indicator: "done", indicatorLabel: "已完成" }), {
    badgeLabel: null,
    metaStatusLabel: null,
  });
  assert.deepEqual(resolveWorkspaceStatusDisplay({ indicator: "attention", indicatorLabel: "需要人工复核" }), {
    badgeLabel: "需要人工复核",
    metaStatusLabel: null,
  });
});

test("tree-model: R160 effective waiting drives workspace groups, project/host/pinned counts, status sections and runningFirst sorting", () => {
  const project = makeProject("p1", "P1");
  const remoteProject = makeProject("p2", "P2", "h2");
  const pinnedDone = makeWorkspace("h1", project, "pinned-done", { indicator: "done", pinnedAt: "2026-12-23T00:00:00Z", title: "杂项" });
  const reviewAttention = makeWorkspace("h1", project, "review-attention", { indicator: "attention", title: "资料整理" });
  const plainDone = makeWorkspace("h1", project, "plain-done", { indicator: "done", title: "普通工作区" });
  const needsInput = makeWorkspace("h1", project, "needs-input", { indicator: "needs_input", title: "等待授权工作区" });
  const failed = makeWorkspace("h1", project, "failed", { indicator: "failed", title: "失败工作区" });
  const remoteRunning = makeWorkspace("h2", remoteProject, "remote-run", { indicator: "running", title: "远端执行" });
  const waitingKeys = new Set([pinnedDone.ref.key, reviewAttention.ref.key, needsInput.ref.key, failed.ref.key]);
  const effective = (ws) => resolveWorkspaceEffectiveIndicator(ws.indicator, waitingKeys.has(ws.ref.key));

  assert.deepEqual(workspaceGroupKeys(pinnedDone, effective(pinnedDone)), [
    { key: `project:${project.ref.key}`, title: encodeProjectGroupMeta(pinnedDone, "waiting") },
    { key: "pinned", title: "waiting" },
    { key: `active-project:${project.ref.key}:waiting`, title: "waiting" },
    { key: "active-pinned:waiting", title: "waiting" },
  ], "a pinned native-done workspace with a derived waiting session joins the active waiting groups");
  assert.deepEqual(workspaceGroupKeys(reviewAttention, effective(reviewAttention)), [
    { key: `project:${project.ref.key}`, title: encodeProjectGroupMeta(reviewAttention, "waiting") },
    { key: "status:waiting", title: "waiting" },
    { key: `active-project:${project.ref.key}:waiting`, title: "waiting" },
  ]);
  assert.deepEqual(workspaceGroupKeys(plainDone, effective(plainDone)), [
    { key: `project:${project.ref.key}`, title: encodeProjectGroupMeta(plainDone) },
    { key: "status:done", title: "done" },
  ], "without waiting sessions the native done groups are untouched");
  assert.equal(effective(needsInput), "needs_input");
  assert.equal(effective(failed), "failed");
  assert.equal(workspaceGroupKeys(needsInput, effective(needsInput))[1].key, "status:needs_input");
  assert.equal(workspaceGroupKeys(failed, effective(failed))[1].key, "status:failed");

  // Rebuild the merged projection the way the sidebar root does: one groupBy pass over every workspace.
  const workspaces = [pinnedDone, reviewAttention, plainDone, needsInput, failed, remoteRunning];
  const grouped = new Map();
  for (const ws of workspaces) {
    for (const descriptor of workspaceGroupKeys(ws, effective(ws))) {
      const group = grouped.get(descriptor.key) ?? { key: descriptor.key, title: descriptor.title, color: null, items: [] };
      group.items.push(ws.ref);
      grouped.set(descriptor.key, group);
    }
  }
  const views = partitionWorkspaceGroups([...grouped.values()]);
  assert.deepEqual(views.pinnedRefs, [pinnedDone.ref]);
  assert.equal(views.activePinnedCount, 1);
  assert.equal(views.pinnedIndicator, "waiting");

  const tree = assembleHostTree({
    hosts: [
      { serverId: "h1", label: "主机一", status: "online" },
      { serverId: "h2", label: "主机二", status: "online" },
    ],
    allProjectRefs: [project.ref, remoteProject.ref],
    matchingProjectRefs: [project.ref, remoteProject.ref],
    workspaceGroups: views.workspaceGroups,
    projectIndicatorGroups: views.projectIndicatorGroups,
    searchTerms: [],
  });
  const h1 = tree.find((section) => section.host.serverId === "h1");
  assert.ok(h1);
  assert.equal(h1.workspaceCount, 5);
  assert.equal(h1.activeCount, 4, "pinned waiting (overridden) + review waiting (overridden) + needs_input + failed are active; plain done is not");
  assert.equal(h1.indicator, "needs_input", "severity still ranks native needs_input above derived waiting/failed");
  const p1 = h1.projects.find((section) => section.projectRef.id === "p1");
  assert.ok(p1);
  assert.equal(p1.activeCount, 4);
  assert.equal(p1.indicator, "needs_input");
  const h2 = tree.find((section) => section.host.serverId === "h2");
  assert.ok(h2);
  assert.equal(h2.activeCount, 1);
  assert.equal(h2.indicator, "running");

  // A project whose only active workspaces are overridden ones reports waiting.
  const onlyWaitingKeys = new Set([pinnedDone.ref.key, reviewAttention.ref.key]);
  const onlyWaitingGroups = new Map();
  for (const ws of [pinnedDone, reviewAttention, plainDone]) {
    const indicator = resolveWorkspaceEffectiveIndicator(ws.indicator, onlyWaitingKeys.has(ws.ref.key));
    for (const descriptor of workspaceGroupKeys(ws, indicator)) {
      const group = onlyWaitingGroups.get(descriptor.key) ?? { key: descriptor.key, title: descriptor.title, color: null, items: [] };
      group.items.push(ws.ref);
      onlyWaitingGroups.set(descriptor.key, group);
    }
  }
  const onlyWaitingViews = partitionWorkspaceGroups([...onlyWaitingGroups.values()]);
  const waitingOnlyTree = assembleHostTree({
    hosts: [{ serverId: "h1", label: "主机一", status: "online" }],
    allProjectRefs: [project.ref],
    matchingProjectRefs: [project.ref],
    workspaceGroups: onlyWaitingViews.workspaceGroups,
    projectIndicatorGroups: onlyWaitingViews.projectIndicatorGroups,
    searchTerms: [],
  });
  assert.equal(waitingOnlyTree[0].activeCount, 2, "the pinned and the non-pinned overridden workspace are the only active workspaces");
  assert.equal(waitingOnlyTree[0].indicator, "waiting");
  assert.equal(waitingOnlyTree[0].projects[0].activeCount, 2);
  assert.equal(waitingOnlyTree[0].projects[0].indicator, "waiting");
  assert.equal(onlyWaitingViews.activePinnedCount, 1);
  assert.equal(onlyWaitingViews.pinnedIndicator, "waiting");
  const waitingOnlyActiveProject = onlyWaitingViews.projectIndicatorGroups.map((group) => ({ title: group.title, count: group.items.length }));
  assert.deepEqual(waitingOnlyActiveProject, [{ title: "waiting", count: 2 }]);

  // Status view grouping consumes the same effective indicator.
  const sections = assembleStatusSections({ statusGroups: views.statusGroups });
  const byIndicator = Object.fromEntries(sections.map((section) => [section.indicator, section.workspaceRefs.map((ref) => ref.id)]));
  assert.deepEqual(byIndicator.needs_input, ["needs-input"]);
  assert.deepEqual(byIndicator.failed, ["failed"]);
  assert.deepEqual(byIndicator.waiting, ["review-attention"], "native attention + derived waiting is grouped under 等待中, never 待查看");
  assert.deepEqual(byIndicator.running, ["remote-run"]);
  assert.deepEqual(byIndicator.done, ["plain-done"]);
  assert.equal(byIndicator.attention, undefined);
  assert.equal(sections.find((section) => section.indicator === "waiting").label, "等待中");

  // runningFirst sorting uses the effective indicator when a resolver is supplied.
  const prefs = { sort: "recent", direction: "desc", runningFirst: true };
  const sortable = [
    makeWorkspace("h1", project, "att", { indicator: "attention", lastPromptAt: "2026-12-23T00:00:00Z" }),
    makeWorkspace("h1", project, "done", { indicator: "done", lastPromptAt: "2026-12-23T00:00:00Z" }),
    makeWorkspace("h1", project, "eff-wait", { indicator: "done", lastPromptAt: "2026-12-23T00:00:00Z" }),
    makeWorkspace("h1", project, "needs", { indicator: "needs_input", lastPromptAt: "2026-12-23T00:00:00Z" }),
  ];
  const resolveSortIndicator = (ws) => resolveWorkspaceEffectiveIndicator(ws.indicator, ws.id === "eff-wait");
  const sorted = [...sortable].sort((left, right) => compareWorkspaceSnapshots(left, right, prefs, resolveSortIndicator));
  assert.deepEqual(sorted.map((ws) => ws.id), ["needs", "eff-wait", "att", "done"],
    "needs_input > effective waiting (rank 2) > attention > done");
  const nativeSorted = [...sortable].sort((left, right) => compareWorkspaceSnapshots(left, right, prefs));
  assert.equal(nativeSorted[0].id, "needs");
  assert.equal(nativeSorted[1].id, "att", "without the resolver the pure helper keeps its native behaviour");
});
