import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement as h } from "react";
import { type ReactTestRenderer } from "react-test-renderer";
import {
  assertCleanStructure,
  renderStructure,
  unmountStructure,
} from "../../scripts/ui-structure/structure-check.ts";
import { harness, resetHarness } from "../../scripts/ui-structure/harness-state.ts";
import { HostTreeSidebarView } from "../../client/host-tree-view.tsx";
import { hostTreePreferencesSchema } from "../../shared/preferences.ts";

/**
 * 0.21.2-compatible scenarios for the sidebar view itself (G2 runtime rendering):
 *  - <ProjectIcon> in the project group header (ref / displayName / scaled size);
 *  - the new "waiting" indicator renders a static Clock glyph and keeps its
 *    status section (no spinner, no dropped group);
 *  - the toolbar no longer offers the background toggle nor the "back to Paseo
 *    default sidebar" switch; the remaining chips and collapse control stay.
 *  - textSize "auto" scales with theme.fontSize.base.
 */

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
};

const fontSizes = (base: number) => ({
  sm: base - 2,
  base,
  lg: base + 2,
  xl: base + 4,
  "2xl": base + 8,
  "3xl": base + 12,
  "4xl": base + 16,
  content: base,
  code: base - 1,
});

function makeProject(id: string, displayName: string) {
  return {
    ref: { kind: "project", key: `["h1","${id}"]`, hostId: "h1", id },
    hostId: "h1",
    displayName,
    rootPath: `/work/${id}`,
    kind: "git",
    iconRevision: null,
  };
}

function makeWorkspace(project: any, id: string, indicator: string) {
  return {
    ref: { kind: "workspace", key: `["h1","${id}"]`, hostId: "h1", id },
    hostId: "h1",
    project: project.ref,
    pinnedAt: null,
    labels: [],
    background: false,
    branch: null,
    createdAt: "2026-12-01T00:00:00Z",
    lastPromptAt: null,
    parentAgent: null,
    parentWorkspace: null,
    indicator,
    indicatorLabel: null,
    id,
    projectId: project.ref.id,
    projectDisplayName: project.displayName,
    projectRootPath: project.rootPath,
    directory: project.rootPath,
    projectKind: "git",
    kind: "worktree",
    name: id,
    title: null,
    status: indicator,
    statusEnteredAt: null,
    archivingAt: null,
    diffStat: null,
    metadata: {},
  };
}

function seedHarness(workspaces: any[]) {
  const project = makeProject("p1", "演示项目");
  harness.hosts = [{ serverId: "h1", label: "主机一", status: "online" }];
  harness.clientState.projects = [project];
  harness.clientState.workspaces = workspaces.map((ws) => ws);
  return project;
}

function sidebarProps(extra: Record<string, unknown> = {}) {
  return {
    theme: lightTheme,
    layout: { compact: false, platform: "web" },
    active: { workspace: null, agent: null },
    navigation: {
      openWorkspace() {},
      openAgent() {},
      openTerminal() {},
      openProject() {},
    },
    dismiss() {},
    ...extra,
  } as any;
}

function readySettings(values: Record<string, unknown>) {
  harness.settingsOverride = {
    status: "ready",
    values: hostTreePreferencesSchema.parse(values),
    revision: "1",
    saving: false,
    saveError: null,
    error: null,
    save: async () => true,
    reload: async () => {},
    reset: async () => true,
  };
}

function textNodes(renderer: ReactTestRenderer, text: string) {
  return renderer.root.findAll(
    (node) =>
      String(node.type) === "Text" &&
      (node.children ?? []).some((child) => typeof child === "string" && child.includes(text)),
  );
}

test("ui-structure: project header renders ProjectIcon with the project ref, displayName and scaled size", async () => {
  resetHarness();
  const project = seedHarness([makeWorkspace(makeProject("p1", "演示项目"), "ws-1", "waiting")]);
  const renderer = await renderStructure(h(HostTreeSidebarView, sidebarProps()));
  assertCleanStructure(renderer.toJSON());
  const icons = renderer.root.findAllByType("ProjectIcon" as any);
  assert.equal(icons.length, 1);
  assert.deepEqual(icons[0].props.project, project.ref);
  assert.equal(icons[0].props.displayName, "演示项目");
  // fs(15) at the default auto scale (host base absent -> 14): round(15 * 14 / 13).
  assert.equal(icons[0].props.size, Math.round((15 * 14) / 13));
  await unmountStructure(renderer);
});

test("ui-structure: waiting workspace renders a static Clock glyph and the 等待中 badge, never a spinner", async () => {
  resetHarness();
  seedHarness([makeWorkspace(makeProject("p1", "演示项目"), "等待工作区", "waiting")]);
  const renderer = await renderStructure(h(HostTreeSidebarView, sidebarProps()));
  assertCleanStructure(renderer.toJSON());
  const clocks = renderer.root.findAll(
    (node) => String(node.type) === "Icon" && node.props.name === "Clock",
  );
  assert.ok(clocks.length >= 1, "waiting row glyph uses the static Clock icon");
  assert.equal(renderer.root.findAllByType("ActivityIndicator" as any).length, 0);
  assert.ok(textNodes(renderer, "等待中").length >= 1, "waiting badge label renders");
  assert.ok(textNodes(renderer, "等待工作区").length >= 1, "waiting workspace title renders");
  await unmountStructure(renderer);
});

test("ui-structure: status view keeps the waiting section alongside done", async () => {
  resetHarness();
  const project = makeProject("p1", "演示项目");
  seedHarness([
    makeWorkspace(project, "等待工作区", "waiting"),
    makeWorkspace(project, "完成工作区", "done"),
  ]);
  readySettings({ viewMode: "status" });
  const renderer = await renderStructure(h(HostTreeSidebarView, sidebarProps()));
  assertCleanStructure(renderer.toJSON());
  assert.ok(textNodes(renderer, "等待中").length >= 1, "waiting section header renders");
  assert.ok(textNodes(renderer, "已完成").length >= 1, "done section header renders");
  assert.ok(textNodes(renderer, "等待工作区").length >= 1);
  assert.ok(textNodes(renderer, "完成工作区").length >= 1);
  await unmountStructure(renderer);
});

test("ui-structure: toolbar omits the background toggle and the default-sidebar switch", async () => {
  const controller = {
    isActive: () => true,
    select: async () => {},
    selectDefault: async () => {
      throw new Error("selectDefault must not be reachable from the sidebar toolbar");
    },
    toggle: async () => {},
    subscribe: () => () => {},
  };

  for (const scenario of [
    { name: "without a controller", extra: {} },
    { name: "with a host-provided controller", extra: { sidebarView: controller } },
  ]) {
    resetHarness();
    seedHarness([
      makeWorkspace(makeProject("p1", "演示项目"), "ws-1", "done"),
      { ...makeWorkspace(makeProject("p1", "演示项目"), "ws-bg", "done"), background: true },
    ]);
    const renderer = await renderStructure(h(HostTreeSidebarView, sidebarProps(scenario.extra)));
    assertCleanStructure(renderer.toJSON());
    // The remaining toolbar controls still render...
    for (const label of ["按主机", "按状态", "运行优先", "全部折叠"]) {
      assert.equal(
        renderer.root.findAllByProps({ accessibilityLabel: label }).length,
        1,
        `${scenario.name}: ${label} control still renders`,
      );
    }
    // ...but the background toggle and the default-sidebar switch are gone.
    assert.equal(
      renderer.root.findAllByProps({ accessibilityLabel: "后台" }).length,
      0,
      `${scenario.name}: no 后台 toolbar button`,
    );
    assert.equal(
      renderer.root.findAllByProps({ accessibilityLabel: "切换到 Paseo 默认侧栏" }).length,
      0,
      `${scenario.name}: no default-sidebar button`,
    );
    assert.equal(
      renderer.root.findAll(
        (node) => String(node.type) === "Icon" && node.props.name === "PanelLeft",
      ).length,
      0,
      `${scenario.name}: no PanelLeft glyph`,
    );
    await unmountStructure(renderer);
  }
});

test("ui-structure: textSize auto scales titles with theme.fontSize.base", async () => {
  resetHarness();
  seedHarness([makeWorkspace(makeProject("p1", "演示项目"), "字号工作区", "done")]);
  readySettings({ textSize: "auto" });

  const at16 = await renderStructure(
    h(HostTreeSidebarView, sidebarProps({ theme: { ...lightTheme, fontSize: fontSizes(16) } })),
  );
  const title16 = textNodes(at16, "字号工作区")[0];
  assert.equal(title16.props.style.fontSize, Math.round((12 * 16) / 13));
  await unmountStructure(at16);

  const at14 = await renderStructure(
    h(HostTreeSidebarView, sidebarProps({ theme: { ...lightTheme, fontSize: fontSizes(14) } })),
  );
  const title14 = textNodes(at14, "字号工作区")[0];
  assert.equal(title14.props.style.fontSize, Math.round((12 * 14) / 13));
  await unmountStructure(at14);
});

test("ui-structure: empty directory renders the empty state without crashing", async () => {
  resetHarness();
  const renderer = await renderStructure(h(HostTreeSidebarView, sidebarProps()));
  assertCleanStructure(renderer.toJSON());
  assert.ok(textNodes(renderer, "暂无连接的主机或项目").length >= 1);
  await unmountStructure(renderer);
});
