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
import { defaultHostTreePreferences } from "../shared/preferences.ts";
import {
  WORKSPACE_TITLE_MIN_WIDTH,
  assembleHostTree,
  compareIndicatorSeverity,
  compareWorkspaceSnapshots,
  encodeProjectGroupMeta,
  hostEmptyProjectsLabel,
  hostStatusLabel,
  isHostOnline,
  isVisibleWorkspace,
  matchesWorkspaceQuery,
  partitionWorkspaceGroups,
  toUnifiedWorkspaceIndicator,
  unknownHostSummary,
  workspaceGroupKeys,
} from "../client/tree-model.ts";

function makeProject(hostId, id, displayName = id) {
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
    background: opts.background ?? false,
    branch: null,
    createdAt: "2026-12-01T00:00:00Z",
    lastPromptAt: opts.lastPromptAt ?? null,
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
    title: null,
    status: opts.indicator ?? "done",
    statusEnteredAt: null,
    archivingAt: null,
    diffStat: null,
    metadata: {},
  };
}

const HOST_A = { serverId: "srv_a", label: "A", status: "online" };
const HOST_B = { serverId: "srv_b", label: "B", status: "online" };

// ---------------------------------------------------------------------------
// One workspace subscription replacing five
// ---------------------------------------------------------------------------

const projectA1 = makeProject("srv_a", "a1", "alpha");
const projectA2 = makeProject("srv_a", "a2", "beta");
const projectB1 = makeProject("srv_b", "b1", "gamma");

/** Mixed fixture: pinned, background, every indicator, several projects and hosts. */
const fixtures = [
  makeWorkspace("srv_a", projectA1, "w1", { indicator: "running", pinnedAt: "2026-12-02T00:00:00Z", lastPromptAt: "2026-12-05T00:00:00Z" }),
  makeWorkspace("srv_a", projectA1, "w2", { indicator: "done", lastPromptAt: "2026-12-04T00:00:00Z" }),
  makeWorkspace("srv_a", projectA1, "w3", { indicator: "needs_input", lastPromptAt: "2026-12-03T00:00:00Z" }),
  makeWorkspace("srv_a", projectA2, "w4", { indicator: "attention", background: true, lastPromptAt: "2026-12-02T00:00:00Z" }),
  makeWorkspace("srv_a", projectA2, "w5", { indicator: "failed", pinnedAt: "2026-12-01T00:00:00Z" }),
  makeWorkspace("srv_b", projectB1, "w6", { indicator: "running", lastPromptAt: "2026-12-06T00:00:00Z" }),
  makeWorkspace("srv_b", projectB1, "w7", { indicator: "done", pinnedAt: "2026-12-06T00:00:00Z" }),
];

/** The five projections the view used to subscribe to, kept as the reference. */
function legacyViews(workspaces, prefs, terms) {
  const label = () => "label";
  const visible = (ws) => isVisibleWorkspace(ws, prefs) && matchesWorkspaceQuery(ws, label(), terms);
  const order = (a, b) => compareWorkspaceSnapshots(a, b, prefs);
  const severity = (a, b) => compareIndicatorSeverity(a.indicator, b.indicator);
  const query = () => createCollectionQuery();
  return {
    pinnedRefs: query()(workspaces, { where: (ws) => visible(ws) && Boolean(ws.pinnedAt), orderBy: order }),
    workspaceGroups: query()(workspaces, {
      where: visible,
      orderBy: order,
      groupBy: (ws) => ({ key: ws.project.key, title: encodeProjectGroupMeta(ws) }),
    }),
    statusGroups: query()(workspaces, {
      where: (ws) => visible(ws) && !ws.pinnedAt,
      orderBy: order,
      groupBy: (ws) => {
        const state = toUnifiedWorkspaceIndicator(ws.indicator);
        return { key: state, title: state };
      },
    }),
    projectIndicatorGroups: query()(workspaces, {
      where: (ws) => visible(ws) && toUnifiedWorkspaceIndicator(ws.indicator) !== "done",
      orderBy: severity,
      groupBy: (ws) => ({ key: ws.project.key, title: toUnifiedWorkspaceIndicator(ws.indicator) }),
    }),
  };
}

function indicatorSummary(groups) {
  return new Map(
    groups.map((group) => [
      group.key,
      { title: group.title, items: [...group.items].sort((a, b) => a.key.localeCompare(b.key)).map((ref) => ref.key) },
    ]),
  );
}

test("the merged single projection yields the same five views as the former five queries", () => {
  const prefs = defaultHostTreePreferences();
  const legacy = legacyViews(fixtures, prefs, []);

  const merged = createCollectionQuery()(fixtures, {
    where: (ws) => isVisibleWorkspace(ws, prefs) && matchesWorkspaceQuery(ws, "label", []),
    orderBy: (a, b) => compareWorkspaceSnapshots(a, b, prefs),
    groupBy: (ws) => workspaceGroupKeys(ws),
  });
  const views = partitionWorkspaceGroups(merged);

  assert.deepEqual(views.pinnedRefs, legacy.pinnedRefs);
  assert.deepEqual(views.workspaceGroups, legacy.workspaceGroups);
  assert.deepEqual(views.statusGroups, legacy.statusGroups);
  assert.deepEqual(
    indicatorSummary(views.projectIndicatorGroups),
    indicatorSummary(legacy.projectIndicatorGroups),
  );
  assert.equal("activePinnedCount" in views, false, "old workspace-count fields are deleted; headers sum sessions instead");
  assert.equal("pinnedIndicator" in views, false);
  assert.equal(indicatorSummary(views.projectIndicatorGroups).get("srv_a:project:a1").title, "needs_confirm");
  assert.equal(indicatorSummary(views.projectIndicatorGroups).get("srv_a:project:a2").title, "error", "pinned active workspaces still feed normalized project severity");
});

test("the merged projection keeps its results when the search changes", () => {
  const prefs = defaultHostTreePreferences();
  for (const terms of [["w1"], ["srv_b"], ["nothing-matches"], ["w"]]) {
    const legacy = legacyViews(fixtures, prefs, terms);
    const merged = createCollectionQuery()(fixtures, {
      where: (ws) => isVisibleWorkspace(ws, prefs) && matchesWorkspaceQuery(ws, "label", terms),
      orderBy: (a, b) => compareWorkspaceSnapshots(a, b, prefs),
      groupBy: (ws) => workspaceGroupKeys(ws),
    });
    const views = partitionWorkspaceGroups(merged);
    assert.deepEqual(views.pinnedRefs, legacy.pinnedRefs, terms.join(" "));
    assert.deepEqual(views.workspaceGroups, legacy.workspaceGroups, terms.join(" "));
    assert.deepEqual(views.statusGroups, legacy.statusGroups, terms.join(" "));
    assert.deepEqual(
      indicatorSummary(views.projectIndicatorGroups),
      indicatorSummary(legacy.projectIndicatorGroups),
      terms.join(" "),
    );
  }
});

test("an active pinned workspace feeds project indicator metadata but no workspace-count view", () => {
  const prefs = defaultHostTreePreferences();
  const active = makeWorkspace("srv_a", projectA1, "w9", { indicator: "running", pinnedAt: "2026-12-01T00:00:00Z" });
  const merged = createCollectionQuery()([active], {
    where: () => true,
    orderBy: (a, b) => compareWorkspaceSnapshots(a, b, prefs),
    groupBy: (ws) => workspaceGroupKeys(ws),
  });
  const views = partitionWorkspaceGroups(merged);
  assert.deepEqual(views.pinnedRefs, [active.ref]);
  assert.equal("activePinnedCount" in views, false);
  assert.equal("pinnedIndicator" in views, false);
  assert.deepEqual(views.projectIndicatorGroups, [
    { key: active.project.key, title: "running", color: null, items: [active.ref] },
  ]);
  assert.deepEqual(views.statusGroups, [], "pinned workspaces never join a status group");
});

test("the host tree built from merged groups matches the one built from legacy groups", () => {
  const prefs = defaultHostTreePreferences();
  const legacy = legacyViews(fixtures, prefs, []);
  const projects = [projectA1, projectA2, projectB1];
  const allProjectRefs = createCollectionQuery()(projects, { orderBy: "displayName" });
  const merged = createCollectionQuery()(fixtures, {
    where: (ws) => isVisibleWorkspace(ws, prefs),
    orderBy: (a, b) => compareWorkspaceSnapshots(a, b, prefs),
    groupBy: (ws) => workspaceGroupKeys(ws),
  });
  const views = partitionWorkspaceGroups(merged);
  const input = {
    hosts: [HOST_A, HOST_B],
    allProjectRefs,
    matchingProjectRefs: allProjectRefs,
    projectIndicatorGroups: legacy.projectIndicatorGroups,
    searchTerms: [],
  };
  assert.deepEqual(
    assembleHostTree({ ...input, workspaceGroups: views.workspaceGroups }),
    assembleHostTree({ ...input, workspaceGroups: legacy.workspaceGroups }),
  );
});

// ---------------------------------------------------------------------------
// Host status display
// ---------------------------------------------------------------------------

test("a workspace whose host is missing from the directory is not reported as online", () => {
  const [section] = assembleHostTree({
    hosts: [],
    allProjectRefs: [projectA1],
    matchingProjectRefs: [projectA1],
    workspaceGroups: [{ key: projectA1.ref.key, title: encodeProjectGroupMeta(fixtures[0]), color: null, items: [fixtures[0].ref] }],
    searchTerms: [],
  });
  assert.equal(section.host.status, "unknown");
  assert.equal(section.host.label, "srv_a");
  assert.equal(isHostOnline(section.host), false, "actions that need an online host stay disabled");
  assert.deepEqual(unknownHostSummary("srv_x"), { serverId: "srv_x", label: "srv_x", status: "unknown" });
});

test("host titles distinguish online, reconnecting, offline and unknown hosts", () => {
  assert.equal(hostStatusLabel("online"), null);
  assert.equal(hostStatusLabel("connecting"), "连接中");
  assert.equal(hostStatusLabel("offline"), "离线");
  assert.equal(hostStatusLabel("error"), "离线");
  assert.equal(hostStatusLabel("idle"), "离线");
  assert.equal(hostStatusLabel("unknown"), "状态未知");
  assert.equal(hostEmptyProjectsLabel("online"), "暂无项目");
  assert.equal(hostEmptyProjectsLabel("connecting"), "主机连接中");
  assert.equal(hostEmptyProjectsLabel("unknown"), "主机状态未知");
  assert.equal(hostEmptyProjectsLabel("offline"), "主机离线");
  assert.equal(isHostOnline({ status: "connecting" }), false);
  assert.equal(isHostOnline({ status: "online" }), true);
});

// ---------------------------------------------------------------------------
// Badge layout on narrow sidebars
// ---------------------------------------------------------------------------

test("a workspace title always keeps a minimum width", () => {
  assert.ok(WORKSPACE_TITLE_MIN_WIDTH >= 60, "enough for about five CJK characters at 12px");
});

// ---------------------------------------------------------------------------
// Projectless workspaces (Paseo 0.21.4)
// ---------------------------------------------------------------------------

test("projectless group keys survive the merged partition even though they contain colons", () => {
  const free = {
    ...makeWorkspace("srv_a", projectA1, "w-free", { indicator: "running" }),
    project: null,
    projectId: null,
    projectDisplayName: null,
    projectRootPath: null,
    directory: "/free/w-free",
  };
  const merged = createCollectionQuery()([free], {
    where: () => true,
    groupBy: (ws) => workspaceGroupKeys(ws),
  });
  const views = partitionWorkspaceGroups(merged);
  assert.deepEqual(views.workspaceGroups.map((group) => group.key), ["__projectless__:srv_a"]);
  assert.deepEqual(views.projectIndicatorGroups, [
    { key: "__projectless__:srv_a", title: "running", color: null, items: [free.ref] },
  ]);
  assert.deepEqual(views.statusGroups.map((group) => group.key), ["running"]);
  assert.deepEqual(views.pinnedRefs, []);
  assert.equal("activePinnedCount" in views, false);
});

test("projectless and project workspaces share one projection without cross-contamination", () => {
  const prefs = defaultHostTreePreferences();
  const free = {
    ...makeWorkspace("srv_a", projectA1, "w-free", { indicator: "needs_input" }),
    project: null,
    projectId: null,
    projectDisplayName: null,
    projectRootPath: null,
    directory: "/free/w-free",
  };
  const merged = createCollectionQuery()([fixtures[0], free], {
    where: (ws) => isVisibleWorkspace(ws, prefs),
    orderBy: (a, b) => compareWorkspaceSnapshots(a, b, prefs),
    groupBy: (ws) => workspaceGroupKeys(ws),
  });
  const views = partitionWorkspaceGroups(merged);
  assert.deepEqual(
    views.workspaceGroups.map((group) => group.key).sort(),
    [projectA1.ref.key, "__projectless__:srv_a"].sort(),
  );
  const activeKeys = views.projectIndicatorGroups.map((group) => group.key).sort();
  assert.deepEqual(activeKeys, [projectA1.ref.key, "__projectless__:srv_a"].sort());
  // The pinned projection still only contains the pinned project workspace.
  assert.deepEqual(views.pinnedRefs, [fixtures[0].ref]);
});
