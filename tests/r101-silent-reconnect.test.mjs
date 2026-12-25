/**
 * R101 (dispatch 240-I) — silent host reconnect delivers a fresh snapshot
 * through the SAME owned subscription without ever calling observer.error.
 *
 * The fake below mirrors `@getpaseo/client/dist/connection/owned.js`:
 *   - `observe()` keeps one `registration` + `observers` set per subscription;
 *   - `disconnected()` (lines 106-111) only clears the client-side route state;
 *     it never notifies observers;
 *   - `restore()` (lines 206-210) restarts each registration, the server sends a
 *     fresh full snapshot and lines 61-73 call `deliver(observer)` →
 *     `observer.snapshot(value)` again through the same observer object.
 * The directory never sees an `error`, a `release` or a new `agents.list`
 * subscription for this reconnect. Every later snapshot is a new authoritative
 * baseline generation that must be paginated completely and committed atomically.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  OfficialAgentStateDirectory,
  agentStateKey,
  deriveOfficialAgentBucket,
} from "../client/official-agent-state.ts";

const NOW = Date.parse("2026-12-24T12:00:00.000Z");
const at = (minutesAgo) => new Date(NOW - minutesAgo * 60_000).toISOString();
const keyOf = (id, hostId = "h1") => agentStateKey(hostId, id);

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  await Promise.resolve();
};

function agent(id, extra = {}) {
  return {
    id,
    status: "idle",
    updatedAt: at(5),
    createdAt: at(30),
    waitingOn: null,
    backgroundWork: { count: 0, runningCount: 0, heartbeatCount: 0 },
    pendingPermissions: [],
    requiresAttention: false,
    attentionReason: null,
    archivedAt: null,
    background: false,
    title: id,
    ...extra,
  };
}

function createFakeScheduler() {
  let seq = 0;
  const tasks = new Map();
  const scheduled = [];
  const scheduler = {
    setTimeout(callback, delayMs) {
      seq += 1;
      const id = seq;
      tasks.set(id, { callback, delayMs, cancelled: false });
      scheduled.push({ id, delayMs });
      return id;
    },
    clearTimeout(handle) {
      const task = tasks.get(handle);
      if (!task) return;
      task.cancelled = true;
      tasks.delete(handle);
    },
  };
  return {
    scheduler,
    scheduled,
    pendingDelays() { return [...tasks.values()].filter((task) => !task.cancelled).map((task) => task.delayMs); },
    pendingCount() { return [...tasks.values()].filter((task) => !task.cancelled).length; },
    async runNext() {
      const next = [...tasks.entries()].find(([, task]) => !task.cancelled);
      if (!next) throw new Error("no pending reconnect timer");
      const [id, task] = next;
      tasks.delete(id);
      await task.callback();
      await flush();
      return task.delayMs;
    },
  };
}

/**
 * OwnedSubscriptions-shaped host double. `disconnect` is silent and `reconnect`
 * re-delivers a full first-page snapshot through the same observer; only an
 * explicit `failActive()` calls `observer.error`.
 */
function createOwnedSubscriptionHost(serverId, initialAgents) {
  let current = new Map(initialAgents.map((entry) => [entry.id, { ...entry }]));
  let activeRecord = null;
  let hook = null;
  let seq = 0;
  const calls = [];
  const records = [];
  const buildPlainResponse = (options = {}) => {
    const includeBackground = Boolean(options.includeBackground || options.filter?.includeBackground);
    const includeArchived = options.filter?.includeArchived === true;
    const all = [...current.values()].filter((entry) => (includeBackground || !entry.background) && (includeArchived || !entry.archivedAt));
    const limit = options.page?.limit ?? 200;
    const offset = Number(options.page?.cursor ?? 0) || 0;
    const slice = all.slice(offset, offset + limit);
    const nextOffset = offset + slice.length;
    return {
      requestId: `req-${++seq}`,
      entries: slice.map((entry) => ({ agent: { ...entry }, project: null })),
      pageInfo: {
        hasMore: nextOffset < all.length,
        nextCursor: nextOffset < all.length ? String(nextOffset) : null,
        prevCursor: offset > 0 ? String(offset) : null,
        totalCount: all.length,
      },
    };
  };
  const host = {
    serverId,
    calls,
    records,
    get activeRecord() { return activeRecord; },
    get releases() { return records.reduce((count, record) => count + record.releases, 0); },
    setHook(next) { hook = next; },
    setAgents(next) { current = new Map(next.map((entry) => [entry.id, { ...entry }])); },
    buildPlainResponse,
    /** OwnedSubscriptions.disconnected(): transport drops, no observer callback at all. */
    disconnect(record) {
      assert.ok(record && !record.released, "only an active subscription can lose its transport");
      record.connected = false;
      record.disconnects += 1;
    },
    /** OwnedSubscriptions.restore(): same subscription/observer, fresh authoritative snapshot, no error. */
    reconnect(record) {
      assert.ok(record && !record.released && record.rawObserver, "reconnect requires the retained observer");
      record.connected = true;
      record.snapshots += 1;
      const response = buildPlainResponse({
        includeBackground: true,
        filter: { includeArchived: false, includeBackground: true },
        page: { limit: record.listenLimit },
      });
      record.rawObserver.snapshot({
        requestId: `reconnect-${++seq}`,
        subscriptionId: record.subscriptionId,
        entries: response.entries,
        pageInfo: response.pageInfo,
      });
    },
    emitSnapshot(record, snapshot) { record.rawObserver?.snapshot(snapshot); },
    pushUpsert(snapshot) {
      current.set(snapshot.id, { ...snapshot });
      if (!activeRecord?.connected) return;
      activeRecord.observer?.update({ type: "agent_update", payload: { kind: "upsert", agent: { ...snapshot }, subscriptionId: activeRecord.subscriptionId } });
    },
    pushRemove(id) {
      current.delete(id);
      if (!activeRecord?.connected) return;
      activeRecord.observer?.update({ type: "agent_update", payload: { kind: "remove", agentId: id, subscriptionId: activeRecord.subscriptionId } });
    },
    failActive() { activeRecord?.observer?.error?.(new Error("subscription failed")); },
  };
  const api = {
    agents: {
      list: async (options = {}) => {
        const call = { index: calls.length, options: JSON.parse(JSON.stringify(options)), cursor: options.page?.cursor ?? null, subscribe: Boolean(options.subscribe) };
        calls.push(call);
        if (hook) {
          const intercepted = await hook(options, call, host);
          if (intercepted !== undefined) return intercepted;
        }
        const response = buildPlainResponse(options);
        if (!options.subscribe) return response;
        const subscriptionId = `sub-${serverId}-${records.length + 1}`;
        const record = {
          subscriptionId,
          observer: null,
          rawObserver: null,
          released: false,
          releases: 0,
          connected: true,
          disconnects: 0,
          snapshots: 1,
          listenLimit: options.page?.limit ?? 200,
          initialEntries: response.entries,
          initialPageInfo: response.pageInfo,
        };
        const subscription = {
          subscriptionId,
          subscribe(observer) {
            record.observer = observer;
            record.rawObserver = observer;
            activeRecord = record;
            // OwnedSubscriptions.subscribe(): deliver cached snapshot + buffered updates.
            observer.snapshot({ requestId: response.requestId, subscriptionId, entries: record.initialEntries, pageInfo: record.initialPageInfo });
            return () => {
              if (record.observer === observer) record.observer = null;
              if (activeRecord === record) activeRecord = null;
            };
          },
          release: async () => {
            if (record.released) return;
            record.released = true;
            record.connected = false;
            record.releases += 1;
            record.observer = null;
            if (activeRecord === record) activeRecord = null;
          },
        };
        records.push(record);
        return { ...response, subscriptionId, subscription };
      },
    },
  };
  return { host, api };
}

function harness(initialAgents, pageLimit = 2) {
  const { host, api } = createOwnedSubscriptionHost("h1", initialAgents);
  const clock = createFakeScheduler();
  const directory = new OfficialAgentStateDirectory({
    getClient: (serverId) => {
      if (serverId !== "h1") throw new Error(`unknown host ${serverId}`);
      return api;
    },
    pageLimit,
    scheduler: clock.scheduler,
  });
  let notifications = 0;
  directory.subscribe(() => { notifications += 1; });
  return {
    host,
    directory,
    clock,
    get notifications() { return notifications; },
    resetNotifications() { notifications = 0; },
  };
}

const stateIds = (directory, hostId = "h1") => [...directory.states.keys()]
  .filter((key) => key.startsWith(`${hostId}\u0000`))
  .map((key) => key.slice(hostId.length + 1))
  .sort();

test("R101 silent reconnect: same subscription re-delivers a snapshot without error and a realtime-touched running session becomes idle", async () => {
  const h = harness([agent("a", { status: "running", updatedAt: at(10) })], 200);
  const { host, directory, clock } = h;
  directory.setOnlineHosts(["h1"]);
  await flush();
  const record = host.activeRecord;
  assert.ok(record);
  assert.equal(directory.isHostLive("h1"), true);
  assert.equal(deriveOfficialAgentBucket(directory.states.get(keyOf("a"))), "running");

  // The session was touched by a realtime upsert during the first connection.
  host.pushUpsert(agent("a", { status: "running", updatedAt: at(5) }));
  assert.equal(directory.states.get(keyOf("a")).updatedAt, at(5));
  assert.equal(deriveOfficialAgentBucket(directory.states.get(keyOf("a"))), "running");

  // Transport silently drops. No observer.error, no release, no new subscription.
  host.disconnect(record);
  host.setAgents([agent("a", { status: "idle", updatedAt: at(1) })]);
  await flush();
  assert.equal(host.releases, 0);
  assert.equal(host.records.length, 1);
  assert.equal(host.calls.length, 1, "a silent transport drop never asks the directory to resubscribe");
  assert.deepEqual(clock.pendingDelays(), []);

  // OwnedSubscriptions.restore(): the same observer receives the fresh baseline snapshot.
  host.reconnect(record);
  await flush();

  assert.equal(host.records.length, 1, "reconnect reused the same subscription object");
  assert.equal(record.releases, 0);
  assert.equal(directory.isHostLive("h1"), true);
  assert.equal(directory.liveHostIds.has("h1"), true);
  assert.deepEqual(clock.pendingDelays(), [], "silent reconnect is recovered from the snapshot, not by a timed refresh");
  const next = directory.states.get(keyOf("a"));
  assert.equal(next.status, "idle");
  assert.equal(next.updatedAt, at(1));
  assert.equal(deriveOfficialAgentBucket(next), "done", "the reconnect baseline idle replaces the realtime-touched running snapshot");
  directory.dispose();
});

test("R101 silent reconnect: sessions absent from the new authoritative snapshot are deleted", async () => {
  const h = harness([
    agent("keep", { status: "running", updatedAt: at(10) }),
    agent("gone", { status: "running", updatedAt: at(10) }),
    agent("gone-realtime", { status: "running", updatedAt: at(10) }),
  ], 200);
  const { host, directory } = h;
  directory.setOnlineHosts(["h1"]);
  await flush();
  const record = host.activeRecord;
  assert.ok(record);
  host.pushUpsert(agent("gone-realtime", { status: "running", updatedAt: at(8) }));
  host.disconnect(record);
  host.setAgents([
    agent("keep", { status: "idle", waitingOn: 2, updatedAt: at(1) }),
    agent("added", { status: "running", updatedAt: at(1) }),
  ]);
  host.reconnect(record);
  await flush();

  assert.deepEqual(stateIds(directory), ["added", "keep"]);
  assert.equal(directory.states.has(keyOf("gone")), false);
  assert.equal(directory.states.has(keyOf("gone-realtime")), false, "a session removed while disconnected is not kept just because it was once realtime-touched");
  assert.equal(deriveOfficialAgentBucket(directory.states.get(keyOf("keep"))), "waiting");
  assert.equal(deriveOfficialAgentBucket(directory.states.get(keyOf("added"))), "running");
  assert.equal(directory.isHostLive("h1"), true);
  assert.equal(host.records.length, 1);
  assert.equal(host.releases, 0);
  directory.dispose();
});

test("R101 silent reconnect: every cursor page is re-fetched for the new generation and state is replaced atomically only after all pages succeed", async () => {
  const initial = [
    agent("old-1", { status: "running", updatedAt: at(10) }),
    agent("old-2", { status: "idle", waitingOn: 1, updatedAt: at(10) }),
    agent("old-3", { status: "running", updatedAt: at(10) }),
  ];
  const h = harness(initial, 2);
  const { host, directory, clock } = h;
  directory.setOnlineHosts(["h1"]);
  await flush();
  const record = host.activeRecord;
  assert.ok(record);
  const oldSnapshot = new Map(directory.states);
  assert.deepEqual(stateIds(directory), ["old-1", "old-2", "old-3"]);
  const callsAfterInitial = host.calls.length;
  assert.equal(callsAfterInitial, 2, "initial subscription snapshot + one cursor page");

  // 5 agents with pageLimit 2 → snapshot first page + cursor "2" + cursor "4".
  const next = [
    agent("new-1", { status: "running", updatedAt: at(2) }),
    agent("new-2", { status: "idle", waitingOn: 3, updatedAt: at(2) }),
    agent("new-3", { status: "running", updatedAt: at(2) }),
    agent("new-4", { status: "idle", requiresAttention: true, attentionReason: "finished", updatedAt: at(2) }),
    agent("new-5", { status: "running", updatedAt: at(2) }),
  ];
  const pendingPages = [];
  host.setHook((options, call, self) => {
    assert.equal(options.subscribe, undefined, "cursor pages are plain list calls");
    const response = self.buildPlainResponse(options);
    return new Promise((resolve) => { pendingPages.push({ cursor: call.cursor, response, resolve }); });
  });
  h.resetNotifications();
  host.disconnect(record);
  host.setAgents(next);
  host.reconnect(record);
  await flush();

  assert.equal(pendingPages.length, 1, "the second+ snapshot starts a new pagination pass instead of being treated as one increment");
  assert.equal(pendingPages[0].cursor, "2");
  assert.equal(pendingPages[0].response.entries.length, 2);
  assert.deepEqual([...directory.states.entries()], [...oldSnapshot.entries()], "while the new baseline is still paginating the old host state stays untouched (no flash of empty)");
  assert.equal(h.notifications, 0, "no partial/empty state is published before the new generation commits");
  assert.equal(directory.isHostLive("h1"), true);
  assert.equal(host.records.length, 1);

  pendingPages[0].resolve(pendingPages[0].response);
  await flush();
  assert.equal(pendingPages.length, 2, "pagination follows the nextCursor of the re-delivered snapshot to the end");
  assert.equal(pendingPages[1].cursor, "4");
  assert.deepEqual([...directory.states.entries()], [...oldSnapshot.entries()], "first later page is staged, not published mid-rebuild");
  assert.equal(h.notifications, 0);

  pendingPages[1].resolve(pendingPages[1].response);
  await flush();
  assert.equal(h.notifications, 1, "one atomic commit publishes the whole new generation");
  assert.deepEqual(stateIds(directory), ["new-1", "new-2", "new-3", "new-4", "new-5"]);
  for (const [id, expected] of [["new-1", "running"], ["new-2", "waiting"], ["new-3", "running"], ["new-4", "attention"], ["new-5", "running"]]) {
    assert.equal(deriveOfficialAgentBucket(directory.states.get(keyOf(id))), expected, id);
  }
  for (const gone of ["old-1", "old-2", "old-3"]) assert.equal(directory.states.has(keyOf(gone)), false, gone);
  assert.equal(directory.isHostLive("h1"), true);
  assert.equal(host.calls.length, callsAfterInitial + 2, "reconnect re-fetched every cursor page exactly once");
  assert.equal(host.calls.filter((call) => call.subscribe).length, 1, "still one single subscription");
  assert.equal(host.records.length, 1);
  assert.equal(host.releases, 0);
  assert.deepEqual(clock.pendingDelays(), [], "no timed full refresh is needed");
  directory.dispose();
});

test("R101 silent reconnect: realtime upsert and remove arriving during pagination are preserved and win over stale pages", async () => {
  const T = at(4);
  const h = harness([
    agent("a", { status: "running", updatedAt: at(10) }),
    agent("old-only", { status: "running", updatedAt: at(10) }),
    agent("z", { status: "running", updatedAt: at(10) }),
  ], 2);
  const { host, directory, clock } = h;
  directory.setOnlineHosts(["h1"]);
  await flush();
  const record = host.activeRecord;
  assert.ok(record);

  const next = [
    agent("a", { status: "running", updatedAt: at(6) }),
    agent("b", { status: "running", updatedAt: at(6) }),
    // Stale cursor-page body captured by the server before the realtime update.
    agent("y", { status: "idle", requiresAttention: true, attentionReason: "finished", waitingOn: 0, updatedAt: T }),
    agent("z", { status: "running", updatedAt: T }),
  ];
  const pendingPages = [];
  host.setHook((options, call, self) => {
    const response = self.buildPlainResponse(options);
    return new Promise((resolve) => { pendingPages.push({ cursor: call.cursor, response, resolve }); });
  });
  host.disconnect(record);
  host.setAgents(next);
  host.reconnect(record);
  await flush();
  assert.equal(pendingPages.length, 1);
  assert.equal(pendingPages[0].cursor, "2");
  assert.equal(pendingPages[0].response.entries[0].agent.id, "y");
  assert.equal(pendingPages[0].response.entries[0].agent.waitingOn, 0);
  assert.equal(pendingPages[0].response.entries[1].agent.id, "z");

  // Realtime upsert while page 2 is still in flight: same updatedAt as the stale page, different waitingOn.
  host.pushUpsert(agent("y", { status: "idle", waitingOn: 2, requiresAttention: false, attentionReason: null, updatedAt: T }));
  assert.equal(directory.states.get(keyOf("y")).waitingOn, 2, "realtime upsert is applied immediately during the new baseline");
  assert.equal(deriveOfficialAgentBucket(directory.states.get(keyOf("y"))), "waiting");
  // Realtime remove while page 2 is still in flight: the stale page must not resurrect it.
  host.pushRemove("z");
  assert.equal(directory.states.has(keyOf("z")), false);
  assert.equal(directory.states.has(keyOf("old-only")), true, "untouched old rows are still visible until the atomic commit");

  pendingPages[0].resolve(pendingPages[0].response);
  await flush();

  assert.deepEqual(stateIds(directory), ["a", "b", "y"], "old-only and z are absent from the committed baseline; stale page entries that lost to realtime are not resurrected");
  const mergedY = directory.states.get(keyOf("y"));
  assert.equal(mergedY.waitingOn, 2, "stale page (waitingOn 0) never overwrites the realtime upsert with identical updatedAt");
  assert.equal(mergedY.requiresAttention, false);
  assert.equal(deriveOfficialAgentBucket(mergedY), "waiting");
  assert.equal(deriveOfficialAgentBucket(directory.states.get(keyOf("a"))), "running");
  assert.equal(deriveOfficialAgentBucket(directory.states.get(keyOf("b"))), "running");
  assert.equal(directory.states.has(keyOf("z")), false, "realtime remove survives the atomic commit");
  assert.equal(directory.isHostLive("h1"), true);
  assert.equal(host.records.length, 1);
  assert.equal(host.releases, 0);
  assert.deepEqual(clock.pendingDelays(), []);
  directory.dispose();
});

test("R101 silent reconnect: consecutive reconnects each rebuild from the newest authoritative snapshot", async () => {
  const h = harness([
    agent("s1", { status: "running", updatedAt: at(10) }),
    agent("s2", { status: "running", updatedAt: at(10) }),
  ], 200);
  const { host, directory, clock } = h;
  directory.setOnlineHosts(["h1"]);
  await flush();
  const record = host.activeRecord;
  assert.ok(record);
  host.pushUpsert(agent("s1", { status: "running", updatedAt: at(9) }));

  // First silent reconnect.
  host.disconnect(record);
  host.setAgents([
    agent("s1", { status: "idle", waitingOn: 1, updatedAt: at(5) }),
    agent("s3", { status: "running", updatedAt: at(5) }),
  ]);
  host.reconnect(record);
  await flush();
  assert.deepEqual(stateIds(directory), ["s1", "s3"]);
  assert.equal(deriveOfficialAgentBucket(directory.states.get(keyOf("s1"))), "waiting");
  assert.equal(deriveOfficialAgentBucket(directory.states.get(keyOf("s3"))), "running");
  assert.equal(directory.isHostLive("h1"), true);

  // Second silent reconnect on the very same subscription.
  host.disconnect(record);
  host.setAgents([
    agent("s3", { status: "idle", updatedAt: at(1) }),
    agent("s4", { status: "idle", requiresAttention: true, attentionReason: "finished", updatedAt: at(1) }),
  ]);
  host.reconnect(record);
  await flush();
  assert.deepEqual(stateIds(directory), ["s3", "s4"]);
  assert.equal(deriveOfficialAgentBucket(directory.states.get(keyOf("s3"))), "done");
  assert.equal(deriveOfficialAgentBucket(directory.states.get(keyOf("s4"))), "attention");
  assert.equal(directory.states.has(keyOf("s1")), false);
  assert.equal(record.snapshots, 3, "initial snapshot + two re-delivered snapshots on the same observer");
  assert.equal(host.records.length, 1, "never created another subscription");
  assert.equal(host.releases, 0);
  assert.equal(host.calls.length, 1, "both reconnects were single-page snapshots");
  assert.equal(directory.isHostLive("h1"), true);
  assert.deepEqual(clock.pendingDelays(), []);
  directory.dispose();
});

test("R101 silent reconnect: late pages from an older reconnect generation are discarded", async () => {
  const h = harness([agent("i1", { status: "running", updatedAt: at(10) })], 2);
  const { host, directory, clock } = h;
  directory.setOnlineHosts(["h1"]);
  await flush();
  const record = host.activeRecord;
  assert.ok(record);
  const pendingPages = [];
  host.setHook((options, call, self) => {
    const response = self.buildPlainResponse(options);
    return new Promise((resolve) => { pendingPages.push({ cursor: call.cursor, response, resolve }); });
  });

  // Reconnect generation A: 4 agents → snapshot first page + pending cursor page "2".
  host.disconnect(record);
  host.setAgents([
    agent("a1", { status: "running", updatedAt: at(5) }),
    agent("a2", { status: "running", updatedAt: at(5) }),
    agent("a3", { status: "running", updatedAt: at(5) }),
    agent("a4", { status: "running", updatedAt: at(5) }),
  ]);
  host.reconnect(record);
  await flush();
  assert.equal(pendingPages.length, 1, "generation A requested its cursor page");
  const pageA = pendingPages[0];
  assert.equal(pageA.cursor, "2");
  assert.equal(pageA.response.entries[0].agent.id, "a3");

  // Before A's page resolves the transport reconnects again: generation B supersedes A.
  host.disconnect(record);
  host.setAgents([
    agent("b1", { status: "idle", waitingOn: 1, updatedAt: at(3) }),
    agent("b2", { status: "running", updatedAt: at(3) }),
    agent("b3", { status: "idle", requiresAttention: true, attentionReason: "finished", updatedAt: at(3) }),
  ]);
  host.reconnect(record);
  await flush();
  assert.equal(pendingPages.length, 2, "generation B started its own pagination pass");
  const pageB = pendingPages[1];
  assert.equal(pageB.response.entries[0].agent.id, "b3");

  // B completes first and commits.
  pageB.resolve(pageB.response);
  await flush();
  assert.deepEqual(stateIds(directory), ["b1", "b2", "b3"]);
  assert.equal(deriveOfficialAgentBucket(directory.states.get(keyOf("b1"))), "waiting");
  assert.equal(deriveOfficialAgentBucket(directory.states.get(keyOf("b2"))), "running");
  assert.equal(deriveOfficialAgentBucket(directory.states.get(keyOf("b3"))), "attention");
  const committed = new Map(directory.states);

  // A's late cursor page arrives afterwards and must be ignored completely.
  const notificationsBeforeLatePage = h.notifications;
  pageA.resolve(pageA.response);
  await flush();
  assert.deepEqual([...directory.states.entries()], [...committed.entries()], "stale generation A page neither overwrites nor adds rows");
  assert.deepEqual(stateIds(directory), ["b1", "b2", "b3"]);
  assert.equal(h.notifications, notificationsBeforeLatePage, "discarded page does not notify subscribers");
  assert.equal(directory.isHostLive("h1"), true);
  assert.equal(host.records.length, 1);
  assert.equal(host.releases, 0);
  assert.deepEqual(clock.pendingDelays(), []);
  directory.dispose();
});

test("R101 silent reconnect: pagination failure keeps the old state, advances backoff and recovers on the scheduled retry", async () => {
  const oldState = [
    agent("old-1", { status: "running", updatedAt: at(10) }),
    agent("old-2", { status: "idle", waitingOn: 1, updatedAt: at(10) }),
    agent("old-3", { status: "running", updatedAt: at(10) }),
  ];
  const h = harness(oldState, 2);
  const { host, directory, clock } = h;
  directory.setOnlineHosts(["h1"]);
  await flush();
  const record = host.activeRecord;
  assert.ok(record);
  const before = new Map(directory.states);
  assert.deepEqual(stateIds(directory), ["old-1", "old-2", "old-3"]);

  const next = [
    agent("n1", { status: "idle", waitingOn: 2, updatedAt: at(2) }),
    agent("n2", { status: "running", updatedAt: at(2) }),
    agent("n3", { status: "running", updatedAt: at(2) }),
    agent("n4", { status: "idle", requiresAttention: true, attentionReason: "finished", updatedAt: at(2) }),
  ];
  let failCursorPages = true;
  host.setHook((options, call) => {
    if (!options.subscribe && call.cursor === "2" && failCursorPages) throw new Error("reconnect page 2 fetch failed");
    return undefined;
  });
  h.resetNotifications();
  host.disconnect(record);
  host.setAgents(next);
  host.reconnect(record);
  await flush();

  assert.equal(directory.isHostLive("h1"), false, "a failed baseline page invalidates the connection instead of publishing a partial baseline");
  assert.deepEqual([...directory.states.entries()], [...before.entries()], "old snapshots are preserved completely; staged first page is never published");
  assert.equal(record.released, true);
  assert.equal(record.releases, 1);
  assert.equal(host.releases, 1);
  assert.deepEqual(clock.pendingDelays(), [1000], "one scheduled retry on the 1s ladder step");
  assert.equal(h.notifications, 1, "only the invalidation was published; no partial commit happened");

  // Retry succeeds: a brand-new subscription is built, every page is read and only then are absent old rows removed.
  failCursorPages = false;
  host.setHook(null);
  await clock.runNext();
  await flush();
  assert.equal(host.records.length, 2, "scheduled retry established a fresh connection");
  assert.equal(record.released, true);
  assert.equal(directory.isHostLive("h1"), true);
  assert.equal(directory.liveHostIds.has("h1"), true);
  assert.deepEqual(stateIds(directory), ["n1", "n2", "n3", "n4"]);
  for (const gone of ["old-1", "old-2", "old-3"]) assert.equal(directory.states.has(keyOf(gone)), false, gone);
  assert.equal(deriveOfficialAgentBucket(directory.states.get(keyOf("n1"))), "waiting");
  assert.equal(deriveOfficialAgentBucket(directory.states.get(keyOf("n2"))), "running");
  assert.equal(deriveOfficialAgentBucket(directory.states.get(keyOf("n4"))), "attention");
  assert.deepEqual(clock.pendingDelays(), [], "successful complete rebuild cleared the retry timer and failure ladder");
  directory.dispose();
});

test("R101 silent reconnect: unmount/dispose during pagination releases the subscription and ignores late pages and timers", async () => {
  const h = harness([
    agent("o1", { status: "running", updatedAt: at(10) }),
    agent("o2", { status: "running", updatedAt: at(10) }),
    agent("o3", { status: "running", updatedAt: at(10) }),
  ], 2);
  const { host, directory, clock } = h;
  directory.setOnlineHosts(["h1"]);
  await flush();
  const record = host.activeRecord;
  assert.ok(record);
  const pendingPages = [];
  host.setHook((options, call, self) => {
    const response = self.buildPlainResponse(options);
    return new Promise((resolve) => { pendingPages.push({ cursor: call.cursor, response, resolve }); });
  });
  host.disconnect(record);
  host.setAgents([
    agent("n1", { status: "running", updatedAt: at(2) }),
    agent("n2", { status: "running", updatedAt: at(2) }),
    agent("n3", { status: "running", updatedAt: at(2) }),
    agent("n4", { status: "running", updatedAt: at(2) }),
  ]);
  host.reconnect(record);
  await flush();
  assert.equal(pendingPages.length, 1, "the re-delivered snapshot is paginating when the component unmounts");
  assert.deepEqual(stateIds(directory), ["o1", "o2", "o3"]);
  h.resetNotifications();

  directory.dispose();
  assert.equal(directory.states.size, 0, "dispose drops all snapshots with the instance");
  assert.equal(directory.hasSubscription("h1"), false);
  assert.equal(directory.isHostLive("h1"), false);
  assert.equal(record.releases, 1, "the retained subscription was released on unmount");
  assert.equal(host.releases, 1);

  // A late successful page from the disposed generation must be ignored.
  pendingPages[0].resolve(pendingPages[0].response);
  await flush();
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(directory.states.size, 0, "late page never resurrects state after unmount");
  assert.equal(h.notifications, 0, "late page never notifies subscribers after unmount");
  assert.equal(host.records.length, 1, "unmount never schedules or opens another connection");
  assert.equal(host.releases, 1);
  assert.deepEqual(clock.pendingDelays(), []);
  assert.equal(clock.pendingCount(), 0);
  directory.setOnlineHosts(["h1"]);
  await flush();
  assert.equal(host.records.length, 1, "a disposed directory ignores later desired-host updates");
});
