/**
 * R149 — real Microsoft Edge E2E for the mobile integrated multi-host resource bar.
 *
 * Covers: wide PC desktop 1280/1920 renders nothing and never polls; 390px mobile (light+dark)
 * renders same-surface frameless Style A above search, one-line 4-host summary including cage
 * cpuReady:false (`--/51`), semantic dot colors, real click expand/collapse, click anywhere in
 * the expanded area opens the detail bottom sheet, used/total + container limit marker,
 * 5/10/15/30s selection, manual refresh, close, missing CHO/partial failure silent degradation,
 * zero horizontal overflow/clipping and zero console/page errors. Real screenshots are saved
 * under CA_EVIDENCE_DIR (outside the repo).
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchHeadlessBrowser } from './launch-edge.mjs';

const evidenceDir = process.env.CA_EVIDENCE_DIR?.trim() || join(tmpdir(), 'r149-rws-evidence');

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

const NOW = Date.parse('2026-12-26T12:00:00.000Z');
const LIGHT = {
  surface0: '#ffffff', surface1: '#f4f4f5', surface2: '#e4e4e7', border: '#d4d4d8',
  foreground: '#09090b', foregroundMuted: '#71717a', accent: '#16a34a', accentForeground: '#ffffff',
  statusSuccess: '#22c55e', statusWarning: '#d97706', statusDanger: '#dc2626',
};
const DARK = {
  surface0: '#111827', surface1: '#1f2937', surface2: '#374151', border: '#374151',
  foreground: '#f9fafb', foregroundMuted: '#9ca3af', accent: '#4ade80', accentForeground: '#052e16',
  statusSuccess: '#22c55e', statusWarning: '#f59e0b', statusDanger: '#f87171',
};
const HOSTS = [
  { serverId: 'h1', label: '公司-pc', status: 'online' },
  { serverId: 'h2', label: '家-pc', status: 'online' },
  { serverId: 'h3', label: '公司-笔记本', status: 'online' },
  { serverId: 'h4', label: 'cage', status: 'online' },
];
const GB = 1024;
function snapshot(serverId, over = {}) {
  return {
    serverId, hostname: `${serverId}-host`, platform: 'win32',
    cpuCores: 16, cpuUsageRatio: 0.44, cpuUsedCores: 7, cpuPercent: 44, cpuReady: true,
    totalMemMB: 32 * GB, availMemMB: 14 * GB, usedMemMB: 17.5 * GB, memUsageRatio: 0.55, memPercent: 55,
    containerCapped: false, capacityState: 'open', sampledAt: NOW, ...over,
  };
}
function resourceSpecs() {
  return {
    h1: { snapshot: snapshot('h1', { cpuCores: 16, cpuUsedCores: 7, cpuPercent: 44, totalMemMB: 32 * GB, usedMemMB: 17.5 * GB, memPercent: 68, containerCapped: true }) },
    h2: { snapshot: snapshot('h2', { cpuCores: 8, cpuUsedCores: 1.44, cpuPercent: 18, totalMemMB: 51 * GB, usedMemMB: 26.5 * GB, memPercent: 51 }) },
    h3: { snapshot: snapshot('h3', { cpuCores: 12, cpuUsedCores: 8.64, cpuPercent: 72, totalMemMB: 48 * GB, usedMemMB: 42 * GB, memPercent: 88 }) },
    h4: { snapshot: snapshot('h4', { cpuCores: 8, cpuUsedCores: null, cpuPercent: null, cpuReady: false, cpuUsageRatio: null, totalMemMB: 51 * GB, usedMemMB: 7 * GB, memPercent: 51 }) },
  };
}
const defaultPrefs = (patch = {}) => ({
  viewMode: 'host', sort: 'recent', direction: 'desc', runningFirst: true,
  showBackgroundWorkspaces: false, collapsedHosts: [], collapsedProjects: [], collapsedGroups: [],
  showBackgroundSessions: false, expandedWorkspaceSessions: [], textSize: 'auto', ...patch,
});

async function openPage(viewport = { width: 390, height: 844 }, { dark = false, touch = true } = {}) {
  const page = await browser.newPage({ viewport, ...(touch ? { hasTouch: true } : {}) });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.setDefaultTimeout(10000);
  await page.goto(url);
  await page.waitForFunction(() => Boolean(window.fixture));
  if (dark) {
    await page.evaluate((theme) => {
      window.fixture.theme = theme;
      window.fixture.frameBackground = theme.colors.surface0;
      window.fixture.frameBorderColor = theme.colors.border;
      document.documentElement.style.background = theme.colors.surface0;
      document.body.style.background = theme.colors.surface0;
    }, { colors: DARK, fontSize: { sm: 12, base: 14 } });
  }
  return { page, errors };
}
async function setFrameWidth(page, width) {
  await page.addStyleTag({ content: `[data-testid="sidebar-view-frame"]{width:${width}px !important}` });
}
async function seedAndMount(page, { hosts = HOSTS, resources = resourceSpecs() } = {}) {
  await page.evaluate(({ hosts, values }) => {
    window.fixture.seed({ hosts, projects: [], workspaces: [], agents: [], settingsValues: values });
  }, { hosts, values: defaultPrefs() });
  if (resources) {
    await page.evaluate((specs) => { window.fixture.installHostResources(specs); }, resources);
  } else {
    await page.evaluate(() => { window.fixture.clearHostResources(); });
  }
  await page.evaluate(() => { window.fixture.mount(); });
  await page.locator('[data-testid="sidebar-view-frame"]').waitFor({ state: 'visible' });
}
const shot = (page, name) => page.screenshot({ path: join(evidenceDir, name) });
const waitBar = (page) => page.locator('[data-testid="host-resource-bar"]').waitFor({ state: 'visible' });
const rgb = (hex) => {
  const n = parseInt(hex.replace('#', ''), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
};
const norm = (text) => text.replace(/\s+/g, ' ').trim();

async function barReport(page) {
  return page.evaluate(() => {
    const q = (id) => document.querySelector(`[data-testid="${id}"]`);
    const frame = q('sidebar-view-frame');
    const bar = q('host-resource-bar');
    const summary = q('host-resource-summary');
    const search = document.querySelector('input[aria-label="搜索主机与工作区"]');
    const rect = (node) => { const r = node.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; };
    const cs = getComputedStyle(bar);
    const dots = [...summary.querySelectorAll('span')].filter((s) => s.children.length === 0 && s.textContent === '●')
      .map((s) => ({ color: getComputedStyle(s).color, rect: (() => { const r = s.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; })() }));
    const spans = [...summary.querySelectorAll('span')].map((s) => s.textContent);
    return {
      frame: rect(frame), bar: rect(bar), summary: rect(summary), search: rect(search),
      barStyle: {
        backgroundColor: cs.backgroundColor, borderTopWidth: cs.borderTopWidth, borderRightWidth: cs.borderRightWidth,
        borderBottomWidth: cs.borderBottomWidth, borderLeftWidth: cs.borderLeftWidth, borderBottomColor: cs.borderBottomColor,
        borderTopColor: cs.borderTopColor, borderRadius: cs.borderTopLeftRadius, boxShadow: cs.boxShadow,
      },
      frameStyle: { backgroundColor: getComputedStyle(frame).backgroundColor },
      summaryStyle: { minHeight: getComputedStyle(summary).minHeight, cursor: getComputedStyle(summary).cursor },
      summaryText: summary.innerText, summaryAria: summary.getAttribute('aria-label'),
      summaryExpanded: summary.getAttribute('aria-expanded'), dots,
      barText: bar.innerText, barAriaLabels: [...bar.querySelectorAll('[aria-label]')].map((n) => n.getAttribute('aria-label')),
      docScrollWidth: document.documentElement.scrollWidth, docClientWidth: document.documentElement.clientWidth,
      bodyScrollWidth: document.body.scrollWidth, innerWidth: window.innerWidth,
      frameScrollWidth: frame.scrollWidth, frameClientWidth: frame.clientWidth,
      barScrollWidth: bar.scrollWidth, barClientWidth: bar.clientWidth,
      summaryScrollWidth: summary.scrollWidth, summaryClientWidth: summary.clientWidth,
    };
  });
}

test('R149 Edge: wide PC desktop 1280/1920 never renders the mobile bar and never calls CHO; 390 dark & light screenshots saved', { timeout: 120000 }, async () => {
  for (const width of [1280, 1920]) {
    const { page, errors } = await openPage({ width, height: 900 }, { touch: false });
    await seedAndMount(page);
    await page.waitForTimeout(250);
    assert.equal(await page.locator('[data-testid="host-resource-bar"]').count(), 0, `${width}: desktop renders no RWS mobile resource bar`);
    assert.equal(await page.locator('[data-testid="host-resource-summary"]').count(), 0);
    assert.equal(await page.locator('[data-testid="host-resource-drawer"]').count(), 0);
    assert.equal((await page.locator('body').innerText()).includes('●公'), false, `${width}: no mobile summary text on PC`);
    assert.equal(await page.evaluate(() => window.fixture.hostResourceCalls.length), 0, `${width}: desktop performs zero CHO RPC polling`);
    assert.deepEqual(errors, [], `${width}: zero console/page errors`);
    await shot(page, `r149-desktop-${width}-no-mobile-bar.png`);
    await page.close();
  }
});

test('R149 Edge: 390px mobile light Style A collapsed — same surface, frameless, hairline divider above search, 4-host one-line summary incl cage --/51, semantic dots, zero overflow, no plugin arrow/多机资源/详情', { timeout: 120000 }, async () => {
  const { page, errors } = await openPage({ width: 390, height: 844 }, { dark: false, touch: true });
  await setFrameWidth(page, 390);
  await seedAndMount(page);
  await waitBar(page);
  const r = await barReport(page);
  assert.equal(r.frame.width, 390);
  assert.equal(r.barStyle.backgroundColor, rgb(LIGHT.surface0), 'bar background is exactly theme.colors.surface0');
  assert.equal(r.barStyle.backgroundColor, r.frameStyle.backgroundColor, 'bar and sidebar/official quota surface are the same color');
  assert.equal(r.barStyle.borderTopWidth, '0px');
  assert.equal(r.barStyle.borderLeftWidth, '0px');
  assert.equal(r.barStyle.borderRightWidth, '0px');
  assert.equal(r.barStyle.borderBottomWidth, '1px', 'only a single hairline divider');
  assert.equal(r.barStyle.borderBottomColor, rgb(LIGHT.border));
  assert.equal(r.barStyle.borderRadius, '0px');
  assert.equal(r.barStyle.boxShadow, 'none');
  assert.ok(Math.abs(r.bar.top - r.frame.top) <= 0.5, 'bar sits at the very top directly under the official quota bar position');
  assert.ok(r.bar.bottom <= r.search.top + 0.5, 'bar is above the search box');
  assert.ok(r.search.top - r.bar.bottom <= 12, `hairline lightly separates search box (gap ${r.search.top - r.bar.bottom}px)`);
  assert.ok(r.summary.height >= 44, `summary touch target ≥44px: ${r.summary.height}`);
  assert.equal(r.summaryStyle.cursor, 'pointer');
  assert.equal(r.summaryExpanded, 'false');
  const summary = norm(r.summaryText);
  for (const expected of ['●公 44/68', '●家 18/51', '●本 72/88', '●笼 --/51']) assert.ok(summary.includes(expected), `summary shows ${expected}: ${summary}`);
  assert.equal(await page.locator('[data-testid="host-resource-overflow-badge"]').count(), 0, '4 regular hosts all render with no +K overflow badge');
  assert.ok(!summary.includes('0/51'), 'cpuReady:false never fabricates 0%');
  // One visual line and all 4 segments inside the bar.
  assert.equal(r.dots.length, 4, 'four colored status dots');
  for (const dot of r.dots) {
    assert.ok(dot.rect.left >= r.bar.left && dot.rect.right <= r.bar.right + 0.5, 'dot inside bar');
    assert.ok(dot.rect.top >= r.bar.top && dot.rect.bottom <= r.bar.bottom + 0.5, `single line: dot stays in summary row ${JSON.stringify({ dot: dot.rect, bar: r.bar, summary: r.summary })}`);
  }
  const topValues = r.dots.map((d) => Math.round(d.rect.top));
  assert.equal(new Set(topValues).size, 1, `all 4 segments share one line (tops ${topValues.join(',')})`);
  assert.equal(new Set(r.dots.map((d) => d.rect.left)).size, 4, 'four distinct segments rendered');
  const dotColors = r.dots.map((d) => d.color);
  assert.deepEqual(dotColors, [rgb(LIGHT.statusWarning), rgb(LIGHT.statusSuccess), rgb(LIGHT.statusDanger), rgb(LIGHT.statusSuccess)], 'peaks: 68 orange, 51 green, 88 red, memory-only 51 green');
  for (const forbidden of ['插件', '▾', '多机资源', '4 在线', '在线', '详情']) {
    assert.equal(r.barText.includes(forbidden), false, `bar visible text never contains ${forbidden}`);
    assert.equal(r.barAriaLabels.some((label) => label.includes(forbidden)), false, `bar accessible labels never use ${forbidden}`);
  }
  assert.equal(r.barAriaLabels.some((label) => label.includes('供应商')), false);
  assert.equal(r.summaryAria?.includes('▾'), false);
  assert.ok(r.docScrollWidth <= 390, `document no horizontal overflow: ${r.docScrollWidth}`);
  assert.ok(r.bodyScrollWidth <= 390, `body no horizontal overflow: ${r.bodyScrollWidth}`);
  assert.ok(r.frameScrollWidth <= r.frameClientWidth + 1, `frame no horizontal overflow: ${r.frameScrollWidth}/${r.frameClientWidth}`);
  assert.ok(r.barScrollWidth <= r.barClientWidth + 1, `bar no horizontal overflow: ${r.barScrollWidth}/${r.barClientWidth}`);
  assert.ok(r.summaryScrollWidth <= r.summaryClientWidth + 1, `summary no clipping: ${r.summaryScrollWidth}/${r.summaryClientWidth}`);
  assert.ok(r.summary.right <= r.frame.right + 0.5 && r.summary.left >= r.frame.left - 0.5);
  assert.deepEqual(errors, [], 'zero console/page errors');
  assert.equal(await page.evaluate(() => window.fixture.toasts.length), 0);
  await shot(page, 'r149-390-light-collapsed.png');
  await page.close();
});

test('R149 Edge: 390px mobile light interactions — real click summary expands/collapses, click anywhere in expanded area opens detail bottom sheet, used/total + container cap marker, 5/10/15/30s, manual refresh, close, zero overflow', { timeout: 180000 }, async () => {
  const { page, errors } = await openPage({ width: 390, height: 844 }, { dark: false, touch: true });
  await setFrameWidth(page, 390);
  await seedAndMount(page);
  await waitBar(page);
  const summary = page.locator('[data-testid="host-resource-summary"]');
  await summary.click();
  const details = page.locator('[data-testid="host-resource-details"]');
  await details.waitFor({ state: 'visible' });
  assert.equal(await summary.getAttribute('aria-expanded'), 'true');
  const expanded = await page.evaluate(() => {
    const q = (id) => document.querySelector(`[data-testid="${id}"]`);
    const frame = q('sidebar-view-frame');
    const bar = q('host-resource-bar');
    const details = q('host-resource-details');
    const rect = (node) => { const r = node.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; };
    const rows = [...document.querySelectorAll('[data-testid^="host-resource-row-"]')].map((row) => {
      const r = rect(row);
      return { id: row.getAttribute('data-testid'), rect: r, minHeight: getComputedStyle(row).minHeight, scrollWidth: row.scrollWidth, clientWidth: row.clientWidth, text: row.innerText };
    });
    const bars = ['h1', 'h2', 'h3', 'h4'].flatMap((id) => ['cpu', 'mem'].map((kind) => {
      const track = q(`host-resource-${kind}-bar-${id}`);
      const fill = q(`host-resource-${kind}-fill-${id}`);
      const tr = rect(track);
      const fr = rect(fill);
      return { id: `${kind}-${id}`, track: tr, fill: fr, fillRatio: tr.width > 0 ? fr.width / tr.width : 0, trackBg: getComputedStyle(track).backgroundColor, fillBg: getComputedStyle(fill).backgroundColor };
    }));
    const buttons = [...details.querySelectorAll('[role="button"]')];
    const frameR = rect(frame);
    const barR = rect(bar);
    const detailsR = rect(details);
    const clipped = [...details.querySelectorAll('span')].filter((s) => s.getClientRects().length > 0).map((s) => ({ text: s.textContent, scrollWidth: s.scrollWidth, clientWidth: s.clientWidth, right: s.getBoundingClientRect().right })).filter((s) => s.right > frameR.right + 1 || s.scrollWidth > s.clientWidth + 1);
    return {
      frame: frameR, bar: barR, details: detailsR, rows, bars, nestedButtons: buttons.length,
      detailsText: details.innerText, detailsRole: details.getAttribute('role'), detailsAria: details.getAttribute('aria-label'),
      docScrollWidth: document.documentElement.scrollWidth, bodyScrollWidth: document.body.scrollWidth,
      frameScrollWidth: frame.scrollWidth, frameClientWidth: frame.clientWidth, barScrollWidth: bar.scrollWidth, barClientWidth: bar.clientWidth,
      detailsScrollWidth: details.scrollWidth, detailsClientWidth: details.clientWidth, clipped,
      forbiddenDetailText: [...details.querySelectorAll('[role="button"]')].map((b) => b.innerText.trim()).filter((t) => t === '详情' || t.includes('详情')),
    };
  });
  assert.equal(expanded.detailsRole, 'button', 'expanded area itself is the click target for the drawer');
  assert.equal(expanded.nestedButtons, 0, 'no nested/extra button rows — expanded area is directly clickable everywhere');
  assert.deepEqual(expanded.forbiddenDetailText, [], 'no standalone 详情 button row');
  const exText = norm(expanded.detailsText);
  for (const full of ['公司-pc', '家-pc', '公司-笔记本', 'cage']) assert.ok(exText.includes(full), `expanded shows full host name ${full}`);
  for (const exact of ['7.0/16核 · 17.5/32G', '1.4/8核 · 26.5/51G', '8.6/12核 · 42.0/48G', '--/8核 · 7.0/51G']) assert.ok(exText.includes(exact), `expanded shows exact used/total ${exact}: ${exText}`);
  for (const pct of ['44%', '68%', '18%', '51%', '72%', '88%', '--%']) assert.ok(exText.includes(pct), `expanded shows percentage ${pct}`);
  assert.ok(!exText.includes('--/51核') && !/(^|\s)0%(\s|$)/.test(exText), 'unready CPU never fabricates 0% or a fake 0 percent');
  assert.equal(expanded.rows.length, 4);
  for (const row of expanded.rows) {
    assert.ok(row.rect.height >= 44, `${row.id} touch target ≥44px: ${row.rect.height}`);
    assert.ok(row.minHeight === '44px' || row.rect.height >= 44);
    assert.ok(row.rect.left >= expanded.frame.left - 0.5 && row.rect.right <= expanded.frame.right + 0.5, `${row.id} inside 390 frame: ${JSON.stringify(row.rect)}`);
    assert.ok(row.scrollWidth <= row.clientWidth + 1, `${row.id} no horizontal clipping: ${row.scrollWidth}/${row.clientWidth}`);
    assert.equal(row.rect.left >= expanded.bar.left && row.rect.right <= expanded.bar.right + 1, true);
  }
  for (const full of ['8.6/12核 · 42.0/48G', '--/8核 · 7.0/51G']) assert.ok(expanded.rows.some((row) => norm(row.text).includes(full)));
  const barById = Object.fromEntries(expanded.bars.map((b) => [b.id, b]));
  for (const b of expanded.bars) {
    assert.ok(b.track.width > 50 && b.track.height > 0 && b.track.height <= 8, `${b.id} progress track real thin bar: ${JSON.stringify(b.track)}`);
    assert.ok(b.fill.left >= b.track.left - 0.5 && b.fill.right <= b.track.right + 0.5, `${b.id} fill inside track`);
  }
  assert.ok(Math.abs(barById['cpu-h1'].fillRatio - 0.44) < 0.03, `h1 CPU fill 44%: ${barById['cpu-h1'].fillRatio}`);
  assert.ok(Math.abs(barById['mem-h1'].fillRatio - 0.68) < 0.03, `h1 mem fill 68%: ${barById['mem-h1'].fillRatio}`);
  assert.ok(Math.abs(barById['cpu-h3'].fillRatio - 0.72) < 0.03);
  assert.ok(Math.abs(barById['mem-h3'].fillRatio - 0.88) < 0.03);
  assert.equal(barById['cpu-h4'].fill.width, 0, 'cpuReady:false CPU fill stays empty (no fake 0% bar)');
  assert.ok(Math.abs(barById['mem-h4'].fillRatio - 0.51) < 0.03);
  assert.equal(barById['cpu-h4'].fillBg, rgb(LIGHT.foregroundMuted), 'unready CPU bar uses muted host color');
  assert.equal(barById['mem-h3'].fillBg, rgb(LIGHT.statusDanger), 'danger memory bar uses red host semantic color');
  assert.equal(barById['mem-h1'].fillBg, rgb(LIGHT.statusWarning), 'warning memory bar uses orange host semantic color');
  assert.equal(barById['mem-h2'].fillBg, rgb(LIGHT.statusSuccess), 'normal memory bar uses green host semantic color');
  assert.ok(expanded.docScrollWidth <= 390 && expanded.bodyScrollWidth <= 390, 'no document overflow expanded');
  assert.ok(expanded.frameScrollWidth <= expanded.frameClientWidth + 1 && expanded.barScrollWidth <= expanded.barClientWidth + 1 && expanded.detailsScrollWidth <= expanded.detailsClientWidth + 1, 'no frame/bar/details overflow expanded');
  assert.ok(expanded.details.right <= expanded.frame.right + 1 && expanded.details.left >= expanded.frame.left - 1);
  assert.deepEqual(expanded.clipped, [], 'no clipped spans at 390 expanded');
  await shot(page, 'r149-390-light-expanded.png');

  // Real click on an inner row's progress area (not the summary) — bubbles to the expanded region's Pressable.
  const cpuTrackH2 = page.locator('[data-testid="host-resource-cpu-bar-h2"]');
  await cpuTrackH2.click();
  const drawer = page.locator('[data-testid="host-resource-drawer"]');
  await drawer.waitFor({ state: 'visible' });
  const drawerReport = await page.evaluate(() => {
    const q = (id) => document.querySelector(`[data-testid="${id}"]`);
    const drawer = q('host-resource-drawer');
    const modal = document.querySelector('[data-rn-modal="true"]');
    const rect = (node) => { const r = node.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; };
    const spans = [...drawer.querySelectorAll('span')].filter((s) => s.getClientRects().length > 0);
    return {
      rect: rect(drawer), modal: modal ? rect(modal) : null, text: drawer.innerText, docScrollWidth: document.documentElement.scrollWidth,
      scrollWidth: drawer.scrollWidth, clientWidth: drawer.clientWidth,
      clipped: spans.map((s) => ({ text: s.textContent, right: s.getBoundingClientRect().right, sw: s.scrollWidth, cw: s.clientWidth })).filter((s) => s.right > window.innerWidth + 1 || s.sw > s.cw + 1),
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
  });
  const dText = norm(drawerReport.text);
  assert.ok(dText.includes('主机资源详情'));
  for (const full of ['公司-pc', '家-pc', '公司-笔记本', 'cage']) assert.ok(dText.includes(full), `drawer lists ${full}`);
  for (const token of ['7.0/16核', '17.5/32G', '1.4/8核', '26.5/51G', '8.6/12核', '42.0/48G', 'CPU：采样中… · --%', '7.0/51G', '容器限额：是', '容器限额：否', '5s', '10s', '15s', '30s', '手动刷新', '关闭']) {
    assert.ok(dText.includes(token), `drawer shows ${token}: ${dText}`);
  }
  assert.equal(dText.includes('--/8核'), false, 'drawer unready host uses 采样中…, never the expanded-row --/N核 placeholder');
  assert.ok(drawerReport.rect.left >= 0 && drawerReport.rect.right <= 390.5 && drawerReport.rect.bottom <= 844.5 && drawerReport.rect.top >= 0, `bottom sheet inside viewport: ${JSON.stringify(drawerReport.rect)}`);
  assert.ok(drawerReport.rect.width >= 380, 'bottom sheet spans the phone width');
  assert.ok(Math.abs(drawerReport.rect.bottom - 844) <= 0.5, `detail sheet is anchored to the bottom of the viewport: ${JSON.stringify(drawerReport.rect)}`);
  assert.ok(drawerReport.rect.top > 100, `detail bottom sheet sits below the top of the screen: ${drawerReport.rect.top}`);
  assert.ok(drawerReport.docScrollWidth <= 390, `drawer no document overflow: ${drawerReport.docScrollWidth}`);
  assert.ok(drawerReport.scrollWidth <= drawerReport.clientWidth + 1, `drawer no horizontal clipping: ${drawerReport.scrollWidth}/${drawerReport.clientWidth}`);
  assert.deepEqual(drawerReport.clipped, [], 'drawer no clipped spans at 390');

  // Touch geometry of every drawer control.
  const controls = await page.evaluate(() => {
    const ids = ['host-resource-interval-5', 'host-resource-interval-10', 'host-resource-interval-15', 'host-resource-interval-30', 'host-resource-refresh', 'host-resource-close'];
    return Object.fromEntries(ids.map((id) => {
      const node = document.querySelector(`[data-testid="${id}"]`);
      const r = node.getBoundingClientRect();
      const cs = getComputedStyle(node);
      return [id, { width: r.width, height: r.height, minHeight: cs.minHeight, minWidth: cs.minWidth, text: node.innerText, selected: node.getAttribute('aria-selected'), role: node.getAttribute('role') }];
    }));
  });
  for (const [id, g] of Object.entries(controls)) {
    assert.equal(g.role, 'button', `${id} is a button`);
    assert.ok(g.height >= 44 && g.width >= 44, `${id} touch target ≥44×44: ${JSON.stringify(g)}`);
  }
  assert.equal(controls['host-resource-interval-10'].selected, 'true', 'default 10s selected');
  for (const id of ['host-resource-interval-5', 'host-resource-interval-15', 'host-resource-interval-30']) assert.equal(controls[id].selected, 'false');
  assert.equal(norm(controls['host-resource-refresh'].text), '手动刷新');
  assert.equal(norm(controls['host-resource-close'].text), '关闭');
  await shot(page, 'r149-390-light-drawer.png');

  // Switch refresh period 15s then 5s then back to 10s using real clicks.
  await page.locator('[data-testid="host-resource-interval-15"]').click();
  assert.equal(await page.locator('[data-testid="host-resource-interval-15"]').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('[data-testid="host-resource-interval-10"]').getAttribute('aria-selected'), 'false');
  await page.locator('[data-testid="host-resource-interval-5"]').click();
  assert.equal(await page.locator('[data-testid="host-resource-interval-5"]').getAttribute('aria-selected'), 'true');
  await page.locator('[data-testid="host-resource-interval-30"]').click();
  assert.equal(await page.locator('[data-testid="host-resource-interval-30"]').getAttribute('aria-selected'), 'true');
  await page.locator('[data-testid="host-resource-interval-10"]').click();
  assert.equal(await page.locator('[data-testid="host-resource-interval-10"]').getAttribute('aria-selected'), 'true');

  // Manual refresh pulls fresh values immediately while the sheet stays open.
  const callsBefore = await page.evaluate(() => window.fixture.hostResourceCalls.length);
  await page.evaluate((updated) => { window.fixture.hostResourceSpecs.h1 = updated; }, { snapshot: snapshot('h1', { cpuCores: 16, cpuUsedCores: 14.08, cpuPercent: 88, totalMemMB: 32 * GB, usedMemMB: 29.12 * GB, memPercent: 91, containerCapped: true }) });
  await page.locator('[data-testid="host-resource-refresh"]').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="host-resource-summary"]')?.innerText.includes('●公 88/91'));
  const callsAfter = await page.evaluate(() => window.fixture.hostResourceCalls.length);
  assert.ok(callsAfter >= callsBefore + 4, `manual refresh invoked every ready host again (${callsBefore} → ${callsAfter})`);
  assert.ok(norm(await summary.innerText()).includes('●公 88/91'));
  const refreshedText = norm(await drawer.innerText());
  assert.ok(refreshedText.includes('91%') && refreshedText.includes('88%'), `drawer live values refreshed: ${refreshedText}`);
  const refreshedDot = await page.evaluate(() => {
    const summary = document.querySelector('[data-testid="host-resource-summary"]');
    const first = [...summary.querySelectorAll('span')].filter((s) => s.children.length === 0 && s.textContent === '●')[0];
    return first ? getComputedStyle(first).color : null;
  });
  assert.equal(refreshedDot, rgb(LIGHT.statusDanger), 'dot recolors red when peak rises to 91');
  await shot(page, 'r149-390-light-drawer-refreshed.png');

  // Close button dismisses; summary click collapses; expanded state then collapsed state remembered across unmount/remount.
  await page.locator('[data-testid="host-resource-close"]').click();
  await drawer.waitFor({ state: 'detached' });
  await summary.click();
  await details.waitFor({ state: 'detached' });
  assert.equal(await summary.getAttribute('aria-expanded'), 'false');
  await page.evaluate(() => { window.fixture.unmount(); window.fixture.mount(); });
  await waitBar(page);
  assert.equal(await page.locator('[data-testid="host-resource-details"]').count(), 0, 'collapsed preference remembered across remount in memory');
  await summary.click();
  await details.waitFor({ state: 'visible' });
  await page.evaluate(() => { window.fixture.unmount(); window.fixture.mount(); });
  await waitBar(page);
  await page.locator('[data-testid="host-resource-details"]').waitFor({ state: 'visible' });
  assert.equal(await page.locator('[data-testid="host-resource-interval-15"]').count(), 0, 'drawer closed state not persisted as open');
  await shot(page, 'r149-390-light-expanded-remounted.png');
  assert.deepEqual(errors, [], 'zero console/page errors across interactions');
  assert.equal(await page.evaluate(() => window.fixture.toasts.length), 0, 'no error toast ever');
  await page.close();
});

test('R149 Edge: 390px mobile dark theme — same dark surface, semantic dark dot/bar colors, expanded + drawer screenshots, zero overflow/errors', { timeout: 120000 }, async () => {
  const { page, errors } = await openPage({ width: 390, height: 844 }, { dark: true, touch: true });
  await setFrameWidth(page, 390);
  await seedAndMount(page);
  await waitBar(page);
  const r = await barReport(page);
  assert.equal(r.barStyle.backgroundColor, rgb(DARK.surface0), 'dark bar background = theme.colors.surface0');
  assert.equal(r.barStyle.backgroundColor, r.frameStyle.backgroundColor, 'same dark surface as frame');
  assert.equal(r.barStyle.borderBottomColor, rgb(DARK.border));
  assert.equal(r.barStyle.borderBottomWidth, '1px');
  assert.equal(r.barStyle.borderTopWidth, '0px');
  assert.deepEqual(r.dots.map((d) => d.color), [rgb(DARK.statusWarning), rgb(DARK.statusSuccess), rgb(DARK.statusDanger), rgb(DARK.statusSuccess)], 'dark theme semantic status colors');
  assert.ok(norm(r.summaryText).includes('●公 44/68') && norm(r.summaryText).includes('●笼 --/51'));
  assert.ok(r.docScrollWidth <= 390 && r.summaryScrollWidth <= r.summaryClientWidth + 1);
  await shot(page, 'r149-390-dark-collapsed.png');
  await page.locator('[data-testid="host-resource-summary"]').click();
  const details = page.locator('[data-testid="host-resource-details"]');
  await details.waitFor({ state: 'visible' });
  const darkExpanded = await page.evaluate(() => {
    const details = document.querySelector('[data-testid="host-resource-details"]');
    const name = document.querySelector('[data-testid="host-resource-name-h1"]');
    const track = document.querySelector('[data-testid="host-resource-cpu-bar-h1"]');
    return {
      rowTextColor: getComputedStyle(name).color, trackBg: getComputedStyle(track).backgroundColor,
      scrollWidth: details.scrollWidth, clientWidth: details.clientWidth, doc: document.documentElement.scrollWidth,
      text: details.innerText,
    };
  });
  assert.equal(darkExpanded.rowTextColor, rgb(DARK.foreground), 'dark foreground text');
  assert.equal(darkExpanded.trackBg, rgb(DARK.surface2), 'progress track uses dark surface2');
  assert.ok(darkExpanded.text.includes('7.0/16核 · 17.5/32G'));
  assert.ok(darkExpanded.scrollWidth <= darkExpanded.clientWidth + 1 && darkExpanded.doc <= 390);
  await shot(page, 'r149-390-dark-expanded.png');
  await page.locator('[data-testid="host-resource-row-h3"]').click();
  const drawer = page.locator('[data-testid="host-resource-drawer"]');
  await drawer.waitFor({ state: 'visible' });
  const darkDrawer = await page.evaluate(() => {
    const d = document.querySelector('[data-testid="host-resource-drawer"]');
    const r = d.getBoundingClientRect();
    return { bg: getComputedStyle(d).backgroundColor, left: r.left, right: r.right, bottom: r.bottom, top: r.top, text: d.innerText, sw: d.scrollWidth, cw: d.clientWidth, doc: document.documentElement.scrollWidth };
  });
  assert.equal(darkDrawer.bg, rgb(DARK.surface1), 'dark bottom sheet uses surface1');
  assert.ok(darkDrawer.left >= 0 && darkDrawer.right <= 390.5 && darkDrawer.bottom <= 844.5 && darkDrawer.top >= 0);
  assert.ok(Math.abs(darkDrawer.bottom - 844) <= 0.5, `dark detail sheet anchored to bottom: ${JSON.stringify(darkDrawer)}`);
  assert.ok(darkDrawer.text.includes('容器限额：是'));
  assert.ok(darkDrawer.sw <= darkDrawer.cw + 1 && darkDrawer.doc <= 390);
  await shot(page, 'r149-390-dark-drawer.png');
  await page.locator('[data-testid="host-resource-close"]').click();
  await drawer.waitFor({ state: 'detached' });
  assert.deepEqual(errors, [], 'zero console/page errors dark');
  assert.equal(await page.evaluate(() => window.fixture.toasts.length), 0);
  await page.close();
});

test('R149 Edge: CHO missing hides silently with zero errors/toasts; rejected+invalid hosts isolate and only the healthy host renders (390)', { timeout: 120000 }, async () => {
  // No CHO installed at all → no bar, no placeholder height, no error surface.
  const missing = await openPage({ width: 390, height: 844 }, { dark: false, touch: true });
  await setFrameWidth(missing.page, 390);
  await seedAndMount(missing.page, { resources: null });
  await missing.page.waitForTimeout(350);
  assert.equal(await missing.page.locator('[data-testid="host-resource-bar"]').count(), 0, 'no CHO data → bar completely hidden, zero height');
  assert.equal(await missing.page.locator('[data-testid="host-resource-summary"]').count(), 0);
  assert.equal(await missing.page.locator('[data-testid="host-resource-drawer"]').count(), 0);
  assert.equal(await missing.page.evaluate(() => window.fixture.toasts.length), 0, 'no error toast/red banner');
  assert.deepEqual(missing.errors, [], 'missing CHO is silent: zero console/page errors');
  const searchRect = await missing.page.locator('input[aria-label="搜索主机与工作区"]').boundingBox();
  const frameRect = await missing.page.locator('[data-testid="sidebar-view-frame"]').boundingBox();
  assert.ok(searchRect && frameRect && searchRect.y - frameRect.y <= 12, 'hidden bar reserves no space: search stays at top');
  await shot(missing.page, 'r149-390-no-cho-hidden.png');
  await missing.page.close();

  // Partial CHO: h1 rejects, h2 healthy, h3 malformed output, h4 no executor.
  const partial = await openPage({ width: 390, height: 844 }, { dark: false, touch: true });
  await setFrameWidth(partial.page, 390);
  const specs = {
    h1: { reject: 'plugin RPC cross-host-orchestrator.get-host-resources not found' },
    h2: resourceSpecs().h2,
    h3: { snapshot: { ...snapshot('h3'), unexpected: true } },
  };
  await seedAndMount(partial.page, { resources: specs });
  await waitBar(partial.page);
  const text = norm(await partial.page.locator('[data-testid="host-resource-summary"]').innerText());
  assert.ok(text.includes('●家 18/51'), `only healthy host shown: ${text}`);
  for (const absent of ['公', '本', '笼', '在线', '错误', '失败']) assert.equal(text.includes(absent), false, `degraded summary omits ${absent}: ${text}`);
  assert.equal(await partial.page.locator('[data-testid="host-resource-bar"]').count(), 1);
  assert.equal(await partial.page.evaluate(() => window.fixture.toasts.length), 0, 'per-host failures never toast');
  assert.deepEqual(partial.errors, [], 'per-host failures caught: zero console/page errors');
  await shot(partial.page, 'r149-390-partial-degrade.png');
  await partial.page.close();
});

test('R149 Edge R148-1: 390px 5+ hosts incl CJK two-char aliases 零三/零四 fold the summary tail into a compact +K badge by measured widths with zero horizontal overflow', { timeout: 120000 }, async () => {
  const { page, errors } = await openPage({ width: 390, height: 844 }, { dark: false, touch: true });
  await setFrameWidth(page, 390);
  const manyHosts = ['零一', '零二', '零三', '零四', '零五'].map((label, index) => ({ serverId: `z${index + 1}`, label, status: 'online' }));
  const manyResources = Object.fromEntries(manyHosts.map((host, index) => [host.serverId, {
    snapshot: snapshot(host.serverId, {
      cpuCores: 8, cpuUsedCores: 2 + index * 0.5, cpuPercent: 41 + index, cpuReady: true,
      totalMemMB: 32 * GB, usedMemMB: (10 + index) * GB, availMemMB: (22 - index) * GB, memPercent: 61 + index,
    }),
  }]));
  await seedAndMount(page, { hosts: manyHosts, resources: manyResources });
  await waitBar(page);
  const folded = await page.evaluate(() => {
    const q = (id) => document.querySelector(`[data-testid="${id}"]`);
    const rect = (node) => { const r = node.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; };
    const summary = q('host-resource-summary');
    const badge = q('host-resource-overflow-badge');
    const bar = q('host-resource-bar');
    const frame = q('sidebar-view-frame');
    const dotSpans = [...summary.querySelectorAll('span')].filter((s) => s.children.length === 0 && s.textContent === '●');
    const chips = dotSpans.map((dot) => {
      const outer = dot.parentElement;
      return { text: outer.textContent, rect: rect(outer), dotColor: getComputedStyle(dot).color };
    });
    return {
      frame: rect(frame), bar: rect(bar), summary: rect(summary),
      summaryText: summary.innerText, chips,
      badge: badge ? { text: badge.innerText.trim(), rect: rect(badge), backgroundColor: getComputedStyle(badge).backgroundColor } : null,
      expanded: summary.getAttribute('aria-expanded'),
      docScrollWidth: document.documentElement.scrollWidth, bodyScrollWidth: document.body.scrollWidth,
      frameScrollWidth: frame.scrollWidth, frameClientWidth: frame.clientWidth,
      barScrollWidth: bar.scrollWidth, barClientWidth: bar.clientWidth,
      summaryScrollWidth: summary.scrollWidth, summaryClientWidth: summary.clientWidth,
    };
  });
  const foldedText = norm(folded.summaryText);
  assert.equal(folded.chips.length, 4, 'exactly four chips stay in the single-line summary for 5 hosts');
  assert.deepEqual(folded.chips.map((chip) => norm(chip.text)), ['●零 41/61', '●零二 42/62', '●零三 43/63', '●零四 44/64'], 'CJK two-char collision aliases 零三/零四 are rendered with their genuinely wider measured widths');
  assert.equal(foldedText.includes('零五'), false, 'hidden fifth host is folded out of the summary line');
  assert.ok(folded.badge, 'compact +K overflow badge is rendered at the tail');
  assert.equal(folded.badge.text, '+1');
  assert.ok(folded.badge.rect.width > 0 && folded.badge.rect.width <= 36, `overflow badge is compact: ${folded.badge.rect.width}px`);
  assert.ok(folded.badge.rect.height > 0 && folded.badge.rect.height <= 20, `overflow badge stays on the summary line: ${folded.badge.rect.height}px`);
  assert.equal(folded.badge.backgroundColor, rgb(LIGHT.surface2));
  assert.ok(folded.badge.rect.right <= folded.summary.right + 0.5 && folded.badge.rect.left >= folded.summary.left - 0.5, 'badge inside summary bounds');
  assert.ok(folded.badge.rect.top >= folded.summary.top - 0.5 && folded.badge.rect.bottom <= folded.summary.bottom + 0.5, 'badge on the same line');
  for (const chip of folded.chips) {
    assert.ok(chip.rect.left >= folded.summary.left - 0.5 && chip.rect.right <= folded.summary.right + 0.5, `chip ${chip.text} inside summary bounds: ${JSON.stringify(chip.rect)}`);
    assert.ok(chip.rect.right <= folded.badge.rect.left, `chip ${chip.text} stays left of the +K badge`);
  }
  assert.equal(folded.expanded, 'false');
  assert.ok(folded.docScrollWidth <= 390 && folded.bodyScrollWidth <= 390, `no document overflow 5+ hosts: ${folded.docScrollWidth}/${folded.bodyScrollWidth}`);
  assert.ok(folded.frameScrollWidth <= folded.frameClientWidth + 1, `frame no overflow: ${folded.frameScrollWidth}/${folded.frameClientWidth}`);
  assert.ok(folded.barScrollWidth <= folded.barClientWidth + 1, `bar no overflow: ${folded.barScrollWidth}/${folded.barClientWidth}`);
  assert.ok(folded.summaryScrollWidth <= folded.summaryClientWidth + 1, `summary no overflow/clipping: ${folded.summaryScrollWidth}/${folded.summaryClientWidth}`);
  await shot(page, 'r149-390-5hosts-folded.png');

  // Expanding still lists every host, including the folded tail.
  await page.locator('[data-testid="host-resource-summary"]').click();
  const details = page.locator('[data-testid="host-resource-details"]');
  await details.waitFor({ state: 'visible' });
  assert.equal(await page.getByTestId('host-resource-summary').getAttribute('aria-expanded'), 'true');
  assert.equal(await page.locator('[data-testid^="host-resource-row-"]').count(), 5, 'expanded list keeps all five hosts');
  const expandedNames = await page.locator('[data-testid^="host-resource-name-"]').allInnerTexts();
  assert.deepEqual(expandedNames, ['零一', '零二', '零三', '零四', '零五']);
  const expandedOverflow = await page.evaluate(() => {
    const details = document.querySelector('[data-testid="host-resource-details"]');
    const frame = document.querySelector('[data-testid="sidebar-view-frame"]');
    return { details: details.scrollWidth <= details.clientWidth + 1, frame: frame.scrollWidth <= frame.clientWidth + 1, doc: document.documentElement.scrollWidth <= 390 };
  });
  assert.deepEqual(expandedOverflow, { details: true, frame: true, doc: true });
  await shot(page, 'r149-390-5hosts-expanded.png');
  assert.deepEqual(errors, [], 'zero console/page errors for 5+ host folding');
  assert.equal(await page.evaluate(() => window.fixture.toasts.length), 0);
  await page.close();
});

test('R149 Edge R148-2/3/4: 390px expanded unknown long CJK/English host names truncate with ellipsis shrink and never overflow; cpuReady:true with cpuUsedCores:null shows 采样中…/percent never 0.0; aria expanded/selected intact', { timeout: 150000 }, async () => {
  const { page, errors } = await openPage({ width: 390, height: 844 }, { dark: false, touch: true });
  await setFrameWidth(page, 390);
  const longZh = '超长中文主机名称用于验证截断收缩边界零一二三四五六七八九十甲乙丙丁戊己庚辛壬癸';
  const longEn = 'EXTREMELY-LONG-UNKNOWN-ENGLISH-HOSTNAME-FOR-MOBILE-OVERFLOW-BOUNDARY-abcdefghijklmnopqrstuvwxyz-0123456789';
  const boundaryHosts = [
    { serverId: 'lz', label: longZh, status: 'online' },
    { serverId: 'le', label: longEn, status: 'online' },
    { serverId: 'ln', label: '采样中主机', status: 'online' },
    { serverId: 'lh', label: '普通主机', status: 'online' },
  ];
  const boundaryResources = {
    lz: { snapshot: snapshot('lz', { cpuCores: 16, cpuUsedCores: 7, cpuPercent: 44, totalMemMB: 32 * GB, usedMemMB: 17.5 * GB, memPercent: 68, containerCapped: true }) },
    le: { snapshot: snapshot('le', { cpuCores: 12, cpuUsedCores: 3, cpuPercent: 25, totalMemMB: 16 * GB, usedMemMB: 8 * GB, memPercent: 50 }) },
    ln: { snapshot: snapshot('ln', { cpuCores: 16, cpuUsedCores: null, cpuPercent: 37, cpuReady: true, cpuUsageRatio: 0.37, totalMemMB: 32 * GB, usedMemMB: 17.5 * GB, memPercent: 55 }) },
    lh: { snapshot: snapshot('lh', { cpuCores: 8, cpuUsedCores: 4, cpuPercent: 50, totalMemMB: 16 * GB, usedMemMB: 10 * GB, memPercent: 62 }) },
  };
  await seedAndMount(page, { hosts: boundaryHosts, resources: boundaryResources });
  await waitBar(page);
  const summary = page.locator('[data-testid="host-resource-summary"]');
  const summaryText = norm(await summary.innerText());
  for (const expected of ['●超 44/68', '●E 25/50', '●采 37/55', '●普 50/62']) assert.ok(summaryText.includes(expected), `summary keeps short aliases and honest CPU/percent for boundary hosts: ${summaryText}`);
  assert.ok(!/0\.0\/\d+核/.test(summaryText));
  assert.equal(await summary.getAttribute('aria-expanded'), 'false', 'summary accessibilityState.expanded=false initially');
  await shot(page, 'r149-390-boundary-collapsed.png');
  await summary.click();
  const details = page.locator('[data-testid="host-resource-details"]');
  await details.waitFor({ state: 'visible' });
  assert.equal(await summary.getAttribute('aria-expanded'), 'true', 'summary accessibilityState.expanded=true after expanding');

  const layout = await page.evaluate(() => {
    const q = (id) => document.querySelector(`[data-testid="${id}"]`);
    const rect = (node) => { const r = node.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; };
    const frame = q('sidebar-view-frame');
    const details = q('host-resource-details');
    const rows = ['lz', 'le', 'ln', 'lh'].map((id) => {
      const row = q(`host-resource-row-${id}`);
      const name = q(`host-resource-name-${id}`);
      const used = q(`host-resource-used-${id}`);
      const ns = getComputedStyle(name);
      const us = getComputedStyle(used);
      const ps = getComputedStyle(name.parentElement);
      return {
        id, rowRect: rect(row), rowText: row.innerText, rowScrollWidth: row.scrollWidth, rowClientWidth: row.clientWidth,
        name: {
          text: name.textContent, rect: rect(name), scrollWidth: name.scrollWidth, clientWidth: name.clientWidth,
          scrollHeight: name.scrollHeight, clientHeight: name.clientHeight,
          flexShrink: ns.flexShrink, flexGrow: ns.flexGrow, minWidth: ns.minWidth, overflow: ns.overflow, textOverflow: ns.textOverflow,
          webkitLineClamp: ns.getPropertyValue('-webkit-line-clamp'), display: ns.display,
        },
        parent: { flexDirection: ps.flexDirection, minWidth: ps.minWidth },
        used: { text: used.textContent, rect: rect(used), scrollWidth: used.scrollWidth, clientWidth: used.clientWidth, flexShrink: us.flexShrink },
      };
    });
    return {
      frame: rect(frame), details: rect(details), rows,
      detailsScrollWidth: details.scrollWidth, detailsClientWidth: details.clientWidth, detailsText: details.innerText,
      docScrollWidth: document.documentElement.scrollWidth, bodyScrollWidth: document.body.scrollWidth,
      frameScrollWidth: frame.scrollWidth, frameClientWidth: frame.clientWidth,
    };
  });
  const expectedFullNames = { lz: longZh, le: longEn, ln: '采样中主机', lh: '普通主机' };
  for (const row of layout.rows) {
    assert.equal(row.name.text, expectedFullNames[row.id], `${row.id}: full host name text is preserved (not sliced in data)`);
    assert.equal(row.name.flexShrink, '1', `${row.id}: name flexShrink 1`);
    assert.equal(row.name.minWidth, '0px', `${row.id}: name minWidth 0`);
    assert.equal(row.name.overflow, 'hidden', `${row.id}: name overflow hidden`);
    assert.equal(row.name.textOverflow, 'ellipsis', `${row.id}: name tail ellipsis`);
    assert.equal(row.name.webkitLineClamp, '1', `${row.id}: name clamps to exactly one line`);
    assert.equal(row.parent.flexDirection, 'row');
    assert.equal(row.parent.minWidth, '0px', `${row.id}: parent row minWidth 0`);
    assert.equal(row.used.flexShrink, '0', `${row.id}: right-side used/total metric flexShrink 0`);
    assert.ok(row.used.scrollWidth <= row.used.clientWidth + 1, `${row.id}: right metric never truncated (${row.used.scrollWidth}/${row.used.clientWidth})`);
    assert.ok(row.used.rect.right <= layout.frame.right + 0.5 && row.used.rect.left >= layout.frame.left - 0.5, `${row.id}: right metric inside frame`);
    assert.ok(row.name.rect.left >= row.rowRect.left - 0.5 && row.name.rect.right <= layout.frame.right + 0.5, `${row.id}: name box inside frame`);
    assert.ok(row.name.rect.right <= row.used.rect.left + 0.5, `${row.id}: name box ends before right metric (${row.name.rect.right} <= ${row.used.rect.left})`);
    assert.ok(row.rowRect.right <= layout.frame.right + 0.5, `${row.id}: row inside 390 frame`);
    assert.ok(row.rowScrollWidth <= row.rowClientWidth + 1, `${row.id}: row has zero horizontal overflow (${row.rowScrollWidth}/${row.rowClientWidth})`);
  }
  const [zhRow, enRow, nullRow, normalRow] = ['lz', 'le', 'ln', 'lh'].map((id) => layout.rows.find((row) => row.id === id));
  assert.ok(zhRow.name.scrollWidth > zhRow.name.clientWidth + 20 || zhRow.name.scrollHeight > zhRow.name.clientHeight + 5, `long CJK unknown name is actively truncated (w ${zhRow.name.scrollWidth}/${zhRow.name.clientWidth}, h ${zhRow.name.scrollHeight}/${zhRow.name.clientHeight}, box ${JSON.stringify(zhRow.name.rect)})`);
  assert.ok(enRow.name.scrollWidth > enRow.name.clientWidth + 20 || enRow.name.scrollHeight > enRow.name.clientHeight + 5, `long English unknown name is actively truncated (w ${enRow.name.scrollWidth}/${enRow.name.clientWidth}, h ${enRow.name.scrollHeight}/${enRow.name.clientHeight}, box ${JSON.stringify(enRow.name.rect)})`);
  assert.ok(normalRow.name.scrollWidth <= normalRow.name.clientWidth + 1, 'short normal name fits without clipping');
  // R148 reminder 3: ready CPU but null used cores → sampling fallback/percent, never a fabricated 0.0/16核.
  assert.equal(nullRow.name.text, '采样中主机');
  assert.ok(nullRow.rowText.includes('采样中…'), `null cpuUsedCores row falls back to 采样中…: ${nullRow.rowText}`);
  assert.ok(nullRow.rowText.includes('37%'), `ready CPU percent remains visible: ${nullRow.rowText}`);
  assert.equal(/0\.0\/\d+核/.test(nullRow.rowText), false, 'never fabricates 0.0/16核 when cpuUsedCores is null even if cpuReady true');
  assert.equal(nullRow.rowText.includes('0.0/16核'), false);
  assert.ok(normalRow.used.text.includes('4.0/8核'), 'genuine numeric used cores still display');
  assert.ok(zhRow.used.text.includes('7.0/16核 · 17.5/32G'));
  assert.ok(layout.docScrollWidth <= 390 && layout.bodyScrollWidth <= 390, `no document overflow long names: ${layout.docScrollWidth}/${layout.bodyScrollWidth}`);
  assert.ok(layout.frameScrollWidth <= layout.frameClientWidth + 1 && layout.detailsScrollWidth <= layout.detailsClientWidth + 1, 'no frame/details horizontal overflow long names');
  await shot(page, 'r149-390-boundary-expanded.png');

  // Real click on the clipped long-name cell still bubbles to the anywhere-in-expanded-area target.
  await page.locator('[data-testid="host-resource-name-lz"]').click();
  const drawer = page.locator('[data-testid="host-resource-drawer"]');
  await drawer.waitFor({ state: 'visible' });
  const drawerInfo = await page.evaluate(() => {
    const d = document.querySelector('[data-testid="host-resource-drawer"]');
    return { text: d.innerText, scrollWidth: d.scrollWidth, clientWidth: d.clientWidth, doc: document.documentElement.scrollWidth };
  });
  const drawerText = norm(drawerInfo.text);
  assert.ok(drawerText.includes(longZh), 'drawer still shows the full long CJK host name');
  assert.ok(drawerText.includes(longEn), 'drawer still shows the full long English host name');
  assert.ok(drawerText.includes('CPU：采样中… · 37%'), 'drawer shows sampling fallback + real percent for ready CPU with null used cores');
  assert.equal(/0\.0\/\d+核/.test(drawerText), false, 'drawer never fabricates 0.0 cores from cpuUsedCores:null');
  assert.ok(drawerInfo.scrollWidth <= drawerInfo.clientWidth + 1 && drawerInfo.doc <= 390, 'drawer has zero horizontal overflow with long names');
  // R148 reminder 4 / accessibilityState.selected on interval controls (real clicks).
  assert.equal(await page.locator('[data-testid="host-resource-interval-10"]').getAttribute('aria-selected'), 'true');
  for (const sec of [5, 15, 30]) assert.equal(await page.locator(`[data-testid="host-resource-interval-${sec}"]`).getAttribute('aria-selected'), 'false');
  await page.locator('[data-testid="host-resource-interval-15"]').click();
  assert.equal(await page.locator('[data-testid="host-resource-interval-15"]').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('[data-testid="host-resource-interval-10"]').getAttribute('aria-selected'), 'false');
  await page.locator('[data-testid="host-resource-interval-10"]').click();
  assert.equal(await page.locator('[data-testid="host-resource-interval-10"]').getAttribute('aria-selected'), 'true');
  await shot(page, 'r149-390-boundary-drawer.png');
  await page.locator('[data-testid="host-resource-close"]').click();
  await drawer.waitFor({ state: 'detached' });
  await summary.click();
  assert.equal(await summary.getAttribute('aria-expanded'), 'false', 'summary expanded state returns to false after collapse');
  assert.deepEqual(errors, [], 'zero console/page errors for boundary names/cpu null');
  assert.equal(await page.evaluate(() => window.fixture.toasts.length), 0);
  await page.close();
});

test('R149 Edge R149-01 r2: 390px cpuReady:false never shows used cores for cpuUsedCores 7 / 0 / null — expanded rows show --/N核 and drawer shows 采样中…, never 7.0/N核 or fake 0.0/N核', { timeout: 120000 }, async () => {
  const { page, errors } = await openPage({ width: 390, height: 844 }, { dark: false, touch: true });
  await setFrameWidth(page, 390);
  const hosts = [
    { serverId: 'u7', label: '甲未就绪', status: 'online' },
    { serverId: 'u0', label: '乙未就绪', status: 'online' },
    { serverId: 'un', label: '丙未就绪', status: 'online' },
  ];
  const resources = {
    // Even though the raw used-core fields look usable (7 / 0), cpuReady:false must win and hide them completely.
    u7: { snapshot: snapshot('u7', { cpuCores: 16, cpuReady: false, cpuUsedCores: 7, cpuPercent: 42, cpuUsageRatio: 0.42, memPercent: 21, usedMemMB: 7 * GB, totalMemMB: 32 * GB }) },
    u0: { snapshot: snapshot('u0', { cpuCores: 8, cpuReady: false, cpuUsedCores: 0, cpuPercent: 0, cpuUsageRatio: 0, memPercent: 31, usedMemMB: 8 * GB, totalMemMB: 32 * GB }) },
    un: { snapshot: snapshot('un', { cpuCores: 12, cpuReady: false, cpuUsedCores: null, cpuPercent: null, cpuUsageRatio: null, memPercent: 41, usedMemMB: 9 * GB, totalMemMB: 32 * GB }) },
  };
  await seedAndMount(page, { hosts, resources });
  await waitBar(page);
  const summaryText = norm(await page.locator('[data-testid="host-resource-summary"]').innerText());
  for (const expected of ['●甲 --/21', '●乙 --/31', '●丙 --/41']) assert.ok(summaryText.includes(expected), `unready CPU summary shows --/memory%: ${summaryText}`);
  for (const forbidden of ['7/', '0/21', '42/21', '0/31']) assert.equal(summaryText.includes(forbidden), false, `unready summary never leaks raw used cores/percent: ${forbidden}`);
  await shot(page, 'r149-390-unready-collapsed.png');
  await page.locator('[data-testid="host-resource-summary"]').click();
  const details = page.locator('[data-testid="host-resource-details"]');
  await details.waitFor({ state: 'visible' });
  const expanded = await page.evaluate(() => {
    const q = (id) => document.querySelector(`[data-testid="${id}"]`);
    return Object.fromEntries(['u7', 'u0', 'un'].map((id) => [id, { row: q(`host-resource-row-${id}`).innerText, used: q(`host-resource-used-${id}`).innerText, cpuBar: q(`host-resource-cpu-fill-${id}`).getBoundingClientRect().width }]));
  });
  assert.ok(expanded.u7.row.includes('--/16核') && expanded.u7.row.includes('--%'), `u7 unready expanded row: ${expanded.u7.row}`);
  assert.ok(expanded.u0.row.includes('--/8核') && expanded.u0.row.includes('--%'), `u0 unready expanded row: ${expanded.u0.row}`);
  assert.ok(expanded.un.row.includes('--/12核') && expanded.un.row.includes('--%'), `un unready expanded row: ${expanded.un.row}`);
  for (const [id, info] of Object.entries(expanded)) {
    assert.equal(/7\.0\/\d+核/.test(info.row) || /0\.0\/\d+核/.test(info.row), false, `${id}: unready expanded row never shows 7.0/N核 or 0.0/N核: ${info.row}`);
    assert.equal(/\b42%|\b0%/.test(info.row), false, `${id}: unready CPU raw percent (42% / 0%) never shown: ${info.row}`);
    assert.equal(info.cpuBar, 0, `${id}: unready CPU progress fill stays empty`);
  }
  assert.ok(expanded.u7.used.includes('--/16核') && !expanded.u7.used.includes('7.0/16核'));
  assert.ok(expanded.u0.used.includes('--/8核') && !expanded.u0.used.includes('0.0/8核'));
  await shot(page, 'r149-390-unready-expanded.png');
  await page.locator('[data-testid="host-resource-row-u7"]').click();
  const drawer = page.locator('[data-testid="host-resource-drawer"]');
  await drawer.waitFor({ state: 'visible' });
  const drawerText = norm(await drawer.innerText());
  const samplingLines = drawerText.match(/CPU：采样中… · --%/g) ?? [];
  assert.equal(samplingLines.length, 3, `all three unready hosts show drawer sampling state: ${drawerText}`);
  for (const forbidden of ['7.0/16核', '0.0/8核', '--/16核', '--/8核', '--/12核', '· 42%', '· 0%']) {
    assert.equal(drawerText.includes(forbidden), false, `unready drawer never shows ${forbidden}: ${drawerText}`);
  }
  await shot(page, 'r149-390-unready-drawer.png');
  assert.deepEqual(errors, [], 'zero console/page errors for unready CPU boundary');
  assert.equal(await page.evaluate(() => window.fixture.toasts.length), 0);
  await page.close();
});
