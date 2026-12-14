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
  encodeAgentLineageMeta,
  encodeProjectGroupMeta,
  indicatorColor,
  indicatorVisual,
  isActiveWorkspace,
  isDarkColor,
  isVisibleWorkspace,
  matchesProjectQuery,
  matchesWorkspaceQuery,
  mergeWorkspaceIndicator,
  parseRgbChannels,
  parseSearchTerms,
  resolveWorkspaceStatusDisplay,
  STATUS_GROUP_ORDER,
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
  assert.deepEqual(STATUS_GROUP_ORDER, ["needs_input", "running", "failed", "waiting", "attention", "done"]);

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
  assert.ok(unknownVisual.label.length > 0);
  assert.ok(["spinner", "warning", "error", "waiting", "attention", "done"].includes(unknownVisual.glyphKind));
  assert.ok(unknownVisual.badgeBackground.startsWith("rgba("));
  assert.ok(unknownVisual.rowTint.startsWith("rgba("));
  assert.deepEqual(resolveWorkspaceStatusDisplay({ indicator: "waiting" }), {
    badgeLabel: "等待中",
    metaStatusLabel: null,
  });
  assert.equal(resolveWorkspaceStatusDisplay({ indicator: "future_state" }).badgeLabel, "未知状态");

  // Merging keeps the more severe indicator around waiting.
  assert.equal(mergeWorkspaceIndicator("waiting", "running"), "running");
  assert.equal(mergeWorkspaceIndicator("running", "waiting"), "running");
  assert.equal(mergeWorkspaceIndicator("waiting", "attention"), "waiting");
  assert.equal(mergeWorkspaceIndicator("done", "waiting"), "waiting");
  assert.equal(mergeWorkspaceIndicator("waiting", null), "waiting");

  // Lineage metadata accepts waiting as a valid indicator value.
  const meta = decodeAgentLineageMeta(
    JSON.stringify({
      workspaceKey: waiting.ref.key,
      parentAgentId: null,
      parentServerId: null,
      indicator: "waiting",
      activeIndicator: null,
      title: null,
    }),
  );
  assert.equal(meta?.indicator, "waiting");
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
