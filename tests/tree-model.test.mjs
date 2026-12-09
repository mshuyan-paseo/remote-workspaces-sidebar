import assert from "node:assert/strict";
import test from "node:test";
import { createCollectionQuery } from "../node_modules/@getpaseo/plugin/dist/client/query.js";
import {
  applyPreferenceChange,
  defaultHostTreePreferences,
  hostTreePreferencesSchema,
  TEXT_SIZE_OPTIONS,
  textScaleFor,
  toggleKey,
} from "../shared/preferences.ts";
import {
  agentSnapshotToActiveCrossHostIndicator,
  agentSnapshotToIndicator,
  assembleHostTree,
  assembleStatusSections,
  compareIndicatorSeverity,
  compareWorkspaceSnapshots,
  decodeAgentLineageEntries,
  decodeAgentLineageMeta,
  decodeProjectGroupMeta,
  deriveCrossHostRelationships,
  deriveCrossHostRelationshipsFromAgents,
  deriveWorkspaceAgentActivity,
  deriveWorkspaceAgentActivityFromAgents,
  encodeAgentLineageMeta,
  encodeProjectGroupMeta,
  formatWorkspaceAgentsButtonText,
  indicatorColor,
  indicatorVisual,
  isActiveWorkspace,
  isDarkColor,
  isVisibleWorkspace,
  matchesProjectQuery,
  matchesWorkspaceQuery,
  mergeWorkspaceIndicator,
  parseSearchTerms,
  resolveWorkspaceStatusDisplay,
  summarizeCrossHostCollabByWorkspace,
  withColorAlpha,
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

function makeAgent(hostId, id, workspace, opts = {}) {
  return {
    ref: { kind: "agent", key: `${hostId}:agent:${id}`, hostId, id },
    hostId,
    workspace: workspace.ref,
    parentAgent: null,
    id,
    workspaceId: workspace.id,
    provider: "default",
    status: opts.status ?? "running",
    backgroundWork: opts.backgroundWork ?? { count: 0 },
    background: opts.background ?? false,
    createdAt: opts.createdAt ?? "2026-12-01T00:00:00Z",
    updatedAt: opts.updatedAt ?? "2026-12-01T00:00:00Z",
    lastActivityAt: opts.lastActivityAt ?? "2026-12-01T00:00:00Z",
    title: opts.title ?? null,
    cwd: "/",
    model: null,
    currentModeId: null,
    thinkingOptionId: null,
    requiresAttention: opts.requiresAttention ?? false,
    attentionReason: opts.attentionReason ?? null,
    parentAgentId: opts.parentAgentId ?? null,
    labels: opts.labels ?? {},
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
  assert.equal(tree[0].workspaceCount, 1);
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

  assert.equal(tree[0].workspaceCount, 1);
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
  assert.equal(treeRecent[0].projects[0].indicator, "needs_input");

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
      { indicator: "needs_input", groupKey: "status:needs_input", label: "等待输入", ids: ["unpin-needs"] },
      { indicator: "failed", groupKey: "status:failed", label: "失败", ids: ["unpin-failed"] },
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
    ["needs_input"],
  );
});

test("aggregates active counts and highest severity per project, host, and pinned section", () => {
  const hosts = [
    { serverId: "h1", label: "公司-pc", status: "online" },
    { serverId: "h2", label: "家-pc", status: "offline" },
  ];
  const p1 = makeProject("h1", "p1", "alpha");
  const p2 = makeProject("h1", "p2", "beta");
  const p3 = makeProject("h2", "p3", "empty");

  const workspaces = [
    makeWorkspace("h1", p1, "ws1", { indicator: "running", pinnedAt: "2026-12-01T00:00:00Z" }),
    makeWorkspace("h1", p1, "ws2", { indicator: "needs_input" }),
    makeWorkspace("h1", p1, "ws3", { indicator: "done" }),
    makeWorkspace("h1", p1, "ws-bg-active", { indicator: "running", background: true }),
    makeWorkspace("h1", p2, "ws4", { indicator: "done", pinnedAt: "2026-12-02T00:00:00Z" }),
    makeWorkspace("h1", p2, "ws5", { indicator: "attention" }),
  ];

  const fullTree = runSidebarQuery({
    hosts,
    projects: [p1, p2, p3],
    workspaces,
    prefs: defaultHostTreePreferences(),
    queryText: "",
  });

  const h1 = fullTree[0];
  assert.equal(h1.workspaceCount, 5);
  assert.equal(h1.activeCount, 3);
  assert.equal(h1.indicator, "needs_input");

  const projAlpha = h1.projects.find((p) => p.projectRef.id === "p1");
  const projBeta = h1.projects.find((p) => p.projectRef.id === "p2");
  assert.equal(projAlpha.workspaceRefs.length, 3);
  assert.equal(projAlpha.activeCount, 2);
  assert.equal(projAlpha.indicator, "needs_input");
  assert.equal(projBeta.workspaceRefs.length, 2);
  assert.equal(projBeta.activeCount, 1);
  assert.equal(projBeta.indicator, "attention");

  const h2 = fullTree[1];
  assert.equal(h2.workspaceCount, 0);
  assert.equal(h2.activeCount, 0);
  assert.equal(h2.indicator, "done");
  assert.equal(h2.projects[0].activeCount, 0);

  // Search narrows both workspaceCount and activeCount consistently.
  const filteredTree = runSidebarQuery({
    hosts,
    projects: [p1, p2, p3],
    workspaces,
    prefs: defaultHostTreePreferences(),
    queryText: "beta",
  });
  assert.equal(filteredTree.length, 1);
  assert.equal(filteredTree[0].workspaceCount, 2);
  assert.equal(filteredTree[0].activeCount, 1);
  assert.equal(filteredTree[0].indicator, "attention");

  // Pinned active group counts only active pinned workspaces.
  const activePinnedQuery = createCollectionQuery();
  const activePinnedGroups = activePinnedQuery(workspaces, {
    where: (ws) => isVisibleWorkspace(ws, defaultHostTreePreferences()) && Boolean(ws.pinnedAt) && isActiveWorkspace(ws),
    orderBy: (a, b) => compareIndicatorSeverity(a.indicator, b.indicator),
    groupBy: (ws) => ({ key: "pinned", title: ws.indicator }),
  });
  assert.equal(activePinnedGroups[0]?.items.length ?? 0, 1);
  assert.equal(activePinnedGroups[0]?.title, "running");
});

test("text size preference defaults to standard, survives legacy or invalid documents, and scales from a 13px design base", () => {
  assert.equal(defaultHostTreePreferences().textSize, "standard");
  assert.equal(hostTreePreferencesSchema.parse({ viewMode: "status" }).textSize, "standard");
  assert.equal(hostTreePreferencesSchema.parse({ textSize: "huge" }).textSize, "standard");
  assert.equal(hostTreePreferencesSchema.parse({ textSize: "huge" }).viewMode, "host");
  assert.deepEqual(TEXT_SIZE_OPTIONS.map((option) => option.base), [13, 14, 16, 18, 20]);
  assert.equal(textScaleFor("small"), 1);
  assert.equal(Math.round(12 * textScaleFor("standard")), 13);
  assert.equal(Math.round(12 * textScaleFor("xlarge")), 17);
  const current = defaultHostTreePreferences();
  const next = applyPreferenceChange(current, { type: "textSize", value: "large" });
  assert.equal(next.textSize, "large");
  assert.equal(applyPreferenceChange(next, { type: "textSize", value: "large" }), next);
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

  const states = ["running", "needs_input", "failed", "attention", "done"];
  const visuals = states.map((s) => indicatorVisual(s, lightGreenTheme));
  assert.deepEqual(
    visuals.map((v) => v.glyphKind),
    ["spinner", "warning", "error", "attention", "done"],
  );
  assert.equal(new Set(visuals.map((v) => v.glyphKind)).size, 5);

  for (const activeVisual of visuals.slice(0, 4)) {
    assert.equal(activeVisual.isActive, true);
    assert.equal(activeVisual.iconOpacity, 1);
    assert.ok(activeVisual.badgeBackground.startsWith("rgba("));
    assert.ok(activeVisual.badgeBorder.startsWith("rgba("));
    assert.ok(activeVisual.rowTint.startsWith("rgba("));
  }

  const doneVisual = visuals[4];
  assert.equal(doneVisual.isActive, false);
  assert.equal(doneVisual.badgeBackground, "transparent");
  assert.equal(doneVisual.badgeBorder, "transparent");
  assert.equal(doneVisual.rowTint, "transparent");
  assert.equal(doneVisual.iconOpacity, 0.45);
});

test("resolveWorkspaceStatusDisplay avoids duplicate meta labels and handles status-group redundancy", () => {
  assert.deepEqual(resolveWorkspaceStatusDisplay({ indicator: "running" }), {
    badgeLabel: "运行中",
    metaStatusLabel: null,
  });
  assert.deepEqual(
    resolveWorkspaceStatusDisplay({ indicator: "running", indicatorLabel: "正在执行构建", showStatusFallback: true }),
    { badgeLabel: "正在执行构建", metaStatusLabel: null },
  );
  assert.deepEqual(
    resolveWorkspaceStatusDisplay({ indicator: "needs_input", hideRedundantBadge: true }),
    { badgeLabel: null, metaStatusLabel: null },
  );
  assert.deepEqual(
    resolveWorkspaceStatusDisplay({ indicator: "needs_input", indicatorLabel: "等待输入", hideRedundantBadge: true }),
    { badgeLabel: null, metaStatusLabel: null },
  );
  assert.deepEqual(
    resolveWorkspaceStatusDisplay({ indicator: "needs_input", indicatorLabel: "待审批命令", hideRedundantBadge: true }),
    { badgeLabel: "待审批命令", metaStatusLabel: null },
  );
  assert.deepEqual(resolveWorkspaceStatusDisplay({ indicator: "done" }), {
    badgeLabel: null,
    metaStatusLabel: null,
  });
  assert.deepEqual(resolveWorkspaceStatusDisplay({ indicator: "done", showStatusFallback: true }), {
    badgeLabel: null,
    metaStatusLabel: "已完成",
  });
  assert.deepEqual(
    resolveWorkspaceStatusDisplay({ indicator: "done", indicatorLabel: "已停止", showStatusFallback: false }),
    { badgeLabel: null, metaStatusLabel: "已停止" },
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

test("summarizeCrossHostCollabByWorkspace counts and picks the most severe indicator", () => {
  const p1 = makeProject("h1", "p1", "repo");
  const ws = makeWorkspace("h1", p1, "ws1");
  const localAgent = makeAgent("h1", "agent-local", ws, { status: "running" });

  // Parent on a different host via label.
  const crossLabel = makeAgent("h1", "agent-cross-label", ws, {
    status: "running",
    labels: { "paseo.parent-server-id": "h2" },
  });

  // Parent id not in local active set, waiting for permission.
  const crossParent = makeAgent("h1", "agent-cross-parent", ws, {
    status: "idle",
    requiresAttention: true,
    attentionReason: "permission",
    parentAgentId: "agent-on-another-host",
  });

  const localAgentIdsByHost = new Map([["h1", new Set([localAgent.id])]]);
  const summary = summarizeCrossHostCollabByWorkspace(
    [localAgent, crossLabel, crossParent],
    localAgentIdsByHost,
  );

  assert.equal(summary.size, 1);
  const wsSummary = summary.get(ws.ref.key);
  assert.equal(wsSummary.count, 2);
  assert.equal(wsSummary.indicator, "needs_input");
  assert.equal(wsSummary.agentRef.id, "agent-cross-parent");
});

test("cross-host collab summary does not overcount when parent is local", () => {
  const p1 = makeProject("h1", "p1", "repo");
  const ws = makeWorkspace("h1", p1, "ws1");
  const localAgent = makeAgent("h1", "agent-local", ws, { status: "running" });
  const childAgent = makeAgent("h1", "agent-child", ws, {
    status: "running",
    parentAgentId: localAgent.id,
  });

  const localAgentIdsByHost = new Map([["h1", new Set([localAgent.id])]]);
  const summary = summarizeCrossHostCollabByWorkspace(
    [localAgent, childAgent],
    localAgentIdsByHost,
  );

  assert.equal(summary.size, 0);
});

test("assembleHostTree aggregates cross-host collab counts into projects and hosts", () => {
  const hosts = [{ serverId: "h1", label: "Host1", status: "online" }];
  const p1 = makeProject("h1", "p1", "repo");
  const ws = makeWorkspace("h1", p1, "ws1");
  const crossAgent = makeAgent("h1", "agent-cross", ws, {
    status: "error",
    labels: { "paseo.parent-server-id": "h2" },
  });
  const collabByWorkspace = summarizeCrossHostCollabByWorkspace([crossAgent], new Map());

  const tree = assembleHostTree({
    hosts,
    allProjectRefs: [p1.ref],
    matchingProjectRefs: [p1.ref],
    workspaceGroups: [
      { key: p1.ref.key, title: encodeProjectGroupMeta(ws), items: [ws.ref] },
    ],
    crossHostCollabByWorkspace: collabByWorkspace,
    searchTerms: [],
  });

  assert.equal(tree.length, 1);
  assert.equal(tree[0].crossHostCollabCount, 1);
  assert.equal(tree[0].projects[0].crossHostCollabCount, 1);
  assert.equal(tree[0].projects[0].indicator, "failed");
  assert.equal(tree[0].indicator, "failed");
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

  assert.equal(tree[0].workspaceCount, 2);
  assert.deepEqual(
    tree[0].projects[0].workspaceRefs.map((r) => r.id),
    ["ws-bg", "ws-normal"],
  );
});

// --- Cross-host status feedback (cross-host-status-notify dispatch) ---

function makeCrossHostPair({ parentIndicator = "done", childOpts = {} } = {}) {
  const pA = makeProject("hA", "pA", "main-repo");
  const pB = makeProject("hB", "pB", "worker-repo");
  const wsParent = makeWorkspace("hA", pA, "ws-parent", { indicator: parentIndicator });
  const wsChild = makeWorkspace("hB", pB, "ws-child", { indicator: "done" });
  const parent = makeAgent("hA", "agent-parent", wsParent, { status: "idle" });
  const child = makeAgent("hB", "agent-child", wsChild, {
    status: "running",
    parentAgentId: "agent-parent",
    labels: { "paseo.parent-server-id": "hA" },
    ...childOpts,
  });
  return { pA, pB, wsParent, wsChild, parent, child };
}

test("agent indicators treat live background work as running and only active states feed cross-host", () => {
  const p1 = makeProject("h1", "p1", "repo");
  const ws = makeWorkspace("h1", p1, "ws1");
  const mk = (id, opts) => makeAgent("h1", id, ws, opts);

  assert.equal(agentSnapshotToIndicator(mk("bg", { status: "idle", backgroundWork: { count: 2 } })), "running");
  assert.equal(agentSnapshotToIndicator(mk("init", { status: "initializing" })), "running");
  assert.equal(agentSnapshotToIndicator(mk("idle", { status: "idle" })), "done");

  assert.equal(
    agentSnapshotToActiveCrossHostIndicator(mk("perm", { status: "idle", requiresAttention: true, attentionReason: "permission" })),
    "needs_input",
  );
  assert.equal(agentSnapshotToActiveCrossHostIndicator(mk("run", { status: "running" })), "running");
  assert.equal(agentSnapshotToActiveCrossHostIndicator(mk("init", { status: "initializing" })), "running");
  assert.equal(agentSnapshotToActiveCrossHostIndicator(mk("bg", { status: "idle", backgroundWork: { count: 1 } })), "running");
  for (const status of ["idle", "closed", "error"]) {
    assert.equal(
      agentSnapshotToActiveCrossHostIndicator(mk(`fin-${status}`, { status, requiresAttention: true, attentionReason: "finished" })),
      null,
    );
  }
  assert.equal(
    agentSnapshotToActiveCrossHostIndicator(mk("err", { status: "error", requiresAttention: true, attentionReason: "error" })),
    null,
  );
  assert.equal(agentSnapshotToActiveCrossHostIndicator(mk("plain-idle", { status: "idle" })), null);
});

test("agent lineage metadata round-trips, prefers explicit parent id, and falls back to labels", () => {
  const p1 = makeProject("h1", "p1", "repo");
  const ws = makeWorkspace("h1", p1, "ws1");
  const agent = makeAgent("h1", "child", ws, {
    status: "running",
    title: "  子任务  ",
    labels: { "paseo.parent-agent-id": "parent-1", "paseo.parent-server-id": "h2" },
  });
  assert.deepEqual(decodeAgentLineageMeta(encodeAgentLineageMeta(agent)), {
    workspaceKey: ws.ref.key,
    parentAgentId: "parent-1",
    parentServerId: "h2",
    indicator: "running",
    activeIndicator: "running",
    title: "子任务",
    workspaceId: "ws1",
    background: false,
    lastActivityAt: Date.parse("2026-12-01T00:00:00Z"),
  });

  const explicit = makeAgent("h1", "child2", ws, {
    status: "idle",
    parentAgentId: "explicit-parent",
    labels: { "paseo.parent-agent-id": "label-parent" },
  });
  assert.equal(decodeAgentLineageMeta(encodeAgentLineageMeta(explicit)).parentAgentId, "explicit-parent");

  const finished = makeAgent("h1", "child3", ws, {
    status: "idle",
    requiresAttention: true,
    attentionReason: "finished",
  });
  const finishedMeta = decodeAgentLineageMeta(encodeAgentLineageMeta(finished));
  assert.equal(finishedMeta.indicator, "attention");
  assert.equal(finishedMeta.activeIndicator, null);

  assert.equal(decodeAgentLineageMeta(null), null);
  assert.equal(decodeAgentLineageMeta("not-json"), null);
  assert.equal(decodeAgentLineageMeta(JSON.stringify({ workspaceKey: 123 })), null);
  assert.equal(decodeAgentLineageMeta(JSON.stringify({ workspaceKey: "k", indicator: "bogus" })), null);
});

test("mergeWorkspaceIndicator elevates done/attention but never downgrades failed/needs_input", () => {
  assert.equal(mergeWorkspaceIndicator("done", "running"), "running");
  assert.equal(mergeWorkspaceIndicator("attention", "running"), "running");
  assert.equal(mergeWorkspaceIndicator("done", "needs_input"), "needs_input");
  assert.equal(mergeWorkspaceIndicator("attention", "needs_input"), "needs_input");
  assert.equal(mergeWorkspaceIndicator("failed", "running"), "failed");
  assert.equal(mergeWorkspaceIndicator("needs_input", "running"), "needs_input");
  assert.equal(mergeWorkspaceIndicator("running", "running"), "running");
  assert.equal(mergeWorkspaceIndicator("failed", "needs_input"), "needs_input");
  assert.equal(mergeWorkspaceIndicator("done"), "done");
  assert.equal(mergeWorkspaceIndicator("done", null), "done");
});

test("active cross-host descendants elevate done and attention ancestor workspaces to running", () => {
  for (const parentIndicator of ["done", "attention"]) {
    for (const childOpts of [
      { status: "running" },
      { status: "initializing" },
      { status: "idle", backgroundWork: { count: 2 } },
    ]) {
      const { wsParent, parent, child } = makeCrossHostPair({ parentIndicator, childOpts });
      const rel = deriveCrossHostRelationshipsFromAgents([parent, child]);
      const activity = rel.parentActivityByWorkspace.get(wsParent.ref.key);
      assert.ok(activity, `expected activity for ${parentIndicator} parent + ${childOpts.status} child`);
      assert.equal(activity.count, 1);
      assert.equal(activity.indicator, "running");
      assert.equal(activity.agentRef.id, "agent-child");
      assert.equal(activity.children[0].hostId, "hB");
      assert.equal(activity.children[0].agentId, "agent-child");
      assert.equal(mergeWorkspaceIndicator(wsParent.indicator, activity.indicator), "running");
      const byAgent = rel.parentActivityByAgent.get("hA:agent-parent");
      assert.ok(byAgent);
      assert.equal(byAgent.count, 1);
      assert.equal(byAgent.agentRef.id, "agent-child");
    }
  }
});

test("failed or needs_input ancestor workspaces are not downgraded by running descendants", () => {
  for (const parentIndicator of ["failed", "needs_input"]) {
    const { wsParent, parent, child } = makeCrossHostPair({ parentIndicator });
    const rel = deriveCrossHostRelationshipsFromAgents([parent, child]);
    const activity = rel.parentActivityByWorkspace.get(wsParent.ref.key);
    assert.ok(activity);
    assert.equal(activity.indicator, "running");
    assert.equal(mergeWorkspaceIndicator(wsParent.indicator, activity.indicator), parentIndicator);
  }
});

test("permission-waiting cross-host child elevates a done ancestor to needs_input", () => {
  const { wsParent, parent, child } = makeCrossHostPair({
    childOpts: { status: "idle", requiresAttention: true, attentionReason: "permission" },
  });
  const rel = deriveCrossHostRelationshipsFromAgents([parent, child]);
  const activity = rel.parentActivityByWorkspace.get(wsParent.ref.key);
  assert.ok(activity);
  assert.equal(activity.indicator, "needs_input");
  assert.equal(activity.agentRef.id, "agent-child");
  assert.equal(mergeWorkspaceIndicator(wsParent.indicator, activity.indicator), "needs_input");
});

test("finished, idle, closed, or error cross-host children never keep ancestors running", () => {
  const terminalOpts = [
    { status: "idle" },
    { status: "closed" },
    { status: "error" },
    { status: "idle", requiresAttention: true, attentionReason: "finished" },
    { status: "closed", requiresAttention: true, attentionReason: "finished" },
    { status: "error", requiresAttention: true, attentionReason: "error" },
  ];
  for (const childOpts of terminalOpts) {
    const { wsParent, parent, child } = makeCrossHostPair({ childOpts });
    const rel = deriveCrossHostRelationshipsFromAgents([parent, child]);
    assert.equal(rel.parentActivityByWorkspace.size, 0);
    assert.equal(rel.parentActivityByAgent.size, 0);
    assert.equal(
      mergeWorkspaceIndicator(wsParent.indicator, rel.parentActivityByWorkspace.get(wsParent.ref.key)?.indicator),
      "done",
    );
  }
});

test("multi-hop lineage feeds the top ancestor across hosts even through an idle intermediate", () => {
  const pA = makeProject("hA", "pA", "main-repo");
  const pB = makeProject("hB", "pB", "worker-repo");
  const wsA = makeWorkspace("hA", pA, "ws-a", { indicator: "done" });
  const wsB = makeWorkspace("hB", pB, "ws-b", { indicator: "done" });
  const agentA = makeAgent("hA", "agent-a", wsA, { status: "idle" });
  const agentB = makeAgent("hB", "agent-b", wsB, {
    status: "idle",
    parentAgentId: "agent-a",
    labels: { "paseo.parent-server-id": "hA" },
  });
  const agentC = makeAgent("hB", "agent-c", wsB, { status: "running", parentAgentId: "agent-b" });

  const rel = deriveCrossHostRelationshipsFromAgents([agentA, agentB, agentC]);
  const activity = rel.parentActivityByWorkspace.get(wsA.ref.key);
  assert.ok(activity);
  assert.equal(activity.count, 1);
  assert.equal(activity.indicator, "running");
  assert.equal(activity.agentRef.id, "agent-c");
  assert.ok(rel.parentActivityByAgent.get("hA:agent-a"));
  // The intermediate sits on the same host as the running grandchild: no cross-host feed there.
  assert.equal(rel.parentActivityByWorkspace.has(wsB.ref.key), false);
  assert.equal(rel.parentActivityByAgent.has("hB:agent-b"), false);
});

test("offline host snapshots do not lock ancestor workspaces into running", () => {
  const { wsParent, parent, child } = makeCrossHostPair();
  const agents = [parent, child];
  const onlyParentOnline = deriveCrossHostRelationshipsFromAgents(agents, new Set(["hA"]));
  assert.equal(onlyParentOnline.parentActivityByWorkspace.size, 0);
  const noneOnline = deriveCrossHostRelationshipsFromAgents(agents, new Set());
  assert.equal(noneOnline.parentActivityByWorkspace.size, 0);
  const bothOnline = deriveCrossHostRelationshipsFromAgents(agents, new Set(["hA", "hB"]));
  assert.equal(bothOnline.parentActivityByWorkspace.get(wsParent.ref.key)?.indicator, "running");
  const noFilter = deriveCrossHostRelationshipsFromAgents(agents);
  assert.equal(noFilter.parentActivityByWorkspace.get(wsParent.ref.key)?.indicator, "running");
});

test("cyclic parent references terminate and still feed the cross-host ancestor", () => {
  const pA = makeProject("hA", "pA", "repo-a");
  const pB = makeProject("hB", "pB", "repo-b");
  const wsA = makeWorkspace("hA", pA, "ws-a");
  const wsB = makeWorkspace("hB", pB, "ws-b");
  const x = makeAgent("hA", "agent-x", wsA, {
    status: "running",
    parentAgentId: "agent-y",
    labels: { "paseo.parent-server-id": "hB" },
  });
  const y = makeAgent("hB", "agent-y", wsB, {
    status: "idle",
    parentAgentId: "agent-x",
    labels: { "paseo.parent-server-id": "hA" },
  });
  const rel = deriveCrossHostRelationshipsFromAgents([x, y]);
  assert.equal(rel.parentActivityByWorkspace.get(wsB.ref.key)?.count, 1);
  assert.equal(rel.parentActivityByAgent.get("hB:agent-y")?.count, 1);
  assert.equal(rel.parentActivityByWorkspace.has(wsA.ref.key), false);

  const self = makeAgent("hA", "agent-self", wsA, { status: "running", parentAgentId: "agent-self" });
  const selfRel = deriveCrossHostRelationshipsFromAgents([self]);
  assert.equal(selfRel.parentActivityByWorkspace.size, 0);
});

test("parent activity sorts needs_input children first and picks them as representative", () => {
  const { wsParent, wsChild, parent, child } = makeCrossHostPair();
  const pC = makeProject("hC", "pC", "repo-c");
  const wsC = makeWorkspace("hC", pC, "ws-c");
  const permChild = makeAgent("hC", "agent-perm", wsC, {
    status: "idle",
    requiresAttention: true,
    attentionReason: "permission",
    parentAgentId: "agent-parent",
    labels: { "paseo.parent-server-id": "hA" },
    title: "等待审批",
  });
  const anotherRunning = makeAgent("hB", "agent-aaa", wsChild, {
    status: "running",
    parentAgentId: "agent-parent",
    labels: { "paseo.parent-server-id": "hA" },
  });

  const rel = deriveCrossHostRelationshipsFromAgents([parent, child, permChild, anotherRunning]);
  const activity = rel.parentActivityByWorkspace.get(wsParent.ref.key);
  assert.equal(activity.count, 3);
  assert.equal(activity.indicator, "needs_input");
  assert.equal(activity.agentRef.id, "agent-perm");
  assert.deepEqual(activity.children.map((c) => c.indicator), ["needs_input", "running", "running"]);
  assert.equal(activity.children[0].title, "等待审批");
  // Severity ties break by hostId then agentId.
  assert.deepEqual(activity.children.slice(1).map((c) => c.agentId), ["agent-aaa", "agent-child"]);
});

test("workspace activity dedupes a descendant that crosses two ancestors in one workspace", () => {
  const pA = makeProject("hA", "pA", "repo");
  const wsA = makeWorkspace("hA", pA, "ws-a");
  const top = makeAgent("hA", "agent-top", wsA, { status: "idle" });
  const mid = makeAgent("hA", "agent-mid", wsA, { status: "idle", parentAgentId: "agent-top" });
  const pB = makeProject("hB", "pB", "repo-b");
  const wsB = makeWorkspace("hB", pB, "ws-b");
  const leaf = makeAgent("hB", "agent-leaf", wsB, {
    status: "running",
    parentAgentId: "agent-mid",
    labels: { "paseo.parent-server-id": "hA" },
  });
  const rel = deriveCrossHostRelationshipsFromAgents([top, mid, leaf]);
  const activity = rel.parentActivityByWorkspace.get(wsA.ref.key);
  assert.equal(activity.count, 1);
  assert.equal(rel.parentActivityByAgent.get("hA:agent-top").count, 1);
  assert.equal(rel.parentActivityByAgent.get("hA:agent-mid").count, 1);
});

test("deriveCrossHostRelationships keeps collab semantics and workspace membership", () => {
  const p1 = makeProject("h1", "p1", "repo");
  const ws = makeWorkspace("h1", p1, "ws1");
  const localParent = makeAgent("h1", "local-parent", ws, { status: "idle" });
  const localChild = makeAgent("h1", "local-child", ws, { status: "running", parentAgentId: "local-parent" });
  const crossAgent = makeAgent("h1", "cross-agent", ws, {
    status: "error",
    labels: { "paseo.parent-server-id": "h2" },
  });
  const agents = [localParent, localChild, crossAgent];
  const rel = deriveCrossHostRelationshipsFromAgents(agents);
  assert.equal(rel.workspacesWithAgents.has(ws.ref.key), true);
  const legacy = summarizeCrossHostCollabByWorkspace(
    agents,
    new Map([["h1", new Set(["local-parent", "local-child", "cross-agent"])]]),
  );
  assert.deepEqual(rel.crossHostCollabByWorkspace, legacy);
  assert.equal(rel.crossHostCollabByWorkspace.get(ws.ref.key).count, 1);
  assert.equal(rel.crossHostCollabByWorkspace.get(ws.ref.key).indicator, "failed");
  // Same-host descendants do not feed parent activity.
  assert.equal(rel.parentActivityByWorkspace.size, 0);
});

test("decodeAgentLineageEntries reconstructs entries from one-agent-per-group projections", () => {
  const { parent, child } = makeCrossHostPair();
  const groups = [parent, child].map((a) => ({
    key: `${a.hostId}:${a.id}`,
    title: encodeAgentLineageMeta(a),
    color: null,
    items: [a.ref],
  }));
  const entries = decodeAgentLineageEntries(groups);
  assert.equal(entries.length, 2);
  const relFromEntries = deriveCrossHostRelationships(entries);
  const relFromAgents = deriveCrossHostRelationshipsFromAgents([parent, child]);
  assert.deepEqual(relFromEntries.parentActivityByWorkspace, relFromAgents.parentActivityByWorkspace);
  assert.deepEqual(relFromEntries.parentActivityByAgent, relFromAgents.parentActivityByAgent);
  assert.equal(
    decodeAgentLineageEntries([{ key: "k", title: "oops", color: null, items: [parent.ref] }]).length,
    0,
  );
});

test("encodeProjectGroupMeta carries the effective indicator when provided", () => {
  const p1 = makeProject("h1", "p1", "repo");
  const ws = makeWorkspace("h1", p1, "ws1", { indicator: "done" });
  assert.equal(decodeProjectGroupMeta(encodeProjectGroupMeta(ws)).indicator, "done");
  assert.equal(decodeProjectGroupMeta(encodeProjectGroupMeta(ws, "running")).indicator, "running");
});

test("status view moves cross-host-active parent into running and runningFirst sorts it before done", () => {
  const hosts = [
    { serverId: "hA", label: "主控", status: "online" },
    { serverId: "hB", label: "公司-pc", status: "online" },
  ];
  const pA = makeProject("hA", "pA", "main-repo");
  const pB = makeProject("hB", "pB", "worker-repo");
  const wsParent = makeWorkspace("hA", pA, "ws-parent", {
    indicator: "done",
    lastPromptAt: "2026-12-01T00:00:00Z",
  });
  const wsPlainDone = makeWorkspace("hA", pA, "ws-plain", {
    indicator: "done",
    lastPromptAt: "2026-12-05T00:00:00Z",
  });
  const wsChild = makeWorkspace("hB", pB, "ws-child", {
    indicator: "running",
    lastPromptAt: "2026-12-06T00:00:00Z",
  });
  const parent = makeAgent("hA", "agent-parent", wsParent, { status: "idle" });
  const child = makeAgent("hB", "agent-child", wsChild, {
    status: "running",
    parentAgentId: "agent-parent",
    labels: { "paseo.parent-server-id": "hA" },
  });
  const rel = deriveCrossHostRelationshipsFromAgents([parent, child], new Set(["hA", "hB"]));
  const resolveIndicator = (ws) =>
    mergeWorkspaceIndicator(ws.indicator, rel.parentActivityByWorkspace.get(ws.ref.key)?.indicator);
  const prefs = { ...defaultHostTreePreferences(), sort: "recent", direction: "desc", runningFirst: false };
  const workspaces = [wsParent, wsPlainDone, wsChild];

  const statusQuery = createCollectionQuery();
  const statusGroups = statusQuery(workspaces, {
    where: (ws) => isVisibleWorkspace(ws, prefs) && !ws.pinnedAt,
    orderBy: (a, b) => compareWorkspaceSnapshots(a, b, prefs, resolveIndicator),
    groupBy: (ws) => ({ key: resolveIndicator(ws), title: resolveIndicator(ws) }),
  });
  const sections = assembleStatusSections({ statusGroups });
  const running = sections.find((s) => s.indicator === "running");
  const done = sections.find((s) => s.indicator === "done");
  assert.deepEqual(running.workspaceRefs.map((r) => r.id).sort(), ["ws-child", "ws-parent"]);
  assert.deepEqual(done.workspaceRefs.map((r) => r.id), ["ws-plain"]);

  const runningFirstQuery = createCollectionQuery();
  const ordered = runningFirstQuery(workspaces, {
    orderBy: (a, b) =>
      compareWorkspaceSnapshots(a, b, { ...prefs, runningFirst: true }, resolveIndicator),
  });
  assert.deepEqual(ordered.map((r) => r.id), ["ws-child", "ws-parent", "ws-plain"]);
});

test("pinned active groups include cross-host-activated pinned workspaces", () => {
  const { wsParent, parent, child } = makeCrossHostPair();
  wsParent.pinnedAt = "2026-12-01T00:00:00Z";
  const rel = deriveCrossHostRelationshipsFromAgents([parent, child]);
  const resolveIndicator = (ws) =>
    mergeWorkspaceIndicator(ws.indicator, rel.parentActivityByWorkspace.get(ws.ref.key)?.indicator);
  const prefs = defaultHostTreePreferences();
  const pinnedQuery = createCollectionQuery();
  const activePinnedGroups = pinnedQuery([wsParent], {
    where: (ws) =>
      isVisibleWorkspace(ws, prefs) && Boolean(ws.pinnedAt) && resolveIndicator(ws) !== "done",
    orderBy: (a, b) => compareIndicatorSeverity(resolveIndicator(a), resolveIndicator(b)),
    groupBy: (ws) => ({ key: "pinned", title: resolveIndicator(ws) }),
  });
  assert.equal(activePinnedGroups[0]?.items.length, 1);
  assert.equal(activePinnedGroups[0]?.title, "running");
});

test("assembleHostTree counts cross-host-activated workspaces exactly once", () => {
  const hosts = [{ serverId: "hA", label: "主控", status: "online" }];
  const pA = makeProject("hA", "pA", "main-repo");
  const pB = makeProject("hB", "pB", "worker-repo");
  const wsParent = makeWorkspace("hA", pA, "ws-parent", { indicator: "done" });
  const wsPlainDone = makeWorkspace("hA", pA, "ws-plain", { indicator: "done" });
  const wsChild = makeWorkspace("hB", pB, "ws-child", { indicator: "running" });
  const parent = makeAgent("hA", "agent-parent", wsParent, { status: "idle" });
  const child = makeAgent("hB", "agent-child", wsChild, {
    status: "running",
    parentAgentId: "agent-parent",
    labels: { "paseo.parent-server-id": "hA" },
  });
  const rel = deriveCrossHostRelationshipsFromAgents([parent, child], new Set(["hA", "hB"]));
  const resolveIndicator = (ws) =>
    mergeWorkspaceIndicator(ws.indicator, rel.parentActivityByWorkspace.get(ws.ref.key)?.indicator);
  const prefs = defaultHostTreePreferences();

  const wsQuery = createCollectionQuery();
  const workspaceGroups = wsQuery([wsParent, wsPlainDone], {
    where: (ws) => isVisibleWorkspace(ws, prefs),
    orderBy: (a, b) => compareWorkspaceSnapshots(a, b, prefs, resolveIndicator),
    groupBy: (ws) => ({
      key: ws.project.key,
      title: encodeProjectGroupMeta(ws, resolveIndicator(ws)),
    }),
  });
  const indicatorQuery = createCollectionQuery();
  const projectIndicatorGroups = indicatorQuery([wsParent, wsPlainDone], {
    where: (ws) => isVisibleWorkspace(ws, prefs) && resolveIndicator(ws) !== "done",
    orderBy: (a, b) => compareIndicatorSeverity(resolveIndicator(a), resolveIndicator(b)),
    groupBy: (ws) => ({ key: ws.project.key, title: resolveIndicator(ws) }),
  });

  const tree = assembleHostTree({
    hosts,
    allProjectRefs: [pA.ref],
    matchingProjectRefs: [pA.ref],
    workspaceGroups,
    projectIndicatorGroups,
    crossHostCollabByWorkspace: rel.crossHostCollabByWorkspace,
    parentActivityByWorkspace: rel.parentActivityByWorkspace,
    searchTerms: [],
  });
  assert.equal(tree.length, 1);
  assert.equal(tree[0].workspaceCount, 2);
  assert.equal(tree[0].activeCount, 1);
  assert.equal(tree[0].indicator, "running");
  assert.equal(tree[0].projects[0].activeCount, 1);
  assert.equal(tree[0].projects[0].indicator, "running");
});

// --- Workspace session & subagent header-button overview (v0.6.0 dispatch) ---

function makeOverviewScenario() {
  const pA = makeProject("hA", "pA", "main-repo");
  const pB = makeProject("hB", "pB", "worker-repo");
  const wsA = makeWorkspace("hA", pA, "ws-a");
  const wsB = makeWorkspace("hB", pB, "ws-b");
  return { pA, pB, wsA, wsB };
}

function overviewOf(agents, hostId, workspaceId, onlineHostIds) {
  return deriveWorkspaceAgentActivityFromAgents({ agents, hostId, workspaceId, onlineHostIds });
}

test("overview: empty workspace yields zero counts, null subagent indicator, done effective", () => {
  const { wsB } = makeOverviewScenario();
  const empty = overviewOf([], "hA", "ws-a");
  assert.deepEqual(empty, {
    sessions: [],
    totalSessionCount: 0,
    activeSubagentCount: 0,
    crossHostSubagentCount: 0,
    localSubagentCount: 0,
    activeSessionCount: 0,
    subagentIndicator: null,
    effectiveIndicator: "done",
  });

  // Agents living in another workspace must not leak into this overview.
  const elsewhere = makeAgent("hA", "agent-elsewhere", wsB, { status: "running" });
  const stillEmpty = overviewOf([elsewhere], "hA", "ws-a");
  assert.equal(stillEmpty.totalSessionCount, 0);
  assert.equal(stillEmpty.activeSubagentCount, 0);
  assert.equal(stillEmpty.effectiveIndicator, "done");
});

test("overview: lone top-level sessions keep their own indicator across all five states", () => {
  const { wsA } = makeOverviewScenario();
  const cases = [
    { opts: { status: "idle" }, own: "done" },
    { opts: { status: "running" }, own: "running" },
    { opts: { status: "error" }, own: "failed" },
    { opts: { status: "idle", requiresAttention: true, attentionReason: "finished" }, own: "attention" },
    { opts: { status: "idle", requiresAttention: true, attentionReason: "permission" }, own: "needs_input" },
  ];
  for (const { opts, own } of cases) {
    const agent = makeAgent("hA", "agent-solo", wsA, opts);
    const overview = overviewOf([agent], "hA", "ws-a");
    assert.equal(overview.totalSessionCount, 1);
    const session = overview.sessions[0];
    assert.equal(session.agentId, "agent-solo");
    assert.deepEqual(session.activeChildren, []);
    assert.equal(session.ownIndicator, own);
    assert.equal(session.childrenIndicator, null);
    assert.equal(session.effectiveIndicator, own);
    assert.equal(session.localActiveCount, 0);
    assert.equal(session.crossHostActiveCount, 0);
    assert.equal(session.isDelegatedFromOtherHost, false);
    assert.equal(overview.activeSubagentCount, 0);
    assert.equal(overview.subagentIndicator, null);
    assert.equal(overview.effectiveIndicator, own);
    assert.equal(overview.activeSessionCount, own === "running" || own === "needs_input" ? 1 : 0);
  }
});

test("overview: same-workspace child folds into its parent instead of listing twice", () => {
  const { wsA } = makeOverviewScenario();
  const parent = makeAgent("hA", "agent-parent", wsA, { status: "running", title: "主会话" });
  const child = makeAgent("hA", "agent-child", wsA, {
    status: "running",
    parentAgentId: "agent-parent",
    title: "本地子任务",
  });
  const overview = overviewOf([parent, child], "hA", "ws-a");
  assert.equal(overview.totalSessionCount, 1);
  const session = overview.sessions[0];
  assert.equal(session.agentId, "agent-parent");
  assert.equal(session.activeChildren.length, 1);
  assert.equal(session.activeChildren[0].agentId, "agent-child");
  assert.equal(session.activeChildren[0].isCrossHost, false);
  assert.equal(session.activeChildren[0].workspaceId, "ws-a");
  assert.equal(session.localActiveCount, 1);
  assert.equal(session.crossHostActiveCount, 0);
  assert.equal(session.childrenIndicator, "running");
  assert.equal(overview.activeSubagentCount, 1);
  assert.equal(overview.localSubagentCount, 1);
  assert.equal(overview.crossHostSubagentCount, 0);
  assert.equal(overview.subagentIndicator, "running");

  // An idle parent is elevated to running by its local active child.
  const idleParent = makeAgent("hA", "agent-parent", wsA, { status: "idle" });
  const elevated = overviewOf([idleParent, child], "hA", "ws-a");
  assert.equal(elevated.sessions[0].ownIndicator, "done");
  assert.equal(elevated.sessions[0].effectiveIndicator, "running");

  // A needs_input local child also folds in and wins severity.
  const permChild = makeAgent("hA", "agent-perm", wsA, {
    status: "idle",
    requiresAttention: true,
    attentionReason: "permission",
    parentAgentId: "agent-parent",
  });
  const mixed = overviewOf([parent, child, permChild], "hA", "ws-a");
  assert.equal(mixed.totalSessionCount, 1);
  assert.equal(mixed.sessions[0].activeChildren.length, 2);
  assert.equal(mixed.sessions[0].activeChildren[0].agentId, "agent-perm");
  assert.equal(mixed.sessions[0].effectiveIndicator, "needs_input");
  assert.equal(mixed.subagentIndicator, "needs_input");
});

test("overview: cross-host direct child elevates an idle parent and is flagged cross-host", () => {
  const { wsA, wsB } = makeOverviewScenario();
  const parent = makeAgent("hA", "agent-parent", wsA, { status: "idle" });
  const child = makeAgent("hB", "agent-child", wsB, {
    status: "running",
    parentAgentId: "agent-parent",
    labels: { "paseo.parent-server-id": "hA" },
    title: "跨主机子任务",
  });
  const overview = overviewOf([parent, child], "hA", "ws-a");
  assert.equal(overview.totalSessionCount, 1);
  const session = overview.sessions[0];
  assert.equal(session.ownIndicator, "done");
  assert.equal(session.effectiveIndicator, "running");
  assert.equal(session.childrenIndicator, "running");
  assert.equal(session.crossHostActiveCount, 1);
  assert.equal(session.localActiveCount, 0);
  assert.equal(session.activeChildren[0].isCrossHost, true);
  assert.equal(session.activeChildren[0].hostId, "hB");
  assert.equal(session.activeChildren[0].title, "跨主机子任务");
  assert.equal(overview.activeSubagentCount, 1);
  assert.equal(overview.crossHostSubagentCount, 1);
  assert.equal(overview.localSubagentCount, 0);
  assert.equal(overview.subagentIndicator, "running");
  assert.equal(overview.effectiveIndicator, "running");
  assert.equal(overview.activeSessionCount, 1);

  // The child's own workspace overview lists the child as a delegated top-level session.
  const childSide = overviewOf([parent, child], "hB", "ws-b");
  assert.equal(childSide.totalSessionCount, 1);
  assert.equal(childSide.sessions[0].agentId, "agent-child");
  assert.equal(childSide.sessions[0].isDelegatedFromOtherHost, true);
  assert.deepEqual(childSide.sessions[0].activeChildren, []);
});

test("overview: multi-hop cross-host chains penetrate idle intermediates and other workspaces", () => {
  const { pB, wsA, wsB } = makeOverviewScenario();
  const wsD = makeWorkspace("hB", pB, "ws-d");
  const agentA = makeAgent("hA", "agent-a", wsA, { status: "idle", title: "主会话 A" });
  const agentB = makeAgent("hB", "agent-b", wsB, {
    status: "idle",
    parentAgentId: "agent-a",
    labels: { "paseo.parent-server-id": "hA" },
  });
  const agentC = makeAgent("hB", "agent-c", wsB, { status: "running", parentAgentId: "agent-b" });
  const agentD = makeAgent("hB", "agent-d", wsD, { status: "running", parentAgentId: "agent-b" });
  const agents = [agentA, agentB, agentC, agentD];

  const top = overviewOf(agents, "hA", "ws-a");
  assert.equal(top.totalSessionCount, 1);
  assert.equal(top.sessions[0].agentId, "agent-a");
  assert.deepEqual(
    top.sessions[0].activeChildren.map((c) => c.agentId).sort(),
    ["agent-c", "agent-d"],
  );
  assert.ok(top.sessions[0].activeChildren.every((c) => c.isCrossHost));
  assert.equal(top.sessions[0].crossHostActiveCount, 2);
  assert.equal(top.activeSubagentCount, 2);
  assert.equal(top.crossHostSubagentCount, 2);
  assert.equal(top.localSubagentCount, 0);
  assert.equal(top.effectiveIndicator, "running");

  // The intermediate's own workspace sees both of its local children (C in ws-b, D in ws-d:
  // descendant aggregation follows lineage, not the descendant's workspace); B is delegated from hA.
  const mid = overviewOf(agents, "hB", "ws-b");
  assert.equal(mid.totalSessionCount, 1);
  assert.equal(mid.sessions[0].agentId, "agent-b");
  assert.equal(mid.sessions[0].isDelegatedFromOtherHost, true);
  assert.deepEqual(mid.sessions[0].activeChildren.map((c) => c.agentId), ["agent-c", "agent-d"]);
  assert.ok(mid.sessions[0].activeChildren.every((c) => !c.isCrossHost));
  assert.equal(mid.sessions[0].localActiveCount, 2);
  assert.equal(mid.activeSubagentCount, 2);

  // The sibling workspace sees only D.
  const sibling = overviewOf(agents, "hB", "ws-d");
  assert.equal(sibling.totalSessionCount, 1);
  assert.equal(sibling.sessions[0].agentId, "agent-d");
  assert.deepEqual(sibling.sessions[0].activeChildren, []);
});

test("overview: failed parent is never downgraded by a running cross-host child", () => {
  const { wsA, wsB } = makeOverviewScenario();
  const parent = makeAgent("hA", "agent-parent", wsA, { status: "error" });
  const child = makeAgent("hB", "agent-child", wsB, {
    status: "running",
    parentAgentId: "agent-parent",
    labels: { "paseo.parent-server-id": "hA" },
  });
  const overview = overviewOf([parent, child], "hA", "ws-a");
  const session = overview.sessions[0];
  assert.equal(session.ownIndicator, "failed");
  assert.equal(session.effectiveIndicator, "failed");
  assert.equal(session.childrenIndicator, "running");
  assert.equal(session.activeChildren.length, 1);
  assert.equal(overview.subagentIndicator, "running");
  assert.equal(overview.activeSubagentCount, 1);
  assert.equal(overview.effectiveIndicator, "failed");
  // failed is not an "active session" for the running/needs_input counter.
  assert.equal(overview.activeSessionCount, 0);
});

test("overview: needs_input outranks running and failed everywhere", () => {
  const { wsA, wsB } = makeOverviewScenario();
  const parent = makeAgent("hA", "agent-parent", wsA, { status: "error" });
  const runningChild = makeAgent("hB", "agent-run", wsB, {
    status: "running",
    parentAgentId: "agent-parent",
    labels: { "paseo.parent-server-id": "hA" },
  });
  const permChild = makeAgent("hB", "agent-perm", wsB, {
    status: "idle",
    requiresAttention: true,
    attentionReason: "permission",
    parentAgentId: "agent-parent",
    labels: { "paseo.parent-server-id": "hA" },
  });
  const overview = overviewOf([parent, runningChild, permChild], "hA", "ws-a");
  const session = overview.sessions[0];
  assert.equal(session.effectiveIndicator, "needs_input");
  assert.equal(session.childrenIndicator, "needs_input");
  assert.deepEqual(session.activeChildren.map((c) => c.indicator), ["needs_input", "running"]);
  assert.equal(overview.subagentIndicator, "needs_input");
  assert.equal(overview.effectiveIndicator, "needs_input");
  assert.equal(overview.activeSessionCount, 1);
});

test("overview: offline hosts' stale active descendants are ignored when onlineHostIds is given", () => {
  const { wsA, wsB } = makeOverviewScenario();
  const parent = makeAgent("hA", "agent-parent", wsA, { status: "idle" });
  const child = makeAgent("hB", "agent-child", wsB, {
    status: "running",
    parentAgentId: "agent-parent",
    labels: { "paseo.parent-server-id": "hA" },
  });
  const agents = [parent, child];
  const onlyParentOnline = overviewOf(agents, "hA", "ws-a", new Set(["hA"]));
  assert.equal(onlyParentOnline.activeSubagentCount, 0);
  assert.equal(onlyParentOnline.sessions[0].effectiveIndicator, "done");
  assert.deepEqual(onlyParentOnline.sessions[0].activeChildren, []);
  const noneOnline = overviewOf(agents, "hA", "ws-a", new Set());
  assert.equal(noneOnline.activeSubagentCount, 0);
  const bothOnline = overviewOf(agents, "hA", "ws-a", new Set(["hA", "hB"]));
  assert.equal(bothOnline.activeSubagentCount, 1);
  const noFilter = overviewOf(agents, "hA", "ws-a");
  assert.equal(noFilter.activeSubagentCount, 1);
});

test("overview: self-loops and mutual parent cycles terminate without double listing", () => {
  const { wsA, wsB } = makeOverviewScenario();
  const self = makeAgent("hA", "agent-self", wsA, { status: "running", parentAgentId: "agent-self" });
  const selfOverview = overviewOf([self], "hA", "ws-a");
  assert.equal(selfOverview.totalSessionCount, 1);
  assert.equal(selfOverview.sessions[0].agentId, "agent-self");
  assert.deepEqual(selfOverview.sessions[0].activeChildren, []);
  assert.equal(selfOverview.activeSubagentCount, 0);

  const x = makeAgent("hA", "agent-x", wsA, {
    status: "running",
    parentAgentId: "agent-y",
    labels: { "paseo.parent-server-id": "hB" },
  });
  const y = makeAgent("hB", "agent-y", wsB, {
    status: "idle",
    parentAgentId: "agent-x",
    labels: { "paseo.parent-server-id": "hA" },
  });
  const crossCycle = overviewOf([x, y], "hA", "ws-a");
  assert.equal(crossCycle.totalSessionCount, 1);
  assert.equal(crossCycle.sessions[0].agentId, "agent-x");
  assert.equal(crossCycle.activeSubagentCount, 0);

  // Mutual cycle inside one workspace: both members claim an in-set ancestor, so neither is
  // listed; the derivation must still terminate with a coherent empty overview.
  const u = makeAgent("hA", "agent-u", wsA, { status: "running", parentAgentId: "agent-v" });
  const v = makeAgent("hA", "agent-v", wsA, { status: "running", parentAgentId: "agent-u" });
  const sameWsCycle = overviewOf([u, v], "hA", "ws-a");
  assert.equal(sameWsCycle.totalSessionCount, 0);
  assert.equal(sameWsCycle.activeSubagentCount, 0);
  assert.equal(sameWsCycle.effectiveIndicator, "done");
});

test("overview: finished, error, closed, or unread-finished children never count as active", () => {
  const { wsA, wsB } = makeOverviewScenario();
  const parent = makeAgent("hA", "agent-parent", wsA, { status: "idle" });
  const terminalOpts = [
    { status: "idle" },
    { status: "closed" },
    { status: "error" },
    { status: "idle", requiresAttention: true, attentionReason: "finished" },
    { status: "closed", requiresAttention: true, attentionReason: "finished" },
    { status: "error", requiresAttention: true, attentionReason: "error" },
  ];
  for (const opts of terminalOpts) {
    const child = makeAgent("hB", "agent-child", wsB, {
      ...opts,
      parentAgentId: "agent-parent",
      labels: { "paseo.parent-server-id": "hA" },
    });
    const overview = overviewOf([parent, child], "hA", "ws-a");
    assert.equal(overview.activeSubagentCount, 0);
    assert.equal(overview.subagentIndicator, null);
    assert.deepEqual(overview.sessions[0].activeChildren, []);
    assert.equal(overview.sessions[0].effectiveIndicator, "done");
  }
});

test("overview: background agents are neither top-level sessions nor active subagents", () => {
  const { wsA, wsB } = makeOverviewScenario();
  const visible = makeAgent("hA", "agent-visible", wsA, { status: "idle" });
  const bgTop = makeAgent("hA", "agent-bg-top", wsA, { status: "running", background: true });
  const bgChild = makeAgent("hB", "agent-bg-child", wsB, {
    status: "running",
    background: true,
    parentAgentId: "agent-visible",
    labels: { "paseo.parent-server-id": "hA" },
  });
  const overview = overviewOf([visible, bgTop, bgChild], "hA", "ws-a");
  assert.equal(overview.totalSessionCount, 1);
  assert.equal(overview.sessions[0].agentId, "agent-visible");
  assert.equal(overview.activeSubagentCount, 0);
  assert.equal(overview.sessions[0].effectiveIndicator, "done");

  // A background parent does not swallow its visible child into a hidden session: the child
  // has no non-background in-workspace ancestor, so it stands as its own top-level session.
  const bgParent = makeAgent("hA", "agent-bg-parent", wsA, { status: "idle", background: true });
  const visibleChild = makeAgent("hA", "agent-visible-child", wsA, {
    status: "running",
    parentAgentId: "agent-bg-parent",
  });
  const childOverview = overviewOf([bgParent, visibleChild], "hA", "ws-a");
  assert.equal(childOverview.totalSessionCount, 1);
  assert.equal(childOverview.sessions[0].agentId, "agent-visible-child");
});

test("overview: sessions sort by severity, active-children presence, recency, then title and id", () => {
  const { wsA, wsB } = makeOverviewScenario();
  const mk = (id, opts) => makeAgent("hA", id, wsA, opts);
  const crossChild = (parentId, id) =>
    makeAgent("hB", id, wsB, {
      status: "running",
      parentAgentId: parentId,
      labels: { "paseo.parent-server-id": "hA" },
    });

  const needs = mk("s-needs", {
    status: "idle",
    requiresAttention: true,
    attentionReason: "permission",
    lastActivityAt: "2026-12-01T00:00:00Z",
  });
  // Same severity (running via child) and same timestamp: the one WITH active children wins.
  const withChild = mk("s-with-child", { status: "idle", lastActivityAt: "2026-12-05T00:00:00Z" });
  const plainRunning = mk("s-running", { status: "running", lastActivityAt: "2026-12-05T00:00:00Z" });
  // Same severity, no children: newer activity first.
  const doneNew = mk("s-done-new", { status: "idle", lastActivityAt: "2026-12-06T00:00:00Z", title: "Zulu" });
  const doneOld = mk("s-done-old", { status: "idle", lastActivityAt: "2026-12-02T00:00:00Z", title: "Alpha" });
  // Same severity and timestamp: title then agentId lexicographic.
  const doneTieB = mk("s-tie-b", { status: "idle", lastActivityAt: "2026-12-03T00:00:00Z", title: "Beta" });
  const doneTieA = mk("s-tie-a", { status: "idle", lastActivityAt: "2026-12-03T00:00:00Z", title: "Alpha" });

  const overview = overviewOf(
    [needs, withChild, crossChild("s-with-child", "c-1"), plainRunning, doneNew, doneOld, doneTieB, doneTieA],
    "hA",
    "ws-a",
  );
  assert.deepEqual(
    overview.sessions.map((s) => s.agentId),
    ["s-needs", "s-with-child", "s-running", "s-done-new", "s-tie-a", "s-tie-b", "s-done-old"],
  );
  assert.equal(overview.effectiveIndicator, "needs_input");
  assert.equal(overview.activeSessionCount, 3);
});

test("overview: duplicate lineage entries dedupe by agentRef.key per session and globally", () => {
  const { wsA, wsB } = makeOverviewScenario();
  const parent = makeAgent("hA", "agent-parent", wsA, { status: "idle" });
  const child = makeAgent("hB", "agent-child", wsB, {
    status: "running",
    parentAgentId: "agent-parent",
    labels: { "paseo.parent-server-id": "hA" },
  });
  const entries = [parent, child, child].map((agent) => ({
    ref: agent.ref,
    meta: decodeAgentLineageMeta(encodeAgentLineageMeta(agent)),
  }));
  const overview = deriveWorkspaceAgentActivity({ entries, hostId: "hA", workspaceId: "ws-a" });
  assert.equal(overview.totalSessionCount, 1);
  assert.equal(overview.sessions[0].activeChildren.length, 1);
  assert.equal(overview.activeSubagentCount, 1);
  assert.equal(overview.crossHostSubagentCount, 1);
});

test("overview: lineage round-trip carries new fields and legacy metas decode with safe defaults", () => {
  const { wsA } = makeOverviewScenario();
  const agent = makeAgent("hA", "agent-new", wsA, {
    status: "running",
    background: true,
    lastActivityAt: "2026-12-05T06:00:00Z",
  });
  const meta = decodeAgentLineageMeta(encodeAgentLineageMeta(agent));
  assert.equal(meta.workspaceId, "ws-a");
  assert.equal(meta.background, true);
  assert.equal(meta.lastActivityAt, Date.parse("2026-12-05T06:00:00Z"));

  // lastActivityAt falls back to updatedAt then createdAt when missing.
  const noActivity = makeAgent("hA", "agent-fallback", wsA, {
    lastActivityAt: "",
    updatedAt: "2026-12-04T00:00:00Z",
  });
  assert.equal(
    decodeAgentLineageMeta(encodeAgentLineageMeta(noActivity)).lastActivityAt,
    Date.parse("2026-12-04T00:00:00Z"),
  );

  // Legacy JSON without the three new fields decodes with safe defaults and still matches the
  // workspace through the workspaceKey suffix fallback.
  const legacyTitle = JSON.stringify({
    workspaceKey: "hA:workspace:ws-a",
    parentAgentId: null,
    parentServerId: null,
    indicator: "running",
    activeIndicator: "running",
    title: "旧格式会话",
  });
  const legacyMeta = decodeAgentLineageMeta(legacyTitle);
  assert.equal(legacyMeta.workspaceId, "");
  assert.equal(legacyMeta.background, false);
  assert.equal(legacyMeta.lastActivityAt, 0);
  const legacyOverview = deriveWorkspaceAgentActivity({
    entries: [{ ref: agent.ref, meta: legacyMeta }],
    hostId: "hA",
    workspaceId: "ws-a",
  });
  assert.equal(legacyOverview.totalSessionCount, 1);
  assert.equal(legacyOverview.sessions[0].title, "旧格式会话");
  assert.equal(legacyOverview.sessions[0].lastActivityAt, 0);

  // Malformed new-field values fall back to defaults instead of poisoning the overview.
  const badFields = decodeAgentLineageMeta(
    JSON.stringify({
      workspaceKey: "hA:workspace:ws-a",
      indicator: "done",
      workspaceId: 42,
      background: "yes",
      lastActivityAt: "not-a-number",
    }),
  );
  assert.equal(badFields.workspaceId, "");
  assert.equal(badFields.background, false);
  assert.equal(badFields.lastActivityAt, 0);
});

test("formatWorkspaceAgentsButtonText covers every copy branch", () => {
  const base = {
    sessions: [],
    totalSessionCount: 0,
    activeSubagentCount: 0,
    crossHostSubagentCount: 0,
    localSubagentCount: 0,
    activeSessionCount: 0,
    subagentIndicator: null,
    effectiveIndicator: "done",
  };
  assert.deepEqual(formatWorkspaceAgentsButtonText(base), {
    title: "会话与子任务",
    label: "会话",
  });
  assert.deepEqual(
    formatWorkspaceAgentsButtonText({ ...base, totalSessionCount: 3 }),
    { title: "会话与子任务（3）", label: "会话" },
  );
  assert.deepEqual(
    formatWorkspaceAgentsButtonText({
      ...base,
      totalSessionCount: 2,
      activeSubagentCount: 2,
      subagentIndicator: "running",
    }),
    { title: "会话与子任务 · 2 个子任务运行中", label: "子任务 · 2" },
  );
  assert.deepEqual(
    formatWorkspaceAgentsButtonText({
      ...base,
      totalSessionCount: 1,
      activeSubagentCount: 1,
      subagentIndicator: "needs_input",
    }),
    { title: "会话与子任务 · 1 个待确认", label: "子任务待确认 · 1" },
  );
});
