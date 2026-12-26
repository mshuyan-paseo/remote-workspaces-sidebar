/**
 * R153 r2 — X-01 Unicode code-point string bounds.
 *
 * cross-host-orchestrator v0.11.0 (fa9421dc) validates its public RPC strings
 * with Zod 4.6.7 `z.string().max(N)` (and slices with `Array.from(...)`, both
 * counting Unicode code points). RWS mirrors these schemas locally, so every
 * bounded string helper must count `Array.from(value).length`, never UTF-16
 * `.length`: one astral character has 2 UTF-16 code units but 1 code point.
 *
 * Each of the 10 R151 bounded string fields gets an explicit red-first
 * boundary at code points === max (UTF-16 length is 2*max → must be ACCEPTED)
 * and === max + 1 (must be REJECTED). The 3 bounded get-host-resources string
 * fields share the same helper and are pinned too. Unbounded astral payloads
 * (summaryLine/generatedAt/error) stay accepted verbatim.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as res from "../client/host-resource-monitor.ts";

const ASTRAL = "😀"; // U+1F600: 1 code point, 2 UTF-16 code units
const astral = (codePoints) => ASTRAL.repeat(codePoints);
const cp = (value) => Array.from(value).length;
const NOW = Date.parse("2026-12-26T12:00:00.000Z");

const baseHost = {
  serverId: "h1",
  label: "公司-pc",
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
};

const baseDoorbell = {
  waitKey: "wk-1",
  controllerAgentId: "agent-1",
  controllerTitle: "R138 调度",
  label: "等待空位：R138 家-pc 零 DSH 升级",
  filterSummary: "仅家-PC · 需 0 个 DSH 在跑",
  armedAt: NOW - 1000,
};

function view({ hosts = [baseHost], doorbells = [baseDoorbell] } = {}) {
  return {
    version: 1,
    role: "controller",
    generatedAt: "2026-12-26T12:00:00.000Z",
    doorbellPaused: false,
    summaryLine: "1 项任务正等主机空位 · 共 4 个会话在跑",
    hosts,
    doorbells,
  };
}

function parseHostField(field, value) {
  const parsed = res.parseOrchestratorView(view({ hosts: [{ ...baseHost, [field]: value }], doorbells: [] }));
  return parsed === null ? null : parsed.hosts[0][field];
}

function parseDoorbellField(field, value) {
  const parsed = res.parseOrchestratorView(view({ hosts: [], doorbells: [{ ...baseDoorbell, [field]: value }] }));
  return parsed === null ? null : parsed.doorbells[0][field];
}

function snapshot(serverId, over = {}) {
  return {
    serverId,
    hostname: "h1-host",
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

// ---------------------------------------------------------------------------
// R151 hosts[] bounded strings (3 fields; trimmed helper)
// ---------------------------------------------------------------------------
test("R153 r2 X-01 hosts[].serverId: trims then accepts 200 astral code points (UTF-16 length 400), rejects 201", () => {
  const max = astral(200);
  assert.equal(cp(max), 200);
  assert.equal(max.length, 400, "fixture is astral: UTF-16 length exceeds the old byte-like limit");
  const parsed = parseHostField("serverId", `  ${max}  `);
  assert.equal(parsed, max, "trimmed value at the code-point limit is accepted and returned trimmed");
  assert.equal(cp(parsed), 200);
  assert.equal(parseHostField("serverId", astral(201)), null, "201 code points rejected even though it is only 1 over");
});

test("R153 r2 X-01 hosts[].label: trims then accepts 120 astral code points (UTF-16 length 240), rejects 121", () => {
  const max = astral(120);
  assert.equal(cp(max), 120);
  assert.equal(max.length, 240);
  const parsed = parseHostField("label", ` ${max} `);
  assert.equal(parsed, max);
  assert.equal(cp(parsed), 120);
  assert.equal(parseHostField("label", astral(121)), null);
});

test("R153 r2 X-01 hosts[].statusText: trims then accepts 120 astral code points (UTF-16 length 240), rejects 121", () => {
  const max = astral(120);
  assert.equal(cp(max), 120);
  assert.equal(max.length, 240);
  const parsed = parseHostField("statusText", `\t${max}\n`);
  assert.equal(parsed, max);
  assert.equal(cp(parsed), 120);
  assert.equal(parseHostField("statusText", astral(121)), null);
});

// ---------------------------------------------------------------------------
// R151 doorbells[] bounded strings (5 fields; waitKey/controllerAgentId trimmed,
// controllerTitle/label/filterSummary raw)
// ---------------------------------------------------------------------------
test("R153 r2 X-01 doorbells[].waitKey: trims then accepts 64 astral code points (UTF-16 length 128), rejects 65", () => {
  const max = astral(64);
  assert.equal(cp(max), 64);
  assert.equal(max.length, 128);
  const parsed = parseDoorbellField("waitKey", `  ${max}  `);
  assert.equal(parsed, max);
  assert.equal(cp(parsed), 64);
  assert.equal(parseDoorbellField("waitKey", astral(65)), null);
});

test("R153 r2 X-01 doorbells[].controllerAgentId: trims then accepts 200 astral code points (UTF-16 length 400), rejects 201", () => {
  const max = astral(200);
  assert.equal(cp(max), 200);
  assert.equal(max.length, 400);
  const parsed = parseDoorbellField("controllerAgentId", ` ${max} `);
  assert.equal(parsed, max);
  assert.equal(cp(parsed), 200);
  assert.equal(parseDoorbellField("controllerAgentId", astral(201)), null);
});

test("R153 r2 X-01 doorbells[].controllerTitle: raw accepts 120 astral code points (UTF-16 length 240), rejects 121", () => {
  const max = astral(120);
  assert.equal(cp(max), 120);
  assert.equal(max.length, 240);
  assert.equal(parseDoorbellField("controllerTitle", max), max, "raw field keeps its astral payload verbatim");
  assert.equal(parseDoorbellField("controllerTitle", astral(121)), null);
});

test("R153 r2 X-01 doorbells[].label: raw accepts 80 astral code points (UTF-16 length 160), rejects 81", () => {
  const max = astral(80);
  assert.equal(cp(max), 80);
  assert.equal(max.length, 160);
  assert.equal(parseDoorbellField("label", max), max);
  assert.equal(parseDoorbellField("label", astral(81)), null);
});

test("R153 r2 X-01 doorbells[].filterSummary: raw accepts 300 astral code points (UTF-16 length 600), rejects 301", () => {
  const max = astral(300);
  assert.equal(cp(max), 300);
  assert.equal(max.length, 600);
  assert.equal(parseDoorbellField("filterSummary", max), max);
  assert.equal(parseDoorbellField("filterSummary", astral(301)), null);
  // The min(1) side also counts code points: a single astral character is non-empty.
  assert.equal(parseDoorbellField("filterSummary", ASTRAL), ASTRAL);
});

// ---------------------------------------------------------------------------
// R151 set-scheduler-control cancel_doorbell bounded strings (2 fields)
// ---------------------------------------------------------------------------
test("R153 r2 X-01 cancel_doorbell.controllerAgentId: trims then accepts 200 astral code points (UTF-16 length 400), rejects 201", () => {
  const max = astral(200);
  assert.equal(cp(max), 200);
  assert.equal(max.length, 400);
  const valid = res.validateSchedulerControlInput({ action: "cancel_doorbell", controllerAgentId: ` ${max} `, waitKey: "wk-1" });
  assert.ok(valid, "valid control input with astral agent id is accepted");
  assert.equal(valid.action, "cancel_doorbell");
  assert.equal(valid.controllerAgentId, max, "returned normalized copy is trimmed");
  assert.equal(valid.waitKey, "wk-1");
  assert.equal(res.validateSchedulerControlInput({ action: "cancel_doorbell", controllerAgentId: astral(201), waitKey: "wk-1" }), null);
});

test("R153 r2 X-01 cancel_doorbell.waitKey: trims then accepts 64 astral code points (UTF-16 length 128), rejects 65", () => {
  const max = astral(64);
  assert.equal(cp(max), 64);
  assert.equal(max.length, 128);
  const valid = res.validateSchedulerControlInput({ action: "cancel_doorbell", controllerAgentId: "agent-1", waitKey: ` ${max} ` });
  assert.ok(valid, "valid control input with astral waitKey is accepted");
  assert.equal(valid.controllerAgentId, "agent-1");
  assert.equal(valid.waitKey, max, "returned normalized copy is trimmed");
  assert.equal(res.validateSchedulerControlInput({ action: "cancel_doorbell", controllerAgentId: "agent-1", waitKey: astral(65) }), null);
});

// ---------------------------------------------------------------------------
// Shared helper scope: get-host-resources bounded strings (3 fields)
// ---------------------------------------------------------------------------
test("R153 r2 shared helper get-host-resources serverId: trims then accepts 200 astral code points (UTF-16 length 400), rejects 201", () => {
  const max = astral(200);
  assert.equal(cp(max), 200);
  assert.equal(max.length, 400);
  const parsed = res.parseHostResourceSnapshot(snapshot(` ${max} `), max);
  assert.ok(parsed, "snapshot with astral serverId at code-point limit is accepted");
  assert.equal(parsed.serverId, max, "serverId returned trimmed");
  assert.equal(cp(parsed.serverId), 200);
  assert.equal(res.parseHostResourceSnapshot(snapshot(astral(201))), null);
});

test("R153 r2 shared helper get-host-resources hostname: trims then accepts 255 astral code points (UTF-16 length 510), rejects 256", () => {
  const max = astral(255);
  assert.equal(cp(max), 255);
  assert.equal(max.length, 510);
  const parsed = res.parseHostResourceSnapshot(snapshot("h1", { hostname: ` ${max} ` }));
  assert.ok(parsed, "snapshot with astral hostname at code-point limit is accepted");
  assert.equal(parsed.hostname, max);
  assert.equal(cp(parsed.hostname), 255);
  assert.equal(res.parseHostResourceSnapshot(snapshot("h1", { hostname: astral(256) })), null);
});

test("R153 r2 shared helper get-host-resources platform: trims then accepts 32 astral code points (UTF-16 length 64), rejects 33", () => {
  const max = astral(32);
  assert.equal(cp(max), 32);
  assert.equal(max.length, 64);
  const parsed = res.parseHostResourceSnapshot(snapshot("h1", { platform: `\t${max}\t` }));
  assert.ok(parsed, "snapshot with astral platform at code-point limit is accepted");
  assert.equal(parsed.platform, max);
  assert.equal(cp(parsed.platform), 32);
  assert.equal(res.parseHostResourceSnapshot(snapshot("h1", { platform: astral(33) })), null);
});

// ---------------------------------------------------------------------------
// Other R151 string fields: only non-empty minima / unbounded payloads
// ---------------------------------------------------------------------------
test("R153 r2 X-01 other R151 strings: unbounded astral summaryLine/generatedAt/error stay accepted verbatim, empty strings still rejected", () => {
  const summaryLine = astral(1000);
  const generatedAt = astral(500);
  const error = astral(500);
  const parsed = res.parseOrchestratorView(view({
    hosts: [{ ...baseHost, error }],
    doorbells: [],
    // override below because view() helper does not take top-level string overrides
  }));
  assert.equal(parsed.hosts[0].error, error, "nullable error has no string upper bound and preserves astral text");
  const full = res.parseOrchestratorView({
    ...view({ doorbells: [] }),
    summaryLine,
    generatedAt,
  });
  assert.ok(full);
  assert.equal(full.summaryLine, summaryLine, "summaryLine is unbounded and preserved verbatim");
  assert.equal(full.generatedAt, generatedAt, "generatedAt is unbounded and preserved verbatim");
  assert.equal(res.parseOrchestratorView({ ...view({ doorbells: [] }), summaryLine: "" }), null, "empty summaryLine still rejected");
  assert.equal(res.parseOrchestratorView({ ...view({ doorbells: [] }), generatedAt: "" }), null, "empty generatedAt still rejected");
  assert.equal(res.parseOrchestratorView({ ...view({ doorbells: [] }), summaryLine: ASTRAL, generatedAt: ASTRAL }).summaryLine, ASTRAL);
});
