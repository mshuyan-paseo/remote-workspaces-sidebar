/**
 * R154 — iPhone real-device regression: the sidebar toolbar's right-side
 * collapse/expand-all button fell onto a second line at 390px coarse pointer.
 *
 * Contract: the outer toolbar is permanently one strict row (nowrap). The five
 * filter/sort chips + divider live in a flex:1 minWidth:0 horizontal ScrollView;
 * the collapse-all button stays outside it at the far right with flexShrink:0
 * (>=44x44 on coarse pointers). 375/390 coarse iPhones show all five chips with
 * zero horizontal scrolling; 320/240 can smoothly scroll the chips horizontally
 * without wrapping or causing page/frame horizontal overflow. Desktop narrow
 * 240/280/320 toolbars also stay one line.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchHeadlessBrowser } from './launch-edge.mjs';

const evidenceDir = process.env.CA_EVIDENCE_DIR?.trim() || join(tmpdir(), 'r154-rws-evidence');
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
function toolbarFixture() {
  const nowIso = new Date().toISOString();
  const project = { ref: { kind: 'project', key: '["h1","p-toolbar"]', hostId: 'h1', id: 'p-toolbar' }, hostId: 'h1', displayName: '工具栏项目', rootPath: '/work/toolbar', kind: 'git', iconRevision: null };
  const ws = {
    ref: { kind: 'workspace', key: '["h1","w-toolbar"]', hostId: 'h1', id: 'w-toolbar' }, hostId: 'h1', project: project.ref,
    pinnedAt: null, labels: [], background: false, branch: null, createdAt: nowIso, lastPromptAt: nowIso, parentAgent: null, parentWorkspace: null,
    indicator: 'running', indicatorLabel: null, id: 'w-toolbar', projectId: project.ref.id, projectDisplayName: project.displayName,
    projectRootPath: project.rootPath, directory: project.rootPath, projectKind: 'git', kind: 'worktree', name: 'w-toolbar', title: '工具栏工作区',
    status: 'running', statusEnteredAt: nowIso, archivingAt: null, diffStat: null, metadata: {},
  };
  const agent = {
    ref: { kind: 'agent', key: '["h1","a-toolbar"]', hostId: 'h1', id: 'a-toolbar' }, hostId: 'h1', workspace: ws.ref, parentAgent: null,
    id: 'a-toolbar', workspaceId: ws.id, provider: 'dsh', status: 'running', backgroundWork: { count: 0 }, background: false,
    createdAt: nowIso, updatedAt: nowIso, lastActivityAt: nowIso, title: '工具栏会话', cwd: '/work/toolbar', model: null, currentModeId: null,
    thinkingOptionId: null, requiresAttention: false, attentionReason: null, parentAgentId: null, labels: {}, metadata: {},
  };
  return { hosts: [{ serverId: 'h1', label: '公司-pc', status: 'online' }], projects: [project], workspaces: [ws], agents: [agent] };
}
async function openPage(viewport, touch) {
  const page = await browser.newPage({ viewport, ...(touch ? { hasTouch: true } : {}) });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.setDefaultTimeout(10000);
  await page.goto(url);
  await page.waitForFunction(() => Boolean(window.fixture));
  return { page, errors };
}
async function seedAndMount(page) {
  await page.evaluate((data) => {
    window.fixture.seed({
      hosts: data.hosts, projects: data.projects, workspaces: data.workspaces, agents: data.agents,
      settingsValues: {
        viewMode: 'host', sort: 'recent', direction: 'desc', runningFirst: true,
        showBackgroundWorkspaces: false, collapsedHosts: [], collapsedProjects: [], collapsedGroups: [],
        showBackgroundSessions: false, expandedWorkspaceSessions: [], textSize: 'auto',
      },
    });
    window.fixture.mount();
  }, toolbarFixture());
  await page.locator('[data-testid="host-tree-toolbar"]').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: '按主机', exact: true }).waitFor({ state: 'visible' });
}
const shot = (page, name) => page.screenshot({ path: join(evidenceDir, name) });

async function readToolbar(page) {
  return page.evaluate(() => {
    const q = (id) => document.querySelector(`[data-testid="${id}"]`);
    const rect = (node) => { const r = node.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height, centerY: r.top + r.height / 2 }; };
    const toolbar = q('host-tree-toolbar');
    const scroll = q('host-tree-toolbar-scroll');
    const content = scroll?.querySelector('[data-scrollview-content="true"]') ?? null;
    const collapse = q('host-tree-collapse-all');
    const frame = q('sidebar-view-frame');
    const toolbarStyle = getComputedStyle(toolbar);
    const scrollStyle = getComputedStyle(scroll);
    const collapseStyle = getComputedStyle(collapse);
    const chips = ['按主机', '按状态', '最近 ↓', '名称', '运行优先'].map((label) => {
      const node = [...scroll.querySelectorAll('[role="button"]')].find((candidate) => candidate.getAttribute('aria-label') === label);
      if (!node) return { label, missing: true };
      const cs = getComputedStyle(node);
      return { label, rect: rect(node), height: rect(node).height, width: rect(node).width, minHeight: cs.minHeight, minWidth: cs.minWidth, flexShrink: cs.flexShrink, hitSlop: node.getAttribute('data-hitslop') };
    });
    return {
      toolbar: { rect: rect(toolbar), flexWrap: toolbarStyle.flexWrap, flexDirection: toolbarStyle.flexDirection, alignItems: toolbarStyle.alignItems, gap: toolbarStyle.gap, overflowX: toolbarStyle.overflowX },
      scroll: scroll ? {
        rect: rect(scroll), overflowX: scrollStyle.overflowX, overflowY: scrollStyle.overflowY, flexDirection: scrollStyle.flexDirection,
        flexGrow: scrollStyle.flexGrow, flexShrink: scrollStyle.flexShrink, minWidth: scrollStyle.minWidth,
        scrollWidth: scroll.scrollWidth, clientWidth: scroll.clientWidth, scrollHeight: scroll.scrollHeight, clientHeight: scroll.clientHeight,
        horizontalAttr: scroll.getAttribute('data-horizontal'), scrollLeft: scroll.scrollLeft, containsCollapse: collapse ? scroll.contains(collapse) : null,
      } : null,
      content: content ? { rect: rect(content), flexDirection: getComputedStyle(content).flexDirection, gap: getComputedStyle(content).gap, flexWrap: getComputedStyle(content).flexWrap } : null,
      collapse: collapse ? { rect: rect(collapse), flexShrink: collapseStyle.flexShrink, minWidth: collapseStyle.minWidth, minHeight: collapseStyle.minHeight, label: collapse.getAttribute('aria-label'), hitSlop: collapse.getAttribute('data-hitslop') } : null,
      chips,
      frame: rect(frame), docScrollWidth: document.documentElement.scrollWidth, bodyScrollWidth: document.body.scrollWidth, innerWidth: window.innerWidth,
      frameScrollWidth: frame.scrollWidth, frameClientWidth: frame.clientWidth,
    };
  });
}

function assertSingleLine(report, tag) {
  assert.equal(report.toolbar.flexWrap, 'nowrap', `${tag}: outer toolbar is strict nowrap`);
  assert.equal(report.toolbar.flexDirection, 'row', `${tag}: outer toolbar is a row`);
  assert.ok(report.scroll && report.collapse, `${tag}: scroll viewport and collapse-all button exist`);
  assert.equal(report.scroll.containsCollapse, false, `${tag}: collapse-all is outside the horizontal chip ScrollView`);
  assert.equal(report.collapse.flexShrink, '0', `${tag}: collapse-all never shrinks`);
  const all = [...report.chips.map((chip) => ({ name: `chip ${chip.label}`, rect: chip.rect })), { name: 'collapse all', rect: report.collapse.rect }];
  for (const entry of all) {
    assert.ok(entry.rect, `${tag}: ${entry.name} rendered`);
  }
  // Every control shares one horizontal line inside the toolbar box.
  for (const entry of all) {
    assert.ok(entry.rect.top >= report.toolbar.rect.top - 0.6 && entry.rect.bottom <= report.toolbar.rect.bottom + 0.6, `${tag}: ${entry.name} stays inside the single toolbar row (${JSON.stringify(entry.rect)} vs ${JSON.stringify(report.toolbar.rect)})`);
    assert.ok(Math.abs(entry.rect.centerY - report.collapse.rect.centerY) <= 1.2, `${tag}: ${entry.name} vertically centered with collapse-all (${entry.rect.centerY} vs ${report.collapse.rect.centerY})`);
  }
  // Chips never overlap each other; collapse stays to the right of the ScrollView viewport.
  for (let i = 0; i < report.chips.length; i += 1) {
    for (let j = i + 1; j < report.chips.length; j += 1) {
      const a = report.chips[i].rect; const b = report.chips[j].rect;
      const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      assert.ok(overlapX <= 0.5, `${tag}: ${report.chips[i].label} and ${report.chips[j].label} must not overlap horizontally (${overlapX})`);
    }
  }
  assert.ok(report.collapse.rect.left >= report.scroll.rect.right - 0.5, `${tag}: collapse-all is anchored at the right, after the scroll viewport (${report.collapse.rect.left} >= ${report.scroll.rect.right})`);
  assert.ok(report.collapse.rect.right <= report.frame.right + 0.5, `${tag}: collapse-all stays inside the frame`);
  assert.ok(report.scroll.rect.left >= report.frame.left - 0.5 && report.scroll.rect.right <= report.collapse.rect.left + 0.5, `${tag}: scroll viewport sits between frame left and collapse-all`);
  assert.ok(['auto', 'scroll'].includes(report.scroll.overflowX), `${tag}: chip ScrollView is horizontally scrollable (${report.scroll.overflowX})`);
  assert.equal(report.scroll.overflowY === 'auto' && report.scroll.flexDirection === 'column', false, `${tag}: chip ScrollView is not a vertical scrolling column`);
  // Page/frame never overflow horizontally even when inner chips scroll.
  assert.ok(report.docScrollWidth <= report.innerWidth + 1, `${tag}: document has zero horizontal overflow (${report.docScrollWidth} <= ${report.innerWidth})`);
  assert.ok(report.bodyScrollWidth <= report.innerWidth + 1, `${tag}: body has zero horizontal overflow (${report.bodyScrollWidth} <= ${report.innerWidth})`);
  assert.ok(report.frameScrollWidth <= report.frameClientWidth + 1, `${tag}: frame has zero horizontal overflow (${report.frameScrollWidth} <= ${report.frameClientWidth})`);
}

test('R154 Edge coarse iPhone toolbar: 320/360/375/390/430 permanent single line, collapse-all fixed right >=44px, 375/390 all five chips fully visible without horizontal scrolling, 320 scrolls smoothly, no overflow', { timeout: 240000 }, async () => {
  for (const entry of [
    { width: 320, height: 780 },
    { width: 360, height: 780 },
    { width: 375, height: 812 },
    { width: 390, height: 844 },
    { width: 430, height: 932 },
  ]) {
    const tag = `coarse-${entry.width}`;
    const { page, errors } = await openPage({ width: entry.width, height: entry.height }, true);
    await page.addStyleTag({ content: `[data-testid="sidebar-view-frame"]{width:${entry.width}px !important}` });
    await seedAndMount(page);
    assert.equal(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), true, `${tag}: coarse pointer active`);
    const report = await readToolbar(page);
    assertSingleLine(report, tag);
    assert.ok(Math.abs(report.frame.width - entry.width) <= 1, `${tag}: frame fills the phone width (${report.frame.width})`);
    // R153 user correction: restore the crisp v0.12.9 compact visuals on coarse
    // phones too (24..30px painted height); touch comfort comes from invisible
    // hitSlop and the effective hit boxes still reach >=44px.
    for (const chip of report.chips) {
      assert.ok(chip.rect.height >= 24 - 0.1 && chip.rect.height <= 30 + 0.1, `${tag}: chip ${chip.label} compact visual height 24..30 (${chip.rect.height})`);
      const hitSlop = JSON.parse(chip.hitSlop);
      assert.deepEqual(hitSlop, { top: 9, bottom: 9, left: 4, right: 4 }, `${tag}: chip ${chip.label} invisible hitSlop contract`);
      assert.ok(chip.rect.height + hitSlop.top + hitSlop.bottom >= 44 - 0.1, `${tag}: chip ${chip.label} effective hit height >=44 (${chip.rect.height + hitSlop.top + hitSlop.bottom})`);
      assert.ok(chip.rect.width + hitSlop.left + hitSlop.right >= 44 - 0.1, `${tag}: chip ${chip.label} effective hit width >=44 (${chip.rect.width + hitSlop.left + hitSlop.right})`);
    }
    assert.ok(report.collapse.rect.height >= 24 - 0.1 && report.collapse.rect.height <= 30 + 0.1, `${tag}: collapse-all compact visual height 24..30 (${report.collapse.rect.height})`);
    assert.ok(report.collapse.rect.width >= 24 - 0.1 && report.collapse.rect.width <= 30 + 0.1, `${tag}: collapse-all compact visual width 24..30 (${report.collapse.rect.width})`);
    const collapseHitSlop = JSON.parse(report.collapse.hitSlop);
    assert.deepEqual(collapseHitSlop, { top: 9, bottom: 9, left: 9, right: 9 }, `${tag}: collapse-all invisible hitSlop contract`);
    assert.ok(report.collapse.rect.height + collapseHitSlop.top + collapseHitSlop.bottom >= 44 - 0.1, `${tag}: collapse-all effective hit height >=44`);
    assert.ok(report.collapse.rect.width + collapseHitSlop.left + collapseHitSlop.right >= 44 - 0.1, `${tag}: collapse-all effective hit width >=44`);
    assert.ok(report.toolbar.rect.height >= 24 - 0.1 && report.toolbar.rect.height <= 30 + 0.1, `${tag}: toolbar is exactly one compact 26px row, not two lines (${report.toolbar.rect.height})`);
    assert.equal(report.collapse.label, '全部折叠');
    if (entry.width >= 375) {
      // Standard iPhone 375/390/430: all five chips + collapse button fully visible with ZERO horizontal scroll.
      assert.ok(report.scroll.scrollWidth <= report.scroll.clientWidth + 1, `${tag}: five chips need no horizontal scrolling (${report.scroll.scrollWidth} <= ${report.scroll.clientWidth})`);
      for (const chip of report.chips) {
        assert.ok(chip.rect.left >= report.scroll.rect.left - 0.5 && chip.rect.right <= report.scroll.rect.right + 0.5, `${tag}: chip ${chip.label} fully visible without scroll (${JSON.stringify(chip.rect)} in ${JSON.stringify(report.scroll.rect)})`);
      }
      assert.ok(report.content.rect.right <= report.scroll.rect.right + 1, `${tag}: chip content fits the scroll viewport`);
    } else if (report.scroll.scrollWidth > report.scroll.clientWidth + 1) {
      // 320/360 when tighter than content: chips scroll smoothly inside the left viewport, never wrapping.
      const before = report.scroll;
      const scrolled = await page.evaluate(() => {
        const scroll = document.querySelector('[data-testid="host-tree-toolbar-scroll"]');
        scroll.scrollLeft = scroll.scrollWidth;
        const last = [...scroll.querySelectorAll('[role="button"]')].find((node) => node.getAttribute('aria-label') === '运行优先');
        const sr = scroll.getBoundingClientRect(); const lr = last.getBoundingClientRect();
        return { scrollLeft: scroll.scrollLeft, max: scroll.scrollWidth - scroll.clientWidth, lastRight: lr.right, scrollRight: sr.right, scrollWidth: scroll.scrollWidth, clientWidth: scroll.clientWidth };
      });
      assert.ok(scrolled.max > 0 && scrolled.scrollLeft > 0, `${tag}: horizontal scroll advances smoothly (${JSON.stringify(scrolled)})`);
      assert.ok(scrolled.lastRight <= scrolled.scrollRight + 1.5, `${tag}: rightmost chip becomes visible after horizontal scroll (${scrolled.lastRight} <= ${scrolled.scrollRight})`);
    }
    await shot(page, `r154-toolbar-${entry.width}-coarse.png`);
    if (entry.width === 390) {
      // Real clicks still work while remaining on one line.
      await page.getByRole('button', { name: '全部折叠', exact: true }).click();
      await page.getByRole('button', { name: '全部展开', exact: true }).waitFor({ state: 'visible' });
      const collapsed = await readToolbar(page);
      assertSingleLine(collapsed, `${tag}-collapsed`);
      assert.equal(collapsed.collapse.label, '全部展开');
      await page.getByRole('button', { name: '全部展开', exact: true }).click();
      await page.getByRole('button', { name: '全部折叠', exact: true }).waitFor({ state: 'visible' });
      await page.getByRole('button', { name: '按状态', exact: true }).click();
      await page.getByRole('button', { name: '按主机', exact: true }).click();
      const afterClicks = await readToolbar(page);
      assertSingleLine(afterClicks, `${tag}-after-clicks`);
      await shot(page, 'r154-toolbar-390-coarse-single-line.png');
    }
    assert.deepEqual(errors, [], `${tag}: zero console/page errors`);
    await page.close();
  }
});

test('R154 Edge fine-pointer narrow desktop toolbar: 240/280/320 permanent single line with horizontal chip scrolling, fixed right collapse-all, compact geometry, zero page/frame overflow', { timeout: 180000 }, async () => {
  for (const entry of [
    { width: 240, height: 800 },
    { width: 280, height: 800 },
    { width: 320, height: 800 },
  ]) {
    const tag = `fine-${entry.width}`;
    const { page, errors } = await openPage({ width: entry.width, height: entry.height }, false);
    await page.addStyleTag({ content: `[data-testid="sidebar-view-frame"]{width:${entry.width}px !important}` });
    await seedAndMount(page);
    assert.equal(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), false, `${tag}: fine pointer active`);
    const report = await readToolbar(page);
    assertSingleLine(report, tag);
    assert.ok(Math.abs(report.frame.width - entry.width) <= 1, `${tag}: frame fills narrow desktop width`);
    assert.ok(report.toolbar.rect.height < 44, `${tag}: desktop toolbar remains compact single row (<44 high, got ${report.toolbar.rect.height})`);
    assert.ok(report.collapse.rect.height < 44, `${tag}: desktop collapse-all stays compact (<44 high)`);
    for (const chip of report.chips) assert.ok(chip.rect.height < 44, `${tag}: desktop chip ${chip.label} stays compact (<44 high, got ${chip.rect.height})`);
    if (report.scroll.scrollWidth > report.scroll.clientWidth + 1) {
      const scrolled = await page.evaluate(() => {
        const scroll = document.querySelector('[data-testid="host-tree-toolbar-scroll"]');
        scroll.scrollLeft = scroll.scrollWidth;
        const last = [...scroll.querySelectorAll('[role="button"]')].find((node) => node.getAttribute('aria-label') === '运行优先');
        const sr = scroll.getBoundingClientRect(); const lr = last.getBoundingClientRect();
        return { scrollLeft: scroll.scrollLeft, max: scroll.scrollWidth - scroll.clientWidth, lastRight: lr.right, scrollRight: sr.right };
      });
      assert.ok(scrolled.max > 0 && scrolled.scrollLeft > 0, `${tag}: desktop narrow chips scroll horizontally inside the row (${JSON.stringify(scrolled)})`);
      assert.ok(scrolled.lastRight <= scrolled.scrollRight + 1.5, `${tag}: last chip reachable by horizontal scroll without wrapping`);
    }
    await shot(page, `r154-toolbar-${entry.width}-fine.png`);
    assert.deepEqual(errors, [], `${tag}: zero console/page errors`);
    await page.close();
  }
});
