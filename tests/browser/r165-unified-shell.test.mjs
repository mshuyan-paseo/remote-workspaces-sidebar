/**
 * R164 + R165 real-browser proof on Microsoft Edge at an iPhone-sized 390x844 viewport.
 * Uses the real plugin through contribute() and the real browser host double (real React DOM/CSS).
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchHeadlessBrowser } from './launch-edge.mjs';

const evidenceDir = process.env.CA_EVIDENCE_DIR?.trim() || join(tmpdir(), 'r165-unified-shell-evidence');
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

const defaultPrefs = (patch = {}) => ({
  viewMode: 'host', sort: 'recent', direction: 'desc', runningFirst: true,
  showBackgroundWorkspaces: false, collapsedHosts: [], collapsedProjects: [], collapsedGroups: [],
  showBackgroundSessions: false, expandedWorkspaceSessions: [], textSize: 'auto', ...patch,
});

async function openPage(viewport = { width: 390, height: 844 }) {
  const page = await browser.newPage({ viewport, hasTouch: true });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.setDefaultTimeout(10000);
  await page.goto(url);
  await page.waitForFunction(() => Boolean(window.fixture));
  return { page, errors };
}

function sixStateFixture() {
  const nowIso = new Date().toISOString();
  const host = { serverId: 'h1', label: '家-pc', status: 'online' };
  const project = { ref: { kind: 'project', key: '["h1","p-six"]', hostId: 'h1', id: 'p-six' }, hostId: 'h1', displayName: '六档验证项目', rootPath: '/work/six', kind: 'git', iconRevision: null };
  const definitions = [
    ['confirm', '待确认工作区', 'needs_input', { title: '等待权限审批', status: 'running', pendingPermissions: [{ id: 'perm-1' }] }],
    ['error', '出错工作区', 'failed', { title: '未读报错会话', status: 'error', requiresAttention: true, attentionReason: 'error' }],
    ['running', '运行中工作区', 'running', { title: '正在执行会话', status: 'running' }],
    ['waiting', '等待中工作区', 'waiting', { title: '等待后台回调', status: 'idle', waitingOn: 2, backgroundWork: { count: 2, runningCount: 2, heartbeatCount: 0 } }],
    ['review', '待查看工作区', 'attention', { title: '主会话完成未读', status: 'idle', requiresAttention: true, attentionReason: 'finished' }],
    ['done', '已完成工作区', 'done', { title: '已读完成会话', status: 'idle' }],
  ];
  const workspaces = [];
  const agents = [];
  for (const [key, wsTitle, indicator, agentExtra] of definitions) {
    const ws = {
      ref: { kind: 'workspace', key: `["h1","w-${key}"]`, hostId: 'h1', id: `w-${key}` }, hostId: 'h1', project: project.ref,
      pinnedAt: null, labels: [], background: false, branch: null, createdAt: nowIso, lastPromptAt: nowIso, parentAgent: null, parentWorkspace: null,
      indicator, indicatorLabel: null, id: `w-${key}`, projectId: project.ref.id, projectDisplayName: project.displayName,
      projectRootPath: project.rootPath, directory: project.rootPath, projectKind: 'git', kind: 'worktree', name: `w-${key}`, title: wsTitle,
      status: agentExtra.status, statusEnteredAt: nowIso, archivingAt: null, diffStat: null, metadata: {},
    };
    workspaces.push(ws);
    agents.push({
      ref: { kind: 'agent', key: `["h1","a-${key}"]`, hostId: 'h1', id: `a-${key}` }, hostId: 'h1', workspace: ws.ref, parentAgent: null,
      id: `a-${key}`, workspaceId: ws.id, provider: 'dsh', status: 'idle', backgroundWork: { count: 0 }, background: false,
      createdAt: nowIso, updatedAt: nowIso, lastActivityAt: nowIso, cwd: ws.projectRootPath, model: null, currentModeId: null, thinkingOptionId: null,
      requiresAttention: false, attentionReason: null, parentAgentId: null, labels: {}, metadata: {},
      ...agentExtra,
    });
  }
  return { hosts: [host], projects: [project], workspaces, agents };
}

function slotFixture() {
  const nowIso = new Date().toISOString();
  const hosts = [{ serverId: 'h1', label: '家-pc', status: 'online' }, { serverId: 'h2', label: '公司-pc', status: 'offline' }];
  const project = { ref: { kind: 'project', key: '["h1","p-slot"]', hostId: 'h1', id: 'p-slot' }, hostId: 'h1', displayName: '插槽项目', rootPath: '/work/slot', kind: 'git', iconRevision: null };
  const ws = {
    ref: { kind: 'workspace', key: '["h1","w-slot"]', hostId: 'h1', id: 'w-slot' }, hostId: 'h1', project: project.ref,
    pinnedAt: null, labels: [], background: false, branch: null, createdAt: nowIso, lastPromptAt: nowIso, parentAgent: null, parentWorkspace: null,
    indicator: 'running', indicatorLabel: null, id: 'w-slot', projectId: project.ref.id, projectDisplayName: project.displayName,
    projectRootPath: project.rootPath, directory: project.rootPath, projectKind: 'git', kind: 'worktree', name: 'w-slot', title: '插槽宿主工作区',
    status: 'running', statusEnteredAt: nowIso, archivingAt: null, diffStat: null, metadata: {},
  };
  const agent = {
    ref: { kind: 'agent', key: '["h1","a-slot"]', hostId: 'h1', id: 'a-slot' }, hostId: 'h1', workspace: ws.ref, parentAgent: null,
    id: 'a-slot', workspaceId: ws.id, provider: 'dsh', status: 'running', backgroundWork: { count: 0 }, background: false,
    createdAt: nowIso, updatedAt: nowIso, lastActivityAt: nowIso, title: '运行中的主会话', cwd: ws.projectRootPath, model: null, currentModeId: null,
    thinkingOptionId: null, requiresAttention: false, attentionReason: null, parentAgentId: null, labels: {}, metadata: {},
  };
  return { hosts, projects: [project], workspaces: [ws], agents: [agent] };
}

async function seedAndMount(page, data, settingsPatch = {}) {
  await page.evaluate(({ data: nextData, settingsValues }) => {
    window.fixture.seed({ hosts: nextData.hosts, projects: nextData.projects, workspaces: nextData.workspaces, agents: nextData.agents, settingsValues });
    window.fixture.mount();
  }, { data, settingsValues: { ...defaultPrefs(), ...settingsPatch } });
  await page.locator('[data-testid="host-tree-toolbar"]').waitFor({ state: 'visible' });
}

test('R165 Edge 390x844: six unified status groups render in c-27 order with new labels, green review separate from orange confirm', { timeout: 120000 }, async () => {
  const { page, errors } = await openPage();
  try {
    // Include a retired resource-bar style in the persisted old JSON: it must be ignored safely.
    await seedAndMount(page, sixStateFixture(), { viewMode: 'status', mobileResourceBarStyle: 'rings' });
    await page.waitForFunction(() => {
      const labels = [...document.querySelectorAll('[role="button"]')].map((node) => node.getAttribute('aria-label') ?? '');
      return labels.some((label) => label.startsWith('切换状态 已完成'));
    });
    const report = await page.evaluate(() => {
      const buttons = [...document.querySelectorAll('[role="button"]')];
      const groups = buttons
        .map((node) => {
          const aria = node.getAttribute('aria-label') ?? '';
          if (!aria.startsWith('切换状态 ')) return null;
          const rect = node.getBoundingClientRect();
          return { aria, text: (node.textContent ?? '').replace(/\s+/g, ' ').trim(), top: rect.top, height: rect.height };
        })
        .filter(Boolean)
        .map((group) => ({
          label: group.aria.slice('切换状态 '.length).split(/[，,（(]/)[0],
          text: group.text,
          top: group.top,
          height: group.height,
        }));
      return {
        groups,
        bodyText: document.body.innerText,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
        frameWidth: document.querySelector('[data-testid="sidebar-view-frame"]').getBoundingClientRect().width,
      };
    });
    assert.equal(report.innerWidth, 390);
    assert.equal(report.innerHeight, 844);
    assert.deepEqual(report.groups.map((group) => group.label), ['待确认', '出错', '运行中', '等待中', '待查看', '已完成'], 'six unified status groups in strict c-27 priority order');
    for (const group of report.groups) {
      assert.ok(group.text.includes(group.label), `group header ${group.label} renders its Chinese label: ${group.text}`);
      assert.ok(group.height >= 28, `group header ${group.label} has a real laid-out row`);
    }
    for (let i = 1; i < report.groups.length; i += 1) assert.ok(report.groups[i].top > report.groups[i - 1].top, 'status groups are stacked top-to-bottom in priority order');
    assert.equal(report.bodyText.includes('有新结果'), false, 'legacy attention wording is gone');
    assert.equal(/空闲|失败/.test(report.bodyText), false, 'legacy idle/failed wording is gone');
    assert.ok(report.scrollWidth <= 390, `no horizontal overflow at 390px (scrollWidth=${report.scrollWidth})`);
    assert.equal(await page.locator('[data-testid="mobile-resource-bar-style-control"]').count(), 0);
    await page.screenshot({ path: join(evidenceDir, 'r165-edge-390x844-six-states.png'), fullPage: false });
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('R164 Edge 390x844: top slot renders zero/one/many contributions at the top with isolated errors and forwarded props', { timeout: 120000 }, async () => {
  const { page, errors } = await openPage();
  const slotIds = () => page.evaluate(() => [...document.querySelectorAll('[data-top-slot]')].map((node) => node.getAttribute('data-top-slot')));
  try {
    await seedAndMount(page, slotFixture());
    assert.deepEqual(await slotIds(), [], 'no registered contribution renders nothing (no placeholder, no blank row)');

    await page.evaluate(() => window.fixture.installTopSlot([{ id: 'cho:mobile-resource-bar', order: 10, text: 'CHO 资源条占位' }]));
    await page.locator('[data-top-slot="cho:mobile-resource-bar"]').waitFor({ state: 'visible' });
    assert.deepEqual(await slotIds(), ['cho:mobile-resource-bar']);
    const geometry = await page.evaluate(() => {
      const slot = document.querySelector('[data-top-slot="cho:mobile-resource-bar"]');
      const toolbar = document.querySelector('[data-testid="host-tree-toolbar"]');
      const slotRect = slot.getBoundingClientRect();
      const toolbarRect = toolbar.getBoundingClientRect();
      return {
        hosts: slot.getAttribute('data-slot-hosts'),
        compact: slot.getAttribute('data-slot-compact'),
        platform: slot.getAttribute('data-slot-platform'),
        surface0: slot.getAttribute('data-slot-surface0'),
        slotTop: slotRect.top,
        slotBottom: slotRect.bottom,
        slotHeight: slotRect.height,
        toolbarTop: toolbarRect.top,
        frameTop: document.querySelector('[data-testid="sidebar-view-frame"]').getBoundingClientRect().top,
      };
    });
    assert.equal(geometry.hosts, 'h1:家-pc:online|h2:公司-pc:offline', 'hosts are forwarded to the contribution');
    assert.equal(geometry.compact, '0');
    assert.equal(geometry.platform, 'web');
    assert.equal(geometry.surface0, '#ffffff', 'theme is forwarded');
    assert.ok(geometry.slotHeight >= 28, 'contribution has real height');
    assert.ok(geometry.slotTop >= geometry.frameTop - 1 && geometry.slotBottom <= geometry.toolbarTop + 1, 'slot is laid out at the very top, above the RWS toolbar');

    await page.evaluate(() => window.fixture.installTopSlot([
      { id: 'plugin:b', order: 20, text: 'B' },
      { id: 'plugin:a', order: 5, text: 'A' },
      { id: 'plugin:c', text: 'C' },
    ]));
    await page.locator('[data-top-slot="plugin:b"]').waitFor({ state: 'visible' });
    assert.deepEqual(await slotIds(), ['plugin:c', 'plugin:a', 'plugin:b'], 'all contributions render in registry order');
    const tops = await page.evaluate(() => ['plugin:c', 'plugin:a', 'plugin:b'].map((id) => document.querySelector(`[data-top-slot="${id}"]`).getBoundingClientRect().top));
    assert.ok(tops[0] < tops[1] && tops[1] < tops[2], 'multiple contributions stack in order');

    // One malicious plugin throws during render; its own boundary hides it while healthy siblings survive.
    await page.evaluate(() => window.fixture.installTopSlot([
      { id: 'bad:first', order: 1, throws: true },
      { id: 'good:a', order: 2, text: 'A' },
      { id: 'bad:middle', order: 3, throws: true },
      { id: 'good:b', order: 4, text: 'B' },
    ]));
    await page.locator('[data-top-slot="good:b"]').waitFor({ state: 'visible' });
    assert.deepEqual(await slotIds(), ['good:a', 'good:b'], 'throwing contributions are isolated and omitted; siblings and sidebar remain rendered');
    assert.equal(await page.locator('[data-top-slot="bad\\:first"], [data-top-slot="bad\\:middle"]').count(), 0);
    assert.equal(await page.locator('[data-testid="host-tree-toolbar"]').isVisible(), true);

    await page.evaluate(() => window.fixture.clearTopSlot());
    await page.waitForFunction(() => document.querySelectorAll('[data-top-slot]').length === 0);
    assert.deepEqual(await slotIds(), [], 'unregistering every contribution returns to null, not an empty placeholder');

    const unexpectedErrors = errors.filter((line) => !/r164 hostile contribution|The above error occurred|Consider adding an error boundary/.test(line));
    assert.deepEqual(unexpectedErrors, []);
    await page.screenshot({ path: join(evidenceDir, 'r164-edge-390x844-top-slot.png'), fullPage: false });
  } finally {
    await page.close();
  }
});
