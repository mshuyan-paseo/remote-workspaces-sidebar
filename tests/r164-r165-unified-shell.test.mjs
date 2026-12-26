/**
 * R164 thin sidebar top slot + R165 unified six-state session state machine.
 * Written before production changes: these cases are the red baseline for the
 * thin-shell extraction and the c-27 unified state contract.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as prefs from "../shared/preferences.ts";
import * as slot from "../shared/sidebar-top-slot.ts";
import {
  PARENT_AGENT_LABEL,
  PARENT_SERVER_LABEL,
  UNIFIED_SESSION_STATE_LABELS,
  UNIFIED_SESSION_STATE_ORDER,
  UNIFIED_SESSION_STATE_PRIORITY,
  aggregateUnifiedSessionState,
  compareUnifiedSessionState,
  deriveUnifiedSessionState,
  isActiveUnifiedSessionState,
  isChildSessionSignals,
  unifiedSessionStatePriority,
} from "../shared/session-state-machine.ts";
import {
  EMPTY_SESSION_SUMMARY,
  buildSessionIndex,
  buildSessionTree,
  decodeSessionSnapshot,
  decorateSessionStates,
  encodeSessionGroup,
  mergeSessionSummaries,
  sessionIsActiveKind,
  sessionIsListed,
  sessionIsUnreadLimited,
  sessionStateBucket,
  sessionStatusLabel,
  summarizeSessions,
} from "../client/session-model.ts";
import { agentStateKey } from "../client/official-agent-state.ts";
import {
  STATUS_GROUP_LABELS,
  STATUS_GROUP_ORDER,
  assembleStatusSections,
  compareIndicatorSeverity,
  effectiveWorkspaceIndicator,
  encodeProjectGroupMeta,
  indicatorColor,
  indicatorVisual,
  resolveWorkspaceStatusDisplay,
  sessionCountColor,
  statusViewGroupIndicator,
  workspaceGroupKeys,
} from "../client/tree-model.ts";
import * as treeModel from "../client/tree-model.ts";

const NOW = Date.parse("2026-12-26T12:00:00.000Z");
const at = (minutesAgo) => new Date(NOW - minutesAgo * 60_000).toISOString();
const refKey = (hostId, id) => JSON.stringify([hostId, id]);
const wsRef = (hostId, id) => ({ kind: "workspace", key: refKey(hostId, id), hostId, id });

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

/**
 * R165 r3 authoritative fixture: all 9 locales × 6 statusBucket default labels
 * shipped by official Paseo 0.22.4 (i18n statusBucket dictionary). Kept local to
 * the test so the red baseline exercises behavior, not a missing named import.
 */
const PASEO_0224_LOCALE_DEFAULTS = Object.freeze({
  en: Object.freeze({ needs_input: "Needs input", failed: "Failed", attention: "Ready to review", running: "Working", waiting: "Waiting", done: "Done" }),
  "zh-CN": Object.freeze({ needs_input: "需要输入", failed: "失败", attention: "待查看", running: "运行中", waiting: "等待中", done: "已完成" }),
  ar: Object.freeze({ needs_input: "تحتاج إدخالاً", failed: "فشل", attention: "جاهزة للمراجعة", running: "قيد العمل", waiting: "في الانتظار", done: "تم" }),
  es: Object.freeze({ needs_input: "Necesita datos", failed: "Con error", attention: "Para revisar", running: "En ejecución", waiting: "En espera", done: "Terminado" }),
  fr: Object.freeze({ needs_input: "Attend une réponse", failed: "Échec", attention: "À relire", running: "En cours", waiting: "En attente", done: "Terminé" }),
  ja: Object.freeze({ needs_input: "入力待ち", failed: "失敗", attention: "レビュー待ち", running: "実行中", waiting: "待機中", done: "完了" }),
  ko: Object.freeze({ needs_input: "입력 필요", failed: "실패", attention: "검토 대기", running: "실행 중", waiting: "대기 중", done: "완료" }),
  "pt-BR": Object.freeze({ needs_input: "Precisa de resposta", failed: "Com falha", attention: "Para revisar", running: "Em execução", waiting: "Aguardando", done: "Concluído" }),
  ru: Object.freeze({ needs_input: "Ожидает ввода", failed: "Ошибка", attention: "На проверку", running: "В работе", waiting: "Ожидание", done: "Готово" }),
});

/* ---------------------------------------------------------------------------------------------
 * R164 — zero-import global top-slot contract (same Symbol.for registry as CHO v0.12.0)
 * ------------------------------------------------------------------------------------------- */

test("R164 slot: zero-import contract exposes the Symbol.for global registry and 0/1/many ordering", () => {
  assert.equal(typeof slot.getSidebarTopSlotRegistry, "function");
  assert.equal(typeof slot.getSidebarTopSlot, "function");
  assert.equal(typeof slot.registerSidebarTopSlot, "function");
  assert.equal(typeof slot.subscribeSidebarTopSlot, "function");
  assert.equal(typeof slot.getSidebarTopSlotSnapshot, "function");
  assert.equal(slot.SIDEBAR_TOP_SLOT_KEY, Symbol.for("paseo.plugin.sidebarTopSlot.v1"));
  const root = {};
  const first = slot.getSidebarTopSlotRegistry(root);
  assert.equal(slot.getSidebarTopSlotRegistry(root), first, "same root returns the identical registry");
  assert.equal(slot.getSidebarTopSlot(root), first);
  assert.equal(root[Symbol.for("paseo.plugin.sidebarTopSlot.v1")], first);
  assert.deepEqual(first.getSnapshot(), []);
  assert.equal(Object.isFrozen(first.getSnapshot()), true);
  const empty = first.getSnapshot();

  const A = () => null;
  const B = () => null;
  const C = () => null;
  let notifications = 0;
  const unsubscribe = first.subscribe(() => { notifications += 1; });
  const offB = first.register({ id: "b", order: 20, Component: B });
  assert.equal(notifications, 1);
  assert.deepEqual(first.getSnapshot().map((item) => item.id), ["b"]);
  const single = first.getSnapshot();
  assert.notEqual(single, empty);
  assert.equal(Object.isFrozen(single), true);
  assert.equal(first.getSnapshot(), single, "unchanged snapshot keeps reference identity");
  const offA = first.register({ id: "a", order: 5, Component: A });
  const offC = first.register({ id: "c", Component: C });
  assert.deepEqual(first.getSnapshot().map((item) => item.id), ["c", "a", "b"], "finite numeric order ascending; missing order = 0; ties keep registration sequence");
  assert.equal(notifications, 3);
  const offB2 = first.register({ id: "b", order: 20, Component: B });
  offB();
  assert.deepEqual(first.getSnapshot().map((item) => item.id), ["c", "a", "b"], "superseded cleanup token cannot remove the newer active registration");
  offB2();
  assert.deepEqual(first.getSnapshot().map((item) => item.id), ["c", "a"]);
  offA();
  offC();
  unsubscribe();
  assert.deepEqual(first.getSnapshot(), []);
});

test("R164 slot: a throwing observer never blocks other subscribers and global default is idempotent", () => {
  const registry = slot.getSidebarTopSlotRegistry({});
  const calls = [];
  registry.subscribe(() => calls.push("first"));
  registry.subscribe(() => { calls.push("broken"); throw new Error("observer failed"); });
  registry.subscribe(() => calls.push("last"));
  const off = registry.register({ id: "x", Component: () => null });
  assert.deepEqual(calls, ["first", "broken", "last"]);
  off();
  assert.deepEqual(calls, ["first", "broken", "last", "first", "broken", "last"]);
  assert.equal(slot.getSidebarTopSlotRegistry(), slot.getSidebarTopSlotRegistry());
  assert.equal(slot.getSidebarTopSlotRegistry(), globalThis[Symbol.for("paseo.plugin.sidebarTopSlot.v1")]);
});

/* ---------------------------------------------------------------------------------------------
 * R164 — obsolete RWS resource-bar settings are gone; historical JSON still parses safely
 * ------------------------------------------------------------------------------------------- */

test("R164 preferences: obsolete mobileResourceBarStyle is removed but historical JSON is safely ignored", () => {
  assert.equal("MOBILE_RESOURCE_BAR_STYLE_OPTIONS" in prefs, false, "RWS must not export its retired resource-bar style options");
  assert.equal("mobileResourceBarStyle" in prefs.defaultHostTreePreferences(), false);
  const legacy = {
    viewMode: "status",
    sort: "name",
    direction: "asc",
    runningFirst: false,
    showBackgroundWorkspaces: true,
    showBackgroundSessions: true,
    showSearchBar: true,
    mobileResourceBarStyle: "rings",
    expandedWorkspaceSessions: ["w1"],
    collapsedHosts: ["h1"],
    collapsedProjects: ["p1"],
    collapsedGroups: ["status:running"],
    textSize: "large",
  };
  const defaults = prefs.defaultHostTreePreferences();
  assert.equal(defaults.showSearchBar, false, "R153 hidden-by-default search preference remains intact");
  const enabledSearch = prefs.applyPreferenceChange(defaults, { type: "showSearchBar", value: true });
  assert.equal(enabledSearch.showSearchBar, true);
  assert.equal(prefs.hostTreePreferencesSchema.parse(enabledSearch).showSearchBar, true);
  assert.equal(prefs.applyPreferenceChange(enabledSearch, { type: "showSearchBar", value: false }).showSearchBar, false);
  const parsed = prefs.hostTreePreferencesSchema.parse(legacy);
  assert.equal("mobileResourceBarStyle" in parsed, false, "retired field is stripped from the parsed document");
  assert.equal(parsed.viewMode, "status");
  assert.equal(parsed.showSearchBar, true);
  assert.equal(parsed.textSize, "large");
  assert.deepEqual(parsed.expandedWorkspaceSessions, ["w1"]);
  for (const stale of ["bars", "rings", "bogus", null, 42, { nested: true }]) {
    const next = prefs.hostTreePreferencesSchema.parse({ ...legacy, mobileResourceBarStyle: stale });
    assert.equal("mobileResourceBarStyle" in next, false);
    assert.equal(next.textSize, "large");
  }
  const changed = prefs.applyPreferenceChange(parsed, { type: "showSearchBar", value: false });
  assert.equal(changed.showSearchBar, false);
  assert.equal("mobileResourceBarStyle" in changed, false);
});

/* ---------------------------------------------------------------------------------------------
 * R165 — unified six-state contract, lifecycle, child isolation and summaries
 * ------------------------------------------------------------------------------------------- */

function makeColorRow(id, stateBucket, extra = {}) {
  const hostId = extra.hostId ?? "h1";
  return {
    ref: { kind: "agent", key: refKey(hostId, id), hostId, id },
    hostId,
    workspace: wsRef(hostId, extra.workspaceId ?? "w1"),
    parentAgent: null,
    openAgentTab: false,
    id,
    workspaceId: extra.workspaceId ?? "w1",
    status: "idle",
    backgroundWork: { count: 0 },
    background: false,
    title: id,
    lastActivityAt: at(10),
    requiresAttention: false,
    attentionReason: null,
    stateBucket,
    ...extra,
  };
}

function completeAgent(id, extra = {}) {
  return {
    id,
    status: "idle",
    updatedAt: at(2),
    createdAt: at(30),
    waitingOn: null,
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

function lightAgent(id, extra = {}) {
  const hostId = extra.hostId ?? "h1";
  return {
    ref: { kind: "agent", key: refKey(hostId, id), hostId, id },
    hostId,
    workspace: wsRef(hostId, extra.workspaceId ?? "w1"),
    parentAgent: null,
    id,
    workspaceId: extra.workspaceId ?? "w1",
    provider: "mock",
    status: "idle",
    backgroundWork: { count: 0 },
    background: false,
    createdAt: at(30),
    updatedAt: at(2),
    lastActivityAt: at(2),
    title: id,
    cwd: "/mock",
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

function lightRow(light) {
  const row = decodeSessionSnapshot(encodeSessionGroup(light).title);
  assert.ok(row, "light snapshot encodes/decodes");
  return row;
}

function decorateLight(light, extras = {}) {
  const row = lightRow(light);
  const full = extras.complete ? new Map([[agentStateKey(light.hostId, light.id), extras.complete]]) : null;
  const [decorated] = decorateSessionStates([row], full, extras.live ?? null, NOW);
  return decorated;
}

const REVIEW_UNREAD = { source: "qa-v1", items: [{ unreadAssistant: true, awaitingExpiresAt: null }] };
const REVIEW_PENDING = { source: "qa-v1", items: [{ unreadAssistant: false, awaitingExpiresAt: NOW + 60_000 }] };

test("R165 shared state machine: exact six states, labels, priority and legacy-free ordering", () => {
  assert.deepEqual([...UNIFIED_SESSION_STATE_ORDER], ["needs_confirm", "error", "running", "waiting", "needs_review", "done"]);
  assert.deepEqual(UNIFIED_SESSION_STATE_LABELS, {
    needs_confirm: "待确认",
    error: "出错",
    running: "运行中",
    waiting: "等待中",
    needs_review: "待查看",
    done: "已完成",
  });
  assert.deepEqual(UNIFIED_SESSION_STATE_ORDER.map((state) => UNIFIED_SESSION_STATE_PRIORITY[state]), [6, 5, 4, 3, 2, 1]);
  for (const state of UNIFIED_SESSION_STATE_ORDER) {
    assert.equal(unifiedSessionStatePriority(state), UNIFIED_SESSION_STATE_PRIORITY[state]);
    assert.equal(isActiveUnifiedSessionState(state), state !== "done");
  }
  assert.deepEqual([...UNIFIED_SESSION_STATE_ORDER].reverse().sort(compareUnifiedSessionState), [...UNIFIED_SESSION_STATE_ORDER]);
  assert.equal(compareUnifiedSessionState("needs_confirm", "error") < 0, true);
  assert.equal(compareUnifiedSessionState("done", "needs_review") > 0, true);
  assert.equal(aggregateUnifiedSessionState([]), "done");
  assert.equal(aggregateUnifiedSessionState(["done", "needs_review", "waiting", "error"]), "error");
  assert.equal(aggregateUnifiedSessionState(["done", "done"]), "done");
  assert.equal(deriveUnifiedSessionState({ officialBucket: "attention", isChild: true, hasPendingWorkbenchConfirmation: true }), "done");
  assert.equal(deriveUnifiedSessionState({ officialBucket: "attention", isChild: false, hasPendingWorkbenchConfirmation: false }), "needs_review");
  assert.throws(() => deriveUnifiedSessionState({ officialBucket: "BOGUS", isChild: false, hasPendingWorkbenchConfirmation: true }), RangeError);
  assert.throws(() => unifiedSessionStatePriority("toString"), RangeError);
  assert.equal(isChildSessionSignals({ labels: { [PARENT_AGENT_LABEL]: "" } }), true);
  assert.equal(isChildSessionSignals({ labels: Object.create({ [PARENT_SERVER_LABEL]: "inherited" }) }), false);
  assert.equal(isChildSessionSignals({ background: true }), true);
  assert.equal(isChildSessionSignals({ background: "true" }), false);
  assert.equal(isChildSessionSignals({ parentAgentId: "   " }), false);
});

test("R165 main lifecycle: running → finished unread needs_review → read done; labels are unified", () => {
  const running = decorateLight(lightAgent("main-run", { status: "running" }));
  assert.equal(sessionStateBucket(running), "running");
  assert.equal(sessionStatusLabel(running), "运行中");
  assert.equal(sessionIsListed(running), true);
  assert.equal(sessionIsUnreadLimited(running), false);

  const unreadComplete = completeAgent("main-run", { status: "idle", requiresAttention: true, attentionReason: "finished", updatedAt: at(1) });
  const unreadLight = lightAgent("main-run", { status: "idle", requiresAttention: true, attentionReason: "finished", updatedAt: at(1) });
  const unread = decorateLight(unreadLight, { complete: unreadComplete });
  assert.equal(sessionStateBucket(unread), "needs_review");
  assert.equal(sessionStatusLabel(unread), "待查看");
  assert.equal(sessionIsListed(unread), true);
  assert.equal(sessionIsUnreadLimited(unread), true, "only main finished-unread consumes the green review budget");
  assert.equal(sessionIsActiveKind("needs_review"), true);
  assert.equal(isActiveUnifiedSessionState("needs_review"), true);
  const unreadSummary = summarizeSessions([unread]);
  assert.deepEqual({ ...unreadSummary }, { total: 1, running: 0, active: 1, leadKind: "needs_review", idle: 0, state: "needs_review" });

  const readComplete = completeAgent("main-run", { status: "idle", updatedAt: at(0) });
  const readLight = lightAgent("main-run", { status: "idle", updatedAt: at(0) });
  const read = decorateLight(readLight, { complete: readComplete });
  assert.equal(sessionStateBucket(read), "done");
  assert.equal(sessionStatusLabel(read), "已完成");
  assert.equal(sessionIsListed(read), false);
  assert.equal(sessionIsUnreadLimited(read), false);
  assert.deepEqual({ ...summarizeSessions([read]) }, { total: 1, running: 0, active: 0, leadKind: null, idle: 1, state: "done" });
  assert.equal(EMPTY_SESSION_SUMMARY.state, "done");

  // failed unread → error; read error falls back to done (official rule).
  const failed = decorateLight(lightAgent("main-fail", { status: "error", requiresAttention: true, attentionReason: "error" }), {
    complete: completeAgent("main-fail", { status: "error", requiresAttention: true, attentionReason: "error" }),
  });
  assert.equal(sessionStateBucket(failed), "error");
  assert.equal(sessionStatusLabel(failed), "出错");
  const failedRead = decorateLight(lightAgent("main-fail", { status: "error", requiresAttention: false, attentionReason: null }), {
    complete: completeAgent("main-fail", { status: "error", requiresAttention: false, attentionReason: null }),
  });
  assert.equal(sessionStateBucket(failedRead), "done");
  assert.equal(sessionStatusLabel(failedRead), "已完成");

  // waiting on background work → waiting cyan, not running.
  const waiting = decorateLight(lightAgent("main-wait", { status: "idle", backgroundWork: { count: 2 } }));
  assert.equal(sessionStateBucket(waiting), "waiting");
  assert.equal(sessionStatusLabel(waiting), "等待中");
  assert.equal(summarizeSessions([waiting]).running, 0);
  assert.equal(summarizeSessions([waiting]).active, 1);
});

test("R165 main QA pending: any actionable workbench review → needs_confirm; clearing falls back to underlying", () => {
  for (const [label, completeExtra, lightExtra] of [
    ["idle", { status: "idle" }, { status: "idle" }],
    ["running", { status: "running" }, { status: "running" }],
    ["waiting-light", {}, { status: "idle", backgroundWork: { count: 1 } }],
    ["failed", { status: "error", requiresAttention: true, attentionReason: "error" }, { status: "error", requiresAttention: true, attentionReason: "error" }],
    ["attention", { status: "idle", requiresAttention: true, attentionReason: "finished" }, { status: "idle", requiresAttention: true, attentionReason: "finished" }],
  ]) {
    for (const review of [REVIEW_UNREAD, REVIEW_PENDING]) {
      const row = lightRow(lightAgent(`qa-${label}`, lightExtra));
      const decorated = decorateSessionStates([{ ...row, workbenchReview: review }], null, null, NOW)[0];
      assert.equal(sessionStateBucket(decorated), "needs_confirm", `main ${label} with actionable QA must be orange needs_confirm`);
      assert.equal(sessionStatusLabel(decorated), "待确认");
      void completeExtra;
    }
  }
  // Clearing the QA summary restores the exact underlying official state.
  const base = lightRow(lightAgent("qa-clear", { status: "running" }));
  assert.equal(sessionStateBucket(decorateSessionStates([{ ...base, workbenchReview: REVIEW_UNREAD }], null, null, NOW)[0]), "needs_confirm");
  assert.equal(sessionStateBucket(decorateSessionStates([base], null, null, NOW)[0]), "running");
  const attention = lightRow(lightAgent("qa-clear", { status: "idle", requiresAttention: true, attentionReason: "finished" }));
  assert.equal(sessionStateBucket(decorateSessionStates([{ ...attention, workbenchReview: REVIEW_PENDING }], null, null, NOW)[0]), "needs_confirm");
  assert.equal(sessionStateBucket(decorateSessionStates([attention], null, null, NOW)[0]), "needs_review");
  // Expired awaiting card with no unread assistant is no longer actionable → falls back.
  const expired = { source: "qa-v1", items: [{ unreadAssistant: false, awaitingExpiresAt: NOW - 1 }] };
  assert.equal(sessionStateBucket(decorateSessionStates([{ ...base, workbenchReview: expired }], null, null, NOW)[0]), "running");
});

test("R165 child axiom: finished child/background always done; QA ignored; only real permission is needs_confirm", () => {
  const childComplete = completeAgent("child", { status: "idle", requiresAttention: true, attentionReason: "finished" });
  const childLight = lightAgent("child", { status: "idle", requiresAttention: true, attentionReason: "finished", parentAgentId: "parent-1" });
  const child = decorateLight(childLight, { complete: childComplete });
  assert.equal(sessionStateBucket(child), "done", "finished child never becomes needs_review");
  assert.equal(sessionStatusLabel(child), "已完成");
  assert.equal(sessionIsUnreadLimited(child), false);

  // Child carrying stale QA content: still done / still running; never needs_confirm.
  const rawChild = lightRow(childLight);
  assert.equal(sessionStateBucket(decorateSessionStates([{ ...rawChild, workbenchReview: REVIEW_UNREAD }], null, null, NOW)[0]), "done");
  const rawChildRunning = lightRow(lightAgent("child-run", { status: "running", parentAgentId: "parent-1" }));
  const childRunning = decorateSessionStates([{ ...rawChildRunning, workbenchReview: REVIEW_PENDING }], null, null, NOW)[0];
  assert.equal(sessionStateBucket(childRunning), "running");

  // Background subtask is child-like for state even though it can be listed when opted in.
  const bg = decorateLight(lightAgent("bg", { status: "idle", background: true, requiresAttention: true, attentionReason: "finished" }));
  assert.equal(sessionStateBucket(bg), "done");
  const rawBg = lightRow(lightAgent("bg2", { status: "running", background: true }));
  const bgRunning = decorateSessionStates([{ ...rawBg, workbenchReview: REVIEW_UNREAD }], null, null, NOW)[0];
  assert.equal(sessionStateBucket(bgRunning), "running", "background QA signal is inert; only official needs_input can confirm");
  const rawBgAttention = lightRow(lightAgent("bg3", { status: "idle", background: true, requiresAttention: true, attentionReason: "finished" }));
  assert.equal(sessionStateBucket(decorateSessionStates([{ ...rawBgAttention, workbenchReview: REVIEW_PENDING }], null, null, NOW)[0]), "done");

  // Real permission approval on a child → needs_confirm (official needs_input).
  const childPermitComplete = completeAgent("child-piece", { status: "running", pendingPermissions: [{}], background: true, parentAgentId: "parent-1" });
  const childPermitLight = lightAgent("child-piece", { status: "running", background: true, parentAgentId: "parent-1" });
  const permit = decorateLight(childPermitLight, { complete: childPermitComplete });
  assert.equal(sessionStateBucket(permit), "needs_confirm");
  assert.equal(sessionStatusLabel(permit), "待确认");
  // Main real permission is also needs_confirm.
  const mainPermit = decorateLight(lightAgent("main-permit", { status: "running" }), { complete: completeAgent("main-permit", { status: "running", pendingPermissions: [{}] }) });
  assert.equal(sessionStateBucket(mainPermit), "needs_confirm");

  // A finished child contributes only done to any aggregate; it can never tint a workspace orange/green.
  assert.equal(aggregateUnifiedSessionState([sessionStateBucket(child), sessionStateBucket(bg)]), "done");
  const parentReview = decorateLight(lightAgent("parent", { status: "idle", requiresAttention: true, attentionReason: "finished", updatedAt: at(1) }), {
    complete: completeAgent("parent", { status: "idle", requiresAttention: true, attentionReason: "finished", updatedAt: at(1) }),
  });
  assert.equal(sessionStateBucket(parentReview), "needs_review");
  const summary = summarizeSessions([parentReview, child]);
  assert.equal(summary.state, "needs_review");
  assert.equal(summary.leadKind, "needs_review");
  assert.equal(summarizeSessions([child, bg]).state, "done");
  assert.equal(summarizeSessions([child, bg]).leadKind, null);
});

test("R165 all six states: labels, sorting, counts and aggregate/merge laws", () => {
  const rows = [
    makeColorRow("d", "done"),
    makeColorRow("w", "waiting"),
    makeColorRow("r", "running"),
    makeColorRow("n", "needs_review"),
    makeColorRow("e", "error"),
    makeColorRow("c", "needs_confirm"),
  ];
  for (const row of rows) {
    assert.equal(sessionStatusLabel(row), UNIFIED_SESSION_STATE_LABELS[row.stateBucket]);
    assert.equal(sessionIsListed(row), row.stateBucket !== "done");
    assert.equal(sessionIsUnreadLimited(row), row.stateBucket === "needs_review");
    assert.equal(sessionIsActiveKind(row.stateBucket), row.stateBucket !== "done");
  }
  const tree = buildSessionTree(rows);
  assert.deepEqual(tree.roots.map((node) => node.row.id), ["c", "e", "r", "w", "n", "d"], "row sort follows c-27 priority, not old official order");
  const summary = summarizeSessions(rows);
  assert.deepEqual({ ...summary }, { total: 6, running: 1, active: 5, leadKind: "needs_confirm", idle: 1, state: "needs_confirm" });
  assert.equal(summary.running, 1);
  assert.equal(summary.idle, 1);

  const singles = rows.map((row) => summarizeSessions([row]));
  for (const single of singles) {
    assert.equal(single.total, 1);
    assert.equal(single.active + single.idle, 1);
    assert.equal(mergeSessionSummaries([single, single]).total, 2);
    assert.equal(mergeSessionSummaries([single, single]).state, single.state);
    assert.equal(mergeSessionSummaries([single]).state, single.state);
    assert.equal(mergeSessionSummaries([]).state, "done");
  }
  let merged = EMPTY_SESSION_SUMMARY;
  for (const single of singles) merged = mergeSessionSummaries([merged, single]);
  assert.deepEqual({ ...merged }, { total: 6, running: 1, active: 5, leadKind: "needs_confirm", idle: 1, state: "needs_confirm" });
  // Commutative & associative merge for every ordering pair.
  for (const left of singles) for (const right of singles) {
    assert.equal(mergeSessionSummaries([left, right]).state, mergeSessionSummaries([right, left]).state);
    assert.equal(mergeSessionSummaries([left, right]).active, left.active + right.active);
  }
});

test("R165 tree-model: unified labels/colors/glyphs, green needs_review no longer folded into orange", () => {
  assert.deepEqual([...STATUS_GROUP_ORDER], [...UNIFIED_SESSION_STATE_ORDER]);
  assert.deepEqual({ ...STATUS_GROUP_LABELS }, { ...UNIFIED_SESSION_STATE_LABELS });
  for (const state of UNIFIED_SESSION_STATE_ORDER) {
    const visual = indicatorVisual(state, COLORS);
    assert.equal(visual.indicator, state);
    assert.equal(visual.label, UNIFIED_SESSION_STATE_LABELS[state]);
    assert.equal(visual.isActive, state !== "done");
    assert.equal(visual.color, indicatorColor(state, COLORS));
  }
  assert.equal(indicatorColor("needs_confirm", COLORS), COLORS.statusWarning);
  assert.equal(indicatorColor("error", COLORS), COLORS.statusDanger);
  assert.equal(indicatorColor("needs_review", COLORS), COLORS.statusSuccess);
  assert.equal(indicatorColor("done", COLORS), COLORS.foregroundMuted);
  assert.equal(indicatorVisual("needs_confirm", COLORS).glyphKind, "warning");
  assert.equal(indicatorVisual("error", COLORS).glyphKind, "error");
  assert.equal(indicatorVisual("running", COLORS).glyphKind, "spinner");
  assert.equal(indicatorVisual("waiting", COLORS).glyphKind, "waiting");
  assert.equal(indicatorVisual("needs_review", COLORS).glyphKind, "attention");
  assert.equal(indicatorVisual("done", COLORS).glyphKind, "done");
  // Legacy native names normalize at the boundary, never leak into visuals/labels.
  assert.equal(indicatorVisual("needs_input", COLORS).indicator, "needs_confirm");
  assert.equal(indicatorVisual("failed", COLORS).indicator, "error");
  assert.equal(indicatorVisual("attention", COLORS).indicator, "needs_review");
  assert.equal(indicatorVisual("attention", COLORS).color, COLORS.statusSuccess);
  assert.equal(statusViewGroupIndicator("attention"), "needs_review");
  assert.equal(statusViewGroupIndicator("needs_input"), "needs_confirm");
  assert.equal(statusViewGroupIndicator("failed"), "error");
  assert.equal(compareIndicatorSeverity("needs_confirm", "needs_review") < 0, true);
  assert.equal(compareIndicatorSeverity("error", "running") < 0, true);
  assert.equal(sessionCountColor("needs_review", COLORS), COLORS.statusSuccess);
  assert.equal(sessionCountColor("needs_confirm", COLORS), COLORS.statusWarning);
  assert.equal(sessionCountColor("error", COLORS), COLORS.statusDanger);
  assert.equal(sessionCountColor(null, COLORS), COLORS.foregroundMuted);
  assert.equal(resolveWorkspaceStatusDisplay({ indicator: "needs_review", indicatorLabel: "有新结果" }).badgeLabel, null, "legacy native attention default is not a custom label for unified needs_review");
  assert.equal(resolveWorkspaceStatusDisplay({ indicator: "needs_review", indicatorLabel: null }).badgeLabel, null);
  assert.equal(resolveWorkspaceStatusDisplay({ indicator: "done" }).metaStatusLabel, null);
});

test("R165 r2 D1: resolveWorkspaceStatusDisplay suppresses every legacy host-native and unified default label; only genuine custom labels survive", () => {
  const suppressedOnActive = [
    ["legacy native needs_input", "needs_input", "待查看", "待确认"],
    ["legacy native failed", "failed", "失败", "出错"],
    ["legacy native running", "running", "运行中", "运行中"],
    ["legacy native waiting", "waiting", "等待中", "等待中"],
    ["legacy native attention", "attention", "有新结果", "待查看"],
    ["unified needs_confirm", "needs_confirm", "待确认", "待确认"],
    ["unified error", "error", "出错", "出错"],
    ["unified running", "running", "运行中", "运行中"],
    ["unified waiting", "waiting", "等待中", "等待中"],
    ["unified needs_review", "needs_review", "待查看", "待查看"],
    // Whitespace around a host default is still the default, not a custom label.
    ["padded legacy default", "needs_input", "  待查看  ", "待确认"],
    ["padded unified default", "needs_review", "  待查看  ", "待查看"],
  ];
  for (const [name, indicator, hostLabel, unifiedLabel] of suppressedOnActive) {
    assert.deepEqual(
      resolveWorkspaceStatusDisplay({ indicator, indicatorLabel: hostLabel }),
      { badgeLabel: null, metaStatusLabel: null },
      `${name}: default ${JSON.stringify(hostLabel)} must never become a custom badge`,
    );
    const visual = indicatorVisual(indicator, COLORS);
    assert.equal(visual.label, unifiedLabel, `${name}: visual fallback is the unified label`);
  }
  for (const [indicator, hostLabel, unifiedLabel] of [
    ["done", "已完成", "已完成"],
    ["done", "空闲", "已完成"],
    ["needs_review", "已完成", "待查看"],
    ["needs_input", "失败", "待确认"],
  ]) {
    assert.deepEqual(
      resolveWorkspaceStatusDisplay({ indicator, indicatorLabel: hostLabel }),
      { badgeLabel: null, metaStatusLabel: null },
      `default-name suppression is by label set: ${indicator} + ${hostLabel}`,
    );
    assert.equal(indicatorVisual(indicator, COLORS).label, unifiedLabel);
  }
  // Corresponding English host default names (if a host localizes them) are also suppressed.
  for (const [indicator, hostLabel] of [
    ["needs_input", "Needs input"],
    ["failed", "Failed"],
    ["running", "Running"],
    ["waiting", "Waiting"],
    ["attention", "Needs attention"],
    ["attention", "New results"],
    ["done", "Done"],
    ["done", "Completed"],
    ["done", "Idle"],
    ["needs_confirm", "Needs confirmation"],
    ["error", "Error"],
    ["needs_review", "Needs review"],
    ["running", "  RUNNING  "],
  ]) {
    assert.deepEqual(
      resolveWorkspaceStatusDisplay({ indicator, indicatorLabel: hostLabel }),
      { badgeLabel: null, metaStatusLabel: null },
      `English default ${hostLabel} is not custom`,
    );
  }
  // Genuine custom labels (different from every default) keep their existing semantics.
  for (const [indicator, custom, expected] of [
    ["needs_confirm", "待审批命令", { badgeLabel: "待审批命令", metaStatusLabel: null }],
    ["needs_input", "待审批命令", { badgeLabel: "待审批命令", metaStatusLabel: null }],
    ["failed", "构建失败待重试", { badgeLabel: "构建失败待重试", metaStatusLabel: null }],
    ["attention", "等待人工验收", { badgeLabel: "等待人工验收", metaStatusLabel: null }],
    ["running", "正在执行构建", { badgeLabel: "正在执行构建", metaStatusLabel: null }],
    ["done", "已停止", { badgeLabel: null, metaStatusLabel: "已停止" }],
  ]) {
    assert.deepEqual(resolveWorkspaceStatusDisplay({ indicator, indicatorLabel: custom }), expected, `true custom ${custom} on ${indicator}`);
  }
  assert.deepEqual(resolveWorkspaceStatusDisplay({ indicator: "needs_review", indicatorLabel: null }), { badgeLabel: null, metaStatusLabel: null });
  assert.deepEqual(resolveWorkspaceStatusDisplay({ indicator: "needs_review", indicatorLabel: "   " }), { badgeLabel: null, metaStatusLabel: null });
});

test("R165 r3 authoritative Paseo 0.22.4 statusBucket table covers all 9 locales x 6 buckets and genuine custom badges survive", () => {
  assert.deepEqual(
    treeModel.PASEO_0224_DEFAULT_STATUS_BUCKET_LABELS,
    PASEO_0224_LOCALE_DEFAULTS,
    "client/tree-model.ts must expose the single authoritative 9-locale x 6-bucket Paseo 0.22.4 default label table",
  );
  const locales = Object.keys(PASEO_0224_LOCALE_DEFAULTS);
  assert.deepEqual(locales, ["en", "zh-CN", "ar", "es", "fr", "ja", "ko", "pt-BR", "ru"]);
  let mappingCount = 0;
  for (const labels of Object.values(PASEO_0224_LOCALE_DEFAULTS)) {
    assert.deepEqual(Object.keys(labels), ["needs_input", "failed", "attention", "running", "waiting", "done"]);
    mappingCount += Object.keys(labels).length;
  }
  assert.equal(mappingCount, 54, "9 official locales x 6 status buckets");

  // Genuine custom labels share words/prefixes with defaults but are not exact default names.
  for (const [indicator, custom, expected] of [
    ["needs_input", "待审批命令", { badgeLabel: "待审批命令", metaStatusLabel: null }],
    ["needs_confirm", "待审批命令", { badgeLabel: "待审批命令", metaStatusLabel: null }],
    ["failed", "构建失败待重试", { badgeLabel: "构建失败待重试", metaStatusLabel: null }],
    ["attention", "有新结果待复核", { badgeLabel: "有新结果待复核", metaStatusLabel: null }],
    ["needs_review", "有新结果待复核", { badgeLabel: "有新结果待复核", metaStatusLabel: null }],
    ["running", "Working on release", { badgeLabel: "Working on release", metaStatusLabel: null }],
    ["done", "已停止", { badgeLabel: null, metaStatusLabel: "已停止" }],
  ]) {
    assert.deepEqual(
      resolveWorkspaceStatusDisplay({ indicator, indicatorLabel: custom }),
      expected,
      `true custom label ${JSON.stringify(custom)} must survive on ${indicator}`,
    );
  }
});

for (const [locale, bucketLabels] of Object.entries(PASEO_0224_LOCALE_DEFAULTS)) {
  test(`R165 r3 official Paseo 0.22.4 locale ${locale}: all 6 default statusBucket labels are suppressed on unified visual states`, () => {
    for (const [nativeIndicator, defaultLabel] of Object.entries(bucketLabels)) {
      const visual = indicatorVisual(nativeIndicator, COLORS);
      assert.equal(visual.label, UNIFIED_SESSION_STATE_LABELS[visual.indicator], `${locale}/${nativeIndicator}: visual falls back to the unified label`);
      // Exact official default, NBSP-padded default, and case-folded/whitespace-wrapped default.
      for (const hostLabel of [defaultLabel, `\u00a0\u00a0${defaultLabel}\u00a0`, `\u00a0 ${defaultLabel.toUpperCase()} \t`]) {
        assert.deepEqual(
          resolveWorkspaceStatusDisplay({ indicator: nativeIndicator, indicatorLabel: hostLabel }),
          { badgeLabel: null, metaStatusLabel: null },
          `${locale}/${nativeIndicator}: official default ${JSON.stringify(hostLabel)} is host text, never a custom badge`,
        );
      }
    }
  });
}

test("R165 workspace aggregation: effective indicator is aggregate of displayed sessions; children never tint", () => {
  const rows = {
    confirm: makeColorRow("c", "needs_confirm"),
    error: makeColorRow("e", "error"),
    running: makeColorRow("r", "running"),
    waiting: makeColorRow("w", "waiting"),
    review: makeColorRow("n", "needs_review"),
    done: makeColorRow("d", "done"),
  };
  for (const state of UNIFIED_SESSION_STATE_ORDER) {
    const row = Object.values(rows).find((candidate) => candidate.stateBucket === state);
    const summary = summarizeSessions([row]);
    assert.equal(summary.state, state);
    assert.equal(effectiveWorkspaceIndicator("done", summary), state, `session aggregate ${state} overrides native done`);
    assert.equal(effectiveWorkspaceIndicator("needs_input", summary), state);
  }
  assert.equal(effectiveWorkspaceIndicator("attention", summarizeSessions([rows.review])), "needs_review");
  assert.equal(effectiveWorkspaceIndicator("attention", summarizeSessions([rows.done])), "done");
  assert.equal(effectiveWorkspaceIndicator("needs_input", summarizeSessions([rows.done, rows.done])), "done", "finished children/done sessions never tint orange");
  assert.equal(effectiveWorkspaceIndicator("failed", null), "error", "native-only fallback normalizes through shared state machine");
  assert.equal(effectiveWorkspaceIndicator("attention", null), "needs_review");
  assert.equal(effectiveWorkspaceIndicator("needs_input", null), "needs_confirm");
  assert.equal(effectiveWorkspaceIndicator("running", null), "running");

  const makeWs = (id, indicator) => ({
    ref: wsRef("h1", id),
    hostId: "h1",
    project: null,
    pinnedAt: null,
    labels: [],
    background: false,
    branch: null,
    createdAt: at(30),
    lastPromptAt: null,
    parentAgent: null,
    parentWorkspace: null,
    indicator,
    indicatorLabel: null,
    id,
    projectId: null,
    projectDisplayName: null,
    projectRootPath: null,
    directory: `/work/${id}`,
    projectKind: null,
    kind: "worktree",
    name: id,
    title: id,
    status: "idle",
    statusEnteredAt: null,
    archivingAt: null,
    diffStat: null,
    metadata: {},
  });
  const expected = {
    needs_input: "needs_confirm",
    failed: "error",
    running: "running",
    waiting: "waiting",
    attention: "needs_review",
    done: "done",
  };
  for (const [native, unified] of Object.entries(expected)) {
    const ws = makeWs(`native-${native}`, native);
    assert.deepEqual(workspaceGroupKeys(ws).map((entry) => entry.key), [
      `project:__projectless__:h1`,
      `status:${unified}`,
      ...(native === "done" ? [] : [`active-project:__projectless__:h1:${unified}`]),
    ]);
    const encoded = encodeProjectGroupMeta(ws);
    assert.equal(JSON.parse(encoded).indicator, unified);
  }
  const wsReview = makeWs("w-review", "attention");
  assert.deepEqual(workspaceGroupKeys(wsReview, () => "needs_review").map((entry) => entry.key), [
    "project:__projectless__:h1",
    "status:needs_review",
    "active-project:__projectless__:h1:needs_review",
  ]);
  const sections = assembleStatusSections({
    statusGroups: UNIFIED_SESSION_STATE_ORDER.map((state) => ({ key: `status:${state}`.replace(/^status:/, ""), title: state, items: [wsRef("h1", `w-${state}`)] })),
    workspaceSessionSummaries: new Map(UNIFIED_SESSION_STATE_ORDER.map((state) => [wsRef("h1", `w-${state}`).key, summarizeSessions([Object.values(rows).find((row) => row.stateBucket === state)])])),
  });
  assert.deepEqual(sections.map((section) => section.indicator), [...UNIFIED_SESSION_STATE_ORDER]);
  assert.deepEqual(sections.map((section) => section.label), ["待确认", "出错", "运行中", "等待中", "待查看", "已完成"]);
  assert.equal(sections[0].sessionSummary.state, "needs_confirm");
  assert.equal(sections[4].sessionSummary.state, "needs_review");
  assert.equal(sections[5].sessionSummary.state, "done");
});
