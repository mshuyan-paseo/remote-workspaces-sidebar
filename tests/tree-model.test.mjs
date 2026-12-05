import assert from "node:assert/strict";
import test from "node:test";
import { createCollectionQuery } from "../node_modules/@getpaseo/plugin/dist/client/query.js";
import {
  applyPreferenceChange,
  defaultHostTreePreferences,
  toggleKey,
} from "../shared/preferences.ts";
import {
  assembleHostTree,
  compareIndicatorSeverity,
  compareWorkspaceSnapshots,
  decodeProjectGroupMeta,
  encodeProjectGroupMeta,
  isVisibleWorkspace,
  matchesProjectQuery,
  matchesWorkspaceQuery,
  parseSearchTerms,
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

function runSidebarQuery({ hosts, projects, workspaces, prefs, queryText }) {
  const terms = parseSearchTerms(queryText);
  const hostLabelMap = new Map(hosts.map((h) => [h.serverId, h.label]));
  const projectQueryAll = createCollectionQuery();
  const projectQueryMatch = createCollectionQuery();
  const workspaceQuery = createCollectionQuery();
  const indicatorQuery = createCollectionQuery();

  const allProjectRefs = projectQueryAll(projects, { orderBy: "displayName" });
  const matchingProjectRefs = projectQueryMatch(projects, {
    orderBy: "displayName",
    where: (p) => matchesProjectQuery(p, hostLabelMap.get(p.hostId) ?? p.hostId, terms),
  });
  const workspaceGroups = workspaceQuery(workspaces, {
    where: (ws) =>
      isVisibleWorkspace(ws) &&
      matchesWorkspaceQuery(ws, hostLabelMap.get(ws.hostId) ?? ws.hostId, terms),
    orderBy: (a, b) => compareWorkspaceSnapshots(a, b, prefs),
    groupBy: (ws) => ({ key: ws.project.key, title: encodeProjectGroupMeta(ws) }),
  });
  const projectIndicatorGroups = indicatorQuery(workspaces, {
    where: (ws) => isVisibleWorkspace(ws) && ws.indicator !== "done",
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
