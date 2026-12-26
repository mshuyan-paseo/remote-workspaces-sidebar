/**
 * R160/R165 surviving mobile visual regressions (Edge 390×844, self-contained
 * React DOM native shim in tests/r160-rnw-native.jsx, zero external RN runtime).
 *
 * R164 moved the RWS-owned top resource bar / scheduler drawer back to CHO, so
 * their old assertions were retired with client/host-resource-{bar,monitor}.
 * What remains is still-valid R160 polish now asserted under unified six states:
 *   1. pure tree-model contract: orange 待确认 and green 待查看 are distinct
 *      groups in c-27 order; summaries aggregate through the shared state machine;
 *   2. host view: compact coarse-pointer arrow slots with ≥44px hit areas,
 *      compact … triggers beside content-sized right-aligned counts, real row
 *      typography/alignment and session geometry;
 *   3. status view: six visible groups with right-aligned numeric counts
 *      (including an accurate muted 0 for a visible zero-session group), green
 *      needs_review Check/row and orange needs_confirm AlertCircle semantics.
 *
 * Screenshots are written OUTSIDE the repository to R160_SCREENSHOT_DIR (or
 * CA_EVIDENCE_DIR / tmp when unset) and are never committed.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createServer } from "node:http";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { launchHeadlessBrowser } from "./browser/launch-edge.mjs";
import {
  STATUS_GROUP_LABELS,
  STATUS_GROUP_ORDER,
  assembleStatusSections,
  indicatorColor,
  indicatorVisual,
} from "../client/tree-model.ts";

// ---------------------------------------------------------------------------
// Shared constants / real theme tokens
// ---------------------------------------------------------------------------
const NOW = Date.parse("2026-12-26T12:00:00.000Z");
const iso = (ms) => new Date(ms).toISOString();
const HOSTS = [
  { serverId: "h1", label: "公司-pc", status: "online" },
  { serverId: "h2", label: "家-pc", status: "online" },
  { serverId: "h3", label: "公司-笔记本", status: "online" },
  { serverId: "h4", label: "公司-pc-cage", status: "online" },
];
// R160 real Paseo tokens: the native top “Paseo + quota” row is surface2
// (#f4f4f5 light / #272A29 dark), so the fused mobile bar must use surface2.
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
const norm = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
const slopSides = (hitSlop) => typeof hitSlop === "number" ? { top: hitSlop, bottom: hitSlop, left: hitSlop, right: hitSlop } : (hitSlop ?? {});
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
const screenshotDir = process.env.R160_SCREENSHOT_DIR?.trim() || process.env.CA_EVIDENCE_DIR?.trim() || join(tmpdir(), "r160-rws-evidence");

// ---------------------------------------------------------------------------
// 1. Pure tree-model structure unit tests
// ---------------------------------------------------------------------------
const wsRef = (id) => ({ kind: "workspace", key: `["h1","${id}"]`, hostId: "h1", id });
test("R165 unit: six unified status groups keep orange needs_confirm and green needs_review separate; summaries aggregate through the shared state machine", () => {
  assert.deepEqual(STATUS_GROUP_ORDER, ["needs_confirm", "error", "running", "waiting", "needs_review", "done"], "status view group order is the c-27 unified priority");
  assert.deepEqual({ ...STATUS_GROUP_LABELS }, { needs_confirm: "待确认", error: "出错", running: "运行中", waiting: "等待中", needs_review: "待查看", done: "已完成" });
  const stateSummary = (total, active, running, leadKind, idle) => ({ total, active, running, leadKind, state: leadKind ?? "done", idle });
  const summaries = new Map([
    [wsRef("w-green").key, stateSummary(2, 1, 0, "needs_review", 1)],
    [wsRef("w-orange").key, stateSummary(2, 1, 0, "needs_confirm", 1)],
    [wsRef("w-error").key, stateSummary(2, 1, 0, "error", 1)],
    [wsRef("w-run").key, stateSummary(3, 3, 2, "running", 0)],
    [wsRef("w-wait").key, stateSummary(1, 1, 0, "waiting", 0)],
    [wsRef("w-done").key, stateSummary(0, 0, 0, null, 0)],
  ]);
  const sections = assembleStatusSections({
    statusGroups: [
      { key: "running", title: "running", color: null, items: [wsRef("w-run")] },
      { key: "attention", title: "attention", color: null, items: [wsRef("w-green")] },
      { key: "needs_input", title: "needs_input", color: null, items: [wsRef("w-orange")] },
      { key: "failed", title: "failed", color: null, items: [wsRef("w-error")] },
      { key: "waiting", title: "waiting", color: null, items: [wsRef("w-wait")] },
      { key: "done", title: "done", color: null, items: [wsRef("w-done")] },
    ],
    workspaceSessionSummaries: summaries,
  });
  assert.deepEqual(
    sections.map((section) => [section.indicator, section.groupKey, section.label, section.workspaceRefs.map((ref) => ref.id)]),
    [
      ["needs_confirm", "status:needs_confirm", "待确认", ["w-orange"]],
      ["error", "status:error", "出错", ["w-error"]],
      ["running", "status:running", "运行中", ["w-run"]],
      ["waiting", "status:waiting", "等待中", ["w-wait"]],
      ["needs_review", "status:needs_review", "待查看", ["w-green"]],
      ["done", "status:done", "已完成", ["w-done"]],
    ],
    "native boundary names normalize to six distinct unified groups; nothing is folded",
  );
  const orange = sections.find((section) => section.indicator === "needs_confirm");
  assert.equal(indicatorColor(orange.indicator, LIGHT), LIGHT.statusWarning, "needs_confirm keeps the warning orange semantics");
  assert.notEqual(indicatorColor(orange.indicator, LIGHT), LIGHT.statusSuccess, "needs_confirm is never green");
  assert.deepEqual(orange.sessionSummary, stateSummary(2, 1, 0, "needs_confirm", 1));
  const green = sections.find((section) => section.indicator === "needs_review");
  assert.equal(indicatorColor(green.indicator, LIGHT), LIGHT.statusSuccess, "needs_review is green success");
  assert.equal(green.label, "待查看");
  assert.deepEqual(green.sessionSummary, stateSummary(2, 1, 0, "needs_review", 1));
  assert.deepEqual(sections.find((section) => section.indicator === "done").sessionSummary, stateSummary(0, 0, 0, null, 0), "a visible status group may legitimately have zero sessions; UI must still show 0");
  assert.equal(indicatorVisual("attention", DARK).color, DARK.statusSuccess, "legacy native attention boundary visual still normalizes to green needs_review");
  assert.equal(indicatorVisual("attention", DARK).label, "待查看");
  assert.equal(STATUS_GROUP_LABELS.attention, undefined, "no legacy attention label survives in the unified label map");
  assert.equal(sections.some((section) => section.label === "有新结果"), false);
});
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
    name: "r160-rnw",
    setup(builder) {
      builder.onResolve({ filter: /^react-native$/ }, () => ({ path: resolve("tests/r160-rnw-native.jsx") }));
      builder.onResolve({ filter: /^@getpaseo\/plugin\/client(?:\/ui)?$/ }, () => ({ path: resolve("tests/browser/host.jsx") }));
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
const doneSession = (ws, id, title) => agent(ws, id, title, { status: "closed", lastActivityAt: iso(NOW - 7_200_000), updatedAt: iso(NOW - 7_200_000) });
const runningSession = (ws, id, title, ago = 60_000) => agent(ws, id, title, { status: "running", lastActivityAt: iso(NOW - ago), updatedAt: iso(NOW - ago) });
const attentionSession = (ws, id, title, ago = 180_000) => agent(ws, id, title, { status: "idle", requiresAttention: true, attentionReason: "finished", backgroundWork: { count: 0 }, lastActivityAt: iso(NOW - ago), updatedAt: iso(NOW - ago) });
const pendingSession = (ws, id, title, ago = 120_000) => agent(ws, id, title, { status: "idle", requiresAttention: true, attentionReason: "permission", backgroundWork: { count: 0 }, lastActivityAt: iso(NOW - ago), updatedAt: iso(NOW - ago) });
const failedSession = (ws, id, title, ago = 240_000) => agent(ws, id, title, { status: "error", requiresAttention: true, attentionReason: "error", backgroundWork: { count: 0 }, lastActivityAt: iso(NOW - ago), updatedAt: iso(NOW - ago) });
const waitingSession = (ws, id, title, ago = 300_000) => agent(ws, id, title, { status: "idle", backgroundWork: { count: 1 }, lastActivityAt: iso(NOW - ago), updatedAt: iso(NOW - ago) });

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
  // Pinned workspace: owned by h3, appears in the pinned group with a real count.
  wNotes.pinnedAt = iso(NOW - 1_000_000);
  const workspaces = [wUi, wReview, wEmpty, wFamily, wNotes, wSync, wAuto];
  const agents = [
    runningSession(wUi, "a-ui-1", "移动端行高与触控槽对齐", 20_000),
    runningSession(wUi, "a-ui-2", "补齐真实 RNW 渲染断言", 50_000),
    attentionSession(wUi, "a-ui-3", "设计稿 1:1 复核", 130_000),
    pendingSession(wReview, "a-rev-1", "复核 390×844 真机截图", 110_000),
    doneSession(wReview, "a-rev-2", "整理上一轮截图", 3_600_000),
    attentionSession(wFamily, "a-family-1", "整理旅行照片", 140_000),
    runningSession(wNotes, "a-notes-1", "生成第 52 周周报", 180_000),
    waitingSession(wSync, "a-sync-1", "等待同步完成", 380_000),
    failedSession(wAuto, "a-auto-1", "巡检失败：容器未响应", 220_000),
    doneSession(wAuto, "a-auto-2", "昨日常规巡检", 86_400_000),
  ];
  return { hosts: HOSTS, projects: [p1, p2, p3, p4], workspaces, agents };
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

async function mountFixture(page, { theme = lightTheme, prefs = defaultPrefs() } = {}) {
  const data = buildWorkspaceFixture();
  await page.evaluate(({ data: fixture, prefs: values, theme: t }) => {
    window.__r160.controls.seed({ ...fixture, settingsValues: values });
    window.__r160.setTheme(t);
    window.__r160.mount({ theme: t, compact: true });
  }, { data, prefs, theme });
  await page.locator('[data-testid="host-tree-toolbar"]').waitFor({ state: "visible" });
}


async function shot(page, name) {
  const file = join(screenshotDir, name);
  await page.screenshot({ path: file });
  return file;
}

// --------------------------- R160 RNW: host view ---------------------------
test("R160/R165 DOM shim Edge 390×844 host view: compact 18px arrow slots + ≥44px hit areas, 22px … beside compact content-sized counts, session alignment and typography stay pixel-stable; screenshot saved", { timeout: 180000 }, async () => {
  const { page, errors } = await openPage();
  await mountFixture(page);
  await page.locator('[aria-label^="主机 公司-pc，"]').waitFor({ state: "visible" });

  // ---- tree rows: compact arrow slots, invisible hit areas, compact … and counts
  const TARGET = "移动端 1:1 视觉精修";
  const geometry = await page.evaluate((target) => {
    const rect = (node) => { const r = node.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height, centerY: r.top + r.height / 2 }; };
    const buttons = [...document.querySelectorAll('[role="button"]')];
    const byLabel = (label) => buttons.find((node) => node.getAttribute("aria-label") === label);
    const arrow = byLabel(`展开会话 ${target}`);
    const main = buttons.find((node) => (node.getAttribute("aria-label") ?? "").startsWith(`打开工作区 ${target}，`));
    const menu = byLabel(`工作区操作 ${target}`);
    if (!arrow || !main || !menu) return { missing: true, labels: buttons.map((n) => n.getAttribute("aria-label")).filter(Boolean) };
    const row = arrow.parentElement;
    const rec = (node, key) => ({ rect: rect(node), props: window.__r160PressableProps[key] ?? null, style: { gap: getComputedStyle(node).gap, columnGap: getComputedStyle(node).columnGap, paddingLeft: getComputedStyle(node).paddingLeft, paddingRight: getComputedStyle(node).paddingRight } });
    const count = row.querySelector('[data-testid="workspace-session-count"]');
    const emptyMain = buttons.find((node) => (node.getAttribute("aria-label") ?? "").startsWith("打开工作区 空白归档准备区，"));
    const emptyMenu = byLabel("工作区操作 空白归档准备区");
    const runningIcon = main.querySelector('[role="progressbar"]');
    return {
      missing: false,
      arrow: rec(arrow, `展开会话 ${target}`),
      main: { rect: rect(main), ...rec(main, `打开工作区 ${target}`) },
      menu: rec(menu, `工作区操作 ${target}`),
      row: rect(row),
      count: count ? { rect: rect(count), text: count.innerText.replace(/\s+/g, "") } : null,
      statusGlyph: main.firstElementChild ? rect(main.firstElementChild) : null,
      runningIcon: runningIcon ? rect(runningIcon) : null,
      empty: emptyMain && emptyMenu ? {
        row: rect(emptyMain.parentElement),
        main: { rect: rect(emptyMain), paddingLeft: getComputedStyle(emptyMain).paddingLeft, gap: getComputedStyle(emptyMain).gap },
        menu: rec(emptyMenu, "工作区操作 空白归档准备区"),
        statusGlyph: emptyMain.firstElementChild ? rect(emptyMain.firstElementChild) : null,
        count: emptyMain.parentElement.querySelector('[data-testid="workspace-session-count"]')?.innerText ?? null,
      } : null,
      rightPadding: getComputedStyle(row).paddingRight,
      rowLeft: rect(row).left,
    };
  }, TARGET);
  assert.equal(geometry.missing, false, `workspace controls exist: ${JSON.stringify(geometry.labels)}`);
  // Arrow slot: visual ~18px (≤24), invisible hitSlop reaches ≥44px.
  assert.ok(geometry.arrow.rect.width > 0 && geometry.arrow.rect.width <= 24, `arrow visual slot compact ≤24px, got ${geometry.arrow.rect.width}`);
  assert.ok(Math.abs(geometry.arrow.rect.width - 18) <= 0.75, `arrow visual slot ~18px, got ${geometry.arrow.rect.width}`);
  const arrowSlop = slopSides(geometry.arrow.props?.hitSlop);
  const arrowHitWidth = geometry.arrow.rect.width + (arrowSlop.left ?? 0) + (arrowSlop.right ?? 0);
  const arrowHitHeight = geometry.arrow.rect.height + (arrowSlop.top ?? 0) + (arrowSlop.bottom ?? 0);
  assert.ok(arrowHitWidth >= 44, `arrow effective hit width ≥44: ${geometry.arrow.rect.width} + ${JSON.stringify(arrowSlop)} = ${arrowHitWidth}`);
  assert.ok(arrowHitHeight >= 44, `arrow effective hit height ≥44: ${arrowHitHeight}`);
  assert.ok(geometry.arrow.rect.height >= 44, `row keeps coarse visual height ≥44: ${geometry.arrow.rect.height}`);
  // Compact 6px gap from the arrow slot to the status glyph.
  const mainGap = geometry.main.style.columnGap !== "normal" ? Number.parseFloat(geometry.main.style.columnGap) : Number.parseFloat(geometry.main.style.gap);
  assert.ok(Math.abs(mainGap - 6) <= 0.1, `coarse arrow→status gap is 6px, got ${JSON.stringify(geometry.main.style)}`);
  assert.ok(geometry.statusGlyph, "status glyph box exists");
  const arrowToGlyph = geometry.statusGlyph.left - geometry.arrow.rect.right;
  assert.ok(Math.abs(arrowToGlyph - 6) <= 0.75, `status glyph hugs the compact arrow slot with 6px gap: ${arrowToGlyph} ${JSON.stringify({ arrow: geometry.arrow.rect, main: geometry.main.rect, mainStyle: geometry.main.style, glyph: geometry.statusGlyph })}`);
  const arrowToMain = geometry.main.rect.left - geometry.arrow.rect.right;
  assert.ok(Math.abs(arrowToMain - 6) <= 0.75, `compact 18px arrow slot is followed by a tight 6px spacing to the row content: ${arrowToMain}`);
  assert.ok(geometry.arrow.rect.left - geometry.rowLeft <= 10.5, `arrow starts at outer 10px padding: ${geometry.arrow.rect.left - geometry.rowLeft}`);
  // Arrowless row keeps the same compact reserved slot and glyph x.
  assert.ok(geometry.empty, "arrowless zero-session workspace exists");
  assert.ok(Math.abs(geometry.empty.statusGlyph.left - geometry.statusGlyph.left) <= 0.75, `arrowless glyph stays aligned: ${geometry.empty.statusGlyph.left} vs ${geometry.statusGlyph.left}`);
  assert.equal(geometry.empty.count, null, "zero-session workspace shows no count badge");
  // … trigger: visual 22×22 (≤28), invisible hitSlop reaches ≥44.
  assert.ok(geometry.menu.rect.width > 0 && geometry.menu.rect.width <= 28, `… visual width ≤28, got ${geometry.menu.rect.width}`);
  assert.ok(Math.abs(geometry.menu.rect.width - 22) <= 0.75 && Math.abs(geometry.menu.rect.height - 22) <= 0.75, `… visual box ~22×22, got ${geometry.menu.rect.width}×${geometry.menu.rect.height}`);
  const menuSlop = slopSides(geometry.menu.props?.hitSlop);
  const menuHitWidth = geometry.menu.rect.width + (menuSlop.left ?? 0) + (menuSlop.right ?? 0);
  const menuHitHeight = geometry.menu.rect.height + (menuSlop.top ?? 0) + (menuSlop.bottom ?? 0);
  assert.ok(menuHitWidth >= 44 && menuHitHeight >= 44, `… effective hit ≥44×44: ${menuHitWidth}×${menuHitHeight} slop=${JSON.stringify(menuSlop)}`);
  // Count column: compact content-sized right alignment; … hugs the count, no-count … flush right.
  assert.ok(geometry.count, "session-count badge exists for a workspace with sessions");
  assert.equal(geometry.count.text, "3/3", "two running + one green needs_review are active under the unified summary");
  const countWidth = geometry.count.rect.width;
  assert.ok(countWidth > 0 && countWidth < 34, `count column shrinks to content instead of a fixed 34px slot: ${countWidth}`);
  const menuToCount = geometry.count.rect.left - geometry.menu.rect.right;
  assert.ok(menuToCount >= 3.5 && menuToCount <= 6.5, `… hugs the right count column by ~4-6px: ${menuToCount}`);
  const rowRight = geometry.row.left + geometry.row.width;
  assert.ok(Math.abs((rowRight - geometry.count.rect.right) - 8) <= 0.75, `count column right-aligns to the row's 8px right padding: ${rowRight - geometry.count.rect.right}`);
  const emptyRowRight = geometry.empty.row.left + geometry.empty.row.width;
  const emptyMenuToRowRight = emptyRowRight - geometry.empty.menu.rect.right;
  assert.ok(Math.abs(emptyMenuToRowRight - 8) <= 0.75, `no-count row: … sits flush at the row's right padding (no 34px blank slot): ${emptyMenuToRowRight}`);
  assert.ok(Math.abs(geometry.empty.menu.rect.width - 22) <= 0.75, "arrowless/countless row keeps the same 22px … visual");
  assert.ok(geometry.empty.menu.rect.left > geometry.menu.rect.left + 20, "removing the fixed count column moves the no-count … clearly rightward");
  assert.ok(Math.abs(geometry.menu.rect.centerY - geometry.row.centerY) <= 0.75 && Math.abs(geometry.arrow.rect.centerY - geometry.row.centerY) <= 0.75, "arrow, … and row share the same vertical centre");

  // ---- expand via real click: session rows reuse compact alignment and compact …
  await page.locator(`[aria-label="展开会话 ${TARGET}"]`).click();
  await page.waitForFunction((target) => [...document.querySelectorAll('[role="button"]')].some((n) => n.getAttribute("aria-label") === `折叠会话 ${target}`), TARGET);
  const sessions = await page.evaluate((target) => {
    const rect = (node) => { const r = node.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; };
    const buttons = [...document.querySelectorAll('[role="button"]')];
    const mainWs = buttons.find((n) => (n.getAttribute("aria-label") ?? "").startsWith(`打开工作区 ${target}，`));
    const wsGlyph = mainWs.firstElementChild ? rect(mainWs.firstElementChild) : null;
    const sessionButtons = buttons.filter((n) => (n.getAttribute("aria-label") ?? "").startsWith("打开会话 "));
    return {
      wsGlyph,
      sessions: sessionButtons.map((button) => {
        const label = button.getAttribute("aria-label");
        const menuLabel = label.replace(/^打开会话 /, "会话操作 ").split("，")[0];
        const menu = buttons.find((n) => n.getAttribute("aria-label") === menuLabel);
        return {
          label,
          button: rect(button),
          glyph: button.firstElementChild ? rect(button.firstElementChild) : null,
          gap: getComputedStyle(button).columnGap !== "normal" ? getComputedStyle(button).columnGap : getComputedStyle(button).gap,
          menu: menu ? { rect: rect(menu), props: window.__r160PressableProps[menuLabel] ?? null, style: { paddingLeft: getComputedStyle(menu).paddingLeft } } : null,
          rowRight: rect(button.parentElement).right,
          menuLabel,
        };
      }),
    };
  }, TARGET);
  assert.equal(sessions.sessions.length, 3, "three official non-done sessions listed under the expanded workspace");
  for (const row of sessions.sessions) {
    assert.ok(sessions.wsGlyph && row.glyph, `glyph boxes exist for ${row.label}`);
    assert.ok(Math.abs(row.glyph.left - sessions.wsGlyph.left) <= 0.75, `session status glyph shares workspace glyph column: ${row.glyph.left} vs ${sessions.wsGlyph.left}`);
    const gap = Number.parseFloat(row.gap);
    assert.ok(Math.abs(gap - 6) <= 0.1, `session row status→title gap also compact 6px: ${row.gap}`);
    assert.ok(row.menu, `session menu exists for ${row.label}`);
    assert.ok(row.menu.rect.width > 0 && row.menu.rect.width <= 28, `session … visual width ≤28: ${row.menu.rect.width}`);
    const slop = slopSides(row.menu.props?.hitSlop);
    assert.ok(row.menu.rect.width + (slop.left ?? 0) + (slop.right ?? 0) >= 44, `session … effective hit width ≥44: ${JSON.stringify(slop)}`);
    assert.ok(row.menu.rect.height + (slop.top ?? 0) + (slop.bottom ?? 0) >= 44, `session … effective hit height ≥44: ${JSON.stringify(slop)}`);
    assert.ok(Math.abs((row.rowRight - row.menu.rect.right) - 8) <= 0.75, `session … flush to the right padding: ${row.rowRight - row.menu.rect.right}`);
  }
  // Group header rows already use one tight 6px gap with a 12px chevron (no coarse 44px stretch).
  const groupGaps = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll('[role="button"]')];
    const labels = ["切换置顶分组", "主机 公司-pc", "切换项目 核心项目"];
    return labels.map((prefix) => {
      const node = buttons.find((n) => (n.getAttribute("aria-label") ?? "").startsWith(prefix));
      if (!node) return { prefix, missing: true };
      const chevron = node.querySelector('[data-icon^="Chevron"]');
      return { prefix, missing: false, gap: getComputedStyle(node).gap, columnGap: getComputedStyle(node).columnGap, chevronWidth: chevron ? chevron.getBoundingClientRect().width : null, rect: node.getBoundingClientRect().toJSON() };
    });
  });
  for (const entry of groupGaps) {
    assert.equal(entry.missing, false, `${entry.prefix} header exists`);
    const gap = Number.parseFloat(entry.columnGap !== "normal" ? entry.columnGap : entry.gap);
    assert.ok(Math.abs(gap - 6) <= 0.1, `${entry.prefix} header uses tight 6px gap: ${entry.gap}/${entry.columnGap}`);
    assert.ok(entry.chevronWidth >= 10 && entry.chevronWidth <= 16, `${entry.prefix} header chevron stays compact 12px, not a stretched 44px slot: ${entry.chevronWidth}`);
  }
  const finalOverflow = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, root: document.getElementById("root").scrollWidth, inner: window.innerWidth }));
  assert.ok(finalOverflow.doc <= 390 && finalOverflow.body <= 390 && finalOverflow.root <= 390, `no horizontal overflow expanded host view: ${JSON.stringify(finalOverflow)}`);
  assert.deepEqual(errors, [], "zero console/page errors after real expand click");
  const hostShot = await shot(page, "r160-390-host-view.png");
  assert.ok(hostShot.endsWith("r160-390-host-view.png"));
  await page.close();

});

// --------------------------- R160 RNW: status view -------------------------
test("R160/R165 DOM shim Edge 390×844 status view: six unified status groups in priority order; orange 待确认 and green 待查看 stay separate; every visible group shows a right-aligned numeric count; screenshot saved", { timeout: 180000 }, async () => {
  const { page, errors } = await openPage();
  await mountFixture(page, { prefs: defaultPrefs({ viewMode: "status" }) });
  await page.locator('[aria-label^="切换状态 待查看"]').waitFor({ state: "visible" });
  const status = await page.evaluate(() => {
    const rect = (node) => { const r = node.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
    const buttons = [...document.querySelectorAll('[role="button"]')];
    const headers = buttons.filter((n) => (n.getAttribute("aria-label") ?? "").startsWith("切换状态 "));
    const pinned = buttons.find((n) => (n.getAttribute("aria-label") ?? "").startsWith("切换置顶分组"));
    const read = (node) => {
      const badge = node.querySelector('[data-testid="status-count"], [data-testid="pinned-count"]');
      const alert = node.querySelector('[data-icon="AlertCircle"]');
      const check = node.querySelector('[data-icon="Check"]');
      return {
        aria: node.getAttribute("aria-label"),
        text: node.innerText,
        badge: badge ? { text: badge.innerText.replace(/\s+/g, ""), rect: rect(badge), color: getComputedStyle(badge.firstElementChild ?? badge).color } : null,
        alertColor: alert ? getComputedStyle(alert).color : null,
        checkColor: check ? getComputedStyle(check).color : null,
        checkBgColor: check?.parentElement ? getComputedStyle(check.parentElement).backgroundColor : null,
        rowRect: rect(node),
        role: node.getAttribute("role"),
      };
    };
    const wsRows = buttons.filter((n) => (n.getAttribute("aria-label") ?? "").startsWith("打开工作区 ")).map((node) => ({ label: node.getAttribute("aria-label"), text: node.innerText, glyphIcon: node.querySelector("[data-icon]")?.getAttribute("data-icon") ?? null, glyphColor: node.querySelector("[data-icon]") ? getComputedStyle(node.querySelector("[data-icon]")).color : null, glyphBg: node.querySelector("[data-icon]")?.parentElement ? getComputedStyle(node.querySelector("[data-icon]").parentElement).backgroundColor : null }));
    const overflow = { doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, root: document.getElementById("root").scrollWidth };
    return { status: headers.map(read), pinned: pinned ? read(pinned) : null, wsRows, overflow };
  });
  const labels = status.status.map((h) => h.aria);
  assert.deepEqual(status.status.map((h) => h.aria.replace(/，.*$/, "")), ["切换状态 待确认", "切换状态 出错", "切换状态 运行中", "切换状态 等待中", "切换状态 待查看", "切换状态 已完成"], "status order follows the six-state c-27 canonical order");
  const byLabel = (prefix) => status.status.find((h) => h.aria.startsWith("切换状态 " + prefix));
  const confirm = byLabel("待确认");
  assert.ok(confirm, "orange 待确认 group exists: " + JSON.stringify(labels));
  assert.equal(confirm.alertColor, rgb(LIGHT.statusWarning), "待确认 group glyph uses orange statusWarning, got " + confirm.alertColor);
  assert.equal(confirm.badge?.text, "1/2", "待确认 count comes from the permission-pending main session, got " + JSON.stringify(confirm.badge));
  assert.equal(confirm.badge?.color, rgb(LIGHT.statusWarning), "needs_confirm active numerator uses orange warning colour");
  const error = byLabel("出错");
  assert.equal(error.badge?.text, "1/2");
  assert.equal(error.badge?.color, rgb(LIGHT.statusDanger), "error numerator uses danger red");
  const running = byLabel("运行中");
  assert.equal(running.badge?.text, "3/3", "two running + one needs_review are all active");
  assert.equal(running.badge?.color, rgb("#2563EB"), "running numerator keeps the official blue");
  assert.equal(byLabel("等待中").badge?.text, "1/1");
  const review = byLabel("待查看");
  assert.ok(review, "green 待查看 group exists");
  assert.equal(review.checkColor, "rgb(255, 255, 255)", "green needs_review glyph draws a white Check on its coloured badge");
  assert.equal(review.checkBgColor, rgb(LIGHT.statusSuccess), "待查看 group glyph badge is green statusSuccess, got " + review.checkBgColor);
  assert.equal(review.badge?.text, "1/1");
  assert.equal(review.badge?.color, rgb(LIGHT.statusSuccess), "needs_review active numerator uses green statusSuccess");
  assert.equal(status.status.filter((h) => h.aria.startsWith("切换状态 待查看")).length, 1, "exactly one green 待查看 group");
  assert.equal(labels.some((label) => label.includes("有新结果")), false, "no legacy 有新结果 status group header");
  assert.equal(byLabel("已完成").badge?.text, "0", "visible zero-session status group still renders an accurate 0 instead of blank");
  assert.equal(byLabel("已完成").badge?.color, rgb(LIGHT.foregroundMuted), "zero count is muted grey");
  for (const header of status.status) {
    assert.ok(header.role === "button");
    assert.ok(header.badge, "visible group " + header.aria + " renders a count badge");
    assert.match(header.badge.text, /^\d+(\/\d+)?$/, "visible group " + header.aria + " shows numeric count, got " + JSON.stringify(header.badge.text));
    assert.ok(header.badge.rect.width > 0 && header.badge.rect.right <= header.rowRect.right, "count sits inside the right edge of " + header.aria);
  }
  assert.ok(status.pinned, "visible pinned group exists");
  assert.equal(status.pinned.badge?.text, "1/1", "pinned header shows its right-side count (running lead 1 active of 1 total)");
  assert.equal(status.pinned.badge?.color, rgb("#2563EB"), "pinned running numerator keeps official blue");
  assert.ok(status.pinned.badge?.rect.right <= status.pinned.rowRect.right);
  const reviewWs = status.wsRows.find((row) => row.label.startsWith("打开工作区 家庭相册整理"));
  assert.ok(reviewWs, "main finished-unread workspace is listed in the green needs_review group");
  assert.ok(reviewWs.label.includes("，待查看，"), "status-view row wording uses 待查看: " + reviewWs.label);
  assert.equal(reviewWs.label.includes("有新结果"), false, "no legacy 有新结果 wording on the status-view row");
  assert.equal(reviewWs.glyphIcon, "Check", "status-view needs_review row uses the green Check glyph");
  assert.equal(reviewWs.glyphBg, rgb(LIGHT.statusSuccess), "status-view row glyph badge is green statusSuccess, got " + reviewWs.glyphBg);
  assert.ok(status.overflow.doc <= 390 && status.overflow.body <= 390 && status.overflow.root <= 390, "no horizontal overflow status view: " + JSON.stringify(status.overflow));
  assert.deepEqual(errors, [], "zero console/page errors status view");
  const statusShot = await shot(page, "r160-r165-390-status-view.png");
  assert.ok(statusShot.endsWith("r160-r165-390-status-view.png"));
  await page.close();
});
