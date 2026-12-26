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
  showBackgroundSessions: false, showSearchBar: false, expandedWorkspaceSessions: [], textSize: 'auto', ...patch,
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
  // R165 r3 D1/S3: feed the real official Paseo 0.22.4 statusBucket defaults
  // (zh-CN 需要输入 / en Working / en Ready to review, plus the other buckets).
  // Official locale text is host default wording, never a custom badge.
  const definitions = [
    ['confirm', '待确认工作区', 'needs_input', '需要输入', { title: '等待权限审批', status: 'running', pendingPermissions: [{ id: 'perm-1' }] }],
    ['error', '出错工作区', 'failed', '失败', { title: '未读报错会话', status: 'error', requiresAttention: true, attentionReason: 'error' }],
    ['running', '运行中工作区', 'running', 'Working', { title: '正在执行会话', status: 'running' }],
    ['waiting', '等待中工作区', 'waiting', '等待中', { title: '等待后台回调', status: 'idle', waitingOn: 2, backgroundWork: { count: 2, runningCount: 2, heartbeatCount: 0 } }],
    ['review', '待查看工作区', 'attention', 'Ready to review', { title: '主会话完成未读', status: 'idle', requiresAttention: true, attentionReason: 'finished' }],
    ['done', '已完成工作区', 'done', '已完成', { title: '已读完成会话', status: 'idle' }],
  ];
  const workspaces = [];
  const agents = [];
  for (const [key, wsTitle, indicator, indicatorLabel, agentExtra] of definitions) {
    const ws = {
      ref: { kind: 'workspace', key: `["h1","w-${key}"]`, hostId: 'h1', id: `w-${key}` }, hostId: 'h1', project: project.ref,
      pinnedAt: null, labels: [], background: false, branch: null, createdAt: nowIso, lastPromptAt: nowIso, parentAgent: null, parentWorkspace: null,
      indicator, indicatorLabel, id: `w-${key}`, projectId: project.ref.id, projectDisplayName: project.displayName,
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
  // A genuinely custom label with the same native bucket still survives as a badge.
  const customWorkspace = {
    ref: { kind: 'workspace', key: '["h1","w-custom"]', hostId: 'h1', id: 'w-custom' }, hostId: 'h1', project: project.ref,
    pinnedAt: nowIso, labels: [], background: false, branch: null, createdAt: nowIso, lastPromptAt: nowIso, parentAgent: null, parentWorkspace: null,
    indicator: 'needs_input', indicatorLabel: '待审批命令', id: 'w-custom', projectId: project.ref.id, projectDisplayName: project.displayName,
    projectRootPath: project.rootPath, directory: project.rootPath, projectKind: 'git', kind: 'worktree', name: 'w-custom', title: '自定义工作区',
    status: 'running', statusEnteredAt: nowIso, archivingAt: null, diffStat: null, metadata: {},
  };
  workspaces.push(customWorkspace);
  agents.push({
    ref: { kind: 'agent', key: '["h1","a-custom"]', hostId: 'h1', id: 'a-custom' }, hostId: 'h1', workspace: customWorkspace.ref, parentAgent: null,
    id: 'a-custom', workspaceId: customWorkspace.id, provider: 'dsh', status: 'running', backgroundWork: { count: 0 }, background: false,
    createdAt: nowIso, updatedAt: nowIso, lastActivityAt: nowIso, title: '等待审批的自定义会话', cwd: customWorkspace.projectRootPath, model: null,
    currentModeId: null, thinkingOptionId: null, requiresAttention: false, attentionReason: null, parentAgentId: null, labels: {}, metadata: {},
    pendingPermissions: [{ id: 'perm-custom' }],
  });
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
          const alert = node.querySelector('[data-icon="AlertCircle"]');
          const errorX = node.querySelector('[data-icon="X"]');
          const spinner = node.querySelector('[data-activity-indicator="true"]');
          const clock = node.querySelector('[data-icon="Clock"]');
          const check = node.querySelector('[data-icon="Check"]');
          const badge = node.querySelector('[data-testid="status-count"]');
          const badgeSpans = badge ? [...badge.querySelectorAll('span')] : [];
          const badgePaint = badge?.firstElementChild ?? badge;
          return {
            aria,
            text: (node.textContent ?? '').replace(/\s+/g, ' ').trim(),
            top: rect.top,
            height: rect.height,
            alertColor: alert ? getComputedStyle(alert).color : null,
            errorBg: errorX?.parentElement ? getComputedStyle(errorX.parentElement).backgroundColor : null,
            spinnerColor: spinner ? getComputedStyle(spinner).borderTopColor : null,
            clockColor: clock ? getComputedStyle(clock).color : null,
            checkColor: check ? getComputedStyle(check).color : null,
            checkBg: check?.parentElement ? getComputedStyle(check.parentElement).backgroundColor : null,
            badgeText: badgeSpans.map((span) => span.textContent).join(''),
            badgeColor: badgePaint ? getComputedStyle(badgePaint).color : null,
          };
        })
        .filter(Boolean)
        .map((group) => ({
          label: group.aria.slice('切换状态 '.length).split(/[，,（(]/)[0],
          text: group.text,
          top: group.top,
          height: group.height,
          alertColor: group.alertColor,
          errorBg: group.errorBg,
          spinnerColor: group.spinnerColor,
          clockColor: group.clockColor,
          checkColor: group.checkColor,
          checkBg: group.checkBg,
          badgeText: group.badgeText,
          badgeColor: group.badgeColor,
        }));
      const workspaceRows = buttons
        .filter((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开工作区 '))
        .map((node) => ({
          aria: node.getAttribute('aria-label') ?? '',
          text: (node.textContent ?? '').replace(/\s+/g, ' ').trim(),
        }));
      return {
        groups,
        workspaceRows,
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
    const LIGHT_COLORS = {
      warning: 'rgb(217, 119, 6)',
      danger: 'rgb(220, 38, 38)',
      running: 'rgb(37, 99, 235)',
      waiting: 'rgb(14, 116, 144)',
      success: 'rgb(34, 197, 94)',
      muted: 'rgb(113, 113, 122)',
      white: 'rgb(255, 255, 255)',
    };
    const groupByLabel = (label) => report.groups.find((group) => group.label === label);
    // S3: real Edge computed colors for every one of the six states (glyph + count numerator).
    assert.equal(groupByLabel('待确认').alertColor, LIGHT_COLORS.warning, 'orange needs_confirm AlertCircle uses statusWarning');
    assert.equal(groupByLabel('待确认').badgeColor, LIGHT_COLORS.warning, 'orange needs_confirm count uses statusWarning');
    assert.equal(groupByLabel('待确认').badgeText, '1/1');
    assert.equal(groupByLabel('出错').errorBg, LIGHT_COLORS.danger, 'red error filled X badge uses statusDanger');
    assert.equal(groupByLabel('出错').badgeColor, LIGHT_COLORS.danger, 'red error count uses statusDanger');
    assert.equal(groupByLabel('出错').badgeText, '1/1');
    assert.equal(groupByLabel('运行中').spinnerColor, LIGHT_COLORS.running, 'blue running spinner uses running light token');
    assert.equal(groupByLabel('运行中').badgeColor, LIGHT_COLORS.running, 'blue running count uses running light token');
    assert.equal(groupByLabel('运行中').badgeText, '1/1');
    assert.equal(groupByLabel('等待中').clockColor, LIGHT_COLORS.waiting, 'cyan waiting Clock uses waiting light token');
    assert.equal(groupByLabel('等待中').badgeColor, LIGHT_COLORS.waiting, 'cyan waiting count uses waiting light token');
    assert.equal(groupByLabel('等待中').badgeText, '1/1');
    assert.equal(groupByLabel('待查看').checkBg, LIGHT_COLORS.success, 'green needs_review filled Check badge uses statusSuccess');
    assert.equal(groupByLabel('待查看').checkColor, LIGHT_COLORS.white, 'green needs_review Check glyph is white on its green badge');
    assert.equal(groupByLabel('待查看').badgeColor, LIGHT_COLORS.success, 'green needs_review count uses statusSuccess');
    assert.equal(groupByLabel('待查看').badgeText, '1/1');
    assert.equal(groupByLabel('已完成').checkColor, LIGHT_COLORS.muted, 'grey done Check uses foregroundMuted');
    assert.equal(groupByLabel('已完成').badgeColor, LIGHT_COLORS.muted, 'grey done zero-active count uses foregroundMuted');
    assert.equal(groupByLabel('已完成').badgeText, '1');

    // S3: official Paseo 0.22.4 default indicatorLabel values never override unified row wording.
    const expectedRowWording = [
      ['待确认工作区', '待确认', '需要输入'],
      ['出错工作区', '出错', '失败'],
      ['运行中工作区', '运行中', 'Working'],
      ['等待中工作区', '等待中', '等待中'],
      ['待查看工作区', '待查看', 'Ready to review'],
      ['已完成工作区', '已完成', '已完成'],
    ];
    for (const [title, unifiedLabel, legacyHostDefault] of expectedRowWording) {
      const row = report.workspaceRows.find((candidate) => candidate.aria.startsWith(`打开工作区 ${title}，`));
      assert.ok(row, `workspace row exists: ${title}`);
      assert.ok(row.aria.startsWith(`打开工作区 ${title}，${unifiedLabel}，`), `${title}: unified ${unifiedLabel} wins over legacy host default ${legacyHostDefault}, got ${row.aria}`);
      if (legacyHostDefault !== unifiedLabel) {
        assert.equal(row.text.includes(legacyHostDefault), false, `${title}: visible row text must not render legacy default ${legacyHostDefault}, got ${row.text}`);
      }
    }
    // A real custom label is not in any default vocabulary and stays verbatim in aria + badge text.
    const customRow = report.workspaceRows.find((candidate) => candidate.aria.startsWith('打开工作区 自定义工作区，'));
    assert.ok(customRow, 'custom-label workspace row exists');
    assert.ok(customRow.aria.startsWith('打开工作区 自定义工作区，待审批命令，1 个活跃，共 1 个会话'), `genuine custom label stays in accessibilityLabel, got ${customRow.aria}`);
    assert.ok(customRow.text.includes('待审批命令'), `genuine custom label stays visible as badge text, got ${customRow.text}`);
    for (const forbidden of ['需要输入', 'Working', 'Ready to review']) {
      assert.equal(report.bodyText.includes(forbidden), false, `official Paseo default ${forbidden} never leaks into visible DOM text`);
    }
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

test('R165/S1 Edge 390x844: search bar hidden by default → real settings switch enables → typing filters → clear restores → disabling closes and clears', { timeout: 120000 }, async () => {
  const { page, errors } = await openPage();
  try {
    await seedAndMount(page, slotFixture(), { showSearchBar: false });
    const search = page.getByRole('textbox', { name: '搜索主机与工作区', exact: true });
    const workspaceRow = page.getByRole('button', { name: /^打开工作区 插槽宿主工作区，/ });
    assert.equal(await page.getByRole('textbox', { name: '搜索主机与工作区' }).count(), 0, 'default: search box renders zero nodes');
    await workspaceRow.waitFor({ state: 'visible' });

    await page.evaluate(() => { window.fixture.mountSettingsScreen(); });
    const toggle = page.getByRole('switch', { name: '显示顶部搜索框', exact: true });
    await toggle.waitFor({ state: 'visible' });
    assert.equal(await toggle.getAttribute('aria-checked'), 'false', 'settings switch starts off');
    await toggle.click();
    await search.waitFor({ state: 'visible' });
    assert.equal(await toggle.getAttribute('aria-checked'), 'true', 'settings switch reflects enabled');
    assert.equal(await page.evaluate(() => window.fixture.settings.values.showSearchBar), true, 'enabled preference is persisted through real settings save');

    const query = '绝对不存在的查询';
    await search.fill(query);
    assert.equal(await search.inputValue(), query);
    await page.waitForFunction(() => document.querySelector('[role="button"][aria-label^="打开工作区 插槽宿主工作区，"]') === null);
    assert.equal(await workspaceRow.count(), 0, 'typing filters the tree with the real search query');
    const clear = page.getByRole('button', { name: '清空搜索', exact: true });
    await clear.waitFor({ state: 'visible' });
    await clear.click();
    await page.waitForFunction(() => document.querySelector('input[aria-label="搜索主机与工作区"]')?.value === '');
    await workspaceRow.waitFor({ state: 'visible' });
    assert.equal(await page.getByRole('button', { name: '清空搜索', exact: true }).count(), 0, 'clear button disappears once the query is emptied');

    await toggle.click();
    await page.waitForFunction(() => document.querySelector('input[aria-label="搜索主机与工作区"]') === null);
    assert.equal(await workspaceRow.isVisible(), true, 'disabling search keeps the unfiltered tree');
    assert.equal(await page.evaluate(() => window.fixture.settings.values.showSearchBar), false, 'disabled preference is persisted');
    // Re-enabling starts from a fresh empty query, never a residual hidden filter.
    await toggle.click();
    await search.waitFor({ state: 'visible' });
    assert.equal(await search.inputValue(), '', 'closed search cleared residual query before reopening');
    assert.equal(await workspaceRow.isVisible(), true);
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
