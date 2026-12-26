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
 * subscription request for this reconnect. Every later snapshot is a new
 * authoritative baseline generation that must be paginated completely.
 *
 * Fidelity additions (dispatch 240-I r2):
 *   - the server rotates `subscriptionId` on every reconnect (owned.js updates
 *     `id = value.subscriptionId` from the fresh fetch_agents_response);
 *   - `agents.list` pagination is an updated_at keyset: rows are ordered by
 *     updatedAt DESC then id ASC and the opaque cursor is the last row's
 *     (updatedAt, id). An agent updated mid-pagination moves ahead of the
 *     cursor and is therefore omitted by later cursor pages — exactly the gap
 *     the live `agent_update` stream must fill;
 *   - `reconnect(record, bufferedUpdates)` can deliver server buffered updates
 *     synchronously right after the snapshot through the same observer
 *     (owned.js deliver(snapshot) then buffered/received updates), while the
 *     first cursor response is still pending.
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

function updatedAtMs(agentValue) {
  const parsed = Date.parse(agentValue?.updatedAt ?? "");
  return Number.isFinite(parsed) ? parsed : 0;
}

/** updated_at keyset order used by the real host: newest first, id ascending on ties. */
function compareAgentKeys(leftMs, leftId, rightMs, rightId) {
  if (leftMs !== rightMs) return rightMs - leftMs;
  if (leftId === rightId) return 0;
  return leftId < rightId ? -1 : 1;
}

function encodeAgentCursor(agentValue) {
  return Buffer.from(JSON.stringify([agentValue.updatedAt ?? "", agentValue.id]), "utf8").toString("base64url");
}

function decodeAgentCursor(cursor) {
  try {
    const parsed = JSON.parse(Buffer.from(String(cursor), "base64url").toString("utf8"));
    if (Array.isArray(parsed) && typeof parsed[0] === "string" && typeof parsed[1] === "string") {
      const ms = Date.parse(parsed[0]);
      return { updatedAt: parsed[0], id: parsed[1], ms: Number.isFinite(ms) ? ms : 0 };
    }
  } catch {
    // fall through to the explicit invalid-cursor error below
  }
  throw new Error(`invalid updated_at keyset cursor: ${String(cursor)}`);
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
    const sorted = all.slice().sort((left, right) => compareAgentKeys(updatedAtMs(left), left.id, updatedAtMs(right), right.id));
    let candidates = sorted;
    const cursor = options.page?.cursor ?? null;
    if (cursor !== null) {
      const boundary = decodeAgentCursor(cursor);
      candidates = sorted.filter((entry) => compareAgentKeys(updatedAtMs(entry), entry.id, boundary.ms, boundary.id) > 0);
    }
    const limit = options.page?.limit ?? 200;
    const slice = candidates.slice(0, limit);
    const last = slice[slice.length - 1];
    const hasMore = candidates.length > slice.length;
    return {
      requestId: `req-${++seq}`,
      entries: slice.map((entry) => ({ agent: { ...entry }, project: null })),
      pageInfo: {
        hasMore,
        nextCursor: hasMore && last ? encodeAgentCursor(last) : null,
        prevCursor: cursor,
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
    /**
     * OwnedSubscriptions.restore(): same client handle/observer, server rotates the
     * subscriptionId and sends a fresh authoritative snapshot; no error callback.
     * `bufferedUpdates` mimic server updates delivered right after that snapshot
     * (owned.js deliver(observer) then buffered/received agent_update frames).
     */
    reconnect(record, bufferedUpdates = []) {
      assert.ok(record && !record.released && record.rawObserver, "reconnect requires the retained observer");
      record.connected = true;
      record.snapshots += 1;
      record.reconnects += 1;
      const nextSubscriptionId = `sub-${serverId}-${records.length + 1}-r${record.reconnects}`;
      record.subscriptionId = nextSubscriptionId;
      record.subscription.subscriptionId = nextSubscriptionId;
      record.subscriptionIds.push(nextSubscriptionId);
      const response = buildPlainResponse({
        includeBackground: true,
        filter: { includeArchived: false, includeBackground: true },
        page: { limit: record.listenLimit },
      });
      record.rawObserver.snapshot({
        requestId: `reconnect-${++seq}`,
        subscriptionId: nextSubscriptionId,
        entries: response.entries,
        pageInfo: response.pageInfo,
      });
      for (const update of bufferedUpdates) {
        if (update?.kind === "upsert" && update.agent?.id) {
          current.set(update.agent.id, { ...update.agent });
          if (!record.released) record.rawObserver?.update({ type: "agent_update", payload: { kind: "upsert", agent: { ...update.agent }, subscriptionId: nextSubscriptionId } });
        } else if (update?.kind === "remove" && update.agentId) {
          current.delete(update.agentId);
          if (!record.released) record.rawObserver?.update({ type: "agent_update", payload: { kind: "remove", agentId: update.agentId, subscriptionId: nextSubscriptionId } });
        }
      }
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
          subscriptionIds: [subscriptionId],
          observer: null,
          rawObserver: null,
          released: false,
          releases: 0,
          connected: true,
          disconnects: 0,
          reconnects: 0,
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
        record.subscription = subscription;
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
  assert.equal(record.subscriptionIds.length, 2, "the server rotated the subscription id on restore");
  assert.notEqual(record.subscriptionIds[1], record.subscriptionIds[0], "reconnect uses a fresh server-side subscription id");
  assert.equal(record.subscriptionId, record.subscriptionIds[1], "the retained client handle now routes through the rotated id");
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
  assert.equal(typeof pendingPages[0].cursor, "string");
  assert.ok(pendingPages[0].cursor.length > 0, "the cursor is the opaque updated_at keyset boundary of the last first-page row");
  assert.equal(pendingPages[0].response.entries.length, 2);
  assert.deepEqual(pendingPages[0].response.entries.map((entry) => entry.agent.id), ["new-3", "new-4"]);
  assert.deepEqual([...directory.states.entries()], [...oldSnapshot.entries()], "while the new baseline is still paginating the old host state stays untouched (no flash of empty)");
  assert.equal(h.notifications, 0, "no partial/empty state is published before the new generation commits");
  assert.equal(directory.isHostLive("h1"), false, "R140 R2: a new silent-reconnect generation is not authoritative until every page commits");
  assert.equal(directory.hasSubscription("h1"), true, "R140 R2: the subscription is still held and staged pages stay atomic");
  assert.equal(directory.liveHostIds.has("h1"), false, "R140 R2: liveHostIds exposes committed authoritative hosts only");
  assert.equal(host.records.length, 1);

  pendingPages[0].resolve(pendingPages[0].response);
  await flush();
  assert.equal(pendingPages.length, 2, "pagination follows the nextCursor of the re-delivered snapshot to the end");
  assert.equal(typeof pendingPages[1].cursor, "string");
  assert.ok(pendingPages[1].cursor.length > 0);
  assert.notEqual(pendingPages[1].cursor, pendingPages[0].cursor, "each keyset page advances the updated_at boundary");
  assert.deepEqual(pendingPages[1].response.entries.map((entry) => entry.agent.id), ["new-5"]);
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
  assert.equal(record.subscriptionIds.length, 2, "the reconnect rotated the server subscription id once");
  assert.notEqual(record.subscriptionIds[1], record.subscriptionIds[0]);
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
    // Newest first (updated_at DESC keyset): a,b are the first page; the stale page 2 below holds y,z.
    agent("a", { status: "running", updatedAt: at(2) }),
    agent("b", { status: "running", updatedAt: at(2) }),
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
  assert.equal(typeof pendingPages[0].cursor, "string");
  assert.ok(pendingPages[0].cursor.length > 0, "cursor is the updated_at keyset boundary after the first page");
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
  assert.equal(record.subscriptionIds.length, 3, "each reconnect rotated the server subscription id");
  assert.equal(new Set(record.subscriptionIds).size, 3, "every server-side subscription id is distinct while the client observer handle stays the same");
  assert.equal(record.subscriptionId, record.subscriptionIds[2]);
  assert.equal(host.records.length, 1, "never created another subscription");
  assert.equal(host.releases, 0);
  assert.equal(host.calls.length, 1, "both reconnects were single-page snapshots");
  assert.equal(directory.isHostLive("h1"), true);
  assert.deepEqual(clock.pendingDelays(), []);
  directory.dispose();
});

test("R101 silent reconnect: an old generation page that succeeds after the new generation already committed is discarded", async () => {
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
  assert.equal(typeof pageA.cursor, "string");
  assert.ok(pageA.cursor.length > 0);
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
    if (!options.subscribe && call.cursor !== null && failCursorPages) throw new Error("reconnect page 2 fetch failed");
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

test("R101 rebuild: a failed retry after a reconnect failure keeps the old complete baseline and never mixes staged first-page rows", async () => {
  const oldAgents = [
    agent("o1", { status: "running", updatedAt: at(10) }),
    agent("o2", { status: "idle", waitingOn: 1, updatedAt: at(10) }),
    agent("o3", { status: "running", updatedAt: at(10) }),
  ];
  const h = harness(oldAgents, 2);
  const { host, directory, clock } = h;
  directory.setOnlineHosts(["h1"]);
  await flush();
  assert.deepEqual(stateIds(directory), ["o1", "o2", "o3"], "initial load completed all pages and established the first complete baseline");
  assert.equal(host.records.length, 1);
  assert.equal(host.calls.length, 2);
  const oldRecord = host.activeRecord;
  assert.ok(oldRecord);
  const before = new Map(directory.states);

  const next = [
    agent("n1", { status: "idle", waitingOn: 2, updatedAt: at(2) }),
    agent("n2", { status: "running", updatedAt: at(2) }),
    agent("n3", { status: "running", updatedAt: at(2) }),
    agent("n4", { status: "running", updatedAt: at(2) }),
  ];
  let failCursorPages = true;
  host.setHook((options, call) => {
    if (!options.subscribe && call.cursor !== null && failCursorPages) throw new Error("rebuild page 2 fetch failed");
    return undefined;
  });
  // First failure: silent reconnect baseline fails on its later page.
  host.disconnect(oldRecord);
  host.setAgents(next);
  host.reconnect(oldRecord);
  await flush();
  assert.equal(directory.isHostLive("h1"), false);
  assert.deepEqual([...directory.states.entries()], [...before.entries()]);
  assert.equal(oldRecord.released, true);
  assert.deepEqual(clock.pendingDelays(), [1000]);

  // Scheduled retry creates a brand-new HostConnection whose first snapshot is n1,n2.
  // Its later page fails again: the host already had a complete baseline, so the retry
  // must also stage atomically and never publish n1,n2 over/next to o1,o2,o3.
  await clock.runNext();
  await flush();
  assert.equal(host.records.length, 2, "the scheduled retry established a fresh connection and subscription");
  const retryRecord = host.records[1];
  assert.equal(retryRecord.released, true, "the second pagination failure released the retry connection");
  assert.equal(host.releases, 2);
  assert.deepEqual(stateIds(directory), ["o1", "o2", "o3"], "the reported mixing n1,n2,o1,o2,o3 must not happen");
  assert.deepEqual([...directory.states.entries()], [...before.entries()], "the old complete baseline is preserved byte-for-byte while the failed retry is discarded");
  assert.equal(directory.states.has(keyOf("n1")), false);
  assert.equal(directory.states.has(keyOf("n2")), false);
  assert.equal(deriveOfficialAgentBucket(directory.states.get(keyOf("o2"))), "waiting");
  assert.equal(directory.isHostLive("h1"), false);
  assert.deepEqual(clock.pendingDelays(), [2000], "a second failed rebuild advances the existing backoff ladder");

  // Third attempt succeeds completely: atomic replacement, absent old rows removed, backoff cleared.
  failCursorPages = false;
  host.setHook(null);
  await clock.runNext();
  await flush();
  assert.equal(host.records.length, 3);
  assert.equal(host.releases, 2, "the third connection stays subscribed");
  assert.equal(directory.isHostLive("h1"), true);
  assert.deepEqual(stateIds(directory), ["n1", "n2", "n3", "n4"]);
  for (const gone of ["o1", "o2", "o3"]) assert.equal(directory.states.has(keyOf(gone)), false, gone);
  assert.equal(deriveOfficialAgentBucket(directory.states.get(keyOf("n1"))), "waiting");
  assert.equal(deriveOfficialAgentBucket(directory.states.get(keyOf("n2"))), "running");
  assert.deepEqual(clock.pendingDelays(), []);
  directory.dispose();
});

test("R101 first load without any complete baseline: pages stay incremental and a mid-load failure retries incrementally until the first complete success", async () => {
  const dataset = [
    agent("a1", { status: "running", updatedAt: at(10) }),
    agent("a2", { status: "running", updatedAt: at(10) }),
    agent("a3", { status: "running", updatedAt: at(10) }),
    agent("a4", { status: "running", updatedAt: at(10) }),
    agent("a5", { status: "running", updatedAt: at(10) }),
  ];
  const h = harness(dataset, 2);
  const { host, directory, clock } = h;
  let failedFirstCursor = false;
  let holdPages = false;
  const pendingPages = [];
  host.setHook((options, call, self) => {
    if (options.subscribe) return undefined;
    if (!failedFirstCursor) {
      failedFirstCursor = true;
      throw new Error("first load page 2 failed");
    }
    if (holdPages) {
      const response = self.buildPlainResponse(options);
      return new Promise((resolve) => { pendingPages.push({ cursor: call.cursor, response, resolve }); });
    }
    return undefined;
  });
  directory.setOnlineHosts(["h1"]);
  await flush();
  // Never-completed host: first page is shown immediately (page-by-page incremental display is kept only for first open).
  assert.deepEqual(stateIds(directory), ["a1", "a2"], "first page is displayed before later pages arrive");
  assert.equal(host.records.length, 1);
  assert.equal(host.records[0].released, true);
  assert.equal(directory.isHostLive("h1"), false);
  assert.deepEqual(clock.pendingDelays(), [1000], "first-load pagination failure still retries on the backoff ladder");

  // Retry while the host has still never had a complete baseline: it keeps incremental page display.
  holdPages = true;
  await clock.runNext();
  await flush();
  assert.equal(host.records.length, 2);
  assert.equal(directory.isHostLive("h1"), false, "R140 R2: the first-load retry incrementally displays pages but is not authoritative before every page commits");
  assert.equal(directory.hasSubscription("h1"), true, "R140 R2: the retry subscription is held while later pages arrive");
  assert.equal(directory.liveHostIds.has("h1"), false);
  assert.deepEqual(stateIds(directory), ["a1", "a2"], "the retry first page is applied immediately; no atomic staging is required before any complete baseline exists");
  assert.equal(pendingPages.length, 1);
  assert.ok(pendingPages[0].response.entries.length === 2);
  pendingPages[0].resolve(pendingPages[0].response);
  await flush();
  assert.deepEqual(stateIds(directory), ["a1", "a2", "a3", "a4"], "page 2 becomes visible as soon as it arrives, before page 3 settles");
  assert.equal(pendingPages.length, 2, "page 3 is now in flight");
  pendingPages[1].resolve(pendingPages[1].response);
  await flush();
  assert.deepEqual(stateIds(directory), ["a1", "a2", "a3", "a4", "a5"], "the first fully completed baseline stores every page");
  assert.equal(directory.isHostLive("h1"), true);
  assert.deepEqual(clock.pendingDelays(), []);
  assert.equal(host.releases, 1, "only the initially failed first-load subscription was released");
  directory.dispose();
});

test("R101 silent reconnect: a late page rejection from an older generation never releases the current connection, notifies or schedules retries", async () => {
  const h = harness([agent("i1", { status: "running", updatedAt: at(10) })], 2);
  const { host, directory, clock } = h;
  directory.setOnlineHosts(["h1"]);
  await flush();
  const record = host.activeRecord;
  assert.ok(record);
  const pendingPages = [];
  host.setHook((options, call, self) => {
    const response = self.buildPlainResponse(options);
    return new Promise((resolve, reject) => { pendingPages.push({ cursor: call.cursor, response, resolve, reject }); });
  });

  // Generation A: 4 agents → snapshot first page staged + one cursor request still pending.
  host.disconnect(record);
  host.setAgents([
    agent("a1", { status: "running", updatedAt: at(5) }),
    agent("a2", { status: "running", updatedAt: at(5) }),
    agent("a3", { status: "running", updatedAt: at(5) }),
    agent("a4", { status: "running", updatedAt: at(5) }),
  ]);
  host.reconnect(record);
  await flush();
  assert.equal(pendingPages.length, 1, "generation A has a late-settling cursor page");
  const pageA = pendingPages[0];

  // Generation B supersedes A and is single-page, so it commits immediately.
  host.disconnect(record);
  host.setAgents([
    agent("b1", { status: "idle", waitingOn: 1, updatedAt: at(3) }),
    agent("b2", { status: "running", updatedAt: at(3) }),
  ]);
  host.reconnect(record);
  await flush();
  assert.deepEqual(stateIds(directory), ["b1", "b2"]);
  const committed = new Map(directory.states);
  const notificationsBefore = h.notifications;
  const callsBefore = host.calls.length;
  assert.equal(record.subscriptionIds.length, 3);

  // Generation A's page now REJECTS late. It must be treated as stale noise only.
  pageA.reject(new Error("stale generation page fetch failed"));
  await flush();
  assert.deepEqual([...directory.states.entries()], [...committed.entries()], "late rejection leaves the committed new generation untouched");
  assert.equal(directory.isHostLive("h1"), true, "stale rejection must not invalidate the current connection");
  assert.equal(directory.liveHostIds.has("h1"), true);
  assert.equal(record.released, false, "stale rejection must not release the rotated current subscription");
  assert.equal(record.releases, 0);
  assert.equal(host.releases, 0);
  assert.equal(host.records.length, 1, "stale rejection never opens another connection");
  assert.deepEqual(clock.pendingDelays(), [], "stale rejection must not schedule a reconnect timer");
  assert.equal(clock.pendingCount(), 0);
  assert.equal(h.notifications, notificationsBefore, "stale rejection emits no subscriber notification");
  assert.equal(host.calls.length, callsBefore, "stale rejection triggers no extra list call");
  directory.dispose();
});

test("R101 silent reconnect: server updates buffered immediately behind the re-delivered snapshot are applied at once and win over the staged baseline", async () => {
  const h = harness([
    agent("old-1", { status: "running", updatedAt: at(10) }),
    agent("old-2", { status: "running", updatedAt: at(10) }),
  ], 2);
  const { host, directory, clock } = h;
  directory.setOnlineHosts(["h1"]);
  await flush();
  const record = host.activeRecord;
  assert.ok(record);
  const before = new Map(directory.states);
  const pendingPages = [];
  host.setHook((options, call, self) => {
    const response = self.buildPlainResponse(options);
    return new Promise((resolve) => { pendingPages.push({ cursor: call.cursor, response, resolve }); });
  });
  // updated_at DESC keyset: a,b (at 2 min) form the snapshot first page; c (4 min), d (5 min) the stale later page.
  const next = [
    agent("a", { status: "running", updatedAt: at(2) }),
    agent("b", { status: "running", updatedAt: at(2) }),
    agent("c", { status: "running", updatedAt: at(4) }),
    agent("d", { status: "running", updatedAt: at(5) }),
  ];
  host.disconnect(record);
  host.setAgents(next);
  const bufferedB = agent("b", { status: "idle", waitingOn: 2, title: "b-buffered", updatedAt: at(1) });
  host.reconnect(record, [
    { kind: "upsert", agent: bufferedB },
    { kind: "remove", agentId: "a" },
  ]);
  await flush();
  assert.equal(record.subscriptionIds.length, 2);
  assert.notEqual(record.subscriptionIds[1], record.subscriptionIds[0]);
  assert.equal(pendingPages.length, 1, "the snapshot started its pagination and the cursor page is in flight");
  // The buffered frames were delivered synchronously right after the snapshot, before the cursor page settled.
  const immediateB = directory.states.get(keyOf("b"));
  assert.equal(immediateB.status, "idle", "buffered upsert is applied immediately, not waiting for the baseline commit");
  assert.equal(immediateB.waitingOn, 2);
  assert.equal(immediateB.title, "b-buffered");
  assert.equal(immediateB.updatedAt, at(1));
  assert.equal(deriveOfficialAgentBucket(immediateB), "waiting");
  assert.equal(directory.states.has(keyOf("a")), false, "buffered remove is applied immediately");
  assert.equal(directory.states.has(keyOf("old-1")), true, "untouched old rows remain until commit");
  assert.equal(directory.states.has(keyOf("old-2")), true);
  assert.deepEqual(pendingPages[0].response.entries.map((entry) => entry.agent.id), ["c", "d"], "the cursor page was computed against the pre-buffer snapshot boundary");

  pendingPages[0].resolve(pendingPages[0].response);
  await flush();
  assert.deepEqual(stateIds(directory), ["b", "c", "d"], "commit merges staged c/d with the realtime/buffered final view; a stays removed and old rows are deleted");
  const finalB = directory.states.get(keyOf("b"));
  assert.equal(finalB.title, "b-buffered", "staged pre-buffer b never overwrites the buffered upsert");
  assert.equal(finalB.waitingOn, 2);
  assert.equal(deriveOfficialAgentBucket(finalB), "waiting");
  assert.equal(deriveOfficialAgentBucket(directory.states.get(keyOf("c"))), "running");
  assert.equal(deriveOfficialAgentBucket(directory.states.get(keyOf("d"))), "running");
  assert.equal(directory.states.has(keyOf("a")), false);
  assert.equal(directory.isHostLive("h1"), true);
  assert.equal(host.records.length, 1);
  assert.deepEqual(clock.pendingDelays(), []);
  directory.dispose();
});

// R101 r3 (dispatch 240-I): synchronous reentrancy. A subscriber / onChange may
// call dispose() inside notify(); every step after a possible notify must stop
// writing to the destroyed directory, private bookkeeping included.
test("R101 dispose reentrancy: disposing synchronously from the first-load live notification leaves states empty and never notifies or writes again", async () => {
  const { host, api } = createOwnedSubscriptionHost("h1", [
    agent("fresh-1", { status: "running", updatedAt: at(5) }),
    agent("fresh-2", { status: "running", updatedAt: at(5) }),
    agent("fresh-3", { status: "running", updatedAt: at(5) }),
  ]);
  const clock = createFakeScheduler();
  let directory;
  let notifications = 0;
  directory = new OfficialAgentStateDirectory({
    getClient: () => api,
    pageLimit: 2,
    scheduler: clock.scheduler,
    onChange: () => {
      notifications += 1;
      if (notifications === 1) directory.dispose();
    },
  });
  directory.setOnlineHosts(["h1"]);
  await flush();
  await new Promise((resolve) => setTimeout(resolve, 15));

  assert.equal(notifications, 1, "dispose inside the first-load live notification stops the baseline: no second notify from applying the snapshot");
  assert.equal(host.records.length, 1);
  assert.equal(host.records[0].released, true, "the retained subscription was released synchronously");
  assert.equal(host.releases, 1);
  assert.equal(host.calls.length, 1, "no cursor page was requested after disposal");
  assert.equal(directory.isHostLive("h1"), false);
  assert.equal(directory.states.size, 0, "runBaseline must not write the first snapshot into fullStates after synchronous dispose");
  assert.equal(directory.fullStates.size, 0);
  assert.equal(directory.liveHostIds.size, 0);
  assert.equal(directory.completeBaselineHostIds.size, 0);
  assert.equal(directory.consecutiveFailures.size, 0);
  assert.equal(directory.desiredHostIds.size, 0);
  assert.equal(directory.hosts.size, 0);
  assert.equal(directory.retryTimers.size, 0);
  assert.equal(directory.lightStates.size, 0);
  assert.deepEqual(clock.pendingDelays(), []);
  assert.equal(clock.pendingCount(), 0);
  directory.dispose();
});

test("R101 dispose reentrancy: disposing synchronously from the atomic commit notification leaves every private set and public state empty", async () => {
  const { host, api } = createOwnedSubscriptionHost("h1", [
    agent("a", { status: "running", updatedAt: at(10) }),
    agent("b", { status: "running", updatedAt: at(10) }),
  ]);
  const clock = createFakeScheduler();
  let directory;
  let notifications = 0;
  let disposeOnNotify = false;
  directory = new OfficialAgentStateDirectory({
    getClient: () => api,
    pageLimit: 2,
    scheduler: clock.scheduler,
    onChange: () => {
      notifications += 1;
      if (disposeOnNotify) {
        disposeOnNotify = false;
        directory.dispose();
      }
    },
  });
  directory.setOnlineHosts(["h1"]);
  await flush();
  assert.deepEqual(stateIds(directory), ["a", "b"]);
  assert.equal(directory.completeBaselineHostIds.has("h1"), true, "initial load completed a full baseline");
  const record = host.activeRecord;
  assert.ok(record);
  assert.equal(host.releases, 0);

  notifications = 0;
  disposeOnNotify = true;
  host.disconnect(record);
  host.setAgents([
    agent("a", { status: "running", updatedAt: at(1) }),
    agent("c", { status: "running", updatedAt: at(1) }),
  ]);
  host.reconnect(record);
  await flush();
  await new Promise((resolve) => setTimeout(resolve, 15));

  assert.equal(notifications, 1, "the atomic commit notified once; dispose inside it suppressed every later publication");
  assert.equal(directory.states.size, 0, "public states are empty after dispose");
  assert.equal(directory.fullStates.size, 0);
  assert.equal(directory.liveHostIds.size, 0);
  assert.equal(directory.isHostLive("h1"), false);
  assert.equal(directory.hasSubscription("h1"), false);
  assert.equal(directory.completeBaselineHostIds.size, 0, "runBaseline must not re-add the host to completeBaselineHostIds after dispose cleared it inside commit notify");
  assert.equal(directory.consecutiveFailures.size, 0);
  assert.equal(directory.desiredHostIds.size, 0);
  assert.equal(directory.hosts.size, 0);
  assert.equal(directory.retryTimers.size, 0);
  assert.equal(directory.lightStates.size, 0);
  assert.equal(host.records.length, 1, "no new connection or retry was opened after dispose");
  assert.equal(host.releases, 1);
  assert.equal(record.released, true);
  assert.deepEqual(clock.pendingDelays(), []);
  assert.equal(clock.pendingCount(), 0);
});

test("R101 dispose reentrancy: disposing synchronously from the offline invalidation notification leaves no stale desired host or timer", async () => {
  const first = createOwnedSubscriptionHost("h1", [agent("a", { status: "running", updatedAt: at(5) })]);
  const second = createOwnedSubscriptionHost("h2", [agent("b", { status: "running", updatedAt: at(5) })]);
  const clock = createFakeScheduler();
  let directory;
  let notifications = 0;
  let disposeOnNotify = false;
  directory = new OfficialAgentStateDirectory({
    getClient: (serverId) => (serverId === "h1" ? first.api : second.api),
    scheduler: clock.scheduler,
    onChange: () => {
      notifications += 1;
      if (disposeOnNotify) {
        disposeOnNotify = false;
        directory.dispose();
      }
    },
  });
  directory.setOnlineHosts(["h1", "h2"]);
  await flush();
  assert.equal(directory.isHostLive("h1"), true);
  assert.equal(directory.isHostLive("h2"), true);
  assert.equal(first.host.releases, 0);
  assert.equal(second.host.releases, 0);

  notifications = 0;
  disposeOnNotify = true;
  // h1 leaves the desired set, h2 stays. The offline invalidation notify synchronously disposes the directory.
  directory.setOnlineHosts(["h2"]);
  await flush();
  await new Promise((resolve) => setTimeout(resolve, 15));

  assert.equal(notifications, 1, "the batch offline invalidation notified once before synchronous dispose");
  assert.equal(first.host.releases, 1, "the offline host was released");
  assert.equal(second.host.releases, 1, "dispose released the still-desired host synchronously");
  assert.equal(first.host.records.length, 1);
  assert.equal(second.host.records.length, 1);
  assert.equal(directory.states.size, 0);
  assert.equal(directory.fullStates.size, 0);
  assert.equal(directory.desiredHostIds.size, 0, "setOnlineHosts must not re-add h2 to desiredHostIds after dispose cleared the set inside notify");
  assert.equal(directory.hosts.size, 0);
  assert.equal(directory.retryTimers.size, 0);
  assert.equal(directory.consecutiveFailures.size, 0);
  assert.equal(directory.completeBaselineHostIds.size, 0);
  assert.equal(directory.isHostLive("h1"), false);
  assert.equal(directory.isHostLive("h2"), false);
  assert.deepEqual(clock.pendingDelays(), []);
  assert.equal(clock.pendingCount(), 0);
});

test("R101 silent reconnect: a directory change that moves a later row ahead of the updated_at keyset cursor is omitted by pagination and filled by the realtime update", async () => {
  const h = harness([
    agent("old-1", { status: "running", updatedAt: at(10) }),
    agent("old-2", { status: "running", updatedAt: at(10) }),
  ], 2);
  const { host, directory, clock } = h;
  directory.setOnlineHosts(["h1"]);
  await flush();
  const record = host.activeRecord;
  assert.ok(record);
  const pendingPages = [];
  let movedC = false;
  host.setHook((options, call, self) => {
    if (!options.subscribe && call.cursor !== null && !movedC) {
      movedC = true;
      // Directory change after the snapshot was taken: c moves to the top (newest updated_at) and is delivered live.
      host.pushUpsert(agent("c", { status: "idle", waitingOn: 2, title: "moved-c", updatedAt: at(1) }));
    }
    const response = self.buildPlainResponse(options);
    return new Promise((resolve) => { pendingPages.push({ cursor: call.cursor, response, resolve }); });
  });
  // Page 1 snapshot: a,b (2 min). c (4 min) and d (5 min) would have been page 2 under the old keyset boundary b@2min.
  host.disconnect(record);
  host.setAgents([
    agent("a", { status: "running", updatedAt: at(2) }),
    agent("b", { status: "running", updatedAt: at(2) }),
    agent("c", { status: "running", updatedAt: at(4) }),
    agent("d", { status: "running", updatedAt: at(5) }),
  ]);
  host.reconnect(record);
  await flush();

  // c was updated to at(1) before the cursor page was materialised: it now sorts AHEAD of the boundary b@2min,
  // so updated_at keyset pagination does not return it on the cursor page at all.
  assert.equal(pendingPages.length, 1);
  assert.deepEqual(pendingPages[0].response.entries.map((entry) => entry.agent.id), ["d"], "keyset pagination skips c after it moved to the top of the directory");
  const liveC = directory.states.get(keyOf("c"));
  assert.ok(liveC, "c exists in the directory only because the realtime upsert filled the pagination gap");
  assert.equal(liveC.title, "moved-c");
  assert.equal(liveC.waitingOn, 2);
  assert.equal(liveC.updatedAt, at(1));
  assert.equal(deriveOfficialAgentBucket(liveC), "waiting");
  assert.equal(directory.states.has(keyOf("old-1")), true, "old baseline rows are kept until the generation commits");

  pendingPages[0].resolve(pendingPages[0].response);
  await flush();
  assert.deepEqual(stateIds(directory), ["a", "b", "c", "d"], "the realtime-filled c survives the atomic commit together with staged a,b,d");
  const finalC = directory.states.get(keyOf("c"));
  assert.equal(finalC.title, "moved-c");
  assert.equal(finalC.waitingOn, 2);
  assert.equal(deriveOfficialAgentBucket(finalC), "waiting");
  for (const id of ["a", "b", "d"]) assert.equal(deriveOfficialAgentBucket(directory.states.get(keyOf(id))), "running", id);
  for (const gone of ["old-1", "old-2"]) assert.equal(directory.states.has(keyOf(gone)), false, gone);
  assert.equal(directory.isHostLive("h1"), true);
  assert.equal(host.records.length, 1);
  assert.deepEqual(clock.pendingDelays(), []);
  directory.dispose();
});
