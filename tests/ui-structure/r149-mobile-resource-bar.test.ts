import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement as h } from "react";
import { act, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import {
  assertCleanStructure,
  renderStructure,
  unmountStructure,
} from "../../scripts/ui-structure/structure-check.ts";
import { harness, resetHarness } from "../../scripts/ui-structure/harness-state.ts";
import { HostTreeSidebarView } from "../../client/host-tree-view.tsx";
import { MobileHostResourceBar } from "../../client/host-resource-bar.tsx";
import * as res from "../../client/host-resource-monitor.ts";
import { hostTreePreferencesSchema } from "../../shared/preferences.ts";

const NOW = Date.parse("2026-12-26T12:00:00.000Z");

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

const HOSTS = [
  { serverId: "h1", label: "公司-pc", status: "online" },
  { serverId: "h2", label: "家-pc", status: "online" },
  { serverId: "h3", label: "公司-笔记本", status: "online" },
  { serverId: "h4", label: "公司-pc-cage", status: "online" },
];
const SNAPSHOTS: Record<string, any> = {
  h1: snapshot("h1", { cpuCores: 16, cpuUsedCores: 7, cpuPercent: 44, totalMemMB: 32 * 1024, usedMemMB: 17.5 * 1024, memPercent: 68, containerCapped: true }),
  h2: snapshot("h2", { cpuCores: 8, cpuUsedCores: 1.44, cpuPercent: 18, totalMemMB: 51 * 1024, usedMemMB: 26 * 1024, memPercent: 51 }),
  h3: snapshot("h3", { cpuCores: 12.5, cpuUsedCores: 3.25, cpuPercent: 26, totalMemMB: 48 * 1024, usedMemMB: 12.5 * 1024, memPercent: 88 }),
  h4: snapshot("h4", { cpuCores: 8, cpuUsedCores: null, cpuPercent: null, cpuReady: false, totalMemMB: 51 * 1024, usedMemMB: 7 * 1024, memPercent: 51 }),
};

function installPool(specs: Record<string, (() => any) | any> = SNAPSHOTS) {
  const pool = new Map<symbol, any>();
  for (const [serverId, spec] of Object.entries(specs)) {
    const invoke = typeof spec === "function" ? spec : () => Promise.resolve(spec);
    pool.set(Symbol(serverId), { serverId, invoke });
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
function allText(renderer: ReactTestRenderer): string {
  return renderer.root.findAll((node) => String(node.type) === "Text").map((node) => textOf(node)).join("\n");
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

test("R149 ui-structure: compact/mobile bar is same-surface frameless Style A — one-line 4-host summary with semantic dot colors and honest -- for cpuReady:false; no forbidden copy/arrow", async () => {
  clearPool();
  installPool();
  const renderer = await renderStructure(h(MobileHostResourceBar, barProps()));
  await flushUi();
  assertCleanStructure(renderer.toJSON());
  const bar = byTestId(renderer, "host-resource-bar");
  assert.ok(bar, "compact/mobile renders the resource bar");
  const barStyle = flat(bar!.props.style);
  assert.equal(barStyle.backgroundColor, lightTheme.colors.surface0, "same background as official quota bar/sidebar surface0");
  assert.equal(barStyle.borderBottomWidth, 1, "only a single hairline divider below");
  assert.equal(barStyle.borderBottomColor, lightTheme.colors.border);
  for (const forbidden of ["borderTopWidth", "borderLeftWidth", "borderRightWidth", "borderWidth", "borderRadius", "boxShadow", "elevation"]) {
    assert.ok(!barStyle[forbidden], `frameless: no ${forbidden}`);
  }
  const summary = byTestId(renderer, "host-resource-summary");
  assert.ok(summary, "collapsed default renders the single summary row");
  assert.equal(summary!.props.accessibilityState?.expanded, false);
  assert.equal(summary!.props["aria-expanded"], false, "R149-02 r3: explicit aria-expanded mirrors expanded state for real RNW DOM");
  const summaryStyle = flat(summary!.props.style);
  assert.ok(Number(summaryStyle.minHeight) >= 44, "summary touch target ≥ 44px");
  const summaryText = textOf(summary!);
  for (const expected of ["●公 44/68", "●家 18/51", "●本 26/88", "●笼 --/51"]) {
    assert.ok(summaryText.includes(expected), `summary includes ${expected}: ${summaryText}`);
  }
  assert.ok(!summaryText.includes("0/51"), "unready CPU never fabricates 0%");
  assert.ok(summaryText.includes("●笼 --/51"), "cpuReady:false shows --/memory%");
  assert.equal(byTestId(renderer, "host-resource-overflow-badge"), null, "4 regular hosts show all four chips with no +K badge");
  const dots = summary!.findAll((node) => String(node.type) === "Text" && textOf(node) === "●");
  const colorCounts = new Map<string, number>();
  for (const dot of dots) {
    const color = flat(dot.props.style).color;
    colorCounts.set(color, (colorCounts.get(color) ?? 0) + 1);
  }
  assert.equal(colorCounts.get(lightTheme.colors.statusWarning), 1, "h1 peak 68 → orange statusWarning");
  assert.equal(colorCounts.get(lightTheme.colors.statusDanger), 1, "h3 peak 88 → red statusDanger (statusError host semantic)");
  assert.equal(colorCounts.get(lightTheme.colors.statusSuccess), 2, "h2/h4 peaks below warning → green statusSuccess");
  const visible = allText(renderer);
  for (const forbidden of ["插件", "▾", "多机资源", "在线", "详情"]) {
    assert.equal(visible.includes(forbidden), false, `visible text never contains ${forbidden}`);
  }
  assert.equal(byTestId(renderer, "host-resource-details"), null, "default collapsed hides expanded details");
  assert.equal(byTestId(renderer, "host-resource-drawer"), null, "drawer not open by default");
  await unmountStructure(renderer);
  clearPool();
});

test("R149 ui-structure: summary click expands/collapses and remembers the preference in memory; expanded shows full names, rows ≥44px, progress bars and used/total, no separate 详情 button row", async () => {
  clearPool();
  const pool = installPool();
  const renderer = await renderStructure(h(MobileHostResourceBar, barProps()));
  await flushUi();
  assert.equal(byTestId(renderer, "host-resource-details"), null);
  await press(byTestId(renderer, "host-resource-summary"));
  const details = byTestId(renderer, "host-resource-details");
  assert.ok(details, "clicking the summary expands the live per-host list");
  assert.equal(res.readHostResourcePreferences().collapsed, false, "expanded preference remembered in memory");
  const detailsText = textOf(details!);
  for (const fullName of ["公司-pc", "家-pc", "公司-笔记本", "公司-pc-cage"]) {
    assert.ok(detailsText.includes(fullName), `expanded shows full name ${fullName}`);
  }
  assert.ok(detailsText.includes("7.0/16核 · 17.5/32G"), "exact used/total for h1");
  assert.ok(detailsText.includes("1.4/8核 · 26.0/51G"), "exact used/total for h2");
  assert.ok(detailsText.includes("--/8核 · 7.0/51G"), "unready CPU used/total stays honest --");
  assert.ok(detailsText.includes("44%") && detailsText.includes("68%") && detailsText.includes("88%"));
  assert.equal(detailsText.includes("详情"), false, "no visible standalone 详情 text/button row");
  for (const serverId of ["h1", "h2", "h3", "h4"]) {
    const row = byTestId(renderer, `host-resource-row-${serverId}`);
    assert.ok(row, `expanded row ${serverId}`);
    assert.ok(Number(flat(row!.props.style).minHeight) >= 44, `expanded row ${serverId} touch target ≥44`);
    const cpuBar = byTestId(renderer, `host-resource-cpu-bar-${serverId}`);
    const memBar = byTestId(renderer, `host-resource-mem-bar-${serverId}`);
    assert.ok(cpuBar && memBar, `progress bars for ${serverId}`);
    // R148 reminders 1/2: expanded host name truncates/shrinks inside a minWidth:0 row; right metrics never shrink.
    const name = byTestId(renderer, `host-resource-name-${serverId}`);
    const used = byTestId(renderer, `host-resource-used-${serverId}`);
    assert.ok(name && used, `name and used/total metric nodes for ${serverId}`);
    assert.equal(name!.props.numberOfLines, 1);
    assert.equal(name!.props.ellipsizeMode, "tail");
    const nameStyle = flat(name!.props.style);
    assert.equal(nameStyle.flexShrink, 1);
    assert.equal(nameStyle.minWidth, 0);
    assert.ok(nameStyle.flexGrow === 1 || nameStyle.flex === 1, "name takes remaining width while shrinking");
    assert.equal(flat(used!.props.style).flexShrink, 0, "right-side used/total metric never shrinks");
    assert.equal(flat(row!.props.style).minWidth, 0, "expanded row content container has minWidth:0");
  }
  const h1MemFill = renderer.root.findAll((n) => typeof n.type === "string" && n.props.testID === "host-resource-mem-fill-h1")[0];
  assert.equal(flat(h1MemFill.props.style).width, "68%", "memory fill width follows percent");
  const h3CpuFill = renderer.root.findAll((n) => typeof n.type === "string" && n.props.testID === "host-resource-cpu-fill-h3")[0];
  assert.equal(flat(h3CpuFill.props.style).width, "26%");
  const h4CpuFill = renderer.root.findAll((n) => typeof n.type === "string" && n.props.testID === "host-resource-cpu-fill-h4")[0];
  assert.equal(flat(h4CpuFill.props.style).width, "0%", "unready CPU bar has no fake fill");
  assert.equal(flat(h4CpuFill.props.style).backgroundColor, lightTheme.colors.foregroundMuted, "unready CPU bar is muted");
  assert.ok(pool.size === 4);

  // Collapse again through the summary row only.
  await press(byTestId(renderer, "host-resource-summary"));
  assert.equal(byTestId(renderer, "host-resource-details"), null);
  assert.equal(res.readHostResourcePreferences().collapsed, true);
  await unmountStructure(renderer);

  // Remount remembers the last preference (currently collapsed); expand then remount keeps expanded.
  const first = await renderStructure(h(MobileHostResourceBar, barProps()));
  await flushUi();
  assert.equal(byTestId(first, "host-resource-details"), null, "collapsed remembered across mounts");
  await press(byTestId(first, "host-resource-summary"));
  await unmountStructure(first);
  const second = await renderStructure(h(MobileHostResourceBar, barProps({ theme: darkTheme })));
  await flushUi();
  assert.ok(byTestId(second, "host-resource-details"), "expanded remembered across mounts");
  const bar = byTestId(second, "host-resource-bar")!;
  assert.equal(flat(bar.props.style).backgroundColor, darkTheme.colors.surface0, "dark theme uses host surface0");
  await unmountStructure(second);
  clearPool();
});

test("R149 ui-structure: 5+ hosts fold the summary tail into a compact +K badge (CJK two-char aliases 零三/零四 still visible) while the expanded list keeps every host", async () => {
  clearPool();
  const zHosts = ["零一", "零二", "零三", "零四", "零五"].map((label, index) => ({ serverId: `z${index + 1}`, label, status: "online" }));
  const zSnapshots = Object.fromEntries(zHosts.map((host, index) => [host.serverId, snapshot(host.serverId, { cpuPercent: 41 + index, memPercent: 61 + index })]));
  installPool(zSnapshots as any);
  const renderer = await renderStructure(h(MobileHostResourceBar, barProps({ hosts: zHosts })));
  await flushUi();
  const summary = byTestId(renderer, "host-resource-summary")!;
  const text = textOf(summary);
  for (const visible of ["●零 41/61", "●零二 42/62", "●零三 43/63", "●零四 44/64"]) assert.ok(text.includes(visible), `summary shows ${visible}: ${text}`);
  assert.equal(text.includes("零五"), false, "hidden fifth host chip is folded away from the one-line summary");
  const badge = byTestId(renderer, "host-resource-overflow-badge");
  assert.ok(badge, "5th host folds tail into a compact +K badge");
  assert.equal(textOf(badge!), "+1");
  assert.equal(summary.findAll((node) => String(node.type) === "Text" && textOf(node) === "●").length, 4, "only four chips render in the summary");
  assert.equal(summary.props.accessibilityState?.expanded, false);
  assert.equal(summary.props["aria-expanded"], false, "r3 explicit aria-expanded false before toggle");
  await press(summary);
  assert.equal(byTestId(renderer, "host-resource-summary")!.props.accessibilityState?.expanded, true, "summary accessibilityState.expanded toggles");
  assert.equal(byTestId(renderer, "host-resource-summary")!.props["aria-expanded"], true, "r3 explicit aria-expanded toggles with accessibilityState");
  const detailsText = textOf(byTestId(renderer, "host-resource-details")!);
  for (const host of zHosts) assert.ok(detailsText.includes(host.label), `expanded detail still lists folded host ${host.label}`);
  assert.equal((renderer.root.findAll((n) => typeof n.type === "string" && typeof n.props.testID === "string" && n.props.testID.startsWith("host-resource-row-"))).length, 5);
  await unmountStructure(renderer);
  clearPool();
});

test("R149 ui-structure: clicking anywhere in the expanded area opens the detail bottom sheet; shows full used/total + container limit marker, 5/10/15/30s switching, manual refresh and close", async () => {
  clearPool();
  let h1Mem = 68;
  let calls = 0;
  const pool = new Map<symbol, any>();
  pool.set(Symbol("h1"), { serverId: "h1", invoke: () => { calls += 1; return Promise.resolve({ ...SNAPSHOTS.h1, memPercent: h1Mem }); } });
  for (const id of ["h2", "h3", "h4"]) pool.set(Symbol(id), { serverId: id, invoke: () => Promise.resolve(SNAPSHOTS[id]) });
  (globalThis as any)[res.HOST_RESOURCES_POOL_KEY] = pool;
  res.resetHostResourcePreferences();
  res.writeHostResourcePreferences({ collapsed: false });
  const renderer = await renderStructure(h(MobileHostResourceBar, barProps()));
  await flushUi();
  const details = byTestId(renderer, "host-resource-details")!;
  assert.ok(details);
  assert.equal(details.props.accessibilityRole, "button", "whole expanded area is one press target");
  // Click the expanded area itself (equivalent to any inner row/progress click bubbling to this Pressable).
  await press(details);
  const drawer = byTestId(renderer, "host-resource-drawer");
  assert.ok(drawer, "detail bottom sheet opened by clicking the expanded area");
  const drawerText = textOf(drawer!);
  assert.ok(drawerText.includes("主机资源详情"));
  for (const fullName of ["公司-pc", "家-pc", "公司-笔记本", "公司-pc-cage"]) assert.ok(drawerText.includes(fullName), `drawer lists ${fullName}`);
  assert.ok(drawerText.includes("7.0/16核"), "drawer shows full CPU used/total");
  assert.ok(drawerText.includes("17.5/32G"), "drawer shows full memory used/total");
  assert.ok(drawerText.includes("1.4/8核") && drawerText.includes("26.0/51G"));
  assert.ok(drawerText.includes("12.5"), "drawer shows decimal total cores");
  assert.ok(drawerText.includes("48G"));
  assert.ok(drawerText.includes("容器限额：是"), "containerCapped true marked");
  assert.ok(drawerText.includes("容器限额：否"), "uncapped hosts explicitly marked false");
  assert.ok(drawerText.includes("68%"));
  assert.ok(drawerText.includes("CPU：采样中… · --%"), "unready CPU honest sampling state in drawer (not --/N核)");
  assert.equal(drawerText.includes("CPU：--/8核"), false, "drawer never shows expanded-row placeholder as used/total");

  const intervalButtons = [5, 10, 15, 30].map((sec) => byTestId(renderer, `host-resource-interval-${sec}`));
  for (const [index, button] of intervalButtons.entries()) {
    assert.ok(button, `interval ${[5, 10, 15, 30][index]}s button exists`);
    const style = flat(button!.props.style);
    assert.ok(Number(style.minHeight) >= 44 && Number(style.minWidth) >= 44, `interval button ${[5, 10, 15, 30][index]}s ≥44×44`);
  }
  assert.equal(intervalButtons[1]!.props.accessibilityState?.selected, true, "default 10s selected");
  assert.equal(intervalButtons[0]!.props.accessibilityState?.selected, false);
  assert.equal(intervalButtons[1]!.props["aria-selected"], true, "r3 explicit aria-selected mirrors selected state for real RNW DOM");
  assert.equal(intervalButtons[0]!.props["aria-selected"], false);
  await press(intervalButtons[0]);
  assert.equal(res.readHostResourcePreferences().intervalSec, 5, "5s selected and remembered");
  assert.equal(byTestId(renderer, "host-resource-interval-5")!.props.accessibilityState?.selected, true);
  assert.equal(byTestId(renderer, "host-resource-interval-10")!.props.accessibilityState?.selected, false);
  assert.equal(byTestId(renderer, "host-resource-interval-5")!.props["aria-selected"], true, "r3 explicit aria-selected follows selection after real press");
  assert.equal(byTestId(renderer, "host-resource-interval-10")!.props["aria-selected"], false);
  await press(byTestId(renderer, "host-resource-interval-15"));
  assert.equal(res.readHostResourcePreferences().intervalSec, 15);
  await press(byTestId(renderer, "host-resource-interval-30"));
  assert.equal(res.readHostResourcePreferences().intervalSec, 30);
  await press(byTestId(renderer, "host-resource-interval-10"));
  assert.equal(res.readHostResourcePreferences().intervalSec, 10);

  const refresh = byTestId(renderer, "host-resource-refresh");
  assert.ok(refresh && Number(flat(refresh.props.style).minHeight) >= 44, "manual refresh button ≥44px");
  const beforeCalls = calls;
  h1Mem = 92;
  await press(refresh);
  await flushUi();
  assert.equal(calls, beforeCalls + 1, "manual refresh invokes CHO again immediately");
  const summaryText = textOf(byTestId(renderer, "host-resource-summary")!);
  assert.ok(summaryText.includes("●公 44/92"), `manual refresh updates live data: ${summaryText}`);
  assert.ok(textOf(byTestId(renderer, "host-resource-drawer")!).includes("92%"), "drawer also shows refreshed memory percent");

  const close = byTestId(renderer, "host-resource-close");
  assert.ok(close && Number(flat(close.props.style).minHeight) >= 44 && Number(flat(close.props.style).minWidth) >= 44, "close button ≥44×44");
  await press(close);
  assert.equal(byTestId(renderer, "host-resource-drawer"), null, "close dismisses the drawer");
  // Reopen by pressing the whole expanded area again then backdrop close.
  await press(byTestId(renderer, "host-resource-details"));
  assert.ok(byTestId(renderer, "host-resource-drawer"));
  await press(byTestId(renderer, "host-resource-backdrop"));
  assert.equal(byTestId(renderer, "host-resource-drawer"), null);
  await unmountStructure(renderer);
  clearPool();
});

test("R149 ui-structure r2: an open detail drawer is not auto-closed by a transient samples fluctuation and is still open after samples recover", async () => {
  clearPool();
  installPool();
  res.resetHostResourcePreferences();
  res.writeHostResourcePreferences({ collapsed: false });
  const renderer = await renderStructure(h(MobileHostResourceBar, barProps()));
  await flushUi();
  await press(byTestId(renderer, "host-resource-details"));
  assert.ok(byTestId(renderer, "host-resource-drawer"), "drawer opened");
  // Transient fluctuation: no online host samples for one refresh, then samples return.
  await act(async () => {
    renderer.update(h(MobileHostResourceBar, barProps({ hosts: [] })));
  });
  await flushUi();
  assert.equal(byTestId(renderer, "host-resource-drawer"), null, "drawer hidden while there is nothing to show");
  await act(async () => {
    renderer.update(h(MobileHostResourceBar, barProps()));
  });
  await flushUi();
  assert.ok(byTestId(renderer, "host-resource-summary"), "samples recovered");
  assert.ok(byTestId(renderer, "host-resource-drawer"), "drawer remains open after transient samples recovery without another click");
  await unmountStructure(renderer);
  clearPool();
});

test("R149 ui-structure: missing CHO, rejected or invalid RPC degrade silently to hidden bar without crashing or toasts; one healthy host still renders", async () => {
  clearPool();
  resetHarness();
  // No pool at all → bar hidden, no content, no error surface.
  const hidden = await renderStructure(h(MobileHostResourceBar, barProps()));
  await flushUi();
  assert.equal(hidden.toJSON(), null, "all hosts unavailable → silently hidden, takes no space");
  assert.deepEqual(harness.toastCalls, [], "no error toast/red banner");
  await unmountStructure(hidden);

  installPool({
    h1: () => Promise.reject(new Error("plugin RPC unavailable")),
    h2: () => Promise.resolve({ ...SNAPSHOTS.h2, bogus: true }),
    h3: () => Promise.resolve(SNAPSHOTS.h3),
    // h4 has no CHO executor
  });
  const partial = await renderStructure(h(MobileHostResourceBar, barProps()));
  await flushUi();
  const summary = byTestId(partial, "host-resource-summary");
  assert.ok(summary, "one healthy host still renders");
  const text = textOf(summary!);
  assert.ok(text.includes("●本 26/88"), `only the ready host is shown: ${text}`);
  assert.equal(text.includes("公"), false);
  assert.equal(text.includes("家"), false);
  assert.equal(text.includes("笼"), false);
  assert.deepEqual(harness.toastCalls, []);
  await unmountStructure(partial);
  clearPool();
});

test("R149 ui-structure: HostTreeSidebarView renders the bar at its very top above the search box only in mobile/compact context; wide PC desktop renders nothing and never polls", async () => {
  clearPool();
  resetHarness();
  installPool();
  harness.hosts = HOSTS as any;
  harness.settingsOverride = {
    status: "ready",
    values: hostTreePreferencesSchema.parse({}),
    revision: "1",
    saving: false,
    saveError: null,
    error: null,
    save: async () => true,
    reload: async () => {},
    reset: async () => true,
  };
  const props = (compact: boolean) => ({
    theme: lightTheme,
    layout: { compact, platform: "web" },
    active: { workspace: null, agent: null },
    navigation: { openWorkspace() {}, openAgent() {}, openTerminal() {}, openProject() {} },
    dismiss() {},
  }) as any;
  const mobile = await renderStructure(h(HostTreeSidebarView, props(true)));
  await flushUi();
  const bar = byTestId(mobile, "host-resource-bar");
  const search = mobile.root.findAll((n) => String(n.type) === "TextInput" && n.props.accessibilityLabel === "搜索主机与工作区")[0];
  assert.ok(bar && search, "mobile: resource bar and search render");
  const rootView = mobile.root.findAll((n) => typeof n.type === "string" && n.props.style && flat(n.props.style).flex === 1 && flat(n.props.style).backgroundColor === lightTheme.colors.surface0)[0];
  assert.ok(rootView, "sidebar root surface");
  const orderedIds = rootView.findAll((n) => typeof n.type === "string" && (n.props.testID === "host-resource-bar" || n.props.accessibilityLabel === "搜索主机与工作区"));
  assert.equal(orderedIds[0]?.props.testID, "host-resource-bar", "resource bar is the first child at the very top, directly above the search box");
  assert.equal(orderedIds[1]?.props.accessibilityLabel, "搜索主机与工作区");
  assert.equal(flat(bar!.props.style).backgroundColor, lightTheme.colors.surface0, "fuses with the sidebar/quota surface");
  await unmountStructure(mobile);

  // Wide desktop: no bar, no polling side effects.
  res.resetHostResourcePreferences();
  let desktopCalls = 0;
  installPool({ h1: () => { desktopCalls += 1; return Promise.resolve(SNAPSHOTS.h1); } });
  const desktop = await renderStructure(h(HostTreeSidebarView, props(false)));
  await flushUi();
  assert.equal(byTestId(desktop, "host-resource-bar"), null, "wide desktop never renders RWS mobile bar (PC footer belongs to CHO)");
  assert.equal(desktopCalls, 0, "desktop performs zero CHO monitor polling");
  assert.ok(desktop.root.findAll((n) => String(n.type) === "TextInput" && n.props.accessibilityLabel === "搜索主机与工作区").length === 1, "normal search header still renders");
  await unmountStructure(desktop);
  clearPool();
});
