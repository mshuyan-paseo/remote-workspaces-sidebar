import assert from "node:assert/strict";
import test from "node:test";
import { createCollectionQuery } from "../node_modules/@getpaseo/plugin/dist/client/query.js";
import { defaultHostTreePreferences } from "../shared/preferences.ts";
import {
  MAX_TITLE_ROW_BADGES,
  WORKSPACE_TITLE_MIN_WIDTH,
  assembleHostTree,
  compareIndicatorSeverity,
  compareWorkspaceSnapshots,
  decodeProjectGroupMeta,
  deriveCrossHostRelationshipsFromAgents,
  encodeProjectGroupMeta,
  hostEmptyProjectsLabel,
  hostStatusLabel,
  indicatorHostIds,
  isHostOnline,
  isVisibleWorkspace,
  matchesWorkspaceQuery,
  mergeWorkspaceIndicator,
  partitionWorkspaceGroups,
  unknownHostSummary,
  workspaceBadgePlan,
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
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
    lastActivityAt: "2026-12-01T00:00:00Z",
    title: null,
    cwd: "/",
    model: null,
    currentModeId: null,
    thinkingOptionId: null,
    requiresAttention: false,
    attentionReason: null,
    parentAgentId: opts.parentAgentId ?? null,
    labels: opts.labels ?? {},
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
function legacyViews(workspaces, prefs, resolveIndicator, terms) {
  const label = () => "label";
  const visible = (ws) => isVisibleWorkspace(ws, prefs) && matchesWorkspaceQuery(ws, label(), terms);
  const order = (a, b) => compareWorkspaceSnapshots(a, b, prefs, resolveIndicator);
  const severity = (a, b) => compareIndicatorSeverity(resolveIndicator(a), resolveIndicator(b));
  const query = () => createCollectionQuery();
  return {
    pinnedRefs: query()(workspaces, { where: (ws) => visible(ws) && Boolean(ws.pinnedAt), orderBy: order }),
    workspaceGroups: query()(workspaces, {
      where: visible,
      orderBy: order,
      groupBy: (ws) => ({ key: ws.project.key, title: encodeProjectGroupMeta(ws, resolveIndicator(ws)) }),
    }),
    statusGroups: query()(workspaces, {
      where: (ws) => visible(ws) && !ws.pinnedAt,
      orderBy: order,
      groupBy: (ws) => ({ key: resolveIndicator(ws), title: resolveIndicator(ws) }),
    }),
    projectIndicatorGroups: query()(workspaces, {
      where: (ws) => visible(ws) && resolveIndicator(ws) !== "done",
      orderBy: severity,
      groupBy: (ws) => ({ key: ws.project.key, title: resolveIndicator(ws) }),
    }),
    activePinnedGroups: query()(workspaces, {
      where: (ws) => visible(ws) && Boolean(ws.pinnedAt) && resolveIndicator(ws) !== "done",
      orderBy: severity,
      groupBy: (ws) => ({ key: "pinned", title: resolveIndicator(ws) }),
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
  const resolveIndicator = (ws) => ws.indicator;
  const legacy = legacyViews(fixtures, prefs, resolveIndicator, []);

  const merged = createCollectionQuery()(fixtures, {
    where: (ws) => isVisibleWorkspace(ws, prefs) && matchesWorkspaceQuery(ws, "label", []),
    orderBy: (a, b) => compareWorkspaceSnapshots(a, b, prefs, resolveIndicator),
    groupBy: (ws) => workspaceGroupKeys(ws, resolveIndicator(ws)),
  });
  const views = partitionWorkspaceGroups(merged);

  assert.deepEqual(views.pinnedRefs, legacy.pinnedRefs);
  assert.deepEqual(views.workspaceGroups, legacy.workspaceGroups);
  assert.deepEqual(views.statusGroups, legacy.statusGroups);
  assert.deepEqual(
    indicatorSummary(views.projectIndicatorGroups),
    indicatorSummary(legacy.projectIndicatorGroups),
  );
  const legacyActivePinned = legacy.activePinnedGroups[0];
  assert.equal(views.activePinnedCount, legacyActivePinned?.items.length ?? 0);
  assert.equal(views.pinnedIndicator, legacyActivePinned?.title ?? "done");
  assert.equal(views.pinnedIndicator, "failed", "the most severe active pinned indicator (running vs failed) wins");
});

test("the merged projection keeps its results when the search changes", () => {
  const prefs = defaultHostTreePreferences();
  const resolveIndicator = (ws) => ws.indicator;
  for (const terms of [["w1"], ["srv_b"], ["nothing-matches"], ["w"]]) {
    const legacy = legacyViews(fixtures, prefs, resolveIndicator, terms);
    const merged = createCollectionQuery()(fixtures, {
      where: (ws) => isVisibleWorkspace(ws, prefs) && matchesWorkspaceQuery(ws, "label", terms),
      orderBy: (a, b) => compareWorkspaceSnapshots(a, b, prefs, resolveIndicator),
      groupBy: (ws) => workspaceGroupKeys(ws, resolveIndicator(ws)),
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

test("a cross-host activated workspace counts as active in the merged projection", () => {
  const prefs = defaultHostTreePreferences();
  const plain = makeWorkspace("srv_a", projectA1, "w9", { indicator: "done", pinnedAt: "2026-12-01T00:00:00Z" });
  const resolveIndicator = (ws) => mergeWorkspaceIndicator(ws.indicator, ws.id === "w9" ? "running" : null);
  const merged = createCollectionQuery()([plain], {
    where: () => true,
    orderBy: (a, b) => compareWorkspaceSnapshots(a, b, prefs, resolveIndicator),
    groupBy: (ws) => workspaceGroupKeys(ws, resolveIndicator(ws)),
  });
  const views = partitionWorkspaceGroups(merged);
  assert.equal(views.activePinnedCount, 1);
  assert.equal(views.pinnedIndicator, "running");
  assert.deepEqual(views.projectIndicatorGroups, [
    { key: plain.project.key, title: "running", color: null, items: [plain.ref] },
  ]);
  assert.deepEqual(views.statusGroups, [], "pinned workspaces never join a status group");
});

test("the host tree built from merged groups matches the one built from legacy groups", () => {
  const prefs = defaultHostTreePreferences();
  const resolveIndicator = (ws) => ws.indicator;
  const legacy = legacyViews(fixtures, prefs, resolveIndicator, []);
  const projects = [projectA1, projectA2, projectB1];
  const allProjectRefs = createCollectionQuery()(projects, { orderBy: "displayName" });
  const merged = createCollectionQuery()(fixtures, {
    where: (ws) => isVisibleWorkspace(ws, prefs),
    orderBy: (a, b) => compareWorkspaceSnapshots(a, b, prefs, resolveIndicator),
    groupBy: (ws) => workspaceGroupKeys(ws, resolveIndicator(ws)),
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

test("indicatorHostIds trusts online and reconnecting hosts only, and nothing before the directory loads", () => {
  const hosts = [HOST_A, { ...HOST_B, status: "connecting" }, { serverId: "srv_c", label: "C", status: "offline" }, { serverId: "srv_d", label: "D", status: "error" }];
  assert.deepEqual([...indicatorHostIds(hosts)].sort(), ["srv_a", "srv_b"]);
  assert.equal(indicatorHostIds([]), undefined, "no filtering until the directory has loaded");
});

test("a host that is reconnecting keeps the indicator of its last snapshot", () => {
  const parentWs = makeWorkspace("srv_a", projectA1, "parent", { indicator: "done" });
  const childWs = makeWorkspace("srv_b", projectB1, "child");
  const parent = makeAgent("srv_a", "agent-parent", parentWs, { status: "idle" });
  const child = makeAgent("srv_b", "agent-child", childWs, { status: "running", parentAgentId: "agent-parent", labels: { "paseo.parent-server-id": "srv_a" } });
  const agents = [parent, child];

  const online = deriveCrossHostRelationshipsFromAgents(agents, indicatorHostIds([HOST_A, HOST_B]));
  assert.equal(online.parentActivityByWorkspace.get(parentWs.ref.key)?.indicator, "running");

  // B drops and reconnects: its last snapshot still feeds the ancestor, so
  // the row does not flip between "running" and "done" while it is away.
  const connecting = deriveCrossHostRelationshipsFromAgents(
    agents,
    indicatorHostIds([HOST_A, { ...HOST_B, status: "connecting" }]),
  );
  assert.equal(connecting.parentActivityByWorkspace.get(parentWs.ref.key)?.indicator, "running");

  const offline = deriveCrossHostRelationshipsFromAgents(
    agents,
    indicatorHostIds([HOST_A, { ...HOST_B, status: "offline" }]),
  );
  assert.equal(offline.parentActivityByWorkspace.has(parentWs.ref.key), false);
});

// ---------------------------------------------------------------------------
// Badge layout on narrow sidebars
// ---------------------------------------------------------------------------

test("a workspace title always keeps a minimum width", () => {
  assert.ok(WORKSPACE_TITLE_MIN_WIDTH >= 60, "enough for about five CJK characters at 12px");
});

test("up to two badges share the title row", () => {
  assert.equal(MAX_TITLE_ROW_BADGES, 2);
  assert.deepEqual(workspaceBadgePlan({ statusBadge: true, background: true, collab: false, parent: false }), {
    titleRow: ["status", "background"],
    metaRow: [],
  });
  assert.deepEqual(workspaceBadgePlan({ statusBadge: false, background: false, collab: true, parent: true }), {
    titleRow: ["collab", "parent"],
    metaRow: [],
  });
  assert.deepEqual(workspaceBadgePlan({ statusBadge: true, background: false, collab: true, parent: false }), {
    titleRow: ["status", "collab"],
    metaRow: [],
  });
});

test("activity badges move to the meta line once the title row is full", () => {
  assert.deepEqual(workspaceBadgePlan({ statusBadge: true, background: true, collab: true, parent: true }), {
    titleRow: ["status", "background"],
    metaRow: ["collab", "parent"],
  });
  assert.deepEqual(workspaceBadgePlan({ statusBadge: true, background: false, collab: true, parent: true }), {
    titleRow: ["status", "collab"],
    metaRow: ["parent"],
  });
  // The status badge is never demoted; the title always keeps its two slots.
  assert.deepEqual(workspaceBadgePlan({ statusBadge: true, background: false, collab: false, parent: true }), {
    titleRow: ["status", "parent"],
    metaRow: [],
  });
});
