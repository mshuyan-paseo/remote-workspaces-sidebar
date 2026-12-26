/**
 * R153 — preference contract for the hidden-by-default search bar, the R151
 * scheduler view/control model in client/host-resource-monitor.ts and the new
 * compact card formatters.
 *
 * The R151 schemas are mirrored from cross-host-orchestrator
 * shared/scheduler.ts @ d413f0e (v0.11.0 R151 branch): strict objects, enum
 * bounds, integer/range checks, nullable fields and trimming semantics.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as res from "../client/host-resource-monitor.ts";
import {
  applyPreferenceChange,
  defaultHostTreePreferences,
  hostTreePreferencesSchema,
} from "../shared/preferences.ts";

const NOW = Date.parse("2026-12-26T12:00:00.000Z");

function snapshot(serverId, over = {}) {
  return {
    serverId,
    hostname: `${serverId}-host`,
    platform: "win32",
    cpuCores: 16,
    cpuUsageRatio: 0.44,
    cpuUsedCores: 7,
    cpuPercent: 44,
    cpuReady: true,
    totalMemMB: 32 * 1024,
    availMemMB: 14 * 1024,
    usedMemMB: 17.5 * 1024,
    memUsageRatio: 0.55,
    memPercent: 55,
    containerCapped: false,
    capacityState: "open",
    sampledAt: NOW,
    ...over,
  };
}

function schedulerHost(serverId, over = {}) {
  return {
    serverId,
    label: serverId,
    isLocal: false,
    isController: false,
    online: true,
    cpuReady: true,
    cpuPercent: 38,
    cpuAvg60s: 0.22,
    cpuCores: 8,
    cpuUsedCores: 3.1,
    memPercent: 59,
    memUsedGB: 37.4,
    memTotalGB: 63.7,
    availMemMB: 26_900,
    runningCount: 0,
    dshRunningCount: 0,
    stale: false,
    error: null,
    statusText: "可承接 · 空闲",
    statusTone: "ok",
    ...over,
  };
}

function doorbell(over = {}) {
  return {
    waitKey: "wk-1",
    controllerAgentId: "agent-1",
    controllerTitle: "R138 调度",
    label: "等待空位：R138 家-pc 零 DSH 升级",
    filterSummary: "仅家-PC · 需 0 个 DSH 在跑",
    armedAt: NOW - 1000,
    ...over,
  };
}

function orchestratorView(over = {}) {
  return {
    version: 1,
    role: "controller",
    generatedAt: "2026-12-26T12:00:00.000Z",
    doorbellPaused: false,
    summaryLine: "1 项任务正等主机空位 · 共 4 个会话在跑（其余受前置/同仓约束，见需求胶囊）",
    hosts: [
      schedulerHost("h1", { label: "公司-pc", isLocal: true, statusText: "可承接 · 空闲", statusTone: "ok" }),
      schedulerHost("h2", { label: "家-PC", memPercent: 76, statusText: "达内存安全线 · 2 在跑", statusTone: "busy" }),
      schedulerHost("h3", { label: "公司-笔记本", runningCount: 2, statusText: "可承接 · 2 在跑", statusTone: "ok" }),
      schedulerHost("h4", { label: "公司-pc-cage", isController: true, runningCount: null, dshRunningCount: null, statusText: "主控机 · 容器限额", statusTone: "controller" }),
    ],
    doorbells: [doorbell()],
    ...over,
  };
}

const flush = async (rounds = 12) => {
  for (let i = 0; i < rounds; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

function createScheduler() {
  let nextId = 0;
  const timeouts = new Map();
  const intervals = new Map();
  return {
    scheduler: {
      setTimeout(callback, ms) { nextId += 1; timeouts.set(nextId, { callback, ms }); return nextId; },
      clearTimeout(handle) { timeouts.delete(handle); },
      setInterval(callback, ms) { nextId += 1; intervals.set(nextId, { callback, ms }); return nextId; },
      clearInterval(handle) { intervals.delete(handle); },
    },
    timeoutDelays() { return [...timeouts.values()].map((t) => t.ms); },
    intervalDelays() { return [...intervals.values()].map((t) => t.ms); },
    pendingTimeouts() { return timeouts.size; },
    pendingIntervals() { return intervals.size; },
    fireTimeouts() {
      const tasks = [...timeouts.values()];
      timeouts.clear();
      for (const task of tasks) task.callback();
    },
    fireIntervals() { for (const task of [...intervals.values()]) task.callback(); },
  };
}

function createRoot(entries) {
  const root = {};
  const pool = new Map();
  for (const [serverId, spec] of Object.entries(entries)) {
    pool.set(Symbol(serverId), {
      serverId,
      invoke: spec.invoke,
      ...(spec.invokeView ? { invokeView: spec.invokeView } : {}),
      ...(spec.invokeControl ? { invokeControl: spec.invokeControl } : {}),
    });
  }
  root[res.HOST_RESOURCES_POOL_KEY] = pool;
  return root;
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

// ---------------------------------------------------------------------------
// 3. Hidden-by-default search preference
// ---------------------------------------------------------------------------
test("R153 preference: showSearchBar defaults to false, toggles through applyPreferenceChange and survives schema parsing", () => {
  const defaults = defaultHostTreePreferences();
  assert.equal(defaults.showSearchBar, false, "search bar is hidden by default");
  assert.equal(hostTreePreferencesSchema.parse({}).showSearchBar, false);
  assert.equal(hostTreePreferencesSchema.parse({ showSearchBar: true }).showSearchBar, true);
  const enabled = applyPreferenceChange(defaults, { type: "showSearchBar", value: true });
  assert.equal(enabled.showSearchBar, true);
  assert.equal(defaults.showSearchBar, false, "reducer never mutates the previous document");
  assert.equal(applyPreferenceChange(enabled, { type: "showSearchBar", value: true }), enabled, "same value keeps identity");
  const disabled = applyPreferenceChange(enabled, { type: "showSearchBar", value: false });
  assert.equal(disabled.showSearchBar, false);
  assert.notEqual(disabled, enabled);
  // Other display preferences are untouched.
  for (const key of ["viewMode", "sort", "direction", "runningFirst", "showBackgroundWorkspaces", "showBackgroundSessions", "textSize"]) {
    assert.equal(enabled[key], defaults[key], `${key} unchanged`);
  }
});

// ---------------------------------------------------------------------------
// 4. R151 strict schema + controller discovery + control RPC
// ---------------------------------------------------------------------------
test("R153 R151 contract: exact RPC names and strict orchestrator-view parsing (all tones/nullable metrics, trimming, frozen copies, fail-closed malformed inputs)", () => {
  assert.equal(res.ORCHESTRATOR_VIEW_RPC_NAME, "cross-host-orchestrator.get-orchestrator-view");
  assert.equal(res.SCHEDULER_CONTROL_RPC_NAME, "cross-host-orchestrator.set-scheduler-control");
  assert.equal(typeof res.parseOrchestratorView, "function");
  const valid = orchestratorView();
  const parsed = res.parseOrchestratorView(valid);
  assert.deepEqual(JSON.parse(JSON.stringify(parsed)), valid);
  assert.notEqual(parsed, valid);
  assert.ok(Object.isFrozen(parsed) && Object.isFrozen(parsed.hosts) && Object.isFrozen(parsed.hosts[0]) && Object.isFrozen(parsed.doorbells[0]));
  assert.equal(parsed.hosts[0].cpuPercent, 38);
  for (const statusTone of ["ok", "cool", "busy", "warn", "offline", "controller"]) {
    assert.equal(res.parseOrchestratorView(orchestratorView({ hosts: [schedulerHost("h1", { statusTone })] })).hosts[0].statusTone, statusTone);
  }
  assert.equal(res.parseOrchestratorView(orchestratorView({ role: "worker" })).role, "worker");
  const nulls = schedulerHost("h1", {
    cpuReady: false, cpuPercent: null, cpuAvg60s: null, cpuCores: null, cpuUsedCores: null,
    memPercent: null, memUsedGB: null, memTotalGB: null, availMemMB: null,
    runningCount: null, dshRunningCount: null, stale: true, error: "采样失败",
  });
  assert.equal(res.parseOrchestratorView(orchestratorView({ hosts: [nulls], doorbells: [] })).hosts[0].cpuPercent, null);
  const trimmed = res.parseOrchestratorView(orchestratorView({
    hosts: [schedulerHost(" h1 ", { label: " 公司-pc ", statusText: " 可承接 · 空闲 " })],
    doorbells: [doorbell({ waitKey: " wk-1 ", controllerAgentId: " agent-1 " })],
  }));
  assert.equal(trimmed.hosts[0].serverId, "h1");
  assert.equal(trimmed.hosts[0].label, "公司-pc");
  assert.equal(trimmed.hosts[0].statusText, "可承接 · 空闲");
  assert.equal(trimmed.doorbells[0].waitKey, "wk-1");
  assert.equal(trimmed.doorbells[0].controllerAgentId, "agent-1");
  // filterSummary has no trim transform in the R151 schema: whitespace is preserved verbatim.
  assert.equal(res.parseOrchestratorView(orchestratorView({ doorbells: [doorbell({ filterSummary: " 仅家-PC " })] })).doorbells[0].filterSummary, " 仅家-PC ");

  const rejects = [
    ["null", null], ["array", []], ["string", "view"],
    ["unknown top key", { ...valid, extra: true }],
    ["missing doorbells", (() => { const v = { ...valid }; delete v.doorbells; return v; })()],
    ["version 2", { ...valid, version: 2 }], ["version string", { ...valid, version: "1" }],
    ["role admin", { ...valid, role: "admin" }],
    ["empty generatedAt", { ...valid, generatedAt: "" }],
    ["doorbellPaused string", { ...valid, doorbellPaused: "false" }],
    ["empty summaryLine", { ...valid, summaryLine: "" }],
    ["hosts not array", { ...valid, hosts: "none" }],
    ["doorbells not array", { ...valid, doorbells: {} }],
  ];
  for (const badHost of [
    { ...schedulerHost("h1"), extra: 1 },
    (() => { const h = schedulerHost("h1"); delete h.error; return h; })(),
    schedulerHost("h1", { serverId: "   " }),
    schedulerHost("h1", { serverId: "x".repeat(201) }),
    schedulerHost("h1", { label: " " }),
    schedulerHost("h1", { label: "x".repeat(121) }),
    schedulerHost("h1", { statusText: "   " }),
    schedulerHost("h1", { statusText: "x".repeat(121) }),
    schedulerHost("h1", { statusTone: "neutral" }),
    schedulerHost("h1", { isLocal: "yes" }),
    schedulerHost("h1", { online: 1 }),
    schedulerHost("h1", { cpuReady: null }),
    schedulerHost("h1", { cpuPercent: 101 }),
    schedulerHost("h1", { cpuPercent: 38.5 }),
    schedulerHost("h1", { cpuPercent: -1 }),
    schedulerHost("h1", { cpuPercent: "38" }),
    schedulerHost("h1", { cpuAvg60s: 1.01 }),
    schedulerHost("h1", { cpuAvg60s: Number.NaN }),
    schedulerHost("h1", { cpuCores: -0.1 }),
    schedulerHost("h1", { cpuUsedCores: Number.POSITIVE_INFINITY }),
    schedulerHost("h1", { memPercent: 101 }),
    schedulerHost("h1", { memPercent: 59.5 }),
    schedulerHost("h1", { memUsedGB: -1 }),
    schedulerHost("h1", { memTotalGB: "63.7" }),
    schedulerHost("h1", { availMemMB: Number.NaN }),
    schedulerHost("h1", { runningCount: 1.5 }),
    schedulerHost("h1", { runningCount: -1 }),
    schedulerHost("h1", { runningCount: Number.MAX_SAFE_INTEGER + 1 }),
    schedulerHost("h1", { dshRunningCount: "0" }),
    schedulerHost("h1", { dshRunningCount: 1e20 }),
    schedulerHost("h1", { stale: 0 }),
    schedulerHost("h1", { error: 42 }),
  ]) {
    rejects.push(["bad host", orchestratorView({ hosts: [badHost] })]);
  }
  for (const badDoorbell of [
    { ...doorbell(), extra: 1 },
    (() => { const d = doorbell(); delete d.armedAt; return d; })(),
    doorbell({ waitKey: "   " }),
    doorbell({ waitKey: "x".repeat(65) }),
    doorbell({ controllerAgentId: " " }),
    doorbell({ controllerAgentId: "x".repeat(201) }),
    doorbell({ controllerTitle: "x".repeat(121) }),
    doorbell({ controllerTitle: null }),
    doorbell({ label: "x".repeat(81) }),
    doorbell({ filterSummary: "" }),
    doorbell({ filterSummary: "x".repeat(301) }),
    doorbell({ armedAt: -1 }),
    doorbell({ armedAt: Number.NaN }),
    doorbell({ armedAt: "1" }),
  ]) {
    rejects.push(["bad doorbell", orchestratorView({ doorbells: [badDoorbell] })]);
  }
  rejects.push(["proxy view", new Proxy(valid, {})]);
  rejects.push(["proxy nested host", orchestratorView({ hosts: [new Proxy(schedulerHost("h1"), {})] })]);
  for (const [name, raw] of rejects) assert.equal(res.parseOrchestratorView(raw), null, `${name} rejected`);
});

test("R153 R151 control input: strict discriminated union accepts only set_paused{boolean} or cancel_doorbell{trimmed agent, waitKey}; rejects unknown/extra/blank/overflow values", () => {
  const paused = res.validateSchedulerControlInput({ action: "set_paused", paused: true });
  assert.deepEqual({ ...paused }, { action: "set_paused", paused: true });
  assert.ok(Object.isFrozen(paused));
  assert.deepEqual({ ...res.validateSchedulerControlInput({ action: "set_paused", paused: false }) }, { action: "set_paused", paused: false });
  const cancel = res.validateSchedulerControlInput({ action: "cancel_doorbell", controllerAgentId: "  agent-1 ", waitKey: " wk-1 " });
  assert.deepEqual({ ...cancel }, { action: "cancel_doorbell", controllerAgentId: "agent-1", waitKey: "wk-1" });
  assert.ok(Object.isFrozen(cancel));
  for (const raw of [
    null, undefined, [], "set_paused", {},
    { action: "set_paused" },
    { action: "set_paused", paused: "true" },
    { action: "set_paused", paused: 1 },
    { action: "set_paused", paused: true, extra: 1 },
    { action: "set_paused", paused: true, controllerAgentId: "a" },
    { action: "pause", paused: true },
    { action: "cancel_doorbell", controllerAgentId: "agent-1" },
    { action: "cancel_doorbell", waitKey: "wk-1" },
    { action: "cancel_doorbell", controllerAgentId: "   ", waitKey: "wk-1" },
    { action: "cancel_doorbell", controllerAgentId: "agent-1", waitKey: "  " },
    { action: "cancel_doorbell", controllerAgentId: "a".repeat(201), waitKey: "wk-1" },
    { action: "cancel_doorbell", controllerAgentId: "agent-1", waitKey: "w".repeat(65) },
    { action: "cancel_doorbell", controllerAgentId: 7, waitKey: "wk-1" },
    { action: "cancel_doorbell", controllerAgentId: "agent-1", waitKey: "wk-1", paused: false },
    new Proxy({ action: "set_paused", paused: true }, {}),
  ]) {
    assert.equal(res.validateSchedulerControlInput(raw), null, `rejects ${JSON.stringify(raw)}`);
  }
});

test("R153 monitor discovery: queries get-orchestrator-view on online hosts, deterministically picks the role=controller view, ignores workers/errors/invalid payloads and offline hosts", async () => {
  const sched = createScheduler();
  const viewCalls = [];
  const workerView = orchestratorView({ role: "worker", summaryLine: "WORKER-SHOULD-NOT-WIN", hosts: [], doorbells: [] });
  const controllerA = orchestratorView({ summaryLine: "CONTROLLER-h1-WINS" });
  const controllerC = orchestratorView({ summaryLine: "CONTROLLER-h3-LOSES" });
  const root = createRoot({
    h1: { invoke: async () => snapshot("h1"), invokeView: async () => { viewCalls.push("h1"); return controllerA; } },
    h2: { invoke: async () => snapshot("h2"), invokeView: async () => { viewCalls.push("h2"); return workerView; } },
    h3: { invoke: async () => snapshot("h3"), invokeView: async () => { viewCalls.push("h3"); return controllerC; } },
    h4: { invoke: async () => snapshot("h4"), invokeControl: async () => { throw new Error("worker control must never be called"); } },
    h5: { invoke: async () => snapshot("h5") },
  });
  const hosts = [
    { serverId: "h3", label: "c", status: "online" },
    { serverId: "h2", label: "b", status: "online" },
    { serverId: "h1", label: "a", status: "online" },
    { serverId: "h4", label: "old", status: "online" },
    { serverId: "h5", label: "older", status: "online" },
    { serverId: "h9", label: "offline", status: "offline" },
  ];
  const monitor = new res.HostResourceMonitor({ hosts, root, scheduler: sched.scheduler, now: () => NOW });
  monitor.setActive(true);
  await flush();
  assert.deepEqual([...viewCalls].sort(), ["h1", "h2", "h3"], "only online hosts exposing invokeView are asked");
  const state = monitor.getState();
  assert.equal(state.loading, false);
  assert.equal(state.samples.length, 5);
  assert.equal(state.orchestratorView.role, "controller");
  assert.equal(state.orchestratorView.summaryLine, "CONTROLLER-h1-WINS", "lexically smallest controller serverId is deterministic even when hosts/registrations list h3 first");
  assert.equal(state.orchestratorControllerServerId, "h1");
  assert.equal(state.controlPending, false);
  assert.equal(state.controlError, null);
  monitor.dispose();
  assert.equal(sched.pendingIntervals(), 0);
});

test("R153 monitor fallback: old CHO entries without invokeView keep get-host-resources snapshots with orchestratorView=null; worker-only/rejecting/invalid views also degrade silently", async () => {
  const sched = createScheduler();
  const hosts = [{ serverId: "h1", label: "公司-pc", status: "online" }, { serverId: "h2", label: "家-pc", status: "online" }];
  const oldRoot = createRoot({
    h1: { invoke: async () => snapshot("h1", { cpuPercent: 38, memPercent: 59 }) },
    h2: { invoke: async () => snapshot("h2", { cpuPercent: 34, memPercent: 52 }) },
  });
  const oldMonitor = new res.HostResourceMonitor({ hosts, root: oldRoot, scheduler: sched.scheduler, now: () => NOW });
  oldMonitor.setActive(true);
  await flush();
  assert.equal(oldMonitor.getState().samples.length, 2, "hardware snapshots still collected from old CHO");
  assert.equal(oldMonitor.getState().orchestratorView, null, "no view capability degrades gracefully");
  assert.equal(oldMonitor.getState().orchestratorControllerServerId, null);
  assert.equal(oldMonitor.getState().controlError, null, "old CHO fallback is silent, never an error banner");
  oldMonitor.dispose();

  const sched2 = createScheduler();
  const fallbackRoot = createRoot({
    h1: { invoke: async () => snapshot("h1"), invokeView: async () => { throw new Error("plugin RPC cross-host-orchestrator.get-orchestrator-view not found"); } },
    h2: { invoke: async () => snapshot("h2"), invokeView: async () => ({ ...orchestratorView(), role: "worker" }) },
  });
  const fallback = new res.HostResourceMonitor({ hosts, root: fallbackRoot, scheduler: sched2.scheduler, now: () => NOW });
  fallback.setActive(true);
  await flush();
  assert.equal(fallback.getState().samples.length, 2, "old endpoint rejection leaves resource samples intact");
  assert.equal(fallback.getState().orchestratorView, null);
  assert.equal(fallback.getState().orchestratorControllerServerId, null);
  assert.equal(fallback.getState().controlError, null);
  fallback.dispose();

  const sched3 = createScheduler();
  const invalidRoot = createRoot({
    h1: { invoke: async () => snapshot("h1"), invokeView: async () => ({ ...orchestratorView(), summaryLine: "" }) },
    h2: { invoke: async () => snapshot("h2"), invokeView: async () => ({ ...orchestratorView(), role: "controller", extra: true }) },
  });
  const invalid = new res.HostResourceMonitor({ hosts, root: invalidRoot, scheduler: sched3.scheduler, now: () => NOW });
  invalid.setActive(true);
  await flush();
  assert.equal(invalid.getState().samples.length, 2);
  assert.equal(invalid.getState().orchestratorView, null, "malformed controller views are rejected, never shown");
  assert.equal(invalid.getState().controlError, null);
  invalid.dispose();
});

test("R153 monitor control: set_paused and cancel_doorbell route only to the discovered controller, reject re-entry while busy, and publish the returned authoritative view", async () => {
  const sched = createScheduler();
  const controlCalls = [];
  let pausedView = orchestratorView({ doorbellPaused: true, summaryLine: "自动唤醒已暂停 · 共 4 个会话在跑 · 1 项等待空位" });
  let cancelledView = orchestratorView({ doorbells: [], summaryLine: "自动唤醒已暂停 · 共 4 个会话在跑" });
  const pending = deferred();
  let useDeferred = true;
  const root = createRoot({
    h1: {
      invoke: async () => snapshot("h1"),
      invokeView: async () => orchestratorView(),
      invokeControl: (input) => {
        controlCalls.push({ serverId: "h1", input });
        if (useDeferred) { useDeferred = false; return pending.promise; }
        return Promise.resolve(input.action === "set_paused" ? (input.paused ? pausedView : orchestratorView()) : cancelledView);
      },
    },
    h2: {
      invoke: async () => snapshot("h2"),
      invokeView: async () => orchestratorView({ role: "worker" }),
      invokeControl: async () => { throw new Error("control must never route to a worker"); },
    },
  });
  const monitor = new res.HostResourceMonitor({ hosts: [{ serverId: "h1", label: "公司-pc", status: "online" }, { serverId: "h2", label: "家-pc", status: "online" }], root, scheduler: sched.scheduler, now: () => NOW, timeoutMs: 4000 });
  monitor.setActive(true);
  await flush();
  assert.equal(monitor.getState().orchestratorControllerServerId, "h1");

  const first = monitor.controlScheduler({ action: "set_paused", paused: true });
  assert.equal(monitor.getState().controlPending, true, "busy state published while control is in flight");
  const second = await monitor.controlScheduler({ action: "set_paused", paused: false });
  assert.equal(second.ok, false);
  assert.equal(second.reason, "busy", "concurrent click is rejected without a second RPC");
  assert.equal(controlCalls.length, 1, "only the first in-flight control reached the controller");
  assert.deepEqual(controlCalls[0], { serverId: "h1", input: { action: "set_paused", paused: true } });
  pending.resolve(pausedView);
  const firstResult = await first;
  await flush();
  assert.equal(firstResult.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(firstResult.view)), pausedView);
  assert.equal(monitor.getState().controlPending, false);
  assert.equal(monitor.getState().controlError, null);
  assert.deepEqual(JSON.parse(JSON.stringify(monitor.getState().orchestratorView)), pausedView, "pause response replaces the authoritative view");
  assert.equal(monitor.getState().orchestratorView.doorbellPaused, true);
  assert.equal(monitor.getState().orchestratorControllerServerId, "h1");

  const cancel = await monitor.controlScheduler({ action: "cancel_doorbell", controllerAgentId: "  agent-1 ", waitKey: " wk-1 " });
  assert.equal(cancel.ok, true);
  assert.deepEqual(controlCalls[1], { serverId: "h1", input: { action: "cancel_doorbell", controllerAgentId: "agent-1", waitKey: "wk-1" } });
  await flush();
  assert.deepEqual(JSON.parse(JSON.stringify(monitor.getState().orchestratorView)), cancelledView);
  assert.equal(monitor.getState().orchestratorView.doorbells.length, 0);
  assert.equal(monitor.getState().controlPending, false);

  // Resume flows through the same strict contract.
  const resume = await monitor.controlScheduler({ action: "set_paused", paused: false });
  assert.equal(resume.ok, true);
  assert.deepEqual(controlCalls[2].input, { action: "set_paused", paused: false });
  assert.equal(monitor.getState().orchestratorView.doorbellPaused, false);

  const beforeInvalid = controlCalls.length;
  const invalid = await monitor.controlScheduler({ action: "set_paused", paused: "yes" });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, "invalid_input");
  assert.equal(controlCalls.length, beforeInvalid, "invalid input never reaches the RPC");
  monitor.dispose();
});

test("R153 monitor control failures: timeout/reject/invalid response/offline controller never leak raw errors, clear busy, keep the previous view and surface only fixed sanitized Chinese hints", async () => {
  const secretRaw = "EACCES: permission denied, open 'C:\\Users\\alice\\secrets\\token.txt' Bearer ghp_supersecrettoken /home/alice/private";
  const sched = createScheduler();
  let mode = "reject";
  const pending = deferred();
  const initial = orchestratorView();
  const root = createRoot({
    h1: {
      invoke: async () => snapshot("h1"),
      invokeView: async () => initial,
      invokeControl: async () => {
        if (mode === "reject") throw new Error(secretRaw);
        if (mode === "invalid") return { ...initial, doorbellPaused: "yes" };
        if (mode === "pending") return pending.promise;
        return initial;
      },
    },
  });
  const monitor = new res.HostResourceMonitor({ hosts: [{ serverId: "h1", label: "公司-pc", status: "online" }], root, scheduler: sched.scheduler, now: () => NOW, timeoutMs: 4000 });
  monitor.setActive(true);
  await flush();
  const initialState = monitor.getState().orchestratorView;
  assert.deepEqual(JSON.parse(JSON.stringify(initialState)), initial);

  const rejected = await monitor.controlScheduler({ action: "set_paused", paused: true });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.reason, "rejected");
  assert.equal(monitor.getState().controlPending, false);
  assert.equal(monitor.getState().orchestratorView, initialState, "failed control never fabricates a new view");
  const rejectedError = monitor.getState().controlError;
  assert.equal(typeof rejectedError, "string");
  assert.equal(rejectedError, rejected.message);
  for (const forbidden of ["EACCES", "alice", "secrets", "token", "ghp_", "/home", "E:\\", "permission", secretRaw]) {
    assert.equal(rejectedError.includes(forbidden), false, `control error must be sanitized (no ${forbidden})`);
    assert.equal(JSON.stringify(rejected).includes(forbidden), false, `control result must not carry raw error text (${forbidden})`);
  }
  assert.match(rejectedError, /[\u4e00-\u9fff]/);

  mode = "invalid";
  const invalid = await monitor.controlScheduler({ action: "set_paused", paused: true });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, "invalid_response");
  assert.equal(monitor.getState().controlPending, false);
  assert.equal(monitor.getState().orchestratorView, initialState, "malformed control output is rejected wholesale");
  assert.equal(typeof monitor.getState().controlError, "string");
  assert.equal(JSON.stringify(invalid).includes("EACCES"), false);

  mode = "pending";
  const timed = monitor.controlScheduler({ action: "set_paused", paused: true });
  await flush();
  assert.equal(monitor.getState().controlPending, true);
  assert.ok(monitor.getState().controlError === null, "new control attempt clears the previous failure hint");
  assert.ok(sched.timeoutDelays().includes(4000), "control RPC bounded by the monitor timeout");
  sched.fireTimeouts();
  const timeoutResult = await timed;
  await flush();
  assert.equal(timeoutResult.ok, false);
  assert.equal(timeoutResult.reason, "timeout");
  assert.equal(monitor.getState().controlPending, false);
  assert.equal(monitor.getState().orchestratorView, initialState);
  assert.equal(typeof monitor.getState().controlError, "string");
  assert.equal(monitor.getState().controlError.includes("timed out"), false, "raw English timeout never shown");
  assert.match(monitor.getState().controlError, /[\u4e00-\u9fff]/);
  pending.resolve(orchestratorView({ doorbellPaused: true }));
  await flush();
  assert.equal(monitor.getState().orchestratorView, initialState, "late resolution after timeout is discarded");

  // Browser-visible hint can be cleared explicitly when the drawer closes.
  monitor.clearControlError();
  assert.equal(monitor.getState().controlError, null);

  // Controller offline -> view degrades to null and control becomes unavailable without calling any RPC.
  mode = "ok";
  monitor.setHosts([{ serverId: "h1", label: "公司-pc", status: "offline" }]);
  await flush();
  assert.equal(monitor.getState().orchestratorView, null, "offline controller removes the authoritative view");
  assert.equal(monitor.getState().orchestratorControllerServerId, null);
  const unavailable = await monitor.controlScheduler({ action: "set_paused", paused: true });
  assert.equal(unavailable.ok, false);
  assert.equal(unavailable.reason, "unavailable");
  assert.equal(monitor.getState().controlPending, false);
  assert.ok(typeof monitor.getState().controlError === "string" && /[\u4e00-\u9fff]/.test(monitor.getState().controlError));
  assert.equal(JSON.stringify(unavailable).includes(secretRaw), false);
  monitor.dispose();
});

test("R153 monitor authority: a control response wins over a slower refresh that started earlier; subsequent refreshes pick up the updated authoritative view", async () => {
  const sched = createScheduler();
  const firstView = orchestratorView();
  const controlledView = orchestratorView({ doorbellPaused: true, summaryLine: "自动唤醒已暂停 · 共 4 个会话在跑 · 1 项等待空位" });
  let viewGate = null;
  let gatePromise = null;
  let viewCalls = 0;
  const root = createRoot({
    h1: {
      invoke: async () => snapshot("h1"),
      invokeView: async () => {
        viewCalls += 1;
        if (viewGate) {
          const gate = viewGate;
          viewGate = null;
          gatePromise = gate;
          await gate.promise;
          return firstView;
        }
        return controlledView;
      },
      invokeControl: async () => controlledView,
    },
  });
  const monitor = new res.HostResourceMonitor({ hosts: [{ serverId: "h1", label: "公司-pc", status: "online" }], root, scheduler: sched.scheduler, now: () => NOW });
  monitor.setActive(true);
  await flush();
  assert.deepEqual(JSON.parse(JSON.stringify(monitor.getState().orchestratorView)), controlledView);
  viewGate = deferred();
  const refreshing = monitor.refresh();
  await flush();
  assert.equal(gatePromise !== null, true, "refresh is waiting on its older get-orchestrator-view response");
  const controlled = await monitor.controlScheduler({ action: "set_paused", paused: true });
  assert.equal(controlled.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(monitor.getState().orchestratorView)), controlledView);
  const older = gatePromise;
  older.resolve();
  await refreshing;
  await flush();
  assert.deepEqual(JSON.parse(JSON.stringify(monitor.getState().orchestratorView)), controlledView, "late pre-control refresh response cannot roll the authoritative view back");
  await monitor.refresh();
  await flush();
  assert.equal(monitor.getState().orchestratorView.doorbellPaused, true);
  assert.ok(viewCalls >= 3);
  monitor.dispose();
});

// ---------------------------------------------------------------------------
// Compact card formatters
// ---------------------------------------------------------------------------
test("R153 formatting: compact card metrics show exact used/total with one decimal, honest em-dash percent and sampling/cpu-null fallbacks, never a fabricated 0.0", () => {
  assert.equal(typeof res.formatHostCpuCardUsage, "function");
  assert.equal(typeof res.formatHostMemCardUsage, "function");
  assert.equal(typeof res.formatHostMetricPercent, "function");
  assert.equal(res.formatHostMetricPercent(38), "38%");
  assert.equal(res.formatHostMetricPercent(0), "0%");
  assert.equal(res.formatHostMetricPercent(null), "—");
  assert.equal(res.formatHostMetricPercent(undefined), "—");
  assert.equal(res.formatHostMetricPercent(Number.NaN), "—");

  const ready = snapshot("h1", { cpuCores: 8, cpuUsedCores: 3.1, cpuReady: true, cpuPercent: 38 });
  assert.equal(res.formatHostCpuCardUsage(ready), "3.1 / 8 核");
  assert.equal(res.formatHostCpuCardUsage(snapshot("h1", { cpuCores: 12.5, cpuUsedCores: 3.25, cpuReady: true })), "3.3 / 12.5 核");
  assert.equal(res.formatHostCpuCardUsage(snapshot("h1", { cpuCores: 8, cpuUsedCores: 0, cpuReady: true, cpuPercent: 0 })), "0.0 / 8 核", "genuine zero stays exact");
  const nullUsedReady = snapshot("h1", { cpuCores: 8, cpuUsedCores: null, cpuReady: true, cpuPercent: 37 });
  assert.equal(res.formatHostCpuCardUsage(nullUsedReady), "已用 — / 共 8 核", "ready but null used cores uses the explicit em-dash fallback");
  assert.equal(/0\.0\s*\/\s*8/.test(res.formatHostCpuCardUsage(nullUsedReady)), false);
  for (const usedCores of [7, 0, null]) {
    const unready = snapshot("h1", { cpuCores: 8, cpuUsedCores: usedCores, cpuReady: false, cpuPercent: 42 });
    assert.equal(res.formatHostCpuCardUsage(unready), "采样中…", `cpuReady:false used=${String(usedCores)} is always sampling`);
    assert.equal(res.formatHostMetricPercent(res.readyCpuPercent(unready)), "—");
  }
  assert.equal(res.formatHostMemCardUsage(snapshot("h1", { usedMemMB: 37.4 * 1024, totalMemMB: 63.7 * 1024 })), "37.4 / 63.7 GB");
  assert.equal(res.formatHostMemCardUsage(snapshot("h1", { usedMemMB: 17.5 * 1024, totalMemMB: 32 * 1024 })), "17.5 / 32.0 GB");
  assert.equal(res.formatHostMemCardUsage(snapshot("h1", { usedMemMB: 0, totalMemMB: 16 * 1024 })), "0.0 / 16.0 GB");
});
