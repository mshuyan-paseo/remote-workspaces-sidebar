/**
 * R211 — a workspace whose input rows exist but are ALL hidden by the R72
 * visibility rules (child/sub-session or hidden background session) owns a
 * known-empty view and summary. It must resolve to the unified gray "done"
 * state instead of falling back to the child-polluted native workspace
 * indicator. A workspace with NO rows at all keeps the native fallback.
 *
 * Written before the production change: the old baseline has no views for these
 * workspaces and falls back to native running/attention/failed/waiting.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as sessionModel from "../client/session-model.ts";
import * as officialState from "../client/official-agent-state.ts";
import {
  assembleHostTree,
  assembleStatusSections,
  compareWorkspaceSnapshots,
  effectiveWorkspaceIndicator,
  indicatorVisual,
  partitionWorkspaceGroups,
  workspaceGroupKeys,
} from "../client/tree-model.ts";

const {
  EMPTY_DONE_SESSION_SUMMARY,
  EMPTY_SESSION_SUMMARY,
  buildSessionIndex,
  decodeSessionSnapshot,
  encodeSessionGroup,
  sessionStatusLabel,
} = sessionModel;
const { agentStateKey } = officialState;

const NOW = Date.parse("2026-12-29T12:00:00.000Z");
const at = (minutesAgo) => new Date(NOW - minutesAgo * 60_000).toISOString();
const refKey = (hostId, id) => JSON.stringify([hostId, id]);
const agentRef = (hostId, id) => ({ kind: "agent", key: refKey(hostId, id), hostId, id });
const wsRef = (hostId, id) => ({ kind: "workspace", key: refKey(hostId, id), hostId, id });

const PARENT_AGENT_LABEL = "paseo.parent-agent-id";
const PARENT_SERVER_LABEL = "paseo.parent-server-id";
const WORKER_ROLE_LABEL = "dsh-orchestrator.role";
const dshWorkerLabels = (parentId, extra = {}) => ({
  [WORKER_ROLE_LABEL]: "worker",
  [PARENT_AGENT_LABEL]: parentId,
  ...extra,
});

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
const ZERO_SUMMARY = Object.freeze({
  total: 0,
  running: 0,
  active: 0,
  leadKind: null,
  state: "done",
  idle: 0,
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

function indexOf(rows, options = {}, previous = null) {
  return buildSessionIndex(rows, { ...NO_BG, nowMs: NOW, ...options }, previous);
}

function makeProject(hostId, id, displayName) {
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
  const lastPromptAt = opts.lastPromptAt ?? at(10);
  return {
    ref: wsRef(hostId, id),
    hostId,
    project: project.ref,
    pinnedAt: null,
    labels: [],
    background: false,
    branch: null,
    createdAt: opts.createdAt ?? at(600),
    lastPromptAt,
    parentAgent: null,
    parentWorkspace: null,
    indicator: opts.indicator ?? "done",
    indicatorLabel: null,
    id,
    projectId: project.ref.id,
    projectDisplayName: project.displayName,
    projectRootPath: project.rootPath,
    directory: project.rootPath,
    projectKind: "git",
    kind: "worktree",
    name: id,
    title: opts.title ?? id,
    status: opts.indicator ?? "done",
    statusEnteredAt: opts.statusEnteredAt ?? lastPromptAt,
    archivingAt: null,
    diffStat: null,
    metadata: {},
  };
}

function summariesOf(index) {
  const summaries = new Map([...index.views].map(([key, view]) => [key, view.summaryAll]));
  // Mirrors host-tree-view R211 entry 1: filtered-only workspaces get the
  // shared immutable zero/done summary even though `views` has no entry.
  for (const workspaceKey of index.filteredEmptyWorkspaces) {
    if (!summaries.has(workspaceKey)) summaries.set(workspaceKey, EMPTY_DONE_SESSION_SUMMARY);
  }
  return summaries;
}

function summaryOf(index, workspaceKey) {
  const view = index.views.get(workspaceKey);
  if (view) return view.summaryAll;
  return index.filteredEmptyWorkspaces.has(workspaceKey) ? EMPTY_DONE_SESSION_SUMMARY : undefined;
}

function expectFilteredEmpty(index, workspaceKey) {
  assert.equal(
    index.views.has(workspaceKey),
    false,
    `R72/R201 invariant: ${workspaceKey} must still have NO sessions view (views stays pure)`,
  );
  assert.equal(index.views.get(workspaceKey), undefined);
  assert.equal(
    index.filteredEmptyWorkspaces.has(workspaceKey),
    true,
    `R211: ${workspaceKey} is reported in filteredEmptyWorkspaces instead`,
  );
  assert.equal(summaryOf(index, workspaceKey), EMPTY_DONE_SESSION_SUMMARY);
}

/* ---------------------------------------------------------------------------
 * Scenario 1 — status view root cause: filtered-only workspaces are done, not native.
 * ------------------------------------------------------------------------- */

test("R211 model: filtered-only workspaces (running child, finished attention child, hidden background) stay out of views but are reported in filteredEmptyWorkspaces resolved to done", () => {
  const wsA = makeWorkspace("h1", makeProject("h1", "p-misc", "杂项"), "wa", { indicator: "running" });
  const wsB = makeWorkspace("h1", makeProject("h1", "p-misc", "杂项"), "wb", { indicator: "attention" });
  const wsC = makeWorkspace("h1", makeProject("h1", "p-misc", "杂项"), "wc", { indicator: "running" });
  const rows = toRows([
    lightAgent("h1", "wa", "a-child-run", {
      title: "运行中的子会话",
      status: "running",
      labels: dshWorkerLabels("parent-from-company-elsewhere"),
      updatedAt: at(0),
      lastActivityAt: at(0),
    }),
    lightAgent("h1", "wb", "b-child-review", {
      title: "已完成待查看子会话",
      status: "idle",
      requiresAttention: true,
      attentionReason: "finished",
      parentAgentId: "parent-from-home-elsewhere",
      updatedAt: at(1),
      lastActivityAt: at(1),
    }),
    lightAgent("h1", "wc", "c-bg-hidden", {
      title: "隐藏后台会话",
      status: "running",
      background: true,
      updatedAt: at(0),
      lastActivityAt: at(0),
    }),
  ]);

  assert.strictEqual(EMPTY_DONE_SESSION_SUMMARY, EMPTY_SESSION_SUMMARY, "the existing empty summary export stays the same immutable object");
  assert.ok(Object.isFrozen(EMPTY_DONE_SESSION_SUMMARY));
  assert.deepEqual(EMPTY_DONE_SESSION_SUMMARY, ZERO_SUMMARY);

  const index = indexOf(rows);
  assert.equal(index.views.size, 0, "views stays pure: only workspaces with visible top-level sessions get a view");
  assert.equal(index.filteredEmptyWorkspaces.size, 3, "all three filtered-only workspaces are reported separately");
  expectFilteredEmpty(index, wsA.ref.key);
  expectFilteredEmpty(index, wsB.ref.key);
  expectFilteredEmpty(index, wsC.ref.key);

  const resolver = (ws) => effectiveWorkspaceIndicator(ws.indicator, summaryOf(index, ws.ref.key));
  assert.equal(resolver(wsA), "done", "running child never leaves its own workspace in native running");
  assert.equal(resolver(wsB), "done", "finished attention child never leaves its own workspace in native attention");
  assert.equal(resolver(wsC), "done", "hidden background running session never leaves native running");
  for (const ws of [wsA, wsB, wsC]) {
    const visual = indicatorVisual(resolver(ws), COLORS);
    assert.equal(visual.glyphKind, "done");
    assert.equal(visual.label, "已完成");
    assert.equal(visual.isActive, false);
    assert.equal(visual.color, COLORS.foregroundMuted);
  }

  // Every native active indicator is overridden once the bypass summary exists.
  for (const native of ["running", "attention", "needs_input", "failed", "waiting"]) {
    assert.equal(
      effectiveWorkspaceIndicator(native, summaryOf(index, wsA.ref.key)),
      "done",
      `native ${native} must be overridden by the filtered-empty done summary`,
    );
  }
});

/* ---------------------------------------------------------------------------
 * Scenario 2 — host tree glyphs, project header, sorting and status aggregation.
 * ------------------------------------------------------------------------- */

test("R211 tree model: filteredEmptyWorkspaces summaries group under done only, never tint project headers, and never outrank running-first", () => {
  const hostId = "h1";
  const pMisc = makeProject(hostId, "p-misc", "杂项");
  const pActive = makeProject(hostId, "p-active", "活跃项目");
  const wsA = makeWorkspace(hostId, pMisc, "wa", {
    title: "公司杂项-仅运行子会话",
    indicator: "running",
    lastPromptAt: at(1),
    statusEnteredAt: at(1),
  });
  const wsB = makeWorkspace(hostId, pMisc, "wb", {
    title: "家杂项-仅待查看子会话",
    indicator: "attention",
    lastPromptAt: at(2),
    statusEnteredAt: at(2),
  });
  const wsC = makeWorkspace(hostId, pMisc, "wc", {
    title: "笔记本杂项-仅后台会话",
    indicator: "running",
    lastPromptAt: at(3),
    statusEnteredAt: at(3),
  });
  const wsD = makeWorkspace(hostId, pActive, "wd", {
    title: "真正运行工作区",
    indicator: "running",
    lastPromptAt: at(30),
    statusEnteredAt: at(30),
  });
  const rows = toRows([
    lightAgent(hostId, "wa", "a-child-run", {
      status: "running",
      labels: dshWorkerLabels("parent-absent-1"),
      updatedAt: at(0),
      lastActivityAt: at(0),
    }),
    lightAgent(hostId, "wb", "b-child-review", {
      status: "idle",
      requiresAttention: true,
      attentionReason: "finished",
      parentAgentId: "parent-absent-2",
      updatedAt: at(1),
      lastActivityAt: at(1),
    }),
    lightAgent(hostId, "wc", "c-bg-hidden", {
      status: "running",
      background: true,
      updatedAt: at(0),
      lastActivityAt: at(0),
    }),
    lightAgent(hostId, "wd", "d-main", {
      title: "真正运行中的主会话",
      status: "running",
      updatedAt: at(30),
      lastActivityAt: at(30),
    }),
  ]);
  const index = indexOf(rows);
  assert.equal(index.views.size, 1, "only the genuinely running workspace owns a view");
  assert.deepEqual([...index.views.keys()], [wsD.ref.key]);
  assert.equal(index.filteredEmptyWorkspaces.size, 3);
  expectFilteredEmpty(index, wsA.ref.key);
  expectFilteredEmpty(index, wsB.ref.key);
  expectFilteredEmpty(index, wsC.ref.key);
  assert.equal(index.filteredEmptyWorkspaces.has(wsD.ref.key), false);
  const viewD = index.views.get(wsD.ref.key);
  assert.ok(viewD);
  assert.deepEqual(viewD.visibleRows.map((row) => row.id), ["d-main"]);
  assert.deepEqual(viewD.summaryAll, {
    total: 1,
    running: 1,
    active: 1,
    leadKind: "running",
    state: "running",
    idle: 0,
  });

  const summaries = summariesOf(index);
  const resolver = (ws) => effectiveWorkspaceIndicator(ws.indicator, summaries.get(ws.ref.key));
  assert.equal(resolver(wsA), "done");
  assert.equal(resolver(wsB), "done");
  assert.equal(resolver(wsC), "done");
  assert.equal(resolver(wsD), "running");

  // Gray done glyphs for A/B/C; D is the only active spinner.
  for (const ws of [wsA, wsB, wsC]) {
    const visual = indicatorVisual(resolver(ws), COLORS);
    assert.equal(visual.glyphKind, "done");
    assert.equal(visual.isActive, false);
    assert.equal(visual.label, "已完成");
    assert.equal(visual.color, COLORS.foregroundMuted);
    assert.equal(visual.rowTint, "transparent");
    assert.equal(visual.badgeBackground, "transparent");
  }
  const visualD = indicatorVisual(resolver(wsD), COLORS);
  assert.equal(visualD.glyphKind, "spinner");
  assert.equal(visualD.isActive, true);
  assert.equal(visualD.label, "运行中");

  // Group keys: filtered-only workspaces only join project + done status, never active-project.
  const miscProjectKey = `project:${pMisc.ref.key}`;
  for (const ws of [wsA, wsB, wsC]) {
    const entries = workspaceGroupKeys(ws, resolver);
    const byKey = new Map(entries.map((entry) => [entry.key, entry.title]));
    assert.deepEqual([...byKey.keys()], [miscProjectKey, "status:done"]);
    assert.equal(byKey.get("status:done"), "done");
    assert.equal(JSON.parse(byKey.get(miscProjectKey)).indicator, "done", "project metadata carries done");
    assert.equal([...byKey.keys()].some((key) => key.startsWith("active-project:")), false);
  }
  const keysD = new Map(workspaceGroupKeys(wsD, resolver).map((entry) => [entry.key, entry.title]));
  assert.equal(keysD.get("status:running"), "running");
  assert.equal(keysD.get(`active-project:${pActive.ref.key}:running`), "running");

  // Simulate the store's merged projection and split it back into views.
  const groups = new Map();
  const add = (entry, ref) => {
    if (!groups.has(entry.key)) groups.set(entry.key, { key: entry.key, title: entry.title, color: null, items: [] });
    groups.get(entry.key).items.push(ref);
  };
  for (const ws of [wsA, wsB, wsC, wsD]) {
    for (const entry of workspaceGroupKeys(ws, resolver)) add(entry, ws.ref);
  }
  const partitioned = partitionWorkspaceGroups([...groups.values()]);
  assert.deepEqual(partitioned.pinnedRefs, []);
  const statusByKey = new Map(partitioned.statusGroups.map((group) => [group.key, group.items.map((item) => item.id)]));
  assert.equal(statusByKey.size, 2, "no running/attention/needs_review bucket for filtered-only workspaces");
  assert.deepEqual(statusByKey.get("done"), ["wa", "wb", "wc"]);
  assert.deepEqual(statusByKey.get("running"), ["wd"]);
  assert.equal(statusByKey.has("needs_review"), false);
  assert.equal(statusByKey.has("waiting"), false);
  assert.equal(statusByKey.has("needs_confirm"), false);
  assert.equal(statusByKey.has("error"), false);
  assert.deepEqual(
    partitioned.projectIndicatorGroups.map((group) => [group.key, group.title, group.items.map((item) => item.id)]),
    [[pActive.ref.key, "running", ["wd"]]],
    "杂项 project is not present in active project groups; only the genuinely running project is",
  );

  const sections = assembleStatusSections({
    statusGroups: partitioned.statusGroups,
    workspaceSessionSummaries: summaries,
  });
  const sectionByIndicator = new Map(sections.map((section) => [section.indicator, section]));
  assert.deepEqual([...sectionByIndicator.keys()].sort(), ["done", "running"]);
  assert.deepEqual(sectionByIndicator.get("done").workspaceRefs.map((ref) => ref.id), ["wa", "wb", "wc"]);
  assert.equal(sectionByIndicator.get("done").label, "已完成");
  assert.deepEqual(sectionByIndicator.get("done").sessionSummary, ZERO_SUMMARY);
  assert.deepEqual(sectionByIndicator.get("running").workspaceRefs.map((ref) => ref.id), ["wd"]);
  assert.deepEqual(sectionByIndicator.get("running").sessionSummary, viewD.summaryAll);

  // Host tree: 杂项 project and host header are not tinted/activated by the hidden child rows.
  const hostTree = assembleHostTree({
    hosts: [{ serverId: hostId, label: "家-pc", status: "online" }],
    allProjectRefs: [pMisc.ref, pActive.ref],
    matchingProjectRefs: [],
    workspaceGroups: partitioned.workspaceGroups,
    projectIndicatorGroups: partitioned.projectIndicatorGroups,
    searchTerms: [],
    workspaceSessionSummaries: summaries,
  });
  assert.equal(hostTree.length, 1);
  const miscSection = hostTree[0].projects.find((project) => project.projectRef.key === pMisc.ref.key);
  const activeSection = hostTree[0].projects.find((project) => project.projectRef.key === pActive.ref.key);
  assert.ok(miscSection && activeSection);
  assert.equal(miscSection.indicator, "done", "project header glyph stays gray done");
  assert.deepEqual(miscSection.workspaceRefs.map((ref) => ref.id), ["wa", "wb", "wc"]);
  assert.deepEqual(miscSection.sessionSummary, ZERO_SUMMARY, "filtered-only workspaces contribute no active/total count");
  assert.equal(activeSection.indicator, "running");
  assert.deepEqual(activeSection.sessionSummary, viewD.summaryAll);
  assert.deepEqual(hostTree[0].sessionSummary, viewD.summaryAll, "host header sums only the genuine running work");

  // Running-first sorting: D (genuinely running, older) comes before newer done A/B/C.
  const prefs = { sort: "recent", direction: "desc", runningFirst: true };
  const ordered = [wsA, wsB, wsC, wsD].sort((left, right) =>
    compareWorkspaceSnapshots(left, right, prefs, resolver),
  );
  assert.deepEqual(ordered.map((ws) => ws.id), ["wd", "wa", "wb", "wc"]);
  assert.ok(
    compareWorkspaceSnapshots(wsA, wsD, prefs, resolver) > 0,
    "native-running-looking A must not sort above genuine running D",
  );
});

/* ---------------------------------------------------------------------------
 * Scenario 3 — dynamic "show background sessions" toggle and index cache reuse.
 * ------------------------------------------------------------------------- */

test("R211 dynamic background toggle: hidden background-only workspace is done, becomes running 1/1 when shown, returns to done without stale cache", () => {
  const pMisc = makeProject("h1", "p-misc", "杂项");
  const wsC = makeWorkspace("h1", pMisc, "wc", { indicator: "running", title: "仅后台工作区" });
  const bgAgent = lightAgent("h1", "wc", "c-bg", {
    title: "隐藏后台会话",
    status: "running",
    background: true,
    updatedAt: at(0),
    lastActivityAt: at(0),
  });
  const bgRow = lightRow(bgAgent);

  const off1 = indexOf([bgRow], { showBackgroundSessions: false });
  expectFilteredEmpty(off1, wsC.ref.key);
  assert.equal(off1.views.size, 0);
  assert.equal(off1.filteredEmptyWorkspaces.size, 1);
  assert.equal(effectiveWorkspaceIndicator("running", summaryOf(off1, wsC.ref.key)), "done");

  // Turning the preference on changes optionsKey: the workspace now owns a real
  // visible view and must no longer be reported as filtered-empty.
  const on = indexOf([bgRow], { showBackgroundSessions: true }, off1.cache);
  assert.equal(on.filteredEmptyWorkspaces.has(wsC.ref.key), false, "visible background workspace is not filtered-empty");
  assert.equal(on.filteredEmptyWorkspaces.size, 0);
  assert.deepEqual([...on.views.keys()], [wsC.ref.key]);
  const onView = on.views.get(wsC.ref.key);
  assert.ok(onView);
  assert.deepEqual(onView.visibleRows.map((row) => row.id), ["c-bg"]);
  assert.equal(onView.visibleRows[0].stateBucket, "running", "a running background session stays running when opted in");
  assert.deepEqual(onView.summaryAll, {
    total: 1,
    running: 1,
    active: 1,
    leadKind: "running",
    state: "running",
    idle: 0,
  });
  const onIndicator = effectiveWorkspaceIndicator("running", onView.summaryAll);
  assert.equal(onIndicator, "running");
  const onVisual = indicatorVisual(onIndicator, COLORS);
  assert.equal(onVisual.glyphKind, "spinner");
  assert.equal(onVisual.isActive, true);
  const onKeys = workspaceGroupKeys(wsC, () => onIndicator).map((entry) => entry.key);
  assert.ok(onKeys.includes("status:running"));
  assert.ok(onKeys.includes(`active-project:${pMisc.ref.key}:running`));
  assert.equal(onKeys.includes("status:done"), false);

  // Turning it off again drops the visible view and returns to the filtered-empty done bypass.
  const off2 = indexOf([bgRow], { showBackgroundSessions: false }, on.cache);
  expectFilteredEmpty(off2, wsC.ref.key);
  assert.equal(off2.views.size, 0, "the cached visible view from the ON state is not leaked into the OFF state");
  assert.equal(effectiveWorkspaceIndicator("running", summaryOf(off2, wsC.ref.key)), "done");
  // Reusing the cache with identical filtered rows/options keeps the bypass set accurate.
  const off3 = indexOf([bgRow], { showBackgroundSessions: false }, off2.cache);
  expectFilteredEmpty(off3, wsC.ref.key);
  assert.equal(off3.views.size, 0);

  // Live update with the SAME optionsKey: the last visible top-level running row
  // becomes a hidden background row. The cached visible view must not survive,
  // and the freshly computed bypass set must include the workspace.
  const topRow = lightRow(lightAgent("h1", "wc", "c-live", {
    title: "实时主会话",
    status: "running",
    updatedAt: at(1),
    lastActivityAt: at(1),
  }));
  const visibleIndex = indexOf([topRow], { showBackgroundSessions: false });
  assert.equal(visibleIndex.filteredEmptyWorkspaces.size, 0);
  assert.equal(visibleIndex.filteredEmptyWorkspaces.has(wsC.ref.key), false);
  assert.deepEqual(visibleIndex.views.get(wsC.ref.key).visibleRows.map((row) => row.id), ["c-live"]);
  assert.equal(visibleIndex.views.get(wsC.ref.key).summaryAll.state, "running");
  const hiddenRow = lightRow(lightAgent("h1", "wc", "c-live", {
    title: "实时主会话",
    status: "running",
    background: true,
    updatedAt: at(0),
    lastActivityAt: at(0),
  }));
  const hiddenIndex = indexOf([hiddenRow], { showBackgroundSessions: false }, visibleIndex.cache);
  expectFilteredEmpty(hiddenIndex, wsC.ref.key);
  assert.equal(hiddenIndex.views.size, 0, "stale cached visible view is never reused for a filtered-only workspace");
  assert.equal(effectiveWorkspaceIndicator("running", summaryOf(hiddenIndex, wsC.ref.key)), "done");

  // And it comes back as running with a real view when the same session is visible again.
  const visibleAgain = lightRow(lightAgent("h1", "wc", "c-live", {
    title: "实时主会话",
    status: "running",
    updatedAt: at(-1),
    lastActivityAt: at(-1),
  }));
  const visibleAgainIndex = indexOf([visibleAgain], { showBackgroundSessions: false }, hiddenIndex.cache);
  assert.equal(visibleAgainIndex.filteredEmptyWorkspaces.has(wsC.ref.key), false, "bypass membership clears as soon as a visible row returns");
  assert.equal(visibleAgainIndex.filteredEmptyWorkspaces.size, 0);
  assert.deepEqual(visibleAgainIndex.views.get(wsC.ref.key).visibleRows.map((row) => row.id), ["c-live"]);
  assert.equal(visibleAgainIndex.views.get(wsC.ref.key).summaryAll.state, "running");

  // Once the workspace has no input rows at all, it is in neither collection and native fallback resumes.
  const gone = indexOf([], { showBackgroundSessions: false }, visibleAgainIndex.cache);
  assert.equal(gone.views.has(wsC.ref.key), false, "no row at all means no visible view");
  assert.equal(gone.filteredEmptyWorkspaces.has(wsC.ref.key), false, "no row at all means no filtered-empty bypass either");
  assert.equal(gone.filteredEmptyWorkspaces.size, 0);
  assert.equal(summaryOf(gone, wsC.ref.key), undefined);
  assert.equal(effectiveWorkspaceIndicator("running", summaryOf(gone, wsC.ref.key)), "running");
});

/* ---------------------------------------------------------------------------
 * Scenario 4 — R201 active child promotes the parent workspace, never the child's own.
 * ------------------------------------------------------------------------- */

test("R211 + R201: idle parent workspace stays waiting 1/1 while the running child's own workspace is a filtered-empty done bypass (light and complete paths)", () => {
  const pR201 = makeProject("h1", "p-r201", "编排项目");
  const wsParent = makeWorkspace("h1", pR201, "wp", {
    title: "父会话空闲工作区",
    indicator: "done",
    lastPromptAt: at(1),
    statusEnteredAt: at(1),
  });
  const wsChild = makeWorkspace("h1", pR201, "wa", {
    title: "子会话运行工作区",
    indicator: "running",
    lastPromptAt: at(0),
    statusEnteredAt: at(0),
  });
  const parentLight = lightAgent("h1", "wp", "a-parent", {
    title: "空闲父会话",
    status: "idle",
    waitingOn: 0,
    updatedAt: at(1),
    lastActivityAt: at(1),
  });
  const childLight = lightAgent("h1", "wa", "a-worker", {
    title: "运行中 worker 子会话",
    status: "running",
    labels: dshWorkerLabels("a-parent"),
    updatedAt: at(0),
    lastActivityAt: at(0),
  });
  const rows = toRows([parentLight, childLight]);
  const completeStates = new Map([
    [agentStateKey("h1", "a-parent"), completeAgent("a-parent", {
      title: "空闲父会话",
      status: "idle",
      waitingOn: 0,
      updatedAt: at(1),
    })],
    [agentStateKey("h1", "a-worker"), completeAgent("a-worker", {
      title: "运行中 worker 子会话",
      status: "running",
      labels: dshWorkerLabels("a-parent"),
      updatedAt: at(0),
    })],
  ]);
  const variants = [
    { name: "light projection", options: {} },
    {
      name: "complete official directory states",
      options: { fullAgentStates: completeStates, liveAgentHostIds: new Set(["h1"]) },
    },
  ];
  for (const variant of variants) {
    const index = indexOf(rows, variant.options);
    const parentView = index.views.get(wsParent.ref.key);
    assert.ok(parentView, `${variant.name}: parent workspace view exists`);
    assert.deepEqual(parentView.visibleRows.map((row) => row.id), ["a-parent"], `${variant.name}: R72 keeps the child hidden`);
    const parentRow = parentView.visibleRows[0];
    assert.equal(parentRow.stateBucket, "waiting", `${variant.name}: idle parent with active child is lifted to waiting`);
    assert.equal(sessionStatusLabel(parentRow), "等待中");
    assert.deepEqual(parentView.summaryAll, {
      total: 1,
      running: 0,
      active: 1,
      leadKind: "waiting",
      state: "waiting",
      idle: 0,
    });
    assert.equal(effectiveWorkspaceIndicator(wsParent.indicator, parentView.summaryAll), "waiting");

    assert.equal(index.views.size, 1, `${variant.name}: only the waiting parent workspace owns a view`);
    assert.deepEqual([...index.views.keys()], [wsParent.ref.key]);
    expectFilteredEmpty(index, wsChild.ref.key);
    const childSummary = summaryOf(index, wsChild.ref.key);
    assert.equal(childSummary.running, 0, `${variant.name}: child never contributes a running count`);
    assert.equal(effectiveWorkspaceIndicator(wsChild.indicator, childSummary), "done");

    const summaries = summariesOf(index);
    const resolver = (ws) => effectiveWorkspaceIndicator(ws.indicator, summaries.get(ws.ref.key));
    const parentKeys = workspaceGroupKeys(wsParent, resolver).map((entry) => entry.key);
    assert.ok(parentKeys.includes("status:waiting"), `${variant.name}: parent joins waiting status group`);
    assert.ok(parentKeys.includes(`active-project:${pR201.ref.key}:waiting`), `${variant.name}: project header promoted to waiting`);
    assert.equal(parentKeys.includes("status:done"), false);
    const childKeys = workspaceGroupKeys(wsChild, resolver).map((entry) => entry.key);
    assert.ok(childKeys.includes("status:done"), `${variant.name}: child workspace joins done`);
    assert.equal(childKeys.some((key) => key.startsWith("active-project:")), false, `${variant.name}: child workspace never activates a project`);
    assert.equal(childKeys.includes("status:running"), false);

    const groups = new Map();
    const add = (entry, ref) => {
      if (!groups.has(entry.key)) groups.set(entry.key, { key: entry.key, title: entry.title, color: null, items: [] });
      groups.get(entry.key).items.push(ref);
    };
    for (const ws of [wsParent, wsChild]) {
      for (const entry of workspaceGroupKeys(ws, resolver)) add(entry, ws.ref);
    }
    const partitioned = partitionWorkspaceGroups([...groups.values()]);
    const sections = assembleStatusSections({
      statusGroups: partitioned.statusGroups,
      workspaceSessionSummaries: summaries,
    });
    const byIndicator = new Map(sections.map((section) => [section.indicator, section]));
    assert.deepEqual([...byIndicator.keys()].sort(), ["done", "waiting"], `${variant.name}: no running group at all`);
    assert.deepEqual(byIndicator.get("waiting").workspaceRefs.map((ref) => ref.id), ["wp"]);
    assert.deepEqual(byIndicator.get("waiting").sessionSummary, parentView.summaryAll);
    assert.deepEqual(byIndicator.get("done").workspaceRefs.map((ref) => ref.id), ["wa"]);
    assert.deepEqual(byIndicator.get("done").sessionSummary, ZERO_SUMMARY);
  }
});

/* ---------------------------------------------------------------------------
 * Extra self-check — every child reference shape and complete directory states.
 * ------------------------------------------------------------------------- */

test("R211 child shapes: parentAgent, parentAgentId, parent-agent-id label, dsh worker role, cross-host parent-server label and background only stay hidden and resolve done", () => {
  const shapes = [
    {
      ws: "w-ref",
      id: "c-ref",
      native: "running",
      lightExtra: {
        status: "running",
        parentAgent: agentRef("h1", "p-ref"),
        parentAgentId: null,
        labels: {},
      },
      completeExtra: {
        status: "running",
        parentAgent: agentRef("h1", "p-ref"),
        parentAgentId: null,
        labels: {},
      },
    },
    {
      ws: "w-pid",
      id: "c-pid",
      native: "attention",
      lightExtra: {
        status: "idle",
        requiresAttention: true,
        attentionReason: "finished",
        parentAgent: null,
        parentAgentId: "p-direct",
        labels: {},
      },
      completeExtra: {
        status: "idle",
        requiresAttention: true,
        attentionReason: "finished",
        parentAgent: null,
        parentAgentId: "p-direct",
        labels: {},
      },
    },
    {
      ws: "w-worker",
      id: "c-worker",
      native: "running",
      lightExtra: {
        status: "running",
        parentAgent: null,
        parentAgentId: null,
        labels: dshWorkerLabels("p-worker"),
      },
      completeExtra: {
        status: "running",
        parentAgent: null,
        parentAgentId: null,
        labels: dshWorkerLabels("p-worker"),
      },
    },
    {
      ws: "w-cross",
      id: "c-cross",
      native: "failed",
      lightExtra: {
        status: "error",
        requiresAttention: true,
        attentionReason: "error",
        parentAgent: null,
        parentAgentId: null,
        labels: dshWorkerLabels("p-cross", { [PARENT_SERVER_LABEL]: "h-remote" }),
      },
      completeExtra: {
        status: "error",
        requiresAttention: true,
        attentionReason: "error",
        parentAgent: null,
        parentAgentId: null,
        labels: dshWorkerLabels("p-cross", { [PARENT_SERVER_LABEL]: "h-remote" }),
      },
    },
    {
      ws: "w-server-label",
      id: "c-server-label",
      native: "waiting",
      lightExtra: {
        status: "running",
        parentAgent: null,
        parentAgentId: null,
        labels: { [PARENT_SERVER_LABEL]: "h-remote" },
      },
      completeExtra: {
        status: "running",
        parentAgent: null,
        parentAgentId: null,
        labels: { [PARENT_SERVER_LABEL]: "h-remote" },
      },
    },
    {
      ws: "w-bg",
      id: "c-bg",
      native: "running",
      lightExtra: {
        status: "running",
        background: true,
        parentAgent: null,
        parentAgentId: null,
        labels: {},
      },
      completeExtra: {
        status: "running",
        background: true,
        parentAgent: null,
        parentAgentId: null,
        labels: {},
      },
    },
  ];
  const workspaces = new Map(
    shapes.map((shape) => [
      shape.ws,
      makeWorkspace("h1", makeProject("h1", "p-shapes", "子会话形状"), shape.ws, {
        indicator: shape.native,
        title: `形状 ${shape.ws}`,
      }),
    ]),
  );
  const lightRows = shapes.map((shape) =>
    lightRow(lightAgent("h1", shape.ws, shape.id, {
      title: `会话 ${shape.id}`,
      updatedAt: at(0),
      lastActivityAt: at(0),
      ...shape.lightExtra,
    })),
  );
  const completeStates = new Map(
    shapes.map((shape) => [
      agentStateKey("h1", shape.id),
      completeAgent(shape.id, {
        title: `会话 ${shape.id}`,
        updatedAt: at(0),
        ...shape.completeExtra,
      }),
    ]),
  );
  const variants = [
    { name: "light projection", options: {} },
    {
      name: "complete official directory states",
      options: { fullAgentStates: completeStates, liveAgentHostIds: new Set(["h1"]) },
    },
  ];
  for (const variant of variants) {
    const index = indexOf(lightRows, variant.options);
    assert.equal(index.views.size, 0, `${variant.name}: views stays pure, no filtered-only workspace owns a view`);
    assert.equal(index.filteredEmptyWorkspaces.size, shapes.length, `${variant.name}: every filtered-only workspace is reported by the bypass set`);
    for (const shape of shapes) {
      const ws = workspaces.get(shape.ws);
      expectFilteredEmpty(index, ws.ref.key);
      const resolved = effectiveWorkspaceIndicator(ws.indicator, summaryOf(index, ws.ref.key));
      assert.equal(resolved, "done", `${variant.name}: ${shape.id} must not keep native ${shape.native}`);
      const visual = indicatorVisual(resolved, COLORS);
      assert.equal(visual.glyphKind, "done");
      assert.equal(visual.isActive, false);
      const keys = workspaceGroupKeys(ws, (workspace) =>
        effectiveWorkspaceIndicator(workspace.indicator, summaryOf(index, workspace.ref.key)),
      ).map((entry) => entry.key);
      assert.ok(keys.includes("status:done"));
      assert.equal(keys.some((key) => key.startsWith("active-project:")), false);
    }
  }
});

/* ---------------------------------------------------------------------------
 * Scenario 5 — compatibility baseline: no records at all keeps native fallback.
 * ------------------------------------------------------------------------- */

test("R211 compatibility baseline: workspaces with no session record at all stay absent from the index and fall back to normalized native indicators", () => {
  const pNative = makeProject("h1", "p-native", "原生项目");
  const wsNative = makeWorkspace("h1", pNative, "w-native", { indicator: "waiting", title: "原生等待工作区" });
  const empty = indexOf([]);
  assert.equal(empty.views.size, 0);
  assert.equal(empty.filteredEmptyWorkspaces.size, 0);
  assert.equal(empty.views.get(wsNative.ref.key), undefined);
  assert.equal(empty.filteredEmptyWorkspaces.has(wsNative.ref.key), false);
  assert.equal(
    effectiveWorkspaceIndicator(wsNative.indicator, summaryOf(empty, wsNative.ref.key)),
    "waiting",
    "no row at all keeps the existing native waiting fallback",
  );
  const expectedFallback = {
    running: "running",
    attention: "needs_review",
    needs_input: "needs_confirm",
    failed: "error",
    waiting: "waiting",
    done: "done",
  };
  for (const [native, unified] of Object.entries(expectedFallback)) {
    assert.equal(
      effectiveWorkspaceIndicator(native, undefined),
      unified,
      `native ${native} falls back to unified ${unified} when no summary exists`,
    );
  }

  // Rows for other workspaces must not invent a view for the pure-native workspace.
  const wsOther = makeWorkspace("h1", pNative, "w-other", { indicator: "done" });
  const otherIndex = indexOf(toRows([lightAgent("h1", "w-other", "a-other", { title: "别的会话" })]));
  assert.ok(otherIndex.views.get(wsOther.ref.key));
  assert.equal(otherIndex.views.has(wsNative.ref.key), false);
  assert.equal(otherIndex.filteredEmptyWorkspaces.size, 0);
  assert.equal(otherIndex.filteredEmptyWorkspaces.has(wsNative.ref.key), false);
  assert.equal(otherIndex.filteredEmptyWorkspaces.has(wsOther.ref.key), false);
  const resolver = (ws) => effectiveWorkspaceIndicator(ws.indicator, summaryOf(otherIndex, ws.ref.key));
  assert.equal(resolver(wsNative), "waiting");
  const keys = workspaceGroupKeys(wsNative, resolver).map((entry) => entry.key);
  assert.ok(keys.includes("status:waiting"), "pure-native waiting workspace stays in the waiting status group");
  assert.ok(keys.includes(`active-project:${pNative.ref.key}:waiting`));
  assert.equal(keys.includes("status:done"), false);
});

/* ---------------------------------------------------------------------------
 * Extra self-check — search on known-empty filtered-only views.
 * ------------------------------------------------------------------------- */

test("R211 search: filtered-empty workspaces stay out of views, report no titleHit and resolve done for any search terms", () => {
  const pMisc = makeProject("h1", "p-misc", "杂项");
  const workspaces = [
    makeWorkspace("h1", pMisc, "wa", { indicator: "running", title: "公司杂项-仅运行子会话" }),
    makeWorkspace("h1", pMisc, "wb", { indicator: "attention", title: "家杂项-仅待查看子会话" }),
    makeWorkspace("h1", pMisc, "wc", { indicator: "running", title: "笔记本杂项-仅后台会话" }),
  ];
  const rows = toRows([
    lightAgent("h1", "wa", "a-child-run", {
      title: "公司秘密切子标题",
      status: "running",
      labels: dshWorkerLabels("parent-absent-search-1"),
    }),
    lightAgent("h1", "wb", "b-child-review", {
      title: "家秘密切子标题",
      status: "idle",
      requiresAttention: true,
      attentionReason: "finished",
      parentAgentId: "parent-absent-search-2",
    }),
    lightAgent("h1", "wc", "c-bg-hidden", {
      title: "公司秘密切子标题",
      status: "running",
      background: true,
    }),
  ]);
  for (const searchTerms of [["仅待查看"], ["公司秘密切子标题"], ["家秘密切子标题"], ["杂项"]]) {
    const index = indexOf(rows, { searchTerms });
    assert.equal(index.views.size, 0, `search ${searchTerms.join(" ")}: views stays pure and has no filtered-only entries`);
    assert.equal(index.filteredEmptyWorkspaces.size, 3, `search ${searchTerms.join(" ")}: every filtered-only workspace is still reported by the bypass set`);
    for (const ws of workspaces) {
      expectFilteredEmpty(index, ws.ref.key);
      assert.equal(
        effectiveWorkspaceIndicator(ws.indicator, summaryOf(index, ws.ref.key)),
        "done",
        `search ${searchTerms.join(" ")}: workspace title hit / hidden child title match still resolves done`,
      );
    }
  }
});
