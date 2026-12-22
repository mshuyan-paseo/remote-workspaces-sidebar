import assert from "node:assert/strict";
import test from "node:test";
import { createPreferenceSync } from "../client/preference-sync.ts";
import {
  applyPreferenceChange,
  defaultHostTreePreferences,
  hostTreePreferencesSchema,
  pruneCollapsedKeys,
} from "../shared/preferences.ts";

/**
 * Mimics the host's settings contract: a whole document is written against
 * the revision it was computed from, a stale revision is rejected, and a
 * stored write publishes a new revision.
 */
function fakeHost({ delayMs = 0, initial } = {}) {
  let document = { revision: "r1", values: initial ?? defaultHostTreePreferences() };
  const writes = [];
  let sequence = 1;
  return {
    writes,
    get settings() {
      return { values: document.values, revision: document.revision };
    },
    get stored() {
      return document.values;
    },
    /** Simulates another writer, e.g. the same device's settings screen. */
    externalWrite(change) {
      document = {
        revision: `r${(sequence += 1)}`,
        values: applyPreferenceChange(document.values, change),
      };
    },
    save: async (values, revision) => {
      const write = { values, revision, at: Date.now(), done: 0 };
      writes.push(write);
      if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
      if (revision !== document.revision) return false;
      sequence += 1;
      document = { revision: `r${sequence}`, values };
      write.done = Date.now();
      return true;
    },
  };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

async function untilIdle(sync) {
  for (let i = 0; i < 200 && sync.isPending(); i += 1) await settled();
  assert.equal(sync.isPending(), false, "the queue should drain");
}

function harness(options = {}) {
  const host = options.host ?? fakeHost();
  const displayed = [];
  const conflicts = [];
  const sync = createPreferenceSync({
    getSettings: () => host.settings,
    save: options.save ?? host.save,
    onChange: (values) => displayed.push(values),
    onConflict: () => conflicts.push(1),
    settle: async () => {},
    ...(options.transform ? { transform: options.transform } : {}),
  });
  return { host, sync, displayed, conflicts };
}

// ---------------------------------------------------------------------------
// The original defect: two changes within one save round trip
// ---------------------------------------------------------------------------

test("the former inline save logic loses the second of two quick changes", async () => {
  // This is what `updatePrefs` did before: every change was saved at once
  // against the revision that was on screen when the click happened.
  const host = fakeHost({ delayMs: 20 });
  const legacySave = (change) => {
    const { values, revision } = host.settings;
    void host.save(applyPreferenceChange(values, change), revision);
  };
  legacySave({ type: "toggleHost", hostId: "srv_a" });
  legacySave({ type: "toggleHost", hostId: "srv_b" });
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(host.writes.length, 2, "both saves were started concurrently");
  assert.deepEqual(host.stored.collapsedHosts, ["srv_a"], "srv_b was rejected and dropped");
});

test("quick successive changes are merged and each save uses the latest revision", async () => {
  const host = fakeHost({ delayMs: 20 });
  const { sync, displayed } = harness({ host });
  sync.submit({ type: "toggleHost", hostId: "srv_a" });
  sync.submit({ type: "toggleHost", hostId: "srv_b" });
  // The view shows both clicks at once, before anything is stored.
  assert.deepEqual(displayed.at(-1).collapsedHosts, ["srv_a", "srv_b"]);
  assert.equal(host.writes.length, 1, "only one save is in flight at a time");
  await untilIdle(sync);

  assert.equal(host.writes.length, 2);
  assert.deepEqual(host.writes[0].values.collapsedHosts, ["srv_a"]);
  assert.deepEqual(host.writes[1].values.collapsedHosts, ["srv_a", "srv_b"]);
  assert.equal(host.writes[1].revision, "r2", "the second save uses the revision the first one published");
  assert.ok(host.writes[1].at >= host.writes[0].done, "the second save starts after the first settles");
  assert.deepEqual(host.stored.collapsedHosts, ["srv_a", "srv_b"]);
});

test("collapse-all followed by expanding one host keeps both operations", async () => {
  const host = fakeHost({ delayMs: 10 });
  const { sync } = harness({ host });
  sync.submit({ type: "setAllCollapsed", hostIds: ["srv_a", "srv_b"], projectKeys: [], collapsed: true });
  sync.submit({ type: "toggleHost", hostId: "srv_a" });
  await untilIdle(sync);
  assert.deepEqual(host.stored.collapsedHosts, ["srv_b"]);
});

test("many rapid changes are coalesced into one follow-up save", async () => {
  const host = fakeHost({ delayMs: 10 });
  const { sync } = harness({ host });
  for (const hostId of ["srv_a", "srv_b", "srv_c", "srv_d"]) {
    sync.submit({ type: "toggleHost", hostId });
  }
  await untilIdle(sync);
  assert.equal(host.writes.length, 2, "the first write plus one merged follow-up");
  assert.deepEqual(
    [...host.stored.collapsedHosts].sort(),
    ["srv_a", "srv_b", "srv_c", "srv_d"],
  );
});

test("a save rejected because the host moved on is replayed on top of the newer document", async () => {
  const host = fakeHost();
  // Someone else saves between our read and our write.
  const inner = host.save;
  host.save = async (values, revision) => {
    // Before our first write lands, another writer bumps the revision.
    if (host.writes.length === 0) host.externalWrite({ type: "viewMode", value: "status" });
    return inner(values, revision);
  };
  const { sync, conflicts } = harness({ host, save: host.save });
  sync.submit({ type: "toggleHost", hostId: "srv_a" });
  await untilIdle(sync);
  assert.deepEqual(conflicts, [], "the merge succeeds, so nothing is reported");
  assert.equal(host.stored.viewMode, "status", "the other writer's change is kept");
  assert.deepEqual(host.stored.collapsedHosts, ["srv_a"], "our change is kept too");
});

test("a second rejection rolls back to the host document and reports a conflict", async () => {
  const host = fakeHost();
  host.save = async () => {
    host.externalWrite({ type: "sort", value: "name" });
    return false;
  };
  const { sync, displayed, conflicts } = harness({ host });
  sync.submit({ type: "toggleHost", hostId: "srv_a" });
  await untilIdle(sync);
  assert.equal(conflicts.length, 1);
  assert.deepEqual(host.stored.collapsedHosts, []);
  assert.deepEqual(displayed.at(-1).collapsedHosts, [], "the view returns to the stored document");
});

test("changes are ignored until the settings document is ready, then adopted", () => {
  let ready = null;
  const displayed = [];
  const sync = createPreferenceSync({
    getSettings: () => ready,
    save: async () => true,
    onChange: (values) => displayed.push(values),
    onConflict: () => assert.fail("no conflict expected"),
  });
  sync.submit({ type: "toggleHost", hostId: "srv_a" });
  assert.deepEqual(displayed, [], "nothing changes while settings are unavailable");
  ready = { revision: "r1", values: applyPreferenceChange(defaultHostTreePreferences(), { type: "toggleHost", hostId: "srv_old" }) };
  sync.sync();
  assert.deepEqual(sync.getValues().collapsedHosts, ["srv_old"]);
});

test("a later host update is adopted only while nothing is unsaved", async () => {
  const host = fakeHost();
  const { sync } = harness({ host });
  host.externalWrite({ type: "viewMode", value: "status" });
  sync.sync();
  assert.equal(sync.getValues().viewMode, "status", "an idle controller follows the host");
  assert.equal(host.stored.viewMode, "status");
});

test("the transform runs on every saved document", async () => {
  const host = fakeHost();
  const seen = [];
  const { sync } = harness({
    host,
    transform: (values) => {
      seen.push(values);
      return { ...values, collapsedGroups: [] };
    },
  });
  sync.submit({ type: "toggleGroup", groupKey: "pinned" });
  await untilIdle(sync);
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0].collapsedGroups, ["pinned"]);
  assert.deepEqual(host.stored.collapsedGroups, [], "the pruned document is what gets stored");
});

// ---------------------------------------------------------------------------
// Collapse key pruning
// ---------------------------------------------------------------------------

// Project keys use the real SDK format: JSON.stringify([hostId, id])
// (createEntityRefs in @getpaseo/plugin/dist/client/refs.js).
const projectKey = (hostId, id) => JSON.stringify([hostId, id]);

test("pruneCollapsedKeys drops keys of removed hosts and projects and keeps the rest", () => {
  const oldKey = projectKey("srv_here", "project_old");
  const goneKey = projectKey("srv_here", "project_gone");
  const values = applyPreferenceChange(
    applyPreferenceChange(
      applyPreferenceChange(
        applyPreferenceChange(defaultHostTreePreferences(), { type: "toggleHost", hostId: "srv_gone" }),
        { type: "toggleHost", hostId: "srv_here" },
      ),
      { type: "toggleProject", projectKey: oldKey },
    ),
    { type: "toggleProject", projectKey: goneKey },
  );
  const pruned = pruneCollapsedKeys(values, {
    hostIds: ["srv_here", "srv_other"],
    projectKeys: [oldKey, projectKey("srv_here", "project_new")],
    groupKeys: ["pinned", "status:running"],
    readyHostIds: ["srv_here", "srv_other"],
  });
  assert.deepEqual(pruned.collapsedHosts, ["srv_here"]);
  assert.deepEqual(pruned.collapsedProjects, [oldKey], "an existing project key survives; a stale key of a ready host is dropped");
  assert.deepEqual(pruned.collapsedGroups, []);
  // The schema still accepts the pruned document.
  assert.deepEqual(hostTreePreferencesSchema.parse(pruned), pruned);
});

test("pruneCollapsedKeys returns the same object when nothing is stale", () => {
  const values = applyPreferenceChange(defaultHostTreePreferences(), { type: "toggleHost", hostId: "srv_a" });
  const scope = { hostIds: ["srv_a"], projectKeys: [], groupKeys: [], readyHostIds: ["srv_a"] };
  assert.equal(pruneCollapsedKeys(values, scope), values);
});

test("a pruned document is what the controller saves once the scope is prunable", async () => {
  const host = fakeHost({
    initial: applyPreferenceChange(defaultHostTreePreferences(), { type: "toggleHost", hostId: "srv_gone" }),
  });
  let scope = { prunable: false, hostIds: [], projectKeys: [], groupKeys: [], readyHostIds: [] };
  const { sync } = harness({ host, transform: (values) => (scope.prunable ? pruneCollapsedKeys(values, scope) : values) });
  sync.submit({ type: "toggleHost", hostId: "srv_here" });
  await untilIdle(sync);
  assert.deepEqual(host.stored.collapsedHosts, ["srv_gone", "srv_here"], "no pruning before the directory loads");
  scope = { prunable: true, hostIds: ["srv_here"], projectKeys: [], groupKeys: [], readyHostIds: ["srv_here"] };
  sync.submit({ type: "toggleProject", projectKey: projectKey("srv_here", "p") });
  await untilIdle(sync);
  assert.deepEqual(host.stored.collapsedHosts, ["srv_here"]);
  assert.deepEqual(host.stored.collapsedProjects, [], "the stale project key of a ready host is pruned on save");
});

// ---------------------------------------------------------------------------
// RWS-R46-01 (dispatch 137-D, audit-136-z2 §4.3): a change submitted WHILE a
// rejected save is in flight must survive the replay.
//
// Root cause: the replay rebuilt `values` from `batch` only, so changes that
// arrived during the rejected round trip stayed queued but were absent from the
// next `transform(values)` document — silently lost from both view and store
// with zero conflicts reported.
//
// Every interleaving below is constructed with hand-driven deferred answers (the host
// decides acceptance when the write LANDS, exactly like the real revision-checked
// store), never with sleeps that gamble on timing.
// ---------------------------------------------------------------------------

function deferredAnswer() {
  let resolve;
  const promise = new Promise((res) => { resolve = res; });
  return { promise, resolve };
}

/**
 * Host whose saves answer only when the test settles them. Acceptance is
 * evaluated at answer time against the revision published then, so an external
 * writer that lands first genuinely rejects the in-flight save.
 */
function pendingHost({ initial } = {}) {
  let document = { revision: "r1", values: initial ?? defaultHostTreePreferences() };
  let sequence = 1;
  const writes = [];
  const pending = [];
  const tryStore = (values, revision) => {
    if (revision !== document.revision) return false;
    sequence += 1;
    document = { revision: `r${sequence}`, values };
    return true;
  };
  return {
    writes,
    pending,
    get settings() {
      return { values: document.values, revision: document.revision };
    },
    get stored() {
      return document.values;
    },
    externalWrite(change) {
      sequence += 1;
      document = { revision: `r${sequence}`, values: applyPreferenceChange(document.values, change) };
    },
    save: async (values, revision) => {
      const write = { values, revision, at: Date.now(), done: 0 };
      writes.push(write);
      const gate = deferredAnswer();
      pending.push({ write, gate });
      const accepted = await gate.promise;
      write.done = Date.now();
      return accepted;
    },
    /** Land the oldest in-flight write with the real revision-checked semantics. */
    settleNext() {
      const entry = pending.shift();
      assert.ok(entry, "expected an in-flight save to settle");
      entry.gate.resolve(tryStore(entry.write.values, entry.write.revision));
    },
  };
}

const drainMicrotasks = async () => {
  for (let i = 0; i < 100; i += 1) await Promise.resolve();
};

test("RWS-R46-01: a change submitted while a rejected save is in flight survives the replay", async () => {
  const host = pendingHost();
  const { sync, displayed, conflicts } = harness({ host });

  // A is in flight against r1.
  sync.submit({ type: "toggleHost", hostId: "srv_a" });
  await drainMicrotasks();
  assert.equal(host.writes.length, 1);

  // Another writer (the settings screen writes the same device document) lands
  // first and publishes r2 with its own collapse.
  host.externalWrite({ type: "toggleHost", hostId: "srv_x" });
  // The user clicks again inside A's round trip: B is queued, not yet saved.
  sync.submit({ type: "toggleHost", hostId: "srv_b" });
  await drainMicrotasks();
  assert.equal(host.writes.length, 1, "still a single in-flight save");
  assert.deepEqual(sync.getValues().collapsedHosts, ["srv_a", "srv_b"], "the view shows both clicks");

  // A lands late and is rejected (r1 is stale).
  host.settleNext();
  await drainMicrotasks();
  assert.equal(host.writes.length, 2, "the replay starts exactly one follow-up save");
  assert.equal(host.writes[1].revision, "r2", "the replay writes against the newer revision");

  host.settleNext();
  await untilIdle(sync);

  assert.deepEqual(conflicts, [], "the merge succeeded, so no conflict may be reported");
  assert.deepEqual(
    host.stored.collapsedHosts,
    ["srv_x", "srv_a", "srv_b"],
    "the other writer's collapse AND both of our clicks are stored",
  );
  assert.deepEqual(
    host.writes[1].values.collapsedHosts,
    ["srv_x", "srv_a", "srv_b"],
    "the replayed document carries the in-flight change too",
  );
  assert.deepEqual(displayed.at(-1).collapsedHosts, host.stored.collapsedHosts, "view and store agree");
  assert.equal(sync.isPending(), false);
  assert.equal(new Set(host.stored.collapsedHosts).size, host.stored.collapsedHosts.length, "no key applied twice");
});

test("RWS-R46-01: an in-flight undo of the rejected batch is replayed in order, not double-applied", async () => {
  const host = pendingHost();
  const { sync, conflicts } = harness({ host });

  sync.submit({ type: "toggleHost", hostId: "srv_a" });
  await drainMicrotasks();
  host.externalWrite({ type: "toggleHost", hostId: "srv_x" });
  // The user changes their mind inside the round trip: collapse srv_a, then expand it again.
  sync.submit({ type: "toggleHost", hostId: "srv_a" });
  await drainMicrotasks();
  assert.deepEqual(sync.getValues().collapsedHosts, [], "locally the undo already cancelled the collapse");

  host.settleNext();
  await drainMicrotasks();
  host.settleNext();
  await untilIdle(sync);

  assert.deepEqual(conflicts, []);
  assert.deepEqual(
    host.stored.collapsedHosts,
    ["srv_x"],
    "toggle semantics survive: A then its undo cancel out, the other writer's key stays",
  );
});

test("RWS-R46-01: a third change during the replay round trip is neither duplicated nor lost", async () => {
  const host = pendingHost();
  const { sync, conflicts } = harness({ host });

  sync.submit({ type: "toggleHost", hostId: "srv_a" });
  await drainMicrotasks();
  host.externalWrite({ type: "toggleHost", hostId: "srv_x" });
  sync.submit({ type: "toggleHost", hostId: "srv_b" });
  await drainMicrotasks();

  // A is rejected; the replay save is now in flight.
  host.settleNext();
  await drainMicrotasks();
  assert.equal(host.writes.length, 2);

  // C arrives while the replay itself is in flight.
  sync.submit({ type: "toggleHost", hostId: "srv_c" });
  await drainMicrotasks();
  assert.equal(host.writes.length, 2, "C merges into the following batch, no concurrent save");

  host.settleNext();
  await drainMicrotasks();
  assert.equal(host.writes.length, 3, "one follow-up batch for C");
  host.settleNext();
  await untilIdle(sync);

  assert.deepEqual(conflicts, []);
  assert.deepEqual(host.stored.collapsedHosts, ["srv_x", "srv_a", "srv_b", "srv_c"]);
  assert.equal(new Set(host.stored.collapsedHosts).size, 4, "nothing applied twice");
  assert.equal(host.writes[2].revision, "r3", "each batch uses the revision the previous save published");
});

test("RWS-R46-01: a second rejection still rolls back once and reports one conflict with in-flight changes", async () => {
  const host = pendingHost();
  const { sync, displayed, conflicts } = harness({ host });

  sync.submit({ type: "toggleHost", hostId: "srv_a" });
  await drainMicrotasks();
  host.externalWrite({ type: "toggleHost", hostId: "srv_x" });
  sync.submit({ type: "toggleHost", hostId: "srv_b" });
  await drainMicrotasks();

  // First rejection → replay.
  host.settleNext();
  await drainMicrotasks();
  assert.equal(host.writes.length, 2);
  // The replay is rejected too, and the host moved on again: no second replay.
  host.externalWrite({ type: "sort", value: "name" });
  host.settleNext();
  await untilIdle(sync);

  assert.equal(conflicts.length, 1, "exactly one conflict report");
  assert.equal(host.writes.length, 2, "no third save after the rollback");
  assert.deepEqual(host.stored.collapsedHosts, ["srv_x"], "our changes are rolled back, the other writer's stays");
  assert.deepEqual(displayed.at(-1).collapsedHosts, ["srv_x"], "the view returns to the host document");
  assert.equal(host.stored.sort, "name");
  assert.equal(sync.isPending(), false);
});
