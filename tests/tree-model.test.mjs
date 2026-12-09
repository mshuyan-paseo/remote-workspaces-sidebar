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
  agentSnapshotToIndicator,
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
    backgroundWork: { count: 0 },
    background: false,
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
