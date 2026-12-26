/**
 * R160 r2 — mobile resource bar graphical upgrade (confirmation card c-24).
 *
 * Written BEFORE the production change so this file is the red baseline
 * (logs/r2-red-baseline.log) and the green proof. Covers:
 *   1. pure preference contract: mobileResourceBarStyle bars|rings, default
 *      bars, legacy/missing and unknown stored values fall back to bars;
 *   2. repo-self-contained React DOM native shim (tests/r160-rnw-native.jsx,
 *      zero external RN runtime) + headless Edge 390×844 default bars:
 *      equal-width four-host columns, dual vertical equalizer bars bottom-up by
 *      real percent, right stacked CPU/MEM tabular numbers, restrained colors
 *      (normal foreground/muted; ≥65 amber; ≥85 soft red; high-load host short
 *      name follows the peak), CPU unready empty track + em dash, dark adaptive;
 *   3. settings segmented radio row switches bars→rings live and persists
 *      through the real device settings store; rings render two concentric
 *      24px/16px round-cap arcs clockwise from 12 o'clock with the same right
 *      stacked numbers and colors; dark rings adapt;
 *   4. no intermediate expandable four-row list exists in bars or rings:
 *      clicking anywhere on the top summary opens the detail drawer directly
 *      with ≥44px effective touch height.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createServer } from "node:http";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { launchHeadlessBrowser } from "./browser/launch-edge.mjs";
// Namespace import keeps this file loadable on the untouched v0.13.1 baseline
// so the red run reports real contract assertions instead of a link error.
import * as preferences from "../shared/preferences.ts";

const NOW = Date.parse("2026-12-26T12:00:00.000Z");
const GB = 1024;
const iso = (ms) => new Date(ms).toISOString();
const HOSTS = [
  { serverId: "h1", label: "公司-pc", status: "online" },
  { serverId: "h2", label: "家-pc", status: "online" },
  { serverId: "h3", label: "公司-笔记本", status: "online" },
  { serverId: "h4", label: "公司-pc-cage", status: "online" },
];
const LIGHT = {
  surface0: "#ffffff",
  surface1: "#ebebed",
  surface2: "#f4f4f5",
  border: "#e4e4e7",
  foreground: "#18181b",
  foregroundMuted: "#71717a",
  accent: "#16a34a",
  accentForeground: "#ffffff",
  statusSuccess: "#22c55e",
  statusWarning: "#d97706",
  statusDanger: "#dc2626",
};
const DARK = {
  surface0: "#1b1d1c",
  surface1: "#202322",
  surface2: "#272A29",
  border: "#3a3f3d",
  foreground: "#f4f4f5",
  foregroundMuted: "#9ca3af",
  accent: "#4ade80",
  accentForeground: "#052e16",
  statusSuccess: "#22c55e",
  statusWarning: "#f59e0b",
  statusDanger: "#f87171",
};
const lightTheme = { colors: LIGHT, fontSize: { sm: 12, base: 14 } };
const darkTheme = { colors: DARK, fontSize: { sm: 12, base: 14 } };
const rgb = (hex) => {
  const n = Number.parseInt(hex.replace("#", ""), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
};
const defaultPrefs = (patch = {}) => ({
  viewMode: "host",
  sort: "recent",
  direction: "desc",
  runningFirst: true,
  showBackgroundWorkspaces: false,
  collapsedHosts: [],
  collapsedProjects: [],
  collapsedGroups: [],
  showBackgroundSessions: false,
  expandedWorkspaceSessions: [],
  textSize: "auto",
  ...patch,
});
const screenshotDir = process.env.R160_SCREENSHOT_DIR?.trim() || process.env.CA_EVIDENCE_DIR?.trim() || join(tmpdir(), "r160-r2-rws-evidence");

// ---------------------------------------------------------------------------
// 1. Pure preference / persistence schema contract
// ---------------------------------------------------------------------------
test("R160 r2 unit: mobileResourceBarStyle defaults to bars, accepts rings, and fails safe to bars for legacy/missing/unknown stored values", () => {
  const { MOBILE_RESOURCE_BAR_STYLE_OPTIONS, applyPreferenceChange, hostTreePreferencesSchema } = preferences;
  assert.ok(Array.isArray(MOBILE_RESOURCE_BAR_STYLE_OPTIONS), "shared preferences exports the two style options");
  assert.deepEqual(MOBILE_RESOURCE_BAR_STYLE_OPTIONS.map((option) => option.value), ["bars", "rings"]);
  assert.deepEqual(MOBILE_RESOURCE_BAR_STYLE_OPTIONS.map((option) => option.label), ["双竖立柱", "双同心圆环"]);
  assert.equal(hostTreePreferencesSchema.parse({}).mobileResourceBarStyle, "bars", "new/default document defaults to bars");
  assert.equal(hostTreePreferencesSchema.parse({ showSearchBar: true, textSize: "large" }).mobileResourceBarStyle, "bars", "legacy stored document without the field safely falls back to bars");
  assert.equal(hostTreePreferencesSchema.parse({ mobileResourceBarStyle: "rings" }).mobileResourceBarStyle, "rings");
  for (const unknown of ["future-style", "pie", "", null, 42, {}, [], true]) {
    assert.equal(hostTreePreferencesSchema.parse({ mobileResourceBarStyle: unknown }).mobileResourceBarStyle, "bars", `unknown stored value ${JSON.stringify(unknown)} safely falls back to bars`);
  }
  const base = hostTreePreferencesSchema.parse({ showSearchBar: true, textSize: "large" });
  const rings = applyPreferenceChange(base, { type: "mobileResourceBarStyle", value: "rings" });
  assert.equal(rings.mobileResourceBarStyle, "rings");
  assert.equal(rings.showSearchBar, true, "unrelated preferences are preserved");
  assert.equal(rings.textSize, "large");
  assert.equal(applyPreferenceChange(rings, { type: "mobileResourceBarStyle", value: "rings" }), rings, "idempotent selection");
  const bars = applyPreferenceChange(rings, { type: "mobileResourceBarStyle", value: "bars" });
  assert.equal(bars.mobileResourceBarStyle, "bars");
  assert.equal("collapsed" in rings, false, "style lives in the persisted device settings, not the old in-memory collapsed flag");
});

// ---------------------------------------------------------------------------
// 2. Repo-self-contained React DOM shim (r3 Y1: no react-native-web) + headless Edge 390×844
// ---------------------------------------------------------------------------
const bundle = await build({
  entryPoints: ["tests/r160-rnw-entry.jsx"],
  bundle: true,
  write: false,
  format: "iife",
  jsx: "automatic",
  logLevel: "silent",
  define: { "process.env.NODE_ENV": "\"production\"" },
  plugins: [{
    name: "r160-rnw-r2",
    setup(builder) {
      builder.onResolve({ filter: /^react-native$/ }, () => ({ path: resolve("tests/r160-rnw-native.jsx") }));
      builder.onResolve({ filter: /^@getpaseo\/plugin\/client\/ui$/ }, () => ({ path: resolve("tests/r160-rnw-ui.jsx") }));
      builder.onResolve({ filter: /^@getpaseo\/plugin\/client$/ }, () => ({ path: resolve("tests/browser/host.jsx") }));
    },
  }],
});
const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=390,initial-scale=1"><style>html,body{margin:0;width:100%;height:100%;overflow-x:hidden;font-family:"Segoe UI","Microsoft YaHei",system-ui,sans-serif}#root{width:100vw;height:100vh;display:flex;flex-direction:column}</style><div id="root"></div><script>${bundle.outputFiles[0].text.replaceAll("</script", "<\\/script")}</script>`;

let browser;
let server;
let url;
before(async () => {
  server = createServer((req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(html);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  url = `http://127.0.0.1:${server.address().port}`;
  browser = await launchHeadlessBrowser();
  await mkdir(screenshotDir, { recursive: true });
});
after(async () => {
  await browser?.close();
  await new Promise((done) => server?.close(done));
});

// ------------------------------- fixtures ---------------------------------
function project(hostId, id, displayName) {
  const ref = { kind: "project", key: `["${hostId}","${id}"]`, hostId, id };
  return { ref, hostId, displayName, rootPath: `/work/${id}`, kind: "git", iconRevision: null };
}
function workspace(hostId, proj, id, title, indicator, extra = {}) {
  const at = iso(NOW - 60_000);
  return {
    ref: { kind: "workspace", key: `["${hostId}","${id}"]`, hostId, id },
    hostId, project: proj.ref, pinnedAt: null, labels: [], background: false, branch: null,
    createdAt: at, lastPromptAt: at, parentAgent: null, parentWorkspace: null,
    indicator, indicatorLabel: null, id, projectId: proj.ref.id, projectDisplayName: proj.displayName,
    projectRootPath: proj.rootPath, directory: proj.rootPath, projectKind: "git", kind: "worktree",
    name: id, title, status: indicator, statusEnteredAt: at, archivingAt: null, diffStat: null, metadata: {},
    ...extra,
  };
}
function agent(ws, id, title, extra = {}) {
  return {
    ref: { kind: "agent", key: `["${ws.hostId}","${id}"]`, hostId: ws.hostId, id },
    hostId: ws.hostId, workspace: ws.ref, parentAgent: null, id, workspaceId: ws.id, provider: "default",
    status: "running", backgroundWork: { count: 0 }, background: false,
    createdAt: iso(NOW - 3_600_000), updatedAt: iso(NOW - 60_000), lastActivityAt: iso(NOW - 60_000),
    title, cwd: ws.directory, model: null, currentModeId: null, thinkingOptionId: null,
    requiresAttention: false, attentionReason: null, parentAgentId: null, labels: {}, metadata: {},
    ...extra,
  };
}
function buildWorkspaceFixture() {
  const p1 = project("h1", "p-core", "核心项目");
  const p2 = project("h2", "p-family", "家庭项目");
  const p3 = project("h3", "p-notes", "笔记项目");
  const p4 = project("h4", "p-auto", "自动化");
  const wUi = workspace("h1", p1, "w-ui", "移动端 1:1 视觉精修", "running", { lastPromptAt: iso(NOW - 30_000) });
  const wReview = workspace("h1", p1, "w-review", "真机截图待复核", "needs_input", { lastPromptAt: iso(NOW - 90_000) });
  const wEmpty = workspace("h1", p1, "w-empty", "空白归档准备区", "done", { lastPromptAt: iso(NOW - 900_000) });
  const wFamily = workspace("h2", p2, "w-family", "家庭相册整理", "attention", { lastPromptAt: iso(NOW - 150_000) });
  const wNotes = workspace("h3", p3, "w-notes", "周报生成脚本", "running", { lastPromptAt: iso(NOW - 200_000) });
  const wSync = workspace("h3", p3, "w-sync", "同步周报草稿", "waiting", { lastPromptAt: iso(NOW - 400_000) });
  const wAuto = workspace("h4", p4, "w-auto", "巡检机器人", "failed", { lastPromptAt: iso(NOW - 500_000) });
  wNotes.pinnedAt = iso(NOW - 1_000_000);
  const workspaces = [wUi, wReview, wEmpty, wFamily, wNotes, wSync, wAuto];
  const running = (ws, id, title, ago) => agent(ws, id, title, { status: "running", lastActivityAt: iso(NOW - ago), updatedAt: iso(NOW - ago) });
  const closed = (ws, id, title, ago) => agent(ws, id, title, { status: "closed", lastActivityAt: iso(NOW - ago), updatedAt: iso(NOW - ago) });
  const agents = [
    running(wUi, "a-ui-1", "移动端行高与触控槽对齐", 20_000),
    running(wUi, "a-ui-2", "补齐真实 RNW 渲染断言", 50_000),
    agent(wUi, "a-ui-3", "设计稿 1:1 复核", { status: "idle", requiresAttention: true, attentionReason: "finished", lastActivityAt: iso(NOW - 130_000), updatedAt: iso(NOW - 130_000) }),
    agent(wReview, "a-rev-1", "复核 390×844 真机截图", { status: "idle", requiresAttention: true, attentionReason: "permission", lastActivityAt: iso(NOW - 110_000), updatedAt: iso(NOW - 110_000) }),
    closed(wReview, "a-rev-2", "整理上一轮截图", 3_600_000),
    agent(wFamily, "a-family-1", "整理旅行照片", { status: "idle", requiresAttention: true, attentionReason: "finished", lastActivityAt: iso(NOW - 140_000), updatedAt: iso(NOW - 140_000) }),
    running(wNotes, "a-notes-1", "生成第 52 周周报", 180_000),
    agent(wSync, "a-sync-1", "等待同步完成", { status: "idle", backgroundWork: { count: 1 }, lastActivityAt: iso(NOW - 380_000), updatedAt: iso(NOW - 380_000) }),
    agent(wAuto, "a-auto-1", "巡检失败：容器未响应", { status: "error", requiresAttention: true, attentionReason: "error", lastActivityAt: iso(NOW - 220_000), updatedAt: iso(NOW - 220_000) }),
    closed(wAuto, "a-auto-2", "昨日常规巡检", 86_400_000),
  ];
  return { hosts: HOSTS, projects: [p1, p2, p3, p4], workspaces, agents };
}
function snapshot(serverId, over = {}) {
  return {
    serverId, hostname: `${serverId}-host`, platform: "win32",
    cpuCores: 16, cpuUsageRatio: 0.44, cpuUsedCores: 7, cpuPercent: 44, cpuReady: true,
    cpuAvg60s: 0.4375,
    totalMemMB: 32 * GB, availMemMB: 14 * GB, usedMemMB: 17.5 * GB, memUsageRatio: 0.55, memPercent: 55,
    containerCapped: false, capacityState: "open", runningCount: 2, dshRunningCount: 1, sampledAt: NOW,
    ...over,
  };
}
/**
 * R2 preview values:
 *   h1 公 38/59 normal; h2 家 72/61 CPU warning; h3 本 48/91 memory danger;
 *   h4 笼 —/51 CPU not ready (fake 99% must be ignored) + memory normal.
 */
function resourceSpecs() {
  return {
    h1: { snapshot: snapshot("h1", { cpuCores: 8, cpuUsedCores: 3.1, cpuPercent: 38, totalMemMB: 63.7 * GB, usedMemMB: 37.4 * GB, availMemMB: 26.3 * GB, memPercent: 59 }) },
    h2: { snapshot: snapshot("h2", { cpuCores: 12, cpuUsedCores: 8.4, cpuPercent: 72, totalMemMB: 31.5 * GB, usedMemMB: 24.0 * GB, availMemMB: 7.5 * GB, memPercent: 61 }) },
    h3: { snapshot: snapshot("h3", { cpuCores: 8, cpuUsedCores: 2.9, cpuPercent: 48, totalMemMB: 31.7 * GB, usedMemMB: 28.9 * GB, availMemMB: 2.8 * GB, memPercent: 91 }) },
    h4: { snapshot: snapshot("h4", { cpuCores: 4, cpuUsedCores: 7, cpuPercent: 99, cpuReady: false, totalMemMB: 15.6 * GB, usedMemMB: 7.9 * GB, availMemMB: 7.7 * GB, memPercent: 51, containerCapped: true }) },
  };
}

// ------------------------------- page helpers ------------------------------
async function openPage() {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.stack ?? error.message));
  page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
  page.setDefaultTimeout(10000);
  await page.goto(url);
  await page.waitForFunction(() => Boolean(window.__r160?.controls));
  return { page, errors };
}

async function mountFixture(page, { theme = lightTheme, prefs = defaultPrefs(), resources = resourceSpecs() } = {}) {
  const data = buildWorkspaceFixture();
  await page.evaluate(({ data: fixture, prefs: values, theme: t, resources: specs }) => {
    const controls = window.__r160.controls;
    controls.seed({ ...fixture, settingsValues: values });
    window.__r160.setTheme(t);
    const pool = new Map();
    for (const [serverId, spec] of Object.entries(specs)) pool.set(Symbol(serverId), { serverId, invoke: () => Promise.resolve(spec.snapshot) });
    globalThis[Symbol.for("paseo.plugin.cross-host-orchestrator.host-resources-pool.v1")] = pool;
    window.__r160.mount({ theme: t, compact: true });
  }, { data, prefs, theme, resources });
  await page.locator('[data-testid="host-resource-bar"]').waitFor({ state: "visible" });
  await page.locator('[data-testid="host-resource-chip-h1"]').waitFor({ state: "visible" });
  await page.waitForFunction(() => document.querySelector('[data-testid="host-resource-chip-h1"]')?.innerText.includes("38"));
}

async function shot(page, name) {
  const file = join(screenshotDir, name);
  await page.screenshot({ path: file });
  return file;
}

const READ_COMMON = `
  const q = (id) => document.querySelector('[data-testid="' + id + '"]');
  const rect = (node) => { const r = node.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; };
  const css = (node) => getComputedStyle(node);
  const SIDS = ["h1", "h2", "h3", "h4"];
`;

// --------------------------- RNW: default bars -----------------------------
test("R160 r2 DOM shim Edge 390×844 default bars: four equal-width hosts, dual vertical equalizer tracks bottom-up by real percent, right stacked 11px tabular CPU/MEM values with restrained colors (≥65 amber, ≥85 soft red, high-load alias follows), unready CPU empty track + —, dark adaptive track; 44px summary opens drawer directly with no intermediate list; bars screenshot saved", { timeout: 180000 }, async () => {
  const { page, errors } = await openPage();
  await mountFixture(page);
  const bars = await page.evaluate(`(() => {
    ${READ_COMMON}
    const bar = q("host-resource-bar");
    const summary = q("host-resource-summary");
    const row = q("host-resource-summary-row");
    const bs = css(bar);
    const ss = css(summary);
    const items = SIDS.map((sid) => {
      const item = q("host-resource-chip-" + sid);
      const name = q("host-resource-chip-name-" + sid);
      const cpu = q("host-resource-value-cpu-" + sid);
      const mem = q("host-resource-value-mem-" + sid);
      const barsRoot = q("host-resource-bars-" + sid);
      const cpuTrack = q("host-resource-meter-cpu-track-" + sid);
      const memTrack = q("host-resource-meter-mem-track-" + sid);
      const cpuFill = q("host-resource-meter-cpu-fill-" + sid);
      const memFill = q("host-resource-meter-mem-fill-" + sid);
      const readValue = (node) => node ? { text: node.textContent, rect: rect(node), color: css(node).color, fontSize: css(node).fontSize, fontWeight: css(node).fontWeight, lineHeight: css(node).lineHeight, fontVariantNumeric: css(node).fontVariantNumeric } : null;
      return {
        sid,
        rect: rect(item),
        flexGrow: css(item).flexGrow, flexShrink: css(item).flexShrink, flexBasis: css(item).flexBasis,
        name: { text: name.textContent, rect: rect(name), color: css(name).color, fontSize: css(name).fontSize, fontWeight: css(name).fontWeight, lineHeight: css(name).lineHeight },
        cpu: readValue(cpu), mem: readValue(mem),
        barsRoot: barsRoot ? rect(barsRoot) : null,
        cpuTrack: cpuTrack ? { rect: rect(cpuTrack), background: css(cpuTrack).backgroundColor, radius: css(cpuTrack).borderTopLeftRadius } : null,
        memTrack: memTrack ? { rect: rect(memTrack), background: css(memTrack).backgroundColor, radius: css(memTrack).borderTopLeftRadius } : null,
        cpuFill: cpuFill ? { rect: rect(cpuFill), background: css(cpuFill).backgroundColor, radius: css(cpuFill).borderTopLeftRadius } : null,
        memFill: memFill ? { rect: rect(memFill), background: css(memFill).backgroundColor, radius: css(memFill).borderTopLeftRadius } : null,
      };
    });
    return {
      bar: rect(bar), barStyle: { backgroundColor: bs.backgroundColor, borderTopWidth: bs.borderTopWidth, borderLeftWidth: bs.borderLeftWidth, borderRightWidth: bs.borderRightWidth, borderBottomWidth: bs.borderBottomWidth, borderBottomColor: bs.borderBottomColor, borderRadius: bs.borderTopLeftRadius },
      summary: rect(summary), summaryLabel: summary.getAttribute("aria-label"), summaryRole: summary.getAttribute("role"), ariaExpanded: summary.getAttribute("aria-expanded"), ariaState: summary.getAttribute("aria-state") ?? summary.getAttribute("data-accessibility-state"), summaryStyle: { minHeight: ss.minHeight, paddingLeft: ss.paddingLeft, paddingRight: ss.paddingRight },
      summarySlop: window.__r160PressableProps["host-resource-summary"]?.hitSlop ?? null,
      row: { rect: rect(row), gap: css(row).columnGap ?? css(row).gap, alignItems: css(row).alignItems, flexDirection: css(row).flexDirection },
      items,
      details: document.querySelectorAll('[data-testid="host-resource-details"]').length,
      oldRows: document.querySelectorAll('[data-testid^="host-resource-row-"]').length,
      barsCount: document.querySelectorAll('[data-testid^="host-resource-bars-"]').length,
      ringsCount: document.querySelectorAll('[data-testid^="host-resource-ring-"]').length,
      text: bar.innerText,
      overflow: { doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, root: document.getElementById("root").scrollWidth, rowScroll: row.scrollWidth, rowClient: row.clientWidth },
    };
  })()`);
  // ---- same surface2 frameless bar / direct-open summary, no expandable state
  assert.equal(bars.barStyle.backgroundColor, rgb("#f4f4f5"));
  assert.equal(bars.barStyle.borderTopWidth, "0px");
  assert.equal(bars.barStyle.borderLeftWidth, "0px");
  assert.equal(bars.barStyle.borderRightWidth, "0px");
  assert.equal(bars.barStyle.borderBottomWidth, "1px");
  assert.equal(bars.barStyle.borderBottomColor, rgb(LIGHT.border));
  assert.equal(bars.barStyle.borderRadius, "0px");
  assert.ok(bars.summary.height >= 35 && bars.summary.height <= 38, `summary visual height ~36px: ${bars.summary.height}`);
  assert.equal(bars.summaryRole, "button");
  assert.equal(bars.ariaExpanded, null, "no collapsed/expanded toggle state remains on the mobile summary");
  assert.equal(bars.ariaState, null, "no accessibilityState.expanded remains");
  assert.equal(bars.ariaExpanded === null && bars.summaryLabel.includes("展开"), false, "accessible label no longer promises an intermediate expand");
  assert.ok(bars.summaryLabel.includes("主机资源") && bars.summaryLabel.includes("详情"), `summary label describes opening details: ${bars.summaryLabel}`);
  const slop = typeof bars.summarySlop === "number" ? { top: bars.summarySlop, bottom: bars.summarySlop } : (bars.summarySlop ?? {});
  assert.ok(bars.summary.height + (slop.top ?? 0) + (slop.bottom ?? 0) >= 44, `summary effective touch height ≥44: ${bars.summary.height} + ${JSON.stringify(slop)}`);
  assert.equal(bars.details, 0, "no intermediate four-row expanded list node");
  assert.equal(bars.oldRows, 0, "no old host-resource-row-* intermediate rows");
  assert.equal(bars.barsCount, 4, "default style renders the four dual-column equalizers");
  assert.equal(bars.ringsCount, 0, "rings are not rendered in bars style");
  assert.equal(bars.text.includes("●"), false);
  assert.equal(/[⏸▶]/.test(bars.text), false);
  // ---- four equal flex columns filling 16px-inset row with identical gaps
  const items = bars.items;
  const widths = items.map((item) => item.rect.width);
  assert.ok(widths.every((width) => width > 40), `four host columns are visible and usable: ${JSON.stringify(widths)}`);
  assert.ok(Math.max(...widths) - Math.min(...widths) <= 0.75, `four host items have strictly equal flex:1 widths: ${JSON.stringify(widths)}`);
  for (const item of items) {
    assert.equal(item.flexGrow, "1", `${item.sid} flex:1 grow`);
    assert.equal(item.flexShrink, "1");
    assert.ok(item.flexBasis === "0%" || item.flexBasis === "0px", `${item.sid} flex-basis zero: ${item.flexBasis}`);
  }
  const gaps = [items[1].rect.left - items[0].rect.right, items[2].rect.left - items[1].rect.right, items[3].rect.left - items[2].rect.right];
  assert.ok(gaps.every((gap) => gap > 0 && gap <= 8.5), `consistent positive item gap: ${JSON.stringify(gaps)}`);
  assert.ok(Math.max(...gaps) - Math.min(...gaps) <= 0.75, `all three gaps identical: ${JSON.stringify(gaps)}`);
  assert.ok(Math.abs(items[0].rect.left - (bars.bar.left + 16)) <= 0.75, `first host starts at the 16px quota-row left inset: ${items[0].rect.left}`);
  assert.ok(Math.abs(bars.bar.right - 16 - items[3].rect.right) <= 0.75, `fourth host ends at the 16px right inset, filling the row: ${bars.bar.right - 16 - items[3].rect.right}`);
  assert.equal(bars.summaryStyle.paddingLeft, "16px");
  assert.equal(bars.summaryStyle.paddingRight, "16px");
  assert.equal(bars.row.flexDirection, "row");
  assert.equal(bars.row.alignItems, "center");
  assert.ok(Number.parseFloat(bars.row.gap) > 0 && Number.parseFloat(bars.row.gap) <= 8.5, `row reports one consistent gap token: ${bars.row.gap}`);
  assert.ok(bars.overflow.doc <= 390 && bars.overflow.body <= 390 && bars.overflow.root <= 390, `zero horizontal page overflow: ${JSON.stringify(bars.overflow)}`);
  assert.ok(bars.overflow.rowScroll <= bars.overflow.rowClient + 1, `summary row neither wraps nor overflows: ${bars.overflow.rowScroll}/${bars.overflow.rowClient}`);
  assert.equal(new Set(items.map((item) => Math.round(item.name.rect.cy))).size, 1, "four host aliases share one baseline");
  // ---- per-host graphical bars + values + colors
  const expectations = {
    h1: { cpuText: "38", memText: "59", cpuPct: 38, memPct: 59, cpuColor: rgb(LIGHT.foreground), memColor: rgb(LIGHT.foregroundMuted), nameColor: rgb(LIGHT.foregroundMuted) },
    h2: { cpuText: "72", memText: "61", cpuPct: 72, memPct: 61, cpuColor: rgb(LIGHT.statusWarning), memColor: rgb(LIGHT.foregroundMuted), nameColor: rgb(LIGHT.statusWarning) },
    h3: { cpuText: "48", memText: "91", cpuPct: 48, memPct: 91, cpuColor: rgb(LIGHT.foreground), memColor: rgb(LIGHT.statusDanger), nameColor: rgb(LIGHT.statusDanger) },
    h4: { cpuText: "—", memText: "51", cpuPct: null, memPct: 51, cpuColor: rgb(LIGHT.foregroundMuted), memColor: rgb(LIGHT.foregroundMuted), nameColor: rgb(LIGHT.foregroundMuted) },
  };
  const TRACK = "#dedee3";
  for (const item of items) {
    const exp = expectations[item.sid];
    assert.equal(item.name.fontSize, "14px", `${item.sid} alias stays 14px`);
    assert.equal(item.name.color, exp.nameColor, `${item.sid} alias color: normal muted, high-load follows CPU amber / memory soft red`);
    assert.equal(item.name.fontWeight, "400");
    assert.equal(item.name.text.trim().length > 0, true);
    assert.equal(item.cpu.text, exp.cpuText, `${item.sid} top CPU number`);
    assert.equal(item.mem.text, exp.memText, `${item.sid} bottom memory number`);
    for (const [kind, value] of [["cpu", item.cpu], ["mem", item.mem]]) {
      assert.equal(value.fontSize, "11px", `${item.sid} ${kind} numeric font size 10.5~11px`);
      assert.equal(value.fontWeight, "500");
      assert.ok(value.fontVariantNumeric.includes("tabular-nums"), `${item.sid} ${kind} tabular numerals: ${value.fontVariantNumeric}`);
      assert.ok(Number.parseFloat(value.lineHeight) >= 11 && Number.parseFloat(value.lineHeight) <= 14, `${item.sid} ${kind} compact line-height: ${value.lineHeight}`);
      assert.ok(Math.abs(value.rect.left - item.cpu.rect.left) <= 0.5, `${item.sid} CPU/MEM values share one left-aligned column`);
      assert.ok(Math.abs(value.rect.width - item.cpu.rect.width) <= 0.5, `${item.sid} stacked CPU/MEM rows are equal width`);
    }
    assert.equal(item.cpu.color, exp.cpuColor, `${item.sid} CPU number color`);
    assert.equal(item.mem.color, exp.memColor, `${item.sid} memory number color`);
    assert.ok(item.cpu.rect.top < item.mem.rect.top, `${item.sid} CPU number is stacked above memory number`);
    assert.ok(item.cpu.rect.bottom <= item.mem.rect.top + 0.5, `${item.sid} two value rows do not overlap`);
    assert.ok(item.rect.left <= item.name.rect.left && item.name.rect.right <= item.rect.right, `${item.sid} alias inside item`);
    assert.ok(item.barsRoot, `${item.sid} bars group exists`);
    assert.ok(item.cpuTrack && item.memTrack, `${item.sid} both vertical tracks exist even when CPU is unready`);
    assert.ok(Math.abs(item.cpuTrack.rect.width - 5) <= 0.6 && Math.abs(item.memTrack.rect.width - 5) <= 0.6, `${item.sid} single column width ~5px: ${item.cpuTrack.rect.width}/${item.memTrack.rect.width}`);
    for (const track of [item.cpuTrack, item.memTrack]) {
      assert.ok(track.rect.height >= 17.5 && track.rect.height <= 20.5, `${item.sid} track height 18~20px: ${track.rect.height}`);
      assert.equal(track.background, rgb(TRACK), `${item.sid} light track fill #dedee3`);
      assert.ok(Math.abs(Number.parseFloat(track.radius) - 2.5) <= 0.1, `${item.sid} track corner radius ~2.5px: ${track.radius}`);
    }
    assert.ok(Math.abs(item.cpuTrack.rect.height - item.memTrack.rect.height) <= 0.5, `${item.sid} CPU/MEM tracks equal height`);
    assert.ok(Math.abs(item.cpuTrack.rect.top - item.memTrack.rect.top) <= 0.5, `${item.sid} CPU/MEM tracks aligned top/bottom`);
    assert.ok(item.cpuTrack.rect.right <= item.memTrack.rect.left + 0.5, `${item.sid} CPU column is left of memory column`);
    assert.ok(item.name.rect.right <= item.cpuTrack.rect.left + 0.5, `${item.sid} alias sits left of the bars`);
    assert.ok(item.memTrack.rect.right <= item.cpu.rect.left + 0.5, `${item.sid} values sit to the right of the bars`);
    // CPU fill: real percentage, bottom-up, empty track when unready.
    if (exp.cpuPct === null) {
      assert.equal(item.cpuFill, null, `${item.sid} cpuReady:false renders empty CPU track and never leaks fake 99%/used cores`);
    } else {
      assert.ok(item.cpuFill, `${item.sid} CPU fill exists`);
      const expectedHeight = item.cpuTrack.rect.height * exp.cpuPct / 100;
      assert.ok(Math.abs(item.cpuFill.rect.height - expectedHeight) <= 0.75, `${item.sid} CPU fill height = track × ${exp.cpuPct}% (${item.cpuFill.rect.height} vs ${expectedHeight})`);
      assert.ok(Math.abs(item.cpuFill.rect.width - item.cpuTrack.rect.width) <= 0.6, `${item.sid} CPU fill spans column width`);
      assert.ok(Math.abs(item.cpuFill.rect.bottom - item.cpuTrack.rect.bottom) <= 0.6, `${item.sid} CPU fill anchored to bottom and grows upward`);
      assert.equal(item.cpuFill.background, exp.cpuColor === rgb(LIGHT.foregroundMuted) ? rgb(LIGHT.foreground) : exp.cpuColor, `${item.sid} CPU fill uses CPU metric color`);
    }
    // Memory fill always present (all ready in fixture), bottom-up.
    assert.ok(item.memFill, `${item.sid} memory fill exists`);
    const expectedMemHeight = item.memTrack.rect.height * exp.memPct / 100;
    assert.ok(Math.abs(item.memFill.rect.height - expectedMemHeight) <= 0.75, `${item.sid} memory fill height = track × ${exp.memPct}% (${item.memFill.rect.height} vs ${expectedMemHeight})`);
    assert.ok(Math.abs(item.memFill.rect.width - item.memTrack.rect.width) <= 0.6);
    assert.ok(Math.abs(item.memFill.rect.bottom - item.memTrack.rect.bottom) <= 0.6, `${item.sid} memory fill grows upward from the bottom`);
    assert.equal(item.memFill.background, exp.memColor === rgb(LIGHT.foregroundMuted) ? rgb(LIGHT.foregroundMuted) : exp.memColor, `${item.sid} memory fill uses memory metric color (normal muted, ≥65 amber, ≥85 soft red)`);
    assert.ok(Math.abs(Number.parseFloat(item.cpuFill?.radius ?? item.memFill.radius) - 2.5) <= 0.1);
  }
  const barsShot = await shot(page, "r160-r2-390-bars.png");
  assert.ok(barsShot.endsWith("r160-r2-390-bars.png"));
  // ---- real click near the right edge of the top row opens the drawer directly
  await page.locator('[data-testid="host-resource-summary"]').click({ position: { x: 372, y: 18 } });
  await page.locator('[data-testid="host-resource-drawer"]').waitFor({ state: "visible" });
  const afterClick = await page.evaluate(() => ({
    details: document.querySelectorAll('[data-testid="host-resource-details"]').length,
    oldRows: document.querySelectorAll('[data-testid^="host-resource-row-"]').length,
    drawerText: document.querySelector('[data-testid="host-resource-drawer"]')?.innerText ?? "",
    expandedNodes: document.querySelectorAll('[data-testid="host-resource-summary"][aria-expanded]').length,
  }));
  assert.equal(afterClick.details, 0, "clicking the summary never mounts an intermediate expanded list");
  assert.equal(afterClick.oldRows, 0);
  assert.equal(afterClick.expandedNodes, 0);
  assert.ok(afterClick.drawerText.includes("主机资源详情"), "the drawer opens in one direct step");
  assert.deepEqual(errors, [], "zero console/page errors bars light");
  await page.close();

  // ---- dark bars + unknown stored value falls back to bars end-to-end
  const dark = await openPage();
  await mountFixture(dark.page, { theme: darkTheme, prefs: defaultPrefs({ mobileResourceBarStyle: "future-unknown" }) });
  const darkBars = await dark.page.evaluate(`(() => {
    ${READ_COMMON}
    const bar = q("host-resource-bar");
    const track = q("host-resource-meter-cpu-track-h1");
    const memTrack = q("host-resource-meter-mem-track-h1");
    const cpuFill = q("host-resource-meter-cpu-fill-h1");
    const memFill = q("host-resource-meter-mem-fill-h1");
    const cpuVal = q("host-resource-value-cpu-h1");
    const memVal = q("host-resource-value-mem-h1");
    const name = q("host-resource-chip-name-h1");
    return {
      barBg: css(bar).backgroundColor,
      barsCount: document.querySelectorAll('[data-testid^="host-resource-bars-"]').length,
      ringsCount: document.querySelectorAll('[data-testid^="host-resource-ring-"]').length,
      trackBg: css(track).backgroundColor, memTrackBg: css(memTrack).backgroundColor,
      cpuFillBg: css(cpuFill).backgroundColor, memFillBg: css(memFill).backgroundColor,
      cpuValColor: css(cpuVal).color, memValColor: css(memVal).color, nameColor: css(name).color,
      overflow: { doc: document.documentElement.scrollWidth, root: document.getElementById("root").scrollWidth },
    };
  })()`);
  assert.equal(darkBars.barsCount, 4, "unknown stored style safely resolves to default bars");
  assert.equal(darkBars.ringsCount, 0);
  assert.equal(darkBars.barBg, rgb("#272A29"), "dark bar surface2 #272A29");
  assert.match(darkBars.trackBg, /^rgba\(58,\s*63,\s*61,\s*0\.\d+\)$/, `dark track adapts to semi-transparent border color: ${darkBars.trackBg}`);
  assert.equal(darkBars.memTrackBg, darkBars.trackBg);
  assert.notEqual(darkBars.trackBg, rgb("#dedee3"), "light #dedee3 track is not used in dark theme");
  assert.equal(darkBars.cpuFillBg, rgb("#f4f4f5"), "dark normal CPU bar uses adaptive foreground token");
  assert.equal(darkBars.memFillBg, rgb("#9ca3af"), "dark normal memory bar uses adaptive muted token");
  assert.equal(darkBars.cpuValColor, rgb("#f4f4f5"));
  assert.equal(darkBars.memValColor, rgb("#9ca3af"));
  assert.equal(darkBars.nameColor, rgb("#9ca3af"));
  assert.ok(darkBars.overflow.doc <= 390 && darkBars.overflow.root <= 390);
  assert.deepEqual(dark.errors, [], "zero console/page errors bars dark");
  await dark.page.close();
});

// ------------------- RNW: settings switch + rings + direct ------------------
test("R160 r2 DOM shim Edge 390×844 rings: settings segmented radio switches bars→rings live and persists; four equal columns, two concentric 24/16px round-cap rings clockwise from 12, CPU normal/warning + memory normal/danger colors, same right stacked numbers, unready CPU track only, dark adaptive; clicking summary opens drawer directly with no intermediate list; rings + settings screenshots saved", { timeout: 180000 }, async () => {
  const { page, errors } = await openPage();
  await mountFixture(page);
  assert.equal(await page.locator('[data-testid="host-resource-bars-h1"]').count(), 1, "starts in persisted default bars");
  await page.evaluate(() => { window.__r160.mountSettings(); });
  await page.locator('[data-testid="settings-section"]').waitFor({ state: "visible" });
  const settingsText = await page.locator("#settings-root").innerText();
  for (const expected of ["显示", "顶部搜索框", "顶部资源条样式", "双竖立柱", "双同心圆环"]) assert.ok(settingsText.includes(expected), `settings page shows ${expected}: ${settingsText}`);
  const radioLabels = await page.locator('[role="radio"]').evaluateAll((nodes) => nodes.map((n) => n.getAttribute("aria-label")));
  assert.deepEqual(radioLabels, ["双竖立柱（均衡器 + 百分比）", "双同心圆环（外环 CPU、内环内存 + 百分比）"], "two clear semantic radio options");
  const barsRadio = page.getByRole("radio", { name: "双竖立柱（均衡器 + 百分比）", exact: true });
  const ringsRadio = page.getByRole("radio", { name: "双同心圆环（外环 CPU、内环内存 + 百分比）", exact: true });
  assert.equal(await barsRadio.getAttribute("aria-checked"), "true", "bars selected by default");
  assert.equal(await ringsRadio.getAttribute("aria-checked"), "false");
  assert.ok((await page.locator("#settings-root").innerText()).includes("均衡器 + 百分比"), "selected bars description visible");
  await ringsRadio.click();
  await page.waitForFunction(() => Boolean(document.querySelector('[data-testid="host-resource-ring-cpu-h1"]')) && !document.querySelector('[data-testid="host-resource-bars-h1"]'));
  await page.waitForFunction(() => document.querySelector('[role="radio"][aria-label^="双同心圆环"]')?.getAttribute("aria-checked") === "true");
  assert.equal(await barsRadio.getAttribute("aria-checked"), "false");
  assert.equal(await ringsRadio.getAttribute("aria-checked"), "true");
  const saved = await page.evaluate(() => ({ calls: window.__r160.controls.saveCalls, settings: window.__r160.controls.settings }));
  assert.equal(saved.calls.length >= 1, true, "settings change went through the real device settings save");
  const lastSave = saved.calls.at(-1);
  assert.equal(lastSave.values.mobileResourceBarStyle, "rings", "persisted mobileResourceBarStyle=rings");
  assert.equal(lastSave.values.showSearchBar, false, "unrelated stored preferences preserved");
  assert.equal(lastSave.revision, "1", "save used current settings revision");
  assert.equal(saved.settings.revision, "2", "real host settings store advanced revision after successful save");
  assert.equal(saved.settings.values.mobileResourceBarStyle, "rings");
  const caption = await page.locator("#settings-root").innerText();
  assert.ok(caption.includes("外环 CPU、内环内存 + 百分比"), "selected rings description visible");
  const settingsShot = await shot(page, "r160-r2-390-settings-style.png");
  assert.ok(settingsShot.endsWith("r160-r2-390-settings-style.png"));
  await page.evaluate(() => { window.__r160.unmountSettings(); });
  await page.waitForFunction(() => !document.getElementById("settings-root"));
  assert.equal(await page.locator('[data-testid="host-resource-bars-h1"]').count(), 0, "bars no longer rendered after live switch");
  assert.equal(await page.locator('[data-testid="host-resource-ring-cpu-h1"]').count(), 1, "rings rendered live in the still-mounted sidebar, not only after reload");

  const rings = await page.evaluate(`(() => {
    ${READ_COMMON}
    const bar = q("host-resource-bar");
    const summary = q("host-resource-summary");
    const row = q("host-resource-summary-row");
    const items = SIDS.map((sid) => {
      const item = q("host-resource-chip-" + sid);
      const name = q("host-resource-chip-name-" + sid);
      const cpu = q("host-resource-value-cpu-" + sid);
      const mem = q("host-resource-value-mem-" + sid);
      const outer = q("host-resource-ring-cpu-" + sid);
      const inner = q("host-resource-ring-mem-" + sid);
      const outerTrack = q("host-resource-ring-cpu-track-" + sid);
      const innerTrack = q("host-resource-ring-mem-track-" + sid);
      const node = (id) => { const n = q(id); return n ? { rect: rect(n), style: { background: css(n).backgroundColor, borderTopColor: css(n).borderTopColor, borderTopWidth: css(n).borderTopWidth, borderRadius: css(n).borderTopLeftRadius, transform: css(n).transform } } : null; };
      const value = (n) => n ? { text: n.textContent, rect: rect(n), color: css(n).color, fontSize: css(n).fontSize, fontWeight: css(n).fontWeight, lineHeight: css(n).lineHeight, fontVariantNumeric: css(n).fontVariantNumeric } : null;
      return {
        sid,
        rect: rect(item), flexGrow: css(item).flexGrow, flexShrink: css(item).flexShrink, flexBasis: css(item).flexBasis,
        name: { text: name.textContent, rect: rect(name), color: css(name).color, fontSize: css(name).fontSize, fontWeight: css(name).fontWeight },
        cpu: value(cpu), mem: value(mem),
        outer: outer ? { rect: rect(outer), track: node("host-resource-ring-cpu-track-" + sid), full: node("host-resource-ring-cpu-full-" + sid), rightClip: node("host-resource-ring-cpu-right-clip-" + sid), rightRot: node("host-resource-ring-cpu-right-rot-" + sid), rightArc: node("host-resource-ring-cpu-right-arc-" + sid), leftClip: node("host-resource-ring-cpu-left-clip-" + sid), leftRot: node("host-resource-ring-cpu-left-rot-" + sid), leftArc: node("host-resource-ring-cpu-left-arc-" + sid), capStart: node("host-resource-ring-cpu-cap-start-" + sid), capEnd: node("host-resource-ring-cpu-cap-end-" + sid) } : null,
        inner: inner ? { rect: rect(inner), track: node("host-resource-ring-mem-track-" + sid), full: node("host-resource-ring-mem-full-" + sid), rightClip: node("host-resource-ring-mem-right-clip-" + sid), rightRot: node("host-resource-ring-mem-right-rot-" + sid), rightArc: node("host-resource-ring-mem-right-arc-" + sid), leftClip: node("host-resource-ring-mem-left-clip-" + sid), leftRot: node("host-resource-ring-mem-left-rot-" + sid), leftArc: node("host-resource-ring-mem-left-arc-" + sid), capStart: node("host-resource-ring-mem-cap-start-" + sid), capEnd: node("host-resource-ring-mem-cap-end-" + sid) } : null,
      };
    });
    return {
      barBg: css(bar).backgroundColor, barBottomBorder: css(bar).borderBottomWidth,
      summary: rect(summary), summaryLabel: summary.getAttribute("aria-label"), ariaExpanded: summary.getAttribute("aria-expanded"), summarySlop: window.__r160PressableProps["host-resource-summary"]?.hitSlop ?? null,
      row: { rect: rect(row), gap: css(row).columnGap ?? css(row).gap },
      items,
      details: document.querySelectorAll('[data-testid="host-resource-details"]').length,
      oldRows: document.querySelectorAll('[data-testid^="host-resource-row-"]').length,
      ringsCount: [...document.querySelectorAll('[data-testid^="host-resource-ring-cpu-"]')].filter((n) => /^host-resource-ring-cpu-h\\d+$/.test(n.getAttribute("data-testid"))).length,
      overflow: { doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, root: document.getElementById("root").scrollWidth, rowScroll: row.scrollWidth, rowClient: row.clientWidth },
    };
  })()`);
  assert.equal(rings.barBg, rgb("#f4f4f5"));
  assert.equal(rings.barBottomBorder, "1px");
  assert.equal(rings.ariaExpanded, null, "rings summary has no intermediate expand state");
  assert.ok(rings.summaryLabel.includes("主机资源") && rings.summaryLabel.includes("详情"));
  const ringsSlop = typeof rings.summarySlop === "number" ? { top: rings.summarySlop, bottom: rings.summarySlop } : (rings.summarySlop ?? {});
  assert.ok(rings.summary.height + (ringsSlop.top ?? 0) + (ringsSlop.bottom ?? 0) >= 44);
  assert.equal(rings.details, 0);
  assert.equal(rings.oldRows, 0);
  assert.equal(rings.ringsCount, 4, "four CPU outer rings rendered");
  const items = rings.items;
  const widths = items.map((item) => item.rect.width);
  assert.ok(Math.max(...widths) - Math.min(...widths) <= 0.75, `rings: four equal-width flex columns ${JSON.stringify(widths)}`);
  for (const item of items) {
    assert.equal(item.flexGrow, "1");
    assert.equal(item.flexShrink, "1");
    assert.ok(item.flexBasis === "0%" || item.flexBasis === "0px");
  }
  const gaps = [items[1].rect.left - items[0].rect.right, items[2].rect.left - items[1].rect.right, items[3].rect.left - items[2].rect.right];
  assert.ok(gaps.every((gap) => gap > 0 && gap <= 8.5) && Math.max(...gaps) - Math.min(...gaps) <= 0.75, `rings: identical gaps ${JSON.stringify(gaps)}`);
  assert.ok(Math.abs(items[0].rect.left - (rings.summary.left + 16)) <= 0.75, "rings first item at 16px inset");
  assert.ok(Math.abs(rings.summary.right - 16 - items[3].rect.right) <= 0.75, "rings fourth item fills to 16px right inset");
  assert.ok(rings.overflow.doc <= 390 && rings.overflow.body <= 390 && rings.overflow.root <= 390 && rings.overflow.rowScroll <= rings.overflow.rowClient + 1, `rings zero overflow ${JSON.stringify(rings.overflow)}`);

  const expBySid = {
    h1: { cpuPct: 38, memPct: 59, cpuColor: rgb(LIGHT.foreground), memColor: rgb(LIGHT.foregroundMuted), nameColor: rgb(LIGHT.foregroundMuted), cpuText: "38", memText: "59" },
    h2: { cpuPct: 72, memPct: 61, cpuColor: rgb(LIGHT.statusWarning), memColor: rgb(LIGHT.foregroundMuted), nameColor: rgb(LIGHT.statusWarning), cpuText: "72", memText: "61" },
    h3: { cpuPct: 48, memPct: 91, cpuColor: rgb(LIGHT.foreground), memColor: rgb(LIGHT.statusDanger), nameColor: rgb(LIGHT.statusDanger), cpuText: "48", memText: "91" },
    h4: { cpuPct: null, memPct: 51, cpuColor: rgb(LIGHT.foregroundMuted), memColor: rgb(LIGHT.foregroundMuted), nameColor: rgb(LIGHT.foregroundMuted), cpuText: "—", memText: "51" },
  };
  const TRACK = "#dedee3";
  const deg = (p) => p * 3.6;
  const rad = (d) => d * Math.PI / 180;
  const matrixOf = (transform) => {
    const m = /^matrix\(([^)]+)\)$/.exec(transform ?? "");
    return m ? m[1].split(",").map((v) => Number.parseFloat(v.trim())) : transform === "none" ? [1, 0, 0, 1, 0, 0] : null;
  };
  const checkRing = (sid, kind, ring, diameter, stroke, percent, color) => {
    assert.ok(ring, `${sid} ${kind} ring exists`);
    assert.ok(Math.abs(ring.rect.width - diameter) <= 0.75 && Math.abs(ring.rect.height - diameter) <= 0.75, `${sid} ${kind} ring diameter ~${diameter}px: ${ring.rect.width}×${ring.rect.height}`);
    assert.ok(ring.track, `${sid} ${kind} base track exists`);
    assert.ok(Math.abs(ring.rect.width - ring.track.rect.width) <= 0.5 && Math.abs(ring.rect.height - ring.track.rect.height) <= 0.5);
    assert.equal(ring.track.style.borderTopWidth, `${stroke}px`, `${sid} ${kind} track stroke ${stroke}px ${JSON.stringify(ring.track)}`);
    assert.equal(ring.track.style.borderTopColor, rgb(TRACK), `${sid} ${kind} light track #dedee3`);
    assert.ok(Math.abs(Number.parseFloat(ring.track.style.borderRadius) - diameter / 2) <= 0.1, `${sid} ${kind} fully round track radius ${ring.track.style.borderRadius}`);
    if (percent === null) {
      assert.equal(ring.full, null, `${sid} ${kind} unready has no full ring`);
      assert.equal(ring.rightClip, null, `${sid} ${kind} unready has no right arc`);
      assert.equal(ring.leftClip, null, `${sid} ${kind} unready has no left arc`);
      assert.equal(ring.capStart, null, `${sid} ${kind} unready has no start cap`);
      assert.equal(ring.capEnd, null, `${sid} ${kind} unready has no end cap`);
      return;
    }
    const theta = deg(percent);
    assert.ok(theta > 0 && theta < 360, "fixture percentages are partial arcs");
    assert.equal(ring.full, null, `${sid} ${kind} partial percent does not render a full circle`);
    const rightDeg = Math.min(theta, 180);
    const leftDeg = Math.max(0, theta - 180);
    assert.ok(ring.rightClip && ring.rightRot, `${sid} ${kind} right half clip+rotation exist for first ≤180°`);
    const rightM = matrixOf(ring.rightRot.style.transform);
    assert.ok(rightM, `${sid} ${kind} right rotation matrix parsed: ${ring.rightRot.style.transform}`);
    const rightRad = rad(-(180 - rightDeg));
    assert.ok(Math.abs(rightM[0] - Math.cos(rightRad)) <= 0.015 && Math.abs(rightM[1] - Math.sin(rightRad)) <= 0.015, `${sid} ${kind} right half rotated ${-(180 - rightDeg)}°: ${ring.rightRot.style.transform}`);
    if (leftDeg > 0) {
      assert.ok(ring.leftClip && ring.leftRot, `${sid} ${kind} left half clip+rotation exist for ${leftDeg}° beyond 180°`);
      const leftM = matrixOf(ring.leftRot.style.transform);
      const leftRad = rad(-(180 - leftDeg));
      assert.ok(Math.abs(leftM[0] - Math.cos(leftRad)) <= 0.015 && Math.abs(leftM[1] - Math.sin(leftRad)) <= 0.015, `${sid} ${kind} left half rotated ${-(180 - leftDeg)}°: ${ring.leftRot.style.transform}`);
    } else {
      assert.equal(ring.leftClip, null, `${sid} ${kind} ≤180° draws nothing in the left half`);
    }
    // Rounded caps: small circles of stroke diameter at the true top start and clockwise end angle.
    assert.ok(ring.capStart && ring.capEnd, `${sid} ${kind} both round caps exist`);
    for (const cap of [ring.capStart, ring.capEnd]) {
      assert.ok(Math.abs(cap.rect.width - stroke) <= 0.6 && Math.abs(cap.rect.height - stroke) <= 0.6, `${sid} ${kind} round cap diameter = stroke ${stroke}px: ${cap.rect.width}×${cap.rect.height}`);
      assert.ok(Math.abs(Number.parseFloat(cap.style.borderRadius) - stroke / 2) <= 0.1, `${sid} ${kind} cap fully rounded`);
      assert.equal(cap.style.background, color, `${sid} ${kind} arc/cap color ${color}`);
    }
    const radius = (diameter - stroke) / 2;
    const centerX = ring.rect.cx;
    const centerY = ring.rect.cy;
    assert.ok(Math.abs(ring.capStart.rect.cx - centerX) <= 0.75 && Math.abs(ring.capStart.rect.cy - (centerY - radius)) <= 0.75, `${sid} ${kind} starts at 12 o'clock top center: cap(${ring.capStart.rect.cx},${ring.capStart.rect.cy}) expected(${centerX},${centerY - radius})`);
    const endX = centerX + radius * Math.sin(rad(theta));
    const endY = centerY - radius * Math.cos(rad(theta));
    assert.ok(Math.abs(ring.capEnd.rect.cx - endX) <= 0.75 && Math.abs(ring.capEnd.rect.cy - endY) <= 0.75, `${sid} ${kind} ends clockwise at ${theta}°: cap(${ring.capEnd.rect.cx},${ring.capEnd.rect.cy}) expected(${endX},${endY})`);
    // The rotated clipped rings carry the same fill colour and stroke width.
    assert.ok(ring.rightArc, `${sid} ${kind} right arc ring exists`);
    assert.equal(ring.rightArc.style.borderTopWidth, `${stroke}px`);
    assert.equal(ring.rightArc.style.borderTopColor, color, `${sid} ${kind} right arc stroke colour`);
    if (ring.leftRot) {
      assert.ok(ring.leftArc, `${sid} ${kind} left arc ring exists`);
      assert.equal(ring.leftArc.style.borderTopWidth, `${stroke}px`);
      assert.equal(ring.leftArc.style.borderTopColor, color, `${sid} ${kind} left arc stroke colour`);
    }
  };
  for (const item of items) {
    const exp = expBySid[item.sid];
    assert.equal(item.name.fontSize, "14px", `${item.sid} alias 14px`);
    assert.equal(item.name.fontWeight, "400");
    assert.equal(item.name.color, exp.nameColor, `${item.sid} alias follows high-load peak color`);
    assert.equal(item.cpu.text, exp.cpuText, `${item.sid} rings CPU top value`);
    assert.equal(item.mem.text, exp.memText, `${item.sid} rings memory bottom value`);
    for (const value of [item.cpu, item.mem]) {
      assert.equal(value.fontSize, "11px");
      assert.equal(value.fontWeight, "500");
      assert.ok(value.fontVariantNumeric.includes("tabular-nums"));
      assert.ok(Number.parseFloat(value.lineHeight) >= 11 && Number.parseFloat(value.lineHeight) <= 14);
    }
    assert.equal(item.cpu.color, exp.cpuColor, `${item.sid} rings CPU number color`);
    assert.equal(item.mem.color, exp.memColor, `${item.sid} rings memory number color`);
    assert.ok(Math.abs(item.cpu.rect.left - item.mem.rect.left) <= 0.5 && Math.abs(item.cpu.rect.width - item.mem.rect.width) <= 0.5, `${item.sid} rings right values share the same column and equal width`);
    assert.ok(item.cpu.rect.top < item.mem.rect.top && item.cpu.rect.bottom <= item.mem.rect.top + 0.5, `${item.sid} rings CPU value stacked above memory`);
    assert.ok(item.outer && item.inner, `${item.sid} CPU outer + memory inner rings exist`);
    checkRing(item.sid, "CPU outer", item.outer, 24, 3, exp.cpuPct, exp.cpuPct === null ? null : exp.cpuColor);
    checkRing(item.sid, "memory inner", item.inner, 16, 3, exp.memPct, exp.memColor);
    assert.ok(Math.abs(item.outer.rect.cx - item.inner.rect.cx) <= 0.5 && Math.abs(item.outer.rect.cy - item.inner.rect.cy) <= 0.5, `${item.sid} rings are concentric (center delta ≤0.5)`);
    assert.ok(item.outer.rect.width > item.inner.rect.width, `${item.sid} CPU outer ring larger than memory inner ring`);
    assert.ok(item.inner.rect.left >= item.outer.rect.left && item.inner.rect.right <= item.outer.rect.right && item.inner.rect.top >= item.outer.rect.top && item.inner.rect.bottom <= item.outer.rect.bottom, `${item.sid} inner ring sits inside outer ring`);
    assert.ok(item.name.rect.right <= item.outer.rect.left + 0.5, `${item.sid} alias left of rings`);
    assert.ok(item.outer.rect.right <= item.cpu.rect.left + 0.5, `${item.sid} stacked values right of rings`);
    const valueColumnCenter = (item.cpu.rect.top + item.mem.rect.bottom) / 2;
    assert.ok(Math.abs(item.outer.rect.cy - item.rect.cy) <= 1 && Math.abs(valueColumnCenter - item.rect.cy) <= 0.75, `${item.sid} rings and stacked value column vertically centered in row: outerCy=${item.outer.rect.cy} valueCenter=${valueColumnCenter} itemCy=${item.rect.cy}`);
  }
  const ringsShot = await shot(page, "r160-r2-390-rings.png");
  assert.ok(ringsShot.endsWith("r160-r2-390-rings.png"));
  // Persistence across remount of the real sidebar from the saved device settings.
  await page.evaluate(() => {
    window.__r160.unmount();
    window.__r160.mount();
  });
  await page.locator('[data-testid="host-resource-ring-cpu-h1"]').waitFor({ state: "visible" });
  assert.equal(await page.locator('[data-testid="host-resource-bars-h1"]').count(), 0, "remount keeps persisted rings from the settings store");
  assert.equal(await page.locator('[data-testid="host-resource-chip-h1"]').count(), 1);
  // Direct-open with rings: click near the left edge of the top row.
  await page.locator('[data-testid="host-resource-summary"]').click({ position: { x: 8, y: 18 } });
  await page.locator('[data-testid="host-resource-drawer"]').waitFor({ state: "visible" });
  const ringsDrawer = await page.evaluate(() => ({
    details: document.querySelectorAll('[data-testid="host-resource-details"]').length,
    oldRows: document.querySelectorAll('[data-testid^="host-resource-row-"]').length,
    title: document.querySelector('[data-testid="host-resource-drawer"]')?.innerText ?? "",
  }));
  assert.equal(ringsDrawer.details, 0);
  assert.equal(ringsDrawer.oldRows, 0);
  assert.ok(ringsDrawer.title.includes("主机资源详情"));
  assert.deepEqual(errors, [], "zero console/page errors rings light");
  await page.close();

  // ---- dark rings: persisted rings + adaptive normal/track colors
  const dark = await openPage();
  await mountFixture(dark.page, { theme: darkTheme, prefs: defaultPrefs({ mobileResourceBarStyle: "rings" }) });
  const darkRings = await dark.page.evaluate(`(() => {
    ${READ_COMMON}
    const bar = q("host-resource-bar");
    const cpuTrack = q("host-resource-ring-cpu-track-h1");
    const memTrack = q("host-resource-ring-mem-track-h1");
    const cpuCap = q("host-resource-ring-cpu-cap-start-h1");
    const memCap = q("host-resource-ring-mem-cap-start-h1");
    const h2Cap = q("host-resource-ring-cpu-cap-start-h2");
    const h3Cap = q("host-resource-ring-mem-cap-start-h3");
    const cpuVal = q("host-resource-value-cpu-h1");
    const memVal = q("host-resource-value-mem-h1");
    return {
      barBg: css(bar).backgroundColor,
      cpuTrackBorder: css(cpuTrack).borderTopColor, memTrackBorder: css(memTrack).borderTopColor,
      cpuCapBg: css(cpuCap).backgroundColor, memCapBg: css(memCap).backgroundColor,
      h2CapBg: css(h2Cap).backgroundColor, h3CapBg: css(h3Cap).backgroundColor,
      cpuValColor: css(cpuVal).color, memValColor: css(memVal).color,
      rings: [...document.querySelectorAll('[data-testid^="host-resource-ring-cpu-"]')].filter((n) => /^host-resource-ring-cpu-h\\d+$/.test(n.getAttribute("data-testid"))).length,
      overflow: { doc: document.documentElement.scrollWidth, root: document.getElementById("root").scrollWidth },
    };
  })()`);
  assert.equal(darkRings.barBg, rgb("#272A29"));
  assert.equal(darkRings.rings, 4, "persisted rings render in dark theme");
  assert.match(darkRings.cpuTrackBorder, /^rgba\(58,\s*63,\s*61,\s*0\.\d+\)$/, `dark ring track adapts to semi-transparent border color: ${darkRings.cpuTrackBorder}`);
  assert.equal(darkRings.memTrackBorder, darkRings.cpuTrackBorder);
  assert.equal(darkRings.cpuCapBg, rgb("#f4f4f5"), "dark normal outer CPU arc uses adaptive foreground token");
  assert.equal(darkRings.memCapBg, rgb("#9ca3af"), "dark normal inner memory arc uses adaptive muted token");
  assert.equal(darkRings.h2CapBg, rgb("#f59e0b"), "dark ≥65 warning uses dark statusWarning");
  assert.equal(darkRings.h3CapBg, rgb("#f87171"), "dark ≥85 soft red uses dark statusDanger/statusError");
  assert.equal(darkRings.cpuValColor, rgb("#f4f4f5"));
  assert.equal(darkRings.memValColor, rgb("#9ca3af"));
  assert.ok(darkRings.overflow.doc <= 390 && darkRings.overflow.root <= 390);
  assert.deepEqual(dark.errors, [], "zero console/page errors rings dark");
  await dark.page.close();
});

// ------------------------- DOM shim: Z1 three-digit width -------------------
test("R160 r3 Z1 regression: the right stacked CPU/MEM value column reserves a fixed 22px minimum so three-digit 100 and two-digit percentages share exactly the same width in both bars and rings; 100% is also a full ring", { timeout: 180000 }, async () => {
  const resources = resourceSpecs();
  resources.h2.snapshot = { ...resources.h2.snapshot, cpuUsedCores: 12, cpuPercent: 100, cpuReady: true };
  for (const [variant, prefs] of [["bars", defaultPrefs()], ["rings", defaultPrefs({ mobileResourceBarStyle: "rings" })]]) {
    const { page, errors } = await openPage();
    await mountFixture(page, { prefs, resources });
    const widths = await page.evaluate(() => {
      const q = (id) => document.querySelector(`[data-testid="${id}"]`);
      return ["h1", "h2", "h3", "h4"].flatMap((sid) => ["cpu", "mem"].map((kind) => {
        const node = q(`host-resource-value-${kind}-${sid}`);
        const cs = getComputedStyle(node);
        return {
          sid, kind, text: node.textContent,
          width: node.getBoundingClientRect().width,
          minWidth: cs.minWidth, fontSize: cs.fontSize, fontWeight: cs.fontWeight, fontVariantNumeric: cs.fontVariantNumeric,
          left: node.getBoundingClientRect().left,
        };
      }));
    });
    const byKey = Object.fromEntries(widths.map((entry) => [`${entry.sid}-${entry.kind}`, entry]));
    assert.equal(byKey["h2-cpu"].text, "100", `${variant}: triple-digit CPU value rendered verbatim`);
    assert.equal(byKey["h2-mem"].text, "61", `${variant}: two-digit memory value on the same host`);
    assert.equal(variant === "rings" ? await page.locator('[data-testid="host-resource-ring-cpu-full-h2"]').count() : 1, 1, "100% CPU renders a complete outer ring");
    if (variant === "rings") {
      assert.equal(await page.locator('[data-testid="host-resource-ring-cpu-right-clip-h2"]').count(), 0, "full 100% ring needs no partial clip");
      assert.equal(await page.locator('[data-testid="host-resource-ring-cpu-cap-start-h2"]').count(), 0);
    }
    for (const entry of widths) {
      assert.equal(entry.minWidth, "22px", `${variant} ${entry.sid} ${entry.kind}: fixed minimum width reserves room for three digits`);
      assert.equal(entry.fontSize, "11px");
      assert.equal(entry.fontWeight, "500");
      assert.ok(entry.fontVariantNumeric.includes("tabular-nums"));
      assert.ok(entry.width >= 22 - 0.01 && entry.width <= 22.05, `${variant} ${entry.sid} ${entry.kind}: value column width stays at the fixed 22px floor (${entry.width})`);
    }
    const numericWidths = widths.map((entry) => entry.width);
    assert.ok(Math.max(...numericWidths) - Math.min(...numericWidths) <= 0.05, `${variant}: 100 and two-digit numbers have zero width drift (${Math.max(...numericWidths) - Math.min(...numericWidths)}px)`);
    assert.ok(Math.abs(byKey["h2-cpu"].width - byKey["h2-mem"].width) <= 0.05, `${variant}: same-host 100 vs 61 widths identical`);
    for (const sid of ["h1", "h2", "h3", "h4"]) assert.ok(Math.abs(byKey[`${sid}-cpu`].left - byKey[`${sid}-mem`].left) <= 0.01, `${variant} ${sid}: CPU/MEM stay left aligned`);
    assert.deepEqual(errors, [], `zero console/page errors in ${variant} three-digit case`);
    await page.close();
  }
});
