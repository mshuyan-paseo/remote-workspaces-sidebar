/**
 * R153 — 1:1 mobile UI v2 structure contract:
 *  1. resource bar fused into surface1, dot-free typographic summary + compact
 *     28px single-line expanded rows with separate CPU/memory values;
 *  2. compact 26px toolbar chips + collapse-all with invisible hitSlop;
 *  3. search bar hidden by default (zero nodes / zero filtering) and the new
 *     settings switch saving showSearchBar through applyPreferenceChange;
 *  4. full-width two-column detail drawer with R151 scheduler view, pause,
 *     doorbell cancel, busy re-entry protection, sanitized failure hint and
 *     old-CHO graceful fallback.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement as h } from "react";
import { act, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { assertCleanStructure, renderStructure, unmountStructure } from "../../scripts/ui-structure/structure-check.ts";
import { harness, resetHarness } from "../../scripts/ui-structure/harness-state.ts";
import { HostTreeSidebarView } from "../../client/host-tree-view.tsx";
import { HostTreeSettingsScreen } from "../../client/settings-screen.tsx";
import { MobileHostResourceBar } from "../../client/host-resource-bar.tsx";
import * as res from "../../client/host-resource-monitor.ts";
import { applyPreferenceChange, hostTreePreferencesSchema } from "../../shared/preferences.ts";

const NOW = Date.parse("2026-12-26T12:00:00.000Z");
const GB = 1024;

const lightTheme = {
  colors: {
    surface0: "#ffffff",
    surface1: "#f4f4f5",
    surface2: "#e4e4e7",
    border: "#d4d4d8",
    foreground: "#09090b",
    foregroundMuted: "#71717a",
    accent: "#16a34a",
    accentForeground: "#ffffff",
    statusSuccess: "#22c55e",
    statusWarning: "#d97706",
    statusDanger: "#dc2626",
  },
  fontSize: { sm: 12, base: 14 },
};
const darkTheme = {
  colors: {
    surface0: "#111827",
    surface1: "#1f2937",
    surface2: "#374151",
    border: "#374151",
    foreground: "#f9fafb",
    foregroundMuted: "#9ca3af",
    accent: "#4ade80",
    accentForeground: "#052e16",
    statusSuccess: "#22c55e",
    statusWarning: "#f59e0b",
    statusDanger: "#f87171",
  },
  fontSize: { sm: 12, base: 14 },
};

const HOSTS = [
  { serverId: "h1", label: "公司-pc", status: "online" },
  { serverId: "h2", label: "家-PC", status: "online" },
  { serverId: "h3", label: "公司-笔记本", status: "online" },
  { serverId: "h4", label: "公司-pc-cage", status: "online" },
];

function snapshot(serverId: string, over: Record<string, unknown> = {}) {
  return {
    serverId,
    hostname: `${serverId}-host`,
    platform: "win32",
    cpuCores: 16,
    cpuUsageRatio: 0.44,
    cpuUsedCores: 7,
    cpuPercent: 44,
    cpuReady: true,
    // R153 r3 X-02: emit the real CHO v0.11.0 19-key get-host-resources shape.
    cpuAvg60s: 0.4375,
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

/** Preview-mobile-v2 panel ③ hardware values: 38/59, 34/76, 31/49, 9/51. */
function previewSnapshots(): Record<string, any> {
  return {
    h1: snapshot("h1", { cpuCores: 8, cpuUsedCores: 3.1, cpuPercent: 38, totalMemMB: 63.7 * GB, usedMemMB: 37.4 * GB, memPercent: 59, containerCapped: true }),
    h2: snapshot("h2", { cpuCores: 12, cpuUsedCores: 4.0, cpuPercent: 34, totalMemMB: 31.5 * GB, usedMemMB: 24.0 * GB, memPercent: 76 }),
    h3: snapshot("h3", { cpuCores: 8, cpuUsedCores: 2.5, cpuPercent: 31, totalMemMB: 31.7 * GB, usedMemMB: 15.6 * GB, memPercent: 49 }),
    h4: snapshot("h4", { cpuCores: 4, cpuUsedCores: 0.4, cpuPercent: 9, totalMemMB: 15.6 * GB, usedMemMB: 7.9 * GB, memPercent: 51, containerCapped: true }),
  };
}

function schedulerHost(serverId: string, over: Record<string, unknown> = {}) {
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

function doorbell(over: Record<string, unknown> = {}) {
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

function fullView(over: Record<string, unknown> = {}) {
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

interface PoolSpec {
  snapshot?: any;
  invoke?: () => any;
  view?: any;
  control?: (input: any) => any;
}

function installPool(specs: Record<string, PoolSpec>) {
  const pool = new Map<symbol, any>();
  for (const [serverId, spec] of Object.entries(specs)) {
    const invoke = spec.invoke ?? (() => Promise.resolve(spec.snapshot));
    const entry: any = { serverId, invoke };
    if (spec.view !== undefined) entry.invokeView = typeof spec.view === "function" ? spec.view : () => Promise.resolve(spec.view);
    if (spec.control) entry.invokeControl = spec.control;
    pool.set(Symbol(serverId), entry);
  }
  (globalThis as any)[res.HOST_RESOURCES_POOL_KEY] = pool;
  return pool;
}

function clearPool() {
  delete (globalThis as any)[res.HOST_RESOURCES_POOL_KEY];
  res.resetHostResourcePreferences();
}

const flat = (style: any): Record<string, any> =>
  Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean).map(flat)) : style && typeof style === "object" ? style : {};
const norm = (value: string) => value.replace(/\s+/g, " ").trim();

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
function allWithTestIdPrefix(renderer: ReactTestRenderer, prefix: string): ReactTestInstance[] {
  return renderer.root.findAll((node) => typeof node.type === "string" && typeof node.props.testID === "string" && node.props.testID.startsWith(prefix));
}
async function flushUi(ms = 0) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}
async function press(node: ReactTestInstance | null) {
  assert.ok(node, "press target exists");
  await act(async () => {
    await node.props.onPress?.({});
  });
  await flushUi();
}
function barProps(extra: Record<string, unknown> = {}) {
  return { hosts: HOSTS, theme: lightTheme, layout: { compact: true, platform: "web" }, ...extra } as any;
}

// ---------------------------------------------------------------------------
// 1. Resource bar default graphical bars + rings variant (direct-open summary, no intermediate expanded list)
// ---------------------------------------------------------------------------
test("R153/R160/R160-r2 ui-structure: default graphical bars stay fused in surface2 with no dot — 14px aliases, dual bottom-up fill tracks, right stacked 11px/500 tabular values, restrained colors, compact ~36px row with invisible hitSlop, direct-open summary", async () => {
  clearPool();
  const snaps = previewSnapshots();
  snaps.h3.memPercent = 88;
  installPool({ h1: { snapshot: snaps.h1 }, h2: { snapshot: snaps.h2 }, h3: { snapshot: snaps.h3 }, h4: { snapshot: snaps.h4 } });
  const renderer = await renderStructure(h(MobileHostResourceBar, barProps()));
  await flushUi();
  assertCleanStructure(renderer.toJSON());
  const bar = byTestId(renderer, "host-resource-bar")!;
  assert.ok(bar);
  const barStyle = flat(bar.props.style);
  assert.equal(barStyle.backgroundColor, lightTheme.colors.surface2, "R160 fused into the official quota surface2 gray block");
  assert.notEqual(barStyle.backgroundColor, lightTheme.colors.surface0);
  assert.equal(barStyle.borderBottomWidth, 1);
  assert.equal(barStyle.borderBottomColor, lightTheme.colors.border);
  for (const forbidden of ["borderTopWidth", "borderLeftWidth", "borderRightWidth", "borderWidth", "borderRadius", "boxShadow", "elevation"]) {
    assert.ok(!barStyle[forbidden], `frameless: no ${forbidden}`);
  }
  const summary = byTestId(renderer, "host-resource-summary")!;
  assert.ok(summary, "graphical summary renders");
  assert.equal(summary.props.accessibilityRole, "button");
  assert.equal(summary.props.accessibilityLabel, "主机资源用量，点击查看详情");
  assert.equal(summary.props.accessibilityState, undefined, "R160 r2 removes the expand/collapse state");
  assert.equal(summary.props["aria-expanded"], undefined);
  const summaryStyle = flat(summary.props.style);
  assert.equal(summaryStyle.paddingHorizontal, 16);
  assert.equal(summaryStyle.minHeight, 36, "R160 compact official-quota-like visual height ~36px");
  assert.equal(summary.props.hitSlop?.top, 4);
  assert.equal(summary.props.hitSlop?.bottom, 4);
  assert.ok(summaryStyle.minHeight + summary.props.hitSlop.top + summary.props.hitSlop.bottom >= 44, "invisible vertical hitSlop keeps a ≥44px touch target");
  const row = byTestId(renderer, "host-resource-summary-row")!;
  assert.equal(flat(row.props.style).gap, 6, "R160 r2 equal host columns use one 6px gap token");
  assert.equal(flat(row.props.style).alignItems, "center");
  assert.equal(textOf(summary).includes("●"), false, "no glaring green dot remains");
  assert.equal(byTestId(renderer, "host-resource-overflow-badge"), null, "four regular hosts fit with no +K");
  assert.equal(byTestId(renderer, "host-resource-details"), null, "no intermediate four-row list");
  assert.equal(byTestId(renderer, "host-resource-drawer"), null, "drawer closed before press");
  assert.equal(allWithTestIdPrefix(renderer, "host-resource-ring-").length, 0, "default bars style renders no rings");
  for (const [sid, shortName, cpuText, memText] of [
    ["h1", "公", "38", "59"],
    ["h2", "家", "34", "76"],
    ["h3", "本", "31", "88"],
    ["h4", "笼", "9", "51"],
  ] as const) {
    const item = byTestId(renderer, `host-resource-chip-${sid}`)!;
    assert.ok(item, `graphical host item ${sid} exists`);
    const itemStyle = flat(item.props.style);
    assert.equal(itemStyle.flexGrow, 1, "four hosts share equal flex:1 widths");
    assert.equal(itemStyle.flexShrink, 1);
    assert.equal(itemStyle.flexBasis, 0);
    assert.equal(itemStyle.minWidth, 0);
    assert.equal(itemStyle.flexDirection, "row");
    assert.equal(itemStyle.alignItems, "center");
    assert.equal(itemStyle.gap, 5);
    const name = byTestId(renderer, `host-resource-chip-name-${sid}`)!;
    assert.equal(textOf(name).trim(), shortName);
    const nameStyle = flat(name.props.style);
    const expectedNameColor = sid === "h2" ? lightTheme.colors.statusWarning : sid === "h3" ? lightTheme.colors.statusDanger : lightTheme.colors.foregroundMuted;
    assert.equal(nameStyle.color, expectedNameColor, `${sid} alias follows high-load peak, otherwise muted`);
    assert.equal(nameStyle.fontSize, 14, "alias stays 14px like the native quota row");
    assert.equal(nameStyle.fontWeight, "400");
    const cpuNode = byTestId(renderer, `host-resource-value-cpu-${sid}`)!;
    const memNode = byTestId(renderer, `host-resource-value-mem-${sid}`)!;
    assert.equal(textOf(cpuNode), cpuText);
    assert.equal(textOf(memNode), memText);
    const cpuStyle = flat(cpuNode.props.style);
    const memStyle = flat(memNode.props.style);
    assert.equal(cpuStyle.fontSize, 11, "R160 r2 right stacked values 10.5~11px");
    assert.equal(memStyle.fontSize, 11);
    assert.equal(cpuStyle.fontWeight, "500");
    assert.equal(memStyle.fontWeight, "500");
    assert.ok(Array.isArray(cpuStyle.fontVariant) && cpuStyle.fontVariant.includes("tabular-nums"));
    assert.ok(Array.isArray(memStyle.fontVariant) && memStyle.fontVariant.includes("tabular-nums"));
    assert.equal(cpuStyle.color, lightTheme.colors.foreground, `${sid} normal CPU value uses deep foreground`);
    const expectedMemColor = sid === "h2" ? lightTheme.colors.statusWarning : sid === "h3" ? lightTheme.colors.statusDanger : lightTheme.colors.foregroundMuted;
    assert.equal(memStyle.color, expectedMemColor, `${sid} memory value uses muted normal / amber ≥65 / soft red ≥85`);
    for (const kind of ["cpu", "mem"] as const) {
      const track = byTestId(renderer, `host-resource-meter-${kind}-track-${sid}`)!;
      const ts = flat(track.props.style);
      assert.equal(ts.width, 5);
      assert.equal(ts.height, 18);
      assert.equal(ts.borderRadius, 2.5);
      assert.equal(ts.backgroundColor, "#dedee3");
      const fill = byTestId(renderer, `host-resource-meter-${kind}-fill-${sid}`)!;
      const fs = flat(fill.props.style);
      const expectedPercent = kind === "cpu" ? Number(cpuText) : Number(memText);
      assert.equal(fs.height, `${expectedPercent}%`, `${sid} ${kind} fill grows from bottom by true percent`);
      assert.equal(fs.bottom, 0);
      assert.equal(fs.position, "absolute");
      assert.equal(fs.backgroundColor, kind === "cpu" ? lightTheme.colors.foreground : expectedMemColor);
    }
  }
  const visible = textOf(bar);
  for (const forbidden of ["插件", "▾", "多机资源", "在线"]) {
    assert.equal(visible.includes(forbidden), false, `visible text never contains ${forbidden}`);
  }
  // Direct press opens drawer without inserting the removed intermediate list.
  await press(summary);
  assert.equal(byTestId(renderer, "host-resource-details"), null, "no intermediate rows after press");
  assert.ok(byTestId(renderer, "host-resource-drawer"), "pressing top summary opens drawer directly");
  await unmountStructure(renderer);
  // Dark theme: same surface2 token, adaptive normal tracks/values and threshold colors.
  clearPool();
  installPool({ h1: { snapshot: snaps.h1 }, h2: { snapshot: snaps.h2 }, h3: { snapshot: snaps.h3 }, h4: { snapshot: snaps.h4 } });
  const dark = await renderStructure(h(MobileHostResourceBar, barProps({ theme: darkTheme })));
  await flushUi();
  assert.equal(flat(byTestId(dark, "host-resource-bar")!.props.style).backgroundColor, darkTheme.colors.surface2);
  assert.equal(flat(byTestId(dark, "host-resource-value-cpu-h1")!.props.style).color, darkTheme.colors.foreground);
  assert.equal(flat(byTestId(dark, "host-resource-value-mem-h1")!.props.style).color, darkTheme.colors.foregroundMuted);
  assert.equal(flat(byTestId(dark, "host-resource-value-mem-h2")!.props.style).color, darkTheme.colors.statusWarning);
  assert.equal(flat(byTestId(dark, "host-resource-value-mem-h3")!.props.style).color, darkTheme.colors.statusDanger);
  assert.equal(flat(byTestId(dark, "host-resource-meter-cpu-track-h1")!.props.style).backgroundColor, darkTheme.colors.border + "80", "dark track uses semi-transparent border token");
  await unmountStructure(dark);
  clearPool();
});

test("R153/R160/R160-r2 ui-structure: rings style renders concentric pure-RN arc rings in the same surface2 36px row with right stacked values, restrained colors and direct-open summary (no intermediate list)", async () => {
  clearPool();
  const snaps = previewSnapshots();
  snaps.h3.memPercent = 88;
  snaps.h4.cpuReady = false;
  snaps.h4.cpuPercent = 42;
  snaps.h4.cpuUsedCores = 7;
  installPool({ h1: { snapshot: snaps.h1 }, h2: { snapshot: snaps.h2 }, h3: { snapshot: snaps.h3 }, h4: { snapshot: snaps.h4 } });
  const renderer = await renderStructure(h(MobileHostResourceBar, barProps({ styleVariant: "rings" })));
  await flushUi();
  assertCleanStructure(renderer.toJSON());
  const bar = byTestId(renderer, "host-resource-bar")!;
  assert.equal(flat(bar.props.style).backgroundColor, lightTheme.colors.surface2, "rings share the same fused surface2 block");
  const summary = byTestId(renderer, "host-resource-summary")!;
  assert.equal(summary.props.accessibilityState, undefined);
  assert.equal(summary.props["aria-expanded"], undefined);
  assert.equal(summary.props.hitSlop?.top, 4);
  assert.equal(summary.props.hitSlop?.bottom, 4);
  assert.equal(allWithTestIdPrefix(renderer, "host-resource-meter-cpu-track-").length, 0, "rings style renders no bar tracks");
  assert.equal(byTestId(renderer, "host-resource-details"), null, "no intermediate expanded rows exist in rings style");
  for (const [sid, cpuText, memText, cpuColor, memColor, aliasColor] of [
    ["h1", "38", "59", lightTheme.colors.foreground, lightTheme.colors.foregroundMuted, lightTheme.colors.foregroundMuted],
    ["h2", "34", "76", lightTheme.colors.foreground, lightTheme.colors.statusWarning, lightTheme.colors.statusWarning],
    ["h3", "31", "88", lightTheme.colors.foreground, lightTheme.colors.statusDanger, lightTheme.colors.statusDanger],
    ["h4", "—", "51", lightTheme.colors.foregroundMuted, lightTheme.colors.foregroundMuted, lightTheme.colors.foregroundMuted],
  ] as const) {
    assert.equal(flat(byTestId(renderer, `host-resource-chip-name-${sid}`)!.props.style).color, aliasColor, `${sid} alias color`);
    assert.equal(textOf(byTestId(renderer, `host-resource-value-cpu-${sid}`)!), cpuText);
    assert.equal(textOf(byTestId(renderer, `host-resource-value-mem-${sid}`)!), memText);
    const vs = flat(byTestId(renderer, `host-resource-value-cpu-${sid}`)!.props.style);
    const ms = flat(byTestId(renderer, `host-resource-value-mem-${sid}`)!.props.style);
    assert.equal(vs.fontSize, 11);
    assert.equal(ms.fontSize, 11);
    assert.ok(Array.isArray(vs.fontVariant) && vs.fontVariant.includes("tabular-nums"));
    assert.equal(vs.color, cpuColor, `${sid} CPU value color`);
    assert.equal(ms.color, memColor, `${sid} memory value color`);
    const outer = byTestId(renderer, `host-resource-ring-cpu-${sid}`)!;
    const inner = byTestId(renderer, `host-resource-ring-mem-${sid}`)!;
    assert.ok(outer && inner, `${sid} outer CPU + inner memory rings render as pure RN views`);
    assert.equal(flat(outer.props.style).width, 24);
    assert.equal(flat(outer.props.style).height, 24);
    assert.equal(flat(inner.props.style).width, 16);
    assert.equal(flat(inner.props.style).height, 16);
    const outerTrack = byTestId(renderer, `host-resource-ring-cpu-track-${sid}`)!;
    const innerTrack = byTestId(renderer, `host-resource-ring-mem-track-${sid}`)!;
    for (const track of [outerTrack, innerTrack]) {
      const ts = flat(track.props.style);
      assert.equal(ts.borderWidth, 3, "track stroke 3px");
      assert.equal(ts.borderStyle, "solid", "cross-platform solid circular border");
      assert.equal(ts.borderColor, "#dedee3", "approved light track color");
    }
    if (sid === "h4") {
      assert.equal(byTestId(renderer, `host-resource-ring-cpu-full-${sid}`), null);
      assert.equal(byTestId(renderer, `host-resource-ring-cpu-right-clip-${sid}`), null, "cpuReady:false outer ring shows base track only");
      assert.equal(byTestId(renderer, `host-resource-ring-cpu-cap-start-${sid}`), null);
    } else {
      assert.ok(byTestId(renderer, `host-resource-ring-cpu-cap-start-${sid}`), `${sid} CPU arc carries round start cap`);
      assert.ok(byTestId(renderer, `host-resource-ring-cpu-cap-end-${sid}`), `${sid} CPU arc carries round end cap`);
      assert.equal(flat(byTestId(renderer, `host-resource-ring-cpu-cap-start-${sid}`)!.props.style).backgroundColor, cpuColor);
    }
    assert.ok(byTestId(renderer, `host-resource-ring-mem-cap-end-${sid}`), `${sid} memory arc carries round end cap`);
    assert.equal(flat(byTestId(renderer, `host-resource-ring-mem-cap-end-${sid}`)!.props.style).backgroundColor, memColor);
  }
  // h1 CPU 38% (≤180°) uses only the right half; h1 memory 59% (>180°) adds the left half.
  assert.ok(byTestId(renderer, "host-resource-ring-cpu-right-rot-h1"));
  assert.equal(byTestId(renderer, "host-resource-ring-cpu-left-rot-h1"), null);
  assert.ok(byTestId(renderer, "host-resource-ring-mem-right-rot-h1"));
  assert.ok(byTestId(renderer, "host-resource-ring-mem-left-rot-h1"));
  await press(summary);
  assert.equal(byTestId(renderer, "host-resource-details"), null, "pressing rings summary never opens an intermediate list");
  assert.ok(byTestId(renderer, "host-resource-drawer"), "pressing rings summary opens detail drawer directly");
  await unmountStructure(renderer);
  clearPool();
});
// ---------------------------------------------------------------------------
// 4. Redesigned full-width two-column drawer + scheduler + fallback
// ---------------------------------------------------------------------------
test("R153 ui-structure: old-CHO degraded drawer — full-width white rounded two-column cards, no scheduler banner/pause/doorbells, container-limit badge only when relevant, honest sub-lines, compact segmented footer", async () => {
  clearPool();
  resetHarness();
  const snaps = previewSnapshots();
  snaps.h3.cpuUsedCores = null; // ready but missing used cores → explicit em-dash fallback
  snaps.h4.cpuReady = false;
  snaps.h4.cpuUsedCores = 7; // raw value must be ignored while not ready
  snaps.h4.cpuPercent = 42;
  snaps.h4.containerCapped = false;
  installPool({ h1: { snapshot: snaps.h1 }, h2: { snapshot: snaps.h2 }, h3: { snapshot: snaps.h3 }, h4: { snapshot: snaps.h4 } });
  let h1Calls = 0;
  const pool: any = (globalThis as any)[res.HOST_RESOURCES_POOL_KEY];
  for (const [id, entry] of pool.entries()) {
    if (entry.serverId === "h1") {
      entry.invoke = () => {
        h1Calls += 1;
        return Promise.resolve(h1Calls === 1 ? snaps.h1 : { ...snaps.h1, memPercent: 92 });
      };
    }
    void id;
  }
  const renderer = await renderStructure(h(MobileHostResourceBar, barProps()));
  await flushUi();
  assert.equal(byTestId(renderer, "host-resource-details"), null, "R160 r2: pressing the top summary opens the drawer directly with no intermediate rows");
  await press(byTestId(renderer, "host-resource-summary"));
  const drawer = byTestId(renderer, "host-resource-drawer")!;
  assert.ok(drawer, "drawer opened");
  assertCleanStructure(renderer.toJSON());
  const drawerStyle = flat(drawer.props.style);
  assert.equal(drawerStyle.width, "100%");
  assert.equal(drawerStyle.backgroundColor, lightTheme.colors.surface1);
  assert.equal(drawerStyle.borderTopLeftRadius, 20);
  assert.equal(drawerStyle.borderTopRightRadius, 20);
  assert.equal(drawerStyle.borderTopWidth, 1);
  assert.equal(drawerStyle.borderTopColor, lightTheme.colors.border);
  assert.equal(drawerStyle.paddingHorizontal, 14);
  assert.ok(byTestId(renderer, "host-resource-grabber"), "small grabber present");
  assert.equal(textOf(byTestId(renderer, "host-resource-drawer-title")!), "主机资源详情");
  assert.equal(byTestId(renderer, "host-resource-pause-toggle"), null, "no pause button without an authoritative view");
  assert.equal(byTestId(renderer, "host-resource-scheduler-banner"), null, "no scheduler overview bar in degraded mode");
  assert.equal(byTestId(renderer, "host-resource-doorbells"), null);
  assert.equal(byTestId(renderer, "host-resource-control-error"), null);
  const drawerText = norm(textOf(drawer));
  assert.equal(drawerText.includes("容器限额："), false, "no verbose 容器限额：是/否 line remains");
  assert.equal(drawerText.includes("主机资源与调度"), false);

  const cards = ["h1", "h2", "h3", "h4"].map((sid) => byTestId(renderer, `host-resource-detail-${sid}`)!);
  for (const card of cards) {
    assert.ok(card, "each sampled host renders a card");
    const style = flat(card.props.style);
    assert.equal(style.backgroundColor, lightTheme.colors.surface0, "white card on gray drawer");
    assert.equal(style.borderWidth, 1);
    assert.equal(style.borderColor, lightTheme.colors.border);
    assert.equal(style.borderRadius, 12);
    assert.equal(style.paddingHorizontal, 12);
    assert.equal(style.paddingVertical, 10);
    assert.equal(style.gap, 8);
  }
  // Badge only for containerCapped; none for uncapped hosts.
  assert.equal(textOf(byTestId(renderer, "host-resource-status-badge-h1")!), "容器限额");
  assert.equal(byTestId(renderer, "host-resource-status-badge-h2"), null);
  assert.equal(byTestId(renderer, "host-resource-status-badge-h3"), null);
  assert.equal(byTestId(renderer, "host-resource-status-badge-h4"), null);
  for (const sid of ["h1", "h2", "h3", "h4"]) {
    const card = byTestId(renderer, `host-resource-detail-${sid}`)!;
    const dot = byTestId(renderer, `host-resource-dot-${sid}`)!;
    assert.ok(dot, `${sid} dot`);
    const dotStyle = flat(dot.props.style);
    assert.equal(dotStyle.width, 7);
    assert.equal(dotStyle.height, 7);
    assert.equal(dotStyle.borderRadius, 999);
    const name = byTestId(renderer, `host-resource-detail-name-${sid}`)!;
    const ns = flat(name.props.style);
    assert.equal(ns.fontSize, 13);
    assert.equal(ns.fontWeight, "600");
    assert.equal(ns.color, lightTheme.colors.foreground);
    assert.equal(ns.flexShrink, 1);
    assert.equal(ns.minWidth, 0);
    assert.equal(name.props.numberOfLines, 1);
    const cols = byTestId(renderer, `host-resource-cols-${sid}`)!;
    const cs = flat(cols.props.style);
    assert.equal(cs.flexDirection, "row");
    assert.equal(cs.gap, 12);
    for (const kind of ["cpu", "mem"]) {
      const col = byTestId(renderer, `host-resource-${kind}-col-${sid}`)!;
      const colStyle = flat(col.props.style);
      assert.equal(colStyle.flex, 1);
      assert.equal(colStyle.minWidth, 0);
      assert.ok(cols.findAll((n) => n === col).length === 1, `${sid} ${kind} column is a direct inside of the 50/50 row`);
      const track = byTestId(renderer, `host-resource-${kind}-bar-${sid}`)!;
      const fill = byTestId(renderer, `host-resource-${kind}-fill-${sid}`)!;
      const ts = flat(track.props.style);
      assert.equal(ts.height, 4);
      assert.equal(ts.borderRadius, 999);
      assert.equal(ts.backgroundColor, lightTheme.colors.surface2);
      assert.equal(ts.overflow, "hidden");
      assert.equal(flat(fill.props.style).height, 4);
      assert.equal(flat(fill.props.style).borderRadius, 999);
    }
  }
  const expectMetric = (sid: string, kind: "cpu" | "mem", percentText: string, subText: string) => {
    const pct = byTestId(renderer, `host-resource-${kind}-percent-${sid}`)!;
    const sub = byTestId(renderer, `host-resource-${kind}-sub-${sid}`)!;
    assert.equal(textOf(pct), percentText, `${sid} ${kind} percent`);
    assert.equal(textOf(sub), subText, `${sid} ${kind} sub-line`);
    const ps = flat(pct.props.style);
    assert.equal(ps.fontSize, 12.5);
    assert.equal(ps.fontWeight, "600");
    assert.ok(ps.fontVariant.includes("tabular-nums"));
    const ss = flat(sub.props.style);
    assert.equal(ss.fontSize, 10.5);
    assert.equal(ss.color, lightTheme.colors.foregroundMuted);
    return { pctStyle: ps, subStyle: ss };
  };
  const h1Cpu = expectMetric("h1", "cpu", "38%", "3.1 / 8 核");
  expectMetric("h1", "mem", "59%", "37.4 / 63.7 GB");
  const h2Cpu = expectMetric("h2", "cpu", "34%", "4.0 / 12 核");
  const h2Mem = expectMetric("h2", "mem", "76%", "24.0 / 31.5 GB");
  expectMetric("h3", "cpu", "31%", "已用 — / 共 8 核");
  expectMetric("h3", "mem", "49%", "15.6 / 31.7 GB");
  expectMetric("h4", "cpu", "—", "采样中…");
  expectMetric("h4", "mem", "51%", "7.9 / 15.6 GB");
  assert.equal(h1Cpu.pctStyle.color, lightTheme.colors.foreground, "normal percent uses restrained foreground");
  assert.equal(h2Mem.pctStyle.color, lightTheme.colors.statusWarning, "≥65% memory percent turns amber");
  assert.equal(h2Cpu.pctStyle.color, lightTheme.colors.foreground);
  assert.equal(flat(byTestId(renderer, "host-resource-cpu-fill-h1")!.props.style).width, "38%");
  assert.equal(flat(byTestId(renderer, "host-resource-mem-fill-h1")!.props.style).width, "59%");
  assert.equal(flat(byTestId(renderer, "host-resource-mem-fill-h2")!.props.style).width, "76%");
  assert.equal(flat(byTestId(renderer, "host-resource-cpu-fill-h1")!.props.style).backgroundColor, lightTheme.colors.foreground, "normal fill is restrained neutral, never green");
  assert.equal(flat(byTestId(renderer, "host-resource-mem-fill-h2")!.props.style).backgroundColor, lightTheme.colors.statusWarning, "warning fill amber");
  assert.equal(flat(byTestId(renderer, "host-resource-cpu-fill-h4")!.props.style).width, "0%");
  assert.equal(flat(byTestId(renderer, "host-resource-cpu-fill-h4")!.props.style).backgroundColor, lightTheme.colors.foregroundMuted);
  assert.equal(flat(byTestId(renderer, "host-resource-cpu-percent-h4")!.props.style).color, lightTheme.colors.foregroundMuted);
  const degradedText = norm(textOf(drawer));
  for (const forbidden of ["7.0 / 8 核", "0.0 / 8 核", "0.0/8核", "7.0/8核", "42%"]) {
    assert.equal(degradedText.includes(forbidden), false, `degraded drawer never shows ${forbidden}`);
  }

  // Footer: segmented refresh period on the left, compact manual refresh on the right.
  const group = byTestId(renderer, "host-resource-interval-group")!;
  const gs = flat(group.props.style);
  assert.equal(gs.backgroundColor, lightTheme.colors.surface2);
  assert.equal(gs.borderRadius, 8);
  assert.equal(gs.padding, 2);
  assert.equal(gs.flex, 1);
  for (const sec of [5, 10, 15, 30]) {
    const button = byTestId(renderer, `host-resource-interval-${sec}`)!;
    assert.ok(button);
    const bs = flat(button.props.style);
    assert.equal(bs.height, 30);
    assert.equal(bs.flex, 1);
    assert.equal(bs.borderRadius, 6);
    const selected = sec === 10;
    assert.equal(button.props.accessibilityState?.selected, selected);
    assert.equal(button.props["aria-selected"], selected, `explicit aria-selected for ${sec}s`);
    assert.equal(bs.backgroundColor, selected ? lightTheme.colors.surface0 : "transparent");
    const label = button.findAll((n) => String(n.type) === "Text")[0]!;
    assert.equal(textOf(label), `${sec}s`);
    assert.equal(flat(label.props.style).fontSize, 12);
    assert.equal(flat(label.props.style).fontWeight, selected ? "600" : "500");
  }
  const refresh = byTestId(renderer, "host-resource-refresh")!;
  const rs = flat(refresh.props.style);
  assert.equal(rs.height, 34);
  assert.equal(rs.paddingHorizontal, 14);
  assert.equal(rs.borderRadius, 8);
  assert.equal(rs.borderColor, lightTheme.colors.border);
  assert.equal(rs.backgroundColor, lightTheme.colors.surface0);
  assert.equal(textOf(refresh), "手动刷新");
  const close = byTestId(renderer, "host-resource-close")!;
  const cls = flat(close.props.style);
  assert.equal(cls.width, 28);
  assert.equal(cls.height, 28);
  assert.equal(cls.borderRadius, 999);
  assert.equal(cls.backgroundColor, lightTheme.colors.surface2);
  assert.equal(textOf(close), "✕");
  assert.equal(close.props.accessibilityLabel, "关闭");

  await press(byTestId(renderer, "host-resource-interval-5"));
  assert.equal(res.readHostResourcePreferences().intervalSec, 5);
  assert.equal(byTestId(renderer, "host-resource-interval-5")!.props["aria-selected"], true);
  assert.equal(byTestId(renderer, "host-resource-interval-10")!.props["aria-selected"], false);
  for (const sec of [15, 30, 10]) await press(byTestId(renderer, `host-resource-interval-${sec}`));
  assert.equal(res.readHostResourcePreferences().intervalSec, 10);

  const beforeCalls = h1Calls;
  await press(refresh);
  assert.equal(h1Calls, beforeCalls + 1, "manual refresh invokes CHO immediately");
  assert.ok(textOf(byTestId(renderer, "host-resource-mem-percent-h1")!).includes("92%"), "cards refresh live while drawer stays open");
  assert.ok(textOf(byTestId(renderer, "host-resource-summary")!).includes("92"), "summary also reflects refreshed memory");

  await press(close);
  assert.equal(byTestId(renderer, "host-resource-drawer"), null, "close dismisses the drawer");
  await unmountStructure(renderer);
  clearPool();
});

test("R153 ui-structure: full scheduler drawer — title/pause pill/close, single-source summaryLine, doorbell label+filterSummary+cancel, server statusText/statusTone badges, pause/resume/cancel through set-scheduler-control and zero doorbell whitespace", async () => {
  clearPool();
  resetHarness();
  const snaps = previewSnapshots();
  let current: any = fullView();
  const controlInputs: any[] = [];
  const h1Calls = { resources: 0, views: 0, controls: 0 };
  installPool({
    h1: {
      snapshot: snaps.h1,
      invoke: () => { h1Calls.resources += 1; return Promise.resolve(snaps.h1); },
      view: () => { h1Calls.views += 1; return Promise.resolve(current); },
      control: (input: any) => {
        h1Calls.controls += 1;
        controlInputs.push(input);
        if (input.action === "set_paused") {
          current = fullView({
            doorbellPaused: input.paused,
            summaryLine: input.paused ? "自动唤醒已暂停 · 共 4 个会话在跑 · 1 项等待空位" : fullView().summaryLine,
          });
        } else {
          current = fullView({
            doorbellPaused: current.doorbellPaused,
            summaryLine: "自动唤醒已暂停 · 共 4 个会话在跑",
            doorbells: current.doorbells.filter((d: any) => !(d.controllerAgentId === input.controllerAgentId && d.waitKey === input.waitKey)),
          });
        }
        return Promise.resolve(current);
      },
    },
    h2: { snapshot: snaps.h2 },
    h3: { snapshot: snaps.h3 },
    h4: { snapshot: snaps.h4 },
  });
  const renderer = await renderStructure(h(MobileHostResourceBar, barProps()));
  await flushUi();
  await press(byTestId(renderer, "host-resource-summary"));
  const drawer = byTestId(renderer, "host-resource-drawer")!;
  assert.ok(drawer, "drawer opens");
  assertCleanStructure(renderer.toJSON());
  assert.equal(textOf(byTestId(renderer, "host-resource-drawer-title")!), "主机资源与调度");
  const pause = byTestId(renderer, "host-resource-pause-toggle")!;
  assert.ok(pause, "pause pill present only with authoritative view");
  assert.equal(pause.props.accessibilityLabel, "暂停唤醒");
  assert.ok(norm(textOf(pause)).includes("暂停唤醒"));
  const ps = flat(pause.props.style);
  assert.equal(ps.height, 28);
  assert.equal(ps.borderRadius, 999);
  assert.equal(ps.borderWidth, 1);
  assert.equal(ps.borderColor, lightTheme.colors.border);
  assert.equal(ps.backgroundColor, lightTheme.colors.surface0);
  // Title row holds title + right-side pause and close.
  const close = byTestId(renderer, "host-resource-close")!;
  assert.ok(close);
  const banner = byTestId(renderer, "host-resource-scheduler-banner")!;
  assert.ok(banner, "one-line scheduler summary bar");
  const bs = flat(banner.props.style);
  assert.equal(bs.backgroundColor, lightTheme.colors.surface2);
  assert.equal(bs.borderRadius, 10);
  assert.equal(bs.paddingHorizontal, 12);
  assert.equal(bs.paddingVertical, 8);
  const summaryText = byTestId(renderer, "host-resource-scheduler-summary")!;
  assert.equal(textOf(summaryText), current.summaryLine, "server summaryLine is rendered verbatim from the single authoritative source");
  assert.equal(norm(textOf(banner)), current.summaryLine, "no locally invented sub-line or ticking countdown");
  // Doorbell strip appears only because doorbells.length > 0.
  const doorbells = byTestId(renderer, "host-resource-doorbells")!;
  assert.ok(doorbells, "doorbell area present when waiting items exist");
  const bell = byTestId(renderer, "host-resource-doorbell-wk-1")!;
  assert.ok(bell);
  const bellText = norm(textOf(bell));
  assert.ok(bellText.includes("等待空位：R138 家-pc 零 DSH 升级"));
  assert.ok(bellText.includes("仅家-PC · 需 0 个 DSH 在跑"));
  const cancel = byTestId(renderer, "host-resource-doorbell-cancel-wk-1")!;
  assert.ok(cancel);
  assert.equal(norm(textOf(cancel)), "取消");
  const cancelStyle = flat(cancel.props.style);
  assert.equal(cancelStyle.height, 24);
  assert.equal(cancelStyle.paddingHorizontal, 9);
  assert.equal(cancelStyle.borderRadius, 6);
  assert.equal(cancelStyle.backgroundColor, lightTheme.colors.surface1);
  assert.equal(cancelStyle.borderColor, lightTheme.colors.border);
  // Server-derived badges and micro dots.
  for (const [sid, text, tone] of [
    ["h1", "可承接 · 空闲", "ok"],
    ["h2", "达内存安全线 · 2 在跑", "busy"],
    ["h3", "可承接 · 2 在跑", "ok"],
    ["h4", "主控机 · 容器限额", "controller"],
  ] as const) {
    const badge = byTestId(renderer, `host-resource-status-badge-${sid}`)!;
    assert.ok(badge, `${sid} badge`);
    assert.equal(textOf(badge), text, "server statusText verbatim");
    const bstyle = flat(badge.props.style);
    assert.equal(bstyle.borderRadius, 999);
    const dot = byTestId(renderer, `host-resource-dot-${sid}`)!;
    const dotColor = flat(dot.props.style).backgroundColor;
    const badgeTextStyle = flat(badge.findAll((n) => String(n.type) === "Text")[0]!.props.style);
    assert.equal(badgeTextStyle.fontSize, 11);
    assert.equal(badgeTextStyle.fontWeight, "500");
    const badgeTextColor = badgeTextStyle.color;
    assert.equal(dotColor, badgeTextColor, `${sid} dot shares the tone text color`);
    if (tone === "ok") assert.equal(dotColor, lightTheme.colors.statusSuccess);
    else if (tone === "busy") assert.equal(dotColor, lightTheme.colors.statusWarning);
    else assert.equal(dotColor, lightTheme.colors.foregroundMuted, "controller tone is neutral/soft like the approved preview");
    assert.notEqual(bstyle.backgroundColor, lightTheme.colors.surface0, "tone badge uses a soft tinted/neutral background");
  }
  assert.equal(textOf(drawer).includes("容器限额："), false);

  // Pause -> set_paused{paused:true} -> authoritative updated summary/paused label.
  await press(byTestId(renderer, "host-resource-pause-toggle"));
  assert.deepEqual(controlInputs[0], { action: "set_paused", paused: true });
  assert.equal(current.doorbellPaused, true);
  assert.equal(textOf(byTestId(renderer, "host-resource-scheduler-summary")!), "自动唤醒已暂停 · 共 4 个会话在跑 · 1 项等待空位");
  let toggle = byTestId(renderer, "host-resource-pause-toggle")!;
  assert.equal(toggle.props.accessibilityLabel, "恢复唤醒");
  assert.ok(norm(textOf(toggle)).includes("恢复唤醒"));
  assert.equal(toggle.props.disabled, false);
  // Resume -> set_paused{paused:false}.
  await press(toggle);
  assert.deepEqual(controlInputs[1], { action: "set_paused", paused: false });
  assert.equal(current.doorbellPaused, false);
  toggle = byTestId(renderer, "host-resource-pause-toggle")!;
  assert.equal(toggle.props.accessibilityLabel, "暂停唤醒");
  // Cancel -> owner-scoped cancel_doorbell; updated view removes the whole waiting strip with no blank gap.
  await press(byTestId(renderer, "host-resource-doorbell-cancel-wk-1"));
  assert.deepEqual(controlInputs[2], { action: "cancel_doorbell", controllerAgentId: "agent-1", waitKey: "wk-1" });
  assert.equal(h1Calls.controls, 3, "each real press sends exactly one control RPC to the controller");
  assert.equal(byTestId(renderer, "host-resource-doorbell-wk-1"), null);
  assert.equal(byTestId(renderer, "host-resource-doorbells"), null, "zero leftover waiting-space block when doorbells become empty");
  assert.equal(textOf(byTestId(renderer, "host-resource-scheduler-summary")!), "自动唤醒已暂停 · 共 4 个会话在跑");
  assert.equal(byTestId(renderer, "host-resource-control-error"), null);
  assert.ok(textOf(byTestId(renderer, "host-resource-status-badge-h1")!).includes("可承接 · 空闲"), "server badge survives controls");
  await unmountStructure(renderer);
  clearPool();
});

test("R153 ui-structure: scheduler control busy/sanitized failure — pending disables pause/cancel and blocks re-entry, raw error text never reaches the drawer, fixed Chinese hint shown and cleared on close", async () => {
  clearPool();
  resetHarness();
  const snaps = previewSnapshots();
  let resolveControl: ((value: any) => void) | null = null;
  let rejectControl: ((error: any) => void) | null = null;
  let mode: "pending" | "reject" = "pending";
  let calls = 0;
  const initial = fullView();
  installPool({
    h1: {
      snapshot: snaps.h1,
      view: () => Promise.resolve(initial),
      control: () => {
        calls += 1;
        return new Promise((resolve, reject) => {
          if (mode === "pending") resolveControl = resolve;
          else rejectControl = reject;
        });
      },
    },
    h2: { snapshot: snaps.h2 },
    h3: { snapshot: snaps.h3 },
    h4: { snapshot: snaps.h4 },
  });
  const renderer = await renderStructure(h(MobileHostResourceBar, barProps()));
  await flushUi();
  await press(byTestId(renderer, "host-resource-summary"));
  const pause = byTestId(renderer, "host-resource-pause-toggle")!;
  await act(async () => { pause.props.onPress?.({}); });
  await flushUi();
  assert.equal(calls, 1);
  let pendingPause = byTestId(renderer, "host-resource-pause-toggle")!;
  let pendingCancel = byTestId(renderer, "host-resource-doorbell-cancel-wk-1")!;
  assert.equal(pendingPause.props.disabled, true, "pause is disabled while control is in flight");
  assert.equal(pendingCancel.props.disabled, true, "doorbell cancel is disabled while control is in flight");
  await press(pendingPause);
  await press(pendingCancel);
  assert.equal(calls, 1, "concurrent clicks are rejected while busy — no duplicate RPC");
  assert.equal(textOf(byTestId(renderer, "host-resource-scheduler-summary")!), initial.summaryLine, "no optimistic fake state while pending");

  // Resolve the first call with the updated authoritative view; then trigger a rejection with a raw secret-bearing error.
  const pausedSummary = "自动唤醒已暂停 · 共 4 个会话在跑 · 1 项等待位";
  resolveControl!(fullView({ doorbellPaused: true, summaryLine: pausedSummary }));
  await flushUi();
  assert.equal(textOf(byTestId(renderer, "host-resource-scheduler-summary")!), pausedSummary, "resolved control publishes the authoritative view");
  assert.equal(byTestId(renderer, "host-resource-pause-toggle")!.props.accessibilityLabel, "恢复唤醒");
  assert.equal(byTestId(renderer, "host-resource-pause-toggle")!.props.disabled, false);
  const rawSecret = "EACCES /home/alice/private/creds.json Bearer ghp_supersecrettoken";
  mode = "reject";
  await press(byTestId(renderer, "host-resource-pause-toggle"));
  await flushUi();
  assert.equal(calls, 2);
  await act(async () => { rejectControl!(new Error(rawSecret)); });
  await flushUi();
  const error = byTestId(renderer, "host-resource-control-error")!;
  assert.ok(error, "sanitized failure hint rendered inline");
  const errorText = textOf(error);
  assert.match(errorText, /[\u4e00-\u9fff]/);
  for (const forbidden of ["EACCES", "alice", "private", "creds", "ghp_", "/home", "Bearer"]) assert.equal(errorText.includes(forbidden), false, `raw failure never leaked: ${forbidden}`);
  assert.equal(norm(textOf(byTestId(renderer, "host-resource-drawer")!)).includes("ghp_"), false);
  assert.equal(byTestId(renderer, "host-resource-pause-toggle")!.props.disabled, false, "button re-enabled after failure");
  assert.equal(textOf(byTestId(renderer, "host-resource-scheduler-summary")!), pausedSummary, "previous authoritative view kept on failure");
  assert.deepEqual(harness.toastCalls, [], "no raw error toast/toast spam");
  await press(byTestId(renderer, "host-resource-close"));
  assert.equal(byTestId(renderer, "host-resource-drawer"), null);
  assert.equal(byTestId(renderer, "host-resource-control-error"), null, "closing the drawer clears the failure hint");
  await unmountStructure(renderer);
  clearPool();
});

// ---------------------------------------------------------------------------
// 2. Compact toolbar + 3. hidden search / settings switch
// ---------------------------------------------------------------------------
function makeProject(id: string, displayName: string, hostId = "h1") {
  return { ref: { kind: "project", key: `["${hostId}","${id}"]`, hostId, id }, hostId, displayName, rootPath: `/work/${id}`, kind: "git", iconRevision: null };
}
function makeWorkspace(project: any, id: string, indicator: string) {
  return {
    ref: { kind: "workspace", key: `["${project.hostId}","${id}"]`, hostId: project.hostId, id },
    hostId: project.hostId, project: project.ref, pinnedAt: null, labels: [], background: false, branch: null,
    createdAt: "2026-12-01T00:00:00Z", lastPromptAt: null, parentAgent: null, parentWorkspace: null,
    indicator, indicatorLabel: null, id, projectId: project.ref.id, projectDisplayName: project.displayName,
    projectRootPath: project.rootPath, directory: project.rootPath, projectKind: "git", kind: "worktree", name: id, title: null,
    status: indicator, statusEnteredAt: null, archivingAt: null, diffStat: null, metadata: {},
  };
}
function sidebarProps(extra: Record<string, unknown> = {}) {
  return {
    theme: lightTheme,
    layout: { compact: false, platform: "web" },
    active: { workspace: null, agent: null },
    navigation: { openWorkspace() {}, openAgent() {}, openTerminal() {}, openProject() {} },
    dismiss() {},
    ...extra,
  } as any;
}
function readySettings(values: Record<string, unknown>, revision = "1") {
  harness.settingsOverride = {
    status: "ready",
    values: hostTreePreferencesSchema.parse(values),
    revision,
    saving: false,
    saveError: null,
    error: null,
    save: async () => true,
    reload: async () => {},
    reset: async () => true,
  };
}
function textNodes(renderer: ReactTestRenderer, text: string) {
  return renderer.root.findAll((node) => String(node.type) === "Text" && (node.children ?? []).some((child) => typeof child === "string" && child.includes(text)));
}
function searchInputs(renderer: ReactTestRenderer) {
  return renderer.root.findAll((node) => String(node.type) === "TextInput" && node.props.accessibilityLabel === "搜索主机与工作区");
}

test("R153 ui-structure: toolbar is compact again — every ToolbarChip is a 26px-high pill (radius 6, 12px text, active surface2/600) with hitSlop 9/9/4/4 and collapse-all is a 26×26 hitSlop 9 box; strict nowrap still preserved", async () => {
  clearPool();
  resetHarness();
  installPool({ h1: { snapshot: previewSnapshots().h1 } });
  const project = makeProject("p1", "演示项目");
  harness.hosts = [{ serverId: "h1", label: "公司-pc", status: "online" }];
  harness.clientState.projects = [project];
  harness.clientState.workspaces = [makeWorkspace(project, "运行工作区", "running")];
  readySettings({ showSearchBar: false });
  const renderer = await renderStructure(h(HostTreeSidebarView, sidebarProps()));
  await flushUi();
  assertCleanStructure(renderer.toJSON());
  for (const [label, active] of [["按主机", true], ["按状态", false], ["最近 ↓", true], ["名称", false], ["运行优先", true]] as const) {
    const chip = renderer.root.findAll((node) => node.props.accessibilityLabel === label && typeof node.props.onPress === "function")[0]!;
    assert.ok(chip, `${label} chip exists`);
    const style = flat(chip.props.style);
    assert.equal(style.height, 26, `${label}: compact 26px visual height`);
    assert.equal(style.paddingHorizontal, 8);
    assert.equal(style.paddingVertical, 4);
    assert.equal(style.borderRadius, 6);
    assert.equal(style.borderWidth, 1);
    assert.equal(style.borderColor, lightTheme.colors.border);
    assert.equal(style.backgroundColor, active ? lightTheme.colors.surface2 : "transparent");
    assert.equal(style.minWidth, undefined, `${label}: no 44px visual stretching`);
    assert.equal(style.minHeight, undefined);
    assert.deepEqual(chip.props.hitSlop, { top: 9, bottom: 9, left: 4, right: 4 });
    assert.equal(26 + chip.props.hitSlop.top + chip.props.hitSlop.bottom, 44, `${label}: invisible hit height reaches 44`);
    const text = chip.findAll((n) => String(n.type) === "Text")[0]!;
    const ts = flat(text.props.style);
    assert.equal(ts.fontSize, 12);
    assert.equal(ts.fontWeight, active ? "600" : "400");
    assert.equal(ts.color, active ? lightTheme.colors.foreground : lightTheme.colors.foregroundMuted);
  }
  const collapse = renderer.root.findAll((n) => n.props.testID === "host-tree-collapse-all")[0]!;
  assert.ok(collapse);
  const cs = flat(collapse.props.style);
  assert.equal(cs.width, 26);
  assert.equal(cs.height, 26);
  assert.equal(cs.borderRadius, 6);
  assert.equal(cs.alignItems, "center");
  assert.equal(cs.justifyContent, "center");
  assert.equal(cs.flexShrink, 0);
  assert.deepEqual(collapse.props.hitSlop, { top: 9, bottom: 9, left: 9, right: 9 });
  assert.equal(26 + collapse.props.hitSlop.top + collapse.props.hitSlop.bottom, 44, "collapse-all invisible hit height reaches 44");
  const toolbar = byTestId(renderer, "host-tree-toolbar")!;
  const ts2 = flat(toolbar.props.style);
  assert.equal(ts2.flexWrap, "nowrap");
  assert.equal(ts2.flexDirection, "row");
  const scroll = byTestId(renderer, "host-tree-toolbar-scroll")!;
  assert.equal(scroll.props.horizontal, true);
  assert.equal(flat(scroll.props.style).flex, 1);
  assert.equal(flat(scroll.props.style).minWidth, 0);
  // Real activation still toggles the active chip style.
  await press(renderer.root.findAll((n) => n.props.accessibilityLabel === "按状态" && typeof n.props.onPress === "function")[0]!);
  const statusChip = renderer.root.findAll((n) => n.props.accessibilityLabel === "按状态" && typeof n.props.onPress === "function")[0]!;
  assert.equal(flat(statusChip.props.style).backgroundColor, lightTheme.colors.surface2);
  assert.equal(flat(statusChip.findAll((n) => String(n.type) === "Text")[0]!.props.style).fontWeight, "600");
  await unmountStructure(renderer);
  clearPool();
});

test("R153 ui-structure: search bar renders zero nodes by default (content unfiltered, toolbar still present); enabled state filters normally and turning it off clears any residual query/filter; settings switch shows hint, defaults off and saves showSearchBar", async () => {
  clearPool();
  resetHarness();
  const project = makeProject("p1", "演示项目");
  harness.hosts = [{ serverId: "h1", label: "公司-pc", status: "online" }];
  harness.clientState.projects = [project];
  harness.clientState.workspaces = [
    { ...makeWorkspace(project, "普通工作区", "done"), title: "普通工作区" },
    { ...makeWorkspace(project, "独立工作区一", "done"), title: "独立工作区一", directory: "E:\\free\\solo-dir" },
  ];
  // Default (no override): parsed schema default showSearchBar=false.
  const defaults = await renderStructure(h(HostTreeSidebarView, sidebarProps()));
  await flushUi();
  assertCleanStructure(defaults.toJSON());
  assert.equal(searchInputs(defaults).length, 0, "default hides the search input completely — zero node, zero height");
  assert.equal(byTestId(defaults, "host-tree-toolbar") !== null, true, "toolbar still renders at the top");
  assert.ok(textNodes(defaults, "普通工作区").length >= 1, "content is unfiltered while hidden");
  assert.ok(textNodes(defaults, "独立工作区一").length >= 1);
  assert.equal(textNodes(defaults, "没有匹配").length, 0);
  await unmountStructure(defaults);

  // Settings screen switch: default off, exact hint, saves through applyPreferenceChange.
  harness.settingsOverride = null;
  const settingsRenderer = await renderStructure(h(HostTreeSettingsScreen, { theme: { colors: {} }, layout: { compact: false, platform: "web" } } as any));
  const settingsSwitch = settingsRenderer.root.findByProps({ label: "显示顶部搜索框" });
  assert.equal(settingsSwitch.props.value, false, "settings switch defaults off");
  assert.equal(settingsSwitch.props.hint, "默认隐藏侧边栏顶部搜索框以节省空间；开启后恢复显示");
  assert.equal(settingsSwitch.props.disabled, false);
  await unmountStructure(settingsRenderer);
  resetHarness();
  harness.settingsOverride = null;
  harness.hosts = [{ serverId: "h1", label: "公司-pc", status: "online" }];
  harness.clientState.projects = [project];
  harness.clientState.workspaces = [
    { ...makeWorkspace(project, "普通工作区", "done"), title: "普通工作区" },
    { ...makeWorkspace(project, "独立工作区一", "done"), title: "独立工作区一", directory: "E:\\free\\solo-dir" },
  ];
  const saveCalls: any[] = [];
  readySettings({}, "7");
  harness.settingsOverride.save = async (values: any, revision: string) => { saveCalls.push({ values, revision }); return true; };
  const settingsRenderer2 = await renderStructure(h(HostTreeSettingsScreen, { theme: { colors: {} }, layout: { compact: false, platform: "web" } } as any));
  await act(async () => { settingsRenderer2.root.findByProps({ label: "显示顶部搜索框" }).props.onValueChange(true); });
  assert.equal(saveCalls.length, 1);
  assert.equal(saveCalls[0].revision, "7");
  assert.equal(saveCalls[0].values.showSearchBar, true);
  assert.deepEqual(saveCalls[0].values, applyPreferenceChange(hostTreePreferencesSchema.parse({}), { type: "showSearchBar", value: true }));
  await unmountStructure(settingsRenderer2);

  // Explicit opt-in: search works with the full original matching logic.
  resetHarness();
  harness.hosts = [{ serverId: "h1", label: "公司-pc", status: "online" }];
  harness.clientState.projects = [project];
  harness.clientState.workspaces = [
    { ...makeWorkspace(project, "普通工作区", "done"), title: "普通工作区" },
    { ...makeWorkspace(project, "独立工作区一", "done"), title: "独立工作区一", directory: "E:\\free\\solo-dir" },
  ];
  readySettings({ showSearchBar: true }, "1");
  const enabled = await renderStructure(h(HostTreeSidebarView, sidebarProps()));
  await flushUi();
  assert.equal(searchInputs(enabled).length, 1, "enabled shows exactly the search box again");
  const search = searchInputs(enabled)[0]!;
  assert.equal(search.props.placeholder, "搜索主机、项目、工作区、分支或会话");
  await act(async () => { search.props.onChangeText("solo-dir"); });
  await flushUi();
  assert.ok(textNodes(enabled, "独立工作区一").length >= 1, "directory search still finds the projectless workspace");
  assert.equal(textNodes(enabled, "普通工作区").length, 0, "non-matching workspace is filtered while enabled");
  // Host flips the device preference off: the sidebar observation updates, input disappears and filter is neutralized.
  harness.settingsOverride = { ...harness.settingsOverride!, values: hostTreePreferencesSchema.parse({ showSearchBar: false }), revision: "2" };
  await act(async () => {
    enabled.update(h(HostTreeSidebarView, sidebarProps()));
  });
  await flushUi();
  assert.equal(searchInputs(enabled).length, 0, "search input disappears after the switch is turned off");
  assert.ok(textNodes(enabled, "普通工作区").length >= 1, "hidden search no longer filters the list");
  assert.ok(textNodes(enabled, "独立工作区一").length >= 1);
  assert.equal(textNodes(enabled, "没有匹配").length, 0, "no invisible residual filter state");
  // Re-enabling starts from a cleared query: no stale solo-dir filter resurfaces.
  harness.settingsOverride = { ...harness.settingsOverride!, values: hostTreePreferencesSchema.parse({ showSearchBar: true }), revision: "3" };
  await act(async () => {
    enabled.update(h(HostTreeSidebarView, sidebarProps()));
  });
  await flushUi();
  const reopened = searchInputs(enabled)[0]!;
  assert.equal(reopened.props.value, "", "hidden query was cleared, not lingering invisibly");
  assert.ok(textNodes(enabled, "普通工作区").length >= 1);
  assert.ok(textNodes(enabled, "独立工作区一").length >= 1);
  await unmountStructure(enabled);
  clearPool();
});
