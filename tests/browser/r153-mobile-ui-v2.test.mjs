/**
 * R153 — real Microsoft Edge 390×844 visual + interaction E2E for the approved
 * preview-mobile-v2 (light + dark):
 *   collapsed surface1 fused resource summary (no green dots, compact toolbar,
 *   hidden search by default + settings switch round-trip),
 *   expanded 28px single-line rows,
 *   full-width balanced two-column detail drawer with the R151 controller view
 *   (pause/resume/cancel doorbell through set-scheduler-control) and the old-CHO
 *   degraded drawer (no scheduler strip/pause, cards still complete).
 * Screenshots are written under CA_EVIDENCE_DIR (outside the repository).
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchHeadlessBrowser } from './launch-edge.mjs';

const evidenceDir = process.env.CA_EVIDENCE_DIR?.trim() || join(tmpdir(), 'r153-rws-evidence');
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
const DARK = {
  surface0: '#111827', surface1: '#1f2937', surface2: '#374151', border: '#374151',
  foreground: '#f9fafb', foregroundMuted: '#9ca3af', accent: '#4ade80', accentForeground: '#052e16',
  statusSuccess: '#22c55e', statusWarning: '#f59e0b', statusDanger: '#f87171',
};
const HOSTS = [
  { serverId: 'h1', label: '公司-pc', status: 'online' },
  { serverId: 'h2', label: '家-PC', status: 'online' },
  { serverId: 'h3', label: '公司-笔记本', status: 'online' },
  { serverId: 'h4', label: '公司-pc-cage', status: 'online' },
];
const rgb = (hex) => {
  const n = parseInt(hex.replace('#', ''), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
};
const norm = (text) => text.replace(/\s+/g, ' ').trim();

function snapshot(serverId, over = {}) {
  return {
    serverId, hostname: `${serverId}-host`, platform: 'win32',
    cpuCores: 16, cpuUsageRatio: 0.44, cpuUsedCores: 7, cpuPercent: 44, cpuReady: true,
    // R153 r3 X-02: real CHO v0.11.0 fa9421dc emits these three optional fields (19 keys total).
    cpuAvg60s: 0.4375,
    totalMemMB: 32 * GB, availMemMB: 14 * GB, usedMemMB: 17.5 * GB, memUsageRatio: 0.55, memPercent: 55,
    containerCapped: false, capacityState: 'open', runningCount: 2, dshRunningCount: 1, sampledAt: NOW, ...over,
  };
}
/** Preview values: 公 38/59, 家 34/76, 本 31/49, 笼 9/51. */
function previewResources() {
  return {
    h1: { snapshot: snapshot('h1', { cpuCores: 8, cpuUsedCores: 3.1, cpuPercent: 38, totalMemMB: 63.7 * GB, usedMemMB: 37.4 * GB, memPercent: 59, containerCapped: true }) },
    h2: { snapshot: snapshot('h2', { cpuCores: 12, cpuUsedCores: 4.0, cpuPercent: 34, totalMemMB: 31.5 * GB, usedMemMB: 24.0 * GB, memPercent: 76 }) },
    h3: { snapshot: snapshot('h3', { cpuCores: 8, cpuUsedCores: 2.5, cpuPercent: 31, totalMemMB: 31.7 * GB, usedMemMB: 15.6 * GB, memPercent: 49 }) },
    h4: { snapshot: snapshot('h4', { cpuCores: 4, cpuUsedCores: 0.4, cpuPercent: 9, totalMemMB: 15.6 * GB, usedMemMB: 7.9 * GB, memPercent: 51, containerCapped: true }) },
  };
}
function schedulerHost(serverId, over = {}) {
  return {
    serverId, label: serverId, isLocal: false, isController: false, online: true, cpuReady: true,
    cpuPercent: 38, cpuAvg60s: 0.22, cpuCores: 8, cpuUsedCores: 3.1, memPercent: 59, memUsedGB: 37.4, memTotalGB: 63.7,
    availMemMB: 26_900, runningCount: 0, dshRunningCount: 0, stale: false, error: null,
    statusText: '可承接 · 空闲', statusTone: 'ok', ...over,
  };
}
function doorbell(over = {}) {
  return {
    waitKey: 'wk-1', controllerAgentId: 'agent-1', controllerTitle: 'R138 调度',
    label: '等待空位：R138 家-pc 零 DSH 升级', filterSummary: '仅家-PC · 需 0 个 DSH 在跑', armedAt: NOW - 1000, ...over,
  };
}
function fullView(over = {}) {
  return {
    version: 1, role: 'controller', generatedAt: '2026-12-26T12:00:00.000Z', doorbellPaused: false,
    summaryLine: '1 项任务正等主机空位 · 共 4 个会话在跑（其余受前置/同仓约束，见需求胶囊）',
    hosts: [
      schedulerHost('h1', { label: '公司-pc', isLocal: true, statusText: '可承接 · 空闲', statusTone: 'ok' }),
      schedulerHost('h2', { label: '家-PC', memPercent: 76, statusText: '达内存安全线 · 2 在跑', statusTone: 'busy' }),
      schedulerHost('h3', { label: '公司-笔记本', runningCount: 2, statusText: '可承接 · 2 在跑', statusTone: 'ok' }),
      schedulerHost('h4', { label: '公司-pc-cage', isController: true, runningCount: null, dshRunningCount: null, statusText: '主控机 · 容器限额', statusTone: 'controller' }),
    ],
    doorbells: [doorbell()],
    ...over,
  };
}
/**
 * Install upgraded CHO entries: h1 is the controller exposing both view + control.
 * Functions cannot cross the Playwright boundary, so only the initial readable view is
 * sent here; mountFull() attaches the live controller closures inside the page.
 */
function installFullScheduler() {
  const specs = previewResources();
  specs.h1.view = fullView();
  specs.h1.control = true; // marker: fixture attaches invokeControl; replaced page-side below
  return { specs };
}
const defaultPrefs = (patch = {}) => ({
  viewMode: 'host', sort: 'recent', direction: 'desc', runningFirst: true,
  showBackgroundWorkspaces: false, collapsedHosts: [], collapsedProjects: [], collapsedGroups: [],
  showBackgroundSessions: false, expandedWorkspaceSessions: [], textSize: 'auto', ...patch,
});
function sampleContent() {
  const p = { ref: { kind: 'project', key: '["h1","p-demo"]', hostId: 'h1', id: 'p-demo' }, hostId: 'h1', displayName: '杂项', rootPath: '/work/demo', kind: 'git', iconRevision: null };
  const ws = (id, title, indicator) => ({
    ref: { kind: 'workspace', key: `["h1","${id}"]`, hostId: 'h1', id }, hostId: 'h1', project: p.ref,
    pinnedAt: null, labels: [], background: false, branch: null, createdAt: new Date(NOW).toISOString(), lastPromptAt: new Date(NOW).toISOString(), parentAgent: null, parentWorkspace: null,
    indicator, indicatorLabel: null, id, projectId: p.ref.id, projectDisplayName: p.displayName, projectRootPath: p.rootPath, directory: p.rootPath, projectKind: 'git', kind: 'worktree', name: id, title,
    status: indicator, statusEnteredAt: new Date(NOW).toISOString(), archivingAt: null, diffStat: null, metadata: {},
  });
  return { hosts: HOSTS, projects: [p], workspaces: [ws('w1', '杂项', 'running')], agents: [] };
}

async function openPage({ dark = false } = {}) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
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
  await page.addStyleTag({ content: '[data-testid="sidebar-view-frame"]{width:390px !important}' });
  return { page, errors };
}
async function mount(page, resources, prefs = defaultPrefs()) {
  const content = sampleContent();
  await page.evaluate(({ data, values, specs }) => {
    window.fixture.seed({ ...data, settingsValues: values });
    window.fixture.installHostResources(specs);
    window.fixture.mount();
  }, { data: content, values: prefs, specs: resources });
  await page.locator('[data-testid="sidebar-view-frame"]').waitFor({ state: 'visible' });
  await page.locator('[data-testid="host-resource-bar"]').waitFor({ state: 'visible' });
  await page.waitForFunction(() => document.querySelector('[data-testid="host-resource-value-cpu-h1"]')?.textContent.includes('38'));
}
async function mountFull(page, prefs = defaultPrefs()) {
  const content = sampleContent();
  const { specs } = installFullScheduler();
  await page.evaluate(({ data, values, specs: resourceSpecs, initial, pausedLine, cancelledLine }) => {
    window.fixture.seed({ ...data, settingsValues: values });
    window.fixture.installHostResources(resourceSpecs);
    const fresh = () => JSON.parse(JSON.stringify(initial));
    const state = { view: fresh() };
    const live = window.fixture.hostResourceSpecs.h1;
    live.view = () => state.view;
    // Faithful R151 controller handler: mutate on the server and always answer with the updated view.
    live.control = (input) => {
      if (input.action === 'set_paused') {
        state.view = { ...fresh(), doorbellPaused: input.paused, summaryLine: input.paused ? pausedLine : fresh().summaryLine };
      } else if (input.action === 'cancel_doorbell') {
        state.view = {
          ...fresh(),
          doorbellPaused: state.view.doorbellPaused,
          summaryLine: cancelledLine,
          doorbells: state.view.doorbells.filter((item) => !(item.controllerAgentId === input.controllerAgentId && item.waitKey === input.waitKey)),
        };
      }
      return state.view;
    };
    window.fixture.mount();
  }, {
    data: content,
    values: prefs,
    specs,
    initial: fullView(),
    pausedLine: '自动唤醒已暂停 · 共 4 个会话在跑 · 1 项等待空位',
    cancelledLine: '自动唤醒已暂停 · 共 4 个会话在跑',
  });
  await page.locator('[data-testid="sidebar-view-frame"]').waitFor({ state: 'visible' });
  await page.locator('[data-testid="host-resource-bar"]').waitFor({ state: 'visible' });
  await page.waitForFunction(() => document.querySelector('[data-testid="host-resource-value-cpu-h1"]')?.textContent.includes('38'));
}
const shot = (page, name) => page.screenshot({ path: join(evidenceDir, name) });

async function inspectCollapsed(page) {
  return page.evaluate(() => {
    const q = (id) => document.querySelector(`[data-testid="${id}"]`);
    const rect = (node) => { const r = node.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height, centerY: r.top + r.height / 2 }; };
    const bar = q('host-resource-bar');
    const summary = q('host-resource-summary');
    const row = q('host-resource-summary-row');
    const frame = q('sidebar-view-frame');
    const toolbar = q('host-tree-toolbar');
    const collapse = q('host-tree-collapse-all');
    const chips = ['按主机', '按状态', '最近 ↓', '名称', '运行优先'].map((label) => {
      const node = [...document.querySelectorAll('[role="button"]')].find((n) => n.getAttribute('aria-label') === label);
      if (!node) return { label, missing: true };
      const cs = getComputedStyle(node);
      const text = node.querySelector('span');
      return { label, rect: rect(node), height: cs.height, paddingLeft: cs.paddingLeft, paddingRight: cs.paddingRight, borderRadius: cs.borderTopLeftRadius, borderWidth: cs.borderTopWidth, fontSize: text ? getComputedStyle(text).fontSize : null, fontWeight: text ? getComputedStyle(text).fontWeight : null, backgroundColor: cs.backgroundColor, hitSlop: node.getAttribute('data-hitslop') };
    });
    const resources = {};
    for (const sid of ['h1', 'h2', 'h3', 'h4']) {
      const item = q(`host-resource-chip-${sid}`);
      const name = q(`host-resource-chip-name-${sid}`);
      const cpu = q(`host-resource-value-cpu-${sid}`);
      const mem = q(`host-resource-value-mem-${sid}`);
      const ns = getComputedStyle(name); const cs = getComputedStyle(cpu); const ms = getComputedStyle(mem);
      const readMeter = (kind) => {
        const track = q(`host-resource-meter-${kind}-track-${sid}`);
        const fill = q(`host-resource-meter-${kind}-fill-${sid}`);
        const ts = getComputedStyle(track);
        const fs = fill ? getComputedStyle(fill) : null;
        return {
          track: { rect: rect(track), bg: ts.backgroundColor, radius: ts.borderTopLeftRadius },
          fill: fill ? { rect: rect(fill), bg: fs.backgroundColor, radius: fs.borderTopLeftRadius } : null,
        };
      };
      resources[sid] = {
        rect: rect(item), flexGrow: getComputedStyle(item).flexGrow, flexShrink: getComputedStyle(item).flexShrink, flexBasis: getComputedStyle(item).flexBasis,
        text: item.innerText,
        name: { text: name.textContent, color: ns.color, fontSize: ns.fontSize, fontWeight: ns.fontWeight, rect: rect(name) },
        cpu: { text: cpu.textContent, color: cs.color, fontSize: cs.fontSize, fontWeight: cs.fontWeight, lineHeight: cs.lineHeight, fontVariantNumeric: cs.fontVariantNumeric, rect: rect(cpu) },
        mem: { text: mem.textContent, color: ms.color, fontSize: ms.fontSize, fontWeight: ms.fontWeight, lineHeight: ms.lineHeight, fontVariantNumeric: ms.fontVariantNumeric, rect: rect(mem) },
        bars: q(`host-resource-bars-${sid}`) ? rect(q(`host-resource-bars-${sid}`)) : null,
        cpuMeter: readMeter('cpu'),
        memMeter: readMeter('mem'),
      };
    }
    const bs = getComputedStyle(bar);
    const rs = getComputedStyle(row);
    return {
      frame: rect(frame), bar: rect(bar), summary: rect(summary), row: rect(row),
      barStyle: { backgroundColor: bs.backgroundColor, borderTopWidth: bs.borderTopWidth, borderLeftWidth: bs.borderLeftWidth, borderRightWidth: bs.borderRightWidth, borderBottomWidth: bs.borderBottomWidth, borderBottomColor: bs.borderBottomColor, borderRadius: bs.borderTopLeftRadius, boxShadow: bs.boxShadow },
      summaryStyle: { minHeight: getComputedStyle(summary).minHeight, paddingLeft: getComputedStyle(summary).paddingLeft, paddingRight: getComputedStyle(summary).paddingRight, cursor: getComputedStyle(summary).cursor },
      summaryExpanded: summary.getAttribute('aria-expanded'),
      summaryAccessibilityState: summary.getAttribute('data-accessibility-state'),
      summaryLabel: summary.getAttribute('aria-label'),
      summaryText: summary.innerText, barText: bar.innerText,
      rowGap: rs.gap, rowGapColumn: rs.columnGap, rowAlign: rs.alignItems, rowDirection: rs.flexDirection,
      resources,
      detailsCount: document.querySelectorAll('[data-testid="host-resource-details"]').length,
      oldRowCount: document.querySelectorAll('[data-testid^="host-resource-row-"]').length,
      ringCount: document.querySelectorAll('[data-testid^="host-resource-ring-"]').length,
      searchCount: document.querySelectorAll('input[aria-label="搜索主机与工作区"]').length,
      toolbar: rect(toolbar), collapse: { rect: rect(collapse), hitSlop: collapse.getAttribute('data-hitslop'), label: collapse.getAttribute('aria-label'), borderRadius: getComputedStyle(collapse).borderTopLeftRadius },
      chips,
      docScrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth,
      frameScrollWidth: frame.scrollWidth, frameClientWidth: frame.clientWidth,
      barScrollWidth: bar.scrollWidth, barClientWidth: bar.clientWidth,
      summaryScrollWidth: summary.scrollWidth, summaryClientWidth: summary.clientWidth,
    };
  });
}
async function inspectDrawer(page) {
  return page.evaluate(() => {
    const q = (id) => document.querySelector(`[data-testid="${id}"]`);
    const rect = (node) => { const r = node.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height, centerY: r.top + r.height / 2 }; };
    const drawer = q('host-resource-drawer');
    const ds = getComputedStyle(drawer);
    const title = q('host-resource-drawer-title');
    const pause = q('host-resource-pause-toggle');
    const close = q('host-resource-close');
    const banner = q('host-resource-scheduler-banner');
    const summary = q('host-resource-scheduler-summary');
    const doorbells = q('host-resource-doorbells');
    const bell = q('host-resource-doorbell-wk-1');
    const cancel = q('host-resource-doorbell-cancel-wk-1');
    const footer = q('host-resource-interval-group')?.parentElement ?? null;
    const group = q('host-resource-interval-group');
    const refresh = q('host-resource-refresh');
    const cards = ['h1', 'h2', 'h3', 'h4'].map((sid) => {
      const card = q(`host-resource-detail-${sid}`);
      const cs = getComputedStyle(card);
      const dot = q(`host-resource-dot-${sid}`);
      const name = q(`host-resource-detail-name-${sid}`);
      const badge = q(`host-resource-status-badge-${sid}`);
      const badgeText = badge?.querySelector('span') ?? null;
      const cols = q(`host-resource-cols-${sid}`);
      const cpuCol = q(`host-resource-cpu-col-${sid}`);
      const memCol = q(`host-resource-mem-col-${sid}`);
      const cpuPct = q(`host-resource-cpu-percent-${sid}`);
      const memPct = q(`host-resource-mem-percent-${sid}`);
      const cpuSub = q(`host-resource-cpu-sub-${sid}`);
      const memSub = q(`host-resource-mem-sub-${sid}`);
      const cpuBar = q(`host-resource-cpu-bar-${sid}`);
      const cpuFill = q(`host-resource-cpu-fill-${sid}`);
      const memBar = q(`host-resource-mem-bar-${sid}`);
      const memFill = q(`host-resource-mem-fill-${sid}`);
      return {
        id: sid, rect: rect(card), text: card.innerText, scrollWidth: card.scrollWidth, clientWidth: card.clientWidth,
        style: { backgroundColor: cs.backgroundColor, borderTopWidth: cs.borderTopWidth, borderTopColor: cs.borderTopColor, borderRadius: cs.borderTopLeftRadius, paddingLeft: cs.paddingLeft, paddingRight: cs.paddingRight, gap: cs.rowGap, flexDirection: cs.flexDirection },
        dot: { rect: rect(dot), color: getComputedStyle(dot).backgroundColor, borderRadius: getComputedStyle(dot).borderTopLeftRadius },
        name: { text: name.textContent, rect: rect(name), color: getComputedStyle(name).color, fontSize: getComputedStyle(name).fontSize, fontWeight: getComputedStyle(name).fontWeight, overflow: getComputedStyle(name).overflow, textOverflow: getComputedStyle(name).textOverflow, scrollWidth: name.scrollWidth, clientWidth: name.clientWidth },
        badge: badge ? { text: badge.innerText, rect: rect(badge), color: getComputedStyle(badgeText).color, backgroundColor: getComputedStyle(badge).backgroundColor, fontSize: getComputedStyle(badgeText).fontSize, fontWeight: getComputedStyle(badgeText).fontWeight, borderRadius: getComputedStyle(badge).borderTopLeftRadius } : null,
        cols: { rect: rect(cols), flexDirection: getComputedStyle(cols).flexDirection, columnGap: getComputedStyle(cols).columnGap },
        cpuCol: { rect: rect(cpuCol), flexGrow: getComputedStyle(cpuCol).flexGrow, flexShrink: getComputedStyle(cpuCol).flexShrink, minWidth: getComputedStyle(cpuCol).minWidth },
        memCol: { rect: rect(memCol), flexGrow: getComputedStyle(memCol).flexGrow, flexShrink: getComputedStyle(memCol).flexShrink, minWidth: getComputedStyle(memCol).minWidth },
        cpuPct: { text: cpuPct.textContent, rect: rect(cpuPct), color: getComputedStyle(cpuPct).color, fontSize: getComputedStyle(cpuPct).fontSize, fontWeight: getComputedStyle(cpuPct).fontWeight, fontVariantNumeric: getComputedStyle(cpuPct).fontVariantNumeric },
        memPct: { text: memPct.textContent, rect: rect(memPct), color: getComputedStyle(memPct).color, fontSize: getComputedStyle(memPct).fontSize, fontWeight: getComputedStyle(memPct).fontWeight },
        cpuSub: { text: cpuSub.textContent, rect: rect(cpuSub), color: getComputedStyle(cpuSub).color, fontSize: getComputedStyle(cpuSub).fontSize },
        memSub: { text: memSub.textContent, rect: rect(memSub), color: getComputedStyle(memSub).color, fontSize: getComputedStyle(memSub).fontSize },
        cpuBar: { rect: rect(cpuBar), bg: getComputedStyle(cpuBar).backgroundColor, borderRadius: getComputedStyle(cpuBar).borderTopLeftRadius, overflow: getComputedStyle(cpuBar).overflow },
        cpuFill: { rect: rect(cpuFill), bg: getComputedStyle(cpuFill).backgroundColor },
        memBar: { rect: rect(memBar), bg: getComputedStyle(memBar).backgroundColor, borderRadius: getComputedStyle(memBar).borderTopLeftRadius, overflow: getComputedStyle(memBar).overflow },
        memFill: { rect: rect(memFill), bg: getComputedStyle(memFill).backgroundColor },
      };
    });
    const intervalButtons = [5, 10, 15, 30].map((sec) => {
      const node = q(`host-resource-interval-${sec}`);
      const text = node.querySelector('span');
      return { sec, rect: rect(node), bg: getComputedStyle(node).backgroundColor, radius: getComputedStyle(node).borderTopLeftRadius, selected: node.getAttribute('aria-selected'), accessibilityState: node.getAttribute('data-accessibility-state'), fontSize: getComputedStyle(text).fontSize, fontWeight: getComputedStyle(text).fontWeight, color: getComputedStyle(text).color };
    });
    const visibleSpans = [...drawer.querySelectorAll('span')].filter((s) => s.getClientRects().length > 0 && s.textContent.trim() !== '');
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      rect: rect(drawer),
      style: { backgroundColor: ds.backgroundColor, borderTopLeftRadius: ds.borderTopLeftRadius, borderTopRightRadius: ds.borderTopRightRadius, borderTopWidth: ds.borderTopWidth, borderTopColor: ds.borderTopColor, paddingLeft: ds.paddingLeft, paddingRight: ds.paddingRight, paddingTop: ds.paddingTop, paddingBottom: ds.paddingBottom, gap: ds.rowGap },
      scrollWidth: drawer.scrollWidth, clientWidth: drawer.clientWidth, docScrollWidth: document.documentElement.scrollWidth,
      grabber: rect(q('host-resource-grabber')),
      title: { text: title.innerText, rect: rect(title), fontSize: getComputedStyle(title).fontSize, fontWeight: getComputedStyle(title).fontWeight, color: getComputedStyle(title).color },
      pause: pause ? { rect: rect(pause), text: pause.innerText, aria: pause.getAttribute('aria-label'), bg: getComputedStyle(pause).backgroundColor, borderColor: getComputedStyle(pause).borderTopColor, borderWidth: getComputedStyle(pause).borderTopWidth, radius: getComputedStyle(pause).borderTopLeftRadius, fontSize: getComputedStyle(pause.querySelector('span')).fontSize, fontWeight: getComputedStyle(pause.querySelector('span')).fontWeight, color: getComputedStyle(pause.querySelector('span')).color, disabled: pause.getAttribute('aria-disabled') } : null,
      close: { rect: rect(close), text: close.innerText, aria: close.getAttribute('aria-label'), bg: getComputedStyle(close).backgroundColor, radius: getComputedStyle(close).borderTopLeftRadius, fontSize: getComputedStyle(close.querySelector('span')).fontSize, fontWeight: getComputedStyle(close.querySelector('span')).fontWeight, color: getComputedStyle(close.querySelector('span')).color },
      banner: banner ? { rect: rect(banner), bg: getComputedStyle(banner).backgroundColor, radius: getComputedStyle(banner).borderTopLeftRadius, paddingLeft: getComputedStyle(banner).paddingLeft, paddingTop: getComputedStyle(banner).paddingTop, text: banner.innerText, summaryText: summary.innerText, summaryWeight: getComputedStyle(summary).fontWeight, summaryColor: getComputedStyle(summary).color, summarySize: getComputedStyle(summary).fontSize } : null,
      doorbells: doorbells ? { rect: rect(doorbells), bell: rect(bell), bellText: bell.innerText, bellBg: getComputedStyle(bell).backgroundColor, bellRadius: getComputedStyle(bell).borderTopLeftRadius, cancel: { rect: rect(cancel), text: cancel.innerText, bg: getComputedStyle(cancel).backgroundColor, radius: getComputedStyle(cancel).borderTopLeftRadius, fontSize: getComputedStyle(cancel.querySelector('span')).fontSize } } : null,
      cards,
      footer: footer ? { rect: rect(footer), flexDirection: getComputedStyle(footer).flexDirection, alignItems: getComputedStyle(footer).alignItems, justifyContent: getComputedStyle(footer).justifyContent } : null,
      group: group ? { rect: rect(group), bg: getComputedStyle(group).backgroundColor, radius: getComputedStyle(group).borderTopLeftRadius, padding: getComputedStyle(group).paddingTop } : null,
      intervalButtons,
      refresh: { rect: rect(refresh), text: refresh.innerText, bg: getComputedStyle(refresh).backgroundColor, borderColor: getComputedStyle(refresh).borderTopColor, radius: getComputedStyle(refresh).borderTopLeftRadius, fontSize: getComputedStyle(refresh.querySelector('span')).fontSize, fontWeight: getComputedStyle(refresh.querySelector('span')).fontWeight },
      clipped: visibleSpans.map((s) => ({ text: s.textContent, rect: rect(s), sw: s.scrollWidth, cw: s.clientWidth })).filter((s) => s.rect.right > window.innerWidth + 1 || s.rect.left < -1 || s.sw > s.cw + 1),
      errorText: q('host-resource-control-error')?.innerText ?? null,
      drawerText: drawer.innerText,
    };
  });
}

for (const themeName of ['light', 'dark']) {
  test(`R153/R160/R160-r2 Edge ${themeName} 390×844 — surface2 36px graphical bars (four equal columns, no dots), compact 26px toolbar, hidden search + settings toggle, direct-open drawer with full R151 scheduler pause/cancel, old-CHO degraded drawer; screenshots saved`, { timeout: 180000 }, async () => {
    const dark = themeName === 'dark';
    const T = dark ? DARK : LIGHT;

    // ---------------- Full state page: default graphical bars -> direct drawer -> controls ----------------
    const { page, errors } = await openPage({ dark });
    await mountFull(page);
    const collapsed = await inspectCollapsed(page);
    assert.ok(Math.abs(collapsed.frame.width - 390) <= 1);
    assert.ok(Math.abs(collapsed.bar.width - 390) <= 1, `bar spans full width: ${collapsed.bar.width}`);
    assert.equal(collapsed.barStyle.backgroundColor, rgb(T.surface2), 'R160 bar fused into the official quota surface2 gray block');
    assert.notEqual(collapsed.barStyle.backgroundColor, rgb(T.surface0));
    assert.equal(collapsed.barStyle.borderTopWidth, '0px');
    assert.equal(collapsed.barStyle.borderLeftWidth, '0px');
    assert.equal(collapsed.barStyle.borderRightWidth, '0px');
    assert.equal(collapsed.barStyle.borderBottomWidth, '1px');
    assert.equal(collapsed.barStyle.borderBottomColor, rgb(T.border));
    assert.equal(collapsed.barStyle.borderRadius, '0px');
    assert.equal(collapsed.barStyle.boxShadow, 'none');
    assert.ok(Math.abs(collapsed.bar.top - collapsed.frame.top) <= 0.5, 'bar sits at the very top of the sidebar, directly under the official quota row region');
    assert.equal(collapsed.summaryExpanded, null, 'R160 r2 removed aria-expanded intermediate state');
    assert.equal(collapsed.summaryAccessibilityState, null, 'R160 r2 removed accessibilityState.expanded');
    assert.equal(collapsed.summaryLabel, '主机资源用量，点击查看详情');
    assert.equal(collapsed.summaryStyle.minHeight, '36px', 'R160 compact official-quota-like summary height ~36px');
    assert.equal(collapsed.summaryStyle.paddingLeft, '16px');
    assert.equal(collapsed.summaryStyle.paddingRight, '16px');
    assert.ok(collapsed.summary.height >= 35 && collapsed.summary.height <= 37.5, `R160 summary visual height compact (~36px): ${collapsed.summary.height}`);
    assert.equal(collapsed.summaryStyle.cursor, 'pointer');
    assert.equal(collapsed.rowGap, '6px', 'R160 r2 four equal host columns use one consistent 6px gap');
    assert.equal(collapsed.rowDirection, 'row');
    assert.equal(collapsed.rowAlign, 'center');
    assert.equal(collapsed.barText.includes('●'), false, 'no glaring status dot anywhere in the bar');
    assert.ok(collapsed.bar.height >= 36 && collapsed.bar.height <= 39, `R160 collapsed bar stays ~36px plus hairline, not bulky: ${collapsed.bar.height}`);
    assert.equal(collapsed.detailsCount, 0, 'R160 r2 never renders an intermediate expanded list');
    assert.equal(collapsed.oldRowCount, 0, 'no legacy host-resource-row-* nodes');
    assert.equal(collapsed.ringCount, 0, 'default bars style renders no ring nodes');
    const expectedMeters = {
      h1: { name: '公', cpu: '38', mem: '59', aliasColor: rgb(T.foregroundMuted), cpuColor: rgb(T.foreground), memColor: rgb(T.foregroundMuted) },
      h2: { name: '家', cpu: '34', mem: '76', aliasColor: rgb(T.statusWarning), cpuColor: rgb(T.foreground), memColor: rgb(T.statusWarning) },
      h3: { name: '本', cpu: '31', mem: '49', aliasColor: rgb(T.foregroundMuted), cpuColor: rgb(T.foreground), memColor: rgb(T.foregroundMuted) },
      h4: { name: '笼', cpu: '9', mem: '51', aliasColor: rgb(T.foregroundMuted), cpuColor: rgb(T.foreground), memColor: rgb(T.foregroundMuted) },
    };
    for (const sid of ['h1', 'h2', 'h3', 'h4']) {
      const meter = collapsed.resources[sid];
      const want = expectedMeters[sid];
      assert.ok(meter.rect, `${sid} graphical host item painted`);
      assert.ok(meter.rect.left >= collapsed.summary.left && meter.rect.right <= collapsed.summary.right + 0.5, `${sid} item inside summary`);
      assert.ok(meter.rect.top >= collapsed.summary.top && meter.rect.bottom <= collapsed.summary.bottom + 0.5, `${sid} item on the single summary line`);
      assert.equal(meter.flexGrow, '1', `${sid} flex:1 equal host column`);
      assert.equal(meter.text.includes('●'), false);
      assert.equal(meter.name.text, want.name, `${sid} short alias`);
      assert.equal(meter.name.color, want.aliasColor, `${sid} alias follows high-load peak: warning only when CPU/memory ≥65`);
      assert.equal(meter.name.fontSize, '14px');
      assert.equal(meter.name.fontWeight, '400');
      assert.equal(meter.cpu.text, want.cpu, `${sid} CPU top stacked value`);
      assert.equal(meter.mem.text, want.mem, `${sid} memory bottom stacked value`);
      for (const value of [meter.cpu, meter.mem]) {
        assert.equal(value.fontSize, '11px', 'R160 r2 right stacked tabular values 11px');
        assert.equal(value.fontWeight, '500');
        assert.ok(value.fontVariantNumeric.includes('tabular-nums'));
        assert.ok(Math.abs(value.rect.left - meter.cpu.rect.left) <= 0.5 && Math.abs(value.rect.width - meter.cpu.rect.width) <= 0.5, `${sid} CPU/MEM share one left-aligned value column`);
      }
      assert.equal(meter.cpu.color, want.cpuColor, `${sid} CPU value color`);
      assert.equal(meter.mem.color, want.memColor, `${sid} memory value color uses muted normal or threshold warning`);
      assert.ok(meter.cpu.rect.top < meter.mem.rect.top && meter.cpu.rect.bottom <= meter.mem.rect.top + 0.5, `${sid} CPU numeric row above memory numeric row`);
      assert.ok(meter.bars, `${sid} dual equalizer bars drawn`);
      assert.ok(meter.name.rect.right <= meter.cpuMeter.track.rect.left + 0.5, `${sid} alias left of tracks`);
      assert.ok(meter.cpuMeter.track.rect.right <= meter.memMeter.track.rect.left + 0.5, `${sid} CPU column left of memory column`);
      assert.ok(meter.memMeter.track.rect.right <= meter.cpu.rect.left + 0.5, `${sid} values right of tracks`);
      for (const [kind, expectedColor, pct] of [['cpuMeter', want.cpuColor, Number(want.cpu)], ['memMeter', want.memColor, Number(want.mem)]]) {
        const part = meter[kind];
        const track = part.track; const fill = part.fill;
        assert.ok(Math.abs(track.rect.width - 5) <= 0.6 && Math.abs(track.rect.height - 18) <= 0.6, `${sid} ${kind} track ~5×18px: ${track.rect.width}×${track.rect.height}`);
        assert.ok(Math.abs(parseFloat(track.radius) - 2.5) <= 0.1, `${sid} ${kind} track radius 2.5px`);
        if (!dark) assert.equal(track.bg, rgb('#dedee3'), `${sid} ${kind} approved light track #dedee3`);
        else assert.match(track.bg, /^rgba\(/, `${sid} ${kind} dark track adapts to semi-transparent border token: ${track.bg}`);
        if (dark) assert.notEqual(track.bg, rgb('#dedee3'), 'light track is not reused in dark theme');
        assert.ok(fill, `${sid} ${kind} fill exists for a ready percentage`);
        const expectedFillHeight = track.rect.height * pct / 100;
        assert.ok(Math.abs(fill.rect.height - expectedFillHeight) <= 0.75, `${sid} ${kind} fill height = true ${pct}% of track (${fill.rect.height} vs ${expectedFillHeight})`);
        assert.ok(Math.abs(fill.rect.width - track.rect.width) <= 0.6, `${sid} ${kind} fill spans the column`);
        assert.ok(Math.abs(fill.rect.bottom - track.rect.bottom) <= 0.6, `${sid} ${kind} fill grows upward from the bottom`);
        assert.ok(Math.abs(parseFloat(fill.radius) - 2.5) <= 0.1, `${sid} ${kind} fill keeps rounded 2.5px corners`);
        const expectedFillBg = kind === 'cpuMeter' ? rgb(T.foreground) : want.memColor;
        assert.equal(fill.bg, expectedFillBg, `${sid} ${kind} bar fill uses restrained metric color`);
      }
    }
    const equalWidths = ['h1', 'h2', 'h3', 'h4'].map((sid) => collapsed.resources[sid].rect.width);
    assert.ok(Math.max(...equalWidths) - Math.min(...equalWidths) <= 0.75, `four hosts share equal flex:1 widths (${JSON.stringify(equalWidths)})`);
    const hostGaps = [1, 2, 3].map((index) => collapsed.resources[`h${index + 1}`].rect.left - collapsed.resources[`h${index}`].rect.right);
    assert.ok(hostGaps.every((gap) => gap > 0 && gap <= 6.75) && Math.max(...hostGaps) - Math.min(...hostGaps) <= 0.75, `four equal columns separated by identical 6px gaps (${JSON.stringify(hostGaps)})`);
    assert.ok(Math.abs(collapsed.resources.h1.rect.left - (collapsed.summary.left + 16)) <= 0.75 && Math.abs(collapsed.summary.right - 16 - collapsed.resources.h4.rect.right) <= 0.75, 'four host columns fill the whole 16px-inset row');
    assert.equal(collapsed.searchCount, 0, 'search input is completely absent by default');
    // Toolbar: compact 26px chips + collapse-all on one line, no visual 44px stretching.
    assert.equal(collapsed.toolbar.height, 26, `toolbar is exactly one compact 26px row: ${collapsed.toolbar.height}`);
    for (const chip of collapsed.chips) {
      assert.ok(!chip.missing, `${chip.label} chip exists`);
      assert.ok(Math.abs(chip.rect.height - 26) <= 0.6, `${chip.label} visual height ~26: ${chip.rect.height}`);
      assert.equal(chip.paddingLeft, '8px');
      assert.equal(chip.paddingRight, '8px');
      assert.equal(chip.borderRadius, '6px');
      assert.equal(chip.borderWidth, '1px');
      assert.equal(chip.fontSize, '12px');
      assert.ok(Math.abs(chip.rect.centerY - collapsed.collapse.rect.centerY) <= 1.2, `${chip.label} vertically centered with collapse-all (${JSON.stringify({ chip: chip.rect, collapse: collapsed.collapse.rect })})`);
      assert.equal(chip.hitSlop, JSON.stringify({ top: 9, bottom: 9, left: 4, right: 4 }), `${chip.label} invisible hitSlop contract`);
      assert.ok(chip.rect.height + 18 >= 44 - 0.1, `${chip.label} effective hit height with hitSlop reaches 44`);
      assert.ok(chip.rect.left >= 0 && chip.rect.right <= 390.5, `${chip.label} inside viewport`);
    }
    assert.ok(Math.abs(collapsed.collapse.rect.height - 26) <= 0.6 && Math.abs(collapsed.collapse.rect.width - 26) <= 0.6, `collapse-all compact 26×26: ${JSON.stringify(collapsed.collapse.rect)}`);
    assert.equal(collapsed.collapse.hitSlop, JSON.stringify({ top: 9, bottom: 9, left: 9, right: 9 }));
    assert.equal(collapsed.collapse.label, '全部折叠');
    assert.ok(collapsed.collapse.rect.right <= 390.5, 'collapse-all fixed at right inside frame');
    assert.ok(collapsed.docScrollWidth <= 390 && collapsed.frameScrollWidth <= collapsed.frameClientWidth + 1 && collapsed.barScrollWidth <= collapsed.barClientWidth + 1 && collapsed.summaryScrollWidth <= collapsed.summaryClientWidth + 1, 'zero horizontal overflow/clipping collapsed');
    assert.deepEqual(errors, [], 'zero console/page errors collapsed');
    assert.equal(await page.evaluate(() => window.fixture.toasts.length), 0);
    await shot(page, `r153-390-${themeName}-collapsed.png`);

    // R160 r2: one real press anywhere on the top summary opens the detail drawer directly. No intermediate list exists.
    await page.locator('[data-testid="host-resource-summary"]').click();
    const drawerLoc = page.locator('[data-testid="host-resource-drawer"]');
    await drawerLoc.waitFor({ state: 'visible' });
    await page.waitForFunction(() => document.querySelector('[data-testid="host-resource-scheduler-summary"]')?.innerText.includes('1 项任务'));
    const afterDirectPress = await page.evaluate(() => ({
      details: document.querySelectorAll('[data-testid="host-resource-details"]').length,
      oldRows: document.querySelectorAll('[data-testid^="host-resource-row-"]').length,
      ariaExpanded: document.querySelector('[data-testid="host-resource-summary"]').getAttribute('aria-expanded'),
      state: document.querySelector('[data-testid="host-resource-summary"]').getAttribute('data-accessibility-state'),
      barBg: getComputedStyle(document.querySelector('[data-testid="host-resource-bar"]')).backgroundColor,
    }));
    assert.deepEqual(afterDirectPress, { details: 0, oldRows: 0, ariaExpanded: null, state: null, barBg: rgb(T.surface2) }, 'direct drawer open keeps the same surface2 bar and never mounts intermediate rows');    const d = await inspectDrawer(page);
    assert.ok(Math.abs(d.rect.width - 390) <= 1, `drawer spans full phone width: ${d.rect.width}`);
    assert.ok(Math.abs(d.rect.bottom - 844) <= 0.5, `drawer anchored to bottom: ${d.rect.bottom}`);
    assert.ok(d.rect.top >= 120 && d.rect.top < 360, `drawer content fits comfortably without pushing offscreen: top=${d.rect.top}`);
    assert.equal(d.style.backgroundColor, rgb(T.surface1));
    assert.equal(d.style.borderTopLeftRadius, '20px');
    assert.equal(d.style.borderTopRightRadius, '20px');
    assert.equal(d.style.borderTopWidth, '1px');
    assert.equal(d.style.borderTopColor, rgb(T.border));
    assert.equal(d.style.paddingLeft, '14px');
    assert.equal(d.style.paddingRight, '14px');
    assert.equal(d.title.text, '主机资源与调度');
    assert.equal(d.title.fontWeight, '700');
    assert.equal(d.grabber.width, 36);
    assert.equal(d.grabber.height, 4);
    assert.ok(d.pause, 'pause pill present with authoritative controller view');
    assert.ok(d.pause.text.includes('暂停唤醒'));
    assert.equal(d.pause.aria, '暂停唤醒');
    assert.ok(Math.abs(d.pause.rect.height - 28) <= 0.6, `pause pill compact 28px: ${d.pause.rect.height}`);
    assert.equal(d.pause.radius, '999px');
    assert.equal(d.pause.bg, rgb(T.surface0));
    assert.equal(d.pause.borderWidth, '1px');
    assert.equal(d.pause.borderColor, rgb(T.border));
    assert.ok(Math.abs(d.close.rect.width - 28) <= 0.6 && Math.abs(d.close.rect.height - 28) <= 0.6, 'close button compact circle 28×28');
    assert.equal(d.close.text, '✕');
    assert.equal(d.close.radius, '999px');
    assert.equal(d.close.bg, rgb(T.surface2));
    assert.ok(d.pause.rect.right <= d.close.rect.left && Math.abs(d.pause.rect.centerY - d.title.rect.centerY) <= 1.5 && Math.abs(d.close.rect.centerY - d.title.rect.centerY) <= 1.5, 'title, pause and close share one balanced header row');
    assert.ok(d.banner, 'single-source scheduler banner present');
    assert.equal(d.banner.summaryText, fullView().summaryLine, 'server summaryLine rendered verbatim');
    assert.equal(d.banner.bg, rgb(T.surface2));
    assert.equal(d.banner.radius, '10px');
    assert.equal(d.banner.paddingLeft, '12px');
    assert.ok(d.banner.rect.left >= d.rect.left + 13.5 && d.banner.rect.right <= d.rect.right - 13.5, 'banner inset symmetrically');
    assert.ok(d.doorbells, 'doorbell strip visible because doorbells.length>0');
    assert.ok(norm(d.doorbells.bellText).includes('等待空位：R138 家-pc 零 DSH 升级'));
    assert.ok(norm(d.doorbells.bellText).includes('仅家-PC · 需 0 个 DSH 在跑'));
    assert.equal(norm(d.doorbells.cancel.text), '取消');
    assert.ok(Math.abs(d.doorbells.cancel.rect.height - 24) <= 0.6, `cancel button compact 24px: ${d.doorbells.cancel.rect.height}`);
    assert.equal(d.doorbells.bellBg, rgb(T.surface0));
    assert.equal(d.doorbells.bellRadius, '10px');
    // Four balanced full-width cards.
    assert.equal(d.cards.length, 4);
    const cardLeft = d.rect.left + 14; const cardRight = d.rect.right - 14;
    for (const card of d.cards) {
      assert.ok(Math.abs(card.rect.left - cardLeft) <= 1 && Math.abs(card.rect.right - cardRight) <= 1, `${card.id} card spans the full drawer content width: ${JSON.stringify(card.rect)}`);
      assert.ok(Math.abs(card.rect.width - 362) <= 1.5, `${card.id} full-width card ~362px, no empty right column: ${card.rect.width}`);
      assert.equal(card.style.backgroundColor, rgb(T.surface0), `${card.id} white card (dark surface0 in dark theme)`);
      assert.equal(card.style.borderTopWidth, '1px');
      assert.equal(card.style.borderTopColor, rgb(T.border));
      assert.equal(card.style.borderRadius, '12px');
      assert.equal(card.style.paddingLeft, '12px');
      assert.equal(card.style.paddingRight, '12px');
      assert.ok(card.scrollWidth <= card.clientWidth + 1, `${card.id} no card overflow`);
      assert.equal(card.dot.rect.width, 7);
      assert.equal(card.dot.rect.height, 7);
      assert.equal(card.name.fontSize, '13px');
      assert.equal(card.name.fontWeight, '600');
      assert.equal(card.name.color, rgb(T.foreground));
      assert.equal(card.name.overflow, 'hidden');
      assert.equal(card.name.textOverflow, 'ellipsis');
      assert.ok(card.name.rect.right <= (card.badge?.rect.left ?? card.rect.right) + 0.5, `${card.id} name never overlaps status badge`);
      assert.equal(card.cols.flexDirection, 'row');
      assert.equal(card.cols.columnGap, '12px');
      assert.ok(Math.abs(card.cpuCol.rect.width - card.memCol.rect.width) <= 1, `${card.id} CPU/memory columns are equal 50/50: ${card.cpuCol.rect.width} vs ${card.memCol.rect.width}`);
      assert.ok(card.cpuCol.rect.left >= card.rect.left + 12 && card.memCol.rect.right <= card.rect.right - 12 + 0.5, `${card.id} columns balanced inside card padding`);
      assert.ok(card.cpuCol.rect.right <= card.memCol.rect.left, `${card.id} columns never overlap`);
      assert.equal(card.cpuCol.flexGrow, '1');
      assert.equal(card.memCol.flexGrow, '1');
      assert.equal(card.cpuCol.minWidth, '0px');
      assert.equal(card.memCol.minWidth, '0px');
      for (const bar of [card.cpuBar, card.memBar]) {
        assert.ok(Math.abs(bar.rect.height - 4) <= 0.3, `${card.id} thin 4px progress track: ${bar.rect.height}`);
        assert.equal(bar.bg, rgb(T.surface2));
        assert.equal(bar.borderRadius, '999px');
        assert.equal(bar.overflow, 'hidden');
        assert.ok(bar.rect.width > 100, `${card.id} progress track spans column width`);
      }
      assert.ok(card.cpuFill.rect.left >= card.cpuBar.rect.left - 0.5 && card.cpuFill.rect.right <= card.cpuBar.rect.right + 0.5, `${card.id} CPU fill inside track`);
      assert.ok(card.memFill.rect.left >= card.memBar.rect.left - 0.5 && card.memFill.rect.right <= card.memBar.rect.right + 0.5, `${card.id} memory fill inside track`);
      assert.equal(card.cpuPct.fontSize, '12.5px');
      assert.equal(card.cpuPct.fontWeight, '600');
      assert.ok(card.cpuPct.fontVariantNumeric.includes('tabular-nums'));
      assert.equal(card.cpuSub.color, rgb(T.foregroundMuted));
      assert.equal(card.memSub.color, rgb(T.foregroundMuted));
      assert.equal(card.cpuSub.fontSize, '10.5px');
      assert.ok(card.cpuPct.rect.right <= card.cpuCol.rect.right + 0.5 && card.cpuPct.rect.top < card.cpuBar.rect.top, `${card.id} percent header above the bar on the right`);
      assert.ok(card.cpuSub.rect.top >= card.cpuBar.rect.bottom - 0.5 && card.memSub.rect.top >= card.memBar.rect.bottom - 0.5, `${card.id} sub-line below the bar`);
    }
    const byId = Object.fromEntries(d.cards.map((card) => [card.id, card]));
    assert.deepEqual(d.cards.map((c) => c.badge?.text), ['可承接 · 空闲', '达内存安全线 · 2 在跑', '可承接 · 2 在跑', '主控机 · 容器限额'], 'server statusText rendered for each host');
    assert.equal(byId.h1.dot.color, rgb(T.statusSuccess));
    assert.equal(byId.h2.dot.color, rgb(T.statusWarning));
    assert.equal(byId.h3.dot.color, rgb(T.statusSuccess));
    assert.equal(byId.h4.dot.color, rgb(T.foregroundMuted), 'controller tone uses soft neutral color');
    assert.equal(byId.h2.badge.color, rgb(T.statusWarning));
    assert.equal(byId.h4.badge.color, rgb(T.foregroundMuted));
    assert.notEqual(byId.h1.badge.backgroundColor, rgb(T.surface0), 'green badge soft tinted, not plain white');
    assert.equal(byId.h2.badge.backgroundColor !== rgb(T.surface0), true, 'amber badge soft tinted');
    assert.equal(byId.h1.cpuPct.text, '38%');
    assert.equal(byId.h1.memPct.text, '59%');
    assert.equal(byId.h1.cpuSub.text, '3.1 / 8 核');
    assert.equal(byId.h1.memSub.text, '37.4 / 63.7 GB');
    assert.equal(byId.h2.cpuSub.text, '4.0 / 12 核');
    assert.equal(byId.h2.memSub.text, '24.0 / 31.5 GB');
    assert.equal(byId.h3.cpuSub.text, '2.5 / 8 核');
    assert.equal(byId.h3.memSub.text, '15.6 / 31.7 GB');
    assert.equal(byId.h4.cpuSub.text, '0.4 / 4 核');
    assert.equal(byId.h4.memSub.text, '7.9 / 15.6 GB');
    assert.equal(byId.h1.cpuPct.color, rgb(T.foreground));
    assert.equal(byId.h2.memPct.color, rgb(T.statusWarning));
    assert.equal(byId.h3.memPct.color, rgb(T.foreground));
    assert.ok(Math.abs(byId.h1.cpuFill.rect.width / byId.h1.cpuBar.rect.width - 0.38) < 0.03);
    assert.ok(Math.abs(byId.h1.memFill.rect.width / byId.h1.memBar.rect.width - 0.59) < 0.03);
    assert.ok(Math.abs(byId.h2.memFill.rect.width / byId.h2.memBar.rect.width - 0.76) < 0.03);
    assert.ok(Math.abs(byId.h4.memFill.rect.width / byId.h4.memBar.rect.width - 0.51) < 0.03);
    assert.equal(byId.h1.cpuFill.bg, rgb(T.foreground), 'normal fill restrained foreground, never green');
    assert.equal(byId.h2.memFill.bg, rgb(T.statusWarning), '≥65% fill amber');
    assert.equal(byId.h1.memFill.bg, rgb(T.foreground));
    assert.equal(d.drawerText.includes('容器限额：'), false, 'no old verbose container line');
    // Footer balanced single row.
    assert.ok(d.footer, 'footer exists');
    assert.equal(d.footer.flexDirection, 'row');
    assert.equal(d.footer.alignItems, 'center');
    assert.ok(Math.abs(d.group.rect.height - 34) <= 0.8, `segmented group outer height 30 + 2*2 padding: ${d.group.rect.height}`);
    assert.equal(d.group.bg, rgb(T.surface2));
    assert.equal(d.group.radius, '8px');
    for (const button of d.intervalButtons) {
      assert.ok(Math.abs(button.rect.height - 30) <= 0.6, `${button.sec}s segment compact height 30: ${button.rect.height}`);
      assert.equal(button.selected, String(button.sec === 10));
      assert.equal(JSON.parse(button.accessibilityState).selected, button.sec === 10, 'accessibilityState.selected mirrors explicit aria-selected');
      assert.equal(button.bg, button.sec === 10 ? rgb(T.surface0) : 'rgba(0, 0, 0, 0)');
      assert.equal(button.fontSize, '12px');
      assert.equal(button.fontWeight, button.sec === 10 ? '600' : '500');
      assert.ok(button.rect.left >= d.group.rect.left && button.rect.right <= d.group.rect.right + 0.5, `${button.sec}s inside segmented group`);
    }
    assert.ok(Math.abs(d.refresh.rect.height - 34) <= 0.6, `manual refresh compact height 34: ${d.refresh.rect.height}`);
    assert.equal(norm(d.refresh.text), '手动刷新');
    assert.equal(d.refresh.bg, rgb(T.surface0));
    assert.equal(d.refresh.radius, '8px');
    assert.equal(d.refresh.fontSize, '12.5px');
    assert.ok(d.refresh.rect.left >= d.group.rect.right + 8, 'refresh sits to the right of segmented selector');
    assert.ok(Math.abs(d.group.rect.centerY - d.refresh.rect.centerY) <= 1, 'refresh and segments share one centered footer row');
    assert.ok(Math.abs(d.footer.rect.left - cardLeft) <= 1 && Math.abs(d.footer.rect.right - cardRight) <= 1, 'footer aligns with card gutters');
    assert.ok(d.refresh.rect.right <= d.rect.right - 13, 'refresh stays comfortably inside right padding');
    assert.ok(d.docScrollWidth <= 390 && d.scrollWidth <= d.clientWidth + 1, 'drawer zero horizontal overflow');
    assert.deepEqual(d.clipped, [], `no clipped spans inside drawer: ${JSON.stringify(d.clipped)}`);
    assert.deepEqual(errors, [], 'zero console/page errors full drawer');
    assert.equal(await page.evaluate(() => window.fixture.toasts.length), 0);
    assert.ok(await page.evaluate(() => window.fixture.hostResourceViewCalls.length >= 1 && window.fixture.hostResourceViewCalls.every((c) => c.serverId === 'h1')), 'only h1 exposes invokeView and was queried');
    await shot(page, `r153-390-${themeName}-drawer-full.png`);

    // Pause -> authoritative paused summary + label flip.
    await page.locator('[data-testid="host-resource-pause-toggle"]').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="host-resource-pause-toggle"]')?.getAttribute('aria-label') === '恢复唤醒');
    let controls = await page.evaluate(() => window.fixture.hostResourceControlCalls);
    assert.deepEqual(controls, [{ serverId: 'h1', input: { action: 'set_paused', paused: true } }], 'pause routes exactly set_paused{paused:true} to the discovered controller only');
    assert.ok(norm(await page.locator('[data-testid="host-resource-scheduler-summary"]').innerText()) === '自动唤醒已暂停 · 共 4 个会话在跑 · 1 项等待空位');
    assert.ok(norm(await page.locator('[data-testid="host-resource-pause-toggle"]').innerText()).includes('恢复唤醒'));
    // Cancel doorbell -> owner-scoped input; waiting block disappears entirely.
    await page.locator('[data-testid="host-resource-doorbell-cancel-wk-1"]').click();
    await page.locator('[data-testid="host-resource-doorbells"]').waitFor({ state: 'detached' });
    controls = await page.evaluate(() => window.fixture.hostResourceControlCalls);
    assert.equal(controls.length, 2);
    assert.deepEqual(controls[1], { serverId: 'h1', input: { action: 'cancel_doorbell', controllerAgentId: 'agent-1', waitKey: 'wk-1' } });
    assert.equal(norm(await page.locator('[data-testid="host-resource-scheduler-summary"]').innerText()), '自动唤醒已暂停 · 共 4 个会话在跑');
    const afterCancel = await inspectDrawer(page);
    assert.equal(afterCancel.doorbells, null, 'no empty waiting-space gap after last doorbell cancelled');
    assert.ok(afterCancel.rect.top > d.rect.top, 'drawer shrinks upward naturally once the doorbell strip is gone');
    assert.ok(afterCancel.rect.bottom <= 844.5);
    // Resume -> paused:false.
    await page.locator('[data-testid="host-resource-pause-toggle"]').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="host-resource-pause-toggle"]')?.getAttribute('aria-label') === '暂停唤醒');
    controls = await page.evaluate(() => window.fixture.hostResourceControlCalls);
    assert.equal(controls.length, 3);
    assert.deepEqual(controls[2], { serverId: 'h1', input: { action: 'set_paused', paused: false } });
    assert.equal(afterCancel.errorText, null);
    assert.deepEqual(errors, [], 'zero console/page errors after controls');
    await page.close();

    // ---------------- Old CHO degraded page: no get-orchestrator-view at all ----------------
    const degradedResources = previewResources();
    const degraded = await openPage({ dark });
    await mount(degraded.page, degradedResources);
    await degraded.page.locator('[data-testid="host-resource-summary"]').click();
    assert.equal(await degraded.page.locator('[data-testid="host-resource-details"]').count(), 0, 'R160 r2: degraded old-CHO summary also opens the drawer directly without intermediate rows');
    await degraded.page.locator('[data-testid="host-resource-drawer"]').waitFor({ state: 'visible' });
    const gd = await inspectDrawer(degraded.page);
    assert.equal(gd.title.text, '主机资源详情', 'degraded title differs from full scheduler title');
    assert.equal(gd.pause, null, 'no pause pill without orchestratorView');
    assert.equal(gd.banner, null, 'no scheduler summary bar without orchestratorView');
    assert.equal(gd.doorbells, null, 'no waiting-space block without orchestratorView');
    assert.equal(gd.errorText, null, 'old CHO degrades silently — no error banner');
    assert.equal(gd.cards.length, 4, 'all hardware cards still render in degraded mode');
    for (const card of gd.cards) {
      assert.ok(Math.abs(card.rect.width - 362) <= 1.5, `${card.id} degraded card still full width`);
      assert.ok(card.scrollWidth <= card.clientWidth + 1);
      assert.ok(Math.abs(card.cpuCol.rect.width - card.memCol.rect.width) <= 1);
      assert.ok(card.cpuFill.rect.left >= card.cpuBar.rect.left - 0.5 && card.cpuFill.rect.right <= card.cpuBar.rect.right + 0.5);
      assert.ok(card.memFill.rect.right <= card.memBar.rect.right + 0.5);
    }
    const gById = Object.fromEntries(gd.cards.map((card) => [card.id, card]));
    assert.deepEqual(gd.cards.map((c) => c.badge?.text ?? null), ['容器限额', null, null, '容器限额'], 'degraded badges only when containerCapped/offline relevant');
    assert.equal(gById.h1.badge.backgroundColor, rgb(T.surface2), 'degraded container badge is neutral surface2');
    assert.equal(gById.h1.badge.color, rgb(T.foregroundMuted));
    assert.equal(gd.drawerText.includes('容器限额：'), false, 'no verbose 容器限额：否 line in degraded drawer');
    assert.equal(gById.h1.cpuSub.text, '3.1 / 8 核');
    assert.equal(gById.h1.memSub.text, '37.4 / 63.7 GB');
    assert.equal(gById.h2.memSub.text, '24.0 / 31.5 GB');
    assert.equal(gById.h3.memSub.text, '15.6 / 31.7 GB');
    assert.equal(gById.h4.cpuSub.text, '0.4 / 4 核');
    assert.equal(gById.h2.memPct.color, rgb(T.statusWarning));
    assert.equal(gById.h2.memFill.bg, rgb(T.statusWarning));
    assert.equal(gById.h1.cpuFill.bg, rgb(T.foreground));
    assert.equal(gd.docScrollWidth <= 390 && gd.scrollWidth <= gd.clientWidth + 1, true);
    assert.deepEqual(gd.clipped, []);
    assert.equal(await degraded.page.evaluate(() => window.fixture.hostResourceViewCalls.length), 0, 'old CHO entries never expose invokeView');
    assert.equal(await degraded.page.evaluate(() => window.fixture.hostResourceCalls.length >= 4), true, 'fallback get-host-resources still polled');
    assert.deepEqual(degraded.errors, [], 'old CHO degraded drawer is silent: zero console/page errors');
    assert.equal(await degraded.page.evaluate(() => window.fixture.toasts.length), 0);
    await shot(degraded.page, `r153-390-${themeName}-drawer-degraded.png`);
    await degraded.page.close();

    // ---------------- Hidden search + settings switch real round-trip (light theme page only) ----------------
    if (!dark) {
      const searchResources = previewResources();
      const sp = await openPage({ dark: false });
      await mount(sp.page, searchResources);
      assert.equal(await sp.page.locator('input[aria-label="搜索主机与工作区"]').count(), 0, 'default hides search completely');
      assert.equal(await sp.page.getByText('杂项', { exact: true }).count() >= 1, true, 'workspace visible without search');
      await sp.page.evaluate(() => { window.fixture.mountSettingsScreen(); });
      const toggle = sp.page.getByRole('switch', { name: '显示顶部搜索框', exact: true });
      await toggle.waitFor({ state: 'visible' });
      assert.equal(await toggle.getAttribute('aria-checked'), 'false', 'settings switch defaults off');
      await toggle.click();
      const search = sp.page.getByRole('textbox', { name: '搜索主机与工作区', exact: true });
      await search.waitFor({ state: 'visible' });
      assert.equal(await toggle.getAttribute('aria-checked'), 'true');
      const saved = await sp.page.evaluate(() => window.fixture.saveCalls);
      assert.equal(saved.length >= 1, true);
      assert.equal(saved.at(-1).values.showSearchBar, true, 'settings switch persisted showSearchBar=true through the real device settings store');
      await search.fill('不存在的词');
      await sp.page.getByText('没有匹配的主机、项目或工作区', { exact: true }).waitFor({ state: 'visible' });
      assert.equal(await sp.page.getByText('杂项', { exact: true }).count(), 0, 'enabled search actually filters the tree');
      await search.fill('');
      await toggle.click();
      await toggle.waitFor({ state: 'visible' });
      await sp.page.waitForFunction(() => !document.querySelector('input[aria-label="搜索主机与工作区"]'));
      assert.equal(await sp.page.getByText('杂项', { exact: true }).count() >= 1, true, 'turning search off restores unfiltered list');
      assert.equal(await sp.page.getByRole('textbox', { name: '搜索主机与工作区', exact: true }).count(), 0);
      assert.equal(await sp.page.getByText('没有匹配的主机、项目或工作区', { exact: true }).count(), 0, 'no residual hidden filtering');
      const savedOff = await sp.page.evaluate(() => window.fixture.saveCalls);
      assert.equal(savedOff.at(-1).values.showSearchBar, false);
      await toggle.click();
      await search.waitFor({ state: 'visible' });
      assert.equal(await search.inputValue(), '', 'reopened search starts clean (no stale query)');
      assert.deepEqual(sp.errors, [], 'zero console/page errors in hidden-search settings round-trip');
      // Playwright scrolled the page to click the settings switch below the frame;
      // scroll back so the evidence screenshot shows the reopened search bar itself.
      await sp.page.evaluate(() => window.scrollTo(0, 0));
      await sp.page.waitForTimeout(80);
      await shot(sp.page, 'r153-390-light-search-enabled.png');
      await sp.page.close();
    }
  });
}
