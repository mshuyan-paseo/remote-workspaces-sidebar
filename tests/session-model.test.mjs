/**
 * R47 (dispatch 153) — pure model for workspace-level session lists.
 * These tests were derived from the original request before implementation.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_SESSION_INDENT_DEPTH,
  SESSION_ARCHIVE_UNKNOWN_MESSAGE,
  SESSION_IDLE_LIMIT,
  UNTITLED_SESSION_LABEL,
  allocateVisibleRoots,
  buildSessionIndex,
  buildSessionTree,
  classifySessionArchiveError,
  computeSessionArchiveImpact,
  decodeSessionSnapshot,
  encodeSessionGroup,
  formatRelativeTime,
  formatSessionSummary,
  sessionArchiveWarning,
  sessionDisplayTitle,
  sessionOriginHostId,
  sessionStatusKind,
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
  for (const malformed of [null, undefined, "", "{", "{}", "[]", JSON.stringify({ id: 1 })]) {
    assert.equal(decodeSessionSnapshot(malformed), null, `malformed title ${String(malformed)} is ignored`);
  }
});

test("session-model: attention semantics are independent of idle/closed and preserve distinct labels", () => {
  const closed = makeRow("closed", { status: "closed" });
  const idle = makeRow("idle", { status: "idle" });
  assert.equal(sessionStatusKind(closed), "idle");
  assert.equal(sessionStatusKind(idle), "idle");
  assert.equal(sessionStatusLabel(closed), "空闲");
  assert.equal(sessionStatusLabel(idle), "空闲");
  for (const label of [sessionStatusLabel(closed), sessionStatusLabel(idle)]) {
    assert.ok(!/出错|失败|结束|完成|关闭|error|done|有新结果/i.test(label), `neutral idle label: ${label}`);
  }
  // Waiting for approval/input: warning-level needs-attention regardless of loaded state.
  for (const row of [
    makeRow("att", { status: "idle", requiresAttention: true, attentionReason: "permission" }),
    makeRow("closed-permission", { status: "closed", requiresAttention: true, attentionReason: "permission" }),
    makeRow("permission-reason-only", { status: "closed", requiresAttention: false, attentionReason: "permission" }),
    makeRow("running-attention", { status: "running", requiresAttention: true }),
    makeRow("closed-legacy-attention", { status: "closed", requiresAttention: true }),
    makeRow("unknown-reason", { status: "closed", requiresAttention: true, attentionReason: "needs_input" }),
    makeRow("future-reason", { status: "idle", requiresAttention: false, attentionReason: "waiting_for_review" }),
  ]) {
    assert.equal(sessionStatusKind(row), "needs_attention", `${row.id} is needs-attention`);
    assert.equal(sessionStatusLabel(row), "需处理");
  }
  // Error: lifecycle error or an error attention reason, loaded or closed.
  for (const row of [
    makeRow("err", { status: "error" }),
    makeRow("unread-error", { status: "idle", requiresAttention: true, attentionReason: "error" }),
    makeRow("closed-unread-error", { status: "closed", requiresAttention: true, attentionReason: "error" }),
    makeRow("error-reason-without-flag", { status: "closed", requiresAttention: false, attentionReason: "error" }),
  ]) {
    assert.equal(sessionStatusKind(row), "error", `${row.id} is error`);
    assert.equal(sessionStatusLabel(row), "出错");
  }
  // Permission outranks a concurrent lifecycle error; error outranks running.
  assert.equal(sessionStatusKind(makeRow("perm-over-error", { status: "error", requiresAttention: true, attentionReason: "permission" })), "needs_attention");
  assert.equal(sessionStatusKind(makeRow("error-over-running", { status: "running", requiresAttention: true, attentionReason: "error" })), "error");
  assert.equal(sessionStatusKind(makeRow("run", { status: "running" })), "running");
  assert.equal(sessionStatusLabel(makeRow("run", { status: "running" })), "运行中");
  assert.equal(sessionStatusKind(makeRow("run-finished", { status: "running", requiresAttention: true, attentionReason: "finished" })), "running");
  assert.equal(sessionStatusKind(makeRow("init", { status: "initializing" })), "initializing");
  assert.equal(sessionStatusLabel(makeRow("init", { status: "initializing" })), "启动中");
  assert.equal(sessionStatusKind(makeRow("init-finished", { status: "initializing", requiresAttention: true, attentionReason: "finished" })), "initializing");
  // Finished unread is a quiet new-result marker; it is not a warning and not error.
  for (const status of ["idle", "closed"]) {
    const unread = makeRow(`unread-${status}`, { status, requiresAttention: true, attentionReason: "finished" });
    assert.equal(sessionStatusKind(unread), "new_result");
    assert.equal(sessionStatusLabel(unread), "有新结果");
  }
  assert.equal(
    sessionStatusKind(makeRow("reason-only", { attentionReason: "finished" })),
    "idle",
    "a stale finished reason without requiresAttention is already read and stays neutral idle",
  );
});

test("session-model: needs-attention, error, running, initializing, new results, then idle by recent activity", () => {
  const rows = [
    makeRow("initOld", { status: "initializing", lastActivityAt: at(90) }),
    makeRow("idleNewest", { status: "idle", lastActivityAt: at(1) }),
    makeRow("runningOld", { status: "running", lastActivityAt: at(500) }),
    makeRow("errorOld", { status: "error", lastActivityAt: at(80) }),
    makeRow("attention", { status: "idle", requiresAttention: true, attentionReason: "permission", lastActivityAt: at(1000) }),
    makeRow("closedMid", { status: "closed", lastActivityAt: at(2) }),
    makeRow("finishedRecent", { status: "closed", requiresAttention: true, attentionReason: "finished", lastActivityAt: at(2) }),
    makeRow("finishedOld", { status: "idle", requiresAttention: true, attentionReason: "finished", lastActivityAt: at(70) }),
    makeRow("tie-b", { status: "idle", lastActivityAt: at(3) }),
    makeRow("tie-a", { status: "idle", lastActivityAt: at(3) }),
  ];
  const tree = buildSessionTree(rows);
  assert.deepEqual(ids(tree.roots), [
    "attention",
    "errorOld",
    "runningOld",
    "initOld",
    "finishedRecent",
    "finishedOld",
    "idleNewest",
    "closedMid",
    "tie-a",
    "tie-b",
  ]);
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

test("session-model: summary counts running sessions and omits the running part at zero", () => {
  const rows = [
    makeRow("a", { status: "running" }),
    makeRow("b", { status: "running", requiresAttention: true, attentionReason: "finished" }),
    makeRow("c", { status: "closed", requiresAttention: true, attentionReason: "finished" }),
    makeRow("d", { status: "initializing" }),
    makeRow("e", { status: "running", requiresAttention: true, attentionReason: "error" }),
  ];
  assert.deepEqual(summarizeSessions(rows), { total: 5, running: 2 }, "only the single mapping's running kind is summarized; a finished-unread row and an error row are not running");
  assert.equal(formatSessionSummary({ total: 3, running: 1 }), "3 个会话 · 1 运行中");
  assert.equal(formatSessionSummary({ total: 1, running: 0 }), "1 个会话");
  assert.equal(formatSessionSummary({ total: 0, running: 0 }), "");
});

test("session-model: idle cap shows recent five top-level rows and exempts attention, running, error and initializing", () => {
  assert.equal(SESSION_IDLE_LIMIT, 5);
  const rows = [];
  for (let i = 1; i <= 7; i += 1) rows.push(makeRow(`idle${i}`, { lastActivityAt: at(i) }));
  rows.push(makeRow("attention", { requiresAttention: true, attentionReason: "permission", lastActivityAt: at(500) }));
  rows.push(makeRow("running", { status: "running", lastActivityAt: at(400) }));
  rows.push(makeRow("error", { status: "error", lastActivityAt: at(90) }));
  rows.push(makeRow("initializing", { status: "initializing", lastActivityAt: at(100) }));
  const tree = buildSessionTree(rows);
  const capped = allocateVisibleRoots(tree, false);
  assert.deepEqual(ids(capped.roots), ["attention", "error", "running", "initializing", "idle1", "idle2", "idle3", "idle4", "idle5"]);
  assert.equal(capped.hiddenCount, 2);
  assert.ok(!ids(capped.roots).includes("idle6"));
  assert.ok(!ids(capped.roots).includes("idle7"));
  const all = allocateVisibleRoots(tree, true);
  assert.equal(all.roots.length, rows.length);
  assert.equal(all.hiddenCount, 0);
  // Exactly five idle rows => no "show more".
  const five = buildSessionTree(rows.slice(0, 5));
  assert.equal(allocateVisibleRoots(five, false).hiddenCount, 0);
  assert.equal(allocateVisibleRoots(five, false).roots.length, 5);
});

test("session-model: twenty closed finished-unread results stay inside the recent-five cap while permission and error remain visible", () => {
  const rows = [];
  for (let i = 1; i <= 20; i += 1) {
    rows.push(makeRow(`unread${String(i).padStart(2, "0")}`, {
      status: "closed",
      requiresAttention: true,
      attentionReason: "finished",
      title: `已完成待查看 ${i}`,
      lastActivityAt: at(i),
    }));
  }
  for (let i = 1; i <= 7; i += 1) {
    rows.push(makeRow(`plain${i}`, { status: i % 2 === 0 ? "closed" : "idle", lastActivityAt: at(100 + i) }));
  }
  const tree = buildSessionTree(rows);
  assert.equal(tree.roots.length, 27);
  assert.deepEqual(summarizeSessions(rows), { total: 27, running: 0 }, "finished-unread / closed rows are not running");
  for (const node of tree.roots.slice(0, 20)) {
    assert.equal(sessionStatusKind(node.row), "new_result");
    assert.equal(sessionStatusLabel(node.row), "有新结果");
    assert.equal(node.exempt, false, "a new-result root still counts against the five-row budget");
  }
  const capped = allocateVisibleRoots(tree, false);
  assert.equal(capped.roots.length, SESSION_IDLE_LIMIT, "the twenty unread results cannot flood the default list");
  assert.equal(capped.hiddenCount, 22, "15 newer-than-idle unread results plus 7 ordinary idle roots wait behind show more");
  assert.deepEqual(ids(capped.roots), ["unread01", "unread02", "unread03", "unread04", "unread05"]);
  assert.equal(allocateVisibleRoots(tree, true).roots.length, 27);
  assert.equal(allocateVisibleRoots(tree, true).hiddenCount, 0);

  // A single old closed row waiting for permission or carrying error attention is exempt and always visible.
  const withActionable = [
    ...rows,
    makeRow("closedPermission", { status: "closed", requiresAttention: true, attentionReason: "permission", lastActivityAt: at(5000) }),
    makeRow("closedError", { status: "closed", requiresAttention: true, attentionReason: "error", lastActivityAt: at(6000) }),
  ];
  const actionableTree = buildSessionTree(withActionable);
  const visible = allocateVisibleRoots(actionableTree, false);
  assert.deepEqual(ids(visible.roots).slice(0, 2), ["closedPermission", "closedError"], "actionable rows outrank every unread or idle row despite their age");
  assert.equal(sessionStatusLabel(actionableTree.roots[0].row), "需处理");
  assert.equal(sessionStatusLabel(actionableTree.roots[1].row), "出错");
  assert.equal(visible.roots.length, 7, "two exempt rows + five limited rows");
  assert.equal(visible.hiddenCount, 22);
});

test("session-model: active descendants exempt an otherwise idle top-level parent from the cap", () => {
  const parent = makeRow("parent", { lastActivityAt: at(100) });
  const child = makeRow("child", { status: "running", parentAgent: parent.ref, lastActivityAt: at(1) });
  const rows = [parent, child];
  for (let i = 1; i <= 6; i += 1) rows.push(makeRow(`other${i}`, { lastActivityAt: at(i) }));
  const tree = buildSessionTree(rows);
  assert.equal(tree.roots.length, 7, "the running child never becomes a root");
  const parentNode = tree.roots.find((node) => node.row.id === "parent");
  assert.ok(parentNode);
  assert.equal(parentNode.exempt, true, "the idle parent inherits the exemption from its running child");
  assert.deepEqual(ids(parentNode.children), ["child"]);
  const capped = allocateVisibleRoots(tree, false);
  assert.deepEqual(ids(capped.roots), ["other1", "other2", "other3", "other4", "other5", "parent"]);
  assert.equal(capped.hiddenCount, 1, "only the sixth plain idle top-level row is hidden");
  assert.equal(tree.roots.find((node) => node.row.id === "other6").depth, 0);
});

test("session-model: same-host same-workspace children nest with visual depth capped at two", () => {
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
  assert.equal(sessionOriginHostId(b), null, "a nested same-host child carries no cross-host origin");
});

test("session-model: invisible, archived, other-workspace and cross-host parents promote the child", () => {
  // Background parent hidden by default.
  const hiddenParent = makeRow("hiddenParent", { background: true, lastActivityAt: at(1) });
  const hiddenChild = makeRow("hiddenChild", { parentAgent: hiddenParent.ref, lastActivityAt: at(2) });
  // Parent lives in another workspace (and another host's id reuses the same workspace id).
  const otherWsParent = makeRow("otherWsParent", { workspaceId: "w2", lastActivityAt: at(3) });
  const otherWsChild = makeRow("otherWsChild", { parentAgent: otherWsParent.ref, lastActivityAt: at(4) });
  // Archived parent is absent from the snapshot entirely.
  const archivedChild = makeRow("archivedChild", {
    parentAgent: agentRef("h1", "archived-parent"),
    lastActivityAt: at(5),
  });
  // Cross-host parent keeps the child in its own host/workspace and reports origin.
  const remoteParentRef = agentRef("h2", "remote-parent");
  const crossChild = makeRow("crossChild", { parentAgent: remoteParentRef, lastActivityAt: at(6) });
  const rows = [hiddenParent, hiddenChild, otherWsParent, otherWsChild, archivedChild, crossChild];
  const index = buildSessionIndex(rows, { showBackgroundSessions: false, searchTerms: [] });
  const w1 = index.views.get(wsKey("h1", "w1"));
  assert.ok(w1);
  assert.deepEqual(ids(w1.allTree.roots).sort(), ["archivedChild", "crossChild", "hiddenChild", "otherWsChild"].sort());
  for (const root of w1.allTree.roots) assert.equal(root.depth, 0);
  assert.equal(w1.allTree.roots.find((node) => node.row.id === "hiddenChild").children.length, 0);
  assert.equal(sessionOriginHostId(archivedChild), null);
  assert.equal(sessionOriginHostId(hiddenChild), null);
  assert.equal(sessionOriginHostId(otherWsChild), null);
  assert.equal(sessionOriginHostId(crossChild), "h2");
  assert.equal(w1.allTree.roots.find((node) => node.row.id === "crossChild").row.hostId, "h1");
  assert.equal(w1.allTree.roots.find((node) => node.row.id === "crossChild").row.workspace.key, wsKey("h1", "w1"));
  const w2 = index.views.get(wsKey("h1", "w2"));
  assert.deepEqual(ids(w2.allTree.roots), ["otherWsParent"]);
  // Turning background on makes the hidden parent visible again, so the child nests under it.
  const shown = buildSessionIndex(rows, { showBackgroundSessions: true, searchTerms: [] });
  const shownW1 = shown.views.get(wsKey("h1", "w1"));
  const shownParent = shownW1.allTree.roots.find((node) => node.row.id === "hiddenParent");
  assert.ok(shownParent);
  assert.deepEqual(ids(shownParent.children), ["hiddenChild"]);
  assert.ok(!ids(shownW1.allTree.roots).includes("hiddenChild"));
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
  assert.ok(!ids(offW1.allTree.roots).includes("bg"));
  assert.equal(off.views.has(wsKey("h1", "w-bg")), false, "a workspace with only hidden background sessions has no visible tree");
  assert.equal(offW1.titleHit, false);
  const on = buildSessionIndex(rows, { showBackgroundSessions: true, searchTerms: [] });
  const onW1 = on.views.get(wsKey("h1", "w1"));
  assert.equal(onW1.summaryAll.total, 4);
  assert.ok(ids(onW1.allTree.roots).includes("bg"));
  assert.equal(on.views.get(wsKey("h1", "w-bg")).summaryAll.total, 1);

  const hit = buildSessionIndex(rows, { showBackgroundSessions: false, searchTerms: ["登录"] });
  const hitW1 = hit.views.get(wsKey("h1", "w1"));
  assert.equal(hitW1.titleHit, true);
  assert.deepEqual(hitW1.titleMatches.map((row) => row.id), ["normal"]);
  assert.deepEqual(ids(hitW1.matchedTree.roots), ["normal"]);
  assert.equal(hitW1.summaryMatched.total, 1);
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
  const a = makeRow("a", { lastActivityAt: at(1) });
  const b = makeRow("b", { lastActivityAt: at(2) });
  const c = makeRow("c", { workspaceId: "w2", lastActivityAt: at(3) });
  const rows = [a, b, c];
  const options = { showBackgroundSessions: false, searchTerms: [] };
  const first = buildSessionIndex(rows, options);
  const second = buildSessionIndex(rows, options, first.cache);
  assert.equal(second.views.get(wsKey("h1", "w1")), first.views.get(wsKey("h1", "w1")));
  assert.equal(second.views.get(wsKey("h1", "w2")), first.views.get(wsKey("h1", "w2")));
  const nodeB = first.views.get(wsKey("h1", "w1")).allTree.roots.find((node) => node.row.id === "b");

  const a2 = makeRow("a", { status: "running", lastActivityAt: at(0.5) });
  const third = buildSessionIndex([a2, b, c], options, second.cache);
  const w1 = third.views.get(wsKey("h1", "w1"));
  assert.notEqual(w1, first.views.get(wsKey("h1", "w1")), "the changed workspace gets a new view");
  assert.equal(third.views.get(wsKey("h1", "w2")), first.views.get(wsKey("h1", "w2")), "other workspaces keep identity");
  assert.deepEqual(ids(w1.allTree.roots), ["a", "b"]);
  assert.equal(w1.summaryAll.running, 1);
  const nodeBAfter = w1.allTree.roots.find((node) => node.row.id === "b");
  assert.equal(nodeBAfter, nodeB, "an unchanged row node is reused inside the rebuilt workspace");
  assert.equal(w1.allTree.roots.find((node) => node.row.id === "a").row, a2);
  assert.ok(!rows.includes(a2));
});

test("session-model: archive warning names interruption only for live work", () => {
  const running = sessionArchiveWarning(makeRow("run", { status: "running" }));
  assert.ok(running && running.includes("正在运行") && running.includes("会中断"));
  const initializing = sessionArchiveWarning(makeRow("init", { status: "initializing" }));
  assert.ok(initializing && initializing.includes("启动") && initializing.includes("中断"));
  const background = sessionArchiveWarning(makeRow("bgwork", { status: "idle", backgroundWork: { count: 2 } }));
  assert.ok(background && background.includes("后台工作") && background.includes("中断") && background.includes("2"));
  assert.equal(sessionArchiveWarning(makeRow("idle", { status: "idle" })), null);
  assert.equal(sessionArchiveWarning(makeRow("closed", { status: "closed" })), null);
  assert.equal(sessionArchiveWarning(makeRow("error", { status: "error" })), null);
  assert.equal(sessionArchiveWarning(makeRow("attention", { requiresAttention: true, attentionReason: "finished" })), null);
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
    crossHost: 0,
    detached: 0,
    detachedDescendants: 0,
  });
  // A leaf has an explicit zero impact rather than an omitted count.
  assert.deepEqual(computeSessionArchiveImpact(rows, idleGrandchild), {
    children: 0,
    running: 0,
    crossHost: 0,
    detached: 0,
    detachedDescendants: 0,
  });
});

test("session-model: archive impact counts only directly detached children and reports their surviving descendants separately", () => {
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
    crossHost: 2,
    detached: 2,
    detachedDescendants: 2,
  });
  // Detached handoffs have no parent link in snapshots, so they are never counted for any parent.
  assert.deepEqual(computeSessionArchiveImpact(rows, detachedHandoff), {
    children: 0,
    running: 0,
    crossHost: 0,
    detached: 0,
    detachedDescendants: 0,
  });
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
    crossHost: 0,
    detached: 0,
    detachedDescendants: 0,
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
    crossHost: DEPTH + 1,
    detached: 0,
    detachedDescendants: 0,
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
