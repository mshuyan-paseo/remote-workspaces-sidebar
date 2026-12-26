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
    assert.equal(await page.locator('[data-testid^="host-resource-chip-"], [data-testid^="host-resource-meter-"], [data-testid^="host-resource-ring-"]').count(), 0, `${width}: no mobile graphical resource controls on PC`);
    assert.equal(await page.evaluate(() => window.fixture.hostResourceCalls.length), 0, `${width}: desktop performs zero CHO RPC polling`);
    assert.equal(await page.evaluate(() => window.fixture.hostResourceViewCalls.length), 0, `${width}: desktop performs zero scheduler view polling`);
    assert.deepEqual(errors, [], `${width}: zero console/page errors`);
    await page.close();
  }
});

test('R149/R153/R160-r2 Edge R148-1: 390px 5+ hosts fold the graphical row tail into a compact +K badge with equal flex columns and zero horizontal overflow; pressing the top row opens the drawer directly showing all five hosts (no intermediate expanded rows)', { timeout: 120000 }, async () => {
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
  const foldedItems = await page.evaluate(() => ['z1', 'z2', 'z3', 'z4', 'z5'].map((sid) => {
    const q = (id) => document.querySelector(`[data-testid="${id}"]`);
    const item = q(`host-resource-chip-${sid}`);
    const name = q(`host-resource-chip-name-${sid}`);
    const cpu = q(`host-resource-value-cpu-${sid}`);
    const mem = q(`host-resource-value-mem-${sid}`);
    const r = item?.getBoundingClientRect();
    return item ? { sid, name: name.textContent, cpu: cpu.textContent, mem: mem.textContent, rect: { left: r.left, right: r.right, width: r.width } } : null;
  }));
  const foldedText = norm(folded.summaryText);
  const visibleItems = foldedItems.filter(Boolean);
  assert.equal(folded.chips.length, 4, 'exactly four graphical host items stay in the single-line summary for 5 hosts');
  assert.deepEqual(visibleItems.map((item) => item.name), ['零', '零二', '零三', '零四'], 'aliases for the four visible hosts');
  assert.deepEqual(visibleItems.map((item) => [item.cpu, item.mem]), [['41', '61'], ['42', '62'], ['43', '63'], ['44', '64']], 'visible hosts keep honest CPU top / memory bottom values');
  assert.equal(foldedItems[4], null, 'hidden fifth host is folded out of the graphical row');
  assert.equal(foldedText.includes('零五'), false, 'hidden fifth host is folded out of the summary line');
  assert.equal(folded.dotGlyph, false, 'R153 summary has no colored status dots');
  assert.ok(folded.badge, 'compact +K overflow badge is rendered at the tail');
  assert.equal(folded.badge.text, '+1');
  assert.ok(folded.badge.rect.width > 0 && folded.badge.rect.width <= 40, `overflow badge is compact: ${folded.badge.rect.width}px`);
  assert.ok(folded.badge.rect.height > 0 && folded.badge.rect.height <= 22, `overflow badge stays on the summary line: ${folded.badge.rect.height}px`);
  assert.equal(folded.badge.backgroundColor, rgb(LIGHT.surface1), 'R160 r2 +K badge uses the quieter surface1 chip tone on the surface2 bar');
  assert.ok(folded.badge.rect.right <= folded.summary.right + 0.5 && folded.badge.rect.left >= folded.summary.left - 0.5, 'badge inside summary bounds');
  for (const chip of folded.chips) {
    assert.ok(chip.rect.left >= folded.summary.left - 0.5 && chip.rect.right <= folded.summary.right + 0.5, `chip ${chip.text} inside summary bounds: ${JSON.stringify(chip.rect)}`);
    assert.ok(chip.rect.right <= folded.badge.rect.left, `chip ${chip.text} stays left of the +K badge`);
    assert.ok(chip.rect.top >= folded.summary.top - 0.5 && chip.rect.bottom <= folded.summary.bottom + 0.5, 'chip on the single summary line');
  }
  assert.equal(folded.expanded, null, 'R160 r2 summary has no intermediate expanded state');
  const visibleWidths = visibleItems.map((item) => item.rect.width);
  assert.ok(Math.max(...visibleWidths) - Math.min(...visibleWidths) <= 0.75, `visible hosts keep equal flex:1 widths even with badge: ${JSON.stringify(visibleWidths)}`);
  assert.ok(folded.docScrollWidth <= 390 && folded.bodyScrollWidth <= 390, `no document overflow 5+ hosts: ${folded.docScrollWidth}/${folded.bodyScrollWidth}`);
  assert.ok(folded.frameScrollWidth <= folded.frameClientWidth + 1, `frame no overflow: ${folded.frameScrollWidth}/${folded.frameClientWidth}`);
  assert.ok(folded.barScrollWidth <= folded.barClientWidth + 1, `bar no overflow: ${folded.barScrollWidth}/${folded.barClientWidth}`);
  assert.ok(folded.summaryScrollWidth <= folded.summaryClientWidth + 1, `summary no overflow/clipping: ${folded.summaryScrollWidth}/${folded.summaryClientWidth}`);
  await shot(page, 'r149-r153-390-5hosts-folded.png');

  await page.locator('[data-testid="host-resource-summary"]').click();
  const details = page.locator('[data-testid="host-resource-details"]');
  const drawer = page.locator('[data-testid="host-resource-drawer"]');
  await drawer.waitFor({ state: 'visible' });
  assert.equal(await details.count(), 0, 'R160 r2 never mounts the old intermediate expanded list');
  assert.equal(await page.locator('[data-testid^="host-resource-row-"]').count(), 0);
  assert.equal(await page.getByTestId('host-resource-summary').getAttribute('aria-expanded'), null);
  const drawerText = await drawer.innerText();
  for (const fullName of ['零一', '零二', '零三', '零四', '零五']) assert.ok(drawerText.includes(fullName), `direct drawer keeps folded host ${fullName}`);
  const drawerOverflow = await page.evaluate(() => {
    const drawerNode = document.querySelector('[data-testid="host-resource-drawer"]');
    const frame = document.querySelector('[data-testid="sidebar-view-frame"]');
    return { drawer: drawerNode.scrollWidth <= drawerNode.clientWidth + 1, frame: frame.scrollWidth <= frame.clientWidth + 1, doc: document.documentElement.scrollWidth <= 390 };
  });
  assert.deepEqual(drawerOverflow, { drawer: true, frame: true, doc: true });
  await shot(page, 'r149-r160r2-390-5hosts-drawer.png');
  assert.deepEqual(errors, [], 'zero console/page errors for 5+ host folding');
  assert.equal(await page.evaluate(() => window.fixture.toasts.length), 0);
  await page.close();
});

test('R149/R153/R160-r2 Edge R148-2/3: 390px graphical bar keeps long unknown CJK/English aliases in equal flex columns without overflow; ready CPU with null used cores stays 37% with a real fill and drawer uses 已用 — / 共 16 核, never 0.0', { timeout: 150000 }, async () => {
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
  assert.equal(summaryText.includes('●'), false);
  assert.ok(!/0\.0\/\d+/.test(summaryText));
  const boundaryBar = await page.evaluate(() => {
    const q = (id) => document.querySelector(`[data-testid="${id}"]`);
    const ids = ['lz', 'le', 'ln', 'lh'];
    return {
      items: Object.fromEntries(ids.map((id) => [id, {
        name: q(`host-resource-chip-name-${id}`).textContent,
        cpu: q(`host-resource-value-cpu-${id}`).textContent,
        mem: q(`host-resource-value-mem-${id}`).textContent,
        cpuColor: getComputedStyle(q(`host-resource-value-cpu-${id}`)).color,
        memColor: getComputedStyle(q(`host-resource-value-mem-${id}`)).color,
        cpuFill: q(`host-resource-meter-cpu-fill-${id}`)?.getBoundingClientRect().height ?? null,
        memFill: q(`host-resource-meter-mem-fill-${id}`)?.getBoundingClientRect().height ?? null,
        itemWidth: q(`host-resource-chip-${id}`).getBoundingClientRect().width,
      }])),
      summaryScroll: q('host-resource-summary').scrollWidth,
      summaryClient: q('host-resource-summary').clientWidth,
    };
  });
  assert.deepEqual(Object.fromEntries(['lz', 'le', 'ln', 'lh'].map((id) => [id, boundaryBar.items[id].name])), { lz: '超', le: 'E', ln: '采', lh: '普' }, 'boundary aliases stay short and readable');
  assert.deepEqual(['lz', 'le', 'ln', 'lh'].map((id) => [boundaryBar.items[id].cpu, boundaryBar.items[id].mem]), [['44', '68'], ['25', '50'], ['37', '55'], ['50', '62']], 'honest CPU top / memory bottom values for every boundary host');
  assert.equal(boundaryBar.items.lz.memColor, rgb(LIGHT.statusWarning), 'peak 68 memory uses restrained amber numerals');
  assert.equal(boundaryBar.items.lz.cpuColor, rgb(LIGHT.foreground), 'normal CPU uses deep foreground');
  assert.equal(boundaryBar.items.le.memColor, rgb(LIGHT.foregroundMuted), 'normal memory uses softer muted tone');
  assert.equal(boundaryBar.items.ln.cpu, '37', 'ready CPU percent remains visible even when cpuUsedCores is null');
  assert.equal(boundaryBar.items.ln.cpuFill > 0, true, 'ready null-used CPU still draws its real 37% equalizer fill');
  for (const id of ['lz', 'le', 'ln', 'lh']) assert.ok(boundaryBar.items[id].memFill > 0, `${id}: memory fill drawn from real percent`);
  assert.ok(Math.max(...Object.values(boundaryBar.items).map((item) => item.itemWidth)) - Math.min(...Object.values(boundaryBar.items).map((item) => item.itemWidth)) <= 0.75, 'long unknown labels keep four equal-width flex columns');
  assert.ok(boundaryBar.summaryScroll <= boundaryBar.summaryClient + 1, 'long aliases never overflow the single graphical row');
  assert.equal(await summary.getAttribute('aria-expanded'), null, 'R160 r2 summary has no intermediate expand state');
  await summary.click();
  const details = page.locator('[data-testid="host-resource-details"]');
  assert.equal(await details.count(), 0, 'R160 r2 pressing the summary opens the drawer directly; no expanded rows are mounted');  const drawer = page.locator('[data-testid="host-resource-drawer"]');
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

test('R149/R153/R160-r2 Edge R149-01 r2: 390px cpuReady:false never leaks used cores for cpuUsedCores 7 / 0 / null — graphical CPU value is em dash with empty track, drawer 采样中… with CPU percent —, never 7.0/N核 or fake 0.0/N核', { timeout: 120000 }, async () => {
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
  const summaryLocator = page.locator('[data-testid="host-resource-summary"]');
  const summaryText = norm(await summaryLocator.innerText());
  const unreadyBar = await page.evaluate(() => {
    const q = (id) => document.querySelector(`[data-testid="${id}"]`);
    return Object.fromEntries(['u7', 'u0', 'un'].map((id) => [id, {
      name: q(`host-resource-chip-name-${id}`).textContent,
      cpu: q(`host-resource-value-cpu-${id}`).textContent,
      mem: q(`host-resource-value-mem-${id}`).textContent,
      cpuColor: getComputedStyle(q(`host-resource-value-cpu-${id}`)).color,
      memColor: getComputedStyle(q(`host-resource-value-mem-${id}`)).color,
      cpuTrack: Boolean(q(`host-resource-meter-cpu-track-${id}`)),
      cpuFill: Boolean(q(`host-resource-meter-cpu-fill-${id}`)),
      memFill: Boolean(q(`host-resource-meter-mem-fill-${id}`)),
    }]));
  });
  assert.deepEqual(Object.fromEntries(['u7', 'u0', 'un'].map((id) => [id, [unreadyBar[id].name, unreadyBar[id].cpu, unreadyBar[id].mem]])), {
    u7: ['甲', '—', '21'], u0: ['乙', '—', '31'], un: ['丙', '—', '41'],
  }, 'unready graphical row shows empty CPU value as em dash plus honest memory value');
  for (const id of ['u7', 'u0', 'un']) {
    assert.equal(unreadyBar[id].cpuColor, rgb(LIGHT.foregroundMuted), `${id}: unavailable CPU value uses muted tone`);
    assert.equal(unreadyBar[id].memColor, rgb(LIGHT.foregroundMuted), `${id}: normal memory value uses muted tone`);
    assert.equal(unreadyBar[id].cpuTrack, true, `${id}: unready CPU still renders its empty track`);
    assert.equal(unreadyBar[id].cpuFill, false, `${id}: unready CPU never renders a fill from raw used cores or percent`);
    assert.equal(unreadyBar[id].memFill, true, `${id}: memory fill remains real`);
  }
  for (const forbidden of ['7/', '0/21', '42/21', '0/31', '42', '0%', '--']) assert.equal(summaryText.includes(forbidden), false, `unready summary never leaks raw used cores/percent or old double-dash: ${forbidden}`);
  assert.equal(summaryText.includes('—'), true, 'unready CPU uses the approved em dash');
  await summaryLocator.click();
  const details = page.locator('[data-testid="host-resource-details"]');
  assert.equal(await details.count(), 0, 'R160 r2 pressing the unready summary opens the drawer directly with no intermediate rows');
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

test('R149/R153/R160-r2 Edge: CHO missing hides silently with zero errors/toasts; rejected+invalid hosts isolate and only the healthy host renders in the graphical bars summary (390)', { timeout: 120000 }, async () => {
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
  assert.equal(await partial.page.locator('[data-testid="host-resource-chip-name-h2"]').innerText(), '家');
  assert.equal(await partial.page.locator('[data-testid="host-resource-value-cpu-h2"]').innerText(), '18');
  assert.equal(await partial.page.locator('[data-testid="host-resource-value-mem-h2"]').innerText(), '51');
  assert.equal(await partial.page.locator('[data-testid^="host-resource-chip-name-"]').count(), 1, 'only the healthy host renders a graphical item');
  for (const absent of ['公', '本', '笼', '●', '在线', '错误', '失败']) assert.equal(text.includes(absent), false, `degraded summary omits ${absent}: ${text}`);
  assert.equal(await partial.page.locator('[data-testid="host-resource-bar"]').count(), 1);
  assert.equal(await partial.page.evaluate(() => window.fixture.toasts.length), 0, 'per-host failures never toast');
  assert.deepEqual(partial.errors, [], 'per-host failures caught: zero console/page errors');
  await partial.page.close();
});
