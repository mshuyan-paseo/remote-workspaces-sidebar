/**
 * R153 r3 — X-02: cross-host-orchestrator v0.11.0 (fa9421dc) real snapshot.
 *
 * Published fa9421dc:shared/host-resources.ts adds three optional fields to
 * the strict get-host-resources output:
 *   cpuAvg60s:       z.number().finite().min(0).max(1).nullable().optional()
 *   runningCount:    z.number().int().min(0).max(1_000_000).nullable().optional()
 *   dshRunningCount: z.number().int().min(0).max(1_000_000).nullable().optional()
 * fa9421dc:server/host-resources.ts:941-960 always emits all 19 keys.
 * Old CHO v0.10.1 emits the previous 16-key shape (three keys absent).
 *
 * These tests were written and executed red on the untouched parent 1dc96439
 * before the production parser/type was changed.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as res from "../client/host-resource-monitor.ts";

const NOW = Date.parse("2026-12-26T12:00:00.000Z");
const GB = 1024;
const OPTIONAL_KEYS = ["cpuAvg60s", "runningCount", "dshRunningCount"];

/** Exact CHO v0.11.0 fa9421dc get-host-resources output: 19 keys. */
function choV011Snapshot(serverId, over = {}) {
  return {
    serverId,
    hostname: `${serverId}-host`,
    platform: "win32",
    cpuCores: 16,
    cpuUsageRatio: 0.44,
    cpuUsedCores: 7.1,
    cpuPercent: 44,
    cpuReady: true,
    cpuAvg60s: 0.4375,
    totalMemMB: 64 * GB,
    availMemMB: 28 * GB,
    usedMemMB: 36 * GB,
    memUsageRatio: 0.5625,
    memPercent: 56,
    containerCapped: false,
    capacityState: "open",
    runningCount: 3,
    dshRunningCount: 2,
    sampledAt: NOW,
    ...over,
  };
}

/** Previous CHO v0.10.1 strict output: the same 16 keys, optional trio absent. */
function choV010Snapshot(serverId, over = {}) {
  const { cpuAvg60s: _cpuAvg60s, runningCount: _runningCount, dshRunningCount: _dshRunningCount, ...old } = choV011Snapshot(serverId, over);
  return old;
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
    pendingIntervals() { return intervals.size; },
  };
}

function createRoot(entries) {
  const root = {};
  const pool = new Map();
  for (const [serverId, invoke] of Object.entries(entries)) {
    pool.set(Symbol(serverId), { serverId, invoke });
  }
  root[res.HOST_RESOURCES_POOL_KEY] = pool;
  return root;
}

test("R153 r3 X-02 contract: real CHO v0.11.0 snapshot has exactly 19 keys; full-value snapshot is accepted, frozen and all three new fields are preserved", () => {
  const valid = choV011Snapshot("h1");
  assert.equal(Object.keys(valid).length, 19, "fixture mirrors fa9421dc:server/host-resources.ts:941-960 19-key output");
  assert.deepEqual(Object.keys(valid).slice(8, 9), ["cpuAvg60s"]);
  assert.deepEqual(Object.keys(valid).slice(16, 18), ["runningCount", "dshRunningCount"]);
  const parsed = res.parseHostResourceSnapshot(valid, "h1");
  assert.ok(parsed, "real CHO v0.11.0 19-key snapshot must not be rejected as having unknown keys");
  assert.deepEqual({ ...parsed }, valid);
  assert.notEqual(parsed, valid);
  assert.ok(Object.isFrozen(parsed));
  assert.equal(parsed.cpuAvg60s, 0.4375);
  assert.equal(parsed.runningCount, 3);
  assert.equal(parsed.dshRunningCount, 2);
});

test("R153 r3 X-02 null optionals: 19-key snapshot with cpuAvg60s/runningCount/dshRunningCount explicitly null is accepted and preserves null", () => {
  const valid = choV011Snapshot("h1", {
    cpuReady: false,
    cpuUsageRatio: null,
    cpuUsedCores: null,
    cpuPercent: null,
    cpuAvg60s: null,
    runningCount: null,
    dshRunningCount: null,
  });
  assert.equal(Object.keys(valid).length, 19);
  const parsed = res.parseHostResourceSnapshot(valid, "h1");
  assert.ok(parsed, "nullable optionals explicitly null are valid CHO v0.11.0 output");
  assert.deepEqual({ ...parsed }, valid);
  assert.equal(parsed.cpuAvg60s, null);
  assert.equal(parsed.runningCount, null);
  assert.equal(parsed.dshRunningCount, null);
  // Mixed null/value combinations on the optional trio.
  for (const trio of [
    { cpuAvg60s: 0, runningCount: null, dshRunningCount: 0 },
    { cpuAvg60s: null, runningCount: 0, dshRunningCount: null },
    { cpuAvg60s: 1, runningCount: 1_000_000, dshRunningCount: null },
  ]) {
    const parsedMixed = res.parseHostResourceSnapshot(choV011Snapshot("h1", trio), "h1");
    assert.ok(parsedMixed);
    assert.deepEqual({ ...parsedMixed }, choV011Snapshot("h1", trio));
  }
});

test("R153 r3 X-02 explicit undefined: each optional field present with undefined is treated as omitted and accepted", () => {
  for (const key of OPTIONAL_KEYS) {
    const raw = choV011Snapshot("h1", { [key]: undefined });
    assert.equal(Object.hasOwn(raw, key), true, `${key}: own property explicitly undefined`);
    const parsed = res.parseHostResourceSnapshot(raw, "h1");
    assert.ok(parsed, `${key}: explicit undefined optional is accepted`);
    assert.equal(parsed[key], undefined, `${key}: normalized value is undefined`);
    assert.equal(Object.hasOwn(parsed, key), true, `${key}: Zod optional output keeps an explicitly present undefined key`);
  }
  const allUndefined = res.parseHostResourceSnapshot(choV011Snapshot("h1", { cpuAvg60s: undefined, runningCount: undefined, dshRunningCount: undefined }), "h1");
  assert.ok(allUndefined);
  for (const key of OPTIONAL_KEYS) assert.equal(allUndefined[key], undefined);
});

test("R153 r3 X-02 backward compatibility: old CHO v0.10.1 16-key snapshot (optional trio absent) is accepted unchanged with exactly 16 own keys", () => {
  const oldSnapshot = choV010Snapshot("h1");
  assert.equal(Object.keys(oldSnapshot).length, 16);
  for (const key of OPTIONAL_KEYS) assert.equal(Object.hasOwn(oldSnapshot, key), false);
  const parsed = res.parseHostResourceSnapshot(oldSnapshot, "h1");
  assert.ok(parsed, "old 16-key snapshot must remain accepted");
  assert.deepEqual({ ...parsed }, oldSnapshot, "missing optionals stay absent — never injected as null/undefined");
  assert.equal(Object.keys(parsed).length, 16);
  for (const key of OPTIONAL_KEYS) {
    assert.equal(Object.hasOwn(parsed, key), false, `${key} not synthesized for old snapshot`);
    assert.equal(parsed[key], undefined);
  }
});

test("R153 r3 X-02 accepted boundaries: cpuAvg60s finite [0,1], running counts safe integers in [0,1_000_000] inclusive", () => {
  for (const value of [0, 1, 0.1234, 0.9999, -0]) {
    const parsed = res.parseHostResourceSnapshot(choV011Snapshot("h1", { cpuAvg60s: value }), "h1");
    assert.ok(parsed, `cpuAvg60s ${String(value)} at/in range accepted`);
    assert.equal(parsed.cpuAvg60s, value);
  }
  for (const field of ["runningCount", "dshRunningCount"]) {
    for (const value of [0, 1, 3, 999_999, 1_000_000, -0]) {
      const parsed = res.parseHostResourceSnapshot(choV011Snapshot("h1", { [field]: value }), "h1");
      assert.ok(parsed, `${field}=${String(value)} accepted`);
      assert.equal(parsed[field], value);
    }
  }
});

test("R153 r3 X-02 cpuAvg60s validation: rejects out-of-range, non-finite, wrong types (never coerces or accepts unknown keys)", () => {
  for (const { label, value } of [
    { label: "below zero -0.1", value: -0.1 },
    { label: "just below zero", value: -0.0001 },
    { label: "above one 1.5", value: 1.5 },
    { label: "just above one", value: 1.0001 },
    { label: "NaN", value: Number.NaN },
    { label: "+Infinity", value: Number.POSITIVE_INFINITY },
    { label: "-Infinity", value: Number.NEGATIVE_INFINITY },
    { label: "numeric string", value: "0.2" },
    { label: "boolean true", value: true },
    { label: "boolean false", value: false },
    { label: "object", value: {} },
    { label: "array", value: [0.2] },
    { label: "bigint", value: 1n },
  ]) {
    assert.equal(res.parseHostResourceSnapshot(choV011Snapshot("h1", { cpuAvg60s: value }), "h1"), null, `cpuAvg60s ${label} rejected`);
  }
});

test("R153 r3 X-02 runningCount validation: rejects fractions, negatives, over 1_000_000, unsafe integers, NaN/Infinity and wrong types", () => {
  for (const { label, value } of [
    { label: "negative -1", value: -1 },
    { label: "fraction 0.5", value: 0.5 },
    { label: "fraction 1.5", value: 1.5 },
    { label: "over max 1_000_001", value: 1_000_001 },
    { label: "over max 2_000_000", value: 2_000_000 },
    { label: "unsafe integer MAX_SAFE_INTEGER", value: Number.MAX_SAFE_INTEGER },
    { label: "unsafe integer MAX_SAFE_INTEGER+1", value: Number.MAX_SAFE_INTEGER + 1 },
    { label: "NaN", value: Number.NaN },
    { label: "+Infinity", value: Number.POSITIVE_INFINITY },
    { label: "-Infinity", value: Number.NEGATIVE_INFINITY },
    { label: "numeric string", value: "3" },
    { label: "boolean", value: true },
    { label: "object", value: {} },
    { label: "array", value: [3] },
    { label: "bigint", value: 3n },
  ]) {
    assert.equal(res.parseHostResourceSnapshot(choV011Snapshot("h1", { runningCount: value }), "h1"), null, `runningCount ${label} rejected`);
  }
});

test("R153 r3 X-02 dshRunningCount validation: rejects fractions, negatives, over 1_000_000, unsafe integers, NaN/Infinity and wrong types", () => {
  for (const { label, value } of [
    { label: "negative -1", value: -1 },
    { label: "fraction 0.5", value: 0.5 },
    { label: "fraction 2.5", value: 2.5 },
    { label: "over max 1_000_001", value: 1_000_001 },
    { label: "over max 2_000_000", value: 2_000_000 },
    { label: "unsafe integer MAX_SAFE_INTEGER", value: Number.MAX_SAFE_INTEGER },
    { label: "unsafe integer MAX_SAFE_INTEGER+1", value: Number.MAX_SAFE_INTEGER + 1 },
    { label: "NaN", value: Number.NaN },
    { label: "+Infinity", value: Number.POSITIVE_INFINITY },
    { label: "-Infinity", value: Number.NEGATIVE_INFINITY },
    { label: "numeric string", value: "2" },
    { label: "boolean", value: false },
    { label: "object", value: {} },
    { label: "array", value: [2] },
    { label: "bigint", value: 2n },
  ]) {
    assert.equal(res.parseHostResourceSnapshot(choV011Snapshot("h1", { dshRunningCount: value }), "h1"), null, `dshRunningCount ${label} rejected`);
  }
});

test("R153 r3 X-02 strictness preserved: valid 19-key + 20th unknown key is rejected; old 16-key + unknown is rejected; proxies still fail closed", () => {
  const valid19 = choV011Snapshot("h1");
  for (const extra of ["extra", "unknownField", "cpuAvg60", "running", "dshCount"]) {
    assert.equal(res.parseHostResourceSnapshot({ ...valid19, [extra]: 1 }, "h1"), null, `19-key snapshot + unknown ${extra} rejected`);
    assert.equal(res.parseHostResourceSnapshot({ ...choV010Snapshot("h1"), [extra]: 1 }, "h1"), null, `16-key snapshot + unknown ${extra} rejected`);
  }
  assert.equal(res.parseHostResourceSnapshot({ ...valid19, cpuAvg60s: 0.5, runningCount: 1, dshRunningCount: 0, extra: true }, "h1"), null);
  assert.equal(res.parseHostResourceSnapshot(new Proxy(valid19, {}), "h1"), null, "Proxy snapshot fails closed");
  // Sanity: dropping the unknown key makes the same object valid.
  assert.ok(res.parseHostResourceSnapshot({ ...valid19 }, "h1"));
});

test("R153 r3 X-02 HostResourceMonitor end-to-end: real 19-key snapshots (values and nulls) plus legacy 16-key host all reach ready samples; optionals survive to the monitor state", async () => {
  const sched = createScheduler();
  const full19 = choV011Snapshot("h1");
  const null19 = choV011Snapshot("h2", { cpuReady: false, cpuUsageRatio: null, cpuUsedCores: null, cpuPercent: null, cpuAvg60s: null, runningCount: null, dshRunningCount: null });
  const legacy16 = choV010Snapshot("h3");
  const root = createRoot({
    h1: async () => full19,
    h2: async () => null19,
    h3: async () => legacy16,
  });
  const monitor = new res.HostResourceMonitor({
    hosts: [
      { serverId: "h1", label: "公司-pc", status: "online" },
      { serverId: "h2", label: "家-PC", status: "online" },
      { serverId: "h3", label: "旧版主机", status: "online" },
    ],
    root,
    scheduler: sched.scheduler,
    now: () => NOW,
  });
  monitor.setActive(true);
  await flush();
  const state = monitor.getState();
  assert.equal(state.loading, false);
  assert.deepEqual(state.results.map((result) => result.status), ["ready", "ready", "ready"], "CHO v0.11.0 hosts must not be marked invalid");
  assert.deepEqual(state.results.map((result) => result.serverId), ["h1", "h2", "h3"]);
  assert.equal(state.samples.length, 3, "real 19-key snapshots produce valid monitor samples (so the mobile bar does not vanish)");
  const byId = Object.fromEntries(state.samples.map((sample) => [sample.serverId, sample]));
  assert.equal(byId.h1.label, "公司-pc");
  assert.equal(byId.h1.snapshot.cpuAvg60s, 0.4375);
  assert.equal(byId.h1.snapshot.runningCount, 3);
  assert.equal(byId.h1.snapshot.dshRunningCount, 2);
  assert.equal(byId.h1.snapshot.cpuPercent, 44);
  assert.equal(byId.h1.snapshot.memPercent, 56);
  assert.equal(byId.h2.snapshot.cpuAvg60s, null);
  assert.equal(byId.h2.snapshot.runningCount, null);
  assert.equal(byId.h2.snapshot.dshRunningCount, null);
  assert.equal(res.readyCpuPercent(byId.h2.snapshot), null, "unready 19-key host stays honest — never fabricated 0%");
  assert.equal(res.readyMemPercent(byId.h2.snapshot), 56);
  assert.equal(Object.keys(byId.h3.snapshot).length, 16, "legacy host sample stays 16-key");
  assert.equal(byId.h3.snapshot.runningCount, undefined);
  monitor.dispose();
  assert.equal(sched.pendingIntervals(), 0);
});
