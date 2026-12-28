/**
 * R201 real Microsoft Edge proof through the real plugin `contribute()` and the
 * real browser host double (real React DOM/CSS). Covers:
 *  - local dsh-orchestrator worker (labels role=worker + parent-agent-id,
 *    parentAgent/parentAgentId null, parent idle waitingOn=0) in both the light
 *    `useAgents` projection and the complete official `agents.list` directory;
 *  - parent session row + workspace rows in pinned/project/host views and in the
 *    non-pinned status waiting group, including right-aligned active 1/1 counts;
 *  - live completion: idle/done child releases the parent immediately back to
 *    gray done or green needs_review with zero waiting residue;
 *  - R72: worker rows never appear in the top-level list.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchHeadlessBrowser } from './launch-edge.mjs';

const evidenceDir = process.env.CA_EVIDENCE_DIR?.trim() || join(tmpdir(), 'r201-active-child-waiting-evidence');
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

// Unified waiting accent for the host fixture's light theme (indicatorColor("waiting", colors)).
const WAITING_RGB = 'rgb(14, 116, 144)';
const MUTED_RGB = 'rgb(113, 113, 122)';
const SUCCESS_RGB = 'rgb(34, 197, 94)';

const PREFS = Object.freeze({
  viewMode: 'host', sort: 'recent', direction: 'desc', runningFirst: true,
  showBackgroundWorkspaces: false, collapsedHosts: [], collapsedProjects: [], collapsedGroups: [],
  showBackgroundSessions: false, showSearchBar: false, expandedWorkspaceSessions: [], textSize: 'auto',
});

function fixture(baseMs, { finishWorkers = false } = {}) {
  const baseIso = new Date(baseMs).toISOString();
  const workerIso = new Date(baseMs + (finishWorkers ? 60_000 : 0)).toISOString();
  const host = { serverId: 'h1', label: '家-pc', status: 'online' };
  const project = {
    ref: { kind: 'project', key: '["h1","p-r201"]', hostId: 'h1', id: 'p-r201' },
    hostId: 'h1', displayName: '核心项目', rootPath: '/work/r201', kind: 'git', iconRevision: null,
  };
  const makeWorkspace = (id, title, indicator, pinnedAt) => {
    const ws = {
      ref: { kind: 'workspace', key: `["h1","${id}"]`, hostId: 'h1', id },
      hostId: 'h1', project: project.ref, pinnedAt, labels: [], background: false, branch: null,
      createdAt: baseIso, lastPromptAt: baseIso, parentAgent: null, parentWorkspace: null,
      indicator, indicatorLabel: null, id, projectId: project.ref.id, projectDisplayName: project.displayName,
      projectRootPath: project.rootPath, directory: project.rootPath, projectKind: 'git', kind: 'worktree',
      name: id, title, status: 'idle', statusEnteredAt: baseIso, archivingAt: null, diffStat: null, metadata: {},
    };
    return ws;
  };
  const pinnedWorkspace = makeWorkspace('w-pinned-parent', 'LoserPlayer 热门榜单工作区', 'done', baseIso);
  const statusWorkspace = makeWorkspace('w-status-parent', '状态列表父工作区', 'attention', null);
  const makeAgent = (workspace, id, extra) => ({
    ref: { kind: 'agent', key: `["h1","${id}"]`, hostId: 'h1', id },
    hostId: 'h1', workspace: workspace.ref, parentAgent: null, id, workspaceId: workspace.id, provider: 'dsh',
    status: 'idle', backgroundWork: { count: 0 }, background: false, createdAt: baseIso, updatedAt: baseIso,
    lastActivityAt: baseIso, title: id, cwd: project.rootPath, model: null, currentModeId: null,
    thinkingOptionId: null, requiresAttention: false, attentionReason: null, parentAgentId: null,
    labels: {}, metadata: {}, ...extra,
  });
  const agents = [
    makeAgent(pinnedWorkspace, 'a-pinned-parent', {
      title: 'LoserPlayer TV 热门榜单定制改造',
      status: 'idle', waitingOn: 0, backgroundWork: { count: 0 },
      requiresAttention: false, attentionReason: null, updatedAt: baseIso, lastActivityAt: baseIso,
    }),
    makeAgent(pinnedWorkspace, 'a-pinned-worker', {
      title: 'worker 榜单执行子会话',
      status: finishWorkers ? 'idle' : 'running',
      waitingOn: 0, backgroundWork: { count: 0 },
      requiresAttention: false, attentionReason: null,
      // Real dsh-orchestrator worker shape: no parentAgent ref / parentAgentId field,
      // only the worker role label plus paseo.parent-agent-id (and optionally parent-server-id).
      parentAgent: null, parentAgentId: null,
      labels: { 'dsh-orchestrator.role': 'worker', 'paseo.parent-agent-id': 'a-pinned-parent' },
      updatedAt: workerIso, lastActivityAt: workerIso, createdAt: baseIso,
    }),
    makeAgent(statusWorkspace, 'a-status-parent', {
      title: '列表里的空闲父会话',
      status: 'idle', waitingOn: 0, backgroundWork: { count: 0 },
      requiresAttention: true, attentionReason: 'finished',
      updatedAt: baseIso, lastActivityAt: baseIso,
    }),
    makeAgent(statusWorkspace, 'a-status-worker', {
      title: 'worker 状态执行子会话',
      status: finishWorkers ? 'idle' : 'running',
      waitingOn: 0, backgroundWork: { count: 0 },
      requiresAttention: false, attentionReason: null,
      parentAgent: null, parentAgentId: null,
      labels: { 'dsh-orchestrator.role': 'worker', 'paseo.parent-agent-id': 'a-status-parent' },
      updatedAt: workerIso, lastActivityAt: workerIso, createdAt: baseIso,
    }),
  ];
  return {
    hosts: [host], projects: [project], workspaces: [pinnedWorkspace, statusWorkspace], agents,
    workspaceKeys: [pinnedWorkspace.ref.key, statusWorkspace.ref.key],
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

async function seedAndMount(page, data, prefs) {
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
}

async function updateAgents(page, data) {
  await page.evaluate((nextAgents) => { window.fixture.seed({ agents: nextAgents }); }, data.agents);
}

/** DOM report of the real rendered sidebar for one visible snapshot. */
async function inspect(page) {
  return page.evaluate(() => {
    const buttons = [...document.querySelectorAll('[role="button"]')];
    const labels = buttons.map((node) => node.getAttribute('aria-label') ?? '');
    const rowsWithPrefix = (prefix) => buttons.filter((node) => (node.getAttribute('aria-label') ?? '').startsWith(prefix));
    const styleOf = (node) => (node ? getComputedStyle(node).color : null);
    const icons = (node) => [...node.querySelectorAll('[data-icon]')].map((icon) => ({
      name: icon.getAttribute('data-icon'),
      color: styleOf(icon),
    }));
    const badgeParts = (badge) => {
      if (!badge) return null;
      const spans = [...badge.querySelectorAll('span')];
      return { parts: spans.map((span) => span.textContent), colors: spans.map((span) => styleOf(span)) };
    };
    const inspectWorkspace = (node) => ({
      label: node.getAttribute('aria-label'),
      icons: icons(node),
      clocks: node.querySelectorAll('[data-icon="Clock"]').length,
      spinning: node.querySelectorAll('[data-activity-indicator="true"]').length,
      badge: badgeParts(node.parentElement?.querySelector('[data-testid="workspace-session-count"]')),
    });
    const inspectSession = (node) => ({
      label: node.getAttribute('aria-label'),
      icons: icons(node),
      clocks: node.querySelectorAll('[data-icon="Clock"]').length,
      checks: node.querySelectorAll('[data-icon="Check"]').length,
      circles: node.querySelectorAll('[data-icon="Circle"]').length,
      spinning: node.querySelectorAll('[data-activity-indicator="true"]').length,
      newResultDot: node.querySelectorAll('[data-testid="session-new-result-dot"]').length,
    });
    const header = (prefix, testId) => {
      const node = rowsWithPrefix(prefix)[0];
      if (!node) return null;
      return { label: node.getAttribute('aria-label'), icons: icons(node), badge: badgeParts(node.querySelector(`[data-testid="${testId}"]`)) };
    };
    return {
      labels,
      parentPinnedSessions: rowsWithPrefix('打开会话 LoserPlayer TV 热门榜单定制改造，').map(inspectSession),
      parentStatusSessions: rowsWithPrefix('打开会话 列表里的空闲父会话，').map(inspectSession),
      allSessionLabels: labels.filter((label) => label.startsWith('打开会话 ')),
      workerSessionRows: labels.filter((label) => label.startsWith('打开会话 worker ')),
      pinnedWorkspaces: rowsWithPrefix('打开工作区 LoserPlayer 热门榜单工作区，').map(inspectWorkspace),
      statusWorkspaces: rowsWithPrefix('打开工作区 状态列表父工作区，').map(inspectWorkspace),
      pinnedHeader: header('切换置顶分组', 'pinned-count'),
      projectHeader: header('切换项目 核心项目，', 'project-count'),
      hostHeader: header('主机 家-pc，', 'host-count'),
      waitingHeader: header('切换状态 等待中', 'status-count'),
      doneHeader: header('切换状态 已完成', 'status-count'),
      reviewHeader: header('切换状态 待查看', 'status-count'),
      text: document.body.innerText,
      hasHorizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    };
  });
}

function assertWaitingSession(row, title) {
  assert.ok(row, `${title}: parent session row rendered`);
  assert.ok(row.label.startsWith(`打开会话 ${title}，等待中，`), `${title}: aria shows waiting: ${row.label}`);
  assert.equal(row.clocks, 1, `${title}: exactly one static Clock glyph`);
  assert.deepEqual(row.icons.filter((icon) => icon.name === 'Clock').map((icon) => icon.color), [WAITING_RGB], `${title}: Clock uses unified waiting accent`);
  assert.equal(row.checks, 0);
  assert.equal(row.circles, 0);
  assert.equal(row.spinning, 0, `${title}: waiting never shows a running spinner`);
  assert.equal(row.icons.some((icon) => icon.name === 'Check' || icon.name === 'Circle'), false);
}

function assertWaitingWorkspace(row, title, active, total) {
  assert.ok(row, `${title}: workspace row rendered`);
  assert.equal(row.label, `打开工作区 ${title}，等待中，${active} 个活跃，共 ${total} 个会话`);
  assert.equal(row.clocks, 1, `${title}: workspace uses exactly one Clock`);
  assert.deepEqual(row.icons.filter((icon) => icon.name === 'Clock').map((icon) => icon.color), [WAITING_RGB], `${title}: workspace Clock uses waiting accent`);
  assert.equal(row.spinning, 0);
  assert.equal(row.icons.some((icon) => icon.name === 'Check'), false);
  assert.deepEqual(row.badge.parts, [active, `/${total}`]);
  assert.equal(row.badge.colors[0], WAITING_RGB, `${title}: active numerator uses waiting accent`);
  assert.equal(row.badge.colors[1], MUTED_RGB, `${title}: denominator muted`);
}

function assertHeaderWaiting(header, prefix, testId, active, total, expectClock) {
  assert.ok(header, `header ${prefix} exists`);
  assert.ok(header.label.startsWith(prefix), `header starts with ${prefix}: ${header.label}`);
  assert.ok(header.label.includes(`，${active} 个活跃，共 ${total} 个会话`), `header ${prefix} announces the promoted active aggregate ${active}/${total}: ${header.label}`);
  assert.deepEqual(header.badge.parts, [active, `/${total}`]);
  assert.equal(header.badge.colors[0], WAITING_RGB, `header ${prefix} numerator uses waiting accent`);
  if (expectClock) {
    assert.deepEqual(header.icons.filter((icon) => icon.name === 'Clock').map((icon) => icon.color), [WAITING_RGB], `header ${prefix} shows Clock`);
  } else {
    assert.equal(header.icons.some((icon) => icon.name === 'Clock'), false);
  }
}

test('R201 Edge 1280x900 host view: local dsh worker paints waiting Clock and active 1/1 on parent, pinned/project rows and aggregates; child completion restores done/needs_review immediately', { timeout: 120000 }, async () => {
  const { page, errors } = await openPage({ width: 1280, height: 900 });
  try {
    const baseMs = Date.now();
    const data = fixture(baseMs);
    // Keep the pinned workspace expanded through its arrow? The double persists toggles via real prefs; seed expanded pref directly.
    await seedAndMount(page, data, { viewMode: 'host' });
    // Green waits for the idle done-native parent to appear as waiting (old code never renders it at all).
    await page.waitForFunction(() => {
      const labels = [...document.querySelectorAll('[role="button"]')].map((node) => node.getAttribute('aria-label') ?? '');
      return labels.some((label) => label.startsWith('打开会话 LoserPlayer TV 热门榜单定制改造，等待中，'));
    });
    // Let the complete official directory subscription baseline settle (same fixture shape carries parent labels).
    await page.waitForTimeout(150);
    const report = await inspect(page);
    assert.deepEqual(errors, [], 'no page/console errors');

    // Parent session rows: pinned workspace renders in pinned + project sections (two copies), status parent once.
    assert.equal(report.parentPinnedSessions.length, 2, 'pinned parent renders in both pinned and project copies');
    for (const row of report.parentPinnedSessions) assertWaitingSession(row, 'LoserPlayer TV 热门榜单定制改造');
    assert.equal(report.parentStatusSessions.length, 1, 'non-pinned parent renders once');
    assertWaitingSession(report.parentStatusSessions[0], '列表里的空闲父会话');

    // R72: the running workers never appear as session rows or as body text.
    assert.deepEqual(report.workerSessionRows, [], 'no worker session row is rendered');
    assert.equal(report.allSessionLabels.some((label) => label.includes('worker 榜单执行子会话') || label.includes('worker 状态执行子会话')), false);
    assert.equal(report.allSessionLabels.length, 3, 'only the top-level parents are listed');
    assert.equal(report.text.includes('worker 榜单执行子会话'), false);
    assert.equal(report.text.includes('worker 状态执行子会话'), false);

    // Workspace rows: pinned section copy + project copy are both waiting with active 1/1; non-pinned waiting parent 1/1.
    assert.equal(report.pinnedWorkspaces.length, 2, 'pinned workspace renders in pinned and project sections');
    for (const row of report.pinnedWorkspaces) assertWaitingWorkspace(row, 'LoserPlayer 热门榜单工作区', '1', '1');
    assert.equal(report.statusWorkspaces.length, 1);
    assertWaitingWorkspace(report.statusWorkspaces[0], '状态列表父工作区', '1', '1');

    // Aggregated headers consume the same waiting summary (pinned/host headers have no status glyph; project header does).
    assertHeaderWaiting(report.pinnedHeader, '切换置顶分组', 'pinned-count', '1', '1', false);
    assertHeaderWaiting(report.projectHeader, '切换项目 核心项目，', 'project-count', '2', '2', true);
    assertHeaderWaiting(report.hostHeader, '主机 家-pc，', 'host-count', '2', '2', false);
    assert.equal(report.hasHorizontalOverflow, false, '1280 desktop has no horizontal overflow');
    await page.screenshot({ path: join(evidenceDir, 'r201-1280-host-waiting.png') }).catch(() => undefined);

    // Dynamic live completion: both workers turn idle; both light useAgents and complete directory update via real subscription upserts.
    const finished = fixture(baseMs, { finishWorkers: true });
    await updateAgents(page, finished);
    await page.waitForFunction(() => {
      const labels = [...document.querySelectorAll('[role="button"]')].map((node) => node.getAttribute('aria-label') ?? '');
      return labels.some((label) => label.startsWith('打开工作区 LoserPlayer 热门榜单工作区，已完成，0 个活跃，共 1 个会话'))
        && labels.some((label) => label.startsWith('打开会话 列表里的空闲父会话，待查看，'));
    });
    const afterReport = await inspect(page);
    assert.deepEqual(errors, [], 'no page/console errors after live completion');

    // Parent real state done: pin workspace rows restore gray done (0 active) and the parent row is hidden as idle.
    assert.equal(afterReport.parentPinnedSessions.length, 0, 'done parent is no longer listed as waiting; default list hides idle');
    assert.equal(afterReport.pinnedWorkspaces.length, 2);
    for (const row of afterReport.pinnedWorkspaces) {
      assert.ok(row.label.startsWith('打开工作区 LoserPlayer 热门榜单工作区，已完成，0 个活跃，共 1 个会话'), `pinned workspace restores done: ${row.label}`);
      assert.equal(row.clocks, 0, 'no waiting Clock residue on the done workspace');
      assert.equal(row.spinning, 0);
      assert.deepEqual(row.badge.parts, ['1'], 'zero-active workspace shows only the muted total');
      assert.equal(row.badge.colors[0], MUTED_RGB);
    }
    assert.equal(afterReport.waitingHeader, null, 'waiting status group disappears');

    // Parent with official attention restores green needs_review (not waiting, not done).
    assert.equal(afterReport.parentStatusSessions.length, 1);
    const reviewRow = afterReport.parentStatusSessions[0];
    assert.ok(reviewRow.label.startsWith('打开会话 列表里的空闲父会话，待查看，'), `attention parent restores needs_review: ${reviewRow.label}`);
    assert.equal(reviewRow.clocks, 0, 'needs_review row has no waiting Clock');
    assert.equal(reviewRow.newResultDot, 1, 'needs_review row restores its green unread dot glyph');
    assert.equal(reviewRow.checks, 0, 'session needs_review uses the green dot, not the workspace Check glyph');
    assert.equal(reviewRow.spinning, 0);
    assert.equal(afterReport.statusWorkspaces.length, 1);
    const reviewWorkspace = afterReport.statusWorkspaces[0];
    assert.equal(reviewWorkspace.label, '打开工作区 状态列表父工作区，待查看，1 个活跃，共 1 个会话');
    assert.equal(reviewWorkspace.clocks, 0);
    assert.deepEqual(reviewWorkspace.badge.parts, ['1', '/1']);
    assert.equal(reviewWorkspace.badge.colors[0], SUCCESS_RGB, 'restored needs_review numerator uses green success color');
    assert.deepEqual(afterReport.workerSessionRows, [], 'idle workers are never promoted into top-level rows');
    assert.equal(afterReport.allSessionLabels.length, 1, 'only the restored review parent remains listed');
    await page.screenshot({ path: join(evidenceDir, 'r201-1280-host-restored.png') }).catch(() => undefined);
  } finally {
    await page.close();
  }
});

test('R201 Edge 390x844 status view: pinned row and non-pinned waiting status group show Clock + active 1/1 with no horizontal overflow', { timeout: 120000 }, async () => {
  const { page, errors } = await openPage({ width: 390, height: 844 }, true);
  try {
    const data = fixture(Date.now());
    await seedAndMount(page, data, { viewMode: 'status' });
    await page.waitForFunction(() => {
      const labels = [...document.querySelectorAll('[role="button"]')].map((node) => node.getAttribute('aria-label') ?? '');
      return labels.some((label) => label.startsWith('切换状态 等待中，1 个活跃，共 1 个会话'))
        && labels.some((label) => label.startsWith('打开会话 LoserPlayer TV 热门榜单定制改造，等待中，'));
    });
    await page.waitForTimeout(150);
    const report = await inspect(page);
    assert.deepEqual(errors, [], 'no page/console errors');

    // Pinned workspace only renders in the pinned section in status view; the non-pinned parent forms the waiting group.
    assert.equal(report.pinnedWorkspaces.length, 1, 'status view renders the pinned workspace once (pinned section)');
    assertWaitingWorkspace(report.pinnedWorkspaces[0], 'LoserPlayer 热门榜单工作区', '1', '1');
    assert.equal(report.statusWorkspaces.length, 1, 'non-pinned parent renders in the waiting status group');
    assertWaitingWorkspace(report.statusWorkspaces[0], '状态列表父工作区', '1', '1');
    assert.equal(report.parentPinnedSessions.length, 1);
    assertWaitingSession(report.parentPinnedSessions[0], 'LoserPlayer TV 热门榜单定制改造');
    assert.equal(report.parentStatusSessions.length, 1);
    assertWaitingSession(report.parentStatusSessions[0], '列表里的空闲父会话');

    assertHeaderWaiting(report.pinnedHeader, '切换置顶分组', 'pinned-count', '1', '1', false);
    assertHeaderWaiting(report.waitingHeader, '切换状态 等待中', 'status-count', '1', '1', true);
    assert.equal(report.doneHeader, null, 'no done group holds either promoted parent');
    assert.equal(report.reviewHeader, null, 'official attention parent is waiting, not needs_review, while its worker runs');
    assert.deepEqual(report.workerSessionRows, []);
    assert.equal(report.allSessionLabels.length, 2, 'only the two top-level parents are listed');
    assert.equal(report.hasHorizontalOverflow, false, '390 mobile layout never overflows horizontally');
    await page.screenshot({ path: join(evidenceDir, 'r201-390-status-waiting.png') }).catch(() => undefined);
  } finally {
    await page.close();
  }
});
