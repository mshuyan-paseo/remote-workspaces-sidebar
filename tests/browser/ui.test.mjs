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
  showBackgroundSessions: false, expandedWorkspaceSessions: [],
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
test('R47: 会话图标与标题均在所属工作区右侧并逐级右移，三种视图无会话占位同宽且可点', { timeout: 120000 }, async () => {
  const { page, errors } = await openPage({ width: 1280, height: 900 });
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const old = new Date(now - 60_000).toISOString();
  const p1 = makeProject('p1', '对齐项目');
  const pinnedWith = makeWorkspace(p1, 'w-pin-with', 'running', { title: '置顶有会话', pinnedAt: nowIso, lastPromptAt: nowIso });
  const pinnedWithout = makeWorkspace(p1, 'w-pin-empty', 'done', { title: '置顶无会话', pinnedAt: nowIso });
  const waitingWith = makeWorkspace(p1, 'w-wait-with', 'waiting', { title: '等待有会话', lastActivityAt: nowIso });
  const waitingWithout = makeWorkspace(p1, 'w-wait-empty', 'waiting', { title: '等待无会话', lastActivityAt: nowIso });
  const pinAgent = makeAgent(pinnedWith, 'pin-1', { title: '置顶唯一会话', status: 'running', lastActivityAt: nowIso });
  const parent = makeAgent(waitingWith, 'align-parent', { title: '对齐父会话', status: 'idle', lastActivityAt: nowIso });
  const child = makeAgent(waitingWith, 'align-child', { title: '对齐子会话', status: 'idle', parentAgent: parent.ref, lastActivityAt: old });
  const grandchild = makeAgent(waitingWith, 'align-grandchild', { title: '对齐孙会话', status: 'idle', parentAgent: child.ref, lastActivityAt: old });
  await seedAndMount(page, {
    data: {
      hosts: [{ serverId: 'h1', label: '主机一', status: 'online' }],
      projects: [p1],
      workspaces: [pinnedWith, pinnedWithout, waitingWith, waitingWithout],
      agents: [pinAgent, parent, child, grandchild],
    },
  });

  const workspaceGeometry = (title) => page.evaluate((target) => {
    const button = [...document.querySelectorAll('[role="button"]')].find((node) => (node.getAttribute('aria-label') ?? '').startsWith(`打开工作区 ${target}，`));
    if (!button) return null;
    const titleNode = [...button.querySelectorAll('span')].find((node) => node.textContent === target);
    const rect = button.getBoundingClientRect();
    const iconRect = button.firstElementChild.getBoundingClientRect();
    const titleRect = titleNode.getBoundingClientRect();
    return {
      buttonLeft: rect.left, buttonTop: rect.top, buttonWidth: rect.width, buttonHeight: rect.height,
      iconLeft: iconRect.left, iconRight: iconRect.right, iconWidth: iconRect.width,
      titleLeft: titleRect.left, titleRight: titleRect.right, titleWidth: titleRect.width,
    };
  }, title);
  const sessionGeometry = (title) => page.evaluate((target) => {
    const button = [...document.querySelectorAll('[role="button"]')].find((node) => (node.getAttribute('aria-label') ?? '').startsWith(`打开会话 ${target}，`));
    if (!button) return null;
    const titleNode = [...button.querySelectorAll('span')].find((node) => node.textContent === target);
    const iconRect = button.firstElementChild.getBoundingClientRect();
    const titleRect = titleNode.getBoundingClientRect();
    return { iconLeft: iconRect.left, iconRight: iconRect.right, titleLeft: titleRect.left, titleRight: titleRect.right, titleWidth: titleRect.width };
  }, title);

  // Host view / project section: an arrow-less workspace keeps the exact slot of one with an arrow.
  assert.equal(await page.getByRole('button', { name: '展开会话 等待有会话', exact: true }).count(), 1);
  assert.equal(await page.getByRole('button', { name: '展开会话 等待无会话', exact: true }).count(), 0, 'the arrow is not drawn when no session is visible');
  const hostWith = await workspaceGeometry('等待有会话');
  const hostWithout = await workspaceGeometry('等待无会话');
  assert.ok(hostWith && hostWithout);
  assert.equal(Math.round(hostWithout.iconLeft), Math.round(hostWith.iconLeft), 'host view: workspace icons align with or without an arrow');
  assert.equal(Math.round(hostWithout.titleLeft), Math.round(hostWith.titleLeft), 'host view: workspace titles align with or without an arrow');
  assert.ok(hostWithout.titleLeft > hostWithout.iconLeft && hostWithout.titleWidth > 40);

  // Pinned section pair.
  const pinnedWithGeo = await workspaceGeometry('置顶有会话');
  const pinnedWithoutGeo = await workspaceGeometry('置顶无会话');
  assert.ok(pinnedWithGeo && pinnedWithoutGeo);
  assert.equal(Math.round(pinnedWithoutGeo.iconLeft), Math.round(pinnedWithGeo.iconLeft), 'pinned: icons align with or without an arrow');
  assert.equal(Math.round(pinnedWithoutGeo.titleLeft), Math.round(pinnedWithGeo.titleLeft), 'pinned: titles align with or without an arrow');
  assert.equal(await page.getByRole('button', { name: '展开会话 置顶无会话', exact: true }).count(), 0);
  // A pinned workspace prefixes its title with a Pin glyph; the session must clear even that title.
  await page.getByRole('button', { name: '展开会话 置顶有会话', exact: true }).first().click();
  await sessionRow(page, '置顶唯一会话').waitFor({ state: 'visible' });
  const pinnedSessionGeo = await sessionGeometry('置顶唯一会话');
  assert.ok(pinnedSessionGeo.iconLeft > pinnedWithGeo.iconLeft, `pinned session glyph is right of its workspace glyph: ${JSON.stringify({ pinnedWithGeo, pinnedSessionGeo })}`);
  assert.ok(pinnedSessionGeo.titleLeft > pinnedWithGeo.titleLeft, `pinned session title is right of the Pin-prefixed workspace title: ${JSON.stringify({ pinnedWithGeo, pinnedSessionGeo })}`);
  assert.equal(Math.round(pinnedSessionGeo.iconLeft - pinnedWithGeo.iconLeft), 18);
  assert.equal(Math.round(pinnedSessionGeo.titleLeft - pinnedWithGeo.titleLeft), 2, 'one level step clears the Pin glyph and its leading gap');

  // Expand the waiting workspace and measure real glyph/title origins.
  await page.getByRole('button', { name: '展开会话 等待有会话', exact: true }).click();
  await sessionRow(page, '对齐父会话').waitFor({ state: 'visible' });
  const wsGeo = await workspaceGeometry('等待有会话');
  const pGeo = await sessionGeometry('对齐父会话');
  const cGeo = await sessionGeometry('对齐子会话');
  const gGeo = await sessionGeometry('对齐孙会话');
  assert.ok(wsGeo && pGeo && cGeo && gGeo);
  assert.ok(pGeo.iconLeft >= wsGeo.iconLeft + 17.5, `parent session glyph starts right of workspace glyph: ${JSON.stringify({ wsGeo, pGeo })}`);
  assert.ok(pGeo.titleLeft >= wsGeo.titleLeft + 17.5, `parent session title starts right of workspace title: ${JSON.stringify({ wsGeo, pGeo })}`);
  assert.equal(Math.round(pGeo.iconLeft - wsGeo.iconLeft), 18, 'parent session glyph is one shared step right of the workspace glyph');
  assert.equal(Math.round(pGeo.titleLeft - wsGeo.titleLeft), 18, 'parent session title is one shared step right of the workspace title');
  assert.equal(Math.round(cGeo.iconLeft - pGeo.iconLeft), 18, 'child glyph shifts one level right of its parent');
  assert.equal(Math.round(cGeo.titleLeft - pGeo.titleLeft), 18, 'child title shifts one level right of its parent');
  assert.equal(Math.round(gGeo.iconLeft - cGeo.iconLeft), 18, 'grandchild glyph shifts one level right again');
  assert.equal(Math.round(gGeo.titleLeft - cGeo.titleLeft), 18, 'grandchild title shifts one level right again');
  assert.ok(gGeo.titleWidth >= 48, `nested titles stay readable: ${JSON.stringify(gGeo)}`);
  await shot(page, 'r47-r2-alignment-host.png');

  // The arrow-less placeholder is a real click area of the workspace action.
  const placeholder = await page.evaluate(() => {
    const button = [...document.querySelectorAll('[role="button"]')].find((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开工作区 等待无会话，'));
    const icon = button.firstElementChild.getBoundingClientRect();
    const rect = button.getBoundingClientRect();
    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, iconLeft: icon.left, height: rect.height };
  });
  assert.equal(Math.round(placeholder.iconLeft - placeholder.left), 28, 'without an arrow the workspace action reserves the full 28px arrow slot before its glyph');
  await page.mouse.click((placeholder.left + placeholder.iconLeft) / 2, (placeholder.top + placeholder.bottom) / 2);
  await page.waitForFunction(() => window.fixture.openedWorkspaces.some((ref) => ref.key === '["h1","w-wait-empty"]'));

  // Status view: pinned pair and waiting-group pair keep the same alignment.
  await page.getByRole('button', { name: '按状态', exact: true }).click();
  await page.getByRole('button', { name: '切换状态 等待中', exact: true }).waitFor({ state: 'visible' });
  const statusWith = await workspaceGeometry('等待有会话');
  const statusWithout = await workspaceGeometry('等待无会话');
  assert.ok(statusWith && statusWithout);
  assert.equal(Math.round(statusWithout.iconLeft), Math.round(statusWith.iconLeft), 'status view: workspace icons align with or without an arrow');
  assert.equal(Math.round(statusWithout.titleLeft), Math.round(statusWith.titleLeft), 'status view: workspace titles align with or without an arrow');
  const statusPinnedWith = await workspaceGeometry('置顶有会话');
  const statusPinnedWithout = await workspaceGeometry('置顶无会话');
  assert.equal(Math.round(statusPinnedWithout.iconLeft), Math.round(statusPinnedWith.iconLeft), 'status view pinned: icons align');
  assert.equal(Math.round(statusPinnedWithout.titleLeft), Math.round(statusPinnedWith.titleLeft), 'status view pinned: titles align');
  // Clicking the arrow-less placeholder in the status view still opens that workspace.
  const beforeOpen = await page.evaluate(() => window.fixture.openedWorkspaces.length);
  await page.evaluate(() => {
    const button = [...document.querySelectorAll('[role="button"]')].find((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开工作区 等待无会话，'));
    const rect = button.getBoundingClientRect();
    const iconLeft = button.firstElementChild.getBoundingClientRect().left;
    return { x: (rect.left + iconLeft) / 2, y: (rect.top + rect.bottom) / 2 };
  }).then(({ x, y }) => page.mouse.click(x, y));
  await page.waitForFunction((count) => window.fixture.openedWorkspaces.length > count, beforeOpen);
  await shot(page, 'r47-r2-alignment-status.png');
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
  const parent = makeAgent(cascadeWs, 'cascade-parent', { title: '父编排会话', status: 'idle', lastActivityAt: nowIso });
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
  const keepAgent = makeAgent(keepWs, 'keep-agent', { title: '保留会话', status: 'idle', lastActivityAt: nowIso });
  const dropAgent = makeAgent(dropWs, 'drop-agent', { title: '待删会话', status: 'idle', lastActivityAt: nowIso });
  const offlineAgent = makeAgent(offlineWs, 'offline-agent', { title: '离线会话', status: 'idle', lastActivityAt: nowIso });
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
  const idle = makeAgent(local, 'a-idle', { title: '空闲整理文档', status: 'idle', lastActivityAt: iso(30) });
  const closed = makeAgent(local, 'a-closed', { title: '休眠的会话', status: 'closed', lastActivityAt: iso(120) });
  const failed = makeAgent(local, 'a-error', { title: '出错的构建', status: 'error', lastActivityAt: iso(180) });
  const background = makeAgent(local, 'a-bg', { title: '后台助手', status: 'running', background: true, lastActivityAt: iso(1) });
  const remoteRun = makeAgent(remote, 'b-run', { title: '远端运行任务', status: 'running', lastActivityAt: iso(3) });
  const crossChild = makeAgent(remote, 'b-cross', {
    title: '跨主机子任务', status: 'idle', parentAgent: run.ref, lastActivityAt: iso(4),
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

  // R160: the right side is the active/total CountBadge; the old second-line
  // summary is removed and new-result/idle rows do not fill the numerator.
  const localCount = await workspaceRowCount(page, '桌面工作区');
  assert.equal(localCount?.text, '3/5', 'local count: needs-attention + error + running = 3 active of 5 visible (hidden background helper excluded)');
  const remoteCount = await workspaceRowCount(page, '远端工作区');
  assert.equal(remoteCount?.text, '1/2', 'remote count includes the cross-host child in its own visible total: 1 running of 2');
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
    '等待授权', '出错的构建', '正在修复登录', '空闲整理文档', '休眠的会话',
  ], 'needs-attention first, then error, then running, then the rest by recent activity');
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
  const closedInfo = await iconInfo('休眠的会话');
  assert.ok(closedInfo.icons.includes('Circle'), 'closed row uses the neutral idle circle');
  assert.ok(!closedInfo.icons.includes('X') && !closedInfo.icons.includes('Check') && closedInfo.spinner === 0);
  assert.ok(closedInfo.label.includes('，空闲，'), 'closed row is presented as idle');
  assert.ok(!/出错|失败|已结束|已完成/.test(closedInfo.label), 'closed never claims an error or a finished state');
  assert.ok(closedInfo.text.includes('前'), 'closed row shows relative time');

  // Same-host menu: open, copy id, archive only — no rename, no interrupt.
  const openMenu = async (title) => {
    await page.getByRole('button', { name: `会话操作 ${title}`, exact: true }).first().click();
    await page.getByRole('menuitem', { name: '打开', exact: true }).waitFor({ state: 'visible' });
  };
  await openMenu('正在修复登录');
  const menuItems = await page.getByRole('menuitem').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')));
  assert.deepEqual(menuItems, ['打开', '复制会话 ID', '归档会话'], 'session menu offers only the three required actions');
  assert.equal(await page.getByRole('menuitem', { name: /重命名|中断/ }).count(), 0);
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
  assert.equal(await page.getByText(/将一并归档|另有|跨主机子会话未计入/).count(), 0, 'removed verbose cross-host/zero-count paragraphs are absent');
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

  // Cross-host: remote workspace keeps its own nested rows and labels the child's origin.
  await page.getByRole('button', { name: '展开会话 远端工作区', exact: true }).click();
  await sessionRow(page, '跨主机子任务').waitFor({ state: 'visible' });
  const crossRow = sessionRow(page, '跨主机子任务');
  assert.ok((await crossRow.innerText()).includes('来自 主机一'), 'cross-host child names its parent host');
  assert.ok((await crossRow.innerText()).includes('跨主机子任务'));
  await crossRow.click();
  await page.waitForFunction(() => window.fixture.openedAgents.some((ref) => ref.key === '["h2","b-cross"]'));
  const crossRef = await page.evaluate(() => window.fixture.openedAgents.find((ref) => ref.key === '["h2","b-cross"]'));
  assert.equal(crossRef.hostId, 'h2');
  assert.equal(crossRef.id, 'b-cross');
  assert.ok(await page.getByText('来自 主机一', { exact: true }).isVisible());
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
  await sessionRow(page, '未命名会话').waitFor({ state: 'visible' });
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
  assert.ok(mobileGeometry.sessionIcon >= mobileGeometry.workspaceIcon + 17.5, `390: session status icon starts right of the workspace icon: ${JSON.stringify(mobileGeometry)}`);
  assert.ok(mobileGeometry.sessionTitle >= mobileGeometry.workspaceTitle + 17.5, `390: session title starts right of the workspace title: ${JSON.stringify(mobileGeometry)}`);
  const blankTitle = await titleRect('未命名会话');
  assert.ok(blankTitle && blankTitle.width > 0, 'blank title fallback is visible at 390');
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

test('R47: 显示更多只限制空闲顶层会话，需处理/运行中/出错始终可见', { timeout: 90000 }, async () => {
  const { page, errors } = await openPage();
  const now = Date.now();
  const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  const p1 = makeProject('p1', '演示项目');
  const ws = makeWorkspace(p1, 'w-many', 'running', { title: '多会话工作区' });
  const agents = [];
  for (let i = 1; i <= 8; i += 1) {
    agents.push(makeAgent(ws, `idle-${i}`, { title: `空闲会话 ${i}`, status: 'idle', lastActivityAt: iso(i) }));
  }
  agents.push(makeAgent(ws, 'old-attention', { title: '旧需处理', status: 'idle', requiresAttention: true, attentionReason: 'permission', lastActivityAt: iso(500) }));
  agents.push(makeAgent(ws, 'old-running', { title: '旧运行中', status: 'running', lastActivityAt: iso(400) }));
  agents.push(makeAgent(ws, 'old-error', { title: '旧出错', status: 'error', lastActivityAt: iso(180) }));
  await seedAndMount(page, { data: { hosts: [{ serverId: 'h1', label: '主机一', status: 'online' }], projects: [p1], workspaces: [ws], agents } });
  assert.equal((await workspaceRowCount(page, '多会话工作区'))?.text, '3/11', 'R160: needs-attention + error + running = 3 active of 11 visible');
  await page.getByRole('button', { name: '展开会话 多会话工作区', exact: true }).click();
  await sessionRow(page, '旧运行中').waitFor({ state: 'visible' });
  const visibleFirst = await sessionTitlesInOrder(page);
  assert.equal(visibleFirst.length, 8, `8 top-level rows shown: ${visibleFirst.join(',')}`);
  for (const required of ['旧需处理', '旧运行中', '旧出错', '空闲会话 1', '空闲会话 5']) {
    assert.ok(visibleFirst.includes(required), `${required} stays visible`);
  }
  for (const hidden of ['空闲会话 6', '空闲会话 7', '空闲会话 8']) {
    assert.ok(!visibleFirst.includes(hidden), `${hidden} waits behind show more`);
    assert.equal(await page.getByText(hidden, { exact: true }).count(), 0);
  }
  assert.deepEqual(visibleFirst.slice(0, 3), ['旧需处理', '旧出错', '旧运行中'], 'actionable warnings come first, then error, then running');
  assert.ok(visibleFirst.indexOf('空闲会话 1') < visibleFirst.indexOf('空闲会话 5'));
  const more = page.getByRole('button', { name: '显示更多', exact: true });
  assert.equal(await more.count(), 1);
  await shot(page, 'r47-show-more-capped.png');
  await more.click();
  await page.waitForFunction(() => document.querySelectorAll('[role="button"][aria-label^="打开会话 "]').length === 11);
  const visibleAll = await sessionTitlesInOrder(page);
  assert.equal(visibleAll.length, 11);
  for (const title of ['空闲会话 6', '空闲会话 7', '空闲会话 8']) assert.ok(visibleAll.includes(title));
  assert.equal(await page.getByRole('button', { name: '显示更多', exact: true }).count(), 0);
  await shot(page, 'r47-show-more-all.png');
  assert.deepEqual(errors, []);
  await page.close();
});

test('R47: 子会话缩进最多两级，跨主机子会话标注来自父主机并留在自己的主机', { timeout: 90000 }, async () => {
  const { page, errors } = await openPage();
  const now = Date.now();
  const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  const p1 = makeProject('p1', '演示项目');
  const p2 = makeProject('p2', '远端项目', 'h2');
  const local = makeWorkspace(p1, 'w-tree', 'done', { title: '树形工作区' });
  const remote = makeWorkspace(p2, 'w-remote-tree', 'done', { title: '远端树工作区' });
  const parent = makeAgent(local, 'parent', { title: '父会话', status: 'idle', lastActivityAt: iso(1) });
  const child = makeAgent(local, 'child', { title: '子会话', status: 'idle', parentAgent: parent.ref, lastActivityAt: iso(2) });
  const grandchild = makeAgent(local, 'grandchild', { title: '孙会话', status: 'idle', parentAgent: child.ref, lastActivityAt: iso(3) });
  const great = makeAgent(local, 'great', { title: '曾孙会话', status: 'idle', parentAgent: grandchild.ref, lastActivityAt: iso(4) });
  const other = makeAgent(local, 'other', { title: '其他会话', status: 'idle', lastActivityAt: iso(5) });
  const bgParent = makeAgent(local, 'bg-parent', { title: '后台父会话', status: 'idle', background: true, lastActivityAt: iso(6) });
  const bgChild = makeAgent(local, 'bg-child', { title: '后台父之子', status: 'idle', parentAgent: bgParent.ref, lastActivityAt: iso(7) });
  const remoteParent = makeAgent(remote, 'remote-parent', { title: '远端父会话', status: 'idle', lastActivityAt: iso(8) });
  const crossChild = makeAgent(remote, 'remote-cross', { title: '跨主机留守子会话', status: 'idle', parentAgent: parent.ref, lastActivityAt: iso(9) });
  await seedAndMount(page, {
    data: { hosts: [{ serverId: 'h1', label: '主机一', status: 'online' }, { serverId: 'h2', label: '主机二', status: 'online' }], projects: [p1, p2], workspaces: [local, remote], agents: [parent, child, grandchild, great, other, bgParent, bgChild, remoteParent, crossChild] },
  });
  await page.getByRole('button', { name: '展开会话 树形工作区', exact: true }).click();
  await sessionRow(page, '父会话').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: '展开会话 远端树工作区', exact: true }).click();
  await sessionRow(page, '跨主机留守子会话').waitFor({ state: 'visible' });
  const order = await sessionTitlesInOrder(page);
  assert.deepEqual(order.slice(0, 4), ['父会话', '子会话', '孙会话', '曾孙会话'], `nested depth-first order: ${order.join(',')}`);
  assert.ok(order.includes('其他会话'));
  assert.ok(order.includes('后台父之子'), 'a child of the hidden background parent is promoted to top level');
  assert.ok(!order.includes('后台父会话'), 'the background parent stays hidden');
  const leftOf = async (title) => {
    const box = await page.evaluate((t) => {
      const el = [...document.querySelectorAll('[role="button"]')].find((node) => (node.getAttribute('aria-label') ?? '').startsWith(`打开会话 ${t}，`));
      return el ? el.getBoundingClientRect().left : null;
    }, title);
    assert.ok(box !== null, `row ${title} present`);
    return box;
  };
  const leftParent = await leftOf('父会话');
  const leftChild = await leftOf('子会话');
  const leftGrand = await leftOf('孙会话');
  const leftGreat = await leftOf('曾孙会话');
    assert.equal(Math.round(leftChild - leftParent), 18, 'direct child indents one step');
    assert.equal(Math.round(leftGrand - leftChild), 18, 'grandchild indents a second step');
  assert.equal(Math.round(leftGreat - leftGrand), 0, 'deeper descendants stay capped at two visual levels');
  assert.equal(await leftOf('其他会话'), leftParent, 'top-level rows share the base indent');
  const bgChildLeft = await leftOf('后台父之子');
  assert.equal(bgChildLeft, leftParent, 'a child of an invisible parent is rendered as top-level');
  const remoteBox = await page.evaluate(() => {
    const el = [...document.querySelectorAll('[role="button"]')].find((node) => (node.getAttribute('aria-label') ?? '').startsWith('打开会话 跨主机留守子会话，'));
    return el ? { left: el.getBoundingClientRect().left, text: el.innerText } : null;
  });
  assert.ok(remoteBox && remoteBox.text.includes('来自 主机一'), 'cross-host child is labelled with the parent host label');
  const remoteParentLeft = await leftOf('远端父会话');
  assert.equal(remoteBox.left, remoteParentLeft, 'cross-host child stays top-level in its own workspace');
  assert.equal(await page.getByRole('button', { name: /^打开会话 跨主机留守子会话，空闲，来自 主机一/ }).count(), 1);
  await shot(page, 'r47-nesting.png');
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
    makeAgent(backend, 'b-deploy', { title: '部署脚本', status: 'idle', lastActivityAt: iso(1) }),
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
  assert.ok(await page.getByRole('button', { name: '展开会话 前端工程', exact: true }).isVisible(), 'front is collapsed again after clearing search');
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
    assert.equal((await workspaceRowCount(page, '状态一览'))?.text, '3/28', `${viewportLabel}: needs-attention + error + running = 3 active of 28 visible; the twenty finished-unread rows never fill the numerator`);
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
    assert.ok(waiting.icons.includes('AlertCircle') && waiting.label.includes('，需处理，') && waiting.dots.length === 0, `${viewportLabel}: closed permission uses warning needs-attention`);
    const errored = await inspect('上次失败');
    assert.ok(errored.icons.includes('X') && errored.label.includes('，出错，') && errored.dots.length === 0, `${viewportLabel}: closed error uses the error glyph`);
    const active = await inspect('正在执行的会话');
    assert.equal(active.spinner, 1);
    assert.ok(active.label.includes('，运行中，') && active.dots.length === 0);
    const unread = await inspect('已完成待查看 01');
    assert.equal(unread.dots.length, 1, `${viewportLabel}: finished unread uses the quiet unread dot`);
    assert.equal(unread.spinner, 0);
    assert.ok(!unread.icons.includes('AlertCircle') && !unread.icons.includes('X') && !unread.icons.includes('Check'), `${viewportLabel}: unread result is not warning, error or finished check`);
    assert.ok(unread.label.includes('，有新结果，'), `${viewportLabel}: accessible status label is 有新结果`);
    assert.ok(unread.dots[0].width >= 6 && unread.dots[0].width <= 8 && unread.dots[0].width === unread.dots[0].height, `${viewportLabel}: unread marker is a small dot`);
    assert.equal(unread.dots[0].background, 'rgb(22, 163, 74)', 'unread dot uses the quiet accent, not warning or danger color');
    await shot(page, `r47-r3-statuses-${viewportLabel}.png`);
    await page.getByRole('button', { name: '显示更多', exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('[role="button"][aria-label^="打开会话 "]').length === 28);
    const plainClosed = await inspect('普通休眠会话');
    assert.ok(plainClosed.icons.includes('Circle') && plainClosed.label.includes('，空闲，') && plainClosed.dots.length === 0, `${viewportLabel}: plain closed remains neutral idle with no unread marker`);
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

test('R47: R3-02 后台等待按宿主Clock等待态显示，优先于有新结果且不占五条名额（桌面与390）', { timeout: 120000 }, async () => {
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
    assert.equal((await workspaceRowCount(page, '等待状态一览'))?.text, '9/18', `${viewportLabel}: needs-attention + error + 2 running + 4 waiting + initializing = 9 active of 18 visible; new-result and idle rows are excluded`);
    await page.getByRole('button', { name: '展开会话 等待状态一览', exact: true }).click();
    await sessionRow(page, '等待授权').waitFor({ state: 'visible' });
    const expectedVisible = [
      '等待授权', '上次失败', '运行中并有后台', '正在运行',
      '启动中仍在等待', '结束但后台未停', '空闲但有后台', '休眠但后台仍跑',
      '普通启动中', '真正的新结果',
      '普通空闲任务 01', '普通空闲任务 02', '普通空闲任务 03', '普通空闲任务 04',
    ];
    assert.deepEqual(await sessionTitlesInOrder(page), expectedVisible,
      `${viewportLabel}: permission > error > running > waiting(Clock) > initializing > real new result > idle; waiting outranks initializing/new-result/idle regardless of age`);
    assert.equal(await page.getByRole('button', { name: /^打开会话 / }).count(), 14, `${viewportLabel}: nine exempt rows + five limited slots`);
    assert.equal(await sessionRow(page, '普通空闲任务 05').count(), 0, `${viewportLabel}: older idle rows remain behind show more`);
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
    assert.ok(realNew.label.includes('，有新结果，') && !realNew.icons.includes('Clock'));
    await shot(page, `r47-r5-waiting-${viewportLabel}.png`);
    await page.getByRole('button', { name: '显示更多', exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('[role="button"][aria-label^="打开会话 "]').length === 18);
    assert.ok((await inspect('休眠但后台仍跑')).icons.includes('Clock'), `${viewportLabel}: waiting survives show all with the same Clock style`);
    assert.ok((await inspect('普通空闲任务 08')).label.includes('，空闲，'), `${viewportLabel}: ordinary idle remains neutral`);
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
  const h1Root = makeAgent(w1, 'same', { title: '甲主机根会话', status: 'idle', lastActivityAt: nowIso });
  const h1Dup = makeAgent(w1, 'dup', { title: '甲主机本机子会话', status: 'idle', parentAgent: h1Root.ref, lastActivityAt: nowIso });
  const h1Grandchild = makeAgent(w1, 'lc', { title: '甲主机孙会话', status: 'idle', parentAgent: h1Dup.ref, lastActivityAt: nowIso });
  const h2SameRoot = makeAgent(w2, 'same', { title: '乙主机同名根', status: 'idle', lastActivityAt: nowIso });
  const h2SameChild = makeAgent(w2, 'uc', { title: '乙主机同名根的子会话', status: 'idle', parentAgent: h2SameRoot.ref, lastActivityAt: nowIso });
  const h2RemoteDup = makeAgent(w2, 'dup', { title: '乙主机跨主机子会话', status: 'running', parentAgent: h1Root.ref, lastActivityAt: nowIso });
  const h2RemoteChild = makeAgent(w2, 'rc', { title: '乙主机跨主机孙会话', status: 'idle', parentAgent: h2RemoteDup.ref, lastActivityAt: nowIso });
  await seedAndMount(page, {
    data: {
      hosts: [{ serverId: 'h1', label: '主机一', status: 'online' }, { serverId: 'h2', label: '主机二', status: 'online' }],
      projects: [p1, p2], workspaces: [w1, w2],
      agents: [h1Root, h1Dup, h1Grandchild, h2SameRoot, h2SameChild, h2RemoteDup, h2RemoteChild],
    },
  });
  await page.getByRole('button', { name: '展开会话 主机一工作区', exact: true }).click();
  await page.getByRole('button', { name: '展开会话 主机二工作区', exact: true }).click();
  await sessionRow(page, '甲主机本机子会话').waitFor({ state: 'visible' });
  await sessionRow(page, '乙主机跨主机子会话').waitFor({ state: 'visible' });
  assert.equal(await sessionRow(page, '甲主机根会话').count(), 1);
  assert.equal(await sessionRow(page, '乙主机同名根').count(), 1);
  // Both bare "dup" rows coexist; the h2 cross-host row shows its h1 origin.
  assert.ok((await sessionRow(page, '乙主机跨主机子会话').getAttribute('aria-label')).includes('来自 主机一'));
  await sessionRow(page, '乙主机跨主机子会话').click();
  await page.waitForFunction(() => window.fixture.openedAgents.some((ref) => ref.hostId === 'h2' && ref.id === 'dup'));
  assert.deepEqual(await page.evaluate(() => window.fixture.openedAgents.at(-1)), h2RemoteDup.ref, 'row jump passes the full h2 agent ref, not bare dup');

  const openArchiveDialog = async (title) => {
    await page.getByRole('button', { name: `会话操作 ${title}`, exact: true }).click();
    await page.getByRole('menuitem', { name: '归档会话', exact: true }).click();
    await page.getByText(`归档「${title}」？`, { exact: true }).waitFor({ state: 'visible' });
  };
  const cancelDialog = async (title) => {
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await page.getByText(`归档「${title}」？`, { exact: true }).waitFor({ state: 'detached' });
  };

  // h1 root id "same": local h1 L→LC (2 archived) + one entire h2 branch
  // Rrem→RC (2 cross-host). h2 unrelated root also named "same" is excluded.
  await openArchiveDialog('甲主机根会话');
  assert.ok(await page.getByText('连同 2 个子会话', { exact: true }).isVisible(), 'host-qualified cascade still counts only h1 L and LC (2), never h2 same-id rows');
  assert.equal(/另有|跨主机|将一并归档/.test(await page.evaluate(() => document.querySelector('[data-rn-modal]').innerText)), false, 'cross-host disclosure removed from compact copy');
  await shot(page, 'r47-r5-cross-host-id-root.png');
  await cancelDialog('甲主机根会话');

  // h2 unrelated root id "same" owns only uc; it must not absorb h1's rows.
  await openArchiveDialog('乙主机同名根');
  assert.ok(await page.getByText('连同 1 个子会话', { exact: true }).isVisible());
  await cancelDialog('乙主机同名根');

  // h1 local child id "dup" owns only LC; h2's same-id Rrem/RC branch is not
  // its child. Confirming removes exactly the h1 ref and leaves h2 visible.
  await openArchiveDialog('甲主机本机子会话');
  assert.ok(await page.getByText('连同 1 个子会话', { exact: true }).isVisible(), 'h1 dup archives only its one local child LC');
  assert.equal(/另有|跨主机|将一并归档/.test(await page.evaluate(() => document.querySelector('[data-rn-modal]').innerText)), false, 'no foreign branch belongs to h1 dup');
  await shot(page, 'r47-r5-cross-host-id-dup.png');
  await page.getByRole('button', { name: '归档', exact: true }).click();
  await page.waitForFunction(() => window.fixture.agentArchiveCalls.length === 1);
  assert.deepEqual(await page.evaluate(() => window.fixture.agentArchiveCalls[0]), {
    key: h1Dup.ref.key, id: 'dup', hostId: 'h1',
  });
  await sessionRow(page, '甲主机本机子会话').waitFor({ state: 'detached' });
  await sessionRow(page, '乙主机跨主机子会话').waitFor({ state: 'visible' });
  assert.equal(await sessionRow(page, '乙主机跨主机子会话').count(), 1, 'archiving h1 dup never removes h2 same-id row');
  assert.ok((await sessionRow(page, '乙主机跨主机子会话').getAttribute('aria-label')).includes('，运行中，'));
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
      const row = makeAgent(ws, id, { title, status, lastActivityAt: iso(seconds) });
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
  const normal = makeAgent(mixed, 'mx-normal', { title: '普通会话', status: 'idle', lastActivityAt: iso(1) });
  const helper = makeAgent(mixed, 'mx-bg', { title: '后台帮手', status: 'running', background: true, lastActivityAt: iso(2) });
  const lonely = makeAgent(onlyBg, 'bg-only', { title: '孤立后台会话', status: 'running', background: true, lastActivityAt: iso(3) });
  await seedAndMount(page, {
    data: { hosts: [{ serverId: 'h1', label: '主机一', status: 'online' }], projects: [p1], workspaces: [mixed, onlyBg], agents: [normal, helper, lonely] },
  });
  const mixedHidden = await workspaceRowCount(page, '混合工作区');
  assert.equal(mixedHidden?.text, '1', 'R160: only the normal idle session is visible while background sessions are off, so the numerator is 0 and only the grey total 1 is shown');
  assert.equal(mixedHidden?.spans.length, 1, 'a zero numerator renders a single grey total without a slash');
  assert.equal(mixedHidden?.spans[0].color, 'rgb(113, 113, 122)', 'zero-active total uses the muted foreground token');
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
  await waitWorkspaceCount(page, '混合工作区', '1/2');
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
  const target = makeAgent(ws, 'fail-target', { title: '待归档会话', status: 'idle', lastActivityAt: new Date().toISOString() });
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
  const onlineAgent = makeAgent(online, 'on-1', { title: '在线会话', status: 'idle', lastActivityAt: new Date().toISOString() });
  const offlineAgent = makeAgent(offline, 'off-1', { title: '离线缓存会话', status: 'closed', lastActivityAt: new Date(Date.now() - 120_000).toISOString() });
  await seedAndMount(page, {
    data: {
      hosts: [{ serverId: 'h1', label: '主机一', status: 'online' }, { serverId: 'h2', label: '主机二', status: 'offline' }],
      projects: [p1, p2], workspaces: [online, offline], agents: [onlineAgent, offlineAgent],
    },
  });
  assert.ok(await page.getByText('离线', { exact: true }).first().isVisible(), 'the offline host header names its status');
  await page.getByRole('button', { name: '展开会话 离线工作区', exact: true }).click();
  await sessionRow(page, '离线缓存会话').waitFor({ state: 'visible' });
  assert.ok(((await sessionRow(page, '离线缓存会话').getAttribute('aria-label')) ?? '').includes('，空闲，'), 'cached closed session still presents as idle while offline');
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
  const pAttention = makeAgent(pinned, 'p-attention', { title: '置顶需处理', status: 'idle', requiresAttention: true, attentionReason: 'permission', lastActivityAt: nowIso });
  const pClosed = makeAgent(pinned, 'p-closed', { title: '置顶休眠', status: 'closed', lastActivityAt: nowIso });
  const sAttention = makeAgent(waiting, 's-attention', { title: '状态需处理', status: 'idle', requiresAttention: true, attentionReason: 'permission', lastActivityAt: nowIso });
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
  assert.equal(await page.getByRole('button', { name: /^打开会话 置顶需处理，/ }).count(), 2);
  assert.equal(await page.getByRole('button', { name: /^打开会话 置顶休眠，/ }).count(), 2);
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
    return { run: pick('置顶运行'), attention: pick('置顶需处理'), closed: pick('置顶休眠') };
  });
  assert.equal(hostIcons.run.spinner, 1);
  assert.ok(hostIcons.attention.icons.includes('AlertCircle'));
  assert.ok(hostIcons.closed.icons.includes('Circle') && !hostIcons.closed.icons.includes('X') && hostIcons.closed.spinner === 0);
  await shot(page, 'r47-views-host.png');

  // --- status view ---
  await page.getByRole('button', { name: '按状态', exact: true }).click();
  await page.getByRole('button', { name: '切换状态 等待中', exact: true }).waitFor({ state: 'visible' });
  // Pinned workspace remains in the pinned section and stays expanded through the shared preference key.
  assert.equal(await page.getByRole('button', { name: /^打开会话 置顶运行，/ }).count(), 1, 'pinned stays expanded in the pinned section of status view');
  assert.ok(await page.getByRole('button', { name: '展开会话 状态工作区', exact: true }).isVisible(), 'status group exposes the same arrow');
  assert.equal((await workspaceRowCount(page, '状态工作区'))?.text, '1/2', 'R160: the status-group workspace carries the same active/total count');
  await page.getByRole('button', { name: '展开会话 状态工作区', exact: true }).click();
  await sessionRow(page, '状态需处理').waitFor({ state: 'visible' });
  assert.deepEqual(await page.evaluate(() => window.fixture.settings.values.expandedWorkspaceSessions), [pinned.ref.key, waiting.ref.key]);
  const statusIcons = await page.evaluate(() => {
    const pick = (title) => {
      const row = [...document.querySelectorAll('[role="button"]')].find((node) => (node.getAttribute('aria-label') ?? '').startsWith(`打开会话 ${title}，`));
      return [...row.querySelectorAll('[data-icon]')].map((node) => node.getAttribute('data-icon'));
    };
    return { attention: pick('状态需处理'), closed: pick('状态空闲') };
  });
  assert.ok(statusIcons.attention.includes('AlertCircle'));
  assert.ok(statusIcons.closed.includes('Circle') && !statusIcons.closed.includes('X'));
  assert.equal(await page.getByRole('button', { name: '会话操作 状态需处理', exact: true }).count(), 1, 'status view exposes the same session menu trigger');
  assert.equal(await page.getByRole('button', { name: '会话操作 置顶运行', exact: true }).count(), 1, 'pinned section exposes the same session menu trigger');
  await sessionRow(page, '状态空闲').click();
  await page.waitForFunction(() => window.fixture.openedAgents.some((ref) => ref.key === '["h1","s-closed"]'));
  await page.getByRole('button', { name: '会话操作 状态需处理', exact: true }).click();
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
  await sessionRow(page, '状态需处理').waitFor({ state: 'visible' });
  assert.equal(await page.getByRole('button', { name: /^打开会话 状态空闲，/ }).count(), 1);
  assert.deepEqual(await page.evaluate(() => window.fixture.settings.values.expandedWorkspaceSessions), [pinned.ref.key, waiting.ref.key]);
  assert.deepEqual(errors, []);
  await page.close();
});

test('R47: 会话增删不改变展开状态，重新挂载后从偏好恢复展开', { timeout: 90000 }, async () => {
  const { page, errors } = await openPage();
  const now = Date.now();
  const p1 = makeProject('p1', '演示项目');
  const ws = makeWorkspace(p1, 'w-stable', 'done', { title: '稳定工作区' });
  const keep = makeAgent(ws, 'keep', { title: '会保留的会话', status: 'idle', lastActivityAt: new Date(now - 60_000).toISOString() });
  const remove = makeAgent(ws, 'remove', { title: '将被归档的会话', status: 'idle', lastActivityAt: new Date(now - 120_000).toISOString() });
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
  await waitWorkspaceCount(page, '稳定工作区', '1/2');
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
            status: 'idle', backgroundWork: { count: 0 }, background: false,
            createdAt: stamp, updatedAt: stamp, lastActivityAt: stamp,
            title: `会话 ${h + 1}-${w + 1}-${a + 1}`, cwd: ws.directory, model: null, currentModeId: null,
            thinkingOptionId: null, requiresAttention: false, attentionReason: null, parentAgentId: null, labels: {}, metadata: {},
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
    const initial = {
      mountMs,
      renders: summarizeLog(),
      useAgentsCalls: controls.useAgentsCalls,
      domSessionRows: document.querySelectorAll('[role="button"][aria-label^="打开会话 "]').length,
      domWorkspaceRows: document.querySelectorAll('[role="button"][aria-label^="打开工作区 "]').length,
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
        if ([...document.querySelectorAll('[data-testid="workspace-session-count"]')].some((node) => node.textContent === '1/5')) {
          clearTimeout(deadline);
          requestAnimationFrame(resolve);
        } else {
          requestAnimationFrame(check);
        }
      };
      check();
    });
    const updateMs = performance.now() - updateStart;
    const update = { updateMs, renders: summarizeLog(), useAgentsCalls: controls.useAgentsCalls };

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
  return {
    aria: row.getAttribute('aria-label') ?? '',
    icons: [...row.querySelectorAll('[data-icon]')].map((node) => node.getAttribute('data-icon')),
    clockColor: clock ? getComputedStyle(clock).color : null,
    spinner: row.querySelectorAll('[data-activity-indicator="true"]').length,
    dots: row.querySelectorAll('[data-testid="session-new-result-dot"]').length,
    innerText: row.innerText,
  };
});

test('R47: R160 跨主机子会话运行让父会话等待中，工作区有效状态在主机/项目/置顶/状态视图与计数一致（390浅色/桌面深色/按状态截图）', { timeout: 240000 }, async () => {
  const LIGHT_RUNNING = 'rgb(37, 99, 235)';
  const LIGHT_WAITING = 'rgb(14, 116, 144)';
  const LIGHT_MUTED = 'rgb(113, 113, 122)';
  const DARK_RUNNING = 'rgb(96, 165, 250)';
  const DARK_WAITING = 'rgb(34, 211, 238)';
  const DARK_MUTED = 'rgb(156, 163, 175)';

  // --- 390×844 light: pinned workspace, 4 visible sessions (1 waiting, 1 running, 2 idle) ---
  const scene = r160Scene();
  const light = await openPage({ width: 390, height: 844 });
  await setFrameWidth(light.page, 390);
  await seedAndMount(light.page, {
    prefs: defaultPrefs({
      expandedWorkspaceSessions: [scene.pinned.ref.key],
      collapsedProjects: [scene.p1.ref.key, scene.p2.ref.key],
    }),
    data: scene.data,
  });
  const pinnedCount = await workspaceRowCount(light.page, '杂项');
  assert.equal(pinnedCount?.text, '2/4', 'pinned workspace: 1 derived-waiting parent + 1 running = 2 active of 4 visible sessions');
  assert.equal(pinnedCount?.spans.length, 2);
  assert.equal(pinnedCount?.spans[0].text, '2');
  assert.equal(pinnedCount?.spans[0].color, LIGHT_RUNNING, 'the numerator takes the most urgent active kind (running outranks waiting) and uses indicatorColor("running")');
  assert.equal(pinnedCount?.spans[0].fontWeight, '600');
  assert.equal(pinnedCount?.spans[1].text, '/4');
  assert.equal(pinnedCount?.spans[1].color, LIGHT_MUTED, 'the denominator stays muted');
  assert.ok(pinnedCount.right <= 390 + 0.5, `count stays inside the 390 frame: ${pinnedCount.right}`);
  assert.equal(pinnedCount?.aria, '打开工作区 杂项，等待中，2 个活跃，共 4 个会话', 'R160 accessible name: title, effective status, active, total');

  const pinnedVisual = await readWorkspaceVisual(light.page, '杂项');
  assert.ok(pinnedVisual);
  assert.ok(pinnedVisual.icons.some((icon) => icon.name === 'Clock'), 'native done + derived waiting shows the static Clock on the workspace row');
  assert.equal(pinnedVisual.icons.find((icon) => icon.name === 'Clock').color, LIGHT_WAITING, 'workspace Clock uses indicatorVisual("waiting") calm cyan');
  assert.equal(pinnedVisual.icons.some((icon) => icon.name === 'Check'), false, 'the native done check is replaced by the effective waiting Clock');
  assert.equal(pinnedVisual.spinner, 0, 'the workspace row uses the static waiting glyph, not the running spinner');
  assert.equal(pinnedVisual.background, 'rgba(14, 116, 144, 0.05)', 'row tint follows the effective waiting indicator');
  assert.equal(pinnedVisual.titleWeight, '500', 'effective active state uses the active title weight');
  assert.ok(pinnedVisual.innerText.includes('杂项'));
  assert.ok(!pinnedVisual.innerText.includes('等待中'), 'no default status text label remains on the right side');
  assert.equal(await light.page.getByText(/个会话 · .*运行中/).count(), 0, 'the old second-line summary text is gone');
  assert.equal(await light.page.getByText('等待中', { exact: true }).count(), 0, 'no standalone default waiting badge is rendered');

  assert.deepEqual(await sessionTitlesInOrder(light.page), ['生成发布截图', '整理本周计划', '回顾昨日记录', '归档旧笔记'],
    'effective order: running, then derived waiting (Clock), then idle by recent activity');
  const waitingParent = await readSessionVisual(light.page, '整理本周计划');
  assert.ok(waitingParent.icons.includes('Clock') && waitingParent.icons.length === 1, 'the idle parent with a running cross-host child shows only the Clock glyph');
  assert.equal(waitingParent.spinner, 0);
  assert.equal(waitingParent.dots, 0, 'derived waiting never renders the quiet new-result dot');
  assert.equal(waitingParent.clockColor, LIGHT_WAITING);
  assert.ok(waitingParent.aria.includes('，等待中，'), `parent reads as waiting: ${waitingParent.aria}`);
  const runningSession = await readSessionVisual(light.page, '生成发布截图');
  assert.equal(runningSession.spinner, 1);
  assert.ok(runningSession.aria.includes('，运行中，'));
  const idleSession = await readSessionVisual(light.page, '回顾昨日记录');
  assert.ok(idleSession.icons.includes('Circle') && idleSession.icons.length === 1);
  assert.ok(idleSession.aria.includes('，空闲，'));
  const closedSession = await readSessionVisual(light.page, '归档旧笔记');
  assert.ok(closedSession.icons.includes('Circle') && closedSession.aria.includes('，空闲，'));

  // Project / host / pinned headers all read the same effective waiting status and counts.
  const pinnedHeader = await headerCount(light.page, '切换置顶分组', 'pinned-count');
  assert.equal(pinnedHeader?.text, '1/1');
  assert.equal(pinnedHeader?.spans[0].color, LIGHT_WAITING, 'pinned count colour comes from the effective waiting indicator');
  assert.equal(pinnedHeader?.aria, '切换置顶分组，1 活跃，共 1 个');
  const hostH1 = await headerCount(light.page, '主机 公司-pc', 'host-count');
  assert.equal(hostH1?.text, '2/2', 'host one: both native-done/attention workspaces are effectively waiting and active');
  assert.equal(hostH1?.spans[0].color, LIGHT_WAITING);
  const hostH2 = await headerCount(light.page, '主机 家-pc', 'host-count');
  assert.equal(hostH2?.text, '1/1');
  assert.equal(hostH2?.spans[0].color, LIGHT_RUNNING);
  const projectP1 = await headerCount(light.page, '切换项目 侧边栏演示', 'project-count');
  assert.equal(projectP1?.text, '2/2');
  assert.equal(projectP1?.spans[0].color, LIGHT_WAITING);
  const projectP2 = await headerCount(light.page, '切换项目 远端项目', 'project-count');
  assert.equal(projectP2?.text, '1/1');
  assert.equal(projectP2?.spans[0].color, LIGHT_RUNNING);
  assert.ok(Math.abs(pinnedCount.right - hostH1.right) <= 0.5, `390 light: workspace count right ${pinnedCount.right} aligns with host count right ${hostH1.right}`);
  await shot(light.page, 'r8-pinned-390-light.png');
  assert.deepEqual(light.errors, []);
  await light.page.close();

  // --- 1280×900 dark: same scene with the dark host theme tokens ---
  const dark = await openPage({ width: 1280, height: 900 });
  await applyTheme(dark.page, 'dark');
  await seedAndMount(dark.page, {
    prefs: defaultPrefs({
      expandedWorkspaceSessions: [scene.pinned.ref.key],
      collapsedProjects: [scene.p1.ref.key, scene.p2.ref.key],
    }),
    data: scene.data,
  });
  const darkCount = await workspaceRowCount(dark.page, '杂项');
  assert.equal(darkCount?.text, '2/4');
  assert.equal(darkCount?.spans[0].color, DARK_RUNNING, 'dark theme running numerator uses indicatorColor("running") #60A5FA');
  assert.equal(darkCount?.spans[1].color, DARK_MUTED);
  const darkVisual = await readWorkspaceVisual(dark.page, '杂项');
  assert.equal(darkVisual?.icons.find((icon) => icon.name === 'Clock')?.color, DARK_WAITING, 'dark theme waiting Clock uses #22D3EE');
  assert.equal(darkVisual?.background, 'rgba(34, 211, 238, 0.09)', 'dark waiting row tint');
  const darkPinnedHeader = await headerCount(dark.page, '切换置顶分组', 'pinned-count');
  assert.equal(darkPinnedHeader?.text, '1/1');
  assert.equal(darkPinnedHeader?.spans[0].color, DARK_WAITING);
  const darkHostH1 = await headerCount(dark.page, '主机 公司-pc', 'host-count');
  assert.equal(darkHostH1?.text, '2/2');
  assert.equal(darkHostH1?.spans[0].color, DARK_WAITING);
  assert.ok(Math.abs(darkCount.right - darkHostH1.right) <= 0.5, `desktop dark: workspace count right ${darkCount.right} aligns with host count right ${darkHostH1.right}`);
  const darkParent = await readSessionVisual(dark.page, '整理本周计划');
  assert.equal(darkParent.clockColor, DARK_WAITING, 'dark session Clock uses the dark waiting token');
  assert.ok(darkParent.aria.includes('，等待中，'));
  await shot(dark.page, 'r8-desktop-dark.png');
  assert.deepEqual(dark.errors, []);
  await dark.page.close();

  // --- status view: native attention + derived waiting is grouped under 等待中, never 待查看 ---
  const status = await openPage({ width: 1280, height: 900 });
  await seedAndMount(status.page, {
    prefs: defaultPrefs({ viewMode: 'status', expandedWorkspaceSessions: [scene.pinned.ref.key, scene.review.ref.key] }),
    data: scene.data,
  });
  await status.page.getByRole('button', { name: '切换状态 等待中', exact: true }).waitFor({ state: 'visible' });
  assert.ok(await status.page.getByRole('button', { name: '切换状态 运行中', exact: true }).isVisible());
  assert.equal(await status.page.getByRole('button', { name: '切换状态 待查看', exact: true }).count(), 0, 'the native attention workspace moved to 等待中 instead of staying in 待查看');
  assert.equal(await status.page.getByRole('button', { name: '切换状态 已完成', exact: true }).count(), 0, 'no native-done workspace remains in 已完成');
  assert.equal(await status.page.getByRole('button', { name: '切换状态 失败', exact: true }).count(), 0);
  const reviewVisual = await readWorkspaceVisual(status.page, '资料整理');
  assert.ok(reviewVisual);
  assert.ok(reviewVisual.icons.some((icon) => icon.name === 'Clock'), 'native attention + derived waiting shows Clock');
  assert.equal(reviewVisual.icons.some((icon) => icon.name === 'Check'), false, 'native attention green check is replaced by effective waiting');
  assert.equal(reviewVisual.background, 'rgba(14, 116, 144, 0.05)');
  assert.equal(reviewVisual.aria, '打开工作区 资料整理，等待中，2 个活跃，共 2 个会话');
  const reviewCount = await workspaceRowCount(status.page, '资料整理');
  assert.equal(reviewCount?.text, '2/2');
  assert.equal(reviewCount?.spans[0].color, LIGHT_RUNNING, 'the waiting parent + running child lead with running blue');
  const remoteVisual = await readWorkspaceVisual(status.page, '远端执行');
  assert.equal(remoteVisual?.spinner, 1, 'native running workspace keeps its spinner');
  assert.equal(remoteVisual?.background, 'rgba(37, 99, 235, 0.05)');
  assert.equal((await workspaceRowCount(status.page, '远端执行'))?.text, '1/1');
  assert.equal((await headerCount(status.page, '切换置顶分组', 'pinned-count'))?.text, '1/1', 'pinned section stays visible in status view with effective waiting');
  assert.equal((await workspaceRowCount(status.page, '杂项'))?.text, '2/4');
  const statusTitles = await sessionTitlesInOrder(status.page);
  assert.deepEqual(statusTitles.slice(0, 4), ['生成发布截图', '整理本周计划', '回顾昨日记录', '归档旧笔记'], 'pinned workspace stays expanded across views with the same order');
  assert.deepEqual(statusTitles.slice(4), ['校对发布说明', '运行校对子任务'], 'the waiting-group workspace expands with its waiting parent and nested running child');
  const reviewWaiting = await readSessionVisual(status.page, '校对发布说明');
  assert.ok(reviewWaiting.icons.includes('Clock') && reviewWaiting.aria.includes('，等待中，'));
  const reviewRunning = await readSessionVisual(status.page, '运行校对子任务');
  assert.equal(reviewRunning.spinner, 1);
  assert.ok(reviewRunning.aria.includes('，运行中，'));
  await shot(status.page, 'r8-status-view.png');
  assert.deepEqual(status.errors, []);
  await status.page.close();
});

test('R47: R160 工作区活跃数计数口径——全空闲灰总数、未读不计、混合取最紧急颜色、无会话不显示', { timeout: 120000 }, async () => {
  const now = Date.now();
  const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  const project = makeProject('p-count', '计数项目');
  const quiet = makeWorkspace(project, 'w-quiet', 'done', { title: '全空闲工作区' });
  const unread = makeWorkspace(project, 'w-unread', 'done', { title: '未读不计工作区' });
  const needs = makeWorkspace(project, 'w-needs', 'needs_input', { title: '需处理最紧急工作区' });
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
    makeAgent(error, 'e-1', { title: '出错会话', status: 'error', lastActivityAt: iso(9) }),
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
  await expectCount('未读不计工作区', '2', null);
  await expectCount('需处理最紧急工作区', '2/3', WARNING);
  await expectCount('出错最紧急工作区', '4/5', DANGER);
  await expectCount('运行最紧急工作区', '3/5', RUNNING_BLUE);
  await expectCount('等待最紧急工作区', '2/3', WAITING_CYAN);
  await expectCount('仅启动中工作区', '1/2', MUTED);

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
  assert.equal(idleHit?.aria, '打开工作区 前端工程，运行中，0 个活跃，共 1 个会话');

  await search.fill('前端');
  await waitWorkspaceCount(page, '前端工程', '2/3');
  assert.equal(await sessionOpenCount(page), 0, 'workspace-own match keeps the saved collapsed state until the arrow is clicked');
  assert.equal((await workspaceRowCount(page, '前端工程'))?.text, '2/3', 'workspace-own match counts every visible session of the workspace');
  await page.getByRole('button', { name: '展开会话 前端工程', exact: true }).click();
  await sessionRow(page, '日常整理').waitFor({ state: 'visible' });
  assert.equal(await sessionOpenCount(page), 3, 'expanding shows all three visible sessions');
  assert.equal((await workspaceRowCount(page, '前端工程'))?.text, '2/3', 'and the count still reflects those three rows');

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
      assert.equal(info.text, '3/5', `${context}: running + waiting + initializing = 3 active of 5 visible; unread/idle excluded`);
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
      assert.ok(host.spans.length === 2 && host.text === '1/1', `${context}: host count unchanged 1/1`);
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
    return {
      frame: box(document.querySelector('[data-testid="sidebar-view-frame"]')),
      workspaceOpen: box(openWorkspace),
      workspaceArrow: box(byLabel(`折叠会话 ${target}`)),
      workspaceMenu: box(byLabel(`工作区操作 ${target}`)),
      workspaceCount: box(countBadge),
      hostCount: box(hostCount),
      sessionOpen: box([...document.querySelectorAll('[role="button"]')]
        .find((node) => (node.getAttribute('aria-label') ?? '').startsWith(`打开会话 ${sessionTitle}，`))),
      sessionMenu: box(byLabel(`会话操作 ${sessionTitle}`)),
    };
  }, { target: longTitle, sessionTitle: '布局运行会话' });
  for (const key of ['workspaceOpen', 'workspaceArrow', 'workspaceMenu', 'sessionOpen', 'sessionMenu']) {
    assert.ok(touchGeometry[key], `touch: ${key} exists`);
    assert.ok(touchGeometry[key].height >= 44 - 0.1, `touch: ${key} hit height >= 44 (${touchGeometry[key].height})`);
    if (key !== 'workspaceOpen' && key !== 'sessionOpen') {
      assert.ok(touchGeometry[key].width >= 44 - 0.1, `touch: ${key} hit width >= 44 (${touchGeometry[key].width})`);
    }
  }
  assert.ok(touchGeometry.workspaceOpen.right <= touchGeometry.frame.right + 0.5);
  assert.ok(touchGeometry.workspaceCount && touchGeometry.workspaceCount.width > 0);
  assert.ok(Math.abs(touchGeometry.workspaceCount.right - touchGeometry.hostCount.right) <= 0.5, 'touch: the count still right-aligns with the host count');
  assert.equal((await workspaceRowCount(touch.page, longTitle))?.text, '3/5');
  await shot(touch.page, 'r8-touch-390.png');
  assert.deepEqual(touch.errors, []);
  await touch.page.close();
});
