/**
 * Real-browser UI E2E for remote-workspaces-sidebar (dispatch 82-A, G8 / L2).
 *
 * Runs the REAL sidebar view in headless Chromium/Edge with real layout
 * (getBoundingClientRect / scrollHeight / getComputedStyle) and real clicks:
 * grouping / empty-host retention / search / sort / pin / collapse, the
 * two-step archive confirmation, rapid preference clicks merged into a single
 * in-flight save, and the L2 regression (400px viewport + xxlarge text + >=4
 * host warnings must keep the confirm button fully inside the window).
 *
 * RED baseline (before the L2 fix): AnchorMenu has no maxHeight / ScrollView,
 * so the warning list pushes the bottom action row out of the 400px window.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchHeadlessBrowser } from './launch-edge.mjs';

const evidenceDir = process.env.CA_EVIDENCE_DIR?.trim() || join(tmpdir(), 'r26-82a-rws-evidence');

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

// ---------------------------------------------------------------------------
// Fixtures (same shapes as the ui-structure suite)
// ---------------------------------------------------------------------------
function makeProject(id, displayName, hostId = 'h1') {
  return {
    ref: { kind: 'project', key: `["${hostId}","${id}"]`, hostId, id },
    hostId, displayName, rootPath: `/work/${id}`, kind: 'git', iconRevision: null,
  };
}
function makeWorkspace(project, id, indicator, extra = {}) {
  return {
    ref: { kind: 'workspace', key: `["${project.hostId}","${id}"]`, hostId: project.hostId, id },
    hostId: project.hostId, project: project.ref,
    pinnedAt: null, labels: [], background: false, branch: null,
    createdAt: '2026-12-01T00:00:00Z', lastPromptAt: null,
    parentAgent: null, parentWorkspace: null,
    indicator, indicatorLabel: null,
    id, projectId: project.ref.id, projectDisplayName: project.displayName,
    projectRootPath: project.rootPath, directory: project.rootPath,
    projectKind: 'git', kind: 'worktree', name: id, title: null,
    status: indicator, statusEnteredAt: null, archivingAt: null, diffStat: null, metadata: {},
    ...extra,
  };
}
function makeAgent(workspace, id, extra = {}) {
  return {
    ref: { kind: 'agent', key: `["${workspace.hostId}","${id}"]`, hostId: workspace.hostId, id },
    hostId: workspace.hostId, workspace: workspace.ref, parentAgent: null,
    id, workspaceId: workspace.id, provider: 'default', status: 'running',
    backgroundWork: { count: 0 }, background: false,
    createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', lastActivityAt: '2026-12-01T00:00:00Z',
    title: null, cwd: '/', model: null, currentModeId: null, thinkingOptionId: null,
    requiresAttention: false, attentionReason: null, parentAgentId: null, labels: {}, metadata: {},
    ...extra,
  };
}
const defaultPrefs = (patch = {}) => ({
  viewMode: 'host', sort: 'recent', direction: 'desc', runningFirst: true,
  showBackgroundWorkspaces: false, collapsedHosts: [], collapsedProjects: [], collapsedGroups: [],
  textSize: 'auto', ...patch,
});
function baseFixture() {
  const now = Date.now();
  const p1 = makeProject('p1', '演示项目');
  const p2 = makeProject('p2', '另一个项目');
  const wsRun = makeWorkspace(p1, '运行工作区', 'running', { lastPromptAt: new Date(now - 60_000).toISOString() });
  const wsDone = makeWorkspace(p1, '完成工作区', 'done', { lastPromptAt: new Date(now - 3_600_000).toISOString() });
  const wsWait = makeWorkspace(p2, '等待工作区', 'waiting');
  return {
    hosts: [
      { serverId: 'h1', label: '主机一', status: 'online' },
      { serverId: 'h2', label: '主机二', status: 'offline' },
      { serverId: 'h3', label: '主机三', status: 'online' },
    ],
    projects: [p1, p2],
    workspaces: [wsRun, wsDone, wsWait],
    agents: [makeAgent(wsRun, 'agent-1')],
  };
}
const LONG_WARNINGS = [
  { code: 'agents.running', params: { count: 2 }, message: '仍有 2 个代理正在运行，强制归档会中止它们正在执行的回合，未保存的中间状态可能丢失。' },
  { code: 'directory.not_empty', params: { entries: 9 }, message: '这个工作区的文件夹包含 9 个条目，归档流程会把它们一并永久删除，请先确认没有需要保留的产物。' },
  { message: '进化会话正在运行：方法论同步尚未完成，强制归档将中断本次进化并丢弃未落盘的报告。', plugin: { id: 'agent-evolver', name: 'Agent Evolver' } },
  { message: '跨主机子任务仍在等待父会话结算，强制归档会让这些子任务失去归属并停留在等待状态。', plugin: { id: 'cross-host-orchestrator', name: 'Cross Host' } },
];

async function openPage(viewport = { width: 1280, height: 900 }) {
  const page = await browser.newPage({ viewport });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.setDefaultTimeout(10000);
  await page.goto(url);
  await page.waitForFunction(() => Boolean(window.fixture));
  return { page, errors };
}
async function seedAndMount(page, { prefs = defaultPrefs(), data = baseFixture() } = {}) {
  await page.evaluate(({ data, values }) => {
    window.fixture.seed({ ...data, settingsValues: values });
    window.fixture.mount();
  }, { data, values: prefs });
  await page.locator('[data-testid="sidebar-view-frame"]').waitFor({ state: 'visible' });
}
const shot = (page, name) => page.screenshot({ path: join(evidenceDir, name) });

/** Open the workspace action menu through a REAL click on the ··· trigger. */
async function openWorkspaceMenu(page, title) {
  // After pinning, the same workspace renders in both the pinned section and
  // its project section — the first trigger is the canonical one.
  await page.getByRole('button', { name: `工作区操作 ${title}`, exact: true }).first().click();
  await page.getByRole('menuitem', { name: '归档工作区', exact: true }).waitFor({ state: 'visible' });
}
/** DOM-level real click (viewport-independent) for navigating inside a short
 *  window where the OLD unbounded menu may already overflow; the L2 assertion
 *  itself still uses geometry + a physical Playwright click. */
const domClick = (page, label, role = 'button') => page.evaluate(({ label, role }) => {
  const el = [...document.querySelectorAll(`[role="${role}"]`)].find((node) => node.getAttribute('aria-label') === label);
  if (!el) throw new Error(`missing click target: ${label}`);
  el.click();
}, { label, role });
async function openArchivePanel(page, title) {
  await openWorkspaceMenu(page, title);
  await page.getByRole('menuitem', { name: '归档工作区', exact: true }).click();
  await page.getByRole('button', { name: '确认归档', exact: true }).waitFor({ state: 'visible' });
}
/** Measure the anchored menu + its confirm button relative to the viewport. */
const menuGeometry = (page, buttonLabel) => page.evaluate((label) => {
  const button = [...document.querySelectorAll('[role="button"]')].find((el) => el.getAttribute('aria-label') === label);
  if (!button) return null;
  let menu = button;
  while (menu && menu.style.position !== 'absolute') menu = menu.parentElement;
  if (!menu) return null;
  const menuRect = menu.getBoundingClientRect();
  const buttonRect = button.getBoundingClientRect();
  const scroll = menu.querySelector('[data-scrollview="true"]');
  return {
    menuTop: menuRect.top, menuBottom: menuRect.bottom, menuHeight: menuRect.height,
    menuOpacity: Number(getComputedStyle(menu).opacity),
    buttonTop: buttonRect.top, buttonBottom: buttonRect.bottom, buttonHeight: buttonRect.height,
    hasScroll: Boolean(scroll),
    scrollHeight: scroll ? scroll.scrollHeight : 0,
    scrollClientHeight: scroll ? scroll.clientHeight : 0,
  };
}, buttonLabel);

// ---------------------------------------------------------------------------
// I1 — grouping / empty hosts / search / sort / pin / collapse (real clicks)
// ---------------------------------------------------------------------------
test('I1: 多主机分组保留空主机与离线主机，等待态静态 Clock 可见', { timeout: 60000 }, async () => {
  const { page, errors } = await openPage();
  await seedAndMount(page);
  for (const label of ['主机一', '主机二', '主机三']) {
    assert.ok(await page.getByRole('button', { name: new RegExp(`^主机 ${label}`) }).isVisible(), `host header ${label} visible`);
  }
  assert.ok(await page.getByText('暂无项目', { exact: true }).isVisible(), 'online empty host keeps its group with 暂无项目');
  assert.ok(await page.getByText('主机离线', { exact: true }).isVisible(), 'offline host keeps its group with 主机离线');
  assert.ok(await page.getByText('演示项目', { exact: true }).first().isVisible());
  assert.ok(await page.getByText('运行工作区', { exact: true }).isVisible());
  assert.ok(await page.getByText('等待中', { exact: true }).first().isVisible(), 'waiting badge renders');
  assert.equal(await page.locator('[data-icon="Clock"]').count() >= 1, true, 'waiting row uses the static Clock glyph');
  await shot(page, 'i1-grouping.png');
  assert.deepEqual(errors, []);
  await page.close();
});

test('I1: 搜索过滤真实输入与清空，排序切换真实点击（最近↔名称）', { timeout: 60000 }, async () => {
  const { page, errors } = await openPage();
  await seedAndMount(page);
  const search = page.getByRole('textbox', { name: '搜索主机与工作区' });
  await search.fill('运行');
  await page.waitForFunction(() => !document.body.innerText.includes('完成工作区'));
  assert.ok(await page.getByText('运行工作区', { exact: true }).isVisible());
  assert.equal(await page.getByText('完成工作区', { exact: true }).count(), 0);
  await page.getByRole('button', { name: '清空搜索', exact: true }).click();
  await page.getByText('完成工作区', { exact: true }).waitFor({ state: 'visible' });

  const orderOf = () => page.evaluate(() => {
    const texts = [...document.querySelectorAll('[data-testid="sidebar-view-frame"] span')].map((el) => el.textContent);
    return ['运行工作区', '完成工作区'].sort((a, b) => texts.indexOf(a) - texts.indexOf(b));
  });
  assert.deepEqual(await orderOf(), ['运行工作区', '完成工作区'], 'recent desc: newer prompt first');
  // runningFirst (default on) keeps running above done regardless of sort;
  // turn it off so the name sort alone decides the order.
  await page.getByRole('button', { name: '运行优先', exact: true }).click();
  await page.getByRole('button', { name: '名称', exact: true }).click();
  await page.waitForFunction(() => {
    const texts = [...document.querySelectorAll('[data-testid="sidebar-view-frame"] span')].map((el) => el.textContent);
    return texts.indexOf('完成工作区') < texts.indexOf('运行工作区');
  });
  assert.deepEqual(await orderOf(), ['完成工作区', '运行工作区'], 'name asc flips the order');
  assert.ok(await page.evaluate(() => window.fixture.saveCalls.some((call) => call.values.sort === 'name')), 'sort preference saved');
  await page.getByRole('button', { name: '最近', exact: true }).click();
  await page.waitForFunction(() => {
    const texts = [...document.querySelectorAll('[data-testid="sidebar-view-frame"] span')].map((el) => el.textContent);
    return texts.indexOf('运行工作区') < texts.indexOf('完成工作区');
  });
  await shot(page, 'i1-search-sort.png');
  assert.deepEqual(errors, []);
  await page.close();
});

test('I1: 折叠展开与全部折叠真实点击，置顶与复制路径走真实菜单', { timeout: 60000 }, async () => {
  const { page, errors } = await openPage();
  await seedAndMount(page);
  // Collapse host one: its rows disappear; expand brings them back.
  await page.getByRole('button', { name: /^主机 主机一/ }).click();
  await page.waitForFunction(() => !document.body.innerText.includes('运行工作区'));
  await page.getByRole('button', { name: /^主机 主机一/ }).click();
  await page.getByText('运行工作区', { exact: true }).waitFor({ state: 'visible' });
  // Collapse all / expand all.
  await page.getByRole('button', { name: '全部折叠', exact: true }).click();
  await page.waitForFunction(() => !document.body.innerText.includes('运行工作区'));
  await page.getByRole('button', { name: '全部展开', exact: true }).click();
  await page.getByText('运行工作区', { exact: true }).waitFor({ state: 'visible' });

  // Pin through the real menu flow.
  await openWorkspaceMenu(page, '运行工作区');
  await page.getByRole('menuitem', { name: '置顶工作区', exact: true }).click();
  await page.getByRole('button', { name: /^切换置顶分组/ }).waitFor({ state: 'visible' });
  assert.ok(await page.evaluate(() => window.fixture.toasts.some((toast) => toast.kind === 'show' && toast.message === '已置顶')));
  // Copy path through the real menu flow.
  await openWorkspaceMenu(page, '运行工作区');
  await page.getByRole('menuitem', { name: '复制路径', exact: true }).click();
  await page.waitForFunction(() => window.fixture.copied.includes('/work/p1'));
  await shot(page, 'i1-collapse-pin.png');
  assert.deepEqual(errors, []);
  await page.close();
});

// ---------------------------------------------------------------------------
// I2 — two-step archive confirmation (real clicks + RPC force flag)
// ---------------------------------------------------------------------------
test('I2: 归档两步确认——首次无 force，宿主警告可见，强制归档第二次 force=true', { timeout: 60000 }, async () => {
  const { page, errors } = await openPage();
  await page.evaluate(() => window.fixture.setArchiveWarnings([
    { code: 'agents.running', params: { count: 1 }, message: '1 agent is still running and will be stopped.' },
    { code: 'directory.not_empty', params: { entries: 3 }, message: 'This workspace folder contains 3 items that will be permanently deleted.' },
    { message: '进化会话正在运行', plugin: { id: 'agent-evolver', name: 'Agent Evolver' } },
  ]));
  await seedAndMount(page);
  await openArchivePanel(page, '运行工作区');
  assert.ok(await page.getByText('将同时停止 1 个正在运行/等待中的代理。', { exact: true }).isVisible(), 'local live-agent hint before first attempt');
  await page.getByRole('button', { name: '确认归档', exact: true }).click();
  await page.getByText('主机阻止了本次归档：', { exact: true }).waitFor({ state: 'visible' });
  const calls = await page.evaluate(() => window.fixture.archiveCalls);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options, undefined, 'first attempt carries no force');
  // Dispatch 139 extension: host warning text goes through the display funnel —
  // unrecognized English keeps its redacted detail and gains a Chinese explanation.
  assert.ok(await page.getByText('操作失败：1 agent is still running and will be stopped.', { exact: true }).isVisible());
  assert.ok(await page.getByText('Agent Evolver：进化会话正在运行', { exact: true }).isVisible());
  assert.equal(await page.getByText('将同时停止 1 个正在运行/等待中的代理。', { exact: true }).count(), 0, 'local hint yields to host warnings');
  await shot(page, 'i2-archive-warnings.png');
  await page.getByRole('button', { name: '强制归档', exact: true }).click();
  await page.waitForFunction(() => window.fixture.archiveCalls.length === 2);
  assert.deepEqual(await page.evaluate(() => window.fixture.archiveCalls[1].options), { force: true });
  await page.waitForFunction(() => window.fixture.toasts.some((toast) => toast.kind === 'show' && toast.message === '已归档工作区'));
  await page.getByRole('button', { name: '强制归档', exact: true }).waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
  await page.close();
});

// ---------------------------------------------------------------------------
// Dispatch 139 extension — error/warning display funnel: readable Chinese, no
// private absolute path, at desktop width AND a 390px mobile width.
// ---------------------------------------------------------------------------
test('R139: 桌面宽屏归档警告携带 fs 错误与私有路径——中文分类像素可见且零路径', { timeout: 60000 }, async () => {
  const { page, errors } = await openPage();
  await page.evaluate(() => window.fixture.setArchiveWarnings([
    { code: 'fs.eacces', message: "EACCES: permission denied, open 'E:\\私有 目录\\机密 文件.mp3'" },
    { message: 'failed reading C:\\Users\\bob smith\\My Docs\\a.txt now' },
  ]));
  await seedAndMount(page);
  await openArchivePanel(page, '运行工作区');
  await page.getByRole('button', { name: '确认归档', exact: true }).click();
  await page.getByText('主机阻止了本次归档：', { exact: true }).waitFor({ state: 'visible' });
  await page.getByText('权限不足，无法读取此文件', { exact: false }).waitFor({ state: 'visible' });
  const bodyText = await page.evaluate(() => document.body.innerText);
  for (const forbidden of ['EACCES', 'E:\\', '私有 目录', '机密 文件', 'permission denied', 'bob smith', 'My Docs', 'a.txt', 'C:\\']) {
    assert.ok(!bodyText.includes(forbidden), `archive warning must not leak ${forbidden}`);
  }
  assert.ok(bodyText.includes('操作失败：'), 'unknown English warning gains the Chinese explanation');
  const rect = await page.evaluate(() => {
    const el = [...document.querySelectorAll('span')].find((n) => n.textContent.includes('权限不足，无法读取此文件'));
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { height: r.height, width: r.width };
  });
  assert.ok(rect && rect.height > 0 && rect.width > 0, `warning pixels: ${JSON.stringify(rect)}`);
  assert.deepEqual(errors, []);
  await page.close();
});

test('R139: 390 宽移除失败含空格私有路径——内联错误像素可读且零路径', { timeout: 60000 }, async () => {
  const { page, errors } = await openPage({ width: 390, height: 700 });
  await page.evaluate(() => {
    window.fixture.removeImpl = async () => { throw new Error('failed reading C:\\Users\\bob smith\\My Docs\\a.txt now'); };
  });
  await seedAndMount(page);
  await domClick(page, '项目操作 演示项目');
  await domClick(page, '移除项目', 'menuitem');
  await page.getByRole('button', { name: '确认移除', exact: true }).waitFor({ state: 'visible' });
  await domClick(page, '确认移除');
  await page.waitForFunction(() => [...document.querySelectorAll('span')].some((n) => n.textContent.includes('操作失败：')));
  const info = await page.evaluate(() => {
    const el = [...document.querySelectorAll('span')].find((n) => n.textContent.includes('操作失败：'));
    const r = el.getBoundingClientRect();
    return { text: el.textContent, height: r.height, width: r.width };
  });
  assert.ok(info.height > 0 && info.width > 0, `inline error pixels: ${JSON.stringify(info)}`);
  assert.ok(info.text.includes('[路径已隐藏]'), `path redacted: ${info.text}`);
  for (const forbidden of ['bob smith', 'My Docs', 'a.txt', 'C:\\', 'smith\\']) {
    assert.ok(!info.text.includes(forbidden), `inline error must not leak ${forbidden}`);
  }
  const toasts = await page.evaluate(() => window.fixture.toasts.filter((t) => t.kind === 'error'));
  assert.ok(toasts.some((t) => t.message.includes('操作失败：') && t.message.includes('[路径已隐藏]')), 'error toast funneled');
  assert.ok(!toasts.some((t) => /bob smith|a\.txt|C:\\/.test(t.message)), 'error toast leaks no path');
  assert.deepEqual(errors, []);
  await page.close();
});

// ---------------------------------------------------------------------------
// D144-N (dispatch 144) — shared private-text funnel at the real archive-warning
// render exit: spaced / apostrophe paths and a prefix-glued credential vanish
// while the diagnostic reason stays, at desktop width with real pixels.
// ---------------------------------------------------------------------------
test('D144-N: 归档警告含空格/撇号路径与前缀凭据——共享漏斗后原因保留、像素可见、零泄漏', { timeout: 60000 }, async () => {
  const { page, errors } = await openPage();
  await page.evaluate(() => window.fixture.setArchiveWarnings([
    { message: "custom failure at 'C:\\Users\\O'Brien\\My Docs\\annual report.txt'" },
    { message: "failed to launch C:\\Program Files (x86)\\Secret App\\bin\\run.exe now" },
    { message: "PGPASSWORD=syntheticPGPASS123 rejected by upstream proxy" },
  ]));
  await seedAndMount(page);
  await openArchivePanel(page, '运行工作区');
  await page.getByRole('button', { name: '确认归档', exact: true }).click();
  await page.getByText('主机阻止了本次归档：', { exact: true }).waitFor({ state: 'visible' });
  await page.getByText('操作失败：PGPASSWORD=[redacted] rejected by upstream proxy', { exact: true }).waitFor({ state: 'visible' });
  const bodyText = await page.evaluate(() => document.body.innerText);
  for (const marker of [
    "操作失败：custom failure at '[路径已隐藏]'",
    '操作失败：failed to launch [路径已隐藏]',
    '操作失败：PGPASSWORD=[redacted] rejected by upstream proxy',
  ]) {
    assert.ok(bodyText.includes(marker), `archive warning keeps ${marker}: ${bodyText}`);
  }
  for (const forbidden of ['Program Files', 'x86', 'Secret App', 'run.exe', "O'Brien", 'My Docs', 'annual report.txt', 'syntheticPGPASS123', 'C:\\']) {
    assert.ok(!bodyText.includes(forbidden), `archive warning must not leak ${forbidden}`);
  }
  const rect = await page.evaluate(() => {
    const el = [...document.querySelectorAll('span')].find((n) => n.textContent.includes('rejected by upstream proxy'));
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { height: r.height, width: r.width };
  });
  assert.ok(rect && rect.height > 0 && rect.width > 0, `warning pixels: ${JSON.stringify(rect)}`);
  assert.deepEqual(errors, []);
  await page.close();
});

// ---------------------------------------------------------------------------
// I3 / L2 — 400px window + xxlarge + >=4 warnings: confirm button stays inside
// ---------------------------------------------------------------------------
test('I3/L2: 400px 矮窗 xxlarge ≥4 条警告——强制归档按钮完整在窗内可点击，滚动区可触达警告', { timeout: 60000 }, async () => {
  const { page, errors } = await openPage({ width: 420, height: 400 });
  await page.evaluate((warnings) => window.fixture.setArchiveWarnings(warnings), LONG_WARNINGS);
  await seedAndMount(page, { prefs: defaultPrefs({ textSize: 'xxlarge' }) });
  // Navigate with DOM-level real clicks: in the OLD code the unbounded menu
  // can already overflow the short window before the warnings even arrive.
  await domClick(page, '工作区操作 运行工作区');
  await domClick(page, '归档工作区', 'menuitem');
  await page.getByRole('button', { name: '确认归档', exact: true }).waitFor({ state: 'visible' });
  await domClick(page, '确认归档');
  await page.getByText('主机阻止了本次归档：', { exact: true }).waitFor({ state: 'visible' });

  const geometry = await menuGeometry(page, '强制归档');
  assert.ok(geometry, 'force button and its anchored menu must exist');
  assert.equal(geometry.menuOpacity, 1, `G3-RWS-01: force-archive menu must stay visible (got opacity=${geometry.menuOpacity})`);
  assert.ok(geometry.menuTop >= 8, `menu top must stay inside the window margin (got ${geometry.menuTop})`);
  assert.ok(geometry.buttonHeight > 0, 'force button must have pixel height');
  assert.ok(geometry.buttonTop >= 0 && geometry.buttonBottom <= 400,
    `L2: force-archive button must be fully inside the 400px window: ${JSON.stringify(geometry)}`);
  assert.ok(geometry.menuBottom <= 400, `L2: menu bottom must not overflow the window: ${JSON.stringify(geometry)}`);
  await shot(page, 'i3-l2-short-window.png');

  // The warning area scrolls and the last warning is reachable.
  assert.ok(geometry.hasScroll, 'menu content must live in a scrollable area');
  assert.ok(geometry.scrollHeight > geometry.scrollClientHeight, 'four long warnings must overflow the bounded scroll area');
  await page.evaluate(() => {
    const button = [...document.querySelectorAll('[role="button"]')].find((el) => el.getAttribute('aria-label') === '强制归档');
    let menu = button;
    while (menu && menu.style.position !== 'absolute') menu = menu.parentElement;
    const scroll = menu.querySelector('[data-scrollview="true"]');
    scroll.scrollTop = scroll.scrollHeight;
  });
  const lastWarning = page.getByText('跨主机子任务仍在等待父会话结算', { exact: false });
  await lastWarning.waitFor({ state: 'visible' });
  const reach = await page.evaluate(() => {
    const button = [...document.querySelectorAll('[role="button"]')].find((el) => el.getAttribute('aria-label') === '强制归档');
    let menu = button;
    while (menu && menu.style.position !== 'absolute') menu = menu.parentElement;
    const scroll = menu.querySelector('[data-scrollview="true"]');
    const scrollRect = scroll.getBoundingClientRect();
    const spans = [...scroll.querySelectorAll('span')];
    const last = spans.find((el) => el.textContent.includes('跨主机子任务仍在等待父会话结算'));
    const rect = last.getBoundingClientRect();
    return { reachable: rect.top >= scrollRect.top - 1 && rect.bottom <= scrollRect.bottom + 1, scrollTop: scroll.scrollTop };
  });
  assert.ok(reach.reachable, `last warning reachable by scrolling: ${JSON.stringify(reach)}`);

  // Real click on the force button still works at the short viewport.
  await page.getByRole('button', { name: '强制归档', exact: true }).click();
  await page.waitForFunction(() => window.fixture.archiveCalls.length === 2 && window.fixture.archiveCalls[1].options?.force === true);
  assert.deepEqual(errors, []);
  await page.close();
});

test('I3/L2: 移除失败长诊断 + CLI 复制行——确认移除按钮在矮窗内完整可点击', { timeout: 60000 }, async () => {
  const { page, errors } = await openPage({ width: 420, height: 400 });
  const longDiagnostic = '移除失败：主机在删除项目记录时报告了一个很长的诊断信息，包含多行中文说明与后续处理建议，请刷新核对项目状态，必要时使用 CLI 删除命令手动处理，切勿重复点击造成重复请求。';
  await page.evaluate((message) => {
    window.fixture.removeImpl = async () => { throw new Error(message); };
  }, longDiagnostic);
  await seedAndMount(page, { prefs: defaultPrefs({ textSize: 'xxlarge' }) });
  await domClick(page, '项目操作 演示项目');
  await domClick(page, '移除项目', 'menuitem');
  await page.getByRole('button', { name: '确认移除', exact: true }).waitFor({ state: 'visible' });
  await domClick(page, '确认移除');
  await page.getByRole('menuitem', { name: '复制 CLI 删除命令', exact: true }).waitFor({ state: 'visible' });

  const geometry = await menuGeometry(page, '确认移除');
  assert.ok(geometry, 'confirm-remove button and its anchored menu must exist');
  assert.equal(geometry.menuOpacity, 1, `G3-RWS-01: confirm-remove menu must stay visible (got opacity=${geometry.menuOpacity})`);
  assert.ok(geometry.menuTop >= 8, `menu top inside window margin (got ${geometry.menuTop})`);
  assert.ok(geometry.buttonTop >= 0 && geometry.buttonBottom <= 400,
    `L2: confirm-remove button must be fully inside the 400px window: ${JSON.stringify(geometry)}`);
  await shot(page, 'i3-l2-remove-error.png');
  await domClick(page, '复制 CLI 删除命令', 'menuitem');
  await page.waitForFunction(() => window.fixture.copied.some((text) => text.startsWith('paseo project delete')));
  // The confirm button remains clickable for a manual retry.
  await page.getByRole('button', { name: '确认移除', exact: true }).click();
  await page.waitForFunction(() => window.fixture.removeCalls.length >= 2);
  assert.deepEqual(errors, []);
  await page.close();
});

// ---------------------------------------------------------------------------
// I5 — rapid preference clicks merge into a single in-flight save
// ---------------------------------------------------------------------------
test('I5: 偏好连续快速点击合并保存——单在途、revision 递进、最终文档正确', { timeout: 60000 }, async () => {
  const { page, errors } = await openPage();
  await seedAndMount(page);
  await page.evaluate(() => { window.fixture.saveDelayMs = 300; });
  // Three rapid real clicks (each within the 300ms save round trip):
  // 名称 → 最近 → 名称. The chip labels change with the active sort, so each
  // click re-resolves its target exactly like a user chasing the toolbar.
  await page.getByRole('button', { name: '名称', exact: true }).click();
  await page.getByRole('button', { name: '最近', exact: true }).click();
  await page.getByRole('button', { name: '名称', exact: true }).click();
  await page.waitForFunction(() => window.fixture.saveInFlight === 0 && window.fixture.saveCalls.length >= 2, null, { timeout: 8000 });
  const state = await page.evaluate(() => ({
    saveCalls: window.fixture.saveCalls.map((call) => ({ sort: call.values.sort, direction: call.values.direction, revision: call.revision })),
    inFlightMax: window.fixture.saveInFlightMax,
    finalValues: window.fixture.settings.values,
    finalRevision: window.fixture.settings.revision,
  }));
  assert.equal(state.inFlightMax, 1, 'never more than one save in flight');
  assert.equal(state.saveCalls.length, 2, 'the two later clicks merge into one following batch');
  assert.equal(state.saveCalls[0].revision, '1');
  assert.equal(state.saveCalls[1].revision, '2', 'second batch uses the revision published after the first save');
  assert.equal(state.finalValues.sort, 'name');
  assert.equal(state.finalValues.direction, 'asc');
  assert.equal(state.finalRevision, '3');
  await shot(page, 'i5-rapid-prefs.png');
  assert.deepEqual(errors, []);
  await page.close();
});

// ---------------------------------------------------------------------------
// I5 / RWS-R46-01 — the settings screen is a SECOND, unserialized writer of the
// same device document. When its save lands first, the sidebar's in-flight save
// is rejected; a click made inside that rejected round trip must survive the
// replay instead of being silently dropped from both the view and the store.
// ---------------------------------------------------------------------------
test('I5/RWS-R46-01: 设置页并发直写被拒后，往返内的折叠点击不静默丢失', { timeout: 60000 }, async () => {
  const { page, errors } = await openPage();
  await seedAndMount(page);
  await page.evaluate(() => { window.fixture.mountSettingsScreen(); });
  const backgroundSwitch = page.getByRole('switch', { name: '显示后台工作区', exact: true });
  await backgroundSwitch.waitFor({ state: 'visible' });
  await page.evaluate(() => { window.fixture.saveDelayMs = 600; });

  // 1) The settings screen starts its own save against revision '1' (no serialization).
  await backgroundSwitch.click();
  // 2) Inside that round trip the user collapses project p2 → the sidebar's save
  //    goes in flight against the SAME revision '1'.
  await page.getByRole('button', { name: /^切换.* 另一个项目/ }).click();
  // 3) And collapses host one before the sidebar save lands → queued behind it.
  await page.getByRole('button', { name: /^主机 主机一/ }).click();

  // The settings save lands first (publishes '2'), the sidebar save is rejected,
  // then the replay saves against '2' (publishes '3').
  await page.waitForFunction(
    () => window.fixture.saveInFlight === 0 && window.fixture.saveCalls.length >= 3,
    null,
    { timeout: 15000 },
  );
  const state = await page.evaluate(() => ({
    saveCalls: window.fixture.saveCalls.map((call) => ({
      revision: call.revision,
      collapsedHosts: call.values.collapsedHosts,
      collapsedProjects: call.values.collapsedProjects,
      showBackgroundWorkspaces: call.values.showBackgroundWorkspaces,
    })),
    finalValues: window.fixture.settings.values,
    finalRevision: window.fixture.settings.revision,
    toasts: window.fixture.toasts,
  }));
  const projectKey = JSON.stringify(['h1', 'p2']);
  assert.equal(state.finalValues.showBackgroundWorkspaces, true, "the concurrent writer's change is kept");
  assert.deepEqual(state.finalValues.collapsedProjects, [projectKey], 'the first click is stored');
  assert.deepEqual(state.finalValues.collapsedHosts, ['h1'], 'the click made inside the rejected round trip is stored too');
  assert.equal(state.finalRevision, '3');
  assert.equal(state.saveCalls.length, 3, 'settings write + rejected sidebar write + one replay');
  assert.deepEqual(state.saveCalls[2].collapsedHosts, ['h1'], 'the replayed document carries the queued click');
  assert.deepEqual(state.saveCalls[2].collapsedProjects, [projectKey]);
  assert.equal(state.saveCalls[2].revision, '2', 'the replay writes against the newer revision');
  assert.ok(
    !state.toasts.some((toast) => String(toast.message).includes('设置已在别处修改')),
    'the merge succeeded, so no conflict may be reported',
  );

  // Real UI consequence: expanding host one again must still honour the project
  // collapse that was clicked inside the rejected round trip.
  await page.getByRole('button', { name: /^主机 主机一/ }).click();
  await page.getByText('运行工作区', { exact: true }).waitFor({ state: 'visible' });
  assert.equal(
    await page.getByText('等待工作区', { exact: true }).isVisible(),
    false,
    'project p2 stays collapsed after its host is expanded again',
  );
  await shot(page, 'i5-rws-r46-01-concurrent-writer.png');
  assert.deepEqual(errors, []);
  await page.close();
});

// ---------------------------------------------------------------------------
// G3-RWS-01 — AnchorMenu vs faithful singleton ResizeObserver (0.22.2 contract)
// ---------------------------------------------------------------------------
test('G3-RWS-01: AnchorMenu stays visible (opacity=1) when anchor moves with unchanged size or width changes', { timeout: 60000 }, async () => {
  const { page, errors } = await openPage({ width: 420, height: 640 });
  const waitFrames = () => page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 60)))),
  );
  const readMenuState = () => page.evaluate(() => {
    const body = document.querySelector('[data-testid="anchor-menu-body"]');
    if (!body) return null;
    let menu = body;
    while (menu && menu.style.position !== 'absolute') menu = menu.parentElement;
    if (!menu) return null;
    const rect = menu.getBoundingClientRect();
    return {
      opacity: getComputedStyle(menu).opacity,
      top: rect.top,
      left: rect.left,
      width: rect.width,
      height: rect.height,
    };
  });

  // 1. Initial mount measures height via singleton ResizeObserver and becomes visible.
  await page.evaluate(() => {
    window.fixture.mountAnchorMenu({ anchor: { x: 240, y: 100, width: 22, height: 22 }, width: 184, height: 140 });
  });
  await waitFrames();
  const initial = await readMenuState();
  assert.ok(initial, 'anchor menu must mount');
  assert.equal(initial.opacity, '1', `initial menu must be visible: ${JSON.stringify(initial)}`);

  // 2. Deadlock path A: anchor moves while menu width/height stay identical —
  // singleton ResizeObserver will NOT fire again, yet menu must stay opacity:1 and reposition.
  await page.evaluate(() => {
    window.fixture.updateAnchorMenu({ anchor: { x: 240, y: 260, width: 22, height: 22 }, width: 184, height: 140 });
  });
  await waitFrames();
  const moved = await readMenuState();
  assert.ok(moved, 'anchor menu must stay mounted after move');
  assert.equal(moved.opacity, '1', `moved same-size menu must not lock at opacity:0: ${JSON.stringify(moved)}`);
  assert.ok(moved.top > initial.top + 100, `menu must reposition below new anchor (before=${initial.top}, after=${moved.top})`);

  // 3. Deadlock path B: mode switch changes width (184 -> 232) while content stays active —
  // passive useEffect must never overwrite measuredHeight back to null after ResizeObserver ran.
  await page.evaluate(() => {
    window.fixture.updateAnchorMenu({ anchor: { x: 240, y: 260, width: 22, height: 22 }, width: 232, height: 200, label: '切换后的确认内容' });
  });
  await waitFrames();
  const switched = await readMenuState();
  assert.ok(switched, 'anchor menu must stay mounted after mode switch');
  assert.equal(switched.opacity, '1', `switched menu must not lock at opacity:0: ${JSON.stringify(switched)}`);

  assert.deepEqual(errors, []);
  await page.close();
});
