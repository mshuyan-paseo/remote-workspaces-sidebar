/**
 * R160 r9-fix (master review blockers) — automated reconnect/backoff, live-vs-stale
 * authority, pagination merge precedence, rebuild cleanup and snapshot fallback.
 * Written before the production fix; against 7ed0e49 these tests are red.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  OfficialAgentStateDirectory,
  agentStateKey,
  deriveOfficialAgentBucket,
  deriveReducedSessionBucket,
} from "../client/official-agent-state.ts";
import {
  decodeSessionSnapshot,
  decorateSessionStates,
  encodeSessionGroup,
  sessionStateBucket,
  sessionStatusLabel,
} from "../client/session-model.ts";

const NOW = Date.parse("2026-12-23T12:00:00.000Z");
const at = (minutesAgo) => new Date(NOW - minutesAgo * 60_000).toISOString();
const refKey = (hostId, id) => JSON.stringify([hostId, id]);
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
    get delays() { return scheduled.map((entry) => entry.delayMs); },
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

/** Public agents.list/OwnedSubscription-shaped fake with controllable failures, gates and stale callbacks. */
function createFakeHost(serverId, initialAgents, pageSize = 200) {
  let current = new Map(initialAgents.map((entry) => [entry.id, { ...entry }]));
  let activeRecord = null;
  let hook = null;
  let seq = 0;
  const calls = [];
  const records = [];
  const host = {
    serverId,
    calls,
    records,
    get activeRecord() { return activeRecord; },
    get releases() { return records.reduce((count, record) => count + record.releases, 0); },
    setHook(next) { hook = next; },
    setAgents(next) { current = new Map(next.map((entry) => [entry.id, { ...entry }])); },
    buildPlainResponse(options = {}) {
      const includeBackground = Boolean(options.includeBackground || options.filter?.includeBackground);
      const includeArchived = options.filter?.includeArchived === true;
      const all = [...current.values()].filter((entry) => (includeBackground || !entry.background) && (includeArchived || !entry.archivedAt));
      const limit = options.page?.limit ?? pageSize;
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
    },
    rawObserver(record) { return record.rawObserver; },
    emitRaw(record, message) { record.rawObserver?.update(message); },
    emitSnapshot(record, snapshot) { record.rawObserver?.snapshot(snapshot); },
    emitError(record) { record.rawObserver?.error?.(new Error("transport disconnected")); },
    pushUpsert(snapshot) {
      current.set(snapshot.id, { ...snapshot });
      activeRecord?.observer?.update({ type: "agent_update", payload: { kind: "upsert", agent: { ...snapshot }, subscriptionId: activeRecord.subscriptionId } });
    },
    pushRemove(id) {
      current.delete(id);
      activeRecord?.observer?.update({ type: "agent_update", payload: { kind: "remove", agentId: id, subscriptionId: activeRecord.subscriptionId } });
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
        const response = host.buildPlainResponse(options);
        if (!options.subscribe) return response;
        const subscriptionId = `sub-${serverId}-${records.length + 1}`;
        const record = {
          subscriptionId, observer: null, rawObserver: null, released: false, releases: 0,
          initialEntries: response.entries, initialPageInfo: response.pageInfo,
        };
        const subscription = {
          subscriptionId,
          subscribe(observer) {
            record.observer = observer;
            record.rawObserver = observer;
            activeRecord = record;
            observer.snapshot({ requestId: response.requestId, subscriptionId, entries: record.initialEntries, pageInfo: record.initialPageInfo });
            return () => {
              if (record.observer === observer) record.observer = null;
              if (activeRecord === record) activeRecord = null;
            };
          },
          release: async () => {
            if (record.released) return;
            record.released = true;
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

function directoryFor(hosts, schedulerDouble, extra = {}) {
  const byId = new Map(hosts.map((entry) => [entry.host.serverId, entry.api]));
  return new OfficialAgentStateDirectory({
    getClient: (serverId) => {
      const api = byId.get(serverId);
      if (!api) throw new Error(`host unavailable: ${serverId}`);
      return api;
    },
    pageLimit: extra.pageLimit ?? 2,
    scheduler: schedulerDouble.scheduler,
  });
}

test("reconnect-red: first list failure while host stays online retries automatically with 1/2/5/10/30s caps, resets on complete success, and recovers a subscription error with new state", async () => {
  const host = createFakeHost("h1", [agent("fresh", { status: "running", updatedAt: at(1) })]);
  // Calls 0..5 fail; call 6 (after the 30s retry fires) is the first success.
  host.host.setHook((_options, call) => {
    if (call.index < 6) throw new Error(`list failed #${call.index + 1}`);
    return undefined;
  });
  const clock = createFakeScheduler();
  const directory = directoryFor([host], clock);

  directory.setOnlineHosts(["h1"]);
  await flush();
  assert.equal(host.host.calls.length, 1);
  assert.equal(directory.isHostLive("h1"), false);
  assert.equal(directory.hasSubscription("h1"), false);
  assert.deepEqual(clock.pendingDelays(), [1000], "first failure schedules one retry after 1s even though the desired online set never changed");

  for (const expected of [2000, 5000, 10000, 30000, 30000]) {
    await clock.runNext();
    assert.deepEqual(clock.pendingDelays(), [expected]);
  }
  assert.deepEqual(clock.delays, [1000, 2000, 5000, 10000, 30000, 30000], "backoff is 1,2,5,10 then every 30 seconds");
  assert.equal(host.host.calls.length, 6);
  assert.equal(host.api.agents.list !== undefined, true);

  await clock.runNext();
  await flush();
  assert.equal(host.host.calls.length, 7);
  assert.equal(clock.pendingCount(), 0);
  assert.equal(directory.isHostLive("h1"), true);
  assert.equal(directory.liveHostIds.has("h1"), true);
  assert.equal(deriveOfficialAgentBucket(directory.states.get(agentStateKey("h1", "fresh"))), "running");
  assert.equal(host.host.records.length, 1, "failed list attempts never created a live subscription");

  // Later subscription error: success cleared backoff, so retry is again after 1s.
  host.host.setAgents([agent("after-error", { status: "idle", waitingOn: 2, updatedAt: at(1) })]);
  host.host.failActive();
  await flush();
  assert.equal(directory.isHostLive("h1"), false);
  assert.equal(directory.liveHostIds.has("h1"), false);
  assert.deepEqual(clock.pendingDelays(), [1000], "successful rebuild reset consecutive failures to zero");
  assert.equal(host.host.releases, 1);
  await clock.runNext();
  assert.equal(host.host.calls.length, 8);
  assert.equal(directory.isHostLive("h1"), true);
  assert.deepEqual([...directory.states.keys()], [agentStateKey("h1", "after-error")], "automatic rebuild shows the new state and clears disappeared old session");
  assert.equal(deriveOfficialAgentBucket(directory.states.get(agentStateKey("h1", "after-error"))), "waiting");
  directory.dispose();
});

test("reconnect-red: a failed error-rebuild keeps the complete old baseline intact until every page succeeds, advances backoff and then replaces atomically", async () => {
  const oldAgents = ["old-1", "old-2", "old-3"].map((id) => agent(id, { status: "running", updatedAt: at(10) }));
  const newAgents = [
    agent("new-1", { status: "running", updatedAt: at(1) }),
    agent("new-2", { status: "idle", waitingOn: 1, updatedAt: at(1) }),
    agent("new-3", { status: "idle", requiresAttention: true, attentionReason: "finished", updatedAt: at(1) }),
  ];
  const { host, api } = createFakeHost("h1", oldAgents);
  let failSecondPage = false;
  host.setHook((options, call) => {
    if (!options.subscribe && options.page?.cursor === "2" && failSecondPage) {
      failSecondPage = false;
      throw new Error("page 2 fetch failed");
    }
    return undefined;
  });
  const clock = createFakeScheduler();
  const directory = new OfficialAgentStateDirectory({ getClient: () => api, pageLimit: 2, scheduler: clock.scheduler });
  directory.setOnlineHosts(["h1"]);
  await flush();
  assert.equal(host.calls.length, 2);
  assert.equal(directory.isHostLive("h1"), true);
  assert.equal(directory.states.size, 3);
  assert.equal(directory.states.get(agentStateKey("h1", "old-3")).status, "running", "third row arrived on page 2");

  host.setAgents(newAgents);
  host.failActive();
  await flush();
  assert.equal(directory.isHostLive("h1"), false);
  assert.deepEqual(clock.pendingDelays(), [1000]);
  assert.equal(directory.states.size, 3, "invalid connection retains last complete snapshots until recovery");

  // First rebuild: the host already has a complete baseline, so the first page is staged, page 2 fails,
  // the staged generation is discarded, the complete old baseline stays untouched and backoff advances to 2s.
  failSecondPage = true;
  await clock.runNext();
  await flush();
  assert.equal(directory.isHostLive("h1"), false);
  assert.deepEqual(clock.pendingDelays(), [2000], "page failure is a failed rebuild and advances backoff");
  assert.equal(directory.states.has(agentStateKey("h1", "old-1")), true);
  assert.equal(directory.states.has(agentStateKey("h1", "old-2")), true);
  assert.equal(directory.states.has(agentStateKey("h1", "old-3")), true, "the old complete baseline is not cleaned mid-pages after failure");
  assert.deepEqual([...directory.states.keys()].sort(), [agentStateKey("h1", "old-1"), agentStateKey("h1", "old-2"), agentStateKey("h1", "old-3")].sort(), "the failed rebuild publishes no staged first-page row over or beside the old baseline");
  assert.equal(directory.states.has(agentStateKey("h1", "new-1")), false, "staged new-1 is discarded with the failed rebuild");
  assert.equal(directory.states.has(agentStateKey("h1", "new-2")), false, "staged new-2 is discarded with the failed rebuild");
  assert.equal(directory.states.has(agentStateKey("h1", "new-3")), false, "unfetched page 2 row is not invented");
  assert.equal(host.calls.at(-1).cursor, "2");

  // Next rebuild succeeds all pages: old snapshots absent from complete new directory are removed.
  await clock.runNext();
  await flush();
  assert.equal(directory.isHostLive("h1"), true);
  assert.equal(clock.pendingCount(), 0);
  assert.deepEqual([...directory.states.keys()].sort(), [agentStateKey("h1", "new-1"), agentStateKey("h1", "new-2"), agentStateKey("h1", "new-3")].sort());
  for (const gone of ["old-1", "old-2", "old-3"]) assert.equal(directory.states.has(agentStateKey("h1", gone)), false);
  assert.equal(deriveOfficialAgentBucket(directory.states.get(agentStateKey("h1", "new-2"))), "waiting");
  assert.equal(deriveOfficialAgentBucket(directory.states.get(agentStateKey("h1", "new-3"))), "attention");

  // Success reset backoff: next subscription failure schedules 1s again.
  host.failActive();
  await flush();
  assert.deepEqual(clock.delays, [1000, 2000, 1000]);
  directory.dispose();
});

test("reconnect-red: offline and unmount cancel pending retry timers and never reconnect; one timer per host", async () => {
  const host = createFakeHost("h1", [agent("a")]);
  host.host.setHook(() => { throw new Error("always offline-ish list failure"); });
  const clock = createFakeScheduler();
  const directory = directoryFor([host], clock);
  directory.setOnlineHosts(["h1"]);
  await flush();
  assert.equal(host.host.calls.length, 1);
  assert.deepEqual(clock.pendingDelays(), [1000]);
  directory.setOnlineHosts(["h1"]);
  directory.setOnlineHosts(["h1", "h1"]);
  await flush();
  assert.equal(clock.pendingCount(), 1, "repeated desired updates never duplicate the pending reconnect");
  assert.equal(host.host.calls.length, 1);

  // Host leaves the desired online set: cancel timer, no future retry.
  directory.setOnlineHosts([]);
  await flush();
  assert.equal(clock.pendingCount(), 0);
  assert.equal(directory.hasSubscription("h1"), false);
  assert.equal(directory.isHostLive("h1"), false);
  assert.equal(host.host.calls.length, 1);
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(host.host.calls.length, 1, "offline host is never retried by the old timer");

  // Coming back online starts fresh attempts (1s), still one pending; unmount cancels everything.
  directory.setOnlineHosts(["h1"]);
  await flush();
  assert.equal(host.host.calls.length, 2);
  assert.deepEqual(clock.pendingDelays(), [1000]);
  assert.equal(clock.pendingCount(), 1);
  directory.dispose();
  await flush();
  assert.equal(clock.pendingCount(), 0);
  assert.equal(directory.isHostLive("h1"), false);
  assert.equal(directory.states.size, 0);
  assert.equal(host.host.calls.length, 2);
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(host.host.calls.length, 2, "unmounted directory never retries");
});

test("reconnect-red: late snapshot/update/error from an old connection cannot affect the rebuilt connection or schedule duplicates", async () => {
  const { host, api } = createFakeHost("h1", [agent("old", { status: "running", updatedAt: at(10) })]);
  const clock = createFakeScheduler();
  const directory = new OfficialAgentStateDirectory({ getClient: () => api, pageLimit: 10, scheduler: clock.scheduler });
  directory.setOnlineHosts(["h1"]);
  await flush();
  const oldRecord = host.activeRecord;
  assert.ok(oldRecord);
  host.failActive();
  await flush();
  assert.equal(directory.isHostLive("h1"), false);
  assert.deepEqual(clock.pendingDelays(), [5000].slice(0, 0).concat([1000]));
  const callsBefore = host.calls.length;

  // Old connection callbacks arrive while waiting for retry.
  host.emitSnapshot(oldRecord, { subscriptionId: oldRecord.subscriptionId, entries: [{ agent: agent("ghost-snapshot", { status: "error", requiresAttention: true, attentionReason: "error", updatedAt: at(0) }) }] });
  host.emitRaw(oldRecord, { type: "agent_update", payload: { kind: "upsert", agent: agent("ghost-update", { status: "running", updatedAt: at(0) }) } });
  host.emitError(oldRecord);
  await flush();
  assert.deepEqual([...directory.states.keys()], [agentStateKey("h1", "old")], "late old snapshot/update ignored");
  assert.equal(directory.states.get(agentStateKey("h1", "old")).status, "running");
  assert.equal(directory.liveHostIds.has("h1"), false);
  assert.deepEqual(clock.pendingDelays(), [1000], "late old error did not schedule a second reconnect");
  assert.equal(host.calls.length, callsBefore);

  // Rebuild succeeds with a fresh subscription.
  host.setAgents([agent("fresh", { status: "idle", waitingOn: 1, updatedAt: at(1) })]);
  await clock.runNext();
  const newRecord = host.activeRecord;
  assert.ok(newRecord && newRecord !== oldRecord);
  assert.equal(host.records.length, 2);
  assert.equal(oldRecord.releases, 1);
  assert.equal(directory.isHostLive("h1"), true);
  assert.deepEqual([...directory.states.keys()], [agentStateKey("h1", "fresh")]);

  // Even after the new connection is live, late old callbacks are inert.
  host.emitRaw(oldRecord, { type: "agent_update", payload: { kind: "upsert", agent: agent("ghost-after-rebuild", { status: "error", requiresAttention: true, attentionReason: "error", updatedAt: at(0) }) } });
  host.emitError(oldRecord);
  host.emitSnapshot(oldRecord, { subscriptionId: oldRecord.subscriptionId });
  await flush();
  assert.deepEqual([...directory.states.keys()], [agentStateKey("h1", "fresh")]);
  assert.equal(directory.isHostLive("h1"), true);
  assert.equal(clock.pendingCount(), 0, "old error after new success did not invalidate new connection");
  assert.equal(host.releases, 1);

  // The new connection still accepts its own real-time update and error.
  host.pushUpsert(agent("fresh", { status: "idle", waitingOn: 3, updatedAt: at(0) }));
  assert.equal(directory.states.get(agentStateKey("h1", "fresh")).waitingOn, 3);
  host.failActive();
  await flush();
  assert.deepEqual(clock.pendingDelays(), [1000]);
  assert.equal(directory.isHostLive("h1"), false);
  directory.dispose();
});

test("reconnect-red: complete snapshot is authoritative only while connection is live; when invalid newer reduced data wins, not an indefinitely retained old full snapshot", async () => {
  const key = agentStateKey("h1", "s");
  const completeRunning = agent("s", { status: "running", updatedAt: at(10) });
  const reducedLight = (extra = {}) => ({
    ref: { kind: "agent", key: refKey("h1", "s"), hostId: "h1", id: "s" },
    hostId: "h1",
    workspace: { kind: "workspace", key: refKey("h1", "w1"), hostId: "h1", id: "w1" },
    parentAgent: null,
    openAgentTab: false,
    id: "s",
    workspaceId: "w1",
    status: "idle",
    backgroundWork: { count: 0 },
    background: false,
    title: "s",
    updatedAt: at(5),
    lastActivityAt: at(5),
    requiresAttention: false,
    attentionReason: null,
    ...extra,
  });
  const fullMap = new Map([[key, completeRunning]]);
  const live = new Set(["h1"]);
  const invalid = new Set();

  // Live connection: even newer light idle cannot flash done; full running stays authoritative.
  const newerIdle = reducedLight({ status: "idle", updatedAt: at(5), lastActivityAt: at(5) });
  assert.equal(sessionStateBucket(decorateSessionStates([newerIdle], fullMap, live)[0]), "running");
  // Invalid connection and light strictly newer: official reduced fields win (plain idle → done).
  let decorated = decorateSessionStates([newerIdle], fullMap, invalid)[0];
  assert.equal(sessionStateBucket(decorated), "done");
  assert.equal(sessionStatusLabel(decorated), "已完成");
  // Newer reduced data can also legitimately derive active/waiting/attention via the same official function.
  const newerWaiting = reducedLight({ status: "idle", backgroundWork: { count: 1 }, updatedAt: at(4), lastActivityAt: at(4) });
  assert.equal(sessionStateBucket(decorateSessionStates([newerWaiting], fullMap, invalid)[0]), "waiting");
  const newerAttention = reducedLight({ status: "idle", requiresAttention: true, attentionReason: "finished", updatedAt: at(4), lastActivityAt: at(4) });
  assert.equal(sessionStateBucket(decorateSessionStates([newerAttention], fullMap, invalid)[0]), "needs_review");
  // Invalid connection but full is not older than light (equal or newer): keep official complete bucket.
  const equalTimeIdle = reducedLight({ status: "idle", updatedAt: at(10), lastActivityAt: at(10) });
  assert.equal(sessionStateBucket(decorateSessionStates([equalTimeIdle], fullMap, invalid)[0]), "running", "equal updatedAt → full not older → use full");
  const olderLight = reducedLight({ status: "idle", updatedAt: at(15), lastActivityAt: at(15) });
  assert.equal(sessionStateBucket(decorateSessionStates([olderLight], fullMap, invalid)[0]), "running", "old light snapshot cannot override newer full");
  assert.equal(deriveReducedSessionBucket(newerWaiting), "waiting", "validation uses the official function, no second mapping");

  // encode/decode retains the light updatedAt used by the authority comparison.
  const encodedLight = {
    ...newerWaiting,
    provider: "mock",
    createdAt: at(30),
    cwd: "/mock",
    model: null,
    currentModeId: null,
    thinkingOptionId: null,
    parentAgentId: null,
    labels: {},
    metadata: {},
  };
  const decoded = decodeSessionSnapshot(encodeSessionGroup(encodedLight).title);
  assert.equal(decoded.updatedAt, at(4), "reduced row carries updatedAt for invalid-connection freshness checks");

  // Directory validity transition: live → full stays running despite newer light; error → invalid uses newer reduced done.
  const host = createFakeHost("h1", [completeRunning]);
  const clock = createFakeScheduler();
  const directory = new OfficialAgentStateDirectory({ getClient: () => host.api, scheduler: clock.scheduler });
  let notifications = 0;
  directory.subscribe(() => { notifications += 1; });
  directory.setOnlineHosts(["h1"]);
  await flush();
  assert.equal(directory.isHostLive("h1"), true);
  assert.equal(sessionStateBucket(decorateSessionStates([newerIdle], directory.states, directory.liveHostIds)[0]), "running");
  notifications = 0;
  host.host.failActive();
  await flush();
  assert.equal(directory.isHostLive("h1"), false);
  assert.equal(directory.liveHostIds.has("h1"), false);
  assert.ok(notifications >= 1, "connection invalidation notifies subscribers so the sidebar re-decorates with the new authority immediately");
  decorated = decorateSessionStates([newerIdle], directory.states, directory.liveHostIds)[0];
  assert.equal(sessionStateBucket(decorated), "done", "after subscription failure newer reduced light idle takes effect instead of stale full running");
  assert.equal(sessionStateBucket(decorateSessionStates([equalTimeIdle], directory.states, directory.liveHostIds)[0]), "running", "same/older light still uses retained full");
  directory.dispose();
});

test("reconnect-red: pagination response never overwrites a same-updatedAt realtime waitingOn update received after the connection was established", async () => {
  const t = at(4);
  const baseline = agent("a", { status: "running", updatedAt: t });
  const stalePageC = agent("c", { status: "idle", requiresAttention: true, attentionReason: "finished", waitingOn: 0, updatedAt: t });
  const { host, api } = createFakeHost("h1", [baseline, stalePageC]);
  let releasePage = null;
  let capturedPage = null;
  host.setHook(async (options, call, self) => {
    if (!options.subscribe && options.page?.cursor === "1" && releasePage === null) {
      capturedPage = self.buildPlainResponse(options);
      assert.equal(capturedPage.entries[0].agent.id, "c");
      assert.equal(capturedPage.entries[0].agent.waitingOn, 0);
      return await new Promise((resolve) => { releasePage = () => resolve(capturedPage); });
    }
    return undefined;
  });
  const clock = createFakeScheduler();
  const directory = new OfficialAgentStateDirectory({ getClient: () => api, pageLimit: 1, scheduler: clock.scheduler });
  directory.setOnlineHosts(["h1"]);
  await flush();
  assert.ok(releasePage, "second page response is captured but still pending");
  assert.equal(directory.isHostLive("h1"), false, "R140 R2: first-load retry is not authoritative until its pending cursor page commits");
  assert.equal(directory.hasSubscription("h1"), true);
  assert.equal(host.activeRecord !== null, true);

  // Realtime update after subscription establishment: same updatedAt as page snapshot but waitingOn differs.
  host.pushUpsert(agent("c", { status: "idle", requiresAttention: false, attentionReason: null, waitingOn: 2, updatedAt: t }));
  assert.equal(directory.states.get(agentStateKey("h1", "c")).waitingOn, 2);
  releasePage();
  await flush();
  assert.equal(host.calls.length, 2);
  assert.equal(directory.isHostLive("h1"), true);
  assert.equal(clock.pendingCount(), 0);
  const merged = directory.states.get(agentStateKey("h1", "c"));
  assert.equal(merged.waitingOn, 2, "stale page response with identical updatedAt must not overwrite realtime waitingOn");
  assert.equal(deriveOfficialAgentBucket(merged), "waiting", "sidebar keeps the realtime waiting state, not the page's stale attention state");
  assert.deepEqual([...directory.states.keys()].sort(), [agentStateKey("h1", "a"), agentStateKey("h1", "c")].sort(), "realtime-upserted row survives rebuild cleanup");
  directory.dispose();
});

test("reconnect-red: subscription snapshot with missing entries is ignored instead of falling back to stale first-page data", async () => {
  const t = at(4);
  const { host, api } = createFakeHost("h1", [agent("a", { status: "running", waitingOn: 0, updatedAt: t })]);
  const clock = createFakeScheduler();
  const directory = new OfficialAgentStateDirectory({ getClient: () => api, pageLimit: 10, scheduler: clock.scheduler });
  directory.setOnlineHosts(["h1"]);
  await flush();
  const record = host.activeRecord;
  assert.ok(record);
  assert.equal(deriveOfficialAgentBucket(directory.states.get(agentStateKey("h1", "a"))), "running");

  const live = agent("a", { status: "idle", waitingOn: 1, updatedAt: t });
  host.pushUpsert(live);
  assert.equal(directory.states.get(agentStateKey("h1", "a")).waitingOn, 1);
  assert.equal(deriveOfficialAgentBucket(directory.states.get(agentStateKey("h1", "a"))), "waiting");

  // Owned subscription snapshot callback later has no entries (and no pageInfo): must not use old first.entries.
  host.emitSnapshot(record, { subscriptionId: record.subscriptionId });
  await flush();
  assert.equal(directory.states.get(agentStateKey("h1", "a")).waitingOn, 1, "missing snapshot entries left the newer live update untouched");
  assert.equal(directory.states.get(agentStateKey("h1", "a")).status, "idle");
  assert.equal(deriveOfficialAgentBucket(directory.states.get(agentStateKey("h1", "a"))), "waiting");
  assert.equal(directory.isHostLive("h1"), true);
  directory.dispose();
});
