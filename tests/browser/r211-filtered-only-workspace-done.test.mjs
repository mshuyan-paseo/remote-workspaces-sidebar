/**
 * R211 real Microsoft Edge proof through the real plugin `contribute()` and the
 * real browser host double (real React DOM/CSS).
 *
 * Covers:
 *  - status view: workspaces whose only rows are child sessions or hidden
 *    background sessions are gray done, not phantom running/review groups with 0;
 *  - host view: gray done glyphs, unpolluted project header, running-first order;
 *  - dynamic settings toggle "显示后台会话": background-only workspace flips
 *    running 1/1 on, back to done off;
 *  - R201 coordination: idle parent workspace stays waiting 1/1 while the running
 *    child's own workspace is done, never "运行中 0";
 *  - compatibility baseline: a pure-native waiting workspace with no agent rows
 *    keeps its native waiting fallback;
 *  - search by workspace title and hidden child title.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchHeadlessBrowser } from './launch-edge.mjs';

const evidenceDir = process.env.CA_EVIDENCE_DIR?.trim() || join(tmpdir(), 'r211-filtered-only-workspace-done-evidence');
const bundle = await build({
  entryPoints: ['tests/browser/fixture.jsx'],
  bundle: true,
  write: false,
  format: 'iife',
  jsx: 'automatic',
  sourcemap: 'inline',
  logLevel: 'silent',
  plugins: [{
    name: 'browser-host',
    setup(builder) {
      builder.onResolve({ filter: /^(browser-test-host|react-native|@getpaseo\/plugin(?:\/client(?:\/ui)?)?)$/ }, () => ({ path: 'host', namespace: 'browser-test' }));
      builder.onLoad({ filter: /.*/, namespace: 'browser-test' }, async () => ({
        contents: await readFile('tests/browser/host.jsx', 'utf8'),
        loader: 'jsx',
        resolveDir: process.cwd(),
      }));
    },
  }],
});
const html = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;font-family:system-ui,"Segoe UI","Microsoft YaHei",sans-serif}</style><div id="root"></div><div id="settings-root"></div><script>${bundle.outputFiles[0].text.replaceAll('</script', '<\\/script')}</script>`;

// Host fixture light theme colors: foregroundMuted #71717a, running light #2563EB,
// waiting light #0E7490, statusSuccess #22c55e.
const MUTED_RGB = 'rgb(113, 113, 122)';
const RUNNING_RGB = 'rgb(37, 99, 235)';
const WAITING_RGB = 'rgb(14, 116, 144)';
const SUCCESS_RGB = 'rgb(34, 197, 94)';

const PREFS = Object.freeze({
  viewMode: 'host', sort: 'recent', direction: 'desc', runningFirst: true,
  showBackgroundWorkspaces: false, collapsedHosts: [], collapsedProjects: [], collapsedGroups: [],
  showBackgroundSessions: false, showSearchBar: false, expandedWorkspaceSessions: [], textSize: 'auto',
});

const WORKER_ROLE_LABEL = 'dsh-orchestrator.role';
const PARENT_AGENT_LABEL = 'paseo.parent-agent-id';

const refKey = (hostId, id) => JSON.stringify([hostId, id]);

function makeProject(hostId, id, displayName) {
  return {
    ref: { kind: 'project', key: refKey(hostId, id), hostId, id },
    hostId, displayName, rootPath: `/work/${id}`, kind: 'git', iconRevision: null,
  };
}

function makeWorkspace(hostId, project, id, title, indicator, lastPromptAt, createdAt, pinnedAt = null) {
  return {
    ref: { kind: 'workspace', key: refKey(hostId, id), hostId, id },
    hostId, project: project.ref, pinnedAt, labels: [], background: false, branch: null,
    createdAt, lastPromptAt, parentAgent: null, parentWorkspace: null,
    indicator, indicatorLabel: null, id, projectId: project.ref.id, projectDisplayName: project.displayName,
    projectRootPath: project.rootPath, directory: project.rootPath, projectKind: 'git', kind: 'worktree',
    name: id, title, status: indicator, statusEnteredAt: lastPromptAt, archivingAt: null, diffStat: null, metadata: {},
  };
}

function makeAgent(hostId, workspace, id, createdAt, extra) {
  return {
    ref: { kind: 'agent', key: refKey(hostId, id), hostId, id },
    hostId, workspace: workspace.ref, parentAgent: null, id, workspaceId: workspace.id, provider: 'dsh',
    status: 'idle', waitingOn: 0, pendingPermissions: [], backgroundWork: { count: 0 },
    background: false, createdAt, updatedAt: createdAt, lastActivityAt: createdAt, title: id,
    cwd: workspace.projectRootPath, model: null, currentModeId: null, thinkingOptionId: null,
    requiresAttention: false, attentionReason: null, parentAgentId: null, labels: {}, metadata: {},
    ...extra,
  };
}

/**
 * Main R211 fixture: three workspaces under 杂项 whose only input rows are filtered.
 *  - A 公司杂项-仅运行子会话: native running, only a running dsh worker child;
 *  - B 家杂项-仅待查看子会话: native attention, only a finished unread child;
 *  - C 公司-笔记本 杂项: native running, only a hidden running background helper;
 * Optional D 真正运行工作区: genuine top-level running main in another project.
 * Optional pinned filtered-only workspace E 置顶杂项-仅待查看子会话 for the
 * pinned-section / project-copy / status-pinned Edge coverage.
 */
function createFixture(baseMs, { withActive = true, withPinnedFiltered = false } = {}) {
  const iso = (offsetMs = 0) => new Date(baseMs + offsetMs).toISOString();
  const hostId = 'h1';
  const host = { serverId: hostId, label: '家-pc', status: 'online' };
  const pMisc = makeProject(hostId, 'p-misc', '杂项');
  const pActive = makeProject(hostId, 'p-active', '核心项目');
  const created = iso(-7_200_000);
  const wsA = makeWorkspace(hostId, pMisc, 'w-company-child', '公司杂项-仅运行子会话', 'running', iso(0), created);
  const wsB = makeWorkspace(hostId, pMisc, 'w-home-child', '家杂项-仅待查看子会话', 'attention', iso(-60_000), created);
  const wsC = makeWorkspace(hostId, pMisc, 'w-laptop-bg', '公司-笔记本 杂项', 'running', iso(-120_000), created);
  const wsD = makeWorkspace(hostId, pActive, 'w-real-running', '真正运行工作区', 'running', iso(-180_000), created);
  const wsPinned = withPinnedFiltered
    ? makeWorkspace(hostId, pMisc, 'w-pinned-filtered', '置顶杂项-仅待查看子会话', 'attention', iso(-30_000), created, iso(-30_000))
    : null;
  const agents = [
    makeAgent(hostId, wsA, 'a-child-run', iso(0), {
      title: '运行中的子会话',
      status: 'running',
      parentAgent: null,
      parentAgentId: null,
      labels: { [WORKER_ROLE_LABEL]: 'worker', [PARENT_AGENT_LABEL]: 'parent-company-elsewhere' },
      updatedAt: iso(0),
      lastActivityAt: iso(0),
    }),
    makeAgent(hostId, wsB, 'a-child-review', iso(-60_000), {
      title: '已完成待查看的子会话',
      status: 'idle',
      requiresAttention: true,
      attentionReason: 'finished',
      parentAgent: null,
      parentAgentId: 'parent-home-elsewhere',
      labels: {},
      updatedAt: iso(-60_000),
      lastActivityAt: iso(-60_000),
    }),
    makeAgent(hostId, wsC, 'a-bg-hidden', iso(-120_000), {
      title: '隐藏后台会话',
      status: 'running',
      background: true,
      parentAgent: null,
      parentAgentId: null,
      labels: {},
      updatedAt: iso(-120_000),
      lastActivityAt: iso(-120_000),
    }),
  ];
  const workspaces = [wsA, wsB, wsC];
  if (wsPinned) {
    workspaces.push(wsPinned);
    agents.push(makeAgent(hostId, wsPinned, 'a-pinned-child-review', iso(-30_000), {
      title: '置顶已完成待查看子会话',
      status: 'idle',
      requiresAttention: true,
      attentionReason: 'finished',
      parentAgent: null,
      parentAgentId: 'parent-pinned-elsewhere',
      labels: {},
      updatedAt: iso(-30_000),
      lastActivityAt: iso(-30_000),
    }));
  }
  const projects = [pMisc];
  if (withActive) {
    projects.push(pActive);
    workspaces.push(wsD);
    agents.push(makeAgent(hostId, wsD, 'a-real-main', iso(-180_000), {
      title: '真正运行中的主会话',
      status: 'running',
      parentAgent: null,
      parentAgentId: null,
      labels: {},
      updatedAt: iso(-180_000),
      lastActivityAt: iso(-180_000),
    }));
  }
  return {
    hosts: [host],
    projects,
    workspaces,
    agents,
    workspaceKeys: workspaces.map((ws) => ws.ref.key),
    byId: { wa: wsA, wb: wsB, wc: wsC, wd: wsD, wp: wsPinned },
    titles: { wa: wsA.title, wb: wsB.title, wc: wsC.title, wd: wsD.title, wp: wsPinned?.title },
  };
}

/** R201 coordination fixture: idle parent in P, running dsh worker child in A. */
function createSynergyFixture(baseMs) {
  const iso = (offsetMs = 0) => new Date(baseMs + offsetMs).toISOString();
  const hostId = 'h1';
  const host = { serverId: hostId, label: '家-pc', status: 'online' };
  const project = makeProject(hostId, 'p-r201', '编排项目');
  const created = iso(-7_200_000);
  const wsParent = makeWorkspace(hostId, project, 'w-parent', '父会话空闲工作区', 'done', iso(-60_000), created);
  const wsChild = makeWorkspace(hostId, project, 'w-child-area', '子会话运行工作区', 'running', iso(0), created);
  const agents = [
    makeAgent(hostId, wsParent, 'a-parent', created, {
      title: '空闲父会话',
      status: 'idle',
      waitingOn: 0,
      backgroundWork: { count: 0, runningCount: 0, heartbeatCount: 0 },
      updatedAt: iso(-60_000),
      lastActivityAt: iso(-60_000),
    }),
    makeAgent(hostId, wsChild, 'a-worker', created, {
      title: '运行中 worker 子会话',
      status: 'running',
      waitingOn: 0,
      backgroundWork: { count: 0, runningCount: 0, heartbeatCount: 0 },
      parentAgent: null,
      parentAgentId: null,
      labels: { [WORKER_ROLE_LABEL]: 'worker', [PARENT_AGENT_LABEL]: 'a-parent' },
      updatedAt: iso(0),
      lastActivityAt: iso(0),
    }),
  ];
  return {
    hosts: [host],
    projects: [project],
    workspaces: [wsParent, wsChild],
    agents,
    workspaceKeys: [wsParent.ref.key, wsChild.ref.key],
    wsParent,
    wsChild,
  };
}

/** Compatibility baseline: pure native waiting workspace with zero agents. */
function createNativeFixture(baseMs) {
  const iso = (offsetMs = 0) => new Date(baseMs + offsetMs).toISOString();
  const hostId = 'h1';
  const host = { serverId: hostId, label: '家-pc', status: 'online' };
  const project = makeProject(hostId, 'p-native', '原生项目');
  const ws = makeWorkspace(hostId, project, 'w-native', '原生等待工作区', 'waiting', iso(-60_000), iso(-7_200_000));
  return {
    hosts: [host],
    projects: [project],
    workspaces: [ws],
    agents: [],
    workspaceKeys: [ws.ref.key],
  };
}

let browser;
let server;
let url;
before(async () => {
  server = createServer((req, res) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(html); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${server.address().port}`;
  browser = await launchHeadlessBrowser();
  await mkdir(evidenceDir, { recursive: true });
});
after(async () => {
  await browser?.close();
  await new Promise((resolve) => server?.close(resolve));
});

async function openPage(viewport, hasTouch = false) {
  const page = await browser.newPage({ viewport, hasTouch });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.setDefaultTimeout(10000);
  await page.goto(url);
  await page.waitForFunction(() => Boolean(window.fixture));
  return { page, errors };
}

async function seedAndMount(page, data, prefs = {}) {
  await page.evaluate(({ data: nextData, settingsValues }) => {
    window.fixture.seed({
      hosts: nextData.hosts, projects: nextData.projects, workspaces: nextData.workspaces,
      agents: nextData.agents, settingsValues,
    });
    window.fixture.mount();
  }, {
    data,
    settingsValues: { ...PREFS, expandedWorkspaceSessions: data.workspaceKeys, ...prefs },
  });
  await page.locator('[data-testid="host-tree-toolbar"]').waitFor({ state: 'visible' });
  // Let the real official complete-directory subscription baseline settle.
  await page.waitForFunction(() => window.fixture.agentApi.subscriptions.length >= 1, null, { timeout: 5000 }).catch(() => undefined);
  await page.waitForTimeout(200);
}

/** DOM report of the real rendered sidebar for one visible snapshot. */
async function inspect(page) {
  return page.evaluate(() => {
    const buttons = [...document.querySelectorAll('[role="button"]')];
    const labels = buttons.map((node) => node.getAttribute('aria-label') ?? '');
    const colorOf = (node) => (node ? getComputedStyle(node).color : null);
    const iconsOf = (node) => [...node.querySelectorAll('[data-icon]')].map((icon) => ({
      name: icon.getAttribute('data-icon'),
      color: colorOf(icon),
    }));
    const badgeOf = (root) => {
      const badge = root.querySelector('[data-testid="workspace-session-count"], [data-testid="status-count"], [data-testid="project-count"], [data-testid="host-count"], [data-testid="pinned-count"]');
      if (!badge) return null;
      const spans = [...badge.querySelectorAll('span')];
      return { parts: spans.map((span) => span.textContent), colors: spans.map((span) => colorOf(span)), testId: badge.getAttribute('data-testid') };
    };
    const headerOf = (node, testId) => {
      if (!node) return null;
      const badge = node.querySelector(`[data-testid="${testId}"]`);
      const spans = badge ? [...badge.querySelectorAll('span')] : [];
      return {
        label: node.getAttribute('aria-label') ?? '',
        icons: iconsOf(node),
        spinning: node.querySelectorAll('[data-activity-indicator="true"]').length,
        badge: badge ? { parts: spans.map((span) => span.textContent), colors: spans.map((span) => colorOf(span)) } : null,
      };
    };
    const inspectWorkspace = (node) => {
      const badge = node.parentElement?.querySelector('[data-testid="workspace-session-count"]') ?? null;
      const spans = badge ? [...badge.querySelectorAll('span')] : [];
      return {
        label: node.getAttribute('aria-label') ?? '',
        icons: iconsOf(node),
        clocks: node.querySelectorAll('[data-icon="Clock"]').length,
        spinning: node.querySelectorAll('[data-activity-indicator="true"]').length,
        badge: badge ? { parts: spans.map((span) => span.textContent), colors: spans.map((span) => colorOf(span)) } : null,
      };
    };
    const inspectSession = (node) => ({
      label: node.getAttribute('aria-label') ?? '',
      icons: iconsOf(node),
      clocks: node.querySelectorAll('[data-icon="Clock"]').length,
      checks: node.querySelectorAll('[data-icon="Check"]').length,
      circles: node.querySelectorAll('[data-icon="Circle"]').length,
      spinning: node.querySelectorAll('[data-activity-indicator="true"]').length,
    });
    const starts = (prefix) => buttons.filter((node) => (node.getAttribute('aria-label') ?? '').startsWith(prefix));
    return {
      labels,
      workspaceRows: starts('打开工作区 ').map(inspectWorkspace),
      sessionRows: starts('打开会话 ').map(inspectSession),
      allSessionLabels: labels.filter((label) => label.startsWith('打开会话 ')),
      statusHeaders: starts('切换状态 ').map((node) => headerOf(node, 'status-count')),
      projectHeaders: starts('切换项目 ').map((node) => headerOf(node, 'project-count')),
      hostHeaders: starts('主机 ').map((node) => headerOf(node, 'host-count')),
      pinnedHeaders: starts('切换置顶分组').map((node) => headerOf(node, 'pinned-count')),
      text: document.body.innerText,
      hasHorizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    };
  });
}

function statusHeader(report, name) {
  return report.statusHeaders.find((header) => header.label === `切换状态 ${name}` || header.label.startsWith(`切换状态 ${name}，`)) ?? null;
}

function assertDoneWorkspace(report, title, expectedCount = 1) {
  const rows = report.workspaceRows.filter((candidate) => candidate.label.startsWith(`打开工作区 ${title}，`));
  assert.equal(rows.length, expectedCount, `${title}: rendered ${expectedCount} time(s)`);
  for (const row of rows) {
    assert.equal(row.label, `打开工作区 ${title}，已完成`, `${title}: gray done label with no active/total numbers`);
    const checks = row.icons.filter((icon) => icon.name === 'Check');
    assert.equal(checks.length, 1, `${title}: exactly one done Check glyph`);
    assert.equal(checks[0].color, MUTED_RGB, `${title}: done glyph uses muted gray`);
    assert.equal(row.icons.some((icon) => ['Clock', 'AlertCircle', 'X'].includes(icon.name)), false, `${title}: no active status glyph`);
    assert.equal(row.spinning, 0, `${title}: no running spinner`);
    assert.equal(row.badge, null, `${title}: zero-session workspace renders no count badge / no 0`);
    assert.equal(report.labels.includes(`展开会话 ${title}`), false, `${title}: no expand arrow`);
    assert.equal(report.labels.includes(`折叠会话 ${title}`), false, `${title}: no expanded arrow`);
  }
}

function assertZeroDoneGroup(report) {
  const done = statusHeader(report, '已完成');
  assert.ok(done, '已完成 group exists for known-empty filtered-only workspaces');
  assert.equal(done.label, '切换状态 已完成', 'zero-session group announces no active/total counts');
  assert.ok(done.badge, 'done group badge rendered');
  assert.deepEqual(done.badge.parts, ['0'], 'only the accurate muted 0 for the done group');
  assert.equal(done.badge.colors[0], MUTED_RGB);
  const checks = done.icons.filter((icon) => icon.name === 'Check');
  assert.equal(checks.length, 1, 'done group header uses the gray Check glyph');
  assert.equal(checks[0].color, MUTED_RGB);
  assert.equal(done.spinning, 0);
}

/* --------------------------------------------------------------------------- */

test('R211 Edge 390x844 status view: filtered-only workspaces render done with no phantom running or review group showing 0', { timeout: 120000 }, async () => {
  const { page, errors } = await openPage({ width: 390, height: 844 }, true);
  try {
    const data = createFixture(Date.now(), { withActive: false });
    await seedAndMount(page, data, { viewMode: 'status' });
    const report = await inspect(page);
    assert.deepEqual(errors, [], 'no page/console errors');

    // Every filtered-only workspace is done, with no arrow, no badge, gray Check.
    for (const title of [data.titles.wa, data.titles.wb, data.titles.wc]) assertDoneWorkspace(report, title);
    assert.equal(report.workspaceRows.length, 3, 'all three filtered-only workspaces render exactly once');
    // Old code rendered 运行中(0) and 待查看(0) groups holding these workspaces. New code only has 已完成(0).
    assert.deepEqual(report.statusHeaders.map((header) => header.label), ['切换状态 已完成']);
    assertZeroDoneGroup(report);
    for (const absent of ['运行中', '待查看', '待确认', '出错', '等待中']) {
      assert.equal(statusHeader(report, absent), null, `no ${absent} group with a zero count`);
    }
    assert.deepEqual(report.allSessionLabels, [], 'hidden children / hidden background sessions are never listed');
    assert.equal(report.text.includes('运行中的子会话'), false);
    assert.equal(report.text.includes('已完成待查看的子会话'), false);
    assert.equal(report.text.includes('隐藏后台会话'), false);
    assert.equal(report.hasHorizontalOverflow, false, '390 mobile never overflows horizontally');
    await page.screenshot({ path: join(evidenceDir, 'r211-390-status-done.png') }).catch(() => undefined);
  } finally {
    await page.close();
  }
});

test('R211 Edge 1280x900 host view: done glyphs and project header stay gray, filtered workspaces never take running-first priority', { timeout: 120000 }, async () => {
  const { page, errors } = await openPage({ width: 1280, height: 900 });
  try {
    const data = createFixture(Date.now(), { withActive: true });
    await seedAndMount(page, data, { viewMode: 'host', runningFirst: true });
    const report = await inspect(page);
    assert.deepEqual(errors, [], 'no page/console errors');

    assert.equal(report.workspaceRows.length, 4, 'four workspaces rendered once each');
    // Running-first: genuine running D has the oldest activity yet must be first, above newer filtered-only A/B/C.
    assert.ok(
      report.workspaceRows[0].label.startsWith(`打开工作区 ${data.titles.wd}，运行中，1 个活跃，共 1 个会话`),
      `running-first top is the genuine running workspace: ${report.workspaceRows[0].label}`,
    );
    const realRunning = report.workspaceRows[0];
    assert.equal(realRunning.spinning, 1, 'genuine running workspace keeps its spinner');
    assert.deepEqual(realRunning.badge.parts, ['1', '/1']);
    assert.deepEqual(realRunning.badge.colors, [RUNNING_RGB, MUTED_RGB]);

    for (const title of [data.titles.wa, data.titles.wb, data.titles.wc]) assertDoneWorkspace(report, title);
    const order = report.workspaceRows.map((row) => row.label);
    assert.ok(order.findIndex((label) => label.startsWith(`打开工作区 ${data.titles.wd}，`)) < order.findIndex((label) => label.startsWith(`打开工作区 ${data.titles.wa}，`)));

    // 杂项 project header is not polluted by child/background native indicators: gray Check + accurate 0.
    const misc = report.projectHeaders.find((header) => header.label.startsWith('切换项目 杂项'));
    assert.ok(misc, '杂项 project header rendered');
    assert.equal(misc.label, '切换项目 杂项', 'zero-session project announces no counts');
    assert.equal(misc.spinning, 0, 'project header is not an active spinner');
    const miscChecks = misc.icons.filter((icon) => icon.name === 'Check');
    assert.equal(miscChecks.length, 1, 'project header uses gray done Check');
    assert.equal(miscChecks[0].color, MUTED_RGB);
    assert.ok(misc.badge);
    assert.deepEqual(misc.badge.parts, ['0']);
    assert.equal(misc.badge.colors[0], MUTED_RGB);

    // The genuinely active project & host header still aggregate only the real running workspace.
    const activeProject = report.projectHeaders.find((header) => header.label.startsWith('切换项目 核心项目'));
    assert.ok(activeProject, '核心项目 header rendered');
    assert.ok(activeProject.label.startsWith('切换项目 核心项目，1 个活跃，共 1 个会话'), activeProject.label);
    assert.equal(activeProject.spinning, 1);
    assert.deepEqual(activeProject.badge.parts, ['1', '/1']);
    assert.deepEqual(activeProject.badge.colors, [RUNNING_RGB, MUTED_RGB]);
    const hostHeader = report.hostHeaders.find((header) => header.label.startsWith('主机 家-pc'));
    assert.ok(hostHeader, 'host header rendered');
    assert.ok(hostHeader.label.startsWith('主机 家-pc，1 个活跃，共 1 个会话'), hostHeader.label);
    assert.deepEqual(hostHeader.badge.parts, ['1', '/1']);
    assert.deepEqual(hostHeader.badge.colors, [RUNNING_RGB, MUTED_RGB]);
    assert.equal(report.hasHorizontalOverflow, false);
    await page.screenshot({ path: join(evidenceDir, 'r211-1280-host-done.png') }).catch(() => undefined);
  } finally {
    await page.close();
  }
});

test('R211 Edge pinned filtered-only workspace: pinned section, project copy, project header and status pinned section all stay gray done with zero counts', { timeout: 120000 }, async () => {
  // Host view 1280x900: pinned copy + project copy are both done; pinned/project headers stay at accurate 0.
  {
    const { page, errors } = await openPage({ width: 1280, height: 900 });
    try {
      const data = createFixture(Date.now(), { withActive: true, withPinnedFiltered: true });
      assert.ok(data.byId.wp?.ref.key, 'fixture carries the pinned filtered-only workspace');
      await seedAndMount(page, data, { viewMode: 'host', runningFirst: true });
      const report = await inspect(page);
      assert.deepEqual(errors, [], 'no page/console errors in pinned host view');

      assert.equal(report.workspaceRows.length, 6, 'pinned copy + project copy + A/B/C + genuine running D');
      assertDoneWorkspace(report, data.titles.wp, 2);
      for (const title of [data.titles.wa, data.titles.wb, data.titles.wc]) assertDoneWorkspace(report, title);
      const realRunning = report.workspaceRows.find((row) => row.label.startsWith(`打开工作区 ${data.titles.wd}，`));
      assert.ok(realRunning, 'genuine running workspace still rendered');
      assert.ok(realRunning.label.startsWith(`打开工作区 ${data.titles.wd}，运行中，1 个活跃，共 1 个会话`), realRunning.label);
      assert.equal(realRunning.spinning, 1);
      assert.deepEqual(realRunning.badge.parts, ['1', '/1']);
      assert.deepEqual(realRunning.badge.colors, [RUNNING_RGB, MUTED_RGB]);

      assert.equal(report.pinnedHeaders.length, 1, 'pinned section header rendered');
      const pinned = report.pinnedHeaders[0];
      assert.equal(pinned.label, '切换置顶分组', 'pinned header with only filtered-empty members announces no counts');
      assert.ok(pinned.badge, 'pinned header badge rendered');
      assert.deepEqual(pinned.badge.parts, ['0'], 'pinned header shows only the accurate muted zero');
      assert.equal(pinned.badge.colors[0], MUTED_RGB);
      assert.equal(pinned.spinning, 0);
      assert.equal(pinned.icons.some((icon) => ['Check', 'Clock', 'AlertCircle', 'X'].includes(icon.name)), false, 'pinned header has no active status glyph');

      const misc = report.projectHeaders.find((header) => header.label.startsWith('切换项目 杂项'));
      assert.ok(misc, '杂项 project header rendered');
      assert.equal(misc.label, '切换项目 杂项', 'project containing four filtered-only workspaces announces no counts');
      assert.equal(misc.spinning, 0);
      const miscChecks = misc.icons.filter((icon) => icon.name === 'Check');
      assert.equal(miscChecks.length, 1, 'project header keeps gray done Check');
      assert.equal(miscChecks[0].color, MUTED_RGB);
      assert.deepEqual(misc.badge.parts, ['0']);
      assert.equal(misc.badge.colors[0], MUTED_RGB);
      const hostHeader = report.hostHeaders.find((header) => header.label.startsWith('主机 家-pc'));
      assert.ok(hostHeader);
      assert.ok(hostHeader.label.startsWith('主机 家-pc，1 个活跃，共 1 个会话'), hostHeader.label);
      assert.deepEqual(hostHeader.badge.parts, ['1', '/1']);
      assert.deepEqual(hostHeader.badge.colors, [RUNNING_RGB, MUTED_RGB]);
      assert.equal(report.hasHorizontalOverflow, false);
      await page.screenshot({ path: join(evidenceDir, 'r211-1280-host-pinned-done.png') }).catch(() => undefined);
    } finally {
      await page.close();
    }
  }

  // Status view 390x844: pinned workspace renders once in the pinned section as gray done; non-pinned stay in done group.
  {
    const { page, errors } = await openPage({ width: 390, height: 844 }, true);
    try {
      const data = createFixture(Date.now(), { withActive: false, withPinnedFiltered: true });
      await seedAndMount(page, data, { viewMode: 'status' });
      const report = await inspect(page);
      assert.deepEqual(errors, [], 'no page/console errors in pinned status view');

      assert.equal(report.workspaceRows.length, 4, 'pinned workspace once + three non-pinned workspaces');
      assertDoneWorkspace(report, data.titles.wp, 1);
      for (const title of [data.titles.wa, data.titles.wb, data.titles.wc]) assertDoneWorkspace(report, title);
      assert.deepEqual(report.statusHeaders.map((header) => header.label), ['切换状态 已完成']);
      assertZeroDoneGroup(report);
      assert.equal(report.pinnedHeaders.length, 1);
      const pinned = report.pinnedHeaders[0];
      assert.equal(pinned.label, '切换置顶分组');
      assert.deepEqual(pinned.badge.parts, ['0']);
      assert.equal(pinned.badge.colors[0], MUTED_RGB);
      assert.equal(pinned.spinning, 0);
      assert.deepEqual(report.allSessionLabels, [], 'hidden pinned child session never listed');
      assert.equal(report.text.includes('置顶已完成待查看子会话'), false);
      assert.equal(report.hasHorizontalOverflow, false);
      await page.screenshot({ path: join(evidenceDir, 'r211-390-status-pinned-done.png') }).catch(() => undefined);
    } finally {
      await page.close();
    }
  }
});

test('R211 Edge dynamic settings toggle: hidden background-only workspace is done, becomes running 1/1 when shown, and returns to done when hidden again', { timeout: 120000 }, async () => {
  const { page, errors } = await openPage({ width: 390, height: 844 }, true);
  try {
    const data = createFixture(Date.now(), { withActive: false });
    await seedAndMount(page, data, { viewMode: 'status', showBackgroundSessions: false });
    let report = await inspect(page);
    assert.deepEqual(errors, [], 'no page/console errors before toggle');
    for (const title of [data.titles.wa, data.titles.wb, data.titles.wc]) assertDoneWorkspace(report, title);
    assert.deepEqual(report.statusHeaders.map((header) => header.label), ['切换状态 已完成']);
    assert.equal(statusHeader(report, '运行中'), null);
    assert.deepEqual(report.allSessionLabels, []);

    await page.evaluate(() => { window.fixture.mountSettingsScreen(); });
    const toggle = page.getByRole('switch', { name: '显示后台会话', exact: true });
    await toggle.waitFor({ state: 'visible' });
    assert.equal(await toggle.getAttribute('aria-checked'), 'false');

    // Turn the real settings switch ON: C's hidden running background session becomes visible.
    await toggle.click();
    await page.waitForFunction(() => window.fixture.settings.values.showBackgroundSessions === true);
    await page.waitForFunction(() => {
      const labels = [...document.querySelectorAll('[role="button"]')].map((node) => node.getAttribute('aria-label') ?? '');
      return labels.some((label) => label.startsWith(`打开工作区 ${'公司-笔记本 杂项'}，运行中，1 个活跃，共 1 个会话`));
    });
    await page.waitForTimeout(100);
    report = await inspect(page);
    assert.deepEqual(errors, [], 'no page/console errors after enabling background sessions');
    const runningWorkspace = report.workspaceRows.find((row) => row.label.startsWith(`打开工作区 ${data.titles.wc}，`));
    assert.ok(runningWorkspace, 'background-only workspace row rendered');
    assert.ok(runningWorkspace.label.startsWith(`打开工作区 ${data.titles.wc}，运行中，1 个活跃，共 1 个会话`), runningWorkspace.label);
    assert.equal(runningWorkspace.spinning, 1, 'running workspace shows spinner');
    assert.deepEqual(runningWorkspace.badge.parts, ['1', '/1'], 'restores running 1/1');
    assert.deepEqual(runningWorkspace.badge.colors, [RUNNING_RGB, MUTED_RGB]);
    assert.equal(runningWorkspace.icons.some((icon) => icon.name === 'Check'), false);
    assert.ok(report.labels.includes(`折叠会话 ${data.titles.wc}`), 'visible background session makes workspace expandable');
    assert.ok(report.allSessionLabels.some((label) => label.startsWith('打开会话 隐藏后台会话，运行中，')), 'opted-in background session is listed as running');

    const runningHeader = statusHeader(report, '运行中');
    assert.ok(runningHeader, 'running status group appears');
    assert.ok(runningHeader.label.startsWith('切换状态 运行中，1 个活跃，共 1 个会话'), runningHeader.label);
    assert.equal(runningHeader.spinning, 1);
    assert.deepEqual(runningHeader.badge.parts, ['1', '/1']);
    assert.deepEqual(runningHeader.badge.colors, [RUNNING_RGB, MUTED_RGB]);
    for (const title of [data.titles.wa, data.titles.wb]) assertDoneWorkspace(report, title);
    assertZeroDoneGroup(report);
    await page.screenshot({ path: join(evidenceDir, 'r211-390-status-bg-on.png') }).catch(() => undefined);

    // Turn it OFF again: immediately back to known-empty gray done, no stale running row/group.
    await toggle.click();
    await page.waitForFunction(() => window.fixture.settings.values.showBackgroundSessions === false);
    await page.waitForFunction(() => {
      const labels = [...document.querySelectorAll('[role="button"]')].map((node) => node.getAttribute('aria-label') ?? '');
      return labels.includes(`打开工作区 ${'公司-笔记本 杂项'}，已完成`)
        && !labels.some((label) => label.startsWith('打开会话 隐藏后台会话，'));
    });
    await page.waitForTimeout(100);
    report = await inspect(page);
    assert.deepEqual(errors, [], 'no page/console errors after disabling background sessions');
    for (const title of [data.titles.wa, data.titles.wb, data.titles.wc]) assertDoneWorkspace(report, title);
    assert.equal(statusHeader(report, '运行中'), null, 'running group disappears again');
    assert.deepEqual(report.statusHeaders.map((header) => header.label), ['切换状态 已完成']);
    assertZeroDoneGroup(report);
    assert.deepEqual(report.allSessionLabels, [], 'background session disappears again');
    assert.equal(report.hasHorizontalOverflow, false);
    await page.screenshot({ path: join(evidenceDir, 'r211-390-status-bg-off.png') }).catch(() => undefined);
  } finally {
    await page.close();
  }
});

test('R211 Edge 1280x900 R201 synergy: idle parent workspace stays waiting 1/1 while the running child workspace is done with no running-0 group', { timeout: 120000 }, async () => {
  const { page, errors } = await openPage({ width: 1280, height: 900 });
  try {
    const data = createSynergyFixture(Date.now());
    await seedAndMount(page, data, { viewMode: 'status' });
    await page.waitForFunction(() => {
      const labels = [...document.querySelectorAll('[role="button"]')].map((node) => node.getAttribute('aria-label') ?? '');
      return labels.some((label) => label.startsWith('打开会话 空闲父会话，等待中，'));
    });
    await page.waitForTimeout(150);
    const assertSynergy = (report) => {
      const parentWorkspace = report.workspaceRows.find((row) => row.label.startsWith('打开工作区 父会话空闲工作区，'));
      assert.ok(parentWorkspace, 'parent workspace rendered');
      assert.equal(parentWorkspace.label, '打开工作区 父会话空闲工作区，等待中，1 个活跃，共 1 个会话');
      assert.equal(parentWorkspace.clocks, 1, 'parent workspace shows waiting Clock');
      assert.deepEqual(parentWorkspace.icons.filter((icon) => icon.name === 'Clock').map((icon) => icon.color), [WAITING_RGB]);
      assert.equal(parentWorkspace.spinning, 0, 'waiting is a static Clock, not a spinner');
      assert.deepEqual(parentWorkspace.badge.parts, ['1', '/1'], 'R201 parent active count preserved');
      assert.deepEqual(parentWorkspace.badge.colors, [WAITING_RGB, MUTED_RGB]);
      assert.equal(report.labels.includes('折叠会话 父会话空闲工作区'), true, 'parent workspace expanded showing the waiting parent row');

      // The running child's own workspace A is done, never native running with a 0 badge.
      assertDoneWorkspace(report, '子会话运行工作区');
      assert.equal(statusHeader(report, '运行中'), null, 'no 运行中 group with count 0');
      assert.equal(statusHeader(report, '待查看'), null);
      const waiting = statusHeader(report, '等待中');
      assert.ok(waiting, 'waiting status group exists for the parent');
      assert.ok(waiting.label.startsWith('切换状态 等待中，1 个活跃，共 1 个会话'), waiting.label);
      assert.deepEqual(waiting.icons.filter((icon) => icon.name === 'Clock').map((icon) => icon.color), [WAITING_RGB]);
      assert.equal(waiting.spinning, 0);
      assert.deepEqual(waiting.badge.parts, ['1', '/1']);
      assert.deepEqual(waiting.badge.colors, [WAITING_RGB, MUTED_RGB]);
      assertZeroDoneGroup(report);
      assert.deepEqual(report.statusHeaders.map((header) => header.label).sort(), ['切换状态 已完成', '切换状态 等待中，1 个活跃，共 1 个会话'].sort());

      // Only the top-level parent session row exists; the running worker child stays hidden.
      assert.equal(report.sessionRows.length, 1, 'only the parent top-level session row is listed');
      const parentRow = report.sessionRows[0];
      assert.ok(parentRow.label.startsWith('打开会话 空闲父会话，等待中，'), parentRow.label);
      assert.equal(parentRow.clocks, 1);
      assert.deepEqual(parentRow.icons.filter((icon) => icon.name === 'Clock').map((icon) => icon.color), [WAITING_RGB]);
      assert.equal(parentRow.spinning, 0);
      assert.equal(report.allSessionLabels.some((label) => label.includes('运行中 worker 子会话')), false);
      assert.equal(report.text.includes('运行中 worker 子会话'), false);
      assert.equal(report.hasHorizontalOverflow, false);
    };

    let report = await inspect(page);
    assert.deepEqual(errors, [], 'no page/console errors');
    assertSynergy(report);
    await page.screenshot({ path: join(evidenceDir, 'r211-1280-r201-synergy.png') }).catch(() => undefined);

    // Re-check after the complete official directory authoritative baseline has fully settled.
    await page.waitForTimeout(300);
    report = await inspect(page);
    assert.deepEqual(errors, [], 'no page/console errors after complete directory settles');
    assertSynergy(report);
  } finally {
    await page.close();
  }
});

test('R211 Edge 390x844 compatibility baseline: pure-native waiting workspace with no agent rows keeps waiting Clock and muted zero group', { timeout: 120000 }, async () => {
  const { page, errors } = await openPage({ width: 390, height: 844 }, true);
  try {
    const data = createNativeFixture(Date.now());
    await seedAndMount(page, data, { viewMode: 'status' });
    const report = await inspect(page);
    assert.deepEqual(errors, [], 'no page/console errors');

    const waiting = statusHeader(report, '等待中');
    assert.ok(waiting, 'near-native waiting group remains present without any rows');
    assert.equal(waiting.label, '切换状态 等待中', 'zero-session group announces no active/total counts');
    assert.equal(waiting.spinning, 0);
    const headerClocks = waiting.icons.filter((icon) => icon.name === 'Clock');
    assert.equal(headerClocks.length, 1, 'waiting group keeps static Clock glyph');
    assert.equal(headerClocks[0].color, WAITING_RGB);
    assert.deepEqual(waiting.badge.parts, ['0'], 'existing muted zero group count stays');
    assert.equal(waiting.badge.colors[0], MUTED_RGB);

    const row = report.workspaceRows.find((candidate) => candidate.label.startsWith('打开工作区 原生等待工作区，'));
    assert.ok(row, 'native waiting workspace row rendered');
    assert.equal(row.label, '打开工作区 原生等待工作区，等待中', 'native waiting fallback label preserved');
    assert.equal(row.clocks, 1);
    assert.deepEqual(row.icons.filter((icon) => icon.name === 'Clock').map((icon) => icon.color), [WAITING_RGB]);
    assert.equal(row.spinning, 0);
    assert.equal(row.badge, null, 'no session badge for a zero-session native workspace');
    assert.equal(report.labels.includes('展开会话 原生等待工作区'), false);
    assert.equal(statusHeader(report, '已完成'), null);
    assert.deepEqual(report.allSessionLabels, []);
    assert.equal(report.hasHorizontalOverflow, false);
  } finally {
    await page.close();
  }
});

test('R211 Edge search: workspace title hit still renders filtered-only workspace as done without titleHit expansion; hidden child titles never match', { timeout: 120000 }, async () => {
  const { page, errors } = await openPage({ width: 390, height: 844 }, true);
  try {
    const data = createFixture(Date.now(), { withActive: false });
    await seedAndMount(page, data, { viewMode: 'host', showSearchBar: true });
    let report = await inspect(page);
    assert.deepEqual(errors, [], 'no page/console errors before search');
    for (const title of [data.titles.wa, data.titles.wb, data.titles.wc]) assertDoneWorkspace(report, title);

    const search = page.getByRole('textbox', { name: '搜索主机与工作区', exact: true });
    await search.fill('仅待查看');
    await page.waitForTimeout(250);
    report = await inspect(page);
    assert.deepEqual(errors, [], 'no page/console errors while searching workspace title');
    assert.equal(report.workspaceRows.length, 1, 'only the workspace whose own title matches is shown');
    assertDoneWorkspace(report, data.titles.wb);
    assert.deepEqual(report.allSessionLabels, [], 'workspace title own match never auto-expands hidden child rows');
    assert.equal(report.labels.some((label) => label.startsWith(`打开工作区 ${data.titles.wa}，`)), false);
    assert.equal(report.labels.some((label) => label.startsWith(`打开工作区 ${data.titles.wc}，`)), false);
    await page.screenshot({ path: join(evidenceDir, 'r211-390-search-workspace-done.png') }).catch(() => undefined);

    // A hidden child's title never produces a workspace or session hit (R72).
    await search.fill('公司秘密切子标题');
    await page.waitForTimeout(250);
    report = await inspect(page);
    assert.equal(report.workspaceRows.length, 0, 'hidden child titles never match a workspace');
    assert.equal(report.sessionRows.length, 0, 'hidden child titles never render session rows');
    assert.equal(report.text.includes('公司秘密切子标题'), false);
    assert.equal(statusHeader(report, '运行中'), null, 'search never resurrects a running-0 group');

    // Clearing restores all three known-empty done workspaces with no residue.
    await search.fill('');
    await page.waitForTimeout(250);
    report = await inspect(page);
    assert.deepEqual(errors, [], 'no page/console errors after clearing search');
    assert.equal(report.workspaceRows.length, 3);
    for (const title of [data.titles.wa, data.titles.wb, data.titles.wc]) assertDoneWorkspace(report, title);
    assert.deepEqual(report.allSessionLabels, []);
  } finally {
    await page.close();
  }
});
