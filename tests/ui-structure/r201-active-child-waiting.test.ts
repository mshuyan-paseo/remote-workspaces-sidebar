/**
 * R201 real sidebar view rendering: an idle parent with a local
 * dsh-orchestrator worker (role=worker + paseo.parent-agent-id, parentAgent=null,
 * parentAgentId=null, waitingOn=0) must render the unified waiting Clock and
 * active 1/1 counts on the parent session row and on every workspace copy
 * (pinned section, host/project list, status list) plus project/host/pinned
 * header aggregates. Worker rows remain hidden by R72.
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
import { hostTreePreferencesSchema } from "../../shared/preferences.ts";
import { indicatorColor } from "../../client/tree-model.ts";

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
const WAITING_COLOR = indicatorColor("waiting", lightTheme.colors as any);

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

function makeWorkspace(project: any, id: string, indicator: string, extra: Record<string, unknown> = {}) {
  return {
    ref: { kind: "workspace", key: `["${project.hostId}","${id}"]`, hostId: project.hostId, id },
    hostId: project.hostId,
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
    ...extra,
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
    provider: "dsh",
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

function pressables(renderer: ReactTestRenderer): ReactTestInstance[] {
  return renderer.root.findAll(
    (node) => String(node.type) === "Pressable" && typeof node.props.accessibilityLabel === "string",
  );
}

function clocksIn(node: ReactTestInstance) {
  return node.findAll((child) => String(child.type) === "Icon" && child.props.name === "Clock");
}

function badgeOf(button: ReactTestInstance, testID: string, fromParent: boolean) {
  const host = fromParent ? button.parent! : button;
  return host.findByProps({ testID });
}

function badgeParts(badge: ReactTestInstance) {
  const texts = badge.findAllByType("Text" as any);
  return {
    text: texts.map((node: any) => (node.children ?? []).join("")).join(""),
    parts: texts.map((node: any) => (node.children ?? []).join("")),
    colors: texts.map((node: any) => node.props.style?.color),
  };
}

function assertWaitingSessionRow(rows: ReactTestInstance[], title: string) {
  assert.ok(rows.length >= 1, `${title}: parent session row is rendered`);
  for (const row of rows) {
    assert.ok(
      String(row.props.accessibilityLabel).startsWith(`打开会话 ${title}，等待中，`),
      `parent session row uses the unified waiting label: ${row.props.accessibilityLabel}`,
    );
    const clocks = clocksIn(row);
    assert.equal(clocks.length, 1, `${title}: exactly one static Clock glyph`);
    assert.equal(clocks[0]!.props.color, WAITING_COLOR, `${title}: Clock uses the unified waiting accent`);
    assert.equal(
      row.findAll((node) => String(node.type) === "Icon" && (node.props.name === "Check" || node.props.name === "Circle")).length,
      0,
      `${title}: never a gray done check or idle circle`,
    );
    assert.equal(row.findAllByType("ActivityIndicator" as any).length, 0, `${title}: waiting is not a running spinner`);
  }
}

function assertWaitingWorkspaceRows(
  rows: ReactTestInstance[],
  title: string,
  expectedCount: number,
  active: string,
  total: string,
) {
  assert.equal(rows.length, expectedCount, `${title}: pinned/project/status copies rendered`);
  for (const row of rows) {
    assert.equal(
      row.props.accessibilityLabel,
      `打开工作区 ${title}，等待中，${active} 个活跃，共 ${total} 个会话`,
    );
    const clocks = clocksIn(row);
    assert.equal(clocks.length, 1, `${title}: workspace glyph is one Clock`);
    assert.equal(clocks[0]!.props.color, WAITING_COLOR, `${title}: workspace Clock uses waiting accent`);
    assert.equal(
      row.findAll((node) => String(node.type) === "Icon" && node.props.name === "Check").length,
      0,
      `${title}: no gray done check`,
    );
    const badge = badgeParts(badgeOf(row, "workspace-session-count", true));
    assert.deepEqual(badge.parts, [active, `/${total}`], `${title}: workspace count shows ${active}/${total}`);
    assert.equal(badge.colors[0], WAITING_COLOR, `${title}: active numerator uses waiting accent`);
    assert.equal(badge.colors[1], lightTheme.colors.foregroundMuted, `${title}: denominator stays muted`);
  }
}

function assertHeader(
  button: ReactTestInstance,
  prefix: string,
  testID: string,
  active: string,
  total: string,
  expectClock: boolean,
) {
  assert.ok(
    String(button.props.accessibilityLabel).startsWith(prefix),
    `header ${prefix} exists: ${button.props.accessibilityLabel}`,
  );
  assert.ok(
    String(button.props.accessibilityLabel).includes(`，${active} 个活跃，共 ${total} 个会话`),
    `header ${prefix} announces the promoted active aggregate: ${button.props.accessibilityLabel}`,
  );
  const clocks = clocksIn(button);
  if (expectClock) {
    assert.equal(clocks.length, 1, `header ${prefix} renders a Clock glyph`);
    assert.equal(clocks[0]!.props.color, WAITING_COLOR);
  } else {
    assert.equal(clocks.length, 0, `header ${prefix} is a plain aggregate header without a status glyph`);
  }
  const badge = badgeParts(badgeOf(button, testID, false));
  assert.deepEqual(badge.parts, [active, `/${total}`], `header ${prefix} count ${active}/${total}`);
  assert.equal(badge.colors[0], WAITING_COLOR, `header ${prefix} numerator uses waiting accent`);
}

test("R201 ui-structure: local dsh-orchestrator worker makes idle parents render waiting Clock and active 1/1 counts across pinned, host/project and status views", async () => {
  resetHarness();
  const nowIso = new Date().toISOString();
  const project = makeProject("p1", "核心项目");
  const pinnedParentWorkspace = makeWorkspace(project, "w-pinned-parent", "done", {
    title: "LoserPlayer 热门榜单工作区",
    pinnedAt: nowIso,
    lastPromptAt: nowIso,
  });
  const statusParentWorkspace = makeWorkspace(project, "w-status-parent", "attention", {
    title: "状态列表父工作区",
    lastActivityAt: nowIso,
  });
  harness.hosts = [{ serverId: "h1", label: "主机一", status: "online" }];
  harness.clientState.projects = [project];
  harness.clientState.workspaces = [pinnedParentWorkspace, statusParentWorkspace];
  harness.clientState.agents = [
    makeAgent(pinnedParentWorkspace, "a-pinned-parent", {
      title: "LoserPlayer TV 热门榜单定制改造",
      status: "idle",
      waitingOn: 0,
      backgroundWork: { count: 0 },
      requiresAttention: false,
      attentionReason: null,
      lastActivityAt: nowIso,
    }),
    makeAgent(pinnedParentWorkspace, "a-pinned-worker", {
      title: "worker 榜单执行子会话",
      status: "running",
      parentAgent: null,
      parentAgentId: null,
      labels: {
        "dsh-orchestrator.role": "worker",
        "paseo.parent-agent-id": "a-pinned-parent",
      },
      lastActivityAt: nowIso,
    }),
    makeAgent(statusParentWorkspace, "a-status-parent", {
      title: "列表里的空闲父会话",
      status: "idle",
      waitingOn: 0,
      backgroundWork: { count: 0 },
      requiresAttention: true,
      attentionReason: "finished",
      lastActivityAt: nowIso,
    }),
    makeAgent(statusParentWorkspace, "a-status-worker", {
      title: "worker 状态执行子会话",
      status: "running",
      parentAgent: null,
      parentAgentId: null,
      labels: {
        "dsh-orchestrator.role": "worker",
        "paseo.parent-agent-id": "a-status-parent",
      },
      lastActivityAt: nowIso,
    }),
  ];

  // ---- Host/project view (pinned section + project/host copies) ----
  readySettings({
    viewMode: "host",
    expandedWorkspaceSessions: [pinnedParentWorkspace.ref.key, statusParentWorkspace.ref.key],
    showBackgroundSessions: false,
    showSearchBar: false,
    runningFirst: true,
  });
  let renderer = await renderStructure(h(HostTreeSidebarView, sidebarProps()));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assertCleanStructure(renderer.toJSON());
  try {
    const all = pressables(renderer);
    const sessionRows = (title: string) =>
      all.filter((node) => String(node.props.accessibilityLabel).startsWith(`打开会话 ${title}，`));
    // Pinned workspace renders in both the pinned section and the project tree; the non-pinned parent once.
    assertWaitingSessionRow(sessionRows("LoserPlayer TV 热门榜单定制改造"), "LoserPlayer TV 热门榜单定制改造");
    assert.equal(sessionRows("LoserPlayer TV 热门榜单定制改造").length, 2, "pinned parent session appears in both pinned and project copies");
    assertWaitingSessionRow(sessionRows("列表里的空闲父会话"), "列表里的空闲父会话");
    assert.equal(sessionRows("列表里的空闲父会话").length, 1);

    // R72: the running workers are never rendered as rows or text.
    for (const hiddenTitle of ["worker 榜单执行子会话", "worker 状态执行子会话"]) {
      assert.equal(sessionRows(hiddenTitle).length, 0, `${hiddenTitle}: worker row is not rendered`);
      assert.equal(textNodes(renderer, hiddenTitle).length, 0, `${hiddenTitle}: worker text never appears`);
    }

    const workspaceRows = (title: string) =>
      all.filter((node) => String(node.props.accessibilityLabel).startsWith(`打开工作区 ${title}，`));
    assertWaitingWorkspaceRows(workspaceRows("LoserPlayer 热门榜单工作区"), "LoserPlayer 热门榜单工作区", 2, "1", "1");
    assertWaitingWorkspaceRows(workspaceRows("状态列表父工作区"), "状态列表父工作区", 1, "1", "1");

    // Header aggregates consume the same promoted summaries.
    const pinnedHeader = all.find((node) => String(node.props.accessibilityLabel).startsWith("切换置顶分组"))!;
    assertHeader(pinnedHeader, "切换置顶分组", "pinned-count", "1", "1", false);
    const projectHeader = all.find((node) => String(node.props.accessibilityLabel).startsWith("切换项目 核心项目，"))!;
    assertHeader(projectHeader, "切换项目 核心项目，", "project-count", "2", "2", true);
    const hostHeader = all.find((node) => String(node.props.accessibilityLabel).startsWith("主机 主机一，"))!;
    assertHeader(hostHeader, "主机 主机一，", "host-count", "2", "2", false);
    for (const stale of ["已完成，1 个活跃", "待查看，1 个活跃", "运行中，1 个活跃"]) {
      assert.equal(
        all.some((node) => String(node.props.accessibilityLabel).includes(stale)),
        false,
        `no parent workspace/header keeps old gray/green/running aggregate (${stale})`,
      );
    }
  } finally {
    await unmountStructure(renderer);
  }

  // ---- Status view: pinned row + non-pinned waiting status group ----
  readySettings({
    viewMode: "status",
    expandedWorkspaceSessions: [pinnedParentWorkspace.ref.key, statusParentWorkspace.ref.key],
    showBackgroundSessions: false,
    showSearchBar: false,
    runningFirst: true,
  });
  renderer = await renderStructure(h(HostTreeSidebarView, sidebarProps()));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assertCleanStructure(renderer.toJSON());
  try {
    const all = pressables(renderer);
    const sessionRows = (title: string) =>
      all.filter((node) => String(node.props.accessibilityLabel).startsWith(`打开会话 ${title}，`));
    assertWaitingSessionRow(sessionRows("LoserPlayer TV 热门榜单定制改造"), "LoserPlayer TV 热门榜单定制改造");
    assertWaitingSessionRow(sessionRows("列表里的空闲父会话"), "列表里的空闲父会话");
    for (const hiddenTitle of ["worker 榜单执行子会话", "worker 状态执行子会话"]) {
      assert.equal(sessionRows(hiddenTitle).length, 0, `status view: ${hiddenTitle} stays hidden`);
    }
    const workspaceRows = (title: string) =>
      all.filter((node) => String(node.props.accessibilityLabel).startsWith(`打开工作区 ${title}，`));
    assertWaitingWorkspaceRows(workspaceRows("LoserPlayer 热门榜单工作区"), "LoserPlayer 热门榜单工作区", 1, "1", "1");
    assertWaitingWorkspaceRows(workspaceRows("状态列表父工作区"), "状态列表父工作区", 1, "1", "1");
    const pinnedHeader = all.find((node) => String(node.props.accessibilityLabel).startsWith("切换置顶分组"))!;
    assertHeader(pinnedHeader, "切换置顶分组", "pinned-count", "1", "1", false);
    const statusHeader = all.find((node) => String(node.props.accessibilityLabel).startsWith("切换状态 等待中"))!;
    assert.ok(statusHeader, "status view renders the unified waiting group header");
    assertHeader(statusHeader, "切换状态 等待中", "status-count", "1", "1", true);
    assert.equal(
      all.filter((node) => String(node.props.accessibilityLabel).startsWith("切换状态 已完成")).length,
      0,
      "neither parent workspace remains in the done group",
    );
    assert.equal(
      all.filter((node) => String(node.props.accessibilityLabel).startsWith("切换状态 待查看")).length,
      0,
      "the official-attention parent is waiting, not green needs_review, while its worker runs",
    );
  } finally {
    await unmountStructure(renderer);
  }
});
