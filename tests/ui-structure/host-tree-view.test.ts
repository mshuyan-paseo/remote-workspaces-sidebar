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
import { hostTreePreferencesSchema } from "../../shared/preferences.ts";
import { indicatorColor } from "../../client/tree-model.ts";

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

function makeProject(id: string, displayName: string, hostId = "h1") {
  return {
    ref: { kind: "project", key: `["${hostId}","${id}"]`, hostId, id },
    hostId,
    displayName,
    rootPath: `/work/${id}`,
    kind: "git",
    iconRevision: null,
  };
}

function makeWorkspace(project: any, id: string, indicator: string, hostId = "h1") {
  return {
    ref: { kind: "workspace", key: `["${hostId}","${id}"]`, hostId, id },
    hostId,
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

function makeAgent(workspace: any, id: string, extra: Record<string, unknown> = {}) {
  return {
    ref: { kind: "agent", key: `["${workspace.hostId}","${id}"]`, hostId: workspace.hostId, id },
    hostId: workspace.hostId,
    workspace: workspace.ref,
    parentAgent: null,
    id,
    workspaceId: workspace.id,
    provider: "default",
    status: "running",
    backgroundWork: { count: 0 },
    background: false,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
    lastActivityAt: "2026-12-01T00:00:00Z",
    title: null,
    cwd: "/",
    model: null,
    currentModeId: null,
    thinkingOptionId: null,
    requiresAttention: false,
    attentionReason: null,
    parentAgentId: null,
    labels: {},
    metadata: {},
    ...extra,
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

test("ui-structure: waiting workspace renders a static Clock glyph and no default status label, never a spinner", async () => {
  resetHarness();
  seedHarness([makeWorkspace(makeProject("p1", "演示项目"), "等待工作区", "waiting")]);
  const renderer = await renderStructure(h(HostTreeSidebarView, sidebarProps()));
  assertCleanStructure(renderer.toJSON());
  const clocks = renderer.root.findAll(
    (node) => String(node.type) === "Icon" && node.props.name === "Clock",
  );
  assert.ok(clocks.length >= 1, "waiting row glyph uses the static Clock icon");
  assert.equal(renderer.root.findAllByType("ActivityIndicator" as any).length, 0);
  assert.equal(textNodes(renderer, "等待中").length, 0, "R160: the default 等待中 text badge is removed from the workspace row; the Clock glyph carries the state");
  assert.ok(textNodes(renderer, "等待工作区").length >= 1, "waiting workspace title renders");
  assert.equal(
    renderer.root.findAll((node) => node.props.accessibilityLabel === "打开工作区 等待工作区，等待中").length,
    1,
    "without visible sessions the accessible name still reads the effective waiting state",
  );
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

test("ui-structure: R165/R201 displayed unified aggregate promotes an official-done parent with a running remote child to waiting Clock + active 1/1; the remote child session is excluded from lists and counts (R72)", async () => {
  resetHarness();
  const parentProject = makeProject("p1", "演示项目");
  const childProject = makeProject("p2", "远端项目", "h2");
  const parentWorkspace = makeWorkspace(parentProject, "父工作区", "waiting");
  const childWorkspace = makeWorkspace(childProject, "子工作区", "running", "h2");
  harness.hosts = [
    { serverId: "h1", label: "主机一", status: "online" },
    { serverId: "h2", label: "主机二", status: "online" },
  ];
  harness.clientState.projects = [parentProject, childProject];
  harness.clientState.workspaces = [parentWorkspace, childWorkspace];
  // A running remote child that still carries the legacy cross-host lineage labels.
  harness.clientState.agents = [
    makeAgent(parentWorkspace, "agent-parent", { status: "idle" }),
    makeAgent(childWorkspace, "agent-child", {
      status: "running",
      parentAgentId: "agent-parent",
      labels: {
        "paseo.parent-agent-id": "agent-parent",
        "paseo.parent-server-id": "h1",
      },
    }),
  ];

  const renderer = await renderStructure(h(HostTreeSidebarView, sidebarProps()));
  assertCleanStructure(renderer.toJSON());

  try {
  // R201: the parent's only displayed session is official done, but its remote
  // running child is an active descendant. The same displayed-session summary
  // that drives every workspace/header glyph promotes the parent to unified
  // waiting: Clock glyph and active count 1/1, never a gray done row.
  const parentWorkspaceButtons = renderer.root.findAll(
    (node) => String(node.type) === "Pressable" && String(node.props.accessibilityLabel ?? "").startsWith("打开工作区 父工作区，"),
  );
  assert.equal(parentWorkspaceButtons.length, 1, "parent workspace row is rendered once");
  const parentButton = parentWorkspaceButtons[0]!;
  assert.equal(
    parentButton.props.accessibilityLabel,
    "打开工作区 父工作区，等待中，1 个活跃，共 1 个会话",
    "R201: idle official-done parent with a running remote child is unified waiting with one active top-level session",
  );
  const parentClocks = parentButton.findAll(
    (node) => String(node.type) === "Icon" && node.props.name === "Clock",
  );
  assert.equal(parentClocks.length, 1, "parent workspace row shows exactly one static Clock glyph");
  assert.equal(parentClocks[0]!.props.color, indicatorColor("waiting", lightTheme.colors as any), "Clock uses the unified waiting accent");
  assert.equal(parentButton.findAllByType("ActivityIndicator" as any).length, 0, "waiting parent is not a running spinner");
  const waitingBadge = parentButton.parent!.findByProps({ testID: "workspace-session-count" });
  const waitingBadgeTexts = waitingBadge.findAllByType("Text" as any);
  assert.deepEqual(waitingBadgeTexts.map((node: any) => (node.children ?? []).join("")), ["1", "/1"], "R201: parent workspace active count is 1/1, child excluded");
  assert.equal(waitingBadgeTexts[0]!.props.style.color, indicatorColor("waiting", lightTheme.colors as any), "active numerator uses the unified waiting accent");

  // R211: the remote running child is hidden by R72, so the workspace whose
  // only input row is that child owns a filtered-empty done bypass. Neither
  // its workspace row nor its project header keeps the polluted native running
  // spinner; both resolve to the unified gray done state.
  const spinners = renderer.root.findAllByType("ActivityIndicator" as any);
  assert.equal(spinners.length, 0, "R211: the child-only remote workspace no longer spins; no workspace or project header falls back to native running");

  assert.equal(
    renderer.root.findAll((node) => String(node.type) === "Pressable" && String(node.props.accessibilityLabel ?? "").startsWith("打开工作区 父工作区，已完成，")).length,
    0,
    "R201: no gray done aggregate remains for the waiting parent",
  );
  assert.equal(
    renderer.root.findAll((node) => String(node.type) === "Pressable" && String(node.props.accessibilityLabel ?? "").startsWith("打开工作区 父工作区，待查看，")).length,
    0,
    "R201: the parent stays waiting, not green needs_review, while its remote child runs",
  );
  for (const legacyLabel of ["跨主机运行中", "跨主机待确认"]) {
    assert.equal(
      textNodes(renderer, legacyLabel).length,
      0,
      `${legacyLabel} must never be rendered again`,
    );
  }
  for (const badgeLabel of ["子任务", "协作"]) {
    assert.equal(
      textNodes(renderer, badgeLabel).length,
      0,
      `no ${badgeLabel} badge may appear anywhere in the tree`,
    );
  }
  // R72 + R211: the remote child is identified by parentAgentId and both parent
  // labels; it is excluded before grouping, so its workspace has zero visible
  // sessions and resolves through filteredEmptyWorkspaces to gray done: no
  // session count in the accessible name, no expand arrow and no session row.
  const childWorkspaceButtons = renderer.root.findAll(
    (node) => String(node.type) === "Pressable" && String(node.props.accessibilityLabel ?? "").startsWith("打开工作区 子工作区，"),
  );
  assert.equal(childWorkspaceButtons.length, 1, "the remote workspace row itself stays visible with the unified done indicator");
  assert.equal(
    childWorkspaceButtons[0]!.props.accessibilityLabel,
    "打开工作区 子工作区，已完成",
    "R72 + R211: a workspace whose only agent is a child session exposes no session counts and reads as done",
  );
  const childDoneChecks = childWorkspaceButtons[0]!.findAll(
    (node) => String(node.type) === "Icon" && node.props.name === "Check",
  );
  assert.equal(childDoneChecks.length, 1, "R211: child-only workspace row shows one gray done Check glyph");
  assert.equal(childDoneChecks[0]!.props.color, indicatorColor("done", lightTheme.colors as any), "child-only workspace uses muted done color");
  assert.equal(childWorkspaceButtons[0]!.findAllByType("ActivityIndicator" as any).length, 0, "child-only workspace row is not a spinner");
  const childProjectButtons = renderer.root.findAll(
    (node) => String(node.type) === "Pressable" && String(node.props.accessibilityLabel ?? "").startsWith("切换项目 远端项目"),
  );
  assert.equal(childProjectButtons.length, 1, "remote child-only project header rendered once");
  assert.equal(childProjectButtons[0]!.props.accessibilityLabel, "切换项目 远端项目", "R211: child-only project announces no active/total counts");
  const childProjectChecks = childProjectButtons[0]!.findAll(
    (node) => String(node.type) === "Icon" && node.props.name === "Check",
  );
  assert.equal(childProjectChecks.length, 1, "R211: child-only project header shows one gray done Check glyph");
  assert.equal(childProjectChecks[0]!.props.color, indicatorColor("done", lightTheme.colors as any), "child-only project header uses muted done color");
  assert.equal(childProjectButtons[0]!.findAllByType("ActivityIndicator" as any).length, 0, "child-only project header is not a spinner");
  assert.equal(
    renderer.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === "展开会话 子工作区").length,
    0,
    "R72: the child-only workspace draws no expand arrow",
  );
  assert.equal(
    renderer.root.findAll((node) => String(node.type) === "Pressable" && String(node.props.accessibilityLabel ?? "").startsWith("打开会话 ")).length,
    0,
    "R72: no child session row is rendered anywhere",
  );
  } finally {
    await unmountStructure(renderer);
  }
});

test("ui-structure: a background workspace with an unarchived agent stays visible when the switch is off", async () => {
  resetHarness();
  const project = makeProject("p1", "演示项目");
  const backgroundWorkspace = {
    ...makeWorkspace(project, "后台工作区", "done"),
    background: true,
  };
  harness.hosts = [{ serverId: "h1", label: "主机一", status: "online" }];
  harness.clientState.projects = [project];
  harness.clientState.workspaces = [backgroundWorkspace];
  harness.clientState.agents = [makeAgent(backgroundWorkspace, "agent-bg")];
  readySettings({ showBackgroundWorkspaces: false });

  const renderer = await renderStructure(h(HostTreeSidebarView, sidebarProps()));
  assertCleanStructure(renderer.toJSON());
  assert.ok(
    textNodes(renderer, "后台工作区").length >= 1,
    "groupBy(a.workspace.key) keeps the background workspace visible with an unarchived agent",
  );
  await unmountStructure(renderer);

  // Control: the same workspace disappears once its last agent is gone, proving
  // visibility comes from the agent membership query, not from the background flag.
  harness.clientState.agents = [];
  const withoutAgents = await renderStructure(h(HostTreeSidebarView, sidebarProps()));
  assertCleanStructure(withoutAgents.toJSON());
  assert.equal(textNodes(withoutAgents, "后台工作区").length, 0);
  await unmountStructure(withoutAgents);
});

test("ui-structure: archiving a workspace warns about the agents it will stop", async () => {
  resetHarness();
  const project = makeProject("p1", "演示项目");
  const workspace = makeWorkspace(project, "运行工作区", "running");
  harness.hosts = [{ serverId: "h1", label: "主机一", status: "online" }];
  harness.clientState.projects = [project];
  harness.clientState.workspaces = [workspace];
  harness.clientState.agents = [
    makeAgent(workspace, "agent-1", { status: "running" }),
    makeAgent(workspace, "agent-2", { status: "idle" }),
  ];

  const renderer = await renderStructure(h(HostTreeSidebarView, sidebarProps()));
  const trigger = renderer.root.findAllByProps({ accessibilityLabel: "工作区操作 运行工作区" })[0]!;
  await act(async () => {
    trigger.props.onPress({ nativeEvent: { pageX: 12, pageY: 12 } });
  });
  const archive = renderer.root.findAllByProps({ accessibilityLabel: "归档工作区" })[0]!;
  await act(async () => {
    archive.props.onPress();
  });
  assert.ok(
    textNodes(renderer, "将中断 1 个活跃代理").length >= 1,
    "the archive confirmation names the one running agent it would stop",
  );
  await unmountStructure(renderer);
});

test("ui-structure: removing a project warns about running and waiting agents", async () => {
  resetHarness();
  const project = makeProject("p1", "演示项目");
  const running = makeWorkspace(project, "运行工作区", "running");
  const waiting = makeWorkspace(project, "等待工作区", "waiting");
  harness.hosts = [{ serverId: "h1", label: "主机一", status: "online" }];
  harness.clientState.projects = [project];
  harness.clientState.workspaces = [running, waiting];
  harness.clientState.agents = [
    makeAgent(running, "agent-1", { status: "running" }),
    makeAgent(waiting, "agent-2", { status: "idle" }),
  ];

  const renderer = await renderStructure(h(HostTreeSidebarView, sidebarProps()));
  const trigger = renderer.root.findAllByProps({ accessibilityLabel: "项目操作 演示项目" })[0]!;
  await act(async () => {
    trigger.props.onPress({ nativeEvent: { pageX: 12, pageY: 12 } });
  });
  const remove = renderer.root.findAllByProps({ accessibilityLabel: "移除项目" })[0]!;
  await act(async () => {
    remove.props.onPress();
  });
  assert.ok(
    textNodes(renderer, "归档 2 个工作区并中断 2 个代理").length >= 1,
    "one running agent plus one waiting workspace are both counted",
  );
  await unmountStructure(renderer);
});

// ---------------------------------------------------------------------------
// Projectless workspaces (Paseo 0.21.4) and live-count / background-filter fixes
// ---------------------------------------------------------------------------

/** A synced workspace with null project fields, as Paseo 0.21.4 delivers them. */
function makeProjectlessWorkspace(
  id: string,
  indicator: string,
  hostId = "h1",
  extra: Record<string, unknown> = {},
) {
  return {
    ...makeWorkspace(makeProject("__none__", ""), id, indicator, hostId),
    project: null,
    projectId: null,
    projectDisplayName: null,
    projectRootPath: null,
    directory: `/free/${id}`,
    projectKind: "directory",
    kind: "directory",
    ...extra,
  };
}

test("ui-structure: projectless workspaces render the fixed 独立工作区 group without project actions", async () => {
  resetHarness();
  const project = makeProject("p1", "演示项目");
  const normal = makeWorkspace(project, "普通工作区", "done");
  const free = makeProjectlessWorkspace("独立工作区一", "running");
  harness.hosts = [{ serverId: "h1", label: "主机一", status: "online" }];
  harness.clientState.projects = [project];
  harness.clientState.workspaces = [normal, free];
  harness.clientState.agents = [
    makeAgent(free, "free-running", { title: "独立运行会话", status: "running", lastActivityAt: new Date().toISOString() }),
  ];

  const renderer = await renderStructure(h(HostTreeSidebarView, sidebarProps()));
  assertCleanStructure(renderer.toJSON());
  assert.ok(textNodes(renderer, "独立工作区一").length >= 1, "the projectless workspace row renders");
  assert.equal(
    renderer.root.findAllByProps({ accessibilityLabel: "切换分组 独立工作区，1 个活跃，共 1 个会话" }).length,
    1,
    "the projectless group header sums official session states (1 running / 1 total), not workspace counts",
  );
  // Only the real project keeps the icon, the + button and the ··· menu.
  assert.equal(renderer.root.findAllByType("ProjectIcon" as any).length, 1);
  assert.equal(renderer.root.findAllByProps({ accessibilityLabel: "项目操作 独立工作区" }).length, 0);
  assert.equal(renderer.root.findAllByProps({ accessibilityLabel: "在 独立工作区 新建工作区" }).length, 0);
  assert.equal(renderer.root.findAllByProps({ accessibilityLabel: "项目操作 演示项目" }).length, 1);
  // No null project field may leak into rendered text.
  const nullLeaks = renderer.root.findAll(
    (node) =>
      String(node.type) === "Text" &&
      (node.children ?? []).some((child) => typeof child === "string" && child.includes("null")),
  );
  assert.equal(nullLeaks.length, 0, "no rendered text contains 'null'");
  await unmountStructure(renderer);
});

test("ui-structure: a pinned projectless row shows host context without a null project name", async () => {
  resetHarness();
  const free = makeProjectlessWorkspace("置顶独立", "done", "h1", {
    pinnedAt: "2026-12-02T00:00:00Z",
  });
  harness.hosts = [{ serverId: "h1", label: "主机一", status: "online" }];
  harness.clientState.workspaces = [free];

  const renderer = await renderStructure(h(HostTreeSidebarView, sidebarProps()));
  assertCleanStructure(renderer.toJSON());
  assert.ok(textNodes(renderer, "主机一").length >= 1, "R160: the pinned projectless row keeps its host context only — no project segment");
  assert.equal(textNodes(renderer, "已完成").length, 0, "R160: the default done fallback text is no longer shown in the second line");
  assert.equal(textNodes(renderer, "主机一 · null").length, 0);
  const trailingSeparator = renderer.root.findAll(
    (node) =>
      String(node.type) === "Text" &&
      (node.children ?? []).some((child) => typeof child === "string" && /·\s*$/.test(child)),
  );
  assert.equal(trailingSeparator.length, 0, "no meta text ends with a trailing separator");
  await unmountStructure(renderer);
});

test("ui-structure: projectless workspaces are searchable by their directory", async () => {
  resetHarness();
  const project = makeProject("p1", "演示项目");
  const normal = makeWorkspace(project, "普通工作区", "done");
  const free = makeProjectlessWorkspace("独立工作区一", "done", "h1", {
    directory: "E:\\free\\solo-dir",
  });
  harness.hosts = [{ serverId: "h1", label: "主机一", status: "online" }];
  harness.clientState.projects = [project];
  harness.clientState.workspaces = [normal, free];
  // R153: the search box is hidden by default; opt in explicitly to test its matching logic.
  readySettings({ showSearchBar: true });

  const renderer = await renderStructure(h(HostTreeSidebarView, sidebarProps()));
  const search = renderer.root.findAllByProps({ accessibilityLabel: "搜索主机与工作区" })[0]!;
  await act(async () => {
    search.props.onChangeText("solo-dir");
  });
  assert.ok(textNodes(renderer, "独立工作区一").length >= 1, "the directory term finds the projectless workspace");
  assert.ok(textNodes(renderer, "独立工作区").length >= 1, "its group header stays visible");
  assert.equal(textNodes(renderer, "普通工作区").length, 0, "non-matching workspaces stay hidden");
  await unmountStructure(renderer);
});

test("ui-structure: the remove confirmation counts live workspaces, excluding archiving ones", async () => {
  resetHarness();
  const project = makeProject("p1", "演示项目");
  harness.hosts = [{ serverId: "h1", label: "主机一", status: "online" }];
  harness.clientState.projects = [project];
  harness.clientState.workspaces = [
    makeWorkspace(project, "工作区甲", "done"),
    makeWorkspace(project, "工作区乙", "done"),
  ];

  const renderer = await renderStructure(h(HostTreeSidebarView, sidebarProps()));
  const trigger = renderer.root.findAllByProps({ accessibilityLabel: "项目操作 演示项目" })[0]!;
  await act(async () => {
    trigger.props.onPress({ nativeEvent: { pageX: 12, pageY: 12 } });
  });
  const remove = renderer.root.findAllByProps({ accessibilityLabel: "移除项目" })[0]!;
  await act(async () => {
    remove.props.onPress();
  });
  assert.ok(textNodes(renderer, "归档 2 个工作区（外部项目目录不删除）").length >= 1);

  // A workspace created while the confirmation is open is counted immediately —
  // the dialog must not keep the snapshot captured when the menu opened.
  harness.clientState.workspaces = [
    ...harness.clientState.workspaces,
    makeWorkspace(project, "工作区丙", "done"),
  ];
  await act(async () => {
    renderer.update(h(HostTreeSidebarView, sidebarProps()));
  });
  assert.ok(textNodes(renderer, "归档 3 个工作区（外部项目目录不删除）").length >= 1, "the count follows live state");

  // An already-archiving workspace will not be archived again and is excluded.
  harness.clientState.workspaces = [
    ...harness.clientState.workspaces,
    { ...makeWorkspace(project, "归档中", "done"), archivingAt: "2026-12-06T00:00:00Z" },
  ];
  await act(async () => {
    renderer.update(h(HostTreeSidebarView, sidebarProps()));
  });
  assert.ok(textNodes(renderer, "归档 3 个工作区（外部项目目录不删除）").length >= 1);
  assert.equal(textNodes(renderer, "归档 4 个工作区（外部项目目录不删除）").length, 0);
  await unmountStructure(renderer);
});

test("R222-R1 ui-structure: blocked project removal shows sanitized warnings, cancel sends nothing, explicit force sends force:true", async () => {
  resetHarness();
  const project = makeProject("p1", "演示项目");
  const running = makeWorkspace(project, "运行工作区", "running");
  const dirty = makeWorkspace(project, "脏工作区", "done");
  harness.hosts = [{ serverId: "h1", label: "主机一", status: "online" }];
  harness.clientState.projects = [project];
  harness.clientState.workspaces = [running, dirty];
  harness.clientState.agents = [makeAgent(running, "agent-1", { status: "running" })];
  const calls: any[] = [];
  harness.rpcImpls["remote-workspaces-sidebar.remove-project"] = async (input: any) => {
    calls.push(input);
    if (input.force === true) return { removedWorkspaceIds: ["运行工作区", "脏工作区"] };
    return {
      ok: false,
      status: "blocked",
      code: "RWS_PROJECT_REMOVE_BLOCKED",
      message: "目标主机阻止了项目移除，请查看警告后决定是否强制移除。",
      warnings: [
        { workspaceId: "运行工作区", code: "agents.running", message: "仍有 2 个代理正在运行，强制移除会中断它们。" },
        {
          workspaceId: "脏工作区",
          code: "fs.eacces",
          pluginName: "Git Guard",
          message: "failed reading C:\\Users\\bob smith\\My Docs\\a.txt; PGPASSWORD=syntheticPGPASS123; contact bob@example.com",
        },
      ],
    };
  };
  const openRemoveConfirm = async (renderer: ReactTestRenderer) => {
    const trigger = renderer.root.findAllByProps({ accessibilityLabel: "项目操作 演示项目" })[0]!;
    await act(async () => {
      trigger.props.onPress({ nativeEvent: { pageX: 12, pageY: 12 } });
    });
    const remove = renderer.root.findAllByProps({ accessibilityLabel: "移除项目" })[0]!;
    await act(async () => {
      remove.props.onPress();
    });
  };
  const click = async (renderer: ReactTestRenderer, label: string) => {
    const button = renderer.root.findAllByProps({ accessibilityLabel: label })[0]!;
    assert.ok(button, `button ${label} exists`);
    await act(async () => {
      button.props.onPress();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  };

  const renderer = await renderStructure(h(HostTreeSidebarView, sidebarProps()));
  await openRemoveConfirm(renderer);
  await click(renderer, "移除");
  assert.equal(calls.length, 1);
  assert.notEqual(calls[0].force, true, "first removal attempt never forces");
  assert.ok(textNodes(renderer, "主机阻止了本次移除：").length >= 1);
  assert.ok(textNodes(renderer, "运行工作区：仍有 2 个代理正在运行，强制移除会中断它们。").length >= 1);
  const rendered = renderer.root
    .findAll((node) => String(node.type) === "Text")
    .flatMap((node) => (node.children ?? []).filter((child): child is string => typeof child === "string"));
  const hostile = rendered.find((text) => text.startsWith("脏工作区：Git Guard："));
  assert.ok(hostile, `sanitized plugin warning is visible: ${JSON.stringify(rendered)}`);
  assert.ok(hostile!.includes("[路径已隐藏]") && hostile!.includes("PGPASSWORD=[redacted]") && hostile!.includes("[邮箱已隐藏]"), hostile!);
  for (const forbidden of ["bob smith", "My Docs", "a.txt", "syntheticPGPASS123", "bob@example.com"]) {
    assert.equal(rendered.some((text) => text.includes(forbidden)), false, `UI warning leaked ${forbidden}`);
  }
  assert.equal(renderer.root.findAllByProps({ accessibilityLabel: "移除" }).length, 0);
  assert.equal(renderer.root.findAllByProps({ accessibilityLabel: "强制移除" }).length, 1);
  assert.equal(harness.toastCalls.some((toast) => toast.kind === "show" && /已.*移除项目/.test(toast.message)), false);

  // Cancel closes the panel without any second RPC or forced flag.
  await act(async () => {
    renderer.root.findAllByProps({ accessibilityLabel: "取消" })[0]!.props.onPress();
  });
  assert.equal(calls.length, 1, "cancel sends no second request");
  assert.equal(renderer.root.findAllByProps({ accessibilityLabel: "强制移除" }).length, 0);
  assert.ok(textNodes(renderer, "演示项目").length >= 1, "project remains after cancel");

  // Reopen and confirm normally (blocked again); only then force:true is allowed.
  await openRemoveConfirm(renderer);
  await click(renderer, "移除");
  assert.equal(calls.length, 2);
  assert.notEqual(calls[1].force, true);
  assert.equal(renderer.root.findAllByProps({ accessibilityLabel: "强制移除" }).length, 1);
  await click(renderer, "强制移除");
  assert.equal(calls.length, 3);
  assert.equal(calls[2].force, true);
  assert.ok(harness.toastCalls.some((toast) => toast.kind === "show" && toast.message === "已强制移除项目"));
  assert.equal(renderer.root.findAllByProps({ accessibilityLabel: "强制移除" }).length, 0);
  assert.equal(renderer.root.findAllByProps({ accessibilityLabel: "取消" }).length, 0);
  await unmountStructure(renderer);
});

test("R222-R1 ui-structure: a failed forced project removal clears the recovery warnings and surfaces an explicit error", async () => {
  resetHarness();
  const project = makeProject("p1", "演示项目");
  harness.hosts = [{ serverId: "h1", label: "主机一", status: "online" }];
  harness.clientState.projects = [project];
  harness.clientState.workspaces = [makeWorkspace(project, "脏工作区", "done")];
  const calls: any[] = [];
  harness.rpcImpls["remote-workspaces-sidebar.remove-project"] = async (input: any) => {
    calls.push(input);
    if (input.force === true) throw new Error("强制移除仍被主机拒绝：工作区仍被锁定");
    return {
      ok: false,
      status: "blocked",
      code: "RWS_PROJECT_REMOVE_BLOCKED",
      message: "目标主机阻止了项目移除，请查看警告后决定是否强制移除。",
      warnings: [{ workspaceId: "脏工作区", code: "worktree.dirty", message: "仍有未提交改动。" }],
    };
  };
  const renderer = await renderStructure(h(HostTreeSidebarView, sidebarProps()));
  const trigger = renderer.root.findAllByProps({ accessibilityLabel: "项目操作 演示项目" })[0]!;
  await act(async () => {
    trigger.props.onPress({ nativeEvent: { pageX: 12, pageY: 12 } });
  });
  await act(async () => {
    renderer.root.findAllByProps({ accessibilityLabel: "移除项目" })[0]!.props.onPress();
  });
  await act(async () => {
    renderer.root.findAllByProps({ accessibilityLabel: "移除" })[0]!.props.onPress();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.equal(renderer.root.findAllByProps({ accessibilityLabel: "强制移除" }).length, 1);
  await act(async () => {
    renderer.root.findAllByProps({ accessibilityLabel: "强制移除" })[0]!.props.onPress();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.equal(calls.length, 2);
  assert.notEqual(calls[0].force, true);
  assert.equal(calls[1].force, true);
  assert.equal(textNodes(renderer, "主机阻止了本次移除：").length, 0, "terminal forced failure must not keep offering the recoverable force action");
  assert.equal(renderer.root.findAllByProps({ accessibilityLabel: "强制移除" }).length, 0);
  assert.equal(renderer.root.findAllByProps({ accessibilityLabel: "移除" }).length, 1, "normal confirm is restored for a fresh attempt");
  assert.ok(textNodes(renderer, "强制移除仍被主机拒绝：工作区仍被锁定").length >= 1, "explicit failure stays visible inline");
  assert.ok(harness.toastCalls.some((toast) => toast.kind === "error" && toast.message.includes("强制移除仍被主机拒绝")));
  assert.equal(harness.toastCalls.some((toast) => toast.kind === "show" && /已.*移除项目/.test(toast.message)), false);
  await unmountStructure(renderer);
});

test("ui-structure: a background workspace whose only agents are background helpers stays hidden", async () => {
  resetHarness();
  const project = makeProject("p1", "演示项目");
  const backgroundWorkspace = {
    ...makeWorkspace(project, "后台工作区", "done"),
    background: true,
  };
  harness.hosts = [{ serverId: "h1", label: "主机一", status: "online" }];
  harness.clientState.projects = [project];
  harness.clientState.workspaces = [backgroundWorkspace];
  harness.clientState.agents = [
    makeAgent(backgroundWorkspace, "agent-helper", { background: true }),
  ];
  readySettings({ showBackgroundWorkspaces: false });

  const renderer = await renderStructure(h(HostTreeSidebarView, sidebarProps()));
  assertCleanStructure(renderer.toJSON());
  assert.equal(
    textNodes(renderer, "后台工作区").length,
    0,
    "background helpers must not force their own workspace visible",
  );
  await unmountStructure(renderer);

  // Control: a non-background agent still keeps the workspace visible.
  harness.clientState.agents = [
    makeAgent(backgroundWorkspace, "agent-user", { background: false }),
  ];
  const visible = await renderStructure(h(HostTreeSidebarView, sidebarProps()));
  assertCleanStructure(visible.toJSON());
  assert.ok(textNodes(visible, "后台工作区").length >= 1);
  await unmountStructure(visible);
});

// ---------------------------------------------------------------------------
// 0.22.0 safer-archive: host warnings block the archive; force is a second,
// explicit confirmation. Pre-0.22.0 hosts (no warnings field) keep the old flow.
// ---------------------------------------------------------------------------

async function openArchivePanel(renderer: ReactTestRenderer, workspaceName: string) {
  const trigger = renderer.root.findAllByProps({ accessibilityLabel: `工作区操作 ${workspaceName}` })[0]!;
  await act(async () => {
    trigger.props.onPress({ nativeEvent: { pageX: 12, pageY: 12 } });
  });
  const archive = renderer.root.findAllByProps({ accessibilityLabel: "归档工作区" })[0]!;
  await act(async () => {
    archive.props.onPress();
  });
}

test("ui-structure: a host-blocked archive shows the warnings and forces only after an explicit second confirm", async () => {
  resetHarness();
  const project = makeProject("p1", "演示项目");
  const workspace = makeWorkspace(project, "运行工作区", "running");
  harness.hosts = [{ serverId: "h1", label: "主机一", status: "online" }];
  harness.clientState.projects = [project];
  harness.clientState.workspaces = [workspace];
  harness.clientState.agents = [makeAgent(workspace, "agent-1", { status: "running" })];

  const calls: Array<{ workspaceId: string; options?: { force?: boolean } }> = [];
  harness.workspaceArchiveImpl = async (workspaceId, options) => {
    calls.push({ workspaceId, options });
    if (!options?.force) {
      return {
        requestId: "r-blocked",
        workspaceId,
        archivedAt: null,
        error: "1 agent is still running and will be stopped. (+2 more warnings)",
        warnings: [
          { code: "agents.running", params: { count: 1 }, message: "1 agent is still running and will be stopped." },
          { code: "directory.not_empty", params: { entries: 3 }, message: "This workspace's folder contains 3 items that will be permanently deleted." },
          { message: "进化会话正在运行", plugin: { id: "agent-evolver", name: "Agent Evolver" } },
        ],
      };
    }
    return { requestId: "r-forced", workspaceId, archivedAt: "2026-12-19T00:00:00Z", error: null };
  };

  const renderer = await renderStructure(h(HostTreeSidebarView, sidebarProps()));
  await openArchivePanel(renderer, "运行工作区");

  // Before the first attempt the local live-agent hint is shown.
  assert.ok(textNodes(renderer, "将中断 1 个活跃代理").length >= 1);
  const confirm = renderer.root.findAllByProps({ accessibilityLabel: "归档" })[0]!;
  await act(async () => {
    confirm.props.onPress();
  });

  // Blocked: the first attempt carried no force, and the popover stays open with
  // the host's warnings rendered verbatim (plugin warnings name their plugin).
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.options, undefined);
  assert.ok(textNodes(renderer, "主机阻止了本次归档：").length >= 1);
  assert.ok(textNodes(renderer, "1 agent is still running and will be stopped.").length >= 1);
  assert.ok(textNodes(renderer, "This workspace's folder contains 3 items that will be permanently deleted.").length >= 1);
  assert.ok(textNodes(renderer, "Agent Evolver：进化会话正在运行").length >= 1);
  assert.equal(textNodes(renderer, "强制归档将跳过这些检查").length, 0, "verbose force boilerplate removed; host warnings remain visible above");
  // The local hint yields to the authoritative host warnings.
  assert.equal(textNodes(renderer, "将中断 1 个活跃代理").length, 0);
  // Nothing was archived and no success toast fired.
  assert.equal(harness.toastCalls.filter((t) => t.kind === "show" && t.message === "已归档工作区").length, 0);
  assert.equal(renderer.root.findAllByProps({ accessibilityLabel: "归档" }).length, 0);

  // The explicit second press forces the archive and closes the popover.
  const force = renderer.root.findAllByProps({ accessibilityLabel: "强制归档" })[0]!;
  await act(async () => {
    force.props.onPress();
  });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1]!.options, { force: true });
  assert.ok(harness.toastCalls.some((t) => t.kind === "show" && t.message === "已归档工作区"));
  assert.equal(renderer.root.findAllByProps({ accessibilityLabel: "强制归档" }).length, 0);
  assert.equal(renderer.root.findAllByProps({ accessibilityLabel: "取消" }).length, 0);
  await unmountStructure(renderer);
});

test("ui-structure: an archive error without warnings still toasts and keeps the normal confirm", async () => {
  resetHarness();
  const project = makeProject("p1", "演示项目");
  const workspace = makeWorkspace(project, "消失工作区", "done");
  harness.hosts = [{ serverId: "h1", label: "主机一", status: "online" }];
  harness.clientState.projects = [project];
  harness.clientState.workspaces = [workspace];
  harness.workspaceArchiveImpl = async (workspaceId) => ({
    requestId: "r-err",
    workspaceId,
    archivedAt: null,
    error: "Workspace not found: ws-gone",
  });

  const renderer = await renderStructure(h(HostTreeSidebarView, sidebarProps()));
  await openArchivePanel(renderer, "消失工作区");
  const confirm = renderer.root.findAllByProps({ accessibilityLabel: "归档" })[0]!;
  await act(async () => {
    confirm.props.onPress();
  });
  assert.ok(harness.toastCalls.some((t) => t.kind === "error" && t.message === "操作失败：Workspace not found: ws-gone"));
  assert.equal(textNodes(renderer, "主机阻止了本次归档：").length, 0);
  assert.equal(renderer.root.findAllByProps({ accessibilityLabel: "强制归档" }).length, 0);
  assert.equal(renderer.root.findAllByProps({ accessibilityLabel: "归档" }).length, 1);
  await unmountStructure(renderer);
});

test("ui-structure: a host without archive warnings archives on the first confirm (pre-0.22.0 behavior)", async () => {
  resetHarness();
  const project = makeProject("p1", "演示项目");
  const workspace = makeWorkspace(project, "空闲工作区", "done");
  harness.hosts = [{ serverId: "h1", label: "主机一", status: "online" }];
  harness.clientState.projects = [project];
  harness.clientState.workspaces = [workspace];
  // Default mock: immediate success without a warnings field (0.21.6-style response).

  const renderer = await renderStructure(h(HostTreeSidebarView, sidebarProps()));
  await openArchivePanel(renderer, "空闲工作区");
  const confirm = renderer.root.findAllByProps({ accessibilityLabel: "归档" })[0]!;
  await act(async () => {
    confirm.props.onPress();
  });
  const archiveCalls = harness.paseoCalls.filter((c) => c.method === "workspaces.ref.archive");
  assert.equal(archiveCalls.length, 1);
  assert.equal(archiveCalls[0]!.args[0], undefined);
  assert.ok(harness.toastCalls.some((t) => t.kind === "show" && t.message === "已归档工作区"));
  assert.equal(renderer.root.findAllByProps({ accessibilityLabel: "取消" }).length, 0);
  await unmountStructure(renderer);
});

test("ui-structure: REQ-07 official non-done rows only — running listed with spinner, closed/idle done rows omitted, totals and clickable hidden-idle toggle kept", async () => {
  resetHarness();
  const project = makeProject("p1", "演示项目");
  const workspace = makeWorkspace(project, "运行工作区", "running");
  const nowIso = new Date().toISOString();
  harness.hosts = [{ serverId: "h1", label: "主机一", status: "online" }];
  harness.clientState.projects = [project];
  harness.clientState.workspaces = [workspace];
  harness.clientState.agents = [
    makeAgent(workspace, "agent-run", { title: "运行会话", status: "running", lastActivityAt: nowIso }),
    makeAgent(workspace, "agent-closed", { title: "休眠会话", status: "closed", lastActivityAt: nowIso }),
    makeAgent(workspace, "agent-idle", { title: "   ", status: "idle", lastActivityAt: nowIso }),
    makeAgent(workspace, "agent-bg", { title: "后台会话", status: "running", background: true, lastActivityAt: nowIso }),
  ];
  const saves: Array<{ values: any; revision: string }> = [];
  harness.settingsOverride = {
    status: "ready",
    values: hostTreePreferencesSchema.parse({}),
    revision: "1",
    saving: false,
    saveError: null,
    error: null,
    save: async (values: any, revision: string) => {
      saves.push({ values, revision });
      return true;
    },
    reload: async () => {},
    reset: async () => true,
  };
  const openedWorkspaces: any[] = [];
  const openedAgents: any[] = [];
  const props = sidebarProps({
    navigation: {
      openWorkspace: (ref: any) => openedWorkspaces.push(ref),
      openAgent: (ref: any) => openedAgents.push(ref),
      openTerminal() {},
      openProject() {},
    },
  });
  const renderer = await renderStructure(h(HostTreeSidebarView, props));
  assertCleanStructure(renderer.toJSON());
  assert.equal(textNodes(renderer, "个会话 ·").length, 0, "R160: the old second-line summary text is gone");
  assert.equal(
    renderer.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === "打开工作区 运行工作区，运行中，1 个活跃，共 3 个会话，另有 2 个空闲未列出").length,
    1,
    "R160 addendum 2/4: visible official running counts as active, closed and idle are official done hidden from the default list but kept in total with the clickable idle toggle; hidden background helper excluded",
  );
  assert.ok(!textNodes(renderer, "后台会话").length, "background sessions are hidden by default");
  assert.equal(
    renderer.root.findAll((node) => typeof node.props.accessibilityLabel === "string" && node.props.accessibilityLabel.startsWith("打开会话 ")).length,
    0,
    "sessions are collapsed by default and render no rows",
  );
  const arrow = renderer.root.findAllByProps({ accessibilityLabel: "展开会话 运行工作区" })[0]!;
  await act(async () => {
    arrow.props.onPress({ nativeEvent: { pageX: 12, pageY: 12 } });
  });
  assert.equal(openedWorkspaces.length, 0, "clicking the arrow never opens the workspace");
  const sessionPressables = () =>
    renderer.root.findAll(
      (node) =>
        String(node.type) === "Pressable" &&
        typeof node.props.accessibilityLabel === "string" &&
        node.props.accessibilityLabel.startsWith("打开会话 "),
    );
  assert.equal(sessionPressables().length, 1, "expanding renders only the official non-done running row; closed/idle done rows are omitted");
  assert.equal(sessionPressables()[0]!.props.accessibilityLabel, "打开会话 运行会话，运行中，刚刚");
  assert.equal(textNodes(renderer, "休眠会话").length, 0, "closed done row is not rendered");
  assert.equal(textNodes(renderer, "未命名会话").length, 0, "idle blank-title row is omitted, not rendered as an idle placeholder");
  assert.ok(saves.length >= 1);
  assert.deepEqual(saves[0]!.values.expandedWorkspaceSessions, [workspace.ref.key]);
  assert.equal(saves[0]!.values.showBackgroundSessions, false);

  const runRow = sessionPressables()[0]!;
  assert.ok(runRow.findAllByType("ActivityIndicator" as any).length >= 1, "running session uses the live spinner");
  assert.equal(runRow.findAll((node: any) => String(node.type) === "Icon" && node.props.name === "Circle").length, 0, "no done row reuses the neutral idle circle here");
  await act(async () => {
    runRow.props.onPress({ nativeEvent: { pageX: 12, pageY: 12 } });
  });
  assert.equal(openedAgents.length, 1);
  assert.equal(openedAgents[0].id, "agent-run");

  const workspaceMain = renderer.root.findAll(
    (node) => String(node.type) === "Pressable" && typeof node.props.accessibilityLabel === "string" && node.props.accessibilityLabel.startsWith("打开工作区 运行工作区"),
  )[0]!;
  await act(async () => {
    workspaceMain.props.onPress({ nativeEvent: { pageX: 12, pageY: 12 } });
  });
  assert.equal(openedWorkspaces.length, 1, "clicking the workspace row still opens the workspace");
  assert.deepEqual(openedWorkspaces[0], workspace.ref);

  const collapse = renderer.root.findAllByProps({ accessibilityLabel: "折叠会话 运行工作区" })[0]!;
  await act(async () => {
    collapse.props.onPress({ nativeEvent: { pageX: 12, pageY: 12 } });
  });
  assert.equal(sessionPressables().length, 0, "collapsing removes the session rows from the tree");
  assert.deepEqual(saves[saves.length - 1]!.values.expandedWorkspaceSessions, []);
  await unmountStructure(renderer);
});

test("ui-structure: R73 compact micro-fold idle row aligns its glyph slot with the session status column, uses muted small type and toggles ▸/▾ with full accessible state", async () => {
  resetHarness();
  const project = makeProject("p1", "演示项目");
  const mixed = makeWorkspace(project, "混合工作区", "running");
  const allIdle = makeWorkspace(project, "全空闲工作区", "done");
  const nowIso = new Date().toISOString();
  harness.hosts = [{ serverId: "h1", label: "主机一", status: "online" }];
  harness.clientState.projects = [project];
  harness.clientState.workspaces = [mixed, allIdle];
  harness.clientState.agents = [
    makeAgent(mixed, "r73-run", { title: "运行中会话", status: "running", lastActivityAt: nowIso }),
    makeAgent(mixed, "r73-attn", { title: "有新结果会话", status: "idle", requiresAttention: true, attentionReason: "finished", lastActivityAt: nowIso }),
    makeAgent(mixed, "r73-idle-a", { title: "空闲一", status: "idle", lastActivityAt: nowIso }),
    makeAgent(mixed, "r73-idle-b", { title: "空闲二", status: "closed", lastActivityAt: nowIso }),
    makeAgent(mixed, "r73-idle-c", { title: "空闲三", status: "idle", lastActivityAt: nowIso }),
    makeAgent(allIdle, "r73-device-a", { title: "巡检空闲一", status: "idle", lastActivityAt: nowIso }),
    makeAgent(allIdle, "r73-device-b", { title: "巡检空闲二", status: "idle", lastActivityAt: nowIso }),
  ];
  readySettings({ expandedWorkspaceSessions: [mixed.ref.key, allIdle.ref.key] });
  const renderer = await renderStructure(h(HostTreeSidebarView, sidebarProps()));
  assertCleanStructure(renderer.toJSON());

  const fs = (size: number) => Math.round((size * 14) / 13);
  const glyphBox = Math.max(16, fs(16));
  const pressables = () => renderer.root.findAll((node) => String(node.type) === "Pressable" && typeof node.props.accessibilityLabel === "string");
  const toggleByLabel = (label: string) => pressables().filter((node) => node.props.accessibilityLabel === label);
  const sessionRows = () => pressables().filter((node) => node.props.accessibilityLabel.startsWith("打开会话 "));

  // Mixed workspace: default expansion lists only official non-done rows and ends with "3 个空闲".
  assert.deepEqual(sessionRows().map((node) => node.props.accessibilityLabel), [
    "打开会话 运行中会话，运行中，刚刚",
    "打开会话 有新结果会话，待查看，刚刚",
  ]);
  assert.equal(toggleByLabel("展开 3 个空闲会话").length, 1, "collapsed toggle carries full accessible action + count");
  assert.equal(toggleByLabel("查看全部 (3 个空闲)").length, 0, "retired 查看全部 wording is gone");
  assert.equal(textNodes(renderer, "查看全部").length, 0);
  const firstSession = sessionRows()[0]!;
  // SessionRow's first child is the composite SessionStatusIcon; locate its rendered host glyph box.
  const firstStatusSlot = firstSession.findAll(
    (node) =>
      String(node.type) === "View" &&
      typeof node.props.style === "object" &&
      node.props.style !== null &&
      node.props.style.width === glyphBox &&
      node.props.style.height === glyphBox,
  )[0] as ReactTestInstance;
  assert.ok(firstStatusSlot, "session status glyph box rendered");
  const firstToggle = toggleByLabel("展开 3 个空闲会话")[0]!;
  assert.deepEqual(firstToggle.props.accessibilityState, { expanded: false });
  assert.equal(firstToggle.props.accessibilityRole, "button");
  const toggleStyle = firstToggle.props.style;
  assert.equal(toggleStyle.flexDirection, "row");
  assert.equal(toggleStyle.alignItems, "center");
  assert.equal(toggleStyle.alignSelf, "stretch");
  assert.equal(toggleStyle.gap, firstSession.props.style.gap, "same row gap as a session row");
  assert.equal(toggleStyle.paddingLeft, firstSession.parent!.props.style.paddingLeft, "same left padding as the session row outer box");
  assert.equal(toggleStyle.paddingLeft, 38, "top-level paddingLeft = 10 outer + 28 arrow slot");
  assert.equal(toggleStyle.minHeight, 24, "desktop micro-fold row is tighter than the 28px normal row");
  assert.equal(toggleStyle.backgroundColor, "transparent", "resting row is not a heavy block");
  const glyphSlot = firstToggle.findByProps({ testID: "workspace-show-idle-glyph" });
  assert.equal(glyphSlot.props.style.width, glyphBox, "glyph slot uses rowGlyphBoxSize(fs)");
  assert.equal(glyphSlot.props.style.height, glyphBox);
  assert.equal(firstStatusSlot.props.style.width, glyphBox, "session status icon slot shares the same box width");
  assert.equal(firstStatusSlot.props.style.height, glyphBox);
  assert.equal(glyphSlot.props.style.alignItems, "center");
  assert.equal(glyphSlot.props.style.justifyContent, "center");
  const chevronRight = glyphSlot.findAll((node) => String(node.type) === "Icon");
  assert.equal(chevronRight.length, 1);
  assert.equal(chevronRight[0]!.props.name, "ChevronRight", "collapsed ▸ chevron");
  assert.equal(chevronRight[0]!.props.size, fs(10), "small chevron");
  assert.equal(chevronRight[0]!.props.color, lightTheme.colors.foregroundMuted, "chevron is secondary muted grey, never bright/green");
  assert.notEqual(chevronRight[0]!.props.color, lightTheme.colors.accent);
  assert.notEqual(chevronRight[0]!.props.color, lightTheme.colors.statusSuccess);
  const collapsedText = textNodes(renderer, "3 个空闲")[0]!;
  assert.equal(collapsedText.children.join(""), "3 个空闲", "visible label is the compact count only");
  assert.equal(collapsedText.props.style.color, lightTheme.colors.foregroundMuted, "label is muted grey");
  assert.equal(collapsedText.props.style.fontWeight, "400");
  assert.equal(collapsedText.props.style.fontSize, fs(10), "smaller than the 13px session title at default scale");
  assert.ok(collapsedText.props.style.fontSize < textNodes(renderer, "运行中会话").find((node) => node.props.style.fontWeight === "400")!.props.style.fontSize);
  assert.equal(collapsedText.props.style.lineHeight, fs(14));

  // Expand idle: ▾ + 收起空闲, same slot geometry, rows appear beneath.
  await act(async () => {
    firstToggle.props.onPress({ nativeEvent: { pageX: 30, pageY: 80 } });
  });
  assert.equal(toggleByLabel("收起 3 个空闲会话").length, 1, "expanded accessible name reports collapse + count");
  assert.equal(toggleByLabel("展开 3 个空闲会话").length, 0);
  assert.equal(toggleByLabel("收起空闲").length, 0, "visible short copy is not the only accessible name");
  const expanded = toggleByLabel("收起 3 个空闲会话")[0]!;
  assert.deepEqual(expanded.props.accessibilityState, { expanded: true });
  const expandedSlot = expanded.findByProps({ testID: "workspace-show-idle-glyph" });
  const chevronDown = expandedSlot.findAll((node) => String(node.type) === "Icon");
  assert.equal(chevronDown[0]!.props.name, "ChevronDown", "expanded ▾ chevron");
  assert.equal(chevronDown[0]!.props.color, lightTheme.colors.foregroundMuted);
  const expandedText = textNodes(renderer, "收起空闲")[0]!;
  assert.equal(expandedText.children.join(""), "收起空闲");
  assert.equal(expandedText.props.style.color, lightTheme.colors.foregroundMuted);
  assert.equal(sessionRows().length, 5, "idle rows are ordinary SessionRows beneath the micro-fold row");
  assert.deepEqual(sessionRows().map((node) => node.props.accessibilityLabel.split("，")[0]), [
    "打开会话 运行中会话", "打开会话 有新结果会话", "打开会话 空闲一", "打开会话 空闲二", "打开会话 空闲三",
  ]);

  // All-idle workspace uses the identical compact micro-fold row in both states.
  assert.equal(toggleByLabel("展开 2 个空闲会话").length, 1);
  const allIdleToggle = toggleByLabel("展开 2 个空闲会话")[0]!;
  const allIdleSlot = allIdleToggle.findByProps({ testID: "workspace-show-idle-glyph" });
  assert.equal(allIdleSlot.props.style.width, glyphBox);
  assert.equal(allIdleSlot.props.style.height, glyphBox);
  assert.equal(allIdleToggle.props.style.paddingLeft, toggleStyle.paddingLeft);
  assert.equal(allIdleToggle.props.style.minHeight, toggleStyle.minHeight);
  assert.equal(allIdleSlot.findAll((node) => String(node.type) === "Icon")[0]!.props.name, "ChevronRight");
  assert.equal(textNodes(renderer, "2 个空闲")[0]!.children.join(""), "2 个空闲");
  await act(async () => {
    allIdleToggle.props.onPress({ nativeEvent: { pageX: 30, pageY: 80 } });
  });
  assert.equal(toggleByLabel("收起 2 个空闲会话").length, 1);
  assert.equal(toggleByLabel("收起 2 个空闲会话")[0]!.findByProps({ testID: "workspace-show-idle-glyph" }).findAll((node) => String(node.type) === "Icon")[0]!.props.name, "ChevronDown");

  await unmountStructure(renderer);
});

test("ui-structure: R50 pending choices on top-level running and done sessions promote session glyphs, workspace indicators, counts and project/host headers to orange needs_input", async () => {
  resetHarness();
  const project = makeProject("p1", "确认项目");
  const running = makeWorkspace(project, "运行待确认", "running");
  const done = makeWorkspace(project, "空闲待确认", "done");
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  // Both workspaces are promoted to needs_input, so running-first ties on the
  // effective indicator and falls through to recent activity: running is newer.
  (running as any).lastPromptAt = nowIso;
  (done as any).lastPromptAt = new Date(nowMs - 2000).toISOString();
  const choicesKey = "session-workbench-choices";
  // R140 R1: the choices document is owner-scoped, so each top-level session
  // carries a strict valid doc whose agentId equals its own id.
  const pendingDocFor = (agentId: string) => ({
    version: 1,
    agentId,
    nextSeq: 2,
    archivedAt: null,
    updatedAt: nowMs,
    cards: {
      "card-1": {
        cardId: "card-1",
        inputKey: "确认",
        title: "确认下一步",
        mode: "multi",
        allowNote: false,
        groups: [],
        items: [{ id: "yes", label: "继续" }],
        actions: [{ id: "submit", label: "提交", submitsSelections: true }],
        createdAt: nowMs,
        expiresAt: nowMs + 120_000,
        submission: null,
        resolved: null,
      },
    },
  });
  harness.hosts = [{ serverId: "h1", label: "主机一", status: "online" }];
  harness.clientState.projects = [project];
  harness.clientState.workspaces = [running, done];
  harness.clientState.agents = [
    makeAgent(running, "ui-run-pending", { title: "运行中待确认", status: "running", lastActivityAt: nowIso, metadata: { [choicesKey]: pendingDocFor("ui-run-pending") } }),
    makeAgent(done, "ui-done-pending", { title: "完成后待确认", status: "idle", lastActivityAt: new Date(nowMs - 1000).toISOString(), metadata: { [choicesKey]: pendingDocFor("ui-done-pending") } }),
  ];
  // Public getPaseoClient(serverId).agents.list double: one subscribed complete snapshot per online host.
  const completeSnapshots = harness.clientState.agents.map((agent: any) => ({
    id: agent.id,
    status: agent.status,
    updatedAt: agent.updatedAt,
    waitingOn: agent.waitingOn ?? null,
    backgroundWork: { count: 0 },
    pendingPermissions: [],
    requiresAttention: agent.requiresAttention === true,
    attentionReason: agent.attentionReason ?? null,
    archivedAt: null,
    background: false,
    title: agent.title,
    metadata: agent.metadata,
  }));
  harness.paseoClients.h1 = {
    projects: { list: async () => ({ projects: [project.ref] }) },
    agents: {
      list: async (options: any = {}) => {
        const entries = completeSnapshots.map((agent: any) => ({ agent, project: null }));
        const pageInfo = { hasMore: false, nextCursor: null, prevCursor: null, totalCount: entries.length };
        if (!options.subscribe) return { requestId: "ui-struct", entries, pageInfo };
        const subscription = {
          subscriptionId: "ui-struct-sub",
          subscribe(observer: any) {
            observer.snapshot({ requestId: "ui-struct", subscriptionId: "ui-struct-sub", entries, pageInfo });
            return () => {};
          },
          release: async () => {},
        };
        return { requestId: "ui-struct", subscriptionId: "ui-struct-sub", entries, pageInfo, subscription };
      },
    },
  };
  readySettings({ viewMode: "host", expandedWorkspaceSessions: [running.ref.key, done.ref.key] });
  const renderer = await renderStructure(h(HostTreeSidebarView, sidebarProps()));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assertCleanStructure(renderer.toJSON());
  const warning = lightTheme.colors.statusWarning;
  const pressables = () => renderer.root.findAll((node) => String(node.type) === "Pressable" && typeof node.props.accessibilityLabel === "string");

  // Both top-level sessions (native running and native done) are listed as unified 待确认 (needs_confirm).
  const sessionRows = pressables().filter((node) => node.props.accessibilityLabel.startsWith("打开会话 "));
  assert.deepEqual(sessionRows.map((node) => node.props.accessibilityLabel), [
    "打开会话 运行中待确认，待确认，刚刚",
    "打开会话 完成后待确认，待确认，刚刚",
  ]);
  for (const row of sessionRows) {
    const alerts = row.findAll((node) => String(node.type) === "Icon" && node.props.name === "AlertCircle");
    assert.equal(alerts.length, 1, `${row.props.accessibilityLabel}: warning glyph replaces native spinner/idle circle`);
    assert.equal(alerts[0]!.props.color, warning, "needs_input orange");
    assert.equal(row.findAllByType("ActivityIndicator" as any).length, 0, "promoted native running row is no longer a blue spinner");
    assert.equal(row.findAll((node) => String(node.type) === "Icon" && node.props.name === "Circle").length, 0, "promoted native done row is no longer the idle circle");
  }

  // Folded/expanded workspace rows: effective indicator and count both orange; done workspace now active 1/1.
  for (const [title, glyphName] of [["运行待确认", "ActivityIndicator"], ["空闲待确认", "Circle"]]) {
    const buttons = pressables().filter((node) => node.props.accessibilityLabel.startsWith(`打开工作区 ${title}，`));
    assert.equal(buttons.length, 1);
    const button = buttons[0]!;
    assert.ok(button.props.accessibilityLabel.includes("，待确认，1 个活跃，共 1 个会话"), `workspace aria reflects unified needs_confirm: ${button.props.accessibilityLabel}`);
    const alerts = button.findAll((node) => String(node.type) === "Icon" && node.props.name === "AlertCircle");
    assert.equal(alerts.length, 1, `${title}: workspace glyph upgrades to warning even though host indicator is ${title === "运行待确认" ? "running" : "done"}`);
    assert.equal(alerts[0]!.props.color, warning);
    assert.equal(button.findAll((node) => String(node.type) === "Icon" && node.props.name === glyphName).length, 0);
    assert.equal(button.findAllByType("ActivityIndicator" as any).length, 0);
    const outer = button.parent!;
    const badge = outer.findByProps({ testID: "workspace-session-count" });
    const texts = badge.findAllByType("Text" as any);
    assert.deepEqual(texts.map((node: any) => node.children.join("")), ["1", "/1"]);
    assert.equal(texts[0]!.props.style.color, warning, `${title}: active numerator uses orange`);
  }

  // Project and host headers: warning glyph and orange summed numerator (2 active of 2).
  const projectButton = pressables().find((node) => node.props.accessibilityLabel.startsWith("切换项目 确认项目，"))!;
  const projectAlert = projectButton.findAll((node) => String(node.type) === "Icon" && node.props.name === "AlertCircle");
  assert.ok(projectAlert.length >= 1 && projectAlert.every((node) => node.props.color === warning), "project header glyph is orange needs_input");
  const projectCount = projectButton.parent!.findByProps({ testID: "project-count" });
  const projectTexts = projectCount.findAllByType("Text" as any);
  assert.deepEqual(projectTexts.map((node: any) => node.children.join("")), ["2", "/2"]);
  assert.equal(projectTexts[0]!.props.style.color, warning, "project count numerator orange");
  const hostButton = pressables().find((node) => node.props.accessibilityLabel.startsWith("主机 主机一，"))!;
  const hostCount = hostButton.findByProps({ testID: "host-count" });
  const hostTexts = hostCount.findAllByType("Text" as any);
  assert.deepEqual(hostTexts.map((node: any) => node.children.join("")), ["2", "/2"]);
  assert.equal(hostTexts[0]!.props.style.color, warning, "host count numerator orange");
  assert.ok(hostButton.props.accessibilityLabel.includes("2 个活跃，共 2 个会话"));

  await unmountStructure(renderer);
});
