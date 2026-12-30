/**
 * R140 / 242-A2 full-audit fixes for remote-workspaces-sidebar v0.12.9.
 *
 * Covers the pure/model/directory regressions that do not need a browser:
 *   R1 strict session-workbench v0.7.4 choices document + owner contract;
 *   R2 subscription-held vs committed-baseline authority during paged retries;
 *   R4 present-tense documentation alignment (REQ-05 / CHANGELOG pointer);
 *   R5 session-workbench-goal display overlay (island parity + priorities);
 *   R7 package engines declaration + developer docs.
 *
 * Browser-only R3 (390px coarse pointer hit targets) and R6 (empty rename
 * validation) live in tests/browser/ui.test.mjs under the R140/R67 titles.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import * as official from "../client/official-agent-state.ts";
import * as sessionModel from "../client/session-model.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const STABLE_SEMVER = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const KEY = "session-workbench-choices";
const GOAL_KEY = "session-workbench-goal";
const NOW = Date.parse("2026-12-24T12:00:00.000Z");
const iso = (ms) => new Date(ms).toISOString();
const refKey = (hostId, id) => JSON.stringify([hostId, id]);
const agentRef = (hostId, id) => ({ kind: "agent", key: refKey(hostId, id), hostId, id });
const wsRef = (hostId, id) => ({ kind: "workspace", key: refKey(hostId, id), hostId, id });

// ---------------------------------------------------------------------------
// Shared strict-contract fixtures.
// ---------------------------------------------------------------------------
function storedCard(over = {}) {
  return {
    cardId: "card-1",
    inputKey: "确认发布",
    title: "确认发布",
    mode: "multi",
    allowNote: false,
    groups: [],
    items: [{ id: "yes", label: "继续" }],
    actions: [{ id: "submit", label: "提交", kind: "primary", submitsSelections: true }],
    createdAt: NOW - 60_000,
    expiresAt: NOW + 60_000,
    submission: null,
    resolved: null,
    ...over,
  };
}
function choicesDoc(agentId, over = {}) {
  return {
    version: 1,
    agentId,
    nextSeq: 2,
    archivedAt: null,
    updatedAt: NOW - 60_000,
    cards: { "card-1": storedCard() },
    ...over,
  };
}
function metadataWithChoices(docValue, extra = {}) {
  return { [KEY]: docValue, ...extra };
}
function completeAgent(id, extra = {}) {
  return {
    id,
    status: "running",
    updatedAt: iso(NOW),
    createdAt: iso(NOW - 60_000),
    waitingOn: null,
    backgroundWork: { count: 0, runningCount: 0, heartbeatCount: 0 },
    pendingPermissions: [],
    requiresAttention: false,
    attentionReason: null,
    archivedAt: null,
    background: false,
    title: id,
    metadata: metadataWithChoices(choicesDoc(id)),
    ...extra,
  };
}
function lightAgent(hostId, workspaceId, id, extra = {}) {
  return {
    ref: agentRef(hostId, id),
    hostId,
    workspace: wsRef(hostId, workspaceId),
    parentAgent: null,
    id,
    workspaceId,
    provider: "dsh",
    status: "idle",
    backgroundWork: { count: 0 },
    background: false,
    createdAt: iso(NOW - 600_000),
    updatedAt: iso(NOW - 60_000),
    lastActivityAt: iso(NOW - 60_000),
    title: id,
    cwd: "/work/example",
    model: null,
    currentModeId: null,
    thinkingOptionId: null,
    requiresAttention: false,
    attentionReason: null,
    parentAgentId: null,
    labels: {},
    metadata: {},
    ...extra,
  };
}
function rowOf(agent) {
  const group = sessionModel.encodeSessionGroup(agent);
  const row = sessionModel.decodeSessionSnapshot(group.title);
  assert.ok(row, `encoded ${agent.id} decodes`);
  return row;
}

test("R140 R1 owner isolation: choices docs from another/missing owner never promote complete rows, light wires, or arm the directory timer", async () => {
  const pending = official.hasPendingUserChoices;
  const agentId = "agent-B";
  for (const [name, doc] of [
    ["foreign owner", choicesDoc("agent-A")],
    ["missing owner key", (() => { const d = choicesDoc(agentId); delete d.agentId; return d; })()],
    ["empty owner", choicesDoc("")],
    ["owner wrong type", choicesDoc(42)],
    ["owner 257 chars", choicesDoc("a".repeat(257))],
    ["owner null", choicesDoc(null)],
  ]) {
    const complete = completeAgent(agentId, { status: "idle", metadata: metadataWithChoices(doc) });
    assert.equal(pending(complete, NOW), false, `complete: ${name} fails closed`);
    const light = lightAgent("h1", "w1", agentId, { status: "idle", metadata: metadataWithChoices(doc) });
    const row = rowOf(light);
    assert.equal(row.pendingChoices, undefined, `light: ${name} produces no pending summary`);
    const [decorated] = sessionModel.decorateSessionStates([row], new Map([[official.agentStateKey("h1", agentId), complete]]), new Set(["h1"]), NOW);
    assert.equal(sessionModel.sessionStateBucket(decorated), "done", `display: ${name} never turns orange`);
  }
  assert.equal(pending(completeAgent(agentId), NOW), true, "matching owner with strict valid pending doc still promotes");
  // A snapshot without an own string id cannot prove ownership.
  const noId = choicesDoc(agentId);
  assert.equal(pending({ ...completeAgent(agentId), id: undefined, metadata: metadataWithChoices(noId) }, NOW), false, "missing current agent id fails closed");
  assert.equal(pending({ ...completeAgent(agentId), id: "", metadata: metadataWithChoices(noId) }, NOW), false, "empty current agent id fails closed");

  // Directory timer: wrong-owner / bad-card docs never arm; fixing them re-arms the single timer.
  const clock = createClock(NOW);
  let current = [completeAgent(agentId, { metadata: metadataWithChoices(choicesDoc("agent-A")) })];
  let activeObserver = null;
  const host = {
    api: {
      agents: {
        list: async (options = {}) => {
          const entries = current.map((agent) => ({ agent, project: null }));
          const pageInfo = { hasMore: false, nextCursor: null, prevCursor: null, totalCount: entries.length };
          if (!options.subscribe) return { entries, pageInfo };
          const subscription = {
            subscribe(observer) {
              activeObserver = observer;
              observer.snapshot({ entries, pageInfo });
              return () => { if (activeObserver === observer) activeObserver = null; };
            },
            release: async () => { activeObserver = null; },
          };
          return { entries, pageInfo, subscription };
        },
      },
    },
  };
  const directory = new official.OfficialAgentStateDirectory({ getClient: () => host.api, scheduler: clock.scheduler, now: clock.now });
  directory.setOnlineHosts(["h1"]);
  await flush();
  assert.equal(directory.states.size, 1);
  assert.deepEqual(clock.pendingDelays(), [], "wrong-owner document never arms the expiry timer");
  const push = (agent) => activeObserver?.update({ type: "agent_update", payload: { kind: "upsert", agent } });

  push(completeAgent(agentId, { updatedAt: iso(NOW + 10), metadata: metadataWithChoices(choicesDoc(agentId)) }));
  assert.deepEqual(clock.pendingDelays(), [60_000], "valid owned pending doc arms its earliest expiry");
  push(completeAgent(agentId, {
    updatedAt: iso(NOW + 20),
    metadata: metadataWithChoices(choicesDoc(agentId, { cards: { good: storedCard({ expiresAt: NOW + 50_000 }), bad: storedCard({ cardId: "bad", expiresAt: NOW + 1000, bogus: true }) } })),
  }));
  assert.deepEqual(clock.pendingDelays(), [], "one bad card rejects the whole document and cancels its timer");
  push(completeAgent(agentId, {
    updatedAt: iso(NOW + 30),
    metadata: metadataWithChoices(choicesDoc(agentId, { cards: { a: storedCard({ cardId: "a", expiresAt: NOW + 7000 }), b: storedCard({ cardId: "b", expiresAt: NOW + 3000 }) } })),
  }));
  assert.deepEqual(clock.pendingDelays(), [3000], "repaired document recomputes earliest expiry across valid cards");
  directory.dispose();
  assert.equal(clock.pendingCount(), 0);
});

// ---------------------------------------------------------------------------
// R2: subscription-held vs committed-baseline authority (paged backoff retry).
// ---------------------------------------------------------------------------
function createClock(start) {
  let now = start;
  let seq = 0;
  const tasks = new Map();
  return {
    now: () => now,
    advance(ms) { now += ms; },
    scheduler: {
      setTimeout(callback, delayMs) {
        seq += 1;
        tasks.set(seq, { callback, delayMs });
        return seq;
      },
      clearTimeout(handle) { tasks.delete(handle); },
    },
    pendingDelays() { return [...tasks.values()].map((task) => task.delayMs); },
    pendingCount() { return tasks.size; },
    async runNext() {
      const next = tasks.entries().next().value;
      if (!next) throw new Error("no pending timer");
      const [id, task] = next;
      tasks.delete(id);
      await task.callback();
      await flush();
      return task.delayMs;
    },
  };
}
async function flush() {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  await Promise.resolve();
}

function createPagedHost(serverId, initialAgents, pageLimit) {
  let current = initialAgents.map((agent) => ({ ...agent }));
  let observer = null;
  let released = 0;
  let plainHook = null;
  const calls = [];
  const host = {
    serverId,
    calls,
    get released() { return released; },
    get activeObserver() { return observer; },
    setAgents(agents) { current = agents.map((agent) => ({ ...agent })); },
    setPlainHook(hook) { plainHook = hook; },
    failActive() { observer?.error?.(new Error("complete directory degraded")); },
    pushUpsert(agent) { observer?.update({ type: "agent_update", payload: { kind: "upsert", agent, subscriptionId: "sub" } }); },
    buildPlainResponse(options) {
      const limit = options.page?.limit ?? 200;
      const offset = Number(options.page?.cursor ?? 0);
      const slice = current.slice(offset, offset + limit);
      const nextOffset = offset + slice.length;
      const entries = slice.map((agent) => ({ agent, project: null }));
      return {
        entries,
        pageInfo: {
          hasMore: nextOffset < current.length,
          nextCursor: nextOffset < current.length ? String(nextOffset) : null,
          prevCursor: offset > 0 ? String(offset) : null,
          totalCount: current.length,
        },
      };
    },
    api: {
      agents: {
        list: async (options = {}) => {
          calls.push(options);
          const response = host.buildPlainResponse(options);
          if (!options.subscribe) {
            if (plainHook) {
              const hooked = plainHook(options, response);
              if (hooked) return hooked;
            }
            return response;
          }
          const entries = response.entries;
          const pageInfo = response.pageInfo;
          const subscription = {
            subscriptionId: "sub",
            subscribe(next) {
              observer = next;
              next.snapshot({ requestId: "snap", subscriptionId: "sub", entries, pageInfo });
              return () => { if (observer === next) observer = null; };
            },
            release: async () => {
              released += 1;
              observer = null;
            },
          };
          return { requestId: "snap", subscriptionId: "sub", entries, pageInfo, subscription };
        },
      },
    },
  };
  return host;
}

test("R140 R2 authority: a paged backoff retry is a held subscription but not authoritative until every page commits; newer light state wins in the window", async () => {
  const now = NOW;
  const oldCompleteX = completeAgent("x", {
    status: "running",
    updatedAt: iso(now),
    metadata: metadataWithChoices(choicesDoc("x")),
  });
  const others = [completeAgent("o1", { status: "running", updatedAt: iso(now), metadata: {} }), completeAgent("o2", { status: "running", updatedAt: iso(now), metadata: {} })];
  const host = createPagedHost("h1", [oldCompleteX, ...others], 2);
  const clock = createClock(now);
  const directory = new official.OfficialAgentStateDirectory({ getClient: () => host.api, pageLimit: 2, scheduler: clock.scheduler, now: clock.now });
  directory.setOnlineHosts(["h1"]);
  await flush();
  assert.equal(directory.isHostLive("h1"), true, "initial full baseline committed");
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([rowOf(lightAgent("h1", "w1", "x", { status: "running" }))], directory.states, directory.liveHostIds, now)[0]), "needs_confirm", "baseline pending choices -> orange needs_confirm while live");

  // Subscription error: invalid authority, old complete snapshot retained for fallback.
  host.failActive();
  await flush();
  assert.equal(directory.isHostLive("h1"), false);
  assert.equal(directory.hasSubscription("h1"), false);
  assert.ok(clock.pendingDelays().includes(1000), "retry armed on the first backoff step");
  const submitted = { action: "submit", selectedIds: ["yes"], messageId: "m-1", submittedAt: now + 10_000, sendFailed: true };
  const lightSubmittedAgent = lightAgent("h1", "w1", "x", {
    status: "running",
    updatedAt: iso(now + 10_000),
    lastActivityAt: iso(now + 10_000),
    metadata: metadataWithChoices(choicesDoc("x", { cards: { "card-1": storedCard({ submission: submitted }) } })),
  });
  const lightRow = rowOf(lightSubmittedAgent);
  const decorate = () => sessionModel.decorateSessionStates([lightRow], directory.states, directory.liveHostIds, now + 10_000)[0];
  directory.setLightStates(new Map([[official.agentStateKey("h1", "x"), { updatedAt: lightRow.updatedAt, pendingChoices: lightRow.pendingChoices }]]));
  assert.deepEqual(clock.pendingDelays(), [1000], "newer light submission drops the stale complete pending expiry; only the retry timer remains");
  assert.equal(sessionModel.sessionStateBucket(decorate()), "running", "degraded window uses newer light submission: orange clears");
  assert.equal(directory.states.get(official.agentStateKey("h1", "x")).metadata[KEY].cards["card-1"].submission, null, "retained complete baseline is still the stale pending snapshot");

  // Retry: first page returns, cursor page is held. The fresh subscription is held, but no complete baseline is committed yet.
  const pendingPages = [];
  host.setAgents([
    completeAgent("x", { status: "idle", updatedAt: iso(now + 20_000), metadata: metadataWithChoices(choicesDoc("x", { cards: { "card-1": storedCard({ submission: { ...submitted, submittedAt: now + 20_000, sendFailed: false, delivery: "sent" } }) } })) }),
    completeAgent("o1", { status: "running", updatedAt: iso(now + 20_000), metadata: {} }),
    completeAgent("o2", { status: "running", updatedAt: iso(now + 20_000), metadata: {} }),
    completeAgent("n1", { status: "running", updatedAt: iso(now + 20_000), metadata: {} }),
  ]);
  host.setPlainHook((options, response) => new Promise((resolve) => { pendingPages.push({ cursor: options.page?.cursor, response, resolve }); }));
  await clock.runNext();
  await flush();
  assert.equal(pendingPages.length, 1, "retry started multi-page staged pagination");
  assert.equal(host.calls.filter((call) => call.subscribe).length, 2, "fresh subscription acquired on retry");
  assert.equal(directory.hasSubscription("h1"), true, "subscription is held during paging");
  assert.equal(directory.isHostLive("h1"), false, "first page alone is not an authoritative baseline");
  assert.equal(directory.liveHostIds.has("h1"), false, "liveHostIds exposes only committed authoritative hosts");
  assert.equal(sessionModel.sessionStateBucket(decorate()), "running", "partial retry page cannot revive the stale orange; newer light state still wins");
  assert.equal(directory.states.has(official.agentStateKey("h1", "n1")), false, "staged later-page row not published");
  assert.equal(directory.states.get(official.agentStateKey("h1", "x")).status, "running", "old committed baseline remains untouched until commit");

  pendingPages[0].resolve(pendingPages[0].response);
  await flush();
  assert.equal(pendingPages.length >= 1, true);
  // 4 agents with limit 2: snapshot first page + cursor "2" -> second page returns o2,n1 with hasMore false; commit now.
  assert.equal(directory.isHostLive("h1"), true, "full pagination committed -> authority restored");
  assert.equal(directory.liveHostIds.has("h1"), true);
  assert.equal(directory.hasSubscription("h1"), true);
  assert.equal(directory.states.get(official.agentStateKey("h1", "x")).status, "idle", "new complete baseline replaced old");
  assert.equal(sessionModel.sessionStateBucket(decorate()), "done", "committed authoritative baseline drives the official bucket again");
  assert.deepEqual(clock.pendingDelays(), [], "successful complete baseline clears retry timers and pending-choice timer");
  directory.dispose();
});

test("R140 R2 authority: a later retry page that fails never leaves the host authoritative on the partial first page; old baseline stays and the next complete retry wins", async () => {
  const now = NOW;
  const oldCompleteX = completeAgent("x", { status: "running", updatedAt: iso(now), metadata: metadataWithChoices(choicesDoc("x")) });
  const host = createPagedHost("h1", [oldCompleteX, completeAgent("o1", { status: "running", updatedAt: iso(now), metadata: {} }), completeAgent("o2", { status: "running", updatedAt: iso(now), metadata: {} })], 2);
  const clock = createClock(now);
  const directory = new official.OfficialAgentStateDirectory({ getClient: () => host.api, pageLimit: 2, scheduler: clock.scheduler, now: clock.now });
  directory.setOnlineHosts(["h1"]);
  await flush();
  const oldSnapshot = new Map(directory.states);
  assert.equal(directory.isHostLive("h1"), true);
  host.failActive();
  await flush();
  const lightRow = rowOf(lightAgent("h1", "w1", "x", {
    status: "running",
    updatedAt: iso(now + 10_000),
    lastActivityAt: iso(now + 10_000),
    metadata: metadataWithChoices(choicesDoc("x", { cards: { "card-1": storedCard({ submission: { action: "submit", selectedIds: ["yes"], messageId: "m", submittedAt: now + 10_000, sendFailed: true } }) } })),
  }));
  const decorate = () => sessionModel.decorateSessionStates([lightRow], directory.states, directory.liveHostIds, now + 10_000)[0];
  directory.setLightStates(new Map([[official.agentStateKey("h1", "x"), { updatedAt: lightRow.updatedAt, pendingChoices: lightRow.pendingChoices }]]));
  assert.equal(sessionModel.sessionStateBucket(decorate()), "running");

  // First retry: page 2 held, then rejects.
  host.setAgents(Array.from({ length: 4 }, (_, i) => completeAgent(i === 0 ? "x" : `n${i}`, { status: "running", updatedAt: iso(now + 20_000), metadata: {} })));
  let rejectPage;
  host.setPlainHook((options, response) => new Promise((_resolve, reject) => { rejectPage = reject; }));
  await clock.runNext();
  await flush();
  assert.equal(typeof rejectPage, "function");
  assert.equal(directory.hasSubscription("h1"), true, "subscription held while second page pending");
  assert.equal(directory.isHostLive("h1"), false);
  assert.equal(sessionModel.sessionStateBucket(decorate()), "running");
  rejectPage(new Error("page 2 failed"));
  await flush();
  assert.equal(directory.isHostLive("h1"), false, "failed retry invalidates the partial connection");
  assert.equal(directory.hasSubscription("h1"), false, "failed retry subscription released");
  assert.equal(directory.liveHostIds.has("h1"), false);
  assert.deepEqual([...directory.states.entries()], [...oldSnapshot.entries()], "old complete baseline retained untouched");
  assert.equal(sessionModel.sessionStateBucket(decorate()), "running", "stale pending complete never overrides newer light after failed retry");
  assert.deepEqual(clock.pendingDelays(), [2000], "backoff advances to the second ladder step");

  // Next retry: all pages succeed -> committed baseline authoritative.
  host.setPlainHook(null);
  const next = [
    completeAgent("x", { status: "idle", updatedAt: iso(now + 30_000), metadata: {} }),
    completeAgent("n1", { status: "running", updatedAt: iso(now + 30_000), metadata: {} }),
    completeAgent("n2", { status: "running", updatedAt: iso(now + 30_000), metadata: {} }),
  ];
  host.setAgents(next);
  await clock.runNext();
  await flush();
  assert.equal(directory.isHostLive("h1"), true);
  assert.equal(directory.hasSubscription("h1"), true);
  assert.equal(directory.states.get(official.agentStateKey("h1", "x")).status, "idle");
  assert.equal(sessionModel.sessionStateBucket(decorate()), "done", "full new baseline wins once committed");
  assert.deepEqual(clock.pendingDelays(), []);
  directory.dispose();
});

// ---------------------------------------------------------------------------
// R5: session-workbench-goal display overlay (island parity, priority-safe).
// ---------------------------------------------------------------------------
const GOAL_BASE = (over = {}) => ({ active: true, archivedAt: null, ...over });
const LEGACY_RUN = GOAL_BASE({ loop: { state: "running" } });
const LEGACY_WAIT = GOAL_BASE({ loop: { state: "waiting" } });
const LEGACY_RESUME = GOAL_BASE({ loop: { state: "resuming" } });
const RETRY_AT = NOW + 60_000;
const RETRY_GRACE = 3_600_000;
const RETRY_CONFIRM = 30_000;
const RETRY_GOAL = GOAL_BASE({
  obstruction: { reason: "network_timeout", since: NOW },
  lastTurn: { turnId: "t1", outcome: "failed", at: NOW },
  retryPlan: { id: "plan-1", at: RETRY_AT, reason: "network_timeout", failures: 1, firstFailureAt: NOW, mode: "transient" },
});
const INTENT_GOAL = GOAL_BASE({
  lastTurn: { turnId: "t1", outcome: "failed", at: NOW },
  continuationIntent: { key: "k1", turnId: "t1", at: NOW - 1000, sentAt: NOW - 10_000, messageId: "m1", text: "continue", action: "goal-continue" },
});
const OFFICIAL = {
  idleAttention: { status: "idle", requiresAttention: true, attentionReason: "finished" },
  idleDone: { status: "idle" },
  running: { status: "running" },
  failed: { status: "error", requiresAttention: true, attentionReason: "error" },
  needsInput: { status: "idle", pendingPermissions: [{ id: "perm-1" }] },
  waiting: { status: "idle", waitingOn: 2 },
};
function goalBucket(id, officialPatch, metadata) {
  const complete = completeAgent(id, { ...officialPatch, updatedAt: iso(NOW), metadata });
  const row = rowOf(lightAgent("h1", "w1", id, {
    status: officialPatch.status,
    requiresAttention: officialPatch.requiresAttention === true,
    attentionReason: officialPatch.attentionReason ?? null,
    updatedAt: iso(NOW),
  }));
  const [decorated] = sessionModel.decorateSessionStates([row], new Map([[official.agentStateKey("h1", id), complete]]), new Set(["h1"]), NOW);
  return decorated;
}

test("R140 R5 goal overlay: active unstalled session-workbench-goal maps only underlying needs_review/done-idle to running before the shared transition, never overrides needs_confirm/error/waiting, and rejects paused/obstructed/stale goals", () => {
  const withGoal = (goal) => (goal === undefined ? {} : { [GOAL_KEY]: goal });
  const cases = [
    // Priority: official higher buckets are never overwritten.
    ["needs_input approval + active goal", OFFICIAL.needsInput, withGoal(LEGACY_RUN), "needs_confirm"],
    ["failed unread error + active goal", OFFICIAL.failed, withGoal(LEGACY_RUN), "error"],
    ["waiting waitingOn + active goal", OFFICIAL.waiting, withGoal(LEGACY_RUN), "waiting"],
    ["running stays running with paused goal", OFFICIAL.running, withGoal(GOAL_BASE({ loop: { state: "running" }, paused: true })), "running"],
    // Attention (idle + finished unread): active unstalled goal -> running.
    ["attention + legacy running goal", OFFICIAL.idleAttention, withGoal(LEGACY_RUN), "running"],
    ["attention + legacy waiting goal", OFFICIAL.idleAttention, withGoal(LEGACY_WAIT), "running"],
    ["attention + legacy resuming goal", OFFICIAL.idleAttention, withGoal(LEGACY_RESUME), "running"],
    ["attention + fresh draft active goal (island parity: attention->running)", OFFICIAL.idleAttention, withGoal(GOAL_BASE()), "running"],
    ["attention + valid retryPlan within grace", OFFICIAL.idleAttention, withGoal(RETRY_GOAL), "running"],
    ["attention + failed with valid continuation intent", OFFICIAL.idleAttention, withGoal(INTENT_GOAL), "running"],
    ["attention + lastTurn completed (waiting) active", OFFICIAL.idleAttention, withGoal(GOAL_BASE({ lastTurn: { turnId: "t1", outcome: "completed", at: NOW } })), "running"],
    ["attention + switch relay active", OFFICIAL.idleAttention, withGoal(GOAL_BASE({ lastTurn: { turnId: "t1", outcome: "canceled", at: NOW, interruptedBySwitch: true } })), "running"],
    // Done (idle already read): requires a real active unstalled loop state.
    ["done + legacy running goal", OFFICIAL.idleDone, withGoal(LEGACY_RUN), "running"],
    ["done + legacy waiting goal", OFFICIAL.idleDone, withGoal(LEGACY_WAIT), "running"],
    ["done + legacy resuming goal", OFFICIAL.idleDone, withGoal(LEGACY_RESUME), "running"],
    ["done + valid retryPlan within grace", OFFICIAL.idleDone, withGoal(RETRY_GOAL), "running"],
    ["done + valid continuation intent", OFFICIAL.idleDone, withGoal(INTENT_GOAL), "running"],
    ["done + lastTurn completed (waiting) active", OFFICIAL.idleDone, withGoal(GOAL_BASE({ lastTurn: { turnId: "t1", outcome: "completed", at: NOW } })), "running"],
    ["done + fresh draft active no-loop goal stays done", OFFICIAL.idleDone, withGoal(GOAL_BASE()), "done"],
    // Never running for inactive/archived/paused/obstructed/stalled/malformed goals.
    ["attention + active=false", OFFICIAL.idleAttention, withGoal(GOAL_BASE({ active: false, loop: { state: "running" } })), "needs_review"],
    ["done + active=false", OFFICIAL.idleDone, withGoal(GOAL_BASE({ active: false, loop: { state: "running" } })), "done"],
    ["attention + archivedAt non-null", OFFICIAL.idleAttention, withGoal(GOAL_BASE({ archivedAt: NOW, loop: { state: "running" } })), "needs_review"],
    ["done + archivedAt non-null", OFFICIAL.idleDone, withGoal(GOAL_BASE({ archivedAt: NOW, loop: { state: "running" } })), "done"],
    ["attention + paused overrides loop/retryPlan", OFFICIAL.idleAttention, withGoal({ ...RETRY_GOAL, loop: { state: "running" }, paused: true }), "needs_review"],
    ["done + paused overrides loop/retryPlan", OFFICIAL.idleDone, withGoal({ ...RETRY_GOAL, loop: { state: "running" }, paused: true }), "done"],
    ["attention + legacy stalled", OFFICIAL.idleAttention, withGoal(GOAL_BASE({ loop: { state: "stalled", reason: "max_continuations" } })), "needs_review"],
    ["done + legacy stalled", OFFICIAL.idleDone, withGoal(GOAL_BASE({ loop: { state: "stalled", reason: "max_continuations" } })), "done"],
    ["attention + old loop running at maxContinuations", OFFICIAL.idleAttention, withGoal(GOAL_BASE({ loop: { state: "running" }, maxContinuations: 3, continuationCount: 3 })), "needs_review"],
    ["done + old loop running at maxContinuations", OFFICIAL.idleDone, withGoal(GOAL_BASE({ loop: { state: "running" }, maxContinuations: 3, continuationCount: 3 })), "done"],
    ["attention + terminal obstruction (unrecoverable) with residual retryPlan/loop", OFFICIAL.idleAttention, withGoal({ ...RETRY_GOAL, loop: { state: "running" }, obstruction: { reason: "unrecoverable", since: NOW } }), "needs_review"],
    ["done + terminal obstruction (user_stopped)", OFFICIAL.idleDone, withGoal({ ...LEGACY_RUN, obstruction: { reason: "user_stopped", since: NOW } }), "done"],
    ["done + terminal obstruction (no_progress)", OFFICIAL.idleDone, withGoal({ ...LEGACY_RUN, obstruction: { reason: "no_progress", since: NOW } }), "done"],
    ["done + terminal obstruction (too_frequent)", OFFICIAL.idleDone, withGoal({ ...LEGACY_RUN, obstruction: { reason: "too_frequent", since: NOW } }), "done"],
    ["done + terminal obstruction (retry_exhausted)", OFFICIAL.idleDone, withGoal({ ...LEGACY_RUN, obstruction: { reason: "retry_exhausted", since: NOW } }), "done"],
    ["attention + delivery_unknown obstruction", OFFICIAL.idleAttention, withGoal({ ...LEGACY_RUN, obstruction: { reason: "delivery_unknown", since: NOW } }), "needs_review"],
    ["done + nonterminal obstruction without retryPlan", OFFICIAL.idleDone, withGoal(GOAL_BASE({ loop: { state: "running" }, obstruction: { reason: "turn_failed", since: NOW } })), "done"],
    ["attention + nonterminal obstruction without retryPlan", OFFICIAL.idleAttention, withGoal(GOAL_BASE({ loop: { state: "running" }, obstruction: { reason: "quota_wait", since: NOW } })), "needs_review"],
    ["attention + invalid retryPlan leaks no active state", OFFICIAL.idleAttention, withGoal({ ...RETRY_GOAL, retryPlan: { ...RETRY_GOAL.retryPlan, failures: 0 } }), "needs_review"],
    ["done + invalid retryPlan fails closed", OFFICIAL.idleDone, withGoal({ ...RETRY_GOAL, retryPlan: { ...RETRY_GOAL.retryPlan, mode: "bogus" } }), "done"],
    ["attention + lastTurn canceled without switch", OFFICIAL.idleAttention, withGoal(GOAL_BASE({ loop: { state: "running" }, lastTurn: { turnId: "t1", outcome: "canceled", at: NOW } })), "needs_review"],
    ["done + lastTurn failed without intent/retryPlan", OFFICIAL.idleDone, withGoal(GOAL_BASE({ loop: { state: "running" }, lastTurn: { turnId: "t1", outcome: "failed", at: NOW } })), "done"],
    ["attention + malformed pending intent (messageId only) releases", OFFICIAL.idleAttention, withGoal(GOAL_BASE({ lastTurn: { turnId: "t1", outcome: "failed", at: NOW }, continuationIntent: { key: "k1", turnId: "t1", at: NOW, messageId: "m1" } })), "needs_review"],
    ["attention + malformed goal string", OFFICIAL.idleAttention, withGoal("garbage"), "needs_review"],
    ["done + malformed goal array", OFFICIAL.idleDone, withGoal([LEGACY_RUN]), "done"],
    ["done + missing goal metadata", OFFICIAL.idleDone, {}, "done"],
  ];
  for (const [name, officialPatch, metadata, expected] of cases) {
    const row = goalBucket("goal-agent", officialPatch, metadata);
    assert.equal(sessionModel.sessionStateBucket(row), expected, name);
    if (expected === "running") assert.equal(sessionModel.sessionStatusLabel(row), "运行中", `${name}: label follows effective bucket`);
  }

  // Time-dependent boundaries: retryPlan grace and continuation confirmation window.
  const retryRow = goalBucket("goal-agent", OFFICIAL.idleDone, withGoal(RETRY_GOAL));
  assert.equal(sessionModel.sessionStateBucket(retryRow), "running");
  const complete = completeAgent("goal-agent", { ...OFFICIAL.idleDone, metadata: withGoal(RETRY_GOAL), updatedAt: iso(RETRY_AT) });
  const row = rowOf(lightAgent("h1", "w1", "goal-agent", { status: "idle", updatedAt: iso(RETRY_AT) }));
  const at = (ms) => sessionModel.decorateSessionStates([row], new Map([[official.agentStateKey("h1", "goal-agent"), complete]]), new Set(["h1"]), ms)[0];
  assert.equal(sessionModel.sessionStateBucket(at(RETRY_AT)), "running", "at retryPlan.at is active waiting");
  assert.equal(sessionModel.sessionStateBucket(at(RETRY_AT + RETRY_GRACE)), "running", "at at+1h grace boundary still active");
  assert.equal(sessionModel.sessionStateBucket(at(RETRY_AT + RETRY_GRACE + 1)), "done", "past the 1h grace, an orphan retryPlan is not running");
  const attentionComplete = completeAgent("goal-agent", { ...OFFICIAL.idleAttention, metadata: withGoal(RETRY_GOAL), updatedAt: iso(RETRY_AT) });
  const attentionRow = rowOf(lightAgent("h1", "w1", "goal-agent", { ...OFFICIAL.idleAttention, updatedAt: iso(RETRY_AT) }));
  const attentionAt = (ms) => sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([attentionRow], new Map([[official.agentStateKey("h1", "goal-agent"), attentionComplete]]), new Set(["h1"]), ms)[0]);
  assert.equal(attentionAt(RETRY_AT + RETRY_GRACE), "running");
  assert.equal(attentionAt(RETRY_AT + RETRY_GRACE + 1), "needs_review", "stale orphan retryPlan releases the unread finished row");

  const intentComplete = completeAgent("goal-agent", { ...OFFICIAL.idleDone, metadata: withGoal(INTENT_GOAL), updatedAt: iso(NOW) });
  const intentAt = (ms) => sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([row], new Map([[official.agentStateKey("h1", "goal-agent"), intentComplete]]), new Set(["h1"]), ms)[0]);
  assert.equal(intentAt(NOW), "running", "sent intent inside 30s confirmation window is resuming");
  const intentSentAt = NOW - 10_000;
  assert.equal(intentAt(intentSentAt + RETRY_CONFIRM - 1), "running", "one millisecond before confirmationWindow still resuming");
  assert.equal(intentAt(intentSentAt + RETRY_CONFIRM), "done", "confirmed intent at confirmationWindow is released");

  // R50 pending choices remains highest priority even over an active goal.
  const pendingMeta = { [GOAL_KEY]: LEGACY_RUN, [KEY]: choicesDoc("goal-agent") };
  const pendingRow = goalBucket("goal-agent", OFFICIAL.idleDone, pendingMeta);
  assert.equal(sessionModel.sessionStateBucket(pendingRow), "needs_confirm", "pending choices stays orange needs_confirm over an active goal");
});

test("R140 R5 goal overlay: light fallback carries only a compact goal activity projection and drives running/priority/gone lifecycle without raw goal text", () => {
  const secretGoalText = "私密目标正文-不应进入会话组标题";
  const goal = { ...LEGACY_RUN, version: 1, agentId: "goal-agent", text: secretGoalText };
  // Light attention row while the complete directory is degraded/absent.
  const light = lightAgent("h1", "w1", "goal-agent", { ...OFFICIAL.idleAttention, updatedAt: iso(NOW), metadata: { [GOAL_KEY]: goal } });
  const group = sessionModel.encodeSessionGroup(light);
  assert.equal(group.title.includes(secretGoalText), false, "light wire never copies raw goal text");
  const row = sessionModel.decodeSessionSnapshot(group.title);
  assert.ok(row);
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([row], null, new Set(), NOW)[0]), "running", "degraded light fallback maps active attention goal to running");
  const pausedLight = lightAgent("h1", "w1", "paused-agent", { ...OFFICIAL.idleAttention, updatedAt: iso(NOW), metadata: { [GOAL_KEY]: { ...goal, paused: true } } });
  const pausedRow = rowOf(pausedLight);
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([pausedRow], null, new Set(), NOW)[0]), "needs_review", "paused light goal stays green needs_review");
  const doneLight = lightAgent("h1", "w1", "done-agent", { ...OFFICIAL.idleDone, updatedAt: iso(NOW), metadata: { [GOAL_KEY]: goal } });
  const doneRow = rowOf(doneLight);
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([doneRow], null, new Set(), NOW)[0]), "running", "degraded light done row with active loop is running");
  // Retry plan absolute timing survives the light projection and is evaluated at decorate time.
  const retryLight = lightAgent("h1", "w1", "goal-agent", { ...OFFICIAL.idleDone, updatedAt: iso(RETRY_AT), metadata: { [GOAL_KEY]: RETRY_GOAL } });
  const retryRow = rowOf(retryLight);
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([retryRow], null, new Set(), RETRY_AT)[0]), "running", "light retryPlan active inside grace");
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([retryRow], null, new Set(), RETRY_AT + RETRY_GRACE)[0]), "running", "light retryPlan at grace boundary");
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([retryRow], null, new Set(), RETRY_AT + RETRY_GRACE + 1)[0]), "done", "light retryPlan past grace is released");
  const intentLight = lightAgent("h1", "w1", "goal-agent", { ...OFFICIAL.idleDone, updatedAt: iso(NOW), metadata: { [GOAL_KEY]: INTENT_GOAL } });
  const intentRow = rowOf(intentLight);
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([intentRow], null, new Set(), NOW + RETRY_CONFIRM - 10_000 - 1)[0]), "running");
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([intentRow], null, new Set(), NOW + RETRY_CONFIRM - 10_000)[0]), "done", "light confirmed intent stale at confirmationWindow");
  // Malformed wire summary fails closed, row remains usable.
  const forged = sessionModel.decodeSessionSnapshot(JSON.stringify({ ...JSON.parse(group.title), goalActivity: { bogus: true } }));
  assert.ok(forged);
  assert.equal(forged.goalActivity, undefined, "malformed goal activity ignored");
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([forged], null, new Set(), NOW)[0]), "needs_review");
  // Priority on light rows too: waiting is never upgraded to running.
  const waitingLight = lightAgent("h1", "w1", "wait-agent", { status: "idle", backgroundWork: { count: 2 }, updatedAt: iso(NOW), metadata: { [GOAL_KEY]: goal } });
  const waitingRow = rowOf(waitingLight);
  assert.equal(sessionModel.sessionStateBucket(sessionModel.decorateSessionStates([waitingRow], null, new Set(), NOW)[0]), "waiting");
});

// ---------------------------------------------------------------------------
// R4 / R7: documentation and environment declarations.
// ---------------------------------------------------------------------------
test("R140 R4 docs: active REQ-05 reflects r6 Modal overlay / SM 28-12-12 geometry and CHANGELOG no longer points at a missing top Unreleased section", () => {
  const requirements = readFileSync(new URL("../REQUIREMENTS.md", import.meta.url), "utf8");
  const req05 = requirements.slice(requirements.indexOf("### REQ-05："), requirements.indexOf("### REQ-06："));
  assert.ok(req05.includes("`active`"), "REQ-05 remains active");
  for (const obsolete of ["MenuRowReservation", "MenuFlowSpacer", "onMeasuredHeight", "menu.bottom≤nextRow.top", "margin≥16", "md32"]) {
    assert.equal(req05.includes(obsolete), false, `active REQ-05 retires obsolete r4 r4-inline requirement: ${obsolete}`);
  }
  for (const current of ["Modal", "r6", "28", "12", "44", "AnchorCompactButton"]) {
    assert.ok(req05.includes(current), `active REQ-05 states current r6 contract token: ${current}`);
  }
  const changelog = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8");
  assert.equal(changelog.includes("派单 207-B 修复见顶部 `## Unreleased`"), false, "stale Unreleased pointer removed from v0.12.6 historical note");
  assert.ok(changelog.includes("派单 207-B"), "207-B history retained");
  const overview = readFileSync(new URL("../OVERVIEW.md", import.meta.url), "utf8");
  assert.equal(/^#{2,3}\s+Unreleased\b/im.test(overview), false, "OVERVIEW carries no Unreleased history section (CHANGELOG is sole history)");
  const reqText = requirements.slice(requirements.indexOf("### REQ-16："));
  for (const label of ["R1", "R2", "R3", "R4", "R5", "R6", "R7"]) assert.ok(reqText.includes(label), `REQ-16 registers ${label}`);
  for (const binding of ["tests/r140-audit-fixes.test.mjs", "tests/browser/ui.test.mjs"]) assert.ok(reqText.includes(binding), `REQ-16 binds ${binding}`);
});

test("R140 R7 engines: package.json declares node >=22.15.0 with a stable version mirrored by lockfile/manifest and runtime deps pinned; dev/release docs state the Node 24 requirement", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const lock = JSON.parse(readFileSync(new URL("../package-lock.json", import.meta.url), "utf8"));
  const manifest = JSON.parse(readFileSync(new URL("../paseo-plugin.json", import.meta.url), "utf8"));
  // R140 R7 guards engines/deps/docs, not a frozen release number. release.mjs bumps package.json before
  // this gate runs on the target tree, so require a valid stable semver mirrored by every version source
  // this repo has (package.json authority, lockfile root entries, paseo-plugin.json description prefix).
  assert.equal(typeof pkg.version, "string", "package.json version must be a string");
  assert.match(pkg.version, STABLE_SEMVER, "package.json version must be a stable X.Y.Z semver");
  assert.equal(lock.version, pkg.version, "package-lock.json version must mirror package.json");
  assert.equal(lock.packages?.[""]?.version, pkg.version, "package-lock.json root package version must mirror package.json");
  assert.ok(manifest.description.startsWith(`v${pkg.version} · `), `paseo-plugin.json description must start with v${pkg.version} · `);
  assert.deepEqual(pkg.engines, { node: ">=22.15.0" }, "engines.node declared");
  assert.deepEqual(
    pkg.dependencies,
    { "@getpaseo/protocol": "0.23.1" },
    "R222: only the runtime state-bucket protocol remains; ws retired with local-daemon-connection",
  );
  assert.equal(pkg.devDependencies?.["@getpaseo/plugin"], "0.23.1", "R222/R238: SDK plugin aligned to the real 0.23.1 host");
  assert.equal(pkg.devDependencies?.["@getpaseo/client"], undefined, "R222: no direct @getpaseo/client dependency remains");
  assert.equal(pkg.devDependencies?.ws, undefined, "R222: ws is not a direct dependency");
  const releasing = readFileSync(new URL("../RELEASING.md", import.meta.url), "utf8");
  assert.ok(releasing.includes("22.15.0"), "RELEASING states minimum Node");
  assert.ok(releasing.includes("Node 24") || releasing.includes("v24"), "RELEASING recommends Node 24");
  const overview = readFileSync(new URL("../OVERVIEW.md", import.meta.url), "utf8");
  assert.ok(overview.includes("22.15.0"), "OVERVIEW dev section states minimum Node");
  assert.ok(overview.includes("engines.node"), "OVERVIEW references engines.node");
});
