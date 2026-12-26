/**
 * R153 surviving regression coverage after R164 retired the RWS-owned resource bar:
 * compact 26px toolbar chips + collapse-all hitSlop, strict nowrap, and the
 * hidden-by-default search bar / settings switch lifecycle. Resource-bar and
 * scheduler-drawer UI moved back to cross-host-orchestrator and their old RWS
 * tests were retired with the deleted RWS modules.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement as h } from "react";
import { act, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { assertCleanStructure, renderStructure, unmountStructure } from "../../scripts/ui-structure/structure-check.ts";
import { harness, resetHarness } from "../../scripts/ui-structure/harness-state.ts";
import { HostTreeSidebarView } from "../../client/host-tree-view.tsx";
import { HostTreeSettingsScreen } from "../../client/settings-screen.tsx";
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

function clearPool() {}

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
