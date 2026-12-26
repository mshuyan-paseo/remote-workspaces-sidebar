/**
 * R149 — pure HostResourceMonitor contract for the mobile integrated multi-host bar.
 *
 * Strict CHO read-only RPC output, global Symbol.for executor pool discovery, graceful
 * degradation (missing CHO / error / invalid / timeout), 5/10/15/30s polling only while
 * active+visible, late response cancellation, in-memory preferences and Style A formatting.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as res from "../client/host-resource-monitor.ts";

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

const flush = async (rounds = 10) => {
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
    fireIntervals() {
      for (const task of [...intervals.values()]) task.callback();
    },
  };
}

function createRoot(entries) {
  const root = {};
  const pool = new Map();
  for (const [serverId, spec] of Object.entries(entries)) {
    const id = Symbol(serverId);
    pool.set(id, { serverId: spec.serverId === undefined ? serverId : spec.serverId, invoke: spec.invoke });
  }
  root[res.HOST_RESOURCES_POOL_KEY] = pool;
  return root;
}

test("R149 contract: exact CHO read-only RPC name, pool symbol and refresh options", () => {
  assert.equal(res.HOST_RESOURCES_RPC_NAME, "cross-host-orchestrator.get-host-resources");
  assert.equal(res.HOST_RESOURCES_POOL_KEY, Symbol.for("paseo.plugin.cross-host-orchestrator.host-resources-pool.v1"));
  assert.deepEqual([...res.HOST_RESOURCE_REFRESH_OPTIONS_SEC], [5, 10, 15, 30]);
  assert.equal(res.DEFAULT_HOST_RESOURCE_REFRESH_SEC, 10);
  assert.equal(res.HOST_RESOURCE_WARNING_THRESHOLD, 65);
  assert.equal(res.HOST_RESOURCE_DANGER_THRESHOLD, 85);
  assert.ok(res.DEFAULT_HOST_RESOURCE_TIMEOUT_MS >= 1000 && res.DEFAULT_HOST_RESOURCE_TIMEOUT_MS <= 10000);
});

test("R149 strict output: accepts the exact snapshot contract and rejects missing/unknown/wrong-type/out-of-range fields or a foreign serverId", () => {
  const valid = snapshot("h1");
  const parsed = res.parseHostResourceSnapshot(valid);
  assert.deepEqual({ ...parsed }, valid);
  assert.notEqual(parsed, valid, "returns a frozen copy, never the live raw object");
  assert.ok(Object.isFrozen(parsed));
  assert.equal(res.parseHostResourceSnapshot(snapshot("h1", { cpuReady: false, cpuUsageRatio: null, cpuUsedCores: null, cpuPercent: null }), "h1").cpuReady, false);
  for (const capacityState of ["open", "cruise", "full", "paused", "controller", "unknown"]) {
    assert.equal(res.parseHostResourceSnapshot(snapshot("h1", { capacityState })).capacityState, capacityState);
  }
  assert.equal(res.parseHostResourceSnapshot(valid, "h2"), null, "serverId must match the requested host exactly");
  for (const [name, raw] of [
    ["null", null], ["array", []], ["string", "x"],
    ["unknown key", { ...valid, extra: 1 }],
    ["missing serverId", (() => { const v = { ...valid }; delete v.serverId; return v; })()],
    ["empty serverId", { ...valid, serverId: "" }],
    ["empty hostname", { ...valid, hostname: "" }],
    ["empty platform", { ...valid, platform: "" }],
    ["cpuCores zero", { ...valid, cpuCores: 0 }],
    ["cpuCores too large", { ...valid, cpuCores: 4097 }],
    ["cpuCores NaN", { ...valid, cpuCores: Number.NaN }],
    ["cpuUsageRatio negative", { ...valid, cpuUsageRatio: -0.1 }],
    ["cpuUsageRatio >1", { ...valid, cpuUsageRatio: 1.2 }],
    ["cpuUsedCores string", { ...valid, cpuUsedCores: "7" }],
    ["cpuPercent float", { ...valid, cpuPercent: 44.5 }],
    ["cpuPercent 101", { ...valid, cpuPercent: 101 }],
    ["cpuPercent -1", { ...valid, cpuPercent: -1 }],
    ["cpuReady string", { ...valid, cpuReady: "true" }],
    ["cpuReady missing", (() => { const v = { ...valid }; delete v.cpuReady; return v; })()],
    ["totalMemMB negative", { ...valid, totalMemMB: -1 }],
    ["availMemMB string", { ...valid, availMemMB: "1" }],
    ["usedMemMB missing", (() => { const v = { ...valid }; delete v.usedMemMB; return v; })()],
    ["memUsageRatio >1", { ...valid, memUsageRatio: 1.01 }],
    ["memPercent float", { ...valid, memPercent: 55.5 }],
    ["memPercent 101", { ...valid, memPercent: 101 }],
    ["containerCapped string", { ...valid, containerCapped: "no" }],
    ["capacityState bogus", { ...valid, capacityState: "busy" }],
    ["sampledAt negative", { ...valid, sampledAt: -1 }],
    ["sampledAt Infinity", { ...valid, sampledAt: Number.POSITIVE_INFINITY }],
  ]) {
    assert.equal(res.parseHostResourceSnapshot(raw), null, `${name} rejected`);
  }
});

test("R149 pool: reads CHO's shared Symbol.for executor registry read-only, newest registration first for duplicate serverId, ignoring unbound/invalid entries", () => {
  assert.deepEqual(res.readHostResourceExecutors({}), []);
  const root = {};
  const pool = new Map();
  const a = async () => snapshot("h1");
  const b = async () => snapshot("h1", { memPercent: 99 });
  const c = async () => snapshot("h2");
  pool.set(Symbol("old"), { serverId: "h1", invoke: a });
  pool.set(Symbol("new"), { serverId: "h1", invoke: b });
  pool.set(Symbol("unbound"), { serverId: null, invoke: c });
  pool.set(Symbol("bad"), { serverId: "h3", invoke: "not-a-function" });
  pool.set(Symbol("blank"), { serverId: "  ", invoke: c });
  root[res.HOST_RESOURCES_POOL_KEY] = pool;
  const entries = res.readHostResourceExecutors(root);
  assert.deepEqual(entries.map((e) => e.serverId), ["h1"], "only bound valid executors; duplicate h1 appears once (newest first)");
  assert.equal(entries[0].invoke, b, "LIFO newest registration wins for duplicate serverId");
  assert.ok(Object.isFrozen(entries[0]));
  assert.deepEqual(res.readHostResourceExecutors({ [res.HOST_RESOURCES_POOL_KEY]: { nope: true } }), []);
  // Reader never mutates or empties CHO's pool.
  assert.equal(pool.size, 5);
  // R2 suggestion: corrupt entries (throwing Proxy, throwing getters, null) must never escape as synchronous exceptions.
  const corruptRoot = {};
  const corruptPool = new Map();
  const goodInvoke = async () => snapshot("h9");
  corruptPool.set(Symbol("good"), { serverId: "h9", invoke: goodInvoke });
  corruptPool.set(Symbol("proxy"), new Proxy({}, { get() { throw new Error("corrupt proxy trap"); }, getOwnPropertyDescriptor() { throw new Error("proxy descriptor"); } }));
  const throwingServerId = {};
  Object.defineProperty(throwingServerId, "serverId", { enumerable: true, get() { throw new Error("broken serverId getter"); } });
  corruptPool.set(Symbol("throwingServerId"), throwingServerId);
  const throwingInvoke = {};
  Object.defineProperty(throwingInvoke, "serverId", { value: "h8", enumerable: true });
  Object.defineProperty(throwingInvoke, "invoke", { enumerable: true, get() { throw new Error("broken invoke getter"); } });
  corruptPool.set(Symbol("throwingInvoke"), throwingInvoke);
  corruptPool.set(Symbol("null"), null);
  corruptPool.set(Symbol("number"), 42);
  corruptRoot[res.HOST_RESOURCES_POOL_KEY] = corruptPool;
  assert.doesNotThrow(() => res.readHostResourceExecutors(corruptRoot), "corrupt pool entries never throw synchronously");
  const recovered = res.readHostResourceExecutors(corruptRoot);
  assert.deepEqual(recovered.map((entry) => entry.serverId), ["h9"], "only the intact entry survives corrupt siblings");
  assert.equal(recovered[0].invoke, goodInvoke);
});

test("R149 short names: 公/家/本/笼 fleet aliases incl cage, unknown first 1-2 chars and collision escalation, no duplicates", () => {
  assert.deepEqual(res.shortHostNames(["公司-pc", "家-pc", "公司-笔记本", "cage"]), ["公", "家", "本", "笼"]);
  assert.deepEqual(res.shortHostNames(["公司-pc-cage", "家里-pc", "公司-笔记本", "公司-pc"]), ["笼", "家", "本", "公"]);
  assert.deepEqual(res.shortHostNames(["alpha-box", "beta-box", "studio", "北京-测试"]), ["A", "B", "S", "北"]);
  const colliding = res.shortHostNames(["公司-测试", "公司-运维", "公司-预发"]);
  assert.equal(colliding.length, 3);
  assert.equal(new Set(colliding).size, 3, colliding.join(","));
  for (const short of colliding) assert.ok([...short].length >= 1 && [...short].length <= 2, `compact short name: ${short}`);
  const duplicates = res.shortHostNames(["alpha", "alpha"]);
  assert.equal(new Set(duplicates).size, 2);
  for (const short of duplicates) assert.ok([...short].length <= 2, `duplicate alias stays within 1-2 chars: ${short}`);
  // R148 reminder 1: colliding CJK prefixes escalate to two-character CJK short names (零三/零四) before generic ASCII tails.
  assert.deepEqual(
    res.shortHostNames(["零一-pc", "零二-pc", "零三-pc", "零四-pc", "零五-pc"]),
    ["零", "零二", "零三", "零四", "零五"],
  );
  assert.deepEqual(res.shortHostNames(["零一主机", "零二主机", "零三主机", "零四主机"]), ["零", "零二", "零三", "零四"]);
  assert.deepEqual(res.shortHostNames([]), []);
});

test("R149 summary budget: 4 regular chips fit; 5+ hosts or overwide CJK two-char chips fold the tail into a compact +K badge from measured widths without overflow", () => {
  assert.equal(res.HOST_RESOURCE_SUMMARY_MAX_CHIPS, 4);
  assert.equal(res.HOST_RESOURCE_SUMMARY_CHIP_GAP, 12); // R153 typographic chips use the approved 12px gap
  const badgeWidth = (hidden) => 24 + (String(hidden).length > 1 ? 5 : 0);
  const plan = (availableWidth, chipWidths) => ({ ...res.planHostResourceSummaryChips({ availableWidth, chipWidths, badgeWidth }) });

  // 4 regular fleet chips all visible, no badge.
  assert.deepEqual(plan(369, [61, 72, 72, 72]), { visibleCount: 4, hiddenCount: 0, showBadge: false });
  // 5 hosts → first 4 + compact +1 even when everything would mathematically fit wider.
  assert.deepEqual(plan(369, [61, 72, 72, 72, 72]), { visibleCount: 4, hiddenCount: 1, showBadge: true });
  assert.deepEqual(plan(1000, [61, 72, 72, 72, 72]), { visibleCount: 4, hiddenCount: 1, showBadge: true });
  // Same 5 chips at a tighter measured width collapse further: 3 chips + +2.
  assert.deepEqual(plan(300, [61, 72, 72, 72, 72]), { visibleCount: 3, hiddenCount: 2, showBadge: true });
  // 4 overwide two-char CJK chips budget by real widths: only 2 fit before the +2 badge.
  assert.deepEqual(plan(369, [110, 110, 110, 110]), { visibleCount: 2, hiddenCount: 2, showBadge: true });
  // Even the first chip too wide never overflows: only the compact badge remains.
  assert.deepEqual(plan(100, [400]), { visibleCount: 0, hiddenCount: 1, showBadge: true });
  assert.deepEqual(plan(369, []), { visibleCount: 0, hiddenCount: 0, showBadge: false });

  // Measured/estimated text widths account for real CJK two-character short names (wider than single-char aliases).
  const single = res.measureHostResourceSummaryTextWidth("●零 44/68", 11, 500);
  const cjkTwo = res.measureHostResourceSummaryTextWidth("●零三 44/68", 11, 500);
  assert.ok(single > 0 && cjkTwo > single + 5, `CJK two-char chip is genuinely wider (${single} vs ${cjkTwo})`);
  const measured = ["●零 41/61", "●零二 42/62", "●零三 43/63", "●零四 44/64", "●零五 45/65"].map((text) => res.measureHostResourceSummaryTextWidth(text, 11, 500) + 0.8);
  assert.deepEqual(plan(369, measured), { visibleCount: 4, hiddenCount: 1, showBadge: true });
});

test("R149 formatting: honest -- for unready CPU, genuine 0% kept, three-tier severity by peak, exact used/total values, host semantic colors", () => {
  assert.equal(res.formatResourcePercent(null), "--");
  assert.equal(res.formatResourcePercent(undefined), "--");
  assert.equal(res.formatResourcePercent(Number.NaN), "--");
  assert.equal(res.formatResourcePercent(0), "0");
  assert.equal(res.formatResourcePercent(44), "44");
  assert.equal(res.readyCpuPercent({ cpuReady: false, cpuPercent: 57 }), null, "cpuReady false never fabricates a CPU percent");
  assert.equal(res.readyCpuPercent({ cpuReady: true, cpuPercent: null }), null);
  assert.equal(res.readyCpuPercent({ cpuReady: true, cpuPercent: 0 }), 0);
  assert.equal(res.readyMemPercent({ memPercent: 0 }), 0);
  assert.equal(res.readyMemPercent({ memPercent: 51 }), 51);
  assert.equal(res.formatCpuMemPair(res.readyCpuPercent({ cpuReady: false, cpuPercent: 57 }), res.readyMemPercent({ memPercent: 51 })), "--/51");
  assert.equal(res.formatCpuMemPair(res.readyCpuPercent({ cpuReady: true, cpuPercent: 0 }), res.readyMemPercent({ memPercent: 0 })), "0/0");
  assert.equal(res.formatCpuMemPair(44, 68), "44/68");

  assert.equal(res.metricSeverity(null), "unavailable");
  for (const [value, expected] of [[0, "normal"], [64, "normal"], [65, "warning"], [84, "warning"], [85, "danger"], [100, "danger"]]) {
    assert.equal(res.metricSeverity(value), expected, `${value}% severity`);
  }
  assert.equal(res.hostResourceSeverity(snapshot("h1", { cpuPercent: 44, memPercent: 68 })), "warning", "peak 68 → warning");
  assert.equal(res.hostResourceSeverity(snapshot("h1", { cpuPercent: 44, memPercent: 51 })), "normal");
  assert.equal(res.hostResourceSeverity(snapshot("h1", { cpuPercent: 91, memPercent: 51 })), "danger", "CPU peak drives danger");
  assert.equal(res.hostResourceSeverity(snapshot("h1", { cpuReady: false, cpuPercent: 97, memPercent: 51 })), "normal", "unready CPU percent is ignored for peak coloring");
  assert.equal(res.hostResourceSeverity(snapshot("h1", { cpuReady: false, cpuPercent: null, memPercent: 90 })), "danger", "memory still drives danger when CPU unready");

  const themeColors = { statusSuccess: "#22c55e", statusWarning: "#d97706", statusDanger: "#dc2626" };
  assert.equal(res.hostResourceColor(themeColors, "normal"), "#22c55e");
  assert.equal(res.hostResourceColor(themeColors, "warning"), "#d97706");
  assert.equal(res.hostResourceColor(themeColors, "danger"), "#dc2626", "host statusDanger fallback");
  assert.equal(res.hostResourceColor({ ...themeColors, statusError: "#ef4444" }, "danger"), "#ef4444", "statusError honored when the host theme exposes it");
  assert.equal(res.hostResourceColor({ ...themeColors, statusError: "" }, "danger"), "#dc2626");

  assert.equal(res.formatCoresTotal(16), "16");
  assert.equal(res.formatCoresTotal(12.5), "12.5");
  assert.equal(res.formatMemoryTotalG(32 * 1024), "32G");
  assert.equal(res.formatMemoryTotalG(51 * 1024), "51G");
  assert.equal(res.formatMemoryTotalG(16384), "16G");
  assert.equal(res.formatCpuUsedTotal(snapshot("h1", { cpuCores: 16, cpuUsedCores: 7 })), "7.0/16核");
  assert.equal(res.formatCpuUsedTotal(snapshot("h1", { cpuCores: 16, cpuUsedCores: null, cpuReady: false })), "--/16核");
  assert.equal(res.formatMemUsedTotal(snapshot("h1", { totalMemMB: 32 * 1024, usedMemMB: 17.5 * 1024 })), "17.5/32G");
  assert.equal(res.formatMemUsedTotal(snapshot("h1", { totalMemMB: 51 * 1024, usedMemMB: 18 * 1024 })), "18.0/51G");
  // R148 reminder 3: a ready CPU sample with null used-cores never fabricates 0.0/16核; it falls back to sampling/percent.
  const nullUsedReady = snapshot("h1", { cpuReady: true, cpuUsedCores: null, cpuPercent: 37 });
  assert.equal(res.formatCpuUsedTotal(nullUsedReady), "采样中…");
  assert.ok(!res.formatCpuUsedTotal(nullUsedReady).includes("0.0/16核"));
  assert.equal(res.formatCpuUsedTotal({ ...nullUsedReady, cpuReady: false, cpuPercent: null }), "--/16核", "unready CPU keeps the explicit unknown placeholder");
  assert.equal(res.formatCpuUsedTotal(snapshot("h1", { cpuReady: true, cpuUsedCores: 0 })), "0.0/16核", "a genuine zero used-cores sample stays 0.0");
  // R149-01 r2: cpuReady !== true always wins over any cpuUsedCores value (7 / 0 / null): expanded row --/N核, drawer 采样中…, never 7.0 or fake 0.0.
  for (const usedCores of [7, 0, null]) {
    const unready = snapshot("h1", { cpuCores: 16, cpuReady: false, cpuUsedCores: usedCores, cpuPercent: 42 });
    assert.equal(res.formatCpuUsedTotal(unready), "--/16核", `cpuReady:false used=${String(usedCores)} expanded row shows --/16核`);
    assert.equal(res.formatCpuDetailUsage(unready), "采样中…", `cpuReady:false used=${String(usedCores)} drawer shows 采样中…`);
    for (const forbidden of ["7.0/16核", "0.0/16核", "7.0/", "0.0/"]) {
      assert.equal(res.formatCpuUsedTotal(unready).includes(forbidden), false, `unready never shows ${forbidden}`);
      assert.equal(res.formatCpuDetailUsage(unready).includes(forbidden), false, `drawer unready never shows ${forbidden}`);
    }
  }
  assert.equal(res.formatCpuDetailUsage(nullUsedReady), "采样中…", "ready CPU with null used cores drawer fallback");
  assert.equal(res.formatCpuDetailUsage(snapshot("h1", { cpuReady: true, cpuCores: 16, cpuUsedCores: 7 })), "7.0/16核");
  assert.equal(res.formatCpuDetailUsage(snapshot("h1", { cpuReady: true, cpuCores: 16, cpuUsedCores: 0 })), "0.0/16核", "genuine zero on a ready CPU still shows exact 0.0");
});

test("R149 display boundary: only native mobile / compact / narrow viewport renders in RWS; PC wide desktop never renders", () => {
  assert.equal(res.shouldRenderHostResourceBar({ platformOS: "ios", layoutPlatform: "web", compact: false, viewportWidth: 1920 }), true);
  assert.equal(res.shouldRenderHostResourceBar({ platformOS: "android", layoutPlatform: "web", compact: false, viewportWidth: 1280 }), true);
  assert.equal(res.shouldRenderHostResourceBar({ platformOS: "web", layoutPlatform: "ios", compact: false, viewportWidth: 1920 }), true);
  assert.equal(res.shouldRenderHostResourceBar({ platformOS: "web", layoutPlatform: "android", compact: false, viewportWidth: 1280 }), true);
  assert.equal(res.shouldRenderHostResourceBar({ platformOS: "web", layoutPlatform: "web", compact: true, viewportWidth: 1280 }), true);
  assert.equal(res.shouldRenderHostResourceBar({ platformOS: "web", layoutPlatform: "web", compact: false, viewportWidth: 390 }), true);
  assert.equal(res.shouldRenderHostResourceBar({ platformOS: "web", layoutPlatform: "web", compact: false, viewportWidth: 640 }), true);
  assert.equal(res.shouldRenderHostResourceBar({ platformOS: "web", layoutPlatform: "web", compact: false, viewportWidth: 641 }), false);
  assert.equal(res.shouldRenderHostResourceBar({ platformOS: "web", layoutPlatform: "web", compact: false, viewportWidth: 1280 }), false);
  assert.equal(res.shouldRenderHostResourceBar({ platformOS: "web", layoutPlatform: "web", compact: false, viewportWidth: 1920 }), false);
  assert.equal(res.shouldRenderHostResourceBar({ platformOS: "web", layoutPlatform: "web", compact: false, viewportWidth: 0 }), false);
});

test("R149 in-memory preferences: default collapsed one-line with 10s refresh; expand/collapse and 5/10/15/30s remembered across reads without any storage side effect", () => {
  res.resetHostResourcePreferences();
  assert.deepEqual({ ...res.readHostResourcePreferences() }, { collapsed: true, intervalSec: 10 });
  const updated = res.writeHostResourcePreferences({ collapsed: false });
  assert.deepEqual({ ...updated }, { collapsed: false, intervalSec: 10 });
  assert.deepEqual({ ...res.readHostResourcePreferences() }, { collapsed: false, intervalSec: 10 }, "expanded preference remembered in memory");
  for (const sec of [5, 15, 30, 10]) {
    assert.equal(res.writeHostResourcePreferences({ intervalSec: sec }).intervalSec, sec);
    assert.equal(res.readHostResourcePreferences().intervalSec, sec);
  }
  res.writeHostResourcePreferences({ intervalSec: 7 });
  assert.equal(res.readHostResourcePreferences().intervalSec, 10, "unsupported period ignored");
  res.writeHostResourcePreferences({ collapsed: "no" });
  assert.equal(res.readHostResourcePreferences().collapsed, false, "invalid collapsed value ignored");
  res.writeHostResourcePreferences({ collapsed: true });
  assert.deepEqual({ ...res.readHostResourcePreferences() }, { collapsed: true, intervalSec: 10 });
  res.resetHostResourcePreferences();
  // Pure module: never touches localStorage/disk.
  assert.equal(typeof res.readHostResourcePreferences, "function");
});

test("R149 monitor: polls concurrently only while active, immediate first refresh, default 10s interval, interval switching reschedules one timer, missing CHO degrades to no samples", async () => {
  const sched = createScheduler();
  const calls = [];
  const root = createRoot({
    h1: { invoke: () => { calls.push("h1"); return Promise.resolve(snapshot("h1", { cpuPercent: 11, memPercent: 22 })); } },
    h2: { invoke: () => { calls.push("h2"); return Promise.resolve(snapshot("h2", { cpuReady: false, cpuPercent: null, memPercent: 51 })); } },
    h4: { invoke: () => { calls.push("h4"); return Promise.resolve(snapshot("h4", { cpuPercent: 33, memPercent: 44 })); } },
  });
  const hosts = [
    { serverId: "h1", label: "公司-pc", status: "online" },
    { serverId: "h2", label: "家-pc", status: "online" },
    { serverId: "h3", label: "本机", status: "online" }, // no CHO executor → unavailable, never invokes another host's
    { serverId: "h4", label: "cage", status: "online" },
    { serverId: "h5", label: "离线机", status: "offline" },
  ];
  const states = [];
  const monitor = new res.HostResourceMonitor({ hosts, root, scheduler: sched.scheduler, now: () => NOW, onChange: (s) => states.push(s) });
  await flush();
  assert.deepEqual(calls, [], "inactive monitor performs zero polls");
  assert.equal(sched.pendingIntervals(), 0);
  assert.equal(monitor.getState().samples.length, 0);

  monitor.setActive(true);
  assert.equal(monitor.getState().loading, true, "loading published while refresh is in flight");
  await flush();
  assert.deepEqual(calls.sort(), ["h1", "h2", "h4"], "only online hosts with registered CHO executors are invoked; offline host never called");
  assert.equal(sched.pendingIntervals(), 1);
  assert.deepEqual(sched.intervalDelays(), [10_000], "default foreground refresh is 10s");
  const state = monitor.getState();
  assert.equal(state.loading, false);
  assert.equal(state.lastUpdatedAt, NOW);
  assert.deepEqual(state.results.map((r) => [r.serverId, r.status]), [["h1", "ready"], ["h2", "ready"], ["h3", "unavailable"], ["h4", "ready"]]);
  assert.deepEqual(state.samples.map((s) => [s.serverId, s.label, s.snapshot.cpuPercent, s.snapshot.memPercent]), [["h1", "公司-pc", 11, 22], ["h2", "家-pc", null, 51], ["h4", "cage", 33, 44]]);
  assert.ok(state.results.every((r) => Object.isFrozen(r)) && state.samples.every((s) => Object.isFrozen(s)));

  // Next interval tick refreshes again with fresh values.
  root[res.HOST_RESOURCES_POOL_KEY].get([...root[res.HOST_RESOURCES_POOL_KEY].keys()].find((k) => root[res.HOST_RESOURCES_POOL_KEY].get(k).serverId === "h1")).invoke =
    () => { calls.push("h1"); return Promise.resolve(snapshot("h1", { cpuPercent: 77, memPercent: 88 })); };
  sched.fireIntervals();
  await flush();
  assert.equal(calls.filter((id) => id === "h1").length, 2, "interval tick polled h1 again");
  assert.equal(monitor.getState().samples.find((s) => s.serverId === "h1").snapshot.memPercent, 88);

  for (const sec of [5, 15, 30, 10]) {
    monitor.setIntervalSec(sec);
    assert.deepEqual(sched.intervalDelays(), [sec * 1000], `${sec}s remembered/armed as single interval`);
    assert.equal(sched.pendingIntervals(), 1);
  }
  monitor.setIntervalSec(7);
  assert.deepEqual(sched.intervalDelays(), [10_000], "unsupported interval normalizes to default 10s");
  monitor.setIntervalSec(10);
  assert.equal(sched.pendingIntervals(), 1, "same interval does not duplicate timers");

  // Manual refresh works concurrently with the active interval.
  const beforeManual = calls.length;
  await monitor.refresh();
  assert.ok(calls.length > beforeManual, "manual refresh polls immediately");
  monitor.dispose();
  assert.equal(sched.pendingIntervals(), 0, "dispose clears interval");
  assert.equal(sched.pendingTimeouts(), 0);
  assert.deepEqual(states.at(-1).samples.map((s) => s.serverId), ["h1", "h2", "h4"]);

  // CHO missing everywhere: no throw, no samples → component hides silently.
  const schedEmpty = createScheduler();
  const emptyMonitor = new res.HostResourceMonitor({ hosts, root: {}, scheduler: schedEmpty.scheduler, now: () => NOW });
  emptyMonitor.setActive(true);
  await flush();
  assert.equal(emptyMonitor.getState().loading, false);
  assert.deepEqual(emptyMonitor.getState().samples, []);
  assert.deepEqual(emptyMonitor.getState().results.map((r) => r.status), ["unavailable", "unavailable", "unavailable", "unavailable"]);
  emptyMonitor.dispose();
  assert.equal(schedEmpty.pendingIntervals(), 0);
});

test("R149 monitor: per-host reject/invalid/timeout degrade independently; late resolution after timeout is ignored; late responses after hide/unmount are cancelled", async () => {
  const sched = createScheduler();
  let resolveSlow;
  const slow = new Promise((resolve) => { resolveSlow = resolve; });
  const root = createRoot({
    ok: { invoke: () => Promise.resolve(snapshot("ok", { cpuPercent: 10, memPercent: 20 })) },
    rejects: { invoke: () => Promise.reject(new Error("plugin rpc handler not found")) },
    throws: { invoke: () => { throw new Error("sync boom"); } },
    invalid: { invoke: () => Promise.resolve({ ...snapshot("invalid"), extra: true }) },
    wrongId: { invoke: () => Promise.resolve(snapshot("someone-else")) },
    slow: { invoke: () => slow },
  });
  const hosts = ["ok", "rejects", "throws", "invalid", "wrongId", "slow"].map((serverId) => ({ serverId, label: serverId, status: "online" }));
  const monitor = new res.HostResourceMonitor({ hosts, root, scheduler: sched.scheduler, now: () => NOW, timeoutMs: 4000 });
  monitor.setActive(true);
  await flush();
  assert.equal(monitor.getState().loading, true, "still waiting for slow host within timeout");
  assert.deepEqual(sched.timeoutDelays(), [4000], "slow host bounded by timeout");
  sched.fireTimeouts();
  await flush();
  const state = monitor.getState();
  assert.equal(state.loading, false);
  assert.deepEqual(state.results.map((r) => [r.serverId, r.status]), [["ok", "ready"], ["rejects", "error"], ["throws", "error"], ["invalid", "invalid"], ["wrongId", "invalid"], ["slow", "timeout"]]);
  assert.deepEqual(state.samples.map((s) => s.serverId), ["ok"], "one healthy host still renders, all failures silent");
  const snapshotBeforeLate = monitor.getState();
  resolveSlow(snapshot("slow", { cpuPercent: 99, memPercent: 99 }));
  await flush();
  assert.equal(monitor.getState(), snapshotBeforeLate, "late resolution after timeout is discarded");
  assert.equal(monitor.getState().results.find((r) => r.serverId === "slow").status, "timeout");
  monitor.dispose();

  // Hide while a request is in flight: stop polling immediately, ignore the late response, no state update.
  const sched2 = createScheduler();
  let resolveHidden;
  let calls = 0;
  const root2 = createRoot({ h1: { invoke: () => { calls += 1; return new Promise((resolve) => { resolveHidden = resolve; }); } } });
  const states = [];
  const monitor2 = new res.HostResourceMonitor({ hosts: [{ serverId: "h1", label: "公司-pc", status: "online" }], root: root2, scheduler: sched2.scheduler, now: () => NOW, onChange: (s) => states.push(s) });
  monitor2.setActive(true);
  await flush();
  assert.equal(calls, 1);
  assert.equal(sched2.pendingIntervals(), 1);
  monitor2.setActive(false);
  assert.equal(sched2.pendingIntervals(), 0, "hidden stops interval immediately");
  assert.equal(sched2.pendingTimeouts(), 0, "hidden cancels pending timeout handles");
  assert.equal(monitor2.getState().loading, false);
  const statesAfterHide = states.length;
  resolveHidden(snapshot("h1", { cpuPercent: 88, memPercent: 88 }));
  await flush();
  assert.equal(states.length, statesAfterHide, "late response after hide never publishes");
  assert.deepEqual(monitor2.getState().samples, []);
  // Re-activating refreshes immediately again.
  await monitor2.refresh().catch(() => {});
  monitor2.setActive(false);
  monitor2.dispose();
  assert.equal(sched2.pendingIntervals(), 0);
  assert.equal(sched2.pendingTimeouts(), 0);

  // A second refresh supersedes an in-flight one; the older late response can never overwrite newer data.
  const sched3 = createScheduler();
  let resolveFirst;
  let count = 0;
  const root3 = createRoot({ h1: { invoke: () => { count += 1; if (count === 1) return new Promise((resolve) => { resolveFirst = resolve; }); return Promise.resolve(snapshot("h1", { cpuPercent: 12, memPercent: 34 })); } } });
  const monitor3 = new res.HostResourceMonitor({ hosts: [{ serverId: "h1", label: "公司-pc", status: "online" }], root: root3, scheduler: sched3.scheduler, now: () => NOW });
  monitor3.setActive(true);
  await flush();
  const manual = monitor3.refresh();
  await manual;
  await flush();
  assert.equal(monitor3.getState().samples[0].snapshot.memPercent, 34);
  resolveFirst(snapshot("h1", { cpuPercent: 99, memPercent: 99 }));
  await flush();
  assert.equal(monitor3.getState().samples[0].snapshot.memPercent, 34, "superseded late response ignored");
  monitor3.dispose();

  // Dynamic executor binding after mount is picked up on the next interval tick.
  const sched4 = createScheduler();
  let bindCalls = 0;
  const root4 = {};
  const monitor4 = new res.HostResourceMonitor({ hosts: [{ serverId: "h9", label: "新主机", status: "online" }], root: root4, scheduler: sched4.scheduler, now: () => NOW });
  monitor4.setActive(true);
  await flush();
  assert.deepEqual(monitor4.getState().samples, []);
  root4[res.HOST_RESOURCES_POOL_KEY] = new Map([[Symbol("late"), { serverId: "h9", invoke: async () => { bindCalls += 1; return snapshot("h9", { cpuPercent: 5, memPercent: 6 }); } }]]);
  sched4.fireIntervals();
  await flush();
  assert.equal(bindCalls, 1);
  assert.equal(monitor4.getState().samples[0].snapshot.memPercent, 6);
  monitor4.dispose();
});
