import assert from "node:assert/strict";
import test from "node:test";
import { createPreferenceSync } from "../client/preference-sync.ts";
import {
  applyPreferenceChange,
  buildCollapseKeyScope,
  defaultHostTreePreferences,
  hostIdOfProjectKey,
  pruneCollapsedKeys,
} from "../shared/preferences.ts";

/**
 * Regression for SB-R2-P2-1 (upgraded to P1 in fix-r2): collapse keys were
 * pruned against the whole project list as soon as the host directory had
 * answered, so any host that was offline — or whose project snapshot had not
 * arrived yet — lost every collapsed project key on the next save.
 *
 * Key formats follow the real SDK contract: `createEntityRefs` builds
 * `key = JSON.stringify([hostId, id])` (node_modules/@getpaseo/plugin/dist/
 * client/refs.js, identical in the 0.20.3 app bundle), and the unassigned
 * placeholder is `__unassigned__:<hostId>:<projectKey>` (client/tree-model.ts).
 *
 * A host is "ready" for pruning only once its project list has arrived. The
 * host app fills workspaces and projects from two separate responses
 * (`index-55bdf0…js`: `s.workspaces.set(...)` around offset 13248977 and
 * `n.snapshot.projects.set(...)` around offset 13266595), so workspace groups
 * can arrive first; they must never count as an arrived project list.
 */
const projectKey = (hostId, id) => JSON.stringify([hostId, id]);
const unassignedKey = (hostId, id) => `__unassigned__:${hostId}:${projectKey(hostId, id)}`;

const GROUP_KEYS = [
  "pinned",
  "status:needs_input",
  "status:running",
  "status:failed",
  "status:attention",
  "status:done",
];

function collapsedValues({ hosts = [], projects = [] }) {
  let values = defaultHostTreePreferences();
  for (const hostId of hosts) values = applyPreferenceChange(values, { type: "toggleHost", hostId });
  for (const key of projects) values = applyPreferenceChange(values, { type: "toggleProject", projectKey: key });
  return values;
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

async function untilIdle(sync) {
  for (let i = 0; i < 200 && sync.isPending(); i += 1) await settled();
  assert.equal(sync.isPending(), false, "the queue should drain");
}

// ---------------------------------------------------------------------------
// Per-host pruning rule
// ---------------------------------------------------------------------------

test("hosts arrived but no project data yet: every collapsed project key is kept", () => {
  const values = collapsedValues({
    projects: [projectKey("srv_a", "p1"), projectKey("srv_b", "p2"), unassignedKey("srv_b", "p9")],
  });
  // Real arrival order: the host directory answers first, project and
  // workspace snapshots are still empty for every host.
  const scope = {
    hostIds: ["srv_a", "srv_b"],
    projectKeys: [],
    groupKeys: GROUP_KEYS,
    readyHostIds: [],
  };
  const pruned = pruneCollapsedKeys(values, scope);
  assert.deepEqual(pruned.collapsedProjects, values.collapsedProjects);
});

test("only the online ready host's stale keys are pruned; an offline host keeps all of its keys", () => {
  const values = collapsedValues({
    projects: [
      projectKey("srv_a", "p1"), // still exists on the ready host
      projectKey("srv_a", "gone"), // stale on the ready host -> prunable
      projectKey("srv_b", "p2"), // srv_b is offline: looks stale, must stay
      unassignedKey("srv_b", "p9"), // same for the unassigned placeholder
    ],
  });
  const scope = {
    hostIds: ["srv_a", "srv_b"],
    projectKeys: [projectKey("srv_a", "p1")],
    groupKeys: GROUP_KEYS,
    readyHostIds: ["srv_a"],
  };
  const pruned = pruneCollapsedKeys(values, scope);
  assert.deepEqual(pruned.collapsedProjects, [
    projectKey("srv_a", "p1"),
    projectKey("srv_b", "p2"),
    unassignedKey("srv_b", "p9"),
  ]);
});

test("once the offline host is online and its data arrived, its stale keys are pruned", () => {
  const values = collapsedValues({
    projects: [
      projectKey("srv_a", "p1"),
      projectKey("srv_a", "gone"),
      projectKey("srv_b", "p2"),
      projectKey("srv_b", "gone"),
      unassignedKey("srv_b", "p9"),
    ],
  });
  const scope = {
    hostIds: ["srv_a", "srv_b"],
    projectKeys: [projectKey("srv_a", "p1"), projectKey("srv_b", "p2")],
    groupKeys: GROUP_KEYS,
    readyHostIds: ["srv_a", "srv_b"],
  };
  const pruned = pruneCollapsedKeys(values, scope);
  assert.deepEqual(pruned.collapsedProjects, [projectKey("srv_a", "p1"), projectKey("srv_b", "p2")]);
});

test("a host removed from the directory loses its collapsed host key", () => {
  const values = collapsedValues({
    hosts: ["srv_gone", "srv_here"],
    projects: [projectKey("srv_here", "p1"), projectKey("srv_gone", "p_old")],
  });
  const scope = {
    hostIds: ["srv_here"],
    projectKeys: [projectKey("srv_here", "p1")],
    groupKeys: GROUP_KEYS,
    readyHostIds: ["srv_here"],
  };
  const pruned = pruneCollapsedKeys(values, scope);
  assert.deepEqual(pruned.collapsedHosts, ["srv_here"]);
  // srv_gone is no longer configured, so its project keys cannot be attributed
  // to a ready host either; the host key itself is dropped as before.
  assert.deepEqual(pruned.collapsedProjects, [projectKey("srv_here", "p1"), projectKey("srv_gone", "p_old")]);
});

test("keys whose owning host cannot be determined are always kept", () => {
  const values = collapsedValues({
    projects: ["not-a-project-key", '["srv_a"]', projectKey("srv_a", "gone")],
  });
  const scope = {
    hostIds: ["srv_a"],
    projectKeys: [],
    groupKeys: GROUP_KEYS,
    readyHostIds: ["srv_a"],
  };
  const pruned = pruneCollapsedKeys(values, scope);
  assert.deepEqual(pruned.collapsedProjects, ["not-a-project-key", '["srv_a"]']);
});

// ---------------------------------------------------------------------------
// The real arrival sequence through the save controller
// ---------------------------------------------------------------------------

test("saving during the hosts-first window keeps keys; later saves prune only ready hosts' stale keys", async () => {
  const initial = collapsedValues({
    hosts: ["srv_a", "srv_b"],
    projects: [
      projectKey("srv_a", "p1"),
      projectKey("srv_a", "gone"),
      projectKey("srv_b", "p2"),
      projectKey("srv_b", "gone"),
    ],
  });
  let document = { revision: "r1", values: initial };
  const save = async (values, revision) => {
    if (revision !== document.revision) return false;
    document = { revision: `r${Number(document.revision.slice(1)) + 1}`, values };
    return true;
  };
  let scope = { prunable: false, hostIds: [], projectKeys: [], groupKeys: GROUP_KEYS, readyHostIds: [] };
  const sync = createPreferenceSync({
    getSettings: () => document,
    save,
    onChange: () => {},
    onConflict: () => assert.fail("no conflict expected"),
    settle: async () => {},
    transform: (values) => (scope.prunable ? pruneCollapsedKeys(values, scope) : values),
  });

  // 1) The host directory arrives first; no project or workspace data yet.
  scope = { prunable: true, hostIds: ["srv_a", "srv_b"], projectKeys: [], groupKeys: GROUP_KEYS, readyHostIds: [] };
  sync.submit({ type: "toggleGroup", groupKey: "pinned" });
  await untilIdle(sync);
  assert.deepEqual(
    document.values.collapsedProjects,
    initial.collapsedProjects,
    "a save before any project data arrived must keep every project key",
  );

  // 2) srv_a's snapshot arrives; srv_b stays offline.
  scope = {
    prunable: true,
    hostIds: ["srv_a", "srv_b"],
    projectKeys: [projectKey("srv_a", "p1")],
    groupKeys: GROUP_KEYS,
    readyHostIds: ["srv_a"],
  };
  sync.submit({ type: "toggleGroup", groupKey: "status:running" });
  await untilIdle(sync);
  assert.deepEqual(document.values.collapsedProjects, [
    projectKey("srv_a", "p1"),
    projectKey("srv_b", "p2"),
    projectKey("srv_b", "gone"),
  ]);

  // 3) srv_b reconnects and its snapshot arrives: its stale key is cleared.
  scope = {
    prunable: true,
    hostIds: ["srv_a", "srv_b"],
    projectKeys: [projectKey("srv_a", "p1"), projectKey("srv_b", "p2")],
    groupKeys: GROUP_KEYS,
    readyHostIds: ["srv_a", "srv_b"],
  };
  sync.submit({ type: "toggleGroup", groupKey: "pinned" });
  await untilIdle(sync);
  assert.deepEqual(document.values.collapsedProjects, [projectKey("srv_a", "p1"), projectKey("srv_b", "p2")]);
});

// ---------------------------------------------------------------------------
// Key attribution (hostIdOfProjectKey)
// ---------------------------------------------------------------------------

test("hostIdOfProjectKey parses the SDK JSON key format, including escaped characters", () => {
  assert.equal(hostIdOfProjectKey(projectKey("srv_a", "p1")), "srv_a");
  const trickyHost = 'srv:"x][\\';
  assert.equal(hostIdOfProjectKey(JSON.stringify([trickyHost, "p1"])), trickyHost);
  assert.equal(hostIdOfProjectKey(JSON.stringify(["srv_a", 'p"1]['])), "srv_a");
});

test("hostIdOfProjectKey resolves unassigned placeholders via the inner ref key", () => {
  assert.equal(hostIdOfProjectKey(unassignedKey("srv_b", "p9")), "srv_b");
  // A hostId that itself contains the `:[` separator sequence: the split is
  // validated against the inner ref key's hostId, not guessed.
  const trickyHost = 'a:["b';
  assert.equal(hostIdOfProjectKey(unassignedKey(trickyHost, "p9")), trickyHost);
});

test("hostIdOfProjectKey returns null for keys it cannot attribute", () => {
  const unattributable = [
    "",
    "not-a-project-key",
    '["srv_a"]',
    '["srv_a","p","extra"]',
    '{"hostId":"srv_a"}',
    "__unassigned__:srv_a:not-json",
    // Inner ref key names a different host than the placeholder prefix.
    `__unassigned__:srv_a:${JSON.stringify(["srv_other", "p"])}`,
  ];
  for (const key of unattributable) {
    assert.equal(hostIdOfProjectKey(key), null, key);
  }
});

// ---------------------------------------------------------------------------
// Scope construction (buildCollapseKeyScope)
// ---------------------------------------------------------------------------

test("buildCollapseKeyScope marks only online hosts whose project refs have arrived as ready", () => {
  const scope = buildCollapseKeyScope({
    hosts: [
      { serverId: "srv_a", status: "online" },
      { serverId: "srv_b", status: "offline" },
      { serverId: "srv_c", status: "online" }, // no data arrived yet
    ],
    projects: [{ key: projectKey("srv_a", "p1"), hostId: "srv_a" }],
    projectGroups: [],
    groupKeys: GROUP_KEYS,
  });
  assert.equal(scope.prunable, true);
  assert.deepEqual([...scope.hostIds], ["srv_a", "srv_b", "srv_c"]);
  assert.deepEqual([...scope.readyHostIds], ["srv_a"]);
  assert.deepEqual([...scope.projectKeys], [projectKey("srv_a", "p1")]);
});

test("buildCollapseKeyScope is not prunable before the host directory answers", () => {
  const scope = buildCollapseKeyScope({ hosts: [], projects: [], projectGroups: [], groupKeys: GROUP_KEYS });
  assert.equal(scope.prunable, false);
  assert.deepEqual([...scope.readyHostIds], []);
});

test("buildCollapseKeyScope builds unassigned keys from workspace groups without marking their host ready", () => {
  // The host fills its workspace map and its project map from two separate
  // responses (see the arrival-sequence test below), so a workspace group can
  // belong to a project whose ref has not arrived yet. Such a group only
  // yields an "unassigned (syncing)" placeholder; it is not proof that the
  // host's project list is complete.
  const scope = buildCollapseKeyScope({
    hosts: [
      { serverId: "srv_b", status: "online" },
      { serverId: "srv_c", status: "connecting" },
    ],
    projects: [],
    projectGroups: [
      { key: projectKey("srv_b", "p9"), metaHostId: "srv_b" },
      { key: projectKey("srv_c", "p8"), metaHostId: "srv_c" },
      { key: projectKey("srv_x", "p7"), metaHostId: null }, // unattributable group
    ],
    groupKeys: GROUP_KEYS,
  });
  // Neither host is ready: srv_b is online but its project list has not
  // arrived, and srv_c is still connecting.
  assert.deepEqual([...scope.readyHostIds], []);
  assert.deepEqual([...scope.projectKeys], [unassignedKey("srv_b", "p9"), unassignedKey("srv_c", "p8")]);
});

test("saving after an online host's workspace groups arrived but before its project list keeps every regular project key", async () => {
  const initial = collapsedValues({
    projects: [projectKey("srv_a", "p1"), projectKey("srv_a", "gone"), unassignedKey("srv_a", "p9")],
  });
  let document = { revision: "r1", values: initial };
  const save = async (values, revision) => {
    if (revision !== document.revision) return false;
    document = { revision: `r${Number(document.revision.slice(1)) + 1}`, values };
    return true;
  };
  const hosts = [{ serverId: "srv_a", status: "online" }];
  let projects = [];
  // The workspace list lands first. Its group names a project whose ref is
  // not registered yet, which the tree shows as "未分组工作区（同步中）".
  let projectGroups = [{ key: projectKey("srv_a", "p9"), metaHostId: "srv_a" }];
  const sync = createPreferenceSync({
    getSettings: () => document,
    save,
    onChange: () => {},
    onConflict: () => assert.fail("no conflict expected"),
    settle: async () => {},
    transform: (values) => {
      const scope = buildCollapseKeyScope({ hosts, projects, projectGroups, groupKeys: GROUP_KEYS });
      return scope.prunable ? pruneCollapsedKeys(values, scope) : values;
    },
  });

  // 1) Save inside the window: the host is online and its groups arrived, but
  //    its project list is still empty. Nothing may be pruned.
  sync.submit({ type: "toggleGroup", groupKey: "pinned" });
  await untilIdle(sync);
  assert.deepEqual(
    document.values.collapsedProjects,
    [projectKey("srv_a", "p1"), projectKey("srv_a", "gone"), unassignedKey("srv_a", "p9")],
    "a save before the project list arrived must keep every project key of the host",
  );

  // 2) The project list arrives: p1 and p9 exist, "gone" is genuinely stale.
  //    The tree now shows p9 under its real project key, so the transitional
  //    placeholder key is stale too and is cleared with the same save.
  projects = [
    { key: projectKey("srv_a", "p1"), hostId: "srv_a" },
    { key: projectKey("srv_a", "p9"), hostId: "srv_a" },
  ];
  sync.submit({ type: "toggleGroup", groupKey: "status:running" });
  await untilIdle(sync);
  assert.deepEqual(document.values.collapsedProjects, [projectKey("srv_a", "p1")]);
});

test("buildCollapseKeyScope prefers the project ref's host over the group metadata", () => {
  const scope = buildCollapseKeyScope({
    hosts: [{ serverId: "srv_a", status: "online" }],
    projects: [{ key: projectKey("srv_a", "p1"), hostId: "srv_a" }],
    projectGroups: [{ key: projectKey("srv_a", "p1"), metaHostId: "srv_stale" }],
    groupKeys: GROUP_KEYS,
  });
  assert.deepEqual([...scope.projectKeys], [projectKey("srv_a", "p1")], "no unassigned duplicate for a registered project");
  assert.deepEqual([...scope.readyHostIds], ["srv_a"]);
});

test("the builder-driven scope keeps an offline host's keys through the whole arrival sequence", async () => {
  const initial = collapsedValues({
    projects: [
      projectKey("srv_a", "p1"),
      projectKey("srv_a", "gone"),
      projectKey("srv_b", "p2"),
      projectKey("srv_b", "gone"),
      unassignedKey("srv_b", "p9"),
    ],
  });
  let document = { revision: "r1", values: initial };
  const save = async (values, revision) => {
    if (revision !== document.revision) return false;
    document = { revision: `r${Number(document.revision.slice(1)) + 1}`, values };
    return true;
  };
  const hosts = [
    { serverId: "srv_a", status: "online" },
    { serverId: "srv_b", status: "offline" },
  ];
  let projects = [];
  let projectGroups = [];
  const sync = createPreferenceSync({
    getSettings: () => document,
    save,
    onChange: () => {},
    onConflict: () => assert.fail("no conflict expected"),
    settle: async () => {},
    transform: (values) => {
      const scope = buildCollapseKeyScope({ hosts, projects, projectGroups, groupKeys: GROUP_KEYS });
      return scope.prunable ? pruneCollapsedKeys(values, scope) : values;
    },
  });

  // 1) Hosts arrived, no project or workspace data yet.
  sync.submit({ type: "toggleGroup", groupKey: "pinned" });
  await untilIdle(sync);
  assert.deepEqual(document.values.collapsedProjects, initial.collapsedProjects);

  // 2) Snapshots arrive; srv_b is still offline.
  projects = [
    { key: projectKey("srv_a", "p1"), hostId: "srv_a" },
    { key: projectKey("srv_b", "p2"), hostId: "srv_b" },
  ];
  projectGroups = [{ key: projectKey("srv_b", "p9"), metaHostId: "srv_b" }];
  sync.submit({ type: "toggleGroup", groupKey: "status:running" });
  await untilIdle(sync);
  assert.deepEqual(document.values.collapsedProjects, [
    projectKey("srv_a", "p1"),
    projectKey("srv_b", "p2"),
    projectKey("srv_b", "gone"),
    unassignedKey("srv_b", "p9"),
  ]);

  // 3) srv_b reconnects: only its genuinely stale key is cleared.
  hosts[1] = { serverId: "srv_b", status: "online" };
  sync.submit({ type: "toggleGroup", groupKey: "pinned" });
  await untilIdle(sync);
  assert.deepEqual(document.values.collapsedProjects, [
    projectKey("srv_a", "p1"),
    projectKey("srv_b", "p2"),
    unassignedKey("srv_b", "p9"),
  ]);
});

// ---------------------------------------------------------------------------
// Projectless group keys (Paseo 0.21.4): `__projectless__:<hostId>`
// ---------------------------------------------------------------------------

const projectlessKey = (hostId) => `__projectless__:${hostId}`;

test("hostIdOfProjectKey attributes projectless group keys to their host", () => {
  assert.equal(hostIdOfProjectKey(projectlessKey("srv_a")), "srv_a");
  assert.equal(hostIdOfProjectKey("__projectless__:"), null, "an empty host suffix is unattributable");
});

test("buildCollapseKeyScope keeps projectless group keys as-is and never marks a host ready from them", () => {
  const scope = buildCollapseKeyScope({
    hosts: [{ serverId: "srv_a", status: "online" }],
    projects: [],
    projectGroups: [{ key: projectlessKey("srv_a"), metaHostId: "srv_a" }],
    groupKeys: GROUP_KEYS,
  });
  assert.deepEqual([...scope.projectKeys], [projectlessKey("srv_a")], "no __unassigned__ wrapper around a projectless key");
  assert.deepEqual([...scope.readyHostIds], [], "workspace groups alone never make a host ready");
  assert.equal(scope.prunable, true);
});

test("projectless collapse keys follow the per-host pruning rule", () => {
  const values = collapsedValues({
    projects: [projectlessKey("srv_a"), projectlessKey("srv_b")],
  });
  // srv_a is ready and its projectless group is gone -> pruned;
  // srv_b is offline -> its key must stay.
  const scope = {
    hostIds: ["srv_a", "srv_b"],
    projectKeys: [],
    groupKeys: GROUP_KEYS,
    readyHostIds: ["srv_a"],
  };
  assert.deepEqual(pruneCollapsedKeys(values, scope).collapsedProjects, [projectlessKey("srv_b")]);

  // While the group still exists its key is known and kept, even on a ready host.
  const scopeKnown = { ...scope, projectKeys: [projectlessKey("srv_a")] };
  assert.deepEqual(pruneCollapsedKeys(values, scopeKnown).collapsedProjects, values.collapsedProjects);
});

test("attributable projectless keys of directory hosts are never evicted by the stale cap", () => {
  // 201 unattributable keys exceed the cap; the projectless key of a host that
  // is still registered (but not ready) is attributable and must survive.
  const stale = Array.from({ length: 201 }, (_, index) => `not-a-ref-${index}`);
  const values = collapsedValues({ projects: [...stale, projectlessKey("srv_b")] });
  const scope = {
    hostIds: ["srv_b"],
    projectKeys: [],
    groupKeys: GROUP_KEYS,
    readyHostIds: [],
    prunable: true,
  };
  const pruned = pruneCollapsedKeys(values, scope);
  assert.ok(pruned.collapsedProjects.includes(projectlessKey("srv_b")));
  assert.equal(pruned.collapsedProjects.length, 201, "200 capped stale keys + the attributable projectless key");
});