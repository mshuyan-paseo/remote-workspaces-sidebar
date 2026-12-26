/**
 * R153 r3 — X-02 UI structure: real CHO v0.11.0 19-key get-host-resources
 * snapshots must flow through HostResourceMonitor into a visible mobile bar,
 * expanded rows and both detail-drawer modes (old-CHO degraded + full R151
 * scheduler). Before the parser fix every 19-key sample was dropped and the
 * whole bar returned null.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement as h } from "react";
import { act, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { assertCleanStructure, renderStructure, unmountStructure } from "../../scripts/ui-structure/structure-check.ts";
import { harness, resetHarness } from "../../scripts/ui-structure/harness-state.ts";
import { MobileHostResourceBar } from "../../client/host-resource-bar.tsx";
import * as res from "../../client/host-resource-monitor.ts";

const NOW = Date.parse("2026-12-26T12:00:00.000Z");
const GB = 1024;
const lightTheme = {
  colors: {
    surface0: "#ffffff", surface1: "#f4f4f5", surface2: "#e4e4e7", border: "#d4d4d8",
    foreground: "#09090b", foregroundMuted: "#71717a", accent: "#16a34a", accentForeground: "#ffffff",
    statusSuccess: "#22c55e", statusWarning: "#d97706", statusDanger: "#dc2626",
  },
  fontSize: { sm: 12, base: 14 },
};
const HOSTS = [
  { serverId: "h1", label: "公司-pc", status: "online" },
  { serverId: "h2", label: "家-PC", status: "online" },
  { serverId: "h3", label: "公司-笔记本", status: "online" },
  { serverId: "h4", label: "公司-pc-cage", status: "online" },
];

/** Exact 19-key output of published CHO v0.11.0 fa9421dc get-host-resources. */
function choV011Snapshot(serverId: string, over: Record<string, unknown> = {}) {
  return {
    serverId,
    hostname: `${serverId}-host`,
    platform: "win32",
    cpuCores: 16,
    cpuUsageRatio: 0.44,
    cpuUsedCores: 7,
    cpuPercent: 44,
    cpuReady: true,
    cpuAvg60s: 0.4125,
    totalMemMB: 32 * GB,
    availMemMB: 14 * GB,
    usedMemMB: 17.5 * GB,
    memUsageRatio: 0.55,
    memPercent: 55,
    containerCapped: false,
    capacityState: "open",
    runningCount: 2,
    dshRunningCount: 1,
    sampledAt: NOW,
    ...over,
  };
}

function previewSnapshots(): Record<string, any> {
  return {
    h1: choV011Snapshot("h1", { cpuCores: 8, cpuUsedCores: 3.1, cpuPercent: 38, totalMemMB: 63.7 * GB, usedMemMB: 37.4 * GB, memPercent: 59, containerCapped: true, cpuAvg60s: 0.3812, runningCount: 0, dshRunningCount: 0 }),
    h2: choV011Snapshot("h2", { cpuCores: 12, cpuUsedCores: 4.0, cpuPercent: 34, totalMemMB: 31.5 * GB, usedMemMB: 24.0 * GB, memPercent: 76, runningCount: 2, dshRunningCount: 1 }),
    h3: choV011Snapshot("h3", { cpuCores: 8, cpuUsedCores: 2.5, cpuPercent: 31, totalMemMB: 31.7 * GB, usedMemMB: 15.6 * GB, memPercent: 49, cpuAvg60s: null, runningCount: 2, dshRunningCount: null }),
    h4: choV011Snapshot("h4", { cpuCores: 4, cpuUsedCores: 0.4, cpuPercent: 9, totalMemMB: 15.6 * GB, usedMemMB: 7.9 * GB, memPercent: 51, containerCapped: true, cpuAvg60s: null, runningCount: null, dshRunningCount: null }),
  };
}

function schedulerHost(serverId: string, label: string, over: Record<string, unknown> = {}) {
  return {
    serverId, label, isLocal: false, isController: false, online: true, cpuReady: true,
    cpuPercent: 38, cpuAvg60s: 0.22, cpuCores: 8, cpuUsedCores: 3.1, memPercent: 59, memUsedGB: 37.4, memTotalGB: 63.7,
    availMemMB: 26_900, runningCount: 0, dshRunningCount: 0, stale: false, error: null,
    statusText: "可承接 · 空闲", statusTone: "ok", ...over,
  };
}

function fullView(over: Record<string, unknown> = {}) {
  return {
    version: 1,
    role: "controller",
    generatedAt: "2026-12-26T12:00:00.000Z",
    doorbellPaused: false,
    summaryLine: "1 项任务正等主机空位 · 共 4 个会话在跑（其余受前置/同仓约束，见需求胶囊）",
    hosts: [
      schedulerHost("h1", "公司-pc", { statusText: "可承接 · 空闲", statusTone: "ok" }),
      schedulerHost("h2", "家-PC", { runningCount: 2, statusText: "达内存安全线 · 2 在跑", statusTone: "busy" }),
      schedulerHost("h3", "公司-笔记本", { runningCount: 2, dshRunningCount: null, statusText: "可承接 · 2 在跑", statusTone: "ok" }),
      schedulerHost("h4", "公司-pc-cage", { isController: true, runningCount: null, dshRunningCount: null, statusText: "主控机 · 容器限额", statusTone: "controller" }),
    ],
    doorbells: [{
      waitKey: "wk-1", controllerAgentId: "agent-1", controllerTitle: "R138 调度",
      label: "等待空位：R138 家-pc 零 DSH 升级", filterSummary: "仅家-PC · 需 0 个 DSH 在跑", armedAt: NOW - 1000,
    }],
    ...over,
  };
}

interface PoolSpec {
  snapshot?: any;
  view?: any;
}
function installPool(specs: Record<string, PoolSpec>) {
  const pool = new Map<symbol, any>();
  for (const [serverId, spec] of Object.entries(specs)) {
    const entry: any = { serverId, invoke: () => Promise.resolve(spec.snapshot) };
    if (spec.view !== undefined) entry.invokeView = typeof spec.view === "function" ? spec.view : () => Promise.resolve(spec.view);
    pool.set(Symbol(serverId), entry);
  }
  (globalThis as any)[res.HOST_RESOURCES_POOL_KEY] = pool;
}
function clearPool() {
  delete (globalThis as any)[res.HOST_RESOURCES_POOL_KEY];
  res.resetHostResourcePreferences();
}
function barProps() {
  return { hosts: HOSTS, theme: lightTheme, layout: { compact: true, platform: "web" } } as any;
}
const flat = (style: any): Record<string, any> =>
  Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean).map(flat)) : style && typeof style === "object" ? style : {};
function textOf(node: ReactTestInstance | string): string {
  if (typeof node === "string") return node;
  let out = "";
  for (const child of node.children ?? []) out += typeof child === "string" ? child : textOf(child);
  return out;
}
function byTestId(renderer: ReactTestRenderer, testID: string): ReactTestInstance | null {
  const found = renderer.root.findAll((node) => typeof node.type === "string" && node.props.testID === testID);
  return found.length > 0 ? found[0] : null;
}
async function flushUi() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}
async function press(node: ReactTestInstance | null) {
  assert.ok(node, "press target exists");
  await act(async () => {
    await node!.props.onPress?.({});
  });
  await flushUi();
}

test("R153 r3 X-02 ui-structure: 19-key CHO v0.11.0 snapshots reach HostResourceMonitor and render the old-CHO degraded mobile bar, expanded 28px rows and full-width hardware cards", async () => {
  clearPool();
  resetHarness();
  const snaps = previewSnapshots();
  for (const snap of Object.values(snaps)) assert.equal(Object.keys(snap).length, 19, "UI fixture emits the real 19-key shape");
  // Old CHO entries: get-host-resources only, no invokeView/invokeControl.
  installPool({ h1: { snapshot: snaps.h1 }, h2: { snapshot: snaps.h2 }, h3: { snapshot: snaps.h3 }, h4: { snapshot: snaps.h4 } });
  const renderer = await renderStructure(h(MobileHostResourceBar, barProps()));
  await flushUi();
  assertCleanStructure(renderer.toJSON());
  const bar = byTestId(renderer, "host-resource-bar");
  assert.ok(bar, "19-key samples keep the mobile bar rendered instead of returning null");
  const summary = byTestId(renderer, "host-resource-summary")!;
  assert.ok(summary, "collapsed typographic summary exists");
  const summaryText = textOf(summary).replace(/\s+/g, " ").trim();
  for (const expected of ["公 38/59", "家 34/76", "本 31/49", "笼 9/51"]) assert.ok(summaryText.includes(expected), `19-key samples render summary ${expected}: ${summaryText}`);
  await press(summary);
  const details = byTestId(renderer, "host-resource-details")!;
  assert.ok(details, "expanded list renders from 19-key samples");
  const rows = renderer.root.findAll((node) => typeof node.type === "string" && typeof node.props.testID === "string" && node.props.testID.startsWith("host-resource-row-"));
  assert.equal(rows.length, 4, "all four 19-key hosts appear in the expanded state");
  for (const row of rows) assert.equal(flat(row.props.style).height, 28);
  assert.equal(textOf(byTestId(renderer, "host-resource-expanded-cpu-h3")!), "31%", "cpuAvg60s:null does not hide ready CPU percent");
  assert.equal(textOf(byTestId(renderer, "host-resource-expanded-cpu-h4")!), "9%");
  assert.equal(textOf(byTestId(renderer, "host-resource-expanded-mem-h2")!), "76%");
  await press(details);
  const drawer = byTestId(renderer, "host-resource-drawer");
  assert.ok(drawer, "degraded detail drawer opens from 19-key samples");
  assert.equal(textOf(byTestId(renderer, "host-resource-drawer-title")!), "主机资源详情");
  assert.equal(byTestId(renderer, "host-resource-pause-toggle"), null, "old CHO has no scheduler view");
  assert.equal(byTestId(renderer, "host-resource-scheduler-banner"), null);
  for (const sid of ["h1", "h2", "h3", "h4"]) {
    assert.ok(byTestId(renderer, `host-resource-detail-${sid}`), `${sid} full-width card rendered from 19-key snapshot`);
  }
  assert.equal(textOf(byTestId(renderer, "host-resource-cpu-sub-h1")!), "3.1 / 8 核");
  assert.equal(textOf(byTestId(renderer, "host-resource-mem-sub-h1")!), "37.4 / 63.7 GB");
  assert.equal(textOf(byTestId(renderer, "host-resource-cpu-percent-h3")!), "31%", "optional null cpuAvg60s does not affect existing CPU percentage");
  assert.equal(textOf(byTestId(renderer, "host-resource-status-badge-h1")!), "容器限额");
  assert.equal(byTestId(renderer, "host-resource-control-error"), null, "degraded 19-key path stays silent");
  await unmountStructure(renderer);
  clearPool();
});

test("R153 r3 X-02 ui-structure: 19-key snapshots also render the full R151 scheduler drawer — server summary, pause control, doorbell strip and four two-column cards", async () => {
  clearPool();
  resetHarness();
  const snaps = previewSnapshots();
  const view = fullView();
  installPool({
    h1: { snapshot: snaps.h1, view: () => Promise.resolve(view) },
    h2: { snapshot: snaps.h2 },
    h3: { snapshot: snaps.h3 },
    h4: { snapshot: snaps.h4 },
  });
  const renderer = await renderStructure(h(MobileHostResourceBar, barProps()));
  await flushUi();
  assertCleanStructure(renderer.toJSON());
  const bar = byTestId(renderer, "host-resource-bar");
  assert.ok(bar, "full scheduler mode keeps the bar visible with 19-key hardware samples");
  const summary = byTestId(renderer, "host-resource-summary")!;
  assert.ok(summary);
  assert.ok(textOf(summary).replace(/\s+/g, " ").includes("公 38/59"));
  await press(summary);
  await press(byTestId(renderer, "host-resource-details"));
  const drawer = byTestId(renderer, "host-resource-drawer");
  assert.ok(drawer, "full scheduler detail drawer opens");
  assert.equal(textOf(byTestId(renderer, "host-resource-drawer-title")!), "主机资源与调度");
  const pause = byTestId(renderer, "host-resource-pause-toggle");
  assert.ok(pause, "pause/resume pill present");
  assert.equal(pause!.props.accessibilityLabel, "暂停唤醒");
  assert.equal(textOf(byTestId(renderer, "host-resource-scheduler-summary")!), view.summaryLine, "single-source summary rendered with 19-key resources");
  assert.ok(byTestId(renderer, "host-resource-doorbells"), "doorbell waiting strip rendered");
  assert.ok(byTestId(renderer, "host-resource-doorbell-wk-1"));
  for (const sid of ["h1", "h2", "h3", "h4"]) {
    const card = byTestId(renderer, `host-resource-detail-${sid}`);
    assert.ok(card, `${sid} card rendered in full scheduler mode`);
    const cols = byTestId(renderer, `host-resource-cols-${sid}`)!;
    assert.equal(flat(cols.props.style).flexDirection, "row");
    assert.equal(flat(byTestId(renderer, `host-resource-cpu-col-${sid}`)!.props.style).flex, 1);
    assert.equal(flat(byTestId(renderer, `host-resource-mem-col-${sid}`)!.props.style).flex, 1);
  }
  assert.equal(textOf(byTestId(renderer, "host-resource-status-badge-h2")!), "达内存安全线 · 2 在跑");
  assert.equal(textOf(byTestId(renderer, "host-resource-status-badge-h4")!), "主控机 · 容器限额");
  assert.equal(textOf(byTestId(renderer, "host-resource-cpu-sub-h1")!), "3.1 / 8 核");
  assert.equal(textOf(byTestId(renderer, "host-resource-mem-sub-h1")!), "37.4 / 63.7 GB");
  assert.equal(byTestId(renderer, "host-resource-control-error"), null);
  await unmountStructure(renderer);
  clearPool();
});
