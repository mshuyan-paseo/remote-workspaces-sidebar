import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement as h, Fragment } from "react";
import { act } from "react-test-renderer";
import {
  assertCleanStructure,
  checkStructure,
  renderStructure,
  structureStats,
  unmountStructure,
} from "../../scripts/ui-structure/structure-check.ts";
import { harness, resetHarness } from "../../scripts/ui-structure/harness-state.ts";
import { SettingsCard, SettingsRow, SettingsSection } from "../../scripts/ui-structure/ui-doubles.tsx";
import { View } from "../../scripts/ui-structure/rn-mock.tsx";
import { HostTreeSettingsScreen } from "../../client/settings-screen.tsx";
import { applyPreferenceChange, hostTreePreferencesSchema } from "../../shared/preferences.ts";

/**
 * COMMON-R6 §6 / canonical-v3 G2 runtime structure scenarios for remote-workspaces-sidebar
 * (ADOPTION §6). The only screen using host settings components is client/settings-screen.tsx
 * (HostTreeSettingsScreen): a SettingsSection with two SettingsSwitch rows and a SettingsSelect as
 * direct section children (the second switch is R47 "显示后台会话"). Coverage: loading / default(empty) / full / error / invalid /
 * saving(disabled) / compact smoke (the screen does not read layout) / save interaction.
 * No collapsible regions exist on this screen (collapse state belongs to the sidebar view).
 * Four anti-vacuity controls prove the runtime checker actually reports U5/U2 (v3) and
 * U6/U7 (v3-r3) under this repo's adapter wiring.
 */

const surfaceProps = (compact: boolean) =>
  ({ theme: { colors: {} }, host: { id: "h1", label: "H1" }, layout: { compact, platform: "web" } }) as any;

/** Install a ready settings override; returns the recorded save calls. */
function readyHarness(values: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  // revision is a string per the SDK's settings.d.ts (z.ZodString); v3-r2 doubles mirror that.
  const saveCalls: Array<{ values: any; revision: string }> = [];
  harness.settingsOverride = {
    status: "ready",
    values: hostTreePreferencesSchema.parse(values),
    saving: false,
    saveError: null,
    error: null,
    revision: "7",
    save: async (next: any, revision: string) => {
      saveCalls.push({ values: next, revision });
      return true;
    },
    reload: async () => {},
    reset: async () => true,
    ...extra,
  };
  return saveCalls;
}

function textOfNode(node: any): string {
  return node.findAll((child: any) => typeof child.type === "string" && child.type === "Text")
    .map((child: any) => Array.isArray(child.props.children) ? child.props.children.join("") : String(child.props.children ?? ""))
    .join("");
}

test("ui-structure: loading renders Loading only and the structure is clean", async () => {
  resetHarness();
  harness.settingsOverride = { status: "loading" };
  const renderer = await renderStructure(h(HostTreeSettingsScreen, surfaceProps(false)));
  assertCleanStructure(renderer.toJSON());
  const stats = structureStats(renderer.toJSON());
  assert.equal(stats.rows, 0);
  assert.equal(stats.sections, 0);
  assert.equal(renderer.root.findAllByType("Loading" as any).length, 1);
  await unmountStructure(renderer);
});

test("ui-structure: ready with default values (empty state) keeps both rows directly under SettingsSection", async () => {
  resetHarness();
  // No override: the client double parses the repo's REAL zod schema defaults.
  const renderer = await renderStructure(h(HostTreeSettingsScreen, surfaceProps(false)));
  assertCleanStructure(renderer.toJSON());
  const stats = structureStats(renderer.toJSON());
  assert.equal(stats.sections, 1);
  assert.equal(stats.rows, 5);
  assert.equal(stats.cards, 0);
  const switchRow = renderer.root.findByProps({ label: "显示后台工作区" });
  assert.equal(switchRow.props.value, false);
  assert.equal(switchRow.props.disabled, false);
  const sessionSwitchRow = renderer.root.findByProps({ label: "显示后台会话" });
  assert.equal(sessionSwitchRow.props.value, false);
  assert.equal(sessionSwitchRow.props.disabled, false);
  const searchSwitchRow = renderer.root.findByProps({ label: "显示顶部搜索框" });
  assert.equal(searchSwitchRow.props.value, false, "R153: search bar switch defaults off");
  assert.equal(searchSwitchRow.props.disabled, false);
  assert.equal(searchSwitchRow.props.hint, "默认隐藏侧边栏顶部搜索框以节省空间；开启后恢复显示");
  const styleRow = renderer.root.findByProps({ label: "顶部资源条样式" });
  assert.ok(String(styleRow.props.hint).includes("双竖立柱为均衡器 + 百分比；双同心圆环为外环 CPU、内环内存 + 百分比"), "R160 r2 style row explains both options");
  const barsRadio = renderer.root.findByProps({ testID: "mobile-resource-bar-style-bars" });
  const ringsRadio = renderer.root.findByProps({ testID: "mobile-resource-bar-style-rings" });
  assert.equal(barsRadio.props.accessibilityRole, "radio");
  assert.equal(ringsRadio.props.accessibilityRole, "radio");
  assert.equal(barsRadio.props.accessibilityLabel, "双竖立柱（均衡器 + 百分比）");
  assert.equal(ringsRadio.props.accessibilityLabel, "双同心圆环（外环 CPU、内环内存 + 百分比）");
  assert.equal(barsRadio.props.accessibilityState.checked, true, "persisted default bars is selected");
  assert.equal(ringsRadio.props.accessibilityState.checked, false);
  assert.equal(textOfNode(barsRadio), "双竖立柱");
  assert.equal(textOfNode(ringsRadio), "双同心圆环");
  assert.equal(textOfNode(renderer.root.findByProps({ testID: "mobile-resource-bar-style-description" })), "均衡器 + 百分比");
  const selectRow = renderer.root.findByProps({ label: "文字大小" });
  assert.equal(selectRow.props.value, "auto");
  assert.equal(selectRow.props.disabled, false);
  // The auto option is offered and annotates the fallback host base size (14).
  const autoOption = selectRow.props.options.find((option: any) => option.value === "auto");
  assert.equal(autoOption.label, "跟随 Paseo 外观（当前 14）");
  await unmountStructure(renderer);
});

test("ui-structure: auto option label reflects the host appearance base font size", async () => {
  resetHarness();
  const props = {
    theme: { colors: {}, fontSize: { sm: 12, base: 16, lg: 18, xl: 20, "2xl": 24, "3xl": 30, "4xl": 36, content: 16, code: 14 } },
    host: { id: "h1", label: "H1" },
    layout: { compact: false, platform: "web" },
  } as any;
  const renderer = await renderStructure(h(HostTreeSettingsScreen, props));
  assertCleanStructure(renderer.toJSON());
  const selectRow = renderer.root.findByProps({ label: "文字大小" });
  const autoOption = selectRow.props.options.find((option: any) => option.value === "auto");
  assert.equal(autoOption.label, "跟随 Paseo 外观（当前 16）");
  // Fixed tiers keep their static labels.
  const largeOption = selectRow.props.options.find((option: any) => option.value === "large");
  assert.equal(largeOption.label, "大（16）");
  await unmountStructure(renderer);
});

test("ui-structure: ready with full customized values is clean and reflects the stored values", async () => {
  resetHarness();
  readyHarness({
    viewMode: "status",
    sort: "name",
    direction: "asc",
    runningFirst: false,
    showBackgroundWorkspaces: true,
    showBackgroundSessions: true,
    collapsedHosts: ["h1"],
    collapsedProjects: ['["h1","p1"]'],
    collapsedGroups: ["status:running"],
    textSize: "large",
    mobileResourceBarStyle: "rings",
  });
  const renderer = await renderStructure(h(HostTreeSettingsScreen, surfaceProps(false)));
  assertCleanStructure(renderer.toJSON());
  const stats = structureStats(renderer.toJSON());
  assert.equal(stats.rows, 5);
  assert.equal(renderer.root.findByProps({ label: "显示后台工作区" }).props.value, true);
  assert.equal(renderer.root.findByProps({ label: "显示后台会话" }).props.value, true);
  assert.equal(renderer.root.findByProps({ label: "显示顶部搜索框" }).props.value, false);
  assert.equal(renderer.root.findByProps({ label: "文字大小" }).props.value, "large");
  const styleRow = renderer.root.findByProps({ label: "顶部资源条样式" });
  assert.ok(styleRow, "R160 r2 style row rendered");
  assert.equal(renderer.root.findByProps({ testID: "mobile-resource-bar-style-bars" }).props.accessibilityState.checked, false);
  assert.equal(renderer.root.findByProps({ testID: "mobile-resource-bar-style-rings" }).props.accessibilityState.checked, true, "persisted rings is reflected");
  assert.equal(textOfNode(renderer.root.findByProps({ testID: "mobile-resource-bar-style-description" })), "外环 CPU、内环内存 + 百分比");
  await unmountStructure(renderer);
});

test("ui-structure: error state disables both rows and the select carries the error", async () => {
  resetHarness();
  readyHarness({}, { status: "error", error: { message: "daemon offline" }, revision: "1" });
  const renderer = await renderStructure(h(HostTreeSettingsScreen, surfaceProps(false)));
  assertCleanStructure(renderer.toJSON());
  const switchRow = renderer.root.findByProps({ label: "显示后台工作区" });
  assert.equal(switchRow.props.disabled, true);
  assert.equal(switchRow.props.value, false);
  assert.equal(renderer.root.findByProps({ label: "显示后台会话" }).props.disabled, true);
  assert.equal(renderer.root.findByProps({ label: "显示后台会话" }).props.value, false);
  assert.equal(renderer.root.findByProps({ label: "显示顶部搜索框" }).props.disabled, true);
  assert.equal(renderer.root.findByProps({ label: "显示顶部搜索框" }).props.value, false);
  const selectRow = renderer.root.findByProps({ label: "文字大小" });
  assert.equal(selectRow.props.disabled, true);
  // Dispatch 139 REQ-06: the host error text is funneled for display (Chinese explanation).
  assert.equal(selectRow.props.error, "操作失败：daemon offline");
  await unmountStructure(renderer);
});

test("ui-structure: invalid state disables both rows and the select carries the error", async () => {
  resetHarness();
  readyHarness({}, { status: "invalid", error: { message: "document invalid" }, revision: "1" });
  const renderer = await renderStructure(h(HostTreeSettingsScreen, surfaceProps(false)));
  assertCleanStructure(renderer.toJSON());
  assert.equal(renderer.root.findByProps({ label: "显示后台工作区" }).props.disabled, true);
  assert.equal(renderer.root.findByProps({ label: "显示后台会话" }).props.disabled, true);
  assert.equal(renderer.root.findByProps({ label: "显示顶部搜索框" }).props.disabled, true);
  const selectRow = renderer.root.findByProps({ label: "文字大小" });
  assert.equal(selectRow.props.disabled, true);
  assert.equal(selectRow.props.error, "操作失败：document invalid");
  await unmountStructure(renderer);
});

test("ui-structure: settings error text is funneled — fs Chinese and no private path (REQ-06)", async () => {
  resetHarness();
  readyHarness({}, { status: "error", error: { message: "EACCES: permission denied, open 'E:\\私有 目录\\机密.mp3'" }, revision: "1" });
  const renderer = await renderStructure(h(HostTreeSettingsScreen, surfaceProps(false)));
  assertCleanStructure(renderer.toJSON());
  const selectRow = renderer.root.findByProps({ label: "文字大小" });
  assert.equal(selectRow.props.error, "权限不足，无法读取此文件，请检查文件权限后重试。");
  await unmountStructure(renderer);
});

test("ui-structure: saving (busy) locks both rows via disabled", async () => {
  resetHarness();
  readyHarness({}, { saving: true });
  const renderer = await renderStructure(h(HostTreeSettingsScreen, surfaceProps(false)));
  assertCleanStructure(renderer.toJSON());
  assert.equal(renderer.root.findByProps({ label: "显示后台工作区" }).props.disabled, true);
  assert.equal(renderer.root.findByProps({ label: "显示后台会话" }).props.disabled, true);
  assert.equal(renderer.root.findByProps({ label: "显示顶部搜索框" }).props.disabled, true);
  assert.equal(renderer.root.findByProps({ label: "文字大小" }).props.disabled, true);
  await unmountStructure(renderer);
});

test("ui-structure: save interaction keeps applyPreferenceChange semantics and the current revision", async () => {
  resetHarness();
  const saveCalls = readyHarness();
  const renderer = await renderStructure(h(HostTreeSettingsScreen, surfaceProps(false)));
  const switchRow = renderer.root.findByProps({ label: "显示后台工作区" });
  await act(async () => {
    switchRow.props.onValueChange(true);
  });
  assert.equal(saveCalls.length, 1);
  assert.deepEqual(
    saveCalls[0].values,
    applyPreferenceChange(hostTreePreferencesSchema.parse({}), { type: "showBackgroundWorkspaces", value: true }),
  );
  assert.equal(saveCalls[0].revision, "7");
  const selectRow = renderer.root.findByProps({ label: "文字大小" });
  await act(async () => {
    selectRow.props.onValueChange("large");
  });
  assert.equal(saveCalls.length, 2);
  assert.deepEqual(
    saveCalls[1].values,
    applyPreferenceChange(hostTreePreferencesSchema.parse({}), { type: "textSize", value: "large" }),
  );
  assert.equal(saveCalls[1].revision, "7");
  // Switching back to auto persists the new default tier.
  await act(async () => {
    selectRow.props.onValueChange("auto");
  });
  assert.equal(saveCalls.length, 3);
  assert.equal(saveCalls[2].values.textSize, "auto");
  assert.equal(saveCalls[2].revision, "7");
  await act(async () => {
    renderer.root.findByProps({ testID: "mobile-resource-bar-style-rings" }).props.onPress();
  });
  assert.equal(saveCalls.length, 4);
  assert.deepEqual(
    saveCalls[3].values,
    applyPreferenceChange(hostTreePreferencesSchema.parse({}), { type: "mobileResourceBarStyle", value: "rings" }),
    "R160 r2 segmented radio persists mobileResourceBarStyle=rings through applyPreferenceChange",
  );
  assert.equal(saveCalls[3].revision, "7");
  assertCleanStructure(renderer.toJSON());
  await unmountStructure(renderer);
});

test("ui-structure: compact smoke — the screen does not read layout and stays clean", async () => {
  resetHarness();
  readyHarness();
  const renderer = await renderStructure(h(HostTreeSettingsScreen, surfaceProps(true)));
  assertCleanStructure(renderer.toJSON());
  assert.equal(structureStats(renderer.toJSON()).rows, 5);
  await unmountStructure(renderer);
});

test("ui-structure: settings shows the background sessions switch off by default and saves it (REQ-07)", async () => {
  resetHarness();
  const saveCalls = readyHarness();
  const renderer = await renderStructure(h(HostTreeSettingsScreen, surfaceProps(false)));
  assertCleanStructure(renderer.toJSON());
  const sessionSwitch = renderer.root.findByProps({ label: "显示后台会话" });
  assert.equal(sessionSwitch.props.value, false, "background sessions are hidden by default");
  assert.equal(sessionSwitch.props.disabled, false);
  await act(async () => {
    sessionSwitch.props.onValueChange(true);
  });
  assert.equal(saveCalls.length, 1);
  assert.equal(saveCalls[0].revision, "7");
  assert.equal(saveCalls[0].values.showBackgroundSessions, true);
  assert.deepEqual(
    saveCalls[0].values,
    applyPreferenceChange(hostTreePreferencesSchema.parse({}), { type: "showBackgroundSessions", value: true }),
  );
  await unmountStructure(renderer);
});

test("ui-structure: anti-vacuity control — two rows in ONE card slot are reported as U5", async () => {
  resetHarness();
  const renderer = await renderStructure(
    h(SettingsCard, null, h(Fragment, null, h(SettingsRow, { label: "a" }), h(SettingsRow, { label: "b" }))),
  );
  const result = checkStructure(renderer.toJSON());
  assert.equal(result.violations.length, 1);
  assert.equal(result.violations[0].rule, "U5");
  await unmountStructure(renderer);
});

test("ui-structure: anti-vacuity control — a row embedded in View is reported as U2 at runtime", async () => {
  resetHarness();
  const renderer = await renderStructure(h(SettingsCard, null, h(View, null, h(SettingsRow, { label: "embedded" }))));
  const result = checkStructure(renderer.toJSON());
  assert.equal(result.violations.length, 1);
  assert.equal(result.violations[0].rule, "U2");
  await unmountStructure(renderer);
});

test("ui-structure: anti-vacuity control — a card inside the section info heading slot is reported as U6 (v3-r3)", async () => {
  resetHarness();
  const renderer = await renderStructure(
    h(SettingsSection, { title: "t", info: h(SettingsCard, null, h(SettingsRow, { label: "x" })) }),
  );
  const result = checkStructure(renderer.toJSON());
  // The misplaced card is the violation; the row it legitimately contains stays shielded
  // by its card slot (U5/U2 see one row in one slot, both legal).
  assert.equal(result.violations.length, 1);
  assert.equal(result.violations[0].rule, "U6");
  await unmountStructure(renderer);
});

test("ui-structure: anti-vacuity control — exceptionTestIDs cannot exempt a container with host rows (U7, v3-r3)", async () => {
  resetHarness();
  const renderer = await renderStructure(
    h(
      SettingsCard,
      { testID: "fake-divided" },
      h(Fragment, null, h(SettingsRow, { label: "a" }), h(SettingsRow, { label: "b" })),
    ),
  );
  const result = checkStructure(renderer.toJSON(), { exceptionTestIDs: ["fake-divided"] });
  // The registration is invalid (U7) and ignored, so the two-row slot still reports U5.
  assert.deepEqual(result.violations.map((v) => v.rule).sort(), ["U5", "U7"]);
  await unmountStructure(renderer);
});
