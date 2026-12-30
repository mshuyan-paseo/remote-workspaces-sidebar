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
  showBackgroundSessions: false, showSearchBar: true, expandedWorkspaceSessions: [],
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

async function openPage(viewport = { width: 1280, height: 900 }, contextOptions = {}) {
  const page = await browser.newPage({ viewport, ...contextOptions });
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
  await page.getByRole('button', { name: '归档', exact: true }).waitFor({ state: 'visible' });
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

/**
 * Paseo menus are floating RN Modals, not in-flow panels: covering later list
 * rows is expected. Read the real overlay surface (opaque background, visible
 * border, viewport bounds, hit-test stacking) and the action Button's label
 * box. r6 compact confirmation buttons follow the host Button SM geometry on
 * desktop (pointer minHeight 28, paddingHorizontal 12, label 12px/500), while
 * touch keeps the user-required 44px hit height. Widths stay those of the
 * existing menus (session 244, workspace 232, project 244).
 */
const readFloatingMenuLayout = (page, buttonLabel, triggerLabel) => page.evaluate(({ buttonLabel: label, triggerLabel: trigger }) => {
  const box = (node) => {
    const r = node.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
  };
  const triggerNode = [...document.querySelectorAll('[role="button"]')].find((node) => !node.closest('[data-rn-modal]') && node.getAttribute('aria-label') === trigger);
  const button = [...document.querySelectorAll('[data-rn-modal] [role="button"]')].find((node) => node.getAttribute('aria-label') === label);
  if (!triggerNode || !button) return null;
  let menu = button;
  while (menu && menu.style.position !== 'absolute') menu = menu.parentElement;
  const text = button.querySelector('span');
  const footer = button.parentElement;
  if (!menu || !text || !footer) return null;
  const triggerRect = box(triggerNode);
  const menuRect = box(menu);
  const buttonRect = box(button);
  const buttonStyle = getComputedStyle(button);
  const textStyle = getComputedStyle(text);
  const menuCss = getComputedStyle(menu);
  const hitNode = document.elementFromPoint(buttonRect.left + buttonRect.width / 2, buttonRect.top + buttonRect.height / 2);
  return {
    trigger: { label: trigger, rect: triggerRect },
    menu: menuRect,
    footer: box(footer),
    button: buttonRect,
    text: { ...box(text), scrollWidth: text.scrollWidth, clientWidth: text.clientWidth },
    placement: menuRect.bottom <= triggerRect.top + 0.5 ? 'above' : menuRect.top >= triggerRect.bottom - 0.5 ? 'below' : 'overlaps-trigger',
    viewport: { width: window.innerWidth, height: window.innerHeight },
    hit: {
      insideButton: Boolean(hitNode && (hitNode === button || button.contains(hitNode))),
      tag: hitNode?.tagName ?? null,
      label: hitNode?.closest?.('[aria-label]')?.getAttribute('aria-label') ?? null,
    },
    menuStyle: {
      backgroundColor: menuCss.backgroundColor,
      borderTopWidth: menuCss.borderTopWidth, borderRightWidth: menuCss.borderRightWidth,
      borderBottomWidth: menuCss.borderBottomWidth, borderLeftWidth: menuCss.borderLeftWidth,
      borderTopStyle: menuCss.borderTopStyle, borderRightStyle: menuCss.borderRightStyle,
      borderBottomStyle: menuCss.borderBottomStyle, borderLeftStyle: menuCss.borderLeftStyle,
      borderTopColor: menuCss.borderTopColor, borderRightColor: menuCss.borderRightColor,
      borderBottomColor: menuCss.borderBottomColor, borderLeftColor: menuCss.borderLeftColor,
      position: menuCss.position, zIndex: menuCss.zIndex,
    },
    buttonStyle: {
      minHeight: buttonStyle.minHeight,
      paddingLeft: buttonStyle.paddingLeft, paddingRight: buttonStyle.paddingRight,
      borderLeftWidth: buttonStyle.borderLeftWidth, borderRightWidth: buttonStyle.borderRightWidth,
      borderStyle: buttonStyle.borderStyle,
      flexDirection: buttonStyle.flexDirection, alignItems: buttonStyle.alignItems, justifyContent: buttonStyle.justifyContent,
    },
    textStyle: {
      fontSize: textStyle.fontSize, fontWeight: textStyle.fontWeight, lineHeight: textStyle.lineHeight,
      whiteSpace: textStyle.whiteSpace, overflow: textStyle.overflow, overflowWrap: textStyle.overflowWrap, wordBreak: textStyle.wordBreak,
    },
  };
}, { buttonLabel, triggerLabel });

const settleFloatingMenuLayout = async (page, buttonLabel, triggerLabel) => {
  // Wait for AnchoredMenu's first ResizeObserver measurement (opacity 0→1),
  // then read after two animation frames with the overlay settled.
  await page.waitForFunction((label) => {
    const button = [...document.querySelectorAll('[data-rn-modal] [role="button"]')].find((node) => node.getAttribute('aria-label') === label);
    if (!button) return false;
    let menu = button;
    while (menu && menu.style.position !== 'absolute') menu = menu.parentElement;
    return Boolean(menu) && Number(getComputedStyle(menu).opacity) === 1;
  }, buttonLabel);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  return readFloatingMenuLayout(page, buttonLabel, triggerLabel);
};

/** Visible interactive list rows outside the modal, rounded to 0.01px. */
const listRowPositions = (page) => page.evaluate(() => [...document.querySelectorAll('[role="button"][aria-label]')]
  .filter((node) => !node.closest('[data-rn-modal]'))
  .map((node) => ({ node, rect: node.getBoundingClientRect() }))
  .filter(({ rect }) => rect.width > 0 && rect.height > 0)
  .map(({ node, rect }) => ({
    label: node.getAttribute('aria-label'),
    left: Number(rect.left.toFixed(2)), top: Number(rect.top.toFixed(2)),
    right: Number(rect.right.toFixed(2)), bottom: Number(rect.bottom.toFixed(2)),
  })));

function colorAlpha(color) {
  const match = /^rgba?\(([^)]+)\)$/.exec(color);
  if (!match) return 0;
  const parts = match[1].split(/[,\s/]+/).filter(Boolean).map(Number);
  return parts.length >= 4 ? parts[3] : 1;
}

function assertFloatingMenuLayout(geometry, context, { expectedFontSize = '12px', expectedWidth = null } = {}) {
  assert.ok(geometry, `${context}: action button, owning trigger and floating menu must exist`);
  const { menu, footer, button, text, viewport, menuStyle: ms, buttonStyle: bs, textStyle: ts, hit } = geometry;

  // Real Modal surface: opaque background, visible solid border on all sides.
  assert.equal(ms.position, 'absolute', `${context}: AnchorMenu uses its anchored absolute surface inside the host Modal portal`);
  assert.ok(colorAlpha(ms.backgroundColor) === 1,
    `${context}: floating menu needs an opaque background, got ${ms.backgroundColor}; menu=${JSON.stringify(menu)}`);
  if (expectedWidth !== null) assert.equal(menu.width, expectedWidth, `${context}: compact confirmation keeps the existing menu width ${expectedWidth}`);
  for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
    const width = Number.parseFloat(ms[`border${side}Width`]);
    const style = ms[`border${side}Style`];
    const color = ms[`border${side}Color`];
    assert.ok(width >= 1 - 0.1 && style === 'solid' && colorAlpha(color) > 0,
      `${context}: floating menu needs a visible ${side.toLowerCase()} border, got ${width}/${style}/${color}`);
  }

  // Stacking above the list: the real hit-test at the action center hits the
  // portal Button (or its label), never an underlying list row.
  assert.equal(hit.insideButton, true,
    `${context}: center of action button must be hit-testable above the list, got ${JSON.stringify(hit)}; button=${JSON.stringify(button)}`);

  // Entire overlay (including border) stays inside the visible viewport.
  assert.ok(menu.left >= -0.5 && menu.top >= -0.5 && menu.right <= viewport.width + 0.5 && menu.bottom <= viewport.height + 0.5,
    `${context}: floating menu [${menu.left},${menu.top},${menu.right},${menu.bottom}] must stay inside viewport ${viewport.width}×${viewport.height}`);
  assert.ok(footer.bottom <= menu.bottom + 0.5 && button.bottom <= menu.bottom + 0.5,
    `${context}: footer/button must remain inside the measured floating panel: footer.bottom=${footer.bottom}, button.bottom=${button.bottom}, menu.bottom=${menu.bottom}`);
  assert.ok(button.left >= menu.left - 0.5 && button.right <= menu.right + 0.5 && button.top >= menu.top - 0.5,
    `${context}: action button must be inside the floating panel: ${JSON.stringify({ menu, button })}`);

  // Real host Button SM geometry (Paseo 0.22.3 renderer module 1551 + control
  // geometry): pointer minHeight 28, paddingHorizontal spacing[3]=12, sm label 12.
  const paddingLeft = Number.parseFloat(bs.paddingLeft);
  const paddingRight = Number.parseFloat(bs.paddingRight);
  const borderLeft = Number.parseFloat(bs.borderLeftWidth);
  const borderRight = Number.parseFloat(bs.borderRightWidth);
  assert.ok(Number.parseFloat(bs.minHeight) >= 28 - 0.1, `${context}: host Button sm pointer minHeight must be >=28px, got ${bs.minHeight}`);
  assert.ok(button.height >= 28 - 0.1 && button.height <= 32, `${context}: compact desktop action height must match host Button sm (28px minimum, <=32px with growth), got ${button.height}`);
  assert.ok(paddingLeft >= 12 - 0.1 && paddingRight >= 12 - 0.1, `${context}: host Button sm horizontal padding must be >=12px each side, got ${bs.paddingLeft}/${bs.paddingRight}`);
  assert.ok(borderLeft >= 1 - 0.1 && borderRight >= 1 - 0.1 && bs.borderStyle === 'solid', `${context}: host Button 1px solid border missing: ${JSON.stringify(bs)}`);
  assert.equal(bs.flexDirection, 'row', `${context}: host Button base lays out its label in a row`);
  assert.equal(bs.alignItems, 'center');
  assert.equal(bs.justifyContent, 'center');
  assert.equal(ts.fontSize, expectedFontSize, `${context}: compact Button label uses host sm 12px at default (scales up with larger text preferences)`);
  assert.equal(ts.fontWeight, '500', `${context}: host Button label uses theme.fontWeight.medium=500`);
  assert.ok(ts.whiteSpace !== 'nowrap', `${context}: label must not force nowrap, got ${ts.whiteSpace}`);

  // Text stays inside the Button content box: never over padding/border or
  // past the colored background; no horizontal glyph overflow.
  const contentLeft = button.left + borderLeft + paddingLeft;
  const contentRight = button.right - borderRight - paddingRight;
  assert.ok(text.left >= contentLeft - 0.75 && text.right <= contentRight + 0.75,
    `${context}: label box [${text.left},${text.right}] must stay inside Button content box [${contentLeft},${contentRight}] (button [${button.left},${button.right}], padding ${paddingLeft}/${paddingRight})`);
  assert.ok(text.top >= button.top - 0.5 && text.bottom <= button.bottom + 0.5,
    `${context}: label vertical box [${text.top},${text.bottom}] must stay inside button [${button.top},${button.bottom}]`);
  assert.ok(text.scrollWidth <= Math.ceil(text.width) + 1, `${context}: label glyphs must not overflow horizontally: scrollWidth=${text.scrollWidth}, width=${text.width}`);
}

/** Read visible body texts + button labels inside the active anchored portal. */
async function readConfirmationCopy(page, confirmLabel) {
  await page.getByRole('button', { name: confirmLabel, exact: true }).waitFor({ state: 'visible' });
  await settleFrames(page);
  return page.evaluate((label) => {
    const button = [...document.querySelectorAll('[data-rn-modal] [role="button"]')].find((node) => node.getAttribute('aria-label') === label);
    let menu = button;
    while (menu && menu.style.position !== 'absolute') menu = menu.parentElement;
    const visible = (node) => { const r = node.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const read = (span) => {
      const css = getComputedStyle(span);
      const r = span.getBoundingClientRect();
      return {
        text: span.textContent, top: Number(r.top.toFixed(2)), bottom: Number(r.bottom.toFixed(2)),
        width: Number(r.width.toFixed(2)), height: Number(r.height.toFixed(2)),
        lineHeight: css.lineHeight === 'normal' ? null : Number.parseFloat(css.lineHeight),
        overflow: css.overflow, textOverflow: css.textOverflow, whiteSpace: css.whiteSpace,
        scrollWidth: span.scrollWidth, clientWidth: span.clientWidth, color: css.color, fontWeight: css.fontWeight,
      };
    };
    const spans = [...menu.querySelectorAll('span')].filter(visible);
    return {
      menuWidth: menu.getBoundingClientRect().width,
      body: spans.filter((span) => !span.closest('[role="button"]')).map(read),
      buttons: [...menu.querySelectorAll('[role="button"]')].filter(visible).map((node) => ({ label: node.getAttribute('aria-label'), box: { width: node.getBoundingClientRect().width, height: node.getBoundingClientRect().height }, text: read(node.querySelector('span')) })),
      menuBackground: getComputedStyle(menu).backgroundColor,
    };
  }, confirmLabel);
}

function assertCompactConfirmationCopy(copy, { title, description = null, confirm = '归档', width, context }) {
  const expected = description === null ? [title] : [title, description];
  assert.deepEqual(copy.body.map((entry) => entry.text), expected, `${context}: only the compact title and needed one-line consequence are shown`);
  assert.deepEqual(copy.buttons.map((entry) => entry.label), ['取消', confirm], `${context}: short cancel/confirm button labels`);
  assert.equal(copy.menuWidth, width, `${context}: keep the existing menu width ${width}`);
  const [titleBox] = copy.body;
  assert.equal(titleBox.overflow, 'hidden', `${context}: title is a single truncated line`);
  assert.ok(titleBox.height <= (titleBox.lineHeight ?? titleBox.height) + 1, `${context}: title occupies one line (${titleBox.height}px)`);
  if (copy.body[1]) {
    const detail = copy.body[1];
    assert.ok(detail.lineHeight !== null && detail.height <= detail.lineHeight + 1,
      `${context}: consequence must stay on one line at width ${width}: height=${detail.height}, lineHeight=${detail.lineHeight}, text=${detail.text}`);
    assert.ok(detail.scrollWidth <= detail.clientWidth + 1,
      `${context}: one-line consequence must not be clipped: scrollWidth=${detail.scrollWidth}, clientWidth=${detail.clientWidth}, text=${detail.text}`);
    assert.ok(detail.top - titleBox.bottom <= 8, `${context}: title/description spacing is compact (${detail.top - titleBox.bottom}px)`);
  }
  for (const button of copy.buttons) {
    assert.ok(button.box.width > 0 && button.box.height >= 28 && button.box.height <= 32, `${context}: button ${button.label} uses the compact host SM height (${button.box.height}px)`);
    assert.ok(button.text.width > 0 && button.text.scrollWidth <= Math.ceil(button.text.width) + 1, `${context}: button text ${button.label} must not overflow its measured text line`);
  }
  // The default desktop assertion is one compact line + optional one line + footer;
  // there must be no large blank area inside a short confirmation.
  assert.ok(copy.body[copy.body.length - 1].bottom - titleBox.top <= 58,
    `${context}: body content must be tight (${copy.body[copy.body.length - 1].bottom - titleBox.top}px for ${copy.body.length} lines)`);
}

const settleFrames = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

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
  // R160: the default 等待中 text badge is removed from the workspace row; the
  // native waiting indicator still renders its static Clock glyph and the
  // accessible name still reads 等待中.
  assert.equal(await page.getByText('等待中', { exact: true }).count(), 0, 'R160: no default waiting text badge is rendered on the workspace row');
  assert.equal(await page.locator('[data-icon="Clock"]').count() >= 1, true, 'waiting row uses the static Clock glyph');
  assert.equal(await page.getByRole('button', { name: '打开工作区 等待工作区，等待中', exact: true }).count(), 1, 'native waiting state remains in the accessible name even though the default badge text is gone');
  await shot(page, 'i1-grouping.png');
  assert.deepEqual(errors, []);
  await page.close();
});

// ---------------------------------------------------------------------------
// R47 follow-up (master review): geometry derived from the real workspace row,
// reserved arrow slot, archive cascade counts, expanded-key hygiene.
// ---------------------------------------------------------------------------
test('R47 follow-up: arrow-less workspace keeps its reserved slot and full-row click area in host/status/pinned views', { timeout: 120000 }, async () => {
  const { page, errors } = await openPage({ width: 1280, height: 900 });
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const p1 = makeProject('p1', '对齐项目');
  const pinnedWith = makeWorkspace(p1, 'w-pin-with', 'running', { title: '置顶有会话', pinnedAt: nowIso, lastPromptAt: nowIso });
  const pinnedWithout = makeWorkspace(p1, 'w-pin-empty', 'done', { title: '置顶无会话', pinnedAt: nowIso });
  const waitingWith = makeWorkspace(p1, 'w-wait-with', 'waiting', { title: '等待有会话', lastActivityAt: nowIso });
  const waitingWithout = makeWorkspace(p1, 'w-wait-empty', 'waiting', { title: '等待无会话', lastActivityAt: nowIso });
  const pinAgent = makeAgent(pinnedWith, 'pin-1', { title: '置顶唯一会话', status: 'running', lastActivityAt: nowIso });
  const runningParent = makeAgent(waitingWith, 'align-parent', { title: '对齐父会话', status: 'running', lastActivityAt: nowIso });
  const doneChild = makeAgent(waitingWith, 'align-idle-child', { title: '官方空闲子会话', status: 'idle', parentAgent: runningParent.ref, lastActivityAt: nowIso });
  await seedAndMount(page, {
    data: {
      hosts: [{ serverId: 'h1', label: '主机一', status: 'online' }],
      projects: [p1],
      workspaces: [pinnedWith, pinnedWithout, waitingWith, waitingWithout],
      agents: [pinAgent, runningParent, doneChild],
    },
  });
  const workspaceGeometry = (title) => page.evaluate((target) => {
    const button = [...document.querySelectorAll('[role="button"]')].find((node) => (node.getAttribute('aria-label') ?? '').startsWith(`打开工作区 ${target}，`));
    if (!button) return null;
    const titleNode = [...button.querySelectorAll('span')].find((node) => node.textContent === target);
    const rect = button.getBoundingClientRect();
    const iconRect = button.firstElementChild.getBoundingClientRect();
    const titleRect = titleNode.getBoundingClientRect();
    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, iconLeft: iconRect.left, titleLeft: titleRect.left, titleWidth: titleRect.width };
  }, title);

  for (const viewMode of ['host', 'status']) {
    if (viewMode === 'status') {
      await page.getByRole('button', { name: '按状态', exact: true }).click();
      await page.getByRole('button', { name: /^切换状态 等待中/ }).first().waitFor({ state: 'visible' });
    }
    const withArrow = await workspaceGeometry('等待有会话');
    const withoutArrow = await workspaceGeometry('等待无会话');
    assert.ok(withArrow && withoutArrow, `${viewMode}: both workspaces render`);
    assert.equal(await page.getByRole('button', { name: '展开会话 等待有会话', exact: true }).count(), 1, `${viewMode}: official running row gives the workspace an arrow`);
    assert.equal(await page.getByRole('button', { name: '展开会话 等待无会话', exact: true }).count(), 0, `${viewMode}: no listable official session means no arrow/blank row`);
    assert.equal(await page.getByRole('button', { name: '展开会话 置顶无会话', exact: true }).count(), 0);
    assert.ok(Math.abs(withoutArrow.iconLeft - withArrow.iconLeft) <= 1, `${viewMode}: arrow-less workspace keeps the same icon slot`);
    assert.ok(Math.abs(withoutArrow.titleLeft - withArrow.titleLeft) <= 1, `${viewMode}: title never jumps when the arrow is absent`);
    // The reserved arrow region belongs to the workspace action and opens it.
    const before = await page.evaluate(() => window.fixture.openedWorkspaces.length);
    await page.mouse.click((withoutArrow.left + withoutArrow.iconLeft) / 2, (withoutArrow.top + withoutArrow.bottom) / 2);
    await page.waitForFunction((count) => window.fixture.openedWorkspaces.length > count, before);
    const opened = await page.evaluate(() => window.fixture.openedWorkspaces[window.fixture.openedWorkspaces.length - 1]);
    assert.equal(opened.id, 'w-wait-empty', `${viewMode}: reserved arrow zone clicks the workspace, not a session toggle`);
  }
  // Pinned section preserves the same title/icon slot pair without drawing an arrow for an all-done workspace.
  const pinWith = await workspaceGeometry('置顶有会话');
  const pinWithout = await workspaceGeometry('置顶无会话');
  assert.ok(pinWith && pinWithout);
  assert.equal(await page.getByRole('button', { name: '展开会话 置顶无会话', exact: true }).count(), 0);
  assert.ok(Math.abs(pinWithout.iconLeft - pinWith.iconLeft) <= 1);
  assert.ok(Math.abs(pinWithout.titleLeft - pinWith.titleLeft) <= 1);
  await page.getByRole('button', { name: '按状态', exact: true }).click();
  await page.getByRole('button', { name: '按主机', exact: true }).click();
  await page.getByRole('button', { name: '展开会话 等待有会话', exact: true }).click();
  await sessionRow(page, '对齐父会话').waitFor({ state: 'visible' });
  assert.equal(await sessionRow(page, '官方空闲子会话').count(), 0, 'official done child is not rendered under the listed running parent');
  await shot(page, 'r47-r2-alignment-host.png');
  assert.deepEqual(errors, []);
  await page.close();
});
test('R47: 归档父会话确认框写明一并归档与运行中子会话数，含隐藏后台并披露跨主机', { timeout: 120000 }, async () => {
  const { page, errors } = await openPage({ width: 1280, height: 900 });
  const nowIso = new Date().toISOString();
  const p1 = makeProject('p1', '级联项目');
  const p2 = makeProject('p2', '远端项目', 'h2');
  const cascadeWs = makeWorkspace(p1, 'w-cascade', 'running', { title: '级联工作区', lastPromptAt: nowIso });
  const otherWs = makeWorkspace(p1, 'w-other', 'done', { title: '同主机其他工作区' });
  const remoteWs = makeWorkspace(p2, 'w-remote-cascade', 'done', { title: '远端工作区' });
  // Official attention (finished, unread) keeps this raw-idle parent listed; its
  // running grandchildren are never used to synthesize a waiting parent anymore.
  const parent = makeAgent(cascadeWs, 'cascade-parent', { title: '父编排会话', status: 'idle', requiresAttention: true, attentionReason: 'finished', lastActivityAt: nowIso });
  const runningChild = makeAgent(cascadeWs, 'cascade-running', { title: '运行中的子会话', status: 'running', parentAgent: parent.ref, lastActivityAt: nowIso });
  const idleChild = makeAgent(cascadeWs, 'cascade-idle', { title: '空闲的子会话', status: 'idle', parentAgent: parent.ref, lastActivityAt: nowIso });
  const backgroundChild = makeAgent(cascadeWs, 'cascade-bg', { title: '后台运行的子会话', status: 'running', background: true, parentAgent: parent.ref, lastActivityAt: nowIso });
  const openTabChild = makeAgent(cascadeWs, 'cascade-open-tab', { title: '固定标签页的子会话', status: 'running', parentAgent: parent.ref, labels: { 'paseo.open-agent-tab.client-x': 'true' }, lastActivityAt: nowIso });
  const openTabGrandchild = makeAgent(cascadeWs, 'cascade-open-tab-child', { title: '固定标签页子会话的下级', status: 'idle', parentAgent: openTabChild.ref, lastActivityAt: nowIso });
  const grandchild = makeAgent(cascadeWs, 'cascade-grandchild', { title: '运行中的孙会话', status: 'running', parentAgent: runningChild.ref, lastActivityAt: nowIso });
  const otherWorkspaceChild = makeAgent(otherWs, 'cascade-other-ws', { title: '跨工作区子会话', status: 'running', parentAgent: parent.ref, lastActivityAt: nowIso });
  const otherWorkspaceGrandchild = makeAgent(otherWs, 'cascade-other-ws-child', { title: '跨工作区子会话的下级', status: 'running', parentAgent: otherWorkspaceChild.ref, lastActivityAt: nowIso });
  const crossHostChild = makeAgent(remoteWs, 'cascade-cross-host', { title: '跨主机子会话', status: 'running', parentAgent: parent.ref, lastActivityAt: nowIso });
  const detachedHandoff = makeAgent(cascadeWs, 'cascade-detached', { title: '已分离交接会话', status: 'running', parentAgent: null, lastActivityAt: nowIso });
  await seedAndMount(page, {
    data: {
      hosts: [{ serverId: 'h1', label: '主机一', status: 'online' }, { serverId: 'h2', label: '主机二', status: 'online' }],
      projects: [p1, p2],
      workspaces: [cascadeWs, otherWs, remoteWs],
      agents: [parent, runningChild, idleChild, backgroundChild, openTabChild, openTabGrandchild, grandchild, otherWorkspaceChild, otherWorkspaceGrandchild, crossHostChild, detachedHandoff],
    },
  });
  // Parent, workspace and every child are still collapsed; the background child is not rendered at all.
  assert.equal(await page.getByText('后台运行的子会话', { exact: true }).count(), 0);
  assert.equal(await sessionRow(page, '父编排会话').count(), 0);
  await page.getByRole('button', { name: '展开会话 级联工作区', exact: true }).click();
  await sessionRow(page, '父编排会话').waitFor({ state: 'visible' });
  assert.equal(await page.getByText('后台运行的子会话', { exact: true }).count(), 0, 'background child stays hidden under the default preference');
  const rowsBeforeMenu = await listRowPositions(page);
  await page.getByRole('button', { name: '会话操作 父编排会话', exact: true }).click();
  await page.getByRole('menuitem', { name: '归档会话', exact: true }).click();
  await page.getByText('归档「父编排会话」？', { exact: true }).waitFor({ state: 'visible' });
  assert.ok(await page.getByText('连同 4 个子会话，3 个运行中将中断', { exact: true }).isVisible(), 'hidden, collapsed, grandchild and background children are still counted accurately from the full snapshot');
  const cascadeMenuText = await page.evaluate(() => document.querySelector('[data-rn-modal]').innerText);
  for (const removed of ['另有', '跨主机子会话未计入', '会保留并脱离', '归档后将从侧边栏隐藏']) assert.equal(cascadeMenuText.includes(removed), false, `compact cascade copy never shows ${removed}`);
  assert.equal(await page.getByRole('button', { name: '归档', exact: true }).count(), 1, 'running descendants upgrade the confirm action to an explicit interruption');
  assert.equal(await page.evaluate(() => window.fixture.agentArchiveCalls.length), 0);
  const rowsWhileMenu = await listRowPositions(page);
  assert.deepEqual(rowsWhileMenu, rowsBeforeMenu, 'opening the floating archive confirmation must not move any underlying list row');
  assertFloatingMenuLayout(
    await settleFloatingMenuLayout(page, '归档', '会话操作 父编排会话'),
    '父编排会话级联归档确认（主控截图原始场景）',
  );
  await shot(page, 'r47-r3-archive-cascade-confirm.png');
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await page.getByText('归档「父编排会话」？', { exact: true }).waitFor({ state: 'detached' });
  await settleFrames(page);
  assert.deepEqual(await listRowPositions(page), rowsBeforeMenu, 'closing the floating confirmation restores identical list row positions');
  assert.equal(await page.evaluate(() => window.fixture.agentArchiveCalls.length), 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('R47: 展开键随已就绪主机的保存清理，离线与未就绪主机的键保留', { timeout: 120000 }, async () => {
  const { page, errors } = await openPage({ width: 1280, height: 900 });
  const nowIso = new Date().toISOString();
  const p1 = makeProject('p1', '主机一项目');
  const p2 = makeProject('p2', '主机二项目', 'h2');
  const keepWs = makeWorkspace(p1, 'w-keep', 'done', { title: '保留的展开工作区' });
  const dropWs = makeWorkspace(p1, 'w-drop', 'done', { title: '将被删除的工作区' });
  const offlineWs = makeWorkspace(p2, 'w-offline', 'done', { title: '离线主机工作区' });
  // Official non-done rows keep these saved expansion states observable.
  const keepAgent = makeAgent(keepWs, 'keep-agent', { title: '保留会话', status: 'running', lastActivityAt: nowIso });
  const dropAgent = makeAgent(dropWs, 'drop-agent', { title: '待删会话', status: 'running', lastActivityAt: nowIso });
  const offlineAgent = makeAgent(offlineWs, 'offline-agent', { title: '离线会话', status: 'running', lastActivityAt: nowIso });
  const loadingKey = JSON.stringify(['h_load', 'w-old']);
  const initialExpanded = [keepWs.ref.key, dropWs.ref.key, offlineWs.ref.key, loadingKey];
  await seedAndMount(page, {
    prefs: defaultPrefs({ expandedWorkspaceSessions: initialExpanded }),
    data: {
      hosts: [
        { serverId: 'h1', label: '主机一', status: 'online' },
        { serverId: 'h2', label: '主机二', status: 'offline' },
        { serverId: 'h_load', label: '加载中主机', status: 'online' },
      ],
      projects: [p1, p2],
      workspaces: [keepWs, dropWs, offlineWs],
      agents: [keepAgent, dropAgent, offlineAgent],
    },
  });
  await sessionRow(page, '待删会话').waitFor({ state: 'visible' });
  assert.deepEqual(await page.evaluate(() => window.fixture.settings.values.expandedWorkspaceSessions), initialExpanded);

  // Remove a workspace on the ready online host. The next ordinary preference save prunes its expansion key.
  await page.evaluate((dropKey) => {
    const controls = window.fixture;
    controls.seed({
      workspaces: controls.workspaces.filter((ws) => ws.ref.key !== dropKey),
      agents: controls.agents.filter((agent) => agent.workspace?.key !== dropKey),
    });
  }, dropWs.ref.key);
  await page.getByText('将被删除的工作区', { exact: true }).waitFor({ state: 'detached' });
  const savesBefore = await page.evaluate(() => window.fixture.saveCalls.length);
  await page.getByRole('button', { name: '名称', exact: true }).click();
  await page.waitForFunction((count) => window.fixture.saveCalls.length > count && !window.fixture.settings.values.expandedWorkspaceSessions.includes('["h1","w-drop"]'), savesBefore);
  assert.deepEqual(await page.evaluate(() => window.fixture.settings.values.expandedWorkspaceSessions), [keepWs.ref.key, offlineWs.ref.key, loadingKey], 'only the stale key of the ready host is pruned; offline and not-yet-loaded hosts keep theirs');
  assert.ok(await sessionRow(page, '离线会话').isVisible(), 'offline host expansion state is still in effect');

  // Now remove the last workspace on h1 while h1 is offline: its key must survive, as must the loading host key.
  await page.evaluate(({ keepKey, dropKey }) => {
    const controls = window.fixture;
    controls.seed({
      hosts: controls.hosts.map((host) => host.serverId === 'h1' ? { ...host, status: 'offline' } : host),
      workspaces: controls.workspaces.filter((ws) => ws.ref.key !== keepKey),
      agents: controls.agents.filter((agent) => agent.workspace?.key !== keepKey),
    });
    void dropKey;
  }, { keepKey: keepWs.ref.key, dropKey: dropWs.ref.key });
  await page.getByText('保留的展开工作区', { exact: true }).waitFor({ state: 'detached' });
  const savesBeforeOffline = await page.evaluate(() => window.fixture.saveCalls.length);
  await page.getByRole('button', { name: '最近', exact: true }).click();
  await page.waitForFunction((count) => window.fixture.saveCalls.length > count, savesBeforeOffline);
  const afterOfflineSave = await page.evaluate(() => window.fixture.settings.values.expandedWorkspaceSessions);
  assert.ok(afterOfflineSave.includes(keepWs.ref.key), 'a host that went offline keeps its expansion key even after its last workspace disappears');
  assert.ok(afterOfflineSave.includes(offlineWs.ref.key), 'an already-offline host always keeps its expansion key');
  assert.ok(afterOfflineSave.includes(loadingKey), 'an online host whose workspace inventory has not arrived keeps persisted expansion keys');
  await shot(page, 'r47-r2-expanded-key-hygiene.png');
  assert.deepEqual(errors, []);
  await page.close();
});

// ---------------------------------------------------------------------------
// R47 (dispatch 153) — sessions under the workspace row.
// ---------------------------------------------------------------------------
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sessionRow = (page, title) => page.getByRole('button', { name: new RegExp(`^打开会话 ${escapeRe(title)}，`) }).first();
const sessionTitlesInOrder = (page) => page.evaluate(() =>
  [...document.querySelectorAll('[role="button"]')]
    .map((node) => node.getAttribute('aria-label') ?? '')
    .filter((label) => label.startsWith('打开会话 '))
    .map((label) => label.slice('打开会话 '.length).split('，')[0]),
);
const sessionOpenCount = (page) => page.locator('[role="button"][aria-label^="打开会话 "]').count();
const workspaceOpenCount = (page) => page.locator('[role="button"][aria-label^="打开工作区 "]').count();
const mountSettings = async (page) => {
  await page.evaluate(() => { window.fixture.mountSettingsScreen(); });
  await page.getByRole('switch', { name: '显示后台会话', exact: true }).waitFor({ state: 'visible' });
};
const lastSaved = (page) => page.evaluate(() => {
  const calls = window.fixture.saveCalls;
  return calls.length ? calls[calls.length - 1].values : null;
});
async function setFrameWidth(page, width) {
  await page.addStyleTag({ content: `[data-testid="sidebar-view-frame"]{width:${width}px !important}` });
}

/**
 * R160: read a workspace row's active/total badge (the same CountBadge as host
 * rows). The badge lives at the right edge of the row that owns the
 * "打开工作区 <title>，" button, after the floating menu trigger.
 */
const workspaceRowCount = (page, title) => page.evaluate((target) => {
  const button = [...document.querySelectorAll('[role="button"]')]
    .find((node) => (node.getAttribute('aria-label') ?? '').startsWith(`打开工作区 ${target}，`));
  if (!button) return null;
  const row = button.parentElement;
  const badge = row ? row.querySelector('[data-testid="workspace-session-count"]') : null;
  if (!badge) return null;
  const rect = badge.getBoundingClientRect();
  const spans = [...badge.querySelectorAll('span')];
  return {
    text: spans.map((span) => span.textContent).join(''),
    spans: spans.map((span) => {
      const css = getComputedStyle(span);
      const box = span.getBoundingClientRect();
      return {
        text: span.textContent,
        color: css.color,
        fontWeight: css.fontWeight,
        width: box.width,
        height: box.height,
        scrollWidth: span.scrollWidth,
        clientWidth: span.clientWidth,
        whiteSpace: css.whiteSpace,
      };
    }),
    left: rect.left,
    right: rect.right,
    top: rect.top,
    bottom: rect.bottom,
    width: rect.width,
    height: rect.height,
    aria: button.getAttribute('aria-label') ?? '',
  };
}, title);

const waitWorkspaceCount = (page, title, expected) => page.waitForFunction(({ target, expectedText }) => {
  const button = [...document.querySelectorAll('[role="button"]')]
    .find((node) => (node.getAttribute('aria-label') ?? '').startsWith(`打开工作区 ${target}，`));
  if (!button || !button.parentElement) return false;
  const badge = button.parentElement.querySelector('[data-testid="workspace-session-count"]');
  if (!badge) return false;
  return [...badge.querySelectorAll('span')].map((span) => span.textContent).join('') === expectedText;
}, { target: title, expectedText: expected });

/** Read the CountBadge inside a role=button header by its accessible prefix. */
const headerCount = (page, ariaPrefix, testId) => page.evaluate(({ prefix, id }) => {
  const button = [...document.querySelectorAll('[role="button"]')]
    .find((node) => (node.getAttribute('aria-label') ?? '').startsWith(prefix));
  if (!button) return null;
  const badge = button.querySelector(`[data-testid="${id}"]`);
  if (!badge) return null;
  const rect = badge.getBoundingClientRect();
  const spans = [...badge.querySelectorAll('span')];
  return {
    text: spans.map((span) => span.textContent).join(''),
    spans: spans.map((span) => ({ text: span.textContent, color: getComputedStyle(span).color, fontWeight: getComputedStyle(span).fontWeight })),
    left: rect.left,
    right: rect.right,
    width: rect.width,
    height: rect.height,
    aria: button.getAttribute('aria-label') ?? '',
  };
}, { prefix: ariaPrefix, id: testId });

const DARK_THEME = {
  colors: {
    surface0: '#111827', surface1: '#1f2937', surface2: '#374151', border: '#374151',
    foreground: '#f9fafb', foregroundMuted: '#9ca3af', accent: '#4ade80', accentForeground: '#052e16',
    statusSuccess: '#22c55e', statusWarning: '#f59e0b', statusDanger: '#f87171',
  },
  fontSize: { sm: 12, base: 14 },
};

async function applyTheme(page, themeName) {
  if (themeName !== 'dark') return;
  await page.evaluate((darkTheme) => {
    window.fixture.theme = darkTheme;
    window.fixture.frameBackground = darkTheme.colors.surface0;
    window.fixture.frameBorderColor = darkTheme.colors.border;
    document.documentElement.style.background = '#0b1220';
    document.body.style.background = '#0b1220';
  }, DARK_THEME);
}

function r47DesktopFixture() {
  const now = Date.now();
  const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  const p1 = makeProject('p1', '演示项目');
  const p2 = makeProject('p2', '远端项目', 'h2');
  const local = makeWorkspace(p1, 'w-local', 'running', { title: '桌面工作区', lastPromptAt: iso(1) });
  const remote = makeWorkspace(p2, 'w-remote', 'running', { title: '远端工作区', lastPromptAt: iso(2) });
  const run = makeAgent(local, 'a-run', { title: '正在修复登录', status: 'running', lastActivityAt: iso(2) });
  const attention = makeAgent(local, 'a-attention', {
    title: '等待授权', status: 'idle', requiresAttention: true, attentionReason: 'permission', lastActivityAt: iso(10),
  });
  // Official attention (finished unread) is listed; it is not counted in the active numerator.
  const idle = makeAgent(local, 'a-idle', { title: '空闲整理文档', status: 'idle', requiresAttention: true, attentionReason: 'finished', lastActivityAt: iso(30) });
  const closed = makeAgent(local, 'a-closed', { title: '休眠的会话', status: 'closed', lastActivityAt: iso(120) });
  const failed = makeAgent(local, 'a-error', { title: '出错的构建', status: 'error', requiresAttention: true, attentionReason: 'error', lastActivityAt: iso(180) });
  const background = makeAgent(local, 'a-bg', { title: '后台助手', status: 'running', background: true, lastActivityAt: iso(1) });
  const remoteRun = makeAgent(remote, 'b-run', { title: '远端运行任务', status: 'running', lastActivityAt: iso(3) });
  const crossChild = makeAgent(remote, 'b-cross', {
    title: '跨主机子任务', status: 'idle', requiresAttention: true, attentionReason: 'finished', parentAgent: run.ref, lastActivityAt: iso(4),
  });
  return {
    hosts: [
      { serverId: 'h1', label: '主机一', status: 'online' },
      { serverId: 'h2', label: '主机二', status: 'online' },
    ],
    projects: [p1, p2],
    workspaces: [local, remote],
    agents: [run, attention, idle, closed, failed, background, remoteRun, crossChild],
  };
}

test('R47: 桌面完整点击流——箭头只展开、点行仍打开、跨主机跳转、复制 ID、菜单范围与归档二次确认', { timeout: 90000 }, async () => {
  const { page, errors } = await openPage();
  const data = r47DesktopFixture();
  await seedAndMount(page, { data });
  const [local, remote] = data.workspaces;
  const [run, , idle] = data.agents;

  // R165: the right side is the active/total CountBadge; every non-done unified
  // state (including green needs_review) is active; only done is idle.
  const localCount = await workspaceRowCount(page, '桌面工作区');
  assert.equal(localCount?.text, '4/5', 'local count: needs_confirm + error + running + needs_review = 4 active of 5 visible (hidden background helper excluded)');
  const remoteCount = await workspaceRowCount(page, '远端工作区');
  assert.equal(remoteCount?.text, '1/1', 'R72: remote count includes only its own top-level running session; the cross-host child adds neither active nor total');
  assert.equal(await page.getByText(/个会话 · .*运行中/).count(), 0, 'the old second-line summary text is gone');
  assert.equal(await sessionOpenCount(page), 0, 'every workspace starts collapsed without rendering session rows');
  assert.ok(await page.getByText('后台助手', { exact: true }).count() === 0, 'background sessions are hidden by default');

  // Clicking the workspace row still opens the workspace.
  await page.getByRole('button', { name: /^打开工作区 桌面工作区，/ }).click();
  let opened = await page.evaluate(() => window.fixture.openedWorkspaces.map((ref) => ref.key));
  assert.deepEqual(opened, [local.ref.key]);
  assert.equal(await sessionOpenCount(page), 0, 'opening a workspace never expands its sessions');

  // Clicking the arrow only expands and persists the expanded key.
  await page.getByRole('button', { name: '展开会话 桌面工作区', exact: true }).click();
  await sessionRow(page, '等待授权').waitFor({ state: 'visible' });
  opened = await page.evaluate(() => window.fixture.openedWorkspaces.map((ref) => ref.key));
  assert.deepEqual(opened, [local.ref.key], 'the arrow click did not open the workspace');
  assert.equal(await page.getByRole('button', { name: '折叠会话 桌面工作区', exact: true }).count(), 1);
  assert.deepEqual(await sessionTitlesInOrder(page), [
    '等待授权', '出错的构建', '正在修复登录', '空闲整理文档',
  ], 'official priority needs_input, failed, running, attention; closed done row is omitted');
  const savedAfterExpand = await lastSaved(page);
  assert.deepEqual(savedAfterExpand.expandedWorkspaceSessions, [local.ref.key]);
  assert.equal(savedAfterExpand.showBackgroundSessions, false);
  assert.equal(await page.getByText('后台助手', { exact: true }).count(), 0);

  // Row visuals: icons for every state, closed uses the neutral idle circle.
  const iconInfo = async (title) => sessionRow(page, title).evaluate((row) => ({
    icons: [...row.querySelectorAll('[data-icon]')].map((node) => node.getAttribute('data-icon')),
    spinner: row.querySelectorAll('[data-activity-indicator="true"]').length,
    text: row.innerText,
    label: row.getAttribute('aria-label') ?? '',
  }));
  const runningInfo = await iconInfo('正在修复登录');
  assert.equal(runningInfo.spinner, 1, 'running row uses the live spinner');
  assert.ok((await iconInfo('等待授权')).icons.includes('AlertCircle'), 'needs-attention row uses the warning glyph');
  assert.ok((await iconInfo('出错的构建')).icons.includes('X'), 'error row uses the danger glyph');
  assert.equal(await sessionRow(page, '休眠的会话').count(), 0, 'closed is official done and not rendered in the expanded list');
  const unreadInfo = await iconInfo('空闲整理文档');
  assert.ok(unreadInfo.label.includes('，待查看，'), 'unread finished main row uses the unified green needs_review label 待查看');
  assert.equal(unreadInfo.spinner, 0);
  assert.ok(unreadInfo.text.includes('前'), 'listed row shows relative time');

  // Same-host menu: open, copy id, archive only — no rename, no interrupt.
  const openMenu = async (title) => {
    await page.getByRole('button', { name: `会话操作 ${title}`, exact: true }).first().click();
    await page.getByRole('menuitem', { name: '打开', exact: true }).waitFor({ state: 'visible' });
  };
  await openMenu('正在修复登录');
  const menuItems = await page.getByRole('menuitem').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')));
  assert.deepEqual(menuItems, ['打开', '复制会话 ID', '重命名', '归档会话'], 'session menu places rename after copy ID and before the divider/archive');
  assert.equal(await page.getByRole('menuitem', { name: /中断/ }).count(), 0);
  await page.getByRole('menuitem', { name: '复制会话 ID', exact: true }).click();
  await page.waitForFunction(() => window.fixture.copied.includes('a-run'));
  await page.waitForFunction(() => window.fixture.toasts.some((toast) => toast.kind === 'show' && toast.message === '已复制会话 ID'));
  await page.getByRole('menuitem', { name: '打开', exact: true }).waitFor({ state: 'detached' });

  await openMenu('正在修复登录');
  await page.getByRole('menuitem', { name: '打开', exact: true }).click();
  await page.waitForFunction(() => window.fixture.openedAgents.some((ref) => ref.key === '["h1","a-run"]'));
  await page.getByRole('menuitem', { name: '打开', exact: true }).waitFor({ state: 'detached' });

  // Running archive: explicit interruption warning + second confirmation; cancel sends nothing.
  await openMenu('正在修复登录');
  await page.getByRole('menuitem', { name: '归档会话', exact: true }).click();
  await page.getByText('归档「正在修复登录」？', { exact: true }).waitFor({ state: 'visible' });
  assert.ok(await page.getByText('正在运行，将中断', { exact: true }).isVisible(), 'a running leaf states only its own interruption consequence; cross-host rows are never local cascade work');
  assert.equal(await page.getByText(/将一并归档|跨主机子会话未计入|另有 \d+ 个子会话/).count(), 0, 'removed verbose cross-host/zero-count archive paragraphs are absent (the r9-ui-fix hidden-idle hint is a separate legitimate workspace notice)');
  assert.equal(await page.getByRole('button', { name: '归档', exact: true }).count(), 1);
  assert.equal(await page.evaluate(() => window.fixture.agentArchiveCalls.length), 0, 'opening the confirm panel sends nothing');
  await shot(page, 'r47-desktop-running-archive-confirm.png');
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await page.getByText('归档「正在修复登录」？', { exact: true }).waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => window.fixture.agentArchiveCalls.length), 0);
  assert.ok(await sessionRow(page, '正在修复登录').isVisible());

  // Idle archive: normal confirmation, one call, row disappears and the summary drops.
  await openMenu('空闲整理文档');
  await page.getByRole('menuitem', { name: '归档会话', exact: true }).click();
  await page.getByText('归档「空闲整理文档」？', { exact: true }).waitFor({ state: 'visible' });
  assert.equal(await page.getByText('正在运行，将中断', { exact: true }).count(), 0, 'idle leaf shows title + buttons only');
  assert.equal(await page.getByRole('button', { name: '归档', exact: true }).count(), 1);
  await page.getByRole('button', { name: '归档', exact: true }).click();
  await page.waitForFunction(() => window.fixture.agentArchiveCalls.length === 1);
  assert.equal(await page.evaluate(() => window.fixture.agentArchiveCalls[0].id), 'a-idle');
  await sessionRow(page, '空闲整理文档').waitFor({ state: 'detached' });
  await page.waitForFunction(() => window.fixture.toasts.some((toast) => toast.kind === 'show' && toast.message === '已归档会话'));
  await waitWorkspaceCount(page, '桌面工作区', '3/4');
  assert.deepEqual(await lastSaved(page), savedAfterExpand, 'archiving a session never rewrites expansion preferences');

  // R72: the cross-host child is excluded from the remote workspace; only its
  // own top-level session is listed and there is no origin sub-line anymore.
  await page.getByRole('button', { name: '展开会话 远端工作区', exact: true }).click();
  await sessionRow(page, '远端运行任务').waitFor({ state: 'visible' });
  assert.equal(await sessionRow(page, '跨主机子任务').count(), 0, 'the cross-host child of the local running session is never listed in the remote workspace');
  assert.equal(await page.getByText(/^来自 /).count(), 0, 'no cross-host origin sub-line is rendered for excluded children');
  const remoteRow = sessionRow(page, '远端运行任务');
  assert.ok((await remoteRow.innerText()).includes('远端运行任务'));
  await remoteRow.click();
  await page.waitForFunction(() => window.fixture.openedAgents.some((ref) => ref.key === '["h2","b-run"]'));
  const remoteRef = await page.evaluate(() => window.fixture.openedAgents.find((ref) => ref.key === '["h2","b-run"]'));
  assert.equal(remoteRef.hostId, 'h2');
  assert.equal(remoteRef.id, 'b-run');
  await shot(page, 'r47-desktop-expanded.png');
  assert.deepEqual(errors, []);
  await page.close();
});

test('R47: 390 宽度标题不被挤没、点击区不小于现有行、展开跳转与归档仍可点', { timeout: 90000 }, async () => {
  const { page, errors } = await openPage({ width: 390, height: 844 });
  await setFrameWidth(page, 390);
  const p1 = makeProject('p1', '演示项目');
  const longTitle = '超长工作区标题用于验证三百九十宽度下不会被箭头汇总与徽标挤没';
  const longSession = '修复一个非常非常长的会话标题用于验证三百九十宽度下标题仍然可辨且不被时间与菜单挤没';
  const ws = makeWorkspace(p1, 'w-mobile', 'running', { title: longTitle });
  const running = makeAgent(ws, 'm-run', { title: longSession, status: 'running', lastActivityAt: new Date().toISOString() });
  const closed = makeAgent(ws, 'm-closed', { title: '   ', status: 'closed', lastActivityAt: new Date(Date.now() - 600_000).toISOString() });
  await seedAndMount(page, { data: { hosts: [{ serverId: 'h1', label: '主机一', status: 'online' }], projects: [p1], workspaces: [ws], agents: [running, closed] } });

  const rectOfLabel = (label) => page.evaluate((target) => {
    const el = [...document.querySelectorAll('[role="button"]')].find((node) => node.getAttribute('aria-label') === target);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
  }, label);
  const titleRect = (text) => page.evaluate((target) => {
    const el = [...document.querySelectorAll('span')].find((node) => node.textContent === target);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return { left: r.left, right: r.right, width: r.width, height: r.height, fontSize: style.fontSize, color: style.color, overflow: style.overflow };
  }, text);
  const frame = await page.locator('[data-testid="sidebar-view-frame"]').boundingBox();
  assert.ok(frame && frame.width === 390, `390 frame: ${JSON.stringify(frame)}`);
  const arrowRect = await rectOfLabel('展开会话 ' + longTitle);
  assert.ok(arrowRect && arrowRect.width >= 28 && arrowRect.height >= 28, `arrow hit area >= existing row: ${JSON.stringify(arrowRect)}`);
  assert.ok(arrowRect.right <= frame.x + frame.width + 0.5);
  const workspaceTitle = await titleRect(longTitle);
  assert.ok(workspaceTitle && workspaceTitle.width >= 72 && workspaceTitle.height > 0, `workspace title keeps readable width: ${JSON.stringify(workspaceTitle)}`);
  assert.ok(workspaceTitle.right <= frame.x + frame.width + 0.5, 'workspace title never overflows the 390px frame');
  assert.equal((await workspaceRowCount(page, longTitle))?.text, '1/2', 'R160: one running of two visible sessions');
  await shot(page, 'r47-mobile-390-collapsed.png');

  await page.getByRole('button', { name: '展开会话 ' + longTitle, exact: true }).click();
  await sessionRow(page, longSession).waitFor({ state: 'visible' });
  assert.equal(await sessionRow(page, '未命名会话').count(), 0, 'closed done blank-title row is omitted at 390');
  const sessionTitle = await titleRect(longSession);
  assert.ok(sessionTitle && sessionTitle.width >= 60 && sessionTitle.height > 0, `session title keeps width: ${JSON.stringify(sessionTitle)}`);
  assert.ok(sessionTitle.right <= frame.x + frame.width + 0.5, 'session title never overflows the frame');
  const mobileGeometry = await page.evaluate(({ workspaceTitle, sessionTitle: sessionText }) => {
    const button = (prefix) => [...document.querySelectorAll('[role="button"]')].find((node) => (node.getAttribute('aria-label') ?? '').startsWith(prefix));
    const workspaceButton = button(`打开工作区 ${workspaceTitle}，`);
    const sessionButton = button(`打开会话 ${sessionText}，`);
    const titleSpan = (root, text) => [...root.querySelectorAll('span')].find((node) => node.textContent === text);
    return {
      workspaceIcon: workspaceButton.firstElementChild.getBoundingClientRect().left,
      workspaceTitle: titleSpan(workspaceButton, workspaceTitle).getBoundingClientRect().left,
      sessionIcon: sessionButton.firstElementChild.getBoundingClientRect().left,
      sessionTitle: titleSpan(sessionButton, sessionText).getBoundingClientRect().left,
    };
  }, { workspaceTitle: longTitle, sessionTitle: longSession });
  assert.ok(Math.abs(mobileGeometry.sessionIcon - mobileGeometry.workspaceIcon) <= 1, `390: top-level session icon shares the workspace icon column: ${JSON.stringify(mobileGeometry)}`);
  assert.ok(Math.abs(mobileGeometry.sessionTitle - mobileGeometry.workspaceTitle) <= 1, `390: top-level session title shares the workspace text boundary: ${JSON.stringify(mobileGeometry)}`);
  const sessionRowRect = await page.evaluate(() => {
    const row = [...document.querySelectorAll('[role="button"]')].find((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开会话 修复一个非常'));
    if (!row) return null;
    const r = row.getBoundingClientRect();
    return { width: r.width, height: r.height, right: r.right };
  });
  assert.ok(sessionRowRect && sessionRowRect.height >= 28 && sessionRowRect.width > 0, `session row hit area: ${JSON.stringify(sessionRowRect)}`);
  assert.ok(sessionRowRect.right <= frame.x + frame.width + 0.5);
  const timeVisible = await page.getByText('刚刚', { exact: true }).first().isVisible();
  assert.ok(timeVisible, 'relative time remains visible at 390');
  const menuRect = await page.getByRole('button', { name: `会话操作 ${longSession}`, exact: true }).boundingBox();
  assert.ok(menuRect && menuRect.x >= frame.x && menuRect.x + menuRect.width <= frame.x + frame.width + 0.5, 'session menu trigger stays inside 390 frame');
  await shot(page, 'r47-mobile-390-expanded.png');

  await sessionRow(page, longSession).click();
  await page.waitForFunction(() => window.fixture.openedAgents.some((ref) => ref.id === 'm-run'));
  await page.getByRole('button', { name: `会话操作 ${longSession}`, exact: true }).click();
  await page.getByRole('menuitem', { name: '归档会话', exact: true }).click();
  const confirm = page.getByRole('button', { name: '归档', exact: true });
  await confirm.waitFor({ state: 'visible' });
  const confirmBox = await confirm.boundingBox();
  assert.ok(confirmBox && confirmBox.x >= 0 && confirmBox.x + confirmBox.width <= 390 && confirmBox.y + confirmBox.height <= 844, `confirm reachable at 390: ${JSON.stringify(confirmBox)}`);
  await shot(page, 'r47-mobile-390-archive-confirm.png');
  await confirm.click();
  await page.waitForFunction(() => window.fixture.agentArchiveCalls.length === 1);
  await sessionRow(page, longSession).waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
  await page.close();
});

test('R47: 显示更多只用于完成未读超过5个；待查看/出错/运行中始终可见，空闲永不列也不占名额', { timeout: 90000 }, async () => {
  const { page, errors } = await openPage();
  const now = Date.now();
  const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  const p1 = makeProject('p1', '演示项目');
  const ws = makeWorkspace(p1, 'w-many', 'running', { title: '多会话工作区' });
  const agents = [];
  for (let i = 1; i <= 8; i += 1) {
    agents.push(makeAgent(ws, `idle-${i}`, { title: `空闲会话 ${i}`, status: 'idle', lastActivityAt: iso(i) }));
  }
  agents.push(makeAgent(ws, 'old-attention', { title: '旧待查看', status: 'idle', requiresAttention: true, attentionReason: 'permission', lastActivityAt: iso(500) }));
  agents.push(makeAgent(ws, 'old-running', { title: '旧运行中', status: 'running', lastActivityAt: iso(400) }));
  agents.push(makeAgent(ws, 'old-error', { title: '旧出错', status: 'error', requiresAttention: true, attentionReason: 'error', lastActivityAt: iso(180) }));
  for (let i = 1; i <= 8; i += 1) {
    agents.push(makeAgent(ws, `attention-${i}`, { title: `待查看结果 ${i}`, status: 'idle', requiresAttention: true, attentionReason: 'finished', lastActivityAt: iso(10 + i) }));
  }
  await seedAndMount(page, { data: { hosts: [{ serverId: 'h1', label: '主机一', status: 'online' }], projects: [p1], workspaces: [ws], agents } });
  assert.equal((await workspaceRowCount(page, '多会话工作区'))?.text, '11/19', 'unified active = needs_confirm + error + running + 8 needs_review = 11 of all 19 visible; only done never fills numerator');
  await page.getByRole('button', { name: '展开会话 多会话工作区', exact: true }).click();
  await sessionRow(page, '旧运行中').waitFor({ state: 'visible' });
  const visibleFirst = await sessionTitlesInOrder(page);
  assert.deepEqual(visibleFirst, ['旧待查看', '旧出错', '旧运行中', '待查看结果 1', '待查看结果 2', '待查看结果 3', '待查看结果 4', '待查看结果 5'], 'three active rows are exempt; only first five official attention roots fit default slots');
  for (let i = 1; i <= 8; i += 1) {
    assert.equal(await page.getByText(`空闲会话 ${i}`, { exact: true }).count(), 0, `official done 空闲会话 ${i} is never rendered or counted behind 显示更多`);
  }
  for (const hidden of ['待查看结果 6', '待查看结果 7', '待查看结果 8']) assert.equal(await page.getByText(hidden, { exact: true }).count(), 0);
  const more = page.getByRole('button', { name: '显示更多', exact: true });
  assert.equal(await more.count(), 1);
  const moreText = await more.innerText();
  assert.equal(moreText.trim(), '显示更多', 'the retired idle-quota wording is gone; the compact button keeps only 显示更多');
  await shot(page, 'r47-show-more-capped.png');
  await more.click();
  await page.waitForFunction(() => document.querySelectorAll('[role="button"][aria-label^="打开会话 "]').length === 11);
  const visibleAll = await sessionTitlesInOrder(page);
  assert.equal(visibleAll.length, 11);
  for (let i = 1; i <= 8; i += 1) {
    assert.ok(visibleAll.includes(`待查看结果 ${i}`));
    assert.ok(!visibleAll.includes(`空闲会话 ${i}`), 'revealing all attention roots still never reveals official done rows');
  }
  assert.equal(await page.getByRole('button', { name: '显示更多', exact: true }).count(), 0);
  assert.equal((await workspaceRowCount(page, '多会话工作区'))?.text, '11/19');
  await shot(page, 'r47-show-more-all.png');
  assert.deepEqual(errors, []);
  await page.close();
});
test('R72: 工作区只列顶层会话——同工作区/多层/跨工作区/跨主机/标签子会话不列出不计数，工作区/项目/主机/置顶计数、箭头、查看全部、搜索与归档级联预警保持（1280/390）', { timeout: 240000 }, async () => {
  for (const entry of [
    { width: 1280, height: 900, tag: 'desktop' },
    { width: 390, height: 844, tag: 'mobile-390' },
  ]) {
    const { page, errors } = await openPage({ width: entry.width, height: entry.height });
    if (entry.width === 390) await setFrameWidth(page, 390);
    const now = Date.now();
    const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
    const h1Project = makeProject('p1', '核心项目', 'h1');
    const h2Project = makeProject('p2', '家庭项目', 'h2');
    const wCore = makeWorkspace(h1Project, 'w-core', 'running', { title: '主工作区', lastPromptAt: iso(1) });
    const wCross = makeWorkspace(h1Project, 'w-cross', 'done', { title: '跨工作区落地', lastPromptAt: iso(2) });
    const wPinned = makeWorkspace(h1Project, 'w-pinned', 'running', { title: '置顶工作区', pinnedAt: iso(1), lastPromptAt: iso(1) });
    const wRemote = makeWorkspace(h2Project, 'w-remote', 'running', { title: '远端工作区', lastPromptAt: iso(1) });

    // Top-level workspace sessions: one official attention parent (raw idle,
    // finished unread), one running session, one done session hidden by default.
    const parent = makeAgent(wCore, 'r72-parent', { title: '顶层父会话', status: 'idle', requiresAttention: true, attentionReason: 'finished', lastActivityAt: iso(10) });
    const runningTop = makeAgent(wCore, 'r72-run', { title: '顶层运行会话', status: 'running', lastActivityAt: iso(2) });
    const doneTop = makeAgent(wCore, 'r72-done', { title: '顶层休眠文档', status: 'idle', lastActivityAt: iso(50) });
    // Every child shape from the dispatch, including a grandchild and a great-grandchild.
    const child = makeAgent(wCore, 'r72-child', { title: '隐藏子会话甲', status: 'running', parentAgent: parent.ref, lastActivityAt: iso(3) });
    const grandchild = makeAgent(wCore, 'r72-grand', { title: '隐藏孙会话乙', status: 'running', parentAgent: child.ref, lastActivityAt: iso(4) });
    const greatGrandchild = makeAgent(wCore, 'r72-great', { title: '隐藏曾孙会话丙', status: 'error', requiresAttention: true, attentionReason: 'error', parentAgent: grandchild.ref, lastActivityAt: iso(5) });
    const backgroundChild = makeAgent(wCore, 'r72-bg-child', { title: '隐藏后台子会话丁', status: 'running', background: true, parentAgent: parent.ref, lastActivityAt: iso(6) });
    const labelParentChild = makeAgent(wCore, 'r72-label-child', { title: '隐藏标签父标识戊', status: 'running', labels: { 'paseo.parent-agent-id': parent.id }, lastActivityAt: iso(7) });
    const labelServerChild = makeAgent(wCore, 'r72-server-label', { title: '隐藏标签父主机己', status: 'running', labels: { 'paseo.parent-server-id': 'h2' }, lastActivityAt: iso(8) });
    const parentIdChild = makeAgent(wCore, 'r72-id-child', { title: '隐藏父ID字段庚', status: 'running', parentAgentId: parent.id, lastActivityAt: iso(9) });
    const crossWorkspaceChild = makeAgent(wCross, 'r72-cross-ws', { title: '隐藏跨区子会话辛', status: 'running', parentAgent: parent.ref, lastActivityAt: iso(11) });
    const crossHostChild = makeAgent(wRemote, 'r72-cross-host', { title: '隐藏跨主子会话壬', status: 'running', parentAgent: parent.ref, lastActivityAt: iso(12) });
    const crossHostGrandchild = makeAgent(wRemote, 'r72-cross-host-grand', { title: '隐藏跨主孙会话癸', status: 'running', parentAgent: crossHostChild.ref, lastActivityAt: iso(13) });
    const remoteTop = makeAgent(wRemote, 'r72-remote-top', { title: '远端顶层会话', status: 'running', lastActivityAt: iso(14) });
    const pinnedRoot = makeAgent(wPinned, 'r72-pin-root', { title: '置顶顶层会话', status: 'running', lastActivityAt: iso(1) });
    const pinnedChild = makeAgent(wPinned, 'r72-pin-child', { title: '隐藏置顶子会话子', status: 'running', parentAgent: pinnedRoot.ref, lastActivityAt: iso(15) });
    const hiddenTitles = [
      '隐藏子会话甲', '隐藏孙会话乙', '隐藏曾孙会话丙', '隐藏后台子会话丁', '隐藏标签父标识戊',
      '隐藏标签父主机己', '隐藏父ID字段庚', '隐藏跨区子会话辛', '隐藏跨主子会话壬', '隐藏跨主孙会话癸', '隐藏置顶子会话子',
    ];
    const context = entry.tag;
    await seedAndMount(page, {
      data: {
        hosts: [{ serverId: 'h1', label: '公司-pc', status: 'online' }, { serverId: 'h2', label: '家-pc', status: 'online' }],
        projects: [h1Project, h2Project],
        workspaces: [wCore, wCross, wPinned, wRemote],
        agents: [
          parent, runningTop, doneTop, child, grandchild, greatGrandchild, backgroundChild,
          labelParentChild, labelServerChild, parentIdChild, crossWorkspaceChild,
          crossHostChild, crossHostGrandchild, remoteTop, pinnedRoot, pinnedChild,
        ],
      },
    });
    await page.getByRole('button', { name: /^打开工作区 主工作区，/ }).waitFor({ state: 'visible' });
    const assertNoHiddenRendered = async (stage) => {
      for (const title of hiddenTitles) {
        assert.equal(await sessionRow(page, title).count(), 0, `${context} ${stage}: sub-session ${title} is never rendered`);
        assert.equal(await page.getByText(title, { exact: true }).count(), 0, `${context} ${stage}: sub-session title ${title} is absent from the DOM`);
      }
      assert.equal(await page.getByText(/^来自 /).count(), 0, `${context} ${stage}: no cross-host origin sub-line exists for excluded children`);
    };

    // Workspace counts: only top-level workspace sessions count. 主工作区 =
  // running + green needs_review parent + done top = 2/3 active; 置顶/远端 = 1/1;
    // the only-child workspace has no badge and no arrow.
  assert.equal((await workspaceRowCount(page, '主工作区'))?.text, '2/3', `${context}: 主工作区 counts only its 3 top-level sessions; running and green needs_review are both active`);
    assert.equal((await workspaceRowCount(page, '置顶工作区'))?.text, '1/1', `${context}: 置顶工作区 excludes its child from active/total`);
    assert.equal((await workspaceRowCount(page, '远端工作区'))?.text, '1/1', `${context}: 远端工作区 excludes the cross-host child and grandchild`);
    assert.equal(await workspaceRowCount(page, '跨工作区落地'), null, `${context}: a workspace containing only a cross-workspace child has no session badge`);
    const crossWorkspaceAria = await page.getByRole('button', { name: /^打开工作区 跨工作区落地，/ }).getAttribute('aria-label');
    assert.ok(crossWorkspaceAria && !crossWorkspaceAria.includes('个会话') && !crossWorkspaceAria.includes('个活跃'), `${context}: only-child workspace accessibility has zero session counts (${crossWorkspaceAria})`);
    assert.equal(await page.getByRole('button', { name: '展开会话 跨工作区落地', exact: true }).count(), 0, `${context}: only-child workspace draws no expand arrow`);
    const coreAria = await page.getByRole('button', { name: /^打开工作区 主工作区，/ }).getAttribute('aria-label');
  assert.ok(coreAria.includes('2 个活跃，共 3 个会话') && coreAria.includes('另有 1 个空闲未列出'), `${context}: workspace aria reports only top-level counts (${coreAria})`);

    // Group headers sum the very same top-level workspace summaries.
    const pinnedHeader = await headerCount(page, '切换置顶分组', 'pinned-count');
    assert.equal(pinnedHeader?.text, '1/1', `${context}: pinned header counts only the pinned workspace top-level session`);
    assert.ok(pinnedHeader.aria.includes('1 个活跃，共 1 个会话'));
    const projectHeader = await headerCount(page, '切换项目 核心项目', 'project-count');
  assert.equal(projectHeader?.text, '3/4', `${context}: 核心项目 = 主工作区 2/3 + 置顶工作区 1/1 + only-child workspace 0`);
  assert.ok(projectHeader.aria.includes('3 个活跃，共 4 个会话'));
    const h1Header = await headerCount(page, '主机 公司-pc', 'host-count');
  assert.equal(h1Header?.text, '3/4', `${context}: 公司-pc host header counts the same top-level sessions only`);
    const h2Header = await headerCount(page, '主机 家-pc', 'host-count');
    assert.equal(h2Header?.text, '1/1', `${context}: 家-pc host header counts only 远端顶层会话`);

    // Default collapsed: no session row exists; every workspace with top-level
    // sessions has an arrow (pinned workspace renders in both pinned/project sections).
    assert.equal(await sessionOpenCount(page), 0, `${context}: default view renders no session rows`);
    assert.equal(await page.getByRole('button', { name: '展开会话 主工作区', exact: true }).count(), 1);
    assert.equal(await page.getByRole('button', { name: '展开会话 远端工作区', exact: true }).count(), 1);
    const pinnedExpanders = page.getByRole('button', { name: '展开会话 置顶工作区', exact: true });
    assert.equal(await pinnedExpanders.count(), 2, `${context}: pinned top-level sessions give both pinned and project copies an arrow`);
    await pinnedExpanders.first().click();
    await sessionRow(page, '置顶顶层会话').waitFor({ state: 'visible' });
    assert.deepEqual(await sessionTitlesInOrder(page), ['置顶顶层会话', '置顶顶层会话'], `${context}: pinned section and project copy list only the top-level pinned session`);
    assert.equal(await sessionRow(page, '隐藏置顶子会话子').count(), 0, `${context}: pinned workspace child is never listed`);
    await page.getByRole('button', { name: '折叠会话 置顶工作区', exact: true }).first().click();
    await page.waitForFunction(() => document.querySelectorAll('[role="button"][aria-label^="打开会话 "]').length === 0);

    // Default expanded list of 主工作区: running then attention; no child, no indentation.
    await page.getByRole('button', { name: '展开会话 主工作区', exact: true }).click();
    await sessionRow(page, '顶层运行会话').waitFor({ state: 'visible' });
    assert.deepEqual(await sessionTitlesInOrder(page), ['顶层运行会话', '顶层父会话'], `${context}: default expanded list lists only top-level non-done sessions`);
    assert.equal(await page.getByRole('button', { name: '展开 1 个空闲会话', exact: true }).count(), 1, `${context}: hidden idle count is only the top-level done row (R73 compact accessible name)`);
    assert.equal(await page.getByRole('button', { name: '1 个空闲', exact: true }).count(), 0, `${context}: visible short copy is not the accessible name`);
    assert.equal(await page.getByText('1 个空闲', { exact: true }).count(), 1, `${context}: R73 visible copy is only "1 个空闲"`);
    await assertNoHiddenRendered('default-list');
    await shot(page, `r72-${context}-core-default.png`);

    // R73 micro-fold toggle reveals only the top-level done session, still no child rows.
    await page.getByRole('button', { name: '展开 1 个空闲会话', exact: true }).click();
    await sessionRow(page, '顶层休眠文档').waitFor({ state: 'visible' });
    assert.deepEqual(await sessionTitlesInOrder(page), ['顶层运行会话', '顶层父会话', '顶层休眠文档'], `${context}: 查看全部 adds the top-level done session only`);
    assert.equal(await page.getByRole('button', { name: '收起 1 个空闲会话', exact: true }).count(), 1, `${context}: expanded accessible name reports collapse + count`);
    assert.equal(await page.getByText('收起空闲', { exact: true }).count(), 1, `${context}: expanded visible copy is 收起空闲`);
    await assertNoHiddenRendered('all-idle');
    const expandedGeometry = await page.evaluate(() => [...document.querySelectorAll('[role="button"][aria-label^="打开会话 "]')].map((button) => {
      const outer = button.parentElement;
      const rect = button.getBoundingClientRect();
      const label = button.getAttribute('aria-label') ?? '';
      return {
        title: label.slice('打开会话 '.length).split('，')[0],
        left: rect.left,
        paddingLeft: Number.parseFloat(getComputedStyle(outer).paddingLeft),
        originLine: [...button.querySelectorAll('span')].some((span) => (span.textContent ?? '').startsWith('来自 ')),
      };
    }));
    assert.equal(expandedGeometry.length, 3);
    for (const row of expandedGeometry) {
      assert.equal(row.paddingLeft, expandedGeometry[0].paddingLeft, `${context} ${row.title}: every listed session is top-level with the same left padding`);
      assert.ok(Math.abs(row.left - expandedGeometry[0].left) <= 0.5, `${context} ${row.title}: no child indentation offset exists`);
      assert.equal(row.originLine, false, `${context} ${row.title}: no origin sub-line is rendered`);
    }
    await shot(page, `r72-${context}-core-all-idle.png`);
  assert.equal((await workspaceRowCount(page, '主工作区'))?.text, '2/3', `${context}: revealing idle rows never changes counts`);
    await page.getByRole('button', { name: '收起 1 个空闲会话', exact: true }).click();
    await sessionRow(page, '顶层休眠文档').waitFor({ state: 'detached' });
    assert.deepEqual(await sessionTitlesInOrder(page), ['顶层运行会话', '顶层父会话']);
    await page.getByRole('button', { name: '折叠会话 主工作区', exact: true }).click();
    await sessionRow(page, '顶层父会话').waitFor({ state: 'detached' });

    // 远端工作区: its own top-level running session only; cross-host child and grandchild stay absent.
    await page.getByRole('button', { name: '展开会话 远端工作区', exact: true }).click();
    await sessionRow(page, '远端顶层会话').waitFor({ state: 'visible' });
    assert.deepEqual(await sessionTitlesInOrder(page), ['远端顶层会话'], `${context}: remote workspace lists only its own top-level session`);
    assert.equal(await page.getByRole('button', { name: /^(展开|收起) \d+ 个空闲会话$/ }).count(), 0, `${context}: remote workspace has no hidden idle rows and therefore no R73 micro-fold toggle`);
    await assertNoHiddenRendered('remote-expanded');
    await page.getByRole('button', { name: '折叠会话 远端工作区', exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('[role="button"][aria-label^="打开会话 "]').length === 0);

    // Search never surfaces a child title, even for the label-only shapes.
    const search = page.getByRole('textbox', { name: '搜索主机与工作区' });
    await search.fill('隐藏');
    await page.waitForFunction(() => document.querySelectorAll('[role="button"][aria-label^="打开工作区 "]').length === 0);
    assert.equal(await sessionOpenCount(page), 0, `${context}: searching a child-only term yields no sessions`);
    await assertNoHiddenRendered('search-hidden');

    // Top-level done title still uses the search exception, with counts from the matched top-level row only.
    await search.fill('休眠文档');
    await sessionRow(page, '顶层休眠文档').waitFor({ state: 'visible' });
    assert.deepEqual(await sessionTitlesInOrder(page), ['顶层休眠文档']);
    assert.equal((await workspaceRowCount(page, '主工作区'))?.text, '1', `${context}: title-hit done search counts only the matched top-level row (0 active, total 1)`);
    assert.equal((await headerCount(page, '切换项目 核心项目', 'project-count'))?.text, '1', `${context}: project header during title-hit done search shows matched total 1`);
    assert.equal((await headerCount(page, '主机 公司-pc', 'host-count'))?.text, '1', `${context}: host header during title-hit done search shows matched total 1`);
    await assertNoHiddenRendered('search-done');

    // Top-level running title search: 1 active of 1 matched, propagated to headers.
    await search.fill('顶层运行');
    await sessionRow(page, '顶层运行会话').waitFor({ state: 'visible' });
    assert.deepEqual(await sessionTitlesInOrder(page), ['顶层运行会话']);
    assert.equal((await workspaceRowCount(page, '主工作区'))?.text, '1/1', `${context}: matched running top-level row gives 1/1`);
    assert.equal((await headerCount(page, '切换项目 核心项目', 'project-count'))?.text, '1/1');
    assert.equal((await headerCount(page, '主机 公司-pc', 'host-count'))?.text, '1/1');
    await assertNoHiddenRendered('search-running');

    // Clearing search restores the saved collapsed state and every count.
    await page.getByRole('button', { name: '清空搜索', exact: true }).click();
    await sessionRow(page, '顶层运行会话').waitFor({ state: 'detached' });
    assert.equal(await page.getByRole('button', { name: '展开会话 主工作区', exact: true }).count(), 1, `${context}: clearing search restores collapsed state without writes`);
  assert.equal((await workspaceRowCount(page, '主工作区'))?.text, '2/3');
  assert.equal((await headerCount(page, '切换项目 核心项目', 'project-count'))?.text, '3/4');
  assert.equal((await headerCount(page, '主机 公司-pc', 'host-count'))?.text, '3/4');
    await assertNoHiddenRendered('after-search');

    // Archive cascade warning still counts hidden same-host/same-workspace
    // children from the complete unfiltered snapshot: running child + running
    // grandchild + background running child + idle/error descendants = 4
    // children, 3 of them running. Cross-workspace, cross-host and label-only
    // rows are not part of this daemon cascade.
    await page.getByRole('button', { name: '展开会话 主工作区', exact: true }).click();
    await sessionRow(page, '顶层父会话').waitFor({ state: 'visible' });
    await page.getByRole('button', { name: '会话操作 顶层父会话', exact: true }).click();
    await page.getByRole('menuitem', { name: '归档会话', exact: true }).click();
    await page.getByText('归档「顶层父会话」？', { exact: true }).waitFor({ state: 'visible' });
    assert.ok(await page.getByText('连同 4 个子会话，3 个运行中将中断', { exact: true }).isVisible(), `${context}: parent archive confirmation still counts every hidden cascaded child from the raw snapshot`);
    assert.equal(await page.evaluate(() => window.fixture.agentArchiveCalls.length), 0, `${context}: opening the confirmation sends nothing`);
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await page.getByText('归档「顶层父会话」？', { exact: true }).waitFor({ state: 'detached' });
    assert.ok(await sessionRow(page, '顶层父会话').isVisible());
    await assertNoHiddenRendered('after-archive-cancel');
    assert.deepEqual(errors, [], `${context}: no page errors`);
    await page.close();
  }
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
  assert.ok(await page.getByText('将中断 1 个活跃代理', { exact: true }).isVisible(), 'compact local live-agent warning before first attempt');
  await page.getByRole('button', { name: '归档', exact: true }).click();
  await page.getByText('主机阻止了本次归档：', { exact: true }).waitFor({ state: 'visible' });
  const calls = await page.evaluate(() => window.fixture.archiveCalls);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options, undefined, 'first attempt carries no force');
  // Dispatch 139 extension: host warning text goes through the display funnel —
  // unrecognized English keeps its redacted detail and gains a Chinese explanation.
  assert.ok(await page.getByText('操作失败：1 agent is still running and will be stopped.', { exact: true }).isVisible());
  assert.ok(await page.getByText('Agent Evolver：进化会话正在运行', { exact: true }).isVisible());
  assert.equal(await page.getByText('将中断 1 个活跃代理', { exact: true }).count(), 0, 'local hint yields to full host warnings');
  assert.ok(await page.getByText('1 agent is still running and will be stopped.', { exact: false }).isVisible(), 'specific host warning stays readable');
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
// R222-R1 M01/O01 — recoverable project-removal warnings + explicit force flow.
// Runs the real registered sidebar in Edge on desktop and a 390px touch viewport.
// The browser double intentionally returns hostile warning prose directly so the
// UI display funnel is exercised too; production also sanitizes on the server.
// ---------------------------------------------------------------------------
test('R222-R1 M01/O01: 移除项目 blocked 警告可见且脱敏，取消不发二次请求，显式强制移除才发 force:true（桌面+390 触控）', { timeout: 120000 }, async () => {
  const baseWarnings = [
    { workspaceId: '运行工作区', code: 'agents.running', message: '仍有 2 个代理正在运行，强制移除会中断它们。' },
    {
      workspaceId: '完成工作区',
      code: 'fs.eacces',
      pluginName: 'Git Guard',
      message: 'failed reading C:\\Users\\bob smith\\My Docs\\a.txt; PGPASSWORD=syntheticPGPASS123; contact bob@example.com',
    },
    { workspaceId: '完成工作区', code: 'directory.not_empty', message: '这个托管工作区目录包含 9 个未跟踪条目，强制移除将清理该 Paseo 自管目录。' },
    { workspaceId: '运行工作区', code: 'worktree.dirty', message: '仍有未提交改动，强制移除会丢弃这些更改。' },
  ];
  const extraWarnings = (count) => Array.from({ length: count }, (_, index) => ({
    workspaceId: '完成工作区',
    code: 'directory.not_empty',
    message: `托管工作目录还有 ${index + 10} 个未跟踪条目，强制移除将按 Paseo 官方语义清理该目录。`,
  }));
  const views = [
    { tag: 'desktop-1280', width: 1280, height: 900, hasTouch: false, warnings: baseWarnings, textSize: 'auto' },
    { tag: 'mobile-390-touch', width: 390, height: 844, hasTouch: true, warnings: [...baseWarnings, ...extraWarnings(10)], textSize: 'xxlarge' },
  ];
  for (const view of views) {
    const { page, errors } = await openPage(
      { width: view.width, height: view.height },
      view.hasTouch ? { hasTouch: true } : {},
    );
    await page.evaluate((warnings) => {
      window.fixture.removeImpl = async (input) => {
        if (input.force === true) return { removedWorkspaceIds: ['运行工作区', '完成工作区'] };
        return {
          ok: false,
          status: 'blocked',
          code: 'RWS_PROJECT_REMOVE_BLOCKED',
          message: '目标主机阻止了项目移除，请查看警告后决定是否强制移除。',
          warnings,
        };
      };
    }, view.warnings);
    await seedAndMount(page, { prefs: defaultPrefs({ textSize: view.textSize }) });
    if (view.hasTouch) {
      assert.equal(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), true, `${view.tag}: coarse pointer emulation is active`);
    }
    await page.getByRole('button', { name: '项目操作 演示项目', exact: true }).click();
    await page.getByRole('menuitem', { name: '移除项目', exact: true }).click();
    await page.getByRole('button', { name: '移除', exact: true }).waitFor({ state: 'visible' });
    await shot(page, `r222-r1-remove-initial-${view.tag}.png`);
    await page.getByRole('button', { name: '移除', exact: true }).click();

    // First attempt is force:false/default and its blocked answer becomes a recoverable warning state.
    await page.getByRole('button', { name: '强制移除', exact: true }).waitFor({ state: 'visible' });
    const firstCalls = await page.evaluate(() => window.fixture.removeCalls);
    assert.equal(firstCalls.length, 1, `${view.tag}: first attempt sent exactly one RPC`);
    assert.notEqual(firstCalls[0].force, true, `${view.tag}: first attempt never sends force:true`);
    assert.equal(firstCalls[0].serverId, 'h1');
    assert.equal(firstCalls[0].projectId, 'p1');

    const blockedCopy = await readConfirmationCopy(page, '强制移除');
    assert.deepEqual(blockedCopy.buttons.map((entry) => entry.label), ['取消', '强制移除'], `${view.tag}: blocked state offers explicit force and cancel`);
    assert.equal(blockedCopy.menuWidth, 244, `${view.tag}: removal panel keeps its compact width`);
    assert.ok(blockedCopy.body.some((entry) => entry.text === '主机阻止了本次移除：'), `${view.tag}: Chinese warning heading is visible`);
    assert.ok(blockedCopy.body.some((entry) => entry.text === '运行工作区：仍有 2 个代理正在运行，强制移除会中断它们。'), `${view.tag}: running-agent warning names its workspace and reason`);
    const hostile = blockedCopy.body.find((entry) => entry.text.startsWith('完成工作区：Git Guard：'));
    assert.ok(hostile, `${view.tag}: plugin warning is rendered with workspace and plugin name: ${JSON.stringify(blockedCopy.body.map((entry) => entry.text))}`);
    for (const marker of ['[路径已隐藏]', 'PGPASSWORD=[redacted]', '[邮箱已隐藏]']) {
      assert.ok(hostile.text.includes(marker), `${view.tag}: UI display funnel keeps ${marker}: ${hostile.text}`);
    }
    const bodyText = await page.evaluate(() => document.body.innerText);
    for (const forbidden of ['bob smith', 'My Docs', 'a.txt', 'syntheticPGPASS123', 'bob@example.com', 'C:\\Users']) {
      assert.ok(!bodyText.includes(forbidden), `${view.tag}: blocked warning must not leak ${forbidden}`);
    }
    assert.equal(await page.getByText('将中断', { exact: false }).count(), 0, `${view.tag}: generic preflight summary is replaced by host warnings`);
    await shot(page, `r222-r1-remove-blocked-${view.tag}.png`);

    if (!view.hasTouch) {
      assertFloatingMenuLayout(
        await settleFloatingMenuLayout(page, '强制移除', '项目操作 演示项目'),
        `${view.tag}·移除阻断警告`,
        { expectedWidth: 244 },
      );
    } else {
      const layout = await readFloatingMenuLayout(page, '强制移除', '项目操作 演示项目');
      assert.ok(layout, `${view.tag}: force button, trigger and floating menu exist`);
      assert.equal(layout.hit.insideButton, true, `${view.tag}: force button is hit-testable above the list`);
      assert.ok(layout.menu.left >= -0.5 && layout.menu.top >= -0.5 && layout.menu.right <= view.width + 0.5 && layout.menu.bottom <= view.height + 0.5,
        `${view.tag}: warning panel stays inside viewport: ${JSON.stringify(layout.menu)}`);
      assert.ok(layout.footer.bottom <= layout.menu.bottom + 0.5 && layout.button.bottom <= layout.menu.bottom + 0.5, `${view.tag}: fixed footer stays inside the bounded panel`);
      assert.ok(layout.button.height >= 44, `${view.tag}: coarse-pointer 强制移除 keeps >=44px touch target, got ${layout.button.height}`);
      assert.ok(layout.text.scrollWidth <= Math.ceil(layout.text.width) + 1, `${view.tag}: force label never overflows its button`);
      const coarseButtons = await page.evaluate(() => [...document.querySelectorAll('[data-rn-modal] [role="button"]')]
        .filter((node) => ['取消', '强制移除'].includes(node.getAttribute('aria-label')))
        .map((node) => ({ label: node.getAttribute('aria-label'), height: node.getBoundingClientRect().height })));
      assert.deepEqual(coarseButtons.map((entry) => entry.label), ['取消', '强制移除']);
      for (const entry of coarseButtons) assert.ok(entry.height >= 44, `${view.tag}: ${entry.label} keeps >=44px touch target, got ${entry.height}`);
      const metrics = await menuGeometry(page, '强制移除');
      assert.equal(metrics.hasScroll, true, `${view.tag}: long warnings live inside the bounded ScrollView`);
      assert.ok(metrics.scrollHeight > metrics.scrollClientHeight, `${view.tag}: long warning list overflows and must scroll: ${metrics.scrollHeight}/${metrics.scrollClientHeight}`);
      assert.ok(metrics.buttonTop >= 0 && metrics.buttonBottom <= view.height, `${view.tag}: fixed force footer remains fully on-screen while warnings scroll`);
      const reach = await page.evaluate(() => {
        const button = [...document.querySelectorAll('[data-rn-modal] [role="button"]')].find((node) => node.getAttribute('aria-label') === '强制移除');
        let menu = button;
        while (menu && menu.style.position !== 'absolute') menu = menu.parentElement;
        const scroll = menu.querySelector('[data-scrollview="true"]');
        scroll.scrollTop = scroll.scrollHeight;
        const scrollRect = scroll.getBoundingClientRect();
        const spans = [...scroll.querySelectorAll('span')];
        const last = spans.filter((el) => el.textContent.includes('强制移除将按 Paseo 官方语义清理该目录')).pop();
        const rect = last?.getBoundingClientRect();
        return { reachable: Boolean(rect) && rect.top >= scrollRect.top - 1 && rect.bottom <= scrollRect.bottom + 1, scrollTop: scroll.scrollTop };
      });
      assert.ok(reach.scrollTop > 0 && reach.reachable, `${view.tag}: the last warning is reachable by scrolling: ${JSON.stringify(reach)}`);
      await shot(page, `r222-r1-remove-blocked-${view.tag}-scrolled.png`);
    }

    // Cancel: close immediately, no second RPC and no forced flag, project stays in place.
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await page.getByRole('button', { name: '强制移除', exact: true }).waitFor({ state: 'detached' });
    const afterCancel = await page.evaluate(() => ({ calls: window.fixture.removeCalls, toasts: window.fixture.toasts }));
    assert.equal(afterCancel.calls.length, 1, `${view.tag}: cancel sends no second request`);
    assert.notEqual(afterCancel.calls[0].force, true, `${view.tag}: cancel never reveals/sends force:true`);
    assert.equal(afterCancel.toasts.some((toast) => toast.kind === 'show' && /已.*移除项目/.test(toast.message)), false, `${view.tag}: cancel reports no removal success`);
    assert.ok(await page.getByText('演示项目', { exact: true }).first().isVisible(), `${view.tag}: project remains visible after cancel`);

    // Reopen, get blocked again, then explicitly force: only this click sends force:true and succeeds.
    await page.getByRole('button', { name: '项目操作 演示项目', exact: true }).click();
    await page.getByRole('menuitem', { name: '移除项目', exact: true }).click();
    await page.getByRole('button', { name: '移除', exact: true }).click();
    await page.getByRole('button', { name: '强制移除', exact: true }).waitFor({ state: 'visible' });
    const beforeForce = await page.evaluate(() => window.fixture.removeCalls);
    assert.equal(beforeForce.length, 2, `${view.tag}: reopening and confirming without force is a second normal attempt`);
    assert.notEqual(beforeForce[1].force, true);
    await page.getByRole('button', { name: '强制移除', exact: true }).click();
    await page.waitForFunction(() => window.fixture.removeCalls.length === 3 && window.fixture.removeCalls[2].force === true);
    await page.getByRole('button', { name: '强制移除', exact: true }).waitFor({ state: 'detached' });
    const finalCalls = await page.evaluate(() => window.fixture.removeCalls);
    assert.deepEqual(finalCalls.map((call) => call.force === true), [false, false, true], `${view.tag}: only the explicit force click sends force:true`);
    assert.ok(await page.evaluate(() => window.fixture.toasts.some((toast) => toast.kind === 'show' && toast.message === '已强制移除项目')), `${view.tag}: forced success toast is shown`);
    await shot(page, `r222-r1-remove-forced-${view.tag}.png`);
    assert.deepEqual(errors, [], `${view.tag}: no page errors/console errors during blocked/cancel/force flow`);
    await page.close();
  }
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
  await page.getByRole('button', { name: '归档', exact: true }).click();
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
  await page.getByRole('button', { name: '移除', exact: true }).waitFor({ state: 'visible' });
  await domClick(page, '移除');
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
  await page.getByRole('button', { name: '归档', exact: true }).click();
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
  await page.getByRole('button', { name: '归档', exact: true }).waitFor({ state: 'visible' });
  await domClick(page, '归档');
  await page.getByText('主机阻止了本次归档：', { exact: true }).waitFor({ state: 'visible' });

  const geometry = await menuGeometry(page, '强制归档');
  assert.ok(geometry, 'force button and its anchored menu must exist');
  assertFloatingMenuLayout(
    await settleFloatingMenuLayout(page, '强制归档', '工作区操作 运行工作区'),
    '400px矮窗xxlarge·多条宿主警告后强制归档',
    { expectedFontSize: '17px' },
  );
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
  await page.getByRole('button', { name: '移除', exact: true }).waitFor({ state: 'visible' });
  await domClick(page, '移除');
  await page.getByRole('menuitem', { name: '复制 CLI 删除命令', exact: true }).waitFor({ state: 'visible' });

  const geometry = await menuGeometry(page, '移除');
  assert.ok(geometry, 'confirm-remove button and its anchored menu must exist');
  assertFloatingMenuLayout(
    await settleFloatingMenuLayout(page, '移除', '项目操作 演示项目'),
    '400px矮窗xxlarge·移除失败长诊断后确认移除',
    { expectedFontSize: '17px' },
  );
  assert.equal(geometry.menuOpacity, 1, `G3-RWS-01: confirm-remove menu must stay visible (got opacity=${geometry.menuOpacity})`);
  assert.ok(geometry.menuTop >= 8, `menu top inside window margin (got ${geometry.menuTop})`);
  assert.ok(geometry.buttonTop >= 0 && geometry.buttonBottom <= 400,
    `L2: confirm-remove button must be fully inside the 400px window: ${JSON.stringify(geometry)}`);
  await shot(page, 'i3-l2-remove-error.png');
  await domClick(page, '复制 CLI 删除命令', 'menuitem');
  await page.waitForFunction(() => window.fixture.copied.some((text) => text.startsWith('paseo project delete')));
  // The confirm button remains clickable for a manual retry.
  await page.getByRole('button', { name: '移除', exact: true }).click();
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

test('R47: 搜索命中会话标题自动展开所属工作区，清空恢复原折叠且不写偏好', { timeout: 90000 }, async () => {
  const { page, errors } = await openPage();
  const now = Date.now();
  const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  const p1 = makeProject('p1', '演示项目');
  const front = makeWorkspace(p1, 'w-front', 'done', { title: '前端工程', lastActivityAt: iso(1) });
  const backend = makeWorkspace(p1, 'w-backend', 'done', { title: '后端工程', lastActivityAt: iso(2) });
  const agents = [
    makeAgent(front, 'f-target', { title: '修复登录超时', status: 'idle', lastActivityAt: iso(200) }),
    // Official attention stays listed in the saved-expanded backend workspace;
    // the done idle rows in front are only reachable through the search exception below.
    makeAgent(backend, 'b-deploy', { title: '部署脚本', status: 'idle', requiresAttention: true, attentionReason: 'finished', lastActivityAt: iso(1) }),
  ];
  for (let i = 1; i <= 7; i += 1) {
    agents.push(makeAgent(front, `f-recent-${i}`, { title: `日常任务 ${i}`, status: 'idle', lastActivityAt: iso(i) }));
  }
  await seedAndMount(page, {
    prefs: defaultPrefs({ expandedWorkspaceSessions: [backend.ref.key] }),
    data: { hosts: [{ serverId: 'h1', label: '主机一', status: 'online' }], projects: [p1], workspaces: [front, backend], agents },
  });
  // Original state: backend is saved-expanded, front is collapsed.
  await sessionRow(page, '部署脚本').waitFor({ state: 'visible' });
  assert.equal(await sessionRow(page, '修复登录超时').count(), 0);
  assert.equal(await sessionRow(page, '日常任务 1').count(), 0);
  const savesBefore = await page.evaluate(() => window.fixture.saveCalls.length);
  const search = page.getByRole('textbox', { name: '搜索主机与工作区' });
  assert.equal(await search.getAttribute('placeholder'), '搜索主机、项目、工作区、分支或会话', 'the search placeholder names sessions too');
  await search.fill('登录');
  await sessionRow(page, '修复登录超时').waitFor({ state: 'visible' });
  assert.ok(await page.getByText('前端工程', { exact: true }).isVisible(), 'the owning workspace appears for a title-only hit');
  assert.equal(await page.getByText('后端工程', { exact: true }).count(), 0, 'non-matching workspace disappears while searching');
  assert.equal(await sessionRow(page, '日常任务 1').count(), 0, 'title-only search only renders matching sessions');
  assert.equal(await page.getByRole('button', { name: '折叠会话 前端工程', exact: true }).count(), 1, 'matched workspace is auto-expanded');
  assert.equal(await page.evaluate(() => window.fixture.saveCalls.length), savesBefore, 'search auto-expansion writes no preference');
  assert.deepEqual(await page.evaluate(() => window.fixture.settings.values.expandedWorkspaceSessions), [backend.ref.key]);
  await shot(page, 'r47-search-title-hit.png');

  // Inside this search only, the arrow toggles temporary expansion. It neither persists a preference
  // nor stays stuck open: first collapse, then re-open the auto-expanded workspace with zero saves.
  await page.getByRole('button', { name: '折叠会话 前端工程', exact: true }).click();
  await sessionRow(page, '修复登录超时').waitFor({ state: 'detached' });
  assert.equal(await page.getByRole('button', { name: '展开会话 前端工程', exact: true }).count(), 1, 'clicking the arrow during search-to-expand collapses the result temporarily');
  assert.equal(await page.evaluate(() => window.fixture.saveCalls.length), savesBefore, 'temporary search collapse writes no preference');
  assert.deepEqual(await page.evaluate(() => window.fixture.settings.values.expandedWorkspaceSessions), [backend.ref.key]);
  await page.getByRole('button', { name: '展开会话 前端工程', exact: true }).click();
  await sessionRow(page, '修复登录超时').waitFor({ state: 'visible' });
  assert.equal(await page.getByRole('button', { name: '折叠会话 前端工程', exact: true }).count(), 1, 'a second click re-opens it within the same search');
  assert.equal(await page.evaluate(() => window.fixture.saveCalls.length), savesBefore);

  // A no-hit query keeps the empty state, still without touching preferences.
  await search.fill('绝对不存在的会话标题');
  await page.waitForFunction(() => !document.body.innerText.includes('修复登录超时') && !document.body.innerText.includes('前端工程'));
  assert.equal(await sessionOpenCount(page), 0);
  assert.equal(await page.evaluate(() => window.fixture.saveCalls.length), savesBefore);

  // A saved-expanded workspace that is auto-expanded again during another search can be collapsed
  // temporarily too; clearing restores its saved expanded state without any write.
  await search.fill('部署');
  await sessionRow(page, '部署脚本').waitFor({ state: 'visible' });
  assert.equal(await page.getByRole('button', { name: '折叠会话 后端工程', exact: true }).count(), 1);
  await page.getByRole('button', { name: '折叠会话 后端工程', exact: true }).click();
  await sessionRow(page, '部署脚本').waitFor({ state: 'detached' });
  assert.equal(await page.getByRole('button', { name: '展开会话 后端工程', exact: true }).count(), 1);
  await shot(page, 'r47-r3-search-temp-collapsed.png');
  assert.equal(await page.evaluate(() => window.fixture.saveCalls.length), savesBefore, 'collapsing a saved-expanded workspace during search still writes nothing');
  assert.deepEqual(await page.evaluate(() => window.fixture.settings.values.expandedWorkspaceSessions), [backend.ref.key], 'the persisted expansion key was silently left untouched');

  await page.getByRole('button', { name: '清空搜索', exact: true }).click();
  await sessionRow(page, '部署脚本').waitFor({ state: 'visible' });
  assert.equal(await sessionRow(page, '修复登录超时').count(), 0, 'the auto-expanded workspace returns to collapsed');
  assert.equal(await sessionRow(page, '日常任务 1').count(), 0);
  // front's only remaining session is official done: r9-ui-fix keeps its collapsed arrow so the hidden-idle notice is reachable, but no done row is listed.
  assert.equal(await page.getByRole('button', { name: '展开会话 前端工程', exact: true }).count(), 1, 'front returns to its saved collapsed state with an arrow because total>0, without writing preference');
  assert.equal(await page.getByText('另有 8 个空闲未列出', { exact: true }).count(), 0, 'collapsed done-only workspace shows no hidden-idle notice until expanded');
  assert.ok(await page.getByRole('button', { name: /^打开工作区 前端工程，/ }).isVisible(), 'front workspace row itself remains');
  assert.ok(await page.getByRole('button', { name: '折叠会话 后端工程', exact: true }).isVisible(), 'the saved-expanded workspace stays expanded');
  assert.equal(await page.evaluate(() => window.fixture.saveCalls.length), savesBefore, 'clearing search writes no preference');
  assert.deepEqual(await page.evaluate(() => window.fixture.settings.values.expandedWorkspaceSessions), [backend.ref.key]);
  assert.deepEqual(errors, []);
  await page.close();
});

test('R47: closed finished 未读以低调有新结果标记计入上限，closed permission 与 error 始终可见（桌面与390）', { timeout: 120000 }, async () => {
  const now = Date.now();
  const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  const p1 = makeProject('p1', '状态项目');
  const ws = makeWorkspace(p1, 'w-statuses', 'running', { title: '状态一览', lastPromptAt: iso(1) });
  const attention = makeAgent(ws, 'st-closed-permission', {
    title: '等待授权', status: 'closed', requiresAttention: true, attentionReason: 'permission', lastActivityAt: iso(900),
  });
  const failed = makeAgent(ws, 'st-closed-error', {
    title: '上次失败', status: 'closed', requiresAttention: true, attentionReason: 'error', lastActivityAt: iso(800),
  });
  const running = makeAgent(ws, 'st-running', { title: '正在执行的会话', status: 'running', lastActivityAt: iso(50) });
  const agents = [attention, failed, running];
  for (let i = 1; i <= 20; i += 1) {
    agents.push(makeAgent(ws, `st-finished-${String(i).padStart(2, '0')}`, {
      title: `已完成待查看 ${String(i).padStart(2, '0')}`,
      status: 'closed',
      requiresAttention: true,
      attentionReason: 'finished',
      lastActivityAt: iso(i),
    }));
  }
  for (let i = 1; i <= 4; i += 1) {
    agents.push(makeAgent(ws, `st-idle-${i}`, { title: `普通空闲任务 ${i}`, status: 'idle', lastActivityAt: iso(100 + i) }));
  }
  agents.push(makeAgent(ws, 'st-plain-closed', { title: '普通休眠会话', status: 'closed', lastActivityAt: iso(200) }));
  const data = { hosts: [{ serverId: 'h1', label: '主机一', status: 'online' }], projects: [p1], workspaces: [ws], agents };

  const verifyStatuses = async (page, viewportLabel) => {
  assert.equal((await workspaceRowCount(page, '状态一览'))?.text, '23/28', `${viewportLabel}: needs_confirm + error + running + twenty green needs_review = 23 active of 28 visible; only done is non-active`);
    await page.getByRole('button', { name: '展开会话 状态一览', exact: true }).click();
    await sessionRow(page, '等待授权').waitFor({ state: 'visible' });
    const visibleTitles = await sessionTitlesInOrder(page);
    assert.deepEqual(visibleTitles, [
      '等待授权', '上次失败', '正在执行的会话',
      '已完成待查看 01', '已完成待查看 02', '已完成待查看 03', '已完成待查看 04', '已完成待查看 05',
    ], `${viewportLabel}: actionable rows first, then unread results capped at five total limited slots`);
    assert.equal(await page.getByRole('button', { name: /^打开会话 / }).count(), 8, `${viewportLabel}: twenty unread results never flood the DOM`);
    assert.equal(await page.getByText('已完成待查看 06', { exact: true }).count(), 0);
    assert.equal(await page.getByText('普通空闲任务 1', { exact: true }).count(), 0);
    const inspect = (title) => sessionRow(page, title).evaluate((row) => ({
      icons: [...row.querySelectorAll('[data-icon]')].map((node) => node.getAttribute('data-icon')),
      spinner: row.querySelectorAll('[data-activity-indicator="true"]').length,
      dots: [...row.querySelectorAll('[data-testid="session-new-result-dot"]')].map((node) => {
        const rect = node.getBoundingClientRect();
        return { width: rect.width, height: rect.height, background: getComputedStyle(node).backgroundColor };
      }),
      label: row.getAttribute('aria-label') ?? '',
    }));
    const waiting = await inspect('等待授权');
  assert.ok(waiting.icons.includes('AlertCircle') && waiting.label.includes('，待确认，') && waiting.dots.length === 0, `${viewportLabel}: closed permission uses orange warning needs_confirm`);
    const errored = await inspect('上次失败');
    assert.ok(errored.icons.includes('X') && errored.label.includes('，出错，') && errored.dots.length === 0, `${viewportLabel}: closed error uses the error glyph`);
    const active = await inspect('正在执行的会话');
    assert.equal(active.spinner, 1);
    assert.ok(active.label.includes('，运行中，') && active.dots.length === 0);
    const unread = await inspect('已完成待查看 01');
    assert.equal(unread.dots.length, 1, `${viewportLabel}: finished unread uses the quiet unread dot`);
    assert.equal(unread.spinner, 0);
    assert.ok(!unread.icons.includes('AlertCircle') && !unread.icons.includes('X') && !unread.icons.includes('Check'), `${viewportLabel}: unread result is not warning, error or finished check`);
  assert.ok(unread.label.includes('，待查看，'), `${viewportLabel}: accessible status label is the unified green 待查看`);
    assert.ok(unread.dots[0].width >= 6 && unread.dots[0].width <= 8 && unread.dots[0].width === unread.dots[0].height, `${viewportLabel}: unread marker is a small dot`);
  assert.equal(unread.dots[0].background, 'rgb(34, 197, 94)', 'unread main dot uses the unified green statusSuccess, not warning or danger color');
    await shot(page, `r47-r3-statuses-${viewportLabel}.png`);
    await page.getByRole('button', { name: '显示更多', exact: true }).click();
    // 追加二/四: "显示更多" only reveals the remaining official attention rows (3 active + 20 attention), never done rows.
    await page.waitForFunction(() => document.querySelectorAll('[role="button"][aria-label^="打开会话 "]').length === 23);
    for (const hiddenDone of ['普通休眠会话', '普通空闲任务 1', '普通空闲任务 4']) {
      assert.equal(await page.getByText(hiddenDone, { exact: true }).count(), 0, `${viewportLabel}: ${hiddenDone} is official done and never rendered even after showing all unread results`);
    }
  assert.equal((await workspaceRowCount(page, '状态一览'))?.text, '23/28', `${viewportLabel}: hidden done rows remain in the denominator (5 idle); all non-done unified states fill the numerator`);
    const olderUnread = await inspect('已完成待查看 20');
    assert.equal(olderUnread.dots.length, 1, `${viewportLabel}: all twenty finished-unread rows are accessible behind show more`);
  };

  const desktop = await openPage({ width: 1280, height: 900 });
  await seedAndMount(desktop.page, { data });
  await verifyStatuses(desktop.page, 'desktop');
  assert.deepEqual(desktop.errors, []);
  await desktop.page.close();

  const mobile = await openPage({ width: 390, height: 844 });
  await setFrameWidth(mobile.page, 390);
  await seedAndMount(mobile.page, { data });
  await verifyStatuses(mobile.page, 'mobile-390');
  const frame = await mobile.page.locator('[data-testid="sidebar-view-frame"]').boundingBox();
  assert.ok(frame && frame.width === 390, '390 frame');
  assert.deepEqual(mobile.errors, []);
  await mobile.page.close();
});

test('R47: R3-02 官方等待态（backgroundWork/initializing 依官方规则）Clock 优先于有新结果；done 永不列（桌面与390）', { timeout: 120000 }, async () => {
  const now = Date.now();
  const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  const p1 = makeProject('p1', '等待项目');
  const ws = makeWorkspace(p1, 'w-waiting', 'running', { title: '等待状态一览', lastPromptAt: iso(1) });
  const agents = [
    makeAgent(ws, 'wait-permission', { title: '等待授权', status: 'closed', requiresAttention: true, attentionReason: 'permission', lastActivityAt: iso(1000) }),
    makeAgent(ws, 'wait-error', { title: '上次失败', status: 'closed', requiresAttention: true, attentionReason: 'error', lastActivityAt: iso(900) }),
    makeAgent(ws, 'wait-running-bg', { title: '运行中并有后台', status: 'running', backgroundWork: { count: 2 }, lastActivityAt: iso(50) }),
    makeAgent(ws, 'wait-running-plain', { title: '正在运行', status: 'running', lastActivityAt: iso(60) }),
    makeAgent(ws, 'wait-initializing', { title: '启动中仍在等待', status: 'initializing', backgroundWork: { count: 1 }, lastActivityAt: iso(2) }),
    makeAgent(ws, 'wait-finished', { title: '结束但后台未停', status: 'idle', requiresAttention: true, attentionReason: 'finished', backgroundWork: { count: 1 }, lastActivityAt: iso(3) }),
    makeAgent(ws, 'wait-idle', { title: '空闲但有后台', status: 'idle', backgroundWork: { count: 2 }, lastActivityAt: iso(350) }),
    makeAgent(ws, 'wait-closed', { title: '休眠但后台仍跑', status: 'closed', backgroundWork: { count: 3 }, lastActivityAt: iso(400) }),
    makeAgent(ws, 'wait-init-plain', { title: '普通启动中', status: 'initializing', lastActivityAt: iso(4) }),
    makeAgent(ws, 'wait-true-new', { title: '真正的新结果', status: 'idle', requiresAttention: true, attentionReason: 'finished', backgroundWork: { count: 0 }, lastActivityAt: iso(30) }),
  ];
  for (let i = 1; i <= 8; i += 1) {
    agents.push(makeAgent(ws, `wait-idle-tail-${i}`, { title: `普通空闲任务 ${String(i).padStart(2, '0')}`, status: 'idle', lastActivityAt: iso(100 + i) }));
  }
  const data = { hosts: [{ serverId: 'h1', label: '主机一', status: 'online' }], projects: [p1], workspaces: [ws], agents };
  const verifyWaiting = async (page, viewportLabel) => {
  assert.equal((await workspaceRowCount(page, '等待状态一览'))?.text, '9/18', `${viewportLabel}: unified active = needs_confirm 1 + error 1 + running 2 + waiting 4 + needs_review 1 = 9 of 18 visible; only done is non-active`);
    await page.getByRole('button', { name: '展开会话 等待状态一览', exact: true }).click();
    await sessionRow(page, '等待授权').waitFor({ state: 'visible' });
    const expectedVisible = [
      '等待授权', '上次失败', '运行中并有后台', '正在运行',
      '启动中仍在等待', '结束但后台未停', '空闲但有后台', '休眠但后台仍跑',
      '真正的新结果',
    ];
    assert.deepEqual(await sessionTitlesInOrder(page), expectedVisible,
      `${viewportLabel}: official priority needs_input > failed > running > waiting(Clock) > attention; plain initializing is official done and omitted, as are all idle rows`);
    assert.equal(await page.getByRole('button', { name: /^打开会话 / }).count(), 9, `${viewportLabel}: one attention root is below five → no cap and no 显示更多`);
    assert.equal(await page.getByRole('button', { name: '显示更多', exact: true }).count(), 0, `${viewportLabel}: done rows never become a 显示更多 budget`);
    for (const hiddenDone of ['普通启动中', '普通空闲任务 01', '普通空闲任务 08']) {
      assert.equal(await sessionRow(page, hiddenDone).count(), 0, `${viewportLabel}: ${hiddenDone} is official done and never listed`);
    }
    const inspect = (title) => sessionRow(page, title).evaluate((row) => ({
      icons: [...row.querySelectorAll('[data-icon]')].map((node) => node.getAttribute('data-icon')),
      clockColor: (() => {
        const clock = row.querySelector('[data-icon="Clock"]');
        return clock ? getComputedStyle(clock).color : null;
      })(),
      spinner: row.querySelectorAll('[data-activity-indicator="true"]').length,
      dots: row.querySelectorAll('[data-testid="session-new-result-dot"]').length,
      label: row.getAttribute('aria-label') ?? '',
    }));
    for (const title of ['启动中仍在等待', '结束但后台未停', '空闲但有后台', '休眠但后台仍跑']) {
      const waiting = await inspect(title);
      assert.ok(waiting.icons.includes('Clock'), `${viewportLabel} ${title}: host waiting Clock glyph is rendered`);
      assert.deepEqual(waiting.icons, ['Clock'], `${viewportLabel} ${title}: static Clock only, not warning/error/spinner/idle circle/done check`);
      assert.equal(waiting.clockColor, 'rgb(14, 116, 144)', `${viewportLabel} ${title}: calm cyan waiting color from the shared indicatorVisual("waiting")`);
      assert.equal(waiting.spinner, 0);
      assert.equal(waiting.dots, 0, `${viewportLabel} ${title}: background waiting must not render the quiet new-result dot`);
      assert.ok(waiting.label.includes('，等待中，'), `${viewportLabel} ${title}: accessible label follows host Waiting → 等待中`);
    }
    const runningBusy = await inspect('运行中并有后台');
    assert.equal(runningBusy.spinner, 1, `${viewportLabel}: running outranks waiting while the turn is still running`);
    assert.ok(runningBusy.label.includes('，运行中，') && runningBusy.dots === 0);
    const realNew = await inspect('真正的新结果');
    assert.equal(realNew.dots, 1);
  assert.ok(realNew.label.includes('，待查看，') && !realNew.icons.includes('Clock'));
    await shot(page, `r47-r5-waiting-${viewportLabel}.png`);
    assert.ok((await inspect('休眠但后台仍跑')).icons.includes('Clock'), `${viewportLabel}: closed waiting row keeps the same Clock style`);
  assert.equal((await workspaceRowCount(page, '等待状态一览'))?.text, '9/18');
  };
  const desktop = await openPage({ width: 1280, height: 900 });
  await seedAndMount(desktop.page, { data });
  await verifyWaiting(desktop.page, 'desktop');
  assert.deepEqual(desktop.errors, []);
  await desktop.page.close();
  const mobile = await openPage({ width: 390, height: 844 });
  await setFrameWidth(mobile.page, 390);
  await seedAndMount(mobile.page, { data });
  await verifyWaiting(mobile.page, 'mobile-390');
  const frame = await mobile.page.locator('[data-testid="sidebar-view-frame"]').boundingBox();
  assert.ok(frame && frame.width === 390, '390 frame');
  assert.deepEqual(mobile.errors, []);
  await mobile.page.close();
});

test('R47: R3-01 跨主机同ID会话各自独立渲染/跳转/归档，影响计数不串主机', { timeout: 120000 }, async () => {
  const { page, errors } = await openPage({ width: 1280, height: 900 });
  const nowIso = new Date().toISOString();
  const p1 = makeProject('p1', '主机一项目', 'h1');
  const p2 = makeProject('p2', '主机二项目', 'h2');
  const w1 = makeWorkspace(p1, 'w-one', 'done', { title: '主机一工作区' });
  const w2 = makeWorkspace(p2, 'w-two', 'done', { title: '主机二工作区' });
  // R72: the same bare ids "same" and "dup" exist as TOP-LEVEL sessions on
  // both hosts, so both are independently listed. Their descendants are child
  // rows: never listed/counted, yet still counted by the parent archive impact.
  const unread = { status: 'idle', requiresAttention: true, attentionReason: 'finished' };
  const h1Root = makeAgent(w1, 'same', { ...unread, title: '甲主机根会话', lastActivityAt: nowIso });
  const h1L = makeAgent(w1, 'l', { title: '甲主机隐藏子会话', status: 'idle', parentAgent: h1Root.ref, lastActivityAt: nowIso });
  const h1LC = makeAgent(w1, 'lc', { title: '甲主机隐藏孙会话', status: 'idle', parentAgent: h1L.ref, lastActivityAt: nowIso });
  const h1Dup = makeAgent(w1, 'dup', { ...unread, title: '甲主机同名会话', lastActivityAt: nowIso });
  const h1DupChild = makeAgent(w1, 'h1-dup-child', { title: '甲主机同名会话的子会话', status: 'idle', parentAgent: h1Dup.ref, lastActivityAt: nowIso });
  const h2SameRoot = makeAgent(w2, 'same', { ...unread, title: '乙主机同名根', lastActivityAt: nowIso });
  const h2SameChild = makeAgent(w2, 'uc', { title: '乙主机同名根的子会话', status: 'idle', parentAgent: h2SameRoot.ref, lastActivityAt: nowIso });
  const h2Dup = makeAgent(w2, 'dup', { title: '乙主机同名运行会话', status: 'running', lastActivityAt: nowIso });
  const h2DupChild = makeAgent(w2, 'rc', { title: '乙主机同名运行会话的子会话', status: 'idle', parentAgent: h2Dup.ref, lastActivityAt: nowIso });
  const h2CrossChild = makeAgent(w2, 'h2-cross-child', { title: '乙主机上的跨主机子会话', status: 'running', parentAgent: h1Root.ref, lastActivityAt: nowIso });
  await seedAndMount(page, {
    data: {
      hosts: [{ serverId: 'h1', label: '主机一', status: 'online' }, { serverId: 'h2', label: '主机二', status: 'online' }],
      projects: [p1, p2], workspaces: [w1, w2],
      agents: [h1Root, h1L, h1LC, h1Dup, h1DupChild, h2SameRoot, h2SameChild, h2Dup, h2DupChild, h2CrossChild],
    },
  });
  // R72 counts only the two top-level sessions per workspace.
  assert.equal((await workspaceRowCount(page, '主机一工作区'))?.text, '2/2', 'h1 workspace counts its two top-level green needs_review sessions only (both active of 2)');
  assert.equal((await workspaceRowCount(page, '主机二工作区'))?.text, '2/2', 'h2 workspace counts green needs_review root + running dup only (both active of 2)');
  await page.getByRole('button', { name: '展开会话 主机一工作区', exact: true }).click();
  await page.getByRole('button', { name: '展开会话 主机二工作区', exact: true }).click();
  await sessionRow(page, '甲主机同名会话').waitFor({ state: 'visible' });
  await sessionRow(page, '乙主机同名运行会话').waitFor({ state: 'visible' });
  assert.equal(await sessionRow(page, '甲主机根会话').count(), 1);
  assert.equal(await sessionRow(page, '乙主机同名根').count(), 1);
  assert.equal(await sessionOpenCount(page), 4, 'exactly the four top-level same-id sessions render across both hosts');
  for (const childTitle of ['甲主机隐藏子会话', '甲主机隐藏孙会话', '甲主机同名会话的子会话', '乙主机同名根的子会话', '乙主机同名运行会话的子会话', '乙主机上的跨主机子会话']) {
    assert.equal(await sessionRow(page, childTitle).count(), 0, `R72: child ${childTitle} is not rendered`);
    assert.equal(await page.getByText(childTitle, { exact: true }).count(), 0, `R72: child title ${childTitle} is absent from the DOM`);
  }
  assert.equal(await page.getByText(/^来自 /).count(), 0, 'R72: no cross-host origin sub-line is shown');

  // Both bare "dup" rows coexist as independent top-level rows; each jump
  // passes the full host-qualified agent ref, never a bare id.
  assert.ok((await sessionRow(page, '乙主机同名运行会话').getAttribute('aria-label')).includes('，运行中，'));
  await sessionRow(page, '乙主机同名运行会话').click();
  await page.waitForFunction(() => window.fixture.openedAgents.some((ref) => ref.hostId === 'h2' && ref.id === 'dup'));
  assert.deepEqual(await page.evaluate(() => window.fixture.openedAgents.at(-1)), h2Dup.ref, 'row jump passes the full h2 agent ref, not bare dup');
  await sessionRow(page, '甲主机同名会话').click();
  await page.waitForFunction(() => window.fixture.openedAgents.some((ref) => ref.hostId === 'h1' && ref.id === 'dup'));
  assert.deepEqual(await page.evaluate(() => window.fixture.openedAgents.at(-1)), h1Dup.ref, 'row jump passes the full h1 agent ref for the other same-id row');

  const openArchiveDialog = async (title) => {
    await page.getByRole('button', { name: `会话操作 ${title}`, exact: true }).click();
    await page.getByRole('menuitem', { name: '归档会话', exact: true }).click();
    await page.getByText(`归档「${title}」？`, { exact: true }).waitFor({ state: 'visible' });
  };
  const cancelDialog = async (title) => {
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await page.getByText(`归档「${title}」？`, { exact: true }).waitFor({ state: 'detached' });
  };

  // h1 root id "same": local h1 L→LC (2 archived, both hidden from display).
  // h2's cross-host child of h1 root and h2's own same-id root are excluded.
  await openArchiveDialog('甲主机根会话');
  assert.ok(await page.getByText('连同 2 个子会话', { exact: true }).isVisible(), 'host-qualified cascade still counts only hidden h1 L and LC (2), never h2 same-id rows');
  assert.equal(/另有|跨主机|将一并归档/.test(await page.evaluate(() => document.querySelector('[data-rn-modal]').innerText)), false, 'cross-host disclosure removed from compact copy');
  await shot(page, 'r47-r5-cross-host-id-root.png');
  await cancelDialog('甲主机根会话');

  // h2 unrelated root id "same" owns only uc; it must not absorb h1's rows.
  await openArchiveDialog('乙主机同名根');
  assert.ok(await page.getByText('连同 1 个子会话', { exact: true }).isVisible());
  await cancelDialog('乙主机同名根');

  // h1 top-level dup owns only its hidden local child; h2's same-id top-level
  // running dup and its child are not descendants. Confirming removes exactly
  // the h1 row/ref and leaves h2's same-id top-level row visible.
  await openArchiveDialog('甲主机同名会话');
  assert.ok(await page.getByText('连同 1 个子会话', { exact: true }).isVisible(), 'h1 dup archive warning counts only its one hidden local child');
  assert.equal(/另有|跨主机|将一并归档/.test(await page.evaluate(() => document.querySelector('[data-rn-modal]').innerText)), false, 'no foreign branch belongs to h1 dup');
  await shot(page, 'r47-r5-cross-host-id-dup.png');
  await page.getByRole('button', { name: '归档', exact: true }).click();
  await page.waitForFunction(() => window.fixture.agentArchiveCalls.length === 1);
  assert.deepEqual(await page.evaluate(() => window.fixture.agentArchiveCalls[0]), {
    key: h1Dup.ref.key, id: 'dup', hostId: 'h1',
  });
  await sessionRow(page, '甲主机同名会话').waitFor({ state: 'detached' });
  assert.equal(await sessionRow(page, '甲主机同名会话的子会话').count(), 0, 'the hidden child of the archived h1 row stays unlisted');
  assert.equal(await sessionRow(page, '乙主机同名运行会话').count(), 1, 'archiving h1 dup never removes h2 same-id top-level row');
  assert.ok((await sessionRow(page, '乙主机同名运行会话').getAttribute('aria-label')).includes('，运行中，'));
  assert.equal(await sessionOpenCount(page), 3, 'after archiving h1 dup only the three remaining top-level rows render');
  assert.deepEqual(errors, []);
  await page.close();
});

test('R47: R6紧凑确认框——纯浮层、小号按钮、单行说明与全部确认场景（桌面/300/390）', { timeout: 240000 }, async () => {
  const now = Date.now();
  const iso = (secondsAgo) => new Date(now - secondsAgo * 1000).toISOString();
  for (const width of [1280, 300, 390]) {
    const suffix = width === 1280 ? 'desktop' : String(width);
    const viewport = width === 390 ? { width: 390, height: 844 } : width === 300 ? { width: 1280, height: 900 } : { width: 1280, height: 900 };
    // Workspace menu, normal archive, rename, and project removal on one page.
    const { page, errors } = await openPage(viewport);
    if (width !== 1280) await setFrameWidth(page, width);
    await seedAndMount(page);
    const before = await listRowPositions(page);
    assert.ok(before.length >= 5, `${suffix}: list rows are rendered`);
    await page.getByRole('button', { name: '工作区操作 运行工作区', exact: true }).click();
    await page.getByRole('menuitem', { name: '归档工作区', exact: true }).waitFor({ state: 'visible' });
    await settleFrames(page);
    assert.deepEqual(await listRowPositions(page), before, `${suffix}: opening the first-step floating action menu never moves list rows`);
    await shot(page, `r47-r6-menu-${suffix}.png`);
    await page.getByRole('menuitem', { name: '归档工作区', exact: true }).click();
    let copy = await readConfirmationCopy(page, '归档');
    assertCompactConfirmationCopy(copy, {
      title: '归档「运行工作区」？', description: '将中断 1 个活跃代理', confirm: '归档', width: 232,
      context: `${suffix}·归档工作区`,
    });
    const wsGeometry = await settleFloatingMenuLayout(page, '归档', '工作区操作 运行工作区');
    assertFloatingMenuLayout(wsGeometry, `${suffix}·归档工作区`, { expectedWidth: 232 });
    assert.deepEqual(await listRowPositions(page), before, `${suffix}: archive confirmation floats without inserting any spacer`);
    await shot(page, `r47-r6-workspace-archive-${suffix}.png`);
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await page.getByRole('button', { name: '取消', exact: true }).waitFor({ state: 'detached' });
    await settleFrames(page);
    assert.deepEqual(await listRowPositions(page), before, `${suffix}: closing restores the exact list row positions`);

    await page.getByRole('button', { name: '工作区操作 运行工作区', exact: true }).click();
    await page.getByRole('menuitem', { name: '重命名', exact: true }).click();
    copy = await readConfirmationCopy(page, '保存');
    assertCompactConfirmationCopy(copy, { title: '重命名工作区', confirm: '保存', width: 244, context: `${suffix}·重命名工作区` });
    assertFloatingMenuLayout(await settleFloatingMenuLayout(page, '保存', '工作区操作 运行工作区'), `${suffix}·重命名工作区`, { expectedWidth: 244 });
    assert.deepEqual(await listRowPositions(page), before, `${suffix}: rename panel floats without moving rows`);
    await shot(page, `r47-r6-workspace-rename-${suffix}.png`);
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await page.getByRole('button', { name: '取消', exact: true }).waitFor({ state: 'detached' });
    await settleFrames(page);
    assert.deepEqual(await listRowPositions(page), before);

    await page.getByRole('button', { name: '项目操作 演示项目', exact: true }).click();
    await page.getByRole('menuitem', { name: '移除项目', exact: true }).click();
    copy = await readConfirmationCopy(page, '移除');
    assertCompactConfirmationCopy(copy, {
      title: '移除「演示项目」？', description: '归档 2 个工作区并中断 1 个代理', confirm: '移除', width: 244,
      context: `${suffix}·移除项目`,
    });
    assertFloatingMenuLayout(await settleFloatingMenuLayout(page, '移除', '项目操作 演示项目'), `${suffix}·移除项目`, { expectedWidth: 244 });
    assert.deepEqual(await listRowPositions(page), before, `${suffix}: project removal floats above unchanged list rows`);
    await shot(page, `r47-r6-project-remove-${suffix}.png`);
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await page.getByRole('button', { name: '取消', exact: true }).waitFor({ state: 'detached' });
    await settleFrames(page);
    assert.deepEqual(await listRowPositions(page), before);
    assert.deepEqual(errors, []);
    await page.close();

    // Host returns a true loss warning: it must stay fully readable on the
    // force step; only the static boilerplate is gone.
    const forced = await openPage(viewport);
    if (width !== 1280) await setFrameWidth(forced.page, width);
    const lossWarning = '仍有未提交改动，强制归档会丢失这些更改。';
    await forced.page.evaluate((message) => window.fixture.setArchiveWarnings([{ code: 'workspace.dirty', message }]), lossWarning);
    await seedAndMount(forced.page);
    const forcedBefore = await listRowPositions(forced.page);
    await openArchivePanel(forced.page, '运行工作区');
    await forced.page.getByRole('button', { name: '归档', exact: true }).click();
    copy = await readConfirmationCopy(forced.page, '强制归档');
    assert.deepEqual(copy.buttons.map((entry) => entry.label), ['取消', '强制归档'], `${suffix}: force uses short buttons`);
    assert.equal(copy.body[0].text, '归档「运行工作区」？');
    assert.equal(copy.body[1].text, '主机阻止了本次归档：');
    assert.ok(copy.body.some((entry) => entry.text.includes(lossWarning)), `${suffix}: host loss warning remains fully visible, not swallowed`);
    assert.equal(copy.body.some((entry) => entry.text.includes('跳过这些检查')), false, `${suffix}: verbose force boilerplate removed`);
    assert.equal(copy.body.some((entry) => entry.text.includes('归档后从侧边栏隐藏')), false);
    assertFloatingMenuLayout(await settleFloatingMenuLayout(forced.page, '强制归档', '工作区操作 运行工作区'), `${suffix}·强制归档`, { expectedWidth: 232 });
    assert.deepEqual(await listRowPositions(forced.page), forcedBefore, `${suffix}: host warnings update floating content without shifting any row`);
    await shot(forced.page, `r47-r6-workspace-force-${suffix}.png`);
    await forced.page.getByRole('button', { name: '取消', exact: true }).click();
    await forced.page.getByRole('button', { name: '取消', exact: true }).waitFor({ state: 'detached' });
    await settleFrames(forced.page);
    assert.deepEqual(await listRowPositions(forced.page), forcedBefore);
    assert.deepEqual(forced.errors, []);
    await forced.page.close();

    // Four decisive session templates + no-explanation quiet case + long title.
    const sessionPage = await openPage(viewport);
    if (width !== 1280) await setFrameWidth(sessionPage.page, width);
    const p = makeProject('p-copy', '文案项目');
    const ws = makeWorkspace(p, 'w-copy', 'done', { title: '归档文案工作区', lastPromptAt: iso(1) });
    const agents = [];
    const addRoot = (id, title, status, seconds) => {
      // Raw-idle roots need the official attention (finished unread) bucket to be
      // listed; their archive consequence still reads raw status/children only.
      const officialListed = status === 'idle' ? { requiresAttention: true, attentionReason: 'finished' } : {};
      const row = makeAgent(ws, id, { title, status, ...officialListed, lastActivityAt: iso(seconds) });
      agents.push(row);
      return row;
    };
    const addChildren = (parent, count, runningCount, prefix) => {
      for (let i = 0; i < count; i += 1) {
        agents.push(makeAgent(ws, `${prefix}-${i + 1}`, {
          title: `${prefix}子会话 ${i + 1}`, status: i < runningCount ? 'running' : 'idle',
          parentAgent: parent.ref, lastActivityAt: iso(20 + i),
        }));
      }
    };
    addChildren(addRoot('copy-parent-running', '父会话三名运行', 'idle', 10), 4, 3, 'copy-r');
    addChildren(addRoot('copy-parent-idle', '父会话均未运行', 'idle', 11), 4, 0, 'copy-i');
    addRoot('copy-self-running', '独自运行', 'running', 12);
    addChildren(addRoot('copy-self-and-children', '自身与子会话运行', 'running', 13), 4, 3, 'copy-s');
    addRoot('copy-quiet', '安静归档', 'idle', 14);
    const longTitle = '这是一个非常非常长的会话名称用于验证归档确认标题只显示一行并在末尾截断而不会撑高面板或挤出底部按钮';
    addRoot('copy-long-title', longTitle, 'idle', 15);
    await seedAndMount(sessionPage.page, {
      data: { hosts: [{ serverId: 'h1', label: '主机一', status: 'online' }], projects: [p], workspaces: [ws], agents },
    });
    await sessionPage.page.getByRole('button', { name: '展开会话 归档文案工作区', exact: true }).click();
    await sessionRow(sessionPage.page, '安静归档').waitFor({ state: 'visible' });
    if (await sessionPage.page.getByRole('button', { name: '显示更多', exact: true }).count()) {
      await sessionPage.page.getByRole('button', { name: '显示更多', exact: true }).click();
    }
    await sessionRow(sessionPage.page, longTitle).waitFor({ state: 'visible' });
    const beforeSessions = await listRowPositions(sessionPage.page);
    const cases = [
      { title: '父会话三名运行', desc: '连同 4 个子会话，3 个运行中将中断', shot: 'session-children-running' },
      { title: '父会话均未运行', desc: '连同 4 个子会话', shot: 'session-children-idle' },
      { title: '独自运行', desc: '正在运行，将中断', shot: 'session-self-running' },
      { title: '自身与子会话运行', desc: '连同 4 个子会话，共 4 个运行中将中断', shot: 'session-self-and-children' },
      { title: '安静归档', desc: null, shot: 'session-quiet' },
      { title: longTitle, desc: null, shot: 'session-long-title' },
    ];
    for (const entry of cases) {
      await sessionPage.page.getByRole('button', { name: `会话操作 ${entry.title}`, exact: true }).click();
      await sessionPage.page.getByRole('menuitem', { name: '归档会话', exact: true }).click();
      copy = await readConfirmationCopy(sessionPage.page, '归档');
      assertCompactConfirmationCopy(copy, {
        title: `归档「${entry.title}」？`, description: entry.desc, confirm: '归档', width: 244,
        context: `${suffix}·${entry.shot}`,
      });
      if (entry.title === longTitle) {
        assert.equal(copy.body[0].textOverflow, 'ellipsis', `${suffix}: truncation uses an ellipsis`);
        assert.ok(copy.body[0].width <= 244 && entry.title.length > 40, `${suffix}: an overlong session name stays within the one-line title box`);
      }
      if (entry.desc && entry.desc.includes('运行')) assert.equal(copy.body[1].fontWeight, '400', `${suffix}: consequence text stays regular-weight one-liner`);
      assertFloatingMenuLayout(
        await settleFloatingMenuLayout(sessionPage.page, '归档', `会话操作 ${entry.title}`),
        `${suffix}·${entry.shot}`, { expectedWidth: 244 },
      );
      assert.deepEqual(await listRowPositions(sessionPage.page), beforeSessions, `${suffix}·${entry.shot}: opening overlays without moving rows`);
      await shot(sessionPage.page, `r47-r6-${entry.shot}-${suffix}.png`);
      const rendered = await sessionPage.page.evaluate(() => document.querySelector('[data-rn-modal]').innerText);
      for (const removed of ['归档后将从侧边栏隐藏', '跨主机子会话未计入', '会保留并脱离', '将一并归档', '另有', '的子会话会保留']) {
        assert.equal(rendered.includes(removed), false, `${suffix}: removed verbose phrase ${removed} must not be rendered`);
      }
      await sessionPage.page.getByRole('button', { name: '取消', exact: true }).click();
      await sessionPage.page.getByRole('button', { name: '取消', exact: true }).waitFor({ state: 'detached' });
      await settleFrames(sessionPage.page);
      assert.deepEqual(await listRowPositions(sessionPage.page), beforeSessions, `${suffix}·${entry.shot}: closing overlays without moving rows`);
    }
    assert.deepEqual(sessionPage.errors, []);
    await sessionPage.page.close();
  }
});

test('R47: 设置页显示后台会话开关默认关闭并持久化，开启后展示后台会话', { timeout: 90000 }, async () => {
  const { page, errors } = await openPage();
  const now = Date.now();
  const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  const p1 = makeProject('p1', '演示项目');
  const mixed = makeWorkspace(p1, 'w-mixed', 'running', { title: '混合工作区' });
  const onlyBg = makeWorkspace(p1, 'w-only-bg', 'running', { title: '仅后台工作区' });
  // Main finished-unread maps to green active needs_review; background sessions stay hidden until opted in.
  const normal = makeAgent(mixed, 'mx-normal', { title: '普通会话', status: 'idle', requiresAttention: true, attentionReason: 'finished', lastActivityAt: iso(1) });
  const helper = makeAgent(mixed, 'mx-bg', { title: '后台帮手', status: 'running', background: true, lastActivityAt: iso(2) });
  const lonely = makeAgent(onlyBg, 'bg-only', { title: '孤立后台会话', status: 'running', background: true, lastActivityAt: iso(3) });
  await seedAndMount(page, {
    data: { hosts: [{ serverId: 'h1', label: '主机一', status: 'online' }], projects: [p1], workspaces: [mixed, onlyBg], agents: [normal, helper, lonely] },
  });
  const mixedHidden = await workspaceRowCount(page, '混合工作区');
  assert.equal(mixedHidden?.text, '1/1', 'only the normal main needs_review session is visible while background sessions are off, so it is the one active of one total');
  assert.equal(mixedHidden?.spans.length, 2, 'active numerator renders with its slash total');
  assert.equal(mixedHidden?.spans[0].color, 'rgb(34, 197, 94)', 'needs_review active numerator uses green statusSuccess');
  assert.equal(await workspaceRowCount(page, '仅后台工作区'), null, 'a workspace with no visible sessions renders no count badge');
  assert.equal(await page.getByRole('button', { name: '展开会话 仅后台工作区', exact: true }).count(), 0, 'a workspace with no visible sessions shows no arrow');
  assert.equal(await page.getByText('仅后台工作区', { exact: true }).count(), 1, 'the workspace row itself is still present');
  await mountSettings(page);
  const toggle = page.getByRole('switch', { name: '显示后台会话', exact: true });
  assert.equal(await toggle.getAttribute('aria-checked'), 'false');
  assert.ok(await page.getByText('后台帮手', { exact: true }).count() === 0);
  await toggle.click();
  await page.waitForFunction(() => window.fixture.settings.values.showBackgroundSessions === true);
  assert.equal(await page.getByRole('switch', { name: '显示后台会话', exact: true }).getAttribute('aria-checked'), 'true');
  await waitWorkspaceCount(page, '混合工作区', '2/2');
  await page.getByRole('button', { name: '展开会话 混合工作区', exact: true }).click();
  await sessionRow(page, '后台帮手').waitFor({ state: 'visible' });
  assert.ok(await sessionRow(page, '普通会话').isVisible());
  assert.ok(await page.getByRole('button', { name: '展开会话 仅后台工作区', exact: true }).isVisible(), 'the background-only workspace gains an arrow once its session is visible');
  await page.getByRole('button', { name: '展开会话 仅后台工作区', exact: true }).click();
  await sessionRow(page, '孤立后台会话').waitFor({ state: 'visible' });
  assert.deepEqual(await page.evaluate(() => window.fixture.settings.values.expandedWorkspaceSessions), [mixed.ref.key, onlyBg.ref.key]);
  assert.ok(await page.evaluate(() => window.fixture.saveCalls.some((call) => call.values.showBackgroundSessions === true)));
  await shot(page, 'r47-background-sessions-on.png');
  // Turning the setting off again hides both background rows and removes the arrow of the background-only workspace.
  await toggle.click();
  await page.waitForFunction(() => window.fixture.settings.values.showBackgroundSessions === false);
  await page.waitForFunction(() => !document.body.innerText.includes('后台帮手') && !document.body.innerText.includes('孤立后台会话'));
  assert.equal(await page.getByRole('button', { name: '展开会话 仅后台工作区', exact: true }).count(), 0);
  assert.ok(await page.getByRole('button', { name: '折叠会话 混合工作区', exact: true }).isVisible(), 'the mixed workspace stays expanded for its visible normal session');
  assert.deepEqual(await page.evaluate(() => window.fixture.settings.values.expandedWorkspaceSessions), [mixed.ref.key, onlyBg.ref.key]);
  assert.deepEqual(errors, []);
  await page.close();
});

test('R47: 归档失败保留菜单且不自动重发，结果未知时只发一次并明确提示', { timeout: 90000 }, async () => {
  const { page, errors } = await openPage();
  const p1 = makeProject('p1', '演示项目');
  const ws = makeWorkspace(p1, 'w-fail', 'done', { title: '归档测试工作区' });
  const target = makeAgent(ws, 'fail-target', { title: '待归档会话', status: 'idle', requiresAttention: true, attentionReason: 'finished', lastActivityAt: new Date().toISOString() });
  await seedAndMount(page, { data: { hosts: [{ serverId: 'h1', label: '主机一', status: 'online' }], projects: [p1], workspaces: [ws], agents: [target] } });
  await page.getByRole('button', { name: '展开会话 归档测试工作区', exact: true }).click();
  await sessionRow(page, '待归档会话').waitFor({ state: 'visible' });

  // Known rejection: toast is funneled, confirm panel stays open, no automatic retry.
  await page.evaluate(() => {
    window.fixture.agentArchiveImpl = async () => { throw new Error('archive rejected by host policy'); };
  });
  await page.getByRole('button', { name: '会话操作 待归档会话', exact: true }).click();
  await page.getByRole('menuitem', { name: '归档会话', exact: true }).click();
  await page.getByRole('button', { name: '归档', exact: true }).click();
  await page.waitForFunction(() => window.fixture.toasts.some((toast) => toast.kind === 'error' && toast.message.includes('archive rejected by host policy')));
  const knownToast = await page.evaluate(() => window.fixture.toasts.find((toast) => toast.kind === 'error').message);
  assert.ok(knownToast.startsWith('操作失败：'), `known failure gains the funnel prefix: ${knownToast}`);
  await page.waitForTimeout(350);
  assert.equal(await page.evaluate(() => window.fixture.agentArchiveCalls.length), 1, 'a rejected archive is never retried automatically');
  assert.ok(await page.getByText('归档「待归档会话」？', { exact: true }).isVisible(), 'the confirmation panel remains open after a known failure');
  assert.ok(await page.getByRole('button', { name: '归档', exact: true }).isEnabled(), 'manual retry stays possible for a definite failure');
  assert.ok(await sessionRow(page, '待归档会话').isVisible());
  await page.getByRole('button', { name: '取消', exact: true }).click();

  // Unknown outcome: timeout after send -> explicit unknown message, one call only, no resubmit.
  await page.evaluate(() => {
    window.fixture.agentArchiveImpl = async () => {
      await new Promise((resolve) => setTimeout(resolve, 80));
      throw Object.assign(new Error('Request timed out'), { code: 'DAEMON_CONNECTION_LOST' });
    };
  });
  await page.getByRole('button', { name: '会话操作 待归档会话', exact: true }).click();
  await page.getByRole('menuitem', { name: '归档会话', exact: true }).click();
  await page.getByRole('button', { name: '归档', exact: true }).click();
  await page.getByText('归档中…', { exact: true }).waitFor({ state: 'visible' });
  const unknown = '归档结果未知，未自动重发，请刷新核对会话状态。';
  await page.waitForFunction((message) => window.fixture.toasts.some((toast) => toast.kind === 'error' && toast.message === message), unknown);
  await page.getByText(unknown, { exact: true }).first().waitFor({ state: 'visible' });
  const blocked = page.getByRole('button', { name: '结果未知', exact: true });
  await blocked.waitFor({ state: 'visible' });
  assert.equal(await blocked.getAttribute('aria-disabled'), 'true', 'unknown outcome disables resubmission');
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => window.fixture.agentArchiveCalls.length), 2, 'only the manual first attempt plus the unknown-outcome attempt were sent');
  assert.ok(await sessionRow(page, '待归档会话').isVisible(), 'an unknown outcome never pretends the session was archived');
  await shot(page, 'r47-archive-unknown-outcome.png');
  assert.deepEqual(errors, []);
  await page.close();
});

test('R47: 主机离线列出缓存会话，跳转/归档失败可读不白屏', { timeout: 90000 }, async () => {
  const { page, errors } = await openPage();
  const p1 = makeProject('p1', '演示项目');
  const p2 = makeProject('p2', '离线项目', 'h2');
  const online = makeWorkspace(p1, 'w-online', 'done', { title: '在线工作区' });
  const offline = makeWorkspace(p2, 'w-offline', 'done', { title: '离线工作区' });
  const onlineAgent = makeAgent(online, 'on-1', { title: '在线会话', status: 'running', lastActivityAt: new Date().toISOString() });
  // Offline host has no live subscription: the same official function over reduced
  // public fields still lists official attention (有新结果); official done rows never list.
  const offlineAgent = makeAgent(offline, 'off-1', { title: '离线缓存会话', status: 'idle', requiresAttention: true, attentionReason: 'finished', lastActivityAt: new Date(Date.now() - 120_000).toISOString() });
  await seedAndMount(page, {
    data: {
      hosts: [{ serverId: 'h1', label: '主机一', status: 'online' }, { serverId: 'h2', label: '主机二', status: 'offline' }],
      projects: [p1, p2], workspaces: [online, offline], agents: [onlineAgent, offlineAgent],
    },
  });
  assert.ok(await page.getByText('离线', { exact: true }).first().isVisible(), 'the offline host header names its status');
  await page.getByRole('button', { name: '展开会话 离线工作区', exact: true }).click();
  await sessionRow(page, '离线缓存会话').waitFor({ state: 'visible' });
  assert.ok(((await sessionRow(page, '离线缓存会话').getAttribute('aria-label')) ?? '').includes('，待查看，'), 'offline reduced fields still map official attention through the unified machine (needs_review → 待查看)');
  await page.evaluate(() => {
    window.fixture.openAgentImpl = () => { throw new Error('Paseo host is disconnected: h2'); };
  });
  await sessionRow(page, '离线缓存会话').click();
  await page.waitForFunction(() => window.fixture.toasts.some((toast) => toast.kind === 'error' && toast.message.includes('Paseo host is disconnected: h2')));
  assert.ok(await page.getByText('离线缓存会话', { exact: true }).isVisible(), 'the UI stays alive after a failed cross-host jump');
  assert.ok(await page.getByRole('button', { name: '展开会话 在线工作区', exact: true }).isVisible());

  await page.evaluate(() => {
    window.fixture.agentArchiveImpl = async () => { throw new Error('Paseo host is disconnected: h2'); };
  });
  await page.getByRole('button', { name: '会话操作 离线缓存会话', exact: true }).click();
  await page.getByRole('menuitem', { name: '归档会话', exact: true }).click();
  await page.getByRole('button', { name: '归档', exact: true }).click();
  await page.waitForFunction(() => window.fixture.toasts.some((toast) => toast.kind === 'error' && toast.message.includes('操作失败：Paseo host is disconnected: h2')));
  assert.equal(await page.evaluate(() => window.fixture.agentArchiveCalls.length), 1);
  assert.ok(await page.getByText('归档「离线缓存会话」？', { exact: true }).isVisible(), 'offline archive failure keeps the menu usable');
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await shot(page, 'r47-offline-host.png');

  // Reconnect: the same expanded workspace survives, and session updates refresh in place.
  await page.evaluate(() => {
    window.fixture.openAgentImpl = null;
    window.fixture.seed({ hosts: [{ serverId: 'h1', label: '主机一', status: 'online' }, { serverId: 'h2', label: '主机二', status: 'online' }] });
  });
  await page.waitForFunction(() => ![...document.querySelectorAll('span')].some((node) => node.textContent === '离线'));
  assert.ok(await sessionRow(page, '离线缓存会话').isVisible(), 'expanded state survives an offline -> online transition');
  assert.deepEqual(await page.evaluate(() => window.fixture.settings.values.expandedWorkspaceSessions), [offline.ref.key]);
  await page.evaluate(() => {
    const updated = window.fixture.agents.map((agent) => agent.id === 'off-1' ? { ...agent, title: '重连后的会话标题', status: 'running' } : agent);
    window.fixture.seed({ agents: updated });
  });
  await page.waitForFunction(() => document.body.innerText.includes('重连后的会话标题'));
  assert.ok(((await sessionRow(page, '重连后的会话标题').getAttribute('aria-label')) ?? '').includes('，运行中，'));
  assert.deepEqual(await page.evaluate(() => window.fixture.settings.values.expandedWorkspaceSessions), [offline.ref.key]);
  assert.deepEqual(errors, []);
  await page.close();
});

test('R47: 按主机、按状态、置顶区三处会话行为与令牌一致', { timeout: 90000 }, async () => {
  const { page, errors } = await openPage();
  const nowIso = new Date().toISOString();
  const p1 = makeProject('p1', '演示项目');
  const pinned = makeWorkspace(p1, 'w-pinned', 'running', { title: '置顶工作区', pinnedAt: nowIso, lastPromptAt: nowIso });
  const waiting = makeWorkspace(p1, 'w-waiting', 'waiting', { title: '状态工作区', lastActivityAt: nowIso });
  const pRun = makeAgent(pinned, 'p-run', { title: '置顶运行', status: 'running', lastActivityAt: nowIso });
  const pAttention = makeAgent(pinned, 'p-attention', { title: '置顶待查看', status: 'idle', requiresAttention: true, attentionReason: 'permission', lastActivityAt: nowIso });
  const pClosed = makeAgent(pinned, 'p-closed', { title: '置顶休眠', status: 'closed', lastActivityAt: nowIso });
  const sAttention = makeAgent(waiting, 's-attention', { title: '状态待查看', status: 'idle', requiresAttention: true, attentionReason: 'permission', lastActivityAt: nowIso });
  const sClosed = makeAgent(waiting, 's-closed', { title: '状态空闲', status: 'closed', lastActivityAt: nowIso });
  await seedAndMount(page, {
    data: { hosts: [{ serverId: 'h1', label: '主机一', status: 'online' }], projects: [p1], workspaces: [pinned, waiting], agents: [pRun, pAttention, pClosed, sAttention, sClosed] },
  });

  // --- host view + pinned section (same WorkspaceRow rendered twice for one workspace) ---
  assert.equal(await page.getByRole('button', { name: '展开会话 置顶工作区', exact: true }).count(), 2, 'pinned and project sections both expose the arrow');
  const pinnedCopies = await page.evaluate(() => [...document.querySelectorAll('[role="button"]')]
    .filter((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开工作区 置顶工作区，'))
    .map((button) => {
      const badge = button.parentElement?.querySelector('[data-testid="workspace-session-count"]');
      return badge ? [...badge.querySelectorAll('span')].map((span) => span.textContent).join('') : null;
    }));
  assert.deepEqual(pinnedCopies, ['2/3', '2/3'], 'R160: both copies carry the same active/total count (running + needs-attention = 2 active of 3 visible)');
  assert.equal(await page.getByText(/个会话 · .*运行中/).count(), 0, 'R160: no old summary text remains in any view');
  assert.equal(await page.getByRole('button', { name: '展开会话 状态工作区', exact: true }).count(), 1);
  assert.equal((await workspaceRowCount(page, '状态工作区'))?.text, '1/2', 'R160: the waiting workspace shows needs-attention 1 of 2 visible');
  await page.getByRole('button', { name: '展开会话 置顶工作区', exact: true }).first().click();
  await sessionRow(page, '置顶运行').first().waitFor({ state: 'visible' });
  assert.equal(await page.getByRole('button', { name: /^打开会话 置顶运行，/ }).count(), 2, 'both copies reveal the same sessions');
  assert.equal(await page.getByRole('button', { name: /^打开会话 置顶待查看，/ }).count(), 2);
  assert.equal(await page.getByRole('button', { name: /^打开会话 置顶休眠，/ }).count(), 0, 'official done 置顶休眠 is omitted from both expanded copies (still in denominator 3)');
  assert.deepEqual(await page.evaluate(() => window.fixture.settings.values.expandedWorkspaceSessions), [pinned.ref.key]);

  const tokens = await page.evaluate(() => {
    const workspaceButton = [...document.querySelectorAll('[role="button"]')].find((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开工作区 置顶工作区，'));
    const sessionButton = [...document.querySelectorAll('[role="button"]')].find((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开会话 置顶运行，'));
    const wsTitle = [...workspaceButton.querySelectorAll('span')].find((node) => node.textContent === '置顶工作区');
    const sessTitle = [...sessionButton.querySelectorAll('span')].find((node) => node.textContent === '置顶运行');
    const time = [...sessionButton.querySelectorAll('span')].find((node) => node.textContent === '刚刚');
    const wsStyle = getComputedStyle(wsTitle);
    const sessStyle = getComputedStyle(sessTitle);
    const timeStyle = getComputedStyle(time);
    return {
      ws: { fontSize: wsStyle.fontSize, lineHeight: wsStyle.lineHeight, color: wsStyle.color },
      sess: { fontSize: sessStyle.fontSize, lineHeight: sessStyle.lineHeight, color: sessStyle.color },
      time: { fontSize: timeStyle.fontSize, lineHeight: timeStyle.lineHeight, color: timeStyle.color },
      wsRowHeight: workspaceButton.getBoundingClientRect().height,
      sessionRowHeight: sessionButton.getBoundingClientRect().height,
    };
  });
  assert.deepEqual(tokens.sess, tokens.ws, `session title uses the same host tokens as the workspace row: ${JSON.stringify(tokens)}`);
  assert.equal(tokens.ws.color, 'rgb(9, 9, 11)', 'foreground token from the host theme');
  assert.equal(tokens.time.color, 'rgb(113, 113, 122)', 'muted foreground token from the host theme');
  assert.ok(parseFloat(tokens.time.fontSize) < parseFloat(tokens.sess.fontSize), 'relative time uses the smaller secondary size');
  assert.ok(tokens.sessionRowHeight >= 28 && tokens.wsRowHeight >= 28, `row heights keep the existing minimum: ${JSON.stringify(tokens)}`);
  const hostIcons = await page.evaluate(() => {
    const pick = (title) => {
      const row = [...document.querySelectorAll('[role="button"]')].find((node) => (node.getAttribute('aria-label') ?? '').startsWith(`打开会话 ${title}，`));
      return {
        icons: [...row.querySelectorAll('[data-icon]')].map((node) => node.getAttribute('data-icon')),
        spinner: row.querySelectorAll('[data-activity-indicator="true"]').length,
      };
    };
    return { run: pick('置顶运行'), attention: pick('置顶待查看') };
  });
  assert.equal(hostIcons.run.spinner, 1);
  assert.ok(hostIcons.attention.icons.includes('AlertCircle'));
  await shot(page, 'r47-views-host.png');

  // --- status view ---
  await page.getByRole('button', { name: '按状态', exact: true }).click();
  // R165: the waiting workspace's top-level permission session maps to unified
  // needs_confirm (orange 待确认); the native waiting indicator is overridden by
  // its displayed-session aggregate.
  await page.getByRole('button', { name: /^切换状态 待确认，/ }).first().waitFor({ state: 'visible' });
  // Pinned workspace remains in the pinned section and stays expanded through the shared preference key.
  assert.equal(await page.getByRole('button', { name: /^打开会话 置顶运行，/ }).count(), 1, 'pinned stays expanded in the pinned section of status view');
  assert.ok(await page.getByRole('button', { name: '展开会话 状态工作区', exact: true }).isVisible(), 'status group exposes the same arrow');
  assert.equal((await workspaceRowCount(page, '状态工作区'))?.text, '1/2', 'R160: the status-group workspace carries the same active/total count');
  await page.getByRole('button', { name: '展开会话 状态工作区', exact: true }).click();
  await sessionRow(page, '状态待查看').waitFor({ state: 'visible' });
  assert.deepEqual(await page.evaluate(() => window.fixture.settings.values.expandedWorkspaceSessions), [pinned.ref.key, waiting.ref.key]);
  const statusIcons = await page.evaluate(() => {
    const pick = (title) => {
      const row = [...document.querySelectorAll('[role="button"]')].find((node) => (node.getAttribute('aria-label') ?? '').startsWith(`打开会话 ${title}，`));
      return [...row.querySelectorAll('[data-icon]')].map((node) => node.getAttribute('data-icon'));
    };
    return { attention: pick('状态待查看') };
  });
  assert.ok(statusIcons.attention.includes('AlertCircle'));
  assert.equal(await page.getByRole('button', { name: '会话操作 状态待查看', exact: true }).count(), 1, 'status view exposes the same session menu trigger');
  assert.equal(await page.getByRole('button', { name: '会话操作 置顶运行', exact: true }).count(), 1, 'pinned section exposes the same session menu trigger');
  assert.equal(await sessionRow(page, '状态空闲').count(), 0, 'official done 状态空闲 is omitted in status view (still counted in 1/2)');
  await page.getByRole('button', { name: '会话操作 状态待查看', exact: true }).click();
  await page.getByRole('menuitem', { name: '归档会话', exact: true }).waitFor({ state: 'visible' });
  assert.ok(await page.getByRole('menuitem', { name: '打开', exact: true }).isVisible());
  assert.ok(await page.getByRole('menuitem', { name: '复制会话 ID', exact: true }).isVisible());
  await shot(page, 'r47-views-status.png');
  await page.getByRole('button', { name: '关闭菜单', exact: true }).click();

  // --- back to host view: both expanded keys survive the view switch ---
  await page.getByRole('button', { name: '按主机', exact: true }).click();
  await page.getByRole('button', { name: /^切换项目 演示项目/ }).waitFor({ state: 'visible' });
  await sessionRow(page, '置顶运行').first().waitFor({ state: 'visible' });
  assert.equal(await page.getByRole('button', { name: /^打开会话 置顶运行，/ }).count(), 2, 'pinned workspace is still expanded in both host-view copies');
  await sessionRow(page, '状态待查看').waitFor({ state: 'visible' });
  assert.equal(await page.getByRole('button', { name: /^打开会话 状态空闲，/ }).count(), 0);
  assert.deepEqual(await page.evaluate(() => window.fixture.settings.values.expandedWorkspaceSessions), [pinned.ref.key, waiting.ref.key]);
  assert.deepEqual(errors, []);
  await page.close();
});

test('R47: 会话增删不改变展开状态，重新挂载后从偏好恢复展开', { timeout: 90000 }, async () => {
  const { page, errors } = await openPage();
  const now = Date.now();
  const p1 = makeProject('p1', '演示项目');
  const ws = makeWorkspace(p1, 'w-stable', 'done', { title: '稳定工作区' });
  // Official attention rows are visible and stay in the total; raw status remains idle for archive copy.
  const keep = makeAgent(ws, 'keep', { title: '会保留的会话', status: 'idle', requiresAttention: true, attentionReason: 'finished', lastActivityAt: new Date(now - 60_000).toISOString() });
  const remove = makeAgent(ws, 'remove', { title: '将被归档的会话', status: 'idle', requiresAttention: true, attentionReason: 'finished', lastActivityAt: new Date(now - 120_000).toISOString() });
  await seedAndMount(page, { data: { hosts: [{ serverId: 'h1', label: '主机一', status: 'online' }], projects: [p1], workspaces: [ws], agents: [keep, remove] } });
  await page.getByRole('button', { name: '展开会话 稳定工作区', exact: true }).click();
  await sessionRow(page, '会保留的会话').waitFor({ state: 'visible' });
  const expandedKey = ws.ref.key;
  assert.deepEqual(await page.evaluate(() => window.fixture.settings.values.expandedWorkspaceSessions), [expandedKey]);

  // Delete one session through the real archive flow.
  await page.getByRole('button', { name: '会话操作 将被归档的会话', exact: true }).click();
  await page.getByRole('menuitem', { name: '归档会话', exact: true }).click();
  await page.getByRole('button', { name: '归档', exact: true }).click();
  await sessionRow(page, '将被归档的会话').waitFor({ state: 'detached' });
  assert.ok(await sessionRow(page, '会保留的会话').isVisible(), 'remaining session stays visible after a sibling is deleted');
  assert.deepEqual(await page.evaluate(() => window.fixture.settings.values.expandedWorkspaceSessions), [expandedKey]);
  assert.equal(await page.evaluate(() => window.fixture.saveCalls.length), 1, 'archiving a session writes no preference save');

  // Add a new session: the workspace stays expanded and the new row appears immediately.
  await page.evaluate(() => {
    const controls = window.fixture;
    const template = controls.agents[0];
    const added = {
      ...template,
      ref: { kind: 'agent', key: '["h1","added"]', hostId: 'h1', id: 'added' },
      id: 'added',
      title: '新加入的会话',
      status: 'running',
      lastActivityAt: new Date().toISOString(),
    };
    controls.seed({ agents: [...controls.agents, added] });
  });
  await sessionRow(page, '新加入的会话').waitFor({ state: 'visible' });
  assert.ok(await sessionRow(page, '会保留的会话').isVisible());
  await waitWorkspaceCount(page, '稳定工作区', '2/2');
  assert.deepEqual(await page.evaluate(() => window.fixture.settings.values.expandedWorkspaceSessions), [expandedKey]);
  assert.equal(await page.evaluate(() => window.fixture.saveCalls.length), 1, 'adding a session writes no preference save');
  await shot(page, 'r47-session-added.png');

  // Remount (simulated restart): expanded state is restored from the saved device preference.
  await page.evaluate(() => { window.fixture.mount(); });
  await sessionRow(page, '新加入的会话').waitFor({ state: 'visible' });
  assert.ok(await sessionRow(page, '会保留的会话').isVisible(), 'saved expansion is restored after remount');
  assert.ok(await page.getByRole('button', { name: '折叠会话 稳定工作区', exact: true }).isVisible());
  assert.deepEqual(await page.evaluate(() => window.fixture.settings.values.expandedWorkspaceSessions), [expandedKey]);
  await shot(page, 'r47-remount-restored.png');
  assert.deepEqual(errors, []);
  await page.close();
});

test('R47: 真实浏览器性能——4 主机 200 工作区 1000 会话渲染与单会话重渲染范围', { timeout: 120000 }, async () => {
  const { page, errors } = await openPage({ width: 1280, height: 900 });
  const metrics = await page.evaluate(async () => {
    const controls = window.fixture;
    const now = Date.now();
    const hosts = Array.from({ length: 4 }, (_, h) => ({ serverId: `h${h + 1}`, label: `主机 ${h + 1}`, status: 'online' }));
    const projects = [];
    const workspaces = [];
    const agents = [];
    let seq = 0;
    for (let h = 0; h < 4; h += 1) {
      const hostId = `h${h + 1}`;
      const project = {
        ref: { kind: 'project', key: JSON.stringify([hostId, 'p1']), hostId, id: 'p1' },
        hostId, displayName: `项目 ${h + 1}`, rootPath: `/work/h${h + 1}`, kind: 'git', iconRevision: null,
      };
      projects.push(project);
      for (let w = 0; w < 50; w += 1) {
        const wid = `w${w + 1}`;
        const title = `工作区 ${h + 1}-${w + 1}`;
        const ws = {
          ref: { kind: 'workspace', key: JSON.stringify([hostId, wid]), hostId, id: wid },
          hostId, project: project.ref, pinnedAt: null, labels: [], background: false, branch: null,
          createdAt: new Date(now - 3_600_000).toISOString(), lastPromptAt: null, parentAgent: null, parentWorkspace: null,
          indicator: 'done', indicatorLabel: null, id: wid, projectId: 'p1', projectDisplayName: project.displayName,
          projectRootPath: project.rootPath, directory: project.rootPath, projectKind: 'git', kind: 'worktree',
          name: title, title, status: 'done', statusEnteredAt: null, archivingAt: null, diffStat: null, metadata: {},
        };
        workspaces.push(ws);
        for (let a = 0; a < 5; a += 1) {
          seq += 1;
          const aid = `a${seq}`;
          const stamp = new Date(now - seq * 1000).toISOString();
          agents.push({
            ref: { kind: 'agent', key: JSON.stringify([hostId, aid]), hostId, id: aid },
            hostId, workspace: ws.ref, parentAgent: null, id: aid, workspaceId: wid, provider: 'fake',
            // 1000 listed rows: main finished-unread maps to green active needs_review;
            // each workspace is 5/5 and never triggers 显示更多. Updating a501 to running
            // keeps it listed and active while changing its state/color.
            status: 'idle', requiresAttention: true, attentionReason: 'finished', backgroundWork: { count: 0 }, background: false,
            createdAt: stamp, updatedAt: stamp, lastActivityAt: stamp,
            title: `会话 ${h + 1}-${w + 1}-${a + 1}`, cwd: ws.directory, model: null, currentModeId: null,
            thinkingOptionId: null, parentAgentId: null, labels: {}, metadata: {},
          });
        }
      }
    }
    const settingsValues = {
      viewMode: 'host', sort: 'recent', direction: 'desc', runningFirst: true,
      showBackgroundWorkspaces: false, collapsedHosts: [], collapsedProjects: [], collapsedGroups: [],
      showBackgroundSessions: false, expandedWorkspaceSessions: workspaces.map((ws) => ws.ref.key), textSize: 'auto',
    };
    const summarizeLog = () => {
      const counts = {};
      for (const label of controls.renderLog ?? []) {
        if (typeof label !== 'string') continue;
        const bucket =
          label.startsWith('打开会话 ') ? 'sessionOpen'
            : label.startsWith('会话操作 ') ? 'sessionMenu'
              : label.startsWith('打开工作区 ') ? 'workspaceOpen'
                : label.startsWith('展开会话 ') ? 'workspaceArrow'
                  : label.startsWith('折叠会话 ') ? 'workspaceArrow'
                    : label.startsWith('工作区操作 ') ? 'workspaceMenu'
                      : null;
        if (bucket) counts[bucket] = (counts[bucket] ?? 0) + 1;
      }
      return counts;
    };
    controls.useAgentsCalls = 0;
    controls.renderLog = [];
    const mountStart = performance.now();
    controls.seed({ hosts, projects, workspaces, agents, settingsValues });
    controls.mount();
    await new Promise((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error('mount did not reach 1000 session rows')), 45000);
      const check = () => {
        if (document.querySelectorAll('[role="button"][aria-label^="打开会话 "]').length === 1000) {
          clearTimeout(deadline);
          requestAnimationFrame(resolve);
        } else {
          requestAnimationFrame(check);
        }
      };
      check();
    });
    const mountMs = performance.now() - mountStart;
    const readHostCounts = () => hosts.map((host) => {
      const header = [...document.querySelectorAll('[role="button"]')]
        .find((node) => (node.getAttribute('aria-label') ?? '').startsWith(`主机 ${host.label}，`));
      const badge = header?.querySelector('[data-testid="host-count"]');
      return badge ? [...badge.querySelectorAll('span')].map((span) => span.textContent).join('') : null;
    });
    const initial = {
      mountMs,
      renders: summarizeLog(),
      useAgentsCalls: controls.useAgentsCalls,
      domSessionRows: document.querySelectorAll('[role="button"][aria-label^="打开会话 "]').length,
      domWorkspaceRows: document.querySelectorAll('[role="button"][aria-label^="打开工作区 "]').length,
      hostCounts: readHostCounts(),
    };

    // Single-session state change: a501 is the first session of workspace 1-4 on host 2.
    controls.renderLog = [];
    controls.useAgentsCalls = 0;
    const updated = controls.agents.map((agent) => agent.id === 'a501'
      ? { ...agent, status: 'running', lastActivityAt: new Date().toISOString() }
      : agent);
    const updateStart = performance.now();
    controls.seed({ agents: updated });
    await new Promise((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error('single-session update did not commit')), 15000);
      const check = () => {
        if (document.querySelector('[role="button"][aria-label^="打开会话 会话 3-1-1，"]')?.getAttribute('aria-label')?.includes('运行中')) {
          clearTimeout(deadline);
          requestAnimationFrame(resolve);
        } else {
          requestAnimationFrame(check);
        }
      };
      check();
    });
    const updateMs = performance.now() - updateStart;
    const update = { updateMs, renders: summarizeLog(), useAgentsCalls: controls.useAgentsCalls, hostCounts: readHostCounts() };

    // Collapse one workspace: its five session rows must disappear from the DOM.
    controls.renderLog = null;
    const before = document.querySelectorAll('[role="button"][aria-label^="打开会话 "]').length;
    const arrow = [...document.querySelectorAll('[role="button"]')].find((node) => node.getAttribute('aria-label') === '折叠会话 工作区 1-1');
    arrow.click();
    await new Promise((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error('collapse did not remove rows')), 15000);
      const check = () => {
        if (document.querySelectorAll('[role="button"][aria-label^="打开会话 "]').length === before - 5) {
          clearTimeout(deadline);
          requestAnimationFrame(resolve);
        } else {
          requestAnimationFrame(check);
        }
      };
      check();
    });
    const collapsed = {
      before,
      after: document.querySelectorAll('[role="button"][aria-label^="打开会话 "]').length,
      collapsedWorkspaceSessionRows: [...document.querySelectorAll('[role="button"][aria-label^="打开会话 "]')]
        .filter((node) => node.closest('[data-testid="sidebar-view-frame"]') && node.innerText.includes('会话 1-1-')).length,
    };
    return {
      dataset: { hosts: hosts.length, workspaces: workspaces.length, sessions: agents.length },
      initial, update, collapsed,
    };
  });
  console.log(`[R47-PERF] ${JSON.stringify(metrics)}`);
  await shot(page, 'r47-performance-1000.png');
  assert.deepEqual(metrics.dataset, { hosts: 4, workspaces: 200, sessions: 1000 });
  assert.equal(metrics.initial.domSessionRows, 1000);
  assert.equal(metrics.initial.domWorkspaceRows, 200);
  assert.equal(metrics.initial.useAgentsCalls, 1, 'the whole tree uses one session subscription on mount');
  assert.equal(metrics.initial.renders.sessionOpen, 1000, 'each expanded session row renders once on mount');
  assert.equal(metrics.initial.renders.workspaceOpen, 200, 'each workspace row renders once on mount');
  assert.deepEqual(metrics.initial.hostCounts, ['250/250', '250/250', '250/250', '250/250'], 'unified six-state: each host header sums 50 workspaces × 5 visible active needs_review sessions = 250 active of 250 total');
  assert.deepEqual(metrics.update.hostCounts, ['250/250', '250/250', '250/250', '250/250'], 'updating a501 needs_review→running keeps every count unchanged because both are active');
  assert.equal(metrics.update.useAgentsCalls, 1, 'one session subscription after a single session update');
  assert.equal(metrics.update.renders.sessionOpen, 1, 'only the changed session row re-renders');
  assert.equal(metrics.update.renders.sessionMenu, 1, 'only the changed row menu trigger re-renders');
  assert.equal(metrics.update.renders.workspaceOpen, 1, 'only the owning workspace row re-renders for its summary');
  assert.equal(metrics.update.renders.workspaceArrow, 1);
  assert.equal(metrics.collapsed.before, 1000);
  assert.equal(metrics.collapsed.after, 995);
  assert.equal(metrics.collapsed.collapsedWorkspaceSessionRows, 0, 'a collapsed workspace renders no session rows');
  assert.ok(metrics.initial.mountMs > 0 && metrics.initial.mountMs < 30000, `mount time ${metrics.initial.mountMs}`);
  assert.ok(metrics.update.updateMs > 0 && metrics.update.updateMs < 5000, `update time ${metrics.update.updateMs}`);
  assert.deepEqual(errors, []);
  await page.close();
});

// ---------------------------------------------------------------------------
// Dispatch 160 / R47-R8 — derived waiting parents, effective workspace status,
// active/total counts, second-line cleanup and the responsive/dark/touch layout.
// ---------------------------------------------------------------------------
function r160Scene() {
  const now = Date.now();
  const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  const p1 = makeProject('p1', '侧边栏演示');
  const p2 = makeProject('p2', '远端项目', 'h2');
  const pinned = makeWorkspace(p1, 'w-pinned', 'done', { title: '杂项', pinnedAt: iso(1), lastPromptAt: iso(1) });
  const review = makeWorkspace(p1, 'w-review', 'attention', { title: '资料整理', lastPromptAt: iso(2) });
  const remote = makeWorkspace(p2, 'w-remote-run', 'running', { title: '远端执行', lastPromptAt: iso(3) });
  const parent = makeAgent(pinned, 'r160-parent', { title: '整理本周计划', status: 'idle', lastActivityAt: iso(5) });
  const runner = makeAgent(pinned, 'r160-runner', { title: '生成发布截图', status: 'running', lastActivityAt: iso(2) });
  const idleOne = makeAgent(pinned, 'r160-idle-1', { title: '回顾昨日记录', status: 'idle', lastActivityAt: iso(20) });
  const closedTwo = makeAgent(pinned, 'r160-idle-2', { title: '归档旧笔记', status: 'closed', lastActivityAt: iso(30) });
  const child = makeAgent(remote, 'r160-child', { title: '远端执行中的子任务', status: 'running', parentAgent: parent.ref, lastActivityAt: iso(1) });
  const reviewParent = makeAgent(review, 'r160-review-parent', { title: '校对发布说明', status: 'idle', lastActivityAt: iso(6) });
  const reviewChild = makeAgent(review, 'r160-review-child', { title: '运行校对子任务', status: 'running', parentAgent: reviewParent.ref, lastActivityAt: iso(2) });
  return {
    p1, p2, pinned, review, remote, parent, runner, idleOne, closedTwo, child, reviewParent, reviewChild,
    data: {
      hosts: [{ serverId: 'h1', label: '公司-pc', status: 'online' }, { serverId: 'h2', label: '家-pc', status: 'online' }],
      projects: [p1, p2],
      workspaces: [pinned, review, remote],
      agents: [parent, runner, idleOne, closedTwo, child, reviewParent, reviewChild],
    },
  };
}

const readWorkspaceVisual = (page, title) => page.evaluate((target) => {
  const button = [...document.querySelectorAll('[role="button"]')]
    .find((node) => (node.getAttribute('aria-label') ?? '').startsWith(`打开工作区 ${target}，`));
  if (!button) return null;
  const row = button.parentElement;
  const titleNode = [...button.querySelectorAll('span')].find((node) => node.textContent === target);
  return {
    aria: button.getAttribute('aria-label') ?? '',
    background: getComputedStyle(row).backgroundColor,
    icons: [...button.querySelectorAll('[data-icon]')].map((node) => ({ name: node.getAttribute('data-icon'), color: getComputedStyle(node).color })),
    spinner: button.querySelectorAll('[data-activity-indicator="true"]').length,
    innerText: button.innerText,
    titleWeight: titleNode ? getComputedStyle(titleNode).fontWeight : null,
    titleWidth: titleNode ? titleNode.getBoundingClientRect().width : 0,
    rowHeight: row.getBoundingClientRect().height,
  };
}, title);

const readSessionVisual = (page, title) => sessionRow(page, title).evaluate((row) => {
  const clock = row.querySelector('[data-icon="Clock"]');
  const alert = row.querySelector('[data-icon="AlertCircle"]');
  const spinnerNode = row.querySelector('[data-activity-indicator="true"]');
  return {
    aria: row.getAttribute('aria-label') ?? '',
    icons: [...row.querySelectorAll('[data-icon]')].map((node) => node.getAttribute('data-icon')),
    clockColor: clock ? getComputedStyle(clock).color : null,
    alertColor: alert ? getComputedStyle(alert).color : null,
    spinnerColor: spinnerNode ? getComputedStyle(spinnerNode).borderTopColor : null,
    spinner: row.querySelectorAll('[data-activity-indicator="true"]').length,
    dots: row.querySelectorAll('[data-testid="session-new-result-dot"]').length,
    innerText: row.innerText,
  };
});

test('R47: R160追加五 工作区标题一律600、会话标题仍400；选中背景与未选中仍清晰可辨（1280/390 × 浅/深真实Chromium计算样式）', { timeout: 240000 }, async () => {
  const LIGHT = { foreground: 'rgb(9, 9, 11)', selectedBg: 'rgb(228, 228, 231)' };
  const DARK = { foreground: 'rgb(249, 250, 251)', selectedBg: 'rgb(55, 65, 81)' };
  for (const entry of [
    { width: 1280, height: 900, theme: 'light', colors: LIGHT, shotName: 'r9-weight-1280-light.png' },
    { width: 1280, height: 900, theme: 'dark', colors: DARK, shotName: 'r9-weight-1280-dark.png' },
    { width: 390, height: 844, theme: 'light', colors: LIGHT, shotName: 'r9-weight-390-light.png' },
    { width: 390, height: 844, theme: 'dark', colors: DARK, shotName: 'r9-weight-390-dark.png' },
  ]) {
    const context = `${entry.width}/${entry.theme}`;
    const now = new Date().toISOString();
    const project = makeProject('p-weight', '字重项目');
    const selected = makeWorkspace(project, 'w-weight-selected', 'running', { title: '选中的运行工作区', lastPromptAt: now });
    const unreadTitle = makeWorkspace(project, 'w-weight-unread', 'done', { title: '未读标题工作区', lastPromptAt: now });
    const running = makeWorkspace(project, 'w-weight-running', 'running', { title: '未选中的运行工作区', lastPromptAt: now });
    const attention = makeWorkspace(project, 'w-weight-attention', 'attention', { title: '未选中的待查看工作区', lastPromptAt: now });
    const done = makeWorkspace(project, 'w-weight-done', 'done', { title: '无会话的已完成工作区', lastPromptAt: now });
    const agents = [
      makeAgent(selected, 'w-sel-running', { title: '选中区运行会话', status: 'running', lastActivityAt: now }),
      makeAgent(selected, 'w-sel-attention', { title: '选中区待看会话', status: 'idle', requiresAttention: true, attentionReason: 'finished', lastActivityAt: now }),
      makeAgent(unreadTitle, 'w-unread-attention', { title: '未读标题待看会话', status: 'idle', requiresAttention: true, attentionReason: 'finished', lastActivityAt: now }),
      makeAgent(running, 'w-run-session', { title: '未选区运行会话', status: 'running', lastActivityAt: now }),
      makeAgent(attention, 'w-needs-session', { title: '待处理会话', status: 'idle', requiresAttention: true, attentionReason: 'permission', lastActivityAt: now }),
    ];
    const { page, errors } = await openPage({ width: entry.width, height: entry.height });
    await applyTheme(page, entry.theme);
    if (entry.width !== 1280) await setFrameWidth(page, entry.width);
    await page.evaluate((ref) => { window.fixture.activeWorkspace = ref; }, selected.ref);
    await seedAndMount(page, {
      prefs: defaultPrefs({
        viewMode: 'host',
        expandedWorkspaceSessions: [selected.ref.key, running.ref.key],
      }),
      data: {
        hosts: [{ serverId: 'h1', label: '公司-pc', status: 'online' }],
        projects: [project],
        workspaces: [selected, unreadTitle, running, attention, done],
        agents,
      },
    });
    await sessionRow(page, '未选区运行会话').waitFor({ state: 'visible' });
    const report = await page.evaluate(() => {
      const workspaces = [...document.querySelectorAll('[role="button"]')]
        .filter((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开工作区 '))
        .map((button) => {
          const title = (button.getAttribute('aria-label') ?? '').slice('打开工作区 '.length).split('，')[0];
          const titleNode = [...button.querySelectorAll('span')].find((span) => span.textContent === title);
          const outer = button.parentElement;
          const style = getComputedStyle(titleNode);
          const outerStyle = getComputedStyle(outer);
          const rect = button.getBoundingClientRect();
          return {
            title,
            weight: style.fontWeight,
            color: style.color,
            background: outerStyle.backgroundColor,
            rowHeight: rect.height,
            titleWidth: titleNode.getBoundingClientRect().width,
            frameWidth: document.querySelector('[data-testid="sidebar-view-frame"]').getBoundingClientRect().width,
          };
        });
      const sessions = [...document.querySelectorAll('[role="button"]')]
        .filter((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开会话 '))
        .map((button) => {
          const title = (button.getAttribute('aria-label') ?? '').slice('打开会话 '.length).split('，')[0];
          const titleNode = [...button.querySelectorAll('span')].find((span) => span.textContent === title);
          const style = getComputedStyle(titleNode);
          return { title, weight: style.fontWeight, color: style.color };
        });
      return { workspaces, sessions };
    });
    assert.deepEqual(Object.fromEntries(report.workspaces.map((ws) => [ws.title, ws.weight])), {
      选中的运行工作区: '600',
      未读标题工作区: '600',
      未选中的运行工作区: '600',
      未选中的待查看工作区: '600',
      无会话的已完成工作区: '600',
    }, `${context}: every workspace title is 600 — selected, unselected active/attention/unread-title, and quiet done/no-session rows alike`);
    for (const ws of report.workspaces) {
      assert.equal(ws.color, entry.colors.foreground, `${context} ${ws.title}: foreground colour unchanged`);
      assert.ok(ws.titleWidth > 0 && ws.rowHeight >= 28, `${context} ${ws.title}: title remains laid out`);
    }
    assert.deepEqual(Object.fromEntries(report.sessions.map((row) => [row.title, row.weight])), {
      选中区运行会话: '400',
      选中区待看会话: '400',
      未选区运行会话: '400',
    }, `${context}: every session title remains regular 400 (official running/attention states)`);
    for (const row of report.sessions) assert.equal(row.color, entry.colors.foreground);
    const byTitle = Object.fromEntries(report.workspaces.map((ws) => [ws.title, ws]));
    const selectedRow = byTitle['选中的运行工作区'];
    assert.equal(selectedRow.background, entry.colors.selectedBg, `${context}: selected workspace keeps the existing surface2 highlight`);
    for (const unselected of ['未读标题工作区', '未选中的运行工作区', '未选中的待查看工作区', '无会话的已完成工作区']) {
      assert.notEqual(byTitle[unselected].background, selectedRow.background, `${context} ${unselected}: unselected row background differs from selected highlight`);
    }
    assert.notEqual(byTitle['未选中的运行工作区'].background, 'rgba(0, 0, 0, 0)', `${context}: unselected active status still has its native row tint`);
    assert.equal(byTitle['无会话的已完成工作区'].background, 'rgba(0, 0, 0, 0)', `${context}: unselected quiet row stays transparent`);
    const expectedFrameWidth = entry.width === 1280 ? 300 : entry.width;
    for (const ws of report.workspaces) assert.equal(ws.frameWidth, expectedFrameWidth, `${context}: sidebar frame keeps its desktop 300px lane / mobile ${entry.width}px width`);
    await shot(page, entry.shotName);
    assert.deepEqual(errors, [], `${context}: no page errors`);
    await page.close();
  }
});

/** R160 addenda 3/4: mixed official full/reduced data across four online hosts. */
function r9GroupCountScene() {
  const now = Date.now();
  const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  const p1 = makeProject('p-core', '核心项目', 'h1');
  const p2 = makeProject('p-home', '家庭项目', 'h2');
  const p3 = makeProject('p-note', '笔记项目', 'h3');
  const p4 = makeProject('p-cage', '自动化', 'h4');
  const pin = makeWorkspace(p1, 'w-pin', 'done', { title: '周报整理', pinnedAt: iso(30), lastPromptAt: iso(1) });
  const docs = makeWorkspace(p1, 'w-docs', 'needs_input', { title: '文档站', lastPromptAt: iso(2) });
  const home = makeWorkspace(p2, 'w-home', 'waiting', { title: '家庭实验室', lastPromptAt: iso(3) });
  const laptop = makeWorkspace(p3, 'w-laptop', 'running', { title: '笔记本维护', lastPromptAt: iso(4) });
  const cage = makeWorkspace(p4, 'w-cage', 'failed', { title: '自动巡检', lastPromptAt: iso(5) });
  const agents = [
    // Pinned workspace native done, sessions running + done → header colour must be running blue from SessionSummary.
    makeAgent(pin, 'pin-run', { title: '生成周报图表', status: 'running', lastActivityAt: iso(1) }),
    makeAgent(pin, 'pin-done', { title: '整理旧周报', status: 'idle', lastActivityAt: iso(20) }),
    // Full-only official states: reduced fields cannot know pendingPermissions.
    makeAgent(docs, 'doc-pending', { title: '待审批发布', status: 'idle', pendingPermissions: [{ id: 'approve-doc' }], lastActivityAt: iso(2) }),
    makeAgent(docs, 'doc-attention', { title: '校对完成待看', status: 'idle', requiresAttention: true, attentionReason: 'finished', lastActivityAt: iso(6) }),
    makeAgent(docs, 'doc-done', { title: '文档收尾空闲', status: 'idle', lastActivityAt: iso(7) }),
    makeAgent(docs, 'doc-bg', { title: '后台生成文档', status: 'running', background: true, lastActivityAt: iso(8) }),
    makeAgent(home, 'home-wait', { title: '等待家庭备份', status: 'idle', backgroundWork: { count: 2 }, lastActivityAt: iso(3) }),
    makeAgent(home, 'home-attention', { title: '整理完成待看', status: 'idle', requiresAttention: true, attentionReason: 'finished', lastActivityAt: iso(9) }),
    makeAgent(home, 'home-done', { title: '已读记录', status: 'closed', lastActivityAt: iso(10) }),
    makeAgent(laptop, 'laptop-run', { title: '同步笔记本', status: 'running', lastActivityAt: iso(4) }),
    makeAgent(cage, 'cage-error', { title: '巡检失败通知', status: 'error', requiresAttention: true, attentionReason: 'error', lastActivityAt: iso(5) }),
  ];
  for (let i = 1; i <= 9; i += 1) {
    agents.push(makeAgent(cage, `cage-done-${i}`, {
      title: i === 1 ? '已读错误巡检' : `巡检完成记录 ${i}`,
      // A read error is official done (空闲), not failed.
      status: i === 1 ? 'error' : (i % 2 === 0 ? 'idle' : 'closed'),
      requiresAttention: false,
      attentionReason: i === 1 ? 'error' : null,
      lastActivityAt: iso(30 + i),
    }));
  }
  return {
    p1, p2, p3, p4, pin, docs, home, laptop, cage, agents,
    data: {
      hosts: [
        { serverId: 'h1', label: '公司-pc', status: 'online' },
        { serverId: 'h2', label: '家-pc', status: 'online' },
        { serverId: 'h3', label: '公司-笔记本', status: 'online' },
        { serverId: 'h4', label: '公司-pc-cage', status: 'online' },
      ],
      projects: [p1, p2, p3, p4],
      workspaces: [pin, docs, home, laptop, cage],
      agents,
    },
  };
}

test('R47: R160追加三/四 官方完整会话驱动状态与计数——置顶/主机/项目/状态标题数字等于其下工作区行数字之和，颜色取全组最紧急官方活跃桶（390/桌面深色/搜索/折叠/隐藏后台/0会话）', { timeout: 300000 }, async () => {
  const LIGHT = { running: 'rgb(37, 99, 235)', waiting: 'rgb(14, 116, 144)', warning: 'rgb(217, 119, 6)', danger: 'rgb(220, 38, 38)', muted: 'rgb(113, 113, 122)' };
  const DARK = { running: 'rgb(96, 165, 250)', waiting: 'rgb(34, 211, 238)', warning: 'rgb(245, 158, 11)', danger: 'rgb(248, 113, 113)', muted: 'rgb(156, 163, 175)' };
  const scene = r9GroupCountScene();
  const expectHeader = async (page, ariaPrefix, testId, expected) => {
    const info = await headerCount(page, ariaPrefix, testId);
    assert.ok(info, `header exists: ${ariaPrefix} / ${testId}`);
    assert.equal(info.text, expected.text, `${ariaPrefix}: session-sum text`);
    assert.equal(info.aria, expected.aria, `${ariaPrefix}: accessible name uses 个活跃/共个会话 wording`);
    if (expected.text.includes('/')) {
      assert.equal(info.spans[0].color, expected.color, `${ariaPrefix}: numerator uses group's most urgent official active bucket`);
      assert.equal(info.spans[0].fontWeight, '600');
      assert.equal(info.spans[1].color, expected.muted ?? 'rgb(113, 113, 122)', `${ariaPrefix}: denominator muted`);
      assert.equal(info.spans[1].fontWeight, '400');
    } else {
      assert.equal(info.spans.length, 1, `${ariaPrefix}: zero active shows only grey total`);
      assert.equal(info.spans[0].color, expected.muted ?? 'rgb(113, 113, 122)');
    }
    assert.ok(info.width > 0 && info.height > 0 && info.right > info.left);
    return info;
  };
  const workspaceRowTexts = (page) => page.evaluate(() => [...document.querySelectorAll('[role="button"]')]
    .filter((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开工作区 '))
    .map((button) => {
      const badge = button.parentElement?.querySelector('[data-testid="workspace-session-count"]');
      const aria = button.getAttribute('aria-label') ?? '';
      const title = aria.slice('打开工作区 '.length).split('，')[0];
      return { title, aria, text: badge ? [...badge.querySelectorAll('span')].map((span) => span.textContent).join('') : null };
    }));

  // --- 390×844 light: user-screenshot-like four hosts, pinned + host/project/status groups ---
  const light = await openPage({ width: 390, height: 844 });
  await setFrameWidth(light.page, 390);
  await seedAndMount(light.page, { prefs: defaultPrefs({ viewMode: 'host' }), data: scene.data });
  // Full subscription for local h1 must arrive before docs' pendingPermissions makes it active.
  await waitWorkspaceCount(light.page, '文档站', '2/3');
  const lightRows = await workspaceRowTexts(light.page);
  assert.deepEqual(lightRows.map((row) => [row.title, row.text]), [
    ['周报整理', '1/2'], ['周报整理', '1/2'], ['文档站', '2/3'],
    ['家庭实验室', '2/3'], ['笔记本维护', '1/1'], ['自动巡检', '1/10'],
  ], 'pinned copy appears in pinned section and project; other hosts each keep own rows');
  const lightDocs = await workspaceRowCount(light.page, '文档站');
  assert.equal(lightDocs?.text, '2/3', 'unified visible active = needs_confirm (permission) + green needs_review = 2 of 3; hidden background helper excluded, done stays in denominator');
  assert.equal(lightDocs?.spans[0].color, LIGHT.warning);
  assert.ok(lightDocs?.aria.includes('，2 个活跃，共 3 个会话，另有 1 个空闲未列出'), `workspace row announces hidden done rows: ${lightDocs?.aria}`);
  assert.equal((await workspaceRowCount(light.page, '自动巡检'))?.text, '1/10', 'official unread error is failed/active; read error + eight done stay hidden but in denominator');
  assert.equal((await workspaceRowCount(light.page, '自动巡检'))?.spans[0].color, LIGHT.danger);
  assert.equal((await workspaceRowCount(light.page, '家庭实验室'))?.spans[0].color, LIGHT.waiting);
  assert.equal((await workspaceRowCount(light.page, '笔记本维护'))?.spans[0].color, LIGHT.running);

  const lightPinned = await expectHeader(light.page, '切换置顶分组', 'pinned-count', {
    text: '1/2', color: LIGHT.running, aria: '切换置顶分组，1 个活跃，共 2 个会话',
  });
  const lightHost1 = await expectHeader(light.page, '主机 公司-pc，', 'host-count', {
    text: '3/5', color: LIGHT.warning, aria: '主机 公司-pc，3 个活跃，共 5 个会话',
  });
  const lightProject1 = await expectHeader(light.page, '切换项目 核心项目', 'project-count', {
    text: '3/5', color: LIGHT.warning, aria: '切换项目 核心项目，3 个活跃，共 5 个会话',
  });
  const lightHost2 = await expectHeader(light.page, '主机 家-pc，', 'host-count', {
    text: '2/3', color: LIGHT.waiting, aria: '主机 家-pc，2 个活跃，共 3 个会话',
  });
  assert.equal((await headerCount(light.page, '切换项目 家庭项目', 'project-count'))?.text, '2/3');
  const lightHost3 = await expectHeader(light.page, '主机 公司-笔记本，', 'host-count', {
    text: '1/1', color: LIGHT.running, aria: '主机 公司-笔记本，1 个活跃，共 1 个会话',
  });
  assert.equal((await headerCount(light.page, '切换项目 笔记项目', 'project-count'))?.text, '1/1');
  const lightHost4 = await expectHeader(light.page, '主机 公司-pc-cage，', 'host-count', {
    text: '1/10', color: LIGHT.danger, aria: '主机 公司-pc-cage，1 个活跃，共 10 个会话',
  });
  assert.equal((await headerCount(light.page, '切换项目 自动化', 'project-count'))?.text, '1/10');
  // Every title equals the sum of the workspace row numbers in its current member scope.
  const parse = (text) => text.includes('/') ? text.split('/').map(Number) : [0, Number(text)];
  const sumRows = (titles) => lightRows.filter((row) => titles.includes(row.title)).reduce((acc, row) => {
    // Pinned workspace is rendered twice in host view; a group counts each member workspace once.
    if (row.title === '周报整理' && acc.seenPin) return acc;
    if (row.title === '周报整理') acc.seenPin = true;
    const [active, total] = parse(row.text); acc.active += active; acc.total += total; return acc;
  }, { active: 0, total: 0, seenPin: false });
  const pinnedSum = sumRows(['周报整理']);
  assert.deepEqual([pinnedSum.active, pinnedSum.total], [1, 2], 'pinned header = pinned workspace row 1/2');
  const h1Sum = sumRows(['周报整理', '文档站']);
  assert.deepEqual([h1Sum.active, h1Sum.total], [3, 5], '公司-pc header = pinned 1/2 + docs 2/3');
  assert.deepEqual([h1Sum.active, h1Sum.total], [3, 5], 'project 核心项目 header = same member rows sum');
  for (const [header, title, info] of [['家-pc', '家庭实验室', lightHost2], ['公司-笔记本', '笔记本维护', lightHost3], ['公司-pc-cage', '自动巡检', lightHost4]]) {
    const s = sumRows([title]);
    assert.equal(info.text, `${s.active}/${s.total}`, `${header}: equals its workspace row number`);
  }
  assert.ok(Math.abs(lightHost1.right - lightDocs.right) <= 0.5, '390 light: workspace count right aligns with host count right');
  await shot(light.page, 'r9-group-counts-390-light.png');

  // Collapsing groups never changes their numbers.
  await light.page.getByRole('button', { name: /^切换项目 核心项目/ }).click();
  assert.equal((await headerCount(light.page, '切换项目 核心项目', 'project-count'))?.text, '3/5', 'collapsed project still shows same sum');
  assert.equal((await headerCount(light.page, '主机 公司-pc，', 'host-count'))?.text, '3/5', 'parent host count unaffected by project fold');
  await light.page.getByRole('button', { name: /^切换项目 核心项目/ }).click();
  await light.page.getByRole('button', { name: /^主机 公司-pc，/ }).click();
  assert.equal((await headerCount(light.page, '主机 公司-pc，', 'host-count'))?.text, '3/5', 'collapsed host still shows same sum');
  assert.equal((await headerCount(light.page, '切换置顶分组', 'pinned-count'))?.text, '1/2', 'pinned section numbers independent of host fold; membership rules unchanged');
  await light.page.getByRole('button', { name: /^主机 公司-pc，/ }).click();

  // Search: only matching members contribute; title-only idle hit shows exactly matched counts in every containing header.
  const search = light.page.getByRole('textbox', { name: '搜索主机与工作区' });
  await search.fill('文档');
  await waitWorkspaceCount(light.page, '文档站', '2/3');
  assert.deepEqual((await workspaceRowTexts(light.page)).map((row) => [row.title, row.text]), [['文档站', '2/3']]);
  assert.equal((await headerCount(light.page, '切换项目 核心项目', 'project-count'))?.text, '2/3', 'search filter narrows project member scope');
  assert.equal((await headerCount(light.page, '主机 公司-pc，', 'host-count'))?.text, '2/3', 'search narrows host to matching docs only');
  assert.equal(await headerCount(light.page, '切换置顶分组', 'pinned-count'), null, 'non-matching pinned group disappears by existing filter rules');
  await search.fill('旧周报');
  await sessionRow(light.page, '整理旧周报').waitFor({ state: 'visible' });
  assert.equal(await headerCount(light.page, '切换置顶分组', 'pinned-count')?.then((x) => x?.text), '1', 'title-only done hit: pinned header sums matched summaryMatched grey total 1');
  const idlePinnedHeader = await headerCount(light.page, '切换置顶分组', 'pinned-count');
  assert.equal(idlePinnedHeader?.spans.length, 1);
  assert.equal(idlePinnedHeader?.spans[0].color, LIGHT.muted);
  assert.equal(idlePinnedHeader?.aria, '切换置顶分组，0 个活跃，共 1 个会话');
  assert.equal((await headerCount(light.page, '主机 公司-pc，', 'host-count'))?.text, '1');
  assert.equal((await headerCount(light.page, '切换项目 核心项目', 'project-count'))?.text, '1');
  assert.equal((await workspaceRowCount(light.page, '周报整理'))?.text, '1');
  await search.fill('');
  await waitWorkspaceCount(light.page, '文档站', '2/3');

  // --- status view: non-pinned workspaces grouped under native status; every header sums its member session rows ---
  await light.page.getByRole('button', { name: '按状态', exact: true }).click();
  await expectHeader(light.page, '切换状态 待确认', 'status-count', { text: '2/3', color: LIGHT.warning, aria: '切换状态 待确认，2 个活跃，共 3 个会话' });
  await expectHeader(light.page, '切换状态 出错', 'status-count', { text: '1/10', color: LIGHT.danger, aria: '切换状态 出错，1 个活跃，共 10 个会话' });
  await expectHeader(light.page, '切换状态 运行中', 'status-count', { text: '1/1', color: LIGHT.running, aria: '切换状态 运行中，1 个活跃，共 1 个会话' });
  await expectHeader(light.page, '切换状态 等待中', 'status-count', { text: '2/3', color: LIGHT.waiting, aria: '切换状态 等待中，2 个活跃，共 3 个会话' });
  await expectHeader(light.page, '切换置顶分组', 'pinned-count', { text: '1/2', color: LIGHT.running, aria: '切换置顶分组，1 个活跃，共 2 个会话' });
  const statusRows = await workspaceRowTexts(light.page);
  assert.deepEqual(statusRows.map((row) => [row.title, row.text]), [
    ['周报整理', '1/2'], ['文档站', '2/3'], ['自动巡检', '1/10'], ['笔记本维护', '1/1'], ['家庭实验室', '2/3'],
  ]);
  for (const [prefix, title] of [['切换状态 待确认', '文档站'], ['切换状态 出错', '自动巡检'], ['切换状态 运行中', '笔记本维护'], ['切换状态 等待中', '家庭实验室']]) {
    const header = await headerCount(light.page, prefix, 'status-count');
    const row = statusRows.find((candidate) => candidate.title === title);
    assert.equal(header?.text, row?.text, `${prefix} equals child workspace row ${title}`);
  }
  await shot(light.page, 'r9-group-counts-390-status.png');
  await light.page.getByRole('button', { name: '按主机', exact: true }).click();
  await waitWorkspaceCount(light.page, '文档站', '2/3');

  // Hidden background preference unchanged: with background sessions on, only visible member rows contribute.
  await mountSettings(light.page);
  await light.page.getByRole('switch', { name: '显示后台会话', exact: true }).click();
  await light.page.waitForFunction(() => window.fixture.settings.values.showBackgroundSessions === true);
  await waitWorkspaceCount(light.page, '文档站', '3/4');
  assert.equal((await headerCount(light.page, '主机 公司-pc，', 'host-count'))?.text, '4/6', 'visible background running adds 1 active + 1 total to company-pc sum');
  assert.equal((await headerCount(light.page, '切换项目 核心项目', 'project-count'))?.text, '4/6');
  assert.equal((await headerCount(light.page, '主机 家-pc，', 'host-count'))?.text, '2/3', 'other hosts unchanged');
  assert.equal((await headerCount(light.page, '切换置顶分组', 'pinned-count'))?.text, '1/2');
  assert.deepEqual(light.errors, []);
  await light.page.close();

  // --- desktop dark: same user-screen scene, dark official count palette ---
  const dark = await openPage({ width: 1280, height: 900 });
  await applyTheme(dark.page, 'dark');
  await seedAndMount(dark.page, { prefs: defaultPrefs({ viewMode: 'host' }), data: scene.data });
  await waitWorkspaceCount(dark.page, '文档站', '2/3');
  await expectHeader(dark.page, '切换置顶分组', 'pinned-count', { text: '1/2', color: DARK.running, muted: DARK.muted, aria: '切换置顶分组，1 个活跃，共 2 个会话' });
  await expectHeader(dark.page, '主机 公司-pc，', 'host-count', { text: '3/5', color: DARK.warning, muted: DARK.muted, aria: '主机 公司-pc，3 个活跃，共 5 个会话' });
  assert.equal((await headerCount(dark.page, '切换项目 核心项目', 'project-count'))?.spans[0].color, DARK.warning);
  assert.equal((await headerCount(dark.page, '主机 家-pc，', 'host-count'))?.spans[0].color, DARK.waiting);
  assert.equal((await headerCount(dark.page, '主机 公司-笔记本，', 'host-count'))?.spans[0].color, DARK.running);
  assert.equal((await headerCount(dark.page, '主机 公司-pc-cage，', 'host-count'))?.spans[0].color, DARK.danger);
  const darkDocs = await workspaceRowCount(dark.page, '文档站');
  const darkHost = await headerCount(dark.page, '主机 公司-pc，', 'host-count');
  assert.ok(darkDocs && darkHost && Math.abs(darkDocs.right - darkHost.right) <= 0.5, 'desktop dark: right edges align');
  await shot(dark.page, 'r9-group-counts-1280-dark.png');
  assert.deepEqual(dark.errors, []);
  await dark.page.close();

  // r9-fix: complete the 390/desktop × light/dark matrix for the grouped-count screenshots.
  for (const entry of [
    { width: 1280, height: 900, theme: 'light', colors: LIGHT, shotName: 'r9-group-counts-1280-light.png' },
    { width: 390, height: 844, theme: 'dark', colors: DARK, shotName: 'r9-group-counts-390-dark.png' },
  ]) {
    const context = `group-counts ${entry.width}/${entry.theme}`;
    const pageBundle = await openPage({ width: entry.width, height: entry.height });
    if (entry.theme === 'dark') await applyTheme(pageBundle.page, 'dark');
    if (entry.width !== 1280) await setFrameWidth(pageBundle.page, entry.width);
    await seedAndMount(pageBundle.page, { prefs: defaultPrefs({ viewMode: 'host' }), data: scene.data });
    await waitWorkspaceCount(pageBundle.page, '文档站', '2/3');
    await expectHeader(pageBundle.page, '切换置顶分组', 'pinned-count', { text: '1/2', color: entry.colors.running, muted: entry.colors.muted, aria: '切换置顶分组，1 个活跃，共 2 个会话' });
    await expectHeader(pageBundle.page, '主机 公司-pc，', 'host-count', { text: '3/5', color: entry.colors.warning, muted: entry.colors.muted, aria: '主机 公司-pc，3 个活跃，共 5 个会话' });
    assert.equal((await headerCount(pageBundle.page, '切换项目 核心项目', 'project-count'))?.text, '3/5');
    await expectHeader(pageBundle.page, '主机 家-pc，', 'host-count', { text: '2/3', color: entry.colors.waiting, muted: entry.colors.muted, aria: '主机 家-pc，2 个活跃，共 3 个会话' });
    await expectHeader(pageBundle.page, '主机 公司-笔记本，', 'host-count', { text: '1/1', color: entry.colors.running, muted: entry.colors.muted, aria: '主机 公司-笔记本，1 个活跃，共 1 个会话' });
    await expectHeader(pageBundle.page, '主机 公司-pc-cage，', 'host-count', { text: '1/10', color: entry.colors.danger, muted: entry.colors.muted, aria: '主机 公司-pc-cage，1 个活跃，共 10 个会话' });
    const docs = await workspaceRowCount(pageBundle.page, '文档站');
    const host = await headerCount(pageBundle.page, '主机 公司-pc，', 'host-count');
    assert.equal(docs?.text, '2/3');
    assert.equal(docs?.spans[0].color, entry.colors.warning);
    assert.ok(docs && host && Math.abs(docs.right - host.right) <= 0.5, `${context}: workspace and host right edges align`);
    await shot(pageBundle.page, entry.shotName);
    assert.deepEqual(pageBundle.errors, [], `${context}: no page errors`);
    await pageBundle.page.close();
  }

  // --- loading/0 sessions (R160 approved_v3_unified): workspace rows still omit counts, but every visible group header shows an accurate muted 0 instead of blank ---
  const loading = await openPage({ width: 1280, height: 900 });
  await seedAndMount(loading.page, { prefs: defaultPrefs({ viewMode: 'host' }), data: { hosts: [{ serverId: 'h1', label: '空主机', status: 'online' }], projects: [scene.p1], workspaces: [scene.pin, scene.docs], agents: [] } });
  await loading.page.getByRole('button', { name: /^打开工作区 周报整理，/ }).first().waitFor({ state: 'visible' });
  assert.equal(await workspaceRowCount(loading.page, '周报整理'), null, 'no sessions loaded: workspace row shows no badge, never workspace count or 0');
  assert.equal((await headerCount(loading.page, '切换置顶分组', 'pinned-count'))?.text, '0', 'R160: visible pinned header shows a muted 0 instead of blank');
  assert.equal((await headerCount(loading.page, '主机 空主机', 'host-count'))?.text, '0', 'R160: visible host header shows a muted 0 instead of blank');
  assert.equal((await headerCount(loading.page, '切换项目 核心项目', 'project-count'))?.text, '0', 'R160: visible project header shows a muted 0 instead of blank');
  for (const [prefix, testId] of [['切换置顶分组', 'pinned-count'], ['主机 空主机', 'host-count'], ['切换项目 核心项目', 'project-count']]) {
    const zero = await headerCount(loading.page, prefix, testId);
    assert.ok(zero && zero.spans.every((span) => span.color === 'rgb(113, 113, 122)'), `${prefix}: zero uses muted grey, never a fabricated active colour or 0/0`);
  }
  assert.equal(await loading.page.getByText('0/0', { exact: true }).count(), 0, 'never invent an active 0/0 ratio');
  await loading.page.evaluate((agents) => window.fixture.seed({ agents }), scene.agents.filter((agent) => agent.workspace.key === JSON.stringify(['h1', scene.pin.id])));
  await waitWorkspaceCount(loading.page, '周报整理', '1/2');
  assert.equal((await headerCount(loading.page, '切换置顶分组', 'pinned-count'))?.text, '1/2', 'digits appear together with loaded session data');
  assert.equal((await headerCount(loading.page, '主机 空主机，', 'host-count'))?.text, '1/2');
  assert.deepEqual(loading.errors, []);
  await loading.page.close();
});
test('R47: R160 工作区活跃数计数口径——全空闲灰总数、未读不计、混合取最紧急颜色、无会话不显示', { timeout: 120000 }, async () => {
  const now = Date.now();
  const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  const project = makeProject('p-count', '计数项目');
  const quiet = makeWorkspace(project, 'w-quiet', 'done', { title: '全空闲工作区' });
  const unread = makeWorkspace(project, 'w-unread', 'done', { title: '未读不计工作区' });
  const needs = makeWorkspace(project, 'w-needs', 'needs_input', { title: '待查看最紧急工作区' });
  const error = makeWorkspace(project, 'w-error', 'failed', { title: '出错最紧急工作区' });
  const running = makeWorkspace(project, 'w-running', 'running', { title: '运行最紧急工作区' });
  const waiting = makeWorkspace(project, 'w-waiting', 'waiting', { title: '等待最紧急工作区' });
  const initializing = makeWorkspace(project, 'w-init', 'done', { title: '仅启动中工作区' });
  const empty = makeWorkspace(project, 'w-empty', 'done', { title: '无会话工作区' });
  const agents = [
    // all quiet: idle + closed
    makeAgent(quiet, 'c-idle-1', { title: '空闲一', status: 'idle', lastActivityAt: iso(1) }),
    makeAgent(quiet, 'c-idle-2', { title: '空闲二', status: 'closed', lastActivityAt: iso(2) }),
    makeAgent(quiet, 'c-idle-3', { title: '空闲三', status: 'idle', lastActivityAt: iso(3) }),
    // only finished-unread results
    makeAgent(unread, 'u-1', { title: '完成待看一', status: 'closed', requiresAttention: true, attentionReason: 'finished', lastActivityAt: iso(4) }),
    makeAgent(unread, 'u-2', { title: '完成待看二', status: 'idle', requiresAttention: true, attentionReason: 'finished', lastActivityAt: iso(5) }),
    // needs-attention + running + unread
    makeAgent(needs, 'n-1', { title: '等待授权', status: 'idle', requiresAttention: true, attentionReason: 'permission', lastActivityAt: iso(6) }),
    makeAgent(needs, 'n-2', { title: '同时运行', status: 'running', lastActivityAt: iso(7) }),
    makeAgent(needs, 'n-3', { title: '完成未读', status: 'idle', requiresAttention: true, attentionReason: 'finished', lastActivityAt: iso(8) }),
    // error + running + waiting + initializing + unread + idle
    makeAgent(error, 'e-1', { title: '出错会话', status: 'error', requiresAttention: true, attentionReason: 'error', lastActivityAt: iso(9) }),
    makeAgent(error, 'e-2', { title: '出错工作区运行', status: 'running', lastActivityAt: iso(10) }),
    makeAgent(error, 'e-3', { title: '出错工作区等待', status: 'idle', backgroundWork: { count: 1 }, lastActivityAt: iso(11) }),
    makeAgent(error, 'e-4', { title: '出错工作区启动', status: 'initializing', lastActivityAt: iso(12) }),
    makeAgent(error, 'e-5', { title: '出错工作区未读', status: 'idle', requiresAttention: true, attentionReason: 'finished', lastActivityAt: iso(13) }),
    // running + waiting + initializing + unread + idle
    makeAgent(running, 'r-1', { title: '运行会话', status: 'running', lastActivityAt: iso(14) }),
    makeAgent(running, 'r-2', { title: '等待会话', status: 'closed', backgroundWork: { count: 2 }, lastActivityAt: iso(15) }),
    makeAgent(running, 'r-3', { title: '启动会话', status: 'initializing', lastActivityAt: iso(16) }),
    makeAgent(running, 'r-4', { title: '运行工作区未读', status: 'closed', requiresAttention: true, attentionReason: 'finished', lastActivityAt: iso(17) }),
    makeAgent(running, 'r-5', { title: '运行工作区空闲', status: 'idle', lastActivityAt: iso(18) }),
    // waiting + initializing + idle
    makeAgent(waiting, 'w-1', { title: '等待后续', status: 'idle', backgroundWork: { count: 3 }, lastActivityAt: iso(19) }),
    makeAgent(waiting, 'w-2', { title: '等待时启动', status: 'initializing', lastActivityAt: iso(20) }),
    makeAgent(waiting, 'w-3', { title: '等待时空闲', status: 'idle', lastActivityAt: iso(21) }),
    // initializing only + idle
    makeAgent(initializing, 'i-1', { title: '仅启动会话', status: 'initializing', lastActivityAt: iso(22) }),
    makeAgent(initializing, 'i-2', { title: '启动时空闲', status: 'idle', lastActivityAt: iso(23) }),
  ];
  const { page, errors } = await openPage({ width: 1280, height: 900 });
  await seedAndMount(page, {
    data: { hosts: [{ serverId: 'h1', label: '主机一', status: 'online' }], projects: [project], workspaces: [quiet, unread, needs, error, running, waiting, initializing, empty], agents },
  });
  const MUTED = 'rgb(113, 113, 122)';
  const WARNING = 'rgb(217, 119, 6)';
  const DANGER = 'rgb(220, 38, 38)';
  const RUNNING_BLUE = 'rgb(37, 99, 235)';
  const WAITING_CYAN = 'rgb(14, 116, 144)';
  const expectCount = async (title, text, color) => {
    const info = await workspaceRowCount(page, title);
    assert.ok(info, `${title}: count badge exists`);
    assert.equal(info.text, text, `${title}: active/total text`);
    if (text.includes('/')) {
      assert.equal(info.spans.length, 2, `${title}: active numerator and muted /total denominator`);
      assert.equal(info.spans[0].color, color, `${title}: numerator colour`);
      assert.equal(info.spans[0].fontWeight, '600', `${title}: numerator weight`);
      assert.ok(info.spans[0].width > 0 && info.spans[0].height > 0 && info.spans[0].scrollWidth <= Math.ceil(info.spans[0].clientWidth) + 1, `${title}: numerator fully painted`);
      assert.equal(info.spans[1].color, MUTED, `${title}: denominator muted`);
      assert.equal(info.spans[1].fontWeight, '400');
    } else {
      assert.equal(info.spans.length, 1, `${title}: zero numerator shows only a grey total without slash`);
      assert.equal(info.spans[0].color, MUTED, `${title}: zero-active total is muted`);
    }
    return info;
  };

  await expectCount('全空闲工作区', '3', null);
  await expectCount('未读不计工作区', '2/2', 'rgb(34, 197, 94)'); // unified: both finished-unread main rows are active needs_review (green)
  await expectCount('待查看最紧急工作区', '3/3', WARNING); // needs_confirm + running + green needs_review are all active; warning orange leads
  await expectCount('出错最紧急工作区', '4/5', DANGER); // error + running + waiting + green needs_review active; plain initializing is done
  await expectCount('运行最紧急工作区', '3/5', RUNNING_BLUE); // running + waiting + green needs_review; plain initializing/idle are done
  await expectCount('等待最紧急工作区', '1/3', WAITING_CYAN); // waiting only; plain initializing + idle are done
  await expectCount('仅启动中工作区', '2', null); // official: initializing is not a separate active bucket → zero numerator, grey total

  assert.equal(await page.getByRole('button', { name: /^打开工作区 无会话工作区，/ }).isVisible(), true, 'the empty workspace row itself stays visible');
  assert.equal(await workspaceRowCount(page, '无会话工作区'), null, 'no visible sessions → no count badge');
  assert.equal(await page.getByRole('button', { name: '展开会话 无会话工作区', exact: true }).count(), 0, 'no sessions → no arrow');
  const emptyVisual = await readWorkspaceVisual(page, '无会话工作区');
  assert.equal(emptyVisual.innerText.trim(), '无会话工作区', 'no host/project/branch info → no second line and no blank placeholder');
  assert.equal(await page.getByText(/个会话 · .*运行中/).count(), 0);
  await shot(page, 'r8-count-states.png');
  assert.deepEqual(errors, []);
  await page.close();
});

test('R47: R160 搜索时工作区计数按现有命中口径（标题命中只数命中行，工作区自身命中数全部可见行）', { timeout: 90000 }, async () => {
  const now = Date.now();
  const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  const project = makeProject('p-search', '搜索项目');
  const ws = makeWorkspace(project, 'w-front', 'running', { title: '前端工程' });
  const agents = [
    makeAgent(ws, 's-fix', { title: '修复登录超时', status: 'running', lastActivityAt: iso(1) }),
    makeAgent(ws, 's-deploy', { title: '部署脚本', status: 'running', lastActivityAt: iso(2) }),
    makeAgent(ws, 's-tidy', { title: '日常整理', status: 'idle', lastActivityAt: iso(3) }),
  ];
  const { page, errors } = await openPage({ width: 1280, height: 900 });
  await seedAndMount(page, { data: { hosts: [{ serverId: 'h1', label: '主机一', status: 'online' }], projects: [project], workspaces: [ws], agents } });
  const search = page.getByRole('textbox', { name: '搜索主机与工作区' });
  assert.equal((await workspaceRowCount(page, '前端工程'))?.text, '2/3', 'idle search: two running of three visible');

  await search.fill('登录');
  await waitWorkspaceCount(page, '前端工程', '1/1');
  assert.equal(await sessionOpenCount(page), 1, 'title-only search shows only the matched session');
  assert.deepEqual(await sessionTitlesInOrder(page), ['修复登录超时']);
  const loginHit = await workspaceRowCount(page, '前端工程');
  assert.equal(loginHit?.spans[0].color, 'rgb(37, 99, 235)', 'matched running hit keeps the running blue');
  assert.equal(loginHit?.aria, '打开工作区 前端工程，运行中，1 个活跃，共 1 个会话');
  await shot(page, 'r8-search-hit-count.png');

  await search.fill('整理');
  await waitWorkspaceCount(page, '前端工程', '1');
  assert.deepEqual(await sessionTitlesInOrder(page), ['日常整理'], 'an idle-only title hit shows just that row');
  const idleHit = await workspaceRowCount(page, '前端工程');
  assert.equal(idleHit?.spans.length, 1, 'a hit with zero active sessions shows only the grey matched total');
  assert.equal(idleHit?.spans[0].color, 'rgb(113, 113, 122)');
  assert.equal(idleHit?.aria, '打开工作区 前端工程，已完成，0 个活跃，共 1 个会话');

  await search.fill('前端');
  await waitWorkspaceCount(page, '前端工程', '2/3');
  assert.equal(await sessionOpenCount(page), 0, 'workspace-own match keeps the saved collapsed state until the arrow is clicked');
  assert.equal((await workspaceRowCount(page, '前端工程'))?.text, '2/3', 'workspace-own match counts every visible session of the workspace');
  await page.getByRole('button', { name: '展开会话 前端工程', exact: true }).click();
  await sessionRow(page, '修复登录超时').waitFor({ state: 'visible' });
  assert.equal(await sessionOpenCount(page), 2, '追加二/四: own-match search lists official non-done rows only; unmatched done 日常整理 stays hidden');
  assert.equal(await sessionRow(page, '日常整理').count(), 0);
  assert.equal((await workspaceRowCount(page, '前端工程'))?.text, '2/3', 'and the count still reflects all three visible sessions including the hidden done row');

  await page.getByRole('button', { name: '清空搜索', exact: true }).click();
  await waitWorkspaceCount(page, '前端工程', '2/3');
  assert.equal(await page.getByRole('button', { name: /^打开工作区 前端工程，/ }).count(), 1);
  assert.deepEqual(errors, []);
  await page.close();
});

test('R47: R160 1280/300/390 浅色与深色——右侧数字与主机行数字右对齐、长标题不挤掉数字、触屏热区44', { timeout: 180000 }, async () => {
  const now = Date.now();
  const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  const longTitle = '超长工作区标题用于验证三百与三百九十宽度下右侧活跃计数不会被长标题挤掉也不会越出侧栏边界';
  const project = makeProject('p-layout', '布局项目');
  const ws = makeWorkspace(project, 'w-long', 'running', { title: longTitle, lastPromptAt: iso(1) });
  const agents = [
    makeAgent(ws, 'l-run', { title: '布局运行会话', status: 'running', lastActivityAt: iso(1) }),
    makeAgent(ws, 'l-wait', { title: '布局等待会话', status: 'idle', backgroundWork: { count: 1 }, lastActivityAt: iso(2) }),
    makeAgent(ws, 'l-init', { title: '布局启动会话', status: 'initializing', lastActivityAt: iso(3) }),
    makeAgent(ws, 'l-idle', { title: '布局空闲会话', status: 'idle', lastActivityAt: iso(4) }),
    makeAgent(ws, 'l-unread', { title: '布局未读会话', status: 'closed', requiresAttention: true, attentionReason: 'finished', lastActivityAt: iso(5) }),
  ];
  const data = { hosts: [{ serverId: 'h1', label: '主机一', status: 'online' }], projects: [project], workspaces: [ws], agents };
  for (const themeName of ['light', 'dark']) {
    for (const width of [1280, 300, 390]) {
      const context = `${width}/${themeName}`;
      const viewport = width === 390 ? { width: 390, height: 844 } : { width: 1280, height: 900 };
      const { page, errors } = await openPage(viewport);
      await applyTheme(page, themeName);
      if (width !== 1280) await setFrameWidth(page, width);
      await seedAndMount(page, { data });
      const info = await workspaceRowCount(page, longTitle);
      assert.ok(info, `${context}: long-title workspace count exists`);
  assert.equal(info.text, '3/5', `${context}: unified active = running + waiting + green needs_review = 3 of 5 visible; only done (initializing/idle) is non-active`);
      assert.equal(info.spans.length, 2);
      const expectedRunning = themeName === 'dark' ? 'rgb(96, 165, 250)' : 'rgb(37, 99, 235)';
      const expectedMuted = themeName === 'dark' ? 'rgb(156, 163, 175)' : 'rgb(113, 113, 122)';
      assert.equal(info.spans[0].color, expectedRunning, `${context}: running numerator colour`);
      assert.equal(info.spans[1].color, expectedMuted, `${context}: muted denominator colour`);
      for (const [index, span] of info.spans.entries()) {
        assert.ok(span.width > 0 && span.height > 0, `${context}: count span ${index} (${span.text}) keeps a painted box`);
        assert.ok(span.scrollWidth <= Math.ceil(span.clientWidth) + 1, `${context}: count span ${index} is not clipped`);
      }
      const paintedDigits = info.spans.reduce((sum, span) => sum + span.width, 0);
      assert.ok(info.width > 0 && info.width >= paintedDigits - 0.5, `${context}: count badge encloses both painted digit groups (${info.width} >= ${paintedDigits})`);
      assert.ok(info.right <= (width === 1280 ? 300 : width) + 0.5, `${context}: badge right ${info.right} stays inside the sidebar`);
      const visual = await readWorkspaceVisual(page, longTitle);
      assert.ok(visual && visual.titleWidth >= 71.5, `${context}: long title keeps a readable width (${visual?.titleWidth})`);
      const titleNode = await page.evaluate((target) => {
        const button = [...document.querySelectorAll('[role="button"]')]
          .find((node) => (node.getAttribute('aria-label') ?? '').startsWith(`打开工作区 ${target}，`));
        const span = [...button.querySelectorAll('span')].find((node) => node.textContent === target);
        const rect = span.getBoundingClientRect();
        const overflow = getComputedStyle(span);
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, textOverflow: overflow.textOverflow, overflow: overflow.overflow };
      }, longTitle);
      assert.ok(titleNode.right <= info.left + 0.5, `${context}: title box right ${titleNode.right} never overlaps/steals the count area starting at ${info.left}`);
      assert.ok(info.left >= titleNode.left, `${context}: count sits right of the title origin`);
      assert.equal(titleNode.textOverflow, 'ellipsis', `${context}: overlong title truncates with ellipsis instead of pushing the digits`);
      const host = await headerCount(page, '主机 主机一', 'host-count');
      assert.ok(host, `${context}: host count exists`);
      assert.ok(Math.abs(info.right - host.right) <= 0.5, `${context}: workspace count right ${info.right} aligns with host count right ${host.right}`);
  assert.ok(host.spans.length === 2 && host.text === '3/5', `${context}: addendum 3 host header sums session counts (3 active / 5 total), not workspace count`);
      if ((width === 300 && themeName === 'dark') || (width === 390 && themeName === 'light')) {
        await shot(page, `r8-align-${width}-${themeName}.png`);
      }
      assert.deepEqual(errors, [], `${context}: no page errors`);
      await page.close();
    }
  }

  // Touch/coarse pointer: the row controls this change touches keep a real 44px target.
  // hasTouch alone reports `(pointer: coarse)` in Chromium; isMobile would
  // switch the page to a 980px layout viewport because this fixture has no
  // meta viewport, which would shrink the 390px screenshot instead of testing it.
  const touch = await openPage({ width: 390, height: 844 }, { hasTouch: true });
  await setFrameWidth(touch.page, 390);
  assert.equal(await touch.page.evaluate(() => matchMedia('(pointer: coarse)').matches), true, 'touch emulation reports a coarse pointer');
  await seedAndMount(touch.page, { prefs: defaultPrefs({ expandedWorkspaceSessions: [ws.ref.key] }), data });
  await sessionRow(touch.page, '布局运行会话').waitFor({ state: 'visible' });
  const touchGeometry = await touch.page.evaluate(({ target, sessionTitle }) => {
    const box = (node) => {
      if (!node) return null;
      const rect = node.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height };
    };
    const byLabel = (label) => [...document.querySelectorAll('[role="button"]')].find((node) => node.getAttribute('aria-label') === label);
    const openWorkspace = [...document.querySelectorAll('[role="button"]')]
      .find((node) => (node.getAttribute('aria-label') ?? '').startsWith(`打开工作区 ${target}，`));
    const countBadge = openWorkspace?.parentElement?.querySelector('[data-testid="workspace-session-count"]');
    const hostCount = [...document.querySelectorAll('[role="button"]')]
      .find((node) => (node.getAttribute('aria-label') ?? '').startsWith('主机 主机一，'))?.querySelector('[data-testid="host-count"]');
    const arrowNode = byLabel(`折叠会话 ${target}`);
    const menuNode = byLabel(`工作区操作 ${target}`);
    const sessionMenuNode = byLabel(`会话操作 ${sessionTitle}`);
    return {
      frame: box(document.querySelector('[data-testid="sidebar-view-frame"]')),
      workspaceOpen: box(openWorkspace),
      workspaceArrow: box(arrowNode),
      workspaceArrowHitSlop: arrowNode?.getAttribute('data-hitslop') ?? null,
      workspaceMenu: box(menuNode),
      workspaceMenuHitSlop: menuNode?.getAttribute('data-hitslop') ?? null,
      workspaceCount: box(countBadge),
      hostCount: box(hostCount),
      sessionOpen: box([...document.querySelectorAll('[role="button"]')]
        .find((node) => (node.getAttribute('aria-label') ?? '').startsWith(`打开会话 ${sessionTitle}，`))),
      sessionMenu: box(sessionMenuNode),
      sessionMenuHitSlop: sessionMenuNode?.getAttribute('data-hitslop') ?? null,
    };
  }, { target: longTitle, sessionTitle: '布局运行会话' });
  const parseHitSlop = (raw) => {
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return typeof parsed === 'number' ? { top: parsed, bottom: parsed, left: parsed, right: parsed } : parsed;
  };
  for (const key of ['workspaceOpen', 'workspaceArrow', 'sessionOpen']) {
    assert.ok(touchGeometry[key], `touch: ${key} exists`);
    assert.ok(touchGeometry[key].height >= 44 - 0.1, `touch: ${key} hit height >= 44 (${touchGeometry[key].height})`);
  }
  // R160: painted arrow/menu boxes are compact; invisible hitSlop keeps the ≥44px touch target.
  assert.ok(touchGeometry.workspaceArrow.width > 0 && touchGeometry.workspaceArrow.width <= 24, `touch: workspace arrow painted slot is compact ≤24px (${touchGeometry.workspaceArrow.width})`);
  for (const [key, slopKey] of [['workspaceArrow', 'workspaceArrowHitSlop'], ['workspaceMenu', 'workspaceMenuHitSlop'], ['sessionMenu', 'sessionMenuHitSlop']]) {
    const boxValue = touchGeometry[key];
    assert.ok(boxValue, `touch: ${key} exists`);
    assert.ok(boxValue.width <= 28, `touch: ${key} stays a compact painted width ≤28px (${boxValue.width}×${boxValue.height})`);
    // The arrow uses the full 44px coarse row height as its painted hit box, while row-end … stays ~22×22.
    if (key !== 'workspaceArrow') assert.ok(boxValue.height <= 28, `touch: ${key} stays a compact painted trigger ≤28px (${boxValue.width}×${boxValue.height})`);
    const slop = parseHitSlop(touchGeometry[slopKey]);
    assert.ok(boxValue.width + (slop.left ?? 0) + (slop.right ?? 0) >= 44 - 0.1, `touch: ${key} effective hit width reaches ≥44 via invisible hitSlop (${boxValue.width}+${JSON.stringify(slop)})`);
    assert.ok(boxValue.height + (slop.top ?? 0) + (slop.bottom ?? 0) >= 44 - 0.1, `touch: ${key} effective hit height reaches ≥44 via invisible hitSlop (${boxValue.height}+${JSON.stringify(slop)})`);
  }
  assert.ok(touchGeometry.workspaceOpen.right <= touchGeometry.frame.right + 0.5);
  assert.ok(touchGeometry.workspaceCount && touchGeometry.workspaceCount.width > 0);
  assert.ok(Math.abs(touchGeometry.workspaceCount.right - touchGeometry.hostCount.right) <= 0.5, 'touch: the count still right-aligns with the host count');
  assert.equal((await workspaceRowCount(touch.page, longTitle))?.text, '3/5');
  await shot(touch.page, 'r8-touch-390.png');
  assert.deepEqual(touch.errors, []);
  await touch.page.close();
});

// ---------------------------------------------------------------------------
// Dispatch 160 addenda (16:10 / 16:45) — top-level session alignment and
// non-idle expanded lists.
// ---------------------------------------------------------------------------
function r9AlignFixture() {
  const now = Date.now();
  const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  const p1 = makeProject('p-r9-a', '对齐项目');
  const p2 = makeProject('p-r9-b', '远端项目', 'h2');
  const pinned = makeWorkspace(p1, 'w-r9-pinned', 'running', { title: '置顶工作区', branch: 'main', pinnedAt: iso(1), lastPromptAt: iso(1) });
  const host = makeWorkspace(p1, 'w-r9-host', 'running', { title: '主机工作区', branch: 'main', lastPromptAt: iso(2) });
  const unread = makeWorkspace(p1, 'w-r9-unread', 'done', { title: '未读工作区', branch: 'main', lastPromptAt: iso(3) });
  const remote = makeWorkspace(p2, 'w-r9-remote', 'running', { title: '远端工作区', branch: 'main', lastPromptAt: iso(4) });
  const pinTop = makeAgent(pinned, 'a-r9-pin', { title: '置顶顶层会话', status: 'running', lastActivityAt: iso(1) });
  const parent = makeAgent(host, 'a-r9-parent', { title: '对齐父会话', status: 'running', lastActivityAt: iso(2) });
  const siblingError = makeAgent(host, 'a-r9-sibling-error', { title: '同级出错顶层会话', status: 'error', requiresAttention: true, attentionReason: 'error', lastActivityAt: iso(2.5) });
  const child = makeAgent(host, 'a-r9-child', { title: '二级子会话', status: 'error', requiresAttention: true, attentionReason: 'error', parentAgent: parent.ref, lastActivityAt: iso(3) });
  const grand = makeAgent(host, 'a-r9-grand', {
    title: '三级孙会话', status: 'idle', requiresAttention: true, attentionReason: 'permission', parentAgent: child.ref, lastActivityAt: iso(4),
  });
  const great = makeAgent(host, 'a-r9-great', {
    title: '四级曾孙会话', status: 'idle', requiresAttention: true, attentionReason: 'finished', parentAgent: grand.ref, lastActivityAt: iso(5),
  });
  const unreadAgents = Array.from({ length: 6 }, (_, index) => makeAgent(unread, `a-r9-unread-${index + 1}`, {
    title: `完成待看 ${'一二三四五六'[index]}`, status: 'idle', requiresAttention: true, attentionReason: 'finished', lastActivityAt: iso(6 + index),
  }));
  const remoteTop = makeAgent(remote, 'a-r9-remote-top', { title: '远端顶层会话', status: 'running', lastActivityAt: iso(1) });
  const cross = makeAgent(remote, 'a-r9-cross', { title: '跨主机子会话', status: 'running', parentAgent: parent.ref, lastActivityAt: iso(1) });
  const crossGrand = makeAgent(remote, 'a-r9-cross-grand', { title: '跨主机孙会话', status: 'running', parentAgent: cross.ref, lastActivityAt: iso(1.5) });
  return {
    pinned, host, unread, remote,
    data: {
      hosts: [{ serverId: 'h1', label: '主机一', status: 'online' }, { serverId: 'h2', label: '主机二', status: 'online' }],
      projects: [p1, p2],
      workspaces: [pinned, host, unread, remote],
      agents: [pinTop, parent, siblingError, child, grand, great, ...unreadAgents, remoteTop, cross, crossGrand],
    },
  };
}

/** Geometry report for every expanded workspace list in the current view. */
const readR9Alignment = (page) => page.evaluate(() => {
  const box = (node) => {
    if (!node) return null;
    const r = node.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, centerX: r.left + r.width / 2 };
  };
  const workspaces = [];
  for (const button of document.querySelectorAll('[role="button"]')) {
    const aria = button.getAttribute('aria-label') ?? '';
    if (!aria.startsWith('打开工作区 ')) continue;
    const title = aria.slice('打开工作区 '.length).split('，')[0];
    const outer = button.parentElement;
    const list = outer?.nextElementSibling;
    if (!list || !list.querySelector('[role="button"][aria-label^="打开会话 "]')) continue;
    const glyph = button.firstElementChild;
    const spans = [...button.querySelectorAll('span')];
    const titleSpan = spans.find((span) => span.textContent === title);
    const metaSpan = spans.find((span) => (span.textContent ?? '').includes('main'));
    const rows = [...list.querySelectorAll('[role="button"]')]
      .filter((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开会话 '))
      .map((sessionButton) => {
        const label = sessionButton.getAttribute('aria-label') ?? '';
        const rowTitle = label.slice('打开会话 '.length).split('，')[0];
        const sessionOuter = sessionButton.parentElement;
        const titleNode = [...sessionButton.querySelectorAll('span')].find((span) => span.textContent === rowTitle);
        const originNode = [...sessionButton.querySelectorAll('span')].find((span) => (span.textContent ?? '').startsWith('来自 '));
        const titleStyle = getComputedStyle(titleNode);
        return {
          title: rowTitle,
          aria: label,
          paddingLeft: parseFloat(getComputedStyle(sessionOuter).paddingLeft),
          glyph: box(sessionButton.firstElementChild),
          titleBox: box(titleNode),
          originBox: box(originNode),
          titleWeight: titleStyle.fontWeight,
          titleColor: titleStyle.color,
          titleFontSize: parseFloat(titleStyle.fontSize),
        };
      });
    const more = list.querySelector('[role="button"][aria-label="显示更多"]');
    const moreSpan = more ? [...more.querySelectorAll('span')].find((span) => span.textContent === '显示更多') : null;
    const content = outer.closest('[data-scrollview-content="true"]');
    const outerBox = box(outer);
    const contentBox = box(content);
    const contentPaddingLeft = content ? parseFloat(getComputedStyle(content).paddingLeft) || 0 : 0;
    workspaces.push({
      title,
      aria,
      glyph: box(glyph),
      meta: box(metaSpan),
      // Canonical top-level text boundary of the scroll content itself: remove
      // section-wrapper indentation from this row's actual measured meta text.
      canonicalBoundary: contentBox && outerBox && metaSpan ? contentBox.left + contentPaddingLeft + (box(metaSpan).left - outerBox.left) : null,
      showMore: more ? box(more) : null,
      showMoreTextLeft: moreSpan ? box(moreSpan).left : null,
      titleWeight: getComputedStyle(titleSpan).fontWeight,
      titleColor: getComputedStyle(titleSpan).color,
      titleFontSize: parseFloat(getComputedStyle(titleSpan).fontSize),
      rows,
    });
  }
  return { workspaces };
});

function assertR9Alignment(report, context, expectedTitleColor = 'rgb(9, 9, 11)') {
  assert.ok(report.workspaces.length >= 4, `${context}: every expanded workspace list is measured (${report.workspaces.length})`);
  const canonicalBoundaries = [];
  let showMore = null;
  let hostChecked = false;
  let remoteChecked = false;
  for (const ws of report.workspaces) {
    assert.ok(ws.meta, `${context} ${ws.title}: second-line text exists to align against`);
    assert.ok(ws.rows.length >= 1, `${context} ${ws.title}: expanded list has at least one listed row`);
    const minPad = Math.min(...ws.rows.map((row) => row.paddingLeft));
    for (const row of ws.rows) {
      // R72: every displayed row is a top-level workspace session. No row may
      // carry a deeper indent step and no row may render a 来自 host sub-line.
      assert.ok(Math.abs(row.paddingLeft - minPad) <= 0.01, `${context} ${ws.title}: ${row.title} must stay at the single top-level padding (${row.paddingLeft} vs ${minPad})`);
      assert.equal(row.originBox, null, `${context} ${ws.title}: ${row.title} renders no cross-host origin sub-line`);
      const dx = Math.abs(row.glyph.centerX - ws.glyph.centerX);
      assert.ok(dx <= 1, `${context} ${ws.title}: ${row.title} status icon center x differs from workspace status icon by ${dx}px (<=1px)`);
      assert.ok(Math.abs(row.glyph.left - ws.glyph.left) <= 0.5, `${context} ${ws.title}: ${row.title} glyph starts at the workspace glyph slot (${row.glyph.left} vs ${ws.glyph.left})`);
      assert.ok(Math.abs(row.titleBox.left - ws.meta.left) <= 0.5, `${context} ${ws.title}: ${row.title} title left ${row.titleBox.left} aligns with workspace second-line text left ${ws.meta.left}`);
      assert.ok(Math.abs(row.glyph.centerX - row.titleBox.left) > 1, `${context}: the status icon sits in the glyph column left of the title, never skipped into the arrow column`);
    }
    assert.ok(ws.canonicalBoundary !== null, `${context} ${ws.title}: canonical scroll-content boundary measured`);
    canonicalBoundaries.push(ws.canonicalBoundary);
    for (const row of ws.rows) {
      assert.equal(row.titleWeight, '400', `${context} ${ws.title}: session title ${row.title} uses regular weight even for active/error/unread states`);
      assert.equal(row.titleColor, ws.titleColor, `${context}: session title colour stays the existing foreground token`);
      assert.equal(row.titleColor, expectedTitleColor, `${context}: theme foreground colour is unchanged`);
    }
    assert.equal(ws.titleWeight, '600', `${context} ${ws.title}: workspace title is always 600 (active or inactive, native done or active)`);
    if (ws.title === '主机工作区') {
      const byTitle = Object.fromEntries(ws.rows.map((row) => [row.title, row]));
      const parent = byTitle['对齐父会话'];
      const sibling = byTitle['同级出错顶层会话'];
      assert.ok(parent && sibling, `${context}: both top-level host sessions are listed`);
      assert.deepEqual(ws.rows.map((row) => row.title).sort(), ['同级出错顶层会话', '对齐父会话'].sort(), `${context}: host workspace lists only the two top-level sessions; child, grandchild and great-grandchild are absent`);
      for (const hidden of ['二级子会话', '三级孙会话', '四级曾孙会话']) {
        assert.equal(byTitle[hidden], undefined, `${context}: ${hidden} is never indented or listed under its parent after R72`);
      }
      assert.equal(parent.paddingLeft, sibling.paddingLeft, `${context}: top-level sessions share one padding regardless of official bucket`);
      hostChecked = true;
    }
    if (ws.title === '未读工作区') {
      assert.equal(ws.rows.length, 5, `${context}: six completed-unread rows show five by default with 显示更多`);
      assert.ok(ws.showMore && ws.showMoreTextLeft !== null, `${context}: 显示更多 renders only because completed-unread roots exceed five`);
  assert.ok(ws.rows.every((row) => row.aria.includes('，待查看，')), `${context}: listed rows are completed-unread main sessions (unified needs_review)`);
      showMore = { textLeft: ws.showMoreTextLeft, titleLeft: ws.rows[0].titleBox.left };
    }
    if (ws.title === '远端工作区') {
      assert.deepEqual(ws.rows.map((row) => row.title), ['远端顶层会话'], `${context}: remote workspace lists its own top-level session only; cross-host child and grandchild are excluded with no 来自 origin line`);
      remoteChecked = true;
    }
  }
  const boundary = canonicalBoundaries[0];
  for (const left of canonicalBoundaries) assert.ok(Math.abs(left - boundary) <= 0.5, `${context}: every workspace row uses the same canonical top-level text offset inside its section wrapper (${left} vs ${boundary})`);
  assert.ok(showMore, `${context}: unread workspace show-more was measured`);
  assert.ok(Math.abs(showMore.textLeft - showMore.titleLeft) <= 0.5, `${context}: 显示更多 text left ${showMore.textLeft} follows the top-level session title boundary ${showMore.titleLeft}`);
  assert.ok(hostChecked, `${context}: host workspace top-level-only rows were checked`);
  assert.ok(remoteChecked, `${context}: remote workspace top-level-only rows were checked`);
  return { boundary };
}

test('R47: R160追加一 + R72 顶层会话图标与工作区图标同列、标题对齐第二行、字重与显示更多/空状态同边界；子会话不列出、不缩进、无来源副行（1280/300/390+放大字号）', { timeout: 300000 }, async () => {
  const fixture = r9AlignFixture();
  const expanded = [fixture.pinned.ref.key, fixture.host.ref.key, fixture.unread.ref.key, fixture.remote.ref.key];
  const autoReports = new Map();
  let autoTitleFont390 = 0;
  for (const width of [1280, 300, 390]) {
    const viewport = width === 390 ? { width: 390, height: 844 } : { width: 1280, height: 900 };
    for (const viewMode of ['host', 'status']) {
      const context = `${width}/${viewMode}/auto`;
      const { page, errors } = await openPage(viewport);
      if (width !== 1280) await setFrameWidth(page, width);
      await seedAndMount(page, { prefs: defaultPrefs({ viewMode, textSize: 'auto', expandedWorkspaceSessions: expanded }), data: fixture.data });
      await page.getByRole('button', { name: /^打开工作区 / }).first().waitFor({ state: 'visible' });
      const report = await readR9Alignment(page);
      const metrics = assertR9Alignment(report, context);
      autoReports.set(context, metrics);
      if (width === 390 && viewMode === 'host') autoTitleFont390 = report.workspaces.find((ws) => ws.title === '主机工作区').rows[0].titleFontSize;
      if (viewMode === 'host') await shot(page, `r9-align-${width}-${viewMode}-auto.png`);
      if (width === 390 && viewMode === 'status') await shot(page, 'r9-align-390-status-auto.png');
      assert.deepEqual(errors, [], `${context}: no page errors`);
      await page.close();
    }
  }

  // r9-fix: re-shoot alignment in the other theme too — 390 and desktop × light/dark, host and status.
  for (const width of [1280, 390]) {
    const viewport = width === 390 ? { width: 390, height: 844 } : { width: 1280, height: 900 };
    for (const viewMode of ['host', 'status']) {
      const context = `${width}/${viewMode}/auto-dark`;
      const { page, errors } = await openPage(viewport);
      await applyTheme(page, 'dark');
      if (width !== 1280) await setFrameWidth(page, width);
      await seedAndMount(page, { prefs: defaultPrefs({ viewMode, textSize: 'auto', expandedWorkspaceSessions: expanded }), data: fixture.data });
      await page.getByRole('button', { name: /^打开工作区 / }).first().waitFor({ state: 'visible' });
      const report = await readR9Alignment(page);
      const metrics = assertR9Alignment(report, context, 'rgb(249, 250, 251)');
      const lightMetrics = autoReports.get(`${width}/${viewMode}/auto`);
      assert.ok(Math.abs(metrics.boundary - lightMetrics.boundary) <= 0.5, `${context}: dark theme keeps the same canonical session text boundary`);
      await shot(page, `r9-align-${width}-${viewMode}-auto-dark.png`);
      assert.deepEqual(errors, [], `${context}: no page errors`);
      await page.close();
    }
  }

  // One text-size tier larger ("large" 16 vs auto 14): geometry still aligns and the shared step grows with the font scale.
  const large = await openPage({ width: 390, height: 844 });
  await setFrameWidth(large.page, 390);
  await seedAndMount(large.page, { prefs: defaultPrefs({ viewMode: 'host', textSize: 'large', expandedWorkspaceSessions: expanded }), data: fixture.data });
  await large.page.getByRole('button', { name: /^打开工作区 / }).first().waitFor({ state: 'visible' });
  const largeReport = await readR9Alignment(large.page);
  const largeMetrics = assertR9Alignment(largeReport, '390/host/large');
  const auto390 = autoReports.get('390/host/auto');
  assert.ok(largeMetrics.boundary > auto390.boundary + 1, `large tier moves the canonical text boundary right with the scaled glyph (${largeMetrics.boundary} > ${auto390.boundary})`);
  const largeFont = largeReport.workspaces.find((ws) => ws.title === '主机工作区').rows[0].titleFontSize;
  assert.ok(autoTitleFont390 > 0 && largeFont > autoTitleFont390, `large tier grows the title font (${largeFont} > ${autoTitleFont390})`);
  await shot(large.page, 'r9-align-390-host-large.png');
  assert.deepEqual(large.errors, []);
  await large.page.close();

  // Empty state follows the same text boundary in host and status views.
  for (const width of [1280, 300, 390]) {
    const viewport = width === 390 ? { width: 390, height: 844 } : { width: 1280, height: 900 };
    for (const viewMode of ['host', 'status']) {
      const context = `${width}/${viewMode}/empty`;
      const { page, errors } = await openPage(viewport);
      if (width !== 1280) await setFrameWidth(page, width);
      await seedAndMount(page, {
        prefs: defaultPrefs({ viewMode, textSize: 'auto' }),
        data: { hosts: [], projects: [], workspaces: [], agents: [] },
      });
      const label = viewMode === 'host' ? '暂无连接的主机或项目' : '暂无工作区';
      await page.getByText(label, { exact: true }).waitFor({ state: 'visible' });
      const info = await page.evaluate((text) => {
        const span = [...document.querySelectorAll('span')].find((node) => node.textContent === text);
        const rect = span.getBoundingClientRect();
        return { left: rect.left, right: rect.right, parentAlign: getComputedStyle(span.parentElement).alignItems };
      }, label);
      const expected = autoReports.get(`${width}/${viewMode}/auto`).boundary;
      assert.ok(Math.abs(info.left - expected) <= 0.5, `${context}: empty state text left ${info.left} follows the content boundary ${expected}`);
      assert.notEqual(info.parentAlign, 'center', `${context}: empty state is no longer centred away from the session boundary`);
      if (width === 390) await shot(page, `r9-empty-${viewMode}-390.png`);
      assert.deepEqual(errors, [], `${context}: no page errors`);
      await page.close();
    }
  }
});

function r9ListScene() {
  const now = Date.now();
  const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  const project = makeProject('p-r9-list', '发布项目');
  const ws = makeWorkspace(project, 'w-r9-list', 'running', { title: '发布收尾', branch: 'main', lastPromptAt: iso(1) });
  const agents = [
    makeAgent(ws, 'r9-run-1', { title: '生成构建产物', status: 'running', lastActivityAt: iso(1) }),
    makeAgent(ws, 'r9-run-2', { title: '执行发布校验', status: 'running', lastActivityAt: iso(2) }),
    makeAgent(ws, 'r9-wait-1', { title: '整理发布说明', status: 'idle', backgroundWork: { count: 1 }, lastActivityAt: iso(3) }),
    makeAgent(ws, 'r9-idle-1', { title: '回顾会议纪要', status: 'idle', lastActivityAt: iso(4) }),
    makeAgent(ws, 'r9-idle-2', { title: '归档临时文件', status: 'closed', lastActivityAt: iso(5) }),
  ];
  return {
    ws,
    data: { hosts: [{ serverId: 'h1', label: '公司-pc', status: 'online' }], projects: [project], workspaces: [ws], agents },
  };
}

test('R47: R160追加二 用户场景——5个会话2运行1等待2空闲：展开只列3个非空闲，计数仍3/5并注明另有2个空闲未列出（390/桌面浅色与深色截图）', { timeout: 180000 }, async () => {
  for (const entry of [
    { width: 390, height: 844, theme: 'light', shotName: 'r9-list-390-light.png', runningColor: 'rgb(37, 99, 235)', waitingColor: 'rgb(14, 116, 144)', mutedColor: 'rgb(113, 113, 122)' },
    { width: 1280, height: 900, theme: 'dark', shotName: 'r9-list-desktop-dark.png', runningColor: 'rgb(96, 165, 250)', waitingColor: 'rgb(34, 211, 238)', mutedColor: 'rgb(156, 163, 175)' },
    { width: 1280, height: 900, theme: 'light', shotName: 'r9-list-desktop-light.png', runningColor: 'rgb(37, 99, 235)', waitingColor: 'rgb(14, 116, 144)', mutedColor: 'rgb(113, 113, 122)' },
    { width: 390, height: 844, theme: 'dark', shotName: 'r9-list-390-dark.png', runningColor: 'rgb(96, 165, 250)', waitingColor: 'rgb(34, 211, 238)', mutedColor: 'rgb(156, 163, 175)' },
  ]) {
    const context = `${entry.width}/${entry.theme}`;
    const scene = r9ListScene();
    const { page, errors } = await openPage({ width: entry.width, height: entry.height });
    await applyTheme(page, entry.theme);
    if (entry.width !== 1280) await setFrameWidth(page, entry.width);
    await seedAndMount(page, { prefs: defaultPrefs({ expandedWorkspaceSessions: [scene.ws.ref.key] }), data: scene.data });
    const count = await workspaceRowCount(page, '发布收尾');
    assert.equal(count?.text, '3/5', `${context}: numerator counts 2 running + 1 waiting = 3 active; denominator still all 5 visible including 2 unlisted idle`);
    assert.equal(count?.spans[0].color, entry.runningColor, `${context}: running outranks waiting for the numerator colour`);
    assert.equal(count?.spans[1].text, '/5');
    assert.equal(count?.spans[1].color, entry.mutedColor);
    assert.equal(count?.aria, '打开工作区 发布收尾，运行中，3 个活跃，共 5 个会话，另有 2 个空闲未列出', `${context}: accessible name keeps total and announces the two hidden idle sessions`);
    assert.deepEqual(await sessionTitlesInOrder(page), ['生成构建产物', '执行发布校验', '整理发布说明'],
      `${context}: only the two running rows and the waiting row are listed, ordered running → waiting; both idle rows are omitted`);
    assert.equal(await sessionRow(page, '回顾会议纪要').count(), 0, `${context}: plain idle session is not rendered even though the workspace is expanded`);
    assert.equal(await sessionRow(page, '归档临时文件').count(), 0, `${context}: closed-but-idle session is not rendered`);
    for (const title of ['生成构建产物', '执行发布校验']) {
      const visual = await readSessionVisual(page, title);
      assert.equal(visual.spinner, 1, `${context}: ${title} keeps its running spinner`);
      assert.ok(visual.aria.includes('，运行中，'));
    }
    const waiting = await readSessionVisual(page, '整理发布说明');
    assert.ok(waiting.icons.includes('Clock') && waiting.icons.length === 1, `${context}: waiting parent shows Clock`);
    assert.equal(waiting.clockColor, entry.waitingColor);
    assert.ok(waiting.aria.includes('，等待中，'));
    await shot(page, entry.shotName);
    assert.deepEqual(errors, [], `${context}: no page errors`);
    await page.close();
  }
});

test('R47: R160 r9-ui-fix/R160-v3 置顶/主机/状态层级——有会话即有箭头、展开块箭头列引导线贯穿并有块后间距、计数紧凑按内容右对齐、…紧贴计数且无计数行贴右边缘、图标仍同列（390/1280 × 浅/深）', { timeout: 240000 }, async () => {
  for (const entry of [
    { width: 390, height: 844, theme: 'light', shotName: 'r9-fix-hierarchy-390-light.png', label: '390-light' },
    { width: 390, height: 844, theme: 'dark', shotName: 'r9-fix-hierarchy-390-dark.png', label: '390-dark' },
    { width: 1280, height: 900, theme: 'light', shotName: 'r9-fix-hierarchy-1280-light.png', label: '1280-light' },
    { width: 1280, height: 900, theme: 'dark', shotName: 'r9-fix-hierarchy-1280-dark.png', label: '1280-dark' },
  ]) {
    const now = new Date().toISOString();
    const project = makeProject('p-hierarchy', '杂项');
    const open = makeWorkspace(project, 'w-hier-open', 'running', { title: '发布收尾', lastPromptAt: now });
    const allIdle = makeWorkspace(project, 'w-hier-idle', 'done', { title: '设备管理', lastPromptAt: now });
    const zero = makeWorkspace(project, 'w-hier-zero', 'done', { title: '空白归档准备区', lastPromptAt: now });
    const many = makeWorkspace(project, 'w-hier-many', 'running', { title: '跨部门长期维护与发布流程总览工作区', lastPromptAt: now });
    const agents = [
      makeAgent(open, 'hier-run-1', { title: '运行一', status: 'running', lastActivityAt: now }),
      makeAgent(open, 'hier-run-2', { title: '运行二', status: 'running', lastActivityAt: now }),
      makeAgent(open, 'hier-wait', { title: '等待项', status: 'idle', backgroundWork: { count: 1, runningCount: 1, heartbeatCount: 0 }, lastActivityAt: now }),
      makeAgent(allIdle, 'hier-idle-1', { title: '设备巡检空闲会话', status: 'idle', lastActivityAt: now }),
    ];
    for (let index = 0; index < 10; index += 1) agents.push(makeAgent(many, `hier-many-${index}`, { title: `批量任务${index}`, status: 'running', lastActivityAt: now }));
    for (let index = 0; index < 15; index += 1) agents.push(makeAgent(many, `hier-more-${index}`, { title: `历史任务${index}`, status: 'idle', lastActivityAt: now }));
    const { page, errors } = await openPage({ width: entry.width, height: entry.height });
    await applyTheme(page, entry.theme);
    if (entry.width !== 1280) await setFrameWidth(page, entry.width);
    await seedAndMount(page, { prefs: defaultPrefs({ viewMode: 'host', expandedWorkspaceSessions: [open.ref.key] }), data: { hosts: [{ serverId: 'h1', label: '公司-pc', status: 'online' }], projects: [project], workspaces: [open, allIdle, zero, many], agents } });
    await sessionRow(page, '等待项').waitFor({ state: 'visible' });
    const verify = async () => {
      const snap = await page.evaluate(() => {
        const buttons = [...document.querySelectorAll('[role="button"]')];
        const find = (prefix) => buttons.filter((node) => (node.getAttribute('aria-label') ?? '').startsWith(prefix));
        const rect = (node) => { const r = node.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, centerX: r.left + r.width / 2 }; };
        const wsButton = (title) => find(`打开工作区 ${title}，`)[0];
        const wsOuter = (title) => wsButton(title).parentElement;
        const menus = find('工作区操作 ').map((node) => ({ label: node.getAttribute('aria-label'), ...rect(node) }));
        const guide = document.querySelector('[data-testid="workspace-session-guide"]');
        const block = document.querySelector('[data-testid="workspace-session-block"]');
        const sessions = find('打开会话 ').map((node) => ({ label: node.getAttribute('aria-label'), outer: rect(node.parentElement), press: rect(node) }));
        const ws = (title) => ({ outer: rect(wsOuter(title)), icon: rect(wsButton(title).firstElementChild) });
        const counts = Object.fromEntries(['发布收尾', '设备管理', '空白归档准备区', '跨部门长期维护与发布流程总览工作区'].map((title) => {
          const badge = wsButton(title).parentElement.querySelector('[data-testid="workspace-session-count"]');
          return [title, badge ? { text: [...badge.querySelectorAll('span')].map((span) => span.textContent).join(''), rect: rect(badge) } : null];
        }));
        const nextWorkspaceTop = Math.min(...buttons.filter((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开工作区 ')).map((node) => node.parentElement.getBoundingClientRect().top).filter((top) => block && top > block.getBoundingClientRect().bottom - 0.5));
        return { nextWorkspaceTop, guide: guide ? rect(guide) : null, guideColor: guide ? getComputedStyle(guide).backgroundColor : null, block: block ? rect(block) : null, sessions, wsOpen: ws('发布收尾'), wsIdle: ws('设备管理'), wsZero: ws('空白归档准备区'), wsMany: ws('跨部门长期维护与发布流程总览工作区'), menus, counts };
      });
      const label = entry.label;
      assert.equal(await page.getByRole('button', { name: '折叠会话 发布收尾', exact: true }).count(), 1, `${label}: expanded active workspace keeps collapse arrow`);
      assert.equal(await page.getByRole('button', { name: '展开会话 设备管理', exact: true }).count(), 1, `${label}: workspace whose only session is idle still shows expand arrow`);
      assert.equal(await page.getByRole('button', { name: '展开会话 空白归档准备区', exact: true }).count(), 0, `${label}: zero-session workspace has no arrow`);
      assert.ok(snap.guide && snap.block, `${label}: expanded block has a guide and own wrapper`);
      assert.ok(snap.guide.width >= 0.5 && snap.guide.width <= 2, `${label}: guide is a thin vertical line (${snap.guide.width})`);
      const first = snap.sessions[0]; const last = snap.sessions.at(-1);
      assert.ok(first && last && snap.sessions.length >= 3, `${label}: active rows + all-idle hidden hint rendered`);
      assert.ok(Math.abs(snap.guide.top - snap.block.top) <= 0.75, `${label}: guide starts at expanded block top / first row`);
      assert.ok(Math.abs(snap.guide.bottom - snap.block.bottom) <= 0.75, `${label}: guide spans to the last row of the block`);
      for (const s of snap.sessions.filter((x) => x.label.startsWith('打开会话 '))) assert.ok(s.outer.top >= snap.guide.top - 0.75 && s.outer.bottom <= snap.guide.bottom + 0.75, `${label}: ${s.label} stays inside guide range`);
      const arrow = await page.getByRole('button', { name: '折叠会话 发布收尾', exact: true }).first().boundingBox();
      assert.ok(arrow && Math.abs((arrow.x + arrow.width / 2) - (snap.guide.left + snap.guide.width / 2)) <= 0.75, `${label}: guide centers in arrow column`);
      assert.notEqual(snap.guideColor, 'rgba(0, 0, 0, 0)', `${label}: guide uses visible border token`);
      assert.equal(snap.guideColor, entry.theme === 'dark' ? 'rgb(55, 65, 81)' : 'rgb(212, 212, 216)', `${label}: guide uses existing border token`);
      const gap = snap.nextWorkspaceTop - snap.block.bottom;
      assert.ok(gap >= 4 && gap <= 10, `${label}: clear small gap ${gap}px after expanded block before next workspace`);
      // R160 approved_v3_unified: the old fixed 34px count column is gone.
      // Counts shrink to content and right-align; … hugs each count instead of
      // sitting in one artificial vertical column, and no-count rows push … to
      // the right edge directly.
      const menuByTitle = Object.fromEntries(snap.menus.map((menu) => [menu.label.replace(/^工作区操作 /, ''), menu]));
      const outerByTitle = {
        发布收尾: snap.wsOpen.outer,
        设备管理: snap.wsIdle.outer,
        空白归档准备区: snap.wsZero.outer,
        '跨部门长期维护与发布流程总览工作区': snap.wsMany.outer,
      };
      assert.equal(snap.counts['设备管理'].text, '1');
      assert.equal(snap.counts['跨部门长期维护与发布流程总览工作区'].text, '10/25');
      assert.equal(snap.counts['空白归档准备区'], null);
      const countedMenuLefts = [];
      for (const title of ['发布收尾', '设备管理', '空白归档准备区', '跨部门长期维护与发布流程总览工作区']) {
        const info = snap.counts[title];
        const menu = menuByTitle[title];
        const outer = outerByTitle[title];
        assert.ok(menu, `${label}: ${title} … trigger measured`);
        assert.ok(menu.width > 0 && menu.width <= 28 && menu.height <= 28, `${label}: ${title} … stays compact ~22px (${menu.width}×${menu.height})`);
        if (!info) {
          assert.ok(Math.abs((outer.right - menu.right) - 8) <= 0.75, `${label}: ${title} no-count row puts … flush at the 8px right padding (${outer.right - menu.right})`);
          continue;
        }
        assert.ok(info.rect.width > 0 && info.rect.width < 44, `${label}: ${title} count column is sized by its own digits, not a fixed 34px slot (${info.rect.width})`);
        assert.ok(Math.abs((outer.right - info.rect.right) - 8) <= 0.75, `${label}: ${title} number is right-aligned to the row's 8px right padding (${outer.right - info.rect.right})`);
        const menuToCount = info.rect.left - menu.right;
        assert.ok(menuToCount >= 3.5 && menuToCount <= 6.5, `${label}: ${title} … hugs the right count column by ~4-6px (${menuToCount})`);
        countedMenuLefts.push(menu.left);
      }
      assert.ok(snap.counts['设备管理'].rect.width < 30, `${label}: single-digit count 1 is much narrower than the old fixed 34px column (${snap.counts['设备管理'].rect.width})`);
      assert.ok(Math.max(...countedMenuLefts) - Math.min(...countedMenuLefts) > 0.5, `${label}: … follows the varying content width of 3/3 vs 1 vs 10/25 instead of a fixed dead column: ${JSON.stringify(countedMenuLefts)}`);
      const topSession = snap.sessions.find((s) => s.label.startsWith('打开会话 运行一，'));
      assert.ok(topSession, `${label}: listed session measured`);
      // Session status glyph is the first child box inside its Pressable; workspace glyph likewise.
      const iconCenters = await page.evaluate(() => {
        const buttons = [...document.querySelectorAll('[role="button"]')];
        const ws = buttons.find((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开工作区 发布收尾，'));
        const row = buttons.find((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开会话 运行一，'));
        const c = (child) => { const r = child.getBoundingClientRect(); return r.left + r.width / 2; };
        return { ws: c(ws.firstElementChild), row: c(row.firstElementChild) };
      });
      assert.ok(Math.abs(iconCenters.ws - iconCenters.row) <= 1, `${label}: session icon stays aligned in workspace icon column`);
    };
    await verify();
    await shot(page, entry.shotName);

    // Expand the all-idle workspace: default still lists no done row, but exposes the R73 compact micro-fold toggle.
    await page.getByRole('button', { name: '展开会话 设备管理', exact: true }).click();
    const idleToggle = page.getByRole('button', { name: '展开 1 个空闲会话', exact: true });
    await idleToggle.waitFor({ state: 'visible' });
    assert.equal(await idleToggle.count(), 1, `${entry.label}: all-idle expansion shows one clickable compact idle micro-fold row`);
    assert.equal(await page.getByText('1 个空闲', { exact: true }).count(), 1, `${entry.label}: R73 visible copy is compact "1 个空闲"`);
    assert.equal(await page.getByTestId('workspace-hidden-idle-notice').count(), 0, `${entry.label}: old static hidden-idle notice is gone`);
    assert.equal(await page.getByText('另有 1 个空闲未列出', { exact: true }).count(), 0, `${entry.label}: no inert explanatory sentence remains in the DOM`);
    assert.equal(await page.getByRole('button', { name: '折叠会话 设备管理', exact: true }).count(), 1);
    assert.equal(await sessionRow(page, '设备巡检空闲会话').count(), 0, `${entry.label}: expanding all-idle still lists no done rows`);
    if (entry.label === '390-light') await shot(page, 'r9-fix-idle-button-390-light.png');
    // The same WorkspaceRow renders in the status list and pinned copies.
    await page.getByRole('button', { name: '按状态', exact: true }).click();
    await page.getByRole('button', { name: '折叠会话 发布收尾', exact: true }).waitFor({ state: 'visible' });
    assert.equal(await page.getByRole('button', { name: '折叠会话 设备管理', exact: true }).count(), 1, `${entry.label}: status view keeps the all-idle arrow and its expanded hint state`);
    assert.equal(await page.getByRole('button', { name: '展开会话 空白归档准备区', exact: true }).count(), 0, `${entry.label}: status view zero-session row has no arrow`);
    assert.equal(await page.locator('[data-testid="workspace-session-guide"]').count(), 2, `${entry.label}: status view expanded active + expanded all-idle blocks each keep their own guide`);
    assert.deepEqual(errors, [], `${entry.label}: no page errors`);
    await page.close();
  }
});

test('R47: R160追加二 r9-ui-fix 运行→完成未读→查看为空闲即移出；全空闲仍有箭头并展开显示可点击查看全部按钮、偏好保留；重新活跃按偏好展开；搜索例外；键盘焦点行消失时回收至工作区', { timeout: 180000 }, async () => {
  const now = Date.now();
  const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  const project = makeProject('p-r9-dyn', '动态项目');
  const ws = makeWorkspace(project, 'w-r9-dyn', 'running', { title: '动态工作区', branch: 'main', lastPromptAt: iso(1) });
  const makeAgents = (patch = {}) => [
    makeAgent(ws, 'dyn-run', { title: '运行中会话', status: patch.runStatus ?? 'running', requiresAttention: Boolean(patch.runUnread), attentionReason: patch.runUnread ? 'finished' : null, lastActivityAt: iso(1) }),
    makeAgent(ws, 'dyn-unread', { title: '待查看会话', status: 'idle', requiresAttention: patch.unread === false ? false : true, attentionReason: patch.unread === false ? null : 'finished', lastActivityAt: iso(2) }),
    makeAgent(ws, 'dyn-idle', { title: '普通空闲会话', status: 'idle', lastActivityAt: iso(3) }),
  ];
  const data = { hosts: [{ serverId: 'h1', label: '主机一', status: 'online' }], projects: [project], workspaces: [ws], agents: makeAgents() };
  const { page, errors } = await openPage({ width: 1280, height: 900 });
  await seedAndMount(page, { prefs: defaultPrefs({ expandedWorkspaceSessions: [ws.ref.key] }), data });
  const workspaceTitleLeft = () => page.evaluate(() => {
    const button = [...document.querySelectorAll('[role="button"]')].find((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开工作区 动态工作区，'));
    return [...button.querySelectorAll('span')].find((node) => node.textContent === '动态工作区').getBoundingClientRect().left;
  });
  const hasListSibling = () => page.evaluate(() => {
    const button = [...document.querySelectorAll('[role="button"]')].find((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开工作区 动态工作区，'));
    return button.parentElement.nextElementSibling !== null;
  });
  assert.deepEqual(await sessionTitlesInOrder(page), ['运行中会话', '待查看会话'], 'initially the running row and the completed-unread row are listed; plain idle and the plain-idle hidden row are omitted');
  assert.equal((await workspaceRowCount(page, '动态工作区'))?.text, '2/3', 'counts: running + green needs_review are both active of three visible');
  assert.equal((await workspaceRowCount(page, '动态工作区'))?.aria, '打开工作区 动态工作区，运行中，2 个活跃，共 3 个会话，另有 1 个空闲未列出');
  const titleLeftExpanded = await workspaceTitleLeft();
  assert.equal(await hasListSibling(), true);

  // running → finished-unread: stays listed as 有新结果, loses running spinner/active numerator.
  await page.evaluate((agents) => window.fixture.seed({ agents }), makeAgents({ runStatus: 'idle', runUnread: true }));
  await page.waitForFunction(() => [...document.querySelectorAll('[role="button"]')]
    .some((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开会话 运行中会话，待查看，')));
  const finishedUnread = await readSessionVisual(page, '运行中会话');
  assert.equal(finishedUnread.spinner, 0);
  assert.equal(finishedUnread.dots, 1, 'viewed-not-yet running row becomes the quiet completed-unread dot and remains listed');
  assert.ok(finishedUnread.aria.includes('，待查看，'));
  assert.equal((await workspaceRowCount(page, '动态工作区'))?.text, '2/3', 'both finished-unread main rows remain active needs_review, now green-led');
  assert.equal((await workspaceRowCount(page, '动态工作区'))?.aria, '打开工作区 动态工作区，待查看，2 个活跃，共 3 个会话，另有 1 个空闲未列出');

  // Keyboard focus on a row that will disappear when its completed-unread result is viewed.
  const focusedRow = sessionRow(page, '运行中会话');
  await focusedRow.focus();
  assert.equal(await page.evaluate(() => (document.activeElement?.getAttribute('aria-label') ?? '').startsWith('打开会话 运行中会话，')), true, 'row really holds keyboard focus');
  await page.evaluate((agents) => window.fixture.seed({ agents }), makeAgents({ runStatus: 'idle', runUnread: false }));
  await sessionRow(page, '运行中会话').waitFor({ state: 'detached' });
  assert.deepEqual(await sessionTitlesInOrder(page), ['待查看会话'], 'the viewed row left immediately; the completed-unread row remains listed');
  const focusedAfterFirstRemoval = await page.evaluate(() => ({
    label: document.activeElement?.getAttribute('aria-label') ?? '',
    tag: document.activeElement?.tagName ?? '',
    isBody: document.activeElement === document.body || document.activeElement === document.documentElement || document.activeElement === null,
  }));
  assert.ok(!focusedAfterFirstRemoval.isBody, 'focus never drops to body/documentElement/null when the focused row disappears');
  assert.ok(focusedAfterFirstRemoval.label.startsWith('打开工作区 动态工作区，'), `focus is recovered to the owning workspace button: ${JSON.stringify(focusedAfterFirstRemoval)}`);
  assert.equal((await workspaceRowCount(page, '动态工作区'))?.aria, '打开工作区 动态工作区，待查看，1 个活跃，共 3 个会话，另有 2 个空闲未列出');

  // View the last completed-unread row: no listable sessions remain.
  await sessionRow(page, '待查看会话').focus();
  await page.evaluate((agents) => window.fixture.seed({ agents }), makeAgents({ runStatus: 'idle', runUnread: false, unread: false }));
  await sessionRow(page, '待查看会话').waitFor({ state: 'detached' });
  assert.equal(await sessionOpenCount(page), 0, 'all three sessions are now effective idle: nothing is listed');
  assert.equal(await page.getByRole('button', { name: '折叠会话 动态工作区', exact: true }).count(), 1, 'all-idle workspace with total 3 still keeps its arrow and remains expanded');
  assert.equal(await page.getByRole('button', { name: '展开会话 动态工作区', exact: true }).count(), 0);
  assert.equal(await hasListSibling(), true, 'expanded block renders only the idle toggle, never session rows by default');
  assert.equal(await sessionOpenCount(page), 0);
  const allIdleToggle = page.getByRole('button', { name: '展开 3 个空闲会话', exact: true });
  assert.equal(await allIdleToggle.count(), 1, 'all-idle expansion exposes one clickable R73 micro-fold row with its full count');
  assert.equal(await page.getByText('3 个空闲', { exact: true }).count(), 1, 'R73 visible copy is compact "3 个空闲"');
  assert.equal(await allIdleToggle.isDisabled(), false, 'the text button is interactive');
  assert.equal(await page.getByText('另有 3 个空闲未列出', { exact: true }).count(), 0, 'the old inert static wording is gone');
  assert.equal((await workspaceRowCount(page, '动态工作区'))?.text, '3', 'all-idle workspace still shows grey total 3');
  assert.equal((await workspaceRowCount(page, '动态工作区'))?.aria, '打开工作区 动态工作区，已完成，0 个活跃，共 3 个会话，另有 3 个空闲未列出');
  assert.ok(Math.abs((await workspaceTitleLeft()) - titleLeftExpanded) <= 0.5, 'the workspace title does not jump horizontally when the arrow disappears');
  assert.deepEqual(await page.evaluate(() => window.fixture.settings.values.expandedWorkspaceSessions), [ws.ref.key], 'the saved expansion preference is not cleared while the list is empty');
  const focusedAfterLastRemoval = await page.evaluate(() => ({
    label: document.activeElement?.getAttribute('aria-label') ?? '',
    isBody: document.activeElement === document.body || document.activeElement === document.documentElement || document.activeElement === null,
  }));
  assert.ok(!focusedAfterLastRemoval.isBody, 'focus stays on the page even when the last row disappears');
  assert.ok(focusedAfterLastRemoval.label.startsWith('打开工作区 动态工作区，'), `focus returns to the owning workspace button: ${JSON.stringify(focusedAfterLastRemoval)}`);
  await shot(page, 'r9-all-idle-expanded-button.png');

  // Search exception: an idle row is shown when its own title matches, then disappears again on clear.
  const search = page.getByRole('textbox', { name: '搜索主机与工作区' });
  await search.fill('普通空闲');
  await sessionRow(page, '普通空闲会话').waitFor({ state: 'visible' });
  const searchedIdle = await readSessionVisual(page, '普通空闲会话');
  assert.ok(searchedIdle.icons.includes('Circle'), 'a title-matched idle session is still rendered with its neutral idle circle');
  assert.ok(searchedIdle.aria.includes('，已完成，'), 'and still reads as terminal done');
  assert.equal((await workspaceRowCount(page, '动态工作区'))?.text, '1', 'title-only hit counts only the one matched visible row; it is listed so no hidden-idle suffix');
  assert.equal((await workspaceRowCount(page, '动态工作区'))?.aria, '打开工作区 动态工作区，已完成，0 个活跃，共 1 个会话');
  await shot(page, 'r9-search-idle-exception.png');
  await page.getByRole('button', { name: '清空搜索', exact: true }).click();
  await sessionRow(page, '普通空闲会话').waitFor({ state: 'detached' });
  assert.equal(await sessionOpenCount(page), 0);
  assert.equal(await hasListSibling(), true, 'clearing search returns to saved-expanded all-idle button block');
  assert.equal(await allIdleToggle.count(), 1, 'clearing search restores default view-all button without auto-listing done rows');
  assert.equal(await page.getByText('另有 3 个空闲未列出', { exact: true }).count(), 0);

  // Reactivate one session later: the untouched saved expansion opens the list again without a click.
  await page.evaluate((agents) => window.fixture.seed({ agents }), makeAgents({ runStatus: 'running' }));
  await sessionRow(page, '运行中会话').waitFor({ state: 'visible' });
  assert.equal(await page.getByRole('button', { name: '折叠会话 动态工作区', exact: true }).count(), 1, 'reactivated workspace restores the saved expanded state');
  assert.deepEqual(await sessionTitlesInOrder(page), ['运行中会话', '待查看会话'], 'listed rows return according to the unique status result');
  assert.ok(Math.abs((await workspaceTitleLeft()) - titleLeftExpanded) <= 0.5, 'title stays at the same x before, without and after the arrow');
  assert.equal((await workspaceRowCount(page, '动态工作区'))?.text, '2/3');
  assert.equal((await workspaceRowCount(page, '动态工作区'))?.aria, '打开工作区 动态工作区，运行中，2 个活跃，共 3 个会话，另有 1 个空闲未列出');
  assert.deepEqual(await page.evaluate(() => window.fixture.settings.values.expandedWorkspaceSessions), [ws.ref.key]);
  await shot(page, 'r9-reactivated-restores-expanded.png');
  assert.deepEqual(errors, []);
  await page.close();
});

test('R67 session rename: “…” adds 重命名 after 复制会话 ID with matching Pencil/spacing, compact dialog prefill/edit/blank/same/Enter/Esc/duplicate-submit protection/error retention/host-pushed success, local second session + cross-host independent records, 1280/390 light/dark no overflow (keyboard viewport simulated on390)', { timeout: 240000 }, async () => {
  const ID = '123e4567-e89b-42d3-a456-426614174000';
  const CHILD = '123e4567-e89b-42d3-a456-426614174001';
  const REMOTE = '123e4567-e89b-42d3-a456-426614174002';
  for (const entry of [
    { width: 1280, height: 900, theme: 'light', shot: 'r67-rename-menu-1280-light.png', dialogShot: 'r67-rename-dialog-1280-light.png' },
    { width: 1280, height: 900, theme: 'dark', shot: 'r67-rename-menu-1280-dark.png', dialogShot: 'r67-rename-dialog-1280-dark.png' },
    { width: 390, height: 844, theme: 'light', shot: 'r67-rename-menu-390-light.png', dialogShot: 'r67-rename-dialog-390-light.png' },
    { width: 390, height: 844, theme: 'dark', shot: 'r67-rename-menu-390-dark.png', dialogShot: 'r67-rename-dialog-390-dark.png' },
  ]) {
    const label = `${entry.width}/${entry.theme}`;
    const now = new Date().toISOString();
    const project = makeProject('p-r67', '重命名项目');
    const localWs = makeWorkspace(project, 'w-r67-local', 'running', { title: '本机工作区', pinnedAt: now, lastPromptAt: now });
    const remoteProject = makeProject('p-r67-remote', '远端项目', 'h2');
    const remoteWs = makeWorkspace(remoteProject, 'w-r67-remote', 'done', { title: '远端工作区', lastPromptAt: now });
    const root = makeAgent(localWs, ID, { title: '本机原始标题', status: 'running', lastActivityAt: now });
    // R72: child rows are never listed, so the second local target is a
    // top-level session in the same pinned workspace (distinct UUID from root).
    const secondLocal = makeAgent(localWs, CHILD, { title: '本机第二会话原标题', status: 'idle', requiresAttention: true, attentionReason: 'finished', lastActivityAt: now });
    const remoteSameId = makeAgent(remoteWs, REMOTE, { title: '跨主机同名会话', status: 'idle', requiresAttention: true, attentionReason: 'finished', lastActivityAt: now });
    const { page, errors } = await openPage({ width: entry.width, height: entry.height });
    await applyTheme(page, entry.theme);
    if (entry.width !== 1280) await setFrameWidth(page, entry.width);
    await seedAndMount(page, { prefs: defaultPrefs({ viewMode: 'host', expandedWorkspaceSessions: [localWs.ref.key, remoteWs.ref.key] }), data: { hosts: [{ serverId: 'h1', label: '公司-pc', status: 'online' }, { serverId: 'h2', label: '家-pc', status: 'online' }], projects: [project, remoteProject], workspaces: [localWs, remoteWs], agents: [root, secondLocal, remoteSameId] } });
    await sessionRow(page, '本机第二会话原标题').waitFor({ state: 'visible' });
    // Workspace rename visual reference (Pencil + item spacing/glyph).
    await page.getByRole('button', { name: '工作区操作 本机工作区', exact: true }).first().click();
    const wsRenameStyle = await page.getByRole('menuitem', { name: '重命名', exact: true }).evaluate((node) => { const s = getComputedStyle(node); return { gap: s.gap, minHeight: s.minHeight, paddingLeft: s.paddingLeft, paddingTop: s.paddingTop, icon: node.firstElementChild?.outerHTML ?? '' }; });
    await page.getByRole('button', { name: '关闭菜单', exact: true }).click();
    const trigger = page.getByRole('button', { name: '会话操作 本机第二会话原标题', exact: true }).first();
    const triggerBefore = await trigger.boundingBox();
    await trigger.click();
    await page.getByRole('menuitem', { name: '打开', exact: true }).waitFor({ state: 'visible' });
    const items = await page.getByRole('menuitem').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('aria-label')));
    assert.deepEqual(items, ['打开', '复制会话 ID', '重命名', '归档会话']);
    const renameStyle = await page.getByRole('menuitem', { name: '重命名', exact: true }).evaluate((node) => { const s = getComputedStyle(node); return { gap: s.gap, minHeight: s.minHeight, paddingLeft: s.paddingLeft, paddingTop: s.paddingTop, icon: node.firstElementChild?.outerHTML ?? '' }; });
    assert.deepEqual(renameStyle, wsRenameStyle, `${label}: session rename shares workspace Pencil icon, item size and spacing`);
    const itemRects = await page.getByRole('menuitem').evaluateAll((nodes) => nodes.map((n) => { const r = n.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; }));
    for (const r of itemRects) assert.ok(r.left >= -0.5 && r.right <= entry.width + 0.5 && r.top >= -0.5 && r.bottom <= entry.height + 0.5, `${label}: menu item stays inside viewport`);
    assert.deepEqual(await trigger.boundingBox(), triggerBefore, `${label}: opening … never moves trigger`);
    await shot(page, entry.shot);
    await page.getByRole('menuitem', { name: '重命名', exact: true }).click();
    const input = page.getByRole('textbox', { name: '重命名会话', exact: true });
    await input.waitFor({ state: 'visible' });
    assert.equal(await input.inputValue(), '本机第二会话原标题', `${label}: prefilled current title`);
    const save = () => page.getByRole('button', { name: /^(?:保存|保存中…)$/, exact: true });
    // R140 R6: clearing the whole title through real keyboard editing (select-all + Backspace)
    // must show the same inline validation error as a whitespace-only draft, not just disable Save.
    await input.press('Control+a');
    await input.press('Backspace');
    assert.equal(await input.inputValue(), '', `${label}: select-all + Backspace clears the rename input`);
    assert.equal(await save().isDisabled(), true, `${label}: empty title cannot submit`);
    await page.getByText('会话标题不能为空。', { exact: true }).waitFor({ state: 'visible' });
    assert.equal(await page.getByText('会话标题不能为空。', { exact: true }).isVisible(), true, `${label}: cleared title shows the empty-title validation error`);
    await input.press('Enter');
    assert.equal((await page.evaluate(() => window.fixture.renameCalls.length)), 0, `${label}: cleared title Enter sends nothing`);
    // Blank/whitespace: disabled, Enter sends nothing.
    await input.fill('   ');
    assert.equal(await save().isDisabled(), true, `${label}: blank title cannot submit`);
    await page.getByText('会话标题不能为空。', { exact: true }).waitFor({ state: 'visible' });
    assert.ok(await page.getByText('会话标题不能为空。', { exact: true }).isVisible());
    await input.press('Enter');
    assert.equal((await page.evaluate(() => window.fixture.renameCalls.length)), 0);
    // Unchanged + Save closes directly without request.
    await input.fill('本机第二会话原标题');
    await save().click();
    await page.getByRole('menuitem', { name: '打开', exact: true }).waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => window.fixture.renameCalls.length), 0, `${label}: unchanged title closes without request`);
    // Failure retains draft and shows short sanitized server message.
    await trigger.click();
    await page.getByRole('menuitem', { name: '重命名', exact: true }).click();
    await input.waitFor({ state: 'visible' });
    const quoteBoundaryMessage = 'Windows 端官方命令行暂不支持英文双引号，请改用中文引号或去掉后重试。';
    await page.evaluate((message) => { window.fixture.renameImpl = async () => ({ ok: false, code: 'windows_cmd_quote', message }); }, quoteBoundaryMessage);
    await input.fill('  保留的"二"会话新名  ');
    await save().click();
    const errorNode = page.getByTestId('rename-error');
    await errorNode.waitFor({ state: 'visible' });
    const shownBoundary = (await errorNode.textContent()).trim();
    assert.ok(shownBoundary === quoteBoundaryMessage || shownBoundary === `操作失败：${quoteBoundaryMessage}`, `${label}: readable sanitized Windows quote boundary shown inline through shared funnel (${shownBoundary})`);
    assert.equal(await input.inputValue(), '  保留的"二"会话新名  ', `${label}: explicit .cmd quote rejection keeps exact draft incl. quotes for editing`);
    assert.deepEqual(await page.evaluate(() => window.fixture.renameCalls.at(-1)), { agentId: CHILD, title: '保留的"二"会话新名' }, `${label}: failed call sent trimmed draft once to the local second session id`);
    // Escape closes without request.
    await input.press('Escape');
    await page.getByRole('menuitem', { name: '打开', exact: true }).waitFor({ state: 'detached' });
    // Pending submit: button shows 保存中… disabled; repeated Enter cannot double-send. Host push is the only title authority.
    await trigger.click();
    await page.getByRole('menuitem', { name: '重命名', exact: true }).click();
    await input.waitFor({ state: 'visible' });
    await input.fill('  本机第二会话新标题  ');
    if (entry.width === 390) {
      // Browser-simulated software keyboard reduces visual viewport height while input is focused.
      await page.setViewportSize({ width: 390, height: 520 }); await page.waitForTimeout(150);
      const vis = await save().evaluate((node) => { const r = node.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, vh: innerHeight, vw: innerWidth }; });
      assert.ok(vis.top >= 0 && vis.bottom <= vis.vh + 0.5 && vis.left >= 0 && vis.right <= vis.vw + 0.5, `${label}: keyboard-shrunk viewport keeps Save visible (${JSON.stringify(vis)})`);
      const inputBox = await input.boundingBox(); assert.ok(inputBox && inputBox.y >= 0 && inputBox.y + inputBox.height <= 520, `${label}: input remains visible above keyboard`);
      await shot(page, 'r67-rename-dialog-390-keyboard-sim.png');
      await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(100);
    }
    await page.evaluate(() => { window.fixture.renameImpl = (input) => new Promise((resolve) => { window.__r67Pending = { input, resolve }; }); });
    await save().click();
    await save().waitFor({ state: 'visible' });
    await page.getByRole('button', { name: '保存中…', exact: true }).waitFor({ state: 'visible' });
    assert.equal(await save().isDisabled(), true, `${label}: pending submit disables save`);
    assert.equal(await input.isDisabled(), true, `${label}: pending submit disables editing`);
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('input[aria-label="重命名会话"]').count(), 1, `${label}: dialog stays open while pending`);
    await shot(page, entry.dialogShot);
    assert.deepEqual(errors, [], `${label}: no page errors during dialog`);
    // Only now host pushes its real updated record for the local second session.
    await page.evaluate(() => { const p = window.__r67Pending; const next = window.fixture.agents.map((a) => a.hostId === 'h1' && a.id === p.input.agentId ? { ...a, title: p.input.title } : a); window.fixture.seed({ agents: next }); p.resolve({ ok: true, code: 'renamed', message: '会话名称已更新。' }); });
    await page.getByRole('menuitem', { name: '打开', exact: true }).waitFor({ state: 'detached' });
    await sessionRow(page, '本机第二会话新标题').waitFor({ state: 'visible' });
    assert.equal(await sessionRow(page, '本机第二会话新标题').getAttribute('aria-label').then((x) => x.includes('待查看')), true, `${label}: host-pushed title replaces row text and keeps unified needs_review status`);
    assert.equal(await page.getByRole('button', { name: '会话操作 本机第二会话新标题', exact: true }).count(), 2, `${label}: pinned + project copies share one host-pushed title`);
    assert.ok((await page.getByText('本机第二会话新标题', { exact: true }).count()) >= 2, `${label}: pinned and ordinary rows both refreshed by host push`);
    // Cross-host identical ID: explicit menu on h2 row sends that id/title; only h2 record changes, h1 root untouched.
    await page.evaluate(() => { window.fixture.registerRenameExecutor('h2'); });
    if (await page.getByRole('button', { name: '会话操作 跨主机同名会话', exact: true }).count() === 0) {
      const seen = await page.getByRole('button', { name: /^会话操作 / }).evaluateAll((nodes) => nodes.map((n) => n.getAttribute('aria-label')));
      throw new Error(`${label}: remote session missing; visible menus=${JSON.stringify(seen)} agents=${await page.evaluate(() => window.fixture.agents.length)}`);
    }
    await page.getByRole('button', { name: '会话操作 跨主机同名会话', exact: true }).click();
    await page.getByRole('menuitem', { name: '重命名', exact: true }).click();
    await input.waitFor({ state: 'visible' });
    assert.equal(await input.inputValue(), '跨主机同名会话');
    await input.fill('远端手动标题');
    await page.evaluate(() => { window.fixture.renameImpl = async (input) => { const next = window.fixture.agents.map((a) => a.hostId === 'h2' && a.id === input.agentId ? { ...a, title: input.title } : a); window.fixture.seed({ agents: next }); return { ok: true, code: 'renamed', message: '会话名称已更新。' }; }; });
    await save().click();
    await sessionRow(page, '远端手动标题').waitFor({ state: 'visible' });
    assert.equal(await sessionRow(page, '本机原始标题').count(), 1, `${label}: renaming h2 same-ID row never changes h1 row`);
    assert.deepEqual(await page.evaluate(() => window.fixture.renameCalls.at(-1)), { agentId: REMOTE, title: '远端手动标题' }, `${label}: h2 menu routed its own agent id/title to its own host executor`);
    assert.deepEqual(errors, [], `${label}: no page errors`);
    await page.close();
  }
});

test('R-ShowAllIdle: 展开工作区用可点击“查看全部 (N 个空闲)”取代静态提示；默认仅非空闲，点击列出官方done行（灰空闲图标/可打开/菜单含重命名），再点收起；引导线与块后间距贯穿按钮及空闲行，图标与…同列；折叠重置；全空闲同样适用；1280/390×浅深', { timeout: 300000 }, async () => {
  for (const entry of [
    { width: 1280, height: 900, theme: 'light', tag: '1280-light' },
    { width: 1280, height: 900, theme: 'dark', tag: '1280-dark' },
    { width: 390, height: 844, theme: 'light', tag: '390-light' },
    { width: 390, height: 844, theme: 'dark', tag: '390-dark' },
  ]) {
    const tag = entry.tag;
    const now = Date.now();
    const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
    const project = makeProject('p-show', '设备项目');
    const mixed = makeWorkspace(project, 'w-show-mixed', 'running', { title: '混合工作区', lastPromptAt: iso(0) });
    const allIdle = makeWorkspace(project, 'w-show-idle', 'done', { title: '设备管理', lastPromptAt: iso(40) });
    const zero = makeWorkspace(project, 'w-show-zero', 'done', { title: '空白工作区', lastPromptAt: iso(50) });
    const agents = [
      makeAgent(mixed, 'run-show', { title: '运行中的会话', status: 'running', lastActivityAt: iso(0) }),
      makeAgent(mixed, 'unread-show', { title: '有新结果的会话', status: 'idle', requiresAttention: true, attentionReason: 'finished', lastActivityAt: iso(1) }),
      makeAgent(mixed, 'idle-a', { title: '空闲一', status: 'idle', lastActivityAt: iso(10) }),
      makeAgent(mixed, 'idle-b', { title: '空闲二', status: 'closed', lastActivityAt: iso(20) }),
      makeAgent(mixed, 'idle-c', { title: '空闲三', status: 'idle', lastActivityAt: iso(30) }),
      makeAgent(allIdle, 'device-idle-a', { title: '巡检空闲一', status: 'idle', lastActivityAt: iso(41) }),
      makeAgent(allIdle, 'device-idle-b', { title: '巡检空闲二', status: 'closed', lastActivityAt: iso(42) }),
    ];
    const { page, errors } = await openPage({ width: entry.width, height: entry.height }, { hasTouch: entry.width === 390 });
    await applyTheme(page, entry.theme);
    if (entry.width !== 1280) await setFrameWidth(page, entry.width);
    await seedAndMount(page, { prefs: defaultPrefs({ viewMode: 'host', expandedWorkspaceSessions: [mixed.ref.key] }), data: { hosts: [{ serverId: 'h1', label: '公司-pc', status: 'online' }], projects: [project], workspaces: [mixed, allIdle, zero], agents } });
    await sessionRow(page, '有新结果的会话').waitFor({ state: 'visible' });
    const mixedShowAll = page.getByRole('button', { name: '展开 3 个空闲会话', exact: true });
    const idleShowAll = page.getByRole('button', { name: '展开 2 个空闲会话', exact: true });
    const guideAt = async (workspaceTitle) => page.evaluate((title) => {
      const buttons = [...document.querySelectorAll('[role="button"]')];
      const r = (n) => { const b = n.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height, centerX: b.left + b.width / 2 }; };
      const ws = buttons.find((node) => (node.getAttribute('aria-label') ?? '').startsWith(`打开工作区 ${title}，`));
      const outer = ws.parentElement;
      const block = outer.nextElementSibling;
      if (!block || block.getAttribute('data-testid') !== 'workspace-session-block') return null;
      const guide = block.querySelector('[data-testid="workspace-session-guide"]');
      const rows = [...block.querySelectorAll('[role="button"]')].filter((n) => (n.getAttribute('aria-label') ?? '').startsWith('打开会话 '));
      const menus = [...block.querySelectorAll('[role="button"]')].filter((n) => (n.getAttribute('aria-label') ?? '').startsWith('会话操作 '));
      const toggle = block.querySelector('[data-testid="workspace-show-idle-toggle"]');
      const nextTop = Math.min(...buttons.filter((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开工作区 ')).map((node) => node.parentElement.getBoundingClientRect().top).filter((top) => top > block.getBoundingClientRect().bottom - 0.5));
      return { block: r(block), guide: guide ? r(guide) : null, guideColor: guide ? getComputedStyle(guide).backgroundColor : null, wsIcon: r(ws.firstElementChild), rows: rows.map((n) => ({ title: n.getAttribute('aria-label'), outer: r(n.parentElement), icon: r(n.firstElementChild) })), menus: menus.map((n) => ({ label: n.getAttribute('aria-label'), rect: r(n) })), toggle: toggle ? r(toggle) : null, gap: nextTop - block.getBoundingClientRect().bottom };
    }, workspaceTitle);
    assert.deepEqual(await sessionTitlesInOrder(page), ['运行中的会话', '有新结果的会话'], `${tag}: expanded default lists only official non-done rows`);
    assert.equal(await sessionOpenCount(page), 2);
    assert.equal(await page.getByTestId('workspace-hidden-idle-notice').count(), 0, `${tag}: old non-interactive static notice is gone`);
    assert.equal(await page.getByText(/^另有 \d+ 个空闲未列出$/).count(), 0, `${tag}: no static hidden-idle sentence anywhere`);
    await mixedShowAll.waitFor({ state: 'visible' });
    const buttonVisual = await mixedShowAll.evaluate((node) => {
      const s = getComputedStyle(node);
      const textNode = [...node.querySelectorAll('span')].find((span) => !span.hasAttribute('data-icon') && span.textContent === '3 个空闲');
      const t = getComputedStyle(textNode);
      const r = node.getBoundingClientRect();
      const icon = node.querySelector('[data-icon]');
      return { text: textNode.textContent, fontSize: t.fontSize, fontWeight: t.fontWeight, background: s.backgroundColor, color: t.color, height: r.height, left: r.left, right: r.right, icon: icon ? icon.getAttribute('data-icon') : null, iconColor: icon ? getComputedStyle(icon).color : null };
    });
    assert.equal(buttonVisual.text, '3 个空闲', `${tag}: R73 visible copy is the compact count only`);
    assert.equal(buttonVisual.icon, 'ChevronRight', `${tag}: R73 collapsed micro-fold row leads with the small right chevron`);
    assert.ok(parseFloat(buttonVisual.fontSize) >= 10 && parseFloat(buttonVisual.fontSize) <= 14, `${tag}: compact idle copy uses restrained small type (${buttonVisual.fontSize})`);
    assert.equal(buttonVisual.fontWeight, '400', `${tag}: R73 quiet idle row uses regular weight instead of the old bold accent style`);
    assert.equal(buttonVisual.color, entry.theme === 'dark' ? 'rgb(156, 163, 175)' : 'rgb(113, 113, 122)', `${tag}: R73 idle copy uses neutral foregroundMuted, not accent green`);
    assert.equal(buttonVisual.iconColor, buttonVisual.color, `${tag}: R73 chevron uses the same muted grey as its copy`);
    assert.equal(buttonVisual.background, 'rgba(0, 0, 0, 0)', `${tag}: resting idle row is transparent, not a heavy colored block`);
    assert.notEqual(buttonVisual.color, 'rgba(0, 0, 0, 0)');
    if (entry.width === 390) assert.ok(buttonVisual.height >= 44, `${tag}: mobile micro-fold row keeps 44px touch target (${buttonVisual.height})`);
    else assert.ok(buttonVisual.height >= 24, `${tag}: desktop micro-fold row keeps its tightened comfortable hit area (${buttonVisual.height})`);
    let geo = await guideAt('混合工作区');
    assert.ok(geo?.guide && geo?.toggle, `${tag}: default expanded mixed workspace has guide and clickable toggle`);
    assert.equal(geo.rows.length, 2);
    assert.ok(geo.toggle.top >= geo.guide.top && geo.toggle.bottom <= geo.guide.bottom + 0.75, `${tag}: guide covers the toggle in default state`);
    assert.ok(Math.abs(geo.guide.bottom - geo.block.bottom) <= 0.75, `${tag}: guide reaches block bottom incl toggle`);
    assert.ok(geo.gap >= 4 && geo.gap <= 10, `${tag}: expanded block bottom gap remains clear (${geo.gap})`);
    assert.equal(geo.guideColor, entry.theme === 'dark' ? 'rgb(55, 65, 81)' : 'rgb(212, 212, 216)');
    await shot(page, `show-all-idle-${tag}-mixed-default.png`);

    // Click reveals all official done rows exactly once using normal interactive SessionRow.
    await mixedShowAll.click();
    await sessionRow(page, '空闲三').waitFor({ state: 'visible' });
    assert.deepEqual(await sessionTitlesInOrder(page), ['运行中的会话', '有新结果的会话', '空闲一', '空闲二', '空闲三'], `${tag}: all five rows render in natural official-bucket/time order, no duplicates`);
    assert.equal(await sessionOpenCount(page), 5);
    const collapseIdle = page.getByRole('button', { name: '收起 3 个空闲会话', exact: true });
    assert.equal(await collapseIdle.count(), 1, `${tag}: expanded accessible name reports collapse + count`);
    assert.equal(await page.getByText('收起空闲', { exact: true }).count(), 1, `${tag}: expanded visible copy changes to 收起空闲`);
    assert.equal(await page.getByText(/^另有 \d+ 个空闲未列出$/).count(), 0);
    for (const title of ['空闲一', '空闲二', '空闲三']) {
      const visual = await readSessionVisual(page, title);
      assert.ok(visual.icons.includes('Circle'), `${tag}: ${title} uses normal neutral idle Circle icon (${visual.icons})`);
        assert.ok(visual.aria.includes('，已完成，'), `${tag}: ${title} accessible status uses unified terminal done`);
    }
    geo = await guideAt('混合工作区');
    assert.ok(geo?.guide && geo?.toggle, `${tag}: expanded idle state keeps guide/toggle`);
    assert.equal(geo.rows.length, 5, `${tag}: guide block contains all five rows incl three newly listed idle rows`);
    assert.ok(geo.toggle.top >= geo.guide.top && geo.toggle.bottom <= geo.guide.bottom + 0.75, `${tag}: guide covers 收起空闲 footer after rows`);
    assert.ok(Math.abs(geo.guide.bottom - geo.block.bottom) <= 0.75, `${tag}: guide spans entire expanded block to its bottom`);
    for (const row of geo.rows) {
      assert.ok(row.outer.top >= geo.guide.top - 0.75 && row.outer.bottom <= geo.guide.bottom + 0.75, `${tag}: ${row.title} lies inside guide range`);
      assert.ok(Math.abs(row.icon.centerX - geo.wsIcon.centerX) <= 1, `${tag}: ${row.title} status icon stays in workspace icon column`);
    }
    const menuLefts = geo.menus.map((m) => m.rect.left);
    assert.equal(menuLefts.length, 5);
    assert.ok(Math.max(...menuLefts) - Math.min(...menuLefts) <= 0.75, `${tag}: session … triggers incl idle rows share one right column: ${JSON.stringify(menuLefts)}`);
    assert.ok(geo.gap >= 4 && geo.gap <= 10, `${tag}: gap after expanded idle block remains clear (${geo.gap})`);
    assert.equal(geo.guideColor, entry.theme === 'dark' ? 'rgb(55, 65, 81)' : 'rgb(212, 212, 216)');
    await shot(page, `show-all-idle-${tag}-mixed-expanded.png`);

    // Idle row opens like any normal session, and its … menu has all normal actions incl rename.
    await sessionRow(page, '空闲一').click();
    await page.waitForFunction(() => window.fixture.openedAgents.some((ref) => ref.key === JSON.stringify(['h1', 'idle-a'])));
    await page.getByRole('button', { name: '会话操作 空闲一', exact: true }).click();
    await page.getByRole('menuitem', { name: '打开', exact: true }).waitFor({ state: 'visible' });
    assert.deepEqual(await page.getByRole('menuitem').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('aria-label'))), ['打开', '复制会话 ID', '重命名', '归档会话'], `${tag}: done row menu exposes the normal full set incl rename`);
    await page.getByRole('menuitem', { name: '重命名', exact: true }).click();
    const renameInput = page.getByRole('textbox', { name: '重命名会话', exact: true });
    await renameInput.waitFor({ state: 'visible' });
    assert.equal(await renameInput.inputValue(), '空闲一', `${tag}: rename is usable directly on a revealed done row`);
    await renameInput.press('Escape');
    await page.getByRole('menuitem', { name: '打开', exact: true }).waitFor({ state: 'detached' });

    // Collapse idle rows only.
    await collapseIdle.click();
    await sessionRow(page, '空闲三').waitFor({ state: 'detached' });
    assert.deepEqual(await sessionTitlesInOrder(page), ['运行中的会话', '有新结果的会话'], `${tag}: 收起空闲 returns to non-idle only without closing workspace`);
    await mixedShowAll.waitFor({ state: 'visible' });
    geo = await guideAt('混合工作区');
    assert.ok(geo?.toggle && geo.guide && geo.toggle.bottom <= geo.guide.bottom + 0.75 && Math.abs(geo.guide.bottom - geo.block.bottom) <= 0.75, `${tag}: collapse idle keeps guide through remaining rows and button`);
    await shot(page, `show-all-idle-${tag}-mixed-idle-collapsed.png`);

    // Collapsing the workspace resets temporary show-all state.
    await mixedShowAll.click();
    await sessionRow(page, '空闲一').waitFor({ state: 'visible' });
    await page.getByRole('button', { name: '折叠会话 混合工作区', exact: true }).click();
    await sessionRow(page, '运行中的会话').waitFor({ state: 'detached' });
    assert.equal(await mixedShowAll.count(), 0, `${tag}: temporary toggle disappears with collapsed block`);
    await page.getByRole('button', { name: '展开会话 混合工作区', exact: true }).click();
    await sessionRow(page, '运行中的会话').waitFor({ state: 'visible' });
    await mixedShowAll.waitFor({ state: 'visible' });
    assert.deepEqual(await sessionTitlesInOrder(page), ['运行中的会话', '有新结果的会话'], `${tag}: re-expanding workspace resets temporary show-all to default non-idle only`);
    assert.equal(await sessionRow(page, '空闲一').count(), 0);

    // Search still auto-lists matched official done rows without click; clearing restores default non-idle list, even after a prior temporary show-all.
    await mixedShowAll.click();
    await sessionRow(page, '空闲三').waitFor({ state: 'visible' });
    const searchBox = page.getByRole('textbox', { name: '搜索主机与工作区' });
    await searchBox.fill('空闲一');
    await sessionRow(page, '空闲一').waitFor({ state: 'visible' });
    assert.equal(await sessionRow(page, '运行中的会话').count(), 0, `${tag}: title-only search lists just matched rows, including done title hit`);
    assert.equal(await sessionRow(page, '空闲三').count(), 0, `${tag}: unmatched done row is not kept from temporary prior expansion`);
    assert.equal(await page.getByRole('button', { name: /^(展开|收起) \d+ 个空闲会话$/ }).count(), 0, `${tag}: title-only search already lists matched done row and offers no redundant R73 idle toggle`);
    await page.getByRole('button', { name: '清空搜索', exact: true }).click();
    await sessionRow(page, '运行中的会话').waitFor({ state: 'visible' });
    await sessionRow(page, '空闲一').waitFor({ state: 'detached' });
    await mixedShowAll.waitFor({ state: 'visible' });
    assert.deepEqual(await sessionTitlesInOrder(page), ['运行中的会话', '有新结果的会话'], `${tag}: clearing search resets temporary idle view to default non-idle only`);

    // All-idle workspace: arrow expansion still lists no done row until user clicks its own toggle.
    await page.getByRole('button', { name: '展开会话 设备管理', exact: true }).click();
    await page.getByRole('button', { name: '折叠会话 设备管理', exact: true }).waitFor({ state: 'visible' });
    await idleShowAll.waitFor({ state: 'visible' });
    assert.equal(await sessionRow(page, '巡检空闲一').count(), 0, `${tag}: all-idle expanded default still lists zero done rows`);
    assert.equal(await sessionRow(page, '巡检空闲二').count(), 0);
    assert.equal(await sessionOpenCount(page), 2);
    let deviceGeo = await guideAt('设备管理');
    assert.ok(deviceGeo?.guide && deviceGeo?.toggle, `${tag}: all-idle block has guide + text button`);
    assert.equal(deviceGeo.rows.length, 0);
    assert.ok(deviceGeo.toggle.top >= deviceGeo.guide.top - 0.75 && deviceGeo.toggle.bottom <= deviceGeo.guide.bottom + 0.75, `${tag}: guide runs through the all-idle toggle block`);
    assert.ok(Math.abs(deviceGeo.guide.bottom - deviceGeo.block.bottom) <= 0.75);
    await shot(page, `show-all-idle-${tag}-all-idle-default.png`);

    await idleShowAll.click();
    await sessionRow(page, '巡检空闲二').waitFor({ state: 'visible' });
    assert.deepEqual(await sessionTitlesInOrder(page), ['运行中的会话', '有新结果的会话', '巡检空闲一', '巡检空闲二'], `${tag}: all-idle click reveals its official done rows beneath the still-default mixed block`);
    for (const title of ['巡检空闲一', '巡检空闲二']) {
      const visual = await readSessionVisual(page, title);
      assert.ok(visual.icons.includes('Circle') && visual.aria.includes('，已完成，'), `${tag}: ${title} rendered as normal done row`);
    }
    assert.equal(await page.getByRole('button', { name: '收起 2 个空闲会话', exact: true }).count(), 1, `${tag}: only the expanded all-idle block switches its toggle accessible state/name`);
    assert.equal(await page.getByText('收起空闲', { exact: true }).count(), 1, `${tag}: only the expanded all-idle block shows 收起空闲 (mixed toggle stays 3 个空闲)`);
    assert.equal(await mixedShowAll.count(), 1, `${tag}: mixed default 展开 3 个空闲会话 toggle unaffected`);
    deviceGeo = await guideAt('设备管理');
    assert.ok(deviceGeo?.guide && deviceGeo?.toggle);
    assert.equal(deviceGeo.rows.length, 2);
    for (const row of deviceGeo.rows) {
      assert.ok(row.outer.top >= deviceGeo.guide.top - 0.75 && row.outer.bottom <= deviceGeo.guide.bottom + 0.75, `${tag}: ${row.title} inside all-idle guide range`);
      assert.ok(deviceGeo.toggle.top >= row.outer.bottom - 0.75 && deviceGeo.toggle.bottom <= deviceGeo.guide.bottom + 0.75, `${tag}: all-idle guide continues past idle rows through 收起空闲`);
      assert.ok(Math.abs(row.icon.centerX - deviceGeo.wsIcon.centerX) <= 1, `${tag}: ${row.title} icon shares workspace icon column`);
    }
    assert.ok(Math.abs(deviceGeo.guide.bottom - deviceGeo.block.bottom) <= 0.75, `${tag}: all-idle guide reaches expanded block bottom`);
    assert.ok(Math.max(...deviceGeo.menus.map((m) => m.rect.left)) - Math.min(...deviceGeo.menus.map((m) => m.rect.left)) <= 0.75, `${tag}: all-idle … triggers same right column`);
    assert.ok(deviceGeo.gap >= 4 && deviceGeo.gap <= 10, `${tag}: gap after all-idle expanded block remains clear (${deviceGeo.gap})`);
    assert.equal(deviceGeo.guideColor, entry.theme === 'dark' ? 'rgb(55, 65, 81)' : 'rgb(212, 212, 216)');
    await shot(page, `show-all-idle-${tag}-all-idle-expanded.png`);
    await page.getByRole('button', { name: '收起 2 个空闲会话', exact: true }).click();
    await sessionRow(page, '巡检空闲二').waitFor({ state: 'detached' });
    await idleShowAll.waitFor({ state: 'visible' });
    assert.equal(await sessionRow(page, '巡检空闲一').count(), 0, `${tag}: all-idle 收起空闲 restores default empty-of-rows but button remains reachable`);
    assert.deepEqual(errors, [], `${tag}: no page errors in full show-all idle flow`);
    await page.close();
  }
});

test('R-ShowAllIdle pagination: 7 completed-unread roots trigger 显示更多; 查看全部 reveals all three exempt idle rows while keeping attention pagination, then 显示更多 reveals remaining two; no duplicate/lost rows and 收起空闲 removes only idle again', { timeout: 60000 }, async () => {
  const now = Date.now();
  const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  const project = makeProject('p-pager', '分页项目');
  const ws = makeWorkspace(project, 'w-show-pager', 'running', { title: '长列表工作区', lastPromptAt: iso(0) });
  const agents = [makeAgent(ws, 'pager-running', { title: '运行中置顶项', status: 'running', lastActivityAt: iso(0) })];
  for (let i = 0; i < 7; i += 1) agents.push(makeAgent(ws, `pager-unread-${i}`, { title: `有新结果项${i}`, status: 'idle', requiresAttention: true, attentionReason: 'finished', lastActivityAt: iso(1 + i) }));
  for (let i = 0; i < 3; i += 1) agents.push(makeAgent(ws, `pager-done-${i}`, { title: `历史空闲项${i}`, status: 'idle', lastActivityAt: iso(20 + i) }));
  const { page, errors } = await openPage({ width: 1280, height: 900 });
  await applyTheme(page, 'light');
  await seedAndMount(page, { prefs: defaultPrefs({ viewMode: 'host', expandedWorkspaceSessions: [ws.ref.key] }), data: { hosts: [{ serverId: 'h1', label: '公司-pc', status: 'online' }], projects: [project], workspaces: [ws], agents } });
  const more = page.getByRole('button', { name: '显示更多', exact: true });
  const showAll = page.getByRole('button', { name: '展开 3 个空闲会话', exact: true });
  await sessionRow(page, '有新结果项4').waitFor({ state: 'visible' });
  assert.deepEqual(await sessionTitlesInOrder(page), ['运行中置顶项', '有新结果项0', '有新结果项1', '有新结果项2', '有新结果项3', '有新结果项4'], 'default: running + first five attention; idle omitted and two attention behind 显示更多');
  await more.waitFor({ state: 'visible' });
  await showAll.waitFor({ state: 'visible' });
  assert.equal(await sessionRow(page, '有新结果项5').count(), 0);
  assert.equal(await sessionRow(page, '历史空闲项0').count(), 0);

  await showAll.click();
  await sessionRow(page, '历史空闲项2').waitFor({ state: 'visible' });
  assert.deepEqual(await sessionTitlesInOrder(page), ['运行中置顶项', '有新结果项0', '有新结果项1', '有新结果项2', '有新结果项3', '有新结果项4', '历史空闲项0', '历史空闲项1', '历史空闲项2'], '查看全部 adds every exempt done row but keeps the existing attention 显示更多 boundary');
  assert.equal(await page.getByRole('button', { name: '收起 3 个空闲会话', exact: true }).count(), 1);
  assert.equal(await more.count(), 1, '显示更多 stays available for the two still-hidden attention rows');
  assert.equal(await sessionRow(page, '有新结果项5').count(), 0);
  await shot(page, 'show-all-idle-1280-light-pagination-idle-expanded.png');

  await more.click();
  await sessionRow(page, '有新结果项6').waitFor({ state: 'visible' });
  const allShown = await sessionTitlesInOrder(page);
  assert.deepEqual(allShown, ['运行中置顶项', '有新结果项0', '有新结果项1', '有新结果项2', '有新结果项3', '有新结果项4', '有新结果项5', '有新结果项6', '历史空闲项0', '历史空闲项1', '历史空闲项2'], '显示更多 + 查看全部 gives all 11 rows in order exactly once');
  assert.equal(new Set(allShown).size, 11, 'no duplicate rows');
  assert.equal(allShown.length, agents.length, 'no lost rows');
  assert.equal(await more.count(), 0);
  assert.equal(await page.getByRole('button', { name: '收起 3 个空闲会话', exact: true }).count(), 1);
  await shot(page, 'show-all-idle-1280-light-pagination-all-expanded.png');

  await page.getByRole('button', { name: '收起 3 个空闲会话', exact: true }).click();
  await sessionRow(page, '历史空闲项2').waitFor({ state: 'detached' });
  assert.deepEqual(await sessionTitlesInOrder(page), ['运行中置顶项', '有新结果项0', '有新结果项1', '有新结果项2', '有新结果项3', '有新结果项4', '有新结果项5', '有新结果项6'], '收起空闲 removes only done rows and preserves already-expanded non-idle rows');
  await showAll.waitFor({ state: 'visible' });
  assert.deepEqual(errors, []);
  await page.close();
});

// ---------------------------------------------------------------------------
// R70 / v0.12.4 — palette refinement (dispatch 172).
// Real computed colours + hover/press feedback in headless Chromium for the
// light/dark host themes and both 1280 desktop and 390 mobile widths.
// ---------------------------------------------------------------------------
const R70_PALETTES = {
  light: {
    muted: 'rgb(113, 113, 122)', foreground: 'rgb(9, 9, 11)',
    surface2: 'rgb(228, 228, 231)', border: 'rgb(212, 212, 216)',
    accent: 'rgb(22, 163, 74)', accentForeground: 'rgb(255, 255, 255)',
    danger: 'rgb(220, 38, 38)', warning: 'rgb(217, 119, 6)',
    running: 'rgb(37, 99, 235)', waiting: 'rgb(14, 116, 144)',
    success: 'rgb(34, 197, 94)',
    transparent: 'rgba(0, 0, 0, 0)',
  },
  dark: {
    muted: 'rgb(156, 163, 175)', foreground: 'rgb(249, 250, 251)',
    surface2: 'rgb(55, 65, 81)', border: 'rgb(55, 65, 81)',
    accent: 'rgb(74, 222, 128)', accentForeground: 'rgb(5, 46, 22)',
    danger: 'rgb(248, 113, 113)', warning: 'rgb(245, 158, 11)',
    running: 'rgb(96, 165, 250)', waiting: 'rgb(34, 211, 238)',
    success: 'rgb(34, 197, 94)',
    transparent: 'rgba(0, 0, 0, 0)',
  },
};

const readQuietButton = (page, label) => page.evaluate((label) => {
  const node = [...document.querySelectorAll('[role="button"]')].find((candidate) => candidate.getAttribute('aria-label') === label);
  if (!node) return null;
  // R73 idle rows prepend a muted chevron slot; "显示更多" has no icon. Pick the paint-bearing text span in both.
  const text = [...node.querySelectorAll('span')].find((span) => !span.hasAttribute('data-icon') && span.textContent && span.textContent.trim().length > 0);
  if (!text) return null;
  const style = getComputedStyle(node);
  const textStyle = getComputedStyle(text);
  const rect = node.getBoundingClientRect();
  return {
    ariaLabel: node.getAttribute('aria-label'),
    text: text.textContent,
    color: textStyle.color,
    fontWeight: textStyle.fontWeight,
    fontSize: Number.parseFloat(textStyle.fontSize),
    background: style.backgroundColor,
    borderColor: style.borderTopColor,
    borderWidth: style.borderTopWidth,
    height: rect.height,
    width: rect.width,
    left: rect.left,
    right: rect.right,
  };
}, label);

const readQuietBlockGeometry = (page, label) => page.evaluate((label) => {
  const node = [...document.querySelectorAll('[role="button"]')].find((candidate) => candidate.getAttribute('aria-label') === label);
  if (!node) return null;
  const block = node.closest('[data-testid="workspace-session-block"]');
  if (!block) return null;
  const guide = block.querySelector('[data-testid="workspace-session-guide"]');
  const box = (element) => {
    const rect = element.getBoundingClientRect();
    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height };
  };
  const blockRect = box(block);
  const nextTop = Math.min(...[...document.querySelectorAll('[role="button"]')]
    .filter((candidate) => (candidate.getAttribute('aria-label') ?? '').startsWith('打开工作区 '))
    .map((candidate) => candidate.parentElement.getBoundingClientRect().top)
    .filter((top) => top > blockRect.bottom - 0.5));
  return {
    block: blockRect,
    button: box(node),
    guide: guide ? box(guide) : null,
    guideColor: guide ? getComputedStyle(guide).backgroundColor : null,
    gap: nextTop - blockRect.bottom,
  };
}, label);

test('R70 palette: 次级文字按钮去绿——查看全部(N 个空闲)/收起空闲/显示更多 改用 foregroundMuted 常规400字重与轻量透明底，悬停/按下仅微弱中性反馈，热区/引导线/块后间距不变（1280/390×浅/深）', { timeout: 300000 }, async () => {
  for (const entry of [
    { width: 1280, height: 900, theme: 'light' },
    { width: 1280, height: 900, theme: 'dark' },
    { width: 390, height: 844, theme: 'light' },
    { width: 390, height: 844, theme: 'dark' },
  ]) {
    const tag = `${entry.width}-${entry.theme}`;
    const palette = R70_PALETTES[entry.theme];
    const now = Date.now();
    const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
    const project = makeProject('p-r70-quiet', '调色项目');
    const ws = makeWorkspace(project, 'w-r70-quiet', 'running', { title: '长列表工作区', lastPromptAt: iso(0) });
    const tail = makeWorkspace(project, 'w-r70-quiet-tail', 'done', { title: '后续工作区', lastPromptAt: iso(30) });
    const agents = [makeAgent(ws, 'r70-running', { title: '运行中置顶项', status: 'running', lastActivityAt: iso(0) })];
    for (let i = 0; i < 7; i += 1) agents.push(makeAgent(ws, `r70-unread-${i}`, { title: `有新结果项${i}`, status: 'idle', requiresAttention: true, attentionReason: 'finished', lastActivityAt: iso(1 + i) }));
    for (let i = 0; i < 3; i += 1) agents.push(makeAgent(ws, `r70-idle-${i}`, { title: `历史空闲项${i}`, status: 'idle', lastActivityAt: iso(20 + i) }));
    const { page, errors } = await openPage({ width: entry.width, height: entry.height }, { hasTouch: entry.width === 390 });
    await applyTheme(page, entry.theme);
    if (entry.width !== 1280) await setFrameWidth(page, entry.width);
    await seedAndMount(page, {
      prefs: defaultPrefs({ viewMode: 'host', expandedWorkspaceSessions: [ws.ref.key] }),
      data: { hosts: [{ serverId: 'h1', label: '公司-pc', status: 'online' }], projects: [project], workspaces: [ws, tail], agents },
    });
    await sessionRow(page, '有新结果项4').waitFor({ state: 'visible' });
    await page.getByRole('button', { name: /^打开工作区 后续工作区，/ }).waitFor({ state: 'visible' });
    const more = page.getByRole('button', { name: '显示更多', exact: true });
    const showAll = page.getByRole('button', { name: '展开 3 个空闲会话', exact: true });
    await more.waitFor({ state: 'visible' });
    await showAll.waitFor({ state: 'visible' });

    const assertQuiet = (info, ariaLabel, visibleText, phase) => {
      assert.ok(info, `${tag} ${phase}: ${ariaLabel} exists and paints text`);
      assert.equal(info.ariaLabel, ariaLabel, `${tag} ${phase}: accessible name unchanged`);
      assert.equal(info.text, visibleText, `${tag} ${phase}: visible text is the R73/R70 copy`);
      assert.equal(info.color, palette.muted, `${tag} ${phase}: ${ariaLabel} uses neutral foregroundMuted, not accent green`);
      assert.notEqual(info.color, palette.accent, `${tag} ${phase}: ${ariaLabel} never borrows accent green`);
      assert.equal(info.fontWeight, '400', `${tag} ${phase}: ${ariaLabel} is regular 400, never bold 600`);
      assert.equal(info.background, palette.transparent, `${tag} ${phase}: ${ariaLabel} keeps a light transparent background at rest`);
      assert.equal(info.borderWidth, '0px', `${tag} ${phase}: ${ariaLabel} has no accent frame`);
      assert.ok(info.fontSize >= 10 && info.fontSize <= 14, `${tag} ${phase}: ${ariaLabel} keeps its restrained small type (${info.fontSize}px)`);
      if (entry.width === 390) assert.ok(info.height >= 44, `${tag} ${phase}: ${ariaLabel} keeps the 44px coarse-pointer touch target (${info.height})`);
      else if (visibleText === '显示更多') assert.ok(info.height >= 28, `${tag} ${phase}: ${ariaLabel} keeps the desktop hit area (${info.height})`);
      else assert.ok(info.height >= 24, `${tag} ${phase}: R73 micro-fold idle row keeps its tightened desktop hit area (${info.height})`);
    };

    // Resting state: both the attention pagination and idle toggle are quiet.
    let moreRest = await readQuietButton(page, '显示更多');
    let showAllRest = await readQuietButton(page, '展开 3 个空闲会话');
    assertQuiet(moreRest, '显示更多', '显示更多', 'rest');
    assertQuiet(showAllRest, '展开 3 个空闲会话', '3 个空闲', 'rest');
    const moreGeoRest = await readQuietBlockGeometry(page, '显示更多');
    assert.ok(moreGeoRest?.guide && moreGeoRest.guide.width === 1, `${tag}: 1px guide stays behind 显示更多`);
    assert.ok(moreGeoRest.button.top >= moreGeoRest.guide.top && moreGeoRest.button.bottom <= moreGeoRest.guide.bottom + 0.75, `${tag}: guide spans 显示更多`);
    assert.ok(Math.abs(moreGeoRest.guide.bottom - moreGeoRest.block.bottom) <= 0.75, `${tag}: guide reaches the expanded block bottom`);
    assert.ok(moreGeoRest.gap >= 4 && moreGeoRest.gap <= 10, `${tag}: 6px block gap preserved (${moreGeoRest.gap})`);

    // Hover: a faint neutral surface2 wash + foreground text; never accent.
    await more.hover();
    await settleFrames(page);
    const moreHover = await readQuietButton(page, '显示更多');
    assert.equal(moreHover.background, palette.surface2, `${tag}: hovering 显示更多 gives a faint neutral surface2 wash`);
    assert.equal(moreHover.color, palette.foreground, `${tag}: hovering lifts 显示更多 text to foreground`);
    assert.equal(moreHover.fontWeight, '400', `${tag}: hover never bolds 显示更多`);
    assert.equal(moreHover.left, moreRest.left, `${tag}: hover feedback does not move or resize the hit area`);
    assert.equal(moreHover.height, moreRest.height);
    await page.mouse.move(1, 1);
    await settleFrames(page);
    let restored = await readQuietButton(page, '显示更多');
    assert.equal(restored.background, palette.transparent, `${tag}: leaving 显示更多 returns to transparent`);
    assert.equal(restored.color, palette.muted);

    // Press feedback on the idle toggle, then release to expand through the real click.
    await showAll.hover();
    await page.mouse.down();
    await settleFrames(page);
    const pressed = await readQuietButton(page, '展开 3 个空闲会话');
    assert.equal(pressed.background, palette.surface2, `${tag}: pressing the R73 idle row gives the same faint neutral feedback`);
    assert.equal(pressed.color, palette.foreground, `${tag}: pressed R73 idle text gently lifts to foreground`);
    assert.equal(pressed.fontWeight, '400', `${tag}: pressed text stays regular 400`);
    assert.equal(pressed.left, showAllRest.left, `${tag}: pressed feedback keeps the hit area fixed`);
    assert.equal(pressed.height, showAllRest.height);
    await page.mouse.up();
    await sessionRow(page, '历史空闲项2').waitFor({ state: 'visible' });
    await page.mouse.move(1, 1);
    await settleFrames(page);

    // Expanded idle list: the R73 row shows the same quiet muted style with ▾ 收起空闲; 显示更多 still paginates attention.
    const collapse = page.getByRole('button', { name: '收起 3 个空闲会话', exact: true });
    await collapse.waitFor({ state: 'visible' });
    assertQuiet(await readQuietButton(page, '收起 3 个空闲会话'), '收起 3 个空闲会话', '收起空闲', 'expanded');
    assertQuiet(await readQuietButton(page, '显示更多'), '显示更多', '显示更多', 'expanded');
    const collapseGeo = await readQuietBlockGeometry(page, '收起 3 个空闲会话');
    assert.ok(collapseGeo?.guide && collapseGeo.guide.width === 1, `${tag}: 1px guide stays behind the expanded R73 idle row`);
    assert.ok(collapseGeo.button.top >= collapseGeo.guide.top && collapseGeo.button.bottom <= collapseGeo.guide.bottom + 0.75, `${tag}: guide spans the expanded idle rows and the R73 row`);
    assert.ok(Math.abs(collapseGeo.guide.bottom - collapseGeo.block.bottom) <= 0.75, `${tag}: expanded guide still reaches block bottom`);
    assert.ok(collapseGeo.gap >= 4 && collapseGeo.gap <= 10, `${tag}: expanded block gap preserved (${collapseGeo.gap})`);
    assert.equal(collapseGeo.guideColor, palette.border, `${tag}: guide keeps the neutral border token`);

    await collapse.hover();
    await settleFrames(page);
    const collapseHover = await readQuietButton(page, '收起 3 个空闲会话');
    assert.equal(collapseHover.background, palette.surface2, `${tag}: hovering the expanded R73 idle row uses only the subtle neutral wash`);
    assert.equal(collapseHover.color, palette.foreground);
    assert.equal(collapseHover.fontWeight, '400');
    await page.mouse.move(1, 1);
    await settleFrames(page);
    restored = await readQuietButton(page, '收起 3 个空闲会话');
    assert.equal(restored.background, palette.transparent);
    assert.equal(restored.color, palette.muted);
    assert.equal(restored.fontWeight, '400');

    // The restyled buttons still perform their original actions.
    assert.equal(await page.getByRole('button', { name: '收起 3 个空闲会话', exact: true }).count(), 1);
    assert.equal(await page.getByRole('button', { name: '显示更多', exact: true }).count(), 1);
    await more.click();
    await sessionRow(page, '有新结果项6').waitFor({ state: 'visible' });
    assert.equal(await page.getByRole('button', { name: '显示更多', exact: true }).count(), 0, `${tag}: clicking 显示更多 still reveals the remaining attention rows`);
    assert.deepEqual(errors, [], `${tag}: no page errors in palette hover/press flow`);
    await page.close();
  }
});

const readToolbarChip = (page, label) => page.evaluate((label) => {
  const node = [...document.querySelectorAll('[role="button"]')].find((candidate) => candidate.getAttribute('aria-label') === label);
  if (!node) return null;
  const text = node.querySelector('span');
  if (!text) return null;
  const style = getComputedStyle(node);
  const textStyle = getComputedStyle(text);
  const rect = node.getBoundingClientRect();
  return {
    label,
    background: style.backgroundColor,
    borderColor: style.borderTopColor,
    borderWidth: style.borderTopWidth,
    borderStyle: style.borderTopStyle,
    color: textStyle.color,
    fontWeight: textStyle.fontWeight,
    width: rect.width,
    height: rect.height,
    left: rect.left,
    top: rect.top,
  };
}, label);

test('R70 palette: 顶部筛选/排序胶囊去绿框——选中态 surface2+中性 border+foreground，未选中透明+border+foregroundMuted；置顶 Pin 改 foregroundMuted（1280/390×浅/深）', { timeout: 300000 }, async () => {
  for (const entry of [
    { width: 1280, height: 900, theme: 'light' },
    { width: 1280, height: 900, theme: 'dark' },
    { width: 390, height: 844, theme: 'light' },
    { width: 390, height: 844, theme: 'dark' },
  ]) {
    const tag = `${entry.width}-${entry.theme}`;
    const palette = R70_PALETTES[entry.theme];
    const now = Date.now();
    const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
    const project = makeProject('p-r70-chips', '胶囊项目');
    const pinnedWs = makeWorkspace(project, 'w-r70-pinned', 'running', { title: '置顶工作区', pinnedAt: iso(5), lastPromptAt: iso(5) });
    const normalWs = makeWorkspace(project, 'w-r70-normal', 'running', { title: '普通工作区', lastPromptAt: iso(1) });
    const agents = [
      makeAgent(pinnedWs, 'r70-pin-run', { title: '置顶运行会话', status: 'running', lastActivityAt: iso(1) }),
      makeAgent(normalWs, 'r70-normal-run', { title: '普通运行会话', status: 'running', lastActivityAt: iso(1) }),
    ];
    const { page, errors } = await openPage({ width: entry.width, height: entry.height }, { hasTouch: entry.width === 390 });
    await applyTheme(page, entry.theme);
    if (entry.width !== 1280) await setFrameWidth(page, entry.width);
    await seedAndMount(page, {
      prefs: defaultPrefs({ viewMode: 'host', sort: 'recent', direction: 'desc', runningFirst: true }),
      data: { hosts: [{ serverId: 'h1', label: '公司-pc', status: 'online' }], projects: [project], workspaces: [pinnedWs, normalWs], agents },
    });
    await page.getByRole('button', { name: /^打开工作区 普通工作区，/ }).waitFor({ state: 'visible' });
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="sidebar-view-frame"] [data-icon="Pin"]').length >= 3);

    const assertChip = (info, label, active, phase) => {
      assert.ok(info, `${tag} ${phase}: chip ${label} exists`);
      assert.equal(info.borderWidth, '1px', `${tag} ${phase}: ${label} keeps its soft 1px border`);
      assert.equal(info.borderStyle, 'solid');
      assert.equal(info.borderColor, palette.border, `${tag} ${phase}: ${label} border uses the neutral theme border token, never accent green`);
      assert.notEqual(info.borderColor, palette.accent, `${tag} ${phase}: ${label} drops the glaring green frame`);
      assert.ok(info.width > 0 && info.height > 0, `${tag} ${phase}: ${label} keeps its geometry`);
      if (active) {
        assert.equal(info.background, palette.surface2, `${tag} ${phase}: active ${label} uses the restrained surface2 layer`);
        assert.equal(info.color, palette.foreground, `${tag} ${phase}: active ${label} uses neutral foreground text`);
        assert.ok(info.fontWeight === '500' || info.fontWeight === '600', `${tag} ${phase}: active ${label} keeps a clear medium/semibold weight (${info.fontWeight})`);
        assert.notEqual(info.background, palette.accent, `${tag} ${phase}: active ${label} is never filled with accent`);
      } else {
        assert.equal(info.background, palette.transparent, `${tag} ${phase}: inactive ${label} stays transparent`);
        assert.equal(info.color, palette.muted, `${tag} ${phase}: inactive ${label} recedes to foregroundMuted`);
        assert.equal(info.fontWeight, '400', `${tag} ${phase}: inactive ${label} stays regular weight`);
      }
      return info;
    };
    const chip = async (label, active, phase) => assertChip(await readToolbarChip(page, label), label, active, phase);

    // Default preferences: host + recent desc + running-first are selected; status + name are not.
    const hostActive = await chip('按主机', true, 'initial');
    const statusIdle = await chip('按状态', false, 'initial');
    const recentActive = await chip('最近 ↓', true, 'initial');
    const nameIdle = await chip('名称', false, 'initial');
    const runningActive = await chip('运行优先', true, 'initial');
    assert.notEqual(hostActive.background, statusIdle.background, `${tag}: selected vs unselected differs by fill layer`);
    assert.notEqual(hostActive.color, statusIdle.color, `${tag}: selected vs unselected differs by text tone`);
    assert.notEqual(hostActive.fontWeight, statusIdle.fontWeight, `${tag}: selected vs unselected differs by weight`);
    assert.equal(recentActive.height, nameIdle.height, `${tag}: sort chips keep identical row geometry`);
    assert.equal(hostActive.height, runningActive.height, `${tag}: all toolbar chips keep one height`);

    // Pin icon: section header + both pinned workspace copies (pinned section and
    // its project group) are neutral now, so they never compete with status dots.
    const pins = await page.evaluate(() => [...document.querySelectorAll('[data-testid="sidebar-view-frame"] [data-icon="Pin"]')].map((node) => ({ color: getComputedStyle(node).color })));
    assert.equal(pins.length, 3, `${tag}: pinned section header and both pinned workspace copies still render their Pin icons (${pins.length})`);
    for (const pin of pins) {
      assert.equal(pin.color, palette.muted, `${tag}: pin icon recedes to neutral foregroundMuted instead of accent green`);
      assert.notEqual(pin.color, palette.accent, `${tag}: pin icon never competes with semantic status colours`);
    }

    // Real clicks switch selection: every chip is verified in both active and inactive states.
    await page.getByRole('button', { name: '按状态', exact: true }).click();
    await page.waitForFunction(() => {
      const node = [...document.querySelectorAll('[role="button"]')].find((candidate) => candidate.getAttribute('aria-label') === '按状态');
      return Boolean(node) && getComputedStyle(node).backgroundColor !== 'rgba(0, 0, 0, 0)';
    });
    await chip('按状态', true, 'after view switch');
    await chip('按主机', false, 'after view switch');
    assert.equal(await page.getByRole('button', { name: '按状态', exact: true }).getAttribute('aria-selected'), null, `${tag}: toolbar semantics stay plain buttons`);

    await page.getByRole('button', { name: '名称', exact: true }).click();
    await page.getByRole('button', { name: '名称 ↑', exact: true }).waitFor({ state: 'visible' });
    await chip('名称 ↑', true, 'name sort');
    await chip('最近', false, 'name sort');

    await page.getByRole('button', { name: '运行优先', exact: true }).click();
    await page.waitForFunction(() => {
      const node = [...document.querySelectorAll('[role="button"]')].find((candidate) => candidate.getAttribute('aria-label') === '运行优先');
      return Boolean(node) && getComputedStyle(node).backgroundColor === 'rgba(0, 0, 0, 0)';
    });
    await chip('运行优先', false, 'after toggling off');
    assert.deepEqual(errors, [], `${tag}: no page errors in toolbar/pin palette flow`);
    await page.close();
  }
});

test('R70 palette: 语义色保留——官方状态图标与计数分子（运行蓝/等待青/待确认橙/出错红/有新结果绿点）、重命名保存主按钮与危险归档红钮不随收敛去色（1280×浅/深）', { timeout: 180000 }, async () => {
  for (const entry of [
    { width: 1280, height: 900, theme: 'light' },
    { width: 1280, height: 900, theme: 'dark' },
  ]) {
    const tag = `1280-${entry.theme}`;
    const palette = R70_PALETTES[entry.theme];
    const now = Date.now();
    const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
    const project = makeProject('p-r70-semantics', '语义项目');
    const needsWs = makeWorkspace(project, 'w-r70-needs', 'needs_input', { title: '待查看工作区', lastPromptAt: iso(4) });
    const errorWs = makeWorkspace(project, 'w-r70-error', 'failed', { title: '出错工作区', lastPromptAt: iso(3) });
    const runWs = makeWorkspace(project, 'w-r70-run', 'running', { title: '运行工作区', lastPromptAt: iso(1) });
    const agents = [
      makeAgent(needsWs, 'r70-needs', { title: '待确认会话', status: 'idle', requiresAttention: true, attentionReason: 'permission', lastActivityAt: iso(4) }),
      makeAgent(errorWs, 'r70-failed', { title: '出错会话', status: 'error', requiresAttention: true, attentionReason: 'error', lastActivityAt: iso(3) }),
      makeAgent(runWs, 'r70-running', { title: '运行中会话', status: 'running', lastActivityAt: iso(1) }),
      makeAgent(runWs, 'r70-waiting', { title: '等待中会话', status: 'idle', backgroundWork: { count: 1 }, lastActivityAt: iso(2) }),
      makeAgent(runWs, 'r70-unread', { title: '有新结果会话', status: 'idle', requiresAttention: true, attentionReason: 'finished', lastActivityAt: iso(3) }),
    ];
    const { page, errors } = await openPage({ width: entry.width, height: entry.height });
    await applyTheme(page, entry.theme);
    await seedAndMount(page, {
      prefs: defaultPrefs({ viewMode: 'host', expandedWorkspaceSessions: [runWs.ref.key] }),
      data: { hosts: [{ serverId: 'h1', label: '公司-pc', status: 'online' }], projects: [project], workspaces: [needsWs, errorWs, runWs], agents },
    });
    await sessionRow(page, '有新结果会话').waitFor({ state: 'visible' });

    // Official workspace glyphs and count numerators keep their semantic hues.
    assert.equal((await workspaceRowCount(page, '待查看工作区'))?.spans[0].color, palette.warning, `${tag}: needs-input count numerator stays warning orange`);
    assert.equal((await workspaceRowCount(page, '出错工作区'))?.spans[0].color, palette.danger, `${tag}: failed count numerator stays danger red`);
    assert.equal((await workspaceRowCount(page, '运行工作区'))?.spans[0].color, palette.running, `${tag}: running count numerator stays running blue`);
    const workspaceGlyphs = await page.evaluate(() => {
      const read = (title) => {
        const button = [...document.querySelectorAll('[role="button"]')].find((node) => (node.getAttribute('aria-label') ?? '').startsWith(`打开工作区 ${title}，`));
        if (!button) return null;
        const alert = button.querySelector('[data-icon="AlertCircle"]');
        const x = button.querySelector('[data-icon="X"]');
        const spinner = button.querySelector('[data-activity-indicator="true"]');
        return {
          alertColor: alert ? getComputedStyle(alert).color : null,
          errorBackground: x?.parentElement ? getComputedStyle(x.parentElement).backgroundColor : null,
          spinnerColor: spinner ? getComputedStyle(spinner).borderTopColor : null,
        };
      };
      return { needs: read('待查看工作区'), error: read('出错工作区'), running: read('运行工作区') };
    });
    assert.equal(workspaceGlyphs.needs?.alertColor, palette.warning, `${tag}: official needs-input workspace glyph stays warning orange`);
    assert.equal(workspaceGlyphs.error?.errorBackground, palette.danger, `${tag}: official failed workspace glyph stays danger red`);
    assert.equal(workspaceGlyphs.running?.spinnerColor, palette.running, `${tag}: official running workspace spinner stays running blue`);

    // Official session glyphs: running blue spinner, waiting cyan Clock, new-result green dot.
    const runningRow = await sessionRow(page, '运行中会话').evaluate((row) => {
      const spinner = row.querySelector('[data-activity-indicator="true"]');
      return { spinner: row.querySelectorAll('[data-activity-indicator="true"]').length, color: spinner ? getComputedStyle(spinner).borderTopColor : null };
    });
    assert.equal(runningRow.spinner, 1);
    assert.equal(runningRow.color, palette.running, `${tag}: running session spinner stays running blue`);
    const waitingVisual = await readSessionVisual(page, '等待中会话');
    assert.ok(waitingVisual.icons.includes('Clock'));
    assert.equal(waitingVisual.clockColor, palette.waiting, `${tag}: waiting session Clock stays calm cyan`);
    const unreadRow = await sessionRow(page, '有新结果会话').evaluate((row) => {
      const dot = row.querySelector('[data-testid="session-new-result-dot"]');
      return { dots: row.querySelectorAll('[data-testid="session-new-result-dot"]').length, background: dot ? getComputedStyle(dot).backgroundColor : null };
    });
    assert.equal(unreadRow.dots, 1);
    assert.equal(unreadRow.background, palette.success, `${tag}: needs_review green dot uses unified statusSuccess`);

    // Rename primary "保存" stays accent-filled.
    await page.getByRole('button', { name: '会话操作 运行中会话', exact: true }).click();
    await page.getByRole('menuitem', { name: '重命名', exact: true }).click();
    const renameInput = page.getByRole('textbox', { name: '重命名会话', exact: true });
    await renameInput.waitFor({ state: 'visible' });
    await renameInput.fill('运行中会话（已改名）');
    const save = page.getByRole('button', { name: '保存', exact: true });
    await save.waitFor({ state: 'visible' });
    const saveStyle = await save.evaluate((node) => { const s = getComputedStyle(node); const t = node.querySelector('span'); return { background: s.backgroundColor, borderColor: s.borderTopColor, color: getComputedStyle(t).color }; });
    assert.equal(saveStyle.background, palette.accent, `${tag}: rename 保存 primary button keeps its accent fill`);
    assert.equal(saveStyle.borderColor, palette.accent);
    assert.equal(saveStyle.color, palette.accentForeground, `${tag}: rename 保存 keeps accentForeground label`);
    await renameInput.press('Escape');
    await page.getByRole('button', { name: '保存', exact: true }).waitFor({ state: 'detached' });

    // Archive danger button stays red.
    await page.getByRole('button', { name: '工作区操作 运行工作区', exact: true }).click();
    await page.getByRole('menuitem', { name: '归档工作区', exact: true }).click();
    const archive = page.getByRole('button', { name: '归档', exact: true });
    await archive.waitFor({ state: 'visible' });
    const archiveStyle = await archive.evaluate((node) => { const s = getComputedStyle(node); const t = node.querySelector('span'); return { background: s.backgroundColor, borderColor: s.borderTopColor, color: getComputedStyle(t).color }; });
    assert.equal(archiveStyle.background, palette.danger, `${tag}: archive danger button keeps statusDanger red fill`);
    assert.equal(archiveStyle.borderColor, palette.danger);
    assert.equal(archiveStyle.color, palette.accentForeground, `${tag}: archive danger button keeps its contrasting label`);
    assert.deepEqual(errors, [], `${tag}: no page errors in semantic colour flow`);
    await page.close();
  }
});

// ---------------------------------------------------------------------------
// R73 / dispatch 186 — compact micro-fold idle row (▸ N 个空闲 / ▾ 收起空闲).
// R50 / dispatch 186 — sidebar pending user choices roll up as official orange
// needs_input from the complete PaseoAgent metadata snapshot.
// ---------------------------------------------------------------------------
const R73_ICON_SLOT = 'workspace-show-idle-glyph';

/**
 * R73: toggling the micro-fold row inserts/removes idle session rows above it,
 * sliding the toggle out from under the clicked pointer. Chromium emits the
 * synthetic pointerleave/mouseleave only on a later rendering frame, after
 * React has already committed the expanded layout in its hover/press paint.
 * Park the pointer away and wait two frames before reading resting colours so
 * a fast/headless frame schedule can never sample the in-flight hover state.
 */
const parkPointerForIdleToggleRest = async (page) => {
  await page.mouse.move(1, 1);
  await settleFrames(page);
};

const readR73Toggle = (page, ariaLabel, visibleText) => page.evaluate(({ ariaLabel, visibleText, slotTestId }) => {
  const buttons = [...document.querySelectorAll('[role="button"]')];
  const toggle = buttons.find((node) => node.getAttribute('aria-label') === ariaLabel);
  if (!toggle) return null;
  const box = (element) => {
    if (!element) return null;
    const r = element.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, centerX: r.left + r.width / 2, centerY: r.top + r.height / 2 };
  };
  const block = toggle.closest('[data-testid="workspace-session-block"]');
  const guide = block?.querySelector('[data-testid="workspace-session-guide"]');
  const slot = toggle.querySelector(`[data-testid="${slotTestId}"]`);
  const icon = slot?.querySelector('[data-icon]');
  const spans = [...toggle.querySelectorAll('span')];
  const text = spans.find((span) => !span.hasAttribute('data-icon') && span.textContent === visibleText);
  const toggleStyle = getComputedStyle(toggle);
  const iconStyle = icon ? getComputedStyle(icon) : null;
  const textStyle = text ? getComputedStyle(text) : null;
  const sessions = block
    ? [...block.querySelectorAll('[role="button"]')].filter((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开会话 '))
    : [];
  const sessionRows = sessions.map((row) => {
    const status = row.firstElementChild;
    const visual = status?.firstElementChild;
    const title = [...row.querySelectorAll('span')].find((span) => !span.hasAttribute('data-icon') && span.textContent === (row.getAttribute('aria-label') ?? '').slice('打开会话 '.length).split('，')[0]);
    return { aria: row.getAttribute('aria-label'), outer: box(row.parentElement), press: box(row), slot: box(status), visual: box(visual), title: box(title) };
  });
  const workspaceButtons = buttons.filter((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开工作区 '));
  const ownerWorkspace = block ? workspaceButtons.find((node) => node.parentElement.nextElementSibling === block) : null;
  const nextTop = block
    ? Math.min(...workspaceButtons.map((node) => node.parentElement.getBoundingClientRect().top).filter((top) => top > block.getBoundingClientRect().bottom - 0.5))
    : null;
  const frame = document.querySelector('[data-testid="sidebar-view-frame"]');
  return {
    toggle: { rect: box(toggle), aria: toggle.getAttribute('aria-label'), expandedAttr: toggle.getAttribute('aria-expanded'), background: toggleStyle.backgroundColor, borderWidth: toggleStyle.borderTopWidth, borderColor: toggleStyle.borderTopColor, gap: toggleStyle.gap, paddingLeft: toggleStyle.paddingLeft, paddingRight: toggleStyle.paddingRight, minHeight: toggleStyle.minHeight },
    slot: box(slot),
    icon: icon ? { ...box(icon), name: icon.getAttribute('data-icon'), color: iconStyle.color, size: Number.parseFloat(icon.getAttribute('data-icon-size')) } : null,
    text: text ? { ...box(text), content: text.textContent, color: textStyle.color, fontSize: Number.parseFloat(textStyle.fontSize), fontWeight: textStyle.fontWeight, lineHeight: Number.parseFloat(textStyle.lineHeight), scrollWidth: text.scrollWidth, clientWidth: text.clientWidth } : null,
    visibleAll: spans.map((span) => span.textContent),
    sessions: sessionRows,
    workspaceVisual: box(ownerWorkspace?.firstElementChild),
    guide: box(guide),
    guideColor: guide ? getComputedStyle(guide).backgroundColor : null,
    block: box(block),
    gap: nextTop !== null ? nextTop - block.getBoundingClientRect().bottom : null,
    frame: frame ? { ...box(frame), scrollWidth: frame.scrollWidth, clientWidth: frame.clientWidth } : null,
    document: { scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, bodyScrollWidth: document.body.scrollWidth, innerWidth: window.innerWidth },
  };
}, { ariaLabel, visibleText, slotTestId: R73_ICON_SLOT });

test('R73 compact idle row: ▸ N 个空闲 / ▾ 收起空闲 tight row aligns the chevron slot and text with the session icon/title columns, stays small muted grey, keeps touch target and zero overflow (1280/390 × light/dark)', { timeout: 360000 }, async () => {
  for (const entry of [
    { width: 1280, height: 900, theme: 'light', tag: '1280-light' },
    { width: 1280, height: 900, theme: 'dark', tag: '1280-dark' },
    { width: 390, height: 844, theme: 'light', tag: '390-light' },
    { width: 390, height: 844, theme: 'dark', tag: '390-dark' },
  ]) {
    const tag = entry.tag;
    const palette = R70_PALETTES[entry.theme];
    const now = Date.now();
    const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
    const project = makeProject('p-r73', '设备项目');
    const mixed = makeWorkspace(project, 'w-r73-mixed', 'running', { title: '混合工作区', lastPromptAt: iso(0) });
    const allIdle = makeWorkspace(project, 'w-r73-idle', 'done', { title: '全空闲工作区', lastPromptAt: iso(40) });
    const tail = makeWorkspace(project, 'w-r73-tail', 'done', { title: '后续工作区', lastPromptAt: iso(50) });
    const agents = [
      makeAgent(mixed, 'r73-run', { title: '运行中的会话', status: 'running', lastActivityAt: iso(0) }),
      makeAgent(mixed, 'r73-attn', { title: '有新结果的会话', status: 'idle', requiresAttention: true, attentionReason: 'finished', lastActivityAt: iso(1) }),
      makeAgent(mixed, 'r73-idle-a', { title: '空闲一', status: 'idle', lastActivityAt: iso(10) }),
      makeAgent(mixed, 'r73-idle-b', { title: '空闲二', status: 'closed', lastActivityAt: iso(20) }),
      makeAgent(mixed, 'r73-idle-c', { title: '空闲三', status: 'idle', lastActivityAt: iso(30) }),
      makeAgent(allIdle, 'r73-device-a', { title: '巡检空闲一', status: 'idle', lastActivityAt: iso(41) }),
      makeAgent(allIdle, 'r73-device-b', { title: '巡检空闲二', status: 'idle', lastActivityAt: iso(42) }),
    ];
    const { page, errors } = await openPage({ width: entry.width, height: entry.height }, { hasTouch: entry.width === 390 });
    await applyTheme(page, entry.theme);
    if (entry.width === 1280) await setFrameWidth(page, 1280);
    await seedAndMount(page, {
      prefs: defaultPrefs({ viewMode: 'host', expandedWorkspaceSessions: [mixed.ref.key] }),
      data: { hosts: [{ serverId: 'h1', label: '公司-pc', status: 'online' }], projects: [project], workspaces: [mixed, allIdle, tail], agents },
    });
    await sessionRow(page, '运行中的会话').waitFor({ state: 'visible' });
    await page.getByRole('button', { name: '展开 3 个空闲会话', exact: true }).waitFor({ state: 'visible' });

    // Retired wording is gone from the DOM and accessible names.
    assert.equal(await page.getByText(/查看全部|另有 \d+ 个空闲未列出|全部空闲/).count(), 0, `${tag}: no legacy 查看全部/static notice wording remains`);
    assert.equal(await page.locator('[role="button"][aria-label*="查看全部"]').count(), 0, `${tag}: no accessible name mentions 查看全部`);
    assert.equal(await page.getByRole('button', { name: '查看全部 (3 个空闲)', exact: true }).count(), 0);
    assert.deepEqual(await sessionTitlesInOrder(page), ['运行中的会话', '有新结果的会话'], `${tag}: default expanded lists only non-idle rows before the micro-fold row`);

    const collapsedToggle = page.getByRole('button', { name: '展开 3 个空闲会话', exact: true });
    assert.equal(await collapsedToggle.count(), 1);
    assert.equal(await collapsedToggle.isDisabled(), false, `${tag}: touch/click target is enabled`);
    assert.equal(await page.getByText('3 个空闲', { exact: true }).count(), 1, `${tag}: visible copy is exactly "3 个空闲"`);
    let geo = await readR73Toggle(page, '展开 3 个空闲会话', '3 个空闲');
    assert.ok(geo?.toggle && geo?.slot && geo?.icon && geo?.text, `${tag}: collapsed micro-fold row paints glyph slot, chevron and text`);
    assert.equal(geo.toggle.aria, '展开 3 个空闲会话', `${tag}: collapsed accessible name carries action + full count`);
    assert.equal(geo.toggle.expandedAttr, 'false', `${tag}: aria-expanded=false while collapsed`);
    assert.equal(geo.text.content, '3 个空闲', `${tag}: compact visible wording without 查看全部`);
    assert.deepEqual(geo.visibleAll.filter((text) => text && text.trim()), ['3 个空闲'], `${tag}: only the compact text is rendered inside the button`);
    assert.equal(geo.icon.name, 'ChevronRight', `${tag}: collapsed ▸ uses ChevronRight`);
    assert.equal(geo.icon.color, palette.muted, `${tag}: chevron is secondary muted grey at rest`);
    assert.equal(geo.text.color, palette.muted, `${tag}: label is soft muted grey at rest`);
    assert.equal(geo.text.fontWeight, '400', `${tag}: regular weight, never bold`);
    assert.ok(geo.icon.size <= 12, `${tag}: chevron is compact (${geo.icon.size}px)`);
    assert.equal(geo.toggle.background, palette.transparent, `${tag}: resting row is transparent, no bright/green block`);
    assert.equal(geo.toggle.borderWidth, '0px', `${tag}: no frame around the quiet row`);
    for (const forbidden of [palette.accent, palette.warning, palette.danger, palette.running, palette.waiting]) {
      assert.notEqual(geo.icon.color, forbidden, `${tag}: chevron never borrows bright semantic/accent colour`);
      assert.notEqual(geo.text.color, forbidden, `${tag}: label never borrows bright semantic/accent colour`);
    }

    // Geometry: glyph slot shares the session status column; text shares the title column.
    const firstRow = geo.sessions[0];
    const secondRow = geo.sessions[1];
    assert.ok(firstRow?.slot && secondRow?.slot, `${tag}: session rows measured`);
    assert.ok(Math.abs(geo.slot.width - firstRow.slot.width) <= 0.01, `${tag}: chevron slot width equals rowGlyphBoxSize (${geo.slot.width} vs ${firstRow.slot.width})`);
    assert.ok(Math.abs(geo.slot.height - firstRow.slot.height) <= 0.01, `${tag}: chevron slot height equals rowGlyphBoxSize`);
    assert.ok(Math.abs(geo.slot.width - 17) <= 0.01, `${tag}: default scale slot is 17px (round(16 * 14/13))`);
    for (const row of [firstRow, secondRow]) {
      assert.ok(Math.abs(geo.slot.left - row.slot.left) <= 0.5, `${tag}: chevron slot left edge aligns with ${row.aria} status icon slot (${geo.slot.left} vs ${row.slot.left})`);
      assert.ok(Math.abs(geo.slot.centerX - row.slot.centerX) <= 0.5, `${tag}: chevron slot center aligns with ${row.aria} status icon column`);
      assert.ok(Math.abs(geo.icon.centerX - row.visual.centerX) <= 0.5, `${tag}: painted chevron center aligns with painted status glyph center (${geo.icon.centerX} vs ${row.visual.centerX})`);
      assert.ok(Math.abs(geo.text.left - row.title.left) <= 0.75, `${tag}: label starts on the session title column (${geo.text.left} vs ${row.title.left})`);
    }
    // R160: coarse uses the compact 18px arrow slot + 6px spacing (10 outer + 18 + 6 = 34); fine pointers keep 10 + 28 = 38.
    const expectedPaddingLeft = entry.width === 390 ? 34 : 38;
    assert.ok(Math.abs(Number.parseFloat(geo.toggle.paddingLeft) - expectedPaddingLeft) <= 0.01, `${tag}: same top-level paddingLeft (${expectedPaddingLeft}px) as session rows (${geo.toggle.paddingLeft})`);
    assert.equal(geo.toggle.gap, entry.width === 390 ? '6px' : '7px', `${tag}: same compact glyph-to-text gap as session rows (6px coarse / 7px fine)`);
    assert.ok(Math.abs(geo.text.fontSize - 11) <= 0.1, `${tag}: compact text renders at 11px at default host scale (smaller than the 13px session title)`);
    assert.ok(geo.text.fontSize < 13, `${tag}: label is one size smaller than session titles`);
    assert.ok(geo.text.lineHeight <= 15.1, `${tag}: compact line height (${geo.text.lineHeight})`);

    // Vertical rhythm: tighter desktop row, mobile keeps a real 44px touch target.
    if (entry.width === 390) assert.ok(geo.toggle.rect.height >= 44, `${tag}: coarse pointer keeps >=44px readable/clickable touch target (${geo.toggle.rect.height})`);
    else {
      assert.ok(geo.toggle.rect.height >= 23.5 && geo.toggle.rect.height <= 24.5, `${tag}: desktop micro-fold row tightens to 24px instead of the old 28px text button (${geo.toggle.rect.height})`);
      assert.ok(geo.toggle.rect.height < 28, `${tag}: desktop row is tighter than a normal row`);
      assert.ok(Math.abs(geo.sessions.at(-1).outer.bottom - geo.toggle.rect.top) <= 0.5, `${tag}: no added blank band between the last session row and the micro-fold row (${geo.sessions.at(-1).outer.bottom} vs ${geo.toggle.rect.top})`);
      assert.ok(geo.text.top - geo.toggle.rect.top <= 5, `${tag}: desktop text sits tightly inside the 24px row (${geo.text.top - geo.toggle.rect.top}px above)`);
    }
    assert.ok(geo.toggle.rect.top >= geo.sessions.at(-1).outer.bottom - 0.5, `${tag}: micro-fold row follows the last listed session`);
    assert.ok(geo.guide && geo.guide.width === 1, `${tag}: 1px guide stays in the arrow column`);
    assert.ok(geo.toggle.rect.top >= geo.guide.top - 0.75 && geo.toggle.rect.bottom <= geo.guide.bottom + 0.75, `${tag}: guide covers the micro-fold row`);
    assert.ok(Math.abs(geo.guide.bottom - geo.block.bottom) <= 0.75, `${tag}: guide reaches expanded block bottom`);
    assert.equal(geo.guideColor, palette.border, `${tag}: guide keeps neutral border token`);
    assert.ok(geo.gap >= 4 && geo.gap <= 10, `${tag}: 6px block-end gap preserved (${geo.gap})`);
    assert.ok(geo.toggle.rect.right <= geo.frame.right + 0.5, `${tag}: toggle stays inside the sidebar frame`);
    assert.ok(geo.text.scrollWidth <= Math.ceil(geo.text.clientWidth) + 1, `${tag}: compact label is never clipped/overflowing`);
    assert.ok(geo.frame.scrollWidth <= geo.frame.clientWidth + 1, `${tag}: sidebar has no horizontal overflow`);
    assert.ok(geo.document.scrollWidth <= geo.document.innerWidth + 1, `${tag}: document has no horizontal overflow`);
    await shot(page, `r73-${tag}-collapsed.png`);

    // Quiet hover/press feedback stays neutral (surface2 wash + foreground lift), never accent.
    await collapsedToggle.hover();
    await settleFrames(page);
    let hovered = await readR73Toggle(page, '展开 3 个空闲会话', '3 个空闲');
    assert.equal(hovered.toggle.background, palette.surface2, `${tag}: hovering adds only a faint neutral surface2 wash`);
    assert.equal(hovered.text.color, palette.foreground, `${tag}: hover gently lifts text to foreground`);
    assert.equal(hovered.icon.color, palette.foreground, `${tag}: hover gently lifts chevron to foreground`);
    assert.equal(hovered.toggle.rect.left, geo.toggle.rect.left, `${tag}: hover never moves the row`);
    assert.equal(hovered.toggle.rect.height, geo.toggle.rect.height);
    await page.mouse.move(1, 1);
    await settleFrames(page);
    let restored = await readR73Toggle(page, '展开 3 个空闲会话', '3 个空闲');
    assert.equal(restored.toggle.background, palette.transparent, `${tag}: leaving restores transparent rest state`);
    assert.equal(restored.text.color, palette.muted);
    assert.equal(restored.icon.color, palette.muted);

    // Real click expands idle rows: ▾ + 收起空闲, same slot/text geometry.
    await collapsedToggle.click();
    await parkPointerForIdleToggleRest(page);
    await sessionRow(page, '空闲三').waitFor({ state: 'visible' });
    const expandedToggle = page.getByRole('button', { name: '收起 3 个空闲会话', exact: true });
    await expandedToggle.waitFor({ state: 'visible' });
    assert.equal(await page.getByText('收起空闲', { exact: true }).count(), 1, `${tag}: expanded visible copy is exactly 收起空闲`);
    assert.equal(await page.getByRole('button', { name: '收起空闲', exact: true }).count(), 0, `${tag}: accessible name keeps the count and action`);
    geo = await readR73Toggle(page, '收起 3 个空闲会话', '收起空闲');
    assert.equal(geo.toggle.expandedAttr, 'true', `${tag}: aria-expanded=true while expanded`);
    assert.equal(geo.text.content, '收起空闲');
    assert.equal(geo.text.color, palette.muted, `${tag}: expanded label returns to muted grey`);
    assert.equal(geo.icon.name, 'ChevronDown', `${tag}: expanded ▾ uses ChevronDown`);
    assert.equal(geo.icon.color, palette.muted, `${tag}: expanded chevron is muted grey, never bright/green`);
    assert.equal(geo.icon.size, restored.icon.size, `${tag}: same compact chevron glyph size in both states`);
    assert.equal(geo.text.fontSize, restored.text.fontSize, `${tag}: same compact font size in both states`);
    assert.equal(geo.toggle.rect.height, restored.toggle.rect.height, `${tag}: same row height in both states`);
    assert.ok(Math.abs(geo.slot.left - restored.slot.left) <= 0.01 && Math.abs(geo.slot.centerX - restored.slot.centerX) <= 0.01, `${tag}: glyph slot does not jump between ▸ and ▾`);
    assert.equal(geo.sessions.length, 5, `${tag}: all five rows incl three idle rows are listed`);
    assert.deepEqual(geo.sessions.map((row) => row.aria.split('，')[0]), ['打开会话 运行中的会话', '打开会话 有新结果的会话', '打开会话 空闲一', '打开会话 空闲二', '打开会话 空闲三']);
    for (const row of geo.sessions) {
      assert.ok(Math.abs(geo.slot.left - row.slot.left) <= 0.5, `${tag}: expanded chevron slot stays aligned with ${row.aria}`);
      assert.ok(Math.abs(geo.icon.centerX - row.visual.centerX) <= 0.5, `${tag}: expanded chevron visually centers on status glyph column`);
      assert.ok(Math.abs(geo.text.left - row.title.left) <= 0.75, `${tag}: expanded label stays on the title column`);
    }
    assert.ok(geo.toggle.rect.top >= geo.guide.top - 0.75 && geo.toggle.rect.bottom <= geo.guide.bottom + 0.75, `${tag}: guide spans through expanded micro-fold row`);
    assert.ok(Math.abs(geo.guide.bottom - geo.block.bottom) <= 0.75);
    assert.ok(geo.toggle.rect.right <= geo.frame.right + 0.5 && geo.frame.scrollWidth <= geo.frame.clientWidth + 1, `${tag}: expanded row causes no horizontal overflow`);
    assert.ok(geo.text.scrollWidth <= Math.ceil(geo.text.clientWidth) + 1);
    await shot(page, `r73-${tag}-expanded.png`);

    // Real click collapses idle again: back to ▸ + N 个空闲.
    await expandedToggle.click();
    await parkPointerForIdleToggleRest(page);
    await sessionRow(page, '空闲三').waitFor({ state: 'detached' });
    await page.getByRole('button', { name: '展开 3 个空闲会话', exact: true }).waitFor({ state: 'visible' });
    const back = await readR73Toggle(page, '展开 3 个空闲会话', '3 个空闲');
    assert.equal(back.icon.name, 'ChevronRight');
    assert.equal(back.toggle.expandedAttr, 'false');
    assert.equal(back.text.content, '3 个空闲');
    assert.ok(Math.abs(back.slot.left - restored.slot.left) <= 0.01);

    // All-idle workspace uses the identical compact micro-fold row and alignment.
    await page.getByRole('button', { name: '展开会话 全空闲工作区', exact: true }).click();
    const idleCollapsed = page.getByRole('button', { name: '展开 2 个空闲会话', exact: true });
    await idleCollapsed.waitFor({ state: 'visible' });
    assert.equal(await page.getByText('2 个空闲', { exact: true }).count(), 1, `${tag}: all-idle collapsed copy is "2 个空闲"`);
    assert.equal(await sessionRow(page, '巡检空闲一').count(), 0, `${tag}: expanding all-idle workspace still lists no done rows before the explicit toggle`);
    let idleGeo = await readR73Toggle(page, '展开 2 个空闲会话', '2 个空闲');
    assert.ok(idleGeo?.workspaceVisual && idleGeo.slot, `${tag}: all-idle owner workspace glyph measured`);
    assert.equal(idleGeo.icon.name, 'ChevronRight');
    assert.equal(idleGeo.icon.color, palette.muted);
    assert.equal(idleGeo.text.color, palette.muted);
    assert.equal(idleGeo.text.content, '2 个空闲');
    assert.ok(Math.abs(idleGeo.slot.left - idleGeo.workspaceVisual.left) <= 0.5, `${tag}: all-idle chevron slot left aligns with the workspace status glyph column (${idleGeo.slot.left} vs ${idleGeo.workspaceVisual.left})`);
    assert.ok(Math.abs(idleGeo.icon.centerX - idleGeo.workspaceVisual.centerX) <= 0.5, `${tag}: all-idle chevron center aligns with workspace/session status glyph column`);
    assert.ok(Math.abs(idleGeo.slot.width - geo.slot.width) <= 0.01, `${tag}: all-idle glyph slot uses the same rowGlyphBoxSize`);
    assert.ok(Math.abs(idleGeo.slot.left - geo.slot.left) <= 0.5, `${tag}: all-idle and mixed workspaces share identical slot x`);
    assert.ok(Math.abs(idleGeo.text.left - geo.text.left) <= 0.5, `${tag}: all-idle and mixed workspaces share identical text x`);
    assert.equal(idleGeo.text.fontSize, geo.text.fontSize, `${tag}: all-idle uses the same smaller font`);
    assert.equal(idleGeo.toggle.rect.height, geo.toggle.rect.height, `${tag}: all-idle uses the same compact height`);
    assert.equal(idleGeo.toggle.background, palette.transparent);
    assert.equal(idleGeo.toggle.expandedAttr, 'false');
    assert.equal(idleGeo.sessions.length, 0, `${tag}: no session rows render in the all-idle block before click`);
    assert.ok(idleGeo.guide && idleGeo.toggle.rect.top >= idleGeo.guide.top - 0.75 && idleGeo.toggle.rect.bottom <= idleGeo.guide.bottom + 0.75, `${tag}: guide covers all-idle micro-fold row`);
    assert.ok(Math.abs(idleGeo.guide.bottom - idleGeo.block.bottom) <= 0.75);
    assert.ok(idleGeo.toggle.rect.right <= idleGeo.frame.right + 0.5 && idleGeo.frame.scrollWidth <= idleGeo.frame.clientWidth + 1, `${tag}: all-idle row no horizontal overflow`);
    await shot(page, `r73-${tag}-all-idle-collapsed.png`);

    await idleCollapsed.click();
    await parkPointerForIdleToggleRest(page);
    await sessionRow(page, '巡检空闲二').waitFor({ state: 'visible' });
    await page.getByRole('button', { name: '收起 2 个空闲会话', exact: true }).waitFor({ state: 'visible' });
    assert.equal(await page.getByText('收起空闲', { exact: true }).count(), 1, `${tag}: all-idle expanded shows the single compact 收起空闲 copy`);
    idleGeo = await readR73Toggle(page, '收起 2 个空闲会话', '收起空闲');
    assert.equal(idleGeo.icon.name, 'ChevronDown');
    assert.equal(idleGeo.icon.color, palette.muted);
    assert.equal(idleGeo.text.color, palette.muted);
    assert.equal(idleGeo.sessions.length, 2, `${tag}: all-idle explicit expansion reveals its two official done rows`);
    assert.deepEqual(idleGeo.sessions.map((row) => row.aria.split('，')[0]), ['打开会话 巡检空闲一', '打开会话 巡检空闲二']);
    for (const row of idleGeo.sessions) {
      assert.ok(Math.abs(idleGeo.slot.left - row.slot.left) <= 0.5, `${tag}: all-idle expanded chevron slot aligns with idle row status glyph slot`);
      assert.ok(Math.abs(idleGeo.icon.centerX - row.visual.centerX) <= 0.5, `${tag}: all-idle expanded chevron center aligns with idle status glyph center`);
      assert.ok(Math.abs(idleGeo.text.left - row.title.left) <= 0.75, `${tag}: all-idle expanded label aligns with idle row title column`);
    }
    assert.ok(idleGeo.toggle.rect.top >= idleGeo.guide.top - 0.75 && idleGeo.toggle.rect.bottom <= idleGeo.guide.bottom + 0.75, `${tag}: all-idle guide spans revealed idle rows and micro-fold row`);
    assert.ok(Math.abs(idleGeo.guide.bottom - idleGeo.block.bottom) <= 0.75);
    assert.ok(idleGeo.toggle.rect.right <= idleGeo.frame.right + 0.5 && idleGeo.frame.scrollWidth <= idleGeo.frame.clientWidth + 1, `${tag}: all-idle expanded no horizontal overflow`);
    await shot(page, `r73-${tag}-all-idle-expanded.png`);
    await page.getByRole('button', { name: '收起 2 个空闲会话', exact: true }).click();
    await parkPointerForIdleToggleRest(page);
    await sessionRow(page, '巡检空闲二').waitFor({ state: 'detached' });
    await idleCollapsed.waitFor({ state: 'visible' });
    assert.equal(await page.getByText('2 个空闲', { exact: true }).count(), 1);
    assert.deepEqual(errors, [], `${tag}: no page errors across R73 flow`);
    await page.close();
  }
});

const R50_CHOICES_KEY = 'session-workbench-choices';

function r50ChoicesDoc({ expiresAt, archivedAt = null, submission = null, resolved = null, cardId = 'card-1', extraCards = {}, agentId = 'ignored-by-sidebar' } = {}) {
  return {
    version: 1,
    agentId,
    nextSeq: 3,
    archivedAt,
    updatedAt: Date.now(),
    cards: {
      [cardId]: {
        cardId,
        inputKey: '确认下一步',
        title: '确认下一步',
        mode: 'multi',
        allowNote: false,
        groups: [],
        items: [{ id: 'yes', label: '继续' }],
        actions: [{ id: 'submit', label: '提交', kind: 'primary', submitsSelections: true }],
        createdAt: Date.now() - 1000,
        expiresAt,
        submission,
        resolved,
      },
      ...extraCards,
    },
  };
}
function r50PendingMeta(expiresAt, overrides = {}, agentId = 'ignored-by-sidebar') {
  return { [R50_CHOICES_KEY]: r50ChoicesDoc({ expiresAt, ...overrides, agentId }) };
}

const readR50WorkspaceVisual = (page, title) => page.evaluate(({ title }) => {
  const buttons = [...document.querySelectorAll('[role="button"]')];
  const button = buttons.find((node) => (node.getAttribute('aria-label') ?? '').startsWith(`打开工作区 ${title}，`));
  if (!button) return null;
  const slot = button.firstElementChild;
  const icon = slot?.querySelector('[data-icon]');
  const spinner = slot?.querySelector('[data-activity-indicator="true"]');
  const badge = button.parentElement?.querySelector('[data-testid="workspace-session-count"]');
  const spans = badge ? [...badge.querySelectorAll('span')] : [];
  return {
    aria: button.getAttribute('aria-label') ?? '',
    glyph: icon ? icon.getAttribute('data-icon') : null,
    glyphColor: icon ? getComputedStyle(icon).color : null,
    spinner: Boolean(spinner),
    spinnerColor: spinner ? getComputedStyle(spinner).borderTopColor : null,
    countText: spans.map((span) => span.textContent).join(''),
    countColors: spans.map((span) => getComputedStyle(span).color),
    rowBackground: getComputedStyle(button.parentElement).backgroundColor,
  };
}, { title });

const readR50HeaderVisual = (page, ariaPrefix, testId) => page.evaluate(({ ariaPrefix, testId }) => {
  const button = [...document.querySelectorAll('[role="button"]')].find((node) => (node.getAttribute('aria-label') ?? '').startsWith(ariaPrefix));
  if (!button) return null;
  const badge = button.querySelector(`[data-testid="${testId}"]`);
  const spans = badge ? [...badge.querySelectorAll('span')] : [];
  const alert = button.querySelector('[data-icon="AlertCircle"]');
  const spinner = button.querySelector('[data-activity-indicator="true"]');
  return {
    aria: button.getAttribute('aria-label') ?? '',
    text: spans.map((span) => span.textContent).join(''),
    colors: spans.map((span) => getComputedStyle(span).color),
    alertColor: alert ? getComputedStyle(alert).color : null,
    spinnerColor: spinner ? getComputedStyle(spinner).borderTopColor : null,
  };
}, { ariaPrefix, testId });

const readR50StatusSections = (page) => page.evaluate(() => [...document.querySelectorAll('[role="button"]')]
  .filter((node) => (node.getAttribute('aria-label') ?? '').startsWith('切换状态 '))
  .map((header) => {
    const aria = header.getAttribute('aria-label') ?? '';
    const label = aria.slice('切换状态 '.length).split('，')[0];
    const outer = header.parentElement;
    const container = outer.children[1];
    const badge = header.querySelector('[data-testid="status-count"]');
    const spans = badge ? [...badge.querySelectorAll('span')] : [];
    const alert = header.querySelector('[data-icon="AlertCircle"]');
    const spinner = header.querySelector('[data-activity-indicator="true"]');
    const titles = container
      ? [...container.querySelectorAll('[role="button"]')]
        .filter((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开工作区 '))
        .map((node) => node.getAttribute('aria-label').slice('打开工作区 '.length).split('，')[0])
      : [];
    return {
      label,
      aria,
      text: spans.map((span) => span.textContent).join(''),
      colors: spans.map((span) => getComputedStyle(span).color),
      alertColor: alert ? getComputedStyle(alert).color : null,
      spinnerColor: spinner ? getComputedStyle(spinner).borderTopColor : null,
      titles,
    };
  }));

test('R50 pending choices: top-level running/waiting/attention/done/failed sessions pending choices all promote to orange needs_input across session rows, workspace glyph/count, pinned/project/host headers and status grouping/sorting (1280/390 × light/dark)', { timeout: 360000 }, async () => {
  for (const entry of [
    { width: 1280, height: 900, theme: 'light', tag: '1280-light' },
    { width: 1280, height: 900, theme: 'dark', tag: '1280-dark' },
    { width: 390, height: 844, theme: 'light', tag: '390-light' },
    { width: 390, height: 844, theme: 'dark', tag: '390-dark' },
  ]) {
    const tag = entry.tag;
    const palette = R70_PALETTES[entry.theme];
    const warning = entry.theme === 'dark' ? 'rgb(245, 158, 11)' : 'rgb(217, 119, 6)';
    assert.equal(palette.warning, warning);
    const now = Date.now();
    const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
    const expiresAt = now + 3_600_000;
    const project = makeProject('p-r50', '待确认项目');
    // Native host indicators deliberately differ from needs_input; every pending top-level session must still promote the workspace.
    const wsRunning = makeWorkspace(project, 'w-r50-running', 'running', { title: '运行待确认', lastPromptAt: iso(10) });
    const wsWaiting = makeWorkspace(project, 'w-r50-waiting', 'waiting', { title: '等待待确认', lastPromptAt: iso(20) });
    const wsAttention = makeWorkspace(project, 'w-r50-attention', 'attention', { title: '待查看待确认', lastPromptAt: iso(30) });
    const wsDone = makeWorkspace(project, 'w-r50-done', 'done', { title: '完成待确认', lastPromptAt: iso(40) });
    const wsFailed = makeWorkspace(project, 'w-r50-failed', 'failed', { title: '出错待确认', lastPromptAt: iso(50) });
    const wsPinned = makeWorkspace(project, 'w-r50-pinned', 'attention', { title: '置顶待确认', pinnedAt: iso(0), lastPromptAt: iso(0) });
    const wsControl = makeWorkspace(project, 'w-r50-control', 'running', { title: '对照运行中', lastPromptAt: iso(1) });
    const pendingSpecs = [
      [wsRunning, 'run-pending', '运行中待确认会话', { status: 'running', lastActivityAt: iso(1) }],
      [wsWaiting, 'wait-pending', '等待中待确认会话', { status: 'idle', waitingOn: 2, lastActivityAt: iso(2) }],
      [wsAttention, 'attn-pending', '待查看待确认会话', { status: 'idle', requiresAttention: true, attentionReason: 'finished', lastActivityAt: iso(3) }],
      [wsDone, 'done-pending', '空闲中待确认会话', { status: 'idle', lastActivityAt: iso(4) }],
      [wsFailed, 'failed-pending', '出错中待确认会话', { status: 'error', requiresAttention: true, attentionReason: 'error', lastActivityAt: iso(5) }],
      [wsPinned, 'pinned-pending', '置顶待确认会话', { status: 'idle', requiresAttention: true, attentionReason: 'finished', lastActivityAt: iso(6) }],
    ];
    const agents = pendingSpecs.map(([workspace, id, title, patch]) => makeAgent(workspace, id, { title, ...patch, metadata: r50PendingMeta(expiresAt, {}, id) }));
    agents.push(makeAgent(wsControl, 'control-running', { title: '对照运行会话', status: 'running', lastActivityAt: iso(0) }));
    const data = {
      hosts: [{ serverId: 'h1', label: '公司-pc', status: 'online' }],
      projects: [project],
      workspaces: [wsRunning, wsWaiting, wsAttention, wsDone, wsFailed, wsPinned, wsControl],
      agents,
    };
    const { page, errors } = await openPage({ width: entry.width, height: entry.height }, { hasTouch: entry.width === 390 });
    await applyTheme(page, entry.theme);
    if (entry.width === 1280) await setFrameWidth(page, 1280);
    await seedAndMount(page, { prefs: defaultPrefs({ viewMode: 'host' }), data });
    // Complete subscription arrives asynchronously; wait for the final promoted workspace aria.
    await page.getByRole('button', { name: /^打开工作区 运行待确认，待确认，1 个活跃，共 1 个会话$/ }).waitFor({ state: 'visible' });

    // Folded workspaces: every pending workspace icon/count is orange even though the host indicator stayed native.
    for (const [workspace, , , patch] of pendingSpecs) {
      const title = workspace.title;
      const visual = await readR50WorkspaceVisual(page, title);
      assert.ok(visual, `${tag} ${title}: workspace row rendered while folded`);
      assert.equal(visual.aria, `打开工作区 ${title}，待确认，1 个活跃，共 1 个会话`, `${tag} ${title}: folded workspace announces unified needs_confirm and active count`);
      assert.equal(visual.glyph, 'AlertCircle', `${tag} ${title}: folded workspace glyph upgrades from native ${workspace.indicator} to warning needs_input`);
      assert.equal(visual.glyphColor, warning, `${tag} ${title}: folded workspace glyph is orange`);
      assert.equal(visual.spinner, false, `${tag} ${title}: native running/done glyph is replaced, not layered`);
      assert.equal(visual.countText, '1/1', `${tag} ${title}: pending session is active of one visible top-level session`);
      assert.equal(visual.countColors[0], warning, `${tag} ${title}: workspace count numerator is orange`);
      assert.equal(visual.countColors[1], palette.muted, `${tag} ${title}: denominator stays muted`);
      if (workspace.indicator === 'done') assert.ok(visual.rowBackground !== palette.transparent, `${tag} ${title}: promoted workspace row carries the subtle status tint`);
      void patch;
    }
    const controlFolded = await readR50WorkspaceVisual(page, '对照运行中');
    assert.equal(controlFolded.aria, '打开工作区 对照运行中，运行中，1 个活跃，共 1 个会话', `${tag}: control workspace without pending choices stays native running`);
    assert.equal(controlFolded.spinner, true, `${tag}: control keeps its native running spinner`);
    assert.equal(controlFolded.spinnerColor, palette.running, `${tag}: control keeps running blue`);
    assert.equal(controlFolded.glyph, null, `${tag}: control never shows warning glyph`);
    assert.equal(controlFolded.countText, '1/1');
    assert.equal(controlFolded.countColors[0], palette.running, `${tag}: control count stays blue`);

    // Sorting: running-first uses effective indicators, so every pending workspace (even native done with old activity) outranks the newer native running control.
    const foldedOrder = await page.evaluate(() => [...document.querySelectorAll('[role="button"][aria-label^="打开工作区 "]')].map((node) => node.getAttribute('aria-label').slice('打开工作区 '.length).split('，')[0]));
    const uniqueOrder = [...new Set(foldedOrder)];
    assert.equal(uniqueOrder[0], '置顶待确认', `${tag}: pinned section leads the list`);
    assert.equal(uniqueOrder.at(-1), '对照运行中', `${tag}: only the native running control trails all promoted workspaces despite being the most recent non-pinned workspace`);
    for (const [workspace] of pendingSpecs) assert.ok(uniqueOrder.indexOf(workspace.title) < uniqueOrder.indexOf('对照运行中'), `${tag} ${workspace.title}: pending workspace sorts before native running control`);
    assert.equal(foldedOrder.filter((title) => title === '置顶待确认').length, 2, `${tag}: pinned workspace renders in pinned section and project copy`);

    // Pinned/project/host header counts all roll up the same orange needs_input lead.
    const pinnedHeader = await readR50HeaderVisual(page, '切换置顶分组', 'pinned-count');
    assert.equal(pinnedHeader.text, '1/1', `${tag}: pinned header sums its promoted workspace`);
    assert.equal(pinnedHeader.colors[0], warning, `${tag}: pinned header active numerator orange`);
    const projectHeader = await readR50HeaderVisual(page, '切换项目 待确认项目，', 'project-count');
    assert.equal(projectHeader.text, '7/7', `${tag}: project header sums six promoted + one native running active sessions`);
    assert.equal(projectHeader.colors[0], warning, `${tag}: project count numerator orange`);
    assert.equal(projectHeader.alertColor, warning, `${tag}: project header glyph upgrades to orange needs_input when a member workspace leads with needs_input`);
    const hostHeader = await readR50HeaderVisual(page, '主机 公司-pc，', 'host-count');
    assert.equal(hostHeader.text, '7/7', `${tag}: host header sums all top-level sessions`);
    assert.equal(hostHeader.colors[0], warning, `${tag}: host count numerator orange`);
    await shot(page, `r50-${tag}-folded-workspaces.png`);

    // Expand every workspace through real arrow clicks.
    for (const title of ['运行待确认', '等待待确认', '待查看待确认', '完成待确认', '出错待确认', '置顶待确认', '对照运行中']) {
      const arrow = page.getByRole('button', { name: `展开会话 ${title}`, exact: true }).first();
      await arrow.click();
      await page.getByRole('button', { name: `折叠会话 ${title}`, exact: true }).first().waitFor({ state: 'visible' });
    }
    // Native done workspace becomes listed automatically because its only session is effectively needs_input.
    for (const [, , sessionTitle] of pendingSpecs) {
      await page.getByRole('button', { name: new RegExp(`^打开会话 ${sessionTitle}，待确认，`) }).first().waitFor({ state: 'visible' });
    }
    for (const [workspace, , sessionTitle, patch] of pendingSpecs) {
      const visual = await readSessionVisual(page, sessionTitle);
      assert.ok(visual.aria.startsWith(`打开会话 ${sessionTitle}，待确认，`), `${tag} ${sessionTitle}: accessible status is unified orange needs_confirm 待确认 (${visual.aria})`);
      assert.ok(visual.icons.includes('AlertCircle'), `${tag} ${sessionTitle}: warning icon rendered`);
      assert.equal(visual.alertColor, warning, `${tag} ${sessionTitle}: session icon is orange from native ${patch.status}${patch.waitingOn ? ` waitingOn=${patch.waitingOn}` : ''}`);
      assert.equal(visual.spinner, 0, `${tag} ${sessionTitle}: promoted row no longer uses spinner`);
      assert.equal(visual.dots, 0, `${tag} ${sessionTitle}: promoted row no longer uses unread dot`);
      assert.equal(visual.icons.includes('Circle'), false, `${tag} ${sessionTitle}: promoted native done row no longer uses idle circle`);
      const count = await workspaceRowCount(page, workspace.title);
      assert.equal(count?.text, '1/1', `${tag} ${workspace.title}: expanded pending workspace stays 1 active / 1 total`);
      assert.equal(count?.spans[0].color, warning, `${tag} ${workspace.title}: expanded pending workspace numerator stays orange`);
      assert.ok(count?.aria.includes('，待确认，'), `${tag} ${workspace.title}: expanded workspace aria stays unified needs_confirm`);
    }
    const controlSession = await readSessionVisual(page, '对照运行会话');
    assert.ok(controlSession.aria.startsWith('打开会话 对照运行会话，运行中，'));
    assert.equal(controlSession.spinner, 1, `${tag}: control session keeps its real running spinner`);
    assert.equal(controlSession.alertColor, null);
    assert.equal(controlSession.spinnerColor, palette.running);
    assert.equal(controlSession.icons.includes('AlertCircle'), false);
    const pinnedSessionCount = await page.locator('[role="button"][aria-label^="打开会话 置顶待确认会话，待确认，"]').count();
    assert.equal(pinnedSessionCount, 2, `${tag}: pinned promoted session renders orange in both pinned and project copies`);
    await shot(page, `r50-${tag}-expanded-sessions.png`);

    // Status view: grouping and header glyph/count use the effective indicator.
    await page.getByRole('button', { name: '按状态', exact: true }).click();
    await page.getByRole('button', { name: /^切换状态 待确认，/ }).waitFor({ state: 'visible' });
    const sections = await readR50StatusSections(page);
    assert.deepEqual(sections.map((section) => section.label), ['待确认', '运行中'], `${tag}: pending workspaces move from every underlying state into the unified needs_confirm group; only native running control stays in 运行中`);
    assert.deepEqual(sections[0].titles.slice().sort(), ['完成待确认', '待查看待确认', '等待待确认', '出错待确认', '运行待确认'].sort(), `${tag}: all five non-pinned pending workspaces are grouped under needs_input regardless of native indicator`);
    assert.ok(!sections[0].titles.includes('置顶待确认') && !sections[0].titles.includes('对照运行中'), `${tag}: pinned section is separate and control is not promoted`);
    assert.equal(sections[0].alertColor, warning, `${tag}: needs_input status header glyph is orange`);
    assert.equal(sections[0].text, '5/5', `${tag}: needs_input status header sums the five promoted workspace sessions`);
    assert.equal(sections[0].colors[0], warning, `${tag}: needs_input status header count orange`);
    assert.deepEqual(sections[1].titles, ['对照运行中'], `${tag}: running status group holds only the native running control`);
    assert.equal(sections[1].spinnerColor, palette.running, `${tag}: running status header keeps native blue spinner`);
    assert.equal(sections[1].text, '1/1');
    assert.equal(sections[1].colors[0], palette.running, `${tag}: running status header count stays blue`);
    const statusPinned = await readR50HeaderVisual(page, '切换置顶分组', 'pinned-count');
    assert.equal(statusPinned.text, '1/1', `${tag}: pinned header still rolls up orange in status view`);
    assert.equal(statusPinned.colors[0], warning);
    const statusPinnedWorkspace = await readR50WorkspaceVisual(page, '置顶待确认');
    assert.equal(statusPinnedWorkspace.glyph, 'AlertCircle');
    assert.equal(statusPinnedWorkspace.glyphColor, warning, `${tag}: pinned workspace row stays orange in status view`);
    const frameOverflow = await page.evaluate(() => {
      const frame = document.querySelector('[data-testid="sidebar-view-frame"]');
      return { frameScroll: frame.scrollWidth, frameClient: frame.clientWidth, docScroll: document.documentElement.scrollWidth, innerWidth: window.innerWidth };
    });
    assert.ok(frameOverflow.frameScroll <= frameOverflow.frameClient + 1, `${tag}: status view has no horizontal overflow`);
    assert.ok(frameOverflow.docScroll <= frameOverflow.innerWidth + 1, `${tag}: document has no horizontal overflow`);
    await shot(page, `r50-${tag}-status-view.png`);
    assert.deepEqual(errors, [], `${tag}: no page errors in R50 pending choices flow`);
    await page.close();
  }
});

test('R50 pending choices lifecycle: live agent_update submission (sendFailed:true), resolved withdrawal and immediate/auto expiry restore the exact official state; earliest expiry timer alone leaves orange with no new update/RPC; pending child sessions never pollute; corrupt metadata degrades safely', { timeout: 90000 }, async () => {
  const warning = 'rgb(217, 119, 6)';
  const runningColor = 'rgb(37, 99, 235)';
  const now = Date.now();
  const iso = (msAgo) => new Date(now - msAgo).toISOString();
  const expiresA = now + 6500;
  const project = makeProject('p-r50-dyn', '动态确认项目');
  const wsRun = makeWorkspace(project, 'w-dyn-run', 'running', { title: '动态运行工作区', lastPromptAt: iso(0) });
  const wsDone = makeWorkspace(project, 'w-dyn-done', 'done', { title: '动态完成工作区', lastPromptAt: iso(1000) });
  const wsChildOnly = makeWorkspace(project, 'w-dyn-child', 'done', { title: '仅子会话工作区', lastPromptAt: iso(2000) });
  const wsControl = makeWorkspace(project, 'w-dyn-control', 'running', { title: '宿主对照工作区', lastPromptAt: iso(3000) });
  const sessionA = (metadata = r50PendingMeta(expiresA, {}, 'dyn-a')) => makeAgent(wsRun, 'dyn-a', { title: '运行待确认', status: 'running', lastActivityAt: iso(0), metadata });
  const sessionB = (metadata) => makeAgent(wsDone, 'dyn-b', { title: '完成待确认', status: 'idle', lastActivityAt: iso(10), metadata });
  const childC = makeAgent(wsRun, 'dyn-c', { title: '同区子会话待确认', status: 'running', parentAgent: agentRefFor('h1', 'dyn-a'), lastActivityAt: iso(1), metadata: r50PendingMeta(now + 3_600_000, {}, 'dyn-c') });
  const childD = makeAgent(wsChildOnly, 'dyn-d', { title: '孤立子会话待确认', status: 'running', parentAgent: agentRefFor('h1', 'dyn-a'), lastActivityAt: iso(2), metadata: r50PendingMeta(now + 3_600_000, {}, 'dyn-d') });
  const controlE = makeAgent(wsControl, 'dyn-e', { title: '宿主运行会话', status: 'running', lastActivityAt: iso(0) });
  const data = {
    hosts: [{ serverId: 'h1', label: '公司-pc', status: 'online' }],
    projects: [project],
    workspaces: [wsRun, wsDone, wsChildOnly, wsControl],
    agents: [sessionA(), sessionB(r50PendingMeta(now + 3_600_000, {}, 'dyn-b')), childC, childD, controlE],
  };
  const { page, errors } = await openPage({ width: 1280, height: 900 });
  await applyTheme(page, 'light');
  await setFrameWidth(page, 1280);
  await seedAndMount(page, { prefs: defaultPrefs({ viewMode: 'host', expandedWorkspaceSessions: [wsRun.ref.key, wsDone.ref.key, wsControl.ref.key] }), data });
  await page.getByRole('button', { name: /^打开会话 运行待确认，待确认，/ }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: /^打开会话 完成待确认，待确认，/ }).waitFor({ state: 'visible' });
  await page.waitForFunction(() => [...document.querySelectorAll('[role="button"]')].some((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开工作区 动态运行工作区，待确认，')));
  const seedAgents = (agents) => page.evaluate((next) => window.fixture.seed({ agents: next }), agents);
  const agentApiCalls = () => page.evaluate(() => window.fixture.agentApi.calls.length);
  const apiCallsAtStart = await agentApiCalls();
  const assertNoChildPollution = async (stage) => {
    assert.equal(await sessionRow(page, '同区子会话待确认').count(), 0, `${stage}: pending child in same workspace is never listed`);
    assert.equal(await sessionRow(page, '孤立子会话待确认').count(), 0, `${stage}: pending only-child is never listed`);
    assert.equal(await page.getByText('同区子会话待确认', { exact: true }).count(), 0, `${stage}: child title absent from DOM`);
    assert.equal(await page.getByText('孤立子会话待确认', { exact: true }).count(), 0, `${stage}: orphan child title absent from DOM`);
    assert.equal(await workspaceRowCount(page, '仅子会话工作区'), null, `${stage}: workspace with only a pending child has no badge`);
    assert.equal(await page.getByRole('button', { name: '展开会话 仅子会话工作区', exact: true }).count(), 0, `${stage}: pending-only-child workspace gets no arrow`);
    const childOnlyWorkspace = await readR50WorkspaceVisual(page, '仅子会话工作区');
    assert.equal(childOnlyWorkspace.glyph, 'Check', `${stage}: only-child workspace keeps its native done check glyph`);
    assert.notEqual(childOnlyWorkspace.glyph, 'AlertCircle', `${stage}: only-child workspace never upgrades to warning glyph`);
    assert.equal(childOnlyWorkspace.aria, '打开工作区 仅子会话工作区，已完成', `${stage}: only-child workspace keeps native done semantics`);
    const runWorkspace = await readR50WorkspaceVisual(page, '动态运行工作区');
    assert.equal(runWorkspace.countText, '1/1', `${stage}: pending child is not counted in its parent workspace denominator or numerator`);
    assert.equal(runWorkspace.glyph, 'AlertCircle', `${stage}: parent workspace is orange only because its top-level running session is pending`);
    assert.equal(runWorkspace.glyphColor, warning);
    const runRow = await readSessionVisual(page, '运行待确认');
    assert.ok(runRow.aria.startsWith('打开会话 运行待确认，待确认，'));
    assert.equal(runRow.alertColor, warning);
    const controlWs = await readR50WorkspaceVisual(page, '宿主对照工作区');
    assert.equal(controlWs.glyph, null, `${stage}: control workspace with running child pending stays native running`);
    assert.equal(controlWs.spinner, true);
    assert.equal(controlWs.countText, '1/1', `${stage}: control workspace counts only its top-level running session`);
    assert.equal(controlWs.countColors[0], runningColor);
  };
  await assertNoChildPollution('initial');

  // B pending native done → submitted with sendFailed:true is NOT awaiting confirmation anymore → native done restored immediately.
  const sentFailedMeta = r50PendingMeta(now + 3_600_000, { submission: { action: 'submit', selectedIds: ['yes'], messageId: 'msg-failed', submittedAt: Date.now(), sendFailed: true } }, 'dyn-b');
  await seedAgents([sessionA(), sessionB(sentFailedMeta), childC, childD, controlE]);
  await page.waitForFunction(() => ![...document.querySelectorAll('[role="button"]')].some((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开会话 完成待确认，待确认，')));
  assert.equal(await sessionRow(page, '完成待确认').count(), 0, 'submitted sendFailed:true card no longer counts as pending; native done row hides again in default list');
  let doneWs = await readR50WorkspaceVisual(page, '动态完成工作区');
  assert.ok(doneWs.aria.startsWith('打开工作区 动态完成工作区，已完成，0 个活跃，共 1 个会话'), `submission restores native done workspace: ${doneWs.aria}`);
  assert.equal(doneWs.glyph, 'Check', 'restored native done workspace shows its native check glyph again');
  assert.notEqual(doneWs.glyph, 'AlertCircle', 'restored native done workspace no longer shows warning');
  assert.equal(doneWs.countText, '1', 'restored native done workspace shows grey total only');
  assert.equal(doneWs.countColors[0], 'rgb(113, 113, 122)');
  let doneHeader = await readR50HeaderVisual(page, '切换项目 动态确认项目，', 'project-count');
  assert.equal(doneHeader.alertColor, warning, 'A still pending keeps project orange even after B clears');
  assert.equal(doneHeader.text, '2/3', 'A running + control E running active; B native done idle; pending children are excluded from the top-level total');

  // Pending again via live update → orange returns; resolved withdrawal clears to native done immediately.
  await seedAgents([sessionA(), sessionB(r50PendingMeta(now + 3_600_000, {}, 'dyn-b')), childC, childD, controlE]);
  await page.getByRole('button', { name: /^打开会话 完成待确认，待确认，/ }).waitFor({ state: 'visible' });
  doneWs = await readR50WorkspaceVisual(page, '动态完成工作区');
  assert.equal(doneWs.glyph, 'AlertCircle');
  assert.equal(doneWs.glyphColor, warning);
  const withdrawnMeta = r50PendingMeta(now + 3_600_000, { resolved: { at: Date.now(), reason: 'withdrawn' } }, 'dyn-b');
  await seedAgents([sessionA(), sessionB(withdrawnMeta), childC, childD, controlE]);
  await page.waitForFunction(() => ![...document.querySelectorAll('[role="button"]')].some((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开会话 完成待确认，待确认，')));
  assert.equal(await sessionRow(page, '完成待确认').count(), 0, 'resolved/withdrawn card clears immediately');
  doneWs = await readR50WorkspaceVisual(page, '动态完成工作区');
  assert.ok(doneWs.aria.startsWith('打开工作区 动态完成工作区，已完成，0 个活跃，共 1 个会话'));
  assert.equal(doneWs.glyph, 'Check');
  assert.equal(doneWs.countText, '1');

  // Pending again then an update whose only card already has expiresAt <= now clears immediately.
  await seedAgents([sessionA(), sessionB(r50PendingMeta(now + 3_600_000, {}, 'dyn-b')), childC, childD, controlE]);
  await page.getByRole('button', { name: /^打开会话 完成待确认，待确认，/ }).waitFor({ state: 'visible' });
  await seedAgents([sessionA(), sessionB(r50PendingMeta(Date.now() - 1, {}, 'dyn-b')), childC, childD, controlE]);
  await page.waitForFunction(() => ![...document.querySelectorAll('[role="button"]')].some((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开会话 完成待确认，待确认，')));
  doneWs = await readR50WorkspaceVisual(page, '动态完成工作区');
  assert.ok(doneWs.aria.startsWith('打开工作区 动态完成工作区，已完成，0 个活跃，共 1 个会话'), 'expiresAt <= now clears immediately on update');
  assert.equal(doneWs.glyph, 'Check');
  assert.equal(doneWs.countText, '1');

  // Corrupt metadata on a native running session degrades to its official running state without crashing.
  const corruptE = { ...controlE, metadata: { [R50_CHOICES_KEY]: { archivedAt: null, cards: { broken: [null, 7, 'x'], maybe: { expiresAt: 'tomorrow', submission: null, resolved: null } } } } };
  await seedAgents([sessionA(), sessionB(r50PendingMeta(Date.now() - 1, {}, 'dyn-b')), childC, childD, corruptE]);
  await page.getByRole('button', { name: /^打开会话 宿主运行会话，运行中，/ }).waitFor({ state: 'visible' });
  const corruptControl = await readSessionVisual(page, '宿主运行会话');
  assert.equal(corruptControl.icons.includes('AlertCircle'), false, 'corrupt metadata on control never promotes');
  assert.equal(corruptControl.spinner, 1, 'control remains official running');
  assert.equal(corruptControl.spinnerColor, runningColor);
  assert.equal((await readR50WorkspaceVisual(page, '宿主对照工作区')).glyphColor === warning, false);
  await seedAgents([sessionA(), sessionB(r50PendingMeta(Date.now() - 1, {}, 'dyn-b')), childC, childD, controlE]);

  // A is the only pending session left; it must auto-expire by the directory single timer with no new agent_update or API call.
  await assertNoChildPollution('before-auto-expiry');
  const beforeWait = {
    revision: await page.evaluate(() => window.fixture.revision),
    apiCalls: await agentApiCalls(),
    subscriptions: await page.evaluate(() => window.fixture.agentApi.subscriptions.length),
  };
  const projectBefore = await readR50HeaderVisual(page, '切换项目 动态确认项目，', 'project-count');
  assert.equal(projectBefore.alertColor, warning);
  await page.waitForFunction(() => [...document.querySelectorAll('[role="button"]')].some((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开会话 运行待确认，运行中，')), null, { timeout: 15000 });
  const elapsedAtExpiry = Date.now();
  assert.ok(elapsedAtExpiry >= expiresA - 50, `auto-expiry did not happen before expiresAt (${elapsedAtExpiry - expiresA}ms offset)`);
  const afterWait = {
    revision: await page.evaluate(() => window.fixture.revision),
    apiCalls: await agentApiCalls(),
    subscriptions: await page.evaluate(() => window.fixture.agentApi.subscriptions.length),
  };
  assert.deepEqual(afterWait, beforeWait, 'expiry timer alone re-rendered the sidebar: no agent_update, no extra list/subscription RPC, no polling');
  assert.equal(apiCallsAtStart + (afterWait.apiCalls - apiCallsAtStart), afterWait.apiCalls);
  const restoredA = await readSessionVisual(page, '运行待确认');
  assert.ok(restoredA.aria.startsWith('打开会话 运行待确认，运行中，'), `expired pending choices restore official running aria: ${restoredA.aria}`);
  assert.equal(restoredA.alertColor, null, 'orange warning glyph gone');
  assert.equal(restoredA.icons.includes('AlertCircle'), false);
  assert.equal(restoredA.spinner, 1, 'native running spinner restored');
  assert.equal(restoredA.spinnerColor, runningColor, 'native running blue restored');
  const restoredRunWs = await readR50WorkspaceVisual(page, '动态运行工作区');
  assert.ok(restoredRunWs.aria.startsWith('打开工作区 动态运行工作区，运行中，1 个活跃，共 1 个会话'), `workspace restores native running status: ${restoredRunWs.aria}`);
  assert.equal(restoredRunWs.glyph, null, 'workspace warning glyph auto-removed at expiry');
  assert.equal(restoredRunWs.spinner, true, 'workspace native running spinner restored');
  assert.equal(restoredRunWs.spinnerColor, runningColor);
  assert.equal(restoredRunWs.countColors[0], runningColor, 'workspace count color auto-returns to running blue');
  const projectAfter = await readR50HeaderVisual(page, '切换项目 动态确认项目，', 'project-count');
  assert.equal(projectAfter.alertColor, null, 'project header warning glyph auto-removed when last pending session expires');
  assert.equal(projectAfter.colors[0], runningColor, 'project count color returns to running blue (A + E running)');
  assert.equal(projectAfter.text, '2/3', 'project sums A running + E running active of A+B+E top-level sessions = 3');
  const hostAfter = await readR50HeaderVisual(page, '主机 公司-pc，', 'host-count');
  assert.equal(hostAfter.colors[0], runningColor);
  assert.equal(hostAfter.text, '2/3', 'host sums top-level A running, E running active of A+B+E = 3; pending children excluded');
  await page.getByRole('button', { name: '按状态', exact: true }).click();
  await page.getByRole('button', { name: /^切换状态 运行中，/ }).waitFor({ state: 'visible' });
  const restoredSections = await readR50StatusSections(page);
  assert.deepEqual(restoredSections.map((section) => [section.label, section.titles]), [['运行中', ['动态运行工作区', '宿主对照工作区']], ['已完成', ['动态完成工作区', '仅子会话工作区']]], 'status grouping returns to official buckets after auto-expiry (the child-only workspace is a native done card with zero sessions, never promoted)');
  assert.equal(restoredSections[0].alertColor, null, 'running status header no longer warning');
  assert.equal(restoredSections[0].spinnerColor, runningColor);
  assert.equal(restoredSections[1].alertColor, null, 'done status header neutral');
  await shot(page, 'r50-dynamic-auto-expired.png');
  assert.deepEqual(errors, [], 'no page errors across dynamic R50 lifecycle');
  await page.close();
});

// RWS-01 (dispatch 207-B): the complete directory subscription can degrade
// while the light useAgents projection keeps updating. The browser double now
// separates those two real host channels so the worst-case ordering is
// reproducible: retained complete snapshot is stale, light row is newer or new.
test('RWS-01 degraded directory: a newer light submission/resolution clears orange even though the retained complete snapshot still looks pending', { timeout: 60000 }, async () => {
  const warning = 'rgb(217, 119, 6)';
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  const staleAt = iso(now - 60_000);
  const freshAt = iso(now - 1_000);
  const project = makeProject('p-rws01-a', '降级恢复项目');
  const ws = makeWorkspace(project, 'w-rws01-a', 'running', { title: '降级恢复工作区', lastPromptAt: iso(now - 120_000) });
  const pendingMeta = r50PendingMeta(now + 3_600_000, {}, 'rws01-a');
  const completeA = makeAgent(ws, 'rws01-a', {
    title: '降级恢复会话', status: 'running', updatedAt: staleAt, lastActivityAt: staleAt, metadata: pendingMeta,
  });
  const submittedMeta = r50PendingMeta(now + 3_600_000, {
    submission: { action: 'submit', selectedIds: ['yes'], messageId: 'msg-rws01', submittedAt: now, sendFailed: true },
  }, 'rws01-a');
  const lightSubmitted = { ...completeA, updatedAt: freshAt, lastActivityAt: freshAt, metadata: submittedMeta };
  const { page, errors } = await openPage({ width: 1280, height: 900 });
  await applyTheme(page, 'light');
  await setFrameWidth(page, 1280);
  await seedAndMount(page, {
    prefs: defaultPrefs({ viewMode: 'host', expandedWorkspaceSessions: [ws.ref.key] }),
    data: {
      hosts: [{ serverId: 'h1', label: '公司-pc', status: 'online' }],
      projects: [project],
      workspaces: [ws],
      agents: [{ ...completeA }],
      // The complete directory deliberately stays on the old pending snapshot.
      fullAgents: [completeA],
    },
  });
  await page.getByRole('button', { name: /^打开会话 降级恢复会话，待确认，/ }).waitFor({ state: 'visible' });
  let wsVisual = await readR50WorkspaceVisual(page, '降级恢复工作区');
  assert.equal(wsVisual.glyph, 'AlertCircle');
  assert.equal(wsVisual.glyphColor, warning);

  // Complete directory degrades: live subscription errors, retained snapshot stays old, retries fail.
  await page.evaluate(() => window.fixture.failFullAgents());
  await page.waitForFunction(() => window.fixture.agentApi.subscriptions.every((record) => record.released));
  const degraded = await page.evaluate(() => ({
    error: window.fixture.fullAgentsError,
    completeMetadata: window.fixture.fullAgents[0].metadata['session-workbench-choices'].cards['card-1'].submission,
  }));
  assert.ok(degraded.error, 'complete directory is in degraded/retry state');
  assert.equal(degraded.completeMetadata, null, 'retained complete snapshot still has the old unsubmitted pending card');

  // Only the light projection advances with the real host metadata after submit (sendFailed:true).
  await page.evaluate((agents) => window.fixture.updateLightAgents(agents), [lightSubmitted]);
  await page.waitForFunction(() => [...document.querySelectorAll('[role="button"]')].some((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开会话 降级恢复会话，运行中，')), null, { timeout: 4000 });
  assert.equal(await page.getByRole('button', { name: /^打开会话 降级恢复会话，待确认，/ }).count(), 0, 'stale complete pending metadata must never re-promote an already submitted light row');
  const restored = await readSessionVisual(page, '降级恢复会话');
  assert.ok(restored.aria.startsWith('打开会话 降级恢复会话，运行中，'), `restored native running aria: ${restored.aria}`);
  assert.equal(restored.alertColor, null, 'orange warning glyph is gone after the light submission');
  assert.equal(restored.icons.includes('AlertCircle'), false);
  assert.equal(restored.spinner, 1, 'native running spinner is restored');
  wsVisual = await readR50WorkspaceVisual(page, '降级恢复工作区');
  assert.ok(wsVisual.aria.startsWith('打开工作区 降级恢复工作区，运行中，1 个活跃，共 1 个会话'), `workspace returns to native running: ${wsVisual.aria}`);
  assert.equal(wsVisual.glyph, null, 'workspace warning glyph is gone');
  assert.equal(wsVisual.spinner, true, 'workspace native running spinner is restored');
  assert.equal(wsVisual.glyphColor === warning, false);
  // The complete snapshot was never refreshed: only the shared authority decision changed the outcome.
  const stillDegraded = await page.evaluate(() => ({
    error: window.fixture.fullAgentsError,
    completeMetadata: window.fixture.fullAgents[0].metadata['session-workbench-choices'].cards['card-1'].submission,
  }));
  assert.deepEqual(stillDegraded, degraded, 'worst-case ordering is preserved: complete is still the retained old pending snapshot');
  assert.deepEqual(errors, [], 'no page errors in RWS-01 stale-complete recovery');
  await page.close();
});

test('RWS-01 degraded directory: a new pending card that exists only in the light projection lights orange and auto-expires by the single directory timer without any refreshed complete snapshot', { timeout: 60000 }, async () => {
  const warning = 'rgb(217, 119, 6)';
  const runningColor = 'rgb(37, 99, 235)';
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  const expiresAt = now + 6000;
  const project = makeProject('p-rws01-b', '降级新增项目');
  const ws = makeWorkspace(project, 'w-rws01-b', 'running', { title: '降级新增工作区', lastPromptAt: iso(now - 120_000) });
  const newPending = makeAgent(ws, 'rws01-new', {
    title: '降级新建待确认', status: 'running', updatedAt: iso(now - 500), lastActivityAt: iso(now - 500), metadata: r50PendingMeta(expiresAt, {}, 'rws01-new'),
  });
  const { page, errors } = await openPage({ width: 1280, height: 900 });
  await applyTheme(page, 'light');
  await setFrameWidth(page, 1280);
  await seedAndMount(page, {
    prefs: defaultPrefs({ viewMode: 'host', expandedWorkspaceSessions: [ws.ref.key] }),
    data: {
      hosts: [{ serverId: 'h1', label: '公司-pc', status: 'online' }],
      projects: [project],
      workspaces: [ws],
      agents: [],
      // The complete directory is empty and will stay stale/empty through the whole flow.
      fullAgents: [],
    },
  });
  await page.waitForFunction(() => window.fixture.agentApi.subscriptions.length === 1 && Boolean(window.fixture.agentApi.subscriptions[0].observer));
  await page.evaluate(() => window.fixture.failFullAgents());
  await page.waitForFunction(() => window.fixture.agentApi.subscriptions.every((record) => record.released));
  const before = await page.evaluate(() => ({
    error: window.fixture.fullAgentsError,
    subscriptions: window.fixture.agentApi.subscriptions.length,
    fullAgents: window.fixture.fullAgents.length,
  }));
  assert.ok(before.error);
  assert.equal(before.fullAgents, 0, 'complete directory never saw the new agent');

  // The light projection learns about a brand-new pending top-level session while complete is degraded.
  await page.evaluate((agents) => window.fixture.updateLightAgents(agents), [newPending]);
  await page.waitForFunction(() => [...document.querySelectorAll('[role="button"]')].some((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开会话 降级新建待确认，待确认，')), null, { timeout: 4000 });
  let pendingRow = await readSessionVisual(page, '降级新建待确认');
  assert.ok(pendingRow.aria.startsWith('打开会话 降级新建待确认，待确认，'), `light-only pending card is orange needs_confirm: ${pendingRow.aria}`);
  assert.equal(pendingRow.alertColor, warning, 'light-only pending card uses the official orange warning glyph');
  assert.equal(pendingRow.icons.includes('AlertCircle'), true);
  let wsVisual = await readR50WorkspaceVisual(page, '降级新增工作区');
  assert.ok(wsVisual.aria.startsWith('打开工作区 降级新增工作区，待确认，1 个活跃，共 1 个会话'), `workspace rolls up light-only pending: ${wsVisual.aria}`);
  assert.equal(wsVisual.glyph, 'AlertCircle');
  assert.equal(wsVisual.glyphColor, warning);

  // No complete snapshot/update ever arrives; the single directory timer must still expire the light summary.
  await page.waitForFunction(() => [...document.querySelectorAll('[role="button"]')].some((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开会话 降级新建待确认，运行中，')), null, { timeout: 15000 });
  const elapsedAtExpiry = Date.now();
  assert.ok(elapsedAtExpiry >= expiresAt - 50, `light-summary auto-expiry did not fire before expiresAt (${elapsedAtExpiry - expiresAt}ms offset)`);
  pendingRow = await readSessionVisual(page, '降级新建待确认');
  assert.ok(pendingRow.aria.startsWith('打开会话 降级新建待确认，运行中，'), `expired light-only pending restores native running: ${pendingRow.aria}`);
  assert.equal(pendingRow.alertColor, null, 'orange warning glyph is gone after light-summary expiry');
  assert.equal(pendingRow.icons.includes('AlertCircle'), false);
  assert.equal(pendingRow.spinner, 1, 'native running spinner is restored after expiry');
  assert.equal(pendingRow.spinnerColor, runningColor);
  wsVisual = await readR50WorkspaceVisual(page, '降级新增工作区');
  assert.ok(wsVisual.aria.startsWith('打开工作区 降级新增工作区，运行中，1 个活跃，共 1 个会话'), `workspace restores native running after light-summary expiry: ${wsVisual.aria}`);
  assert.equal(wsVisual.glyph, null);
  assert.equal(wsVisual.spinner, true);
  assert.equal(wsVisual.spinnerColor, runningColor);
  const after = await page.evaluate(() => ({
    error: window.fixture.fullAgentsError,
    subscriptions: window.fixture.agentApi.subscriptions.length,
    fullAgents: window.fixture.fullAgents.length,
  }));
  assert.ok(after.error, 'complete directory stayed degraded through the whole flow');
  assert.equal(after.fullAgents, 0, 'complete directory still never saw the agent');
  assert.equal(after.subscriptions, before.subscriptions, 'expiry timer alone never opened another complete subscription');
  assert.deepEqual(errors, [], 'no page errors in RWS-01 light-only pending lifecycle');
  await page.close();
});

// RWS-207-T01 (dispatch 215-A): a background top-level session hidden by the default
// `showBackgroundSessions=false` preference must still be tracked by the single expiry
// timer. The old wiring filtered hidden rows out of setLightStates, so the card expired
// untracked and stayed orange forever once "show background sessions" was switched on.
test('RWS-207-T01 degraded directory: a hidden background pending card expires while hidden and is revealed in its native running bucket, never stuck orange on the stale evaluation clock', { timeout: 60000 }, async () => {
  const warning = 'rgb(217, 119, 6)';
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  const expiresAt = now + 3000;
  const project = makeProject('p-rws207', '后台到期项目');
  const ws = makeWorkspace(project, 'w-rws207', 'running', { title: '后台到期工作区', lastPromptAt: iso(now - 120_000) });
  const hiddenPending = makeAgent(ws, 'rws207-bg', {
    title: '后台待确认', status: 'running', background: true,
    updatedAt: iso(now - 500), lastActivityAt: iso(now - 500),
    metadata: r50PendingMeta(expiresAt, {}, 'rws207-bg'),
  });
  const { page, errors } = await openPage({ width: 1280, height: 900 });
  await applyTheme(page, 'light');
  await setFrameWidth(page, 1280);
  await seedAndMount(page, {
    prefs: defaultPrefs({ viewMode: 'host', expandedWorkspaceSessions: [ws.ref.key], showBackgroundSessions: false }),
    data: {
      hosts: [{ serverId: 'h1', label: '公司-pc', status: 'online' }],
      projects: [project],
      workspaces: [ws],
      agents: [hiddenPending],
      // Complete directory never learns about the light-only background session and degrades.
      fullAgents: [],
    },
  });
  await page.waitForFunction(() => window.fixture.agentApi.subscriptions.length === 1 && Boolean(window.fixture.agentApi.subscriptions[0].observer));
  await page.evaluate(() => window.fixture.failFullAgents());
  await page.waitForFunction(() => window.fixture.agentApi.subscriptions.every((record) => record.released));
  assert.equal(await page.getByRole('button', { name: /^打开会话 后台待确认，/ }).count(), 0, 'the pending background row is hidden while the preference is off');
  // Real wall clock: wait until the hidden card is definitively expired.
  await page.waitForFunction((until) => Date.now() >= until, expiresAt + 400, { polling: 100, timeout: 15000 });

  // Reveal background sessions with the real settings switch. The directory timer already woke
  // while the row was hidden, so the very first visible render must use the refreshed clock.
  await mountSettings(page);
  const toggle = page.getByRole('switch', { name: '显示后台会话', exact: true });
  assert.equal(await toggle.getAttribute('aria-checked'), 'false');
  await toggle.click();
  await page.waitForFunction(() => window.fixture.settings.values.showBackgroundSessions === true);
  await page.getByRole('button', { name: /^打开会话 后台待确认，/ }).waitFor({ state: 'visible' });
  const revealed = await readSessionVisual(page, '后台待确认');
  assert.ok(revealed.aria.startsWith('打开会话 后台待确认，运行中，'), `revealed expired background card is native running on first sight: ${revealed.aria}`);
  assert.equal(revealed.alertColor, null, 'no stale orange warning glyph after reveal');
  assert.equal(revealed.icons.includes('AlertCircle'), false);
  assert.equal(revealed.spinner, 1, 'native running spinner is shown');
  // It stays settled: no later stale-orange regression or notification loop.
  await page.waitForTimeout(600);
  const settled = await readSessionVisual(page, '后台待确认');
  assert.ok(settled.aria.startsWith('打开会话 后台待确认，运行中，'), `remains native running: ${settled.aria}`);
  assert.equal(settled.alertColor, null);
  const state = await page.evaluate(() => ({
    error: window.fixture.fullAgentsError,
    fullAgents: window.fixture.fullAgents.length,
    subscriptions: window.fixture.agentApi.subscriptions.length,
  }));
  assert.ok(state.error, 'complete directory stayed degraded through reveal');
  assert.equal(state.fullAgents, 0, 'complete directory still never saw the background agent');
  assert.equal(state.subscriptions, 1, 'no extra complete subscription was opened');
  assert.notEqual(settled.alertColor, warning);
  await shot(page, 'rws207t01-hidden-background-expired-revealed.png');
  assert.deepEqual(errors, [], 'no page errors in RWS-207-T01 hidden background expiry flow');
  await page.close();
});

// R101 (dispatch 240-I): the host's OwnedSubscriptions survives a silent transport
// drop and re-delivers a fresh full snapshot to the SAME observer without error.
// The browser double's disconnectFullAgents()/reconnectFullAgents() reproduce
// that exact shape; the real sidebar must treat the second snapshot as a new
// authoritative baseline generation: re-paginate everything, let realtime
// updates/removes during pagination win over stale pages, keep the old DOM and
// complete states until the atomic commit, and delete absent sessions.
test('R101 silent reconnect: no-error re-delivery on the same subscription turns a realtime-touched running session idle, drops deleted/archived sessions, and a second reconnect rebuilds again', { timeout: 60000 }, async () => {
  const now = Date.now();
  const iso = (agoMs) => new Date(now - agoMs).toISOString();
  const t10 = iso(60_000);
  const t9 = iso(54_000);
  const t1 = iso(1_000);
  const project = makeProject('p-r101-a', '重连项目');
  const ws = makeWorkspace(project, 'w-r101-a', 'running', { title: '重连工作区', lastPromptAt: iso(120_000) });
  const s1 = makeAgent(ws, 'r101-s1', { title: '重连变空闲', status: 'running', updatedAt: t10, lastActivityAt: t10 });
  const s2 = makeAgent(ws, 'r101-s2', { title: '断线被归档', status: 'running', updatedAt: t10, lastActivityAt: t10 });
  const s3 = makeAgent(ws, 'r101-s3', { title: '重连保持运行', status: 'running', updatedAt: t10, lastActivityAt: t10 });
  const { page, errors } = await openPage({ width: 1280, height: 900 });
  await applyTheme(page, 'light');
  await setFrameWidth(page, 1280);
  await seedAndMount(page, {
    prefs: defaultPrefs({ viewMode: 'host', expandedWorkspaceSessions: [ws.ref.key] }),
    data: {
      hosts: [{ serverId: 'h1', label: '公司-pc', status: 'online' }],
      projects: [project],
      workspaces: [ws],
      agents: [{ ...s1 }, { ...s2 }, { ...s3 }],
      fullAgents: [{ ...s1 }, { ...s2 }, { ...s3 }],
    },
  });
  for (const title of ['重连变空闲', '断线被归档', '重连保持运行']) {
    await page.getByRole('button', { name: new RegExp(`^打开会话 ${title}，运行中，`) }).waitFor({ state: 'visible' });
  }
  await page.waitForFunction(() => window.fixture.agentApi.subscriptions.length === 1 && Boolean(window.fixture.agentApi.subscriptions[0].observer));
  const initialCalls = await page.evaluate(() => window.fixture.agentApi.calls.length);

  // Realtime upsert on the first connection: s1 enters the old generation's realtime id set.
  await page.evaluate((updatedAt) => {
    window.fixture.seed({
      fullAgents: window.fixture.fullAgents.map((agent) => agent.id === 'r101-s1' ? { ...agent, updatedAt, lastActivityAt: updatedAt } : agent),
    });
  }, t9);
  await page.getByRole('button', { name: /^打开会话 重连变空闲，运行中，/ }).waitFor({ state: 'visible' });
  const touched = await page.evaluate(() => window.fixture.fullAgents.find((agent) => agent.id === 'r101-s1').updatedAt);
  assert.equal(touched, t9, 's1 was delivered as a realtime upsert while the first subscription was live');

  // Transport silently drops (no error). During the outage s1 becomes idle, s2 is deleted from
  // the complete directory (light projection already reports it closed) and s3 stays running.
  const nextLight = [
    { ...s1, status: 'idle', updatedAt: t1, lastActivityAt: t1 },
    { ...s2, status: 'closed', updatedAt: t1, lastActivityAt: t1 },
    { ...s3, status: 'running', updatedAt: t1, lastActivityAt: t1 },
  ];
  const nextFull = [nextLight[0], nextLight[2]];
  const disconnected = await page.evaluate(({ light, full }) => {
    const f = window.fixture;
    f.disconnectFullAgents('h1');
    f.seed({ agents: light, fullAgents: full });
    return {
      disconnects: f.agentApi.subscriptions[0].disconnects,
      released: f.agentApi.released,
      subscriptions: f.agentApi.subscriptions.length,
    };
  }, { light: nextLight, full: nextFull });
  assert.deepEqual(disconnected, { disconnects: 1, released: 0, subscriptions: 1 }, 'the outage produced no error/release/new subscription');
  await page.waitForTimeout(80);
  // No observer.error was delivered: the retained complete snapshot is still treated as live/authoritative.
  await page.getByRole('button', { name: /^打开会话 重连变空闲，运行中，/ }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: /^打开会话 断线被归档，运行中，/ }).waitFor({ state: 'visible' });

  // OwnedSubscriptions.restore(): same subscription observer receives the fresh full snapshot.
  const reconnected = await page.evaluate(() => {
    const f = window.fixture;
    const count = f.reconnectFullAgents('h1');
    const record = f.agentApi.subscriptions[0];
    return {
      count,
      subscriptions: f.agentApi.subscriptions.length,
      released: f.agentApi.released,
      calls: f.agentApi.calls.length,
      snapshots: record.snapshots,
      reconnects: record.reconnects,
      recordReleased: record.released,
      subscriptionIdCount: record.subscriptionIds.length,
      distinctSubscriptionIds: new Set(record.subscriptionIds).size,
      rotatedSubscriptionId: record.subscriptionId === record.subscriptionIds[1] && record.subscriptionIds[0] !== record.subscriptionIds[1],
    };
  });
  assert.deepEqual(reconnected, { count: 1, subscriptions: 1, released: 0, calls: initialCalls, snapshots: 2, reconnects: 1, recordReleased: false, subscriptionIdCount: 2, distinctSubscriptionIds: 2, rotatedSubscriptionId: true }, 'the second snapshot reused the same live subscription while rotating the server subscription id; a single-page baseline needs no extra list call');
  await page.waitForFunction(() => ![...document.querySelectorAll('[role="button"]')].some((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开会话 重连变空闲，')), null, { timeout: 4000 });
  await page.waitForFunction(() => ![...document.querySelectorAll('[role="button"]')].some((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开会话 断线被归档，')), null, { timeout: 4000 });
  const kept = await readSessionVisual(page, '重连保持运行');
  assert.ok(kept.aria.startsWith('打开会话 重连保持运行，运行中，'), `the still-running session stays listed as official running: ${kept.aria}`);
  assert.equal(await page.getByRole('button', { name: /^打开会话 重连变空闲，/ }).count(), 0, 'idle official bucket removes the formerly realtime-touched running row');
  assert.equal(await page.getByRole('button', { name: /^打开会话 断线被归档，/ }).count(), 0, 'the deleted/archived session is not shown from a retained stale complete snapshot');
  const wsAfterFirst = await readR50WorkspaceVisual(page, '重连工作区');
  assert.ok(wsAfterFirst.aria.startsWith('打开工作区 重连工作区，运行中，1 个活跃，共 3 个会话'), `workspace summary reflects 1 running of 3: ${wsAfterFirst.aria}`);
  assert.equal(wsAfterFirst.countText, '1/3');

  // A second consecutive silent reconnect on the very same subscription.
  const s3Done = { ...s3, status: 'idle', updatedAt: t1, lastActivityAt: t1 };
  const s4Waiting = makeAgent(ws, 'r101-s4', { title: '二次重连新增等待', status: 'idle', waitingOn: 1, updatedAt: t1, lastActivityAt: t1 });
  const second = await page.evaluate(({ light, full }) => {
    const f = window.fixture;
    f.disconnectFullAgents('h1');
    f.seed({ agents: light, fullAgents: full });
    const count = f.reconnectFullAgents('h1');
    const record = f.agentApi.subscriptions[0];
    return {
      count,
      subscriptions: f.agentApi.subscriptions.length,
      released: f.agentApi.released,
      snapshots: record.snapshots,
      reconnects: record.reconnects,
      calls: f.agentApi.calls.length,
      subscriptionIdCount: record.subscriptionIds.length,
      distinctSubscriptionIds: new Set(record.subscriptionIds).size,
      rotatedSubscriptionId: record.subscriptionId === record.subscriptionIds[2] && record.subscriptionIds[2] !== record.subscriptionIds[1],
    };
  }, { light: [s3Done, s4Waiting], full: [{ ...s3Done }, { ...s4Waiting }] });
  assert.deepEqual(second, { count: 1, subscriptions: 1, released: 0, snapshots: 3, reconnects: 2, calls: initialCalls, subscriptionIdCount: 3, distinctSubscriptionIds: 3, rotatedSubscriptionId: true }, 'the second reconnect reused the same client subscription once more and rotated the server subscription id again');
  await page.getByRole('button', { name: /^打开会话 二次重连新增等待，等待中，/ }).waitFor({ state: 'visible', timeout: 4000 });
  await page.waitForFunction(() => ![...document.querySelectorAll('[role="button"]')].some((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开会话 重连保持运行，')), null, { timeout: 4000 });
  assert.equal(await page.getByRole('button', { name: /^打开会话 二次重连新增等待，等待中，/ }).count(), 1, 'the new waiting session comes from the second authoritative baseline (complete waitingOn>0; the reduced light idle row alone would be done)');
  assert.equal(await page.getByRole('button', { name: /^打开会话 重连保持运行，/ }).count(), 0, 's3 is done in the newest baseline');
  const wsAfterSecond = await readR50WorkspaceVisual(page, '重连工作区');
  assert.ok(wsAfterSecond.aria.startsWith('打开工作区 重连工作区，等待中，1 个活跃，共 2 个会话，另有 1 个空闲未列出'), `workspace summary after the second reconnect (unified waiting lead over done idle row): ${wsAfterSecond.aria}`);
  assert.equal(wsAfterSecond.countText, '1/2');
  assert.deepEqual(errors, [], 'no page errors across both silent reconnects');
  await page.close();
});

test('R101 silent reconnect: a multi-page baseline is re-fetched completely and replaces state atomically without flashing empty', { timeout: 60000 }, async () => {
  const now = Date.now();
  const iso = (agoMs) => new Date(now - agoMs).toISOString();
  const t10 = iso(60_000);
  const t1 = iso(1_000);
  const project = makeProject('p-r101-b', '分页重连项目');
  const ws = makeWorkspace(project, 'w-r101-b', 'running', { title: '分页重连工作区', lastPromptAt: iso(120_000) });
  const o1 = makeAgent(ws, 'r101-o1', { title: '旧等待会话一', status: 'idle', waitingOn: 2, updatedAt: t10, lastActivityAt: t10 });
  const o2 = makeAgent(ws, 'r101-o2', { title: '旧等待会话二', status: 'idle', waitingOn: 1, updatedAt: t10, lastActivityAt: t10 });
  const o3 = makeAgent(ws, 'r101-o3', { title: '旧运行会话', status: 'running', updatedAt: t10, lastActivityAt: t10 });
  const { page, errors } = await openPage({ width: 1280, height: 900 });
  await applyTheme(page, 'light');
  await setFrameWidth(page, 1280);
  await page.evaluate(() => { window.fixture.fullAgentsPageLimit = 2; });
  await seedAndMount(page, {
    prefs: defaultPrefs({ viewMode: 'host', expandedWorkspaceSessions: [ws.ref.key] }),
    data: {
      hosts: [{ serverId: 'h1', label: '公司-pc', status: 'online' }],
      projects: [project],
      workspaces: [ws],
      agents: [{ ...o1 }, { ...o2 }, { ...o3 }],
      fullAgents: [{ ...o1 }, { ...o2 }, { ...o3 }],
    },
  });
  // The two old idle rows can only be listed as official waiting through complete waitingOn data (page 1 + cursor page).
  await page.getByRole('button', { name: /^打开会话 旧等待会话一，等待中，/ }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: /^打开会话 旧等待会话二，等待中，/ }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: /^打开会话 旧运行会话，运行中，/ }).waitFor({ state: 'visible' });
  const initial = await page.evaluate(() => ({
    calls: window.fixture.agentApi.calls.map((call) => ({ subscribe: Boolean(call.options.subscribe), cursor: call.options.page?.cursor ?? null })),
    subscriptions: window.fixture.agentApi.subscriptions.length,
    released: window.fixture.agentApi.released,
  }));
  assert.equal(initial.calls.length, 2, 'initial multi-page baseline: subscribed first page + one plain updated_at keyset cursor page');
  assert.deepEqual(initial.calls.map((call) => call.subscribe), [true, false]);
  assert.equal(initial.calls[0].cursor, null);
  assert.equal(typeof initial.calls[1].cursor, 'string');
  assert.ok(initial.calls[1].cursor.length > 0, 'cursor is the opaque updated_at keyset boundary of the last first-page row');
  assert.equal(initial.subscriptions, 1);
  assert.equal(initial.released, 0);

  const newLight = [
    makeAgent(ws, 'r101-n1', { title: '新首行运行', status: 'running', updatedAt: t1, lastActivityAt: t1 }),
    makeAgent(ws, 'r101-n2', { title: '新次行等待', status: 'idle', waitingOn: 2, updatedAt: t1, lastActivityAt: t1 }),
    makeAgent(ws, 'r101-n3', { title: '第三次页等待', status: 'idle', waitingOn: 1, updatedAt: t1, lastActivityAt: t1 }),
    makeAgent(ws, 'r101-n4', { title: '第四次页运行', status: 'running', updatedAt: t1, lastActivityAt: t1 }),
    makeAgent(ws, 'r101-n5', { title: '末页等待', status: 'idle', waitingOn: 3, updatedAt: t1, lastActivityAt: t1 }),
  ];
  // Silent outage: only the complete directory's server state advances; the light projection lags behind for now.
  await page.evaluate((full) => {
    const f = window.fixture;
    f.disconnectFullAgents('h1');
    f.seed({ fullAgents: full });
  }, newLight.map((agent) => ({ ...agent })));

  await page.evaluate(() => window.fixture.holdFullAgentPages());
  const reconnectStart = await page.evaluate(() => {
    const f = window.fixture;
    const callsBefore = f.agentApi.calls.length;
    const count = f.reconnectFullAgents('h1');
    return { count, callsBefore, callsNow: f.agentApi.calls.length, subscriptions: f.agentApi.subscriptions.length };
  });
  assert.deepEqual(reconnectStart, { count: 1, callsBefore: 2, callsNow: 3, subscriptions: 1 }, 'the re-delivered snapshot starts a new cursor-pagination pass on the same subscription');
  await page.waitForFunction(() => window.fixture.fullAgentsPageGate.waiting.length === 1, null, { timeout: 2000 });
  await page.waitForTimeout(80);
  // Before the new generation commits, the old complete rows remain visible and nothing flashes empty.
  await page.getByRole('button', { name: /^打开会话 旧等待会话一，等待中，/ }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: /^打开会话 旧等待会话二，等待中，/ }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: /^打开会话 旧运行会话，运行中，/ }).waitFor({ state: 'visible' });
  const mid = await page.evaluate(() => ({
    waitingPages: window.fixture.fullAgentsPageGate.waiting.length,
    subscriptions: window.fixture.agentApi.subscriptions.length,
    released: window.fixture.agentApi.released,
  }));
  assert.deepEqual(mid, { waitingPages: 1, subscriptions: 1, released: 0 });

  const released = await page.evaluate(() => window.fixture.releaseFullAgentPages());
  assert.equal(released, 1, 'the held cursor page was the in-flight second page of the new generation');
  await page.waitForFunction(() => window.fixture.agentApi.calls.length >= 4, null, { timeout: 2000 });
  // Let the new complete baseline commit, then the light projection catches up with the same reconnect.
  await page.evaluate((light) => window.fixture.updateLightAgents(light), newLight);
  await page.getByRole('button', { name: /^打开会话 末页等待，等待中，/ }).waitFor({ state: 'visible', timeout: 4000 });
  for (const [title, label] of [['新首行运行', '运行中'], ['新次行等待', '等待中'], ['第三次页等待', '等待中'], ['第四次页运行', '运行中'], ['末页等待', '等待中']]) {
    const row = await readSessionVisual(page, title);
    assert.ok(row && row.aria.startsWith(`打开会话 ${title}，${label}，`), `${title} should be listed as ${label}: ${row?.aria}`);
  }
  for (const oldTitle of ['旧等待会话一', '旧等待会话二', '旧运行会话']) {
    assert.equal(await page.getByRole('button', { name: new RegExp(`^打开会话 ${oldTitle}，`) }).count(), 0, `${oldTitle} is absent from the committed new baseline`);
  }
  const final = await page.evaluate(() => ({
    calls: window.fixture.agentApi.calls.map((call) => ({ subscribe: Boolean(call.options.subscribe), cursor: call.options.page?.cursor ?? null })),
    subscriptions: window.fixture.agentApi.subscriptions.length,
    released: window.fixture.agentApi.released,
    snapshots: window.fixture.agentApi.subscriptions[0].snapshots,
    reconnects: window.fixture.agentApi.subscriptions[0].reconnects,
    recordReleased: window.fixture.agentApi.subscriptions[0].released,
    subscriptionIdCount: window.fixture.agentApi.subscriptions[0].subscriptionIds.length,
    rotatedSubscriptionId: window.fixture.agentApi.subscriptions[0].subscriptionId === window.fixture.agentApi.subscriptions[0].subscriptionIds[1] && window.fixture.agentApi.subscriptions[0].subscriptionIds[0] !== window.fixture.agentApi.subscriptions[0].subscriptionIds[1],
    waitingPages: window.fixture.fullAgentsPageGate.waiting.length,
  }));
  assert.equal(final.calls.length, 4, 'initial subscribed page + one initial keyset page + two reconnect keyset pages');
  assert.deepEqual(final.calls.map((call) => call.subscribe), [true, false, false, false], 'only the initial baseline uses agents.list({subscribe}); reconnect re-pages on the same owned subscription');
  assert.equal(final.calls[0].cursor, null);
  const pageCursors = final.calls.slice(1).map((call) => call.cursor);
  for (const cursor of pageCursors) {
    assert.equal(typeof cursor, 'string');
    assert.ok(cursor.length > 0, 'every later page is requested with the opaque updated_at keyset boundary of the previous page last row');
  }
  assert.equal(new Set(pageCursors).size, 3, 'the initial and reconnect generations advance through distinct updated_at keyset boundaries');
  assert.deepEqual({ subscriptions: final.subscriptions, released: final.released, snapshots: final.snapshots, reconnects: final.reconnects, recordReleased: final.recordReleased, subscriptionIdCount: final.subscriptionIdCount, rotatedSubscriptionId: final.rotatedSubscriptionId, waitingPages: final.waitingPages },
    { subscriptions: 1, released: 0, snapshots: 2, reconnects: 1, recordReleased: false, subscriptionIdCount: 2, rotatedSubscriptionId: true, waitingPages: 0 });
  const wsVisual = await readR50WorkspaceVisual(page, '分页重连工作区');
  assert.ok(wsVisual.aria.startsWith('打开工作区 分页重连工作区，运行中，5 个活跃，共 5 个会话'), `all five new sessions are active through complete data: ${wsVisual.aria}`);
  assert.equal(wsVisual.countText, '5/5');
  assert.deepEqual(errors, [], 'no page errors in multi-page silent reconnect');
  await page.close();
});

test('R101 silent reconnect: realtime update and removal arriving while a later page is still in flight stay authoritative over the stale page', { timeout: 60000 }, async () => {
  const now = Date.now();
  const iso = (agoMs) => new Date(now - agoMs).toISOString();
  const t10 = iso(60_000);
  // a1/a2 must be NEWER (2s ago) than the stale y/z page body (4s ago) under updated_at DESC keyset order.
  const t5 = iso(2_000);
  const t4 = iso(4_000);
  const project = makeProject('p-r101-c', '翻页实时项目');
  const ws = makeWorkspace(project, 'w-r101-c', 'running', { title: '翻页实时工作区', lastPromptAt: iso(120_000) });
  const old = makeAgent(ws, 'r101-old', { title: '翻页旧会话', status: 'running', updatedAt: t10, lastActivityAt: t10 });
  const zOld = makeAgent(ws, 'r101-z', { title: '翻页中删除会话', status: 'running', updatedAt: t10, lastActivityAt: t10 });
  const { page, errors } = await openPage({ width: 1280, height: 900 });
  await applyTheme(page, 'light');
  await setFrameWidth(page, 1280);
  await page.evaluate(() => { window.fixture.fullAgentsPageLimit = 2; });
  await seedAndMount(page, {
    prefs: defaultPrefs({ viewMode: 'host', expandedWorkspaceSessions: [ws.ref.key] }),
    data: {
      hosts: [{ serverId: 'h1', label: '公司-pc', status: 'online' }],
      projects: [project],
      workspaces: [ws],
      agents: [{ ...old }, { ...zOld }],
      fullAgents: [{ ...old }, { ...zOld }],
    },
  });
  await page.getByRole('button', { name: /^打开会话 翻页旧会话，运行中，/ }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: /^打开会话 翻页中删除会话，运行中，/ }).waitFor({ state: 'visible' });
  assert.equal(await page.evaluate(() => window.fixture.agentApi.calls.length), 1, 'initial 2-agent baseline fits the capped first page');

  const a1 = makeAgent(ws, 'r101-a1', { title: '翻页首行运行', status: 'running', updatedAt: t5, lastActivityAt: t5 });
  const a2 = makeAgent(ws, 'r101-a2', { title: '翻页次行运行', status: 'running', updatedAt: t5, lastActivityAt: t5 });
  // Stale page-2 body captured by the host before the realtime update: y looks like unread attention, z like running.
  const yStale = makeAgent(ws, 'r101-y', { title: '翻页中更新会话', status: 'idle', requiresAttention: true, attentionReason: 'finished', waitingOn: 0, updatedAt: t4, lastActivityAt: t4 });
  const zStale = makeAgent(ws, 'r101-z', { title: '翻页中删除会话', status: 'running', updatedAt: t4, lastActivityAt: t4 });
  // Realtime upsert while page 2 is in flight: same updatedAt as the stale page but waitingOn=2 and no attention.
  const yRealtime = makeAgent(ws, 'r101-y', { title: '翻页中更新会话', status: 'idle', requiresAttention: false, attentionReason: null, waitingOn: 2, updatedAt: t4, lastActivityAt: t4 });
  const zClosedLight = { ...zStale, status: 'closed', updatedAt: t4, lastActivityAt: t4 };
  await page.evaluate(({ full, light }) => {
    const f = window.fixture;
    f.disconnectFullAgents('h1');
    f.seed({ fullAgents: full, agents: light });
  }, { full: [{ ...a1 }, { ...a2 }, { ...yStale }, { ...zStale }], light: [{ ...a1 }, { ...a2 }, { ...yStale }, { ...zClosedLight }] });
  // The light projection's y still looks like attention; z is closed. Wait until the retained old complete z shows as a ghost running row.
  await page.getByRole('button', { name: /^打开会话 翻页中删除会话，运行中，/ }).waitFor({ state: 'visible' });

  await page.evaluate(() => window.fixture.holdFullAgentPages());
  const start = await page.evaluate(() => {
    const f = window.fixture;
    return { count: f.reconnectFullAgents('h1'), calls: f.agentApi.calls.length };
  });
  assert.deepEqual(start, { count: 1, calls: 2 }, 'reconnect snapshot first page + one in-flight cursor page');
  await page.waitForFunction(() => window.fixture.fullAgentsPageGate.waiting.length === 1, null, { timeout: 2000 });
  await page.getByRole('button', { name: /^打开会话 翻页中更新会话，待查看，/ }).waitFor({ state: 'visible' });
  const held = await page.evaluate(() => {
    const record = window.fixture.agentApi.subscriptions[0];
    return {
      reconnects: record.reconnects,
      snapshots: record.snapshots,
      released: record.released,
      subscriptionIdCount: record.subscriptionIds.length,
      rotatedSubscriptionId: record.subscriptionId === record.subscriptionIds[1] && record.subscriptionIds[0] !== record.subscriptionIds[1],
    };
  });
  assert.deepEqual(held, { reconnects: 1, snapshots: 2, released: false, subscriptionIdCount: 2, rotatedSubscriptionId: true });

  // Realtime upsert during pagination: y is the complete waiting bump, applied immediately even though page 2 is still held.
  await page.evaluate((realtime) => {
    const f = window.fixture;
    f.seed({ fullAgents: f.fullAgents.map((agent) => agent.id === 'r101-y' ? realtime : agent) });
  }, { ...yRealtime });
  await page.getByRole('button', { name: /^打开会话 翻页中更新会话，等待中，/ }).waitFor({ state: 'visible', timeout: 4000 });
  // Realtime remove during pagination: z is deleted on the host while the stale page 2 still contains it as running.
  const removed = await page.evaluate(() => {
    const f = window.fixture;
    f.seed({ fullAgents: f.fullAgents.filter((agent) => agent.id !== 'r101-z') });
    return {
      fullLeft: f.fullAgents.map((agent) => agent.id),
      waitingPages: f.fullAgentsPageGate.waiting.length,
    };
  });
  assert.deepEqual(removed, { fullLeft: ['r101-a1', 'r101-a2', 'r101-y'], waitingPages: 1 }, 'the stale page is still in flight when the realtime removal is applied');
  await page.waitForFunction(() => ![...document.querySelectorAll('[role="button"]')].some((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开会话 翻页中删除会话，')), null, { timeout: 4000 });
  // The light row catches up with the realtime value; its reduced idle would be done, only the complete realtime waitingOn>0 keeps it listed.
  await page.evaluate((light) => window.fixture.updateLightAgents(light), [{ ...a1 }, { ...a2 }, { ...yRealtime }, { ...zClosedLight }]);
  for (const title of ['翻页首行运行', '翻页次行运行', '翻页中更新会话']) {
    await page.getByRole('button', { name: new RegExp(`^打开会话 ${title}，`) }).waitFor({ state: 'visible' });
  }

  const released = await page.evaluate(() => window.fixture.releaseFullAgentPages());
  assert.equal(released, 1);
  await page.waitForTimeout(120);
  const rows = {};
  for (const title of ['翻页首行运行', '翻页次行运行', '翻页中更新会话']) rows[title] = (await readSessionVisual(page, title)).aria;
  assert.ok(rows['翻页首行运行'].startsWith('打开会话 翻页首行运行，运行中，'), rows['翻页首行运行']);
  assert.ok(rows['翻页次行运行'].startsWith('打开会话 翻页次行运行，运行中，'), rows['翻页次行运行']);
  assert.ok(rows['翻页中更新会话'].startsWith('打开会话 翻页中更新会话，等待中，'), `realtime waiting update stays authoritative over the stale attention page: ${rows['翻页中更新会话']}`);
  assert.equal(await page.getByRole('button', { name: /^打开会话 翻页中删除会话，/ }).count(), 0, 'the realtime-removed session is not revived by the stale page body');
  assert.equal(await page.getByRole('button', { name: /^打开会话 翻页旧会话，/ }).count(), 0, 'old-only rows absent from the committed baseline are gone');
  const final = await page.evaluate(() => ({
    subscriptions: window.fixture.agentApi.subscriptions.length,
    released: window.fixture.agentApi.released,
    waitingPages: window.fixture.fullAgentsPageGate.waiting.length,
    recordReleased: window.fixture.agentApi.subscriptions[0].released,
  }));
  assert.deepEqual(final, { subscriptions: 1, released: 0, waitingPages: 0, recordReleased: false });
  assert.deepEqual(errors, [], 'no page errors in realtime-vs-pagination ordering');
  await page.close();
});

test('R101 silent reconnect: a failed reconnect pagination keeps old complete state, retries by backoff and recovers everyone including later-page complete rows', { timeout: 60000 }, async () => {
  const now = Date.now();
  const iso = (agoMs) => new Date(now - agoMs).toISOString();
  const t10 = iso(60_000);
  const t5 = iso(5_000);
  const project = makeProject('p-r101-d', '分页失败恢复项目');
  const ws = makeWorkspace(project, 'w-r101-d', 'running', { title: '分页失败恢复工作区', lastPromptAt: iso(120_000) });
  const old = ['恢复旧会话一', '恢复旧会话二', '恢复旧会话三'].map((title, index) => makeAgent(ws, `r101-old-${index + 1}`, { title, status: 'running', updatedAt: t10, lastActivityAt: t10 }));
  const { page, errors } = await openPage({ width: 1280, height: 900 });
  await applyTheme(page, 'light');
  await setFrameWidth(page, 1280);
  await page.evaluate(() => { window.fixture.fullAgentsPageLimit = 2; });
  await seedAndMount(page, {
    prefs: defaultPrefs({ viewMode: 'host', expandedWorkspaceSessions: [ws.ref.key] }),
    data: {
      hosts: [{ serverId: 'h1', label: '公司-pc', status: 'online' }],
      projects: [project],
      workspaces: [ws],
      agents: old.map((agent) => ({ ...agent })),
      fullAgents: old.map((agent) => ({ ...agent })),
    },
  });
  for (const title of ['恢复旧会话一', '恢复旧会话二', '恢复旧会话三']) {
    await page.getByRole('button', { name: new RegExp(`^打开会话 ${title}，运行中，`) }).waitFor({ state: 'visible' });
  }
  assert.equal(await page.evaluate(() => window.fixture.agentApi.calls.length), 2, 'initial 3-agent baseline uses the subscribed first page + cursor page 2');

  const newLight = [
    makeAgent(ws, 'r101-f1', { title: '恢复新首行一', status: 'running', updatedAt: t5, lastActivityAt: t5 }),
    makeAgent(ws, 'r101-f2', { title: '恢复新首行二', status: 'running', updatedAt: t5, lastActivityAt: t5 }),
    makeAgent(ws, 'r101-f3', { title: '恢复次页等待', status: 'idle', waitingOn: 2, updatedAt: t5, lastActivityAt: t5 }),
    makeAgent(ws, 'r101-f4', { title: '恢复次页运行', status: 'running', updatedAt: t5, lastActivityAt: t5 }),
  ];
  await page.evaluate((full) => {
    const f = window.fixture;
    f.disconnectFullAgents('h1');
    f.fullAgentsPageError = 'reconnect page 2 fetch failed';
    f.seed({ fullAgents: full, agents: full.map((agent) => ({ ...agent })) });
    f.reconnectFullAgents('h1');
  }, newLight.map((agent) => ({ ...agent })));
  // A failed reconnect page invalidates the connection and schedules the existing 1s retry; no partial baseline is published.
  await page.waitForFunction(() => window.fixture.agentApi.released === 1 && window.fixture.agentApi.subscriptions[0].released === true, null, { timeout: 4000 });
  await page.waitForTimeout(100);
  const failed = await page.evaluate(() => ({
    subscriptions: window.fixture.agentApi.subscriptions.length,
    released: window.fixture.agentApi.released,
    calls: window.fixture.agentApi.calls.length,
    pageError: window.fixture.fullAgentsPageError,
  }));
  assert.deepEqual(failed, { subscriptions: 1, released: 1, calls: 3, pageError: 'reconnect page 2 fetch failed' });
  for (const title of ['恢复新首行一', '恢复新首行二', '恢复次页运行']) {
    await page.getByRole('button', { name: new RegExp(`^打开会话 ${title}，运行中，`) }).waitFor({ state: 'visible' });
  }
  assert.equal(await page.getByRole('button', { name: /^打开会话 恢复次页等待，/ }).count(), 0, 'after the failed baseline the degraded light projection alone classifies the later-page idle row as done');

  // Clear the server error; the directory itself retries without any online-host list change.
  await page.evaluate(() => { window.fixture.fullAgentsPageError = null; });
  await page.waitForFunction(() => window.fixture.agentApi.subscriptions.length === 2 && Boolean(window.fixture.agentApi.subscriptions[1].observer), null, { timeout: 5000 });
  await page.getByRole('button', { name: /^打开会话 恢复次页等待，等待中，/ }).waitFor({ state: 'visible', timeout: 5000 });
  for (const [title, label] of [['恢复新首行一', '运行中'], ['恢复新首行二', '运行中'], ['恢复次页等待', '等待中'], ['恢复次页运行', '运行中']]) {
    const row = await readSessionVisual(page, title);
    assert.ok(row && row.aria.startsWith(`打开会话 ${title}，${label}，`), `${title}: ${row?.aria}`);
  }
  for (const title of ['恢复旧会话一', '恢复旧会话二', '恢复旧会话三']) {
    assert.equal(await page.getByRole('button', { name: new RegExp(`^打开会话 ${title}，`) }).count(), 0, `${title} removed after complete retry rebuild`);
  }
  const recovered = await page.evaluate(() => ({
    subscriptions: window.fixture.agentApi.subscriptions.length,
    released: window.fixture.agentApi.released,
    firstReleased: window.fixture.agentApi.subscriptions[0].released,
    secondReleased: window.fixture.agentApi.subscriptions[1].released,
    calls: window.fixture.agentApi.calls.length,
    pageError: window.fixture.fullAgentsPageError,
  }));
  assert.deepEqual(recovered, { subscriptions: 2, released: 1, firstReleased: true, secondReleased: false, calls: 5, pageError: null });
  // Recovery cleared the retry ladder: no third connection appears.
  await page.waitForTimeout(1300);
  const settled = await page.evaluate(() => ({ subscriptions: window.fixture.agentApi.subscriptions.length, calls: window.fixture.agentApi.calls.length }));
  assert.deepEqual(settled, { subscriptions: 2, calls: 5 }, 'a successful complete rebuild leaves no pending reconnect timer');
  await page.getByRole('button', { name: /^打开会话 恢复次页等待，等待中，/ }).waitFor({ state: 'visible' });
  assert.deepEqual(errors, [], 'no page errors in pagination failure recovery');
  await page.close();
});

test('R101 silent reconnect: unmounting during an in-flight reconnect pagination releases the subscription and late pages cannot resurrect state or retry timers', { timeout: 60000 }, async () => {
  const now = Date.now();
  const iso = (agoMs) => new Date(now - agoMs).toISOString();
  const t10 = iso(60_000);
  const t5 = iso(5_000);
  const project = makeProject('p-r101-e', '卸载分页项目');
  const ws = makeWorkspace(project, 'w-r101-e', 'running', { title: '卸载分页工作区', lastPromptAt: iso(120_000) });
  const old = [
    makeAgent(ws, 'r101-u1', { title: '卸载旧会话一', status: 'running', updatedAt: t10, lastActivityAt: t10 }),
    makeAgent(ws, 'r101-u2', { title: '卸载旧会话二', status: 'running', updatedAt: t10, lastActivityAt: t10 }),
  ];
  const { page, errors } = await openPage({ width: 1280, height: 900 });
  await applyTheme(page, 'light');
  await setFrameWidth(page, 1280);
  await page.evaluate(() => { window.fixture.fullAgentsPageLimit = 2; });
  await seedAndMount(page, {
    prefs: defaultPrefs({ viewMode: 'host', expandedWorkspaceSessions: [ws.ref.key] }),
    data: {
      hosts: [{ serverId: 'h1', label: '公司-pc', status: 'online' }],
      projects: [project],
      workspaces: [ws],
      agents: old.map((agent) => ({ ...agent })),
      fullAgents: old.map((agent) => ({ ...agent })),
    },
  });
  await page.getByRole('button', { name: /^打开会话 卸载旧会话一，运行中，/ }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: /^打开会话 卸载旧会话二，运行中，/ }).waitFor({ state: 'visible' });
  assert.equal(await page.evaluate(() => window.fixture.agentApi.calls.length), 1);

  const next = ['卸载新会话一', '卸载新会话二', '卸载新会话三', '卸载新会话四'].map((title, index) => makeAgent(ws, `r101-un${index + 1}`, { title, status: 'running', updatedAt: t5, lastActivityAt: t5 }));
  await page.evaluate((full) => {
    const f = window.fixture;
    f.disconnectFullAgents('h1');
    f.seed({ fullAgents: full });
    f.holdFullAgentPages();
    f.reconnectFullAgents('h1');
  }, next.map((agent) => ({ ...agent })));
  await page.waitForFunction(() => window.fixture.fullAgentsPageGate.waiting.length === 1, null, { timeout: 2000 });
  const during = await page.evaluate(() => ({
    calls: window.fixture.agentApi.calls.length,
    subscriptions: window.fixture.agentApi.subscriptions.length,
    released: window.fixture.agentApi.released,
    waitingPages: window.fixture.fullAgentsPageGate.waiting.length,
  }));
  assert.deepEqual(during, { calls: 2, subscriptions: 1, released: 0, waitingPages: 1 });
  // Old complete rows stay visible while the new generation is still paginating.
  await page.getByRole('button', { name: /^打开会话 卸载旧会话一，运行中，/ }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: /^打开会话 卸载旧会话二，运行中，/ }).waitFor({ state: 'visible' });

  await page.evaluate(() => window.fixture.unmount());
  await page.waitForFunction(() => window.fixture.agentApi.released === 1 && window.fixture.agentApi.subscriptions[0].released === true, null, { timeout: 3000 });
  const unmounted = await page.evaluate(() => ({
    rootFrames: document.querySelectorAll('[data-testid="sidebar-view-frame"]').length,
    subscriptions: window.fixture.agentApi.subscriptions.length,
    released: window.fixture.agentApi.released,
    observer: window.fixture.agentApi.subscriptions[0].observer,
    calls: window.fixture.agentApi.calls.length,
  }));
  assert.deepEqual(unmounted, { rootFrames: 0, subscriptions: 1, released: 1, observer: null, calls: 2 }, 'unmount released the one subscription and detached its observer');

  const released = await page.evaluate(() => window.fixture.releaseFullAgentPages());
  assert.equal(released, 1, 'the late cursor page resolves after the component is gone');
  await page.waitForTimeout(1300);
  const afterLate = await page.evaluate(() => ({
    rootFrames: document.querySelectorAll('[data-testid="sidebar-view-frame"]').length,
    subscriptions: window.fixture.agentApi.subscriptions.length,
    released: window.fixture.agentApi.released,
    calls: window.fixture.agentApi.calls.length,
    waitingPages: window.fixture.fullAgentsPageGate.waiting.length,
  }));
  assert.deepEqual(afterLate, { rootFrames: 0, subscriptions: 1, released: 1, calls: 2, waitingPages: 0 }, 'a late page after unmount never commits state, opens another connection or arms a retry timer');
  assert.deepEqual(errors, [], 'no page errors when unmounting during reconnect pagination');
  await page.close();
});

// R101 r2 (dispatch 240-I): fidelity of the reconnect double and ordering
// guarantees that depend on it. The server rotates subscriptionId on restore
// and delivers buffered agent_updates immediately behind the fresh snapshot;
// cursor pages are updated_at keyset pages, so a row updated after the snapshot
// moves ahead of the boundary and is filled by the live update stream instead.
test('R101 silent reconnect: server updates buffered immediately behind the reconnect snapshot apply at once and stay authoritative in the real sidebar', { timeout: 60000 }, async () => {
  const now = Date.now();
  const iso = (agoMs) => new Date(now - agoMs).toISOString();
  const t10 = iso(60_000);
  const t1 = iso(1_000);
  const t2 = iso(2_000);
  const t4 = iso(4_000);
  const t5 = iso(5_000);
  const project = makeProject('p-r101-f', '缓冲更新项目');
  const ws = makeWorkspace(project, 'w-r101-f', 'running', { title: '缓冲更新工作区', lastPromptAt: iso(120_000) });
  const old1 = makeAgent(ws, 'r101-buf-old1', { title: '缓冲旧会话一', status: 'running', updatedAt: t10, lastActivityAt: t10 });
  const old2 = makeAgent(ws, 'r101-buf-old2', { title: '缓冲旧会话二', status: 'running', updatedAt: t10, lastActivityAt: t10 });
  const { page, errors } = await openPage({ width: 1280, height: 900 });
  await applyTheme(page, 'light');
  await setFrameWidth(page, 1280);
  await page.evaluate(() => { window.fixture.fullAgentsPageLimit = 2; });
  await seedAndMount(page, {
    prefs: defaultPrefs({ viewMode: 'host', expandedWorkspaceSessions: [ws.ref.key] }),
    data: {
      hosts: [{ serverId: 'h1', label: '公司-pc', status: 'online' }],
      projects: [project],
      workspaces: [ws],
      agents: [{ ...old1 }, { ...old2 }],
      fullAgents: [{ ...old1 }, { ...old2 }],
    },
  });
  await page.getByRole('button', { name: /^打开会话 缓冲旧会话一，运行中，/ }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: /^打开会话 缓冲旧会话二，运行中，/ }).waitFor({ state: 'visible' });
  assert.equal(await page.evaluate(() => window.fixture.agentApi.calls.length), 1);

  // updated_at DESC: a,b (2s ago) are the snapshot first page; c (4s) and d (5s) are the second keyset page.
  const a = makeAgent(ws, 'r101-buf-a', { title: '缓冲首行', status: 'running', updatedAt: t2, lastActivityAt: t2 });
  const b = makeAgent(ws, 'r101-buf-b', { title: '缓冲次行', status: 'running', updatedAt: t2, lastActivityAt: t2 });
  const c = makeAgent(ws, 'r101-buf-c', { title: '缓冲后页', status: 'running', updatedAt: t4, lastActivityAt: t4 });
  const d = makeAgent(ws, 'r101-buf-d', { title: '缓冲末页', status: 'running', updatedAt: t5, lastActivityAt: t5 });
  const bufferedB = makeAgent(ws, 'r101-buf-b', { title: '缓冲次行等待', status: 'idle', waitingOn: 2, requiresAttention: false, attentionReason: null, updatedAt: t1, lastActivityAt: t1 });
  const aClosed = { ...a, status: 'closed', updatedAt: t1, lastActivityAt: t1 };
  await page.evaluate(({ full, light }) => {
    const f = window.fixture;
    f.disconnectFullAgents('h1');
    // The light projection already reflects the post-outage world: b reduced-idle would be done; a done/closed.
    f.seed({ fullAgents: full, agents: light });
  }, { full: [{ ...a }, { ...b }, { ...c }, { ...d }], light: [{ ...aClosed }, { ...bufferedB }, { ...c }, { ...d }] });
  // Before the reconnect snapshot the retained old complete rows are gone from the list only because the light rows no longer reference them.
  // c/d are visible through reduced running; b (idle waitingOn>0 -> reduced done) is not visible until complete data arrives.
  assert.equal(await page.getByRole('button', { name: /^打开会话 缓冲次行，/ }).count(), 0);
  await page.evaluate(() => window.fixture.holdFullAgentPages());
  const reconnected = await page.evaluate((buffered) => {
    const f = window.fixture;
    const count = f.reconnectFullAgents('h1', buffered);
    const record = f.agentApi.subscriptions[0];
    return {
      count,
      subscriptionIdCount: record.subscriptionIds.length,
      rotatedSubscriptionId: record.subscriptionId === record.subscriptionIds[1] && record.subscriptionIds[0] !== record.subscriptionIds[1],
      snapshots: record.snapshots,
      reconnects: record.reconnects,
    };
  }, [{ kind: 'upsert', agent: { ...bufferedB } }, { kind: 'remove', agentId: 'r101-buf-a' }]);
  assert.deepEqual(reconnected, { count: 1, subscriptionIdCount: 2, rotatedSubscriptionId: true, snapshots: 2, reconnects: 1 });

  // The buffered upsert arrived right behind the snapshot, before the cursor page settles:
  // b becomes official waiting immediately (complete waitingOn>0) while page 2 is still held.
  await page.getByRole('button', { name: /^打开会话 缓冲次行等待，等待中，/ }).waitFor({ state: 'visible', timeout: 4000 });
  await page.waitForFunction(() => window.fixture.fullAgentsPageGate.waiting.length === 1, null, { timeout: 2000 });
  const mid = await page.evaluate(() => ({
    waitingPages: window.fixture.fullAgentsPageGate.waiting.length,
    cursorPages: window.fixture.agentApi.cursorPages.map((entry) => entry.entryIds),
  }));
  assert.deepEqual(mid.cursorPages, [['r101-buf-c', 'r101-buf-d']], 'the cursor page was materialised against the pre-buffer snapshot boundary and contains c,d (updated b moved ahead of the boundary and a was removed)');
  assert.equal(mid.waitingPages, 1, 'page 2 is still in flight while the buffered b row is already showing waiting');
  for (const title of ['缓冲后页', '缓冲末页']) await page.getByRole('button', { name: new RegExp(`^打开会话 ${title}，运行中，`) }).waitFor({ state: 'visible' });

  const released = await page.evaluate(() => window.fixture.releaseFullAgentPages());
  assert.equal(released, 1);
  await page.waitForTimeout(120);
  for (const [title, label] of [['缓冲次行等待', '等待中'], ['缓冲后页', '运行中'], ['缓冲末页', '运行中']]) {
    const row = await readSessionVisual(page, title);
    assert.ok(row && row.aria.startsWith(`打开会话 ${title}，${label}，`), `${title}: ${row?.aria}`);
  }
  for (const absent of ['缓冲首行', '缓冲旧会话一', '缓冲旧会话二']) {
    assert.equal(await page.getByRole('button', { name: new RegExp(`^打开会话 ${absent}，`) }).count(), 0, `${absent} is absent after the buffered remove / atomic baseline commit`);
  }
  const final = await page.evaluate(() => ({
    subscriptions: window.fixture.agentApi.subscriptions.length,
    released: window.fixture.agentApi.released,
    waitingPages: window.fixture.fullAgentsPageGate.waiting.length,
  }));
  assert.deepEqual(final, { subscriptions: 1, released: 0, waitingPages: 0 });
  assert.deepEqual(errors, [], 'no page errors in buffered-update reconnect flow');
  await page.close();
});

test('R101 silent reconnect: a directory change that moves a later row ahead of the updated_at keyset cursor is omitted by pagination and filled by the realtime update in the real sidebar', { timeout: 60000 }, async () => {
  const now = Date.now();
  const iso = (agoMs) => new Date(now - agoMs).toISOString();
  const t10 = iso(60_000);
  const t1 = iso(1_000);
  const t2 = iso(2_000);
  const t4 = iso(4_000);
  const t5 = iso(5_000);
  const project = makeProject('p-r101-g', '键集补齐项目');
  const ws = makeWorkspace(project, 'w-r101-g', 'running', { title: '键集补齐工作区', lastPromptAt: iso(120_000) });
  const old1 = makeAgent(ws, 'r101-key-old1', { title: '键集旧会话一', status: 'running', updatedAt: t10, lastActivityAt: t10 });
  const old2 = makeAgent(ws, 'r101-key-old2', { title: '键集旧会话二', status: 'running', updatedAt: t10, lastActivityAt: t10 });
  const { page, errors } = await openPage({ width: 1280, height: 900 });
  await applyTheme(page, 'light');
  await setFrameWidth(page, 1280);
  await page.evaluate(() => { window.fixture.fullAgentsPageLimit = 2; });
  await seedAndMount(page, {
    prefs: defaultPrefs({ viewMode: 'host', expandedWorkspaceSessions: [ws.ref.key] }),
    data: {
      hosts: [{ serverId: 'h1', label: '公司-pc', status: 'online' }],
      projects: [project],
      workspaces: [ws],
      agents: [{ ...old1 }, { ...old2 }],
      fullAgents: [{ ...old1 }, { ...old2 }],
    },
  });
  await page.getByRole('button', { name: /^打开会话 键集旧会话一，运行中，/ }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: /^打开会话 键集旧会话二，运行中，/ }).waitFor({ state: 'visible' });
  assert.equal(await page.evaluate(() => window.fixture.agentApi.calls.length), 1);

  const a = makeAgent(ws, 'r101-key-a', { title: '键集首行', status: 'running', updatedAt: t2, lastActivityAt: t2 });
  const b = makeAgent(ws, 'r101-key-b', { title: '键集次行', status: 'running', updatedAt: t2, lastActivityAt: t2 });
  const cStale = makeAgent(ws, 'r101-key-c', { title: '键集后页', status: 'running', updatedAt: t4, lastActivityAt: t4 });
  const d = makeAgent(ws, 'r101-key-d', { title: '键集末页', status: 'running', updatedAt: t5, lastActivityAt: t5 });
  // Realtime/buffered upsert: c becomes the newest row (waiting, complete-only bucket) right behind the snapshot.
  const cRealtime = makeAgent(ws, 'r101-key-c', { title: '键集移动补齐', status: 'idle', waitingOn: 2, requiresAttention: false, attentionReason: null, updatedAt: t1, lastActivityAt: t1 });
  await page.evaluate(({ full, light }) => {
    const f = window.fixture;
    f.disconnectFullAgents('h1');
    f.seed({ fullAgents: full, agents: light });
  }, { full: [{ ...a }, { ...b }, { ...cStale }, { ...d }], light: [{ ...a }, { ...b }, { ...cRealtime }, { ...d }] });
  // Light c is reduced done (idle, no background work) so the row is not visible until the complete realtime waiting update arrives.
  assert.equal(await page.getByRole('button', { name: /^打开会话 键集后页，/ }).count(), 0);
  const reconnected = await page.evaluate((buffered) => {
    const f = window.fixture;
    const count = f.reconnectFullAgents('h1', buffered);
    const record = f.agentApi.subscriptions[0];
    return {
      count,
      subscriptionIdCount: record.subscriptionIds.length,
      rotatedSubscriptionId: record.subscriptionId === record.subscriptionIds[1] && record.subscriptionIds[0] !== record.subscriptionIds[1],
    };
  }, [{ kind: 'upsert', agent: { ...cRealtime } }]);
  assert.deepEqual(reconnected, { count: 1, subscriptionIdCount: 2, rotatedSubscriptionId: true });
  // c is filled by realtime even though the keyset cursor page below does not contain it at all.
  await page.getByRole('button', { name: /^打开会话 键集移动补齐，等待中，/ }).waitFor({ state: 'visible', timeout: 4000 });
  await page.waitForFunction(() => window.fixture.agentApi.cursorPages.length >= 1, null, { timeout: 2000 });
  await page.waitForTimeout(120);
  const cursor = await page.evaluate(() => ({
    pages: window.fixture.agentApi.cursorPages.map((entry) => entry.entryIds),
    calls: window.fixture.agentApi.calls.length,
    subscriptions: window.fixture.agentApi.subscriptions.length,
    released: window.fixture.agentApi.released,
  }));
  assert.deepEqual(cursor, { pages: [['r101-key-d']], calls: 2, subscriptions: 1, released: 0 }, 'updated_at keyset pagination skips c after it moved ahead of the boundary; only d is returned by the cursor page');
  for (const [title, label] of [['键集首行', '运行中'], ['键集次行', '运行中'], ['键集移动补齐', '等待中'], ['键集末页', '运行中']]) {
    const row = await readSessionVisual(page, title);
    assert.ok(row && row.aria.startsWith(`打开会话 ${title}，${label}，`), `${title}: ${row?.aria}`);
  }
  for (const absent of ['键集旧会话一', '键集旧会话二', '键集后页']) {
    assert.equal(await page.getByRole('button', { name: new RegExp(`^打开会话 ${absent}，`) }).count(), 0, `${absent} must not be listed`);
  }
  assert.deepEqual(errors, [], 'no page errors in keyset gap realtime-fill flow');
  await page.close();
});

function agentRefFor(hostId, id) {
  return { kind: 'agent', key: JSON.stringify([hostId, id]), hostId, id };
}

// ---------------------------------------------------------------------------
// R140 R3 (242-A2 audit): coarse-pointer hit targets are real >=44px boxes.
// ---------------------------------------------------------------------------
const R140_READ_RECTS = {
  controls: (page, args) => page.evaluate(({ projectName, workspaceTitle }) => {
    const box = (node) => {
      if (!node) return null;
      const r = node.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
    };
    const byLabel = (label) => [...document.querySelectorAll('[role="button"]')]
      .find((node) => node.getAttribute('aria-label') === label);
    const frameNode = document.querySelector('[data-testid="sidebar-view-frame"]');
    const clear = byLabel('清空搜索');
    const parent = clear?.parentElement ?? null;
    const input = document.querySelector('input[aria-label="搜索主机与工作区"]');
    const controls = {};
    for (const label of ['按主机', '按状态', '最近 ↓', '名称', '运行优先']) {
      const node = byLabel(label);
      const boxed = box(node);
      controls[`toolbar chip ${label}`] = boxed ? { ...boxed, hitSlop: node?.getAttribute('data-hitslop') ?? null } : null;
    }
    const collapseNode = byLabel('全部折叠');
    const collapseBox = box(collapseNode);
    controls['collapse all'] = collapseBox ? { ...collapseBox, hitSlop: collapseNode?.getAttribute('data-hitslop') ?? null } : null;
    controls['search clear'] = box(clear);
    controls['project new workspace'] = box(byLabel(`在 ${projectName} 新建工作区`));
    controls['project actions'] = box(byLabel(`项目操作 ${projectName}`));
    return {
      controls,
      frame: box(frameNode),
      frameScrollWidth: frameNode?.scrollWidth ?? null,
      frameClientWidth: frameNode?.clientWidth ?? null,
      docScrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      searchBar: box(parent),
      searchInput: box(input),
      searchClearParentIsBar: parent !== null && parent.querySelector('input[aria-label="搜索主机与工作区"]') !== null,
      workspaceTrigger: box(byLabel(`工作区操作 ${workspaceTitle}`)),
    };
  }, args),
  menuItems: (page) => page.evaluate(() => {
    const box = (node) => {
      const r = node.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
    };
    const items = [...document.querySelectorAll('[role="menuitem"]')];
    let menu = items[0]?.parentElement ?? null;
    while (menu && getComputedStyle(menu).position !== 'absolute') menu = menu.parentElement;
    return {
      items: items.map((node) => ({ label: node.getAttribute('aria-label'), ...box(node) })),
      menu: menu ? box(menu) : null,
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
  }),
};

function assertR140NoOverlap(namedRects, context) {
  for (let i = 0; i < namedRects.length; i += 1) {
    for (let j = i + 1; j < namedRects.length; j += 1) {
      const a = namedRects[i];
      const b = namedRects[j];
      const overlapX = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
      const overlapY = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
      assert.ok(overlapX <= 0.5 || overlapY <= 0.5, `${context}: ${a.name} overlaps ${b.name} (${overlapX.toFixed(1)}x${overlapY.toFixed(1)})`);
    }
  }
}

test('R140 R3 + R153 coarse-pointer touch targets: anchor-menu items, search clear and project header buttons stay real >=44px; ToolbarChip/collapse-all are compact 24..30px visuals with invisible hitSlop reaching >=44px, zero overflow/overlap; 1280px fine pointer stays compact', { timeout: 240000 }, async () => {
  for (const entry of [
    { tag: '390-coarse', width: 390, height: 844, hasTouch: true, coarse: true },
    { tag: '1280-fine', width: 1280, height: 900, hasTouch: false, coarse: false },
  ]) {
    const projectName = '触控热区项目';
    const workspaceTitle = '触控热区工作区';
    const project = makeProject('p-r140-touch', projectName);
    const ws = makeWorkspace(project, 'w-r140-touch', 'running', { title: workspaceTitle, lastPromptAt: new Date().toISOString() });
    const agent = makeAgent(ws, 'r140-touch-agent', { title: '触控热区会话', status: 'running', lastActivityAt: new Date().toISOString() });
    const data = {
      hosts: [{ serverId: 'h1', label: '公司-pc', status: 'online' }],
      projects: [project],
      workspaces: [ws],
      agents: [agent],
    };
    const { page, errors } = await openPage({ width: entry.width, height: entry.height }, entry.hasTouch ? { hasTouch: true } : {});
    await applyTheme(page, 'light');
    if (entry.width !== 1280) await setFrameWidth(page, entry.width);
    // R153: restored 26px pills with 8px horizontal padding fit all five without
    // inner scroll in a 360px desktop sidebar; narrower 240..320px desktop
    // sidebars are covered by r154-toolbar-single-line.
    else await setFrameWidth(page, 360);
    assert.equal(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), entry.coarse, `${entry.tag}: media pointer mode`);
    await seedAndMount(page, { prefs: defaultPrefs({ viewMode: 'host', expandedWorkspaceSessions: [ws.ref.key] }), data });
    await page.getByRole('button', { name: `工作区操作 ${workspaceTitle}`, exact: true }).waitFor({ state: 'visible' });
    const search = page.getByRole('textbox', { name: '搜索主机与工作区', exact: true });
    await search.fill('触控热区');
    await page.getByRole('button', { name: '清空搜索', exact: true }).waitFor({ state: 'visible' });
    const measured = await R140_READ_RECTS.controls(page, { projectName, workspaceTitle });
    const names = Object.keys(measured.controls);
    for (const name of names) {
      const rect = measured.controls[name];
      assert.ok(rect && rect.width > 0 && rect.height > 0, `${entry.tag}: ${name} has a real painted box`);
      const compactToolbar = name.startsWith('toolbar chip ') || name === 'collapse all';
      if (compactToolbar) {
        // R153 user correction: restore the crisp v0.12.9 pill. Visual box is
        // compact (24..30px); touch comfort is an INVISIBLE hitSlop contract.
        assert.ok(rect.height >= 24 - 0.1 && rect.height <= 30 + 0.1, `${entry.tag}: ${name} compact visual height 24..30 (${rect.height.toFixed(2)})`);
        assert.ok(typeof rect.hitSlop === 'string' && rect.hitSlop.length > 0, `${entry.tag}: ${name} carries hitSlop`);
        const hitSlop = JSON.parse(rect.hitSlop);
        if (name === 'collapse all') {
          assert.deepEqual(hitSlop, { top: 9, bottom: 9, left: 9, right: 9 }, `${entry.tag}: collapse-all hitSlop`);
        } else {
          assert.deepEqual(hitSlop, { top: 9, bottom: 9, left: 4, right: 4 }, `${entry.tag}: ${name} hitSlop`);
        }
        const effectiveWidth = rect.width + hitSlop.left + hitSlop.right;
        const effectiveHeight = rect.height + hitSlop.top + hitSlop.bottom;
        assert.ok(effectiveWidth >= 44 - 0.1, `${entry.tag}: ${name} invisible hit width >=44 (${effectiveWidth.toFixed(2)})`);
        assert.ok(effectiveHeight >= 44 - 0.1, `${entry.tag}: ${name} invisible hit height >=44 (${effectiveHeight.toFixed(2)})`);
      } else if (entry.coarse) {
        // Independent rows/buttons keep the original R140 R3 44px real-target contract.
        assert.ok(rect.width >= 44 - 0.1, `${entry.tag}: ${name} real hit width >=44 (${rect.width.toFixed(2)})`);
        assert.ok(rect.height >= 44 - 0.1, `${entry.tag}: ${name} real hit height >=44 (${rect.height.toFixed(2)})`);
      } else {
        assert.ok(rect.height < 44, `${entry.tag}: ${name} desktop stays compact (<44 high, got ${rect.height.toFixed(2)})`);
      }
      assert.ok(rect.left >= -0.5 && rect.right <= entry.width + 0.5 && rect.top >= -0.5 && rect.bottom <= entry.height + 0.5, `${entry.tag}: ${name} stays inside the viewport`);
    }
    // No horizontal overflow of the frame/document at 390 or 1280.
    assert.ok(measured.frame && measured.frame.right <= entry.width + 0.5 && measured.frame.left >= -0.5, `${entry.tag}: sidebar frame inside viewport`);
    assert.ok(measured.frameScrollWidth <= measured.frameClientWidth + 1, `${entry.tag}: frame has no horizontal overflow (${measured.frameScrollWidth} <= ${measured.frameClientWidth})`);
    assert.ok(measured.docScrollWidth <= measured.innerWidth + 1, `${entry.tag}: document has no horizontal overflow (${measured.docScrollWidth} <= ${measured.innerWidth})`);
    // Toolbar chips + collapse-all never overlap each other, the search clear stays inside its bar and never covers the input.
    const toolbar = names.filter((name) => name.startsWith('toolbar chip ') || name === 'collapse all').map((name) => ({ name, rect: measured.controls[name] }));
    assertR140NoOverlap(toolbar, `${entry.tag} toolbar`);
    assertR140NoOverlap([
      { name: 'project new workspace', rect: measured.controls['project new workspace'] },
      { name: 'project actions', rect: measured.controls['project actions'] },
    ], `${entry.tag} project header`);
    assert.ok(measured.searchBar && measured.searchInput, `${entry.tag}: search bar and input exist`);
    const clear = measured.controls['search clear'];
    assert.ok(clear.left >= measured.searchBar.left - 0.5 && clear.right <= measured.searchBar.right + 0.5 && clear.top >= measured.searchBar.top - 0.5 && clear.bottom <= measured.searchBar.bottom + 0.5, `${entry.tag}: clear button stays inside the search bar`);
    assert.ok(measured.searchInput.right <= clear.left + 0.5, `${entry.tag}: clear button never overlaps the search input`);

    // Real clicks on the enlarged controls: clear search, toggle toolbar view, collapse/expand all.
    await page.getByRole('button', { name: '清空搜索', exact: true }).click();
    assert.equal(await search.inputValue(), '', `${entry.tag}: real click on clear empties search`);
    await page.getByRole('button', { name: '全部折叠', exact: true }).click();
    await page.waitForFunction((title) => ![...document.querySelectorAll('[role="button"]')].some((node) => (node.getAttribute('aria-label') ?? '').startsWith(`打开工作区 ${title}，`)), workspaceTitle);
    await page.getByRole('button', { name: '全部展开', exact: true }).click();
    await page.getByRole('button', { name: `工作区操作 ${workspaceTitle}`, exact: true }).click();
    await page.getByRole('menuitem', { name: '重命名', exact: true }).waitFor({ state: 'visible' });
    await page.getByRole('menuitem', { name: '归档工作区', exact: true }).waitFor({ state: 'visible' });
    const menu = await R140_READ_RECTS.menuItems(page);
    assert.ok(menu.menu && menu.items.length >= 2, `${entry.tag}: anchor menu rendered with menu items`);
    assert.ok(menu.menu.left >= -0.5 && menu.menu.right <= entry.width + 0.5 && menu.menu.top >= -0.5 && menu.menu.bottom <= entry.height + 0.5, `${entry.tag}: anchor menu inside viewport`);
    for (const item of menu.items) {
      assert.equal(typeof item.label, 'string', `${entry.tag}: menu item has an accessible label`);
      if (entry.coarse) {
        assert.ok(item.width >= 44 - 0.1 && item.height >= 44 - 0.1, `${entry.tag}: menu item ${item.label} real hit box >=44x44 (${item.width.toFixed(1)}x${item.height.toFixed(1)})`);
      } else {
        assert.ok(item.height < 44, `${entry.tag}: menu item ${item.label} stays compact on desktop (${item.height.toFixed(2)})`);
      }
      assert.ok(item.left >= menu.menu.left - 0.5 && item.right <= menu.menu.right + 0.5 && item.top >= menu.menu.top - 0.5 && item.bottom <= menu.menu.bottom + 0.5, `${entry.tag}: menu item ${item.label} inside menu`);
    }
    assertR140NoOverlap(menu.items.map((item) => ({ name: `menu item ${item.label}`, rect: item })), `${entry.tag} anchor menu`);
    await shot(page, `r140-touch-${entry.tag}-menu.png`);
    await page.getByRole('button', { name: '关闭菜单', exact: true }).click();
    await page.getByRole('menuitem', { name: '重命名', exact: true }).waitFor({ state: 'detached' });
    // Toolbar chip stays a real clickable target after the search is cleared.
    await search.fill('触控热区');
    await page.getByRole('button', { name: '按状态', exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('[role="button"]').length > 0 && document.body.innerText.includes('触控热区工作区'));
    await page.getByRole('button', { name: '按主机', exact: true }).click();
    await shot(page, `r140-touch-${entry.tag}.png`);
    assert.deepEqual(errors, [], `${entry.tag}: no page errors`);
    await page.close();
  }
});
