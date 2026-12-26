/**
 * Dispatch 160 addendum 4 (supersedes the R160 self-derived rollup):
 * session status is only Paseo's official deriveAgentStateBucket over complete
 * PaseoAgent snapshots fetched via one public agents.list subscription per
 * online host. No plugin status mapping and no parent/child waiting synthesis.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  deriveAgentStateBucket,
  getWorkspaceStateBucketPriority,
} from "@getpaseo/protocol/agent-state-bucket";
import {
  OfficialAgentStateDirectory,
  agentStateKey,
  deriveOfficialAgentBucket,
  deriveReducedSessionBucket,
} from "../client/official-agent-state.ts";
import {
  buildSessionIndex,
  decodeSessionSnapshot,
  decorateSessionStates,
  encodeSessionGroup,
  mergeSessionSummaries,
  sessionStateBucket,
  sessionStatusLabel,
  summarizeSessions,
} from "../client/session-model.ts";

const NOW = Date.parse("2026-12-23T12:00:00.000Z");
const at = (minutesAgo) => new Date(NOW - minutesAgo * 60_000).toISOString();
const refKey = (hostId, id) => JSON.stringify([hostId, id]);
const wsRef = (hostId, id) => ({ kind: "workspace", key: refKey(hostId, id), hostId, id });

/** Faithful complete PaseoAgent-shaped fixture (the fields official derivation reads plus id/timestamps). */
function completeAgent(id, extra = {}) {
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

/** Reference implementation from the public official package, called independently from our wrapper. */
function officialReference(agent) {
  return deriveAgentStateBucket({
    status: agent.status,
    pendingPermissionCount: agent.pendingPermissionCount ?? agent.pendingPermissions?.length ?? 0,
    requiresAttention: agent.requiresAttention === true,
    attentionReason: agent.attentionReason,
    backgroundWork: agent.backgroundWork ?? null,
    waitingOn: agent.waitingOn ?? null,
  });
}

/** Feeds one complete official snapshot through the plugin's public light projection, then decorates it. */
function projectThroughSidebar(agent, hostId = "local-host") {
  const light = {
    ref: { kind: "agent", key: refKey(hostId, agent.id), hostId, id: agent.id },
    hostId,
    workspace: wsRef(hostId, "ws-1"),
    parentAgent: agent.parentAgentId ? { kind: "agent", key: refKey(hostId, agent.parentAgentId), hostId, id: agent.parentAgentId } : null,
    id: agent.id,
    workspaceId: "ws-1",
    provider: "mock",
    status: agent.status,
    // Public reduced PluginAgentSnapshot: only aggregate background count, no waitingOn/pendingPermissions.
    backgroundWork: { count: agent.backgroundWork?.count ?? 0 },
    background: agent.background === true,
    createdAt: agent.createdAt,
    updatedAt: agent.updatedAt,
    lastActivityAt: agent.updatedAt,
    title: agent.title,
    cwd: "/mock",
    model: null,
    currentModeId: null,
    thinkingOptionId: null,
    requiresAttention: agent.requiresAttention === true,
    attentionReason: agent.attentionReason,
    parentAgentId: agent.parentAgentId ?? null,
    labels: {},
    metadata: {},
  };
  const decoded = decodeSessionSnapshot(encodeSessionGroup(light).title);
  assert.ok(decoded);
  const states = new Map([[agentStateKey(hostId, agent.id), agent]]);
  const [decorated] = decorateSessionStates([decoded], states);
  return { light, decoded, decorated, bucket: sessionStateBucket(decorated), label: sessionStatusLabel(decorated) };
}

test("official-state: deriveOfficialAgentBucket stays pure official upstream; every sidebar row maps it through the shared unified six-state machine on the same complete snapshots", () => {
  const cases = [
    ["running", completeAgent("running", { status: "running" }), "running", "运行中"],
    ["running-finished-notice", completeAgent("running-finished-notice", { status: "running", requiresAttention: true, attentionReason: "finished" }), "running", "运行中"],
    // An idle parent with waitingOn>0 is waiting by its own complete data, not because a child runs.
    ["waiting-idle-parent", completeAgent("waiting-idle-parent", { status: "idle", waitingOn: 2, requiresAttention: true, attentionReason: "finished" }), "waiting", "等待中"],
    ["waiting-from-background-running", completeAgent("waiting-from-background-running", { status: "closed", backgroundWork: { count: 4, runningCount: 2, heartbeatCount: 2 } }), "waiting", "等待中"],
    ["zero-running-background-is-not-waiting", completeAgent("zero-running-background", { status: "idle", backgroundWork: { count: 3, runningCount: 0, heartbeatCount: 3 }, requiresAttention: true, attentionReason: "finished" }), "attention", "有新结果"],
    ["explicit-waitingOn-zero-overrides-background", completeAgent("explicit-waitingOn-zero", { status: "idle", waitingOn: 0, backgroundWork: { count: 3, runningCount: 3 }, requiresAttention: false }), "done", "空闲"],
    ["pending-approval-running", completeAgent("pending-approval-running", { status: "running", pendingPermissions: [{ id: "perm-1" }], requiresAttention: true, attentionReason: "permission" }), "needs_input", "待查看"],
    ["pending-approval-idle-two", completeAgent("pending-approval-idle-two", { status: "idle", pendingPermissions: [{ id: "p1" }, { id: "p2" }] }), "needs_input", "待查看"],
    ["permission-reason-no-array", completeAgent("permission-reason-no-array", { status: "idle", attentionReason: "permission" }), "needs_input", "待查看"],
    ["unread-error", completeAgent("unread-error", { status: "error", requiresAttention: true, attentionReason: "error" }), "failed", "出错"],
    ["unread-error-with-attention-timestamp", completeAgent("unread-error-with-attention-timestamp", { status: "error", requiresAttention: true, attentionReason: "error", attentionTimestamp: at(1) }), "failed", "出错"],
    ["read-error-is-idle", completeAgent("read-error-is-idle", { status: "error", requiresAttention: false, attentionReason: "error" }), "done", "空闲"],
    ["finished-unread-result", completeAgent("finished-unread-result", { status: "idle", requiresAttention: true, attentionReason: "finished" }), "attention", "有新结果"],
    ["finished-read-result", completeAgent("finished-read-result", { status: "idle", requiresAttention: false, attentionReason: "finished" }), "done", "空闲"],
    ["initializing-not-separate", completeAgent("initializing-not-separate", { status: "initializing" }), "done", "空闲"],
    ["initializing-with-unread-result", completeAgent("initializing-with-unread-result", { status: "initializing", requiresAttention: true, attentionReason: "finished" }), "attention", "有新结果"],
    ["closed-plain", completeAgent("closed-plain", { status: "closed" }), "done", "空闲"],
    ["idle-plain", completeAgent("idle-plain", { status: "idle" }), "done", "空闲"],
    ["background-helper-waiting", completeAgent("background-helper-waiting", { status: "idle", background: true, waitingOn: 1 }), "waiting", "等待中"],
    ["generic-attention-unknown-reason", completeAgent("generic-attention-unknown-reason", { status: "idle", requiresAttention: true, attentionReason: null }), "attention", "有新结果"],
  ];
  const SIDEBAR_STATE = {
    needs_input: "needs_confirm",
    failed: "error",
    running: "running",
    waiting: "waiting",
    attention: "needs_review",
    done: "done",
  };
  const SIDEBAR_LABEL = {
    needs_confirm: "待确认",
    error: "出错",
    running: "运行中",
    waiting: "等待中",
    needs_review: "待查看",
    done: "已完成",
  };
  for (const [name, agent, expectedBucket, expectedLabel] of cases) {
    const official = officialReference(agent);
    assert.equal(official, expectedBucket, `${name}: official reference expectation`);
    const sidebar = projectThroughSidebar(agent);
    assert.equal(sidebar.bucket, SIDEBAR_STATE[official], `${name}: sidebar unified state maps the official function for the same complete snapshot`);
    assert.equal(sidebar.label, SIDEBAR_LABEL[sidebar.bucket], `${name}: label is the shared unified wording`);
    assert.equal(expectedLabel.length > 0, true);
  }
  // The wrapper itself must be a pure delegation, including a future payload supplying pendingPermissionCount directly.
  for (const [, agent] of cases) {
    assert.equal(deriveOfficialAgentBucket(agent), officialReference(agent));
  }
  assert.equal(deriveOfficialAgentBucket(completeAgent("count-field", { pendingPermissionCount: 2 })), "needs_input");

  // Reduced fields use the same function: running/attention/background count survive, but unknown
  // waitingOn and pending approval cannot be invented until complete data arrives.
  const reducedCases = [
    [completeAgent("reduced-running", { status: "running" }), "running"],
    [completeAgent("reduced-waiting-background", { status: "idle", backgroundWork: { count: 4 } }), "waiting"],
    [completeAgent("reduced-attention", { status: "idle", requiresAttention: true, attentionReason: "finished" }), "attention"],
    [completeAgent("reduced-read-error", { status: "error", requiresAttention: false, attentionReason: "error" }), "done"],
    [completeAgent("reduced-init", { status: "initializing" }), "done"],
  ];
  for (const [agent, expected] of reducedCases) {
    const reduced = { status: agent.status, requiresAttention: agent.requiresAttention, attentionReason: agent.attentionReason, backgroundWork: { count: agent.backgroundWork.count } };
    assert.equal(deriveReducedSessionBucket(reduced), expected, agent.id);
    const light = projectThroughSidebar(agent);
    const [withoutComplete] = decorateSessionStates([light.decoded], undefined);
    assert.equal(sessionStateBucket(withoutComplete), SIDEBAR_STATE[expected], `${agent.id}: before complete data arrives the reduced official bucket maps through the same shared transition`);
  }
});

test("official-state: workspace summaries are the shared priority aggregate of their sessions' unified states derived from complete buckets", () => {
  const hostId = "local-host";
  const workspaces = {
    "ws-mixed": [
      completeAgent("m-attention", { requiresAttention: true, attentionReason: "finished" }),
      completeAgent("m-done", { status: "closed" }),
      completeAgent("m-failed", { status: "error", requiresAttention: true, attentionReason: "error" }),
      completeAgent("m-needs", { status: "running", pendingPermissions: [{ id: "p" }] }),
      completeAgent("m-running", { status: "running" }),
      completeAgent("m-waiting", { status: "idle", waitingOn: 1 }),
    ],
    "ws-running": [
      completeAgent("r1", { status: "running" }),
      completeAgent("r2", { status: "running", waitingOn: 2 }),
      completeAgent("r3", { requiresAttention: true, attentionReason: "finished" }),
      completeAgent("r4"),
    ],
    "ws-attention-only": [
      completeAgent("a1", { requiresAttention: true, attentionReason: "finished" }),
      completeAgent("a2"),
    ],
    "ws-empty": [],
  };
  const rows = [];
  const states = new Map();
  for (const [workspaceId, agents] of Object.entries(workspaces)) {
    for (const agent of agents) {
      const projected = projectThroughSidebar(agent, hostId);
      rows.push({ ...projected.decoded, workspace: wsRef(hostId, workspaceId), workspaceId });
      states.set(agentStateKey(hostId, agent.id), agent);
    }
  }
  // Same batch through buildSessionIndex: decoration/summary/grouping only sees official buckets.
  const index = buildSessionIndex(rows, { showBackgroundSessions: false, searchTerms: [], fullAgentStates: states });
  const expected = {
    "ws-mixed": { total: 6, running: 1, active: 5, leadKind: "needs_confirm", state: "needs_confirm", idle: 1 },
    "ws-running": { total: 4, running: 2, active: 3, leadKind: "running", state: "running", idle: 1 },
    "ws-attention-only": { total: 2, running: 0, active: 1, leadKind: "needs_review", state: "needs_review", idle: 1 },
    "ws-empty": { total: 0, running: 0, active: 0, leadKind: null, state: "done", idle: 0 },
  };
  const UNIFIED = { needs_input: "needs_confirm", failed: "error", running: "running", waiting: "waiting", attention: "needs_review", done: "done" };
  const ACTIVE = new Set(["needs_confirm", "error", "running", "waiting", "needs_review"]);
  for (const [workspaceId, agents] of Object.entries(workspaces)) {
    const view = index.views.get(refKey(hostId, workspaceId));
    const summary = view ? view.summaryAll : { total: 0, running: 0, active: 0, leadKind: null, state: "done", idle: 0 };
    assert.deepEqual(summary, expected[workspaceId], workspaceId);
    if (agents.length === 0) {
      assert.equal(view, undefined, "a workspace with no visible sessions contributes no invented summary");
      continue;
    }
    // Independently reduce this workspace's official buckets, map each through the
    // c-27 unified priority, then aggregate.
    const buckets = agents.map((agent) => deriveAgentStateBucket({
      status: agent.status,
      pendingPermissionCount: agent.pendingPermissions.length,
      requiresAttention: agent.requiresAttention,
      attentionReason: agent.attentionReason,
      backgroundWork: agent.backgroundWork,
      waitingOn: agent.waitingOn,
    }));
    const unifiedBuckets = buckets.map((bucket) => UNIFIED[bucket]);
    const hostWorkspaceBucket = [...unifiedBuckets].sort((left, right) => {
      const priority = { needs_confirm: 6, error: 5, running: 4, waiting: 3, needs_review: 2, done: 1 };
      return priority[right] - priority[left];
    })[0];
    const active = unifiedBuckets.filter((bucket) => ACTIVE.has(bucket)).length;
    assert.equal(summary.total, agents.length);
    assert.equal(summary.active, active);
    assert.equal(summary.running, buckets.filter((bucket) => bucket === "running").length);
    assert.equal(summary.idle, buckets.filter((bucket) => bucket === "done").length);
    if (ACTIVE.has(hostWorkspaceBucket)) {
      assert.equal(summary.leadKind, hostWorkspaceBucket, `${workspaceId}: unified priority aggregation equals workspace state`);
      assert.equal(summary.state, hostWorkspaceBucket);
    }
    else {
      assert.equal(summary.leadKind, null, `${workspaceId}: all-done workspace has no active numerator lead`);
      assert.equal(summary.state, "done");
      assert.equal(active, 0);
    }
  }
  // Group-level sum of all workspace summaries equals summarizing the whole official batch.
  const group = mergeSessionSummaries(Object.values(expected));
  assert.deepEqual(group, summarizeSessions(rows.map((row) => decorateSessionStates([row], states)[0])));
  assert.deepEqual(group, { total: 12, running: 3, active: 9, leadKind: "needs_confirm", state: "needs_confirm", idle: 3 });
});

function createFakeHost(serverId, initialAgents, options = {}) {
  let current = initialAgents.map((agent) => ({ ...agent }));
  let rejectNext = options.rejectSubscribe === true;
  const calls = [];
  const subscriptions = [];
  let activeObserver = null;
  const host = {
    serverId,
    calls,
    subscriptions,
    released: 0,
    get active() { return activeObserver !== null; },
    pushRaw(message) { if (activeObserver) activeObserver.update(message); },
    pushUpsert(agent) { activeObserver?.update({ type: "agent_update", payload: { kind: "upsert", agent, subscriptionId: "sub" } }); },
    pushRemove(agentId) { activeObserver?.update({ type: "agent_update", payload: { kind: "remove", agentId, subscriptionId: "sub" } }); },
    failActive(error = new Error("transport disconnected")) { activeObserver?.error?.(error); },
    setRejectSubscribe(value) { rejectNext = value; },
    api: {
      agents: {
        list: async (listOptions = {}) => {
          calls.push(JSON.parse(JSON.stringify(listOptions)));
          if (listOptions.subscribe && rejectNext) { rejectNext = false; throw new Error("host disconnected"); }
          const includeBg = Boolean(listOptions.includeBackground || listOptions.filter?.includeBackground);
          const includeArchived = listOptions.filter?.includeArchived === true;
          const all = current.filter((agent) => (includeBg || !agent.background) && (includeArchived || !agent.archivedAt));
          const limit = listOptions.page?.limit ?? 200;
          const offset = Number(listOptions.page?.cursor ?? 0);
          const slice = all.slice(offset, offset + limit);
          const nextOffset = offset + slice.length;
          const pageInfo = { hasMore: nextOffset < all.length, nextCursor: nextOffset < all.length ? String(nextOffset) : null, prevCursor: offset > 0 ? String(offset) : null, totalCount: all.length };
          const entries = slice.map((agent) => ({ agent, project: null }));
          if (!listOptions.subscribe) return { requestId: "plain", entries, pageInfo };
          const subscriptionId = `sub-${host.subscriptions.length + 1}`;
          const snapshot = { requestId: "subscribed", subscriptionId, entries, pageInfo };
          const subscription = {
            subscriptionId,
            subscribe(observer) {
              if (activeObserver !== null || observer === null) throw new Error("fake supports one observer per subscription");
              activeObserver = observer;
              observer.snapshot(snapshot);
              return () => { if (activeObserver === observer) activeObserver = null; };
            },
            release: async () => {
              if (host.releasedSubscription === subscription) return;
              host.releasedSubscription = subscription;
              host.released += 1;
              activeObserver = null;
            },
          };
          subscriptions.push(subscription);
          return { ...snapshot, subscription };
        },
      },
    },
  };
  return host;
}

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
};

function createRetryClock() {
  let nextId = 0;
  const pending = new Map();
  return {
    scheduler: {
      setTimeout(callback, delayMs) {
        nextId += 1;
        pending.set(nextId, { callback, delayMs });
        return nextId;
      },
      clearTimeout(handle) { pending.delete(handle); },
    },
    pendingDelays() { return [...pending.values()].map((task) => task.delayMs); },
    async runNext() {
      const next = pending.entries().next().value;
      if (!next) throw new Error("no pending retry timer");
      const [id, task] = next;
      pending.delete(id);
      await task.callback();
      await flush();
      return task.delayMs;
    },
  };
}

test("official-state: directory subscribes once per online host, paginates every page incl. background, and applies only incremental updates", async () => {
  const localAgents = [
    completeAgent("local-1", { status: "running", updatedAt: at(10) }),
    completeAgent("local-bg", { status: "idle", background: true, waitingOn: 1, updatedAt: at(9) }),
    completeAgent("local-waiting", { status: "idle", waitingOn: 3, updatedAt: at(8) }),
    completeAgent("local-finished", { status: "idle", requiresAttention: true, attentionReason: "finished", updatedAt: at(7) }),
    completeAgent("local-archived", { status: "running", archivedAt: at(1) }),
  ];
  const remoteAgents = [
    completeAgent("remote-1", { status: "error", requiresAttention: true, attentionReason: "error", updatedAt: at(6) }),
    completeAgent("remote-pending", { status: "idle", pendingPermissions: [{ id: "r-perm" }], updatedAt: at(5) }),
    completeAgent("remote-bg", { status: "running", background: true, updatedAt: at(4) }),
  ];
  const local = createFakeHost("local-host", localAgents);
  const remote = createFakeHost("remote-host", remoteAgents);
  const byHost = new Map([[local.serverId, local], [remote.serverId, remote]]);
  const directory = new OfficialAgentStateDirectory({ getClient: (serverId) => byHost.get(serverId).api, pageLimit: 2 });
  let notifications = 0;
  directory.subscribe(() => { notifications += 1; });

  directory.setOnlineHosts(["local-host", "remote-host"]);
  await flush();
  assert.equal(directory.hasSubscription("local-host"), true);
  assert.equal(directory.hasSubscription("remote-host"), true);
  assert.equal(local.subscriptions.length, 1);
  assert.equal(remote.subscriptions.length, 1);
  // Local 4 non-archived incl background with pageLimit2 → subscribed page1 + one plain cursor page.
  assert.equal(local.calls.length, 2);
  assert.equal(remote.calls.length, 2);
  for (const [host, callCount] of [[local, 2], [remote, 2]]) {
    assert.equal(host.calls.filter((call) => call.subscribe !== undefined).length, 1, "exactly one public subscription per host");
    for (const call of host.calls) {
      assert.equal(call.includeBackground, true);
      assert.deepEqual(call.filter, { includeArchived: false, includeBackground: true });
      assert.equal(call.page.limit, 2);
    }
    assert.equal(host.calls.length, callCount);
    assert.deepEqual(host.calls.slice(1).map((call) => call.page.cursor), ["2"]);
  }
  assert.equal(directory.states.size, 7, "4 local (archived excluded) + 3 remote incl background helper");
  assert.equal(directory.states.has(agentStateKey("local-host", "local-archived")), false);
  assert.equal(deriveOfficialAgentBucket(directory.states.get(agentStateKey("local-host", "local-bg"))), "waiting", "background helper on a later page is stored");
  assert.equal(deriveOfficialAgentBucket(directory.states.get(agentStateKey("remote-host", "remote-pending"))), "needs_input", "other host complete pendingPermissions is stored");
  assert.equal(deriveOfficialAgentBucket(directory.states.get(agentStateKey("remote-host", "remote-1"))), "failed");
  assert.ok(notifications >= 2);
  assert.equal(typeof directory.refresh, "undefined", "directory exposes no per-agent refresh/polling path");
  assert.equal(typeof local.api.agents.ref, "undefined", "only the public list/subscription surface is used in this contract");

  // Live upsert replaces with complete data, including transitions reduced fields cannot predict.
  const callsBeforeUpdates = local.calls.length + remote.calls.length;
  const finish = { ...localAgents[0], status: "idle", updatedAt: at(3), waitingOn: 1 };
  local.pushRaw({ type: "agent_update", payload: { kind: "upsert", agent: finish, subscriptionId: "sub-1" } });
  assert.equal(deriveOfficialAgentBucket(directory.states.get(agentStateKey("local-host", "local-1"))), "waiting");
  const runningAgain = { ...finish, status: "running", waitingOn: 0, updatedAt: at(2) };
  remote.pushUpsert({ ...remoteAgents[0], ...runningAgain, id: "remote-1" });
  assert.equal(deriveOfficialAgentBucket(directory.states.get(agentStateKey("remote-host", "remote-1"))), "running");
  // A stale out-of-order snapshot never overwrites newer complete data.
  local.pushUpsert({ ...finish, status: "running", updatedAt: at(9) });
  assert.equal(directory.states.get(agentStateKey("local-host", "local-1")).status, "idle");
  // Removal emits only agentId; state keyed by host is deleted without touching same bare id on the other host.
  remote.pushRemove("remote-1");
  assert.equal(directory.states.has(agentStateKey("remote-host", "remote-1")), false);
  assert.equal(directory.states.has(agentStateKey("local-host", "local-1")), true);
  assert.equal(local.calls.length + remote.calls.length, callsBeforeUpdates, "incremental updates never refetch list/pages or refresh individual agents");

  // No timers/polling: after all microtasks/macrotasks settle no extra API call appears.
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(local.calls.length + remote.calls.length, callsBeforeUpdates);
  directory.dispose();
  assert.equal(directory.hasSubscription("local-host"), false);
  assert.equal(directory.hasSubscription("remote-host"), false);
  assert.equal(local.released, 1);
  assert.equal(remote.released, 1);
  assert.equal(directory.states.size, 0);
});

test("official-state: offline releases only that host and keeps last known state; reconnect rebuilds; unmount releases all; failures retry on scheduled backoff only", async () => {
  const perAgent = [completeAgent("waiting-idle", { status: "idle", waitingOn: 2, updatedAt: at(8) }), completeAgent("running", { status: "running", updatedAt: at(7) })];
  const local = createFakeHost("local-host", perAgent);
  const remote = createFakeHost("remote-host", [completeAgent("remote-agent", { status: "running", updatedAt: at(6) })]);
  const byHost = new Map([[local.serverId, local], [remote.serverId, remote]]);
  const clock = createRetryClock();
  const directory = new OfficialAgentStateDirectory({ getClient: (serverId) => byHost.get(serverId).api, pageLimit: 20, scheduler: clock.scheduler });
  directory.setOnlineHosts(["local-host", "remote-host"]);
  await flush();
  const remoteKey = agentStateKey("remote-host", "remote-agent");
  assert.equal(deriveOfficialAgentBucket(directory.states.get(remoteKey)), "running");
  assert.equal(remote.subscriptions.length, 1);

  // Remote host goes offline: release its subscription, keep cached complete snapshot as last known.
  directory.setOnlineHosts(["local-host"]);
  assert.equal(directory.hasSubscription("remote-host"), false);
  assert.equal(directory.hasSubscription("local-host"), true);
  assert.equal(remote.released, 1);
  assert.equal(local.released, 0);
  assert.equal(deriveOfficialAgentBucket(directory.states.get(remoteKey)), "running", "offline cached row keeps last known official bucket");
  remote.pushUpsert({ id: "remote-agent", status: "idle", updatedAt: at(1) });
  assert.equal(directory.states.get(remoteKey).status, "running", "released subscription no longer updates the directory");

  // Reconnect remote: brand-new subscription + pagination from page one; fresh full snapshot replaces old state.
  // Replace fake current snapshot through its next subscribed result by using a fresh host API delegate.
  const reconnectedAgents = [completeAgent("remote-agent", { status: "idle", waitingOn: 4, updatedAt: at(1) }), completeAgent("remote-new", { status: "idle", pendingPermissions: [{ id: "n" }], updatedAt: at(1) })];
  const reconnectHost = createFakeHost("remote-host", reconnectedAgents);
  byHost.set("remote-host", reconnectHost);
  directory.setOnlineHosts(["local-host", "remote-host"]);
  await flush();
  assert.equal(reconnectHost.subscriptions.length, 1);
  assert.equal(reconnectHost.calls.filter((call) => call.subscribe !== undefined).length, 1);
  assert.equal(directory.hasSubscription("remote-host"), true);
  assert.equal(deriveOfficialAgentBucket(directory.states.get(remoteKey)), "waiting");
  assert.equal(deriveOfficialAgentBucket(directory.states.get(agentStateKey("remote-host", "remote-new"))), "needs_input");
  reconnectHost.pushUpsert(completeAgent("remote-new", { status: "running", updatedAt: at(0) }));
  assert.equal(deriveOfficialAgentBucket(directory.states.get(agentStateKey("remote-host", "remote-new"))), "running", "new subscription delivers live updates");

  // A broken subscription on an online host releases itself once, never hot-spins; the directory owns one scheduled retry.
  const failing = createFakeHost("flaky-host", [completeAgent("f1", { status: "running" })]);
  byHost.set("flaky-host", failing);
  directory.setOnlineHosts(["local-host", "remote-host", "flaky-host"]);
  await flush();
  const flakyCalls = failing.calls.length;
  failing.failActive();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(failing.calls.length, flakyCalls, "no immediate tight-loop retry after subscription error");
  assert.equal(failing.released, 1);
  assert.equal(directory.hasSubscription("flaky-host"), false);
  assert.deepEqual(clock.pendingDelays(), [1000], "exactly one backoff timer is pending, even while the desired online set is unchanged");
  // Reapplying the same online list is idempotent and does not duplicate the scheduled rebuild.
  directory.setOnlineHosts(["local-host", "remote-host", "flaky-host"]);
  await flush();
  assert.equal(failing.calls.length, flakyCalls);
  assert.deepEqual(clock.pendingDelays(), [1000]);
  // The scheduled retry rebuilds even though the caller never announced a host status transition.
  await clock.runNext();
  assert.equal(failing.subscriptions.length, 2);
  assert.equal(directory.hasSubscription("flaky-host"), true);
  assert.equal(directory.isHostLive("flaky-host"), true);

  // Component unmount: every remaining subscription released, state instance dropped, late events ignored.
  directory.dispose();
  assert.equal(reconnectHost.released, 1);
  assert.equal(failing.released, 2);
  assert.equal(local.released, 1);
  reconnectHost.pushUpsert(completeAgent("remote-new", { status: "error", updatedAt: at(0) }));
  assert.equal(directory.states.size, 0);
  assert.equal(directory.hasSubscription("remote-host"), false);

  // Initial subscribe rejection is cleaned up and retried automatically on the backoff ladder.
  const rejecting = createFakeHost("reject-host", [completeAgent("x")], { rejectSubscribe: true });
  byHost.set("reject-host", rejecting);
  const secondClock = createRetryClock();
  const second = new OfficialAgentStateDirectory({ getClient: (serverId) => byHost.get(serverId).api, scheduler: secondClock.scheduler });
  second.setOnlineHosts(["reject-host"]);
  await flush();
  assert.equal(rejecting.calls.length, 1);
  assert.equal(rejecting.subscriptions.length, 0);
  assert.equal(second.hasSubscription("reject-host"), false);
  assert.deepEqual(secondClock.pendingDelays(), [1000], "first list failure while desired online is retryable");
  await secondClock.runNext();
  assert.equal(rejecting.calls.length, 2);
  assert.equal(rejecting.subscriptions.length, 1);
  assert.equal(second.hasSubscription("reject-host"), true);
  second.dispose();
  assert.equal(rejecting.released, 1);
});

test("official-state: complete arrival replaces the reduced provisional result without flashing idle when last known state exists", async () => {
  // First ever render: only reduced fields → official provisional running.
  const runningLight = { status: "running", requiresAttention: false, attentionReason: null, backgroundWork: { count: 0 } };
  assert.equal(deriveReducedSessionBucket(runningLight), "running");

  const initial = completeAgent("session-x", { status: "running", updatedAt: at(10) });
  const host = createFakeHost("local-host", [initial]);
  const directory = new OfficialAgentStateDirectory({ getClient: () => host.api });
  // Decode the light row once; decorate is what React renders on each store tick.
  const row0 = projectThroughSidebar({ ...initial, status: "idle" }).decoded;
  assert.equal(sessionStateBucket(row0), "done", "reduced fallback honestly shows official provisional done before any full data");
  directory.setOnlineHosts(["local-host"]);
  await flush();
  let bucket = sessionStateBucket(decorateSessionStates([row0], directory.states)[0]);
  assert.equal(bucket, "running", "complete snapshot replaces provisional data using the same official function");

  // Light projection goes idle first (t=6) while complete subscription still carries t=10 running.
  // The light row is newer than our last known full snapshot: keep the last known bucket, never flash idle.
  const newerIdleLight = { ...initial, status: "idle", updatedAt: at(6), requiresAttention: false };
  const lightRow = projectThroughSidebar(newerIdleLight).decoded;
  assert.equal(sessionStateBucket(lightRow), "done", "reduced official alone would call the new light state done");
  bucket = sessionStateBucket(decorateSessionStates([lightRow], directory.states)[0]);
  assert.equal(bucket, "running", "while full state for the newer light snapshot is unknown, last known running is retained");
  // Complete update for the same transition arrives: official waitingOn>0 → waiting, never published done.
  const completeWaiting = { ...initial, status: "idle", updatedAt: at(6), waitingOn: 1, requiresAttention: false };
  host.pushUpsert(completeWaiting);
  let decorated = decorateSessionStates([lightRow], directory.states)[0];
  assert.equal(sessionStateBucket(decorated), "waiting");
  assert.equal(sessionStatusLabel(decorated), "等待中");
  // A later light-only tick (t=5) still uses the last known complete waiting; no downgrade to reduced idle.
  const laterLight = projectThroughSidebar({ ...completeWaiting, updatedAt: at(5) }).decoded;
  assert.equal(sessionStateBucket(decorateSessionStates([laterLight], directory.states)[0]), "waiting");

  // Host offline after waiting: released subscription, state kept, cached row still waiting rather than flashing done.
  directory.setOnlineHosts([]);
  assert.equal(host.released, 1);
  assert.equal(sessionStateBucket(decorateSessionStates([laterLight], directory.states)[0]), "waiting");
  // Reconnect with complete running state → running again.
  const reconnected = createFakeHost("local-host", [{ ...initial, status: "running", waitingOn: 0, updatedAt: at(1) }]);
  directory.dispose();
  const dir = new OfficialAgentStateDirectory({ getClient: () => reconnected.api });
  dir.setOnlineHosts(["local-host"]);
  await flush();
  assert.equal(sessionStateBucket(decorateSessionStates([laterLight], dir.states)[0]), "running");
  dir.dispose();
  assert.equal(reconnected.released, 1);
});

test("official-state: no self-written status mapping or parent rollup symbols remain exported", async () => {
  const model = await import("../client/session-model.ts");
  assert.equal(model.sessionStatusKind, undefined);
  assert.equal(model.rollupSessionStatuses, undefined);
  const tree = await import("../client/tree-model.ts");
  assert.equal(tree.resolveWorkspaceEffectiveIndicator, undefined);
  assert.equal(tree.WORKSPACE_GROUP_PREFIXES.activePinned, undefined);
  const source = await import("node:fs").then((fs) => fs.readFileSync(new URL("../client/session-model.ts", import.meta.url), "utf8"));
  assert.match(source, /deriveAgentStateBucket/);
  assert.ok(!source.includes("rollupSessionStatuses("), "no parent/child rollup implementation");
});
