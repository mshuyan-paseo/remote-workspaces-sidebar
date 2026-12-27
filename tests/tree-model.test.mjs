import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

// Resolve the installed public SDK through Node's module lookup instead of a worktree-relative
// ../node_modules path: release.mjs materializes the target version tree under the repo's .git
// metadata directory, where the relative path does not exist but normal package lookup reaches the
// repository node_modules. No dependency or production code is changed.
const require = createRequire(import.meta.url);
const sdkDistDir = dirname(dirname(require.resolve("@getpaseo/plugin/internal/lifecycle")));
const { createCollectionQuery } = await import(pathToFileURL(join(sdkDistDir, "client", "query.js")).href);
import {
  applyPreferenceChange,
  defaultHostTreePreferences,
  hostTreePreferencesSchema,
  TEXT_SIZE_OPTIONS,
  textScaleFor,
  toggleKey,
} from "../shared/preferences.ts";
import {
  assembleHostTree,
  assembleStatusSections,
  compareIndicatorSeverity,
  compareWorkspaceSnapshots,
  decodeProjectGroupMeta,
  encodeProjectGroupMeta,
  indicatorColor,
  indicatorVisual,
  isActiveWorkspace,
  isDarkColor,
  isVisibleWorkspace,
  matchesProjectQuery,
  matchesWorkspaceQuery,
  parseRgbChannels,
  parseSearchTerms,
  partitionWorkspaceGroups,
  PROJECTLESS_GROUP_LABEL,
  resolveWorkspaceStatusDisplay,
  summarizeActiveAgents,
  STATUS_GROUP_ORDER,
  withColorAlpha,
  workspaceGroupKeys,
  workspaceProjectRef,
} from "../client/tree-model.ts";

function makeProject(hostId, id, displayName, rootPath = `/work/${id}`) {
  return {
    ref: { kind: "project", key: `${hostId}:project:${id}`, hostId, id },
    hostId,
    displayName,
    rootPath,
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
    labels: opts.labels ?? [],
    background: opts.background ?? false,
    branch: opts.branch ?? null,
    createdAt: opts.createdAt ?? "2026-12-01T00:00:00Z",
    lastPromptAt: opts.lastPromptAt ?? null,
    parentAgent: null,
    parentWorkspace: null,
    indicator: opts.indicator ?? "done",
    indicatorLabel: null,
    id,
    projectId: project.ref.id,
    projectDisplayName: project.displayName,
    projectRootPath: project.rootPath,
    directory: opts.directory ?? project.rootPath,
    projectKind: "git",
    kind: "worktree",
    name: opts.name ?? id,
    title: opts.title ?? null,
    status: opts.indicator ?? "done",
    statusEnteredAt: opts.statusEnteredAt ?? null,
    archivingAt: opts.archivingAt ?? null,
    diffStat: null,
    metadata: {},
  };
}

function runSidebarQuery({
  hosts,
  projects,
  workspaces,
  prefs,
  activeWorkspaceKeys,
  queryText,
  sessionSummaries,
}) {
  const terms = parseSearchTerms(queryText);
  const hostLabelMap = new Map(hosts.map((h) => [h.serverId, h.label]));
  const projectQueryAll = createCollectionQuery();
  const projectQueryMatch = createCollectionQuery();
  const workspaceQuery = createCollectionQuery();
  const indicatorQuery = createCollectionQuery();

  const activeSet = activeWorkspaceKeys
    ? new Set(activeWorkspaceKeys)
    : new Set();

  const allProjectRefs = projectQueryAll(projects, { orderBy: "displayName" });
  const matchingProjectRefs = projectQueryMatch(projects, {
    orderBy: "displayName",
    where: (p) => matchesProjectQuery(p, hostLabelMap.get(p.hostId) ?? p.hostId, terms),
  });
  const workspaceGroups = workspaceQuery(workspaces, {
    where: (ws) =>
      isVisibleWorkspace(ws, prefs, activeSet) &&
      matchesWorkspaceQuery(ws, hostLabelMap.get(ws.hostId) ?? ws.hostId, terms),
    orderBy: (a, b) => compareWorkspaceSnapshots(a, b, prefs),
    groupBy: (ws) => ({ key: ws.project.key, title: encodeProjectGroupMeta(ws) }),
  });
  const projectIndicatorGroups = indicatorQuery(workspaces, {
    where: (ws) =>
      isVisibleWorkspace(ws, prefs, activeSet) &&
      isActiveWorkspace(ws) &&
      matchesWorkspaceQuery(ws, hostLabelMap.get(ws.hostId) ?? ws.hostId, terms),
    orderBy: (a, b) => compareIndicatorSeverity(a.indicator, b.indicator),
    groupBy: (ws) => ({ key: ws.project.key, title: ws.indicator }),
  });

  return assembleHostTree({
    hosts,
    allProjectRefs,
    matchingProjectRefs,
    workspaceGroups,
    projectIndicatorGroups,
    searchTerms: terms,
    workspaceSessionSummaries: sessionSummaries,
  });
}

test("groups projects and workspaces by host, keeping empty and offline hosts", () => {
  const hosts = [
    { serverId: "srv_local", label: "Linux VM", status: "online" },
    { serverId: "srv_win", label: "公司-pc", status: "online" },
    { serverId: "srv_home", label: "家-pc", status: "offline" },
  ];
  const pLocal = makeProject("srv_local", "p1", "agent-evolution");
  const pWinEmpty = makeProject("srv_win", "p2", "empty-repo");
  const pWinMain = makeProject("srv_win", "p3", "paseo-plugins");

  const workspaces = [
    makeWorkspace("srv_local", pLocal, "ws1", { lastPromptAt: "2026-12-05T10:00:00Z" }),
    makeWorkspace("srv_win", pWinMain, "ws2", { lastPromptAt: "2026-12-05T11:00:00Z" }),
  ];

  const tree = runSidebarQuery({
    hosts,
    projects: [pLocal, pWinEmpty, pWinMain],
    workspaces,
    prefs: defaultHostTreePreferences(),
    queryText: "",
  });

  assert.equal(tree.length, 3);
  assert.equal(tree[0].host.label, "Linux VM");
  assert.equal(tree[0].projects.reduce((count, project) => count + project.workspaceRefs.length, 0), 1);
  assert.equal(tree[1].host.label, "公司-pc");
  assert.equal(tree[1].projects.length, 2);
  assert.deepEqual(
    tree[1].projects.map((p) => p.projectRef.id),
    ["p3", "p2"],
  );
  assert.equal(tree[2].host.label, "家-pc");
  assert.equal(tree[2].projects.length, 0);
});

test("filters out background and archiving workspaces", () => {
  const hosts = [{ serverId: "h1", label: "Host1", status: "online" }];
  const p1 = makeProject("h1", "p1", "repo");
  const workspaces = [
    makeWorkspace("h1", p1, "ws-visible", { title: "可见" }),
    makeWorkspace("h1", p1, "ws-bg", { background: true }),
    makeWorkspace("h1", p1, "ws-arch", { archivingAt: "2026-12-05T00:00:00Z" }),
  ];

  const tree = runSidebarQuery({
    hosts,
    projects: [p1],
    workspaces,
    prefs: defaultHostTreePreferences(),
    queryText: "",
  });

  assert.equal(tree[0].projects.reduce((count, project) => count + project.workspaceRefs.length, 0), 1);
  assert.deepEqual(
    tree[0].projects[0].workspaceRefs.map((r) => r.id),
    ["ws-visible"],
  );
});

test("sorts pinned first, then runningFirst priority, then recent or name", () => {
  const hosts = [{ serverId: "h1", label: "Host1", status: "online" }];
  const p1 = makeProject("h1", "p1", "repo");
  const wsDoneOld = makeWorkspace("h1", p1, "done-old", {
    title: "Alpha",
    indicator: "done",
    lastPromptAt: "2026-12-01T00:00:00Z",
  });
  const wsDoneNew = makeWorkspace("h1", p1, "done-new", {
    title: "Zulu",
    indicator: "done",
    lastPromptAt: "2026-12-05T00:00:00Z",
  });
  const wsRunning = makeWorkspace("h1", p1, "running", {
    title: "Beta",
    indicator: "running",
    lastPromptAt: "2026-12-02T00:00:00Z",
  });
  const wsNeedsInput = makeWorkspace("h1", p1, "needs", {
    title: "Gamma",
    indicator: "needs_input",
    lastPromptAt: "2026-12-01T12:00:00Z",
  });
  const wsPinned = makeWorkspace("h1", p1, "pinned", {
    title: "Pinned",
    indicator: "done",
    pinnedAt: "2026-12-01T00:00:00Z",
    lastPromptAt: "2026-11-01T00:00:00Z",
  });

  const treeRecent = runSidebarQuery({
    hosts,
    projects: [p1],
    workspaces: [wsDoneOld, wsDoneNew, wsRunning, wsNeedsInput, wsPinned],
    prefs: { sort: "recent", direction: "desc", runningFirst: true },
    queryText: "",
  });
  assert.deepEqual(
    treeRecent[0].projects[0].workspaceRefs.map((r) => r.id),
    ["pinned", "needs", "running", "done-new", "done-old"],
  );
  assert.equal(treeRecent[0].projects[0].indicator, "needs_confirm");

  const treeName = runSidebarQuery({
    hosts,
    projects: [p1],
    workspaces: [wsDoneOld, wsDoneNew, wsRunning, wsPinned],
    prefs: { sort: "name", direction: "asc", runningFirst: false },
    queryText: "",
  });
  assert.deepEqual(
    treeName[0].projects[0].workspaceRefs.map((r) => r.id),
    ["pinned", "done-old", "running", "done-new"],
  );
});

test("multi-term search matches host label, project name, workspace branch, and empty projects", () => {
  const hosts = [
    { serverId: "h1", label: "公司-pc", status: "online" },
    { serverId: "h2", label: "家-pc", status: "online" },
  ];
  const p1 = makeProject("h1", "p1", "agent-evolver", "E:\\ai-workspace\\agent-evolver");
  const p2 = makeProject("h1", "p2", "unused-app", "E:\\ai-workspace\\unused-app");
  const p3 = makeProject("h2", "p3", "blog-site", "D:\\projects\\blog");

  const workspaces = [
    makeWorkspace("h1", p1, "ws1", { title: "修水位线", branch: "fix/watermark" }),
    makeWorkspace("h1", p1, "ws2", { title: "其他分支", branch: "main" }),
    makeWorkspace("h2", p3, "ws3", { title: "写文章", branch: "main" }),
  ];

  // Match by branch across project/host
  const byBranch = runSidebarQuery({
    hosts,
    projects: [p1, p2, p3],
    workspaces,
    prefs: defaultHostTreePreferences(),
    queryText: "公司 watermark",
  });
  assert.equal(byBranch.length, 1);
  assert.equal(byBranch[0].projects.length, 1);
  assert.deepEqual(
    byBranch[0].projects[0].workspaceRefs.map((r) => r.id),
    ["ws1"],
  );

  // Match empty project directly
  const byEmpty = runSidebarQuery({
    hosts,
    projects: [p1, p2, p3],
    workspaces,
    prefs: defaultHostTreePreferences(),
    queryText: "unused",
  });
  assert.equal(byEmpty.length, 1);
  assert.deepEqual(
    byEmpty[0].projects.map((p) => p.projectRef.id),
    ["p2"],
  );
  assert.equal(byEmpty[0].projects[0].workspaceRefs.length, 0);
});

test("preference helpers toggle collapse keys and flip sort direction cleanly", () => {
  const base = defaultHostTreePreferences();
  assert.deepEqual(toggleKey(["a"], "b"), ["a", "b"]);
  assert.deepEqual(toggleKey(["a", "b"], "a"), ["b"]);

  const flippedRecent = applyPreferenceChange(base, { type: "sort", value: "recent" });
  assert.equal(flippedRecent.direction, "asc");

  const switchedName = applyPreferenceChange(flippedRecent, { type: "sort", value: "name" });
  assert.equal(switchedName.sort, "name");
  assert.equal(switchedName.direction, "asc");

  const collapsedAll = applyPreferenceChange(base, {
    type: "setAllCollapsed",
    hostIds: ["h1"],
    projectKeys: ["p1"],
    collapsed: true,
  });
  assert.deepEqual(collapsedAll.collapsedHosts, ["h1"]);
  assert.deepEqual(collapsedAll.collapsedProjects, ["p1"]);

  assert.equal(decodeProjectGroupMeta("bad-json"), null);
});

test("supports viewMode switching, group collapsing, and schema defaults", () => {
  const legacyParsed = hostTreePreferencesSchema.parse({ sort: "name" });
  assert.equal(legacyParsed.viewMode, "host");
  assert.deepEqual(legacyParsed.collapsedGroups, []);

  const switched = applyPreferenceChange(legacyParsed, { type: "viewMode", value: "status" });
  assert.equal(switched.viewMode, "status");

  const collapsedOne = applyPreferenceChange(switched, { type: "toggleGroup", groupKey: "pinned" });
  assert.deepEqual(collapsedOne.collapsedGroups, ["pinned"]);
  const uncollapsedOne = applyPreferenceChange(collapsedOne, { type: "toggleGroup", groupKey: "pinned" });
  assert.deepEqual(uncollapsedOne.collapsedGroups, []);

  const collapsedAll = applyPreferenceChange(switched, {
    type: "setAllGroupsCollapsed",
    groupKeys: ["pinned", "status:running", "status:done", "pinned"],
    collapsed: true,
  });
  assert.deepEqual(collapsedAll.collapsedGroups, ["pinned", "status:running", "status:done"]);
  const expandedAll = applyPreferenceChange(collapsedAll, {
    type: "setAllGroupsCollapsed",
    groupKeys: [],
    collapsed: false,
  });
  assert.deepEqual(expandedAll.collapsedGroups, []);
});

test("builds cross-host top pinned refs and non-pinned status sections in fixed order", () => {
  const hosts = [
    { serverId: "h1", label: "公司-pc", status: "online" },
    { serverId: "h2", label: "家-pc", status: "online" },
  ];
  const p1 = makeProject("h1", "p1", "evolver");
  const p2 = makeProject("h2", "p2", "sidebar");

  const workspaces = [
    makeWorkspace("h1", p1, "pin-done", {
      title: "已完置顶",
      indicator: "done",
      pinnedAt: "2026-12-01T00:00:00Z",
      lastPromptAt: "2026-12-05T10:00:00Z",
    }),
    makeWorkspace("h2", p2, "pin-run", {
      title: "运行置顶",
      indicator: "running",
      pinnedAt: "2026-12-01T00:00:00Z",
      lastPromptAt: "2026-12-04T10:00:00Z",
    }),
    makeWorkspace("h1", p1, "pin-bg", {
      background: true,
      pinnedAt: "2026-12-01T00:00:00Z",
    }),
    makeWorkspace("h1", p1, "unpin-done", {
      title: "普通完成",
      indicator: "done",
      lastPromptAt: "2026-12-05T09:00:00Z",
    }),
    makeWorkspace("h2", p2, "unpin-needs", {
      title: "等待回复",
      indicator: "needs_input",
      lastPromptAt: "2026-12-05T08:00:00Z",
    }),
    makeWorkspace("h1", p1, "unpin-failed", {
      title: "执行失败",
      indicator: "failed",
      lastPromptAt: "2026-12-05T07:00:00Z",
    }),
  ];

  const prefs = { sort: "recent", direction: "desc", runningFirst: false, showBackgroundWorkspaces: false };
  const hostLabelMap = new Map(hosts.map((h) => [h.serverId, h.label]));
  const pinnedQuery = createCollectionQuery();
  const statusQuery = createCollectionQuery();

  const runSplit = (queryText) => {
    const terms = parseSearchTerms(queryText);
    const pinnedRefs = pinnedQuery(workspaces, {
      where: (ws) =>
        isVisibleWorkspace(ws, prefs) &&
        Boolean(ws.pinnedAt) &&
        matchesWorkspaceQuery(ws, hostLabelMap.get(ws.hostId) ?? ws.hostId, terms),
      orderBy: (a, b) => compareWorkspaceSnapshots(a, b, { ...prefs, runningFirst: true }),
    });
    const statusGroups = statusQuery(workspaces, {
      where: (ws) =>
        isVisibleWorkspace(ws, prefs) &&
        !ws.pinnedAt &&
        matchesWorkspaceQuery(ws, hostLabelMap.get(ws.hostId) ?? ws.hostId, terms),
      orderBy: (a, b) => compareWorkspaceSnapshots(a, b, prefs),
      groupBy: (ws) => ({ key: ws.indicator, title: ws.indicator }),
    });
    return { pinnedRefs, statusSections: assembleStatusSections({ statusGroups }) };
  };

  const full = runSplit("");
  assert.deepEqual(
    full.pinnedRefs.map((r) => r.id),
    ["pin-run", "pin-done"],
  );
  assert.deepEqual(
    full.statusSections.map((s) => ({
      indicator: s.indicator,
      groupKey: s.groupKey,
      label: s.label,
      ids: s.workspaceRefs.map((r) => r.id),
    })),
    [
      { indicator: "needs_confirm", groupKey: "status:needs_confirm", label: "待确认", ids: ["unpin-needs"] },
      { indicator: "error", groupKey: "status:error", label: "出错", ids: ["unpin-failed"] },
      { indicator: "done", groupKey: "status:done", label: "已完成", ids: ["unpin-done"] },
    ],
  );

  const filtered = runSplit("家-pc");
  assert.deepEqual(
    filtered.pinnedRefs.map((r) => r.id),
    ["pin-run"],
  );
  assert.deepEqual(
    filtered.statusSections.map((s) => s.indicator),
    ["needs_confirm"],
  );
});

test("R160 addendum 3 / R165: sums member unified SessionSummary objects per project/host and normalizes native severity for glyphs", () => {
  const hosts = [
    { serverId: "h1", label: "公司-pc", status: "online" },
    { serverId: "h2", label: "家-pc", status: "offline" },
  ];
  const p1 = makeProject("h1", "p1", "alpha");
  const p2 = makeProject("h1", "p2", "beta");
  const p3 = makeProject("h2", "p3", "empty");
  const ws1 = makeWorkspace("h1", p1, "ws1", { indicator: "running", pinnedAt: "2026-12-01T00:00:00Z" });
  const ws2 = makeWorkspace("h1", p1, "ws2", { indicator: "needs_input" });
  const ws3 = makeWorkspace("h1", p1, "ws3", { indicator: "done" });
  const hiddenBg = makeWorkspace("h1", p1, "ws-bg-active", { indicator: "running", background: true });
  const ws4 = makeWorkspace("h1", p2, "ws4", { indicator: "done", pinnedAt: "2026-12-02T00:00:00Z" });
  const ws5 = makeWorkspace("h1", p2, "ws5", { indicator: "attention" });
  const workspaces = [ws1, ws2, ws3, hiddenBg, ws4, ws5];
  const summary = (total, active, running, leadKind, idle) => ({ total, active, running, leadKind, state: leadKind ?? "done", idle });
  const summaries = new Map([
    [ws1.ref.key, summary(3, 2, 1, "running", 1)],
    [ws2.ref.key, summary(2, 1, 0, "needs_confirm", 1)],
    [ws3.ref.key, summary(4, 0, 0, null, 4)],
    [hiddenBg.ref.key, summary(99, 98, 98, "needs_confirm", 0)],
    [ws4.ref.key, summary(1, 0, 0, null, 1)],
    [ws5.ref.key, summary(2, 1, 0, "needs_review", 1)],
  ]);
  const fullTree = runSidebarQuery({
    hosts,
    projects: [p1, p2, p3],
    workspaces,
    prefs: defaultHostTreePreferences(),
    queryText: "",
    sessionSummaries: summaries,
  });

  const h1 = fullTree[0];
  assert.deepEqual(h1.sessionSummary, summary(12, 4, 1, "needs_confirm", 8), "host = sum of its member workspaces' displayed unified summaries");
  assert.equal("workspaceCount" in h1, false);
  assert.equal("activeCount" in h1, false);
  assert.equal("indicator" in h1, false, "workspace-glyph severity aggregation is not a header number anymore");
  const projAlpha = h1.projects.find((p) => p.projectRef.id === "p1");
  const projBeta = h1.projects.find((p) => p.projectRef.id === "p2");
  assert.deepEqual(projAlpha.sessionSummary, summary(9, 3, 1, "needs_confirm", 6), "alpha = ws1+ws2+ws3 only; hidden background workspace is excluded by existing membership rules");
  assert.equal(projAlpha.indicator, "needs_confirm", "project glyph normalizes native workspace status through the shared state machine");
  assert.deepEqual(projBeta.sessionSummary, summary(3, 1, 0, "needs_review", 2));
  assert.equal(projBeta.indicator, "needs_review");
  for (const project of h1.projects) {
    const rows = project.workspaceRefs.map((ref) => summaries.get(ref.key) ?? summary(0, 0, 0, null, 0));
    const summed = rows.reduce((acc, row) => ({
      total: acc.total + row.total,
      active: acc.active + row.active,
      running: acc.running + row.running,
      idle: acc.idle + row.idle,
    }), { total: 0, active: 0, running: 0, idle: 0 });
    assert.equal(project.sessionSummary.total, summed.total, "header total equals the sum of its member workspace rows");
    assert.equal(project.sessionSummary.active, summed.active, "header numerator equals the sum of its member workspace rows");
  }

  const h2 = fullTree[1];
  assert.deepEqual(h2.sessionSummary, summary(0, 0, 0, null, 0), "empty host has zero sessions, not a workspace number");
  assert.deepEqual(h2.projects[0].sessionSummary, summary(0, 0, 0, null, 0), "empty trailing project contributes zero sessions");
  assert.equal("activeCount" in h2.projects[0], false);

  // Search narrows membership first; header sums follow exactly the remaining member rows.
  const filteredTree = runSidebarQuery({
    hosts,
    projects: [p1, p2, p3],
    workspaces,
    prefs: defaultHostTreePreferences(),
    queryText: "beta",
    sessionSummaries: summaries,
  });
  assert.equal(filteredTree.length, 1);
  assert.deepEqual(filteredTree[0].sessionSummary, summary(3, 1, 0, "needs_review", 2), "beta only: ws4 done 0/1 + ws5 green needs_review 1/2");
  assert.equal(filteredTree[0].projects[0].workspaceRefs.length, 2);

  // Pinned and status groups are plain member subsets of the same projection: their sums reuse the same SessionSummary objects.
  const merged = createCollectionQuery()(workspaces, {
    where: (ws) => isVisibleWorkspace(ws, defaultHostTreePreferences()),
    orderBy: (a, b) => compareWorkspaceSnapshots(a, b, defaultHostTreePreferences()),
    groupBy: (ws) => workspaceGroupKeys(ws),
  });
  const views = partitionWorkspaceGroups(merged);
  assert.equal("activePinnedCount" in views, false);
  assert.equal("pinnedIndicator" in views, false);
  const pinnedMemberSummaries = views.pinnedRefs.map((ref) => summaries.get(ref.key));
  const pinnedTotal = pinnedMemberSummaries.reduce((acc, row) => ({ total: acc.total + row.total, active: acc.active + row.active }), { total: 0, active: 0 });
  assert.deepEqual(pinnedMemberSummaries.map((row) => row.total), [3, 1], "pinned = ws1 running 2/3 + ws4 done 0/1 → 2/4");
  assert.deepEqual(pinnedTotal, { total: 4, active: 2 });
  assert.equal(compareIndicatorSeverity(views.projectIndicatorGroups.find((g) => g.key === p1.ref.key).title, "needs_input"), 0);
});
test("text size preference defaults to auto, survives legacy or invalid documents, and scales from a 13px design base", () => {
  assert.equal(defaultHostTreePreferences().textSize, "auto");
  assert.equal(hostTreePreferencesSchema.parse({ viewMode: "status" }).textSize, "auto");
  assert.equal(hostTreePreferencesSchema.parse({ textSize: "huge" }).textSize, "auto");
  assert.equal(hostTreePreferencesSchema.parse({ textSize: "huge" }).viewMode, "host");
  // Legacy fixed tiers stay valid documents.
  assert.equal(hostTreePreferencesSchema.parse({ textSize: "standard" }).textSize, "standard");
  assert.deepEqual(TEXT_SIZE_OPTIONS.map((option) => option.base), [14, 13, 14, 16, 18, 20]);
  assert.equal(textScaleFor("small"), 1);
  assert.equal(Math.round(12 * textScaleFor("standard")), 13);
  assert.equal(Math.round(12 * textScaleFor("xlarge")), 17);
  // "auto" follows the host appearance base size; absent or invalid bases fall back to 14.
  assert.equal(textScaleFor("auto"), 14 / 13);
  assert.equal(textScaleFor("auto", 16), 16 / 13);
  assert.equal(textScaleFor("auto", 13), 1);
  assert.equal(textScaleFor("auto", 0), 14 / 13);
  assert.equal(textScaleFor("auto", Number.NaN), 14 / 13);
  // Fixed tiers ignore the host base size.
  assert.equal(textScaleFor("large", 20), 16 / 13);
  const current = defaultHostTreePreferences();
  const next = applyPreferenceChange(current, { type: "textSize", value: "large" });
  assert.equal(next.textSize, "large");
  assert.equal(applyPreferenceChange(next, { type: "textSize", value: "large" }), next);
  assert.equal(applyPreferenceChange(next, { type: "textSize", value: "auto" }).textSize, "auto");
});

test("color utilities parse hex and rgb/rgba inputs safely and detect dark surfaces", () => {
  assert.equal(isDarkColor("#111"), true);
  assert.equal(isDarkColor("#18181b"), true);
  assert.equal(isDarkColor("#18181bff"), true);
  assert.equal(isDarkColor("rgb(15, 23, 42)"), true);
  assert.equal(isDarkColor("rgba(255, 255, 255, 0.9)"), false);
  assert.equal(isDarkColor("#f8fafc"), false);
  assert.equal(isDarkColor("not-a-color"), false);

  assert.equal(withColorAlpha("#2563EB", 0.12, "#eee"), "rgba(37, 99, 235, 0.12)");
  assert.equal(withColorAlpha("#2563EBCC", 2, "#eee"), "rgba(37, 99, 235, 1)");
  assert.equal(withColorAlpha("rgb(10, 20, 30)", -0.5, "#eee"), "rgba(10, 20, 30, 0)");
  assert.equal(withColorAlpha("bad", 0.2, "transparent"), "transparent");
});

test("indicatorColor and indicatorVisual separate running blue from green accent and give each state a distinct glyph", () => {
  const lightGreenTheme = {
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
  const darkGreenTheme = {
    ...lightGreenTheme,
    surface0: "#111827",
    surface2: "#1f2937",
    border: "#374151",
    foreground: "#f9fafb",
    foregroundMuted: "#9ca3af",
  };

  assert.equal(indicatorColor("running", lightGreenTheme), "#2563EB");
  assert.equal(indicatorColor("running", darkGreenTheme), "#60A5FA");
  assert.notEqual(indicatorColor("running", lightGreenTheme), lightGreenTheme.accent);
  assert.notEqual(indicatorColor("running", lightGreenTheme), lightGreenTheme.statusSuccess);
  assert.notEqual(indicatorColor("running", lightGreenTheme), lightGreenTheme.foregroundMuted);

  // Waiting uses a dedicated calm cyan, distinct from every other state color.
  assert.equal(indicatorColor("waiting", lightGreenTheme), "#0E7490");
  assert.equal(indicatorColor("waiting", darkGreenTheme), "#22D3EE");
  for (const theme of [lightGreenTheme, darkGreenTheme]) {
    const waitingColor = indicatorColor("waiting", theme);
    for (const other of ["running", "needs_input", "failed", "attention", "done"]) {
      assert.notEqual(waitingColor, indicatorColor(other, theme));
    }
    assert.ok(parseRgbChannels(waitingColor), "waiting color must be parseable");
  }

  const states = ["running", "needs_input", "failed", "waiting", "attention", "done"];
  const visuals = states.map((s) => indicatorVisual(s, lightGreenTheme));
  assert.deepEqual(
    visuals.map((v) => v.glyphKind),
    ["spinner", "warning", "error", "waiting", "attention", "done"],
  );
  assert.equal(new Set(visuals.map((v) => v.glyphKind)).size, 6);

  for (const activeVisual of visuals.slice(0, 5)) {
    assert.equal(activeVisual.isActive, true);
    assert.equal(activeVisual.iconOpacity, 1);
    assert.ok(activeVisual.badgeBackground.startsWith("rgba("));
    assert.ok(activeVisual.badgeBorder.startsWith("rgba("));
    assert.ok(activeVisual.rowTint.startsWith("rgba("));
  }

  const doneVisual = visuals[5];
  assert.equal(doneVisual.isActive, false);
  assert.equal(doneVisual.badgeBackground, "transparent");
  assert.equal(doneVisual.badgeBorder, "transparent");
  assert.equal(doneVisual.rowTint, "transparent");
  assert.equal(doneVisual.iconOpacity, 0.45);
});

test("waiting indicator: severity order, runningFirst sort, status sections and visuals stay safe; unknown indicators fall back", () => {
  // Severity is a total order with waiting between running and attention; never NaN.
  const severityOrder = ["needs_input", "failed", "running", "waiting", "attention", "done"];
  for (let i = 0; i < severityOrder.length; i += 1) {
    for (let j = 0; j < severityOrder.length; j += 1) {
      const cmp = compareIndicatorSeverity(severityOrder[i], severityOrder[j]);
      assert.ok(Number.isFinite(cmp), `severity ${severityOrder[i]} vs ${severityOrder[j]}`);
      // compareIndicatorSeverity(left, right) = rank[right] - rank[left]:
      // a more severe left operand yields a negative result.
      assert.equal(Math.sign(cmp), Math.sign(i - j));
    }
  }
  // R165: status view has all six unified states in c-27 order; green needs_review is its own group.
  assert.deepEqual(STATUS_GROUP_ORDER, ["needs_confirm", "error", "running", "waiting", "needs_review", "done"]);

  const project = makeProject("h1", "p1", "P1");
  const waiting = makeWorkspace("h1", project, "w-waiting", { indicator: "waiting" });
  const running = makeWorkspace("h1", project, "w-running", { indicator: "running" });
  const done = makeWorkspace("h1", project, "w-done", { indicator: "done" });
  const prefs = { sort: "recent", direction: "desc", runningFirst: true };
  const sorted = [done, waiting, running].sort((a, b) => compareWorkspaceSnapshots(a, b, prefs));
  assert.deepEqual(sorted.map((ws) => ws.id), ["w-running", "w-waiting", "w-done"]);

  // An unknown future indicator must not produce NaN priorities in sorting.
  const unknown = makeWorkspace("h1", project, "w-unknown", { indicator: "future_state" });
  assert.ok(Number.isFinite(compareWorkspaceSnapshots(unknown, done, prefs)));
  assert.ok(Number.isFinite(compareWorkspaceSnapshots(unknown, waiting, prefs)));
  assert.ok(Number.isFinite(compareIndicatorSeverity("future_state", "done")));

  // Status grouping keeps waiting workspaces instead of dropping them.
  const sections = assembleStatusSections({
    statusGroups: [
      { key: "done", title: "done", color: null, items: [done.ref] },
      { key: "waiting", title: "waiting", color: null, items: [waiting.ref] },
    ],
  });
  assert.deepEqual(sections.map((section) => section.indicator), ["waiting", "done"]);
  assert.equal(sections[0].label, "等待中");
  assert.equal(sections[0].groupKey, "status:waiting");
  assert.deepEqual(sections[0].workspaceRefs, [waiting.ref]);

  // Visuals: waiting is active with its own glyph; unknown indicators stay legal.
  const theme = {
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
  const waitingVisual = indicatorVisual("waiting", theme);
  assert.equal(waitingVisual.glyphKind, "waiting");
  assert.equal(waitingVisual.label, "等待中");
  assert.equal(waitingVisual.isActive, true);
  assert.ok(waitingVisual.badgeBackground.startsWith("rgba("));
  assert.ok(waitingVisual.badgeBorder.startsWith("rgba("));
  assert.ok(waitingVisual.rowTint.startsWith("rgba("));
  const darkWaitingVisual = indicatorVisual("waiting", { ...theme, surface0: "#111827" });
  assert.equal(darkWaitingVisual.color, "#22D3EE");
  assert.ok(darkWaitingVisual.rowTint.startsWith("rgba("));

  const unknownVisual = indicatorVisual("future_state", theme);
  assert.equal(unknownVisual.color, theme.foregroundMuted);
  assert.equal(unknownVisual.indicator, "done", "unknown boundary indicator safely falls back to terminal done");
  assert.ok(unknownVisual.label.length > 0);
  assert.ok(["spinner", "warning", "error", "waiting", "attention", "done"].includes(unknownVisual.glyphKind));
  assert.equal(typeof unknownVisual.badgeBackground, "string");
  assert.equal(typeof unknownVisual.rowTint, "string");
  assert.deepEqual(resolveWorkspaceStatusDisplay({ indicator: "waiting" }), {
    badgeLabel: null,
    metaStatusLabel: null,
  }, "R160: the default 等待中 text badge gives way to the Clock glyph and session counts");
  assert.equal(resolveWorkspaceStatusDisplay({ indicator: "future_state" }).badgeLabel, null);

  // Native waiting sits between running and attention in the severity order,
  // without any client-side projection to elevate or downgrade it.
  assert.equal(Math.sign(compareIndicatorSeverity("waiting", "running")), 1);
  assert.equal(Math.sign(compareIndicatorSeverity("waiting", "attention")), -1);
  assert.equal(Math.sign(compareIndicatorSeverity("waiting", "done")), -1);
});

test("resolveWorkspaceStatusDisplay keeps only host custom labels and drops default status text (R160)", () => {
  assert.deepEqual(resolveWorkspaceStatusDisplay({ indicator: "running" }), {
    badgeLabel: null,
    metaStatusLabel: null,
  }, "default status labels are removed from the workspace row right side in favour of active/total counts");
  assert.deepEqual(
    resolveWorkspaceStatusDisplay({ indicator: "running", indicatorLabel: "正在执行构建" }),
    { badgeLabel: "正在执行构建", metaStatusLabel: null },
  );
  assert.deepEqual(
    resolveWorkspaceStatusDisplay({ indicator: "needs_confirm" }),
    { badgeLabel: null, metaStatusLabel: null },
  );
  assert.deepEqual(
    resolveWorkspaceStatusDisplay({ indicator: "needs_confirm", indicatorLabel: "待确认" }),
    { badgeLabel: null, metaStatusLabel: null },
    "a host label identical to the default name is not a custom label",
  );
  assert.deepEqual(
    resolveWorkspaceStatusDisplay({ indicator: "needs_confirm", indicatorLabel: "待审批命令" }),
    { badgeLabel: "待审批命令", metaStatusLabel: null },
  );
  assert.deepEqual(resolveWorkspaceStatusDisplay({ indicator: "done" }), {
    badgeLabel: null,
    metaStatusLabel: null,
  });
  assert.deepEqual(resolveWorkspaceStatusDisplay({ indicator: "done", showStatusFallback: true }), {
    badgeLabel: null,
    metaStatusLabel: null,
  }, "the old done fallback 已完成 text is no longer rendered; done stays on the glyph");
  assert.deepEqual(
    resolveWorkspaceStatusDisplay({ indicator: "done", indicatorLabel: "已停止" }),
    { badgeLabel: null, metaStatusLabel: "已停止" },
  );
  assert.deepEqual(
    resolveWorkspaceStatusDisplay({ indicator: "done", indicatorLabel: "已完成" }),
    { badgeLabel: null, metaStatusLabel: null },
  );
});

test("isVisibleWorkspace keeps background workspaces that host active agents even when switch is off", () => {
  const hosts = [{ serverId: "h1", label: "Host1", status: "online" }];
  const p1 = makeProject("h1", "p1", "repo");
  const ws = makeWorkspace("h1", p1, "ws-bg", { background: true });
  const prefsOff = { ...defaultHostTreePreferences(), showBackgroundWorkspaces: false };
  const prefsOn = { ...defaultHostTreePreferences(), showBackgroundWorkspaces: true };

  assert.equal(isVisibleWorkspace(ws, prefsOff, new Set()), false);
  assert.equal(isVisibleWorkspace(ws, prefsOn, new Set()), true);
  assert.equal(isVisibleWorkspace(ws, prefsOff, new Set([ws.ref.key])), true);
});

test("keeps workspaces whose projectRef is missing, using an unassigned fallback group", () => {
  const hosts = [{ serverId: "h1", label: "Host1", status: "online" }];
  const p1 = makeProject("h1", "p1", "repo");
  const ws = makeWorkspace("h1", p1, "ws-remote", { title: "Remote" });

  // Simulate projectRef not yet synced by omitting p1 from allProjectRefs but keeping workspace.
  const tree = runSidebarQuery({
    hosts,
    projects: [],
    workspaces: [ws],
    prefs: defaultHostTreePreferences(),
    queryText: "",
  });

  assert.equal(tree.length, 1);
  assert.equal(tree[0].projects.length, 1);
  const fallbackProject = tree[0].projects[0];
  assert.equal(fallbackProject.projectRef.id, "__unassigned__");
  assert.equal(fallbackProject.fallbackDisplayName, "未分组工作区（同步中）");
  assert.equal(fallbackProject.workspaceRefs.length, 1);
  assert.equal(fallbackProject.workspaceRefs[0].id, "ws-remote");
});

test("background workspace remains visible when showBackgroundWorkspaces is off but has active agent", () => {
  const hosts = [{ serverId: "h1", label: "Host1", status: "online" }];
  const p1 = makeProject("h1", "p1", "repo");
  const wsBg = makeWorkspace("h1", p1, "ws-bg", { background: true });
  const wsNormal = makeWorkspace("h1", p1, "ws-normal");

  const tree = runSidebarQuery({
    hosts,
    projects: [p1],
    workspaces: [wsBg, wsNormal],
    prefs: { ...defaultHostTreePreferences(), showBackgroundWorkspaces: false },
    activeWorkspaceKeys: [wsBg.ref.key],
    queryText: "",
  });

  assert.equal(tree[0].projects[0].workspaceRefs.length, 2);
  assert.deepEqual(
    tree[0].projects[0].workspaceRefs.map((r) => r.id),
    ["ws-bg", "ws-normal"],
  );
});

test("native waiting drives runningFirst sorting and project indicator aggregation", () => {
  const hosts = [
    { serverId: "h1", label: "Host1", status: "online" },
    { serverId: "h2", label: "Host2", status: "online" },
  ];
  const p1 = makeProject("h1", "p1", "alpha");
  const p2 = makeProject("h1", "p2", "beta");
  const p3 = makeProject("h2", "p3", "gamma");
  const workspaces = [
    makeWorkspace("h1", p1, "w-waiting", { indicator: "waiting", lastPromptAt: "2026-12-05T00:00:00Z" }),
    makeWorkspace("h1", p1, "w-done", { indicator: "done", lastPromptAt: "2026-12-04T00:00:00Z" }),
    makeWorkspace("h1", p2, "w-running", { indicator: "running", lastPromptAt: "2026-12-03T00:00:00Z" }),
    makeWorkspace("h2", p3, "w-waiting-2", { indicator: "waiting", lastPromptAt: "2026-12-02T00:00:00Z" }),
  ];

  const tree = runSidebarQuery({
    hosts,
    projects: [p1, p2, p3],
    workspaces,
    prefs: { ...defaultHostTreePreferences(), sort: "recent", direction: "desc", runningFirst: true },
    queryText: "",
  });

  const h1 = tree.find((section) => section.host.serverId === "h1");
  const h2 = tree.find((section) => section.host.serverId === "h2");
  assert.ok(h1 && h2);
  // The project keeps its native waiting indicator; there is no per-host indicator/count field anymore.
  assert.equal(h1.projects.find((p) => p.projectRef.id === "p1").indicator, "waiting");
  assert.equal(h1.projects.find((p) => p.projectRef.id === "p2").indicator, "running");
  assert.equal(h2.projects[0].indicator, "waiting");
  assert.equal("indicator" in h1, false);
  assert.deepEqual(h1.sessionSummary, { total: 0, active: 0, running: 0, leadKind: null, state: "done", idle: 0 });

  // runningFirst ranks running above waiting; a project's projects stay grouped.
  const alpha = h1.projects.find((p) => p.projectRef.id === "p1");
  assert.deepEqual(alpha.workspaceRefs.map((r) => r.id), ["w-waiting", "w-done"]);

  const prefs = { ...defaultHostTreePreferences(), sort: "recent", direction: "desc", runningFirst: true };
  const order = ["attention", "waiting", "running", "done"]
    .map((indicator, index) => makeWorkspace("h1", p1, `order-${index}`, { indicator }))
    .sort((a, b) => compareWorkspaceSnapshots(a, b, prefs));
  assert.deepEqual(order.map((ws) => ws.indicator), ["running", "waiting", "attention", "done"]);
  assert.ok(compareIndicatorSeverity("waiting", "attention") < 0);
  assert.ok(compareIndicatorSeverity("running", "waiting") < 0);
});

test("assembleHostTree aggregates native waiting from project group metadata without overrides", () => {
  const hosts = [{ serverId: "h1", label: "Host1", status: "online" }];
  const p1 = makeProject("h1", "p1", "repo");
  const waiting = makeWorkspace("h1", p1, "ws-waiting", { indicator: "waiting" });
  const done = makeWorkspace("h1", p1, "ws-done", { indicator: "done" });

  const tree = assembleHostTree({
    hosts,
    allProjectRefs: [p1.ref],
    matchingProjectRefs: [p1.ref],
    workspaceGroups: [
      { key: p1.ref.key, title: encodeProjectGroupMeta(waiting), color: null, items: [waiting.ref] },
      { key: p1.ref.key, title: encodeProjectGroupMeta(done), color: null, items: [done.ref] },
    ],
    searchTerms: [],
  });

  assert.equal(tree.length, 1);
  assert.equal(tree[0].projects[0].indicator, "waiting");
  assert.deepEqual(tree[0].sessionSummary, { total: 0, active: 0, running: 0, leadKind: null, state: "done", idle: 0 }, "no workspace count fallback: without session summaries the header has zero sessions");
});

test("encodeProjectGroupMeta always carries the workspace's native indicator", () => {
  const p1 = makeProject("h1", "p1", "repo");
  const ws = makeWorkspace("h1", p1, "ws1", { indicator: "waiting" });
  assert.equal(decodeProjectGroupMeta(encodeProjectGroupMeta(ws)).indicator, "waiting");
  ws.indicator = "done";
  assert.equal(decodeProjectGroupMeta(encodeProjectGroupMeta(ws)).indicator, "done");
});

test("summarizeActiveAgents counts running agents and waiting workspaces without double counting", () => {
  const scope = new Set(["ws-r", "ws-w", "ws-idle"]);
  const summary = summarizeActiveAgents({
    runningWorkspaceKeys: ["ws-r", "ws-r", "ws-outside"],
    waitingWorkspaceKeys: ["ws-w", "ws-r", "ws-outside"],
    scopeWorkspaceKeys: scope,
  });
  assert.deepEqual(summary, { running: 2, waiting: 1, total: 3 });

  // A waiting workspace that still has a running agent is already covered by it.
  assert.deepEqual(
    summarizeActiveAgents({
      runningWorkspaceKeys: ["ws-w"],
      waitingWorkspaceKeys: ["ws-w"],
      scopeWorkspaceKeys: scope,
    }),
    { running: 1, waiting: 0, total: 1 },
  );

  // Nothing active in scope: no warning line is shown.
  assert.deepEqual(
    summarizeActiveAgents({
      runningWorkspaceKeys: ["ws-outside"],
      waitingWorkspaceKeys: [],
      scopeWorkspaceKeys: scope,
    }),
    { running: 0, waiting: 0, total: 0 },
  );
});

// ---------------------------------------------------------------------------
// Projectless workspaces (Paseo 0.21.4: project / projectId / projectDisplayName
// / projectRootPath may be null) and the unassigned active-count regression.
// ---------------------------------------------------------------------------

/** A synced workspace that genuinely has no project (0.21.4 null fields). */
function makeProjectlessWorkspace(hostId, id, opts = {}) {
  const base = makeWorkspace(hostId, makeProject(hostId, "__none__", ""), id, opts);
  return {
    ...base,
    project: null,
    projectId: null,
    projectDisplayName: null,
    projectRootPath: null,
    directory: opts.directory ?? `/free/${id}`,
    projectKind: "directory",
    kind: "directory",
  };
}

function mergedViews(workspaces, prefs) {
  const merged = createCollectionQuery()(workspaces, {
    where: (ws) => isVisibleWorkspace(ws, prefs),
    orderBy: (a, b) => compareWorkspaceSnapshots(a, b, prefs),
    groupBy: (ws) => workspaceGroupKeys(ws),
  });
  return partitionWorkspaceGroups(merged);
}

test("workspaceProjectRef and workspaceGroupKeys never dereference a null project", () => {
  const free = makeProjectlessWorkspace("h1", "ws-free", { indicator: "running" });
  assert.equal(workspaceProjectRef(free), null);
  assert.deepEqual(workspaceGroupKeys(free), [
    { key: "project:__projectless__:h1", title: encodeProjectGroupMeta(free) },
    { key: "status:running", title: "running" },
    { key: "active-project:__projectless__:h1:running", title: "running" },
  ]);

  const pinnedDone = makeProjectlessWorkspace("h1", "ws-pin", {
    indicator: "done",
    pinnedAt: "2026-12-02T00:00:00Z",
  });
  assert.deepEqual(workspaceGroupKeys(pinnedDone), [
    { key: "project:__projectless__:h1", title: encodeProjectGroupMeta(pinnedDone) },
    { key: "pinned", title: "done" },
  ]);

  const pinnedActive = makeProjectlessWorkspace("h2", "ws-pin-active", {
    indicator: "needs_input",
    pinnedAt: "2026-12-02T00:00:00Z",
  });
  assert.deepEqual(workspaceGroupKeys(pinnedActive), [
    { key: "project:__projectless__:h2", title: encodeProjectGroupMeta(pinnedActive) },
    { key: "pinned", title: "needs_confirm" },
    { key: "active-project:__projectless__:h2:needs_confirm", title: "needs_confirm" },
  ]);

  // Regular workspaces keep the exact pre-0.21.4 keys.
  const p1 = makeProject("h1", "p1", "repo");
  const normal = makeWorkspace("h1", p1, "ws-normal", { indicator: "running" });
  assert.equal(workspaceProjectRef(normal), p1.ref);
  assert.deepEqual(workspaceGroupKeys(normal), [
    { key: `project:${p1.ref.key}`, title: encodeProjectGroupMeta(normal) },
    { key: "status:running", title: "running" },
    { key: `active-project:${p1.ref.key}:running`, title: "running" },
  ]);
});

test("matchesWorkspaceQuery tolerates null project fields and searches the directory", () => {
  const free = makeProjectlessWorkspace("h1", "ws-free", {
    directory: "E:\\ai-workspace\\solo-dir",
  });
  assert.equal(matchesWorkspaceQuery(free, "主机一", parseSearchTerms("solo-dir")), true);
  assert.equal(matchesWorkspaceQuery(free, "主机一", parseSearchTerms("主机一")), true);
  assert.equal(matchesWorkspaceQuery(free, "主机一", parseSearchTerms("ws-free")), true);
  assert.equal(matchesWorkspaceQuery(free, "主机一", parseSearchTerms("不存在")), false);
  // Null fields must not stringify into a matchable "null".
  assert.equal(matchesWorkspaceQuery(free, "主机一", parseSearchTerms("null")), false);
});

test("assembleHostTree groups projectless workspaces per host under the fixed 独立工作区 label", () => {
  const hosts = [
    { serverId: "h1", label: "主机一", status: "online" },
    { serverId: "h2", label: "主机二", status: "online" },
  ];
  const p1 = makeProject("h1", "p1", "repo");
  const workspaces = [
    makeWorkspace("h1", p1, "ws-p", { indicator: "done" }),
    makeProjectlessWorkspace("h1", "ws-f1", { indicator: "running" }),
    makeProjectlessWorkspace("h1", "ws-f2", { indicator: "done" }),
    makeProjectlessWorkspace("h2", "ws-f3", { indicator: "needs_input" }),
  ];
  const prefs = defaultHostTreePreferences();
  const views = mergedViews(workspaces, prefs);
  const tree = assembleHostTree({
    hosts,
    allProjectRefs: [p1.ref],
    matchingProjectRefs: [p1.ref],
    workspaceGroups: views.workspaceGroups,
    projectIndicatorGroups: views.projectIndicatorGroups,
    searchTerms: [],
  });

  const h1 = tree.find((section) => section.host.serverId === "h1");
  const free = h1.projects.find((section) => section.kind === "projectless");
  assert.ok(free, "the projectless group exists");
  assert.equal(free.fallbackDisplayName, PROJECTLESS_GROUP_LABEL);
  assert.equal(free.projectRef.key, "__projectless__:h1");
  assert.equal(free.projectRef.hostId, "h1");
  assert.deepEqual(free.workspaceRefs.map((ref) => ref.id).sort(), ["ws-f1", "ws-f2"]);
  assert.deepEqual(free.sessionSummary, { total: 0, active: 0, running: 0, leadKind: null, state: "done", idle: 0 });
  assert.equal(free.indicator, "running");
  // Projectless workspaces never mix into the unassigned syncing placeholder.
  assert.equal(h1.projects.some((section) => section.kind === "unassigned"), false);
  const real = h1.projects.find((section) => section.kind === "project");
  assert.equal(real.projectRef.id, "p1");
  assert.equal(h1.projects.reduce((count, section) => count + section.workspaceRefs.length, 0), 3);
  assert.deepEqual(h1.sessionSummary, { total: 0, active: 0, running: 0, leadKind: null, state: "done", idle: 0 });

  const h2 = tree.find((section) => section.host.serverId === "h2");
  assert.equal(h2.projects.length, 1);
  assert.equal(h2.projects[0].kind, "projectless");
  assert.equal(h2.projects[0].projectRef.key, "__projectless__:h2");
  assert.equal(h2.projects[0].indicator, "needs_confirm");
  assert.deepEqual(h2.projects[0].sessionSummary, { total: 0, active: 0, running: 0, leadKind: null, state: "done", idle: 0 });
});

test("projectless groups fall back to group metadata when no indicator groups are supplied", () => {
  const hosts = [{ serverId: "h1", label: "主机一", status: "online" }];
  const waiting = makeProjectlessWorkspace("h1", "ws-waiting", { indicator: "waiting" });
  const tree = assembleHostTree({
    hosts,
    allProjectRefs: [],
    matchingProjectRefs: [],
    workspaceGroups: [
      { key: "__projectless__:h1", title: encodeProjectGroupMeta(waiting), color: null, items: [waiting.ref] },
    ],
    searchTerms: [],
  });
  assert.equal(tree[0].projects[0].kind, "projectless");
  assert.equal(tree[0].projects[0].indicator, "waiting");
  assert.deepEqual(tree[0].projects[0].sessionSummary, { total: 0, active: 0, running: 0, leadKind: null, state: "done", idle: 0 });
  assert.equal("indicator" in tree[0], false);
});

test("unassigned placeholder groups keep native severity from the ORIGINAL project key and session sums from member rows", () => {
  const hosts = [{ serverId: "h1", label: "主机一", status: "online" }];
  const p1 = makeProject("h1", "p1", "repo");
  const running = makeWorkspace("h1", p1, "ws-run", { indicator: "running" });
  const done = makeWorkspace("h1", p1, "ws-done", { indicator: "done" });

  // The project list has not synced yet (no refs), but the active-indicator
  // groups already arrive keyed by the original project key.
  const tree = assembleHostTree({
    hosts,
    allProjectRefs: [],
    matchingProjectRefs: [],
    workspaceGroups: [
      { key: p1.ref.key, title: encodeProjectGroupMeta(running), color: null, items: [running.ref, done.ref] },
    ],
    projectIndicatorGroups: [
      { key: p1.ref.key, title: "running", color: null, items: [running.ref] },
    ],
    searchTerms: [],
  });

  const placeholder = tree[0].projects[0];
  assert.equal(placeholder.kind, "unassigned");
  assert.equal(placeholder.projectRef.id, "__unassigned__");
  assert.equal(placeholder.fallbackDisplayName, "未分组工作区（同步中）");
  assert.deepEqual(placeholder.sessionSummary, { total: 0, active: 0, running: 0, leadKind: null, state: "done", idle: 0 });
  assert.equal(placeholder.indicator, "running");
  assert.deepEqual(tree[0].sessionSummary, { total: 0, active: 0, running: 0, leadKind: null, state: "done", idle: 0 });
});
