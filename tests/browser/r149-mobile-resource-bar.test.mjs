/**
 * R149 mobile resource bar — real Microsoft Edge regressions kept in sync with
 * the R153 approved UI v2 (typographic surface1 summary, compact expanded rows,
 * two-column degraded drawer). The full 1:1 visual/scheduler/search suite lives
 * in tests/browser/r153-mobile-ui-v2.test.mjs; this file preserves the original
 * R149 boundary guarantees: PC never renders/polls, 5+ hosts fold +K, long
 * names shrink, cpuReady/cpuUsedCores stay honest, missing/partial CHO is silent.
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
const GB = 1024;
const LIGHT = {
  surface0: '#ffffff', surface1: '#f4f4f5', surface2: '#e4e4e7', border: '#d4d4d8',
  foreground: '#09090b', foregroundMuted: '#71717a', accent: '#16a34a', accentForeground: '#ffffff',
  statusSuccess: '#22c55e', statusWarning: '#d97706', statusDanger: '#dc2626',
};
const HOSTS = [
  { serverId: 'h1', label: '公司-pc', status: 'online' },
  { serverId: 'h2', label: '家-pc', status: 'online' },
  { serverId: 'h3', label: '公司-笔记本', status: 'online' },
  { serverId: 'h4', label: 'cage', status: 'online' },
];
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
const rgb = (hex) => {
  const n = parseInt(hex.replace('#', ''), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
};
const norm = (text) => text.replace(/\s+/g, ' ').trim();

async function openPage(viewport = { width: 390, height: 844 }, { touch = true } = {}) {
  const page = await browser.newPage({ viewport, ...(touch ? { hasTouch: true } : {}) });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.setDefaultTimeout(10000);
  await page.goto(url);
  await page.waitForFunction(() => Boolean(window.fixture));
  return { page, errors };
}
async function setFrameWidth(page, width) {
  await page.addStyleTag({ content: `[data-testid="sidebar-view-frame"]{width:${width}px !important}` });
}
async function seedAndMount(page, { hosts = HOSTS, resources = resourceSpecs() } = {}) {
  await page.evaluate(({ hosts: list, values }) => {
    window.fixture.seed({ hosts: list, projects: [], workspaces: [], agents: [], settingsValues: values });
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

test('R149 Edge: wide PC desktop 1280/1920 never renders the mobile bar and never calls CHO', { timeout: 120000 }, async () => {
  for (const width of [1280, 1920]) {
    const { page, errors } = await openPage({ width, height: 900 }, { touch: false });
    await seedAndMount(page);
    await page.waitForTimeout(250);
    assert.equal(await page.locator('[data-testid="host-resource-bar"]').count(), 0, `${width}: desktop renders no RWS mobile resource bar`);
    assert.equal(await page.locator('[data-testid="host-resource-summary"]').count(), 0);
    assert.equal(await page.locator('[data-testid="host-resource-drawer"]').count(), 0);
    assert.equal((await page.locator('body').innerText()).includes('公 38/59'), false, `${width}: no mobile summary text on PC`);
    assert.equal(await page.evaluate(() => window.fixture.hostResourceCalls.length), 0, `${width}: desktop performs zero CHO RPC polling`);
    assert.equal(await page.evaluate(() => window.fixture.hostResourceViewCalls.length), 0, `${width}: desktop performs zero scheduler view polling`);
    assert.deepEqual(errors, [], `${width}: zero console/page errors`);
    await page.close();
  }
});

test('R149/R153 Edge R148-1: 390px 5+ hosts fold the typographic summary tail into a compact +K badge by measured widths with zero horizontal overflow; expanded lists all five as compact single-line rows', { timeout: 120000 }, async () => {
  const { page, errors } = await openPage({ width: 390, height: 844 }, { touch: true });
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
    const chips = [...document.querySelectorAll('[data-testid^="host-resource-chip-z"]')].map((chip) => ({ id: chip.getAttribute('data-testid'), text: chip.innerText, rect: rect(chip) }));
    return {
      frame: rect(frame), bar: rect(bar), summary: rect(summary), summaryText: summary.innerText, chips,
      badge: badge ? { text: badge.innerText.trim(), rect: rect(badge), backgroundColor: getComputedStyle(badge).backgroundColor } : null,
      expanded: summary.getAttribute('aria-expanded'),
      dotGlyph: summary.innerText.includes('●'),
      docScrollWidth: document.documentElement.scrollWidth, bodyScrollWidth: document.body.scrollWidth,
      frameScrollWidth: frame.scrollWidth, frameClientWidth: frame.clientWidth,
      barScrollWidth: bar.scrollWidth, barClientWidth: bar.clientWidth,
      summaryScrollWidth: summary.scrollWidth, summaryClientWidth: summary.clientWidth,
    };
  });
  const foldedText = norm(folded.summaryText);
  assert.equal(folded.chips.length, 4, 'exactly four typographic chips stay in the single-line summary for 5 hosts');
  assert.deepEqual(folded.chips.map((chip) => norm(chip.text)), ['零 41/61', '零二 42/62', '零三 43/63', '零四 44/64'], 'CJK two-char collision aliases 零三/零四 are rendered with their wider measured widths');
  assert.equal(foldedText.includes('零五'), false, 'hidden fifth host is folded out of the summary line');
  assert.equal(folded.dotGlyph, false, 'R153 summary has no colored status dots');
  assert.ok(folded.badge, 'compact +K overflow badge is rendered at the tail');
  assert.equal(folded.badge.text, '+1');
  assert.ok(folded.badge.rect.width > 0 && folded.badge.rect.width <= 36, `overflow badge is compact: ${folded.badge.rect.width}px`);
  assert.ok(folded.badge.rect.height > 0 && folded.badge.rect.height <= 20, `overflow badge stays on the summary line: ${folded.badge.rect.height}px`);
  assert.equal(folded.badge.backgroundColor, rgb(LIGHT.surface2));
  assert.ok(folded.badge.rect.right <= folded.summary.right + 0.5 && folded.badge.rect.left >= folded.summary.left - 0.5, 'badge inside summary bounds');
  for (const chip of folded.chips) {
    assert.ok(chip.rect.left >= folded.summary.left - 0.5 && chip.rect.right <= folded.summary.right + 0.5, `chip ${chip.text} inside summary bounds: ${JSON.stringify(chip.rect)}`);
    assert.ok(chip.rect.right <= folded.badge.rect.left, `chip ${chip.text} stays left of the +K badge`);
    assert.ok(chip.rect.top >= folded.summary.top - 0.5 && chip.rect.bottom <= folded.summary.bottom + 0.5, 'chip on the single summary line');
  }
  assert.equal(folded.expanded, 'false');
  assert.ok(folded.docScrollWidth <= 390 && folded.bodyScrollWidth <= 390, `no document overflow 5+ hosts: ${folded.docScrollWidth}/${folded.bodyScrollWidth}`);
  assert.ok(folded.frameScrollWidth <= folded.frameClientWidth + 1, `frame no overflow: ${folded.frameScrollWidth}/${folded.frameClientWidth}`);
  assert.ok(folded.barScrollWidth <= folded.barClientWidth + 1, `bar no overflow: ${folded.barScrollWidth}/${folded.barClientWidth}`);
  assert.ok(folded.summaryScrollWidth <= folded.summaryClientWidth + 1, `summary no overflow/clipping: ${folded.summaryScrollWidth}/${folded.summaryClientWidth}`);
  await shot(page, 'r149-r153-390-5hosts-folded.png');

  await page.locator('[data-testid="host-resource-summary"]').click();
  const details = page.locator('[data-testid="host-resource-details"]');
  await details.waitFor({ state: 'visible' });
  assert.equal(await page.getByTestId('host-resource-summary').getAttribute('aria-expanded'), 'true');
  assert.equal(await page.locator('[data-testid^="host-resource-row-"]').count(), 5, 'expanded list keeps all five hosts');
  const expandedNames = await page.locator('[data-testid^="host-resource-name-"]').allInnerTexts();
  assert.deepEqual(expandedNames, ['零一', '零二', '零三', '零四', '零五']);
  const heights = await page.locator('[data-testid^="host-resource-row-"]').evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height));
  for (const height of heights) assert.ok(Math.abs(height - 28) <= 0.6, `expanded row compact height 28: ${height}`);
  const expandedOverflow = await page.evaluate(() => {
    const details = document.querySelector('[data-testid="host-resource-details"]');
    const frame = document.querySelector('[data-testid="sidebar-view-frame"]');
    return { details: details.scrollWidth <= details.clientWidth + 1, frame: frame.scrollWidth <= frame.clientWidth + 1, doc: document.documentElement.scrollWidth <= 390 };
  });
  assert.deepEqual(expandedOverflow, { details: true, frame: true, doc: true });
  await shot(page, 'r149-r153-390-5hosts-expanded.png');
  assert.deepEqual(errors, [], 'zero console/page errors for 5+ host folding');
  assert.equal(await page.evaluate(() => window.fixture.toasts.length), 0);
  await page.close();
});

test('R149/R153 Edge R148-2/3: 390px expanded unknown long CJK/English names shrink with tail ellipsis and right metrics never shrink; ready CPU with null used cores stays 37% in the row and uses 已用 — / 共 16 核 in the degraded drawer, never 0.0', { timeout: 150000 }, async () => {
  const { page, errors } = await openPage({ width: 390, height: 844 }, { touch: true });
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
  for (const expected of ['超 44/68', 'E 25/50', '采 37/55', '普 50/62']) assert.ok(summaryText.includes(expected), `summary keeps short aliases and honest CPU/memory for boundary hosts: ${summaryText}`);
  assert.equal(summaryText.includes('●'), false);
  assert.ok(!/0\.0\/\d+/.test(summaryText));
  const valueColors = await page.evaluate(() => Object.fromEntries(['lz', 'le', 'ln', 'lh'].map((id) => [id, getComputedStyle(document.querySelector(`[data-testid="host-resource-chip-value-${id}"]`)).color])));
  assert.equal(valueColors.lz, rgb(LIGHT.statusWarning), 'peak 68 host uses restrained amber numerals');
  assert.equal(valueColors.le, rgb(LIGHT.foreground));
  assert.equal(valueColors.ln, rgb(LIGHT.foreground));
  assert.equal(valueColors.lh, rgb(LIGHT.foreground));
  assert.equal(await summary.getAttribute('aria-expanded'), 'false', 'summary accessibilityState.expanded=false initially');
  await summary.click();
  const details = page.locator('[data-testid="host-resource-details"]');
  await details.waitFor({ state: 'visible' });
  assert.equal(await summary.getAttribute('aria-expanded'), 'true', 'summary accessibilityState.expanded=true after expanding');

  const layout = await page.evaluate(() => {
    const q = (id) => document.querySelector(`[data-testid="${id}"]`);
    const rect = (node) => { const r = node.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; };
    const frame = q('sidebar-view-frame');
    const detailsNode = q('host-resource-details');
    const rows = ['lz', 'le', 'ln', 'lh'].map((id) => {
      const row = q(`host-resource-row-${id}`);
      const name = q(`host-resource-name-${id}`);
      const metrics = q(`host-resource-metrics-${id}`);
      const cpu = q(`host-resource-expanded-cpu-${id}`);
      const mem = q(`host-resource-expanded-mem-${id}`);
      const ns = getComputedStyle(name); const ms = getComputedStyle(metrics);
      return {
        id, rowRect: rect(row), rowText: row.innerText, rowScrollWidth: row.scrollWidth, rowClientWidth: row.clientWidth, rowMinWidth: getComputedStyle(row).minWidth,
        name: { text: name.textContent, rect: rect(name), scrollWidth: name.scrollWidth, clientWidth: name.clientWidth, scrollHeight: name.scrollHeight, clientHeight: name.clientHeight, flexShrink: ns.flexShrink, flexGrow: ns.flexGrow, flexBasis: ns.flexBasis, minWidth: ns.minWidth, overflow: ns.overflow, textOverflow: ns.textOverflow, webkitLineClamp: ns.getPropertyValue('-webkit-line-clamp'), display: ns.display },
        metrics: { rect: rect(metrics), flexShrink: ms.flexShrink },
        cpu: { text: cpu.textContent, rect: rect(cpu) }, mem: { text: mem.textContent, rect: rect(mem) },
      };
    });
    return { frame: rect(frame), details: rect(detailsNode), rows, docScrollWidth: document.documentElement.scrollWidth, bodyScrollWidth: document.body.scrollWidth, frameScrollWidth: frame.scrollWidth, frameClientWidth: frame.clientWidth, detailsScrollWidth: detailsNode.scrollWidth, detailsClientWidth: detailsNode.clientWidth };
  });
  const expectedFullNames = { lz: longZh, le: longEn, ln: '采样中主机', lh: '普通主机' };
  for (const row of layout.rows) {
    assert.equal(row.name.text, expectedFullNames[row.id], `${row.id}: full host name text preserved`);
    assert.equal(row.name.flexShrink, '1');
    assert.equal(row.name.minWidth, '0px');
    assert.equal(row.name.overflow, 'hidden');
    assert.equal(row.name.textOverflow, 'ellipsis');
    assert.equal(row.name.webkitLineClamp, '1');
    assert.equal(row.rowMinWidth, '0px');
    assert.equal(row.metrics.flexShrink, '0', `${row.id}: right-side metrics never shrink`);
    assert.ok(row.metrics.rect.right <= layout.frame.right + 0.5 && row.metrics.rect.left >= layout.frame.left - 0.5, `${row.id}: right metrics inside frame`);
    assert.ok(norm(row.rowText).includes('CPU') && norm(row.rowText).includes('内存') && norm(row.rowText).includes('›'));
    assert.ok(row.name.rect.left >= row.rowRect.left - 0.5 && row.name.rect.right <= row.metrics.rect.left + 0.5, `${row.id}: name box ends before the shrink-0 metrics (${row.name.rect.right} <= ${row.metrics.rect.left})`);
    assert.ok(Math.abs(row.rowRect.height - 28) <= 0.6, `${row.id}: compact 28px single-line row (${row.rowRect.height})`);
    assert.ok(row.rowScrollWidth <= row.rowClientWidth + 1, `${row.id}: row zero horizontal overflow`);
  }
  const [zhRow, enRow, nullRow, normalRow] = ['lz', 'le', 'ln', 'lh'].map((id) => layout.rows.find((row) => row.id === id));
  assert.ok(zhRow.name.scrollWidth > zhRow.name.clientWidth + 20 || zhRow.name.scrollHeight > zhRow.name.clientHeight + 5, `long CJK name actively tail-truncated (${zhRow.name.scrollWidth}/${zhRow.name.clientWidth})`);
  assert.ok(enRow.name.scrollWidth > enRow.name.clientWidth + 20 || enRow.name.scrollHeight > enRow.name.clientHeight + 5, `long English name actively tail-truncated (${enRow.name.scrollWidth}/${enRow.name.clientWidth})`);
  assert.equal(nullRow.cpu.text, '37%', 'ready CPU percent remains visible even when cpuUsedCores is null');
  assert.equal(nullRow.mem.text, '55%');
  assert.equal(normalRow.cpu.text, '50%');
  assert.equal(normalRow.mem.text, '62%');
  assert.ok(layout.docScrollWidth <= 390 && layout.bodyScrollWidth <= 390, 'no document overflow long names');
  assert.ok(layout.frameScrollWidth <= layout.frameClientWidth + 1 && layout.detailsScrollWidth <= layout.detailsClientWidth + 1, 'no frame/details horizontal overflow long names');

  // Tapping a row in the expanded area still opens the degraded (old CHO) drawer.
  await page.locator('[data-testid="host-resource-name-lz"]').click();
  const drawer = page.locator('[data-testid="host-resource-drawer"]');
  await drawer.waitFor({ state: 'visible' });
  const drawerText = norm(await drawer.innerText());
  assert.ok(drawerText.includes(longZh), 'drawer shows the full long CJK host name');
  assert.ok(drawerText.includes(longEn), 'drawer shows the full long English host name');
  assert.ok(drawerText.includes('主机资源详情'));
  const subTexts = await page.evaluate(() => Object.fromEntries(['lz', 'le', 'ln', 'lh'].map((id) => [id, document.querySelector(`[data-testid="host-resource-cpu-sub-${id}"]`).textContent])));
  assert.equal(subTexts.ln, '已用 — / 共 16 核', 'ready CPU with null used cores uses the explicit em-dash fallback, never 0.0');
  assert.equal(subTexts.lz, '7.0 / 16 核');
  assert.equal(subTexts.lh, '4.0 / 8 核');
  assert.ok(drawerText.includes('17.5 / 32.0 GB'));
  assert.equal(/0\.0 \/ 16 核|0\.0\/16核/.test(drawerText), false, 'drawer never fabricates 0.0 cores for null used cores');
  const drawerOverflow = await page.evaluate(() => { const d = document.querySelector('[data-testid="host-resource-drawer"]'); return { sw: d.scrollWidth, cw: d.clientWidth, doc: document.documentElement.scrollWidth }; });
  assert.ok(drawerOverflow.sw <= drawerOverflow.cw + 1 && drawerOverflow.doc <= 390, 'drawer has zero horizontal overflow with long names');
  await shot(page, 'r149-r153-390-boundary-drawer.png');
  assert.deepEqual(errors, [], 'zero console/page errors for boundary names/cpu null');
  assert.equal(await page.evaluate(() => window.fixture.toasts.length), 0);
  await page.close();
});

test('R149/R153 Edge R149-01 r2: 390px cpuReady:false never leaks used cores for cpuUsedCores 7 / 0 / null — summary --, expanded —, drawer 采样中… with CPU percent —, never 7.0/N核 or fake 0.0/N核', { timeout: 120000 }, async () => {
  const { page, errors } = await openPage({ width: 390, height: 844 }, { touch: true });
  await setFrameWidth(page, 390);
  const hosts = [
    { serverId: 'u7', label: '甲未就绪', status: 'online' },
    { serverId: 'u0', label: '乙未就绪', status: 'online' },
    { serverId: 'un', label: '丙未就绪', status: 'online' },
  ];
  const resources = {
    u7: { snapshot: snapshot('u7', { cpuCores: 16, cpuReady: false, cpuUsedCores: 7, cpuPercent: 42, cpuUsageRatio: 0.42, memPercent: 21, usedMemMB: 7 * GB, totalMemMB: 32 * GB }) },
    u0: { snapshot: snapshot('u0', { cpuCores: 8, cpuReady: false, cpuUsedCores: 0, cpuPercent: 0, cpuUsageRatio: 0, memPercent: 31, usedMemMB: 8 * GB, totalMemMB: 32 * GB }) },
    un: { snapshot: snapshot('un', { cpuCores: 12, cpuReady: false, cpuUsedCores: null, cpuPercent: null, cpuUsageRatio: null, memPercent: 41, usedMemMB: 9 * GB, totalMemMB: 32 * GB }) },
  };
  await seedAndMount(page, { hosts, resources });
  await waitBar(page);
  const summaryText = norm(await page.locator('[data-testid="host-resource-summary"]').innerText());
  for (const expected of ['甲 --/21', '乙 --/31', '丙 --/41']) assert.ok(summaryText.includes(expected), `unready CPU summary shows honest --/memory%: ${summaryText}`);
  for (const forbidden of ['7/', '0/21', '42/21', '0/31', '42%', '0%']) assert.equal(summaryText.includes(forbidden), false, `unready summary never leaks raw used cores/percent: ${forbidden}`);
  await page.locator('[data-testid="host-resource-summary"]').click();
  const details = page.locator('[data-testid="host-resource-details"]');
  await details.waitFor({ state: 'visible' });
  const expanded = await page.evaluate(() => {
    const q = (id) => document.querySelector(`[data-testid="${id}"]`);
    return Object.fromEntries(['u7', 'u0', 'un'].map((id) => [id, { row: q(`host-resource-row-${id}`).innerText, cpu: q(`host-resource-expanded-cpu-${id}`).textContent, cpuColor: getComputedStyle(q(`host-resource-expanded-cpu-${id}`)).color, mem: q(`host-resource-expanded-mem-${id}`).textContent }]));
  });
  assert.equal(expanded.u7.cpu, '—');
  assert.equal(expanded.u0.cpu, '—');
  assert.equal(expanded.un.cpu, '—');
  assert.equal(expanded.u7.cpuColor, rgb(LIGHT.foregroundMuted), 'unavailable metric uses muted tone');
  assert.equal(expanded.u7.mem, '21%');
  assert.equal(expanded.u0.mem, '31%');
  assert.equal(expanded.un.mem, '41%');
  for (const [id, info] of Object.entries(expanded)) {
    assert.equal(/7\.0\/\d+|0\.0\/\d+|7\.0 \/|0\.0 \//.test(info.row), false, `${id}: unready row never shows used cores: ${info.row}`);
    assert.equal(/\b42%|\b0%/.test(info.row), false, `${id}: unready CPU raw percent (42% / 0%) never shown: ${info.row}`);
  }
  await page.locator('[data-testid="host-resource-row-u7"]').click();
  const drawer = page.locator('[data-testid="host-resource-drawer"]');
  await drawer.waitFor({ state: 'visible' });
  const drawerText = norm(await drawer.innerText());
  const subs = await page.evaluate(() => Object.fromEntries(['u7', 'u0', 'un'].map((id) => [id, { sub: document.querySelector(`[data-testid="host-resource-cpu-sub-${id}"]`).textContent, pct: document.querySelector(`[data-testid="host-resource-cpu-percent-${id}"]`).textContent, fill: document.querySelector(`[data-testid="host-resource-cpu-fill-${id}"]`).getBoundingClientRect().width }])));
  for (const id of ['u7', 'u0', 'un']) {
    assert.equal(subs[id].sub, '采样中…', `${id}: unready card shows 采样中…`);
    assert.equal(subs[id].pct, '—', `${id}: unready card percent is honest em-dash`);
    assert.equal(subs[id].fill, 0, `${id}: unready CPU progress fill stays empty`);
  }
  for (const forbidden of ['7.0 / 16 核', '0.0 / 8 核', '7.0/16核', '0.0/8核', '已用 — / 共 16 核', '· 42%', '· 0%']) assert.equal(drawerText.includes(forbidden), false, `unready drawer never shows ${forbidden}: ${drawerText}`);
  await shot(page, 'r149-r153-390-unready-drawer.png');
  assert.deepEqual(errors, [], 'zero console/page errors for unready CPU boundary');
  assert.equal(await page.evaluate(() => window.fixture.toasts.length), 0);
  await page.close();
});

test('R149/R153 Edge: CHO missing hides silently with zero errors/toasts; rejected+invalid hosts isolate and only the healthy host renders in the typographic summary (390)', { timeout: 120000 }, async () => {
  const missing = await openPage({ width: 390, height: 844 }, { touch: true });
  await setFrameWidth(missing.page, 390);
  await seedAndMount(missing.page, { resources: null });
  await missing.page.waitForTimeout(350);
  assert.equal(await missing.page.locator('[data-testid="host-resource-bar"]').count(), 0, 'no CHO data → bar completely hidden, zero height');
  assert.equal(await missing.page.locator('[data-testid="host-resource-summary"]').count(), 0);
  assert.equal(await missing.page.locator('[data-testid="host-resource-drawer"]').count(), 0);
  assert.equal(await missing.page.evaluate(() => window.fixture.toasts.length), 0, 'no error toast/red banner');
  assert.deepEqual(missing.errors, [], 'missing CHO is silent: zero console/page errors');
  const toolbarTop = await missing.page.evaluate(() => document.querySelector('[data-testid="host-tree-toolbar"]').getBoundingClientRect().top);
  assert.ok(toolbarTop <= 60, `hidden bar reserves no vertical block: toolbar starts at ${toolbarTop}`);
  await missing.page.close();

  const partial = await openPage({ width: 390, height: 844 }, { touch: true });
  await setFrameWidth(partial.page, 390);
  const specs = {
    h1: { reject: 'plugin RPC cross-host-orchestrator.get-host-resources not found' },
    h2: resourceSpecs().h2,
    h3: { snapshot: { ...snapshot('h3'), unexpected: true } },
  };
  await seedAndMount(partial.page, { resources: specs });
  await waitBar(partial.page);
  const text = norm(await partial.page.locator('[data-testid="host-resource-summary"]').innerText());
  assert.ok(text.includes('家 18/51'), `only healthy host shown: ${text}`);
  for (const absent of ['公', '本', '笼', '●', '在线', '错误', '失败']) assert.equal(text.includes(absent), false, `degraded summary omits ${absent}: ${text}`);
  assert.equal(await partial.page.locator('[data-testid="host-resource-bar"]').count(), 1);
  assert.equal(await partial.page.evaluate(() => window.fixture.toasts.length), 0, 'per-host failures never toast');
  assert.deepEqual(partial.errors, [], 'per-host failures caught: zero console/page errors');
  await partial.page.close();
});
