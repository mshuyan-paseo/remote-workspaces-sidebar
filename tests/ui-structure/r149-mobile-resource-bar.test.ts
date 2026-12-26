/**
 * R149 mobile resource bar — regression coverage kept in sync with the R153
 * approved UI v2 redesign (surface1 fused typographic summary, compact 28px
 * expanded rows, two-column cards inside the degraded drawer).
 *
 * The detailed 1:1 layout, scheduler RPC and hidden-search contracts live in
 * tests/ui-structure/r153-mobile-ui-v2.test.ts; this file keeps the original
 * R149 boundary/degradation/folding guarantees alive on the new visuals.
 */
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

function installPool(specs: Record<string, (() => any) | any>) {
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
  return { hosts: [], theme: lightTheme, layout: { compact: true, platform: "web" }, ...extra } as any;
}

test("R149/R153/R160 ui-structure: bar stays fused in surface2 with typographic chips (no dot glyph); 5+ hosts fold the tail into +K while the expanded list keeps every host", async () => {
  clearPool();
  const zHosts = ["零一", "零二", "零三", "零四", "零五"].map((label, index) => ({ serverId: `z${index + 1}`, label, status: "online" }));
  const zSnapshots = Object.fromEntries(zHosts.map((host, index) => [host.serverId, snapshot(host.serverId, { cpuPercent: 41 + index, memPercent: 61 + index })]));
  installPool(zSnapshots as any);
  const renderer = await renderStructure(h(MobileHostResourceBar, barProps({ hosts: zHosts })));
  await flushUi();
  assertCleanStructure(renderer.toJSON());
  const bar = byTestId(renderer, "host-resource-bar")!;
  assert.equal(flat(bar.props.style).backgroundColor, lightTheme.colors.surface2, "R160 fuses into the official quota surface2 gray block");
  assert.equal(flat(bar.props.style).borderBottomWidth, 1);
  const summary = byTestId(renderer, "host-resource-summary")!;
  const text = textOf(summary).replace(/\s+/g, " ").trim();
  for (const visible of ["零 41/61", "零二 42/62", "零三 43/63", "零四 44/64"]) assert.ok(text.includes(visible), `summary shows ${visible}: ${text}`);
  assert.equal(text.includes("零五"), false, "hidden fifth host chip is folded away from the one-line summary");
  assert.equal(textOf(summary).includes("●"), false, "R153 removed the colored status dot from the summary");
  const badge = byTestId(renderer, "host-resource-overflow-badge");
  assert.ok(badge, "5th host folds tail into a compact +K badge");
  assert.equal(textOf(badge!), "+1");
  assert.equal(summary.props.accessibilityState?.expanded, false);
  assert.equal(summary.props["aria-expanded"], false, "explicit aria-expanded false before toggle");
  await press(summary);
  assert.equal(byTestId(renderer, "host-resource-summary")!.props.accessibilityState?.expanded, true, "summary accessibilityState.expanded toggles");
  assert.equal(byTestId(renderer, "host-resource-summary")!.props["aria-expanded"], true, "explicit aria-expanded toggles with accessibilityState");
  const details = byTestId(renderer, "host-resource-details")!;
  const detailsText = textOf(details);
  for (const host of zHosts) assert.ok(detailsText.includes(host.label), `expanded detail still lists folded host ${host.label}`);
  const rows = renderer.root.findAll((n) => typeof n.type === "string" && typeof n.props.testID === "string" && n.props.testID.startsWith("host-resource-row-"));
  assert.equal(rows.length, 5, "expanded list keeps all five hosts as compact single-line rows");
  for (const row of rows) assert.equal(flat(row.props.style).height, 28);
  await unmountStructure(renderer);
  clearPool();
});

test("R149/R153 ui-structure: long unknown host names shrink with tail ellipsis and right metrics never shrink; ready-null CPU used cores uses 已用 — / 共 N 核, unready CPU shows — / 采样中… and never fabricates 0.0", async () => {
  clearPool();
  const longZh = "超长中文主机名称用于验证截断收缩边界零一二三四五六七八九十甲乙丙丁戊己庚辛壬癸";
  const longEn = "EXTREMELY-LONG-UNKNOWN-ENGLISH-HOSTNAME-FOR-MOBILE-OVERFLOW-BOUNDARY-abcdefghijklmnopqrstuvwxyz-0123456789";
  const hosts = [
    { serverId: "lz", label: longZh, status: "online" },
    { serverId: "le", label: longEn, status: "online" },
    { serverId: "ln", label: "采样中主机", status: "online" },
    { serverId: "lu", label: "未就绪主机", status: "online" },
  ];
  const resources = {
    lz: snapshot("lz", { cpuCores: 16, cpuUsedCores: 7, cpuPercent: 44, totalMemMB: 32 * 1024, usedMemMB: 17.5 * 1024, memPercent: 68, containerCapped: true }),
    le: snapshot("le", { cpuCores: 12, cpuUsedCores: 3, cpuPercent: 25, totalMemMB: 16 * 1024, usedMemMB: 8 * 1024, memPercent: 50 }),
    ln: snapshot("ln", { cpuCores: 8, cpuUsedCores: null, cpuPercent: 37, cpuReady: true, totalMemMB: 32 * 1024, usedMemMB: 17.5 * 1024, memPercent: 55 }),
    lu: snapshot("lu", { cpuCores: 8, cpuUsedCores: 7, cpuPercent: 42, cpuReady: false, memPercent: 51, totalMemMB: 16 * 1024, usedMemMB: 8 * 1024 }),
  };
  installPool(resources);
  res.writeHostResourcePreferences({ collapsed: false });
  const renderer = await renderStructure(h(MobileHostResourceBar, barProps({ hosts })));
  await flushUi();
  assertCleanStructure(renderer.toJSON());
  for (const serverId of ["lz", "le", "ln", "lu"]) {
    const name = byTestId(renderer, `host-resource-name-${serverId}`)!;
    const ns = flat(name.props.style);
    assert.equal(name.props.numberOfLines, 1);
    assert.equal(name.props.ellipsizeMode, "tail");
    assert.equal(ns.flexGrow, 1);
    assert.equal(ns.flexShrink, 1);
    assert.equal(ns.minWidth, 0);
    const metrics = byTestId(renderer, `host-resource-metrics-${serverId}`)!;
    assert.equal(flat(metrics.props.style).flexShrink, 0, "right metrics never shrink");
    const row = byTestId(renderer, `host-resource-row-${serverId}`)!;
    assert.equal(flat(row.props.style).minWidth, 0, "row content container minWidth 0");
  }
  const rowText = (id: string) => textOf(byTestId(renderer, `host-resource-row-${id}`)!);
  assert.equal(textOf(byTestId(renderer, "host-resource-expanded-cpu-lu")!), "—", "cpuReady:false shows honest em dash");
  assert.equal(textOf(byTestId(renderer, "host-resource-expanded-cpu-ln")!), "37%", "ready CPU percent remains visible even when used cores are missing");
  assert.equal(/7\.0|0\.0|--%|--\//.test(rowText("lu")), false, "unready row never fabricates used cores or percent");
  assert.equal(textOf(byTestId(renderer, "host-resource-expanded-cpu-lz")!), "44%");
  assert.ok(rowText("ln").includes("37%"));
  await press(byTestId(renderer, "host-resource-details"));
  const drawer = byTestId(renderer, "host-resource-drawer")!;
  assert.ok(drawer);
  const drawerText = textOf(drawer);
  assert.ok(drawerText.includes("主机资源详情"));
  for (const fullName of [longZh, longEn, "采样中主机", "未就绪主机"]) assert.ok(drawerText.includes(fullName), `drawer lists full name ${fullName}`);
  assert.equal(textOf(byTestId(renderer, "host-resource-cpu-sub-ln")!), "已用 — / 共 8 核", "ready but null used cores uses the explicit fallback");
  assert.equal(textOf(byTestId(renderer, "host-resource-cpu-sub-lu")!), "采样中…", "cpuReady:false is sampling regardless of raw used cores");
  assert.equal(textOf(byTestId(renderer, "host-resource-cpu-percent-lu")!), "—");
  assert.equal(textOf(byTestId(renderer, "host-resource-cpu-percent-ln")!), "37%");
  assert.equal(textOf(byTestId(renderer, "host-resource-cpu-sub-lz")!), "7.0 / 16 核");
  assert.equal(textOf(byTestId(renderer, "host-resource-mem-sub-lz")!), "17.5 / 32.0 GB");
  assert.equal(textOf(byTestId(renderer, "host-resource-mem-sub-le")!), "8.0 / 16.0 GB");
  assert.equal(textOf(byTestId(renderer, "host-resource-status-badge-lz")!), "容器限额");
  assert.equal(byTestId(renderer, "host-resource-status-badge-ln"), null);
  for (const forbidden of ["0.0 / 8 核", "0.0/8核", "7.0 / 8 核", "7.0/8核", "42%", "容器限额："]) assert.equal(drawerText.includes(forbidden), false, `drawer never shows ${forbidden}`);
  await unmountStructure(renderer);
  clearPool();
});

test("R149/R153 ui-structure: missing CHO, rejected or invalid RPC degrade silently to hidden bar or only healthy hosts in the new typographic summary without toasts", async () => {
  clearPool();
  resetHarness();
  const hosts = [
    { serverId: "h1", label: "公司-pc", status: "online" },
    { serverId: "h2", label: "家-pc", status: "online" },
    { serverId: "h3", label: "公司-笔记本", status: "online" },
  ];
  const hidden = await renderStructure(h(MobileHostResourceBar, barProps({ hosts })));
  await flushUi();
  assert.equal(hidden.toJSON(), null, "all hosts unavailable → silently hidden, takes no space");
  assert.deepEqual(harness.toastCalls, [], "no error toast/red banner");
  await unmountStructure(hidden);

  installPool({
    h1: () => Promise.reject(new Error("plugin RPC unavailable")),
    h2: () => Promise.resolve({ ...snapshot("h2"), bogus: true }),
    h3: () => Promise.resolve(snapshot("h3", { cpuPercent: 26, memPercent: 88 })),
  });
  const partial = await renderStructure(h(MobileHostResourceBar, barProps({ hosts })));
  await flushUi();
  const summary = byTestId(partial, "host-resource-summary");
  assert.ok(summary, "one healthy host still renders");
  const text = textOf(summary!).replace(/\s+/g, " ").trim();
  assert.ok(text.includes("本 26/88"), `only the ready host is shown: ${text}`);
  assert.equal(text.includes("公"), false);
  assert.equal(text.includes("家"), false);
  assert.equal(flat(byTestId(partial, "host-resource-chip-value-h3")!.props.style).color, lightTheme.colors.statusDanger, "peak 88 uses the soft danger tone only for the ready host");
  assert.deepEqual(harness.toastCalls, []);
  await unmountStructure(partial);
  clearPool();
});

test("R149/R153 ui-structure: HostTreeSidebarView renders the bar at its very top only in mobile/compact context; wide PC desktop renders nothing and never polls; search stays zero-node by default", async () => {
  clearPool();
  resetHarness();
  installPool({
    h1: snapshot("h1", { cpuPercent: 44, memPercent: 55 }),
  });
  harness.hosts = [{ serverId: "h1", label: "公司-pc", status: "online" }] as any;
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
  const toolbar = byTestId(mobile, "host-tree-toolbar");
  assert.ok(bar && toolbar, "mobile: resource bar and compact toolbar render");
  const rootView = mobile.root.findAll((n) => typeof n.type === "string" && n.props.style && flat(n.props.style).flex === 1 && flat(n.props.style).backgroundColor === lightTheme.colors.surface0)[0];
  assert.ok(rootView, "sidebar root surface");
  const orderedIds = rootView.findAll((n) => typeof n.type === "string" && (n.props.testID === "host-resource-bar" || n.props.testID === "host-tree-toolbar"));
  assert.equal(orderedIds[0]?.props.testID, "host-resource-bar", "resource bar is the first child at the very top, directly above the toolbar");
  assert.equal(orderedIds[1]?.props.testID, "host-tree-toolbar");
  assert.equal(flat(bar!.props.style).backgroundColor, lightTheme.colors.surface2, "R160 fuses with the official quota surface2");
  assert.equal(mobile.root.findAll((n) => String(n.type) === "TextInput" && n.props.accessibilityLabel === "搜索主机与工作区").length, 0, "search is hidden by default — zero nodes");
  await unmountStructure(mobile);

  // Wide desktop: no bar, no polling side effects.
  clearPool();
  res.resetHostResourcePreferences();
  let desktopCalls = 0;
  installPool({ h1: () => { desktopCalls += 1; return Promise.resolve(snapshot("h1", { cpuPercent: 44, memPercent: 55 })); } });
  const desktop = await renderStructure(h(HostTreeSidebarView, props(false)));
  await flushUi();
  assert.equal(byTestId(desktop, "host-resource-bar"), null, "wide desktop never renders RWS mobile bar (PC footer belongs to CHO)");
  assert.equal(desktopCalls, 0, "desktop performs zero CHO monitor polling");
  assert.ok(byTestId(desktop, "host-tree-toolbar") !== null, "desktop toolbar still renders");
  await unmountStructure(desktop);
  clearPool();
});

test("R149 ui-structure r2: an open detail drawer is not auto-closed by a transient samples fluctuation and is still open after samples recover", async () => {
  clearPool();
  installPool({
    h1: snapshot("h1"),
    h2: snapshot("h2"),
  });
  res.resetHostResourcePreferences();
  res.writeHostResourcePreferences({ collapsed: false });
  const hosts = [
    { serverId: "h1", label: "公司-pc", status: "online" },
    { serverId: "h2", label: "家-pc", status: "online" },
  ];
  const renderer = await renderStructure(h(MobileHostResourceBar, barProps({ hosts })));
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
    renderer.update(h(MobileHostResourceBar, barProps({ hosts })));
  });
  await flushUi();
  assert.ok(byTestId(renderer, "host-resource-summary"), "samples recovered");
  assert.ok(byTestId(renderer, "host-resource-drawer"), "drawer remains open after transient samples recovery without another click");
  await unmountStructure(renderer);
  clearPool();
});
